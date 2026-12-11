# P1 契约勘误决议（D1–D4：providerRef / freeze 幂等 / Context Studio PDP / validate）

- 状态：**ACCEPTED（Architect 决议；P1-11）**
- 版本：v1.0（2026-11-25，P1-11 初版）
- 决议日期：2026-11-25
- 归属：ASSET（资产生产）+ DELIV（Manifest）+ KCX（Provider）+ SEC（PDP）
- 适用范围：P1（Tool / Knowledge / Context）；不改变 P0 已冻结语义，P0-3 Ontology 先例继续有效
- 触发依据：
  - [`PHASE2-P1-资产契约兼容性-QA-记录-2026-11-25.md`](../PHASE2-P1-资产契约兼容性-QA-记录-2026-11-25.md) §3 S8、§4.2 MEDIUM-1～4、§5 放行条件 3–5
  - [`.tasks/approved/EAAGP-PHASE2-P1/task-order.md`](../../.tasks/approved/EAAGP-PHASE2-P1/task-order.md) §10「放行：P1-10 接线 + 提交 409 映射 + Architect errata + 追认 PDP 变化 + 干净树复跑」
- 被勘误契约：
  - [`phase2-p1-asset-unified-contract.md`](./phase2-p1-asset-unified-contract.md)（§2 / §5.1 / §7 / §8 / §9）
  - [`phase2-p1-manifest-knowledge-context.md`](./phase2-p1-manifest-knowledge-context.md)（§1 / §4.6 / §9）
  - 实施注记：[`phase2-p1-context-implementation-notes.md`](./phase2-p1-context-implementation-notes.md)、[`phase2-p1-manifest-knowledge-context-implementation-notes.md`](./phase2-p1-manifest-knowledge-context-implementation-notes.md)
- 决议性质：**契约勘误（Errata）**。本文件与上述契约正文同时生效；两者冲突时以本文件的决议为准。

> 一句话：把 QA 发现的 4 处「契约内部歧义 / 实现与契约口径不一致」一次性冻结为可执行口径；其中 D1 已同步实现与测试，D2/D4 是口径冻结（实现分别由 O-03 提交与 P1-10 接线），D3 是安全行为追认与使用方约束。

**为什么不新增 ADR**：D1/D2/D4 是对既有契约的勘误与目标口径冻结（不引入新的架构选择）；D3 的架构决策已由 ADR-0019 决策 2/6（Studio 是调试入口、Agent 运行走 Runtime Resolve、PDP 无基线放行）与 ADR-0016 覆盖，本次只是追认实现与契约的执行口径。按 ADR 不可变约定，不改写旧 ADR 正文，也不为纯勘误新增 ADR。

---

## 0. 决议摘要

| ID | 议题 | 决议 | 实现归属 | 本卡动作 |
|---|---|---|---|---|
| **D1** | `providerRef` 正则与契约示例矛盾 | **允许点**。`providerRef` 是独立必填字段，全量正则 `^[a-z0-9][a-z0-9._-]{0,127}@[0-9]+\.[0-9]+\.[0-9]+$`；版本部分仍必须三段式 | P1-4/P1-5 实现（本卡同步 3 处正则常量与测试） | **已改实现 + 测试** |
| **D2** | freeze「同内容幂等」与 409 行为不符 | **冻结为 409**：任何已存在版本的重复 freeze（同内容或异内容）→ `409 ASSET_VERSION_ALREADY_EXISTS`，不覆盖、不返回既有版本；与 P0-3 Ontology 先例一致 | O-03 所有者提交 `asset-production.ts` 409 映射（本卡禁止改该文件） | **仅改契约 / 错误码表** |
| **D3** | Context Studio `check-access`/`resolve` 总是过 PDP | **追认**：Studio 调试入口始终求值 PDP（`context.resolve`），不设管理员基线放行；未种子 policy 即 403 | P1-4 已实现；P1-9 console 按 §3.4 清单适配 | **契约记录 + P1-9 确认清单** |
| **D4** | `validate` 返回 `skeleton:true` 且 v58 schema 宽松 | **冻结目标口径**：knowledge/context `validate` 必须 `skeleton:false` + 专用 validator + 严格 schema（`additionalProperties:false`、必填字段完整） | **P1-10** | **契约冻结 + 验收清单** |

