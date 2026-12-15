# P1-10 实施注记：Manifest 生产接线（asset-production / v1）+ 409 回归 + validate 对齐

- 卡片：**P1-10**（QA 横向验收 CONDITIONAL 的放行条件：BLOCKER-1/2、MEDIUM-4）
- 日期：2026-11-26
- 分支：`feat/eaagp001-ontology-skill`
- 角色：Full-stack Developer
- 依据：
  - [QA 记录](./../PHASE2-P1-资产契约兼容性-QA-记录-2026-11-25.md)（§4 BLOCKER-1/2、MEDIUM-4）
  - [Manifest KNOWLEDGE/CONTEXT 契约](./phase2-p1-manifest-knowledge-context.md) §2/§3/§5/§7/§8
  - [统一资产契约](./phase2-p1-asset-unified-contract.md) §2.1/§2.3/§7/§8
  - [P1-11 契约勘误](./phase2-p1-contract-errata-2026-11-25.md) D2（freeze 一律 409）、D4（validate/schema 目标口径）
- 状态：**实现完成，等待 QA 在干净 tree 复验**。

> 一句话：`RolePackage(usage_type=knowledge/contexts)` 现在经标准路径产出 `KNOWLEDGE`/`CONTEXT` Entry（不再产出 `KB`/`MEMORY`），BuildArtifact 固定精确版本 + digest，`validate` 进入 `skeleton:false` 专用校验，重复 freeze 在干净 tree 上稳定 409。

---

## 1. 接线点（生产代码）

