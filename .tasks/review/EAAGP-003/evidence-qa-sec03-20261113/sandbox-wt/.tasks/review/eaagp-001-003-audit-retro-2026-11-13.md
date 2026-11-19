# EAAGP-001～003 审核、复盘与分工（2026-11-13）

- 编写：Manager（Grok Bot），2026-11-13 14:30～15:30（UTC+8）。依据：Human 2026-11-13「EAAGP-001、002、003 也帮我做审核和复盘并分工」。
- 方式：**只读**。未修改、暂存或提交任何已有文件；本文件为新文件，未提交（按 D-16 随下一批文档提交入账）。
- 依据文件：`.tasks/README.md`；三份 `task-order.md` 与目录内交付物；`.tasks/approved/T4-CGATE/task-order.md`；`EAAGP-003/t4-cgate-delivery-report.md`；`EAAGP-004-v2/decisions/{decision-log-2026-11-13,manager-handover-2026-11-13,task-cards-2026-11-13}.md`；`EAAGP-004-v2/open-questions.md`；`docs/adr/README.md`、`0012`；`project-plan-2026-11-13.md`；`git status`、`git diff --stat`、`git log`。
- 复跑（在只读副本上执行，未写回仓库）：`run_validation.py --domain all` → 001 `4/4·14/14`、002 `4/4·13/13`、003 `4/4·22/22` 全 PASS；`manager-design-acceptance-check.py` → P1=0、P2=0。证据级别均为 **DESIGN-E0**，不代表实现或生产验收。
- 下文路径省略前缀 `.tasks/review/`；`R` = `EAAGP-004-v2`。

## 0. 结论速览

| 包 | 结论 | 主要缺口 |
|---|---|---|
| EAAGP-001 数字资产中心 | **NOT READY** | 无独立 QA 报告；未吸收平台 v2.1（ADR-0006～0012、ReleaseManifest）；8 项 Human 政策仅部分签批；任务单状态与计数过期；EAAGP-101 Demo 有阻塞缺陷 |
| EAAGP-002 岗位与发布中心 | **NOT READY** | 无独立 QA 报告；7 项 Human 决策 `PENDING_HUMAN_DECISION`、无签批卡；文内 C-03/05/06 仍写 OPEN/BLOCKED；未吸收 v2.1；`dsh` 域缺失 |
| EAAGP-003 权限与审计 | **NOT READY**（最接近） | T4-CGATE 改动未经 QA、未提交；与 H-12／TC-RUN-04／SP3 口径冲突（暂停、SP 分级、终止状态）；D-14 角色未入矩阵；任务单头仍写 CHANGES_REQUIRED |

三包共同前提：跨域门禁 C-01～C-07 = `DESIGN_ALIGNED open=0`（`cross-domain-joint-review-results.json`，`closedForImplementation=false`），这只是设计对齐，**不是** QA 或 Human 验收。

## 1. 审核

### 1.1 EAAGP-001 数字资产中心详细设计差分

- **范围与目标**：REQ-AST-001～009 的「现状证据—差距—目标设计—实施切片—验收证据」差分包（`EAAGP-001/task-order.md:7-9`），差分项 D-AST-01～09（`:29-39`）。只做设计，禁止改生产代码（`:62-66`）。
- **交付物对照**（`task-order.md:83-88`）：
  - 有：`current-state-matrix.md`、`gap-analysis.md`、`architecture-design-package.md`、`implementation-slices.md`、`acceptance-plan.md`、`adr-contract-drafts.md`、`task-completion-report.md`、`role-closure-contract.json`、6 份 Studio 原子设计、`scenario-validation-report.md`（14/14）。
  - **缺**：独立 `qa-review-report.md`（`:87` 必需项）。
  - 任务单 checklist 未闭环：`:58-60` 三项仍为 `[ ]`，但切片和验收计划文件已存在，需由 Architect A 核对 AC-6/AC-7 后勾选或列缺口。
