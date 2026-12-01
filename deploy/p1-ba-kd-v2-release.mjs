// P1-BA-KD v2 activation, phase 1 (TEST FIXTURE, tenant-a acceptance only).
//
// Takes the ALREADY BUILT v2 BuildArtifact `ba.p1bakd.1796019003116.knowledgetool`
// (contentDigest sha256:704f7be9..., knowledge-bound, marker eaagp.build-content-digest/v2)
// through the REAL governance API:
//
//   artifact evaluation (required by release approve) -> PackageRelease -> approve (ed25519)
//   -> canary -> online-evaluate -> rollout -> activate -> ReleaseManifest -> verify
//
// No SQL write, no gate bypass, no artifact rebuild (the v2 artifact is the fixed input).
// Runs INSIDE deploy-governance-1; admin JWT is minted in memory and never printed.
import { createHmac } from 'node:crypto';

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const ADMIN = '00002018';
const TENANT = 'tenant-a';
const ROLE = 'role.qms-e2e';
const ROLE_PACKAGE = 'role.qms-e2e@2.0.0';
const ROLE_PACKAGE_DIGEST = 'sha256:7a8e8a79739c3485e9d0dafba34993a8bc0cfeded6561a30675d6bfe79f61abc';
const ARTIFACT = process.env.ARTIFACT_ID || 'ba.p1bakd.1796019003116.knowledgetool';
const ARTIFACT_DIGEST = 'sha256:704f7be9d50710f4c305011143e2a9057d623283c5a44a2bd89429e403abf538';
const TOOL = 'tool.qms.search_quality_records@1.0.1';
const TOOL_DIGEST = 'sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4';
const KNOWLEDGE = 'knowledge.mfg-quality@1.0.0';
const KNOWLEDGE_DIGEST = 'sha256:c9f343cb4ed2232db5499876f875f17beee108cd8e082f0ce1ac38c6c0d39b61';
const DATASET = process.env.EVAL_DATASET || 'p1-ba-kd-v2-activation';
const STATE_FILE = '/tmp/p1-ba-kd-v2-state.json';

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
const emit = (step, payload) => console.log(JSON.stringify({ step, ts: new Date().toISOString(), ...payload }));
function stop(step, r, extra = {}) {
  console.error(JSON.stringify({ step, ok: false, httpStatus: r?.status ?? null, error: r?.data ?? null, ...extra }));
  process.exit(1);
}
const codeOf = (r) => r.data?.error?.code ?? r.data?.code ?? null;

// ---------- 0. the v2 artifact is the fixed input: digest + knowledge binding + marker ----------
async function inspectArtifact() {
  const res = await call('GET', `/api/v1/build-artifacts/${ARTIFACT}`);
  if (!ok(res.status)) stop('0.artifact.read', res);
  const art = res.data;
  const dep = art.dependency_manifest ?? {};
  const knowledge = Array.isArray(dep.knowledge) ? dep.knowledge : [];
  const k = knowledge.find((row) => row.assetVersionId === KNOWLEDGE) ?? null;
  const marker = dep.contentDigestSchema ?? null;
  emit('0.artifact', {
    httpStatus: res.status, artifactId: art.id, rolePackageId: art.role_package_id,
    contentDigest: art.content_digest, marker, dependencyManifestKeys: Object.keys(dep),
    knowledgeDependency: k,
  });
  if (art.id !== ARTIFACT) stop('0.artifact.id', res, { reason: 'unexpected artifact id' });
  if (art.content_digest !== ARTIFACT_DIGEST) stop('0.artifact.digest', res, { reason: `artifact digest is ${art.content_digest}, expected ${ARTIFACT_DIGEST}` });
  if (art.role_package_id !== ROLE_PACKAGE) stop('0.artifact.role', res, { reason: `artifact role package is ${art.role_package_id}` });
  if (marker !== 'eaagp.build-content-digest/v2') stop('0.artifact.marker', res, { reason: `contentDigestSchema is ${String(marker)}` });
  if (!k || k.digest !== KNOWLEDGE_DIGEST || k.version !== '1.0.0') stop('0.artifact.knowledge', res, { reason: 'knowledge dependency missing/mismatched' });
  return art;
}

