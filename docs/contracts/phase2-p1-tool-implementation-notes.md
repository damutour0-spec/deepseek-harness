# P1-2 实施注记：Tool 资产统一治理链路（v58 / Tool v2 / mock 全链 / tool_invocations）

- 状态：**IMPLEMENTED（P1-2，2026-11-25）**
- 对应契约：
  [`phase2-p1-tool-model.md`](./phase2-p1-tool-model.md)、
  [`phase2-p1-asset-unified-contract.md`](./phase2-p1-asset-unified-contract.md)
- ADR：[`0014-unified-asset-model-tool-knowledge-context.md`](../adr/0014-unified-asset-model-tool-knowledge-context.md)
- 实现基线：`governance/db/migration-v58-p1-asset-types.sql`、`governance/src/tools/*`、
  `governance/src/integrations/qms-*`、`governance/test/p1-tool-asset-v2.test.mjs`

> 本文只记录 P1-2 如何落地契约、与契约字面不一致之处、P0 兼容口径与 NOT RUN 边界。
> 契约正文不在本文重写。

## 1. v58 expand-only 迁移

文件：`governance/db/migration-v58-p1-asset-types.sql`（登记于 `governance/db/migrations.mjs`）。

| 变更 | 方式 | 幂等 |
|---|---|---|
| `asset_type('context')` | 新行：`eaagp.context/v1`、`bounded_json`、`manifest_type='CONTEXT'`、`delivery_channels=["REFERENCE"]` | `ON CONFLICT (code) DO NOTHING` |
| `asset_type('mcp-server')` | 新行：`eaagp.mcp-server/v1`、`manifest_type=NULL`、`delivery_channels=[]` | 同上 |
| `asset_type_schema` | 追加 `tool/eaagp.tool/v2`、`knowledge/eaagp.knowledge/v2`、`context/eaagp.context/v1`、`mcp-server/eaagp.mcp-server/v1` | `ON CONFLICT (asset_type_code, schema_version) DO NOTHING` |
| `knowledge.manifest_type` | `'KB' → 'KNOWLEDGE'`（只命中 `manifest_type='KB'`） | 条件 UPDATE，重复执行为 no-op |
| evaluator/adapter | `tool.permission-ref`、`knowledge.digest`、`knowledge.index-binding`、`context.provider-contract`、`mcp-server.transport`；`context-reference` | `ON CONFLICT DO NOTHING` |
| `tool_invocations` | 追加 `tenant_id/session_id/session_manifest_id/tool_asset_id/runtime_tool_name/tool_content_digest/tool_contract_digest/request_id/result_status/result_digest/result_json/occurred_at` + 5 个索引 | `ADD COLUMN IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` |

不变项：

- **不修改 `migration-v53`**；P0 注册的 `eaagp.tool/v1` / `eaagp.knowledge/v1` / `eaagp.ontology/v1` / `eaagp.skill/v1`
  行与 JSON Schema **只读保留**。
- `asset_type.schema_version` 指针保持 P0 值（`tool → eaagp.tool/v1`、`knowledge → eaagp.knowledge/v1`），
  新版本通过显式 `schemaVersion` 引用，避免历史解析口径漂移。
- `tool_invocations` 的既有列（`id/task_run_id/tool_version_id/authz_decision_id/status/result_ref/...`）
  不重命名、不改约束；新列全部可空。

### 1.1 回滚

迁移文件末尾以注释形式给出可执行回滚（迁移 runner 会剥离 `--` 行注释，不会执行）。
回滚顺序：停用 P1 工具路由/运行时 → `knowledge.manifest_type` 反向 UPDATE → 删除 v58 追加的
evaluator/adapter/schema/type 行 → `tool_invocations` DROP COLUMN/INDEX。
**已产生的 `tool_invocations` / `authorization_decisions` 行必须保留**（审计事实不随功能回滚删除）。

## 2. Tool v2 落地

### 2.1 内容模型与校验

实现：`governance/src/tools/tool-contract.ts`。

