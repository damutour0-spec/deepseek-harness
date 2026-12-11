# 二轮联合校验：final-round 8 点 + 4 PD 返工逐项核对

- 文档状态：`proposed`（**校验结论，不是审批结论**）
- 日期：2026-11-12
- 主责：Architect Agent；流程负责人：Manager Agent
- 校验输入（均已全文或定向逐节阅读）：
  1. [adopted-decisions.md](../../../decisions/adopted-decisions.md)
  2. [consolidated-summary.md](../../../decisions/consolidated-summary.md)
  3. [final-round/README.md](../final-round/README.md)（§4 的 8 点校验清单）
  4. 四个 PD 返工响应：[pd-mkt/10-rework-response.md](../../../pd-mkt/10-rework-response.md)、[pd-flt/integration-context.md](../../../pd-flt/integration-context.md) §11、[pd-flt/functional-points.md](../../../pd-flt/functional-points.md)、[pd-run/README.md](../../../pd-run/README.md) §0、[pd-auto/README.md](../../../pd-auto/README.md)
  5. 各 PD 状态矩阵/交接：[pd-mkt/05-ui-state-matrix.md](../../../pd-mkt/05-ui-state-matrix.md)、[pd-mkt/06-design-handoff.md](../../../pd-mkt/06-design-handoff.md)、[pd-auto/04-ui-state-matrix.md](../../../pd-auto/04-ui-state-matrix.md)、[pd-auto/06-design-handoff.md](../../../pd-auto/06-design-handoff.md)、[pd-run/ui-state-matrix.md](../../../pd-run/ui-state-matrix.md)、[pd-run/design-handoff.md](../../../pd-run/design-handoff.md)、[pd-flt/ui-state-matrix.md](../../../pd-flt/ui-state-matrix.md)、[pd-flt/design-handoff.md](../../../pd-flt/design-handoff.md)
  6. 契约侧：P1～P11 + S（`../final-round/*`）、B7/B8（`../b4-b7-b8/*`）、[integration-of-f37-f38.md](../b4-b7-b8/integration-of-f37-f38.md)
- 边界：只读校验 + 只写本目录；未应用任何补丁、未改任何契约本体/PD/注册表/ADR；未 commit/push；未伪造确认。

> 术语：**PASS** = 一致且可验收；**PARTIAL** = 方向一致但有明确缺口；**FAIL** = 冲突/未落实/不可验收。

---

## 0. 总览

| # | 校验点（final-round README §4） | 结论 | 一句话 |
|---|---|---|---|
| 1 | P1 闸门 ↔ P3 状态图边；方案 A 是否被 AUTO/RUN 接受 | **FAIL** | 契约内部有 STOPPED 边双出口；方案 A 未被任何 PD 接受，`ReviewHold` 零引用 |
| 2 | `dispatchKey` 不含 revision 是否被 AUTO 接受；`market_dispatch_attempt` 与 G3 一致 | **FAIL** | AUTO 明写"重试/重放 → 新 dispatchKey"，与 P2 和 G3 双冲突；attempt/lineage 字段零引用 |
| 3 | `TERMINATED_PARTIAL` 是否已无残留引用 | **FAIL** | 16 个文件仍按状态使用（PD 10 + 契约/架构 6）；RUN 的 grace 语义与 P3 相反 |
| 4 | Event 无 Lease 的证据链是否被 RUN/SEC 接受 | **PARTIAL**（契约 PASS / 消费侧 FAIL） | P4 证据链完整；RUN 仍标 N7 待决、SEC 包仍是"RUN/GW/DSH"、T4 未回写 |
| 5 | P5 方案 A 是否被 SEC 注册表接受；`mkt.revocation.read→sec.revocation.read` | **FAIL（未发生）** | SEC 注册表零改动、SEC 本轮未出会签意见；PD-SEC 仍用 `mkt.revocation.read`；RUN 的 `run.*` 集合与 P5 不一致 |
| 6 | OQ 旧号（含 b4-b7-b8）是否全部改净 | **FAIL** | 契约本体 3 处待应用补丁 + `decision-log`（CONFIRMED 记录）旧号 + `docs/adr/0012` L27 + `adr-drafts` 3 处；P6 一处错指 |
| 7 | S-A 单 source 解释 / S-B 快照只判 PASS / R-05 202 与 `FLT_*` 映射 | **PARTIAL** | S-A 解释自相矛盾（90d 双信任窗口）；S-B 条件可实现但缺签名载体与吊销广播持久化；R-05 202 未落 PD，新码未入错误码表 |
| 8 | 补丁所有权矩阵无冲突 | **PARTIAL** | `integration-of-f37-f38` 两处补丁号错引、`trust-root-contract` 行错指目标文件、矩阵漏 `sec-read-models.md`、`§5 独占` 不成立 |

**结论**：8 点中 **5 FAIL / 3 PARTIAL**（0 项完整 PASS）；详见 §1。**另核 A1-A6/B1-B2/C1-C3/D1-D3/E1-E2/F1-F2/G1-G6 + N1-N12**：MKT 基本落实（4 项缺口）、AUTO 落实 6 项（4 项冲突）、RUN 落实 8 项（5 项待决/冲突）、FLT **B7/B8/B5 三项"冻结前必须"未落**。详见 §2。

---

## 1. 八点校验

### 1.1 第 1 点：P1 闸门 ↔ P3 状态图；方案 A

**结论：FAIL**

#### (a) 契约内部：P1 与 P3 的 `AWAITING_REVIEW` 进出边

一致的部分（PASS）：

| 边 | P1 | P3 | 一致 |
|---|---|---|---|
| `RUNNING → AWAITING_REVIEW`（首个外部副作用/投递前） | §2.4、P-RG-01 | §2.2 L128 | ✅ |
| `AWAITING_REVIEW → RUNNING`（通过后恢复） | §2.4、§4 | §2.2 L129 | ✅ |
| `AWAITING_REVIEW → TERMINATED`（驳回/超时未生效） | §7 L234–235 | §2.2 L130 | ✅ |
| `AWAITING_REVIEW → TERMINATION_REQUESTED`（资源安全失败，终止链优先） | §7 L232 | §2.2 L131 | ✅ |
| `partial` 为标记、挂起不是终止 | §3 注 | §2.2 L148 | ✅ |

不一致的部分（FAIL）：

1. **`订阅 STOPPED` 的出口双写且互相矛盾**：
   - P1 §7 表："订阅 `STOPPED`/`EXPIRED`/撤销 → **进入终止链**；终态'终止·未生效'（`reason=SUBSCRIPTION_STOPPED`）"；
   - P3 §2.2 同时给出 `AWAITING_REVIEW --> TERMINATED`（注释含"订阅停止"）与 `AWAITING_REVIEW --> TERMINATION_REQUESTED`（注释含"撤权/**停用**"）；
   - P1 §2.4 自己也写 `AWAITING_REVIEW → TERMINATED`（"驳回/超时未生效/订阅停止"），与 P1 §7"进入终止链"不一致。
   - **后果**：RUN 拿到两套边，实现必然分叉；D3 要求"进终止链"还是"直达终态"没有唯一答案。
