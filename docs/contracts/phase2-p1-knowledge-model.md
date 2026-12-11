# P1 Knowledge 模型契约（Knowledge Asset / Version / Index Build）

- 状态：**PROPOSED（P1-1 契约，待评审冻结）**
- 日期：2026-11-25
- 归属：ASSET（资产模型/生命周期/权限）+ KCX（知识语义）+ 外部引擎 Adapter（索引实现）
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md` §2 C2、§3.1、§6 D1/D2（FROZEN）；ADR-0015；ADR-0016；REQ-KCX-002/005
- 上游： [`phase2-p1-asset-unified-contract.md`](./phase2-p1-asset-unified-contract.md)、[`asset-lifecycle-events.md`](./asset-lifecycle-events.md)、[`phase2-p1-manifest-knowledge-context.md`](./phase2-p1-manifest-knowledge-context.md)
- 实现基线：`governance/src/knowledge-studio.ts`（Draft/候选快照）、`governance/db/migration-v31-domain-studios.sql`（`knowledge_documents` / `knowledge_document_chunks` / `knowledge_studio_snapshots`）、`migration-v31-detailed2.sql`（`knowledge_sources` / `knowledge_snapshots`）、`migration-v53`（`asset_artifact`）

> **一句话**：`Knowledge Asset` 是身份，`Knowledge Version` 是不可变内容事实，`Knowledge Index Build` 是某引擎对某版本的一次构建事实；三者用 `asset_version_id` 和 digest 连接，任何一方都不能代替另一方。

## 1. 三层对象与关系

```text
asset_definition (asset_type_code='knowledge')
  └── asset_version (type_schema_version='eaagp.knowledge/v2')      ← Knowledge Version（不可变）
        ├── sourceSnapshot        : 来源与代次引用（不内联正文）
        ├── documentManifest      : asset_artifact(kind='COMPILED') 的引用 + digest
        ├── parser / chunking     : 解析与切分配置
        ├── acl                   : ACL Ref / Policy Ref / ACL 版本
        ├── retrieval             : 检索默认参数
        └── contentDigest         : asset_version.content_digest（权威）
              └── knowledge_index_build (asset_version_id)           ← Index Build（派生投影，1:N）
                    ├── providerRef / engine / engineDatasetId
                    ├── engineIndexVersion / engineConfigDigest
                    ├── buildSpecDigest / verificationDigest
                    └── status (PENDING..PUBLISHED/DEPRECATED/FAILED)
