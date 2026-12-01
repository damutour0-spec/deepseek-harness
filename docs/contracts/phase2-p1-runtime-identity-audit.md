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
| 2026-11-30 | G1-B 增量（见 §11）：端点受众注册表、默认策略（未登记 → `eaagp-gateway`）、以路由模板为权威的路径规范化、启动期漂移断言、RI-03 扩展到 ERP/QMS、shadow 下受众拒绝的 DENY 审计；**不改变** §2.1 claims 与 §7 错误码。 |
| 2026-12-01 | SEC 评审前置整改 C2/C3/C5（见 §11.5、§11.6、§12.1）：受众 ≠ 权限边界威胁模型（L1/L2/M1/L3）、受众拒绝审计输入边界（resource/requestUrl 限长 + 路径规范化）、启动断言 `hasRoute` fail-closed；**不改变**拒绝语义与错误码，不部署、不切 enforce。 |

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

## 11. G1-B：端点受众注册表（2026-11-30，方案 B）

G1 评审确认：全局纯 Bearer RIT 门固定只接受 `eaagp-gateway`，而 `POST /api/v1/runtime/resolve`
要求 `eaagp-runtime-resolve`，纯 Bearer（无 mTLS）无法使用 HTTP resolve。Human 决策采用
**方案 B（路由专用受众门）**；本节冻结新增语义，**不改变** §2.1 claims 与 §7 错误码。
设计/测试/AC 映射见 [`docs/ops/g1-b-endpoint-audience-registry.md`](../ops/g1-b-endpoint-audience-registry.md)，
决策见 [ADR-0021](../adr/0021-endpoint-audience-registry.md)。

### 11.1 端点 → 受众矩阵

| 端点 | 方法 | 注册表 id | RIT 受众 | 路由级二次校验 |
|---|---|---|---|---|
| `/api/v1/runtime/resolve` | POST | `runtime.resolve` | `eaagp-runtime-resolve` | 保留：受众 / session binding（required）/ 租户 / scope / PDP |
| `/gateway/mcp/check` | POST | `gateway.mcp.check` | `eaagp-gateway` | 工具门 + PDP |
| `/api/v1/integrations/erp/mcp` | POST | `erp.mcp` | `eaagp-gateway` | ERP 工具门 / 写门 |
| `/api/v1/integrations/qms/mcp` | POST | `qms.mcp` | `eaagp-gateway` | QMS 工具门 |
| `/api/v1/nodes/:id/heartbeat` | POST | `fleet.node.heartbeat` | `eaagp-gateway` | 心跳身份 + nodeId 一致 |
| `/api/v1/runtime-instances/:id/heartbeat` | POST | `fleet.runtime-instance.heartbeat` | `eaagp-gateway` | 心跳身份 + 实例归属 |
| 其余所有端点（未登记） | * | — | `eaagp-gateway`（默认策略） | 各端点原有守卫 |

### 11.2 注册表与默认策略（冻结）

- 唯一事实来源：`RUNTIME_AUDIENCE_REGISTRY`（`governance/src/runtime-identity/audience-registry.ts`），
  条目结构 `{ id, method, path, audience, module, registrar }`；`path` 为 Fastify 路由模板，逐字匹配。
- 路由在注册时声明受众（`declareEndpointAudience`）；同一端点双受众 / 同一 id 双路径 → 抛错。
- **默认策略：未登记端点一律 `eaagp-gateway`。** 这不是「接受所有已登记受众」，也不是
  「拒绝所有 RIT」：它与修复前的全局门行为逐字一致，新增端点不会自动获得更宽受众；需要别的
  受众必须显式登记。
- `RUNTIME_IDENTITY_AUDIENCES` 是**允许集**（claims 合法性），不是端点选择依据；全局门每次
  请求只选**一个**受众并逐字校验。禁止把允许集直接传给 `authenticateRuntimeIdentity`。
- 启动期断言：注册表 ↔ 路由声明 ↔ 实际 Fastify 路由逐条一致；缺失、多余、受众不一致、
  路由未注册、注册表没有任何非默认受众 → **启动失败**。`hasRoute` 不可用（测试替身缺 API /
  未来 Fastify 主版本移除）同样**启动失败**：不得静默退化为「不校验路由是否注册」（SEC C5）。

### 11.3 路径规范化（防漂移）

- 受众选择的权威键是 **Fastify 路由模板**（`req.routeOptions.url`，`onRequest` 在路由之后执行），
  不是原始 `req.url`。路由器会解码静态段（`/api/v1/runtime/%72esolve` 命中 resolve 路由），
  按原始 URL 逐字比较会漏判。
- 未匹配路由（404）、尾斜杠变体（Fastify 默认 `ignoreTrailingSlash=false`）、前缀、
  方法不匹配、`//`/反斜杠/控制字符 → 默认 `eaagp-gateway`。方向为 fail-closed：
  resolve 受众 token 在变体路径上被拒，绝不会把 resolve 受众发给另一个路径。
