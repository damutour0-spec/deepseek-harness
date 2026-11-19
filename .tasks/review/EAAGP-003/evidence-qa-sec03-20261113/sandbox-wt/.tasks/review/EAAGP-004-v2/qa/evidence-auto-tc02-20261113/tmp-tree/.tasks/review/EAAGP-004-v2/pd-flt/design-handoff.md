# Design Handoff — 页面 · 数据 · API 映射（FLT 模块）

- 文档状态：`proposed`（供阶段四产品—技术联合校验）
- 上游：[执行池与 DSH 资源注册/门禁契约](../architect/execution-pool-and-dsh-registration.md)（R-01～R-08、EP-INV-01～07、错误码）；[平台 Design Handoff §9.4](../design-handoff.md)
- 重要声明：
  - 本文 API/字段为**产品侧建议契约**，不是已批准接口；最终以 Architect 正式 API Specification 与 SEC Action Registry 为准。
  - 复用接口以当前代码为准（`governance/src/fleet-v1.ts`、`governance/db/migration-v31-node.sql`、`migration-v31-mtls.sql`）；本包**不修改**生产代码。
  - 标注 `PROPOSED_GAP` 的读取端点未在 Architect 契约 §6 中定义，需 Architect 补全；标注 `EXTEND` 的为在既有接口上扩展。

## 1. 页面 → 读模型 → API 总表

| 页面 | 主要读模型 | API（建议） | 复用/新增 | 权限 Action | 刷新/异步 |
|---|---|---|---|---|---|
| FLT-P01 执行池列表 | `ExecutionPoolPage`、`PoolHealthSummary` | `GET /api/v1/market/pools?status=&tenant=&cursor=&limit=`（R-06）+ `GET /pools/{poolId}/capacity`（S-04） | 新增（R-06 + S-04） | `mkt.pool.read` | 手动刷新；筛选重新请求 |
| FLT-P02 执行池详情 | `ExecutionPoolDetail`、`PoolCapacity` | `GET /api/v1/market/pools/{poolId}` + `GET /pools/{poolId}/capacity` | 新增 | `mkt.pool.read` | 手动刷新；操作后刷新 |
| FLT-P03 候选匹配 | `PoolCandidate[]`、`CompatibilityCheck[]` | `GET /api/v1/market/pools/{poolId}/candidates?filter=all|member|eligible|excluded`（R-14） | 契约已定义（R-14） | `mkt.pool.read` | 实时派生，不缓存；`member`/`eligible` 分层 |
| FLT-P04 池向导 | `PoolDraft`、`PoolPrecheck` | `POST /api/v1/market/pools`、`PUT /pools/{poolId}`（`If-Match: revision`）、`POST /pools/{id}/{pause\|resume\|drain\|close}` | 新增 | `mkt.pool.manage` | 提交单飞 + 幂等键 |
| FLT-P05 资源列表 | `DshResourcePage`、`FleetHealthSummary` | `GET /api/v1/market/dsh/resources?scope=management&status=&tenant=&cursor=`（R-09） | 契约已定义（R-09） | `mkt.resource.read` | 手动刷新 |
| FLT-P06 资源详情 | `DshResourceDetail`、`AttestationView`、`MatchedPool[]`、`ResourceToolEvent[]`、`CancellationRequest[]` | `GET /api/v1/market/dsh/resources/{resourceId}`（R-10）+ `GET .../{id}/attestation`（R-04）+ `GET .../{id}/matched-pools`（R-11）+ `GET .../{id}/tool-events`（**GAP**）+ `GET /task-runs/{id}/cancel-requests`（**GAP**） | 契约已定义 + 2 个 GAP | `mkt.resource.read` | 详情/证明/事件分别读取；事件 asOf/STALE |
| 节点容量展示位（既有 Node 页） | `NodeCapacity` | `GET /api/v1/nodes`（EXTEND：`runningTasks/maxConcurrentTasks/memoryBudgetMB/perTaskReserveMB`） | **EXTEND** | 既有页权限 | 只读；缺失显示 PENDING_MEASURE/UNKNOWN |
| FLT-P07 注册向导 | `EnrollmentToken`、`RegistrationChallenge`、`RegistrationResult` | `POST /api/v1/enrollment-tokens`（复用）+ `POST /api/v1/nodes`（复用）+ `POST /api/v1/market/dsh/resources/register`（R-01）+ `POST /resources/{id}/attest`（R-02） | 复用 + 新增 | `dsh.resource.register` | 挑战 nonce 一次性；注册单飞 |
| FLT-P08 生命周期 | `AttestationHistory[]`、`ResourceLifecycle`、`RevocationRequest` | `POST /resources/{id}/attest`（R-02）、`POST /resources/{id}/suspend`（R-05）、`POST /resources/{id}/revoke`（R-05，**202 REQUESTED**）、`POST /resources/{id}/rotate-key`（R-12） | R-02/R-05/R-12 | `dsh.resource.attest` / `mkt.resource.manage`（轮换）/ `mkt.resource.suspend` / `mkt.resource.revoke.request`（审批 `sec.resource.revoke.approve`） | 操作单飞 + 回执查询；吊销由 SEC 审批 |
| FLT-P09 舰队健康 | `FleetHealthSummary`、`PoolCapacity[]`、`Alert[]` | `GET /api/v1/market/fleet/health?include=resources`（R-18）+ S-04 | 契约已定义（R-18） | `mkt.resource.read` | 手动刷新；`fleet` 去重摘要 |
| FLT-P10 门禁与拒绝审计 | `ResourceAccessEventPage`、`GateRuleSet` | `GET /api/v1/market/dsh/resource-access-events?...`（R-19） | 契约已定义（R-19） | `mkt.resource.read`（+ 审计读） | 手动刷新 |

