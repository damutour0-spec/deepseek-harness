# DRAFT-ARC-OQ-01：节点离线且 Lease 到期时 TaskRun 的终态与收口权

- 编号：**DRAFT-ARC-OQ-01**（正式 OQ 号待 Manager 发）。编写：Architect，2026-11-13（UTC+8）。状态：方案草稿，待 li 拍板。
- 来源：TC-D3-ARC-04（`./arc-draft-003-h12-diff-2026-11-13.md` 末尾「更正注（Manager 裁定 17:22 UTC+8，含 RUN 输入）」第 6 节）；RUN 说明 `./run-oq-arc04-2026-11-13.md:117`「4. 需 Manager / 架构师决策的项」第 2 条。

## 1. 问题

节点离线，且该任务的 Lease 到期时：
- `RUNNING`、`DISPATCHING`、`CANCEL_REQUESTED` 三种 TaskRun 各落什么终态？
- 谁有权把它转为终态？
- 节点恢复后迟到上报（`/cancelled`、完成、证据）怎么处理？

## 2. 现状：一期未实现（代码证据）

- **控制面没有离线收口路径**：
  - 控制面终止只接受 `AWAITING_REVIEW`：`governance/src/task-run-review.ts:704-706`“if (run.status !== 'AWAITING_REVIEW') …409, 'TERMINATION_NOT_APPLICABLE_IN_STATE'”。
  - `CANCELLED` 只能由节点从 `CANCEL_REQUESTED` 上报：`governance/src/task-run-state.ts:29`“CANCELLED: ['CANCEL_REQUESTED']”，`governance/src/fleet-v1.ts:565`“/api/v1/task-runs/:id/cancelled”。
- **Lease 到期不触发任何状态变化**：
  - `governance/src/lease-v1.ts:45-52`“/api/v1/leases/:id/verify……expired = …expires_at… < Date.now()”只在查询时计算是否过期，没有 sweep，也不写 `task_run`。
  - `node-agent/` 中没有调用 `/api/v1/leases`（检索 `lease` 只命中上下文投递租约 `node-agent/node-agent.mjs:683`“ctxlease.”）。
- **节点离线只记录在实例/节点层**：
  - `node-agent/resident.mjs:84`“status: 'offline'”；`governance/src/fleet-v1.ts:647`“['deploying', 'paused', 'offline']”；`governance/src/fleet-v1.ts:148`“UPDATE node SET last_seen=now()”。
  - 没有按心跳超时把 TaskRun 收口的逻辑（检索 `governance/src` 的 `sweep|setInterval` 只命中 `governance/src/automation/dispatch.ts:314`「sweepQueueTtl」与 `governance/src/outbox.ts:66`，都与 TaskRun 无关）。
- **后果**：三种状态都在 `governance/src/task-run-state.ts:46-48`「SLOT_OCCUPYING_STATUSES」中，离线后会一直占用执行槽位，不会自动结束。

## 3. 约束

- **离线 fail-closed**：`docs/adr/0012-immediate-termination.md:15`“离线：Lease 到期 fail-closed，不允许无租约继续执行；高风险岗位禁止离线会话。”
- **R3 永不离线**：`./human-decision-checklist.md:17`「H-SEC-04」“R3 永不离线”。R3 任务一旦离线即属违规，只能按 fail-closed 收口，不存在“离线继续”。
- **H-12**：取消由节点按 SP1→SP2→SP3 执行（`../EAAGP-004-v2/decisions/h12-h13-execution-and-review-gate.md:34-38`）。节点离线时控制面无法执行 SP 链。
- **decision-log §6 + Manager 2026-11-13 17:22 裁定**：`CANCELLED` 只用于取消和 SP3 路径（`../EAAGP-004-v2/decisions/decision-log-2026-11-13.md:144`「SP3 强杀后的终止码：一期沿用 `CANCELLED`」）；TERMINATED 链保持；不加 `OFFLINE_HALTED`。
- **C3/D3**：外部终止走终止链（`../EAAGP-004-v2/decisions/adopted-decisions.md:15`「C3」；`governance/src/task-run-state.ts:12-13`）。
  - 现有边：`TERMINATION_REQUESTED: ['RUNNING', 'AWAITING_REVIEW', 'DISPATCHING']`（`:31`）、`TERMINATED_UNCERTAIN: ['TERMINATING']`（`:34`）。
  - 系统原因已有 `LEASE_EXPIRED`（`:63`）。
