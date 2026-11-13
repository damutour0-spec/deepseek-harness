# 证明过期语义（B7：安全失败 vs 时效性过期，复证失败分类，阈值配置化）

- 文档状态：`proposed`（EAAGP-004-v2 B7 契约返工；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12（B4/B7/B8 契约轮）
- 主责：Architect Agent（语义/分类/阈值/补丁）；SEC 会签门禁与告警；**Human 拍板**「时效性过期是否算 M-07 停用」
- 返工来源：`pd-flt/flt-rework-task.md` **B7**（真阻塞）、P0-2（证明过期 B′）、P0-9；`pd-flt/FLT-D1-D5-decision.md` §4（终止语义三分法）；`joint-check-rework-task.md` B6/P0-10
- 冲突原文：`execution-pool-and-dsh-registration.md` §8「证书过期/吊销 → 运行中会话按 TTL fail-closed」 **vs** `docs/adr/0012-immediate-termination.md`（ADR-14）决策 1「撤权/停用后运行中任务在安全点结束」；`review-agenda.md` P0-2 记录 TTL 12h 仅出自示例时间戳
- 效力：只定义语义与补丁；本轮不改 `immediate-termination.md`、`execution-pool-and-dsh-registration.md`、ADR、代码、Migration；**不代替 Human 决策**。

---

## 0. 一句话结论

把「证明过期」拆成**两类互斥事件**：**安全失败**（签名验不过/证书吊销/手动 suspend/revoke/tenant 越权）→ 按 M-07 **立即终止**（安全点）；**时效性过期**（TTL 到期/离线/网络抖动/控制面不可达）→ **只阻断新任务**，运行中**不主动终止**，按 Lease TTL 自然到期 fail-closed。复证失败必须**先分类再动作**（签名类=安全，网络类=时效），并加**群体性失效熔断**防批量误杀。

---

## 1. 问题与根因

| 现象 | 根因 | 后果 |
|---|---|---|
| 契约 §8 与 ADR-14 冲突 | §8 只写"按 TTL fail-closed"（时效语气），ADR-14 写"停用→安全点终止"（安全语气）；「证明过期」被同时归入两者 | 实现者二选一；选严 → 网络抖动批量终止；选松 → 真吊销不终止 |
| TTL 12h 无来源 | 只出现在示例时间戳（`2026-11-11T05:00:10Z → 17:00:10Z`） | 被当成已定参数（`review-agenda.md` P0-2 已质疑） |
| 复证失败不区分原因 | R-21 只返回 401/403，未区分签名失败与网络失败 | 网络抖动被当安全失败 → 误杀 |
| 无熔断/无批量阈值 | 控制面故障 → 全舰队同时过期 → 全量终止 | 生产事故放大器 |

---

## 2. 两类事件的定义与判定（互斥）

### 2.1 安全失败 `SECURITY_FAILURE`（→ M-07 立即终止）

必须**同时**满足：存在**可核验的反证**（不是"联系不上"）。

| 信号 | 判定依据 | 资源状态结果 | 运行中任务 |
|---|---|---|---|
| 挑战签名验不过 | 服务端 Ed25519 验签失败（`SHR_ATTESTATION_INVALID`） | `REVOKED`（或 `SUSPENDED`，由处置策略定） | **立即终止**（安全点） |
| 证书已吊销（CRL/OCSP 命中） | SEC 吊销列表命中 | `REVOKED` | **立即终止** |
| 手动 `revoke` | R-05 revoke 动作（含双人复核、安全事件号） | `REVOKED` | **立即终止** |
| 手动 `suspend`（安全原因） | R-05 suspend 动作 | `SUSPENDED` | **立即终止**（见 §2.3 例外） |
| 节点密钥已过 grace 期退役 | 用 `RETIRED` 密钥签名（`SHR_NODE_KEY_RETIRED`） | `REVOKED` | **立即终止** |
| tenant 越权 / 资源冲突 | `SHR_TENANT_MISMATCH` / `SHR_RESOURCE_CONFLICT` | `REVOKED`（冲突需人工） | **立即终止** |
| 证书链不可验/信任锚明确不匹配 | `SHR_TRUST_ANCHOR_*` 且**已确认**锚不是"同步过期" | `SUSPENDED` + 安全事件 | **立即终止** |

