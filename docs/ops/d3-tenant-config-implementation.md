# D3：租户级配置覆盖 —— 实现与验证记录（P1-C4a）

- 日期：2026-12-01
- 状态：**代码 + 迁移 + 测试 + 文档完成；生产未应用（NOT RUN）、未开启任何门、未修改 `.env.prod`**
- 决策：Human D3（2026-11-27，「验收租户 tenant-a required=true，其他不变；确认优先级/影响后执行」）
- ADR：[`docs/adr/0022-tenant-config-override.md`](../adr/0022-tenant-config-override.md)
- 方案草案：[`docs/ops/d3-acceptance-tenant-config-plan.md`](./d3-acceptance-tenant-config-plan.md)
- 键：`market.subscription.required`（D-I / S2 会话检查点）

> 本卡只交付「能力」。tenant-a 的覆盖行、`required` 的开启、生产迁移应用均属**生产配置变更**，
> 需 Human 另行授权，本文 §5 的步骤为**待执行清单**，本次没有执行任何一条。

## 1. 交付结论

| 项 | 结果 |
|---|---|
| 租户级覆盖机制 | ✅ `tenant_config` 表 + `resolveTenantConfig` 解析器（租户 > 全局 > 内置默认） |
| tenant-a `required=true` 可表达 | ✅ 一行覆盖即可，**不需要**改全局 env / `.env.prod` |
| 其他租户 / 无覆盖 | ✅ 回落全局层，返回 `source='global'`，与引入前逐字一致 |
| 损坏值 | ✅ 忽略并回落全局层（`TENANT_CONFIG_INVALID`），不抛错、不误开/误关 |
| 覆盖表不可读（先代码后迁移） | ✅ 回落全局层（`TENANT_CONFIG_UNAVAILABLE`） |
| 迁移 | ✅ `migration-v64-p1-tenant-config.sql`，expand-only、可重放；只建表不写数据 |
| 单测 / 集成测试 | ✅ 16 + 12 全绿（见 §6） |
| 现有全局语义回归 | ✅ `p1-mkt-subscription` 15/15；`deliv-session-e2` 10/10 |
| 生产变更 | ⛔ **NOT RUN**（未迁移、未写覆盖行、未开 required、未改 `.env.prod`） |

## 2. 现状与差距（实现前）

`governance/src/market/subscription.ts` 的既有两层语义：

```
required(tenant) = env MARKET_SUBSCRIPTION_REQUIRED
                     ? (MARKET_SUBSCRIPTION_REQUIRED_TENANTS 为空 || 名单含该租户)
                     : false
```

- 全局 `false` 时**不可能**让某个租户为 `true`；
- 要仅对 tenant-a 开启，只能改 `.env.prod` 为 `true` + 收窄名单——被本卡明确禁止；
- 把名单语义改为「名单内强制 true」会改变既有全局语义（旧环境下名单内行为变化）。

差距：缺少「租户层 > 全局层」的覆盖事实，以及一个可复用的读取辅助器（D2 后续键也要复用）。

## 3. 设计

### 3.1 配置表（`governance/db/migration-v64-p1-tenant-config.sql`）

```sql
CREATE TABLE IF NOT EXISTS tenant_config (
  tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  config_key  TEXT NOT NULL,
  value       JSONB NOT NULL,
  revision    INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  TEXT,
  note        TEXT,
  PRIMARY KEY (tenant_id, config_key)
);
CREATE INDEX IF NOT EXISTS tenant_config_key_idx ON tenant_config (config_key);
```

- 一行 = 某租户对某个**已登记键**的显式覆盖；无行 = 回落全局层。
- `revision` 每次 `ON CONFLICT DO UPDATE` 自增，作为「覆盖被改过几次」的运维证据。
- 迁移只建表：**不插入任何租户行**、不改 env、不改既有默认值。

### 3.2 读取辅助器（`governance/src/config/tenant-config.ts`）

```ts
resolveTenantConfig(db, { tenantId, key, globalValue, onIgnored })
  -> { value, source: 'tenant' | 'global', globalValue, tenantValue,
       overridePresent, ignoredReason }
```

- 只接受 `TENANT_CONFIG_SPECS` 中登记的键（当前仅 `market.subscription.required`）；
- 值是 JSONB，由 spec 的 `parse` **严格解析**（boolean / 既有 env 词表 `true/1/on/yes`、
  `false/0/off/no`、数字 `1/0`；其余一律非法）；
