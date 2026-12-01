// D3（P1-C4a）：租户级配置覆盖的纯函数/解析器测试（无 DB 依赖）。
//
// 覆盖（docs/adr/0022-tenant-config-override.md）：
//   - 优先级：租户覆盖 > 全局层 > 内置默认（两个方向都成立：租户 true 覆盖全局 false，租户 false 覆盖全局 true）；
//   - 默认回落：无覆盖行 / 其它租户 → 全局层值，逐字等于引入覆盖前；
//   - 损坏值 fail-safe：无法严格解释的值被忽略 → 回落全局层 + `TENANT_CONFIG_INVALID`，绝不猜测；
//   - 覆盖表不可读 fail-safe：回落全局层 + `TENANT_CONFIG_UNAVAILABLE`（支持先代码后迁移）；
//   - 写入校验：非法值 422 且不落库；删除覆盖回到全局层。
//
// 运行（在 governance/）：
//   & "C:\Program Files\nodejs\node.exe" --import tsx --test test/tenant-config.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TENANT_CONFIG_SPECS,
  TenantConfigError,
  deleteTenantConfigOverride,
  isTenantConfigKey,
  listTenantConfigOverrides,
  parseBooleanConfigValue,
  putTenantConfigOverride,
  resolveTenantConfig,
} from '../src/config/tenant-config.ts';

const KEY = 'market.subscription.required';
const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';

/** 只读覆盖表的最小 fake：rowsByTenant 命中即返回一行；error 模拟表不可读。 */
function selectDb(rowsByTenant = {}, options = {}) {
  const calls = [];
  return {
    calls,
    async query(text, values) {
      calls.push({ text, values });
      if (options.error) throw new Error(options.error);
      const row = rowsByTenant[values[0]];
      return { rows: row === undefined ? [] : [{ value: row }] };
    },
  };
}

/** 可读写的 fake 覆盖表（验证 put/delete/list）。 */
function tableDb(initial = []) {
  const rows = initial.map((row) => ({ ...row }));
  return {
    rows,
    async query(text, values) {
      if (text.startsWith('SELECT value FROM tenant_config')) {
        const found = rows.find((row) => row.tenant_id === values[0] && row.config_key === values[1]);
        return { rows: found ? [{ value: found.value }] : [] };
      }
      if (text.startsWith('INSERT INTO tenant_config')) {
        const [tenant_id, config_key, value, updated_by, note] = values;
        const existing = rows.find((row) => row.tenant_id === tenant_id && row.config_key === config_key);
        if (existing) {
          existing.value = JSON.parse(value);
          existing.updated_by = updated_by;
          existing.note = note;
          existing.revision += 1;
          existing.updated_at = '2026-12-01T00:00:00.000Z';
        } else {
          rows.push({ tenant_id, config_key, value: JSON.parse(value), updated_by, note, revision: 1, updated_at: '2026-12-01T00:00:00.000Z' });
        }
        return { rows: [{ tenant_id, config_key, value: JSON.parse(value), revision: 1, updated_at: '2026-12-01T00:00:00.000Z' }] };
      }
      if (text.startsWith('DELETE FROM tenant_config')) {
        const index = rows.findIndex((row) => row.tenant_id === values[0] && row.config_key === values[1]);
        if (index < 0) return { rows: [] };
        const [removed] = rows.splice(index, 1);
        return { rows: [{ tenant_id: removed.tenant_id }] };
      }
      if (text.includes('FROM tenant_config')) {
        const filtered = rows.filter((row) => (!values[0] || row.tenant_id === values[0]) && (!values[1] || row.config_key === values[1]));
        return { rows: filtered };
      }
      throw new Error(`unexpected query: ${text}`);
    },
  };
}

// ============================ 键登记 / 值解析 ============================

test('键登记：仅 market.subscription.required 已登记；未知键不进入解析路径', () => {
  assert.equal(isTenantConfigKey(KEY), true);
  assert.equal(isTenantConfigKey('market.subscription.enabled'), false);
  assert.equal(isTenantConfigKey('__proto__'), false);
  assert.deepEqual(Object.keys(TENANT_CONFIG_SPECS), [KEY]);
  assert.equal(TENANT_CONFIG_SPECS[KEY].builtinDefault, false);
});

