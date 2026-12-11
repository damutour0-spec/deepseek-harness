// DELIV 切片测试夹具：只构造契约对象与 Ed25519 密钥，不连接数据库/不冒充真实 DSH。
import { generateKeyPairSync } from 'node:crypto';
import { keyIdForPublicKey } from '../src/release-signing.ts';
import {
  RELEASE_MANIFEST_SCHEMA_VERSION,
  READY_EVIDENCE_SCHEMA_VERSION,
  bodyDigest,
  signDetached,
} from '../src/delivery/schema.ts';
import { buildSessionManifest } from '../src/delivery/session-manifest.ts';

export const D = (char) => `sha256:${char.repeat(64)}`;
export const T0 = '2026-11-16T00:00:00.000Z';
export const T1 = '2026-11-16T00:00:05.000Z';

function config() {
  const pair = generateKeyPairSync('ed25519');
  const privateKey = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  return { privateKey, publicKey, keyId: keyIdForPublicKey(publicKey) };
}

function releaseEntries() {
  return [
    {
      type: 'ROLE', ref: 'role.quality-analysis', version: '1.2', digest: D('a'), delivery: 'CONFIG', mandatory: true,
      metadata: { roleSpecDigest: D('1'), behaviorRulesDigest: D('2'), ioConstraintsDigest: D('3') },
    },
    {
      type: 'SKILL', ref: 'skill.quality.anomaly-analysis', version: '1.4.0', digest: D('b'), delivery: 'ARTIFACT', mandatory: true,
      metadata: { contentDigest: D('b'), entry: 'SKILL.md', filesDigest: D('4'), mediaType: 'text/markdown', size: 18342 },
    },
    {
      type: 'TOOL', ref: 'tool.mes.read_workorder', version: '2.1.0', digest: D('c'), delivery: 'GATEWAY', mandatory: true,
      metadata: { runtimeToolName: 'tool.mes.read_workorder', schemaDigest: D('c'), executionMode: 'GATEWAY', namespace: 'mfg', riskClass: 'LOW' },
    },
    {
      type: 'POLICY', ref: 'policy.quality-analysis', version: 'pol_20261101', digest: D('d'), delivery: 'CONFIG', mandatory: true,
      metadata: { policyRef: 'policy.quality-analysis', policyVersion: 'pol_20261101', pdpPoints: ['PDP_SESSION'] },
    },
    {
      type: 'RUNTIME', ref: 'dsh', version: '0.2.2-rc.1', digest: D('e'), delivery: 'CONFIG', mandatory: true,
      metadata: {
        runtimeConfigDigest: D('f'), timeoutMs: 900000, maxConcurrency: 4,
        offlinePolicy: { mode: 'TTL_ONLY', maxOfflineSeconds: 900, highRiskToolsAllowed: false },
      },
    },
    {
      type: 'KB', ref: 'kb.qms.sop', version: '2.0.0', digest: D('6'), delivery: 'CONNECTOR', mandatory: false,
      metadata: { connectorRef: 'connector.qms', kbId: 'kb.qms.sop' },
    },
  ];
}

