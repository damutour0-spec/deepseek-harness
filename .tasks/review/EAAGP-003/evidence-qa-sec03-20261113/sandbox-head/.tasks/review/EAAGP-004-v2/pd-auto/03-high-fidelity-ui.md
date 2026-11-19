# AUTO 模块高保真 UI（返工版 v3）

- 文档状态：`draft-for-human-review`（按四方调和采纳决策返工；待 Human 签批）
- 模块：T4-AUTO；页面/IA 见 [01-page-inventory-and-ia.md](./01-page-inventory-and-ia.md)
- 高保真来源：可交互原型 [prototype/auto-console.html](./prototype/auto-console.html) 实机截图（Chrome Headless，1440×900）
- 截图目录：[assets/](./assets/)；证据清单：[07-screenshot-evidence.md](./07-screenshot-evidence.md)
- 返工依据：[adopted-decisions.md](../decisions/adopted-decisions.md) A2/A4/A6/G1/G2/G3/G6；[joint-check-sec-flt.md](../architect/joint-check-sec-flt.md) `CAND_*`；评审 L-1/L-2/L-4

> 所有截图均为**原型演示数据**，不代表后端事实、联调结果或验收证据。AUTO 已按 A4 删除原 P01～P09：订阅 → MKT，池 → FLT，运行/复核 → RUN；本包只保留调度队列、调度器健康、G3 操作入口和两个嵌入组件。

## 1. 设计语言与视觉规范

沿用 EAAGP 控制台视觉体系，但按评审 L-1 提升可读性：正文 13px、表格 12px、表头/标签 ≥11px。

| Token | 值 | 用途 |
|---|---|---|
| `--navy` | `#12141f` | 全局侧栏、主按钮、标题强调 |
| `--canvas` | `#f7f8f7` | 页面底色 |
| `--paper` | `#ffffff` | 卡片/表格/抽屉/弹窗容器 |
| `--line` / `--line2` | `#dfe2e5` / `#c9cdd2` | 分隔线、输入框边框 |
| `--ink` / `--muted` / `--subtle` | `#181818` / `#68707c` / `#8a919b` | 主文本/次要文本/辅助信息 |
| `--accent` | `#0f766e` | 链接、选中态、主强调 |
| 绿 / 琥珀 / 红 / 蓝 | `#047857` / `#b45309` / `#b91c1c` / `#1d4ed8` | 生效/健康、排队/降级、拒绝/死信、派发中 |
| 字体 | Inter / PingFang SC / Microsoft YaHei，正文 13px | 控制台一致 |
| 等宽 | JetBrains Mono / Consolas | dispatchKey、taskId、CAND_*、时间 |
| 圆角/阴影 | 3px / 仅抽屉和模态有阴影 | 信息密度优先 |

**视觉层次原则**

1. **状态先于装饰**：状态用“颜色 + 文本 + 符号”，不依赖颜色。
2. **派发 ≠ 执行完成**：队列只表达 dispatchKey 的派发状态；不设“成功”标签（G6），TaskRun 执行事实由 RUN 只读展示。
3. **G3 危险操作弱化但明确**：取消/重试/重放为描边或主按钮，二次确认 + 影响清单 + 审计。
4. **池只读**：池状态仅徽标 + 深链 FLT-P02，页面不出现新建/DRAINING/容量配置。
5. **降级可见**：FLT 候选不可用、调度器 DOWN、指标过旧分别用 S-PART/S-UNKNOWN/S-STALE 表达，不整页伪装成功或空数据。
6. **证据可核对**：dispatchKey、`CAND_*`、capacitySnapshot、decidedAt、审计均使用等宽/可复制形式。

## 2. 关键界面截图与说明

### 2.1 调度队列（AUTO-01）

![调度队列](assets/01-dispatch-queue.png)

