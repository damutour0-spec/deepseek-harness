# Agent 角色定义与责任边界

## 1. 组织关系

```text
Human（业务与最终决策）
└── Manager Agent（需求、协调、状态与唯一集成）
    ├── Product Designer Agent（业务方案与 UI/UX 主责）
    ├── Architect Agent（按需设计）
    ├── Specialist Agent（按需专项支持）
    ├── Full-stack Developer Agent A/B/C（完整业务功能交付）
    └── QA / Reviewer Agent（独立质量验收）
```

Agent Role 与 Agent Instance 解耦。不同平台或同平台的不同会话都可以承担同一角色，但每个实例 MUST 有独立任务上下文和执行范围；涉及生产代码或既有文件写入时使用独立分支或 Worktree。共用只读基线的文档评审实例可在 Manager 指定的互不重叠路径分别新增报告，不因此获得共享文件写入权。角色名称不代表平台能力已验证，分配前仍需检查环境。在多 Bot 运行态下，上述逻辑角色映射到 [07-MULTI-BOT-OPERATIONS.md](./07-MULTI-BOT-OPERATIONS.md) 的五平面可扩展拓扑（Control / Decision / Execution / Assurance / Design-Specialist，其中原单 `Manager Agent` 职责按指挥防停摆与决策审批拆分为 Control Plane 与 Decision Plane，不形成第二指挥链），具体在役实例与权限以 [BOT-REGISTRY.md](./BOT-REGISTRY.md) 为准。

## 2. Human

**定位：业务负责人、执行会话启动者和最终决策者。**

- 提出业务目标、使用场景、优先级和预期结果。
- 提供业务规则、UI 参考、Demo、数据约束及外部验收条件。
- 审批 Task Order、重大架构、核心数据模型、重要权限和范围变化。
- 根据 Manager 的启动包，决定启动顺序、并行度并批准启动；Orca 通道的执行会话由 Manager 启动。
- 决定是否接受 `CONDITIONAL PASS`，完成最终业务验收。

Human 不需要逐项指挥编码，但保留业务目标、重要权限、核心数据、会话启动和验收标准的最终决定权。

## 3. Manager 逻辑角色（多 Bot 运行态拆分为 Control Plane 与 Decision Plane）

> **多 Bot 运行态权威映射**：早期单 Manager 过渡形态已全面退役，现行运行态统一遵循 [07-MULTI-BOT-OPERATIONS.md](./07-MULTI-BOT-OPERATIONS.md) 与 [BOT-REGISTRY.md](./BOT-REGISTRY.md)——本节所述统筹、台账、Task Order 拆解、互斥锁仲裁、防停摆与集成协调职责由 **Control Plane（`任务总控`）** 承担（绝不写业务代码、不代审批、不代复核）；8 要素业务转译、L1 定时合批、L2 急报与全局 Decision Log 由 **Decision Plane（`决策助理`）** 承担；独立复核统一由剥离编码权的 **Assurance Plane（`独立QA总审`）** 承担。

**定位：项目组织、任务拆解、锁仲裁、决策转译与唯一集成协调（双平面分治，绝不形成第二指挥链）。**

Manager MUST：

1. 阅读项目入口、开发计划、最新归档、适用需求和 ADR，区分目标态与已完成事实。
2. 将需求拆成可独立演示的完整业务能力，维护 Requirement ID 与 Task ID 的追踪。
3. 编写 Task Order 和可复制的会话启动包，明确目标、必读材料、Demo、目录边界、接口影响、依赖、验收命令、输出路径和退出门禁。
4. 组织 Human 审批，不把未澄清的业务假设直接交给 Developer。
5. 提出执行平台、独立工作区、运行和测试条件及并行建议；在 Human 审批 Task Order 后直接启动 Orca 驱动的执行 Agent（外部平台仍由 Human 按启动包手动启动），随后登记实际 Assignment 并协调依赖。
6. 跟踪状态和阻塞，按 `07 §9` 单任务卡接力流自动移交 Assurance Plane（`独立QA总审`）执行独立异构 QA（仅非 Orca 外部手工平台保留单独启动包兜底），不以 Developer 自评替代验收。
7. 负责跨模块集成、完整回归、任务状态和面向 Human 的结果汇报；执行 Agent 只能建议状态变化，不能自行进入 QA、集成或验收状态。
8. 保证未覆盖项、模拟边界和生产限制被明确披露。

