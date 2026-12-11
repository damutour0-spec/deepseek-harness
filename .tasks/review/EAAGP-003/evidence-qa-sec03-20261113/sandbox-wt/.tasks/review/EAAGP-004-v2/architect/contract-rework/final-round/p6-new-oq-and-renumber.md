# P6 新开 OQ 与 OQ 编号收敛（同步 Human 批准记录）

- 文档状态：`proposed`（EAAGP-004-v2 契约修订轮 final-round；**本文件只给编号方案与文本，不代替 Human 决策、不代替 Manager 记录**）
- 日期：2026-11-12
- 主责：Architect Agent（编号与影响）；**Manager 执行记录同步**；**Human 决定 OQ-50/51**
- 来源：`decisions/consolidated-summary.md` §4 N5、§5 第 2 项、§6 P6；`decisions/adopted-decisions.md` N5；`open-questions.md` §5.5（编号消歧权威表）
- 边界：**只写本文件**；不改 `open-questions.md`/`OQ-closure-and-parallel-plan.md`/`immediate-termination.md` 本体；不 commit/push；不伪造 Human 批准。
- 关键前提：**Human 在 `OQ-closure` §2 是按旧编号批准的**（OQ-37=Session 执行位置、OQ-38=离线与终止）。因此"只改契约里的号"不够，**必须同步改批准记录**，否则已批准的决定会挂到错误主题上。

---

## 0. 一句话结论

1. **新开 2 个 OQ（Human）**：**OQ-50 = 终止宽限 `terminationGraceMs`（建议 10s）**；**OQ-51 = 终止证据截止 `terminationEvidenceDeadlineMs`（建议 30s）**。两者当前**没有有效编号**（终止契约 §11 的 `OQ-43` 与权威 OQ-43「装载超时」撞号）。
2. **旧号全部收敛到 `open-questions.md` §5.5 的权威表**：`OQ-36→OQ-44`、`OQ-37→OQ-45`、`OQ-38→OQ-46`、`OQ-39→OQ-47`、`OQ-40→OQ-48`、`OQ-41→OQ-49`。**批准记录（`OQ-closure` §2、`open-questions` §5.3/§5.4）必须加"旧号→新号"注记**。
3. **`OQ-43` 双状态收敛**：权威 OQ-43 = 装载超时，Manager 已在 §5.3 关闭；`open-questions` §6.2 仍写 OPEN 属**陈旧行**，应标 `SUPERSEDED by §5.3`。
4. 终止契约 §11 另外两个撞号（`OQ-37` 执行器取消、`scheduling` §9 `OQ-37` 高风险专用资源池）**不新开编号**，改为**权威 OQ-37 的子项**（`OQ-37.cancel` / `OQ-37.secure-pool` 文字引用），避免 OQ 膨胀。

---

## 1. 现状核对（只读证据，行号已核）

