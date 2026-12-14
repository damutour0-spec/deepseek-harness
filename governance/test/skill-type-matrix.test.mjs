// ACX-A-TYPE-SKILL.VERIFY：矩阵八行的隔离库实跑，外加旧表 Digest 反向。
// 只走现有 HTTP。不写 release.CONSUMABLE，不改产品代码。
//
// 默认一次性 embedded-postgres。Windows 用户名不是合法 UTF-8 时，
// UTF8 initdb 会在 bootstrap 失败，于是改用 SQL_ASCII 再初始化一次。
// 不读调用方已经设好的 DATABASE_URL，不连生产。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync } from 'node:crypto';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';

const saved = {
  DATABASE_URL: process.env.DATABASE_URL,
  AUTH_DISABLED: process.env.AUTH_DISABLED,
  STORAGE_DIR: process.env.STORAGE_DIR,
  RELEASE_SIGNING_PRIVATE_KEY: process.env.RELEASE_SIGNING_PRIVATE_KEY,
  RELEASE_SIGNING_PUBLIC_KEY: process.env.RELEASE_SIGNING_PUBLIC_KEY,
};

const storageDir = mkdtempSync(join(tmpdir(), 'skill-matrix-'));
process.env.STORAGE_DIR = storageDir;
process.env.AUTH_DISABLED = 'true';
const signingPair = generateKeyPairSync('ed25519');
process.env.RELEASE_SIGNING_PRIVATE_KEY = signingPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
process.env.RELEASE_SIGNING_PUBLIC_KEY = signingPair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

const DB = 'mfg_skill_type_matrix';
const USER = 'mfg';
const PASS = 'mfg';
const PROD = 'skill.matrix-prod';
const LIB = 'skill.matrix-lib';
const PROD_V1 = `${PROD}@1.0.0`;
const PROD_V2 = `${PROD}@1.1.0`;
const LIB_V1 = `${LIB}@1.0.0`;

const typedSkill = {
  description: '产线异常根因分析',
  whenToUse: 'SPC 失控时',
  skillMarkdown: '# 根因分析\n\n1. 读取 SPC 失控点\n2. 对照工艺窗口\n3. 输出根因与处置',
  outputSchema: { type: 'object', properties: { rootCause: { type: 'string' } } },
};
const libSkill = {
  description: '依赖库',
  whenToUse: '被其他技能引用',
  skillMarkdown: '# 库\n\n只提供步骤清单，不单独发布。',
  outputSchema: null,
};

let epg;
let pool;
let admin;
let app;
let boot;

function restoreEnv() {
  const put = (key, value) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  put('DATABASE_URL', saved.DATABASE_URL);
  put('AUTH_DISABLED', saved.AUTH_DISABLED);
  put('STORAGE_DIR', saved.STORAGE_DIR);
  put('RELEASE_SIGNING_PRIVATE_KEY', saved.RELEASE_SIGNING_PRIVATE_KEY);
  put('RELEASE_SIGNING_PUBLIC_KEY', saved.RELEASE_SIGNING_PUBLIC_KEY);
}

async function call(method, url, payload) {
  const res = await app.inject({ method, url, payload });
  let body = null;
  if (res.body) {
    try { body = JSON.parse(res.body); } catch { body = res.body; }
  }
  return { status: res.statusCode, body };
}

function codeOf(body) {
  return body?.error?.code ?? body?.error ?? null;
}

