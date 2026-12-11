# Deliverable Index — EAAGP-004-v2 Marketplace（阶段二）

- 文档状态：阶段二交付汇总（DRAFT，待 Human 评审；未冻结设计基线）
- 主责：Product Designer Agent（初版由 Manager 在会话中断期间补齐基础清单；Product Designer 已复核补充 DEMO 走查结果、设计决策与验证细节，2026-11-11）
- 流程负责人：Manager Agent
- 上游：[Business Requirement Brief](./business-requirement-brief.md)（阶段一，Human 已确认 5 项决策）

## 1. 交付清单

### 1.1 设计与方案文档

| # | 文件 | 内容 |
|---|---|---|
| 1 | [product-brief.md](./product-brief.md) | 产品定位、目标、业务价值、角色、设计原则、一期范围、成功度量 |
| 2 | [business-flow.md](./business-flow.md) | 端到端流程、10 步 DEMO、对象状态机、异常分支、跨页面数据传递 |
| 3 | [functional-spec.md](./functional-spec.md) | 功能清单（F01~F16）、业务规则、边界、错误码 |
| 4 | [information-architecture.md](./information-architecture.md) | 菜单、页面层级（P01~P14）、信息结构 |
| 5 | [wireframe.md](./wireframe.md) | 页面结构与布局 |
| 6 | [high-fidelity-ui.md](./high-fidelity-ui.md) | 高保真界面与视觉规范 |
| 7 | [interactive-prototype.md](./interactive-prototype.md) | 可交互原型说明、运行方式、覆盖范围、自检证据 |
| 8 | [interaction-spec.md](./interaction-spec.md) | 交互行为与状态变化 |
| 9 | [ui-state-matrix.md](./ui-state-matrix.md) | 14 页 × 8 状态矩阵（正常/空/加载/错误/无权限/冲突/stale/UNKNOWN） |
| 10 | [design-handoff.md](./design-handoff.md) | 页面—数据—API 映射、复用接口与缺口、阶段三待确认清单 |
| 11 | [traceability-matrix.md](./traceability-matrix.md) | REQ-MKT-001~010、BRB 规则/异常/验收到页面/功能/状态/API 的追溯 |
| 12 | [open-questions.md](./open-questions.md) | 12 条业务/产品决策（OQ-01~12）+ 8 条技术契约缺口（TG-01~08） |
| 13 | [design-decisions.md](./design-decisions.md) | 14 条 Product Designer 设计侧决策（DD-01~14），供 Manager 汇总进正式 Decision Log；不代替 Human 决策 |
| 14 | [product-mode-integration.md](./product-mode-integration.md) | **2026-11-11 产品定位调整记录**：Session/Event 双模式、UsageGrant/AutomationSubscription、DSH 消费面、三类审批 kind、立即终止；Human 7 项决策与影响清单 |
| 15 | [human-decision-card.md](./human-decision-card.md) | Human 决策卡；已补记 2026-11-11 双模式相关决策（§J）与会话资源下发/装载决策（§K），其余 Blocker/Major 仍 OPEN |
| 16 | [session-resource-delivery.md](./session-resource-delivery.md) | **会话资源下发与装载**：类型化资源交付、ReleaseManifest/SessionManifest、8 步流程、Tool Gateway/本地执行、KB/Model 凭证、Ready 证据、失败矩阵 |

### 1.2 可运行原型与界面资产

| 项 | 位置 | 说明 |
|---|---|---|
| 可交互原型（管理后台） | [prototype/index.html](./prototype/index.html) | 单文件、零依赖；14 页 + 404/403/自检（12/12） |
| 可交互原型（DSH 客户端） | [prototype/dsh-client.html](./prototype/dsh-client.html) | 独立 DSH 客户端窗口；企业 Agent 市场 → 装载 → Ready → 会话/终止；自检 4/4 |
| 界面截图 | `assets/01-*.png` ~ `assets/26-*.png` | 26 张，1440×900 实际渲染（19 管理后台 + 6 DSH + 1 DSH 自检） |
| 自检截图 | [assets/19-selftest.png](./assets/19-selftest.png)（管理后台 12/12）、[assets/26-dsh-selftest.png](./assets/26-dsh-selftest.png)（DSH 4/4） | 两个产品面分别自检 |

## 2. DEMO 10 步走查结果