| # | 位置 | 内容 | 问题 |
|---|---|---|---|
| C1 | `immediate-termination.md` §11 L233 | `OQ-37 本地工具/执行器是否可协作取消` | 权威 OQ-37 = 本地工具允许范围与执行器形态（另一主题） |
| C2 | 同上 L234 | `OQ-38 高风险离线策略` | 权威 OQ-38 = 本地工具参数约束/证据/离线；而 Human 批准的"离线与终止"是 **OQ-46**（旧号 OQ-38） |
| C3 | 同上 L235 | `OQ-43 终止宽限与超时` | 权威 OQ-43 = 装载超时；**该主题没有任何有效编号** |
| C4 | `scheduling-and-capacity.md` §9 L217 | `OQ-37 高风险专用资源池` | 与权威 OQ-37 撞号 |
| C5 | `attestation-expiry-semantics.md` §7 L272 | `termination.graceMs … Human（OQ-43）` | 同 C3 |
| C6 | `OQ-closure-and-parallel-plan.md` §1 L17–L20 | A 类关闭写 `OQ-36 制品分发`/`OQ-39`/`OQ-40`/`OQ-41` | 这些是旧号；权威同号为强制清单/本地工具/KB/Model |
| C7 | 同上 §2 L48–L49 | `OQ-37 Session 执行位置` / `OQ-38 离线与终止` | 旧号批准；权威应为 OQ-45 / OQ-46 |
| C8 | `open-questions.md` §5.3 L132–L135 | `OQ-36/39/40/41` 关闭 | 同 C6（旧号） |
| C9 | `open-questions.md` §5.4 L148–L149 | `OQ-37/38` Human 批准 | 同 C7 |
| C10 | `open-questions.md` §6.2 L207 | `OQ-42 … OPEN（Blocker）` | Human 已在 §5.4 批准（RESOLVED）→ 陈旧 |
| C11 | `open-questions.md` §6.2 L208 | `OQ-43 … OPEN（Major）` | Manager 已在 §5.3 关闭 → 陈旧 |
| C12 | `open-questions.md` §5.1 L112–L116 | `OQ-37/38/39/40/41` 旧定义仍在正文 | 与 §5.5 权威表并存，易被再次误引 |
| C13 | `open-questions.md` §5.5 L156–L180 | 编号消歧权威表 | **以本表为准**；但批准记录未回写 |

---

## 2. 新开 OQ（Human）

### 2.1 OQ-50 终止宽限

| 字段 | 内容 |
|---|---|
| **ID** | `OQ-50`（新开；权威编号，未被占用） |
| **问题** | 终止宽限 `terminationGraceMs` 的默认值与上限？超时后是否自动升级 `SP3_FORCE_KILL` 并标记 `TERMINATED_UNCERTAIN`？ |
| **背景/歧义** | 该值只出现在 `immediate-termination.md` §4.2 L117 与 §11 L235，被误写为 `OQ-43`（撞号）；`doc/ADR-14` 未定义数值；ADR-14 决策 1 只要求"安全点结束"，未给时限。该值**决定部分完成与未知副作用的判定边界**（P3）。 |
| **当前处理（契约按建议值组织）** | 默认 **10s**；超时自动升级 `SP3` → `TERMINATED_UNCERTAIN`；`escalatedToSp3=true`；不提供人工选择安全点（D2） |
| **备选方案** | A. 10s（推荐）　B. 30s（更宽容，但撤销生效变慢）　C. 按工具声明分级（`terminationPolicy` 已含 SP 级别，可与 grace 解耦）　D. 不设上限，只靠 Lease TTL |
| **推荐** | **A：10s**（与 `Lease TTL 300s`/推送延迟 ≤5s 同一量级；高风险工具声明 SP2 时实际由 SP2 的 ≤5s+executor 响应兜底） |
| **影响** | `TERMINATED` vs `TERMINATED_UNCERTAIN` 的判定；撤销生效窗口；PD 终止页文案与 AC；T4-RUN AC-2 |
| **决策人** | **Human**（SEC 会签；Manager 记录） |
| **状态** | **OPEN（待 Human）** |
| **落点** | `immediate-termination.md` §4.2/§11；`attestation-expiry-semantics.md` §7；`p3-attestation-and-state.md` §3.1 |

### 2.2 OQ-51 终止证据截止

| 字段 | 内容 |
|---|---|
| **ID** | `OQ-51`（新开；未被占用） |
| **问题** | 终止证据回传截止 `terminationEvidenceDeadlineMs` 的默认值？到期未回传时，服务端是否直接判 `TERMINATED_UNCERTAIN`？ |
| **背景/歧义** | 同 OQ-50；该值只在终止契约 §11 L235 出现，无有效编号。它决定"控制面不可达时"的终态是 `TERMINATED` 还是 `UNCERTAIN`。 |
| **当前处理** | 默认 **30s**；到期未回传 → 服务端置 `TERMINATED_UNCERTAIN` + 告警 `TERMINATION_EVIDENCE_DEADLINE_EXCEEDED`（**不透支为 `TERMINATED`**） |
| **备选方案** | A. 30s（推荐）　B. 60s　C. 与 `terminationGraceMs` 同值　D. 无限等待（不推荐：不可审计） |
| **推荐** | **A：30s**（= grace 10s + 网络/签名回传窗口；与推送延迟预算一致） |
| **影响** | 终止证据完整性；`partial`/未知副作用判定；对账与审计；PD 证据页 |
| **决策人** | **Human**（SEC 会签） |
| **状态** | **OPEN（待 Human）** |
| **落点** | 同上 |