四条决议的共同约束：**不放宽任何安全边界、不引入隐式放行、不让「文档示例」与「可执行校验」继续分叉。**

---

## 1. D1 — `providerRef` 统一口径（允许点，独立必填）

### 1.1 决议

`providerRef` 统一为：

```text
providerRef = <name> @ <major>.<minor>.<patch>
name        = ^[a-z0-9][a-z0-9._-]{0,127}$
full        = ^[a-z0-9][a-z0-9._-]{0,127}@[0-9]+\.[0-9]+\.[0-9]+$
```

- **独立必填**：`providerRef` 不从 `assetId`、provider id、`assetVersionId` 派生；注册/绑定/Manifest Entry 必须显式提供。
- **允许点**：`name` 可含 `.`、`_`、`-`，因此契约 §1.2 示例 `cp.mfg-order-context@1.2.0` 合法，并与 P0 Studio provider id 形状（`cp.<...>`）自然对齐。
- **仍不允许**：大写、空格、`@` 出现在 name 中、非三段式版本、`*` / `%` / `/` 等通配或路径字符。
- **版本一致性**：
  - CONTEXT：`providerRef` 的版本部分必须与绑定 `asset_version.version` 逐字相等（既有 `CONTEXT_PROVIDER_REF_MISMATCH`，409，不变）；
  - KNOWLEDGE：`providerRef` 是 Index Build 的 provider/engine 标识，必须与 build 记录逐字一致（既有行为不变）；
  - Manifest：Entry 的 `providerRef` 必须与已签名事实（build 记录 / provider 绑定）一致（P4/P9，不变）。

### 1.2 依据

1. QA `[C4]` 实测 `cp.qa-dotted@1.0.0` → 422 `MF_PROVIDER_REF_INVALID`，而契约 §1.2/§5.1 示例为 `cp.mfg-order-context@1.2.0`，文档与实现自相矛盾（MEDIUM-2）。
2. P0 Studio provider id 允许点（`CONTEXT_PROVIDER_ID_PATTERN = ^cp\.[a-z0-9][a-z0-9.-]{1,120}$`）；若 providerRef 禁止点，运维必须为同一 provider 维护第二套「去点」命名，且无法复用契约示例。
3. **选择放宽而非禁止点**：新正则是旧正则的严格超集——历史 `ragflow-provider@1.0.0`、`mfg-order-context@1.2.0` 等仍合法，历史 `asset_version.schema.providerRef`、`context_provider_definitions.provider_ref`、已签发 Manifest 全部无需迁移；选择禁止点则要改契约示例与所有使用方文档，且会让 P0 provider id 与 providerRef 永久异构。
4. **安全**：`providerRef` 被用作 PDP resource 后缀（`context-provider:<providerRef>`），PDP 以 `resource LIKE replace(resource,'*','%')` 匹配策略；新正则排除 `*` / `%`，不会扩大策略匹配面。唯一 `@` 分隔也保证 `<name>` / `<version>` 无歧义。

### 1.3 实现与测试变更（本卡）

| 文件 | 变更 |
|---|---|
| `governance/src/context/context-provider-contract.ts` | `CONTEXT_PROVIDER_REF_PATTERN` 放宽；`assertProviderRef` 错误信息同步 |
| `governance/src/delivery/session-manifest.ts` | `MANIFEST_PROVIDER_REF_PATTERN` 放宽；错误信息说明 name 字符集 |
| `governance/src/knowledge/knowledge-contract.ts` | `KNOWLEDGE_PROVIDER_REF_PATTERN` 放宽 |
| `governance/src/knowledge/index-build-service.ts` | `normalizeProviderRef` 错误信息同步（正则本身复用常量） |
| `governance/test/p1-manifest-knowledge-context.test.mjs` | MF-05 增加：`cp.mfg-order-context@1.2.0` 通过；`...@1.2` 仍 422 |
| `governance/test/p1-context-provider.test.mjs` | 新增：dotted providerRef 全链注册/绑定/describe 回显/评估通过 |
| `governance/test/p1-knowledge-index-build.test.mjs` | 新增：dotted providerRef 通过 `normalizeProviderRef`；非三段式/大写仍拒绝 |

