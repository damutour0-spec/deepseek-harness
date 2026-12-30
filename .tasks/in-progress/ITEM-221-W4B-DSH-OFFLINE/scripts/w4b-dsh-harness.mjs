#!/usr/bin/env node
// ============================================================================
// Wave 4 W4-B — Generalized Real DSH 0.2.2-rc.1 + Governance 43d4638d Harness
// ============================================================================
// Evolved from final Stage 1 harness (9e5141ba...) per Owner F1-F7 rulings:
//   - F1 = Option A: Real read-only QMS MySQL (eaagp_ro, distinct from W3 RO-1
//     Postgres eaagp_ro) + ERP Oracle (LCCS); erp-ssh.json FORBIDDEN; never
//     presents mock adapters as real external backend acceptance.
//   - F2 = Option A: Pinned candidate governance image 43d4638d (ad240d5, PR #170/#172);
//     production rollback anchor 830ec81c untouched.
//   - F3 = Option A: Dual QMS + ERP full closed-loop strict assertions:
//       * QMS: authorization_decisions (6 NON-NULL runtimeActor fields) +
//         tool_invocations(SUCCEEDED, linked authz_decision_id) + runtime_audit_event(PERMIT)
//       * ERP: authorization_decisions (6 NON-NULL runtimeActor fields — NO silent null!)
//         + erp_audit_event hash chain (prev_chain_hash/chain_hash, hash_version=2,
//           decision_id linked to authorization_decisions.environment.pdpDecisionId, 6 NON-NULL actor columns)
//       * Zero relaxation: if ERP sessionId/taskId/grantId/delegatedBy are null due to
//         confirmed product gap in erp-mcp-http.ts / node-agent/erp-mcp.mjs, emits
//         status=BLOCKED_PRODUCT_GAP_ERP_RUNTIME_ACTOR / verdict=BLOCKED (never PASS).
//   - F4 = Option B: Node v22.23.5 + Landlock=false + bwrap=false + DSH built-in
//     fallback + 3 Linux native optional addons locked, mandatory non-production disclosure,
//     strict NODE_EXTRA_CA_CERTS TLS check (NODE_TLS_REJECT_UNAUTHORIZED=0 FORBIDDEN).
// ============================================================================
import { createHash, createPublicKey, sign as edSign } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  F4_LOCKED_RUNTIME,
  evaluateDualQmsErpClosedLoop,
  evaluateErpAuditEventChain,
  evaluateStrictSixFieldRuntimeActor,
  resolveW4bGovernanceImageMetadata,
  resolveW4bProductGapDisclosure,
} from '../w4b-contracts.mjs';
import { W4B_LLM_DRIVER, startDeterministicOpenAiStub } from './w4b-openai-stub.mjs';

const EXPECTED_DSH_VERSION = F4_LOCKED_RUNTIME.dshVersion;
const EXPECTED_TARBALL_SHA256 = F4_LOCKED_RUNTIME.dshTarballSha256;
const TENANT_ID = 'tenant-w4b';
const ADMIN_USER_ID = 'u.w4b.admin';
const ORG_POSITION_ID = 'pos.w4b.analyst';
const NODE_ID = 'node.w4b.formal';
const INSTANCE_ID = 'dsh.w4b.node.w4b.formal';
const RESOURCE_ID = 'dshres.w4b.node.w4b.formal';
const ROLE_ID = 'role.w4b.qms-erp';
const ROLE_PKG_ID = 'rpkg.w4b.001';
const ARTIFACT_ID = 'ba.w4b.001';
const RELEASE_ID = 'rel.w4b.001';
const RELEASE_MANIFEST_ID = 'rmf.w4b.001';
const GRANT_ID = 'agr.w4b.001';
const ASSIGNMENT_ID = 'asg.w4b.001';
const TASK_DEF_ID = 'tdef.w4b.001';
const TASK_DEF_VER_ID = 'tdv.w4b.001';
const QMS_TOOL_VERSION = '1.0.1';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i += 1) {
    const k = argv[i];
    if (k.startsWith('--')) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        out[k.slice(2)] = next;
        i += 1;
      } else {
        out[k.slice(2)] = 'true';
      }
    }
  }
  return out;
}

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

function digestNodeAgentPayload(payload) {
  return `sha256:${createHash('sha256').update(canonicalJson(payload)).digest('hex')}`;
}

function releaseSigningPayload(release) {
  return canonicalJson({
    schemaVersion: 1,
    releaseId: release.id,
    artifactId: release.artifact_id,
    contentDigest: release.content_digest,
  });
}

function sanitizeText(raw, secrets = []) {
  let out = String(raw ?? '');
  for (const sec of secrets) {
    if (sec && sec.length >= 6) out = out.split(sec).join('[REDACTED]');
  }
  out = out.replace(/EAAGP-RIT\/v1\.[A-Za-z0-9_-]+/g, '[REDACTED_RIT]');
  out = out.replace(/\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_JWT]');
  out = out.replace(/Authorization:\s*Bearer\s+[A-Za-z0-9._-]+/gi, 'Authorization: Bearer [REDACTED]');
  return out;
}

