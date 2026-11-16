# 契约修订轮 final-round 交付索引（EAAGP-004-v2）

- 文档状态：`proposed`（**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12
- 主责：Architect Agent；流程负责人：Manager Agent
- 来源：`decisions/consolidated-summary.md`（四方调和）、`decisions/adopted-decisions.md`（采纳决策 + §6 B8 SEC 修正版）、`design-review-decision-table.md`
- 边界：本目录**只含契约修订文档**；未修改生产代码、Migration、SEC 注册表、PD 文件、`docs/adr`、架构基线；未 commit/push；未伪造 Human/SEC 确认。
- 效力：**patch-application-2（2026-11-13）后，本目录点名的主要补丁已落到契约本体 + PD 消费方**；仍有少量补丁（P-SE-03/P-NT-06/P-OQ 系列等）未应用。本目录仍**不是**已冻结契约，签批栏为空。

---

## 0. 一句话结论

P1～P11 + S 共 **12 份**契约修订已产出，覆盖四方调和 §6 的全部先行确认项与 §5 的三项"不宜直接处理"；**S-A～S-F 与 R-05 已按 Human 修正版定稿**（实现待 SEC）。**C-1～C-5 补丁已应用到本目录 P1/P2/P3/P5/S（含 P9/sec-read-models 的 C-5/C-7 部分），C-6/C-7 已回写**（见 `third-round/patch-application-report.md`）；**patch-application-2 已把 P-RG/P-RV/P-SB/P-AX/P-PQ/P-S-14/B7/B8 应用到契约本体，并完成 PD 消费方 Action 改名 + ADR-0012 编号勘误注**（见 `patch-application-2-report.md`）。H-1～H-11 按 `decisions/adopted-decisions.md` §7 记录为 Human 同意（**签批表仍为空，不宣称已签批/已冻结**）。剩余阻塞不在契约文本本身：① `design-review-decision-table.md` 签批栏为空；② SEC 未落注册表/CA/信任锚、未会签 C-4/C-5；③ Manager 未执行 Owner/页面 ID/OQ 回写；④ 少量补丁（P-SE-03/P-NT-06/P-OQ-07～09 等）与 SEC/Manager 执行项仍未落。

---

## 1. 交付清单

