# GAPC-P0-07 B 侧证据与验证记录（session-api 消费 Decision / 终止 Session+释放 Lease / 提交 RUN）

- 任务：`GAPC-P0-07 B 侧（PR-B）— session-api 消费 Decision、终止会话与释放 Lease、提交 RUN 收尾`
- 分支：`feat/gapc-p0-07-b-session-api-20261223`，基线主线 `af8459b`（P0-05 #143、P0-06 #146、P0-07 RUN #147、P11 #144/#145 已合）
- 契约：`docs/contracts/gapc-p0-07-b-session-decision-consumption.md`（本 PR 增补；引用 `docs/contracts/gapc-p0-07-run-revocation.md`、`gapc-p0-05-decision-grant-authority.md`、`gapc-p0-06-assignment-grant-snapshot.md`）
- PR：**#151** — https://github.com/damutour0-spec/deepseek-harness/pull/151（不合并；合并前需 Owner 批准 + 独立 QA + 联合 LAB 证明）
- 边界声明：只改 B 侧文件（`session-api.ts`/`session-grant-decision.ts`/`route-security.ts`/ERP、QMS 工具门接线/`erp-decisions.ts`）及测试/契约/证据/索引；**未改** C `market/grant.ts`、RUN `task-run-revocation.ts`/`fleet-v1.ts` 逻辑（只调用既有 helper）、`pdp.ts` 策略语义、`assignment-grant.ts`、v72–v82 迁移、`node-agent`、生产配置；不写 `release.CONSUMABLE`；不称 M3/准入；**不部署/不碰生产/不改开关/不占迁移**。
- 运行环境：Windows；Node `v24.19.0`；npm `11.17.0`；隔离库 **embedded PostgreSQL 18.4 (Windows x64)**（动态端口/独立数据目录/全量真实迁移；`GAPC_P0_07_B_PGDATA_DIR` 可覆盖，默认在仓库根并在测试后清理）。本机无可用 Docker daemon / 外部 PG16（**外部 PG16 = NOT RUN**）。

## 1. 交付文件

新增：
- `governance/src/delivery/session-grant-decision.ts`（B 消费核心：Decision 读取/策略判定/目标解析/权威 Grant 新鲜度校验/Session 终止/Lease 撤销/审计+outbox/幂等/RUN helper 提交与失败补偿/hook）
- `governance/test/gapc-p0-07-b-session-decision.test.mjs`（11 例，embedded PG 18.4 + 真实迁移/HTTP + B 真实 ERP 工具门/PDP + RUN helper）
- `docs/contracts/gapc-p0-07-b-session-decision-consumption.md`
- `docs/ops/gapc-p0-07-b-evidence-20261223.md`（本文件）
- `.tasks/in-progress/GAPC-P0-07-B/evidence.md`（指向本文件的登记）

修改：
- `governance/src/delivery/session-api.ts`：新增手工消费入口 `POST /api/v1/market/sessions/:sessionId/authorization-decision` + handler 级授权（node/service 会话绑定资源门禁；human `mkt.session.terminate` Action + 租户成员；未认证 401；跨租户 404 防枚举）+ `DeliverySessionRouteOptions.runSubmitter?`（测试注入，生产默认 RUN helper）
- `governance/src/delivery/index.ts`：导出 `session-grant-decision.js`
- `governance/src/route-security.ts`：登记 `marketSessionAuthorizationDecision`（`mkt.session.authorization-decision`，复用 `mkt.session.terminate`；不新增 Action/目标码）
- `governance/src/integrations/erp-decisions.ts`：ERP Decision `environment` 增加顶层 `sessionId`/`taskRunId`（从服务端已验证 `runtimeActor` 投影；additive）
- `governance/src/integrations/erp-mcp-server.ts` + `erp-mcp-http.ts`：工具门 DENY 后调用 `onGrantStopDecision` hook；DENY 详情新增 `authorizationDecisionId` 与（STOP 消费时的）`sessionDecision`；生产 `registerErpMcpRoutes` 默认装配注入 hook（低层 `createErpMcpRuntime` 默认不注入，既有测试/嵌入方不变）
- `governance/src/integrations/qms-mcp-server.ts` + `qms-mcp-http.ts`：同上（QMS 生产 `registerQmsMcpRoutes` 默认装配注入 hook；主工具门 DENY 路径）
- `docs/ops/README.md`：登记本证据（Post-P1 2026-12-23）

