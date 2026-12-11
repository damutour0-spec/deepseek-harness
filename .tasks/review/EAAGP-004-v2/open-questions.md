# Open Questions / 未决事项 — EAAGP-004-v2 Marketplace（阶段二）

- 文档状态：DRAFT（阶段二交付）
- 原则：**不自行扩大范围、不代 Human 决策**。以下事项在当前设计中按“最小假设 + 可回退”处理，并在页面/文档中显式标注；确认后更新对应设计并进入 Decision Log（由 Manager 维护）。
- 影响分级：`Blocker` = 阻塞设计基线冻结/实施；`Major` = 影响页面行为或实现路径；`Minor` = 文案/细节，可在阶段四前确认。

> **2026-11-11 状态更新**：Product Designer 就双模式/DSH 集成提出建议，**待 Human 确认**，最新建议见 §5；原表 OQ-18、OQ-22～OQ-27、OQ-02 的旧状态以 §5 为准（未逐行回写原表）。

## 1. 业务与产品决策（Human）

| ID | 问题 | 背景/歧义 | 设计中的当前处理 | 备选方案 | 推荐 | 影响 | 决策人 | 状态 |
|---|---|---|---|---|---|---|---|---|
| OQ-01 | 撤权（撤销 ShareGrant）由谁执行、入口在哪？ | BRB §3 角色表未列“授权管理员”，§6 第 9 步只写“撤销 ShareGrant”；旧包建议复用 `ast.share.revoke`，但 C-04 未关闭 | P02「授权范围」面板提供“撤销授权”，仅 `admin` 身份可见；P13 同步展示撤权横幅；接口标注 PROPOSED | A. 授权管理员在条目详情操作；B. 发布方申请、SEC 审批后撤权；C. 仅在 AST 独立页面操作，Marketplace 只读 | A（一期最小）+ 后端复用 AST 语义；若安全要求审批，走 B | Blocker（权限矩阵与 API） | Human + SEC/AST（Manager 组织） | OPEN |
| OQ-02 | 升级申请复用 `kind=market-install`，还是新增 `kind=market-upgrade`？ | BRB 只明确 `market-listing-review`（上架）与 `market-install`（安装）；旧包使用 `market-install`；升级是否独立审批类型未定义 | 统一使用 `kind=market-install`，以 `intent=UPGRADE` 区分；P10 队列同时展示 ACQUIRE/UPGRADE | A. 单一 kind + intent；B. 新增 `market-upgrade`；C. 复用 RBR Release 审批（不推荐，语义不同） | A（减少审批类型、便于 SEC 统一）；若 SEC 要求分权则 B | Major（审批队列/权限/审计事件类型） | Human + Architect + SEC | OPEN |
| OQ-03 | “获取”“安装”“订阅”在界面文案中如何统一？ | BRB/REQ 多处混用“获取/安装申请”；REQ-MKT 开放决策 2 要求统一对象与授权语义 | 界面统一为“申请获取”（审批前）→“开始安装”（审批后）→“安装受理/ready”（部署事实）；“订阅”不使用 | A. 获取=授权意图、安装=部署动作（本设计）；B. 合并为“获取并安装”单一步；C. 引入“订阅”作为长期授权对象 | A；若业务希望长期订阅，需二期对象 | Minor（文案）/Major（若改对象模型） | Human | OPEN |
| OQ-04 | 上架审核是否需要多人 quorum？ | BRB 只要求职责分离（发布方不能审核），未定义人数；旧包提到“非自审 quorum” | 一期按 1 名非发布方审核人；P07 显示职责分离检查 | A. 1 人；B. 双人复核（风险中/高强制）；C. 按租户策略可配 | A 起步，策略可扩展 B | Major（审核流程/页面） | Human | OPEN |
| OQ-05 | 一期“本租户内部目录”的可见范围是全员可见，还是需 ShareGrant 才能发现？ | BRB-D2 说单租户内部；REQ-MKT-004 说“只看到当前身份有权发现的条目”；两者可解释为“租户内全员目录”或“租户内按授权范围可见” | 设计按“租户内 + 授权范围过滤”展示：目录能力由 `mkt.catalog.read` + 可见性策略决定；详情显示 ShareGrant；申请仍需目标租户授权。**不新增可见范围枚举 UI** | A. 租户内全员可见、申请时鉴权；B. 仅被 ShareGrant 的对象可见；C. 两级：TENANT_ALL + RESTRICTED（上架时选择） | A 或 C 需 Human 明确；当前设计对两种都成立，但目录计数/空状态含义不同 | Blocker（P01 过滤/计数、P02 能力） | Human | OPEN |
| OQ-06 | 评估 stale 的判定阈值与“样本不足”门禁由谁定义？ | BRB-R1 要求评估合格，BRB-E1 要求 stale 拒绝；但未定义时效/样本阈值 | UI 只展示 `CURRENT/STALE` 与“样本不足”，不定义阈值；不显示“安全” | A. RBR/EVA 策略定义并下发；B. 租户配置；C. 固定 30 天（不建议臆定） | A | Major（P02/P05/P07 状态与门禁） | Architect + RBR 所有者 | OPEN |
| OQ-07 | 目标环境/实例的取值域？跨租户如何拒绝？ | BRB 要求绑定目标环境；REQ-MKT-007 未授权目标默认拒绝；现有 Fleet 有 RuntimeInstance | P03 从同租户可用实例中选择；不兼容/离线禁用；跨租户不出现 | A. 仅同租户 RuntimeInstance；B. 允许环境（prod/test）抽象后映射实例；C. 允许跨租户（二期） | A 一期；B 可作为实现抽象 | Major（申请表单/API） | Architect + Human | OPEN |
| OQ-08 | 截图/附件是否存二进制？数量/大小限制？ | BRB-R2 要求只引用不复制；详情需展示截图 | 仅保存 `screenshotRefs[]`（AST Artifact ID），不存储二进制；页面无上传 | A. 纯引用；B. 允许 MKT 存储缩略图（违反“不复制”风险） | A；数量/大小由阶段三 Schema 定义 | Major（数据模型） | Architect | OPEN |
| OQ-09 | 审计导出是否走 SEC 审批？用什么 kind？ | BRB-R7 要求“导出再次授权并记录”；未定义是否需审批 | P14 导出为“再授权 + 记录 AUDIT_EXPORTED”，暂不新建审批 kind | A. 仅权限校验+审计；B. 新审批 kind=`audit-export`；C. 复用现有导出审批 | A 一期（最小）；若安全要求 B | Major（审计页/安全） | Human + SEC | OPEN |
| OQ-10 | 撤权后历史安装/审计“按权限可查”的具体权限边界？ | BRB-E7 要求历史保留；未说谁能查 | 沿用现有对象权限：原申请人/租户管理员/审计员可查；责任人可查 | A. 沿用对象权限；B. 仅审计员+租户管理员；C. 公开给全租户 | A | Major（P13/P14） | Human + SEC | OPEN |
| OQ-11 | 已下架条目能否重新上架？走新修订还是新 Listing？ | BRB-E8 说下架后目录隐藏、历史保留；旧包建议 relist 走新流程；未定义 | P04 下架后仅提供“模拟外部链接”，不提供重新上架按钮；设计按“新修订/新流程”准备 | A. 同一 Listing 新修订+审核；B. 新建 Listing 引用同一来源；C. 不允许重新上架 | A（保留历史连续性）；需确认 | Major（状态机） | Human | OPEN |
| OQ-12 | BRB 第 5 步固定 `lrev_002`，而第 1 步才创建 Listing，Revision 编号如何解释？ | BRB 未说明 `lrev_001`；可能是早期草稿或编号口径差异 | 设计将 `lrev_001` 作为未提交草稿，`lrev_002` 为首次提交/发布修订；Demo 数据据此 | A. 本解释；B. Listing 首次发布即 lrev_001（需改 BRB Demo 数据） | A（无语义变更，仅编号说明） | Minor（Demo 数据一致性） | Manager/Human 确认 | OPEN |
| OQ-13 | 新设计使用的 MKT Action（`mkt.listing.create/update/submit/review/unlist`、`mkt.install.read`、`mkt.audit.read/export`）未在 SEC 注册表登记 | SEC 注册表仅 6 个 mkt Action：`mkt.catalog.read`、`mkt.package.read`、`mkt.package.publish`、`mkt.install.request`、`mkt.install.approve`、`mkt.install.execute`；设计 handoff §3 使用 `mkt.listing.*` 等 | 页面按钮与接口按建议 Action 设计并标 `PROPOSED_NOT_REGISTERED`；未改注册表 | A. 复用已有 6 个 Action（listing 操作映射 `mkt.package.publish` 等，语义较粗）；B. 新增注册 `mkt.listing.*`、`mkt.install.read`、`mkt.audit.*`；C. 审计复用 `sec.audit.*` 不新建 | B（语义清晰）+ C（审计复用 SEC）；需 SEC/Manager 冻结 | Blocker（权限矩阵、PEP、API） | SEC + Manager + Human | OPEN |
| OQ-14 | 审批 kind 枚举：新设计用 `market-listing-review`（上架）与 `market-install`（安装），旧设计只用 `market-install` | SEC 审批 `kind` 是否接受 `market-listing-review` 未确认 | 设计按两个 kind 区分审核队列与安装队列；标 PROPOSED | A. 接受两个 kind；B. 统一 `market-install`，用 intent/phase 区分；C. 其他枚举 | A（职责分离清晰）；需 SEC 确认 kind 枚举变更 | Blocker（P06/P07/P10/P11 队列与审计事件） | SEC + Human | OPEN |
| OQ-15 | DSH 一期范围：是否把「启动任务」放进 DSH？ | 当前阶段二设计把市场做成控制台第七工作区，链路止于 Assignment ready；未定义 ready 后如何在 DSH 使用岗位、发起任务 | 设计未覆盖 DSH 消费面 | A. 浏览+申请+状态；B. 再加「启动任务」（推荐）；C. 含审批决策（不建议） | B | Blocker（产品范围/IA） | Human | OPEN |
| OQ-16 | 获取粒度：部门/租户共享 vs 个人申请 vs 混合？ | BRB 未定义 DSH 中「谁申请、谁可用」 | 设计按个人申请；DSH 消费面未落 | A. 部门/租户共享（一期推荐）；B. 个人申请；C. 混合（默认共享+高风险个人） | A 一期，C 二期 | Blocker（DSH 页面/审批量） | Human | OPEN |
| OQ-17 | 任务发起主入口：DSH 为主、控制台为主，还是双入口？ | 当前无定义；控制台运行中心是运维视图 | 设计未覆盖 | DSH 为主（推荐）/ 控制台为主 / 双入口 | DSH 为主 | Blocker（DSH 集成） | Human | OPEN |
| OQ-18 | 撤权时运行中的 Task：允许完成、立即拒绝新工具调用，还是按租户策略？ | BRB-E7 只定义「后续 DENY」，未定义运行中 Task 的处置 | 设计未覆盖 | A. 允许完成；B. 立即拒绝新工具调用；C. 按租户策略（需 SEC） | 需 SEC 策略定义 | Blocker（SEC 策略/运行安全） | Human + SEC | OPEN |
| OQ-19 | DSH「启动任务」的 Task:Session 关系 | 一期是否 1 Task : 1 主 Session（重试产生新 TaskRun、不新建 Task；长任务继续同一 Session） | 设计未覆盖 DSH 交互模型 | A. 1 Task : 1 主 Session（推荐）；B. 多 Session per Task；C. 其他 | A | Major（DSH 交互/Task 模型） | Human | OPEN |
| OQ-20 | 执行授权授予方式 | 审批获取时是否一并授予「安装 + 批准范围内执行」；BRB 要求四类能力分离、安装不自动获得执行权 | 设计未覆盖；设计需支持「已安装 ready 但不可执行」的中间态 | A. 获取审批一并授予安装+执行（高风险可加审，推荐）；B. 执行授权独立审批；C. 混合 | A 默认，B 高风险策略 | Blocker（权限模型/DSH 体验） | Human + SEC | OPEN |
| OQ-21 | 启动任务前的轻量任务信息步骤 | 是「用途/期望产出」确认后再建 Task，还是直接进入会话由系统自动建 Task | 设计未覆盖 | A. 需要轻量任务信息步骤（推荐）；B. 直接进会话自动建 Task | A | Minor/Major（交互） | Human | OPEN |
| OQ-22 | 一期任务模式范围：Session 与 Event 是否都做？ | 设计原本只覆盖 Session（用户主动启动）；Event（定时/API/监控触发）是另一种本质模式，不能塞进同一条安装链 | 设计未覆盖 Event 模式 | A. Session + Event（定时/API）一期，事件总线二期（推荐）；B. 只做 Session；C. 两类全量一期 | A | **Blocker（范围）** | Human | OPEN |
| OQ-23 | Session 授权主体与有效期 | 授权到人/岗位/用户组？期限长期还是 90 天 | 设计未覆盖 UsageGrant 主体模型 | A. 组织岗位 + 默认 90 天可续（推荐）；B. 个人；C. 用户组 | A | Blocker（权限模型） | Human + SEC | OPEN |
| OQ-24 | Session 是否保留「池级部署/可用性」记录 | ready 与供应链如何证明，又不绑定具体客户端 | 设计未覆盖 | A. 保留池级部署记录、不绑定具体 DSH 客户端（推荐）；B. 不保留 | A | Major | Human + SEC | OPEN |
| OQ-25 | Event 执行池绑定粒度与无容量策略 | 池/标签 vs 指定单客户端；无容量时排队/拒绝/扩容 | 设计未覆盖 | A. 池/标签 + 排队（推荐）；B. 指定客户端；C. 扩容 | A | Blocker（Event 模式） | Human + Architect | OPEN |
| OQ-26 | 两类审批 kind | `market-agent-grant` + `market-automation-subscribe` 分开，还是复用 `market-install` | 设计未覆盖 | A. 分开（推荐）；B. 复用 + mode 字段 | A | Blocker（审批模型） | Human + SEC | OPEN |
| OQ-27 | 高风险自动化强制人工复核 | 哪些岗位/动作必须结果确认后才生效 | 设计未覆盖 | A. 按风险分级配置（推荐）；B. 全部自动；C. 全部人工 | A | Major | Human + SEC | OPEN |

