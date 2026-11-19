# 任务卡验收记录（2026-11-13）

- 依据：`task-cards-2026-11-13.md` 各卡完成标准；`decision-log-2026-11-13.md` D-1～D-4
- 核对时间：2026-11-13 11:10–11:20（UTC+8），只读核对，未改动、暂存或提交任何文件
- 结论：**暂不整体验收**。31 张：通过 15，有条件通过 7，不通过 6，无证据 2，证据不足 1
- 测试：node-agent **33/33**；governance **86/86**（内嵌 PG）；`tsc --noEmit` **0**；语法检查 0；`assert-dsh-version` PASS（lock 与本机均为 0.2.2-rc.1）
- 注：PATH 默认 node 为 v16（微信开发者工具自带），测试需用 `C:\Program Files\nodejs\node.exe`（v24.19.0）

## 1. 逐卡结论

| 卡号 | 主责 | 结论 | 证据 / 问题 |
|---|---|---|---|
| TC-MGR-01 | Manager | 通过 | `decision-log.md` L136–143 §L H-12/H-13 CONFIRMED；`adopted-decisions.md` L97–98 |
| TC-RUN-01 | RUN | 通过 | `architect/immediate-termination.md` §4.4 DSH 机制映射（SP1–SP3、10s 宽限、30s 证据截止、ACP 切换条件） |
| TC-RUN-02 | RUN | 通过 | `p1-review-gate.md` §2.5 一期范围与二期前提 |
| TC-RUN-03 | RUN | **不通过** | 代码文件存在，但 `registerTaskRunReview` 未在 `index.ts` 注册；`fleet-v1.ts` 迁移表无 AWAITING_REVIEW，`/complete` 直达 COMPLETED；无测试 |
| TC-RUN-04 | RUN | 有条件通过 | `/pause`、`/paused` → 409 `PAUSE_NOT_SUPPORTED`；`pauseTask` 报错已改；迁移表无 PAUSED。残留：fleet-v1 L13–14、L68 路由正则仍含 pause/paused/resume |
| TC-RUN-05 | RUN | 有条件通过 | 每任务一进程（`rpcClients` 按 taskId），并行，300MB/任务、上限 16。**阻塞**：全局 `sensitiveContextActive`（L138/663/698）并行下会被其他任务清除，敏感上下文任务的 stderr 可能被打印 |
| TC-RUN-06 | RUN | 通过 | `pollCancellations` → `requestTaskCancel` → `setTaskStopFlag`（L603–620）；PEP 停止标志测试通过 |
| TC-RUN-07 | RUN | 通过 | `killProcessTree` 使用 `taskkill /T /F`，POSIX 递归；进程树测试通过 |
| TC-RUN-08 | RUN | 有条件通过 | 取消 → SP1 → 10s → shutdown → 10s → SP3 已接通并有测试。SP3 后节点上报 `cancelled`，契约 §4.4 要求 `TERMINATED_UNCERTAIN` + `escalatedToSp3`；治理侧仍为 CANCEL_REQUESTED→CANCELLED |
| TC-RUN-09 | RUN | 有条件通过 | 取消入口、并行、测试均有；遗留同 RUN-05、RUN-08；缺取消链路端到端测试 |
| TC-AUTO-01 | AUTO | **不通过** | 无派发键去重、TTL、重试分类、死信的代码与测试；`pd-auto/tc-auto-2026-11-13.md` 自述 proposed |
| TC-AUTO-02 | AUTO | 通过 | `p9-subscription-fields.md` §6.1、`automation-subscription-contract.md` §9.1 可重试清单 |
| TC-SEC-01 | SEC | 通过 | PEP 拒绝 schedule/tool-schedule/webhook；`dsh-trigger-guard.test.mjs` 通过并纳入 CI |
| TC-SEC-02 | SEC | 通过 | `migration-v31-sec-resource-revocation.sql` SoD 约束；`sec-resource-revocation.ts` R-05 202 REQUESTED；PG 测试通过 |
| TC-GW-01 | GW | 通过 | `gateway-policy.ts` + enforcement 测试；证据 18/18。证据文件版本号仍写 0.2.1-rc.3，需更新 |
| TC-GW-02 | GW | **无证据** | 2026-11-13 11:05 新建，未开工 |
| TC-FLT-01 | FLT | **不通过** | 无工具事件实时上报与落盘代码，仅设计认领 |
| TC-FLT-02 | FLT | **不通过** | 无取消发起人与原因落库；`/cancel` 不带 reason/actor |
| TC-MGR-02 | Manager | 通过 | 四项实测通过，不切 ACP（decision-log §4） |
| TC-ARC-01 | Architect | 通过（抽查） | 早前已核对 |
| TC-ARC-02 | Architect | 通过（抽查） | `module-impact-plans/mkt.md` L16、`implementation-slices.md` L67 `flt_pool` |
| TC-MGR-03 | Manager | 证据不足 | 仅见 `decision-log.md` L132 冲突记录，未找到解释注本身，请指出位置 |
| TC-MGR-04 | Manager | 有条件通过 | OQ-45 见 `p6-new-oq-and-renumber.md`；仍有 58 处 OQ-37 未逐处核对 |
| TC-PD-01 | 各 PD | 通过（沿用） | 已标完成，本轮未复查 |
| TC-PD-RUN-01 | RUN PD | 有条件通过 | 交互说明已去暂停、原因仅 MANUAL/SAFETY_POLICY；截图为 11-12 旧图，需重截 |
| TC-PD-RUN-02 | RUN PD | 有条件通过 | ReviewHold、无「成功」标签、「终止·未生效」均有；`wireframe.md` L64「复核期占槽」与 H-1 矛盾 |
| TC-PD-AUTO-01 | AUTO PD | 通过 | 删除 P01–P09，池仅徽标与深链 |
| TC-PD-MKT-01 | MKT PD | 通过 | `pd-mkt/02-wireframe.md` §10.1–10.5 |
| TC-PD-SEC-01 | SEC PD | 通过 | `pd-sec/13-...`、截图 25–27；整包仍 DRAFT |
| TC-PD-FLT-01 | FLT PD | 通过 | `pd-flt/entry-deeplink-catalog.md`，预留进程数与并发上限 |

