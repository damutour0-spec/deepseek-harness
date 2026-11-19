# P10 Decision Log 核对：A7 与 FLT-D1～FLT-D5 入 Log（已完成项核对）

- 文档状态：`proposed`（EAAGP-004-v2 契约修订轮 final-round；**核对报告 + 最小补丁建议**）
- 日期：2026-11-12
- 主责：Architect Agent（核对）；**Manager** 维护 Decision Log、执行回写
- 来源：`decisions/consolidated-summary.md` §4 N1/N2、§6 P10；`decisions/adopted-decisions.md` N1/N2（"已完成"）
- 边界：**只写本文件**；不改 `decision-log.md`/`docs/adr`/架构基线/PD；不 commit/push；不伪造 Manager 记录。
- 结论先行：**主体已完成**（FLT-D1～D5 已在 Decision Log §K 以 `CONFIRMED` 落账）；**但 A7 没有独立条目、FLT-D5 缺"删除 `market_pool_member`"的明确措辞**，另有 4 处旧文件仍把 Pool/Lease/复核/终止归 MKT，需要 Owner 回写（本文件只给清单）。

---

## 1. 核对结论表

| # | 核对项 | 期望 | 现状（已逐行核对） | 判定 |
|---|---|---|---|---|
| V1 | FLT-D1～D5 入 Decision Log | 5 条，`CONFIRMED` | `decision-log.md` §K L119–L133：D1 池归 FLT；D2 双入口同页；D3 配置=平台运维/调度=AUTO 值班；D4 既有页复用；D5 不物化/全局并发/跨池不可相加 | ✅ **已完成** |
| V2 | 编号消歧（原 D1～D5 → FLT-D1～D5） | 不再与阶段一 D1–D5 撞号 | §K L122 明确"原 D1～D5 与阶段一撞号，重编号为 FLT-D1～FLT-D5"；阶段一 D1–D5 仍在 §A L12–L16 | ✅ **已完成** |
| V3 | **A7 池归属**写入 Log | 独立可检索条目 | 内容已由 **FLT-D1** 覆盖（"ExecutionPool 归 FLT；AUTO 只调度；池表归 FLT"），但 Log 中**没有 "A7" 字样** | ⚠️ **实质完成，标签缺失** |
| V4 | N2：D5 对应"删除 `market_pool_member`" | Log 明确"不建/删除成员表" | §K L130 只写"池↔资源动态派生不物化；容量按资源全局并发；跨池不可相加"，**未出现 `market_pool_member`** | ⚠️ **需补一句** |
| V5 | `tech-solution-v1.2-changes.md` L78 仍写 owner=MKT | 应改为 FLT | 现状 L78 = `**FLT**`，并注"（D1：池定义/配置归 FLT；AUTO 只调度；`market_pool_member` 不物化）"；L128 = `execution_pool → flt_pool → **FLT-D1 归 FLT**` | ✅ **已同步**（汇总 §4 N1 的"仍写 MKT"**已过时**） |
| V6 | `architecture-design-package.md` 池归属 | FLT | L182 = `ExecutionPool | **FLT**`；L282 = `flt_pool … FLT-D1 归 FLT` | ✅ 主体已同步 |
| V7 | 同上：其它段落 | 不得再写 Pool 归 MKT | **L204** mermaid：`MKT 域: Listing/Grant/Subscription/Pool/Session/Manifest/Lease/ToolGrant` ❌；**L244** `MKT Automation | Subscription/Pool/调度绑定/复核` ❌；**L520** `MKT | …Pool/Session/Manifest/Lease/ToolGrant/调度/复核/终止全套新增` ❌ | ❌ **未同步（3 处）** |
| V8 | `module-impact-plans/mkt.md` 新增对象 | 不得含 Pool / Lease | L34（MKT-01 对象清单）含 `Pool`、`Lease`；L36（MKT-03 状态机）含 `Lease`；L19 把 `SessionLease / ToolGrant` 列为 MKT 新增 | ❌ **未同步**（Lease 部分见 P4 W-2） |
| V9 | ADR-9（accepted）把 ExecutionPool 列入 AUTO | 与 FLT-D1 冲突需处置 | `docs/adr/0007` 仍为 accepted；§K L132 已记录冲突"真实成立" | ⚠️ **冲突已登记，未处置**（ADR 正文**不得**由本文件改） |
| V10 | 切片 S5 含 `market_pool` | 与"不建成员表/池归 FLT"一致 | 未在本轮核对范围内（`implementation-slices.md` 需 Owner 自查） | — |

