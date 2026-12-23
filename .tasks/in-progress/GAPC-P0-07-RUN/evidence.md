# GAPC-P0-07 RUN 侧证据与验证记录

- 任务：`GAPC-P0-07 RUN 侧 — 撤权拆分执行（fleet-v1 / assignment-grant / dispatch）`
- 分支：`feat/gapc-p0-07-run-revocation`，基于主线 `9587be0`（P0-06 已合入；P0-05 已在主线）
- 契约：`docs/contracts/gapc-p0-07-run-revocation.md`（同步在 `docs/contracts/gapc-p0-06-assignment-grant-snapshot.md` §5 加指针）
- 边界声明：只改 RUN 文件（`fleet-v1.ts`、`assignment-grant.ts`、`automation/dispatch.ts`、新增 `task-run-revocation.ts` 及测试/契约/证据）；**未改** C `market/grant.ts`、B `delivery/session-api.ts`/`pdp.ts`/`route-security.ts`/`runtime-identity/pep.ts`、v72–v82 迁移文本、`node-agent`、生产；不写 `release.CONSUMABLE`；不称 M3/准入；**不合并**（合并前需 Owner 批准 + 独立 QA）。
- 运行环境：Windows；Node `v24.19.0`；npm `11.17.0`；隔离库 **embedded PostgreSQL 18.4 (Windows x64)**（动态端口/独立数据目录/全量真实迁移；`GAPC_P0_07_PGDATA_DIR` 可覆盖，默认目录在仓库根并在测试后清理）。本机无可用 Docker daemon / PG16，**外部 PG16 = NOT RUN**。
- PR：**#147** — https://github.com/damutour0-spec/deepseek-harness/pull/147（基于 `feat/eaagp001-ontology-skill` @ `9587be0`；**不合并**，合并前需 Owner 批准 + 独立 QA）。

## 1. 交付文件

新增：
- `governance/src/task-run-revocation.ts`（RUN 任务运行文件：Decision 读取/策略解析/在途 TaskRun 终止收尾/审计）
- `governance/test/gapc-p0-07-run-revocation.test.mjs`
- `docs/contracts/gapc-p0-07-run-revocation.md`
- `.tasks/in-progress/GAPC-P0-07-RUN/evidence.md`（本文件）

修改：
- `governance/src/assignment-grant.ts`：`drainAssignmentsForGrant`（别名 `reconcileAssignmentsForGrant`）、`reconcileAssignmentsForInstance`、`ASSIGNMENT_GRANT_INVALID_ERROR_CODES`/`isAssignmentGrantInvalidErrorCode`（按 `grant_id` 过滤更新 DRAINING 投影，快照列不变，不写 `market_grant`）
- `governance/src/fleet-v1.ts`：
  - 派发前检查触发：TaskRun create/dispatch/start 因权威 Grant 失效被拒后（事务回滚）以 `assignment.grant_id` 过滤置 DRAINING；
  - Assignment 心跳：Grant 权威失效时把同 Grant 其他 Assignment 一并 DRAINING；
  - RuntimeInstance 心跳（fleet 报告/同步）：`reconcileAssignmentsForInstance` 按实例 Assignment 的 grant_id 对账；
  - 新增 RUN Decision 消费路由 `POST /api/v1/task-runs/:id/authorization-decision`（含 preHandler `authorizeTask`）。
- `governance/src/automation/dispatch.ts`：`newTaskRun` 前 `assertAutomationDispatchAssignmentAuthority`——**两阶段全量扫描**：先从该实例所有 Assignment 判定权威 Grant（Grant 失效的 Assignment 全部收集，不因先遇到健康项提前返回），再把**所有**失效 Grant 的 Assignment 按 grant_id 置 DRAINING/accept_new_tasks=false（快照列不变），最后按是否存在健康且可接任务的 Assignment 放行/拒绝（无可接任务 → 409，0 新 `task_run` 行）；无 Assignment 的 legacy AUTO 形态保持原行为。
- `docs/contracts/gapc-p0-06-assignment-grant-snapshot.md`（§5 仅加 P0-07 RUN 契约指针）

**未改**（边界核对）：`governance/src/market/grant.ts`、`governance/src/delivery/session-api.ts`、`governance/src/pdp.ts`、`governance/src/route-security.ts`、`governance/src/runtime-identity/pep.ts`、`governance/src/tools/tool-invocation.ts`、`governance/src/pep.ts`、任何迁移 SQL/`migrations.mjs`、`node-agent`。