- 注册表路径必须是已解码模板（无 `%`、无尾斜杠、无 query/fragment）。

### 11.4 RI-03（不变 + 扩展）

- **RI-03 语义不变**：`aud=eaagp-runtime-resolve` 的 token 打 `/gateway/mcp/check` →
  401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`（原测试 `p17-rit-pep` 未放宽）。
- 扩展：同一 token 打 ERP 工具门、QMS 工具门 → 同错误码；`aud=eaagp-gateway` 的 token 打
  resolve → 401 同码（生产装配下由全局门直接拒绝）。
- 生产（shadow）下纯 Bearer 错误受众：全局门直接 401（不折叠）；经 mTLS 到达路由/无全局门的
  进程内路径：路由 PEP shadow 折叠响应，但**审计不折叠**（见 11.5）。

### 11.5 受众拒绝审计（G2 / AC4）

受众拒绝写 `runtime_audit_event`：`outcome=DENY`、`reason_code=RUNTIME_IDENTITY_AUDIENCE_MISMATCH`；
actor 六字段在 token 验签通过时取自 token（`sub`/`tenantId`，session/task/grant 为 null），
未验签才回退 `runtime-audience-denied:*` 占位（不得使用 `legacy-human-jwt`）。
`details.audienceGate` 区分 `endpoint-registry`（全局门）与 `route-pep`（路由级）；
`details.shadowFolded=true` 表示响应被 shadow 折叠但审计仍可辨。

**审计输入边界（SEC C3 / L4，2026-12-01）**：`resource` 与 `details.requestUrl` 来自请求；
未路由（404）时路由模板为空、原始 URL 完全由调用方控制且无长度上限。受众拒绝审计因此做两步
收敛（**不改变拒绝语义**：仍 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`）：

- `resource` 只由 `METHOD + 路由模板` 构成；未路由 / 非规范路径 → 常量 `METHOD unrouted`
  （`ENDPOINT_AUDIENCE_UNROUTED_RESOURCE`），**不写入**原始 URL；
- `details.routeTemplate` 在未路由 / 非规范路径上为 `null`（用 `resolutionReason` 区分）；
- `details.requestUrl` 截断到 `RUNTIME_AUDIT_URL_MAX_LENGTH=512`（超限追加 `…` 并标
  `requestUrlTruncated=true`）；`resource` 上限 `RUNTIME_AUDIT_RESOURCE_MAX_LENGTH=256`；
  实现见 `governance/src/runtime-identity/audit-input.ts`（全局门与路由 PEP 共用）。

### 11.6 威胁模型边界：受众 ≠ 权限边界（SEC C2，2026-12-01）

G1-B 的受众隔离是**端点—令牌绑定**，只阻止「为 A 端点签发的令牌被重放到 B 端点」；
它**不是权限边界**。以下四条为 SEC 独立评审确认的边界，读 §11 时必须一并理解：
任何「受众正确 ⇒ 有权访问」的推论都不成立。

| 编号 | 边界 | 事实与后果 | 处置 |
|---|---|---|---|
| **L1** | 受众由签发端选择，是 token 绑定而非权限授予 | `POST /api/v1/runtime/identity/token` 允许调用方在 `RUNTIME_IDENTITY_AUDIENCES` 内自选 `audience`（缺省 gateway）；任何已登记节点/服务（mTLS）都能为自己取得另一受众的 RIT。RI-03 只防跨端点重放，不防「可签发方获取受众」。 | 不改代码：权限边界 = `scope` 预检 + session binding + PDP。要把受众提升为权限层，需另卡按端点白名单约束签发。 |
| **L2** | gateway 端点之间无受众隔离 | gateway / ERP / QMS / 两个心跳全部 `eaagp-gateway`；ERP↔QMS 的隔离来自 `erp.tool.invoke`/`qms.tool.invoke` scope + PDP，不是受众；shadow 下 scope 拒绝同样折叠响应，但 **RIT scope 预检场景下审计记录不保证不折叠**——scope 预检拒绝**不写** `runtime_audit_event`（`shadowFolded` 标记只覆盖受众拒绝），不能据此推断 scope 拒绝有可辨识审计。 | 口径修正（O-3，2026-12-01 收紧）；**不**新增受众条目（新增会扩大签发面，见 L1）。 |
| **M1** | mTLS 分支 + shadow 下受众隔离不强制 | `global-runtime-auth.ts` 的 mTLS 分支在 RIT 分支之前 return：携带已登记节点证书（真实证书或受信代理指纹）的请求**不经过全局受众门**，受众只由路由级 `authorizeRuntimeOperation` 校验；路由级在 `RUNTIME_IDENTITY_MODE=shadow`（代码默认）下把受众拒绝折叠为放行（审计仍写 `shadowFolded=true`）。另：`MTLS_REQUIRE_CLIENT_CERT` 只要求配置 CA，`tlsServerOptions` 为 `requestCert:true, rejectUnauthorized:false`，不构成传输层强制。 | **部署前置：`RUNTIME_IDENTITY_MODE=enforce`**（SEC C1，属部署窗口，本卡不切）。在此之前「受众隔离」对携带节点证书的流量只是可观测，不是强制；AC2 的隔离结论只在纯 Bearer 全局门或 enforce 下成立。 |
| **L3** | 受众拒绝审计缺会话关联 | 受众拒绝的 actor 六字段中 `sessionId/taskId/grantId/delegatedBy` 恒为 null（G1-B 不接线请求声明的 session）；`aud` 越界（仅能用部署密钥伪造）时 `tokenAudience` 缺失，只有 `details.aud`/`allowed`。不违反 §5（非会话操作可 null），但降低 RI-04 / AC4 的排障关联性。 | 记录为残余风险；修复留后续卡（resolve 请求体声明的 session 以 `claimed` 标注写入 details，并统一 `tokenAudience` 取值）。 |

