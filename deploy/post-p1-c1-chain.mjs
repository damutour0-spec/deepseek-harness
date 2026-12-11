// Post-P1 C1 step 2/3: RolePackage(role.quality@1.0.0, assets.knowledge) → BuildArtifact →
// artifact evaluation → PackageRelease → ReleaseManifest (KNOWLEDGE entry) → verify.
//
// Prereq: knowledge.mfg-quality@1.0.0 already evaluated+published (deploy/post-p1-c1-knowledge-publish.mjs),
// and the governance image includes the P1-3b knowledge evaluation gate.
// Production admission is NOT changed: no Grant/Session/TaskRun, no policy, no production env switch.
// Runs INSIDE the governance container; admin JWT minted in memory and never printed.
import { createHmac } from 'node:crypto';

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const ADMIN = '00002018';
const TENANT = 'tenant-a';
const ROLE = process.env.ROLE_ID || 'role.quality';
const VERSION = '1.0.0';
const KNOWLEDGE = 'knowledge.mfg-quality@1.0.0';
const DATASET = process.env.EVAL_DATASET || 'post-p1-c1/role.quality@1.0.0';

if (!SECRET) { console.error('JWT_SECRET missing'); process.exit(2); }

function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub, iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body + '.' + createHmac('sha256', SECRET).update(body).digest('base64url');
}

async function call(method, path, body) {
  const res = await fetch(GOV + path, {
    method,
    headers: { authorization: 'Bearer ' + jwt(ADMIN), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 900) }; }
  return { status: res.status, data };
}
const ok = (status) => status >= 200 && status < 300;
function stop(step, res, extra = {}) {
  console.error(JSON.stringify({ step, ok: false, httpStatus: res?.status ?? null, error: res?.data ?? null, ...extra }));
  process.exit(1);
}
function emit(step, payload) { console.log(JSON.stringify({ step, ok: true, ...payload })); }

// ---------- 1. RoleDefinition + RolePackage ----------
async function ensureRole() {
  const list = await call('GET', '/api/v1/roles');
  if (!ok(list.status)) stop('1.roles', list);
  const exists = Array.isArray(list.data) && list.data.some((row) => row.id === ROLE);
  if (exists) return true;
  const created = await call('POST', '/api/v1/roles', {
    id: ROLE, name: '质量检查岗', description: 'Post-P1 C1: knowledge-bound quality role package', owner: ADMIN, tenantId: TENANT,
  });
  if (!ok(created.status) && created.status !== 409) stop('1.role.create', created);
  return true;
}

async function findRolePackage() {
  const list = await call('GET', '/api/v1/role-packages?limit=200');
  if (!ok(list.status)) return null;
  const items = Array.isArray(list.data?.items) ? list.data.items : (Array.isArray(list.data) ? list.data : []);
  return items.find((row) => row.id === `${ROLE}@${VERSION}`) ?? null;
}

async function ensureRolePackage() {
  const body = {
    versionLabel: VERSION,
    assets: { knowledge: [{ versionId: KNOWLEDGE }] },
    policies: { policyVersion: '1.0.0' },
    evaluation: {},
    runtimeRequirements: {},
  };
  const res = await call('POST', `/api/v1/roles/${ROLE}/packages`, body);
  if (ok(res.status)) {
    emit('1.role-package', { httpStatus: res.status, rolePackageId: res.data.id, contentDigest: res.data.content_digest, assets: res.data.assets });
    return res.data;
  }
  const existing = await findRolePackage();
  if (res.status === 409 && existing) {
    emit('1.role-package', { httpStatus: res.status, existing: true, rolePackageId: existing.id, contentDigest: existing.content_digest, assets: existing.assets });
    return existing;
  }
  stop('1.role-package', res, { code: res.data?.error?.code ?? res.data?.code });
}

// ---------- 2. BuildArtifact ----------
async function createArtifact(rolePackageId) {
  const res = await call('POST', '/api/v1/build-artifacts', { rolePackageId });
  if (!ok(res.status)) stop('2.build-artifact', res);
  const knowledge = Array.isArray(res.data.dependency_manifest?.knowledge) ? res.data.dependency_manifest.knowledge : [];
  const entry = knowledge.find((item) => item.assetVersionId === KNOWLEDGE) ?? null;
  emit('2.build-artifact', {
    httpStatus: res.status, artifactId: res.data.id, contentDigest: res.data.content_digest,
    runtimeType: res.data.runtime_type, runtimeVersion: res.data.runtime_version, compilerVersion: res.data.compiler_version,
    dependencyManifestKeys: Object.keys(res.data.dependency_manifest ?? {}),
    knowledgeDependency: entry,
    knowledgeDependencyMatches: Boolean(entry && entry.assetId === 'knowledge.mfg-quality' && entry.version === '1.0.0'),
  });
  if (!entry) stop('2.build-artifact', res, { reason: 'dependency_manifest.knowledge missing' });
  return res.data;
}

