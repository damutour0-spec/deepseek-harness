# P1 Tool 模型契约（Tool Asset / MCP Server / Connector 边界与 ERP 兼容）

- 状态：**PROPOSED（P1-1 契约，待评审冻结）**
- 日期：2026-11-25
- 归属：ASSET（资产身份/版本）+ GW/PEP（执行授权）+ Adapter（实际调用）
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md` §3.2（FROZEN）；ADR-0014；ADR-0018；ADR-0010
- 上游：[`phase2-p1-asset-unified-contract.md`](./phase2-p1-asset-unified-contract.md)、[`dsh-tool-name-mapping.md`](./dsh-tool-name-mapping.md)、[`phase2-erp-mcp-adapter.md`](./phase2-erp-mcp-adapter.md) §4.7/§6、[`asset-lifecycle-events.md`](./asset-lifecycle-events.md)
- 实现基线：`governance/src/tool-studio.ts`、`governance/src/tools/*`、`governance/db/migration-v39-tool-connector-s3.sql`（`tool_runtime_bindings` / `connector`）、`migration-v53`（`eaagp.tool/v1` 骨架）、`governance/src/integrations/erp-mcp-*`

> **一句话**：Tool 是 Agent 可调用的**操作契约**，它引用一个 MCP Server 资产版本；MCP Server 是工具提供者；Connector 是到外部系统的连接与秘密引用。三者可组合但不可合并。

> **实施注记（P1-2，2026-11-25）**：本契约的落地实现、digest 存储口径（`content_digest` vs `compiled_digest`）、
> freeze 钩子、QMS mock 全链、`tool_invocations` 接线与偏差见
> [`phase2-p1-tool-implementation-notes.md`](./phase2-p1-tool-implementation-notes.md)；
> 切换真实 QMS 见 [`docs/ops/p1-tool-qms-runbook.md`](../ops/p1-tool-qms-runbook.md)。

## 1. 三个对象的边界（P1 冻结）

| 对象 | 定义 | 权威 | 存什么 | 不存什么 |
|---|---|---|---|---|
| **MCP Server** | 通过 MCP 协议暴露一组工具的运行时提供者 | ASSET（`asset_type_code='mcp-server'`） | `serverName`、`transport(stdio|http)`、`endpointRef`/`commandRef`、`secretRef`、`protocolVersion`、`toolAllowlist[]`、`capabilities[]` | 单工具 schema、参数约束、权限点 |
| **Connector** | 到外部业务系统的连接配置（P0 `connector` 表） | ASSET/GW 配置边界（非 AssetVersion） | `endpointRef`、`secretRef`、`data_scope`、`risk_level`、健康快照 | 工具契约、MCP 协议细节 |
| **Tool** | 一次可调用的操作契约（输入/输出 schema、执行模式、权限点、风险） | ASSET（`asset_type_code='tool'`） | `name`、`provider(assetId,assetVersionId)`、`protocol`、`schema(inputDigest,outputDigest)`、`security.permissionRef`、`executionMode`、`runtimeToolName` | endpoint、账号、secret、业务数据 |

依赖方向固定：`Tool → MCP Server（版本）→ Connector（可选）`。反向引用（Connector 指向 Tool、MCP Server 内嵌 Tool 列表作为权限来源）一律禁止。

P1 范围声明（不扩大）：

- **不做**完整 Connector Center（不做连接器市场、健康调度中心、多协议注册中心）；
- `mcp-server` 类型只承载「P1 用到的 MCP 提供者声明」，字段集合按本契约冻结，不做通用 MCP 注册协议；
- Connector 继续沿用 P0 表与语义，P1 不新增 Connector 资产类型。

## 2. Tool Asset 内容（`asset_version.schema`，`eaagp.tool/v2`）

```json
{
  "schemaVersion": "eaagp.tool/v2",
  "id": "tool.qms.search-quality-records",
  "name": "qms.search_quality_records",
  "runtimeToolName": "qms.search_quality_records",
  "displayName": "质量记录查询",
  "description": "按产品/物料、缺陷类型与时间范围查询 QMS 不合格记录（只读）",
  "provider": {
    "assetId": "mcp-server-qms",
    "assetVersionId": "mcp-server-qms@1.0.0",
    "mcpServerName": "qms"
  },
  "protocol": "MCP",
  "protocolVersion": "2025-06-18",
  "executionMode": "gateway",
  "schema": {
    "inputDigest": "sha256:<64hex>",
    "outputDigest": "sha256:<64hex>",
    "inputSchema": { "type": "object", "required": ["productCode"], "additionalProperties": false },
    "outputSchema": { "type": "object", "required": ["schemaVersion", "items"] }
  },
  "security": {
    "permissionRef": "qms.tool.invoke",
    "riskClass": "READ",
    "dataScopes": ["qms.quality.read"],
    "requiresApproval": false
  },
  "namespace": "qms",
  "riskLevel": "read-only",
  "sideEffects": {
    "modifiesFileSystem": false,
    "callsExternalAPI": true,
    "writesToDatabase": false,
    "sendsMessages": false,
    "other": []
  }
}
```

### 2.1 字段规则

| 字段 | 类型 | 必填 | 规则 |
|---|---|---|---|
| `schemaVersion` | string | ✅ | 固定 `eaagp.tool/v2` |
| `id` | string | ✅ | 必须等于 `asset_definition.id`（`assetId`），`^tool\.[a-z0-9][a-z0-9._-]{1,120}$`；不一致 → `TOOL_ASSET_ID_MISMATCH` |
| `name` | string | ✅ | 逻辑工具名，`^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_]*$`（`namespace.op`），全局唯一（同租户内） |
| `runtimeToolName` | string | ✅ | MCP `tools/list` 的 raw name，必须与 `name` 相等（P1 冻结；不等 → `TOOL_NAME_MISMATCH`） |
| `provider.assetId` | string | ✅ | 指向 `asset_type_code='mcp-server'` 的资产 |
| `provider.assetVersionId` | string | ✅ | 必须 `= <assetId>@<versionLabel>` 且该版本 `lifecycle_state ∈ {FROZEN,EVALUATED,APPROVED,PUBLISHED}` |
| `provider.mcpServerName` | string | ✅ | DSH 注册 server 名（`mcp__<server>__…` 的 `<server>`），必须与 provider 版本内容一致 |
| `protocol` | enum | ✅ | P1 仅 `MCP` |
| `protocolVersion` | string | ✅ | 协商版本之一（`2025-06-18`/`2025-03-26`/`2024-11-05`） |
| `executionMode` | enum | ✅ | `gateway`/`connector`/`local`（与 P0 一致，小写；Manifest Entry 的 `metadata.executionMode` 大写归一） |
| `schema.inputSchema` / `outputSchema` | object | ✅ | 有界 JSON Schema（各 ≤64 KiB），`additionalProperties` 必须显式 |
| `schema.inputDigest` / `outputDigest` | digest | ✅ | 见 §3；必须可复算一致 |
| `security.permissionRef` | string | ✅ | `^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$`，建议 `<namespace>.tool.invoke` |
| `security.riskClass` | enum | ✅ | `READ`/`WRITE`/`ADMIN`（P1 QMS 只读 = `READ`） |
| `security.dataScopes` | string[] | ✅ | 空数组表示不额外声明数据范围；非空时必须 ⊆ Grant `dataScopes` 才能进 Entry |
| `security.requiresApproval` | boolean | ✅ | `WRITE`/`ADMIN` 必须 `true`（P1 QMS 写操作不实现） |
| `riskLevel`/`sideEffects`/`tags`/`owner`/`displayName` | — | 可选 | 复用 P0 Tool Studio 字段，语义不变 |

**禁止**：endpoint、账号、密码、token、secret、SQL 文本、任何业务数据样例；出现 → `TOOL_SECRET_MATERIAL_FORBIDDEN`（422）。

### 2.2 MCP Server 内容（`eaagp.mcp-server/v1`）

```json
{
  "schemaVersion": "eaagp.mcp-server/v1",
  "serverName": "qms",
  "transport": "http",
  "endpointRef": "endpoint.qms-mcp",
  "secretRef": "secret.qms-mcp-credential",
  "protocolVersion": "2025-06-18",
  "toolAllowlist": ["qms.search_quality_records"],
  "capabilities": ["stateless-tools"],
  "connectorRef": "connector.qms"
}
```

- `serverName` 必须匹配 `^[a-z][a-z0-9-]{1,31}$`；
- `endpointRef`/`secretRef` 只存引用；secret 实体只在 `C:\eaagp\secrets`（P1-8b）或 Secret Store；
- `toolAllowlist` 是**节点级**白名单（与 P0 ERP 的 5 工具白名单同语义），不等于授权；授权仍由 `permissionRef` + PDP 决定；
- 一个 MCP Server 版本可被多个 Tool 引用；一个 Tool 只能引用一个 Server 版本。

## 3. Schema Digest 规则

```text
inputDigest  = digestContent(inputSchema)
outputDigest = digestContent(outputSchema)
```

- 复用 `governance/src/compiler.ts` 的 `digestContent`/`canonicalJson`（键序无关）；
- freeze 时复算；不一致 → `TOOL_SCHEMA_DIGEST_MISMATCH`（409）；
- Entry `metadata.schemaDigest` 为 **AssetVersion.contentDigest**（P0 约定），与 `inputDigest/outputDigest` 不同层，不得混用（判断改为在 Tool 契约中显式说明）：
  - `asset_version.content_digest` = 整个 `eaagp.tool/v2` 内容的 digest；
  - `schema.inputDigest/outputDigest` = 仅 schema 子树；
  - Manifest Entry `digest` = `asset_version.content_digest`。

`contentDigest` 复算公式：

```text
contentDigest = digestContent(整个 eaagp.tool/v2 JSON)
```

> 实现要求：P1-2 在 freeze 路径对 `asset_version.schema` 整体调用 `digestContent`，与 DB 列 `asset_version.content_digest` 逐字比较；本契约只要求「同内容可复算、异内容必不同」，并在测试中锁定一个固定向量。

## 4. `permissionRef` → PDP 映射（与 P0 ERP 完全兼容）

### 4.1 通用规则

```text
action   = security.permissionRef                       // 例：qms.tool.invoke
resource = "<namespace>-tool:<runtimeToolName>"         // 例：qms-tool:qms.search_quality_records
principal = 运行身份（node/service）+ delegatedBy（服务端派生，ADR-0018）
```

- `<namespace>` 取 `schema.namespace`；
- 每次 `tools/call` 都求值（读工具同样要授权）；`Ontology.toolRefs`/Manifest 注入**不是授权**；
- 拒绝必须有 `authorization_decisions` 行（`decision='DENY'` + `reason`）与 `runtime_audit_event` DENY 行；
- PDP 不可用/未认证 → fail-closed 503（`AUTHORIZATION_UNAVAILABLE`）。

### 4.2 与 P0 ERP 的逐项对齐

| 项 | P0 现状（E2E-1/2 已 PASS） | P1 Tool v2 表达 | 是否改变行为 |
|---|---|---|---|
| 逻辑工具名 | `erp.query_work_order` 等 5 个 | `name`/`runtimeToolName` 同值 | 否 |
| PDP action | `erp.tool.invoke`（硬编码） | `security.permissionRef='erp.tool.invoke'` | 否（映射后同值） |
| PDP resource | `erp-tool:<toolName>` | `<namespace>-tool:<runtimeToolName>` = `erp-tool:...` | 否 |
| 执行模式 | `GATEWAY`（MCP HTTP/stdio） | `executionMode='gateway'` | 否 |
| 工具白名单 | 节点 5 工具 allowlist + `toolAllow` 映射 | MCP Server `toolAllowlist` + RolePackage `toolAllow` | 否（来源更明确） |
| DSH 注册名 | `mcp__erp__<raw>_<hash12>`；server 来自 `ERP_MCP_SERVER_NAME` | `provider.mcpServerName='erp'` 为权威；映射算法不变 | 否（仅来源替换，算法冻结） |
| 审计 | `erp_audit_event` + 决策行 | 加 6 字段 actor（P1-7） | additive |
| 写审批 | `ERP_REQUIRE_WRITE_APPROVAL` + 非自审 | `security.requiresApproval=true` + 既有审批链 | 否 |

### 4.3 P0 ERP Tool 资产的迁移（不重建、不改运行时）

1. **现状**：P0 的 ERP Tool 资产是 `eaagp.tool/v1`（骨架 + Studio 字段），经 `role_package_assets` 引用并由 `collectManifestEntries` 产出 `TOOL` Entry；运行时由 `erp-mcp-*` 与 `permission-pep` 消费。
2. **P1 迁移路径（推荐）**：
   - 新建 1 个 `mcp-server` 资产 `mcp-server-erp`，版本内容为上表 `serverName='erp'` + `transport` + `endpointRef/secretRef` + 现有 5 工具 allowlist；
   - 为每个 ERP Tool 创建**新 AssetVersion**（`eaagp.tool/v2`），内容由 v1 派生：`runtimeToolName` 不变、`provider.assetVersionId=mcp-server-erp@<ver>`、`protocol='MCP'`、`schema.inputDigest/outputDigest` 由 v1 schema 复算、`security.permissionRef='erp.tool.invoke'`；
   - RolePackage 改引 v2 版本，重新 Build；旧 v1 版本保留可读（历史 Manifest 可回放）。
3. **兼容保证**（验收必须证明）：
   - 运行时 `tools/call` 的行为、错误码、审计形状与 P0 完全一致；
   - `permission-pep` 的 `toolAllow` 映射结果不变（逻辑名 → `mcp__erp__*`）；
   - 不需要修改 ERP Adapter 的 PDP 调用（action/resource 同值）；
   - P0 E2E-1/E2E-2 的只读回归仍 PASS。
4. **禁止**：修改 P0 的 `eaagp.tool/v1` 行；删除旧 Tool 资产；在迁移中改变 `erp.tool.invoke` 语义或资源命名。

## 5. 生命周期与发布门

复用 Asset V2 七态；Tool 特有门：

| 门 | 规则 | 失败码 |
|---|---|---|
| freeze | `provider.assetVersionId` 存在、版本已冻结、`mcpServerName` 一致、两个 schema digest 可复算 | `TOOL_PROVIDER_VERSION_NOT_FOUND` / `TOOL_SCHEMA_DIGEST_MISMATCH` |
| EVALUATED | `asset_type_evaluator` 的 `tool.input-output-schema`、`tool.secret-scan`、`tool.risk-param-constraints` 通过 | `ASSET_EVALUATION_REQUIRED`（既有） |
| PUBLISHED | `riskClass=WRITE|ADMIN` 需 SEC 审批（沿用 `lifecycle_policy.requiresApproval`） | `ASSET_APPROVAL_REQUIRED`（既有） |
| 进入 RolePackage | 只允许 PUBLISHED 版本（P0 既有构建门禁） | `ASSET_VERSION_DEPRECATED` / 构建门禁码 |

## 6. 运行时权限检查点（Tool 调用链）

```text
Agent tools/call
  → DSH permission-pep（可见性/allow 集，fail-closed）
  → MCP Server（qms/erp）
      → 身份：RIT（node/service）+ audience/tenant/scope（P1-7）
      → 会话：SessionManifest 存在且 ACTIVE/READY；Entry(type=TOOL, ref=toolId, version) 匹配
      → Grant：ACTIVE、含 tool capability（`<toolId>@<version>`）、未过期/撤销
      → PDP：action=permissionRef，resource=<namespace>-tool:<runtimeToolName>
      → 决策落 `authorization_decisions`；DENY → 工具不执行
      → 执行 → 审计（runtime actor 6 字段 + tool_version_id + decision_id）
  → 返回（含 adapterMode + 错误形状）
```

- 任一步失败 fail-closed；工具门拒绝不触达外部系统；
- `tool_invocations` 必须写一行（P0 表存在但无写入方，P1-2 接线）。

## 7. 错误码（域内新增，不进入 `TARGET_ERROR_CODES`）

| 码 | HTTP | 触发 |
|---|---|---|
| `TOOL_ASSET_NOT_FOUND` | 404 | 工具资产不存在/跨租户 |
| `TOOL_ASSET_ID_MISMATCH` | 409 | `schema.id ≠ asset_definition.id` |
| `TOOL_PROVIDER_VERSION_NOT_FOUND` | 409 | `provider.assetVersionId` 不存在或未冻结 |
| `TOOL_PROVIDER_TYPE_INVALID` | 422 | `provider.assetId` 不是 `mcp-server` 类型 |
| `TOOL_PROVIDER_REF_MISMATCH` | 409 | `mcpServerName` 与 provider 版本不一致 |
| `TOOL_SCHEMA_DIGEST_MISMATCH` | 409 | `inputDigest/outputDigest` 复算不一致 |
| `TOOL_NAME_MISMATCH` | 422 | `name ≠ runtimeToolName` |
| `TOOL_PROTOCOL_UNSUPPORTED` | 422 | `protocol ≠ MCP` 或版本不受支持 |
| `TOOL_PERMISSION_REF_INVALID` | 422 | `permissionRef` 格式非法 |
| `TOOL_SECRET_MATERIAL_FORBIDDEN` | 422 | 内容含 endpoint/secret/正文 |
| `TOOL_EXECUTION_MODE_INVALID` | 422 | `executionMode` 非法或与 Entry delivery 冲突 |
| `TOOL_NOT_IN_ROLE_PACKAGE` | 403 | 调用了本会话未授权的工具 |
| `TOOL_DENIED` | 403 | PDP DENY（非 ERP 专用） |
| `TOOL_AUTHORIZATION_UNAVAILABLE` | 503 | PDP/存储不可用（fail-closed） |
| `QMS_WRITE_NOT_SUPPORTED` | 405 | P1 不接受 QMS 写工具调用 |

复用既有：`ERP_TOOL_DENIED`、`ERP_TOOL_NOT_FOUND`、`ERP_AUTHORIZATION_UNAVAILABLE`、`SM_MODE_MISMATCH`、`MF_INVALID_DELIVERY`（语义不变）。

## 8. 验收用例

- **TL-01**：创建 `mcp-server-qms@1.0.0` + `tool.qms.search_quality_records`（`eaagp.tool/v2`）→ freeze 成功；篡改 `inputDigest` → `TOOL_SCHEMA_DIGEST_MISMATCH`。
- **TL-02**：`provider.assetVersionId` 指向未冻结版本 → 409 `TOOL_PROVIDER_VERSION_NOT_FOUND`。
- **TL-03**：RolePackage 引用 Tool v2 → BuildArtifact `TOOL` Entry 含 `runtimeToolName/schemaDigest/executionMode/riskClass/namespace`；Session 可签发。
- **TL-04**：节点注册 → `tools/list` 可见 `qms.search_quality_records`；`permission-pep` 解析为 `mcp__qms__qms_search_quality_records[_hash]`。
- **TL-05**：无 PDP allow → 调用返回 `TOOL_DENIED`（403），`authorization_decisions` 1 行 DENY，`tool_invocations` 无 SUCCEEDED 行。
- **TL-06**：ERP Tool v2 迁移后，P0 E2E-1 只读 4 工具 + `eaagp.check_kitting` 回归 PASS，PDP action/resource 与 P0 逐字一致。
- **TL-07**：`permissionRef='qms.tool.invoke'` 时 resource 必须是 `qms-tool:<name>`；写成 `erp-tool:` → 断言失败（防止命名空间串台）。
- **TL-08**：Tool 内容含 `"password":"..."` → 422 `TOOL_SECRET_MATERIAL_FORBIDDEN`。

## 9. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-25 | P1-1 初版：三对象边界、`eaagp.tool/v2` 与 `eaagp.mcp-server/v1` 字段、digest 规则、permissionRef→PDP 映射、ERP 迁移路径、检查点与验收。 |
