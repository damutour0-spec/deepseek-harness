# P1-5 Manifest KNOWLEDGE/CONTEXT REFERENCE Entry + Runtime Provider Resolve 实施注记

- 状态：**IMPLEMENTED（P1-5；RAGFlow/ContextForge 为进程内 mock；真实引擎与部署 NOT RUN）**
- 日期：2026-11-25
- 归属：DELIV（Manifest/Entry/签发门）+ MKT（Grant 第五维）+ KCX（Provider）+ SEC（PDP/审计）
- 依据（FROZEN 输入）：
  - [`phase2-p1-manifest-knowledge-context.md`](./phase2-p1-manifest-knowledge-context.md)（Entry 字段冻结、REFERENCE、Runtime Resolve 10 检查点、能力门/required）
  - [`../adr/0016-manifest-reference-delivery-provider-resolve.md`](../adr/0016-manifest-reference-delivery-provider-resolve.md)
  - [`phase2-p1-knowledge-model.md`](./phase2-p1-knowledge-model.md)（Knowledge 三层/Index Build）
  - [`phase2-p1-context-implementation-notes.md`](./phase2-p1-context-implementation-notes.md)（P1-4 导出 `assertProviderBindingForSession` / `loadContextProviderBinding`）
  - [`phase2-p1-mkt-sec-run.md`](./phase2-p1-mkt-sec-run.md) §2.4（Grant 能力维度 `knowledge`）
- 实现基线：
  - `governance/src/delivery/session-manifest.ts`（EntryType/字段/等值/能力门/Runtime Resolve 前置）
  - `governance/src/market/grant.ts`（Grant 第五维权威实现：canonical/resolve/create/snapshot）
  - `governance/src/delivery/grant-knowledge.ts`（P1-3c 起为委托兼容层 + `@deprecated` 只读投影/自检）
  - `governance/src/delivery/knowledge-context-entry.ts`（生产者映射 `USAGE_TYPE_TO_ENTRY` + DB 采集）
  - `governance/src/knowledge/knowledge-release-reference.ts`（可消费 Release 的五项引用闭包）
  - `governance/src/delivery/capabilities.ts`（节点能力门 `knowledge.reference.v1` / `context.provider.v1`）
  - `governance/src/delivery/runtime-resolve.ts`（`POST /api/v1/runtime/resolve`，10 检查点）
  - `governance/src/delivery/session-api.ts`（在 `registerDeliverySessions` 内注册运行期路由）
- 测试：`governance/test/p1-manifest-knowledge-context.test.mjs`（18 用例）、`governance/test/p1-runtime-resolve.test.mjs`（17 用例）
- 运行手册：[`../ops/p1-5-manifest-knowledge-context-runbook.md`](../ops/p1-5-manifest-knowledge-context-runbook.md)
- 场景 A 使用说明：[`../ops/p1-5-scenario-a-knowledge-context-usage.md`](../ops/p1-5-scenario-a-knowledge-context-usage.md)

> 本文是**实施注记**，不修改契约。与契约的偏差集中在 §8，需 Architect / P1-6 / P1-9 复核后收口。

## 1. Entry 字段落地（`session-manifest.ts`）

### 1.1 类型与通道

```text
EntryType      += KNOWLEDGE | CONTEXT
DELIVERY_BY_TYPE.KNOWLEDGE = ['REFERENCE']
DELIVERY_BY_TYPE.CONTEXT   = ['REFERENCE']
DEFAULT_MANDATORY.KNOWLEDGE = false
DEFAULT_MANDATORY.CONTEXT   = true
```

- `KB`/`MEMORY` 保留在 `EntryType`（历史 Manifest 只读验签），但 `USAGE_TYPE_TO_ENTRY` 不再产出它们；
  新构建命中 legacy usage_type → `MF_LEGACY_ENTRY_TYPE_FORBIDDEN`（`assertNoLegacyEntryTypes` 既有断言复用）。
- `ManifestEntry` 追加 optional 字段：`assetId / assetVersionId / indexBuildId / providerRef / accessScope / required`，
  只有 KNOWLEDGE/CONTEXT 强制；P0 Entry 形状不变（超集 + 等值，不是替换）。

### 1.2 `normalizeManifestEntries` 增量校验（纯函数、无 DB）

