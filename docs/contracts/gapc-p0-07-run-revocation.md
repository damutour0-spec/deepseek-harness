# GAPC-P0-07 RUN 侧：撤权拆分与 Decision 消费收尾契约

- 状态：**实现与契约同 PR 提交（独立复核/QA 待）**；PR **#147** — https://github.com/damutour0-spec/deepseek-harness/pull/147（不合并；需 Owner 批准 + 独立 QA）；分支 `feat/gapc-p0-07-run-revocation`，基线主线 `9587be0`（P0-06 已合入）
- 主责：RUN 线（`fleet-v1.ts` / `assignment-grant.ts` / `automation/dispatch.ts` / 新增 RUN 任务运行文件 `task-run-revocation.ts`）
- 依据：`.tasks/in-progress/AC-M3-CONTRACT/contract.md` §2（§2.1 三边边界、§2.2 epoch 传播、§2.3 正/负向五件事+补、§2.4 回滚）与 §4.1 B5/B7/B8/B9/B10/B11、§4.2 R5/R6/R7/R9/R12/R13；`docs/contracts/gapc-p0-05-decision-grant-authority.md`（`pol.grant.*` / `consumerGuidance` / Decision 证据路径）；`docs/contracts/gapc-p0-06-assignment-grant-snapshot.md` §5
- 证据：`.tasks/in-progress/GAPC-P0-07-RUN/evidence.md`

## 1. 边界（硬）与三边分工

- 本 PR 只改 RUN 声明文件：
  - 修改：`governance/src/fleet-v1.ts`、`governance/src/assignment-grant.ts`、`governance/src/automation/dispatch.ts`
  - 新增（RUN 任务运行文件，逐一声明）：`governance/src/task-run-revocation.ts`
  - 测试/契约/证据：`governance/test/gapc-p0-07-run-revocation.test.mjs`、本文件、`.tasks/in-progress/GAPC-P0-07-RUN/evidence.md`
- **不碰**：`governance/src/market/grant.ts`（C）、`delivery/session-api.ts`、`pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts`（B）、v72–v82 迁移文本、`node-agent`、生产配置；不写 `release.CONSUMABLE`；不称 M3/生产准入；**不合并**（合并前需 Owner 批准 + 独立 QA）。
- 三边职责保持 AC-M3 §2.1：C 只写自身授权状态（不写 session/lease/task_run，旧级联移除由 PR-C）；B 的 PDP/PEP 产生新 Decision、`session-api.ts` 消费 Decision 终止会话并释放 Lease（PR-B）；**RUN 只做**：
  1. 权威 Grant 失效时以 `assignment.grant_id = 被撤权 grant_id` 过滤更新 Assignment 投影为 `DRAINING`/`accept_new_tasks=false`；
  2. 拒绝受影响 Grant 的新 TaskRun（create/dispatch/start 与自动化派发），0 新行；
  3. 消费 PEP/PDP 产生的**新 DENY Decision**（Decision ID = `authorization_decisions.id` 为主），按 Decision 引用策略对在途 TaskRun 执行终止/收尾并记录 Decision 证据；
  4. 复用既有 Lease 门禁，不新增第二套；
  5. 历史 `task_run` 行/已发布 Release/Digest 不改写。

## 2. Assignment DRAINING 投影与触发（AC-M3 §2.1/§2.3 #1、#4）

- 唯一权威仍是 C 的 `market_grant` 行（`status`/`revocation_epoch`/期限）；RUN 只经 P0-05 `readAuthoritativeGrant` 只读回读，**不写 `market_grant`**。
- `drainAssignmentsForGrant(db, { tenantId, grantId, now? })`（别名 `reconcileAssignmentsForGrant`，供同步/outbox 对账调用）按 `runtime_assignments.grant_id = $1 AND tenant_id = $2` 过滤：
  - 权威 Grant 不再有效 ACTIVE（`REVOKED` / `EXPIRED` / 非 ACTIVE / 缺失）时，更新投影：
    `state = CASE WHEN state='retired' THEN 'retired' ELSE 'draining' END`、`accept_new_tasks=false`、`observed_accept_new_tasks=false`、`observed_grant_status = 权威 effectiveStatus`、`observed_grant_epoch = 权威 revocation_epoch`、`last_error = GRANT_*`、`updated_at=now()`；
  - **创建时快照列不变**（`grant_id`、`grant_revision_at_create`、`grant_epoch_at_create`、`release_id`、`release_content_digest`、`tenant_id`、`subject_type`、`subject_id`、`subject_digest`、`scope_digest`），`role_id`/`desired_release_id` 不变；`retired` 行保留；
  - Grant 仍有效 ACTIVE → 不改任何行；读取失败向上抛（调用方失败关闭）；其他 Grant 的 Assignment 不受影响。
