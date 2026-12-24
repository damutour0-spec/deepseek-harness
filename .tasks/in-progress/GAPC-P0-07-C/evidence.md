# GAPC-P0-07 C 侧证据与验证记录

- 任务：`GAPC-P0-07 C 侧（PR-C）— grant.ts 撤权只写 C 授权状态 + 移除旧 session/lease/task_run 级联`
- 分支：`feat/gapc-p0-07-c-grant-revocation-20261225`，基线主线 `feat/eaagp001-ontology-skill` @ `9b4322b`（P0-05 #143、P0-06 #146、P0-07 RUN #147、P0-07 B #151、联合 LAB 证据 #154 已合）
- 契约：`docs/contracts/gapc-p0-07-c-grant-revocation-authority-only.md`
- 依据：`.tasks/in-progress/AC-M3-CONTRACT/contract.md` §2.1/§2.2/§2.3/§2.4、§4.1 B4/B5/B7/B8/B10/B11；`.tasks/in-progress/P0-07-B-LAB/` 联合 LAB 证据
- 边界声明：只改 C 侧 `governance/src/market/grant.ts`（`revokeGrant` 撤权路径 + 注释）、新增 C 测试/契约/证据、`governance/README.md` 不变量说明；**未改** `market/subscription.ts`、`market/grant-api.ts`、`delivery/session-api.ts`、`pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts`（B）、`fleet-v1.ts`/`assignment-grant.ts`/`task-run-revocation.ts`/`automation/dispatch.ts`（RUN）、v72–v82 迁移文本/`migrations.mjs`、`node-agent`、生产配置；不写 `release.CONSUMABLE`；不称 M3/生产准入；**不合并**（合并需独立 QA + Owner 批准 + 联合 LAB 复核）。
- PR：**#156** — https://github.com/damutour0-spec/deepseek-harness/pull/156（**不合并**；合并需独立 QA + Owner 批准 + 联合 LAB 复核）
- 运行环境：Windows；Node `v24.19.0`；npm `11.17.0`；隔离库 **embedded PostgreSQL 18.4 (Windows x64)**（动态端口/独立数据目录/全量真实迁移）。本机无可用 Docker daemon / PG16，**外部 PG16 / Docker PG16 = NOT RUN**。本地 Windows 沙箱低完整性标签导致 `governance/` 子目录对 embedded `initdb` 不可写；回归测试使用各测试已支持的 `*_PGDATA_DIR` 覆盖到仓库根运行，`p17-rit-migration`/`s3-s6-migrations`/`asset-v2-migration` 在仓库根下临时带标签 worktree（同代码树）运行；测试产物 `.pgdata-test-*` 已清理/不提交。这是本地测试环境限制，不是产品改动。
- 依赖：`governance/node_modules` 与根 `node_modules` 为指向主仓库已安装依赖的 junction（不提交）。

## 1. 交付文件

修改：
- `governance/src/market/grant.ts`：
  - `revokeGrant` 撤除 `UPDATE market_session`（→TERMINATED，epoch+1）与 `UPDATE market_lease`（→REVOKED）两段旧级联；无 `task_run`/`task_run_lease_binding` 写入（基线 `grant.ts` 本身也无 `task_run` 更新，已一并确认）；
  - 保留 CAS `market_grant`（`ACTIVE→REVOKED`、`revocation_epoch+1`、`revision+1`）、撤权审计 `mkt.grant.revoke`、outbox `market.grant.revoked.v1`（7 字段不变）、`market_subscription` 投影更新（同事务，B10 整笔回滚）；
  - 审计 `data_scope` 移除 `terminatedSessions`/`revokedLeases`，保留 `revokedSubscriptions` 并新增 `cascadeRemoved: true`；
  - 文件头/边界/函数注释更新为 C 只写授权状态；错误码/响应保持（`GRANT_REVOKE_REASON_REQUIRED` 400、`GRANT_NOT_FOUND` 404、`GRANT_EXPIRED` 403、`GRANT_NOT_ACTIVE` 409、`GRANT_CONCURRENT_STATE` 409、幂等重放 200 + `Idempotent-Replay: true`）。
- `governance/README.md`：UsageGrant 不变量说明同步为 P0-07 C 侧撤权只写 C 授权状态。