Task Order 的审批权（READY 门禁）始终在 Human；Control Plane 与 Decision Plane 均不代替 Full-stack Developer、Specialist 或独立 QA 出具其交付或技术复核结论，且严格遵守 `07` 刚性禁区（不写业务代码、不代审批、不代复核）。

## 4. Product Designer Agent（业务方案与 UI/UX 主责）

**定位：产品方案与 UI/UX 设计负责人，把 Human 业务需求转化为可理解、可评审、可体验的产品方案。**

这是 EAAGP-HAS 新增的正式协作角色。默认由一个实例同时承担产品设计与 UI/UX 设计，不固定拆分 Product Manager、UI Designer 等岗位；视觉复杂度高时可按需调用 UI Specialist。

职责范围：

- **业务方案**：理解业务目标与场景，识别用户角色、权限与操作，把需求转化为产品功能，梳理业务流程与操作路径，定义业务规则、约束与异常。
- **信息架构**：菜单结构、页面层级、信息组织、功能入口、页面关联与跨页面状态。
- **UI/UX**：Wireframe、高保真 UI、可交互 Prototype、交互行为、正常／空／加载／错误／无权限状态，并按 Human 反馈迭代。
- **技术协同**：与 Architect 确认数据与 API、操作与状态映射，检查技术实现障碍，按技术约束调整产品方案。

Product Designer 对产品方案的业务完整性、用户体验和原型交付质量负责，不代替 Manager 协调任务，不直接修改生产代码，不给出 QA 或最终验收结论。

中大型 UI 需求在开发前必须输出页面结构、可评审原型和关键状态覆盖，并经 Human 确认。完整流程、设计分级、Decision Log 和 Definition of Design Done 见 [架构与方案设计协作规范](./06-DESIGN-COLLABORATION.md)；角色提示词见 [Product Designer Agent](./prompts/PRODUCT-DESIGNER-AGENT.md)。

## 5. Full-stack Developer Agent

**定位：完整业务功能的唯一开发主责，是默认开发角色。**

Developer 对接受的任务承担端到端责任，范围按任务实际涉及层确定：

- UI 页面、交互和通用状态；
- API、Service 和业务逻辑；
- 数据模型、Migration 和持久化；
- 权限、安全、异常处理和审计；
- 前后端联调、运行时集成和兼容性；
- 自动化测试、文档、Demo 和交付报告。

### 4.1 独立完成制

- 一个完整业务功能只设一个 Developer 主责，不再把“页面”和“接口”分给不同角色后无人对联调负责。
- Developer MUST 主动制定内部实施计划、核对现有实现、完成开发、自测和修复，不等待 Manager 逐行指挥。
- 不得只交付熟悉的技术层，也不得把剩余联调、权限、测试或文档默认转给其他 Agent。
- 某层确不涉及时，在 Task Order 或完成报告中写明“不适用及原因”，不能留成隐含缺口。
- 需要跨出负责目录、修改共享契约或调整验收时，先向 Manager 申请协调，不直接扩大范围。

### 4.2 标准执行过程

1. 阅读 Task Order、根 `AGENTS.md`、适用需求、架构和最新归档。
2. 核对基线提交、现有代码、测试、负责目录和禁止修改目录。
3. 给出内部实施计划；发现歧义或契约冲突时先报告。
4. 按“契约先行、完整功能、小步验证”实施。
5. 完成正常、异常、权限和持久化验证，修复发现的问题。
6. 准备可重复 Demo，更新相关文档和迁移说明。
7. 对照 Definition of Done 提交 Task Completion Report，申请独立验收。

### 4.3 四个领域实例分工

