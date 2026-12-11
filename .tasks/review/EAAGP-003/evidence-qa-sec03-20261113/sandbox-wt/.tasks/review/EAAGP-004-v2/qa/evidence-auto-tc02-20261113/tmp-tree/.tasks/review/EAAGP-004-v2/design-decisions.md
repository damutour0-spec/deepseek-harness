# Design Decisions — EAAGP-004-v2 Marketplace（阶段二）

- 文档状态：DRAFT（Product Designer 设计侧决策记录，供 Manager 汇总进正式 Decision Log；**本文件不构成设计基线批准**）
- 依据：[EAAGP-HAS §7 Decision Log](../../../docs/collaboration/06-DESIGN-COLLABORATION.md) 字段结构
- 说明：以下为产品/UI/UX 层面的设计取舍；涉及业务范围、权限与审批语义的取舍已转入 [open-questions](./open-questions.md)，不在此自行决定。

| ID | Topic | Background | Options | Decision（本设计采用） | Business / UX Impact | Status | Owner |
|---|---|---|---|---|---|---|---|
| DD-01 | 页面框架 | 控制台已有“全局导航 + 工作区二级导航 + 顶栏”三层结构 | A. 复用它作为 Marketplace 工作区；B. 独立站点 | **A**：新增一级工作区「Agent 市场」，不新建独立站点 | 用户无需学习新导航；复用身份/审批/审计 | PROPOSED | PD |
| DD-02 | 二级导航编排 | 7 个入口如何排序 | A. 按业务链路（发现→获取→发布→审核→审批→运行→合规）；B. 按角色分组 | **A** | 跨角色用户可按任务找到入口；职责分离通过能力与权限表达 | PROPOSED | PD |
| DD-03 | 列表形态 | 目录与队列的承载形式 | A. 目录用卡片、队列用表格；B. 全部表格；C. 全部卡片 | **A** | 卡片便于“评估/比较”，表格便于“批量处理待办” | PROPOSED | PD |
| DD-04 | 详情首屏优先级 | 详情要同时表达“是什么/可信吗/能不能用/怎么拿” | A. 能力条 → 固定证据 → 风险/范围 → 场景；B. 场景介绍优先 | **A** | 决策信息前置，减少误申请与反复询问 | PROPOSED | PD |
| DD-05 | 能力展示 | 可见/可申请/可安装/可执行是不同权限（REQ-MKT-009） | A. 四类 chip 独立展示 + 原因；B. 合并为“可用/不可用” | **A** | 避免“看到即能装、装完即能跑”的错误预期 | PROPOSED | PD |
| DD-06 | 申请表单形态 | 申请需绑定固定版本与多字段 | A. 独立页面 + 固定绑定区只读；B. 抽屉/弹窗 | **A** | 复杂表单可校验、可停留；避免误关丢失；固定版本更醒目 | PROPOSED | PD |
| DD-07 | 安装状态呈现 | 受理、审批、Desired、Observed、ready 分离（BRB-R5） | A. 业务轨 + 运行事实双卡；B. 单一进度条 | **A** | 从结构上避免“受理=成功”的误读 | PROPOSED | PD |
| DD-08 | UNKNOWN 视觉 | 无权威回执时状态未知 | A. amber 横幅 + 原因 + 最后观测 + 对账；B. 灰色“加载中” | **A** | UNKNOWN 是业务状态而非加载态，需可行动 | PROPOSED | PD |
| DD-09 | 隐藏/无权响应 | 防枚举（BRB-E2） | A. 统一 404（含下架/无权/不存在）；B. 分别 403/410/404 | **A** | 不泄露存在性；满足安全要求 | PROPOSED | PD |
| DD-10 | 审核/审批决策位置 | 决策是否放在底部/弹窗 | A. 右侧固定决策卡（证据在左）；B. 底部操作栏 | **A** | 核对证据时决策入口始终可见，减少滚动 | PROPOSED | PD |
| DD-11 | 原型演示工具 | 需覆盖 8 状态与 10 步 | A. 状态模拟抽屉 + Demo 步骤条（仅原型）；B. 多份静态图 | **A** | 可真实走查；生产实现删除该工具 | PROPOSED | PD |
| DD-12 | 原型技术 | 评审需“可运行”而非静态图 | A. 单文件 HTML+CSS+原生 JS、零依赖；B. React 子应用 | **A** | 双击即开、无构建/网络；便于评审与归档；不是实施技术选型 | PROPOSED | PD |
| DD-13 | Demo 步骤状态 | 每步需可独立跳转且状态自洽 | A. 每步构建一致快照（重置后应用前序步骤）；B. 连续手工操作不可跳转 | **A** | Human 可任选步骤走查；重置可复现 | PROPOSED | PD |
| DD-14 | 旧包问题规避 | 旧包存在“静态多面板冒充预览、字段无契约、状态覆盖不足” | A. 每页独立实机截图 + 读模型 + 8 状态矩阵 + 真交互；B. 延续旧包图 | **A** | 直接回应 Manager 旧评审缺陷 | PROPOSED | PD |