- 触发矩阵（均已实现并有测试）：

| 触发 | 位置 | 说明 |
|---|---|---|
| 心跳 | `POST /api/v1/runtime-assignments/:id/heartbeat` | 当前行沿用 P0-06 T1/T2 投影逻辑；Grant 权威失效时再以 `grant_id` 过滤把同 Grant 其他 Assignment 一并 DRAINING（排除当前行避免覆盖其观测/错误字段） |
| fleet 报告/同步 | `POST /api/v1/runtime-instances/:id/heartbeat` → `reconcileAssignmentsForInstance` | 按实例下所有 Assignment 的 `grant_id` 逐一对账；只对失效 Grant 置 DRAINING |
| 同步/outbox | 导出 `reconcileAssignmentsForGrant` / `drainAssignmentsForGrant` | 外部同步消费者可按 `(tenantId, grantId)` 调用；outbox 仅通知/对账，不依赖投递时延 |
| 派发前检查 | `fleet-v1.ts` TaskRun create/dispatch/start 拒绝后 `drainAfterGrantRejection` | 事务回滚后用独立连接以 `assignment.grant_id` 过滤置 DRAINING；投影更新失败只告警，不掩盖原拒绝 |
| 自动化派发 | `automation/dispatch.ts` `assertAutomationDispatchAssignmentAuthority` | 实例存在 Assignment 时：全量扫描所有 Assignment，**所有**权威 Grant 失效的 Assignment 都在本次派发触发时以 `grant_id` 过滤置 DRAINING（即使存在健康 Assignment 可放行也不跳过后面的失效项），再决定放行/拒绝；无任何 Assignment 的 legacy 形态保持既有行为 |

## 3. 新 TaskRun 拒绝（AC-M3 §2.3 #1、#4）

- 受影响 Grant 的 Assignment（`DRAINING`/`accept_new_tasks=false` 或权威 Grant 失效）：
  - `POST /api/v1/task-runs`：409（`ASSIGNMENT_GRANT_REVOKED`/`ASSIGNMENT_GRANT_EXPIRED`/`ASSIGNMENT_GRANT_NOT_ACTIVE`/`ASSIGNMENT_NOT_READY`），**0 新行**；既有 P0-06 当次权威回读保留；
  - `POST /api/v1/task-runs/:id/dispatch`：409，状态保持 `PENDING`；
  - `POST /api/v1/task-runs/:id/start`：409，状态保持 `DISPATCHING`；
  - `POST /api/v1/automation/dispatches/:key/{dispatch,retry,replay}`：409 `ASSIGNMENT_GRANT_*`/`ASSIGNMENT_NOT_READY`，**0 新 `task_run` 行**（派发记录事务回滚）。
- 其他 Grant 的正常 Assignment 投影不变，仍可 `create → dispatch → start`（未受影响）。

## 4. RUN 侧 Decision 消费、终止/收尾策略与 Policy ID 引用（AC-M3 §2.2/§2.3 #2、#3、§4.1 B9）

### 4.1 Decision 引用口径

- **Decision ID**：以 `authorization_decisions.id` 为主（`environment->>'pdpDecisionId'` 关联 PDP 签发，同时可查）；
- 读取位置：`authorization_decisions.environment` 固定顶层键（P0-05 契约 §3.1）：
  `environment->>'policyId'`、`->>'grantId'`、`->>'revocationEpoch'`、`->>'grantStatus'`、`->>'grantRevision'`、`->>'pdpDecisionId'`，以及 `decision`/`reason`/`policy_version`/`policy_digest`。
