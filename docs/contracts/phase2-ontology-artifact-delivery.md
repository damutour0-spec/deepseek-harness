# P0-4 Ontology 冻结到交付契约（`eaagp.ontology/v1` / Manifest `ONTOLOGY`）

- 状态：**P0-4 实施契约（additive；不改变 P0-2/P0-3 已冻结语义，不进入 `TARGET_ERROR_CODES`）**
- 日期：2026-11-24
- 负责卡：`EAAGP-PHASE2-P0` / P0-4（Ontology 冻结到交付）
- 输入（FROZEN）：
  - [P0-4 Ontology 交付设计输入](../planning/P0-4-Ontology-交付设计输入.md)（ONTOLOGY Entry / RolePackage / BuildArtifact / 注入≠授权 / MCP 边界）
  - [P0-3 Ontology Compiler/Validator 契约](./phase2-ontology-contract.md)（compiled JSON / 双 digest / toolRefs 闭包 / §11.4 freeze 接口）
  - [P0-2 资产生命周期与审计事件](./asset-lifecycle-events.md)（事件/审计；本卡不新增事件名）
  - [P0-1 对象边界与契约冻结](../planning/P0-1-对象边界与契约冻结.md) §9.3
  - [session-artifact-content.md](./session-artifact-content.md)（ARTIFACT 内容下载；P0-4 扩展为按 `entry.type` 分派）
- 实现：`governance/src/ontology-delivery.ts`、`governance/src/delivery/session-manifest.ts`、
  `governance/src/delivery/session-artifact-content.ts`、`governance/src/delivery/ontology-load-report.ts`、
  `governance/src/delivery/session-store.ts`
- 迁移：`governance/db/migration-v54-phase2-ontology-delivery.sql`（expand-only、可重入；见 §9）

---

## 1. 范围与非目标

**覆盖**：

1. Ontology freeze adapter：compile（P0-3）→ 不可变 AssetVersion + `ontology_spec` + `asset_artifact`；
2. `content_digest = compiled_digest`、双 digest（`sourceDigest`/`compiledDigest`）与类型快照；
3. 事务内生命周期事件 + `asset_audit_event`（冻结/评估/发布；不再依赖 onSend 观察器）；
4. RolePackage `assets.ontologies` 精确版本 + Tool 精确版本绑定与闭包校验；
5. BuildArtifact `dependency_manifest`（ontology + tool 的 version/digest/executionMode）；
6. ReleaseManifest `ONTOLOGY`（ARTIFACT）Entry；SessionManifest EntryType/投递通道/capability gate；
7. ARTIFACT 内容分派（ONTOLOGY compiled JSON 字节，sha256=digest；TOOL 最小支持）；
8. loadReport 的 ONTOLOGY 条目接受、校验与持久化（节点消费由 P0-5 实现）。

**明确不做**：

- 不接 ERP/MCP、不执行 Action/Rule、不实现 MCP Adapter（P0-7）；
- 不实现 node-agent 装载/ONTOLOGY provider/loadReport 上报（P0-5）；
- 不做 console UI（P0-6）；
- 不新增 PDP/PEP、不把 Ontology 注入当授权；不改 `TARGET_ERROR_CODES`。

---

## 2. ONTOLOGY Manifest Entry

### 2.1 形状（ReleaseManifest / SessionManifest 共用）

```json
{
  "type": "ONTOLOGY",
  "ref": "ontology.erp-kitting",
  "assetVersionId": "ontology.erp-kitting@0.1.0",
  "version": "0.1.0",
  "digest": "sha256:<compiledDigest>",
  "delivery": "ARTIFACT",
  "mandatory": true,
  "metadata": {
    "schemaVersion": "eaagp.ontology/v1",
    "compilerVersion": "ontology-compiler/0.1.0",
    "domain": "manufacturing",
    "sourceDigest": "sha256:<sourceDigest>",
    "contentDigest": "sha256:<compiledDigest>",
    "objectCount": 5,
    "propertyCount": 27,
    "relationCount": 5,
    "actionCount": 5,
    "ruleCount": 2,
    "toolRefs": ["eaagp.check_kitting", "erp.query_inventory_availability", "erp.query_work_order", "erp.query_work_order_materials", "erp.update_work_order_status"],
    "mediaType": "application/vnd.eaagp.ontology+json",
    "size": 5321,
    "descriptorVersion": "eaagp.ontology-spec/v1"
  }
}
```