- **证据截止**：`../EAAGP-004-v2/architect/immediate-termination.md:160`“到期未回传 → 服务端置 `TERMINATED_UNCERTAIN` + 告警”；OQ-51=30s（`../EAAGP-004-v2/decisions/adopted-decisions.md:89`）。
- **Lease 模型**：ADR-0009 规定会话 Lease/TTL（`docs/adr/0009-session-resource-delivery.md:14`）；ADR-0010 把离线列为待决 OQ-38（`docs/adr/0010-tool-gateway-toolgrant.md:30`）。
- **迟到上报**：现有转移守卫会让迟到的 `/cancelled` 返回 409（`governance/src/fleet-v1.ts:471-472`“RUN_INVALID_TRANSITION”）。目前这类上报被丢弃，不留证据。

## 4. 选项

“收口方”指有权把任务转为终态的一方；“需新增”表示现有代码没有，要新开发。

| | 选项 1：不收口，等节点恢复 | 选项 2：控制面直接 `CANCELLED` | 选项 3：控制面终止链 → `TERMINATED_UNCERTAIN` | 选项 4：控制面终止链 → `TERMINATED` |
|---|---|---|---|---|
| RUNNING | 保持；恢复后节点按 SP 链收尾并上报 | → `CANCELLED`（需新增边 RUNNING→CANCELLED） | → TERMINATION_REQUESTED → TERMINATING → `TERMINATED_UNCERTAIN`（边已有） | 同 3，终态 `TERMINATED` |
| DISPATCHING | 保持 | → `CANCELLED`（需新增边） | 同 RUNNING（DISPATCHING→TERMINATION_REQUESTED 已有） | 同 3，终态 `TERMINATED` |
| CANCEL_REQUESTED | 保持，等节点 `/cancelled` | → `CANCELLED`（控制面代报，需新增） | → 终止链（**需新增边** CANCEL_REQUESTED→TERMINATION_REQUESTED） | 同 3（需新增该边） |
| 收口方 | 节点（无限期） | 控制面 sweep（需新增），系统身份 | 控制面 sweep（需新增），系统原因 `LEASE_EXPIRED` | 同 3 |
| 迟到上报 | 正常转移 | 409，需新增“迟到证据”追加事件 | 409，终态不变；迟到上报作为追加证据事件记录（需新增） | 同 3 |
| 审计/证据 | 无离线期间记录 | 与用户取消混为一类，原因不可区分 | `termination` 记录（原因 `LEASE_EXPIRED`）+ 30s 证据截止 + 告警 | 同 3，但在缺少证据时也记为确定终止 |
| 实现代价 | 0 | 中：新边 + sweep | 中：sweep、放宽 `requestTermination` 的状态限制、1 条新边、迟到证据事件 | 同 3 |
| 风险 | 任务与槽位无限期悬挂；节点不回则永不结束 | 违反 Manager (1) 的范围和 C3“外部终止走终止链” | `TERMINATED_UNCERTAIN` 一期首次写入，界面/报表需支持 | 节点可能仍在跑或已产生副作用，终态失真 |

## 5. 推荐：选项 3

理由：
- 离线到期是平台 fail-closed（ADR-0012），不是用户取消。走终止链符合 C3/D3，也不越出 §6 / Manager (1) 对 `CANCELLED` 的范围。
- 控制面看不到节点侧证据。按 `immediate-termination.md:160`，“到期未回传”应记 `TERMINATED_UNCERTAIN`，比 `TERMINATED` 更诚实，并会触发人工补偿。
- 所用状态和大部分边都已存在，只需新增 1 条边、一个 sweep 和一个迟到证据事件，不新增状态。

