# P1-4 Context Provider 治理 API（v1）

- 状态：**IMPLEMENTED（P1-4；mock Provider 全链）**
- 路由族：复用 P0 `governance/src/context-studio.ts`（`/api/v1/context-providers*`）
- 契约：[`phase2-p1-manifest-knowledge-context.md`](../contracts/phase2-p1-manifest-knowledge-context.md) §3/§4/§5、[`phase2-p1-asset-unified-contract.md`](../contracts/phase2-p1-asset-unified-contract.md) §5.1、[ADR-0019](../adr/0019-context-provider-vs-context-forge.md)
- 实施注记：[`phase2-p1-context-implementation-notes.md`](../contracts/phase2-p1-context-implementation-notes.md)
- 运行手册：[`../ops/p1-4-context-provider-runbook.md`](../ops/p1-4-context-provider-runbook.md)

> 这些是 **Studio/治理路由**，不是 Agent 运行路径。Runtime Resolve（`POST /api/v1/runtime/resolve`，带 RIT + session/task）属 P1-5；Studio 路由在 route-security 中登记为 human 调用者，不得被 Agent 用来绕过会话授权（ADR-0019 §6）。

## 0. 端点总览

| 方法 | 路径 | 作用 | 变更 |
|---|---|---|---|
| POST | `/api/v1/context-providers` | 注册 Provider；可选资产化（context 资产 + 版本 + 冻结 + 评估 + 发布）并绑定 | 扩展（additive） |
| GET | `/api/v1/context-providers/:id/describe` | 能力 / 版本 / digest / scope / 绑定 / adapter | 扩展 |
| POST | `/api/v1/context-providers/:id/check-access` | Provider ACL + Session/Task/Grant + PDP，不返回内容 | 扩展 |
| POST | `/api/v1/context-providers/:id/resolve` | REFERENCE 解析，返回内容 + 来源/版本/digest | 扩展 |
| POST | `/api/v1/context-providers/:id/versions` | 追加 `eaagp.context/v1` 版本并发布/重绑 | 新增 |
| POST | `/api/v1/context-providers/:id/bind-asset` | 历史 Provider 受控回填绑定 | 新增 |
| GET/POST | `/api/v1/context-providers`、`/context-previews*` | P0 既有列表/预览 | 不变 |

认证：`AUTH_DISABLED=true`（本地开发）接受 `body.principal`；生产只认服务端 `req.auth`（`userId/nodeId/serviceId/tenantIds/roles`）。

---

## 1. 注册 Provider（可资产化）

`POST /api/v1/context-providers`

### 1.1 资产化注册（推荐）

```json
{
  "id": "cp.mfg-order-context",
  "name": "Manufacturing order context",
  "sourceKind": "request-facts",
  "supportedScopes": ["ctx.work"],
  "freshnessSeconds": 30,
  "authRequirements": { "roles": [] },
  "tenantId": "tenant-a",
  "assetId": "context.mfg-order",
  "assetVersion": "1.2.0",
  "providerRef": "mfg-order-context@1.2.0",
  "publish": true
}
```

字段：

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | ✅ | `^cp\.[a-z0-9][a-z0-9.-]{1,120}$` |
| `sourceKind` | ✅ | `request-facts` / `knowledge-snapshot` / `ragflow-index` |
| `supportedScopes` | — | Provider ACL 允许的 scope（空 = 不限制） |
| `freshnessSeconds` | — | 1..86400，默认 30 |
| `authRequirements.roles` | — | Provider ACL 角色（空 = 不限制） |
| `config` | 视类型 | `knowledge-snapshot`: `{snapshotId}`；`ragflow-index`: `{engineDatasetId, indexBuildId, engineIndexVersion?, aclRefs?, topK?, scope?}`（可选 `scope` 取值 `'build'` 或 `'adopt'`，缺省省略保持 `'build'` 兼容且不注入 key、不改既有资产 `content_digest`；非法值 fail-closed 422 `CONTEXT_PROVIDER_DECLARATION_INVALID`）；禁止明文 secret 键（用 `secretRef`） |
| `assetId` | 绑定必填 | `^context\.[a-z0-9][a-z0-9._-]{1,120}$` |
| `assetVersion` | 绑定必填 | `major.minor.patch` |
| `providerRef` | 绑定必填 | `^[a-z][a-z0-9-]{1,63}@\d+\.\d+\.\d+$`，版本必须等于 `assetVersion` |
| `publish` | — | 默认 `true`；`false` 只到 FROZEN（Session 语义会 fail-closed） |

