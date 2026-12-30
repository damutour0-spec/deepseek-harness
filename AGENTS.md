# Agent 协作约定

本文件适用于参与本仓库开发、审查和测试的 Agent。产品与 UI/UX 设计由 **Product Designer Agent** 主责，技术架构由 **Architect Agent** 负责，默认开发角色为 **Full-stack Developer Agent**，对完整业务功能承担端到端交付责任。

## 多 Bot 协同红线（N-Bot 运行契约）

多 Bot 运行统一遵循 [可扩展多 Bot 运行与人机协同契约](docs/collaboration/07-MULTI-BOT-OPERATIONS.md) 与 [Bot 注册表](docs/collaboration/BOT-REGISTRY.md)（按 Control / Decision / Execution / Assurance / Design-Specialist 五平面水平扩展 `1+1+N+M+K`，起步常驻编排 `1+1+3+1+0`：Control `任务总控`、Decision `决策助理`、Execution `b-line-m4` + `ac-line` + `run-line`、Assurance `manager agent 2` 专职复核剥离编码、Design `K=0` 按需弹性；不把当前数量写死为上限）：

- **O(1) 双出口收敛**：面向 Owner 的常规沟通严格收敛为 **Control Plane（进度/看板/防停摆）** 与 **Decision Plane（决策/审批合批）** 两个标准出口；其余执行、复核与专家 Bot **严禁直接刷屏 Owner**（仅 L2 紧急 P0 事故可经决策/应急通道触达）。
- **单 Task Order 三段接力与执行/复核彻底隔离**：单任务保持 1 张权威 Task Order 贯通全生命周期（D1：`N` 开发 A1 → `M` 独立异构 QA A2 → L1；D2/D3：`K` 按需设计 + `M` 复核与 Owner 冻结 → `N` 开发 A1 → `M` 独立异构 QA A2 → L1/L2）；**彻底废止“执行方自管 QA”与“Human 手动启动独立 QA 会话”旧口径**，严禁自执行自复核。
- **风险分级自治（L0 / L1 / L2）**：`L0` 授权范围内离线调研、独立分支开发/单测、开非合并 PR、独立 QA 返工闭环与预批准 Backlog 顺延推进静默自治；`L1` 常规合干与 LAB 排期按 **早 09:30 / 晚 20:30 CST** 定时合批，全局 Needs-Human 待决队列硬上限 **≤ 3 项**（满额自动转入预批准 L0 自治池）；`L2` 生产部署/写入/迁移/开关切换、权限与安全红线、冻结架构/ADR 变更与残余风险豁免立即强阻断并随时唤醒 Owner。
- **两层表达与静默默认（Silence-by-Default）**：对人通道硬限 **3–5 行人话结论 + A/B 决策选项**，SHA、日志、diff 与免责清单全部下沉仓内；Bot 间禁发无信息增量的“收到/谢谢/重复状态”，同一里程碑仅主责方报 1 次；等待、让位或交接前须留 **≤ 15 行 Resume Card** 并按单归属原则同步注销过渡提醒。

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

完整协作模型见 `docs/collaboration/01-COLLABORATION-STANDARD.md`，设计协作见 `docs/collaboration/06-DESIGN-COLLABORATION.md`，多 Bot 运行契约见 `docs/collaboration/07-MULTI-BOT-OPERATIONS.md` 与 `docs/collaboration/BOT-REGISTRY.md`，治理摘要见 `docs/多Agent协作与项目治理.md`。