新增：
- `governance/test/gapc-p0-07-c-grant-revocation.test.mjs`（7 用例）
- `docs/contracts/gapc-p0-07-c-grant-revocation-authority-only.md`
- `.tasks/in-progress/GAPC-P0-07-C/evidence.md`（本文件）

未改（边界核对）：`governance/src/market/subscription.ts`、`governance/src/market/grant-api.ts`、`governance/src/delivery/session-api.ts`、`governance/src/delivery/session-grant-decision.ts`、`governance/src/pdp.ts`、`governance/src/route-security.ts`、`governance/src/runtime-identity/pep.ts`、`governance/src/fleet-v1.ts`、`governance/src/assignment-grant.ts`、`governance/src/task-run-revocation.ts`、`governance/src/automation/dispatch.ts`、任何迁移 SQL/`migrations.mjs`、`node-agent`、生产配置。

## 2. C 撤权事务写表清单（证据：SQL 触发器审计 + 行快照 + 静态守卫）

测试库在 6 张非 C 表上安装 `AFTER INSERT/UPDATE/DELETE` 触发器写 `test_c_write_audit`；每次真实 `revokeGrant` 前后清空/查询审计，并比较行内容/行数：

| 表 | C 撤权写入 | 实测证据 |
|---|---|---|
| `market_grant` | ✅ 撤权列（status/epoch/revision/revoked_*/updated_at） | 例：`ACTIVE epoch=3 rev=5` → `REVOKED epoch=4 rev=6` |
| `market_subscription` | ✅ C 自有投影（→REVOKED、reason=`GRANT_REVOKED: ...`、revision+1） | `ACTIVE rev=1` → `REVOKED rev=2`；幂等重放不二次 +1 |
| `authz_log` | ✅ 1 条 `mkt.grant.revoke`（data_scope 含 grantId/tenantId/revocationEpoch/revokedSubscriptions/cascadeRemoved） | 幂等/并发/重复均只 1 条 |
| `outbox_events` | ✅ 1 条 `market.grant.revoked.v1` | payload 7 字段逐键相等；幂等/并发只 1 条 |
| `market_session` | ❌ 零写入 | 触发器 0 行；行快照 `READY` 不变（集成中由 B 终止后为 `TERMINATED`） |
| `market_lease` | ❌ 零写入 | 触发器 0 行；行快照 `ACTIVE` 不变（集成中由 B 撤销后为 `REVOKED`/generation=2） |
| `task_run` | ❌ 零写入 | 触发器 0 行；行快照 `RUNNING` 不变（集成中由 RUN 置 `TERMINATION_REQUESTED`） |
| `task_run_lease_binding` | ❌ 零写入 | 触发器 0 行；行快照不变 |
| `runtime_assignments` | ❌ 零写入 | 触发器 0 行；行快照不变 |
| `authorization_decisions` | ❌ 零写入 | 触发器 0 行；行快照/计数不变（旧 ALLOW 证据行保留） |

静态守卫用例：`grant.ts` 源码不得出现对上述 6 张非 C 表的 `UPDATE`/`INSERT INTO`/`DELETE FROM` SQL；且必须保留 `market.grant.revoked.v1` 与 `cascadeRemoved: true`。

## 3. CAS / outbox / 审计 / 幂等 / 并发 / B10 实测值

