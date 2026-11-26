# P1 场景 B 详细规格：QMS 质量记录只读查询 MCP Tool

- 状态：**PROPOSED（P1-1 场景规格，待评审冻结）**
- 日期：2026-11-25
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md` §5 场景 B、§6 D6（FROZEN）；D6 的「真实来源/授权/schema/验收数据」仍需 Human 在 S1 前确认
- 依赖契约：[`phase2-p1-tool-model.md`](./phase2-p1-tool-model.md)、[`phase2-p1-runtime-identity-audit.md`](./phase2-p1-runtime-identity-audit.md)、[`dsh-tool-name-mapping.md`](./dsh-tool-name-mapping.md)、[`phase2-erp-mcp-adapter.md`](./phase2-erp-mcp-adapter.md)（复用同一 MCP 治理模型）
- 对应工作包：P1-2（Tool 链路）、P1-7（身份/审计）、P1-9（真机验收）
- 硬边界：**P1 不做 QMS 写操作**；只读查询；不得用 ERP 换名充当第二系统

> 本工具名 `qms.search_quality_records` 是**冻结的候选绑定**：若 D6 选定 QMS 则为最终工具名；若按备选顺序改选 PLM/MES，则 §2 的命名与字段映射按 §8 调整，但**契约模板（schema 形状、权限、审计、负向）不变**。

## 1. 业务目标与验证价值

验证「独立于 ERP 的第二个真实系统」能走完与 ERP Tool **完全相同**的治理链：

```text
Asset（Tool Asset + MCP Server 资产）
  → 不可变 Version（eaagp.tool/v2，含 schema digest + permissionRef）
  → RolePackage（精确版本）
  → BuildArtifact（TOOL Entry：runtimeToolName/schemaDigest/executionMode/riskClass）
  → SessionManifest → Runtime（节点注册 MCP Server）
  → PDP 工具门 → 实际调用 QMS → 审计（runtime actor 6 字段 + tool_invocations）
```

## 2. 工具契约

> **P1-14 实施注记（2026-11-26）**：真实 QMS（MySQL 8.0 `lcmysql`，
> 表 `qpm_incoming_material_problem`）字段已确认。实际实现的输入/输出以 **§11** 为准
> （`productNo`/`batch`/`defectType`/`from`/`to`/`limit` 与真实列映射）；
> 本节的 `productCode`/`materialCode`/`timeRange`/`cursor` 是 P1-1 提案形态，未按原样实现
> （`productCode` 仅保留为兼容别名）。

### 2.1 身份与路由

| 项 | 值 |
|---|---|
| Asset id（`schema.id`） | `tool.qms.search-quality-records` |
| `name` / `runtimeToolName` | `qms.search_quality_records` |
| `namespace` | `qms` |
| `provider.assetId` | `mcp-server-qms`（`eaagp.mcp-server/v1`） |
| `provider.mcpServerName` | `qms` |
| `protocol` / `protocolVersion` | `MCP` / `2025-06-18` |
| `executionMode` | `gateway`（经 MCP 网关） |
| `security.permissionRef` | `qms.tool.invoke` |
| `security.riskClass` | `READ` |
| `security.dataScopes` | `["qms.quality.read"]` |
| DSH 注册名（预期） | `mcp__qms__qms_search_quality_records_<hash12>`（算法见 `dsh-tool-name-mapping.md` §1.1） |

### 2.2 输入 Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "eaagp.qms.search-quality-records.input/v1",
  "type": "object",
  "additionalProperties": false,
  "anyOf": [{ "required": ["productCode"] }, { "required": ["materialCode"] }],
  "required": ["timeRange"],
  "properties": {
    "productCode": { "type": "string", "pattern": "^[A-Za-z0-9._-]{1,64}$" },
    "materialCode": { "type": "string", "pattern": "^[A-Za-z0-9._-]{1,64}$" },
    "defectType": {
      "type": "string",
      "enum": ["DIMENSION", "APPEARANCE", "MATERIAL", "FUNCTION", "ASSEMBLY", "DOCUMENTATION", "OTHER"]
    },
    "timeRange": {
      "type": "object",
      "additionalProperties": false,
      "required": ["from"],
      "properties": {
        "from": { "type": "string", "format": "date-time" },
        "to": { "type": "string", "format": "date-time" }
      }
    },
    "productionBatch": { "type": "string", "pattern": "^[A-Za-z0-9._-]{1,64}$" },
    "dispositionStatus": {
      "type": "string",
      "enum": ["PENDING", "REWORK", "SCRAP", "CONCESSION", "RETURN_TO_SUPPLIER", "CLOSED"]
    },
    "limit": { "type": "integer", "minimum": 1, "maximum": 100, "default": 20 },
    "cursor": { "type": "string", "maxLength": 512 }
  }
}
```

