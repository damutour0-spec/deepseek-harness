# EAAGP-003 S2：路由级 PEP（registry → PDP Principal/Decision）

- 日期：2026-11-18
- 切片：EAAGP-003 S2（[`implementation-slices.md`](../../.tasks/review/EAAGP-003/implementation-slices.md) §4）
- 决策依据：[`s0-contract-route-decision.md`](../../.tasks/review/EAAGP-003/s0-contract-route-decision.md)
  D-02／D-04／D-05／D-07、`architecture-design-package.md` §4.2／§4.3／§6.3
- 范围：`governance/src` + `governance/test` + 本文档；无契约正文修改、未 commit/push
- 状态：敏感路由的 PEP 接线（shadow 默认、逐路由 enforce）已交付；AST/RBR 全路由 Resolver、Decision 缓存、
  启动时“漏配 security 即失败”的生产强制门禁仍按 NOT RUN 保留

## 1. 组件与数据流

```text
req.auth（index.ts onRequest 已认证）
   ↓
route-security.ts registry（method+routeTemplate → entry）
   ↓  security.action / security.resourceResolver / tenantScope / audit
pep.ts evaluateRoutePep
   ├─ buildPrincipal(req.auth)            ← pdp.ts（身份只取认证上下文）
   ├─ checkRouteCaller(entry.security)    ← 旧调用者策略（shadow 对比基线）
   └─ evaluateDecision(pool, principal)   ← pdp.ts（deny 优先、policyDigest、obligations）
   ↓
shadow：只写 authorization_decisions + 差异日志，不改变准入
enforce：DENY → denyRoute（authz_log + 统一错误码）；PERMIT → Decision 落库失败即 503
```

新增 `governance/src/pep.ts`：

| 导出 | 作用 |
|---|---|
| `pepMode()` / `pepModeForRoute()` | `AUTHZ_PEP_MODE=off|shadow|enforce`（默认 shadow）；`AUTHZ_PEP_ENFORCE_ROUTES` / `AUTHZ_PEP_SHADOW_ROUTES` 逐路由灰度 |
| `evaluateRoutePep()` | 一次路由求值：Principal、Resource、Decision、旧策略结果与 diff；PDP 存储失败收敛为 failure |
| `recordRouteDecision()` | 写 `authorization_decisions`；`environment` 记录 `pepMode/routeId/enforced/legacy/diff` |
| `denialFromPep()` | 把失败/DENY 投影为 401／403／503 |
| `assertRouteSecurityRegistry()` | 启动门禁：Action 已注册且非 deprecated、Resolver 存在、id/path 无重复 |
| `registerRoutePep()` | 全局 `preHandler`；`index.ts` 在模块挂载前注册（Fastify hook 只对之后注册的路由生效） |

## 2. 模式语义（shadow → enforce）

| 模式 | 旧守卫 | PDP | 准入 | Decision 证据 |
|---|---|---|---|---|
| `shadow`（默认） | 生效 | 并行计算 | **只由旧守卫决定**；shadow PERMIT 不放行 | `authorization_decisions`（best-effort） |
| `enforce` | 仍生效（第二道 fail-closed） | 权威 | PDP 必须 PERMIT；PDP DENY → 403 | 落库失败 → 503 |
| `off` | 生效 | 不求值 | 旧口径 | 无 |

- 本阶段 enforce **保留** handler 内既有守卫（`authorizeRouteOrDeny`、SEC 专用 PEP），因此 enforce 只会更严，
  不会把 legacy 已拒绝的请求放行；旧守卫移除属 S7 旧写禁用波次。
- `AUTH_DISABLED=true` 跳过 PEP（dev 身份由 `index.ts` 注入，`production-config.ts` 禁止生产启用），
  与 `route-security.ts` 既有口径一致。
- 非法 `AUTHZ_PEP_MODE` 回退 `shadow`（不能因拼写错误静默关闭记录）；`AUTHZ_PEP_ENFORCE_ROUTES` 非空的
  路由白名单用于逐域 enforce。

## 3. 覆盖范围

registry 中带 canonical `action` 的敏感路由全部进入 PEP：

| family | 路由 | Action 示例 |
|---|---|---|
| auth | `/auth/me`、`/auth/tenants`、成员 PUT/DELETE、`/auth/sync`、`/auth/revoke`、`/auth/sync-runs` | `sec.membership.*`、`sec.identity.sync`、`sec.audit.read` |
| roles | `POST /roles/assign`、`GET /roles/:user` | `sec.role.grant`、`sec.membership.read` |
| audit | `GET /audit/events`、`GET /audit/authz` | `sec.audit.read` |
| policy | `POST /policy`、`GET/POST /authz/check`（无 action，由 policy.ts 自身 PEP 处理） | `sec.policy.write` |
| approvals | 创建／列表／sweep／详情／nonce／decide／withdraw | `sec.approval.*` |
| resource-revocation | 申请／列表／详情／decide／break-glass／post-review／安全事件 | `sec.resourcerevocation.*` / `mkt.resource.revoke` |

`/authz/check` 的 Action 由调用方自报，registry 不声明 `action`；D-05 的注册强制在 `policy.ts` 内执行（见 §4）。

## 4. `/authz/check`：D-05 自 S2 起默认强制

- 新增 `authzActionRegistryMode()`：**默认 `enforce`**；
  - `AUTHZ_ACTION_REGISTRY_SHADOW=true` 或 `AUTHZ_ACTION_REGISTRY_ENFORCE=false` → `shadow`（灰度回退）；
  - 其他（含非法值）→ `enforce`（fail-closed，拼写错误不能静默放宽）。
