# C-1～C-5 补丁应用报告 + C-6/C-7/C-11 回写 + `TERMINATED_PARTIAL` 清理（third-round）

- 文档状态：`proposed`（**Architect 补丁应用轮产物；未经 Human/Manager 审批；不构成实施授权**）
- 日期：2026-11-12
- 主责：Architect Agent（补丁应用轮）
- 输入：
  1. [c1-c5-fix.md](./c1-c5-fix.md)（精确补丁 P-C1-01～09、P-C2-01～07、P-C3-01～10、P-C4-01～13、P-C5-01～11）
  2. [third-round-check.md](./third-round-check.md)（逐项判定与证据）
  3. [remaining-blockers.md](./remaining-blockers.md)（B-1～B-15、A-1～A-5、C/D/E 清单）
- 边界（本轮实际遵守）：**只改契约/架构文档/PD 文本**；**未改**生产代码、Migration、SEC 注册表、`docs/adr` 正文、架构基线；未 commit/push；**未伪造** Human/SEC/Manager 确认。
- 效力：本文件记录的是**"补丁文本已落到工作区文件"**，**不等于**签批、冻结、SEC 会签或实现完成。所有文档仍为 `proposed`；ADR 全部保持 `proposed`。

---

## 0. 结论总表

| 项 | 补丁/改写 | 已落文件 | 落点 | 说明 |
|---|---|---|---|---|
| **C-1** STOPPED 唯一出口 | P-C1-01～09（9） | **9/9** | P1、P3 | 直达边只保留"复核结论本身"；外部终止只经 `TERMINATION_REQUESTED` |
| **C-2** `EXPIRED` 归 gate | P-C2-01～07（7） | **7/7** | P1、P3 | TaskRun 8 态无 `EXPIRED`；gate 先 `EXPIRED` 再 `TERMINATED` |
| **C-3** 恢复不新增 attempt | P-C3-01～10（10） | **10/10** | P1、P2 | `resumeCount`/`resume_count`/`RESUMING`；仅 RETRY/REPLAY 递增 attemptNo |
| **C-4** 旧锚 ≤7d + trustEpoch | P-C4-01～13（13） | **13/13** | S | S 中 `not_after ≤ 切换时点 + 90d` = **0 处**；新增 7d 硬约束/`trust_epoch`/快照水位/两条失效路径 |
| **C-5** Action 74 盘点 | P-C5-01～11（11） | **9/11 落文件**；P-C5-10/11 **按设计无目标文件** | P5、`sec-read-models`、P9 | P-C5-10（消费方改名清单）、P-C5-11（T4-CGATE 校验要求）属 PD/Manager/SEC 执行项，见 §7 |
| **C-6** 补丁号 | 5 行引用（4 组） | **已回写** | `integration-of-f37-f38.md` | P-B7-01/02→**P-B7-04**；P-B8-03→**P-B8-07**；§5/§8 合并处用 **P-B7-03/04**（见 §2 说明） |
| **C-7** 矩阵 + `sec-read-models` | 2 项 | **已回写** | `final-round/README.md`、`sec-read-models.md` L500 | 拆出 `sec-read-models.md` 行；L500 `TERMINATED + isPartial` |
| **C-11** 页面 ID | `MKT-11`→`MKT-10` | **62 处 token + 2 组三元编号** | 4 PD 包 + P2/P9 + `adopted-decisions.md` A2 | 历史记录与 OQ 编号保留，见 §3 |
| **`TERMINATED_PARTIAL` 清理** | 9 个非归档文件 | **9/9 → 0 处**（21 行） | 架构 6 + pd-sec 3 | 改为 `TERMINATED + isPartial` 语义或删除该状态/事件/映射键 |
| **H-1/H-2 状态文案** | P1 §5.3、P3 L40/L344 | **已改** | P1、P3、README、P5 | 改为"已定（H-1=A / H-2=B）"，同时保留"签批表仍为空、不代签" |

**改动文件总数：37**（契约/架构/决策 15 + PD 22）。完整清单见 §6。

---

## 1. 逐项应用记录

> 所有替换都先 `Select-String` 确认锚点存在再替换（不按行号盲改）；下表"行号"为**应用后**当前行号。

### 1.1 P1 `final-round/p1-review-gate.md`

