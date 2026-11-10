# 架构与方案设计协作规范（EAAGP-HAS V1.2）

- 文档状态：项目协作基线（设计协作专项）
- 适用范围：EAAGP 项目的新功能设计、业务流程设计、UI/UX 设计、系统架构设计、模块改造及跨模块技术方案
- 上游规范：[协作开发规范](./01-COLLABORATION-STANDARD.md)、[Agent 角色定义](./02-AGENT-ROLE-DEFINITION.md)
- 核心模式：Human 业务决策 → Manager 流程组织 → Product Designer 产品与 UI/UX 设计 → Architect 技术架构 → 联合校验 → Human 确认 → 设计基线冻结 → Manager 拆解开发任务

## 1. 设计协作目标与组织

本规范用于明确业务需求、产品方案、UI/UX 设计和技术架构设计的协作方式，确保业务需求在进入开发前被充分理解、转化为可体验可验证的产品方案，并保证产品方案与技术架构相互匹配。

```text
Human（业务与体验决策）
└── Manager Agent（设计流程负责人）
    ├── Product Designer Agent（业务方案与 UI/UX 主责）
    ├── Architect Agent（技术架构与详细设计）
    ├── Developer Agent（技术实现，参与可行性）
    └── QA / Reviewer Agent（独立验证，参与可测试性）
```

核心理念：Human 决定做什么、为什么做以及最终体验是否正确；Agent 负责把业务需求转化为可实施、可验证的产品与技术方案。

## 2. 角色职责

### 2.1 Human

业务决策者与产品体验决策者：提出业务目标与使用场景；说明业务流程、规则和习惯；确认产品功能解决真实问题；评审页面结构与交互原型；确认关键业务规则与异常处理；对产品取舍和业务影响作决策；最终业务体验验收。

Human 不承担数据库设计、API 技术设计、模块拆分、框架选择和实现细节审查。Agent 必须把技术问题转化为业务影响、成本、风险和可选方案，不得直接要求 Human 在不了解背景的情况下审批技术细节。

### 2.2 Manager Agent（设计流程负责人）

接收业务需求并识别不确定性；组织需求澄清；确定设计级别；调用 Product Designer 开展产品方案设计；调用 Architect 开展技术架构设计；协调产品与架构联合校验；组织评审并向 Human 提交决策事项；维护设计文档、Decision Log 和设计基线；把批准方案转化为开发任务；跟踪开发中的设计变更。

Manager 不替代 Product Designer 做专业产品设计，也不替代 Architect 做复杂技术架构决策。Manager 对设计过程的完整性、角色协作和交付质量负责。

### 2.3 Product Designer Agent（业务方案与 UI/UX 主责）

本项目新增的正式角色。默认由一个实例同时承担产品设计与 UI/UX 设计，不固定拆分 Product Manager、UI Designer 等岗位；视觉复杂度高时可按需调用 UI Specialist。

**A. 业务方案设计**：理解业务目标与使用场景；识别用户角色、权限与操作需求；把业务需求转化为产品功能；梳理完整业务流程与操作路径；定义业务规则、约束与异常处理；识别功能边界与跨模块依赖。

**B. 产品信息架构**：设计菜单结构与页面层级；规划页面信息组织；设计功能入口与操作路径；明确页面关联；识别跨页面数据传递与状态关系。

**C. UI/UX 设计**：输出 Wireframe；输出高保真 UI；输出可交互 Prototype；定义交互行为；定义正常、空数据、加载、错误、无权限等状态；根据 Human 反馈迭代；维护页面与需求的追溯关系。

**D. 技术设计协同**：与 Architect 确认交互所需数据与 API；确认操作与业务状态映射；检查产品方案的技术实现障碍；根据技术约束提出产品方案调整建议。

Product Designer 对产品方案的业务完整性、用户体验和原型交付质量负责。

### 2.4 Architect Agent（技术架构与详细设计）

评估产品方案技术可行性；设计系统上下文与总体架构；定义模块职责与边界；设计数据模型与数据库结构；设计 API 与服务契约；设计权限与安全机制；设计状态机与关键时序；评估性能、扩展性、可靠性与兼容性；识别技术风险与外部依赖；与 Product Designer 联合校验。

Architect 优先使用项目现有技术体系，避免无必要重构。Architect 对技术方案的完整性、可实现性和技术质量负责。

### 2.5 Developer Agent（技术实现）

参与设计阶段技术可行性讨论；对复杂度和风险提供反馈；按批准的设计基线开发；完成 UI、API、业务逻辑、数据库、权限和测试；对设计缺陷提出变更建议；提交完整实现、测试证据与 Demo。

Developer 不得擅自改变已批准的业务流程、产品交互和核心架构设计。

### 2.6 QA / Reviewer Agent（独立验证）

提前检查设计可测试性；检查业务与异常场景覆盖；检查 UI 原型与验收标准一致；独立验证实现是否符合设计基线；验证接口、权限、数据和异常处理；输出测试报告与验收结论。

## 3. 设计任务分级

