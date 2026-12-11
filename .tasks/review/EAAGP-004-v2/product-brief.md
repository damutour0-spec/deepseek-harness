# Product Brief — Enterprise Agent Marketplace（EAAGP-004-v2 阶段二）

- 文档状态：DRAFT（阶段二交付，待 Human 评审点一/二/三确认，未冻结基线）
- 任务：EAAGP-004-v2（EAAGP-HAS V1.2 六阶段重做）
- 主责：Product Designer Agent
- 流程负责人：Manager Agent
- 上游输入：[Business Requirement Brief](./business-requirement-brief.md)（Human 2026-11-10 确认 5 项决策）
- 依据：[设计协作规范](../../../docs/collaboration/06-DESIGN-COLLABORATION.md) §2.3/§4 阶段二/§6、[Product Designer 提示词](../../../docs/collaboration/prompts/PRODUCT-DESIGNER-AGENT.md)、[REQ-MKT 需求基线](../../../docs/requirements/REQ-MKT-enterprise-agent-marketplace.md)
- 边界：本文件只定义产品方向与范围；技术架构、数据模型、API 契约由 Architect 在阶段三确认；本文件不构成设计基线批准。

## 1. 一句话定位

**Enterprise Agent Marketplace 是 EAAGP 治理能力的“内部目录 + 受控分发入口”**：发布方把已经冻结、构建、评估、发布完成的岗位能力以“受控投影 Listing”展示出来；使用方在授权范围内发现、核对证据、提交获取/升级申请；审批、安装、运行、撤权、下架全部复用 EAAGP 既有治理链，Marketplace 自身不产生第二套资产、发布或执行体系。

### 产品目标（按优先级）

1. **可发现**：让企业内业务方能在 1 分钟内找到“能解决我场景的岗位”，并看懂它到底绑定了哪个版本、哪次评估、需要什么数据和权限。
2. **可信任**：让每一条上架信息都能回查真实治理对象（RolePackage / PackageRelease / EvaluationRun / Approval / Assignment），页面不出现无法追溯的“市场条目”。
3. **可受控获取**：把“看到 → 申请 → 审批 → 安装 → ready → 升级/撤权/下架”的事实分开呈现，绝不把“受理”包装成“可用”。
4. **可审计**：每一个上架、审核、敏感查看、申请、审批、安装、升级、撤权、下架事实都可查、可关联、导出需再授权。

### 非目标（一期明确不做）

- 不做公开互联网市场、计费分账、开发者收益、评论评分（REQ-MKT 非范围 + BRB §4）。
- 不做任意代码/Bundle 上传与执行入口，不提供绕过资产冻结、构建、评估、签名、审批、Assignment 的“一键上架/一键安装”。
- 不复制 Tool / Skill / RolePackage / Artifact / Secret 存储；Listing 只保存引用与展示元数据。
- 不做静默自动升级、不做安装即获得业务数据权限、不做跨租户共享（二期）。
- 不在缺少真实后端与 PEP 时，用静态卡片或 Mock 安装结果冒充 Marketplace（本阶段交付物为**原型**，页面已明确标注）。

## 2. 业务价值

| 对象 | 当前痛点（无 Marketplace） | Marketplace 一期价值 | 可度量的产品信号 |
|---|---|---|---|
| 发布方／岗位负责人 | 岗位能力“藏在发布系统里”，业务方反复来问；说明、场景、风险靠口头与群消息 | 一次上架、按修订维护展示信息；证据自动来自 RBR/EVA，无需再贴一遍 | 上架草稿一次通过率、审核驳回原因分布、修订发布耗时 |
| 业务用户／租户管理员 | 不知道有哪些岗位可用、是否可信、如何申请；靠人找人 | 单租户目录按领域/场景/风险/兼容性检索；详情直接展示固定版本、评估、数据范围、风险；在线提交申请并跟踪到 ready | 目录到申请的转化、申请一次通过率、从申请到 ready 的时长 |
| 审批人 | 审批对象是“别人转发的截图/包名”，无法确认版本与范围 | 审批详情绑定固定 revision + digest + 数据范围 + 目标环境，参数变化自动失效重审 | 审批退回率、审批绑定的 digest 一致性 |
| Marketplace 审核方 | 上架没有统一入口与标准，质量参差 | 统一审核队列、元数据完整性/证据/可见范围/风险清单化核对、职责分离 | 审核 SLA、必填缺失拦截数 |
| 审计员／安全 | 市场行为散落在多个系统，难以串起“谁在何时获取/安装了哪个版本” | 一次查询串起 Listing→Revision→申请→审批→快照→Assignment→撤权/下架事实 | 审计事件完整率、导出再授权记录 |
| 治理平台（EAAGP） | 新增“分发”诉求容易诱使团队另建资产/发布体系 | 以投影方式扩展治理链，新增对象最少 | 新增资产/Secret 存储数 = 0；双轨状态伪 ready 数 = 0 |

