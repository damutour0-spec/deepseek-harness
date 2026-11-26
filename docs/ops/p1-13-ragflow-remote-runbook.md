# P1-13 RAGFlow Remote Adapter Runbook（真实环境接入、mock/remote 切换、超时与排障）

- 状态：**IMPLEMENTED（fake HTTP server 契约测试通过）；P1-17 已按真实运行版 API 校正 createDataset 字段；
  真实 RAGFlow 读联调由 Manager 部署后执行；真实写（createDataset / uploadDocument / startIndexBuild）NOT RUN**
- 日期：2026-11-26（P1-17 字段对齐同日更新）
- 适用：`governance/src/integrations/ragflow-{types,adapter,remote,mock}.ts`、
  `governance/src/knowledge/**`（adapter 选择）、`deploy/docker-compose.prod.yml`、`governance/.env.example`
- 契约/注记：[`phase2-p1-knowledge-model.md`](../contracts/phase2-p1-knowledge-model.md)、
  [`phase2-p1-knowledge-implementation-notes.md`](../contracts/phase2-p1-knowledge-implementation-notes.md)、
  前序 runbook：[`p1-knowledge-ragflow-runbook.md`](./p1-knowledge-ragflow-runbook.md)
- 上游 API：[RAGFlow v1.0.0 HTTP API](https://ragflow.io/docs/v1.0.0/http_api_reference)

> **证据边界**：本卡只证明 adapter ↔ RAGFlow v1.0 HTTP 契约（fake HTTP server，20 条测试）。
> 真实 RAGFlow 的 dataset/document/index/retrieve、ACL 真机、异步构建时序**全部 NOT RUN**；
> 不得把 fake server 结果写成真实引擎验收。真实写操作由 Manager 在部署窗口单独执行并留证。

## 1. 组件与边界

| 组件 | 位置 | 职责 |
|---|---|---|
| Adapter 契约 | `governance/src/integrations/ragflow-types.ts` | 五方法接口、错误码、P1-13 可选 `content` 扩展 |
| mock Adapter | `governance/src/integrations/ragflow-mock.ts` | 确定性 fixture（默认；无网络） |
| **remote Adapter** | `governance/src/integrations/ragflow-remote.ts` | RAGFlow v1.0 HTTP 实现（本卡交付） |
| 工厂 | `governance/src/integrations/ragflow-adapter.ts` | `RAGFLOW_MODE` 选择 + 进程级缓存 |
| Index Build 服务 | `governance/src/knowledge/index-build-service.ts` | 状态机/幂等/verify/publish；只依赖 Adapter 接口 |

## 2. 五方法映射（RAGFlow v1.0）

| Adapter 方法 | RAGFlow HTTP | 关键请求 | 返回/规范化 |
|---|---|---|---|
| `getDataset`（P1-15 adopt） | `GET /api/v1/datasets?id=<id>`（分页兜底） + `GET /datasets/<id>/documents` | 只读；不传写参数 | `{engineDatasetId, name, description, documentCount, chunkCount, embeddingModel, engineIndexVersion:'ds-<12hex>', documents[]}`；不存在 404 `RAGFLOW_DATASET_NOT_FOUND`，空 409 `RAGFLOW_DATASET_EMPTY` |
| `createDataset` | `GET /api/v1/datasets?name=` → `POST /api/v1/datasets` | **`{name, parse_type:1, parser_id, permission:'me'}`（P1-17 运行版精确集；`parser_id` 默认 `naive`）** | `{engineDatasetId, engineIndexVersion:null}`；先按名查询实现幂等（同名不会被加 `(1)` 后缀） |
| `uploadDocument` | `GET .../documents?name=` → `POST /api/v1/datasets/<id>/documents`（multipart `file`） | 文件名编码 `documentId/sourceId/sourceGeneration/aclRef`；正文来自 `document.content` | `{documentId, contentDigest, chunkCount}`；同名已存在则幂等返回 |
| `startIndexBuild` | `GET .../documents` → `POST /api/v1/datasets/<id>/chunks` → 轮询 `GET .../documents` | `{document_ids:[<RAGFlow doc id>]}` | `{engineIndexVersion:'idx-<12hex>', status:BUILT/BUILDING, documentCount, chunkCount, builtAt}` |
| `pollStatus` | `GET .../documents` | — | 全 `DONE`→`BUILT`；任一 `FAIL/CANCEL`→`FAILED`（reason 脱敏）；否则 `BUILDING` |
| `retrieve` | `GET .../documents` → `POST /api/v1/retrieval` | `{question, dataset_ids:[<id>], page:1, page_size:topK, similarity_threshold, document_ids?}`；`scope='adopt'` 时接受非 EAAGP 文档、不逐文档 ACL | `items[] = {chunkId, documentId, sourceId, sourceGeneration(version), contentDigest=sha256(text), score, text, documentName?, managed?}` + `deniedCount` + `engineIndexVersion`（build=`idx-…`，adopt=`ds-…`） |

命名/溯源约定：

- dataset 名：`eaagp-<tenant>-<asset>-<version>-<8hex>`（≤128 字符，确定性；同名重复创建不会产生 `(1)` 副本）；
- document 名：`eaagp.<b64url(documentId)>.<b64url(sourceId)>.<b64url(sourceGeneration)>.<b64url(aclRef)>.<ext>`；
  RAGFlow chunk 只回 `document_keyword`（文件名）+ `document_id`，adapter 由文件名无损反解 EAAGP 溯源信息；
  文件名超过 200 字符 → 422 `RAGFLOW_ARGUMENT_INVALID`（fail-closed）；
- `engineIndexVersion`：RAGFlow 没有 index version 概念，由 adapter 对引擎侧 dataset 文档集
  （RAGFlow doc id + 解码 documentId + `chunk_count` + `run`）做确定性摘要，形如 `idx-<12hex>`；
  同一 dataset 状态 → 同一版本；dataset 增删文档或 chunk 数变化 → 版本变化（verify 会拒绝，属预期安全属性）。

## 2.1 运行版 API 差异（P1-17，Manager 真机实测）

Manager 在**真实 RAGFlow v1.0 运行版**上逐字段实测，adapter 已按下列事实校正；
fake server 同步实现同样的校验，防止再次漂移（`test/p1-13-ragflow-remote.test.mjs`）。

| 事实 | 实测结果 | adapter 处理 |
|---|---|---|
| createDataset 成功 body | `{"name":"...","parse_type":1,"parser_id":"naive","permission":"me"}` | 只发送这 4 个字段（`parser_id` 可配） |
| 传 `description` | `code 101 extra inputs are not permitted: description` | **已删除**；溯源信息改由确定性 dataset 名承载 |
| 传 `chunk_method` | `code 101 extra inputs are not permitted: chunk_method` | **已删除**；运行版用 `parser_id` 而非 `chunk_method` |
| `parse_type=1`（BuiltIn）缺 `parser_id` | `code 102 parser_id is required when parse_type is BuiltIn` | `parser_id` **必填**，默认 `naive`，`RAGFLOW_PARSER_ID` 可覆盖 |
| `embedding_model` | 运行版**未验证** | 暂不发送（用引擎/租户默认 embedding）；见 §8 D17-1 |
| 上传 | `POST /api/v1/datasets/<id>/documents` multipart `file` 成功 | 不变（文件名编码 EAAGP 元数据） |
| 触发解析 | `POST /api/v1/datasets/<id>/chunks` `{"document_ids":[...]}` 成功 | 不变（`code 106` 视为解析进行中） |
| 检索 | `POST /api/v1/retrieval` 成功，命中在 `data.chunks` | 不变（`content`/`document_id`/`document_keyword`/`similarity`） |
| 文档状态 | `run` 为 `UNSTART/RUNNING/DONE/FAIL` 字符串（探针脚本同时容忍 `SUCCESS`） | `SUCCESS` 按 `DONE` 处理；其它未知值仍按未完成（不把不确定当成功） |

真机已建数据集：`eaagp-scenario-a`（id `de1d384e13404aeba04efa14754a619b`，4 文档 / 39 chunks），
仅作只读 adopt 场景使用；adapter 的 createDataset 写路径**尚未**在真机执行。

响应样例（真机字段集合，已脱敏；adapter 只依赖粗体字段）：

```jsonc
// POST /api/v1/datasets → 200（data 为对象）
{ "code": 0, "data": { "id": "<dataset-id>", "name": "eaagp-...", "parse_type": 1,
  "parser_id": "naive", "permission": "me", "document_count": 0, "chunk_count": 0 } }

// POST /api/v1/datasets/<id>/documents → 200（data 为数组）
{ "code": 0, "data": [{ "id": "<doc-id>", "name": "eaagp.<b64url>...pdf", "run": "UNSTART",
  "chunk_count": 0, "size": 12345, "progress": 0, "parser_config": { } }] }

// GET /api/v1/datasets/<id>/documents → 200（data.docs 数组 + total）
{ "code": 0, "data": { "docs": [{ "id": "<doc-id>", "name": "eaagp...pdf", "run": "DONE",
  "chunk_count": 12, "progress_msg": "" }], "total": 1 } }

// POST /api/v1/retrieval → 200（命中在 data.chunks）
{ "code": 0, "data": { "chunks": [{ "id": "<chunk-id>", "content": "...", "document_id": "<doc-id>",
  "document_keyword": "eaagp...pdf", "similarity": 0.83, "term_similarity": 0.7,
  "vector_similarity": 0.9 }], "doc_aggs": [], "total": 1 } }
```

## 3. 配置（环境变量）

| 变量 | 默认 | 说明 |
|---|---|---|
| `RAGFLOW_MODE` | `mock` | `mock` / `remote`（兼容旧名 `RAGFLOW_ADAPTER_MODE=ragflow\|remote`） |
| `RAGFLOW_BASE_URL` | `http://10.0.3.82:9380` | 引擎基地址；兼容旧名 `RAGFLOW_ENDPOINT`；禁止在 URL 内嵌账号密码 |
| `RAGFLOW_API_KEY_SECRET` | 空（remote 必须） | SecretRef：`file:<path>` 或 `env:<NAME>`；兼容旧名 `RAGFLOW_API_KEY_SECRET_REF` |
| `RAGFLOW_PROVIDER_REF` | `ragflow-provider@1.0.0` | 与 `asset_type_adapter`/P1-5 Entry 的 `providerRef` 逐字一致 |
| `RAGFLOW_TIMEOUT_MS` | `15000` | 单请求整体超时（含响应 body） |
| `RAGFLOW_CONNECT_TIMEOUT_MS` | `5000` | 连接超时（等待响应头） |
| `RAGFLOW_INDEX_POLL_TIMEOUT_MS` | `60000` | `startIndexBuild` 内部轮询上限；超时返回 `BUILDING`（由治理侧 GET 继续观察） |
| `RAGFLOW_INDEX_POLL_INTERVAL_MS` | `1000` | 解析状态轮询间隔 |
| `RAGFLOW_RETRIEVE_SIMILARITY_THRESHOLD` | `0.2` | 检索相似度阈值（0..1） |
| `RAGFLOW_PARSER_ID` | `naive` | **P1-17**：dataset 内置解析器（运行版 `parse_type=1` 必填）；须匹配 `^[A-Za-z0-9_-]{1,64}$`，非法值**构造期** 503 `RAGFLOW_ADAPTER_NOT_CONFIGURED`；参与默认 Adapter 缓存键 |

> **注意（P1-17 文件边界）**：`deploy/docker-compose.prod.yml` 与 `governance/.env.example` 当前**尚未**列出
> `RAGFLOW_PARSER_ID`，默认值 `naive` 生效；若需按语料选用其它 parser，需在部署变更中补该环境映射
> （compose 是显式 `environment` 白名单，`.env.prod` 里的同名变量不会自动进入容器）。

### 3.1 SecretRef 解析（API Key）

`RAGFLOW_API_KEY_SECRET=file:/run/secrets/ragflow.json`，文件内容（root 600）：

```json
{ "baseUrl": "http://10.0.3.82:9380", "apiKey": "<40 chars>" }
```

- 解析 `apiKey`（兼容 `api_key`）；文件也声明 `baseUrl` 时，在 `RAGFLOW_BASE_URL` 未显式配置时作为回退；
- `env:<NAME>`：从进程环境读取（测试/临时窗口；生产推荐 `file:`）；
- **无 scheme 的值按测试直给处理**，生产禁止；
- 解析在 Adapter **构造期**完成（fail-fast）。SecretRef 不可读/JSON 坏/缺 `apiKey` → 503
  `RAGFLOW_ADAPTER_NOT_CONFIGURED`；密钥值本身永不回显；
- 缓存：进程级 Adapter 缓存键使用 SecretRef 的摘要指纹，不含明文；**轮换密钥后需重启容器**
  （或重启治理进程）才生效。

### 3.2 生产 `.env.prod` 示例（不在仓库保存真实值）

```dotenv
# P1-13 RAGFlow（生产 remote）
RAGFLOW_MODE=remote
RAGFLOW_BASE_URL=http://10.0.3.82:9380
RAGFLOW_API_KEY_SECRET=file:/run/secrets/ragflow.json
RAGFLOW_TIMEOUT_MS=15000
RAGFLOW_CONNECT_TIMEOUT_MS=5000
RAGFLOW_INDEX_POLL_TIMEOUT_MS=60000
RAGFLOW_INDEX_POLL_INTERVAL_MS=1000
# P1-17：运行版 dataset 内置解析器（默认 naive；按知识库语料类型可改，须为引擎已注册的 parser）
RAGFLOW_PARSER_ID=naive
```

`deploy/docker-compose.prod.yml` 已把上述变量传给 `governance` 容器（默认 `remote`），并复用既有只读挂载
`../.runtime/security:/run/secrets:ro`（即宿主 `/opt/eaagp/.runtime/security/ragflow.json`）。

## 4. mock ↔ remote 切换与回滚

1. **切 remote**：确认 `/run/secrets/ragflow.json` 已就位（root 0600）→ 在 `.env.prod` 设
   `RAGFLOW_MODE=remote` → 重启 governance → 只读检查见 §6；
2. **切回 mock（回滚）**：`.env.prod` 设 `RAGFLOW_MODE=mock`（或在 Docker 环境覆盖）→ 重启 governance；
   已创建的 `knowledge_index_build` 行与引擎 dataset 保留（不删行、不删引擎数据）；
3. **灰度**：先单租户/单 dataset 执行只读 `retrieve` 与 `GET index-builds` 观察，再扩租户；
4. 修改模式属于变更操作：按部署变更记录登记窗口、原因与回滚人。

## 5. 错误映射与限流/超时

| 上游 | adapter 错误码 | HTTP | 处理 |
|---|---|---|---|
| HTTP 401 / 业务码 401、109 | `RAGFLOW_AUTHENTICATION_FAILED` | 503 | 检查 SecretRef/密钥是否有效；**不要**把 401 当调用方 ACL 拒绝 |
| HTTP 403 / 业务码 403、108 | `RAGFLOW_PROVIDER_DENIED` | 403 | dataset 权限/ACL 拒绝；核对 dataset 归属 |
| HTTP 404 | `RAGFLOW_DATASET_NOT_FOUND` | 404 | dataset/document 不存在；核对 `engineDatasetId` |
| HTTP 429 / 业务码 429 | `RAGFLOW_PROVIDER_RATE_LIMITED` | 429 | fail-closed，不自动重试；`details.retryAfterMs` 给出退避建议 |
| HTTP 5xx / 业务码 100、500、105、106 | `RAGFLOW_PROVIDER_UNAVAILABLE` | 503 | 引擎不可用；按部署告警处理 |
| 连接/整体超时 | `RAGFLOW_PROVIDER_TIMEOUT` | 504 | `details.phase=connect\|request`；调大超时或检查网络 |
| 非法/空 JSON、缺字段 | `RAGFLOW_RESPONSE_INVALID` | 502 | 版本不匹配或网关篡改；检查 RAGFlow 版本 |
| 业务码 101/102/400 等 | `RAGFLOW_ARGUMENT_INVALID` | 422 | 请求参数问题（不含密钥）；**101 = extra inputs are not permitted（字段不在运行版 schema）**，**102 = parser_id is required when parse_type is BuiltIn**（检查 `RAGFLOW_PARSER_ID` / 升级后的 adapter） |
| 解析 `FAIL/CANCEL`、manifest 文档缺失 | `RAGFLOW_INDEX_BUILD_FAILED` | 409 | 看 `status_reason`（脱敏、≤500）；修复后新 build 重试 |

- **429/5xx 不自动重试**：避免在治理写路径放大故障；调用方/运维按错误码与 `retryAfterMs` 退避；
- 上游错误 message 会被二次脱敏（控制字符清理、截断 300、API Key → `[REDACTED]`），
  错误 `details` 只含 operation/upstreamStatus/upstreamCode/retryAfterMs 等非敏感信息；
- 日志：adapter 自身不打印请求头/正文/密钥；治理侧记录 dataset/indexVersion/digest/耗时/错误码。

## 6. 部署后只读联调（Manager 执行；本卡 NOT RUN）

> 只用 `GET`/`POST /retrieval` 只读路径；**不要**触发 createDataset/upload/parse。
> 密钥只在容器内读取，不写入 shell 历史/证据文件。

```bash
# 从部署目录执行；容器名以 `docker compose ps` 实际输出为准（服务名 governance）。
docker compose -f docker-compose.prod.yml exec governance node -e '
(async () => {
  const fs = require("node:fs");
  const secret = JSON.parse(fs.readFileSync("/run/secrets/ragflow.json", "utf8"));
  const baseUrl = process.env.RAGFLOW_BASE_URL || secret.baseUrl || "http://10.0.3.82:9380";
  for (const path of ["/api/v1/system/version", "/api/v1/datasets?page=1&page_size=1"]) {
    const res = await fetch(baseUrl + path, { headers: { authorization: "Bearer " + secret.apiKey } });
    const text = await res.text();
    console.log(path, "HTTP", res.status, text.slice(0, 160));
  }
})().catch((error) => { console.error("probe failed:", error.message); process.exit(1); });
'
```

验收记录（证据留存）：`GET /api/v1/system/version`=200、`GET /api/v1/datasets`=200（12 个 dataset）、
治理侧 `GET /api/v1/knowledge/index-builds/:id` 返回 `adapterMode=remote`（若有既有 build）。
注意：**不要**在证据文件里保存 Authorization 头或密钥。

## 7. 排障

| 现象 | 排查 |
|---|---|
| `RAGFLOW_ADAPTER_NOT_CONFIGURED`（启动/首次知识请求） | `RAGFLOW_MODE` 是否 remote；`RAGFLOW_API_KEY_SECRET` 是否设置；`/run/secrets/ragflow.json` 是否存在且 root 0600；JSON 是否含 `apiKey` |
| `RAGFLOW_AUTHENTICATION_FAILED` | 密钥过期/被轮换；重新部署 Secret 后**重启**容器（构造期解析并缓存） |
| `RAGFLOW_PROVIDER_TIMEOUT` | `curl` 从容器测 9380 连通性；调大 `RAGFLOW_TIMEOUT_MS`/`RAGFLOW_CONNECT_TIMEOUT_MS`；检查 ufw 路由（172.18.0.0/16 → 10.0.3.82:80/9380-9381） |
| `RAGFLOW_PROVIDER_RATE_LIMITED` | 降低并发/构建频率；按 `retryAfterMs` 退避；与 RAGFlow 管理员核对限流 |
| `RAGFLOW_INDEX_BUILD_FAILED`（manifest 文档缺失） | 先执行 upload；确认 document 名编码未被 RAGFlow 改名（adapter 按名幂等，不会产生 `(1)`） |
| `BUILDING` 不收敛 | 查 `knowledge_index_build.status_reason`/`updated_at`；RAGFlow 解析是否卡住；必要时停用该 build |
| 检索结果为空 | 查询词/阈值；`aclRefs` 是否与文档 `aclRef` 匹配（空数组 = 全部拒绝）；`engineDatasetId` 是否专属该 Version |
| `ENGINE_INDEX_VERSION_MISMATCH`（verify） | dataset 文档集在 build 后被改动（增删/重解析）；重建 build，禁止改旧 build |

## 8. 已知限制 / 偏差（验收必须保留）

| # | 限制 | 影响 | 收口 |
|---|---|---|---|
| D13-1 | P1-3 `RagflowDocumentInput` 只有 digest、**没有正文**；remote `uploadDocument` 需要可选扩展 `document.content`，缺失时 422 `RAGFLOW_DOCUMENT_CONTENT_MISSING` | 现有 Knowledge 服务不会传正文 → 真实 `createDataset→upload→parse` 写链**无法跑通**（本卡有意 fail-closed，不用占位内容冒充） | **P1-15 已提供 `adopt` 绕行**（[`p1-15-knowledge-adopt-runbook.md`](./p1-15-knowledge-adopt-runbook.md)）；真实写链仍待 P1-15b |
| D13-2 | RAGFlow 无 index version，`engineIndexVersion` 由 adapter 派生 | 不是引擎原生版本号；dataset 状态变化会改变版本 | 与 D13-1 一并由后续卡确认是否改为引擎侧标记 |
| D13-3 | `contentDigest=sha256(text)`（本卡要求）与 P1-3 verify 的「chunk digest == manifest chunkingDigest」口径不同 | 真实引擎 build 模式 verify 探针会报 `CHUNK_DIGEST_MISMATCH` | **P1-15 已裁定**：build 模式保留现判据、adopt 模式用 chunk 级 `sha256(text)`（D14 errata）；真实 build 对齐属 P1-15b |
| D13-4 | ACL 在 adapter 侧按文件名编码的 `aclRef` 过滤（RAGFlow retrieval 无 per-call ACL） | 未授权 chunk 会到达治理进程但不会返回给调用方；`deniedCount` 按引擎 `chunk_count` 计 | P1-5/PDP 仍为权威 ACL；真实 ACL 映射待 O-02 |
| D13-5 | dataset 必须**一个 Knowledge Version 一个**；数据集内出现非 EAAGP 编码文档时检索会跳过 | 复用/混用 dataset 会导致漏检或版本漂移 | 运维约束 + 后续 dataset 治理 |
| D13-6 | 429/5xx 不自动重试 | 瞬时故障直接 fail-closed | 由调用方退避/告警处理 |
| D13-7 | API Key 轮换需重启（构造期解析） | 轮换窗口有中断 | 后续可改懒解析或密钥管理器推送 |
| D17-1 | 运行版 createDataset **未验证** `embedding_model`；为避免再次 `code 101`，adapter 暂不发送 | 新建 dataset 使用引擎/租户默认 embedding；`engineConfig.embeddingModelRef` 不体现在引擎侧 | 待 Manager 单次探针（带 `embedding_model` 创建 → 0 或 101）后，再决定是否加可选字段 |
| D17-2 | 运行版 schema 用 `parser_id`（非 `chunk_method`），且**拒绝未知字段** | 升级 RAGFlow 后若字段改名，createDataset 会 422（`details.upstreamCode=101/102`） | 由 §2.1 真机矩阵与 fake 校验共同看守；变更需重新探针 |
| D17-3 | `description` 被运行版拒绝，dataset 溯源信息只在确定性名称（tenant/asset/version/8hex）中 | 引擎侧看不到可读描述；治理侧 `engineDatasetId` ↔ build 记录仍是权威映射 | 若后续版本支持 `description`，再作为可选字段恢复 |

## 9. NOT RUN 声明

- 真实 RAGFlow `createDataset` / `uploadDocument` / `startIndexBuild`（真实写）：**NOT RUN**；
  P1-17 只把字段对齐到 Manager 已实测的成功 body，**没有**由本卡发起真实创建/上传/解析；
- 真实 RAGFlow `pollStatus` / `retrieve`（真实只读）：**NOT RUN**（Manager 部署后执行，见 §6）；
- 运行版 `embedding_model`、`description` 恢复、`parser_id` 取值（naive 之外的 parser）：**NOT RUN**（见 D17-1/D17-3）；
- 真实 ACL 映射、异步构建时序、限流真机行为、密钥轮换：**NOT RUN**；
- 生产部署与 `.env.prod` 实际变更：**NOT RUN**（本卡只改 compose 模板与文档）；
- P1-9 真机验收、P1-5 Runtime Resolve 真机：**NOT RUN**。