2. **`EXPIRED` 指向对象不明**：P1 §7 "资源时效性过期 → 保持 `AWAITING_REVIEW` 直到 `reviewMaxHold` → `EXPIRED`"。P3 §2.2 的 TaskRun 只有 **8 个状态**（`RUNNING/AWAITING_REVIEW/TERMINATION_REQUESTED/TERMINATING/TERMINATED/TERMINATED_UNCERTAIN/COMPLETED/FAILED`），无 `EXPIRED`。若按 P1 字面实现，会新增第 9 个 TaskRun 状态，直接违反 P3 §2.2 与 §5.1。
   - 需改写为："gate.status→`EXPIRED`，**TaskRun 仍为 `AWAITING_REVIEW`**，再由闸门按 §7 进入 `TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)`"。
3. **恢复是否新 `attemptNo`：P1 与 P2 冲突**：
   - P1 §4 步骤 4："**重新派发（新 `attemptNo`，同 `dispatchKey`/lineage**；不热切换 revision）"；
   - P2 §3.4 表："复核后恢复 | —（不是新 attempt 语义外的独立键） | **同 attempt 内恢复** | 创建时绑定的修订 | 同 key"；
   - 若按 P1 新建 attempt，则 `market_dispatch_attempt` 会出现同一 `dispatch_key` 下的"恢复 attempt"，与 P2 "`attemptNo` 只由 RETRY/REPLAY 递增"冲突，并让"复核恢复不算重试"的审计口径失效。

#### (b) 方案 A（释放槽位/Lease + ReviewHold）是否被 AUTO/RUN 接受

**结论：未被接受，PD 侧零引用。**

证据（可复现：对 pd-* 目录 grep `ReviewHold|lineageId|attemptKey|market_dispatch_attempt` → **全部 0 命中**）：

| PD | 现状 | 位置 |
|---|---|---|
| RUN | 标"复核期是否占槽/Lease（N6）待 Architect"；wireframe 明写"复核期占槽 N6"，即**默认占槽**，与方案 A 相反 | [pd-run/README.md](../../../pd-run/README.md) §5 OQ-PDRUN-13；[ui-state-matrix.md](../../../pd-run/ui-state-matrix.md) L110；[wireframe.md](../../../pd-run/wireframe.md) L64/L157；[high-fidelity-ui.md](../../../pd-run/high-fidelity-ui.md) L99 |
| AUTO | 已删除复核页面（A4），对"复核占槽"不再表态；P1 §5.1 引用的"AUTO 建议释放槽位"只存在于 `decisions/auto-response.md`，**最新返工包未确认** | [pd-auto/README.md](../../../pd-auto/README.md) §1/§5 |
| MKT | "N6 只读展示，不推断" | [pd-mkt/08-open-questions-and-not-run.md](../../../pd-mkt/08-open-questions-and-not-run.md) L34 |

**判定**：P1 方案 A 只是契约推荐；AUTO/RUN **既未接受、也未反对为占槽**，RUN 现有文案偏向"占槽"。N6 未拍板前，P1 §3 步骤 4/§4 步骤 5/§5.2 A-1～A-7 均无 PD 承接 → 复核期容量、SLA、`REVIEW_BACKLOG_FULL` 的 UI 无处落地。

**关联**：P11 §6 验收 7"池 PAUSED/CLOSED 时 `AWAITING_REVIEW` 的 gate 仍可审批与恢复"依赖 P1 方案 A 的"释放 + 重占"；若 Human 选 B（占槽），P11 该条需同步改。

---

### 1.2 第 2 点：`dispatchKey` 不含 revision；`market_dispatch_attempt`

**结论：FAIL**

P2 的口径（[p2-subscription-revision.md](../final-round/p2-subscription-revision.md) §3.1/§3.4）：

- `dispatchKey = digest({subscriptionId, triggerType, dedupKey, bucket})`，**不含 revision**；
- 首次 `DISPATCH` attemptNo=1；`RETRY`/`REPLAY` **同 dispatchKey**、attemptNo+1、使用当前 ACTIVE revision；
- 新表 `market_dispatch_attempt`（PK `attemptKey=digest(lineageId, dispatchKey, attemptNo, runKind)`）、`lineageId=subscriptionId`。

AUTO 的实际设计（[pd-auto/04-ui-state-matrix.md](../../../pd-auto/04-ui-state-matrix.md) §5、[06-design-handoff.md](../../../pd-auto/06-design-handoff.md) §6）：

| 操作 | AUTO 写的语义 | P2/G3 要求 | 冲突 |
|---|---|---|---|
| 重试 | "**新 dispatchKey（父谱系）** + 新 TaskRun" | 同 dispatchKey，attemptNo+1 | ✅ 冲突 |
| 死信重放 | "**新 dispatchKey**，保留原 eventId/谱系；新 TaskRun" | **同 dispatchKey**（G3 原文"重放 → 保留原 dispatchKey/eventId"；P2 §3.4） | ✅ 冲突 |
| 取消排队 | `CANCELLED`，无 TaskRun | 一致 | — |
| 切换点防重复派发 | 未表达（列表 H-27 "dispatchKey 谱系与切换点 … 待 Architect"） | P2 §3.3 事务 + 不含 revision | 未落地 |

进一步：

- `lineageId` / `attemptKey` / `market_dispatch_attempt` 在 4 个 PD 包中 **0 引用**（grep 证据，见 §4.1）；
- AUTO 的 `DispatchRecord` 把 `subscriptionRevision` 当派发记录字段（06 §2.1 L33），P2 §3.2 明确 dispatch 表**不存 revision 作为权威**（仅 `subscription_revision_first` 历史注记），权威在 attempt 表 → 字段语义需对齐；
- AUTO 的 `lineage{parent,reason,originalEventId,revisionFrom,revisionTo}`（06 §2.1 L47）是新造结构，与 P2 的 `lineageId=subscriptionId` + `attempt_no` + `run_kind` 不一一映射 → 重试/重放的审计无法按 P2 验收 7（"保留原 dispatchKey、attemptNo+1、使用当前 ACTIVE revision"）通过。

**结论**：AUTO **未接受** P2；且 AUTO 的重放语义同时违反 **G3（已采纳）**，不只是与 P2 不一致。需 AUTO 定点返工（见 `remaining-blockers.md` §5.2）。

---

### 1.3 第 3 点：`TERMINATED_PARTIAL` 残留

**结论：FAIL**

P3 定稿（[p3-attestation-and-state.md](../final-round/p3-attestation-and-state.md) §2.2 L147–151、§5.1"状态枚举：实现中不存在 `TERMINATED_PARTIAL`"、P-AX-05 L291"超 grace → 自动 SP3 → `TERMINATED_UNCERTAIN`，**不是** `TERMINATED_PARTIAL`"）。