- `validateToolContentShape`：`schemaVersion=eaagp.tool/v2`、`id/name/runtimeToolName/namespace`、
  `provider{assetId,assetVersionId,mcpServerName}`、`protocol=MCP`、协议版本、`executionMode`、
  `schema.inputSchema/outputSchema`（各 ≤64 KiB，`additionalProperties` 必须显式）、
  `inputDigest/outputDigest` 复算、`security.permissionRef/riskClass/dataScopes/requiresApproval`、
  secret 材料扫描（endpoint/账号/密码/token/SQL 正文一律拒绝）。
- `validateToolV2Content`：额外校验 provider 资产存在、类型为 `mcp-server`、同租户、
  `provider.assetVersionId=<assetId>@<ver>`、版本 `lifecycle_state ∈ {FROZEN,EVALUATED,APPROVED,PUBLISHED}`、
  provider 内容 `eaagp.mcp-server/v1`、`mcpServerName` 一致、`toolAllowlist` 包含 `runtimeToolName`。
- `validateMcpServerV1Content`：`serverName/transport/protocolVersion/endpointRef/secretRef/toolAllowlist/capabilities`；
  只接受引用，不接受秘密原文。

### 2.2 Freeze / 发布路径（复用既有 Asset V2，不新建资产体系）

实现：`governance/src/tools/tool-lifecycle.ts`，注册于 `governance/src/assets/routes.ts`。

- `POST /api/v1/assets/:id/versions`（既有路由）前挂 `preHandler`：
  - `body.schema.schemaVersion` 为 `eaagp.tool/v2` / `eaagp.mcp-server/v1` 时先跑契约校验；
  - 校验失败直接返回域内码（409/422），既有 `freezeAssetVersion` 不执行，不产生半成品版本。
- 同一路由 2xx 后挂 `onSend`：补齐 `asset_version.asset_type_code/type_schema_version`、
  `lifecycle_state=FROZEN`、`compiled_digest`，并回填 `asset_definition.asset_type_code`。
- 发布仍走既有 `POST /api/v1/assets/:id/versions/:version/publish`（要求同 digest 的 passed 评估）。
- `POST /api/v1/asset-types/:code/validate` 对 `tool/eaagp.tool/v2` 与 `mcp-server/eaagp.mcp-server/v1`
  返回 `skeleton:false` 与真 `validatorId`；其余类型仍为 P0 结构骨架。

### 2.3 Digest 三层含义（与契约 §3 的实施差异）

| 值 | 计算 | 存储/用途 |
|---|---|---|
| `schema.inputDigest` / `outputDigest` | `digestContent(schema.inputSchema/outputSchema)` | Tool 内容，freeze 时复算 |
| Tool 契约内容 digest | `digestContent(整个 eaagp.tool/v2 JSON)` | **`asset_version.compiled_digest`**（P1-2 类型投影列） |
| `asset_version.content_digest` | P0 freeze 信封：`digestContent({schema,deps,acl,source})` | Manifest Entry `digest` / 依赖/评估的权威 digest |

**偏差（必须评审确认）**：契约 §3 要求 `asset_version.content_digest = digestContent(整个 tool JSON)`。
P1-2 不修改 `asset-production.ts`（O-03 他人未提交改动），既有 freeze 仍按 P0 信封公式计算，
因此整内容 digest 记录在 `compiled_digest`（可复算、可审计，不作为发布权威）。
Effect：Manifest Entry `digest` 继续等于 `content_digest`（P0 约定），Tool 契约 digest 通过
`compiled_digest` 与 API 视图 `toolContractDigest` 暴露；P1-5 / asset-production 所有者可后续对齐。

## 3. permissionRef → PDP 映射

实现：`toolPdpResource` / `toolPdpBinding`（`tool-contract.ts`）。

```text
action   = security.permissionRef
resource = "<namespace>-tool:<runtimeToolName>"
```

- QMS：`qms.tool.invoke` + `qms-tool:qms.search_quality_records`；
- ERP：`erp.tool.invoke` + `erp-tool:<toolName>`，与 P0 `erp-decisions.ts` 的
  `ERP_TOOL_ACTION` / `erpToolResource()` **逐字一致**（测试断言），ERP 运行时零修改；
- 命名空间串台（qms 使用 `erp-tool:`）在测试中被明确断言禁止。

## 4. QMS mock 全链

实现：

