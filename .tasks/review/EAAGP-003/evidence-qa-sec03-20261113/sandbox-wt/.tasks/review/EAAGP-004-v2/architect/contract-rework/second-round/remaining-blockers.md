# 剩余阻塞清单与二轮校验结论（EAAGP-004-v2）

- 文档状态：`proposed`（**未经 Human/Manager 审批；不构成实施授权**）
- 日期：2026-11-12
- 配套：[second-round-check.md](./second-round-check.md)（8 点逐项证据）、[README.md](./README.md)
- 用途：给 Human / SEC / Manager 的**可拍板清单**，以及给 4 个 PD 的**定点返工清单**
- 边界：本文件只列事项与建议，不代替任何一方决策；不改契约/PD/注册表/ADR；不 commit/push；**不伪造确认**。

---

## 1. Human（阻塞冻结）

| # | 事项 | 现状/缺什么 | 建议 | 依据 |
|---|---|---|---|---|
| **H-1** | N6 复核期间是否占槽位/Lease（方案 A/B/C） | PD 侧全部标"待 N6"；RUN 现有文案默认"占槽"；P1 按方案 A 组织补丁 | **A**（释放槽位 + Lease + `ReviewHold`）；理由：Lease TTL 300s < 复核 SLA 120min（P1 §5.1） | P1 §5.3；RUN OQ-PDRUN-13；AUTO 06 H-27 邻近项 |
| **H-2** | N3 时效性过期是否算 M-07"停用"（B7 §8 决策卡 A/B/C） | P3 按 **B（不算）** 组织补丁；B7 决策卡 H-A 空白 | **B** | P3 §6；b4-b7-b8/README §4.1 H-A |
| **H-3** | 对象权威 + Action 命名（C-01 扩展；P5 H-1～H-5） | P5 方案 A + 新增 3 条 Action；SEC 未评审 | **方案 A**（`mkt.*` 保留 + 注册表 `owner`）；H-2 新增 `run.termination.read`/`run.compensation.read`；H-3 补偿走 C-1（`sec.compensation.approve`）；H-4 `mkt.revocation.read` → `sec.revocation.read`；H-5 一期不拆 `run.review.read` | P5 §6；second-round §1.5 |
| **H-4** | 新开 OQ-50（终止宽限 10s）/ OQ-51（证据截止 30s） | 目前无有效编号；两值决定 `TERMINATED` vs `TERMINATED_UNCERTAIN` | **10s / 30s** | P6 §2；P3 §3.1 |
| **H-5** | N10 订阅主体岗位失效处理 | 各方均待 Human；P9 给过渡口径"只阻断新派发" | **C 过渡**（一期只阻断新派发 + 告警，不自动暂停/终止） | P9 §5；adopted N10 |
| **H-6** | OQ-FLT-14 合规声明是否硬门禁 | B7/S §2.13 T-7 保持 informational（**仍 OPEN**） | 保持 **informational**（一期不改） | S §7 S-6；B7 H-F |
| **H-7** | break-glass 是否允许 + 24h 复核（H-E） | S 已按"允许"定稿；若 Human 改判需回退 | **允许**（留痕 + 24h 复核） | S §1.6；S §2.13 T-5 |
| **H-8（新）** | S-A 的"旧 CA 证书最长 90d 仍可验签"是否接受 | 与"单 source/攻击面翻倍"理由、S-F 的 7d overlap 冲突（见 second-round §1.7a） | 二选一：① 旧锚窗口 ≤7d；② 接受 90d 双信任窗口并删强理由 | S §1.1；second-round C-4 |
| **H-9（新）** | 页面 ID 旧号映射（MKT-11 → MKT-10 等） | 契约与 AUTO/FLT/SEC 文档仍用旧 ID（78 行 / 80 次匹配），嵌入槽位无法确定性验收 | 授权 Manager 批量回写，并冻结"旧 P/MKT 编号 ↔ 新页面 ID"映射表 | second-round C-11；pd-mkt 10-rework §1.1 |
| **H-10（新）** | `docs/adr/0012-immediate-termination.md` L27 的 `OQ-43` 错引（已 accepted ADR） | P6 边界"不改 docs/adr"，未给处置 | 由 Manager 在 ADR 后加"编号勘误注"（不改决策正文）；如需重开 ADR 另行立项 | second-round §1.6 #5 |
| **H-11** | G4 AUTO 值班人员/权限 | AUTO 已给权限草案；人员待定 | 采用 AUTO 草案；池的暂停/排空/关闭由平台运维，AUTO 只读 | G4；pd-auto/06 §4 |