- **与已定决策的一致性**：
  - C-01/02/05/06 返工（R1～R5，`manager-rework-package.md:13-40`）已落地；AST-12～14 场景 PASS（`scenario-validation-report.md:35-37`）。
  - H-SEC-02 跨租户共享已按 Human 批准写入（`adr-contract-drafts.md:466`）。
  - **未吸收平台 v2.1**：ADR-0006～0012 于 11-11 accepted（`docs/adr/README.md:35-41`），但 001 全部文档 `ReleaseManifest／SessionManifest／DSHResource／UsageGrant／market-install` 命中 0 次。T4-ASSET/skill-manifest 已实现 ReleaseManifest（`project-plan-2026-11-13.md:34`），资产中心设计与它没有对齐。
  - 与 H-12/H-13/D-1～D-4/D-13～D-16：无直接冲突（001 不涉执行与复核）。
- **OQ 与冲突**：`gap-analysis.md:216-224` 8 项 Human／Manager 待决；其中共享、敏感原文已由 H-SEC-02 签批，其余 6 项（deprecated 对已部署实例、秘密入 frozen、保留期、高风险 Tool、Candidate、URI／Variant）仍只有推荐默认（`adr-contract-drafts.md:462-475`），签核位全部「待评审」（`:477-482`）。
- **未提交改动**：仅 `scenario-validation-report.md` 的 `executedAt` 时间戳（1+/1−，T4-CGATE 复跑所致）；新文件 `demo-script-test-report.md`（未跟踪，归属 EAAGP-101，结论 43/44 PASS，阻塞 E1 seed 脚本缺失 `:24`、F1 Connector/Schema Studio 不可达 `:56`、B1 Knowledge 文档列表路由缺失 `:72`）。
- **台账漂移**：头部状态仍为「待 Full-stack 可实施性评审」（`task-order.md:5`），DESIGN-E0 写 8/8（`:18`），实际 14/14。
- **验收就绪**：**NOT READY**。缺口：① 独立 QA 报告；② v2.1 增补（ADR-0008/0009/0010 对资产中心的影响）；③ 6 项 Human 政策签批卡；④ 任务单状态与 checklist 对账；⑤ EAAGP-101 阻塞缺陷有结论（Human 演示依赖它）。

### 1.2 EAAGP-002 岗位与发布中心详细设计差分

- **范围与目标**：REQ-RBR-001～008，确保后续开发不绕过 digest、评估、审批与 Assignment（`EAAGP-002/task-order.md:7-9`）；差分项 D-RBR-01～09（`:29-39`）。
- **交付物对照**（`:81-84`）：设计文件齐全（含 `release-state-machine.md`、`data-contracts.schema.json`、UI 预览）；**缺**独立 QA 报告和「QA 和跨域评审记录」中的 QA 部分。checklist 只剩 `:56` 分层评审未完成。
- **与已定决策的一致性**：
  - Release 级 PAUSED（`release-state-machine.md:78,211-237`）是发布控制面的暂停，**不是 TaskRun 暂停**，与 H-12／TC-RUN-04 不冲突；INV-11「暂停不终止 RUNNING」（`architecture-design-package.md:81`）与 D-3 一致。
  - **未吸收 v2.1**：PackageRelease 与 ADR-0009 的 ReleaseManifest／SessionManifest／Lease、ADR-0008 DSHResource、H-12 每任务一进程下 Assignment 的关系均未写（v2.1 术语命中 0 次）。
  - `data-contracts.schema.json:1831` 的 action 模式缺 `dsh` 域（T4-CGATE 报告 `:93` 已上报），引用 `dsh.*` 时会被拒。
- **OQ 与冲突**：`gap-analysis.md:133-141` 7 项 Human 待决（紧急回滚简化审批、职责分离、灰度阈值、旧 PENDING、证据保留、Migration 弃用窗口、密钥轮换），`adr-contract-drafts.md:16` 标 `PENDING_HUMAN_DECISION`，**没有**像 003 那样的签批卡。
- **文内过期**：`adr-contract-drafts.md:9-11` 仍写 C-03/C-05/C-06「OPEN/BLOCKED」，`design-optimization-report.md:191` 同；11-10 已全部 PASS（`task-order.md:108`）。
- **未提交改动**：仅 `scenario-validation-report.md` 时间戳。
- **台账漂移**：`task-order.md:5` 状态过期；`:18` 写 9/9，实际 13/13。
- **验收就绪**：**NOT READY**。缺口：① 独立 QA；② 7 项 Human 决策签批卡；③ v2.1 增补；④ 文内 OPEN/BLOCKED 勘误注；⑤ `dsh` 域同步。