### 2.2 时效性过期 `TIMELINESS_EXPIRY`（→ 只阻断新任务，运行中按 Lease TTL）

| 信号 | 判定依据 | 资源状态结果 | 运行中任务 |
|---|---|---|---|
| attestation TTL 到期（`now > expiresAt`） | 时钟 + 证明记录；**无任何反证** | 状态仍 `REGISTERED`，`attestationState=EXPIRED_TIMELINESS` | **不主动终止**；不发新 Lease/ToolGrant；已发 Lease 走到期 |
| 心跳/复证网络不可达 | 连接超时/DNS/TLS 握手失败（证书未判无效）/`5xx` | 同上 + `health=UNREACHABLE` | 同上；高风险工具按 `offlinePolicy=FORBIDDEN` 立即拒绝（§7） |
| 客户端证书过期（非吊销） | 证书 `notAfter < now`，链本身有效 | `SUSPENDED`（运维可恢复，非安全事件） | **不主动终止**；到 Lease TTL |
| 控制面维护/发布窗口 | 503/维护码 | 同上 | 同上 |
| 时钟超差 | `abs(skew) > 60s` | 同上 + 告警 | 同上（不按安全事件处理） |
| 无法判定 | 网络错误但无 4xx/5xx 语义（如代理断开） | `UNKNOWN` | **不主动终止**（保守防误杀）**但阻断新任务**；到 Lease TTL |

### 2.3 边界澄清（避免语义回潮）

1. **`suspend` 的双用途必须拆开**：`suspend` 在本契约中**是安全/管理动作**（按 M-07 终止）；运维"维护暂停不终止"**不是** `suspend`，而是**资源级「停止接单（维护）」**（`accept_new_tasks=false` + 池排除 + 市场隐藏，不终止运行中）。该动作属 B5/P0-4 的**重要项**，本轮只定义边界，不展开页面。
2. **"时效性过期"≠"仍可用"**：新任务/新会话/新工具授权**一律拒绝**（fail-closed），只是**不主动杀运行中**。
3. **"不主动终止"≠"无限运行"**：Lease TTL（默认 300s）到期未续租 → `OFFLINE_HALTED` → 按安全点终止（这是 **Lease** 触发的 fail-closed，不是 attestation 触发）。
4. **不 bump `revocationEpoch`**：纯时效性过期**不**递增 epoch（epoch 表示"授权被撤销"）；安全失败**必须**递增（`immediate-termination.md` §8）。
5. **可恢复性**：时效性过期在 `attestation` 复证成功后**自动恢复**（状态回到 `VALID`，池候选恢复）；安全失败**不可自动恢复**（需重新注册/人工解除，`REVOKED` 不可逆）。

---

## 3. 复证失败：签名 vs 网络 的判定算法

### 3.1 判定输入（R-21/R-02 响应与本地错误必须提供）

| 字段 | 说明 |
|---|---|
| `result` | `PASS` / `FAIL` / `UNKNOWN` |
| `errorClass` | `VERIFY_SIGNATURE` / `CERT_CHAIN` / `CERT_REVOKED` / `CERT_EXPIRED` / `KEY_RETIRED` / `TENANT` / `CONFLICT` / `TRANSPORT` / `TIMEOUT` / `TLS_HANDSHAKE` / `HTTP_5XX` / `HTTP_4XX` / `CLOCK_SKEW` / `UNKNOWN` |
| `httpStatus` | 实际 HTTP 码（含代理/网关透传） |
| `challengeId` / `challengeExpired` | 挑战是否过期/重放 |
| `clockSkewSeconds` | 服务端观测到的时钟差（签名时间戳） |
| `crlFreshnessSeconds` | 吊销列表新鲜度（>24h → 不可判定） |
| `error.details.retryable` | 服务端给出的是否可重试（timeliness → `true`；security → `false`） |

### 3.2 分类规则（固定顺序，命中即停）

