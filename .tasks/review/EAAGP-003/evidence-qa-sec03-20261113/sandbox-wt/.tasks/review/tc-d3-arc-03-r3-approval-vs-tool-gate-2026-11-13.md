# TC-D3-ARC-03：R3 动作执行前审批（D-SEC-04）是否属于二期「工具调用闸门」— 判定

- 卡号：TC-D3-ARC-03（`.tasks/review/eaagp-001-003-audit-retro-2026-11-13.md:207-211`；问题来源 `:67`）
- 编写：Architect（Grok Bot 执行者），2026-11-13（UTC+8）；SEC 配合复核：**未进行**（待 SEC bot）
- 状态：**PROPOSED**（待 Manager 入账 decision-log、Human 确认后改 CONFIRMED）。本文不修改 decision-log；入账条目草稿见 §5。
- 方式：只读调查 + 本新文件；未 git add/commit/push（D-16）。

## 1. 结论（一句话）

**不属于。** D-SEC-04 的 R3 动作执行前审批是“动作发起前的同步审批—原子消费—执行”控制，属于一期即生效的 SEC 审批链（含 PR-41 逐次审批例外）；二期「工具调用闸门」只指“运行中在第一个外部副作用工具调用处**挂起** TaskRun、复核后按 `payloadHash` **恢复**”的那一种机制，二者不是同一件事。

## 2. 理由（逐条引原文）

1. **两种机制在已有契约中被明确区分。** `EAAGP-004-v2/architect/contract-rework/final-round/p1-review-gate.md:31`：“‘复核’≠‘执行前审批’。前者发生在执行链路中途（已读、已推理、未写），后者发生在动作发起前（同步阻塞，无挂起）。”同文件 `:44` 把 `PER_INVOCATION`（PR-41 例外）列为“该次调用之前的同步审批”，并写明“不进入本闸门”。
2. **H-13 推迟到二期的是“工具调用前的复核”，其前提是会话续接。** `EAAGP-004-v2/decisions/h12-h13-execution-and-review-gate.md:51`：工具调用闸门“依赖会话续接”；`:58`：“工具调用前的复核放到二期；二期前先实测续接方案”。执行前审批不挂起会话、不需要续接，因此不落在 H-13 推迟的范围里。
3. **H-13 同一条决策明确保留了一期的同步逐次审批。** `h12-h13-execution-and-review-gate.md:63`：“无法挂起的本地工具仍按 PR-41 做同步逐次审批。”PR-41 原文：“本地工具必须绑定参数约束与数据外发策略；高风险逐次审批/仅受管设备”（`EAAGP-004-v2/functional-spec.md:287`）。p1-review-gate 一期约束重复了这一点（`p1-review-gate.md:143`）。
4. **D-2 推迟的是“执行中副作用阻断”，不是审批本身。** `EAAGP-004-v2/decisions/decision-log-2026-11-13.md:44`：“执行中产生副作用的工具属「工具调用闸门」独立立项”；`:48`：“C2 中『执行中副作用阻断』部分推迟到独立『工具调用闸门』项目”。被推迟的对象是 C2 的挂起/恢复式阻断（`EAAGP-004-v2/decisions/adopted-decisions.md:34`）。
5. **D-SEC-04 的设计本身就是同步、执行前、无挂起。** 范围：“payloadHash、nonce、过期、撤权、重放、参数变化和业务结果核实”（`EAAGP-003/task-order.md:35`）。流程：“最终 `run.tool.invoke` 或 `rbr.release.execute` 的实际 Connector 前执行 `sec.approval.consume`”（`EAAGP-003/architecture-design-package.md:142`）；“中心提交后才调用 Connector”（`:145`）；状态与唯一约束见 `EAAGP-003/adr-contract-drafts.md:48-56`。权限矩阵中 `run.tool.invoke` 需“approval 或 lease”（`EAAGP-003/permission-matrix.md:199`），且明确 `run.tool.invoke` “不等于 `sec.approval.consume`”（`:42`）。
6. **R3 的大多数动作根本不是 TaskRun 内的工具调用。** 注册表 34 个 R3 动作中，`rbr.release.execute/start/resume/rollback/approve`、`sec.role.grant`、`sec.policy.publish`、`sec.audit.export`、`ast.version.export` 等是治理面的人工操作（`EAAGP-003/action-registry.json`，`risk:"R3"`）；只有 `run.tool.invoke`（`:176`）、`mkt.tool.execute`（`:143`）、`sec.egress.invoke` 等与运行期工具调用相关。把 R3 执行前审批整体划入“工具调用闸门”会把治理面审批也推迟到二期，与 H-SEC 已签批的安全不变量相冲突（`EAAGP-003/human-decision-checklist.md:260`“已批准设计中的安全不变量不得降低”）。
7. **R3 离线约束不受影响。** “R3 一律禁止离线”（`EAAGP-003/adr-contract-drafts.md:64`；H-SEC-04 APPROVED，`EAAGP-003/human-decision-checklist.md:17`）与闸门分期无关，一期照常生效。

## 3. 边界划分表

