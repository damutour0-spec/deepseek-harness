# 03 · 高保真 UI（截图与视觉规范）— MKT 模块（返工版）

- 文档状态：DRAFT（阶段二返工；待 Human 评审点二）
- 上游：[02 Wireframe](./02-wireframe.md)、[01 IA](./01-page-inventory-and-ia.md)、[10 返工响应](./10-rework-response.md)
- 截图：本目录 [`screenshots/`](./screenshots/)，49 张 1440×900 PNG；复现命令与哈希见 [07-screenshot-evidence](./07-screenshot-evidence.md)
- 说明：截图来自单文件原型 [prototype-mkt.html](./prototype-mkt.html) 的 headless Chrome 渲染，属设计原型证据（E0），非运行系统证据。

## 1. 设计系统

### 1.1 基线

沿用 EAAGP-004 阶段二既有控制台/DSH 视觉语言（tokens、密度、组件），返工新增：`effectiveState` 胶囊、激活回执卡、终止进度链、资源门禁页、AUTO 只读子区、双修订 chips、角色切换器、深链胶囊。不引入新品牌色或新字体。

### 1.2 颜色（CSS Variables）

| Token | 值 | 用途 |
|---|---|---|
| `--navy` | `#12141f` | 全局侧边栏、主按钮 |
| `--ink` / `--paper` / `--canvas` | `#181818` / `#fff` / `#f7f8f7` | 文本 / 卡片 / 画布 |
| `--line` / `--line2` | `#dfe2e5` / `#c9cdd2` | 分隔线与边框 |
| `--muted` / `--subtle` | `#68707c` / `#8a919b` | 次要 / 辅助文本 |
| `--accent` / `--accent-soft` | `#0f766e` / `#e6f2f0` | 主强调、选中态（teal） |
| `--green` / `--green-bg` | `#047857` / `#d9f2e5` | 已生效 / 通过 / 兼容 / 已完成 |
| `--amber` / `--amber-bg` | `#b45309` / `#fdf0d2` | 待审批 / STALE / UNKNOWN / 即将到期 / partial |
| `--red` / `--red-bg` | `#b91c1c` / `#fde4e4` | 驳回 / 撤销 / 停用 / 失败 / 违规 / 终止 |
| `--blue` / `--blue-bg` | `#1d4ed8` / `#e3ebfd` | 等待激活 / PAUSED / 信息提示 |
| `.p-cyan` | `#e0f2fe` / `#0369a1` | 只读投影/调度类标签（新增） |
| DSH 专用 | `--rail:#12151a`、窗口 `#f4f5f6` | 客户端侧栏、窗口 chrome |

**状态颜色语义（返工后）**：绿 = 已生效/通过；蓝 = 等待激活/暂停/信息；琥珀 = 待处理/回执丢失/STALE/partial；红 = 失败/拒绝/终止；灰 = 草稿/失效历史。**不得仅靠颜色表达**。

### 1.3 字体与字号

| 用途 | 字体 | 字号/行高 |
|---|---|---|
| 正文/表格 | Inter / PingFang SC / Microsoft YaHei | 11–13 px / 1.5 |
| 页面标题 | 同上，600–650 | 21 px（详情 22 px） |
| 区块标题 | 同上，650 | 11–12 px |
| 辅助/说明 | 同上 | 9–10.5 px |
| Digest / ID / cron / 状态码 | JetBrains Mono / Consolas | 9–10 px，等宽、可复制 |
| DSH 卡片标题 | 无衬线 650 | 13 px |

### 1.4 栅格与间距

- 控制台：侧栏 224 + 顶栏 58 + 工作区导航 184 + 主区自适应；内容内边距 20/22；卡片间距 11–14；详情两栏 `1fr + 320`（DSH `1fr + 300`）。
- 卡片网格 3 列；DSH 市场 3 列、自动化 2 列。
- 间距刻度 4/6/8/10/12/14/20；圆角 3（控制台）/5（DSH）。
- 最小宽度 1180（控制台）/1100（DSH）；目标 viewport 1440×900。

### 1.5 核心组件（返工新增/强化）

| 组件 | 用途 | 规则 |
|---|---|---|
| `.pill`（状态胶囊） | `effectiveState` 与对象状态 | 颜色 + 文本 + 前置圆点；激活四态用蓝/红/琥珀区分 |
| `.activation`（激活回执卡） | ACTIVATION_PENDING/FAILED/LOST/PARAM_CHANGED | 4 列信息网格 + 说明 + 操作（查询/重试/重新提交）；失败态带失败码与原因 |
| `.term-chain`（终止进度链） | 撤权/停用结果 | 每行对象 + 描述 + S-TERM 状态；底部解释「先失效后终止、partial 是标记、RUN 只读」 |
| `.auto-panel`（AUTO 只读子区） | MKT-10 调度/配额 | 4 个指标 + 最近调度决策 + 深链；标注「AUTO 只读投影」（青色标签） |
| `.gate`（资源/装配门禁条） | DSH-01/07 | ok/warn/bad 三态；逐项 ✓/!/✕ + 结论 |
| `.dual-rev`（双修订 chips） | E2 活动/待审/已丢弃 | 活动=绿、待审=琥珀、丢弃=删除线灰 |
| `.deep-link` / `.sec-badge` | SEC/AUTO/RUN/FLT 深链与只读标记 | 蓝色胶囊 `目标 ↗`；SEC 紫色小徽标 |
| `.switch` | 订阅 `trigger.enabled` | 开关状态需审计；不得改变触发器类型/去重键 |
| `.trim-table` | 能力裁剪 | 默认全部未授予；授予/未授予通过勾选与行背景区分 |
| `.stepper` | 向导 | 已完成为绿勾、当前 teal、未开始灰 |
| `.tabs` | 订阅配置/调度/修订/运行 | 只读 Tab 明确主责模块 |
| `.empty` / `.error-panel` / `.deny-panel` / 门禁页 | 空/错误/无权限/DSH 门禁 | 统一结构，见 [05](./05-ui-state-matrix.md) |