```text
1) 验签失败 / 证书链明确无效 / 吊销命中 / 密钥退役 / tenant 越权 / 资源冲突
     → SECURITY_FAILURE
2) 证书过期（notAfter）、挑战过期、时钟超差、TRANSPORT/TIMEOUT/TLS_HANDSHAKE、HTTP_5XX
     → TIMELINESS_EXPIRY
3) CRL/OCSP 自身过期（>24h）→ 不可判定：
     → 阻断新任务（拒绝），运行中按 TIMELINESS 处理，告警 SHR_TRUST_ANCHOR_STALE
4) 其余 4xx（401/403/409）无已知错误码 → SECURITY_FAILURE（fail-closed）+ 告警
5) 其余（无法解析/未知）→ UNKNOWN：阻断新任务，运行中按 TIMELINESS，告警
```

**硬规则**

1. 分类**只能由服务端**做（客户端不得把自己判成"网络问题"来延长运行）。
2. 分类结果与证据写入审计：`RESOURCE_ATTEST_FAILED` 携带 `errorClass`、`retryable`、`crlFreshnessSeconds`。
3. 一次失败**不延长**有效期（`flt-read-apis` §14 规则 4）；失败不改变 `attestedAt`。
4. 分类结果进入 `termination.reason`：`ATTESTATION_SECURITY_FAILURE` 或 `ATTESTATION_EXPIRED_TIMELINESS`（后者只在 Lease 到期终止时出现）。

---

## 4. 处置动作与时限（可验收）

| 动作 | 安全失败 | 时效性过期 |
|---|---|---|
| 门禁（动作类） | `403 SHR_ATTESTATION_INVALID` / `SHR_CERT_REVOKED` / `SHR_RESOURCE_REVOKED`；`details.retryable=false` | `403 SHR_ATTESTATION_EXPIRED`；`details.retryable=true` |
| 门禁（列表类） | `200 items=[]`（不泄露） | 同左 |
| 池候选 | `CAND_RESOURCE_REVOKED` / `CAND_ATTESTATION_MISSING` | `CAND_ATTESTATION_EXPIRED`（`member=false`，因为证明已失效） |
| 资源状态 | `REVOKED`（不可逆）/ `SUSPENDED`（安全事件） | 仍 `REGISTERED` + `attestationState=EXPIRED_TIMELINESS` |
| `accept_new_tasks` | `false`（永久） | `false`（可恢复） |
| Lease/ToolGrant | **立即失效** + `revocationEpoch+1` | **不失效**；不续签、不发新 ToolGrant |
| 运行中任务 | `TERMINATION_REQUESTED` → 安全点 → `TERMINATED`（partial 为标记）/`TERMINATED_UNCERTAIN` | 不请求；Lease TTL 到期 → `OFFLINE_HALTED` → 安全点终止 |
| 最大生效窗口 | ≤ 推送延迟（建议 ≤5s）；离线 ≤ 离线判定（≤45s） | ≤ Lease TTL（默认 300s）+ 时钟容差（60s） |
| 恢复 | 重新注册（新密钥/新证书）+ 人工解除 | 复证成功即恢复（自动） |
| 告警 | `SECURITY_INCIDENT`（P1）+ 安全事件编号 | `ATTESTATION_EXPIRING/EXPIRED`（P2/P3）+ 复证 SLA |

**状态机（资源侧 `attestationState`）**

```text
VALID ──(≤ renewAhead 或 ≤2h)──> EXPIRING ──(now > expiresAt)──> EXPIRED_TIMELINESS
EXPIRED_TIMELINESS ──(复证 PASS)──> VALID
EXPIRED_TIMELINESS ──(Lease TTL 到期)──> （任务 OFFLINE_HALTED/终止；资源仍可复证）
VALID/EXPIRING ──(任一 SECURITY_FAILURE 信号)──> INVALID_SECURITY ──> SUSPENDED / REVOKED（不可逆）
任一状态 ──(手动 revoke)──> REVOKED（终态）
任一状态 ──(CRL 不可用>24h)──> UNKNOWN（阻断新任务）
```

---

## 5. 群体性失效熔断（防网络抖动批量终止）

**问题**：控制面/网关/CA 故障时，可能"看起来"大量资源同时安全失败；若逐个立即终止 → 全舰队停摆。

