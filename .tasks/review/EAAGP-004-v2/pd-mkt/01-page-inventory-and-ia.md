# 01 · 页面清单与信息架构（IA）— MKT 模块（返工版）

- 文档状态：DRAFT（阶段二返工；待 Human 评审点一）
- 上游：[Task Order T4-MKT](../../../approved/T4-MKT/task-order.md)、[Business Requirement Brief](../business-requirement-brief.md)、[Product Mode Integration](../product-mode-integration.md)、[详细方案 v3.2 §3.9/§9.6](../../../../docs/architecture/企业Agent平台详细方案设计-v3.2.md)
- 决策依据：[adopted-decisions.md](../decisions/adopted-decisions.md)（A1/A2/A3/A4/A6/B1/B2/C1/C2/D3/E1/E2/F1/F2/G5）、[design-review-decision-table.md](../design-review-decision-table.md)
- 技术契约：[UsageGrant 契约](../architect/usage-grant-contract.md)、[AutomationSubscription 契约](../architect/automation-subscription-contract.md)、激活回执/状态机 [grant-subscription-state-machine.md](../architect/contract-rework/grant-subscription-state-machine.md)、[activation-receipt-contract.md](../architect/contract-rework/activation-receipt-contract.md)、[sec-approval-api-contract.md](../architect/contract-rework/sec-approval-api-contract.md)、[execution-pool-and-dsh-registration.md](../architect/execution-pool-and-dsh-registration.md)

## 1. 归属边界（按 Human 采纳决策）

```text
EAAGP（企业 Agent 平台）
├── MKT（本包，18 页）
│   ├── 发现：市场目录、条目详情
│   ├── 上架：我的上架、ListingRevision 编辑器
│   ├── 申请：我的授权申请、授权申请向导、授权申请详情（申请方只读）
│   ├── 订阅：我的订阅、订阅申请向导、订阅详情（含 AUTO 只读调度子区）
│   └── DSH 消费：市场入口、条目详情、授权申请向导、我的申请、申请详情、我的岗位、岗位详情/启动前校验、自动化（只读投影）
├── SEC（审批/授权管理/审计，深链）
│   ├── P01 授权管理 / P02 授权详情 / P05 审批中心 / P06 审批详情
│   ├── P12 批量撤权（二次审批）
│   └── P14 市场审计（A3 归 SEC，MKT 深链）
├── AUTO（调度，深链/只读投影）
│   └── 调度队列 / 调度决策 / 配额 / 重试 / 死信 / 取消排队（G3）
├── RUN（运行/复核/终止，只读投影 + 深链）
│   └── P18 运行监控 / P19 复核队列 / 终止进度
├── FLT（池/资源，引用与只读）
│   └── R-06 池（poolId 仅引用） / 资源注册与证明 / DSH 资源自检
└── DELIV（会话装载，唯一入口）
    └── E-01 POST /sessions（G-09 SUPERSEDED）
```

**核心原则**：MKT 只做发现、上架、申请、我的申请、申请方只读详情与订阅管理；审批/撤销归 SEC，调度归 AUTO，运行/复核/终止归 RUN，池/资源归 FLT，会话启动归 DELIV。所有跨域入口均为**只读投影 + 深链**，不重复建页、不重复决策入口。

## 2. 页面清单（18 页）

> 权限 Action 均为**建议**（`PROPOSED_NOT_REGISTERED`），以 SEC 注册表为准；页面隐藏入口不等于授权，深链仍由 PEP 拒绝。