> 列表统一返回 `{items, nextCursor}`（与控制台 `api.ts` 约定一致）；错误统一 `{error:{code,message,requestId}}`。R-01～R-08 编号沿用 Architect 契约 §6。

## 2. 读模型字段（页面渲染所需）

> 字段名用于前后端对齐，不表示数据库列名；表/索引由 Architect 设计（参考 §4.1/§3.1 对象定义）。

### 2.1 ExecutionPool

| 字段 | 类型 | 页面 | 说明 |
|---|---|---|---|
| `poolId` / `displayName` / `desc` | string | P01/P02/P03/P04 | 池标识与展示 |
| `tenantId` | string | 全部 | 池租户；资源 tenant 必须一致 |
| `fleetTags[]` | string[] | P01/P02/P03 | AND 语义；须在租户允许集合内 |
| `compatibility.runtimeType` / `versionRange` | string | P02/P03/P04 | `dsh` + 语义化版本范围 |
| `compatibility.requiredCapabilities[]` / `requiredToolNamespaces[]` / `requiredSkillIds[]` | string[] | P02/P03/P04 | 候选过滤条件 |
| `tenantScope` | object | P02 | `SINGLE_TENANT` 等 |
| `capacity.maxConcurrentRuns` / `reservedForSession` / `maxQueueDepth` / `headroomRatio` | number | P01/P02/P04/P09 | L2 配置：池逻辑上限/预留/队列/headroom；**dispatchableNow 由 L1+L2 派生，不是配置字段** |
| `capacity.dispatchableNow` / `capacity.memberSlotsTheoretical` | number | P01/P02/P09 | B4：`dispatchableNow = floor(max(0, min(逻辑上限-本池运行, Σ可调度 freeGlobal×(1-headroom))))`；理论槽位=Σ成员 slots（共享，不可相加） |
| `members.total` / `members.eligible` | number | P01/P02/P03 | member vs eligible 分层；**不是槽位数** |
| `fleet.slots` / `fleet.running` / `fleet.free` / `fleet.sessionReserved` | number | P09 | L3 按 `resourceId` 去重；不提供 `fleetQueueDepth`/全池相加 |
| `dispatchPolicy.strategy` / `priorityClasses[]` / `defaultPriority` / `queueTtlMs` / `fairness{perTenant,agingSeconds}` | mixed | P01/P02/P04/P09 | 调度策略 |
| `status` | `ACTIVE/PAUSED/DRAINING/CLOSED` | P01/P02/P04/P09 | 生命周期 |
| `revision` | number | P01/P02/P04 | 乐观并发（`If-Match`） |
| `load.activeRuns` / `queueDepth` / `asOf` | number/ISO | P01/P02/P09 | 心跳/中心计数；`asOf` 用于新鲜度；**容量按资源全局并发扣减，池内“成员可供”不可跨池相加（D5）** |
| `members[]` | `{resourceId,displayName,member,eligible,capacity,exclusionCodes[]}` | P02/P03 | 成员摘要（派生）；不含“可派发数”——那是池级 `dispatchableNow` |
| `createdBy` / `createdAt` | string/ISO | P02 | 审计 |