> **决策表状态**：`design-review-decision-table.md` 的 A1～G6、H-A～H-F、S-A～S-F **签批栏全部为空**。S 的"Human 修正版"依据是 `adopted-decisions.md` §6 的转述，**不是签批记录**；H-1～H-11 未签前，不得宣称冻结。

---

## 2. SEC（冻结前必须）

| # | 事项 | 缺什么 | 影响 |
|---|---|---|---|
| **SEC-1** | `TRUST_SNAPSHOT` purpose 是否新增 | 未定；不新增则 S-B 快照无签名载体，退化为 HTTPS+TTL | S-B "快照只判 PASS"的安全前提（second-round §1.7b） |
| **SEC-2** | `dsh-auth:verify` 是否 Action 化 | 未定（建议一期服务间 mTLS，不新增第 8 个 Action） | 注册表条目数 |
| **SEC-3** | 事件号原子序列 / `externalIncidentRef` 唯一性实现 | 未定（`sec_security_incident_seq`） | S-D 验收 7 |
| **SEC-4** | 平台 CA 密钥托管（HSM / 软件 + 加密存储） | 未定；一期软件须 Human 接受 | S-A 实现前提 |
| **SEC-5** | **7 个 Action 登记 + `owner` 元数据 + SoD 配置**（`sec.resource.revoke.sod`） | 注册表**零改动**；PD 侧还有 ≥8 个未登记 Action（second-round §1.5 表） | P5 方案 A 无法验收；SEC 注册表是唯一权威 |
| **SEC-6** | P05 资源吊销视图 + P11 `SECURITY_INCIDENT` 关联链 | `pd-sec` 为 11:10 前旧包，无对应页面 | S-C 冻结前必须 |
| **SEC-7（新）** | **对本轮 4 项出具会签意见**：① P4"Event 无 Lease"及其兜底表；② P5 方案 A；③ S-B 快照可行性（含吊销广播持久化）；④ R-05 202 + `FLT_*` 新码 | SEC **本轮未参与**（无任何 14:13 之后产物） | 二轮校验的 4 个 FAIL/PARTIAL 点全部依赖 SEC 表态 |
| **SEC-8（新）** | `mkt.revocation.read` → `sec.revocation.read` 收敛落地 | `pd-sec/01` L41、`04` L85、`06` L23/L24 仍用旧名；`joint-check-sec-flt` L650/L652 并列两套 | H-4 通过后 SEC 注册表 + PD 同步 |

> 另：`pd-sec/01` L27、`06` L210 的 "Lease/ToolGrant → RUN/GW/DSH" 需按 P4 W-5 改为 **DELIV（写）/ RUN（读）/ FLT（校验）**（SEC PD 执行）。

---

## 3. Manager（回写/记录；不阻塞契约评审，但阻塞冻结）

| # | 事项 | 来源 | 备注 |
|---|---|---|---|
| **M-1** | A7 独立行 + `market_pool_member` 不建措辞入 Decision Log；ADR-9 冲突处置 | P10 §2 | A7 目前只是 §K 末尾 bullet（decision-log L134），FLT-D5 无成员表措辞 |
| **M-2** | OQ 编号回写：`OQ-closure` §1/§2、`open-questions` §5.3/§5.4/§6.2、**`decision-log` L84/L109/L113/L114**、**`adr-drafts` L166/L208/L235**、**`docs/adr/0012` L27（勘误注）**；OQ-50/51 登记 | P6 §4（**P6 漏列后两项**，见 second-round §1.6） | 已批准决定按旧号挂在错误主题上 |
| **M-3** | T4-RUN/T4-DELIV Lease 归属与 AC 重编号（T4-RUN L193/L197/L201–202/L211/L225；T4-DELIV 补 AC-4/AC-5） | P4 §5 W-3/W-4 | 不做则 AC-3 无人真正负责 |
| **M-4** | `pd-baseline-summary` L26 + `module-impact-plans/mkt.md` L19/L34/L36 回写 | P4 §5 W-1/W-2 | baseline 仍写"P18/P19/终止/Lease → RUN" |
| **M-5** | 架构基线 3 处 Pool/Lease/复核归属回写 | P10 §3 W1–W3 | — |
| **M-6** | G2/OQ-A04、OQ-FLT-03、OQ-PD-DLV-16 关闭记录 | P9/P11/P8 | OQ-FLT-03 至今在 FLT 仍 OPEN |
| **M-7（新）** | `integration-of-f37-f38.md` 补丁号回写（§8 → P-B7-04；§4.4 → P-B8-07） | second-round §1.8 #1/#2 | 防双补丁/漏补丁 |
| **M-8（新）** | `pd-baseline-summary` §1 计数回写：MKT 16→18 页/35→49 截图；AUTO 9→2 页（+抽屉+3 模态）/44→23；RUN 27→34 截图；FLT 24→25 截图 | 各 PD README | 汇总表与交付事实不符 |
| **M-9（新）** | 旧页面 ID ↔ 新页面 ID 映射表（MKT-11→MKT-10；P18/P19→RUN-01/03 等）并批量回写契约/PD | second-round C-11 | 嵌入槽位验收前提 |
| **M-10（新）** | 补丁应用顺序补 B8/`sec-read-models` 与 S 的依赖（S 应用后，`sec-read-models §8` 的补丁文本以 S 版重出） | second-round C-7 | 防"取代"误读为"已应用" |
| **M-11（新）** | 组织 **三轮回执核对**（PD 定点返工后，由 Architect 只核 8 点差异项，不重做全量） | 本报告 §6 | 避免再出现两轮并行时间差 |