### 1.6 可访问性与可用性

- 状态「颜色 + 文本 + 图标」三重表达。
- 禁用按钮保留可见并说明原因（S-NOENV、S-REG、证据 STALE、无权限）。
- 危险操作（撤销/停用/下架）不在 MKT 直接执行，入口深链 SEC 并说明后果；订阅停用为 MKT 生命周期操作，需二次确认 + 原因 + 终止链说明。
- digest/ID 等长文本可复制、不强制全量展示；敏感证据遮罩「需授权查看（PR-15）」。

## 2. 页面高保真截图

### 2.1 MKT-01 市场目录

![MKT-01 市场目录](screenshots/01-mkt-catalog-normal.png)

- 首屏：领域/风险/上架状态 → 标题+版本 → 摘要 → 固定版本/评估/数据范围 → 执行模式 + effectiveState → 能力标识 → 所有者与入口。
- 筛选覆盖名称/领域/场景/标签/所有者/风险/兼容性；空态与门禁失败区分。

### 2.2 MKT-02 条目详情

![MKT-02 条目详情](screenshots/05-mkt-listing-normal.png)

- 能力条：可见 / 可申请 / 已生效 / 可在 DSH 使用；EVENT-only 无会话入口，SESSION-only 无订阅入口。
- 新版本提示与「基于新版本申请」；敏感证据遮罩；右侧我的授权/订阅/修订历史。
- STALE（`06`）：申请按钮禁用 + 红色阻断。

### 2.3 MKT-03 我的上架

![MKT-03 我的上架](screenshots/07-mkt-my-listings.png)

- 活动修订 + 待审修订双 chip；审核/发布状态只读 + SEC P06 深链；驳回→新修订、UNLISTED→重新上架、DRAFT 待补全；撤回标注 MVP 关闭。

### 2.4 MKT-04 修订编辑器

![MKT-04 修订编辑器（步骤 3）](screenshots/09-mkt-listing-editor-modes.png)

- 4 步；步骤 1 来源候选（不可选置灰 + 原因）；步骤 2 visibility 枚举 TENANT/ORG_POSITION/PUBLIC、首修订不显示 rev0 diff；步骤 3 执行模式 + 只读能力上限 + automationSpec；步骤 4 提交后回执链（PUBLISH_PENDING/FAILED/UNKNOWN）。

### 2.5 MKT-05 我的授权申请

![MKT-05 我的授权申请](screenshots/10-mkt-my-grants.png)

- 申请方只读视图；统计条按 effectiveState（待审批/等待激活/激活失败/已生效/回执丢失）；表格含审批状态与 SEC 深链；顶部明确「审批/撤销/授权管理归 SEC」。

### 2.6 MKT-06 授权申请向导

![MKT-06 能力裁剪（步骤 3）](screenshots/13-mkt-grant-wizard-trim.png)

- 五步；步骤 2 业务用户仅本人岗位、管理员可代申请（SoD 提示）；步骤 3 **默认最小集 0/10**、显式勾选、capabilityDigest、不变量校验；步骤 5 预览含「提交后 → 待审批 → 等待激活 → 已生效」时间线。
- 管理员代申请（`22`）、冲突（`23`）、STALE（`24`）变体。

### 2.7 MKT-07 授权申请详情（只读）

![MKT-07 ACTIVATION_PENDING](screenshots/16-mkt-grant-detail-activation-pending.png)

- 申请方只读：绑定事实/裁剪结果/审批绑定（SEC 深链）/激活回执。
- 变体：WAITING（`15`）、ACTIVATION_FAILED（`17`，管理员可见重试激活）、RECEIPT_LOST（`18`）、PARAM_CHANGED（`19`）、ACTIVE（`20`，新版本提示）、REVOKED（`21`，终止链）。
- 明确「本页不提供审批/撤销操作」。

### 2.8 MKT-08 我的订阅

![MKT-08 我的订阅](screenshots/25-mkt-my-subs.png)

- 列表：effectiveState、活动+待审修订、Listing 已下架但仍运行的提示、暂停/终止·未生效等状态；审批深链 SEC。

### 2.9 MKT-09 订阅申请向导

