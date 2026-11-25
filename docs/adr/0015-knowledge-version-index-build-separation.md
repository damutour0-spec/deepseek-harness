# 0015. Knowledge Version 与 Knowledge Index Build 分离

- 状态：proposed（P1-1 契约评审后转 accepted）
- 日期：2026-11-25
- 决策者：Architect
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md` §2 C2/§3.1（FROZEN）；`docs/EAAGP-Asset-Ontology-MKT-整体实施方案-2026-11-24.md` §8.3；REQ-KCX-002
- 关联契约：[`phase2-p1-knowledge-model.md`](../contracts/phase2-p1-knowledge-model.md)

## 背景

P0 的知识能力是 **Draft 级** 的：`knowledge_documents` / `knowledge_document_chunks` / `knowledge_studio_snapshots` 全部挂在 `asset_drafts` 上，Snapshot 是候选快照，无法表达「已发布知识版本」；外部检索引擎（RAGFlow）的索引代次、引擎版本、可复现性也没有治理事实。

把「文档内容/切分」和「某引擎对某输入的一次索引构建」混成一个对象，会导致：
- 换 embedding 模型或重建索引被迫产生新知识版本（历史被污染）；
- 同一版本只能有一个索引，无法并行多引擎/多参数对比；
- 索引失败/重建无法审计，也没有「这批检索结果来自哪次构建」的证据链。

## 决策

1. **三层对象，三个权威**：
   - **Knowledge Asset**：`asset_definition`（`asset_type_code='knowledge'`），逻辑身份；
   - **Knowledge Version**：`asset_version`（`type_schema_version='eaagp.knowledge/v2'`），**不可变内容事实**，固定 Source Snapshot、Document Manifest、Parser、Chunking、ACL Ref、Retrieval Config、Content Digest；
   - **Knowledge Index Build**：新增 `knowledge_index_build` 表，**外部引擎一次构建的治理投影**，固定 `assetVersionId`、`documentManifestDigest`、`buildSpecDigest`、`providerRef`、`engineDatasetId`、`engineIndexVersion`、`engineConfigDigest`、状态与验证证据。
2. **同一 Version 可对应多个 Index Build**；Manifest 用 `indexBuildId` 精确固定其中一个。禁止「版本即索引」的隐式等价。
3. **文档与切分不进版本表**：Document Manifest 以 `asset_artifact`（kind=`COMPILED`，media type `application/vnd.eaagp.knowledge-document-manifest+json`）承载，版本行只保存 `artifactId + artifactDigest + documentCount + chunkCount`。chunk 文本、向量、索引二进制**永远**不进入 `asset_version.schema`。
4. **变更落点唯一**（不可互换）：
   | 变更 | 新 Knowledge Version | 新 Index Build |
   |---|---|---|
   | 文档增删改、来源代次变化 | ✅ | ✅（重建） |
   | ACL 规则/权限引用变化 | ✅ | ✅ |
   | Parser 版本、chunking 参数变化 | ✅ | ✅ |
   | 检索参数（topK/阈值/filter 默认值）变化 | ✅ | ❌ |
   | 引擎实例、dataset、embedding 模型、索引算法参数 | ❌ | ✅ |
   | 引擎重建（输入完全相同） | ❌ | ✅ |
5. **Index Build 生命周期独立于资产版本生命周期**：
   `PENDING → BUILDING → BUILT → VERIFYING → VERIFIED → PUBLISHED → DEPRECATED`，另有终态 `FAILED`、`VERIFY_FAILED`。`DEPRECATED` 只能从 `PUBLISHED` 进入。
   - 资产版本必须至少 `FROZEN` 才能开始构建；进入 Manifest 必须同时满足 **版本 `PUBLISHED`** 且 **构建 `PUBLISHED`**。
   - 失败构建不删除、不覆盖；重试生成新的 `indexBuildId`。
6. **索引重建不得产生新知识版本**；知识内容变化不得在旧版本上偷偷重建并沿用旧 digest。

## 备选方案

- **A（否决）** 单表 `knowledge_snapshot` 同时装内容与索引代次（P0 Draft 思路直接生产化）：无法表达多引擎，重建即改版本，REQ-KCX-002 的「不可回放」标记无处落地。
- **B（否决）** 索引构建完全交给外部引擎，EAAGP 不记录：Manifest 无法固定 `indexBuildId`，场景 A 的「来源+版本+digest」证据链断裂。
- **C（采纳）** 版本固定内容、Index Build 固定构建事实、Manifest 同时固定两者（本 ADR）。

## 后果

- 正面：重建索引不污染知识版本；多引擎/多参数可并存；每次检索可回溯到 build + engine 代次。
- 正面：`asset_artifact.kind='INDEX_SNAPSHOT'` 可存放构建摘要/验证证据，无需新增大对象体系。
- 负面：P1-3 需要新增派生表、状态机、唯一约束、验证探针与 RAGFlow Adapter；`asset_artifact` 需要补写入口（P0 只建表无写 API）。
- 负面：Session 签发与 Provider Resolve 都多一个 fail-closed 检查点（构建已发布、未废弃），测试用例数增加。
- 迁移：P0 的 `knowledge_studio_snapshots` 保留为 **Draft/候选** 事实，不升级为 Version；发布时必须显式生成 `eaagp.knowledge/v2` 版本并写 Document Manifest artifact。
