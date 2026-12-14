// ACX-A-TYPE-SKILL.VERIFY：矩阵隔离库实跑。
// 回归夹具必须真正执行。旧表 Digest 的应用层写入被拒绝，库级 SQL 仍可改，反向不记成 DB 通过。
// 只走现有 HTTP 和只读/证明用 SQL。不写 release.CONSUMABLE，不改产品代码。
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
  skillMarkdown: '# 根因分析\n\n1. 读取 SPC 失控点并对照工艺窗口。\n2. 列出证据。\n3. 输出根因与处置，不把猜测写成事实。',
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
  const { registerDomainStudios } = await import('../src/domain-studios.ts');
  app = Fastify({ logger: false });
  registerSkills(app, pool);
  registerV1(app, pool);
  registerAssetProduction(app, pool);
  registerSkillStudio(app, pool);
  registerDomainStudios(app, pool);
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

test('矩阵八行实跑，回归夹具执行，旧表 Digest 的库级反向未满足', async () => {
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
  assert.equal(versionRow.asset_type_code, null);
  assert.equal(versionRow.type_schema_version, null);
  rows.typedConfig = {
    verdict: '字段核对通过；版本类型列缺口',
    seed: 'eaagp.skill/v1',
    required: seedSchema.json_schema.required,
    storedFields: seedSchema.json_schema.required,
    assetTypeCodeOnVersion: versionRow.asset_type_code,
    typeSchemaVersionOnVersion: versionRow.type_schema_version,
    gap: 'asset_version.asset_type_code 与 type_schema_version 为空。本行只核对了种子 eaagp.skill/v1 和 schema 必填字段。冻结路径不把 Skill 类型投影写进版本行，类型列不能记通过。',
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
  assert.ok(typedSkill.skillMarkdown.length >= 40);
  const draft = must('创建 1.1.0 草稿', await call('POST', `/api/v1/assets/${PROD}/drafts`, {
    id: 'draft.matrix-prod-1.1.0',
    content: {
      schema: typedSkill,
      deps: [{ versionId: LIB_V1, relationType: 'hard' }],
      acl: {},
      source: { studio: 'skill', studioValidationRequired: true, origin: 'acx-a-type-skill-verify' },
    },
  }));
  const validation = must('专项校验草稿', await call('POST', `/api/v1/studio/drafts/${draft.id}/validate`, {}));
  assert.equal(validation.status, 'passed', JSON.stringify(validation.checks));
  const fixture = must('写入回归夹具', await call('POST', `/api/v1/skill-studio/drafts/${draft.id}/regression-fixtures`, {
    name: 'matrix-root-cause',
    fixedInput: {},
    expectedOutput: { rootCause: '工艺窗口偏移' },
    forbiddenStrings: ['确定根因'],
  }));
  const regression = must('执行回归夹具', await call('POST', `/api/v1/skill-studio/drafts/${draft.id}/run-regression`, {
    fixtureId: fixture.id,
  }));
  assert.equal(regression.testRun.status, 'passed', JSON.stringify(regression.checks));
  assert.equal(regression.testRun.test_kind, 'skill-regression-fixture');
  assert.equal(regression.output.modelInvoked, false);
  assert.equal(regression.output.externalSystemCalled, false);
  const withDep = must('冻结带依赖和回归的 1.1.0', await call('POST', `/api/v1/assets/${PROD}/drafts/${draft.id}/freeze`, {
    revision: draft.revision,
    version: '1.1.0',
  }));
  assert.equal(withDep.id, PROD_V2);
  assert.equal(withDep.draft_id, draft.id);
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
  assert.equal(evaluation.status, 'passed', JSON.stringify(evaluation.checks ?? evaluation));
  const checks = Object.fromEntries((evaluation.checks ?? []).map((check) => [check.key, check.passed]));
  const regressionCheck = (evaluation.checks ?? []).find((check) => check.key === 'studioFixedRegression');
  assert.equal(checks.contentDigest, true);
  assert.equal(checks.plaintextSecretScan, true);
  assert.equal(checks.dependencyClosure, true);
  assert.equal(regressionCheck?.passed, true);
  assert.equal(regressionCheck?.evidence, regression.testRun.id);
  assert.notEqual(regressionCheck?.evidence, 'not-required');
  const verified = must('校验技能包', await call('POST', `/api/v1/skill-studio/versions/${encodeURIComponent(PROD_V1)}/verify-bundle`));
  assert.equal(verified.passed, true);
  assert.equal(verified.expected, bundle.files_digest);
  rows.verify = {
    verdict: 'PASS',
    evaluationId: evaluation.id,
    evaluationStatus: evaluation.status,
    checks,
    bundleVerify: { versionId: PROD_V1, passed: verified.passed },
    seededEvaluators: evaluators,
    regressionExecuted: true,
    regression: {
      fixtureId: fixture.id,
      fixtureName: fixture.name,
      testRunId: regression.testRun.id,
      testKind: regression.testRun.test_kind,
      testStatus: regression.testRun.status,
      modelInvoked: regression.output.modelInvoked,
      evaluationEvidence: regressionCheck.evidence,
    },
    note: 'skill.regression 种子只说明评估器已登记。本行通过是因为 regression-fixtures 与 run-regression 写了 studio_test_runs，评估的 studioFixedRegression 引用了这次通过的夹具运行，不是 not-required。',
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
  const privileges = (await admin.query(
    `SELECT has_table_privilege('eaagp_app', 'public.skill', 'UPDATE') AS skill_update,
            has_column_privilege('eaagp_app', 'public.skill', 'content_digest', 'UPDATE') AS skill_digest_update,
            has_column_privilege('eaagp_app', 'public.asset_version', 'content_digest', 'UPDATE') AS version_digest_update`,
  )).rows[0];
  const grants = (await admin.query(
    `SELECT privilege_type FROM information_schema.role_table_grants
      WHERE grantee='eaagp_app' AND table_schema='public' AND table_name='skill'
      ORDER BY privilege_type`,
  )).rows.map((row) => row.privilege_type);
  const forgedDb = `sha256:${'ef'.repeat(32)}`;
  await admin.query('BEGIN');
  await admin.query('SET LOCAL ROLE eaagp_app');
  const rewritten = await admin.query(
    `UPDATE skill SET content_digest=$1 WHERE name='matrix-legacy' RETURNING content_digest`,
    [forgedDb],
  );
  await admin.query('COMMIT');
  assert.equal(rewritten.rowCount, 1);
  assert.equal(rewritten.rows[0].content_digest, forgedDb);
  const afterSql = (await admin.query(`SELECT content_digest FROM skill WHERE name='matrix-legacy'`)).rows[0];
  assert.equal(afterSql.content_digest, forgedDb);
  assert.notEqual(afterSql.content_digest, originalDigest);
  await admin.query('BEGIN');
  await admin.query('SET LOCAL ROLE eaagp_app');
  let versionUpdate = { ok: true, code: null };
  try {
    await admin.query(`UPDATE asset_version SET content_digest=$1 WHERE id=$2`, [forgedDb, 'skill.matrix-legacy@1.1.0']);
  } catch (error) {
    versionUpdate = { ok: false, code: error.code ?? null };
  }
  await admin.query('ROLLBACK');
  assert.equal(versionUpdate.ok, false);
  assert.equal(versionUpdate.code, '42501');
  rows.reverse = {
    verdict: '应用层已禁止写入；DB 层直接 SQL 仍可改。反向在 DB 级未满足。',
    application: {
      oldTableDigestBeforeSql: originalDigest,
      contentAfterChange: nextMarkdown,
      authoritativeDigest: nextDigest,
      silentRewriteStatus: 409,
      forgedColumnIgnored: true,
    },
    database: {
      skillUpdateTriggers: triggers,
      eaagpAppSkillGrants: grants,
      eaagpAppCanUpdateSkill: privileges.skill_update,
      eaagpAppCanUpdateSkillContentDigest: privileges.skill_digest_update,
      eaagpAppCanUpdateAssetVersionContentDigest: privileges.version_digest_update,
      directSql: {
        role: 'eaagp_app',
        statement: 'UPDATE skill SET content_digest=$1 WHERE name=\'matrix-legacy\'',
        rowCount: rewritten.rowCount,
        contentDigestAfter: afterSql.content_digest,
      },
      assetVersionUpdateAsEaagpApp: versionUpdate,
      residual: 'v72 只对 eaagp_app 撤销 asset_version 的 UPDATE/DELETE。skill 表没有触发器，eaagp_app 仍可 UPDATE skill.content_digest。表所有者 mfg 同样不受 GRANT 限制。',
    },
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
  for (const key of ['create', 'freeze', 'digest', 'dependency', 'verify', 'buildArtifact', 'release']) {
    assert.equal(rows[key].verdict, 'PASS', key);
  }
  assert.match(rows.typedConfig.verdict, /版本类型列缺口/);
  assert.equal(rows.typedConfig.assetTypeCodeOnVersion, null);
  assert.match(rows.reverse.verdict, /DB 级未满足/);
  assert.equal(rows.reverse.database.directSql.rowCount, 1);
}, { timeout: 180_000 });
