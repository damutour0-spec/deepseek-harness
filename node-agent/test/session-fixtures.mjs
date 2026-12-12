// DELIV 会话协议测试夹具：按契约构造签名 SessionManifest / Resource / Ready 输入。
// 只使用测试生成的 Ed25519 密钥与协议原语，不连接治理面、不冒充真实 DSH 运行时。
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import {
  READY_EVIDENCE_SCHEMA_VERSION,
  SESSION_MANIFEST_SCHEMA_VERSION,
  bodyDigest,
  digestOf,
  digestOfBytes,
  keyIdForPublicKey,
  signEnvelope,
} from '../session-protocol.mjs';
import { loadSessionEntries } from '../session-loader.mjs';
import { buildPepEvidence, buildReadyEvidence } from '../session-ready.mjs';

export const D = (char) => `sha256:${char.repeat(64)}`;
export const T0 = '2026-11-16T00:00:00.000Z';
export const NOW = '2026-11-16T00:00:20.000Z';
export const RESOURCE_ID = 'dshres.tenant-a.node-01.dsh-01';
export const TENANT_ID = 'tenant-a';

export function createKey() {
  const pair = generateKeyPairSync('ed25519');
  const privateKey = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString().trim();
  return { privateKey, publicKey, keyId: keyIdForPublicKey(publicKey) };
}

function signManifestBody(body, key) {
  const { contentDigest: _contentDigest, signature: _signature, ...rest } = body;
  const contentDigest = bodyDigest(rest);
  const schemaVersion = rest.schemaVersion || SESSION_MANIFEST_SCHEMA_VERSION;
  return {
    ...rest,
    contentDigest,
    signature: signEnvelope('session-manifest', schemaVersion, contentDigest, key),
  };
}

function reSignEvidence(evidence, key) {
  const { signature: _signature, ...body } = evidence;
  return {
    ...body,
    signature: signEnvelope('ready-evidence', READY_EVIDENCE_SCHEMA_VERSION, bodyDigest(body), key),
  };
}

export function createEntries(artifactDigest, runtimeConfigDigest) {
  return [
    {
      type: 'ROLE', ref: 'role.quality-analysis', version: '1.2', digest: D('a'), delivery: 'CONFIG', mandatory: true,
      metadata: { roleSpecDigest: D('1') },
    },
    {
      type: 'SKILL', ref: 'skill.quality.anomaly-analysis', version: '1.4.0', digest: artifactDigest, delivery: 'ARTIFACT', mandatory: true,
      metadata: { contentDigest: artifactDigest, entry: 'SKILL.md', mediaType: 'text/markdown' },
    },
    {
      type: 'TOOL', ref: 'tool.mes.read_workorder', version: '2.1.0', digest: D('c'), delivery: 'GATEWAY', mandatory: true,
      metadata: { runtimeToolName: 'mcp__mes__read_workorder', executionMode: 'GATEWAY', namespace: 'mcp__mes__read_workorder', riskClass: 'LOW' },
    },
    {
      type: 'POLICY', ref: 'policy.quality-analysis', version: 'pol_20261101', digest: D('d'), delivery: 'CONFIG', mandatory: true,
      metadata: { policyRef: 'policy.quality-analysis', policyVersion: 'pol_20261101' },
    },
    {
      type: 'RUNTIME', ref: 'dsh', version: '0.2.2-rc.1', digest: D('e'), delivery: 'CONFIG', mandatory: true,
      metadata: {
        runtimeConfigDigest,
        timeoutMs: 900000,
        maxConcurrency: 4,
        offlinePolicy: { mode: 'TTL_ONLY', maxOfflineSeconds: 900, highRiskToolsAllowed: false },
      },
    },
    {
      type: 'MODEL', ref: 'mp.quality.default', version: '1', digest: D('7'), delivery: 'REFERENCE', mandatory: false,
      metadata: { modelProfileId: 'mp.quality.default', endpointRef: 'ep.ai.internal' },
    },
    {
      type: 'KB', ref: 'kb.qms.sop', version: '2.0.0', digest: D('6'), delivery: 'CONNECTOR', mandatory: false,
      metadata: { connectorRef: 'connector.qms', kbId: 'kb.qms.sop' },
    },
  ];
}

