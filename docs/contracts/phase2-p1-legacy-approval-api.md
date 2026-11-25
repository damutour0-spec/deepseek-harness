# P1-8a：legacy 移动审批迁移 API（`/api/v1/approvals/legacy*`）

- 状态：**DRAFT（P1-8a 实现基线，待评审冻结）**
- 日期：2026-11-25
- 归属：SEC（Approval）+ 移动审批业务过渡口
- 依据：`docs/contracts/phase2-p1-mkt-sec-run.md` §2.3／§5／§6、`docs/ops/p0-7-deploy-runbook.md` §11、
  `.tasks/approved/EAAGP-PHASE2-P1/task-order.md` P1-8a
- 实现：`governance/src/approvals-store.ts`（共享存储/租户/SoD）、`governance/src/approvals-v1.ts`（新 API）、
  `governance/src/approvals.ts`（legacy 口 + 弃用 + enforce）、`governance/src/route-security.ts`（route 登记）
- 迁移/回滚：`docs/ops/p1-8a-legacy-approval-migration-runbook.md`

> **一句话**：legacy 移动审批单（`requester`/`tool`/`reason`）从「仅全局认证的公开写口」迁到
> `/api/v1/approvals/legacy*`，补上**租户 / 角色 / SoD / 审计**；legacy `/approvals*` 保留为过渡口，
> 带 `Deprecation` 头与 `LEGACY_WRITE_GUARD_MODE` 停写开关；**数据仍是同一张 `approval` 表**。

## 1. 路径决议（为什么是 `/api/v1/approvals/legacy`）

`/api/v1/approvals` 及其 `/:approvalId` 子路径**已被 SEC v2 审批占用**：

- `governance/src/sec-approvals.ts:86` → `SEC_APPROVALS_PATH = '/api/v1/approvals'`；
- `governance/src/index.ts:259` → `registerSecApprovals(app, pool)`（`POST/GET /api/v1/approvals`、
  `GET /:approvalId`、`POST /:approvalId/{decision-nonce,decide,withdraw}`、`POST /expiry/sweep`）。

实测结论（Fastify `inject` 探针，2026-11-25）：

| 尝试 | 结果 |
|---|---|
| 同实例再注册 `POST/GET /api/v1/approvals` | **`FST_ERR_DUPLICATED_ROUTE`（启动失败）** |
| 注册静态 `/api/v1/approvals/legacy` 与既有 `/api/v1/approvals/:approvalId` | 共存；**静态优先**（`/legacy` 不会被当成 `:approvalId`） |

因此新 API 落在 **`/api/v1/approvals/legacy*`**，仍属任务卡要求的 `GET/POST /api/v1/approvals*` 前缀，
且不修改 SEC v2 契约/路径。SEC v2 与 legacy 审批是**两个不同对象**：

| | SEC v2（既有） | P1-8a legacy 移动审批（本卡） |
|---|---|---|
| 表 | `approvals` / `approval_decisions` / `approval_nonce` | `approval`（单表） |
| 路径 | `/api/v1/approvals*` | `/api/v1/approvals/legacy*` |
| 状态词 | `PENDING/APPROVED/REJECTED/EXPIRED/REVOKED/STALE/CONSUMED/SUPERSEDED` | `pending/approved/rejected`（P0 原样） |
| 创建者 | 仅 `serviceId==='sec'` | 同租户人类用户 |
| 消费方 | MKT Grant/Listing、RBR、action_execution | **ERP 写门（task-81）按 id join** |

> 本卡**不**把 legacy 单投影进 SEC `approvals`：`phase2-p1-mkt-sec-run.md` §2.3「P1 不新增 kind」。
> 两条链在 P1 保持独立，收敛留 P2。

## 2. 数据模型与租户口径

`approval` 表（`governance/db/schema.sql` / `migration-p2.sql`，本卡**不改表结构**）：

| 列 | 说明 |
|---|---|
| `id BIGSERIAL` | 业务单号；API 一律以字符串返回 |
| `requester TEXT NOT NULL` | 申请人（移动端传工号；新 API 缺省取调用者） |
| `tool TEXT NOT NULL` | 待审批工具/动作（ERP 写门要求等于 `erp.update_work_order_status`） |
| `reason TEXT` | 事由（空/空白视为无理由，写 `NULL`） |
| `status TEXT DEFAULT 'pending'` | `pending / approved / rejected`（本卡不新增状态） |
| `decided_by TEXT` | 决策人（ERP 写门要求非空且 ≠ requester） |
| `created_at / decided_at` | 时间戳 |

