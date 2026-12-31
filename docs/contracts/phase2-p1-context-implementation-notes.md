# P1-4 Context Provider 契约实施注记（资产化 + 治理 API + Provider 实现 mock）

- 状态：**IMPLEMENTED（P1-4；mock 全链；真实 RAGFlow / ContextForge NOT RUN）**
- 日期：2026-11-25
- 归属：KCX（Provider 治理）+ ASSET（资产/版本/权限/审计）+ SEC（PDP）
- 依据（FROZEN 输入）：
  - [`phase2-p1-manifest-knowledge-context.md`](./phase2-p1-manifest-knowledge-context.md)（Entry 字段 / CONTEXT 生产者映射 / Runtime Resolve 检查点）
  - [`phase2-p1-asset-unified-contract.md`](./phase2-p1-asset-unified-contract.md)（C1 / C3；§5.1 派生投影约束 / §6 迁移）
  - [`../adr/0019-context-provider-vs-context-forge.md`](../adr/0019-context-provider-vs-context-forge.md)（治理必做、ContextForge 可选）
  - [`phase2-p1-knowledge-implementation-notes.md`](./phase2-p1-knowledge-implementation-notes.md)（同口径 digest 对齐先例）
- 实现基线：
  - `governance/db/migration-v62-p1-context-provider-assets.sql`（v62，expand-only）
  - `governance/src/context/context-provider-contract.ts`、`context-provider-version.ts`
  - `governance/src/context/context-access.ts`、`context-ragflow-provider.ts`、`context-forge-adapter.ts`
  - `governance/src/context-studio.ts`、`context-service.ts`
- 测试：`governance/test/p1-context-provider.test.mjs`、`p1-context-acl-merge.test.mjs`、`p1-context-forge-adapter.test.mjs`，夹具 `p1-context-fixtures.mjs`
- 运行手册：[`../ops/p1-4-context-provider-runbook.md`](../ops/p1-4-context-provider-runbook.md)
- API 说明：[`../api/p1-4-context-provider-api.md`](../api/p1-4-context-provider-api.md)

> 本文是**实施注记**，不修改契约。与契约/ADR 的偏差集中在 §8，需 Architect / P1-5 / P1-9 复核后收口。

## 1. 落地位置（复用 Asset V2，不新建体系）

| 契约对象 | 落地 | 说明 |
|---|---|---|
| Context Provider 声明资产 | `asset_definition`（`kind/canonical_kind/asset_type_code='context'`） | 复用 `POST /api/v1/assets` 同一服务 `createAssetDefinition`；本卡只在服务层调用，不新增资产创建 API。 |
| Provider 声明版本 | `asset_version`（`type_schema_version='eaagp.context/v1'`） | 不可变内容事实；`content_digest` = provider 声明 canonical JSON digest（§5.3）；`schema` 承载 `eaagp.context/v1`。 |
| Provider 契约评估 | `asset_evaluation_runs` | 真实执行 `context.provider-contract/1` 确定性校验（结构/摘要复算/租户 scope/无明文秘密），不是伪造 passed。 |
| 生命周期 | `asset_lifecycle_event` + `asset_version.lifecycle_state` | 复用 P0-2 权威状态机：`FROZEN → EVALUATED → PUBLISHED`。 |
| 运行时注册投影 | `context_provider_definitions` + v62 四列 | `asset_id / asset_version_id / provider_ref / delivery`；定义不再拥有独立身份（ADR-0019 决策 2）。 |
| 使用/授权证据 | `authorization_decisions` | 每次 `check-access` / `resolve` 的 PDP 求值（PERMIT 与 DENY）都落一行，含 session/task/grant/provider 上下文。 |

不新建：`context_asset` / `context_asset_version` / 第二套 digest / 独立发布状态机（契约 §4 禁止项）。

## 2. v62 迁移（expand-only）

文件：`governance/db/migration-v62-p1-context-provider-assets.sql`，已登记 `governance/db/migrations.mjs`（位于 v61 之后）。

### 2.1 变更内容