// ---------- 3. Artifact evaluation ----------
async function evaluateArtifact(artifactId) {
  const res = await call('POST', '/api/v1/evaluation-runs', { artifactId, datasetVersion: DATASET });
  if (!ok(res.status)) stop('3.evaluation', res);
  const closureAssets = Array.isArray(res.data.closure?.assets) ? res.data.closure.assets : [];
  emit('3.evaluation', {
    httpStatus: res.status, evaluationRunId: res.data.id, status: res.data.status, gateDecision: res.data.gateDecision,
    contentDigest: res.data.content_digest, closureDigest: res.data.closureDigest,
    closurePassed: res.data.closure?.passed ?? null,
    closureFailures: res.data.closure?.failures ?? null,
    closureAssets: closureAssets.map((asset) => ({
      assetVersionId: asset.assetVersionId, usageType: asset.usageType, contentDigest: asset.contentDigest,
      evaluationId: asset.evaluationId, evaluationStatus: asset.evaluationStatus,
    })),
    checks: (res.data.checks ?? []).map((check) => ({ key: check.key, passed: check.passed })),
  });
  if (res.data.status !== 'passed') stop('3.evaluation', res, { reason: 'artifact evaluation did not pass' });
  return res.data;
}

// ---------- 4. Release + approve + transitions ----------
async function createRelease(artifactId) {
  const res = await call('POST', '/api/v1/package-releases', { artifactId });
  if (!ok(res.status)) stop('4.release.create', res);
  emit('4.release.create', { httpStatus: res.status, releaseId: res.data.id, contentDigest: res.data.content_digest, status: res.data.status });
  return res.data;
}

async function approveRelease(releaseId) {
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

// ---------- 5. ReleaseManifest + KNOWLEDGE entry ----------
async function issueManifest(releaseId) {
  const res = await call('POST', `/api/v1/releases/${releaseId}/release-manifests`, {});
  if (!ok(res.status)) stop('5.release-manifest', res);
  const manifest = res.data.manifest ?? {};
  const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
  const knowledgeEntries = entries.filter((entry) => entry.type === 'KNOWLEDGE');
  const knowledge = knowledgeEntries.find((entry) => entry.assetVersionId === KNOWLEDGE) ?? null;
  emit('5.release-manifest', {
    httpStatus: res.status,
    manifestId: manifest.releaseManifestId,
    contentDigest: res.data.contentDigest,
    manifestContentDigest: manifest.contentDigest,
    status: res.data.status,
    createdAt: res.data.createdAt,
    entryTypes: entries.map((entry) => entry.type),
    roleEntry: entries.find((entry) => entry.type === 'ROLE') ?? null,
    knowledgeEntryCount: knowledgeEntries.length,
    knowledgeEntry: knowledge,
    knowledgeEntryComplete: Boolean(knowledge
      && knowledge.assetId === 'knowledge.mfg-quality'
      && knowledge.version === '1.0.0'
      && knowledge.assetVersionId === KNOWLEDGE
      && typeof knowledge.indexBuildId === 'string' && knowledge.indexBuildId.length > 0
      && typeof knowledge.providerRef === 'string' && knowledge.providerRef.length > 0
      && knowledge.delivery === 'REFERENCE'
      && knowledge.accessScope === `tenant:${TENANT}`
      && knowledge.required === true
      && knowledge.mandatory === true
      && /^sha256:[0-9a-f]{64}$/.test(String(knowledge.digest ?? ''))),
    signatureKeyId: manifest.signature?.keyId,
    signatureAlgorithm: manifest.signature?.alg,
    signaturePurpose: manifest.signature?.purpose,
  });
  if (!knowledge) stop('5.release-manifest', res, { reason: 'KNOWLEDGE entry missing from ReleaseManifest' });
  return { envelope: res.data, manifest };
}

async function verifyManifest(manifestId) {
  const res = await call('POST', `/api/v1/release-manifests/${manifestId}/verify`, {});
  if (!ok(res.status)) stop('5.release-manifest.verify', res);
  emit('5.release-manifest.verify', { httpStatus: res.status, digestBound: res.data.digestBound, signatureValid: res.data.signatureValid, manifestId });
  if (!res.data.digestBound || !res.data.signatureValid) stop('5.release-manifest.verify', res, { reason: 'manifest signature/digest verification failed' });
  return res.data;
}

async function main() {
  emit('preflight', { govBase: GOV, tenant: TENANT, role: ROLE, version: VERSION, knowledge: KNOWLEDGE, dataset: DATASET, admin: ADMIN });
  await ensureRole();
  const rolePackage = await ensureRolePackage();
  const artifact = await createArtifact(rolePackage.id);
  const evaluation = await evaluateArtifact(artifact.id);
  const release = await createRelease(artifact.id);
  await approveRelease(release.id);
  for (const action of ['canary', 'online-evaluate', 'rollout', 'activate']) await transition(release.id, action);
  const { envelope, manifest } = await issueManifest(release.id);
  await verifyManifest(manifest.releaseManifestId);
  const knowledgeEntry = (manifest.entries ?? []).find((entry) => entry.type === 'KNOWLEDGE' && entry.assetVersionId === KNOWLEDGE) ?? null;
  console.log(JSON.stringify({
    step: 'summary', ok: true,
    rolePackageId: rolePackage.id,
    rolePackageDigest: rolePackage.content_digest,
    artifactId: artifact.id,
    artifactDigest: artifact.content_digest,
    artifactEvaluationRunId: evaluation.id,
    releaseId: release.id,
    releaseDigest: release.content_digest,
    releaseManifestId: manifest.releaseManifestId,
    releaseManifestDigest: envelope.contentDigest,
    knowledgeEntry,
    knowledge: KNOWLEDGE,
  }));
}

main().catch((error) => {
  console.error(JSON.stringify({ step: 'fatal', ok: false, message: error?.message ?? String(error), name: error?.name ?? null }));
  process.exit(1);
});
