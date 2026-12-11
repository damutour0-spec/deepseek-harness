# 场景 A 使用说明：Manifest KNOWLEDGE/CONTEXT REFERENCE + Runtime Resolve

- 适用：P1-5（与 P1-3 Knowledge、P1-4 Context Provider、P1-7 RIT 联用）
- 场景规格：[`../contracts/phase2-p1-scenario-a-production-order-risk.md`](../contracts/phase2-p1-scenario-a-production-order-risk.md) §2（参与组件与数据边界）
- 契约：[`../contracts/phase2-p1-manifest-knowledge-context.md`](../contracts/phase2-p1-manifest-knowledge-context.md)
- 运行手册：[`p1-5-manifest-knowledge-context-runbook.md`](./p1-5-manifest-knowledge-context-runbook.md)
- 真实性边界：本轮 RAGFlow 为进程内确定性 mock；真实 RAGFlow / ERP 真机 **NOT RUN**（O-02 / P1-9）。本文不构成真机验收结论。

## 1. 场景 A 里这两类 Entry 做什么

场景 A（生产订单开工风险分析）需要四类依据，其中两类**不是工具、也不是正文**，而是「引用」：

| Entry | 场景 A 用途 | 实际内容在哪里 |
|---|---|---|
| `KNOWLEDGE` | 替代料限制、来料检验标准、质量异常处理 SOP、工艺规范 | Knowledge Version 的 Document Manifest + Index Build；正文由 Knowledge Provider（RAGFlow Adapter）在运行期检索 |
| `CONTEXT` | 订单上下文（工单/工序/实时事实） | Context Provider（`cp.mfg-order-context`）；正文由 Provider 在运行期按当前 Session/Task 解析 |

Manifest 只固定「取哪份知识的哪个版本与哪次索引、用哪个 provider、在什么范围内、是否必需」；
`SessionManifest` 里**没有**知识正文/endpoint/secret，只有 REFERENCE 元数据（被签名覆盖）。

## 2. 会话内可用的两类 Entry（示例）

```json
{
  "type": "KNOWLEDGE",
  "ref": "knowledge.substitute-rule",
  "assetId": "knowledge.substitute-rule",
  "version": "1.3.0",
  "assetVersionId": "knowledge.substitute-rule@1.3.0",
  "indexBuildId": "kib.substitute-rule.20261125.1",
  "providerRef": "ragflow-provider@1.0.0",
  "delivery": "REFERENCE",
  "digest": "sha256:…",
  "accessScope": "tenant:tenant-a",
  "required": true,
  "mandatory": true,
  "metadata": { "schemaVersion": "eaagp.knowledge/v2", "indexBuildDigest": "sha256:…", "retrievalMode": "hybrid" }
}
```

```json
{
  "type": "CONTEXT",
  "ref": "context.mfg-order",
  "assetId": "context.mfg-order",
  "version": "1.2.0",
  "assetVersionId": "context.mfg-order@1.2.0",
  "indexBuildId": null,
  "providerRef": "mfg-order-context@1.2.0",
  "delivery": "REFERENCE",
  "digest": "sha256:…",
  "accessScope": "tenant:tenant-a",
  "required": true,
  "mandatory": true,
  "metadata": { "schemaVersion": "eaagp.context/v1", "supportedSections": ["work", "realtime"], "sourceKind": "request-facts" }
}
```

## 3. Agent 侧调用顺序（运行时）

```text
1. E-01 创建会话（Manifest：TOOL + KNOWLEDGE* + CONTEXT + ONTOLOGY?）
2. E-02 拉取 Manifest → E-03 提交 Ready（装载 REFERENCE 元数据，不取正文）
3. 任务执行时按需检索：
      KNOWLEDGE_SEARCH → POST /api/v1/runtime/resolve {kind:"KNOWLEDGE_SEARCH", entryRef, assetVersionId, indexBuildId, request.query}
      CONTEXT_RESOLVE  → POST /api/v1/runtime/resolve {kind:"CONTEXT_RESOLVE",  entryRef, assetVersionId, indexBuildId:null, request.section}
4. ERP 只读工具门（P0 既有，独立 PDP）
5. 汇总 RiskReport + 每个结论引用 sourceRef/sourceVersion/contentDigest + decisionId/auditId
```

关键约束（契约 §4.2）：

