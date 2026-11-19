# Task Completion Report：TC-RUN-03（结果投递闸门 + ReviewHold）

- 状态：实现完成（自测通过），**待 QA 独立验收 / Manager 集成验收**
- 日期：2026-11-13（Asia/Shanghai）
- 主责：RUN（Full-stack Developer Agent）
- Task Order：`.tasks/review/EAAGP-004-v2/T4-RUN-03-task-order.md`（Human 已批准 2026-11-13）
- 依据：C2、H-1、H-13、D3、C3
- 实现说明：[docs/task-run-review-gate.md](../../../docs/task-run-review-gate.md)
- 未 commit / 未 push（按任务约束）

---

## 1. 做了什么

### 1.1 依赖核对结论（SEC PDP）

任务要求先确认 SEC 的复核 PDP 判定接口是否可用：

| 核对项 | 结论 |
|---|---|
| `governance/src/sec-resource-revocation.ts` | 只实现**资源吊销**双人复核（REQUESTED/APPROVED/REJECTED/break-glass/post-review），无结果投递风险判定 |
| 仓库内 `reviewHint` / `riskClass` / `reviewThreshold` 服务端判定 | **不存在**（`asset-production.ts` 仅把 ToolRegistry 的 `riskClass` 透传到 Release 证据） |
| 结果 | 依赖缺口成立。按"需补齐"处理：新增 `result-delivery-pdp.ts` 作为**最小、纯函数、可整体替换**的结果投递 PDP；未修改 SEC 既有文件，未伪造 SEC 权威接口 |

### 1.2 交付物

| 文件 | 类型 | 说明 |
|---|---|---|
| `governance/db/migration-v31-review-hold.sql` | Migration（新增） | `task_run` 复核/投递/终止投影；`policy_lease.task_run_id`；`review_gate` / `review_task` / `review_hold` / `task_run_output_delivery` 四张表与约束 |
| `governance/db/migrations.mjs` | Migration 顺序 | 追加 `migration-v31-review-hold.sql`（排在 SEC 迁移之后） |
| `governance/src/task-run-state.ts` | 状态机（新增） | C3 8 态接入、合法流转表、终止原因白名单、槽位占用口径 |
| `governance/src/result-delivery-pdp.ts` | PDP（新增） | 结果投递风险判定 + `payloadHash`/`capabilityDigest` 计算 |
| `governance/src/task-run-review.ts` | Service + API（新增） | 结果投递闸门、ReviewGate/ReviewTask/ReviewHold、复核决策、approve 后按 payloadHash exactly-once 投递、驳回/订阅停止终止链、复核视图/队列/终止 API |
| `governance/src/fleet-v1.ts` | 接入（修改） | 状态机改用共享表；TaskRun 创建接受并冻结 `outputTarget`；派发容量槽位判定（默认不限，既有行为不变）；`/complete` 禁止绕道投递 |
| `governance/src/lease-v1.ts` | 接入（修改） | 租约支持绑定 `taskRunId`（复核挂起时按运行精确释放） |
| `governance/src/index.ts` | 注册（修改） | 挂载 `registerTaskRunReview` |
| `node-agent/node-agent.mjs` | 节点接入（修改） | 有 `output_target` 的运行改走 `POST /task-runs/{id}/result`（闸门）；无输出目标保持原 `/complete` 语义 |
| `governance/test/task-run-review.test.mjs` | 自动化测试（新增） | 11 个用例，真实 PostgreSQL |
| `docs/task-run-review-gate.md`、`docs/README.md` | 文档（新增/索引） | 语义、PDP 规则、数据模型、状态机、API、配置、NOT RUN |

### 1.3 关键实现语义