- 走查方式：按 [business-flow](./business-flow.md) §5 的 DEMO-01～12，对照可交互原型 [prototype/index.html](./prototype/index.html)（顶部步骤条 `上一步/下一步/重置`）；状态与逻辑由原型自检 `?selftest=1` 覆盖。
- 结论：**10/10 步均可独立跳转走查**；每步至少 1 个反例，共覆盖 6 类反例（来源不合格、自审、幂等/409、审批失效、UNKNOWN 未 ready、撤权/下架）。
- 限制：本走查为**设计级原型走查**（截图 + 浏览器内逻辑自检），不是人工逐点击录屏的独立 QA/E2E，也不连接真实后端；真实链路需阶段六实施后按 E1～E3 验证。

| 步 | 页面与操作 | 原型可达 | 关键状态/反馈 | 反例 | 结论 |
|---|---|---|---|---|---|
| 1 上架 | P05 编辑器 → 选来源 → 提交 | ✅ | Listing/Revision=IN_REVIEW + SEC `market-listing-review` 待办 | 选 rel_stale/rel_open 不可选并显示原因 | 可走查 |
| 2 审核 | P06 队列 → P07 详情 → 通过 | ✅ | Listing=PUBLISHED，目录出现 | 发布方身份决策禁用（职责分离）；并发/已处理 409 | 可走查 |
| 3 发现 | P01 搜索/筛选/分页 | ✅ | 仅返回有权条目，计数不含隐藏项 | 隐藏条目直链统一 404；无结果空状态 | 可走查 |
| 4 详情 | P02 证据/能力/Tab | ✅ | 固定 rpkg/rel/evr + digest、PASSED、兼容、QMS-READ | stale 阻断申请；兼容性未知不显示为兼容 | 可走查 |
| 5 申请 | P03 固定绑定 → 提交 → P09 | ✅ | PENDING_APPROVAL + `market-install` 待办 | 同键同载荷幂等重放；改载荷 409 且无第二次副作用 | 可走查 |
| 6 审批 | P10 队列 → P11 详情 → 通过 | ✅ | 申请=APPROVED，可开始安装 | 申请人自审禁用；过期/参数变化旧审批失效 | 可走查 |
| 7 安装 | P09 开始安装 → P13 双轨状态 | ✅ | 受理后 UNKNOWN（ready=false）；演示回执后 ready | 无 Observed 时页面无“安装成功/已就绪”绿色结论 | 可走查 |
| 8 升级 | P04 创建 v1.3 修订 → 审核 → 升级申请 | ✅ | 新修订/新申请/新审批/新快照；旧安装不变 | 旧安装不自动指向新版本；无 latest 入口 | 可走查 |
| 9 撤权 | P02 授权面板 → 确认撤销 | ✅ | 后续申请 DENY；历史安装/审计保留 | 撤权后申请按钮禁用并给原因 | 可走查 |
| 10 下架 | P04 下架 → 目录/直链/历史 | ✅ | 目录隐藏、直链统一 404，历史安装/审计可查 | 404 不泄露“已下架”；重新上架无直接入口 | 可走查 |

- 支撑证据：26 张 1440×900 实机截图（`assets/01-*.png`～`assets/26-*.png`，含 DSH 客户端 7 张）、管理后台自检 12/12、DSH 自检 4/4。
- 与 BRB-A1 对应：每步可独立走查 + 至少一个反例；与 BRB-A4 对应：ready 仅由 Observed 演示回执触发，未用静态卡冒充。

### 2.1 2026-11-11 产品定位调整（双模式）状态

> **Product Designer 提议（待 Human 确认）**：Session + Event 两类都做；Session 授权到组织岗位、长期有效、能力可裁剪；不产生 per-user 安装；仅已注册 DSH 资源可看企业 Agent 市场；Event 绑定池/标签；审批 kind 分开；高风险自动化人工复核；撤权/停用运行中任务立即终止。详见 [product-mode-integration](./product-mode-integration.md)。