- **CAS + epoch/revision**：`revokeGrant` 事务内 `FOR UPDATE` + `WHERE status='ACTIVE' AND revision=$5` 双保险；并发 4 个调用仅 1 个 `idempotentReplay=false` 赢家、3 个幂等重放；最终 `revocation_epoch` 仅 +1、`revision` 仅 +1，审计 1 条、outbox 1 条、订阅 revision 仅 +1。
- **outbox `market.grant.revoked.v1`**：`aggregate_type='market_grant'`、`aggregate_id=<grantId>`、event_type 正确；payload 键精确为 `grantId/tenantId/revocationEpoch/revokedAt/revokedBy/reason/orgPositionIds`；`revocationEpoch=8`（seed epoch=7）、`revokedAt` 等于 Grant 行 `revoked_at` ISO、`revokedBy='u.c.auditor'`、`reason='岗位离岗撤销授权'`、`orgPositionIds=['pos.p007c.out.1','pos.p007c.out.2']`。
- **审计**：`authz_log` 1 行，`user_id='u.c.auditor'`、`action='mkt.grant.revoke'`、`resource='market:grant:<grantId>'`、`allowed=true`；`data_scope` 含 `requestId`、`reason='GRANT_REVOKED'`、`dataScope.grantId/tenantId/reason/revocationEpoch=8/subjectDigest/cascadeRemoved=true/revokedSubscriptions=[]`。
- **幂等重放**：已 `REVOKED` 再次调用 → `idempotentReplay=true`，`revocationEpoch`/`revision`/`revoke_reason` 不变（保留首次原因与首次 `revoked_by`），审计/outbox 仍各 1、订阅 revision 不变、零非 C 表写入。
- **非 ACTIVE**：DRAFT → 409 `GRANT_NOT_ACTIVE` 且 Grant 原样、无审计/outbox；EXPIRED → 403 `GRANT_EXPIRED` 且原样；缺/短理由 → 400 `GRANT_REVOKE_REASON_REQUIRED`；不存在/跨租户 → 404 `GRANT_NOT_FOUND` 且不泄露/不变更另一租户 Grant。
- **B10 订阅失败注入**：在 `market_subscription` 上安装 `BEFORE UPDATE` 触发器 `RAISE EXCEPTION 'TEST_P0_07_C_SUBSCRIPTION_FAILURE'` 后调用 `revokeGrant`：
  - 调用抛错（错误信息含 `TEST_P0_07_C_SUBSCRIPTION_FAILURE`）；
  - `market_grant` 整行与调用前 `deepEqual`（仍 `ACTIVE`、`revocation_epoch=1`、`revision=1`、`revoked_at/revoked_by/revoke_reason=NULL`）；
  - `market_subscription` 整行与调用前 `deepEqual`（仍 `ACTIVE`、revision=1）；
  - `outbox_events` revoked 事件 0 行、`authz_log` revoke 审计 0 行、非 C 表写入审计 0 行；
  - 删除故障触发器后重试同一 `revokeGrant` 成功：Grant `REVOKED epoch=2 rev=2`、审计 1、outbox 1、订阅 `REVOKED rev=2`。
  - 结论：不存在「Grant 已撤但无审计/无 outbox」状态；失败关闭、可重试。

## 4. 旧级联移除前后与 C+B+RUN 新链集成（实测）

- **C 撤权后立即态**（真实 `revokeGrant`，参数 `tenant-gapc-p007c`）：Grant `ACTIVE epoch=1 rev=1` → `REVOKED epoch=2 rev=2`；C 撤权期间非 C 表写入审计 **0**；`market_session` 仍 `READY`、`market_lease` 仍 `ACTIVE`、`task_run` 仍 `RUNNING`、`task_run_lease_binding` 仍 `ACTIVE`、`runtime_assignments` 不变、`authorization_decisions` 不变（证明 C 不再级联终止/写这些表）。
- **旧 ALLOW 不重放**：复用撤权前 `PERMIT`（epoch=1）Decision 提交 B 手工消费入口 `POST /api/v1/market/sessions/:id/authorization-decision` → 200 `action=DECISION_NOT_DENY`、`applied=false`；Session/Lease/TaskRun 行快照不变，B 无写入。
- **DENY_ONLY 不终止**：`pol.grant.not_found.deny`/`GRANT_NOT_FOUND` Decision → 200 `action=DENY_ONLY`、`consumerGuidance=DENY_ONLY`、`applied=false`；Session/Lease/TaskRun 不变。
- **STOP DENY 由 B/RUN 消费**：STOP Decision 为 `reasonCode=GRANT_REVOKED`、`policyId=pol.grant.revoked.stop`、`grantId=<被撤权 grant>`、`revocationEpoch=2`、`grantStatus=REVOKED`、`grantRevision=2`、带 `sessionId`/`taskRunId` 证据；消费返回 200 `ok=true, applied=true, action=TERMINATE_SESSION_AND_LEASE`、`runSubmission.transport='in_process_helper'`、`runSubmission.ok=true`、`submitted[0].taskRunId=<run>`、`changed=true`；
  - B/RUN 实际写入表审计：`["market_lease","market_session","task_run"]`（**无** `market_grant`/`runtime_assignments`/`authorization_decisions`）；
  - `market_session` → `TERMINATED`；`market_lease` → `REVOKED`、`lease_generation=2`；`task_run` `RUNNING → TERMINATION_REQUESTED`（`termination.source=GAPC_P0_07_GRANT_DECISION`、`decisionId=<stopDecisionId>`、`policyId=pol.grant.revoked.stop`、`grantId=<被撤权 grant>`、`revocationEpoch=2`、`reasonCode=GRANT_REVOKED`、`consumerGuidance=STOP_SESSION_AND_REVOKE_LEASE`、`chain=['RUNNING','TERMINATION_REQUESTED']`）；
  - 历史 `task_run` 列（除 status/termination/updated_at）逐项不变、`result=NULL`；`package_release`/`build_artifact` 行不变；Grant/Assignment 行在 B/RUN 消费前后 `deepEqual`；另一 Grant 的 Session/Lease 不变；旧 ALLOW Decision 证据行仍 `PERMIT`/`epoch=1`；
  - 重复消费同一 STOP Decision → 200 `applied=false, idempotentReplay=true`，不二次递增 Session epoch/Lease generation。