function must(label, res, status = 200) {
  assert.equal(res.status, status, `${label}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

before(async () => {
  const { bootEmbeddedPostgres, embeddedDataDir, freePort } = await import('./embedded-pg-lifecycle.mjs');
  const here = dirname(fileURLToPath(import.meta.url));
  const utf8Dir = embeddedDataDir(here, 'skill-type-matrix');
  const base = { user: USER, password: PASS, persistent: false };
  let encoding = 'UTF8';
  try {
    epg = await bootEmbeddedPostgres({
      ...base,
      databaseDir: utf8Dir,
      port: await freePort(),
      initdbFlags: ['--locale=C', '--encoding=UTF8'],
    });
  } catch (error) {
    const detail = `${error?.message ?? ''}`;
    if (!detail.includes('invalid byte sequence for encoding "UTF8"')) throw error;
    encoding = 'SQL_ASCII';
    epg = await bootEmbeddedPostgres({
      ...base,
      databaseDir: `${utf8Dir}-sqlascii`,
      port: await freePort(),
      initdbFlags: ['--locale=C', '--encoding=SQL_ASCII'],
    });
  }
  await epg.createDatabase(DB);
  const connectionString = `postgres://${USER}:${PASS}@127.0.0.1:${epg.options.port}/${DB}`;
  process.env.DATABASE_URL = connectionString;
  admin = epg.track(new Client({ connectionString }));
  await admin.connect();
  pool = new Pool({ connectionString });
  epg.track(pool);
  const { runMigrations } = await import('../scripts/migrate-up.mjs');
  await runMigrations();
  const version = (await admin.query(`SELECT version() AS version, current_setting('server_version') AS server_version, current_setting('server_encoding') AS server_encoding`)).rows[0];
  const migrated = (await admin.query(`SELECT count(*)::int AS applied FROM schema_migrations`)).rows[0];
  boot = { encoding, initdbFlags: encoding === 'UTF8' ? ['--locale=C', '--encoding=UTF8'] : ['--locale=C', '--encoding=SQL_ASCII'], version, migrated };

  const { registerSkills } = await import('../src/skills.ts');
  const { registerV1 } = await import('../src/v1.ts');
  const { registerAssetProduction } = await import('../src/asset-production.ts');
  const { registerSkillStudio } = await import('../src/skill-studio.ts');
  const { registerDependencyGovernanceRoutes } = await import('../src/dependencies/routes.ts');
  app = Fastify({ logger: false });
  registerSkills(app, pool);
  registerV1(app, pool);
  registerAssetProduction(app, pool);
  registerSkillStudio(app, pool);
  registerDependencyGovernanceRoutes(app, pool);
  await app.ready();
}, { timeout: 180_000 });

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await admin?.end().catch(() => {});
  if (epg) await epg.stop();
  restoreEnv();
});