**未改（边界核对）**：`governance/src/market/grant.ts`、`governance/src/task-run-revocation.ts`、`governance/src/fleet-v1.ts`、`governance/src/pdp.ts`、`governance/src/pep.ts`、`governance/src/runtime-identity/*`、`governance/src/assignment-grant.ts`、`governance/db/*`、`migrations.mjs`、`node-agent`、生产配置。

## 2. B11 / AC-M3 验收逐项结果

| # | 验收项（B11 / AC-M3 §2.3 / §4.1 B4/B7/B9/B11） | B 侧结果 | 证据（测试/字段） |
|---|---|---|---|
| 1 | 新 DENY（`pol.grant.revoked.stop`/`expired.stop`/`not_active.stop`，`consumerGuidance=STOP_SESSION_AND_REVOKE_LEASE`）由 B 消费 → 对应 Session `TERMINATED` + Lease 失效（`REVOKED`）+ 向 RUN 提交 Decision ID 触发在途 TaskRun 收尾 | **PASS** | `GAPC-P0-07-B-STOP`：`ses.p007b.g.110d69ea` `READY→TERMINATED`、epoch `1→2`；`lease.p007b.g.110d69ea` `ACTIVE→REVOKED`、generation `1→2`、epoch `1→2`；`run.p007b.g.110d69ea.a` `RUNNING→TERMINATION_REQUESTED`（`termination.decisionId/policyId/grantId/revocationEpoch/reasonCode/consumerGuidance/chain`）；`GAPC-P0-07-B-EXPIRED`/`-NOT-ACTIVE`：EXPIRED（status=ACTIVE 但超 `expires_at`）与 SUPERSEDED（非 ACTIVE）均 `TERMINATED`/`REVOKED`/`TERMINATION_REQUESTED`；`GAPC-P0-07-B-AWAITING`：AWAITING_REVIEW → `TERMINATED` 且 `task_run_lease_binding` `RELEASED/TASK_TERMINATED`、`task_run_output_delivery` 0 行 |
| 2 | Decision ID 主引用 `authorization_decisions.id` + `environment.pdpDecisionId` 关联；`environment.policyId/grantId/revocationEpoch/grantStatus/grantRevision` 可查；旧 ALLOW 不重放 | **PASS** | 新 DENY `ad_erp_484b90233da65b62101f5cfbf4cfb126`（`decision=DENY`、`reason=GRANT_REVOKED`、`policy_id=pol.grant.revoked.stop`、`epoch=2`、`grant_status=REVOKED`）；旧 ALLOW `ad_erp_562493dc279b35ae2eeca9e62b5b471d` 保留不动；手工提交旧 ALLOW → 200 `action=DECISION_NOT_DENY`、`applied=false`，Session/Lease/TaskRun 不变、无终止审计/事件；旧 epoch/旧 DENY 恢复有效 → 409 `AUTHORIZATION_DECISION_EPOCH_STALE`/`AUTHORIZATION_DECISION_STALE` 且不终止 |
| 3 | `DENY_ONLY` 不终止；无 Decision/未知 Decision/错误策略/缺 Grant 证据/grant 不匹配/任务不匹配 → 失败关闭不改状态 | **PASS** | `GAPC-P0-07-B-DENY_ONLY`：`GRANT_NOT_FOUND`（`pol.grant.not_found.deny`）工具门详情无 `sessionDecision`，Session/Lease/TaskRun/审计/事件不变；手工消费 → `action=DENY_ONLY`、`skipCode=DENY_ONLY_NO_TERMINATION`；无 Decision 400、未知 404；`B11 失败关闭` 覆盖 `POLICY_NOT_TERMINATING`（非 `pol.grant` / reason 不匹配）、409 `AUTHORIZATION_DECISION_GRANT_EVIDENCE_REQUIRED`、`AUTHORIZATION_DECISION_GRANT_MISMATCH`、`AUTHORIZATION_DECISION_EPOCH_STALE`、`AUTHORIZATION_DECISION_STALE`、`AUTHORIZATION_DECISION_TASK_SESSION_MISMATCH`、`AUTHORIZATION_DECISION_SESSION_MISMATCH`，全部无状态变更，随后正确 STOP 仍可消费 |
| 4 | 幂等：重复消费/已 TERMINATED（含 C 旧级联已终止）→ 幂等确认 + 补审计 + 提交 RUN；不二次递增 epoch/generation、不恢复 ACTIVE、不改历史 TaskRun result/digest | **PASS** | `GAPC-P0-07-B-STOP` 二次消费：`applied=false`、`idempotentReplay=true`、`session.changed=false`、`leases[0].changed=false`、`RUN skippedReason=ALREADY_TERMINATING_OR_FINAL`，Session epoch 仍 2、Lease generation 仍 2；`GAPC-P0-07-B-CASCADE`：模拟 C 已置 `session=TERMINATED`（epoch 2）/`lease=REVOKED`（generation 1、epoch 2）后 B 消费：`cascadeCompatibility=true`、`session.changed=false`、`leases[0].changed=false`、`auditWritten=true`、`outboxEventWritten=true`、RUN `RUNNING→TERMINATION_REQUESTED`，epoch 仍 2 / generation 仍 1，三次消费仍幂等；TaskRun 历史列（除 `status`/`termination`/`updated_at`/`review_state`/`output_status`）前后相等，`result=null`、digest/Release/Digest 未改写 |
| 5 | 不写 `market_grant`/`runtime_assignments`/`task_run` 历史行；B 不直接改 TaskRun；B→RUN 调用 RUN-owned helper；不复制/直写 `task_run`/`task_run_lease_binding` | **PASS** | 测试前后 `market_grant`/`runtime_assignments` 整行 `deepEqual`；静态边界测试断言 `session-grant-decision.ts` 无 `UPDATE/INSERT/DELETE market_grant/runtime_assignments/task_run/task_run_lease_binding/authorization_decisions`，且导入并调用 `applyGrantDecisionToTaskRun`（来源 `task-run-revocation.js`）；`session-api.ts` 无写 TaskRun/Grant |
| 6 | RUN 提交失败不得静默成功；不回滚已终止状态；可观察错误/审计/幂等重试；不二次递增 | **PASS** | `GAPC-P0-07-B-RETRY`：注入 RUN `UPDATE task_run SET status='TERMINATION_REQUESTED'` 失败 → 手工 HTTP **502 `AUTHORIZATION_DECISION_RUN_SUBMISSION_FAILED`**（`sessionTerminated=true`/`leaseRevoked=true`/`retryable=true`），Session `TERMINATED`（epoch 2）、Lease `REVOKED`（generation 2/epoch 2）保留、TaskRun 仍 `RUNNING`，`SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED` 审计（`allowed=false`）；同一 `decisionId` 重试 → 200，TaskRun `TERMINATION_REQUESTED`，Session/Lease 不二次递增，成功审计 1 条、主审计/事件各 1 条；再次重复 → 幂等 |
| 7 | 工具门 STOP DENY 接同一消费路径；手工 `POST /api/v1/market/sessions/:sessionId/authorization-decision` 保留 | **PASS** | 生产装配接线：`registerErpMcpRoutes`/`registerQmsMcpRoutes` 默认注入 `createGrantStopDecisionHook`（静态断言）；`GAPC-P0-07-B-STOP`/`-EXPIRED`/`-NOT-ACTIVE`/`-AWAITING` 经 ERP 工具门自动消费；`B11 手工入口联合路径`：工具门未接 hook 产生新 DENY（Session/Lease/TaskRun 未变）→ 手工 POST 消费 → 终止 + RUN 收尾 + 审计/事件；工具门详情 `authorizationDecisionId`/`sessionDecision` 可追溯 |
| 8 | C 旧级联双终止兼容（不假定 C 已移除级联） | **PASS** | `GAPC-P0-07-B-CASCADE`（见 #4）；C 当前 `grant.ts` 仍级联写 `market_session`/`market_lease`，本 PR 未改 C；PR-C 等联合 LAB 证明后由 A/C 启动 |
| 9 | 跨租户/无权限主体负向（CA-2/item169）；保留 Decision/审计 | **PASS（本 PR 覆盖部分）** | `GAPC-P0-07-B-CA2`：未认证 401 `AUTHENTICATION_REQUIRED`；同租户无 `mkt.session.terminate` → 403 `AUTHZ_DENIED`；跨租户 human admin → 404 `SESSION_NOT_FOUND`；跨租户 Decision → 403 `TENANT_ACCESS_DENIED`；同租户未绑定资源 node → 403 `SHR_ATTESTATION_INVALID`；跨租户 node → 403 `AUTHZ_DENIED`；全部不改 Session/Lease/TaskRun、不铸造 Decision、不写终止审计/事件；绑定资源且同租户 node 正向 200；Decision 行保留且未被改写。既有回归见 §4：item 160 / `deliv-session-e2` 跨租户 Session/Manifest；`p1-16-qms-mcp-http` 跨租户会话声明 DENY（Adapter 0 调用）与无认证 401 |
| 10 | P0-05 / P11-160 / RUN 行为不回退 | **PASS** | P0-05 DB 6/6、P0-05 fake 17/17、P11-160 12/12、`deliv-session-e2` 13/13、RUN P0-07 7/7、ERP/QMS/RIT 等见 §4 |