- 诊断行（测试输出）：`GAPC-P0-07-C-INTEGRATION`：`cForbiddenTableWrites:0`、`bWrittenTables:["market_lease","market_session","task_run"]`、`session:"TERMINATED"`、`lease:{"status":"REVOKED","generation":2}`、`taskRun:{"status":"TERMINATION_REQUESTED","chain":["RUNNING","TERMINATION_REQUESTED"]}`、`oldAllowAction:"DECISION_NOT_DENY"`、`denyOnlyAction:"DENY_ONLY"`、`otherGrantUnaffected:true`。
- 说明：本集成以真实 `revokeGrant` + `recordToolDecision` 模拟旧 ALLOW/STOP DENY/DENY_ONLY Decision 证据（真实 `authorization_decisions` 行）+ 真实 B 手工消费入口 + 真实 RUN helper；真实 ERP/QMS 工具门 DENY 路径与真实 RIT 端到端由 B 测试/联合 LAB 覆盖，本卡 **NOT RUN** 真实 RIT。

## 5. 实际执行的测试与结果

| 命令（仓库根目录） | 结果 |
|---|---|
| `node --import tsx --test --test-concurrency=1 governance/test/gapc-p0-07-c-grant-revocation.test.mjs` | **7/7 PASS**（embedded PG 18.4 + 全量真实迁移；约 23s；含写表审计/B10/并发/集成/静态守卫） |
| `node --import tsx --test --test-concurrency=1 governance/test/market-grant.test.mjs` | **16/16 PASS**（含 revoke 幂等/epoch/outbox） |
| `node --import tsx --test --test-concurrency=1 governance/test/gapc-p0-07-c-grant-revocation.test.mjs governance/test/p1-mkt-subscription.test.mjs governance/test/p1-mkt-application.test.mjs governance/test/gapc-p0-05-grant-authority.test.mjs governance/test/sec-approvals-boundary.test.mjs` | **55/55 PASS**（新 C 7 + subscription 15 + application 12 + P0-05 authority 17 + SEC 边界 4） |
| `GAPC_P0_04_PGDATA_DIR=<root>/.pgdata... GAPC_P0_05_PGDATA_DIR=<root>/.pgdata... node --import tsx --test --test-concurrency=1 governance/test/gapc-p0-04-grant-authority.test.mjs governance/test/gapc-p0-05-grant-decisions-db.test.mjs` | **15/15 PASS**（P0-04 全子项 + suite + P0-05 真实库 6 项） |
| `GAPC_P0_06_PGDATA_DIR=<root>/... GAPC_P0_06_MIG_PGDATA_DIR=<root>/... ACX_RUN_TD_02_PGDATA_DIR=<root>/... GAPC_P0_07_PGDATA_DIR=<root>/... GAPC_P0_07_B_PGDATA_DIR=<root>/... node --import tsx --test --test-concurrency=1 governance/test/gapc-p0-06-assignment-grant-snapshot.test.mjs governance/test/gapc-p0-06-migrations.test.mjs governance/test/acx-run-td-02-task-definition.test.mjs governance/test/gapc-p0-07-run-revocation.test.mjs governance/test/gapc-p0-07-b-session-decision.test.mjs` | **40/40 PASS**（P0-06 assignment + P0-06 migrations + TD-02 + RUN + B；含 P0-06 v81/v82、TD-02、RUN 7/7、B 全部用例） |
| `GAPC_P0_01_PGDATA_DIR=<root>/... GAPC_P0_02_PGDATA_DIR=<root>/... GAPC_P0_03_PGDATA_DIR=<root>/... node --import tsx --test --test-concurrency=1 governance/test/gapc-p0-01-release-authority.test.mjs governance/test/gapc-p0-02-role-package-authority.test.mjs governance/test/gapc-p0-03-listing-authority.test.mjs governance/test/release-signing.test.mjs governance/test/package-release-sec-auth.test.mjs` | **40/40 PASS** |
| 临时带标签 worktree（同代码树，修改后 `grant.ts` hash 一致）：`node --import tsx --test --test-concurrency=1 test/p17-rit-migration.test.mjs test/s3-s6-migrations.test.mjs test/asset-v2-migration.test.mjs` | **18/18 PASS**（asset-v2 迁移 6 + p17-rit/v59 3 + s3-s6/v41–v43/迁移可重跑 9） |
| `governance/node_modules/.bin/tsc.cmd -p governance/tsconfig.json --noEmit`（等价 `cd governance; tsc -p tsconfig.json --noEmit`） | **PASS**（0 错误） |
| `git diff --check` | **PASS**（无输出） |
| Docker PG16 / 外部 PG16 | **NOT RUN**（本机无可用 Docker daemon / PG16） |
| `npm run test:ui`（浏览器/Chrome） | **NOT RUN**（本卡只跑后端/DB 回归） |
| 完整并发 `npm test`（全量） | **NOT RUN**（与 P0-05/P0-06/RUN/B 证据同一环境限制；已执行本卡要求定向/回归集合全部通过） |

