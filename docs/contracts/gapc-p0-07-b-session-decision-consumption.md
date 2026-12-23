# GAPC-P0-07 B 侧：Session/Lease 消费 DENY Decision 与 RUN 收尾提交契约

- 状态：**实现与契约同 PR 提交（独立 QA / Owner 批准前不合并）**；PR **#151** — https://github.com/damutour0-spec/deepseek-harness/pull/151；分支 `feat/gapc-p0-07-b-session-api-20261223`，基线主线 `af8459b`（P0-05 #143、P0-06 #146、P0-07 RUN #147、P11 #144/#145 已合）
- 主责：B 线（`delivery/session-grant-decision.ts`、`delivery/session-api.ts`、`route-security.ts`、ERP/QMS 工具门接线、`erp-decisions.ts`）
- 依据：`docs/contracts/gapc-p0-07-run-revocation.md` §4/§4.1/§4.2/§5；`docs/contracts/gapc-p0-05-decision-grant-authority.md` §2.2/§2.3/§3/§4；`docs/contracts/gapc-p0-06-assignment-grant-snapshot.md` §5；`.tasks/in-progress/AC-M3-CONTRACT/contract.md` §2.1/§2.2/§2.3/§4.1 B4/B6/B7/B8/B9/B11、§4.2 R6/R9/R13；`docs/contracts/lease-generation.md` §2.2/§4.2
- 证据：`docs/ops/gapc-p0-07-b-evidence-20261223.md`
- A/C 2026-12-23 晚回复已确认：**同进程调用 RUN 既有 helper `applyGrantDecisionToTaskRun`** 可接受；PR-B 是 P0-07 联合 LAB 与 PR-C 的前置；C 旧级联仍在，按双终止兼容实现。

## 1. 边界与职责（硬）

本 PR 只改 B 侧文件：

- 新增：`governance/src/delivery/session-grant-decision.ts`
- 修改：`governance/src/delivery/session-api.ts`、`governance/src/delivery/index.ts`、`governance/src/route-security.ts`、`governance/src/integrations/erp-decisions.ts`、`governance/src/integrations/erp-mcp-server.ts`、`governance/src/integrations/erp-mcp-http.ts`、`governance/src/integrations/qms-mcp-server.ts`、`governance/src/integrations/qms-mcp-http.ts`
- 测试/契约/证据：`governance/test/gapc-p0-07-b-session-decision.test.mjs`、本文件、`docs/ops/gapc-p0-07-b-evidence-20261223.md`、`.tasks/in-progress/GAPC-P0-07-B/evidence.md`

**不碰**：`governance/src/market/grant.ts`（C）、`governance/src/task-run-revocation.ts`（RUN 既有 helper，本 PR 只调用不改）、`governance/src/fleet-v1.ts`（RUN 路由逻辑，本 PR 只调用既有 helper）、`governance/src/pdp.ts` 的策略语义、v72–v82 迁移文本/`migrations.mjs`、`node-agent`、生产配置/开关；不写 `release.CONSUMABLE`；不称 M3/生产准入；**不合并**（合并前需 Owner 批准 + 独立 QA）。

职责保持 AC-M3 §2.1 与 B7：

| 侧 | 本 PR 行为 | 明确不做 |
|---|---|---|
| **C** | 本 PR 不改；C `revokeGrant` 目前仍级联写 `market_session`/`market_lease`（PR-C 待联合 LAB 证明后才启动/合并） | B 不假定 C 级联已移除，也不移除它 |
| **B** | 消费 PEP/PDP 产生的**新 DENY Decision**；按 Decision 引用的 `pol.grant.*` 策略终止对应 Session、**释放（撤销）Lease**；把同一 Decision ID 提交 RUN 既有 helper 收尾在途 TaskRun；写审计/事件；B 不铸造 Decision | 不写 `market_grant` / `runtime_assignments` / `task_run` / `task_run_lease_binding`；不临场自选终止策略；不缓存/重放旧 ALLOW；不直接改 TaskRun 状态 |
| **RUN** | 由既有 `applyGrantDecisionToTaskRun` 校验 Decision 并对在途 TaskRun 执行 STOP（含 AWAITING_REVIEW 终止链与自身占用释放） | RUN 不在 PEP/PDP 内隐式 hook、不轮询、不铸造 Decision |

