# 三轮回执核对（EAAGP-004-v2）

- 文档状态：`proposed`（**Architect 回执产物；未经 Human/Manager 审批；不构成实施授权**）
- 日期：2026-11-12
- 主责：Architect Agent（三轮回执轮，按 M-11）
- 核对输入：
  1. [c1-c5-fix.md](./c1-c5-fix.md)（C-1～C-5 定稿语义 + 补丁文本）
  2. [remaining-blockers.md](../second-round/remaining-blockers.md)（8 点差异 + 4 PD 返工项）
  3. [second-round-check.md](../second-round/second-round-check.md)（二轮证据）
  4. 4 个 PD 的二轮返工响应：[pd-mkt/10-rework-response.md](../../../pd-mkt/10-rework-response.md)、[pd-auto/README.md](../../../pd-auto/README.md)、[pd-run/README.md](../../../pd-run/README.md) §0、[pd-flt/integration-context.md](../../../pd-flt/integration-context.md) §11 / [open-questions.md](../../../pd-flt/open-questions.md)
  5. [adopted-decisions.md §7](../../../decisions/adopted-decisions.md)（H-1～H-11）、`docs/adr/0006`～`0012`
- 边界：**只写本目录**；未改生产代码/Migration/SEC 注册表/PD 文件/`docs/adr`/契约本体；未 commit/push；**未伪造 Human/SEC/Manager 确认**。
- 效力：本文**只核差异项**，不重做全量 8 点校验；所有 `P-C*-*` 补丁仍**未应用**，本文不宣称"已修复"。

---

## 0. 结论摘要

判定口径：**PASS** = 契约本体 + PD 侧均一致；**PARTIAL** = 定稿语义成立但本体/PD 只部分落实；**FAIL** = 被核对象仍自相矛盾或残留。

| # | 核对项 | 判定 | 关键证据 / 缺口 |
|---|---|---|---|
| 1 | **C-1** STOPPED 唯一出口 | **FAIL（本体）/ PASS（PD）** | 定稿"外部终止只走 `TERMINATION_REQUESTED`"与 MKT D3、RUN 终止链一致；但 P1 §2.4 L113、P3 §2.2 L130–131 仍双出口（补丁未应用） |
| 2 | **C-2** `EXPIRED` 归 gate | **PARTIAL** | `ReviewGate.status` 已含 `EXPIRED`（P1 L91）、TaskRun 8 态无 `EXPIRED`（P3 L147）、4 PD 无 TaskRun `EXPIRED`；但 P1 §5.2 L194 / §7 L233 / §9 L403 仍写"→`EXPIRED`"未点名对象 |
| 3 | **C-3** 恢复不新增 attempt | **FAIL（P1）/ PARTIAL（P2）/ PASS（PD）** | P1 §4 L151 仍"新 attemptNo"；P2 §3.4 L187 已"同 attempt 内恢复"但 DDL 缺 `resume_count`/`RESUMING`；AUTO/RUN 与"仅 RETRY/REPLAY 递增"一致 |
| 4 | **C-4** 旧锚 ≤7d | **FAIL** | S §1.1 L27、§2.5 L204 仍 `not_after ≤ 切换时点 + 90d`；无 `rotating_ends_at`/`trust_epoch`/`verification_only`；pd-sec 无 CA source 轮换/`trustEpoch` 落点 |
| 5 | **C-5** Action 74 盘点 | **PARTIAL** | canonical **74 = 种子 36 + 新增 38** 计数自洽；但 P5 §4.2/§4.3/§4.5/§5 仍按旧"3～4 条"；4 PD 交付文件仍有 4 处（6 token）旧名 + FLT 未采用 `mkt.resource.suspend` |
| 6 | **C-6/C-7** 补丁号与矩阵行 | **FAIL** | `integration-of-f37-f38.md` L32/L33/L48/L521–522 仍错引 P-B7-01/02、P-B8-03；final-round README L81 仍"取代 P-B8-01～05"且缺 `sec-read-models.md` 行；`sec-read-models.md` L501 仍 `TERMINATED_PARTIAL` |
| 7 | **C-11** 页面 ID MKT-11→MKT-10 | **FAIL** | 核对前全库 `MKT-11` 92 处；4 PD 交付文件 67 处（MKT 11 / AUTO 48 / FLT 8 / RUN 0）；`adopted-decisions` A2 L30 仍"MKT-09/10/11" |
| 8 | **C-12/C-13** `STOPPED_UNEFFECTIVE` / P0 码 | **PASS** | 活文件 `STOPPED_UNEFFECTIVE`=0（仅二轮评审归档引用）；`P0_NOT_ALLOWED`=0（仅二轮报告）；MKT `400 SUB_PRIORITY_NOT_ALLOWED`、AUTO `SUB_PRIORITY_NOT_ALLOWED` 已统一 |
| 附 | **PD R1～R5（18 项）** | **PASS 18/18** | 逐项证据见 §8；附 4 处残留备注（非返工项本身） |
| 附 | **`TERMINATED_PARTIAL` 是否已无** | **FAIL（除归档）** | 核对前 21 文件 / 68 行；**9 个非归档文件仍把它当状态**（架构 6 + pd-sec 3），见 §9（本轮核对文档自身引用不计） |

**一句话结论**：**需返工（轻量、定点，不重开设计）——暂不"整体"进入 Human 三评审点。**
- **PD 侧**：4 包 18 项返工全部落实，**无需重做**；仅 5 项定点回写需在评审前完成（`remaining-blockers.md` §1 的 A-1～A-5：AUTO 2 / FLT 2 / MKT 1）。
- **契约侧**：C-1/C-3/C-4 的硬冲突仍在 P1/P2/P3/S 本体（补丁已定稿、未应用）；C-5 盘点成立但 P5 影响表未改；C-6/C-7/C-11 未回写。
- **Human 三评审点**：若只评审 4 个 PD 设计包，**MKT/AUTO/RUN/FLT 可分模块进入**（带 §11 条件）；若把契约 P1/P2/P3/P5/S 一并提交，**不可以**。

---

## 1. 核对范围与方法

### 1.1 范围（只核差异）