规则：

- `digest = compiledDigest`（P0-3 §6）；`metadata.sourceDigest` 供来源审计；
- `delivery` 只允许 `ARTIFACT`（`DELIVERY_BY_TYPE.ONTOLOGY = ['ARTIFACT']`）；`mandatory` 默认 `true`；
- `metadata.schemaVersion` 必须匹配 `^eaagp\.ontology\/v[0-9]+$`，`sourceDigest` 必须是 sha256 digest，
  `compilerVersion`/`toolRefs[]` 必填（`delivery/session-manifest.ts` fail-closed，码 `MF_INVALID_ENTRY`/`MF_BAD_DIGEST`）；
- **Entry 不是授权**：`toolRefs` 只声明绑定关系；实际调用必须经 Tool Gateway/PDP/PEP（P0-7）；
  不得在 Entry/metadata 中写 ERP endpoint/账号/secret。

### 2.2 capability gate（v1 additive）

- 开关：环境变量 `EAAGP_ONTOLOGY_DELIVERY`（`1/true/on/enabled/yes/v1/v2` 为开），**默认关闭**；
  `buildSessionManifest({ ontologyDelivery })` 可显式覆盖（测试/后续按节点能力）。
- gate off：SessionManifest **不含** ONTOLOGY Entry，并在 `limitations` 记录
  `ontologyDelivery: capability gate is OFF (...); withheld N ONTOLOGY entries ...`；ReleaseManifest 仍是完整事实。
- gate on：透传 ReleaseManifest 中 ONTOLOGY Entry（不新增/不改 digest）。
- 过滤只减不增：不得静默丢弃未在 `limitations` 中说明的 mandatory Entry。节点能力上报与按节点判定属 P0-5。

---

## 3. Freeze adapter（`POST /api/v1/assets/:assetId/ontology-versions`）

请求：

```json
{
  "version": "0.1.0",
  "source": "apiVersion: eaagp.io/v1\n...",
  "draftId": "ontdraft....",
  "dependencies": { "tenantId": "tenant-a", "tools": [], "ontologies": [] },
  "toolRefAllowlist": ["..."],
  "sourceRef": "repo:docs/...",
  "reason": "M1 freeze"
}
```

语义（单事务）：

1. 资产必须是 `asset_type_code='ontology'`（否则 `ONT_FREEZE_ASSET_TYPE_MISMATCH`），且冻结前未废弃；
2. `compileOntology(...)`：未达 `READY_FOR_BUILD` → 422（P0-3 域内码 + `details.report`/`firstError`）；
3. 自洽校验：`sha256(canonicalJson(compiled)) === compiledDigest === contentDigest`，否则 `ONT_COMPILED_DIGEST_MISMATCH`；
4. 依赖：只接受精确 `assetVersionId`（`assetId@version` 或 P0-3 `assetv...`），同租户、未废弃、
   `uses_tool` 必须指向 tool 资产、`imports` 必须指向 ontology 资产；写 `asset_dependencies`；
5. 写 `asset_version`：`content_digest=compiled_digest`、`schema=compiled`、`source`（元数据摘要）、
   `source_digest`/`compiled_digest`/`compiler_version`/`asset_type_code='ontology'`/`type_schema_version`；
6. 写 `ontology_spec`（类型快照）与 `asset_artifact(kind=COMPILED, media_type=application/vnd.eaagp.ontology+json, digest=compiledDigest)`；
7. **同一事务**写 `ASSET_VERSION_FROZEN` + `ast.version.freeze` 审计（`content_digest=compiledDigest`），
   更新 `asset_definition.current_version`；
8. 已存在的版本 → 409 `ASSET_VERSION_ALREADY_EXISTS`（不可变）。

响应（摘录）：`{ assetVersionId, sourceDigest, compiledDigest, contentDigest, lifecycleState:'FROZEN',
lifecycleEventId, auditAction:'ast.version.freeze', counts, toolRefs, dependencyClosure,
artifact:{ artifactId, digest, sizeBytes, mediaType }, report }`。

