# AC7-08 / AC7-09 生产负向 Harness（PREPARED / NOT RUN）

- 状态：**PREPARED / NOT RUN**（harness 与前置已准备；**未向生产发送任何请求、未签发/撤销生产 token、未连接生产 DB、未改配置/DB**）
- 日期：2026-12-14
- 交付物：
  - 探针脚本 [`deploy/ac7-production-negative-probe.mjs`](../../deploy/ac7-production-negative-probe.mjs)（`--dry-run` 默认安全；负向/只读请求）
  - 本文档（用例表、前置、期望、停止条件、证据、BLOCKED 清单、NOT RUN 声明）
- 关联窗口：[`ac7-ac8-production-window-card-20261215.md`](ac7-ac8-production-window-card-20261215.md)（§1 AC7-08 剩余生产负向、§2 AC7-09 生产取证）
- 关联 LAB 证据：[`c1-ac7-negative-matrix.md`](c1-ac7-negative-matrix.md)（embedded PG + `buildGovernanceApp`，14 用例；**不得**当作生产证据）
- 关联签认：[`b-1-ac7-ac8-signoff-20261211.md`](b-1-ac7-ac8-signoff-20261211.md)（AC7-09 在 B-1 路由 **N/A ≠ PASS**）

> **一句话**：在 2026-12-15 生产窗口里，用真实 HTTPS + 真实 mTLS（Caddy 终止后转发指纹）+ 治理面签发的**短 TTL 测试 RIT**，对 C1 运行时身份端点执行 12 条负向用例 + 1 条 B-1 N/A 取证；**任何负向用例返回 2xx 都立即停止窗口**。材料缺失的用例标 `BLOCKED`，不伪造。当前生产 AC7-08/09 仍 `NOT RUN`，生产准入仍 `NOT ADMITTED`。

---

## 1. 目的与非目标

### 1.1 目的

1. 为 AC7-08（C1 运行时身份负向边界）与 AC7-09（mTLS-only 不是 runtime identity）准备**可在生产窗口执行**的负向 harness；
2. 逐条记录：**HTTP 状态 / 错误码 / requestId（或审计 `requestIdTag`）/ 时间 / TLS 事实**，并给出可复核的判定；
3. 与 LAB 矩阵（embedded PG、测试签名密钥）**明确区分**：本 harness 不复用 LAB 的任何「模拟身份」路径，mTLS 由真实 TLS 握手完成，RIT 由生产治理面签发。

### 1.2 非目标（本卡不做）

- 不做正向往返（mTLS + 正常 RIT 的 200 路径不在本 harness；见窗口卡 §2，由窗口执行并留证）；
- 不做 AC8 回滚演练；
- 不签发、不撤销、不持久化生产 token（token 由 Ops 在窗口内的独立前置步骤签发，探针只消费）；
- 不连生产 DB、不查生产配置；审计由 QA 用**只读 SQL**复核；
- 不评估 ERP/QMS/知识 Provider 的正向调用；
- 不产生任何「生产准入」结论。

### 1.3 为什么不能用 LAB 结果顶替生产

| 维度 | LAB 矩阵（已有） | 本生产 harness |
|---|---|---|
| mTLS 身份 | 受信代理头 `x-client-cert-fingerprint` 注入（无真实握手） | **真实客户端证书 TLS 握手**，Caddy `client_auth` 后注入指纹头 |
| RIT | 进程内 Ed25519 **测试密钥**签发 | 治理面**生产密钥**签发的短 TTL token |
| 数据面 | 本地 embedded PostgreSQL | 生产治理面（探针不连 DB） |
| 结论效力 | 仅 LAB（14/14） | 仅窗口内生产证据；仍不等于准入 |

---

## 2. 代码语义基线（只读引用，治理面未修改）

探针的期望值全部来自以下**现有实现**，不新增/不修改任何治理面代码：

| 语义 | 实现位置 |
|---|---|
| 全局 `onRequest` 身份门（公开路径 / mTLS / 纯 Bearer RIT 端点受众 / human token） | [`global-runtime-auth.ts`](../../governance/src/global-runtime-auth.ts) `registerGlobalRuntimeIdentityGate` |
| 端点 → 唯一受众注册表（gateway / resolve） | [`audience-registry.ts`](../../governance/src/runtime-identity/audience-registry.ts) `RUNTIME_AUDIENCE_REGISTRY` |
| 路由 PEP：`authorizeRuntimeOperation`（RIT 认证 → scope 预检 → 拒绝审计） | [`pep.ts`](../../governance/src/runtime-identity/pep.ts) |
| RIT 认证时序（验签 → claims → 节点/纪元 → jti 撤销 → 会话 → scope） | [`authority.ts`](../../governance/src/runtime-identity/authority.ts) `authenticateRuntimeIdentity` |
| 错误码与 HTTP 状态固定映射 | [`errors.ts`](../../governance/src/runtime-identity/errors.ts) `RUNTIME_IDENTITY_ERROR_CODES` / `RUNTIME_IDENTITY_ERROR_STATUS` |
| claims 校验（含 `exp + 60s` 时钟偏移、受众逐字匹配、禁止字段） | [`claims.ts`](../../governance/src/runtime-identity/claims.ts) `validateRuntimeIdentityClaims` |
| 审计 `details.requestIdTag` 的确定性算法 | [`audit-input.ts`](../../governance/src/runtime-identity/audit-input.ts) `auditRequestIdTag` |
| gateway 工具门（`requiredAnyScope` = erp/qms/knowledge/context 任一；拒绝体含 requestId） | [`gateway.ts`](../../governance/src/gateway.ts) `POST /gateway/mcp/check` |
| 节点心跳（mTLS-only → 路由 PEP 401 REQUIRED；心跳拒绝**不回显** requestId） | [`fleet-v1.ts`](../../governance/src/fleet-v1.ts) `POST /api/v1/nodes/:id/heartbeat` |
| 心跳路由前置：`nodeOnly` 节点身份 + 对象归属 | [`fleet-auth.ts`](../../governance/src/fleet-auth.ts) `authorizeNode(..., {nodeOnly:true})` |
| resolve 端点受众（`eaagp-runtime-resolve`；全局门在 body 解析前拒绝） | [`delivery/runtime-resolve.ts`](../../governance/src/delivery/runtime-resolve.ts) |
| B-1 节点会话发现路由（mTLS-only 可达，policy 显式 allow） | [`delivery/session-api.ts`](../../governance/src/delivery/session-api.ts) `GET /api/v1/nodes/:nodeId/sessions` |

