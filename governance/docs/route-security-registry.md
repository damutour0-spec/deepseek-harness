# 路由安全注册表与高危路由调用者校验（EAAGP-003 S0 硬化卡）

- 日期：2026-11-17
- 来源：EAAGP-003 S0 [`s0-contract-route-decision.md`](../../.tasks/review/EAAGP-003/s0-contract-route-decision.md) §2（357 条业务路由、0 条 security 元数据、6 条高危路由无调用者校验）
- 范围：`governance/src` + `governance/test`；无 Migration、无契约正文修改、未 commit/push
- 状态：6 条高危路由已接线；其余敏感路由仅登记（`declared`/`global-auth`），**不等于**已接入 PDP

## 1. 新增模块

`governance/src/route-security.ts`：

- **可枚举注册表**：`ROUTE_SECURITY`（按键引用）与 `ROUTE_SECURITY_REGISTRY`（数组，保持声明顺序）。
  每条 `RouteSecurityEntry`：

  ```ts
  {
    id: string;                 // 稳定键，例如 'auth.sync'
    family: 'auth' | 'roles' | 'audit' | 'policy' | 'approvals' | 'resource-revocation';
    method: HttpMethod;
    path: string;               // Fastify 路由模板，与 routeOptions.url 一致
    security: {
      principal: 'human' | 'node' | 'service' | 'runtime' | 'human-or-node' | 'any';
      caller: 'public' | 'authenticated' | 'platform-admin' | 'audit-reader'
            | 'self-or-platform-admin' | 'tenant-admin' | 'sec-service';
      action?: CanonicalAction; // action-registry.json 的 canonical 值
      resourceResolver?: string; // ROUTE_RESOURCE_RESOLVERS 的键
      tenantScope: 'none' | 'caller' | 'resource' | 'selected-for-create';
      audit: 'none' | 'metadata' | 'sensitive' | 'export';
      enforcement: 'route-guard' | 'global-auth' | 'declared';
      pep?: string;             // 既有专用守卫名，便于 S2 逐条替换
      idempotency?: 'required' | 'optional' | 'none';
      approval?: string;
      lease?: string;
    }
  }
  ```

- **执行点口径**（防止把「登记」误报为「enforce」）：
  - `route-guard`：路由 handler 内有专用守卫（本卡新增 `authorizeRouteOrDeny`，或既有 SEC / TC-SEC-06 / TC-SEC-07 / PDP 守卫）；
  - `global-auth`：目前仅靠 `index.ts onRequest` 认证；
  - `declared`：仅登记，供 S2 PDP 接线。
- **统一 helper**：
  - `checkRouteCaller()`：纯函数，返回 `{ status, code, message } | null`，fail-closed；
  - `authorizeRouteOrDeny()`：写拒绝审计 + 发送统一错误响应；
  - `auditRouteAllow()`：写 allow 审计，返回 `false` 时调用方必须 503 且不得执行高风险副作用；
  - `denyRoute()`：拒绝审计（best-effort）+ 统一错误响应；
  - `parseBoundedLimit()`、`routeActor()`、`routeRequestId()`、`resolveRouteResource()`。
- **拒绝码**对齐目标契约（`architecture-design-package.md` §6.2）：
  401 `AUTHENTICATION_REQUIRED`、403 `ACTION_DENIED`、403 `TENANT_MEMBERSHIP_REQUIRED`、
  404 `RESOURCE_NOT_FOUND`、503 `AUTHORIZATION_UNAVAILABLE`；
  查询参数使用域内既有命名风格：`AUDIT_QUERY_INVALID`、`SYNC_RUNS_QUERY_INVALID`、
  `AUTH_SYNC_INVALID`、`AUTH_REVOKE_INVALID`。

## 2. 6 条高危路由修法（已接线）

