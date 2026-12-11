# P1-15 Knowledge adopt Runbook（场景 A：采纳现有 RAGFlow 数据集）

- 状态：**IMPLEMENTED（本地 fake adapter / fake HTTP server 测试通过）；真实 RAGFlow 只读由 Manager 部署后执行；真实写 NOT RUN**
- 日期：2026-11-26
- 适用：`governance/src/knowledge/**`（Index Build adopt）、`governance/src/integrations/ragflow-*`、`governance/src/delivery/runtime-resolve.ts`
- 契约/注记：
  - [`phase2-p1-knowledge-model.md`](../contracts/phase2-p1-knowledge-model.md) §11（adopt）
  - [`phase2-p1-knowledge-contract-errata-d14-adopt.md`](../contracts/phase2-p1-knowledge-contract-errata-d14-adopt.md)（D13-1 / D14 决议）
  - [`phase2-p1-knowledge-implementation-notes.md`](../contracts/phase2-p1-knowledge-implementation-notes.md) §10
  - 前序 runbook：[`p1-13-ragflow-remote-runbook.md`](./p1-13-ragflow-remote-runbook.md)、[`p1-knowledge-ragflow-runbook.md`](./p1-knowledge-ragflow-runbook.md)

> **证据边界**：本文件描述的 adopt 链路只在进程内 mock / fake HTTP server 上验证过。
> 真实 RAGFlow（v1.0.0 @ `10.0.3.82:9380`）的 `getDataset` / `retrieve` **NOT RUN**；
> `createDataset` / `uploadDocument` / `startIndexBuild`（真实写）**NOT RUN**，且 adopt **禁止**调用它们。

## 1. 场景 A 是什么

| 模式 | 行为 | 何时用 |
|---|---|---|
| `build`（默认，P1-3） | `createDataset → uploadDocument → startIndexBuild → pollStatus → verify` | 内容上传链可用时（**P1-15b 才可用**） |
| **`adopt`**（P1-15） | `getDataset`（只读）→ 抽样 `retrieve` → 一次请求 `PENDING→…→PUBLISHED` | 现有 RAGFlow 数据集已解析完成，需要立即在运行侧可用 |

adopt 解决的阻塞：

- **D13-1**：P1-3 的 document manifest 无正文 → 真实 `upload` 无法执行（adapter fail-closed）；
- **D14**：remote chunk 级 `contentDigest=sha256(text)` 与 build 模式的 document 级 `chunkingDigest` 判据冲突。

## 2. 前置条件

1. 目标 RAGFlow 数据集已存在且**已解析**（文档 `run=DONE`、有 `chunk_count`），且**非空**；
2. 已创建 Knowledge 资产（`kind='knowledge'`）与一个 **FROZEN** 版本（含 Document Manifest artifact，内容 `eaagp.knowledge/v2`）；
3. 治理侧 `RAGFLOW_MODE=remote`、`RAGFLOW_BASE_URL=http://10.0.3.82:9380`、
   `RAGFLOW_API_KEY_SECRET=file:/run/secrets/ragflow.json`（见 P1-13 runbook §3）；
4. 调用方对目标版本有 `MAINTAIN` 权限，且请求带 `Idempotency-Key`。

## 3. 可用 RAGFlow 数据集（只读枚举）

> 真实引擎 12 个数据集的**完整** id/名称枚举属 Manager 部署后的只读联调（本卡 **NOT RUN**）。
> 下表只记录已经由 Manager 确认的条目；其余数据集请按下方命令枚举后回填，**不得凭推测填写 id**。

| # | dataset 名称 | engineDatasetId | 备注 |
|---|---|---|---|
| 1 | 质量异常知识库 | `ce2c0d988c8a11f1a831b16e504f25fa` | Manager 已确认；建议作为场景 A 首选 adopt 目标 |
| 2–12 | 待枚举 | 待枚举 | 见下方只读命令（**NOT RUN**） |

只读枚举命令（在部署目录执行；密钥只在容器内读取，不写入 shell 历史/证据）：

```bash
docker compose -f docker-compose.prod.yml exec governance node -e '
(async () => {
  const fs = require("node:fs");
  const secret = JSON.parse(fs.readFileSync("/run/secrets/ragflow.json", "utf8"));
  const baseUrl = process.env.RAGFLOW_BASE_URL || secret.baseUrl || "http://10.0.3.82:9380";
  const res = await fetch(baseUrl + "/api/v1/datasets?page=1&page_size=100", {
    headers: { authorization: "Bearer " + secret.apiKey },
  });
  const body = await res.json();
  for (const dataset of body.data ?? []) {
    console.log(JSON.stringify({ id: dataset.id, name: dataset.name, doc_num: dataset.doc_num, chunk_num: dataset.chunk_num }));
  }
})().catch((error) => { console.error("enumerate failed:", error.message); process.exit(1); });
'
```