| 补丁 | 落点（应用后） | 结果 | 验证 |
|---|---|---|---|
| P-C1-01 | L115–116（§2.4 状态表） | 拆为两行：`AWAITING_REVIEW → TERMINATED` **仅复核结论本身**；新增 `→ TERMINATION_REQUESTED` **仅外部终止事件** | grep L115 无"订阅停止" |
| P-C1-01 注 | L121 | 新增"C-1 单出口规则"引用块 | — |
| P-C2-03 | L123 | 新增"C-2 对象区分"引用块（`EXPIRED` 属 gate/ReviewTask，非 TaskRun） | — |
| P-C1-02 | L239–240（§7） | 订阅 STOPPED 行改为"**唯一出口** …→ TERMINATION_REQUESTED → TERMINATING → TERMINATED"；Grant/租户撤销行改为经终止链 | grep 无"直达" |
| P-C1-03 | L206（§5.2 A-7） | STOPPED/EXPIRED/撤销 → ReviewTask `CANCELLED`、gate `VOID`、运行经终止链；**不得**直达 | — |
| P-C1-04 | L415（§9 验收 8） | 断言运行经 `TERMINATION_REQUESTED → TERMINATING → TERMINATED`，且无直达记录 | — |
| P-C1-09 | L429（§10 影响行） | `immediate-termination §3.2` 行补"订阅停止只经 `TERMINATION_REQUESTED`" | — |
| P-C2-01 | L202（§5.2 A-3） | 到期 → `ReviewGate.status=EXPIRED`；TaskRun 不置 `EXPIRED`，随后 `TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)` | — |
| P-C2-02 | L242（§7 资源时效性过期） | gate 先 `EXPIRED`（TaskRun 运行态不变）→ 复核超时行终止；**TaskRun 无 `EXPIRED`** | — |
| P-C2-07 | L244（§7 复核超时） | 硬截止 → **gate `EXPIRED`** → `TaskRun → TERMINATED` | — |
| P-C2-04 | L106–107（§2.3 硬规则） | 追加第 5 条：`status=EXPIRED` ≠ TaskRun 终止 | — |
| P-C2-05 | L412（§9 验收 5） | 改为 gate `EXPIRED` → TaskRun `TERMINATED`；TaskRun 从不出现 `EXPIRED` | — |
| P-C3-01 | L72（§2.3 ReviewGate JSON） | 新增 `"resumeCount": 0` | grep `resumeCount` |
| P-C3-02 | L158（§4 步骤 4） | "新 attemptNo" → **同一 attempt 内恢复**、`resumeCount+1`、不新增 `market_dispatch_attempt` 行 | grep `新 attemptNo` = 0 |
| P-C3-03 | L162（§4 步骤 6） | 审计事件含 `{attemptNo, resumeCount, effectKey, leaseId}` | — |
| P-C3-04 | L172（§4 硬规则 5） | 新增"复核恢复不新增 attempt（C-3）" | — |
| P-C3-05 | L416（§9 验收 9） | 新增第 9 条：行数/attemptNo 不变、resumeCount 递增 | — |
| **附加（B-9）** | L208–210、L440、L445 | §5.3 标题"待 Human 拍板（N6）"→"决策状态（N6 → **H-1=A 已定**）"；§11 N6-1 决策人改"Human（H-1=A 已定）"；NOT RUN 尾句改为引用 `adopted-decisions §7`、签批栏仍空 | grep `待 Human 拍板` = 0 |

> **注**：P1 §8"精确补丁"小节中仍保留各补丁的**原文（锚点）**文本（含旧措辞），这是补丁文档结构而非契约正文；契约正文（§2–§7、§9–§11）已按上表更新。

### 1.2 P3 `final-round/p3-attestation-and-state.md`

| 补丁 | 落点 | 结果 |
|---|---|---|
| P-C1-05 | L126–142（§2.2 mermaid） | 整块替换：直达边注释改为"仅复核驳回/超时未生效（无外部副作用）"；外部终止唯一出口单列 |
| P-C1-06 | L151–153（§2.2 说明） | reason 区分 bullet 替换为"两个出口不得混用（C-1）"两条 |
| P-C2-06 | L154 | 追加"无 TaskRun `EXPIRED` 状态（C-2）"bullet |
| P-C1-07 | L321（§4 收敛表 D3 行） | 改为 `AWAITING_REVIEW → TERMINATION_REQUESTED`（经终止链）→ `TERMINATED(SUBSCRIPTION_STOPPED)`；直达边不用于订阅停止 |
| P-C1-08 | L336（§5 验收 6） | 订阅停止 → 经终止链；直达边仅 `REVIEW_REJECTED`/`REVIEW_EXPIRED_NOT_EFFECTIVE` |
| **附加（B-9）** | L40、L70、L271、L294、L347 | ① L40 "仍待 Human 签批"→"**已定（H-2=B）**"；② L70 P-AX-01 最终文本内"待 Human 拍板"→"已定 H-2=B"；③ L271 OQ-50/51 说明改为"H-4 已定 10s/30s，编号登记待 Manager(M-2)"；④ L294 "OQ-50 待 Human 拍板"→"OQ-50=10s 已定 H-4"；⑤ L347 N3-2 决策人→"Human（H-4 已定…）" |