**规则**

1. **分桶统计**：按 `errorClass` 在滑动窗口（默认 300s）内统计**安全失败**数量。
2. **触发熔断**：`count ≥ max(massExpiryMinCount, massExpiryRatio × fleetSize)`（默认 `max(3, 20%)`）→ 置 `SUSPECTED_SYSTEMIC`：
   - **继续阻断新任务**（fail-closed 不放松）；
   - **暂停自动终止**（不逐个下发 `TERMINATION_REQUESTED`），已下发的照常执行；
   - 立即告警 SEC 值班 + 记录 `SYSTEMIC_GATE_FAILURE` 安全事件；
   - 由 SEC/值班**人工确认**后选择：`CONFIRM_SECURITY`（恢复逐个终止）或 `CONFIRM_CONTROL_PLANE`（按时效性处理 + 修复）。
3. **时效性过期**同样统计（用于告警与容量预警），但不触发终止，只触发 `MASS_ATTESTATION_EXPIRED` 告警。
4. 熔断状态必须可审计、可回放（记录窗口内每个 `errorClass` 与证据摘要）。

> 该规则的代价是"真大规模吊销时终止被延迟到人工确认"；因此必须有 **SEC 值班 SLA（建议 ≤15min）** 与明确的人工确认入口（`POST /sec/gate-incidents/{id}/confirm`，提案，NOT RUN）。是否接受该代价由 **Human** 拍板（见 §8）。

---

## 6. 精确补丁（两个文件，互不重叠）

> 与 `integration-of-f37-f38.md` §1 的 Hunk 所有权矩阵一致：本节只改 `immediate-termination.md` §2 与 `execution-pool-and-dsh-registration.md` §5/§8；§4.3/§4.4/§6 分别由 F-37/B8 负责，本节不碰。

### P-B7-01 `immediate-termination.md` §2 触发源表：拆分"资源过期"行

**位置**：§2 表格中 `资源 suspended/revoked/attestation 过期` 行。

**原文（锚点）**：

```text
| 资源 suspended/revoked/attestation 过期 | 资源管理/安全事件 | 该资源上的会话/任务 | 是 |
```

**替换为（3 行）**：

```text
| 资源 `suspended`/`revoked`（含证书吊销、密钥退役、签名验不过、tenant 越权） | 资源管理/安全事件 | 该资源上的会话/任务 | **是（安全失败 → 立即终止）** |
| attestation 时效性过期（TTL 到期/离线/网络抖动/控制面不可达） | 定时判定/心跳 | 该资源上的**新**会话/任务 | **否**（只阻断新任务；运行中按 Lease TTL 到期 fail-closed） |
| 资源级「停止接单（维护）」 | 运维 | 该资源 | 否（不终止；仅 `accept_new_tasks=false` + 池排除 + 市场隐藏） |
```

> 依据：B7 §2；`FLT-D1-D5-decision.md` §4「证明到期 ≠ 撤权，走 Lease TTL fail-closed」。**注意**：ADR-14 正文不改；如 Human 认定"时效性过期属于 ADR-14 的『停用』"，则改用 §8 的方案 A 措辞（见 §8）。

---

### P-B7-02 `immediate-termination.md` §2 表后追加语义段

**位置**：§2 表格之后、`## 3. 终止状态机` 之前。

**原文（锚点，表后为空行后直接是 `## 3.`）**：无现有文字。**插入**：

```text
**证明过期的分类（B7）**

- **安全失败**（签名验不过/证书吊销/手动 suspend/revoke/密钥退役/tenant 越权）→ 按 M-07 **立即终止**：`revocationEpoch+1`、Lease/ToolGrant 立即失效、运行中任务 `TERMINATION_REQUESTED` → 安全点 → `TERMINATED`（partial 为标记）/`TERMINATED_UNCERTAIN`。
- **时效性过期**（TTL 到期/离线/网络抖动/控制面不可达）→ **只阻断新任务**：不 bump epoch、不失效已有 Lease、不发新 Lease/ToolGrant；运行中任务保持，直到 Lease TTL 到期 → `OFFLINE_HALTED` → 安全点终止（`reason=ATTESTATION_EXPIRED_TIMELINESS`）。
- 复证失败必须先分类（签名类=安全 / 网络类=时效）；分类规则、熔断与阈值见 `architect/contract-rework/b4-b7-b8/attestation-expiry-semantics.md`。
- **本段不改变**「撤权/停用 → 立即终止」的 M-07 语义；只明确"证明过期"默认**不属于**撤权/停用（该定性待 Human 拍板，见该文件 §8）。
```

