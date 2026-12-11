// P1-C1 knowledge+tool E2E, phase 1 (TEST FIXTURE, tenant-a acceptance environment).
//
// Creates a test RolePackage that pins BOTH:
//   - knowledge.mfg-quality@1.0.0  (digest sha256:c9f343cb…39b61)
//   - tool.qms.search_quality_records@1.0.1 (digest sha256:80039f36…bebb4)
// then BuildArtifact -> artifact evaluation -> PackageRelease -> state machine -> ReleaseManifest
// and verifies the manifest is digest-bound + signature-valid with KNOWLEDGE and TOOL entries.
//
// No SQL write, no gate bypass. Market write window / Listing / Grant / Session are NOT touched here.
// Runs INSIDE deploy-governance-1; admin JWT is minted in memory and never printed.
import { createHmac } from 'node:crypto';

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const ADMIN = '00002018';
const TENANT = 'tenant-a';
const ROLE = process.env.ROLE_ID || 'role.quality-tool';
const VERSION = process.env.ROLE_VERSION || '1.0.0';
const TOOL = 'tool.qms.search_quality_records@1.0.1';
const TOOL_DIGEST = 'sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4';
const KNOWLEDGE = 'knowledge.mfg-quality@1.0.0';
const KNOWLEDGE_DIGEST = 'sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61';
const DATASET = process.env.EVAL_DATASET || 'p1-c1-knowledge-tool-e2e';

if (!SECRET) { console.error(JSON.stringify({ step: 'fatal', code: 'JWT_SECRET_MISSING' })); process.exit(2); }

function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub, iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body) {
  const res = await fetch(GOV + path, {
    method,
    headers: { authorization: 'Bearer ' + jwt(ADMIN), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 900) }; }
  return { status: res.status, data };
}
const ok = (s) => s >= 200 && s < 300;
const emit = (step, payload) => console.log(JSON.stringify({ step, ok: true, ...payload }));
function stop(step, r, extra = {}) {
  console.error(JSON.stringify({ step, ok: false, httpStatus: r?.status ?? null, error: r?.data ?? null, ...extra }));
  process.exit(1);
}
const codeOf = (r) => r.data?.error?.code ?? r.data?.code ?? null;

// ---------- 0. pinned versions must be PUBLISHED with the expected digests ----------
async function pinAssets() {
  const tool = await call('GET', '/api/v1/assets/tool.qms.search_quality_records');
  const tv = (tool.data?.versions ?? []).find((v) => v.version === '1.0.1');
  const knowledge = await call('GET', '/api/v1/assets/knowledge.mfg-quality');
  const kv = (knowledge.data?.versions ?? []).find((v) => v.version === '1.0.0');
  emit('0.pins', {
    tool: { httpStatus: tool.status, version: tv?.version, evalStatus: tv?.eval_status, lifecycle: tv?.lifecycle_state, digest: tv?.content_digest },
    knowledge: { httpStatus: knowledge.status, version: kv?.version, evalStatus: kv?.eval_status, lifecycle: kv?.lifecycle_state, digest: kv?.content_digest },
  });
  if (tv?.content_digest !== TOOL_DIGEST || tv?.eval_status !== 'passed' || tv?.lifecycle_state !== 'PUBLISHED') {
    stop('0.pins.tool', tool, { reason: 'tool version is not the pinned PUBLISHED/passed version' });
  }
  if (kv?.content_digest !== KNOWLEDGE_DIGEST || kv?.eval_status !== 'passed' || kv?.lifecycle_state !== 'PUBLISHED') {
    stop('0.pins.knowledge', knowledge, { reason: 'knowledge version is not the pinned PUBLISHED/passed version' });
  }
}

// ---------- 1. role definition + package (both dimensions) ----------
async function ensureRole() {
  const list = await call('GET', '/api/v1/roles');
  if (!ok(list.status)) stop('1.roles', list);
  if (Array.isArray(list.data) && list.data.some((r) => r.id === ROLE)) {
    emit('1.role', { existing: true, roleId: ROLE });
    return;
  }
  const created = await call('POST', '/api/v1/roles', {
    id: ROLE, name: '质量工具检查岗（验收夹具）',
    description: 'TEST_FIXTURE tenant-a: knowledge.mfg-quality@1.0.0 + tool.qms.search_quality_records@1.0.1',
    owner: ADMIN, tenantId: TENANT,
  });
  if (!ok(created.status) && created.status !== 409) stop('1.role.create', created);
  emit('1.role', { existing: false, roleId: ROLE, httpStatus: created.status });
}

async function findPackage() {
  const list = await call('GET', '/api/v1/role-packages?limit=200');
  if (!ok(list.status)) return null;
  const items = Array.isArray(list.data?.items) ? list.data.items : (Array.isArray(list.data) ? list.data : []);
  return items.find((row) => row.id === `${ROLE}@${VERSION}`) ?? null;
}

