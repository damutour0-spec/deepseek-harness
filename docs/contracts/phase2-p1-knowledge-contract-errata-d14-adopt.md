# P1 Knowledge 契约勘误：D14（chunk 级 digest）与 D13-1（真实写链）— adopt 模式（场景 A）

- 状态：**IMPLEMENTED（P1-15；fake adapter + fake HTTP server 测试通过）；真实 RAGFlow 只读联调 NOT RUN**
- 版本：v1.0（2026-11-26，P1-15 初版）
- 归属：KCX（Knowledge Index Build / RAGFlow Adapter）+ DELIV（Runtime Resolve）
- 被勘误/补充契约：
  - [`phase2-p1-knowledge-model.md`](./phase2-p1-knowledge-model.md)（§5 Index Build、§6.2 build、§6.3 verify、§8 API、§9 错误码）
  - [`phase2-p1-manifest-knowledge-context.md`](./phase2-p1-manifest-knowledge-context.md)（§4 Runtime Resolve 的 Provider 反伪造）
  - 实施注记：[`phase2-p1-knowledge-implementation-notes.md`](./phase2-p1-knowledge-implementation-notes.md)
  - 前序勘误：[`phase2-p1-contract-errata-2026-11-25.md`](./phase2-p1-contract-errata-2026-11-25.md)（D1–D4；本文件不改变其决议）
- 决议性质：**契约勘误 + 目标口径冻结**。本文件与上述契约正文同时生效；两者冲突时以本文件为准。

> 一句话：D13-1 让「真实 RAGFlow 写链」不可用，D14 让「真实引擎 verify」必然失败。P1-15 冻结**场景 A：采纳现有 RAGFlow 数据集（adopt）**作为过渡路径：不写引擎、不依赖 document 级 `chunkingDigest`，改用 chunk 级 `sha256(text)` 判据；内容上传链（P1-15b）延后。

---

## 0. 决议摘要

| ID | 议题 | 决议 | 影响面 |
|---|---|---|---|
| **D13-1（承接）** | P1-3 `RagflowDocumentInput` 无正文 → `createDataset→upload→parse` 真实写链不可用 | **不在 P1-15 修复**。P1-15 提供 `adopt` 模式，绕过写链直接采纳既有数据集；真实写链由 **P1-15b** 承载（正文传输/对象存储引用） | Index Build 新增模式；adapter 只新增只读 `getDataset` |
| **D14（本卡裁定）** | remote `retrieve.contentDigest=sha256(text)`（chunk 级）与 P1-3 verify「chunk digest == manifest `chunkingDigest`」（document 级）冲突 | **按模式分判**：`build` 模式保留现有 `chunkingDigest` 校验（P1-15b 再对齐）；`adopt` 模式使用 chunk 级 `sha256(text)` + 来源元数据，不比对 manifest，**至少 1 条命中**才通过 | verify 判据分叉；Runtime Resolve 反伪造分叉 |
| **D14-a** | adopt 的 `engineIndexVersion` 来源 | dataset 文档集（引擎 id/文件名/`chunk_count`/`run`）确定性派生，前缀 `ds-<12hex>`；与 build 的 `idx-<12hex>` 区分。**不是**引擎原生版本号 | verify / Runtime Resolve 以它检测 dataset 漂移 |
| **D14-b** | adopt 与版本生命周期 | adopt 在**一次请求内**完成 `PENDING→BUILDING→BUILT→VERIFYING→VERIFIED→PUBLISHED`；**不推进、不绕过** `asset_version.lifecycle_state`。Runtime Resolve 仍要求版本 `PUBLISHED` | 资产生命周期仍由 ASSET/P1-9 负责 |

**未改**：`asset-production.ts`、`v1.ts`、`index.ts`、`TARGET_ERROR_CODES`、数据库 schema/迁移、`RagflowAdapter` 既有四方法的语义、build 模式的 `buildSpecDigest` 公式。

---

## 1. D13-1 — 真实写链延后（场景 A：adopt）

### 1.1 问题事实

- P1-3 的 Document Manifest 行只有 `documentId/sourceId/sourceGeneration/mimeType/contentDigest/chunkingDigest/chunkCount/aclRef`，**没有正文**；
- P1-13 remote `uploadDocument` 缺正文时 fail-closed（`RAGFLOW_DOCUMENT_CONTENT_MISSING`），有意不用占位内容冒充真实文档；
- 因此 `createDataset → uploadDocument → startIndexBuild(poll)` 在真实 RAGFlow 上**跑不通**（D13-1）。

