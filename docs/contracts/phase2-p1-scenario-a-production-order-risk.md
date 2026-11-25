# P1 场景 A 详细规格：生产订单开工风险分析（Knowledge RAG + ERP 只读）

- 状态：**PROPOSED（P1-1 场景规格，待评审冻结）**
- 日期：2026-11-25
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md` §5 场景 A（FROZEN）、§8 验收底线
- 依赖契约：[`phase2-p1-knowledge-model.md`](./phase2-p1-knowledge-model.md)、[`phase2-p1-manifest-knowledge-context.md`](./phase2-p1-manifest-knowledge-context.md)、[`phase2-p1-tool-model.md`](./phase2-p1-tool-model.md)、[`phase2-p1-runtime-identity-audit.md`](./phase2-p1-runtime-identity-audit.md)、[`phase2-erp-mcp-adapter.md`](./phase2-erp-mcp-adapter.md)
- 对应工作包：P1-3（Knowledge/Index Build）、P1-4（Context Provider）、P1-5（Manifest/Resolve）、P1-9（真机验收）
- P0 回归边界：**复用 P0 ERP 只读能力，不新增任何 ERP 业务/字段/写操作**

> 本规格只定义**可测试的输入、输出、权限、版本、证据与负向用例**；具体 Prompt 与模型选择不属本规格冻结范围。

## 1. 业务目标

针对指定生产订单，分析**未来 24–48 小时开工风险**，覆盖四类：

| `category` | 中文 | 主要依据 |
|---|---|---|
| `MATERIAL_KITTING` | 物料齐套 | ERP 工单/备料/可用量/齐套（P0 只读工具） |
| `SUBSTITUTE_MATERIAL` | 替代料限制 | 知识：物料替代规则 + ERP 物料信息 |
| `INCOMING_QUALITY` | 来料质量 | 知识：来料检验标准 + 质量异常处理规范 +（可选）QMS/ERP 质量记录 |
| `PROCESS_REQUIREMENT` | 工艺要求 | 知识：工艺规范 + Context Provider 订单上下文 |

输出必须是**可审查风险清单**（每条有依据、影响范围、建议动作），不是泛泛摘要。

## 2. 参与组件与数据边界

```text
调用方（控制台/任务）
  → RUN：创建 Task/TaskRun（固定 Release/Artifact/Manifest/Grant）
  → SessionManifest：
        TOOL       : erp.query_work_order / erp.query_work_order_materials /
                     erp.query_inventory_availability / eaagp.check_kitting
        KNOWLEDGE  : knowledge.mfg-craft-spec / knowledge.substitute-rule /
                     knowledge.incoming-inspection-standard / knowledge.quality-exception-sop
        CONTEXT    : context.mfg-order（provider: cp.mfg-order-context）
        ONTOLOGY   : ontology.erp-kitting（P0 既有，可选）
  → Agent（节点）
      → Knowledge Provider（RAGFlow Adapter）  [Runtime Resolve + PDP]
      → Context Provider（订单上下文）          [Runtime Resolve + PDP]
      → ERP MCP 工具（P0 只读）                 [Tool 门 PDP]
  → 输出 RiskReport（JSON） + 审计 + 证据
```

数据边界：

- Knowledge 使用**合成/脱敏**文档（D1：测试环境 + 脱敏/合成数据；禁止复制生产凭证/客户数据）；
- ERP 只读真实数据（P0 已验收的 4 读工具 + `eaagp.check_kitting` 内部计算）；
- 不写 ERP/QMS；不新增 ERP 查询。

## 3. 任务输入 Schema

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "eaagp.scenario-a.request/v1",
  "type": "object",
  "required": ["schemaVersion", "orderNo", "horizonHours"],
  "additionalProperties": false,
  "properties": {
    "schemaVersion": { "const": "eaagp.scenario-a.request/v1" },
    "orderNo": { "type": "string", "pattern": "^[A-Za-z0-9._-]{1,32}$" },
    "horizonHours": { "type": "integer", "enum": [24, 48] },
    "anchorAt": { "type": "string", "format": "date-time" },
    "focusCategories": {
      "type": "array",
      "minItems": 1,
      "maxItems": 4,
      "items": { "enum": ["MATERIAL_KITTING", "SUBSTITUTE_MATERIAL", "INCOMING_QUALITY", "PROCESS_REQUIREMENT"] }
    },
    "locale": { "type": "string", "enum": ["zh-CN", "en-US"], "default": "zh-CN" },
    "notes": { "type": "string", "maxLength": 500 }
  }
}
```

