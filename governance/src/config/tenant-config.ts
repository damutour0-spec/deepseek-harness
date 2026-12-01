/**
 * 租户级配置覆盖（D3 / P1-C4a）。
 *
 * 依据：
 *   - docs/ops/d3-acceptance-tenant-config-plan.md（验收租户 tenant-a required=true，其他不变）
 *   - docs/adr/0022-tenant-config-override.md（优先级 / 默认 / 回滚 / 兼容）
 *   - docs/ops/d3-tenant-config-implementation.md（实现与验证记录）
 *
 * 优先级（自上而下，先命中者生效）：
 *   1. **租户覆盖**：`tenant_config` 表中 `(tenant_id, config_key)` 行（本模块读取）；
 *   2. **全局层**：调用方传入的 `globalValue`（对 `market.subscription.required` 即现有 env
 *      `MARKET_SUBSCRIPTION_REQUIRED` / `MARKET_SUBSCRIPTION_REQUIRED_TENANTS` 的解析结果）；
 *   3. **内置默认**：`spec.builtinDefault`（仅在全局层无法解析时兜底；布尔开关默认 false）。
 *
 * 因此「全局 false」**不能**覆盖「租户 true」：租户行存在时租户层优先。
 *
 * Fail-safe（损坏值）：
 *   - 覆盖行的值无法被严格解释为该键的合法值 → **不猜测、不部分采用**，回落到全局层，
 *     并返回 `ignoredReason='TENANT_CONFIG_INVALID'`（调用方可写入审计/日志/拒绝详情）；
 *   - 覆盖表不可读（迁移未上线、表缺失、DB 抖动）→ 回落到全局层，
 *     `ignoredReason='TENANT_CONFIG_UNAVAILABLE'`；
 *   - 任何情况下本模块**不会**抛错改变既有全局语义；只有显式写入（put）非法值才 422。
 *
 * 兼容性：
 *   - 未命中覆盖行时，`value` 恒等于调用方传入的 `globalValue`，即与引入本模块前逐字一致；
 *   - 表缺失可被降级（见上），支持「先部署代码、后跑迁移」的滚动顺序；
 *   - 本模块不新增 HTTP 路由、不读写 env、不改变任何既有配置键的全局解析逻辑。
 *
 * 明确不做：
 *   - 不缓存覆盖值（每次决策一次主键查询；需要缓存时另立卡，避免读旧值把安全门打开）；
 *   - 不做 HTTP 管理接口（生产写入需另行授权；本次只提供经校验的领域写入 helper）。
 */

export type TenantConfigDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

/** 已登记的键。新增键必须同时补 spec、迁移/文档与测试（未登记键直接拒绝）。 */
export type TenantConfigKey = 'market.subscription.required';

export type TenantConfigSource = 'tenant' | 'global';

export type TenantConfigIgnoredReason = 'TENANT_CONFIG_INVALID' | 'TENANT_CONFIG_UNAVAILABLE';

export interface TenantConfigSpec<T> {
  key: TenantConfigKey;
  /** 人类可读说明（运维/文档用，不参与判定）。 */
  title: string;
  /** 值类型名（诊断用）。 */
  valueType: 'boolean';
  /** 全局层也无法解析时的兜底值。 */
  builtinDefault: T;
  /** 严格解析：无法解释为合法值时返回 null（绝不猜测）。 */
  parse(raw: unknown): T | null;
}

export class TenantConfigError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'TenantConfigError';
    this.status = status;
    this.code = code;
    if (details) this.details = details;
  }
}

const BOOLEAN_TRUE = new Set(['true', '1', 'on', 'yes']);
const BOOLEAN_FALSE = new Set(['false', '0', 'off', 'no']);

/**
 * 布尔开关的严格解析（与既有 env 词表一致：true/1/on/yes 与 false/0/off/no）。
 * 其它值（null、数组、对象、未知字符串、其它数字）一律非法 → null。
 */
export function parseBooleanConfigValue(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'number') return raw === 1 ? true : raw === 0 ? false : null;
  if (typeof raw === 'string') {
    const value = raw.trim().toLowerCase();
    if (BOOLEAN_TRUE.has(value)) return true;
    if (BOOLEAN_FALSE.has(value)) return false;
  }
  return null;
}

export const TENANT_CONFIG_SPECS: Record<TenantConfigKey, TenantConfigSpec<any>> = {
  'market.subscription.required': {
    key: 'market.subscription.required',
    title: 'Session 创建强制 ACTIVE Subscription（原 env MARKET_SUBSCRIPTION_REQUIRED）',
    valueType: 'boolean',
    builtinDefault: false,
    parse: parseBooleanConfigValue,
  },
};