test('布尔解析：接受 boolean 与既有 env 词表；其它值一律非法（null）', () => {
  for (const value of [true, 'true', 'TRUE', ' 1 ', 'on', 'yes', 1]) assert.equal(parseBooleanConfigValue(value), true, String(value));
  for (const value of [false, 'false', '0', 'off', 'no', 0]) assert.equal(parseBooleanConfigValue(value), false, String(value));
  for (const value of [null, undefined, '', '  ', 'y', 'enabled', 'yes please', 2, -1, {}, [], { required: true }, [true]]) {
    assert.equal(parseBooleanConfigValue(value), null, JSON.stringify(value));
  }
});

// ============================ 优先级 ============================

test('无覆盖行：值为全局层值（默认 false 不变）', async () => {
  const db = selectDb({});
  const resolution = await resolveTenantConfig({ db, tenantId: TENANT_A, key: KEY, globalValue: false });
  assert.equal(resolution.value, false);
  assert.equal(resolution.source, 'global');
  assert.equal(resolution.globalValue, false);
  assert.equal(resolution.tenantValue, null);
  assert.equal(resolution.overridePresent, false);
  assert.equal(resolution.ignoredReason, null);
  // 主键查询：tenant_id + config_key 参数化，不做字符串拼接。
  assert.equal(db.calls.length, 1);
  assert.match(db.calls[0].text, /FROM tenant_config WHERE tenant_id=\$1 AND config_key=\$2/);
  assert.deepEqual(db.calls[0].values, [TENANT_A, KEY]);
});

test('租户覆盖 true 覆盖全局 false（D3 验收租户核心语义）', async () => {
  const db = selectDb({ [TENANT_A]: true });
  const resolution = await resolveTenantConfig({ db, tenantId: TENANT_A, key: KEY, globalValue: false });
  assert.equal(resolution.value, true);
  assert.equal(resolution.source, 'tenant');
  assert.equal(resolution.globalValue, false);
  assert.equal(resolution.tenantValue, true);
  assert.equal(resolution.overridePresent, true);
  assert.equal(resolution.ignoredReason, null);
});

test('租户覆盖 false 覆盖全局 true（优先级双向，不是单向升级）', async () => {
  const db = selectDb({ [TENANT_A]: false });
  const resolution = await resolveTenantConfig({ db, tenantId: TENANT_A, key: KEY, globalValue: true });
  assert.equal(resolution.value, false);
  assert.equal(resolution.source, 'tenant');
  assert.equal(resolution.globalValue, true);
});

test('租户隔离：仅 tenant-a 有覆盖时，tenant-b 回落全局值', async () => {
  const db = selectDb({ [TENANT_A]: true });
  const a = await resolveTenantConfig({ db, tenantId: TENANT_A, key: KEY, globalValue: false });
  const b = await resolveTenantConfig({ db, tenantId: TENANT_B, key: KEY, globalValue: false });
  assert.equal(a.value, true);
  assert.equal(a.source, 'tenant');
  assert.equal(b.value, false);
  assert.equal(b.source, 'global');
  assert.equal(b.overridePresent, false);
});

test('全局层 true 且无覆盖：保持既有 env 语义（true）', async () => {
  const db = selectDb({});
  const resolution = await resolveTenantConfig({ db, tenantId: TENANT_A, key: KEY, globalValue: true });
  assert.equal(resolution.value, true);
  assert.equal(resolution.source, 'global');
});

test('全局层值损坏（非 boolean）→ 内置默认 false 兜底，不把坏值当开关', async () => {
  const db = selectDb({});
  const resolution = await resolveTenantConfig({ db, tenantId: TENANT_A, key: KEY, globalValue: 'maybe' });
  assert.equal(resolution.value, false);
  assert.equal(resolution.globalValue, false);
});

// ============================ Fail-safe ============================

test('损坏覆盖值：忽略并回落全局 false，返回 TENANT_CONFIG_INVALID 且回调收到原始值', async () => {
  const rawRows = { [TENANT_A]: { required: true } };
  const db = selectDb(rawRows);
  const observations = [];
  const resolution = await resolveTenantConfig({
    db, tenantId: TENANT_A, key: KEY, globalValue: false,
    onIgnored: (observation) => observations.push(observation),
  });
  assert.equal(resolution.value, false);
  assert.equal(resolution.source, 'global');
  assert.equal(resolution.overridePresent, true);
  assert.equal(resolution.ignoredReason, 'TENANT_CONFIG_INVALID');
  assert.deepEqual(observations, [{ key: KEY, tenantId: TENANT_A, reason: 'TENANT_CONFIG_INVALID', rawValue: { required: true } }]);
});

