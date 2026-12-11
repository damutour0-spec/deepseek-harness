# Human 决策卡 — EAAGP-004-v2 Marketplace（阶段二）

- 状态：PARTIAL（A～F 节仍 OPEN；G 节 OQ-18 与 H 节 OQ-22～OQ-27 已于 2026-11-11 确认，见 §J）
- 用途：本卡汇总阶段二评审所需的全部决策；确认后由 Manager 写入 Decision Log，并回写 [open-questions](./open-questions.md) 状态。
- 说明：`Blocker` 项必须在进入阶段三前关闭；`Major` 影响页面行为；`Minor` 可在阶段三/四确认。

> **2026-11-11 更新**：M-01～M-08、DD-24～DD-30 已由 Human 确认并写入 [decision-log](./decision-log.md)；本卡 G/H/K 节相应项作为已确认参考。A～F 节（OQ-05/01/13/14、OQ-02/03/04/09/10/11 等）仍待确认，状态保持 OPEN。

## J. 2026-11-11 Product Designer 提议（DSH 集成与任务模式，待 Human 确认）

| 决策项 | 结论 | 对应 OQ |
|---|---|---|
| 两类任务模式 | **Session + Event 都做**；Event 的“后台创建 Task→绑定 DSH→运行”链路已通，复用；Session 与原设计合并公共域、解耦授权/审批/就绪语义 | OQ-22 |
| 能力裁剪 | 允许；授权时在 RolePackage 声明范围内裁剪 Skill/Tool/上下文/数据范围（只减不增） | 新增（见 §J-1） |
| Session 授权主体/期限 | **组织岗位**；**长期有效**（撤销/离岗即失效）——修正 OQ-23 推荐项中的“90 天” | OQ-23 |
| Session 安装语义 | **不伪造 per-user 安装**；保留池级部署/可用性记录 | OQ-24 |
| DSH 市场门禁 | **只有已注册的 DSH 资源**才能看到对应企业 Agent 市场清单内容 | 新增（见 §J-1） |
| Event 执行池 | **池/标签**绑定；按 DSH 舰队负载动态分配 | OQ-25 |
| 审批 kind | **两类分开**：`market-agent-grant`（会话授权）、`market-automation-subscribe`（自动化订阅）；上架审核仍 `market-listing-review` | OQ-26 |
| 高风险自动化复核 | 按风险分级强制人工复核；在 **PDP 判定 + PEP 阻断**中重点考虑 | OQ-27 |
| 运行中任务遇撤权/停用 | **立即终止**（拒绝新工具调用、安全点结束、标记 partial，已完成事实不改写） | OQ-18 |

> 决策人：Human；日期：2026-11-11。该记录需由 Manager 写入正式 Decision Log，并同步更新 [open-questions](./open-questions.md) 与 [product-mode-integration](./product-mode-integration.md)。

## A. Blocker（阶段三前置，必须关闭）

| 编号 | 决策 | 可选项 | 你的选择（勾选或填写） |
|---|---|---|---|
| **OQ-05** 一期目录可见范围 | 单租户内部目录的可见性语义 | ☐ A 租户内全员可见、申请时鉴权　☐ B 仅被 ShareGrant 的对象可见　☐ C 两级：TENANT_ALL / RESTRICTED（上架时选择） | ____________ |
| **OQ-01** 撤权执行者与入口 | 撤销 ShareGrant 由谁在哪里操作 | ☐ A 授权管理员在条目详情操作（复用 `ast.share.revoke`）　☐ B 发布方申请 + SEC 审批后撤权　☐ C 仅 AST 独立页面，Marketplace 只读 | ____________ |
| **OQ-13** SEC Action 注册 | 新设计用到的 `mkt.listing.*` 等未注册 | ☐ A 复用已有 6 个 Action（映射 `mkt.package.publish` 等）　☐ B 新增注册 `mkt.listing.*`／`mkt.install.read`　☐ C 审计复用 `sec.audit.*`；推荐 **B + C** | ____________ |
| **OQ-14** 审批 kind 枚举 | `market-listing-review` 是否被 SEC 接受 | ☐ A 接受 `market-listing-review` + `market-install` 两个 kind　☐ B 统一 `market-install`，用 intent/phase 区分 | ____________ |

## B. Major（影响页面行为/实现路径）