- 入口：
  - HTTP：`POST /api/v1/task-runs/:id/authorization-decision`，body `{ "decisionId": "<authorization_decisions.id>" }`（节点限本人任务 / 服务 / 同租户用户；`authorizeTask`）；
  - 进程内：`applyGrantDecisionToTaskRun(pool, { decisionId, taskRunId?, tenantId?, actor?, now? })`。`taskRunId` 缺省时按 `runtime_assignments.grant_id = decision.grantId` 找出该 Grant 的全部在途 TaskRun。
- **触发归属与端到端责任（2026-12-23 复核修订）**：STOP 收尾由**调用方提交 Decision ID** 触发——受保护调用在 PEP/PDP 得到 DENY 后，由调用方（B 的 tool gate / `delivery/session-api.ts`，属 PR-B）把该 Decision ID（`authorization_decisions.id`）提交给上述 RUN 收尾入口；RUN 不在 PEP/PDP 内部隐式 hook、不自行轮询/铸造 Decision。若 PR-B 无法提交该 Decision ID，再评估由 RUN 增加自动 hook/轮询的设计变更。因此「在途 TaskRun 受保护调用 DENY → RUN 收尾」的端到端链路由 **PR-B + 联合 LAB** 验证（本 PR 的测试以 B 真实工具门产生 DENY Decision + 调用方提交 Decision ID 给 RUN 入口模拟该链路；真实 RIT 端到端在本 PR **NOT RUN**，记入未覆盖/后续）。

### 4.2 RUN 只执行 Decision 引用策略（不临场另选）

| Decision `policyId`（`pol.grant.*`） | reason | `consumerGuidance` | RUN 行为 |
|---|---|---|---|
| `pol.grant.revoked.stop` | `GRANT_REVOKED` | `STOP_SESSION_AND_REVOKE_LEASE` | STOP：在途 TaskRun 终止/收尾（§4.3） |
| `pol.grant.expired.stop` | `GRANT_EXPIRED` | `STOP_SESSION_AND_REVOKE_LEASE` | STOP：同上 |
| `pol.grant.not_active.stop` | `GRANT_NOT_ACTIVE` | `STOP_SESSION_AND_REVOKE_LEASE` | STOP：同上 |
| `pol.grant.not_found.deny` | `GRANT_NOT_FOUND` | `DENY_ONLY` | **只拒绝该次受保护调用，不触发终止**（返回 `action=DENY_ONLY`，TaskRun 不变） |
| `pol.grant.tenant_required.deny` | `GRANT_TENANT_REQUIRED` | `DENY_ONLY` | 同上 |

失败关闭（不自选收尾）：

- 没有 `decisionId` → 400 `AUTHORIZATION_DECISION_REQUIRED`，状态不变；
- `authorization_decisions` 中不存在 → 404 `AUTHORIZATION_DECISION_NOT_FOUND`，状态不变；
- Decision effect 非 `DENY`（如旧 ALLOW/PERMIT）→ `action=DECISION_NOT_DENY`，不触发终止（旧 ALLOW 不重放）；
- `policyId` 缺失 / 不在 `pol.grant.*` 目录 / 与 `reason` 不一致 → 不触发终止（`skipCode` 说明）；`AUTHORIZATION_UNAVAILABLE` 等无 grant 策略的 DENY 也不触发；
- STOP Decision 缺 `environment.grantId`/`revocationEpoch` → 409 `AUTHORIZATION_DECISION_GRANT_EVIDENCE_REQUIRED`，状态不变；
- 指定 `taskRunId` 时 Decision 的 `grantId` 与该任务 `assignment.grant_id` 不一致 → 409 `AUTHORIZATION_DECISION_GRANT_MISMATCH`，状态不变；
- Decision 存储/PDP/Grant 不可达 → 抛错（工具门返回 DENY `AUTHORIZATION_UNAVAILABLE` 且不执行），TaskRun 状态不变。

### 4.3 STOP 收尾状态与证据（合同允许的状态）

在途 TaskRun（`RUNNING` / `DISPATCHING` / `AWAITING_REVIEW`）按状态进入合同允许的终止链，**不写 `result`、不重算/改写任何 digest**：