- 页面只在「运行中心」；不再有 Agent 市场下的 AUTO 页面（A4）。
- 统计条 7 项：排队中 / 派发中 / 已派发 / 拒绝·跳过 / 死信 / 重复 / 已取消。**没有“成功”统计**（G6）。
- 表格列：dispatchKey → 订阅/当前 ACTIVE revision → 触发 → 派发状态/尝试 → 池（只读徽标）→ Task/RUN（深链）→ 队列/TTL → 操作。
- 池列显示 `quality-desk` + `生效中/排空中/暂停/关闭` 徽标，点击深链 FLT-P02；没有任何池写操作。
- QUEUED 记录在池 PAUSED 时显示“TTL 冻结”；池 DRAINING/CLOSED 的排队项直接 REJECTED（`EVT_POOL_DRAINING`/`EVT_POOL_CLOSED`）；超过 `maxPauseHoldMs` 拒绝 `EVT_POOL_PAUSED_TIMEOUT`。`CAND_*` 与 `EVT_POOL_*` 分开。
- 有 Task 的记录显示 RUN-02 深链与“运行中/待复核/执行失败（RUN 只读）”次要状态；**AUTO 不复制执行状态机**。
- 延迟行同时显示原派发 revision 与当前 ACTIVE revision（如 `r2 → r3`），为 G3 重试做提示。
- 底部说明 G3 使用当前 ACTIVE revision、重新候选判定、写审计。

### 2.2 排队中（AUTO-01 · QUEUED）

![排队中](assets/02-dispatch-queue-queued.png)

- QUEUED 行显示“第 3 位”“TTL 06:12”“attemptNo 0”，调度器无容量时可见，不静默丢弃。
- 池 PAUSED 的排队项显示“TTL 冻结”（`ttlPausedAt`），恢复 ACTIVE 后继续计时；超 `maxPauseHoldMs` 会拒绝（`EVT_POOL_PAUSED_TIMEOUT`）。池 DRAINING/CLOSED 的排队项直接显示 `EVT_POOL_DRAINING`/`EVT_POOL_CLOSED`。
- 订阅为 PAUSED 的记录（知识库巡检）也显示在队列中并标注“不派发，等待/取消”，避免用户误认为已派发。
- 行操作：详情 / 取消；取消只对 QUEUED 出现。

### 2.3 拒绝与跳过（AUTO-01 · REJECTED/SKIPPED）

![拒绝与跳过](assets/03-dispatch-queue-rejected.png)

- 拒绝原因直接显示错误码：`EVT_NO_CANDIDATE`、`EVT_QUEUE_TTL_EXCEEDED`；池状态拒绝显示 `EVT_POOL_DRAINING`/`EVT_POOL_CLOSED`/`EVT_POOL_PAUSED_TIMEOUT`；跳过显示 `EVT_INPUT_MISSING`；`CAND_*` 与 `EVT_POOL_*` 分开。
- DRAINING/CLOSED 记录不提供重试；PAUSED_TIMEOUT 可重试（按当前 ACTIVE revision 重新候选），但不得复用旧决策。
- `SUB_TRIGGER_REJECTED` 不在队列表（触发被拒时不生成派发记录），在调度器健康的“触发接入拒绝”中展示（L-4）。

### 2.4 死信（AUTO-01 · DEAD LETTER）

![死信](assets/04-dispatch-queue-deadletter.png)

- 死信是拒绝记录的子集，显示“死信 · 重试耗尽”标签、attemptNo 与保留期；**死信不可关闭（N12/P9）；非结果待核实可重放**，无关闭/删除入口。
- 其中 `INVOKED_RESULT_UNKNOWN` 显示“死信 · 结果待核实”，标注**永不重试/重放**，不显示重试或重放按钮；需人工核实/补偿。
- 只有非结果待核实的死信记录出现“死信重放”；重放同 dispatchKey、attemptNo+1、新 attempt(REPLAY)，保留原 eventId，使用当前 ACTIVE revision。
- 补偿类死信不在此入口（OQ-SEC-07）。

### 2.5 派发详情 · 调度决策（AUTO-03 抽屉）

![派发详情决策](assets/05-dispatch-detail-decision.png)

