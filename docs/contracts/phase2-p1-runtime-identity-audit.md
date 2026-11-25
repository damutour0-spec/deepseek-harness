# P1 Runtime Identity / Delegation / 审计 actor 契约

- 状态：**PROPOSED（P1-1 契约，待评审冻结）**
- 日期：2026-11-25
- 归属：SEC（身份/授权/审计）+ FLT（节点）
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md` §2 C5、§3.5、§6 D4（FROZEN）；ADR-0018；ADR-0012；`docs/planning/EAAGP-PHASE2-P0-验收报告-2026-11-25.md` §3
- 上游：[`lease-vs-authz.md`](./lease-vs-authz.md)、[`phase2-erp-mcp-adapter.md`](./phase2-erp-mcp-adapter.md) §4.7/§6.2、[`dsh-tool-name-mapping.md`](./dsh-tool-name-mapping.md)
- 实现基线：`governance/src/auth-tokens.ts`（HMAC 会话 token）、`governance/src/auth.ts`、`governance/src/{pdp,pep}.ts`、`governance/src/gateway.ts`、`governance/src/release-signing.ts`（Ed25519 密钥加载先例）、`node-agent/gateway-token.mjs`

> **一句话**：节点/服务必须用**短期、可撤销、绑定租户与受众**的 Runtime Identity Token 证明自己是谁；「代办哪个用户」由服务端从 SessionManifest 派生；每次操作仍由 PDP 实时决定。

## 1. 身份分层（P1 冻结）

| 身份 | 用途 | token/凭据 | 校验方 |
|---|---|---|---|
| Human（用户） | 控制台、审批、资产管理 | 既有 `mfg_token`（`auth-tokens.ts`，HMAC） | 控制面路由 |
| **Node（节点）** | 运行节点代表资源执行 | **RIT**（EdDSA），`kind='node'`，绑定 `nodeId/resourceId` | PEP / Gateway / Runtime Resolve |
| **Service（服务）** | 治理面内部服务/Adapter | **RIT**，`kind='service'` | 同上 |
| Runtime（资源证明） | DSH 资源 attestation | 既有 attestation（`DshResourceSnapshot`） | 会话签发 |
| Delegation | 「节点代表某个用户」 | 不是 token，是 SessionManifest 派生字段 | PEP 校验一致性 |

**禁止**：admin JWT（`roles=['admin']` 的 human token）作为节点身份；`kind='human'` 的 token 访问 Runtime Resolve / 工具门（P1 起）。

## 2. Runtime Identity Token（RIT）格式

- 形态：compact JWS，`header.payload.signature`，三段 base64url；
- `header = { "alg": "EdDSA", "typ": "EAAGP-RIT/v1", "kid": "rit-2026-11-25-a" }`；
- 签名输入：`ASCII(BASE64URL(header) + "." + BASE64URL(payload))`；签名域前缀 `EAAGP/eaagp.runtime-identity/v1\n`（与 manifest 签名防跨用途重放同理）；
- 密钥：Ed25519；**不得**复用 `release-manifest` / `session-lease` 密钥；密钥用途字段 `purpose='runtime-identity'`。

### 2.1 Claims（冻结）

| claim | 必填 | 规则 |
|---|---|---|
| `iss` | ✅ | 固定 `eaagp-governance` |
| `sub` | ✅ | `runtime:<kind>:<id>`，例 `runtime:node:node-001` |
| `aud` | ✅ | 目标受众，P1 允许 `eaagp-gateway`（PEP）与 `eaagp-runtime-resolve`；必须逐字匹配请求端点 |
| `iat` / `nbf` / `exp` | ✅ | 秒级 Unix；`nbf ≥ iat`；`exp > iat`；`exp - iat ≤ 3600`；`nbf - iat ≤ 30` |
| `jti` | ✅ | 唯一 token id（`^[A-Za-z0-9_-]{16,64}$`），撤销与重放证据 |
| `tenantId` | ✅ | 单租户；不得为 `*` |
| `nodeId` | 条件 | `kind='node'` 必填且非空；`kind='service'` 必须为 `null` |
| `resourceId` | 条件 | `kind='node'` 推荐必填（绑定 DSH 资源）；必须与心跳/会话资源一致 |
| `kind` | ✅ | `'node'` \| `'service'` |
| `scope` | ✅ | 数组，元素 ∈ 已登记动作（见 §2.2）；不得为空 |
| `revocationEpoch` | ✅ | 整数 ≥1；必须与 `node.revocation_epoch` 一致 |
| `delegatedBy` | ❌ 禁止 | 由 SessionManifest 派生；token 携带即 `RUNTIME_IDENTITY_INVALID` |
| `sessionId` / `taskId` | ❌ 禁止 | P1 只做 node-level（任务级留 P2） |
| `roles` / `isAdmin` / 任意授权布尔 | ❌ 禁止 | 身份不得自带授权结论 |

### 2.2 `scope` 元素（P1 允许集）

```text
erp.tool.invoke            qms.tool.invoke
knowledge.retrieve         context.resolve
mkt.session.read           session.manifest.read
```

- `scope` 是**粗粒度上限**，不是授权；PDP 仍逐操作求值；
- 请求动作不在 `scope` 内 → 403 `RUNTIME_IDENTITY_SCOPE_DENIED`（在 PDP 之前拒绝，减少无效求值）。

### 2.3 示例

```json
{
  "iss": "eaagp-governance",
  "sub": "runtime:node:node-001",
  "aud": "eaagp-gateway",
  "iat": 1795000000,
  "nbf": 1795000000,
  "exp": 1795000300,
  "jti": "rit_7Qm2x9Kd4Vb1Nc8R",
  "tenantId": "tenant-a",
  "nodeId": "node-001",
  "resourceId": "dsh-a1b2",
  "kind": "node",
  "scope": ["erp.tool.invoke", "qms.tool.invoke", "knowledge.retrieve", "context.resolve"],
  "revocationEpoch": 3
}
```

## 3. 签发 / 轮换 / 撤销

### 3.1 签发

```text
POST /api/v1/runtime/identity/token
认证：节点 enrollment 凭据（P1：受控 secretRef / mTLS；P1-8b 迁入 C:\eaagp\secrets）
Body: { "nodeId": "node-001", "resourceId": "dsh-a1b2", "requestedScope": [...], "ttlSeconds": 300 }
→ { "token": "<JWS>", "jti": "...", "expiresAt": "...", "kid": "...", "scope": [...] }
```

- `requestedScope` 必须是节点已登记 scope 的子集；越界 → `RUNTIME_IDENTITY_SCOPE_DENIED`；
- `ttlSeconds` 缺省 300，上限 3600；超限 422 `RUNTIME_IDENTITY_TTL_INVALID`；
- 签发写审计（`runtime.identity.issue`，含 `jti`、`nodeId`、`scope`、`exp`，不含 token 明文）。

### 3.2 公钥与轮换

```text
GET /api/v1/runtime/identity/keys
→ { "keys": [{ "kid": "...", "alg": "EdDSA", "publicKey": "<base64url spki>", "notBefore": "...", "retireAt": "..." }] }
```

- 过渡窗建议 `2 × maxTTL`；`retireAt` 之后 kid 从列表移除且不再接受；
- 节点在 `exp - 60s` 前刷新；刷新失败必须 fail-closed（不续用、不降级为 admin JWT）；
- 密钥材料只存在治理面与受控 secrets 目录；不得进入日志、task events、节点可读配置（P1-8b）。

### 3.3 撤销

```text
POST /api/v1/runtime/identity/revoke
Body: { "jti": "..." }                       // 单 token
  或  { "nodeId": "node-001", "reason": "..." }  // 整节点：epoch+1