```

关系基数与约束：

- 1 个 Asset → N 个 Version；1 个 Version → N 个 Index Build；每个 Build 只属于 1 个 Version。
- 同一 Version 的多个 Build 必须 `buildSpecDigest` 不同（否则重复构建应幂等返回同一 build）。
- Version 一旦 `FROZEN`，其 `schema`/`content_digest`/Document Manifest 引用不可变；要改内容只能新建 Version。

## 2. Knowledge Asset 字段（`asset_definition`）

复用 P0 列，不新增列。语义约定：

| 字段 | 要求 |
|---|---|
| `id` | `^knowledge\.[a-z0-9][a-z0-9._-]{1,120}$`（例：`knowledge.mfg-craft-spec`） |
| `kind` | `'knowledge'`（兼容别名）；新查询用 `asset_type_code` |
| `asset_type_code` | 必须 `'knowledge'` |
| `canonical_kind` | `'knowledge'` |
| `tenant_id` | 必填；跨租户一律 404 |
| `owner` | 必填（负责人/团队），用于权限默认值 |
| `status` | 兼容投影（`draft|active|deprecated`），生命周期权威在 `asset_lifecycle_event` |
| `revision` | 资产级乐观锁，不参与内容 digest |

## 3. Knowledge Version 内容（`asset_version.schema`，`eaagp.knowledge/v2`）

```json
{
  "schemaVersion": "eaagp.knowledge/v2",
  "description": "制造工艺规范与替代料规则（合成数据）",
  "sourceSnapshot": {
    "sourceId": "ks.mfg-engineering",
    "sourceKind": "SHARED_FOLDER",
    "generation": "gen-2026-11-20",
    "uriRef": "file:///knowledge/mfg/craft-2026-11-20",
    "sourceDigest": "sha256:<64hex>",
    "aclRef": "acl.knowledge.mfg-engineering@v3"
  },
  "documentManifest": {
    "artifactId": "art.knowledge.mfg-craft-spec.20261125",
    "artifactDigest": "sha256:<64hex>",
    "mediaType": "application/vnd.eaagp.knowledge-document-manifest+json",
    "documentCount": 42,
    "chunkCount": 1873
  },
  "parser": { "parserId": "parser.pdf-text", "parserVersion": "2.4.1" },
  "chunking": { "strategy": "paragraph", "maxChars": 1200, "overlapChars": 80, "unit": "CHAR" },
  "acl": { "aclRef": "acl.knowledge.mfg-craft@v5", "aclVersion": "v5", "policyRef": "policy.knowledge.mfg-craft@v2" },
  "retrieval": { "mode": "hybrid", "topK": 8, "scoreThreshold": 0.35, "filtersDigest": "sha256:<64hex>" },
  "required": false
}
```

字段规则：

| 字段 | 类型 | 必填 | 规则 |
|---|---|---|---|
| `schemaVersion` | string | ✅ | 固定 `eaagp.knowledge/v2` |
| `description` | string(1..2000) | ✅ | 变更触发新版本 |
| `sourceSnapshot` | object | ✅ | 一个 Version 固定 **一个** 来源快照（多来源必须在导出阶段合并为单快照产物，或拆成多个 Version；本 schema 不提供 `sourceRefs[]`） |
| `sourceSnapshot.sourceDigest` | digest | ✅ | 见 §4.1 |
| `documentManifest.artifactId` | string | ✅ | 必须存在 `asset_artifact(id)`，`asset_version_id` 指向本版本 |
| `documentManifest.artifactDigest` | digest | ✅ | 必须等于 artifact 行 `digest` |
| `parser` / `chunking` | object | ✅ | 变更触发新版本（见 ADR-0015 §4 表） |
| `acl.aclRef/aclVersion` | string | ✅ | 只存引用；**不得**内联用户/角色清单正文 |
| `retrieval` | object | ✅ | 默认参数；变更触发新版本，但可由请求覆盖（覆盖必须审计） |
| `required` | boolean | ✅ | 该知识在 Manifest 中的**默认** `required`；RolePackage 通过 `role_package_assets.resolved_config.required` 覆盖（覆盖值写入 Entry，且 Entry 的 `required` 必须等于 `mandatory`） |

**禁止**：`documents[]`、`chunks[]`、`content`、`vectors`、`embedding`、任何明文正文。出现在 `schema` 中 → `ASSET_TYPE_CONTENT_INVALID`（422）。

## 4. Digest 规则（可复算、与 JSONB 键序无关）

统一使用 `digestContent(x) = 'sha256:' + sha256(canonicalJson(x))`，`canonicalJson` 语义见 `governance/src/compiler.ts`（对象键递归排序、`undefined` 丢弃、数组保序、数字原样）。

### 4.1 `sourceDigest`

```text
sourceDigest = digestContent({
  sourceId, sourceKind, generation, uriRef, aclRef,
  documents: [ {documentId, contentDigest} ... ]   // 按 documentId 字典序升序
})
```

- 只覆盖来源身份与逐文档内容摘要，不覆盖正文；
- `generation` 是来源侧代次（文件系统快照号 / 版本号），必须非空；
- 同一来源重新导出但内容未变 → `sourceDigest` 不变（可复用旧 Version）。

### 4.2 `documentManifestDigest`

Document Manifest 为 **NDJSON**（每行一个 JSON 对象，UTF-8、无 BOM、`\n` 结尾），行按 `(sourceId, documentId)` 升序：

```json
{"documentId":"doc-001","sourceId":"ks.mfg-engineering","sourceGeneration":"gen-2026-11-20","mimeType":"application/pdf","contentDigest":"sha256:...","chunkCount":37,"chunkingDigest":"sha256:...","aclRef":"acl.knowledge.mfg-craft@v5"}
```

- `documentManifestDigest = 'sha256:' + sha256(NDJSON bytes)`；
- 该 digest **等于** `asset_artifact.digest`（artifact `media_type='application/vnd.eaagp.knowledge-document-manifest+json'`），可由节点/QA 独立复算；
- 不包含 chunk 文本；`chunkCount` 与 `chunkingDigest` 用于校验切分结果一致性。

### 4.3 `contentDigest`（= `asset_version.content_digest`）

```text
contentDigest = digestContent({
  schemaVersion: 'eaagp.knowledge/v2',
  description,
  sourceSnapshot: {sourceId, sourceKind, generation, uriRef, sourceDigest, aclRef},
  documentManifest: {artifactDigest, documentCount, chunkCount},
  parser, chunking, acl, retrieval, required
})
```

- `artifactId` **不**入 digest（它是存储定位，不是内容）；`artifactDigest` 入 digest；
- freeze 时必须复算并与写入值逐字比较；不一致 → `KNOWLEDGE_DIGEST_MISMATCH`（409），拒绝冻结；
- 同一 JSONB 经 DB 往返（键序变化）后复算必须一致（P0 `canonicalJson` 已保证，P1-3 必须复用，不得另写序列化）。

### 4.4 `buildSpecDigest` / `engineConfigDigest`

```text
engineConfigDigest = digestContent({ engine, engineVersion, embeddingModelRef, indexParams, similarityMetric, chunkTableSchemaVersion })
buildSpecDigest    = digestContent({ assetVersionId, contentDigest, documentManifestDigest, providerRef, engineConfigDigest })
```

- `buildSpecDigest` 是 Index Build 的幂等键组成部分：同 Version + 同 provider + 同 spec → 幂等返回同一 `indexBuildId`（或 409 `KNOWLEDGE_INDEX_BUILD_DUPLICATE`，实现二选一并冻结）；
- **embedding 模型属于 engineConfig（Build 层），不属于 Version**；换模型只重建索引，不产生新知识版本。

## 5. Knowledge Index Build 模型（新建表 `knowledge_index_build`）

```sql
CREATE TABLE IF NOT EXISTS knowledge_index_build (
  index_build_id        TEXT PRIMARY KEY,
  tenant_id             TEXT NOT NULL,
  asset_id              TEXT NOT NULL REFERENCES asset_definition(id),
  asset_version_id      TEXT NOT NULL REFERENCES asset_version(id),
  content_digest        TEXT NOT NULL,
  document_manifest_digest TEXT NOT NULL,
  build_spec_digest     TEXT NOT NULL,
  provider_ref          TEXT NOT NULL,
  engine                TEXT NOT NULL,
  engine_version        TEXT,
  engine_dataset_id     TEXT,
  engine_index_version  TEXT,
  engine_config_digest  TEXT NOT NULL,
  status                TEXT NOT NULL DEFAULT 'PENDING'
                          CHECK (status IN ('PENDING','BUILDING','BUILT','VERIFYING','VERIFIED','PUBLISHED','DEPRECATED','FAILED','VERIFY_FAILED')),
  status_reason         TEXT,
  document_count        INTEGER NOT NULL DEFAULT 0 CHECK (document_count >= 0),
  chunk_count           INTEGER NOT NULL DEFAULT 0 CHECK (chunk_count >= 0),
  verification_digest   TEXT,
  verification_probe    JSONB NOT NULL DEFAULT '{}',
  build_evidence        JSONB NOT NULL DEFAULT '{}',
  idempotency_key       TEXT NOT NULL,
  requested_by          TEXT,
  requested_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  built_at              TIMESTAMPTZ,
  verified_at           TIMESTAMPTZ,
  published_at          TIMESTAMPTZ,
  deprecated_at         TIMESTAMPTZ,
  deprecated_by         TEXT,
  deprecate_reason      TEXT,
  revision              INTEGER NOT NULL DEFAULT 1,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT kib_engine_config_digest_chk CHECK (engine_config_digest LIKE 'sha256:%'),
  CONSTRAINT kib_content_digest_chk CHECK (content_digest LIKE 'sha256:%'),
  CONSTRAINT kib_manifest_digest_chk CHECK (document_manifest_digest LIKE 'sha256:%'),
  CONSTRAINT kib_published_fields_chk CHECK (status <> 'PUBLISHED' OR (engine_index_version IS NOT NULL AND verified_at IS NOT NULL)),
  CONSTRAINT kib_deprecated_fields_chk CHECK (status <> 'DEPRECATED' OR deprecated_at IS NOT NULL)
);

