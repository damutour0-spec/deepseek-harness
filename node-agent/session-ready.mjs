// Ready 证据构造与节点侧 11 步预检（ready-evidence-schema §2/§5）。
//
// Ready 是证据不是信任：节点只能"如实采集 + 自检 + 签名回传"，Lease ISSUED→ACTIVE
// 始终由治理面 E-03 在校验通过后完成。本文件的 11 步与治理面
// `governance/src/delivery/ready-evidence.ts` 的 `validateReadyEvidence` 逐步对应；
// 节点本地无法判定的步骤（会话状态、attestation 权威状态、Grant 状态、Lease 激活）
// 标记 delegated，交给 E-03；其余步骤一律本地 fail-closed，避免把明显无效的证据发出去。
import { randomBytes } from 'node:crypto';
import {
  READY_EVIDENCE_SCHEMA_VERSION,
  bodyDigest,
  digestOf,
  fail,
  iso,
  normalizeSessionEntries,
  nowMs,
  satisfiesRuntimeRequirements,
  signEnvelope,
  verifyEnvelope,
} from './session-protocol.mjs';

const OPEN_SESSION_STATUSES = new Set(['MANIFEST_READY', 'LOADING', 'LOAD_FAILED']);
const LOADED_STATUSES = new Set(['LOADED', 'FAILED', 'SKIPPED']);
const EVIDENCE_RESULTS = new Set(['READY', 'DEGRADED', 'FAILED']);
const CLOCK_SKEW_LIMIT_MS = 60_000;

function entryKey(type, ref) {
  return `${type}|${ref}`;
}

/**
 * 把 DSH PEP 激活证据（`plugin:mfg/permission-pep/activated` 的 data）映射为 Ready pep 证据。
 * 不伪造执行点：只声明真实安装的本地 PEP，以及真实启用的 MCP gateway 强制点。
 */
export function buildPepEvidence(activation, options = {}) {
  const policyVersion = options.policyVersion ?? null;
  const toolGrantVerifierVersion = options.toolGrantVerifierVersion ?? null;
  const sessionOverlayVersion = options.sessionOverlayVersion ?? null;
  if (!activation) {
    return {
      policyVersion,
      toolGrantVerifierVersion,
      sessionOverlayVersion,
      enforcementPoints: [],
      evidenceRef: null,
      guardInstalled: false,
    };
  }
  const enforcementPoints = ['LOCAL_PEP'];
  if (activation.mcpGatewayEnforcement === true) enforcementPoints.push('GATEWAY_PEP');
  return {
    policyVersion,
    toolGrantVerifierVersion,
    sessionOverlayVersion,
    enforcementPoints,
    evidenceRef: digestOf(activation),
    guardInstalled: true,
    presetId: activation.presetId ?? null,
    guardWrites: activation.guardWrites === true,
  };
}

/**
 * 构造并签名 Ready 证据。证据只描述节点实际观察到的事实：
 * loaded[]/degraded[]/connectors[] 来自装载报告，pep/runtimeConfigApplied 来自运行时探针。
 */
