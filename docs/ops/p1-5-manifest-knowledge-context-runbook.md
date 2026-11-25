# P1-5 运行手册：Manifest KNOWLEDGE/CONTEXT REFERENCE 签发与 Runtime Resolve

- 适用：P1-5（`feat/eaagp001-ontology-skill`）
- 契约：[`../contracts/phase2-p1-manifest-knowledge-context.md`](../contracts/phase2-p1-manifest-knowledge-context.md)
- 实施注记：[`../contracts/phase2-p1-manifest-knowledge-context-implementation-notes.md`](../contracts/phase2-p1-manifest-knowledge-context-implementation-notes.md)
- 场景 A：[`p1-5-scenario-a-knowledge-context-usage.md`](./p1-5-scenario-a-knowledge-context-usage.md)
- 真实性边界：RAGFlow Adapter 默认 `mock`；真实 RAGFlow / ContextForge **NOT RUN**（O-02）。本手册不构成真机验收结论。

## 1. 前置条件

### 1.1 治理进程环境变量

| 变量 | 作用 | 取值 |
|---|---|---|
| `DELIV_SESSION_MANIFEST_PRIVATE_KEY` / `_PUBLIC_KEY` | SessionManifest 签名（用途隔离） | Ed25519 PEM；缺省仅 `AUTH_DISABLED=true` 用进程内临时密钥 |
| `DELIV_SESSION_LEASE_PRIVATE_KEY` / `_PUBLIC_KEY` | SessionLease 签名（与 Manifest 不同密钥） | 同上 |
| `RELEASE_SIGNING_PRIVATE_KEY` / `_PUBLIC_KEY` | ReleaseManifest 签名 | Ed25519 PEM |
| `RELEASE_TRUSTED_PUBLIC_KEYS` | 会话签发时的 Release 信任库（`[{keyId, publicKey}]`） | JSON；生产必填 |
| `RUNTIME_IDENTITY_PRIVATE_KEY` / `RUNTIME_IDENTITY_KEY_PURPOSE=runtime-identity` | RIT 签发密钥 | Ed25519 PEM |
| `RUNTIME_IDENTITY_MODE=enforce` / `RUNTIME_IDENTITY_LEGACY_JWT=deny` | 运行侧身份强制 | P1-9 前保持 enforce |
| `EAAGP_KNOWLEDGE_REFERENCE_DELIVERY` / `EAAGP_CONTEXT_PROVIDER_DELIVERY` | 未上报 capability 的旧节点回退开关 | 默认关闭；**仅灰度/测试显式开启** |
| `RAGFLOW_ADAPTER_MODE` | Knowledge 检索引擎 | `mock`（默认）/ `ragflow`（需 endpoint + SecretRef，真实引擎 NOT RUN） |
| `market.subscription.required`（env `MARKET_SUBSCRIPTION_REQUIRED`） | P7 Subscription 检查点 | 默认 false（不查库） |

### 1.2 节点能力（二进制事实，不是授权）

节点心跳/注册必须上报：

```text
knowledge.reference.v1   → 否则不下发 KNOWLEDGE（required=true 时签发失败）
context.provider.v1      → 否则不下发 CONTEXT（required=true 时签发失败）
```

### 1.3 资产前置

- KNOWLEDGE：`asset_version.lifecycle_state='PUBLISHED'`，且存在 `knowledge_index_build.status='PUBLISHED'`。
- CONTEXT：`context_provider_definitions` 已绑定 `asset_version_id`（`eaagp.context/v1`，PUBLISHED）且 `status='active'`。

## 2. 签发（ReleaseManifest → SessionManifest）

### 2.1 绑定 RolePackage（生产者入口）

```sql
-- P1 映射：knowledge → KNOWLEDGE，contexts → CONTEXT（新构建不得再写 KB/MEMORY）
INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type, resolved_config)
VALUES
  ('<rolePackageId>', 'knowledge.mfg-craft-spec@2.1.0', 'knowledge',
   '{"indexBuildId":"kib.mfg-craft-spec.20261125.1","required":true}'::jsonb),
  ('<rolePackageId>', 'context.mfg-order@1.2.0', 'contexts', '{"required":true}'::jsonb);
```