**未改**：`asset-production.ts`、`v1.ts`、`index.ts`、`TARGET_ERROR_CODES`、数据库 schema/迁移。本决议不新增字段、不改表、不做数据回填。

### 1.4 错误与拒绝路径（不变）

- 格式非法 → `422 MF_PROVIDER_REF_INVALID`（Manifest 校验；context 注册/绑定；knowledge build）。
- providerRef 与绑定版本声明不一致 → `409 CONTEXT_PROVIDER_REF_MISMATCH`（context）。
- Manifest 的 providerRef 与 build/provider 事实不一致 → 既有 `RT_ENTRY_VERSION_MISMATCH` / `KNOWLEDGE_PROVIDER_REF_MISMATCH`。

---

## 2. D2 — freeze 幂等决议（重复 freeze 一律 409）

### 2.1 决议

`asset_version` 是**只创建一次**的不可变事实：

| 场景 | 决议 | HTTP / 码 |
|---|---|---|
| 新 `assetId@version` | 正常冻结 | 200 |
| 已存在 `assetId@version`，内容**相同** | **拒绝**，不返回既有版本 | `409 ASSET_VERSION_ALREADY_EXISTS` |
| 已存在 `assetId@version`，内容**不同** | **拒绝**，不覆盖 | `409 ASSET_VERSION_ALREADY_EXISTS` |
| 需要新内容 | 必须显式使用新版本号 | 200（新版本） |

- 契约 §7 第 2 项原措辞「重复 freeze 同内容幂等、异内容 409」**作废**，统一为「重复 freeze → 409」。
- 这里的「幂等」只保留**状态语义**：重复请求永不产生第二次写入、不产生部分行、不改变既有行，响应稳定可重放；**不**表示「同内容返回 2xx 既有版本」。
- 客户端收敛方式（唯一推荐）：收到 409 后 `GET /api/v1/asset-versions/<assetId@version>`，比对 `content_digest`；一致则视为「本就已冻结」，不一致则说明是覆盖企图，必须改用新版本号。

### 2.2 依据

1. **P0-3 Ontology 先例（权威）**：[`phase2-ontology-artifact-delivery.md`](./phase2-ontology-artifact-delivery.md) §3 冻结语义第 8 条「已存在的版本 → 409 `ASSET_VERSION_ALREADY_EXISTS`（不可变）」。
2. **不可变语义**：若同内容返回既有版本，则「同 id 异内容」与「同 id 同内容」必须在写前读库区分；并发下存在 TOCTOU 窗口，且会把「覆盖企图」伪装成成功，弱化不可变承诺。
3. **现有测试已按 409 建模**：`p1-tool-asset-v2`（重复 freeze → 409）、`p1-knowledge-asset`（重复 freeze → 409、v1 行字节不变）、未跟踪的 `asset-version-freeze-conflict.test.mjs`。改契约措辞与测试一致，风险最低。
4. **P0/工具/知识/上下文统一**：四类资产共用 `freezeAssetVersion`，不允许按类型分叉幂等语义。

### 2.3 错误码与文档

