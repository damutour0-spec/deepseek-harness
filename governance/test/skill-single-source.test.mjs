// ACX-A-TYPE-SKILL.SINGLE-SOURCE：内容变化后旧表 skill.content_digest 不变，
// 权威 asset_version 出现新行，且该行 Digest 是新内容。不写旧 asset 表，不写 skill_bundle。
//
// 默认用一次性 embedded-postgres（本机二进制是 PostgreSQL 18.4）。
// Windows 用户名不是合法 UTF-8 时，UTF8 initdb 会在 bootstrap 失败；
// 这时改用 SQL_ASCII 再初始化一次。SQL_ASCII 不转换字节，客户端仍按 UTF-8 读写。
// 不读进程里已有的 DATABASE_URL。不连接 PostgreSQL 16，不连生产。
// 只有显式设置 SKILL_SINGLE_SOURCE_PG_URL 时才改用外部库。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import Fastify from 'fastify';
import { Client, Pool } from 'pg';
import { runMigrations } from '../scripts/migrate-up.mjs';
import { buildSkillBundle } from '../src/skill-studio.ts';
import { registerSkills } from '../src/skills.ts';

const DB = 'mfg_skill_single_source';
const USER = 'mfg';
const PASS = 'mfg';
const previousDatabaseUrl = process.env.DATABASE_URL;

let epg;
let pool;
let admin;

function digestOf(markdown) {
  return buildSkillBundle({ description: '质检', whenToUse: '', skillMarkdown: markdown, outputSchema: null }).contentDigest;
}

before(async () => {
  const externalUrl = process.env.SKILL_SINGLE_SOURCE_PG_URL;
  if (externalUrl) {
    admin = new Client({ connectionString: externalUrl });
    await admin.connect();
    process.env.DATABASE_URL = externalUrl;
    pool = new Pool({ connectionString: externalUrl });
  } else {
    const { bootEmbeddedPostgres, embeddedDataDir, freePort } = await import('./embedded-pg-lifecycle.mjs');
    const { dirname } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const here = dirname(fileURLToPath(import.meta.url));
    const utf8Dir = embeddedDataDir(here, 'skill-single-source');
    const base = { user: USER, password: PASS, persistent: false };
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
  }
  await runMigrations();
});

after(async () => {
  if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previousDatabaseUrl;
  await pool?.end().catch(() => {});
  await admin?.end().catch(() => {});
  if (epg) await epg.stop();
});