## 2. 签字前必须解决

| # | 问题 | 主责 | 关联卡 |
|---|---|---|---|
| 1 | 全部改动未提交（HEAD 仍为 11-10 `b65b784`，新文件与测试未跟踪）；先过 QA 再分批提交 | Manager / 各模块 | 全部 |
| 2 | `permission-pep/index.js` 混有 SP1、SEC-01 与其他任务改动，`agent/status` 兜底注释与代码不符；拆分后独立提交 | RUN + SEC | RUN-06、SEC-01 |
| 3 | 结果投递闸门未接线：注册路由、`/complete` 经闸门、补测试 | RUN | RUN-03 |
| 4 | `sensitiveContextActive` 改为按任务记录 | RUN | RUN-05、RUN-09 |
| 5 | SP3 后状态口径：改为 `TERMINATED_UNCERTAIN`，或在 decision-log 记明「一期沿用 CANCELLED」 | RUN（Manager 定口径） | RUN-08 |
| 6 | 仅设计未实现，不得标完成 | AUTO / FLT / GW | AUTO-01、FLT-01、FLT-02、GW-02 |
| 7 | 小修：wireframe L64、GW-01 证据版本号、RUN 截图重截、任务卡文件状态与完成标记更新、MGR-03 解释注位置 | 各 PD / GW / Manager | 见上表 |

## 3. 复验方式

修复后按同一方法复验：语法检查、node-agent `node --test test/*.test.mjs`、governance `tsc --noEmit` 与 `node --import tsx --test test/*.test.mjs`，并逐卡对照完成标准。

## 4. 复验（2026-11-13 12:24–12:28，UTC+8）

