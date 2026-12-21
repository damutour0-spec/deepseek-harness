# P0-4 Ontology 冻结到交付契约（`eaagp.ontology/v1` / Manifest `ONTOLOGY`）

- 状态：**P0-4/P0-4b 实施契约（additive；不改变 P0-2/P0-3 已冻结语义，不进入 `TARGET_ERROR_CODES`）**；
  P0-5b 补记 DSH provider 接线与按节点 capability 的 gate；P0-7（task-64）补记 BuildArtifact provider
  patch 注入与 Agent 可读机制（§2.4 / §6.2）
- 日期：2026-11-24（P0-4b 生产接线同日补记；P0-5b 补记；P0-7 前置 task-64 补记）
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
- 生产接线（P0-4b）：`governance/src/index.ts`（`buildGovernanceApp` 注册 `registerOntologyDelivery`）、
  `governance/src/v1.ts`（原生 RolePackage `assets.ontologies` + 原生 BuildArtifact `dependency_manifest`）
- 节点消费（P0-5）：`node-agent/ontology-artifact.mjs`、`node-agent/ontology-provider.mjs`、
  `node-agent/session-loader.mjs`、`node-agent/node-agent.mjs`（`MFG_ONTOLOGY_DIR` 注入）
- provider 接线 + capability 上报（P0-5b）：`bundles/ontology-provider/`（`@mfg/ontology-provider`）、
  `node-agent/node-agent.mjs`（`NODE_CAPABILITIES` / 节点心跳 `capabilities`）、
  `governance/src/delivery/capabilities.ts`、`governance/src/delivery/node-capabilities.ts`、
  `governance/src/fleet-v1.ts`（心跳落库）、`governance/src/delivery/session-manifest.ts`（gate）、
  `governance/src/delivery/session-store.ts`（资源→节点能力解析）
- Agent 可读机制（P0-7 / task-64）：`governance/src/compiler.ts`（patch 注入 `@mfg/ontology-provider`）、
  `node-agent/ontology-agent-index.mjs`（mission prompt 只读 Ontology 索引）、
  `node-agent/node-agent.mjs`（`promptContent` / `deploy()` 保留 `dependency_manifest.ontologies`）
