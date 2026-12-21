# P1 Manifest KNOWLEDGE / CONTEXT Entry（REFERENCE）与 Runtime Provider Resolve

- 状态：**PROPOSED（P1-1 契约）+ P1-11 勘误 D1/D3 已决议（ACCEPTED）**
- 版本：**v1.3（2026-12-01，D1-3-OBS 可观测性增补）**
- 日期：2026-12-01
- 归属：DELIV（Manifest）+ KCX（Provider）+ SEC（PDP）
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md` §3.3、§6 D2（FROZEN）；ADR-0016；ADR-0019
- 上游：[`phase2-p1-knowledge-model.md`](./phase2-p1-knowledge-model.md)、[`phase2-p1-asset-unified-contract.md`](./phase2-p1-asset-unified-contract.md)、[`phase2-ontology-artifact-delivery.md`](./phase2-ontology-artifact-delivery.md) §2、[`session-artifact-content.md`](./session-artifact-content.md)、[`session-observability.md`](./session-observability.md)
- 实现基线：`governance/src/delivery/session-manifest.ts`（`EntryType`/`DELIVERY_BY_TYPE`/`normalizeManifestEntries`/`buildSessionManifest`/`verifySessionManifest`）、`governance/src/asset-production.ts`（`collectManifestEntries`/`USAGE_TYPE_TO_ENTRY`）、`governance/src/context-service.ts`、`governance/src/context-studio.ts`

## 版本与变更记录

| 版本 | 日期 | 变更 |
|---|---|---|
| **v1.3** | 2026-12-01 | **D1-3-OBS 增补**：`relevance.invalidConfig` 进入响应与审计（配置非法不再静默）；配置非法输出结构化 WARN 日志；审计 `details.sources` 补来源元数据（chunkId/sourceRef/sourceVersion/contentDigest/score，不写正文）；新增消费方终止性契约 [`d1-3-agent-refusal-termination.md`](./d1-3-agent-refusal-termination.md)。默认关闭/阈值不变。 |
| **v1.2** | 2026-11-30 | **D1-3 增补**：KNOWLEDGE_SEARCH 增加最低相关性阈值（config 默认关闭/0）与 `EVIDENCE_INSUFFICIENT` 拒答；无命中语义由 `dataComplete:true` 改为 `false + refusal`；结果新增 `refusal`/`relevance`；审计 `reasonCode`/`details` 增补；tenant-a 校准、生产默认关闭。详见 [`p1-d1-3-relevance-refusal.md`](../ops/p1-d1-3-relevance-refusal.md)。 |
| **v1.1** | 2026-11-25 | **P1-11 契约勘误**（[决议全文](./phase2-p1-contract-errata-2026-11-25.md)）：§1.1 `providerRef` name 允许点（D1），与 §1.2 示例一致；新增 §4.6 Studio `check-access`/`resolve` 始终过 PDP 的追认（D3）；§9 变更记录。 |
| v1.0 | 2026-11-25 | P1-1 初版：ENTRY 字段冻结、P0 兼容映射、生产者映射、Runtime Resolve 10 检查点、节点能力门、ONTOLOGY 对照、错误码与验收。 |

> **一句话**：Manifest 只固定「取哪份知识的哪个版本与哪次索引、用哪个 provider、在什么范围内、是否必需」；正文由 Provider 在 Runtime 按当前 Session/Task 授权解析，每次检索都过 PDP，并返回来源+版本+digest。

## 1. Entry 字段冻结（KNOWLEDGE / CONTEXT）

### 1.1 字段表

| 字段 | 类型 | KNOWLEDGE | CONTEXT | 规则 |
|---|---|---|---|---|
| `type` | enum | `'KNOWLEDGE'` | `'CONTEXT'` | 新增 EntryType；`KB`/`MEMORY` 仅历史只读 |
| `assetId` | string | ✅ | ✅ | 资产逻辑 id；必须等于 `ref` |
| `assetVersionId` | string | ✅ | ✅ | `= <assetId>@<versionLabel>`，必须存在于 `asset_version` 且租户一致 |
| `indexBuildId` | string\|null | ✅ 非空 | ✅ 必须 `null`（键必须存在） | KNOWLEDGE 指向 `knowledge_index_build`；CONTEXT 显式 null |
| `providerRef` | string | ✅ | ✅ | `^[a-z0-9][a-z0-9._-]{0,127}@[0-9]+\.[0-9]+\.[0-9]+$`（P1-11 D1：name 允许点）；独立必填、不从 assetId/provider id 派生；必须与注册的 provider/adapter 一致 |
| `delivery` | enum | `'REFERENCE'` | `'REFERENCE'` | P1 唯一允许值；其它 → `MF_INVALID_DELIVERY` |
| `digest` | digest | ✅ | ✅ | `= asset_version.content_digest`（见 §1.3） |
| `accessScope` | string | ✅ | ✅ | 声明可用范围（非授权），语法见 §1.4 |
| `required` | boolean | ✅ | ✅ | `true` 表示缺失即 fail-closed |
| `ref` | string | ✅ | ✅ | P0 兼容字段，**必须等于** `assetId` |
| `version` | string | ✅ | ✅ | P0 兼容字段，`= asset_version.version`（标签） |
| `mandatory` | boolean | ✅ | ✅ | P0 兼容字段，**必须等于** `required` |
| `metadata` | object | 可选 | 可选 | 见 §1.5；不参与授权 |

### 1.2 冻结示例

```json
{
  "type": "KNOWLEDGE",
  "ref": "knowledge.mfg-craft-spec",
  "assetId": "knowledge.mfg-craft-spec",
  "version": "2.1.0",
  "assetVersionId": "knowledge.mfg-craft-spec@2.1.0",
  "indexBuildId": "kib.mfg-craft-spec.20261125.1",
  "providerRef": "ragflow-provider@1.0.0",
  "delivery": "REFERENCE",
  "digest": "sha256:9f2c…",
  "accessScope": "tenant:tenant-a",
  "required": true,
  "mandatory": true,
  "metadata": {
    "schemaVersion": "eaagp.knowledge/v2",
    "indexBuildDigest": "sha256:41ab…",
    "retrievalMode": "hybrid",
    "aclRef": "acl.knowledge.mfg-craft-spec@v5"
  }
}
```

```json
{
  "type": "CONTEXT",
  "ref": "context.mfg-order",
  "assetId": "context.mfg-order",
  "version": "1.2.0",
  "assetVersionId": "context.mfg-order@1.2.0",
  "indexBuildId": null,
  "providerRef": "cp.mfg-order-context@1.2.0",
  "delivery": "REFERENCE",
  "digest": "sha256:2d70…",
  "accessScope": "tenant:tenant-a",
  "required": true,
  "mandatory": true,
  "metadata": {
    "schemaVersion": "eaagp.context/v1",
    "supportedSections": ["work", "realtime"],
    "freshnessSeconds": 30,
    "sourceKind": "request-facts"
  }
}
```

> 示例中的 `cp.mfg-order-context@1.2.0` 在 **P1-11 D1** 后为合法形态（`name` 允许点）；示例与 §1.1 正则自此一致。历史非点式 ref（如 `ragflow-provider@1.0.0`）继续合法。

### 1.3 `digest` 语义

- `digest` **固定为** `asset_version.content_digest`，与 Entry 的 `assetVersionId` 一一对应；
- 可消费 Release 的 KNOWLEDGE 条目把验证结果放在 `metadata.indexBuildDigest`，且**只**等于已发布 `knowledge_index_build.verification_digest`。缺该字段则不能进入可消费 Release（422 `KNOWLEDGE_REFERENCE_INCOMPLETE`，`details.missingField=verificationResult`）。`build_spec_digest` 不能顶替验证结果。
- Index Build 读模型 `knowledgeIndexBuildView.indexBuildDigest` 在构建尚未写出 `verification_digest` 时仍可回显 `build_spec_digest`。那是构建视图，不是 Release 引用。
- 不允许用引擎 `index_version`、`updated_at`、`revision` 作为 `digest` 或校验依据。

### 1.4 `accessScope` 语法与校验（声明性，非授权）

```text
accessScope = ("tenant:" tenantId | "data-scope:" scopeName | "org-position:" positionId | "user:" userId)
tenantId/scopeName/positionId/userId 匹配 [A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}
```

Session 签发时（**检查点 S3**）：

| 情况 | 结果 |
|---|---|
| `tenant:<T>` 且 `T ≠ ReleaseManifest.tenantId` | 409 `MF_ACCESS_SCOPE_MISMATCH` |
| `data-scope:<S>` 且 `S ∉ Grant.allowedCapabilities.dataScopes` | 409 `MF_ACCESS_SCOPE_NOT_GRANTED` |
| `org-position:<P>` 且 `P ∉ SessionPrincipal.orgPositionIds` | 409 `MF_ACCESS_SCOPE_MISMATCH` |
| `user:<U>` 且 `U ≠ SessionPrincipal.userId` | 409 `MF_ACCESS_SCOPE_MISMATCH` |
| 语法非法 | 422 `MF_ACCESS_SCOPE_INVALID` |

> `accessScope` 只是「这个引用声明自己面向谁」，**不是**授权：运行期仍以 PDP + Provider ACL 为准（`Reference ≠ 权限绕过`）。

### 1.5 `metadata`（有界、非权威）

允许键（白名单，其它键忽略且不进入 digest 语义）：

- KNOWLEDGE：`schemaVersion`、`indexBuildDigest`、`retrievalMode`、`aclRef`、`contentLanguage`；
- CONTEXT：`schemaVersion`、`supportedSections`、`freshnessSeconds`、`sourceKind`；
- 通用：`note`（≤512 字符）。

禁止：正文、chunk、endpoint、secret、用户清单。超限（>8 KiB）→ `MF_INVALID_ENTRY`。

## 2. 与 P0 `ManifestEntry` 的兼容映射（实现约束）

P0 的 `ManifestEntry` 形状是 `{type, ref, version, digest, delivery, mandatory, metadata}`。P1 **不破坏**该形状，采用「超集 + 等值约束」：

| P1 冻结字段 | P0 字段 | 约束 |
|---|---|---|
| `assetId` | `ref` | 必须逐字相等，否则 `MF_ASSET_ID_REF_MISMATCH` |
| `assetVersionId` | （新增兄弟字段，ONTOLOGY 已有先例） | 必须等于 `ref + '@' + version`，否则 `MF_ENTRY_VERSION_LABEL_MISMATCH` |
| `required` | `mandatory` | 必须相等，否则 `MF_REQUIRED_ENTRY_MISMATCH` |
| `indexBuildId`/`providerRef`/`accessScope` | （新增兄弟字段） | 见 §1.1 |
| `digest` | `digest` | 必须匹配 `^sha256:[0-9a-f]{64}$`（既有 `assertDigest`） |

`normalizeManifestEntries` 必须按 §1 对 KNOWLEDGE/CONTEXT 做 fail-closed 的**结构校验**（纯函数，无 DB）；`assetVersionId` 存在性、租户一致、版本/构建状态等**数据库校验**必须在生产者（`collectManifestEntries`）与 Session 签发前完成，并映射为 §7 的错误码。`verifySessionManifest` 复用同一结构校验即可获得相同形状检查（数据库事实由签发时已固定并被签名覆盖）。

### 2.1 `EntryType` 与投递通道（`DELIVERY_BY_TYPE`）

```text
EntryType = 'ROLE'|'SKILL'|'TOOL'|'KB'(legacy)|'POLICY'|'MODEL'|'MEMORY'(legacy)|'RUNTIME'
          | 'ONTOLOGY'|'KNOWLEDGE'|'CONTEXT'