> OQ-18（运行中任务遇撤权）的结论应同时覆盖 Session 与 Event 两类模式。

> OQ-12 不影响页面与规则，仅影响 Demo 编号叙事；已在 [business-flow](./business-flow.md) §2 注明。OQ-13/OQ-14 由 Manager 复核查出，设计包原 OQ 列表未覆盖，属阶段三前置的契约缺口。OQ-15~18 由 Product Designer 补充识别（Marketplace↔DSH↔Task 集成缺口）。OQ-19~21 为 Product Designer 对「启动任务」语义（Task vs Session vs TaskRun）的细化。

## 2. 技术与契约缺口（阶段三 Architect 确认，不代替决策）

| ID | 缺口 | 现状 | 设计影响 | 需 Architect 产出 | 状态 |
|---|---|---|---|---|---|
| TG-01 | SEC 审批按 `kind`/`status`/`tenant` 查询与分页 | `GET /api/v1/approvals` 当前返回全量 items，无过滤参数 | P10 队列无法可靠只取市场审批 | API 扩展或 MKT 聚合接口；权限与租户过滤 | OPEN |
| TG-02 | 能力投影接口 | 无 `me/capabilities` 类接口 | P01/P02/P04 等按钮可用性依赖客户端推断（不允许） | `mkt.me.capabilities` 或由每个对象响应内嵌 capabilities | OPEN |
| TG-03 | ShareGrant 撤销接口 | 代码中未见 share 路由；C-04 未关闭 | P02/P13 撤权按钮/横幅 | AST/SEC 契约与 Action 注册 | OPEN |
| TG-04 | 审计事件市场域扩展 | `audit/events` 写 run_ledger，字段/筛选与市场事件不完全匹配 | P14 事件类型/筛选/完整性 | 市场审计事件 schema、筛选、eventHash 链、导出任务 | OPEN |
| TG-05 | Marketplace 对象 ADR | 未实现；REQ-MKT 要求对象模型/审批/获取/跨域契约先 ADR | 全部 MKT 页面与 API | ADR：Listing/Revision/Acquisition/Snapshot、幂等、投影、两阶段状态 | OPEN（阶段三前置） |
| TG-06 | SEC Principal/Decision 契约（C-02） | 未关闭 | 身份/授权/审计关联 | 采用既有 principal-v1/decision-v1 或关闭 C-02 | OPEN（上游） |
| TG-07 | RBR 依赖闭包/评估证据查询（C-06） | 未关闭 | 来源资格与详情证据 | 按 rolePackage/release/ev 精确查询与 digest 校验 | OPEN（上游） |
| TG-08 | 安装受理两阶段投影（Approval CONSUMED → Execution → Snapshot） | SEC/RBR 契约需对齐（C-03） | P09/P13 状态与 UNKNOWN 对账 | 投影时序、receipt、唯一副作用 | OPEN（上游） |
| TG-09 | MKT Action 注册与审批 kind 的正式登记 | SEC 注册表仅 6 个 mkt Action；kind 枚举未含 `market-listing-review` | 全部 MKT 页面权限与 P06/P07/P10/P11 队列 | 注册表登记清单 + kind 枚举变更 + 版本号与兼容映射 | OPEN（阶段三前置，对应 OQ-13/OQ-14） |
| TG-10 | 版本化 Preset 指针 | `compileDshPackage` 生成 `preset-${roleId}` 并设 registry default；多版本激活可能覆盖旧版本 | Session 需按 release digest 选精确 preset | 版本化 preset ID（如 `roleId@contentDigest`）或会话级 binding | OPEN（Architect，由 PD 提议） |
| TG-11 | 会话级 overlay 能力 | `skill-registry`／`permission-pep` config 为 preset 级；按 Grant 裁剪需 session-scoped overlay | 能力裁剪、Skill 可见性 | DSH 支持 session overlay 或 SDK 按会话传参；否则退化为 PEP 运行时拒绝 | OPEN（Architect + DSH，由 PD 提议） |
| TG-12 | Skill 内容解析与版本绑定 | `skill-registry` 只拿 assetId；内容从 artifact 解包/挂载还是资产存储解析未定 | Skill 加载与审计 | 绑定 Release digest、禁止 latest；明确解析路径 | OPEN（Architect，由 PD 提议） |
| TG-13 | Tool 实现归属与下发形态 | 哪些工具由 DSH base／MCP connector 提供，哪些是随 Release 打包的 MCP Server／插件；下发 manifest/连接描述还是实现代码 | 工具加载、验签、secret 边界 | 分类清单 + digest/签名/secretRef/风险分级 | OPEN（Architect，由 PD 提议） |

