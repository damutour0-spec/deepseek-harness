// Ready 证据校验（ready-evidence-schema §2/§5）。Ready 是资源侧签名证据，不是信任：
// 只有本函数 11 步全部通过，调用方才允许把 Lease 置 ACTIVE（契约 §5.1 / INV-07）。
import {
  READY_EVIDENCE_SCHEMA_VERSION,
  bodyDigest,
  fail,
  nowMs,
  satisfiesRuntimeRequirements,
  verifyDetached,
  type SigningConfig,
  type TrustedKey,
} from './schema.js';
import {
  normalizeManifestEntries,
  type DshResourceSnapshot,
  type ManifestEntry,
  type UsageGrantSnapshot,
} from './session-manifest.js';
import { activateSessionLease, type SessionLease } from './session-lease.js';

export interface ReadyEvidenceSession {
  sessionId: string;
  tenantId: string;
  status: string;
  sessionManifestDigest: string;
  revocationEpoch: number;
  lease: SessionLease;
}

export interface ValidateReadyEvidenceInput {
  evidence: Record<string, any>;
  session: ReadyEvidenceSession;
  manifest: Record<string, any>;
  resource: DshResourceSnapshot | null;
  grant: UsageGrantSnapshot | null;
  trustedKeys: TrustedKey[];
  manifestStatus?: 'ACTIVE' | 'SUPERSEDED';
  now?: Date | string | number;
  usedNonces?: Iterable<string>;
  readyTimeoutSeconds?: number;
  /** ReleaseManifest.runtimeRequirements 的投影；SessionManifest v1 未携带该字段（契约缺口）。 */
  runtimeRequirements?: { minRuntimeVersion?: string | null; maxRuntimeVersion?: string | null } | null;
  /** DD-31 未决：默认按契约建议允许显式 DEGRADED 进入 ACTIVE；策略不允许时置 false。 */
  allowDegradedReady?: boolean;
  signing: SigningConfig;
}

export interface ReadyEvidenceStep {
  step: number;
  name: string;
  passed: boolean;
  code?: string;
  detail?: string;
  skipped?: boolean;
}

export interface ReadyEvidenceValidation {
  ok: boolean;
  status: 'READY' | 'DEGRADED_READY' | 'FAILED';
  computedResult: 'READY' | 'DEGRADED' | 'FAILED';
  declaredResult: string | null;
  errorCode: string | null;
  steps: ReadyEvidenceStep[];
  lease?: SessionLease;
}

const OPEN_SESSION_STATUSES = new Set(['MANIFEST_READY', 'LOADING', 'LOAD_FAILED']);
const LOADED_STATUSES = new Set(['LOADED', 'FAILED', 'SKIPPED']);
const EVIDENCE_RESULTS = new Set(['READY', 'DEGRADED', 'FAILED']);
const CLOCK_SKEW_LIMIT_MS = 60_000;

function entryKey(type: string, ref: string): string {
  return `${type}|${ref}`;
}

function loadedIndex(evidence: Record<string, any>): Map<string, any> {
  const loaded = evidence.loaded;
  if (!Array.isArray(loaded)) fail(422, 'READY_LOADED_INVALID', 'evidence.loaded must be an array');
  const map = new Map<string, any>();
  for (const item of loaded) {
    if (!item || typeof item !== 'object') fail(422, 'READY_LOADED_INVALID', 'each loaded[] entry must be an object');
    if (!LOADED_STATUSES.has(item.status)) fail(422, 'READY_LOADED_INVALID', `loaded[] status ${String(item.status)} is invalid`);
    const key = entryKey(String(item.type), String(item.ref));
    if (map.has(key)) fail(422, 'READY_LOADED_DUPLICATE', `duplicate loaded[] entry ${key}`);
    map.set(key, item);
  }
  return map;
}

function degradedIndex(evidence: Record<string, any>): Map<string, any> {
  const degraded = evidence.degraded ?? [];
  if (!Array.isArray(degraded)) fail(422, 'READY_OPTIONAL_UNDECLARED', 'evidence.degraded must be an array');
  const map = new Map<string, any>();
  for (const item of degraded) {
    if (!item || typeof item !== 'object') fail(422, 'READY_OPTIONAL_UNDECLARED', 'each degraded[] entry must be an object');
    map.set(entryKey(String(item.type), String(item.ref)), item);
  }
  return map;
}

