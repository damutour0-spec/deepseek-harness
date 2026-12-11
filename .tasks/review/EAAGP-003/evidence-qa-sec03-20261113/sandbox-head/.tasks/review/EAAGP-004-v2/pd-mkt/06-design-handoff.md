# 06 · Design Handoff（页面 · 数据 · API 映射）— MKT 模块（返工版）

- 文档状态：DRAFT（阶段二返工交付；供阶段三 Architect 与阶段四联合校验）
- 依据：[UsageGrant 契约](../architect/usage-grant-contract.md)、[AutomationSubscription 契约](../architect/automation-subscription-contract.md)、[状态机（effectiveState/回执）](../architect/contract-rework/grant-subscription-state-machine.md)、[激活回执契约](../architect/contract-rework/activation-receipt-contract.md)、[SEC 审批 API 契约](../architect/contract-rework/sec-approval-api-contract.md)、[DSH 资源门禁](../architect/execution-pool-and-dsh-registration.md) §4.4、[立即终止契约](../architect/immediate-termination.md)
- Human 采纳决策：[adopted-decisions.md](../decisions/adopted-decisions.md)（A1/A2/B1/C1/C2/D3/E1/E2/F1/F2/G5）
- **效力声明**：API/字段/Action 为产品侧建议，不是已批准接口；以 Architect 正式契约与 SEC 注册表为准；本包不改共享契约。

## 1. 归属与 API 边界

| 能力 | 主责 | MKT 页面的使用方式 | 关键约束 |
|---|---|---|---|
| 审批中心/审批详情（`market-listing-review` / `market-agent-grant` / `market-automation-subscribe`） | **SEC** P05/P06 | 只读状态 + 深链；MKT 不调用决策 API | 决策 `expectedPayloadHash + decision-nonce`；SoD |
| 授权管理/单条撤销/批量撤权 | **SEC** P01/P02/P12 | 只读 + 深链；不提供撤销操作 | `market-grant-bulk-revoke` 二次审批 |
| 市场审计 | **SEC** P14 | 只读深链 | 敏感证据需授权查看 |
| 激活回执/重试激活 | **MKT**（由 SEC 回执驱动） | MKT-07/10 展示 `activation`；管理员可重试 | `ACTIVATION_PENDING` ≠ ACTIVE；`RECEIPT_LOST` 服务端判定 |
| 订阅调度队列/决策/配额/重试/死信/取消排队 | **AUTO** | MKT-10 只读子区 + 深链 | 重试/死信/取消排队归 AUTO（G3） |
| 运行/复核/终止 | **RUN** P18/P19 | 只读投影 + 深链 | partial 是标记；终止链只读 |
| 池/资源注册与证明 | **FLT** | 池仅引用 poolId（R-06）；资源自检 | 跨池容量不可相加；resourceId 服务端解析 |
| 会话启动/装载 | **DELIV** E-01 | DSH-07 调 `POST /api/v1/market/sessions` | 唯一入口；G-09 SUPERSEDED；orgPositionId |

## 2. 页面 → 读模型 → API 总表

> 统一前缀 `/api/v1/market`；列表 `{items, nextCursor}`；错误 `{error:{code,message,requestId,details?}}`。括号内为契约编号（G=Grant、A=Subscription、R=资源/池、E=会话）。