**租户**：该表**没有** `tenant_id`。本卡采用「整表绑定 + 成员校验」：

- `LEGACY_APPROVAL_TENANT_ID`（默认 `default`）声明整张表所属租户；
- 调用者必须是该租户的 active 成员（人类 `auth.tenantIds`；服务 `serviceTenantId`；节点 `tenantId`）；
- `AUTH_DISABLED=true`（仅开发）跳过成员校验，与 `sec-approvals.ts` / `fleet-auth.ts` 同口径；生产禁止；
- **逐行 tenant 需要 expand-only 迁移（P2）**：新增 `tenant_id` 列 + 回填 `LEGACY_APPROVAL_TENANT_ID`，
  届时把成员校验下沉为逐行判定。本卡**不**写 DDL。

## 3. 认证 / 授权矩阵

| 端点 | 方法 | 主体 | 角色 | 租户 | 审计 action |
|---|---|---|---|---|---|
| `/api/v1/approvals/legacy` | GET | human | 无（成员即可） | 成员 → 否则 403 | `sec.approval.read` |
| `/api/v1/approvals/legacy` | POST | human | 无（成员即可） | 成员 → 否则 403 | `sec.approval.request` |
| `/api/v1/approvals/legacy/:id` | GET | human | 无（成员即可） | 成员 → 否则 **404** | `sec.approval.read` |
| `/api/v1/approvals/legacy/:id/decide` | POST | human | `admin` / `tenant-admin` / `tenant-gateway-admin` | 成员 → 否则 **404** | `sec.approval.decide` |
| `/api/v1/approvals/legacy/:id/approve` | POST | human | 同上 | 同上 | `sec.approval.decide` |
| `/api/v1/approvals/legacy/:id/reject` | POST | human | 同上 | 同上 | `sec.approval.decide` |

- 未认证 → `401 AUTHENTICATION_REQUIRED`；节点/服务身份 → `403 ACTION_DENIED`（新 API 只允许人类）；
- 集合/创建跨租户回 **403**，条目类（详情/决策）回 **404**（防枚举，契约 §5「不泄露存在性」）；
- 角色常量见 `approvals-store.ts` 的 `LEGACY_APPROVAL_DECIDER_ROLES`；
- 审计 action **复用**已登记的 canonical Action（不新增 Action、不改 `action-registry`）；
- route 元数据登记在 `route-security.ts`（`approvals.legacy.*`，family `approvals`，`enforcement: route-guard`）。

## 4. 端点

### 4.1 列表 `GET /api/v1/approvals/legacy?status=&limit=`

```json
{
  "items": [
    { "id": "42", "requester": "u.alice", "tool": "erp.update_work_order_status",
      "reason": "工单变更", "status": "pending", "decidedBy": null,
      "createdAt": "2026-11-25T10:00:00.000Z", "decidedAt": null, "tenantId": "tenant-a" }
  ],
  "total": 1,
  "tenantId": "tenant-a"
}
```

`status` 只接受 `pending|approved|rejected`（其它值 → 空列表，不报错，避免过滤条件被当注入面）；
`limit` 默认 50、上限 200（越界 → 400）。`total` 是本页条数（该表无游标分页需求）。

### 4.2 创建 `POST /api/v1/approvals/legacy`

```json
{ "requester": "u.alice", "tool": "erp.update_work_order_status", "reason": "工单变更" }
```

- `requester` 可省略（缺省 = 调用者 userId）；允许代填，但**创建人不得审批自己创建的单**（§5）；
- `tool` 必填（1..200 字符）；`reason` 可选（≤2000 字符）；
- 返回 200 + 单条投影（同 §4.1 item）。

### 4.3 详情 `GET /api/v1/approvals/legacy/:id`

非法/不存在/跨租户 → `404 APPROVAL_NOT_FOUND`。

### 4.4 决策 `POST /api/v1/approvals/legacy/:id/{decide|approve|reject}`

```json
{ "decision": "approved", "reason": "（可选）决策备注，仅入审计" }
```

- `decide` 接受 `approved|rejected|approve|reject`（大小写不敏感）；`approve`/`reject` 固定决策；
- **决策人 = 服务端身份**（`req.auth.userId`）；请求体里的 `decidedBy` **一律忽略**并写
  `legacy_approval_client_decided_by_ignored` 告警（杜绝代签）；