### 1.2 决议

1. P1-15 新增 `indexBuildMode`（`build | adopt`，默认 `build`），**不改** build 路径的请求/记录/状态机语义；
2. `adopt` 必须显式给出 `engineDatasetId`（既有 RAGFlow dataset）；
3. `adopt` 只允许调用只读接口：`getDataset` + `retrieve`；**禁止** `createDataset/uploadDocument/startIndexBuild/pollStatus`；
4. 真实写链（正文传输、对象存储引用、upload/parse）由 **P1-15b** 交付；在本卡完成前，生产场景只使用 adopt。

### 1.3 Rationale

- 场景 A（Manager 决策）的目标是「先让知识在运行侧可用」，而不是先重建上传链；
- 现有 12 个 RAGFlow 数据集已经是解析完成的真实知识资产，采纳它们能立即验证 Manifest → Runtime Resolve 端到端；
- 不写引擎 = 无破坏性风险，也避免用占位正文污染真实知识库。

---

## 2. D14 — verify 判据按模式分判

### 2.1 build 模式（不变）

沿用 P1-3 判据（契约 §6.3）：命中数 ≥ `expectMinChunks`；命中包含 `expectDocumentIds`；每条 `contentDigest == manifest.chunkingDigest`；`engineIndexVersion` 与构建值一致。

> 与真实引擎 chunk 级 `sha256(text)` 的口径差异仍然存在，但 **build 路径在 P1-15 不改**；真实引擎 build 验收继续 **NOT PASS**，由 P1-15b 统一。

### 2.2 adopt 模式（本卡冻结）

**通过判据（全部满足）**：

1. 抽样检索**至少 1 条命中**（`expectMinChunks` 强制 ≥1）；
2. 每条命中的 `contentDigest` **逐字等于 `sha256(text)`**（chunk 级；用返回正文当次复算，防伪造）；
3. 每条命中带非空 `documentId/sourceId`（来源可追溯；adopt 时 `sourceId` = 引擎文件名，`documentId` = 引擎 document id）；
4. 返回的 `engineIndexVersion` 与采纳时派生的 `ds-<12hex>` 一致（dataset 未漂移）。

**不做**：不要求命中集合包含 `expectDocumentIds`（adopt 的既有 dataset 文档不是 manifest 文档；显式传 `expectDocumentIds` → 422 `KNOWLEDGE_VERIFY_PROBE_INVALID`）；不比对 `chunkingDigest`。

**记录**（`verification_probe` + `build_evidence.verificationSample`）：

| 字段 | 说明 |
|---|---|
| `probe.query/topK/expectMinChunks/engineIndexVersionExpect` | 场景问题（如「质量异常处理流程」）与期望 |
| `observed.itemCount/chunkCount/documentIds/engineIndexVersion/deniedCount/digestAlgorithm` | `digestAlgorithm='sha256(text)'` |
| `verificationSample[]` | `chunkId/documentId/documentName/sourceId/sourceGeneration/contentDigest/score/managed`；**不落 chunk 正文** |
| `verification_digest` | `digestContent({probe, observed, chunks})`，可复算 |
| `failures[]` | `CHUNK_COUNT_BELOW_MIN / CHUNK_DIGEST_INVALID / CHUNK_DIGEST_MISMATCH / SOURCE_MISSING / ENGINE_INDEX_VERSION_MISMATCH` |

**无命中 → `VERIFY_FAILED`**（终态）；重试必须新建 adopt build（同 Version+dataset 的 `FAILED/VERIFY_FAILED` 行不占用 spec 唯一约束）。

### 2.3 Runtime Resolve（delivery）分判

- `build` 模式：保持「命中必须来自该 build 的 document manifest 且 `contentDigest==chunkingDigest`」的强反伪造；
- `adopt` 模式：改为校验（a）`contentDigest` 是合法 `sha256:` 且来自 provider；（b）`documentId/sourceId` 非空；（c）`engineIndexVersion` 与采纳记录一致（漂移 → `502 RT_PROVIDER_RESULT_MISMATCH`）；
- adopt 的 `locator` 增加 `documentName / managed / engineDatasetId / engineIndexVersion`，便于审计追溯；
- P1–P10 检查点（RIT/Session/Lease/Entry/Grant/Subscription/PDP/审计）**完全不变**。

---

## 3. adopt 的 Index Build 语义（冻结）

