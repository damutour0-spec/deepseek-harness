// item 127：SKILL 评估只采用当前冻结修订上的 skill-regression-fixture passed。
// studio_test_runs 没有 content_digest 列，夹具不能按冻结摘要绑定。
// 已披露限制：同一 draft_revision 上若绕过修订号改草稿正文，旧 passed 仍可能被当成当前证据。
//
// 优先使用 SKILL_EVAL_FIXTURE_DATABASE_URL 指向的隔离库（本地验证用 PostgreSQL 16）。
// 未设置时启动一次性 embedded-postgres。不读调用方已有的 DATABASE_URL，不连生产。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';

const saved = {
  DATABASE_URL: process.env.DATABASE_URL,
  AUTH_DISABLED: process.env.AUTH_DISABLED,
  STORAGE_DIR: process.env.STORAGE_DIR,
};

process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'skill-eval-fixture-'));
process.env.AUTH_DISABLED = 'true';

const DB = 'mfg_skill_eval_fixture';
const USER = 'mfg';
const PASS = 'mfg';
const DEP = 'schema.fixture-bind.dep';
const DEP_V = `${DEP}@1.0.0`;
const markdownA = '# 根因分析\n\n1. 读取 SPC 失控点并对照工艺窗口。\n2. 列出证据。\n3. 输出根因与处置，不把猜测写成事实。';
const markdownB = '# 根因分析\n\n1. 读取修订后的 SPC 失控点并对照工艺窗口。\n2. 列出证据。\n3. 输出根因与处置，不把猜测写成事实。';

let epg;
let pool;
let admin;
let app;
let boot;
let fixtureKind;

function restoreEnv() {
  const put = (key, value) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  put('DATABASE_URL', saved.DATABASE_URL);
  put('AUTH_DISABLED', saved.AUTH_DISABLED);
  put('STORAGE_DIR', saved.STORAGE_DIR);
}

async function call(method, url, payload) {
  const res = await app.inject({ method, url, payload });
  let body = null;
  if (res.body) {
    try { body = JSON.parse(res.body); } catch { body = res.body; }
  }
  return { status: res.statusCode, body };
}