### 2.3 不新开、改为子项的两个撞号（说明）

| 旧引用 | 处理 | 理由 |
|---|---|---|
| `immediate-termination.md` §11 `OQ-37 执行器取消协议` | 改为引用 **`OQ-37`（权威：本地工具允许范围与执行器形态）的子项 `OQ-37.cancel`**；决策文本保留在终止契约，不再单列 ID | 执行器能否协作取消是"执行器形态"的一部分；单开新号会与 OQ-37 重复决策 |
| `scheduling-and-capacity.md` §9 `OQ-37 高风险专用资源池` | 改为 **`OQ-37` 的子项 `OQ-37.secure-pool`**（受管设备/专用 worker 的池化表达） | 与 `tool-execution-modes.md` 的 OQ-37 口径一致 |

> 二者均**不改变** OQ-37 的既有状态（OPEN，Human + SEC）；本文件不关闭任何 OQ。

---

## 3. 编号收敛表（旧号 → 新号）

以 `open-questions.md` §5.5（L156–L180）为权威。

| 旧号（Manager 后加） | 新号 | 主题 | 当前状态 |
|---|---|---|---|
| OQ-36 | **OQ-44** | 制品分发方式（池级预分发 / 按需拉取 / 混合） | Manager 已关闭（§5.3 旧号行）→ 需回写 |
| OQ-37 | **OQ-45** | Session 执行位置（仅已注册 DSH 资源 / 后台托管） | Human 已批准（§2/§5.4 旧号行）→ 需回写 |
| OQ-38 | **OQ-46** | 离线会话与立即终止 | Human 已批准（同上）→ 需回写 |
| OQ-39 | **OQ-47** | 池级部署技术映射 | Manager 已关闭 → 需回写 |
| OQ-40 | **OQ-48** | 启动可用性判定 | Manager 已关闭 → 需回写 |
| OQ-41 | **OQ-49** | 会话版本解析权威 | Manager 已关闭 → 需回写 |
| — | **OQ-43** | 装载超时/重试/PARTIAL | Manager 已关闭（§5.3，**编号本身正确**） |

---

## 4. 精确同步补丁（Manager 执行；本文件不改本体）

> 原则：**保留旧号原文 + 追加新号注记**（不删除历史），避免"已批准决定找不到"。

### P-OQ-01 `OQ-closure-and-parallel-plan.md` §1 表（L13–L21）

**原文（锚点，逐行）**：

```text
| **OQ-36** 制品分发 | 混合（池级预分发 + 按需兜底） | ADR-11 |
| **OQ-39** 池级部署技术映射 | 扩展 RuntimeAssignment（池内自动 Desired），不新增 PoolDeployment | ADR-10 |
| **OQ-40** 启动可用性判定 | 只要求用户当前资源可用；池整体阈值后续 | ADR-10 |
| **OQ-41** 会话版本解析 | Grant 固定版本；升级显式申请 | ADR-8 |
```

**替换为**：

```text
| **OQ-44**（旧号 OQ-36） 制品分发 | 混合（池级预分发 + 按需兜底） | ADR-11 |
| **OQ-47**（旧号 OQ-39） 池级部署技术映射 | 扩展 RuntimeAssignment（池内自动 Desired），不新增 PoolDeployment | ADR-10 |
| **OQ-48**（旧号 OQ-40） 启动可用性判定 | 只要求用户当前资源可用；池整体阈值后续 | ADR-10 |
| **OQ-49**（旧号 OQ-41） 会话版本解析 | Grant 固定版本；升级显式申请 | ADR-8 |
```