规则：

- `anchorAt` 缺省 = TaskRun 创建时间；`horizon = [anchorAt, anchorAt + horizonHours]`；
- `focusCategories` 缺省 = 四类全查；
- `orderNo` 必须能在 ERP 解析到唯一工单；解析失败 → `A_ORDER_NOT_FOUND`（不猜测、不编造）。

## 4. 输出 Schema（RiskReport）

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "eaagp.scenario-a.risk-report/v1",
  "type": "object",
  "required": ["schemaVersion", "generatedAt", "order", "horizon", "summary", "risks", "trace"],
  "additionalProperties": false,
  "properties": {
    "schemaVersion": { "const": "eaagp.scenario-a.risk-report/v1" },
    "generatedAt": { "type": "string", "format": "date-time" },
    "order": {
      "type": "object",
      "required": ["orderNo", "productCode", "quantity", "unit"],
      "properties": {
        "orderNo": { "type": "string" },
        "productCode": { "type": "string" },
        "productName": { "type": "string" },
        "quantity": { "type": "number", "minimum": 0 },
        "unit": { "type": "string" },
        "dueAt": { "type": "string", "format": "date-time" },
        "workCenter": { "type": "string" }
      }
    },
    "horizon": {
      "type": "object",
      "required": ["hours", "from", "to"],
      "properties": {
        "hours": { "enum": [24, 48] },
        "from": { "type": "string", "format": "date-time" },
        "to": { "type": "string", "format": "date-time" }
      }
    },
    "summary": {
      "type": "object",
      "required": ["overall", "riskCount", "blockingCount"],
      "properties": {
        "overall": { "enum": ["HIGH", "MEDIUM", "LOW"] },
        "riskCount": { "type": "integer", "minimum": 0 },
        "blockingCount": { "type": "integer", "minimum": 0 },
        "summaryText": { "type": "string", "maxLength": 1000 }
      }
    },
    "risks": {
      "type": "array",
      "maxItems": 50,
      "items": {
        "type": "object",
        "required": ["riskId", "category", "severity", "title", "description", "evidence", "recommendedActions"],
        "additionalProperties": false,
        "properties": {
          "riskId": { "type": "string", "pattern": "^R-[0-9]{3}$" },
          "category": { "enum": ["MATERIAL_KITTING", "SUBSTITUTE_MATERIAL", "INCOMING_QUALITY", "PROCESS_REQUIREMENT"] },
          "severity": { "enum": ["BLOCKING", "HIGH", "MEDIUM", "LOW"] },
          "title": { "type": "string", "maxLength": 120 },
          "description": { "type": "string", "maxLength": 2000 },
          "impactScope": {
            "type": "object",
            "properties": {
              "orders": { "type": "array", "items": { "type": "string" } },
              "workCenters": { "type": "array", "items": { "type": "string" } },
              "quantityAtRisk": { "type": "number", "minimum": 0 },
              "delayHours": { "type": "number", "minimum": 0 }
            }
          },
          "evidence": {
            "type": "array",
            "minItems": 1,
            "items": {
              "type": "object",
              "required": ["kind", "sourceRef", "observedAt", "digest"],
              "additionalProperties": false,
              "properties": {
                "kind": { "enum": ["ERP_QUERY", "KNOWLEDGE", "CONTEXT"] },
                "tool": { "type": "string" },
                "queryRef": { "type": "string" },
                "observedAt": { "type": "string", "format": "date-time" },
                "sourceRef": { "type": "string" },
                "sourceVersion": { "type": "string" },
                "contentDigest": { "type": "string", "pattern": "^sha256:[0-9a-f]{64}$" },
                "digest": { "type": "string", "pattern": "^sha256:[0-9a-f]{64}$" },
                "knowledge": {
                  "type": "object",
                  "required": ["assetId", "assetVersionId", "indexBuildId", "providerRef"],
                  "properties": {
                    "assetId": { "type": "string" },
                    "assetVersionId": { "type": "string" },
                    "indexBuildId": { "type": "string" },
                    "providerRef": { "type": "string" },
                    "chunkId": { "type": "string" }
                  }
                },
                "context": {
                  "type": "object",
                  "properties": {
                    "providerRef": { "type": "string" },
                    "contextHash": { "type": "string" },
                    "section": { "type": "string" }
                  }
                }
              }
            }
          },
          "basis": { "type": "array", "items": { "type": "string" }, "maxItems": 10 },
          "recommendedActions": {
            "type": "array",
            "minItems": 1,
            "items": {
              "type": "object",
              "required": ["actionId", "description", "priority"],
              "properties": {
                "actionId": { "type": "string", "pattern": "^ACT-[0-9]{3}$" },
                "description": { "type": "string", "maxLength": 500 },
                "ownerRole": { "type": "string" },
                "priority": { "enum": ["P0", "P1", "P2"] },
                "deadlineHint": { "type": "string", "maxLength": 120 }
              }
            }
          },
          "confidence": { "enum": ["HIGH", "MEDIUM", "LOW"] }
        }
      }
    },
    "assumptions": { "type": "array", "items": { "type": "string" }, "maxItems": 10 },
    "limitations": { "type": "array", "items": { "type": "string" }, "maxItems": 20 },
    "trace": {
      "type": "object",
      "required": ["sessionId", "taskId", "manifestDigest", "knowledgeEntries"],
      "properties": {
        "sessionId": { "type": "string" },
        "taskId": { "type": "string" },
        "manifestDigest": { "type": "string", "pattern": "^sha256:[0-9a-f]{64}$" },
        "releaseManifestDigest": { "type": "string" },
        "grantId": { "type": "string" },
        "knowledgeEntries": {
          "type": "array",
          "items": {
            "type": "object",
            "required": ["assetId", "assetVersionId", "indexBuildId", "providerRef", "digest"],
            "properties": {
              "assetId": { "type": "string" },
              "assetVersionId": { "type": "string" },
              "indexBuildId": { "type": "string" },
              "providerRef": { "type": "string" },
              "digest": { "type": "string" }
            }
          }
        },
        "contextEntries": { "type": "array", "items": { "type": "object" } },
        "toolCalls": { "type": "integer", "minimum": 0 },
        "pdpDecisionIds": { "type": "array", "items": { "type": "string" } },
        "retrievalRunIds": { "type": "array", "items": { "type": "string" } }
      }
    }
  }
}
```

### 4.1 语义约束（QA 必须机检，不靠人读）

1. `summary.riskCount === risks.length`；`summary.blockingCount === risks.filter(severity==='BLOCKING').length`；
2. 每条 risk 至少 1 条 `evidence`；
3. 若 `focusCategories` 或默认全查中含四类中的任一类，则 `risks` 必须覆盖该类**至少一次**（无风险也要给 `severity=LOW` 的「未发现风险」条目，`evidence` 仍需有 ERP/知识依据）；
4. 每条 `KNOWLEDGE` evidence 必须带完整 `knowledge{assetId,assetVersionId,indexBuildId,providerRef}`，且与 `trace.knowledgeEntries` 中的某一项逐字一致；
5. `trace.knowledgeEntries` 必须与 SessionManifest 的 KNOWLEDGE Entry 集合一致（数量与 `assetVersionId/indexBuildId/digest` 全部相等）；
6. `digest` 每条 evidence 必填（格式合法）；知识证据额外 MUST 带 `contentDigest`（= 命中 chunk 的摘要），且二者不要求相等；
7. 不得出现 `evidence.kind='KNOWLEDGE'` 但 `sourceVersion` 为 `latest`/`stable` 之类的非精确值；
8. 若某类风险的唯一知识来源被拒绝访问，必须写入 `limitations`（含 `KNOWLEDGE_ACCESS_DENIED` 与 assetId），**不得**用模型常识补齐该条风险。

## 5. 权限与失败语义

| 场景 | 期望 | 错误/表现 |
|---|---|---|
| 无权访问某 Knowledge 资产 | 检索拒绝，不返回 chunk | 403 `KNOWLEDGE_ACCESS_DENIED`；RiskReport 中该类风险降级为 `confidence=LOW` + `limitations` |
| 无权访问订单/跨租户 | ERP 工具拒绝 | P0 既有 `ERP_TOOL_DENIED` / `TENANT_ACCESS_DENIED`；任务失败 |
| Grant 已过期/撤销 | 会话内 Resolve 拒绝 | `GRANT_EXPIRED` / `GRANT_REVOKED` / `RT_REVOCATION_EPOCH_STALE` |
| 索引构建被废弃 | Resolve 拒绝 | `KNOWLEDGE_INDEX_BUILD_DEPRECATED`；不得返回旧内容 |
| Provider 不可用（required） | 任务失败 | 503 `KNOWLEDGE_PROVIDER_UNAVAILABLE` |
| Provider 不可用（非 required） | 降级继续 | 200 + `dataComplete:false` + `limitations` |
| 版本被替换（新版本发布） | 本会话仍用旧版本直到会话结束 | `trace` 中记录旧 `assetVersionId/indexBuildId`；新会话用新版本 |
| 任务超时/Agent 未检索 | 任务失败 | `A_RETRIEVAL_NOT_CALLED`（验收判据：`retrievalRunIds` 非空） |

## 6. 版本区分（验收第 4 条）

准备两个 Knowledge 版本（合成数据）：

| 版本 | 内容差异 | 期望 |
|---|---|---|
| `knowledge.substitute-rule@1.0.0` | 允许 304 替代 316L（无额外限制） | 会话 S1 引用 v1 build1 → RiskReport 不出现「替代料限制」BLOCKING |
| `knowledge.substitute-rule@2.0.0` | 明确「304 不得用于食品接触面」+ 新增审批要求 | 会话 S2 引用 v2 build2 → 出现 `SUBSTITUTE_MATERIAL` BLOCKING，evidence 指向 v2 build2 |

机检断言：

- `S1.trace.knowledgeEntries[substitute].assetVersionId === 'knowledge.substitute-rule@1.0.0'`；
- `S2....assetVersionId === 'knowledge.substitute-rule@2.0.0'`；
- 两次的 `indexBuildId` 不同、`digest` 不同；
- 同一会话内请求另一版本 → `RT_ENTRY_VERSION_MISMATCH`（不允许运行时切版本）；
- 版本 `DEPRECATED` 后新会话 → `KNOWLEDGE_VERSION_DEPRECATED`。

## 7. Manifest 固定 Reference/IndexBuild（验收第 5 条）

- SessionManifest 中每个 KNOWLEDGE Entry 必须同时含 `assetVersionId` 与 `indexBuildId`，且 `delivery='REFERENCE'`；
- 证据：打印 SessionManifest 原始 JSON（含签名）、`entries[].digest`、以及 `GET /api/v1/knowledge/index-builds/:id` 的 `document_manifest_digest/engine_index_version/status`，两者 `assetVersionId/indexBuildId` 必须一致；
- QA 用 `verifySessionManifest` 重新验签 + 复核 digest。

## 8. 负向用例（必须全部有自动化或脚本证据）

| ID | 场景 | 期望 | 断言 |
|---|---|---|---|
| A-N01 | 知识资产未授权（PDP DENY） | 403 `KNOWLEDGE_ACCESS_DENIED` | 响应无 chunk；`runtime_audit_event` DENY 1 行；RiskReport `limitations` 含 assetId |
| A-N02 | 请求的 `assetVersionId` 不在 Manifest | 409 `RT_ENTRY_VERSION_MISMATCH` | 无 provider 调用日志 |
| A-N03 | 请求的 `indexBuildId` 非本会话固定值 | 409 `RT_ENTRY_VERSION_MISMATCH` | 无 provider 调用 |
| A-N04 | 索引构建 DEPRECATED | 409 `KNOWLEDGE_INDEX_BUILD_DEPRECATED` | 不返回旧 chunk |
| A-N05 | 版本 DEPRECATED | 409 `KNOWLEDGE_VERSION_DEPRECATED` | 新会话拒绝 |
| A-N06 | Grant 过期 | 403 `GRANT_EXPIRED` | 审计 DENY；不调用 Provider |
| A-N07 | Grant 撤销（epoch+1） | 403 `RT_REVOCATION_EPOCH_STALE` | 审计 DENY |
| A-N08 | 跨租户 orderNo | P0 `ERP_TOOL_DENIED`/`TENANT_ACCESS_DENIED` | 不泄露数据 |
| A-N09 | Provider 返回其他版本 chunk | 502 `RT_PROVIDER_RESULT_MISMATCH` | 整批丢弃，无输出 |
| A-N10 | 未调用检索（模型常识作答） | 验收失败 `A_RETRIEVAL_NOT_CALLED` | `retrievalRunIds` 为空即失败 |
| A-N11 | 输出缺 `trace` 或 `knowledgeEntries` 与 Manifest 不一致 | 验收失败 `A_TRACE_MISMATCH` | schema + 一致性机检 |
| A-N12 | 风险项无 evidence | 验收失败 `A_EVIDENCE_MISSING` | JSON Schema `minItems:1` |

## 9. 证据包要求（P1-9）

1. `request.json`（按 §3 schema 校验通过）；
2. `risk-report.json`（按 §4 schema 校验通过 + §4.1 机检脚本输出）；
3. SessionManifest 原文（含签名、`entries[]`、`contentDigest`）+ `verifySessionManifest` 结果；
4. Knowledge 版本与 Index Build 记录（`content_digest`、`document_manifest_digest`、`verification_digest`、`engine_index_version`、`status=PUBLISHED`）；
5. `runtime_audit_event` 行（每次 `knowledge.retrieve`/`context.resolve`，6 字段齐全）；
6. `authorization_decisions` 行（PERMIT 与 DENY 各≥1）；
7. Provider 检索原始响应摘要（`retrievalRunId`、命中 chunkId、`contentDigest`）；
8. 负向用例 A-N01..A-N12 的执行命令与输出；
9. 版本区分（§6）两次运行的报告 diff；
10. NOT RUN 项如实标注（例如 RAGFlow 若未部署则场景 A 无法 PASS，需注明替代 provider）。

## 10. 验收清单（对应 v1.0 §5 六条）

| v1.0 验收 | 本规格落点 | 判定 |
|---|---|---|
| 1. Agent 实际调用 Knowledge Provider | §4.1(4)(5)、§9(7) | `retrievalRunIds` 非空 + audit 行 |
| 2. 输出含来源、知识版本、digest | §4 evidence/trace、§4.1(4)(6) | 机检 |
| 3. 无权限知识被拒绝访问 | A-N01 | 403 + DENY 审计 |
| 4. 版本更新后新旧可区分 | §6 | 两会话对比 |
| 5. Manifest 固定 Reference/IndexBuild | §7 | Manifest 原文 + building 记录 |
| 6. 输出为可审查风险清单 | §4 schema + §4.1 语义 | schema + 机检 |

## 11. 与 P0 ERP 回归的边界

- 只使用 P0 已验收的 4 个只读工具 + `eaagp.check_kitting`；
- 不新增 ERP 查询、字段、写操作；E2E-1/E2E-2 的只读断言必须仍 PASS（P1-9 回归项）；
- ERP 工具资产迁移到 `eaagp.tool/v2` 后（见 tool 契约 §4.3），`permissionRef='erp.tool.invoke'` 与 `erp-tool:` 资源命名保持不变。

## 12. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-25 | P1-1 初版：输入/输出 JSON Schema、证据语义、权限与失败矩阵、版本区分、Manifest 固定、12 个负向用例、证据包与验收映射。 |