export function isTenantConfigKey(value: unknown): value is TenantConfigKey {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TENANT_CONFIG_SPECS, value);
}

export function tenantConfigSpec<T>(key: TenantConfigKey): TenantConfigSpec<T> {
  const spec = TENANT_CONFIG_SPECS[key];
  if (!spec) throw new TenantConfigError(500, 'TENANT_CONFIG_KEY_UNKNOWN', `unknown tenant config key: ${String(key)}`);
  return spec as unknown as TenantConfigSpec<T>;
}

export interface TenantConfigIgnoredObservation {
  key: TenantConfigKey;
  tenantId: string;
  reason: TenantConfigIgnoredReason;
  /** 触发忽略的原始行值（`TENANT_CONFIG_INVALID` 时存在）。 */
  rawValue?: unknown;
  /** 底层错误消息（`TENANT_CONFIG_UNAVAILABLE` 时存在；已截断）。 */
  errorMessage?: string;
}

export interface ResolveTenantConfigInput<T> {
  db: TenantConfigDb;
  tenantId: string;
  key: TenantConfigKey;
  /** 全局层已解析出的值（对订阅开关即既有 env 语义）。 */
  globalValue: T;
  /** 覆盖值被忽略时的观察钩子（日志/审计）；回调抛错不影响主流程。 */
  onIgnored?: (observation: TenantConfigIgnoredObservation) => void;
}

export interface TenantConfigResolution<T> {
  key: TenantConfigKey;
  tenantId: string;
  /** 最终生效值。 */
  value: T;
  source: TenantConfigSource;
  /** 全局层值（未命中/被忽略时 `value === globalValue`）。 */
  globalValue: T;
  /** 租户层被接受时的值；未命中或被忽略时为 null。 */
  tenantValue: T | null;
  /** 是否存在覆盖行（值为非法时仍为 true）。 */
  overridePresent: boolean;
  /** 覆盖行存在但未生效的原因；正常时为 null。 */
  ignoredReason: TenantConfigIgnoredReason | null;
}

const normalizeTenantId = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function observe<T>(
  resolution: TenantConfigResolution<T>,
  input: ResolveTenantConfigInput<T>,
  extra: { rawValue?: unknown; errorMessage?: string } = {},
): TenantConfigResolution<T> {
  if (!resolution.ignoredReason || !input.onIgnored) return resolution;
  try {
    input.onIgnored({
      key: resolution.key,
      tenantId: resolution.tenantId,
      reason: resolution.ignoredReason,
      ...(extra.rawValue === undefined ? {} : { rawValue: extra.rawValue }),
      ...(extra.errorMessage === undefined ? {} : { errorMessage: extra.errorMessage.slice(0, 200) }),
    });
  } catch {
    // 观察钩子不得影响配置解析/门禁语义。
  }
  return resolution;
}

/**
 * 解析某租户某键的生效值。**永不抛错**（除入参缺失/未知键这类调用方缺陷）。
 *
 * 注意：`globalValue` 会被 spec 再校验一次；若调用方传入无法解析的全局值，
 * 使用 `spec.builtinDefault` 兜底（fail-safe，不把损坏值当开关）。
 */
export async function resolveTenantConfig<T>(input: ResolveTenantConfigInput<T>): Promise<TenantConfigResolution<T>> {
  const spec = tenantConfigSpec<T>(input.key);
  const tenantId = normalizeTenantId(input.tenantId);
  if (!tenantId) throw new TenantConfigError(400, 'TENANT_CONFIG_TENANT_REQUIRED', 'tenantId is required to resolve tenant config');

  const parsedGlobal = spec.parse(input.globalValue);
  const globalValue: T = parsedGlobal === null ? spec.builtinDefault : input.globalValue;
  const fallback: TenantConfigResolution<T> = {
    key: input.key,
    tenantId,
    value: globalValue,
    source: 'global',
    globalValue,
    tenantValue: null,
    overridePresent: false,
    ignoredReason: null,
  };

  let rows: any[];
  try {
    const result = await input.db.query('SELECT value FROM tenant_config WHERE tenant_id=$1 AND config_key=$2', [tenantId, input.key]);
    rows = result?.rows ?? [];
  } catch (error) {
    // 覆盖表不可读（未迁移/DB 抖动）：回落全局层，保持引入覆盖前的行为。
    return observe(
      { ...fallback, ignoredReason: 'TENANT_CONFIG_UNAVAILABLE' },
      input,
      { errorMessage: error instanceof Error ? error.message : String(error) },
    );
  }
  if (!rows.length) return fallback;

  const raw = rows[0]?.value;
  const parsedTenant = spec.parse(raw);
  if (parsedTenant === null) {
    return observe(
      { ...fallback, overridePresent: true, ignoredReason: 'TENANT_CONFIG_INVALID' },
      input,
      { rawValue: raw },
    );
  }
  return { ...fallback, value: parsedTenant, source: 'tenant', tenantValue: parsedTenant, overridePresent: true };
}

