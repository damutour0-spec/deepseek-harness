// ITEM-102：共享嵌入式 PostgreSQL helper 的并发/重试/隔离回归（真实 PostgreSQL，测试专用）。
// 覆盖：端口被占用时动态改端口；非空残留目录触发有限重试；同路径/同库名并发实例互不冲突。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:net';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import EmbeddedPostgres, { bootEmbeddedPostgres, freePort } from './embedded-pg-lifecycle.mjs';

const USER = 'mfg';
const PASS = 'mfg';
const quiet = () => {};

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

async function queryMarker(port, database, marker) {
  const client = new Client({ host: '127.0.0.1', port, user: USER, password: PASS, database });
  await client.connect();
  try {
    await client.query('CREATE TABLE item102_probe (marker text NOT NULL)');
    await client.query('INSERT INTO item102_probe (marker) VALUES ($1)', [marker]);
    const rows = (await client.query('SELECT marker FROM item102_probe ORDER BY marker')).rows.map((row) => row.marker);
    return rows;
  } finally {
    await client.end().catch(() => {});
  }
}

test('freePort：并发调用返回互不相同的可用端口', async () => {
  const ports = await Promise.all(Array.from({ length: 8 }, () => freePort()));
  assert.equal(new Set(ports).size, ports.length);
  for (const port of ports) {
    assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, `invalid port ${port}`);
  }
});

test('EmbeddedPostgres：请求端口被占用时动态换端口，stop 清理本次数据目录', async () => {
  const blocker = createServer();
  const blockedPort = await listen(blocker);
  const dataDir = join(tmpdir(), `item102-occupied-${process.pid}-${Date.now()}`);
  const epg = new EmbeddedPostgres({
    databaseDir: dataDir,
    user: USER,
    password: PASS,
    port: blockedPort,
    persistent: false,
    onLog: quiet,
  });
  try {
    await epg.initialise();
    await epg.start();
    assert.notEqual(epg.options.port, blockedPort, 'occupied port must be replaced');
    assert.equal(epg.options.databaseDir, dataDir);
    const client = new Client({ host: '127.0.0.1', port: epg.options.port, user: USER, password: PASS, database: 'postgres' });
    await client.connect();
    assert.equal((await client.query('SELECT 1 AS ok')).rows[0].ok, 1);
    await client.end();
  } finally {
    await epg.stop().catch(() => {});
    await closeServer(blocker);
  }
  assert.equal(existsSync(dataDir), false, 'non-persistent data directory must be removed');
});

test('bootEmbeddedPostgres：非空残留数据目录触发重试并改用独立目录', async () => {
  const staleDir = mkdtempSync(join(tmpdir(), 'item102-stale-'));
  writeFileSync(join(staleDir, 'stale.txt'), 'stale');
  let epg;
  try {
    const requestedPort = await freePort();
    epg = await bootEmbeddedPostgres({
      databaseDir: staleDir,
      user: USER,
      password: PASS,
      port: requestedPort,
      persistent: true,
      onLog: quiet,
    });
    assert.notEqual(epg.options.databaseDir, staleDir, 'retry must use a fresh data directory');
    assert.equal(existsSync(staleDir), true, 'persistent caller directory must not be deleted');
    assert.equal(existsSync(epg.options.databaseDir), true);
  } finally {
    const actualDir = epg?.options?.databaseDir;
    await epg?.stop().catch(() => {});
    if (actualDir && actualDir !== staleDir) rmSync(actualDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    rmSync(staleDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
});

test('并行实例：同请求数据目录与同库名互不冲突，种子数据各自隔离', async () => {
  const sharedDir = join(tmpdir(), `item102-shared-${process.pid}-${Date.now()}`);
  const [portA, portB] = await Promise.all([freePort(), freePort()]);
  const a = new EmbeddedPostgres({ databaseDir: sharedDir, user: USER, password: PASS, port: portA, persistent: false, onLog: quiet });
  const b = new EmbeddedPostgres({ databaseDir: sharedDir, user: USER, password: PASS, port: portB, persistent: false, onLog: quiet });
  const database = 'mfg_item102_isolation';
  const dirs = [a.options.databaseDir, b.options.databaseDir];
  try {
    await Promise.all([a.initialise().then(() => a.start()), b.initialise().then(() => b.start())]);
    assert.notEqual(a.options.databaseDir, b.options.databaseDir, 'active instances must not share a data directory');
    assert.notEqual(a.options.port, b.options.port, 'active instances must not share a port');
    await a.createDatabase(database);
    await b.createDatabase(database);
    assert.deepEqual(await queryMarker(a.options.port, database, 'seed-a'), ['seed-a']);
    assert.deepEqual(await queryMarker(b.options.port, database, 'seed-b'), ['seed-b']);
  } finally {
    await Promise.all([a.stop().catch(() => {}), b.stop().catch(() => {})]);
  }
  for (const dir of dirs) assert.equal(existsSync(dir), false, `stale directory left behind: ${dir}`);
  assert.equal(existsSync(sharedDir), false, 'shared requested directory must be cleaned');
});