---

## 4. Architect（本轮自留项，冻结前修）

| # | 缺陷 | 文件 | 修法 |
|---|---|---|---|
| C-1 | STOPPED 边双出口 | P1 §2.4/§7、P3 §2.2 | 定一条边（建议经 `TERMINATION_REQUESTED`），P3 图同步 |
| C-2 | `→EXPIRED` 指向 TaskRun | P1 §7 | 改为 `ReviewGate.status=EXPIRED`，TaskRun 状态不变 |
| C-3 | 复核恢复 attemptNo | P1 §4、P2 §3.4 | 统一"恢复不新增 attempt"（或 P2 增 `RESUME` runKind） |
| C-4 | S-A 90d 双信任窗口 | S §1.1 | 按 H-8 结论改；补 `ROTATING` 窗口与 epoch 规则 |
| C-5 | P5↔PD Action 集合 | P5 §5 | 出全模块 Action 盘点表后再定影响 |
| C-6～C-13 | 补丁号错引/矩阵漏项/§5 独占/P-PQ-01 位置/P6 错指/页面 ID/`STOPPED_UNEFFECTIVE`/P0 错误码 | 见 second-round §3.2 | 随补丁一并修 |

---

## 5. 逐 PD 返工项（定点，不需重做）

### 5.1 MKT（4 项，P1 级）

| # | 返工 | 验收口径 | 位置 |
|---|---|---|---|
| MKT-R1 | 删除 `TERMINATED_PARTIAL` 状态（改为 `TERMINATED + isPartial` 展示），并修 05 L104 自相矛盾 | 全包 grep `TERMINATED_PARTIAL` 为 0（除引用说明） | [pd-mkt/05-ui-state-matrix.md](../../../pd-mkt/05-ui-state-matrix.md) L16/L104 |
| MKT-R2 | `STOPPED_UNEFFECTIVE` 二选一：纳入契约（需 Architect 同意）或改为派生展示标签 | 与 P2 `effectiveState` 枚举一致；文档注明来源 | 05 §1 L15、§5.3 L107；06 §3.1 L52 |
| MKT-R3 | P0 拒绝：向导不提供 P0，并引用 `400 SUB_PRIORITY_NOT_ALLOWED`（P9） | 08/05/06 出现该码；删除任何 `P0_NOT_ALLOWED` 变体 | 08 §1；06 §5 |
| MKT-R4 | E-01 相关：响应 **202**（非 201）、Action `mkt.session.create`（非 `mkt.task.start`）、Task 由 RUN 绑定 | 与 P8 §2.1/§4.2 一致 | 06 §4 L136、DSH-07 L43 |

### 5.2 AUTO（4 项）