## 3. 使用角色与关键场景

| 角色 | 典型场景（Job to be done） | 主要页面 | 关键权限（与 SEC 一致） |
|---|---|---|---|
| 发布方／岗位负责人 | “质量异常分析岗位 v1.2 已完成构建与评估，我要把它放到内部目录，并写清适用场景与风险。” | 我的上架、上架编辑器、审核详情（只读） | `mkt.listing.create/update/submit`；不能审批自己的上架 |
| Marketplace 审核方 | “这个 Listing 的元数据、评估证据、可见范围和数据范围声明是否合格？” | 上架审核队列、审核详情 | `mkt.listing.review`；不得与发布方为同一主体（职责分离） |
| 业务用户／租户管理员 | “生产部要做质量异常分析，我搜到 3 个岗位，比较后申请获取其中固定版本。” | 市场目录、条目详情、申请表单、我的获取、申请详情 | `mkt.catalog.read`、`mkt.install.request`；安装不自动获得执行权 |
| 审批人 | “申请要访问 QMS-READ 生产数据，目标环境是否合规？版本是否固定？” | 市场审批队列、审批详情（SEC 复用） | `mkt.install.approve`；职责分离 + nonce 消费 |
| 安装执行者（系统/运维） | “审批通过后生成快照，调用 RBR Release 与 Fleet Assignment，等待真实 Observed。” | 安装与运行、安装详情（只读） | `mkt.install.execute`（服务身份）；页面只读投影 |
| 审计员 | “谁在什么时候把哪个版本上架、谁批准了安装、是否发生撤权？” | 市场审计 | `mkt.audit.read`；敏感原文/导出需再授权 |
| 授权管理员（撤权） | “撤回生产部对该岗位的授权，后续申请和执行应拒绝。” | 条目详情·授权面板、安装详情 | 复用 `ast.share.revoke`（C-04 未关闭，见 [open-questions](./open-questions.md)） |

> 同一用户可拥有多个角色；页面按“当前身份的可见/可申请/可安装/可执行能力投影”决定入口与按钮，不以隐藏菜单代替 PEP。

## 4. 产品设计原则（决定页面怎么长）

1. **投影，不复制**（BRB-D1）：详情页所有权威字段带 `来源 + digest + 版本`；页面不提供上传资产、编辑产物、改评估结果的控件，只提供“引用/查看/下钻”。
2. **固定版本优先**（REQ-MKT-006 / BRB-R4）：目录卡片、详情、申请、审批、快照全部显示精确 `revision / releaseId / contentDigest`；没有 `latest` 入口，没有“自动升级”开关。
3. **能力分层**（REQ-MKT-009 / BRB-R6）：可见、可申请、可安装、可执行在界面上是四个独立标识；“获取/安装成功”不显示为“有执行权限”。
4. **状态诚实**（REQ-MKT-008 / BRB-E6）：申请受理、审批通过、Release 已交付、Assignment Desired、Observed、ready 分别展示；无权威回执时显示 `UNKNOWN / 处理中`，不伪造成功。
5. **防枚举**（REQ-MKT-004 / BRB-E2）：目录计数、分页、筛选、详情、错误消息对无权限条目与不存在条目保持同一表现（统一 404 语义），不泄露存在性。
6. **可追溯**（REQ-MKT-010）：每个业务动作在页面显示关联 `requestId / traceId / approvalId / snapshotId / auditEventId`，审计页可反查。
7. **少新建概念**（BRB-D3）：审批复用 SEC，安装复用 RBR/Fleet，撤权复用 AST ShareGrant；MKT 只新增 Listing、ListingRevision、AcquisitionRequest、InstallSnapshot 四个业务对象（对象模型以阶段三 ADR 为准）。

## 5. 一期范围

**范围内**（对应 BRB §4、§6 10 步）：

