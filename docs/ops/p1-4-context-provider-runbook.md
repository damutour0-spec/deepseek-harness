# P1-4 Context Provider 运行手册（mock → real、注册/迁移/回滚）

- 适用版本：EAAGP Phase2 P1-4（v62）
- 关联：[契约实施注记](../contracts/phase2-p1-context-implementation-notes.md)、[API 说明](../api/p1-4-context-provider-api.md)
- 状态：**mock 链路可运行；真实 RAGFlow（O-02）与 ContextForge（O-02/D1）NOT RUN**

## 1. 前置检查

```powershell
cd <repo>/governance
node --version                       # >= 20（scripts/assert-node-runtime.mjs 会校验）
git log -1 --oneline                 # 应包含 P1-4 提交
```

- 数据库：PostgreSQL（共享 schema）；迁移按 `governance/db/migrations.mjs` 顺序执行。
- 配置：`AUTH_DISABLED` **只允许**本地开发/测试；生产必须关闭（`production-config.ts` 会拒绝生产启用）。
- 凭据：只使用 SecretRef（`RAGFLOW_API_KEY_SECRET_REF` / `CONTEXT_FORGE_SECRET_REF`）；任何明文 API Key 不得进入资产、版本、日志或本手册。

## 2. 迁移（v62）

### 2.1 升级

```powershell
cd <repo>/governance
npm run migrate
```

或按既有单文件方式应用：`governance/db/migration-v62-p1-context-provider-assets.sql`（expand-only；可重复执行）。

### 2.2 校验

```sql
-- 列
SELECT column_name, data_type, is_nullable
  FROM information_schema.columns
 WHERE table_name='context_provider_definitions'
 ORDER BY ordinal_position;
-- 期望包含 asset_id / asset_version_id / provider_ref / delivery（均 nullable）

-- 索引
SELECT indexname FROM pg_indexes
 WHERE tablename='context_provider_definitions' ORDER BY indexname;
-- 期望包含 idx_context_provider_definitions_asset、
--          uq_context_provider_definitions_asset_version、
--          uq_context_provider_definitions_provider_ref

-- source_kind 允许值
SELECT pg_get_constraintdef(oid) FROM pg_constraint
 WHERE conrelid='context_provider_definitions'::regclass
   AND conname='context_provider_definitions_source_kind_check';
-- 期望包含 'ragflow-index'

-- 历史未绑定 provider（预期：迁移前后不变，四列 NULL）
SELECT count(*) FILTER (WHERE asset_id IS NULL) AS unbound,
       count(*) AS total
  FROM context_provider_definitions;
```

### 2.3 重入验证

同一迁移文件连续应用两次不得报错、不得产生重复索引/重复约束（已由 `p1-context-provider.test.mjs` 的 v62 用例覆盖）。

### 2.4 回滚

只在停用 P1-4 路由与 Provider 解析**之后**执行；不删除审计/生命周期事实：

```sql
DROP INDEX IF EXISTS uq_context_provider_definitions_provider_ref;
DROP INDEX IF EXISTS uq_context_provider_definitions_asset_version;
DROP INDEX IF EXISTS idx_context_provider_definitions_asset;
ALTER TABLE context_provider_definitions DROP CONSTRAINT IF EXISTS context_provider_definitions_source_kind_check;
ALTER TABLE context_provider_definitions ADD CONSTRAINT context_provider_definitions_source_kind_check
  CHECK (source_kind IN ('request-facts', 'knowledge-snapshot'));
ALTER TABLE context_provider_definitions DROP COLUMN IF EXISTS delivery;
ALTER TABLE context_provider_definitions DROP COLUMN IF EXISTS provider_ref;
ALTER TABLE context_provider_definitions DROP COLUMN IF EXISTS asset_version_id;
ALTER TABLE context_provider_definitions DROP COLUMN IF EXISTS asset_id;
```

保留：`asset_definition` / `asset_version` / `asset_lifecycle_event` / `asset_evaluation_runs` / `authorization_decisions` / 已发布 Manifest。

## 3. Provider 注册与绑定（mock 可直接执行）

### 3.1 资产化注册（推荐）

