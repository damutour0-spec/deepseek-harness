# RUN 模块设计包（T4-RUN）— 交付索引与证据

- 文档状态：`DRAFT` — **设计基线未经 Human 冻结，不构成实施授权**
- 模块：RUN（任务与运行证据），Task Order [T4-RUN](../../../approved/T4-RUN/task-order.md)
- 交付角色：RUN 模块 Product Designer Agent（PD）；流程负责人 Manager
- 日期：2026-11-11 初版；2026-11-12 adopted decisions 返工；**2026-11-12 二轮校验定点返工（RUN-R1～R5）**
- UI 范围：运行监控（含 AUTO 派发队列只读投影 / 运行中 / 失败 / 复核 / 终止）、高风险复核队列（含 SLA 超时升级与取消）、终止（完整状态链 / 安全点 / isPartial 标记 / 补偿）、Lease（仅 RUN-02 只读摘要，页面 SUPERSEDED）
- 边界：**只做设计**；不写生产代码、不改 Migration/注册表/其他模块/Architect 文件、不 commit/push；本包引用的 `run.*` / `mkt.*` / `sec.*` Action 均为 `PROPOSED_NOT_REGISTERED`。

## 0. 2026-11-12 返工记录（Human 采纳四方调和决策）

来源：[adopted-decisions.md](../decisions/adopted-decisions.md)、[design-review-decision-table.md](../design-review-decision-table.md)、[run-response.md](../decisions/run-response.md)、[pd-run-design-review.md](./pd-run-design-review.md)

| 决策/问题 | 返工内容 | 落点 |
|---|---|---|
| **A6** P18/P19 归 RUN；AUTO 深链 | IA 归属改为已决；删除"待协调/内嵌"；RUN 吸收 AUTO 的调度决策卡、输出投递、复核超时 ESCALATE | [IA §1.1](./information-architecture.md)、RUN-02/03、原型 |
| **C3** 完整终止链 / partial 标记 / UNCERTAIN / 派发层 CANCELLED | 终止链 4 段；`isPartial` 与状态分开；grace/证据截止/资源吊销 → `TERMINATED_UNCERTAIN`；派发队列用 `CANCELLED` 且不进终止链 | IA §5/§6、RUN-02/05/06、ui-state-matrix |
| **D2** 人工终止不选安全点 | 弹窗删除 SP0～SP3 单选与 SP3 勾选；只读实际安全点 = max(SP1, 工具声明)；原因仅 MANUAL/SAFETY_POLICY；超 grace 自动 SP3 + UNCERTAIN | 终止弹窗、RUN-06、interaction-spec |
| **F-B1** 派发队列 ≠ TaskRun | 队列改为 `dispatchKey` 只读投影（AUTO 权威）；RUN 无终止/取消/重试；补 REJECTED/SKIPPED/DUPLICATE/CANCELLED | RUN-01 派发队列、handoff §2/§4 |
| **F-B2 / H-13** 复核闸门 | 一期只做结果投递闸门：执行已完成、结果未投递；ReviewHold 释放槽位；不做工具调用前复核 | RUN-02/03/04、样例数据 |
| **F-B3** 安全点 | 默认 SP1、追溯更正为 OQ-30=A（SP1 为下限）；人工不选；SP0/SP2/SP3 标为 Architect proposed | 终止弹窗、IA §9 |
| **F-B4** 重试不换版本 | 删除 PIN；RUN 不提供重试，重试归 AUTO 且只用当前 ACTIVE revision | RUN-02 固定事实、失败行深链 |
| **F-B5** partial 语义 | 拆分状态与 isPartial 标记；term.0006 改为 `TERMINATED + isPartial`；新增 grace 样例 term.0008 | RUN-05/06、状态矩阵 |
| **F-B6** Event↔Subscription / Session↔Grant | 全部样例按 mode 对齐来源；人工原因限定；系统原因只读；Session Lease 只在 RUN-02 摘要 | 全部页面、样例数据 |
| **F-I2** 与 pd-auto 重复 | RUN 为 P18/P19 唯一页面；AUTO 只保留调度队列/健康 + 深链；复核策略归 AUTO、复核任务归 RUN | IA §1.1、run-response 边界 |

