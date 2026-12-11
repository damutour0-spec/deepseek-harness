// P1-BA-KD：治理面受控验证 BuildArtifact contentDigest 是否绑定 knowledge 依赖（ADR-0020）。
//
// 在 deploy-governance-1 容器内执行（读取容器自身 JWT_SECRET；令牌只在内存中使用，不打印）：
//   docker cp deploy/p1-ba-kd-knowledge-digest-verify.mjs deploy-governance-1:/tmp/
//   docker exec deploy-governance-1 node /tmp/p1-ba-kd-knowledge-digest-verify.mjs
//
// 只做“构建 artifact + 只读复算”，不创建 Release / Session / Grant，不改变生产准入。
// 使用 tenant-a 既有验收夹具（P1-C1/C2）：
//   - knowledge+tool: role.qms-e2e@2.0.0   old ba.1796015493177 / 2bbf8084…
//   - tools-only:     role.qms-e2e@1.0.0   old ba.1795746714004 / 2bbf8084…
//   - knowledge-only: role.quality@1.0.0   old ba.1795787077446 / b9e22db8…
import { createHash, createHmac } from 'node:crypto';

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const ADMIN = '00002018';
if (!SECRET) {
  console.error(JSON.stringify({ ok: false, code: 'JWT_SECRET_MISSING' }));
  process.exit(2);
}

const { BUILD_CONTENT_DIGEST_SCHEMA_V2, buildArtifactContentDigestPayload } = await import('/app/dist/compiler.js');

const TARGETS = [
  {
    kind: 'knowledge+tool',
    rolePackageId: 'role.qms-e2e@2.0.0',
    oldArtifactId: 'ba.1796015493177',
    oldDigest: 'sha256:2bbf808402775b987a5c4936fa24844979f74c092f8c1aa924e3255076553a3c',
    expectV2: true,
  },
  {
    kind: 'tools-only',
    rolePackageId: 'role.qms-e2e@1.0.0',
    oldArtifactId: 'ba.1795746714004',
    oldDigest: 'sha256:2bbf808402775b987a5c4936fa24844979f74c092f8c1aa924e3255076553a3c',
    expectV2: false,
  },
  {
    kind: 'knowledge-only',
    rolePackageId: 'role.quality@1.0.0',
    oldArtifactId: 'ba.1795787077446',
    oldDigest: 'sha256:b9e22db827c2cec49f284fd8dec558157b9a2751bb24e8870e61e90f280e5904',
    expectV2: true,
  },
];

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
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 900) }; }
  return { status: res.status, data };
}
const ok = (s) => s >= 200 && s < 300;
const emit = (payload) => console.log(JSON.stringify({ ok: true, ...payload }));
function stop(step, detail) {
  console.error(JSON.stringify({ ok: false, step, ...detail }));
  process.exit(1);
}
const canonicalJson = (value) => {
  const normalize = (input) => {
    if (Array.isArray(input)) return input.map((item) => item === undefined ? null : normalize(item));
    if (input && typeof input === 'object') {
      return Object.fromEntries(Object.keys(input).sort().flatMap((key) => input[key] === undefined ? [] : [[key, normalize(input[key])]]));
    }
    return input;
  };
  return JSON.stringify(normalize(value)) ?? 'null';
};
const digestContent = (payload) => 'sha256:' + createHash('sha256').update(canonicalJson(payload)).digest('hex');

async function listRolePackages() {
  const res = await call('GET', '/api/v1/role-packages?limit=500');
  if (!ok(res.status)) stop('role-packages', { httpStatus: res.status, error: res.data });
  const items = Array.isArray(res.data?.items) ? res.data.items : (Array.isArray(res.data) ? res.data : []);
  return new Map(items.map((row) => [row.id, row]));
}

const startedAt = new Date().toISOString();
const runTag = Date.now();
const packages = await listRolePackages();
const results = [];
let failed = false;