```bash
curl -sS -X POST http://127.0.0.1:8080/api/v1/context-providers \
  -H 'content-type: application/json' \
  -d '{
    "id": "cp.mfg-order-context",
    "name": "Manufacturing order context",
    "sourceKind": "request-facts",
    "supportedScopes": ["ctx.work"],
    "freshnessSeconds": 30,
    "authRequirements": { "roles": [] },
    "tenantId": "tenant-a",
    "assetId": "context.mfg-order",
    "assetVersion": "1.2.0",
    "providerRef": "mfg-order-context@1.2.0",
    "publish": true
  }'
```

预期：`assetization.state='PUBLISHED'`、`assetization.assetVersionId='context.mfg-order@1.2.0'`、`assetization.contentDigest` 为 sha256；`describe.binding.bound=true`。

> `providerRef` 必须显式给出，形如 `<name>@<major>.<minor>.<patch>`（name 不含点），且版本部分与 `assetVersion` 一致。

### 3.2 历史 Provider 受控回填

```bash
curl -sS -X POST http://127.0.0.1:8080/api/v1/context-providers/cp.legacy-facts/bind-asset \
  -H 'content-type: application/json' \
  -d '{ "assetId": "context.legacy-facts", "assetVersion": "1.0.0", "providerRef": "legacy-facts@1.0.0", "tenantId": "tenant-a" }'
```

- 已存在 `eaagp.context/v1` 版本时复用；`content_digest` 与声明复算不一致 → 409，不覆盖。
- 未绑定前：describe 可读；Session/check-access/resolve → `409 CONTEXT_PROVIDER_ASSET_UNBOUND`。

### 3.3 追加 Provider 版本

```bash
curl -sS -X POST http://127.0.0.1:8080/api/v1/context-providers/cp.mfg-order-context/versions \
  -H 'content-type: application/json' \
  -d '{ "version": "1.3.0", "providerRef": "mfg-order-context@1.3.0", "supportedScopes": ["ctx.work"], "freshnessSeconds": 45 }'
```

新版本走完整 `FROZEN → EVALUATED → PUBLISHED`；成功后注册行的 `asset_version_id/provider_ref` 重绑到新版本。

## 4. PDP Policy 种子（必需）

P1 不新增「管理员基线放行」；`context.resolve` 必须由显式 DB policy 授予（契约 §4.3）。

```sql
INSERT INTO policy (subject, resource, action, data_scope, effect)
VALUES ('context-runner', 'context-provider:mfg-order-context@1.2.0', 'context.resolve', 'tenant-a', 'allow');
```

- `subject`：PDP Principal 的 roles（或 node/service 的 subjectId，需带 runtimeBinding）；
- `resource`：`context-provider:<providerRef>`（逐字一致）；
- `data_scope`：Provider 资产租户（`tenant-*`），不要用 `*` 放宽到跨租户；
- 显式 `effect='deny'` 优先。

未种子 policy 时 check-access/resolve 返回 403 `CONTEXT_RESOLVE_DENIED`（默认拒绝，符合 SEC 语义）。

## 5. mock → real 切换

### 5.1 RAGFlow Provider（source_kind=ragflow-index）

| 模式 | 环境变量 | 行为 |
|---|---|---|
| mock（默认） | `RAGFLOW_ADAPTER_MODE=mock`（默认） | 进程内确定性 mock；dataset/indexVersion 由 buildSpecDigest 派生；可重复、无网络 |
| ragflow/remote | `RAGFLOW_ADAPTER_MODE=ragflow` + `RAGFLOW_ENDPOINT` + `RAGFLOW_API_KEY_SECRET_REF` | 构造成功，但 `RemoteRagFlowAdapter` 所有方法 503 `RAGFLOW_REMOTE_NOT_IMPLEMENTED`；**不发网络** |
| 非法/缺配置 | 其它值 / 缺 endpoint 或 secretRef | fail-closed 422/503（不静默降级到 mock） |

Provider 配置（注册时 `config`）：

```json
{
  "engineDatasetId": "ds-<hash>",
  "indexBuildId": "kib.ctx.1",
  "engineIndexVersion": "idx-<hash>",
  "aclRefs": ["acl.ks@v1"],
  "topK": 5
}
```

真实切换步骤（**待 O-02 完成后执行，本卡 NOT RUN**）：