- [`phase2-p1-asset-unified-contract.md`](./phase2-p1-asset-unified-contract.md) §8 增补 `ASSET_VERSION_ALREADY_EXISTS`（409，域内码，不进入 `TARGET_ERROR_CODES`）。
- [`phase2-p1-asset-unified-contract.md`](./phase2-p1-asset-unified-contract.md) §7 第 2 项、§9 AC-CT-08 同步。
- **实现归属 / BLOCKER-2**：QA 已证实 HEAD `1924f35`（及 `6c89992`）的 `asset-production.ts` 不含该 409 映射；工作区未提交 diff 才提供 409。按本卡硬约束，**Architect 不得修改 `asset-production.ts`（O-03 所有权、工作区 dirty）**。因此：
  - 本决议只冻结口径，不声称 HEAD 已满足；
  - O-03 所有者必须提交 `asset-production.ts` 的 409 映射（含 23505 并发捕获）并清理 `asset-version-freeze-conflict.test.mjs` 的归属；
  - 干净 tree 上复跑 `p1-tool-asset-v2` / `p1-knowledge-asset` / `asset-version-freeze-conflict` 后，BLOCKER-2 才可关闭。
- 本决议**不改变** Knowledge Index Build 的幂等语义（§4.4 同 spec 幂等返回同一 `indexBuildId` 仍有效）——那是派生投影，不是 AssetVersion 冻结。

---

## 3. D3 — Context Studio PDP 行为追认（总是求值 PDP）

### 3.1 决议

- `POST /api/v1/context-providers/:id/check-access` 与 `.../resolve` 是 Studio/调试入口（ADR-0019 决策 6），**每一次**都求值 PDP：
  - `action = context.resolve`
  - `resource = context-provider:<providerRef>`（未绑定历史 provider 退化为 provider id，不伪造 providerRef）
  - `data_scope = 资产租户`
  - **不启用 Decision 缓存**，每次落 `authorization_decisions`（PERMIT 与 DENY 都落）。
- **不设管理员基线放行**：无匹配 allow policy → `403 CONTEXT_RESOLVE_DENIED`（默认拒绝）。
- 行为变化追认：P0 时代未种子 policy 的 Studio 调用可返回 200，现在会 403。这是**有意的安全收紧**，不是缺陷；历史租户必须显式回填 policy 后才能继续使用 Studio 的 check-access/resolve。
- `describe` **不受影响**（不返回内容、不触达外部系统）；`GET /api/v1/context-providers` 列表不受影响。
- Studio 路由**不是** Agent 运行授权路径：Agent 运行必须走 `POST /api/v1/runtime/resolve`（RIT + Manifest Entry + PDP + 审计）。Studio 的 PERMIT 不能作为运行授权证据。

### 3.2 依据

1. ADR-0019 决策 2/6：Provider 声明必须资产化；Studio resolve 是调试入口，Agent 运行必须走 Runtime Resolve；不得用 Studio 绕过会话授权。
2. P0 既定 PDP 语义：显式 deny 优先、无匹配默认拒绝、没有「管理员基线放行」（[`p1-context-provider.test.mjs`](../../governance/test/p1-context-provider.test.mjs) 已覆盖无 policy → 403 + DENY 行）。
3. QA 已实测该行为（MEDIUM-3），且 P1-4 实施注记 §8-3 已如实披露待追认。

### 3.3 历史租户回填（显式、可审计）

回填**不放进自动迁移**（避免把「未授权」静默变成「已授权」）。按租户/角色/用户显式写入：

```sql
-- 示例：为 Studio 使用角色 studio.context-runner 授予某 provider 的解析权
INSERT INTO policy (subject, resource, action, data_scope, effect)
VALUES ('studio.context-runner',
        'context-provider:cp.mfg-order-context@1.2.0',
        'context.resolve',
        '<tenantId>',
        'allow');
```

规则：

- `subject` 取 Studio 调用者 `principal.roles` 中的角色（human JWT 路径只按角色匹配）；运行侧（RIT）可按 runtime subject 授权，但 Studio 不适用。
- 资源可写精确 `context-provider:<providerRef>`，或受控通配 `context-provider:*`；不得用 `%`/`*` 扩大越权面（providerRef 正则已排除通配符）。
- `data_scope` 必须是租户；`effect='allow'`；需要拒绝时优先写显式 `deny`（deny 优先不变）。
- 回填/回滚均需审计（谁授予、为何、tenant/provider 范围）；回滚：删除对应 policy 行即可，不删历史 decision 行。