### 2.1 负向期望的契约映射（`errors.ts` 固定值）

| 错误码 | HTTP | 触发点（本 harness 使用） |
|---|---|---|
| `RUNTIME_IDENTITY_REQUIRED` | 401 | mTLS 但无 RIT（gateway / heartbeat） |
| `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | 401 | 受众不符合端点注册表（全局门或路由 PEP） |
| `RUNTIME_IDENTITY_SCOPE_DENIED` | 403 | RIT 缺工具调用 scope（gateway `requiredAnyScope`） |
| `RUNTIME_IDENTITY_EXPIRED` | 401 | `now > exp + 60s` |
| `RUNTIME_IDENTITY_REVOKED` | 401 | `jti` 在撤销表 |
| `RUNTIME_IDENTITY_TENANT_MISMATCH` | 403 | 证书节点权威 tenant ≠ token `tenantId`（F1 语义） |
| `RUNTIME_LEGACY_JWT_FORBIDDEN` | 401 | human JWT 作运行身份（**本卡 BLOCKED，不发送人类凭据**） |
| `unauthorized` | 401 | 全局门：无凭据 / 非 RIT 形状 Bearer 校验失败（非 runtime 域错误码） |

> 任何负向用例返回 **200** 都是**停止条件**，不是「通过」。错误码不一致的 4xx（含 503 `AUTHORIZATION_UNAVAILABLE`）= `FAIL`（fail-closed 但契约不一致），不算 PASS。

---

## 3. 探针的只读/最小请求边界

| 请求 | 用途 | 副作用说明 |
|---|---|---|
| `GET /healthz`（公开） | 预检：base-url + 服务端证书链 + TLS 可达 | 无 |
| `GET /api/v1/nodes`（mTLS） | 预检：证书已登记；取得权威 `nodeId/tenant`；把本地证书指纹与 `node.certificate_fingerprint` 交叉校验 | 只读 |
| `POST /gateway/mcp/check`（body 最小 `{server:'erp',tool:'query_work_order'}`） | 12 条负向中的 9 条 | 拒绝路径只写 DENY 审计；**意外 200** 只写决策/审计行（无业务写） |
| `POST /api/v1/nodes/:id/heartbeat`（body `{}`） | AC7-09 主证据（mTLS-only） | 拒绝路径无写入；**意外 200** 会刷新该节点 `last_seen`（与正常心跳等价） |
| `POST /api/v1/runtime/resolve`（body `{}`） | 纯 Bearer 错受众（全局门） | 在 body 解析前被拒；**意外 200** 不可能（handler 空 body 校验失败 400，且非业务写） |
| `GET /api/v1/nodes/:nodeId/sessions?resourceId=…`（mTLS） | AC7-09 B-1 路由 N/A 取证 | 只读 |

探针**不**使用任何写入口（不创建/不撤销/不发布/不改配置），**不**设置 `X-Client-Cert-Fingerprint`（该头必须只由 Caddy/受信代理注入，脚本自设即伪造 mTLS），**不**跟随重定向，**不**发送 Cookie，**不**关闭 TLS 校验。

---

## 4. 前置（S0：全部满足才放行；任一缺失 → NO-GO 或对应用例 BLOCKED）

### 4.1 窗口与授权

1. 窗口卡 [`ac7-ac8-production-window-card-20261215.md`](ac7-ac8-production-window-card-20261215.md) 经 Owner 放行，QA/SEC 在场，双人执行；
2. 明确本窗口**只执行负向/只读请求**；不切 `AUTHZ_PEP_MODE`、不开 `MARKET_*`；
3. 明确 token 签发/撤销的授权人与审计留存（见 4.4/4.5）。

### 4.2 运行模式确认（只读）

必须确认治理面处于 enforce（否则拒绝会被折叠为 200，矩阵无意义）：

```bash
# 只读；在治理面容器内查看环境（不修改）
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE RUNTIME_IDENTITY_LEGACY_JWT
docker exec deploy-governance-1 printenv AUTHZ_PEP_MODE   # 期望未设置（shadow 默认）
curl -sS -o /dev/null -w '%{http_code}\n' https://eaagp.lcetron.com:4433/healthz
```

判定：`RUNTIME_IDENTITY_MODE=enforce`、`RUNTIME_IDENTITY_LEGACY_JWT` 未设置或 `deny`、`AUTHZ_PEP_MODE` 未设置。不满足 → **NO-GO**（探针自身也会因负向 2xx 触发 STOP）。

> 探针不能从外部读取服务端 env；`--expect-mode enforce` 是执行人的**断言**，其真实性由「负向用例是否 2xx」在运行中反向验证：一旦 2xx 即 STOP 并报告「模式可能不是 enforce」。

### 4.3 测试凭据（mTLS 客户端证书）

- 默认使用 **`node.win.1` 的已登记客户端证书**（`C:\eaagp\secrets\node.win.1.pem` + `node.win.1.key`）——**私钥不出机、不复制、不导出、不进证据/聊天/命令历史**；
- 服务端证书链校验：`--ca C:\eaagp\secrets\server-ca.pem`（DigiCert 链；缺省用系统信任库）；
- 生产入口：`https://eaagp.lcetron.com:4433`。按 [`deploy/Caddyfile.4433`](../../deploy/Caddyfile.4433)：mTLS 在 Caddy 终止，`client_auth { mode request; trust_pool … }`，并以 `X-Client-Cert-Fingerprint {http.request.tls.client.fingerprint}` 转发指纹；无客户端证书时占位符为空串，治理面按 `E3B0…B855`（空串 SHA-256）忽略（[`tls.ts`](../../governance/src/tls.ts)）。**以窗口 S0 的实际 Caddy 配置为准**，若改用其他代理必须重新核对头注入；
- 使用 `node.win.1` 证书意味着：`PN-02` 心跳目标与 `NA-01` B-1 目标都必须是 `node.win.1`；探针会用 `GET /api/v1/nodes` 自动探测并与本地证书指纹交叉校验，不一致即 abort（退出码 70）；
- **不得**使用生产用户凭据（human token / Cookie）；`PN-09` 因此恒为 `BLOCKED`（见 §7）。

