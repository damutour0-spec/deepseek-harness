// GAPA-R3-02：新的 hard 边按版本 ID 锁定相关版本行，hard 环回滚且不留行。
// Weak / Derived 成环仍可写入。顺序成环、两端点对向并发、多边并发都要跑到。
// 只锁两个端点时，互不相交的四边可以同时提交并围成环；本文件把这组也算进多边并发。
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import Fastify from 'fastify';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { registerDependencyGovernanceRoutes } from '../src/dependencies/routes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_gapa_r302_hard_cycle';
const USER = 'mfg';
const PASS = 'mfg';
const previousAuthDisabled = process.env.AUTH_DISABLED;

let epg;
let rawPool;
let app;
let baseUrl;
const owner = { userId: 'u.r302', roles: ['operator'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' };

const versionId = (name) => `asset.r302.${name}@1.0.0`;

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

async function runMigrations(client) {
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) await client.query(statement);
  }
}

async function call(body) {
  const res = await fetch(`${baseUrl}/api/v1/dependencies`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-test-auth': JSON.stringify(owner) },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const addEdge = (source, target, relationType = 'hard') => call({
  sourceVersionId: versionId(source),
  targetVersionId: versionId(target),
  relationType,
});

async function hardEdgesAmong(names) {
  const ids = names.map(versionId);
  const rows = (await rawPool.query(
    `SELECT source_version_id, target_version_id FROM asset_dependencies
      WHERE relation_type='hard' AND source_version_id = ANY($1::text[]) AND target_version_id = ANY($1::text[])`,
    [ids],
  )).rows;
  return rows.map((row) => ({ source: row.source_version_id, target: row.target_version_id }));
}

function hasDirectedCycle(edges) {
  const adjacency = new Map();
  for (const edge of edges) adjacency.set(edge.source, [...(adjacency.get(edge.source) ?? []), edge.target]);
  const visiting = new Set();
  const visited = new Set();
  const dfs = (id) => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const next of adjacency.get(id) ?? []) if (dfs(next)) return true;
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  return [...adjacency.keys()].some((id) => dfs(id));
}

async function auditCreates() {
  const row = (await rawPool.query(
    `SELECT count(*)::int AS n FROM asset_audit_event WHERE safe_reason_code='DEPENDENCY_EDGE_CREATED'`,
  )).rows[0];
  return row.n;
}

before(async () => {
  process.env.AUTH_DISABLED = 'false';
  const port = await freePort();
  epg = new EmbeddedPostgres({
    databaseDir: join(HERE, `../.pgdata-test-gapa-r302-${process.pid}`),
    user: USER,
    password: PASS,
    port,
    persistent: false,
  });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);
  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  await runMigrations(client);
  const names = [
    'sa', 'sb', 'sc',
    'oa', 'ob',
    'ta', 'tb', 'tc',
    'qa', 'qb', 'qc', 'qd',
    'wa', 'wb',
    'da', 'db',
    'ma', 'mb', 'mc',
  ];
  for (const name of names) {
    const assetId = `asset.r302.${name}`;
    await client.query(
      `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind)
       VALUES ($1,'Tool',$2,'u.r302','tenant-a','active','tool')`,
      [assetId, `R302 ${name}`],
    );
    await client.query(
      `INSERT INTO asset_version (id, asset_id, version, content_digest, schema, deps, acl, eval_status, created_by)
       VALUES ($1,$2,'1.0.0',$3,'{}','[]','{}','passed','u.r302')`,
      [versionId(name), assetId, `sha256:${name.padEnd(64, 'x').slice(0, 64)}`],
    );
  }
  await client.end();

  rawPool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 8 });
  app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => {
    const raw = req.headers['x-test-auth'];
    if (typeof raw === 'string') req.auth = JSON.parse(raw);
  });
  registerDependencyGovernanceRoutes(app, rawPool);
  await app.listen({ port: 0, host: '127.0.0.1' });
  baseUrl = `http://127.0.0.1:${app.server.address().port}`;
});