> TG-10～TG-13 由 Product Designer 的运行时加载分析提出（复用 DSH 原生 Agent Preset／Cordis／skill-registry／permission-pep；区分「下发 distribution」与「加载 activation」）；属阶段三 Architect 技术域，PD 不自行决定实现方式。完整「下发/加载」模型暂作为 Architect 输入归档，阶段三再细化。

## 3. 歧义处理原则

1. 任何未决项**不阻塞阶段二交付**（设计已给出最小假设与标注），但 `Blocker` 项必须在阶段五基线冻结前关闭。
2. 未决项影响页面行为时，页面显式显示“按最小假设/待确认”，不把假设写成事实。
3. 不在本设计包内修改 SEC 注册表、共享契约、Migration 或生产代码；相关 Action 保持 `PROPOSED_NOT_REGISTERED`。
4. 确认结果由 Manager 写入 Decision Log，并回写本文件状态（RESOLVED / DEFERRED / SUPERSEDED）。

## 4. 建议 Human 决策顺序（供 Manager 组织评审）

1. **OQ-05 可见范围语义**（决定 P01/P02 的计数与能力表现，Blocker）。
2. **OQ-01 撤权角色/入口**（决定权限矩阵，Blocker）。
3. **OQ-13 SEC Action 注册 + OQ-14 审批 kind**（决定权限矩阵与审核/审批队列，Blocker，阶段三前置）。
4. **OQ-04 审核 quorum**（决定 P07 流程，Major）。
5. **OQ-02 升级审批 kind** + **OQ-03 文案统一**（决定 P10/P11 与术语，Major）。
6. **OQ-09 导出审批** / **OQ-10 历史可查范围** / **OQ-11 重新上架**（合规与状态机，Major）。
7. **OQ-06/07/08/12** 可在阶段三/四由 Architect 与 Manager 复核后确认。