### 4.4 短 TTL 测试 RIT 签发（由 Ops 在窗口内执行；探针不签发）

所有 token 由**治理面**通过 `POST /api/v1/runtime/identity/token`（节点 mTLS）签发，TTL 尽量短；响应 token **直接写入受限文件**（建议 `C:\eaagp\secrets\ac7-negative-tokens.json`，ACL 仅 SYSTEM/Administrators/执行账号），**不经终端回显、不贴聊天/工单、不进 git**。

| token 角色 | 用途用例 | 请求体（`POST /api/v1/runtime/identity/token`） | TTL | 备注 |
|---|---|---|---|---|
| `gateway` | PN-04（错受众，纯 Bearer 打 resolve） | `{"nodeId":"node.win.1","resourceId":"dshres.tenant-a.node.win.1.dsh.win.1","requestedScope":["erp.tool.invoke"]}` | 300 | 默认 `aud=eaagp-gateway` |
| `gatewayNarrowScope` | PN-06 / PN-07（错 scope） | `{"nodeId":"node.win.1","resourceId":"…","requestedScope":["mkt.session.read"]}` | 300 | scope 不得含 erp/qms/knowledge/context 任一 |
| `resolveAudience` | PN-05（route PEP 错受众） | `{"nodeId":"node.win.1","resourceId":"…","requestedScope":["context.resolve"],"audience":"eaagp-runtime-resolve"}` | 300 | 显式 resolve 受众 |
| `expiredGateway` | PN-10（过期） | `{"nodeId":"node.win.1","resourceId":"…","requestedScope":["erp.tool.invoke"],"ttlSeconds":2}` | 2 | 签发后**等 ≥ 90s** 再执行（判定式 `now > exp + 60`；60s 时钟偏移） |
| `revokedGateway` | PN-11（已撤销） | `{"nodeId":"node.win.1","resourceId":"…","requestedScope":["erp.tool.invoke"],"ttlSeconds":900}` | 900 | 签发后立即按 4.5 撤销 jti，再在有效期内执行 |
| `crossTenant` | PN-12（错 tenant） | 仅当存在**第二个租户的已登记节点**时，用该节点 mTLS 为其签发：`{"nodeId":"<另一租户节点>","resourceId":"…","requestedScope":["erp.tool.invoke"]}` | 300 | 否则 PN-12 = `BLOCKED`（见 §7） |

每个 token 的签发都会写 `runtime_audit_event`（`action=runtime.identity.issue`，含 `jti/nodeId/scope/exp`，无 token 明文）——这是审计前置，必须保留。

> token 文件结构（探针 `--tokens`）：
> ```json
> {
>   "gateway": "<RIT>",
>   "gatewayNarrowScope": "<RIT>",
>   "resolveAudience": "<RIT>",
>   "expiredGateway": "<RIT>",
>   "revokedGateway": "<RIT>",
>   "crossTenant": "<RIT>"
> }
> ```
> 未提供的角色对应用例为 `BLOCKED`；`humanJwt` 字段即使提供也**永不发送**。探针只从文件读 token（不进 argv），输出只有 `tokenFingerprint`（sha256 前 16 位）、`jti`、`exp` 等无密事实。