---

## 4. ARTIFACT 字节与下载

### 4.1 字节

- 字节 = `canonicalJson(compiled)` 的 UTF-8 编码（无 BOM、无尾随空白）；
- `sha256(bytes) === compiledDigest === Entry.digest`；
- `asset_artifact.size_bytes = bytes.length`，`inline_json = compiled JSON`，`ontology_spec.compiled_json` 同源。

### 4.2 `GET /api/v1/market/sessions/:sessionId/entries/:entryRef/content`

按 `entry.type` 分派（P0-4 扩展）：

| entry.type | 行为 |
|---|---|
| `SKILL` | 原有语义：`canonicalJson(skillContentPayloadFromSchema(schema))`，`application/octet-stream` |
| `ONTOLOGY` | `canonicalJson(ontology_spec.compiled_json)`，`application/vnd.eaagp.ontology+json`，`X-EAAGP-Entry-Type: ONTOLOGY` |
| `TOOL` | **最小支持**：不下发字节（工具走 Tool Gateway/PDP/PEP），409 `ENTRY_NOT_DELIVERABLE` |
| 其他 | 409 `ENTRY_NOT_DELIVERABLE` |

ONTOLOGY 校验（fail-closed，422 `ENTRY_CONTENT_UNRESOLVED`）：

- `ontology_spec` / `asset_artifact(digest=compiledDigest)` 必须存在；
- 重算字节 digest 必须等于 `compiledDigest`（否则拒绝服务，不降级）；
- Entry `version` / `metadata.schemaVersion` 必须与冻结快照一致；
- Entry digest 必须等于重算 digest。

响应头：`X-EAAGP-Content-Digest`、`X-EAAGP-Entry-Version`、`X-EAAGP-Entry-Type`、`Cache-Control: no-store`。

---

## 5. loadReport（governance 侧）

节点 `loadReport.loaded[]` 对 ONTOLOGY 条目记录：

```json
{
  "type": "ONTOLOGY", "ref": "ontology.erp-kitting", "version": "0.1.0",
  "digest": "sha256:<compiledDigest>", "status": "LOADED",
  "metadata": { "schemaVersion": "eaagp.ontology/v1", "sourceDigest": "sha256:...", "compilerVersion": "ontology-compiler/0.1.0" }
}
```

governance 语义（`delivery/ontology-load-report.ts`）：

- 优先读 `evidence.loadReport`，回退旧版 `evidence.loaded`（与 OBS 同口径）；
- 每个 ONTOLOGY 条目必须对应 SessionManifest ONTOLOGY Entry（否则 `ONT_LOAD_REPORT_INVALID`）；
- `version`/`digest` 必须与 Entry 一致（`ONT_LOAD_VERSION_MISMATCH` / `ONT_LOAD_DIGEST_MISMATCH`）；
- `LOADED` 条目必须带 `metadata.schemaVersion`（形如 `eaagp.ontology/vN`，且与 Entry 一致）否则
  `ONT_LOAD_SCHEMA_MISMATCH`；`metadata.sourceDigest` 必填且为 sha256 digest；
- Ready 通过后**同一事务**写入 `session_ontology_load`（`(session_id, session_manifest_digest, entry_ref)` 幂等 upsert），
  持久化 version/digest/schemaVersion/sourceDigest/compilerVersion；失败则整笔 Ready 回滚；
- 只读查询：`GET /api/v1/sessions/:sessionId/ontology-loads`（治理面租户校验；节点上报属 P0-5）。

---

## 6. RolePackage / BuildArtifact / ReleaseManifest

### 6.1 RolePackage（`assets.ontologies`）

写入入口：`POST /api/v1/role-packages/:rolePackageId/ontology-bindings`
body：`{ "ontologies": [{ "assetId": "ontology.erp-kitting", "versionId": "ontology.erp-kitting@0.1.0", "compiledDigest": "sha256:..." }] }`