## 5. 2026-11-11 Product Designer 建议（待 Human 确认）

> 以下为 Product Designer 建议，**待 Human 确认**；未确认前不得作为已批准决策写入 Decision Log。完整影响见 [product-mode-integration](./product-mode-integration.md)。

| OQ | 原问题 | 结论 | 新状态 |
|---|---|---|---|
| OQ-18 | 运行中任务遇撤权 | **建议立即终止**：拒绝新工具调用、安全点结束、标记 partial；已完成事实不改写 | PROPOSED（待确认，安全点见 OQ-30） |
| OQ-22 | 一期任务模式范围 | **Session + Event 都做**；Event 复用既有后台 Task→DSH 运行链路 | PROPOSED（待确认） |
| OQ-23 | Session 授权主体与期限 | **组织岗位 + 长期有效**（撤销/离岗失效）；**修正**原推荐中的“90 天” | PROPOSED（待确认） |
| OQ-24 | Session 池级部署记录 | **保留**池级部署/可用性记录，不绑定具体客户端，不产生 per-user 安装 | PROPOSED（待确认） |
| OQ-25 | Event 执行池与容量 | **池/标签**绑定，按舰队负载动态分配；无容量策略待定（OQ-34） | PROPOSED（待确认，粒度）/部分 OPEN |
| OQ-26 | 两类审批 kind | **分开**：`market-agent-grant` + `market-automation-subscribe`；上架审核 `market-listing-review` | PROPOSED（待确认） |
| OQ-27 | 高风险自动化人工复核 | **按风险分级强制复核**；PDP 判定 + PEP 阻断；判定/复核人/SLA 见 OQ-33 | PROPOSED（待确认，原则）/部分 OPEN |
| OQ-02 | 升级审批 kind | 由 OQ-26 结论**取代**：不再使用 `market-install`；升级走对应授权/订阅审批 | SUPERSEDED（待确认） |
| OQ-03 | 获取/安装/订阅文案 | 语义确定：Session=授权使用、Event=自动化订阅；具体界面文案随双端 IA 更新 | PROPOSED（待确认，语义） |
| OQ-15/16/17/19/20/21 | DSH 范围/粒度/入口/Task:Session/执行授权/任务信息 | Human 未逐项确认；本设计按“DSH 消费面 + 组织岗位授权 + DSH 启动 + 1 Task:1 Session + 授权时授予执行子集 + 轻量任务信息”作为最小假设 | PARTIAL（待 Human 复评） |

### 5.1 新增未决项

| ID | 问题 | 影响 | 决策人 | 状态 |
|---|---|---|---|---|
| OQ-28 | “组织岗位”数据源：SEC Principal/企业身份是否提供 org position 与人员归属同步？离岗如何自动失效？ | Grant 主体、DSH 可见性 | SEC + Architect | OPEN（Blocker） |
| OQ-29 | 已注册 DSH 资源的判定与证明：mTLS/节点身份/设备合规/租户绑定？未注册资源的 API 错误与 UI 表现？ | DSH 市场门禁、目录泄露风险 | Architect + SEC | OPEN（Blocker） |
| OQ-30 | “立即终止”的安全点定义：当前工具调用能否中断、外部副作用如何补偿、partial 输出如何标注与审计 | 运行安全、审计、补偿 | SEC + Architect | OPEN（Blocker） |
| OQ-31 | `market-install` 退役与历史审批/快照兼容：历史数据如何映射到 grant/subscribe？ | 迁移、审计连续性 | SEC + Manager | OPEN（Major） |
| OQ-32 | Event 一期触发类型：定时 + API 先行，事件总线/监控规则二期？ | 订阅表单、调度器能力 | Human + Architect | OPEN（Major） |
| OQ-33 | 高风险复核判定、复核人、SLA、超时与驳回后的业务影响 | PDP/PEP、DSH 复核 UI | Human + SEC | OPEN（Major） |
| OQ-34 | 执行池无容量策略：排队/拒绝/扩容/降级；告警与 SLA | Event 可用性 | Human + Architect | OPEN（Major） |
| OQ-35 | 能力裁剪粒度：Skill/Tool/上下文/数据范围是否都可裁剪；默认最小集是什么 | 授权表单、运行期 PEP | Human + SEC | OPEN（Major） |
| OQ-36 | 制品分发方式：池级预分发（资源提前缓存）/ 按需拉取 / 混合 | 启动可用性、缓存与验签 | Human + Architect | OPEN（Major） |
| OQ-45 | Session 执行位置：只允许用户当前已注册 DSH 资源 / 也允许后台托管会话（任意终端接入） | DSH 资源门禁、会话归属 | Human + Architect | OPEN（Major） |
| OQ-38 | 离线会话与立即终止：允许离线（租约到期 fail-closed）/ 必须在线 / 高风险禁止离线 | 撤权即时性、会话可用性 | Human + SEC | OPEN（Blocker） |
| OQ-39 | 池级部署技术映射：扩展现有 RuntimeAssignment（池内自动 Desired）/ 新增 PoolDeployment | FLT/AST 契约、审计 | Architect + Manager | OPEN（Major） |
| OQ-40 | 启动可用性判定：只要求用户当前资源可用 / 要求池整体达到 N 个 ready | 启动门禁、容量策略 | Human + Architect | OPEN（Major） |
| OQ-41 | 会话版本解析权威：默认用 Grant 固定版本，还是允许用户选择「已授权且已发布」的版本 | 用户所见版本与实际装配版本可能不一致（v1.2 显示 vs v1.3 装配） | 会话页版本展示、升级入口 | Human | OPEN（Major，由 PD 提议） |