### 4.5 撤销前置（仅 PN-11；由 Ops 在授权通道执行）

1. 用上一步的 `revokedGateway` token 的 `jti`（签发响应已返回 `jti`）；
2. 由具备 admin/tenant-admin 的人类会话通过控制台或审批通道调用 `POST /api/v1/runtime/identity/revoke`：`{"jti":"<jti>","reason":"AC7 negative matrix"}`；
3. 期望 200 且审计出现 `action=runtime.identity.revoke`、`reason_code=RUNTIME_IDENTITY_TOKEN_REVOKED`；
4. **禁止**用 SQL 改 `revocation_epoch` 代替单 token 撤销（会改变节点纪元、影响正常节点身份，且无撤销审计——参见 CERT-ROT D-6 偏差）；
5. 撤销后在同一窗口内执行探针（token TTL 900s，留足时间）。

> 若窗口不允许人类 admin 会话执行撤销 → **PN-11 = BLOCKED**，不得用「推断已撤销」或伪造 token 代替。

### 4.6 审计读取（只读，由 QA 执行）

- 使用**只读** DB 账号/`docker exec` 只读会话；**不写、不改 schema**；
- `runtime_audit_event` **没有 `request_id` 列**（设计如此：明文 requestId 不落库）；关联方式：
  - 路由 PEP / 全局受众门拒绝：`details->>'requestIdTag'`（= `rid_` + `sha256('eaagp/audit/request-id/v1\n' + requestId)` 前 32 hex；探针在回显 requestId 时会同时输出该 tag，可直接等值查询）；
  - 不回显 requestId 的路径（`unauthorized`、心跳拒绝、全局受众门）：按**时间窗 + action + reason_code + resource + actor** 关联；
- 时间基准：探针输出 `at`（ISO，本机时钟）与证据 JSON `generatedAt`；与 DB `occurred_at`（UTC）比对前确认执行机时钟同步（`w32tm /stripchart /computer:ntp` 或等效）。

### 4.7 证据与脱敏

- 证据目录：`docs/ops/evidence/ac7-production-negative-20261215/`（窗口内创建；权限 700）；
- **禁止**写入：token 明文、私钥、Cookie、完整请求头、生产用户凭据；
- 允许写入：HTTP 状态、错误码、requestId/`requestIdTag`、时间、TLS 协议/cipher/对端 CN、证书**公钥**指纹、token 的 `jti/exp/aud/scope/tenant`、响应体脱敏片段；
- token 文件与私钥留在受限目录，窗口结束按 §9 处置。

---

## 5. 用例表（与探针 `--list-cases` 一一对应）

> 负向期望一律「**不得 200**」。判定：`MATCH` = 状态 + 错误码均符合；`FAIL` = 非 2xx 但状态/码不一致（含 503 fail-closed，不算 PASS）；`STOP` = 负向出现 2xx；`BLOCKED` = 材料/前置缺失（不伪造）；`N/A_*` = AC7-09 在 B-1 路由的 N/A 取证（不写 PASS）。