证据留存：只记录 `id/name/doc_num/chunk_num`；**不要**保存 Authorization 头或密钥。

## 4. 执行步骤（场景 A）

### 4.1 选择数据集并记录事实（只读）

```bash
# 单个数据集的元数据（adopt 会做同样的校验）
docker compose -f docker-compose.prod.yml exec governance node -e '
(async () => {
  const fs = require("node:fs");
  const secret = JSON.parse(fs.readFileSync("/run/secrets/ragflow.json", "utf8"));
  const baseUrl = process.env.RAGFLOW_BASE_URL || secret.baseUrl;
  const id = "ce2c0d988c8a11f1a831b16e504f25fa";
  const res = await fetch(`${baseUrl}/api/v1/datasets?id=${encodeURIComponent(id)}&page=1&page_size=100`, {
    headers: { authorization: "Bearer " + secret.apiKey },
  });
  const body = await res.json();
  console.log(JSON.stringify(body.data ?? [], null, 2));
})().catch((error) => { console.error(error.message); process.exit(1); });
'
```

记录：dataset 名称、`doc_num`、`chunk_num`、embedding model、解析状态（adopt 要求非空且已解析）。

### 4.2 创建 adopt Index Build（一次请求完成到 PUBLISHED）

```bash
curl -sS -X POST \
  "https://<governance-host>/api/v1/knowledge/versions/knowledge.mfg-quality@1.0.0/index-builds" \
  -H "Authorization: Bearer <human-or-service-token>" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: adopt.quality-exception.20261126.1" \
  -d '{
    "providerRef": "ragflow-provider@1.0.0",
    "indexBuildMode": "adopt",
    "engineDatasetId": "ce2c0d988c8a11f1a831b16e504f25fa",
    "verificationProbe": {
      "schemaVersion": "eaagp.knowledge-verify/v1",
      "query": "质量异常处理流程",
      "topK": 5,
      "expectMinChunks": 1,
      "engineIndexVersionExpect": "same-as-build"
    }
  }'
```

关键字段：

| 字段 | 要求 |
|---|---|
| `indexBuildMode` | 固定 `adopt`（缺省为 `build`） |
| `engineDatasetId` | 第 3 节枚举到的真实 id（`^[A-Za-z0-9_-]{1,128}$`） |
| `verificationProbe.query` | **必填**场景问题（≤500 字符）；不能留空、不能退化为 documentId |
| `verificationProbe.expectDocumentIds` | **禁止**（adopt 的引擎文档不是 manifest 文档） |
| `verificationProbe.expectMinChunks` | ≥1（默认 1） |
| `engineConfig` | 可选；缺省由 dataset 的 `embedding_model` 派生 |

预期响应（201）：

```json
{
  "indexBuildId": "kib.<uuid>",
  "indexBuildMode": "adopt",
  "status": "PUBLISHED",
  "engineDatasetId": "ce2c0d988c8a11f1a831b16e504f25fa",
  "engineDatasetName": "质量异常知识库",
  "engineIndexVersion": "ds-<12hex>",
  "documentCount": 12,
  "chunkCount": 345,
  "verificationProbe": {
    "query": "质量异常处理流程",
    "observed": { "itemCount": 3, "digestAlgorithm": "sha256(text)" },
    "failures": []
  },
  "buildEvidence": {
    "indexBuildMode": "adopt",
    "dataset": { "name": "质量异常知识库", "documentCount": 12, "sampleSize": 20 },
    "verificationSample": [
      { "chunkId": "...", "documentId": "...", "documentName": "...", "sourceId": "...", "contentDigest": "sha256:..." }
    ]
  }
}
```

备注：

- `engineIndexVersion` 是 **派生值**（`ds-<12hex>`），不是 RAGFlow 原生版本号；
- 返回 `VERIFY_FAILED`（HTTP 201）表示数据集可读但**抽样无命中**——检查 `query` 是否匹配该数据集的实际内容；
- 返回 404 `RAGFLOW_DATASET_NOT_FOUND` / 409 `RAGFLOW_DATASET_EMPTY` 表示前置条件不满足，**不会**产生 build 行。

### 4.3 校验记录

```bash
curl -sS "https://<governance-host>/api/v1/knowledge/index-builds/<indexBuildId>" \
  -H "Authorization: Bearer <token>"
```

应看到：`indexBuildMode=adopt`、`status=PUBLISHED`、`engineDatasetId`、`engineIndexVersion=ds-…`、
`buildEvidence.dataset`、`buildEvidence.verificationSample`（只有 digest/元数据，无正文）、
`verificationDigest`（可复算）。

### 4.4 运行侧解析（Runtime Resolve）

adopt build 仍需**版本 lifecycle** 为 `PUBLISHED` 才能在会话 Manifest 中引用（adopt 只发布 build，不推进版本）：