- 核对时间：2026-11-13 12:24–12:28（UTC+8），只读复验，未改动、暂存或提交任何项目文件（本段仅追加本验收记录）
- 对照：§1–§3 为 11:10–11:20 快照；本轮同时对照 QA 报告 `qa/p1-reverification.md`（11:51–12:07，UTC+8）及其 `qa/evidence-p1/` 日志
- 结论：仍 **暂不整体验收**。表内 30 张：通过 18，有条件通过 7，不通过 3，无证据 1，证据不足 1（首轮文首写 31 张，表内实为 30；本轮按表内卡号计）
- 测试（项目 node `C:\Program Files\nodejs\node.exe` v24.19.0；内嵌 PG）：
  - node-agent `node --test test/*.test.mjs`：**38/38**（首轮 33/33；本轮新增取消/进程树等用例均过）
  - governance `node --import tsx --test test/*.test.mjs`：**100/100**（首轮 86/86）
  - `tsc --noEmit`：**exit 0**
  - 语法检查（`node --check` node-agent.mjs、permission-pep/index.js）：**0**
  - `assert-dsh-version`：**PASS**（lock=0.2.2-rc.1，upgradePolicy=EXACT_LOCK）
- Git：HEAD 仍为 `b65b784`（2026-11-10 09:57 +08），`b65b784..HEAD` 无新提交，工作树大量未跟踪/未暂存改动，无 staged
- 11:20 之后的主要新证据：`qa/p1-reverification.md`、`qa/run-gw-sec-acceptance.md`、`T4-RUN-03-completion-report.md`、`qa/evidence-p1/*`、`gw/TC-GW-01-evidence.md`（11:40 更新版本号）、`pd-run` 复核相关截图与设计稿（11:21–11:26）

### 4.1 状态有变化的卡

| 卡号 | 主责 | 首轮 | 本轮 | 证据 / 说明 |
|---|---|---|---|---|
| TC-RUN-03 | RUN | **不通过** | **通过** | `governance/src/index.ts` L45 导入、L130 `registerTaskRunReview(app, pool)` 已注册。`task-run-state.ts` L22–35、L40–41 含 `AWAITING_REVIEW`（`RUNNING → AWAITING_REVIEW`，复核结论直达 `TERMINATED`，外部终止走 `TERMINATION_REQUESTED` 链）。`fleet-v1.ts` L505–515：请求体带 `outputTarget` 返回 400 `RESULT_DELIVERY_VIA_GATE_REQUIRED`；库中已冻结 `output_target` 则 409 `RESULT_DELIVERY_REQUIRED`，须走 `POST /api/v1/task-runs/:id/result`；无输出目标才允许 `/complete` → `COMPLETED`。闸门路由在 `task-run-review.ts` L797–815。`node-agent.mjs` L726–729：有 `output_target` 改走 `/result`。测试 `governance/test/task-run-review.test.mjs` 11/11，已纳入全量 100/100（含「高危结果复核前不投递 / 通过后 exactly-once / 驳回不投递」等）。实现说明见 `T4-RUN-03-completion-report.md`；QA 亦记 TC-RUN-03 重放 PASS。 |
| TC-GW-01 | GW | 通过（证据版本号仍写 0.2.1-rc.3） | 通过（小修已闭环） | `gw/TC-GW-01-evidence.md` L38–40、L112 已改为 lock **0.2.2-rc.1**（文件 mtime 11:40） |

其余卡结论不变，见下方仍开放项；未再逐卡复述已通过且无争议的卡。

### 4.2 仍开放的阻塞 / 有条件项