| # | 返工 | 验收口径 | 位置 |
|---|---|---|---|
| AUTO-R1 | 重试/重放：**同 `dispatchKey`**、`attemptNo+1`、新 `market_dispatch_attempt`、`lineageId=subscriptionId`；删除"新 dispatchKey" | 与 P2 §3.4 + G3 一致 | [pd-auto/04-ui-state-matrix.md](../../../pd-auto/04-ui-state-matrix.md) §5；[06](../../../pd-auto/06-design-handoff.md) §6 |
| AUTO-R2 | 池状态对排队项：`PAUSED` 冻结 TTL / `DRAINING`、`CLOSED` 立即 REJECTED / 超 `maxPauseHoldMs` 拒绝；补 `EVT_POOL_DRAINING/CLOSED/PAUSED_TIMEOUT` | 与 P11 §3.1 一致；`CAND_*` 与 `EVT_POOL_*` 分开 | 04 §3/§6；06 §5.2 |
| AUTO-R3 | P0 错误码统一为 `SUB_PRIORITY_NOT_ALLOWED`（删除 `SUB_TRIGGER_REJECTED/P0_NOT_ALLOWED`） | grep 无 `P0_NOT_ALLOWED` | 04 §6 L79；06 §5.2 L133 |
| AUTO-R4 | 死信：明确"**死信不可关闭**"（N12/P9），只有重放 | 04/06 出现该声明；无"关闭死信"入口 | 04 §3；06 §6 |

### 5.3 RUN（5 项）

| # | 返工 | 验收口径 | 位置 |
|---|---|---|---|
| RUN-R1 | 删除 `TERMINATED_PARTIAL`；grace 超时 → 自动 SP3 → `TERMINATED_UNCERTAIN`；`TERMINATED` 可带 `isPartial` | 全包 grep 为 0；样例 term.0008 改为 `TERMINATED_UNCERTAIN` | 见 second-round §1.3 表 |
| RUN-R2 | TaskRun 状态集收敛到 P3 的 8 态：`REJECTED` 改为 `TERMINATED(REVIEW_REJECTED)`；`DISPATCHING/ARCHIVED` 标注为"派发层/归档投影，不是 TaskRun 状态"或删除 | 状态枚举与 P3 §2.2 一致 | [pd-run/design-handoff.md](../../../pd-run/design-handoff.md) §4 L167–175 |
| RUN-R3 | 接受 P4：Event **无 Lease**（删 N7）；例 `—（Event 无 SessionLease）`；LEASE 页面去留依 H-3/A5（建议只留运行详情只读摘要，撤 RUN-07/08 或标 SUPERSEDED） | 全包无"待 Architect"的 N7 | 06 §2.6/§5；README §5 |
| RUN-R4 | ReviewTask 状态补 `CANCELLED`（D3/P1）；`TO_SESSION` 标注为"决策结果，不是状态" | 与 P1 §2.4 一致 | 06 §2.7；§4 |
| RUN-R5 | Action 集合按 P5 收敛：`run.review.decide`→复用 `mkt.automation.review`；`run.run.control`→`mkt.session.terminate`/`mkt.automation.terminate`；`run.compensation.manage`→`run.compensation.read`+`sec.compensation.approve`；补 `POST /internal/run/tasks:bind`（P8 §4.3） | 与 P5 §4.5 + P8 §4.3 一致 | 06 §1/§3；§5 表 |

### 5.4 FLT（5 项，其中 3 项"冻结前必须"）

| # | 返工 | 验收口径 | 位置 |
|---|---|---|---|
| FLT-R1 | **B7 三分法落地**：安全失败（INVALID/吊销/手动/越权）→ 立即终止；时效过期（TTL/离线/抖动）→ 只阻断新任务 + Lease TTL，不终止；`S-ATT-EXPIRED` 拆两类 | `open-questions` 中 B7 关闭；P06/P08 状态与文案可走查 | [pd-flt/open-questions.md](../../../pd-flt/open-questions.md) L97；[ui-state-matrix.md](../../../pd-flt/ui-state-matrix.md) L21/L50 |
| FLT-R2 | **B8 吊销流程**：`202 REQUESTED`（R-05 修正）、SEC 双人复核/审批状态、`securityIncidentId` 必填、break-glass + 24h 复核待办、SoD 提示；`design-handoff` L133 由 200 改 202 | 与 S-C/S-D/S-E + P-S-14 一致；P08 无直接"已吊销" | [design-handoff.md](../../../pd-flt/design-handoff.md) L132–133；[functional-points.md](../../../pd-flt/functional-points.md) L185 |
| FLT-R3 | **P11/N9 池状态语义**：`PAUSED` 冻结排队项 TTL、`DRAINING`/`CLOSED` 排队项 REJECTED、运行中不终止、不 bump epoch；`S-DRAIN`/`S-PAUSED` 补排队项 | 与 P11 §3.1 一致；OQ-FLT-03 关闭 | ui-state-matrix L25/L55–56；open-questions OQ-FLT-03 |
| FLT-R4 | A5：增加"心跳 `sessionLeases[]` 只读交叉校验（`LEASE_SEQUENCE_MISMATCH`）"的设计落点；不建 Lease 页面 | 与 P4 §2/§4.2（T4-FLT AC-4）一致 | design-handoff H-FLT-08/相关 |
| FLT-R5 | N4/信任根：明确"节点信任根/CA 由 SEC 签发与登记，FLT 只消费指纹/验签结果"，关闭 H-FLT-17 的"待契约"状态 | 与 P7/S 一致 | integration §11 B8 行；open-questions L98 |