### 0.1 二轮校验定点返工（RUN-R1～R5，依据 `second-round/remaining-blockers.md` §5.3）

| 项 | 返工内容 | 落点 |
|---|---|---|
| **RUN-R1** | 删除已废弃的 PARTIAL 状态（该状态名在全包不再出现）；**grace 超时 → 自动 SP3 → `TERMINATED_UNCERTAIN`**；`TERMINATED` 可带 `isPartial`；term.0008 改 `TERMINATED_UNCERTAIN`；**7 份交付文档 + 原型 grep 该旧状态名 = 0** | 全部交付文档、原型、35 张截图 |
| **RUN-R2** | TaskRun 收敛到 **P3 8 态**：`RUNNING / AWAITING_REVIEW / TERMINATION_REQUESTED / TERMINATING / TERMINATED / TERMINATED_UNCERTAIN / COMPLETED / FAILED`；`REJECTED` → `TERMINATED(REVIEW_REJECTED)`；`DISPATCHING/ARCHIVED` 标为派发层/归档投影、不是 TaskRun 状态 | IA §2/§6、wireframe §3、状态矩阵、原型 |
| **RUN-R3** | 接受 P4「**Event 无 Lease**」；删除旧 Event-Lease 待定项；Lease 页面只留 RUN-02 只读摘要；**RUN-07/08 标 `SUPERSEDED`**（页/数据/API 归 DELIV DLV-C04） | IA §1/§5、wireframe §8/§9、原型导航、截图 07/08 |
| **RUN-R4** | ReviewTask 增加 `CANCELLED`（订阅停用 D3）；`TO_SESSION` 标「决策结果，不是状态」；新增已取消队列/详情样例 | RUN-03/04、状态矩阵、截图 21/24 |
| **RUN-R5** | Action 按 P5 收敛：复核 `mkt.automation.review`；终止 `mkt.session.terminate` / `mkt.automation.terminate`；补偿读 `run.compensation.read` + 处置 `sec.compensation.approve`；补 `POST /internal/run/tasks:bind` | IA §4、handoff §1/§3、原型提示 |

> 未在本轮清单内的评审项（F-B7～B11、F-P1～P14 部分细节、H-1 复核占槽、F-I4 决策权）保持待决/部分实现，见 §5。
> `pd-run-design-review.md` 为**历史评审记录**，其中引用的旧术语不随本包返工改写；grep 验收范围为 7 份交付文档 + `prototype/index.html`。

### 0.2 2026-11-13 H-13 一期范围调整（TC-PD-RUN-01/02）

- **一期复核收紧为「结果投递闸门」**：任务执行已完成、输出投递前复核；复核期间不投递结果，释放执行槽位/Lease（H-1，`ReviewHold`）；通过后按 payloadHash 投递；不做工具调用前复核（二期，先实测会话续接）。
- 已更新：[wireframe §4/§5](./wireframe.md)、[interaction-spec §1/§2](./interaction-spec.md)、[ui-state-matrix §3.9/§4](./ui-state-matrix.md)。
- **已重拍**：复核截图（11、19、20、22、23、24、25）已按结果投递闸门重拍；02/21 同步更新。**[assets/SHA256SUMS.txt](./assets/SHA256SUMS.txt) 已更新**（35 张，含 07 证据表哈希）。
- 停止文案按 2026-11-13 实测校准：shutdown 回执 15–194ms、进程 98–233ms 退出；SP1 停止延迟 5.4–7.6s；grace 10s。


## 1. 交付清单