| # | 交付 | 覆盖决策 | 状态 | 关键结论 |
|---|---|---|---|---|
| P1 | [`p1-review-gate.md`](./p1-review-gate.md) | C2、D3、N6、PR-31/PR-41 | ✅ 契约完成；**N6 = H-1=A 已定**（`adopted-decisions.md` §7；签批表仍空） | 副作用/生效前闸门；ReviewGate + checkpoint + exactly-once；**方案 A（释放槽位/Lease + ReviewHold + 上限）**；删除"创建即待复核" |
| P2 | [`p2-subscription-revision.md`](./p2-subscription-revision.md) | E2、N11 | ✅ 契约完成 | 活动修订+待审修订并存、原子切换；`dispatchKey`**不含 revision**（`lineageId=subscriptionId`），新增 `market_dispatch_attempt` |
| P3 | [`p3-attestation-and-state.md`](./p3-attestation-and-state.md) | C3、D1、D2、N3 | ✅ 契约完成；**时效过期定性 = H-2=B 已定**（`adopted-decisions.md` §7） | 证明过期三分法定稿；**删除 `TERMINATED_PARTIAL`**（partial 为标记）、补 `TERMINATED_UNCERTAIN`；人工终止 = max(SP1, 声明) |
| P4 | [`p4-lease-authority.md`](./p4-lease-authority.md) | A5、N7 | ✅ 契约完成；回写需 Manager | Lease 数据/API 主责 **DELIV**；**Event TaskRun 无 Lease**；T4-RUN AC-3 拆分为 DELIV 产生 / RUN 消费 |
| P5 | [`p5-object-authority.md`](./p5-object-authority.md) | P5、C-01 扩展 | ✅ 方案完成；**H-3=方案 A 已定**（`adopted-decisions.md` §7）；登记量 36 种子 + 38 新增（另 1 条件） | ReviewTask/TerminationRecord/Compensation→**RUN**；Pool/Resource→**FLT**；Session/Lease→**DELIV**；Tool*→**GW**（提案）；Action **方案 A 不改名 + `owner` 元数据** |
| P6 | [`p6-new-oq-and-renumber.md`](./p6-new-oq-and-renumber.md) | N5、§5 第 2 项 | ✅ 编号方案完成；**OQ-50/51 = H-4（10s/30s）已定**；编号登记与 Decision Log 回写待 Manager（M-2） | 新开 OQ-50（宽限 10s）/OQ-51（证据截止 30s）；旧号 36–41→44–49 并**同步批准记录** |
| P7 | [`p7-trust-root-sec.md`](./p7-trust-root-sec.md) | N4、OQ-42 扩展 | ✅ 契约完成；SEC 实现待办 | 节点信任根归 **SEC**（`NODE_IDENTITY`/`ENROLLMENT_CA`）；FLT 只读消费；批量吊销二次审批 |
| P8 | [`p8-session-entry.md`](./p8-session-entry.md) | F2、B1、B2、F1、N8 | ✅ 契约完成 | E-01 `/api/v1/market/sessions` 唯一入口；门禁**按端点清单**（含 E-01/E-03/E-04）；`orgPositionId`；Task 前置 / TaskRun 后置 |
| P9 | [`p9-subscription-fields.md`](./p9-subscription-fields.md) | G5、E1、G2、N10、N12 | ✅ 契约完成；**N10 = H-5=C 过渡 已定**（`adopted-decisions.md` §7） | 能力裁剪 + `capabilityDigest` 入 payloadHash；主体/负责人分离；下架规则；`SUB_PRIORITY_NOT_ALLOWED`；死信不可关闭 |
| P10 | [`p10-decision-log.md`](./p10-decision-log.md) | N1、N2 | ✅ 核对完成 | FLT-D1～D5 **已入 Log（CONFIRMED）**；A7 缺标签、D5 缺 `market_pool_member` 措辞；3 处旧表述待回写 |
| P11 | [`p11-pool-queue-semantics.md`](./p11-pool-queue-semantics.md) | N9、G3、OQ-FLT-03 | ✅ 契约完成；FLT/Manager 记录 | PAUSED 冻结 TTL（≤24h）/DRAINING 立即 REJECTED/CLOSED 立即 REJECTED；不终止运行中；不 bump epoch |
| **S** | [`s-sec-decisions.md`](./s-sec-decisions.md) | **S-A～S-F + R-05** | ✅ **契约定稿**；SEC 实现未开始 | 平台 CA + import 二期 + 单 source；M1+快照兜底；专用双人复核（理由：一期改动小）+P05/P11；事件号 `tenantId+id`+breakRef+break-glass；7 Action+SoD；策略值/压测值分离；**R-05 202** |

---

## 2. 补丁所有权矩阵（应用前必读，防双补丁）

> 原则：**同一块只允许一个补丁**。下表"独占"= 本目录唯一改该块；"合并"= 本目录给合并后的最终文本，取代先前补丁。

