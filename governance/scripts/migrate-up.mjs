#!/usr/bin/env node
// 按 db/migrations.mjs 顺序应用尚未记入 schema_migrations 的文件。
// 用法：DATABASE_URL=postgres://... node scripts/migrate-up.mjs
// 不删除数据。每个文件一个事务；已记录的文件跳过。
// 应用 v72、v75、v77 前，ensureEaagpAppRole 先查 pg_roles，没有角色才执行单条
// CREATE ROLE eaagp_app NOLOGIN。角色由迁移器确保。运行时改用 eaagp_app
// 连接是部署事项，不在这里做，也不碰生产。

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from 'pg';
const LOCK_KEY = 101031;
const RETRY_MS = 1000;
const RETRY_TIMES = 30;
const dbDir = fileURLToPath(new URL('../db/', import.meta.url));

function invokedDirectly() {
  if (!process.argv[1]) return false;
  return pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
}

async function connectWithRetry(client) {
  let last;
  for (let i = 1; i <= RETRY_TIMES; i++) {
    try {
      await client.connect();
      return;
    } catch (err) {
      last = err;
      console.error(`[migrate] 连接失败（${i}/${RETRY_TIMES}）：${err.message}`);
      await new Promise((r) => setTimeout(r, RETRY_MS));
    }
  }
  throw last;
}

export async function runMigrations() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('需要环境变量 DATABASE_URL');
  }
  const client = new Client({ connectionString: url });
  await connectWithRetry(client);
  let locked = false;
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    locked = true;
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    const { migrations, ensureEaagpAppRole } = await import('../db/migrations.mjs');
    const { rows } = await client.query('SELECT filename FROM schema_migrations');
    const done = new Set(rows.map((r) => r.filename));
    let applied = 0;
    let skipped = 0;
    for (const file of migrations) {
      if (done.has(file)) {
        skipped += 1;
        continue;
      }
      await ensureEaagpAppRole(client, file);
      const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
      const statements = sql.split(';').map((part) => part.trim()).filter(Boolean);
      await client.query('BEGIN');
      try {
        for (const statement of statements) {
          await client.query(statement);
        }
        await client.query('INSERT INTO schema_migrations(filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        applied += 1;
        console.log(`[migrate] 已应用 ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`迁移失败：${file}：${err.message}`);
      }
    }
    console.log(`[migrate] 完成 applied=${applied} skipped=${skipped} total=${migrations.length}`);
  } finally {
    if (locked) {
      try { await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]); } catch { /* 连接可能已断开 */ }
    }
    await client.end().catch(() => {});
  }
}

if (invokedDirectly()) {
  runMigrations().catch((err) => {
    console.error('[migrate] ' + (err && err.message ? err.message : err));
    process.exit(1);
  });
}