- 写入走 `putTenantConfigOverride`（写前校验，非法 422 不落库）/
  `deleteTenantConfigOverride` / `listTenantConfigOverrides`（只读排查）。

### 3.3 优先级与默认

| 顺序 | 层 | 来源 | 无该层时 |
|---|---|---|---|
| 1 | **租户覆盖** | `tenant_config(tenant_id, config_key)` | 落到第 2 层 |
| 2 | **全局层** | 既有 env 解析（`isSubscriptionRequired(tenantId, env)`） | 落到第 3 层 |
| 3 | **内置默认** | spec `builtinDefault`（本键 `false`） | — |

关键断言：

- tenant-a 覆盖 `true` + 全局 `false` → tenant-a **true**（D3 核心）；
- tenant-a 覆盖 `false` + 全局 `true` → tenant-a **false**（优先级双向，不是单向升级）；
- tenant-b 无覆盖 → 全局值；tenant-a 的覆盖**不外溢**。

### 3.4 会话检查点接线

`assertSubscriptionForSession`（`governance/src/market/subscription.ts`）：

```
resolved = resolveSubscriptionRequired(db, tenantId, env)   // 租户 > 全局 > 默认
if (!resolved.required) return { required:false, subscription:null,
                                 configSource, configIgnoredReason }
// 否则沿用原查询/拒绝语义；错误 details 增补
// configSource / configGlobalRequired /（必要时）configIgnoredReason
```

- `SubscriptionGate` 新增 `configSource` / `configIgnoredReason`（附加字段，不改既有字段）；
- 拒绝语义（`SESSION_SUBSCRIPTION_REQUIRED` / `SESSION_SUBSCRIPTION_INACTIVE` /
  `SUBSCRIPTION_GRANT_MISMATCH`）与查询顺序不变；
- 未命中覆盖行时只多一次 `tenant_config` 主键查询，不查订阅表（`required=false` 分支）。

### 3.5 Fail-safe 语义（明确选择）

| 情形 | 行为 | 原因码 |
|---|---|---|
| 覆盖值无法解析（对象/数组/未知字符串/其它数字） | 忽略覆盖，回落全局层 | `TENANT_CONFIG_INVALID` |
| 覆盖行存在但值为 `null`（不应出现） | 同上 | `TENANT_CONFIG_INVALID` |
| 覆盖表不可读（未迁移/表缺失/DB 抖动） | 回落全局层 | `TENANT_CONFIG_UNAVAILABLE` |
| 调用方 `globalValue` 无法解析 | 内置默认兜底 | （不改变既有全局语义） |
| 显式写入非法值 | 422 `TENANT_CONFIG_VALUE_INVALID`，不落库 | — |

说明：本键的 fail-safe 方向是「退化为无覆盖（既有全局语义）」，不是「一律 fail-closed」。
坏补丁被当成 `true` 会误拒其他租户的会话创建（可用性事故）；被当成 `false` 只维持现状。
覆盖层不新增拒绝能力，拒绝仍由全局开关 + Grant/PDP 决定。

### 3.6 明确不改变 / 不做

- 不改 `subscriptionRequiredConfig` / `isSubscriptionRequired` 的签名与结果；
- 不改 P0/P1 任何既有 schema、表、列、数据；不新增 HTTP 路由；
- 不缓存覆盖值（避免读旧值打开安全门）；
- 不在本卡启用 `required`、不写生产覆盖行、不改 `.env.prod`、不部署生产；
- 不把 `RUNTIME_IDENTITY_MODE`（D2）纳入本卡；D2 复用同表时需单独键登记与测试。

## 4. 变更文件