### 1.3 P2 `final-round/p2-subscription-revision.md`

| 补丁 | 落点 | 结果 |
|---|---|---|
| P-C3-06 | L125（§3.1 三键表后） | 新增"attempt 与 resume 的边界（C-3）"bullet |
| P-C3-07 | L147、L151（§3.2 DDL） | `resume_count INT NOT NULL DEFAULT 0`；`status` 枚举补 `RESUMING`、`TERMINATED_UNCERTAIN` |
| P-C3-08 | L176（§3.3 派发事务步骤 7） | 复核恢复不 INSERT attempt，只 UPDATE `resume_count+1`/`status=RESUMING` |
| P-C3-09 | L190（§3.4 恢复行） | 改为"不新增 attempt；`attemptNo` 不变、`resumeCount+1`" |
| P-C3-10 | L410（§6 验收 9） | 新增第 9 条 |
| **附加（C-11）** | §5 影响表 | `PD（MKT-09/10/11、AUTO 子区）` → `PD（MKT-08/09/10、AUTO 子区）`（与 `adopted-decisions` A2 一致） |

### 1.4 S `final-round/s-sec-decisions.md`（C-4，13/13）

| 补丁 | 落点 | 结果 |
|---|---|---|
| P-C4-01 | L27（§1.1 解释行） | 旧锚 `ROTATING` **仅验签**、窗口 **≤7d**、到期 `RETIRED`、窗口后 `UNKNOWN` fail-closed |
| P-C4-02 | L26（§1.1 硬规则行） | 7d 为**硬上限**、不得延长到 90d、不得由 `sec.ca.manage` 自行延期 |
| P-C4-03 | L124（§2.1 S-A bullet） | 补"旧锚仅以 `ROTATING` 验签 ≤7d（H-8①）" |
| P-C4-04 | L174–176、L195、L197–198、L203 | `sec_trust_anchor` 增 `rotating_started_at`/`rotating_ends_at`/`verification_only`；`sec_ca_binding` 增 `trust_epoch`；DDL 后加 `CHECK (… ≤ 7 days)`；补"作用域仅 MTLS_CA"注 |
| P-C4-05 | L214–223（§2.5 规则 9.b） | 单事务+CAS 切换、`min(not_after, switchedAt+7d)`、已过期直接 `RETIRED`、两条独立失效路径不得合并 |
| P-C4-06 | L226–231（规则 10） | 新增 trustEpoch 五条（单调、+1 时机、只 bump trust_epoch vs 双 bump、证据/快照、快照仅可加速 PASS） |
| P-C4-07 | L259–260（§2.6 错误码） | 新增 `CA_ROTATING_WINDOW_EXCEEDED`（409）、`TRUST_ANCHOR_RETIRED`（503） |
| P-C4-08 | L287、L291、L295–296（§2.8 快照） | 步骤 3 加 `trustEpoch` 相等 + `revocationWatermark` 水位；新增步骤 7；追加两条 bullet（快照必须带 epoch/水位；`revocationSeq` 为提案、属 SEC-3） |
| P-C4-09 | L383（§2.13 T-2） | 补"旧锚 `ROTATING` ≤7d（H-8①，与 overlap 同值）；硬上限不得延长" |
| P-C4-10 | L481（§6 验收 3） | 改为"单一 source + 7d 窗口"综合验收 |
| P-C4-11 | L399（§2.14 已定列表） | 补"**旧锚 ROTATING ≤7d（H-8①）**" |
| P-C4-12 | L502（§7 表末） | 新增 R-1 残余风险行（7d 内需完成换发/复证；SEC+运维负责） |
| P-C4-13 | L92（§1.6 S-F 表） | 新增"旧锚 ROTATING 窗口（验签宽限）≤7d"行 |
| **校验** | grep `切换时点 + 90d` | **0 处**（`90d` 仅保留为证书有效期，属 S-F 策略值） |

### 1.5 P5 `final-round/p5-object-authority.md`（C-5，9 项落文件）

