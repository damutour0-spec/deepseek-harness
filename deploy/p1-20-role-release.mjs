#!/usr/bin/env node
// P1-20 场景 B E2E 第 1–4 步（生产治理面 API 操作，非代码开发）。
// 在治理容器内运行：JWT_SECRET 由容器环境提供，脚本内生成 admin JWT，不落盘、不打印。
// 凭据：sub=00002018（tenant-a 成员 / admin，users.status=active）。
// 覆盖：角色 → 岗位包 → BuildArtifact → 工件评估 → 发布 → 审批 → 状态机 → ReleaseManifest → 最终状态。
// 每个步骤输出结构化 JSON；HTTP/校验失败立即停止并打印 status + 错误体。
import { createHmac } from 'node:crypto';

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const TENANT = 'tenant-a';
const ROLE_ID = 'role.qms-e2e';
const ROLE_PACKAGE_VERSION = '1.0.0';
const TOOL_VERSION_ID = 'tool.qms.search_quality_records@1.0.1';
const EXPECTED_TOOL_DIGEST = 'sha256:80039f3609413c025c44c07bf2594664b6dc808d34c635ace3a94e96227bebb4';

if (!SECRET) {
  console.error(JSON.stringify({ step: 'preflight', ok: false, error: 'JWT_SECRET is not available in this runtime' }));
  process.exit(1);
}

function adminJwt() {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: '00002018', iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body + '.' + createHmac('sha256', SECRET).update(body).digest('base64url');
}

const TOKEN = adminJwt();

async function call(method, path, body) {
  const res = await fetch(GOV + path, {
    method,
    headers: { authorization: 'Bearer ' + TOKEN, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 800) }; }
  return { status: res.status, data };
}

function emit(step, payload) {
  console.log(JSON.stringify({ step, ...payload }));
}

function stop(step, res, extra = {}) {
  console.error(JSON.stringify({ step, ok: false, httpStatus: res.status, error: res.data, ...extra }));
  process.exit(1);
}

function ok(status) { return status >= 200 && status < 300; }

// ---------- 1. 角色 ----------
async function createRole() {
  const res = await call('POST', '/api/v1/roles', { id: ROLE_ID, name: ROLE_ID, tenantId: TENANT });
  if (res.status === 409) {
    emit('1.role', { ok: true, httpStatus: 409, existing: true, code: res.data?.error?.code ?? res.data?.code ?? null, roleId: ROLE_ID });
    return;
  }
  if (!ok(res.status)) stop('1.role', res);
  emit('1.role', { ok: true, httpStatus: res.status, roleId: res.data.id, name: res.data.name, tenantId: res.data.tenant_id, existing: false });
}

// ---------- 2. 岗位包 ----------
async function findRolePackage() {
  const res = await call('GET', '/api/v1/role-packages?limit=200');
  if (!ok(res.status)) return null;
  const items = Array.isArray(res.data?.items) ? res.data.items : [];
  return items.find((p) => p.id === `${ROLE_ID}@${ROLE_PACKAGE_VERSION}`) ?? null;
}

async function createRolePackage() {
  const body = {
    versionLabel: ROLE_PACKAGE_VERSION,
    assets: { tools: [{ versionId: TOOL_VERSION_ID }] },
    policies: {},
    evaluation: {},
  };
  const res = await call('POST', `/api/v1/roles/${ROLE_ID}/packages`, body);
  if (ok(res.status)) {
    emit('2.role-package', {
      ok: true, httpStatus: res.status, rolePackageId: res.data.id,
      versionLabel: res.data.version_label, contentDigest: res.data.content_digest,
      assets: res.data.assets,
    });
    return res.data;
  }
  // 重跑幂等：岗位包主键冲突时回读已存在行（创建是 INSERT，没有 upsert）。
  const text = JSON.stringify(res.data ?? {});
  if (res.status === 409 || /duplicate key|already exists/i.test(text)) {
    const existing = await findRolePackage();
    if (existing) {
      emit('2.role-package', {
        ok: true, httpStatus: res.status, existing: true, rolePackageId: existing.id,
        versionLabel: existing.version_label, contentDigest: existing.content_digest, assets: existing.assets,
      });
      return existing;
    }
  }
  stop('2.role-package', res);
}