- 单事务：`UPDATE ... WHERE id=$1 AND status='pending'` + 放行审计；未命中区分
  `404 APPROVAL_NOT_FOUND`（不存在）与 `409 APPROVAL_STATE_INVALID`（已决策）；
- 已决策单重复决策 → 409；跨租户 → 404；自审 → 403（§5）。

## 5. SoD（职责分离）

判定在 `approvals-store.ts:evaluateLegacyApprovalSod`（纯函数，比较口径 = `trim` + 小写，与
`integrations/erp-write.ts:evaluateApprovalRecord` 一致）：

| 条件 | 结果 |
|---|---|
| `decidedBy == requester` | `403 APPROVAL_SOD_VIOLATION`（`sodReason=SELF_APPROVAL`） |
| `decidedBy == 创建人` | `403 APPROVAL_SOD_VIOLATION`（`sodReason=CREATOR_APPROVAL`） |
| 其它 | 允许，写 `status`/`decided_by`/`decided_at` + 放行审计 |

**创建人证据**来自放行审计：`authz_log(action='sec.approval.request', resource='approval:<id>', allowed=true, user_id=<创建人>)`
（新 API 与 legacy 写口都写，legacy 为 best-effort）。这样即使有人把 `requester` 代填成别人，
也无法绕过 SoD。审计缺失时只按 `requester` 判定（不放宽为允许自审）。

> **行为变化（相对 P0）**：legacy `POST /approvals/:id/decide` 在 `decidedBy == requester` 时由
> 「200 写入自审行」变为 **403 `APPROVAL_SOD_VIOLATION`**。P0 写入的自审行本来就会被 ERP 写门
> 以 `APPROVAL_SOD_VIOLATION` 拒绝（`p0-7-deploy-runbook.md` §11.2），所以业务结果不变、拒绝更早。
> `decidedBy` 缺失仍按 P0 写 `NULL` 并告警（ERP 写门以 `APPROVAL_DECIDER_MISSING` fail-closed）。

## 6. 审计

| 事件 | action | resource | allowed | data_scope 关键字段 |
|---|---|---|---|---|
| 新 API 创建 | `sec.approval.request` | `approval:<id>` | true | `tenantId`、`source:"API_V1"`、`requester`、`tool` |
| 新 API 决策 | `sec.approval.decide` | `approval:<id>` | true | `tenantId`、`source:"API_V1"`、`decision`、`decidedBy`、`note?` |
| legacy 创建/决策 | 同上 | 同上 | true | `source:"LEGACY"` |
| 任何拒绝 | 对应 action | `approval:<id>` / `approval:*` | **false** | `requestId`、`reason`（错误码）、`dataScope` |

- 新 API：放行审计与业务写入**同一事务**；审计写失败 → 回滚 + `503 AUTHZ_AUDIT_UNAVAILABLE`；
- legacy 口：**best-effort**（审计失败只告警，不改 P0 响应）；
- 拒绝审计走 `route-security.ts:denyRoute`（事务外，写失败不吞拒绝码）。

## 7. 错误码（域内；**不进** `TARGET_ERROR_CODES`）

| 码 | HTTP | 触发 |
|---|---|---|
| `APPROVAL_PAYLOAD_INVALID` | 400 | `tool` 缺失/超长、`reason` 非字符串/超长、`limit` 越界 |
| `APPROVAL_DECISION_INVALID` | 400 | `decision` 不是 `approved/rejected/approve/reject` |
| `AUTHENTICATION_REQUIRED` | 401 | 未认证（route-security 统一码） |
| `ACTION_DENIED` | 403 | 节点/服务身份；无审批角色 |
| `TENANT_ACCESS_DENIED` | 403 | 集合/创建跨租户 |
| `APPROVAL_SOD_VIOLATION` | 403 | 申请人或创建人自审 |
| `APPROVAL_NOT_FOUND` | 404 | 不存在 / 非法 id / 跨租户读条目 |
| `APPROVAL_STATE_INVALID` | 409 | 单已决策，或并发双决策 |
| `AUTHZ_AUDIT_UNAVAILABLE` | 503 | 审计存储不可用（新 API fail-closed） |

外码经 `error-codes.ts:boundaryErrorCode` 投影：默认 `legacy` 模式原样返回，`SEC_ERROR_CODE_CONTRACT=target`
时按映射表替换（本卡新增的码都不在映射表里，不受影响）。