| 交付物 | 调整状态 |
|---|---|
| product-brief / business-flow / functional-spec / information-architecture / design-handoff / wireframe / interaction-spec / ui-state-matrix / traceability-matrix / open-questions / design-decisions | **已同步**（增量章节，旧单链路标注为 Event/部署参考） |
| session-resource-delivery | **已新增**：类型化资源交付、两级 Manifest、8 步会话流程、本地工具、Ready 证据（Product Designer 提议，待 Human 确认） |
| high-fidelity-ui.md / prototype / assets | **部分更新**：管理后台与 DSH 为两个独立产品面；DSH 消费面已由独立 `dsh-client.html` 实现（截图 20～26，自检 4/4）。Event 线与后台 P15～P22 仍待更新 |
| 原 10 步 Demo | 拆为 Session 线与 Event 线（DD-23，待 Human 复评）；原 10 步保留为 Event/部署参考 |

## 3. 已执行的验证（原型级，非后端验收）

| 检查 | 结果 | 证据 |
|---|---|---|
| JS 语法检查 | PASS | 会话执行记录（临时文件已清理） |
| 原型逻辑自检 | 管理后台 **12/12 PASS**；DSH 客户端 **4/4 PASS** | [assets/19-selftest.png](./assets/19-selftest.png)、[assets/26-dsh-selftest.png](./assets/26-dsh-selftest.png) |
| 高保真截图渲染 | 26/26 张实际渲染 | `assets/*.png` |
| 手工视觉检查 | 无文字重叠/裁切 | 截图与本文件引用 |

> 以上为**原型自检**，不是后端联调、不是独立 QA、不是 Human 业务验收。

## 4. BRB 决策采纳

| 决策 | 采纳情况 |
|---|---|
| D1 受控投影 Listing + ListingRevision | 已采纳；详情/编辑器只引用 ID+digest，无资产上传控件 |
| D2 一期单租户内部目录 | 已采纳；目录查询强制租户范围 |
| D3 上架审核复用 SEC | 已采纳；`kind=market-listing-review`，职责分离由 SEC PEP |
| D4 全链路 10 步 Demo | 已采纳；business-flow §3/§5 与原型逐一对应 |
| D5 旧设计包归档重做 | 已采纳；本包为全新六阶段产出 |

## 5. Human 三个评审点（阶段二）

1. **页面结构**：新增「Agent 市场」导航与 7 个二级入口是否合理；各角色入口是否清晰；发现到申请路径是否过长。
2. **高保真界面**：目录/详情/审核/审批/安装页的布局、信息层次、关键操作位置；digest、风险、数据范围、双轨状态是否一眼可辨。
3. **交互流程**：10 步 Demo 是否符合真实业务习惯；异常（不合格来源、越权、幂等冲突、过期审批、UNKNOWN、撤权、下架）反馈是否清楚；是否遗漏业务路径。

## 6. 未决问题（需 Human 决策，详见 open-questions.md）

**Blocker（阻塞基线冻结/实施）**
- **OQ-05**：单租户内部目录是「全员可见」还是「需 ShareGrant 才能发现」？影响目录计数/空状态/能力表现。
- **OQ-01**：撤权由谁执行、入口在哪？复用 `ast.share.revoke` 还是走审批？

**Major（影响页面/实现路径）**
- OQ-04 审核 quorum（1 人 vs 双人）
- OQ-02 升级复用 `market-install` 还是新增 `market-upgrade`
- OQ-03 「获取/安装/订阅」文案与对象语义统一
- OQ-09 审计导出是否走审批
- OQ-10 撤权后历史可查范围
- OQ-11 下架后能否重新上架

**Minor**：OQ-06/07/08/12 可在阶段三/四由 Architect 与 Manager 复核后确认。

## 7. 证据边界（NOT RUN）

- 真实后端、API、DB、Migration、Fastify 集成：NOT RUN
- 真实 SEC PEP、职责分离执行、并发/幂等存储：NOT RUN
- 真实节点 ready、心跳、对账、多节点：NOT RUN
- 企业微信、企业 CA、生产部署：NOT RUN
- 独立 QA、Human 业务验收、E1~E3：NOT RUN

## 8. 下一步

1. **Human 评审**本阶段三个评审点，并对 2 个 Blocker + 主要 Major 决策给出结论。
2. Manager 汇总决策写入 Decision Log，更新 open-questions 状态。
3. Human 确认产品方案方向后，进入**阶段三（Architect 技术架构）**。
4. 阶段四产品—技术联合校验 → 阶段五设计基线冻结 → 阶段六另建实施 Task Order。
