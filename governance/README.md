# 治理面（governance）

中心控制服务（TypeScript + Fastify + PostgreSQL + Casbin），承担资产仓库、语义注册表、策略中心、舰队注册、运行台账、评估门禁。

## 目录

```
governance/
├── db/schema.sql       # Postgres 表结构（M0-1）
├── src/index.ts        # API 骨架（M0-5）
└── package.json
```

## 环境变量

- `DATABASE_URL` — PostgreSQL 连接串
- `PORT` — 监听端口（默认 3000）
- `SERVICE_PRINCIPALS` — 服务间 mTLS 证书指纹 → 服务身份映射，JSON：`{"<sha256-fingerprint>":"sec"|"flt"}`；仅用于 SEC/FLT 取消通道，不接受请求体/请求头自报
- `SERVICE_TENANT_ID` — 服务 Principal 的权威租户（默认 `default`）

## TC-FLT-01 / TC-FLT-02（2026-11-13）

- **工具事件**：`POST /api/v1/market/dsh/tool-events`（节点 mTLS，幂等 `eventId`；`sequence` 缺口返回 `gap:true` → `TOOL_EVENT_GAP`）；`GET /api/v1/market/dsh/tool-events?taskRunId=`（租户/节点范围只读）返回事件与推导状态 `NOT_INVOKED / INVOKED_RESULT_UNKNOWN / COMPLETED|FAILED`。
- **FLT→AUTO 自动接线**：事件入库后按 `taskRunId` 更新 `market_trigger_dispatch.tool_state`（`COMPLETED/FAILED → INVOKED`；`INVOKED_RESULT_UNKNOWN` 仅在该派发已 `REJECTED` 时补死信，运行中 STARTED 不提前死信），AUTO `classifyRetry` 据此判定：`NOT_INVOKED` 可重试、`INVOKED`/`INVOKED_RESULT_UNKNOWN` 永不自动重试。
- **取消请求**：`POST /api/v1/task-runs/{id}/cancel` 接收 `reason`（仅 `MANUAL`/`SAFETY_POLICY`）+ 可选 `requestedBy`/`idempotencyKey`；发起人取自 SSO 用户或已验证服务证书；服务身份只能 `SAFETY_POLICY`；写入 `task_cancel_request` + `authz_log`。
- 迁移：`db/migration-v31-resource-tool-events.sql`（已在 `db/migrations.mjs` 注册）。

## TC-AUTO-01 / TC-AUTO-02（2026-11-13）

- **派发表**：`POST/GET /api/v1/automation/dispatches`；`dispatch_key` 唯一，重复投递返回 `duplicate:true`，不建第二个 Task；`/dispatch` 重复调用不重复建 TaskRun。
- **TTL**：`POST /api/v1/automation/dispatches/ttl-sweep`；QUEUED 超时 → `REJECTED(EVT_QUEUE_TTL_EXCEEDED)`；PAUSED 冻结 TTL；DRAINING/CLOSED 拒绝。
- **重试分类**：仅 `tool_state=NOT_INVOKED` 可重试（最多 3 次，每次新 attempt + 新 TaskRun）；`INVOKED`、`INVOKED_RESULT_UNKNOWN`（结果待核实）不重试；结果待核实不重放。
- **死信**：归 AUTO、不可关闭；`/dead-letter/close` 返回 409；非结果待核实可重放。
- **租户级角色（D-14）**：`automation-operator` 为**租户级**角色。所有变更端点（`/dispatch`、`/retry`、`/replay`、`/tool-state`、`/ttl-sweep`）从认证上下文取唯一/default tenant，**不得由请求体/查询参数自报**；跨租户对象返回 404；`ttl-sweep` 只处理本租户。
- 迁移：`db/migration-v31-automation-dispatch.sql`（已在 `db/migrations.mjs` 注册）；测试：`test/automation-dispatch.test.mjs`。
- **D-14 追加（2026-11-13 AUTO，按 SEC 答复 S2/S3/S5～S8）**：
  - 作用租户改为复用 `fleet-auth.singleTenant`：`?tenantId=` 仅作选择器，必须属于 `auth.tenantIds`，否则 403 `TENANT_ACCESS_DENIED`（写 `authz_log`）；请求体 `tenantId` 仍忽略。
  - 路径寻址跨租户仍 404 `DISPATCH_NOT_FOUND`（防枚举），对象属于其他租户时写 `authz_log`（`allowed=false`，`data_scope` 含 `DENY / TENANT_MISMATCH`、调用方租户、实际租户）。
  - 唯一键改为 `(tenant_id, dispatch_key)`，不同租户同 key 可共存，原跨租户撞键 409 取消；迁移 `db/migration-v31-automation-dispatch-tenant-key.sql`。
  - 人工端点拒绝节点证书与服务身份（403 `AUTOMATION_HUMAN_ONLY`）；`/replay`、`/tool-state` 必填 `reason`（400 `REASON_REQUIRED`），写审计。
  - `tool_state` 单调 `NOT_INVOKED → INVOKED_RESULT_UNKNOWN → INVOKED`（可跳级、不可回退；新 attempt 重新从 `NOT_INVOKED` 起算）：HTTP 回退 409 `TOOL_STATE_REGRESSION`；FLT 进程内 `syncToolStateForTaskRun` 返回 `{applied,from,to}` / `NO_CHANGE` / `TOOL_STATE_REGRESSION`，并写审计 `automation.dispatch.tool_state_synced` / `tool_state_sync_failed`。对接说明：`.tasks/review/EAAGP-004-v2/decisions/auto-d14-sec-flt-handoff-2026-11-13.md`。

## 启动

```bash
npm install
npm run migrate      # 初始化表
npm run dev          # 开发热加载
```

## 状态

- [x] M0-1 schema
- [x] M1-1 资产 CRUD + 版本 + 命名空间（`src/assets.ts`）
- [x] M1-2 语义注册表（`src/semantics.ts`）
- [x] M1-3 岗位档案（`src/presets.ts`）
- [x] 编译验证：`npm install --ignore-scripts` + `tsc --noEmit` 通过
- [x] M2-1 实例注册/心跳/注销（`src/instances.ts`）
- [x] M2-2 运行台账（`src/ledger.ts`）
- [x] M3-2 RBAC/ABAC 授权（`src/policy.ts`，含 role_assignment 表）
- [x] M3-1 企业微信 OAuth2 SSO（`src/auth.ts`）
- [x] M1-5 中心技能库（`src/skills.ts`，供远程 SkillProvider 拉取）
- [x] M4-1/2/3 评估 + 门禁（`src/eval.ts`）
- [x] M2-3 运行看板聚合（`src/dashboard.ts`）
- [x] M3-4 审计导出（`src/audit.ts`）
- [x] M5-1 Skill 沉淀流水线（`src/flywheel.ts`）
- [x] M2-5 团队空间（`src/spaces.ts`）
- [x] M3-3 权限下发 PEP（`bundles/permission-pep/`）
- [x] M2-4 任务生命周期（`src/tasks.ts`）