### 1.3 EAAGP-003 权限与审计详细设计差分

- **范围与目标**：REQ-SEC-001～009，统一权限矩阵、实际 PEP、审批／租约、审计与外部身份（`EAAGP-003/task-order.md:7-9`）；向其他三域提供安全契约。
- **交付物对照**（`:81-85`）：矩阵、差距、架构包、切片、验收计划、时序、ADR 草案、Human 签批清单（H-SEC-01～08 全部 APPROVED，`human-decision-checklist.md:244`）、Manager 验收（P1=0/P2=0）齐全；**缺**独立 QA 报告与 Security Specialist 评审（`:57`）。
- **T4-CGATE 增量（未提交改动的主体）**：
  - 内容：注册表 132→171 Action（+36 `mkt.*`、+3 `dsh.*`），`market-install` 退役（ADR-0011）；Principal/Decision/Approval schema v2（只放宽、无新增必填）；三类市场审批 kind；C-04 撤权参数表；9 条 MKT 幂等向量草案；7 个 Migration wave 提案（`t4-cgate-delivery-report.md:11-72`）。
  - 范围：11 个已跟踪文件 + 3 个新文件（`:118`），与 `git status` 一致；001/002 仅时间戳（`:120`）。机读检查本轮复跑仍 PASS。
  - **不完整**：① 未经独立 QA（`:103`）；② Manager 侧两件未做——冻结 MKT 向量、把 C-07 提案并入共享顺序 JSON（`:91-92`）；③ `dsh` 域残留两处（`:93`）；④ `.tasks/approved/T4-CGATE/` 本身未跟踪，任务单 `:7` 仍 READY、checklist `:27-34` 全未勾，状态记录无交付行；⑤ 三个新审批 kind 的反例未写成可执行场景（`:102`）。
- **与已定决策的冲突（须修）**：
  - **TaskRun 暂停**：`human-decision-checklist.md:173`「可暂停运行发送 pause／cancel」、`permission-matrix.md:238`、`sequence-diagrams.md:166-167`（实际 PAUSED 事件）、`architecture-design-package.md:116`，与 H-12/C3 及已入库 TC-RUN-04（`/pause` 返回 409）冲突。
  - **SP 分级**：`human-decision-checklist.md:82` 定义 `SP0≤1s／SP1≤30s／SP2≤5s＋executor／SP3`，与 H-12 的 DSH 映射（SP1 停止标志 → SP2 `shutdown`＋10 s 宽限 → SP3 `taskkill /T /F`，`manager-handover:50`）语义不一致；实测 SP1 为 5.4～7.6 s、SP2 为 100～233 ms（`R/decisions/four-experiments-2026-11-13.md`）。
  - **终止状态**：`:80-83` 使用 `OFFLINE_HALTED→TERMINATED`、`TERMINATED_UNCERTAIN`、`TERMINATED_PARTIAL`；一期口径是 SP3 后沿用 `CANCELLED`（decision-log-2026-11-13 §6，`manager-handover:57`）。
  - 说明：该清单是 Human 已签批文件，按协作规则不改原结论，应以「勘误／口径对齐注」追加，并在 decision-log 记 PROPOSED。
- **与已定决策的缺口**：
  - **D-14**：`permission-matrix.md` 无 `automation-operator` 角色；`mkt.automation.*` 需写明租户级范围与跨租户拒绝。
  - **H-13/D-2**：TC-RUN-03 的结果投递复核（`AWAITING_REVIEW`／ReviewHold）在注册表中没有专属 canonical Action（只有 `mkt.automation.review`、泛化的 `run.task.control`）；另需 Architect 判定 D-SEC-04 的 R3 动作执行前审批是否属于二期「工具调用闸门」。
  - **ADR-0010／TC-GW-01/02**：网关 `server:tool`、egress 判定尚未与 `mkt.tool.execute`／`run.tool.invoke` 和审计 reasonCode 对账。D-4 无冲突（三包均未引入 Higress）。
