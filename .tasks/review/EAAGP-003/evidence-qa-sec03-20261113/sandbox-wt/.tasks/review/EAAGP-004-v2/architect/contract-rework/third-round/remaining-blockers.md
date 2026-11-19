# 三轮回执剩余阻塞清单（EAAGP-004-v2）

- 文档状态：`proposed`（**未经 Human/Manager 审批；不构成实施授权**）
- 日期：2026-11-12
- 配套：[third-round-check.md](./third-round-check.md)（逐项判定与证据）
- 用途：把三轮回执确认的剩余项按**责任人**拆成可执行清单，并区分"阻塞 Human 三评审点"与"仅阻塞冻结"
- 边界：只列事项与验收口径；不改契约/PD/注册表/ADR；不 commit/push；**不伪造确认**。

---

## 0. 门槛定义

| 门槛 | 含义 | 当前 |
|---|---|---|
| **G-A：PD 分模块 Human 三评审点** | 4 个 PD 包可提交 Human 评审（页面结构/高保真/交互） | ⚠️ 可，带 §1 的 A-1～A-5 五项回写 |
| **G-B：契约评审** | P1/P2/P3/P5/S 可作为评审基线 | ❌ 不可（C-1/C-3/C-4 本体未应用、C-5 P5 未改、C-6/C-7 未回写） |
| **G-C：设计基线冻结** | Human 签批 + Manager 记录 | ❌ 不可（SEC-1～SEC-8、M-1～M-11、H-1～H-11 未落） |

> 结论：**只满足 G-A 的条件，不满足 G-B/G-C。** 因此总判定为"需返工（轻量）"。

---

## 1. 阻塞 G-A 的项（PD 侧 A-1～A-5，评审前）

| # | 责任 | 事项 | 证据 | 验收 |
|---|---|---|---|---|
| **A-1** | AUTO PD | `run.review.decide` → `mkt.automation.review` | [pd-auto/01-page-inventory-and-ia.md](../../../pd-auto/01-page-inventory-and-ia.md) L103 | 该包无 `run.review.decide` |
| **A-2** | AUTO PD | `mkt.audit.read` → `sec.audit.read`（2 处） | 同上 L104；[06-design-handoff.md](../../../pd-auto/06-design-handoff.md) L120 | 该包无 `mkt.audit.read` |
| **A-3** | FLT PD | `mkt.audit.read` → `sec.audit.read`（原型 3 角色 caps） | [prototype/flt-prototype.html](../../../pd-flt/prototype/flt-prototype.html) L494–496 | 原型无 `mkt.audit.read` |
| **A-4** | MKT PD | 原型 `MKT-11` → `MKT-10`（2 处） | [prototype-mkt.html](../../../pd-mkt/prototype-mkt.html) L595/L1309 | 原型无 `MKT-11`（除历史决策引用） |
| **A-5** | FLT PD | suspend/revoke 的 Action 口径统一：`mkt.resource.suspend`（暂停）/`mkt.resource.revoke.request`（吊销） | [functional-points.md](../../../pd-flt/functional-points.md) L72/L77 仍用 `mkt.resource.manage`；[design-handoff.md](../../../pd-flt/design-handoff.md) L132–133 已部分改 | 同一包内两表一致，且采用 canonical §5.3 #44/#45 |

> A-1～A-5 均为**标签/口径修正**，不改页面结构或交互；可在评审前由对应 PD 一次提交。

---

## 2. 阻塞 G-B 的项（契约本体；冻结前必须，评审前建议至少应用）

### 2.1 Architect（补丁应用）