// ---------- 1. artifact evaluation (release approve re-checks it) ----------
async function ensureEvaluation() {
  const list = await call('GET', '/api/v1/evaluation-runs');
  if (ok(list.status)) {
    const items = Array.isArray(list.data?.items) ? list.data.items : (Array.isArray(list.data) ? list.data : []);
    const prior = items.find((row) => row.artifact_id === ARTIFACT && row.status === 'passed' && row.content_digest === ARTIFACT_DIGEST);
    if (prior) {
      emit('1.evaluation.reuse', { evaluationRunId: prior.id, status: prior.status, contentDigest: prior.content_digest, closureDigest: prior.closure_digest ?? null });
      return prior;
    }
  }
  const res = await call('POST', '/api/v1/evaluation-runs', { artifactId: ARTIFACT, datasetVersion: DATASET });
  if (!ok(res.status)) stop('1.evaluation', res);
  const ev = res.data;
  const closure = ev.closure ?? {};
  emit('1.evaluation', {
    httpStatus: res.status, evaluationRunId: ev.id, status: ev.status, gateDecision: ev.gateDecision,
    contentDigest: ev.content_digest ?? ev.contentDigest, closureDigest: closure.closureDigest ?? ev.closureDigest ?? null,
    closurePassed: closure.passed ?? null, closureFailures: closure.failures ?? null,
    closureAssets: (closure.assets ?? []).map((a) => ({
      assetVersionId: a.assetVersionId, usageType: a.usageType, contentDigest: a.contentDigest,
      evaluationId: a.evaluationId, evaluationStatus: a.evaluationStatus,
    })),
    checks: (ev.checks ?? []).map((c) => ({ key: c.key, passed: c.passed })),
  });
  if (ev.status !== 'passed') stop('1.evaluation', res, { reason: 'artifact evaluation did not pass' });
  const clauses = closure.assets ?? [];
  if (!clauses.some((a) => a.usageType === 'knowledge' && a.assetVersionId === KNOWLEDGE && a.evaluationStatus === 'passed')) {
    stop('1.evaluation.knowledge', res, { reason: 'knowledge closure asset missing from artifact evaluation' });
  }
  if (!clauses.some((a) => a.usageType === 'tools' && a.assetVersionId === TOOL && a.evaluationStatus === 'passed')) {
    stop('1.evaluation.tool', res, { reason: 'tool closure asset missing from artifact evaluation' });
  }
  return ev;
}

// ---------- 2. PackageRelease + approval + lifecycle ----------
async function createRelease() {
  const list = await call('GET', '/api/v1/package-releases');
  if (ok(list.status)) {
    const items = Array.isArray(list.data?.items) ? list.data.items : (Array.isArray(list.data) ? list.data : []);
    const prior = items.find((row) => row.artifact_id === ARTIFACT && row.status === 'ACTIVE');
    if (prior) {
      emit('2.release.reuse', { releaseId: prior.id, status: prior.status, contentDigest: prior.content_digest });
      return prior;
    }
    const stale = items.find((row) => row.artifact_id === ARTIFACT);
    if (stale) stop('2.release.existing', list, { reason: `artifact already has a release in status ${stale.status}` });
  }
  const res = await call('POST', '/api/v1/package-releases', { artifactId: ARTIFACT });
  if (!ok(res.status)) stop('2.release.create', res);
  emit('2.release.create', { httpStatus: res.status, releaseId: res.data.id, contentDigest: res.data.content_digest, status: res.data.status });
  if (res.data.content_digest !== ARTIFACT_DIGEST) stop('2.release.digest', res, { reason: 'release digest does not inherit the v2 artifact digest' });
  return res.data;
}
async function approve(releaseId) {
  const res = await call('POST', `/api/v1/package-releases/${releaseId}/approve`, {});
  if (!ok(res.status)) stop('2.release.approve', res);
  emit('2.release.approve', {
    httpStatus: res.status, releaseId: res.data.id, status: res.data.status, approvedBy: res.data.approved_by,
    approvedAt: res.data.approved_at, evaluationRunId: res.data.evaluation_run_id,
    signatureKeyId: res.data.signature_key_id, signatureAlgorithm: res.data.signature_algorithm,
  });
  if (res.data.status !== 'APPROVED') stop('2.release.approve', res, { reason: 'release not APPROVED' });
  return res.data;
}
async function transition(releaseId, action) {
  const res = await call('POST', `/api/v1/package-releases/${releaseId}/${action}`, {});
  if (!ok(res.status)) stop(`2.release.${action}`, res);
  emit(`2.release.${action}`, { httpStatus: res.status, releaseId: res.data.id, status: res.data.status, revision: res.data.revision });
  return res.data;
}