```

存储：

```sql
CREATE TABLE IF NOT EXISTS runtime_identity_revocation (
  jti          TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL,
  node_id      TEXT,
  subject      TEXT NOT NULL,
  reason       TEXT NOT NULL,
  revoked_by   TEXT NOT NULL,
  revoked_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL      -- = 原 token exp，过期后可清理
);
```

- 整节点撤销：`node.revocation_epoch = revocation_epoch + 1`（初始值 1，与 `market_session`/`market_lease` 的 `≥1` 约定一致），所有旧 epoch token 失效；
- PEP 校验顺序：验签 → claims → `revocation_epoch` 比对 → `jti` 黑名单 → 放行；
- 撤销存储不可用 → 503 `AUTHORIZATION_UNAVAILABLE`（fail-closed），不降级放行。

## 4. PEP 实时授权时序（每个受保护操作）

```text
1. 取 Authorization: Bearer <RIT>；缺失 → 401 RUNTIME_IDENTITY_REQUIRED
2. 验签（kid → 公钥；未知 kid → 401 RUNTIME_KEY_UNKNOWN）
3. claims 校验：iss/aud/iat/nbf/exp/tenantId/kind/scope/revocationEpoch/jti
4. 节点状态：enrolled + 未吊销 + node.revocation_epoch 匹配
5. 会话绑定（若为会话内操作）：
     SessionManifest 存在、签名/租约有效、revocationEpoch 匹配
     delegatedBy = manifest.principal.userId（服务端派生）
