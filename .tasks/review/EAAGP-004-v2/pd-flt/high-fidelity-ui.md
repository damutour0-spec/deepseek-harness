# High-fidelity UI — FLT 模块

- 文档状态：`proposed`（待 Human 评审点二）
- 高保真来源：可交互原型 [`prototype/flt-prototype.html`](./prototype/flt-prototype.html) 的实机截图（Edge Headless，1440×900）
- 截图目录：[`assets/`](./assets/)；逐图证据见 [screenshot-evidence](./screenshot-evidence.md)
- 上游：[Wireframe](./wireframe.md)、[Information Architecture](./information-architecture.md)
- **2026-11-12 二轮定点返工（FLT-R1～R5）**：P06/P08 拆分 `SECURITY_FAILURE`（立即终止）/ `TIMELINESS_EXPIRY`（只阻断新任务 + Lease TTL）；P08 吊销改 **202 REQUESTED**（事件号 + SEC 双人复核/SoD + break-glass 24h）；P01/P02/P09 补 P11 排队语义；P06 补 `sessionLeases[]` 只读交叉校验；P06/P07 标注信任根归 SEC。重渲染 12 张。

## 1. 设计语言与视觉规范

复用 EAAGP 治理控制台既有视觉体系（`console/src/App.css` CSS 变量与信息密度），保证 FLT 是控制台的一部分而非外挂页面。

| Token | 值 | 用途 |
|---|---|---|
| `--navy` | `#12141f` | 全局侧栏、主按钮、标题强调 |
| `--canvas` | `#f7f8f7` | 页面底色 |
| `--paper` | `#ffffff` | 卡片/表格/表单容器 |
| `--line` / `--line2` | `#dfe2e5` / `#c9cdd2` | 分隔线、输入框边框 |
| `--ink` / `--muted` / `--subtle` | `#181818` / `#68707c` / `#8a919b` | 主/次/辅助文本 |
| `--accent` | `#0f766e` | 选中态、链接、主强调 |
| 语义色 | 绿 `#047857` / 琥珀 `#b45309` / 红 `#b91c1c` / 蓝 `#1d4ed8` | 正常/通过、临期/UNKNOWN、过期/拒绝、处理中 |
| 字体 | Inter / PingFang SC / Microsoft YaHei，13px 基准 | 与控制台一致 |
| 等宽 | JetBrains Mono / Consolas | ID、digest、challenge、requestId、时间 |
| 圆角/阴影 | 3px / 仅弹窗与悬浮面板轻阴影 | 信息密度优先 |

**视觉层次原则**

1. **状态先于装饰**：颜色 + 文本 + 符号三重编码，不依赖颜色（REQ-UI-006）。
2. **证据只读但显眼**：digest/challenge 用等宽小字 + 浅色底，始终与对象 ID 成对。
3. **主操作唯一**：每页只有一个深色主按钮（新建执行池 / 编辑执行池 / 立即复证 / 注册 DSH 资源）。
4. **危险操作弱化但明确**：暂停/吊销/关闭为红色描边按钮，二次确认列出级联影响。
5. **UNKNOWN 不用绿色**：琥珀 + 文本 `UNKNOWN`；stale 用琥珀横幅 + `STALE/临期` 标签；错误用红色面板 + requestId。

## 2. 关键界面截图与说明

### 2.1 执行池列表（FLT-P01，正常）

![执行池列表](./assets/01-pools.png)

- 顶部四个统计块回答“有多少池 / 多少成员 / 可派发（逐池）/ 多少告警”；**可派发按池分别展示、不合计**。
- 表格列顺序：池 → 租户 → 标签 → 状态 → 成员/可调度 → **可派发 / 逻辑上限** → 排队 → **成员理论槽位（共享）** → 健康。页脚注明 B4 三层公式与“跨池不可相加”。
- 池 ID/revision 作为第二行等宽小字，便于与订阅/审计对账；行可点击进入详情。
- 页脚固定声明池生命周期与成员判定口径，减少“为什么成员数变了”的歧义。

### 2.2 空状态（FLT-P01，空）

![执行池空状态](./assets/02-pools-empty.png)

- 空状态用虚线容器 + 图形 + 标题 + 解释 + 下一步，**不显示为“0 个池”指标**，避免误判故障。
- 明确“创建前先完成 DSH 资源注册与 attestation”，把依赖关系前置说明。