| 来源状态 | 结果状态 | 说明 |
|---|---|---|
| `RUNNING` / `DISPATCHING` | `TERMINATION_REQUESTED` | 写 `task_run.termination`（`chain=[from,'TERMINATION_REQUESTED']`），后续安全点终止链由节点/既有流程继续；不直接伪造 `TERMINATED` |
| `AWAITING_REVIEW` | `TERMINATION_REQUESTED → TERMINATING → TERMINATED` | 取消 pending `review_task`/`review_gate`/`review_hold`（CANCELLED/VOID），`review_state=CANCELLED`、`output_status=DENIED`，同事务按既有 C2-4 释放 `task_run_lease_binding`（RELEASED/TASK_TERMINATED）；不投递结果 |
| `TERMINATION_REQUESTED`/`TERMINATING`/终态 | 不变（幂等跳过） | 不重复改写、不重置既有 termination 证据 |
| `PENDING` / 其他非在途 | 不变（`STATUS_NOT_IN_FLIGHT`） | 未进入执行；由 DRAINING 拒绝 dispatch/start |

`task_run.termination` 记录字段（camelCase 与 `environment` 证据路径一致，snake/camel 映射见 P0-05 契约 §3.1）：

```
source: "GAPC_P0_07_GRANT_DECISION"
decisionId: <authorization_decisions.id>
policyId: <pol.grant.*>
grantId / revocationEpoch / reasonCode / consumerGuidance
decision: { id, effect, reasonCode, policyId, policyVersion, policyDigest,
            grantId, grantStatus, revocationEpoch, grantRevision, pdpDecisionId }
```

- 审计：同事务写 `outbox_events`（`aggregate_type='task_run'`，`event_type='taskrun.<tenant>.TERMINATION_REQUESTED'`，payload 含上述 Decision 证据）与 `authz_log`（`action='run.task.control'`，`data_scope.systemReason='GRANT_DECISION_TERMINATION'`）。
- **不写** `market_session` / `market_lease` / `market_grant`：会话终止与 Lease 释放由 PR-B 的 `delivery/session-api.ts` 消费同一 Decision 后按既有 DELIV 路径执行；RUN 仅在 `AWAITING_REVIEW` 终态按既有 C2-4 释放自身占用关系 `task_run_lease_binding`。

## 5. Lease 失效 / 无新 Decision / PDP 不可达（AC-M3 §2.3 #3、补；R9）

- 复用既有 C2-1 `resolveLeaseBindingTarget`、C2-2 `assertRunningLeaseGate`、C2-4 终态释放，不新增第二套门禁、不改写 `LEASE_*` 错误码归属；
- 既有行为确认并回归：Lease `REVOKED` → `LEASE_NOT_ACTIVE`；过期/清扫 → `LEASE_EXPIRED`；generation 陈旧 → `LEASE_GENERATION_STALE`；无 ACTIVE binding → `TASK_LEASE_BINDING_REQUIRED`；失败时 TaskRun 状态保持不变（`DISPATCHING`，绝不进入 `RUNNING`），不启新 TaskRun；
- **有 Lease 但无新 Decision**：不执行受保护 Tool（B 工具门每次求值 PDP，缓存键含 tenant/grant/epoch/action/digest/策略版本；旧 ALLOW 不重放），RUN 亦不会在没有 Decision 时自选终止；
- **PDP/Grant/Decision 存储不可达**：失败关闭——工具不执行、无新业务结果、TaskRun 状态不变。

## 6. 历史不改写与写入表清单

| 表 | RUN 本 PR 写入 | 说明 |
|---|---|---|
| `runtime_assignments` | 仅投影列（`state`/`accept_new_tasks`/`observed_accept_new_tasks`/`observed_grant_status`/`observed_grant_epoch`/`last_error`/`updated_at`） | 创建时快照列与 Release/Digest 列不变 |
| `task_run` | 仅 `status`/`termination`/`updated_at`（`AWAITING_REVIEW` 分支另有 `review_state`/`output_status`） | `result`、各 digest、`assembly_digest` 等历史列不改写 |
| `task_run_lease_binding` | 仅 `AWAITING_REVIEW → TERMINATED` 终态经既有 C2-4 置 RELEASED | 不写 `market_lease` |
| `outbox_events` / `authz_log` | 追加审计 | 不删除/不改写历史审计 |
| `market_grant` / `market_session` / `market_lease` | **不写** | 权威与写路径属 C / PR-C 与 DELIV / PR-B |

- 所有 `task_run` 行、已发布 `package_release`/`build_artifact`/Digest 保留且未改写；不 DELETE、不 DROP、不重算 digest。