| 页面 | 主要读模型 | API（建议） | 复用/新增 | 权限 Action | 刷新/异步 |
|---|---|---|---|---|---|
| MKT-01 市场目录 | `ListingCardPage`、`CapabilityProjection` | `GET /listings`、`GET /me/capabilities`（G-08） | 新增；能力投影复用 SEC | `mkt.catalog.read` | 手动刷新 |
| MKT-02 条目详情 | `ListingDetail`、`CapabilityManifest` | `GET /listings/{id}`、`GET /listings/{id}/revisions` | 新增 | `mkt.catalog.read` | 手动刷新 |
| MKT-03 我的上架 | `MyListingPage`、发布 effectiveState | `GET /listings?owner=me`、`POST /listings`、`PUT /listings/{id}/revisions/{no}`、`POST .../submit`、`POST /listings/{id}/unlist` | 新增 | `mkt.listing.*` | 提交单飞；回执轮询 |
| MKT-04 修订编辑器 | `SourceCandidate[]`、`ListingDraft` | `GET /sources`、`POST /listings`、`PUT .../revisions/{no}`、`POST .../submit` | 新增（来源复用 RBR/EVA `EXTEND`） | `mkt.listing.create/update/submit` | 保存/提交单飞 |
| MKT-05 我的授权申请 | `MyGrantRequestPage`、`effectiveState` | `GET /agent-grants?requestedBy=me&effectiveState=&cursor=`（G-02 扩展） | 新增 | `mkt.grant.read` | 手动刷新；回执查询 |
| MKT-06 授权申请向导 | `ListingRevision`、`OrgPosition[]`、`CapabilityManifest` | `POST /agent-grants`（G-01）、`POST /agent-grants/{id}/submit`（G-04）、`GET /me/capabilities`（G-08） | 新增；岗位投影 `EXTEND`（OQ-28） | `mkt.grant.request` | 提交单飞 |
| MKT-07 授权申请详情 | `UsageGrantDetail` + `effectiveState` + `activation` | `GET /agent-grants/{id}`（G-03，含 `effectiveState/activation`）、`POST /agent-grants/{id}/retry-activation` | 新增 | `mkt.grant.read`；重试 `mkt.grant.manage` | 回执查询/重试单飞 |
| MKT-08 我的订阅 | `MySubscriptionPage`、活动/待审修订 | `GET /automation-subscriptions?requestedBy=me`（A-03） | 新增 | `mkt.automation.read` | 手动刷新 |
| MKT-09 订阅申请向导 | `ListingRevision`、`ExecutionPool`、`TaskTemplateDraft` | `GET /pools`（R-06）、`POST /automation-subscriptions`（A-01）、`POST .../{id}/submit`（A-02） | 新增 | `mkt.automation.subscribe` | 提交单飞 |
| MKT-10 订阅详情 | `AutomationSubscriptionDetail` + `effectiveState` + `activation` + AUTO/RUN 只读投影 | `GET /automation-subscriptions/{id}`（A-03）、`PUT .../{id}`（A-04，新修订）、`POST .../{id}/pause|resume|stop`（A-05/A-06）、`POST .../{id}/retry-activation`、`GET /automation-runs`（A-08） | 新增 + AUTO/RUN 只读 | `mkt.automation.read/manage` | 控制单飞；运行期仅 trigger.enabled + **订阅**暂停/恢复（任务暂停 409，H-12；无手动触发 G1/P0 G2） |
| DSH-01 市场入口 | `DSHListingCard[]` + 资源自检 | `GET /dsh/listings`（R-07）| 新增；门禁 `EXTEND`（OQ-29） | `mkt.catalog.read` + gate | 打开时拉取 |
| DSH-02 条目详情 | `ListingDetail` | `GET /listings/{id}`（DSH 门禁内） | 新增 | `mkt.catalog.read` + gate | 手动刷新 |
| DSH-03 授权申请向导 | 本人岗位、`CapabilityManifest` | `POST /agent-grants`（G-01，DSH 门禁内） | 新增 | `mkt.grant.request` + gate | 提交单飞 |
| DSH-04 我的申请 | `MyRequestPage` | `GET /agent-grants?requestedBy=me`、`GET /automation-subscriptions?requestedBy=me` | 新增 | `mkt.grant.read`/`mkt.automation.read` + gate | 手动刷新 |
| DSH-05 申请详情 | `GrantRequestDetail` + `activation` | `GET /agent-grants/{id}`（G-03） | 新增 | `mkt.grant.read` + gate | 回执查询 |
| DSH-06 我的岗位 | `UsageGrant[]`（ACTIVE 投影）、装配可用性 | `GET /dsh/agents`（R-08） | 新增 | `mkt.grant.read` + gate | 手动/定时 |
| DSH-07 岗位详情/启动 | `UsageGrantDetail`、装配检查 | `GET /agent-grants/{id}`、`POST /sessions`（E-01） | 新增；E-01 复用 DELIV | `mkt.session.create` + gate | 启动单飞（幂等键） |
| DSH-08 自动化 | 订阅状态/运行/待复核（AUTO/RUN 投影） | `GET /automation-subscriptions`、`GET /automation-runs`（A-08） | 只读投影 | 订阅读权限 + gate | 手动刷新 |

## 3. 读模型字段

### 3.1 有效状态与激活回执（C1，所有对象）