`ragflow-index` 的 `config.scope` 语义与安全边界（PR #204 / OD-03）：

- **合法值与向后兼容**：`config.scope?: 'build' | 'adopt'`（与 `RagflowRetrieveInput['scope']` 对齐）。省略（`undefined`）时保持缺省 `'build'` 行为，规范化声明不会注入 `config.scope` 键，不改变既有资产的 `content_digest`；非法值（如 `'all'`、`''`、`null`、非字符串或大小写/空白不匹配）在声明校验与运行时解析阶段均 fail-closed 返回 422 `CONTEXT_PROVIDER_DECLARATION_INVALID`。
- **防提权边界**：`scope` **仅**来自服务端声明/注册并冻结的 `config.scope`，绝不读取调用方请求体 `body.scope`（防止调用方通过请求体从 `'build'` 提权至 `'adopt'` 绕过逐文档 ACL）。
- **`'adopt'` 授权模型**：`'build'` 模式仅接受 EAAGP 编码文档并执行逐文档 `aclRefs` 过滤；声明 `config.scope: 'adopt'` 时关闭 adapter 侧 per-document ACL 过滤（接受既有非编码 RAGFlow dataset），访问控制依赖 Version 级 PDP（`context.resolve`）+ Provider ACL（`authRequirements`/`supportedScopes`）+ 冻结 Provider 资产绑定。

响应（节选）：

```json
{
  "id": "cp.mfg-order-context",
  "asset_id": "context.mfg-order",
  "asset_version_id": "context.mfg-order@1.2.0",
  "provider_ref": "mfg-order-context@1.2.0",
  "delivery": "REFERENCE",
  "assetization": {
    "assetId": "context.mfg-order",
    "assetVersionId": "context.mfg-order@1.2.0",
    "providerRef": "mfg-order-context@1.2.0",
    "contentDigest": "sha256:…",
    "state": "PUBLISHED",
    "delivery": "REFERENCE",
    "evaluationRunId": "aer.ctx.…"
  },
  "describe": { "…": "见 §2" }
}
```

未带资产字段的注册仍是合法 Studio 注册，但响应含：

```json
{ "assetUnbound": { "code": "CONTEXT_PROVIDER_ASSET_UNBOUND", "message": "…new sessions must not reference it" } }
```

---

## 2. describe（能力 / 版本 / digest / scope）

`GET /api/v1/context-providers/:id/describe`

```json
{
  "providerId": "cp.mfg-order-context",
  "capabilities": {
    "reference": true,
    "sourceKind": "request-facts",
    "sections": ["work", "realtime"],
    "supportedScopes": ["ctx.work"],
    "freshnessSeconds": 30,
    "required": true,
    "delivery": "REFERENCE"
  },
  "version": {
    "providerSchemaVersion": "context-provider-v1",
    "assetSchemaVersion": "eaagp.context/v1",
    "assetVersionId": "context.mfg-order@1.2.0",
    "versionLabel": "1.2.0",
    "lifecycleState": "PUBLISHED"
  },
  "digest": { "assetContentDigest": "sha256:…", "declarationDigestRecomputable": true },
  "accessScope": "tenant:tenant-a",
  "delivery": "REFERENCE",
  "externalSystemCalled": false,
  "binding": {
    "bound": true,
    "assetId": "context.mfg-order",
    "assetVersionId": "context.mfg-order@1.2.0",
    "providerRef": "mfg-order-context@1.2.0",
    "delivery": "REFERENCE",
    "lifecycleState": "PUBLISHED",
    "contentDigest": "sha256:…",
    "schemaVersion": "eaagp.context/v1",
    "versionLabel": "1.2.0",
    "tenantId": "tenant-a",
    "assetStatus": "active"
  },
  "adapter": { "kind": "native", "providerRef": "mfg-order-context@1.2.0", "available": true, "externalSystemCalled": false }
}
```

- `describe` 不触达外部系统（`externalSystemCalled:false`）。
- 未绑定历史 provider：`binding.bound=false`，`version/digest` 为 null，仍 200（供回填）。
- ContextForge providerRef：`adapter.kind='context-forge'`、`available:false`、`failClosed:true`。

---

## 3. check-access（Provider ACL + Session/Task/Grant + PDP）