| 文件 | 类型 | 说明 |
|---|---|---|
| `governance/src/config/tenant-config.ts` | 新增 | 键登记、严格解析、`resolveTenantConfig`、写入/删除/列表 helper、`TenantConfigError` |
| `governance/db/migration-v64-p1-tenant-config.sql` | 新增 | `tenant_config` 表 + `config_key` 索引（expand-only，只建表） |
| `governance/db/migrations.mjs` | 修改 | 在 v63 之后登记 v64 |
| `governance/src/market/subscription.ts` | 修改 | `resolveSubscriptionRequired`；`assertSubscriptionForSession` 接入覆盖层；gate/错误详情加配置来源 |
| `governance/src/delivery/session-store.ts` | 修改 | 仅注释：S2 检查点现在为「租户覆盖 > 全局 env > 默认」 |
| `governance/test/tenant-config.test.mjs` | 新增 | 16 个纯函数用例（优先级/隔离/损坏值/写入校验/回滚） |
| `governance/test/p1-d3-tenant-config-gate.test.mjs` | 新增 | 12 个真实 PostgreSQL 集成用例（含迁移结构、Session 创建路径、回滚、表缺失降级） |
| `docs/adr/0022-tenant-config-override.md` | 新增 | 优先级/默认/回滚/兼容/fail-safe 决策 |
| `docs/adr/README.md` | 修改 | ADR 索引登记 0022 |
| `docs/ops/d3-acceptance-tenant-config-plan.md` | 修改 | 状态更新为「实现完成；生产未应用」，链接本文件 |
| `docs/ops/README.md` | 修改 | Ops 索引登记本文件 |

## 5. 生产应用与回滚（**NOT RUN，需另行授权**）

> 下列步骤本次**一条都没有执行**。执行前需 Human 批准变更窗口、备份与回滚责任人。

### 5.1 应用顺序（expand-only，可先代码后数据）

1. 备份：`.env.prod` sha256 + `pg_dump` 基线（按现有部署 runbook）；
2. 部署含 v64 的 governance（`npm run migrate` 应用 v64；只建表，不影响既有读写）；
3. 冒烟：`healthz=200`、`SELECT to_regclass('public.tenant_config')`、`tenant_config` 行数 = 0；
4. 写入验收租户覆盖（**这一步才改变行为**，需单独确认）：

```sql
INSERT INTO tenant_config (tenant_id, config_key, value, updated_by, note)
VALUES ('tenant-a', 'market.subscription.required', 'true'::jsonb, 'd3-ops', 'D3 acceptance: tenant-a required=true')
ON CONFLICT (tenant_id, config_key) DO UPDATE
   SET value = EXCLUDED.value,
       updated_by = EXCLUDED.updated_by,
       note = EXCLUDED.note,
       revision = tenant_config.revision + 1,
       updated_at = now();
```

5. 验证（§5.2）；全局仍为 `MARKET_SUBSCRIPTION_REQUIRED=false`（未设置 = false），其他租户不变。

### 5.2 验收断言（tenant-a required=true）

| # | 断言 | 期望 | 证据 |
|---|---|---|---|
| 1 | tenant-a 无 ACTIVE Subscription → 创建 Session | 403 `SESSION_SUBSCRIPTION_REQUIRED`，详情 `configSource='tenant'`、`configGlobalRequired=false` | 响应 + 审计 |
| 2 | tenant-b（或其他租户）同样条件 | 行为与变更前一致（不因 tenant-a 覆盖被拒） | 对照 |
| 3 | tenant-a 有 ACTIVE Subscription | 通过订阅门，继续 Release/PDP | 响应 |
| 4 | 全局 `required` 仍为 false | env / `.env.prod` 未变（sha256 对照） | 变更记录 |
| 5 | 历史 Session / TaskRun | 不回溯、不误伤（覆盖只影响新会话检查点） | 抽样 |
| 6 | 覆盖行可查 | `SELECT * FROM tenant_config WHERE tenant_id='tenant-a'`：`value=true`、`revision` 递增 | SQL |

### 5.3 回滚

| 层级 | 操作 | 效果 |
|---|---|---|
| 单租户（首选） | `DELETE FROM tenant_config WHERE tenant_id='tenant-a' AND config_key='market.subscription.required';` | tenant-a 立即回落全局 false，无需重启 |
| 整层数据 | `DROP TABLE tenant_config;` | 所有租户回落全局层；代码在表缺失时自动降级（`TENANT_CONFIG_UNAVAILABLE`） |
| 代码 | 回滚到不含 v64 的版本 | 旧代码不读取该表；表可保留（无副作用）或按上表删除 |

回滚验证：重复 §5.2 第 1/2 条，确认 tenant-a 恢复「不强制订阅」。

## 6. 测试与证据

环境：Windows + Node `C:\Program Files\nodejs\node.exe`；`governance/`；embedded PostgreSQL 18.4；
所有集成用例按 `db/migrations.mjs` 全量真实迁移（含 v64），不使用手写建表 SQL 代替迁移。