function checkSignature(input: ValidateReadyEvidenceInput): void {
  if (!input.resource) fail(403, 'READY_RESOURCE_NOT_ELIGIBLE', 'resource snapshot is required');
  const signature = input.evidence.signature;
  if (input.resource.nodeKeyId && signature?.keyId !== input.resource.nodeKeyId) {
    fail(422, 'READY_SIGNATURE_INVALID', `ready evidence keyId ${String(signature?.keyId)} is not this resource node key ${input.resource.nodeKeyId}`);
  }
  const digest = bodyDigest(input.evidence);
  let valid = false;
  try {
    valid = verifyDetached(signature, 'ready-evidence', READY_EVIDENCE_SCHEMA_VERSION, digest, input.trustedKeys);
  } catch {
    fail(422, 'READY_SIGNATURE_INVALID', 'ready evidence signature envelope is missing, malformed or untrusted');
  }
  if (!valid) fail(422, 'READY_SIGNATURE_INVALID', 'ready evidence signature is invalid');
}

function checkResource(input: ValidateReadyEvidenceInput, now: number): void {
  const resource = input.resource;
  if (!resource) fail(403, 'READY_RESOURCE_NOT_ELIGIBLE', 'resource snapshot is required');
  if (resource.status !== 'REGISTERED') fail(403, 'READY_RESOURCE_NOT_ELIGIBLE', `resource status ${resource.status} is not REGISTERED`);
  if (resource.tenantId !== input.session.tenantId) fail(403, 'READY_RESOURCE_NOT_ELIGIBLE', 'resource tenant does not match session tenant');
  const attestationExpiry = Date.parse(resource.attestationExpiresAt);
  if (!Number.isFinite(attestationExpiry) || attestationExpiry <= now) {
    fail(403, 'READY_RESOURCE_NOT_ELIGIBLE', 'resource attestation is expired');
  }
  const reported = input.evidence.resource ?? {};
  if (reported.resourceId !== resource.resourceId) fail(422, 'READY_RESOURCE_NOT_ELIGIBLE', 'ready evidence resourceId does not match this resource');
  if (reported.attestationDigest !== resource.attestationDigest) fail(422, 'READY_RESOURCE_NOT_ELIGIBLE', 'ready evidence attestationDigest does not match the registered attestation');
}

interface EntryState {
  entries: ManifestEntry[];
  loaded: Map<string, any>;
  degraded: Map<string, any>;
  mandatoryOk: boolean;
}

function checkMandatoryEntries(input: ValidateReadyEvidenceInput, entries: ManifestEntry[]): EntryState {
  const loaded = loadedIndex(input.evidence);
  const degraded = degradedIndex(input.evidence);
  const manifestKeys = new Set(entries.map((entry) => entryKey(entry.type, entry.ref)));

  for (const key of loaded.keys()) {
    if (!manifestKeys.has(key)) fail(422, 'READY_LOADED_UNKNOWN_ENTRY', `loaded[] contains entry ${key} that is not in the SessionManifest`);
  }
  for (const entry of entries) {
    if (!entry.mandatory) continue;
    const loadedEntry = loaded.get(entryKey(entry.type, entry.ref));
    if (!loadedEntry || loadedEntry.status !== 'LOADED') {
      fail(422, 'READY_MANDATORY_MISSING', `mandatory entry ${entry.type}/${entry.ref} is not LOADED`);
    }
    if (loadedEntry.version !== entry.version) fail(422, 'READY_DIGEST_MISMATCH', `mandatory entry ${entry.ref} version mismatch`);
    if (loadedEntry.digest !== entry.digest) fail(422, 'READY_DIGEST_MISMATCH', `mandatory entry ${entry.ref} digest mismatch`);
    if (degraded.has(entryKey(entry.type, entry.ref))) fail(422, 'READY_MANDATORY_MISSING', `mandatory entry ${entry.ref} cannot be degraded`);
  }
  return { entries, loaded, degraded, mandatoryOk: true };
}

