# Deliverable Index — GW 模块 UI/UX（T4-GW）

- 文档状态：**DRAFT / PROPOSED**（设计提案；未经 Human 冻结，不构成实施授权）
- 任务：T4-GW（Tool Gateway、ToolGrant、三执行模式）
- 主责：Product Designer Agent（pd-gw 槽位）
- 边界：只做设计；未写生产代码、未 commit/push、未修改其他模块/Architect/PD 文件；本目录之外未改动。
- 依据：[T4-GW Task Order](../../../approved/T4-GW/task-order.md)、[Tool 执行模式契约](../architect/tool-execution-modes.md)、[详细方案 v3.2](../../../../docs/architecture/企业Agent平台详细方案设计-v3.2.md) §3.12/§9.6、[设计协作规范](../../../../docs/collaboration/06-DESIGN-COLLABORATION.md)

## 1. 交付清单

| # | 文件 | 内容 |
|---|---|---|
| 1 | [information-architecture.md](./information-architecture.md) | 页面清单、IA、角色、导航、信息结构、跨页数据 |
| 2 | [wireframe.md](./wireframe.md) | 6 页线框 + 状态线框 + 评审对照 |
| 3 | [high-fidelity-ui.md](./high-fidelity-ui.md) | 设计语言 + 10 张实机截图说明 + 组件/可访问性 |
| 4 | [interactive-prototype.md](./interactive-prototype.md) | 运行方式、覆盖、交互路径、证据、NOT RUN |
| 5 | [ui-state-matrix.md](./ui-state-matrix.md) | 6 页 × 正常/空/加载/错误/无权限/UNKNOWN + 冲突/降级 |
| 6 | [design-handoff.md](./design-handoff.md) | 页面—读模型—API—Action—幂等/审计映射、待确认项 |
| 7 | [screenshots.md](./screenshots.md) | 10 张截图证据、生成命令、检查结果 |
| 8 | [open-questions.md](./open-questions.md) | OQ-GW-01～10（高风险审批、健康契约、Grant 撤销、证据权限等） |
| 9 | [prototype/index.html](./prototype/index.html) | 单文件、零依赖可交互原型 |
| 10 | `assets/01-*.png` ～ `assets/10-*.png` | 10 张 1440×900 截图 |

## 2. 页面与截图

- **页面数：6**（P-GW-00 总览、P-GW-01 注册表、P-GW-02 详情/编辑器、P-GW-03 执行器健康、P-GW-04 ToolGrant、P-GW-05 证据）。
- **截图数：10**（5 个主页面 + 详情 + 空/错误/无权限/UNKNOWN）。
- 原型自检：未实现 `?selftest`；以手工走查 + 状态模拟 + 截图证据为准。JS 语法检查 PASS。

## 3. 已执行验证

| 检查 | 结果 | 证据 |
|---|---|---|
| JS 语法检查 | PASS | 会话执行记录（临时文件已清理） |
| 页面渲染/截图 | 10/10 张，1440×900 | [screenshots.md](./screenshots.md) |
| 手工视觉检查 | 无文字重叠/裁切；模式/风险/健康/证据链可读 | 截图逐张读取 |
| 状态覆盖 | 正常/空/加载/错误/无权限/UNKNOWN 均实现 | [ui-state-matrix.md](./ui-state-matrix.md)、原型状态模拟 |
| 交互走查 | 注册→校验→激活、Grant 撤销、禁用 LOCAL、UNKNOWN 诊断、导出再授权 | [interactive-prototype.md](./interactive-prototype.md) §4 |

## 4. NOT RUN（明确未执行）

- 真实 ToolRegistry/ToolGrant/本地 PEP/Gateway API 联调：NOT RUN（本任务只做设计；T4-GW 实施后另验）。
- 真实签名/验签、ToolGrant TTL 执行、参数约束执行：NOT RUN。
- 真实执行器心跳、连接器 mTLS、证据回传/对账：NOT RUN。
- 多用户并发、SEC PEP、租户隔离：NOT RUN。
- 独立 QA、Human 业务验收、E1～E3：NOT RUN。
- 移动端/无障碍专项：NOT RUN。

## 5. 开放问题（详见 open-questions.md）

- **OQ-GW-01** 高风险工具激活是否需 SEC 审批（当前仅权限+二次确认+审计）。
- **OQ-GW-02** 执行器健康数据来源/阈值/UNKNOWN 判定（P21 契约）。
- **OQ-GW-03** ToolGrant 撤销归属与是否允许后台续签。
- **OQ-GW-04** 证据原文/导出权限与留痕。
- **OQ-GW-05** ToolRegistry 与 Tool Studio/AssetVersion 编辑边界。
- **OQ-GW-06** 受管设备/专用 worker 判定与展示。
- **OQ-GW-07** 命名空间冲突/schemaDigest/并发错误展示。
- **OQ-GW-08** GATEWAY/CONNECTOR 健康指标与 SLA。
- **OQ-GW-09** 工具注册/停用/吊销审批与职责分离。
- **OQ-GW-10** 证据链缺口处置。

## 6. 关键设计结论（提案，非批准）

1. 新增「工具网关」工作区 + 5 个二级页面 + 1 个详情/编辑器。
2. **模式/风险/参数约束完整性/健康**是列表行内第一层信息；UNKNOWN 不用绿色，不按健康计算。
3. 高风险工具无参数约束或审批策略为 NEVER 时**禁止激活**；激活需校验 + 二次确认 + 审计。
4. ToolGrant 只读 + 撤销；不手工创建（由会话 READY 后签发）；UNKNOWN 表示验签/状态未确认。
5. 证据默认只展示哈希；导出/原文需再授权并审计；证据链缺口红色告警。
6. 执行器健康提供诊断抽屉；运维可“禁用 LOCAL 模式”回滚（影响确认）。

## 7. Human 评审点

1. **页面结构**：6 页是否合理、工具网关入口/层级/下钻是否清晰、注册→激活路径是否过长。
2. **高保真界面**：三模式/风险/约束/健康/证据链是否一眼可辨；高风险与 UNKNOWN 是否避免误导。
3. **交互流程**：激活/撤销/禁用 LOCAL/UNKNOWN 诊断是否符合运维习惯，异常反馈是否清楚。

## 8. 追溯

| 任务验收/契约 | 页面/文件 |
|---|---|
| AC-1 ToolGrant 短 TTL | P-GW-04、design-handoff §2.3/§3 |
| AC-2 本地工具参数约束 | P-GW-02、P-GW-05、design-handoff §2.1 |
| AC-3 GATEWAY 审计完整 | P-GW-05、design-handoff §3/§4 |
| DD-26 三模式 + ToolGrant + 本地 PEP | P-GW-01/02/03/04/05 |
| ADR-12 / tool-execution-modes | 全包 |
| 详细方案 v3.2 P20/P21/P22 | P-GW-01/02/03/05 |

> 本包不自行批准设计基线，不给出 QA/验收结论；Human 冻结后才能进入开发。
