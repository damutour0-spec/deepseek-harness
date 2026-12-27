// item 117 / M4-B3 隔离 LAB：本地真实 node-agent 会话协议宿主进程（lab-only）。
//
// 这是独立的 Node 进程，加载 node-agent 生产模块：
//   - node-agent/node-agent.mjs 的 createNodeSessionProtocol（生产装配：session-client / session-loader /
//     session-ready / session-protocol + transport.mjs），走真实 HTTP 到隔离 LAB 治理面（经由本地
//     mTLS 终止替身代理注入 X-Client-Cert-Fingerprint）；
//   - 不运行 node-agent daemon main()（不做 enrollment/心跳/DSH 激活；真实 DSH/PEP 激活证据由
//     LAB 注入，并在证据中明示为 lab-only 运行时事实）。
//
// 输出：写出 JSON 结果文件（stdout 仅状态行，不含 token/私钥/nonce）。
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  digestOf,
  normalizeSessionEntries,
} from '../../../node-agent/session-protocol.mjs';
import { loadSessionEntries } from '../../../node-agent/session-loader.mjs';
import { createNodeSessionProtocol } from '../../../node-agent/node-agent.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const D = (char) => `sha256:${char.repeat(64)}`;
const OUTPUT_PATH = process.argv[2] ? String(process.argv[2]) : null;
if (!OUTPUT_PATH) {
  console.error('usage: node node-agent-host.mjs <output.json>');
  process.exit(2);
}

// LAB-only runtime facts that a real DSH activation would supply (documented as injected, not production).
const LAB_POLICY_VERSION = process.env.ITEM117_LAB_POLICY_VERSION ?? 'pol.item117.lab';
const LAB_PEP = {
  policyVersion: LAB_POLICY_VERSION,
  toolGrantVerifierVersion: '1.0.0',
  sessionOverlayVersion: '1.0.0',
  enforcementPoints: ['LOCAL_PEP', 'GATEWAY_PEP'],
  evidenceRef: digestOf({ lab: 'item117-m4-b3', pepInjectedBy: 'node-agent-host.mjs' }),
  guardInstalled: true,
};

function contextEntry(metadataOverrides = {}) {
  return {
    type: 'CONTEXT',
    ref: 'context.mfg-item-order',
    assetId: 'context.mfg-item-order',
    version: '1.2.0',
    assetVersionId: 'context.mfg-item-order@1.2.0',
    indexBuildId: null,
    providerRef: 'cp-item117-context@1.2.0',
    delivery: 'REFERENCE',
    digest: D('b'),
    accessScope: 'tenant:tenant-a',
    required: true,
    mandatory: true,
    metadata: {
      schemaVersion: 'eaagp.context/v1',
      supportedSections: ['work', 'realtime'],
      freshnessSeconds: 30,
      sourceKind: 'request-facts',
      verificationDigest: D('c'),
      evaluationRunId: 'aer.ctx.item117.lab',
      ...metadataOverrides,
    },
  };
}

function codeOf(fn) {
  try {
    fn();
    return { threw: false, code: null, message: null };
  } catch (error) {
    return { threw: true, code: error?.code ?? null, message: error?.message ?? String(error) };
  }
}

function collectKeys(value, out = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, out);
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      out.add(key);
      collectKeys(child, out);
    }
  }
  return out;
}