---

### P-B7-03 `execution-pool-and-dsh-registration.md` §5 表：容量与证明行

**位置**：§5 表格中 `capacity.activeRuns/queueDepth/maxConcurrentRuns` 行与 `attestationExpiresAt` 行。

**原文（锚点）**：

```text
| `capacity.activeRuns/queueDepth/maxConcurrentRuns` | 心跳上报 | 负载评分/容量 | 不使用陈旧值；以中心侧计数收敛 |
| `assignment.state/accept_new_tasks/observed_accept_new_tasks` | FLT | 是否可接单 | 未 ready → 不可调度（ADR-0005） |
| `attestationExpiresAt` | 注册/复证 | 门禁 | 过期 → 403，运行中按策略终止 |
```

**替换为**：

```text
| `capacity.maxConcurrentRuns/sessionReserved` | 注册/复证声明 | 资源槽位（`slots`/`sessionReserved`） | 缺失 → `UNKNOWN`，不参与派发（见 `b4-b7-b8/capacity-metric-definition.md` §2） |
| `capacity.globalActiveRuns`（中心计数） | RUN/Session 运行事实（**权威**）；节点上报仅交叉校验 | 负载评分/容量扣减 | 不使用节点陈旧值；中心计数漂移 → 告警（`CAPACITY_COUNTER_DRIFT`） |
| `assignment.state/accept_new_tasks/observed_accept_new_tasks` | FLT | 是否可接单 | 未 ready → 不可调度（ADR-0005） |
| `attestationExpiresAt` / `attestationState` | 注册/复证 | 门禁/候选 | **安全失败 → 立即终止；时效性过期 → 只阻断新任务，运行中按 Lease TTL fail-closed**（见 `b4-b7-b8/attestation-expiry-semantics.md` §2/§4） |
```

---

### P-B7-04 `execution-pool-and-dsh-registration.md` §8 失败与恢复表：证明过期拆两类

**位置**：§8 整表。

**原文（整表）**：

```text
| 场景 | 表现 | 恢复 |
|---|---|---|
| 证书过期/吊销 | 403，不接新任务；运行中会话按 TTL fail-closed | 重新注册/续证 |
| 挑战重放 | 401 `SHR_CHALLENGE_EXPIRED` | 重新取 challenge |
| 心跳长时间中断 | `UNREACHABLE`，候选排除；Assignment 不再接单 | 心跳恢复 + 复证 |
| 资源 drift | 调度排除 + 告警；不新建任务 | 节点重新收敛 |
| 池无候选 | 排队 + `EVT_NO_CAPACITY` 告警 | 扩容/改标签（运维） |
| tenant 绑定冲突 | 409，人工介入 | 安全审计 |
| 资源密钥泄露 | 吊销 keyId/证书 → 全部门禁拒绝；现有 Lease 在 TTL 内失效 | 重新注册、密钥轮换 |
```

**替换为**：