- 只允许**精确 assetVersionId**；`latest/stable/current/head/main/*/any` → `ONT_EXACT_DEPENDENCY_REQUIRED`；
- 跨租户/不存在 → `ASSET_VERSION_NOT_FOUND`；已废弃 → `ASSET_VERSION_DEPRECATED`；
- 未冻结（无 `ontology_spec`/`compiled_digest`）/digest 自洽失败 → `ONT_BUILD_DEPENDENCY_UNRESOLVED` / `ONT_COMPILED_DIGEST_MISMATCH`；
- 未评估/未发布 → `ASSET_VERSION_NOT_PUBLISHED`（与既有 RolePackage 生产组包门禁一致）；
- 可选 `compiledDigest` 必须等于冻结 digest → 否则 `ONT_ROLE_PACKAGE_DIGEST_MISMATCH`；
- Ontology compiled `toolRefs` 必须逐一绑定到本 RolePackage 的 Tool 精确版本（`ONT_TOOL_REF_UNBOUND`）；
- RolePackage 已有 BuildArtifact 时拒绝（`ONT_ROLE_PACKAGE_ALREADY_BUILT`，请新建版本）；
- 写入后重算 `content_digest = digestContent({assets, policies, evaluation})`，并把
  `{assetId, versionId, compiledDigest, schemaVersion}` 固定进 `assets.ontologies`。

### 6.2 BuildArtifact

入口：`POST /api/v1/role-packages/:rolePackageId/ontology-build-artifacts`

`dependency_manifest`：

```json
{
  "patch": [ ... ],
  "schemaVersion": "eaagp.build-dependency-manifest/v1",
  "rolePackageId": "role.kitting-checker@1.0.0",
  "ontologies": [{ "assetId": "...", "assetVersionId": "...", "version": "...", "compiledDigest": "sha256:...", "contentDigest": "sha256:...", "schemaVersion": "eaagp.ontology/v1", "sourceDigest": "sha256:...", "toolRefs": ["..."], "dependencyClosure": {...}, "counts": {...} }],
  "tools": [{ "assetId": "tool.erp.query_work_order", "assetVersionId": "assetv_...", "version": "1.0.0", "digest": "sha256:...", "executionMode": "gateway", "runtimeToolName": "erp.query_work_order" }],
  "closureDigest": "sha256:<digest of {ontologies, tools}>"
}
```

- 闭包校验失败 → `ONT_BUILD_CLOSURE_INVALID`（`details.failures`）；未声明 ontologies → `ONT_ROLE_PACKAGE_ONTOLOGY_REQUIRED`；
- `content_digest` 保持既有 `compileDshPackage()` 语义（补丁/运行时摘要），**不改变 T4-ASSET 已冻结的可复现构建判据**；
  `dependency_manifest` 的固定性由 `closureDigest` + 本契约背书（不把大对象塞进 Manifest）。

### 6.3 ReleaseManifest

入口：`POST /api/v1/releases/:releaseId/ontology-release-manifests`

- 复用既有 `issueReleaseManifest` 的全部门禁（release 状态、签发的 passed+digest 精确绑定评估、Ed25519 签名、256 KiB/512 上限、幂等）；
- 在其 body 上追加 `ONTOLOGY` Entry 并复算 `contentDigest`、重签；旧 ACTIVE 置 `SUPERSEDED`（不删除，保留审计链）；
- 幂等：当前 ACTIVE 已含 ONTOLOGY 且 digest/签名自洽 → 原样返回 `unchanged:true`；
- `entries` 仍按 `(type, ref)` 唯一；Entry 数量/大小上限沿用既有（256 KiB/512/256）。

---

## 7. 错误码（域内新增；不改既有语义、不进入 `TARGET_ERROR_CODES`）