| ID | 页面 | 端 | 原型路由 | 主要读模型 | 核心操作 | 权限 Action（建议） | 状态覆盖 | 截图 |
|---|---|---|---|---|---|---|---|---|
| MKT-01 | 市场目录 | 控制台 | `?p=mkt-catalog` | `ListingCardPage`、`CapabilityProjection` | 搜索/多条件筛选/分页/进详情 | `mkt.catalog.read` | N/E/L/X/D/S/U | 01～04 |
| MKT-02 | 条目详情 | 控制台 | `?p=mkt-listing` | `ListingDetail`、`CapabilityManifest` | 查看固定版本/能力上限/证据；申请入口按 executionModes 收敛 | `mkt.catalog.read` | N/L/X/D(404)/S/U | 05～06 |
| MKT-03 | 我的上架 | 控制台 | `?p=mkt-my-listings` | `MyListingPage` | 新建/编辑/提交审核/重新上架；审核状态只读 | `mkt.listing.read/create/update/submit/unlist` | N/E/L/X/D/C/S | 07 |
| MKT-04 | ListingRevision 编辑器（4 步） | 控制台 | `?p=mkt-listing-editor&v=step1..4` | `SourceCandidate[]`、`ListingDraft` | 选来源→元数据→执行模式/能力→提交审核 | `mkt.listing.create/update/submit` | N/S/C | 08～09 |
| MKT-05 | 我的授权申请 | 控制台 | `?p=mkt-my-grants` | `MyGrantRequestPage` | 查看/筛选/深链 SEC 审批与授权管理 | `mkt.grant.read` | N/E/L/X/D/C/U | 10～11 |
| MKT-06 | 授权申请向导（5 步） | 控制台 | `?p=mkt-grant-wizard&v=step1..5` | `ListingRevision`、`OrgPosition[]`、`CapabilityManifest` | 选版本→主体岗位→能力裁剪→环境用途→预览提交 | `mkt.grant.request` | N/S/C/D | 12～14、22～24 |
| MKT-07 | 授权申请详情（申请方只读） | 控制台 | `?p=mkt-grant-detail&v=waiting\|activation-pending\|activation-failed\|receipt-lost\|param-changed\|active\|revoked` | `UsageGrantDetail` + `effectiveState` + `activation` | 只读查看；深链 SEC 审批/撤销；授权管理员可重试激活 | `mkt.grant.read`（激活重试 `mkt.grant.manage`） | N/L/D/C/U + 激活/终止变体 | 15～21 |
| MKT-08 | 我的订阅 | 控制台 | `?p=mkt-my-subs` | `AutomationSubscriptionPage` | 查看/筛选/进详情；活动+待审修订 | `mkt.automation.read` | N/E/L/X/D/S | 25 |
| MKT-09 | 订阅申请向导（6 步） | 控制台 | `?p=mkt-sub-wizard&v=step1..6` | `ListingRevision`、`ExecutionPool`、`TaskTemplateDraft` | 版本→触发器→模板→池/调度→配额/输出/失败/复核→裁剪/负责人/提交 | `mkt.automation.subscribe` | N/S/C/D | 26～28 |
| MKT-10 | 订阅详情（含 AUTO 只读调度子区） | 控制台 | `?p=mkt-sub-detail&v=active\|auto\|dual\|paused\|stopped\|active-unlisted\|activation-failed` | `AutomationSubscriptionDetail` + `effectiveState` + `activation` + AUTO/RUN 只读投影 | 查看配置/修订/运行；运行期仅 trigger.enabled、暂停/恢复、停用；编辑=新修订 | `mkt.automation.read/manage` | N/L/D/C/S/U + E1/E2/D3 变体 | 29～35 |
| DSH-01 | 企业 Agent 市场入口 | DSH | `?p=dsh-market[&v=not_registered\|suspended\|revoked\|attestation_expired]` | `DSHListingCard[]` + 资源自检 | 发现/筛选/详情/启动或申请入口 | `mkt.catalog.read` + resource gate | N/E/L/D/S（门禁四态） | 36～40 |
| DSH-02 | 条目详情（未授权可看） | DSH | `?p=dsh-listing` | `ListingDetail`（固定版本/能力上限） | 查看/发起申请 | `mkt.catalog.read` + gate | N/D | 41 |
| DSH-03 | 授权申请向导（本人岗位） | DSH | `?p=dsh-grant-wizard&v=step1..3` | `ListingRevision`、本人岗位、`CapabilityManifest` | 岗位版本→能力裁剪→环境用途/提交 | `mkt.grant.request` + gate | N/D | 42 |
| DSH-04 | 我的申请 | DSH | `?p=dsh-requests` | `MyRequestPage`（Grant/订阅） | 查看状态/进详情 | `mkt.grant.read` + gate | N/E/L/D | 43 |
| DSH-05 | 申请详情（只读） | DSH | `?p=dsh-request-detail&v=waiting\|activation-pending\|activation-failed\|receipt-lost\|rejected\|active` | `GrantRequestDetail` + `effectiveState` + `activation` + 时间线 | 只读；深链 SEC；无审批/重试激活 | `mkt.grant.read` + gate | N/L/D | 44 |
| DSH-06 | 我的岗位 | DSH | `?p=dsh-agents` | `UsageGrant[]`（ACTIVE 投影） | 查看岗位/进详情/启动入口 | `mkt.grant.read` + gate | N/E/L/D/S | 45 |
| DSH-07 | 岗位详情 / 启动前校验 | DSH | `?p=dsh-agent-detail[&v=noenv][&s=stale]` | `UsageGrantDetail` + `CapabilityProjection` + 池/资源/Release/executor 装配检查 | 启动会话（E-01；202 受理；Action mkt.session.create；orgPositionId 绑定单一岗位；Task 由 RUN 绑定） | `mkt.session.create` + gate | N/L/D/S（S-NOENV） | 46～48 |
| DSH-08 | 自动化（只读投影） | DSH | `?p=dsh-automation` | 订阅状态/运行历史/待复核（AUTO/RUN 投影） | 只读；深链 AUTO/RUN | 订阅读权限 + gate | N/E | 49 |