> 说明：`p1-mkt-subscription`/`p1-mkt-application` 等测试首次组合运行时因本地 Windows 沙箱 `governance/` 目录不可写导致 embedded PG 初始化失败，已按上述 `*_PGDATA_DIR` 覆盖后复跑通过；失败发生于测试环境初始化而非断言差异。所有 `.pgdata-test-*` 测试产物已清理，不进入提交。

## 6. 未覆盖 / 保留项

- **真实 RIT/QMS/ERP 工具门端到端**：本 PR 集成测试用真实 `revokeGrant` + `recordToolDecision` 写入真实 `authorization_decisions` 证据行 + 真实 B 消费入口 + 真实 RUN helper；真实 ERP/QMS 工具门的新 DENY 路径已由 PR #151 测试覆盖；真实 RIT 签名 + 真实 HTTP 端到端在联合 LAB/ACX-B-M3 验收，本卡 **NOT RUN**。
- **外部/Docker PostgreSQL 16**、**UI 浏览器专项**、**完整 `npm test`**：**NOT RUN**（原因见 §5）。
- **生产配置/开关**（`AUTHZ_PEP_MODE`/`MARKET_*`/`LEASE_ENFORCEMENT`/`RUNTIME_IDENTITY_MODE`）、生产部署、生产回滚、迁移 v81/v82：未触碰；**不构成 M3 或生产准入**。
- **PR 合并门**：PR-C 独立 PR；合并前需独立 QA + Owner 批准 + 联合 LAB 复核（AC-M3 §2.1/§2.4）；本 PR **不合并**。
- 未更新 B/RUN 契约文本（只新增 C 契约与证据；B/RUN 文件零改动）。

## 7. 回滚

- 无新迁移/无开关/无生产部署；本 PR 不单独回退「移除旧级联」：按 AC-M3 §2.4 / §4.1 B8，若需回退须与 `GAPC-P0-05`/`GAPC-P0-07` 整段一起退回，全程失败关闭（不得留下「既不停会话也无 Decision」窗口；不恢复无 Decision 放行）。
- 回滚不含 DROP、不含改写历史 TaskRun、不改旧 Digest、不 force-push；审计/历史行保留不删除；本卡未执行任何生产回滚。