```text
| 场景 | 表现 | 恢复 |
|---|---|---|
| **安全失败**：签名验不过 / 证书吊销（CRL 命中）/ 手动 revoke/suspend / 密钥退役 / tenant 越权 | 403 `SHR_ATTESTATION_INVALID`/`SHR_CERT_REVOKED`/`SHR_RESOURCE_REVOKED`（`retryable=false`）；池排除；**运行中立即终止**（安全点，`revocationEpoch+1`） | `REVOKED` 不可逆：重新注册 + 新密钥/证书 + 人工解除；`SUSPENDED` 需安全事件结案 |
| **时效性过期**：attestation TTL 到期 / 离线 / 网络抖动 / 控制面不可达 | 403 `SHR_ATTESTATION_EXPIRED`（`retryable=true`）；列表 200 空；候选 `CAND_ATTESTATION_EXPIRED`；**不终止运行中**；不发新 Lease/ToolGrant；到 Lease TTL → `OFFLINE_HALTED` | 复证成功即自动恢复；控制面恢复后先复证再继续 |
| 客户端证书过期（非吊销） | `SUSPENDED` + 告警（运维）；不按安全事件 | 续证 + 复证 |
| 信任锚/CRL 同步过期（>24h） | 503 `SHR_TRUST_ANCHOR_STALE`（不可判定 → 阻断新任务） | 修复同步；见 `trust-root-contract.md` |
| 群体性安全失败（≥阈值） | `SUSPECTED_SYSTEMIC`：继续阻断新任务、**暂停自动终止**、告警 | SEC 人工确认 `CONFIRM_SECURITY`/`CONFIRM_CONTROL_PLANE` |
| 挑战重放 | 401/409 `SHR_CHALLENGE_EXPIRED`/`SHR_CHALLENGE_USED` | 重新取 challenge |
| 心跳长时间中断 | `UNREACHABLE`，候选排除；Assignment 不再接单 | 心跳恢复 + 复证 |
| 资源 drift | 调度排除 + 告警；不新建任务 | 节点重新收敛 |
| 池无候选 | 排队 + `EVT_NO_CAPACITY` 告警 | 扩容/改标签（运维） |
| tenant 绑定冲突 | 409，人工介入 | 安全审计 |
| 资源密钥泄露 | 吊销 keyId/证书 → 全部门禁拒绝；Lease/ToolGrant 级联失效 + epoch+1 | 重新注册、密钥轮换（双人复核） |
```

> 依据：B7 §2/§4/§5；R-05/S-04/§4.4 的措辞由 F-37/B8 负责，本节不重复。

---

## 7. 阈值配置化（全部可配，禁止硬编码）

| 配置键 | 建议默认 | 范围 | 作用 | Owner | 变更审计 |
|---|---|---|---|---|---|
| `attestation.ttlSeconds` | `43200`（12h，**示例值，非实测**） | 1h–7d | 证明有效期 | **Human + SEC `[需拍板]`** | `ATTESTATION_POLICY_UPDATED` |
| `attestation.renewAheadSeconds` | `7200`（2h） | 30m–6h | 进入 `EXPIRING` 阈值 | SEC | 同上 |
| `attestation.warnAheadSeconds` | `1800`（30m） | 5m–2h | 二次告警 | SEC | 同上 |
| `heartbeat.intervalSeconds` | `15` | 5–60 | 心跳 | Architect + SEC（OQ-FLT-05） | 同上 |
| `health.unreachableFactor` | `3`（45s） | 2–10 | `UNREACHABLE` | 同上 | 同上 |
| `lease.ttlSeconds` | `300` | 60–900 | 时效性过期的运行窗口 | SEC | 同上 |
| `attestation.expiryGraceSeconds` | `0` | 0–3600 | 宽限期（方案 B 选 0；若 Human 选 B′ 可 >0） | **Human `[需拍板]`** | 同上 |
| `clockSkew.toleranceSeconds` | `60` | 30–300 | 时钟容差 | SEC | 同上 |
| `trustAnchor.maxStalenessSeconds` | `86400`（24h） | 1h–7d | CRL/信任锚新鲜度 | SEC | 同上 |
| `massExpiry.windowSeconds` | `300` | 60–1800 | 熔断窗口 | SEC + Architect | 同上 |
| `massExpiry.ratio` | `0.2` | 0.05–0.5 | 熔断比例 | 同上 | 同上 |
| `massExpiry.minCount` | `3` | 1–50 | 熔断最小数 | 同上 | 同上 |
| `revalidate.retryBackoff` | `[30,60,120,300]` s | — | 复证退避 | FLT | `REVALIDATION_POLICY_UPDATED` |
| `termination.graceMs` | `10000` | 1–60s | 终止宽限 | Human（OQ-43） | 同上 |