| # | 事项 | 补丁 | 验收 |
|---|---|---|---|
| **B-1** | P1 §2.4/§7/§5.2/§9 + P3 §2.2/§4/§5 的 C-1 唯一出口 | P-C1-01～09 | P1/P3 注释不再把"订阅停止/撤权/停用/资源安全失败"挂在 `AWAITING_REVIEW → TERMINATED` |
| **B-2** | P1 §2.3/§5.2/§7/§9 的 `EXPIRED` 对象区分 | P-C2-01～07 | `TaskRun.status` 无 `EXPIRED`；gate 先 `EXPIRED` 再 `TERMINATED` |
| **B-3** | P1 §4 恢复语义 + P2 `resume_count`/`RESUMING`/`TERMINATED_UNCERTAIN` | P-C3-01～10 | P1/P2 统一"仅 RETRY/REPLAY 递增 attemptNo"；恢复行数不变 |
| **B-4** | S 旧锚 7d + `trust_epoch` + 快照水位 + 两条失效路径 | P-C4-01～13 | S 无 `not_after ≤ 切换时点 + 90d`；`rotating_ends_at ≤ switchedAt+7d`；`trustEpoch` 单调 |
| **B-5** | P5 影响表/§4.2/§4.3/§4.5 指向 74 条 canonical | P-C5-01～11 | P5 不再写"仅加 owner / 新增 3～4 条"；`sec-read-models §4.3` 不再维护第二份种子 |
| **B-6** | C-6：`integration-of-f37-f38.md` 补丁号 | 文本修 | L32/L33/L48/L521–522 = P-B7-04 / P-B8-07 |
| **B-7** | C-7：final-round README 矩阵 + `sec-read-models` L501 | 文本修 | 拆 `trust-root-contract.md` / `sec-read-models.md` 两行；L501 不留 `TERMINATED_PARTIAL` |
| **B-8** | C-8/C-9/C-10（顺带） | 文本修 | §5 = P-B7-03 + P-LS-02；P-PQ-01"替换第 7 条"；P6 删除错指 |
| **B-9** | H-1/H-2 状态文案 | 文本修 | P1 §5.3 不再"待 Human 拍板"；P3 L40/L344 不再"待 Human 签批" |

### 2.2 Architect / 架构文档（`TERMINATED_PARTIAL` 清理）

| # | 文件 | 行 | 处置 |
|---|---|---:|---|
| **B-10** | [immediate-termination.md](../../immediate-termination.md) | 6 | 应用 P-AX-03/04/06 |
| **B-11** | [sec-read-models.md](../sec-read-models.md) | 1（L501） | 改 `TERMINATED`/`UNCERTAIN` 或删除样例 |
| **B-12** | [attestation-expiry-semantics.md](../b4-b7-b8/attestation-expiry-semantics.md) | 2（L112/L184） | `TERMINATED + partial 标记` |
| **B-13** | [adr-drafts.md](../../adr-drafts.md) | 3 | 与 ADR-14 定稿同步 |
| **B-14** | [module-impact-plans/run.md](../../module-impact-plans/run.md) | 1 | 状态机列表去掉该状态 |
| **B-15** | [tech-solution-v1.2-changes.md](../../tech-solution-v1.2-changes.md) | 1 | 同上 |

---

## 3. 阻塞 G-C 的项（SEC / Manager / Human）

### 3.1 SEC（主责）

| # | 事项 | 影响 |
|---|---|---|
| **C-1** | `TRUST_SNAPSHOT` purpose 是否新增（SEC-1） | S-B 快照无签名载体 |
| **C-2** | `dsh-auth:verify` 是否 Action 化（SEC-2） | 注册表条目数 |
| **C-3** | 事件号原子序列 / `externalIncidentRef` 唯一性（SEC-3） | S-D 验收 7 |
| **C-4** | 平台 CA 密钥托管（SEC-4） | S-A 实现前提 |
| **C-5** | Action 登记：36 种子 + 38 新增 + 13 组收敛 + `owner` + SoD（SEC-5） | C-5 验收；未登记 Action 上线即 403 |
| **C-6** | P05 资源吊销视图 + P11 `SECURITY_INCIDENT` 关联链（SEC-6） | S-C 冻结前必须 |
| **C-7** | **对本轮 4 项会签**：P4 Event 无 Lease / P5 方案 A / S-B 快照 / R-05 202（SEC-7） | 二轮/三轮 FAIL 点全部依赖 SEC 表态 |
| **C-8** | `mkt.revocation.read` → `sec.revocation.read`，`mkt.audit.read` → `sec.audit.read`，`mkt.automation.subscribe.approve` → `mkt.automation.approve`（SEC-8） | pd-sec 仍用旧名（01 L38/L41、04 L63/L85–87、06 L23–24/L128、12 L192） |
| **C-9** | **C-4 会签**：旧锚 `ROTATING ≤7d` + `trustEpoch` + 两条失效路径 | C-4 不能停在 Architect 定稿 |
| **C-10** | pd-sec 清理 `TERMINATED_PARTIAL`（05 L48、11 L135、prototype 5 处）；补 CA source 轮换/快照水位页面或字段 | pd-sec 与 P3 冲突 |
| **C-11** | pd-sec 的 Lease/ToolGrant 归属改 DELIV（写）/RUN（读）/FLT（校验） | 与 P4 一致 |

### 3.2 Manager（回写；不阻塞契约评审，阻塞冻结）

