# P1-3 Knowledge 契约实施注记（Asset / Version / Index Build + RAGFlow Adapter）

- 状态：**IMPLEMENTED（P1-3，mock 全链；真实 RAGFlow NOT RUN）**
- 日期：2026-11-25
- 归属：ASSET（资产/版本/权限/审计）+ KCX（知识语义）+ Adapter（外部引擎）
- 依据（FROZEN 输入）：
  - [`phase2-p1-knowledge-model.md`](./phase2-p1-knowledge-model.md)（三层模型、四类 digest、Index Build 状态机）
  - [`phase2-p1-asset-unified-contract.md`](./phase2-p1-asset-unified-contract.md)（C1/C2，复用 Asset V2）
  - [`phase2-p1-manifest-knowledge-context.md`](./phase2-p1-manifest-knowledge-context.md)（P1-5 消费，本卡只对齐字段）
  - [`../adr/0015-knowledge-version-index-build-separation.md`](../adr/0015-knowledge-version-index-build-separation.md)
- 实现基线：`governance/db/migration-v60-knowledge-index-build.sql`、
  `governance/src/knowledge/**`、`governance/src/integrations/ragflow-*.ts`
- 测试：`governance/test/p1-knowledge-asset.test.mjs`、`p1-knowledge-index-build.test.mjs`、
  `p1-knowledge-ragflow-adapter.test.mjs`、夹具 `p1-knowledge-fixtures.mjs`

> 本文件是**实施注记**，不修改契约。任何与契约的偏差都列在 §7，需 P1-5/P1-9/Architect 复核后收敛。

## 1. 三层对象落地

| 契约对象 | 落地位置 | 说明 |
|---|---|---|
| Knowledge Asset | `asset_definition`（`kind/canonical_kind/asset_type_code='knowledge'`） | 复用既有 `POST /api/v1/assets`；本卡不新增资产创建 API。`asset_type_code` 在首个 Knowledge Version 冻结时投影。 |
| Knowledge Version | `asset_version`（`type_schema_version='eaagp.knowledge/v2'`） | 不可变内容事实；`content_digest` 权威；`schema` 承载 `eaagp.knowledge/v2` 元数据（正文/chunk/向量禁止）。 |
| Document Manifest | `asset_artifact`（`kind='COMPILED'`, media `application/vnd.eaagp.knowledge-document-manifest+json`） | 版本行只存 `artifactId/artifactDigest/documentCount/chunkCount`；artifact 内联 NDJSON（≤1 MiB），`digest=sha256(NDJSON bytes)`。 |
| Knowledge Index Build | `knowledge_index_build`（v60 新建） | Version 1:N Build；固定 content/manifest/buildSpec/engineConfig digest、provider/engine、dataset/index version、状态、验证探针与证据。 |
| Build 生命周期事件 | `knowledge_index_build_event`（v60 新建） | append-only；投影与事件同事务写；`idempotency_key` 唯一。 |

基数与不变量（实现点）：

- 1 Asset → N Version；1 Version → N Build；每个 Build 只属于 1 Version（`asset_version_id NOT NULL + FK`）。
- 同 Version 的**不同** Build 由 `buildSpecDigest` 区分；同 spec 重复创建幂等返回既有 `indexBuildId`（冻结选择，见 §5）。
- 重建索引**不写** `asset_version`：测试锁定 `asset_version` 行数/digest/schema 不变。
- 已 `DEPRECATED` 的 Version 拒绝新建 Build（409 `KNOWLEDGE_VERSION_DEPRECATED`）。

## 2. Version 创建（原子写入顺序）

路径（同一服务，两个入口）：

- 契约路径：`POST /api/v1/knowledge/assets/:assetId/versions`（领域包装）；
- 兼容路径：既有 `POST /api/v1/assets/:id/versions`，当 `body.schema.schemaVersion='eaagp.knowledge/v2'` 时由 preHandler 交给同一服务。