test('损坏覆盖值 + 全局 true：仍回落全局 true（fail-safe 不因坏行改变既有判定）', async () => {
  for (const bad of ['enabled', 2, [], {}, null]) {
    const db = selectDb({ [TENANT_A]: bad });
    const resolution = await resolveTenantConfig({ db, tenantId: TENANT_A, key: KEY, globalValue: true });
    assert.equal(resolution.value, true, JSON.stringify(bad));
    assert.equal(resolution.source, 'global');
    assert.equal(resolution.ignoredReason, 'TENANT_CONFIG_INVALID');
  }
});

test('覆盖表不可读（未迁移/DB 抖动）：回落全局层 + TENANT_CONFIG_UNAVAILABLE，不抛错', async () => {
  const db = selectDb({}, { error: 'relation "tenant_config" does not exist' });
  const observations = [];
  const resolution = await resolveTenantConfig({
    db, tenantId: TENANT_A, key: KEY, globalValue: false,
    onIgnored: (observation) => observations.push(observation),
  });
  assert.equal(resolution.value, false);
  assert.equal(resolution.source, 'global');
  assert.equal(resolution.ignoredReason, 'TENANT_CONFIG_UNAVAILABLE');
  assert.equal(observations.length, 1);
  assert.match(observations[0].errorMessage, /does not exist/);
});

test('观察回调抛错不影响解析结果', async () => {
  const db = selectDb({ [TENANT_A]: 'not-a-boolean' });
  const resolution = await resolveTenantConfig({
    db, tenantId: TENANT_A, key: KEY, globalValue: false,
    onIgnored: () => { throw new Error('observer boom'); },
  });
  assert.equal(resolution.value, false);
  assert.equal(resolution.ignoredReason, 'TENANT_CONFIG_INVALID');
});

test('tenantId 缺失 → 400 TENANT_CONFIG_TENANT_REQUIRED（调用方缺陷，不静默）', async () => {
  await assert.rejects(
    resolveTenantConfig({ db: selectDb({}), tenantId: '  ', key: KEY, globalValue: false }),
    (error) => error instanceof TenantConfigError && error.status === 400 && error.code === 'TENANT_CONFIG_TENANT_REQUIRED',
  );
});

// ============================ 写入 / 回滚 ============================

test('写入校验：非法值 422 且不落库；合法值写入后覆盖生效', async () => {
  const db = tableDb();
  await assert.rejects(
    putTenantConfigOverride({ db, tenantId: TENANT_A, key: KEY, value: { required: true } }),
    (error) => error instanceof TenantConfigError && error.status === 422 && error.code === 'TENANT_CONFIG_VALUE_INVALID',
  );
  assert.equal(db.rows.length, 0, '非法值不得落库');

  const written = await putTenantConfigOverride({ db, tenantId: TENANT_A, key: KEY, value: true, updatedBy: 'ops', note: 'D3 acceptance' });
  assert.equal(written.value, true);
  assert.equal(written.tenantId, TENANT_A);

  const resolution = await resolveTenantConfig({ db, tenantId: TENANT_A, key: KEY, globalValue: false });
  assert.equal(resolution.value, true);
  assert.equal(resolution.source, 'tenant');
});

test('覆盖可更新（revision+1）与删除（回滚到全局层）', async () => {
  const db = tableDb([{ tenant_id: TENANT_A, config_key: KEY, value: true, updated_by: null, note: null, revision: 1, updated_at: null }]);
  await putTenantConfigOverride({ db, tenantId: TENANT_A, key: KEY, value: false });
  assert.equal(db.rows[0].revision, 2);

  assert.equal(await deleteTenantConfigOverride(db, { tenantId: TENANT_A, key: KEY }), true);
  assert.equal(await deleteTenantConfigOverride(db, { tenantId: TENANT_A, key: KEY }), false);

  const resolution = await resolveTenantConfig({ db, tenantId: TENANT_A, key: KEY, globalValue: false });
  assert.equal(resolution.value, false);
  assert.equal(resolution.source, 'global');
  assert.equal(resolution.overridePresent, false);
});

test('listTenantConfigOverrides 只读视图（运维排查）', async () => {
  const db = tableDb([
    { tenant_id: TENANT_A, config_key: KEY, value: true, updated_by: 'ops', note: 'n', revision: 1, updated_at: null },
  ]);
  const all = await listTenantConfigOverrides(db);
  assert.equal(all.length, 1);
  assert.equal(all[0].tenantId, TENANT_A);
  assert.equal(all[0].key, KEY);
  assert.equal(all[0].value, true);
});