### 3.4 P1-9 console 使用方确认清单（必须逐项确认并留证）

| # | 检查 | 现状 / 要求 | P1-9 动作 |
|---|---|---|---|
| 1 | `ContextStudio` 调用面 | `console/src/components/platform/ContextStudio.tsx` 调 `describe`、`check-access`、`resolve` | 确认三条路径都存在；`create` 仍只传 provider 基础字段 |
| 2 | principal 来源 | Studio 调用只传 `{ principal }`（无 session/task/grant），走纯 PDP + Provider ACL 调试语义 | 确认不伪造 principal、不依赖 `AUTH_DISABLED`；生产/演示必须由服务端 `req.auth` 构造 |
| 3 | 403 呈现 | 未种子 policy 时 check-access/resolve 返回 403 `CONTEXT_RESOLVE_DENIED`（含 `decisionId`） | UI 必须显示「未授权 + decisionId + 配置指引」，不得崩溃或静默重试 |
| 4 | 历史 provider | 未绑定资产的历史 provider：`resolve` 受 409 `CONTEXT_PROVIDER_ASSET_UNBOUND` 约束；`check-access` 在 Session 语义（含 `sessionId/taskId/grantId`）下同样 409；`describe` 仍可读 | UI 区分「未绑定」与「未授权」，引导 `bind-asset` |
| 5 | 新建 provider 资产化 | 当前 console 创建表单**未**传 `assetId/assetVersion/providerRef` → 创建的是未绑定 provider，新 Session 不可引用 | P1-9 如需演示标准路径，表单必须补资产化字段（或改为绑定已有 context 资产版本） |
| 6 | 运行路径区分 | Studio resolve ≠ `POST /api/v1/runtime/resolve` | 场景 A/B 演示必须用 Runtime Resolve（RIT + Session Manifest）；不得拿 Studio 结果当端到端证据 |
| 7 | policy 种子 | 演示租户需为 `context.resolve` + providerRef 显式种子 | 在演示脚本/种子数据中提供，并记录 tenant/provider/role |
| 8 | 测试 | 现有 `p1-context-provider` 已覆盖无 policy 403 / 有 policy 200 / 未绑定 fail-closed | P1-9 增加 UI 层确认（或注明 UI NOT RUN） |

> 结论：Studio 的 PDP 收紧是**追认的安全基线**；P1-9 不得以「调试方便」为由恢复隐式放行，也不得把 Studio resolve 当作运行链路验收。

---

## 4. D4 — validate / schema 目标口径（P1-10 实现）

### 4.1 决议（冻结目标，不改变当前 HEAD 事实）

`POST /api/v1/asset-types/{knowledge,context}/validate` 必须满足：

1. **`skeleton:false`**：必须进入专用校验分支，不得走 `structuralValidate` 兜底、不得返回 `skeleton:true`。
2. **validatorId 与注册一致**：
   - knowledge → `eaagp.knowledge-validation/v2`
   - context → `eaagp.context-validation/v1`
3. **响应形状**与既有 tool/mcp/ontology 同构：
   - 成功：`{ code, schemaVersion, validatorId, valid:true, diagnostics:[], contentDigest, skeleton:false }`（类型专属 additive 字段允许）；
   - 失败：`422 ASSET_TYPE_CONTENT_INVALID`，`details = { ...同上响应, valid:false, domainCode, diagnostics[] }`；`domainCode` 取专用校验器的域内码（如 `KNOWLEDGE_*` / `CONTEXT_PROVIDER_DECLARATION_INVALID`）。
