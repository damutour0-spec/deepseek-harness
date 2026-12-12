# GAPA-M1-6.2：legacy connector 与 modeling sessions 授权

日期：2026-12-12。范围：关闭 M1 联合门 `.tasks/in-progress/GAPA-R1-05/m1-joint-gate.md` §6.2 指出的两条无授权写/读路径。
本文只记录本卡实现的边界，不把 M1 记为 PASS，也不代表独立 QA 或 Owner 签署。

## 1. 问题

- `POST /api/v1/connectors` 在没有 `draftId` 时没有 `loadDraft` / `authorizeSubresource`，`tenant_id` 直接取请求体（缺省 `default`）。
  同一 legacy 面上的 `GET /api/v1/connectors`、`GET/PUT/DELETE /api/v1/connectors/:id` 及元数据/健康/变更提议子资源也没有租户或 PDP 校验。
- `/api/v1/modeling/sessions*`（含 `generate`、`validate`、`materialize`）没有授权门；`materialize` 会创建
  `asset_definition` / `asset_drafts`，且旧表没有租户列。

## 2. 复用的既有语义

两条路径都复用 `assets/subresource-boundary.ts` 的 `authorizeSubresource`：

- Action 必须先在 canonical Action Registry 登记；未登记/歧义/退役动作在读取对象与求值之前失败关闭。
- Decision 由 `evaluateDecision` 产生；允许与拒绝都落 `authorization_decisions`，并写配对的
  `asset_audit_event`（`decision_id` 相同）。
- PDP 或审计不可达 → `503 AUTHORIZATION_UNAVAILABLE`，不产生业务副作用。
- 跨租户与不存在投影为同一 404，不返回 `decisionId`。
- `AUTH_DISABLED=true` 仅保留本地开发语义（生产配置禁止该模式）。

## 3. 新增 canonical Action（最小面）

新增两个 Action 到 `.tasks/review/EAAGP-003/action-registry.json` 并重生成
`governance/src/action-registry.data.ts`：

| Action | Resource | Risk | 用途 |
| --- | --- | --- | --- |
| `ast.connector.manage` | `Connector` | R2 | 未绑定 Studio 草稿的 legacy Connector 面（CRUD + 元数据/健康/变更提议子资源）。 |
| `ast.modeling.manage` | `ModelingSession` | R2 | Modeling Studio 会话（创建/读取/生成/候选评审/联合校验/物化）。 |

未新增审批 kind、未改全局 PDP、未改 `AUTHZ_PEP_MODE`/MARKET。绑定 Studio 草稿的 connector 继续使用
既有的 `ast.draft.read` / `ast.draft.update`，不受这两个新 Action 影响。

## 4. 租户规则

- 租户只来自已验证 Principal 的 `tenantIds` / `defaultTenantId`。
- `body.tenantId` 仅作为成员集合内的选择器；非成员返回 `403 TENANT_ACCESS_DENIED`。
- 认证开启时不再以 `'default'` 作为请求体缺省的信任来源；无租户成员资格 fail-closed。
- legacy connector 用行上的 `tenant_id` 作为对象租户；modeling session 用新增的
  `modeling_sessions.tenant_id` 作为对象租户。
- `materialize` 创建的 `asset_definition` 使用会话租户（`asset_drafts` 通过 `asset_id` 归属同一资产）。

### 4.1 全局唯一的 connector.name 与跨租户 upsert

`connector.name` 在 `governance/db/schema.sql` 是全局 `UNIQUE`，而 `POST /api/v1/connectors`
（无 `draftId`）以 `ON CONFLICT (name) DO UPDATE` 做注册/演示 upsert。修复后的顺序与规则：

1. 先由 Principal 解析租户并通过 `ast.connector.manage`（write）授权；未通过写门的调用方
   不会在授权前收到 409 名称占用响应（不泄露名称状态）。
2. 再按 `name` 读取现有行的 `tenant_id` / `draft_id`：
   - 已绑定 Studio 草稿 → `409 CONNECTOR_NAME_BOUND`，不接管、不返回该行；
   - 属于其他租户 → `409 CONNECTOR_NAME_TENANT_CONFLICT`，不覆盖、不返回该行（含 `secret_ref`）。
3. upsert 的 `ON CONFLICT ... DO UPDATE` 增加 `WHERE connector.draft_id IS NULL AND
   connector.tenant_id = EXCLUDED.tenant_id`，并发窗口下也不会 UPDATE 其他租户的行；
   返回空行时同样 fail-closed 409，绝不 `RETURNING` 对方行。
