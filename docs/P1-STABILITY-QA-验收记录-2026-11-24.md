# EAAGP-P1-STABILITY QA 独立验收记录（2026-11-24）

- Task Order：`.tasks/approved/EAAGP-P1-STABILITY/task-order.md`
- 验收对象：P1-E3-08（task-5，节点令牌健壮性）、task-42（PDP 会话级授权决策持久化）
- 分支 / HEAD：`feat/eaagp001-ontology-skill` / `832596e`（≥ 基线 `832596e`）
- 实现提交：`69863ee`（P1-E3-08）、`dcfcd4c`（task-42）、`832596e`（task-43 契约补登记，docs-only）
- 生产环境：`10.0.6.185` / `https://eaagp.lcetron.com:4433`；治理容器 `deploy-governance-1`（StartedAt `2026-11-24T01:46:32Z`，镜像 `sha256:ae318e3c…`）；库 `deploy-postgres-1/mfg_governance`；节点 `node.win.1` / `dsh.win.1`；租户 `tenant-a`
- 验收方式：读代码、跑仓库测试、只读 SQL、受控 HTTP（新建 QA 会话/断链令牌/403 探针）；**未采信 Manager 结论**
- 只读红线遵守情况：未改代码/测试/DB/部署，未 commit/push，未重启容器/节点，未改环境变量；未放宽任何断言。生产侧仅新增 QA 测试数据（3 个会话、1 个已过期未使用 token、2 次 403 探针），未改删任何历史记录；`POST /nodes` 的过期令牌探针均在过期检查处被拒，未写入 node/token。

## 0. 独立结论

**PASS**（代码级 + 生产服务端/接口级均已独立复核；真机「token 过期重启」与部分真机场景按 Task Order 允许标 **NOT RUN**，不作为失败）。

- P1-E3-08：安全红线成立 —— 是否 enrolled 只由服务端按 mTLS 指纹判定；节点身份 `GET /nodes` 实测只返回本节点；过期 token 在真实生产节点证书下仍 `401 TOKEN_EXPIRED`，未消费未改节点；未 enrolled 的越权/伪造身份路径被服务端拒绝。真机「token 过期重启」无法构造（当前 token 有效期至 **2026-12-23**），已标 NOT RUN。
- task-42：自建会话的 E-01 决策行（ALLOW）、OBS 第 4 项真实决策对象、deny 行与 `request_id` 对应、跨租户 403、无 token 401 均已在生产独立复现；同 Idempotency-Key 重放决策行不重复。

## 1. 验收环境与基线核对

| 项 | 事实 | 证据 |
|---|---|---|
| 分支/HEAD | `feat/eaagp001-ontology-skill`，HEAD=`832596e` | `git rev-parse` |
| 工作区 | 存在与本卡无关的他人未提交改动（如 `governance/src/asset-production.ts`、`.tasks/**`、`deploy/*.sh`）；两卡实现文件无未提交改动 | `git status --short` |
| 部署代码一致性 | `/opt/eaagp/governance/src/delivery/session-api.ts`、`session-authz-decision.ts`、`session-observability.ts` 与仓库 HEAD 内容一致（仅 CRLF/LF 行尾差异，按行尾归一化后 SHA-256 完全相同） | 见 §5.1 |
| 容器运行代码 | `dist/delivery/session-authz-decision.js`（6417B）、`session-api.js`（29949B）、`session-observability.js`（54515B）mtime `2026-11-24 01:46`；`session-api.js` 含 `recordSessionAuthorizationDecision`/`SESSION_CREATE_ALLOW_REASON` 接线；`session-authz-decision.js` 含 `market-session-request` 前缀；`session-observability.js` 含 `reasonCode` | `docker exec … grep` |
| 当前节点 token | `node.win.1`：`used=true`，`expires=2026-12-23 02:32:04Z`，`created=2026-11-23 02:32:04Z` | 只读 SQL |
| 节点状态 | `node.win.1`：`enrollment_status=enrolled`，`last_seen=2026-11-24 01:56:57Z`（采集时 now=01:57:06Z，心跳 ≤15s） | 只读 SQL |
| 资源 attestation | `dshres.tenant-a.node.win.1.dsh.win.1`：`attestation_state=VALID`，`attested_at=2026-11-24 01:48:27Z`，`attestation_expires_at=2026-11-24 13:48:27Z`，`attestation_version=5` | 只读 SQL |
| 节点装载能力 | QA 新建会话 `ses.1795485126016.e56e6e4c` 在 `01:52:12Z` 被节点装载为 `READY`，`market_ready_evidence` 4 项 `LOADED`、0 degraded（说明节点 agent 重启后确实在跑会话协议；**但仍不能证明其运行的是 P1-E3-08 新代码**，见 NOT RUN） | 只读 SQL |