1. 由 RAGFlow 负责人提供 endpoint 与 SecretRef（不落明文）；确认数据脱敏/合成；
2. 设置 `RAGFLOW_ADAPTER_MODE=ragflow` 等环境变量并重启 governance；
3. 用真实 Index Build 产物替换 `engineDatasetId/indexBuildId`；
4. `POST /describe` 确认 `capabilities.sourceKind='ragflow-index'`、`externalSystemCalled=false`；
5. 用 `POST /resolve` 校验 `reference.assetVersionId/assetContentDigest` 与 `sourceRefs[].sourceVersion`；
6. 负向：Provider ACL 拒绝 403 `CONTEXT_PROVIDER_ACCESS_DENIED`；引擎不可用 503 `CONTEXT_PROVIDER_UNAVAILABLE`。

> 在 `RemoteRagFlowAdapter` 真正实现前，`ragflow/remote` 模式仍 503；不得把 mock 结果当作真机验收。

### 5.2 ContextForge（可选 Adapter）

| 模式 | 环境变量 | 行为 |
|---|---|---|
| disabled（默认） | 未设置 / `CONTEXT_FORGE_ADAPTER_MODE=disabled` | describe 标记 `available:false`；resolve 503 `CONTEXT_FORGE_ADAPTER_UNAVAILABLE`；零网络 |
| configured | `CONTEXT_FORGE_ADAPTER_MODE=configured` + `CONTEXT_FORGE_ENDPOINT` + `CONTEXT_FORGE_SECRET_REF` | describe 仍不可用；resolve 503 `CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED`；零网络 |

- ContextForge **不是** P1 核心验收依赖；不得绕过 PDP/PEP；其 ACL 不得当作 EAAGP 授权。
- 选型门槛（版本固定、数据边界、退出机制）完成前保持 disabled/configured 的 fail-closed 状态。

## 6. 故障排查

| 现象 | 码 | 处理 |
|---|---|---|
| 新 Session 引用历史 provider 失败 | `CONTEXT_PROVIDER_ASSET_UNBOUND` (409) | 用 `POST /:id/bind-asset` 受控回填；不要用 SQL 手填四列 |
| describe/check-access 失败 | `CONTEXT_PROVIDER_REF_MISMATCH` (409) | 注册行 `provider_ref` 与绑定版本声明不一致：重绑正确版本或修正声明 |
| Session 语义拒绝 | `CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED` (409) | 版本还在 FROZEN/EVALUATED：发布或走 `/:id/versions` |
| 调用被拒 | `CONTEXT_RESOLVE_DENIED` (403) | 查 `authorization_decisions`（decision/reason/policy_version）；补 DB policy 或修正 Principal 租户/角色 |
| Provider ACL 拒绝 | `CONTEXT_PROVIDER_ACCESS_DENIED` (403) | 检查 `supportedScopes` 与 principal.scopes；RAGFlow 检查 `config.aclRefs` 与文档 aclRef |
| 引擎不可用 | `CONTEXT_PROVIDER_UNAVAILABLE` (503) | 检查 RAGFlow 配置/dataset/index 状态；required 时 fail-closed 属于预期 |
| ContextForge 调用 | `CONTEXT_FORGE_*` (503) | P1 预期 fail-closed；不要在生产启用未选型组件 |
| PDP 存储异常 | `AUTHORIZATION_UNAVAILABLE` (503) | 检查 DB 可用性；权限链路 fail-closed，不返回内容 |

审计查询示例：

```sql
SELECT id, subject, resource, action, decision, reason, policy_version,
       environment->>'sessionId' AS session_id, decided_at
  FROM authorization_decisions
 WHERE resource LIKE 'context-provider:%'
 ORDER BY decided_at DESC LIMIT 20;
```

## 7. 回滚流程（功能级）

1. 停止对 P1-4 新路由的调用（`/bind-asset`、`/:id/versions`），恢复旧 Studio 只读；
2. 执行 §2.4 SQL（先索引/约束，后列）；
3. 保留已发布 Manifest、`asset_*` 生命周期/评估、`authorization_decisions`；
4. 回滚后历史 Manifest 仍可验签；新 Session 不得再引用 context provider（路由已下线）。

## 8. NOT RUN（明确未执行）

- 真实 RAGFlow 部署/索引/检索（O-02）；
- 真实 ContextForge 选型/接入（O-02/D1）；
- 生产部署与生产环境 RBAC 验收；
- P1-5 Runtime Resolve 的 Lease/Manifest Entry/P10 审计检查点（属 P1-5）；
- `npm test` 全量（本卡按模块 + 定向套件回归，见实施注记 §7）。