| 路由 | 调用者 | 目标 / 参数校验 | 审计 | 实现位置 |
|---|---|---|---|---|
| `POST /auth/sync` | 平台管理员（human，`admin`） | body 必须为 JSON 对象；`userids` 若存在必须是非空字符串数组 | allow + deny 写 `authz_log`（`sec.identity.sync`）；allow 审计失败 503，不启动同步 | `auth.ts` |
| `POST /auth/revoke` | 平台管理员（human） | 目标用户必须存在且 `status='active'`，否则 404 `RESOURCE_NOT_FOUND`；缺 `userId` 400 | allow + deny 写 `authz_log`（`sec.identity.sync`）；allow 审计失败 503，不执行吊销 | `auth.ts` |
| `GET /roles/:user` | 平台管理员或**本人**（其余 403，先于目标查询） | 授权通过后才查用户；目标不存在/非 active → 404（不向无权调用者泄露存在性） | deny 写 `authz_log`（`sec.membership.read`） | `policy.ts` |
| `GET /auth/sync-runs` | 平台管理员（human） | `limit` 1..500（缺省 50），非法 400 `SYNC_RUNS_QUERY_INVALID` | deny 审计 | `auth.ts` |
| `GET /audit/events` | 平台管理员**或审计角色**（`admin` / `auditor`） | `since` ISO-8601、`limit` 1..5000（缺省 500），非法 400 `AUDIT_QUERY_INVALID` | deny 审计 | `audit.ts` |
| `GET /audit/authz` | 平台管理员或审计角色 | 同上 | deny 审计 | `audit.ts` |

补充：node / service 身份不能调用上述 human 路由（403 `ACTION_DENIED`）。

## 3. `requireTenantAdmin` 目标租户校验

`PUT/DELETE /auth/users/:userId/tenants/:tenantId`：

- 平台管理员（`admin`）可管理任意 active 租户；
- 租户级管理角色（`tenant-gateway-admin` / `tenant-admin`）只能管理**自己 active 成员资格内**的目标租户；
  目标租户不在 `auth.tenantIds` → 403 `TENANT_MEMBERSHIP_REQUIRED`，写 `authz_log`（`sec.membership.manage`, `allowed=false`），不写成员关系；
- 非管理角色保持既有错误形状 `{ error: 'tenant_admin_required' }`（兼容既有测试/调用方）；
- 目标用户/租户非 active 仍 404（平台管理员同样生效）；
- `AUTH_DISABLED=true` 跳过调用者校验，目标用户/租户校验与审计仍生效。

## 4. 注册表覆盖

| family | 数量 | 说明 |
|---|---|---|
| auth | 9 | 公开 OAuth 2、`/auth/me`、`/auth/tenants`、成员 PUT/DELETE、sync/revoke/sync-runs |
| roles | 2 | `/roles/assign`（既有 TC-SEC-06）、`/roles/:user`（本卡） |
| audit | 2 | `/audit/events`、`/audit/authz` |
| policy | 3 | `POST /policy`、`GET/POST /authz/check` |
| approvals | 7 | SEC 审批创建/列表/sweep/详情/nonce/decide/withdraw |
| resource-revocation | 7 | 吊销申请/列表/详情/决定/break-glass/事后复核/安全事件 |

Registry 测试会校验：无重复 method+path / id、action 均已在
`.tasks/review/EAAGP-003/action-registry.json` 登记、审批路径与 `sec-approvals.ts` 常量一致、
角色常量与 `policy.ts` 授予白名单同值、`resourceResolver` 键均有实现。

## 5. AUTH_DISABLED 口径

- `AUTH_DISABLED=true` **只**跳过调用者身份/角色校验（`index.ts` 注入 dev admin；`production-config.ts` 禁止生产启用）。
- 目标对象校验（用户/租户存在且 active）、参数校验、审计与 fail-closed 仍执行，因此该模式下仍存在可验证的 deny 路径。
- 与 `auth.ts` 既有 `requireTenantAdmin`、`policy.ts`、`sec-approvals.ts` 的口径一致。