`resolved_config` 语义：

- `indexBuildId`：显式选择索引构建（同一版本多个 PUBLISHED build 时**必须**显式，否则
  `KNOWLEDGE_INDEX_BUILD_AMBIGUOUS`）；写入后由 RolePackage digest 覆盖。
- `required`：覆盖版本内容的 `required`。KNOWLEDGE 两处都不存在 → 422；CONTEXT 缺省 true。
- `accessScope`：只能收窄（`data-scope:` / `org-position:` / `user:`），不能改成其它租户（409 `MF_ACCESS_SCOPE_MISMATCH`）。

检查采集结果（只读）：

```sql
SELECT asset_version_id, usage_type, resolved_config FROM role_package_assets WHERE role_package_id='<rolePackageId>';
```

### 2.2 生产 ReleaseManifest

契约目标态是 `collectManifestEntries` 原生分支；P1-5 受 O-03 约束未改 `asset-production.ts`，两种可用路径：

1. **包装签发（当前可执行）**：`issueReleaseManifest` 拿到基础 Manifest 后调用
   `collectKnowledgeContextManifestEntries(client, rolePackage, tenantId)`，
   再用 `withKnowledgeContextEntries(baseManifest, entries, env)` 追加并重签，最后在同一事务内
   `UPDATE release_manifest SET status='SUPERSEDED'` + `INSERT`（与 P0-4 ontology 包装同口径）。
2. **原生接线（待 O-03 解除）**：把 `collectManifestEntries` 的 `USAGE_TYPE_TO_ENTRY` 查询替换为
   `entryTypeForUsageType(usageType)`，并追加 `collectKnowledgeContextManifestEntries`。

签发后必须验证（`governance/src/asset-production.ts#verifyReleaseManifest`）：

```text
digestBound = true && signatureValid = true
entries 含 KNOWLEDGE（indexBuildId 非空）与/或 CONTEXT（indexBuildId=null）
```

### 2.3 Grant 必须声明 knowledge 能力

KNOWLEDGE Entry 只有在 `market_grant.allowed_capabilities.knowledge` 声明同一 `assetId@version` 时才下发：

- `required=true` 且未声明 → 会话签发失败 `409 SM_KNOWLEDGE_NOT_GRANTED`；
- `required=false` → Entry 裁掉，Manifest `limitations` 记录 `SM_KNOWLEDGE_NOT_GRANTED` 与 assetId；
- Grant 声明 Release 未包含的 knowledge → `409 SM_CAPABILITY_ESCALATION`。

元素形状（与 `tools` 同构）：

```json
{ "knowledgeId": "knowledge.mfg-craft-spec", "version": "2.1.0", "contentDigest": "sha256:…" }
```

> **已知限制（实施注记 §8 偏差 1）**：Grant 创建 API 仍只接受四维（MKT 所有权）。P1-5 阶段通过 DB/E2E
> 显式种子写入 `allowed_capabilities.knowledge`；`capability_digest` 用
> `grantCapabilityDigest(capabilities)` 生成（无 knowledge 时与 P0 `capabilityDigestOf` 逐字节相同）。

### 2.4 会话签发（E-01）

`POST /api/v1/market/sessions` 时 `buildSessionManifest` 执行：

```text
normalize → 节点能力门 → accessScope → Grant knowledge 门 → effectiveCapabilities
```

验证签发结果（`market_session_manifest.manifest`）：

```text
entries[*].type ∈ {KNOWLEDGE, CONTEXT} 的字段：assetId/assetVersionId/indexBuildId/providerRef/accessScope/required
required === mandatory，assetId === ref，assetVersionId === ref@version
authorization.allowedCapabilities.knowledge === ["<id>@<version>", ...]（仅当 Grant 声明且本会话下发）
limitations 中无被静默裁剪的 required Entry
```

`verifySessionManifest(manifest, { trustedKeys })` 必须 `ok=true`。

## 3. 解析（Runtime Resolve）

### 3.1 签发 RIT（运行侧身份）