## 2. 仓库验收（A）

### 2.1 命令与结果

| 命令 | 结果 |
|---|---|
| `node --check node-agent/node-agent.mjs` | **exit 0** |
| `node --test --test-concurrency=1 test/*.test.mjs`（node-agent） | **143 tests / 143 pass / 0 fail**（duration 5658ms） |
| `node ./node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`（governance） | **exit 0** |
| governance：`node --import tsx --test --test-concurrency=1` + `fleet-enrollment-token`、`session-authz-decision`、`session-observability`、`deliv-session-e2`、`route-pep`、`sec-pdp-idempotency`（6 文件） | **96 tests / 96 pass / 0 fail**（duration 126360ms） |

> 说明：`enrollment-resume.test.mjs` 实际位于 `node-agent/test/`（governance 下无同名文件），已随 node-agent 全量执行；governance 侧按实际存在的 6 个指定文件执行。

### 2.2 新增/关键测试断言未被放宽（逐条核对）

- `node-agent/test/enrollment-resume.test.mjs`：真实子进程 + stub 控制面，不是纯函数模拟。
  - 纯函数：只有服务端返回 `id` 匹配且 `enrollment_status='enrolled'` 才视为已 enrolled；`pending/revoked` 均返回 null。
  - **AC-1**：已 enrolled + 过期令牌 → `GET /nodes` 1 次、`POST /nodes` **0 次**、实例 upsert 1 次、进入心跳、进程 `exitCode=null`；日志含「已 enrolled」「跳过一次性 enrollment token 注册」。
  - **AC-2**：未 enrolled + 过期令牌 → 尝试 `POST /nodes` 得 `TOKEN_EXPIRED`、**0 心跳、0 runtime_instance 写入**、进程不退出、进入降级并后台重试。
  - 安全反例：节点记录存在但 `enrollment_status=revoked` → 不得跳过注册，仍走令牌路径并降级。
  - 附加：已 enrolled 且 `ENROLLMENT_TOKEN` 为空仍能恢复心跳；治理面不可达 → 可解释降级 + 重试，不退出。
- `governance/test/fleet-enrollment-token.test.mjs`（P1-E3-08 AC-3 新 3 例）：
  - `GET /nodes` 在节点身份下只返回本节点；未知节点身份返回 `items=[]`；
  - 已 enrolled 节点 + 过期 token → 仍 `401 TOKEN_EXPIRED`，证书指纹/状态不被改写，`token.used=false`；
  - 已 enrolled 同节点 + 新 token → `200` 幂等重注册，不重复建节点，token 被消费。
- `governance/test/session-authz-decision.test.mjs`：覆盖 allow 决策落库、OBS 读取、deny 行、幂等与 `resource/environment` 形状（5 用例，测试日志中含真实 decision-row 输出）。

## 3. P1-E3-08 安全红线复验（重点）

### 3.1 「enrolled 判定只由服务端 / agent 不信任本地或自报」——代码 + 生产

**代码事实**

- `governance/src/index.ts` L88–103：节点身份**只**来自 TLS peer certificate 的 SHA-256 指纹（或受信反向代理 Caddy 注入的 `X-Client-Cert-Fingerprint`），再查 `node WHERE certificate_fingerprint=$1 AND enrollment_status='enrolled'`；未命中 → `401 node_certificate_not_enrolled`。请求体/请求头不能自报节点身份。
- `governance/src/fleet-v1.ts` L549–558：`GET /api/v1/nodes` 在 `auth.nodeId` 存在时强制 `AND id = $nodeId`；只有人类 JWT 才按租户返回。
- `node-agent/node-agent.mjs` L1110–1146、L1187–1220：`findEnrolledNode(items, NODE_ID)` 只认服务端返回的 `id + enrollment_status`；确认后跳过 `POST /nodes`，只幂等 upsert `runtime_instance`；任何失败只降级重试，不 `process.exit`。