// ---------- 3. BuildArtifact ----------
async function createArtifact(rolePackageId) {
  const res = await call('POST', '/api/v1/build-artifacts', { rolePackageId });
  if (!ok(res.status)) stop('3.build-artifact', res);
  const dep = res.data.dependency_manifest ?? {};
  const toolDeps = Array.isArray(dep.tools) ? dep.tools : [];
  const toolDep = toolDeps[0] ?? null;
  const dependencyKeys = Object.keys(dep);
  emit('3.build-artifact', {
    ok: true, httpStatus: res.status, artifactId: res.data.id, rolePackageId: res.data.role_package_id,
    contentDigest: res.data.content_digest, runtimeType: res.data.runtime_type,
    runtimeVersion: res.data.runtime_version, compilerVersion: res.data.compiler_version,
    dependencyManifestKeys: dependencyKeys,
    dependencyManifestToolsPresent: toolDeps.length > 0,
    toolDependency: toolDep,
    toolDependencyMatchesExpected: Boolean(toolDep && toolDep.version === '1.0.1' && toolDep.digest === EXPECTED_TOOL_DIGEST),
  });
  return res.data;
}

// ---------- 4. 工件评估 ----------
async function evaluateArtifact(artifactId) {
  const res = await call('POST', '/api/v1/evaluation-runs', { artifactId, datasetVersion: 'p1-20-e2e' });
  if (!ok(res.status)) stop('4.evaluation', res);
  const checks = (res.data.checks ?? []).map((c) => ({ key: c.key, passed: c.passed }));
  emit('4.evaluation', {
    ok: res.data.status === 'passed', httpStatus: res.status, evaluationRunId: res.data.id,
    status: res.data.status, gateDecision: res.data.gateDecision, contentDigest: res.data.content_digest,
    datasetVersion: res.data.dataset_version, closureDigest: res.data.closureDigest, checks,
  });
  if (res.data.status !== 'passed') stop('4.evaluation', res, { reason: 'evaluation did not pass', checks: res.data.checks });
  return res.data;
}

// ---------- 5. 发布 ----------
async function createRelease(artifactId) {
  const res = await call('POST', '/api/v1/package-releases', { artifactId });
  if (!ok(res.status)) stop('5.release', res);
  emit('5.release', {
    ok: true, httpStatus: res.status, releaseId: res.data.id, artifactId: res.data.artifact_id,
    contentDigest: res.data.content_digest, status: res.data.status,
  });
  return res.data;
}

// ---------- 6. 审批 ----------
async function approveRelease(releaseId) {
  const res = await call('POST', `/api/v1/package-releases/${releaseId}/approve`, {});
  if (!ok(res.status)) stop('6.approve', res);
  emit('6.approve', {
    ok: true, httpStatus: res.status, releaseId: res.data.id, status: res.data.status,
    approvedBy: res.data.approved_by, approvedAt: res.data.approved_at,
    evaluationRunId: res.data.evaluation_run_id,
    signature: res.data.signature, signatureAlgorithm: res.data.signature_algorithm, signatureKeyId: res.data.signature_key_id,
  });
  return res.data;
}

// ---------- 7. 状态机 ----------
async function transition(releaseId, action) {
  const res = await call('POST', `/api/v1/package-releases/${releaseId}/${action}`, {});
  if (!ok(res.status)) stop(`7.${action}`, res);
  emit(`7.${action}`, { ok: true, httpStatus: res.status, releaseId: res.data.id, status: res.data.status, revision: res.data.revision });
  return res.data;
}

