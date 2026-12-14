// D3（P1-C4a）：租户级配置覆盖 —— 真实 PostgreSQL + 真实 S2 检查点集成测试。
//
// 覆盖（docs/adr/0022-tenant-config-override.md、docs/ops/d3-tenant-config-implementation.md）：
//   D3-AC1 无覆盖：全局 false → 不要求订阅（与引入覆盖前逐字一致）；
//   D3-AC2 tenant-a 覆盖 true：Session 创建在 Grant 之后被订阅门拒绝（SESSION_SUBSCRIPTION_REQUIRED）；
//   D3-AC3 其他租户回落全局：tenant-a 的覆盖不影响 tenant-b；
//   D3-AC4 优先级双向：全局 true + tenant-a 覆盖 false → tenant-a 不要求，tenant-b 仍要求；
//   D3-AC5 有覆盖 true 且订阅 ACTIVE → 放行订阅门（继续到 Release 校验）；
//   D3-AC6 损坏覆盖值 fail-safe：回落全局层，原因可见，不把安全门打开/打挂；
//   D3-AC7 回滚：删除覆盖 → 回到全局层；
//   D3-AC8 迁移：v64 在 migrations.mjs 唯一登记，tenant_config 表/主键/索引实际存在。
//
// 运行（在 governance/）：
//   & "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-d3-tenant-config-gate.test.mjs
// 数据目录按 pid 唯一；可选 TEST_PG_PORT_D3_TENANT_CONFIG 指定端口。
import assert from 'node:assert/strict';
import test, { after, before, beforeEach } from 'node:test';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { Client, Pool } from 'pg';
import { createSession } from '../src/delivery/session-store.ts';
import {
  assertSubscriptionForSession,
  isSubscriptionRequired,
  resolveSubscriptionRequired,
} from '../src/market/subscription.ts';
import {
  deleteTenantConfigOverride,
  listTenantConfigOverrides,
  putTenantConfigOverride,
} from '../src/config/tenant-config.ts';

const USER = 'mfg';
const PASS = 'mfg';
const DB = 'mfg_d3_tenant_config_test';
const MIGRATION = 'migration-v64-p1-tenant-config.sql';
const TENANT = 'tenant-a';
const OTHER_TENANT = 'tenant-b';
const KEY = 'market.subscription.required';
const POSITION_ID = 'pos.d3.quality';
const LISTING_ID = 'lst_d3_cfg_001';
const REVISION_NO = 'lrev_001';
const RELEASE_ID = 'rel_d3_cfg_001';
const D = (c) => `sha256:${c.repeat(64)}`;

const capabilityManifest = {
  skills: [{ skillId: 'skill.d3.tenant-config', version: '1.0.0', contentDigest: D('b') }],
  tools: [],
  dataScopes: ['QMS-READ'],
};

let epg;
let port;
let pool;
let dataDir;
let seq = 0;
const newKey = (prefix = 'key') => `${prefix}-${process.pid}-${seq++}-${randomUUID().slice(0, 8)}`;

// ============================ fixtures ============================

async function seedActiveGrant() {
  const grantId = `agr.d3.${Date.now().toString(36)}${randomUUID().replace(/-/g, '').slice(0, 8)}`;
  await pool.query(
    `INSERT INTO market_grant (
       grant_id, tenant_id, status, subject_type, subject_json, subject_digest,
       listing_id, listing_status_at_grant, revision_no, revision_digest,
       role_package_id, package_digest, release_id, release_content_digest, evaluation_run_id, evaluation_digest,
       allowed_capabilities, capability_digest, environment_constraints,
       effective_at, expires_at, requested_by, purpose, idempotency_key, create_request_digest,
       approval_id, approval_payload_hash, revocation_epoch
     ) VALUES (
       $1,$2,'ACTIVE','ORG_POSITION',$3::jsonb,$4,
       $5,'PUBLISHED',$6,$7,
       'rpkg.d3',$8,$9,$10,'evr.d3',$11,
       $12::jsonb,$13,$14::jsonb,
       now(),$15,$16::jsonb,'D3 租户配置用例',$17,$18,
       $20,$19,0
     )`,
    [
      grantId, TENANT,
      JSON.stringify({ type: 'ORG_POSITION', orgPositionIds: [POSITION_ID], orgPositionSource: 'MKT_PROJECTION', orgPositionDigest: D('3') }),
      D('3'), LISTING_ID, REVISION_NO, D('1'),
      D('5'), RELEASE_ID, D('8'), D('7'),
      JSON.stringify(capabilityManifest), D('a'),
      JSON.stringify({ tenantId: TENANT, fleetTags: [], registeredResourceRequired: true, allowedResourceIds: [], requiredRuntimeVersion: null, allowedExecutionModes: ['GATEWAY'] }),
      null, JSON.stringify({ userId: 'u.d3.manager', displayName: null, orgPositionIds: [POSITION_ID] }),
      `grant-seed-${grantId}`, D('b'), D('c'),
      `apr.seed.${grantId}`,
    ],
  );
  return grantId;
}