- `governance/src/integrations/qms-tool-adapter.ts`：QMS 占位工具
  `qms.search_quality_records` 的 input/output schema、`eaagp.tool/v2` 内容构造、
  只读 mock Adapter（确定性 fixture）、真实 QMS Adapter 接口预留（`qms` 模式 fail-closed）；
- `governance/src/integrations/qms-mcp-server.ts`：MCP JSON-RPC 子集
  （`initialize/tools/list/tools/call/ping`），每次调用按契约 §6 顺序检查。

链路（`governance/test/p1-tool-asset-v2.test.mjs` 实测）：

```text
asset_definition(mcp-server-qms) + asset_version(mcp-server-qms@1.0.0)
  → Tool 内容 eaagp.tool/v2（provider/permissionRef/schema digest）
  → 既有 freeze → 类型投影（tool / eaagp.tool/v2 / FROZEN / compiled_digest）
  → 发布（同 digest passed 评估）
  → RolePackage(assets.tools=[tool.qms.search_quality_records@1.0.0])
  → POST /api/v1/tool-build-artifacts
      → build_artifact.dependency_manifest.tools[]（exact version/digest/runtimeToolName/permissionRef）
  → package_release + evaluation（测试夹具固定 passed/ACTIVE）
  → issueReleaseManifest → TOOL Entry(delivery=GATEWAY, runtimeToolName, schemaDigest, riskClass=READ)
  → buildSessionManifest → SessionManifest TOOL Entry（签名覆盖、Grant 只授予精确版本）
  → QMS MCP mock 运行时 tools/call
      → tenant / SessionManifest Entry(digest) / Grant capability 精确版本 / dataScopes 收敛
      → PDP: qms.tool.invoke + qms-tool:qms.search_quality_records
      → authorization_decisions(PERMIT/DENY)
      → mock Adapter（adapterMode=mock）
      → tool_invocations(SUCCEEDED/DENIED/FAILED)
  → 审计证据：authorization_decisions + tool_invocations（runtime_audit_event 属 P1-7，未建）
```

`tools/list` 的 `_meta` 暴露 `permissionRef/namespace/toolAssetId/toolAssetVersionId/contentDigest`，
供节点侧 `mcp__qms__*` 映射与 `permission-pep` 预检使用（节点包改造属 P1-8b/T-04，本卡未执行）。

## 5. tool_invocations 接线

实现：`governance/src/tools/tool-invocation.ts`。

- 写入方：QMS MCP 运行时（成功/拒绝/失败三态）；P0 表从 0 行变为有真实行。
- 必填关联：`tenant_id`、`task_run_id`（P0 NOT NULL 外键，运行时上下文必须提供 task）、
  `tool_asset_id`、`tool_version_id`、`runtime_tool_name`、`tool_content_digest`、
  `authz_decision_id`、`request_id`、`result_status`、`result_digest`、`result_json`。
- 幂等：`id = tinv_<32hex>` 内容寻址（tenant/session/task/toolVersion/requestId/idempotencyKey），
  `ON CONFLICT (id) DO NOTHING`；同请求重放不重复记账。
- `result_digest = digestContent(result_json)`，测试从 DB JSONB 回读复算。
- 已进入执行但台账写入失败 → 不返回成功结果（fail-closed，`TOOL_INVOCATION_NOT_RECORDED`）。

样例（测试实测，字段节选）：

```json
{
  "id": "tinv_bf20f3dc3d74a001d8c4a3fd0a0d8aaa",
  "tenant_id": "tenant-a",
  "session_id": "ses.qms.1",
  "task_run_id": "run.qms.1",
  "tool_asset_id": "tool.qms.search_quality_records",
  "tool_version_id": "tool.qms.search_quality_records@1.0.0",
  "runtime_tool_name": "qms.search_quality_records",
  "authz_decision_id": "ad_tool_eede9e35e4ec2e89cb11eb342a37d90c",
  "status": "SUCCEEDED",
  "tool_content_digest": "sha256:01b3e3f7…",
  "result_digest": "sha256:be95fd22…",
  "result_status": "SUCCEEDED"
}
```

## 6. 错误码（域内，不进入 `TARGET_ERROR_CODES`）