## 2. 入口

### 2.1 手工 HTTP 消费入口（session-api）

`POST /api/v1/market/sessions/:sessionId/authorization-decision`

- body：`{ "decisionId": "<authorization_decisions.id>", "taskRunId"?: "<task_runs.id>" }`
  - `decisionId` 必填（缺失 → 400 `AUTHORIZATION_DECISION_REQUIRED`）；`taskRunId` 可选，仅用于校验/提交该会话内的指定任务。
- 调用者授权（handler 级，失败关闭）：
  - **node/service**：必须与 Session 同租户，且通过该 Session 绑定的资源门禁（`evaluateSessionResourceAccess`，与 E-02/E-03 同口径）；否则 403（`AUTHZ_DENIED` / `SHR_*`）；
  - **human**：必须持有已注册 Action `mkt.session.terminate`（与既有 `hasAction`/admin 规则一致）且是 Session 所属租户成员；无 Action → 403 `AUTHZ_DENIED`；跨租户/无成员 → **404 `SESSION_NOT_FOUND`**（防枚举，与 item 160 同口径）；
  - **未认证** → 401 `AUTHENTICATION_REQUIRED`；
  - `AUTH_DISABLED=true`：只跳过身份/成员校验，Decision 策略、Grant 新鲜度与状态变更仍全部失败关闭。
- 路由注册：`route-security.ts` 新增 `marketSessionAuthorizationDecision`（id `mkt.session.authorization-decision`，复用既有 Action `mkt.session.terminate`，不新增 Action/目标错误码）。
  - `AUTHZ_PEP_MODE=enforce` 时仍需为该路由配置既有策略（不修改默认开关/PDP 基线）；工具门同进程消费路径不受路由 PEP 影响。
- 成功/非终止响应：200 + `ConsumeSessionGrantDecisionResult`（见 §4）；RUN 提交失败 → 502 `AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED`（见 §5.3）。

### 2.2 工具门 STOP DENY 自动消费（与手工入口同一路径）

- **ERP MCP**：`registerErpMcpRoutes` 生产装配（DB 具备事务连接时）默认注入 `createGrantStopDecisionHook(pool, { origin: 'erp-tool-gate' })`；`erp-mcp-server.ts` 在工具门记录 DENY 后调用该 hook。低层 `createErpMcpRuntime` 默认不注入（既有单元/嵌入测试/runtime 直调不改变行为）。
- **QMS MCP**：`registerQmsMcpRoutes` 生产装配同样默认注入 `createGrantStopDecisionHook(pool, { origin: 'qms-tool-gate' })`；`qms-mcp-server.ts` 在主工具门 DENY 路径调用。
- 仅 `effect=DENY` 的 Decision 进入 hook；实际是否终止由消费逻辑按 Decision 的 `policyId`/`reason`/`consumerGuidance` 判定。非 STOP、DENY_ONLY、旧 ALLOW 不终止，也不改写工具门既有错误结构。
- 工具门 DENY 详情新增（additive）：
  - ERP/QMS 均带 `authorizationDecisionId`（`authorization_decisions.id`；旧 ALLOW 不重放时仍可指向该证据行）；
  - 当 STOP 消费被触发时附加 `sessionDecision` 摘要（`ok/action/applied/decisionId/sessionId/consumerGuidance/runSubmission{attempted,ok,transport,submitted,failed,retryable?}` 或 `error{status,code,message,retryable}`）。
- 受保护调用本身始终被 PEP/PDP 拒绝（工具不执行）；消费失败不会把 DENY 变成放行，失败写入审计（见 §5.3）。

### 2.3 B → RUN 提交方式（A/C 已确认）