function checkOptionalAndConnectors(input: ValidateReadyEvidenceInput, state: EntryState): number {
  const { entries, loaded, degraded } = state;
  for (const entry of entries) {
    if (entry.mandatory) continue;
    const key = entryKey(entry.type, entry.ref);
    const loadedEntry = loaded.get(key);
    if (loadedEntry?.status === 'LOADED') {
      if (loadedEntry.version !== entry.version || loadedEntry.digest !== entry.digest) {
        fail(422, 'READY_DIGEST_MISMATCH', `optional entry ${entry.ref} digest/version mismatch`);
      }
      continue;
    }
    // 可选失败必须显式进入 degraded[]，禁止静默（ready-evidence-schema §2 字段规则 / §5 第 6 步）。
    if (!degraded.has(key)) fail(422, 'READY_OPTIONAL_UNDECLARED', `optional entry ${entry.ref} is not LOADED nor declared in degraded[]`);
  }
  for (const key of degraded.keys()) {
    const entry = entries.find((candidate) => entryKey(candidate.type, candidate.ref) === key);
    if (!entry) fail(422, 'READY_OPTIONAL_UNDECLARED', `degraded[] contains unknown entry ${key}`);
    if (entry.mandatory) fail(422, 'READY_MANDATORY_MISSING', `mandatory entry ${entry.ref} cannot be declared degraded`);
  }

  const connectors = Array.isArray(input.evidence.connectors) ? input.evidence.connectors : [];
  for (const entry of entries) {
    if (!entry.mandatory) continue;
    if (entry.delivery !== 'CONNECTOR' && entry.delivery !== 'REFERENCE') continue;
    const connectorRef = entry.metadata?.connectorRef;
    if (!connectorRef) continue;
    const connector = connectors.find((candidate: any) => candidate?.ref === connectorRef);
    if (!connector || connector.status !== 'CONNECTED') {
      fail(422, 'READY_CONNECTOR_MISSING', `mandatory entry ${entry.ref} requires connector ${connectorRef} to be CONNECTED`);
    }
  }
  return degraded.size;
}

function checkPep(input: ValidateReadyEvidenceInput, entries: ManifestEntry[]): void {
  const pep = input.evidence.pep ?? {};
  if (pep.guardInstalled !== true) fail(422, 'READY_PEP_NOT_INSTALLED', 'local PEP guard must be installed before Ready');
  const points: string[] = Array.isArray(pep.enforcementPoints) ? pep.enforcementPoints : [];
  const modes = new Set(
    entries.filter((entry) => entry.type === 'TOOL')
      .map((entry) => String(entry.metadata?.executionMode ?? '').toUpperCase()),
  );
  if (modes.has('LOCAL') && !points.includes('LOCAL_PEP')) {
    fail(422, 'READY_PEP_NOT_INSTALLED', 'manifest contains LOCAL tools but pep.enforcementPoints lacks LOCAL_PEP');
  }
  if ((modes.has('GATEWAY') || modes.has('CONNECTOR')) && !points.includes('GATEWAY_PEP')) {
    fail(422, 'READY_PEP_NOT_INSTALLED', 'manifest contains GATEWAY/CONNECTOR tools but pep.enforcementPoints lacks GATEWAY_PEP');
  }
}

function checkRuntime(input: ValidateReadyEvidenceInput): void {
  const applied = input.evidence.runtimeConfigApplied;
  if (applied?.applied !== true) fail(422, 'READY_RUNTIME_CONFIG_FAILED', 'runtimeConfigApplied.applied must be true (DD-25)');
  const expectedDigest = input.manifest.runtimeConfig?.digest;
  if (expectedDigest && applied.digest !== expectedDigest) {
    fail(422, 'READY_RUNTIME_CONFIG_FAILED', 'runtimeConfigApplied.digest does not match SessionManifest runtimeConfig.digest');
  }
  const dshVersion = input.evidence.executorVersions?.dsh;
  if (typeof dshVersion !== 'string') fail(422, 'READY_EXECUTOR_UNSUPPORTED', 'executorVersions.dsh is required');
  if (!satisfiesRuntimeRequirements(input.runtimeRequirements ?? input.manifest.runtimeRequirements ?? null, dshVersion)) {
    fail(422, 'READY_EXECUTOR_UNSUPPORTED', `executor dsh version ${dshVersion} does not satisfy the release runtime requirements`);
  }
}