## 7. 测试与回归

- 新增 `governance/test/gapc-p0-07-run-revocation.test.mjs`（隔离 embedded PostgreSQL 18.4 + 全量迁移；7 例）：
  1. 纯函数：Decision 引用策略解析（STOP/DENY_ONLY/缺失或不一致）；
  2. DRAINING 四类触发（心跳/fleet 报告/同步/派发前检查）+ 快照不变 + 新 TaskRun 拒绝 0 新行 + 其他 Grant 仍可 create/dispatch/start；
  3. EXPIRED（status=ACTIVE 但超 `expires_at`）/NOT_ACTIVE（`DRAFT`、未生效）Grant → Assignment 投影 `draining`/`accept_new_tasks=false`、快照不变、新 TaskRun 拒绝 0 新行（与 REVOKED 同路径的集成断言）；
  4. 在途 TaskRun 下一次受保护调用经 B 真实 ERP 工具门得到新 DENY Decision（`pol.grant.revoked.stop`、新 Decision ID、grant_id、epoch 递增、旧 ALLOW 不重放）+ RUN 消费终止 + 证据/审计 + 历史不变 + 幂等 + 无 Decision/不匹配拒绝 + DENY_ONLY 不终止 + PDP/Decision 存储不可达失败关闭；
  5. AWAITING_REVIEW 在途任务按 STOP Decision 走完终止链并释放占用、不投递；
  6. Lease 失效四类 → 不进入 RUNNING/状态不变；有 Lease 无新 Decision 不自选收尾；
  7. 自动化派发：对全实例失效 Grant 拒绝新 TaskRun 0 新行并置 DRAINING；顺序 `[健康 Assignment, 已撤权 Grant 的 Assignment]` 时一次派发触发把**所有**失效 Grant 的 Assignment 都投影为 DRAINING（不因先遇到健康项提前返回），只有健康 Assignment 被派发（1 新 TaskRun）；legacy 无 Assignment 形态保持。
- 回归与证据见 `.tasks/in-progress/GAPC-P0-07-RUN/evidence.md`（P0-06、TD-02、P0-05/P0-04/Release/migration、TaskRun/Lease 144、`npm run test:runtime`、`tsc --noEmit`、`git diff --check`）。
- **NOT RUN（保留）**：真实 RIT/PG16/Docker/UI；B `session-api.ts` 终止会话/释放 Lease（PR-B）及「PEP/PDP DENY → 调用方提交 Decision ID → RUN 收尾」真实端到端（由 PR-B + 联合 LAB 验证）；C 移除旧级联（PR-C）；完整 `npm test` 全量（环境限制，按既有口径）。

## 8. 回滚

- 本 PR 无新迁移、无开关变更、无生产部署；回退即 revert 本 PR（DRAINING 投影/automation 预检/Decision 消费入口与路由回退到 `9587be0` 行为）。历史 `task_run` 行、`authorization_decisions` 行、Release/Digest 与审计保留，不删除。
- 若 C 旧级联已移除，按 AC-M3 §2.4 / §4.1 B8：关闭 P0-05 必须与 P0-07 整段一起退回，全程失败关闭；不得留下「既不停会话也无 Decision」窗口；回退后不存在无 Decision 的放行；不 DROP、不改写历史 TaskRun/旧 Digest、不 force-push。

## 9. ACX-RUN-LEASE-M3 补充：旧 epoch / 旧 DENY 不重放（2026-12-24）