| 字段 | 类型 | 页面 | 说明 |
|---|---|---|---|
| `effectiveState` | enum | 全部 | `WAITING_APPROVAL/ACTIVATION_PENDING/ACTIVE/ACTIVATION_FAILED/RECEIPT_LOST/PARAM_CHANGED/REJECTED/REVOKED/EXPIRED/SUPERSEDED/PAUSED/STOPPED`；**服务端权威，前端只渲染** |
| `activation.state` | enum | 详情 | 同上激活子集 |
| `activation.receiptId` | string | 详情 | 回执 ID |
| `activation.deadlineAt` | ISO | 详情 | 激活截止（服务端判 LOST 依据） |
| `activation.failureCode` / `failureReason` | string | 详情 | 失败码/原因（如 `MKT_NO_DEPLOYABLE_RELEASE`、`EVT_POOL_INCOMPATIBLE`） |
| `activation.lastQueriedAt` / `retryable` | ISO/bool | 详情 | 最近查询/是否可重试 |
| `approval.{approvalId,kind,payloadHash,status,decidedAt}` | object | 详情 | 只读引用 SEC |
| `approvalStatus` | enum | 列表/详情 | PENDING/APPROVED/REJECTED/EXPIRED/INVALIDATED/CONSUMED（用于区分待审批 vs 等待激活） |

> 说明：「终止 · 未生效」不是 `effectiveState` 枚举值，而是派生展示标签（`effectiveState=STOPPED` + 终止链中该订阅的运行/复核未生效）。契约以 P2 枚举为准（来源：[状态机 §7](../architect/contract-rework/grant-subscription-state-machine.md)）；若 Architect 后续将其纳入契约，再更新枚举。

### 3.2 UsageGrant（MKT-05/06/07、DSH-03/04/05/06/07）

| 字段 | 页面 | 说明 |
|---|---|---|
| `grantId`、`tenantId` | 全部 | MKT 权威 |
| `subject.{type,orgPositionIds[],orgPositionDigest}` | 列表/详情/DSH | 主体=组织岗位；业务用户仅本人岗位 |
| `listing.{listingId,revisionNo,revisionDigest}` | 全部 | 固定版本（禁止 latest） |
| `source.{rolePackageId,packageDigest,releaseId,releaseContentDigest,evaluationRunId,evaluationDigest}` | 详情 | 来源证据只读 |
| `allowedCapabilities.{skills,tools,contexts,dataScopes}`、`capabilityDigest` | 列表/详情/DSH | 裁剪后子集；精确版本 + digest |
| `environmentConstraints` | 详情 | fleetTags/requiredRuntimeVersion/allowedExecutionModes/registeredResourceRequired |
| `effectiveState`、`activation.*` | 全部 | 见 §3.1 |
| `requestedBy.{userId,orgPositionIds}`、`requestedVia`（CONSOLE/DSH/ADMIN_PROXY） | 详情 | B1：DSH 申请、管理员代申请 |
| `effectiveAt`/`expiresAt`/`revokedAt`/`revokeReason` | 详情 | 长期默认 expiresAt=null |
| `idempotencyKey`/`revision` | 提交 | 幂等与 CAS |

### 3.3 AutomationSubscription（MKT-08/09/10、DSH-08）

| 字段 | 页面 | 说明 |
|---|---|---|
| `subscriptionId`、`tenantId`、`effectiveState` | 全部 | 含激活四态与 D3 终态 |
| `listing.{listingId,revisionNo,revisionDigest}`、`source.*` | 全部 | 固定版本 |
| `trigger.{type,config,dedupKey,dedupWindowSeconds,enabled,expiresAt}` | 列表/详情 | 一期 SCHEDULE/API；开关可运行期切换 |
| `taskTemplate.*`、`poolSelector.*`、`dispatchPolicy.*`、`quotas.*`、`outputTarget.*`、`failurePolicy.*`、`reviewPolicy.*` | 详情 | 参数变更 = 新修订 + 重审 |
| `allowedCapabilities` + `capabilityDigest`（G5） | 详情 | Event 裁剪；纳入 payloadHash |
| `ownerUser`（负责人用户：联系方式/告警渠道/复核 SoD 比较） | 详情 | 不作授权主体；主体为组织岗位/组织单元 |
| `revisions[]`（active / pending） | 详情 | E2：活动 + 待审并存；同一时刻最多一个待审 |
| `approval.*`、`activation.*` | 详情 | 同 Grant |
| `runProjection`（AUTO/RUN 只读） | 详情 | 排队/调度决策/配额/最近运行/复核 |

### 3.4 Listing / ListingRevision（MKT-01/02/03/04）