for (const target of TARGETS) {
  const rolePackage = packages.get(target.rolePackageId);
  if (!rolePackage) {
    results.push({ ...target, ok: false, reason: 'ROLE_PACKAGE_NOT_FOUND' });
    failed = true;
    continue;
  }
  const old = await call('GET', `/api/v1/build-artifacts/${encodeURIComponent(target.oldArtifactId)}`);
  if (!ok(old.status)) {
    results.push({ ...target, ok: false, reason: 'OLD_ARTIFACT_NOT_FOUND', httpStatus: old.status, error: old.data });
    failed = true;
    continue;
  }
  const oldRecomputed = digestContent(buildArtifactContentDigestPayload(old.data));
  const build = await call('POST', '/api/v1/build-artifacts', {
    rolePackageId: target.rolePackageId,
    id: `ba.p1bakd.${runTag}.${target.kind.replace(/[^a-z]/g, '')}`,
    compilerVersion: old.data.compiler_version,
    runtimeVersion: old.data.runtime_version,
  });
  if (!ok(build.status)) {
    results.push({ ...target, ok: false, reason: 'BUILD_FAILED', httpStatus: build.status, error: build.data });
    failed = true;
    continue;
  }
  const artifact = build.data;
  const manifest = artifact.dependency_manifest ?? {};
  const knowledge = Array.isArray(manifest.knowledge) ? manifest.knowledge : [];
  const computed = digestContent(buildArtifactContentDigestPayload(artifact));
  const legacyComputed = digestContent({
    patch: manifest.patch ?? [],
    profileBundleRefs: artifact.profile_bundle_refs ?? [],
    compilerVersion: artifact.compiler_version,
    runtimeVersion: artifact.runtime_version,
  });
  const checks = {
    oldArtifactDigestStable: old.data.content_digest === target.oldDigest,
    oldArtifactRecomputeV1: oldRecomputed === old.data.content_digest,
    newDigestMatchesPayload: computed === artifact.content_digest,
    legacyDigestMatchesOld: legacyComputed === target.oldDigest,
    schemaIsV2: manifest.contentDigestSchema === BUILD_CONTENT_DIGEST_SCHEMA_V2,
    knowledgeNonEmpty: knowledge.length > 0,
    knowledgeExact: knowledge.every((item) => item.assetId && item.assetVersionId && item.version && /^sha256:[0-9a-f]{64}$/.test(item.digest)),
  };
  const expect = target.expectV2
    ? checks.schemaIsV2 && checks.knowledgeNonEmpty && checks.newDigestMatchesPayload && checks.oldArtifactDigestStable && checks.oldArtifactRecomputeV1 && checks.legacyDigestMatchesOld && artifact.content_digest !== target.oldDigest
    : !checks.schemaIsV2 && checks.knowledgeNonEmpty === false && checks.newDigestMatchesPayload && checks.oldArtifactDigestStable && checks.oldArtifactRecomputeV1 && checks.legacyDigestMatchesOld && artifact.content_digest === target.oldDigest;
  if (!expect) failed = true;
  const result = {
    ...target,
    ok: expect,
    rolePackageDigest: rolePackage.content_digest,
    oldArtifactId: target.oldArtifactId,
    oldContentDigest: old.data.content_digest,
    oldRecomputed,
    newArtifactId: artifact.id,
    newContentDigest: artifact.content_digest,
    contentDigestSchema: manifest.contentDigestSchema ?? null,
    legacyComputed,
    knowledge,
    checks,
  };
  results.push(result);
  emit({ step: target.kind, result });
}

emit({
  step: 'summary',
  startedAt,
  finishedAt: new Date().toISOString(),
  governance: GOV,
  artifactWriteOnly: true,
  releaseCreated: false,
  results: results.map(({ kind, rolePackageId, oldArtifactId, oldDigest, newArtifactId, newContentDigest, contentDigestSchema, ok: passed }) => ({
    kind, rolePackageId, oldArtifactId, oldDigest, newArtifactId, newContentDigest, contentDigestSchema, ok: passed,
  })),
});
if (failed) {
  console.error(JSON.stringify({ ok: false, code: 'P1_BA_KD_VERIFY_FAILED' }));
  process.exit(1);
}