| # | 问题 | 状态 | 主责 | 关联卡 |
|---|---|---|---|---|
| 1 | 全部改动仍未提交（HEAD=`b65b784`，无 staged） | 仍开放 | Manager / 各模块 | 全部 |
| 2 | `permission-pep/index.js` 隔离与注释 | **部分解决** | RUN + SEC | RUN-06、SEC-01 |
| 3 | 结果投递闸门未接线 | **已关闭**（见 §4.1 TC-RUN-03） | RUN | RUN-03 |
| 4 | 全局 `sensitiveContextActive`（`node-agent.mjs` L139 声明，L311 判断，L677 置位，L717 `finally` 清除）并行下仍可能被其他任务清掉，导致敏感上下文任务的 stderr 被打印 | 仍开放 | RUN | RUN-05、RUN-09 |
| 5 | SP3 后节点仍上报 `/cancelled`（`node-agent.mjs` L626 / L703 / L722），`close()` 的 SP3 返回值被丢弃（L715）；未见 `TERMINATED_UNCERTAIN` + `escalatedToSp3`。decision-log 亦未记「一期沿用 CANCELLED」 | 仍开放 | RUN（Manager 定口径） | RUN-08 |
| 6 | 仅设计未实现，不得标完成 | 仍开放 | AUTO / FLT / GW | AUTO-01、FLT-01、FLT-02、GW-02 |
| 7 | 小修残留 | 部分 | 各 PD / Manager | 见下 |
| 8 | QA P1-6：`process-tree.test.mjs`「CI 可用 fake SDK」在无 `config.env`、无 `dsh` 时曾 120s 超时（QA 11:51–12:07 FAIL） | 未隔离复跑，不能关闭 | RUN | RUN-09 |

**#2 细节**：`index.js` L114–116 注释已与 `agent/status` 兜底钩子一致（`activatedAgents` 保证只安装一次）。`bundles/permission-pep/cordis.patch.yml` 当前 L7 为 `guardWrites: true`，与 HEAD 一致（mtime 12:12:15）；QA 12:07 所见 `false` 已不在工作树。该文件仍同时含 SP1 停止标志与 SEC-01 触发器拒绝，且与其他模块改动一并未提交，合入时仍须拆分。

**#6 细节**：

- TC-AUTO-01：治理源码未见派发键去重、TTL、重试分类、死信实现（仅有通用 `idempotency-key`，与本卡无关）。仍 **不通过**。
- TC-FLT-01：未见工具事件实时上报与落盘实现。仍 **不通过**。
- TC-FLT-02：`fleet-v1.ts` L518 `/cancel` 仍只 `transitionTaskRun(..., 'CANCEL_REQUESTED')`，不接收 reason/actor。仍 **不通过**。
- TC-GW-02：`/gateway/egress/check` 与 `/mcp/check` 属 GW-01 控制面；`deploy/README-gateway-policy.md` 写明 egress 代理/防火墙、DNS 解析后 IP 校验、MCP 客户端强制接入 **未实现（NOT RUN）**。仍 **无证据**。

**#7 细节**：

- `pd-run/wireframe.md` L64 仍写「复核期占槽 H-1」，与 H-1（复核不占槽）矛盾。TC-PD-RUN-02 仍 **有条件通过**。
- 任务卡文件头 L5 仍为 `状态：DRAFT`。
- TC-MGR-03：解释注草稿见于 `architect/contract-rework/execution-pool-owner-fix.md` L569–572，但标注「待回写（需批准）」；decision-log / ADR 索引中仍未见正式入账的解释注。仍 **证据不足**。
- TC-MGR-04：仍未逐处核对 58 处 OQ-37，保持 **有条件通过**。
- TC-PD-RUN-01：复核相关截图已于 11:19–11:23 重截（如 `02-run-monitor-review.png`、`19–25` 复核队列/详情），其余多张仍为 11-12；保持 **有条件通过**。
- TC-RUN-04：`/pause`、`/paused` 仍 409；`fleet-v1.ts` L13–16 白名单仍含 `pauseTask`/`resumeTask`，L70 路由正则仍含 `pause|paused|resume`。保持 **有条件通过**。

### 4.3 QA 报告结论（对照，非本轮抽检替代）

`qa/p1-reverification.md`（11:51–12:07）总体为 **FAIL，不可合入**，但写明「P1 修复主体已基本闭环」。当时：governance 100/100、node-agent 38/38、tsc 0、TC-RUN-03 11/11 均为 PASS；GW P1-1/P1-2、SEC P1-3/P1-4、RUN P2-1 为 PASS。QA 当时阻断 2 项：(1) P1-6 fake DSH 注入（见上 #8）；(2) `cordis.patch.yml` `guardWrites:false`（本轮工作树已恢复为 `true`，见 #2）。本轮未在去掉 `config.env` / PATH 无 `dsh` 的隔离环境重跑 process-tree，故不宣布 P1-6 已关闭。