- `enforce`：未注册 403 `ACTION_NOT_REGISTERED`；歧义别名 403 `ACTION_ALIAS_AMBIGUOUS`；
  审计仍写真实原因（`actionRegistry.state` / `reasonCode`）。
- `shadow`：只把 `actionRegistry` 写入响应与审计，求值口径不变。
- 唯一 canonical（含别名归一）仍只写 canonical 到 `authz_log` / `authorization_decisions`（D-07）。

## 5. 状态词表与错误码（D-02 / D-04）

| 决策 | 交付位置 | 本卡动作 |
|---|---|---|
| D-02 审批 8 态（`PENDING/APPROVED/CONSUMED/REJECTED/EXPIRED/REVOKED/STALE/SUPERSEDED`；`INVALIDATED→STALE`、`WITHDRAWN→REVOKED`；`UNKNOWN` 只读） | `sec-approval-kinds.ts`、`migration-v34-sec-approval-status.sql` | 已由 73a2dd9 交付；本卡新增词表/映射回归断言，未改契约 |
| D-04 目标错误码 + 边界映射 | `error-codes.ts`；`denyRoute` / `denyAuthzCheck` | 已由 73a2dd9 交付；PEP 拒绝复用 `boundaryErrorCode`（默认 legacy，`SEC_ERROR_CODE_CONTRACT=target` 切换） |

## 6. 启动门禁与测试

`assertRouteSecurityRegistry()` 在 `index.ts` 启动时执行；以下任一情况直接启动失败：

- Action 未注册或已 `deprecated`；
- 声明 action 但缺 `resourceResolver`，或 Resolver 键不存在；
- route id / method+path 重复。

测试（E0，Fastify inject + 内存池，不启动 HTTP 端口）：

`governance/test/route-pep.test.mjs`（10 项）：

1. 启动门禁通过；未注册 Action／未知 Resolver／重复 id 直接失败；
2. 模式解析：默认 shadow、全局 enforce、路由白名单、shadow 白名单优先、非法值回退；
3. shadow：旧允许 + PDP DENY → 200 且只记录 `PDP_STRICTER`；
4. shadow：旧拒绝 + PDP PERMIT → 仍 403，记录 `PDP_LOOSER`（shadow PERMIT 不放行）；
5. enforce：PDP DENY → 403 `ACTION_DENIED` + 拒绝审计，无 PERMIT Decision；
6. enforce：PDP PERMIT + 旧允许 → 200，Decision `enforced=true` / `diff=MATCH`；
7. enforce：PDP 存储不可用 → 503 `AUTHORIZATION_UNAVAILABLE`；
8. enforce：Decision 审计写失败 → 503（不执行 handler）；
9. `AUTH_DISABLED=true` 跳过 PEP；
10. `/authz/check` 无 canonical Action，不进入 route PEP。

相关回归：`sec-pdp-idempotency.test.mjs`（D-05 默认 enforce / 显式 shadow）、`sec-action-registry.test.mjs`
（D-02 词表、D-04 错误码、D-05 模式）、`route-security-registry.test.mjs`、`route-security-high-risk.test.mjs`、
`route-security-tenant-scope.test.mjs` 全部 PASS（安全单测合计 45/45）。

全量（2026-11-18，`--test-concurrency=1`，workdir `governance`）：

- **tests 648 / pass 648 / fail 0，exit 0**（日志 `governance/.tmp/s2-full-test-fresh-20261118.log`）；
- 首次全量曾因同工作区其它任务并发跑测试出现 `skill-manifest-pg` 端口竞争（`could not bind ... 55441`），
  该文件单独重跑 6/6 PASS；最终全量无失败。

## 7. NOT RUN / 遗留

| 项 | 状态 | 原因 |
|---|---|---|
| AST／RBR 全路由 `security` 元数据 + 域 Resolver（`AssetVersion→Asset`、`RolePackage→Role` 等） | **NOT RUN** | S2 的 DB/Resolver 回填子项；本卡只接线 registry 已有的敏感路由 |
| shadow→enforce 的逐路由差异报表（负责人、p95/p99、查询计划） | **NOT RUN** | 需要真实流量与观测系统；本卡只落 `authorization_decisions.environment` 证据 |
| Decision 缓存（`cacheKey/cacheExpiresAt`、撤权 TTL） | **NOT RUN** | `pdp.ts` 一期边界仍为 null；H-SEC-06 参数未落到实现 |
| 移除 legacy 守卫（PEP 成为唯一准入） | **NOT RUN / 属 S7** | 本阶段保留为第二道 fail-closed |
| 生产“漏配 security 启动失败”的覆盖统计 | **部分** | 门禁已对 registry 内条目生效；357 条业务路由尚未全部登记，未做全量扫描 |
| E2／E3（真实企业微信、mTLS、生产库） | **NOT RUN** | 外部环境与责任人未提供 |
| Console／浏览器 | **NOT RUN** | 无 UI 改动 |

## 8. 回滚

1. 删除 `index.ts` 的 `assertRouteSecurityRegistry()` / `registerRoutePep()` 调用（或设 `AUTHZ_PEP_MODE=off`）；
2. 回退 `pep.ts`、`policy.ts` 的 D-05 默认值（显式设 `AUTHZ_ACTION_REGISTRY_SHADOW=true` 即可回到 S0 shadow 口径）；
3. 不删除 `authorization_decisions` 中的 shadow 证据；不回退认证与既有 handler 守卫。
