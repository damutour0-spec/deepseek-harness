# Lease 续租 API 契约（SessionLease Renewal）

- 文档状态：`proposed`（C2 契约先行；**未授权实施**，不构成 Task Order 或代码改动）
- 日期：2026-11-23
- 任务：task-18；权威规范：task-11 §B.3/§D（task-14 实现续租/宽限）
- 主责：Architect Agent；流程负责人：Manager Agent；实施 Owner：DELIV（端点+持久化）+ node-agent（调用方）
- 依据：`.tasks/approved/EAAGP-C2-LEASE/task-order.md`、[lease-generation.md](./lease-generation.md)、[lease-vs-authz.md](./lease-vs-authz.md)、[0009 会话资源交付](../adr/0009-session-resource-delivery.md)
- 代码事实基线：HEAD `a82d2d1`；`governance/src/delivery/session-lease.ts` 已有纯函数 `renewSessionLease`（`sequence+1`、`LEASE_STALE_SEQUENCE`/`LEASE_EXPIRED`/`LEASE_NOT_ACTIVE`/`LEASE_RENEW_TOO_EARLY`/`LEASE_REVOKED`）；`market_lease` 尚无 `lease_generation`/`last_renewed_at`/`renewal_grace_until`；**续租端点尚未实现**；`action-registry.data.ts` 已注册 `mkt.session.heartbeat`。
- 边界：只写 `docs/contracts/`；不改代码/Migration/注册表；不 commit/push（lead 统一推送）。

## 1. 续租责任方（本契约建议）

**建议：方案 B —— 新增节点身份续租端点，由 node-agent 在 RUNNING 期间按 `renew_after` 定时调用；治理侧只负责签发/校验/持久化，不代替节点续租。**

理由：

1. task-11 §B.3 要求"执行期自动续租"，执行者是 node-agent（持有 Lease/资源身份）；治理侧无法知道每个任务的实际执行进度。
2. 现有 `E-04 heartbeat` 语义是"会话健康/续租"混合，且尚未实现为独立契约；把续租塞进心跳会让错误码/幂等/宽限语义含混（见 §8 方案 A 对比）。
3. 独立端点可精确表达 `leaseId + presentedSequence + leaseGeneration` 三个防重放/防陈旧参数，并对 `LEASE_GENERATION_STALE` 做确定性拒绝。
4. 未来 Event 线不引入 Lease（task-11 §C），端点只服务 Session 线，职责单一。

**替代方案 A（不推荐，保留为回退）**：复用 `E-04 POST /api/v1/market/sessions/{id}/heartbeat`，把本契约的请求/响应/错误码原样并入心跳。若最终选 A，必须在 E-04 契约中显式声明"心跳即续租"，且不得再另设续租端点（避免双写/双递增 sequence）。

> 本建议不改变 task-11 的语义；最终以 Manager 派发 task-14 时固化为准。

## 2. 端点

```http
POST /api/v1/market/sessions/:sessionId/lease/renew
```

| 项 | 规则 |
|---|---|
| 方法/路径 | `POST`，`/api/v1/market/sessions/{sessionId}/lease/renew` |
| 认证 | **节点身份 mTLS**（与 E-02/E-03 同源，`req.auth.nodeId`）；生产不允许人类/服务身份 |
| 绑定 | 节点必须绑定该 session 的 `resourceId`（会话资源绑定 + 资源门禁）；见 §3 校验顺序 |
| 请求体 | JSON（见 §2.1） |
| 响应 | 200 JSON（见 §2.2）；失败 `{error:{code,message,requestId,details?}}` |
| 幂等 | 必须带 `Idempotency-Key`；同键同载荷重放返回首次响应（§4） |
| 审计 | 成功/失败/宽限进入/恢复/陈旧拒绝均审计（§7） |

### 2.1 请求

```json
{
  "leaseId": "lease.1795407766290.a3bd22c9",
  "presentedSequence": 3,
  "leaseGeneration": 2,
  "ttlSeconds": 300
}
```

| 字段 | 必填 | 规则 |
|---|---|---|
| `leaseId` | 是 | 当前持有的 Lease；必须属于路径 `sessionId` |
| `presentedSequence` | 是 | 客户端持有的当前 `sequence`；用于防重放/幂等（非 generation） |
| `leaseGeneration` | 是 | 客户端持有的 `lease_generation`；必须等于服务端当前值（否则 `LEASE_GENERATION_STALE`） |
| `ttlSeconds` | 否 | 请求的续租 TTL；缺省用 Lease/策略值；超过上限按上限（上限由 DELIV 配置，建议 ≤ 当前 TTL 的 2 倍）；非法 → 400 |