服务实现 `governance/src/knowledge/knowledge-version.ts`：

1. 内容归一（`normalizeKnowledgeContent`：字段/长度/digest 格式/禁止正文与 ACL 内联/未知键拒绝）；
2. Document Manifest 归一 + 排序 + NDJSON 序列化（固定字段序、`(sourceId, documentId)` 升序、`\n` 结尾、UTF-8 无 BOM）；
3. 复算 `documentManifestDigest`（`sha256(bytes)`）与客户端 `artifactDigest/documentCount/chunkCount` 逐字比对；
4. 复算 `sourceDigest`（逐文档 contentDigest，documentId 字典序）并比对；
5. 复算 `contentDigest`（契约 §4.3；`artifactId` 不入 digest，`artifactDigest` 入 digest）；
6. **同一事务**：
   - 调用 P0 `freezeAssetVersion`（版本 id 唯一、依赖精确、秘密扫描、`definition.current_version`）；
   - 将 `asset_version.content_digest/compiled_digest` 对齐为契约 `contentDigest`，写 `source_digest`、
     `asset_type_code='knowledge'`、`type_schema_version='eaagp.knowledge/v2'`；
   - 写 `asset_artifact(kind='COMPILED')`；
   - 写 `asset_lifecycle_event(FROZEN)` + `asset_audit_event(ast.version.freeze)`（复用 P0-2 `recordLifecycleEvent`）；
7. 任一步失败整体 `ROLLBACK`：不会出现「版本存在但 artifact 缺失」或 digest 不一致的行。

幂等/不可变：同 `assetId@version` 重复创建 → 409 `ASSET_VERSION_ALREADY_EXISTS`（P0 既有语义，KC 资产兼容检查要求「同内容幂等、异内容 409」；本卡沿用 P0 冲突口径并在测试锁定）。改内容必须新建 Version，旧行 `schema/content_digest` 不被改写。

## 3. 四类 Digest（可复算）

统一复用 `governance/src/compiler.ts` 的 `digestContent`（`canonicalJson`：键序无关、undefined 丢弃、数组保序）。

```text
sourceDigest            = digestContent({ sourceId, sourceKind, generation, uriRef, aclRef,
                                          documents: [{documentId, contentDigest}]  // documentId 字典序
                                        })
documentManifestDigest  = 'sha256:' + sha256(NDJSON bytes)
contentDigest           = digestContent({ schemaVersion, description,
                                          sourceSnapshot:{sourceId, sourceKind, generation, uriRef, sourceDigest, aclRef},
                                          documentManifest:{artifactDigest, documentCount, chunkCount},
                                          parser, chunking, acl, retrieval, required })
engineConfigDigest      = digestContent({ engine, engineVersion?, embeddingModelRef, indexParams,
                                          similarityMetric, chunkTableSchemaVersion })
buildSpecDigest         = digestContent({ assetVersionId, contentDigest, documentManifestDigest,
                                          providerRef, engineConfigDigest })
```

- `asset_version.content_digest` = `contentDigest`（契约 §4.3）；`asset_version.source_digest` = `sourceDigest`；
  `documentManifestDigest` = `asset_artifact.digest`；
- `knowledge_index_build.content_digest/document_manifest_digest` 是构建时快照，必须等于 Version 权威值；
- 可消费 Release 的 `metadata.indexBuildDigest` 只等于 `verification_digest`。缺验证结果则 `bindKnowledgeReleaseReference` 拒绝（422 `KNOWLEDGE_REFERENCE_INCOMPLETE`），不用 `build_spec_digest` 顶替。实现在 `governance/src/knowledge/knowledge-release-reference.ts`。
- `knowledgeIndexBuildView.indexBuildDigest` 仍是构建读模型：尚未写出 `verification_digest` 时回显 `build_spec_digest`。该回显不进入 Release 引用。
- 测试独立复算（不经产品 helper）并锁定 NDJSON 字节 digest、JSONB 往返后 `digestContent` 不变。