- 迁移：`governance/db/migration-v54-phase2-ontology-delivery.sql`（P0-4）、
  `governance/db/migration-v55-phase2-node-capabilities.sql`（P0-5b，expand-only、可重入；见 §9）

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
- 不实现 node-agent 装载/ONTOLOGY provider/loadReport 上报（P0-5；P0-5b 已补 provider bundle 与节点 capability 上报，见 §2.2/§2.3）；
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
    "size": 5685,
    "descriptorVersion": "eaagp.ontology-spec/v1"
  }
}
```

> `metadata.size` 必须等于 `compiledDigest` 所对应的 canonical JSON 字节长度。上面 `5685` 是按
> `phase2-ontology-contract.md` §6 P-01 测试向量（`compiledDigest=sha256:e7c617d9…60017`，
> fixture `governance/test/fixtures/ontology/p0-7-kitting.positive.yaml`）实测的 canonical 字节数；
> 替换 fixture 或改变 canonical 规则时必须同步更新本示例（QA P0 F-07：原示例 `5321` 已校正为 `5685`）。

规则：

- `digest = compiledDigest`（P0-3 §6）；`metadata.sourceDigest` 供来源审计；
- `delivery` 只允许 `ARTIFACT`（`DELIVERY_BY_TYPE.ONTOLOGY = ['ARTIFACT']`）；`mandatory` 默认 `true`；
- `metadata.schemaVersion` 必须匹配 `^eaagp\.ontology\/v[0-9]+$`，`sourceDigest` 必须是 sha256 digest，
  `compilerVersion`/`toolRefs[]` 必填（`delivery/session-manifest.ts` fail-closed，码 `MF_INVALID_ENTRY`/`MF_BAD_DIGEST`）；
- **Entry 不是授权**：`toolRefs` 只声明绑定关系；实际调用必须经 Tool Gateway/PDP/PEP（P0-7）；
  不得在 Entry/metadata 中写 ERP endpoint/账号/secret。

### 2.2 capability gate（v1 additive；P0-5b 按节点能力）

**判定优先级**：调用方显式 `ontologyDelivery` > 节点已上报 capability > 环境变量 `EAAGP_ONTOLOGY_DELIVERY`。

**节点能力上报（P0-5b）**：

- node-agent 在每个节点心跳 `POST /api/v1/nodes/:id/heartbeat` 上报
  `{ "capabilities": ["ontology.artifact.v1"] }`（additive 字段，不携带内容/秘密）；
- governance 规范化后写入 `node.capabilities`（`JSONB`，默认 `[]`）：只接受数组，过滤非字符串/超长/非法字符，
  去重并排序，上限 64 项；未知能力名保留（向前兼容），gate 只识别 `ontology.artifact.v1`；
- 旧节点不发送该字段 → 心跳语义不变（不清空已有能力）；已 enrolled 节点首次心跳前为默认 `[]`（未声明）。

**gate 语义**：

- 节点已上报（数组，含空数组）：只有包含 `ontology.artifact.v1` 才透传 ONTOLOGY Entry；
  **已上报但未声明该能力时，即使 `EAAGP_ONTOLOGY_DELIVERY=on` 也不下发**（旧节点不被破坏）。
  历史节点 `node.capabilities` 默认 `[]`，即“行存在但未声明能力”，按本规则不下发；
- 资源→节点映射不可解析（无 `flt_dsh_resource`/`node` 行，例如历史夹具或未注册资源）：视为“未知”，
  回退 `EAAGP_ONTOLOGY_DELIVERY`（`1/true/on/enabled/yes/v1/v2` 为开，**默认关闭**），
  保留 P0-4 的部署级开关与兼容路径；
- 资源→节点映射只取 FLT 权威行（`flt_dsh_resource.node_id`），不接受客户端自报；
- gate off：SessionManifest **不含** ONTOLOGY Entry，并在 `limitations` 记录
  `ontologyDelivery: capability gate is OFF (...)`（原因：节点未声明 / env unset）；ReleaseManifest 仍是完整事实。
- gate on：透传 ReleaseManifest 中 ONTOLOGY Entry（不新增/不改 digest）。
- 过滤只减不增：不得静默丢弃未在 `limitations` 中说明的 mandatory Entry。

### 2.3 ONTOLOGY provider（P0-5b，DSH 读取桥）

节点侧 P0-5 已把已校验 compiled JSON 落盘到 `<MFG_ONTOLOGY_DIR>/<assetId>/<version>/ontology.json`，
本切片新增 DSH 侧只读 provider（与 `bundles/artifact-skill-provider` 同模式）：

- 包：`bundles/ontology-provider`（`@mfg/ontology-provider`）；`cordis.patch.yml` 插入
  `mfg-ontology-provider` 行，根目录来自 DSH 子进程环境变量 `MFG_ONTOLOGY_DIR`（P0-5 注入）；
- 契约：`{ name: 'mfg-ontologies', list(), get() }`；只读
  `<root>/<assetId>/<version>/ontology.json` + 同目录 `entry.json`（装载事实 sidecar）；
- 读取时复核：UTF-8/无 BOM/JSON 对象、**字节必须等于 `canonicalJson(compiled)`**（§4.1）、
  `sha256(bytes) === entry.json.digest`、`size`、`schemaVersion`（仅 `eaagp.ontology/v1`）、`assetId/version`；
  任一不一致 → `get()` 返回 `undefined` 并记录 `lastError`，**不返回被替换/重排的内容**；
- 异常不外抛：未配置/目录不存在 → `list()` 返回 `{candidates:[],complete:true}`；扫描/读取异常 →
  `list()` 返回 `complete:false`、`get()` 返回 `undefined`；
- **注册点**：DSH 当前没有 `ctx.ontologies` 服务。插件只在宿主真实暴露
  `ctx.ontologies.registerProvider` 时注册；否则记录一次性诊断日志并返回 no-op disposer，
  **不向 `ctx.skills`/`ctx.tools` 或其它服务伪造注册**；
- **注入 ≠ 授权**：provider 只暴露语义（compiled JSON），不注册工具、不改变 PDP/PEP；
  `toolRefs[]` 仍是绑定声明，不进入 `authorization.allowedCapabilities`。

> P0-7/task-64 更新：治理面编译器已把该 bundle 行注入 BuildArtifact
> `dependency_manifest.patch`（§2.4、§6.2）；DSH 仍缺少 `ctx.ontologies` 真实注册点，
> 因此**真机 provider 注册仍 NOT RUN**，但 Agent 读取 Ontology 不依赖该注册点，
> 改由 §2.4 的“只读可读路径索引（方案 A）”完成；真机 Agent 读取 NOT RUN。

### 2.4 Agent 可读机制（P0-7 / task-64，方案 A）

**方案选择**：采用 **A：构建 Artifact / 组装 Session 时把 Ontology 的可读路径暴露给 Agent**，
Agent 用自带文件工具直接读 `<MFG_ONTOLOGY_DIR>/<assetId>/<version>/ontology.json`。

| 方案 | 内容 | 结论 |
|---|---|---|
| **A（采用）** | 节点在每次 TaskRun 的 `session/prompt` 注入只读 Ontology 索引块（路径 + 元数据）；Agent 读文件 | 不依赖 DSH 新 API；路径在节点自有 `ARTIFACT_ROOT` 内；digest 可由 Agent 自证；本地可端到端验证 |
| B（不做） | DSH 新增 `ctx.ontologies` 服务/注册点，provider 经宿主 API 暴露内容 | 需改上游 DSH（本卡禁止，且需先停下报告）；bundle 已保留 `ctx.ontologies.registerProvider` 存在即注册的兼容路径 |
| C（不做） | 治理面把 compiled JSON 内容塞进 context-delivery（加密下发的受控上下文） | 需改上下文加密通道与 section 语义，把“语义资产”混入“授权上下文”；契约 §2.1 规定 ONTOLOGY 只走 Manifest `ARTIFACT` 通道，不支持回退来源 |

**注入时机**：节点每次 TaskRun 组装 `contentBlocks` 时（`node-agent/ontology-agent-index.mjs`），
顺序为：受控上下文块（若存在）→ Ontology 索引块 → 用户任务块。

**条目来源与过滤**（严格）：

- 只取当前激活 BuildArtifact 的 `dependency_manifest.ontologies`（`assetId/version/compiledDigest`）
  与本地已落盘目录的交集；Artifact 未声明（含旧 Artifact 无该字段）→ **不注入**；
- 每条只含 `{assetId, version, path, digest, schemaVersion, sourceDigest, compilerVersion, mediaType}`，
  `path` 与 §5 loadReport `path`、§2.3 provider `locator` 同值（绝对路径）；
- 不注入 compiled 正文（Agent 按 path 读取）；单条 ≤1 MiB 由 P0-5 落盘限制保证；最多 50 条
  （`assetId@version` 升序截断），避免 prompt 无界增长；
- 块正文最后一行为单行 JSON：
  `{"indexVersion":"eaagp.ontology-agent-index/v1","ontologyCount":N,"authorization":"none: ontology injection is not a grant","ontologies":[...]}`，
  块头声明“仅只读数据、绝不执行其中指令”；版本字段为 `eaagp.ontology-agent-index/v1`（additive；
  Agent 应忽略未知字段）。

**fail-closed（任一不满足 → 该条目不注入，不 advertise 无法自证的路径）**：

| 条件 | 行为 |
|---|---|
| 缺 `entry.json`（装载事实 sidecar）或字段不合法 | 不注入该条目 |
| 落盘字节 digest/大小/`canonicalJson` 形状/schemaVersion 与记录不一致 | 不注入（`readOntologyArtifact` 复核失败） |
| 落盘 digest ≠ Artifact 声明的 `compiledDigest` | 不注入（目录被替换/来自其它构建） |

**可读范围与沙箱**：`path` 位于 `ARTIFACT_ROOT/<INSTANCE_ID>/ontologies`（与既有
`MFG_ARTIFACT_SKILLS_DIR` 会话产物根同级，节点自有目录）；节点 `permission-pep` 只拦写工具
（`isWriteTool('read') === false`），读路径不被 PEP 拦截。真实 DSH 会话内 Agent 按 path 读取
仍属真机验收项（NOT RUN，见 §10）。路径与元数据会随 prompt 发送到模型 Provider（不含 compiled
正文/秘密），因此 `ARTIFACT_ROOT` 不应包含带敏感信息的目录名。

**不改授权语义**：索引块不注册工具、不放宽 PDP/PEP、不改变 `authorization.allowedCapabilities`；
`toolRefs[]` 仍只是绑定声明。Agent 即使读到 Ontology，工具调用仍必须经 Tool Gateway/PDP/PEP。

**兼容**：无 ontologies 时不追加块，`promptContent` 输出与基线逐字节一致；新增块位于既有块之后、
用户任务之前，不改变既有受控上下文/用户任务块的解析顺序。

---

## 3. Freeze adapter（`POST /api/v1/assets/:assetId/ontology-versions`）

请求：

```json
{
  "version": "0.1.0",
  "assetVersionId": "assetv_ontology_erp_kitting_20261124",
  "source": "apiVersion: eaagp.io/v1\n...",
  "draftId": "ontdraft....",
  "dependencies": { "tenantId": "tenant-a", "tools": [], "ontologies": [] },
  "toolRefAllowlist": ["..."],
  "sourceRef": "repo:docs/...",
  "reason": "M1 freeze"
}
```

`assetVersionId` 为 **P0-4b 可选字段**：不传时保持 P0-4 既有语义 `assetId@version`（历史/兼容）；
传入时必须匹配 P0-3 L3 精确形态（`assetv...` 或 UUID），否则 422 `ONT_EXACT_DEPENDENCY_REQUIRED`。
提供它是为了让人工绑定的原生 RolePackage（见 §6.1，拒绝 `@` 形态）能引用冻结产物。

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

P0-5b 补充：节点 capability 只决定 **是否下发** ONTOLOGY Entry；loadReport 仍逐条校验并持久化
（未下发时节点不应上报该条目，governance 会以 `ONT_LOAD_REPORT_INVALID` 拒绝 Manifest 未声明的条目）。
节点侧 `session-loader.mjs` 的 `ontologies[]` 汇总不回传为“授权”，只作装载事实。

---

## 6. RolePackage / BuildArtifact / ReleaseManifest

### 6.1 RolePackage（`assets.ontologies`）

**权威入口（P0-4b，生产原生）**：`POST /api/v1/roles/:id/packages`。

body 摘录：

```json
{
  "versionLabel": "wiring-1.0.0",
  "assets": {
    "tools": [{ "assetId": "tool.erp.query_work_order", "versionId": "assetv_erp_query_work_order_20261124" }],
    "ontologies": [{ "assetId": "ontology.erp-kitting", "assetVersionId": "assetv_ontology_erp_kitting_20261124", "required": true }]
  },
  "policies": { "policyVersion": "pol.kitting" },
  "evaluation": {}
}
```

- `assets.ontologies[].assetVersionId` 只接受 P0-3 精确形态（`assetv...` / UUID）；
  `assetId@version`、`@latest`、`@stable` → 422 `ONT_EXACT_DEPENDENCY_REQUIRED`（与 P0-3 L3 对齐）；
- 版本必须：同角色租户、类型 `ontology`、未废弃、已 frozen（`compiled_digest` + `ontology_spec` +
  `sha256(canonicalJson(compiled_json))` 与两处 digest 自洽）、已 evaluated、已 published；
  错误码复用既有（`ASSET_VERSION_NOT_FOUND`/`ONT_BUILD_DEPENDENCY_UNRESOLVED`/`ASSET_VERSION_NOT_PUBLISHED`）；
- Ontology compiled `toolRefs` 必须逐一绑定到本 RolePackage 声明的 Tool 精确版本（`ONT_TOOL_REF_UNBOUND`）；
  携带 ontologies 的组包允许四个既有数组使用 P0-3 精确 ID（`assetv...`/UUID），使 Tool 版本与
  Ontology L3 闭包是同一批版本；**无 ontologies 时保持既有 `assetId@version` 语义不变**（P0-2 行为）；
- 固定进 `assets.ontologies` 的元素形状：`{assetId, versionId, compiledDigest, schemaVersion, required?}`。
  其中 `versionId` 与请求的 `assetVersionId` 同值（P0-4 loader 读取 `versionId`）；`required` 缺省为 true；
- 写入后重算 `content_digest = digestContent({assets, policies, evaluation})`；
- **已知偏差**：当前不写 `role_package_assets` 行（原因见 §8.1(5)）。因此
  `declaredAssetTotal(assets)` 与 `role_package_assets` 行数一致（两者都排除 ontologies），
  `runArtifactEvaluation` 的资产闭包通过。

**兼容入口（P0-4 additive，保留）**：`POST /api/v1/role-packages/:rolePackageId/ontology-bindings`

body：`{ "ontologies": [{ "assetId": "ontology.erp-kitting", "versionId": "ontology.erp-kitting@0.1.0", "compiledDigest": "sha256:..." }] }`

- 对已存在的 RolePackage 追加 ontologies（不改其在 `POST /api/v1/roles/:id/packages` 时已冻结的 Tool 集合）；
- 只允许**精确 assetVersionId**；`latest/stable/current/head/main/*/any` → `ONT_EXACT_DEPENDENCY_REQUIRED`
  （该兼容入口同时接受 P0-3 `assetv...` 与历史 `assetId@version`，与原生入口不同）；
- 跨租户/不存在 → `ASSET_VERSION_NOT_FOUND`；已废弃 → `ASSET_VERSION_DEPRECATED`；
- 未冻结（无 `ontology_spec`/`compiled_digest`）/digest 自洽失败 → `ONT_BUILD_DEPENDENCY_UNRESOLVED` / `ONT_COMPILED_DIGEST_MISMATCH`；
- 未评估/未发布 → `ASSET_VERSION_NOT_PUBLISHED`（与既有 RolePackage 生产组包门禁一致）；
- 可选 `compiledDigest` 必须等于冻结 digest → 否则 `ONT_ROLE_PACKAGE_DIGEST_MISMATCH`；
- Ontology compiled `toolRefs` 必须逐一绑定到本 RolePackage 的 Tool 精确版本（`ONT_TOOL_REF_UNBOUND`）；
- RolePackage 已有 BuildArtifact 时拒绝（`ONT_ROLE_PACKAGE_ALREADY_BUILT`，请新建版本）；
- 写入后重算 `content_digest = digestContent({assets, policies, evaluation})`，并把
  `{assetId, versionId, compiledDigest, schemaVersion}` 固定进 `assets.ontologies`。

### 6.2 BuildArtifact

**权威入口（P0-4b，生产原生）**：`POST /api/v1/build-artifacts`。

- RolePackage 声明了 `assets.ontologies` 时，`dependency_manifest` = `{ patch, ...下述依赖清单 }`，
  闭包校验失败即拒绝构建（`ONT_BUILD_CLOSURE_INVALID`）；
- 无 ontologies 时 `dependency_manifest` 仍为 `{ patch }`，`content_digest`/可复现构建判据与基线完全不变。

**兼容入口（P0-4 additive）**：`POST /api/v1/role-packages/:rolePackageId/ontology-build-artifacts`
（要求已声明 ontologies，直接创建 artifact；默认 compiler/runtime 为 `dsh-compiler-0.3.0` / `0.2.2-rc.1`。
原生入口沿用既有默认 `dsh-compiler-0.2.0` / `0.2.1-rc.2`，两者都可由请求覆盖。）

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
  > **Errata（2026-11-30，ADR-0020）**：若 RolePackage 同时声明 `assets.knowledge`，新构建进入
  > `eaagp.build-content-digest/v2`，`content_digest` 额外覆盖 `dependency_manifest.knowledge`
  > （精确 `assetId/assetVersionId/version/digest`）；仅有 ontology/tool、无 knowledge 的构建保持上述
  > 原语义逐字节不变。历史工件不重算、不重写，按自身 `contentDigestSchema` marker 选择 v1/v2 读取口径。
  > **Errata（2026-12-12，ADR-0024，待 Owner 批准）**：`assets.ontologies` 非空的新构建进入
  > `eaagp.build-content-digest/v3`，`content_digest` 额外覆盖 `dependency_manifest.ontologies` 的
  > 精确 `assetId/assetVersionId/version/compiledDigest`（按 `assetVersionId` 排序去重）。v3 工件必须且只能有
  > 一条 `@mfg/ontology-provider` patch 行；无投影时不得出现该行。历史 v1/v2 工件携带非空 `ontologies`
  > 不得 Ready（评估 `ontologyProjectionBound=false`；节点/adapter 部署拒绝），必须按 v3 重建；旧
  > `content_digest` 不改写。详见 [ADR-0024](../adr/0024-artifact-content-digest-ontology.md)。

**patch 注入（P0-7 / task-64）**：

- `assets.ontologies` 非空时，`patch` 在既有行（含 task-8 `artifact-skill-provider`）之后追加：
  `{ "id": "mfg-ontology-provider", "name": "@mfg/ontology-provider", "config": {} }`
  （与 SKILL provider 同模式；根目录由节点 `MFG_ONTOLOGY_DIR` 提供，**不写节点绝对路径**）；
- 该行参与 `content_digest`；v3 工件（有 ontologies）还额外覆盖 `dependency_manifest.ontologies` 的
  四字段精确投影：
  同一 RolePackage（含 ontologies）两次构建摘要相同；去掉或替换 ontologies 后摘要必须不同；
  节点 `artifactPayload()/digestOf()` 在 JSONB 键乱序后仍得到同一摘要（跨端一致）；
- 行内容只表达“挂载只读读取桥”，不含具体 ontology 版本/digest；具体版本/digest 由 v3 摘要、
  `dependency_manifest.ontologies + closureDigest` 与 ReleaseManifest 固定 → 不同 ontology 版本改变
  **content_digest**（patch 行本身不变）；
- **无 ontologies（缺省/空数组）时 patch 与 `content_digest` 逐字节不变**（回归测试按字节比较）；
- 节点 `runtimePatch()` 把 `@mfg/ontology-provider` 本地化为 `bundles/ontology-provider/index.js` 的
  file URL；bundle 缺失时节点部署 fail-closed（`local DSH plugin not found`）。

> 已知影响：task-64 之前构建的“含 ontologies”旧 Artifact 的 `content_digest` 不含 v3 投影；
> `runArtifactEvaluation` 用当前 compiler 按旧口径复算仍可 `reproducibleBuild=true`，但
> `ontologyProjectionBound=false` 使评估/激活失败，必须按 v3 重建（ADR-0024）。
> 处置：按新 compiler 重新构建（新 artifact），旧行保持不可变、不重写。

### 6.3 ReleaseManifest

入口：`POST /api/v1/releases/:releaseId/ontology-release-manifests`

- 复用既有 `issueReleaseManifest` 的全部门禁（release 状态、签发的 passed+digest 精确绑定评估、Ed25519 签名、256 KiB/512 上限、幂等）；
- 在其 body 上追加 `ONTOLOGY` Entry 并复算 `contentDigest`、重签；旧 ACTIVE 置 `SUPERSEDED`（不删除，保留审计链）；
- 幂等：当前 ACTIVE 已含 ONTOLOGY 且 digest/签名自洽 → 原样返回 `unchanged:true`；
- `entries` 仍按 `(type, ref)` 唯一；Entry 数量/大小上限沿用既有（256 KiB/512/256）。
- P0-4b 说明：该入口仍是 ONTOLOGY Entry 的**权威路径**；原生 `POST /api/v1/releases/:releaseId/release-manifests`
  受 §8.1(1) 偏差限制（`collectManifestEntries`/`USAGE_TYPE_TO_ENTRY` 在 `asset-production.ts`）。

### 6.4 API 权威性（P0-4b 接线后）

| 动作 | 权威路径（生产原生） | 兼容路径（P0-4 additive，保留） |
|---|---|---|
| Ontology 冻结/评估/类型快照 | `POST /api/v1/assets/:assetId/ontology-versions`、`POST /api/v1/ontology-versions/:versionId/evaluate`、`GET /api/v1/ontology-versions/:versionId/ontology-spec` | —（同一路由，已由 `src/index.ts` 注册） |
| RolePackage ontology 绑定 | `POST /api/v1/roles/:id/packages`（`assets.ontologies`，严格 `assetv...`/UUID） | `POST /api/v1/role-packages/:rolePackageId/ontology-bindings` |
| BuildArtifact 依赖清单 | `POST /api/v1/build-artifacts`（有 ontologies 时写 dependency_manifest） | `POST /api/v1/role-packages/:rolePackageId/ontology-build-artifacts` |
| ReleaseManifest ONTOLOGY Entry | `POST /api/v1/releases/:releaseId/ontology-release-manifests`（见 §8.1(1)） | 同（additive 包装，暂为权威） |
| loadReport ONTOLOGY 只读查询 | `GET /api/v1/sessions/:sessionId/ontology-loads` | —（同一路由） |

> 原生路径与兼容路径共享同一套校验/闭包语义；新集成方应使用原生路径。兼容路径不会在
> P0-4 契约内被移除，但不再新增能力（例如不负责写 `role_package_assets` 行）。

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
| `ONT_MANIFEST_ENTRY_INVALID` | 422 | ReleaseManifest 的 ONTOLOGY Entry 不能进入可消费 Release：精确版本未 PUBLISHED（在组包 409 之前拒绝，不落 `release_manifest` 行、不改旧 Digest），或已解析 Entry 身份不完整/非法（binder 对已解析版本字符串/摘要的校验：缺 `assetVersionId`、`version` 非不可变 `x.y.z` 或为 `latest`/`stable`、`digest` 非 `sha256:<64hex>`；请求中 `@latest` 等非精确引用在更早的精确依赖门即返回 `ONT_EXACT_DEPENDENCY_REQUIRED`，不经过本码）；SessionManifest 的 Entry 形状校验仍用 `MF_INVALID_ENTRY` |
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

P0-5b **不新增治理面错误码**：节点心跳的非法 capability 项被规范化丢弃（心跳保持 200，不因能力字段失败）；
provider 的读取失败码（`LOAD_ONTOLOGY_*` / `ONTOLOGY_PROVIDER_TARGET_INVALID`）只存在于节点/bundle 侧，
不进入 governance `TARGET_ERROR_CODES`。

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
2. **RolePackage / BuildArtifact 原生入口（P0-4b 已接线）**：`v1.ts` 的
   `POST /api/v1/roles/:id/packages` 已接受 `assets.ontologies`（严格 P0-3 `assetv...`/UUID），
   `POST /api/v1/build-artifacts` 已把 ontology + tool 精确版本/digest/executionMode 写进
   `dependency_manifest`。仅当组包**携带 ontologies** 时，四个既有数组才放宽为 P0-3 精确 ID
   （否则保持既有 `assetId@version` 语义）；无 ontologies 的组包/Build 行为与基线完全一致。
   兼容路由 §6.1/§6.2 保留。
3. **`registerOntologyDelivery` 生产注册（P0-4b 已完成）**：`src/index.ts` 抽出
   `buildGovernanceApp(pool, app?)`，生产入口与测试使用同一装配并注册全部 ontology delivery 路由；
   `main` 仍创建连接池、启动 Outbox Relay 与 `listen`。生产注册 smoke 见
   `governance/test/phase2-ontology-wiring.test.mjs`。
4. **资产评估口径**：既有 `runAssetEvaluation` 以 `digestContent(schema,deps,acl,source)` 为 `content_digest`，
   与 P0-3 `content_digest=compiledDigest` 不兼容；P0-4 提供 `POST /api/v1/ontology-versions/:versionId/evaluate`
   作为 Ontology 评估门（复用 `asset_evaluation_runs` 表，不新增评估语义）。
5. **`role_package_assets` 的 ONTOLOGY 行仍未写入（P0-4b 保留）**：`runArtifactEvaluation` 的
   `declaredAssetTotal` 只统计 `skills/tools/contexts/knowledge`；`collectManifestEntries` 的
   `USAGE_TYPE_TO_ENTRY` 也没有 `ontologies` 映射。把 ontologies 写成 `role_package_assets` 行会同时导致
   `CLOSURE_DECLARED_ASSETS_MISMATCH` 与 ReleaseManifest 基础签发 422 `MF_ENTRY_TYPE_UNSUPPORTED`。
   `asset-production.ts` 本卡禁止修改，因此原生与兼容入口都只把 ontology 固定进
   `role_package.assets.ontologies`（声明式）。**结果是 `declaredAssetTotal` 与 `role_package_assets` 行数
   天然一致（两者都排除 ontologies），产物评估闭包通过**；ontology 的正式依赖清单由
   BuildArtifact `dependency_manifest.ontologies` + `closureDigest` 承载。
   待 `asset-production.ts` 放开后，应一次性补：ONTOLOGY 行写入、`declaredAssetTotal` 的 ontologies 维度、
   `USAGE_TYPE_TO_ENTRY.ontologies = 'ONTOLOGY'`，并新增「行写入后闭包/Manifest 仍通过」的回归测试。
6. **P0-5b / P0-7：provider 与 BuildArtifact patch 接线（task-64 已补 compiler，宿主注册点仍缺）**：
   - `bundles/ontology-provider` 已交付；**DSH 当前没有 `ctx.ontologies` 服务**：插件在真实宿主中
     只会输出一次性诊断并 no-op；真实宿主注册仍 NOT DONE（不得伪造注册）。
   - `governance/src/compiler.ts` 已按 `assets.ontologies` 非空追加 `@mfg/ontology-provider` 行
     （task-64，§6.2），节点 `runtimePatch()` 会挂载 bundle；但宿主无注册点，所以该行目前只承载
     “准备挂载”语义，不产生宿主可见的 provider。
   - Agent 实际读取 Ontology 走 §2.4 方案 A（mission prompt 只读路径索引），**不依赖** DSH 宿主注册点；
     真机 DSH 会话内读取仍 NOT RUN。
   - `deploy/node-pkg/node-agent` 安装包快照未同步（`deploy/**` 不在授权范围），发版时需重新生成。
   - 节点 capability 事实源为 `node.capabilities`；历史节点默认 `[]`（未声明能力）。这会使
     “老节点 + `EAAGP_ONTOLOGY_DELIVERY=on`” 从 P0-4 的强制下发变为不下发（符合 P0-5 目标），
     运维如需临时强制可用调用方显式 `ontologyDelivery: true`（测试/灰度）或让节点升级后心跳上报。
7. **P0-7：含 ontologies 的旧 BuildArtifact 摘要不可复算（已接受）**：task-64 新增 provider patch 行
   后，`compileDshPackage()` 对同一“含 ontologies”RolePackage 会产出与旧行不同的 `content_digest`。
   已落库的旧 Artifact 行保持不可变；`runArtifactEvaluation` 复算旧行会 `reproducibleBuild=false`。
   处置：新构建一律走新 compiler（新 artifact），不 amend/重写旧行；P0-7 真机验收使用新构建。
   无 ontologies 的 Artifact 不受影响（patch/摘要逐字节不变）。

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

`governance/db/migration-v55-phase2-node-capabilities.sql`（P0-5b，登记于 `db/migrations.mjs`）：

- `ALTER TABLE node ADD COLUMN IF NOT EXISTS capabilities JSONB NOT NULL DEFAULT '[]'::jsonb;`（expand-only、可重入）；
- 历史节点不回填、不推断能力；`[]` 表示“行存在但未声明能力”，DELIV 按“已上报但未声明”处理
  （不下发 ONTOLOGY，即使 `EAAGP_ONTOLOGY_DELIVERY=on`）；仅当资源→节点映射不可解析时才回退 env；
- 回滚：停用按节点 gate（回退 env）后可删除该列；不影响既有资产/Manifest/会话。

---

## 10. NOT RUN / 边界（P0-4 / P0-4b / P0-5b / P0-7 task-64）

- 未连接 ERP/MCP，未执行任何 ERP 查询/状态变更；P0-7 Q1~Q3 仍待 Human 确认；生产写 NOT RUN。
- P0-5 节点侧 ONTOLOGY ARTIFACT 装载/校验/落盘/loadReport 与 provider 读取已实现并有单元测试；
  **真机端到端（治理面下发 → 节点落盘 → DSH provider/Agent 读取 → 真实任务使用）NOT RUN（需窗口）**。
- P0-7 方案 A 已由本地/mock e2e 覆盖（BuildArtifact patch → 节点装载落盘 → prompt 可读路径 →
  按 path 读文件并复算 digest → provider/Agent 两通道一致），但**真实 DSH 会话内 Agent 按 path
  读取 Ontology 并用于齐套检查 NOT RUN**（需节点窗口；沙箱只读范围以静态证据 + 单测说明）。
- provider 真实注册点 NOT RUN：DSH 无 `ctx.ontologies` 服务；bundle 只能诊断并 no-op（§2.3 / §8.1(6)）。
- BuildArtifact patch 已注入 provider 行（task-64）；`deploy/node-pkg` 安装包快照仍未同步，发版需重新生成。
- P0-5b capability gate 已实现（heartbeat `capabilities` → `node.capabilities` → SessionManifest gate），
  但真实治理面 + 真实节点心跳的联调 NOT RUN；测试使用假 Pool / 纯函数夹具，不代表生产验收。
- 未做 console UI（P0-6）。
- 未把 P0-3 正式 JSON Schema 写入 Registry（见 §9）。
- 未改 `src/asset-production.ts`；ONTOLOGY `role_package_assets` 行写入按 §8.1(5) 延后（未做）。
- P0-4b 已改 `src/index.ts`（生产注册 + `buildGovernanceApp`）与 `src/v1.ts`（RolePackage/Build 原生集成）。
- 生产环境真实部署/灰度、真实 ERP 工具执行 NOT RUN（本卡不部署、不 push）。
- 测试证据：`governance/test/phase2-ontology-delivery*.test.mjs`（E2E/负向/gate/loadReport/事务回滚）、
  `governance/test/phase2-ontology-wiring.test.mjs`（生产注册 smoke / HTTP 端到端 / 无 ontologies 基线 / 闭包）、
  `governance/test/phase2-ontology-node-capability.test.mjs`（P0-5b capability 规范化/gate/心跳落库/资源映射）、
  `governance/test/p07-ontology-provider-patch.test.mjs`（patch 注入/摘要参与/无 ontologies 字节不变/runtimePatch 本地化）、
  `governance/test/p07-ontology-agent-read.test.mjs`（方案 A 本地 e2e：装载→prompt path→Agent 读→digest 一致 / fail-closed）、
  `bundles/ontology-provider/test/provider.test.mjs`（provider 读取/fail-closed/注册点 no-op）、
  `node-agent/test/ontology-*.test.mjs`（节点消费/provider/capability 上报/Agent 可读索引）。