- **OQ 与编号冲突**：OQ-13/14 仍 OPEN、OQ-26 仍 PROPOSED（`R/open-questions.md:25,26,93`），但 T4-CGATE 已按 ADR-0011 落地；OQ-02/18/26/30 一号两行（`:14/95`、`:30/88`、`:38/93`、`:105/146`）。`adr-contract-drafts.md` 的 `SEC-ADR-10～14`（`t4-cgate-delivery-report.md:94`）与平台 ADR-10～14（= `docs/adr/0008～0012`）同名不同物。
- **台账漂移**：`task-order.md:5,19` 仍写 CHANGES_REQUIRED，与 `:110`（P1=0/P2=0）矛盾；`:18` 写 15/15，实际 22/22。
- **验收就绪**：**NOT READY**。缺口：① T4-CGATE 独立 QA 与 Manager 集成两件；② 暂停／SP／终止状态三处对齐注；③ D-14 入矩阵；④ RUN-03/GW 与注册表对账；⑤ 独立 QA 报告 + Security Specialist 评审；⑥ 台账与 OQ 对账；⑦ D-16 下单独提交。

## 2. 复盘（三包整体）

**做得好**
1. 证据分级纪律好：每份报告都写明 DESIGN-E0、NOT RUN 清单，「PASS 不等于验收」（如 001 `scenario-validation-report.md:43-45`）。
2. 机读门禁可复现：`run_validation.py`、`cross-domain-joint-review-check.py`、`manager-design-acceptance-check.py` 本轮在副本上复跑一致。
3. 跨域返工有收敛：C-01～C-07 从 OPEN/BLOCKED 到 `open=0` 用了 4 天（11-06→11-10），返工包有明确关闭条件（`EAAGP-001/manager-rework-package.md`）。
4. T4-CGATE 守边界：只改授权目录，共享文件交给 Manager，退回路径写清（`t4-cgate-delivery-report.md:105-122`）。

**出了问题**
1. **台账漂移**：三份任务单头部状态、DESIGN-E0 计数都过期；002 文内仍写 OPEN/BLOCKED；OQ 一号多行、已落地仍 OPEN；T4-CGATE 任务单未跟踪、未记交付。
2. **设计包冻结后上游决策变了，没有回灌**：11-11 的 ADR-0006～0012（v2.1）、11-12/13 的 H-12/H-13/D-1～D-4、TC-RUN-04 都晚于 001～003 冻结（11-06～11-10），导致 003 出现暂停、SP 分级、终止状态冲突，001/002 不知道 ReleaseManifest／DSHResource。
3. **并行改动长期不提交**：T4-CGATE 改动 11-12 完成后挂在工作树，和 TC-SEC-02、skill-manifest、004-v2 文档混在一起；机读脚本还会自动改写 001/002 报告，制造「看似有改动」的噪声。
4. **编码误判**：PowerShell 控制台按 GBK 显示 UTF-8，一度把 task-cards 和 QA 报告误报为乱码（`manager-handover:149` 已更正）；`Out-File` 重定向 git 输出也会真的写坏副本。
5. **编号空间撞车**：平台 ADR-N 与文件号 000N 双轨、SEC-ADR-10～14 草案号、D-5～D-12 被其他文档占用（decision-log §8 说明）。
6. **独立 QA 缺位**：三包 Independent Reviewer 至今「待分配」（各 `task-order.md:14`），QA 产能全被 004-v2 占用。

**根因**
- 没有「上游决策变更 → 受影响设计包」的反向追踪；跨域门禁只检查三包之间，不检查与新决策的一致性。
- 状态有多个来源（任务单头、状态记录表、README、计划、验收文件），无单一真源和对账节奏。
- 机读脚本把结果写回被跟踪文件，执行一次就产生 diff。
- 唯一 Human 审批人 + 无专职 QA bot，验收在门口排队。