```text
POST /api/v1/runtime-identity/token   （P1-7 端点，audience=eaagp-runtime-resolve）
scope 必须包含：KNOWLEDGE_SEARCH → knowledge.retrieve；CONTEXT_RESOLVE → context.resolve
```

会话绑定由请求 `sessionId` + 服务端 Manifest 校验：租户/资源/纪元/Lease/终止状态都在认证阶段 fail-closed。

### 3.2 请求

```http
POST /api/v1/runtime/resolve
Authorization: Bearer <RIT>
Content-Type: application/json

{
  "schemaVersion": "eaagp.runtime-resolve/v1",
  "sessionId": "ses-…",
  "taskId": "task-…",                       // 可选；提供时必须是该会话的 task_run
  "entryRef": "knowledge.mfg-craft-spec",   // = Entry.assetId
  "assetVersionId": "knowledge.mfg-craft-spec@2.1.0",
  "indexBuildId": "kib.mfg-craft-spec.20261125.1",   // KNOWLEDGE 必填；CONTEXT 必须省略/null
  "kind": "KNOWLEDGE_SEARCH",
  "request": { "query": "304 不锈钢 替代料 限制", "topK": 8, "filters": { "documentIds": ["doc-014"] } }
}
```

CONTEXT_RESOLVE：`kind="CONTEXT_RESOLVE"`、`indexBuildId: null`、`request.section ∈ {work, realtime, …}`；
`request-facts` Provider 可在 `request.facts[]` 提供事实正文（受 Provider ACL + PDP 约束）。

### 3.3 响应

```json
{
  "schemaVersion": "eaagp.runtime-resolve-result/v1",
  "entryRef": "knowledge.mfg-craft-spec",
  "assetVersionId": "knowledge.mfg-craft-spec@2.1.0",
  "indexBuildId": "kib.mfg-craft-spec.20261125.1",
  "providerRef": "ragflow-provider@1.0.0",
  "delivery": "REFERENCE",
  "assetDigest": "sha256:…",
  "dataComplete": true,
  "items": [
    { "chunkId": "doc-014#c7", "sourceRef": "ks.mfg-engineering", "sourceVersion": "gen-2026-11-20",
      "contentDigest": "sha256:…", "assetVersionId": "…", "indexBuildId": "…",
      "locator": { "documentId": "doc-014", "chunkId": "doc-014#c7", "score": 0.87 } }
  ],
  "limitations": [],
  "deniedCount": 0,
  "contextHash": "sha256:…",
  "decisionId": "dec_…",
  "auditId": "ra_…",
  "observedAt": "…",
  "expiresAt": null
}
```

## 4. 排障（错误码 → 处置）

| 码 | 原因 | 处置 |
|---|---|---|
| `409 SM_KNOWLEDGE_NOT_GRANTED` | Grant 未声明该 knowledge 能力 | 重新申请/审批 Grant（含 `knowledge` 元素）；或将该 Entry 置 required=false |
| `409 SM_REQUIRED_ENTRY_UNAVAILABLE` | 节点未上报 `knowledge.reference.v1`/`context.provider.v1` | 升级节点；或临时灰度开启 `EAAGP_*_DELIVERY`；或 required=false |
| `409 SM_CAPABILITY_ESCALATION` | Grant 声明的 knowledge 不在 ReleaseManifest | 修正 Grant 或 Release，二者必须同源 |
| `422 MF_*`（Entry） | 生产者写入了非法 Entry | 按 §1/§2 修生产者；不要改历史 Manifest |
| `401 RUNTIME_IDENTITY_*` | RIT 无效/受众不符/撤销/jti 重放 | 重新签发 RIT（aud=`eaagp-runtime-resolve`，scope 匹配 kind） |
| `403 RT_LEASE_EXPIRED` / `RT_REVOCATION_EPOCH_STALE` | 会话租约过期 / 撤销纪元落后 | 续租/重建会话；撤销后不得重放旧会话 |
| `409 RT_SESSION_NOT_ACTIVE` | 会话终止/不存在 | 重新创建会话 |
| `409 RT_ENTRY_NOT_IN_SESSION` | 请求的 Entry 不在本会话 | 请求必须来自当前 Manifest；会话内不得增补 Entry |
| `409 RT_ENTRY_VERSION_MISMATCH` | assetVersionId/indexBuildId 漂移、build 废弃、版本废弃、租户漂移 | 重建会话（会话内 build 不可变）；**不回落旧内容** |
| `403 KNOWLEDGE_ACCESS_DENIED` / `CONTEXT_RESOLVE_DENIED` | PDP DENY（无 policy/显式 deny） | 由 SEC 显式 DB policy 授予 node 主体对应 action/resource（无管理员基线放行） |
| `403 KNOWLEDGE_PROVIDER_DENIED` / `CONTEXT_PROVIDER_ACCESS_DENIED` | Provider ACL 拒绝 | 检查 provider `auth_requirements`/`supported_scopes` 与运行主体 |
| `503 KNOWLEDGE_PROVIDER_UNAVAILABLE` | 引擎不可用且 required | 恢复引擎；或将该 Entry 置 required=false（降级 200 + `dataComplete:false`） |
| `502 RT_PROVIDER_RESULT_MISMATCH` | Provider 回显/摘要与构建不一致（可能被篡改） | 立即停止该 Provider，核对 `knowledge_index_build` 与 document manifest |
| `502 RT_PROVIDER_RESULT_INVALID` | 结果超过 topK / document manifest 不可用 / 缺 digest | 检查 Provider 与构建产物完整性 |
| `503 RT_AUDIT_UNAVAILABLE` | `runtime_audit_event` 写入失败 | 修复 DB/审计链路；**不得**绕过审计返回内容 |

