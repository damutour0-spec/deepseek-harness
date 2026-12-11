# GW 模块高保真 UI（Tool Gateway UI/UX）

- 文档状态：**DRAFT / PROPOSED**（未经 Human 冻结）
- 上游：[Wireframe](./wireframe.md)、[页面清单与 IA](./information-architecture.md)
- 高保真来源：可交互原型 [prototype/index.html](./prototype/index.html) 的实机截图（Chromium/Edge Headless，1440×900；演示数据，不代表后端事实）
- 截图目录：`assets/`（10 张，均由原型实际渲染，不是手绘概念图）

## 1. 设计语言

复用 EAAGP 控制台视觉体系（navy 侧栏、浅色内容区、等宽 ID/digest、紧凑表格），GW 只新增少量治理组件。

| Token | 值 | 用途 |
|---|---|---|
| `--navy` | `#12141f` | 侧栏、主按钮 |
| `--canvas` / `--paper` | `#f7f8f7` / `#fff` | 页面/卡片 |
| `--line` | `#dfe2e5` | 1px 分隔线 |
| `--accent` | `#0f766e` | 链接、选中、上下文 |
| 模式色 | GATEWAY 蓝 / LOCAL 紫 / CONNECTOR 青绿 | 快速识别执行路径 |
| 风险色 | HIGH 红 / MEDIUM 琥珀 / LOW 绿 | 风险分级 |
| 健康色 | HEALTHY 绿 / DEGRADED 琥珀 / UNKNOWN 琥珀 / UNREACHABLE 红 | 不把 UNKNOWN 当健康 |
| 字体 | Inter/PingFang 13px；等宽 JetBrains Mono/Consolas | 与控制台一致 |

**视觉原则**

1. 三模式、风险、约束完整性是行内第一层信息；描述与所有者其次。
2. `UNKNOWN` 用 Amber + 文本，绝不用绿色；`ACTIVE/HEALTHY` 才用绿色。
3. 高风险操作（激活 HIGH 工具、撤销 Grant、禁用 LOCAL）使用描边红按钮 + 影响范围弹窗。
4. digest/哈希默认短摘要 + 可复制/悬浮；敏感原文默认遮罩。
5. 每个页面只有一个深色主按钮（注册工具/激活/撤销/导出）。

## 2. 截图与说明

### 2.1 工具网关总览（P-GW-00）

![工具网关总览](assets/01-overview.png)

- 5 个指标：工具总数（模式分布）、高风险工具、执行器健康、活跃 Grant、待回传证据。
- “需要关注”按风险排序：高风险无约束、LOCAL 执行器 UNKNOWN、Grant 验签待确认、证据待补传；每项可直接下钻。
- 模式分布与最近变更帮助判断“哪些路径可能受影响”；右下“数据边界”说明 UNKNOWN 不按健康计算。
- 健康分 4/8：HEALTHY 4、DEGRADED 2、UNKNOWN 1、UNREACHABLE 1；**不把 UNKNOWN 计入健康**。

### 2.2 工具注册表（P-GW-01）

![工具注册表](assets/02-registry.png)

- 行内第一眼可见：工具/版本 → 模式 → 风险 → 执行器/连接器 → 参数约束完整/缺失 → 状态。
- `tool.device.control v0.3.0`（LOCAL/HIGH）显示“参数约束缺失 + DRAFT”，与“高风险不可激活”一致。
- 高风险工具用红色“高风险”，不只靠颜色；模式用固定色标签 + 文本。
- 搜索/模式/风险/状态筛选与计数；空/错误/无权状态见 §2.7～§2.9。

### 2.3 工具详情与注册编辑器（P-GW-02）

![工具详情与编辑器](assets/03-tool-detail.png)

- 首屏显示 `toolId/version/runtimeToolName/owner/schemaDigest` 与状态、风险、模式。
- “执行与约束”Tab 将模式、执行器、参数约束、补偿/离线/审批放在同一决策面板；LOCAL 约束缺失时明确“不能激活”。
- “补全最小约束（演示）”用于展示从 DRAFT 到可校验的交互；真实实现应引导逐项配置。
- 右侧“本地 PEP 校验点”解释运行时校验，避免用户误以为界面校验就是全部。

### 2.4 执行器与连接器健康（P-GW-03）

![执行器与连接器健康](assets/04-executors.png)

- 顶部 4 状态计数：HEALTHY 4 / DEGRADED 2 / UNKNOWN 1 / UNREACHABLE 1。
- 表格展示执行器/连接器 → 类型 → 版本/digest → 关联资源 → 已加载工具 → 心跳 → 容量 → 状态。
- `executor.device-worker`：心跳 4m12s、版本低于工具要求 3.0.1 → UNKNOWN；行内直接说明影响。
- 诊断抽屉包含最后心跳、版本、影响、重试心跳与“禁用 LOCAL 模式”（运维，二次确认）。