function checkTime(input: ValidateReadyEvidenceInput, now: number): void {
  const started = Date.parse(input.evidence.startedAt);
  const completed = Date.parse(input.evidence.completedAt);
  if (!Number.isFinite(started) || !Number.isFinite(completed)) fail(409, 'READY_TIME_INVALID', 'startedAt/completedAt are required timestamps');
  if (completed < started) fail(409, 'READY_TIME_INVALID', 'completedAt is earlier than startedAt');
  const timeoutMs = (input.readyTimeoutSeconds ?? 120) * 1000;
  if (completed - started > timeoutMs) fail(409, 'READY_TIMEOUT', `loading exceeded ${input.readyTimeoutSeconds ?? 120}s`);
  const skew = Number(input.evidence.clockSkewMs ?? 0);
  if (!Number.isFinite(skew) || Math.abs(skew) > CLOCK_SKEW_LIMIT_MS) {
    fail(409, 'READY_CLOCK_SKEW', `clockSkewMs ${String(input.evidence.clockSkewMs)} exceeds ${CLOCK_SKEW_LIMIT_MS}ms`);
  }
  if (completed > now + CLOCK_SKEW_LIMIT_MS) fail(409, 'READY_CLOCK_SKEW', 'completedAt is in the future beyond the allowed clock skew');
}

function checkManifestAndGrant(input: ValidateReadyEvidenceInput, now: number): void {
  if ((input.manifestStatus ?? 'ACTIVE') === 'SUPERSEDED') fail(409, 'SM_SUPERSEDED', 'SessionManifest has been superseded');
  if (!input.grant || input.grant.status !== 'ACTIVE') fail(403, 'GRANT_NOT_ACTIVE', 'grant is not ACTIVE; Ready is denied');
  if (input.grant.expiresAt && Date.parse(input.grant.expiresAt) <= now) fail(403, 'GRANT_EXPIRED', 'grant expired; Ready is denied');
  if (input.session.revocationEpoch !== input.manifest.revocationEpoch) {
    fail(409, 'READY_SESSION_REVOKED', 'revocation epoch advanced; session is no longer ready-able');
  }
  if (input.session.lease.status === 'REVOKED') fail(409, 'READY_SESSION_REVOKED', 'session lease is revoked');
}

/**
 * 契约 §5：11 步校验。任一失败即返回 FAILED；全部通过才返回 READY/DEGRADED_READY 与已激活 Lease。
 * 声明 result 不作为结论来源：平台按证据逐项推导（界面展示的 result 不参与信任决策）。
 */