async function seedActiveSubscription(grantId) {
  const subscriptionId = `sub.${randomUUID().replace(/-/g, '').slice(0, 24)}`;
  await pool.query(
    `INSERT INTO market_subscription (
       subscription_id, tenant_id, status, listing_id, revision_no, revision_digest,
       subject_json, subject_digest, grant_id, effective_at, expires_at,
       requested_by, idempotency_key, create_request_digest, revision
     ) VALUES (
       $1,$2,'ACTIVE',$3,$4,$5,
       $6::jsonb,$7,$8, now(), NULL,
       $9::jsonb,$10,$11,1
     )`,
    [
      subscriptionId, TENANT, LISTING_ID, REVISION_NO, D('1'),
      JSON.stringify({ type: 'ORG_POSITION', orgPositionIds: [POSITION_ID], orgPositionDigest: D('3') }), D('3'),
      grantId, JSON.stringify({ userId: 'u.d3.manager', displayName: null }),
      `sub-seed-${subscriptionId}`, D('d'),
    ],
  );
  return subscriptionId;
}

/** 直接调用领域层 createSession：跳过 HTTP 资源门禁，聚焦 Grant/岗位之后的 S2 检查点。 */
async function tryCreateSession(grantId, env = {}) {
  return createSession(pool, {
    tenantId: TENANT,
    principalUserId: 'u.d3.manager',
    orgPositionId: POSITION_ID,
    listingId: LISTING_ID,
    grantId,
    purpose: 'D3 租户配置',
    requestedReleaseId: null,
    dataScopeRequests: [],
    resourceId: 'dshres.tenant-a.node-01.dsh-01',
    idempotencyKey: newKey('sess'),
    requestDigest: D('e'),
    env,
  });
}

// ============================ lifecycle ============================

async function freePort() {
  if (process.env.TEST_PG_PORT_D3_TENANT_CONFIG) return Number(process.env.TEST_PG_PORT_D3_TENANT_CONFIG);
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port: allocated } = server.address();
      server.close(() => resolve(allocated));
    });
  });
}