export function createSessionFixture(options = {}) {
  const sessionKey = options.sessionKey ?? createKey();
  const resourceKey = options.resourceKey ?? createKey();
  const artifact = options.artifact ?? Buffer.from('# SKILL.md\n异常分析流程 v1\n', 'utf8');
  const artifactDigest = digestOfBytes(artifact);
  const runtimeConfigDigest = digestOf({
    timeoutMs: 900000,
    maxConcurrency: 4,
    resourceLimits: {},
    offlinePolicy: { mode: 'TTL_ONLY', maxOfflineSeconds: 900, highRiskToolsAllowed: false },
  });
  const entries = options.entries ?? createEntries(artifactDigest, runtimeConfigDigest);
  const lease = {
    leaseId: 'lease.test-001',
    issuedAt: T0,
    expiresAt: '2026-11-16T00:05:00.000Z',
    renewAfter: '2026-11-16T00:03:20.000Z',
    nonce: randomBytes(16).toString('base64url'),
    audience: RESOURCE_ID,
    sequence: 1,
    ...(options.lease ?? {}),
  };

  const body = {
    schemaVersion: SESSION_MANIFEST_SCHEMA_VERSION,
    sessionManifestId: 'sman.test-001',
    sessionId: 'ses.test-001',
    tenantId: TENANT_ID,
    principal: { userId: 'zhangsan', orgPositionIds: ['pos.quality.analyst'], subjectType: 'ORG_POSITION' },
    resource: { resourceId: RESOURCE_ID, attestationDigest: D('5'), runtimeVersion: '0.2.2-rc.1' },
    roleId: 'role.quality-analysis',
    roleRevision: '1.2',
    releaseId: 'rel_001',
    releaseManifestId: 'rmf_001',
    releaseManifestDigest: D('8'),
    resolvedVersion: { releaseId: 'rel_001', revision: 3, digest: D('8'), reason: 'GRANT_PINNED' },
    entries,
    authorization: {
      grantId: 'agr_001',
      grantDigest: D('9'),
      allowedCapabilities: {
        skills: ['skill.quality.anomaly-analysis@1.4.0'],
        tools: ['tool.mes.read_workorder@2.1.0'],
        contexts: [],
        dataScopes: ['QMS-READ'],
      },
      policyVersion: 'pol_20261101',
      toolExecutionModes: ['GATEWAY'],
      dataFlowPolicy: { mode: 'DENY_BY_DEFAULT', rulesRef: null },
      offlinePolicy: { mode: 'TTL_ONLY', maxOfflineSeconds: 900, highRiskToolsAllowed: false },
    },
    runtimeConfig: { timeoutMs: 900000, maxConcurrency: 4, resourceLimits: {}, digest: runtimeConfigDigest },
    modelProfile: { modelProfileId: 'mp.quality.default', endpointRef: 'ep.ai.internal', paramsDigest: D('7'), secretRef: null },
    memoryRefs: [],
    kbRefs: [{ kbId: 'kb.qms.sop', connectorRef: 'connector.qms' }],
    lease,
    revocationEpoch: 1,
    createdAt: T0,
    signingKeyId: sessionKey.keyId,
  };
  const manifest = signManifestBody(body, sessionKey);

  const resource = {
    resourceId: RESOURCE_ID,
    tenantId: TENANT_ID,
    status: 'REGISTERED',
    attestationDigest: D('5'),
    attestationExpiresAt: '2027-01-01T00:00:00.000Z',
    runtimeVersion: '0.2.2-rc.1',
    certificateFingerprint: D('b'),
    nodeKeyId: resourceKey.keyId,
  };
  const activation = {
    presetId: 'preset.quality',
    toolAllow: ['read'],
    toolDeny: ['write'],
    guardWrites: true,
    mcpGatewayEnforcement: true,
    visibleTools: ['read'],
  };
  const grant = { grantId: 'agr_001', tenantId: TENANT_ID, status: 'ACTIVE', expiresAt: null };
  const pep = buildPepEvidence(activation, { policyVersion: 'pol_20261101' });

  const fetchArtifact = options.fetchArtifact ?? (async ({ entry }) => (entry.type === 'SKILL' ? artifact : null));
  const probeConnector = options.probeConnector ?? (async () => ({ status: 'CONNECTED', version: '2.0.0', endpointScope: 'qms.internal' }));
  const applyConfig = options.applyConfig ?? (async ({ entry }) => (
    entry.type === 'RUNTIME'
      ? { applied: true, digest: entry.metadata.runtimeConfigDigest }
      : { applied: true, source: 'signed-manifest' }
  ));

  const load = (loadOptions = {}) => loadSessionEntries({
    manifest,
    now: NOW,
    durationMs: 0,
    artifactRoot: null,
    fetchArtifact,
    probeConnector,
    applyConfig,
    ...loadOptions,
  });

  const buildEvidence = (loadReport, evidenceOptions = {}) => buildReadyEvidence({
    manifest,
    loadReport,
    identity: resourceKey,
    resource,
    pep,
    executorVersions: { dsh: '0.2.2-rc.1', nodeAgent: '1.0.0' },
    now: NOW,
    ...evidenceOptions,
  });

  const withEntries = (mutate) => {
    const nextEntries = JSON.parse(JSON.stringify(entries));
    mutate(nextEntries);
    return signManifestBody({ ...body, entries: nextEntries }, sessionKey);
  };

  return {
    sessionKey,
    resourceKey,
    artifact,
    artifactDigest,
    runtimeConfigDigest,
    entries,
    manifest,
    resource,
    activation,
    grant,
    pep,
    now: NOW,
    fetchArtifact,
    probeConnector,
    applyConfig,
    load,
    buildEvidence,
    withEntries,
    signManifest: (nextBody) => signManifestBody(nextBody, sessionKey),
    reSignEvidence: (evidence) => reSignEvidence(evidence, resourceKey),
    reSignWithKey: (evidence, key) => reSignEvidence(evidence, key),
    trustedSessionKeys: [{ keyId: sessionKey.keyId, publicKey: sessionKey.publicKey }],
    trustedResourceKeys: [{ keyId: resourceKey.keyId, publicKey: resourceKey.publicKey }],
  };
}