- **生效方式**：配置表/配置中心，按租户可覆盖（仅能**更严**：TTL 更短、阈值更低）；变更**不回溯**已派发任务。
- **审计与决策可复现**：把 `attestationPolicyRevision` 与 `capacityPolicyRevision` 写入 `dispatchDecision` 与终止证据（P38-02 已含 `capacityPolicyRevision`；B8 的终止证据需同步）。
- **告警分级**：`EXPIRING`（P3 日汇总）→ `EXPIRED_TIMELINESS`（P2，含复证 SLA 计时）→ `SECURITY_FAILURE`（P1，安全事件）→ `SUSPECTED_SYSTEMIC`（P0，值班电话）。

---

## 8. 【Human 拍板】时效性过期是否算 M-07「停用」

> **本节的结论为空**。以下为方案与影响，供 Human 决策；**不构成已确认结论**，也不代表 Manager 已批准。

### 8.1 现状记录（仅事实，不作定性）

- `pd-flt/FLT-D1-D5-decision.md` §4 记录（2026-11-12 Human 讨论）："**证明到期 ≠ 撤权，走 Lease TTL fail-closed**（不派新任务，运行中跑到 Lease 到期/下一个安全点）"；`flt-rework-task.md` P0-2 推荐 **B′**。
- 但 **M-07 的书面语义**（`docs/adr/0012` 决策 1：「撤权/停用后…运行中任务在安全点结束」）未明确"证明过期"是否属于"停用"。
- 因此**行为方向有记录、法律/语义定性未签批**；本文件按行为方案 B 组织补丁，并把定性问题单独提出。

### 8.2 三个选项

| 选项 | 内容 | 安全 | 可用性/误杀 | 契约与实现代价 |
|---|---|---|---|---|
| **A：算停用** | 时效性过期 = 停用 → **运行中立即终止**（安全点） | 最强（过期即刻停） | 网络抖动/控制面故障 → 批量终止（需熔断兜底，但熔断本身延迟终止） | ADR-14 字面直接成立；契约 §8/§2 写"是"；RUN 终止链路与 PD 文案/AC 需改；`expiryGraceSeconds` 无意义 |
| **B：不算停用（推荐，与现有记录一致）** | 只阻断新任务；运行中按 Lease TTL fail-closed | 足够（新任务 fail-closed；运行窗口 ≤300s+容差） | 好（抖动不杀） | 需在契约写清"证明过期 ≠ 撤权/停用"；ADR-14 正文不改，用 Decision Log/解释注记录；终止原因区分 `ATTESTATION_EXPIRED_TIMELINESS` |
| **C：分级** | 高风险工具/岗位/池 → A；其余 → B | 强 | 中 | 需新增"风险级"配置与判定、PD 标记、候选过滤；复杂度最高 |

### 8.3 影响分析（选 A vs B）

| 维度 | 选 A | 选 B |
|---|---|---|
| 契约补丁 | P-B7-01 第 2 行改"是"；§8 表时效行改"立即终止"；§4.4 无需变 | 保持本文件 P-B7-01/04 文本 |
| ADR-14 | 无需解释注（字面一致） | 需 Human 批准的解释注/Decision Log 条目（不得改 accepted 正文） |
| RUN/RUN 域 | 需 `TerminationReason.ATTESTATION_EXPIRED` + 终止链路提前 | 复用 Lease 到期链路 + 原因码 |
| PD 页面 | P06/P08/P09/P03 文案改"到期即终止"；截图重渲；AC-2 证据改"到期→终止" | 文案"到期阻断新任务、运行中到租约到期"；截图小改 |
| 验收（AC-2） | 需"到期 → 运行中终止"用例 | 需"到期 → 新任务 403 / 运行中继续 / Lease 到期终止"三段用例 |
| 误杀风险 | 高（需熔断 + 值班 SLA） | 低 |
| 安全审计 | 更简单（早停） | 需证明"运行窗口可解释"（Lease 证据） |

### 8.4 决策卡（待 Human 填写）