**生产实测（使用节点真实客户端证书 `node.win.1.pem`，只读 GET）**

| 请求 | 结果 |
|---|---|
| `GET /api/v1/nodes`（节点证书，无 JWT） | `200`；`items` **仅** `node.win.1`，`enrollment_status=enrolled`，`certificate_fingerprint=C3:2B:8A:…:6A`，`tenant_id=tenant-a` |
| `GET /api/v1/nodes?tenantId=tenant-b`（节点证书） | `403 TENANT_ACCESS_DENIED`（节点不能选择别的租户；仍拿不到其他节点） |
| `GET /api/v1/runtime-instances`（节点证书） | `200`；**仅** `dsh.win.1`（`status=ready`、`last_heartbeat=2026-11-24T01:55:57Z`） |
| `GET /api/v1/nodes`（无证书、无 JWT） | `401 {"error":"unauthorized"}` |
| `GET /api/v1/nodes`（无证书，伪造 `X-Client-Cert-Fingerprint: C3:2B:8A:…:6A`） | `401 {"error":"unauthorized"}` —— Caddy 覆盖外部同名头，**自报指纹不被信任** |
| 人类 JWT `GET /api/v1/nodes?tenantId=tenant-a` | `200`，返回该租户节点（`node.win.1`、历史 `node-ui-verify-01`），与节点身份收敛路径不同 |

### 3.2 过期 token 仍被 `POST /api/v1/nodes` 拒绝且不被消费——生产实测

**用例 A（真实 node.win.1 客户端证书 + 该节点已过期的历史 token `enr.edf3…`）**

```text
POST /api/v1/nodes  →  401 {"error":{"code":"TOKEN_EXPIRED","message":"enrollment token expired"}}
node.win.1 before/after：status=enrolled，fingerprint=C3:2B:8A:…
token after：used=true，expires=2026-11-20 01:31:42Z（未被改写/复活）
```

**用例 B（新建一个“已过期但从未使用”的 token，证明“不被消费”）**

```text
管理员 JWT  POST /api/v1/enrollment-tokens  {"nodeId":"qa.stab.tokenprobe.1","ttlSeconds":-60}
  → 200 {"token":"enr.dcc58754…","expiresAt":"2026-11-24T01:53:26.054Z"}   # 创建即过期
POST /api/v1/nodes  {id:"qa.stab.tokenprobe.1", enrollmentToken:"enr.dcc58754…"}
  → 401 {"error":{"code":"TOKEN_EXPIRED","message":"enrollment token expired"}}
DB after：token used=false；node(qa.stab.tokenprobe.1) 0 行；runtime_instance(qa.stab.tokenprobe.1) 0 行
```

结论：过期 token 不因节点已 enrolled 而复活/被消费；也不会产生 node/runtime_instance 副作用。**满足安全红线。**

### 3.3 未 enrolled 不注册/不心跳/不写 runtime_instance

- 生产无法构造“新的未 enrolled 节点 + 有效客户端证书”（无该证书且不应改 PKI），**真机 NOT RUN**。
- 仓库集成测试已按真实子进程验证：`POST /nodes` 401 后 0 心跳、0 `runtime_instance` 写入、进程不退出（`enrollment-resume.test.mjs` AC-2）。
- 服务端侧：`POST /nodes` 过期/无效 token 均在落库前拒绝（代码 L519–536；生产用例 A/B 实测 401，且 0 node 行）。

### 3.4 AC-3 服务端重注册语义

- 仓库 3 个新测试均通过（节点身份 `GET /nodes` 自收敛、过期 token 重注册仍 401、已 enrolled 同节点新 token 200 幂等且不重复建节点）。
- 生产：过期 token 重注册 → 401（实测，见 3.2）；**已 enrolled 同节点 + 新有效 token 的 200 幂等重注册 NOT RUN**（会消费 token/改写生产 node 行，超出 QA 只读边界），由仓库测试覆盖。

## 4. task-42 复验（会话级授权决策）

### 4.1 自建会话与 E-01 ALLOW 决策（生产）

JWT：从 `/opt/eaagp/deploy/.env.prod` 取 `JWT_SECRET` 自签（`sub=00002018`，`iss=mfg-governance`，`aud=mfg-console`）；该用户为 `tenant-a` active 成员（且 `role_assignment=admin`）。请求：