| 补丁 | 落点 | 结果 |
|---|---|---|
| P-C5-01 | L14（§0） | 结论改为：对象权威含 Session→DELIV、Tool*→GW（提案）；**canonical 74 = 种子 36 + 新增 38（另 1 条件）**；原"只加 owner / 3～4 条"判断不成立 |
| P-C5-02 | L95（§4.1） | `mkt.revocation.read` → `sec.revocation.read`（DEPRECATED 旧名） |
| P-C5-02b | L45–46（§2 表末） | 新增 Session、ToolRegistry/ToolGrant/ToolEvidence 两行 |
| P-C5-02c | L66（§3.1 优点） | 改为"已登记种子不改名；未登记的 `listing/session/tool/dispatch` 仍需新增登记与收敛" |
| P-C5-03 | L102（§4.2） | 只保留 `mkt.automation.review`（唯一）；`run.review.read`/`run.review.decide` 不新增 |
| P-C5-04 | L110–111（§4.3） | C-1 = H-3 已定；C-2 标"不采纳" |
| P-C5-05 | L120–138（§4.5） | 表 → "全量 74 条见 c1-c5-fix §5.3；本节只列批次 1（36 补 owner）/批次 2（38 新增）/批次 3（1 条件）" |
| P-C5-06 | L146–154（§5） | 影响表改为方案 A（H-3 已定）vs 方案 B（不采纳），登记量/批次/风险更正 |
| P-C5-07 | L158、L168 | §6 标题标"H-3 已定"；签批行 → "决策状态（不代签）"并逐条列 H-1～H-5 |
| **附加** | L32、L194–196 | §1 矛盾点改"已由 H-3 拍板"；§8 NOT RUN 改为"不代签、按 adopted-decisions §7 H-3 记录" |
| P-C5-10 / P-C5-11 | — | **无目标文件**（消费方改名清单 / T4-CGATE 机读校验要求），属 PD/Manager/SEC 执行项，见 §7 |

### 1.6 `sec-read-models.md`

| 补丁 | 落点 | 结果 |
|---|---|---|
| P-C5-08 | L210–212（§4.1 DDL） | `sec_action_registry` 增 `owner TEXT NOT NULL`（`module` 标历史命名空间） |
| P-C5-08 | L265–267（§4.3） | 标题改"指向全量盘点"；三条种子清单替换为指向 `c1-c5-fix §5.3` 的引用块（消除双源） |
| C-7 | L500（§10 样例） | `{"state": "TERMINATED_PARTIAL"}` → `{"state": "TERMINATED", "isPartial": true}` |

### 1.7 P9 `final-round/p9-subscription-fields.md`（P-C5-09）

| 补丁 | 落点 | 结果 |
|---|---|---|
| P-C5-09 | L191、L314、L358、L373、L397 | `mkt.automation.replay` → `mkt.automation.dispatch.replay`（5 处；L191 另加"（G3/P2；C-5 命名收敛）"） |
| **附加（C-11）** | L149、L371 | `MKT-11 订阅表单` → `MKT-10 订阅表单`（2 处） |

### 1.8 `final-round/README.md`（C-7 + 一致性）

| 项 | 落点 | 结果 |
|---|---|---|
| **C-7 矩阵拆分** | L81–82 | `trust-root-contract.md` 行去掉"取代 P-B8-01～05"；**新增** `sec-read-models.md §8 + §4.1/§4.3` 行（B8 P-B8-01～05 S 版重出 + P-C5-08），并注明 L500 已改 |
| §0 结论 | L14 | 改为"补丁已应用到本目录 P1/P2/P3/P5/S + P9/sec-read-models 的 C-5/C-7 部分；H-1～H-11 按 adopted-decisions §7 记录；**签批表仍空，不宣称已签批/冻结**" |
| §1 状态 | L22、L24、L26、L27、L30 | P1 N6=H-1=A；P3 时效定性=H-2=B；P5 H-3=方案 A + 登记量 36+38；P6 H-4=10s/30s（编号登记待 M-2）；P9 N10=H-5=C |
| 应用顺序 | L88、L90 | ⑪ P5 标"H-3 已定，可落"；新增"本轮已应用/未应用"引用块 |
| §3.1 Human 表 | L96–104 | 表头改"H-1～H-7 已按 adopted-decisions §7 记录；签批表仍为空，不代签"；H-3 行改"36 种子 + 38 新增（另 1 条件）" |

---

## 2. C-6 / C-7 回写

### 2.1 C-6 `b4-b7-b8/integration-of-f37-f38.md`