> `OQ-31/32/34/35/43` 四行编号本身正确，不改。

### P-OQ-02 `OQ-closure-and-parallel-plan.md` §2 Human 签批表（L44–L50）

**原文（锚点，第 5/6 行）**：

```text
| 5 | **OQ-37** Session 执行位置 | ✅ **A. 只允许用户已注册 DSH 资源** |
| 6 | **OQ-38** 离线与终止 | ✅ **A. 高风险禁止离线；低风险租约到期 fail-closed** |
```

**替换为**：

```text
| 5 | **OQ-45**（Human 批准时的旧号：OQ-37） Session 执行位置 | ✅ **A. 只允许用户已注册 DSH 资源** |
| 6 | **OQ-46**（Human 批准时的旧号：OQ-38） 离线与终止 | ✅ **A. 高风险禁止离线；低风险租约到期 fail-closed** |
```

并在表下追加：

```text
> 编号说明（2026-11-12）：本表按 `open-questions.md` §5.5 的权威口径回写。Human 批准时使用旧号；**决定内容未变**，仅编号对齐，避免与权威 OQ-37/38（本地工具范围/参数约束）混淆。
```

### P-OQ-03 `open-questions.md` §5.3 表（L126–L136）

同 P-OQ-01 的 4 行替换（`OQ-36→OQ-44`、`OQ-39→OQ-47`、`OQ-40→OQ-48`、`OQ-41→OQ-49`），保留旧号注记。

### P-OQ-04 `open-questions.md` §5.4 表（L142–L150）

**原文（锚点，第 5/6 行）**：

```text
| OQ-37 | A. 只允许用户已注册 DSH 资源 | RESOLVED（Human） |
| OQ-38 | A. 高风险禁止离线；低风险租约到期 fail-closed | RESOLVED（Human） |
```

**替换为**：

```text
| OQ-45（旧号 OQ-37） | A. 只允许用户已注册 DSH 资源 | RESOLVED（Human 2026-11-11；按 §5.5 回写编号） |
| OQ-46（旧号 OQ-38） | A. 高风险禁止离线；低风险租约到期 fail-closed | RESOLVED（Human 2026-11-11；按 §5.5 回写编号） |
```

### P-OQ-05 `open-questions.md` §6.2 陈旧行（L207/L208）

**原文（锚点）**：

```text
| OQ-42 | SessionManifest 签名密钥、验证、防重放与时钟偏差 | 会话信任链 | Architect + SEC | OPEN（Blocker） |
| OQ-43 | 装载超时/重试/PARTIAL 策略；可选资源降级如何呈现 | Ready 语义 | Human + Architect | OPEN（Major） |
```

**替换为**：

```text
| OQ-42 | SessionManifest 签名密钥、验证、防重放与时钟偏差 | 会话信任链 | Architect + SEC | **RESOLVED（Human 2026-11-11，见 §5.4）；实现细节待 SEC**（本行为历史记录） |
| OQ-43 | 装载超时/重试/PARTIAL 策略；可选资源降级如何呈现 | Ready 语义 | Human + Architect | **RESOLVED（Manager 2026-11-11，见 §5.3）**（本行为历史记录） |
```

> 目标：消除"同一 OQ 同时 RESOLVED 与 OPEN"的读法；**不新增决定**。

### P-OQ-06 `open-questions.md` §6.2 追加新 OQ 行

**位置**：§6.2 表末（L208 之后）。

**追加**：