| 码 | HTTP | 触发 |
|---|---|---|
| `ONT_FREEZE_NOT_READY` | 422 | freeze 时编译未达 READY_FOR_BUILD（兜底；通常返回 P0-3 首个诊断码） |
| `ONT_FREEZE_ASSET_TYPE_MISMATCH` | 422 | 非 ontology 资产/版本走 Ontology freeze/评估 |
| `ONT_ROLE_PACKAGE_ONTOLOGY_REQUIRED` | 422 | RolePackage 未声明 ontologies |
| `ONT_ROLE_PACKAGE_ALREADY_BUILT` | 409 | 已构建后仍尝试追加 ontologies |
| `ONT_ROLE_PACKAGE_DIGEST_MISMATCH` | 422 | 声明 digest ≠ 冻结 compiledDigest |
| `ONT_BUILD_CLOSURE_INVALID` | 422 | BuildArtifact 依赖闭包校验失败 |
| `ONT_BUILD_DEPENDENCY_UNRESOLVED` | 422 | 引用的版本未冻结/无 `ontology_spec`/不可解析 |
| `ONT_MANIFEST_ENTRY_INVALID` | 422 | ONTOLOGY Entry 形状不可用（现由 delivery 的 `MF_INVALID_ENTRY` 表达） |
| `ONT_ARTIFACT_CONTENT_MISMATCH` | 422 | ARTIFACT 字节与冻结 digest 不一致（现由 `ENTRY_CONTENT_UNRESOLVED` 表达） |
| `ONT_LOAD_REPORT_INVALID` | 422 | loadReport 结构/未知条目 |
| `ONT_LOAD_VERSION_MISMATCH` | 422 | loadReport version ≠ Manifest Entry |
| `ONT_LOAD_DIGEST_MISMATCH` | 422 | loadReport digest / sourceDigest ≠ Manifest Entry |
| `ONT_LOAD_SCHEMA_MISMATCH` | 422 | loadReport schemaVersion 缺失/不受支持/与 Entry 不一致 |

复用既有码（语义不变）：`ONT_COMPILED_DIGEST_MISMATCH`、`ONT_TOOL_REF_UNBOUND`、`ONT_EXACT_DEPENDENCY_REQUIRED`、
`ONT_CROSS_TENANT_DEPENDENCY`、`ONT_DEPENDENCY_INVALID`、`ONT_COMPILED_NOT_FOUND`、`ONT_DRAFT_NOT_FOUND`、
`ONT_DRAFT_SOURCE_REQUIRED`、`ONT_ASSET_TYPE_MISMATCH`、`ASSET_VERSION_ALREADY_EXISTS`、`ASSET_VERSION_NOT_FOUND`、
`ASSET_VERSION_NOT_PUBLISHED`、`ASSET_VERSION_DEPRECATED`、`ASSET_NOT_FOUND`、`ASSET_DEPRECATED`、
`DEPENDENCY_VERSION_NOT_FOUND`、`DEPENDENCY_VERSION_DEPRECATED`、`TENANT_FORBIDDEN`、`ROLE_TENANT_UNRESOLVED`、
`ENTRY_NOT_FOUND`、`ENTRY_NOT_DELIVERABLE`、`ENTRY_CONTENT_UNRESOLVED`、`SESSION_TERMINATED`、`SESSION_NOT_FOUND`、
`MF_INVALID_ENTRY`、`MF_INVALID_DELIVERY`、`MF_BAD_DIGEST`。

---

## 8. 事件 / 审计

P0-4 **不新增事件名**，复用 P0-2 已冻结词表（`docs/contracts/asset-lifecycle-events.md`）：

| 语义 | event_type | 审计 action | 事务 |
|---|---|---|---|
| 冻结 | `ASSET_VERSION_FROZEN`（to=FROZEN） | `ast.version.freeze` | freeze adapter 单事务 |
| 评估 | `ASSET_VERSION_EVALUATED`（to=EVALUATED） | `ast.version.evaluate` | ontology 评估门单事务；失败写 `ASSET_EVALUATION_FAILED` 审计 |
| 发布 | `ASSET_VERSION_PUBLISHED`（to=PUBLISHED） | `ast.version.publish` | 显式生命周期 API 单事务（既有） |

幂等键沿用 P0-2 规则：`asset-lifecycle:freeze:<versionId>:<compiledDigest>`、
`asset-lifecycle:evaluate:<versionId>:<digest>:<evaluationRunId>`。P0-2 onSend 观察器仍保留为兼容兜底（幂等，不重复记账）。

### 8.1 已知偏差（必须评审）