### 3.1 Release 引用闭包（ACX-A-TYPE-KNOWLEDGE.REFERENCE-CLOSURE）

`collectKnowledgeEntry` 在写入 KNOWLEDGE Entry 前调用 `bindKnowledgeReleaseReference`。五项与错误码：

| 引用字段 | 来源 | 缺失或非法 |
|---|---|---|
| `provider` | `knowledge_index_build.provider_ref` | `KNOWLEDGE_REFERENCE_INCOMPLETE`（`missingField=provider`） |
| `exactVersion` | `asset_version.version`，拒绝 `latest`/`stable` | `missingField=exactVersion` |
| `identity` | `asset_version.id`，必须等于 `assetId@exactVersion` | `missingField=identity` |
| `contentIntegrity` | `asset_version.content_digest` | `missingField=contentIntegrity` |
| `verificationResult` | `knowledge_index_build.verification_digest` | `missingField=verificationResult` |

另外三个 422：`KNOWLEDGE_EXTERNAL_ACL_NOT_AUTHORITY`（外部 ACL 被当作 PDP 跳过）、`KNOWLEDGE_EXTERNAL_MODEL_NOT_ASSET`（引擎表结构被当作 Asset Model）、`KNOWLEDGE_EXTERNAL_BODY_FORBIDDEN`（引用或 BuildArtifact 投影带了外部正文）。`knowledge.*` 资产的 provider 与两枚 digest 走契约正则；历史 `kb.*` 短摘要只要求五项非空且身份形状正确。不改 `knowledge-version.ts` 的 INSERT 顺序。`KNOWLEDGE_REFERENCE_INCOMPLETE` 的 HTTP 错误信封同时以 `error.details.missingField` 返回缺失字段（仅该错误码投影 details；其它错误码错误信封不变）。

## 4. API 与权限（契约 §8）

| 方法/路径 | 权限 | 说明 |
|---|---|---|
| `POST /api/v1/knowledge/assets/:assetId/versions` | `EDIT` | 创建 `eaagp.knowledge/v2` + Document Manifest artifact（整体事务） |
| `GET /api/v1/knowledge/assets/:assetId/versions` | `VIEW` | 版本列表（digest 复算/artifact 绑定视图） |
| `GET /api/v1/knowledge/versions/:versionId` | `VIEW` | 版本详情；含 `contentDigestRecomputed/digestMatches` |
| `POST /api/v1/knowledge/versions/:versionId/index-builds` | `MAINTAIN` + human，`Idempotency-Key` 必填 | 创建构建（同 spec 幂等） |
| `GET /api/v1/knowledge/versions/:versionId/index-builds` | `VIEW` | 构建列表 |
| `GET /api/v1/knowledge/index-builds/:indexBuildId` | `VIEW` | 构建详情（evidence 摘要，不含正文） |
| `POST /api/v1/knowledge/index-builds/:indexBuildId/verify` | `MAINTAIN` | 验证探针 |
| `POST /api/v1/knowledge/index-builds/:indexBuildId/publish` | `MAINTAIN` + human | 发布 |
| `POST /api/v1/knowledge/index-builds/:indexBuildId/deprecate` | `MAINTAIN` + human，`reason` 必填 | 废弃 |
| `POST /api/v1/knowledge/index-builds/:indexBuildId/retrieve` | 资产 `VIEW` + 租户一致 | **仅 Adapter/内部/测试**；P1-5 起统一走 Runtime Resolve（PDP + runtime_audit_event） |

- 跨租户一律 404（`ASSET_NOT_FOUND` / 不泄露存在性），拒绝路径写 `asset_audit_event` DENY；
- 写成功写 `asset_audit_event`：`ast.knowledge.index.build|verify|publish|deprecate`（与 `knowledge_index_build_event` 同事务）；
- 读接口不写审计（P1-5 runtime 侧另写 runtime_audit_event）。

## 5. Index Build 状态机与幂等