残留清单（全库检索 `TERMINATED_PARTIAL`：**24 个文件出现、92 行**；其中 **16 个文件仍把它当状态**）：

**A. PD 包（当作状态，必须改）**

| 文件 | 行 | 性质 |
|---|---|---|
| [pd-run/README.md](../../../pd-run/README.md) | 17 | "`TERMINATED_PARTIAL` 仅 grace" |
| [pd-run/design-handoff.md](../../../pd-run/design-handoff.md) | 69、171、185 | `status` 枚举包含它；"PARTIAL = TERMINATED_PARTIAL" |
| [pd-run/ui-state-matrix.md](../../../pd-run/ui-state-matrix.md) | 12、14、96、109、142 | B-PG 业务状态、第 14 行"仅 grace 超时" |
| [pd-run/information-architecture.md](../../../pd-run/information-architecture.md) | 40、99、140、174、212、213 | 终止链与列表状态 |
| [pd-run/interaction-spec.md](../../../pd-run/interaction-spec.md) | 15、89、108、147、150 | 状态映射 |
| [pd-run/wireframe.md](../../../pd-run/wireframe.md) | 160、295、299、357、428 | 状态表与 term.0008 样例 |
| [pd-run/high-fidelity-ui.md](../../../pd-run/high-fidelity-ui.md) | 50、61、92、120 | 截图说明 |
| [pd-mkt/05-ui-state-matrix.md](../../../pd-mkt/05-ui-state-matrix.md) | 16、**104** | 第 104 行自相矛盾："已终止 · partial … partial 是标记不是状态" |
| [pd-sec/05-ui-state-matrix.md](../../../pd-sec/05-ui-state-matrix.md) | 48 | 旧包，未更新 |
| [pd-sec/11-business-flows.md](../../../pd-sec/11-business-flows.md) | 135 | 旧包，未更新 |

**B. 契约/架构本体（预期由补丁修，但需确认覆盖）**

| 文件 | 行 | 覆盖补丁 | 状态 |
|---|---|---|---|
| `../immediate-termination.md` | 62、67、83、117、193、211 | P-AX-03/04/05/06 | 未应用（预期） |
| `../../../architect/adr-drafts.md` | 63、201、203 | **无** | ⚠️ 未覆盖 |
| `../../../architect/module-impact-plans/run.md` | 14 | **无** | ⚠️ 未覆盖 |
| `../../../architect/tech-solution-v1.2-changes.md` | 171 | **无** | ⚠️ 未覆盖 |
| `../sec-read-models.md` | **501** | **无（矩阵未列该文件）** | ⚠️ 未覆盖 |
| `../b4-b7-b8/attestation-expiry-semantics.md` | 112、184 | P3 只在 §1 注"若出现则改"，**未给这两处补丁** | ⚠️ 未覆盖 |

**额外语义冲突（比残留更严重）**：RUN 把"**grace 超时**"定义为 `TERMINATED_PARTIAL`，把"**超 grace 自动 SP3**"定义为 `TERMINATED_UNCERTAIN`（ui-state-matrix L96–97；README L17）。P3 的 grace 语义只有一个出口：**超 grace → 自动 SP3 → `TERMINATED_UNCERTAIN`**，且 `TERMINATED_PARTIAL` 不存在。RUN 因此把同一时间窗拆成两个状态，与 P3 直接矛盾。

**结论**：P3 验收 1（"实现中不存在 `TERMINATED_PARTIAL`"）当前不可达。即使应用 P-AX-03/04，仍有 4 个文件（`adr-drafts`、`module-impact-plans/run.md`、`tech-solution-v1.2-changes`、`sec-read-models`）与 B7 文档自身 2 处无补丁覆盖。

---

### 1.4 第 4 点：Event 无 Lease 的证据链

**结论：PARTIAL**（契约 PASS，消费侧 FAIL）

**契约侧 PASS**：P4（[p4-lease-authority.md](../final-round/p4-lease-authority.md)）给出了可验收的证据链：

| 失效场景 | 兜底机制 | 最大窗口 | 位置 |
|---|---|---|---|
| 订阅停用/租户停用 | `revocationEpoch` 推送 + 派发拒绝 + 终止链 | ≤推送延迟（建议 ≤5s）/ 离线 ≤45s | §3.2 |
| ToolGrant 过期/撤销 | ToolGrant TTL + 本地 PEP | ≤ ToolGrant TTL | §3.2 |
| 节点离线 | 心跳超时 → `UNREACHABLE` + Assignment 不接单 + `offlinePolicy` | ≤3×心跳（45s） | §3.2 |
| 资源安全失败 | P3 分类 → 立即终止 | ≤推送延迟 | §3.2 |
| 资源时效性过期 | 只阻断新任务 + `offlinePolicy` + ToolGrant TTL | 不以 Lease 计 | §3.2 + B7 |
| 调度器崩溃 | `dispatchLeaseMs` 重置 QUEUED（与执行 Lease 区分） | 配置值 | §3.2 注 |

同时 P4 把 T4-RUN AC-3 拆为"DELIV 产生（AC-4/AC-5）+ RUN 消费（AC-3 改写）"（§4.2），并明确"一个写入方/一个 epoch 生产者/不复制事实"（§2 边界），证据链闭环成立。

**消费侧 FAIL**：

| 消费方 | 现状 | 应然（P4） | 位置 |
|---|---|---|---|
| RUN | 仍把 N7 当未决："Event Lease | **N7 待 Architect**，不返回/不展示"；§5 表"Event TaskRun 是否有 Lease **无定义**" | 已决：**Event 一期无 Lease**，Event 行显示 `—（Event 无 SessionLease）` | [pd-run/design-handoff.md](../../../pd-run/design-handoff.md) §2.6 L109、§5 L203；[pd-run/README.md](../../../pd-run/README.md) §5 OQ-PDRUN-12 |
| RUN（页面权威） | 保留 RUN-07/08 两个 Lease 页面，标"最终去留待 Manager" | 页面权威 DELIV（DLV-C04），RUN 只在运行详情给只读摘要 | [pd-run/README.md](../../../pd-run/README.md) L54–55、OQ-PDRUN-11 |
| SEC | `Lease/ToolGrant/epoch/fencing | **RUN / GW / DSH**` | DELIV（写）/ RUN（读）/ FLT（校验） | [pd-sec/01-page-inventory-and-ia.md](../../../pd-sec/01-page-inventory-and-ia.md) L27、[pd-sec/06-design-handoff.md](../../../pd-sec/06-design-handoff.md) L210（均为 11:03 前旧包） |
| Task Order | T4-RUN 仍含"Lease 表与 API"、AC-3=Lease fail-closed | Manager W-3/W-4 未执行 | [T4-task-orders.md](../../../T4-task-orders.md) L211/L225 |

**判定**：证据链"建立"了，但 **RUN/SEC 尚未接受**，闭环缺 Manager 的 W-3/W-4/W-5 与 SEC 的会签。

---