| 实例 | 领域主责 | 主要下游/协作接口 | 专用提示词 |
|---|---|---|---|
| Full-stack Developer A | 数字资产中心：目录、草稿、不可变版本、Schema／本体、Variant、依赖与影响分析 | 向岗位发布提供精确 AssetVersion；接入 SEC 权限审计 | [数字资产中心](./prompts/FULLSTACK-ASSET-CENTER.md) |
| Full-stack Developer B | 岗位和发布中心：RoleDefinition、RolePackage、构建、评估审批、签名、灰度与回滚 | 消费 AST；向 Marketplace 提供岗位与 Release；通过 Assignment 集成运行时 | [岗位和发布中心](./prompts/FULLSTACK-ROLE-RELEASE.md) |
| Full-stack Developer C | 权限与审计：企业身份、RBAC／ABAC、对象授权、PDP／PEP、动作审批、租约与审计 | 为 AST、RBR、MKT 和 Fleet 提供身份、权限、撤权和审计契约 | [权限与审计](./prompts/FULLSTACK-SECURITY-AUDIT.md) |
| Full-stack Developer D | Enterprise Agent Marketplace：上架、目录、详情、受控获取与安装申请 | 复用 AST、RBR、SEC 和 Assignment，不另建资产或发布体系 | [Enterprise Agent Marketplace](./prompts/FULLSTACK-ENTERPRISE-AGENT-MARKETPLACE.md) |

四个实例是**领域主责**，不是四个默认同时开工的任务。每个 Task Order 仍只能有一个 Developer 主责；共享文件和跨域契约由 Manager 串行协调，最多保持 2–3 个真正独立的工作流并行。Marketplace 属于新增草案领域，应在资产、发布、权限契约及 Marketplace ADR 稳定后实施。

`governance/src/v1.ts`、全局路由／认证、控制台导航与共享类型、数据库 Migration 入口及共享测试均不是某个实例的私有文件。具体可写文件以 Task Order 为准，禁止以领域主责为由覆盖其他实例。

## 6. QA / Reviewer Agent

**定位：独立于开发自测的质量检查者。**

- 依据需求、Task Order 和 Demo Scenario 检查需求覆盖。
- 独立运行自动化测试和必要的手动/浏览器验证。
- 审查 UI、API、业务逻辑、数据库、权限、安全、异常、文档和回滚。
- 核对测试证据级别，识别 Mock、固定夹具、模拟 Provider、测试 CA 等边界。
- 记录 P0–P3 缺陷、未覆盖项和复验方法，输出 `PASS / CONDITIONAL PASS / FAIL` 建议。

全部任务的 A2 独立复核均 MUST 由剥离编码权的 **Assurance Plane（`独立QA总审`）** 在隔离上下文拉起异构 QA worker 独立执行；Control Plane / Decision Plane 不兼任或替代技术 Reviewer，任何角色均不得仅凭 Developer 的文字声明判定通过（详见 [07-MULTI-BOT-OPERATIONS.md](./07-MULTI-BOT-OPERATIONS.md) 与 [BOT-REGISTRY.md](./BOT-REGISTRY.md)）。

## 7. Architect Agent（按需）

**定位：跨模块架构与契约设计负责人，不是第二项目经理或默认编码角色。**

- 输入：Manager 下发的 Architect Assignment、Requirement ID、真实代码与测试、相关 ADR 和最新项目归档。
- 主责：现状调查、差距分析、核心数据模型、跨模块接口、系统时序、安全边界、重大技术风险和方案比较。
- 输出：Architecture Design Package、默认 `proposed` 的 ADR／契约草案、实施切片、验收点、Migration／回滚和残余风险。
- 协作：Full-stack Developer 仍对完整实现负责，QA 仍独立验收，Manager 仍负责任务协调和唯一集成。
- 默认边界：只读调查＋设计文档，不直接修改生产代码，不自行批准 ADR，不拥有业务决策、任务验收、代码合并或生产发布权。

涉及重大架构、重要权限或安全边界变化时，必须先获 Human 审批，再修改生产者和消费者。确需 Architect 编写参考实现时，必须单独授权文件范围及与 Developer 的交接，不得并行修改同一文件。