| 校验 | 错误码 | HTTP |
|---|---|---|
| `assetId` 缺失/非字符串 | `MF_INVALID_KNOWLEDGE_ENTRY` / `MF_INVALID_CONTEXT_ENTRY` | 422 |
| `assetId !== ref` | `MF_ASSET_ID_REF_MISMATCH` | 422 |
| `assetVersionId` 缺失 | `MF_INVALID_*_ENTRY` | 422 |
| `assetVersionId !== ref@version` | `MF_ENTRY_VERSION_LABEL_MISMATCH` | 422 |
| KNOWLEDGE `indexBuildId` 缺失/空 | `MF_INVALID_KNOWLEDGE_ENTRY` | 422 |
| CONTEXT 无 `indexBuildId` 键 / 非 `null` | `MF_INVALID_CONTEXT_ENTRY` | 422 |
| `providerRef` 不匹配 `^[a-z0-9][a-z0-9._-]{0,127}@\d+\.\d+\.\d+$`（P1-11 D1：name 允许点） | `MF_PROVIDER_REF_INVALID` | 422 |
| `accessScope` 语法非法 | `MF_ACCESS_SCOPE_INVALID` | 422 |
| `required !== mandatory` | `MF_REQUIRED_ENTRY_MISMATCH` | 422 |
| `delivery !== REFERENCE` | `MF_INVALID_DELIVERY`（既有码） | 422 |
| `digest` 非 `sha256:<64hex>` | `MF_INVALID_ENTRY`（既有 `assertDigest`） | 422 |
| metadata 命中禁用键（正文/chunk/endpoint/secret/用户清单） | `MF_INVALID_*_ENTRY` | 422 |
| metadata > 8 KiB | `MF_INVALID_ENTRY` | 422 |

- metadata 按 §1.5 白名单过滤（KNOWLEDGE：`schemaVersion/indexBuildDigest/retrievalMode/aclRef/contentLanguage/note`；
  CONTEXT：`schemaVersion/supportedSections/freshnessSeconds/sourceKind/verificationDigest/evaluationRunId/note`）；
  未知键丢弃，`indexBuildDigest` / `verificationDigest` 若存在必须是合法 digest。CONTEXT 的
  `verificationDigest/evaluationRunId` 是 M2 `ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE` 的验证结果（第五项），
  结构校验为增量：历史 Manifest 缺键仍可验签，ReleaseManifest 生产端强制带齐（见
  [`phase2-p1-context-implementation-notes.md`](./phase2-p1-context-implementation-notes.md) §11）。
- `required` 缺省取 `DEFAULT_MANDATORY[type]`（KNOWLEDGE=false、CONTEXT=true），随后仍与 `mandatory` 做等值校验。

### 1.3 历史验签（MF-11）

- `verifySessionManifest` 未新增必填字段：历史 Manifest（含 `KB`/`MEMORY`）依旧只做原 9 项检查 + `normalizeManifestEntries`；
  证据：`MF-11：新产物禁止 KB/MEMORY；历史 KB Manifest 仍可验签`（P0 形态 Entry 经 `buildSessionManifest` 签发后验签通过）。
- 签名覆盖新字段：`MF-01` 篡改 KNOWLEDGE `accessScope` 后 `verifySessionManifest` 返回 `MF_DIGEST_MISMATCH`。

### 1.4 签发期 `accessScope` 校验（契约 §1.4 / S3）

`tenant:` 必须等于 Release/会话租户；`data-scope:` 必须在 `Grant.allowedCapabilities.dataScopes` 内
（`MF_ACCESS_SCOPE_NOT_GRANTED`）；`org-position:`/`user:` 必须匹配 `SessionPrincipal`（`MF_ACCESS_SCOPE_MISMATCH`）。
声明通过后仍不是授权：运行期每次检索由 PDP 判定。

## 2. 能力门与 required 语义（`buildSessionManifest`）

判定顺序（fail-closed）：

```text
normalize（结构/等值）
  → 节点能力门（ONTOLOGY / KNOWLEDGE / CONTEXT，各自独立）
  → accessScope 与租户/Grant/Principal 比对
  → Grant.knowledge ⊆ Release（escalation）+ 未授权 KNOWLEDGE 裁剪
  → effectiveCapabilities（Release 全量做越界判定，会话实际下发做输出）
```

- 节点能力：`knowledge.reference.v1` / `context.provider.v1`；判定优先级 显式覆盖（`knowledgeDelivery`/`contextProviderDelivery`）> 节点 `capabilities` > 环境变量
  `EAAGP_KNOWLEDGE_REFERENCE_DELIVERY` / `EAAGP_CONTEXT_PROVIDER_DELIVERY`（默认关闭）。