## 3. 关键值记录（代表性一次本地运行 2026-12-23 17:07 CST；ID 每次测试随机生成）

- **STOP（`GAPC-P0-07-B-STOP`）**：
  - `grant_id=agr.p007b.g.110d69ea`：`ACTIVE epoch=1 → REVOKED epoch=2 revision=2`（`revokeGrantFixture`，不写 session/lease，模拟 PR-C 后路径）；
  - 旧 ALLOW `ad_erp_562493dc279b35ae2eeca9e62b5b471d`（PERMIT/epoch 1，保留不改）；新 DENY `ad_erp_484b90233da65b62101f5cfbf4cfb126`（DENY/`GRANT_REVOKED`/`pol.grant.revoked.stop`/epoch 2/`pdpDecisionId` 新值）；
  - Session `ses.p007b.g.110d69ea`：`READY→TERMINATED`、epoch `1→2`；Lease `lease.p007b.g.110d69ea`：`ACTIVE→REVOKED`、generation `1→2`、epoch `1→2`；
  - TaskRun `run.p007b.g.110d69ea.a`：`RUNNING→TERMINATION_REQUESTED`，`termination.chain=['RUNNING','TERMINATION_REQUESTED']`，`termination.decisionId=ad_erp_484b90233da65b62101f5cfbf4cfb126`；另一 Grant `agr.p007b.h.*` 的 Session/Lease/TaskRun 全部不变；
  - 审计：`mkt.session.terminate` `SESSION_GRANT_DECISION_TERMINATED` 1 条（`allowed=true`、`sessionChanged=true`、`cascadeCompatibility=false`）；outbox `market.session.terminated.v1` 1 条；`SESSION_GRANT_DECISION_RUN_SUBMITTED` 1 条；重复消费后仍各 1 条。