export function createDeliveryFixture() {
  const releaseConfig = config();
  const sessionConfig = config();
  const leaseConfig = config();
  const resourceConfig = config();

  const buildReleaseManifest = (overrides = {}) => {
    const body = {
      schemaVersion: RELEASE_MANIFEST_SCHEMA_VERSION,
      releaseManifestId: 'rmf.test-001',
      tenantId: 'tenant-a',
      roleId: 'role.quality-analysis',
      roleRevision: '1.2',
      rolePackageId: 'rpkg_001',
      rolePackageDigest: D('7'),
      releaseId: 'rel_001',
      releaseContentDigest: D('8'),
      artifactId: 'art_001',
      compilerVersion: 'dsh-compiler-0.3.0',
      runtimeRequirements: {
        runtimeType: 'dsh', minRuntimeVersion: '0.2.1', maxRuntimeVersion: '0.3.0',
        requiredCapabilities: ['executable'], os: ['windows'], arch: ['x64'],
      },
      entries: releaseEntries(),
      policyRef: { policyVersion: 'pol_20261101', digest: D('9') },
      createdAt: T0,
      createdBy: 'svc.test',
      signingKeyId: releaseConfig.keyId,
      ...overrides,
    };
    const contentDigest = bodyDigest(body);
    return {
      ...body,
      contentDigest,
      signature: signDetached('release-manifest', RELEASE_MANIFEST_SCHEMA_VERSION, contentDigest, releaseConfig),
    };
  };

  const grant = (overrides = {}) => ({
    grantId: 'agr_001',
    tenantId: 'tenant-a',
    status: 'ACTIVE',
    subject: { userId: 'zhangsan', orgPositionIds: ['pos.quality.analyst'] },
    releaseId: 'rel_001',
    releaseContentDigest: D('8'),
    allowedCapabilities: {
      skills: ['skill.quality.anomaly-analysis@1.4.0'],
      tools: ['tool.mes.read_workorder@2.1.0'],
      contexts: [],
      dataScopes: ['QMS-READ'],
    },
    expiresAt: null,
    revision: 3,
    ...overrides,
  });

  const resource = (overrides = {}) => ({
    resourceId: 'dshres.tenant-a.node-01.dsh-01',
    tenantId: 'tenant-a',
    status: 'REGISTERED',
    attestationDigest: D('5'),
    attestationExpiresAt: '2027-01-01T00:00:00.000Z',
    runtimeVersion: '0.2.2-rc.1',
    nodeKeyId: resourceConfig.keyId,
    ...overrides,
  });

  const principal = { userId: 'zhangsan', orgPositionIds: ['pos.quality.analyst'], displayRef: '质量分析岗' };

  const buildSession = (overrides = {}) => buildSessionManifest({
    principal,
    grant: grant(),
    resource: resource(),
    releaseManifest: buildReleaseManifest(),
    releaseTrustedKeys: [{ keyId: releaseConfig.keyId, publicKey: releaseConfig.publicKey }],
    now: T0,
    signing: sessionConfig,
    leaseSigning: leaseConfig,
    ...overrides,
  });

  const buildReadyEvidence = (session, overrides = {}) => {
    const manifest = session.manifest;
    const evidence = {
      schemaVersion: READY_EVIDENCE_SCHEMA_VERSION,
      readyEvidenceId: 'rev.test-001',
      sessionId: manifest.sessionId,
      sessionManifestId: manifest.sessionManifestId,
      sessionManifestDigest: manifest.contentDigest,
      lease: { leaseId: session.lease.leaseId, nonce: session.lease.nonce, sequence: session.lease.sequence },
      tenantId: manifest.tenantId,
      resource: {
        resourceId: manifest.resource.resourceId,
        attestationDigest: D('5'),
        certificateFingerprint: D('c'),
        nodeKeyId: resourceConfig.keyId,
      },
      loaded: manifest.entries.map((entry) => ({
        type: entry.type, ref: entry.ref, version: entry.version, digest: entry.digest,
        status: 'LOADED', loadedAt: T1,
      })),
      connectors: [{ ref: 'connector.qms', type: 'KB', status: 'CONNECTED', version: '2.0.0', endpointScope: 'qms.internal' }],
      pep: {
        policyVersion: 'pol_20261101',
        toolGrantVerifierVersion: '1.0.0',
        enforcementPoints: ['GATEWAY_PEP'],
        sessionOverlayVersion: '1.0.0',
        evidenceRef: D('d'),
        guardInstalled: true,
      },
      runtimeConfigApplied: { applied: true, digest: manifest.runtimeConfig.digest, appliedAt: T1 },
      executorVersions: { dsh: '0.2.2-rc.1', nodeAgent: '1.8.0', toolExecutors: {}, mcpServers: { qms: '2.0.0' } },
      clockSkewMs: 12,
      degraded: [],
      result: 'READY',
      startedAt: T1,
      completedAt: T1,
      error: null,
      ...overrides,
    };
    evidence.signature = signDetached(
      'ready-evidence', READY_EVIDENCE_SCHEMA_VERSION, bodyDigest(evidence), resourceConfig,
    );
    return evidence;
  };

  return {
    releaseConfig,
    sessionConfig,
    leaseConfig,
    resourceConfig,
    buildReleaseManifest,
    grant,
    resource,
    principal,
    buildSession,
    buildReadyEvidence,
    trustedSessionKeys: [{ keyId: sessionConfig.keyId, publicKey: sessionConfig.publicKey }],
    trustedLeaseKeys: [{ keyId: leaseConfig.keyId, publicKey: leaseConfig.publicKey }],
    trustedResourceKeys: [{ keyId: resourceConfig.keyId, publicKey: resourceConfig.publicKey }],
  };
}