- `indexBuildId` 在会话内不可变；请求必须逐字等于 Manifest 中的值，否则 `409 RT_ENTRY_VERSION_MISMATCH`；
- **每次**检索都过 PDP（`knowledge.retrieve` / `context.resolve`），不启用 Decision 缓存；
  撤销/过期立即生效（Lease + revocationEpoch + RIT epoch）；
- Provider ACL 拒绝时不返回任何 chunk（required → 403；optional → 空 + `limitations`）；
- Build/版本在会话内被废弃 → 下次 Resolve 拒绝（`RT_ENTRY_VERSION_MISMATCH`），**不回落旧内容**。

## 4. 风险类别与证据映射（写报告时用）

| category | 依据来源 | 报告里必须带的证据字段 |
|---|---|---|
| `MATERIAL_KITTING` | ERP 工单/备料/齐套 | tool 调用 `decisionId` / `auditId`（P0） |
| `SUBSTITUTE_MATERIAL` | KNOWLEDGE（`knowledge.substitute-rule`）+ ERP 物料 | item 的 `sourceRef/sourceVersion/contentDigest` + `entryRef/assetVersionId/indexBuildId` + `decisionId/auditId` |
| `INCOMING_QUALITY` | KNOWLEDGE（检验标准 / 异常 SOP） | 同上 |
| `PROCESS_REQUIREMENT` | KNOWLEDGE（工艺规范）+ CONTEXT（订单上下文） | KNOWLEDGE item 证据 + CONTEXT item `sourceRef/sourceVersion/contentDigest` |

- `dataComplete=false` 时（optional Entry 的 Provider 不可用/ACL 拒绝）报告必须显式标注该类别证据不完整，
  **不得**把缺失当“无风险”；`limitations` 原样进入报告 trace。
- 报告只能引用 Provider 返回的 `sourceRef/sourceVersion` 与 `contentDigest`，不得编造文档号/版本号。

## 5. 每类 Entry 的授权前置（部署检查单）

1. **节点能力**：节点已上报 `knowledge.reference.v1`（KNOWLEDGE）与 `context.provider.v1`（CONTEXT）；
   未上报时 required Entry 会让会话签发失败（`SM_REQUIRED_ENTRY_UNAVAILABLE`）。
2. **Grant 能力**：Grant 的 `allowedCapabilities.knowledge` 必须逐条声明 Manifest 里的 `knowledgeId@version`；
   未声明 → `SM_KNOWLEDGE_NOT_GRANTED`（required 时）。
3. **PDP policy**（SEC 显式 DB 行，无管理员基线放行）：
   - subject = 节点主体 id（如 `node-001`）/ `runtime:node:<id>`；
   - `action='knowledge.retrieve'`，`resource='knowledge:<assetId>@<version>'`；
   - `action='context.resolve'`，`resource='context-provider:<providerRef>'`；
   - `data_scope=<tenant>`（租户隔离）。
4. **Provider 绑定**：CONTEXT 必须已绑定 `eaagp.context/v1` PUBLISHED 版本（否则 `CONTEXT_PROVIDER_ASSET_UNBOUND`）；
   KNOWLEDGE 版本与 Index Build 都是 PUBLISHED。
5. **RIT**：`aud='eaagp-runtime-resolve'`，scope 含 `knowledge.retrieve` / `context.resolve`，租户与资源与会话一致。

## 6. 最小验证步骤（本地/E2E 测试口径）

```powershell
cd governance
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-manifest-knowledge-context.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-runtime-resolve.test.mjs
```

两个用例集合覆盖：Entry 等值/历史验签、Grant knowledge 维度、required 失败、RIT/会话/租约/纪元、Entry 逐字匹配、
PDP PERMIT/DENY、Provider 反伪造与降级、跨租户拒绝、未绑定 Provider fail-closed、审计落库。
其中 RAGFlow 为 mock；**真实引擎与场景 A 端到端真机验收属 P1-9（NOT RUN）**。

## 7. 明确不在本卡范围

- 真实 RAGFlow/ContextForge 联调、真实 ERP 读、部署（P1-9 / O-02）；
- Prompt / 模型选择 / RiskReport 生成逻辑（不属于 P1-5）；
- `asset-production.ts` 的生产者接线（O-03，见实施注记 §8 偏差 2）与 Grant 创建 API 的 knowledge 维度（MKT 所有权）。