## 6. 测试与验证结果（2026-11-17，项目 Node `C:\Program Files\nodejs\node.exe` v24.19.0）

| 验证 | 命令 | 结果 |
|---|---|---|
| TypeScript | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`（workdir `governance`） | **exit 0** |
| 新增测试 | `node --import tsx --test test/route-security-registry.test.mjs test/route-security-high-risk.test.mjs test/route-security-tenant-scope.test.mjs` | **25/25 PASS**（registry 7、high-risk 11、tenant-scope 7） |
| 相关既有测试 | `node --import tsx --test --test-concurrency=1 test/tenant-admin-auth.test.mjs test/sec-role-grant-caller.test.mjs test/sec-role-grant-single-tenant.test.mjs test/sec-role-grant-single-tenant-auth-disabled.test.mjs test/sec-policy-write-caller.test.mjs` | **42/42 PASS** |
| governance 全量 | `node --import tsx --test "test/*.test.mjs"`（默认并发） | **564/564 PASS，0 fail，exit 0**（约 542s） |

> 全量为本地 embedded-postgres 隔离运行；不含真实企业微信 / 企业 CA / 生产库 / 浏览器 E2E。

测试文件职责：

| 文件 | 覆盖 |
|---|---|
| `test/route-security-registry.test.mjs` | 注册表结构、6 条高危路由已接线、族覆盖、无重复、action 已注册、路径/角色常量防漂移、模板匹配 |
| `test/route-security-high-risk.test.mjs` | 6 条路由 allow/deny，`AUTH_DISABLED=true` 与 `false` 两种；拒绝审计；目标用户校验；service/node 身份拒绝；非法查询参数 |
| `test/route-security-tenant-scope.test.mjs` | 平台管理员全局放行、租户级管理员目标租户边界、无 tenantIds fail-closed、非管理员保持 403、DELETE、`AUTH_DISABLED=true` 下目标校验仍生效 |

## 7. NOT RUN / 遗留

| 项 | 状态 | 原因 |
|---|---|---|
| 其余 341 条业务路由接 PDP | **NOT DONE（超出本卡）** | S2 逐域接线；本卡只登记敏感路由并修 6 条高危 |
| `security` 启动门禁（漏配即启动失败） | **NOT DONE** | 目标态见 architecture-design-package.md §4.2；需先完成 Action 注册校验与 Principal Factory |
| `/audit/*` 租户级过滤、raw/export 分权（`sec.auditraw.read` / `sec.audit.export`） | **NOT DONE** | 属 S6；当前仅收敛调用者为平台管理员/审计角色 |
| `POST /auth/revoke` 独立 canonical Action | **NOT DONE** | action-registry 无独立 revoke；暂用 `sec.identity.sync`（与 S0 §2.2.3 口径一致），待 D-03/D-07 拍板 |
| `mkt.resource.suspend` 未注册、MKT `auth.actions` 未注入 | **未处理（本卡外）** | S0 G-07/G-08，属 S3 |
| 根 `npm test` / `test:core` / `test:runtime` / `test:ui`（跨 node-agent、console build/lint、浏览器） | **NOT RUN** | 本卡只改 governance；已单跑 governance 全量（564/564）与 tsc，未跑跨包/浏览器回归 |
| E2／E3（真实企业微信、企业 CA/mTLS、真实业务写、企业 SOC/WORM） | **NOT RUN** | 外部环境与责任人未提供（H-SEC-08） |
| 浏览器 UI / 可访问性 | **NOT RUN** | 无 UI 改动 |
| git commit / push / 合并 | **未执行** | 无授权 |

## 8. 回滚

删除本文件与 `src/route-security.ts`，回退 `src/auth.ts` / `src/policy.ts` / `src/audit.ts`
的相关调用与 3 个测试文件即可；无 DB Migration、无契约版本变化。回滚后 6 条路由恢复为
「仅全局认证」的 S0 基线（**不建议**）。