- RUN 消费入口（HTTP 与 `applyGrantDecisionToTaskRun` helper）对**将要变更的在途 TaskRun**（`RUNNING`/`DISPATCHING`/`AWAITING_REVIEW`）增加 STOP Decision 新鲜度复核：以 P0-05 `readAuthoritativeGrant` 只读回读当前权威 Grant 行，要求 `Decision.revocationEpoch === 当前 grant.revocation_epoch` 且 `evaluateGrantAuthority` 判定该 Grant 当前无效；否则返回 409 `AUTHORIZATION_DECISION_EPOCH_STALE`（当前 epoch 更大）/`AUTHORIZATION_DECISION_EPOCH_MISMATCH`（当前 epoch 更小，Decision 与权威行不一致）/`AUTHORIZATION_DECISION_STALE`（Grant 当前已有效 ACTIVE），TaskRun 状态不变；权威 Grant 行缺失 → 409 `AUTHORIZATION_DECISION_GRANT_MISMATCH`；Grant 存储不可达 → 503 `AUTHORIZATION_DECISION_UNAVAILABLE`（失败关闭）。上述错误码为 B 侧已定义并登记在 `docs/contracts/gapc-p0-07-b-session-decision-consumption.md` §3.3/§3.4 的既有码，本补充不新增/不改写错误码。
- 该检查仅针对将发生变更的在途目标；已终止/终止中任务重复提交仍按既有幂等跳过语义返回。与 B `session-api` 新鲜度判定同口径，RUN 直连入口不再依赖调用方预检。
- **调用顺序、失败补偿与幂等边界（与 B 契约 §4.1/§5.1 一致，写清实际顺序）**：B `session-api`/工具门 hook 先在同一事务提交 Session/Lease 终止（`market_session=TERMINATED`、`market_lease=REVOKED`、generation+1）及审计/outbox，**提交后**再对每个在途 TaskRun 调用 RUN helper `applyGrantDecisionToTaskRun`。RUN helper 只写 `task_run.status`/`termination`/`updated_at`（及 `AWAITING_REVIEW` 终态按 C2-4 释放自身 `task_run_lease_binding`）与审计；不写 `market_session`/`market_lease`。若 RUN helper 失败：B **不回滚**已提交的 Session/Lease 终止，B 写 `SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED` 审计并返回 502（HTTP）/工具门 `sessionDecision.ok=false`；调用方以**同一 `decisionId`** 重试幂等（Session/Lease 不二次递增/不重复主审计；RUN 对已终止/终止中任务返回既有 skipped，仅再次推进未收尾的在途任务）。B 不写 `task_run`/`task_run_lease_binding`；RUN 不写 `market_session`/`market_lease`/`market_grant`。
- **错误码口径与待 B 确认项**：当前映射保持两侧既有定义——RUN 在权威 Grant 存储不可达时返回 503 `AUTHORIZATION_DECISION_UNAVAILABLE`（detail `reason=GRANT_STORE_UNAVAILABLE`）；B `session-api` 在权威 Grant 存储不可达时返回 503 `AUTHORIZATION_DECISION_GRANT_UNAVAILABLE`（`session-grant-decision.ts` `SESSION_DECISION_ERROR_CODES.GRANT_UNAVAILABLE`），B 的 Decision 存储不可达返回 503 `AUTHORIZATION_DECISION_UNAVAILABLE`。两侧共用 409 `AUTHORIZATION_DECISION_EPOCH_STALE`/`..._EPOCH_MISMATCH`/`AUTHORIZATION_DECISION_STALE`/`..._GRANT_MISMATCH`。**待 B 线确认项**：A/C 已请 B 线确认是否要求 RUN 的 Grant 存储不可达也统一为 `AUTHORIZATION_DECISION_GRANT_UNAVAILABLE`（与 B 契约 `docs/contracts/gapc-p0-07-b-session-decision-consumption.md` §3.3 一致），或 B 接受 RUN 现有 `AUTHORIZATION_DECISION_UNAVAILABLE`（B 调用 RUN helper 失败时按 `SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED` 归并，不依赖 RUN 细分码）；**未确认前保持现有映射、不改 B 文件/不新增错误码**，证据记录待确认。
- 验证：`governance/test/acx-run-lease-m3.test.mjs` `LEASE-M3-3`（旧 ALLOW→`DECISION_NOT_DENY`；旧 epoch STOP Decision 在 B 与 RUN 直连入口均 409 且状态不变；Grant 当前有效时旧 DENY→409 `AUTHORIZATION_DECISION_STALE`）与 `LEASE-M3-5`（Decision epoch 大于当前 → B/RUN 均 409 `AUTHORIZATION_DECISION_EPOCH_MISMATCH`；权威 Grant 行缺失 → 409 `AUTHORIZATION_DECISION_GRANT_MISMATCH`；Grant 读取失败 → RUN helper 503 `AUTHORIZATION_DECISION_UNAVAILABLE`；三类均不改 TaskRun/不终止/无终止审计与 outbox）；证据见 `.tasks/in-progress/ACX-RUN-LEASE-M3/evidence.md`。
