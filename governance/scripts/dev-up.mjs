// 一键本地起环境：embedded-postgres + 治理面 + 冒烟测试（无需 Docker/Python/psql）
// 用法（在 governance 目录，自己的 PowerShell 里）：node scripts/dev-up.mjs
// 首次运行会下载嵌入式 Postgres 二进制（约几十 MB，需联网）。
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import { Client } from 'pg';

const PG_PORT = 5432;
const GOV_PORT = 3000;
const DB = 'mfg_governance';
const DB_USER = 'mfg';
const DB_PASS = 'mfg';

const epg = new EmbeddedPostgres({
  databaseDir: './.pgdata',
  user: DB_USER,
  password: DB_PASS,
  port: PG_PORT,
  persistent: false, // 每次全新，退出即弃
});

function run(cmd, args, env) {
  return spawn(cmd, args, { env: { ...process.env, ...env }, stdio: 'inherit' });
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForHealthz(timeoutMs = 45000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`http://localhost:${GOV_PORT}/healthz`);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await wait(500);
  }
  throw new Error('治理面 healthz 超时未就绪');
}

async function main() {
  console.log('[1/5] 初始化/启动嵌入式 Postgres（首次会下载二进制）...');
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);

  console.log('[2/5] 应用 schema.sql ...');
  const client = new Client({ host: 'localhost', port: PG_PORT, user: DB_USER, password: DB_PASS, database: DB });
  await client.connect();
  const schemaPath = fileURLToPath(new URL('../db/schema.sql', import.meta.url));
  const schema = readFileSync(schemaPath, 'utf8').replace(/--[^\n]*/g, '');
  for (const stmt of schema.split(';').map((s) => s.trim()).filter(Boolean)) {
    await client.query(stmt);
  }
  await client.end();

  console.log('[3/5] 启动治理面服务（tsx）...');
  const gov = run(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'src/index.ts'], {
    DATABASE_URL: `postgres://${DB_USER}:${DB_PASS}@localhost:${PG_PORT}/${DB}`,
    PORT: String(GOV_PORT),
  });

  try {
    console.log('[4/5] 等待 healthz 就绪 ...');
    await waitForHealthz();

    console.log('[5/5] 运行冒烟测试 ...\n');
    const smoke = run(process.execPath, ['scripts/smoke.mjs'], {
      BASE_URL: `http://localhost:${GOV_PORT}`,
    });
    const code = await new Promise((r) => smoke.on('exit', r));
    return code ?? 1;
  } finally {
    gov.kill();
    await epg.stop().catch(() => {});
  }
}

main()
  .then((code) => {
    console.log(code === 0 ? '\n✓ 冒烟测试全部通过' : '\n✗ 存在失败');
    process.exit(code);
  })
  .catch((e) => {
    console.error('\n✗ 失败:', e.message);
    process.exit(1);
  });