4. 同租户同名 upsert 保持原更新语义（仅更新 type/endpoint/database_config/description）。

带 `draftId` 的 Studio 路径同样增加租户校验：同名行属于其他租户时 409 `CONNECTOR_NAME_CONFLICT`，
不允许借同名草稿接管对方的连接配置。

`test-connection` 与 `health-check` 会写 `connector_health_snapshots` 并更新 `connector.status`，
因此改为走写门（legacy 为 `ast.connector.manage` write，草稿绑定为 `ast.draft.update` EDIT），
VIEW-only 主体得到 403 且不产生健康快照/状态副作用。

## 5. 数据库

新增 `governance/db/migration-v68-modeling-session-tenant.sql`（expand-only）：

```sql
ALTER TABLE modeling_sessions ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default';
CREATE INDEX IF NOT EXISTS idx_modeling_sessions_tenant ON modeling_sessions(tenant_id, created_at DESC);
```

历史行回填 `'default'`，不删改历史业务事实。回滚：删索引与列即可，不触碰其他表。

## 6. 路由行为

| 路由 | 认证 | 对象/集合租户 | Action | 失败行为 |
| --- | --- | --- | --- | --- |
| `GET /api/v1/connectors` | 必需 | Principal 成员集合过滤 | `ast.connector.manage` (read) | 401/403/503 |
| `GET /api/v1/connectors/:id` | 必需 | connector.tenant_id | 同上 | 跨租户/不存在 404 |
| `POST /api/v1/connectors`（无 `draftId`） | 必需 | Principal（body 仅选择器） | `ast.connector.manage` (write) | 401/403/503；跨租户同名 409，不覆盖/不返回对方行 |
| `PUT/DELETE /api/v1/connectors/:id` | 必需 | connector.tenant_id | 同上 | 跨租户/不存在 404 |
| `test-connection` / `health-check` | 必需 | connector.tenant_id | write（`ast.connector.manage` 或 `ast.draft.update`） | VIEW-only 403，无健康快照/状态副作用 |
| connector 元数据/健康/变更提议子资源 | 必需 | connector.tenant_id | read/write 对应动作 | 同上 |
| `GET /api/v1/modeling/sessions` | 必需 | Principal 成员集合过滤 | `ast.modeling.manage` (read) | 401/403/503 |
| `GET /api/v1/modeling/sessions/:id` | 必需 | session.tenant_id | 同上 | 跨租户/不存在 404 |
| `POST /api/v1/modeling/sessions` | 必需 | Principal（body 仅选择器） | `ast.modeling.manage` (write) | 401/403/503 |
| `generate` / `candidates` / `validate` / `materialize` | 必需 | session.tenant_id | `ast.modeling.manage` (write) | 跨租户 404；拒绝不产生资产/草稿 |

`AUTH_DISABLED=true` 时保持旧开发行为。

## 7. 测试

`governance/test/m1-6.2-legacy-connector-modeling-auth.test.mjs`（真实 embedded PostgreSQL + 全量迁移，
`AUTH_DISABLED=false`）覆盖：未认证 401、无策略 403、跨租户 404 且无副作用、PDP 不可达 503 且无 Decision/审计增量、
未注册 Action 403、允许/拒绝 Decision 与审计成对、body 租户不能越权，以及 `materialize` 只创建会话租户下的资产。
补充跨租户同名无 `draftId` upsert 的负向用例（租户 B 409 且 A 行逐字段不变、响应不含 A 的 `id`/`secret_ref`），
以及 `test-connection`/`health-check` 对 VIEW-only 主体 403 且无健康快照/状态副作用。

既有 `m1-r1-tenant-subresource.test.mjs` 的 legacy connector 用例保留原有 upsert/幂等/同名冲突语义；
只补充新 Action 的测试策略行，不放宽断言。

## 8. 未覆盖 / 边界

- 未合并 PR、未切生产、未执行迁移（测试内置库除外）、未改全局 PDP 或 PEP/MARKET。
- 未处理 M1 §6.1（asset detail decisionId 侧信道）、§6.3（ReleaseManifest/lifecycle Action）、
  §6.4（`package_release` 独立 approve）与 §6.5（`requiresApproval=false` 边界）。
- M1 仍以 `.tasks/in-progress/GAPA-R1-05/m1-joint-gate.md` 的最新结论为准；本卡不自行关闭 M1。