- **required Entry 不可用 → 签发失败**：`409 SM_REQUIRED_ENTRY_UNAVAILABLE`（KNOWLEDGE/CONTEXT 比 ONTOLOGY 严格；ONTOLOGY 保持 P0 语义）。
- 可选 Entry 被门裁掉 → 从 entries 过滤 + `limitations` 记录 `knowledgeDelivery: …` / `contextDelivery: …`（不得静默丢弃）。
- Grant 未声明 KNOWLEDGE 能力：`required=true` → `409 SM_KNOWLEDGE_NOT_GRANTED`；`required=false` →
  裁掉 + `limitations` 记录 `SM_KNOWLEDGE_NOT_GRANTED` 与 assetId。
- Grant 声明 Release 未包含的 knowledge 能力 → `409 SM_CAPABILITY_ESCALATION`（与 skills/tools 同口径）。
  越界判定用 **ReleaseManifest 全量**（节点能力门裁剪不算越界），输出用**本会话实际下发**（能力只减不增）。

## 3. Grant 第五维 `knowledge`（已接线到 MKT，2026-11-27 P1-3c）

- 元素：`{knowledgeId, version, contentDigest}`（与 `tools` 同构，`contentDigest` 可空）；
  也接受 `id@version` 字符串做规范化输入。
- **权威实现**：`governance/src/market/grant.ts`（`KnowledgeCapability` / `normalizeKnowledgeCapabilities` /
  `canonicalKnowledgeCapabilities` / `canonicalCapabilities` / `resolveRequestedCapabilities` / `capabilityDigestOf` /
  `createGrantInTx` / `grantSnapshotForSession`）。`delivery/grant-knowledge.ts` 已改为委托兼容层，不再持有第二份实现。
- **canonical 非空才输出**：`canonicalCapabilities()` 在 knowledge 为空时与 P0 输出逐字节相等，
  `capabilityDigestOf()` / `grantCapabilityDigest()` 与 P0 `capabilityDigestOf()` 逐字节相等（契约 MF-14，测试锁定）。
- `knowledge` 非空时键位于 `tools` 与 `contexts` 之间；`digestContent` 的 canonical JSON 排序保证跨进程稳定。
- 历史 digest 自检：`assertGrantCapabilityDigestCompatible()` / `assertGrantCapabilityDigest()`；
  `GRANT_APPROVAL_PAYLOAD_MISMATCH` 语义与 MKT 既有行一致。
- 投影：`grantSnapshotForSession()` 原生输出 `allowedCapabilities.knowledge`（仅非空时出现），`createSession` 不再调用
  `attachGrantKnowledgeCapabilities`（该函数保留为 `@deprecated` 兼容/诊断导出）。

### 3.1 与 P0/MKT 的边界（原偏差 1 已解除）

P1-3c（Human 授权 B2，commit `f0eab52`）已把 `knowledge` 接入 `market/grant.ts` 的
`normalizeCapabilityManifest` / `resolveRequestedCapabilities` / `createGrant` / `grantSnapshotForSession`：
Grant 创建 API 现在直接接受 `knowledge: ["<id>@<version>"]`，并按 GR-INV-02 只接受 revision 清单的精确子集。
接线契约见 [`phase2-p1-grant-knowledge-wiring.md`](./phase2-p1-grant-knowledge-wiring.md)，
生产复验见 [`../ops/p1-3c-grant-knowledge-wiring.md`](../ops/p1-3c-grant-knowledge-wiring.md)。

## 4. 生产者映射（`knowledge-context-entry.ts`）

```text
USAGE_TYPE_TO_ENTRY = { tools: TOOL, skills: SKILL, ontologies: ONTOLOGY, knowledge: KNOWLEDGE, contexts: CONTEXT }
LEGACY_USAGE_TYPES  = ['kb', 'memory']  → MF_LEGACY_ENTRY_TYPE_FORBIDDEN
```

`collectKnowledgeContextManifestEntries(db, rolePackage, tenantId)` 实现契约 §3 的 DB 规则（只读）：