## 2. 五件事 RUN 侧逐项结果

| # | 项（AC-M3 §2.3 + 补充） | RUN 侧结果 | 证据（测试/字段） |
|---|---|---|---|
| 1 | 撤权/过期/非 ACTIVE 后该 Grant 的 Assignment → `draining`/`accept_new_tasks=false`（投影更新、快照列不变；心跳/同步/fleet 报告/派发前检查触发；不写 `market_grant`） | **PASS** | `GAPC-P0-07-DRAIN`：四类触发均 PASS；心跳触发同 grant 两岗位 `asg.p007.a1`/`asg.p007.a2` 同时 DRAINING；快照 12 列 + `role_id`/`desired_release_id` 前后逐项相等；`GAPC-P0-07-EXPIRED-NOTACTIVE`：EXPIRED（status=ACTIVE 但超 expires_at）、DRAFT、未生效（ACTIVE 但未到 effective_at）均投影 `draining`/`accept_new_tasks=false`、快照不变、新 TaskRun 拒绝 0 新行；`market_grant` 由 C 模拟夹具改写，RUN 只读 |
| 2 | 撤权/过期后新 TaskRun（create/dispatch/start）拒绝且 0 新行；DRAINING/`accept_new_tasks=false` 亦不接；其他 Grant 仍可接新 TaskRun | **PASS** | create：409 `ASSIGNMENT_GRANT_REVOKED`（派发前检查）/`ASSIGNMENT_NOT_READY`（已 DRAINING）且 0 新行；dispatch：409 `ASSIGNMENT_GRANT_REVOKED` 状态保持 `PENDING`；start：409 `ASSIGNMENT_GRANT_REVOKED` 状态保持 `DISPATCHING`；其他 Grant `asg.p007.b` 的 `create → dispatch → start` 全部 200（`RUNNING`）；自动化派发 409 `ASSIGNMENT_GRANT_REVOKED` 且 0 新行；顺序 `[健康 Assignment, 已撤权 Grant 的 Assignment]` 一次派发触发后两者投影均更新（健康保持 ready、后者 DRAINING/accept_new_tasks=false），仅健康 Assignment 被派发（1 新 TaskRun） |
| 3 | 在途 TaskRun 下一次受保护调用 → 新 DENY Decision（`pol.grant.*` + `consumerGuidance=STOP_SESSION_AND_REVOKE_LEASE`，Decision ID=`authorization_decisions.id`）；RUN 按 Decision 引用策略终止/收尾并记录 Decision ID/Policy ID/grant_id/revocation_epoch/原因；旧 ALLOW 不重放；无 Decision 不自选；DENY_ONLY 只拒绝不终止；不改写历史结果/digest | **PASS** | `GAPC-P0-07-DECISION`、`GAPC-P0-07-AWAITING`：B 真实 ERP 工具门在撤权后同一 requestId 产生新 DENY（`GRANT_REVOKED`、`pol.grant.revoked.stop`、epoch=2、新 Decision ID，Adapter 不执行）；RUN 消费后 RUNNING/DISPATCHING → `TERMINATION_REQUESTED`（AWAITING_REVIEW → 终止链 `TERMINATED` 并释放 binding、不投递）；`termination` 记录 `decisionId/policyId/grantId/revocationEpoch/reasonCode/consumerGuidance/decision{...}`；旧 PERMIT Decision 提交 → `DECISION_NOT_DENY` 不终止；无 `decisionId` → 400；不存在 → 404；grant 不匹配 → 409；`DENY_ONLY` → 不终止；历史 `result`/digest/Release/Digest 前后相等。**触发归属**：STOP 收尾由调用方（B 的 tool gate / session-api，属 PR-B）提交 Decision ID 给 RUN 入口触发，RUN 不隐式 hook/不轮询；真实「PEP/PDP DENY → 调用方提交 Decision ID → RUN 收尾」端到端由 PR-B + 联合 LAB 验证（本卡未覆盖） |
| 4 | Lease 失效不启动新 TaskRun/不进入 RUNNING；有 Lease 无新 Decision 不执行/不自选收尾；PDP 不可达失败关闭；旧 ALLOW 不重放 | **PASS** | `GAPC-P0-07-LEASE`：`REVOKED`→`LEASE_NOT_ACTIVE`、过期→`LEASE_EXPIRED`、generation 陈旧→`LEASE_GENERATION_STALE`、无 ACTIVE binding→`TASK_LEASE_BINDING_REQUIRED`，均 409 且状态保持 `DISPATCHING`、0 新行；复用既有 C2-1/C2-2/C2-4 未改门禁；PDP/Grant 不可达 → `AUTHORIZATION_UNAVAILABLE`、Adapter 0 调用、TaskRun 不变；Decision 存储不可达 → 消费抛错且状态不变；旧 ALLOW 不重放（P0-05 缓存键 + 本卡旧 PERMIT 不终止断言） |
| 5 | 历史不改写：`task_run` 行/已发布 Release/Digest 保留且未改写；C 撤权事务不再更新 TaskRun/session/lease（C 由 PR-C） | **PASS（RUN 侧）** | 历史列除 `status`/`termination`/`updated_at`（AWAITING_REVIEW 另有 `review_state`/`output_status`）外逐项相等；`result` 保持 NULL/原值；`package_release`/`build_artifact` 行前后 `deepEqual`；RUN 消费 Decision 前后 `market_session`/`market_lease` 行 `deepEqual`（RUN 不写 session/lease/Grant）；C 侧撤权事务改写由 PR-C 负责 |