export function buildReadyEvidence(input = {}) {
  const manifest = input.manifest;
  const loadReport = input.loadReport;
  const identity = input.identity;
  if (!manifest || typeof manifest !== 'object') fail('READY_MANIFEST_MISMATCH', 'SessionManifest is required to build Ready evidence');
  if (!loadReport || !Array.isArray(loadReport.loaded)) fail('READY_INVALID', 'session load report is required to build Ready evidence');
  if (!identity?.privateKey) fail('SESSION_IDENTITY_MISSING', 'resource identity private key is required to sign Ready evidence');
  if (!EVIDENCE_RESULTS.has(loadReport.status)) fail('READY_RESULT_INVALID', `load status ${String(loadReport.status)} cannot be reported as Ready result`);

  const now = nowMs(input.now);
  const manifestLease = manifest.lease ?? {};
  const lease = input.lease ?? manifestLease;
  if (lease.leaseId !== manifestLease.leaseId || lease.sequence !== manifestLease.sequence || lease.nonce !== manifestLease.nonce) {
    fail('READY_LEASE_SEQUENCE_MISMATCH', 'provided lease does not match the manifest lease binding');
  }

  const executorVersions = input.executorVersions ?? {};
  if (typeof executorVersions.dsh !== 'string' || !executorVersions.dsh) {
    fail('READY_EXECUTOR_UNSUPPORTED', 'executorVersions.dsh is required for Ready evidence');
  }

  const evidence = {
    schemaVersion: READY_EVIDENCE_SCHEMA_VERSION,
    readyEvidenceId: `rev.${now}.${randomBytes(4).toString('hex')}`,
    sessionId: manifest.sessionId,
    sessionManifestId: manifest.sessionManifestId,
    sessionManifestDigest: manifest.contentDigest,
    lease: { leaseId: manifestLease.leaseId, nonce: manifestLease.nonce, sequence: manifestLease.sequence },
    tenantId: manifest.tenantId,
    resource: {
      resourceId: manifest.resource?.resourceId,
      attestationDigest: manifest.resource?.attestationDigest,
      certificateFingerprint: input.resource?.certificateFingerprint ?? null,
      nodeKeyId: identity.keyId,
    },
    loaded: loadReport.loaded,
    connectors: loadReport.connectors,
    pep: input.pep ?? {
      policyVersion: manifest.authorization?.policyVersion ?? null,
      enforcementPoints: [],
      evidenceRef: null,
      guardInstalled: false,
    },
    runtimeConfigApplied: input.runtimeConfigApplied ?? loadReport.runtimeConfigApplied ?? { applied: false },
    executorVersions,
    ...(input.clockSkewMs !== undefined && input.clockSkewMs !== null ? { clockSkewMs: input.clockSkewMs } : {}),
    degraded: loadReport.degraded,
    result: loadReport.status,
    startedAt: loadReport.startedAt,
    completedAt: loadReport.completedAt,
    error: loadReport.status === 'FAILED' ? (loadReport.failures?.[0]?.code ?? 'LOAD_FAILED') : null,
  };
  evidence.signature = signEnvelope('ready-evidence', READY_EVIDENCE_SCHEMA_VERSION, bodyDigest(evidence), identity, iso(now));
  return evidence;
}

function loadedIndex(evidence) {
  if (!Array.isArray(evidence.loaded)) fail('READY_LOADED_INVALID', 'evidence.loaded must be an array');
  const map = new Map();
  for (const item of evidence.loaded) {
    if (!item || typeof item !== 'object') fail('READY_LOADED_INVALID', 'each loaded[] entry must be an object');
    if (!LOADED_STATUSES.has(item.status)) fail('READY_LOADED_INVALID', `loaded[] status ${String(item.status)} is invalid`);
    const key = entryKey(String(item.type), String(item.ref));
    if (map.has(key)) fail('READY_LOADED_DUPLICATE', `duplicate loaded[] entry ${key}`);
    map.set(key, item);
  }
  return map;
}

function degradedIndex(evidence) {
  const degraded = evidence.degraded ?? [];
  if (!Array.isArray(degraded)) fail('READY_OPTIONAL_UNDECLARED', 'evidence.degraded must be an array');
  const map = new Map();
  for (const item of degraded) {
    if (!item || typeof item !== 'object') fail('READY_OPTIONAL_UNDECLARED', 'each degraded[] entry must be an object');
    map.set(entryKey(String(item.type), String(item.ref)), item);
  }
  return map;
}

/**
 * 节点侧 11 步预检。返回结构与治理面一致；`delegatedSteps` 列出只能由 E-03 判定的步骤。
 * 任一本地步骤失败 → ok=false，调用方不得把证据当作 Ready 发出。
 */