async function runNodeChecks() {
  const checks = [];
  const push = (id, pass, detail) => checks.push({ id, pass: Boolean(pass), ...detail });

  // 1) 正向回显 + 未知键丢弃（node-agent/session-protocol.mjs normalizeSessionEntries）
  const positive = codeOf(() => normalizeSessionEntries([contextEntry({ unknownKey: 'drop-me-node' })]));
  if (positive.threw) {
    push('node-context-echo-unknown-key-dropped', false, { error: positive });
  } else {
    const [entry] = normalizeSessionEntries([contextEntry({ unknownKey: 'drop-me-node' })]);
    const metadata = entry.metadata ?? {};
    push('node-context-echo-unknown-key-dropped',
      metadata.verificationDigest === D('c')
        && metadata.evaluationRunId === 'aer.ctx.item117.lab'
        && !Object.prototype.hasOwnProperty.call(metadata, 'unknownKey'),
      {
        normalizedMetadata: metadata,
        metadataKeys: Object.keys(metadata).sort(),
        unknownKeyPresent: Object.prototype.hasOwnProperty.call(metadata, 'unknownKey'),
      });
  }

  // 2) 空 / 空白 evaluationRunId → MF_INVALID_CONTEXT_ENTRY
  for (const [id, value] of [['node-empty-evaluationRunId', ''], ['node-whitespace-evaluationRunId', '   ']]) {
    const result = codeOf(() => normalizeSessionEntries([contextEntry({ evaluationRunId: value })]));
    push(id, result.threw && result.code === 'MF_INVALID_CONTEXT_ENTRY', {
      input: { evaluationRunId: JSON.stringify(value) },
      expectedCode: 'MF_INVALID_CONTEXT_ENTRY',
      observed: result,
    });
  }

  // 3) 非法 verificationDigest → MF_BAD_DIGEST
  for (const [id, value] of [
    ['node-bad-verificationDigest', 'sha256:not-a-digest'],
    ['node-uppercase-verificationDigest', `sha256:${'A'.repeat(64)}`],
  ]) {
    const result = codeOf(() => normalizeSessionEntries([contextEntry({ verificationDigest: value })]));
    push(id, result.threw && result.code === 'MF_BAD_DIGEST', {
      input: { verificationDigest: value },
      expectedCode: 'MF_BAD_DIGEST',
      observed: result,
    });
  }

  // 4) metadata 8 KiB 上限不变 → MF_INVALID_ENTRY
  const oversized = codeOf(() => normalizeSessionEntries([contextEntry({ note: 'x'.repeat(9 * 1024) })]));
  push('node-oversize-metadata-8kib', oversized.threw && oversized.code === 'MF_INVALID_ENTRY', {
    metadataBytes: Buffer.byteLength(JSON.stringify(contextEntry({ note: 'x'.repeat(9 * 1024) }).metadata), 'utf8'),
    expectedCode: 'MF_INVALID_ENTRY',
    observed: oversized,
  });

  // 5) 禁止正文键 → MF_INVALID_CONTEXT_ENTRY（不注入正文）
  const forbidden = codeOf(() => normalizeSessionEntries([contextEntry({ content: 'BODY-MUST-NOT-BE-INJECTED' })]));
  push('node-forbidden-body-key', forbidden.threw && forbidden.code === 'MF_INVALID_CONTEXT_ENTRY', {
    expectedCode: 'MF_INVALID_CONTEXT_ENTRY',
    observed: forbidden,
  });

  // 6) 装载 = 仅登记引用：materialized=false / registered=true / 无 path / 不落盘 / 无正文
  const tmpRoot = join(process.env.ITEM117_LAB_TMP_DIR ?? join(HERE, '.tmp'), 'node-selfcheck');
  rmSync(tmpRoot, { recursive: true, force: true });
  const artifactRoot = join(tmpRoot, 'artifacts');
  mkdirSync(tmpRoot, { recursive: true });
  try {
    const manifest = {
      sessionId: 'ses.item117.node.selfcheck',
      contentDigest: D('9'),
      entries: [contextEntry({ unknownKey: 'drop-me-node' })],
      lease: { nonce: 'lab-selfcheck-nonce' },
    };
    const report = await loadSessionEntries({
      manifest,
      now: new Date().toISOString(),
      artifactRoot,
    });
    const record = report.loaded.find((item) => item.type === 'CONTEXT');
    const sessionDir = join(artifactRoot, manifest.sessionId);
    const filesOnDisk = existsSync(sessionDir) ? readdirSync(sessionDir, { recursive: true }) : [];
    const keys = [...collectKeys(record ?? {})].sort();
    const forbiddenKeys = ['text', 'content', 'body', 'chunks', 'chunk', 'endpoint', 'secret', 'credentials', 'users'];
    const leakedKeys = keys.filter((key) => forbiddenKeys.includes(String(key).toLowerCase()));
    const pass = report.status === 'READY'
      && Boolean(record)
      && record.status === 'LOADED'
      && record.delivery === 'REFERENCE'
      && record.materialized === false
      && record.registered === true
      && !Object.prototype.hasOwnProperty.call(record, 'path')
      && record.reference?.metadata?.verificationDigest === D('c')
      && record.reference?.metadata?.evaluationRunId === 'aer.ctx.item117.lab'
      && !Object.prototype.hasOwnProperty.call(record.reference?.metadata ?? {}, 'unknownKey')
      && filesOnDisk.length === 0
      && leakedKeys.length === 0;
    push('node-load-reference-only', pass, {
      loadStatus: report.status,
      failures: report.failures,
      degraded: report.degraded,
      record,
      contextRefs: report.contextRefs,
      filesOnDisk,
      leakedBodyKeys: leakedKeys,
    });
  } catch (error) {
    push('node-load-reference-only', false, { error: error?.message ?? String(error), code: error?.code ?? null });
  }
  return checks;
}