### 1.5 第 5 点：P5 方案 A 被 SEC 注册表接受；`mkt.revocation.read` 收敛

**结论：FAIL（未发生）**

1. **SEC 注册表零改动**：P5 §8 与 S §8 均声明"未修改 SEC 注册表、未登记任何 Action"；`pd-sec/` 全部文件时间戳在 10:39–11:10 之间，**早于 final-round（14:13 起）**，本轮 SEC 未出任何返工/会签产物。因此"是否被 SEC 注册表接受"**没有证据**，只能是"未接受（未评审）"。
2. **方案 A（Action 不改名 + `owner` 元数据）仍待 Human**：P5 H-1～H-5 全部空白（[p5-object-authority.md](../final-round/p5-object-authority.md) §6）；`design-review-decision-table.md` 签批栏为空。P5 自己也写"在 Human 签批前，所有新增 Action 保持 `PROPOSED_NOT_REGISTERED`"。
3. **`mkt.revocation.read → sec.revocation.read` 未收敛**：
   - 契约侧：P5 §4.1 L93 仍是"建议改"；`joint-check-sec-flt.md` L650/L652 仍并列两套；H-4 待 Human。
   - PD 侧：`pd-sec/01` L41、`pd-sec/04` L85、`pd-sec/06` L23/L24 **仍用 `mkt.revocation.read`**；4 个返工 PD 包中 `sec.revocation.read` **0 引用**。
4. **PD 的 Action 集合与 P5 方案 A 不一致**（新发现，影响 SEC 注册表一次性登记）：

| 模块 | PD 使用的 Action（节选） | P5 一期清单/种子 | 冲突 |
|---|---|---|---|
| RUN | `run.run.control`、`run.review.read`、`run.review.decide`、`run.compensation.manage`、`run.lease.read`、`run.run.read`、`run.evidence.read`、`run.termination.read` | 仅新增 `run.termination.read`、`run.compensation.read`（+`sec.compensation.approve`）；复核沿用 `mkt.automation.review`（H-5"一期不拆"）；终止命令用 `mkt.session.terminate`/`mkt.automation.terminate` | **≥4 个 `run.*` 不在 P5 清单**；`run.review.decide` 与 P5 "不拆"相反 |
| MKT | `mkt.listing.create/update/submit/unlist`、`mkt.grant.manage`、`mkt.grant.request`、`mkt.task.start`、`mkt.pool.read` | 种子只有 `mkt.listing.review`、`mkt.grant.read/request/revoke/approve/bulk-revoke.request`、`mkt.catalog.read`、`mkt.task.start` | `mkt.listing.*`（除 review）、`mkt.grant.manage` 需补登记 |
| AUTO | `mkt.automation.dispatch.read/cancel/retry/replay` | 种子只有 `mkt.automation.*` 的 subscribe/approve/manage/read/trigger/terminate/review | 4 个 `dispatch.*` 需补登记 |
| FLT | `mkt.pool.read/manage`、`mkt.resource.read/manage`、`dsh.resource.*` | 一致 | ✅（但 S-E 的 `mkt.resource.suspend`/`revoke.request` 拆分未在 FLT 页面落地） |

**判定**：P5 方案 A 未被 SEC 接受（未评审），`revocation.read` 收敛未完成，且 P5"PD 只需加 `owner` 列"的影响判断与 PD 实际 Action 集合不符——**注册表登记前必须先做一次全模块 Action 盘点**。

---

### 1.6 第 6 点：OQ 旧号是否改净

**结论：FAIL**

**已改净的部分（PASS）**：

- 4 个返工 PD 包中 `OQ-37/38/43` **0 命中**；RUN 已把"离线/终止"改为 **OQ-46**（[pd-run/information-architecture.md](../../../pd-run/information-architecture.md) L190/L243；[pd-run/README.md](../../../pd-run/README.md) §5），并在 IA L243 注明"旧文档曾误写 OQ-38"。
- `b4-b7-b8/` 目录内仅剩 **1 处** `OQ-43`（[attestation-expiry-semantics.md](../b4-b7-b8/attestation-expiry-semantics.md) L272），已由 P-OQ-09 覆盖。

**未改净（FAIL）**：

| # | 位置 | 内容 | 覆盖情况 |
|---|---|---|---|
| 1 | `../immediate-termination.md` L233–235 | `OQ-37` 执行器取消、`OQ-38` 高风险离线、`OQ-43` 终止宽限（三处撞号） | P-OQ-07 已给补丁，**未应用**（预期） |
| 2 | `../../../architect/scheduling-and-capacity.md` L217 | `OQ-37 高风险专用资源池` | P-OQ-08 已给补丁，未应用 |
| 3 | `../b4-b7-b8/attestation-expiry-semantics.md` L272 | `Human（OQ-43）` | P-OQ-09 已给补丁，未应用 |
| 4 | **`../../../decision-log.md` L84/L109/L113/L114** | CONFIRMED 记录里列 `OQ-…/37/38/42/43`；L113 把 `OQ-36/39/40/41` 记为"Manager 已关闭"，**这四号在权威口径下均为 OPEN** | **P6 影响清单未列 decision-log 回写**（只在 §6 列"新增 OQ-50/51 条目"）→ 无补丁 |
| 5 | **`docs/adr/0012-immediate-termination.md` L27** | "时间窗需 `OQ-30/OQ-43` 决策"，此处 OQ-43 意指终止时间窗（权威 OQ-43=装载超时） | P6 边界声明"不改 `docs/adr`"，**未列处置方式**；这是 **accepted ADR** 内的错误引用 |
| 6 | `../../../architect/adr-drafts.md` L166/L208/L235 | `OQ-43`（装载超时与终止时间窗混用） | P6 未列 |
| 7 | `../b4-b7-b8/README.md` §4.1 H-D | P6 §6 称"引用 OQ-43 → 改为 OQ-50" | **错指**：该文件全库检索 `OQ-43` **0 处**；H-D 是"证明 TTL 默认值 12h"，与 OQ-43 无关 → P6 影响条目需删除/更正 |

**判定**：旧号在契约本体（待应用补丁）、`decision-log`（已确认记录）、accepted ADR 三处仍在；P6 的"改净"只覆盖了 3/6 个文件，且有一处错指。**Human 批准记录与 CONFIRMED 决策日志仍是旧号**，这正是 P6 §0-2 警告的"已批准决定挂错主题"风险。

---

### 1.7 第 7 点：S（S-A / S-B / R-05）

**结论：PARTIAL**

#### (a) S-A 单 source 的"旧证书在有效期内仍可验签"解释

契约文本（[s-sec-decisions.md](../final-round/s-sec-decisions.md) §1.1 L27）明确：

> "生效 source" = 允许签发新证书的 source。切换 source 后：旧 source 立即停止签发，旧锚置 `ROTATING` 且 `not_after ≤ 切换时点 + 90d`（已签发证书在 `notAfter` 前仍可验签，否则会瞬间全断），到期 `RETIRED`。不允许两个 source 同时处于可签发状态。