排障查询：

```sql
-- 每次检索的 PDP 证据
SELECT id, action, resource, decision, reason, environment
  FROM authorization_decisions WHERE environment->>'source'='p1.runtime.resolve'
 ORDER BY decided_at DESC LIMIT 20;

-- 每次检索的审计（不含正文）
SELECT event_id, action, outcome, reason_code, asset_version_id, index_build_id, provider_ref,
       item_count, denied_count, data_complete, decision_id, occurred_at
  FROM runtime_audit_event WHERE action IN ('knowledge.retrieve','context.resolve')
 ORDER BY occurred_at DESC LIMIT 20;
```

## 5. 回滚

回滚是**功能回滚**，不是数据删除（Manifest/Decision/Audit 是历史事实）。

1. **停止下发（最快）**：移除节点 `knowledge.reference.v1` / `context.provider.v1` 能力上报，或把
   `role_package_assets.resolved_config.required` 设为 `false` 并重建 ReleaseManifest。
   `required=true` 的会话会以 `SM_REQUIRED_ENTRY_UNAVAILABLE` 拒绝签发（显式失败，不静默降级）。
2. **停用端点**：回退 P1-5 提交（`runtime-resolve.ts` 注册在 `registerDeliverySessions` 内，随代码回退消失）。
   既有 P0 会话/Manifest/Lease 行为不变（`KB`/`MEMORY` 仍可验签）。
3. **Grant 维度**：`knowledge` 键为空/缺失时 `capabilityDigest` 与 P0 完全一致，历史 Grant 不受影响；
   回滚**不要**重算/覆盖历史 `capability_digest`。
4. **不删除**：`authorization_decisions`、`runtime_audit_event`、`market_session_manifest`、`knowledge_index_build`
   及 `asset_lifecycle_event` 保留；重新上线时需要按 version + engineConfig 重建索引（新 `index_build_id`）。
5. **Provider**：`context_provider_definitions` 的 `asset_*` 四列可保留；停用 provider 用 `status='disabled'`
   （解析将 fail-closed `CONTEXT_PROVIDER_DISABLED`）。

## 6. 已知限制

- 真实 RAGFlow / ContextForge、生产部署、`npm test` 全量 **NOT RUN**（O-02）。
- `asset-production.ts`（O-03）未接线：新建 ReleaseManifest 目前不会自动包含 KNOWLEDGE/CONTEXT Entry，见 §2.2。
- Grant 创建 API 尚未接受 `knowledge` 维度（MKT 所有权），见 §2.3。
- `runtime/resolve` 未登记 `route-security` registry（文件所有权），准入由 RIT + PDP 执行。