## 3. 关键值记录（最终一次本地运行，ID 每次测试随机生成）

- 撤权与 DRAINING（`GAPC-P0-07-DRAIN`）：
  - `grant_id=agr.p007.a`，Grant 前 `{status:ACTIVE, revocation_epoch:3}` → 撤权后 `{status:REVOKED, revocation_epoch:4}`；
  - Assignment `asg.p007.a1`/`asg.p007.a2`：`state: ready→draining`、`accept_new_tasks: true→false`、`observed_grant_status: ACTIVE→REVOKED`、`observed_grant_epoch: 3→4`；快照列不变；
  - 触发：心跳 `asg.p007.a1+a2`、fleet 报告 `asg.p007.d`、同步 `asg.p007.f`、派发前检查 `asg.p007.e`；
  - 受影响 Grant 新 TaskRun 行数增量 **0**；其他 Grant 新 TaskRun = **1**（`run.p007.ok-b` 进入 `RUNNING`）。
- EXPIRED / NOT_ACTIVE（`GAPC-P0-07-EXPIRED-NOTACTIVE`，复核补修新增）：
  - `grant_id=agr.p007.expired.e496e556`（status=ACTIVE、expires_at 已过、epoch=3）→ Assignment `draining/accept_new_tasks=false/observed_grant_status=EXPIRED/observed_grant_epoch=3`；
  - `grant_id=agr.p007.draft.e496e556`（status=DRAFT、epoch=2）→ Assignment `draining/accept_new_tasks=false/observed_grant_status=DRAFT/observed_grant_epoch=2`；
  - `grant_id=agr.p007.future.e496e556`（status=ACTIVE、effective_at 在未来、epoch=1）→ Assignment `draining/accept_new_tasks=false/last_error=GRANT_NOT_ACTIVE/observed_grant_epoch=1`；
  - 三者快照列前后相等；随后新 TaskRun create 均 409 `ASSIGNMENT_NOT_READY`、0 新行。
- 在途受保护调用与 Decision（`GAPC-P0-07-DECISION`）：
  - `grant_id=agr.p007.g.eed2445f`：Grant `{status:ACTIVE, revocation_epoch:1}` → 撤权 `{status:REVOKED, revocation_epoch:2}`；
  - 旧 ALLOW（PERMIT）Decision `ad_erp_35b80b670bdcc0f37fc732de996cfbb0`（epoch=1，保留不改）；
  - 新 DENY Decision `ad_erp_96ef5f9f7d2248d251d4b2b06ab153e4`（`decision=DENY`、`reason=GRANT_REVOKED`、`policy_id=pol.grant.revoked.stop`、`grant_id=agr.p007.g.eed2445f`、`revocation_epoch=2`、`grant_status=REVOKED`、新 `pdpDecisionId`）；
  - `TaskRun=run.p007.g.eed2445f.a`：`RUNNING → TERMINATION_REQUESTED`（`termination.chain=['RUNNING','TERMINATION_REQUESTED']`）；同 Grant 第二个在途 `run.p007.g.eed2445f.b` 同样 `RUNNING → TERMINATION_REQUESTED`；其他 Grant `run.p007.h.*` 保持 `RUNNING`；任务行数不变；
  - 旧 ALLOW 提交：`action=DECISION_NOT_DENY`、`applied=false`、状态保持 `RUNNING`；缺失 Decision：400/404 且状态不变；伪造跨 Grant Decision：409 `AUTHORIZATION_DECISION_GRANT_MISMATCH`；`GRANT_NOT_FOUND` → `action=DENY_ONLY`、不终止；PDP/Grant 不可达 → DENY `AUTHORIZATION_UNAVAILABLE`、工具 0 调用。