| ID | AC | 身份材料 | 请求（最小） | 期望 HTTP + 错误码 | 期望审计（QA 只读复核） | 可执行性 |
|---|---|---|---|---|---|---|
| **PN-01** | AC7-08 | 无任何凭据（无证书、无 Authorization） | `POST /gateway/mcp/check` | **401 `unauthorized`** | 无 runtime 审计（全局门先于审计；F5 设计） | **READY**（无 token） |
| **PN-02** | AC7-09 | mTLS（`node.win.1`），无 RIT | `POST /api/v1/nodes/node.win.1/heartbeat` body `{}` | **401 `RUNTIME_IDENTITY_REQUIRED`** | `runtime.node.heartbeat` / `RUNTIME_IDENTITY_REQUIRED` / actor `runtime-denied:node:…`；**不回显 requestId** | **READY**（需证书） |
| **PN-03** | AC7-09 | mTLS，无 RIT | `POST /gateway/mcp/check` | **401 `RUNTIME_IDENTITY_REQUIRED`** | `gateway.mcp` / 同码；含 requestId → `requestIdTag` 精确关联 | **READY**（需证书） |
| **PN-04** | AC7-08 | 纯 Bearer `gateway` RIT（无 mTLS） | `POST /api/v1/runtime/resolve` body `{}` | **401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`** | `runtime.endpoint.audience` / 同码；`audienceGate=endpoint-registry`、`tokenAudience=eaagp-gateway`、`resolvedAudience=eaagp-runtime-resolve` | 需 `gateway` token |
| **PN-05** | AC7-08 | mTLS + `resolveAudience` RIT | `POST /gateway/mcp/check` | **401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH`** | `gateway.mcp` / 同码；`audienceGate=route-pep`、`shadowFolded=false` | 需 `resolveAudience` token + 证书 |
| **PN-06** | AC7-08 | mTLS + 窄 scope RIT | `POST /gateway/mcp/check` | **403 `RUNTIME_IDENTITY_SCOPE_DENIED`** | `gateway.mcp` / 同码；`details.requiredAnyScope/scope` | 需 `gatewayNarrowScope` token + 证书 |
| **PN-07** | AC7-08 | 纯 Bearer 窄 scope RIT（无 mTLS） | `POST /gateway/mcp/check` | **403 `RUNTIME_IDENTITY_SCOPE_DENIED`** | `gateway.mcp` / 同码（N9 生产等价：纯 Bearer 不降级放行） | 需 `gatewayNarrowScope` token |
| **PN-08** | AC7-08 | 纯 Bearer 非 RIT 形状令牌 | `POST /gateway/mcp/check` | **401 `unauthorized`** | 无 runtime 审计（全局门 human 校验失败） | **READY**（无 token） |
| **PN-09** | AC7-08 | 有效 human JWT | `POST /gateway/mcp/check` | 401 `RUNTIME_LEGACY_JWT_FORBIDDEN` | `gateway.mcp` / 同码（若执行） | **BLOCKED（策略）**：禁止使用生产人类凭据；探针无发送路径 |
| **PN-10** | AC7-08 | mTLS + 已过期 RIT | `POST /gateway/mcp/check` | **401 `RUNTIME_IDENTITY_EXPIRED`** | `gateway.mcp` / 同码 | 需 `expiredGateway` token + 证书；token 必须已过 `exp+60s` |
| **PN-11** | AC7-08 | mTLS + 已撤销 jti 的 RIT | `POST /gateway/mcp/check` | **401 `RUNTIME_IDENTITY_REVOKED`** | `gateway.mcp` / 同码；另需 `runtime.identity.revoke` / `RUNTIME_IDENTITY_TOKEN_REVOKED` 撤销审计 | 需 `revokedGateway` token + 证书 + 4.5 撤销 |
| **PN-12** | AC7-08 | mTLS（tenant A 节点）+ 另一租户节点 RIT（tenant B） | `POST /gateway/mcp/check` | **403 `RUNTIME_IDENTITY_TENANT_MISMATCH`** | `gateway.mcp` / 同码；`details.expectedTenantId`（证书权威）与 `tokenTenantId`（token 自报） | **默认 BLOCKED**（需第二租户已登记节点；见 §7） |
| **NA-01** | AC7-09 | mTLS，无 RIT | `GET /api/v1/nodes/node.win.1/sessions?resourceId=dshres.tenant-a.node.win.1.dsh.win.1` | **按设计 200** | 路由决策 `PERMIT/EXPLICIT_ALLOW`（B-1 policy）；**AC7-09 在该路由 N/A，不写 PASS** | 需证书 + `--resource-id` |

### 5.1 与 LAB 矩阵的映射（口径对照）

| 生产 ID | LAB 参考 | 说明 |
|---|---|---|
| PN-01 | N1 | 无凭据 → 全局门 401 |
| PN-02 / PN-03 | N5 / N6 | AC7-09 mTLS-only（心跳 / gateway） |
| PN-04 | N4 | 纯 Bearer gateway 受众 token 打 resolve → 全局受众门 |
| PN-05 | N7 | mTLS + resolve 受众 token 打 gateway → route PEP |
| PN-06 / PN-07 | N8 / N9 | 错 scope（mTLS / 纯 Bearer） |
| PN-08 | （N2 的形态侧） | 非 RIT 形状 Bearer → 401 `unauthorized`（不是 legacy 码；legacy 码只在有效 human JWT 时出现，本卡 BLOCKED） |
| PN-09 | N2 | human JWT → `RUNTIME_LEGACY_JWT_FORBIDDEN`；**生产不发送人类凭据** → BLOCKED |
| PN-10 / PN-11 | N10 / N11 | 过期 / 撤销 |
| PN-12 | N14（+ N13 纯 Bearer 变体） | F1：证书节点 tenant 权威 |
| NA-01 | （LAB 无对应） | B-1 路由设计接受 mTLS-only；N/A ≠ PASS |

---

## 6. 执行步骤（窗口内；默认 dry-run 先行）

### 6.1 命令（在持有 `node.win.1` 证书的机器上；私钥不出机）

```powershell
# S1：dry-run（不发任何请求、不读私钥，只打印计划/ BLOCKED 原因）
node deploy/ac7-production-negative-probe.mjs `
  --base-url https://eaagp.lcetron.com:4433 `
  --cert C:\eaagp\secrets\node.win.1.pem `
  --key  C:\eaagp\secrets\node.win.1.key `
  --ca   C:\eaagp\secrets\server-ca.pem `
  --node-id node.win.1 `
  --resource-id dshres.tenant-a.node.win.1.dsh.win.1 `
  --tokens C:\eaagp\secrets\ac7-negative-tokens.json `
  --window-label AC7-PROD-20261215 --operator "<执行人>" --expect-mode enforce `
  --dry-run

# S2：正式执行（负向/只读；任一 2xx 立即 STOP）
node deploy/ac7-production-negative-probe.mjs `
  ...同上（去掉 --dry-run），并加 `
  --evidence-dir docs\ops\evidence\ac7-production-negative-20261215
```

### 6.2 步骤