```text
| OQ-50 | 终止宽限 `terminationGraceMs` 默认值与上限；超时是否自动升级 SP3 并标记 `TERMINATED_UNCERTAIN` | 终止判定边界、撤销生效窗口 | Human（SEC 会签） | **OPEN（Blocker，P6 新开）** |
| OQ-51 | 终止证据回传截止 `terminationEvidenceDeadlineMs`；到期未回传是否直接判 `TERMINATED_UNCERTAIN` | 终止证据完整性、审计对账 | Human（SEC 会签） | **OPEN（Blocker，P6 新开）** |
```

### P-OQ-07 `immediate-termination.md` §11 表（P6 独占，L228–L236）

> 该表在 final-round 中**只由本文件修改**（P3 明确不碰，避免双补丁）。

**原文（整表，锚点）**：

```text
| ID | 事项 | 本文建议 | 决策人 |
|---|---|---|---|
| OQ-30 | 安全点定义、工具中断、补偿、partial（BLOCKER） | 上述 SP0–SP3 + 显式 partial + 补偿分类；高风险默认 SP1/SP2 | Human + SEC |
| OQ-37 | 本地工具/执行器是否可协作取消 | 建议受控执行器必须支持 SIGTERM/取消协议；否则按 SP3 处理 | Human + SEC |
| OQ-38 | 高风险离线策略 | 高风险 `FORBIDDEN`；低风险 `TTL_ONLY` | Human + SEC |
| OQ-43 | 终止宽限与超时 | grace 默认 10s；终止证据 deadline 30s | Human |
| DD-31 | partial 是否允许后续补装/续跑 | 不建议"续跑同会话"；可新会话重做（显式） | Human（PENDING） |
```

**替换为**：

```text
| ID | 事项 | 本文建议 | 决策人 |
|---|---|---|---|
| OQ-30 | 安全点定义、工具中断、补偿、partial（BLOCKER） | 上述 SP0–SP3 + 显式 partial + 补偿分类；高风险默认 SP1/SP2 | Human + SEC（已决 A：当前工具完成后停止新调用） |
| OQ-37.cancel | 子项：受控执行器是否必须支持协作取消（SIGTERM/取消协议）；不支持则按 SP3 | 必须支持；否则按 SP3 处理 | Human + SEC（父项 OQ-37：本地工具允许范围与执行器形态） |
| **OQ-46** | 高风险离线策略（旧号 OQ-38 的批准主题：离线与立即终止） | 高风险 `FORBIDDEN`；低风险 `TTL_ONLY` | **已决（Human 2026-11-11 A）；编号按 `open-questions` §5.5 回写** |
| **OQ-50** | 终止宽限 `terminationGraceMs` | 默认 **10s**；超时自动升级 SP3 → `TERMINATED_UNCERTAIN` | **Human（P6 新开，待决）** |
| **OQ-51** | 终止证据截止 `terminationEvidenceDeadlineMs` | 默认 **30s**；到期未回传 → `TERMINATED_UNCERTAIN` | **Human（P6 新开，待决）** |
| DD-31 | partial 是否允许后续补装/续跑 | 不建议"续跑同会话"；可新会话重做（显式） | Human（PENDING） |
```

### P-OQ-08 `scheduling-and-capacity.md` §9 表（L212–L217）

**原文（锚点，最后一行）**：

```text
| OQ-37 | 高风险专用资源池 | 独立 pool tag（如 `secure-worker`），高风险任务只匹配该池 | Human + SEC |
```

**替换为**：

```text
| OQ-37.secure-pool | 子项：高风险专用资源池（父项 OQ-37 本地工具执行器形态） | 独立 pool tag（如 `secure-worker`），高风险任务只匹配该池 | Human + SEC |
```

### P-OQ-09 `attestation-expiry-semantics.md` §7 L272

**原文（锚点，行内）**：

```text
| `termination.graceMs` | `10000` | 1–60s | 终止宽限 | Human（OQ-43） | 同上 |
```

**替换为**：

