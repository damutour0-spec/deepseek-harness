# Product Designer Assignment — EAAGP-004-v2 Marketplace（阶段二）

- 日期：2026-11-10
- 主责：Product Designer Agent（业务方案与 UI/UX 主责）
- 流程负责人：Manager Agent
- 输入：[Business Requirement Brief](./business-requirement-brief.md)（本目录）
- 依据：[EAAGP-HAS 设计协作规范](../../../docs/collaboration/06-DESIGN-COLLABORATION.md) §2.3、§4 阶段二、§6 UI/UX 强制要求
- 角色提示词：[Product Designer Agent](../../../docs/collaboration/prompts/PRODUCT-DESIGNER-AGENT.md)

## 1. 任务目标

把 BRB 转化为可理解、可评审、可体验的产品方案与 UI/UX 原型，覆盖：业务方案、信息架构、Wireframe、高保真 UI、可交互 Prototype、交互规格、页面状态矩阵和 Design Handoff。

## 2. 必须交付（阶段二）

| 交付物 | 内容 |
|---|---|
| Product Brief | 产品目标、业务价值、使用角色 |
| Business Flow | 业务流程与操作路径 |
| Functional Specification | 功能清单、业务规则与边界 |
| Information Architecture | 菜单、页面层级、信息结构 |
| Wireframe | 页面结构与布局 |
| High-fidelity UI | 高保真界面 |
| Interactive Prototype | 可交互原型 |
| Interaction Specification | 交互行为与状态变化 |
| UI State Matrix | 正常/空/加载/错误/无权限/冲突/stale/UNKNOWN |
| Design Handoff | 页面—数据—API 映射 |

## 3. Human 评审点（阶段二）

1. **页面结构**：功能入口是否合理、页面层级是否清晰、信息组织是否符合业务习惯、操作路径是否过长。
2. **高保真界面**：布局是否合理、信息是否清晰、视觉层次是否合适、重要操作是否容易找到。
3. **交互流程**：是否符合真实业务习惯、操作结果是否明确、异常是否有合理反馈、是否遗漏业务路径。

## 4. 关键页面（初判，待 Product Designer 细化）

- **发布方**：我的上架 / 上架草稿编辑 / 提交审核
- **审核方**：待审核队列 / 详情核对 / 通过或驳回
- **使用方**：目录（筛选/搜索/分页）/ 详情（证据/兼容/风险）/ 申请表单
- **审批人**：待审批 / 审批详情
- **安装与运行**：安装状态 / Assignment ready / 升级历史
- **审计员**：审计查询 / 敏感导出

## 5. 业务规则到 UI 的必须映射

| 业务规则 | 界面表现 |
|---|---|
| 来源未冻结/依赖不闭合/评估 stale | 创建上架时不可选或明确拒绝 |
| 隐藏条目 | 目录不显示；直接访问统一 404，不泄露 |
| 已发布内容修改 | 生成新 Revision，展示历史版本 |
| 新版本 | 需新审批，禁止静默升级 |
| 安装受理 ≠ ready | 分开展示；UNKNOWN 不显示成功 |
| 撤权/下架 | 后续动作 DENY；历史安装/审计保留 |

## 6. 边界

- 只写 `.tasks/review/EAAGP-004-v2/` 内设计材料。
- 不修改生产代码、Migration、SEC 注册表、上游共享契约、Task Order。
- 不自行批准设计基线，不给出 QA 或最终验收结论。

## 7. 退出条件

- 阶段二交付齐全且可逐步走查。
- Human 完成三个评审点并确认产品方案方向。
- 进入阶段三（Architect 技术架构）前，由 Manager 组织产品—技术联合校验准备。

## 8. 启动指令

由 Human 在独立 Product Designer 会话中启动；Manager 已准备本分工卡与 BRB。Product Designer 先读 BRB 与 EAAGP-HAS 规范，再产出阶段二交付，不直接开始编码或技术架构。