- **复核前零投递**：提交结果 → PDP 判定 → 高危时只写闸门/复核/持有记录，`task_run_output_delivery` 为空；带 `outputTarget` 的运行调 `/complete` 返回 409 `RESULT_DELIVERY_REQUIRED`。
- **释放槽位与租约（H-1=A）**：`TaskRun → AWAITING_REVIEW`（不占槽位）；`policy_lease` 按 `task_run_id` 置 `revoked=true`（不 bump `revocationEpoch`）；`review_hold` 记录 `released_slot/released_lease/released_lease_ids/workload_snapshot`。释放后同实例其它运行可重新派发（`TASK_RUN_MAX_CONCURRENT_PER_INSTANCE=1` 下验证）。
- **通过后按 payloadHash 投递**：`payloadHash = sha256(canonical{tenantId, taskRunId, outputTarget, riskClass, payload})`，同时作为投递幂等 `effect_key`（唯一索引）。重复 approve 返回 409 且不产生第二条投递；`expectedPayloadHash` 不符 409。
- **驳回/停止终止链（D3 / C-1）**：驳回走 `AWAITING_REVIEW → TERMINATED(reason=REVIEW_REJECTED)`（复核结论直达边）；订阅停止等外部事件走 `AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED`，`ReviewTask=CANCELLED`（不伪造复核人驳回），`termination.chain` 落证据。复核超期 → `ReviewTask/Gate=EXPIRED → TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)`，**不自动通过**。
- **人工终止原因白名单（D2）**：`MANUAL`/`SAFETY_POLICY` 之外 400 `TERMINATION_REASON_NOT_ALLOWED`。
- **审计事件**：`REVIEW_GATE_OPENED`/`REVIEW_APPROVED`/`REVIEW_REJECTED`/`REVIEW_GATE_EXPIRED`/`REVIEW_GATE_VOIDED`/`OUTPUT_DELIVERED`/`TERMINATED` 经 Outbox 与业务写入同事务落库。

### 1.4 明确未做（范围外）

- 一期**不做工具调用前闸门**（H-13 → 二期独立立项）；本实现不在工具调用前挂起。
- **不改 ACP**。
- 不修改契约/PD 设计稿/其他模块；不 commit / push。

---

## 2. 测试结果

全部使用真实 PostgreSQL（`embedded-postgres`，测试实例，端口 55461），无生产资源、无外部系统调用。

| 套件 | 命令 | 结果 |
|---|---|---|
| 新增 TC-RUN-03 用例 | `node --import tsx --test test/task-run-review.test.mjs` | **11/11 PASS** |
| governance 全量回归 | `node --import tsx --test test/*.test.mjs` | **97/97 PASS，0 fail** |
| TypeScript | `node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit` | **exit 0** |
| node-agent 回归 | `node --test test/*.test.mjs` | **33/33 PASS** |
| node-agent 语法 | `node --check node-agent.mjs` | **exit 0** |

新增用例与验收对照：

| 验收项（Task Order） | 对应用例 |
|---|---|
| 复核前无任何结果投递入口 | `high-risk result is held before delivery…`（台账 0 条、`/complete` 409、重复提交幂等） |
| 释放槽位后可重新调度 | `released slot is reschedulable…`（容量=1 下先阻塞、挂起后放行；`activeRuns 1→0`） |
| 通过后按 payloadHash 投递 | `approval delivers exactly once under the frozen payloadHash…`（错误 hash 409；通过后 COMPLETED；重复 approve 不二次投递） |
| 驳回进终止链 | `rejection terminates the run through the review verdict edge…`（TERMINATED / REVIEW_REJECTED / 0 投递） |
| 订阅停止进终止链（D3） | `subscription stop during review cancels the review task…`（ReviewTask CANCELLED、Gate VOID、终止链完整） |
| 复核超时不自动通过 | `review expiry never auto-approves…`（410、EXPIRED、TERMINATED） |
| 人工终止原因白名单 | `human termination reason whitelist…` |
| PDP 判定 | `PDP: low-risk internal result is not gated…`（含未知目标 fail-safe） |
| 状态机边 | `C3 state table…`（无 `AWAITING_REVIEW → COMPLETED` 直达） |
| 低危直接投递 | `low-risk internal result completes immediately…` |