**请求头**：

| 头 | 必填 | 说明 |
|---|---|---|
| `Idempotency-Key` | 是 | 续租幂等键；作用域 `(tenantId, sessionId, key)`；保留窗口建议 ≥ 5 分钟 |
| `Content-Type` | 是 | `application/json` |

### 2.2 成功响应（200）

```json
{
  "leaseId": "lease.1795407766290.a3bd22c9",
  "sessionId": "ses.001",
  "tenantId": "tenant-a",
  "status": "ACTIVE",
  "sequence": 4,
  "leaseGeneration": 2,
  "issuedAt": "2026-11-23T08:00:00.000Z",
  "renewAfter": "2026-11-23T08:05:20.000Z",
  "leaseExpiresAt": "2026-11-23T08:07:00.000Z",
  "lastRenewedAt": "2026-11-23T08:02:00.000Z",
  "renewalGraceUntil": null,
  "revocationEpoch": 3,
  "signature": { "alg": "ed25519", "keyId": "key.session-lease-1", "purpose": "session-lease", "signedAt": "…", "value": "…" }
}
```

- `leaseExpiresAt` 是 `expires_at` 的 API 别名（见 [lease-generation.md](./lease-generation.md) §2.1）。
- **时间字段（N-2）**：`issuedAt` **保持首次签发值不变**（续租不覆写）；`lastRenewedAt` 每次成功续租推进；`expiresAt`/`renewAfter`/`sequence` 推进；`leaseGeneration` 普通续租不变。示例：`issuedAt=08:00`（首次签发）、`lastRenewedAt=08:02`（本次续租，TTL=300s → `leaseExpiresAt=08:07`、`renewAfter=08:05:20`）。
- **普通续租**：`sequence + 1`、`leaseGeneration` 不变、`issuedAt` 不变、`lastRenewedAt` 更新、`leaseExpiresAt` 延长、`renewAfter` 推进、`renewalGraceUntil=null`、`status=ACTIVE`。
- 响应中的签名 Lease 必须覆盖新字段（generation/lastRenewedAt/grace），见 lease-generation §2.3。
- 若本次续租发生在宽限期内且成功：清空 `renewalGraceUntil`，返回正常 200（不返回"降级"状态）。

### 2.3 非成功响应体

```json
{
  "error": {
    "code": "LEASE_GENERATION_STALE",
    "message": "presented lease generation 1 is stale; current is 2",
    "requestId": "req-…",
    "details": { "leaseId": "…", "presentedGeneration": 1, "currentGeneration": 2 }
  }
}
```

## 3. 校验顺序与错误码（确定性）

服务端必须按以下顺序校验，**先认证/绑定，再状态/代际，再窗口**；任一失败即拒绝并审计：

```text
1. 节点身份：mTLS 有效 + nodeId；否则 401/403 NODE_IDENTITY_REQUIRED
2. 会话存在且属于本节点资源（session.resourceId 绑定）；否则 404 LEASE_NOT_FOUND（不泄露）
   客户端自报 resourceId 仅作一致性校验，权威 = 会话记录的 resourceId
3. Lease 存在（leaseId）：否则 404 LEASE_NOT_FOUND
4. Lease 不属于路径 session（或 body.sessionId 不一致）：409 LEASE_SESSION_MISMATCH
5. Lease tenant != 节点/会话 tenant：403 LEASE_TENANT_MISMATCH
6. generation：请求 leaseGeneration != 当前 lease.lease_generation：409 LEASE_GENERATION_STALE
7. 状态：EXPIRED/OFFLINE_HALTED → 409 LEASE_EXPIRED；ISSUED/REVOKED → 409 LEASE_NOT_ACTIVE
8. sequence：presentedSequence != sequence → 409 LEASE_STALE_SEQUENCE
   （同 Idempotency-Key 同载荷的重放按 §4 返回首次成功响应，不报 stale）
9. 窗口：now < renew_after → 409 LEASE_RENEW_TOO_EARLY
10. 资源/会话门禁：evaluateSessionResourceAccess(phase=RENEW) 拒绝 → 对应 SHR_*/403；
    grant 已撤销 → 403 GRANT_NOT_ACTIVE；资源不合规 → 403 READY_RESOURCE_NOT_ELIGIBLE
11. 事务内锁定并复核 expires_at/renewal_grace_until；过期 → 409 LEASE_EXPIRED
12. 成功：同一行更新 sequence/last_renewed_at/expires_at/renew_after/grace=null，
    重签 lease JSON；写审计；返回 200
```