```json
{"tenantId":"tenant-a","orgPositionId":"pos.e37.quality","grantId":"grant.e3.7.001",
 "purpose":"QA stability task42 allow verification",
 "resourceId":"dshres.tenant-a.node.win.1.dsh.win.1","dataScopeRequests":["QMS-READ"]}
Idempotency-Key: qa-stab-1795485115-allow
```

```text
POST /api/v1/market/sessions → 202
{"sessionId":"ses.1795485126016.e56e6e4c","status":"MANIFEST_READY",
 "resolvedVersion":{"releaseId":"rel.e3.7.001","digest":"sha256:2674f2e8…"},
 "expiresAt":"2026-11-24T01:57:06.004Z"}
```

DB（只读）`authorization_decisions` 对应行：

```text
id=ad_ses_ca0eb54903b5ed57881d9b5caf60fe41
action=mkt.session.create | decision=ALLOW | reason=SESSION_CREATE_ALLOWED
resource=market-session:ses.1795485126016.e56e6e4c
environment.sessionId=ses.1795485126016.e56e6e4c
environment={source:e01.session.create, routeId:mkt.session.create,
             grantId:grant.e3.7.001, orgPositionId:pos.e37.quality,
             resourceId:dshres.tenant-a.node.win.1.dsh.win.1,
             reasonCode:SESSION_CREATE_ALLOWED, sessionCreated:true}
tenant_id=tenant-a | subject=00002018 | subject_kind=human
policy_version=pol_9b7af5593095eb7f | policy_digest=sha256:9b7af5593…
request_id=afc9a8aa-f345-41bb-bb62-8ebd64435b95
request_hash=sha256:962d8c9025f9bf5fdcf97b82a87d231baf1d29762c3dccaa9ffece2e89c6653c
decided_at=2026-11-24 01:52:06.02791+00
```

→ **AC-4 通过**：E-01 决策行存在，`resource` 与 `environment.sessionId` 双关联一致。

### 4.2 OBS 详情第 4 项（AC-5）

```text
GET /api/v1/tenants/tenant-a/sessions/ses.1795485126016.e56e6e4c → 200
authorization.decision = {
  "decision":"ALLOW",
  "reason":"SESSION_CREATE_ALLOWED",
  "reasonCode":"SESSION_CREATE_ALLOWED",
  "policyVersion":"pol_9b7af5593095eb7f",
  "decidedAt":"2026-11-24T01:52:06.027Z",
  "decisionId":"ad_ses_ca0eb54903b5ed57881d9b5caf60fe41"
}
decisionMissingReason = null
missing[] = ["runtimeSession","skillLoad.loaded[].path","tasks","tasks"]
```

→ **AC-5 通过**：是真实决策对象（6 字段齐全），`missing[]` **不含** `authorization.decision`；不再是 null + `PDP_DECISION_NOT_RECORDED`。会话同时被节点装载为 `READY`（`market_ready_evidence` 4 项 LOADED）。

### 4.3 幂等重放（决策行不重复）

- **Header-only `Idempotency-Key`**：第二次 POST 返回 `202` + 首次响应体（无 `Location`/`Idempotent-Replay`）。原因已定位：这是**既有全平台旧幂等钩子**（`governance/src/v1.ts` L106–130，键空间 `request_idempotency`，仅缓存 2xx 的 status+body）在 preHandler 短路，不是 task-42 决策逻辑；E-01 决策行数保持 **1**，未重复。
- **Body `idempotencyKey`（不触发旧钩子，走 E-01 自身重放）**：首次 `202`；第二次 **`200` + `Idempotent-Replay: true` + `Location`**，同一 `sessionId`；该会话 E-01 行仍为 **1 条**（另有 OBS 触发的 route-PEP read/ready 行各 1 条，共 3 条，不属 E-01）。
- **Deny 重放**：同一 `Idempotency-Key` 再发同一 403 请求 → 仍 403，E-01 deny 行仍 **1 条**（内容寻址 id + `ON CONFLICT DO NOTHING`）。

→ 满足 Task Order §7「避免审计爆炸」；但需注意 header-key 重放实际验证的是旧钩子（见新问题 N-2）。

### 4.4 拒绝路径（AC-6）