| 交付物 | 文件 | 状态 | 说明 |
|---|---|---|---|
| 页面清单 / 信息架构 | [information-architecture.md](./information-architecture.md) | DRAFT | 7 个视图、A6/C3/D2/RUN-R1～R5、权限可见性、AUTO/DELIV/SEC 边界 |
| Wireframe | [wireframe.md](./wireframe.md) | DRAFT | 全局框架 + 6 页 + 派发队列/终止弹窗 + 状态线框 |
| Interaction Spec | [interaction-spec.md](./interaction-spec.md) | DRAFT | 逐页交互、D2 终止门禁、复核闸门、AUTO 深链、ReviewTask CANCELLED、幂等/CAS |
| High-fidelity UI | [high-fidelity-ui.md](./high-fidelity-ui.md) | DRAFT | 设计 token、35 张截图索引与逐页说明、组件/可访问性 |
| 可交互原型 | [prototype/index.html](./prototype/index.html) | 可运行 | 单文件、零外部依赖；`?selftest=1` 自检 24 项 |
| UI State Matrix | [ui-state-matrix.md](./ui-state-matrix.md) | DRAFT | 8 类通用状态 + 10 类 RUN 业务状态 × 7 页 |
| Design Handoff | [design-handoff.md](./design-handoff.md) | DRAFT | 页面→读模型→API→幂等/权限/审计；AUTO/DELIV 衔接与缺口 |
| 截图证据 | [assets/](./assets)（35 张 PNG） | 已渲染 | Edge Headless 1440×960；见 §4 |
| 交付索引 | 本文件 | DRAFT | 返工记录、证据、NOT RUN、开放问题、评审路径 |

**页面数**：6 个业务页面（RUN-01～RUN-06）+ 1 个原型自检页 = **7 个视图**；另有 2 个弹窗状态（终止确认、补偿处置）嵌入对应页面；派发队列为 RUN-01 内的 AUTO 只读投影；**RUN-07/08 Lease 已 `SUPERSEDED`**（页面归 DELIV DLV-C04）。

| 页面 | 名称 | 路由（建议） |
|---|---|---|
| RUN-01 | 运行监控（P18） | `/runtime/runs`（6 标签页，含派发队列 AUTO 投影） |
| RUN-02 | TaskRun 详情 | `/runtime/runs/:runId`（含调度决策、输出与投递、Session Lease 摘要） |
| RUN-03 | 高风险复核队列（P19） | `/runtime/reviews`（含 SLA 超时升级、已取消） |
| RUN-04 | 复核详情 | `/runtime/reviews/:reviewId` |
| RUN-05 | 终止与补偿 | `/runtime/terminations` |
| RUN-06 | 终止证据详情 | `/runtime/terminations/:terminationId` |
| RUN-07/08 | Lease 状态 / 详情 | **SUPERSEDED**（DELIV DLV-C04；RUN 只读摘要见 RUN-02） |
| — | 原型自检 | `?selftest=1` |

## 2. 原型运行方式

1. 直接双击打开 `prototype/index.html`（推荐 Edge/Chrome，窗口 ≥ 1280×800；截图按 1440×960）。
2. URL 参数（便于评审直达与截图复现）：

| 参数 | 取值 | 说明 |
|---|---|---|
| `shot` | `run-monitor`、`run-monitor-review`、`run-monitor-failed`、`run-monitor-terminating`、`run-monitor-terminated`、`run-monitor-dispatch`、`run-detail`、`run-detail-session-lease`、`run-detail-dispatch`、`run-detail-output`、`run-detail-review`、`run-detail-terminating`、`run-detail-partial`、`run-detail-grace-uncertain`、`run-detail-uncertain`、`run-detail-rejected`、`run-detail-completed`、`terminate-confirm`、`review-queue`、`review-queue-escalated`、`review-queue-cancelled`、`review-detail`、`review-detail-escalated`、`review-detail-cancelled`、`terminations`、`termination-detail`、`termination-grace-uncertain`、`termination-uncertain`、`state-empty`、`state-loading`、`state-error`、`state-denied`、`state-conflict`、`state-unknown`、`selftest` | 直达页面/状态（旧 `leases`/`lease-detail` 视图标 SUPERSEDED，不作为交付页面） |
| `tab` | `running`、`review`、`failed`、`terminating`、`terminated`、`dispatch`；`pending`、`escalated`、`approved`、`rejected`、`cancelled`；`all`、`terminating`、`terminated`、`partialMarker`、`uncertain`、`compensation` | 标签页 |
| `scenario` | `normal`、`empty`、`loading`、`error`、`denied`、`conflict`、`unknown` | 页面状态 |
| `role` | `ops`、`reviewer`、`auditor`、`denied` | 身份投影（演示用；复核决策需 `reviewer`） |
| `panel` | `0` | 隐藏右侧「状态模拟」面板（截图用） |
| `selftest` | `1` | 原型自检 24 项 |

3. 走查：右侧「状态模拟 / 演示数据」可切 8 类状态与身份；生产不出现该面板。
4. 自检：`index.html?selftest=1`（或 `?selftest=1&panel=0`）。