before(async () => {
  port = await freePort();
  dataDir = `.pgdata-test-d3-tenant-config-${process.pid}-${randomUUID().slice(0, 8)}`;
  epg = new EmbeddedPostgres({ databaseDir: dataDir, user: USER, password: PASS, port, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);

  const client = new Client({ host: 'localhost', port, user: USER, password: PASS, database: DB });
  await client.connect();
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
  await client.end();

  pool = new Pool({ host: 'localhost', port, user: USER, password: PASS, database: DB, max: 6 });
  await pool.query(
    "INSERT INTO tenants (id, code, name, status) VALUES ('tenant-a','tenant-a','Tenant A','active'), ('tenant-b','tenant-b','Tenant B','active') ON CONFLICT (id) DO NOTHING",
  );
  await pool.query(
    `INSERT INTO market_org_position_projection (position_id, tenant_id, status, display_name, position_version, position_digest, source)
     VALUES ($1,$2,'ACTIVE','质量分析岗','2026-12-01',$3,'MKT_PROJECTION')`,
    [POSITION_ID, TENANT, D('3')],
  );
});

after(async () => {
  await pool?.end();
  await epg?.stop();
});

beforeEach(async () => {
  await pool.query('TRUNCATE tenant_config, market_subscription, market_grant CASCADE');
});

// ============================ 迁移 ============================

test('D3-AC8：v64 在 migrations.mjs 唯一登记；tenant_config 表/主键/索引实际存在', async () => {
  const { migrations } = await import('../db/migrations.mjs');
  assert.ok(migrations.includes(MIGRATION), `${MIGRATION} 必须登记在 db/migrations.mjs`);
  assert.equal(migrations.indexOf(MIGRATION), migrations.lastIndexOf(MIGRATION), `${MIGRATION} 只能登记一次`);

  const table = await pool.query("SELECT to_regclass('public.tenant_config') AS name");
  assert.equal(table.rows[0].name, 'tenant_config');

  const columns = await pool.query(
    "SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name='tenant_config' ORDER BY ordinal_position",
  );
  assert.deepEqual(columns.rows.map((row) => row.column_name), ['tenant_id', 'config_key', 'value', 'revision', 'updated_at', 'updated_by', 'note']);
  assert.equal(columns.rows.find((row) => row.column_name === 'value').is_nullable, 'NO');

  const pk = await pool.query(
    `SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum = ANY(i.indkey)
      WHERE i.indrelid='tenant_config'::regclass AND i.indisprimary ORDER BY a.attnum`,
  );
  assert.deepEqual(pk.rows.map((row) => row.attname), ['tenant_id', 'config_key']);

  const index = await pool.query("SELECT indexname FROM pg_indexes WHERE tablename='tenant_config' AND indexname='tenant_config_key_idx'");
  assert.equal(index.rows.length, 1);

  // 只建表：迁移本身不写入任何租户行（生产配置变更必须另行授权）。
  assert.equal((await listTenantConfigOverrides(pool)).length, 0);
});

// ============================ 全局层（回归） ============================

test('D3-AC1：无覆盖 + 全局 false → 不要求订阅，与引入覆盖前逐字一致', async () => {
  const grantId = await seedActiveGrant();
  // 纯 env 语义未被本卡改变。
  assert.equal(isSubscriptionRequired(TENANT, {}), false);
  assert.equal(isSubscriptionRequired(TENANT, { MARKET_SUBSCRIPTION_REQUIRED: 'true' }), true);

  const resolved = await resolveSubscriptionRequired(pool, TENANT, {});
  assert.deepEqual(
    { required: resolved.required, source: resolved.source, globalRequired: resolved.globalRequired, ignoredReason: resolved.ignoredReason },
    { required: false, source: 'global', globalRequired: false, ignoredReason: null },
  );

  const gate = await assertSubscriptionForSession(pool, { tenantId: TENANT, grantId, env: {} });
  assert.equal(gate.required, false);
  assert.equal(gate.subscription, null);
  assert.equal(gate.configSource, 'global');
  assert.equal(gate.configIgnoredReason, null);

  // 不被订阅门拦截：继续走到 Release 校验（本夹具无 ReleaseManifest）。
  await assert.rejects(tryCreateSession(grantId, {}), (error) => {
    assert.equal(error.code, 'SES_RELEASE_NOT_AVAILABLE', `unexpected code ${error.code}`);
    return true;
  });
});

test('D3-AC5：无覆盖 + 全局 true → 解析层仍按全局 true 要求订阅（既有 env 语义不变）', async () => {
  const resolved = await resolveSubscriptionRequired(pool, TENANT, { MARKET_SUBSCRIPTION_REQUIRED: 'true' });
  assert.equal(resolved.required, true);
  assert.equal(resolved.source, 'global');
  assert.equal(resolved.globalRequired, true);
  // 按租户收窄的既有语义也不变（tenant-a 不在收窄名单 → false）。
  const narrowed = await resolveSubscriptionRequired(pool, TENANT, {
    MARKET_SUBSCRIPTION_REQUIRED: 'true', MARKET_SUBSCRIPTION_REQUIRED_TENANTS: OTHER_TENANT,
  });
  assert.equal(narrowed.required, false);
  assert.equal(narrowed.source, 'global');
});

test('D3-AC1b：全局 true 且无订阅 → 既有 403 SESSION_SUBSCRIPTION_REQUIRED 不变', async () => {
  const grantId = await seedActiveGrant();
  await assert.rejects(
    assertSubscriptionForSession(pool, { tenantId: TENANT, grantId, env: { MARKET_SUBSCRIPTION_REQUIRED: 'true' } }),
    (error) => {
      assert.equal(error.status, 403);
      assert.equal(error.code, 'SESSION_SUBSCRIPTION_REQUIRED');
      assert.equal(error.details.configSource, 'global');
      return true;
    },
  );
});

// ============================ 租户覆盖 ============================

test('D3-AC2：tenant-a 覆盖 required=true（全局仍 false）→ Session 创建被订阅门拒绝', async () => {
  const grantId = await seedActiveGrant();
  const written = await putTenantConfigOverride({
    db: pool, tenantId: TENANT, key: KEY, value: true, updatedBy: 'd3-acceptance', note: 'D3 acceptance tenant',
  });
  assert.equal(written.value, true);

  const resolved = await resolveSubscriptionRequired(pool, TENANT, {});
  assert.equal(resolved.required, true);
  assert.equal(resolved.source, 'tenant');
  assert.equal(resolved.globalRequired, false, '全局层必须保持 false');

  await assert.rejects(tryCreateSession(grantId, {}), (error) => {
    assert.equal(error.status, 403);
    assert.equal(error.code, 'SESSION_SUBSCRIPTION_REQUIRED');
    assert.equal(error.details.tenantId, TENANT);
    assert.equal(error.details.configSource, 'tenant');
    assert.equal(error.details.configGlobalRequired, false);
    return true;
  });
});

test('D3-AC5b：tenant-a 覆盖 true + ACTIVE 订阅 → 通过订阅门（继续到 Release 校验）', async () => {
  const grantId = await seedActiveGrant();
  await putTenantConfigOverride({ db: pool, tenantId: TENANT, key: KEY, value: true });
  const subscriptionId = await seedActiveSubscription(grantId);

  const gate = await assertSubscriptionForSession(pool, { tenantId: TENANT, grantId, env: {} });
  assert.equal(gate.required, true);
  assert.equal(gate.configSource, 'tenant');
  assert.equal(gate.subscription.subscriptionId, subscriptionId);
  assert.equal(gate.subscription.status, 'ACTIVE');

  await assert.rejects(tryCreateSession(grantId, {}), (error) => {
    assert.equal(error.code, 'SES_RELEASE_NOT_AVAILABLE', `unexpected code ${error.code}`);
    return true;
  });
});

test('D3-AC3：tenant-a 覆盖不影响 tenant-b（tenant-b 回落全局 false）', async () => {
  const grantA = await seedActiveGrant();
  await putTenantConfigOverride({ db: pool, tenantId: TENANT, key: KEY, value: true });

  const a = await resolveSubscriptionRequired(pool, TENANT, {});
  const b = await resolveSubscriptionRequired(pool, OTHER_TENANT, {});
  assert.equal(a.required, true);
  assert.equal(a.source, 'tenant');
  assert.equal(b.required, false);
  assert.equal(b.source, 'global');
  assert.equal(b.ignoredReason, null);

  // tenant-b 的 grant 不存在也不影响：判定先用全局层 false，不因 tenant-a 行而拒绝。
  const gateB = await assertSubscriptionForSession(pool, { tenantId: OTHER_TENANT, grantId: grantA, env: {} });
  assert.equal(gateB.required, false);
});

test('D3-AC4：优先级双向 —— 全局 true + tenant-a 覆盖 false → tenant-a 不要求，tenant-b 仍要求', async () => {
  const grantA = await seedActiveGrant();
  await putTenantConfigOverride({ db: pool, tenantId: TENANT, key: KEY, value: false });

  const env = { MARKET_SUBSCRIPTION_REQUIRED: 'true' };
  const a = await resolveSubscriptionRequired(pool, TENANT, env);
  assert.equal(a.required, false, '租户 false 必须覆盖全局 true');
  assert.equal(a.source, 'tenant');
  assert.equal(a.globalRequired, true);

  const gateA = await assertSubscriptionForSession(pool, { tenantId: TENANT, grantId: grantA, env });
  assert.equal(gateA.required, false);

  const b = await resolveSubscriptionRequired(pool, OTHER_TENANT, env);
  assert.equal(b.required, true, '无覆盖的 tenant-b 继续按全局 true');
  assert.equal(b.source, 'global');

  // tenant-b 走订阅门：无订阅 → 拒绝（证明覆盖没有外溢到其它租户）。
  await assert.rejects(
    assertSubscriptionForSession(pool, { tenantId: OTHER_TENANT, grantId: grantA, env }),
    (error) => {
      assert.equal(error.code, 'SESSION_SUBSCRIPTION_REQUIRED');
      assert.equal(error.details.configSource, 'global');
      return true;
    },
  );
});

test('D3-AC6：损坏覆盖值 fail-safe —— 忽略覆盖、回落全局层，不抛错、不误开安全门', async () => {
  const grantId = await seedActiveGrant();
  // 绕过写入 helper 直接落一条坏行（模拟运维手工误写/旧格式）。
  await pool.query(
    "INSERT INTO tenant_config (tenant_id, config_key, value, updated_by, note) VALUES ($1,$2,'{\"required\":true}'::jsonb,'ops','corrupt')",
    [TENANT, KEY],
  );

  const resolved = await resolveSubscriptionRequired(pool, TENANT, {});
  assert.equal(resolved.required, false);
  assert.equal(resolved.source, 'global');
  assert.equal(resolved.ignoredReason, 'TENANT_CONFIG_INVALID');

  const gate = await assertSubscriptionForSession(pool, { tenantId: TENANT, grantId, env: {} });
  assert.equal(gate.required, false);
  assert.equal(gate.configIgnoredReason, 'TENANT_CONFIG_INVALID');

  // 回落到全局 false：Session 不被订阅门拦截。
  await assert.rejects(tryCreateSession(grantId, {}), (error) => {
    assert.equal(error.code, 'SES_RELEASE_NOT_AVAILABLE', `unexpected code ${error.code}`);
    return true;
  });

  // 损坏值不会阻止后续合法写入校验（坏行仍在，但写入 helper 拒绝非法值）。
  await assert.rejects(
    putTenantConfigOverride({ db: pool, tenantId: TENANT, key: KEY, value: 'enabled' }),
    (error) => error.status === 422 && error.code === 'TENANT_CONFIG_VALUE_INVALID',
  );
});

test('D3-AC6b：损坏覆盖值 + 全局 true → 回落全局 true（不因坏行放宽）', async () => {
  const grantId = await seedActiveGrant();
  await pool.query(
    "INSERT INTO tenant_config (tenant_id, config_key, value) VALUES ($1,$2,'null'::jsonb)",
    [TENANT, KEY],
  );
  const resolved = await resolveSubscriptionRequired(pool, TENANT, { MARKET_SUBSCRIPTION_REQUIRED: 'true' });
  assert.equal(resolved.required, true);
  assert.equal(resolved.source, 'global');
  assert.equal(resolved.ignoredReason, 'TENANT_CONFIG_INVALID');
  await assert.rejects(
    assertSubscriptionForSession(pool, { tenantId: TENANT, grantId, env: { MARKET_SUBSCRIPTION_REQUIRED: 'true' } }),
    (error) => error.code === 'SESSION_SUBSCRIPTION_REQUIRED' && error.details.configSource === 'global',
  );
});

test('D3-AC7：回滚 —— 删除覆盖后 tenant-a 回到全局 false', async () => {
  const grantId = await seedActiveGrant();
  await putTenantConfigOverride({ db: pool, tenantId: TENANT, key: KEY, value: true });
  assert.equal((await resolveSubscriptionRequired(pool, TENANT, {})).required, true);

  assert.equal(await deleteTenantConfigOverride(pool, { tenantId: TENANT, key: KEY }), true);
  const resolved = await resolveSubscriptionRequired(pool, TENANT, {});
  assert.equal(resolved.required, false);
  assert.equal(resolved.source, 'global');
  assert.equal(resolved.ignoredReason, null);

  await assert.rejects(tryCreateSession(grantId, {}), (error) => {
    assert.equal(error.code, 'SES_RELEASE_NOT_AVAILABLE', `unexpected code ${error.code}`);
    return true;
  });
});

test('D3-AC6c：覆盖表不可读（迁移未上线模拟）→ 回落全局层，不抛错', async () => {
  const grantId = await seedActiveGrant();
  await pool.query('ALTER TABLE tenant_config RENAME TO tenant_config_tmp');
  try {
    const resolved = await resolveSubscriptionRequired(pool, TENANT, {});
    assert.equal(resolved.required, false);
    assert.equal(resolved.source, 'global');
    assert.equal(resolved.ignoredReason, 'TENANT_CONFIG_UNAVAILABLE');
    const gate = await assertSubscriptionForSession(pool, { tenantId: TENANT, grantId, env: {} });
    assert.equal(gate.required, false);
  } finally {
    await pool.query('ALTER TABLE tenant_config_tmp RENAME TO tenant_config');
  }
});