- **EXPIRED / NOT_ACTIVE（`GAPC-P0-07-B-EXPIRED`/`-NOT-ACTIVE`）**：
  - `agr.p007b.expired.07c86e05`（status=ACTIVE、`expires_at` 已过）→ DENY `GRANT_EXPIRED`/`pol.grant.expired.stop`（`ad_erp_ea84067b32835a032e595371d2af3693`），Session `TERMINATED`、Lease `REVOKED`、TaskRun `TERMINATION_REQUESTED`；
  - `agr.p007b.superseded.07c86e05`（status=SUPERSEDED）→ DENY `GRANT_NOT_ACTIVE`/`pol.grant.not_active.stop`（`ad_erp_18c9f44d1908646de65fb27e4efb8e63`），同样终止。
- **AWAITING_REVIEW（`GAPC-P0-07-B-AWAITING`）**：`agr.p007b.await.29b0ff28`、DENY `ad_erp_bd631a0f8715e86617bd7c58058c38b3`；TaskRun `AWAITING_REVIEW→…→TERMINATED`，`review_state=CANCELLED`、`output_status=DENIED`，binding `RELEASED/TASK_TERMINATED`，`task_run_output_delivery` 0 行，`result=null`、历史列不变。
- **C 旧级联兼容（`GAPC-P0-07-B-CASCADE`）**：`agr.p007b.cascade.cb90916f`，DENY `ad_erp_ef211a355b787d1d0a67ff58a77b9643`；C 级联后 Session epoch 2 / Lease generation 1、epoch 2；B 消费后仍 Session epoch 2 / Lease generation 1，`auditWritten=true`、`cascadeCompatibility=true`，TaskRun `RUNNING→TERMINATION_REQUESTED`。
- **失败补偿/重试（`GAPC-P0-07-B-RETRY`）**：`agr.p007b.retry.4e41367b`、DENY `ad_erp_b1d1f4c141ab189d6ecc89cf0cde065a`；首次 502（Session/Lease 已终止，TaskRun 仍 RUNNING，失败审计 1）；重试 200（Session epoch 2 / Lease generation 2 / TaskRun TERMINATION_REQUESTED），无二次递增。
- **CA-2/item169（`GAPC-P0-07-B-CA2`）**：`ses.p007b.authz.1d7679fd`；负向 401/403/404/403/SHR_ATTESTATION_INVALID/403 全部不改状态、不铸造 Decision；绑定资源 node 正向 200 后 Decision 行保留。