- AWAITING_REVIEW 收尾（`GAPC-P0-07-AWAITING`）：
  - `grant_id=agr.p007.j.4f58f36d`，`TaskRun=run.p007.j.4f58f36d`：`AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED`，`review_state=CANCELLED`、`output_status=DENIED`，`task_run_output_delivery` 0 行，`task_run_lease_binding` → `RELEASED/TASK_TERMINATED`。
- Lease 失效（`GAPC-P0-07-LEASE`）：`revoked→LEASE_NOT_ACTIVE`、`expired→LEASE_EXPIRED`、`generation→LEASE_GENERATION_STALE`、`no-binding→TASK_LEASE_BINDING_REQUIRED`；状态均保持 `DISPATCHING`；有 Lease 无新 Decision 不自选收尾（`termination=null`）。
- 自动化派发（`GAPC-P0-07-AUTOMATION`）：
  - 全失效实例：`grant_id=agr.p007.auto.fe1810d8` 撤权后派发 409 `ASSIGNMENT_GRANT_REVOKED`、0 新 `task_run` 行、派发记录保持 `QUEUED`（`task_id/run_id=null`），Assignment 投影转 `draining/accept_new_tasks=false/observed_grant_epoch=2`；
  - 混合顺序（复核补修新增）：`asg.p007.auto.fe1810d8.1.healthy`（健康，排第一）→ `asg.p007.auto.fe1810d8.2.revoked`（已撤权，排第二）；一次派发触发返回 200，新增 `task_run` **1** 行（仅健康 Assignment 被派发），健康 Assignment 保持 `ready/accept_new_tasks=true/observed_grant_status=ACTIVE/epoch=1`，排第二的已撤权 Assignment 同步变为 `draining/accept_new_tasks=false/observed_grant_status=REVOKED/epoch=2`，两者快照列不变。

## 4. 实际执行的测试与结果