```text
PENDING → BUILDING → BUILT → VERIFYING → VERIFIED → PUBLISHED → DEPRECATED
               ↘ FAILED        ↘ VERIFY_FAILED
```

- 合法迁移表：`KNOWLEDGE_INDEX_BUILD_TRANSITIONS`（纯函数 `isLegalKnowledgeIndexBuildTransition` 可单测）；
- 非法迁移 → 409 `KNOWLEDGE_INDEX_BUILD_TRANSITION_INVALID`；
- 状态更新 `WHERE index_build_id=$1 AND revision=$n`（`FOR UPDATE` + revision 检查），冲突 → 409 `KNOWLEDGE_INDEX_BUILD_CONFLICT`；
- 终态 `FAILED/VERIFY_FAILED/DEPRECATED` 不可再迁移；重试必须新 `indexBuildId`（失败行不占用 spec 唯一索引）。

幂等（KC-04 冻结选择：**幂等返回同一 indexBuildId**，非 409）：

| 场景 | 行为 |
|---|---|
| 同 Version + provider + `buildSpecDigest`（非失败） | 返回既有 build（`idempotentReplay:true`，HTTP 200） |
| 同 `Idempotency-Key` + 同事实 | canonical 六段键回放首响应（HTTP 200/201，`x-idempotency-replayed:true`） |
| 同 `Idempotency-Key` + 异事实 | 409（canonical：`IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`；若到达服务层：`KNOWLEDGE_INDEX_BUILD_CONFLICT`） |
| 同 spec 已有 `DEPRECATED` 终态 build | 409 `KNOWLEDGE_INDEX_BUILD_DUPLICATE`（不得静默复用终态） |
| `FAILED/VERIFY_FAILED` 后同 spec 重试 | 新 `indexBuildId`（成功） |

> 为使知识写路由具备 canonical（比较 payload）幂等语义，`governance/src/idempotency.ts` 的
> `ASSET_IDEMPOTENCY_PREFIXES` 追加 `/api/v1/knowledge`（避免落到 v1.ts 旧全局 `request_idempotency`，
> 该缓存不比较 payload，会把异事实回放成 200）。这是本卡唯一一处知识前缀之外的共享文件改动。

## 6. 验证探针（verify）

- 探针在创建 Build 时归一存入 `verification_probe`：`{schemaVersion:'eaagp.knowledge-verify/v1', query, topK, expectDocumentIds, expectMinChunks, engineIndexVersionExpect}`；
- 通过判据（全部满足）：返回 chunk ≥ `expectMinChunks`；命中集合包含 `expectDocumentIds`；每条 `contentDigest` 与该文档 manifest `chunkingDigest` 一致；`engineIndexVersion` 与构建值一致；
- 失败 → `VERIFY_FAILED`，`verification_probe.failures[]`（`CHUNK_COUNT_BELOW_MIN / EXPECTED_DOCUMENT_MISSING / CHUNK_DIGEST_MISMATCH / UNKNOWN_DOCUMENT / ENGINE_INDEX_VERSION_MISMATCH`），
  `verification_digest = digestContent({probe, observed})` 供 QA 复核；不可发布（409 `KNOWLEDGE_INDEX_BUILD_NOT_VERIFIED`）；
- Provider 异常（不可用/ACL 全拒）→ `VERIFY_FAILED`（`fail-closed`），reason 截断 ≤500 且不含 secret/正文。

## 7. 偏差与 NOT RUN（必须随验收保留）