### 5.2 需要在 BRB/Decision Log 同步的冲突

1. **BRB-R6 / BRB-E7** “撤权只影响后续” → 更新为“后续拒绝 + 运行中立即终止；已完成事实不改写”（M-07）。
2. **BRB §6 第 6 步 `kind=market-install`** → 由 `market-agent-grant` / `market-automation-subscribe` 取代（M-05）。
3. **BRB-D4 10 步 Demo** → 拆为 Session 线与 Event 线（DD-23，待 Human 复评）。

### 5.3 Manager 处置（2026-11-11，A 类设计层 OQ 关闭）

| OQ | 决策 | 状态 |
|---|---|---|
| OQ-31 | market-install 退役：历史审批/快照只读映射到 Grant/Subscription；新流程三 kind | RESOLVED（Manager） |
| OQ-32 | Event 一期触发：定时 + API 先行；事件总线/监控二期 | RESOLVED（Manager） |
| OQ-34 | 无容量：排队 + 告警 + TTL 拒绝；一期不自动扩缩容 | RESOLVED（Manager） |
| OQ-35 | 能力裁剪：Skill/Tool/上下文/数据范围均可裁剪；默认最小集由 Grant 声明 | RESOLVED（Manager） |
| OQ-36 | 制品分发：混合（池级预分发 + 按需兜底） | RESOLVED（Manager） |
| OQ-39 | 池级部署：扩展 RuntimeAssignment（池内自动 Desired） | RESOLVED（Manager） |
| OQ-40 | 启动可用性：只要求用户当前资源可用 | RESOLVED（Manager） |
| OQ-41 | 版本解析：Grant 固定版本，升级显式申请 | RESOLVED（Manager） |
| OQ-43 | 装载超时：强制项超时即失败，可选项超时降级记录 | RESOLVED（Manager） |

> B 类（OQ-28/29/30/33/37/38/42）待 Human 签批，见 [OQ 闭环与并行任务安排](./OQ-closure-and-parallel-plan.md) §2。C 类（OQ-29/42 实现细节）待 SEC/Architect。

### 5.4 B 类 Human 决策（2026-11-11 已批准，全按推荐）

| OQ | 决策 | 状态 |
|---|---|---|
| OQ-28 | A. SEC 从企业身份同步岗位/人员归属 | RESOLVED（Human） |
| OQ-29 | A. mTLS + 节点身份 + tenant；设备合规 informational | RESOLVED（Human） |
| OQ-30 | A. 当前工具调用完成后停止新调用；外部副作用补偿 | RESOLVED（Human） |
| OQ-33 | A. 按风险分级；PDP 判定 + PEP 阻断；人工复核后才生效 | RESOLVED（Human） |
| OQ-45 | A. 只允许用户已注册 DSH 资源 | RESOLVED（Human） |
| OQ-38 | A. 高风险禁止离线；低风险租约到期 fail-closed | RESOLVED（Human） |
| OQ-42 | A. 复用 Release Ed25519，扩展 keyId/用途隔离 | RESOLVED（Human） |

> C 类（OQ-29/42 实现细节）待 SEC/Architect；OQ-28 数据源接入待 SEC 实施。

### 5.5 OQ 编号消歧（2026-11-11）

发现 OQ-36～41 存在**两套定义**：Architect 契约口径 vs Manager 后加口径。**以 Architect 契约口径为权威**（22 份契约引用），Manager 后加项重编号为 **OQ-44～49**：

| 旧（Manager 后加） | 新编号 | 主题 |
|---|---|---|
| OQ-36 | **OQ-44** | 制品分发方式（池级预分发 / 按需拉取 / 混合） |
| OQ-37 | **OQ-45** | Session 执行位置（仅已注册 DSH 资源 / 后台托管） |
| OQ-38 | **OQ-46** | 离线会话与立即终止 |
| OQ-39 | **OQ-47** | 池级部署技术映射 |
| OQ-40 | **OQ-48** | 启动可用性判定 |
| OQ-41 | **OQ-49** | 会话版本解析权威 |

**权威 OQ-36～43（Architect 契约口径）**：

| OQ | 主题 |
|---|---|
| OQ-36 | 强制/可选最终清单（Role/Skill/Model 强制边界；KB/Memory 降级） |
| OQ-37 | 本地工具允许范围与执行器形态 |
| OQ-38 | 本地工具参数约束/证据粒度/离线 |
| OQ-39 | KB connector 过滤契约/检索审计/数据边界 |
| OQ-40 | Model profile/端点/密钥/数据外发 |
| OQ-41 | Memory 同意/租户边界/清除 |
| OQ-42 | SessionManifest 签名密钥/验签/防重放 |
| OQ-43 | 装载超时/重试/PARTIAL 策略 |

> 上述 OQ-36～43 状态以 §5.1 表为准；OQ-44～49 的决议见 §5.3/§5.4（对应旧编号）。PD 交付中若引用 OQ-36，请按本表口径理解。

## 6. 2026-11-11 会话资源下发/装载决策与新增未决项

> Product Designer 提议（待 Human 确认）：Grant 固定版本、Tool/Policy/Runtime 强制 fail-closed、Tool 统一 Gateway 引用并支持本地执行、KB/Model secret broker + 短期 token、Ready 需签名证据、8 步交付流程。完整设计见 [session-resource-delivery](./session-resource-delivery.md)。