按 [c1-c5-fix.md §7](./c1-c5-fix.md) 的 8 点差异项，外加 M-11 指定的 PD R1～R5 与 `TERMINATED_PARTIAL`：

1. C-1：STOPPED 唯一出口（MKT D3 / RUN 终止链）
2. C-2：`EXPIRED` → `ReviewGate.status`，TaskRun 无 `EXPIRED`
3. C-3：恢复不新增 attempt（AUTO R1 / RUN / P2）
4. C-4：旧锚 ≤7d（FLT R2 / SEC）
5. C-5：Action 74 与 4 PD Action 集合
6. C-6/C-7：补丁号与矩阵行
7. C-11：MKT-11 → MKT-10
8. C-12/C-13：`STOPPED_UNEFFECTIVE` 与 P0 错误码
9. PD R1～R5（MKT 4 / AUTO 4 / RUN 5 / FLT 5）
10. `TERMINATED_PARTIAL` 残留（除历史评审归档）

### 1.2 不重做 / 未核

- 不重做二轮的全量 8 点校验（final-round README §4 的 8 点）；不重核 A1～G6 逐项矩阵。
- 不核 `C-8`（`execution-pool §5` 独占）/ `C-9`（P-PQ-01 位置）/ `C-10`（P6 错指）的完整语义——仅在 §7.4 顺带记录"仍 OPEN"。
- 不核 SEC-1～SEC-8、M-1～M-11 的落地（仅记录状态）。
- 不运行 E1/E2/E3、压测、安全测试；未验证 7d/10s/30s/300s 等阈值可行性。

### 1.3 证据命令（可复现）

工作目录 `.tasks/review/EAAGP-004-v2`：

```powershell
# 1) C-1 / C-2：P1/P3 终止边与 EXPIRED
Select-String -Path architect\contract-rework\final-round\p1-review-gate.md -Pattern 'AWAITING_REVIEW|EXPIRED'
Select-String -Path architect\contract-rework\final-round\p3-attestation-and-state.md -Pattern 'AWAITING_REVIEW -->|TERMINATED_PARTIAL|状态只有 8 个'

# 2) C-3：attempt / resume
Select-String -Path architect\contract-rework\final-round\p1-review-gate.md -Pattern '新 attemptNo|resumeCount'
Select-String -Path architect\contract-rework\final-round\p2-subscription-revision.md -Pattern 'resume_count|RESUMING|复核后恢复'

# 3) C-4：90d / ROTATING / trustEpoch
Select-String -Path architect\contract-rework\final-round\s-sec-decisions.md -Pattern '90d|ROTATING|trust_epoch|trustEpoch|rotating_ends_at'
Select-String -Path pd-sec -Recurse -Include *.md,*.html -Pattern 'sec\.ca\.manage|trustEpoch|ROTATING'

# 4) C-5：4 PD 的 Action token
$rx='\b(?:mkt|run|sec|dsh)\.[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*){1,3}\b'
Get-ChildItem pd-mkt,pd-auto,pd-run,pd-flt -Recurse -Include *.md,*.html -File |
  ForEach-Object { Select-String -Path $_.FullName -Pattern $rx -AllMatches } |
  ForEach-Object { $_.Matches.Value } | Group-Object | Sort-Object Name

# 5) TERMINATED_PARTIAL 残留
Get-ChildItem . -Recurse -Include *.md,*.html,*.json -File |
  Select-String -Pattern 'TERMINATED_PARTIAL' | Group-Object Path

# 6) 页面 ID / 旧码
(Get-ChildItem . -Recurse -Include *.md,*.html -File | Select-String -Pattern 'MKT-11' -AllMatches).Count
Get-ChildItem . -Recurse -Include *.md,*.html -File | Select-String -Pattern 'P0_NOT_ALLOWED|STOPPED_UNEFFECTIVE'
```

---

## 2. C-1：STOPPED 唯一出口

### 2.1 定稿语义（c1-c5-fix §1.2）

- 外部终止事件（订阅 `STOPPED`/`EXPIRED`/撤销、Grant/租户撤销、资源安全失败）→ **只走** `AWAITING_REVIEW → TERMINATION_REQUESTED → TERMINATING → TERMINATED`。
- 复核结论本身（`REVIEW_REJECTED` / `REVIEW_EXPIRED_NOT_EFFECTIVE`）→ 可走 `AWAITING_REVIEW → TERMINATED`（无外部副作用）。

### 2.2 契约本体：仍双出口（FAIL）