### 2.2 PoolCandidate / CompatibilityCheck（P03）

| 字段 | 类型 | 说明 |
|---|---|---|
| `resourceId` / `displayName` / `tenantId` | string | 资源 |
| `tags[]` | string[] | 资源标签 |
| `registrationStatus` | enum | REGISTERED/PENDING/SUSPENDED/REVOKED |
| `attestation` | `{digest,attestedAt,expiresAt}` / null | 证明摘要 |
| `runtime` | `{type,version,capabilities[]}` | 运行时 |
| `health` | `ONLINE/UNREACHABLE/DRIFT/ATTEST_EXPIRING/ATTEST_EXPIRED/...` | 健康 |
| `checks[]` | `{code,ok,detail}` | 判定链（tenant/registration/attestation/tags/runtime/health） |
| `member` | boolean | 全部 checks 通过 |
| `exclusionCodes[]` | string[] | 候选排除原因码（**`CAND_*`**）；**不得复用门禁 `SHR_*`**；`memberExclusionCodes`/`eligibleExclusionCodes` 分列 |
| `member` / `eligible` | boolean | D5 分层：member=C1–C6；eligible=member ∧ C7–C9；`eligible=true ⇒ member=true` |
| `checks[]` | `{code,layer,ok,evaluated,detail}` | C1–C9 逐项；C1–C6 失败时 C7–C9 `evaluated=false`（短路） |
| `asOf` | ISO | 派生时间；>2×心跳（90s）标 `STALE` |

### 2.3 DshResource / Attestation

| 字段 | 类型 | 页面 | 说明 |
|---|---|---|---|
| `resourceId` | string | 全部 | `dshres.<tenant>.<nodeId>.<instanceId>` |
| `tenantId` / `nodeId` / `runtimeInstanceId` | string | P05/P06/P08 | 身份三元组 |
| `displayName` / `fleetTags[]` | string/string[] | P05/P06 | 展示与池匹配 |
| `runtime.type` / `version` / `capabilities[]` | mixed | P05/P06 | 兼容过滤 |
| `registration.status` | enum | 全部 | 门禁事实 |
| `registration.enrolledAt` / `certificateFingerprint` / `nodeKeyId` / `tenantBinding` | mixed | P06/P08 | 身份与租户绑定 |
| `registration.attestationDigest` / `attestedAt` / `attestationExpiresAt` | mixed | P05/P06/P08 | 证明证据 |
| `registration.complianceClaims[]` | `{claim,value,source,evidenceDigest}` | P06 | 默认 informational（OQ-29） |
| `lastSeen` / `lastSeenAgeSec` | ISO/number | P05/P06/P09 | 心跳；>45s 判 UNREACHABLE |
| `capacity.maxConcurrentRuns` / `activeRuns` / `queueDepth` / `sessionReserved` | number | P05/P06 | L1：`slots` / `activeRunsGlobal`（中心计数，含 Event+Session） / `queueDepth` / `sessionReserved`（remaining，未用预留） |
| `capacity.freeGlobal` | number | P06 | `max(0, slots - activeRunsGlobal - sessionReserved)`；缺失标 UNKNOWN，不填 0 |
| `assignments[]` | `{assignmentId,state,acceptNewTasks}` | P06 | 接单事实（ADR-0005） |
| `drift` / `suspendedReason` / `revokedReason` | mixed | P05/P06/P08 | 状态解释 |
| `nodeCapacity` | `{budgetMB,perTaskMB,maxConcurrent,usedMB,asOf,valueStatus}` | P06/P09 | TC 容量约束：300MB/任务、节点上限 16≈4.8GB；`slots = min(配置,节点上限,floor(可用内存/300))` |
| `toolState` | `{state,lastEvent{eventId,toolCallId,tool,phase,resultCode,at},asOf}` | P06 | TC-FLT-01 三态：NOT_INVOKED / INVOKED_RESULT_UNKNOWN / COMPLETED/FAILED |