> 说明：以上为测试夹具生成的随机 ID（`p007b` 前缀/`ad_erp_*` 内容寻址），仅用于本地验证；不是生产对象，不代表真实 RIT/CA/ERP/QMS 验收。

## 4. 实际执行的测试与结果

| 命令（`governance` 目录，经 `node --import tsx --test --test-concurrency=1`） | 结果 |
|---|---|
| `test/gapc-p0-07-b-session-decision.test.mjs` | **11/11 PASS**（embedded PostgreSQL 18.4 + 全量真实迁移；约 20.6s；含嵌入/真实 HTTP、ERP 工具门+PDP、RUN helper；最后一次运行 2026-12-23 17:07 CST） |
| `test/gapc-p0-07-run-revocation.test.mjs` | **7/7 PASS**（约 26.3s；RUN 既有 7 例回归；B 改动未改 RUN 行为/未影响直调 runtime） |
| `test/gapc-p0-05-grant-decisions-db.test.mjs` | **6/6 PASS**（约 81.1s；P0-05 真实库回归；ERP environment additive 字段未破坏既有断言） |
| `test/gapc-p0-05-grant-authority.test.mjs test/deliv-session-e2.test.mjs test/session-authz-decision.test.mjs test/lease-authz.test.mjs test/lease-release.test.mjs test/route-pep.test.mjs test/sec-action-registry.test.mjs` | **90/90 PASS**（约 105.1s；P0-05 fake 17、item 160/E-02 `deliv-session-e2` 13、session-authz-decision 11、Lease 8+11、route-pep 18、action-registry 12；P11-160 回归在 `p11-b-human-read` 另跑 12/12） |
| `test/p07-erp-mcp-transport.test.mjs test/p1-16-qms-mcp-http.test.mjs test/p11-b-human-read.test.mjs test/route-security-registry.test.mjs` | **53/53 PASS**（约 4.0s；ERP/QMS 工具门 fake、item 160 human read 12/12、route registry 8/8） |
| `test/p17-rit-pep.test.mjs test/p07-erp-mcp-decisions-db.test.mjs` | **23/23 PASS**（约 56.1s；真实 DB RIT/ERP 工具门与 DB 决策回归；生产装配默认 hook 未影响既有用例） |
| `npm run test:runtime`（governance；embedded PG 18.4 + 全量迁移 + governance 服务 + 5 个 smoke 脚本） | **PASS**（`Runtime regression suites passed`；末段 `19 通过, 0 失败`；真实 `buildGovernanceApp` 装配含新 route-security 登记与 ERP/QMS 工具门 hook；测试产物已清理） |
| `./node_modules/.bin/tsc.cmd -p tsconfig.json --noEmit` | **PASS**（0 错误） |
| `git diff --check` | **PASS**（无输出） |
| Docker / 外部 PG16 / 外部 PG URL | **NOT RUN**（本机无可用 Docker daemon / PG16；`GAPC_P0_07_B_PG_URL` 入口保留） |
| `npm run test:ui`（浏览器/Chrome） | **NOT RUN**（本卡只跑后端/TaskRun/Lease/会话/工具门回归） |
| 完整 `npm test`（全部 225+ 文件并发） | **NOT RUN**（与 P0-05/P0-06/P0-07 RUN 证据同一环境限制；已执行本卡要求的定向/回归集合全部通过） |
| 真实 RIT/QMS/受控 LAB（真实节点/证书/企业环境） | **NOT RUN**（需受控环境/节点窗口；A/C 提供本地 lab（embedded PG + governance 真实 HTTP + tenant-a/tenant-b 或非成员）候选窗口 **2026-12-24 下午 CST**；真实 RIT/QMS 需受控环境/节点窗口，PR 开出后对齐） |