function httpsJson(url, { method = 'GET', headers = {}, body = null, mtls = null, caPem } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const payload = body === null || body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const req = https.request({
      hostname: parsed.hostname,
      port: parsed.port || 443,
      path: parsed.pathname + parsed.search,
      method,
      ca: caPem,
      ...(mtls ? { cert: mtls.cert, key: mtls.key } : {}),
      rejectUnauthorized: true,
      headers: {
        ...(payload !== null ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
        ...headers,
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* raw */ }
        resolve({ status: res.statusCode ?? 0, ok: (res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    req.setTimeout(25000, () => req.destroy(new Error(`HTTPS timeout: ${method} ${url}`)));
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function main() {
  const args = parseArgs(process.argv);
  const govUrl = args['gov-url'] || 'https://governance:3000';
  const pgAdminUrl = process.env.W4B_PG_ADMIN_URL || '';
  const jwtSecret = process.env.W4B_JWT_SECRET || '';
  const repoDir = args['repo-dir'];
  const secretsDir = args['secrets-dir'];
  const certsDir = args['certs-dir'];
  const runtimeDir = args['runtime-dir'];
  const evidenceDir = args['evidence-dir'];
  const dshCli = args['dsh-cli'];
  const authRef = args['auth-ref'] || 'PENDING_OWNER_F6_APPROVAL';
  const qmsAdapterMode = args['qms-adapter-mode'] || 'mysql';
  const erpAdapterMode = args['erp-adapter-mode'] || 'real';
  const erpBackend = args['erp-backend'] || 'oracle-db';
  const qmsProductNo = args['qms-product-no'] || process.env.W4B_SAMPLE_QMS_PRODUCT_NO || '';
  const erpWorkOrderNo = args['erp-work-order-no'] || process.env.W4B_SAMPLE_ERP_WORK_ORDER_NO || '';
  const governanceImageTag = args['governance-image-tag'] || process.env.W4B_GOVERNANCE_IMAGE_TAG || '';
  const governanceImageId = args['governance-image-id'] || process.env.W4B_GOVERNANCE_IMAGE_ID || '';
  const governanceImageCommit = args['governance-image-commit'] || process.env.W4B_GOVERNANCE_IMAGE_COMMIT || '';
  const resolvedGovImage = resolveW4bGovernanceImageMetadata({
    tag: governanceImageTag,
    id: governanceImageId,
    commit: governanceImageCommit,
  });
  const taskTimeoutMs = Number(args['timeout-ms'] || 150000);

  if (!pgAdminUrl || !jwtSecret || !repoDir || !secretsDir || !certsDir || !runtimeDir || !evidenceDir || !dshCli) {
    console.error('Missing required arguments or env vars for w4b-dsh-harness.mjs');
    process.exit(2);
  }
  if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') {
    console.error('FATAL RED LINE: NODE_TLS_REJECT_UNAUTHORIZED=0 is forbidden');
    process.exit(1);
  }
  if (qmsAdapterMode !== 'mysql' || erpAdapterMode !== 'real' || erpBackend !== 'oracle-db') {
    console.error(`FATAL F1 CONTRACT: expected real read-only backends (qms=mysql, erp=real/oracle-db); got qms=${qmsAdapterMode}, erp=${erpAdapterMode}/${erpBackend}`);
    process.exit(1);
  }
  if (!qmsProductNo || !erpWorkOrderNo) {
    console.error('FATAL F1 CONTRACT: --qms-product-no and --erp-work-order-no are required for real read-only backend queries');
    process.exit(2);
  }
  if (existsSync(join(secretsDir, 'erp-ssh.json'))) {
    console.error('FATAL RED LINE: erp-ssh.json MUST NOT exist in isolated W4-B secrets dir');
    process.exit(1);
  }

  const require = createRequire('/app/package.json');
  const { Pool } = require('pg');

  const { digestContent } = await import('/app/dist/compiler.js');
  const { issueToken } = await import('/app/dist/auth-tokens.js');
  const { buildQmsToolV2Content, QMS_TOOL_ID, QMS_TOOL_NAME, QMS_PERMISSION_REF } = await import('/app/dist/integrations/qms-tool-adapter.js');
  const { RELEASE_MANIFEST_SCHEMA_VERSION, bodyDigest, signDetached } = await import('/app/dist/delivery/schema.js');
  const { buildSessionManifest } = await import('/app/dist/delivery/session-manifest.js');
  const { verifySessionManifest, keyIdForPublicKey } = await import(pathToFileURL(join(repoDir, 'node-agent', 'session-protocol.mjs')).href);

  const QMS_TOOL_VERSION_ID = `${QMS_TOOL_ID}@${QMS_TOOL_VERSION}`;

  const caPem = readFileSync(join(certsDir, 'ca.pem'), 'utf8');
  const nodeCertPem = readFileSync(join(certsDir, 'node.w4b.pem'), 'utf8');
  const nodeKeyPem = readFileSync(join(certsDir, 'node.w4b.key'), 'utf8');
  const pkiMeta = JSON.parse(readFileSync(join(evidenceDir, '01b-pki-metadata.json'), 'utf8'));
  const compatMeta = existsSync(join(evidenceDir, '02-compat-probe.json'))
    ? JSON.parse(readFileSync(join(evidenceDir, '02-compat-probe.json'), 'utf8'))
    : null;

  const relPrivPem = readFileSync(join(secretsDir, 'release-signing-private.pem'), 'utf8');
  const relTrustJson = JSON.parse(readFileSync(join(secretsDir, 'release-trusted-public-keys.json'), 'utf8'));
  const smPrivPem = readFileSync(join(secretsDir, 'session-manifest-private.pem'), 'utf8');
  const smTrustJson = JSON.parse(readFileSync(join(secretsDir, 'session-trusted-public-keys.json'), 'utf8'));
  const slPrivPem = readFileSync(join(secretsDir, 'session-lease-private.pem'), 'utf8');
  const resPubJson = JSON.parse(readFileSync(join(secretsDir, 'resource-identity-public.json'), 'utf8'));
  const resPrivPem = readFileSync(join(secretsDir, 'resource-identity-private.pem'), 'utf8');
  const resKeyId = keyIdForPublicKey(resPubJson.publicKey);
  const slPubPem = createPublicKey(slPrivPem).export({ type: 'spki', format: 'pem' }).toString().trim();

  const relConfig = { keyId: relTrustJson.items[0].keyId, publicKey: relTrustJson.items[0].publicKey, privateKey: relPrivPem };
  const smConfig = { keyId: smTrustJson.items[0].keyId, publicKey: smTrustJson.items[0].publicKey, privateKey: smPrivPem };
  const slConfig = { keyId: pkiMeta.ed25519PublicKeys.sessionLease.keyId, publicKey: slPubPem, privateKey: slPrivPem };

  process.env.JWT_SECRET = jwtSecret;
  const adminJwt = issueToken(ADMIN_USER_ID);
  const secretsToScrub = [jwtSecret, adminJwt, relPrivPem, smPrivPem, slPrivPem, resPrivPem, nodeKeyPem];

  const pool = new Pool({ connectionString: pgAdminUrl });
  let stub = null;
  let agentChild = null;
  const agentOutput = { stdout: '', stderr: '' };

  const evidence = {
    schema: 'eaagp.wave4.w4b-09-step6-dsh/v1',
    caseId: 'DSH-full-task',
    stage: 'W4-B-formal-isolated-lab-window',
    authorizationRef: authRef,
    recordedAtUtc: new Date().toISOString(),
    status: 'FAIL',
    verdict: 'FAIL',
    llmDriver: W4B_LLM_DRIVER,
    realLlmAccepted: false,
    productionAccepted: false,
    m4Pass: false,
    admissionGranted: false,
    fullVerificationClaimed: false,
    dshLabMockAbsent: true,
    absentEndpoint: '/api/v1/task-runs/dsh.lab',
    nodeTlsRejectUnauthorizedUnset: process.env.NODE_TLS_REJECT_UNAUTHORIZED === undefined,
    exactThreeOwnerNotRun: {
      n6NodeCachedOldAllowReplay: 'NOT RUN (Owner-accepted Plan A)',
      n6OldEpochDecision409: 'NOT RUN (Owner-accepted Plan A)',
      dshFullTaskFormalWindow: 'EXECUTED_PENDING_AC_WITNESS_AND_OWNER_ACCEPTANCE',
    },
    governanceImage: resolvedGovImage,
    f1BackendContract: {
      qmsAdapterMode,
      erpAdapterMode,
      erpBackend,
      erpWriteBackend: 'ssh-program',
      erpSshJsonPresent: false,
      w3Ro1PostgresCredentialSeparatedFromQmsMysql: true,
    },
    f4RuntimeDisclosure: {
      lockedNodeVersion: F4_LOCKED_RUNTIME.nodeVersion,
      landlockInLsm: F4_LOCKED_RUNTIME.landlockInLsm,
      bwrapFunctional: F4_LOCKED_RUNTIME.bwrapFunctional,
      dshBuiltInFallback: true,
      mandatoryDisclosure: F4_LOCKED_RUNTIME.mandatoryDisclosure,
      mandatoryDisclosureEncoding: F4_LOCKED_RUNTIME.mandatoryDisclosureEncoding,
      mandatoryDisclosureAscii: F4_LOCKED_RUNTIME.mandatoryDisclosureAscii,
    },
    dshProvenance: {
      package: `@deepseek-ai/dsh@${EXPECTED_DSH_VERSION}`,
      lockedVersion: EXPECTED_DSH_VERSION,
      observedVersion: compatMeta?.dshProvenance?.versionProbe?.observedVersion ?? null,
      tarballSha256: EXPECTED_TARBALL_SHA256,
      tarballSha256Matched: compatMeta?.dshProvenance?.tarballSha256Matched === true,
      linuxNativeAddonsLocked: compatMeta?.dshProvenance?.allNativeAddonsLocked === true,
      realDshSpawned: false,
    },
    securityGates: {
      requireReleaseSignature: true,
      releaseSignatureVerified: false,
      sessionProtocolEnabled: true,
      sessionResourceIdAudienceChecked: false,
      e02ManifestVerified: false,
      e03ReadyAccepted: false,
      revocationEpochSynced: false,
      mcpGatewayEnforced: false,
      nodeExtraCaCertsVerified: compatMeta?.tlsExtraCaProbe?.passed === true,
      weakened: false,
    },
    e2eFlow: {
      taskRunId: null,
      sessionId: null,
      leaseId: null,
      leaseGeneration: null,
      taskRunStatus: null,
      turnEndWithoutError: false,
      stubToolCallsObserved: [],
      stubTurnCount: 0,
      activeJsonObservedDigest: null,
      signedReleaseContentDigest: null,
      realAttestationDigest: null,
      realAttestationVersion: null,
    },
    governanceDbEvidence: {
      newAuthorizationDecisionsCount: 0,
      qmsDecisionCount: 0,
      qmsDecisionWithStrictSixNonNullRuntimeActorCount: 0,
      erpDecisionCount: 0,
      erpDecisionWithStrictSixNonNullRuntimeActorCount: 0,
      toolInvocationsSucceededCount: 0,
      runtimeAuditEventsCount: 0,
      runtimeAuditActions: [],
      gatewayMcpAuthzLogCount: 0,
      qmsAdapterMode,
      erpAdapterMode,
    },
    erpAuditEventEvidence: {
      rowCount: 0,
      hashChainValid: false,
      decisionIdLinked: false,
      strictSixNonNullActorColumnsValid: false,
      failureReasons: [],
    },
    negativeCases: [],
    unverifiedItems: [
      'Real commercial LLM acceptance (NOT RUN: isolated-deterministic-openai-stub per Owner F6/item246).',
      'D2 real engines RAGFlow / ContextForge (NOT RUN: separate W4-C event-triggered scope).',
      'D3 literal public.tool_grant (NOT RUN: stripped by Owner).',
      'Production deployment / M4 PASS / admission (NOT RUN: isolated LAB window only).',
    ],
    productGapDisclosure: resolveW4bProductGapDisclosure({
      dualEval: null,
      governanceImageId: resolvedGovImage.id,
      erpStrictSixCount: 0,
    }),
    stopLossReason: null,
    error: null,
  };

  try {
    stub = await startDeterministicOpenAiStub({
      modelId: 'w4b-deterministic-model',
      qmsProductNo,
      erpWorkOrderNo,
    });
    console.log(`[w4b-harness] deterministic stub listening at ${stub.baseURL}`);

    const patchRows = [
      {
        id: 'llm-pi-ai',
        name: '@deepseek-ai/dsh-llm-pi-ai',
        config: {
          providers: {
            'w4b-stub': {
              displayName: 'W4-B Isolated Deterministic Stub',
              api: 'openai-completions',
              baseURL: stub.baseURL,
              apiKeyEnv: 'W4B_STUB_API_KEY',
              models: [{ id: 'w4b-deterministic-model', name: 'W4-B Deterministic Model', contextWindow: 100000, maxTokens: 4096 }],
            },
          },
        },
      },
      { id: 'agent-preset-registry', name: '@deepseek-ai/dsh-agent-preset-registry', config: { default: ROLE_ID } },
      {
        id: `preset-${ROLE_ID}`,
        name: '@deepseek-ai/dsh-agent-preset',
        config: {
          id: ROLE_ID,
          name: ROLE_ID,
          order: 100,
          plugins: [{
            id: 'permission-pep',
            name: '@mfg/permission-pep',
            config: {
              presetId: ROLE_ID,
              toolAllow: [],
              toolDeny: [],
              guardWrites: true,
              mcpGateway: { enforce: true, url: govUrl, timeoutMs: 5000 },
            },
          }],
        },
      },
      { id: 'sdk-preset-binding', name: '@mfg/sdk-preset-binding', config: { presetId: ROLE_ID } },
    ];

    const artifactRecord = {
      id: ARTIFACT_ID,
      dependency_manifest: { patch: patchRows },
      profile_bundle_refs: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app'],
      compiler_version: 'dsh-compiler-w4b-0.4.0',
      runtime_version: EXPECTED_DSH_VERSION,
    };
    const artifactContentDigest = digestNodeAgentPayload({
      patch: artifactRecord.dependency_manifest.patch,
      profileBundleRefs: artifactRecord.profile_bundle_refs,
      compilerVersion: artifactRecord.compiler_version,
      runtimeVersion: artifactRecord.runtime_version,
    });
    evidence.e2eFlow.signedReleaseContentDigest = artifactContentDigest;

    const releaseSignature = `ed25519:${relConfig.keyId}:${edSign(
      null,
      Buffer.from(releaseSigningPayload({ id: RELEASE_ID, artifact_id: ARTIFACT_ID, content_digest: artifactContentDigest }), 'utf8'),
      relConfig.privateKey,
    ).toString('base64url')}`;

    const qmsToolContent = buildQmsToolV2Content();
    const qmsToolContractDigest = digestContent(qmsToolContent);
    const qmsAssetContentDigest = digestContent({ schema: qmsToolContent, deps: [], acl: {}, source: null });
    const nowIso = new Date().toISOString();
    const future24h = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const rolePkgDigest = digestContent({ rolePackageId: ROLE_PKG_ID, roleId: ROLE_ID, artifactId: ARTIFACT_ID });
    const policyDigest = digestContent({ policyVersion: 'pol.w4b.v1', tenantId: TENANT_ID });
    const runtimeCfgDigest = digestContent({ runtimeConfig: 'w4b', dshVersion: EXPECTED_DSH_VERSION });

    const releaseManifestEntries = [
      { type: 'ROLE', ref: ROLE_ID, version: '1.0.0', digest: rolePkgDigest, delivery: 'CONFIG', mandatory: true, metadata: { roleSpecDigest: rolePkgDigest, behaviorRulesDigest: rolePkgDigest, ioConstraintsDigest: rolePkgDigest } },
      { type: 'TOOL', ref: QMS_TOOL_ID, version: QMS_TOOL_VERSION, digest: qmsAssetContentDigest, delivery: 'GATEWAY', mandatory: true, metadata: { runtimeToolName: QMS_TOOL_NAME, schemaDigest: qmsToolContractDigest, executionMode: 'GATEWAY', namespace: 'qms', riskClass: 'READ' } },
      { type: 'POLICY', ref: 'policy.w4b.qms-erp', version: 'pol.w4b.v1', digest: policyDigest, delivery: 'CONFIG', mandatory: true, metadata: { policyRef: 'policy.w4b.qms-erp', policyVersion: 'pol.w4b.v1', pdpPoints: ['PDP_SESSION', 'PDP_TOOL'] } },
      { type: 'RUNTIME', ref: 'dsh', version: EXPECTED_DSH_VERSION, digest: runtimeCfgDigest, delivery: 'CONFIG', mandatory: true, metadata: { runtimeConfigDigest: runtimeCfgDigest, timeoutMs: 120000, maxConcurrency: 2, offlinePolicy: { mode: 'TTL_ONLY', maxOfflineSeconds: 600, highRiskToolsAllowed: false } } },
    ];

    const rmBody = {
      schemaVersion: RELEASE_MANIFEST_SCHEMA_VERSION,
      releaseManifestId: RELEASE_MANIFEST_ID,
      tenantId: TENANT_ID,
      roleId: ROLE_ID,
      roleRevision: '1.0.0',
      rolePackageId: ROLE_PKG_ID,
      rolePackageDigest: rolePkgDigest,
      releaseId: RELEASE_ID,
      releaseContentDigest: artifactContentDigest,
      artifactId: ARTIFACT_ID,
      compilerVersion: artifactRecord.compiler_version,
      runtimeRequirements: { runtimeType: 'dsh', minRuntimeVersion: '0.2.1', maxRuntimeVersion: '0.3.0', requiredCapabilities: ['executable'], os: ['linux'], arch: ['x64'] },
      entries: releaseManifestEntries,
      policyRef: { policyVersion: 'pol.w4b.v1', digest: policyDigest },
      createdAt: nowIso,
      createdBy: ADMIN_USER_ID,
      signingKeyId: relConfig.keyId,
    };
    const rmDigest = bodyDigest(rmBody);
    const releaseManifest = {
      ...rmBody,
      contentDigest: rmDigest,
      signature: signDetached('release-manifest', RELEASE_MANIFEST_SCHEMA_VERSION, rmDigest, relConfig, nowIso),
    };

    const grantAllowedCapabilities = { skills: [], tools: [QMS_TOOL_VERSION_ID], contexts: [], dataScopes: ['qms.quality.read'], knowledge: [] };
    const grantSubject = { userId: ADMIN_USER_ID, orgPositionIds: [ORG_POSITION_ID] };
    const grantSubjectDigest = digestContent(grantSubject);
    const grantCapDigest = digestContent(grantAllowedCapabilities);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`INSERT INTO tenants (id, code, name, status) VALUES ($1, $1, 'W4-B Isolated Tenant', 'active') ON CONFLICT (id) DO NOTHING`, [TENANT_ID]);
      await client.query(`INSERT INTO users (id, name, status) VALUES ($1, 'W4-B Admin', 'active') ON CONFLICT (id) DO NOTHING`, [ADMIN_USER_ID]);
      await client.query(`INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES ($1, $2, true) ON CONFLICT DO NOTHING`, [ADMIN_USER_ID, TENANT_ID]);
      await client.query(`INSERT INTO role_assignment (user_id, role) VALUES ($1, 'admin') ON CONFLICT DO NOTHING`, [ADMIN_USER_ID]);
      await client.query(`INSERT INTO market_org_position_projection (position_id, tenant_id, status, display_name, position_version, position_digest, source) VALUES ($1, $2, 'ACTIVE', 'W4-B Analyst', '1.0', $3, 'SEC') ON CONFLICT (position_id) DO NOTHING`, [ORG_POSITION_ID, TENANT_ID, digestContent({ pos: ORG_POSITION_ID })]);

      await client.query(`INSERT INTO asset_definition (id, kind, name, tenant_id, asset_type_code, canonical_kind, status) VALUES ($1, 'tool', $2, $3, 'tool', 'tool', 'active') ON CONFLICT (id) DO NOTHING`, [QMS_TOOL_ID, QMS_TOOL_NAME, TENANT_ID]);
      await client.query(`INSERT INTO asset_version (id, asset_id, version, content_digest, compiled_digest, schema, deps, acl, lifecycle_state, type_schema_version, created_by) VALUES ($1, $2, $3, $4, $5, $6::jsonb, '[]'::jsonb, '{}'::jsonb, 'PUBLISHED', 'eaagp.tool/v2', $7) ON CONFLICT (id) DO NOTHING`, [QMS_TOOL_VERSION_ID, QMS_TOOL_ID, QMS_TOOL_VERSION, qmsAssetContentDigest, qmsToolContractDigest, JSON.stringify(qmsToolContent), ADMIN_USER_ID]);

      await client.query(`INSERT INTO node (id, name, tenant_id, certificate_fingerprint, enrollment_status, revocation_epoch, capabilities) VALUES ($1, $1, $2, $3, 'enrolled', 1, '["ontology.artifact.v1","knowledge.reference.v1","context.provider.v1"]'::jsonb) ON CONFLICT (id) DO UPDATE SET certificate_fingerprint=EXCLUDED.certificate_fingerprint, enrollment_status='enrolled', revocation_epoch=1`, [NODE_ID, TENANT_ID, pkiMeta.x509.nodeClient.fingerprint256]);
      await client.query(`INSERT INTO runtime_instance (id, node_id, runtime_type, runtime_version, status) VALUES ($1, $2, 'dsh', $3, 'online') ON CONFLICT (id) DO NOTHING`, [INSTANCE_ID, NODE_ID, EXPECTED_DSH_VERSION]);
      await client.query(`INSERT INTO flt_dsh_resource (resource_id, tenant_id, node_id, runtime_instance_id, display_name, runtime, registration_status, tenant_binding, node_key_id, node_public_key, certificate_fingerprint, attestation_digest, attested_at, attestation_expires_at, attestation_version, attestation_state, capacity) VALUES ($1, $2, $3, $4, 'W4-B DSH Resource', $5::jsonb, 'REGISTERED', $2, $6, $7, $8, NULL, NULL, NULL, 0, 'MISSING', '{"slots":4}'::jsonb) ON CONFLICT (resource_id) DO NOTHING`, [RESOURCE_ID, TENANT_ID, NODE_ID, INSTANCE_ID, JSON.stringify({ runtimeType: 'dsh', runtimeVersion: EXPECTED_DSH_VERSION }), resKeyId, resPubJson.publicKey, pkiMeta.x509.nodeClient.fingerprint256]);

      await client.query(`INSERT INTO role_definition (id, name, description, owner, tenant_id, status) VALUES ($1, 'W4-B QMS+ERP Role', 'Isolated W4-B role', $2, $3, 'active') ON CONFLICT (id) DO NOTHING`, [ROLE_ID, ADMIN_USER_ID, TENANT_ID]);
      await client.query(`INSERT INTO role_package (id, role_id, version_label, runtime_requirements, assets, policies, content_digest) VALUES ($1, $2, '1.0.0', $3::jsonb, '{}'::jsonb, '{}'::jsonb, $4) ON CONFLICT (id) DO NOTHING`, [ROLE_PKG_ID, ROLE_ID, JSON.stringify(rmBody.runtimeRequirements), rolePkgDigest]);
      await client.query(`INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, compiler_version, profile_bundle_refs, dependency_manifest, content_digest) VALUES ($1, $2, 'dsh', $3, $4, $5::jsonb, $6::jsonb, $7) ON CONFLICT (id) DO NOTHING`, [ARTIFACT_ID, ROLE_PKG_ID, EXPECTED_DSH_VERSION, artifactRecord.compiler_version, JSON.stringify(artifactRecord.profile_bundle_refs), JSON.stringify(artifactRecord.dependency_manifest), artifactContentDigest]);
      await client.query(`INSERT INTO package_release (id, artifact_id, content_digest, approved_by, approved_at, signature, status) VALUES ($1, $2, $3, $4, now(), $5, 'ACTIVE') ON CONFLICT (id) DO NOTHING`, [RELEASE_ID, ARTIFACT_ID, artifactContentDigest, ADMIN_USER_ID, releaseSignature]);
      await client.query(`INSERT INTO release_manifest (id, schema_version, tenant_id, release_id, role_id, role_package_id, role_package_digest, release_content_digest, artifact_id, compiler_version, runtime_requirements, entries, content_digest, manifest, signature, signing_key_id, status, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13, $14::jsonb, $15::jsonb, $16, 'ACTIVE', $17) ON CONFLICT (id) DO NOTHING`, [RELEASE_MANIFEST_ID, RELEASE_MANIFEST_SCHEMA_VERSION, TENANT_ID, RELEASE_ID, ROLE_ID, ROLE_PKG_ID, rolePkgDigest, artifactContentDigest, ARTIFACT_ID, artifactRecord.compiler_version, JSON.stringify(rmBody.runtimeRequirements), JSON.stringify(releaseManifestEntries), rmDigest, JSON.stringify(releaseManifest), JSON.stringify(releaseManifest.signature), relConfig.keyId, ADMIN_USER_ID]);

      await client.query(`INSERT INTO market_grant (grant_id, tenant_id, status, subject_type, subject_json, subject_digest, listing_id, listing_status_at_grant, revision_no, revision_digest, role_package_id, package_digest, release_id, release_content_digest, allowed_capabilities, capability_digest, environment_constraints, effective_at, expires_at, revocation_epoch, approval_id, approval_kind, approval_payload_hash, requested_by, purpose, idempotency_key, create_request_digest, revision) VALUES ($1, $2, 'ACTIVE', 'ORG_POSITION', $3::jsonb, $4, 'lst.w4b.001', 'PUBLISHED', '1.0', $5, $6, $7, $8, $9, $10::jsonb, $11, '{}'::jsonb, now() - interval '1 minute', $12::timestamptz, 1, 'appr.w4b.001', 'market-agent-grant', $13, $14::jsonb, 'W4-B formal LAB window', 'idem.grant.w4b.001', $15, 1) ON CONFLICT (grant_id) DO NOTHING`, [GRANT_ID, TENANT_ID, JSON.stringify(grantSubject), grantSubjectDigest, digestContent({ rev: '1.0' }), ROLE_PKG_ID, rolePkgDigest, RELEASE_ID, artifactContentDigest, JSON.stringify(grantAllowedCapabilities), grantCapDigest, future24h, digestContent({ approval: 'appr.w4b.001' }), JSON.stringify({ userId: ADMIN_USER_ID }), digestContent({ req: 'grant.w4b.001' })]);

      await client.query(`INSERT INTO runtime_assignments (id, runtime_instance_id, role_id, desired_release_id, state, accept_new_tasks, grant_id, grant_revision_at_create, grant_epoch_at_create, release_id, release_content_digest, tenant_id, subject_type, subject_id, subject_digest, scope_digest, observed_grant_status, observed_grant_epoch) VALUES ($1, $2, $3, $4, 'pending', true, $5, 1, 1, $4, $6, $7, 'ORG_POSITION', $8, $9, $10, 'ACTIVE', 1) ON CONFLICT (id) DO NOTHING`, [ASSIGNMENT_ID, INSTANCE_ID, ROLE_ID, RELEASE_ID, GRANT_ID, artifactContentDigest, TENANT_ID, ORG_POSITION_ID, grantSubjectDigest, grantCapDigest]);

      const emptyPolicies = {};
      const policySnap = { schemaVersion: 'eaagp.task-definition.policy/v1', rolePackageId: ROLE_PKG_ID, roleId: ROLE_ID, policies: emptyPolicies, policyDigest: digestContent(emptyPolicies), snapshotRole: 'READ_ONLY_POLICY_SNAPSHOT_NOT_A_DECISION' };
      const policySnapDigest = digestContent(policySnap);
      const authzSnap = {
        schemaVersion: 'eaagp.task-definition.authorization/v1',
        assignmentId: ASSIGNMENT_ID,
        roleId: ROLE_ID,
        tenantId: TENANT_ID,
        runtimeInstanceId: INSTANCE_ID,
        rolePackageReleaseId: RELEASE_ID,
        releaseContentDigest: artifactContentDigest,
        grantSnapshot: { grantId: GRANT_ID, grantRevisionAtCreate: 1, grantEpochAtCreate: 1, revision: 1, revocationEpoch: 1, releaseId: RELEASE_ID, releaseContentDigest: artifactContentDigest, tenantId: TENANT_ID, subjectType: 'ORG_POSITION', subjectId: ORG_POSITION_ID, subjectDigest: grantSubjectDigest, scopeDigest: grantCapDigest, observedGrantStatus: 'ACTIVE', observedGrantEpoch: 1 },
      };
      const authzSnapDigest = digestContent(authzSnap);
      const resourceBinding = { resourceId: RESOURCE_ID, nodeId: NODE_ID };
      const releaseReference = { releaseId: RELEASE_ID, releaseManifestId: RELEASE_MANIFEST_ID };
      const assemblyDigest = digestContent({ schemaVersion: 'eaagp.task-definition-version/v1', taskDefinitionId: TASK_DEF_ID, versionLabel: '1.0.0', tenantId: TENANT_ID, assignmentId: ASSIGNMENT_ID, runtimeInstanceId: INSTANCE_ID, roleId: ROLE_ID, rolePackageReleaseId: RELEASE_ID, rolePackageReleaseDigest: artifactContentDigest, rolePackageId: ROLE_PKG_ID, rolePackageDigest: rolePkgDigest, artifactId: ARTIFACT_ID, artifactDigest: artifactContentDigest, resourceBinding, policySnapshot: policySnap, policySnapshotDigest: policySnapDigest, authorizationSnapshot: authzSnap, authorizationSnapshotDigest: authzSnapDigest, releaseReference, taskSpec: {} });

      await client.query(`INSERT INTO task_definition (id, tenant_id, name, description, role_id, created_by) VALUES ($1, $2, 'W4-B DSH TaskDef', 'Isolated W4-B task def', $3, $4) ON CONFLICT (id) DO NOTHING`, [TASK_DEF_ID, TENANT_ID, ROLE_ID, ADMIN_USER_ID]);
      await client.query(`INSERT INTO task_definition_version (id, task_definition_id, version_label, tenant_id, status, assignment_id, runtime_instance_id, role_id, role_package_release_id, role_package_release_digest, role_package_id, role_package_digest, artifact_id, artifact_digest, resource_binding, policy_snapshot, policy_snapshot_digest, authorization_snapshot, authorization_snapshot_digest, release_reference, task_spec, assembly_digest, created_by, assembled_at) VALUES ($1, $2, '1.0.0', $3, 'ASSEMBLED', $4, $5, $6, $7, $8, $9, $10, $11, $8, $12::jsonb, $13::jsonb, $14, $15::jsonb, $16, $17::jsonb, '{}'::jsonb, $18, $19, now()) ON CONFLICT (id) DO NOTHING`, [TASK_DEF_VER_ID, TASK_DEF_ID, TENANT_ID, ASSIGNMENT_ID, INSTANCE_ID, ROLE_ID, RELEASE_ID, artifactContentDigest, ROLE_PKG_ID, rolePkgDigest, ARTIFACT_ID, JSON.stringify(resourceBinding), JSON.stringify(policySnap), policySnapDigest, JSON.stringify(authzSnap), authzSnapDigest, JSON.stringify(releaseReference), assemblyDigest, ADMIN_USER_ID]);

      const runtimeSubject = `runtime:node:${NODE_ID}`;
      for (const [sub, res, act, scope, eff] of [
        [runtimeSubject, `qms-tool:${QMS_TOOL_NAME}`, QMS_PERMISSION_REF, null, 'allow'],
        [runtimeSubject, 'erp-tool:erp.query_work_order', 'erp.tool.invoke', null, 'allow'],
        [NODE_ID, 'market-session:*', 'mkt.session.read', null, 'allow'],
        [runtimeSubject, 'market-session:*', 'mkt.session.read', null, 'allow'],
        ['admin', '*', '*', null, 'allow'],
      ]) {
        await client.query(`INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES ($1, $2, $3, $4, $5)`, [sub, res, act, scope, eff]);
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      client.release();
    }

    const countTable = async (table) => Number((await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]?.n ?? 0);
    const beforeCounts = {
      authorization_decisions: await countTable('authorization_decisions'),
      runtime_audit_event: await countTable('runtime_audit_event'),
      erp_audit_event: await countTable('erp_audit_event'),
    };

    const isoHome = join(runtimeDir, 'home');
    const isoDshHome = join(runtimeDir, 'dsh-home');
    const isoAgentsHome = join(runtimeDir, 'agents-home');
    const isoTmp = join(runtimeDir, 'tmp');
    const isoArtifactRoot = join(runtimeDir, 'artifacts');
    const isoDshCwd = join(runtimeDir, 'dsh-cwd');
    for (const d of [isoHome, isoDshHome, isoAgentsHome, isoTmp, isoArtifactRoot, isoDshCwd]) mkdirSync(d, { recursive: true, mode: 0o700 });

    const agentEnv = {
      PATH: process.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
      LANG: 'C.UTF-8',
      LC_ALL: 'C.UTF-8',
      DEPLOYMENT_ENV: 'lab',
      CONTROL_PLANE: govUrl,
      NODE_ID,
      INSTANCE_ID,
      SESSION_RESOURCE_ID: RESOURCE_ID,
      SESSION_TENANT_ID: TENANT_ID,
      MTLS_CLIENT_CERT_FILE: join(certsDir, 'node.w4b.pem'),
      MTLS_CLIENT_KEY_FILE: join(certsDir, 'node.w4b.key'),
      MTLS_CA_FILE: join(certsDir, 'ca.pem'),
      NODE_EXTRA_CA_CERTS: join(certsDir, 'ca.pem'),
      REQUIRE_RELEASE_SIGNATURE: 'true',
      RELEASE_TRUSTED_PUBLIC_KEYS_FILE: join(secretsDir, 'release-trusted-public-keys.json'),
      SESSION_TRUSTED_PUBLIC_KEYS_FILE: join(secretsDir, 'session-trusted-public-keys.json'),
      SESSION_RESOURCE_PRIVATE_KEY: resPrivPem,
      SESSION_PROTOCOL_ENABLED: 'true',
      RUNTIME_IDENTITY_ENABLED: 'true',
      RIT_RESOURCE_ID: RESOURCE_ID,
      RIT_LEGACY_FALLBACK: 'false',
      RIT_SPAWN_MIN_REMAINING_SECONDS: '120',
      QMS_MCP_ENABLED: 'true',
      QMS_MCP_URL: `${govUrl}/api/v1/integrations/qms/mcp`,
      ERP_MCP_ENABLED: 'true',
      ERP_MCP_URL: `${govUrl}/api/v1/integrations/erp/mcp`,
      DSH_MCP_GATEWAY_URL: govUrl,
      DSH_CLI: dshCli,
      DSH_RUNTIME_VERSION: EXPECTED_DSH_VERSION,
      DSH_BUNDLE_ROOT: join(repoDir, 'bundles'),
      ARTIFACT_ROOT: isoArtifactRoot,
      DSH_CWD: isoDshCwd,
      DSH_HOME: isoDshHome,
      DSH_AGENTS_HOME: isoAgentsHome,
      HOME: isoHome,
      TMPDIR: isoTmp,
      TEMP: isoTmp,
      DSH_TELEMETRY_MODE: 'DISABLED',
      DSH_PROVIDER: 'w4b-stub',
      DSH_MODEL: 'w4b-deterministic-model',
      W4B_STUB_API_KEY: 'w4b-local-stub-placeholder-not-a-secret',
      HEARTBEAT_MS: '1500',
      RECONCILE_MS: '2000',
      POLL_MS: '1500',
      SESSION_POLL_MS: '2000',
      LEASE_RENEW_CHECK_MS: '15000',
      DSH_TERMINATION_GRACE_MS: '4000',
      NODE_AGENT_DEBUG: '1',
    };
    delete agentEnv.NODE_TLS_REJECT_UNAUTHORIZED;

    agentChild = spawn(process.execPath, [join(repoDir, 'node-agent', 'node-agent.mjs')], {
      cwd: join(repoDir, 'node-agent'),
      env: agentEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    agentChild.stdout.on('data', (c) => { agentOutput.stdout += c.toString(); });
    agentChild.stderr.on('data', (c) => { agentOutput.stderr += c.toString(); });

    const preSessionDeadline = Date.now() + Math.min(taskTimeoutMs, 60000);
    let attestedRow = null;
    let assignmentReady = false;
    while (Date.now() < preSessionDeadline) {
      if (!attestedRow) {
        const q = await pool.query(
          `SELECT r.resource_id, r.attestation_digest, r.attestation_expires_at, r.attestation_version, r.node_key_id,
                  n.revocation_epoch AS node_revocation_epoch, a.attestation_id
             FROM flt_dsh_resource r
             JOIN node n ON n.id = r.node_id
             JOIN flt_resource_attestation a ON a.resource_id = r.resource_id AND a.digest = r.attestation_digest AND a.result = 'PASS'
            WHERE r.resource_id = $1 AND r.attestation_state = 'VALID' AND r.attestation_digest IS NOT NULL
              AND r.attestation_expires_at IS NOT NULL AND r.attestation_version >= 1
            ORDER BY a.created_at DESC LIMIT 1`,
          [RESOURCE_ID],
        );
        if (q.rows[0]) attestedRow = q.rows[0];
      }
      if (!assignmentReady) {
        const asgRow = (await pool.query('SELECT state, observed_digest FROM runtime_assignments WHERE id=$1', [ASSIGNMENT_ID])).rows[0];
        if (asgRow?.state === 'ready' && asgRow.observed_digest === artifactContentDigest) assignmentReady = true;
      }
      if (attestedRow && assignmentReady) break;
      if (agentChild.exitCode !== null) break;
      await sleep(400);
    }

    if (!attestedRow || !assignmentReady) {
      throw new Error(`Timed out waiting for live /attest + assignmentReady (attested=${Boolean(attestedRow)}, assignmentReady=${assignmentReady})`);
    }
    if (String(attestedRow.node_key_id) !== String(resKeyId)) {
      throw new Error(`node_key_id mismatch: ${attestedRow.node_key_id} !== ${resKeyId}`);
    }

    const realAttestationDigest = String(attestedRow.attestation_digest);
    const realAttestationExpiresAt = new Date(attestedRow.attestation_expires_at).toISOString();
    const realRevocationEpoch = Number(attestedRow.node_revocation_epoch ?? 1);

    const builtSession = buildSessionManifest({
      principal: { userId: ADMIN_USER_ID, orgPositionIds: [ORG_POSITION_ID] },
      grant: { grantId: GRANT_ID, tenantId: TENANT_ID, status: 'ACTIVE', subject: grantSubject, releaseId: RELEASE_ID, releaseContentDigest: artifactContentDigest, allowedCapabilities: grantAllowedCapabilities, expiresAt: future24h, revision: 1 },
      resource: { resourceId: RESOURCE_ID, tenantId: TENANT_ID, status: 'REGISTERED', attestationDigest: realAttestationDigest, attestationExpiresAt: realAttestationExpiresAt, runtimeVersion: EXPECTED_DSH_VERSION, nodeKeyId: String(attestedRow.node_key_id) },
      releaseManifest,
      releaseTrustedKeys: [{ keyId: relConfig.keyId, publicKey: relConfig.publicKey }],
      policyVersion: 'pol.w4b.v1',
      now: new Date(),
      signing: smConfig,
      leaseSigning: slConfig,
      revocationEpoch: realRevocationEpoch,
    });
    const sessionManifest = builtSession.manifest;
    const sessionLease = builtSession.lease;
    const sessionId = String(sessionManifest.sessionId);
    const sessionManifestId = String(sessionManifest.sessionManifestId);
    const leaseId = String(sessionLease.leaseId);
    evidence.e2eFlow.sessionId = sessionId;
    evidence.e2eFlow.leaseId = leaseId;
    evidence.e2eFlow.realAttestationDigest = realAttestationDigest;
    evidence.e2eFlow.realAttestationVersion = Number(attestedRow.attestation_version);

    const sesClient = await pool.connect();
    try {
      await sesClient.query('BEGIN');
      await sesClient.query(`INSERT INTO market_session (session_id, tenant_id, status, principal_user_id, org_position_id, listing_id, grant_id, release_id, release_manifest_id, release_manifest_digest, resolved_version, runtime_requirements, resource_id, resource_tenant_id, attestation_digest, purpose, idempotency_key, create_request_digest, session_manifest_id, manifest_digest, lease_id, revocation_epoch, expires_at, created_at, updated_at) VALUES ($1, $2, 'MANIFEST_READY', $3, $4, 'lst.w4b.001', $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $2, $12, 'W4-B formal DSH E2E', $13, $14, $15, $16, $17, $18, $19::timestamptz, now(), now())`, [sessionId, TENANT_ID, ADMIN_USER_ID, ORG_POSITION_ID, GRANT_ID, RELEASE_ID, RELEASE_MANIFEST_ID, rmDigest, JSON.stringify(builtSession.resolvedVersion), JSON.stringify(rmBody.runtimeRequirements), RESOURCE_ID, realAttestationDigest, `idem.ses.${sessionId}`, digestContent({ ses: sessionId }), sessionManifestId, builtSession.contentDigest, leaseId, realRevocationEpoch, sessionLease.expiresAt]);
      await sesClient.query(`INSERT INTO market_session_manifest (session_manifest_id, tenant_id, session_id, digest, schema_version, status, manifest, signing_key_id, issued_at, created_at) VALUES ($1, $2, $3, $4, $5, 'ACTIVE', $6::jsonb, $7, $8::timestamptz, now())`, [sessionManifestId, TENANT_ID, sessionId, builtSession.contentDigest, String(sessionManifest.schemaVersion), JSON.stringify(sessionManifest), smConfig.keyId, String(sessionManifest.createdAt)]);
      await sesClient.query(`INSERT INTO market_lease (lease_id, tenant_id, session_id, session_manifest_digest, resource_id, sequence, nonce, status, revocation_epoch, lease_generation, ttl_seconds, issued_at, expires_at, renew_after, signing_key_id, lease, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7, 'ISSUED', $8, 1, $9, $10::timestamptz, $11::timestamptz, $12::timestamptz, $13, $14::jsonb, now(), now())`, [leaseId, TENANT_ID, sessionId, builtSession.contentDigest, RESOURCE_ID, sessionLease.sequence, sessionLease.nonce, realRevocationEpoch, sessionLease.ttlSeconds, sessionLease.issuedAt, sessionLease.expiresAt, sessionLease.renewAfter, slConfig.keyId, JSON.stringify(sessionLease)]);
      await sesClient.query('COMMIT');
    } catch (e) {
      await sesClient.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      sesClient.release();
    }

    const readyDeadline = Date.now() + Math.min(taskTimeoutMs, 90000);
    let sessionReady = false;
    while (Date.now() < readyDeadline) {
      const sesRow = (await pool.query('SELECT s.status AS ses_status, s.revocation_epoch, l.status AS lease_status, l.lease_generation FROM market_session s JOIN market_lease l ON l.lease_id=s.lease_id WHERE s.session_id=$1', [sessionId])).rows[0];
      if (sesRow && ['READY', 'DEGRADED_READY', 'ACTIVE'].includes(sesRow.ses_status) && sesRow.lease_status === 'ACTIVE') {
        sessionReady = true;
        evidence.e2eFlow.leaseGeneration = Number(sesRow.lease_generation);
        evidence.securityGates.revocationEpochSynced = Number(sesRow.revocation_epoch) === realRevocationEpoch;
        break;
      }
      if (agentChild.exitCode !== null) break;
      await sleep(500);
    }

    const activeJsonPath = join(isoArtifactRoot, INSTANCE_ID, 'active.json');
    if (existsSync(activeJsonPath)) {
      evidence.e2eFlow.activeJsonObservedDigest = JSON.parse(readFileSync(activeJsonPath, 'utf8')).digest ?? null;
    }
    evidence.dshProvenance.realDshSpawned = agentOutput.stderr.includes('spawn DSH key=');
    evidence.securityGates.releaseSignatureVerified = assignmentReady && evidence.e2eFlow.activeJsonObservedDigest === artifactContentDigest;
    evidence.securityGates.e02ManifestVerified = sessionReady;
    evidence.securityGates.e03ReadyAccepted = sessionReady;
    evidence.securityGates.sessionResourceIdAudienceChecked = sessionReady;
    if (!sessionReady) throw new Error('Node-agent did not reach E-02/E-03 ACTIVE within timeout');

    const taskRunId = `run.w4b.${Date.now()}`;
    const createResp = await httpsJson(`${govUrl}/api/v1/task-runs`, {
      method: 'POST',
      caPem,
      headers: { authorization: `Bearer ${adminJwt}` },
      body: {
        id: taskRunId,
        assignmentId: ASSIGNMENT_ID,
        leaseId,
        marketSessionId: sessionId,
        taskDefinitionVersionId: TASK_DEF_VER_ID,
        input: { prompt: `W4-B formal isolated LAB DSH test: query QMS quality record ${qmsProductNo} and ERP work order ${erpWorkOrderNo} using governed read-only MCP tools.` },
      },
    });
    if (!createResp.ok) throw new Error(`POST /api/v1/task-runs failed: HTTP ${createResp.status}`);
    evidence.e2eFlow.taskRunId = taskRunId;

    const dispatchResp = await httpsJson(`${govUrl}/api/v1/task-runs/${encodeURIComponent(taskRunId)}/dispatch`, {
      method: 'POST',
      caPem,
      headers: { authorization: `Bearer ${adminJwt}` },
      body: {},
    });
    if (!dispatchResp.ok) throw new Error(`POST /dispatch failed: HTTP ${dispatchResp.status}`);

    const taskDeadline = Date.now() + taskTimeoutMs;
    let taskRow = null;
    while (Date.now() < taskDeadline) {
      taskRow = (await pool.query('SELECT id, status, result FROM task_run WHERE id=$1', [taskRunId])).rows[0];
      if (taskRow && ['COMPLETED', 'FAILED', 'CANCELLED', 'TERMINATED'].includes(taskRow.status)) break;
      await sleep(500);
    }
    evidence.e2eFlow.taskRunStatus = taskRow?.status ?? 'TIMEOUT';
    evidence.e2eFlow.stubToolCallsObserved = stub.emittedToolCalls.map((c) => c.name);
    evidence.e2eFlow.stubTurnCount = stub.requestSummaries.length;

    const taskEvents = Array.isArray(taskRow?.result?.events) ? taskRow.result.events : [];
    const turnEnds = taskEvents.filter((item) => (item?.event?.type ?? item?.type) === 'turn/end');
    const lastTurnReason = turnEnds.at(-1)?.event?.data?.reason ?? turnEnds.at(-1)?.data?.reason ?? null;
    evidence.e2eFlow.turnEndWithoutError = turnEnds.length > 0 && lastTurnReason?.kind !== 'error';

    // 7. Query isolated PG16 for ALL F3=Option A tables INCLUDING erp_audit_event
    const decRows = (await pool.query('SELECT id, action, resource, decision, reason, environment FROM authorization_decisions ORDER BY decided_at ASC')).rows;
    const invRows = (await pool.query('SELECT id, task_run_id, runtime_tool_name, result_status, authz_decision_id FROM tool_invocations WHERE task_run_id=$1', [taskRunId])).rows;
    const auditRows = (await pool.query('SELECT action, outcome, runtime_identity, tenant_id, session_id, task_id, grant_id, delegated_by FROM runtime_audit_event ORDER BY created_at ASC')).rows;
    const erpAuditRows = (await pool.query(
      `SELECT event_id, chain_id, sequence, tenant_id, event_type, outcome, reason_code,
              decision_id, payload_hash, prev_chain_hash, chain_hash, hash_version,
              runtime_identity, session_id, task_id, grant_id, delegated_by
         FROM erp_audit_event ORDER BY sequence ASC`,
    )).rows;
    const gwLogRows = (await pool.query(`SELECT action, resource, allowed FROM authz_log WHERE action='gateway.mcp'`)).rows;

    const dbSamples = {
      authorizationDecisions: decRows.map((r) => ({
        id: r.id,
        action: r.action,
        resource: r.resource,
        decision: r.decision,
        reason: r.reason ?? null,
        pdpDecisionId: r.environment?.pdpDecisionId ?? null,
        requestId: r.environment?.requestId ?? null,
        runtimeActorKeys: Object.keys(r.environment?.runtimeActor ?? {}),
        runtimeActor: r.environment?.runtimeActor ?? null,
      })),
      toolInvocationsForTaskRun: invRows,
      runtimeAuditOutcomes: auditRows.map((r) => ({
        action: r.action,
        outcome: r.outcome,
        runtimeIdentity: r.runtime_identity,
        tenantId: r.tenant_id,
        sessionId: r.session_id,
        taskId: r.task_id,
        grantId: r.grant_id,
        delegatedBy: r.delegated_by,
      })),
      erpAuditEvents: erpAuditRows,
    };
    writeFileSync(join(evidenceDir, '09c-governance-db-samples.json'), `${JSON.stringify(dbSamples, null, 2)}\n`, 'utf8');

    const expectedActor = {
      runtimeIdentity: `runtime:node:${NODE_ID}`,
      tenantId: TENANT_ID,
      sessionId,
      taskId: taskRunId,
      grantId: GRANT_ID,
      delegatedBy: ADMIN_USER_ID,
    };

    const qmsDecs = decRows.filter((r) => r.action === QMS_PERMISSION_REF);
    const erpDecs = decRows.filter((r) => r.action === 'erp.tool.invoke');
    const qmsStrictSix = qmsDecs.filter((r) => evaluateStrictSixFieldRuntimeActor(r.environment?.runtimeActor, expectedActor).ok);
    const erpStrictSix = erpDecs.filter((r) => evaluateStrictSixFieldRuntimeActor(r.environment?.runtimeActor, expectedActor).ok);
    const succeededInv = invRows.filter((r) => r.result_status === 'SUCCEEDED');
    const gwAllowRows = gwLogRows.filter((r) => r.allowed === true);

    const dualEval = evaluateDualQmsErpClosedLoop(dbSamples, expectedActor);
    const erpAuditEval = evaluateErpAuditEventChain(erpAuditRows, {
      expectedDecisionId: dualEval.erpPdpDecisionId,
      requireExpectedDecisionId: true,
      expectedRuntimeActor: expectedActor,
    });

    evidence.governanceDbEvidence = {
      newAuthorizationDecisionsCount: decRows.length - beforeCounts.authorization_decisions,
      qmsDecisionCount: qmsDecs.length,
      qmsDecisionWithStrictSixNonNullRuntimeActorCount: qmsStrictSix.length,
      erpDecisionCount: erpDecs.length,
      erpDecisionWithStrictSixNonNullRuntimeActorCount: erpStrictSix.length,
      toolInvocationsSucceededCount: succeededInv.length,
      runtimeAuditEventsCount: auditRows.length - beforeCounts.runtime_audit_event,
      runtimeAuditActions: [...new Set(auditRows.map((r) => r.action))].sort(),
      gatewayMcpAuthzLogCount: gwAllowRows.length,
      qmsAdapterMode,
      erpAdapterMode,
    };
    evidence.erpAuditEventEvidence = {
      rowCount: erpAuditRows.length - beforeCounts.erp_audit_event,
      hashChainValid: erpAuditEval.reasons.every((r) => !r.startsWith('sequence-gap') && !r.startsWith('prev-chain-hash') && !r.startsWith('invalid-chain-hash') && !r.startsWith('hash-version')) && erpAuditRows.length > 0,
      decisionIdLinked: Boolean(dualEval.erpPdpDecisionId) && erpAuditEval.matchedDecisionRows >= 1 && !erpAuditEval.reasons.some((r) => r.startsWith('decision-id-not-linked:') || r === 'erp-decision-environment-pdpDecisionId-missing'),
      decisionIdLinkageSemantics: 'erp_audit_event.decision_id === authorization_decisions.environment.pdpDecisionId (erp-adapter.ts:266-268, erp-decisions.ts:158, erp-mcp-server.ts:267,322,356)',
      erpAuthorizationDecisionId: dualEval.erpDecisionId,
      erpPdpDecisionId: dualEval.erpPdpDecisionId,
      erpAuditDecisionIds: erpAuditRows.map((r) => r.decision_id),
      strictSixNonNullActorColumnsValid: erpAuditEval.reasons.every((r) => !r.startsWith('erp-audit-actor:')) && erpAuditEval.matchedDecisionRows >= 1,
      pr197RawContractsBugObserved: 'Fixed PR #197 (bb36cd09) w4b-contracts.mjs:246 bug that compared erp_audit_event.decision_id against authorization_decisions.id (ad_erp_*) instead of authorization_decisions.environment.pdpDecisionId (dec_*); observed in Stage A sandbox attempt1/2.',
      failureReasons: dualEval.reasons,
    };
    evidence.securityGates.mcpGatewayEnforced = gwAllowRows.length >= 1 && auditRows.some((r) => r.action === 'gateway.mcp' && r.outcome === 'PERMIT');
    evidence.productGapDisclosure = resolveW4bProductGapDisclosure({
      dualEval,
      governanceImageId: resolvedGovImage.id,
      erpStrictSixCount: erpStrictSix.length,
    });

    if (agentChild && agentChild.exitCode === null && agentChild.signalCode === null) {
      try { agentChild.kill('SIGTERM'); } catch { /* ignore */ }
      await Promise.race([new Promise((r) => agentChild.once('exit', r)), sleep(4000)]);
      if (agentChild.exitCode === null) try { agentChild.kill('SIGKILL'); } catch { /* ignore */ }
    }

    // 8. 3 Fail-Closed Negative Cases (preserved unweakened)
    const neg1Res = spawnSync(process.execPath, [
      '--input-type=module',
      '-e',
      `import { verifyReleaseSignature } from ${JSON.stringify(pathToFileURL(join(repoDir, 'node-agent', 'node-agent.mjs')).href)};
       try { verifyReleaseSignature({ id: 'rel.neg', artifact_id: 'ba.neg', content_digest: 'sha256:${'a'.repeat(64)}', signature: null }, [], true); process.exit(1); }
       catch (e) { console.log(e.message); process.exit(0); }`,
    ], { env: { ...agentEnv, NODE_AGENT_SKIP_MAIN: '1' }, encoding: 'utf8', timeout: 10000 });
    evidence.negativeCases.push({
      id: 'NEG-1-missing-release-signature',
      expectedFailClosed: true,
      passed: neg1Res.status === 0 && String(neg1Res.stdout).includes('release signature is required'),
      observedCode: neg1Res.status === 0 ? 'RELEASE_SIGNATURE_REQUIRED (node-agent verifyReleaseSignature)' : `exit_${neg1Res.status}`,
    });

    const verNeg2 = verifySessionManifest(sessionManifest, {
      trustedKeys: smTrustJson.items,
      now: new Date(),
      expectedResourceId: 'dshres.wrong.audience.attacker',
      expectedTenantId: TENANT_ID,
      enforceLeaseWindow: false,
      enforceNonce: false,
    });
    evidence.negativeCases.push({
      id: 'NEG-2-wrong-audience-session-resource-id',
      expectedFailClosed: true,
      passed: verNeg2.ok === false,
      observedCode: verNeg2.code ?? verNeg2.reason ?? 'AUDIENCE_REJECTED',
    });

    const negTaskId = `run.w4b.neg-stale.${Date.now()}`;
    const cNeg = await httpsJson(`${govUrl}/api/v1/task-runs`, {
      method: 'POST',
      caPem,
      headers: { authorization: `Bearer ${adminJwt}` },
      body: { id: negTaskId, assignmentId: ASSIGNMENT_ID, leaseId, marketSessionId: sessionId, taskDefinitionVersionId: TASK_DEF_VER_ID, input: { prompt: 'NEG-3 stale leaseGeneration probe' } },
    });
    let neg3Passed = false;
    let neg3Code = `create_http_${cNeg.status}`;
    if (cNeg.ok) {
      await httpsJson(`${govUrl}/api/v1/task-runs/${encodeURIComponent(negTaskId)}/dispatch`, { method: 'POST', caPem, headers: { authorization: `Bearer ${adminJwt}` }, body: {} });
      await httpsJson(`${govUrl}/api/v1/task-runs/${encodeURIComponent(negTaskId)}/start`, { method: 'POST', caPem, mtls: { cert: nodeCertPem, key: nodeKeyPem }, body: {} });
      await pool.query('UPDATE market_lease SET lease_generation = lease_generation + 1 WHERE lease_id=$1', [leaseId]);
      const compNeg = await httpsJson(`${govUrl}/api/v1/task-runs/${encodeURIComponent(negTaskId)}/complete`, { method: 'POST', caPem, mtls: { cert: nodeCertPem, key: nodeKeyPem }, body: { result: { events: [] } } });
      const negTaskRow = (await pool.query('SELECT status FROM task_run WHERE id=$1', [negTaskId])).rows[0];
      neg3Code = `HTTP_${compNeg.status}:${compNeg.json?.error?.code ?? compNeg.json?.code ?? 'unknown'}`;
      neg3Passed = compNeg.status === 409 && negTaskRow?.status !== 'COMPLETED';
    }
    evidence.negativeCases.push({
      id: 'NEG-3-stale-lease-generation-complete-409',
      expectedFailClosed: true,
      passed: neg3Passed,
      observedCode: neg3Code,
    });

    const baseGatesPass =
      evidence.dshProvenance.tarballSha256Matched &&
      evidence.dshProvenance.linuxNativeAddonsLocked &&
      evidence.dshProvenance.realDshSpawned &&
      evidence.securityGates.releaseSignatureVerified &&
      evidence.securityGates.e02ManifestVerified &&
      evidence.securityGates.e03ReadyAccepted &&
      evidence.securityGates.sessionResourceIdAudienceChecked &&
      evidence.securityGates.revocationEpochSynced &&
      evidence.securityGates.mcpGatewayEnforced &&
      evidence.securityGates.nodeExtraCaCertsVerified &&
      evidence.e2eFlow.taskRunStatus === 'COMPLETED' &&
      evidence.e2eFlow.turnEndWithoutError &&
      evidence.negativeCases.length === 3 &&
      evidence.negativeCases.every((c) => c.passed === true);

    if (baseGatesPass && dualEval.ok) {
      evidence.status = 'PASS_LAB_L2_REAL_RO_STUB';
      evidence.verdict = 'PASS_LAB_ONLY';
    } else if (baseGatesPass && dualEval.productGapBlocked) {
      evidence.status = 'BLOCKED_PRODUCT_GAP_ERP_RUNTIME_ACTOR';
      evidence.verdict = 'BLOCKED';
      evidence.stopLossReason = 'ERP runtimeActor 4 fields (sessionId/taskId/grantId/delegatedBy) are NULL due to confirmed product code gap in governance/src/integrations/erp-mcp-http.ts & node-agent/erp-mcp.mjs; strict F3=OptionA assertion refuses to pass until independent product PR + rebuilt image lands.';
    } else {
      evidence.status = 'FAIL';
      evidence.verdict = 'FAIL';
      evidence.error = `Strict W4-B gates failed: ${dualEval.reasons.join(', ') || 'base-gate-failure'}`;
    }
  } catch (err) {
    evidence.status = 'FAIL';
    evidence.verdict = 'FAIL';
    evidence.error = sanitizeText(err instanceof Error ? err.message : String(err), secretsToScrub);
  } finally {
    if (agentChild && agentChild.exitCode === null && agentChild.signalCode === null) {
      try { agentChild.kill('SIGTERM'); } catch { /* ignore */ }
      await Promise.race([new Promise((r) => agentChild.once('exit', r)), sleep(4000)]);
      if (agentChild.exitCode === null) try { agentChild.kill('SIGKILL'); } catch { /* ignore */ }
    }
    if (stub) await stub.close().catch(() => {});
    await pool.end().catch(() => {});
    writeFileSync(join(evidenceDir, '09-node-agent-redacted.log'), sanitizeText(`=== STDOUT ===\n${agentOutput.stdout}\n=== STDERR ===\n${agentOutput.stderr}\n`, secretsToScrub), 'utf8');
    if (stub) {
      writeFileSync(join(evidenceDir, '09-openai-stub-requests.json'), `${JSON.stringify({ llmDriver: W4B_LLM_DRIVER, loopbackOnly: true, realApiKeyUsed: false, requestSummaries: stub.requestSummaries, emittedToolCalls: stub.emittedToolCalls }, null, 2)}\n`, 'utf8');
    }
    writeFileSync(join(evidenceDir, '09-step6-dsh.json'), `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
    console.log(JSON.stringify({ status: evidence.status, verdict: evidence.verdict, taskRunStatus: evidence.e2eFlow.taskRunStatus }));
  }

  if (evidence.status === 'PASS_LAB_L2_REAL_RO_STUB') process.exit(0);
  if (evidence.status === 'BLOCKED_PRODUCT_GAP_ERP_RUNTIME_ACTOR' || evidence.status === 'BLOCKED_TIMEBOX_STOP_LOSS') process.exit(10);
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