## 待 Human / Manager 决策（不属 PD 自决）

- 可见范围语义（OQ-05）、撤权角色与入口（OQ-01）、审核 quorum（OQ-04）、升级审批 kind（OQ-02）、审计导出审批（OQ-09）、下架后重新上架（OQ-11）等，见 [open-questions](./open-questions.md)。
- DD-01～DD-14 若被 Human/Manager 调整，需同步更新 [information-architecture](./information-architecture.md)、[wireframe](./wireframe.md)、[high-fidelity-ui](./high-fidelity-ui.md)、[interactive-prototype](./interactive-prototype.md) 与原型。

## Decision 状态说明

- `PROPOSED`：本设计采用、待 Manager 汇总与 Human 评审；`APPROVED` 只能由 Human/Manager 在设计基线流程中标记。
- 本文件不替代正式 Decision Log；正式记录以 Manager 维护的基线文档为准。

## 2026-11-11 产品定位调整（Human 已确认，见 decision-log.md）

> 背景：识别到任务存在 Session-driven 与 Event-driven 两种本质模式，原设计把 Marketplace 做成“控制台获取→安装→ready→使用”的单链路，需合并公共域、解耦授权/审批/就绪语义。详见 [product-mode-integration](./product-mode-integration.md)。

| ID | Topic | Decision（提议，待 Human 确认） | Business / UX Impact | Status | Owner |
|---|---|---|---|---|---|
| DD-15 | 两类任务模式 | Session + Event 同时纳入一期；Event 复用既有“后台创建 Task→绑定 DSH→运行”链路；Session 与原设计合并公共域、解耦授权与就绪语义 | 产品定位调整；IA/审批/Demo 重构 | CONFIRMED（见 decision-log.md） | Human |
| DD-16 | 能力裁剪与授权主体 | 授权可在 RolePackage 声明范围内裁剪 Skill/Tool/上下文/数据范围（只减不增）；Session 授权主体为组织岗位，长期有效 | 授权表单、运行期 PEP、DSH 只暴露子集 | CONFIRMED（见 decision-log.md） | Human |
| DD-17 | Session 安装与 DSH 门禁 | 不产生 per-user 安装；保留池级部署/可用性证据；只有已注册的 DSH 资源能看到企业 Agent 市场清单 | 取消用户级 ready；DSH 目录增加资源注册校验 | CONFIRMED（见 decision-log.md） | Human |
| DD-18 | Event 执行池 | 绑定池/标签，按舰队负载动态分配，不绑定单客户端 | 订阅表单、调度策略、运行监控 | CONFIRMED（见 decision-log.md） | Human |
| DD-19 | 审批 kind | `market-agent-grant` 与 `market-automation-subscribe` 分开；上架审核保留 `market-listing-review`；`market-install` 退役（迁移见 OQ-31） | SEC 队列/审计事件/权限矩阵 | CONFIRMED（见 decision-log.md） | Human |
| DD-20 | 高风险自动化复核 | 按风险分级强制人工复核；PDP 判定、PEP 阻断，未复核通过不得产生外部副作用 | TaskRun/自动化结果新增待复核状态与复核 UI | CONFIRMED（见 decision-log.md） | Human |
| DD-21 | 运行中任务终止 | 撤权/停用后新任务拒绝，运行中任务立即终止（安全点结束、partial 标记、已完成事实不改写） | 与 BRB-R6 现有措辞冲突，需更新 BRB；UI 增加终止中/已终止状态 | CONFIRMED（见 decision-log.md） | Human |
| DD-22 | DSH 消费面 | DSH 成为业务用户主入口：发现、申请、我的岗位、启动会话、自动化结果/复核；上架审核审批仍在后台 | 双端 IA、原型端切换 | CONFIRMED（见 decision-log.md） | Human |
| DD-23 | Demo 重构 | 原 10 步单链路拆为 Session 线与 Event 线，共享上架/审核；各自含反例与终止路径 | business-flow/high-fi/prototype 需重做 | PROPOSED（待 Human 复评 Demo 结构） | PD |