`POST /api/v1/context-providers/:id/check-access`

```json
{
  "principal": { "kind": "service", "subjectId": "svc.ctx-runner", "roles": ["context-runner"], "scopes": ["ctx.work"], "tenantId": "tenant-a" },
  "sessionId": "ses.ctx.1",
  "taskId": "task.ctx.1",
  "grantId": "grant.ctx.1",
  "resourceAcl": { "roles": ["context-runner"] }
}
```

- 含 `sessionId/taskId/grantId` 即 Session 语义：先校验绑定/发布/Session 状态/租户/Grant，再 PDP。
- 不含 session 字段为 Studio 语义：跳过 Session/Grant 前置门，但仍执行 PDP 与 Provider ACL（默认拒绝）。
- 响应只给决定与绑定投影，不给内容（`resourceContentReturned:false`）。

允许（200）：

```json
{
  "providerId": "cp.mfg-order-context",
  "allow": true,
  "decision": "allow",
  "resourceContentReturned": false,
  "action": "context.resolve",
  "resource": "context-provider:mfg-order-context@1.2.0",
  "tenantId": "tenant-a",
  "sessionScoped": true,
  "binding": { "bound": true, "assetVersionId": "context.mfg-order@1.2.0", "…": "…" },
  "providerAcl": { "allow": true },
  "pdp": { "evaluated": true, "effect": "PERMIT", "reasonCode": "EXPLICIT_ALLOW", "decisionId": "dec_…", "policyVersion": "pol_…" },
  "session": { "sessionId": "ses.ctx.1", "tenantId": "tenant-a", "status": "ACTIVE", "grantId": "grant.ctx.1", "revocationEpoch": 1 },
  "grant": { "grantId": "grant.ctx.1", "tenantId": "tenant-a", "status": "ACTIVE", "expiresAt": null },
  "checks": { "binding": "bound", "session": "active", "tenant": "match", "grant": "active", "pdp": "permit" }
}
```

拒绝：

```json
{
  "error": {
    "code": "CONTEXT_RESOLVE_DENIED",
    "message": "NO_MATCHING_POLICY",
    "details": {
      "decisionId": "dec_…",
      "action": "context.resolve",
      "resource": "context-provider:mfg-order-context@1.2.0",
      "allow": false,
      "decision": "deny",
      "resourceContentReturned": false,
      "pdp": { "evaluated": true, "effect": "DENY", "reasonCode": "NO_MATCHING_POLICY" },
      "session": { "…": "…" },
      "grant": { "…": "…" }
    }
  }
}
```

前置门失败也写 `authorization_decisions`（`policy_version='precheck'`）：`CONTEXT_PROVIDER_ASSET_UNBOUND`(409)、`CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED`(409)、`RT_SESSION_NOT_ACTIVE`(409)、`CONTEXT_PROVIDER_TENANT_MISMATCH`(403)、`GRANT_NOT_ACTIVE`/`GRANT_EXPIRED`(403)。

---

## 4. resolve（REFERENCE + 来源/版本/digest）

`POST /api/v1/context-providers/:id/resolve`

```json
{
  "principal": { "kind": "service", "subjectId": "svc.ctx-runner", "roles": ["context-runner"], "scopes": ["ctx.work"], "tenantId": "tenant-a" },
  "sessionId": "ses.ctx.1",
  "taskId": "task.ctx.1",
  "grantId": "grant.ctx.1",
  "section": "work",
  "facts": [
    { "text": "工单 WO-2026-001 当前工序为焊接，允许替代料 304L。", "sourceRef": "mes.work-order.WO-2026-001", "version": "v7" }
  ]
}
```

`source-kind=ragflow-index` 时改用 `{ "query": "…", "topK": 5, "filters": { "documentIds": ["doc-014"] } }`。

响应（节选）：

