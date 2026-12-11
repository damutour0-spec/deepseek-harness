# 0022. 租户级配置覆盖（tenant_config：租户 > 全局 > 内置默认）

- 状态：**accepted（实现/迁移/测试完成；生产未应用、未开启任何门）**
- 日期：2026-12-01
- 决策者：Human（D3 原则确认，2026-11-27：验收租户 tenant-a `required=true`，其他租户/全局不变）；
  Architect / Manager 按 P1-C4a 落地
- 关联：
  - 方案草案：[`docs/ops/d3-acceptance-tenant-config-plan.md`](../ops/d3-acceptance-tenant-config-plan.md)
  - 实现与验证：[`docs/ops/d3-tenant-config-implementation.md`](../ops/d3-tenant-config-implementation.md)
  - 分阶段上下文：[`docs/ops/d2-rit-enforce-staged-plan.md`](../ops/d2-rit-enforce-staged-plan.md)、
    [`docs/ops/p1-rollout-plan-d-d-to-d-j.md`](../ops/p1-rollout-plan-d-d-to-d-j.md) §6（D-I）
  - 现有开关实现：`governance/src/market/subscription.ts`（`market.subscription.required`）
  - 既有权威边界：[ADR-0017](./0017-mkt-sec-run-authority.md)

## 背景

D-I/D3 要求：**验收租户 `tenant-a` 的 `market.subscription.required=true`，其他租户与全局保持现状
（全局 false）**，且不修改生产 `.env.prod`、不在本卡开启任何门。

现有实现（`subscriptionRequiredConfig` / `isSubscriptionRequired`）只有两层：

```
env MARKET_SUBSCRIPTION_REQUIRED（全局 boolean，默认 false）
  + MARKET_SUBSCRIPTION_REQUIRED_TENANTS（全局 true 时的租户收窄名单）
```

它的语义是「全局先开关，再用租户名单**收窄**」：全局 false 时任何租户都不可能为 true。
要表达「仅 tenant-a 为 true、全局 false」只能：

1. 改生产 `.env.prod`（`MARKET_SUBSCRIPTION_REQUIRED=true` + 收窄名单）——本卡被明确禁止，
   且会同时改变「全局未显式设置」这一事实，回滚要改生产 env + 重启；
2. 把租户名单语义改成「名单内强制 true」——会改变既有全局语义（全局 false 时名单内行为变化），
   影响所有已按旧语义配置的环境；
3. **新增租户级覆盖层**：默认无覆盖 → 逐字保持旧语义；只有显式写入覆盖行才改变该租户，
   且不触碰 env / 重启。

D2 也要求先冻结配置键与优先级，避免「全局 false 覆盖租户 true」的歧义。

## 决策

1. **新增配置表 `tenant_config`**（`migration-v64-p1-tenant-config.sql`，expand-only）：
   `(tenant_id, config_key)` 主键、`value JSONB NOT NULL`、`revision/updated_at/updated_by/note`；
   `tenant_id` 外键 → `tenants(id) ON DELETE CASCADE`，另有 `config_key` 索引（跨租户排查用）。
2. **新增通用读取辅助器** `governance/src/config/tenant-config.ts`：
   `resolveTenantConfig(db, { tenantId, key, globalValue, onIgnored })` →
   `{ value, source: 'tenant'|'global', globalValue, tenantValue, overridePresent, ignoredReason }`。
3. **优先级（先命中者生效）**：
   | 顺序 | 层 | 来源 | 说明 |
   |---|---|---|---|
   | 1 | 租户覆盖 | `tenant_config` 行 | 显式 `(tenant, key)`；可 true 也可 false（双向覆盖） |
   | 2 | 全局层 | 调用方解析的既有 env/配置 | 对订阅开关 = `isSubscriptionRequired(tenantId, env)`（含租户收窄） |
   | 3 | 内置默认 | spec 的 `builtinDefault` | 仅全局层也无法解析时兜底（布尔默认 `false`） |
   因此「全局 false」**不能**覆盖「租户 true」；「全局 true」也不会压过「租户 false」。
4. **默认回落**：无覆盖行 → `value === globalValue`、`source='global'`、`overridePresent=false`；
   与引入覆盖层之前的返回值逐字一致。
5. **键登记制**：只允许 `TENANT_CONFIG_SPECS` 里登记过的键（当前仅 `market.subscription.required`），
   未登记键拒绝解析/写入。新增键必须同时补 spec、迁移/文档与测试。
6. **Fail-safe（损坏值）**：覆盖行的值无法被严格解释为该键类型时，**不猜测、不部分采用**：
   忽略该行、回落全局层，并返回 `ignoredReason='TENANT_CONFIG_INVALID'`（`onIgnored` 回调可写日志/审计）。
   覆盖表不可读（迁移未上线、表缺失、DB 抖动）→ 回落全局层 + `TENANT_CONFIG_UNAVAILABLE`。
   **配置解析永不抛错改变既有门禁语义**；只有显式写入非法值才 422。
   - 方向性说明：本键的 fail-safe 是「回落既有全局语义」，而不是「一律 fail-closed」。
     理由：覆盖层是既有行为之上的**收窄/放大补丁**，坏补丁应退化为无补丁；若坏行被当成
     true 会把无关租户的会话创建全部拒掉（可用性事故），被当成 false 则只会维持现状。
     拒绝语义仍由全局开关与 Grant/PDP 决定，覆盖层不新增拒绝能力。