- KNOWLEDGE：版本 `lifecycle_state=PUBLISHED`；`knowledge_index_build.status=PUBLISHED`；显式
  `resolved_config.indexBuildId` 优先，未指定且唯一 PUBLISHED 自动选择，多 build → `409 KNOWLEDGE_INDEX_BUILD_AMBIGUOUS`，
  无 build → `409 KNOWLEDGE_INDEX_BUILD_NOT_FOUND`；`required` 取 `resolved_config.required` → 版本内容 `required` → 缺失 422；
  `digest = asset_version.content_digest`；`metadata.indexBuildDigest` 只取 `verification_digest`（缺则 422 `KNOWLEDGE_REFERENCE_INCOMPLETE`，不用 `build_spec_digest` 顶替）；
  五项引用由 `bindKnowledgeReleaseReference` 检查后才进入可消费 Release；
  `accessScope` 默认 `tenant:<release tenant>`，`resolved_config.accessScope` 只能收窄（其它租户 → 409）。
  外部 ACL 被当作 PDP 跳过 → `KNOWLEDGE_EXTERNAL_ACL_NOT_AUTHORITY`；引擎表被当作 Asset Model → `KNOWLEDGE_EXTERNAL_MODEL_NOT_ASSET`；复制外部正文 → `KNOWLEDGE_EXTERNAL_BODY_FORBIDDEN`。
- CONTEXT：版本 PUBLISHED；`context_provider_definitions.asset_version_id=version.id AND status='active'`（缺失 →
  `409 CONTEXT_PROVIDER_ASSET_UNBOUND`）；`indexBuildId=null`；`providerRef=provider.provider_ref`；`required` 缺省 true。
- `withKnowledgeContextEntries(baseManifest, entries, env)`：在既有 ReleaseManifest body 上追加、重算 contentDigest、
  重签（additive，复用 `asset-production` 的签名函数，不修改该文件）；重复追加幂等。
- 测试：DB 采集字段冻结、歧义/显式选择、legacy usage_type、重签后 `verifyReleaseManifest` 通过。

## 5. Runtime Provider Resolve（`runtime-resolve.ts`）

### 5.1 端点与请求

```text
POST /api/v1/runtime/resolve        Authorization: Bearer <RIT>（aud=eaagp-runtime-resolve）
schemaVersion = eaagp.runtime-resolve/v1
kind ∈ { KNOWLEDGE_SEARCH, CONTEXT_RESOLVE }
```

请求结构错误（schemaVersion/kind/sessionId/entryRef/assetVersionId/query/topK/indexBuildId/section/tokenBudget）→ `422 RT_REQUEST_INVALID`，
发生在 P1 之前，不触达 Provider/Session。

### 5.2 检查点实现与错误码

| # | 实现 | 失败 |
|---|---|---|
| P1 | `authorizeRuntimeOperation`（RIT 验签 → claims → 节点/纪元 → jti → 会话绑定 → scope）；本端点**只接受 RIT**（无/shadow 无身份 → 401 `RUNTIME_IDENTITY_REQUIRED`） | RIT 域码；`RUNTIME_IDENTITY_EPOCH_STALE` 投影为 403 `RT_REVOCATION_EPOCH_STALE`，lease 类/会话终止类投影为 403 `RT_LEASE_EXPIRED` / 409 `RT_SESSION_NOT_ACTIVE` |
| P2 | `getSessionWithManifest` + 状态 ∈ `{MANIFEST_READY, LOADING, READY, DEGRADED_READY, ACTIVE}` | 409 `RT_SESSION_NOT_ACTIVE` |
| P3 | `manifest.lease.expiresAt` 未过期；`manifest.revocationEpoch == session.revocationEpoch == RIT epoch` | 403 `RT_LEASE_EXPIRED` / 403 `RT_REVOCATION_EPOCH_STALE` |
| P4 | 按 `kind` 找 Entry：`type/ref` 命中；`assetVersionId`、`indexBuildId` 逐字一致；accessScope 租户一致 | 409 `RT_ENTRY_NOT_IN_SESSION` / 409 `RT_ENTRY_VERSION_MISMATCH` |
| P5 | `delivery === 'REFERENCE'` | 422 `RT_ENTRY_DELIVERY_UNSUPPORTED` |
| P6 | `grantSnapshotForSession`（ACTIVE/未过期/未撤销/tenant）+ subject(user/position) + release pin（`resolvedVersion.digest`） | 既有 `GRANT_*` / 409 `GRANT_VERSION_MISMATCH` |
| P7 | `assertSubscriptionForSession`（生效值 = 租户覆盖 > 全局 env > 默认 false；默认 false 时不查订阅表，仅一次 `tenant_config` 主键查询；见 ADR-0022） | 既有 `SESSION_SUBSCRIPTION_*` |
| P8 | `evaluateDecision`（action/resource 见契约 §4.3；`scope=tenant`；**不启用 Decision 缓存**）+ 每次写 `authorization_decisions`（环境含 `runtimeActor` 六字段、manifestDigest） | 403 `KNOWLEDGE_ACCESS_DENIED` / 403 `CONTEXT_RESOLVE_DENIED` |
| P9 | KNOWLEDGE：构建/版本/租户/providerRef/digest 与冻结 Entry 一致 → `adapter.retrieve` → itemCount ≤ topK、chunk 必须命中 build 的 document manifest 且 digest 逐字一致；CONTEXT：`loadContextProviderBinding`+`assertProviderBindingForSession` → `resolveContextProvider`（Provider ACL） | 409 `RT_ENTRY_VERSION_MISMATCH`（build 废弃/版本废弃/租户漂移）、502 `RT_PROVIDER_RESULT_MISMATCH`、502 `RT_PROVIDER_RESULT_INVALID`、403 `KNOWLEDGE_PROVIDER_DENIED`、503 `KNOWLEDGE_PROVIDER_UNAVAILABLE`、403 `CONTEXT_PROVIDER_ACCESS_DENIED` |
| P10 | `recordRuntimeAuditEvent`（先审计后返回；不写正文） | 503 `RT_AUDIT_UNAVAILABLE` |