```text
POST /api/v1/asset-versions/<versionId>/lifecycle  {"to":"EVALUATED"}   # 需已有通过的技术评估
POST /api/v1/asset-versions/<versionId>/lifecycle  {"to":"PUBLISHED"}
```

之后由 Session/Manifest 流程引用该 build；运行侧 `POST /api/v1/runtime/resolve` 会：

- 使用 adopt build 的 `engine_dataset_id` + `provider_ref` 调 adapter `retrieve(scope='adopt')`；
- 校验每条命中 `contentDigest` 为合法 sha256、`documentId/sourceId` 非空；
- 校验返回 `engineIndexVersion` 与采纳记录一致（dataset 漂移 → `502 RT_PROVIDER_RESULT_MISMATCH`）；
- `locator` 返回 `documentId/documentName/sourceId/managed/engineDatasetId/engineIndexVersion`；
- PDP/审计链路（P1–P10）与 build 模式完全一致。

## 5. 约束与运维规则

1. **一 Version 一 dataset**：同一版本只允许 adopt 一个 dataset；换 dataset 必须新建版本；
2. **跨 Version 复用 dataset 允许**，但会记录 `build_evidence.datasetReuse.sharedWithVersionIds`；
3. **同 Version + dataset 幂等**：重复请求返回同一 `indexBuildId`（不会重复读引擎）；
4. **adopt 后冻结 dataset**：`ds-<12hex>` 由 dataset 文档集派生；增删文档/改名/重解析都会让 verify/Runtime Resolve 拒绝。
   需要变更时：新建 adopt build（同 Version+dataset 的 `PUBLISHED` 行不会被覆盖）或在运维窗口重建版本；
5. **空数据集不可采纳**：需要先在 RAGFlow 侧完成解析；
6. **不写引擎**：adopt 期间引擎侧只有 `GET /datasets`、`GET /datasets/:id/documents`、`POST /retrieval`；
7. **ACL**：既有 dataset 无 EAAGP 逐文档 `aclRef`；授权以 Version 级 PDP 为权威（`knowledge.retrieve`）；
8. **正文不落库**：`verificationSample` 只存 chunk digest 与来源元数据。

## 6. 排障

| 现象 | 排查 |
|---|---|
| `404 RAGFLOW_DATASET_NOT_FOUND` | `engineDatasetId` 是否第 3 节枚举的真实 id；密钥是否可读该 dataset；`RAGFLOW_BASE_URL` 是否正确 |
| `409 RAGFLOW_DATASET_EMPTY` | RAGFlow 侧 `doc_num=0`；先上传并解析文档 |
| `409 KNOWLEDGE_INDEX_BUILD_DUPLICATE`（一 Version 一 dataset） | 该版本已 adopt 其它 dataset；换版本或复用原 dataset |
| `422 KNOWLEDGE_VERIFY_PROBE_INVALID` | adopt 缺 `query` / 传了 `expectDocumentIds` / `expectMinChunks<1` |
| `409 KNOWLEDGE_INDEX_BUILD_CONFLICT` | 同 `Idempotency-Key` 异载荷；换 key（同事实重放应同 body） |
| 返回 `VERIFY_FAILED` | 抽样 `query` 与数据集内容不匹配；换场景问题后**新建** adopt build 重试 |
| `502 RT_PROVIDER_RESULT_MISMATCH`（Resolve） | dataset 在采纳后发生变化（`engineIndexVersion` 漂移）；按 §5.4 处理 |
| `503 RAGFLOW_PROVIDER_UNAVAILABLE / AUTHENTICATION_FAILED` | 引擎不可达/密钥失效；见 P1-13 runbook §5–§7 |

## 7. P1-15b 待办（不在本卡）

1. 真实内容上传链（正文/对象存储引用 + `createDataset→upload→parse`）；
2. build 模式 verify 与真实引擎 chunk 级 digest 的对齐（D14 收口）；
3. 第 3 节 12 个数据集的完整枚举与场景 A 真实只读验收证据；
4. adopt dataset 的版本化治理（变更窗口/漂移处理流程）；
5. per-document ACL 映射（O-02）；
6. console/Studio 的 adopt 表单与数据集枚举（P1-9 后续，NOT RUN）。

## 8. NOT RUN 声明

- 真实 RAGFlow `getDataset` / `retrieve`（本 runbook 的 adopt 真实只读）：**NOT RUN**；
- 真实 RAGFlow `createDataset` / `uploadDocument` / `startIndexBuild`：**NOT RUN**（且 adopt 禁止）；
- 生产部署、`.env.prod` 变更、密钥轮换：**NOT RUN**；
- P1-9 console adopt UI、P1-5 真实 Runtime Resolve 真机：**NOT RUN**。