test('内容变化后旧表 Digest 不变，权威版本是新行', async () => {
  const app = Fastify({ logger: false });
  registerSkills(app, pool);
  await app.ready();
  try {
    const original = digestOf('# 初稿');
    const created = await app.inject({
      method: 'POST',
      url: '/skills',
      payload: { name: 'single-source', description: '质检', content: '# 初稿', version: '1.0.0' },
    });
    assert.equal(created.statusCode, 200, created.body);
    assert.equal(JSON.parse(created.body).content_digest, original);

    const posted = (await admin.query(`SELECT content_digest FROM skill WHERE name='single-source'`)).rows[0];
    assert.equal(posted.content_digest, original);
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM asset_version WHERE asset_id='skill.single-source'`)).rows[0].n, 0);
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM asset WHERE id='skill.single-source'`)).rows[0].n, 0);
    const initialGet = await app.inject({ method: 'GET', url: '/skills/single-source' });
    assert.equal(JSON.parse(initialGet.body).contentDigest, original);

    const silent = await app.inject({ method: 'PATCH', url: '/skills/single-source', payload: { content: '# 静默' } });
    assert.equal(silent.statusCode, 409);
    assert.equal(JSON.parse(silent.body).error, 'IMMUTABLE_SKILL_VERSION');
    assert.equal((await admin.query(`SELECT content_digest FROM skill WHERE name='single-source'`)).rows[0].content_digest, original);
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM asset_version WHERE asset_id='skill.single-source'`)).rows[0].n, 0);

    const next = digestOf('# 第二版');
    const bumped = await app.inject({
      method: 'PATCH',
      url: '/skills/single-source',
      payload: { content: '# 第二版', version: '1.1.0' },
    });
    assert.equal(bumped.statusCode, 200, bumped.body);
    const bumpedBody = JSON.parse(bumped.body);
    assert.equal(bumpedBody.content_digest, original);
    assert.equal(bumpedBody.authoritativeVersionId, 'skill.single-source@1.1.0');
    assert.equal(bumpedBody.authoritativeContentDigest, next);

    const skill = (await admin.query(`SELECT content_digest, content, version FROM skill WHERE name='single-source'`)).rows[0];
    assert.equal(skill.content_digest, original);
    assert.equal(skill.content, '# 第二版');
    assert.equal(skill.version, '1.1.0');
    const firstVersions = (await admin.query(
      `SELECT id, version, content_digest, schema, deps, acl, source, eval_status
         FROM asset_version WHERE asset_id='skill.single-source' ORDER BY created_at, id`,
    )).rows;
    assert.equal(firstVersions.length, 1);
    assert.equal(firstVersions[0].id, 'skill.single-source@1.1.0');
    assert.equal(firstVersions[0].version, '1.1.0');
    assert.equal(firstVersions[0].content_digest, next);
    assert.equal(firstVersions[0].schema.skillMarkdown, '# 第二版');
    assert.deepEqual(firstVersions[0].deps, []);
    assert.deepEqual(firstVersions[0].acl, { roles: [], scopes: [], dataScopes: [] });
    assert.deepEqual(firstVersions[0].source, {});
    assert.equal(firstVersions[0].eval_status, 'unevaluated');
    assert.notEqual(firstVersions[0].content_digest, skill.content_digest);

    const definition = (await admin.query(
      `SELECT id, kind, canonical_kind, name, current_version FROM asset_definition WHERE id='skill.single-source'`,
    )).rows[0];
    assert.equal(definition.kind, 'skill');
    assert.equal(definition.canonical_kind, 'skill');
    assert.equal(definition.name, 'single-source');
    assert.equal(definition.current_version, '1.1.0');
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM asset_definition WHERE id='skill.single-source'`)).rows[0].n, 1);
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM asset WHERE id='skill.single-source'`)).rows[0].n, 0);
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM skill_bundle WHERE asset_version_id='skill.single-source@1.1.0'`)).rows[0].n, 0);
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM legacy_asset_version_map WHERE authoritative_asset_id='skill.single-source'`)).rows[0].n, 0);

    const third = digestOf('# 第三版');
    const again = await app.inject({
      method: 'PATCH',
      url: '/skills/single-source',
      payload: { content: '# 第三版', version: '1.2.0' },
    });
    assert.equal(again.statusCode, 200, again.body);
    const afterSecond = (await admin.query(`SELECT content_digest, content, version FROM skill WHERE name='single-source'`)).rows[0];
    assert.equal(afterSecond.content_digest, original);
    assert.equal(afterSecond.content, '# 第三版');
    const both = (await admin.query(
      `SELECT id, content_digest FROM asset_version WHERE asset_id='skill.single-source' ORDER BY created_at, id`,
    )).rows;
    assert.equal(both.length, 2);
    assert.equal(both[0].id, 'skill.single-source@1.1.0');
    assert.equal(both[0].content_digest, next);
    assert.equal(both[1].id, 'skill.single-source@1.2.0');
    assert.equal(both[1].content_digest, third);
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM asset_definition WHERE id='skill.single-source'`)).rows[0].n, 1);
    assert.equal((await admin.query(`SELECT current_version FROM asset_definition WHERE id='skill.single-source'`)).rows[0].current_version, '1.2.0');
    const currentGet = await app.inject({ method: 'GET', url: '/skills/single-source' });
    assert.equal(JSON.parse(currentGet.body).contentDigest, third);
    assert.equal(JSON.parse(currentGet.body).content, '# 第三版');

    const retry = await app.inject({
      method: 'PATCH',
      url: '/skills/single-source',
      payload: { content: '# 第三版', version: '1.2.0' },
    });
    assert.equal(retry.statusCode, 200, retry.body);
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM asset_version WHERE asset_id='skill.single-source'`)).rows[0].n, 2);
    assert.equal((await admin.query(`SELECT content_digest FROM skill WHERE name='single-source'`)).rows[0].content_digest, original);

    const stillSilent = await app.inject({ method: 'PATCH', url: '/skills/single-source', payload: { content: '# 又静默' } });
    assert.equal(stillSilent.statusCode, 409);
    assert.equal((await admin.query(`SELECT content_digest, content FROM skill WHERE name='single-source'`)).rows[0].content, '# 第三版');
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM asset_version WHERE asset_id='skill.single-source'`)).rows[0].n, 2);

    await admin.query(
      `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, eval_status)
       VALUES ('skill.single-source@9.9.9', 'skill.single-source', '9.9.9', $1, '{"skillMarkdown":"seed"}'::jsonb, 'unevaluated')`,
      [`sha256:${'ab'.repeat(32)}`],
    );
    const conflict = await app.inject({
      method: 'PATCH',
      url: '/skills/single-source',
      payload: { content: '# 冲突', version: '9.9.9' },
    });
    assert.equal(conflict.statusCode, 409);
    assert.equal(JSON.parse(conflict.body).error, 'IMMUTABLE_SKILL_VERSION');
    const frozen = (await admin.query(`SELECT content_digest, content FROM skill WHERE name='single-source'`)).rows[0];
    assert.equal(frozen.content_digest, original);
    assert.equal(frozen.content, '# 第三版');
    const seeded = (await admin.query(`SELECT content_digest FROM asset_version WHERE id='skill.single-source@9.9.9'`)).rows[0];
    assert.equal(seeded.content_digest, `sha256:${'ab'.repeat(32)}`);
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM asset WHERE id='skill.single-source'`)).rows[0].n, 0);

    const digestA = buildSkillBundle({ description: 'd', whenToUse: '', skillMarkdown: '# A', outputSchema: null }).contentDigest;
    const digestB = buildSkillBundle({ description: 'd', whenToUse: '', skillMarkdown: '# B', outputSchema: null }).contentDigest;
    const postedA = await app.inject({
      method: 'POST',
      url: '/skills',
      payload: { name: 'pointer', description: 'd', content: '# A', version: '1.0.0' },
    });
    assert.equal(postedA.statusCode, 200, postedA.body);
    const moved = await app.inject({
      method: 'PATCH',
      url: '/skills/pointer',
      payload: { content: '# B', version: '1.1.0' },
    });
    assert.equal(moved.statusCode, 200, moved.body);
    const rewind = await app.inject({ method: 'PATCH', url: '/skills/pointer', payload: { version: '1.0.0' } });
    assert.equal(rewind.statusCode, 409);
    assert.equal(JSON.parse(rewind.body).error, 'IMMUTABLE_SKILL_VERSION');
    const pointer = (await admin.query(`SELECT content_digest, content, version FROM skill WHERE name='pointer'`)).rows[0];
    assert.equal(pointer.content_digest, digestA);
    assert.equal(pointer.content, '# B');
    assert.equal(pointer.version, '1.1.0');
    assert.equal((await admin.query(`SELECT count(*)::int AS n FROM asset_version WHERE asset_id='skill.pointer'`)).rows[0].n, 1);
    const pointerGet = await app.inject({ method: 'GET', url: '/skills/pointer' });
    const pointerBody = JSON.parse(pointerGet.body);
    assert.equal(pointerBody.content, '# B');
    assert.equal(pointerBody.contentDigest, digestB);
    const digestC = buildSkillBundle({ description: 'd', whenToUse: '', skillMarkdown: '# C', outputSchema: null }).contentDigest;
    const toC = await app.inject({
      method: 'PATCH',
      url: '/skills/pointer',
      payload: { content: '# C', version: '1.2.0' },
    });
    assert.equal(toC.statusCode, 200, toC.body);
    const back = await app.inject({ method: 'PATCH', url: '/skills/pointer', payload: { version: '1.1.0' } });
    assert.equal(back.statusCode, 409);
    assert.equal(JSON.parse(back.body).error, 'IMMUTABLE_SKILL_VERSION');
    const stayed = await app.inject({ method: 'GET', url: '/skills/pointer' });
    const stayedBody = JSON.parse(stayed.body);
    assert.equal(stayedBody.content, '# C');
    assert.equal(stayedBody.contentDigest, digestC);
    assert.equal((await admin.query(`SELECT content_digest, version FROM skill WHERE name='pointer'`)).rows[0].content_digest, digestA);
    assert.equal((await admin.query(`SELECT version FROM skill WHERE name='pointer'`)).rows[0].version, '1.2.0');
  } finally {
    await app.close();
  }
});