降级语义（契约 §4.4）：Provider 不可用 / ACL 全拒绝时，`required=true` → 503/403 fail-closed；
`required=false` → 200 + `dataComplete:false` + `limitations`，审计记 `dataComplete=false`。

响应（`eaagp.runtime-resolve-result/v1`）：`entryRef/assetVersionId/indexBuildId/providerRef/delivery/assetDigest`、
`items[]`（每项 `chunkId/sourceRef/sourceVersion/contentDigest/assetVersionId/indexBuildId/locator`）、
`dataComplete/limitations/deniedCount/contextHash/decisionId/auditId/observedAt/expiresAt`。
`assetVersionId/indexBuildId/providerRef` 一律来自**已签名 Manifest**与服务端构建/绑定记录，不采信 Provider 自报。

### 5.3 路由注册与运行期安全

- 路由注册在 `registerDeliverySessions` 内（`src/index.ts` 不在本卡可改范围，装配顺序不变）。
  仅调用 `registerDeliverySessions` 的既有测试因此自动获得该端点。
- `src/route-security.ts` 未登记该端点（文件所有权不在本卡）：它不走 human route-PEP，而由端点内 RIT + PDP 执行
  （与 gateway/ERP MCP 的运行侧同口径）。**需 P1-9/Architect 决定是否登记 `runtime.resolve` 动作**（见 §8 偏差 4）。

## 6. 验收证据（测试名）

| 契约用例 | 测试 |
|---|---|
| MF-01 全字段签发/验签/签名覆盖 | `MF-01：KNOWLEDGE/CONTEXT Entry 全字段合法 → 签发成功、验签通过、字段被签名覆盖` |
| MF-02 等值约束 | `MF-02：P0 超集等值约束 fail-closed（assetId/ref、assetVersionId 标签、required/mandatory）` |
| MF-03 delivery | `MF-03：KNOWLEDGE/CONTEXT 只允许 delivery=REFERENCE` |
| MF-04 indexBuildId | `MF-04：indexBuildId 键必须存在（KNOWLEDGE 非空；CONTEXT 显式 null）` |
| MF-05/05b accessScope/providerRef/metadata | `MF-05：providerRef / accessScope / metadata 结构校验（422）`、`MF-05b：accessScope 签发期校验（租户/数据范围/岗位/用户）` |
| MF-06/06b 节点能力门 | `MF-06：节点未上报 knowledge.reference.v1 …`、`MF-06b：节点未上报 context.provider.v1 …` |
| MF-12 三类共存 | `MF-12：ONTOLOGY + KNOWLEDGE + CONTEXT 三类 Entry 共存，各自能力门独立生效` |
| MF-13 Grant knowledge | `MF-13：Grant 未声明 knowledge 能力 …` |
| MF-14 历史 digest | `MF-14：历史 Grant（无 knowledge）canonical 与 digest 逐字节不变（P0 兼容锁定）` |
| MF-11 legacy KB/MEMORY | `MF-11：新产物禁止 KB/MEMORY；历史 KB Manifest 仍可验签` |
| 生产者映射/采集/重签 | `生产者映射：usage_type → EntryType …`、`生产者 DB 采集：KNOWLEDGE/CONTEXT Entry 的 …`、`生产者重签：withKnowledgeContextEntries …` |
| Grant 投影 | `Grant 第五维投影：attachGrantKnowledgeCapabilities 只从 market_grant 只读补齐 knowledge` |
| P1～P10 正向 | `Runtime Resolve 正向：10 检查点全通过 …`、`Runtime Resolve 正向：CONTEXT_RESOLVE …` |
| P1/P4/P5 负向 | `P1：无 RIT → 401 …`、`P4：请求不在 Manifest 的 assetVersionId …（不触达 Provider）`、`P4：请求一个不在会话内的 Entry …` |
| P8 PDP | `P8：PDP DENY → 403 KNOWLEDGE_ACCESS_DENIED …`、`P8：CONTEXT PDP DENY → 403 CONTEXT_RESOLVE_DENIED` |
| P9 反伪造/降级 | `P9：Provider 返回与环境不符的 chunk → 502 …`、`P9：超 topK …`、`P9：required + Provider 不可用 …`、`P9：Provider ACL 全部拒绝 + required …` |
| P2/P3/跨租户/废弃 | `P2：会话状态不允许解析 …`、`P3：Lease 过期 …`、`跨租户：RIT 租户与会话不一致 …`、`构建/版本在会话内废弃 …` |
| CONTEXT 未绑定 | `CONTEXT：未绑定资产的 Provider → 409 CONTEXT_PROVIDER_ASSET_UNBOUND（fail-closed）` |
| 请求结构 | `请求结构：schemaVersion/kind/indexBuildId/topK 非法 → 422 RT_REQUEST_INVALID …` |