```text
ALTER TABLE context_provider_definitions ADD COLUMN IF NOT EXISTS asset_id TEXT;
ALTER TABLE context_provider_definitions ADD COLUMN IF NOT EXISTS asset_version_id TEXT;
ALTER TABLE context_provider_definitions ADD COLUMN IF NOT EXISTS provider_ref TEXT;
ALTER TABLE context_provider_definitions ADD COLUMN IF NOT EXISTS delivery TEXT;
-- source_kind 允许值追加 ragflow-index（既有 request-facts / knowledge-snapshot 语义不变）
DROP CONSTRAINT IF EXISTS context_provider_definitions_source_kind_check → ADD CHECK (…,'ragflow-index')
CREATE INDEX  idx_context_provider_definitions_asset            (asset_id)
CREATE UNIQUE uq_context_provider_definitions_asset_version     (asset_version_id) WHERE NOT NULL
CREATE UNIQUE uq_context_provider_definitions_provider_ref      (provider_ref)      WHERE NOT NULL
```

特性：

- **只追加**：不修改既有列类型/默认值/语义；历史行四列为 `NULL`。
- **可重入**：`ADD COLUMN IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` / `DROP CONSTRAINT IF EXISTS` 后重建 CHECK；测试对同一文件连续应用 3 次验证。
- **历史回填策略（显式、不自动）**：迁移**不回填**。历史 provider 只有运行时注册行，没有对应的 context 声明；自动编造 `asset_id/asset_version_id/provider_ref` 会把「未声明」伪装成「已声明」，违反 fail-closed。回填入口是治理 API：`POST /api/v1/context-providers/:id/bind-asset`（建资产→版本→冻结→评估→发布→回填四列）。
- **回滚**：停用 P1-4 路由后 `DROP INDEX` + `DROP COLUMN`（文件末尾注释给出完整语句）；已发布 Manifest 与 `authorization_decisions` / `asset_lifecycle_event` / `asset_evaluation_runs` 保留，审计事实不随功能回滚删除。

## 3. Provider 资产化流水线

实现：`governance/src/context/context-provider-version.ts`。

```text
POST /api/v1/context-providers（带 assetId/assetVersion/providerRef）
  1. ensureContextAsset        复用 createAssetDefinition（kind=context，租户来自认证/显式 tenantId）
  2. freezeContextProviderVersion（同一事务）
       - freezeAssetVersion（P0：版本 id 唯一、精确依赖、秘密扫描、current_version）
       - content_digest := digestContent(schema)（契约 §7-3；compiled_digest 同步）
       - asset_type_code='context'、type_schema_version='eaagp.context/v1'
       - recordLifecycleEvent(FROZEN) + 审计
  3. publishContextProviderVersion
       - evaluateContextProviderContract（确定性；失败 → 409，不伪造 passed）
       - 写 asset_evaluation_runs（passed；同 digest 已存在则幂等复用）
       - 同一事务经 asset-production.ts 共享投影函数 projectAssetEvaluationStatus 回写 asset_version.eval_status（passed/failed，兼容门禁列）
       - transitionAssetVersionLifecycle: FROZEN → EVALUATED → PUBLISHED（权威状态机；context 类型 requiresApproval=false）
  4. INSERT context_provider_definitions（asset_id/asset_version_id/provider_ref/delivery='REFERENCE'）
```

- 版本标签必须是 `major.minor.patch`，且 `provider_ref` 的版本部分必须与版本标签逐字相等（否则 409 `CONTEXT_PROVIDER_REF_MISMATCH`）。
- 追加版本：`POST /api/v1/context-providers/:id/versions`（冻结+评估+发布后原子式重绑注册行）。
- 历史回填：`POST /api/v1/context-providers/:id/bind-asset`（可复用已存在的 `eaagp.context/v1` 版本；若 `content_digest` 与声明复算不一致则 409，不覆盖历史）。
- 只冻不发布：`publish:false` 允许到 `FROZEN`，但 Session 语义与 resolve 会 fail-closed（`CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED`）。

## 4. 治理 API 语义

### 4.1 describe（能力 / 版本 / digest / scope）

`GET /api/v1/context-providers/:id/describe` 新增（均为 additive 字段）：