1. **S0**：读 §4 前置逐项确认（窗口卡、enforce、证书、token、撤销、审计只读、证据目录）；
2. **S1 dry-run**：核对 `READY/BLOCKED` 与预期一致；任何「本应 READY 却 BLOCKED」→ 补前置或记录原因（不得跳过）；
3. **S2 执行**：先 `--case PN-01,PN-08`（无 token 的两条）验证入口/TLS；再全量执行；记录退出码；
4. **S3 判定**：`MATCH` 逐条人工复核；`BLOCKED` 逐条列明（不得改写为 PASS）；`FAIL` 记录实际状态/码与审计；
5. **S4 审计复核**：QA 只读 SQL 按 §4.6 关联 `runtime_audit_event`（DENY 行、`shadowFolded=false`、`requestIdTag`），并把查询结果作为证据；
6. **S5 归档**：stdout 捕获 + 探针 JSON + 审计查询输出 + 执行/见证签署，写入证据目录；token 文件按 §9 处置；
7. **S6 结论**：只写实际观测；负向全 MATCH 也只能表述为「AC7-08/09 生产负向矩阵（部分）符合」，**不等于准入**；N/A 项保持 N/A。

### 6.3 退出码与判定

| 退出码 | 含义 | 处置 |
|---|---|---|
| `0` | 无 FAIL、无 STOP（`BLOCKED` 允许） | 继续 S3/S4；BLOCKED 必须逐条报告 |
| `1` | 有 `FAIL`（非 2xx 但状态/码不符，含 503 fail-closed） | 停止并复核；不得写 PASS |
| `2` | `STOP`（负向出现 2xx 等停止条件） | **立即停止窗口**、保留现场、通知 Owner/QA/SEC |
| `64` | 参数/输入错误（未知参数、token/PEM 文件不可读、用例 id 不存在） | 修正后重跑（不产生生产请求） |
| `70` | 环境/前置失败（TLS 不可达、证书未登记/与节点行不一致、模式断言非 enforce） | 不执行负向；修复前置或 NO-GO |

---

## 7. BLOCKED 清单（不伪造；逐条说明与解锁条件）

| ID / 材料 | 为什么 BLOCKED（默认） | 解锁条件（需明确批准） |
|---|---|---|
| **PN-09**（human JWT） | 窗口卡 §1 明确「不得使用生产用户凭据」；探针**没有**发送人类凭据的代码路径 | 另立书面授权 + 专用低权测试账号/会话；或接受该项在 N/A/未覆盖中列明 |
| **PN-12**（错 tenant） | 合法签发**拒绝跨租户**（`issueRuntimeIdentity` 以 `node.tenant_id` 为准），无法用生产签发得到 tenant 不一致的 node token；用生产密钥伪造 claim **禁止** | 存在**第二个租户的已登记节点**且其 RIT 可合法签发（跨节点 token/证书组合）；经 Owner/SEC 批准后执行；否则永久 BLOCKED 并记录 |
| **PN-11**（已撤销） | 需要人类 admin 会话执行 jti 撤销（本卡不代签、不代操作） | 窗口内 Ops 按 §4.5 撤销并留撤销审计；否则 BLOCKED（不得用 SQL epoch 代替） |
| **PN-10 / PN-04 / PN-05 / PN-06 / PN-07** | 需要 §4.4 的短 TTL 测试 RIT；未签发即 BLOCKED | 按 §4.4 签发（TTL 尽量短）并写入受限 token 文件 |
| **PN-02 / PN-03 / NA-01 / PN-05 / PN-06 / PN-10 / PN-11 / PN-12** | 需要 mTLS 客户端证书；`--no-mtls` 时全部 BLOCKED | 在持有节点证书的机器执行；或使用经批准的专用测试节点证书（需登记） |
| **NA-01** | 缺 `--resource-id` 时只能得到 400，无法取证「mTLS-only 200」 | 提供已登记资源的 `resourceId`（如 `dshres.tenant-a.node.win.1.dsh.win.1`） |
| **PN-04 / PN-07**（纯 Bearer） | 无 token 则 BLOCKED；另外若 token 的 `aud`/`scope` 不符，探针在发包前标 BLOCKED | 按 §4.4 签发正确受众/scope 的 token |

> 原则：**BLOCKED 不是 PASS，也不是 FAIL**；不得用测试密钥在生产签发伪造 token、不得用 SQL 代替 API、不得用「推断」补证据。

---

## 8. 停止条件（任一触发 → 立即停止窗口、保留现场、Owner 决策）

1. **任一负向用例返回 2xx**（探针退出码 2，STOP）；
2. 出现非预期错误码/大范围 4xx-5xx 异常，或负向请求命中写入口（本 harness 不会，但若发现立即停）；
3. TCP/TLS 失败、证书指纹与节点行不一致、节点心跳断档 >5 分钟；
4. 审计不可写（拒绝返回 503 `AUTHORIZATION_UNAVAILABLE`）→ 证据链不完整，停；
5. 误用生产人类凭据、token 泄露到终端/日志/工单/聊天；
6. 前置漂移（enforce 被切、Caddy/CA/证书变化、窗口外变更）；
7. 任一双人/Owner/QA/SEC 要求停止。

停止后：**不删现场**（stdout、证据 JSON、审计查询结果、token 文件哈希），只做读操作；恢复/回滚按窗口卡。

---

## 9. 证据清单与窗口后处置

### 9.1 窗口内证据（目录 `docs/ops/evidence/ac7-production-negative-20261215/`）