```json
{
  "providerId": "cp.mfg-order-context",
  "delivery": "REFERENCE",
  "reference": {
    "assetId": "context.mfg-order",
    "assetVersionId": "context.mfg-order@1.2.0",
    "providerRef": "mfg-order-context@1.2.0",
    "assetContentDigest": "sha256:…",
    "delivery": "REFERENCE"
  },
  "contextItems": [
    {
      "key": "fact:mes.work-order.WO-2026-001",
      "section": "work",
      "name": "mes.work-order.WO-2026-001",
      "text": "…",
      "sourceRef": "mes.work-order.WO-2026-001",
      "sourceVersion": "v7",
      "stable": false,
      "contentDigest": "sha256:…",
      "locator": { "providerId": "cp.mfg-order-context", "importedFact": 1 }
    }
  ],
  "deniedCount": 0,
  "dataComplete": true,
  "contextHash": "sha256:…",
  "observedAt": "2026-11-25T…Z",
  "expiresAt": "2026-11-25T…Z",
  "sourceRefs": [
    { "sourceRef": "mes.work-order.WO-2026-001", "sourceVersion": "v7", "contentDigest": "sha256:…", "locator": { "…": "…" } }
  ],
  "decision": { "decisionId": "dec_…", "effect": "PERMIT", "action": "context.resolve", "resource": "context-provider:mfg-order-context@1.2.0" },
  "sensitiveTextStored": false
}
```

语义：

- REFERENCE：不返回资产字节/artifact 地址/endpoint/secret；正文按需解析；
- 未绑定 → 409 `CONTEXT_PROVIDER_ASSET_UNBOUND`；
- 授权顺序与 check-access 相同；Provider ACL 拒绝 → 403 `CONTEXT_PROVIDER_ACCESS_DENIED`，响应**不含 `contextItems`**；
- `contextHash` 覆盖 `assetVersionId/providerRef/assetContentDigest/items`；
- `ragflow-index`：
  - 每项 `contentDigest=digestContent(text)`（可复算），引擎 chunk digest 在 `locator.providerChunkDigest`；
  - `scope` 仅来自服务端声明/注册的 `config.scope`（`'build' | 'adopt'`，缺省省略保持 `'build'` 兼容且不向 adapter 传入 `scope` 键；非法值在调用 `adapter.retrieve` 前 fail-closed 422 `CONTEXT_PROVIDER_DECLARATION_INVALID`），请求体 `body.scope` 一律忽略；`scope: 'adopt'` 关闭 adapter 逐文档 ACL 过滤并依赖 Version 级 PDP + Provider ACL + 冻结资产绑定；
  - 通过 P1-5 Runtime Resolve（`POST /api/v1/runtime/resolve`，`kind: 'CONTEXT_RESOLVE'`）调用时，已校验的 `request.topK`（1..50，未传回退 `config.topK` 再回退 `5`）与 `request.filters.documentIds`（映射为 `filterDocumentIds`）透传至 `resolveContextProvider`；该两项透传仅对 `ragflow-index` 生效（`request-facts` / `knowledge-snapshot` 不消费）。
- ContextForge providerRef → 503，不触达外部系统。

---

## 5. 追加版本

`POST /api/v1/context-providers/:id/versions`

```json
{
  "version": "1.3.0",
  "providerRef": "mfg-order-context@1.3.0",
  "supportedScopes": ["ctx.work"],
  "freshnessSeconds": 45,
  "authRequirements": { "roles": ["context-runner"] },
  "config": {},
  "publish": true
}
```

行为：创建/冻结新 `eaagp.context/v1` 版本 → 确定性评估 → `FROZEN → EVALUATED → PUBLISHED` → 注册行重绑 `asset_version_id/provider_ref`。`providerRef` 版本必须等于 `version`（否则 409 `CONTEXT_PROVIDER_REF_MISMATCH`）。

---

## 6. 历史回填

`POST /api/v1/context-providers/:id/bind-asset`

```json
{ "assetId": "context.legacy-facts", "assetVersion": "1.0.0", "providerRef": "legacy-facts@1.0.0", "tenantId": "tenant-a" }
```

- 版本不存在 → 按注册行声明创建并发布；
- 已存在 → 校验 `content_digest == digestContent(schema)`，未发布则发布，然后绑定；
- 成功后 Session/check-access/resolve 不再返回 `CONTEXT_PROVIDER_ASSET_UNBOUND`。

---

## 7. 错误码（域内，不进入 `TARGET_ERROR_CODES`）