1. **ReleaseManifest ONTOLOGY 追加**：`collectManifestEntries`/`USAGE_TYPE_TO_ENTRY` 位于
   `governance/src/asset-production.ts`，该文件当前含他人未提交改动（禁止连带提交）。P0-4 采用
   additive 包装 `issueOntologyAwareReleaseManifest`：先走既有签发（全部门禁/签名/幂等），再在同一 DB 事务内追加
   ONTOLOGY Entry、复算 digest/重签、旧行 SUPERSEDED。**偏差**：会多一条中间 `SUPERSEDED` Manifest 行。
   待 `asset-production.ts` 可改后，应改为 `collectManifestEntries` 原生 ONTOLOGY 分支并删除包装。
2. **BuildArtifact / RolePackage 写入入口**：`v1.ts` 的 `POST /api/v1/roles/:id/packages` 与
   `POST /api/v1/build-artifacts` 不识别 `assets.ontologies`/ontology 闭包；P0-4 以独立 additive 路由提供
   ontology 绑定与 ontology 构建。生产拼接需在 `v1.ts` 增加两个分支（或让既有路由调用本模块），属跨卡协调项。
3. **`registerOntologyDelivery` 未接入 `src/index.ts`**：生产启动注册需一行改动；本卡按允许目录未改 `index.ts`，
   测试直接注册（Phase 2 集成时由 Manager 接线）。
4. **资产评估口径**：既有 `runAssetEvaluation` 以 `digestContent(schema,deps,acl,source)` 为 `content_digest`，
   与 P0-3 `content_digest=compiledDigest` 不兼容；P0-4 提供 `POST /api/v1/ontology-versions/:versionId/evaluate`
   作为 Ontology 评估门（复用 `asset_evaluation_runs` 表，不新增评估语义）。
5. **工具资产评估**：`runArtifactEvaluation` 的 `declaredAssetTotal` 不统计 `assets.ontologies`，
   若把 ontologies 作为 `role_package_assets` 行写入会使产物评估闭包失配；P0-4 暂以
   `role_package.assets.ontologies`（声明式）+ 本模块 manifest 收集实现，待 `asset-production.ts` 放开后
   增加 `declaredAssetTotal` 的 ontologies 维度和 `USAGE_TYPE_TO_ENTRY.ontologies`。

---

## 9. 迁移（expand-only）

`governance/db/migration-v54-phase2-ontology-delivery.sql`（登记于 `db/migrations.mjs`）：

- `ontology_spec`：AssetVersion 类型快照（`compiled_json`、`source_digest`、`compiled_digest`、`content_digest=compiled_digest`、
  `schema_version`、`compiler_version`、`media_type`、`counts`、`tool_refs`、`dependency_closure`、`descriptor`）；
  有界约束（compiled ≤1 MiB、其它 ≤16 KiB）；
- `session_ontology_load`：loadReport ONTOLOGY 事实（version/digest/schemaVersion/sourceDigest/compilerVersion），
  唯一键 `(session_id, session_manifest_digest, entry_ref)`；
- **不覆盖** P0-2 已注册的 `asset_type_schema('ontology','eaagp.ontology/v1')` 骨架；正式 JSON Schema 仍以
  `docs/contracts/ontology-schema-v1.json` + `governance/src/ontology-schema.ts` 发布。若要把正式 schema 写入 Registry，
  必须新增 schemaVersion 或受控迁移（P0-4 **NOT DONE**，不在本卡授权范围）。
- 回滚：仅需停用/删除这两张新表（先停 P0-4 路由）；不影响既有资产/Manifest。

---

## 10. NOT RUN / 边界（P0-4）

- 未连接 ERP/MCP，未执行任何 ERP 查询/状态变更；P0-7 Q1~Q3 仍待 Human 确认；生产写 NOT RUN。
- node-agent 侧 ONTOLOGY ARTIFACT 装载/provider/loadReport 上报与按节点 capability 判定 NOT RUN（P0-5）。
- 未做 console UI（P0-6）。
- 未把 P0-3 正式 JSON Schema 写入 Registry（见 §9）。
- 未改 `src/index.ts` / `src/v1.ts` / `src/asset-production.ts`（见 §8.1 偏差）。
- 测试证据：`governance/test/phase2-ontology-delivery*.test.mjs`（E2E/负向/gate/loadReport/事务回滚）。