```text
| `termination.graceMs` | `10000` | 1–60s | 终止宽限 | **Human（OQ-50）** | 同上 |
| `termination.evidenceDeadlineMs` | `30000` | 10–120s | 终止证据截止 | **Human（OQ-51）** | 同上 |
```

---

## 5. 编号登记表（防止再次撞号）

> 以 `open-questions.md` §5.5 为权威；本表是**只读快照**（2026-11-12），新增 OQ 前必须核对 max+1（当前最大 **OQ-51**）。

| 号段 | 主题（权威口径） | 状态 |
|---|---|---|
| OQ-36 | 强制/可选最终清单（Role/Skill/Model；KB/Memory 降级） | OPEN（Human） |
| OQ-37 | 本地工具允许范围与执行器形态（含 `.cancel`/`.secure-pool` 子项） | OPEN（Human + SEC，Blocker） |
| OQ-38 | 本地工具参数约束/证据粒度/离线 | OPEN（Human + SEC，Major） |
| OQ-39 | KB connector 过滤契约/检索审计/数据边界 | OPEN（Architect） |
| OQ-40 | Model profile/端点/密钥/数据外发 | OPEN（Architect + SEC） |
| OQ-41 | Memory 同意/租户边界/清除 | OPEN（Human + SEC，Blocker） |
| OQ-42 | SessionManifest 签名密钥/验签/防重放（+ B8 扩展：节点信任根） | RESOLVED（Human A）；实现待 SEC |
| OQ-43 | 装载超时/重试/PARTIAL | RESOLVED（Manager） |
| OQ-44 | 制品分发 | RESOLVED（Manager，旧号 OQ-36） |
| OQ-45 | Session 执行位置 | RESOLVED（Human，旧号 OQ-37） |
| OQ-46 | 离线会话与立即终止 | RESOLVED（Human，旧号 OQ-38） |
| OQ-47 | 池级部署技术映射 | RESOLVED（Manager，旧号 OQ-39） |
| OQ-48 | 启动可用性判定 | RESOLVED（Manager，旧号 OQ-40） |
| OQ-49 | 会话版本解析权威 | RESOLVED（Manager，旧号 OQ-41） |
| **OQ-50** | **终止宽限** | **OPEN（Human，P6 新开）** |
| **OQ-51** | **终止证据截止** | **OPEN（Human，P6 新开）** |

**禁止**：再把 `OQ-37/38/43` 用于本地执行器取消、高风险专用池、终止宽限/证据截止（本文件已给出正确引用）。

---

## 6. 影响与回写清单

| 文件 | 改动 | Owner |
|---|---|---|
| `OQ-closure-and-parallel-plan.md` §1/§2 | P-OQ-01/02 | **Manager** |
| `open-questions.md` §5.3/§5.4/§6.2 | P-OQ-03/04/05/06 | **Manager** |
| `immediate-termination.md` §11 | P-OQ-07 | Architect（下一轮应用） |
| `scheduling-and-capacity.md` §9 | P-OQ-08 | Architect（下一轮应用） |
| `b4-b7-b8/attestation-expiry-semantics.md` §7 | P-OQ-09 | Architect（下一轮应用） |
| `b4-b7-b8/README.md` §4.1 H-D（引用 OQ-43） | 改为 OQ-50 | Architect |
| `module-impact-plans/*`、`architecture-design-package.md` | 若引用 OQ-37/38/43 且指旧义，按 §3 表回写 | Architect（批次） |
| Decision Log | 新增 OQ-50/51 条目（Human 拍板后） | **Manager** |

---

## 7. NOT RUN / 未执行

- 未修改 `open-questions.md`/`OQ-closure`/`immediate-termination.md`（补丁未应用）；未关闭/新开任何 OQ 的**实际状态**（OQ-50/51 为提案，待 Human）。
- 未改代码/注册表/PD/ADR；未 commit/push；未伪造 Human 或 Manager 记录。
- **OQ-50/51 的默认值（10s/30s）为建议值**，未实测、未获批准。