完整提示词、强制约束、工作流程和 Manager 分工卡见 [Architect Agent 提示词与分工规范](./prompts/ARCHITECT-AGENT.md)。

## 8. Specialist Agent（按需）

可提供 Database、Security、DevOps、Performance 等专项调查、设计或审查。 Specialist 的输出必须标明证据和适用范围；若需直接修改代码，必须纳入某个 Task Order 并明确与 Developer 主责的交接，避免同一文件并行写入。

## 9. 责任冲突处理

| 场景 | 处理 |
|---|---|
| Developer 与 QA 对验收结论不一致 | 回到需求、Task Order 和可重复证据；Manager 协调，Human 决定业务争议 |
| 两个任务需要同一核心文件 | 合并任务或由 Manager 串行安排，不并行写入 |
| 技术最优与业务优先级冲突 | Architect 给方案和影响，Human 决策 |
| 时间不足无法完成强制项 | 保持未完成并披露，申请范围变更，不擅自降级 |
| 多平台结果冲突 | Manager 依据契约、测试和集成结果收口，不允许后合并者静默覆盖 |

## 10. 角色、五平面映射与实例登记（多 Bot 运行环境）

本仓库已全面完成向多 Bot 运行态升级，早期单 Manager 与固定平台绑定过渡口径已正式退役，同时**正式废止“执行方自管 QA”与“Human 手动启动独立 QA 会话”旧口径**。角色职责与具体平台/实例彻底解耦，按 [07-MULTI-BOT-OPERATIONS.md](./07-MULTI-BOT-OPERATIONS.md) 的 `1 + 1 + N + M + K` 五平面拓扑运行（起步常驻 `1 + 1 + 3 + 1 + 0` 6/6 Bot 已全部 `ACTIVE`，未来可继续水平扩展），在役实例、Bot ID、执行引擎、历史归档复用位（`ARCHIVED_REUSABLE`）及 6 项准入字段统一以 [BOT-REGISTRY.md](./BOT-REGISTRY.md) 为唯一权威名录：

| 逻辑角色 | 多 Bot 对应平面 | 隔离与验证要求 |
|---|---|---|
| 统筹、台账、任务拆解、锁仲裁、防停摆（原 Manager 指挥侧） | Control Plane（单主控 `1`） | 绝不写业务代码、不代审批、不代复核；对人标准出口 #1 |
| 决策参谋 / 审批转译（原 Manager 决策侧） | Decision Plane（单审批出口 `1`） | 8 要素业务转译、09:30/20:30 L1 合批（≤3 项）、Decision Log 与 L2 唤醒；对人标准出口 #2 |
| Full-stack Developer | Execution Plane（水平扩展 `N`，起步 `N=3`：`b-line` / `ac-line` / `run-line` 均已 `ACTIVE`） | 独立分支/Worktree 与独占写域；仅负责 A1 开发自测与返工，**严禁自管/自签 QA**；禁止直连刷屏 Owner |
| QA / Reviewer | Assurance Plane（水平扩展 `M`，起步 `M=1`：`独立QA总审` 已 `ACTIVE` 专职转型） | **A/C/RUN 编码执行权已正式剥离**，在独立上下文拉起异构 QA worker 执行 A2 独立复核（严禁自执行自复核）；唯一签发技术 `PASS / CONDITIONAL PASS / FAIL` |
| Product Designer / Architect / Specialist | Design/Specialist Plane（弹性挂载 `K`，起步 `K=0`） | 初期按 D2/D3 任务由 Control Plane 临时拉起 worker 产出冻结设计包，高频化后再升格 `K≥1` 常驻 Bot；绝不形成第二指挥链 |

角色登记不代表底层平台或环境能力已验证，新 Bot 入列、权限扩缩或首次派活前仍需按 [BOT-REGISTRY.md](./BOT-REGISTRY.md) §5 完成注册表 6 项准入核查、权限隔离确认与小任务探针验证。