- 默认且本 PR 采用：**同进程调用 RUN-owned `governance/src/task-run-revocation.ts` 导出的 `applyGrantDecisionToTaskRun(pool, { decisionId, taskRunId, tenantId, actor, now })`**。
- 等价性：该 helper 即 RUN 路由 `POST /api/v1/task-runs/:id/authorization-decision` 的实现体（路由只负责 `authorizeTask`、body 校验与 actor 投影后调用同一 helper）；B 不复制、不直写 TaskRun/task_run_lease_binding 表，也不修改 RUN 文件。
- RUN 侧独立校验（helper 内）：`effect=DENY`、`policyId∈pol.grant.*` 且 `reason` 与目录一致、`consumerGuidance=STOP_SESSION_AND_REVOKE_LEASE`、`grantId`/`revocationEpoch` 完整、TaskRun 的 `assignment.grant_id` 与 Decision 一致；DENY_ONLY/旧 PERMIT/无 Decision/策略不匹配/不匹配 grant → 不终止、失败关闭（RUN 错误码不变）。
- 后续 HTTP 服务身份项：RUN 契约未定义 B→RUN HTTP 调用的服务身份/凭据/受众。A/C 已接受同进程 helper；**若 A/C 要求必须经 HTTP，需另立服务身份/凭据契约后再改**（本 PR 不新增开关/凭据/配置）。

## 3. Decision 证据与消费判定（B 不铸造 Decision）

### 3.1 Decision 引用口径

- **Decision ID**：`authorization_decisions.id`（主引用），`environment->>'pdpDecisionId'` 关联 PDP 签发；两者均在结果/审计中保留。
- 读取的 `environment` 固定顶层键（P0-05 §3.1）：`grantId`、`revocationEpoch`、`grantStatus`、`grantRevision`、`policyId`、`pdpDecisionId`；本 B 侧另读 `sessionId`、`taskRunId`、`runtimeActor.sessionId`、`runtimeActor.taskId`（目标 Session/TaskRun 证据）。
- ERP 工具门 Decision 的 `environment` 现补充顶层 `sessionId`/`taskRunId`（从服务端已验证 `runtimeActor` 投影；additive，不改变决策内容寻址/既有字段语义），与 QMS/tool-invocation 路径对齐。

### 3.2 目标解析

- Session 目标优先级：手工路径 `:sessionId` / 调用方覆盖值 ↔ Decision 证据（`environment.sessionId` 或 `environment.runtimeActor.sessionId`）。
  - 证据内部互相冲突、或与手工路径/覆盖值不一致 → 409 `AUTHORIZATION_DECISION_SESSION_MISMATCH`；
  - 无任何 Session 证据（如无会话上下文的 legacy 工具门 DENY）→ 返回 `action=NO_SESSION_TARGET`、`skipCode=DECISION_SESSION_EVIDENCE_REQUIRED`，不猜测、不终止；
  - 随后必须满足 `market_session.tenant_id = Decision.tenant_id` 且 `market_session.grant_id = Decision.grantId`，否则 403/409 失败关闭。
- TaskRun 目标优先级：`body.taskRunId` / Decision 证据（`environment.taskRunId` 或 `environment.runtimeActor.taskId`）。
  - 与证据不一致 → 409 `AUTHORIZATION_DECISION_TASK_SESSION_MISMATCH`；
  - 指定 `taskRunId` 时必须存在（否则 404 `RUN_NOT_FOUND`）、必须经 `task_run.session_id` 或 ACTIVE `task_run_lease_binding.session_id` 关联到目标 Session（否则 409 `..._TASK_SESSION_MISMATCH`）、且其 `runtime_assignments.grant_id = Decision.grantId`（否则 409 `..._GRANT_MISMATCH`）；
  - 未指定时，只读查找该 Session 的在途 TaskRun（`RUNNING`/`DISPATCHING`/`AWAITING_REVIEW`，与 RUN `GRANT_DECISION_IN_FLIGHT_STATUSES` 同值）且 `assignment.grant_id` 匹配的子集；不匹配/缺失 grant 的在途任务不提交给 RUN（记入 `skippedTaskRuns`，不阻塞 Session 终止）。
- B 对 `task_run` 仅执行只读 SELECT 以解析目标；不写 `task_run`/`task_run_lease_binding`。

### 3.3 判定表（与 RUN `resolveGrantDecisionPolicy` 同一目录/同一纯函数）