> 说明：本 worktree 的 `governance/node_modules`、根 `node_modules` 复用主仓库已安装依赖（junction，不提交）；测试产物（`.pgdata-test-*`）已清理，不进入提交。

## 5. CA-2 / item169 覆盖说明（能覆盖则覆盖，未覆盖如实标注）

**本 PR 新增覆盖（真实 embedded PG + 真实 session-api HTTP handler）**：
- 未认证 → 401 `AUTHENTICATION_REQUIRED`；
- 同租户无 `mkt.session.terminate` 权限的主体 → 403 `AUTHZ_DENIED`；
- 跨租户 human admin → 404 `SESSION_NOT_FOUND`（防枚举）；
- 跨租户 Decision 行 → 403 `TENANT_ACCESS_DENIED`；
- 同租户 node 未绑定该 Session 资源 → 403 `SHR_ATTESTATION_INVALID`；跨租户 node → 403 `AUTHZ_DENIED`；
- 所有负向：Session/Lease/TaskRun 原样、不铸造 Decision、不写终止审计/事件；保留 Decision 行；
- 绑定资源且同租户 node 正向 → 200 并终止/收尾（证明授权不是简单拒绝所有 node）。
- **未覆盖（NOT RUN / 既有测试替代）**：真实 RIT 签名 + 真实 QMS/ERP HTTP 的跨租户/无权限主体负向（无真实节点/证书/企业环境）；既有 fake-DB 回归覆盖 `p1-16-qms-mcp-http.test.mjs`「会话声明指向他人租户 → 不能借用」（Adapter 0 调用、写 DENY 审计、无 tool invocation）与无认证 401、RIT 无 scope 403；`deliv-session-e2`/`p11-b-human-read` 覆盖跨租户 Session/Manifest 403/404。真实 RIT/QMS 跨租户负向留待 2026-12-24 联合 LAB/受控环境补齐。
- 另：既有 `p17-rit-pep.test.mjs` 已覆盖真实 DB 下 human JWT 被拒 401、RIT 无 scope 403、跨租户 RIT 网关 403、受众错 401、撤销/epoch 拒绝等；本次复跑 23/23 PASS。

## 6. 与 C 旧级联的时序/兼容说明

- C 当前 `grant.ts` 的 `revokeGrant` 仍在同一事务写 `market_session=TERMINATED`（epoch+1）与 `market_lease=REVOKED`（`revocation_epoch=GREATEST(..., grant epoch)`，不递增 `lease_generation`），本 PR 未改 C，也未假定它已移除（PR-C 等联合 LAB + A/C 确认后才启动/合并）。
- B 消费路径在 C 已终止时：幂等确认状态、补 `SESSION_GRANT_DECISION_TERMINATED` 审计 + `market.session.terminated.v1` 事件、提交 RUN 收尾；不二次递增 Session epoch/Lease generation、不恢复 ACTIVE（`GAPC-P0-07-B-CASCADE` 实测）。
- 时序提示：C 旧级联仍在时，真实 RIT HTTP 若声明的 Session 已被 C 置 `TERMINATED`，RIT 可能在 PDP 之前即返回 `RUNTIME_SESSION_TERMINATED`（C-A 已观测），因此「撤权 → 新 DENY → B 消费 → RUN 收尾」完整真实 RIT HTTP 端到端需要 PR-C 移除级联后在联合 LAB 证明；本 PR 已证明 Decision 已存在/已签发时的 B 侧终止、补审计、RUN 收尾与双终止幂等，以及 PR-C 路径（不级联）下的独立终止。

## 7. 同进程 RUN helper 选择（A/C 已接受；条件逐项）