### 6.1 已确认

| 事项 | 结论 |
|---|---|
| 版本解析 | 会话默认 Grant 固定版本；禁止客户端指定未发布版本/latest |
| 资源强制 | Tool / Policy / Runtime 缺失 fail-closed |
| Tool 交付 | Gateway 统一引用；执行模式 GATEWAY / LOCAL / CONNECTOR；本地工具用 ToolGrant + 本地 PEP + 签名证据 |
| KB/Model 凭证 | secret broker + 短期 token；Manifest 仅引用 |
| Ready | 签名/可验证装载证据（digest/connector/PEP/版本），校验后激活 Lease |
| 交付流程 | 8 步：选择→创建 Session→解析版本→解析依赖→权限计算→SessionManifest→装载→Ready |

### 6.2 新增未决项

| ID | 问题 | 影响 | 决策人 | 状态 |
|---|---|---|---|---|
| OQ-36 | 强制/可选最终清单：RoleDefinition/Skill/Model 是否强制？KB/Memory 是否允许降级？ | Ready 门禁、失败策略 | Human + Architect | OPEN（Major） |
| OQ-37 | 本地工具允许范围与执行器形态：受管设备/专用 worker；DSH 内置受信组件/独立 daemon？ | 本地执行安全 | Human + SEC | OPEN（Blocker） |
| OQ-38 | 本地工具参数约束（路径/命令/域名/设备白名单）、证据粒度（哈希/全文）、离线执行策略 | 本地工具风险与审计 | SEC + Architect | OPEN（Major） |
| OQ-39 | KB connector 过滤契约、检索审计、数据边界 | KB 装载与合规 | Architect | OPEN（Major） |
| OQ-40 | Model profile/端点/密钥与数据外发契约 | Model 装载与数据安全 | Architect + SEC | OPEN（Major） |
| OQ-41 | Memory 同意、租户边界、清除与审计 | 隐私与会话上下文 | Human + SEC | OPEN（Blocker） |
| OQ-42 | SessionManifest 签名密钥、验证、防重放与时钟偏差 | 会话信任链 | Architect + SEC | OPEN（Blocker） |
| OQ-43 | 装载超时/重试/PARTIAL 策略；可选资源降级如何呈现 | Ready 语义 | Human + Architect | OPEN（Major） |

## 7. OQ 编号更名对照（2026-11-14，追加；不改写上文）

> 本节只追加，上文原行一律不改。依据：Manager 裁定 2026-11-14 00:24（`decisions/decision-log-2026-11-13.md` L428–L444，裁定 1）；QA 只读盘点 `qa/mgr04-residual-inventory-2026-11-14.md`（sha256 `8b4853bf59772876a3243c871be507575963a45b1d8e3d94e9f94274af063828`）§2。只改编号，不改内容；`decision-log.md` §J L111–L114 按旧号记录的 Manager 关闭与 Human 批准，内容不变，编号按下表映射。

### 7.1 更名对照（OQ-36～41 撞号）

Architect 契约口径保留原号，Manager 后加口径改用新号。核对：OQ-44、OQ-46～49 在仓库中只被用于下表 Manager 口径主题（§5.5 L160–L165 映射、`architect/contract-rework/final-round/p6-new-oq-and-renumber.md`、`pd-run/` 下 OQ-46 引用），无他用。

| 旧号 | 新号 | 原登记位置（节号 + 行号） | 标题 | 口径归属 |
|---|---|---|---|---|
| OQ-36 | **OQ-44** | §5.1 L111（定义）；§5.3 L132（RESOLVED，Manager）；§5.5 L160（映射） | 制品分发方式：池级预分发 / 按需拉取 / 混合 | Manager 后加 → 新号 |
| OQ-37 | **OQ-45** | §5.1 L112（定义，已写为 OQ-45）；§5.4 L148（RESOLVED，Human，已写为 OQ-45）；§5.5 L161（映射） | Session 执行位置 | Manager 后加 → 新号 |
| OQ-38 | **OQ-46** | §5.1 L113（定义）；§5.4 L149（RESOLVED，Human）；§5.5 L162（映射） | 离线会话与立即终止 | Manager 后加 → 新号 |
| OQ-39 | **OQ-47** | §5.1 L114（定义）；§5.3 L133（RESOLVED，Manager）；§5.5 L163（映射） | 池级部署技术映射 | Manager 后加 → 新号 |
| OQ-40 | **OQ-48** | §5.1 L115（定义）；§5.3 L134（RESOLVED，Manager）；§5.5 L164（映射） | 启动可用性判定 | Manager 后加 → 新号 |
| OQ-41 | **OQ-49** | §5.1 L116（定义）；§5.3 L135（RESOLVED，Manager）；§5.5 L165（映射） | 会话版本解析权威 | Manager 后加 → 新号 |
| OQ-36 | OQ-36（不变） | §5.5 L171；§6.2 L201 | 强制/可选最终清单 | Architect 契约 → 原号 |
| OQ-37 | OQ-37（不变） | §5.5 L172；§6.2 L202 | 本地工具允许范围与执行器形态 | Architect 契约 → 原号 |
| OQ-38 | OQ-38（不变） | §5.5 L173；§6.2 L203 | 本地工具参数约束/证据粒度/离线 | Architect 契约 → 原号 |
| OQ-39 | OQ-39（不变） | §5.5 L174；§6.2 L204 | KB connector 过滤契约/检索审计/数据边界 | Architect 契约 → 原号 |
| OQ-40 | OQ-40（不变） | §5.5 L175；§6.2 L205 | Model profile/端点/密钥/数据外发 | Architect 契约 → 原号 |
| OQ-41 | OQ-41（不变） | §5.5 L176；§6.2 L206 | Memory 同意/租户边界/清除 | Architect 契约 → 原号 |

补充：L138 的简写「B 类（OQ-28/29/30/33/37/38/42）」中，37 读作 **OQ-45**，38 读作 **OQ-46**，其余不变。

### 7.2 同号重复登记 / 状态矛盾（编号不改，只写明当前以哪一行为准）