| # | 偏差/未覆盖 | 影响 | 收口 |
|---|---|---|---|
| D1 | P0 `freezeAssetVersion` 先按信封 `{schema,deps,acl,source}` 计算 `content_digest`；本服务在同一事务内对齐为契约 §4.3 `contentDigest` | 既有 `runAssetEvaluation` 的 `expected` 仍按信封公式，knowledge 版本的**类型化评估/版本发布**未接线 | P1-9（与 `knowledge.digest` evaluator 一起）；本卡测试用评估夹具推进生命周期并标注 |
| D2 | `retrieve` 路由只做资产权限 + 租户/ACL mock 校验，**未接 PDP `knowledge.retrieve`**、未写 `runtime_audit_event` | 不能作为运行侧对外检索通道 | P1-5 `POST /api/v1/runtime/resolve`（10 检查点） |
| D3 | **P1-13 已实现** `RemoteRagFlowAdapter`（RAGFlow v1.0 HTTP：datasets/documents/chunks/retrieval；fake HTTP server 契约测试通过）；真实 RAGFlow 写/读仍 **NOT RUN**（Manager 部署后只读联调） | 真实引擎 dataset/document/index/retrieve 未验收 | 见 [`p1-13-ragflow-remote-runbook.md`](../ops/p1-13-ragflow-remote-runbook.md) |
| D12 | P1-3 `RagflowDocumentInput` 只有 digest、无正文；remote `uploadDocument` 依赖可选扩展 `document.content`，缺失时 422 `RAGFLOW_DOCUMENT_CONTENT_MISSING`（不上传占位内容） | 现有 Knowledge 服务不会传正文 → 真实写链（createDataset→upload→parse）跑不通（有意 fail-closed） | 后续契约扩展：manifest/独立通道承载正文或对象存储引用 |
| D13 | RAGFlow 无 index version；`engineIndexVersion` 由 adapter 对引擎 dataset 文档集（id/名称/chunk_count/run）确定性派生 `idx-<12hex>` | 不是引擎原生版本；dataset 文档集变化会改变版本 | 与 D12 一并复核是否改为引擎侧显式标记 |
| D14 | remote `retrieve` 的 `contentDigest` 按本卡要求为 `sha256(text)`（chunk 级），P1-3 verify 判据是「chunk digest == manifest `chunkingDigest`」（document 级） | 真实引擎 verify 会报 `CHUNK_DIGEST_MISMATCH`，需契约裁定 | P1-13 后续卡 / 契约 errata |
| D15 | ACL 由 adapter 侧按文件名编码的 `aclRef` 过滤（RAGFlow retrieval 无 per-call ACL）；`deniedCount` 按引擎 `chunk_count` 计 | 未授权 chunk 到达治理进程但不返回调用方；dataset 必须一 Version 一个 | P1-5/PDP 仍为权威；真实 ACL 映射待 O-02 |
| D16 | remote 429/5xx **不自动重试**；超时 connect/整体分别计时 | 瞬时故障 fail-closed | 调用方退避/告警（runbook §5） |
| D17 | API Key 构造期解析并随 Adapter 缓存；轮换需重启治理进程 | 轮换窗口有中断 | 后续可懒解析/密钥管理器推送 |
| D18 | remote dataset 名/document 名由 adapter 确定性派生：dataset 名可追溯（≤128），document 文件名编码溯源元数据（≤200） | 名称是检索回映射的唯一依据；超长 fail-closed | runbook §2 运维约束 |
| D19 | P1-15 adopt：`indexBuildMode` 存 `build_evidence.indexBuildMode`（**无** schema 迁移）；历史行无该键 → 视为 `build` | 读模式需解析 JSONB（build 行量小，可接受） | 若后续需要独立列，由 Owner 评估 additive migration |
| D20 | adopt 的 `getDataset` 失败（404 不存在 / 409 空数据集）**不落 build 行**；与 build 失败（留 FAILED 行）语义不同 | 调用方看到真实前置条件错误；无半成品行 | runbook 以 HTTP 码验收 |
| D21 | adopt 一次请求完成 `PENDING→…→PUBLISHED`，**不校验** `KNOWLEDGE_PUBLISH_ELIGIBLE_VERSION_STATES` 发布门 | build 可 PUBLISHED 而版本仍 FROZEN；Runtime Resolve 仍要求版本 PUBLISHED（既有门不变） | 版本发布仍走 ASSET lifecycle / P1-9；契约 errata §3.3 |
| D22 | adopt 的 `engineIndexVersion = ds-<12hex>` 由 dataset 文档集派生；dataset 增删/改名/重解析即漂移 | 引擎无原生版本；漂移后 verify/Runtime Resolve 拒绝（502/VERIFY_FAILED） | runbook 规定 adopt 后 dataset 冻结窗口 |
| D23 | adopt 验证是**抽样**（场景问题 + topK），不是全量内容评测 | 「至少 1 条命中」只证明可检索，不证明知识质量 | 内容质量仍属 P1-9 评估；runbook 写明 |
| D4 | mock 检索文本为 `[mock-fixture] ...` 合成占位，score 为确定性 fixture 计算 | 不是检索质量/内容证据 | 真实 RAGFlow 验收时替换 |
| D5 | Knowledge Asset 创建复用 `POST /api/v1/assets`；`asset_type_code` 在首个版本冻结时投影 | 未冻结版本的资产 `asset_type_code` 可能为 NULL（读取用 `COALESCE`） | 可接受；如需要可在资产创建时投影（需改 catalog-service，本卡未做） |
| D6 | 既有 freeze 路径被 preHandler 拦截，返回 Knowledge 版本视图（而非原始 `asset_version` 行） | 响应形状与 P0 不同，字段为超集（含 digest 复算/artifact 绑定） | 语义等价；P1-5 若有消费者依赖原始行需对齐 |
| D7 | `engineConfig` 原文存 `build_evidence.engineConfig`（契约表无 engine_config 列） | 重建/复核需要读取 evidence；权威仍是 `engine_config_digest` | 可接受；如需列则后续 expand |
| D8 | 异步引擎构建（pollStatus=BUILDING）只保留 BUILDING 并返回，GET 轮询；mock 立即 BUILT | 真实异步时序未验收 | O-02 真实适配时补 |
| D9 | `knowledge_index_build_event` 在契约 §6.1 之外补充创建事件（`from_status=null,to_status=PENDING`） | additive，便于追溯 | 可接受 |
| D10 | Manifest `KNOWLEDGE` Entry / `collectManifestEntries` / Session 签发未改动 | KC-07..KC-10 不在本卡范围 | P1-5 |
| D11 | 历史 `eaagp.knowledge/v1`（P0 骨架）资产不能建 Index Build（内容校验 409/422） | 需先升级为 v2 版本（契约 §6.3 允许的兼容口径） | 资产统一契约已声明 |