| HTTP | code | 触发 |
|---|---|---|
| 401/403 | `NODE_IDENTITY_REQUIRED` | 非节点身份/未绑定资源 |
| 403 | `LEASE_TENANT_MISMATCH` | lease 与 task/会话/节点租户不一致 |
| 403 | `GRANT_NOT_ACTIVE` | 会话 Grant 已撤销/过期（资源能力不再有效） |
| 403 | `READY_RESOURCE_NOT_ELIGIBLE` / `SHR_*` | 资源门禁拒绝 |
| 404 | `LEASE_NOT_FOUND` | 会话/Lease 不存在或不可见 |
| 409 | `LEASE_SESSION_MISMATCH` | lease 与 session 不匹配 |
| 409 | `LEASE_GENERATION_STALE` | generation 不匹配（陈旧执行者） |
| 409 | `LEASE_NOT_ACTIVE` | 状态非 ACTIVE（ISSUED/REVOKED） |
| 409 | `LEASE_EXPIRED` | 已过期（含清扫后/宽限结束） |
| 409 | `LEASE_STALE_SEQUENCE` | 旧 sequence（非幂等键重放） |
| 409 | `LEASE_RENEW_TOO_EARLY` | 未到 `renew_after` |
| 400 | `LEASE_TTL_INVALID` / `INVALID_BODY` | 参数非法 |
| 409 | `LEASE_REVOKED` | revocation epoch 已推进（撤销竞争中） |
| 503 | `AUTHORIZATION_UNAVAILABLE`（§6.2）/ `LEASE_RENEW_UNAVAILABLE`（建议域码） | 依赖不可用；节点应重试并进入宽限（§5） |

> **§6.2 17 个目标码不新增、不放宽**（见 [lease-generation.md](./lease-generation.md) §5.2）；若切 target 模式，细码映射为 `LEASE_INVALID`（403）/`RESOURCE_NOT_FOUND`（404），细码保留在 `legacyCode`，需 D-04 批次批准。

## 4. 幂等与并发

### 4.1 幂等

- `Idempotency-Key` 作用域 `(tenantId, sessionId, key)`；记录 `{requestHash, response, status, createdAt}`，保留 ≥5 分钟（或至该 sequence 已被下一次续租覆盖）。
- 同键同载荷：直接返回首次响应（200/4xx 原样），**不再次递增 sequence**。
- 同键异载荷：409 `IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD`（§6.2 目标码；legacy 可用现有 `IDEMPOTENT_CONFLICT` 映射）。
- 无幂等键：拒绝 400 `IDEMPOTENCY_KEY_REQUIRED`（与现有 E-01 风格一致）。

### 4.2 并发

- 续租更新必须 `SELECT … FOR UPDATE` 或条件更新 `WHERE lease_id=$1 AND status='ACTIVE' AND sequence=$2`；影响行数=0 → 重读后按 §3 判 stale/generation。
- 两个并发续租：一个成功（sequence+1），另一个：
  - 若同一 Idempotency-Key → 返回首个成功响应；
  - 否则 → 409 `LEASE_STALE_SEQUENCE`（旧 sequence）。
- **禁止**在续租中递增 `lease_generation`（见 lease-generation §4.2）；`sequence` 与 `generation` 分离。
- 多任务共享同一 Lease：node-agent 应按 lease 维度去重续租（单飞），避免每任务各续一次导致 sequence 抖动；服务端仍以 CAS/幂等兜底。

## 5. 失败与宽限期（与 task-11 B.3 对齐）

| 场景 | 服务端行为 | 节点行为 |
|---|---|---|
| 续租成功 | 更新 `last_renewed_at`、延长 `expires_at`、清 `renewal_grace_until`、`sequence+1` | 更新本地 Lease；继续执行；把新 generation（不变）带到结果上报 |
| 续租失败（可重试 503/网络/依赖不可用） | 若服务端收到请求：写 `renewal_grace_until = now + LEASE_RENEW_GRACE_SECONDS`；返回 503/可重试码 | 指数退避重试；grace 内可继续但标注 `DEGRADED_LEASE_GRACE`；**不得**据此延长超过 TTL |
| 续租失败（403/404/409 终止类） | 不写宽限（或写但立即终止，按 task-14 定稿）；返回对应码 | 停止续租；按码进入终止链 |
| 宽限内恢复 | 清空 grace；正常 200 | 移除降级标注 |
| 宽限结束仍失败 | Lease 置 `EXPIRED`（或 `OFFLINE_HALTED`，按离线判定）；generation +1（`LEASE_EXPIRED` 事件） | 任务暂停或终止（默认终止；不得静默继续）；结果上报按 generation 拒绝 |
| 控制面不可达（请求无法到达） | 服务端无感知 | 按 `expires_at + clockSkew` fail-closed；恢复后若 Lease 已 EXPIRED/generation 变化 → 终止 |
| 旧 generation 节点重试 | 409 `LEASE_GENERATION_STALE` | 停止，不得用授权/ToolGrant 绕过 |