| 字段 | 说明 |
|---|---|
| `listingId`、`effectiveState`（`IN_REVIEW/PUBLISH_PENDING/PUBLISHED/PUBLISH_FAILED/PUBLISH_UNKNOWN/REJECTED/UNLISTED/DRAFT`） | 上架与发布回执（审批通过≠已上架） |
| `currentRevision.{revisionNo,revisionDigest,publishedAt}`、`pendingRevision.{revisionNo,digest}` | 活动 + 待审修订 |
| `title/edition/summary/domain/tags[]/scenarios[]/owner/supportInfo/licenseSource/screenshotRefs[]` | Revision 展示元数据 |
| `visibility`（`TENANT/ORG_POSITION/PUBLIC`） | 对齐 SEC 契约 §4.1 |
| `riskProfile`、`dataScope[]`、`executionModes`、`capabilityManifest`、`runtimeRequirements`、`automationSpec` | 能力/模式/风险 |
| `capabilityProjection.{visible,requestable,granted,executable,reasons{}}` | SEC 能力投影 |

### 3.5 DSH 资源自检与装配（DSH-01/06/07）

| 字段 | 说明 |
|---|---|
| 资源自检 `resourceStatus`（`REGISTERED/SUSPENDED/REVOKED`） | 来自 FLT；列表 200+空、动作 403 `SHR_*` |
| `attestationExpiresAt` | 过期 → 403 `SHR_ATTESTATION_EXPIRED` |
| `poolDeploymentAvailable` / `compatibleResourceCount` / `unknownReason` | S-NOENV 判定 |
| `releaseSignatureValid` / `executorAvailable` | 启动前装配检查（PR-27） |
| `startPrecheck`（身份/资源/Grant/版本/能力/数据范围/执行模式/池/Release/executor） | 启动前逐项展示 |
| `orgPositionId`（E-01） | 启动时绑定单一岗位（B2） |

### 3.6 ApprovalTask（只读深链，SEC 权威）

| 字段 | 说明 |
|---|---|
| `approvalId` / `kind` / `status` | 三类 kind；SEC 决策 |
| `resource.{type,id,revision,digest}`、`payloadHash`、`expiresAt`、`round` | 固定审批对象 |
| `requester`/`decidedBy`/`decidedAt`/`reason`/`dutiesCheck` | SoD 与审计 |
| `activationState` / `activationReceipt` | 由 SEC 回执驱动（MKT 只读渲染） |

## 4. 动作 → API → 幂等/权限/审计（MKT 范围内）

| 动作 | API（建议） | 幂等 | 成功语义 | 权限 Action | 审计事件 |
|---|---|---|---|---|---|
| 创建上架/修订 | `POST /listings`、`PUT .../revisions/{no}` | 幂等键 / revision CAS | DRAFT | `mkt.listing.create/update` | LISTING_DRAFT_CREATED / REVISION_SAVED |
| 提交上架审核 | `POST .../revisions/{no}/submit` | 幂等键 | IN_REVIEW / PUBLISH_PENDING（回执） | `mkt.listing.submit` | LISTING_SUBMITTED → PUBLISH_REQUESTED |
| 下架 | `POST /listings/{id}/unlist` | 幂等 | UNLISTED；ACTIVE 订阅继续（E1） | `mkt.listing.unlist` | LISTING_UNLISTED |
| 创建授权草稿（控制台/DSH/代申请） | `POST /agent-grants`（G-01） | `Idempotency-Key` + 唯一键 | DRAFT + `requestedVia` | `mkt.grant.request` | GRANT_DRAFT_CREATED |
| 提交授权审批 | `POST /agent-grants/{id}/submit`（G-04） | 幂等 | WAITING_APPROVAL（202）+ approvalId | `mkt.grant.request` | GRANT_SUBMITTED |
| 重试激活（授权管理员） | `POST /agent-grants/{id}/retry-activation` | 单飞；同 approvalId 并发返回当前状态 | ACTIVATION_PENDING（attempt+1） | `mkt.grant.manage` | GRANT_ACTIVATION_RETRIED |
| 创建订阅草稿 | `POST /automation-subscriptions`（A-01） | `Idempotency-Key` | DRAFT | `mkt.automation.subscribe` | SUBSCRIPTION_DRAFT_CREATED |
| 提交订阅审批 | `POST .../{id}/submit`（A-02） | 幂等 | WAITING_APPROVAL（202） | `mkt.automation.subscribe` | SUBSCRIPTION_SUBMITTED |
| 编辑订阅（新修订） | `PUT .../{id}`（A-04） | CAS `expectedRevision` | 新 pending revision（活动继续，E2） | `mkt.automation.manage` | SUBSCRIPTION_REVISION_CREATED |
| 暂停/恢复/停用 | `POST .../{id}/pause|resume|stop`（A-05/A-06） | 幂等 | PAUSED / ACTIVE / STOPPED（派生展示「终止 · 未生效」）；**暂停的是订阅，不是任务** | `mkt.automation.manage` | SUBSCRIPTION_PAUSED/RESUMED/STOPPED |
| 任务暂停（不提供） | RUN `/pause`（H-12/C3） | — | **409**；MKT/DSH 不显示任务暂停按钮；「稍后继续」= 停止后重新运行；MKT 不调用该入口 | — | — |
| 重试激活（订阅） | `POST .../{id}/retry-activation` | 单飞 | ACTIVATION_PENDING | `mkt.automation.manage` | SUBSCRIPTION_ACTIVATION_RETRIED |
| DSH 启动会话 | `POST /api/v1/market/sessions`（E-01，DELIV） | `Idempotency-Key` | **202** 受理；Task 由 RUN 绑定（`POST /internal/run/tasks:bind`） | `mkt.session.create` + gate | SESSION_CREATE_REQUESTED（RUN） |