| 能力组 | 产品能力 |
|---|---|
| 上架 | 从合格来源创建 Listing 草稿；维护展示元数据（标题/说明/场景/输入输出/owner/支持/许可来源/风险/数据范围/截图/版本说明）；草稿修订；提交审核；创建新修订而非原地改已发布内容 |
| 审核 | 待审队列；元数据/证据/可见范围/风险核对；通过、驳回；职责分离；下架 |
| 发现 | 单租户目录；关键字/领域/场景/标签/所有者/风险/兼容性/授权范围筛选；游标分页；空/失败/无权限真实状态 |
| 详情 | 固定版本与 digest、依赖闭包摘要、Runtime 兼容性、评估证据（通过/样本不足/stale/未知）、权限与数据风险、可见/可申请/可安装/可执行能力、修订历史、授权范围 |
| 申请 | ACQUIRE / UPGRADE 申请；绑定申请人、租户、revision、目标环境、数据范围、用途、payloadHash；幂等与同键异载荷 409；参数变化使旧审批失效 |
| 审批 | 复用 SEC 审批链（`kind=market-listing-review` 上架；`kind=market-install` 安装/升级）；职责分离；队列与详情 |
| 安装 | 生成 InstallSnapshot → 调用 PackageRelease 与 RuntimeAssignment；受理/审批/Desired/Observed/ready 分离；UNKNOWN 显示与对账 |
| 升级 | 新来源、新评估、新 Revision、新申请、新审批、新快照；禁止静默替换 |
| 撤权/下架 | 撤权后新申请/执行 DENY，历史保留；下架后目录隐藏，历史安装/运行/审计可授权查询 |
| 审计 | 上架、审核、敏感查看、申请、审批、获取、安装、升级、撤权、下架事实查询；导出再授权并记录 |

**范围外**：见 §1 非目标；跨租户共享（二期）、评价反馈（二期）、计费（不做）。

## 6. 成功度量（一期 Demo 可验证）

| # | 度量 | 目标 | 验证方式 |
|---|---|---|---|
| M-1 | 10 步 Demo 可逐步走查 | 10/10 步有页面、操作、状态与预期；每步至少 1 个反例 | DEMO 走查记录（[business-flow](./business-flow.md) §5 + [interactive-prototype](./interactive-prototype.md) §5） |
| M-2 | 关键结论可回查真实治理对象 | 详情/审批/安装页 100% 显示来源 ID + digest | 原型页面 + Design Handoff 字段映射 |
| M-3 | 状态覆盖 | 正常/空/加载/错误/无权限/冲突/stale/UNKNOWN 8 类 × 14 页均有定义 | [ui-state-matrix](./ui-state-matrix.md) |
| M-4 | 不伪造 ready | 无 Observed 时页面不存在“安装成功/已就绪”绿色结论 | 原型 P12/P13 的 UNKNOWN 状态与状态机 |
| M-5 | 规则可追溯 | REQ-MKT-001～010 全部映射到功能/页面/规则/API | [traceability-matrix](./traceability-matrix.md) |
| M-6 | 无第二套资产入口 | 页面不存在上传资产、编辑产物、直写节点控件 | 页面清单 + 交互规格审查 |

## 7. 依赖与约束

| 依赖 | 影响的产品决策 | 状态 |
|---|---|---|
| SEC 审批链 `kind=market-listing-review` / `market-install` | 审核页与审批页复用 SEC 队列与决策；页面需显示 approvalId / 时效 / 职责分离 | BRB-D3 已确认；API 能力待 Architect 确认 |
| RBR RolePackage / PackageRelease / EvaluationRun | 上架来源选择、详情证据、安装执行必须读真实对象；评估 stale/样本不足影响“可申请”门禁 | 复用；C-06 等契约未关闭，设计 fail-closed |
| FLT RuntimeAssignment / Desired / Observed | ready 只读投影；UNKNOWN 对账 | 复用；现有 `state/drift/last_heartbeat` 字段可用 |
| AST ShareGrant / 撤权 | 撤权入口与历史可查范围 | C-04 未关闭 → 见 OQ-01 |
| SEC Principal / Decision / Audit | 身份、授权、审计关联 | C-02 未关闭 → 页面 fail-closed，不展示“未知权限=可用” |
| UI 控制台既有信息架构 | 新增全局导航组“Agent 市场”，复用身份/权限/审计/审批能力 | 见 [information-architecture](./information-architecture.md) |

