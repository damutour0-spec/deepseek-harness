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
- **取消请求**：`POST /api/v1/task-runs/{id}/cancel` 接收 `reason`（仅 `MANUAL`/`SAFETY_POLICY`）+ 可选 `requestedBy`/`idempotencyKey`；发起人取自 SSO 用户或已验证服务证书；服务身份只能 `SAFETY_POLICY`；写入 `task_cancel_request` + `authz_log`。
- 迁移：`db/migration-v31-resource-tool-events.sql`（已在 `db/migrations.mjs` 注册）。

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