export function validateReadyEvidence(input: ValidateReadyEvidenceInput): ReadyEvidenceValidation {
  const now = nowMs(input.now);
  const steps: ReadyEvidenceStep[] = [];
  const usedNonces = new Set(input.usedNonces ?? []);
  let errorCode: string | null = null;
  let entryState: EntryState | null = null;
  let degradedCount = 0;

  const run = (step: number, name: string, fn: () => void): void => {
    if (errorCode) {
      steps.push({ step, name, passed: false, skipped: true });
      return;
    }
    try {
      fn();
      steps.push({ step, name, passed: true });
    } catch (error: any) {
      const code = error?.code ?? 'READY_INVALID';
      if (!errorCode) errorCode = code;
      steps.push({ step, name, passed: false, code, detail: error?.message });
    }
  };

  run(1, 'session-state', () => {
    if (input.evidence.schemaVersion !== READY_EVIDENCE_SCHEMA_VERSION) {
      fail(400, 'READY_UNSUPPORTED_VERSION', `unsupported ready evidence schemaVersion ${String(input.evidence.schemaVersion)}`);
    }
    if (!OPEN_SESSION_STATUSES.has(input.session.status)) {
      // READY/DEGRADED_READY 表示已经完成过一次 Ready：按重放处理，而不是"已终止"。
      const code = ['ACTIVE', 'READY', 'DEGRADED_READY'].includes(input.session.status)
        ? 'READY_REPLAY'
        : 'SESSION_TERMINATED';
      fail(409, code, `session status ${input.session.status} cannot accept Ready evidence`);
    }
  });

  run(2, 'signing-binding', () => {
    const lease = input.evidence.lease ?? {};
    if (input.evidence.sessionId !== input.session.sessionId) fail(409, 'READY_MANIFEST_MISMATCH', 'evidence sessionId does not match session');
    if (input.evidence.sessionManifestId !== input.manifest.sessionManifestId) fail(409, 'READY_MANIFEST_MISMATCH', 'evidence sessionManifestId mismatch');
    if (input.evidence.sessionManifestDigest !== input.session.sessionManifestDigest
      || input.evidence.sessionManifestDigest !== input.manifest.contentDigest) {
      fail(409, 'READY_MANIFEST_MISMATCH', 'evidence sessionManifestDigest does not match the issued manifest');
    }
    if (input.evidence.tenantId !== input.session.tenantId) fail(409, 'READY_MANIFEST_MISMATCH', 'evidence tenantId mismatch');
    if (lease.leaseId !== input.session.lease.leaseId) fail(409, 'READY_LEASE_SEQUENCE_MISMATCH', 'evidence leaseId does not match the issued lease');
    if (lease.sequence !== input.session.lease.sequence) fail(409, 'READY_LEASE_SEQUENCE_MISMATCH', 'evidence lease sequence is stale');
    if (lease.nonce !== input.session.lease.nonce) fail(409, 'READY_NONCE_INVALID', 'evidence lease nonce does not match the issued lease');
    if (usedNonces.has(String(lease.nonce))) fail(409, 'READY_REPLAY', 'ready evidence nonce was already used');
  });

  run(3, 'signature', () => checkSignature(input));
  run(4, 'resource-eligibility', () => checkResource(input, now));

  run(5, 'mandatory-entries', () => {
    const entries = normalizeManifestEntries(input.manifest.entries);
    entryState = checkMandatoryEntries(input, entries);
  });

  run(6, 'optional-and-connectors', () => {
    if (!entryState) fail(409, 'READY_INVALID', 'manifest entries are unavailable');
    degradedCount = checkOptionalAndConnectors(input, entryState);
  });

  run(7, 'pep', () => {
    if (!entryState) fail(409, 'READY_INVALID', 'manifest entries are unavailable');
    checkPep(input, entryState.entries);
  });

  run(8, 'runtime-config-and-executor', () => checkRuntime(input));
  run(9, 'time-and-clock', () => checkTime(input, now));
  run(10, 'manifest-grant-revocation', () => checkManifestAndGrant(input, now));

  const outcome: { lease?: SessionLease; computed: 'READY' | 'DEGRADED' | 'FAILED' } = { computed: 'FAILED' };
  const declaredResult = typeof input.evidence.result === 'string' ? input.evidence.result : null;
  run(11, 'result-and-lease-activation', () => {
    if (!declaredResult || !EVIDENCE_RESULTS.has(declaredResult)) fail(422, 'READY_RESULT_INVALID', 'evidence.result must be READY/DEGRADED/FAILED');
    if (!entryState) fail(409, 'READY_INVALID', 'manifest entries are unavailable');
    outcome.computed = degradedCount > 0 ? 'DEGRADED' : 'READY';
    if (declaredResult === 'FAILED') fail(422, 'READY_EVIDENCE_FAILED', 'resource reported FAILED; lease stays ISSUED');
    if (declaredResult !== outcome.computed) {
      fail(422, 'READY_RESULT_MISMATCH', `declared result ${declaredResult} does not match evidence (${outcome.computed})`);
    }
    if (outcome.computed === 'DEGRADED' && input.allowDegradedReady === false) {
      fail(422, 'READY_DEGRADED_FORBIDDEN', 'DD-31 policy forbids DEGRADED_READY from entering ACTIVE');
    }
    outcome.lease = activateSessionLease(input.session.lease, {
      now,
      readyValidated: true,
      sessionManifestDigest: input.evidence.sessionManifestDigest,
      signing: input.signing,
    });
  });

  const ok = errorCode === null && outcome.computed !== 'FAILED';
  return {
    ok,
    status: ok ? (outcome.computed === 'DEGRADED' ? 'DEGRADED_READY' : 'READY') : 'FAILED',
    computedResult: outcome.computed,
    declaredResult,
    errorCode,
    steps,
    ...(outcome.lease ? { lease: outcome.lease } : {}),
  };
}