### 2.3b MatchedPool（资源→池反查，D5 动态派生）

| 字段 | 类型 | 页面 | 说明 |
|---|---|---|---|
| `poolId` / `displayName` / `status` | string/enum | P06 匹配条 | 当前满足该池全部选择器的池 |
| `tags[]` / `tenantId` | string[]/string | P06 | 池选择器摘要（用于解释匹配依据） |
| `matchedAt` / `asOf` | ISO | P06 | 派生计算时间；不做物化 |
| `member` / `eligible` / `checks[]` / `noMatchReason?` | mixed | P06 | 与候选同派生函数；`matched` 与 `member` 同义；`noMatchReason` 仅在 member=false 时给首要原因 |
| `matched` | boolean | P06 | 兼容字段，语义 = member；**不构成调度承诺** |

> 反查是**动态派生**结果，仅用于解释“为什么被/没被某个池使用”，不构成调度承诺；响应不得要求服务端持久化 `pool_member`。

### 2.3c ResourceToolEvent（TC-FLT-01）

| 字段 | 说明 |
|---|---|
| `eventId` / `toolCallId` | 事件幂等；一次调用的 STARTED/FINISHED 关联 |
| `taskId/taskRunId/sessionId` | 归属；Event 无 session 时为空 |
| `toolId/runtimeToolName/executionMode` | 工具身份与模式 |
| `phase` | `STARTED / FINISHED`；无 STARTED ⇒ NOT_INVOKED |
| `resultCode` | FINISHED 时 `SUCCESS/FAILED/TIMEOUT/TERMINATED/DENIED` |
| `sequence/prevEventHash` | 链式哈希与缺口检测 |
| `reportedVia` | `REALTIME/REPLAY` |
| `receivedAt` | 服务端接收时间 |

> 无 STARTED ⇒ 未调用；有 STARTED 无 FINISHED（强杀/失联）⇒ `INVOKED_RESULT_UNKNOWN`，不得显示成功/自动重试。

### 2.3d CancellationRequest（TC-FLT-02）

| 字段 | 说明 |
|---|---|
| `requestId` / `requestedAt` | 取消请求 |
| `requestedBy` | `{type: USER|SERVICE, id}`；服务身份由 mTLS 注入，不由请求体自报 |
| `via` | `SSO / mTLS(service.sec|service.flt)` |
| `reason` | 仅 `MANUAL / SAFETY_POLICY`；服务身份不可 `MANUAL`；系统原因走终止链 |
| `reasonRef` / `idempotencyKey` / `outcome` | 安全策略引用；幂等；ACCEPTED/DENIED |

### 2.4 ResourceAccessEvent（P10）