| 目标文件 | Hunk | 本目录补丁 | 与既有补丁的关系 |
|---|---|---|---|
| `automation-subscription-contract.md` | §2 AS-INV-03 | P-RV-01 | 独占 |
| 同上 | §2 AS-INV-06 | P-RG-02 | 独占 |
| 同上 | §2 表末 AS-INV-10～13 | P-SB-01 | 独占（接在 09 之后） |
| 同上 | §3.1 对象 | P-RV-02（revision 字段）+ P-SB-02（主体/能力字段） | 两处**不重叠**（不同字段区） |
| 同上 | §3.4 存储 | P-RV-03 | 独占 |
| 同上 | §4 状态机 | P-RV-04 | 独占 |
| 同上 | §5 审批载荷 | P-SB-03 | 独占 |
| 同上 | §6 链路 | P-RG-01 | 独占 |
| 同上 | §9 死信 | P-SB-04 | 独占 |
| 同上 | §10 API A-04 区 | P-RV-05 | 独占 |
| 同上 | §10 错误码表尾 | **P-RV-06 → P-RG-06 → P-SB-06 顺序合并** | 三段接续，**视为一次替换** |
| 同上 | §12 开放决策 | P-SB-07 | 独占（表末追加） |
| `scheduling-and-capacity.md` | §2 时序图 | P-RG-03 | 独占（P37/P38 未占用 §2） |
| 同上 | §2 关键点 | P-RG-04 | 独占 |
| 同上 | §3 入队规则 5 后 | P-RG-05 → **P-PQ-01**（后者替换前者新增的第 7 条） | 顺序：先 P-RG-05 再 P-PQ-01 |
| 同上 | §3 入队规则 3（P0） | P-SB-05 | 独占 |
| 同上 | §7 失败表 | P-PQ-02 | 独占 |
| 同上 | §9 表 | P-PQ-03（+ P-OQ-08 改 OQ-37.secure-pool） | **同表**：先 P-OQ-08 再 P-PQ-03 |
| 同上 | §4.1/§4.2/§4.3/§5.1 | — | **由 P38-01/02/03/04 (B4/F38) 负责，本目录不改**（P11 只要求其含 `poolState` 字段） |
| `immediate-termination.md` | §2 表 + 语义段 | P-AX-01（= 定稿应用 B7 `P-B7-01/02`） | 取代 B7 对应补丁，**语义一致** |
| 同上 | §3.2 状态图 | P-AX-03 | 独占 |
| 同上 | §3 状态字段 | P-AX-04 | 独占 |
| 同上 | §4.2 分级说明 | P-AX-05 | 独占 |
| 同上 | §9 事件/错误码 | P-AX-06 | 独占 |
| 同上 | §11 OQ 表 | **P-OQ-07** | 独占（P3 不碰） |
| `execution-pool-and-dsh-registration.md` | §4.2 方案 A 行 | P-NT-06 | 独占（B8 §7 只回写 OQ-29 状态） |
| 同上 | §4.4 门禁清单 | **P-SE-03（合并/取代 B8 `P-B8-07`）** | **取代** |
| 同上 | §5 心跳（lease 校验） | P-LS-02 | 独占 |
| 同上 | §8 失败表 | P-AX-02（= 定稿应用 B7 `P-B7-04`） | 取代 B7 对应补丁 |
| 同上 | §3.2 池生命周期/成员 | — | **P37-02 负责**；P11 只引用（不双补丁） |
| `resource-manifest-contract.md` | §2.2 purpose 枚举/隔离 | P-NT-01/02 | 独占 |
| 同上 | §5.1 归属声明 / §5.2 | P-LS-01 / P-NT-05 | 独占 |
| 同上 | §9.1 信任库 | P-NT-03 | 独占 |
| 同上 | §10 OQ 表 | P-NT-04、P-LS-03 | 同表两处追加（不重叠行） |
| `ready-evidence-schema.md` | E-01 行/说明 | P-SE-02 | 独占 |
| 同上 | 错误码表 | P-SE-04 | 独占 |
| `usage-grant-contract.md` | G-09 | P-SE-01 | 独占 |
| 同上 | §7 PEP 第 8 步 | （P1 §10 回写项） | 未给补丁；建议随 P1 应用时同步 |
| `trust-root-contract.md` | §0/§2/§3.1/§3.2/§3.3/§4.1/§4.3/§6.2/§6.3/§6.4/§6.5/§11/§12 | **S 文件 §2 全量替换文本** | **取代** B8 在 `trust-root-contract.md` 的相关段落（**不含** P-B8-01～05） |
| `sec-read-models.md` | §8（§8.1/§8.2/§8.3）+ §4.1/§4.3 | **B8 的 P-B8-01～05（S 版重出）** + **P-C5-08**（`owner` 字段与单一种子源） | **取代** B8 对 `sec-read-models.md` 的补丁；L501 的 `TERMINATED_PARTIAL` 已改 `TERMINATED + isPartial`（C-7） |
| `flt-read-apis-r09-r21.md` | §15.2 | P-S-14 | 独占（该文件此前未并 R-05） |
| `b4-b7-b8/attestation-expiry-semantics.md` | §7 阈值表 | P-OQ-09 | 独占 |
| `decision-log.md` | §K | P-DL-01（或 P-DL-02 二选一） | Manager 执行 |
| `OQ-closure` / `open-questions.md` | §1/§2/§5.3/§5.4/§6.2 | P-OQ-01～06 | Manager 执行 |