### 3.1 请求/记录字段

| 字段 | 位置 | 说明 |
|---|---|---|
| `indexBuildMode` | 请求（可选，默认 `build`） | `build` / `adopt`；持久化在 `build_evidence.indexBuildMode`（不新增列/迁移） |
| `engineDatasetId` | 请求（adopt 必填） | `^[A-Za-z0-9_-]{1,128}$`；写入既有 `engine_dataset_id` 列 |
| `verificationProbe` | 请求（adopt 必填 query） | 场景问题；`expectDocumentIds` 禁止；`expectMinChunks ≥ 1` |
| `engineConfig` | 请求（adopt 可选） | 缺省由 dataset 元数据派生（`engine='ragflow'`, `embeddingModelRef=dataset.embedding_model`）；显式提供仍严格校验 |
| `engineIndexVersion` | 记录 | `ds-<12hex>`（派生） |
| `build_evidence.dataset` | 记录 | dataset 元数据 + 文档数 + 有限抽样（不含正文） |
| `build_evidence.datasetReuse` | 记录 | 跨 Version 复用同一 dataset 时的共享版本 id 列表 |

### 3.2 幂等与唯一性

| 场景 | 行为 |
|---|---|
| 同 Version + provider + 同 dataset（非失败） | **幂等返回同一 `indexBuildId`**（HTTP 200，`idempotentReplay:true`），不再读引擎 |
| 同 `Idempotency-Key` + 异事实 | 409 `KNOWLEDGE_INDEX_BUILD_CONFLICT` |
| 同 Version + **不同** dataset | 409 `KNOWLEDGE_INDEX_BUILD_DUPLICATE`（**一 Version 一 dataset**，沿用约束） |
| 同 spec 已 `DEPRECATED` | 409 `KNOWLEDGE_INDEX_BUILD_DUPLICATE` |
| 跨 Version 复用同一 dataset | **允许**；`build_evidence.datasetReuse.sharedWithVersionIds` 记录共享版本 |
| `FAILED/VERIFY_FAILED` 后重试 | 新 `indexBuildId`（失败行不占用 spec 唯一索引） |

`adopt` 的 `buildSpecDigest = digestContent({assetVersionId, contentDigest, documentManifestDigest, providerRef, indexBuildMode:'adopt', engineDatasetId})`。
**build 模式的公式不变**：`digestContent({assetVersionId, contentDigest, documentManifestDigest, providerRef, engineConfigDigest})`。

> 因为 adopt 的 spec 不含 `engineConfig`，重复请求即使显式传入不同 `engineConfig` 也返回同一 build：
> 既有 dataset 的 embedding/切分是**引擎事实**，治理侧不得通过 build 请求改写；如需换 embedding，必须在 RAGFlow 侧新建 dataset 并新建 Version。

### 3.3 状态与事件

```text
PENDING → BUILDING → BUILT → VERIFYING → VERIFIED → PUBLISHED
                                     ↘ VERIFY_FAILED
```

- 一次 adopt 请求完成到 `PUBLISHED`（或 `VERIFY_FAILED`）；事件与审计同事务写；
- `PENDING/BUILDING` 阶段不触达引擎写接口；`BUILT` 仅表示「dataset 事实已读取」；
- `getDataset` 失败（不存在/空数据集）**不创建 build 行**（请求前置条件，不是构建失败事实）：404 `RAGFLOW_DATASET_NOT_FOUND` / 409 `RAGFLOW_DATASET_EMPTY`；
- 独立 `POST .../verify` 对 adopt 只做幂等回放（已 `PUBLISHED`），否则 409（adopt 不重放 build 判据）。

---

## 4. 错误码（域内，不进入 `TARGET_ERROR_CODES`）