> 原型为**前端模拟**：所有审批、终止、复核、补偿、Lease 均为浏览器内状态；不代表真实领域事实，不替代后端/API/持久化/签名/权限执行。

## 3. 可复现证据

### 3.1 已执行（本次会话）

| 检查 | 命令/方式 | 结果 | 证据 |
|---|---|---|---|
| 原型 JS 语法 | 提取 `<script>` 后 `node --check`（Node v16.13.1） | **PASS**（exit 0） | 本次执行记录；临时文件已清理 |
| 原型自检 | Edge Headless（`--headless=new --dump-dom`）打开 `?selftest=1&panel=0` | **24/24 PASS**（`SELFTEST_RESULT 24/24`） | [assets/35-selftest.png](./assets/35-selftest.png)；DOM 保存于 `%TEMP%\pdrun-dom*.html`（临时） |
| 高保真截图 | Edge Headless `--screenshot`，窗口 1440×960，35 个 shot | **35/35 生成** | [assets/](./assets) `01-*.png`～`35-*.png` |
| 视觉抽查 | 逐张读取截图（运行监控/派发队列/详情/调度决策/终止弹窗/复核/终止/Lease/状态页） | 无文字重叠/裁切；状态可读 | 本仓库 `assets/` 图片 + [high-fidelity-ui](./high-fidelity-ui.md) |
| 本地 Markdown 链接 | `python .tasks/review/check-design-document-links.py` | 见 §3.2 | 执行输出 |

### 3.2 链接检查说明

- 本目录 `pd-run` 内链接：**broken=0**（2026-11-12 返工后复跑 `check-design-document-links.py`，全仓 `checkedLinks=1810 broken=0`）。
- 全仓库检查此次已无断链；若后续其他模块新增断链，属其交付文件，不在本任务边界内。
- 复跑命令：

```powershell
python .tasks/review/check-design-document-links.py
```

### 3.3 截图复现命令（PowerShell / Edge）

```powershell
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$base = 'file:///E:/work/deepseek%20harness/.tasks/review/EAAGP-004-v2/pd-run/prototype/index.html'
$out  = '.\assets\01-run-monitor-running.png'   # 注意：截图路径勿含空格，可先写 $env:TEMP 再拷回
& $edge --headless=new --disable-gpu --no-first-run --hide-scrollbars `
  --user-data-dir="$env:TEMP\edge-pdrun-$([guid]::NewGuid().ToString('N'))" `
  --window-size=1440,960 --virtual-time-budget=2500 `
  --screenshot="$out" "${base}?shot=run-monitor&panel=0"