1. **调用 RUN-owned helper**：B 直接 `import { applyGrantDecisionToTaskRun } from '../task-run-revocation.js'`；未复制 helper、未直接写 `task_run`/`task_run_lease_binding`（静态边界测试断言）。
2. **helper 校验 Decision**：helper 内部校验 `effect=DENY`、`policyId∈pol.grant.*` 且 reason 与目录一致、`consumerGuidance=STOP_SESSION_AND_REVOKE_LEASE`、`grantId/revocationEpoch` 完整、TaskRun `assignment.grant_id` 与 Decision 一致；DENY_ONLY/PERMIT/无 Decision/策略不匹配 → 不终止、失败关闭。B 另在消费前用同一 `resolveGrantDecisionPolicy` + 权威 Grant 回读做目标/租户/新鲜度校验。
3. **顺序/失败补偿**：B 单事务提交 Session 终止/Lease 撤销/审计/事件后，再逐个调用 RUN helper；helper 失败不回滚、不静默成功：写 `SESSION_GRANT_DECISION_RUN_SUBMIT_FAILED` 审计，手工入口 502 + `retryable=true`，工具门 `sessionDecision` 失败摘要且调用仍为 DENY（受保护调用已由 PEP/PDP 阻断）；同一 `decisionId` 重试幂等。
4. **幂等/双终止**：重复消费/已 TERMINATED（含 C 旧级联）→ 幂等确认 + 补审计 + 提交 RUN；不二次递增 epoch/generation、不恢复 ACTIVE、不改历史 TaskRun result/digest（`GAPC-P0-07-B-STOP`/`-CASCADE`/`-RETRY` 实测）。
5. **与 C 旧级联双终止兼容**：见 §6。
6. **in-process 选择 / 后续 HTTP 服务身份**：A/C 2026-12-23 晚已正式接受同进程 helper；**若 A/C 要求必须 HTTP，需另立 B→RUN 服务身份/凭据/受众/重试/错误映射契约后再改**；本 PR 不新增开关/凭据/配置，不改变 RUN 契约逻辑。

## 8. 未覆盖 / 保留项

- **真实 RIT/QMS/受控环境**：真实节点证书、真实企业 CA、真实 QMS/ERP 后端、真实 RIT 签名 + HTTP 端到端（撤权 → 新 DENY → B 消费 → RUN 收尾/跨租户负向）在本 PR **NOT RUN**；计划在 2026-12-24 下午 CST 的本地 lab（embedded PG + governance 真实 HTTP + tenant-a/tenant-b 或非成员、Grant 撤权/epoch、Ready Session/TaskRun）对齐；真实 RIT/QMS 需受控环境/节点窗口。
- **PR-C**：C `grant.ts` 旧级联的移除由 PR-C 负责；本 PR 未改；PR-C 等 PR-B/PR-RUN 联合 LAB 证明后由 A/C 启动/合并。
- **B→RUN HTTP**：未走 HTTP；同进程 helper 等价性见 §7；不新增服务身份/凭据。
- **外部 PG16 / Docker / UI / 完整 `npm test`**：**NOT RUN**（原因见 §4）。
- **真实 RIT 下 C 旧级联与 B 消费的先后时序**：见 §6 提示；完整证明需 PR-C 后联合 LAB。
- **生产部署/开关/配置/`release.CONSUMABLE`**：未触碰；M3 门禁/生产准入状态不变；本 PR 不合并（合并前需 Owner 批准 + 独立 QA）。

## 9. 回滚

- 无新迁移/无开关/无生产部署；回退即 `git revert` 本 PR（手工入口、工具门 hook、消费逻辑回退到 `af8459b` 行为）；不 force-push、不推主线。
- 历史 `authorization_decisions`、`authz_log`、`outbox_events`、`market_session`/`market_lease`、`task_run` 行保留不删除；不改写历史 TaskRun/Release/Digest。
- 若 C 旧级联已按 P0-07 移除，按 AC-M3 §2.4/§4.1 B8 与 P0-05 回滚要求：关闭 P0-05 必须与 P0-07 整段一起退回，全程失败关闭；不得留下「既不停会话也无 Decision」窗口；不得恢复无 Decision 放行。

## 10. PR / 窗口 / 待 A/C

- PR：本 PR（分支 `feat/gapc-p0-07-b-session-api-20261223`，不 force、不推主线）；PR 描述含 Requirement/边界/接口/测试/未覆盖/回滚；PR 开出即通知 A/C/Owner 并启独立 QA。
- 待 A/C：① 复核 `docs/contracts/gapc-p0-07-b-session-decision-consumption.md` 与 B→RUN helper 等价性/失败关闭/幂等条款；② 若要求 HTTP 则另给服务身份/凭据契约；③ 2026-12-24 下午 CST 本地 lab 联合验证安排。
- 合并前：Owner 明确批准 + 独立 QA + 联合 LAB 通过；PR-B 合并后 A/C 再启动 PR-C（等 LAB 证明）。