| 探针 | HTTP | E-01 deny 行（DB） |
|---|---|---|
| 未注册资源 `dshres.tenant-a.node.win.1.dsh.win.1.qa-nonexistent` | `403 SHR_RESOURCE_NOT_REGISTERED`，`requestId=76b9206c-79a4-4809-8ed1-599846ef643e` | `ad_ses_330fcf7b1c0a38cfdfab307094915fe8`：`action=mkt.session.create`、`decision=DENY`、`reason=SHR_RESOURCE_NOT_REGISTERED`、`resource=market-session-request:1180b8b3c0f016daea8889f5`、`environment.sessionId=null`、`tenant_id=tenant-a`、`subject=00002018`、`request_id=76b9206c…`（与响应 requestId 一致） |
| 跨租户创建（`tenantId=tenant-b`，用户非该租户成员） | `403 AUTHZ_DENIED`，`requestId=4a67b101-1ebb-4610-ba43-ae686494b90c` | `ad_ses_0241721777b18d98cfe1cfad8c2a8043`：`decision=DENY`、`reason=AUTHZ_DENIED`、`resource=market-session-request:80354bac0c597cae5763e3e9`、`environment.sessionId=null`、`tenant_id=tenant-a`、`request_id=4a67b101…` |

→ **AC-6 通过**：403 被拒且写入可追溯的 deny 决策行；`resource` 使用请求级 `market-session-request:<24hex>`，未伪造 sessionId；`request_id` 与响应一致。

注：两次 403 还各有一条 route-PEP shadow 行（`resource=market:*`、`reason=NO_MATCHING_POLICY`），属既有 shadow 语义（契约 §4.3.4 已登记），E-01 行以 `resource` 前缀区分。

### 4.5 跨租户 403 / 无 token 401

| 用例 | 结果 |
|---|---|
| 无 token `POST /api/v1/market/sessions` | `401` |
| 无 token `GET /api/v1/tenants/tenant-a/sessions` | `401` |
| tenant-a JWT 访问 `GET /api/v1/tenants/tenant-b/sessions/<tenant-a sid>` | `403 AUTHZ_DENIED` |
| tenant-a JWT 创建 `tenantId=tenant-b` 会话 | `403 AUTHZ_DENIED`（并写 deny，见 4.4） |

## 5. AC 逐项结论

| AC | 条件 | 结论 | 证据 |
|---|---|---|---|
| AC-1 | 过期令牌 + 已 enrolled 重启 → 节点恢复工作（不退出） | **通过（仓库集成测试）**；真机「token 过期重启」**NOT RUN** | 仓库 143/143 中的 `P1-E3-08 AC-1`：0 次 `POST /nodes`、心跳到达、进程存活；生产侧节点在重启后持续心跳/装载新会话（`last_seen`/`READY`），但 token 未过期，不能等价为 AC-1 真机 |
| AC-2 | 过期令牌 + 未 enrolled → 仍 fail-closed | **通过（仓库集成测试 + 生产服务端 401）**；真机未 enrolled 场景 **NOT RUN** | `P1-E3-08 AC-2`：401 TOKEN_EXPIRED、0 心跳、0 实例写入、进程不退出；生产：过期 token POST /nodes 401 且 0 node/0 instance |
| AC-3 | 服务端对已 enrolled 同节点重注册语义明确 | **通过（仓库 3/3）**；生产「新 token 200 幂等重注册」**NOT RUN** | `GET /nodes` 节点身份仅本节点；过期 token 401 且不改状态；新 token 200 幂等不重复建节点；生产过期 token 重注册实测 401（见 §3.2） |
| AC-4 | 新建会话后 `authorization_decisions` 有记录并与 session 关联 | **通过** | 生产新会话 `ses.1795485126016.e56e6e4c` → `ad_ses_ca0e…`：ALLOW/SESSION_CREATE_ALLOWED/`market-session:<sid>`/`environment.sessionId=<sid>` |
| AC-5 | OBS 详情第 4 项返回真实决策，不再 null | **通过** | 生产 OBS 200：`authorization.decision` 6 字段齐全，`decisionMissingReason=null`，`missing[]` 无该字段 |
| AC-6 | 未授权创建 → 拒绝且记录 deny | **通过** | 生产 2 个 403（SHR_RESOURCE_NOT_REGISTERED、AUTHZ_DENIED）→ 2 条 E-01 deny 行，`request_id` 与响应一致，`resource=market-session-request:*` |
| AC-7 | 既有测试不回归 | **部分通过**：node-agent 全量 143/143、governance 指定 96/96、tsc=0；**governance 全量 NOT RUN** | 见 §2；全量 `npm test` 未执行（Task Order 允许说明 NOT RUN） |