验收映射（本卡可执行）：

- **KC-01 / KC-02**：`p1-knowledge-asset.test.mjs`（digest 复算、描述变更新版本、manifest 篡改 422、无半成品行）；
- **KC-03 / KC-04**：`p1-knowledge-index-build.test.mjs`（同 Version 多 Build、digest 不同、同 spec 幂等、异 key 409）；
- **KC-05 / KC-06**：状态机表 + 跳步 409 + 验证失败 `failures[]` + 不可发布；
- **KC-07..KC-10**：**NOT RUN**（P1-5 Manifest/Runtime + P1-9 真机验收）。

## 8. 安全与证据

- 不同步、不提交真实 RAGFlow 凭证；只接受 SecretRef（`RAGFLOW_API_KEY_SECRET`，兼容旧名
  `RAGFLOW_API_KEY_SECRET_REF`），部署侧注入实际密钥；
- 版本内容/artifact/evidence **不存正文、chunk、向量、用户清单、endpoint 密码**；`asset_version.schema` 禁止字段有递归扫描（422）；
- 审计/事件不含正文；失败 reason 截断 ≤500；
- 测试使用合成文档与确定性 mock；P1-3 不产生真实 RAGFlow 验收结论。

## 9. P1-13 remote adapter（实现注记）

P1-13 把 D3 的 fail-closed 占位替换为 RAGFlow v1.0 HTTP 实现，P1-3 的接口签名、mock、工厂调用点均不变。