- `capabilities`：`reference:true`、`sourceKind`、`sections`、`supportedScopes`、`freshnessSeconds`、`required`、`delivery:'REFERENCE'`；
- `version`：provider 注册 schema 版本 + 绑定 `assetVersionId` / `versionLabel` / `lifecycleState` / `assetSchemaVersion`；
- `digest.assetContentDigest`：`asset_version.content_digest`（=`digestContent(version.schema)` 可复算）；
- `accessScope`：`tenant:<asset_tenant>`（声明性，非授权）；
- `binding`：`bound/assetId/assetVersionId/providerRef/delivery/lifecycleState/contentDigest/tenantId/assetStatus`；
- `adapter`：`native` 或 `context-forge`（`available:false/failClosed:true`）；
- `externalSystemCalled:false`（describe 不触达任何外部系统）。

未绑定资产的历史 provider：describe 仍 200（`binding.bound=false`、版本/digest 为 null），用于回填。

### 4.2 check-access（Provider ACL + Session/Task/Grant + PDP）

`POST /api/v1/context-providers/:id/check-access`：

1. 若 body 含 `sessionId/taskId/grantId`（Session 语义）：
   - 绑定门：未绑定 → 409 `CONTEXT_PROVIDER_ASSET_UNBOUND`；未发布 → 409 `CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED`；
   - Session：`market_session` 必须存在且状态 ∈ `{MANIFEST_READY, LOADING, READY, DEGRADED_READY, ACTIVE}`，否则 409 `RT_SESSION_NOT_ACTIVE`；
   - 租户：Session 租户必须等于 Provider 资产租户，否则 403 `CONTEXT_PROVIDER_TENANT_MISMATCH`；
   - Grant：`market_grant` 必须 ACTIVE、未过期、未撤销、租户匹配，且与 Session 的 `grant_id` 一致；否则 403 `GRANT_NOT_ACTIVE` / `GRANT_EXPIRED`。
2. PDP：`evaluateDecision`，`action='context.resolve'`、`resource='context-provider:<providerRef>'`、`data_scope=资产租户`；**不启用 Decision 缓存**。
3. Provider ACL：`principalAllowed(provider.auth_requirements, principal, provider.supported_scopes)`（与 P0 同一实现）。
4. 任一拒绝 → 403/409；**每次求值都写 `authorization_decisions`**（含前置门失败，`policy_version='precheck'`），响应只含决定与绑定投影，`resourceContentReturned:false`。
5. Principal 只从服务端 `req.auth` 构建；仅 `AUTH_DISABLED=true`（本地开发/测试，production-config 禁止）才接受 `body.principal`。

### 4.3 resolve（REFERENCE + 来源/版本/digest）

`POST /api/v1/context-providers/:id/resolve`：

- 未绑定 → 409 `CONTEXT_PROVIDER_ASSET_UNBOUND`（没有版本/digest 就无法满足 REFERENCE 语义）；
- 与 check-access 相同的授权顺序；Provider ACL 拒绝 → 403 `CONTEXT_PROVIDER_ACCESS_DENIED`，**响应不含 `contextItems`**；
- 返回：`reference {assetId, assetVersionId, providerRef, assetContentDigest, delivery:'REFERENCE'}`、`contextItems[]`（每项 `sourceRef/sourceVersion/contentDigest/locator`）、`sourceRefs[]`、`contextHash`（含 assetVersionId/providerRef/asset digest）、`observedAt/expiresAt`、`dataComplete`、`decision`；
- 只返回解析结果与来源引用，不返回资产字节 / artifact 地址 / endpoint / secret；Provider ACL 过滤掉的条目计入 `deniedCount`，不会「部分越权返回」；
- ContextForge providerRef 前缀 → 恒 503 fail-closed（不发网络请求）。

## 5. Provider 实现