// ---------- 8. ReleaseManifest ----------
async function issueManifest(releaseId) {
  const res = await call('POST', `/api/v1/releases/${releaseId}/release-manifests`, {});
  if (!ok(res.status)) stop('8.release-manifest', res);
  const manifest = res.data.manifest ?? {};
  const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
  const toolEntries = entries.filter((e) => e.type === 'TOOL');
  const toolEntry = toolEntries[0] ?? null;
  const toolEntryOk = Boolean(toolEntry && toolEntry.version === '1.0.1' && toolEntry.digest === EXPECTED_TOOL_DIGEST);
  emit('8.release-manifest', {
    ok: true, httpStatus: res.status, manifestId: manifest.releaseManifestId, contentDigest: res.data.contentDigest,
    manifestContentDigest: manifest.contentDigest, status: res.data.status, createdAt: res.data.createdAt,
    entryTypes: entries.map((e) => e.type),
    roleEntry: entries.find((e) => e.type === 'ROLE') ?? null,
    toolEntryCount: toolEntries.length, toolEntry, toolEntryMatchesExpected: toolEntryOk,
    signatureKeyId: manifest.signature?.keyId, signatureAlgorithm: manifest.signature?.alg, signaturePurpose: manifest.signature?.purpose,
  });
  if (!toolEntryOk) stop('8.release-manifest', res, { reason: 'TOOL entry missing or does not match tool v1.0.1 expected digest', toolEntries });
  return res.data;
}

// ---------- 9. 最终状态 ----------
async function finalState(releaseId, manifestId) {
  const direct = await call('GET', `/api/v1/releases/${releaseId}`);
  const release = ok(direct.status) ? direct : await call('GET', `/api/v1/package-releases/${releaseId}`);
  const activeManifest = await call('GET', `/api/v1/releases/${releaseId}/release-manifest`);
  const verify = manifestId ? await call('POST', `/api/v1/release-manifests/${manifestId}/verify`, {}) : null;
  const payload = {
    ok: ok(release.status),
    httpStatus: release.status,
    releaseEndpointUsed: ok(direct.status) ? `/api/v1/releases/${releaseId}` : `/api/v1/package-releases/${releaseId}`,
    releaseId: release.data?.id ?? releaseId,
    status: release.data?.status ?? null,
    revision: release.data?.revision ?? null,
    artifactId: release.data?.artifact_id ?? null,
    contentDigest: release.data?.content_digest ?? null,
    approvedBy: release.data?.approved_by ?? null,
    evaluationRunId: release.data?.evaluation_run_id ?? null,
    activeManifestHttpStatus: activeManifest.status,
    activeManifestId: activeManifest.data?.manifest?.releaseManifestId ?? null,
    activeManifestDigest: activeManifest.data?.contentDigest ?? null,
  };
  if (verify) {
    payload.manifestVerifyHttpStatus = verify.status;
    payload.manifestDigestBound = verify.data?.digestBound ?? null;
    payload.manifestSignatureValid = verify.data?.signatureValid ?? null;
  }
  emit('9.final-state', payload);
  if (!ok(release.status)) stop('9.final-state', release);
}

async function main() {
  emit('preflight', { ok: true, govBase: GOV, tenant: TENANT, roleId: ROLE_ID, toolVersionId: TOOL_VERSION_ID, expectedToolDigest: EXPECTED_TOOL_DIGEST });
  await createRole();
  const rolePackage = await createRolePackage();
  const artifact = await createArtifact(rolePackage.id);
  const evaluation = await evaluateArtifact(artifact.id);
  const release = await createRelease(artifact.id);
  await approveRelease(release.id);
  for (const action of ['canary', 'online-evaluate', 'rollout', 'activate']) await transition(release.id, action);
  const manifest = await issueManifest(release.id);
  await finalState(release.id, manifest.manifest.releaseManifestId);
  console.log(JSON.stringify({
    step: 'summary',
    ok: true,
    roleId: ROLE_ID,
    rolePackageId: rolePackage.id,
    rolePackageDigest: rolePackage.content_digest,
    artifactId: artifact.id,
    artifactDigest: artifact.content_digest,
    evaluationRunId: evaluation.id,
    evaluationStatus: evaluation.status,
    releaseId: release.id,
    releaseDigest: release.content_digest,
    manifestId: manifest.manifest.releaseManifestId,
    manifestDigest: manifest.contentDigest,
    toolVersionId: TOOL_VERSION_ID,
    expectedToolDigest: EXPECTED_TOOL_DIGEST,
  }));
}

main().catch((error) => {
  console.error(JSON.stringify({ step: 'fatal', ok: false, message: error?.message ?? String(error), name: error?.name ?? null }));
  process.exit(1);
});