| 字段 | 说明 |
|---|---|
| `eventId` / `occurredAt` | 事件标识与时间 |
| `resourceId` / `statusAtTime` | 资源与当时状态（REGISTERED/PENDING/SUSPENDED/REVOKED/UNKNOWN） |
| `action` | 请求路径（`GET /market/dsh/listings`、`POST /market/sessions` 等） |
| `decision` | `ALLOW` / `ALLOW_EMPTY` / `DENY` |
| `reasonCode` | `SHR_RESOURCE_NOT_REGISTERED` 等 |
| `requestId` / `auditRef` | 关联 requestId 与审计记录 |

### 2.5 FleetHealthSummary（P09）

| 字段 | 说明 |
|---|---|
| `registeredCount` / `gateAvailableCount` | 注册与门禁可用数量 |
| `expiringCount` / `expiredCount` | 证明临期（≤2h）/ 过期 |
| `unreachableCount` / `driftCount` | 心跳断 / 配置漂移 |
| `pendingCount` | 待完成注册 |
| `pools[]` | 每池容量、成员、可供、运行、排队、告警 |
| `alerts[]` | `{severity,resourceId/poolId,reason,at,actionHint}` |
| `asOf` | 统计时间；STALE 时页面须标注 |

## 3. 动作 → API → 幂等/审计/权限

| 动作 | API（建议） | 请求要点 | 幂等 | 成功语义 | 权限 | 审计事件 |
|---|---|---|---|---|---|---|
| 创建执行池 | `POST /api/v1/market/pools` | 池定义 + `Idempotency-Key`；服务端校验标签/ID/租户 | 幂等键 | 201 `ACTIVE, revision=1` | `mkt.pool.manage` | `POOL_CREATED` |
| 编辑执行池 | `PUT /pools/{id}` | 完整定义 + `If-Match: revision` | revision CAS | 200 新 revision | `mkt.pool.manage` | `POOL_UPDATED` |
| 暂停/恢复/排空/关闭 | `POST /pools/{id}/{pause\|resume\|drain\|close}` | `reason?` | 幂等（状态机） | 202/200 新状态 | `mkt.pool.manage` | `POOL_PAUSED/RESUMED/DRAINING/CLOSED` |
| 资源注册 | `POST /market/dsh/resources/register`（R-01） | mTLS + `nodePublicKey` + `challenge` 签名 + tenant/fleetTags/runtime | 幂等键 + token 一次性 | 200 `REGISTERED` + digest/TTL | `dsh.resource.register` | `RESOURCE_REGISTERED` |
| 复证 | `POST /market/dsh/resources/{id}/attest`（R-02） | mTLS + 挑战签名 | 幂等键 + nonce 防重放 | 200 新 digest/TTL | `dsh.resource.attest` | `RESOURCE_ATTESTED` |
| 心跳/容量 | `POST /market/dsh/resources/{id}/heartbeat`（R-03） | digest + capacity + assignments + `sessionLeases[]{leaseId,sequence}`（A5 只读交叉校验） | 幂等（按 observedAt） | 200 | mTLS（REGISTERED） | 采样审计；不一致 → `LEASE_SEQUENCE_MISMATCH` 告警，不改 Lease |
| 暂停资源 | `POST /market/dsh/resources/{id}/suspend`（R-05） | `reason` + `reasonClass(MAINTENANCE\|SECURITY)`；安全类必填 `securityIncidentId` | 幂等（状态机） | 200 SUSPENDED | `mkt.resource.suspend` | `RESOURCE_SUSPENDED`；MAINTENANCE 不终止运行中，SECURITY 立即终止 |
| 发起吊销请求 | `POST /market/dsh/resources/{id}/revoke`（R-05） | `reason` + `reasonClass` + **`securityIncidentId` 必填** + `breakGlass` + `expectedRevision` | 幂等键 + payloadHash 绑定 | **202 REQUESTED**（不立即改状态） | `mkt.resource.revoke.request` | `RESOURCE_REVOKE_REQUESTED`；`FLT_DUAL_CONTROL_REQUIRED`/`FLT_SOD_VIOLATION`/`FLT_SECURITY_INCIDENT_REQUIRED` |
| 吊销审批（SEC） | `POST /sec/resource-revocations/{id}/decide` | 审批人 ≠ 申请人（SoD）；绑定 payloadHash | 决策单飞 | 202 → REVOKED + 级联 | `sec.resource.revoke.approve`（break-glass 另权） | `RESOURCE_REVOKE_APPROVED/EXECUTED`；24h 补复核 `BREAK_GLASS_REVIEW_PENDING` |
| 轮换节点密钥 | `POST /resources/{id}/rotate-key` | `newNodePublicKey` + 挑战签名 + 过渡期 | 幂等键 | 200 新 `nodeKeyId` | `mkt.resource.manage` | `RESOURCE_KEY_ROTATED` |
| 查询证明 | `GET /market/dsh/resources/{id}/attestation`（R-04） | — | 只读 | 证明视图 | `mkt.resource.read` | 敏感查看审计 |
| 资源目录列表 | `GET /market/dsh/listings`（R-07） | 门禁 | 只读 | REGISTERED：`items`；否则 `200 items=[]` | `mkt.catalog.read` + gate | `resource_access`（含 Cat） |
| 我的岗位 | `GET /market/dsh/agents`（R-08） | 门禁 | 只读 | 同上 | `mkt.grant.read` + gate | `resource_access` |