4. **严格 JSON Schema**（`asset_type_schema` 登记行必须与契约 §2.1「正式 JSON Schema」一致）：
   - 顶层 `additionalProperties:false`；必填字段完整；`x-p02-skeleton:false`；`validatorId` 与行一致；
   - knowledge `eaagp.knowledge/v2` 必填：`schemaVersion, description, sourceSnapshot, documentManifest, parser, chunking, acl, retrieval, required`；`documentManifest` 至少 `artifactId, artifactDigest`；不得内联正文/chunk/向量；
   - context `eaagp.context/v1` 必填：`schemaVersion, provider, providerRef, delivery, required, accessScope`；`provider` 必填 `providerId, providerRef, sourceKind, supportedScopes, freshnessSeconds, authRequirements, config, sections`；`providerRef` 采用 D1 正则；`delivery='REFERENCE'`；
   - 注意：`additionalProperties:false` 是**目标**；当前 v58 的 knowledge/context 行仍是 `additionalProperties:true`（QA MEDIUM-4 事实），P1-10 必须纠正。

### 4.2 为什么必须纠 schema，而不只是接线

- 契约 §2.1 明文要求 `skeleton:false` 的**正式** JSON Schema；`additionalProperties:true` + knowledge 仅 2 个必填字段，等于把类型内容退化为「任意 JSON」，与「正式 schema」不符。
- 即使 validate 端点改为调用专用校验器，注册表里的 schema 仍是审核/工具链的机器可读契约；两者必须一致，否则第三方按 schema 生成的输入会被运行时拒绝（或反之）。
- 专用校验器的严格度已经是事实：`normalizeKnowledgeContent` 拒绝未知顶层键与禁止字段；`normalizeProviderDeclaration` 校验 provider 声明。schema 必须与这些规则对齐。

### 4.3 P1-10 实现约束

| 项 | 约束 |
|---|---|
| 接线点 | `governance/src/asset-type-registry.ts` 的 `validateAssetTypeContent` 增加 knowledge/context 分支（当前只有 ontology/tool/mcp-server） |
| knowledge 校验器 | 复用 `governance/src/knowledge/knowledge-contract.ts` 的 `normalizeKnowledgeContent`（+ 可复算字段）；不新建第二套规则 |
| context 校验器 | 复用 `governance/src/context/context-provider-contract.ts` 的 `normalizeProviderDeclaration` / `buildContextProviderContent` 与 `context-provider-version.ts` 的 `evaluateContextProviderContract` 的结构检查；不触达外部系统 |
| schema 纠正 | 新增 additive migration（建议 v63+）对 `asset_type_schema('knowledge','eaagp.knowledge/v2')` 与 `('context','eaagp.context/v1')` 做**同版本一次性收紧**（`UPDATE ... WHERE validator_id=...`），并在迁移注释登记前值；P1 发布后同一 `(type, version)` 恢复只读 |
| 禁止 | 不改 `asset-production.ts` / `v1.ts` / `index.ts` / `TARGET_ERROR_CODES`；不把 validate 变成写库或触发评估；不引入第三方 schema 库 |
| 测试 | 新增/扩展：knowledge 合法内容 → `valid:true,skeleton:false`；未知键/缺必填 → 422 + `domainCode`；context 合法 → 同上；dotted providerRef → 通过；非法 providerRef → 422；`skeleton:true` 断言不得出现 |

### 4.4 P1-10 验收用例（建议编号）

- **AC-VAL-01**：`POST /asset-types/knowledge/validate` 传合法 `eaagp.knowledge/v2` 内容 → 200，`validatorId='eaagp.knowledge-validation/v2'`、`valid:true`、`skeleton:false`、`contentDigest` 等于冻结时将写入的 digest。
- **AC-VAL-02**：knowledge 内容含未知顶层键 / 缺 `description` / 缺 `documentManifest.artifactDigest` → 422 `ASSET_TYPE_CONTENT_INVALID`，`details.domainCode` 为 knowledge 域内码，`details.skeleton:false`。
- **AC-VAL-03**：`POST /asset-types/context/validate` 传合法 `eaagp.context/v1` 内容（含 `cp.mfg-order-context@1.2.0`）→ 200，`validatorId='eaagp.context-validation/v1'`、`skeleton:false`。
- **AC-VAL-04**：context 非法（`providerRef` 格式错、`delivery≠REFERENCE`、`provider.providerRef≠providerRef`、明文 secret 键）→ 422 + 对应 `domainCode`。
- **AC-VAL-05**：注册表回读 `asset_type_schema`：两行均 `additionalProperties:false`、`x-p02-skeleton:false`、必填字段齐全；迁移可重入。