---

## 6. 结论

### 6.1 是否可进入 Human 三评审点

**结论：分批进入，不整体进入；不进入冻结。**

| 批次 | 模块 | 判定 | 条件 |
|---|---|---|---|
| **第一批（可进）** | **MKT** | ✅ 可进 | 带 MKT-R1～R4 作为"评审期必修"（R1/R2 涉及状态语义，建议评审前先改） |
| **第一批（可进）** | **AUTO** | ✅ 可进（2 页，范围小） | 带 AUTO-R1～R4；R1 必须在评审前改（否则 G3 验收口径错） |
| **第一批（可进）** | **RUN** | ⚠️ 可进但建议先改 R1/R3 | R1（`TERMINATED_PARTIAL`/grace）与 R3（N7）是状态语义核心，Human 看到的版本不应是错的 |
| **第二批（先返工）** | **FLT** | ❌ **不建议现在进** | B7/B8/B5 三项属"冻结前必须"且 PD 明确写"未合并/待下一轮"；Human 无法评审完整门禁与吊销流程 |
| **契约侧材料** | P1～P11 + S | ✅ 可进"契约评审" | 先修 C-1～C-5；C-6～C-13 随补丁修 |

**推荐路径**：`PD 定点返工（MKT/AUTO/RUN 同步，FLT 全量 5 项）` → `Architect 轻量三轮回执核对（只核 8 点差异）` → `Human 三评审点（可合并为一次，FLT 补齐后）` → `设计基线冻结（Human 签批 + Manager 记录）`。

### 6.2 事项汇总（共 61 项：Human 11 / SEC 8 / Manager 11 / Architect 13 / PD 18）

| 类别 | 数量 | 明细 |
|---|---|---|
| Architect 契约 | 5（A 类）+ 8（B 类） | C-1～C-5；C-6～C-13 |
| MKT | 4 | MKT-R1～R4 |
| AUTO | 4 | AUTO-R1～R4 |
| RUN | 5 | RUN-R1～R5 |
| FLT | 5 | FLT-R1～R5 |
| Manager 回写 | 11 | M-1～M-11 |
| SEC | 8 | SEC-1～SEC-8 |
| Human 拍板 | 11 | H-1～H-11 |

### 6.3 不可宣称的事项（诚实边界）

- **不可宣称"可冻结"**：H-1～H-11 未签、SEC-1～SEC-8 未落、M-1～M-11 未回写、C-1～C-5 未修、补丁未应用、PD 未返工。
- **不可宣称"SEC 已接受 P5/S/R-05"**：本轮 SEC 无任何会签产物。
- **不可宣称"Human 已确认 S-A～S-F"**：`design-review-decision-table.md` 签批栏为空，S 的"Human 修正版"仅为 `adopted-decisions.md` §6 转述。
- **不可宣称"TERMINATED_PARTIAL 已无引用"**：16 个文件仍按状态使用。
- **不可宣称"OQ 已改净"**：`decision-log` / `docs/adr/0012` / `adr-drafts` / 3 处未应用补丁仍在。

---

## 7. NOT RUN（本文件）

- 未应用任何补丁到契约本体；未改生产代码/Migration/SEC 注册表/PD/`docs/adr`/架构基线；
- 未建表/API/Action/事件/消费者；未实现闸门/修订/终止/Lease/池/CA/信任根/双人复核；
- 未跑 E1/E2/E3、压测、安全测试；所有建议值（10s/30s/24h/90d/60d/7d/300s 等）未实测；
- 未 commit/push；未伪造 Human/SEC/Manager 确认。