执行：

```powershell
cd governance
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-manifest-knowledge-context.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/p1-runtime-resolve.test.mjs
& "C:\Program Files\nodejs\node.exe" governance\node_modules\typescript\bin\tsc -p governance\tsconfig.json --noEmit
```

本轮结果：18/18 + 17/17；`tsc --noEmit` 0 错；回归见 §7。

## 7. 回归

| 批次 | 文件 | 结果 |
|---|---|---|
| DELIV + SEC 路由 | `deliv-session-manifest`、`deliv-lease-ready`、`deliv-node-agent-protocol`、`deliv-session-e2`、`deliv-session-owner-authz`、`lease-authz`、`lease-renew`、`session-authz-decision`、`session-observability`、`session-artifact-content`、`session-e01-header-idempotency`、`route-pep`、`route-security-registry`、`s3-data-permission` | **154/154 通过** |
| P0-7 + P0-4 + P1-7 | `p07-*`（16 个）、`phase2-ontology-delivery`、`p1-7b-bearer-rit` | **157/157 通过** |
| P1-2/P1-3/P1-4/P1-6 | `p1-context-provider`、`p1-context-acl-merge`、`p1-context-forge-adapter`、`p1-knowledge-asset`、`p1-knowledge-index-build`、`p1-knowledge-ragflow-adapter`、`p1-tool-asset-v2`、`p1-mkt-application`、`p1-mkt-subscription` | **85/85 通过** |
| 本卡新增 | `p1-manifest-knowledge-context`、`p1-runtime-resolve` | **18/18 + 17/17 通过** |
| 类型检查 | `tsc -p governance/tsconfig.json --noEmit` | **0 错** |

未执行：`npm test` 全量（本轮按模块回归 + tsc），真实 RAGFlow / ContextForge、生产部署、浏览器联调（NOT RUN，见 §8-9）。

## 8. 偏差与待决（需 Architect / P1-6 / P1-9 复核）

1. **（已解除，2026-11-27 P1-3c）Grant canonical 曾落在 DELIV 而非 MKT**：`market/grant.ts` / `market/grant-api.ts` 属 MKT 所有权，
   本轮 P1-5 当时只实现了 canonical/digest 兼容（测试锁定）+ DELIV 只读投影，Grant 创建 API 不接受 `knowledge`。
   现已由 MKT 接线（commit `f0eab52`）：`normalizeCapabilityManifest` / `resolveRequestedCapabilities` / `createGrant` /
   `grantSnapshotForSession` 支持第五维；`session-store` 不再调用 `attachGrantKnowledgeCapabilities`（保留 `@deprecated`）。
   契约说明：[`phase2-p1-grant-knowledge-wiring.md`](./phase2-p1-grant-knowledge-wiring.md)。