**受众隔离的准确表述**（所有引用处按此复述）：

> 受众隔离 = ①纯 Bearer 全局门按端点选**单值**受众（fail-closed）；②路由级受众校验
> （`enforce` 下强制，`shadow` 下折叠为审计）。它保证「令牌为哪个端点签发」，
> 不保证「令牌能做什么」；真正的授权边界是 scope + session binding + PDP。

## 12. §10 过时陈述的更正（G1-B）

§10「实现登记」中的两条已被后续实现取代（保留原文以存历史）：

| §10 原文 | 现状 |
|---|---|
| 「端点注册：挂在 `auth.ts` 的 `registerAuth()` 末尾；`index.ts` 属本卡禁止修改范围」 | 运行时身份端点仍由 `registerAuth` 注册；但**全局身份门**已抽到 `governance/src/global-runtime-auth.ts` 并由 `index.ts` 装配，端点受众在各自路由注册函数中声明。 |
| 「纯 Bearer RIT（无 mTLS）：`index.ts` onRequest 尚未识别三段 RIT，生产当前要求 mTLS + RIT」 | P1-7b 已实现纯 Bearer RIT 识别；G1-B 补齐「按端点注册表选择 resolve 受众」，纯 Bearer resolve 在测试进程可 200（生产部署仍 NOT ADMITTED）。 |

### 12.1 SEC 评审前置整改登记（2026-12-01，C2 / C3 / C5）

触发：SEC 独立评审 [`sec-g1-b-endpoint-audience-registry.md`](../ops/sec-g1-b-endpoint-audience-registry.md)
（结论 **CONDITIONAL**：代码与测试 **SIGNED**，生产准入 **NOT ADMITTED**；前置条件 C1–C5）。
本次只做 C2 / C3 / C5 三项，**不部署、不切 `enforce`、不改生产 gate**：

| 项 | 整改 | 位置 / 证据 |
|---|---|---|
| **C2** | 增补威胁模型边界：L1 受众是 token 绑定而非权限边界；L2 gateway/ERP/QMS/心跳共用受众；M1 mTLS + shadow 下隔离不强制（需 `enforce`）；L3 审计缺会话关联 | 本文件 §11.6、ADR-0021「威胁模型边界」与「SEC 评审整改」 |
| **C3** | 受众拒绝审计输入边界：`resource` 只存路由模板 / 常量 `METHOD unrouted`，`details.routeTemplate` 未路由时为 `null`，`details.requestUrl` ≤512、`resource` ≤256；拒绝语义不变 | `governance/src/runtime-identity/audit-input.ts`（新增）、`global-runtime-auth.ts`、`pep.ts`；测试 `g1b-audit-input-bounds.test.mjs` + `p1-7b` 生产装配断言 |
| **C5** | `assertEndpointAudienceRegistry` 在 `hasRoute` 不可用时 **fail-closed**（启动失败），不再静默跳过「路由是否真的注册」 | `audience-registry.ts`；测试 `g1b-hasroute-failclosed.test.mjs` |

未整改（仍为生产准入前置 / 后续卡）：**C1**（目标环境 `RUNTIME_IDENTITY_MODE=enforce`）、
**C4**（AC7/AC8 部署窗口与 Four-Eye 授权）；I2–I6 的其余提示项（声明与路由绑定强度、公开前缀
精确匹配、shadow 审计 best-effort 的可观测性、`ALLOW_ADMIN_ISSUE` 生产断言、测试 runner 退出）
见 SEC 报告 §6 / §7。整改与复跑证据另见
[`docs/ops/g1-b-endpoint-audience-registry.md`](../ops/g1-b-endpoint-audience-registry.md) §11。