async function ensurePackage() {
  const body = {
    versionLabel: VERSION,
    assets: {
      knowledge: [{ versionId: KNOWLEDGE }],
      tools: [{ versionId: TOOL }],
    },
    policies: { policyVersion: '1.0.0' },
    evaluation: {},
    runtimeRequirements: {},
  };
  const res = await call('POST', `/api/v1/roles/${ROLE}/packages`, body);
  if (ok(res.status)) {
    emit('1.role-package', {
      httpStatus: res.status, rolePackageId: res.data.id, contentDigest: res.data.content_digest, assets: res.data.assets,
    });
    return res.data;
  }
  const existing = await findPackage();
  if (res.status === 409 && existing) {
    emit('1.role-package', {
      httpStatus: res.status, existing: true, rolePackageId: existing.id, contentDigest: existing.content_digest, assets: existing.assets,
    });
    return existing;
  }
  stop('1.role-package', res, { code: codeOf(res) });
}

// ---------- 2. BuildArtifact: dependency_manifest must freeze knowledge + tools ----------
async function buildArtifact(rolePackageId) {
  const res = await call('POST', '/api/v1/build-artifacts', { rolePackageId });
  if (!ok(res.status)) stop('2.build-artifact', res);
  const dep = res.data.dependency_manifest ?? {};
  const tools = Array.isArray(dep.tools) ? dep.tools : [];
  const knowledge = Array.isArray(dep.knowledge) ? dep.knowledge : [];
  const tool = tools.find((t) => t.assetVersionId === TOOL) ?? null;
  const knowledgeDep = knowledge.find((k) => k.assetVersionId === KNOWLEDGE) ?? null;
  emit('2.build-artifact', {
    httpStatus: res.status, artifactId: res.data.id, rolePackageId: res.data.role_package_id,
    contentDigest: res.data.content_digest, runtimeType: res.data.runtime_type, runtimeVersion: res.data.runtime_version,
    compilerVersion: res.data.compiler_version,
    dependencyManifestKeys: Object.keys(dep),
    toolDependency: tool, toolMatches: Boolean(tool && tool.version === '1.0.1' && tool.digest === TOOL_DIGEST && tool.runtimeToolName === 'qms.search_quality_records'),
    knowledgeDependency: knowledgeDep, knowledgeMatches: Boolean(knowledgeDep && knowledgeDep.version === '1.0.0' && knowledgeDep.digest === KNOWLEDGE_DIGEST),
  });
  if (!tool || tool.digest !== TOOL_DIGEST || tool.runtimeToolName !== 'qms.search_quality_records') {
    stop('2.build-artifact.tool', res, { reason: 'dependency_manifest.tools missing/mismatched' });
  }
  if (!knowledgeDep || knowledgeDep.digest !== KNOWLEDGE_DIGEST) {
    stop('2.build-artifact.knowledge', res, { reason: 'dependency_manifest.knowledge missing/mismatched' });
  }
  return res.data;
}

// ---------- 3. artifact evaluation ----------
async function evaluateArtifact(artifactId) {
  const res = await call('POST', '/api/v1/evaluation-runs', { artifactId, datasetVersion: DATASET });
  if (!ok(res.status)) stop('3.evaluation', res);
  emit('3.evaluation', {
    httpStatus: res.status, evaluationRunId: res.data.id, status: res.data.status, gateDecision: res.data.gateDecision,
    contentDigest: res.data.content_digest, closureDigest: res.data.closureDigest,
    closurePassed: res.data.closure?.passed ?? null, closureFailures: res.data.closure?.failures ?? null,
    closureAssets: (res.data.closure?.assets ?? []).map((a) => ({
      assetVersionId: a.assetVersionId, usageType: a.usageType, contentDigest: a.contentDigest,
      evaluationId: a.evaluationId, evaluationStatus: a.evaluationStatus,
    })),
    checks: (res.data.checks ?? []).map((c) => ({ key: c.key, passed: c.passed })),
  });
  if (res.data.status !== 'passed') stop('3.evaluation', res, { reason: 'artifact evaluation did not pass' });
  return res.data;
}

// ---------- 4. release + approval + lifecycle ----------
async function createRelease(artifactId) {
  const res = await call('POST', '/api/v1/package-releases', { artifactId });
  if (!ok(res.status)) stop('4.release.create', res);
  emit('4.release.create', { httpStatus: res.status, releaseId: res.data.id, contentDigest: res.data.content_digest, status: res.data.status });
  return res.data;
}
async function approve(releaseId) {
  const res = await call('POST', `/api/v1/package-releases/${releaseId}/approve`, {});
  if (!ok(res.status)) stop('4.release.approve', res);
  emit('4.release.approve', {
    httpStatus: res.status, releaseId: res.data.id, status: res.data.status, approvedBy: res.data.approved_by,
    approvedAt: res.data.approved_at, evaluationRunId: res.data.evaluation_run_id,
    signatureKeyId: res.data.signature_key_id, signatureAlgorithm: res.data.signature_algorithm,
  });
  return res.data;
}
async function transition(releaseId, action) {
  const res = await call('POST', `/api/v1/package-releases/${releaseId}/${action}`, {});
  if (!ok(res.status)) stop(`4.release.${action}`, res);
  emit(`4.release.${action}`, { httpStatus: res.status, releaseId: res.data.id, status: res.data.status, revision: res.data.revision });
  return res.data;
}