输入规则：

| 规则 | 失败码 |
|---|---|
| `productCode` 或 `materialCode` 至少一个 | `QMS_QUERY_INVALID`（400） |
| `timeRange.to` 缺省 = `now`；`from ≤ to` | `QMS_QUERY_INVALID` |
| 时间跨度 ≤ 366 天 | `QMS_TIME_RANGE_TOO_WIDE`（422） |
| `limit` 上限 100（防全量导出） | `QMS_QUERY_INVALID` |
| 未声明字段（`additionalProperties:false`） | `QMS_QUERY_INVALID` |
| `cursor` 必须由本工具签发（签名/内容寻址），跨租户/篡改 | `QMS_CURSOR_INVALID`（422） |

### 2.3 输出 Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "eaagp.qms.search-quality-records.output/v1",
  "type": "object",
  "required": ["schemaVersion", "query", "items", "page", "meta"],
  "additionalProperties": false,
  "properties": {
    "schemaVersion": { "const": "eaagp.qms.quality-records/v1" },
    "query": {
      "type": "object",
      "required": ["productCode", "materialCode", "timeRange", "limit"],
      "properties": {
        "productCode": { "type": ["string", "null"] },
        "materialCode": { "type": ["string", "null"] },
        "defectType": { "type": ["string", "null"] },
        "timeRange": { "type": "object" },
        "productionBatch": { "type": ["string", "null"] },
        "limit": { "type": "integer" }
      }
    },
    "items": {
      "type": "array",
      "maxItems": 100,
      "items": {
        "type": "object",
        "required": ["recordId", "defectDescription", "productCode", "occurredAt", "dispositionStatus", "sourceSystem", "sourceVersion", "digest"],
        "additionalProperties": false,
        "properties": {
          "recordId": { "type": "string" },
          "defectType": { "type": ["string", "null"] },
          "defectDescription": { "type": "string", "maxLength": 2000 },
          "severity": { "type": ["string", "null"], "enum": ["CRITICAL", "MAJOR", "MINOR", null] },
          "productCode": { "type": "string" },
          "materialCode": { "type": ["string", "null"] },
          "productionBatch": { "type": ["string", "null"] },
          "occurredAt": { "type": "string", "format": "date-time" },
          "dispositionStatus": { "enum": ["PENDING", "REWORK", "SCRAP", "CONCESSION", "RETURN_TO_SUPPLIER", "CLOSED"] },
          "capaRefs": {
            "type": "object",
            "additionalProperties": false,
            "properties": {
              "eightD": { "type": ["string", "null"] },
              "capa": { "type": ["string", "null"] }
            }
          },
          "sourceSystem": { "const": "QMS" },
          "sourceVersion": { "type": "string" },
          "digest": { "type": "string", "pattern": "^sha256:[0-9a-f]{64}$" }
        }
      }
    },
    "page": {
      "type": "object",
      "required": ["limit", "returned", "truncated"],
      "properties": {
        "limit": { "type": "integer" },
        "returned": { "type": "integer" },
        "truncated": { "type": "boolean" },
        "nextCursor": { "type": ["string", "null"] }
      }
    },
    "meta": {
      "type": "object",
      "required": ["adapterMode", "retrievedAt", "pdpDecisionId", "auditId"],
      "properties": {
        "adapterMode": { "enum": ["mock", "real"] },
        "retrievedAt": { "type": "string", "format": "date-time" },
        "pdpDecisionId": { "type": "string" },
        "auditId": { "type": "string" },
        "toolVersionId": { "type": "string" },
        "sourceLatencyMs": { "type": "integer", "minimum": 0 }
      }
    }
  }
}
```

输出语义：

1. `items.length ≤ limit`；`page.returned === items.length`；`truncated === (nextCursor != null)`；
2. 每条 `digest = digestContent({recordId, defectDescription, occurredAt, dispositionStatus, sourceVersion})`，QA 可抽样复算；
3. `sourceVersion` 是 QMS 侧记录版本/更新时间戳，不得为 `latest`；
4. `adapterMode` 恒为 `mock`/`real`（取自实际 Adapter，不猜测）；mock 只允许在本地/CI 使用，真机验收必须 `real`；
5. 空结果不是错误：`items=[]`、`page.truncated=false`、`meta` 完整。

## 3. 权限模型

### 3.1 四层检查（顺序固定）

| # | 检查 | 失败 |
|---|---|---|
| 1 | Runtime Identity（node/service，tenant，audience，scope 含 `qms.tool.invoke`） | 401 `RUNTIME_IDENTITY_*` / 403 `RUNTIME_IDENTITY_SCOPE_DENIED` |
| 2 | SessionManifest 含该 TOOL Entry，`assetVersionId` 匹配 | 403 `TOOL_NOT_IN_ROLE_PACKAGE` |
| 3 | Grant ACTIVE 且能力含 `qms.search_quality_records@<ver>` | 403 `GRANT_*` / `GRANT_CAPABILITY_NOT_IN_REVISION` |
| 4 | PDP `action='qms.tool.invoke'`、`resource='qms-tool:qms.search_quality_records'` | 403 `TOOL_DENIED` / `QMS_TOOL_DENIED` |

附加：

- 数据范围：`security.dataScopes=['qms.quality.read']` 必须 ⊆ Grant `dataScopes`，否则 Entry 签发阶段即 `MF_ACCESS_SCOPE_NOT_GRANTED`（本场景使用 Manifest `accessScope='data-scope:qms.quality.read'`）；
- QMS 侧的源系统权限：Adapter 不得使用「超级账号」越权读取；查询以服务身份 + 记录级过滤执行，返回前按租户/产品范围过滤；
- 无写权限：任何 `INSERT/UPDATE/DELETE` 语义的调用 → `QMS_WRITE_NOT_SUPPORTED`（405）。

### 3.2 审计

每次调用必须写：

1. `authorization_decisions`：`subject=runtime:<node|service>:<id>`、`action=qms.tool.invoke`、`resource=qms-tool:qms.search_quality_records`、`decision=PERMIT|DENY`、`environment.runtimeActor` 6 字段；
2. `tool_invocations`：`tool_version_id`、`authz_decision_id`、`status`、`duration_ms`、`idempotency_key`（如调用方提供）；
3. `runtime_audit_event`：`action='qms.search_quality_records'`、`item_count`、`denied_count`、`outcome`、6 字段 actor。

## 4. 错误码

| 码 | HTTP | 触发 |
|---|---|---|
| `QMS_TOOL_DENIED` | 403 | PDP/工具门 DENY（Adapter 侧展示） |
| `QMS_TOOL_NOT_FOUND` | 404 | 节点未注册该工具 |
| `QMS_QUERY_INVALID` | 400 | 缺 product/material、字段非法、limit 超限 |
| `QMS_TIME_RANGE_TOO_WIDE` | 422 | 跨度 > 366 天 |
| `QMS_CURSOR_INVALID` | 422 | 游标篡改/跨租户/过期 |
| `QMS_WRITE_NOT_SUPPORTED` | 405 | 任何写语义调用 |
| `QMS_UNAVAILABLE` | 503 | QMS 不可达/超时（`retryable:true`，不编造结果） |
| `QMS_SOURCE_AUTH_FAILED` | 502 | Adapter 到 QMS 的凭据失效（不降级为 mock） |
| `QMS_RESPONSE_INVALID` | 502 | QMS 返回不符合契约（缺必填/类型错/超限） |
| `QMS_TENANT_SCOPE_DENIED` | 403 | 记录级租户/产品范围过滤后为空且请求越界 |

错误响应统一形状（对齐 P0 ERP）：

```json
{
  "isError": true,
  "structuredContent": {
    "error": {
      "domain": "qms", "code": "QMS_QUERY_INVALID", "message": "...",
      "status": 400, "retryable": false, "details": { "field": "timeRange.to", "adapterMode": "real" }
    },
    "_meta": { "adapterMode": "real", "fixture": null }
  },
  "content": [{ "type": "text", "text": "{...同上...}" }]
}
```

## 5. 负向用例（必须全部有证据）

| ID | 场景 | 期望 | 断言 |
|---|---|---|---|
| B-N01 | 未授权（无 PDP allow） | 403 `TOOL_DENIED`/`QMS_TOOL_DENIED` | Decision DENY 1 行；未触达 QMS（无 Adapter 日志） |
| B-N02 | 工具不在会话 Manifest | 403 `TOOL_NOT_IN_ROLE_PACKAGE` | 未触达 QMS |
| B-N03 | Grant 不含该工具能力 | 403 `GRANT_CAPABILITY_NOT_IN_REVISION`/`GRANT_*` | 未触达 QMS |
| B-N04 | 跨租户查询（token tenant-b 调用 tenant-a 会话） | 403 `RUNTIME_IDENTITY_TENANT_MISMATCH` | 审计 DENY |
| B-N05 | 缺 `productCode` 与 `materialCode` | 400 `QMS_QUERY_INVALID` | QMS 无请求 |
| B-N06 | `limit=1000` | 400 `QMS_QUERY_INVALID` | — |
| B-N07 | 时间跨度 400 天 | 422 `QMS_TIME_RANGE_TOO_WIDE` | — |
| B-N08 | 额外字段 `"sql":"..."` | 400 `QMS_QUERY_INVALID`（`additionalProperties:false`） | 防注入面 |
| B-N09 | QMS 不可达 | 503 `QMS_UNAVAILABLE`（`retryable:true`） | 无伪造 items；审计 ERROR |
| B-N10 | QMS 凭据失效 | 502 `QMS_SOURCE_AUTH_FAILED` | 不降级 mock |
| B-N11 | QMS 返回缺 `recordId` | 502 `QMS_RESPONSE_INVALID` | 整批拒绝 |
| B-N12 | 写语义调用（如 `qms.update_disposition`） | 404/405 | 工具不存在或 `QMS_WRITE_NOT_SUPPORTED` |
| B-N13 | 游标跨租户复用 | 422 `QMS_CURSOR_INVALID` | — |
| B-N14 | admin JWT（P0 方式）调用 | 401 `RUNTIME_LEGACY_JWT_FORBIDDEN` | P1-9 必测 |

## 6. 真机验收证据（P1-9）

1. Tool Asset 与 MCP Server 资产行（含 `eaagp.tool/v2` 版本、`content_digest`、`inputDigest/outputDigest`）；
2. RolePackage 固定该 Tool 版本的记录 + BuildArtifact `TOOL` Entry 原文；
3. SessionManifest `TOOL` Entry（`runtimeToolName/schemaDigest/executionMode/riskClass/namespace`）；
4. 节点注册日志：`tools/list` 含 `qms.search_quality_records`，注册名 `mcp__qms__*`；
5. 三次真实查询（有结果 / 空结果 / 大结果分页）的请求与响应（脱敏后）；
6. `authorization_decisions` PERMIT 行、`tool_invocations` 行、`runtime_audit_event` 行（6 字段）；
7. 负向 B-N01..B-N14 命令与输出；
8. Adapter 与 QMS 的真实版本信息（`adapterMode=real`、源系统版本、调用耗时）；
9. 与 ERP Tool 的治理对照表（同一 9 项 Asset Contract Compatibility）。

## 7. 与 ERP Tool 的治理一致性对照（验收要点）

| 项 | ERP（P0 已 PASS） | QMS（P1-2） | 必须一致 |
|---|---|---|---|
| Asset 类型 | `tool` | `tool` | ✅ |
| 版本 schema | `eaagp.tool/v1`→v2 迁移 | `eaagp.tool/v2` | ✅（语义一致） |
| permissionRef | `erp.tool.invoke` | `qms.tool.invoke` | 规则一致 |
| PDP resource | `erp-tool:<name>` | `qms-tool:<name>` | 规则一致 |
| 执行模式 | GATEWAY | GATEWAY | ✅ |
| 审批 | 写需审批 | 只读无需 | 按 riskClass |
| 审计 | `erp_audit_event` + 决策 | `runtime_audit_event` + 决策 + `tool_invocations` | 6 字段一致 |
| 节点白名单 | 5 工具 allowlist | `toolAllowlist` | 语义一致 |
| DSH 名映射 | 逻辑名→`mcp__erp__*` | 逻辑名→`mcp__qms__*` | 算法一致 |

## 8. 备选顺序与切换规则（D6 未定时）

冻结的备选顺序：**QMS → PLM/工艺 → MES 只读 → 其他已有正式 API 系统**。

选择标准（全部满足才可替换）：

1. **真实**：存在可访问的正式系统，非本地伪服务；
2. **可授权**：有独立于 ERP 的权限边界（能证明 QMS/PLM 自己的账号/角色限制）；
3. **可审计**：调用可留痕（源系统侧或 EAAGP 侧至少一方可复核）；
4. **schema 明确**：有稳定字段与版本；
5. **只读**：P1 不做写；
6. **能证明同一治理模型**：走完 Asset→Version→RolePackage→Build→Session→PDP→审计。

替换时的映射（保持契约模板不变）：

| 契约字段 | QMS | PLM/工艺 | MES 只读 |
|---|---|---|---|
| `name` | `qms.search_quality_records` | `plm.search_process_specs` | `mes.query_production_records` |
| `namespace` / server | `qms` | `plm` | `mes` |
| `permissionRef` | `qms.tool.invoke` | `plm.tool.invoke` | `mes.tool.invoke` |
| PDP resource | `qms-tool:<name>` | `plm-tool:<name>` | `mes-tool:<name>` |
| 输出 `sourceSystem` | `QMS` | `PLM` | `MES` |

**决策门**：D6 由 Human 在 S1 结束前确认「系统 / 来源 / 授权方式 / 验收数据」；未确认前 P1-2 只做 mock 链路（S1 出口），真机部分标记 `NOT RUN`，不得用 mock 结果声称场景 B PASS。

## 9. 与 QMS 写操作的边界

- P1 **不实现**任何 QMS 写工具（记录创建/处置状态变更/8D 关闭）；
- 若未来新增写工具，必须：`riskClass='WRITE'`、`requiresApproval=true`、走 SEC 审批 + 幂等 + 写后复核（对齐 ERP 写链 §6.1）；P1 不预留绕过路径；
- 本场景的写边界也适用于备选系统（PLM/MES 均只读）。

## 10. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-25 | P1-1 初版：工具身份、输入/输出 Schema、四层权限、错误码、14 个负向用例、证据要求、ERP 一致性对照、D6 备选与切换规则、只读边界。 |
| 2026-11-26 | P1-14 实施注记（§2 提示 + §11）：真实 QMS MySQL 字段定稿，输入/输出以 §11 为准。 |

## 11. P1-14 实施注记：真实 QMS 字段定稿

- 实现：`governance/src/integrations/qms-mysql-adapter.ts`（只读）、
  `qms-tool-adapter.ts`（契约/工厂）、`qms-core.ts`（错误码）；
- 详细实施说明：`docs/contracts/phase2-p1-tool-implementation-notes.md` §10；
- 部署/切换/轮换/排障：`docs/ops/p1-tool-qms-runbook.md`。

### 11.1 实现输入（取代 §2.2 的提案形态）

```json
{
  "productNo": "3000042352",
  "defectType": "宽度不良/划伤",
  "batch": "26092204",
  "from": "2026-01-01",
  "to": "2026-11-26 23:59:59",
  "limit": 20
}
```

| 参数 | 必填 | 映射 | 语义 |
|---|---|---|---|
| `productNo` | 是（或旧名 `productCode`） | `PART_NO` | 精确匹配 |
| `defectType` | 否 | `FAILURE_MODE` | 精确匹配（真实值是中文复合串） |
| `batch` | 否 | `BATCH` | 精确匹配 |
| `from` | 否 | `CREATED_TIME >=` | wall-clock `YYYY-MM-DD[ HH:MM:SS]`，不做时区换算 |
| `to` | 否 | `CREATED_TIME <=` | 同上；`from > to` → `QMS_QUERY_INVALID` |
| `limit` | 否 | `LIMIT` | 默认 20，上限 50（服务端强制） |

未声明参数（含 `{"sql":"..."}`）一律 `QMS_QUERY_INVALID`；`productCode` 是 P1-2 旧名，
与 `productNo` 同时给出时必须一致。

### 11.2 实现输出（取代 §2.3 的提案形态）

```json
{
  "schemaVersion": "eaagp.qms-quality-records/v1",
  "items": [{
    "recordId": "10845",
    "defectType": "宽度不良/划伤",
    "description": "实际不良描述（UNQUALIFIED_DESCRIPTION，回退 ERROR_DESCRIPTION）",
    "productNo": "3000042352",
    "batch": "26092204",
    "inspectionResult": "不合格",
    "supplier": "某供应商",
    "eightDFormNo": "8D-2026-0001",
    "redressFormNo": null,
    "badAmount": 12.5,
    "createdAt": "2026-11-10T08:00:00.000Z"
  }],
  "total": 1
}
```

- `total` = 本次返回条数（有强制 `LIMIT`，不是全表总数）；
- `createdAt` 由 `CREATED_TIME` 序列化为 ISO-8601；`badAmount` 为数值或 `null`；
- 空结果不是错误：`items=[]`、`total=0`；
- 真实后端 `adapterMode='mysql'`（mock 为 `'mock'`），MCP 响应另带
  `decisionId/authorizationDecisionId/invocationId/resultDigest`。

### 11.3 与本节其余章节的关系

- 权限模型（§3）、错误码（§4，新增 `QMS_DB_*`/`QMS_SOURCE_AUTH_FAILED`/`QMS_RESPONSE_INVALID`）、
  负向用例（§5）、审计（§3.2）**继续有效**；
- §2.2/§2.3 中的 `materialCode`/`timeRange`/`cursor`/`digest`/`sourceVersion` 字段
  **未实现**（P1-14 只读最小闭环）；如后续需要，另立版本并更新 Tool schema digest；
- 输入/输出 schema 的变化会改变 `eaagp.tool/v2` 的 input/output digest，部署时必须
  freeze 新 Tool 版本（NOT RUN，见实施注记 §10.6）。