**HTTP 状态约定**：400 参数；401 未认证/挑战失效；403 无权限或资源门禁拒绝；404 不存在/无权（统一，不泄露）；409 冲突/不兼容；202 已受理（异步）；200 成功；503 依赖不可用/无容量（`EVT_NO_CAPACITY` 按契约可为 202 排队）。

## 4. 复用接口与现状（已核实）

| 能力 | 现状（代码/契约） | 本设计使用 | 缺口/建议 |
|---|---|---|---|
| 节点/实例注册 | `POST /api/v1/enrollment-tokens`、`POST /api/v1/nodes`、`POST /api/v1/runtime-instances`（`governance/src/fleet-v1.ts` L85/L104/L151） | P07 步骤 1～2 的前置链路 | 需确认 token 一次性/过期语义与真实值 |
| 实例心跳 | `POST /api/v1/runtime-instances/{id}/heartbeat`（L190） | P05/P06/P09 的容量/心跳来源 | **EXTEND**：心跳 v2 增加 `resourceId/attestationDigest/capacity/assignments` |
| 节点/实例查询 | `GET /api/v1/nodes`、`GET /api/v1/runtime-instances`、`GET /api/v1/runtime-assignments`（L132/L170/L504） | P03 候选可能的数据源 | **EXTEND**：增加 fleetTags/容量/attestation 字段 |
| mTLS | `migration-v31-mtls.sql`：`enrollment_tokens`、`node.certificate_fingerprint`、`enrollment_status`；`node-agent/transport.mjs` | P06/P07 的证书/指纹展示 | 需 SEC 提供证书信任库/吊销来源 |
| DSHResource 实体 | **不存在**（只有 node/runtime_instance） | 全部 FLT 页面 | 新增表/API（Architect §4） |
| attestation 表 | **不存在** | P06/P08 | 新增（`resource_attestation`） |
| ExecutionPool | **不存在** | P01～P04 | 新增（`execution_pool`） |
| 市场门禁 | **不存在**（无 `/market/dsh/*`） | P09/P10 语义 | 新增（R-07/R-08 + resource gate） |
| 审计 | 可复用 `authz_log`/`outbox_events`/`normalized_run_event` | P10 | 新增 `resource_access` 事件类型与查询 |

## 5. 阶段三/四需 Architect/SEC 回填清单