**问题（需 SEC/Human 拍板）**：

1. 该解释把"单 source"收窄为"**单签发源**"；**验签侧**将出现最长 **90 天的双 CA 同时受信窗口**，与 S-A 的原始理由（"同一租户双 CA 同时受信会使攻击面翻倍"）直接冲突；
2. 与 S-F 的 "新旧证书重叠 **7d**" 不自洽（90d vs 7d）；
3. 若攻击者持有旧 CA 签发的证书，切换后最长 90 天内仍可通过门禁 → 与"吊销/切换即失效"的安全预期不符。
   → 建议改为："旧锚 `ROTATING` 窗口 = **≤7d（与 overlap 一致）**，或明确列出'旧 CA 已吊销'与'旧证书过期'两条独立失效路径"，由 SEC 会签。

**接受状态**：SEC 未会签（S-1～S-6 全未决，[s-sec-decisions.md](../final-round/s-sec-decisions.md) §7；`pd-sec` 无对应产物）。→ **PARTIAL**。

#### (b) S-B 快照"只判 PASS"能否实现

**条件可实现**，但缺三个前提（当前均未定）：

| 前提 | 缺口 | 后果 |
|---|---|---|
| 快照需有**签名载体** | `TRUST_SNAPSHOT` purpose 是否新增 = S-1 **未决**（建议新增，否则"快照"退化为 HTTPS + TTL，无法证明由 SEC 签发） | 快照可被篡改/伪造，只判 PASS 失去意义 |
| 吊销**广播不可丢** | S §1.2 只写"广播推送（SSE/long-poll）为主"，未定义 outbox/epoch/断线补推/重连补偿 | "SEC 不可达 + 吊销未推送 + 快照 PASS 在 TTL 内"→ **放行已吊销对象**，违反 S §1.2 "不得用快照放行已吊销对象" |
| SEC 高可用 | S §1.2 已列为前提，但无 SLA/多副本/降级方案落地 | 兜底退化为 M2 的吊销传播窗口（S 自己也承认） |

→ 结论："只判 PASS"在**语义上可实现**（快照不带 FAIL 结论、过期即 UNKNOWN），但**安全性取决于广播的持久化与签名载体**；契约尚未给机制，需 SEC 出实现约束（建议：`revoke` 写入 `revocationEpoch` + outbox，快照带 `epochWatermark`；快照 epoch < 当前推送 epoch 时一律 UNKNOWN）。→ **PARTIAL**。

#### (c) R-05 202 与 `flt-read-apis` 的 `FLT_*` 码映射

**命名约定：一致 ✅**。P-S-14 新增 `FLT_DUAL_CONTROL_REQUIRED`/`FLT_SOD_VIOLATION`/`FLT_SECURITY_INCIDENT_REQUIRED`，与该文件既有 `FLT_*` 全前缀约定一致（[flt-read-apis-r09-r21.md](../flt-read-apis-r09-r21.md) L700–712 共 13 条均为 `FLT_`）。

**但存在 5 个缺口**：

1. **新错误码未入表**：P-S-14 只给响应体与 3 条规则，**未在 §错误码表（L700–712）追加这 3 行** → 文档自洽性/机读校验缺口；
2. §15.2 L654–656 **仍返回 `200 REVOKED`**（P-S-14 未应用）；
3. `pd-flt/design-handoff.md` L133 **仍写 `200 REVOKED`**，而 `pd-flt/functional-points.md` L185 验收写"202/REQUESTED + 双人复核" → **PD 包内部矛盾**；
4. `pd-flt/ui-state-matrix.md` §3 无 `REQUESTED`/双人复核/break-glass/事件号状态（S-C 未落地）；
5. P-S-15 把 **R-05 按钮文案**的 Owner 标为"SEC PD"，但 R-05 是 FLT/DSH 资源 API、页面 P08 属 FLT → Owner 标注错误，需改为 FLT PD。

---

### 1.8 第 8 点：补丁所有权矩阵

**结论：PARTIAL**

**成立的部分（PASS）**：

- `scheduling §2` 确由 P-RG-03 独占（`integration-of-f37-f38` §1 只占 §4.1/§4.2/§4.3/§5.1）；
- `execution-pool §3.2` 由 P37-02 负责、P11 只引用（不双补丁）；
- `automation-subscription §10 错误码表` 三段顺序（P-RV-06 → P-RG-06 → P-SB-06）在三份文件中表述一致；
- `automation-subscription §3.1`：**经原文核对**，P-RV-02 锚点 `idempotencyKey/revision`（契约 L90–91）、P-SB-02 锚点 `approval/requestedBy`（L88–89），**不重叠** ✅；
- `execution-pool §8`：final-round 矩阵（P-AX-02 = P-B7-04）与 B7 自身定义一致 ✅。

**不成立/需修（FAIL 点）**：

| # | 冲突 | 证据 | 影响 |
|---|---|---|---|
| 1 | `integration-of-f37-f38.md` §1 L32 把 `execution-pool §8 表` 记为 **P-B7-01/02** | B7 自身定义 §8 = **P-B7-04**（`attestation-expiry-semantics.md` L215），P-B7-01/02 = immediate-termination §2 | 若按 integration 应用，会漏 §8 的拆分类补丁或与 P-AX-02 叠加 |
| 2 | 同文件 L33/L48/L522 把 `execution-pool §4.4` 记为 **P-B8-03** | B8 自身定义 §4.4 = **P-B8-07**（`trust-root-contract.md` L412/L419）；P-B8-03 = sec-read-models §8.2 规则 | P-SE-03"取代 P-B8-07"的对象在 integration 侧对不上 → 可能双补丁 |
| 3 | final-round 矩阵 `trust-root-contract.md` 行写"取代 B8 的 **P-B8-01～05**" | 这五个补丁的目标文件是 **`sec-read-models.md` §8**，不是 trust-root-contract.md；S §2 替换的是 trust-root-contract 自身 §2/§3.1/§3.2/§3.3/§4.1/§4.3/§6.x/§11/§12 | 矩阵未列 `sec-read-models.md`（其 §8 仍需 B8+S 版补丁、L501 还有 `TERMINATED_PARTIAL`）→ **漏补丁** |
| 4 | 矩阵 `execution-pool §5 心跳 | P-LS-02 | 独占` | B7 `P-B7-03` 也改 §5（容量与证明行） | "独占"不成立；应拆为"§5 表 = P-B7-03；§5 心跳示例后 = P-LS-02" |
| 5 | P11 P-PQ-01"位置：第 7 条**之后**" | 但其"原文/替换为"实际是**替换第 7 条**；README 矩阵写"后者**替换**前者新增的第 7 条" | 位置描述自相矛盾，应用顺序易错 |
| 6 | 页面 ID 漂移未被矩阵覆盖 | MKT 返工后订阅详情 = **MKT-10**（[pd-mkt/10-rework-response.md](../../../pd-mkt/10-rework-response.md) §1.1），但 `adopted-decisions` A2/A4、P2 §5、P9 §7、P1 回写项、AUTO C02、FLT §11 仍引用 **MKT-11**；全库 `MKT-11` 共 **78 行 / 80 次匹配** | 嵌入组件的宿主页面无法确定性验收（RUN-02/MKT-11 槽位） |
| 7 | 矩阵未列 `decision-log.md`、`docs/adr/0012`、`adr-drafts.md` 的 OQ 回写 | 见 §1.6 | 已确认记录/ADR 保留错误编号 |