| 编号 | 决策 | 可选项 | 你的选择 |
|---|---|---|---|
| **OQ-04** 审核 quorum | 上架审核需几人 | ☐ A 1 名非发布方　☐ B 双人复核（中/高风险强制）　☐ C 租户策略可配 | ____________ |
| **OQ-02** 升级审批 kind | 升级是否独立 kind | ☐ A 复用 `market-install` + `intent=UPGRADE`　☐ B 新增 `market-upgrade` | ____________ |
| **OQ-03** 获取/安装/订阅文案 | 术语统一 | ☐ A 获取=授权意图、安装=部署动作　☐ B 合并为「获取并安装」　☐ C 引入「订阅」长期授权 | ____________ |
| **OQ-09** 审计导出审批 | 导出是否走审批 | ☐ A 仅权限校验 + 审计　☐ B 新审批 kind=`audit-export`　☐ C 复用现有导出审批 | ____________ |
| **OQ-10** 撤权后历史可查范围 | 谁能查历史安装/审计 | ☐ A 沿用对象权限（申请人/租户管理员/审计员）　☐ B 仅审计员+租户管理员　☐ C 全租户 | ____________ |
| **OQ-11** 下架后重新上架 | 如何重新上架 | ☐ A 同一 Listing 新修订 + 审核　☐ B 新建 Listing 引用同一来源　☐ C 不允许重新上架 | ____________ |

## C. Minor（可阶段三/四确认）

| 编号 | 决策 | 可选项 | 你的选择 |
|---|---|---|---|
| **OQ-06** 评估 stale 阈值 | 谁定义阈值 | ☐ A RBR/EVA 策略下发　☐ B 租户配置　☐ C 固定阈值 | ____________ |
| **OQ-07** 目标实例取值域 | 可选哪些目标 | ☐ A 仅同租户 RuntimeInstance　☐ B 环境抽象（prod/test）　☐ C 允许跨租户（二期） | ____________ |
| **OQ-08** 截图/附件存储 | 是否存二进制 | ☐ A 纯引用（AST Artifact）　☐ B MKT 存缩略图 | ____________ |
| **OQ-12** Revision 编号叙事 | Demo 编号口径 | ☐ A `lrev_001` 草稿、`lrev_002` 发布　☐ B 首次发布即 `lrev_001` | ____________ |

## D. 范围与分期确认

- ☐ 确认：一期**单租户内部目录**，跨租户共享留二期
- ☐ 确认：评价反馈留二期、计费不做、公开互联网市场不做

## E. Demo 与验收边界确认

- ☐ 确认：Demo 只证明**产品流程与状态诚实性**（含反例），不证明后端/权限/并发/真实节点；E1~E3 为 NOT RUN

## F. 阶段二三个评审点（Human 确认）

- ☐ 评审点一：页面结构（导航/层级/入口/路径）
- ☐ 评审点二：高保真界面（布局/信息层次/关键操作）
- ☐ 评审点三：交互流程（10 步 Demo/异常反馈/遗漏路径）

## G. DSH 集成决策（Product Designer 新增识别）

> 背景：当前阶段二设计把 Marketplace 做成「控制台第七工作区」，链路止于 Assignment ready；**未定义 ready 之后如何在 DSH 消费岗位、发起任务**。Product Designer 建议 DSH 作为业务用户的消费入口，管理后台保留上架/审核/审批/撤权。

| 编号 | 决策 | 可选项 | 你的选择 |
|---|---|---|---|
| **OQ-15** DSH 一期范围 | DSH 是否含「启动任务」 | ☐ A 浏览+申请+状态　☐ B 再加「启动任务」（推荐）　☐ C 含审批决策（不建议） | ____________ |
| **OQ-16** 获取粒度 | 谁申请、谁可用 | ☐ A 部门/租户共享（一期推荐）　☐ B 个人申请　☐ C 混合（共享+高风险个人，二期） | ____________ |
| **OQ-17** 任务发起主入口 | 在哪里发起任务 | ☐ DSH 为主（推荐）　☐ 控制台为主　☐ 双入口 | ____________ |
| **OQ-18** 运行中 Task 遇撤权 | 如何处置 | ☐ 允许完成　☐ 立即拒绝新工具调用　☐ 按租户策略（需 SEC 明确） | ____________ |
| **OQ-19** Task:Session 关系 | 一期是否 1 Task : 1 主 Session | ☐ A 1:1（推荐，重试新 TaskRun 不新建 Task）　☐ B 多 Session per Task | ____________ |
| **OQ-20** 执行授权授予方式 | 是否在获取审批时一并授予执行 | ☐ A 获取审批一并授予安装+执行（高风险可加审，推荐）　☐ B 执行授权独立审批　☐ C 混合 | ____________ |
| **OQ-21** 启动前轻量任务信息 | 是否先填用途/期望产出 | ☐ A 需要轻量任务信息步骤（推荐）　☐ B 直接进会话自动建 Task | ____________ |

## H. 任务模式（Session vs Event）决策

> 背景：任务有两种本质不同的模式，不能塞进同一条安装链。**Session**=用户主动在 DSH 启动（授权到人/岗位）；**Event**=系统定时/API/监控触发（授权到自动化订阅 + 执行池）。