| # | 待回填/确认项 | 影响设计 | 期望产出 |
|---|---|---|---|
| H-FLT-01 | 资源列表/详情、**资源→池反查（matched-pools）**、池候选、舰队健康、门禁事件的读取 API（当前契约只有 R-01～R-08，缺列表/详情/聚合读） | P01/P02/P03/P05/P06/P09/P10 的数据来源 | API Specification + 查询参数/分页 |
| H-FLT-02 | `resource_attestation` / `execution_pool` 正式数据模型、唯一键、revision/CAS、幂等表；**D1：`execution_pool` 归 FLT（技术方案 §8 的 MKT 归属更正）**；**D5：不建 `market_pool_member` 物化成员** | 读模型字段、冲突语义 | 数据模型/ER/Schema |
| H-FLT-03 | 池候选判定由服务端实现（含原因码），前端不自行推断 | P03 的 checks/exclusionCodes | 判定契约/错误码 |
| H-FLT-04 | `SHR_*` 错误码与 HTTP 状态、requestId 传播 | P06/P07/P10 的错误表现 | 错误码表（契约 §6 已建议） |
| H-FLT-05 | Action 注册：`mkt.pool.*`、`mkt.resource.*`、`dsh.resource.register/attest` | 按钮/403/能力投影 | Permission Matrix / Action Registry |
| H-FLT-06 | 心跳 v2 字段与新鲜度阈值（15s / 3× / 临期 2h 均为建议值） | P05/P06/P09 的状态判定 | 心跳契约 + 阈值确认 |
| H-FLT-07 | 池 `DRAINING` 的语义（排空期间运行中任务是否继续、是否可恢复） | P02 状态与动作 | 状态机确认 |
| H-FLT-08 | 轮换密钥接口与过渡期/吊销级联（Lease/ToolGrant） | P08 危险操作 | 轮换/吊销契约 |
| H-FLT-09 | 合规声明是否升级为硬门禁（OQ-29 SEC 待定） | P06 合规页的门禁标记 | SEC 决策 + ADR（如升级） |
| H-FLT-10 | 审计事件字段与保留/导出策略（`resource_access`） | P10 | Audit Schema |
| H-FLT-11 | 池/资源页在 IA 的最终落位（运行中心 vs Agent 市场；OQ-FLT-01） | 导航与深链 | Human/Manager 决策 |
| H-FLT-12 | 管理面是否展示 PENDING/SUSPENDED/REVOKED 全量资源（本设计展示；DSH 市场不展示） | P05 可见性 | 产品口径确认 |
| H-FLT-13 | **容量全局扣减与展示口径（B4/D5）**：`dispatchableNow` 两闸公式、`memberSlotsTheoretical` 共享、L3 去重、STALE/UNKNOWN | P01/P02/P09 容量与告警 | Architect/AUTO 确认 + 指标口径（已给 `capacity-metric-definition.md`，待并入契约） |
| H-FLT-14 | **matched-pools 反查口径（D5）**：R-11 独立 API、复用 `derivePoolCandidate`、分页/原因/性能 | P06 匹配条 | 契约已定义（R-11） |
| H-FLT-15 | **B5/P11 池状态机**：PAUSED 冻结排队项 TTL、DRAINING/CLOSED 排队项立即 REJECTED、运行中不终止、不 bump `revocationEpoch`；本包 P02/P01/P09 已按 P11 落文案 | P02 池状态动作 | 已落地（P11）；AUTO 执行侧仍 OPEN |
| H-FLT-16 | **B7 三分法**：安全失败（INVALID/吊销/手动/越权）→ 立即终止；时效过期（TTL/离线/抖动）→ 只阻断新任务 + Lease TTL；P06/P08 已拆分展示 | P06/P08 状态与终止 | 已落地（P3/B7 契约）；文案走查 |
| H-FLT-17 | **B8/N4 信任根**：`ENROLLMENT_CA`/`NODE_IDENTITY` 由 SEC 签发/登记；FLT 只消费指纹/验签结果，不持有私钥/不代签 | P06/P07/P08 | 已落地（N4/P7）；SEC 实现侧 OPEN |
| H-FLT-18 | **A1/A2/A4 深链**：AUTO-P01~P09 删除；池写入口仅 FLT；MKT-10 只读调度子区；池只引用 `poolId` | P01/P02、导航/面包屑 | Manager + Architect + MKT/AUTO PD |
| H-FLT-19 | **A5 Lease 只读交叉校验**：心跳 `sessionLeases[]{leaseId,sequence}` 与 DELIV 记录不一致 → `LEASE_SEQUENCE_MISMATCH`；不建 Lease 页面、不签发/不吊销/不改 Lease | P06 心跳卡 | 已落地（P4 §2/§4.2） |
| H-FLT-20 | **B8 吊销流程**：202 REQUESTED、`securityIncidentId` 必填、SEC 双人复核/SoD、break-glass + 24h 复核；P08 无直接“已吊销” | P08 吊销申请 | 已落地（S-C/S-D/S-E）；SEC 注册/双人实现 OPEN |
| H-FLT-21 | **TC-FLT-01 工具事件**：事件 schema/本地 WAL/实时上报/三态推导/缺口告警；`POST/GET /resources/{id}/tool-events` | P06 工具事件 Tab | 设计已落（本文 §2.3c）；实现/NOT RUN |
| H-FLT-22 | **TC-FLT-02 取消服务身份**：SEC/FLT service principal、原因白名单、发起人/原因审计；`POST /task-runs/{id}/cancel` 扩展 | P06 取消/终止请求 | 设计已落（本文 §2.3d）；Action/注册待 SEC |
| H-FLT-23 | **容量约束**：300MB/任务、节点 16 并发≈4.8GB；`slots` 上限与 `CAND_NODE_MEMORY_INSUFFICIENT` | P06/P09 容量 | 设计已落；契约字段待 Architect |