- 抽屉头部：dispatchKey、状态、订阅；主体分区：订阅/触发、派发队列事实、池（只读）、调度决策、执行尝试（`market_dispatch_attempt`）、执行事实（RUN）、时间线/审计。
- 执行尝试表展示 attemptNo、runKind（DISPATCH/RETRY/REPLAY）、attemptKey、实际 revision、状态、taskId；重试/重放不新建 dispatchKey，只追加 attempt。
- 调度决策卡展示 `dispatchDecision v1.1`：策略、选中资源、容量快照 9/25、候选表（`CAND_CAPACITY_FULL`、`CAND_ATTESTATION_EXPIRED`、`CAND_RUNTIME_INCOMPATIBLE`、`CAND_RESOURCE_SUSPENDED`、`CAND_HEARTBEAT_STALE`、`CAND_TAGS_MISMATCH`、`CAND_ASSIGNMENT_NOT_READY`、`CAND_ACCEPT_NEW_TASKS_FALSE`）。
- 决策卡只读；同一组件嵌入 RUN-02（AUTO-C01）。

### 2.6 派发详情 · 排队中（AUTO-03 抽屉）

![派发详情排队](assets/06-dispatch-detail-queued.png)

- QUEUED 抽屉显示位次/TTL、订阅当前 revision、池徽标、队列事实；无 Task 时不伪造执行事实。
- 有权限时显示“取消排队”；无权限/状态不允许时不给按钮并说明原因。

### 2.7 取消排队确认（AUTO-M01）

![取消排队](assets/07-modal-cancel.png)

- 明确“取消后不创建 TaskRun”，CANCELLED；如需再次执行需重新触发或使用重试/重放。
- 原因必填 + 备注 + 确认勾选；取消按钮为红描边。

### 2.8 重试确认（AUTO-M02）

![重试](assets/08-modal-retry.png)

- 顶部横幅明确“使用订阅当前 ACTIVE revision”，不得选择旧 revision。
- 显示原记录 revision → 当前 ACTIVE（原 r2 → 当前 r3）与将重新执行候选判定。
- 若订阅非 ACTIVE，则显示不可重试原因并禁用确认。
- 结果：**同 dispatchKey**、`attemptNo+1`、新建 `market_dispatch_attempt`（`runKind=RETRY`、`lineageId=subscriptionId`、当前 ACTIVE revision）+ 新 TaskRun（RUN）；原记录/尝试与证据不变。

### 2.9 死信重放确认（AUTO-M03）

![死信重放](assets/09-modal-replay.png)

- 红色横幅：重放会产生新执行，不等于原执行完成。
- 保留原 eventId / 同 dispatchKey；`attemptNo+1`、新建 `market_dispatch_attempt`（`runKind=REPLAY`）；按当前 ACTIVE revision 重新候选；由 RUN 建新 TaskRun；**死信不可关闭；非结果待核实可重放**。
- 显示死信 ID、原 eventId、重试次数、保留期。

### 2.10 调度器健康（AUTO-02）

![调度器健康](assets/10-scheduler-health.png)

- 顶部健康状态 `DEGRADED` + 告警横幅；不设“成功”指标（G6）。
- 指标：调度器状态、队列深度、排队等待 p95、调度延迟 p95（2.6s > 建议目标 2s，琥珀）、错过调度、租约重置；第二行无候选拒绝率 5.4%、配额拒绝率、重复触发率、跳过率/死信。
- 右侧实例表：sched-01 主/HEALTHY/心跳 3s/租约有效；sched-02 备/STANDBY。
- 健康告警按严重/警告/信息分级；标注“建议阈值，未实测”。

### 2.11 跨订阅队列与触发拒绝（AUTO-02 滚动）

![跨订阅与触发拒绝](assets/11-scheduler-health-cross-sub.png)

- “队列与配额（跨订阅，只读）”：订阅当前 revision、队列深度、配额使用、拒绝率、告警；深链 MKT-10，不做编辑。
- “触发接入拒绝”表：`SUB_TRIGGER_REJECTED`（子原因 `SUBSCRIPTION_NOT_ACTIVE`/`TRIGGER_DISABLED`/`RATE_LIMITED`）与 P0 的 `SUB_PRIORITY_NOT_ALLOWED`（子原因 `PHASE1_P0_DISABLED`）；不使用其他 P0 变体（L-4/AUTO-R3）。
- 调度延迟趋势为示意，标注超过建议目标；不宣称实测达标。