// ---------- 5. ReleaseManifest: KNOWLEDGE + TOOL, digestBound/signatureValid ----------
async function issueManifest(releaseId) {
  const res = await call('POST', `/api/v1/releases/${releaseId}/release-manifests`, {});
  if (!ok(res.status)) stop('5.manifest.issue', res);
  const manifest = res.data.manifest ?? {};
  const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
  const knowledge = entries.find((e) => e.type === 'KNOWLEDGE' && e.assetVersionId === KNOWLEDGE) ?? null;
  const tool = entries.find((e) => e.type === 'TOOL' && e.assetVersionId === TOOL) ?? null;
  const role = entries.find((e) => e.type === 'ROLE') ?? null;
  const knowledgeComplete = Boolean(knowledge
    && knowledge.ref === 'knowledge.mfg-quality' && knowledge.version === '1.0.0'
    && knowledge.digest === KNOWLEDGE_DIGEST
    && typeof knowledge.indexBuildId === 'string' && knowledge.indexBuildId.length > 0
    && typeof knowledge.providerRef === 'string' && knowledge.providerRef.length > 0
    && knowledge.delivery === 'REFERENCE'
    && knowledge.accessScope === `tenant:${TENANT}`
    && knowledge.required === true && knowledge.mandatory === true);
  const toolComplete = Boolean(tool
    && tool.ref === 'tool.qms.search_quality_records' && tool.version === '1.0.1'
    && tool.digest === TOOL_DIGEST && tool.delivery === 'GATEWAY'
    && tool.metadata?.executionMode === 'gateway'
    && tool.metadata?.runtimeToolName === 'qms.search_quality_records');
  emit('5.manifest.issue', {
    httpStatus: res.status, manifestId: manifest.releaseManifestId, contentDigest: res.data.contentDigest,
    manifestContentDigest: manifest.contentDigest, status: res.data.status, createdAt: res.data.createdAt,
    entryTypes: entries.map((e) => e.type), roleEntry: role,
    knowledgeEntry: knowledge, knowledgeEntryComplete: knowledgeComplete,
    toolEntry: tool, toolEntryComplete: toolComplete,
    signatureKeyId: manifest.signature?.keyId, signatureAlgorithm: manifest.signature?.alg, signaturePurpose: manifest.signature?.purpose,
  });
  if (!role) stop('5.manifest.role', res, { reason: 'ROLE entry missing' });
  if (!knowledgeComplete) stop('5.manifest.knowledge', res, { reason: 'KNOWLEDGE entry missing/incomplete' });
  if (!toolComplete) stop('5.manifest.tool', res, { reason: 'TOOL entry missing/incomplete' });
  return { envelope: res.data, manifest };
}
async function verifyManifest(manifestId) {
  const res = await call('POST', `/api/v1/release-manifests/${manifestId}/verify`, {});
  if (!ok(res.status)) stop('5.manifest.verify', res);
  emit('5.manifest.verify', { httpStatus: res.status, manifestId, digestBound: res.data.digestBound, signatureValid: res.data.signatureValid });
  if (res.data.digestBound !== true || res.data.signatureValid !== true) {
    stop('5.manifest.verify', res, { reason: 'manifest digest/signature verification failed' });
  }
  return res.data;
}

async function main() {
  emit('preflight', { govBase: GOV, tenant: TENANT, role: ROLE, version: VERSION, tool: TOOL, knowledge: KNOWLEDGE, dataset: DATASET });
  await pinAssets();
  await ensureRole();
  const rolePackage = await ensurePackage();
  const artifact = await buildArtifact(rolePackage.id);
  const evaluation = await evaluateArtifact(artifact.id);
  const release = await createRelease(artifact.id);
  await approve(release.id);
  for (const action of ['canary', 'online-evaluate', 'rollout', 'activate']) await transition(release.id, action);
  const { envelope, manifest } = await issueManifest(release.id);
  await verifyManifest(manifest.releaseManifestId);
  console.log(JSON.stringify({
    step: 'SUMMARY', ok: true,
    roleId: ROLE, rolePackageId: rolePackage.id, rolePackageDigest: rolePackage.content_digest,
    artifactId: artifact.id, artifactDigest: artifact.content_digest,
    evaluationRunId: evaluation.id, evaluationDigest: evaluation.content_digest, evaluationStatus: evaluation.status,
    releaseId: release.id, releaseDigest: release.content_digest,
    releaseManifestId: manifest.releaseManifestId, releaseManifestDigest: envelope.contentDigest,
    releaseContentDigest: manifest.releaseContentDigest,
    knowledgeEntry: (manifest.entries ?? []).find((e) => e.type === 'KNOWLEDGE') ?? null,
    toolEntry: (manifest.entries ?? []).find((e) => e.type === 'TOOL') ?? null,
    entryTypes: (manifest.entries ?? []).map((e) => e.type),
  }));
}
main().catch((error) => {
  console.error(JSON.stringify({ step: 'fatal', ok: false, message: error?.message ?? String(error), code: error?.code ?? null }));
  process.exit(1);
});