**流程改进（自本周起执行）**
1. **决策影响清单**：每条新 D-x/H-x 入账时必须附「受影响设计包」一栏；Manager 在 24 h 内派「口径对齐注」卡（追加，不改原结论）。
2. **单一状态真源**：任务单 §10 状态记录表为唯一真源；头部 Status、README、计划只引用。每周一 Manager 对账（计划 §7 已有周节奏，本条把三包纳入）。
3. **跨域检查加一项「与 CONFIRMED 决策一致」**：把暂停、SP 分级、终止状态、角色范围做成 `cross-domain-joint-review-check.py` 的新断言（由 QA/Architect 提案，Manager 批准）。
4. **机读结果输出到 `.tmp/` 或带 `executedAt` 的新文件**，被跟踪报告只在交付时刷新。
5. **交付即入账**：任何 T4/TC 交付后 48 h 内走 QA → Human 授权 → 单独提交（D-16），不允许跨周挂工作树。
6. **编码规约**：读文件先设 UTF-8；git 输出用 `git ... --output=<file>`，不用 `Out-File`。写进 handover 复验步骤。
7. **编号登记**：ADR、D-x、OQ 号由 Manager 统一发号；草案一律用 `DRAFT-<域>-NN`，不占正式号。
8. **QA 排期**：每周固定 QA 容量，设计包 QA 与代码 QA 分开排队。

## 3. 分工（任务卡）

- 卡号前缀 `TC-D3-` 表示「001～003 收口」，避免与 `task-cards-2026-11-13.md` 已有卡号冲突。人日为估算。
- 执行者：FLT、AUTO、SEC、MKT 有专属 bot；其余模块标「待分配执行者」。Manager 卡由 Manager（Grok Bot）自办。
- 所有卡遵守：先备份再追加、不改已签批结论、交付后走 QA → Human 授权 → 单独提交（D-16）。

### A. 本周可开工（无前置）

### TC-D3-MGR-01 三包台账对账（只追加）
- 主责：Manager（自办）
- 依据：§1.1～1.3「台账漂移」
- 内容：三份 `task-order.md` §10 追加 11-13 状态行（写明当前计数 14/13/22、003 已 P1=0）；`T4-CGATE/task-order.md` §8 追加 11-12 交付行；README 追加更正注
- 不做：不改头部历史行、不改结论
- 完成标准：各文件有备份；新行与本文件 §0 一致
- 依赖：无　估算：0.5 人日

### TC-D3-QA-01 T4-CGATE 独立 QA
- 主责：QA（待分配执行者）
- 依据：T4-CGATE AC-1～4；`t4-cgate-delivery-report.md:74-103`
- 内容：复跑三条机读检查 + 注册表审计 + MKT 向量 + 顺序图校验；核对改动范围 = 11 跟踪 + 3 新文件；核对 v1 文档仍通过 schema v2
- 完成标准：`EAAGP-003/qa-t4-cgate.md` 给 PASS/FAIL 与证据目录，NOT RUN 逐条列出
- 依赖：无　估算：1 人日

### TC-D3-SEC-01 003 与 H-12／TC-RUN-04／SP3 口径对齐注
- 主责：SEC（SEC bot）；RUN 复核（待分配执行者）
- 依据：H-12、C3、TC-RUN-04、decision-log-2026-11-13 §6；§1.3 冲突三处
- 内容：在 `human-decision-checklist.md`、`permission-matrix.md`、`sequence-diagrams.md`、`architecture-design-package.md` 末尾追加对齐注：TaskRun 不支持暂停（409 `PAUSE_NOT_SUPPORTED`），`run.task.control` 只含 cancel；SP 分级映射到 SP1 停止标志 / SP2 shutdown＋10 s / SP3 taskkill，附实测值；一期终止状态沿用 `CANCELLED`。Release 级 `rbr.release.pause` 保留
- 不做：不改 H-SEC 已签批结论原文；先在 decision-log 记 PROPOSED
- 完成标准：四处对齐注落盘；SEC 场景仍 22/22；decision-log 有 PROPOSED 条目
- 依赖：无　估算：1 人日

### TC-D3-SEC-02 D-14 automation-operator 入权限矩阵
- 主责：SEC（SEC bot）；AUTO（AUTO bot）确认实现口径
- 依据：D-14
- 内容：矩阵追加租户级角色 `automation-operator` 与 `mkt.automation.*` 的租户范围、跨租户拒绝行；平台运维另列角色
- 完成标准：矩阵有行；新增一个拒绝场景提案；与 AUTO 的 tenant 过滤测试用同一判定
- 依赖：无　估算：0.5 人日