| 编号 | 出现行 | 当前有效状态以哪一行为准 | 说明 |
|---|---|---|---|
| OQ-02 | §1 L14 OPEN；§5 L95 SUPERSEDED（待确认） | **L95**（L7 声明 §5 优先） | L95 写明由 OQ-26 取代；OQ-26 已关闭（见下），OQ-02 的 SUPERSEDED 是否随之正式成立：**待核** |
| OQ-03 | §1 L15 OPEN；§5 L96 PROPOSED（语义） | **待核**（L7 的「以 §5 为准」未列 OQ-03；按同节惯例倾向 L96） | 是否已有 Human 确认：**待核** |
| OQ-18 | §1 L30 OPEN；§5 L88 PROPOSED | **L88**（L7） | 内容与 `decision-log.md` L29 M-07（CONFIRMED）一致，但决策日志未写明 OQ-18 关闭：**待核** |
| OQ-22 | §1 L34 OPEN；§5 L89 PROPOSED | **L89**（L7） | 内容对应 `decision-log.md` L23 M-01（CONFIRMED），未见 OQ 号入账：**待核** |
| OQ-23 | §1 L35 OPEN；§5 L90 PROPOSED | **L90**（L7） | 内容对应 `decision-log.md` L24 M-02（CONFIRMED），未见 OQ 号入账：**待核** |
| OQ-24 | §1 L36 OPEN；§5 L91 PROPOSED | **L91**（L7） | 内容对应 `decision-log.md` L25 M-03（CONFIRMED），未见 OQ 号入账：**待核** |
| OQ-25 | §1 L37 OPEN；§5 L92 PROPOSED/部分 OPEN | **L92**（L7） | 绑定粒度对应 M-04（`decision-log.md` L26）；无容量部分见 OQ-34（L130 RESOLVED）。整体是否关闭：**待核** |
| OQ-26 | §1 L38 OPEN；§5 L93 PROPOSED | **已关闭**：`decisions/decision-log-2026-11-13.md` L213（实质即 M-05） | L38/L93 均未回写 |
| OQ-27 | §1 L39 OPEN；§5 L94 PROPOSED/部分 OPEN | **L94**（L7） | 原则对应 M-06（`decision-log.md` L28）；判定/复核人/SLA 见 OQ-33（L147 RESOLVED）。整体是否关闭：**待核** |
| OQ-28、29、30、33 | §5.1 L103、L104、L105、L108 OPEN；§5.4 L144–L147 RESOLVED（Human） | **L144–L147** | 定义行状态未回写；OQ-29 实现细节仍待 SEC/Architect（L152） |
| OQ-31、32、34、35 | §5.1 L106、L107、L109、L110 OPEN；§5.3 L128–L131 RESOLVED（Manager） | **L128–L131** | 定义行状态未回写；OQ-32/34 具体参数待 SEC/Architect（`OQ-closure-and-parallel-plan.md` L38） |
| OQ-45 | §5.1 L112 OPEN（Major）；§5.4 L148 RESOLVED（Human） | **L148** | 定义行状态未回写 |
| OQ-42 | §5.4 L150 RESOLVED（Human）；§5.5 L177、§6.2 L207 OPEN（Blocker） | **L150**（签名密钥体系：A. 复用 Release Ed25519） | L152 写明实现细节仍待 SEC/Architect；L207 所列验签/防重放/时钟偏差是否全部被 L150 覆盖：**待核** |
| OQ-43 | §5.3 L136 RESOLVED（Manager）；§5.5 L178、§6.2 L208 OPEN（Major） | **L136** | 具体超时值待 SEC/Architect（`OQ-closure-and-parallel-plan.md` L38）。另：`architect/immediate-termination.md` §11 的 OQ-43（终止宽限）与此撞号，不在本节范围：**待核** |

### 7.3 L180 节号疑点

L180 写「上述 OQ-36～43 状态以 §5.1 表为准」。但 §5.1（L111–L116）放的是 Manager 后加口径行（已更名为 OQ-44～49）；Architect 口径 OQ-36～43 带状态的定义表在 §6.2（L201–L208）。疑为「§6.2」之误：**待核**（由 Architect/Manager 确认，L180 原文不改）。在确认之前，按裁定 1，Architect 口径 OQ-36～41 的状态读 §6.2 L201–L206，OQ-42、OQ-43 按 7.2 表读。

### 7.4 TC-MGR-07 编号口径裁定（2026-11-16，追加；不改写上文）

> 本节只追加。依据：Manager 裁定 2026-11-14 00:24（`decisions/decision-log-2026-11-13.md` L428–L444，裁定 1）及其「未执行，留待后续」条（同文件 L440–L443）、TC-MGR-07 范围（同文件 L494–L501）；QA 只读盘点 `qa/mgr04-residual-inventory-2026-11-14.md` §2.3、§3.4、§3.5、§6。本节只定「怎么读」，不改写任何原行的编号。路径相对 `.tasks/review/EAAGP-004-v2/`，另行注明的除外。

1. **L180 节号（§7.3 的「待核」项）→ 关闭：读作 §6.2。**
   - §5.1（L99–L116）是 Manager 后加口径行：其中 OQ-36、OQ-38～41 仍是旧号，OQ-45 是更名后的项，且没有 OQ-42、OQ-43 两行，不能作为权威 OQ-36～43 的状态来源。
   - 权威 OQ-36～43 的带状态定义表在 §6.2（L197–L208）。故 L180「上述 OQ-36～43 状态以 §5.1 表为准」中的「§5.1」读作「§6.2」；OQ-42、OQ-43 再按 §7.2 与下面第 2 条。
   - L180 原文不改；§7.3 保留为历史记录，其「待核」由本条关闭。
2. **OQ-42 / OQ-43 状态冲突（§7.2 两行）→ 确认 §7.2 结论为最终口径，不再标「待核」。**
   - OQ-42：有效状态为 §5.4 **L150 RESOLVED（Human）**；§5.5 L177、§6.2 L207 的 `OPEN（Blocker）` 是同一主题的陈旧状态行，保留原样不回写。
   - OQ-43：有效状态为 §5.3 **L136 RESOLVED（Manager）**；§5.5 L178、§6.2 L208 的 `OPEN（Major）` 同为陈旧状态行，保留原样不回写。
   - 撞号另算：`architect/immediate-termination.md` §11 L310 的「OQ-43 终止宽限」不是本表的 OQ-43（装载超时），按该文件 2026-11-16 编号注处理（拟 OQ-50／OQ-51，`proposed`，待 li）。§7.2 OQ-42 行末「L207 所列验签/防重放/时钟偏差是否全部被 L150 覆盖：待核」不在本条关闭范围，仍待 SEC／Architect。