`TOOL_ASSET_NOT_FOUND`、`TOOL_ASSET_ID_MISMATCH`、`TOOL_PROVIDER_VERSION_NOT_FOUND`、
`TOOL_PROVIDER_TYPE_INVALID`、`TOOL_PROVIDER_REF_MISMATCH`、`TOOL_SCHEMA_DIGEST_MISMATCH`、
`TOOL_NAME_MISMATCH`、`TOOL_PROTOCOL_UNSUPPORTED`、`TOOL_PERMISSION_REF_INVALID`、
`TOOL_SECRET_MATERIAL_FORBIDDEN`、`TOOL_EXECUTION_MODE_INVALID`、`TOOL_NOT_IN_ROLE_PACKAGE`、
`TOOL_DENIED`、`TOOL_AUTHORIZATION_UNAVAILABLE`、`TOOL_INVOCATION_NOT_RECORDED`、
`TOOL_RUNTIME_BINDING_INVALID`、`QMS_QUERY_INVALID`、`QMS_ADAPTER_NOT_CONFIGURED`、
`QMS_ADAPTER_FAILED`、`QMS_WRITE_NOT_SUPPORTED`（保留）、`MF_LEGACY_ENTRY_TYPE_FORBIDDEN`（P1-5 接线）。

复用既有：`ASSET_VERSION_ALREADY_EXISTS`、`ASSET_EVALUATION_REQUIRED`、`ASSET_TYPE_CONTENT_INVALID`、
`ASSET_LEGACY_SCHEMA_PROMOTION_REQUIRED`、`ASSET_VERSION_NOT_PUBLISHED`。

## 7. P0 兼容说明

1. **ERP 运行时零变化**：本卡未修改 `integrations/erp-*`；PDP action/resource 映射由同一公式产生，
   测试断言 `erp.tool.invoke` / `erp-tool:*` 逐字不变。
2. **`eaagp.tool/v1` 资产继续可读**：v1 schema 行只读保留；`loadToolRuntimeBinding` 对新运行时要求 v2，
   v1 资产继续经 P0 既有构建/运行路径消费，不被删除、不改 digest。
3. **KB/MEMORY 只读兼容**：`normalizeManifestEntries` 仍接受 `KB/MEMORY`（历史 Manifest 可验签）；
   新增 `assertNoLegacyEntryTypes` 与 `MF_LEGACY_ENTRY_TYPE_FORBIDDEN` 提供新产物门。
   由于 `asset-production.ts`（`USAGE_TYPE_TO_ENTRY`）本卡禁止修改，**强制接线属 P1-5**，
   本卡只交付可执行断言 + 单测。
4. **Manifest 生成器不改**：ReleaseManifest/SessionManifest 由既有 P0 函数产出；本卡只新增
   tools-only BuildArtifact 入口与运行时消费，不改变 P0 Entry 字段。
5. **未新增第二套资产/版本/发布表**；类型/版本/评估器/适配器均为追加行。

## 8. 偏差与 NOT RUN

### 偏差

| # | 偏差 | 原因 | 影响/后续 |
|---|---|---|---|
| D-1 | 契约 §3 的整内容 digest 记在 `compiled_digest`，`content_digest` 仍是 P0 信封公式 | `asset-production.ts` 禁止修改（O-03） | P1-5/资产所有者对齐；Entry digest 语义不变 |
| D-2 | freeze 类型投影在 `onSend`，不是同事务 | 既有 freeze 路由不在允许改动范围 | 与 P0-2 lifecycle observer 同口径；失败时版本无类型投影，需重新 freeze（幂等键阻止） |
| D-3 | 新构建门 `MF_LEGACY_ENTRY_TYPE_FORBIDDEN` 未接入 `USAGE_TYPE_TO_ENTRY` | 同上 | P1-5 接线；本卡单测覆盖断言 |
| D-4 | `riskClass` 在 QMS Tool 内容中额外镜像到顶层 | P0 `collectManifestEntries` 读顶层 `riskClass` | 兼容投影；P1-5 改映射后可移除 |
| D-5 | `POST /assets/:id/drafts/:draftId/freeze` 未接 Tool v2 校验 | 该路径在 `asset-production.ts` | 仅影响 draft 直冻；建议 P1-5 统一 |
| D-6 | 新增 `POST /api/v1/tool-build-artifacts`（tools-only 构建入口） | 让 `dependency_manifest.tools` 可被 P1-2 交付；不替代 P0 `/api/v1/build-artifacts` | P1-5 可合并为统一构建入口 |