after(async () => {
  await app?.close().catch(() => {});
  await rawPool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
  process.env.AUTH_DISABLED = previousAuthDisabled;
  try {
    rmSync(join(HERE, `../.pgdata-test-gapa-r302-${process.pid}`), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  } catch { /* Windows 句柄可能晚释放 */ }
});

test('GAPA-R3-02 hard 环写入拒绝，weak/derived 不拒绝，并发不留下 hard 环', { timeout: 180000 }, async () => {
  const chain = await addEdge('sa', 'sb');
  assert.equal(chain.status, 200, JSON.stringify(chain.body));
  assert.equal(chain.body.cycleWarning.hasCycle, false);
  const mid = await addEdge('sb', 'sc');
  assert.equal(mid.status, 200, JSON.stringify(mid.body));
  const shortcut = await addEdge('sa', 'sc');
  assert.equal(shortcut.status, 200, JSON.stringify(shortcut.body));
  assert.equal(shortcut.body.idempotentReplay, false);
  const replay = await addEdge('sa', 'sb');
  assert.equal(replay.status, 200, JSON.stringify(replay.body));
  assert.equal(replay.body.idempotentReplay, true);

  const auditsBeforeClose = await auditCreates();
  const closing = await addEdge('sc', 'sa');
  assert.equal(closing.status, 422, JSON.stringify(closing.body));
  assert.equal(closing.body.error.code, 'DEPENDENCY_HARD_CYCLE');
  assert.ok(Array.isArray(closing.body.error.details.cyclePath));
  assert.equal(closing.body.error.details.cyclePath[0], closing.body.error.details.cyclePath.at(-1));
  const closed = await hardEdgesAmong(['sa', 'sb', 'sc']);
  assert.equal(closed.some((edge) => edge.source === versionId('sc') && edge.target === versionId('sa')), false);
  assert.equal(hasDirectedCycle(closed), false);
  assert.equal(await auditCreates(), auditsBeforeClose);

  const opposite = await Promise.all([addEdge('oa', 'ob'), addEdge('ob', 'oa')]);
  const oppositeOk = opposite.filter((item) => item.status === 200);
  const oppositeRejected = opposite.filter((item) => item.status === 422);
  assert.equal(oppositeOk.length, 1, JSON.stringify(opposite));
  assert.equal(oppositeRejected.length, 1, JSON.stringify(opposite));
  assert.equal(oppositeRejected[0].body.error.code, 'DEPENDENCY_HARD_CYCLE');
  const oppositeEdges = await hardEdgesAmong(['oa', 'ob']);
  assert.equal(oppositeEdges.length, 1);
  assert.equal(hasDirectedCycle(oppositeEdges), false);

  const triangle = await Promise.all([addEdge('ta', 'tb'), addEdge('tb', 'tc'), addEdge('tc', 'ta')]);
  assert.equal(triangle.filter((item) => item.status === 200).length, 2, JSON.stringify(triangle));
  assert.equal(triangle.filter((item) => item.status === 422 && item.body.error.code === 'DEPENDENCY_HARD_CYCLE').length, 1, JSON.stringify(triangle));
  const triangleEdges = await hardEdgesAmong(['ta', 'tb', 'tc']);
  assert.equal(triangleEdges.length, 2);
  assert.equal(hasDirectedCycle(triangleEdges), false);

  const quad = await Promise.all([
    addEdge('qa', 'qb'),
    addEdge('qc', 'qd'),
    addEdge('qb', 'qc'),
    addEdge('qd', 'qa'),
  ]);
  assert.equal(quad.filter((item) => item.status === 200).length, 3, JSON.stringify(quad));
  assert.equal(quad.filter((item) => item.status === 422 && item.body.error.code === 'DEPENDENCY_HARD_CYCLE').length, 1, JSON.stringify(quad));
  const quadEdges = await hardEdgesAmong(['qa', 'qb', 'qc', 'qd']);
  assert.equal(quadEdges.length, 3);
  assert.equal(hasDirectedCycle(quadEdges), false);

  const weakForth = await addEdge('wa', 'wb', 'weak');
  const weakBack = await addEdge('wb', 'wa', 'weak');
  assert.equal(weakForth.status, 200, JSON.stringify(weakForth.body));
  assert.equal(weakBack.status, 200, JSON.stringify(weakBack.body));
  const weakCount = (await rawPool.query(
    `SELECT count(*)::int AS n FROM asset_dependencies
      WHERE relation_type='weak' AND source_version_id = ANY($1::text[]) AND target_version_id = ANY($1::text[])`,
    [[versionId('wa'), versionId('wb')]],
  )).rows[0].n;
  assert.equal(weakCount, 2);

  const derivedForth = await addEdge('da', 'db', 'derived');
  const derivedBack = await addEdge('db', 'da', 'derived');
  assert.equal(derivedForth.status, 200, JSON.stringify(derivedForth.body));
  assert.equal(derivedBack.status, 200, JSON.stringify(derivedBack.body));
  const derivedCount = (await rawPool.query(
    `SELECT count(*)::int AS n FROM asset_dependencies
      WHERE relation_type='derived' AND source_version_id = ANY($1::text[]) AND target_version_id = ANY($1::text[])`,
    [[versionId('da'), versionId('db')]],
  )).rows[0].n;
  assert.equal(derivedCount, 2);

  const mixedHard = await addEdge('ma', 'mb');
  const mixedWeak = await addEdge('mb', 'mc', 'weak');
  const mixedClose = await addEdge('mc', 'ma');
  assert.equal(mixedHard.status, 200, JSON.stringify(mixedHard.body));
  assert.equal(mixedWeak.status, 200, JSON.stringify(mixedWeak.body));
  assert.equal(mixedClose.status, 200, JSON.stringify(mixedClose.body));
  assert.equal(mixedClose.body.cycleWarning.hasCycle, false);
  const mixedEdges = await hardEdgesAmong(['ma', 'mb', 'mc']);
  assert.equal(mixedEdges.length, 2);
  assert.equal(hasDirectedCycle(mixedEdges), false);
});