## 8. BRB 决策采纳情况

| BRB 决策 | 本设计中的体现 | 是否改变范围 |
|---|---|---|
| D1 受控投影 Listing + ListingRevision | 详情/编辑器只引用 ID+digest；无资产上传控件 | 否 |
| D2 一期单租户内部目录 | 目录查询强制租户范围；跨租户标记不出现；可见性规则见 OQ-05 | 否 |
| D3 上架审核复用 SEC（`market-listing-review`） | 审核队列读 SEC 待办；决策写 SEC；页面显示 approvalId 与职责分离 | 否 |
| D4 全链路 10 步 Demo | [business-flow](./business-flow.md) 逐步到页面/操作/状态；原型可走查 | 否 |
| D5 旧设计包归档、按六阶段重做 | 本包为阶段二全新产出，旧包仅作经验参考，不复用其结构 | 否 |

## 9. Human 评审点（本阶段）

1. **页面结构**：全局导航新增“Agent 市场”及 7 个二级入口是否合理；发布方/审核方/使用方/审批人/审计员的入口是否按角色清晰；从发现到申请的路径是否过长。
2. **高保真界面**：目录/详情/审核/审批/安装页的布局、信息层次、关键操作位置是否合适；digest、风险、数据范围、双轨状态是否一眼可辨。
3. **交互流程**：10 步 Demo 是否符合真实业务习惯；异常（未达标来源、越权、冲突、过期审批、UNKNOWN、撤权、下架）反馈是否清楚；是否遗漏业务路径。

> 本阶段不请求批准设计基线；Human 确认方向后进入阶段三（Architect），阶段四联合校验后再冻结。未决事项见 [open-questions](./open-questions.md)。

## 10. 产品定位调整：两类任务模式与 DSH 消费面（Product Designer 提议，待 Human 确认）

> 本节为阶段二增量，和上文共同构成产品方案；冲突时以本节与 [product-mode-integration](./product-mode-integration.md) 为准。

**定位修正**：Marketplace 不再只是“控制台里申请并安装岗位”的单链路，而是提供两类使用权：

1. **会话使用权（Session-driven）**：授权到组织岗位（长期有效），用户在自己已注册的 DSH 资源上随时启动会话任务；治理后台不绑定具体 DSH 客户端；不产生 per-user 安装。
2. **自动化订阅权（Event-driven）**：系统按定时/API/监控事件触发，后台创建 Task 并按执行池/标签与舰队负载动态调度到 DSH 运行；治理后台绑定池/标签而非单客户端。

**边界调整**：

- 治理面（管理后台）：上架、审核、授权/订阅审批、能力裁剪、执行池与调度策略、高风险复核、终止与审计。
- 消费面（DSH）：企业 Agent 市场（仅已注册 DSH 资源可见）、我的岗位、启动会话、我的申请、自动化运行/待复核结果；上架与审批决策仍在后台。
- 审批 kind 拆分为 `market-listing-review`、`market-agent-grant`、`market-automation-subscribe`；`market-install` 退役（迁移见 OQ-31）。
- 运行中任务遇撤权/停用**立即终止**（部分覆盖 BRB-R6 原措辞，需更新 BRB）。
- 高风险自动化按风险分级强制人工复核，PDP 判定、PEP 阻断。

**新增角色/场景**：

| 角色 | 新增场景 |
|---|---|
| 业务用户（DSH） | 浏览企业 Agent 市场（注册资源门禁）→ 申请岗位使用权 → 在「我的岗位」启动会话任务 → 查看结果与证据 |
| 自动化订阅负责人 | 申请定时/API/事件触发的自动化，配置池/配额/输出/失败与复核策略 |
| 平台运维（执行池） | 管理执行池/标签、容量与调度策略、查看事件任务运行与异常 |
| 复核人 | 处理高风险自动化待复核结果（通过/驳回/转会话） |
| 发布方/审核方/审批人 | 原有职责不变；能力裁剪与授权范围成为新的审核/审批检查项 |

**成功度量增补**：Session 授权覆盖率/启动成功率/首次启动时延；Event 订阅触发成功率/调度时延/无容量排队时长/高风险复核通过率；DSH 门禁拦截未注册资源数；撤权后运行中任务终止时延与 partial 标记完整率。

> 影响：IA、业务流程、功能规格、原型、Demo 均需按双端双模式调整；详见 [product-mode-integration](./product-mode-integration.md) §10。