| 行 | 原文 | 改为 | 依据 |
|---|---|---|---|
| L32 | `§8 表 = **P-B7-01/02**` | `**P-B7-04**` | B7 §8 补丁号 = P-B7-04 |
| L33 | `§4.4 门禁清单 = **P-B8-03**` | `**P-B8-07**` | B8 §4.4 补丁号 = P-B8-07 |
| L48 | `B7 的 P-B7-01/02/03（§5/§8）与 B8 的 P-B8-03（§4.4）` | `B7 的 **P-B7-03/04**（§5/§8）与 B8 的 **P-B8-07**（§4.4）` | 该句同时覆盖 §5 与 §8，故保留 §5 的 **P-B7-03**；**不**把 §5 的补丁号并入 P-B7-04 |
| L521 | `由 B7 的 P-B7-01/02/03 打补丁` | `由 B7 的 **P-B7-03/04** 打补丁` | 同上（行目标是 §5 表 + §8 失败矩阵） |
| L522 | `§4.4 由 **P-B8-03** 打补丁` | `§4.4 由 **P-B8-07** 打补丁` | 同上 |

> 说明：`third-round-check` 把 L48/L521 概括为"P-B7-01/02→P-B7-04"。实测这两处行文包含 **§5 表**（P-B7-03）与 **§8 失败矩阵**（P-B7-04）两项，故按"两组都改正"处理为 **P-B7-03/04**；若只写 P-B7-04 会丢掉 §5 的正确补丁号。

### 2.2 C-7 `final-round/README.md`

- `trust-root-contract.md` 行：**只**保留 S §2 全量替换文本，明确"**不含** P-B8-01～05"。
- **新增** `sec-read-models.md` 行：`§8（§8.1/§8.2/§8.3）+ §4.1/§4.3`，补丁 = B8 `P-B8-01～05`（S 版重出）+ `P-C5-08`，并注明 L500 的 `TERMINATED_PARTIAL` 已改。
- `sec-read-models.md` L500 已改（见 §1.6）。

---

## 3. C-11：`MKT-11` → `MKT-10`

### 3.1 已回写（`MKT-11`→`MKT-10` token 共 **62 处**；另 2 组三元编号改写）

| 范围 | 处数 | 文件 |
|---|---:|---|
| pd-mkt | 4 | `prototype-mkt.html`（2）、`08-open-questions-and-not-run.md`（2） |
| pd-auto | **48** | `prototype/auto-console.html` 9、`01-page-inventory-and-ia.md` 10、`02-wireframe.md` 5、`03-high-fidelity-ui.md` 2、`04-ui-state-matrix.md` 2、`05-interaction-spec.md` 7、`06-design-handoff.md` 3、`07-screenshot-evidence.md` 3、`08-human-review-card.md` 2、`09-open-questions.md` 1、`README.md` 4 |
| pd-flt | **8** | `prototype/flt-prototype.html` 1、`design-handoff.md` 1、`functional-points.md` 2、`integration-context.md` 2、`review-agenda.md` 1、`review-focus.md` 1 |
| 契约 | 2 + 1 行三元 | `final-round/p9-subscription-fields.md`（2 处 token）、`final-round/p2-subscription-revision.md`（`MKT-09/10/11`→`08/09/10`，1 行三元） |
| 决策记录 | 1 行三元 | `decisions/adopted-decisions.md` **A2**：`MKT-09/10/11` → **`MKT-08/09/10`**（A4 原本已是 MKT-10） |

> 合计：token **62**（4 + 48 + 8 + 2）+ **2 组**三元编号（P2、A2）。

执行方式：正则 `(?<!H-)MKT-11` → `MKT-10`（UTF-8 no BOM 写回），避免误改 OQ 编号 `H-MKT-11`。

### 3.2 明确保留（不回写，附理由）

| 文件 | 处 | 理由 |
|---|---:|---|
| `pd-mkt/06-design-handoff.md` L187 | 1 | 是 Open Question 编号 **`H-MKT-11`**（`H-` 前缀），**不是页面 ID** |
| `pd-mkt/09-mkt-design-review.md` L48/164/221 | 3 | **评审归档**：记录二轮评审当时的页面编号，改写会重写历史证据 |
| `pd-mkt/10-rework-response.md` L15/50/51/65 | 4 | **旧号→新号映射记录**（L15 表格列正是"旧页面"）；改写会破坏映射语义 |
| `decisions/*-response.md`、`consolidated-summary.md`、`mkt-response.md` | — | 四方历史响应/汇总（决策归档），不在"4 PD 交付文件"范围 |