### 2.3 加载状态（FLT-P01，加载）

![执行池加载](./assets/03-pools-loading.png)

- 统计块与表格行均为骨架屏，布局与最终一致，避免加载后跳动；按钮禁用并显示“读取中…”。

### 2.4 执行池详情（FLT-P02，概览）

![执行池详情](./assets/04-pool-detail.png)

- 标题行同时给出池名、ID、状态 pill；操作区「候选与匹配 / 暂停 / 排空 / 编辑执行池」按能力与状态出现。
- 容量卡四格：**可派发（dispatchableNow）**、本池运行/逻辑上限、排队/队列上限、**成员理论槽位（共享）**；公式与 asOf 同时展示。
- 成员摘要行显示 `slots / 全局运行 / 会话预留 / freeGlobal`，并标记“可调度/不可调度”（member 与 eligible 分层）。
- 右栏依次是状态与生命周期、调度输入口径、证明门禁，帮助运维理解“容量不是 ready 证据”。

### 2.5 排空中 + 成员健康 stale（FLT-P02，DRAINING）

![执行池排空中](./assets/05-pool-detail-draining.png)

- 状态 `DRAINING 排空中` 与顶部琥珀横幅「成员健康数据过期，容量为最后已知值」并存，不互相掩盖。
- 排空中不展示「排空」按钮（避免重复操作），只保留编辑与候选查看。

### 2.6 池成员与候选匹配（FLT-P03，全部）

![池成员候选](./assets/06-pool-members.png)

- 顶部成员数/候选检查数 + 过滤按钮（全部/仅成员/仅被排除）；每个资源一行，判定列同时展示 MEMBER 或失败原因码。
- 兼容矩阵表把“池要求 vs 4 个资源”逐行对照，直接证明“兼容 ≠ 可用”（node-06 兼容全满足但 SUSPENDED）。

### 2.7 仅被排除（FLT-P03，排除视图）

![池成员排除](./assets/07-pool-members-excluded.png)

- 被排除资源不隐藏，原因码用红色 tag：`ATTESTATION`、`RUNTIME`、`HEALTH`、`REGISTERED`、`TAGS`、`TENANT`。
- 资源 ID 与租户等关键字段等宽/不换行，便于复制给现场排障。

### 2.8 新建执行池（FLT-P04，步骤 1）

![新建执行池](./assets/08-pool-wizard.png)

- 六步步骤条常驻，已完成步骤标 ✓；用户始终知道当前步与剩余步。
- 显式说明“池是逻辑容量单元，不绑定单客户端”；池 ID 创建后不可修改。

### 2.9 预检与提交（FLT-P04，步骤 6）

![执行池预检](./assets/09-pool-preview.png)

- 提交前列出预检项：标签合法性、ID 唯一性、策略合法性为 ✓；无候选资源、上限高于成员可供为 ⚠ 且解释“可能排队/不会超卖”。
- 必须勾选「我已知悉容量告警」才启用主按钮，避免误建“空池”后无人处理。

### 2.10 DSH 资源列表（FLT-P05，正常）

![DSH 资源列表](./assets/10-resources.png)

- 统计块把四类事实拆开：可见资源、门禁可用、证明临期/过期、不可达/drift。
- 表格同时展示注册状态、证明剩余、健康、容量、接单；`接单=否` 不隐藏，便于解释“为什么没被调度”。
- 页脚固定声明 `registered ≠ ready ≠ 可接单`。

### 2.11 未注册/不可见（FLT-P05，空 + 门禁）

![DSH 资源空态](./assets/11-resources-gate-empty.png)

- 空态明确“这不等于资源不存在”：未注册/未完成 attestation 的资源不会出现在管理面列表与市场目录（PR-28）。
- 不显示隐藏资源数量；不使用 404 解释性信息。

### 2.12 资源详情（FLT-P06，正常）

![资源详情](./assets/12-resource-detail.png)

- 顶部身份条：名称、resourceId、注册状态、健康、租户、运行时版本。
- 身份条下方新增「匹配的池（动态派生·不物化）」反查条：列出当前命中该资源选择器的池（可点击进入候选）；未命中时说明“未被任何池选择器命中”，并强调不构成调度承诺（还需 Assignment ready + 容量）。
- 注册与证明证据卡展示 digest/challenge/有效期/证书指纹/节点密钥 ID；复证历史三行可追溯。
- 右栏门禁判定 5 条逐项 ✓；操作区复证/轮换/暂停/吊销；最右身份与租户绑定、接单条件。