### NOT RUN / 未验证

- **真实 QMS**（连接、授权、数据、写操作）：D6 未决；`QMS_ADAPTER_MODE=qms` 直接 fail-closed；
- 真实节点/DSH GUI 的 MCP 注册与 `mcp__qms__*` 映射、`permission-pep` QMS 白名单（T-04/T-05，节点包不在本卡允许目录）；
- `runtime_audit_event` 6 字段运行审计（P1-7）；
- 真实 ERP E2E 重跑（本卡未改 ERP 代码；P0 回归由全量套件覆盖）；
- 生产数据库 v58 应用与回滚演练（仅 embedded PostgreSQL 测试验证）。

## 9. 证据与命令

```powershell
cd governance
node --import tsx --test test/p1-tool-asset-v2.test.mjs
node --import tsx --test test/asset-*.test.mjs
node --import tsx --test test/p07-*.test.mjs
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
```

测试输出包含 `[evidence] dependency_manifest.tools`、`[evidence] ReleaseManifest TOOL entry`、
`[evidence] SessionManifest TOOL entry`、`[evidence] tool_invocations row` 四段可复核 JSON。

## 10. P1-14：QMS 真实后端（MySQL 8.0 只读）+ MCP 接线

状态：**IMPLEMENTED（代码 + fake-pool 单测）**；真实 QMS 联调/部署 **NOT RUN**
（由 Manager 部署后按 `docs/ops/p1-tool-qms-runbook.md` 执行）。

### 10.1 实现位置

| 文件 | 职责 |
|---|---|
| `governance/src/integrations/qms-core.ts` | 域内错误码、`QmsAdapterError`、结果 schema 版本（共享项，避免 Tool/MySQL 模块运行时循环依赖） |
| `governance/src/integrations/qms-mysql-adapter.ts` | SecretRef 解析、懒建池、参数化 SELECT、查询超时、行映射、错误收敛 |
| `governance/src/integrations/qms-tool-adapter.ts` | Tool 内容/schema、`QmsSearchQuery`/`QmsQualityRecord`、`normalizeQmsQuery`、mock 镜像、`QMS_DB_MODE` 工厂 |
| `governance/src/integrations/qms-mcp-server.ts` | 零改动接入：仍是 `createQmsMcpServer({ db, binding, adapter })`，只改 `instructions` 文案 |
| `governance/test/p1-14-qms-mysql-adapter.test.mjs` | fake pool：注入/超时/连接失败/密码不泄漏/limit/空结果/SecretRef/模式选择 |

依赖：`governance/package.json` 新增运行时依赖 `mysql2@^3.24.6`（`package-lock.json` 同步；
生产容器 `npm ci --omit=dev` 安装）。驱动按 `createRequire` 懒加载，tsc 不依赖 mysql2 类型。

### 10.2 字段映射（`qpm_incoming_material_problem`）

| 契约字段 | SQL | 归一化 |
|---|---|---|
| `recordId` | `ID` | `String`；缺失 → `QMS_RESPONSE_INVALID`（整批拒绝） |
| `defectType` | `FAILURE_MODE` | `string \| null` |
| `description` | `COALESCE(UNQUALIFIED_DESCRIPTION, ERROR_DESCRIPTION)` | `string`（两者空 → `""`） |
| `productNo` | `PART_NO` | `string`（输入过滤列） |
| `batch` | `BATCH` | `string \| null`（输入过滤列） |
| `inspectionResult` | `INSPECTION_RESULT` | `string \| null` |
| `supplier` | `SUPPLIER_NAME` | `string \| null` |
| `eightDFormNo` | `RELEVANCE_8D_FORM_NO` | `string \| null` |
| `redressFormNo` | `RELEVANCE_REDRESS_FORM_NO` | `string \| null` |
| `badAmount` | `BAD_AMOUNT` | `number \| null`（DECIMAL 字符串 → 有限数值） |
| `createdAt` | `CREATED_TIME` | `Date` → ISO-8601；DATETIME 按 UTC 解释（`timezone:'Z'`） |