---

## 2. 4 PD × adopted-decisions 逐项落实

图例：✅ = 已落实且与契约一致；⚠️ = 部分/有冲突；❌ = 未落实；— = 不在该模块范围。

### 2.1 A1～A6

| 决策 | MKT | AUTO | RUN | FLT |
|---|---|---|---|---|
| **A1** 审批/授权归 SEC，MKT 保留发现/上架编辑/申请向导/我的申请/只读详情 | ✅（删 MKT-05/06/12、决策卡全移除，深链 SEC P05/P06/P01/P02/P12；10-rework §1/§3） | — | — | ✅（不建市场页，池深链 MKT；integration §11） |
| **A2** 订阅对象/页面归 MKT；AUTO 只读调度子区；运行期仅 `trigger.enabled`/暂停恢复 | ✅（MKT-10 AUTO 只读 Tab + 运控卡限制；10-rework §2） | ✅（C02 只读；06 §7.2） | — | ✅（池只引用 poolId） |
| **A3** 市场审计归 SEC，MKT 深链 | ✅（01 §2、06 §1、截图深链 `/audit/market`） | — | — | — |
| **A4** AUTO 只留队列/健康/G3；AUTO-P01～P09 删除 | ✅（深链） | ✅（2 页 + 抽屉 + 3 模态；README §1） | ✅（P18/P19 唯一页面） | ✅（不建 AUTO 池页） |
| **A5** Lease 页面归 DELIV，RUN 只读摘要，FLT 只读校验 | — | — | ⚠️（只读摘要 ✅，但保留 RUN-07/08 两页"待 Manager"；Event Lease 仍标 N7 待 Architect） | ❌（未见"心跳 `sessionLeases[]` 只读交叉校验"的设计落点；仅有 H-FLT-08 缺口） |
| **A6** P18/P19 归 RUN；AUTO 深链 | ✅ | ✅ | ✅（含调度决策卡/输出投递/复核超时 ESCALATE；README §0） | — |

### 2.2 B1～B2 / C1～C3

| 决策 | MKT | AUTO | RUN | FLT |
|---|---|---|---|---|
| **B1** 业务用户在 DSH 以本人岗位申请；管理员代申请不得自审；Grant 绑岗位 | ✅（新增 DSH-02/03/05；MKT-06 `role=admin` 代申请 + SoD 标注） | — | — | ✅（DSH 申请接口过资源门禁；F1） |
| **B2** 启动选单一岗位；唯一候选自动带入；E-01 `orgPositionId`；岗位失效走终止链 | ✅（DSH-07 + 06 §3.5 L110；岗位选择器按本人岗位收敛） | — | ✅（read model `sourceId` 含 `orgPositionId`；Session↔Grant） | ✅（DSH-07 关联） |
| **C1** effectiveState 四态；前端只渲染服务端值 | ✅（05 §4 全表 + 激活回执卡 + `RECEIPT_LOST` 服务端判定） | — | — | — |
| **C2** 复核 = 副作用/生效前闸门，不设"创建即待复核" | ✅（MKT-10 投影标注"副作用前阻断"；不设计创建即待复核） | ✅（删除 `DISPATCHING→AWAITING_REVIEW` 与"不占槽"文案——由其设计评审 v2 提出，AUTO 最终包仅保留只读深链） | ✅（RUN-02 文案"复核前无外部副作用"、`BLOCKED_BY_REVIEW` 副作用=未发生；README §0 F-B2） | — |
| **C3** 完整终止链；partial 为标记；`TERMINATED_UNCERTAIN` 进 TaskRun；派发层 CANCELLED | ⚠️（终止链只读 ✅，但 05 §1 L16/L104 仍把 `TERMINATED_PARTIAL` 当状态；新增 `STOPPED_UNEFFECTIVE` 未在契约定义） | ✅（CANCELLED 不进终止链；04 §3） | ⚠️（4 段链 ✅、isPartial 分离 ✅、UNCERTAIN 进 TaskRun ✅；但 `TERMINATED_PARTIAL` 保留、grace 语义与 P3 相反、TaskRun 状态集多出 `DISPATCHING/ARCHIVED/REJECTED`） | — |

### 2.3 D1～D3 / E1～E2 / F1～F2 / G1～G6

| 决策 | MKT | AUTO | RUN | FLT |
|---|---|---|---|---|
| **D1** SP1 为下限，声明更强以声明为准 | — | — | ✅（终止弹窗只读 `max(SP1, 工具声明)`；IA L241） | — |
| **D2** 人工终止不提供选择；原因仅 MANUAL/SAFETY_POLICY；超 grace 自动 SP3+UNCERTAIN | — | — | ✅（无 radio/勾选；原因限定；超 grace 提示） | — |
| **D3** STOPPED/EXPIRED/撤销 → 终止·未生效（SUBSCRIPTION_STOPPED）；PAUSED 复核照常 | ⚠️（`STOPPED_UNEFFECTIVE` 变体 + 复核任务关闭 ✅；但新状态未在契约定义、与 P3 的 TERMINATED+reason 表达不一致） | — | ⚠️（UI 走完整终止链 ✅；但与 P3 "AWAITING_REVIEW→TERMINATED 直达"边冲突；ReviewTask 状态缺 `CANCELLED`） | — |
| **E1** 下架后 ACTIVE 继续；下架后编辑等同新申请 | ✅（05 §6 L113；04 §5） | — | — | — |
| **E2** 活动+待审修订；原子切换；最多一个待审；记录 `subscriptionRevision` | ✅（双修订 chip/历史；05 §6 L114；06 §3.3 `revisions[]`） | ⚠️（只表达"当前 ACTIVE revision"，未落 `lineageId`/切换点防重复派发；H-27 仍待 Architect） | ✅（`sourceRevision` 固定事实；重试不换版本） | — |
| **F1** 列表 200 空、动作 403 `SHR_*`、resourceId 服务端解析 | ✅（05 §5.1；`X-DSH-Resource-Id` 降为参考） | — | — | ✅（门禁语义；200 空/403） |
| **F2** E-01 `/api/v1/market/sessions` 唯一入口；G-09 SUPERSEDED；orgPositionId；同门禁 | ⚠️（入口 ✅、G-09 标注 ✅；但响应写 **201** 而 P8 为 **202**；Action 用 `mkt.task.start` 而 P8 canonical 为 `mkt.session.create`） | — | ❌（P8 §4.3 的 `POST /internal/run/tasks:bind`、Task 前置/TaskRun 后置未在 RUN handoff 体现） | — |
| **G1** 控制台手动触发不开放 | ✅（08） | ✅（无入口；README §5） | — | — |
| **G2** P0 不开放；向导不提供、服务端拒绝 | ⚠️（仅 08 记录；**未引用 P9 的 `400 SUB_PRIORITY_NOT_ALLOWED`**，向导无 P0 拒绝说明） | ⚠️（无入口 ✅；但错误码自造 `SUB_TRIGGER_REJECTED/P0_NOT_ALLOWED`，与 P9 冲突且 P0 在触发层不可能出现） | — | — |
| **G3** 取消/重试/死信重放归 AUTO；当前 ACTIVE revision；每次重做候选；Action 注册；RUN 只读深链 | ✅（深链 AUTO） | ⚠️（四项 ✅；但 retry/replay 用"新 dispatchKey"违反 G3"重放保留原 dispatchKey"） | ✅（无重试/死信处置，失败行深链 AUTO） | ⚠️（候选重算 ✅；但 P11 池状态语义未落，见 N9） |
| **G4** AUTO 值班人员/权限 | — | ✅（权限草案：只读 + G3；人员待 Human） | — | — |
| **G5** Event 裁剪 + 主体/负责人分离 | ✅（向导"Event 能力裁剪（默认最小集）"+"负责人用户"；06 §3.3 `allowedCapabilities`/`capabilityDigest`/`ownerUser`） | — | — | — |
| **G6** 不设"成功"标签；筛 COMPLETED/已复核/投递成功/投递失败 | ✅（08；运投影状态列） | ✅（04 §3 注；01/02/03 多处） | ✅（OQ-PDRUN-07 CLOSED；IA L123） | — |