CREATE UNIQUE INDEX kib_idem_uq ON knowledge_index_build (tenant_id, idempotency_key);
CREATE UNIQUE INDEX kib_spec_uq ON knowledge_index_build (asset_version_id, provider_ref, build_spec_digest)
  WHERE status NOT IN ('FAILED','VERIFY_FAILED');
CREATE INDEX kib_version_idx ON knowledge_index_build (asset_version_id, status);
CREATE INDEX kib_tenant_status_idx ON knowledge_index_build (tenant_id, status, created_at DESC);
```

字段语义要点：

| 字段 | 权威 | 说明 |
|---|---|---|
| `asset_version_id` | ASSET | 必填；版本 `lifecycle_state` 必须 ∈ `{FROZEN, EVALUATED, APPROVED, PUBLISHED}` 才能建 |
| `content_digest` | ASSET | 构建时快照，必须等于 `asset_version.content_digest`；不一致 `KNOWLEDGE_INDEX_BUILD_SPEC_MISMATCH` |
| `document_manifest_digest` | ASSET | 必须等于 Version 的 `documentManifest.artifactDigest` |
| `provider_ref` | KCX/Adapter | `ragflow-provider@1.0.0` 之类；与 `asset_type_adapter` 注册一致 |
| `engine_*` | 外部引擎 | 引擎返回的 dataset 与索引代次；**不是** EAAGP 版本权威 |
| `verification_probe` | KCX | 验证探针输入/期望（固定 query、期望命中的 documentId 集合、期望 chunkCount 区间），不得含敏感正文 |
| `verification_digest` | KCX | `digestContent(verificationProbe + 实际结果摘要)`，供 QA 复核 |

## 6. Index Build 生命周期（build / verify / publish / deprecate）

### 6.1 合法迁移

| from | 允许的 to | 触发 | 幂等键 |
|---|---|---|---|
| `PENDING` | `BUILDING` | Adapter 接受构建 | `kib:build:<id>` |
| `BUILDING` | `BUILT`, `FAILED` | 引擎返回 dataset/indexVersion 或失败 | `kib:built:<id>:<engineIndexVersion>` |
| `BUILT` | `VERIFYING` | 开始验证探针 | `kib:verify:<id>` |
| `VERIFYING` | `VERIFIED`, `VERIFY_FAILED` | 探针通过/不通过 | `kib:verified:<id>:<verificationDigest>` |
| `VERIFIED` | `PUBLISHED` | 显式发布（写 `published_at`） | `kib:publish:<id>:<verificationDigest>` |
| `PUBLISHED` | `DEPRECATED` | 显式废弃（引擎损坏/合规） | `kib:deprecate:<id>:<reason>` |
| `FAILED` / `VERIFY_FAILED` / `DEPRECATED` | — | 终态；重试必须新建 `indexBuildId` | — |

- 非法迁移 → `409 KNOWLEDGE_INDEX_BUILD_TRANSITION_INVALID`；
- 状态更新必须 `revision` 乐观锁（`WHERE revision=$n`），冲突 → `409 KNOWLEDGE_INDEX_BUILD_CONFLICT`；
- 事件表 `knowledge_index_build_event`（append-only：`event_id/idempotency_key/index_build_id/from_status/to_status/actor/reason/occurred_at`），投影与事件同事务写。

### 6.2 构建（build）

1. 校验版本存在、租户一致、生命周期允许、`content_digest` 复算一致、Document Manifest artifact 可读且 digest 一致；
2. 计算 `engineConfigDigest`、`buildSpecDigest`；同 spec 且已存在非失败 build → 幂等返回；
3. 写 `PENDING`；Adapter 调 `POST {engine}/datasets` + `documents`（或等价），拿 `engineDatasetId/engineIndexVersion`；
4. 成功 → `BUILT`；失败 → `FAILED` + `status_reason`（引擎错误摘要，截断 ≤500 字，不含 secret/正文）；
5. **任何情况下不得**改写 Version 内容或 `asset_version.content_digest`。

### 6.3 验证（verify）

验证探针必须可复现且不依赖人工判断：

```json
{
  "schemaVersion": "eaagp.knowledge-verify/v1",
  "query": "不锈钢 304 替代料 限制",
  "topK": 5,
  "expectDocumentIds": ["doc-001", "doc-014"],
  "expectMinChunks": 2,
  "engineIndexVersionExpect": "same-as-build"
}
```

通过判据（全部满足）：返回 chunk ≥ `expectMinChunks`；命中集合包含 `expectDocumentIds`；每条返回带 `contentDigest` 且与文档 manifest 的 `chunkingDigest` 可对上；`engine_index_version` 与构建返回值一致。任一条不满足 → `VERIFY_FAILED` + `verification_probe.failures[]`。

### 6.4 发布（publish）

- `VERIFIED → PUBLISHED` 需同时满足：版本 `lifecycle_state ∈ {EVALUATED, APPROVED, PUBLISHED}`；`verified_at` 非空；`engine_index_version` 非空；
- 发布不改变 Version 生命周期；`asset_type.lifecycle_policy.requiresApproval` 对知识版本仍走 ASSET 既有 APPROVED 门（若开启）；
- 发布后 Manifest 才能引用（`SESSION_ENTRY_INDEX_BUILD_NOT_PUBLISHED`）。

### 6.5 废弃（deprecate）

- 只允许从 `PUBLISHED`；必须写原因与操作人；
- 废弃后：**新** Session 不得签发引用该 build 的 Entry（`KNOWLEDGE_INDEX_BUILD_DEPRECATED`）；
- 已签发 Session 的 Resolve 一律拒绝（fail-closed，不返回陈旧内容）；
- 不删除行、不删除引擎 dataset（保留取证），引擎侧清理是独立运维动作并记审计。

## 7. 与 AssetVersion / Manifest 的绑定规则

| 场景 | 规则 | 失败码 |
|---|---|---|
| 版本未 FROZEN 就建索引 | 拒绝 | `KNOWLEDGE_VERSION_NOT_FROZEN` |
| 版本 PUBLISHED 但无 PUBLISHED build | 不产出 KNOWLEDGE Entry | `KNOWLEDGE_MANIFEST_BINDING_REQUIRED` |
| Entry 的 `assetVersionId` 与 build 的 `asset_version_id` 不一致 | 拒绝签发 | `MF_INDEX_BUILD_MISMATCH` |
| Entry 的 `indexBuildId` 指向 `DEPRECATED`/`FAILED` | 拒绝签发/解析 | `KNOWLEDGE_INDEX_BUILD_DEPRECATED` / `KNOWLEDGE_INDEX_BUILD_NOT_FOUND` |
| 同一版本两个 PUBLISHED build 同时存在 | 允许；`role_package_assets.resolved_config.indexBuildId` 必须显式选一个，否则编译失败 | `KNOWLEDGE_INDEX_BUILD_AMBIGUOUS` |
| 版本 DEPRECATED | 新 Session 拒绝；历史 Manifest 仅可验签 | `KNOWLEDGE_VERSION_DEPRECATED` |

## 8. API（P1-3 实现，路径统一 `/api/v1`）

| 方法/路径 | 权限 | 说明 |
|---|---|---|
| `POST /api/v1/knowledge/assets/:assetId/versions` | `EDIT`/`MAINTAIN` | 创建 `eaagp.knowledge/v2` 版本 + 上传 Document Manifest artifact |
| `POST /api/v1/knowledge/versions/:versionId/index-builds` | `MAINTAIN` + human | 创建构建（`Idempotency-Key` 必填） |
| `GET /api/v1/knowledge/versions/:versionId/index-builds` | `VIEW` | 列出构建与状态 |
| `POST /api/v1/knowledge/index-builds/:indexBuildId/verify` | `MAINTAIN` | 执行验证探针 |
| `POST /api/v1/knowledge/index-builds/:indexBuildId/publish` | `MAINTAIN` + human | 发布 |
| `POST /api/v1/knowledge/index-builds/:indexBuildId/deprecate` | `MAINTAIN` + human | 废弃（需 `reason`） |
| `POST /api/v1/knowledge/index-builds/:indexBuildId/retrieve` | 运行侧（P1-5 统一走 Runtime Resolve） | 仅 Adapter/内部使用；不对外暴露绕过 PDP 的路径 |
| `GET /api/v1/knowledge/index-builds/:indexBuildId` | `VIEW` | 详情（含 evidence 摘要，不含正文） |

约束：

- 所有写 API 必须带 `Idempotency-Key`；重复键同事实幂等、异事实 409；
- 写成功必须写 `asset_audit_event`（action：`ast.knowledge.index.build|verify|publish|deprecate`，P1 追加登记）与 `knowledge_index_build_event`；
- 读 API 对跨租户返回 404（不泄露存在性）。
- **写入顺序（因 `asset_artifact.asset_version_id` 外键）**：客户端先算 Document Manifest 字节与 `artifactDigest` → 创建 `asset_version`（schema 内引用 `artifactId/artifactDigest`）→ 写 `asset_artifact(kind='COMPILED')` → 复算 `contentDigest` 并 freeze。任一步失败必须整体回滚（同一事务或补偿删除），不得留下「版本存在但 artifact 缺失」的行；`knowledge.versions` 路由是既有 `POST /api/v1/assets/:id/versions` 的领域包装，不是第二套版本 API。

## 9. 错误码（域内新增，不进入 `TARGET_ERROR_CODES`）

| 码 | HTTP | 触发 |
|---|---|---|
| `KNOWLEDGE_ASSET_NOT_FOUND` | 404 | 资产不存在/跨租户 |
| `KNOWLEDGE_VERSION_NOT_FOUND` | 404 | 版本不存在 |
| `KNOWLEDGE_VERSION_NOT_FROZEN` | 409 | 版本未冻结即建索引 |
| `KNOWLEDGE_VERSION_NOT_PUBLISHED` | 409 | 版本未发布即进 Manifest |
| `KNOWLEDGE_VERSION_DEPRECATED` | 409 | 已废弃版本被新引用 |
| `KNOWLEDGE_VERSION_IMMUTABLE` | 409 | 试图改已冻结版本内容 |
| `KNOWLEDGE_DIGEST_MISMATCH` | 409 | `content_digest` 复算不一致 |
| `KNOWLEDGE_DOCUMENT_MANIFEST_MISSING` | 422 | 缺 artifact 或 digest 不匹配 |
| `KNOWLEDGE_INDEX_BUILD_NOT_FOUND` | 404 | build 不存在 |
| `KNOWLEDGE_INDEX_BUILD_DUPLICATE` | 409 | 同 spec 已有非失败 build（若实现选 409 语义） |
| `KNOWLEDGE_INDEX_BUILD_SPEC_MISMATCH` | 409 | 版本/文档 digest 与 build 记录不一致 |
| `KNOWLEDGE_INDEX_BUILD_TRANSITION_INVALID` | 409 | 非法状态迁移 |
| `KNOWLEDGE_INDEX_BUILD_CONFLICT` | 409 | `revision` 乐观锁冲突 |
| `KNOWLEDGE_INDEX_BUILD_NOT_VERIFIED` | 409 | 未验证即发布 |
| `KNOWLEDGE_INDEX_BUILD_DEPRECATED` | 409 | 引用已废弃 build |
| `KNOWLEDGE_INDEX_BUILD_TENANT_MISMATCH` | 403 | 跨租户 |
| `KNOWLEDGE_PROVIDER_UNAVAILABLE` | 503 | 引擎不可用（`required=true` 时 fail-closed） |
| `KNOWLEDGE_PROVIDER_DENIED` | 403 | Provider 侧 ACL 拒绝 |
| `KNOWLEDGE_RETRIEVAL_EMPTY` | 200（`dataComplete:false`） | 无命中，非错误；审计记录 |

## 10. 验收用例（P1-3 / P1-5 / P1-9 共用）

- **KC-01**：创建 `eaagp.knowledge/v2` 版本 → `content_digest` 可离线复算一致；改动 `description` 后新版本 digest 不同、旧版本不变。
- **KC-02**：Document Manifest artifact 字节 digest 与 `documentManifest.artifactDigest` 一致；篡改一行 → `KNOWLEDGE_DOCUMENT_MANIFEST_MISSING`/`KNOWLEDGE_DIGEST_MISMATCH`。
- **KC-03**：同版本建两个 Index Build（不同 embedding）→ 两个 `buildSpecDigest`、`engineConfigDigest` 不同，Version digest 不变。
- **KC-04**：同 spec 重复创建 → 幂等（同一 `indexBuildId`）或 409，二者择一并写入测试。
- **KC-05**：`PENDING→BUILT→VERIFIED→PUBLISHED` 全链；跳步（`PENDING→PUBLISHED`）→ `KNOWLEDGE_INDEX_BUILD_TRANSITION_INVALID`。
- **KC-06**：验证探针不命中 → `VERIFY_FAILED`，`verification_probe.failures[]` 非空，不可发布。
- **KC-07**：`DEPRECATED` build 被新 Session 引用 → `KNOWLEDGE_INDEX_BUILD_DEPRECATED`；已签发 Session 再 Resolve → 同样拒绝且有审计。
- **KC-08**：版本 `PUBLISHED` + build `PUBLISHED` → `collectManifestEntries` 产出 `KNOWLEDGE` Entry（`delivery=REFERENCE`，含 `indexBuildId/providerRef/accessScope`）。
- **KC-09**：版本 DEPRECATED 后新 Session 拒绝，历史 Manifest 仍可 `verifySessionManifest` 验签通过。
- **KC-10**：跨租户创建 build / 读取 build → 403/404 且写拒绝审计。

## 11. adopt 模式（P1-15 / D13-1 + D14 errata）

> 决议依据：[`phase2-p1-knowledge-contract-errata-d14-adopt.md`](./phase2-p1-knowledge-contract-errata-d14-adopt.md)。
> 本模式用于**场景 A**：先采纳现有 RAGFlow 数据集；内容上传链延后到 P1-15b。

### 11.1 请求扩展（build 路径不变）

| 字段 | 必填 | 说明 |
|---|---|---|
| `indexBuildMode` | 否（默认 `build`） | `build` / `adopt` |
| `engineDatasetId` | adopt 必填 | 既有 RAGFlow dataset id（`^[A-Za-z0-9_-]{1,128}$`） |
| `verificationProbe` | adopt 必填 | 场景问题（如「质量异常处理流程」）；禁止 `expectDocumentIds`；`expectMinChunks ≥ 1` |
| `engineConfig` | 否 | 缺省由 dataset 元数据派生 |

### 11.2 行为

1. Adapter 只读 `getDataset` 校验存在/名称/文档数：不存在 404 `RAGFLOW_DATASET_NOT_FOUND`；空 dataset 409 `RAGFLOW_DATASET_EMPTY`；**不调用** upload/parse；
2. 一次请求完成 `PENDING→BUILDING→BUILT→VERIFYING→VERIFIED→PUBLISHED`（或 `VERIFY_FAILED`）；
3. `engineIndexVersion = ds-<12hex>`（由 dataset 文档集确定性派生，非引擎原生版本）；
4. `verificationSample[]` 记录 chunk 级 `contentDigest=sha256(text)` 与 `documentId/documentName/sourceId/score`，**不落正文**；
5. 同 Version+dataset 幂等；同 Version 换 dataset → 409（一 Version 一 dataset）；跨 Version 复用同一 dataset 允许并记录；
6. Runtime Resolve 对 adopt build 走 chunk 级 `sha256(text)` + 来源/版本校验分支（build 模式仍按 §6.3 与 manifest 比对）。

### 11.3 记录落位（无迁移）

`indexBuildMode` 存 `build_evidence.indexBuildMode`；dataset 用既有 `engine_dataset_id`；其余复用 §5 表结构。

## 12. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-25 | P1-1 初版：三层模型、`eaagp.knowledge/v2` 字段、四类 digest 规则、Index Build 表与状态机、Manifest 绑定、API/错误码/验收。 |
| 2026-11-26 | P1-15：新增 §11 adopt 模式（既有 RAGFlow 数据集、一次请求到 PUBLISHED、chunk 级 `sha256(text)` 判据）；勘误见 [`phase2-p1-knowledge-contract-errata-d14-adopt.md`](./phase2-p1-knowledge-contract-errata-d14-adopt.md)。 |