- 配置：`RAGFLOW_MODE=remote|mock`、`RAGFLOW_BASE_URL`（默认 `http://10.0.3.82:9380`）、
  `RAGFLOW_API_KEY_SECRET`（`file:/run/secrets/ragflow.json` 解析 `{apiKey, baseUrl?}` 或 `env:<NAME>`）；
  兼容旧名 `RAGFLOW_ADAPTER_MODE` / `RAGFLOW_ENDPOINT` / `RAGFLOW_API_KEY_SECRET_REF`；
- 五方法映射、超时/429/5xx、检索规范化与 ACL 语义见
  [`p1-13-ragflow-remote-runbook.md`](../ops/p1-13-ragflow-remote-runbook.md) §1/§2/§5；
- 事实边界：`test/p1-13-ragflow-remote.test.mjs` 使用 fake HTTP server 验证请求/响应契约（17 条），
  **不是**真实 RAGFlow 验收；真实写（createDataset/upload/parse）NOT RUN，真实只读联调由 Manager 部署后执行；
- 与 P1-3 verify 的口径差异（chunk 级 `sha256(text)` vs document 级 `chunkingDigest`）见 D14，
  在契约裁定前不要把真实引擎 verify 结果当作通过。

## 10. P1-15 adopt（既有 RAGFlow 数据集，场景 A）

P1-15 在**不改 build 路径**的前提下新增 `indexBuildMode='adopt'`，把既有 RAGFlow 数据集直接采纳为
某个不可变 Knowledge Version 的 Index Build，绕开 D13-1（无正文 → 真实写链不可用）。

### 10.1 实现落点

| 文件 | 变更 |
|---|---|
| `governance/src/integrations/ragflow-types.ts` | 新增只读 `getDataset`、`RagflowDatasetMetadata`、`retrieve.scope='build'\|'adopt'`、item `documentName/managed`、`RAGFLOW_DATASET_EMPTY` |
| `governance/src/integrations/ragflow-remote.ts` | `getDataset`（`GET /api/v1/datasets?id=` + 分页兜底、404/空集校验、`ds-<12hex>` 派生）；`retrieve(scope=adopt)` 接受非 EAAGP 文档、不逐文档 ACL、`sha256(text)` |
| `governance/src/integrations/ragflow-mock.ts` | adopt fixture（`adoptedDatasets` / `registerAdoptedDataset`）、`getDataset`、adopt 检索；`calls.getDataset` 计数器 |
| `governance/src/knowledge/knowledge-contract.ts` | `evaluateAdoptKnowledgeVerification`（sha256(text)/来源/版本判据，证据不含正文） |
| `governance/src/knowledge/index-build-service.ts` | `indexBuildMode` 归一/视图、`createAdoptIndexBuild` 全链（不调写接口）、幂等/一 Version 一 dataset/跨 Version 复用记录、retrieve adopt 分支 |
| `governance/src/delivery/runtime-resolve.ts` | adopt build 的 Provider 反伪造分支（digest/来源/`engineIndexVersion` 漂移校验） |
| `governance/test/p1-15-knowledge-adopt.test.mjs` | 13 条：adopt 成功/404/空集/幂等/一 Version 一 dataset/跨 Version 复用/无命中/retrieve 规范化/探针校验/build 回归/纯函数/remote HTTP 契约/mock fixture |
| `governance/test/p1-runtime-resolve.test.mjs` | 新增 adopt 端到端 Resolve（10 检查点 + 来源/版本/digest） |

### 10.2 不变量