| source_kind | 状态 | 说明 |
|---|---|---|
| `request-facts` | P0 已有，P1 治理接线 | 请求事实分节；来源/版本由调用方声明，digest 复算。 |
| `knowledge-snapshot` | P0 已有，P1 治理接线 | 固定 Knowledge 快照 + 查询 token 匹配；ACL 按 chunk 过滤。 |
| `ragflow-index` | **P1-4 新增；PR #204 补齐 `scope`/透传** | 走 P1-3 `integrations/ragflow-adapter.ts`（默认确定性 mock）；支持可选 `config.scope`（`'build'` 或 `'adopt'`，缺省省略不注入 key 保持 `'build'` 兼容、不改既有资产 `content_digest`；非法值 fail-closed 422 `CONTEXT_PROVIDER_DECLARATION_INVALID`；绝不读取请求体 `body.scope` 防 `build` → `adopt` 提权；`'adopt'` 关闭 adapter 逐文档 ACL 过滤并依赖 Version 级 PDP + Provider ACL + 冻结资产绑定）；`CONTEXT_RESOLVE` 透传 `request.topK` 与 `request.filters.documentIds`（仅对 `ragflow-index` 生效）；`retrieve` 结果映射为 ContextItem，`contentDigest=digestContent(text)`（引擎 chunk digest 只放 locator）；Provider ACL 拒绝 → 403；引擎不可用 → 503。真实 RAGFlow 及 `E-09a`/`E-09b` **NOT RUN**（需隔离 LAB 另行授权验证）。 |
| `context-forge@*` | **可选 Adapter，fail-closed** | 只实现接口与 describe；默认 disabled，resolve 503 `CONTEXT_FORGE_ADAPTER_UNAVAILABLE`；配置完整但远端未实现 → 503 `CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED`；**零网络请求**、不绕过 PDP/PEP。真实 ContextForge **NOT RUN**（待 O-02/D1）。 |

## 6. ACL 合并（P1-1 差距项）

`principalAllowed` 原先在 `context-studio.ts` 与 `context-service.ts` 各有一份逐字相同的实现。P1-4 合并为：

- 唯一实现在 `context-service.ts`（导出 `principalAllowed`）；
- `context-studio.ts` 删除本地副本并改为导入；`resolveContextProvider` 也由两处共用（原先 studio 复制了整段 resolve/queryTokens）。

测试 `p1-context-acl-merge.test.mjs` 锁定：14 组输入与 P0 参考语义逐项相等；studio 源文件不再定义同名函数；service 仅一份定义。

## 7. 验收证据

| 用例 | 证据（测试名） |
|---|---|
| v62 登记/可重入/历史行不回填 | `v62 迁移：已登记、可重入、历史 provider 行保持未绑定` |
| 资产化 create/version/freeze/evaluate/publish | `Provider 资产化：… 冻结/评估/发布 + describe 能力/版本/digest/scope` |
| describe 能力/版本/digest/scope、externalSystemCalled=false | 同上 |
| check-access 无 policy → 403 + DENY decision | `check-access：无 PDP policy → 403 …` |
| check-access policy allow + Session/Grant/Task | `check-access：显式 Policy allow → 200 allow` |
| resolve REFERENCE + 来源/版本/digest + 不越权 | `resolve：REFERENCE 语义 + …不返回越权内容` |
| 跨租户 / 非活动 Session / 过期 Grant / 未发布版本 | `check-access 负向：…` |
| 未绑定历史 Provider fail-closed + 受控回填 | `未绑定资产的历史 Provider：…` |
| providerRef 漂移 | `providerRef 漂移：…409 CONTEXT_PROVIDER_REF_MISMATCH` |
| 追加版本 + 重绑 + ref/version 一致性 | `Provider 新版本：POST /:id/versions …` |
| RAGFlow Provider 真实链 / ACL / 不可用 | `RAGFlow Provider（P1-3 mock adapter）：…` |
| ContextForge 可选路径 fail-closed + 零网络 | `ContextForge 可选 Adapter：…` |
| ACL 合并回归 | `p1-context-acl-merge.test.mjs`（2 用例） |

执行：

```powershell
cd governance
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-context-provider.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-context-acl-merge.test.mjs test/p1-context-forge-adapter.test.mjs
& "C:\Program Files\nodejs\node.exe" governance\node_modules\typescript\bin\tsc -p governance\tsconfig.json --noEmit
```

本轮结果：P1-4 新测试 11/11 + 7/7；`tsc --noEmit` 0 错；回归 `context-composition`/`context-delivery`/`route-security-*`/`route-pep` 51/51、`asset-routes-s1`/`asset-version-freeze-conflict`/`s3-data-permission`/`p1-knowledge-asset` 32/32、`p1-knowledge-index-build`/`p1-knowledge-ragflow-adapter`/`p17-rit-migration` 23/23。