function must(label, res, status = 200) {
  assert.equal(res.status, status, `${label}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

function skillContent(markdown) {
  return {
    schema: {
      description: '夹具绑定验证技能',
      whenToUse: '核对回归夹具是否属于当前冻结修订',
      skillMarkdown: markdown,
      outputSchema: { type: 'object', properties: { rootCause: { type: 'string' } } },
    },
    deps: [{ versionId: DEP_V, relationType: 'uses' }],
    acl: {},
    source: { studio: 'skill', studioValidationRequired: true, origin: 'item-127' },
  };
}

function fixtureCheck(evaluation) {
  return (evaluation.checks ?? []).find((check) => check.key === 'studioFixedRegression');
}

async function createDraft(assetId, markdown) {
  must(`创建 ${assetId}`, await call('POST', '/api/v1/assets', {
    id: assetId, kind: 'skill', name: assetId, canonicalKind: 'skill',
  }));
  return must(`草稿 ${assetId}`, await call('POST', `/api/v1/assets/${assetId}/drafts`, {
    content: skillContent(markdown),
  }));
}

async function validate(draftId) {
  const validation = must(`校验 ${draftId}`, await call('POST', `/api/v1/studio/drafts/${draftId}/validate`, {}));
  assert.equal(validation.status, 'passed', JSON.stringify(validation.checks));
  return validation;
}

async function bump(assetId, draft, markdown) {
  const next = must(`修订 ${assetId}`, await call('PUT', `/api/v1/assets/${assetId}/drafts/${draft.id}`, {
    revision: draft.revision,
    content: skillContent(markdown),
  }));
  assert.equal(Number(next.revision), Number(draft.revision) + 1);
  return next;
}

async function runRegression(draftId) {
  const fixture = must(`夹具 ${draftId}`, await call('POST', `/api/v1/skill-studio/drafts/${draftId}/regression-fixtures`, {
    name: 'root-cause',
    expectedOutput: { rootCause: '工艺窗口偏移' },
    forbiddenStrings: ['确定根因'],
  }));
  const regression = must(`回归 ${draftId}`, await call('POST', `/api/v1/skill-studio/drafts/${draftId}/run-regression`, {
    fixtureId: fixture.id,
  }));
  assert.equal(regression.testRun.status, 'passed', JSON.stringify(regression.checks));
  assert.equal(regression.testRun.test_kind, fixtureKind);
  assert.equal(Number(regression.testRun.draft_revision) > 0, true);
  return regression.testRun;
}

async function runOtherKind(draftId) {
  const testRun = must(`其他种类 ${draftId}`, await call('POST', `/api/v1/studio/drafts/${draftId}/tests`, {
    datasetVersion: 'other-kind-v1',
    input: { fixtureOutput: { rootCause: '工艺窗口偏移' }, forbiddenStrings: ['确定根因'] },
  }));
  assert.equal(testRun.status, 'passed', JSON.stringify(testRun.checks));
  assert.equal(testRun.test_kind, 'skill-deterministic-fixture');
  assert.notEqual(testRun.test_kind, fixtureKind);
  return testRun;
}

async function freeze(assetId, draft, version) {
  const frozen = must(`冻结 ${assetId}`, await call('POST', `/api/v1/assets/${assetId}/drafts/${draft.id}/freeze`, {
    revision: draft.revision,
    version,
  }));
  assert.equal(Number(frozen.draft_revision), Number(draft.revision));
  assert.equal(frozen.draft_id, draft.id);
  return frozen;
}

async function evaluate(versionId, id) {
  return must(`评估 ${id}`, await call('POST', '/api/v1/asset-evaluation-runs', {
    id,
    assetVersionId: versionId,
    datasetVersion: 'ds.item-127',
  }));
}

before(async () => {
  const externalUrl = process.env.SKILL_EVAL_FIXTURE_DATABASE_URL;
  let connectionString = externalUrl;
  let engine = 'external';
  if (!externalUrl) {
    const { bootEmbeddedPostgres, embeddedDataDir, freePort } = await import('./embedded-pg-lifecycle.mjs');
    const here = dirname(fileURLToPath(import.meta.url));
    const utf8Dir = embeddedDataDir(here, 'skill-eval-fixture');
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
    connectionString = `postgres://${USER}:${PASS}@127.0.0.1:${epg.options.port}/${DB}`;
    engine = `embedded-postgres/${encoding}`;
  }
  process.env.DATABASE_URL = connectionString;
  admin = new Client({ connectionString });
  if (epg) epg.track(admin);
  await admin.connect();
  pool = new Pool({ connectionString });
  if (epg) epg.track(pool);
  const { runMigrations } = await import('../scripts/migrate-up.mjs');
  await runMigrations();
  const version = (await admin.query(`SELECT version() AS version, current_setting('server_version') AS server_version`)).rows[0];
  const columns = (await admin.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'studio_test_runs'`,
  )).rows.map((row) => row.column_name);
  boot = { engine, version, studioTestRunColumns: columns };
  assert.equal(columns.includes('content_digest'), false, 'studio_test_runs 仍无 content_digest，夹具不能按摘要绑定');
  assert.ok(columns.includes('draft_revision'));
  assert.ok(columns.includes('test_kind'));

  const { SKILL_REGRESSION_FIXTURE_KIND } = await import('../src/skill-studio.ts');
  fixtureKind = SKILL_REGRESSION_FIXTURE_KIND;
  const { registerV1 } = await import('../src/v1.ts');
  const { registerAssetProduction } = await import('../src/asset-production.ts');
  const { registerSkillStudio } = await import('../src/skill-studio.ts');
  const { registerDomainStudios } = await import('../src/domain-studios.ts');
  app = Fastify({ logger: false });
  registerV1(app, pool);
  registerAssetProduction(app, pool);
  registerSkillStudio(app, pool);
  registerDomainStudios(app, pool);
  await app.ready();

  must('创建依赖 Schema', await call('POST', '/api/v1/assets', {
    id: DEP, kind: 'schema', name: 'fixture dep', canonicalKind: 'schema',
  }));
  must('冻结依赖 Schema', await call('POST', `/api/v1/assets/${DEP}/versions`, {
    version: '1.0.0',
    schema: { type: 'object', properties: { id: { type: 'string' } } },
    deps: [],
    acl: {},
    source: { origin: 'item-127' },
  }));
}, { timeout: 180_000 });

after(async () => {
  await app?.close().catch(() => {});
  await pool?.end().catch(() => {});
  await admin?.end().catch(() => {});
  if (epg) await epg.stop();
  restoreEnv();
});

test('隔离库与未做 content_digest 绑定', async () => {
  assert.match(boot.version.server_version, /^\d+/);
  assert.equal(boot.studioTestRunColumns.includes('content_digest'), false);
  const { migrations } = await import('../db/migrations.mjs');
  const file = 'migration-v76-asset-version-draft-revision.sql';
  assert.equal(migrations.filter((name) => name === file).length, 1);
  assert.equal(migrations[migrations.indexOf(file) - 1], 'migration-v75-audit-append-only-revoke.sql');
  assert.equal(migrations.filter((name) => name.startsWith('migration-v75-')).length, 1);
  assert.equal(migrations.filter((name) => name.startsWith('migration-v76-')).length, 1);
  assert.equal(migrations.includes('migration-v75-asset-version-draft-revision.sql'), false);
  const sql = readFileSync(new URL('../db/migration-v76-asset-version-draft-revision.sql', import.meta.url), 'utf8');
  const executable = sql.replace(/--[^\n]*/g, '').trim();
  assert.match(executable, /^ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS draft_revision INTEGER;?$/);
  assert.equal(/eaagp_app|REVOKE|GRANT/i.test(executable), false);
  console.log(`skill-eval-fixture engine=${boot.engine} server=${boot.version.server_version}`);
});

test('当前修订的 skill-regression-fixture passed 被采用，更新的其他种类和更新的旧修订不被采用', async () => {
  const assetId = 'skill.fixture.current';
  let draft = await createDraft(assetId, markdownA);
  await validate(draft.id);
  const oldRun = await runRegression(draft.id);
  assert.equal(Number(oldRun.draft_revision), Number(draft.revision));
  draft = await bump(assetId, draft, markdownB);
  await validate(draft.id);
  const currentRun = await runRegression(draft.id);
  assert.equal(Number(currentRun.draft_revision), Number(draft.revision));
  const otherRun = await runOtherKind(draft.id);
  await admin.query(`UPDATE studio_test_runs SET created_at = now() + interval '2 days' WHERE id = $1`, [oldRun.id]);
  const frozen = await freeze(assetId, draft, '1.0.0');
  const evaluation = await evaluate(frozen.id, 'aer.fixture.current');
  const check = fixtureCheck(evaluation);
  assert.equal(evaluation.status, 'passed', JSON.stringify(evaluation.checks));
  assert.equal(check.passed, true);
  assert.equal(check.evidence, currentRun.id);
  assert.notEqual(check.evidence, oldRun.id);
  assert.notEqual(check.evidence, otherRun.id);
});

test('别的 test_kind 的 passed 不被采用，studioFixedRegression 失败', async () => {
  const assetId = 'skill.fixture.other-kind';
  const draft = await createDraft(assetId, markdownA);
  await validate(draft.id);
  const otherRun = await runOtherKind(draft.id);
  const frozen = await freeze(assetId, draft, '1.0.0');
  const evaluation = await evaluate(frozen.id, 'aer.fixture.other-kind');
  const checks = Object.fromEntries((evaluation.checks ?? []).map((item) => [item.key, item.passed]));
  const check = fixtureCheck(evaluation);
  assert.equal(checks.studioSpecializedValidation, true);
  assert.equal(checks.contentDigest, true);
  assert.equal(check.passed, false);
  assert.equal(check.evidence, 'missing');
  assert.notEqual(check.evidence, otherRun.id);
  assert.equal(evaluation.status, 'failed');
});

test('旧 draft_revision 的 passed 不被采用，studioFixedRegression 失败', async () => {
  const assetId = 'skill.fixture.old-revision';
  let draft = await createDraft(assetId, markdownA);
  await validate(draft.id);
  const oldRun = await runRegression(draft.id);
  draft = await bump(assetId, draft, markdownB);
  await validate(draft.id);
  const frozen = await freeze(assetId, draft, '1.0.0');
  const evaluation = await evaluate(frozen.id, 'aer.fixture.old-revision');
  const checks = Object.fromEntries((evaluation.checks ?? []).map((item) => [item.key, item.passed]));
  const check = fixtureCheck(evaluation);
  assert.equal(Number(oldRun.draft_revision), 1);
  assert.equal(Number(frozen.draft_revision), Number(draft.revision));
  assert.notEqual(Number(frozen.draft_revision), Number(oldRun.draft_revision));
  assert.equal(checks.studioSpecializedValidation, true);
  assert.equal(check.passed, false);
  assert.equal(check.evidence, 'missing');
  assert.notEqual(check.evidence, oldRun.id);
  assert.equal(evaluation.status, 'failed');
});

test('没有匹配夹具时 studioFixedRegression 失败', async () => {
  const assetId = 'skill.fixture.none';
  const draft = await createDraft(assetId, markdownA);
  await validate(draft.id);
  const frozen = await freeze(assetId, draft, '1.0.0');
  const evaluation = await evaluate(frozen.id, 'aer.fixture.none');
  const check = fixtureCheck(evaluation);
  assert.equal(check.passed, false);
  assert.equal(check.evidence, 'missing');
  assert.equal(evaluation.status, 'failed');
});