| 场景 | 机制 | 期别 | 依据 |
|---|---|---|---|
| 治理面 R3 动作（发布执行/回滚、授角色、发布策略、审计/资产导出等） | SEC ApprovalRequest→Decision→`sec.approval.consume`→执行（同步） | **一期**（随 SEC 实施切片 S4，`EAAGP-003/architecture-design-package.md:228`） | 理由 5、6 |
| 运行期 R3 工具调用，工具 `reviewTiming=PRE_APPROVAL_ONLY` 或 LOCAL 不可挂起 | PR-41 同步逐次审批；TaskRun 保持 RUNNING，PEP 阻塞；超时该次调用失败 | **一期** | `h12-h13…md:63`；`p1-review-gate.md:251-256` |
| 运行期 R3 工具调用，按策略需“复核后再执行”且要求挂起/恢复（`gatePoint=TOOL_CALL`） | ReviewGate + checkpoint + `AWAITING_REVIEW` + 按 payloadHash/effectKey 恢复 | **二期「工具调用闸门」** | `p1-review-gate.md:42,145-149`；H-13 `:58`；D-2 `:48` |
| 输出投递前复核（`gatePoint=OUTPUT_DELIVERY`） | 结果投递闸门 | **一期**（TC-RUN-03 已实现，`git log` e7482dd） | H-13 `:17`；D-2 `:44` |

## 4. 影响与待办（不在本卡执行）

- **SEC（TC-D3-SEC-01/03）**：在 003 文档追加对齐注时，写明“D-SEC-04 执行前审批为一期范围；二期工具调用闸门只新增挂起/恢复式复核”，避免读者把 FLOW-03 理解为被 H-13 推迟。PR-41 逐次审批目前复用 `mkt.automation.review`（`p1-review-gate.md:255`），是否需要专属 canonical Action 由 SEC-03 判定。
- **风险提示**：一期 90 天为只读试点（`decision-log-2026-11-13.md:67`）；若试点期内出现 R3 写工具，按上表第 2 行走同步逐次审批，SLA 建议值 ≤5min（`p1-review-gate.md:251`，该文件状态为 proposed，`:3`），具体阈值需 Human 定。
- `p1-review-gate.md` 本身是 proposed（`:3`），本判定引用其“复核≠执行前审批”的定义；该定义与已 CONFIRMED 的 H-13 `:63` 一致，因此不依赖 p1 契约的批准状态。

## 5. decision-log 入账条目草稿（供 Manager 入账，编号由 Manager 发）

```text
### DRAFT-ARC-03：R3 动作执行前审批与二期工具调用闸门的边界

| 项 | 内容 |
|---|---|
| 问题 | D-SEC-04 的 R3 动作执行前审批是否属于二期「工具调用闸门」？ |
| 选项 | A 不属于：执行前同步审批一期生效，二期只新增挂起/恢复式工具调用复核 / B 属于：R3 执行前审批整体推迟到二期 |
| 推荐 | A。依据 H-13 原文第 63 行（一期保留 PR-41 同步逐次审批）、p1-review-gate §1“复核≠执行前审批”、D-2 只推迟执行中副作用阻断；B 会把治理面 R3 审批一起推迟，降低已签批安全不变量 |
| 影响的 ADR·OQ | 不改 ADR-0010/0012；不改 H-12/H-13/D-2；需 SEC 在 003 追加口径注；PR-41 Action 归属转 TC-D3-SEC-03 |
| 是否改已批准文件 | 否（只追加口径注） |
| 状态 | PROPOSED（待 Human 确认） |
```

## 状态注（2026-11-13，Architect 追加）

> 只追加，不改上文任何行（含第 4、5、49 行的 PROPOSED/“未进行”原文，它们是编写时快照）。以下只转述 decision-log 的实际记录。

- **已入账并确认为 D-18**：`EAAGP-004-v2/decisions/decision-log-2026-11-13.md:221-229` 先以“D-18 … （PROPOSED）”入账；`:239`“D-18 确认（2026-11-13 15:34，UTC+8，Human CONFIRMED）”；`:247`“状态：由 PROPOSED 改为 **CONFIRMED**”。
- **确认来源**：`:241`“Human 2026-11-13 15:34「确认 D-18（含 SEC 两条补充）」。SEC 已核对引文并同意选项 A。”（因此本文第 4 行“SEC 配合复核：未进行”已过时。）
- **确认内容**：`:242` D-SEC-04 的 R3 动作执行前审批不属于二期「工具调用闸门」，一期即生效；二期只新增运行中挂起、复核后按 payloadHash 恢复。
- **SEC 两条补充（`:243-245`，一并确认）**：
  1. `:244` 一期 fail-closed：运行期 R3 工具在二期本应走 `gatePoint=TOOL_CALL` 的，一期不得因闸门未建而无审批放行；应走本文 §3 边界表第 2 行（PR-41 同步逐次审批，TaskRun 保持 RUNNING、PEP 阻塞），或拒绝该次调用。
  2. `:245` PR-41 的 canonical Action 不复用 `mkt.automation.review`，应走已登记的 `sec.approval.request` / `sec.approval.decide` / `sec.approval.consume`（consume 为 R3），不新增第 5 类 kind；正式判定放在 TC-D3-SEC-03。
- **本文更正（由 D-18 补充条款取代）**：本文 §4 第 1 条（第 33 行）中“PR-41 逐次审批目前复用 `mkt.automation.review`（`p1-review-gate.md:255`）”一句，已被 `decision-log-2026-11-13.md:245` 的补充条款 2 取代；原句保留不删。
- **后续**：003 口径注由 SEC 在 F1 之后随 SEC-01 追加（`:246`）。本注未提交（D-16）。