### 4.4 更新后合计

| 结论 | 首轮（表内） | 本轮 |
|---|---|---|
| 通过 | 17 | **18**（+ TC-RUN-03） |
| 有条件通过 | 7 | 7 |
| 不通过 | 4 | **3**（AUTO-01、FLT-01、FLT-02） |
| 无证据 | 1 | 1（GW-02） |
| 证据不足 | 1 | 1（MGR-03） |
| 合计 | 30 | 30 |

签字前仍须解决：#1 提交策略、#4 按任务记录敏感上下文、#5 SP3 状态口径、#6 四张未实现卡不得标完成，以及 #7 残留小修。#8 建议在无本机 `dsh` 的环境复跑后关闭。

## 5. QA 终验（2026-11-13，UTC+8）

QA 终验 PASS，可提交（代码级，无阻断项）。

测试结果：governance 118/118，node-agent 51/51，tsc 0 错误，fake DSH 隔离复跑 4/4。四卡 TC-AUTO-01、TC-FLT-01、TC-FLT-02、TC-GW-02 全部 PASS。

非阻断发现（记录，不阻塞提交）：

1. FLT→AUTO 的 tool_state 未自动接线（派发表需 INVOKED，无自动调用）；
2. AUTO 变更端点未按 tenant 过滤（若 automation-operator 为平台级角色则预期，需契约明确）；
3. /resume 已移出授权正则但仍注册（未认证可 404/409 枚举）；
4. git diff --check 既有文档 EOF 空行（非本轮）。

按方案拆分为 7 个提交已获授权并执行。提交哈希见本节完成后的仓库日志；拆分时 `permission-pep/index.js` 按 SP1 停止标志、SEC-01 禁止触发器、GW-02 MCP 强制接入三次入账，互不混入。未将 TC-SEC-02、skill-manifest 及其他并行任务的迁移与实现纳入本批提交。

本文件此节为验收记录追加，不覆盖既有第 1–4 节。

## 6. 终验后状态更新（2026-11-13 13:50，UTC+8）

- 性质：Manager 汇总，依据 §5 QA 终验（`../qa/final-acceptance.md`）、`decision-log-2026-11-13.md` §6 与本轮只读核对；**不替代独立 QA**，§1–§4 原文保留不改。
- 测试基线（7 个提交后全量）：governance **118/118**，node-agent **51/51**，`tsc --noEmit` **0**，`assert-dsh-version` PASS（0.2.2-rc.1）。
- 合计 30 张：**通过 28**，有条件通过 2（TC-MGR-04、TC-PD-RUN-01），不通过 0，无证据 0，证据不足 0。