2. **`asset-production.ts` 已由 P1-10 接线（2026-11-26，O-03 解除后）**：`collectManifestEntries` 现使用
   `entryTypeForUsageType()`（knowledge→KNOWLEDGE / contexts→CONTEXT，legacy KB/MEMORY fail-closed）并追加
   `collectKnowledgeContextManifestEntries(...)`；`BuildArtifact.dependency_manifest` 增 knowledge/contexts 桶。
   接线点、全链测试与 P1-9 A/B 使用说明见 [`phase2-p1-p1-10-production-wiring.md`](./phase2-p1-p1-10-production-wiring.md)。
   历史 Manifest 的读取/验签路径未变，`KB`/`MEMORY` 仅只读保留。
3. **`route-security.ts` 未登记**：`POST /api/v1/runtime/resolve` 未进入 human route-PEP registry（文件所有权不在本卡）。
   该端点的准入由 RIT + PDP 执行；P1-9 若要统一 Action 注册，需要新增 `runtime.resolve` 动作（action-registry 属 SEC）。
4. **P3 错误码投影**：RIT 认证阶段已包含会话绑定（lease/epoch/终止），因此 P3 的两类失败可能先在 P1 暴露；
   本卡把 `RUNTIME_IDENTITY_EPOCH_STALE` 投影为 403 `RT_REVOCATION_EPOCH_STALE`，lease/终止类投影为
   `RT_LEASE_EXPIRED` / `RT_SESSION_NOT_ACTIVE`，保持契约 §4.2 的错误码语义。
5. **KNOWLEDGE 条目的 `title`/`section` 为 null**：RAGFlow chunk 契约只提供 chunkId/text/source，不提供标题；
   不伪造标题（locator 内含 `documentId/chunkId/sourceId/score`）。CONTEXT 条目沿用 Provider `name/section`。
6. **`request.facts`（CONTEXT_RESOLVE）是 P1 的附加输入**：契约示例只列 `section/tokenBudget`，但 `request-facts` Provider
   需要 fact 正文；本卡允许可选 `facts[]`（仍受 Provider ACL + PDP 约束），需契约评审追认。
7. **`taskId` 可选**：契约请求体含 `taskId`；本卡允许省略（node-level 检索，审计 `taskId=null`），提供时由 RIT 绑定校验
   `task_run.session_id` 一致（测试用真实 `task_run` 行）。
8. **draft 直冻路径受限（明确标注）**：本轮**没有**实现「草稿直接冻结为 REFERENCE Entry」的生产捷径。KNOWLEDGE/CONTEXT
   Entry 只能来自已 PUBLISHED 版本（+PUBLISHED build / 已绑定 provider）。draft → 直冻被拒绝：KNOWLEDGE
   `KNOWLEDGE_VERSION_NOT_PUBLISHED`、CONTEXT `CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED`、build 未发布
   `KNOWLEDGE_INDEX_BUILD_NOT_FOUND/AMBIGUOUS`。这是契约 §3 的 fail-closed 语义，不是缺省降级。
9. **未执行（NOT RUN）**：真实 RAGFlow / 真实 ContextForge（O-02）、生产部署、`npm test` 全量（本轮按模块回归 + tsc）、
   真实 ERP 写操作、浏览器/控制台联调。