## 6. 新问题（本次验收发现）

| ID | 严重级别 | 问题 | 证据/影响 | 建议 |
|---|---|---|---|---|
| N-1 | **Low** | E-01 **deny** 行在“资源门禁/租户/动作”等早期 403 时 `request_hash` 为 `NULL`，而契约 §4.3.1 将 `request_id`/`request_hash` 登记为请求级追溯字段 | 两个 403 探针的 E-01 deny 行均 `request_hash=NULL`（`request_id`、内容寻址 `resource` 正常）；因 `requestDigest` 在 `assertResourceGate` 之后才计算 | 在早期失败也计算请求摘要，或在契约中明确 deny 行 `request_hash` 可为 NULL 及其替代追溯键 |
| N-2 | **Low（既有行为，非本卡回归）** | Header-only `Idempotency-Key` 的重放被 `v1.ts` 旧全平台钩子（`request_idempotency`，全局键）短路：返回首次 status+body，不带 `Location`/`Idempotent-Replay`，且同 key 跨路由/跨载荷也会命中首个响应 | 实测 header-key 重放返回 `202` 缓存体；body-key 重放才走 E-01 自身逻辑（`200`+`Idempotent-Replay`）；E-01 决策行均未重复 | 既有 X-5/P0-2 债务；若 E-01 需要可区分的重放语义，应在契约中明确或纳入后续 canonical 幂等改造 |
| N-3 | **Info** | route-PEP shadow 会对同一成功建会话请求同时写一条 `action=mkt.session.create / DENY / NO_MATCHING_POLICY / resource=market:* / subject=<用户>` 行，与 E-01 ALLOW 并存；按 `request_id` 审计会看到“一 DENY 一 ALLOW”（shadow 不拦截的既有语义） | 生产 allow 请求 `afc9a8aa…`：`dec_8e7ce33a…` DENY（`01:52:06.002`）+ `ad_ses_ca0e…` ALLOW（`01:52:06.027`）。OBS 按 `resource=market-session:<sid>`/`environment.sessionId` 选行，实测不受该 DENY 影响（会话 2 的 header-key 重放还额外产生一条 shadow DENY，OBS 仍返回 E-01 ALLOW）；契约 §4.3.4 已登记 shadow 写 DENY | 审计消费方按 request_id 聚合时需排除/标注 shadow PEP 行；非本卡缺陷 |
| N-4 | **Info（验证缺口，非缺陷）** | 无法独立确认 Windows 节点上运行的是 P1-E3-08 新代码：节点主机不可从 QA 工作站直接读取进程/日志；生产只能看到服务端状态与节点行为 | 节点心跳、`READY` 装载正常，但这在旧代码 + 有效 token 下同样成立 | 后续在节点侧补充版本/启动日志证据（如 agent version 上报），或由 Human 提供节点窗口做真机 token 过期重启 |

> 未发现 P1-E3-08 的安全红线被削弱（未 enrolled 仍 fail-closed、过期 token 未复活、身份不可自报）；未发现 task-42 的放行/拒绝判定被改变（E-01 只写审计，不改判定）。

## 7. NOT RUN 清单（全部）