| 卡号 | 主责 | §1 首轮 | 终验后 | 依据 / 残留 | 入库 |
|---|---|---|---|---|---|
| TC-MGR-01 | Manager | 通过 | 通过 | 不变 | `6a7b208` |
| TC-RUN-01 | RUN | 通过 | 通过 | 不变 | `6a7b208` |
| TC-RUN-02 | RUN | 通过 | 通过 | 不变 | `6a7b208` |
| TC-RUN-03 | RUN | 不通过 | **通过** | §4.1；QA 终验 TC-RUN-03 11/11 | `e7482dd` |
| TC-RUN-04 | RUN | 有条件通过 | **通过** | QA 终验 #7：WHITELIST/路由正则已无 pause/resume。残留：`/resume` 仍注册（QA 非阻断 #3） | `e6ddc93` |
| TC-RUN-05 | RUN | 有条件通过 | **通过** | QA 终验 #5：`sensitiveContextTasks` 按任务记录，残留 0 | `e6ddc93` |
| TC-RUN-06 | RUN | 通过 | 通过 | 不变 | `e6ddc93`、`1e0e1cf` |
| TC-RUN-07 | RUN | 通过 | 通过 | Windows 已测；Linux 分支 NOT RUN | `e6ddc93` |
| TC-RUN-08 | RUN | 有条件通过 | **通过** | decision-log §6：一期 SP3 沿用 `CANCELLED` | `e6ddc93` |
| TC-RUN-09 | RUN | 有条件通过 | **通过** | 取消链/并行测试入全量 51/51；fake DSH 隔离复跑 4/4（QA #6） | `e6ddc93` |
| TC-AUTO-01 | AUTO | 不通过 | **通过** | QA 终验 #1：8/8 + 探针 8 项。残留：FLT→AUTO tool_state 未自动接线、变更端点未按 tenant 过滤（非阻断 #1/#2） | `b0ff2b0` |
| TC-AUTO-02 | AUTO | 通过 | 通过 | 不变 | 既有文档 |
| TC-SEC-01 | SEC | 通过 | 通过 | 不变 | `1e0e1cf` |
| TC-SEC-02 | SEC | 通过 | 通过（**未入库**） | 代码与测试在工作树，未纳入本批提交；入库前须 QA 复验 | 未提交 |
| TC-GW-01 | GW | 通过 | 通过 | 证据版本号已改 0.2.2-rc.1（§4.1） | `d594e71` |
| TC-GW-02 | GW | 无证据 | **通过（代码与配置侧）** | QA 终验 #4；部署层代理/防火墙、真实 DNS rebinding、真实 DSH MCP 端到端 NOT RUN | `d594e71` |
| TC-FLT-01 | FLT | 不通过 | **通过** | QA 终验 #2 | `690b952` |
| TC-FLT-02 | FLT | 不通过 | **通过** | QA 终验 #3（测试 CA mTLS 5/5）；企业 CA NOT RUN | `690b952` |
| TC-MGR-02 | Manager | 通过 | 通过 | 不变 | `6a7b208` |
| TC-ARC-01 | Architect | 通过（抽查） | 通过（抽查） | 不变 | `6a7b208` |
| TC-ARC-02 | Architect | 通过（抽查） | 通过（抽查） | 不变 | `6a7b208` |
| TC-MGR-03 | Manager | 证据不足 | **通过** | `docs/adr/0007-automation-scheduling-module.md` L33「解释注」；decision-log §6 | `6a7b208` |
| TC-MGR-04 | Manager | 有条件通过 | 有条件通过 | 卡标 L112/L148→OQ-45；`open-questions.md` 仍有重复编号行（OQ-25、27、36、38、39、40、41 各出现两次），未逐处核对 | `6a7b208` |
| TC-PD-01 | 各 PD | 通过（沿用） | 通过（沿用） | 本轮未复查 | `6a7b208` |
| TC-PD-RUN-01 | RUN PD | 有条件通过 | 有条件通过 | 复核相关截图已于 11-13 重截；01、03–06、08–10、12–18、26–35 仍为 11-12 版本，未确认是否需重截 | `6a7b208` |
| TC-PD-RUN-02 | RUN PD | 有条件通过 | **通过** | `pd-run/wireframe.md` L64 已改为「复核期**释放槽位** H-1」 | `6a7b208` |
| TC-PD-AUTO-01 | AUTO PD | 通过 | 通过 | 不变 | `6a7b208` |
| TC-PD-MKT-01 | MKT PD | 通过 | 通过 | 不变 | `6a7b208` |
| TC-PD-SEC-01 | SEC PD | 通过 | 通过 | 整包仍 DRAFT | `6a7b208` |
| TC-PD-FLT-01 | FLT PD | 通过 | 通过 | 不变 | `6a7b208` |

仍开放（不影响上表结论）：§5 的 4 项非阻断发现；NOT RUN 5 项（GW 部署层、真实 DNS rebinding、真实 DSH MCP 端到端、企业 CA mTLS、Linux 进程树）；push / PR 待 Human 授权。

本节为验收记录追加，不覆盖既有第 1–5 节。