关联缺口：撤权命中 `RUNNING` 时的自动取消调用方也未接上（`./run-oq-arc04-2026-11-13.md:34`“入口已具备、调用方待接”），建议与本项同批实现。

## 6. 需 li 拍板

1. 一期是否由控制面自动收口离线且 Lease 到期的 TaskRun？
   - □ 是（选项 3 或 4）
   - □ 否，一期维持现状，由人工处置（选项 1）
2. 收口终态：
   - □ `TERMINATED_UNCERTAIN`（推荐，选项 3）
   - □ `TERMINATED`（选项 4）
   - □ `CANCELLED`（选项 2，需改 Manager 17:22 裁定）
3. 节点恢复后的迟到上报：
   - □ 只作追加证据、不改终态，有副作用时转人工补偿（推荐）
   - □ 允许据此改写终态

## 追加注（QA 非阻断注记处理，2026-11-13 17:48）

只追加，不改上文。追加人：Architect，2026-11-13（UTC+8）。对应 QA 报告 `.tasks/review/EAAGP-003/qa-arc04-r3-oq01-design-reverify-2026-11-13.md` 非阻断注记 (1)(3)(4)。写入前已按 UTF-8 在仓库复核。

① **出处补全（原「17:22 转述」）**。原稿 :31「decision-log §6 + Manager 2026-11-13 17:22 裁定」与 :71「需改 Manager 17:22 裁定」所述口径，正式出处现为 `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md:277-289`。各行要点：

- :277–279：小节「Manager 裁定 2026-11-13 17:30 — CANCELLED 适用范围（ARC-04 / RUN OQ）」；§6（:144-148）的 CANCELLED 终态适用于取消路径（RUNNING→CANCEL_REQUESTED→节点 POST /cancelled，`fleet-v1.ts:521-565`）与 SP3 强杀路径，与现有代码一致。
- :280：复核到期、复核驳回、AWAITING_REVIEW 下外部终止（`task-run-review.ts` expireReview/驳回/requestTermination）保持 TERMINATED 链。
- :281：一期不新增 OFFLINE_HALTED；TERMINATED_PARTIAL 是标志不是状态；TERMINATED_UNCERTAIN 一期不写入。
- :282：节点离线且 Lease 到期的收口登记为 DRAFT-ARC-OQ-01（本文件），由 li 在 001–003 验收时拍板。
- :283：宽限期口径（单段 vs SP2→SP3 两段 10s）与 H-12:38 冲突，待 li 决定（已被 :286-289 的 D-20 取代）。
- :284：本条为 Manager 澄清，li 在 001–003 验收时一并确认。
- :286–289：小节「D-20 宽限期口径（Human CONFIRMED，2026-11-13 17:31）」；li 于 17:31 确认修订 H-12:38 单段宽限，改用两段 10s：SP1 停止后等 10s（`node-agent.mjs` `SP1_STOP_GRACE_MS`），SP2 shutdown 后等 10s（OQ-50），然后 SP3 强杀；证据 30s 截止（OQ-51）。与现有代码一致，不改代码。上轮“不采用 SP2/SP3”的裁定作废。:289 写明本条取代 :283。

② **更正「sweep|setInterval 只命中两处」**。原稿 :23 的原句是：检索 `governance/src` 的 `sweep|setInterval` 只命中 `governance/src/automation/dispatch.ts:314`「sweepQueueTtl」与 `governance/src/outbox.ts:66`，都与 TaskRun 无关。该表述不完整。

本次全库检索（排除 `node_modules`、`.git`、`.tasks`，`rg -n` 大小写敏感，2026-11-13 17:48 UTC+8）共 59 处。其中 `governance/src` 活文件实际命中 6 处，原稿遗漏 `governance/src/node-agent.ts:21`、`:56`。

活文件（不含 `.bak*`）命中清单：