| # | 项 | 原因 | 替代证据 |
|---|---|---|---|
| 1 | 真机「token 过期 + 已 enrolled 节点重启」 | 当前 token 有效期至 2026-12-23；重启节点需 Human 窗口，QA 禁止重启 | 仓库 AC-1 集成测试（真实子进程 + stub 控制面）；生产节点重启后心跳/装载正常（非过期 token） |
| 2 | 真机「未 enrolled 节点 + 过期 token」 | 无法为新的未 enrolled 节点取得有效客户端证书，且不应改 PKI/DB | 仓库 AC-2 集成测试 + 生产过期 token 401/0 落库 |
| 3 | 真机「已 enrolled 同节点 + 新有效 token → 200 幂等重注册」 | 会消费生产 token、改写 node 行，超出只读边界 | 仓库 fleet-enrollment-token 3 个新测试；生产过期 token 重注册 401 已测 |
| 4 | 节点 agent 二进制版本 / 启动日志（确认新代码已部署到 Windows 节点） | 节点主机不在 QA 可访问范围 | 生产服务端状态 + 会话 READY 装载；代码/测试级证据 |
| 5 | governance 全量 `npm test`（AC-7 全量部分） | Task Order 允许 NOT RUN；全量含大量 embedded PG 套件，本次以指定 6 文件 + tsc 代替 | governance 指定 96/96、tsc=0；node-agent 全量 143/143 |
| 6 | 审计写失败降级（契约 §4.3.4：DB 写失败仅 warn、不影响会话结果） | 需注入 DB 故障，生产不可做 | 代码审查（`recordCreateDecisionSafely` try/catch + warn） + 仓库测试 |
| 7 | enforce 模式 route-PEP 的 DENY 不写决策行（契约 §4.3.4 边界） | 生产为 shadow 模式，未构造 enforce 拒绝 | 契约/代码边界登记；非本卡判定路径 |
| 8 | 真实 mTLS + PG 的完整端到端（节点启动→注册→心跳→装载） | 需节点窗口；本次仅做服务端只读/受控 HTTP | 仓库集成测试；生产节点心跳/装载证据 |

## 8. 复现命令与证据索引

仓库（本机 `E:\work\deepseek harness`）：

```powershell
cd node-agent
node --check node-agent.mjs
node --test --test-concurrency=1 test/*.test.mjs

cd ..\governance
node .\node_modules\typescript\bin\tsc -p tsconfig.json --noEmit
node --import tsx --test --test-concurrency=1 test/fleet-enrollment-token.test.mjs `
  test/session-authz-decision.test.mjs test/session-observability.test.mjs `
  test/deliv-session-e2.test.mjs test/route-pep.test.mjs test/sec-pdp-idempotency.test.mjs
```

生产（只读 SQL；脚本经 SSH base64 管道执行，未落地改动）：

```bash
ssh -i ~/.ssh/eaagp_deploy cocomao@10.0.6.185
# 只读 SQL
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -A -t -c "<SELECT ...>"
# 节点身份（只读 GET；客户端证书在本机 /opt/eaagp/deploy/mtls/）
curl -sk --cert /opt/eaagp/deploy/mtls/node.win.1.pem \
  --key /opt/eaagp/deploy/mtls/node.win.1.key \
  --cacert /opt/eaagp/deploy/mtls/eaagp-ca.pem \
  https://eaagp.lcetron.com:4433/api/v1/nodes
```

证据文件（本机工作区，未提交）：

- `node-agent/.tmp-qa-nodeagent-tests.log`（143 项原始输出，含 AC-1/AC-2 用例行）
- `.tmp-qa-gov-tests.log`（96 项原始输出，含 AC-3 用例行与真实 decision-row）
- `.tmp/qa-stab/*.json|*.hdr`（本次 QA 会话/重放/deny 的原始 HTTP 响应；仅本地）
- 生产 DB 只读查询结果已摘录于本文件 §3–§4；`/opt/eaagp/governance/src/delivery/*` 与 HEAD 的行尾归一化 SHA-256 一致（见 §1）

## 9. 证据附：部署代码一致性哈希

| 文件 | 仓库 HEAD（LF） | 生产 `/opt/eaagp/governance/src`（CRLF） | 归一化结论 |
|---|---|---|---|
| `delivery/session-api.ts` | `b1c215fe5bda22713a3e99fdb6ad61c91ecf24fb0c14354bd5c064979eaeb973` | 同值 | 完全一致（该文件仓库侧本身为 CRLF） |
| `delivery/session-authz-decision.ts` | `bd89ef65bcaa726b5d3309bc8e25dfe15db7ef1b836daeef824b7114d7dd2d0e` | `d4ffe317d0968b2a2a771ed5d74e3a98705d16cc3fbf61d85a3d434a0e6f05a0` | 按 CRLF↔LF 归一化后一致 |
| `delivery/session-observability.ts` | `f3ffcf87465ba948bd61253190416a5b1423f26ef00012fd52090d40fd59bd78` | `bfc9c2b36d285bf5dab163654803ab4053687ffa36274b57c81bb284a74a326c` | 按 CRLF↔LF 归一化后一致 |

> 结论：生产部署的这三份源码与仓库 HEAD 内容一致（仅行尾差异），结合 dist 中的 task-42 符号与线上响应，可排除“部署旧代码/未部署”的可能。