## 6. 追溯矩阵

| 页面/动作 | 功能 | 规则/不变量 | 需求/ADR | 验收 |
|---|---|---|---|---|
| P01/P02/P03/P04 | MKT-F22 执行池与调度策略 | EP-INV-01/04/05、M-04、PR-29 | REQ-FLT-003/004、ADR-9 | AC-3 池容量/标签可查询 |
| P05/P06/P07/P08 | 资源注册/attestation/复证/吊销 | EP-INV-02/03/06/07、M-03、PR-28 | REQ-FLT-001/002、ADR-10 | AC-1 未注册不返回目录；AC-2 过期 fail-closed |
| P09/P10 | 健康/门禁与拒绝审计 | EP-INV-02/06、PR-28 | REQ-FLT-*、ADR-10、M-03 | AC-1（空列表/403 语义） |
| P02/P09 无容量 | 排队不静默丢弃 | EP-INV-05、PR-29、OQ-34 | REQ-FLT-004、ADR-9 | AC-3 容量可查询 |

> Requirement ID 以 `docs/requirements/` 与 Task Order 为准；本包仅建立设计追溯，不新增/修改需求。

## 7. 与控制台前端结构的衔接建议（不实施）

| 项 | 现状 | FLT 建议 | 备注 |
|---|---|---|---|
| 全局导航 | `console/src/App.tsx` `navGroups`（`runtime` 组含 Node/实例、Assignment、Task） | 在 `runtime` 组新增「舰队与资源」子项（或按 OQ-FLT-01 放 Agent 市场） | 实施时只做增量；本阶段不改代码 |
| 页面容器 | `PlatformView`/`PlatformPage` 分发 | 新增 10 个 view；详情用 view 内状态/路由参数 | 路由不绑定 API 路径 |
| API 客户端 | `console/src/api.ts`（`get/post/put`、`{items,nextCursor}`） | 复用；补 requestId 与 409/403 解析 | 本阶段不实现 |
| 状态组件 | `StatusTag` 等 | 复用并扩展：容量条、判定 Chain、证据卡、危险确认 | 仅新增 FLT 组件 |
| 身份 | 顶栏治理服务验证用户 | 增加租户/能力投影；入口隐藏但仍由 PEP 判定 | 前端不存储授权结论 |