| 输入 | B 行为 | 结果 `action` / HTTP |
|---|---|---|
| 无 `decisionId` | 不消费、不改状态 | 400 `AUTHORIZATION_DECISION_REQUIRED` |
| Decision 不存在 | 不消费、不改状态 | 404 `AUTHORIZATION_DECISION_NOT_FOUND` |
| Decision ∈ 另一租户 / 无租户 | 失败关闭 | 403 `TENANT_ACCESS_DENIED` |
| 旧 ALLOW（`decision` 非 `DENY`，如旧 `PERMIT`/`ALLOW`，含旧 epoch） | 不重放、不终止、不改状态 | 200 `action=DECISION_NOT_DENY`、`skipCode=DECISION_EFFECT_NOT_DENY` |
| `policyId` 缺失 / 不在 `pol.grant.*` 目录 / 与 `reason` 不一致 | 不临场自选策略、不终止 | 200 `action=POLICY_NOT_TERMINATING` + `skipCode`（`DECISION_POLICY_ID_MISSING`/`..._NOT_GRANT_CATALOG`/`..._REASON_MISMATCH`） |
| `DENY_ONLY`（`pol.grant.not_found.deny` / `pol.grant.tenant_required.deny`） | 只拒绝该次受保护调用，不终止 | 200 `action=DENY_ONLY`、`consumerGuidance=DENY_ONLY`、`skipCode=DENY_ONLY_NO_TERMINATION` |
| STOP 缺 `grantId` 或整数 `revocationEpoch` | 失败关闭 | 409 `AUTHORIZATION_DECISION_GRANT_EVIDENCE_REQUIRED` |
| STOP, Session/TaskRun 证据冲突 | 失败关闭 | 409 `AUTHORIZATION_DECISION_SESSION_MISMATCH` / `..._TASK_SESSION_MISMATCH` |
| STOP, Decision epoch ≠ 当前权威 Grant epoch | 旧 epoch/旧 DENY 不重放 | 409 `AUTHORIZATION_DECISION_EPOCH_STALE`（当前更大）/ `..._EPOCH_MISMATCH` |
| STOP, 当前权威 Grant 已恢复有效 ACTIVE | 旧 DENY 不重放 | 409 `AUTHORIZATION_DECISION_STALE` |
| STOP, 权威 Grant 缺失/读取失败 | 失败关闭 | 409 `..._GRANT_MISMATCH` / 503 `..._GRANT_UNAVAILABLE` |
| STOP, 目标 Session 不存在 / 跨租户 / grant 不匹配 | 失败关闭 | 404 `SESSION_NOT_FOUND` / 403 `TENANT_ACCESS_DENIED` / 409 `..._GRANT_MISMATCH` |
| STOP, 手工入口目标 Session 的 grant 与 Decision 不匹配 | 失败关闭 | 409 `..._GRANT_MISMATCH` |
| STOP, 全部校验通过 | 终止 Session + 撤销 Lease + 审计/事件 + 提交 RUN | 200 `action=TERMINATE_SESSION_AND_LEASE`；RUN 失败见 §5.3（502） |
| Decision/Session/Grant/Audit 存储不可用（提交前） | 事务回滚、状态不变 | 503 `AUTHORIZATION_DECISION_UNAVAILABLE` |

> 说明：200 成功响应里的 `ok` 表示「消费流程无处理错误」；`applied` 表示是否发生状态/RUN 变化；`idempotentReplay` 表示无新审计且无状态/RUN 变化（重复消费）。`DENY_ONLY`/旧 ALLOW/策略不匹配为 `ok=true, applied=false`（不改变状态，符合 RUN 契约的 `action` 语义）。

### 3.4 策略新鲜度（旧 DENY 不重放）

- 仅对 STOP Decision：B 以 P0-05 `readAuthoritativeGrant`（只读）读取当前权威 `market_grant` 行（同租户/`grantId`），要求：
  1. `Decision.revocationEpoch === 当前 grant.revocation_epoch`；否则 409 `..._EPOCH_STALE`/`..._EPOCH_MISMATCH`；
  2. `evaluateGrantAuthority(currentGrant, { expectedTenantId, now }).valid === false`；若 Grant 已恢复有效 ACTIVE，则旧 DENY 不可终止（409 `AUTHORIZATION_DECISION_STALE`）。
- 该检查只用于**不重放旧 Decision**，不产生新 Decision、不改变 Decision 引用策略、不写 Grant；PDP/PEP 仍是唯一 Decision 产生方。

## 4. 终止与释放（B 写入表清单）

### 4.1 状态变更（单事务，锁序 `market_session → market_lease`，不碰 TaskRun 锁）