---

## 5. 兼容性与影响

| 维度 | 影响 |
|---|---|
| 历史 providerRef / Manifest | **无破坏**：新正则是旧正则超集；历史 `providerRef`、`context_provider_definitions.provider_ref`、已签发 Manifest 均不变 |
| freeze 行为 | 与 P0-3 一致；HEAD 未提交的 409 映射需由 O-03 提交后才与契约一致（BLOCKER-2 仍开放） |
| Studio 调试 | **行为变化**（未种子 policy 由 200 → 403）；已追认，历史租户需 §3.3 回填 |
| validate | 当前 HEAD 仍 `skeleton:true` + 宽松 schema；本决议只冻结目标，P1-10 落地前 QA 该项继续记 NOT PASS |
| 数据库 | D1/D2/D3 无迁移；D4 由 P1-10 追加 additive migration 纠正 P1 schema 行 |
| 安全边界 | 无放宽：PDP deny 优先/默认拒绝、providerRef 禁通配、freeze 不可变、validate 不替代 freeze/evaluation |

> **残留文档（不在本卡可改目录，需对应所有者同步）**：`docs/api/p1-4-context-provider-api.md`（§ 字段表仍写旧正则 `^[a-z][a-z0-9-]{1,63}@...`）与 `docs/ops/p1-4-context-provider-runbook.md`（仍写「name 不含点」）需在 API/运维文档维护时同步为新口径。QA 记录（`docs/PHASE2-P1-资产契约兼容性-QA-记录-2026-11-25.md`）是历史证据，不回改。

---

## 6. 本轮验证（实际执行）

```powershell
$node = "C:\Program Files\nodejs\node.exe"
cd "E:\work\deepseek harness\governance"

# 类型检查
& $node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit      # exit 0

# 受影响套件（逐个串行，embedded postgres）
& $node --import tsx --test --test-concurrency=1 test/p1-manifest-knowledge-context.test.mjs  # 18/18
& $node --import tsx --test --test-concurrency=1 test/p1-context-provider.test.mjs           # 12/12
& $node --import tsx --test --test-concurrency=1 test/p1-knowledge-index-build.test.mjs      # 16/16
```

证据：上述三套均 `pass = tests`、`fail=0`、exit 0；新增 dotted providerRef 用例通过。

**NOT RUN**：`npm test` 全量；干净 HEAD tree 上的 freeze 409 复跑（依赖 O-03 提交）；P1-10 validate 实现（不属于本卡）；P1-9 浏览器/console 联调；真实 RAGFlow/ContextForge/QMS/ERP；部署。

---

## 7. 后续卡约束（交接）

- **P1-10**：按 §4 实现 validate 严格化；完成后 QA 复验 MEDIUM-4，`skeleton:true` 必须不再出现。
- **P1-9**：按 §3.4 确认 console 行为；不得绕过 PDP；场景 A/B 必须走 Runtime Resolve；演示租户 policy 显式种子。
- **O-03 / `asset-production.ts` 所有者**：提交 409 映射与并发 23505 捕获；关闭 BLOCKER-2；同时关闭 BLOCKER-1（KB/MEMORY 映射与 build-artifact knowledge/contexts 桶）。
- **QA 复验**：干净 tree 上串行重跑；D1 关注 dotted providerRef 正向用例；D2 关注同内容重复 freeze → 409 且旧行不变；D3 关注无 policy 403 / 有 policy 200；D4 关注 `skeleton:false`、`additionalProperties:false`。

---

## 8. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-25 | P1-11 初版：D1 providerRef 允许点（实现+测试）；D2 freeze 重复 → 409（契约+错误码）；D3 Context Studio PDP 追认 + P1-9 确认清单；D4 validate/schema 目标冻结（P1-10）。 |