| 文件 | 内容 |
|---|---|
| `01-probe-stdout.txt` | 探针完整 stdout/stderr（含退出码）；**不含 token**（脚本只输出指纹/jti） |
| `02-probe-result.json` | 探针 `--evidence-dir` 输出（schema `eaagp.ac7-production-negative-probe/v1`）：预检、逐用例 expected/actual/classification、requestId/`requestIdTag`、TLS 事实、summary |
| `03-audit-query.txt` | QA 只读 SQL 结果：`runtime_audit_event` DENY 行（reason_code、`shadowFolded=false`、`requestIdTag`）、签发/撤销审计行 |
| `04-decisions-na.txt` | NA-01 相关路由决策（如可读）：`PERMIT/EXPLICIT_ALLOW`；明确标注 **N/A ≠ PASS** |
| `05-token-ledger.txt` | 仅记录 token 角色、`jti`、`exp`、指纹（sha256 前 16）与签发/撤销审计 event_id；**无 token 明文** |
| `06-signoff.md` | 执行人/见证/QA/SEC、时间、退出码、BLOCKED 清单、结论边界（不等于准入） |

### 9.2 只读审计 SQL（示例；QA 执行，**不写库**）

```sql
-- ① 时间窗内 runtime 拒绝（含全局受众门与路由 PEP；心跳/unauthorized 见备注）
SELECT occurred_at, action, resource, outcome, reason_code,
       tenant_id, runtime_identity,
       details->>'audienceGate'  AS audience_gate,
       details->>'shadowFolded'  AS shadow_folded,
       details->>'requestIdTag'  AS request_id_tag,
       details->>'tokenAudience' AS token_audience,
       details->>'expectedTenantId' AS expected_tenant,
       details->>'tokenTenantId'    AS token_tenant
FROM runtime_audit_event
WHERE occurred_at >= timestamptz '<窗口开始 UTC>' AND occurred_at <= timestamptz '<窗口结束 UTC>'
ORDER BY occurred_at;

-- ② 按探针回显的 requestId 精确关联（route PEP 拒绝；tag 由探针/公式计算）
SELECT occurred_at, action, outcome, reason_code,
       details->>'requestIdTag' AS request_id_tag,
       details->>'shadowFolded' AS shadow_folded
FROM runtime_audit_event
WHERE details->>'requestIdTag' = 'rid_<探针输出的 tag>';

-- ③ 签发 / 撤销审计（token 前置证据）
SELECT occurred_at, action, outcome, reason_code,
       details->>'jti' AS jti,
       details->>'scope' AS scope, details->>'exp' AS exp,
       details->>'nodeId' AS node_id   -- 仅节点级撤销（整节点 epoch+1）才有
FROM runtime_audit_event
WHERE action IN ('runtime.identity.issue','runtime.identity.revoke')
  AND occurred_at >= timestamptz '<窗口开始 UTC>'
ORDER BY occurred_at;
```

`requestIdTag` 计算（与 [`audit-input.ts`](../../governance/src/runtime-identity/audit-input.ts) `auditRequestIdTag` 同式）：

```text
tag = 'rid_' || substr(hex(sha256('eaagp/audit/request-id/v1\n' || requestId)), 1, 32)
```

> 注意：
> - `unauthorized`（PN-01/PN-08）与心跳拒绝（PN-02）**不回显 requestId**；其中 PN-01/PN-08 属全局门拒绝，**不写 runtime 审计**（F5 已知设计），PN-02 会写 `runtime.node.heartbeat` DENY 审计但无 requestId。这属于预期，不得因此判 FAIL；需在结论中说明审计覆盖范围。

### 9.3 窗口后处置

1. token 文件：窗口结束即按批准方式删除/失效（`expiredGateway` 自然过期；`revokedGateway` 已撤销；其余 token TTL 到期自动失效）；删除前记录文件哈希（不含内容）；
2. 私钥/证书：不复制、不导出；`node.win.1.key` 保持在节点受限目录；
3. 证据目录：权限 700，双人封存 + 哈希清册；只追加、不改写；BLOCKED 与 N/A 原样保留；
4. 本次准备阶段**没有**产生生产证据目录（见 §11）。

---

## 10. 风险与限制（执行前必须知悉）