输入映射：`productNo` → `PART_NO`（冻结列）；`defectType` → `FAILURE_MODE`（精确匹配）；
`batch` → `BATCH`（精确匹配）；`from`/`to` → `CREATED_TIME` 闭区间（wall-clock，
`YYYY-MM-DD` 或 `YYYY-MM-DD HH:MM:SS`，不做时区换算）；`limit` 默认 20、上限 50。

### 10.3 SQL（唯一语句，文本为常量）

```sql
SELECT ID AS recordId, CREATED_TIME AS createdAt, PART_NO AS productNo, BATCH AS batch,
       FAILURE_MODE AS defectType,
       COALESCE(UNQUALIFIED_DESCRIPTION, ERROR_DESCRIPTION) AS description,
       INSPECTION_RESULT AS inspectionResult, SUPPLIER_NAME AS supplier,
       RELEVANCE_8D_FORM_NO AS eightDFormNo, RELEVANCE_REDRESS_FORM_NO AS redressFormNo,
       BAD_AMOUNT AS badAmount
FROM qpm_incoming_material_problem
WHERE PART_NO = ?
  [AND FAILURE_MODE = ?] [AND BATCH = ?]
  [AND CREATED_TIME >= ?] [AND CREATED_TIME <= ?]
ORDER BY CREATED_TIME DESC, ID DESC
LIMIT ?
```

- 只有 `SELECT` 文本是常量；调用方输入全部进入 `values[]`（mysql2 客户端转义），
  不做字符串拼接；`assertReadOnlySql` 拒绝非 SELECT、分号、`--`、`/*`；
- 池选项 `multipleStatements:false`、`namedPlaceholders:false`；账号侧仅 SELECT（纵深防御）；
- `LIMIT` 永远追加；直接调用 Adapter 时非法 limit（0/负数/非整数/字符串）兜底为 20，
  >50 截断为 50；`normalizeQmsQuery` 对 1..50 之外直接 `QMS_QUERY_INVALID`；
- `total` 是**本次返回条数**（不额外执行 `COUNT(*)`，避免二次扫描 2.9 万行表）。

### 10.4 配置

| 变量 | 默认 | 说明 |
|---|---|---|
| `QMS_DB_MODE` | `mock` | `mock`（测试/离线）\| `mysql`（生产真实只读后端）；未知值 fail-closed |
| `QMS_MYSQL_SECRET` | `file:/run/secrets/qms-mysql.json` | 只允许 SecretRef：`env:<NAME>`（值为 JSON）或 `file:<path>` |
| `QMS_MYSQL_HOST` / `QMS_MYSQL_PORT` / `QMS_MYSQL_DATABASE` | 未设 | 非敏感覆盖（优先于 SecretRef payload，便于指向只读副本）；不设则用 payload |
| `QMS_DB_POOL_MAX` | 4 | 连接池上限（1..10） |
| `QMS_DB_CONNECT_TIMEOUT_MS` | 5000 | 建连超时（100..10000） |
| `QMS_DB_QUERY_TIMEOUT_MS` | 8000 | 单次查询（含取连接）总预算（100..10000，**硬上限 10s**） |
| `QMS_MYSQL_PASSWORD` | — | **明文哨兵**：出现即 `QMS_DB_CONFIG_INVALID`，永不接受 |
| `QMS_ADAPTER_MODE` | `mock` | P1-2 历史开关；`qms` 已退役 → fail-closed（提示改用 `QMS_DB_MODE=mysql`） |

SecretRef 文件格式（root 0600，容器只读挂载）：

```json
{"host":"10.0.6.179","port":3306,"database":"lcmysql","user":"eaagp_ro","password":"<secret>"}
```

`QMS_DB_MODE=mysql` 时构造 adapter **不读盘、不联网**；首次查询才解析 SecretRef/建池，
配置/密钥错误 fail-closed（不降级 mock、不缓存失败为成功）。

### 10.5 错误码（域内，不进入 `TARGET_ERROR_CODES`）

在既有 `QMS_QUERY_INVALID` / `QMS_ADAPTER_NOT_CONFIGURED` / `QMS_ADAPTER_FAILED` /
`QMS_WRITE_NOT_SUPPORTED` 之外新增：