| 对象 | 变更 | 幂等/兼容规则 |
|---|---|---|
| `market_session` | `status='TERMINATED'`、`revocation_epoch=revocation_epoch+1`、`updated_at=now()` | 仅当当前非 `TERMINATED`；已 `TERMINATED`（含 C 旧级联已终止）→ 不再 +epoch、不改状态；绝不恢复 ACTIVE |
| `market_lease`（该 session 名下全部 lease） | 未结算态（`ISSUED`/`ACTIVE` 等）→ `status='REVOKED'`、`lease_generation=lease_generation+1`（首次撤销）、`revocation_epoch=GREATEST(revocation_epoch, Decision.revocationEpoch)`、`updated_at=now()` | 已 `REVOKED`/`EXPIRED`/`OFFLINE_HALTED` 保留原值（含 C 旧级联已 `REVOKED` 且 generation 未变 → 不再 +generation）；不恢复 ACTIVE |
| `task_run_lease_binding` | **B 不写**；AWAITING_REVIEW 终态由 RUN helper 按既有 C2-4 置 `RELEASED`/`TASK_TERMINATED` | 占用关系仍是 RUN/C2-4 权威；B 只读用于目标解析 |
| `outbox_events` | 追加 `aggregate_type='market_session'`、`aggregate_id=<sessionId>`、`event_type='market.session.terminated.v1'`（payload 含 Decision 证据、session/lease 前后值、taskRunIds、`cascadeCompatibility`） | 与审计一起按 `(decisionId, sessionId)` 幂等；C 旧级联已终止时也补写一次 |
| `authz_log` | 追加 action `mkt.session.terminate`：`event='SESSION_GRANT_DECISION_TERMINATED'`（`allowed=true`）；RUN 提交 `SESSION_GRANT_DECISION_RUN_SUBMITTED`（成功）/`SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED`（失败，`allowed=false`）；hook 异常 `SESSION_GRANT_DECISION_CONSUME_FAILED`（`allowed=false`）；`data_scope.systemReason='GRANT_DECISION_TERMINATION'`、`source='GAPC_P0_07_GRANT_DECISION'` | 主终止审计/事件按 `(decisionId, sessionId)` 检查已存在则跳过；成功提交审计按 `(decisionId, sessionId, taskRunId)` 去重；失败审计每次失败追加，便于重试观测 |
| `market_grant` / `runtime_assignments` / `task_run` / `authorization_decisions` | **不写** | 不改写 Grant/Assignment/TaskRun 历史（result/digest/Release/Digest 等）；不铸造/改写 Decision；不 DELETE/DROP |

> Lease「释放」在本路径的含义：Session 的 Lease 全部失效（`REVOKED`，首次撤销 generation+1），使 Lease 门禁、RIT 续租/完成/新 TaskRun 绑定全部失败关闭；`task_run_lease_binding` 的终态释放仍由 RUN 既有 C2-4 在 TaskRun 终态执行（AWAITING_REVIEW 由 RUN STOP 链在同事务释放；RUNNING/DISPATCHING 进入 `TERMINATION_REQUESTED` 后由既有安全点/终止链收口）。

### 4.2 结果对象（`ConsumeSessionGrantDecisionResult`，HTTP 200 返回）

`ok`、`applied`、`action`（`TERMINATE_SESSION_AND_LEASE`/`DENY_ONLY`/`DECISION_NOT_DENY`/`POLICY_NOT_TERMINATING`/`NO_SESSION_TARGET`）、`decisionId`、`effect`、`reasonCode`、`policyId`、`policyVersion`、`policyDigest`、`consumerGuidance`、`grantId`、`revocationEpoch`、`pdpDecisionId`、`tenantId`、`sessionId`、`origin`、`session{beforeStatus,afterStatus,changed,revocationEpochBefore,revocationEpochAfter}`、`leases[{leaseId,beforeStatus,afterStatus,generationBefore,generationAfter,revocationEpochBefore,revocationEpochAfter,changed}]`、`runSubmission{attempted,ok,transport:'in_process_helper',submitted[],failed[]}`、`idempotentReplay`、`auditWritten`、`outboxEventWritten`、`cascadeCompatibility`、`skipCode?`、`skippedTaskRuns?`。

## 5. 顺序、失败补偿与幂等

### 5.1 B 事务与 RUN helper 的顺序