> **MKT 页面不包含**：审批决策（SEC P06）、撤销（SEC P02/P12）、调度重试/死信重放/取消排队（AUTO）、运行终止（RUN P18）。这些动作在 MKT 仅深链。

## 5. 错误码 → UI 表现

| 错误码 | HTTP | 页面表现 |
|---|---|---|
| `SHR_RESOURCE_NOT_REGISTERED` / `SUSPENDED` / `REVOKED` / `ATTESTATION_EXPIRED` / `SHR_ATTESTATION_INVALID` / `SHR_TENANT_MISMATCH` | 403（动作） | DSH 门禁页/动作拒绝；不返回目录；不显示 ready |
| `SHR_RESOURCE_CHECK_UNAVAILABLE` | 503/403 | 自检不可用 → fail-closed 门禁页 |
| `SHR_RUNTIME_INCOMPATIBLE` | 409 | 装配失败 → S-NOENV / 激活失败 |
| `SHR_LISTINGS_UNAVAILABLE` / `SHR_GRANTS_UNAVAILABLE` / `SHR_SUBSCRIPTIONS_UNAVAILABLE` / `SHR_CATALOG_UNAVAILABLE` | 503 | 列表/详情错误面板（不显示 0 条） |
| `GRANT_ACTIVATION_FAILED` / `GRANT_ACTIVATION_RECEIPT_LOST` / `GRANT_NOT_RETRYABLE` | 409 | 激活失败/回执丢失/不可重试；命令要求 ACTIVE 时返回 |
| `ACTIVATION_PENDING` | 200（读）/409（命令） | 等待激活；不显示已生效 |
| `GRANT_CAPABILITY_NOT_IN_REVISION` | 409 | 能力越界/版本不存在 |
| `GRANT_INVALID_SUBJECT` / `GRANT_VERSION_NOT_PUBLISHED` | 400/409 | 岗位无效/版本不可申请 |
| `GRANT_APPROVAL_PAYLOAD_MISMATCH` / `PARAM_CHANGED` | 409 | 旧审批 INVALIDATED、业务对象回 DRAFT |
| `GRANT_CONCURRENT_STATE` / `SUB_CONCURRENT_STATE` | 409 | 并发状态冲突；撤销优先 |
| `SUB_NOT_ACTIVE` / `SUB_QUOTA_EXCEEDED` / `EVT_NO_CAPACITY` / `EVT_QUEUE_TTL_EXCEEDED` / `EVT_POOL_INCOMPATIBLE` | 403/429/202/503/409 | 订阅/调度状态提示；不静默丢弃 |
| `MKT_NO_DEPLOYABLE_RELEASE` | 409 | 固定 Release 不可部署；激活失败原因 |
| `IDEMPOTENT_CONFLICT` | 409 | 同键异载荷；返回首个响应引用 |
| `SUB_PRIORITY_NOT_ALLOWED` | 400 | P0 优先级一期不开放；向导不提供 P0，服务端拒绝（P9）；不设自定义优先级拒绝码 |

## 6. 跨域 fail-closed