### TC-D3-SEC-03 004-v2 实现与注册表对账
- 主责：SEC（SEC bot）；GW、RUN（待分配执行者）
- 依据：ADR-0010、TC-GW-01/02、TC-RUN-03、H-13
- 内容：把网关 `server:tool`／egress 判定、结果投递复核路由映射到 canonical Action 与 reasonCode；缺的 Action（如结果复核）以提案登记
- 完成标准：对账表落盘，未注册项为 0 或已列提案
- 依赖：无　估算：1 人日

### TC-D3-SEC-04 SEC 草案 ADR 改号
- 主责：SEC（SEC bot）；Manager 发号
- 内容：`adr-contract-drafts.md` 追加对照：`SEC-ADR-10～14` → `DRAFT-SEC-10～14`，注明与平台 ADR-10～14 无关
- 完成标准：全仓无同名歧义　依赖：无　估算：0.2 人日

### TC-D3-MKT-01 OQ-13/14/26 落地确认
- 主责：MKT（MKT bot）
- 依据：ADR-0011；注册表 v2 `mkt.*` 42 条
- 内容：逐条核对 MKT 路由（R-/T-/E-/G-）与 42 条 `mkt.*`、三类审批 kind；给出可关闭的 OQ 清单
- 完成标准：核对表落盘，供 TC-D3-MGR-03 关闭 OQ
- 依赖：无　估算：0.5 人日

### TC-D3-FLT-01 `dsh.resource.*` 与 FLT 实现对账
- 主责：FLT（FLT bot）
- 依据：ADR-0008、T4-FLT、TC-FLT-02
- 内容：核对 `dsh.resource.register/attest/heartbeat` 与 DSHResource、心跳 v2、mTLS 证明；企业 CA 前置（D-15）引用 M4 不重复
- 完成标准：对账表落盘，缺口转卡　依赖：无　估算：0.3 人日

### TC-D3-AUTO-01 自动化 Action 与派发表对账
- 主责：AUTO（AUTO bot）
- 依据：TC-AUTO-01、D-14、注册表 `mkt.automation.trigger`
- 内容：派发表 / `decisionType=dispatch` / 重试分类与注册表、Decision v2 对齐
- 完成标准：对账表落盘　依赖：TC-D3-SEC-02　估算：0.3 人日

### TC-D3-QA-03 EAAGP-101 独立 QA（含 Demo 阻塞项）
- 主责：QA（待分配执行者）
- 依据：EAAGP-101 task-order；`EAAGP-001/demo-script-test-report.md:24,56,72`
- 内容：复验 E1/F1/B1 是否已修；跑 44 断言黄金路径；Demo 脚本 D1～D5 诚信项
- 完成标准：`approved/EAAGP-101-STUDIO-IMPL/qa-review-report.md` PASS/FAIL
- 依赖：无　估算：2 人日

### B. 有前置

### TC-D3-AST-01 `dsh` 域同步
- 主责：AST（待分配执行者）、Architect B（RBR 侧，待分配执行者）
- 内容：`validation/ast_scenarios.py:13`、`EAAGP-002/data-contracts.schema.json:1831` 加 `dsh`
- 完成标准：三域场景全 PASS　依赖：TC-D3-QA-01　估算：0.3 人日

### TC-D3-AST-02 EAAGP-101 阻塞缺陷修复
- 主责：AST（Developer A～D，待分配执行者）
- 内容：按 QA-03 结论修 B1 路由、F1 侧边栏、E1 seed 或改 Demo 脚本
- 完成标准：QA 复验 44/44；Demo 可照脚本跑通
- 依赖：TC-D3-QA-03（仅当仍未修）　估算：1.5 人日

### TC-D3-ARC-01 EAAGP-001 v2.1 增补 + checklist 闭环
- 主责：Architect A（待分配执行者）
- 依据：ADR-0006～0012；T4-ASSET skill-manifest
- 内容：`architecture-design-package.md` 末尾追加「v2.1 增补」：ReleaseManifest、ToolGrant、market-install 退役对资产中心的影响；核对 AC-6/AC-7 后勾选 `task-order.md:58-59` 或列缺口
- 完成标准：增补 ≤1.5 人日，只补空白；场景仍 14/14
- 依赖：无（建议在 TC-D3-SEC-03 后）　估算：1.5 人日