Manager 根据业务复杂度、影响范围和技术风险确定设计级别。

- **D1 简单设计**：小型 Bug 修复、单页面字段调整、简单 UI 样式、不影响核心流程的小功能。方式：Manager 明确需求 → Developer 或 Product Designer 出简要方案 → Manager 检查边界 → 必要时 Human 确认 → 进入开发。不要求完整架构文档。
- **D2 中型功能**：单模块新增功能、页面流程调整、新增业务操作、模块内数据结构／API 调整。方式：需求理解 → 产品方案 → UI/UX 原型 → Human 业务与体验评审 → Architect 技术设计 → 设计评审与基线冻结。
- **D3 复杂设计**：新增系统模块、核心数据模型调整、跨模块改造、权限体系调整、核心 API 契约变更、Runtime／调度／资产治理调整、重大架构变更。执行完整分阶段设计流程，并要求正式设计文档、架构图、数据模型、API 契约、时序图、原型、Decision Log 和 Human 审批记录。

注意：即使开发工作量小，只要涉及核心数据模型、公共接口、权限体系或跨模块依赖，也必须提高设计级别。

## 4. 标准设计协作流程（六阶段）

采用分阶段设计，不由 Architect 或 Manager 一次性完成全部设计后再提交 Human 审批。

```mermaid
flowchart TD
    A[Human 提出业务需求] --> B[Manager 需求理解与澄清]
    B --> C[Product Designer 业务方案设计]
    C --> D[页面结构与交互原型]
    D --> E[Human 体验与业务评审]
    E -->|需要调整| C
    E -->|业务确认| F[Architect 技术架构设计]
    F --> G[Product Designer + Architect 联合校验]
    G --> H[Human 确认关键方案]
    H --> I[设计基线冻结]
    I --> J[Manager 拆解开发任务]
```

### 阶段一：业务需求理解（负责人 Manager；参与者 Human）

明确业务目标、使用场景、用户角色、现有业务流程、业务规则与限制、异常场景、现有系统与模块依赖。

输出：Business Requirement Brief、用户角色清单、初步业务流程、需求疑问清单、初步验收目标。

Human 确认：业务目标是否正确、使用场景是否真实、用户角色是否完整、业务流程理解是否正确。

### 阶段二：产品方案与 UI/UX 设计（负责人 Product Designer；流程负责人 Manager；参与者 Human）

把业务需求转化为可理解、可评审、可体验的产品方案。

必须输出：Product Brief、Business Flow、Functional Specification、Information Architecture、Wireframe、High-fidelity UI、Interactive Prototype、Interaction Specification、UI State Matrix、Design Handoff。

Human 评审点：

- 评审点一 页面结构：功能入口是否合理、页面层级是否清晰、信息组织是否符合业务习惯、操作路径是否过长。
- 评审点二 高保真界面：布局是否合理、信息是否清晰、视觉层次是否合适、重要操作是否容易找到。
- 评审点三 交互流程：操作是否符合真实业务习惯、操作结果是否明确、异常是否有合理反馈、是否遗漏业务路径。

Human 确认产品方案后，进入技术架构设计。

### 阶段三：技术架构设计（负责人 Architect；协调者 Manager）

把已确认的产品方案转化为可实施的技术方案。

必须输出：System Context Diagram、Architecture Diagram、Module Responsibility Specification、Data Model／ER、Database Schema、API Specification、Permission Matrix、Business Sequence Diagram、State Machine、Error Handling Specification、Technical Risk Assessment。

### 阶段四：产品与技术联合校验（负责人 Manager；参与者 Product Designer、Architect、Developer、QA）

确保产品设计与技术实现之间无重大断层。重点检查：页面数据有对应数据模型；页面操作有对应 API；操作有明确权限要求；异步操作有完整状态反馈；页面状态覆盖业务状态；失败／超时／重试机制明确；业务流程可被技术方案完整实现；测试可覆盖设计要求。

若技术约束要求调整产品交互，Product Designer 必须重新评估并更新原型，必要时返回 Human 确认。

### 阶段五：设计评审与基线冻结（负责人 Manager；审批者 Human）

评审内容：业务需求完整、产品功能覆盖目标、UI/UX 原型经 Human 确认、技术架构完整、数据模型与 API 明确、权限与安全已考虑、关键异常场景已覆盖、测试与验收标准明确、风险与未决事项已记录。

职责：Product Designer 确认产品方案完整性；Architect 确认技术设计质量；QA 确认可测试性；Manager 检查交付完整性与任务依赖；Human 确认业务流程、产品体验和重大取舍。

通过后形成 Design Baseline，冻结：Business Requirement Brief、Product Specification、UI/UX Prototype、Architecture Design、Data Model、API Specification、Permission Design、Test and Acceptance Criteria、Decision Log。

### 阶段六：开发实施与持续验证（负责人 Developer；协调者 Manager）

Developer 按设计基线实施；UI 符合批准原型；API 与数据模型符合技术设计；业务操作符合业务流程；测试覆盖验收标准；提交可运行 Demo；QA 独立验证；Manager 组织集成验收；Human 最终业务与体验验收。如发现设计缺陷或需求变化，按设计变更流程处理。