### 2.5 ToolGrant 监视（P-GW-04）

![ToolGrant 监视](assets/05-grants.png)

- 展示 Grant → 会话/任务 → 工具/版本 → 模式 → 资源 → 数据范围 → 次数 → 到期 → 状态 → 操作。
- ACTIVE 显示剩余 TTL 与 `used/max`；EXPIRED/REVOKED 灰/红；UNKNOWN 行显示“验签待确认”，不显示 ACTIVE。
- 撤销仅在安全管理员身份显示；二次确认说明“后续 DENY、revocationEpoch+1、运行中按终止策略”。

### 2.6 调用证据与审计（P-GW-05）

![调用证据与审计](assets/06-evidence.png)

- 决策列区分 ALLOW/DENY/TIMEOUT；DENY 显示原因码（如 `TOOL_PARAM_DENIED`、`TOOL_GRANT_INVALID`）。
- 参数/结果哈希、副作用、证据链连续性、回传状态同屏；`待补传` 用 Amber，不显示为成功。
- 导出需再授权；默认只导出哈希，不导出敏感原文。

### 2.7 空状态（工具注册表，S-E）

![空状态](assets/07-registry-empty.png)

- 文案明确“空数据与读取失败不同”，提供清空筛选；不显示为 0 条错误，也不泄露无权对象。

### 2.8 错误状态（S-X）

![错误状态](assets/08-registry-error.png)

- 错误码 `TOOL_GATEWAY_UNAVAILABLE` + 业务解释 + requestId + 重试；不把失败显示为 0 个工具。

### 2.9 无权限（S-D）

![无权限](assets/09-denied.png)

- 访客身份进入工具网关 → 403；说明缺少 `mkt.tool.read` / `mkt.tool.manage`；不显示工具/执行器/Grant 详情。
- 菜单隐藏不是授权；深链由 PEP 判定。

### 2.10 UNKNOWN（执行器健康，S-U）

![UNKNOWN 状态](assets/10-executors-unknown.png)

- 顶部横幅说明“2 个执行器/连接器心跳或状态未知”；健康度不按 HEALTHY 计算。
- UNKNOWN/UNREACHABLE 行保留最后心跳/错误；依赖工具在会话装载中 fail-closed，不静默回退版本。

## 3. 关键组件规范

| 组件 | 规格 | 使用 |
|---|---|---|
| 模式标签 | 9px mono 全称 + 色底；GATEWAY 蓝 / LOCAL 紫 / CONNECTOR 青绿 | 列表/详情/健康/Grant/证据 |
| 风险标签 | HIGH=红“高风险”、MEDIUM=琥珀“中风险”、LOW=绿“低风险” | 列表/详情 |
| 约束完整性 | 完整=绿；缺失=红；点击/悬浮展示缺哪项 | 列表/详情 |
| 健康标签 | HEALTHY 绿 / DEGRADED 琥珀 / UNKNOWN 琥珀 / UNREACHABLE 红 | 总览/健康 |
| TTL/次数 | `used/max` + 剩余 TTL；到期灰/红 | Grant |
| 证据链 | ✓ 连续 / ✕ 缺口；缺口红色告警 | 证据 |
| 影响确认弹窗 | 标题 + 影响列表 + 取消/确认（危险红） | 激活 HIGH/撤销/禁用 LOCAL |

## 4. 可访问性与可读性

- 状态不只靠颜色：文本 + 色 + 符号；风险/模式都有全称。
- 表格行点击区、按钮 ≥26px；筛选项可用键盘。
- 长 digest 用省略 + 悬浮完整值/复制；不截断关键 ID。
- 错误面板提供 requestId；危险操作有影响说明。
- 窄屏表格横向滚动，不隐藏状态/风险列。

## 5. 响应式

| 宽度 | 行为 |
|---|---|
| ≥1440px | 三栏 + 右侧摘要/抽屉 |
| 1280–1439px | 详情右侧栏下移；表格保持密度 |
| 1024–1279px | 工作区导航收起为下拉；表格横向滚动 |
| <1024px | 桌面优先，不做完整适配；实施按控制台规范补 |

## 6. Human 评审点对照

| 评审点 | 本设计回应 |
|---|---|
| 页面结构 | 新增「工具网关」工作区 + 5 页；注册表→详情→执行器/Grant/证据可下钻 |
| 高保真界面 | 模式/风险/约束/健康/证据链一眼可辨；高风险与 UNKNOWN 不用绿色误导 |
| 交互流程 | 注册→校验→激活（高风险二次确认）、Grant 撤销、禁用 LOCAL、UNKNOWN 诊断、导出再授权 |

## 7. 已知限制

- 截图为演示数据，不代表真实工具/执行器/Grant/证据。
- 原型未实现真实审批流、签名验签、心跳、证据回传；见 [interactive-prototype](./interactive-prototype.md) §5。
- 未做移动端/窄屏完整验收；未做无障碍专项测试。