DELIVERY_BY_TYPE.KNOWLEDGE = ['REFERENCE']
DELIVERY_BY_TYPE.CONTEXT   = ['REFERENCE']
DEFAULT_MANDATORY.KNOWLEDGE = false
DEFAULT_MANDATORY.CONTEXT   = true
```

- `KB`：仅 `['CONNECTOR']` 保留读取；新构建不得产出（`MF_LEGACY_ENTRY_TYPE_FORBIDDEN`）；
- `MEMORY`：保留读取；CONTEXT 取代其语义，新构建不得产出。

### 2.2 capability 维度（P0 兼容扩展，必修）

P0 的 `capabilityIndex`/`effectiveCapabilities` 只有 `skills/tools/contexts` 三维，KB/MEMORY 分别映射到 tools/contexts。P1 必须扩为：

```text
capabilityIndex:
  SKILL     → capabilities.skills      （entry.ref@version）
  TOOL      → capabilities.tools       （entry.ref@version）
  KNOWLEDGE → capabilities.knowledge   （entry.ref@version，P1 新增）
  CONTEXT   → capabilities.contexts    （entry.ref@version）
  MEMORY    → capabilities.contexts    （legacy 只读，兼容）
effectiveCapabilities:
  维度 = skills/tools/knowledge/contexts/dataScopes（五项均做「Grant ⊆ Release」的越界检查）