| 编号 | 决策 | 可选项 | 你的选择 |
|---|---|---|---|
| **OQ-22** 一期任务模式范围 | 做哪些模式 | ☐ A Session + Event（定时/API）一期，事件总线二期（推荐）　☐ B 只做 Session　☐ C 两类全量一期 | ____________ |
| **OQ-23** Session 授权主体与期限 | 授权给谁、多久 | ☐ A 组织岗位 + 默认 90 天可续（推荐）　☐ B 个人　☐ C 用户组 | ____________ |
| **OQ-24** Session 池级部署记录 | 是否保留池级 ready 证据 | ☐ A 保留池级部署记录、不绑定具体客户端（推荐）　☐ B 不保留 | ____________ |
| **OQ-25** Event 执行池与容量 | 绑定粒度、无容量策略 | ☐ A 池/标签 + 排队（推荐）　☐ B 指定客户端　☐ C 扩容 | ____________ |
| **OQ-26** 两类审批 kind | 是否分开 | ☐ A 分开（`market-agent-grant` / `market-automation-subscribe`，推荐）　☐ B 复用 `market-install` + mode | ____________ |
| **OQ-27** 高风险自动化人工复核 | 哪些必须人工 | ☐ A 按风险分级配置（推荐）　☐ B 全部自动　☐ C 全部人工 | ____________ |
| **OQ-36** 制品分发方式 | 池级预分发 / 按需拉取 / 混合 | ☐ A 混合（推荐）　☐ B 池级预分发　☐ C 按需拉取 | ____________ |
| **OQ-37** Session 执行位置 | 只允许用户已注册资源 / 也允许后台托管会话 | ☐ A 只允许用户已注册资源（推荐）　☐ B 也允许后台托管 | ____________ |
| **OQ-38** 离线会话与立即终止 | 允许离线 / 必须在线 / 高风险禁止离线 | ☐ A 高风险禁止离线（推荐）　☐ B 允许离线　☐ C 必须在线 | ____________ |
| **OQ-39** 池级部署技术映射 | 扩展 RuntimeAssignment / 新增 PoolDeployment | ☐ A 扩展 RuntimeAssignment（池内自动 Desired，推荐）　☐ B 新增 PoolDeployment | ____________ |
| **OQ-40** 启动可用性判定 | 只要求用户资源可用 / 池整体达到 N 个 ready | ☐ A 只要求用户当前资源可用（推荐）　☐ B 池整体阈值 | ____________ |

## I. 决策人 / 日期

- 决策人：____________________
- 日期：____________________
- 备注：____________________

> 填写后由 Manager 写入 Decision Log；确认产品方案方向后再进入阶段三（Architect 技术架构）。

## K. 2026-11-11 会话资源下发/装载决策（Product Designer 提议，待 Human 确认）

| 决策项 | 结论 | 落点 |
|---|---|---|
| 版本解析 | 会话默认使用 **Grant 固定版本**；客户端不能指定任意未发布版本 | [session-resource-delivery](./session-resource-delivery.md) §4.2 |
| 强制/可选资源 | **Tool / Policy / Runtime 缺失必须 fail-closed** | 同上 §9；强制清单边界见 OQ-36 |
| Tool 交付 | 统一 Gateway 引用；但需支持 **DSH 本地执行工具**：Gateway 控制面 + ToolGrant + 本地 PEP + 证据回传 | 同上 §5 |
| KB/Model 凭证 | 统一 **secret broker + 短期 token**；Manifest 只带引用 | 同上 §7 |
| Ready 证明 | 必须提供**签名/可验证装载证据**（digest、connector、PEP、版本） | 同上 §8 |
| 会话资源交付流程 | 采纳 **8 步流程**（选择 Agent → 创建 Session → 解析 RoleDefinition → 解析依赖 → 权限计算 → SessionManifest → DSH 装载 → Ready）；并细化为“两级 Manifest + 类型化交付” | 同上 §4 |

> 决策人：Human；日期：2026-11-11。Manager 需写入正式 Decision Log；新增未决项 OQ-36～OQ-43 见 [open-questions](./open-questions.md)。

> **编号注（2026-11-14 追加，TC-MGR-04 收口；不改写上文）**：L96 的「OQ-37 Session 执行位置」是 Manager 后加口径的旧号，按 Manager 裁定 2026-11-14 00:24（裁定 1）读作 **OQ-45**；Human 已于 2026-11-11 按 A 批准（`open-questions.md` L148）。同表 L95 OQ-36、L97 OQ-38、L98 OQ-39、L99 OQ-40 同属 Manager 口径，分别读作 **OQ-44、OQ-46、OQ-47、OQ-48**。L114「强制清单边界见 OQ-36」和 L120「OQ-36～OQ-43」指 Architect 口径，按原号读。只改编号，不改内容。依据：`decisions/decision-log-2026-11-13.md` L428–L444；`open-questions.md` L209–L256。