7. **写入路径**：只提供经校验的领域 helper（`putTenantConfigOverride` / `deleteTenantConfigOverride`），
   本卡**不新增 HTTP 管理接口**；生产写入走受控运维 SQL（见实现文档 §5），另行授权。
8. **不缓存**：每次判定一次主键查询；不在本卡引入缓存，避免读旧值把安全门打开。
9. **既有全局语义不变**：`subscriptionRequiredConfig` / `isSubscriptionRequired` 的签名与结果不变；
   `assertSubscriptionForSession` 改为「先解析（租户 > 全局）再判定」，未命中覆盖时的订阅门结果不变。
10. **回滚**：`DELETE` 单条覆盖 → 该租户立即回落到全局层；整层回滚 → `DROP TABLE tenant_config`
    （代码在表缺失时自动回落全局层，因此**代码回滚与数据回滚可分开**）。

## 键与作用域（当前）

| 键 | 类型 | 内置默认 | 全局层 | 说明 |
|---|---|---|---|---|
| `market.subscription.required` | boolean | `false` | `MARKET_SUBSCRIPTION_REQUIRED`（默认 false）+ `MARKET_SUBSCRIPTION_REQUIRED_TENANTS`（收窄） | S2 会话检查点：Grant 之后要求 ACTIVE 且在窗口内的 Subscription |

不在本 ADR 内：`RUNTIME_IDENTITY_MODE`（D2）等后续键。它们复用同一张表与同一解析器，
但**必须**按 §5 的键登记流程单独评审，不得在未登记前直接写库生效。

## 备选方案（未采用）

| 方案 | 未采用原因 |
|---|---|
| 扩容 env（全局 true + 租户名单） | 需要改生产 `.env.prod` 并重启；本卡明确禁止；且全局事实被改写，回滚成本高 |
| 把租户名单改成「强制 true」 | 改变既有全局语义（全局 false 时名单内行为变化），影响所有旧环境；与「不改全局语义」冲突 |
| 每键一列（`tenant_config.market_subscription_required`） | 新键要 DDL；类型/校验分散；无法泛化到 D2 等后续键 |
| JSON 配置文件挂载 | 需要新挂载与热加载/重启语义，且与 DB 权威事实分离；回滚需改文件 |
| 进程内缓存覆盖值 | 覆盖变更后存在读旧值窗口；本卡优先正确性，性能由主键查询兜底 |

## 后果

**正面**

- D3 可用一行数据表达「仅 tenant-a `required=true`」，全局 env 与其它租户零改动。
- 无覆盖行时行为与引入前逐字一致（默认回落），可安全滚动部署（先代码后迁移）。
- 损坏值/表缺失都有确定、可观测的降级（`ignoredReason`），不会把门禁打挂或误开。
- 覆盖层是通用的：D2 的按租户 enforce 可复用同一表与解析器（需另立键登记与测试）。

**负面 / 约束**

- 每次订阅门判定多一次 `tenant_config` 主键查询（未命中覆盖时也查）。索引主键查找，成本可控；
  如后续成为热点，另立缓存卡（需明确失效语义）。
- 覆盖写入目前无 HTTP 管理面，依赖受控运维 SQL；误写坏值会被 fail-safe 忽略但不会自动告警，
  需运维通过 `listTenantConfigOverrides` / 审计查询发现。
- 覆盖值不参与 `configIgnoredReason` 的审计落库（当前只进入 gate 结果与拒绝详情）；
  生产审计接线属后续卡。
- 本 ADR 只定义配置优先级，**不构成生产启用授权**：tenant-a 的覆盖行、D2/D3 的切换仍需
  Human 授权与独立验证。

## 验收映射

| 验收点 | 证据 |
|---|---|
| 优先级 租户 > 全局（双向） | `governance/test/tenant-config.test.mjs`；`p1-d3-tenant-config-gate.test.mjs` D3-AC2/AC4 |
| 默认回落全局 / 无覆盖 / 其他租户不变 | D3-AC1、AC3、AC5；纯测「无覆盖行」「租户隔离」 |
| 损坏值 fail-safe | 纯测「损坏覆盖值…」；D3-AC6/AC6b/AC6c |
| 不改变现有全局语义 | `p1-mkt-subscription.test.mjs` 15/15；D3-AC1/AC1b/AC5 |
| 迁移可重放 / 表结构 | D3-AC8 |
| 回滚 | D3-AC7（删覆盖回落）+ §决策 10（删表可独立回滚） |