### 证据路径（本机，`.runtime/` 已被 `.gitignore` 忽略）

- `.runtime/t4-run-03-review-gate-test.log`
- `.runtime/t4-run-03-governance-full-test.log`
- `.runtime/t4-run-03-tsc.log`
- `.runtime/t4-run-03-node-agent-test.log`

> 证据为**本机实跑日志**，不随仓库提交；QA 复跑命令见上表。

---

## 3. NOT RUN / 未覆盖（如实保留）

| # | 项 | 原因 / 影响 |
|---|---|---|
| 1 | 真实外部投递适配器（webhook / KB 写入 / 连接器） | 本期只写**受治理的幂等投递台账**（`adapter=journal`），**未对任何外部系统发起请求**；外部 sink 由 AUTO/连接器后续落地 |
| 2 | 复核超时的后台巡检任务 | 到期判定在复核决策入口执行（测试已覆盖）；未接入定时器/告警任务 |
| 3 | SLA 升级（ESCALATE）与跨资源恢复（`portable`） | 一期按"过期不生效"；未实现恢复门禁重判定 |
| 4 | RUNNING 状态的系统终止 | 仍由节点 SP 安全点链（TC-RUN-09）负责；本模块对 RUNNING 终止返回 409，不伪造 `TERMINATED` |
| 5 | 浏览器/真机链路 | 未执行 `npm run test:ui`；未在真实 DSH 节点上跑通"高危结果 → 复核 → 投递"端到端（仅治理 API + 单测级验证，node-agent 已改调用但未实跑 DSH 会话） |
| 6 | MKT 订阅停止的真实回调 | 以 `POST /task-runs/{id}/termination-request` 作为系统入口；跨域回调鉴权/契约由 MKT/SEC 签约后替换 |
| 7 | 生产环境 Migration 执行 | 仅测试实例执行；未在共享/生产库执行 |
| 8 | 测试 CA / 测试节点 | 本任务未涉及 mTLS 变更；用例使用测试 PostgreSQL 夹具 |

---

## 4. 风险与回滚

| 风险 | 说明 | 缓解 |
|---|---|---|
| 状态机新增状态影响旧消费者 | 旧状态保留，仅新增 `AWAITING_REVIEW/TERMINATION_*`；`/complete` 仅对带 `outputTarget` 的运行加闸门 | 默认无 `outputTarget` 的运行行为不变；合法流转表集中在 `task-run-state.ts` |
| 容量判定改变既有调度 | `TASK_RUN_MAX_CONCURRENT_PER_INSTANCE` 默认 `0`（不限制） | 不配置即保持既有行为 |
| 投递台账替代真实投递被误认为已外发 | 台账 `adapter=journal`，未见外部调用 | 文档与本报告均标注 NOT RUN；由投递层消费台账后再验收 |
| 依赖 SEC PDP 未定稿 | 判定规则为补充实现 | 纯函数可整体替换；阈值/策略版本可配 |

**回滚方式**：本任务未 commit。回滚 = 丢弃工作区改动（删除新增文件、还原 `fleet-v1.ts`/`lease-v1.ts`/`index.ts`/`migrations.mjs`/`node-agent.mjs`/`docs/README.md`）。Migration 为 additive（`ADD COLUMN IF NOT EXISTS` + `CREATE TABLE IF NOT EXISTS`），已执行环境可保留新表不影响旧链路。

---

## 5. 边界声明

- 改动范围：`governance/`（`db/`、`src/`、`test/`）、`node-agent/node-agent.mjs`、`docs/`（新增实现说明 + 索引一行）、本报告；未修改契约、PD 设计稿、SEC 既有实现、`bundles/`（PEP）、ACP。
- 未执行 `git commit` / `git push` / 合并 / 发布。
- 工作区中存在其它任务的历史未提交改动（如 `bundles/permission-pep/index.js`、`asset-production.ts` 等），**非本任务改动**，未触碰。