### 2.12 调度器 DEGRADED（AUTO-02）

![调度器降级](assets/12-scheduler-health-degraded.png)

- 通过状态模拟切换到 DEGRADED 的截图；横幅说明调度延迟/拒绝率超过建议阈值。
- 队列仍可读，但 G3 操作后应观察健康页；不把降级显示为正常。

### 2.13 嵌入组件 · 调度决策卡（AUTO-C01，宿主 RUN-02）

![调度决策卡](assets/13-component-run-dispatch-card.png)

- 组件预览明确标注“宿主 RUN-02、本包只交付组件规格”。
- 只读展示 dispatchKey/策略/池/容量快照/候选（`CAND_*`）/选中/decidedAt；提供“在调度队列中查看”深链。
- 嵌入边界：AUTO 权限不足时卡片显示无权，RUN 页面其余内容不受影响（部分降级）。

### 2.14 嵌入组件 · 订阅调度运行态子区（AUTO-C02，宿主 MKT-10）

![订阅调度子区](assets/14-component-subscription-subarea.png)

- 只读展示当前 ACTIVE revision、队列深度、配额使用、最近派发、最近 24h 派发/拒绝/死信/取消；不设单一完成聚合标签。
- 明确“调度/配额参数属于审批载荷，修改走 MKT 新 revision 并重新审批”；AUTO 不提供编辑。
- 深链 AUTO-01；AUTO 不可用时显示“调度数据不可用”，不阻断 MKT 订阅配置（部分降级）。

### 2.15 空 / 加载 / 错误 / 无权限

![空数据](assets/15-state-empty.png)

- 空队列：虚线容器 + 解释“空数据不代表读取失败” + 查看全部。

![加载中](assets/16-state-loading.png)

- 骨架与最终布局一致；不显示 0 条或旧值。

![读取失败](assets/17-state-error.png)

- 错误面板：错误码 + requestId + 重试/复制；空数据不会显示为 0 条。

![无权限](assets/18-state-denied.png)

- 受限角色 403：缺少 `mkt.automation.dispatch.read`；不暴露派发记录/订阅存在性。

### 2.16 部分降级 / STALE / UNKNOWN / 能力不支持

![部分降级](assets/19-state-partial.png)

- FLT 候选接口不可用：队列与历史可读；重试/重放禁用（无法重新候选），取消排队仍可用（不依赖候选）。

![STALE](assets/20-state-stale.png)

- 指标/状态过旧：琥珀横幅 + 最后观测；G3 操作禁用，禁止用旧状态操作。

![调度器 DOWN / UNKNOWN](assets/21-state-unknown-down.png)

- 调度器不可达：红色横幅，队列只读、G3 禁用；不显示绿色健康，不盲重试。

![能力不支持](assets/22-state-capability.png)

- 死信重放能力未开通：横幅 + 按钮禁用 + 原因；死信记录仍只读可查。

### 2.17 原型自检

![自检](assets/23-selftest.png)

- 22/22 PASS：G3 取消/重试/重放（同 dispatchKey + attemptNo+1 + 新 attempt）、当前 ACTIVE revision、`CAND_*`、`EVT_POOL_*`、P0 错误码、死信不可关闭、池只读、无手动触发/P0 等前端模型。
- **不是**后端联调、压测或验收证据；未执行项见 [07-screenshot-evidence.md](./07-screenshot-evidence.md) §6。

## 3. 关键组件规范