- `LEASE_RENEW_GRACE_SECONDS` 由 DELIV 配置（建议 300s，与 TTL 同量级，最终由 task-14 定稿）。
- 宽限语义默认：**只允许已在跑任务继续并降级标注；宽限内不允许新 TaskRun 启动**（新任务严格 `now < expires_at` 且 ACTIVE；见 lease-generation §8 D-3）。
- **不得静默继续**：宽限结束必须产生任务状态变化（暂停/终止）与可区分错误码/审计。

## 6. 节点侧（node-agent）契约

1. **续租时机**：Lease ACTIVE 后，在 `renew_after` 达到时发起；每 `min(TTL/3, 60s)` 至少检查一次；多任务同 Lease 合并为单飞。
2. **请求携带**：`leaseId`、`presentedSequence`（本地最新）、`leaseGeneration`（本地快照）、`Idempotency-Key`（每次尝试唯一，重试同键）。
3. **成功**：更新本地 `sequence/expiresAt/renewAfter/lastRenewedAt`；`leaseGeneration` 不变；把 generation 写入后续 TaskRun 结果/证据。
4. **失败分类**：
   - 可重试（503/网络）→ 退避重试；进入本地宽限计时（以服务端/本地 `expires_at` 为准，不延长 TTL）；
   - `LEASE_GENERATION_STALE`/`LEASE_EXPIRED`/`LEASE_NOT_ACTIVE`/`LEASE_REVOKED` → 停止续租并进入终止链（上报时携带 generation，服务端拒绝成功）；
   - `LEASE_SESSION_MISMATCH`/`LEASE_TENANT_MISMATCH`/404 → 停止（配置错误/越权），告警。
5. **不得**把续租成功视为工具授权（见 [lease-vs-authz.md](./lease-vs-authz.md)）。
6. **证据**：每次续租尝试记录 `leaseId/sequence/generation/result/reasonCode/requestId`；失败/宽限/恢复进 TaskRun 证据或审计。
7. **E-02 外层 lease 绑定（R4-01）**：节点从 E-02 发现 RUNNING 会话的 Lease 时，必须先验签 `payload.manifest`，并要求外层 lease 的 `leaseId`/`nonce` 与签名 `manifest.lease` 一致；无签名 Manifest、缺 `nonce` 或不一致时不得登记/续租（fail-closed）。未配置 `SESSION_RESOURCE_ID` 时 audience 无法校验，同样 fail-closed。签名内 lease 窗口是签发时快照，续租后以服务端活 Lease 的 `sequence`/`expiresAt` 为准。该发现循环独立于 `SESSION_PROTOCOL_ENABLED`：关闭会话装载不应停止已运行任务的 Lease 续租。

## 7. 审计事件（建议）

| 事件 | 关键字段 |
|---|---|
| `LEASE_RENEWED` | leaseId、sessionId、tenantId、nodeId、sequence 前/后、generation、old/new expiresAt、requestId |
| `LEASE_RENEW_FAILED` | leaseId、reasonCode、retryable、graceUntil、requestId |
| `LEASE_GRACE_ENTERED` / `LEASE_GRACE_CLEARED` | leaseId、graceUntil、requestId |
| `LEASE_GENERATION_STALE` | leaseId、presented/current generation、nodeId、taskRunId（如有） |
| `LEASE_EXPIRED`（清扫/宽限结束） | leaseId、generation 前/后、reason、requestId |

> 审计不得记录签名原文/secret；`requestId` 必须可与网关/前端错误关联。

## 8. 方案 A（复用 E-04 heartbeat）对比（供 Manager 决策）

| 维度 | A：心跳即续租 | B：独立续租端点（推荐） |
|---|---|---|
| 端点 | `POST /sessions/{id}/heartbeat` | `POST /sessions/{id}/lease/renew` |
| 语义 | 健康 + 续租混合 | 单一职责 |
| 错误码 | 心跳错误与续租错误混在一起 | 可精确区分 6 个必需码 |
| 幂等 | 需为心跳增加幂等键 | 天然按 lease/sequence 幂等 |
| 与现有实现 | 心跳尚未实现，等于同等工作量 | 新增路由但可复用 `renewSessionLease` 纯函数 |
| node-agent 改动 | 若无心跳实现，仍需新增调用 | 新增调用 + 单飞逻辑 |
| 风险 | 未来心跳频率/健康语义变化会影响续租 | 独立演进 |