function summarizeManifest(manifest) {
  if (!manifest || typeof manifest !== 'object') return null;
  return {
    schemaVersion: manifest.schemaVersion,
    sessionId: manifest.sessionId,
    sessionManifestId: manifest.sessionManifestId,
    tenantId: manifest.tenantId,
    contentDigest: manifest.contentDigest,
    signingKeyId: manifest.signingKeyId,
    releaseId: manifest.releaseId,
    releaseManifestId: manifest.releaseManifestId,
    releaseManifestDigest: manifest.releaseManifestDigest,
    authorization: manifest.authorization,
    runtimeConfig: manifest.runtimeConfig,
    lease: {
      leaseId: manifest.lease?.leaseId,
      issuedAt: manifest.lease?.issuedAt,
      expiresAt: manifest.lease?.expiresAt,
      audience: manifest.lease?.audience,
      sequence: manifest.lease?.sequence,
      noncePresent: typeof manifest.lease?.nonce === 'string' && manifest.lease.nonce.length > 0,
    },
    entries: manifest.entries,
    signature: manifest.signature
      ? {
        alg: manifest.signature.alg,
        keyId: manifest.signature.keyId,
        purpose: manifest.signature.purpose,
        signedAt: manifest.signature.signedAt,
        valuePresent: typeof manifest.signature.value === 'string' && manifest.signature.value.length > 0,
      }
      : null,
  };
}