> 状态缩写：N 正常 · E 空 · L 加载 · X 错误 · D 无权限/门禁 · C 冲突 · S stale · U UNKNOWN；详细定义见 [05](./05-ui-state-matrix.md)。

## 3. 导航规则

| # | 规则 | 依据 |
|---|---|---|
| G-1 | 控制台一级导航「Agent 市场」位于「任务、岗位与发布」之后、「运行中心」之前 | 既有 IA |
| G-2 | MKT 二级导航固定 4 项：市场目录 / 我的上架 / 我的授权申请 / 我的订阅 | A1（审批与授权管理移交 SEC） |
| G-3 | 二级导航按能力投影显示；无能力隐藏入口，深链仍由 PEP 拒绝 | PR-11、REQ-UI-001 |
| G-4 | 审批/撤销/授权管理不占 MKT 导航项；在页面内以 `SEC · P05/P06/P01/P02/P12` 深链打开 | A1 |
| G-5 | DSH 导航固定 4 项：企业 Agent 市场 / 我的申请 / 我的岗位 / 自动化（只读投影，修复死链） | B1、P2-21 |
| G-6 | 列表与详情均展示固定版本 + digest；digest 等宽、可复制 | REQ-MKT-005 |
| G-7 | 危险操作（撤销/停用/下架/驳回）不在 MKT 页面直接执行；撤销/停用入口深链 SEC（或订阅停用走 MKT 生命周期并标注终止链） | A1、D3 |
| G-8 | DSH 未通过资源自检时不渲染目录/岗位（列表 200+空、动作 403），只显示门禁页 | PR-28、M-03、P1-5 |

## 4. 角色与权限（IA 视角）

| 角色 | 谁能看到 | 关键操作 | 注意 |
|---|---|---|---|
| 业务用户（本人岗位） | 目录/详情；本人申请；本人岗位；DSH 市场 | DSH 发起授权申请；启动会话；查看申请状态 | 只能申请本人岗位；0 能力需用途说明 |
| 授权管理员 | 目录/详情；全部申请（含代申请）；订阅管理；SEC 深链 | 控制台代申请；重试激活；查看 SEC 授权管理 | **代申请后不得审批同一申请（SoD）**；审批/撤销在 SEC |
| 审批人（SEC） | MKT 只读 + SEC P05/P06 | 在 SEC 审批；MKT 页面无决策入口 | MKT 不重复决策 |
| 岗位负责人（发布方） | 我的上架；修订编辑器；目录 | 上架/新修订/提交审核/下架 | 审核与发布回执在 SEC |
| 审计员 | 只读 + SEC 审计深链 | 查看事实与导出（SEC） | 敏感证据需授权查看 |

> 原型通过 `?role=applicant|admin|publisher|reviewer` 切换角色演示（IA G-3 / P2-18）。

## 5. 跨页数据流

```mermaid
flowchart LR
    A[MKT-03/04 上架 + 修订] -->|提交审核| S1[SEC P05/P06 审核]
    S1 -->|发布回执| B[MKT-01 目录 / MKT-02 详情]
    B -->|SESSION| C[MKT-06 授权向导 / DSH-03]
    B -->|EVENT| D[MKT-09 订阅向导]
    C -->|提交| S2[SEC 审批]
    D -->|提交| S2
    S2 -->|审批通过| E1[ACTIVATION_PENDING]
    E1 -->|激活回执 ACTIVE| E2[已生效]
    E1 -->|失败/丢失/参数变化| E3[ACTIVATION_FAILED / RECEIPT_LOST / PARAM_CHANGED]
    E2 --> F[MKT-05/07 我的申请 + 只读详情]
    E2 --> G[DSH-06/07 我的岗位 + 启动 E-01]
    E2 --> H[AUTO 调度]
    H --> R[RUN 运行/复核]
    R --> I[DSH-08 自动化只读]
    F -. 审批/撤销深链 .-> S1
    G -. 资源门禁 .-> FLT[FLT 资源自检]
```