```powershell
cd governance
& "C:\Program Files\nodejs\node.exe" node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/tenant-config.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-d3-tenant-config-gate.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-mkt-subscription.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/deliv-session-e2.test.mjs
```

| 命令 | 结果 |
|---|---|
| `tsc --noEmit` | ✅ exit 0 |
| `tenant-config.test.mjs` | ✅ **16/16 pass**（优先级双向、租户隔离、无覆盖、损坏值、表不可读、写入校验、revision、删除回滚、列表） |
| `p1-d3-tenant-config-gate.test.mjs` | ✅ **12/12 pass**（v64 登记与表结构、无覆盖/全局 false、全局 true 回归、tenant-a 覆盖 true 拒绝 Session、订阅 ACTIVE 放行、tenant-b 隔离、优先级双向、损坏值 fail-safe ×2、删除回滚、表缺失降级） |
| `p1-mkt-subscription.test.mjs` | ✅ **15/15 pass**（既有全局语义 + 租户收窄回归） |
| `deliv-session-e2.test.mjs` | ✅ **10/10 pass**（createSession 全链路未被配置查询破坏） |

### 6.1 已知的基线失败（与本次变更无关）

`governance/test/p1-mkt-application.test.mjs` 在**未应用本次改动的 HEAD（c274b52）**上同样失败：
`APPLICATION_ALREADY_GRANTED …` 用例在 `activate` 时得到
`409 GRANT_CONCURRENT_STATE: approval status PENDING does not allow activation`。
本卡已用「暂存改动 → 在基线复跑」验证该失败为**既有问题**（基线同样失败），
未在本卡范围内修复；记录于此，避免被误读为本卡回归。

### 6.2 覆盖矩阵

| 用例 | tenant-a | tenant-b | 全局 env | 期望 tenant-a | 期望 tenant-b |
|---|---|---|---|---|---|
| 无覆盖 | — | — | false（默认） | false / global | false / global |
| 无覆盖 | — | — | true | true / global | true / global |
| D3 目标 | override true | — | false | **true / tenant** | false / global |
| 优先级反向 | override false | — | true | **false / tenant** | true / global |
| 损坏值 | `{"required":true}` | — | false | false / global + INVALID | false / global |
| 表缺失 | 任意 | — | false | false / global + UNAVAILABLE | 同左 |

## 7. 兼容性

| 场景 | 行为 |
|---|---|
| 未应用 v64（表缺失）就部署新代码 | 读覆盖表失败被捕获 → 回落全局层；会话创建不受影响（`TENANT_CONFIG_UNAVAILABLE`） |
| 先应用 v64、未写任何覆盖行 | 所有租户 → 全局层；与变更前逐字一致 |
| 旧代码 + 已存在的 v64 表 | 旧代码不读该表；表闲置，无副作用 |
| 回滚代码但保留表/覆盖行 | 旧代码忽略表；行为回到全局层（与删除覆盖一致） |
| 覆盖行被误写坏值 | fail-safe 回落全局层，不改变既有判定 |

## 8. 未覆盖 / 剩余风险

- **NOT RUN**：生产迁移、tenant-a 覆盖写入、`required` 开启、`/api/v1/market/sessions` HTTP 全链路
  （本次用 `createSession` 领域层 + 真实 DB 验证 S2 检查点；HTTP 层不在本卡改动范围）；
- 覆盖写入无 HTTP 管理面与审批流：当前依赖受控运维 SQL；后续若开管理 API，需补路由安全登记与审计；
- 配置解析结果未写入 `authorization_decisions` 审计（仅进入 gate/拒绝详情）；
  「审计含 tenant + reason」的生产证据需在 §5 应用时随会话审计一起采集（后续卡）；
- 每次判定多一次 `tenant_config` 主键查询：未做性能压测（数据量 = 租户数 × 键数，量级极小）；
- `market.subscription.required` 的既有「租户收窄名单」语义保留；覆盖层与名单同时存在时，
  **覆盖层优先**（已在用例中固化）；
- D2 的 `RUNTIME_IDENTITY_MODE` 未纳入：复用同表/同解析器前需单独键登记、契约与测试。

## 9. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-01 | 首版：v64 `tenant_config` + `resolveTenantConfig` + `market.subscription.required` 接线；16 + 12 测试全绿；ADR-0022；生产 NOT APPLIED |