---

## 2. 最小补丁建议（Manager 执行）

> 目的：让"按 A7 检索"与"按 `market_pool_member` 检索"都能命中，不留"内容对但标签缺"的坑。

### P-DL-01 `decision-log.md` §K 追加 A7 别名与成员表措辞

**位置**：§K 表（L124–L130）之后、"**冲突核对**"（L132）之前。

**原文（锚点）**：

```text
| FLT-D5 | 池↔资源动态派生不物化；容量按资源全局并发；跨池不可相加 | CONFIRMED |

- **冲突核对**：ADR-9（accepted）把 ExecutionPool 列入 AUTO、架构包 §5.1 归 MKT、切片 S5 含 `market_pool`，与 FLT-D1 冲突（**真实成立，非 PD 冒用**）；技术方案 §8 为唯一权威。
```

**替换为**：

```text
| FLT-D5 | 池↔资源动态派生不物化；**`market_pool_member`/`pool_member`/`flt_pool_member` 一律不建**；容量按资源全局并发；跨池不可相加 | CONFIRMED |

- **A7 对照**：四方新增拍板项 **A7**（池归属）= **FLT-D1**（`execution_pool` 的定义与配置归 FLT，AUTO 只调度使用）。两处指同一决策；写入 Log 时以 **FLT-D1** 为主键、**A7** 为别名，检索两者均可命中。
- **冲突核对**：ADR-9（accepted）把 ExecutionPool 列入 AUTO、架构包 §5.1 归 MKT、切片 S5 含 `market_pool`，与 FLT-D1 冲突（**真实成立，非 PD 冒用**）；技术方案 §8 为唯一权威。
  - **ADR-9 的处置**（不得由 Architect 改 accepted 正文）：由 Manager 在 Human 评审点提出——建议以**解释注/Decision Log 条目**记录"ADR-9 关于 ExecutionPool 归属的表述由 FLT-D1 取代"，或走 ADR 修订流程；在 Human 确认前，实现以 FLT-D1 为准，ADR-9 该句视为**与现决策不一致**。
```

> 该补丁**不新增决策**，只是把已 `CONFIRMED` 的内容补齐标签与表名。

### P-DL-02 若 Manager 偏好"独立 A7 行"（可选）

若希望 A7 独立成行（而非别名），改为在 §K 表末追加：

```text
| A7（= FLT-D1） | `execution_pool` 定义/配置归 FLT，AUTO 只调度使用；池表归 FLT | CONFIRMED |
```

> 二选一；**不要**同时保留两行，避免"同一决策两条记录"。

---

## 3. 旧表述回写清单（Owner 执行，本文件不改）

