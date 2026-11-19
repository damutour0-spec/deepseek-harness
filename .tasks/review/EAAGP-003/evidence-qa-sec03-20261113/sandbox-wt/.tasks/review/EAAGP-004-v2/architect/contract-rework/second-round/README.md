# 契约修订二轮联合校验（EAAGP-004-v2）— 交付索引

- 文档状态：`proposed`（**二轮联合校验产物；未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12
- 角色：Architect Agent（二轮联合校验轮）
- 校验对象：
  - 契约侧：`contract-rework/final-round/`（P1～P11 + S）；`contract-rework/b4-b7-b8/`（B4/B7/B8 + F-37/F-38 补丁）
  - PD 侧：`pd-mkt/10-rework-response.md` + `pd-mkt/05/06`；`pd-auto/README.md` + `pd-auto/04/06`；`pd-run/README.md §0` + `pd-run/ui-state-matrix.md`、`pd-run/design-handoff.md`；`pd-flt/integration-context.md §11`、`pd-flt/functional-points.md`、`pd-flt/ui-state-matrix.md`、`pd-flt/design-handoff.md`
  - 决策侧：`decisions/adopted-decisions.md`（A1-A6 / B1-B2 / C1-C3 / D1-D3 / E1-E2 / F1-F2 / G1-G6 + N1-N12 + §6 S-A～S-F）
- 边界：本目录**只写校验结论与返工清单**；未改生产代码、Migration、SEC 注册表、PD 文件、`docs/adr`、架构基线；未 commit/push；**未伪造 Human/SEC/Manager 确认**（决策表签批栏仍为空，见 `remaining-blockers.md` §1）。

---

## 1. 文件

| 文件 | 内容 |
|---|---|
| [second-round-check.md](./second-round-check.md) | final-round README 的 **8 点校验**逐项结论（PASS/PARTIAL/FAIL）+ 证据；4 个 PD 对 adopted-decisions 的**逐项落实矩阵**；本轮**新发现的契约内部缺陷**（A 类 5 条 / B 类 8 条）；跨模块页面 ID 漂移 |
| [remaining-blockers.md](./remaining-blockers.md) | **剩余阻塞清单**（Human / SEC / Manager / Architect 四类）+ 逐 PD 返工项与验收口径 + **最终结论**（可进入 Human 三评审点范围） |

## 2. 一句话结论

**8 点校验：0 PASS（完整）、3 PARTIAL、5 FAIL**；契约侧内容覆盖完整且诚实标注 proposed，但存在 **5 处契约内部硬冲突**（P1/P3 的 STOPPED 边、P1 的 EXPIRED 指向、P1/P2 的恢复 attemptNo、S-A 的 90d 双信任窗口、S/P5 与 PD 的 Action 集合不一致）；PD 侧 4 个包**均未吸收 final-round 契约的新产物**（`ReviewHold`、`lineageId`、`attemptKey`、`market_dispatch_attempt`、`OQ-50/51`、`sec.revocation.read` 在 PD 包中**零引用**），且 RUN/MKT/SEC 仍把 `TERMINATED_PARTIAL` 当状态、FLT 仍把 B7/B8/B5 标 OPEN。

**结论**：**不能进入基线冻结**；**Human 三评审点建议分两批**——MKT/AUTO/RUN 可带"评审期必修 13 项"进入，**FLT 必须先做一轮定点返工**（B7 三分法、B8 吊销双人复核/事件号、P11 池状态语义三项属"冻结前必须"）。