```

- Grant 侧 `AllowedCapabilities` 同步新增 `knowledge: [{knowledgeId, version, contentDigest}]`（见 MKT 契约 §2.4）；
- **兼容规则**：`canonicalCapabilities` 仅在 `knowledge` 非空时输出该键，历史 Grant 的 `capabilityDigest` 逐字节不变（契约测试锁定）；
- 越界：Grant 声明了 Release 未包含的 knowledge 能力 → `SM_CAPABILITY_ESCALATION`（409），与 tools/skills 同口径；
- **未授权即不下发（fail-closed）**：`Grant.allowedCapabilities.knowledge` 未包含某个 KNOWLEDGE Entry 时——
  - `required=false`：该 Entry 从 Session 中裁掉，`limitations` 记录 `SM_KNOWLEDGE_NOT_GRANTED` 与 assetId；
  - `required=true`：签发失败 `409 SM_KNOWLEDGE_NOT_GRANTED`。
  这保证「能力只减不增」，不依赖运行期 PDP 兜底；历史 Release 无 KNOWLEDGE Entry，因此旧 Grant 不受影响。

## 3. 生产者映射（`collectManifestEntries`）

```text
role_package_assets.usage_type   →  entry.type
  'knowledge'                    →  'KNOWLEDGE'
  'contexts'                     →  'CONTEXT'
  'tools'                        →  'TOOL'（不变）
  'ontologies'                   →  'ONTOLOGY'（不变）