| 依赖不可用 | 页面表现 |
|---|---|
| SEC 审批/回执不可用 | 只读状态 + 错误/UNKNOWN；不本地判定通过；`RECEIPT_LOST` 不显示成功 |
| 组织岗位投影不可用（OQ-28） | 岗位选择器禁用 + 提示；不允许手填岗位 ID |
| 资源自检不可用 | DSH fail-closed 门禁；不展示目录 |
| 池/容量/兼容不可用（OQ-34） | S-NOENV / 激活失败；订阅向导阻断 |
| Release 不可部署/验签失败 | 激活失败（`MKT_NO_DEPLOYABLE_RELEASE`）；不伪造 ready |
| RUN/AUTO 投影不可用 | 只读区域错误提示 + 深链；MKT 不复制执行状态 |
| 审计写入失败 | 业务动作不得显示完全成功；按 SEC 事务策略 |

## 7. 阶段三 Architect 需回填/确认

| # | 事项 | 影响 | 期望 |
|---|---|---|---|
| H-MKT-01 | Listing/Revision 数据模型、发布 effectiveState（PUBLISH_PENDING/FAILED/UNKNOWN）、Revision CAS、visibility 枚举 | MKT-01～04 | Schema/API |
| H-MKT-02 | UsageGrant 表/API + `activation_state` + `effectiveState` + `requestedVia` | MKT-05～07、DSH | Migration/API |
| H-MKT-03 | AutomationSubscription 表/API + 活动/待审修订 + `activation_state` + Event 裁剪 + 负责人字段 | MKT-08～10 | Migration/API |
| H-MKT-04 | SEC 审批创建 API、kind 注册、payloadHash/expiresAt/nonce/SoD 校验、`market-grant-bulk-revoke` | 全部深链/审批 | SEC 契约 |
| H-MKT-05 | 激活回执表/事件（receipt/outcome/deadline）、重试激活语义、`effectiveState` 计算 | MKT-07/10、DSH-05 | 回执契约落地 |
| H-MKT-06 | 组织岗位投影（OQ-28）与失效批量撤销 | 主体/DSH 归属 | SEC 契约 |
| H-MKT-07 | DSH 资源自检接口/四态/列表 200+空与动作 403（OQ-29） | DSH-01/06/07 | FLT/SEC 契约 |
| H-MKT-08 | 池 R-06、候选 D5 动态计算、跨池不可相加、容量快照 | MKT-09/10 | FLT/AUTO 契约 |
| H-MKT-09 | E-01 `POST /sessions`（orgPositionId、资源门禁、Task 绑定）；G-09 退役 | DSH-03/07 | DELIV 契约 |
| H-MKT-10 | 终止链状态（RUN TaskRun 扩展）、停用时 AWAITING_REVIEW 处置、partial 标记 | MKT-07/10、DSH | RUN 契约 |
| H-MKT-11 | 订阅主体岗位失效处置（N10）与告警/自动暂停建议 | MKT-10、DSH-06 | Human/SEC |
| H-MKT-12 | 下架后订阅影响面统计口径（活跃订阅/运行数） | MKT-03/10 | MKT/AUTO |
| H-MKT-13 | 审计事件字段与 P14 市场视图（A3） | 审计深链 | SEC |

## 8. 追溯

| 页面/动作 | 需求 | 规则/不变量 | 决策 | 契约 |
|---|---|---|---|---|
| 上架/修订/发布 | REQ-MKT-001/002/003 | PR-01～08 | A1、C1 | Listing API、SEC P05/P06 |
| 目录/详情 | REQ-MKT-004/005/009 | PR-11～15、PR-33 | A1、P1-9 | R-07、G-08 |
| 授权申请/详情/激活 | REQ-MKT-006/007/009/010 | GR-INV-01～09、GS-INV-02/03/04/06、PR-25/26/27/30/33 | A1、B1、C1、C2、G5 | G-01～G-04、retry-activation、activation receipt |
| 订阅申请/详情/运行 | REQ-MKT-006/007/008/009/010 | AS-INV-01～09、A-T1～T6、PR-29/31/32/33 | A2、A4、C1、C2、D3、E1、E2、G5 | A-01～A-10、AUTO 投影、R-06 |
| DSH 市场/申请/岗位/启动 | REQ-MKT-004/005/006/009 | PR-25/26/27/28/32/33、GR-INV-01～08 | B1、B2、C1、F1、F2 | E-01、R-07/R-08 |
| 审批/撤销/审计深链 | REQ-MKT-003/007/010 | PR-30 | A1、A3 | SEC P05/P06/P01/P02/P12/P14 |
