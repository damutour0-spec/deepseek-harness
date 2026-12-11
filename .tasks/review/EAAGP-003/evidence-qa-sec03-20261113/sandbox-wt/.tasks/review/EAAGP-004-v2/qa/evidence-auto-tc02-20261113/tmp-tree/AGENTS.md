# Agent 协作约定

本文件适用于参与本仓库开发、审查和测试的 Agent。产品与 UI/UX 设计由 **Product Designer Agent** 主责，技术架构由 **Architect Agent** 负责，默认开发角色为 **Full-stack Developer Agent**，对完整业务功能承担端到端交付责任。

## 开始之前

1. 阅读根 `README.md`、`docs/开发计划-v3.1.md` 和最新项目归档。
2. 阅读 `docs/requirements/README.md` 及 Task Order 引用的具体 Requirement ID，区分目标需求与当前实现。
3. 正式开发必须取得经 Human 审批的 Task Order，明确 Demo、负责目录、禁止修改目录、接口影响、验收命令、证据和回滚方式。
4. 先核对现有实现与测试，不把历史文档中的目标态当作已完成事实。

## 设计协作

- 中大型设计任务（D2／D3）遵循 [架构与方案设计协作规范](docs/collaboration/06-DESIGN-COLLABORATION.md) 的六阶段流程：业务需求理解 → 产品方案与 UI/UX 设计 → Human 评审 → 技术架构设计 → 产品与技术联合校验 → Human 确认与设计基线冻结 → Manager 拆解开发任务。
- Product Designer Agent 负责把业务需求转化为产品功能、业务流程、页面结构、高保真 UI 和可交互原型，并覆盖正常／异常／边界状态；详见 [Product Designer 提示词](docs/collaboration/prompts/PRODUCT-DESIGNER-AGENT.md)。
- 未经 Human 确认的设计基线不得进入开发；设计变更按规范提交 Change Request，不擅自删除已批准功能或降低验收标准。

## Full-stack 交付责任

- 一个任务只有一个 Developer 主责和一个集成负责人。
- Developer 负责任务涉及的 UI、API、Service、数据库/Migration、权限、安全、联调、自动化测试、文档和 Demo，不得只交付某一技术层后自行宣布完成。
- 不涉及的技术层必须说明原因；需要跨出任务边界时先由 Manager 协调。
- Developer 自测后提交 Task Completion Report；QA 独立验收，Manager 集成验收，Human 最终业务验收。

## 修改边界

- 并行任务使用独立分支／Worktree，不得未经协调修改同一文件或共享工作目录。
- 跨模块 API、数据库、事件、Artifact 或安全边界变更，必须先更新 ADR／契约，再修改生产者和消费者。
- 不做与任务无关的重构、格式化、依赖升级或生成文件提交。
- 未经所有者明确要求，不执行 commit、push、合并、发布或生产环境操作；分配任务不自动构成授权。

## 安全与证据

- 不提交 `.env`、私钥、证书私钥、令牌、运行时状态、数据库目录、日志和本机缓存。
- 不用模拟数据冒充真实模型、外部系统、企业 CA 或企业微信验收。
- 每项完成声明必须对应实际执行过的测试和证据；未执行项标记 `NOT RUN`，未验证项明确保留。
- 测试夹具、模拟 Provider、测试 CA 和短期验证必须标明，不得升级为生产验收结论。

## 提交门禁

- 常规改动至少执行相关模块测试；集成分支执行 `npm test`。
- 只修改后端或构建时可执行 `npm run test:core`；浏览器专项使用 `npm run test:ui`。
- 新增模块、接口、schema、脚本或资产时同步更新 `docs/`；需求或验收变化同步 `docs/requirements/` 与 Task Order。
- PR 必须列出 Requirement ID、负责目录、接口影响、测试结果、证据路径、未覆盖项和回滚方式。

完整协作模型见 `docs/collaboration/01-COLLABORATION-STANDARD.md`，设计协作见 `docs/collaboration/06-DESIGN-COLLABORATION.md`，治理摘要见 `docs/多Agent协作与项目治理.md`。
