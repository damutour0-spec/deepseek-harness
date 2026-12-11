# 契约本体补丁应用（二轮收尾）+ PD Action 改名 + ADR-0012 勘误注

- 文档状态：`proposed`（**Architect 补丁应用轮产物；未经 Human/Manager 审批；不构成实施授权**）
- 日期：2026-11-13
- 主责：Architect Agent（收尾补丁轮）
- 输入：
  1. [third-round/patch-application-report.md §7](../third-round/patch-application-report.md)（剩余项）
  2. [third-round/c1-c5-fix.md](../third-round/c1-c5-fix.md)（P-C5-10 消费方清单 / §5.3 canonical 74 / §5.4 收敛表）
  3. [./README.md](./README.md)（补丁所有权矩阵）、[p1-review-gate.md](./p1-review-gate.md)、[p2-subscription-revision.md](./p2-subscription-revision.md)、[p3-attestation-and-state.md](./p3-attestation-and-state.md)、[p9-subscription-fields.md](./p9-subscription-fields.md)、[p11-pool-queue-semantics.md](./p11-pool-queue-semantics.md)、[s-sec-decisions.md](./s-sec-decisions.md)
  4. [../b4-b7-b8/attestation-expiry-semantics.md](../b4-b7-b8/attestation-expiry-semantics.md)（B7 补丁原文）、[../b4-b7-b8/trust-root-contract.md](../b4-b7-b8/trust-root-contract.md)（B8 本体 + P-B8-07）
  5. `decisions/adopted-decisions.md` §7（H-1～H-11）；`decisions/design-review-decision-table.md`（签批栏）
- 边界（本轮实际遵守）：**只改契约/架构/PD/doc 文本**；**未改**生产代码、Migration、SEC 注册表、`docs/adr` 决策正文（仅 ADR-0012 末尾加编号勘误注）；未 commit/push；**未伪造** Human/SEC/Manager 确认。
- 效力：本文件证明的是"**补丁文本已落到工作区文件**"，**不等于**签批、冻结、SEC 会签或实现完成。所有契约仍为 `proposed`；ADR-0012 维持 `accepted` 且决策正文未改。

---

## 0. 结论总表