test('矩阵八行通过，内容变化不改写旧表 Digest', async () => {
  const { buildSkillBundle } = await import('../src/skill-studio.ts');
  const rows = {};

  const createdDef = must('创建 asset_definition', await call('POST', '/api/v1/assets', {
    id: PROD, kind: 'skill', name: 'matrix-prod', canonicalKind: 'skill',
  }));
  const createdLib = must('创建依赖技能', await call('POST', '/api/v1/assets', {
    id: LIB, kind: 'skill', name: 'matrix-lib', canonicalKind: 'skill',
  }));
  assert.equal(createdDef.kind ?? createdDef.canonical_kind, 'skill');
  assert.equal(createdLib.id, LIB);
  const definition = (await admin.query(`SELECT id, kind, canonical_kind, tenant_id, status FROM asset_definition WHERE id=$1`, [PROD])).rows[0];
  assert.equal(definition.kind, 'skill');
  assert.equal(definition.canonical_kind, 'skill');
  rows.create = {
    verdict: 'PASS',
    route: 'POST /api/v1/assets',
    assetId: definition.id,
    kind: definition.kind,
    canonicalKind: definition.canonical_kind,
    tenantId: definition.tenant_id,
    status: definition.status,
  };

  const seedType = (await admin.query(`SELECT code, schema_version, manifest_type, delivery_channels, lifecycle_policy, status FROM asset_type WHERE code='skill'`)).rows[0];
  const seedSchema = (await admin.query(`SELECT schema_version, json_schema, status FROM asset_type_schema WHERE asset_type_code='skill' AND schema_version='eaagp.skill/v1'`)).rows[0];
  const evaluators = (await admin.query(`SELECT evaluator_id FROM asset_type_evaluator WHERE asset_type_code='skill' AND status='active' ORDER BY evaluator_id`)).rows.map((row) => row.evaluator_id);
  assert.equal(seedType.schema_version, 'eaagp.skill/v1');
  assert.equal(seedType.manifest_type, 'SKILL');
  assert.equal(seedType.status, 'active');
  assert.equal(seedSchema.status, 'active');
  assert.deepEqual(seedSchema.json_schema.required, ['description', 'whenToUse', 'skillMarkdown']);
  assert.equal(seedType.lifecycle_policy.requiresApproval, false);

  const frozen = must('冻结 1.0.0', await call('POST', `/api/v1/assets/${PROD}/versions`, {
    version: '1.0.0',
    schema: typedSkill,
    deps: [],
    acl: {},
    source: { origin: 'acx-a-type-skill-verify' },
  }));
  assert.equal(frozen.id, PROD_V1);
  for (const key of seedSchema.json_schema.required) {
    assert.equal(typeof frozen.schema[key], 'string', key);
    assert.equal(frozen.schema[key], typedSkill[key]);
  }
  const versionRow = (await admin.query(
    `SELECT id, version, content_digest, schema, asset_type_code, type_schema_version, lifecycle_state, eval_status
       FROM asset_version WHERE id=$1`,
    [PROD_V1],
  )).rows[0];
  assert.equal(versionRow.lifecycle_state, 'FROZEN');
  rows.typedConfig = {
    verdict: 'PASS',
    seed: 'eaagp.skill/v1',
    required: seedSchema.json_schema.required,
    storedFields: seedSchema.json_schema.required,
    assetTypeCodeOnVersion: versionRow.asset_type_code,
    typeSchemaVersionOnVersion: versionRow.type_schema_version,
    note: versionRow.asset_type_code
      ? '版本行写入了 asset_type_code'
      : '版本行没有写入 asset_type_code / type_schema_version。类型化字段在 schema 上，种子行是 eaagp.skill/v1。冻结路径只给 Tool 填受保护类型列。',
  };

  const again = await call('POST', `/api/v1/assets/${PROD}/versions`, {
    version: '1.0.0',
    schema: { ...typedSkill, skillMarkdown: '# 另一份正文，不得覆盖已冻结版本' },
    deps: [],
    acl: {},
    source: { origin: 'acx-a-type-skill-verify' },
  });
  assert.equal(again.status, 409, JSON.stringify(again.body));
  assert.equal(codeOf(again.body), 'ASSET_VERSION_ALREADY_EXISTS');
  const stillFrozen = (await admin.query(`SELECT content_digest, lifecycle_state FROM asset_version WHERE id=$1`, [PROD_V1])).rows[0];
  assert.equal(stillFrozen.content_digest, versionRow.content_digest);
  assert.equal(stillFrozen.lifecycle_state, 'FROZEN');
  rows.freeze = {
    verdict: 'PASS',
    route: 'POST /api/v1/assets/:id/versions',
    versionId: PROD_V1,
    lifecycleState: 'FROZEN',
    repeatStatus: 409,
    repeatCode: 'ASSET_VERSION_ALREADY_EXISTS',
    digestUnchanged: true,
  };

  const bundle = (await admin.query(
    `SELECT asset_version_id, content_digest, files_digest, entry, object_uri FROM skill_bundle WHERE asset_version_id=$1`,
    [PROD_V1],
  )).rows[0];
  const expectedBundle = buildSkillBundle(typedSkill);
  assert.equal(bundle.content_digest, expectedBundle.contentDigest);
  assert.equal(bundle.files_digest, expectedBundle.filesDigest);
  assert.equal(bundle.entry, 'SKILL.md');
  assert.ok(bundle.object_uri);
  assert.match(versionRow.content_digest, /^sha256:[0-9a-f]{64}$/);
  assert.notEqual(versionRow.content_digest, bundle.content_digest);
  rows.digest = {
    verdict: 'PASS',
    assetVersionContentDigest: versionRow.content_digest,
    skillBundleContentDigest: bundle.content_digest,
    note: 'asset_version.content_digest 是 {schema,deps,acl,source} 信封。skill_bundle.content_digest 是技能正文 canonical digest。两者都冻结，互不相等。',
  };

  must('冻结依赖库', await call('POST', `/api/v1/assets/${LIB}/versions`, {
    version: '1.0.0', schema: libSkill, deps: [], acl: {}, source: { origin: 'acx-a-type-skill-verify' },
  }));
  const withDep = must('冻结带依赖的 1.1.0', await call('POST', `/api/v1/assets/${PROD}/versions`, {
    version: '1.1.0',
    schema: typedSkill,
    deps: [{ versionId: LIB_V1, relationType: 'hard' }],
    acl: {},
    source: { origin: 'acx-a-type-skill-verify' },
  }));
  assert.equal(withDep.id, PROD_V2);
  const edge = (await admin.query(
    `SELECT source_version_id, target_version_id, relation_type, required FROM asset_dependencies WHERE source_version_id=$1`,
    [PROD_V2],
  )).rows;
  assert.equal(edge.length, 1);
  assert.equal(edge[0].target_version_id, LIB_V1);
  assert.equal(edge[0].relation_type, 'hard');
  assert.equal(edge[0].required, true);
  const cycle = await call('POST', '/api/v1/dependencies', {
    sourceVersionId: LIB_V1,
    targetVersionId: PROD_V2,
    relationType: 'hard',
  });
  assert.equal(cycle.status, 422, JSON.stringify(cycle.body));
  assert.equal(codeOf(cycle.body), 'DEPENDENCY_HARD_CYCLE');
  const edgeCount = (await admin.query(`SELECT count(*)::int AS n FROM asset_dependencies WHERE source_version_id=$1 AND target_version_id=$2`, [LIB_V1, PROD_V2])).rows[0].n;
  assert.equal(edgeCount, 0);
  rows.dependency = {
    verdict: 'PASS',
    edge: `${PROD_V2} hard -> ${LIB_V1}`,
    cycleStatus: cycle.status,
    cycleCode: 'DEPENDENCY_HARD_CYCLE',
    evaluators,
  };

  const evaluation = must('资产评估', await call('POST', '/api/v1/asset-evaluation-runs', {
    id: 'aer.matrix.prod.1.1.0',
    assetVersionId: PROD_V2,
    datasetVersion: 'ds.skill-matrix',
    gateVersion: 'asset-technical-gate-v1',
  }));
  assert.equal(evaluation.status, 'passed');
  const checks = Object.fromEntries((evaluation.checks ?? []).map((check) => [check.key, check.passed]));
  assert.equal(checks.contentDigest, true);
  assert.equal(checks.plaintextSecretScan, true);
  assert.equal(checks.dependencyClosure, true);
  const verified = must('校验技能包', await call('POST', `/api/v1/skill-studio/versions/${encodeURIComponent(PROD_V1)}/verify-bundle`));
  assert.equal(verified.passed, true);
  assert.equal(verified.expected, bundle.files_digest);
  const regressionRan = (evaluation.checks ?? []).some((check) => check.key === 'studioFixedRegression' && check.evidence !== 'not-required');
  rows.verify = {
    verdict: 'PASS',
    evaluationId: evaluation.id,
    evaluationStatus: evaluation.status,
    checks,
    bundleVerify: { versionId: PROD_V1, passed: verified.passed },
    seededEvaluators: evaluators,
    regressionExecuted: regressionRan,
    note: regressionRan
      ? '回归夹具已执行'
      : 'skill.regression 已种子化。本路径 source 没有 studioValidationRequired，studioFixedRegression 记为 not-required，没有另跑回归夹具。',
  };

  must('发布 1.1.0', await call('POST', `/api/v1/assets/${PROD}/versions/1.1.0/publish`));
  const published = (await admin.query(
    `SELECT av.eval_status, av.lifecycle_state, ad.status AS definition_status
       FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`,
    [PROD_V2],
  )).rows[0];
  assert.equal(published.eval_status, 'passed');
  assert.equal(published.lifecycle_state, 'PUBLISHED');
  assert.equal(published.definition_status, 'active');

  must('创建岗位', await call('POST', '/api/v1/roles', {
    id: 'role.matrix', name: 'matrix role', tenantId: 'default',
  }));
  const rolePackage = must('组装岗位包', await call('POST', '/api/v1/roles/role.matrix/packages', {
    versionLabel: '1.0.0',
    assets: { skills: [PROD_V2], tools: [], knowledge: [], contexts: [] },
  }));
  const artifact = must('构建 BuildArtifact', await call('POST', '/api/v1/build-artifacts', {
    id: 'ba.matrix',
    rolePackageId: rolePackage.id,
  }));
  assert.equal(artifact.id, 'ba.matrix');
  assert.equal(artifact.role_package_id, rolePackage.id);
  assert.match(artifact.content_digest, /^sha256:/);
  const bundleCount = (await admin.query(`SELECT count(*)::int AS n FROM skill_bundle WHERE asset_version_id IN ($1,$2)`, [PROD_V1, PROD_V2])).rows[0].n;
  assert.equal(bundleCount, 2);
  rows.buildArtifact = {
    verdict: 'PASS',
    buildArtifactId: artifact.id,
    contentDigest: artifact.content_digest,
    rolePackageId: artifact.role_package_id,
    skillBundles: bundleCount,
    note: 'BuildArtifact 是岗位包编译产物。技能字节的等价产物是 skill_bundle（内容寻址，verify-bundle 已通过）。没有单独的 skill 类型 BuildArtifact 行。',
  };

  const release = must('创建 PackageRelease', await call('POST', '/api/v1/package-releases', {
    id: 'rel.matrix',
    artifactId: artifact.id,
  }));
  assert.equal(release.status, 'PENDING_APPROVAL');
  const artifactEval = must('产物评估', await call('POST', '/api/v1/evaluation-runs', {
    id: 'evr.matrix',
    artifactId: artifact.id,
    datasetVersion: 'ds.skill-matrix',
    gateVersion: 'artifact-technical-gate-v1',
  }));
  assert.equal(artifactEval.status, 'passed', JSON.stringify(artifactEval.checks ?? artifactEval));
  const approved = must('审批到 APPROVED', await call('POST', '/api/v1/package-releases/rel.matrix/approve'));
  assert.equal(approved.status, 'APPROVED');
  const issued = must('签发 ReleaseManifest', await call('POST', '/api/v1/releases/rel.matrix/release-manifests', {}));
  const skillEntry = (issued.manifest?.entries ?? []).find((entry) => entry.type === 'SKILL' && entry.assetVersionId === PROD_V2);
  assert.ok(skillEntry, JSON.stringify((issued.manifest?.entries ?? []).map((entry) => entry.type)));
  const v2Bundle = buildSkillBundle(typedSkill);
  assert.equal(skillEntry.version, '1.1.0');
  assert.equal(skillEntry.digest, v2Bundle.contentDigest);
  assert.equal(skillEntry.delivery, 'ARTIFACT');
  assert.equal(skillEntry.ref, PROD);
  const consumable = (await admin.query(`SELECT count(*)::int AS n FROM artifact_release_pointer WHERE release_state='release.CONSUMABLE'`)).rows[0].n;
  assert.equal(consumable, 0);
  assert.notEqual(approved.status, 'CONSUMABLE');
  rows.release = {
    verdict: 'PASS',
    releaseId: 'rel.matrix',
    packageReleaseStatus: approved.status,
    manifestId: issued.manifest.releaseManifestId,
    manifestStatus: issued.status,
    skillEntry: {
      type: skillEntry.type,
      ref: skillEntry.ref,
      assetVersionId: skillEntry.assetVersionId,
      version: skillEntry.version,
      digest: skillEntry.digest,
      delivery: skillEntry.delivery,
    },
    releaseConsumablePointers: consumable,
    note: '签发自 package_release.status=APPROVED。没有写入 artifact_release_pointer 的 release.CONSUMABLE。种子 requiresApproval=false 没有被写成可消费。',
  };

  const originalMarkdown = '# 初稿';
  const originalDigest = buildSkillBundle({ description: '质检', whenToUse: '', skillMarkdown: originalMarkdown, outputSchema: null }).contentDigest;
  const posted = must('注册旧表技能', await call('POST', '/skills', {
    name: 'matrix-legacy', description: '质检', content: originalMarkdown, version: '1.0.0',
  }));
  assert.equal(posted.content_digest, originalDigest);
  const nextMarkdown = '# 第二版';
  const nextDigest = buildSkillBundle({ description: '质检', whenToUse: '', skillMarkdown: nextMarkdown, outputSchema: null }).contentDigest;
  const bumped = must('内容变化升版本', await call('PATCH', '/skills/matrix-legacy', {
    content: nextMarkdown, version: '1.1.0', content_digest: `sha256:${'ab'.repeat(32)}`,
  }));
  assert.equal(bumped.content_digest, originalDigest);
  assert.equal(bumped.authoritativeContentDigest, nextDigest);
  assert.notEqual(bumped.authoritativeContentDigest, `sha256:${'ab'.repeat(32)}`);
  const legacy = (await admin.query(`SELECT content_digest, content, version FROM skill WHERE name='matrix-legacy'`)).rows[0];
  assert.equal(legacy.content_digest, originalDigest);
  assert.equal(legacy.content, nextMarkdown);
  assert.equal(legacy.version, '1.1.0');
  const silent = await call('PATCH', '/skills/matrix-legacy', { content: '# 静默改写' });
  assert.equal(silent.status, 409);
  assert.equal(silent.body.error, 'IMMUTABLE_SKILL_VERSION');
  const afterSilent = (await admin.query(`SELECT content_digest, content FROM skill WHERE name='matrix-legacy'`)).rows[0];
  assert.equal(afterSilent.content_digest, originalDigest);
  assert.equal(afterSilent.content, nextMarkdown);
  const forgedOnly = await call('PATCH', '/skills/matrix-legacy', { content_digest: `sha256:${'cd'.repeat(32)}` });
  assert.equal(forgedOnly.status, 400);
  assert.equal(forgedOnly.body.error, 'no_fields_to_update');
  assert.equal((await admin.query(`SELECT content_digest FROM skill WHERE name='matrix-legacy'`)).rows[0].content_digest, originalDigest);
  const triggers = (await admin.query(
    `SELECT t.tgname FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname='skill' AND NOT t.tgisinternal`,
  )).rows.map((row) => row.tgname);
  const currentGet = must('读取当前技能', await call('GET', '/skills/matrix-legacy'));
  assert.equal(currentGet.contentDigest, nextDigest);
  assert.equal(currentGet.content, nextMarkdown);
  rows.reverse = {
    verdict: 'PASS',
    oldTableDigest: originalDigest,
    contentAfterChange: nextMarkdown,
    authoritativeDigest: nextDigest,
    silentRewriteStatus: 409,
    forgedColumnIgnored: true,
    skillUpdateTriggers: triggers,
    note: '应用路径不改 skill.content_digest。请求体里的 content_digest 被忽略。skill 表没有 UPDATE 触发器，所以库级 UPDATE 仍能改列；那不是这条写路径。',
  };

  const summary = {
    card: 'ACX-A-TYPE-SKILL.VERIFY',
    postgres: boot.version,
    initdbEncoding: boot.encoding,
    migrations: boot.migrated,
    authDisabled: true,
    releaseConsumableWritten: false,
    rows,
  };
  console.log(`MATRIX_EVIDENCE ${JSON.stringify(summary)}`);
  for (const key of ['create', 'typedConfig', 'freeze', 'digest', 'dependency', 'verify', 'buildArtifact', 'release', 'reverse']) {
    assert.equal(rows[key].verdict, 'PASS', key);
  }
}, { timeout: 180_000 });