![MKT-09 订阅申请（步骤 2）](screenshots/26-mkt-sub-wizard-trigger.png)

- 6 步；触发器一期 SCHEDULE/API、二期禁用；步骤 5 失败/复核策略可配置 + 人类可读时长；步骤 6 Event 能力裁剪（默认最小）+ 负责人用户（不作授权主体）+ 预览/激活预期。
- 配置（`27`）、裁剪/负责人（`28`）截图。

### 2.10 MKT-10 订阅详情（含 AUTO 只读）

![MKT-10 订阅详情（ACTIVE）](screenshots/29-mkt-sub-detail-active.png)

![MKT-10 AUTO 只读调度子区](screenshots/30-mkt-sub-detail-auto.png)

- 配置区完整展示审批载荷；修订历史活动/待审；运行时只读投影（RUN）。
- AUTO Tab：今日触发/队列/配额/池状态 + 最近调度决策 + 深链 AUTO/RUN；重试/死信/取消排队归 AUTO（G3）；标注「无手动触发（G1）」「P0 不可用（G2）」。
- 运行期仅两项允许：`trigger.enabled` 与**订阅暂停/恢复**；界面明确「订阅暂停 ≠ 任务暂停」——任务暂停已取消（H-12/C3，RUN `/pause` 409），「稍后继续」= 停止后重新运行。
- E2 双修订（`31`）、PAUSED 复核照常（`32`）、STOPPED 终止·未生效（`33`）、E1 下架继续（`34`）、激活失败（`35`）。

### 2.11 DSH-01 企业 Agent 市场

![DSH-01 企业 Agent 市场](screenshots/36-dsh-market-normal.png)

- 资源自检条（注册/证明/租户/resourceId 服务端解析）+ 筛选 + 卡片；按 executionModes 与 effectiveState 给出启动/申请/订阅入口。
- 门禁四态（`38` 未注册、`39` 暂停、`40` 证明过期）；资源 OK 但无可见条目的空态（`37`）；不提供只读目录。

### 2.12 DSH-02 条目详情

![DSH-02 条目详情](screenshots/41-dsh-listing.png)

- 未授权也可看固定版本/能力上限/风险/数据范围/适用方式；申请入口按 mode 收敛。

### 2.13 DSH-03 授权申请向导

![DSH-03 DSH 申请裁剪](screenshots/42-dsh-grant-wizard-trim.png)

- 业务用户按本人岗位申请（B1）；能力默认最小集；提交后进入「我的申请」，审批在 SEC。

### 2.14 DSH-04 我的申请

![DSH-04 我的申请](screenshots/43-dsh-requests.png)

- effectiveState 列表（待审批/等待激活/激活失败/回执丢失/驳回/已生效）；激活失败/回执丢失提示需授权管理员处理；SEC 深链。

### 2.15 DSH-05 申请详情

![DSH-05 申请详情（激活失败）](screenshots/44-dsh-request-detail-activation-failed.png)

- 只读时间线（提交→审批→激活→生效）+ 激活回执卡；业务用户无重试激活权限。

### 2.16 DSH-06 我的岗位

![DSH-06 我的岗位](screenshots/45-dsh-agents.png)

- 卡片展示组织岗位/能力/环境/有效期；S-NOENV 与即将到期提示；新版本可申请；撤销岗位灰显不可启动。

### 2.17 DSH-07 岗位详情 / 启动前校验

![DSH-07 启动前校验](screenshots/46-dsh-agent-detail.png)

- 7 项装配检查（身份/资源/Grant/版本/能力/池级部署/Release 签名+executor）；B2 启动时选单一岗位；E-01 唯一入口（`POST /sessions`，G-09 SUPERSEDED）。
- S-NOENV（`47`）启动禁用；即将到期（`48`）只提示不阻断。

### 2.18 DSH-08 自动化（只读投影）

![DSH-08 自动化](screenshots/49-dsh-automation.png)

- 订阅状态/运行历史/待复核只读；标注 AUTO/RUN 主责；修复原死链。

## 3. 视觉检查要点（供 Human 评审点二）

1. 首屏能否 3 秒内回答「哪个固定版本 / 我能否用 / 下一步做什么」。
2. 激活四态是否清楚区分「待审批 / 等待激活 / 已生效 / 失败/丢失/参数变化」。
3. 「审批/撤销在 SEC」是否表达清楚、是否还会误以为 MKT 能审批。
4. 能力裁剪默认最小集是否可理解、是否存在「默认全选」的误导。
5. S-NOENV / S-REG / 终止链是否让风险可见。
6. 状态色与既有控制台一致、是否仅颜色表达。

## 4. 资产与实现边界

- 无外部字体/图标库依赖；图标以 Unicode 符号与 CSS 绘制（✓ / ! / ✕ / ⌕ / ◌），实施时由控制台既有图标组件替换。
- 无位图资产；用户头像为首字母圆形。
- 截图仅供评审与实施对照；不得把原型 HTML/截图当作生产 UI 直接发布。实施须按 [06 Design Handoff](./06-design-handoff.md) 对接真实 API、SEC/AUTO/RUN/FLT/DELIV 边界与权限。