### TC-D3-ARC-02 EAAGP-002 v2.1 增补 + 过期状态勘误
- 主责：Architect B（待分配执行者）
- 内容：PackageRelease 与 ReleaseManifest/SessionManifest/Lease、DSHResource、每任务一进程下 Assignment 的关系；`adr-contract-drafts.md:9-11` 追加「C-03/05/06 已于 11-10 PASS」勘误注
- 完成标准：增补落盘；场景仍 13/13
- 依赖：TC-D3-AST-01　估算：1.5 人日

### TC-D3-ARC-03 R3 动作审批与 H-13 边界判定
- 主责：Architect（待分配执行者），SEC 配合
- 内容：判定 D-SEC-04 执行前审批是否属于二期「工具调用闸门」；给 decision-log PROPOSED 条目
- 完成标准：条目入账，Human 确认后状态改 CONFIRMED
- 依赖：无　估算：0.3 人日

### TC-D3-MGR-02 冻结 MKT 向量、应用 C-07 顺序
- 主责：Manager（自办）
- 内容：MKT-IDEM-01～09 并入共享向量文件；V01S～V07S 并入 `cross-domain-implementation-sequence.json`
- 完成标准：机读检查 `open=0`；SEC-22 同时覆盖 17 向量
- 依赖：TC-D3-QA-01 PASS　估算：0.5 人日

### TC-D3-MGR-03 OQ 处置对照表（三包相关）
- 主责：Manager（自办）；MKT bot 提供 TC-D3-MKT-01 结果
- 内容：OQ-01/02/09/10/13/14/18/26/28/29/30 一号一行处置表，只追加
- 完成标准：无重复号；已落地项标明依据
- 依赖：TC-D3-MKT-01　估算：0.5 人日

### TC-D3-MGR-04 001/002 Human 签批卡
- 主责：Manager（自办），Architect A/B 复核
- 内容：仿 `EAAGP-003/human-decision-checklist.md`，把 001 的 6 项、002 的 7 项待决政策做成「选项 / 推荐 / 未批准时行为」签批卡
- 完成标准：两张卡落盘，可一次交 Human 勾选
- 依赖：无　估算：1 人日

### TC-D3-QA-02 三包独立设计 QA
- 主责：QA（待分配执行者）
- 内容：按各自 AC-1～AC-8 逐条反查，出 `EAAGP-00x/qa-review-report.md`
- 完成标准：三份报告 PASS／FAIL；FAIL 项转卡
- 依赖：TC-D3-SEC-01、TC-D3-ARC-01、TC-D3-ARC-02、TC-D3-MGR-01　估算：3 人日

### TC-D3-MGR-05 提交批次（D-16）
- 主责：Manager（自办）
- 内容：批 1 = T4-CGATE（11 跟踪 + 3 新 + 001/002 时间戳 + `approved/T4-CGATE/`）；批 2 = 本轮对齐注与增补；`demo-script-test-report.md` 随 EAAGP-101 批
- 完成标准：Human 逐批授权；提交说明含 `NOT RUN:`
- 依赖：TC-D3-QA-01（批 1）、TC-D3-QA-02（批 2）　估算：0.3 人日

### TC-D3-MGR-06 Human 目标设计验收
- 主责：Manager（自办）
- 内容：按三份任务单 §4 Demo 场景组织验收，附 QA 报告与签批卡
- 完成标准：Human 对三包分别给出 ACCEPTED／退回；结果入账
- 依赖：TC-D3-QA-02、TC-D3-MGR-04、TC-D3-QA-03　估算：0.5 人日

### 节奏建议
- 本周（11-16～11-20）：A 组全部开工；QA 先做 QA-01，再做 QA-03。
- 下周：B 组 ARC-01/02、MGR-02/03/04，随后 QA-02 → MGR-05 → MGR-06。
- 合计约 18.2 人日；其中专属 bot 承接 SEC 2.7、MKT 0.5、FLT 0.3、AUTO 0.3。