export interface PutTenantConfigOverrideInput {
  db: TenantConfigDb;
  tenantId: string;
  key: TenantConfigKey;
  value: unknown;
  updatedBy?: string | null;
  note?: string | null;
}

export interface TenantConfigOverrideRow {
  tenantId: string;
  key: TenantConfigKey;
  value: unknown;
  revision: number;
  updatedAt: string | null;
}

/** 写入/更新一条覆盖（**先校验后写**；非法值 422，不会落库）。 */
export async function putTenantConfigOverride(input: PutTenantConfigOverrideInput): Promise<TenantConfigOverrideRow> {
  const spec = tenantConfigSpec(input.key);
  const tenantId = normalizeTenantId(input.tenantId);
  if (!tenantId) throw new TenantConfigError(400, 'TENANT_CONFIG_TENANT_REQUIRED', 'tenantId is required to write a tenant config override');
  const parsed = spec.parse(input.value);
  if (parsed === null) {
    throw new TenantConfigError(422, 'TENANT_CONFIG_VALUE_INVALID', `value for ${input.key} must be a valid ${spec.valueType}`, {
      key: input.key,
      tenantId,
      expected: spec.valueType,
    });
  }
  const { rows } = await input.db.query(
    `INSERT INTO tenant_config (tenant_id, config_key, value, updated_by, note)
     VALUES ($1, $2, $3::jsonb, $4, $5)
     ON CONFLICT (tenant_id, config_key) DO UPDATE SET
       value = EXCLUDED.value,
       updated_by = EXCLUDED.updated_by,
       note = EXCLUDED.note,
       revision = tenant_config.revision + 1,
       updated_at = now()
     RETURNING tenant_id, config_key, value, revision, updated_at`,
    [tenantId, input.key, JSON.stringify(parsed), input.updatedBy ?? null, input.note ?? null],
  );
  const row = rows[0] ?? {};
  return {
    tenantId: String(row.tenant_id ?? tenantId),
    key: input.key,
    value: row.value ?? parsed,
    revision: Number(row.revision ?? 1),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

/** 删除一条覆盖（回滚路径）；返回是否真的删除了行。 */
export async function deleteTenantConfigOverride(
  db: TenantConfigDb,
  input: { tenantId: string; key: TenantConfigKey },
): Promise<boolean> {
  const tenantId = normalizeTenantId(input.tenantId);
  if (!tenantId) throw new TenantConfigError(400, 'TENANT_CONFIG_TENANT_REQUIRED', 'tenantId is required to delete a tenant config override');
  const { rows } = await db.query(
    'DELETE FROM tenant_config WHERE tenant_id=$1 AND config_key=$2 RETURNING tenant_id',
    [tenantId, input.key],
  );
  return (rows ?? []).length > 0;
}

export interface TenantConfigOverrideView {
  tenantId: string;
  key: string;
  value: unknown;
  revision: number;
  updatedAt: string | null;
  updatedBy: string | null;
  note: string | null;
}

/** 只读列表（运维排查/验收证据用；不参与判定）。 */
export async function listTenantConfigOverrides(
  db: TenantConfigDb,
  input: { tenantId?: string; key?: TenantConfigKey } = {},
): Promise<TenantConfigOverrideView[]> {
  const where: string[] = [];
  const values: unknown[] = [];
  if (input.tenantId) {
    values.push(normalizeTenantId(input.tenantId));
    where.push(`tenant_id=$${values.length}`);
  }
  if (input.key) {
    values.push(input.key);
    where.push(`config_key=$${values.length}`);
  }
  const { rows } = await db.query(
    `SELECT tenant_id, config_key, value, revision, updated_at, updated_by, note
       FROM tenant_config
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY tenant_id, config_key`,
    values,
  );
  return (rows ?? []).map((row: any) => ({
    tenantId: String(row.tenant_id),
    key: String(row.config_key),
    value: row.value,
    revision: Number(row.revision),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
    updatedBy: row.updated_by ?? null,
    note: row.note ?? null,
  }));
}