async function main() {
  const startedAt = new Date().toISOString();
  const checks = await runNodeChecks();

  const client = createNodeSessionProtocol({
    pep: () => LAB_PEP,
    executorVersions: () => ({
      dsh: process.env.DSH_RUNTIME_VERSION ?? '0.2.2-rc.1',
      nodeAgent: '1.0.0',
    }),
    runtimeRequirements: { minRuntimeVersion: '0.2.1', maxRuntimeVersion: '0.3.0' },
  });

  let pending = [];
  let pendingError = null;
  try {
    pending = await client.listPending();
  } catch (error) {
    pendingError = { code: error?.code ?? null, message: error?.message ?? String(error) };
  }

  const expectedSessionId = process.env.ITEM117_EXPECTED_SESSION_ID || null;
  const targets = (Array.isArray(pending) ? pending : [])
    .map((item) => item?.sessionId ?? item?.id ?? null)
    .filter((sessionId) => sessionId && (!expectedSessionId || sessionId === expectedSessionId));

  const runs = [];
  for (const sessionId of targets) {
    try {
      const result = await client.runSession(sessionId);
      runs.push({
        sessionId,
        ok: result.ok,
        phase: result.phase,
        errorCode: result.errorCode ?? null,
        fetched: result.fetched
          ? {
            headerDigest: result.fetched.headerDigest ?? null,
            manifest: summarizeManifest(result.fetched.manifest),
            verification: result.fetched.verification
              ? { ok: result.fetched.verification.ok, checks: result.fetched.verification.checks, failures: result.fetched.verification.failures }
              : null,
            outerSession: {
              sessionId: result.fetched.session?.sessionId ?? null,
              status: result.fetched.session?.status ?? null,
              tenantId: result.fetched.session?.tenantId ?? null,
              sessionManifestDigest: result.fetched.session?.sessionManifestDigest ?? null,
              revocationEpoch: result.fetched.session?.revocationEpoch ?? null,
              leaseStatus: result.fetched.session?.lease?.status ?? null,
            },
            serverTime: result.fetched.serverTime ?? null,
          }
          : null,
        loadReport: result.loadReport ?? null,
        evidence: result.evidence
          ? {
            schemaVersion: result.evidence.schemaVersion,
            readyEvidenceId: result.evidence.readyEvidenceId,
            sessionId: result.evidence.sessionId,
            sessionManifestId: result.evidence.sessionManifestId,
            sessionManifestDigest: result.evidence.sessionManifestDigest,
            tenantId: result.evidence.tenantId,
            lease: {
              leaseId: result.evidence.lease?.leaseId ?? null,
              sequence: result.evidence.lease?.sequence ?? null,
              noncePresent: typeof result.evidence.lease?.nonce === 'string' && result.evidence.lease.nonce.length > 0,
            },
            resource: result.evidence.resource
              ? {
                resourceId: result.evidence.resource.resourceId,
                attestationDigest: result.evidence.resource.attestationDigest,
                certificateFingerprintPresent: Boolean(result.evidence.resource.certificateFingerprint),
                nodeKeyId: result.evidence.resource.nodeKeyId,
              }
              : null,
            loaded: result.evidence.loaded,
            connectors: result.evidence.connectors,
            pep: result.evidence.pep,
            runtimeConfigApplied: result.evidence.runtimeConfigApplied,
            executorVersions: result.evidence.executorVersions,
            degraded: result.evidence.degraded,
            result: result.evidence.result,
            startedAt: result.evidence.startedAt,
            completedAt: result.evidence.completedAt,
            error: result.evidence.error,
            signature: result.evidence.signature
              ? {
                alg: result.evidence.signature.alg,
                keyId: result.evidence.signature.keyId,
                purpose: result.evidence.signature.purpose,
                signedAt: result.evidence.signature.signedAt,
                valuePresent: typeof result.evidence.signature.value === 'string' && result.evidence.signature.value.length > 0,
              }
              : null,
          }
          : null,
        preflight: result.preflight ?? null,
        submission: result.submission
          ? {
            ok: result.submission.ok ?? null,
            httpStatus: result.submission.httpStatus ?? null,
            status: result.submission.status ?? null,
            errorCode: result.submission.errorCode ?? null,
            lease: result.submission.lease
              ? { leaseId: result.submission.lease.leaseId ?? null, status: result.submission.lease.status ?? null }
              : null,
            body: result.submission.body ?? result.submission.error ?? null,
          }
          : null,
      });
    } catch (error) {
      runs.push({
        sessionId,
        ok: false,
        phase: 'exception',
        errorCode: error?.code ?? null,
        error: error?.message ?? String(error),
      });
    }
  }

  const output = {
    host: 'item117-node-agent-host',
    startedAt,
    completedAt: new Date().toISOString(),
    process: {
      pid: process.pid,
      node: process.version,
      cwd: process.cwd(),
      controlPlane: process.env.CONTROL_PLANE ?? null,
      nodeId: process.env.NODE_ID ?? null,
      instanceId: process.env.INSTANCE_ID ?? null,
      artifactRoot: process.env.ARTIFACT_ROOT ?? null,
      sessionProtocolEnabled: process.env.SESSION_PROTOCOL_ENABLED === 'true',
      transport: 'node-agent/transport.mjs transportRequest (HTTP to local lab mTLS-termination-standin proxy)',
      pepEvidenceInjectedByLab: true,
      labPolicyVersion: LAB_POLICY_VERSION,
    },
    resource: {
      resourceId: client.resourceId,
      tenantId: client.tenantId,
      identityKeyId: client.identity.keyId,
    },
    nodeChecks: checks,
    pending: pending.map((item) => ({
      sessionId: item?.sessionId ?? item?.id ?? null,
      status: item?.status ?? null,
      tenantId: item?.tenantId ?? null,
      resourceId: item?.resourceId ?? null,
    })),
    pendingError,
    runs,
    expectedSessionId,
  };
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  console.log(`[node-agent-host] wrote ${OUTPUT_PATH} (checks=${checks.length}, pending=${pending.length}, runs=${runs.length})`);
  process.exit(0);
}

main().catch((error) => {
  console.error(`[node-agent-host] fatal: ${error?.message ?? String(error)}`);
  try {
    writeFileSync(OUTPUT_PATH, `${JSON.stringify({
      host: 'item117-node-agent-host',
      fatal: { name: error?.name ?? null, code: error?.code ?? null, message: error?.message ?? String(error), stack: String(error?.stack ?? '').split('\n').slice(0, 8) },
    }, null, 2)}\n`, 'utf8');
  } catch { /* ignore */ }
  process.exit(1);
});