**建议应用顺序**：① P6 编号（先消歧，避免后续引用错号）→ ② P3 状态图 → ③ P1 闸门 → ④ P2 修订模型 → ⑤ P9 订阅字段 → ⑥ P11 池语义 → ⑦ P8 会话入口 → ⑧ P4 Lease → ⑨ P7 信任根 → ⑩ S（SEC 文档）→ ⑪ P5（**H-3 已定**，可落）→ ⑫ P10 回写。

> **本轮已应用**：① P1/P2/P3/P5/S 的 C-1～C-5 补丁 + P9/sec-read-models 的 C-5/C-7 部分（`third-round/patch-application-report.md`）；② patch-application-2：`automation-subscription-contract.md`（P-RG/P-RV/P-SB）、`scheduling-and-capacity.md`（P-RG-03/04/05、P-PQ、P-SB-05）、`immediate-termination.md`（P-AX-01～06）、`execution-pool-and-dsh-registration.md`（P-AX-02、P-B7-03/04、P-B8-07）、`flt-read-apis-r09-r21.md` §15.2（P-S-14）、`b4-b7-b8/trust-root-contract.md`（S §2 修正版）；（3）PD 消费方 13 组 Action 改名（pd-sec/pd-deliv/pd-gw/pd-auto/pd-flt）；（4）ADR-0012 编号勘误注（H-10，不改决策正文）。逐项证据见 `patch-application-2-report.md`。**未应用**：P-SE-03（§4.4 合并版，取代 P-B8-07）、P-NT-06、P-OQ-07/08/09、P-LS-02 等。

---

## 3. 需 Human / SEC / Manager 确认（汇总）

### 3.1 Human（H-1～H-7 已按 `adopted-decisions.md` §7 记录；**签批表仍为空，不代签**）

| # | 事项 | 文件 | 建议 / 记录 |
|---|---|---|---|
| H-1 | 复核期间占槽/Lease（N6）：A/B/C | P1 §5.3 | **A**（释放槽位 + ReviewHold）——**H-1=A 已定** |
| H-2 | 时效性过期是否算 M-07「停用」（B7 §8） | P3 §6 | **B**（不算，Lease TTL）——**H-2=B 已定** |
| H-3 | 对象权威 + Action 命名方案（C-01 扩展，P5 H-1～H-5） | P5 §6 | 方案 A + **36 种子补 `owner` + 38 新增（另 1 条件）**——**H-3=方案 A 已定** |
| H-4 | 新开 OQ-50（宽限 10s）/OQ-51（证据截止 30s） | P6 §2 | 10s / 30s——**H-4 已定**（编号登记待 Manager M-2） |
| H-5 | 订阅主体岗位失效处理（N10） | P9 §5 | **C 过渡**（只阻断新派发）——**H-5=C 已定** |
| H-6 | 合规声明是否硬门禁（OQ-FLT-14） | S / P3 | 保持 informational——**H-6 已定** |
| H-7 | break-glass 是否允许（H-E） | S §1.3 | 允许 + 24h 复核——**H-7 已定** |

### 3.2 SEC（冻结前必须）

| # | 事项 | 文件 |
|---|---|---|
| S-1 | `TRUST_SNAPSHOT` purpose 是否新增（否则快照退化为 HTTPS+TTL） | S §7 |
| S-2 | `dsh-auth:verify` 是否 Action 化（一期服务间 mTLS） | S §7 |
| S-3 | 事件号原子序列实现 / `externalIncidentRef` 唯一性 | S §2.10 |
| S-4 | 平台 CA 密钥托管（HSM/软件） | S §7 |
| S-5 | 7 Action 登记 + SoD 配置 `sec.resource.revoke.sod` | S §2.11 |
| S-6 | P05/P11 页面改动排期 | S §4（P-S-15） |

### 3.3 Manager（回写/记录，不阻塞契约审阅）