**逐 PD 落实率**：

| PD | ✅ | ⚠️ | ❌ | 结论 |
|---|---|---|---|---|
| MKT | A1/A2/A3/A4/A6、B1/B2、C1/C2、E1/E2、F1、G3/G5/G6 | C3、D3、F2、G2 | — | **基本落实**，4 处需修 |
| AUTO | A2/A4/A6、C2、C3、G1/G4/G6 | E2、G2、G3 | — | **落实 6**，4 处冲突（含 G3 重放） |
| RUN | A6、B2、C2、D1/D2、E2、F1、G3、G6 | A5、C3、D3、F2 | F2 的 Task 绑定未写 | **落实 8**，5 处待决/冲突 |
| FLT | A1/A2/A4、B1/B2、F1、G3（候选重算） | — | A5、N3/B7、B8、N9/P11、R-05 | **B7/B8/B5 三项"冻结前必须"未落** |

### 2.4 N1～N12

| # | 决策 | 落点/结论 |
|---|---|---|
| N1 | A7 池归属写入 Decision Log | ✅ `decision-log.md` §K L134 已有 A7 bullet；⚠️ 缺独立 ID 行（P10 P-DL-01 未执行，Manager） |
| N2 | FLT-D1～D5 重编号 + 补 Log | ✅ `decision-log.md` §K L119–133 **已入 Log（CONFIRMED）**；FLT-D5 缺"`market_pool_member` 不建"措辞（P10 M-1 未执行） |
| N3 | 证书/证明过期三分法 | 契约 ✅（P3 §1）；**FLT PD ❌**（`open-questions.md` L97 B7 OPEN；`functional-points.md` L202/L230"未合并，待下一轮"；`ui-state-matrix.md` 无安全/时效分类） |
| N4 | 节点信任根归 SEC | 契约 ✅（P7）；**FLT PD ❌**（仅 H-FLT-17 OPEN；无"FLT 只消费指纹"落点）；SEC PD 未更新 |
| N5 | 新开 OQ（宽限/证据截止） | 契约 ✅（P6 OQ-50/51）；**4 个 PD 包 0 引用**；RUN 的 10s/30s 无 OQ 追溯 |
| N6 | 复核期占槽/Lease | 契约 ✅（P1 方案 A）；**PD ❌**（见 §1.1b） |
| N7 | Event TaskRun 是否有 Lease | 契约 ✅（P4：无 Lease + 兜底表）；**RUN ❌**（仍标 N7 待 Architect）；SEC ❌ |
| N8 | DSH 资源状态/门禁页归 FLT；MKT 改 DSH-01 | MKT ✅（05 §5.1 明确不依赖 `X-DSH-Resource-Id`）；FLT ✅（门禁页）；⚠️ "自查接口或复用心跳"仍未定（H-MKT-07） |
| N9 | 池状态对排队项：FLT 定义、AUTO 执行；超 TTL REJECTED | 契约 ✅（P11）；**AUTO ❌**（无 `EVT_POOL_DRAINING/CLOSED/PAUSED_TIMEOUT`，QUEUED 未含冻结 TTL）；**FLT ❌**（`open-questions.md` OQ-FLT-03 仍 OPEN；S-DRAIN/S-PAUSED 未含排队项语义） |
| N10 | 主体岗位失效待 Human | ✅ 各方均列为待 Human（MKT 08、P9 §5、FLT）；无越权拍板 |
| N11 | 切换点 dispatchKey 谱系 | 契约 ✅（P2）；**AUTO ❌**（H-27 仍待 Architect；"新 dispatchKey"与 P2 冲突） |
| N12 | 订阅契约补下架规则/能力裁剪；死信关闭 | 契约 ✅（P9：能力裁剪、下架规则、**死信不可关闭**）；MKT ✅（裁剪/下架）；⚠️ RUN 仍写"关闭死信是否允许（N12）"待决、AUTO 未声明"死信不可关闭" |

---

## 3. 本轮新发现的契约内部缺陷

### 3.1 A 类（阻塞冻结，必须 Architect 定稿）

| ID | 缺陷 | 涉及文件 | 建议 |
|---|---|---|---|
| **C-1** | 订阅 STOPPED 时 `AWAITING_REVIEW` 的出口双写：`→TERMINATED`（P3 §2.2、P1 §2.4） vs `→TERMINATION_REQUESTED`（P3 §2.2、P1 §7"进入终止链"） | P1 §2.4/§7、P3 §2.2 | 定一条边：建议 `AWAITING_REVIEW → TERMINATION_REQUESTED`（与 D3"进终止链"一致），终态 `TERMINATED(reason=SUBSCRIPTION_STOPPED)`；P3 图删除直达边或注明仅"未产生任何已完成步骤的复核驳回" |
| **C-2** | P1 §7 "→ `EXPIRED`" 会被读作 TaskRun 状态，P3 只有 8 态 | P1 §7 L233 | 改为 gate 状态：`ReviewGate.status=EXPIRED`，TaskRun 仍 `AWAITING_REVIEW`，随后 `→ TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)` |
| **C-3** | 复核恢复是否新 `attemptNo`：P1 §4"新 attemptNo" vs P2 §3.4"同 attempt 内恢复" | P1 §4、P2 §3.4 | 统一为：**复核恢复不新增 attempt**（同 attemptNo 内恢复，`resumeCount+1`），仅 RETRY/REPLAY 递增 attemptNo；若要新 attempt，则 P2 表需加 `RESUME` runKind |
| **C-4** | S-A "旧锚 90d 内仍可验签" 与"单 source/攻击面"理由及 S-F 7d overlap 自相矛盾 | S §1.1、S-F | 二选一并由 SEC 会签：① 旧锚窗口压到 ≤7d；或 ② 明确"验签双信任窗口 90d 是可接受风险"，并删掉"攻击面翻倍"的强理由 |
| **C-5** | P5 "PD 只需加 `owner` 列"与 PD 实际 Action 集合不符（RUN ≥4 个 `run.*`、AUTO 4 个 `dispatch.*`、MKT 若干未登记） | P5 §5、RUN/AUTO/MKT handoff | 先出"全模块 Action 盘点表（种子/新增/待废弃）"，再由 SEC 一次性登记；P5 §5 影响表更正 |