1. **不写引擎**：adopt 只调 `getDataset` + `retrieve`；`createDataset/uploadDocument/startIndexBuild/pollStatus` 调用次数为 0（测试断言）；
2. **build 语义不变**：不传 `indexBuildMode` → 原路径；`buildSpecDigest` 公式、verify 判据（`chunkingDigest`）与回归测试全部不变；
3. **一次请求到 PUBLISHED**：`PENDING→BUILDING→BUILT→VERIFYING→VERIFIED→PUBLISHED`（6 revisions），事件/审计同事务；
4. **一 Version 一 dataset**：不同 dataset → 409；跨 Version 复用允许且 `build_evidence.datasetReuse` 记录；
5. **无命中即失败**：`VERIFY_FAILED` 终态，不可发布/不可重复 verify（重试新建 build）；
6. **证据不含正文**：`verificationSample` 只存 chunk 元数据 + digest。

### 10.3 事实边界

- adopt 全链测试使用进程内 mock fixture 与 fake HTTP server，**不是**真实 RAGFlow 验收；
- 真实 RAGFlow 只读（`getDataset`/`retrieve`）由 Manager 部署后执行；真实写 **NOT RUN**；
- 场景 A 步骤与可用数据集见 [`p1-15-knowledge-adopt-runbook.md`](../ops/p1-15-knowledge-adopt-runbook.md)；
- D14 的 build 模式对齐与真实写链属 **P1-15b**（errata §6）。

## 11. P1-17 remote createDataset 字段对齐（运行版 RAGFlow v1.0）

Manager 在真实运行版上实测出 createDataset 的字段白名单后，P1-17 只改 remote adapter 的请求契约，
P1-3 接口签名、mock fixture、Index Build 状态机与 build/verify 判据均不变。

### 11.1 实现落点

| 文件 | 变更 |
|---|---|
| `governance/src/integrations/ragflow-remote.ts` | `createDataset` body 精确为 `{name, parse_type:1, parser_id, permission:'me'}`；删除 `description`/`chunk_method`/`embedding_model`；新增 `parserId` 配置 + 构造期校验；`run='SUCCESS'` 按 `DONE` 处理 |
| `governance/src/integrations/ragflow-adapter.ts` | 新增 `RAGFLOW_PARSER_ID`（默认 `naive`）映射与默认 Adapter 缓存键 |
| `governance/test/p1-13-ragflow-remote.test.mjs` | body 精确 `deepEqual`；fake 复刻 101（extra inputs）/102（parser_id required）校验；`RAGFLOW_PARSER_ID` 默认/覆盖/非法；`SUCCESS` 别名；真实 doc/chunk 附加字段容错（20 条） |
| `governance/test/p1-knowledge-ragflow-adapter.test.mjs` | 回归修复：P1-15 给 mock `calls` 增加 `getDataset` 后该断言未同步（HEAD 已红），补 `getDataset: 0` |
| `docs/ops/p1-13-ragflow-remote-runbook.md` | 新增 §2.1「运行版 API 差异」、配置表、错误码 101/102 说明、D17-1..3 |

### 11.2 字段事实（真机实测 → adapter）

| 字段 | 运行版行为 | adapter |
|---|---|---|
| `name` | 接受 | 必发（确定性名，承载 tenant/asset/version/digest） |
| `parse_type: 1` | 接受（BuiltIn） | 必发 |
| `parser_id` | `parse_type=1` 时**必填**；缺 → `code 102` | 必发（默认 `naive`，`RAGFLOW_PARSER_ID` 覆盖） |
| `permission: 'me'` | 接受 | 必发 |
| `description` | `code 101 extra inputs are not permitted` | 不再发送 |
| `chunk_method` | `code 101 extra inputs are not permitted` | 不再发送 |
| `embedding_model` | **未验证** | 不发送（D17-1）；待探针确认后决定是否恢复为可选 |

### 11.3 事实边界

- 本卡**没有**发起真实 createDataset/upload/parse；字段结论来自 Manager 真机实测，本卡只做代码与 fake 对齐；
- fake server 已复刻运行版的 101/102 校验，任何回退到 `description`/`chunk_method` 的改动都会让测试变红；
- 真实写链、真实 `embedding_model`/`parser_id` 取值、ACL 真机：**NOT RUN**（runbook §9）。