| 组件 | 规格 | 使用位置 |
|---|---|---|
| 状态 Pill | 21px 高、圆点+文本+语义色；文字可独立理解 | 全部 |
| 统计块 | 11px 标签 + 18px 等宽值；队列 7 项、健康 6+4 项 | AUTO-01/02 |
| 数据表 | 11px 表头 / 12px 正文；不隐藏状态/CAND_* 列 | AUTO-01/02 |
| 抽屉 | 720px 右侧滑出；头部状态+操作，主体分区，底部关闭 | AUTO-03 |
| 决策卡 | 策略/选中/容量快照 + 候选表 + CAND_* + decidedAt | AUTO-03 / AUTO-C01 |
| 池徽标 | 只读状态 + 深链 FLT-P02；无池操作 | AUTO-01/03/C02 |
| 危险确认弹窗 | 标题+影响清单+原因/备注+确认勾选+取消/确认 | M01/M02/M03 |
| 空/错误/无权限/降级面板 | 图形+标题+解释+恢复动作+requestId | 全部 |
| 演示条（仅原型） | 步骤/状态模拟/自检；生产不出现 | 原型 |

## 4. 可访问性与可读性（评审 L-1 修正）

- 正文 13px、表格 12px、表头/标签 11px；不再使用 8.8～9px 的关键文字。
- 状态不只靠颜色：文本 + 圆点 + 语义色；CAND_* 同时给原因码。
- 长 dispatchKey/taskId 等宽可复制；表格横向滚动不隐藏状态列。
- 危险操作二次确认；禁用按钮同区域给原因。
- 错误面板包含错误码/requestId/恢复动作，不暴露堆栈。

## 5. 响应式

| 宽度 | 行为 |
|---|---|
| ≥1440px | 全局侧栏 224 + 工作区导航 182 + 内容；抽屉 720px |
| 1180–1439px | 统计 7→4 列；表格横向滚动；抽屉全宽 |
| 1024–1179px | 工作区导航收为下拉；不隐藏状态/CAND_* |
| <1024px | 桌面优先，不做完整移动适配 |

## 6. 与旧版 AUTO 包的关系（A4 回写）

| 旧交付 | 返工后 |
|---|---|
| AUTO-P01～P03 订阅页 | 删除，归 MKT-09/10/11；AUTO 只提供 AUTO-C02 子区 |
| AUTO-P04/P05 + M04 池页/写操作 | 删除，归 FLT-P01/P02；AUTO 只提供 C03 池状态徽标/深链 |
| AUTO-P06～P09 运行/复核页 | 删除，归 RUN-01～04；AUTO 只提供 C01 调度决策卡 |
| AUTO-M01/M02/M03/M05 | 删除（M03 手动触发按 G1 一期不开放）；新 M01/M02/M03 仅指 G3 取消/重试/死信重放 |
| 新增 | AUTO-01 调度队列、AUTO-02 调度器健康、AUTO-03 抽屉、M01/M02/M03 G3 操作、C01/C02/C03 组件 |
| 容量“总槽位/跨池求和” | 删除；池容量口径归 FLT，AUTO 只显示池状态徽标 |
| 旧错误码 | 已对齐为 `SUB_TRIGGER_REJECTED` / `CAND_*`（L-4） |
| “成功”标签/统计 | 删除；队列只表达派发状态，执行完成/复核/投递在 RUN/MKT（G6） |

## 7. 评审提示（Human 评审点二）

1. 队列表格的信息密度与列顺序是否适合值班快速定位“排不上/没派发/死信”？
2. 派发详情抽屉的“决策卡 + 池徽标 + RUN 深链”是否足够解释一次派发？
3. G3 三个操作的确认弹窗是否把“使用当前 revision、重新候选、新 TaskRun、审计”说清楚？
4. 调度器健康的指标/告警是否覆盖值班需要？是否缺少关键指标（如候选接口延迟）？
5. 两个嵌入组件在宿主中的边界是否清楚，是否会造成 MKT/RUN 重复展示？
6. 13px 正文字号与 1440×900 信息量是否平衡；是否有截断/难读处？

## 8. NOT RUN / 边界

- **NOT RUN**：未联调 API；未验证真实调度/重试/重放/候选判定；未压测；未做跨浏览器/移动端验证。
- 容量/延迟为建议目标，未实测；截图为演示数据。
- 本高保真未经 Human 签批，不构成冻结设计基线。