**决策点**：推荐 B；若选 A，本契约 §2～§6 全部适用（仅路径/方法名替换），且必须禁止同时存在两个续租入口。

## 9. 与现有实现/契约的衔接

- 复用 `renewSessionLease` 的校验逻辑（status/sequence/expired/too-early/revocation），**新增** generation 校验（§3 第 6 步），并按「同一行更新」语义持久化（不是插入新 lease 行）。
- 复用 `evaluateSessionResourceAccess(phase='RENEW')` 做资源门禁（现有 evaluator 已支持 `RENEW` phase）。
- **Action 建议**：复用已注册的 `mkt.session.heartbeat`（Action registry 已存在），不新增 action；若审计需要单独动作名，再走 SEC 注册表新增（不建议本批）。
- 路由安全元数据：`route-security.ts` 需登记该路由（principal `node`，action `mkt.session.heartbeat`，tenantScope `resource`，audit `sensitive`），由代码卡实现；本契约只定口径。

## 10. 验收映射（task-18 / task-14 AC）

| 验收 | 预期 |
|---|---|
| 200 正常续租 | `sequence+1`、`lastRenewedAt` 推进、`leaseExpiresAt` 延长、`leaseGeneration` 不变 |
| 早于 `renew_after` | 409 `LEASE_RENEW_TOO_EARLY` |
| 旧 sequence（非幂等重放） | 409 `LEASE_STALE_SEQUENCE` |
| 旧 generation | 409 `LEASE_GENERATION_STALE` |
| 跨 session / 跨租户 | 409 `LEASE_SESSION_MISMATCH` / 403 `LEASE_TENANT_MISMATCH` |
| 过期/非 ACTIVE | 409 `LEASE_EXPIRED` / `LEASE_NOT_ACTIVE` |
| 不存在 | 404 `LEASE_NOT_FOUND` |
| 同 Idempotency-Key 重放 | 返回首次响应，不重复递增 |
| 续租失败→宽限→恢复/终止 | `renewal_grace_until` 写/清；宽限结束任务非 RUNNING |

## 11. 与 task-11 / task-17 的一致性自查

| 检查项 | task-11/task-17 | 本契约 | 结论 |
|---|---|---|---|
| 续租更新字段 | `last_renewed_at`、延长 `lease_expires_at`；`issuedAt` 不变 | §2.2/§2.2（N-2）/§5 同一行更新 | 一致 |
| generation 普通续租不递增 | 硬规则 | §2.2/§4.2/§8 | 一致 |
| 续租失败宽限 | `renewal_grace_until`；结束暂停/终止 | §5 表 | 一致 |
| 必需的 6 个错误码 | 可区分 | §3 表全部覆盖 | 一致 |
| 执行者携带 generation | 占用/回传携带 | §6 node 契约 + lease-generation §4.4 | 一致 |
| Lease≠授权 | 不替代 PDP/PEP | §6.5 + lease-vs-authz | 一致 |
| Event 无 Lease | 一期不引入 | 端点仅 Session 线（§1） | 一致 |
| §6.2 17 目标码 | 不放宽 | §3 注 + lease-generation §5.2 | 一致 |
| 续租责任方 | task-14 待定稿 | 建议 B（独立端点），A 备选 | 待 Manager 固化 |

## 12. NOT RUN

- 未实现路由/持久化/幂等表/node 调用；未改 `session-lease.ts`/`market_lease`；未跑测试/DB/真机。
- 本契约 `proposed`，待评审；task-14 代码卡必须以本契约为准，且遵守 task-11。

## 变更记录

| 日期 | 原因 | 变更 | 影响面 |
|---|---|---|---|
| 2026-11-23 | QA 独立复核 **N-2**（`issuedAt` 不可变表述缺失）；C2-12 | §2.2 明确 `issuedAt` 续租不覆写、`lastRenewedAt` 推进、`expiresAt`/`renewAfter`/`sequence` 推进；修正示例时间值（TTL 300s → `leaseExpiresAt=08:07`、`renewAfter=08:05:20`） | **无代码变更**；仅契约措辞与示例 |
| 2026-11-23 | QA 独立复核 **N-3**（创建阶段校验范围）；C2-12 同批 | 与 [lease-vs-authz.md](./lease-vs-authz.md) §3.1 对齐：创建仅绑定校验，`ACTIVE`/未过期在 RUNNING 前校验；本文件续租不承担创建门禁 | **无代码变更**；仅契约措辞 |