1. **只读**读取 `authorization_decisions`，校验 effect/租户/策略/STOP/grant 证据/目标证据；
2. 开启事务：锁 `market_session` → 校验租户/grant → 只读回读权威 Grant 校验 epoch/无效性 → 只读解析目标 TaskRun → 终止 Session → 撤销 Lease → 写审计/outbox → **COMMIT**；
3. **提交后**，对每个目标 TaskRun 逐个调用 RUN helper `applyGrantDecisionToTaskRun(pool, { decisionId, taskRunId, tenantId, actor, now })`；
4. 汇总 `runSubmission` 并返回；全部成功 `ok=true`，任一失败 `ok=false`。

### 5.2 幂等

- 重复提交/重复消费同一 `decisionId`：Session 已 `TERMINATED` → 不 +epoch；Lease 已 `REVOKED` → 不 +generation；审计/事件不重复；RUN helper 对已终止任务返回 `changed=false`/跳过；返回 `idempotentReplay=true, applied=false`。
- 已由 C 旧级联终止：首次 B 消费返回 `cascadeCompatibility=true, session.changed=false, leases[].changed=false, auditWritten=true`（补审计），但 RUN 仍会把在途 TaskRun 推进（`applied=true` 当任务变化）；第二次重复消费 `idempotentReplay=true`。
- 不恢复 ACTIVE、不二次递增 `revocation_epoch`/`lease_generation`、不改写历史 `task_run.result`/各 digest/Release/Digest。

### 5.3 RUN 提交失败与重试（不静默成功）

- RUN helper 抛错/RUN 返回非 `TERMINATE_TASKRUNS`：
  - **不回滚**已提交的 Session/Lease 终止；
  - 写 `authz_log` `SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED`（`allowed=false`，含 `decisionId/sessionId/taskRunId/errorCode/errorMessage/retryable`，`taskRun` 未改）；
  - 手工 HTTP 返回 **502 `AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED`**，`details` 含 `decisionId/sessionId/sessionTerminated/leaseRevoked/retryable:true/runSubmission`；
  - 工具门 hook 返回 `sessionDecision{ok:false, runSubmission{ok:false,...}}` 并保留 `sessionDecision.error`；工具调用仍是 DENY（PEP/PDP 已阻断），不会执行 Tool；
- 重试：调用方以**同一 `decisionId`** 再次提交即可。Session/Lease 走幂等路径（不二次递增/不重复主审计），仅对仍未收尾（仍在途）的 TaskRun 再次调用 RUN helper；成功后写 `SESSION_GRANT_DECISION_RUN_SUBMITTED`。
- 若手工路径已经指定了 `taskRunId`/证据含 `taskRunId`，重试仍会以同一任务调用 RUN helper（RUN 幂等跳过已终止任务）；不会把失败静默成 200。

## 6. 与 C 旧级联的双终止兼容（PR-C 未启动）

- 不假定 C 已移除级联；C 仍写 `market_session=TERMINATED`/`market_lease=REVOKED`（当前 `revokeGrant` 同一事务，且不递增 lease_generation）。
- 若 C 已先终止：B 幂等确认 Session/Lease 状态、**补终止审计/事件**、提交 RUN 收尾在途任务；不二次递增 `revocation_epoch`/`lease_generation`，不恢复 ACTIVE。
- 若 B 先终止、C 后级联：C 的 `WHERE status <> 'TERMINATED'` 与 `WHERE status <> 'REVOKED'` 不会重复写；B 侧已写审计/事件保留。
- 时序提示：C 旧级联仍在时，真实 RIT 受保护调用若声明的 Session 已被 C 置 `TERMINATED`，RIT 可能在到达 PDP 前即拒绝（C-A 观测到 401 `RUNTIME_SESSION_TERMINATED`），因此「撤权 → 新 DENY → B 消费」的完整 HTTP 端到端需要 PR-C 移除旧级联后在联合 LAB 证明；B 本 PR 保证 Decision 已签发/已存在时的终止幂等与补审计、以及 PR-C 后的独立终止路径。
- PR-C 只在 PR-B/PR-RUN 新链于 LAB 证明后由 A/C 启动/合并（A/C 2026-12-23 晚确认）。

## 7. 失败关闭与负向覆盖（含 CA-2/item169）