| # | 事项 |
|---|---|
| **D-1** | A7 独立行 + `market_pool_member` 不建措辞入 Decision Log（M-1） |
| **D-2** | OQ 编号回写：`OQ-closure` / `open-questions` / `decision-log` L84/L109/L113/L114 / `adr-drafts` L166/L208/L235 / `docs/adr/0012` L27 勘误注；OQ-50/51 登记（M-2） |
| **D-3** | T4-RUN/T4-DELIV Lease 归属与 AC 重编号（M-3） |
| **D-4** | `pd-baseline-summary` / `module-impact-plans/mkt.md` 回写（M-4） |
| **D-5** | 架构基线 3 处 Pool/Lease/复核归属回写（M-5） |
| **D-6** | G2/OQ-A04、OQ-FLT-03、OQ-PD-DLV-16 关闭记录（M-6） |
| **D-7** | `integration-of-f37-f38.md` 补丁号回写（M-7） |
| **D-8** | `pd-baseline-summary` §1 计数回写：MKT 16→18 / 35→49；AUTO 9→2 / 44→23；RUN 27→34；FLT 24→25（M-8） |
| **D-9** | **旧页面 ID ↔ 新页面 ID 映射表**并批量回写：MKT-11→MKT-10；MKT-09/10/11→MKT-08/09/10；P18/P19→RUN-01/03；P01/P02→SEC（M-9 / H-9） |
| **D-10** | 补丁应用顺序补 B8/`sec-read-models` 与 S 的依赖（M-10） |
| **D-11** | 组织后续回执（M-11） |

### 3.3 Human（不代签）

| # | 事项 | 现状 |
|---|---|---|
| **E-1** | H-1～H-11 在 `design-review-decision-table.md` 落笔 | 签批栏为空；仅 `adopted-decisions.md §7` 记录 |
| **E-2** | OQ-50（10s）/ OQ-51（30s） | 提案，未登记 |
| **E-3** | S-A～S-F 签批 | "Human 修正版"为转述，非签批 |
| **E-4** | H-9 页面 ID 映射表 / H-10 ADR-0012 勘误注 授权 | 待授权 Manager 执行 |

---

## 4. 退出条件（建议）

### 4.1 进入 G-A（分模块 Human 三评审点）

- §1 的 A-1～A-5 全部完成（或评审材料附"旧名/页 ID 勘误表"，且 Human 接受带勘误评审）。
- 否则：不建议把 AUTO/FLT/MKT 原型作为"可确定性验收"的槽位依据。

### 4.2 进入 G-B（契约评审）

- §2.1 B-1～B-5 至少**应用 P-C1/C2/C3/C4/C5**；B-6～B-9 完成。
- §2.2 B-10～B-15 清理完毕，或明确"补丁未应用"而**不把对应文件作为评审基线**。

### 4.3 进入 G-C（冻结）

- G-B 全部满足；
- §3.1 C-1～C-11 有 SEC 会签/登记/页面落点；
- §3.2 D-1～D-11 回写完成；
- §3.3 E-1～E-4 有 Human 签批记录。

---

## 5. 计数与事实（本轮）

| 项 | 数值 |
|---|---:|
| 8 点差异项判定 | PASS 1（C-12/C-13）、PARTIAL 2（C-2/C-5）、FAIL 5（C-1/C-3/C-4/C-6+C-7/C-11） |
| PD R1～R5 | 18/18 PASS（PD 侧）；4 处残留文本 |
| `TERMINATED_PARTIAL` | 核对前 21 文件 / 68 行；非归档 9 文件 / 21 行（本文档自身引用不计） |
| `MKT-11` | 4 PD 交付文件 67 处（MKT 11 / AUTO 48 / FLT 8）；核对前全库 92 处 |
| `P0_NOT_ALLOWED` / `STOPPED_UNEFFECTIVE` | 活文件 0 / 0（仅二轮归档） |
| Action canonical | 74 = 36 + 38；另 1 条件（`run.lease.read`）；4 PD 命中 34 条，旧名 4 处（6 token） |
| 补丁数 | C-1 9 + C-2 7 + C-3 10 + C-4 13 + C-5 13（含 02b/02c）= 52 |

---

## 6. NOT RUN

- 未应用任何补丁；未改契约/PD/注册表/ADR/架构基线；未 commit/push。
- 未跑 E1/E2/E3、压测、安全测试；未验证阈值。
- 未代替 Human/SEC/Manager 做任何确认。