| 目标 | 补丁 | 结果 | 本文件落点 |
|---|---|---|---|
| `automation-subscription-contract.md` | P-RG-01/02/06、P-RV-01～06、P-SB-01～07 | **已应用（文本级）** | [§1.1](#11-automation-subscription-contractmd) |
| `scheduling-and-capacity.md` | P-RG-03/04/05、P-PQ-01～03、P-SB-05 | **已应用** | [§1.2](#12-scheduling-and-capacitymd) |
| `immediate-termination.md` | P-AX-01～06（含 B7 定稿文本） | **已应用** | [§1.3](#13-immediate-terminationmd) |
| `execution-pool-and-dsh-registration.md` | P-AX-02、P-B7-03/04、P-B8-07（§4.4） | **已应用** | [§1.4](#14-execution-pool-and-dsh-registrationmd) |
| `flt-read-apis-r09-r21.md` §15.2 | P-S-14（R-05 200→202） | **已应用** | [§1.5](#15-flt-read-apis-r09-r21md) |
| `b4-b7-b8/trust-root-contract.md` | S §2.1～§2.14 全量替换文本（S-A～S-F + R-05） | **已应用** | [§1.6](#16-b4-b7-b8trust-root-contractmd) |
| PD 消费方 13 组旧 Action | P-C5-10（pd-sec/pd-deliv/pd-gw/pd-auto/pd-flt） | **已应用**；仅历史评审归档不改 | [§2](#2-pd-消费方-action-改名13-组) |
| ADR-0012 编号勘误注 | H-10 / M-2（仅勘误注，不改决策正文） | **已加注** | [§3](#3-adr-0012-编号勘误注h-10) |
| P1 §5.3 / P3 等过时文案 | H-1=A、H-2=B、H-4 已定后的"下一轮应用/未应用/推荐"措辞 | **已清理** | [§4](#4-过时文案清理) |

**应用结论**：`patch-application-report.md §7.1` 列出的契约本体（P-RG/P-RV/P-SB/P-AX/P-PQ/P-S-14/B7/B8）已全部落到本体；P-C5-10 的 13 组消费方改名已落到 5 个 PD 包（`pd-run`/`pd-mkt` 经核已无旧名，详见 §2.4）。**仍余**：P-C5-11（T4-CGATE 机读校验，Manager/SEC）、SEC 注册表/会签、Manager 的 OQ/Decision Log/页面 ID 回写、`sec-read-models.md §8` 的 B8 purpose/锚字段（见 §7）。

---

## 1. 上游契约本体应用

> 方法：先 `Select-String` 确认锚点存在，再做**整块替换**；未按行号盲改。下表"位置"为应用后行号（供复核导航，不保证后续不变）。

### 1.1 `automation-subscription-contract.md`

| 补丁 | 落点 | 应用内容 | 验证 |
|---|---|---|---|
| P-RV-01 | L21（§2 AS-INV-03） | 改为"待审修订并存、活动修订继续派发、审批失效只针对待审修订" | `AS-INV-03` = 1 行，含 `revision_no`/`activation_state` |
| P-RG-02 | L24（§2 AS-INV-06） | 改为"PDP reviewHint + PEP 首副作用处阻断 + payloadHash/effectKey 恢复" | 含"创建即待复核"否定句 |
| P-SB-01 | L28–31（§2 表末） | 追加 AS-INV-10～13（能力裁剪/主体·负责人/下架/优先级） | `AS-INV-10..13` = 4 行 |
| P-RV-02 | L129–132（§3.1 JSON） | 增加 `activeRevisionNo`/`pendingRevisionNo`/`activation` | 3 个 token 命中 |
| P-SB-02 | L99–125（§3.1 JSON） | 增加 `subject`/`owner`/`listingRef`/`allowedCapabilities`/`capabilityDigest`/`priorityClass*` | `capabilityDigest` 命中 |
| P-RV-03 | L181–188、L199–205（§3.4） | `market_subscription` 增 `active_revision_no/pending_revision_no/activation_state` + 待审唯一约束；修订表增 `revision_state/activated_at/superseded_at/created_by` | `pending_revision_no`/`revision_state` 命中 |
| P-RV-04 | L230–252（§4） | 整块替换订阅状态机；追加"修订级/订阅级分离"与"删除编辑停跑" | 原 `PENDING_APPROVAL --> ACTIVE: SEC 审批通过` = 0 |
| P-SB-03 | L261–274（§5） | `proposal` 升 v1.1（subject/owner/listingRef/allowedCapabilities/priorityClass）+ 4 条 bullet | `v1.1` 命中 |
| P-RG-01 | L283–300（§6） | 调度链改为"PDP 只给 reviewHint + PEP 闸门"；结果补 `TERMINATED_UNCERTAIN` | 原"需要复核→创建 AWAITING_REVIEW" = 0 |
| P-SB-04 | L326–342（§9） | 死信不可关闭 + 重放语义 + `dispatch.replay` | `SUB_DEAD_LETTER_REQUIRED` 命中 |
| P-RV-05 | L351–353（§10） | A-04 改为"生成待审修订"；新增 A-04a/A-04b | `SUB_PENDING_REVISION_EXISTS` 命中 |
| P-RV-06 + P-RG-06 + P-SB-06 | L361–389（§10 错误码） | 按 4 + 6 + 10 顺序一次追加 20 行（含 `REVIEW_*`/`SUB_*`/`CAPABILITY_*`） | 20 行新增码全部命中 |
| P-SB-07 | L403–413（§12） | 追加 N10/N12/主体单元聚合 3 行 | `N10`/`N12` 命中 |

**文件头**：增加"补丁应用 2026-11-13"行，保留 `proposed`。

### 1.2 `scheduling-and-capacity.md`

| 补丁 | 落点 | 应用内容 | 验证 |
|---|---|---|---|
| P-RG-03 | L40–53（§2 时序图） | 删除"派发即待复核"分支；改为可派发 + PEP opt 阻断 + 无容量/池不可派发 | 原 `else 需人工复核` = 0 |
| P-RG-04 | L64（§2 关键点） | 复核闸门改为"副作用/生效前闸门 + reviewHint + 恢复" | 含 `portable=false`/逐次审批 |
| P-SB-05 | L85（§3 入队规则 3） | P0 一期不开放 + `SUB_PRIORITY_NOT_ALLOWED` | 原"P0 仅限安全/生产关键自动化" = 0 |
| P-RG-05 → P-PQ-01 | L86–100（§3 入队规则 6/7） | 待复核不占队列（`ReviewHold`）；池状态表（PAUSED 冻结/DRAINING/CLOSED 立即 REJECTED） | `EVT_POOL_PAUSED_TIMEOUT`/`EVT_POOL_DRAINING`/`EVT_POOL_CLOSED` 命中 |
| P-PQ-02 | L211–217（§7 失败表） | 追加池 PAUSED/DRAINING/CLOSED/不存在 4 行 | 4 行命中 |
| P-PQ-03 | L230–238（§9） | 追加 OQ-FLT-03 已按 N9 定稿 | `OQ-FLT-03` 命中 |

### 1.3 `immediate-termination.md`

| 补丁 | 落点 | 应用内容 | 验证 |
|---|---|---|---|
| P-AX-01（=B7 P-B7-01/02） | L32–45（§2） | 拆"资源过期"为安全失败/时效性过期/维护停单 3 行；表后插入"证明过期的分类（B7）" | 3 行 + 4 bullet 命中 |
| P-AX-03（=P3 §2.2） | L64–93（§3.2） | 整块替换 TaskRun 状态图（8 态、无 `TERMINATED_PARTIAL`、`AWAITING_REVIEW` 双出口、无 `EXPIRED`）；补"状态说明" | `AWAITING_REVIEW --> TERMINATION_REQUESTED` 命中；`AWAITING_REVIEW --> APPROVED` = 0 |
| P-AX-04 | L95–128（§3 状态字段） | 整块替换 `termination` JSON（`requestedSafePoint`/`effectiveSafePoint`/`safePointBasis`/`escalatedToSp3`/`evidenceDeadlineAt`/`uncompletedSteps`/`effectKey`） | 7 个新字段命中 |
| P-AX-05 | L152–160（§4.2） | 人工终止不提供安全点选择；grace 10s（OQ-50）/证据截止 30s（OQ-51）；超 grace→SP3→UNCERTAIN | `escalatedToSp3`/`OQ-50`/`OQ-51` 命中 |
| P-AX-06 | L244–262（§9） | 事件追加 `TERMINATION_ESCALATED_TO_SP3`/`TERMINATION_EVIDENCE_DEADLINE_EXCEEDED`/`REVIEW_GATE_*`；新增 3 个错误码表行 | 3 个错误码命中 |
| 一致性（非补丁号） | L252（T-05） | `mkt.compensation.read/manage` → 读 `run.compensation.read` / 处置 `sec.compensation.approve`（C-5/H-3） | 旧名 = 0 |

> 说明：P-AX-01 在 `p3-attestation-and-state.md` 中给出的最终文本已把 B7 的 `TERMINATED_PARTIAL` 统一改为 `TERMINATED/TERMINATED_UNCERTAIN`（partial 为标记），本文件按该最终文本应用。

### 1.4 `execution-pool-and-dsh-registration.md`

| 补丁 | 落点 | 应用内容 | 验证 |
|---|---|---|---|
| P-B7-03 | L166–175（§5 表） | 容量行改为 `capacity.maxConcurrentRuns/sessionReserved` + 中心计数 `globalActiveRuns`；证明行补 `attestationState` 与安全/时效分类 | `globalActiveRuns`/`sessionReserved` 命中；旧 `capacity.activeRuns/queueDepth` = 0 |
| P-B8-07 | L149–165（§4.4 门禁清单） | 7 项门禁：信任锚可验/未吊销、SAN 解析、证明失败分类、节点密钥未退役、审计含指纹前 16 位、列表 200 空/动作 403 | `SHR_TRUST_ANCHOR_STALE`/`SHR_NODE_KEY_RETIRED` 命中 |
| P-AX-02（=B7 P-B7-04） | L230–244（§8 整表） | 失败矩阵拆安全失败/时效性过期/证书过期/信任锚过期/群体性失败/重放/心跳/drift/无候选/tenant 冲突/密钥泄露 | `SHR_CERT_REVOKED`/`SHR_ATTESTATION_EXPIRED`/`SUSPECTED_SYSTEMIC` 命中 |
| 附加（B8 §7 OQ29-1～4） | 文件头、§4.2 标题、§4.2 结论、§9 表 | OQ-29 由"待决/BLOCKER"改为"已决 A（2026-11-11）"；合规硬门禁指向 OQ-FLT-14 仍 OPEN | `OQ-29 已决` 命中；"待 SEC/Human 决策"标题 = 0 |

> **⚠ 与 `final-round/README.md` L69 的冲突处置**：README 规定 `§4.4 门禁清单` 由 **P-SE-03 取代 P-B8-07**（P-SE-03 是含 E-01/E-03/E-04 端点清单的合并版）。本轮按任务清单应用 **P-B8-07**，**未应用 P-SE-03**，因此 §4.4 目前**不含** E-01 额外门禁项。后续应用 P-SE-03 时必须**整块替换** §4.4（不要叠加）；见 §7.1 第 1 项。

### 1.5 `flt-read-apis-r09-r21.md`

| 补丁 | 落点 | 应用内容 | 验证 |
|---|---|---|---|
| P-S-14 | L648–680（§15.2） | `revoke` 改 **202 REQUESTED** + `POST /api/v1/sec/resource-revocations/{id}/decide`；`suspend` 保持 200 但增 `reasonClass`；规则 3 改为"suspend 立即/revoke 202 不立即改状态"；追加规则 6～8 | `202.*REQUESTED` 命中；旧 `200 { ... "registrationStatus": "REVOKED" ...}` = 0 |
| 一致性 | L708–712（§16 错误码） | 追加 `FLT_DUAL_CONTROL_REQUIRED`/`FLT_SOD_VIOLATION`/`FLT_SECURITY_INCIDENT_REQUIRED` | 3 个码命中 |

**文件头**：增加"P-S-14 已应用 2026-11-13"行，保留 `proposed`。

### 1.6 `b4-b7-b8/trust-root-contract.md`

按 `s-sec-decisions.md` §2 的最终修正文本逐块替换（S 文本优先于 B8 原文）：

| S 节 | 落点 | 应用内容 |
|---|---|---|
| §2.1 | L13–21（§0） | 结论拆 5 bullet：S-A 单 source + 旧锚 ≤7d、S-B M1+快照、S-C 专用双人复核、S-D 事件号、PR-28 合规口径 |
| §2.2 | L36–50（§2） | 对象模型生命周期（90d/60d/7d、`TRUSTED/ROTATING/…`、`sec_ca_binding`）；边界 4 改为 M1+快照 |
| §2.3 | L56–66（§3.1） | purpose 表 + `ENROLLMENT_CA.source` 单一生效/import 说明 |
| §2.4 | L86–144（P-B8-02 替换文本） | `sec_trust_anchor` 增 `chain_id/rotating_started_at/rotating_ends_at/verification_only`；新增 `sec_ca_binding`（`trust_epoch`）；7d CHECK；作用域说明 |
| §2.5 | L146–183（P-B8-03 替换文本） | 规则 5～10：节点密钥/ENROLLMENT_CA/吊销权威/私钥边界/单一 source（事务+7d）/trustEpoch |
| §2.6 | L184–233（P-B8-04/05 替换文本） | 信任锚/CA binding/安全事件/dsh-auth:verify API；13 个错误码（含 `CA_SOURCE_CONFLICT`/`CA_ROTATING_WINDOW_EXCEEDED`/`TRUST_ANCHOR_RETIRED`） |
| §2.7 | L239–250（§4.1） | 签发按 `sec_ca_binding` 分 PLATFORM_CA / ENTERPRISE_CA_IMPORT；90d/60d/7d |
| §2.8 | L258–285（§4.3） | M1 集中判定 7 步 + `trustEpoch`/`revocationWatermark` 快照水位 + trust-snapshot purpose（S-B-1 待 SEC） |
| §2.9 | L371–383（§6.2 规则 8） | 实现方式定为方案 1（专用 `sec_resource_revocation`），P05/P11 增视图；DDL 增 `external_incident_ref/second_approver_id/source_of_request` |
| §2.10 | L400–410（§6.3） | 事件号 `sec-inc-`、唯一键 `(tenantId,id)`、原子序列、break-glass 建号、溢出 |
| §2.11 | L412–430（§6.4） | 职责分离矩阵 + 4 条硬约束（含 `sec.resource.revoke.sod`） |
| §2.12 | L432–446（§6.5） | R-05 请求字段 + 202；suspend 200；与 `flt-read-apis` 同步 |
| §2.13 | L551–565（§11） | T-1～T-9 全部改"已决/压测值/实现待 SEC"，OQ-FLT-14 保持 OPEN |
| §2.14 | L567–574（§12） | NOT RUN 更新：区分"已定策略值"与"仍为建议/压测值"；不宣称 SEC 实现 |

附加一致性：§4.2 轮换提前量 `30d→60d`（S-F 策略值）；§7 OQ-29 回写清单标注 OQ29-1～4 **已应用**。

**文件头**：增加"S §2 修正版已应用 2026-11-13"行，保留 `proposed`。

---

## 2. PD 消费方 Action 改名（13 组）

> 依据：`c1-c5-fix.md` §5.4 收敛表 + §5.3 canonical 74 + `P-C5-10`。**只改活动交付文件**；历史评审归档（`pd-auto-design-review*.md`、`pd-run-design-review.md`）不改写，理由见 §2.4。

### 2.1 分组与落点

| # | 旧名 | 新名 | 消费方 | 落点 |
|---|---|---|---|---|
| 1 | `mkt.revocation.read` | `sec.revocation.read` | pd-sec | `01-page-inventory-and-ia.md` L41；`04-interaction-spec-and-prototype.md` E01；`06-design-handoff.md` P03/P04；`prototype/sec-console.html` 角色权限/导航/注册表/页面守卫 |
| 2 | `mkt.revocation.manage` | **拆分**：读→`sec.revocation.read`；命令→`mkt.grant.bulk-revoke.request`（批量重试/终止推送）；补偿决策→`sec.compensation.approve` | pd-sec | `01` L41；`04` B07/E02/E03；`prototype/sec-console.html` 角色权限/注册表/按钮标题 |
| 3 | `mkt.audit.read` | `sec.audit.read` | pd-deliv、pd-auto、pd-flt | pd-deliv 6 文件 15 处；pd-auto `01`/`06`；pd-flt 原型 3 处 |
| 4 | `mkt.audit.export` | `sec.audit.export` | pd-deliv、pd-auto | pd-deliv 导出场景 6 处（`design-handoff` 导出行/A-13、`page-inventory-ia` 导出、`interactive-prototype`、两原型导出提示）；pd-auto 导出注记 2 处 |
| 5 | `mkt.compensation.read` | `run.compensation.read` | （PD 无命中；契约 T-05 已改） | `immediate-termination.md` T-05 已改为 `run.compensation.read` |
| 6 | `run.review.read` | **不新增**；读+决策统一 `mkt.automation.review` | pd-auto | `01` L103、`06` L119（深链 RUN，AUTO 不授予） |
| 7 | `run.review.decide` | `mkt.automation.review` | pd-auto | 同上 |
| 8 | `run.run.control` | 终止→`mkt.automation.terminate`/`mkt.session.terminate`；预检读→`run.run.read` | （pd-run 已收敛） | pd-run 活动文件已无旧名 |
| 9 | `run.compensation.manage` | 读→`run.compensation.read`；处置→`sec.compensation.approve` | （pd-run 已收敛） | pd-run 活动文件已无旧名 |
| 10 | `mkt.task.start` | `mkt.session.create` | （pd-mkt 已无该名） | pd-mkt 活动文件 0 处 |
| 11 | `mkt.automation.replay` | `mkt.automation.dispatch.replay` | pd-auto | 活动文件已用 `dispatch.replay`（P9/前轮） |
| 12 | `mkt.automation.subscribe.approve` | `mkt.automation.approve` | pd-sec | `01` L38；`06` L128；`12` L192；`prototype/sec-console.html` 角色/审批 kind 5 处 |
| 13 | `mkt.tool.grant`（创建） | `mkt.tool.grant.create` | pd-gw | `design-handoff.md` §5 Action 表新增该行（Grant 由会话 READY 后 GW 签发；后台不手工创建） |

### 2.2 逐包结果

| 包 | 改动文件 | 结果 | grep 验证 |
|---|---|---|---|
| pd-sec | `01`、`04`、`06`、`12`、`prototype/sec-console.html` | 旧名 **0**；`sec.revocation.read` 16、`mkt.grant.bulk-revoke.request` 16、`mkt.automation.approve` 5、`sec.compensation.approve` 5 处 | 旧名正则 = 0 |
| pd-deliv | `ui-state-matrix.md`、`design-handoff.md`、`page-inventory-ia.md`、`interactive-prototype.md`、`evidence/selftest-dom.html`、`prototype/deliv-prototype.html` | `mkt.audit.read` → `sec.audit.read` **15 处**；导出场景 → `sec.audit.export` **6 处**；旧名 **0** | `sec.audit.read`=15、`sec.audit.export`=6 |
| pd-gw | `design-handoff.md` | 无旧名；新增 `mkt.tool.grant.create` 行 | 旧名 = 0；新名 = 1 |
| pd-auto | `01-page-inventory-and-ia.md`、`06-design-handoff.md` | `run.review.decide`/`run.review.*` → `mkt.automation.review`（深链 RUN）；`mkt.audit.read` → `sec.audit.read`；导出注记指向 `sec.audit.export` | 活动文件旧名 = 0 |
| pd-flt | `prototype/flt-prototype.html`、`functional-points.md`、`design-handoff.md`、`information-architecture.md`、`ui-state-matrix.md`、`review-agenda.md` | `mkt.audit.read`→`sec.audit.read`（3）；暂停→`mkt.resource.suspend`（11）、吊销→`mkt.resource.revoke.request`（13）、审批→`sec.resource.revoke.approve`；原型角色 caps/按钮同步 | 旧名 = 0 |

### 2.3 `mkt.revocation.manage` 拆分的语义说明（供评审确认）

- `P-C5-10` 对 SEC 包给的是"读→`sec.revocation.read`；命令→`mkt.grant.revoke`（单）/`mkt.grant.bulk-revoke.request`（批量）"。本轮据此把波次级重试/终止推送统一映射为 **`mkt.grant.bulk-revoke.request`**，把补偿决策映射为 **`sec.compensation.approve`**（H-3 C-1）。
- 若 SEC 认为"失败项重试"应使用 canonical #10 `sec.bulk-revocation.retry`（更贴近"重试"语义），需要同步改 `01`/`04`/原型三处；本报告不代 SEC 定名，**当前以 P-C5-10 为准**。

### 2.4 未改（历史/归档，附理由）

| 文件 | 旧名命中 | 理由 |
|---|---:|---|
| `pd-auto/pd-auto-design-review.md`、`pd-auto-design-review-v2.md` | 6 | **评审归档**：记录当时对 `run.review.*` 的判断与差异分析；改写会重写历史证据 |
| `pd-run/pd-run-design-review.md` | 7 | 同上（RUN 包活动文件已按 RUN-R5 收敛） |
| `pd-mkt/*`、`pd-run/*`（活动文件） | 0 | 前轮已收敛；本轮仅核验 |
| 顶层 `design-handoff.md`/`information-architecture.md`/`interaction-spec.md`/`open-questions.md`/`product-brief.md`/`prototype/index.html`、`architect/architecture-design-package.md`/`ready-evidence-schema.md`/`usage-grant-contract.md` | 若干 | **不在本轮 5 个 PD 包范围**；属存量架构/总设计文档，需 Manager 统一回写（见 §7） |
| `decisions/*`、`third-round/*`、`second-round/*`、`adr-bulk-revoke-draft.md`、`contract-rework/README.md` | 若干 | 历史决策/补丁/核对记录，保留原文 |

---

## 3. ADR-0012 编号勘误注（H-10）

- 文件：`docs/adr/0012-immediate-termination.md`（L31 起新增 `## 勘误注（编号；2026-11-13）`）。
- 内容：说明"后果"末句的 **`OQ-43` 是错引**（权威 OQ-43 = 装载超时），已由编号方案拆为 **OQ-50（grace 10s）/ OQ-51（证据截止 30s）**（H-4，Human 2026-11-12；记录见 `adopted-decisions.md` §7）；正式编号登记与 Decision Log 回写仍由 Manager（M-2）执行。
- **边界**：只加勘误注；**未改**决策 1～4、备选方案、后果正文；ADR 状态仍 `accepted`，日期/批准人不变；未重开 ADR。
- 验证：`Select-String docs/adr/0012-immediate-termination.md -Pattern '勘误注|OQ-50|OQ-51|accepted'` → 5 行命中；ADR 正文行数与原文一致（仅追加注）。

---

## 4. 过时文案清理

| 文件 | 位置 | 原文案 | 改为 |
|---|---|---|---|
| `final-round/p1-review-gate.md` | §5.2 表头 | "默认值（建议，待 Human/压测）" | "默认值（A-1/A-2/A-4 仍待 Human/压测；H-1=A 已定）" |
| 同上 | §5.3 选项表 | "**A（推荐）**" | "**A（已定 H-1=A）**" |
| 同上 | §10 影响表 | "Architect（下一轮应用）"（2 行） | "2026-11-13 已应用到本体，见 `patch-application-2-report.md`" |
| `final-round/p3-attestation-and-state.md` | §6 NOT RUN | "未改 immediate-termination/execution-pool 本体（补丁未应用）" | "已按 P-AX-01/02 与 §2.2 应用（文本级）；未实现…" |
| `final-round/p2-subscription-revision.md` | §7 NOT RUN | "未建表/未改契约本体（补丁未应用）" | "automation 本体已按 P-RV-01～06 应用；未建表…" |
| `final-round/p9-subscription-fields.md` | §10 NOT RUN | "未改 automation/scheduling 本体" | "已按 P-SB-01～07/P-SB-05 应用；未建表…" |
| `final-round/p11-pool-queue-semantics.md` | §7 NOT RUN | "未改 scheduling/execution-pool 本体" | "scheduling 已按 P-PQ-01～03 应用；execution-pool 由 B7/B8/P-AX 负责" |
| `final-round/s-sec-decisions.md` | §8 NOT RUN | "trust-root §2 补丁未应用" | "已按 §2 替换应用于 trust-root；flt-read-apis 已按 P-S-14 同步" |
| `final-round/README.md` | 文件头/§0/§2/§4/§5 | "所有补丁未应用"/"未应用契约本体" | 更新为"主要补丁已应用；余 P-SE-03/P-NT-06/P-OQ 等" |
| `immediate-termination.md` | §3.2 末 | "P-AX-03/04 尚未应用到本文件" | 删除，改为"已按 P-AX-03/04 应用（2026-11-13）" |
| `execution-pool-and-dsh-registration.md` | 文件头/§4.2/§9 | "OQ-29（待决）/BLOCKER/推荐" | 已决 A（2026-11-11）；合规硬门禁＝OQ-FLT-14 仍 OPEN |

> 未改的"待决定"表述（保留，因其仍为真）：P1 §11 N6-2/N6-3 默认值、P3 §6 H-B/N3-3、P9 N10 三选项、B8 T-7（OQ-FLT-14）。这些不是"已定却写成待定"，而是确实未签。

---

## 5. 验证（实际执行的 grep / 脚本）

工作目录：`E:\work\deepseek harness`。

| # | 检查 | 命令要点 | 结果 |
|---|---|---|---|
| 1 | automation 本体 | `Select-String automation-subscription-contract -Pattern 'AS-INV-1[0-3]\|pendingRevisionNo\|SUB_CAPABILITY_OUT_OF_SCOPE\|REVIEW_CHECKPOINT_LOST\|CAPABILITY_DRIFT'` | 16 行 / 17 token 命中 |
| 2 | scheduling 本体 | `…scheduling-and-capacity -Pattern 'EVT_POOL_PAUSED_TIMEOUT\|EVT_POOL_DRAINING\|EVT_POOL_CLOSED\|OQ-FLT-03\|ReviewHold\|SUB_PRIORITY_NOT_ALLOWED'` | 9 行 / 12 token 命中 |
| 3 | termination 本体 | `…immediate-termination -Pattern 'AWAITING_REVIEW --> TERMINATION_REQUESTED\|TERMINATION_REASON_NOT_ALLOWED\|escalatedToSp3\|ATTESTATION_EXPIRED_TIMELINESS'` | 11 行 / 12 token 命中 |
| 4 | execution-pool 本体 | `…execution-pool-and-dsh-registration -Pattern 'globalActiveRuns\|SHR_TRUST_ANCHOR_STALE\|SHR_NODE_KEY_RETIRED\|OQ-29 已决'` | 7 行 / 7 token 命中 |
| 5 | flt-read 本体 | `…flt-read-apis-r09-r21 -Pattern '202.*REQUESTED\|FLT_DUAL_CONTROL_REQUIRED\|FLT_SOD_VIOLATION\|FLT_SECURITY_INCIDENT_REQUIRED'` | 8 行 / 10 token 命中 |
| 6 | trust-root 本体 | `…trust-root-contract -Pattern 'rotating_ends_at\|trust_epoch\|sec_ca_binding\|CA_ROTATING_WINDOW_EXCEEDED\|TRUST_ANCHOR_RETIRED\|SEC_CA_DUAL_SOURCE_ACTIVE\|M1 集中判定'` | 21 行 / 24 token 命中 |
| 7 | ADR 勘误注 | `Select-String docs/adr/0012-immediate-termination -Pattern '勘误注\|OQ-50\|OQ-51\|accepted'` | 5 行命中 |
| 8 | 旧分支清零 | automation `无需复核且容量可用\|PENDING_APPROVAL --> ACTIVE: SEC 审批通过`；scheduling `else 需人工复核\|P0 仅限…`；execution-pool `capacity.activeRuns/queueDepth\|过期 → 403，运行中按策略终止`；flt-read 旧 200 REVOKED；trust-root `切换时点 \+ 90d\|实现方式二选一` | **全部 0** |
| 9 | PD 5 包旧名 | `mkt.revocation.(read\|manage)\|mkt.audit.(read\|export)\|mkt.automation.subscribe.approve\|run.review.(read\|decide)\|run.run.control\|mkt.task.start\|mkt.automation.replay\|mkt.compensation.*`（限 pd-sec/pd-deliv/pd-gw/pd-auto 活动文件/pd-flt） | **0** |
| 10 | PD 新名落点 | pd-sec `sec.revocation.read`=16、`mkt.grant.bulk-revoke.request`=16、`mkt.automation.approve`=5、`sec.compensation.approve`=5；pd-deliv `sec.audit.read`=15、`sec.audit.export`=6；pd-auto `sec.audit.export`=2；pd-flt `mkt.resource.suspend`=11、`mkt.resource.revoke.request`=13、`sec.audit.read`=3；pd-gw `mkt.tool.grant.create`=1 | 全部命中 |
| 11 | 代码围栏 | 7 个契约/ADR 文件 `^(\`{3,})` 配对扫描 | **全部 OK** |
| 12 | HTML 内联 JS | 提取 `<script>` 内容 → `node --check`（sec-console/flt-prototype/deliv-prototype/selftest-dom） | **exit=0（4/4）** |
| 13 | 编码 | 首字节检查 | 所有编辑文件 **UTF-8 无 BOM** |
| 14 | 文档链接 | `python .tasks/review/check-design-document-links.py` | **`checkedLinks=2016 broken=0`**（写入本报告前 `2005`，加入本报告链接后 `2016`） |
| 15 | 未改生产代码 | 本轮 `edit` 目标清单 | 仅 `.md`/`.html`/ADR 勘误注；无 `.ts/.mjs/.sql/.json` 生产文件 |

> 说明：验证 #9 的"0"**不含**历史评审归档（§2.4）与 `decisions/`、`second/third-round/` 补丁记录；这些文件中的旧名是历史证据，不应改写。

---

## 6. 改动文件清单（35）

**契约 / 架构 / ADR（7）**

1. `architect/automation-subscription-contract.md`
2. `architect/scheduling-and-capacity.md`
3. `architect/immediate-termination.md`
4. `architect/execution-pool-and-dsh-registration.md`
5. `architect/contract-rework/flt-read-apis-r09-r21.md`
6. `architect/contract-rework/b4-b7-b8/trust-root-contract.md`
7. `docs/adr/0012-immediate-termination.md`（**仅末尾勘误注**）

**final-round 补丁状态/索引（7）**

8. `final-round/README.md`
9. `final-round/p1-review-gate.md`
10. `final-round/p2-subscription-revision.md`
11. `final-round/p3-attestation-and-state.md`
12. `final-round/p9-subscription-fields.md`
13. `final-round/p11-pool-queue-semantics.md`
14. `final-round/s-sec-decisions.md`

**PD（20）**

15. `pd-sec/01-page-inventory-and-ia.md`
16. `pd-sec/04-interaction-spec-and-prototype.md`
17. `pd-sec/06-design-handoff.md`
18. `pd-sec/12-data-model-and-authority-contract.md`
19. `pd-sec/prototype/sec-console.html`
20. `pd-deliv/ui-state-matrix.md`
21. `pd-deliv/design-handoff.md`
22. `pd-deliv/page-inventory-ia.md`
23. `pd-deliv/interactive-prototype.md`
24. `pd-deliv/evidence/selftest-dom.html`
25. `pd-deliv/prototype/deliv-prototype.html`
26. `pd-gw/design-handoff.md`
27. `pd-auto/01-page-inventory-and-ia.md`
28. `pd-auto/06-design-handoff.md`
29. `pd-flt/prototype/flt-prototype.html`
30. `pd-flt/functional-points.md`
31. `pd-flt/design-handoff.md`
32. `pd-flt/information-architecture.md`
33. `pd-flt/ui-state-matrix.md`
34. `pd-flt/review-agenda.md`

**本报告（1）**

35. `final-round/patch-application-2-report.md`

---

## 7. 剩余项（本轮未做 / 不能宣称）

### 7.1 契约本体仍未应用（不属本轮任务清单或存在所有权冲突）

1. **P-SE-03（`execution-pool` §4.4 合并版）**：README L69 规定它**取代 P-B8-07**；本轮按任务清单应用 P-B8-07，故 §4.4 仍缺 **E-01/E-03/E-04 端点清单与 E-01 `orgPositionId` 门禁**。后续必须**整块替换**（不叠加），并同步 P-SE-04 错误码。
2. **`sec-read-models.md §8` 的 B8 P-B8-01～05（S 版重出）**：本轮只更新了 `trust-root-contract.md` 中的补丁文本；`sec-read-models.md` §8.1/§8.2/§8.3 仍是旧 purpose/信任锚模型（无 `NODE_IDENTITY`/`ENROLLMENT_CA`/`sec_ca_binding`/`trust_epoch`）。需下一轮按 README L82 应用。
3. **P-OQ-07/08/09**：`immediate-termination.md` §11 仍写 `OQ-43`（应与 ADR 勘误注一致改为 OQ-50/51）；`scheduling-and-capacity.md` §9 的 OQ-37 子项编号、`attestation-expiry-semantics.md` §7 阈值表未按 P6 回写。**本报告不代 Manager 改 OQ 编号**。
4. **P-NT-06（`execution-pool` §4.2 方案 A 行）/ P-LS-02（§5 心跳）**：README 矩阵列为本目录补丁，但未在本轮任务清单；未应用。
5. **P-B8-06（§4.5 PR-28 解释插入 `execution-pool`）**：未应用（B8 本体已含 §4.5 文本，但 execution-pool 仍无该小节）。
6. **P4/P7/P8 相关契约侧补丁**（不在本轮任务清单）：`resource-manifest-contract.md`（P-LS-01/03、P-NT-01～05）、`usage-grant-contract.md`（P-SE-01）、`ready-evidence-schema.md`（P-SE-02/04）仍未应用；`p4-lease-authority.md`/`p7-trust-root-sec.md` 的"下一轮应用"标记仍成立。

### 7.2 PD / 存量文档

1. **顶层设计文档旧 Action 未改**：`.tasks/review/EAAGP-004-v2/design-handoff.md`（`mkt.audit.read/export`、`mkt.task.start`、`mkt.tool.grant`）、`information-architecture.md`、`interaction-spec.md`、`open-questions.md`、`product-brief.md`、`prototype/index.html`、`architect/architecture-design-package.md`、`architect/ready-evidence-schema.md`、`architect/usage-grant-contract.md`、`adr-bulk-revoke-draft.md`。这些不在 5 个 PD 包范围，需 Manager 统一回写。
2. **`sec.key.verify`**（pd-sec 角色矩阵/原型）不在 canonical 74（应为 `sec.key.read`/`sec.key.manage`），也不在 13 组收敛表；本轮未改，建议 SEC 定名后一并清理。
3. **`mkt.revocation.manage` 的"重试"语义**（§2.3）：当前用 `mkt.grant.bulk-revoke.request`；若 SEC 选 `sec.bulk-revocation.retry`，需再改 `01`/`04`/原型多处（角色 caps、注册表、按钮标题）。

### 7.3 SEC / Manager / Human

- **SEC 未会签**：C-4（7d/`trustEpoch`/快照水位）、C-5（canonical 74）仍只是 Architect 定稿；SEC 注册表**零改动**，所有 Action 仍 `PROPOSED_NOT_REGISTERED`。
- **SEC 实现前提未落**：`TRUST_SNAPSHOT` purpose（S-1）、`revocationSeq` 存储（S-3）、CA 密钥托管（S-4）、7 Action 登记（S-5）。
- **Manager**：`design-review-decision-table.md` 签批栏仍空；OQ-50/51 正式登记、Decision Log、D-1～D-11、页面 ID 映射（H-9）、T4-CGATE 机读校验（P-C5-11）均未执行。
- **Human**：未对任何本轮变更做签批；本报告不伪造确认。

### 7.4 不能宣称

- ❌ "契约已冻结/可冻结"：签批栏为空、SEC 未会签、剩余补丁（P-SE-03 等）未应用。
- ❌ "SEC 已接受 C-4/C-5" 或 "Action 已登记"：注册表零改动。
- ❌ "所有 Action 旧名已清零"：历史评审归档与存量设计文档仍保留旧名（属记录/待 Manager 回写）。
- ❌ "实现完成"：未建表/API/Action/事件，未实现终止链/CA/信任锚/复核闸门。
- ❌ "ADR-0012 已重开/决策已改"：只加编号勘误注，决策正文与 `accepted` 状态未动。

---

## 8. NOT RUN（本文件）

- 未改生产代码/Migration/SEC 注册表/架构基线；未建表/API/Action/事件。
- 未实现 ReviewGate/终止链/修订/CA/信任锚/快照/双人复核/池状态机。
- 未跑 E1/E2/E3、压测、安全测试；未验证 7d/10s/30s/24h/300s 阈值的可行性。
- 未在浏览器渲染回归 `pd-sec`/`pd-deliv`/`pd-flt` 原型；仅做内联 JS 语法检查（`node --check`）与旧名 grep。截图证据未重拍。
- 未 commit/push；未代替 Human/SEC/Manager 做任何确认。