> **与核对文档"pd-mkt 11 处"的差异说明**：third-round-check §7.3 的 11 处 = pd-mkt 包内全部页面 ID 引用（含 09 评审归档 3 处、10 映射记录 4 处）；扣除这 7 处历史记录与 1 处 OQ 编号后，**活动交付文件实际回写 4 处**。A-4 的验收口径（"原型无 `MKT-11`，除历史决策引用"）已满足。
> **剩余**：`pd-auto/07-screenshot-evidence.md` 的**截图图像本身**未重拍（文案已按映射回写）；`pd-sec`/`pd-deliv`/`pd-gw` 的 Action 旧名属 C-5/§5.4 范围，不在 C-11。

---

## 4. `TERMINATED_PARTIAL` 清理（9 个非归档文件 → 0 处）

| # | 文件 | 清理前 | 清理后 | 处置 |
|---|---|---:|---:|---|
| 1 | `architect/immediate-termination.md` | 6 | **0** | §3.2 状态图：grace 边改 `TERMINATING → TERMINATED_UNCERTAIN`（自动 SP3），删 `TERMINATED_PARTIAL → [*]`，加 `TERMINATED_UNCERTAIN → [*]` 与 C3 注；§3 `status` 枚举去掉该值；§4.2 bullet 改为"超 grace → SP3 → UNCERTAIN（partial 为标记）"；§8 时序图；§9 事件去掉该事件并注明 |
| 2 | `architect/contract-rework/sec-read-models.md` | 1 | **0** | 样例改 `state=TERMINATED` + `isPartial: true`（C-7） |
| 3 | `architect/contract-rework/b4-b7-b8/attestation-expiry-semantics.md` | 2 | **0** | §112/§184 改 `TERMINATED`（partial 为标记）/`TERMINATED_UNCERTAIN` |
| 4 | `architect/adr-drafts.md`（ADR-14 草案） | 3 | **0** | 状态链去掉该状态；超宽限改"自动 SP3 → `TERMINATED_UNCERTAIN`（partial 另作标记）" |
| 5 | `architect/module-impact-plans/run.md` | 1 | **0** | `task_run` 状态机扩展列表去掉该状态 |
| 6 | `architect/tech-solution-v1.2-changes.md` | 1 | **0** | 终止链路改为 `TERMINATED / TERMINATED_UNCERTAIN`（partial 为标记） |
| 7 | `pd-sec/05-ui-state-matrix.md` | 1 | **0** | "会话 `TERMINATED`（`isPartial=true`）/ 补偿 PENDING" |
| 8 | `pd-sec/11-business-flows.md` | 1 | **0** | 同上 |
| 9 | `pd-sec/prototype/sec-console.html` | 5 | **0** | 样例状态改 `TERMINATED` + `isPartial:true`；`SESSION_STATE` 删除该键（加 C3 注释）；两处文案改 `TERMINATED / TERMINATED_UNCERTAIN` |

**未改（按边界）**：`docs/adr/0012-immediate-termination.md` 正文未动（ADR 仍 `proposed`）；H-10 的 **ADR-0012 编号勘误注**属 Manager（M-2/D-2），本轮**未代签**。
**保留（历史/补丁正文）**：`pd-run/pd-run-design-review.md`、`pd-mkt/09-mkt-design-review.md`、`pd-auto/pd-auto-design-review-v2.md`、`decisions/*-response.md`、二轮报告、`p3-attestation-and-state.md` 的"删除说明/原文锚点"、`final-round/README.md` 的交付说明——这些是历史记录或补丁文本，不计入"仍按状态使用"。

---

## 5. 验证（实际执行的 grep / 脚本）

工作目录 `E:\work\deepseek harness\.tasks\review\EAAGP-004-v2`。