| 码 | HTTP | 触发 |
|---|---|---|
| `CONTEXT_PROVIDER_ASSET_UNBOUND` | 409 | 未绑定 context 资产版本（Session/resolve fail-closed） |
| `CONTEXT_PROVIDER_REF_MISMATCH` | 409 | `provider_ref` 与版本声明不一致 / delivery 非 REFERENCE / ref 版本与 version 不一致 |
| `CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED` | 409 | 已绑定但未发布 |
| `CONTEXT_PROVIDER_TENANT_MISMATCH` | 403 | Session/调用租户与资产租户不一致 |
| `CONTEXT_PROVIDER_DECLARATION_INVALID` | 422/409 | 声明/`config.scope`/资产 id/版本/digest 非法 |
| `CONTEXT_PROVIDER_VERSION_LABEL_INVALID` | 422 | 版本标签非 semver |
| `CONTEXT_PROVIDER_EVALUATION_FAILED` | 409 | `context.provider-contract/1` 评估失败 |
| `CONTEXT_RESOLVE_DENIED` | 403 | PDP DENY |
| `CONTEXT_PROVIDER_ACCESS_DENIED` | 403 | Provider ACL 拒绝 |
| `CONTEXT_PROVIDER_UNAVAILABLE` | 503 | Provider 引擎不可用 |
| `CONTEXT_FORGE_ADAPTER_UNAVAILABLE` | 503 | ContextForge 未启用 |
| `CONTEXT_FORGE_ADAPTER_NOT_CONFIGURED` | 503 | configured 但缺 endpoint/secretRef |
| `CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED` | 503 | 远端实现 NOT RUN |
| `RT_SESSION_NOT_ACTIVE` | 409 | Session 不存在/非开口状态 |
| `GRANT_NOT_ACTIVE` / `GRANT_EXPIRED` | 403 | Grant 非 ACTIVE / 过期 |
| `AUTHORIZATION_UNAVAILABLE` | 503 | PDP 存储失败（fail-closed） |
| `MF_PROVIDER_REF_INVALID` | 422 | providerRef 正则不匹配 |
| `SECRET_CONTENT_DETECTED` | 422 | config/内容出现明文 secret 键 |

## 8. 权限与调用者

- route-security 登记：`GET/POST` 各端点均为 `principal:human` / `caller:authenticated`；新增 `versions`、`bind-asset` 使用 `kcx.source.manage`，`resolve` 使用 `kcx.context.resolve`。
- 生产模式（`AUTH_DISABLED=false`）Principal 只来自 `req.auth`；`body.principal` 被忽略。
- 运行期授权（P1-5 Runtime Resolve）另走 RIT + Manifest Entry + Lease；本 API 不替代它。

## 9. 示例调用

```bash
# 1) 注册并资产化
curl -sS -X POST http://127.0.0.1:8080/api/v1/context-providers -H 'content-type: application/json' \
  -d '{"id":"cp.mfg-order-context","sourceKind":"request-facts","supportedScopes":["ctx.work"],"tenantId":"tenant-a","assetId":"context.mfg-order","assetVersion":"1.2.0","providerRef":"mfg-order-context@1.2.0"}'

# 2) describe
curl -sS http://127.0.0.1:8080/api/v1/context-providers/cp.mfg-order-context/describe

# 3) check-access（Session 语义）
curl -sS -X POST http://127.0.0.1:8080/api/v1/context-providers/cp.mfg-order-context/check-access \
  -H 'content-type: application/json' \
  -d '{"principal":{"kind":"service","roles":["context-runner"],"scopes":["ctx.work"],"tenantId":"tenant-a"},"sessionId":"ses.ctx.1","taskId":"task.ctx.1","grantId":"grant.ctx.1"}'

# 4) resolve
curl -sS -X POST http://127.0.0.1:8080/api/v1/context-providers/cp.mfg-order-context/resolve \
  -H 'content-type: application/json' \
  -d '{"principal":{"kind":"service","roles":["context-runner"],"scopes":["ctx.work"],"tenantId":"tenant-a"},"sessionId":"ses.ctx.1","taskId":"task.ctx.1","grantId":"grant.ctx.1","facts":[{"text":"工单事实","sourceRef":"mes.wo.1","version":"v1"}]}'
```

测试证据：`governance/test/p1-context-provider.test.mjs`（15 用例，含 PR #204 新增 3 个 `ragflow-index` `scope` 离线用例）、`p1-context-forge-adapter.test.mjs`（5 用例）、`p1-context-acl-merge.test.mjs`（2 用例）、`p1-runtime-resolve.test.mjs`（含 PR #204 新增 `CONTEXT_RESOLVE` `topK`/`filters.documentIds` 透传离线用例）；真实 RAGFlow `E-09a`/`E-09b` 仍 **NOT RUN**（须隔离 LAB 另行授权验证）。