```

> 连续截图时每次使用不同 `--user-data-dir` 并间隔约 0.4–1 秒；若截图路径含空格，Edge 会把参数拆成多个 target 而失败，建议先写 `$env:TEMP` 再复制。

## 4. 截图证据（35 张，1440×960）

| 组 | 文件 | 覆盖 |
|---|---|---|
| 运行监控（6） | `01-run-monitor-running` ～ `06-run-monitor-dispatch` | 运行中/待复核/失败与死信/终止中/已终止/派发队列（AUTO） |
| TaskRun 详情（11） | `07-run-detail-running` ～ `17-run-detail-completed` | Event 无 Lease/Session Lease 摘要/调度决策/输出投递/待复核/终止中/部分完成标记/grace→UNCERTAIN/资源吊销 UNCERTAIN/REVIEW_REJECTED/已完成 |
| 终止确认（1） | `18-terminate-confirm` | 原因仅 MANUAL/SAFETY_POLICY、只读实际安全点、无 SP 选择 |
| 复核（7） | `19-review-queue`、`20-review-queue-escalated`、`21-review-queue-cancelled`、`22-review-detail`、`23-review-detail-escalated`、`24-review-detail-cancelled`、`25-review-detail-conflict` | 队列、SLA 超时升级、已取消、决策、409 冲突 |
| 终止与补偿（4） | `26-terminations`、`27-termination-detail`、`28-termination-grace-uncertain`、`29-termination-uncertain` | 列表、TERMINATED+isPartial、grace→UNCERTAIN、资源吊销 UNCERTAIN |
| 通用状态（5） | `30-state-empty` ～ `34-state-unknown` | 空/加载/错误/无权限/UNKNOWN |
| 自检（1） | `35-selftest` | 24/24 原型自检 |

**截图 SHA-256**：[assets/SHA256SUMS.txt](./assets/SHA256SUMS.txt)（2026-11-13 重拍后更新，35 张；07 证据表哈希已更新）。复核组（11/19/20/22/23/24/25）为 H-13 结果投递闸门语义：`AWAITING_REVIEW` = 执行已完成、结果未投递、ReviewHold 已释放槽位。

## 5. 开放问题 / 待决策（返工后）

| ID | 问题 | 本设计现状 | 建议决策人 | 影响 |
|---|---|---|---|---|
| ~~OQ-PDRUN-01~~ | **CLOSED**：P18/P19 归 RUN（A6/F-I2） | 已按 adopted 决策改为 RUN 唯一页面，AUTO 只深链 | — | — |
| ~~OQ-PDRUN-03~~ | **CLOSED（按 adopted）**：复核 SLA 超时 `ESCALATE → 过期不生效` | RUN-03/04 增加超时升级视图；不自动通过/驳回 | — | — |
| ~~OQ-PDRUN-07~~ | **CLOSED（G6）**：不设"成功"主标签 | 状态筛选含 COMPLETED 与输出投递状态 | — | — |
| ~~OQ-PDRUN-09~~ | **CLOSED（D2）**：人工不选安全点 | 只读实际安全点 = max(SP1, 工具声明) | — | — |
| OQ-PDRUN-02 | TerminationRecord 是否独立对象 vs TaskRun 状态投影 | 独立记录 + 状态双展示 | Architect | 数据模型、API |
| OQ-PDRUN-04 | 死信重试计数口径（AUTO 负责） | RUN 只读死信来源与 n/3；计数归 AUTO | Architect/AUTO | 重试策略 |
| OQ-PDRUN-05 | 补偿决策权限、SLA 责任人、UNKNOWN 副作用流程 | `run.compensation.read + sec.compensation.approve` + 必填原因 + 禁止自动回滚；归属随 OQ-SEC-07 | Human + SEC | 补偿队列 |
| OQ-PDRUN-06 | partial 产物保留期与可见性 | 明确"不得作为完整结果"；下载需 `run.evidence.read` | Human + SEC | 证据保留 |
| OQ-PDRUN-08 | 视觉基线 1440×960 vs 既有 1440×900 | 采用 1440×960 | Manager/PD | 跨模块一致性 |
| OQ-PDRUN-10 | 终止/补偿是否合并进运行监控标签 | 保留独立"终止与补偿" | Human（体验） | 导航层级 |
| ~~OQ-PDRUN-11~~ | **CLOSED（P4/A5）**：Lease 页面归 DELIV DLV-C04 | RUN-07/08 标 SUPERSEDED；RUN 只在 RUN-02 展示 Session 只读摘要 | — | — |
| ~~OQ-PDRUN-12~~ | **CLOSED（P4）**：Event TaskRun 无 SessionLease | Event 行显示"—（Event 无 SessionLease）"；不展示 Event 租约 | — | — |
| OQ-PDRUN-13 | **复核期是否占槽/Lease（H-1）** | RUN-02 待复核态不显示 TTL 倒计时；标"待 H-1 方案 A 签批" | Human | 复核详情与容量 |
| OQ-PDRUN-14 | **Action 命名空间**（P5 方案 A） | 已按 P5 收敛（`mkt.automation.review` / `mkt.session.terminate` / `mkt.automation.terminate` / `run.compensation.read` + `sec.compensation.approve`）；**待 SEC 注册** | SEC + Human | 注册表/跨模块 |
| OQ-PDRUN-15 | 复核决策权归属：`mkt.automation.review` + reviewerRole vs SEC 审批 | RUN-04 仅投影；决策 API 待 F-I4/P5 签批 | Architect + SEC | API/权限 |
| OQ-PDRUN-16 | F-B7～B11/F-P* 剩余评审项（调度延迟、认领/改派、补偿执行全过程、revokedAfterCompletion 展示等） | 调度决策/输出投递/超时升级/取消已补；其余保留为冻结前待办 | Manager 排期 | 设计完整性 |
| OQ-PDRUN-17 | `POST /internal/run/tasks:bind` 的服务间认证、幂等键与 `SES_TASK_BIND_FAILED` 重试语义 | handoff 已列 API；实现待 Architect/SEC | Architect + SEC | 会话入口/绑定 |

## 6. NOT RUN（未执行 / 未验证，明确保留）

- **NOT RUN**：未接真实后端、SEC/MKT/FLT/AUTO/DELIV/RUN API、数据库、鉴权与 PEP；原型所有状态为浏览器内模拟。
- **NOT RUN**：未验证真实终止（安全点/isPartial/补偿）、真实复核决策/超时升级/取消、真实 Lease 签发/续租/离线判定（页面归 DELIV）、真实证据签名与验签。
- **NOT RUN**：未做并发/幂等/故障注入测试；未验证 409/403/422 的真实服务端行为。
- **NOT RUN**：未做跨浏览器（Chrome/Firefox/Safari）与移动端/窄屏视觉验收；截图只覆盖 1440×960。
- **NOT RUN**：未做可访问性审计（键盘全流程、屏幕阅读器、对比度工具测量）；仅按规范设计。
- **NOT RUN**：未做真实证据下载/导出与审计落库。
- **NOT RUN**：未与其他模块 PD（MKT/AUTO/FLT/DELIV/GW/SEC）做页面联调；H-1 复核占槽待 Human、F-I4 决策权/SEC 注册待签批。
- **未冻结**：本设计基线尚未经 Human 确认，不得进入开发；任何实施须另建/遵循 Task Order 并经 Human 批准。
- 原型自检仅证明**原型内状态逻辑**可运行，不构成后端联调、QA 验收或 Human 业务验收证据。

## 7. 评审路径（约 10 分钟，二轮返工后）

1. 打开 `prototype/index.html?panel=0`，停在运行监控：看 5 指标、无容量告警（来源 AUTO）、6 个标签页。
2. 切「派发队列（AUTO）」：确认主键是 dispatchKey、无终止/取消、REJECTED/SKIPPED/DUPLICATE/CANCELLED 可见。
3. 切「失败与死信」：确认 RUN 无重试按钮，只有 AUTO 深链；切「待复核」看"外部写已阻断（未发生）"。
4. 打开 `run.evt.0096`（Session）：看 Lease 只读摘要与 DELIV 深链；打开 `run.evt.0092`（Event）：确认"Event 无 SessionLease（P4）"、调度决策、输出与投递。
5. 点「终止…」：确认无安全点选择、原因仅 MANUAL/SAFETY_POLICY、实际安全点只读 = max(SP1, 工具声明)；提交后进入"终止中"。
6. 打开 `run.evt.0091`（待复核）：看“执行已完成、结果未投递”与 ReviewHold；以复核人身份（`?role=reviewer`）看“通过并投递”；打开 `?shot=state-conflict` 看 409；打开 `review.008` 看 SLA 超时升级；打开 `review.009` 看 CANCELLED。
7. 打开「终止与补偿」：看 term.0006 = TERMINATED + isPartial；term.0008 = grace→TERMINATED_UNCERTAIN（非 PARTIAL）；term.0005 = 资源吊销 UNCERTAIN；打开 `run.evt.0081` 看 REVIEW_REJECTED。
8. 确认 RUN-02 只在 Session 显示 Lease 摘要；Lease 页面已 SUPERSEDED（导航无入口）。
9. 看 `?selftest=1` 的 24/24；以及通用状态截图（30～34）。

## 8. 评审点对应（供 Human）

| 评审点 | 对应交付 | 建议关注 |
|---|---|---|
| 一 页面结构 | [information-architecture](./information-architecture.md)、[wireframe](./wireframe.md) | 6 标签页与 AUTO 只读投影、终止/补偿独立入口、Lease SUPERSEDED、RUN-R2 8 态 |
| 二 高保真界面 | [high-fidelity-ui](./high-fidelity-ui.md) + [assets/](./assets) | 状态与 isPartial 分开、只读安全点、复核"未发生"、UNCERTAIN 不显示成功 |
| 三 交互流程 | [interaction-spec](./interaction-spec.md) + 原型 | 终止 D2 门禁、结果投递复核/超时升级/取消、AUTO 深链、Lease 只读 |