### 2.13 时效性过期（FLT-P06，B7 三分法）

![时效性过期](./assets/13-resource-attestation-expired.png)

- 横幅明确 `TIMELINESS_EXPIRY`：只阻断新任务、**不主动终止运行中**，按 Lease TTL（默认 300s）到期 fail-closed；复证成功自动恢复。
- 证明分类、信任根（SEC 签发/登记）、`sessionLeases[]` 交叉校验、复证历史同屏；安全失败示例见 REVOKED/INVALID（立即终止、revocationEpoch+1）。

### 2.14 心跳中断（FLT-P06，UNREACHABLE）

![资源不可达](./assets/14-resource-unreachable.png)

- 琥珀横幅说明最后心跳与阈值（>3×15s）、容量为最后已知值、不接新任务；drift 同时可见。
- 此状态与“证明过期”分开表达，避免把“失联”误判为“证书问题”。

### 2.15 资源注册（FLT-P07，步骤 1）

![资源注册](./assets/15-register-step1.png)

- 注册前先创建一次性 enrollment token（掩码展示，不显示明文）；右侧说明节点侧执行顺序与安全边界。
- 明确 token 不是资源身份、不是长期凭据。

### 2.16 挑战失败（FLT-P07，401）

![注册挑战失败](./assets/16-register-challenge-error.png)

- 失败不进入下一步：`401 SHR_CHALLENGE_EXPIRED` + requestId；按钮变为「重新获取 challenge」。
- 右栏固定“校验顺序 1～7”和“失败语义 fail-closed”，帮助理解不会产生半成品证明。

### 2.17 生命周期与证明（FLT-P08，B7/B8）

![资源生命周期](./assets/17-lifecycle.png)

- 证明分类 VALID/TIMELINESS/SECURITY、TTL、心跳/sessionLease 交叉校验并列；吊销申请卡展示 202 REQUESTED、事件号、SoD、break-glass。
- 危险操作区“发起吊销请求（202）”不再直接吊销；级联影响与生命周期时间线同时可见。

### 2.18 吊销申请（FLT-P08，B8）

![吊销申请](./assets/18-lifecycle-revoke-confirm.png)

- 提交后返回 **202 REQUESTED**，资源保持原状态；`securityIncidentId` 必填、原因类别、break-glass 勾选、SoD 提示。
- 审批通过（SEC 双人复核，申请人≠审批人）后才 REVOKED + 级联；break-glass 24h 内补复核，未补 → `BREAK_GLASS_REVIEW_PENDING`。

### 2.19 舰队健康（FLT-P09，正常）

![舰队健康](./assets/19-health.png)

- 四条独立事实的统计 + 池容量/排队表 + 资源健康明细 + 活跃告警；容量不足用红色条与“容量告警”pill。
- 告警按严重度排序，每条给出处置方向；点击资源行下钻详情。

### 2.20 无容量（FLT-P09）

![无容量告警](./assets/20-health-no-capacity.png)

- 红色横幅 `EVT_NO_CAPACITY`（503/202）：新任务排队，TTL 到期拒绝并告警，不静默丢弃（PR-29 / EP-INV-05）。
- 池行显示 24/24 满、排队 11、红色容量条；一期不自动扩缩容（OQ-34）。

### 2.21 资源门禁与拒绝审计（FLT-P10）

![资源门禁](./assets/21-gate-denied-events.png)

- 门禁判定链 5 步 + 未注册资源访问市场的两种响应（200 空列表 / 403 原因码），即 AC-1 的界面证据。
- 事件表含时间、资源、当时状态、请求、判定、原因/响应、requestId 与审计引用；底部错误码表、禁止的回退路径、跨模块边界。

### 2.22 无权限（任一页面）

![403 无权限](./assets/22-denied-403.png)

- 整页 403：显示缺少的能力名，不渲染池/资源数量或名称，避免泄露舰队结构。
- 提供“以平台运维身份查看（演示）”仅原型可用；生产应走申请授权流程。

### 2.23 读取失败（FLT-P01）

![读取失败](./assets/23-error.png)