**跨页参数（原型为 URL；实现期由路由/状态管理承担）**

| 来源 | 目标 | 传递数据 | 说明 |
|---|---|---|---|
| MKT-01 | MKT-02 | listingId、revisionNo | 详情固定该修订 |
| MKT-02 | MKT-06 / DSH-03 | listingId、revisionNo、revisionDigest | 申请预绑定版本，用户不可改 |
| MKT-02 | MKT-09 | listingId、revisionNo（需含 EVENT） | 非 EVENT 不出现订阅入口 |
| MKT-03 | MKT-04 | listingId、draft revisionNo | 基于最新修订 + CAS |
| MKT-05 | MKT-07 | grantId/申请 ID、variant（effectiveState） | 申请方只读详情 |
| MKT-07 | SEC | approvalId | 深链 P06；撤销深链 P02/P12 |
| MKT-08 | MKT-10 | subscriptionId、variant | 活动/待审修订、E1/E2/D3 变体 |
| MKT-10 | AUTO / RUN | subscriptionId | 只读调度子区与运行投影深链 |
| DSH-01 | DSH-02/03/07 | listingId、grantId、resourceId（服务端解析） | 门禁与固定版本 |
| DSH-06 | DSH-07 | grantId、orgPositionId | 启动时选单一岗位（B2） |

## 6. 深链映射（MKT → 主责模块）

| MKT 入口 | 目标 | 路由（参考 pd-sec） | 说明 |
|---|---|---|---|
| 我的上架 · 审核进度 | SEC 审批详情 P06 | `/governance/approvals/{approvalId}` | 只读；发布回执状态 |
| 我的授权申请 · 审批 | SEC 审批中心 P05/P06 | `/governance/approvals` / `/{approvalId}` | 只读；不重复决策 |
| 授权详情 · 撤销/授权管理 | SEC P01/P02 | `/governance/grants` / `/{grantId}` | 单条撤销、批量撤权 P12 |
| 授权详情 · 重试激活 | MKT API | `POST /agent-grants/{id}/retry-activation` | 授权管理员；不新建审批 |
| 订阅详情 · 审批/撤销 | SEC P05/P06/P01/P02 | 同上 | 订阅 kind |
| 订阅详情 · 调度/配额 | AUTO | `/automation/queue`（参考） | 只读；重试/死信/取消排队归 AUTO |
| 订阅/运行 · 运行/复核/终止 | RUN | `/run` / `/run/review` / `/run/terminations`（参考） | 只读投影 |
| 条目详情 · 池 | FLT | R-06 `/market/pools` | 只引用 poolId |
| DSH-07 · 启动会话 | DELIV E-01 | `POST /api/v1/market/sessions` | 唯一入口；携带 orgPositionId |
| 市场审计 | SEC P14 | `/audit/market` | A3 归 SEC |

## 7. 追溯

| 页面 | 需求 | 规则 | 决策 | 契约/API |
|---|---|---|---|---|
| MKT-01/02 | REQ-MKT-004/005/009 | PR-11/12/13/14/15、PR-33 | A1、P1-9 | R-07/G-07、`GET /market/me/capabilities` |
| MKT-03/04 | REQ-MKT-001/002/003 | PR-01～08、PUBLISH_* 回执 | A1、C1 | Listing/Revision API（MKT-API-04～07） |
| MKT-05/06/07 | REQ-MKT-006/007/009/010 | GR-INV-01～09、PR-25/26/27/30/33、GS-INV-02/03/04/06 | A1、B1、C1、C2、G5 | G-01～G-04、activation receipt、retry-activation |
| MKT-08/09/10 | REQ-MKT-006/007/008/009/010 | AS-INV-01～09、PR-29/31/32/33、GS-INV、A-T1～T6 | A2、A4、C1、C2、D3、E1、E2、G5 | A-01～A-10、AUTO 投影、R-06 |
| DSH-01～08 | REQ-MKT-004/005/006/009 | PR-25/26/27/28/32/33、GR-INV-01～08 | B1、B2、C1、F1、F2、P1-5/6/7 | E-01、R-07/R-08、retry-activation |
| 审计/撤权深链 | REQ-MKT-010 | PR-30 | A1、A3 | SEC P14/P12 |