> 以上 DD-15～DD-22 已由 Human 确认（见 [decision-log](./decision-log.md)）；DD-23 为 Demo 重构方案，待 Human 复评。执行细节（OQ-28～OQ-35）仍 OPEN，见 [open-questions](./open-questions.md)。

## 2026-11-11 会话资源下发/装载决策（Human 已确认，见 decision-log.md）

> 说明：以下已由 Human 确认（见 [decision-log](./decision-log.md)）；ADR/契约仍为 proposed，实施须另建 Task Order。

| ID | Topic | Decision | Impact | Status | Owner |
|---|---|---|---|---|---|
| DD-24 | 版本解析权威 | 会话默认使用 Grant 固定版本；客户端不能指定任意未发布版本；禁止 latest | 版本解析 API、SessionManifest、审计 | CONFIRMED（见 decision-log.md） | Human |
| DD-25 | 强制资源 | Tool / Policy / Runtime 缺失 fail-closed；其余资源强制边界见 OQ-36 | 装载状态、Ready 门禁 | CONFIRMED（见 decision-log.md） | Human |
| DD-26 | Tool 交付与本地执行 | 统一 Gateway 引用；按 GATEWAY / LOCAL / CONNECTOR 分流；本地工具用 ToolGrant + 本地 PEP + 签名证据 | Tool manifest、执行器、审计 | CONFIRMED（见 decision-log.md） | Human |
| DD-27 | KB/Model 凭证 | 统一 secret broker + 短期 token；Manifest 仅引用 | 凭证管理、数据外发 | CONFIRMED（见 decision-log.md） | Human |
| DD-28 | Ready 证明 | Ready 必须携带签名/可验证证据（digest/connector/PEP/版本）；EAAGP 校验后激活 Lease | Ready API、会话启动 | CONFIRMED（见 decision-log.md） | Human |
| DD-29 | 资源交付模型 | 两级 Manifest（ReleaseManifest + SessionManifest）与类型化交付，禁止整包 ZIP | Manifest schema、下发/加载 | CONFIRMED（见 decision-log.md） | Human |
| DD-30 | 8 步交付流程 | 采纳 8 步流程并细化：选择→创建→解析版本→解析依赖→授权→Manifest→装载→Ready | 会话创建/装载页/API | CONFIRMED（见 decision-log.md） | Human |
| DD-31 | 失败与部分装载 | 强制项失败不 Ready；可选降级需显式记录；禁止部分启动后补装 | 状态矩阵、验收 | PROPOSED（待阶段三确认） | PD |

> 执行细节 OQ-36～OQ-43 仍 OPEN；完整设计见 [session-resource-delivery](./session-resource-delivery.md)。