6. Grant / Subscription（若适用，见 MKT 契约）
7. 动作 scope 预检（§2.2）→ 不在范围：403 RUNTIME_IDENTITY_SCOPE_DENIED
8. PDP evaluateDecision(principal=node/service, action, resource, session/task/grant, dataScope)
     → DENY：403 + 写 authorization_decisions + runtime_audit_event
9. 执行；写审计（actor 6 字段）+ 使用记录
```

- 任何一步不可用/异常 → fail-closed；
- **不缓存** PDP 决策（P1 knowledge/context/tool 路径）；
- PDP principal 的 `runtimeBinding` 必须非空：`{nodeId, resourceId, sessionId, manifestDigest, revocationEpoch}`（P0 为 `null`，P1-7 填）。

## 5. 审计 actor 六字段（冻结）

```json
{
  "runtimeIdentity": "runtime:node:node-001",
  "tenantId": "tenant-a",
  "sessionId": "ses-001",
  "taskId": "task-001",
  "grantId": "agr-001",
  "delegatedBy": "user-00002018"
}
```

规则：

| 字段 | 必填 | 缺失时 |
|---|---|---|
| `runtimeIdentity` | ✅ | 拒绝执行（`AUTHORIZATION_UNAVAILABLE`） |
| `tenantId` | ✅ | 同上 |
| `sessionId` | 条件 | 非会话操作（如纯服务健康）允许 `null`，但必须在 `action` 中标明 |
| `taskId` | 条件 | 同上；会话内操作必填 |
| `grantId` | 条件 | 会话内操作必填；纯后台服务操作可 `null` |
| `delegatedBy` | 条件 | 无用户代办时 `null`；有 SessionManifest 时**必须**等于 principal.userId |

存储：

1. **ERP 工具**：`erp_audit_event` expand-only 补列 `runtime_identity`、`session_id`、`task_id`、`grant_id`、`delegated_by`（`tenant_id` 已有）；写路径在 P1-2 接线。
2. **知识/上下文/QMS 工具**：新表 `runtime_audit_event`：

```sql
CREATE TABLE IF NOT EXISTS runtime_audit_event (
  event_id          TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL,
  runtime_identity  TEXT NOT NULL,
  session_id        TEXT,
  task_id           TEXT,
  grant_id          TEXT,
  delegated_by      TEXT,
  action            TEXT NOT NULL,
  resource          TEXT NOT NULL,
  asset_version_id  TEXT,
  index_build_id    TEXT,
  provider_ref      TEXT,
  decision_id       TEXT,
  outcome           TEXT NOT NULL CHECK (outcome IN ('PERMIT','DENY','ERROR')),
  reason_code       TEXT,
  data_complete     BOOLEAN,
  item_count        INTEGER,
  denied_count      INTEGER,
  details           JSONB NOT NULL DEFAULT '{}',
  occurred_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_runtime_audit_session ON runtime_audit_event(tenant_id, session_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_runtime_audit_identity ON runtime_audit_event(runtime_identity, occurred_at DESC);
```

3. **PDP 决策**：`authorization_decisions` 表结构不变；`environment` JSONB 必须含 `runtimeActor`（上述 6 字段）+ `requestId`。查询证据按 `id` 与 `environment->'runtimeActor'` 提取。
4. **工具用量**：`tool_invocations` 必须写一行（`tool_version_id`、`authz_decision_id`、`status`、`duration_ms`），P1-2 接线。

## 6. 与既有 JWT/admin 的过渡方案

| 阶段 | 行为 | 开关 |
|---|---|---|
| 阶段 0（P0 现状） | 节点用 admin JWT 访问 PEP；审计 actor 为 human | — |
| 阶段 1（P1-7 开发期） | 双接受：RIT 优先；legacy JWT 仅在开关下接受，标 `legacyIdentity=true`，**禁止签发新 Session** | `RUNTIME_IDENTITY_LEGACY_JWT=allow`（默认 `deny`） |
| 阶段 2（P1-9 验收） | 仅 RIT；legacy 一律 401 `RUNTIME_LEGACY_JWT_FORBIDDEN` | `deny` |
| 阶段 3（P1-8b） | 节点 secrets 迁入 `C:\eaagp\secrets`，自动轮换；`erp-mcp.jwt` 退役 | — |

切换判据（P1-9 证据）：连续 24h `legacy_identity_used=0`；工具/知识/上下文链路均以 RIT PASS；撤销演练成功。

兼容约束：

- `dsh-tool-name-mapping.md` 的名字解析算法**不变**；server 来源从 `ERP_MCP_SERVER_NAME` 迁移到 `provider.mcpServerName` 属可选优化，P1 不强制；
- `permission-pep` 的 `/gateway/mcp/check` 请求体不变；RIT 通过 `Authorization` 头替换 P0 的 admin JWT；
- `node-agent/gateway-token.mjs` 的 env/file 解析保留，但内容变为 RIT；新增刷新循环与失败告警。

## 7. 错误码（域内新增，不进入 `TARGET_ERROR_CODES`）

| 码 | HTTP | 触发 |
|---|---|---|
| `RUNTIME_IDENTITY_REQUIRED` | 401 | 缺 token |
| `RUNTIME_IDENTITY_INVALID` | 401 | 格式/claims/禁止字段 |
| `RUNTIME_KEY_UNKNOWN` | 401 | `kid` 不在受信集 |
| `RUNTIME_IDENTITY_EXPIRED` | 401 | `exp` 过期 |
| `RUNTIME_IDENTITY_NOT_YET_VALID` | 401 | `nbf` 未到 |
| `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | 401 | `aud` 不匹配端点 |
| `RUNTIME_IDENTITY_TENANT_MISMATCH` | 403 | `tenantId` 与请求/资源不符 |
| `RUNTIME_IDENTITY_REVOKED` | 401 | `jti` 黑名单 |
| `RUNTIME_IDENTITY_EPOCH_STALE` | 401 | `revocationEpoch` 落后 |
| `RUNTIME_IDENTITY_SCOPE_DENIED` | 403 | 动作不在 `scope` |
| `RUNTIME_IDENTITY_TTL_INVALID` | 422 | TTL 超限/非法 |
| `RUNTIME_IDENTITY_NOT_NODE` | 403 | 期望 node/service，收到其它 |
| `RUNTIME_DELEGATION_MISMATCH` | 409 | token/请求的 delegatedBy 与 Manifest principal 不一致 |
| `RUNTIME_LEGACY_JWT_FORBIDDEN` | 401 | 过渡关闭后仍用 legacy |
| `RUNTIME_NODE_NOT_ENROLLED` | 403 | 节点未注册/已吊销 |
| `RUNTIME_AUDIT_UNAVAILABLE` | 503 | 审计写入失败（fail-closed） |
| `AUTHORIZATION_UNAVAILABLE` | 503 | PDP/撤销存储不可用（既有语义） |

## 8. 验收用例

- **RI-01**：签发 RIT → 解码 claims 与 §2.1 逐项一致；`exp-iat=300`；`delegatedBy`/`sessionId` 不存在。
- **RI-02**：`exp-iat=4000` 签发 → 422 `RUNTIME_IDENTITY_TTL_INVALID`；用伪造 `exp` 重签（错误密钥）→ 401。
- **RI-03**：`aud='other-service'` 访问 `eaagp-gateway` → 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`；其它端点重放同 token → 同码。
- **RI-04**：token `tenantId='tenant-b'` 请求 `tenant-a` 会话 → 403 `RUNTIME_IDENTITY_TENANT_MISMATCH`，审计 DENY。
- **RI-05**：撤单 token → 401 `RUNTIME_IDENTITY_REVOKED`；整节点撤销（epoch+1）→ 旧 token 401 `RUNTIME_IDENTITY_EPOCH_STALE`。
- **RI-06**：`scope` 不含 `knowledge.retrieve` 调用知识 → 403 `RUNTIME_IDENTITY_SCOPE_DENIED`，且**不**产生 PDP 求值（断言无 decision 行）。
- **RI-07**：token 自带 `delegatedBy=user-A`，SessionManifest principal=user-B → 409 `RUNTIME_DELEGATION_MISMATCH`，拒绝执行。
- **RI-08**：admin JWT（P0 节点 token）在 `LEGACY_JWT=deny` 下调用工具门 → 401 `RUNTIME_LEGACY_JWT_FORBIDDEN`；审计记录 legacy 尝试。
- **RI-09**：一次成功工具调用 → `runtime_audit_event`（或 ERP 审计扩展列）6 字段齐全；`authorization_decisions.environment.runtimeActor` 同 6 字段。
- **RI-10**：`kid` 轮换后旧 token 在过渡窗内仍通过、窗后 401 `RUNTIME_KEY_UNKNOWN`。
- **RI-11**：`node.service` 身份（`kind='service'`，`nodeId=null`）可调用 QMS 工具；`resourceId` 非空且与审计一致。
- **RI-12**：审计存储不可用 → 503 `RUNTIME_AUDIT_UNAVAILABLE`，操作不执行（fail-closed）。

## 9. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-25 | P1-1 初版：RIT 格式与 claims、签发/轮换/撤销、PEP 时序、审计 6 字段与存储、P0→P1 过渡阶段、错误码与验收。 |
| 2026-11-25 | P1-7 实现登记（见 §10）：不改变已冻结语义，只记录实现口径、更严处与委派边界。 |

## 10. 实现登记（P1-7，2026-11-25）

实现位置：`governance/src/runtime-identity/*`（claims / keys / token / revocation / audit / authority / pep / routes）；
迁移 `governance/db/migration-v59-phase2-runtime-identity.sql`；运行手册
[`docs/ops/p1-7-runtime-identity-runbook.md`](../ops/p1-7-runtime-identity-runbook.md)。

**与本文的对应**

- §2 claims：逐项实现（含禁止字段「出现即 401」，不静默忽略）；`scope` 元素不在 §2.2 允许集 → `RUNTIME_IDENTITY_INVALID`。
- §3.1 签发：`POST /api/v1/runtime/identity/token`（TTL 缺省 300 / 上限 3600；越界 422）；签发失败与审计失败均不返回 token。
- §3.2 轮换：`GET /api/v1/runtime/identity/keys` 返回 base64url SPKI + `kid/notBefore/retireAt/purpose`；旧 `kid` 按 `retireAt` 过滤。
- §3.3 撤销：`POST /api/v1/runtime/identity/revoke`（`jti` 或 `nodeId`）；`expires_at` 缺省 = 撤销时刻 + 3600s（覆盖 token 最大剩余寿命）。
- §4 PEP 时序：`authenticateRuntimeIdentity()` 严格按 验签 → claims → 节点/epoch → jti → 会话绑定 → scope 预检 顺序；scope 被拒时不产生 PDP 求值。
- §5 审计：`runtime_audit_event`、`erp_audit_event` expand 列、`authorization_decisions.environment.runtimeActor` + `requestId` 均已落库（六字段由服务端派生）。

**实现口径（严于或细化于本文）**

| 项 | 实现 | 理由 |
|---|---|---|
| `resourceId` | `kind=node`/`service` 均**必填**（本文对 node 标「推荐必填」） | 无资源绑定的运行身份无法与心跳/会话一致性校验 |
| `revocationEpoch`（service） | 必须 = 1；不查 `node.revocation_epoch` | service 无节点行；节点级撤销只作用于 node 身份 |
| `iat` 未来值 | 不单独拒绝（仍受 `exp-iat ≤ 3600` 与 `nbf` 窗口约束） | 若拒绝 `iat>now+skew`，`nbf-iat ≤ 30` 会让 `NOT_YET_VALID` 不可达 |
| 运行侧「要求 RIT」的默认 | `RUNTIME_IDENTITY_MODE=shadow`（P1-9 切 `enforce`） | 契约 §6 只冻结 legacy 开关默认 `deny`；enforce 默认会让 P0 链路在迁移前整体 401 |
| legacy JWT | 默认 `deny`（与 mode 无关）；显式 `allow` 才放行并标 `legacyIdentity=true` | 本文 §6 阶段 1/2 |
| MCP 网关 `sessionId` | 视为**声明值**（既有 `sessionVerified=false`），Manifest 缺失不阻断；绑定成功才写 `runtimeActor.sessionId` | 不把未校验声明伪装成已绑定会话 |
| ERP 工具门 `sessionId` | 若声明则绑定强度 `required`（Manifest 必须存在且一致） | 工具调用是高风险运行操作 |
| PDP 主体匹配 | 带 `runtimeBinding` 时，`policy.subject` 可匹配 `roles ∪ subjectId ∪ runtimeIdentity` | RIT 禁止 `roles`，否则 node/service 永远 `NO_ROLE_ASSIGNMENT`；human 路径不变，无 policy 行仍 DENY |
| 端点注册 | 挂在 `auth.ts` 的 `registerAuth()` 末尾 | `index.ts` 属本卡禁止修改范围；认证模块同时承载 human SSO 与 machine identity |

**委派/未覆盖**

- 真机节点迁移、节点侧刷新循环、`erp-mcp.jwt` 退役：**NOT RUN**（需窗口；P1-8b 负责 secrets 目录）；
- 纯 Bearer RIT（无 mTLS 客户端证书）：`index.ts` onRequest 尚未识别三段 RIT，生产当前要求「mTLS + RIT」；如需放开需 Owner 批准 index.ts 的约 5 行改动；
- ERP **写门** Decision 的 `runtimeActor` 透传：留给 P1-2 接线（工具门 Decision 与 `erp_audit_event` 已带六字段）；
- 任务级 token（`taskId` 进 claims）：P2。