| 文件 | 行 | 现状 | 与定稿 |
|---|---|---|---|
| [p1-review-gate.md](../final-round/p1-review-gate.md) §2.4 | L113 | `AWAITING_REVIEW → TERMINATED`：驳回/超时未生效/**订阅停止** | ❌ 直接把订阅停止写成直达终态 |
| 同上 §7 | L230 | 订阅 `STOPPED`/`EXPIRED`/撤销 → "进入终止链"（未写明唯一出口） | ⚠️ 与 L113 冲突 |
| [p3-attestation-and-state.md](../final-round/p3-attestation-and-state.md) §2.2 | L130 | `AWAITING_REVIEW --> TERMINATED`（注释含"订阅停止"） | ❌ |
| 同上 | L131 | `AWAITING_REVIEW --> TERMINATION_REQUESTED`（注释含"撤权/停用"） | ❌ 同一事件两个出口 |

结论：**P-C1-01～09 未应用**，RUN 实现仍必须分叉；直达边会绕过 `TERMINATION_REQUESTED/TERMINATING` 的安全点与证据链。

### 2.3 PD 对齐：PASS

| PD | 证据 | 与定稿 |
|---|---|---|
| **MKT** | [10-rework-response.md](../../../pd-mkt/10-rework-response.md) §2 D3 行："AWAITING_REVIEW 进终止链、复核任务关闭"；[05-ui-state-matrix.md](../../../pd-mkt/05-ui-state-matrix.md) §5.3 L97–107（S-TERM 投影，含 REQUESTED→TERMINATING→TERMINATED/UNCERTAIN）；[04-interaction-spec.md](../../../pd-mkt/04-interaction-spec.md) L70"运行中任务进入终止链" | ✅ 与"外部事件只走终止链"一致；不新增直达边 |
| **RUN** | [information-architecture.md](../../../pd-run/information-architecture.md) §6 L207"任意运行态收到撤销/停用/到期/人工终止 → `TERMINATION_REQUESTED` → `TERMINATING` → …"；[wireframe.md](../../../pd-run/wireframe.md) L324–330 term.0012 时间线含 `TERMINATION_REQUESTED 09:01:00`；[design-handoff.md](../../../pd-run/design-handoff.md) L171 | ✅ 主路径一致 |
| **RUN（弱化处）** | [high-fidelity-ui.md](../../../pd-run/high-fidelity-ui.md) L113 / [wireframe.md](../../../pd-run/wireframe.md) L386："订阅停用 → ReviewTask `CANCELLED`；TaskRun `TERMINATED`（SUBSCRIPTION_STOPPED）"——未写"经终止链" | ⚠️ 可被读成直达；建议补"经 `TERMINATION_REQUESTED → TERMINATING`" |
| **AUTO** | [09-open-questions.md](../../../pd-auto/09-open-questions.md) L13 OQ-A03 CLOSED："STOPPED/EXPIRED 进终止链，终态'终止·未生效'" | ✅ 与 D3 一致 |

### 2.4 判定

- **定稿语义：PASS**（唯一出口规则自洽，且与 D3、M-07、AS-INV-07/09 相容）。
- **契约本体：FAIL**（补丁未应用）。
- **PD 侧：PASS**（RUN 2 处文案需补链，不影响语义）。
- **缺口**：P1 §2.4/§7、P3 §2.2 必须应用 P-C1-01～09；应用后 grep 注释不得再含"订阅停止/撤权/停用/资源安全失败"。

---

## 3. C-2：`EXPIRED` 归 `ReviewGate.status`

### 3.1 定稿语义（c1-c5-fix §2.2）

- `EXPIRED` 是 `ReviewGate.status` / `ReviewTask.status` 的值，**不是** `TaskRun.status`。
- 时效性过期时 TaskRun 保持 `AWAITING_REVIEW`；到 `reviewMaxHoldMs` 先写 gate `EXPIRED`，随后 `TERMINATED(REVIEW_EXPIRED_NOT_EFFECTIVE)`。

### 3.2 契约本体：语义已满足，文案未点明（PARTIAL）

**成立部分**：

- [p1-review-gate.md](../final-round/p1-review-gate.md) §2.3 L91：`ReviewGate.status` 枚举**已含 `EXPIRED`**。
- [p3-attestation-and-state.md](../final-round/p3-attestation-and-state.md) §2.2 L147："状态只有 8 个…**无** `TERMINATED_PARTIAL`"（8 态不含 `EXPIRED`）。
- TaskRun 8 态：`RUNNING / AWAITING_REVIEW / TERMINATION_REQUESTED / TERMINATING / TERMINATED / TERMINATED_UNCERTAIN / COMPLETED / FAILED`。

**缺口（P-C2-01～07 未应用）**：

| 文件 | 行 | 现状 | 问题 |
|---|---|---|---|
| P1 §5.2 A-3 | L194 | "到期未决 → `EXPIRED`（不生效）" | 未点名对象，易读作 TaskRun 状态 |
| P1 §7 资源时效性过期 | L233 | "保持 `AWAITING_REVIEW` 直到 `reviewMaxHold` → `EXPIRED`" | 同上 |
| P1 §9 验收 5 | L403 | "SLA/硬截止到点 → `EXPIRED`/`REVIEW_EXPIRED_NOT_EFFECTIVE`" | 同上 |
| P1 §7 复核超时 | L235 | 硬截止 → `TaskRun → TERMINATED`，未先写 gate `EXPIRED` | 缺"gate 先到期"的顺序 |

### 3.3 PD 对齐：PASS（无 TaskRun `EXPIRED`）

- **MKT**：`EXPIRED` 只用于 `effectiveState` / 审批状态 / 资源证明（[05-ui-state-matrix.md](../../../pd-mkt/05-ui-state-matrix.md) L15/L74、[06-design-handoff.md](../../../pd-mkt/06-design-handoff.md) L52/L59），未写入 TaskRun 状态。
- **RUN**：`EXPIRED` 只用于 Lease 状态（[design-handoff.md](../../../pd-run/design-handoff.md) L105）与 ReviewTask 状态（L116）；TaskRun 为 P3 8 态（[information-architecture.md](../../../pd-run/information-architecture.md) L66）。
- **AUTO/FLT**：`EXPIRED` 仅为候选/证明/挑战/审批码，无 TaskRun 状态。

### 3.4 判定

**PARTIAL**：语义要求（gate 有 `EXPIRED`、TaskRun 无 `EXPIRED`）在 P1 L91 + P3 L147 + 4 PD 中已成立；但 P1 三处文案仍是 C-2 的原始歧义，必须应用 P-C2-01～07 才可宣称"已消除"。

---

## 4. C-3：复核恢复不新增 attempt

### 4.1 定稿语义（c1-c5-fix §3.2）

- 恢复 = 同一 `attemptNo` 的 resume 段：`attemptNo`/`attemptKey`/`dispatchKey`/`lineageId` 不变，`resumeCount+1`。
- `market_dispatch_attempt` 不新增行；只有 `RETRY`/`REPLAY` 才 `attemptNo+1` 并新增 attempt 行。

### 4.2 契约本体：P1 仍冲突（FAIL），P2 部分（PARTIAL）

| 文件 | 行 | 现状 | 与定稿 |
|---|---|---|---|
| P1 §4 步骤 4 | L151 | "重新派发（**新 attemptNo**，同 dispatchKey/lineage…）" | ❌ 仍产生新 attempt |
| P2 §3.4 恢复行 | L187 | "复核后恢复｜—（不是新 attempt 语义外的独立键）｜**同 attempt 内恢复**" | ✅ 语义一致 |
| P2 §3.2 DDL | L140–152 | `market_dispatch_attempt` 无 `resume_count`；`status` 无 `RESUMING`/`TERMINATED_UNCERTAIN` | ❌ 缺 P-C3-07 字段 |
| P2 §3.1 | L121 | `attemptKey=digest(..., attemptNo, runKind)`，attempt 只含 DISPATCH/RETRY/REPLAY | ✅ 与"resume 不改 attemptKey"相容 |

结论：P2 已按"同 attempt"写，但 P1 §4 仍是"新 attemptNo"，两者**仍在同一契约包内直接冲突**；P2 缺 `resume_count`/`RESUMING`，审计无法区分"恢复"与"重试"。

### 4.3 PD 对齐：PASS

| PD | 证据 | 与定稿 |
|---|---|---|
| **AUTO-R1** | [04-ui-state-matrix.md](../../../pd-auto/04-ui-state-matrix.md) L60："尝试模型（AUTO-R1 / P2 §3.4）… `attemptKey=digest(lineageId, dispatchKey, attemptNo, runKind)`… `RETRY/REPLAY` 同 dispatchKey、`attemptNo+1`、新 `market_dispatch_attempt`"；[06-design-handoff.md](../../../pd-auto/06-design-handoff.md) L129/L167–168；[README.md](../../../pd-auto/README.md) L79 | ✅ 只有 RETRY/REPLAY 递增；恢复未出现在 AUTO 职责内 |
| **RUN** | [design-handoff.md](../../../pd-run/design-handoff.md) L148–149：终止/复核决策不改 attempt；[information-architecture.md](../../../pd-run/information-architecture.md) L44 RUN-R2；重试归 AUTO（F-B4） | ✅ RUN 不产生 attempt |
| **MKT/FLT** | 不承担 attempt 语义 | — |

> 备注：AUTO [02-wireframe.md](../../../pd-auto/02-wireframe.md) L82 在 QUEUED 行显示 `attemptNo 0`。P2 的 attempt 行从 1 开始；QUEUED 无 attempt 时可读作"尚未尝试"，但与"attemptNo=1 起"的 DDL 口径需一句说明（非硬冲突）。

### 4.4 判定

- **P1：FAIL**（必须应用 P-C3-02）。
- **P2：PARTIAL**（语义对，缺 `resume_count`/`RESUMING`/`TERMINATED_UNCERTAIN`）。
- **PD：PASS**（AUTO R1 与 RUN 均不违反）。
- **缺口**：应用 P-C3-01～10 后，验收"approve 后重复恢复 → attempt 行数不变、`attemptNo` 不变、`resumeCount+1`"才可执行。

---

## 5. C-4：旧锚 ROTATING 窗口 ≤7d

### 5.1 定稿语义（c1-c5-fix §4.2，依据 H-8①）

- 每租户任一时刻恰好一个可签发 `ENROLLMENT_CA.source`。
- 切换后旧锚 `ROTATING`、`verification_only=true`、`rotating_ends_at = min(anchor.not_after, switchedAt + 7d)`；窗口 **≤7d**。
- 两条独立失效路径：吊销 → 安全失败（M-07，`revocationEpoch+1`）；窗口结束/自然过期 → 时效性 `UNKNOWN`（不 bump epoch、不终止运行中）。
- 新增 `trust_epoch`（单调）与快照 `trustEpoch`/`revocationWatermark`。

### 5.2 契约本体：仍 90d（FAIL）

| 文件 | 行 | 现状 |
|---|---|---|
| [s-sec-decisions.md](../final-round/s-sec-decisions.md) §1.1 | L27 | 旧锚 `ROTATING` 且 `not_after ≤ 切换时点 + 90d` |
| 同上 §2.5 规则 9.b | L204 | 同上（`not_after ≤ 切换时点 + 90d`） |
| 同上 §2.4 DDL | L159–193 | `sec_trust_anchor` 无 `rotating_started_at`/`rotating_ends_at`/`verification_only`；`sec_ca_binding` 无 `trust_epoch` |
| 同上 §2.8 快照 | L254–269 | 无 `trustEpoch`/`revocationWatermark` 要求（步骤 3 仅 `issuedAt/expiresAt + PASS`） |
| 同上 §2.13 T-2 | L353 | 90d/60d/7d，未写"旧锚窗口 ≤7d" |
| [trust-root-contract.md](../b4-b7-b8/trust-root-contract.md) | L103 | `status` 含 `ROTATING`，但无 7d 窗口字段/约束 |

> 说明：90d 客户端证书有效期本身**不是缺陷**（S-F 已定）；缺陷是"旧锚验签窗口 = 90d"与"单 source/攻击面翻倍"及 S-F overlap 7d 冲突。补丁后 S 中不得再出现 `not_after ≤ 切换时点 + 90d`。

### 5.3 PD 对齐：FLT 部分 / SEC 缺失

- **FLT R2**：[design-handoff.md](../../../pd-flt/design-handoff.md) L133 已把吊销改为 **202 REQUESTED**（`securityIncidentId`/SoD/break-glass/`mkt.resource.revoke.request`）；L132 suspend 仍 200。**FLT 不负责 CA 轮换窗口**（P06/P07 只消费指纹/验签结果），与 N4 一致。
- **SEC**：`pd-sec` 全包 grep `sec.ca.manage`、`trustEpoch`、CA source `ROTATING` 均为 0；`ROTATING` 仅用于**节点密钥**轮换（[06-design-handoff.md](../../../pd-sec/06-design-handoff.md) L96/L118），没有 S-A/S-C 的 CA source 切换/7d 窗口/快照水位页面或字段。
- **结论**：C-4 的 PD 落点（SEC）**不存在**；FLT 侧只承担"消费验签结果"，不承担 CA 窗口。

### 5.4 判定

**FAIL**：定稿语义（≤7d + `trustEpoch` + 两条失效路径）已写清，但 S 本体仍 90d，SEC PD 无落点。C-4 是**冻结前必须**项，必须先应用 P-C4-01～13 并由 SEC 会签。

---

## 6. C-5：Action 74 盘点与 4 PD 集合

### 6.1 盘点计数：自洽（PASS）

c1-c5-fix §5.3 的 canonical 计数：

| 组 | 种子 S | 新增 N | 小计 |
|---|---:|---:|---:|
| SEC | 15 | 4 | 19 |
| MKT 核心 | 18 | 8 | 26 |
| Session | 0 | 5 | 5 |
| AUTO 调度 | 0 | 4 | 4 |
| GW 工具 | 0 | 13 | 13（含条件 `mkt.tool.review`） |
| FLT/DSH 资源 | 3 | 0 | 3 |
| RUN | 0 | 4 | 4 |
| **合计** | **36** | **38** | **74** |

- 独立条件项另 1：`run.lease.read`（保留 RUN-07/08 只读页则登记，撤销则不登记）。
- `mkt.task.start` 不在 74（P8 已定 E-01 = `mkt.session.create`）。
- §5.4 共 16 行 = 13 组改名/收敛 + 3 组废弃/并存/不登记（与 README 一致）。
- 补丁号 `P-C5-01/02/02b/02c/03…11` 均存在，应用顺序无悬空引用。

### 6.2 4 PD 实际 Action 集合：34 条命中，5 处旧名（PARTIAL）

对 `pd-mkt` + `pd-auto` + `pd-run` + `pd-flt` 的 `.md/.html` 提取 `mkt|run|sec|dsh` token，排除字段路径（`run.partial.*`、`run.trace.slice`）后：

- **命中 canonical 74 的 34 条**：`dsh.resource.attest/register`；`mkt.automation.approve/manage/read/review/subscribe/terminate`；`mkt.automation.dispatch.read/cancel/retry/replay`；`mkt.catalog.read`；`mkt.grant.read/request/manage`；`mkt.listing.read/create/submit/unlist`；`mkt.pool.read/manage`；`mkt.resource.read/manage/revoke.request`；`mkt.session.create/terminate`；`run.run.read`/`run.evidence.read`/`run.termination.read`/`run.compensation.read`；`sec.compensation.approve`；`sec.resource.revoke.approve/breakglass`。
- **旧名/未收敛（活交付文件 4 处）**：
  | 文件 | 行 | 现用 | 应为 |
  |---|---|---|---|
  | [pd-auto/01-page-inventory-and-ia.md](../../../pd-auto/01-page-inventory-and-ia.md) | L103 | `run.review.decide` | `mkt.automation.review` |
  | 同上 | L104 | `mkt.audit.read` | `sec.audit.read` |
  | [pd-auto/06-design-handoff.md](../../../pd-auto/06-design-handoff.md) | L120 | `mkt.audit.read` | `sec.audit.read` |
  | [pd-flt/prototype/flt-prototype.html](../../../pd-flt/prototype/flt-prototype.html) | L494–496 | `mkt.audit.read`（3 个角色 caps） | `sec.audit.read` |
- **条件项**：`run.lease.read` 仅出现在 RUN 原型 deny 文案（[prototype/index.html](../../../pd-run/prototype/index.html) L1459/L1507），属 §5.3 独立条件项，不算冲突。
- **owner 未采用**：`mkt.resource.suspend`（canonical #44，S-E 拆分）在 4 PD 中**0 使用**；FLT 仍以 `mkt.resource.manage` 执行暂停/吊销（[functional-points.md](../../../pd-flt/functional-points.md) L72/L77），仅 [design-handoff.md](../../../pd-flt/design-handoff.md) L133 用了 `mkt.resource.revoke.request`。同一 FLT 包内 suspend/revoke 的 Action 口径不一致。
- **其他包（证据）**：`pd-sec` 仍用 `mkt.revocation.read/manage`、`mkt.automation.subscribe.approve`；`pd-deliv` 仍用 `mkt.audit.read`；`pd-gw` 未用 `mkt.tool.grant.create`。说明 13 组改名**未按 C-5 §5.4 落到消费方**。

### 6.3 P5 本体：仍按旧影响判断（FAIL）

- [p5-object-authority.md](../final-round/p5-object-authority.md) §4.2 L100–101：仍写"若 SEC 要求读写分离，拆 `run.review.read`"。
- 同上 §4.3 L109–110：C-2 `run.compensation.manage` 仍作可选子方案。
- 同上 §4.5 L119–137：仍是"逐条增量"而非 74 条 canonical 指向。
- [final-round/README.md](../final-round/README.md) §3.1 L99：H-3 仍写"方案 A + 新增 3 条 Action"。
- P5 §5 影响表未改为"36 补 owner + 38 新增 + 13 组收敛"。

### 6.4 判定

**PARTIAL**：
- **计数 PASS**：74=36+38、+1 条件，与 P5 自身/README/SEC 清单无算术冲突。
- **本体 FAIL**：P5 §4.2/§4.3/§4.5/§5 未按 H-3 更新（P-C5-* 未应用）。
- **PD 传播 FAIL**：AUTO/FLT 仍有 4 处旧名；FLT 未采用 `mkt.resource.suspend`；SEC/DELIV/GW 的 13 组改名未落。
- 注意：`mkt.session.read/ready/heartbeat`、`mkt.tool.*` 在 4 PD 中 0 使用是**正常**（owner = DELIV/GW），不构成缺口。

---

## 7. 8 点差异项（C-6/C-7、C-11、C-12/C-13）

### 7.1 C-6：`integration-of-f37-f38.md` 补丁号错引 —— FAIL

| 位置 | 现状 | 应为 |
|---|---|---|
| [integration-of-f37-f38.md](../b4-b7-b8/integration-of-f37-f38.md) §1 L32 | `execution-pool §8 表 = P-B7-01/02` | `P-B7-04`（B7 自身定义） |
| 同上 L33 | `execution-pool §4.4 = P-B8-03` | `P-B8-07` |
| 同上 L48 | 同上错引 | 同上 |
| 同上 L521–522 | 同上错引 | 同上 |

### 7.2 C-7：final-round 矩阵 + `sec-read-models` L501 —— FAIL

| 位置 | 现状 | 问题 |
|---|---|---|
| [final-round/README.md](../final-round/README.md) L81 | `trust-root-contract.md` 行："S 文件 §2 全量替换文本｜取代 B8 的 P-B8-01～05" | P-B8-01～05 的目标是 `sec-read-models.md §8`，不是 trust-root-contract.md；矩阵**漏 `sec-read-models.md` 行** |
| [sec-read-models.md](../sec-read-models.md) L501 | `"state": "TERMINATED_PARTIAL"` | 已删除的 TaskRun 状态仍在读模型样例中 |
| final-round README §2 | 无 `sec-read-models.md §8` 条目 | 漏补丁（B8 P-B8-01～05 + S 版重出） |

### 7.3 C-11：页面 ID 漂移 —— FAIL

- 新 MKT 编号（[pd-mkt/10-rework-response.md](../../../pd-mkt/10-rework-response.md) §1.1）：**MKT-08 我的订阅 / MKT-09 订阅申请向导 / MKT-10 订阅详情**（18 页）。
- 核对前全库 `MKT-11`：**92 处**（含二轮报告/评审归档；本次核对文档的引用不计）；4 PD 交付文件 **67 处**：
  | 包 | MKT-11 次数 | 说明 |
  |---|---:|---|
  | pd-mkt | 11 | 决策引用 + 原型 L595/L1309（"MKT-11 只读嵌入"） |
  | pd-auto | 48 | 01/02/03/04/05/06/07/08/README/原型；嵌入槽位仍写 MKT-11 |
  | pd-flt | 8 | integration §11 A1/A2、functional-points、design-handoff、prototype |
  | pd-run | 0 | — |
- [adopted-decisions.md](../../../decisions/adopted-decisions.md) A2 L30 仍写"MKT-09/10/11"（新编号应为 08/09/10），A4 已改 MKT-10；同一决策记录自相矛盾。
- 影响：AUTO-C02 的宿主槽位、FLT 池深链、MKT 原型文案无法确定性验收；这是 H-9/M-9 的映射表前置项。

### 7.4 C-12 / C-13：PD 错误码 —— PASS

| 项 | 结果 | 证据 |
|---|---|---|
| C-12 `STOPPED_UNEFFECTIVE` | **PASS** | 活 PD 文件 0 命中；MKT 改为派生标签：`effectiveState=STOPPED` + 「终止 · 未生效」（[05-ui-state-matrix.md](../../../pd-mkt/05-ui-state-matrix.md) L107、[06-design-handoff.md](../../../pd-mkt/06-design-handoff.md) L61、[10-rework-response.md](../../../pd-mkt/10-rework-response.md) §8）。仅二轮报告/评审归档有旧 token。 |
| C-13 P0 错误码 | **PASS** | `P0_NOT_ALLOWED` 0 命中（除二轮报告）；MKT `400 SUB_PRIORITY_NOT_ALLOWED`（[04 L62](../../../pd-mkt/04-interaction-spec.md)、[06 L159](../../../pd-mkt/06-design-handoff.md)）；AUTO 统一 `SUB_PRIORITY_NOT_ALLOWED`（[04 L91](../../../pd-auto/04-ui-state-matrix.md)、[06 L136](../../../pd-auto/06-design-handoff.md)）。 |

### 7.5 顺带记录（超出 8 点，仍 OPEN）

- **C-8**：final-round README L70 仍"`execution-pool §5 心跳（lease 校验）｜P-LS-02｜独占`"；B7 `P-B7-03` 也改 §5 表 → "独占"不成立。
- **C-9**：[p11-pool-queue-semantics.md](../final-round/p11-pool-queue-semantics.md) L121 仍写"第 7 条之后"，而其锚点/替换是"替换第 7 条"；README L57 写"替换前者新增的第 7 条" → 位置描述互相矛盾。
- **C-10**：[p6-new-oq-and-renumber.md](../final-round/p6-new-oq-and-renumber.md) §6 L293 仍指向 `b4-b7-b8/README.md §4.1 H-D`（该文件 0 处 OQ-43），未改为 `docs/adr/0012 L27` + `adr-drafts.md` + `decision-log.md`。

---

## 8. PD R1～R5 逐项（18 项）

### 8.1 MKT（4/4 PASS）

| # | 要求 | 结果 | 证据 |
|---|---|---|---|
| MKT-R1 | 删除 `TERMINATED_PARTIAL`；`TERMINATED` 可带 `isPartial`；grace→`TERMINATED_UNCERTAIN` | **PASS** | [05-ui-state-matrix.md](../../../pd-mkt/05-ui-state-matrix.md) L16/L103–107；`pd-mkt` 活文件 grep=0（仅 [09 评审归档](../../../pd-mkt/09-mkt-design-review.md) 1 处） |
| MKT-R2 | `STOPPED_UNEFFECTIVE` 改派生标签 | **PASS** | 05 L107；06 L61"不是枚举值，是派生展示标签"；10 §8 |
| MKT-R3 | P0 → `400 SUB_PRIORITY_NOT_ALLOWED`，删变体 | **PASS** | 04 L62；05 L141；06 L159；08 L25/L35；原型 L1217/L1242 |
| MKT-R4 | E-01 202 / `mkt.session.create` / Task 由 RUN 绑定 | **PASS** | 01 DSH-07 L56；06 L43/L138；04 L106；原型 L1627–1628；无 `mkt.task.start` |

### 8.2 AUTO（4/4 PASS）

| # | 要求 | 结果 | 证据 |
|---|---|---|---|
| AUTO-R1 | 重试/重放同 `dispatchKey`、`attemptNo+1`、新 attempt、`lineageId=subscriptionId`；删"新 dispatchKey" | **PASS** | 04 L60/L81–82；06 L129/L167–168；01 L222–223/L231；README L79；原型自检 |
| AUTO-R2 | 池状态对排队项：PAUSED 冻结 TTL / DRAINING·CLOSED REJECTED / 超 `maxPauseHoldMs` 拒绝；补 `EVT_POOL_*` | **PASS** | 01 L236；04 L56–58/L97–99/L111；06 L142–151；原型 L576–591 |
| AUTO-R3 | P0 统一 `SUB_PRIORITY_NOT_ALLOWED`，删旧变体 | **PASS** | 04 L84/L91；06 L136/L170；原型自检 L1349–1351 |
| AUTO-R4 | 死信不可关闭，仅重放 | **PASS** | 01 L235；04 L49/L62；06 L175；03 L73；原型 L951/L1257 |

### 8.3 RUN（5/5 PASS）

| # | 要求 | 结果 | 证据 |
|---|---|---|---|
| RUN-R1 | 删 `TERMINATED_PARTIAL`；grace→自动 SP3→`TERMINATED_UNCERTAIN`；`TERMINATED`+`isPartial`；term.0008 改 | **PASS** | [design-handoff.md](../../../pd-run/design-handoff.md) L69/L172/L186；[information-architecture.md](../../../pd-run/information-architecture.md) L40/L175；`pd-run` 活文件 grep=0（仅 [pd-run-design-review.md](../../../pd-run/pd-run-design-review.md) 历史归档） |
| RUN-R2 | TaskRun 收敛 P3 8 态；`REJECTED`→`TERMINATED(REVIEW_REJECTED)`；`DISPATCHING/ARCHIVED` 标投影 | **PASS** | IA L66；wireframe L163；ui-state-matrix L114；README §0.1 |
| RUN-R3 | 接受 Event 无 Lease；删 N7；RUN-07/08 `SUPERSEDED` | **PASS**（RUN 包） | IA §1/§5；README L33/L65；`pd-run` grep `N7`=0；示例"Event 无 SessionLease" |
| RUN-R4 | ReviewTask 补 `CANCELLED`；`TO_SESSION` 标决策结果 | **PASS** | design-handoff L116/L189；IA L45；截图 21/24 |
| RUN-R5 | Action 收敛（`mkt.automation.review` / `mkt.session.terminate` / `mkt.automation.terminate` / `run.compensation.read` + `sec.compensation.approve`）+ `tasks:bind` | **PASS** | IA §4；design-handoff L148–149；README L35；无旧 `run.review.decide/run.run.control/run.compensation.manage`（仅历史评审文档） |

### 8.4 FLT（5/5 PASS，PD 侧）

| # | 要求 | 结果 | 证据 |
|---|---|---|---|
| FLT-R1 | B7 三分法：安全失败立即终止 / 时效过期只阻断新任务；S-ATT 拆两类 | **PASS** | [ui-state-matrix.md](../../../pd-flt/ui-state-matrix.md) L21–22/L53–54；[integration-context.md](../../../pd-flt/integration-context.md) L381；functional-points L177–178 |
| FLT-R2 | B8 吊销 202 REQUESTED + 双人复核/审批状态 + `securityIncidentId` + break-glass 24h；L133 改 202 | **PASS** | design-handoff L133–134；functional-points L89/L199；ui-state-matrix L23/L61；wireframe L225–238 |
| FLT-R3 | P11/N9 池排队语义；S-DRAIN/S-PAUSED 补排队项 | **PASS** | ui-state-matrix L59–60；functional-points L22/L117/L125；integration §11 P11 |
| FLT-R4 | 心跳 `sessionLeases[]` 只读交叉校验（`LEASE_SEQUENCE_MISMATCH`），不建 Lease 页 | **PASS** | design-handoff L131/L179；ui-state-matrix L24/L63；functional-points L23/L52 |
| FLT-R5 | 信任根/CA 归 SEC，FLT 只消费指纹/验签结果，关闭 H-FLT-17 "待契约" | **PASS**（PD 侧） | design-handoff L176；integration §11 N4；open-questions 顶部说明；H-FLT-17"已落地（N4/P7）；SEC 实现侧 OPEN" |

### 8.5 PD 侧残留（非返工项本身，但影响一致性）

| # | 位置 | 现状 | 建议 |
|---|---|---|---|
| P-1 | [pd-mkt/08-open-questions-and-not-run.md](../../../pd-mkt/08-open-questions-and-not-run.md) L43–44 | N6（H-1=A）/ N7（P4：Event 无 Lease）仍列"Architect 待决" | 改为 CLOSED + 引用 H-1/P4 |
| P-2 | [pd-mkt/README.md](../../../pd-mkt/README.md) L93 | "仍待 … N6/N7 …" | 同上 |
| P-3 | [pd-run/high-fidelity-ui.md](../../../pd-run/high-fidelity-ui.md) L113、[wireframe.md](../../../pd-run/wireframe.md) L386 | 订阅停用只写 `TERMINATED(SUBSCRIPTION_STOPPED)`，未写经 `TERMINATION_REQUESTED` | 补"经终止链" |
| P-4 | [pd-flt/open-questions.md](../../../pd-flt/open-questions.md) | 出现两个 `## 4` 标题（L86、L92），第二节重复 | 合并/编号 |

---

## 9. `TERMINATED_PARTIAL` 残留盘点

全库检索（**核对前**，不含本轮核对文档自身引用）：**21 文件 / 68 行**（二轮为 24 文件 / 92 行，净减 3 文件 / 24 行）。本轮核对文档（third-round/ 4 文件）对它的引用属核对材料，不计入残留。

### 9.1 可接受（历史评审归档 / 二轮报告 / "删除说明"）

| 文件 | 行数 | 性质 |
|---|---:|---|
| [pd-mkt/09-mkt-design-review.md](../../../pd-mkt/09-mkt-design-review.md) | 1 | 二轮前评审归档（已声明不改） |
| [pd-run/pd-run-design-review.md](../../../pd-run/pd-run-design-review.md) | 6 | 历史评审记录（已声明不改） |
| [pd-auto/pd-auto-design-review-v2.md](../../../pd-auto/pd-auto-design-review-v2.md) | 1 | 评审归档 |
| `decisions/*-response.md` | 4 | 四方历史响应 |
| [second-round/README.md](../second-round/README.md) / [remaining-blockers.md](../second-round/remaining-blockers.md) / [second-round-check.md](../second-round/second-round-check.md) | 1+4+13 | 二轮报告 |
| [p3-attestation-and-state.md](../final-round/p3-attestation-and-state.md) | 13 | 补丁文档的"原文/删除说明"（最终文本已无该状态） |
| [final-round/README.md](../final-round/README.md) / [c1-c5-fix.md](./c1-c5-fix.md) | 2+2 | 删除说明/核对引用 |

### 9.2 不可接受（仍作为状态使用）—— FAIL

| 文件 | 行数 | 用途 |
|---|---:|---|
| [architect/immediate-termination.md](../../immediate-termination.md) | 6 | §3.2 状态图 / §3 JSON / §9 事件（待 P-AX-03/04/06 应用） |
| [architect/contract-rework/sec-read-models.md](../sec-read-models.md) | 1 | L501 读模型样例（C-7） |
| [architect/contract-rework/b4-b7-b8/attestation-expiry-semantics.md](../b4-b7-b8/attestation-expiry-semantics.md) | 2 | L112/L184 终止链/安全失败路径 |
| [architect/adr-drafts.md](../../adr-drafts.md) | 3 | L63/L201/L203（ADR-14 草案） |
| [architect/module-impact-plans/run.md](../../module-impact-plans/run.md) | 1 | L14 `task_run` 状态机扩展 |
| [architect/tech-solution-v1.2-changes.md](../../tech-solution-v1.2-changes.md) | 1 | L171 终止链 |
| [pd-sec/05-ui-state-matrix.md](../../../pd-sec/05-ui-state-matrix.md) | 1 | L48 会话 `TERMINATED_PARTIAL` 行 |
| [pd-sec/11-business-flows.md](../../../pd-sec/11-business-flows.md) | 1 | L135 同 |
| [pd-sec/prototype/sec-console.html](../../../pd-sec/prototype/sec-console.html) | 5 | 状态映射/样例/自检 |

**结论**：4 个被核 PD 包（MKT/AUTO/RUN/FLT）的**活交付文件已 0 残留**；残留集中在**架构契约/ADR 草案/影响计划 + pd-sec**。因此"已无 `TERMINATED_PARTIAL`"**不可宣称**。

---

## 10. 矩阵 / 补丁号 / 状态文案一致性（汇总）

| 项 | 状态 | 说明 |
|---|---|---|
| `P-C1-*`～`P-C5-*` 编号完整性 | **PASS** | 9+7+10+13+13（C-5 含 02b/02c），共 52 个编号均存在，应用顺序无悬空 |
| C-6 补丁号（integration） | **FAIL** | P-B7-01/02、P-B8-03 仍错 |
| C-7 矩阵（trust-root/sec-read-models） | **FAIL** | 缺 `sec-read-models.md` 行；L501 残留 |
| C-8 §5 独占 | **FAIL（顺带）** | P-LS-02 "独占"不成立 |
| C-9 P-PQ-01 位置 | **FAIL（顺带）** | "第 7 条之后" vs "替换第 7 条" |
| C-10 P6 错指 | **FAIL（顺带）** | 仍指 `b4-b7-b8/README §4.1 H-D` |
| H-1/H-2 状态文案 | **FAIL（顺带）** | P1 §5.3 L200 仍"待 Human 拍板（N6）"；P3 L40/L344 仍"待 Human 签批"（H-1=A/H-2=B 已记录） |
| 页面 ID | **FAIL** | C-11，见 §7.3 |

---

## 11. 结论与进入条件

### 11.1 是否可进入 Human 三评审点

**总判定：需返工（轻量、定点，不重开设计）。暂不"整体"进入 Human 三评审点；4 个 PD 设计包可分模块进入。**

| 范围 | 判定 | 条件 |
|---|---|---|
| **PD·MKT** | ✅ 可进 | P-1/P-2（N6/N7 状态）评审前改；其余无阻塞 |
| **PD·AUTO** | ✅ 可进 | 3 处旧 Action（`run.review.decide`/`mkt.audit.read`）+ MKT-11→MKT-10 评审前改 |
| **PD·RUN** | ✅ 可进 | P-3（2 处终止链文案）评审前改 |
| **PD·FLT** | ⚠️ 可进（带条件） | `mkt.resource.suspend/revoke.request` 口径统一 + `mkt.audit.read`→`sec.audit.read` + MKT-11→MKT-10；B5/B8 的 SEC 侧仍 OPEN（冻结前） |
| **契约评审（P1/P2/P3/P5/S）** | ❌ 不可进 | C-1/C-3/C-4 本体未应用；C-5 P5 未改；C-6/C-7 未回写 |
| **设计基线冻结** | ❌ 不可 | SEC-1～SEC-8 未落、M-1～M-11 未回写、H-1～H-11 签批栏为空、补丁未应用 |

### 11.2 进入 Human 三评审点的最小条件（建议）

1. **PD 侧 A-1～A-5 回写**（AUTO 2 项 / FLT 2 项 / MKT 1 项）——不改设计，只改 Action/页 ID/口径。
2. **页面 ID 映射表**（H-9/M-9）：冻结"MKT-11→MKT-10、MKT-09/10/11→MKT-08/09/10、P18/P19→RUN-01/03、P01/P02→SEC"并批量回写 AUTO/FLT/MKT 原型。
3. **契约侧应用 P-C1/C2/C3/C4/C5**（或至少在评审材料中附"定稿语义 + 补丁未应用"声明，且**不把 P1/P2/P3/P5/S 作为评审基线**）。另：P-1～P-4（N6/N7/RUN 文案/FLT 重复标题）作为评审期备注。
4. **`TERMINATED_PARTIAL` 非归档清理**（架构 6 文件 + pd-sec 3 文件）。
5. **SEC 会签 C-4**（否则 C-4 只能停在"Architect 定稿"，不能作为冻结依据）。

### 11.3 不可宣称（诚实边界）

- 不可宣称"C-1～C-5 已修复"：所有 `P-C*-*` **未应用**；C-1/C-3/C-4 本体仍冲突。
- 不可宣称"`TERMINATED_PARTIAL` 已无引用"：9 个非归档文件仍按状态使用。
- 不可宣称"页面 ID 已统一"：4 PD 交付文件仍有 `MKT-11` 67 处（核对前全库 92 处）。
- 不可宣称"SEC 已接受 C-4/C-5"：SEC 无会签产物，pd-sec 无 CA 轮换/`trustEpoch` 落点。
- 不可宣称"Human 已签批/可冻结"：`design-review-decision-table.md` 签批栏仍为空；H-1～H-11 仅按 `adopted-decisions.md §7` 记录使用。

---

## 12. NOT RUN（本文件）

- 未应用任何 `P-C*-*` 补丁；未改 P1/P2/P3/P5/S/P8/P9/PD/ADR/注册表。
- 未改生产代码/Migration/SEC 注册表/架构基线；未 commit/push。
- 未实现 ReviewGate/终止链/修订/CA/信任锚/双人复核。
- 未跑 E1/E2/E3、压测、安全测试；未验证 7d/10s/30s/24h/300s 等阈值。
- 未伪造 Human/SEC/Manager 确认。
