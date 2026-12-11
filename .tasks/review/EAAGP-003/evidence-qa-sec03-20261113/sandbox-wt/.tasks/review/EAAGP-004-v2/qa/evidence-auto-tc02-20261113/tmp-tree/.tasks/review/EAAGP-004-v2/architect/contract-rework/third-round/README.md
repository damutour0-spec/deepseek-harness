# 契约修订 third-round 交付索引（EAAGP-004-v2）

- 文档状态：`proposed`（**未经 Human/Manager 审批；补丁未应用，不构成实施授权**）
- 日期：2026-11-12
- 主责：Architect Agent；流程负责人：Manager Agent
- 范围：只修二轮校验确认的 **C-1～C-5 五项硬冲突**；C-6～C-13 不修，只登记为剩余一致性项。
- 边界：只写本目录；不改生产代码/Migration/SEC 注册表/PD/`docs/adr`/架构基线；不 commit/push；不伪造 Human/SEC/Manager 确认。

---

## 1. 交付清单

| # | 文件 | 内容 | 状态 |
|---|---|---|---|
| 1 | [`c1-c5-fix.md`](./c1-c5-fix.md) | C-1～C-5 逐项缺陷、定稿语义、精确补丁（`P-C1-*`～`P-C5-*`）、验收、影响与回执判定 | `proposed`；补丁未应用 |
| 2 | [`third-round-check.md`](./third-round-check.md) | **三轮回执核对**：C-1～C-5 + 8 点差异项逐项 PASS/FAIL/PARTIAL、PD R1～R5 18 项、`TERMINATED_PARTIAL` 盘点、进入判定 | `proposed`；只核差异 |
| 3 | [`remaining-blockers.md`](./remaining-blockers.md) | 剩余阻塞按责任人（PD / Architect / SEC / Manager / Human）拆解 + 退出条件 | `proposed` |
| 4 | `README.md` | 本索引 | `proposed` |

---

## 2. 一句话结论

| # | 定稿 |
|---|---|
| **C-1** | 订阅 `STOPPED`/`EXPIRED`/撤销**只**走 `AWAITING_REVIEW → TERMINATION_REQUESTED` 进终止链；直达 `→ TERMINATED` 只保留复核驳回/超时未生效（无外部副作用）。 |
| **C-2** | `EXPIRED` 是 **`ReviewGate.status`**；TaskRun 保持 `AWAITING_REVIEW`，随后 `TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)`；TaskRun 无 `EXPIRED` 状态。 |
| **C-3** | **复核恢复不新增 attempt**：同 `attemptNo`/`attemptKey`/`dispatchKey`，`resumeCount+1`；只有 `RETRY`/`REPLAY` 递增 `attemptNo`。 |
| **C-4** | 按 **H-8 ①**：旧锚 `ROTATING` 窗口 **≤7d**（与 S-F overlap 7d 一致）；补 `trustEpoch`、快照水位、"吊销=安全失败 / 窗口结束=时效性 UNKNOWN"两条独立失效路径。 |
| **C-5** | 全模块 Action 盘点：canonical **74** = 种子 **36** + 新增 **38**（其中 `mkt.tool.review` 为 GW 条件项；另 1 独立条件 `run.lease.read`）；P5 "只加 owner / 新增 3～4 条"的影响判断**不成立**；13 组改名/收敛 + 3 组废弃/并存/不登记。 |

---

## 3. 阅读顺序

1. [`third-round-check.md`](./third-round-check.md) §0（结论摘要）→ §11（进入判定）→ §2～§9（逐项证据）。
2. [`remaining-blockers.md`](./remaining-blockers.md) §0（门槛）→ §1～§3（按责任人）→ §4（退出条件）。
3. 补丁语义与精确文本：[`c1-c5-fix.md`](./c1-c5-fix.md) §0 → §1（C-1）→ §2（C-2）→ §3（C-3）→ §4（C-4）→ §5（C-5）。
4. 历史输入：
   - [second-round/remaining-blockers.md](../second-round/remaining-blockers.md) §4
   - [second-round/second-round-check.md](../second-round/second-round-check.md) §1/§3
   - [adopted-decisions.md §7](../../../decisions/adopted-decisions.md)（H-1～H-11）
   - [final-round/](../final-round/)（P1/P2/P3/P5、S、README 补丁矩阵）

---

## 4. 关键边界

- 所有补丁均为**文本**，未应用到 P1/P2/P3/P5/S/P9/P8 本体；任何文档不得写"已修复/已应用"。
- SEC 注册表**零改动**；本文不宣称任何 Action 已 `REGISTERED`；C-5 的 74 条是**设计盘点**，不是登记结果。
- H-1～H-11 依据 `adopted-decisions.md §7` 的记录使用，**不代替** `design-review-decision-table.md` 的签批；签批栏仍为空。
- C-4 的 7d 窗口是 H-8 ① 的硬上限；受影响节点须在 7d 内完成换发/复证，未完成节点新任务 `UNKNOWN` 阻断（不终止运行中）——这是接受面，不是新漏洞。

---

## 5. 三轮回执结论

- **契约侧三轮回执：已执行**（只核 C-1～C-5 + 8 点差异项；结果见 [`third-round-check.md`](./third-round-check.md)）。
- **Human 三评审点：PD 侧可分模块进入（MKT/AUTO/RUN/FLT，带条件）；契约侧不可整体进入。**
- **设计基线冻结：不可以**（补丁未应用、SEC 未会签、Manager 未回写、4 PD 仍有页 ID/旧 Action 残留）。

详见 [`third-round-check.md`](./third-round-check.md) §11 与 [`remaining-blockers.md`](./remaining-blockers.md)。

---

## 6. NOT RUN

- 未应用任何补丁；未改任何契约本体、代码、Migration、SEC 注册表、PD、ADR、架构基线。
- 未建表/API/Action/事件；未实现 ReviewGate/修订/终止链/CA/信任锚。
- 未跑 E1/E2/E3、压测、安全测试。
- 未 commit/push；未伪造 Human/SEC/Manager 确认。