10. **P1-11 勘误收口（D1/D3）**：`providerRef` 的 name 现允许点（本注记 §1.2 与实现/测试同口径，历史非点式 ref 不变）；Studio
   `check-access`/`resolve` 始终过 PDP 已追认，见[勘误 D3](./phase2-p1-contract-errata-2026-11-25.md#3-d3--context-studio-pdp-行为追认总是求值-pdp)。

## 9. 域内新增错误码（不进入 `TARGET_ERROR_CODES`）

| 码 | HTTP | 触发 |
|---|---|---|
| `MF_INVALID_KNOWLEDGE_ENTRY` / `MF_INVALID_CONTEXT_ENTRY` | 422 | 字段缺失/非法 |
| `MF_ASSET_ID_REF_MISMATCH` | 422 | assetId ≠ ref |
| `MF_ENTRY_VERSION_LABEL_MISMATCH` | 422 | assetVersionId ≠ ref@version |
| `MF_REQUIRED_ENTRY_MISMATCH` | 422 | required ≠ mandatory |
| `MF_ACCESS_SCOPE_INVALID` | 422 | accessScope 语法非法 |
| `MF_ACCESS_SCOPE_MISMATCH` | 409 | tenant/org-position/user 不匹配 |
| `MF_ACCESS_SCOPE_NOT_GRANTED` | 409 | data-scope 不在 Grant |
| `MF_PROVIDER_REF_INVALID` | 422 | providerRef 格式非法 |
| `MF_INDEX_BUILD_MISMATCH` | 409 | build 与版本/租户不一致（生产端） |
| `MF_LEGACY_ENTRY_TYPE_FORBIDDEN` | 422 | 新产物出现 KB/MEMORY |
| `SM_REQUIRED_ENTRY_UNAVAILABLE` | 409 | required KNOWLEDGE/CONTEXT 被节点能力门裁掉 |
| `SM_KNOWLEDGE_NOT_GRANTED` | 409 | Grant 未声明该 KNOWLEDGE 能力（required） |
| `KNOWLEDGE_INDEX_BUILD_NOT_FOUND` / `KNOWLEDGE_INDEX_BUILD_AMBIGUOUS` | 409 | 生产者选择构建失败 |
| `KNOWLEDGE_VERSION_NOT_PUBLISHED` / `CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED` | 409 | 生产者引用未发布版本 |
| `RT_REQUEST_INVALID` | 422 | 请求结构非法 |
| `RT_SESSION_NOT_ACTIVE` / `RT_ENTRY_NOT_IN_SESSION` / `RT_ENTRY_VERSION_MISMATCH` | 409 | P2/P4 |
| `RT_LEASE_EXPIRED` / `RT_REVOCATION_EPOCH_STALE` | 403 | P3 |
| `RT_ENTRY_DELIVERY_UNSUPPORTED` | 422 | P5 |
| `RT_PROVIDER_RESULT_MISMATCH` / `RT_PROVIDER_RESULT_INVALID` | 502 | P9 反伪造/结果非法 |
| `RT_AUDIT_UNAVAILABLE` | 503 | P10 审计失败 |
| `KNOWLEDGE_ACCESS_DENIED` / `CONTEXT_RESOLVE_DENIED` | 403 | P8 PDP DENY |
| `KNOWLEDGE_PROVIDER_UNAVAILABLE` / `KNOWLEDGE_PROVIDER_DENIED` | 503/403 | P9 降级 |
| `CONTEXT_PROVIDER_DENIED`（= `CONTEXT_PROVIDER_ACCESS_DENIED`）/ `CONTEXT_PROVIDER_UNAVAILABLE` | 403/503 | P9 CONTEXT |
| `CONTEXT_REFERENCE_CLOSURE_INCOMPLETE` / `CONTEXT_REFERENCE_CONTENT_INTEGRITY_INVALID` / `CONTEXT_REFERENCE_VERIFICATION_MISSING` | 409 | M2 CONTEXT REFERENCE 闭包缺字段/摘要不符/无可消费验证结果（生产端拒绝签发 ReleaseManifest） |

复用既有：`MF_INVALID_ENTRY`、`MF_INVALID_DELIVERY`、`MF_INVALID_ENTRIES`、`MF_ENTRY_TYPE_UNSUPPORTED`、`MF_TOO_MANY_ENTRIES`、
`SM_CAPABILITY_ESCALATION`、`GRANT_*`、`SESSION_SUBSCRIPTION_*`、`CONTEXT_PROVIDER_ASSET_UNBOUND`、
`CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED`、`CONTEXT_PROVIDER_REF_MISMATCH`、`RUNTIME_IDENTITY_*`、`RUNTIME_AUDIT_UNAVAILABLE`。

## 10. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-14 | **M2 `ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE`**：CONTEXT metadata 白名单追加 `verificationDigest/evaluationRunId`（增量，历史验签兼容）；生产端五项 REFERENCE 闭包由 `governance/src/context/context-reference-closure.ts` 强制。 |
| 2026-11-26 | **P1-10 接线**：§8-2 关闭（`collectManifestEntries` 已接权威映射 + 采集器；BuildArtifact 增 knowledge/contexts 桶），见[实施注记](./phase2-p1-p1-10-production-wiring.md)。 |
| 2026-11-25 | **P1-11 勘误追认**：§1.2 providerRef 允许点（D1）；§8-10 Studio PDP 追认（D3）。 |
| 2026-11-25 | P1-5 初版：Entry 字段/等值/历史验签、能力门 + required、Grant 第五维、生产者映射与采集、
Runtime Resolve 10 检查点（RIT-only）、测试与文档。 |