| # | 检查 | 命令（要点） | 结果 |
|---|---|---|---|
| 1 | C-1：直达边不得挂外部终止 | `Select-String p1,p3 -Pattern 'AWAITING_REVIEW\s*(→\|-->)\s*TERMINATED'` | 命中 8 行，**全部**为"仅复核结论本身 / 禁止直达 / 经终止链"语境；**无**把订阅停止写成直达边的行 |
| 2 | C-1：P1 §7 订阅行 | `Select-String p1 -Pattern '唯一出口'` | L239 命中"唯一出口：…TERMINATION_REQUESTED…" |
| 3 | C-2：gate `EXPIRED` / TaskRun 无 `EXPIRED` | `Select-String p1 -Pattern 'ReviewGate.status=EXPIRED'`；P3 `状态只有 8 个` | P1 命中 L202/L242/L244/L412；P3 L147 仍为 8 态（无 `EXPIRED`、无 `TERMINATED_PARTIAL`） |
| 4 | C-3：无"新 attemptNo" | `Select-String p1 -Pattern '新 attemptNo'` | **0** |
| 5 | C-3：resume 字段 | `Select-String p1,p2 -Pattern 'resumeCount\|resume_count\|RESUMING'` | P1 L72/L158/L162/L172/L416；P2 L125/L147/L151/L176/L190/L410 |
| 6 | C-4：无 90d 双信任窗口 | `Select-String s -Pattern '切换时点 \+ 90d\|not_after ≤'` | **0** |
| 7 | C-4：新增字段/约束/失效路径 | `Select-String s -Pattern 'rotating_ends_at\|verification_only\|trust_epoch\|trustEpoch\|revocationWatermark\|CHECK \(rotating\|CA_ROTATING_WINDOW_EXCEEDED\|TRUST_ANCHOR_RETIRED'` | 命中 20+ 行（L26/L27/L92/L124/L174-176/L195-198/L203/L214-231/L259-260/L287-296/L383/L399/L481/L502） |
| 8 | C-5：P5 影响判断已更正 | `Select-String p5 -Pattern 'canonical 74 条 = 种子 36\|方案 A（H-3 已定）\|批次 2：38 新增'` | 命中；且"3～4 条"仅出现在**否定句**（"不是 3～4 条"） |
| 9 | C-5：单一种子源 | `Select-String sec-read-models -Pattern '不再维护第二份种子清单\|owner               TEXT NOT NULL'` | L211、L265–267 命中 |
| 10 | C-6：补丁号 | `Select-String integration-of-f37-f38 -Pattern 'P-B8-03\|P-B7-01/02\|P-B7-04\|P-B8-07\|P-B7-03/04'` | L32/L33/L48/L521/L522 全部正确；该文件内 **`P-B8-03` / `P-B7-01/02` = 0** |
| 11 | C-7：矩阵 | `Select-String README -Pattern 'sec-read-models.md` \| §8'` | L82 命中新行；L81 `trust-root-contract.md` 行已去掉 P-B8-01～05 |
| 12 | C-11：4 PD 包残留 | `MKT-11` 全包计数 | pd-mkt 8（OQ 1 + 归档 3 + 映射 4）、pd-auto **0**、pd-run **0**、pd-flt **0**；契约 final-round 内 `MKT-11` = **0** |
| 13 | C-11：A2 | `Select-String decisions/adopted-decisions.md -Pattern 'A2'` | `MKT-08/09/10` + AUTO 在 **MKT-10** 嵌入 |
| 14 | `TERMINATED_PARTIAL` | 对 §4 的 9 个文件逐一 grep | **9/9 = 0 处** |
| 15 | 文档链接 | `python .tasks/review/check-design-document-links.py` | **`broken=0`**（补丁阶段 `checkedLinks=2001`；加入本报告后复跑 `checkedLinks=2004`，`broken=0`） |
| 16 | 代码围栏完整性（防表格/代码块断裂） | UTF-8 读取 + `^(`{3,})` 配对扫描（含 4 反引号嵌套） | 全部编辑文件 **无未闭合围栏** |
| 17 | 编码 | 首字节检查 | 编辑文件均 **UTF-8 无 BOM**（首字节 `#`），与仓库既有文件一致 |

---

## 6. 改动文件清单（37）

**契约 / 架构 / 决策（15）**

1. `final-round/p1-review-gate.md`
2. `final-round/p2-subscription-revision.md`
3. `final-round/p3-attestation-and-state.md`
4. `final-round/p5-object-authority.md`
5. `final-round/p9-subscription-fields.md`
6. `final-round/s-sec-decisions.md`
7. `final-round/README.md`
8. `contract-rework/sec-read-models.md`
9. `contract-rework/b4-b7-b8/integration-of-f37-f38.md`
10. `contract-rework/b4-b7-b8/attestation-expiry-semantics.md`
11. `architect/immediate-termination.md`
12. `architect/adr-drafts.md`
13. `architect/module-impact-plans/run.md`
14. `architect/tech-solution-v1.2-changes.md`
15. `decisions/adopted-decisions.md`

**PD（22）**