| # | 文件/位置 | 现状（原文锚点） | 应改为 | Owner |
|---|---|---|---|---|
| W1 | `architecture-design-package.md` L204（mermaid） | `MKT 域: Listing/Grant/Subscription/Pool/Session/Manifest/Lease/ToolGrant` | `MKT 域: Listing/Grant/Subscription`；`FLT 域: Pool/DSHResource`；`DELIV 域: Session/Manifest/Lease`；`GW 域: ToolGrant` | Architect（需 Manager 批准架构基线回写） |
| W2 | 同上 L244 | `MKT Automation | Subscription/Pool/调度绑定/复核` | `MKT Automation | Subscription/调度绑定（只读）`；`复核 → RUN`；`Pool → FLT` | Architect + Manager |
| W3 | 同上 L520 | `MKT | …Pool/Session/Manifest/Lease/ToolGrant/调度/复核/终止全套新增` | 按 A5/A6/FLT-D1 拆分：MKT = Listing/Grant/Subscription；Pool/Resource = FLT；Session/Manifest/Lease = DELIV；ToolGrant = GW；调度 = AUTO；复核/终止记录 = RUN | Architect + Manager |
| W4 | `module-impact-plans/mkt.md` L34/L36 | MKT-01/MKT-03 对象清单含 `Pool`、`Lease` | 删除 `Pool`（→ FLT）、`Lease`（→ DELIV）；保留 `Listing/Grant/Subscription/TriggerDispatch/Review(只读投影)/Compensation(只读)` | Architect（P4 W-2 已覆盖 Lease 行） |
| W5 | `module-impact-plans/mkt.md` L19 | `SessionLease / ToolGrant | 新增` | 见 P4 W-2 | Architect |
| W6 | `implementation-slices.md` S5 | 若含 `market_pool`/`market_pool_member` | 改为 `flt_pool`（不建成员表） | Architect + Manager |
| W7 | `docs/adr/0007`（ADR-9） | ExecutionPool 列入 AUTO | **不改正文**；由 Manager 提 Human 决定"解释注 vs 修订" | Manager + Human |
| W8 | `pd-*`（MKT/AUTO/FLT PD） | 池页/AUTO 池页文案 | 以 FLT-D1/A4/A7 为准（AUTO 删池页） | 各 PD |

> 说明：W1–W3 属**架构基线文档**，按本任务边界**不得直接修改**；需 Manager 授权后在专门回写轮执行。W4/W5/W6 属 Architect 自己的影响方案/切片，可在下一轮 Architect 返工中自行回写。

---

## 4. 与 P5（对象权威）的交叉核对

| 主题 | P5 结论 | P10 核对 | 一致？ |
|---|---|---|---|
| Pool 权威 | FLT | FLT-D1/D5 已 CONFIRMED；技术方案 L78/L128 已 FLT | ✅ |
| Resource 权威 | FLT | FLT-D1 已含"池表归 FLT"；资源表未单独在 Log 记，但 D5/候选契约已按 FLT 口径 | ✅（建议 P5 条目落地时一并入 Log） |
| ReviewTask / TerminationRecord | RUN | A6/D2（P18/P19 归 RUN）已 CONFIRMED；Log 无"ReviewTask 权威"字样 | ⚠️ 待 Human 确认 P5 后补 Log |
| Compensation | RUN（台账） | OQ-SEC-07 仍 OPEN；Log 无记录 | ⚠️ 不关闭 OQ、不入 Log |

> 结论：P10 的"已完成"指 **N1/N2 所指的 A7/FLT-D1～D5**；P5 的新对象权威**不在 P10 范围内**，需 Human 拍板后另记。

---

## 5. 验收（人工核对，非代码）

1. `grep "FLT-D1"` 能命中 Decision Log，且内容与 FLT-D1 一致。
2. `grep "A7"` 能命中 Decision Log（别名或独立行）。
3. `grep "market_pool_member"` 能命中"一律不建"。
4. `grep "Pool"` 在 `architecture-design-package.md` 不再出现"归 MKT/在 MKT 域"的表述（W1–W3）。
5. `docs/adr/0007` **未被修改**（accepted 正文保持原样），冲突处置有 Manager/Human 记录。

> 以上为**文档核对**，非运行验证；本文件未执行 grep 以外的任何验证（grep 结果见 §1 行号）。

---

## 6. NOT RUN / 未执行

- 未修改 `decision-log.md`、`architecture-design-package.md`、`module-impact-plans/mkt.md`、`implementation-slices.md`、`docs/adr`、PD（补丁/回写未应用）。
- 未替 Manager 关闭/新增任何 Log 条目；未替 Human 处置 ADR-9 冲突。
- 未 commit/push；未伪造 Human/Manager 确认。