- 错误面板：错误码 + 业务解释 + requestId + 重试/返回；明确“失败不会被当作 0 条/空数据”。

### 2.24 原型自检

![原型自检](./assets/24-selftest.png)

- 22 条断言实时计算并展示 PASS/FAIL；顶部明确“原型逻辑自检，不是后端/验收证据”。
- 该页仅评审工具，不进入生产。

### 2.25 合规声明（P06，H-F 采纳 informational）

![合规声明](./assets/25-resource-compliance.png)

- 资源头同时显示 `合规 informational` 标签；合规 Tab 标题与每行“门禁作用”均标 `informational`。
- 明确“不是主身份、不是硬门禁”；若未来升级硬门禁需 ADR 变更并显示“硬门禁”标记（H-F 已定保持 informational）。

### 2.26 工具事件与节点容量（TC-FLT-01/02）

![工具事件](./assets/26-resource-tool-events.png)

- 最后工具状态三态：`NOT_INVOKED`（无 STARTED）/ `INVOKED_RESULT_UNKNOWN`（有 STARTED 无 FINISHED，强杀/失联）/ `COMPLETED/FAILED`（有 FINISHED+resultCode）；强杀后不默认成功。
- 事件列表 append-only（链式哈希、eventId 幂等）；节点容量按 **300MB/任务、16 并发≈4.8GB**；取消/终止请求显示服务身份（service.sec/flt）与 `SAFETY_POLICY`，人工仅 `MANUAL/SAFETY_POLICY`。

## 3. 关键组件规范

| 组件 | 规格 | 使用位置 |
|---|---|---|
| 状态 Pill | 20px 高、圆点 + 文本、语义色背景；文本可独立理解 | 全部页面 |
| 容量指标 | **可派发 `dispatchableNow`**（主数字）+ 逻辑上限/运行/排队 + **成员理论槽位（共享）**；标 asOf/STALE | P01/P02/P09 |
| 判定 Chip | `member` / `eligible` 双层；候选原因 `CAND_*`（门禁才用 `SHR_*`） | P03 |
| Digest 行 | 等宽 9.5px + 浅底，与对象 ID 成对，长值省略带 `title` | P06/P02/P08 |
| 证据清单 | ✓ / ✕ / ! + 标题 + 明细；明细块级换行，不拼接 | P06 门禁、P04 预检 |
| 危险确认弹窗 | 标题 + 影响列表 + 必填原因 + （吊销）输入 ID 确认 | P02/P06/P08 |
| 空/错误/无权限面板 | 图形 + 标题 + 解释 + 恢复动作；错误附 requestId | 全部页面 |
| 统计块 | label + 数值 + 口径说明；未知显示 UNKNOWN 不显示 0 | P01/P05/P09 |

## 4. 可访问性与可读性

- 文本对比度满足常规正文可读；状态不只用颜色（文本 + 符号 + 颜色）。
- 交互控件最小高度 25–32px；按钮、Tab、表格行可键盘聚焦（原型保留原生 `button/input/select/textarea`）。
- 长 ID/digest 使用等宽字体，省略时保留 `title` 全值；避免信息不可核对。
- 表格在窄屏允许横向滚动，不隐藏状态/风险列。
- 按钮禁用时同时给原因（无权限/状态不允许），不依赖 tooltip 单独传达。
- 危险操作需二次确认；吊销要求输入 resourceId。

## 5. 响应式

| 宽度 | 行为 |
|---|---|
| ≥1440px | 完整：全局侧栏 + 工作区导航 + 内容（详情含右栏） |
| 1180–1439px | 详情右栏移到主列下方；统计 4→2 列 |
| 1024–1179px | 工作区导航收起为下拉；表格横向滚动 |
| <1024px | 原型按桌面优先未做完整适配；真实实施需按控制台响应式规范另行验收（`NOT RUN`） |

## 6. 评审提示

- 重点看：池列表的容量/排队表达、候选页的排除原因、资源详情的门禁判定与证明证据、注册失败反馈、吊销影响清单、健康页的无容量告警。
- 26 张截图均可用 [screenshot-evidence §2](./screenshot-evidence.md) 的命令重新生成；`?shot=<slug>` 与文件名一致。
- 本页所有结论均为 `proposed`，未经 Human 确认，不得作为开发验收依据。