- `governance/src/automation/dispatch.ts:314` `sweepQueueTtl`；`:316` `auto.dispatch.ttl-sweep`；`:714` `POST /api/v1/automation/dispatches/ttl-sweep`（AUTO 派发队列 TTL，不写 TaskRun）。
- `governance/src/outbox.ts:66` `setInterval` 驱动 outbox 中继（`startOutboxRelay`），与 TaskRun / Lease 无关。
- `governance/src/node-agent.ts:21`、`:56`：骨架心跳 `setInterval`，POST `/api/v1/nodes/:id/heartbeat`，不写 `task_run`、不扫 Lease。
- `node-agent/node-agent.mjs:869-871`：`setInterval` 分别跑 heartbeat / reconcile / pollTasks（节点侧循环，不是控制面 Lease 到期收口）。
- `node-agent/resident.mjs:183`：每 1s 检查 stop file，用于驻留进程退出，不改 TaskRun 状态。
- `node-agent/test/process-tree.test.mjs:50`：测试夹具里的 `setInterval(()=>{},1000)` 保活子进程。
- `web-legacy/src/components/CrudPage.tsx:61`、`web-legacy/src/pages/Approvals.tsx:21`：页面自动刷新。
- 文档转述 AUTO ttl-sweep：`governance/README.md:31`、`:34`；`governance/TC-AUTO-01-completion.md:19`、`:21`；`docs/EAAGP-004-v2-进展-2026-11-13.md:90`。
- 测试覆盖同一 ttl-sweep：`governance/test/automation-dispatch.test.mjs:127`、`:141`、`:152`、`:339`、`:344`、`:352`、`:490`、`:493`。

其余命中均在上述活文件的 `.bak-20261113-*` 历史副本中，不构成新的运行路径。

以上额外命中都不是「节点离线且 Lease 到期时把 TaskRun 收口」的控制面 sweep，不能替代选项 3 所需的新增 sweep。因此**不影响选项 3 的结论**。

③ **开放项**：`.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md:281`「TERMINATED_UNCERTAIN 一期不写入」与本页选项 3「`TERMINATED_UNCERTAIN` 一期首次写入」（:52、:54-58）冲突。此为待 li 拍板的开放项，本注不关闭。

## 正式编号（2026-11-13 17:49，Manager 授权分配）

只追加，不改上文。追加人：Architect，2026-11-13（UTC+8）。Manager 授权为 DRAFT-ARC-OQ-01 分配正式 OQ 号。

- **DRAFT-ARC-OQ-01 = OQ-52**。
- 核对依据（写入前复核，2026-11-13 17:49，UTC+8）：
  - `.tasks/review/EAAGP-004-v2/decisions/adopted-decisions.md:89`「**H-4** | **OQ-50=10s / OQ-51=30s**」是该文件中最大的正式 OQ 号；全文检索无 OQ-52。
  - 在 `.tasks` 与全库检索 `OQ-\d+`：已占用最大号为 OQ-51。OQ-52 仅出现在 `.tasks/review/EAAGP-003/qa-arc04-r3-oq01-design-reverify-2026-11-13.md:185`「最大为 OQ-51，无 OQ-52 及以上」与 `:189`「下一号应为 OQ-52」，是对空号的预告，不是已分配占用。全库无 OQ-53。
  - 因此下一空闲正式号为 OQ-52，予以分配。原稿 :3「正式 OQ 号待 Manager 发」由本条落地；:3 原文不改。

待 li 勾选（题号按本页 §6 已有 1–3 题顺延为 Q4）：

- [ ] Q4：TERMINATED_UNCERTAIN 一期是否写入？（与 `.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md:281`「TERMINATED_UNCERTAIN 一期不写入」冲突；本页选项 3 推荐在 `LEASE_EXPIRED` 时首次写入。说明：D-20 只修订宽限期，不涉及该终态是否写入；`architecture-design-package.md:117` 原文是超宽限记 `TERMINATED_PARTIAL`/`TERMINATED_UNCERTAIN`，并非「一期不写入」。）  □ 一期写入（采纳选项 3）  □ 一期不写入（Lease 到期改终态 ___ ）