## 5. Human 参与决策机制

Human 不参与所有技术细节，但必须参与影响业务流程和最终产品体验的决策。

| 决策类型 | Human 参与程度 |
|---|---|
| 业务目标 | 主导决策 |
| 用户角色和业务流程 | 主导决策 |
| 功能范围 | 共同决策 |
| 页面布局和信息组织 | 主导体验决策 |
| 页面交互和操作路径 | 主导体验决策 |
| 业务规则和异常处理 | 主导决策 |
| 模块技术拆分 | 了解影响，必要时决策 |
| 数据库技术设计 | 原则上 Architect 决策 |
| API 技术设计 | 原则上 Architect 决策 |
| 技术框架与基础设施 | Architect 建议，Human 审批重大取舍 |
| 成本、性能和扩展性取舍 | 根据业务影响共同决策 |

Agent 提交决策的标准格式必须包含：当前问题、业务背景、Agent 的理解、推荐方案、备选方案、方案差异、推荐理由、Human 决策项。禁止仅提交技术术语或架构图要求 Human 审批。

## 6. UI/UX 设计强制要求

UI/UX 是产品设计的正式组成部分，不得推迟到开发阶段。中大型 UI 需求在开发开始前必须满足：

1. 已有明确页面结构；2. 已有可评审 UI 原型；3. 原型覆盖主要操作路径；4. 关键页面覆盖正常、加载、空数据、错误、无权限、成功状态；5. Human 已确认核心页面结构与交互；6. 页面操作映射到业务规则；7. 页面数据映射到数据模型；8. 需调用的 API 明确或列入技术设计任务；9. 权限控制明确；10. 具备可验证验收标准。

UI/UX 设计与技术架构设计可在阶段三之后并行迭代，但不能完全独立定稿。产品设计回答：用户看到什么、可以做什么、操作之后发生什么、不同状态下界面如何变化。技术设计回答：数据从哪里来、操作如何执行、权限如何控制、状态如何管理、失败如何处理。二者必须共同形成完整的产品实现方案。

## 7. Decision Log 决策记录

所有 D2、D3 设计任务必须维护 Decision Log，字段：Decision ID、Task ID、Topic、Background、Options、Recommendation、Business Impact、Technical Impact、Final Decision、Decision Owner、Status（PENDING／APPROVED／REJECTED／SUPERSEDED）、Created At、Approved At、Related Documents。

重大业务和架构决策不得只保留在聊天记录中，必须进入项目文档。

## 8. 设计变更管理

设计基线冻结后，任何影响已确认方案的重大修改都必须提交变更申请。变更类型：业务流程、功能范围、UI/UX 交互、数据模型、API 契约、权限、核心架构变更。

流程：发现变更需求 → Developer 或 Agent 提交 Change Request → Manager 评估影响 → Product Designer 评估产品与体验影响 → Architect 评估技术影响 → QA 评估测试影响 → Human 审批重大业务变化 → 更新设计文档与 Decision Log → 发布新设计基线 → Developer 按新基线实施。

禁止 Developer、Manager 或 Architect 擅自删除已批准功能或降低验收标准。

## 9. 设计完成标准（Definition of Design Done）

设计任务满足以下条件才允许进入正式开发：

- **业务与产品**：业务目标、用户角色、业务流程、正常／异常场景、功能范围与业务规则、页面结构与信息架构明确；核心页面 UI 原型已输出；主要交互路径已覆盖；Human 已确认核心业务与体验。
- **技术架构**：系统架构、模块职责与依赖、数据模型、API 契约、权限设计、关键业务时序、状态管理与异常处理、技术风险与约束明确。
- **实施与验收**：开发任务可独立执行；测试方案明确；验收标准可验证；关键依赖明确；文档已归档；Decision Log 已更新；设计基线已冻结。

D1 任务可按实际复杂度适当简化，不要求机械完成全部检查项。

## 10. 最终责任原则

| 责任领域 | 最终责任角色 |
|---|---|
| 业务目标正确性 | Human |
| 业务流程正确性 | Human |
| 产品方案完整性 | Product Designer Agent |
| UI/UX 设计质量 | Product Designer Agent |
| 设计流程和交付完整性 | Manager Agent |
| 技术架构质量 | Architect Agent |
| 技术实现质量 | Developer Agent |
| 独立质量验证 | QA / Reviewer Agent |
| 最终业务验收 | Human |

**最终原则**：Human 确保业务方向正确、操作流程合理、体验符合预期；Product Designer 把业务需求转化为完整产品方案、业务流程和可交互原型；Architect 把产品方案转化为可实施、可扩展、可维护的技术架构；Manager 负责组织整个设计协作过程；Developer 按批准基线端到端实现；QA 独立验证交付结果。

EAAGP-HAS 采用以 Human 业务决策为中心、Product Designer 驱动产品设计、Architect 负责技术设计、Manager 负责流程协调的 Human-in-the-loop 协作模式。