| 命令（`governance` 目录） | 结果 |
|---|---|
| `node --import tsx --test --test-concurrency=1 test/gapc-p0-07-run-revocation.test.mjs` | **7/7 PASS**（embedded PostgreSQL 18.4 + 全量真实迁移；约 20s；含复核补修后的 EXPIRED/NOT_ACTIVE 集成用例 + 自动化派发混合顺序用例） |
| `node --import tsx --test --test-concurrency=1 test/gapc-p0-06-assignment-grant-snapshot.test.mjs test/gapc-p0-06-migrations.test.mjs test/acx-run-td-02-task-definition.test.mjs test/gapc-p0-05-grant-authority.test.mjs test/automation-dispatch.test.mjs` | **76/76 PASS**（含 P0-06 行为 9/9、P0-06 迁移 3/3、TD-02 10/10、P0-05 grant-authority 17/17、automation-dispatch 37/37；复核补修后复跑） |
| `node --import tsx --test --test-concurrency=1 test/task-run-lease-binding.test.mjs test/task-run-lease-gate.test.mjs test/lease-release.test.mjs test/lease-authz.test.mjs test/lease-sweep.test.mjs test/run-offline-lease-sweep.test.mjs test/run-tenant-termination.test.mjs test/task-run-completion-lease-gate.test.mjs test/task-run-review-lease-release.test.mjs test/task-run-review.test.mjs test/task-run-runtime-session.test.mjs test/session-observability.test.mjs` | **144/144 PASS**（12 文件；复核补修后复跑） |
| `node --import tsx --test --test-concurrency=1 test/gapc-p0-05-grant-decisions-db.test.mjs test/gapc-p0-04-grant-authority.test.mjs test/gapc-p0-01-release-authority.test.mjs test/gapc-p0-02-role-package-authority.test.mjs test/gapc-p0-03-listing-authority.test.mjs test/release-signing.test.mjs test/package-release-sec-auth.test.mjs test/market-grant.test.mjs test/p17-rit-migration.test.mjs test/asset-v2-migration.test.mjs test/s3-s6-migrations.test.mjs test/role-assignment-tenant.test.mjs` | **95/95 PASS**（约 209s；含 P0-05 真实库 6/6、P0-04 9/9、P0-01/02/03、Release、迁移） |
| `npm run test:runtime`（governance） | **PASS**（`✓ Runtime regression suites passed`；embedded PG 18.4 + 全量迁移 + governance 服务 + asset-production-smoke/domain-studios-smoke/context-studio-smoke/chain-smoke/fleet-smoke） |
| `npx tsc -p tsconfig.json --noEmit`（等价 `./node_modules/.bin/tsc.cmd -p tsconfig.json --noEmit`） | **PASS**（0 错误；复核补修后复跑） |
| `git diff --check` | **PASS**（无输出；复核补修后复跑） |
| Docker PG16 / 外部 PG16 | **NOT RUN**（本机无可用 Docker daemon / PG16；`GAPC_P0_07_PG_URL` 入口保留） |
| `npm run test:ui`（浏览器/Chrome） | **NOT RUN**（本卡只跑后端/TaskRun/Lease/运行时回归） |
| 完整 `npm test`（全部 225+ 文件并发） | **NOT RUN**（与 P0-05/P0-06 证据同一环境限制；已执行本卡要求的定向/回归集合全部通过） |

> 说明：本工作树 `governance/node_modules` 复用主仓库已安装依赖（junction，不提交）；测试通过 `node --import tsx --test` 运行（Windows sandbox 禁止 piped spawn，测试在完全访问模式下执行）。测试产物（`.pgdata-test-*`、runtime smoke 的 `governance/storage/`）已清理，不进入提交。

## 5. 未覆盖 / 保留项

- **B 侧（PR-B）**：`delivery/session-api.ts` 消费同一新 DENY Decision 终止会话/释放 Lease；本卡未改 `session-api.ts`/`pdp.ts`/`route-security.ts`/`runtime-identity/pep.ts`。RUN 侧已保证不写 `market_session`/`market_lease`，仅消费 Decision 对 TaskRun 收尾。
- **触发归属（2026-12-23 复核修订，已写入契约 §4.1）**：STOP 收尾由**调用方提交 Decision ID** 触发——受保护调用在 PEP/PDP 得到 DENY 后，由调用方（B 的 tool gate / session-api，属 PR-B）把该 Decision ID（`authorization_decisions.id`）提交给 RUN 收尾入口（`POST /api/v1/task-runs/:id/authorization-decision` 或 `applyGrantDecisionToTaskRun`）；RUN 不在 PEP/PDP 内隐式 hook、不轮询 Decision。若 PR-B 无法提交该 Decision ID，再评估由 RUN 增加自动 hook/轮询的设计变更。「在途 TaskRun 受保护调用 DENY → RUN 收尾」的真实端到端由 **PR-B + 联合 LAB** 验证（本卡以 B 真实工具门产生 DENY + 调用方提交 Decision ID 模拟，**NOT RUN** 真实 RIT 端到端）。
- **C 侧（PR-C）**：`market/grant.ts` 撤权事务移除旧 session/lease/task_run 级联；本卡未改 `grant.ts`。测试中的撤权由 `revokeGrantFixture` 模拟 C 事务写入 `market_grant`（不写 session/lease/task_run）。
- 真实 RIT 签名 + 真实 DB HTTP 端到端（ERP/QMS `tools/call` → 撤权 → 新 DENY → 调用方提交 Decision ID → RUN 收尾）在 **LAB / ACX-B-M3 / PR-B** 验收，本卡 **NOT RUN**（测试用进程内 `runtimeActor` 投影夹具 + mock ERP Adapter）。
- 外部/Docker PostgreSQL 16、UI 浏览器专项、完整 `npm test` 全量：**NOT RUN**（原因见 §4）。
- RUN 侧 STOP 收尾对 `RUNNING/DISPATCHING` 进入 `TERMINATION_REQUESTED` 后由节点安全点链继续（既有 TC-RUN-09/离线 sweep 语义），本卡不伪造 `TERMINATED`；真实节点安全点与 Lease 释放/会话终止由 PR-B 与 LAB 链路验证。
- 生产配置/开关（`AUTHZ_PEP_MODE`/`MARKET_*`/`RUNTIME_IDENTITY_MODE`/`LEASE_ENFORCEMENT`）、部署、`release.CONSUMABLE`：未触碰；M3 门禁/生产准入状态不变。
- PR 合并前需 Owner 明确批准 + 独立 QA；三边独立 PR（PR-B / PR-RUN / PR-C）文件集合互不覆盖，不合成跨域单 PR。