| # | 事项 | 文件 |
|---|---|---|
| M-1 | A7 别名 + `market_pool_member` 措辞入 Log；ADR-9 冲突处置提交 Human | P10 §2 |
| M-2 | OQ 编号回写（§1/§2/§5.3/§5.4/§6.2）+ OQ-50/51 登记 | P6 §4 |
| M-3 | T4-RUN/T4-DELIV 的 Lease 归属与 AC 重编号 | P4 §5（W-3/W-4） |
| M-4 | `baseline-summary` L26、`mkt.md` L19/L34/L36 回写 | P4 W-1/W-2 |
| M-5 | 架构基线 3 处 Pool/Lease/复核归属回写（W1–W3） | P10 §3 |
| M-6 | G2/OQ-A04、OQ-FLT-03、OQ-PD-DLV-16 关闭记录 | P9/P11/P8 |

---

## 4. 是否可进入二轮联合校验

**可以进入**（契约级），但请把以下 **8 点**作为校验清单：

1. **P1 闸门**与 P3 状态图是否一致（`AWAITING_REVIEW` 的进入/退出/终止边）；"方案 A"是否被 AUTO/RUN 接受。
2. **P2** 的 `dispatchKey` 不含 revision 是否被 AUTO 接受（切换点不重复派发）；`market_dispatch_attempt` 新表是否与 G3 重试/重放语义一致。
3. **P3** 删除 `TERMINATED_PARTIAL` 是否与 RUN 现有 TaskRun 状态机/PD 文案完全对齐（是否还有文档引用该状态）。
4. **P4** Event 无 Lease 是否被 RUN/SEC 接受（尤其"无 Lease 时 fail-closed 由 ToolGrant TTL 承载"的证据链）。
5. **P5** 方案 A（Action 不改名 + `owner`）是否被 SEC 注册表接受；`mkt.revocation.read` → `sec.revocation.read` 是否收敛。
6. **P6** OQ-37.38/43 的引用是否已全部改为 OQ-37 子项 / OQ-46 / OQ-50/51（含 `b4-b7-b8` 文档）。
7. **S**：S-A 单 source 的"旧证书在有效期内仍可验签"解释是否被 SEC 接受；S-B 快照"只判 PASS"能否实现；R-05 202 与 `flt-read-apis` 的 `FLT_*` 码映射是否一致。
8. **补丁所有权矩阵**（§2）是否与 `integration-of-f37-f38.md`/B7/B8 无冲突（重点：§4.4 = P-SE-03 取代 P-B8-07；§3.2/§4.3 不由本目录改）。

**不能直接宣称"可冻结"**，原因：Human 的 H-1～H-5 未签、SEC 的 S-1～S-6 未落、Manager 回写未做、`design-review-decision-table.md` 签批栏为空、剩余补丁（P-SE-03 等）未应用、SEC 未会签。

---

## 5. NOT RUN（全目录）

- 已应用补丁仅改契约/PD/doc 文本，未改生产代码/Migration/SEC 注册表/`docs/adr` 决策正文（仅 ADR-0012 末尾编号勘误注）/架构基线。
- 未创建表/API/Action/事件/消费者；未实现闸门/修订/终止/Lease/池语义/CA/信任锚/双人复核。
- 未跑 E1/E2/E3、未压测、未做安全测试；所有默认值为**建议值或策略值**，未实测。
- 未 commit/push；未伪造 Human/SEC/Manager 确认。

## 6. 勘误（2026-11-16，TC-MGR-07；只追加，不改上文）

- §4 第 6 点（L141）的「**P6 OQ-37.38/43**」是「**P6 OQ-37/38/43**」的笔误（`/` 误作 `.`），**不是** `OQ-37` 的子项 `.38`。读作三个撞号：终止契约 §11 的 OQ-37（执行器取消）、OQ-38（高风险离线）、OQ-43（终止宽限）。
- 同句的收敛目标与 `p6-new-oq-and-renumber.md` 一致：OQ-37 子项 `OQ-37.cancel`（p6 §2.3，`proposed`）、OQ-38→**OQ-46**（`open-questions.md` §5.5 L162）、OQ-43→**OQ-50／51**（p6 §2.1–2.2，`proposed`，待 Human）。因此本句不涉及 OQ-45。
- 依据：`decisions/decision-log-2026-11-13.md` L443（TC-MGR-04 遗留 U4）；`qa/mgr04-residual-inventory-2026-11-14.md` §3.4 #9、§6 U4；`p6-new-oq-and-renumber.md` §1 C1–C3、§2.3。L141 原文不改，本注为有效读法。