| 码 | 触发 |
|---|---|
| `QMS_DB_CONFIG_INVALID` | 配置/SecretRef/JDBC 字段非法（明文密码、非 SecretRef、端口越界、缺字段） |
| `QMS_DB_DRIVER_UNAVAILABLE` | `mysql2/promise` 未安装/API 不符 |
| `QMS_DB_CONNECT_FAILED` | 建池/取连接失败（ECONNREFUSED、PROTOCOL_CONNECTION_LOST 等） |
| `QMS_DB_QUERY_FAILED` | SELECT 执行失败（SQL 错误等） |
| `QMS_DB_QUERY_TIMEOUT` | 超过 `QMS_DB_QUERY_TIMEOUT_MS`（连接被 destroy） |
| `QMS_SOURCE_AUTH_FAILED` | MySQL 1045/1044/1142 等认证/授权失败（不降级 mock） |
| `QMS_RESPONSE_INVALID` | 行缺 `recordId` / 返回形状非法（整批拒绝） |

错误 message 只含阶段 + 安全错误码（`QMS MySQL read failed (ER_NO_SUCH_TABLE)`），
**不转发**驱动原始 `message`/`sqlMessage`（可能含 `user@host`、连接串、SQL），
details 仅 `{stage, mysqlCode, timeoutMs}`；密码不进入日志/错误/审计/`configView`。
`tool_invocations.result_json` 只落 `{code, message}`，不含凭证。

### 10.6 与 P1-2 契约的差异（需部署注意）

| # | 差异 | 影响 |
|---|---|---|
| D-1 | 输入 schema 增补 `productNo`/`batch`，`productCode` 保留为 deprecated 别名；输出 item 字段集按真实 QMS 定稿 | `buildQmsToolV2Content()` 的 input/output digest 变化 → **部署时必须 freeze 新的 Tool 版本**（`tool.qms.search_quality_records@<new>`）并重签 RolePackage/ReleaseManifest/SessionManifest；旧版本保留只读。本卡不执行 freeze/部署 |
| D-2 | `adapterMode` 取值新增 `mysql`（真实），`mock` 不变 | 消费方按 `adapterMode === 'mock'` 判 fixture；`mysql` 是真实数据 |
| D-3 | 真实后端 `defectType` 为**精确匹配** `FAILURE_MODE`（样例 `宽度不良/划伤`） | 复合缺陷串需要调用方按完整值查；不做模糊/分词 |
| D-4 | `total` = 返回条数（非全量） | 分页语义：用 `limit` 上限 50 控制；如需总数另立契约（会扫全表） |
| D-5 | 时间边界为 QMS wall-clock，不做时区换算 | 调用方按库内时间传 `YYYY-MM-DD[ HH:MM:SS]` |
| D-6 | `.env.example` / `deploy/docker-compose.prod.yml` 的 QMS 配置段 | P1-13 提交后补入：`.env.example` 增加 P1-14 段（示例 `QMS_DB_MODE=mock`）；生产 compose 显式默认 `QMS_DB_MODE=mysql` / `QMS_MYSQL_SECRET=file:/run/secrets/qms-mysql.json` / 池与超时；`.env.prod` 仍可覆盖。compose 变更未部署（NOT RUN） |

### 10.7 测试与证据

```powershell
cd governance
node --import tsx --test test/p1-14-qms-mysql-adapter.test.mjs   # 19 pass（fake pool，无外部依赖）
node --import tsx --test test/p1-tool-asset-v2.test.mjs          # 11 pass（P1-2 全链回归）
node --import tsx --test test/p07-*.test.mjs                     # P0-7 ERP 回归
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit   # 0 error
```

`p1-14` 覆盖：SQL 常量/参数化/字段别名、注入字符串只进 values、只读守卫、limit 边界、
productNo/productCode 归一化、行映射（DECIMAL/Date/NULL）、空结果、池复用与关闭、
查询超时（destroy/≤10s 上限/迟到 settle 吞掉）、取连接超时、建池失败可重试、
认证失败、SQL 失败、密码不泄漏（message/details/JSON/configView/明文 env）、
SecretRef file/env 解析、模式选择、MCP server 接线（名称/permissionRef/schema）。

真实 QMS 联调（连接、授权、真实数据、错误注入、轮换）**NOT RUN**。