// ---------- 3. ReleaseManifest + verify ----------
async function issueManifest(releaseId) {
  const res = await call('POST', `/api/v1/releases/${releaseId}/release-manifests`, {});
  if (!ok(res.status)) stop('3.manifest.issue', res);
  const manifest = res.data.manifest ?? {};
  const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
  const role = entries.find((e) => e.type === 'ROLE') ?? null;
  const tool = entries.find((e) => e.type === 'TOOL' && e.assetVersionId === TOOL) ?? null;
  const knowledge = entries.find((e) => e.type === 'KNOWLEDGE' && e.assetVersionId === KNOWLEDGE) ?? null;
  const policy = entries.find((e) => e.type === 'POLICY') ?? null;
  const runtime = entries.find((e) => e.type === 'RUNTIME') ?? null;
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
  emit('3.manifest.issue', {
    httpStatus: res.status, manifestId: manifest.releaseManifestId, contentDigest: res.data.contentDigest,
    manifestContentDigest: manifest.contentDigest, releaseContentDigest: manifest.releaseContentDigest,
    artifactId: manifest.artifactId, status: res.data.status, createdAt: res.data.createdAt,
    entryTypes: entries.map((e) => e.type),
    roleEntry: role, policyEntry: policy, runtimeEntry: runtime,
    toolEntry: tool, toolEntryComplete: toolComplete,
    knowledgeEntry: knowledge, knowledgeEntryComplete: knowledgeComplete,
    signatureKeyId: manifest.signature?.keyId, signatureAlgorithm: manifest.signature?.alg, signaturePurpose: manifest.signature?.purpose,
  });
  if (!role || role.digest !== ROLE_PACKAGE_DIGEST) stop('3.manifest.role', res, { reason: 'ROLE entry missing or digest != role package digest' });
  if (!toolComplete) stop('3.manifest.tool', res, { reason: 'TOOL entry missing/incomplete' });
  if (!knowledgeComplete) stop('3.manifest.knowledge', res, { reason: 'KNOWLEDGE entry missing/incomplete' });
  if (!policy) stop('3.manifest.policy', res, { reason: 'POLICY entry missing' });
  if (!runtime) stop('3.manifest.runtime', res, { reason: 'RUNTIME entry missing' });
  if (manifest.releaseContentDigest !== ARTIFACT_DIGEST) stop('3.manifest.releaseDigest', res, { reason: 'manifest releaseContentDigest != v2 artifact digest' });
  if (manifest.artifactId !== ARTIFACT) stop('3.manifest.artifact', res, { reason: 'manifest artifactId != v2 artifact' });
  return { envelope: res.data, manifest };
}
async function verifyManifest(manifestId) {
  const res = await call('POST', `/api/v1/release-manifests/${manifestId}/verify`, {});
  if (!ok(res.status)) stop('3.manifest.verify', res);
  emit('3.manifest.verify', { httpStatus: res.status, manifestId, digestBound: res.data.digestBound, signatureValid: res.data.signatureValid });
  if (res.data.digestBound !== true || res.data.signatureValid !== true) {
    stop('3.manifest.verify', res, { reason: 'manifest digest/signature verification failed' });
  }
  return res.data;
}

async function main() {
  emit('preflight', { govBase: GOV, tenant: TENANT, role: ROLE, rolePackage: ROLE_PACKAGE, artifact: ARTIFACT, artifactDigest: ARTIFACT_DIGEST, dataset: DATASET });
  const artifact = await inspectArtifact();
  const evaluation = await ensureEvaluation();
  const release = await createRelease();
  if (release.status !== 'ACTIVE') {
    await approve(release.id);
    for (const action of ['canary', 'online-evaluate', 'rollout', 'activate']) await transition(release.id, action);
  }
  const { envelope, manifest } = await issueManifest(release.id);
  const verify = await verifyManifest(manifest.releaseManifestId);
  const summary = {
    step: 'SUMMARY', ok: true, tenant: TENANT,
    artifactId: artifact.id, artifactDigest: artifact.content_digest, artifactMarker: artifact.dependency_manifest?.contentDigestSchema,
    evaluationRunId: evaluation.id, evaluationStatus: evaluation.status,
    releaseId: release.id, releaseDigest: release.content_digest, releaseStatus: 'ACTIVE',
    releaseManifestId: manifest.releaseManifestId, releaseManifestDigest: envelope.contentDigest,
    manifestReleaseContentDigest: manifest.releaseContentDigest,
    entryTypes: (manifest.entries ?? []).map((e) => e.type),
    knowledgeEntry: (manifest.entries ?? []).find((e) => e.type === 'KNOWLEDGE') ?? null,
    toolEntry: (manifest.entries ?? []).find((e) => e.type === 'TOOL') ?? null,
    digestBound: verify.digestBound, signatureValid: verify.signatureValid,
  };
  const { writeFileSync } = await import('node:fs');
  writeFileSync(STATE_FILE, JSON.stringify(summary));
  emit('STATE_FILE', { path: STATE_FILE });
  console.log(JSON.stringify(summary));
}
main().catch((error) => {
  console.error(JSON.stringify({ step: 'fatal', ok: false, message: error?.message ?? String(error), code: error?.code ?? null }));
  process.exit(1);
});