export function validateReadyEvidenceLocal(input = {}) {
  const evidence = input.evidence ?? {};
  const session = input.session ?? {};
  const manifest = input.manifest ?? {};
  const now = nowMs(input.now);
  const steps = [];
  const delegatedSteps = [];
  let errorCode = null;
  let entryState = null;
  let degradedCount = 0;

  const run = (step, name, fn) => {
    if (errorCode) {
      steps.push({ step, name, passed: false, skipped: true });
      return;
    }
    try {
      const result = fn();
      const delegated = result?.delegated === true;
      steps.push({
        step,
        name,
        passed: true,
        ...(delegated ? { delegated: true, detail: result.detail } : {}),
      });
      if (delegated) delegatedSteps.push(step);
    } catch (error) {
      const code = error?.code ?? 'READY_INVALID';
      if (!errorCode) errorCode = code;
      steps.push({ step, name, passed: false, code, detail: error?.message });
    }
  };

  run(1, 'session-state', () => {
    if (evidence.schemaVersion !== READY_EVIDENCE_SCHEMA_VERSION) {
      fail('READY_UNSUPPORTED_VERSION', `unsupported ready evidence schemaVersion ${String(evidence.schemaVersion)}`);
    }
    if (session.status === undefined || session.status === null) {
      return { delegated: true, detail: 'session status is authoritative on E-03' };
    }
    if (!OPEN_SESSION_STATUSES.has(session.status)) {
      // READY/DEGRADED_READY 表示已经完成过一次 Ready：按重放处理，而不是"已终止"。
      const code = ['ACTIVE', 'READY', 'DEGRADED_READY'].includes(session.status) ? 'READY_REPLAY' : 'SESSION_TERMINATED';
      fail(code, `session status ${session.status} cannot accept Ready evidence`);
    }
    return undefined;
  });

  run(2, 'signing-binding', () => {
    const lease = evidence.lease ?? {};
    if (evidence.sessionId !== session.sessionId) fail('READY_MANIFEST_MISMATCH', 'evidence sessionId does not match session');
    if (evidence.sessionManifestId !== manifest.sessionManifestId) fail('READY_MANIFEST_MISMATCH', 'evidence sessionManifestId mismatch');
    if (evidence.sessionManifestDigest !== session.sessionManifestDigest
      || evidence.sessionManifestDigest !== manifest.contentDigest) {
      fail('READY_MANIFEST_MISMATCH', 'evidence sessionManifestDigest does not match the issued manifest');
    }
    if (evidence.tenantId !== session.tenantId) fail('READY_MANIFEST_MISMATCH', 'evidence tenantId mismatch');
    if (lease.leaseId !== session.lease?.leaseId) fail('READY_LEASE_SEQUENCE_MISMATCH', 'evidence leaseId does not match the issued lease');
    if (lease.sequence !== session.lease?.sequence) fail('READY_LEASE_SEQUENCE_MISMATCH', 'evidence lease sequence is stale');
    if (lease.nonce !== session.lease?.nonce) fail('READY_NONCE_INVALID', 'evidence lease nonce does not match the issued lease');
    const usedNonces = new Set(input.usedNonces ?? []);
    if (usedNonces.has(String(lease.nonce))) fail('READY_REPLAY', 'ready evidence nonce was already used');
    return undefined;
  });

  run(3, 'signature', () => {
    const signature = evidence.signature;
    const nodeKeyId = input.resource?.nodeKeyId ?? null;
    if (nodeKeyId && signature?.keyId !== nodeKeyId) {
      fail('READY_SIGNATURE_INVALID', `ready evidence keyId ${String(signature?.keyId)} is not this resource node key ${nodeKeyId}`);
    }
    const valid = verifyEnvelope(
      signature,
      'ready-evidence',
      READY_EVIDENCE_SCHEMA_VERSION,
      bodyDigest(evidence),
      input.trustedKeys ?? [],
    );
    if (!valid) fail('READY_SIGNATURE_INVALID', 'ready evidence signature is missing, malformed or untrusted');
    return undefined;
  });

  run(4, 'resource-eligibility', () => {
    const reported = evidence.resource ?? {};
    if (reported.resourceId !== manifest.resource?.resourceId) {
      fail('READY_RESOURCE_NOT_ELIGIBLE', 'ready evidence resourceId does not match the manifest resource');
    }
    if (reported.attestationDigest !== manifest.resource?.attestationDigest) {
      fail('READY_RESOURCE_NOT_ELIGIBLE', 'ready evidence attestationDigest does not match the manifest attestation');
    }
    const resource = input.resource;
    if (!resource) {
      return { delegated: true, detail: 'resource status/attestation expiry are authoritative on E-03' };
    }
    // 外层 resource 只能作为额外的阻断条件：它不能指向与本签名 Manifest 不同的资源，
    // 否则等于用未签名副本替换授权对象（R4-01 E-02 resource 方向）。
    if (resource.resourceId && resource.resourceId !== manifest.resource?.resourceId) {
      fail('READY_RESOURCE_NOT_ELIGIBLE', 'registered resource does not match the manifest resource');
    }
    if (resource.status !== 'REGISTERED') fail('READY_RESOURCE_NOT_ELIGIBLE', `resource status ${resource.status} is not REGISTERED`);
    if (resource.tenantId !== session.tenantId) fail('READY_RESOURCE_NOT_ELIGIBLE', 'resource tenant does not match session tenant');
    const attestationExpiry = Date.parse(resource.attestationExpiresAt);
    if (!Number.isFinite(attestationExpiry) || attestationExpiry <= now) {
      fail('READY_RESOURCE_NOT_ELIGIBLE', 'resource attestation is expired');
    }
    if (resource.attestationDigest !== reported.attestationDigest) {
      fail('READY_RESOURCE_NOT_ELIGIBLE', 'ready evidence attestationDigest does not match the registered attestation');
    }
    return undefined;
  });

  run(5, 'mandatory-entries', () => {
    const entries = normalizeSessionEntries(manifest.entries);
    const loaded = loadedIndex(evidence);
    const degraded = degradedIndex(evidence);
    const manifestKeys = new Set(entries.map((entry) => entryKey(entry.type, entry.ref)));
    for (const key of loaded.keys()) {
      if (!manifestKeys.has(key)) fail('READY_LOADED_UNKNOWN_ENTRY', `loaded[] contains entry ${key} that is not in the SessionManifest`);
    }
    for (const entry of entries) {
      if (!entry.mandatory) continue;
      const loadedEntry = loaded.get(entryKey(entry.type, entry.ref));
      if (!loadedEntry || loadedEntry.status !== 'LOADED') {
        fail('READY_MANDATORY_MISSING', `mandatory entry ${entry.type}/${entry.ref} is not LOADED`);
      }
      if (loadedEntry.version !== entry.version) fail('READY_DIGEST_MISMATCH', `mandatory entry ${entry.ref} version mismatch`);
      if (loadedEntry.digest !== entry.digest) fail('READY_DIGEST_MISMATCH', `mandatory entry ${entry.ref} digest mismatch`);
      if (degraded.has(entryKey(entry.type, entry.ref))) fail('READY_MANDATORY_MISSING', `mandatory entry ${entry.ref} cannot be degraded`);
    }
    entryState = { entries, loaded, degraded };
    return undefined;
  });

  run(6, 'optional-and-connectors', () => {
    if (!entryState) fail('READY_INVALID', 'manifest entries are unavailable');
    const { entries, loaded, degraded } = entryState;
    for (const entry of entries) {
      if (entry.mandatory) continue;
      const key = entryKey(entry.type, entry.ref);
      const loadedEntry = loaded.get(key);
      if (loadedEntry?.status === 'LOADED') {
        if (loadedEntry.version !== entry.version || loadedEntry.digest !== entry.digest) {
          fail('READY_DIGEST_MISMATCH', `optional entry ${entry.ref} digest/version mismatch`);
        }
        continue;
      }
      // 可选失败必须显式进入 degraded[]，禁止静默（ready-evidence-schema §2 / §5 第 6 步）。
      if (!degraded.has(key)) fail('READY_OPTIONAL_UNDECLARED', `optional entry ${entry.ref} is not LOADED nor declared in degraded[]`);
    }
    for (const key of degraded.keys()) {
      const entry = entries.find((candidate) => entryKey(candidate.type, candidate.ref) === key);
      if (!entry) fail('READY_OPTIONAL_UNDECLARED', `degraded[] contains unknown entry ${key}`);
      if (entry.mandatory) fail('READY_MANDATORY_MISSING', `mandatory entry ${entry.ref} cannot be declared degraded`);
    }
    const connectors = Array.isArray(evidence.connectors) ? evidence.connectors : [];
    for (const entry of entries) {
      if (!entry.mandatory) continue;
      if (entry.delivery !== 'CONNECTOR' && entry.delivery !== 'REFERENCE') continue;
      const connectorRef = entry.metadata?.connectorRef;
      if (!connectorRef) continue;
      const connector = connectors.find((candidate) => candidate?.ref === connectorRef);
      if (!connector || connector.status !== 'CONNECTED') {
        fail('READY_CONNECTOR_MISSING', `mandatory entry ${entry.ref} requires connector ${connectorRef} to be CONNECTED`);
      }
    }
    degradedCount = degraded.size;
    return undefined;
  });

  run(7, 'pep', () => {
    if (!entryState) fail('READY_INVALID', 'manifest entries are unavailable');
    const pep = evidence.pep ?? {};
    if (pep.guardInstalled !== true) fail('READY_PEP_NOT_INSTALLED', 'local PEP guard must be installed before Ready');
    const points = Array.isArray(pep.enforcementPoints) ? pep.enforcementPoints : [];
    const modes = new Set(
      entryState.entries.filter((entry) => entry.type === 'TOOL')
        .map((entry) => String(entry.metadata?.executionMode ?? '').toUpperCase()),
    );
    if (modes.has('LOCAL') && !points.includes('LOCAL_PEP')) {
      fail('READY_PEP_NOT_INSTALLED', 'manifest contains LOCAL tools but pep.enforcementPoints lacks LOCAL_PEP');
    }
    if ((modes.has('GATEWAY') || modes.has('CONNECTOR')) && !points.includes('GATEWAY_PEP')) {
      fail('READY_PEP_NOT_INSTALLED', 'manifest contains GATEWAY/CONNECTOR tools but pep.enforcementPoints lacks GATEWAY_PEP');
    }
    return undefined;
  });

  run(8, 'runtime-config-and-executor', () => {
    const applied = evidence.runtimeConfigApplied;
    if (applied?.applied !== true) fail('READY_RUNTIME_CONFIG_FAILED', 'runtimeConfigApplied.applied must be true (DD-25)');
    const expectedDigest = manifest.runtimeConfig?.digest;
    if (expectedDigest && applied.digest !== expectedDigest) {
      fail('READY_RUNTIME_CONFIG_FAILED', 'runtimeConfigApplied.digest does not match SessionManifest runtimeConfig.digest');
    }
    const dshVersion = evidence.executorVersions?.dsh;
    if (typeof dshVersion !== 'string') fail('READY_EXECUTOR_UNSUPPORTED', 'executorVersions.dsh is required');
    if (!satisfiesRuntimeRequirements(input.runtimeRequirements ?? manifest.runtimeRequirements ?? null, dshVersion)) {
      fail('READY_EXECUTOR_UNSUPPORTED', `executor dsh version ${dshVersion} does not satisfy the release runtime requirements`);
    }
    return undefined;
  });

  run(9, 'time-and-clock', () => {
    const started = Date.parse(evidence.startedAt);
    const completed = Date.parse(evidence.completedAt);
    if (!Number.isFinite(started) || !Number.isFinite(completed)) fail('READY_TIME_INVALID', 'startedAt/completedAt are required timestamps');
    if (completed < started) fail('READY_TIME_INVALID', 'completedAt is earlier than startedAt');
    const timeoutMs = (input.readyTimeoutSeconds ?? 120) * 1000;
    if (completed - started > timeoutMs) fail('READY_TIMEOUT', `loading exceeded ${input.readyTimeoutSeconds ?? 120}s`);
    const skew = Number(evidence.clockSkewMs ?? 0);
    if (!Number.isFinite(skew) || Math.abs(skew) > CLOCK_SKEW_LIMIT_MS) {
      fail('READY_CLOCK_SKEW', `clockSkewMs ${String(evidence.clockSkewMs)} exceeds ${CLOCK_SKEW_LIMIT_MS}ms`);
    }
    if (completed > now + CLOCK_SKEW_LIMIT_MS) fail('READY_CLOCK_SKEW', 'completedAt is in the future beyond the allowed clock skew');
    return undefined;
  });

  run(10, 'manifest-grant-revocation', () => {
    if ((input.manifestStatus ?? 'ACTIVE') === 'SUPERSEDED') fail('SM_SUPERSEDED', 'SessionManifest has been superseded');
    if (session.revocationEpoch !== manifest.revocationEpoch) {
      fail('READY_SESSION_REVOKED', 'revocation epoch advanced; session is no longer ready-able');
    }
    if (session.lease?.status === 'REVOKED') fail('READY_SESSION_REVOKED', 'session lease is revoked');
    const grant = input.grant;
    if (!grant) return { delegated: true, detail: 'grant status is authoritative on E-03' };
    if (grant.status !== 'ACTIVE') fail('GRANT_NOT_ACTIVE', 'grant is not ACTIVE; Ready is denied');
    if (grant.expiresAt && Date.parse(grant.expiresAt) <= now) fail('GRANT_EXPIRED', 'grant expired; Ready is denied');
    return undefined;
  });

  const outcome = { computed: 'FAILED' };
  const declaredResult = typeof evidence.result === 'string' ? evidence.result : null;
  run(11, 'result-and-lease-activation', () => {
    if (!declaredResult || !EVIDENCE_RESULTS.has(declaredResult)) fail('READY_RESULT_INVALID', 'evidence.result must be READY/DEGRADED/FAILED');
    if (!entryState) fail('READY_INVALID', 'manifest entries are unavailable');
    outcome.computed = degradedCount > 0 ? 'DEGRADED' : 'READY';
    if (declaredResult === 'FAILED') fail('READY_EVIDENCE_FAILED', 'node reported FAILED; lease stays ISSUED');
    if (declaredResult !== outcome.computed) {
      fail('READY_RESULT_MISMATCH', `declared result ${declaredResult} does not match evidence (${outcome.computed})`);
    }
    if (outcome.computed === 'DEGRADED' && input.allowDegradedReady === false) {
      fail('READY_DEGRADED_FORBIDDEN', 'DD-31 policy forbids DEGRADED_READY from entering ACTIVE');
    }
    return { delegated: true, detail: 'Lease ISSUED→ACTIVE is server-authoritative on E-03' };
  });

  const ok = errorCode === null && outcome.computed !== 'FAILED';
  return {
    ok,
    status: ok ? (outcome.computed === 'DEGRADED' ? 'DEGRADED_READY' : 'READY') : 'FAILED',
    computedResult: outcome.computed,
    declaredResult,
    errorCode,
    steps,
    delegatedSteps,
  };
}

export function assertReadyEvidencePassed(result) {
  if (!result?.ok) fail(result?.errorCode ?? 'READY_INVALID', 'Ready evidence preflight failed');
  return result;
}