## 6. 回滚

- 无新迁移/无开关/无部署；回退即 revert 本 PR；历史 `task_run`/`authorization_decisions`/Release/Digest/审计保留不删除。
- 若 C 旧级联已按 P0-07 移除，按 AC-M3 §2.4/§4.1 B8：关闭 P0-05 必须与 P0-07 整段一起退回，全程失败关闭（不恢复无 Decision 放行），不 DROP、不改写历史、不 force-push。

## 7. Grok 独立复核 PR #147 @3a3f6c7 CONDITIONAL PASS 补修（2026-12-23）

复核确认边界/行为/断言，指出两个小点并要求说明触发归属；已在同一分支补修并 force-with-lease 推回 PR #147（**不合并**；仍等 Owner 批准 + QA 复验）：

1. **自动化派发只投影第一个失效 Grant**：`automation/dispatch.ts` `assertAutomationDispatchAssignmentAuthority` 改为两阶段全量扫描——先扫完该实例所有 Assignment 并收集全部失效 Grant，再按 `grant_id` 把**所有**失效 Grant 的 Assignment 投影为 `draining`/`accept_new_tasks=false`（快照列不变），最后再按是否存在健康且可接任务的 Assignment 放行/拒绝。补测试：顺序 `[健康 asg.p007.auto.*.1.healthy, 已撤权 asg.p007.auto.*.2.revoked]` 一次派发触发后，健康者保持 `ready/accept_new_tasks=true/observed_grant_status=ACTIVE/epoch=1`，排后者变为 `draining/accept_new_tasks=false/observed_grant_status=REVOKED/epoch=2`，仅新增 1 个 TaskRun；全失效实例仍 409 `ASSIGNMENT_GRANT_REVOKED` 且 0 新行；legacy 无 Assignment 形态不变。
2. **EXPIRED / NOT_ACTIVE 的 DRAINING 集成测试**：新增 `GAPC-P0-07-EXPIRED-NOTACTIVE` 用例——EXPIRED（Grant status=ACTIVE 但 `expires_at` 已过）与 NOT_ACTIVE（`DRAFT`、`ACTIVE` 但未到 `effective_at`）经真实 Assignment 心跳/同步对账路径投影为 `draining`/`accept_new_tasks=false`，`observed_grant_status`/`observed_grant_epoch`/`last_error` 真实、快照列不变，随后新 TaskRun 全部 409 `ASSIGNMENT_NOT_READY`、0 新行。
3. **STOP 收尾触发归属说明（契约/证据，不改设计）**：已在 `docs/contracts/gapc-p0-07-run-revocation.md` §4.1 与本文 §2/§5 明确：受保护调用在 PEP/PDP 得到 DENY 后，由调用方（B 的 tool gate / session-api，属 PR-B）提交该 Decision ID 给 RUN 收尾入口；RUN 不隐式 hook/不轮询；「在途 TaskRun 受保护调用 DENY → RUN 收尾」端到端由 PR-B + 联合 LAB 验证；若 PR-B 无法提交 Decision ID，再评估自动 hook。
4. **补修后复跑**：`gapc-p0-07-run-revocation.test.mjs` **7/7 PASS**、P0-06/TD-02/P0-05/automation **76/76 PASS**、TaskRun/Lease 12 文件 **144/144 PASS**、`tsc --noEmit` PASS、`git diff --check` PASS；此前 P0-05/P0-04/Release/migration **95/95 PASS** 与 `npm run test:runtime` PASS 仍保留（本次补修未改相关代码路径）。真实 RIT/PG16/UI/完整 `npm test` 仍 **NOT RUN**。