```

KNOWLEDGE 分支必须固定：

1. 版本 `lifecycle_state === 'PUBLISHED'`；
2. 该版本存在 `status='PUBLISHED'` 的 `knowledge_index_build`，取**显式指定**的那个。显式指定位置 = `role_package_assets.resolved_config.indexBuildId`（P1 冻结：不新增列，复用既有 JSONB；写入后 RolePackage digest 覆盖它）；若未指定且只有一个 PUBLISHED build，可自动选择并记录理由；多个且未指定 → `KNOWLEDGE_INDEX_BUILD_AMBIGUOUS`；
3. `required` 取 `resolved_config.required`，缺省 = 版本内容 `required`；两者都不存在 → Entry 校验失败 `MF_INVALID_KNOWLEDGE_ENTRY`；
4. `digest = asset_version.content_digest`（内容完整性）。`metadata.indexBuildDigest` 只取该 build 的 `verification_digest`（验证结果），不回落到 `build_spec_digest`。
5. `accessScope` 取版本内容 `tenant` 维度（默认 `tenant:<release.tenantId>`），不允许生产者自由填写其它租户；`resolved_config.accessScope` 只能收窄（`data-scope`/`org-position`/`user`），不能放宽为其它租户。`accessScope` 与外部 ACL 都不是授权：外部 ACL 被当作 PDP 跳过时拒绝。

KNOWLEDGE 进入可消费 Release 前，还要由 `governance/src/knowledge/knowledge-release-reference.ts` 的 `bindKnowledgeReleaseReference` 收齐五项引用。缺任一字段 → 422 `KNOWLEDGE_REFERENCE_INCOMPLETE`，不写 `release_manifest` 行。五项与 Entry 字段的对应是：

| 引用字段 | Entry 位置 | 规则 |
|---|---|---|
| `provider` | `providerRef` | `knowledge.*` 资产必须匹配 `<name>@<major.minor.patch>` |
| `exactVersion` | `version` | 非空，拒绝 `latest` / `stable` |
| `identity` | `assetVersionId` | 必须等于 `assetId@exactVersion`；引擎表或 dataset 不是身份 |
| `contentIntegrity` | `digest` | `asset_version.content_digest`；`knowledge.*` 必须是 `sha256:<64 lowercase hex>`。不是外部正文 |
| `verificationResult` | `metadata.indexBuildDigest` | 只取 `verification_digest` |

历史非 `knowledge.*` 身份（例如既有夹具 `kb.*`）仍要这五项非空，且身份必须是 `assetId@exactVersion`，但不把新的 provider/digest 正则套到旧短摘要上。外部正文不得进入 BuildArtifact 或 Release 条目。

CONTEXT 分支必须固定：

1. provider 版本 `lifecycle_state === 'PUBLISHED'`；
2. `context_provider_definitions.asset_version_id = version.id` 且 `status='active'`（未绑定 → `CONTEXT_PROVIDER_ASSET_UNBOUND`）；
3. `indexBuildId = null`；`providerRef = provider_definitions.provider_ref`；
4. `required` 取 `resolved_config.required`，缺省 = 版本内容 `required`（P1 默认 `true`）。

> P0 `USAGE_TYPE_TO_ENTRY` 的 `knowledge→'KB'`、`contexts→'MEMORY'` 必须在 P1-5 改为上表，并删除 `KB` 产出分支（保留读取）。

## 4. Runtime Provider Resolve 时序（权威）

### 4.1 端点

```text
POST /api/v1/runtime/resolve
Authorization: RIT（P1-7；过渡期见 ADR-0018）
Body:
{
  "schemaVersion": "eaagp.runtime-resolve/v1",
  "sessionId": "ses-...",
  "taskId": "task-...",
  "entryRef": "knowledge.mfg-craft-spec",          // = Entry.assetId
  "assetVersionId": "knowledge.mfg-craft-spec@2.1.0", // 必须与 Manifest 一致
  "indexBuildId": "kib.mfg-craft-spec.20261125.1",   // KNOWLEDGE 必填；CONTEXT 必须省略或 null
  "kind": "KNOWLEDGE_SEARCH",                        // KNOWLEDGE_SEARCH | CONTEXT_RESOLVE
  "request": {
    "query": "304 不锈钢 替代料 限制",
    "topK": 8,
    "filters": { "documentIds": ["doc-001"] },
    "section": "work",
    "tokenBudget": 4000
  }
}
```

响应：

```json
{
  "schemaVersion": "eaagp.runtime-resolve-result/v1",
  "entryRef": "knowledge.mfg-craft-spec",
  "assetVersionId": "knowledge.mfg-craft-spec@2.1.0",
  "indexBuildId": "kib.mfg-craft-spec.20261125.1",
  "providerRef": "ragflow-provider@1.0.0",
  "delivery": "REFERENCE",
  "dataComplete": true,
  "items": [
    {
      "chunkId": "doc-014#c7",
      "section": "work",
      "title": "304 不锈钢替代料使用限制",
      "text": "……",
      "sourceRef": "doc-014",
      "sourceVersion": "gen-2026-11-20",
      "contentDigest": "sha256:…",
      "assetVersionId": "knowledge.mfg-craft-spec@2.1.0",
      "indexBuildId": "kib.mfg-craft-spec.20261125.1",
      "locator": { "documentId": "doc-014", "chunkIndex": 7 }
    }
  ],
  "limitations": [],
  "contextHash": null,
  "decisionId": "dec-...",
  "auditId": "rau-...",
  "observedAt": "2026-11-25T...Z",
  "expiresAt": "2026-11-25T...Z",
  "refusal": null,
  "relevance": {
    "gate": "off",
    "applied": false,
    "policyVersion": "d1-3-relevance-gate-v1",
    "threshold": 0,
    "thresholdSource": "none",
    "enabled": false,
    "tenantMatched": false,
    "candidateCount": 1,
    "returnedCount": 1,
    "filteredCount": 0,
    "topScore": 0.82,
    "invalidConfig": []
  }
}
```

> `refusal` / `relevance` 为 D1-3 新增的**可选/增补字段**；`refusal=null` 表示未拒答。默认配置（gate off、阈值 0）下行为与 v1.1 一致，唯一例外是「检索无命中」改为明确的 `EVIDENCE_INSUFFICIENT` 拒答（见 §4.4）。

### 4.2 检查点顺序（固定，fail-closed）

| # | 检查点 | 失败 | 说明 |
|---|---|---|---|
| P1 | Runtime Identity 验签（iss/aud/kid/exp/nbf/tenant/scope/撤销） | 401 `RUNTIME_IDENTITY_*` | ADR-0018 |
| P2 | Session 存在且状态 ∈ `{MANIFEST_READY, LOADING, READY, DEGRADED_READY, ACTIVE}` | 409 `RT_SESSION_NOT_ACTIVE` | 终态会话拒绝 |
| P3 | Lease 未过期、`revocationEpoch` 与 Manifest 一致 | 403 `RT_LEASE_EXPIRED` / `RT_REVOCATION_EPOCH_STALE` | 撤销即时性 |
| P4 | Manifest Entry 存在且 `assetVersionId`/`indexBuildId`/`providerRef` 与请求逐字一致 | 409 `RT_ENTRY_NOT_IN_SESSION` / `RT_ENTRY_VERSION_MISMATCH` | 防任意选版 |
| P5 | Entry `delivery === 'REFERENCE'` | 422 `RT_ENTRY_DELIVERY_UNSUPPORTED` | P1 唯一通道 |
| P6 | Grant ACTIVE、未过期、未撤销、tenant/subject 匹配 | 403 `GRANT_*`（既有码） | 复用 `assertGrantEligible` 语义 |
| P7 | Subscription（若启用）ACTIVE | 403 `SESSION_SUBSCRIPTION_INACTIVE` | P1-6 |
| P8 | PDP：`action`/`resource` 见 §4.3 | 403 `KNOWLEDGE_ACCESS_DENIED` / `CONTEXT_RESOLVE_DENIED` | 每**次**求值；写 `authorization_decisions` |
| P9 | Provider 解析 + Provider ACL + 绑定回显校验 | 见 §4.4 | 不触达 Provider 即无内容 |
| P10 | 审计 + 使用记录 | 审计失败 → 503 `RT_AUDIT_UNAVAILABLE`（fail-closed） | 先审计后返回 |

- **P1 不启用 Decision 缓存**（`decision-cache` 保持默认关闭），避免撤销/过期被缓存延迟；
- 任何一步异常都必须落一条 DENY/失败审计，且不返回部分内容。

### 4.3 PDP 动作与资源

| Entry 类型 | `action` | `resource` |
|---|---|---|
| KNOWLEDGE | `knowledge.retrieve` | `knowledge:<assetId>@<versionLabel>` |
| CONTEXT | `context.resolve` | `context-provider:<providerRef>` |

Principal：`kind='node'`（或 `service`），`subjectId=runtimeIdentity`，`tenantIds=[tenant]`，`attributes={nodeId, resourceId, sessionId, taskId, grantId, delegatedBy, orgPositionIds}`，`runtimeBinding={nodeId, resourceId, sessionId, manifestDigest, revocationEpoch}`。
策略：不新增「管理员基线放行」；由 E2E/生产**显式 DB policy** 授予 node 主体对应 action/resource（data_scope=租户）。

### 4.4 Provider 返回校验（反伪造）

Provider 返回的每一项必须满足：

1. `assetVersionId` / `indexBuildId` / `providerRef` 与请求逐字一致（不一致 → 502 `RT_PROVIDER_RESULT_MISMATCH`，拒绝整批）；
2. `contentDigest` 可复算（`digestContent(text)` 或 provider 声明算法）且与 `sourceVersion` 绑定；
3. 命中条目必须来自 Entry 指定 build；不得返回其它版本/其它 build 的 chunk；
4. `itemCount ≤ request.topK`；超限 → 502 `RT_PROVIDER_RESULT_INVALID`。

降级语义：

| 情况 | `required=true` | `required=false` |
|---|---|---|
| Provider 不可用 | 503 `KNOWLEDGE_PROVIDER_UNAVAILABLE`（fail-closed） | 200 + `dataComplete:false` + `limitations:['KNOWLEDGE_PROVIDER_UNAVAILABLE']`，审计标记 |
| 检索无命中 | 200 + 空 `items` + `dataComplete:false` + `limitations:['EVIDENCE_INSUFFICIENT']` + `refusal.reason='NO_EVIDENCE'`（D1-3） | 同左 |
| Provider ACL 全部拒绝 | 403 `KNOWLEDGE_PROVIDER_DENIED`（不返回任何 chunk） | 200 + 空 + `limitations:['PROVIDER_DENIED']` + `deniedCount` |
| Entry 被从 Session 中裁掉（节点能力缺失） | Session 签发已失败（见 §5） | 409 `RT_ENTRY_NOT_IN_SESSION` |

**D1-3 增补（2026-11-30，Human 授权）**：

- KNOWLEDGE_SEARCH 在 P9 反伪造校验之后、P10 审计之前增加证据充分性判定：
  - 配置 `KNOWLEDGE_RELEVANCE_GATE_ENABLED`（默认 false）/ `KNOWLEDGE_RELEVANCE_MIN_SCORE`（默认未设置→资产 `retrieval.scoreThreshold`→0）/ `KNOWLEDGE_RELEVANCE_TENANTS`（默认空=不生效，无全局开关）/ `KNOWLEDGE_RELEVANCE_POLICY_VERSION`（默认 `d1-3-relevance-gate-v1`）；
  - 生效租户内：保留 `score >= threshold` 的条目；全部低于阈值 → 200 + `dataComplete:false` + `limitations:['EVIDENCE_INSUFFICIENT']` + `refusal.reason='BELOW_RELEVANCE_THRESHOLD'` + `threshold/score/policyVersion`；无可用 score → `SCORE_UNAVAILABLE`（fail-closed）；
  - 拒答时 `items=[]`；`refusal.candidates` 只含 `chunkId/sourceRef/sourceVersion/contentDigest/score`，**不含正文**；
  - `providerDeniedAll` 仍是 `PROVIDER_DENIED`，不得改写为 `EVIDENCE_INSUFFICIENT`。
- **D1-3-OBS（2026-12-01）**：配置非法（`ENABLED_NOT_BOOLEAN` / `MIN_SCORE_NOT_IN_0_1` / `ASSET_SCORE_THRESHOLD_NOT_IN_0_1`）不再静默——
  `relevance.invalidConfig` 随响应与审计回显；运行时/启动输出结构化 WARN 日志（含 `MIN_SCORE` 回退 `0` 的明确提示）。
  fail-safe 语义不变（不抛异常、不 5xx、gate 默认仍关闭）。消费方终止性/展示要求见
  [`d1-3-agent-refusal-termination.md`](./d1-3-agent-refusal-termination.md)。
- 生产默认关闭；tenant-a 校准与阈值依据见 [`p1-d1-3-relevance-refusal.md`](../ops/p1-d1-3-relevance-refusal.md)。

### 4.5 审计与使用记录

每次 Resolve 必须：

- 写 `authorization_decisions`（PDP Decision，`decisionId` 回显）；
- 写 `runtime_audit_event`：`{eventId, action: 'knowledge.retrieve'|'context.resolve', entryRef, assetVersionId, indexBuildId, providerRef, digest, itemCount, deniedCount, dataComplete, decisionId, runtimeIdentity, tenantId, sessionId, taskId, grantId, delegatedBy, outcome, occurredAt}`；
- D1-3：拒答时 `outcome` 仍为 `PERMIT`（PDP 已放行），但 `reasonCode='EVIDENCE_INSUFFICIENT'`、`dataComplete=false`、`itemCount=0`；`details.refusal` / `details.relevance` 记录策略版本、阈值、topScore、候选来源元数据；
- D1-3-OBS：`details.relevance.invalidConfig` 记录配置校验失败原因（合法时为空数组）；`details.sources` 记录本次返回条目的来源元数据 `chunkId/sourceRef/sourceVersion/contentDigest/score`（最多 50 条，**不写正文/查询原文**）；
- 不写检索正文全文（只写 digest 与来源引用）；敏感字段按 `redactionProfile` 处理。

### 4.6 Studio `check-access` / `resolve` 的 PDP 口径（P1-11 D3 追认）

`POST /api/v1/context-providers/:id/check-access` 与 `.../resolve` 是 **Studio/调试入口**（ADR-0019 决策 6），不是 Agent 运行路径：

1. **每次**调用都求值 PDP：`action='context.resolve'`、`resource='context-provider:<providerRef>'`、`data_scope=资产租户`；**不启用 Decision 缓存**；PERMIT/DENY 均落 `authorization_decisions`。
2. **不设管理员基线放行**：无匹配 allow policy → `403 CONTEXT_RESOLVE_DENIED`。这是 P0 → P1 的有意安全收紧（历史 Studio 未种子 policy 会 403）；历史租户必须按租户/角色显式回填 policy（见[勘误 D3 §3.3](./phase2-p1-contract-errata-2026-11-25.md#33-历史租户回填显式可审计)）。
3. `describe` 不受影响（不返回内容、不触达外部系统）；`resolve` 始终要求已绑定资产（未绑定 → 409 `CONTEXT_PROVIDER_ASSET_UNBOUND`），`check-access` 仅在 Session 语义（body 含 `sessionId/taskId/grantId`）下要求绑定。
4. **Studio PERMIT 不是运行授权**：Agent 运行必须走 §4 的 `POST /api/v1/runtime/resolve`（RIT + Session Manifest Entry + PDP + 审计）；不得用 Studio 结果替代 P1-9 场景 A/B 的端到端证据。

## 5. 会话签发时的 Entry 处理（`buildSessionManifest`）

1. ReleaseManifest 中 KNOWLEDGE/CONTEXT Entry 照常进入 `normalizeManifestEntries`；
2. **节点能力门**（对齐 ONTOLOGY 的 capability gate）：
   - `knowledge.reference.v1`：节点上报才下 KNOWLEDGE；
   - `context.provider.v1`：节点上报才下 CONTEXT；
   - 判定优先级：显式覆盖 > 节点 `capabilities` > 环境变量（默认关闭）；
3. 被门挡住时：
   - `required=false`：从 entries 过滤 + `limitations` 记录原因（不得静默丢弃）；
   - `required=true`：**签发失败** `409 SM_REQUIRED_ENTRY_UNAVAILABLE`（比 ONTOLOGY 更严格：知识证据是场景 A 的必需输入）；
4. Session 签发后不得再用 ReleaseManifest 增补 Entry；`indexBuildId` 在会话内不可变；
5. 会话内 build 被废弃/版本被废弃：下次 Resolve 在 P4/P9 拒绝（不回落旧内容）。

## 6. 与 ONTOLOGY Entry 的兼容对照

| 维度 | ONTOLOGY（P0 FROZEN） | KNOWLEDGE/CONTEXT（P1） |
|---|---|---|
| Entry 类型 | `ONTOLOGY` | `KNOWLEDGE` / `CONTEXT` |
| 交付通道 | `ARTIFACT`（字节=digest） | `REFERENCE`（无字节） |
| 版本字段 | `ref` + `assetVersionId` + `version` | 同左 |
| 额外固定 | `metadata.schemaVersion/compilerVersion/sourceDigest/toolRefs[]` | `indexBuildId`/`providerRef`/`accessScope`/`required` |
| 节点能力门 | `ontology.artifact.v1`；缺失则不下发 + limitation | `knowledge.reference.v1` / `context.provider.v1`；required 缺失 → 签发失败 |
| Manifest 大小 | 含 ARTIFACT 元数据 | 仅元数据（≤4 KiB/Entry 建议） |
| 授权 | 注入 ≠ 授权；调用经 PDP | 同左，每次检索 PDP |
| 兼容 | 与新类型可共存于同一 Session | 不改变 ONTOLOGY 语义 |

## 7. 错误码（域内新增，不进入 `TARGET_ERROR_CODES`）

| 码 | HTTP | 触发 |
|---|---|---|
| `MF_INVALID_KNOWLEDGE_ENTRY` | 422 | KNOWLEDGE Entry 字段缺失/非法 |
| `MF_INVALID_CONTEXT_ENTRY` | 422 | CONTEXT Entry 字段缺失/非法 |
| `MF_ASSET_ID_REF_MISMATCH` | 422 | `assetId ≠ ref` |
| `MF_ENTRY_VERSION_LABEL_MISMATCH` | 422 | `assetVersionId ≠ ref@version` |
| `MF_REQUIRED_ENTRY_MISMATCH` | 422 | `required ≠ mandatory` |
| `MF_ACCESS_SCOPE_INVALID` | 422 | `accessScope` 语法非法 |
| `MF_ACCESS_SCOPE_MISMATCH` | 409 | 租户/岗位/用户范围不匹配 |
| `MF_ACCESS_SCOPE_NOT_GRANTED` | 409 | data-scope 不在 Grant 内 |
| `MF_PROVIDER_REF_INVALID` | 422 | `providerRef` 格式非法 |
| `MF_INDEX_BUILD_MISMATCH` | 409 | Entry 的 build 与版本不一致 |
| `MF_LEGACY_ENTRY_TYPE_FORBIDDEN` | 422 | 新产物出现 `KB`/`MEMORY` |
| `SM_REQUIRED_ENTRY_UNAVAILABLE` | 409 | required Entry 被能力门裁掉 |
| `SM_KNOWLEDGE_NOT_GRANTED` | 409 | Grant 未声明该 KNOWLEDGE 能力（required 时签发失败；非 required 时裁掉并记 limitation） |
| `RT_SESSION_NOT_ACTIVE` | 409 | 会话非开口状态 |
| `RT_LEASE_EXPIRED` | 403 | Lease 过期 |
| `RT_REVOCATION_EPOCH_STALE` | 403 | 撤销纪元落后 |
| `RT_ENTRY_NOT_IN_SESSION` | 409 | 请求的 Entry/版本不在本会话 Manifest |
| `RT_ENTRY_VERSION_MISMATCH` | 409 | 请求版本/build/provider 与 Manifest 不一致 |
| `RT_ENTRY_DELIVERY_UNSUPPORTED` | 422 | 非 REFERENCE |
| `RT_PROVIDER_RESULT_MISMATCH` | 502 | Provider 回显与请求不一致 |
| `RT_PROVIDER_RESULT_INVALID` | 502 | 结果结构/数量非法 |
| `RT_AUDIT_UNAVAILABLE` | 503 | 审计写入失败（fail-closed） |
| `KNOWLEDGE_ACCESS_DENIED` | 403 | PDP DENY |
| `CONTEXT_RESOLVE_DENIED` | 403 | PDP DENY |
| `KNOWLEDGE_PROVIDER_UNAVAILABLE` | 503 | Provider 不可用且 required |
| `KNOWLEDGE_INDEX_BUILD_AMBIGUOUS` | 409 | 多 PUBLISHED build 且未显式指定 |
| `KNOWLEDGE_REFERENCE_INCOMPLETE` | 422 | 可消费 Release 的 KNOWLEDGE 引用缺 Provider、精确版本、身份、内容完整性或验证结果之一。HTTP 错误信封 `error.details.missingField` 指出缺的那一项 |
| `KNOWLEDGE_EXTERNAL_ACL_NOT_AUTHORITY` | 422 | `resolved_config` 或版本 ACL 把外部 ACL 当成授权，或用来跳过 PDP |
| `KNOWLEDGE_EXTERNAL_MODEL_NOT_ASSET` | 422 | 引擎表结构（如 `engineTable` / `tableSchema`）被当成 Asset Model |
| `KNOWLEDGE_EXTERNAL_BODY_FORBIDDEN` | 422 | Release 引用或 BuildArtifact 投影复制了外部正文 |

## 8. 验收用例

- **MF-01**：KNOWLEDGE Entry 全字段合法 → SessionManifest 签发成功，`verifySessionManifest` 通过，签名覆盖 Entry。
- **MF-02**：`assetId ≠ ref` / `required ≠ mandatory` / `assetVersionId` 标签不匹配 → 分别 `MF_ASSET_ID_REF_MISMATCH` / `MF_REQUIRED_ENTRY_MISMATCH` / `MF_ENTRY_VERSION_LABEL_MISMATCH`。
- **MF-03**：KNOWLEDGE `delivery='CONNECTOR'` → `MF_INVALID_DELIVERY`；CONTEXT `delivery='ARTIFACT'` → 同。
- **MF-04**：CONTEXT `indexBuildId` 缺失或非 null → `MF_INVALID_CONTEXT_ENTRY`；KNOWLEDGE `indexBuildId=null` → `MF_INVALID_KNOWLEDGE_ENTRY`。
- **MF-05**：`accessScope='tenant:tenant-b'` 而 release 租户为 `tenant-a` → `MF_ACCESS_SCOPE_MISMATCH`；`data-scope:x` 不在 Grant → `MF_ACCESS_SCOPE_NOT_GRANTED`。
- **MF-06**：节点未上报 `knowledge.reference.v1`，Entry `required=false` → Entry 被裁 + `limitations` 含原因；`required=true` → 签发失败 `SM_REQUIRED_ENTRY_UNAVAILABLE`。
- **MF-07**：Runtime Resolve 请求一个不在 Manifest 的 `assetVersionId` → `RT_ENTRY_VERSION_MISMATCH`，且**不**触达 Provider（断言无 provider 调用日志）。
- **MF-08**：PDP DENY → 403 `KNOWLEDGE_ACCESS_DENIED`，`authorization_decisions` 1 行 DENY，`runtime_audit_event` 1 行 DENY，响应无任何 chunk。
- **MF-09**：Provider 返回 `assetVersionId` 与请求不一致 → 502 `RT_PROVIDER_RESULT_MISMATCH`，整批丢弃。
- **MF-10**：`required=true` + Provider 不可用 → 503 `KNOWLEDGE_PROVIDER_UNAVAILABLE`；`required=false` → 200 `dataComplete:false` + limitation。
- **MF-11**：`KB` Entry 出现在新 ReleaseManifest → `MF_LEGACY_ENTRY_TYPE_FORBIDDEN`；历史 `KB` Manifest 仍可验签。
- **MF-12**：ONTOLOGY + KNOWLEDGE + CONTEXT 三类 Entry 共存 → 同一 Session 全部进入，各自能力门独立生效。
- **MF-13**：Grant 未声明 knowledge 能力但 Release 含 KNOWLEDGE Entry → `required=true` 时 `SM_KNOWLEDGE_NOT_GRANTED`、`required=false` 时 Entry 被裁并记 limitation；Grant 声明 Release 未包含的 knowledge 能力 → `SM_CAPABILITY_ESCALATION`。
- **MF-14**：历史 Grant 行（无 `knowledge` 键）的 `capabilityDigest` 重算与 P0 存储值逐字相等（兼容锁定）。
- **MF-15**：`normalizeManifestEntries` 对 KNOWLEDGE/CONTEXT 的结构校验不依赖 DB（纯函数单测：伪造/缺字段全部 422）；DB 存在性错误由签发路径返回 409（两者错误码不混用）。

## 9. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-14 | **ACX-A-TYPE-KNOWLEDGE.REFERENCE-CLOSURE**：§1.3 / §3 改为可消费 Release 的 `indexBuildDigest` 只取 `verification_digest`，缺则 422 `KNOWLEDGE_REFERENCE_INCOMPLETE`。§3 写入五项引用与 `knowledge-release-reference.ts`。§7 增加四个错误码。不把本行写成新的已接受契约版本。 |
| 2026-12-01 | **v1.3（D1-3-OBS）**：`relevance.invalidConfig` 随响应/审计回显；非法配置输出 WARN 日志（`MIN_SCORE` 非法明确提示阈值回退 0）；审计 `details.sources` 补来源元数据；新增 [`d1-3-agent-refusal-termination.md`](./d1-3-agent-refusal-termination.md) 消费方终止性契约。默认关闭不变。 |
| 2026-11-30 | **v1.2（D1-3 增补）**：KNOWLEDGE_SEARCH 最低相关性阈值 + `EVIDENCE_INSUFFICIENT` 拒答；无命中语义由 `dataComplete:true` 改为 `false + refusal`；结果新增 `refusal`/`relevance`；审计 `reasonCode`/`details` 增补；tenant-a 校准、生产默认关闭。 |
| 2026-11-25 | **v1.1（P1-11 勘误）**：§1.1 `providerRef` 允许点（D1），§1.2 示例合法化说明；新增 §4.6 Studio `check-access`/`resolve` 始终过 PDP 的追认（D3）与运行路径边界。 |
| 2026-11-25 | P1-1 初版：ENTRY 字段冻结、P0 兼容映射、生产者映射、Runtime Resolve 10 检查点、节点能力门、ONTOLOGY 对照、错误码与验收。 |