### 3.2 B 类（文档一致性，可随补丁/回写修）

| ID | 缺陷 | 位置 | 修法 |
|---|---|---|---|
| C-6 | `integration-of-f37-f38` 补丁号错引（§8=P-B7-01/02；§4.4=P-B8-03） | integration §1 L32/L33、§2 L48、L522 | 改为 P-B7-04 / P-B8-07，并由 Manager 记录 |
| C-7 | 矩阵 `trust-root-contract.md` 行"取代 P-B8-01～05"错指目标文件；漏 `sec-read-models.md` | final-round README §2 L81 | 拆两行：`trust-root-contract.md`（S §2 文本）+ `sec-read-models.md §8`（B8 P-B8-01～05，S 版重出）；并补 `sec-read-models.md L501` 的 `TERMINATED_PARTIAL` |
| C-8 | `execution-pool §5` "P-LS-02 独占"不成立（B7 P-B7-03 也在 §5） | final-round README §2 L70 | 改为"§5 表 = P-B7-03；§5 心跳示例后 = P-LS-02" |
| C-9 | P-PQ-01"位置第 7 条之后"与其"替换第 7 条"矛盾 | P11 L121–129 vs README L57 | 统一为"替换 P-RG-05 新增的第 7 条" |
| C-10 | P6 影响条目错指 `b4-b7-b8/README.md §4.1 H-D（OQ-43）`（该文件 0 处 OQ-43） | P6 §6 L293 | 删除该行；改为 `docs/adr/0012 L27` + `adr-drafts.md` + `decision-log.md` 三处待回写 |
| C-11 | 页面 ID 漂移：订阅详情 = MKT-10，但契约/跨模块仍称 MKT-11（78 行 / 80 次匹配） | adopted A2/A4、P1/P2/P9、AUTO C02、FLT §11 | Manager 出"旧 P/MKT 编号 ↔ 新页面 ID"映射表；契约与 PD 同步替换 |
| C-12 | MKT 新造 `STOPPED_UNEFFECTIVE`（effectiveState）不在 P2/P9 定义 | pd-mkt/05 §1 L15、§5.3 L107；06 §3.1 L52 | 要么纳入契约（P2 加派生枚举），要么改为"服务端 `effectiveState` 派生展示标签（非状态）"并注明 |
| C-13 | AUTO 用 `SUB_TRIGGER_REJECTED/P0_NOT_ALLOWED`，P9 用 `SUB_PRIORITY_NOT_ALLOWED`；且 P0 在触发层不可能出现（创建即拒） | pd-auto/04 L79、06 §5.2；P9 §4 | AUTO 删除 P0 子原因，统一引用 `SUB_PRIORITY_NOT_ALLOWED`（订阅创建时 400） |

---

## 4. 校验方法与证据

### 4.1 可复现命令（PowerShell，工作目录 `.tasks/review/EAAGP-004-v2`）

```powershell
# 1) 契约新产物是否被 PD 吸收（0 命中 = 未吸收）
$pd = Get-ChildItem pd-mkt,pd-auto,pd-run,pd-flt -Recurse -Filter *.md -File | % FullName
'ReviewHold','lineageId','attemptKey','market_dispatch_attempt','OQ-50','OQ-51','sec.revocation.read','market_dispatch' |
  % { "$_ => " + (Select-String -Path $pd -Pattern $_).Count }

# 2) TERMINATED_PARTIAL 残留
Select-String -Path (Get-ChildItem -Recurse -Filter *.md -File).FullName -Pattern 'TERMINATED_PARTIAL' |
  Group-Object Filename | Sort-Object Count -Descending

# 3) OQ 旧号
Select-String -Path (Get-ChildItem architect -Recurse -Filter *.md -File).FullName -Pattern 'OQ-3[678]|OQ-43'

# 4) 页面 ID 漂移
(Select-String -Path (Get-ChildItem -Recurse -Filter *.md -File).FullName -Pattern 'MKT-11').Count   # 78 行（80 次匹配）

# 5) 补丁号交叉核对
Select-String -Path architect\contract-rework\b4-b7-b8\*.md -Pattern 'P-B7-0[0-9]|P-B8-0[0-9]'
Select-String -Path architect\contract-rework\final-round\README.md -Pattern 'P-B7|P-B8|P-SE|P-LS'
```

**第 1 组实测结果**：`ReviewHold=0`、`lineageId=0`、`attemptKey=0`、`market_dispatch_attempt=0`、`OQ-50=0`、`OQ-51=0`、`sec.revocation.read=0`、`market_dispatch=0`。

### 4.2 NOT RUN（本次校验）

- 未运行 `cross-domain-joint-review-check.py`（本目录新增文档链接检查已跑：`checkedLinks=1875 broken=0`）；
- 未打开原型复跑截图/自检；未跑任何 E1/E2/E3、压测、安全测试；
- 未应用任何补丁、未建表/API/Action/事件；未改代码/Migration/注册表/PD/ADR；
- 未 commit/push；**未伪造 Human/SEC/Manager 确认**（`design-review-decision-table.md` 签批栏仍为空，S 的"Human 修正版"依据仅为 `adopted-decisions.md` §6 的转述）。

---

## 5. 结论摘要

1. **final-round 契约集本体**：内容覆盖完整、proposed 标注诚实、验收口径可执行；**可以先进入"契约评审"**，但必须先修 **C-1～C-5** 五处硬冲突（其中 C-1/C-3 直接决定 RUN/AUTO 的实现分叉）。
2. **4 个 PD 返工包**：均**未吸收** final-round 新产物（`ReviewHold`/`lineageId`/`attemptKey`/`market_dispatch_attempt`/OQ-50/51/`sec.revocation.read` 零引用）。这不是"PD 做错"，而是**两轮并行的时间差**（PD 返工 14:25–14:38，final-round 14:13–14:23，PD 引用的是 `adopted-decisions` 与旧契约）。
3. **因此不能冻结**；是否进入 Human 三评审点、以及逐项返工清单见 [remaining-blockers.md](./remaining-blockers.md)。