16. `pd-mkt/08-open-questions-and-not-run.md`
17. `pd-mkt/prototype-mkt.html`
18. `pd-auto/prototype/auto-console.html`
19. `pd-auto/01-page-inventory-and-ia.md`
20. `pd-auto/02-wireframe.md`
21. `pd-auto/03-high-fidelity-ui.md`
22. `pd-auto/04-ui-state-matrix.md`
23. `pd-auto/05-interaction-spec.md`
24. `pd-auto/06-design-handoff.md`
25. `pd-auto/07-screenshot-evidence.md`
26. `pd-auto/08-human-review-card.md`
27. `pd-auto/09-open-questions.md`
28. `pd-auto/README.md`
29. `pd-flt/prototype/flt-prototype.html`
30. `pd-flt/design-handoff.md`
31. `pd-flt/functional-points.md`
32. `pd-flt/integration-context.md`
33. `pd-flt/review-agenda.md`
34. `pd-flt/review-focus.md`
35. `pd-sec/05-ui-state-matrix.md`
36. `pd-sec/11-business-flows.md`
37. `pd-sec/prototype/sec-console.html`

---

## 7. 剩余项（本轮未做 / 不能宣称）

### 7.1 补丁层面

1. **P-C5-10 / P-C5-11 无本文件目标**：消费方改名清单（RUN/MKT/AUTO/FLT/SEC/GW/DELIV 共 13 组）与 T4-CGATE 机读校验要求，需 PD/Manager/SEC 在各自文件执行。
2. **契约本体未应用**（本轮只改 `final-round/` 与指定文档）：
   - `automation-subscription-contract.md`：P-RG-01/02/06、P-RV-01～06、P-SB-01～07
   - `scheduling-and-capacity.md`：P-RG-03/04/05、P-PQ-01～03、P-SB-05
   - `immediate-termination.md`：**P-AX-03/04/06 未整块应用**（本轮只做 `TERMINATED_PARTIAL` 清理与 C3 注；§3.2 仍缺 `AWAITING_REVIEW` 退出边、§3 字段仍为旧结构）
   - `execution-pool-and-dsh-registration.md`：P-AX-02、P-B7-03/04、P-B8-07
   - `flt-read-apis-r09-r21.md` §15.2：P-S-14（R-05 202）
   - `trust-root-contract.md`：S §2 全量替换文本未落到 B8 本体
3. **PD 消费方旧 Action 未改**：`pd-sec`（`mkt.revocation.read/manage`、`mkt.automation.subscribe.approve`）、`pd-deliv`（`mkt.audit.read`、`mkt.session.*` 登记）、`pd-gw`（`mkt.tool.grant.create`）、`pd-auto`（`run.review.decide`、`mkt.audit.read`）、`pd-flt`（`mkt.resource.suspend/revoke.request` 口径）——均属 A-1～A-5 与 P-C5-10。
4. **页面 ID 全量映射**：`MKT-09→MKT-08`、`MKT-10→MKT-09` 的批量回写属 Manager（M-9/H-9）；本轮只做 `MKT-11→MKT-10`。

### 7.2 SEC

- **C-4 未会签**：S 的 7d/`trustEpoch`/快照水位只是 Architect 定稿（依据 H-8①）；SEC 实现、`TRUST_SNAPSHOT` purpose（S-1）、`revocationSeq` 存储、CA 密钥托管（S-4）均未确认。
- **C-5 未登记**：canonical 74 条**全部**仍为 `PROPOSED_NOT_REGISTERED`；SEC 注册表零改动。

### 7.3 Manager / Human

- `design-review-decision-table.md` 签批栏仍**空**；H-1～H-11 只在 `adopted-decisions.md §7` 有记录。
- ADR-0012 编号勘误注（H-10/M-2）、OQ-50/51 登记、Decision Log、D-1～D-11 均未执行。

### 7.4 不能宣称

- ❌ "C-1～C-5 已修复"：只有 `final-round` 契约文本与指定文档已应用；上游契约本体与 PD 消费方未落。
- ❌ "`TERMINATED_PARTIAL` 已无引用"：历史归档、二轮报告与 P3 补丁正文仍引用（属记录）。
- ❌ "页面 ID 已统一"：`MKT-09/10` 的旧号仍存在于契约/PD 多处。
- ❌ "SEC 已接受 C-4/C-5"、"Human 已签批/可冻结"。

---

## 8. NOT RUN（本文件）

- 未改生产代码/Migration/SEC 注册表/`docs/adr` 正文/架构基线；未建表/API/Action/事件。
- 未实现 ReviewGate/终止链/修订/CA/信任锚/`resume` 链路。
- 未跑 E1/E2/E3、压测、安全测试；未验证 7d/10s/30s/24h/300s 阈值的可行性。
- 未在浏览器打开 `pd-sec`/`pd-auto`/`pd-flt`/`pd-mkt` 原型做渲染回归（原型改动仅限状态映射键、样例状态与页面 ID 文案；已 grep 确认无残留引用已删键）。
- 未 commit/push；未代替 Human/SEC/Manager 做任何确认。