3. **U6 斜杠简写 7 行 → 按集合来源定读法（只定读法，不改原文）。**

   | 行 | 周边集合 | 有效读法 |
   |---|---|---|
   | `decision-log.md:84`（§G ADR 签批） | OQ-28/29/30/31/32/33/34/37/38/42/43 | 旧号集合：37 读 **OQ-45**，38 读 **OQ-46** |
   | `decision-log.md:109`（§I T4 审批） | 同上 | 同上 |
   | `T4-task-order-index.md:50` | 同上 | 同上 |
   | `docs/方案冲突与差距清单.md:138` | 同上 | 同上 |
   | `architect/architecture-design-package.md:469`（§8.3） | OQ-28…35/37/38/42/43 | 同一旧号模板：37 读 **OQ-45**，38 读 **OQ-46** |
   | `architect/architecture-design-package.md:521`（§10.2 Runtime/DSH 行） | 「本地 PEP、终止/离线」→ OQ-30/37/38/42/43 | 原义：37/38 指权威 **OQ-37／OQ-38**（本地工具） |
   | `architect/module-impact-plans/runtime-dsh.md:66`（依赖行） | Human（OQ-30/37/38/42） | 原义：同文件 L87 亦作本地工具 |

   判据：前 5 行的集合与 `decision-log.md:84`（写于 §J OQ 闭环 L111 之前）逐字相同（含 31/32/34/35 这些已关闭旧号），属 2026-11-11 旧号模板的复制；后 2 行上下文明确落在本地工具／本地 PEP。原文一律不改。
4. **U5 子主题 14 处 → 本卡不改写（NOT DO）。**
   - 14 处指 `architect/immediate-termination.md:308`、`architect/scheduling-and-capacity.md:289`，以及 p6／QA／汇总里的 12 处原文锚点或元引用（`qa/mgr04-residual-inventory-2026-11-14.md` §3.4 #13/#14/#18/#20/#25/#29/#40/#43/#52/#53/#64/#69）。
   - 不改写的理由：① 裁定 1 只裁定 OQ-36～41 的 Manager 口径改号，未裁定子项命名；② p6 全文状态为 `proposed`（p6 L3），P-OQ-07／P-OQ-08 未应用，Human 未决定；③ 12 处是「原文锚点／元引用」，改写会使引文与原行不一致；④ 两处契约行中，`immediate-termination.md:308` 已于 2026-11-14 加注（读作权威 OQ-37，不是 OQ-45），`scheduling-and-capacity.md:289` 因该文件工作区有他方未提交修改（`git status` 为 ` M`）按 decision-log L441 未写。
   - 若日后 Human 采纳 p6 §2.3，应按 p6 §4 的补丁单独开卡执行；不在本文件补写。

## 8. 2026-12-04 设计处置：OQ 状态对账（追加；不改写上文任何原行）

- 依据：`decisions/decision-log-2026-11-13.md`（下称 DL）`:212-215`、`:1077-1083`、`:1088-1103`；QA 独立评审 2026-12-04（结论「004-v2 产品方案可冻结，先对账 open-questions 与 decision-log 不一致项」）；`docs/ops/post-p1-decisions-2026-12-01.md`。
- 规则：DL 为权威；本表只追加「现行状态/依据」，上文 OPEN/PROPOSED 行保留原样；冻结评审引用本表，不引用陈旧行。
- 对账表：

| OQ | 上文原状态（保留） | 现行状态 | 依据／说明 |
|---|---|---|---|
| OQ-14 | §1 L26 OPEN（Blocker） | **CLOSED** | DL:212：已由 D3 + M-05 取代，现行 MKT 路由已对齐三类 kind。 |
| OQ-26 | §1 L38 OPEN / §5 L93 PROPOSED | **CLOSED** | DL:213：实质即 M-05（`market-agent-grant` + `market-automation-subscribe`；`market-install` 退役）。 |
| OQ-13 | §1 L25 OPEN（Blocker） | **PARTIAL** | DL:214：C-01 已批准新增 `mkt.*`；剩余归 SEC（注册表仍 proposed、`mkt.listing.read` 未登记、owner 字段缺失、`package.*`/`mkt.task.start` 冲突）。 |
| OQ-02 | §1 L14 OPEN / §5 L95 SUPERSEDED（待确认） | **SUPERSEDED** | 由 OQ-26/M-05 取代；OQ-26 已 CLOSED（DL:213）。 |
| OQ-42 | §6.2 L207 OPEN（Blocker） | **RESOLVED（Human）** | §5.4 L150；§7.4 已确认以 L150 为准；验签/防重放/时钟容差实现细节仍待 SEC/Architect。 |
| OQ-43 | §6.2 L208 OPEN（Major） | **RESOLVED（Manager）** | §5.3 L136；§7.4 已确认以 L136 为准；具体超时值待 SEC/Architect。 |
| OQ-01 | §1 L13 OPEN（Blocker） | **OPEN（Blocker，待 Human）** | 撤权入口/角色未定；市场链 2026-12-01「暂不完成」只降低优先级，不自动关闭。 |
| OQ-05 | §1 L17 OPEN（Blocker） | **OPEN（Blocker，待 Human）** | 目录可见范围语义未定；同上，不自动关闭。 |
| OQ-37 | §6.2 L202 OPEN（Blocker） | **OPEN（Blocker，部分覆盖）** | 本地工具允许范围/执行器形态未定；2026-11-17 H-SEC-04「R1 白名单一期为空」只覆盖离线租约，不覆盖执行器形态。 |

- **冻结口径（建议 Human 确认）**：v2 只冻产品方案（BRB/IA/页面/交互/状态矩阵/追溯矩阵）；OQ-01/05/13/37 若暂不关闭，随 2026-12-01「市场链暂不完成」标 **DEFERRED** 并写明恢复条件；冻结记录不得写成「全部 OQ 已关闭」。
- **2026-12-01 决策**：v2 工件市场链暂不完成；C1（enforce）/C4（AC7/AC8 部署窗口）维持 shadow；生产准入 **NOT ADMITTED**——设计冻结不等于生产验收。
- 关联：`.tasks/review/dsh-advisory-opinion-2026-12-04.md` §2；`.tasks/review/EAAGP-004-v2/acceptance-pack-001-003-2026-11-14.md` 2026-12-04 注记。