## 8. 偏差与待决（需 Architect / P1-5 复核）

1. **`providerRef` 正则 vs 契约示例不一致（已收口，P1-11 D1）**：原契约 §1.1/§5.1 正则禁止点，但 §1.2 示例写 `cp.mfg-order-context@1.2.0`。P1-11 勘误决议 D1 **允许点**：`^[a-z0-9][a-z0-9._-]{0,127}@[0-9]+\.[0-9]+\.[0-9]+$`，并保持 `providerRef` 为独立必填字段、不默认由 `cp.<domain>` id 派生。本卡实现与测试已同步放宽；见[勘误 D1](./phase2-p1-contract-errata-2026-11-25.md#1-d1--providerref-统一口径允许点独立必填)。
2. **`source_kind` 扩展**：v62 追加 `ragflow-index`（既有两值语义不变）。ADR 背景只列了 P0 两值；本卡为实现「至少 1 个真实可用 Provider」而扩展，需 Architect 追认。
3. **Studio 路由收紧（已追认，P1-11 D3）**：check-access/resolve 现在总是过 PDP（`context.resolve`）。历史 Studio 若未种子 policy 会 403（默认拒绝，符合 SEC「无管理员基线放行」）。route-security 仍把两条路由登记为 human 调用者，Agent 不得用 Studio 绕过会话授权（ADR-0019 决策 2/6）。P1-11 已将该行为变化追认为安全基线，并要求历史租户显式回填 policy、P1-9 console 按[勘误 D3 §3.4 清单](./phase2-p1-contract-errata-2026-11-25.md#34-p1-9-console-使用方确认清单必须逐项确认并留证)适配。
4. **Publisher 评估门**：`context` 资产 `lifecycle_policy.requiresApproval=false`，但通用生命周期仍要求 passed evaluation；本卡实现真实确定性评估器并写 `asset_evaluation_runs`，未绕过状态机。
5. **P1-4 与 P1-5 分工**：Runtime Resolve `POST /api/v1/runtime/resolve` 的 P3 Lease / P4 Manifest Entry 逐字匹配 / P10 审计检查点属 P1-5。本卡导出的 `assertProviderBindingForSession` / `loadContextProviderBinding` 是 P1-5 的 Session 引用门依赖；**未**在本卡伪造 Manifest/Lease 事实。
6. **未执行**：真实 RAGFlow（O-02 及 `E-09a`/`E-09b` 实机联调，需隔离 LAB 另行授权验证）、真实 ContextForge（O-02/D1）、生产部署、`npm test` 全量（本轮按模块回归 + 定向套件）。测试中的 RAGFlow（含 PR #204 离线用例）均为进程内确定性 mock，不得作为真机验收结论。

## 9. 错误码（域内新增，不进入 `TARGET_ERROR_CODES`）

| 码 | HTTP | 触发 |
|---|---|---|
| `CONTEXT_PROVIDER_ASSET_UNBOUND` | 409 | Provider 未绑定 context 资产版本（新 Session/resolve fail-closed） |
| `CONTEXT_PROVIDER_REF_MISMATCH` | 409 | `provider_ref` 与绑定版本声明不一致 / delivery 非 REFERENCE |
| `CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED` | 409 | 已绑定但 lifecycle_state ≠ PUBLISHED（Session 语义） |
| `CONTEXT_PROVIDER_TENANT_MISMATCH` | 403 | Session/调用租户与 Provider 资产租户不一致 |
| `CONTEXT_PROVIDER_DECLARATION_INVALID` | 422/409 | 声明非法 / 资产 id、版本、digest 不符 |
| `CONTEXT_PROVIDER_VERSION_LABEL_INVALID` | 422 | 版本标签非 `major.minor.patch` |
| `CONTEXT_PROVIDER_EVALUATION_FAILED` | 409 | `context.provider-contract/1` 评估未通过 |
| `CONTEXT_RESOLVE_DENIED` | 403 | PDP DENY（契约 §7 同名码） |
| `CONTEXT_PROVIDER_ACCESS_DENIED` | 403 | Provider ACL 拒绝（不返回任何 chunk） |
| `CONTEXT_PROVIDER_UNAVAILABLE` | 503 | RAGFlow/Provider 引擎不可用（required fail-closed） |
| `CONTEXT_FORGE_ADAPTER_UNAVAILABLE` | 503 | ContextForge Adapter 未启用（可选 PoC） |
| `CONTEXT_FORGE_ADAPTER_NOT_CONFIGURED` | 503 | 模式=configured 但缺 endpoint/secretRef |
| `CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED` | 503 | 配置完整但远端实现 NOT RUN |
| `CONTEXT_REFERENCE_CLOSURE_INCOMPLETE` | 409 | M2 `ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE`：五字段引用闭包缺任一字段（`details.missingFields` 指出 `provider`/`exactVersion`/`identity`/`contentIntegrity`/`verification`） |
| `CONTEXT_REFERENCE_CONTENT_INTEGRITY_INVALID` | 409 | M2：`content_digest` 缺失/不是 `sha256:<64hex>`，或与声明 canonical JSON 复算值不一致，或 schema 版本不是 `eaagp.context/v1` |
| `CONTEXT_REFERENCE_VERIFICATION_MISSING` | 409 | M2：精确版本 + `content_digest` 上没有 passed 的 `context.provider-contract/1` 评估结果 |

复用既有：`MF_PROVIDER_REF_INVALID`、`RT_SESSION_NOT_ACTIVE`、`GRANT_NOT_ACTIVE`、`GRANT_EXPIRED`、`ASSET_VERSION_NOT_FOUND`、`ASSET_LEGACY_SCHEMA_PROMOTION_REQUIRED`、`SECRET_CONTENT_DETECTED`、`AUTHORIZATION_UNAVAILABLE`。

## 10. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-31 | **OD-03 / PR #204（mergeCommit `d21136080857da1cd6b8d9e9616316e355bb2afd`）**：补齐 `ragflow-index` 可选 `config.scope`（`'build'` / `'adopt'`，对齐 `RagflowRetrieveInput['scope']`）声明校验与透传：`context-provider-contract.ts`（`normalizeRagflowScope`）在省略时不注入 `config.scope` 键、不改既有资产 `content_digest`，非法值 fail-closed 422 `CONTEXT_PROVIDER_DECLARATION_INVALID`；`context-ragflow-provider.ts` 运行时二次校验并仅透传服务端 `config.scope`，绝不读取调用方请求体 `body.scope`（防止 `build` → `adopt` 越权绕过逐文档 ACL）；`scope: 'adopt'` 关闭 adapter 逐文档 ACL 过滤并依赖 Version 级 PDP + Provider ACL + 冻结资产绑定；`delivery/runtime-resolve.ts`（`resolveContextReference`）在 `CONTEXT_RESOLVE` 中透传已校验的 `request.topK`（缺省回退 `config.topK` / `5`）与 `request.filters.documentIds`（映射为 `filterDocumentIds`），仅对 `ragflow-index` 生效。**纯离线边界**：仅经 100% 离线 mock 单测验证（`p1-context-provider.test.mjs` 新增 3 用例、`p1-runtime-resolve.test.mjs` 新增 1 用例，零网络请求）；真实 RAGFlow `E-09a`/`E-09b` 需隔离 LAB 另行授权验证（**NOT RUN**）。 |
| 2026-12-15 | **item 132（eval_status 投影回写）**：Context 发布真实评估结果时，与评估行同事务经 `asset-production.ts` 共享投影函数 `projectAssetEvaluationStatus` 回写 `asset_version.eval_status`（passed/failed）；`context-provider-version.ts` 不内联 `UPDATE asset_version`（满足 GAPA-R2-00.APP-WRITE 扫描守卫）。RolePackage 组包不再需要测试夹具手工补该列，Context 八行原生走通 BuildArtifact → Release。 |
| 2026-12-14 | **M2 `ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE`**：新增 §11 Context REFERENCE 闭包（五项字段进入 Release/Manifest CONTEXT 条目；缺任一项拒绝进入可消费 Release；实时解析不产生新 AssetVersion）。 |
| 2026-11-25 | **P1-11 勘误追认**：§8-1 providerRef 允许点（D1，实现/测试已同步）；§8-3 Studio check-access/resolve 总是过 PDP 已追认（D3），历史租户 policy 回填与 P1-9 清单见勘误决议。 |
| 2026-11-25 | P1-4 初版：v62、Provider 资产化流水线、describe/check-access/resolve 治理、RAGFlow Provider（mock）、ContextForge 可选 Adapter、ACL 合并、测试与文档。 |

## 11. ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE（M2 REFERENCE 闭包）

实现位置：`governance/src/context/context-reference-closure.ts`（新增）、
`governance/src/delivery/knowledge-context-entry.ts`（`collectContextEntry` 与 `withKnowledgeContextEntries` 接线）、
`governance/src/delivery/session-manifest.ts`（CONTEXT metadata 白名单增量）。
测试：`governance/test/acx-a-type-context-reference-closure.test.mjs`。

### 11.1 五项引用字段（与 Knowledge 同一套闭包）

| # | 闭包字段 | Release/Manifest CONTEXT 条目落点 | DB 事实与校验 |
|---|---|---|---|
| 1 | Provider | `providerRef` (+ `delivery='REFERENCE'`) | `context_provider_definitions` active 绑定；`provider_ref` 与版本声明 `providerRef` / `provider.providerRef` 逐字一致 |
| 2 | 精确版本 | `version` + `assetVersionId` (= `ref@version`) + `indexBuildId:null` | `asset_version.lifecycle_state='PUBLISHED'`；标签 `major.minor.patch`，拒绝 latest/stable |
| 3 | 身份 | `assetId` (= `ref`)；`accessScope='tenant:<tenant>'` | 绑定 `asset_id` / `asset_version_id` / `asset_definition.id` / 租户一致；定义类型为 `context` |
| 4 | 内容完整性 | `digest` (= `asset_version.content_digest`) | `content_digest = contextProviderContentDigest(version.schema)` 复算一致；`type_schema_version='eaagp.context/v1'` |
| 5 | 验证结果 | `metadata.evaluationRunId` + `metadata.verificationDigest` | 精确版本 + Digest 上存在 passed 的 `asset_evaluation_runs`（`gate_version='context.provider-contract/1'`，checks 全 passed） |

- `metadata.verificationDigest = digestContent({evaluationRunId, assetVersionId, contentDigest, gateVersion, datasetVersion, status, checks})`，
  由 `contextReferenceVerificationDigest` 导出，QA 可从评估行复算。
- **缺任一字段即拒绝进入可消费 Release**：`resolveContextReferenceClosure` 在 `collectContextEntry` 内执行；失败抛
  `CONTEXT_REFERENCE_CLOSURE_INCOMPLETE` / `CONTEXT_REFERENCE_CONTENT_INTEGRITY_INVALID` /
  `CONTEXT_REFERENCE_VERIFICATION_MISSING` / 既有 `CONTEXT_PROVIDER_*` 码（均 409），`issueReleaseManifest` 不落 `release_manifest` 行。
- **不复制外部正文**：REFERENCE 条目只固定引用字段；Provider 解析结果只在运行期返回，不写入 `asset_version` /
  ReleaseManifest / SessionManifest / `asset_artifact`。实时 resolve 不产生新的 AssetVersion。
- **materialized=false 等价产物**：该项为引用字段集合（Provider / 精确版本 / 身份 / 内容完整性 / 验证结果），不是外部正文；
  节点侧 REFERENCE 注册（`materialized=false`、`registered=true`、不落盘、不正文）沿用既有 node-agent，不在本卡改动。
- **兼容边界**：`normalizeReferenceEntry` 对 CONTEXT metadata 的新键是**增量的**（结构合法则保留，历史 Manifest 缺键仍可验签）；
  生产端（ReleaseManifest 签发）强制五项齐全。`context-provider-version.ts` 的 INSERT 顺序未改；node-agent 未改。
- 回滚：回退本 PR 的代码/测试/文档；无迁移、无 schema 变更、无生产数据变更。业务回滚为停止将新的 Context
  引用放进可消费 Release；不改旧 Digest。