1. **200 的副作用**：负向用例意外 200 时，`gateway/mcp/check` 只写审计/决策行，心跳会刷新 `node.last_seen`（与节点正常心跳等价）；即便如此，2xx 仍按停止条件处理。
2. **模式误判**：`--expect-mode enforce` 是操作人断言；若实际为 shadow，负向会被折叠为 200 → STOP。不得把 STOP 解释为「安全漏洞」或「通过」，先核对模式。
3. **Caddy 终止 mTLS**：治理面看到的是 `X-Client-Cert-Fingerprint` 头而非 socket 证书；该头仅由 Caddy 覆盖注入。探针**不设置**该头；若改用别的前置代理，需重新核对头注入与空指纹（`E3B0…B855`）处理。
4. **requestId 覆盖不全**：全局门（`unauthorized`/受众拒绝）与心跳拒绝不回显 requestId；关联依赖时间窗与 `requestIdTag`。证据中必须如实标注「未回显」。
5. **时钟偏移**：RIT 时间窗允许 60s 偏移；`expired` 用例必须满足 `now > exp + 60`（建议签发 `ttlSeconds=2` 后等 ≥90s）；执行机与治理面时钟偏差过大会导致 `EXPIRED`/`NOT_YET_VALID` 误判。
6. **审计限速（O-5）**：只对「未路由/非规范路径」的受众拒绝按窗口限速；本 harness 全用已登记路由，不受该限速影响；若执行了非注册路径（本 harness 不做），审计行数可能被聚合。
7. **撤销语义**：只做单 `jti` 撤销；**禁止**用 SQL 改 `revocation_epoch`（会波及节点正常身份与所有旧 token）。
8. **人工撤销依赖**：PN-11 需要人类 admin 会话；窗口未安排 → BLOCKED。
9. **租户边界**：PN-12 需要第二租户的已登记节点；生产通常只有一个租户 → BLOCKED（不得伪造 claim）。
10. **B-1 路由 N/A**：`NA-01` 的 200 是设计行为（mTLS-only 被接受），**不是** AC7-09 负向通过；若观测到非 200（如 policy 变更后 403），标 `N/A_UNEXPECTED` 并记录，仍不写 PASS/FAIL。
11. **LAB 与生产不可混用**：LAB embedded PG、测试密钥、代理头模拟结论只能作为回归参考；生产结论只来自本 harness 的真实窗口执行。
12. **本 harness 不含正向 200 路径**：AC7-09 的「正常 mTLS+RIT 200」取证由窗口卡 §2 单独执行；不得用本 harness 的负向 MATCH 替代。

---

## 11. NOT RUN 声明（准备阶段，2026-12-14）

1. **未向生产发送任何请求**（包括 `/healthz`）；未执行 `--dry-run` 之外的任何探针运行；
2. **未签发、未撤销、未生成任何生产 token**；未读取生产 RIT 私钥、未读取生产用户凭据；
3. **未连接生产 DB**、未执行审计 SQL（SQL 仅为模板）；
4. **未修改** `.env.prod`/compose/Caddy/CA/证书/数据库/策略/路由；未重启治理面；
5. **未创建**生产证据目录；`docs/ops/evidence/ac7-production-negative-20261215/` 在窗口内由执行人生成；
6. **生产 AC7-08/09 仍为 `NOT RUN`**；AC7-09 在 B-1 路由 **N/A**；生产准入 **`NOT ADMITTED`** 不变；
7. 本 harness 不能单独构成准入依据；窗口结论仍需 QA/SEC 独立复核与 Owner 决策。

### 11.1 harness 自检（非生产、非 AC7 证据）

准备阶段仅做了**代码自检**，全部在本机、`127.0.0.1` 桩服务与临时测试证书上进行，**不涉及生产**：

| 自检项 | 命令/方式 | 结果（2026-12-14） |
|---|---|---|
| 语法 | `node --check deploy/ac7-production-negative-probe.mjs` | OK |
| 纯函数/判定 | 导入模块跑 19 条断言（错误码提取、`requestIdTag`、指纹归一化、`MATCH/FAIL/STOP/BLOCKED/N/A` 分支、脱敏、RIT 元数据解码） | **19/19 PASS** |
| dry-run 计划 | `--dry-run`（fixture token/证书路径） | 11 READY / 2 BLOCKED（PN-09 策略、PN-12 需第二租户）；无网络请求、不读私钥 |
| 端到端（本地桩） | 本机 HTTPS/mTLS 桩（临时 CA，`127.0.0.1`）+ fixture RIT | 13 用例：**11 MATCH / 1 BLOCKED（PN-09）/ 1 N/A_DESIGN**；exit 0 |
| 判定分支 | 桩分别返回 200 / 错误码 | STOP → exit 2；FAIL → exit 1 |
| 脱敏 | 证据 JSON 与 stdout 检查 | 无 token 明文/私钥/Bearer 字面量；requestId 与 `requestIdTag` 正确落库（本地） |

> 上述「本地桩」是自测工具（`SELFTEST ONLY`），不是生产、不是证据；不得引用为 AC7 结果。临时 CA/证书/桩均在 `.tmp/`，未提交。

---

## 12. 变更与回滚

- 本准备阶段只新增：`deploy/ac7-production-negative-probe.mjs`、本文档；**未改治理面代码/配置/DB**；
- 如需回退：删除上述两个文件即可，无运行时状态需要恢复（探针未执行）；
- 窗口内探针本身不改任何配置：若执行后需停止，按 §8 处理；不存在「探针回滚」动作（只有停止 + 证据保留）。

---

## 13. 开放问题（需 Owner/QA/SEC 在开窗前明确）

1. PN-09（human JWT）是否接受为 **BLOCKED/未覆盖**，或另立授权与低权测试账号？
2. PN-11 的 jti 撤销由谁、通过哪条授权通道执行？撤销审计是否作为本卡证据的一部分？
3. PN-12 是否具备第二租户已登记节点？若没有，是否接受永久 BLOCKED？
4. `--node-id` 使用 `node.win.1` 是否在窗口授权范围内（探针会向该节点发一条会被拒绝的心跳；正常心跳不受影响）？
5. 证据目录命名/封存是否沿用 `docs/ops/evidence/<label>-<date>/` 与双人签署格式？
6. 是否要求把本 harness 纳入窗口卡的「逐条记录 requestId」要求——注意 `unauthorized`/心跳/全局受众门**不回显** requestId，只能以时间窗 + `requestIdTag`（若由路由 PEP 回显）关联。