- **问题**：M-07「停用」是否包含"证明时效性过期（非安全失败）"？
- **选项**：☐ A 算（立即终止）　☐ B 不算（推荐，Lease TTL）　☐ C 分级
- **决策人**：Human（SEC 会签；Manager 记录）
- **结论**：☐ 接受　☐ 修改　☐ 拒绝 ｜ 修改点：________ ｜ 责任人：________ ｜ 截止：________
- **冻结条件**：定性写入契约 + Decision Log；ADR-14 如冲突则补解释注；AC-2 用例与 PD 文案同步。

---

## 9. 与其它交付的边界

| 主题 | 本文 | 其它 |
|---|---|---|
| 终止状态机/安全点/partial/补偿 | 只引用 | `immediate-termination.md` §3–§6 |
| 门禁 `SHR_*` 码语义 | 只引用并区分 `retryable` | `execution-pool-and-dsh-registration.md` §6（码表由 P37-04 维护） |
| 信任根/CA/证书吊销判定 | 只引用 | `trust-root-contract.md` §3–§6 |
| 容量口径（过期资源不贡献 `freeGlobal⁺`） | 只引用 | `capacity-metric-definition.md` §2 |
| 候选原因码 | 只引用 | `d5-pool-candidate-contract.md` §4 |

---

## 10. 验收（E2 API 级）

1. **安全失败**：伪造签名 → `403 retryable=false` + 资源 `REVOKED` + 运行中 `TERMINATION_REQUESTED` + `revocationEpoch+1` + Lease/ToolGrant 失效。
2. **时效性过期（TTL）**：时钟推进到 `expiresAt+1` → 新任务 `403 SHR_ATTESTATION_EXPIRED retryable=true`；列表中该资源**仍可见**（管理面）；候选 `CAND_ATTESTATION_EXPIRED`；运行中任务**仍 RUNNING**；推进到 Lease TTL → `OFFLINE_HALTED` → `TERMINATED`，`reason=ATTESTATION_EXPIRED_TIMELINESS`。
3. **网络抖动**：断开控制面 60s → 新任务拒绝、无终止；恢复后复证 PASS → 状态回 `VALID`、候选恢复、无终止记录。
4. **证书吊销**：CRL 命中 → 立即终止；`SHR_CERT_REVOKED`。
5. **CRL 过期**：`crlFreshness>24h` → `503 SHR_TRUST_ANCHOR_STALE` + 阻断新任务 + 不终止。
6. **熔断**：批量注入 20% 安全失败 → `SUSPECTED_SYSTEMIC`、不逐个终止、告警；人工 `CONFIRM_SECURITY` 后恢复终止。
7. **阈值生效**：改 TTL 为 1h（配置）→ 行为随之变化；审计可查。
8. **不提权**：客户端不能把"验签失败"上报成"网络错误"来延长运行（服务端分类）。

> 全部 **NOT RUN**；需测试 CA/测试节点/可注入时钟（测试 CA 与测试节点必须标明，不得声称生产验收）。

---

## 11. 残余决策（需 Human/SEC）

| # | 事项 | 建议 | 决策人 |
|---|---|---|---|
| D-1 | 时效性过期是否 M-07「停用」（§8） | B（不算） | **Human** |
| D-2 | `attestation.ttlSeconds` 默认值（12h 仅为示例） | 先 12h + 可配 + 实测后调 | Human + SEC |
| D-3 | 宽限期 `expiryGraceSeconds` 是否允许 >0 | 0（若要宽限走方案 C/B′） | Human |
| H-1 | 熔断"暂停自动终止"是否接受（延迟真吊销处置） | 接受 + SEC 值班 SLA ≤15min | Human + SEC |
| H-2 | `suspend` 是否允许"维护不终止"语义 | **不允许**；维护用"停止接单"动作 | Human + SEC |
| S-1 | 告警 SLA 与接收方 | P0 电话/P1 工单/P2 日报 | SEC |

---

## 12. NOT RUN / 未执行

- 未修改 `immediate-termination.md`、`execution-pool-and-dsh-registration.md`、ADR、PD、代码、Migration。
- 未实现分类/熔断/复证/终止逻辑；未构造测试 CA/节点；未跑 E1/E2/E3；未做时钟/故障注入。
- TTL、心跳、熔断阈值均为**建议值**；§8 的 Human 决策**未作出**，本文件不代替。
- 未 commit / push；未伪造 Human 确认。