- 无 Decision/旧 ALLOW/错误策略/DENY_ONLY/缺 grant 证据/旧 epoch/旧 DENY 恢复有效/目标不匹配/跨租户 → 均不终止、不改 Session/Lease/TaskRun；保留 Decision 与审计证据（失败尝试不写终止审计/事件；跨租户由 handler/消费逻辑拒绝）。
- CA-2/item169 负向（本 PR 新测试覆盖）：
  - 未认证 → 401 `AUTHENTICATION_REQUIRED`；无 `mkt.session.terminate` 的同租户主体 → 403 `AUTHZ_DENIED`；跨租户 human admin → 404 `SESSION_NOT_FOUND`（防枚举）；跨租户 Decision → 403 `TENANT_ACCESS_DENIED`；同租户但未绑定会话资源的 node → 403 `SHR_ATTESTATION_INVALID`；跨租户 node → 403 `AUTHZ_DENIED`；上述均不改状态、不铸造 Decision、不写终止审计/事件；绑定资源且同租户 node 正向可消费；Decision 行保留不改写。
  - 既有回归覆盖：item 160 / `deliv-session-e2` 的跨租户 Session/Manifest 403/404；`p1-16-qms-mcp-http` 的跨租户会话声明 DENY（Adapter 0 调用、写 DENY 审计）与无认证 401；真实 RIT + 真实 QMS/外部环境跨租户负向留待 LAB（见证据 NOT RUN）。

## 8. 变更文件与边界

- 新增：`governance/src/delivery/session-grant-decision.ts`、`governance/test/gapc-p0-07-b-session-decision.test.mjs`、本契约、证据文档、`.tasks/in-progress/GAPC-P0-07-B/evidence.md`
- 修改：`governance/src/delivery/session-api.ts`（手工入口 + handler 授权）、`governance/src/delivery/index.ts`、`governance/src/route-security.ts`（新路由登记，复用 `mkt.session.terminate`）、`governance/src/integrations/erp-decisions.ts`（additive `environment.sessionId/taskRunId`）、`governance/src/integrations/erp-mcp-server.ts`/`erp-mcp-http.ts`（工具门 hook 接线）、`governance/src/integrations/qms-mcp-server.ts`/`qms-mcp-http.ts`（工具门 hook 接线）、`docs/ops/README.md`（索引登记）
- **未改**：`governance/src/market/grant.ts`、`governance/src/task-run-revocation.ts`、`governance/src/fleet-v1.ts`、`governance/src/pdp.ts`、`governance/src/pep.ts`、`governance/src/runtime-identity/*`、`governance/src/assignment-grant.ts`、`governance/db/*`、`migrations.mjs`、`node-agent`、生产配置

## 9. 回滚

- 无新迁移/无开关/无生产部署；回退即 revert 本 PR（手工入口、工具门 hook 与消费逻辑回退到 `af8459b` 行为）；不 force-push、不推主线。
- 历史 `authorization_decisions`、`authz_log`、`outbox_events`、`market_session`/`market_lease`、`task_run` 行保留不删除；不改写历史 TaskRun/Release/Digest。
- 若 C 旧级联已按 P0-07 移除，按 AC-M3 §2.4/§4.1 B8 与 P0-05 回滚要求：关闭 P0-05 必须与 P0-07 整段一起退回，全程失败关闭；不得留下「既不停会话也无 Decision」窗口；不得恢复无 Decision 放行。

## 10. 待 A/C 确认与 NOT RUN

- **已确认**：同进程 RUN helper 可接受（A/C 2026-12-23 晚）；PR-B 为联合 LAB/PR-C 前置；C 旧级联双终止兼容；CA-2 负向纳入。
- **待 A/C**：若要求 B→RUN 必须走 HTTP，请提供/确认服务身份、凭据、受众、重试与错误映射契约；本 PR 不新增开关/凭据。
- **NOT RUN**：真实 RIT 端到端（ERP/QMS real HTTP + 真实节点/证书）、外部 PG16、Docker、UI 浏览器、完整 `npm test`、生产部署/窗口、PR-C 移除旧级联后的 LAB 链路；本 PR 测试为 embedded PG 18.4 + 真实迁移/HTTP/ERP 工具门 + 进程内 `runtimeActor` 与 mock ERP Adapter 夹具，**不构成生产验收**。