| # | 文件:行 | 变更 | 契约依据 |
|---|---|---|---|
| 1 | [`asset-production.ts:517`](../../governance/src/asset-production.ts#L517) | `collectManifestEntries(db, rolePackage, artifact, tenantId)`：`usage_type` 映射改用 DELIV 的权威 `entryTypeForUsageType()`；`knowledge`/`contexts` 不再落到 `KB`/`MEMORY` 分支 | §3 生产者映射 |
| 2 | [`asset-production.ts:559`](../../governance/src/asset-production.ts#L559) | 循环后一次性 `entries.push(...await collectKnowledgeContextManifestEntries(db, rolePackage, tenantId))`；`ONTOLOGY` 行保持 P0 的 fail-closed（ontologies 只走 `role_package.assets.ontologies` 闭包） | §3 KNOWLEDGE/CONTEXT 分支、P0-4b |
| 3 | [`asset-production.ts:599`](../../governance/src/asset-production.ts#L599) | `issueReleaseManifest` 把 release 租户传入采集（不再用 `default` 猜测） | §3 第 5 条 accessScope 租户 |
| 4 | [`v1.ts:348`](../../governance/src/v1.ts#L348) | 新增 `buildKnowledgeContextDependencyManifest()`：只读 `role_package_assets`，产出 `knowledge`/`contexts` 桶 | §7-5 BuildArtifact 固定 |
| 5 | [`v1.ts:390`](../../governance/src/v1.ts#L390) | `POST /api/v1/build-artifacts` 合并桶；空桶不加键，基线 `{ patch }` 字节不变 | §7-5、P0-4b 兼容 |
| 6 | [`asset-type-registry.ts:689`](../../governance/src/asset-type-registry.ts#L689) | knowledge 专用校验分支（`eaagp.knowledge-validation/v2`） | D4 AC-VAL-01/02 |
| 7 | [`asset-type-registry.ts:730`](../../governance/src/asset-type-registry.ts#L730) | context 专用校验分支（`eaagp.context-validation/v1`） | D4 AC-VAL-03/04 |
| 8 | [`asset-type-registry.ts:809`](../../governance/src/asset-type-registry.ts#L809) | 未显式 `schemaVersion` 时，若 content 自带 P1 版本（knowledge v2 / context v1）则按它解析；P0 v1 仍走骨架 | D4 + 历史只读 |
| 9 | [`governance/db/migration-v63-p1-knowledge-context-schema-tighten.sql`](../../governance/db/migration-v63-p1-knowledge-context-schema-tighten.sql) | 收紧 v58 的 `eaagp.knowledge/v2` / `eaagp.context/v1` 两行 schema | D4 AC-VAL-05 |

**复用而非重写**：`collectKnowledgeContextManifestEntries()`（DELIV，P1-5 冻结的 DB 采集规则）与 `normalizeKnowledgeContent()` / `normalizeProviderDeclaration()`（知识/上下文领域校验器）被直接复用；生产端、签发端、校验端不存在第二套规则。

### 1.1 新产物 Entry 字段（实测）

```json
{"type":"KNOWLEDGE","ref":"knowledge.p110-craft-spec","assetId":"knowledge.p110-craft-spec","version":"1.0.0","assetVersionId":"knowledge.p110-craft-spec@1.0.0","indexBuildId":"kib.…","providerRef":"ragflow-provider@1.0.0","delivery":"REFERENCE","digest":"sha256:51e4…","accessScope":"tenant:tenant-a","required":true,"mandatory":true,"metadata":{"schemaVersion":"eaagp.knowledge/v2","indexBuildDigest":"sha256:cc2a…","retrievalMode":"hybrid","aclRef":"acl.knowledge.mfg-craft@v5"}}
{"type":"CONTEXT","ref":"context.p110-order","assetId":"context.p110-order","version":"1.2.0","assetVersionId":"context.p110-order@1.2.0","indexBuildId":null,"providerRef":"p110-order-context@1.2.0","delivery":"REFERENCE","digest":"sha256:459f…","accessScope":"tenant:tenant-a","required":true,"mandatory":true,"metadata":{"schemaVersion":"eaagp.context/v1","supportedSections":["work","realtime"],"freshnessSeconds":30,"sourceKind":"request-facts"}}
```

`KB`/`MEMORY` 在新 `ReleaseManifest` 中为 **0 条**；历史 Manifest 的读取/验签路径未改动。

## 2. BuildArtifact `dependency_manifest` 桶

`POST /api/v1/build-artifacts` 在 `role_package_assets` 存在 `knowledge`/`contexts` 时追加：

```json
{
  "patch": [ … 原样 … ],
  "knowledge": [
    { "assetId": "knowledge.p110-craft-spec", "assetVersionId": "knowledge.p110-craft-spec@1.0.0", "version": "1.0.0", "digest": "sha256:51e4…" }
  ],
  "contexts": [
    { "assetId": "context.p110-order", "assetVersionId": "context.p110-order@1.2.0", "version": "1.2.0", "digest": "sha256:459f…" }
  ]
}
```

- 精确版本 + `asset_version.content_digest`；不引入正文/chunk/endpoint/secret。
- 无 knowledge/contexts 时不添加键：既有 `tools/skills/ontologies` 桶与基线 `{ patch }` 逐字节不变（`phase2-ontology-wiring`、`p07-*` 回归锁定）。
- `compilerVersion`/`contentDigest` 计算未改（桶不进 patch，与 P0-4b ontology 桶同口径）。
- 桶只承载"构建时固定"，运行期仍以 ReleaseManifest/SessionManifest 的 Entry 为授权与解析依据。

## 3. 重复 freeze → 409（BLOCKER-2）

- 生产实现：[`asset-production.ts:81-95`](../../governance/src/asset-production.ts#L81) 预检已存在版本 → `409 ASSET_VERSION_ALREADY_EXISTS`；`INSERT` 捕获 `23505` 竞态并映射同一错误（O-03 提交 `f2fd939`）。
- 路由：[`v1.ts:184-186`](../../governance/src/v1.ts#L184) `error.status ?? 500` 原样投影 409，不冒 500。
- 干净树测试：
  - `governance/test/asset-version-freeze-conflict.test.mjs`（3/3，纯内存桩，随本卡提交）；
  - `governance/test/p1-10-manifest-wiring.test.mjs` 的 `409：重复 freeze 经 POST /api/v1/assets/:id/versions…`（真实 Embedded Postgres + Fastify：同内容 409、异内容 409、旧行 `content_digest`/`schema` 不变）。
- 契约口径：[D2](./phase2-p1-contract-errata-2026-11-25.md#2-d2--freeze-幂等决议重复-freeze-一律-409) 已冻结"重复 freeze 一律 409，同内容也拒绝"；错误码表已含 `ASSET_VERSION_ALREADY_EXISTS`（统一契约 §8）。不进入 `TARGET_ERROR_CODES`。

## 4. validate 对齐（MEDIUM-4 / D4）

### 4.1 行为

| 端点 | schemaVersion | validatorId | skeleton | 成功响应关键字段 |
|---|---|---|---|---|
| `POST /api/v1/asset-types/knowledge/validate` | `eaagp.knowledge/v2`（显式或 content.schemaVersion） | `eaagp.knowledge-validation/v2` | `false` | `contentDigest` = 冻结将写入的契约 §4.3 digest、`documentManifest` 摘要字段 |
| `POST /api/v1/asset-types/context/validate` | `eaagp.context/v1` | `eaagp.context-validation/v1` | `false` | `contentDigest` = `digestContent(content)`（context freeze 同口径）、`providerRef`/`sourceKind`/`sections` |

失败统一：`422 ASSET_TYPE_CONTENT_INVALID`，`details` 含 `valid:false`、`skeleton:false`、`domainCode`、`diagnostics[]`、`domainDetails`。域内码示例：

- knowledge：`KNOWLEDGE_CONTENT_INVALID`（未知顶层键、禁止内联正文/chunk/向量、缺 `documentManifest.artifactDigest` 等）、`ASSET_TYPE_CONTENT_TOO_LARGE`；
- context：`CONTEXT_PROVIDER_DECLARATION_INVALID`（schemaVersion/delivery/accessScope/未知键/sections）、`CONTEXT_PROVIDER_REF_MISMATCH`（`provider.providerRef ≠ providerRef`）、`CONTEXT_PROVIDER_KIND_INVALID`、`CONTEXT_FRESHNESS_INVALID`、`SECRET_CONTENT_DETECTED`（明文 secret 键）。

> `contentDigest` 口径：knowledge 返回**归一化内容**的契约 §4.3 digest；若客户端省略 `sourceSnapshot.sourceDigest` 或 `documentManifest.documentCount/chunkCount`，freeze 会用 `documentManifestLines` 复算后重新计算 digest，因此最终以 freeze 写入值为准。AC-VAL-01 用"完整声明"内容验证 `validate.contentDigest == asset_version.content_digest`。context 返回 `digestContent(content)`，与 `contextProviderContentDigest`（freeze 同函数）一致。

### 4.2 迁移 v63（同版本一次性收紧）

- 只 `UPDATE` 两行：`('knowledge','eaagp.knowledge/v2')`、`('context','eaagp.context/v1')`；
- `additionalProperties:false`、必填完整、`x-p02-skeleton:false`、`x-p1-validator` 与 `validator_id` 一致；
- P0 骨架 `eaagp.knowledge/v1` 保持 `additionalProperties:true` / `x-p02-skeleton:true` 只读；
- 幂等（重复执行结果逐字节一致），已登记 `governance/db/migrations.mjs`；
- 回滚：迁移文件末尾注释给出 v58 原 JSON 的回滚 `UPDATE`；不删除任何行；需先停用 P1 validate/build 消费方。

### 4.3 兼容说明（重要）

`asset_type.schema_version` 指针仍为 `eaagp.knowledge/v1`（v58 有意保持 P0 指针）。因此：

- 调用方**建议显式**传 `schemaVersion:'eaagp.knowledge/v2'`（或让 content 自带该版本，服务端会据此解析）；
- 不传且 content 无版本 → 仍按 P0 v1 骨架校验（`skeleton:true`）。这是历史只读兼容，不是 P1 路径；P1-9 使用说明见 §6。

## 5. 域内错误码（增量，不进入 `TARGET_ERROR_CODES`）

| 码 | HTTP | 触发 |
|---|---|---|
| `ASSET_VERSION_ALREADY_EXISTS` | 409 | 重复 freeze（同内容/异内容均拒绝） |
| `KNOWLEDGE_CONTENT_INVALID` | 422（`details.domainCode`） | knowledge v2 结构/内容非法 |
| `ASSET_TYPE_CONTENT_TOO_LARGE` | 422 | knowledge 内容/manifest 超限 |
| `CONTEXT_PROVIDER_DECLARATION_INVALID` | 422（`details.domainCode`） | context v1 结构/声明非法 |
| `CONTEXT_PROVIDER_REF_MISMATCH` | 422（`details.domainCode`） | `provider.providerRef ≠ providerRef` |
| `CONTEXT_PROVIDER_KIND_INVALID` / `CONTEXT_FRESHNESS_INVALID` | 422 | sourceKind/freshnessSeconds 非法 |
| `SECRET_CONTENT_DETECTED` | 422 | provider config 明文 secret 键 |

复用既有：`MF_LEGACY_ENTRY_TYPE_FORBIDDEN`、`MF_ENTRY_TYPE_UNSUPPORTED`、`KNOWLEDGE_INDEX_BUILD_*`、`SM_REQUIRED_ENTRY_UNAVAILABLE`、`SM_KNOWLEDGE_NOT_GRANTED`、`RT_*`。

## 6. P1-9 场景 A/B 使用说明（标准路径）

### 6.1 场景 A（知识证据）标准链路

```text
1. POST /api/v1/assets                         {id:"knowledge.…", kind:"knowledge", tenantId}
2. POST /api/v1/assets/knowledge.…/versions    {version, schema:<eaagp.knowledge/v2>, documentManifestLines}
3. POST /api/v1/assets/knowledge.…/versions/<id>/publish（先插同 digest passed 评估，P0 语义）
4. POST /api/v1/knowledge/versions/<id>/index-builds  {engineConfig}   （RAGFlow，真实环境 NOT RUN）
5. POST /api/v1/knowledge/index-builds/<buildId>/verify
6. POST /api/v1/knowledge/index-builds/<buildId>/publish
7. POST /api/v1/roles/<roleId>/packages       {assets:{knowledge:[{versionId}], …}}
   - 如需显式选择 build：role_package_assets.resolved_config.indexBuildId（P1 冻结位置）
8. POST /api/v1/build-artifacts               {rolePackageId}   → dependency_manifest.knowledge
9. POST /api/v1/releases/<releaseId>/release-manifests（P0-2 审批链把 release 推到 ACTIVE）
   → ReleaseManifest.entries 含 KNOWLEDGE（indexBuildId/providerRef/digest/accessScope/required）
10. 会话签发：节点 capabilities 必须含 knowledge.reference.v1；Grant.allowedCapabilities.knowledge
    必须声明该 KNOWLEDGE（否则 required:true → 409 SM_KNOWLEDGE_NOT_GRANTED；
    required:false → Entry 被裁 + limitation SM_KNOWLEDGE_NOT_GRANTED）。
11. POST /api/v1/runtime/resolve（RIT，kind=KNOWLEDGE_SEARCH，assetVersionId/indexBuildId 与 Entry 逐字一致）
    → 200 items[] 含 sourceRef/sourceVersion/contentDigest/assetVersionId/indexBuildId + decisionId/auditId。
```

> **Errata（2026-11-30，ADR-0020）**：第 8 步起，新构建的 `content_digest` 在 knowledge 非空时进入
> `eaagp.build-content-digest/v2`，覆盖 `dependency_manifest.knowledge` 的精确
> `assetId/assetVersionId/version/digest`；`dependency_manifest.contentDigestSchema` 记录口径。
> 无 knowledge 的构建仍为 v1 且摘要不变；历史工件不重算、不重写。

### 6.2 场景 B（上下文）标准链路

```text
1. POST /api/v1/context-providers              {id, sourceKind, …, assetId, assetVersion, providerRef, tenantId, publish:true}
   → context 资产版本 PUBLISHED + provider 绑定（provider_ref 与 asset_version_id）。
2. POST /api/v1/roles/<roleId>/packages        {assets:{contexts:[{versionId}], …}}
3. POST /api/v1/build-artifacts                → dependency_manifest.contexts（精确版本 + digest）
4. ReleaseManifest → CONTEXT Entry（indexBuildId:null、providerRef、digest、accessScope、required 默认 true）
5. 节点 capabilities 必须含 context.provider.v1；Grant 无需 context 维度（P1 口径）。
6. POST /api/v1/runtime/resolve（RIT，kind=CONTEXT_RESOLVE，indexBuildId 必须 null/省略）
   → 200 items[]（request-facts Provider）+ decisionId/auditId。
```

> 标准路径已由 `test/p1-10-manifest-wiring.test.mjs` 全链覆盖（真实 Fastify + Embedded Postgres + 进程内 mock Provider）；真实 RAGFlow/QMS/ERP/ContextForge 仍 **NOT RUN**（O-01/O-02）。

## 7. 测试与回归（本卡实跑）

| 命令 | 结果 |
|---|---|
| `node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | exit 0（0 error） |
| `node --import tsx --test --test-concurrency=1 test/p1-10-*.test.mjs` | **13/13 pass**（23.7s） |
| `node --import tsx --test --test-concurrency=1 test/p07-*.test.mjs` | **136/136 pass** |
| `asset-version-freeze-conflict` | 3/3 |
| `p1-manifest-knowledge-context` / `p1-runtime-resolve` | 18/18 / 17/17 |
| `p1-tool-asset-v2` / `asset-type-validate-ontology` / `asset-v2-type-registry` | 11/11 / 8/8 / 6/6 |
| `p1-knowledge-asset` / `p1-knowledge-index-build` / `p1-context-provider` | 10/10 / 16/16 / 12/12 |
| `phase2-ontology-wiring` | 4/4 |

证据输出（节选）：

```text
[evidence] dependency_manifest = {"knowledge":[…],"contexts":[…]}
[evidence] ReleaseManifest KNOWLEDGE = {"type":"KNOWLEDGE",…,"digest":"sha256:51e4…"}
[evidence] ReleaseManifest CONTEXT  = {"type":"CONTEXT",…,"indexBuildId":null}
[evidence] runtime KNOWLEDGE item = {"chunkId":"doc-001#c0","sourceRef":"ks.mfg-engineering","contentDigest":"sha256:4051…"}
[evidence] runtime CONTEXT item = {"chunkId":"fact:doc.workorder.WO-1100","providerRef":"p110-order-context@1.2.0"}
```

## 8. 偏差与边界（如实登记）

1. **knowledge schemaVersion 指针未改**：保持 P0 `eaagp.knowledge/v1`（v58 决策）。validate 需显式 v2 或 content 自带 v2；否则走骨架（见 §4.3）。
2. **BuildArtifact 桶不含 `providerRef/indexBuildId`**：只固定"精确版本 + digest"；`indexBuildId`/`providerRef` 由 ReleaseManifest 生产者在签发时按 PUBLISHED build/provider 绑定决定（两者都参与签名）。避免构建时与签发时因 build 变化产生不可解释的漂移。
3. **ONTOLOGY usage_type 行仍 fail-closed**：P0-4b 起 ontologies 不写 `role_package_assets` 行；若历史/外部写入，本函数返回 422 `MF_ENTRY_TYPE_UNSUPPORTED`（与 P1-10 前一致），未扩大范围。
4. **Context 版本 `eval_status` 投影**：P1-4 发布只写 `asset_evaluation_runs`，不回写 `asset_version.eval_status`；测试夹具按既有语义补投影以通过 RolePackage 组包校验（生产代码未改，属 P1-4 既有行为，建议后续单独收敛）。**2026-12-15 item 132 已收敛**：Context 发布路径在同一事务把评估结果投影回 `eval_status`，测试夹具不再补投影。
5. **并发 23505**：由 `asset-version-freeze-conflict.test.mjs` 的内存桩覆盖；真实 DB 并发窗口未做多进程压测（NOT RUN）。

## 9. NOT RUN

- 真实 RAGFlow dataset/document/retrieval（O-02）；真实 QMS `qms.search_quality_records`（O-01）；真实 ContextForge 远端；真实 ERP 写。
- 生产部署 / 生产 DB 迁移 v63；`npm test` 全量；浏览器 / console 联调；P1-9 真机端到端；性能/并发/容量。
- 本卡未改 `index.ts`、`TARGET_ERROR_CODES`，未 push。

## 10. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-26 | 初版：生产接线、BuildArtifact 桶、409 干净树、validate/v63、全链测试、P1-9 A/B 使用说明、偏差与 NOT RUN。 |