## 8. 弃用与双写过渡

**同一数据源（本卡选择）**：新 API 与 legacy 口共用 `approval` 表与 `approvals-store.ts`，
任一侧写入另一侧立即可读，**不需要双写**；也不写第二份表/队列。选择理由：ERP 写门（task-81）以
`approval.id` 为唯一凭据，双 store 会引入「同单两态」的验收风险。

**legacy `/approvals*` 现状**：

| 项 | 行为 |
|---|---|
| 响应头 | `Deprecation: true`、`Warning: 299 - "…"`、`Link: <新入口>; rel="successor-version"`、`X-Legacy-Approval-Migration: P1-8a` |
| 日志 | `legacy_approval_api_deprecated`（每次调用）+ `legacy_approval_write_hit`（写口；mode ≠ off） |
| 响应形状 | 保持 P0（`SELECT *` 行、`{error:'requester_tool_required'}`、`{error:'bad_decision'}`、`{error:'not_found_or_decided', id}`） |
| `LEGACY_WRITE_GUARD_MODE=warn`（默认） | 放行 + 告警 |
| `LEGACY_WRITE_GUARD_MODE=enforce` | 写口 **410 `LEGACY_APPROVAL_WRITE_DISABLED`**（读口不受影响） |
| `LEGACY_WRITE_GUARD_MODE=off` | 完全不参与（不告警、不拦截） |

**410 码优先级**：`legacy-write-guard.ts` 的 app 级 `preHandler` 会返回通用 `LEGACY_WRITE_DISABLED`；
本卡在 legacy 写路由上挂**路由级 `onRequest`**（Fastify 生命周期早于 `preHandler`），因此
approvals 专用码 `LEGACY_APPROVAL_WRITE_DISABLED` 优先，且响应含 `family:"approvals"` 与 `replacement`，
便于客户端定位替代入口。

## 9. 与 SEC v2 / ERP 写门的关系

- **SEC v2 不动**：不新增 kind、不改 `approvalPayloadHash`、不改 `approvals*` 表与路径（契约 §2.3）；
- **ERP 写门不动**：`integrations/erp-write.ts` 继续 `SELECT ... FROM approval WHERE id::text=$1`，
  要求 `status='approved'`、`tool='erp.update_work_order_status'`、`decided_by` 非空且 ≠ `requester`。
  新 API 写的审批单对其**完全兼容**（回归测试覆盖）；
- 新 API 产出的单，仍由 ERP 写门**二次校验**；本卡不替代写门，也不扩大写权限。

## 10. 已知限制与后续（D 系列）

| # | 限制 | 后续 |
|---|---|---|
| D-1 | 路径是 `/api/v1/approvals/legacy*` 而非根路径（根路径被 SEC v2 占用） | P2 若合并两套审批，需 ADR + 契约修订，届时统一路径 |
| D-2 | `approval` 表无 `tenant_id`，租户靠整表绑定 | P2 expand-only 迁移新增 `tenant_id` + 回填，成员校验下沉为逐行 |
| D-3 | 无 idempotency key（P0 无，本卡不加列） | P2 若 ERP 批量写需要，按 `migration-v57` 的 idempotency 模式扩展 |
| D-4 | 撤销/过期无列（表无 `revoked_at`/`expires_at`） | 与 ERP 写门同一结论，P2 再评估 |
| D-5 | 企业微信通知仅 legacy 口保留（`notify` 参数） | 新 API 是否提供通知由产品决定，避免迁移期双通知 |
| D-6 | 未接 route-PEP enforce（只在 registry 登记 + handler 守卫） | 与 SEC v2 同口径，P2 统一 PDP 后再开 enforce |

## 11. 验证

```bash
cd governance
# 类型
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
# P1-8a 专项（真实 embedded PostgreSQL）
node --import tsx --test test/p1-8a-legacy-approvals.test.mjs
# 回归
node --import tsx --test test/route-security-registry.test.mjs test/route-pep.test.mjs \
  test/route-security-high-risk.test.mjs test/route-security-tenant-scope.test.mjs \
  test/sec-approvals-boundary.test.mjs test/p07-erp-write-approval-idempotency.test.mjs
```

## 12. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-25 | P1-8a 初版：路径决议（避免 `FST_ERR_DUPLICATED_ROUTE`）、同一数据源过渡、租户整表绑定、角色/SoD/审计口径、错误码、enforce 410、限制 D-1～D-6。 |