| 码 | HTTP | 触发 |
|---|---|---|
| `RAGFLOW_DATASET_NOT_FOUND` | 404 | adopt 的 `engineDatasetId` 在引擎侧不存在 |
| `RAGFLOW_DATASET_EMPTY` | 409 | **P1-15 新增**：dataset 存在但无文档（空数据集不可采纳） |
| `RAGFLOW_ARGUMENT_INVALID` | 422 | `engineDatasetId` 为空/含路径字符 |
| `RAGFLOW_PROVIDER_DENIED` | 403 | 引擎拒绝（dataset 权限/ACL） |
| `RAGFLOW_PROVIDER_UNAVAILABLE / _TIMEOUT / _RATE_LIMITED` | 503/504/429 | 引擎不可达/限流（fail-closed，不自动重试） |
| `KNOWLEDGE_VERIFY_PROBE_INVALID` | 422 | adopt 缺 `query` / 带 `expectDocumentIds` / `expectMinChunks<1` |
| `KNOWLEDGE_INDEX_BUILD_DUPLICATE` | 409 | 一 Version 多 dataset / 同 spec 已 DEPRECATED |
| `KNOWLEDGE_INDEX_BUILD_CONFLICT` | 409 | 同 Idempotency-Key 异事实 / revision 冲突 |
| `KNOWLEDGE_INDEX_BUILD_TRANSITION_INVALID` | 409 | 独立 verify 一个非 PUBLISHED 的 adopt build |
| `KNOWLEDGE_INDEX_BUILD_SPEC_MISMATCH` | 502 | 检索返回的 `engineIndexVersion` 与记录不一致 |

---

## 5. 兼容性与影响

| 维度 | 影响 |
|---|---|
| 既有 build 请求 | **无破坏**：不传 `indexBuildMode` → `build`；spec digest/verify/状态机/幂等全部不变 |
| 历史 build 行 | `build_evidence` 无 `indexBuildMode` → 视为 `build`（不臆造 adopt） |
| Adapter 接口 | 新增只读 `getDataset`；`retrieve` 新增可选 `scope`；`RagflowRetrieveItem` 新增可选 `documentName/managed` |
| 数据库 | 无迁移：`indexBuildMode` 存 `build_evidence`，dataset 复用既有 `engine_dataset_id` 列 |
| Runtime Resolve | adopt build 走新反伪造分支；build/context 路径不变 |
| 安全 | 不放宽：adopt 不写引擎；仍要求 FROZEN 版本 + Manifest artifact；Runtime Resolve 仍要求 PUBLISHED build + PUBLISHED 版本 + PDP + 审计 |

---

## 6. P1-15b 待办（交接）

1. **真实内容上传链**：为 `RagflowDocumentInput` 引入正文/对象存储引用（新增 manifest 侧内容引用或独立内容通道），打通 `createDataset→upload→parse`，并补真实引擎写验收；
2. **D14 统一**：真实引擎 build 模式的 verify 判据（chunk 级 `sha256(text)` vs document 级 `chunkingDigest`）需要一次契约冻结，二选一并更新 build 路径与真实引擎回归；
3. **真实 RAGFlow 只读联调**（Manager 部署后）：`GET /api/v1/datasets` 枚举 12 个数据集 → 对选定数据集执行 adopt → `retrieve` + Runtime Resolve 真机证据；
4. **dataset 治理**：adopt 后 dataset 增删文档/改名会使 `ds-<12hex>` 变化（verify/resolve 拒绝），需要运维变更流程（冻结窗口/重建 adopt build）；
5. **ACL**：adopt 现有数据集没有 EAAGP 逐文档 `aclRef`；当前以 Version 级 PDP 为授权权威，真实 per-document ACL 映射仍待 O-02；
6. **控制台/Studio**：P1-15 未改 console；adopt 表单/枚举数据集 UI 需 P1-9 后续接线（NOT RUN）。

---

## 7. 本轮验证（实际执行）

```powershell
$node = "C:\Program Files\nodejs\node.exe"
cd "E:\work\deepseek harness\governance"

& $node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
& $node --import tsx --test --test-concurrency=1 test/p1-15-knowledge-adopt.test.mjs          # 13/13
& $node --import tsx --test --test-concurrency=1 test/p1-knowledge-index-build.test.mjs       # 16/16（回归）
& $node --import tsx --test --test-concurrency=1 test/p1-runtime-resolve.test.mjs             # 18/18（含 adopt）
& $node --import tsx --test --test-concurrency=1 test/p1-13-ragflow-remote.test.mjs \
    test/p1-manifest-knowledge-context.test.mjs                                              # 35/35（回归）
```

证据边界：adopt 全链使用进程内确定性 mock fixture 与 fake HTTP server，**不是**真实 RAGFlow 验收。
真实 RAGFlow 只读（getDataset/retrieve）由 Manager 部署后执行；真实写（createDataset/upload/parse）**NOT RUN**。

---

## 8. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-26 | P1-15 初版：adopt 模式（场景 A）、D14 verify 分判、Runtime Resolve adopt 反伪造、错误码 `RAGFLOW_DATASET_EMPTY`、P1-15b 待办。 |
