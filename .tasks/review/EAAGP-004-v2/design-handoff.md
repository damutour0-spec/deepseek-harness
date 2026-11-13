# Design Handoff — 页面 · 数据 · API 映射（EAAGP-004-v2）

- 文档状态：DRAFT（阶段二交付，供阶段三 Architect 技术设计与阶段四联合校验）
- 上游：[Functional Specification](./functional-spec.md)、[Interaction Specification](./interaction-spec.md)、[UI State Matrix](./ui-state-matrix.md)
- 重要声明：
  - 本文件中的 `mkt.*` API、字段、状态为**产品侧建议契约**，**不是已批准接口**；阶段三由 Architect 形成正式 API Specification／数据模型，阶段四联合校验后冻结。
  - 复用接口以当前代码为准（`governance/src/v1.ts`、`fleet-v1.ts` 等），但部分能力（如按 kind 查询审批）尚不存在，已标注 `EXTEND`；不得据此修改生产代码。
  - 不修改 SEC 注册表、共享契约、Migration 入口；新增 Action 保持 `PROPOSED_NOT_REGISTERED`。

## 1. 页面 → 读模型 → API 总表

| 页面 | 主要读模型 | API（建议） | 复用/新增 | 权限 Action | 刷新/异步 |
|---|---|---|---|---|---|
| P01 目录 | `ListingCardPage` | `GET /api/v1/market/listings?q&domain&tag&owner&risk&compatibility&grantScope&cursor&limit` | 新增 MKT-API-01 | `mkt.catalog.read` | 手动刷新；筛选变化重新请求 |
| P02 详情 | `ListingDetail` | `GET /api/v1/market/listings/{listingId}` + `GET /api/v1/market/listings/{id}/revisions` | 新增 MKT-API-02/03 | `mkt.catalog.read`（敏感证据另需授权） | 手动刷新 |
| P03 申请 | `SourceBinding`、`TargetInstanceOption[]`、`CapabilityProjection` | `GET /api/v1/market/listings/{id}`（固定 revision）、`GET /api/v1/runtime-instances?tenant=self` | 新增 + 复用 FLT | `mkt.install.request` | 提交单飞 |
| P04 我的上架 | `MyListingPage` | `GET /api/v1/market/listings?owner=me&status=&cursor=` | 新增 MKT-API-01b（或 01 参数） | `mkt.listing.update/submit/unlist` | 操作后刷新 |
| P05 编辑器 | `SourceCandidate[]`、`ListingDraft` | `GET /api/v1/market/sources`、`POST /api/v1/market/listings`、`PUT /api/v1/market/listings/{id}/revisions/{revisionNo}`、`POST .../submit` | 新增 MKT-API-04/05/06/07 | `mkt.listing.create/update/submit` | 保存/提交单飞 |
| P06 审核队列 | `ReviewTaskPage` | `GET /api/v1/market/review-queue?status=PENDING&cursor=` | 新增 MKT-API-18（聚合 SEC 审批） | `mkt.listing.review` | 手动刷新 |
| P07 审核详情 | `ReviewTaskDetail` | `GET /api/v1/market/review-queue/{approvalId}`、`POST /api/v1/market/review-queue/{approvalId}/decision` | 新增 MKT-API-18/18b（底层 SEC） | `mkt.listing.review` | 决策单飞 + 回执查询 |
| P08 我的获取 | `AcquisitionRequestPage` | `GET /api/v1/market/acquisition-requests?mine=true&cursor=` | 新增 MKT-API-11 | `mkt.install.read` | 手动刷新/轮询 |
| P09 申请详情 | `AcquisitionRequestDetail` + `AssignmentProjection` | `GET /api/v1/market/acquisition-requests/{id}`、`POST .../{id}/install`、`POST .../{id}/cancel` | 新增 MKT-API-12/13/14 | `mkt.install.request`（触发）/`mkt.install.execute`（服务） | 安装异步，轮询/对账 |
| P10 审批队列 | `ApprovalTaskPage` | `GET /api/v1/approvals?kind=market-install&status=PENDING` | **EXTEND** SEC 审批查询 | `mkt.install.approve` | 手动刷新 |
| P11 审批详情 | `ApprovalTaskDetail` | `GET /api/v1/approvals/{approvalId}`、`POST /api/v1/approvals/{approvalId}/decide` | **EXTEND** SEC 审批读/决策 | `mkt.install.approve` | 决策单飞 + 回执查询 |
| P12 安装列表 | `InstallationPage` | `GET /api/v1/market/installations?mine=true&cursor=` | 新增 MKT-API-15 | `mkt.install.read` | 手动刷新/轮询 |
| P13 安装详情 | `InstallationDetail` | `GET /api/v1/market/installations/{snapshotId}`、`POST /api/v1/market/installations/{snapshotId}/reconcile` | 新增 MKT-API-16/16b | `mkt.install.read` | 对账只读 |
| P14 审计 | `AuditEventPage` | `GET /api/v1/market/audit-events?type=&actor=&from=&to=&cursor=`、`POST /api/v1/market/audit-exports` | 新增 MKT-API-19/20（底层 SEC Audit） | `mkt.audit.read` / `mkt.audit.export` | 导出异步任务 |
| 全局 | `CapabilityProjection` | `GET /api/v1/market/me/capabilities?tenant=&context=` | 新增 MKT-API-21 | 身份自检 | 登录/身份切换时 |

> 所有列表统一返回 `{items, nextCursor}`（与控制台 `api.ts` 约定一致）；错误统一 `{error:{code,message,requestId}}`。

## 2. 读模型字段（页面渲染所需）

> 字段名用于前后端对齐，不表示数据库列名；数据表/索引由 Architect 设计。

### 2.1 ListingCard / ListingDetail

| 字段 | 类型 | 页面 | 说明/来源 |
|---|---|---|---|
| `listingId` | string | 全部 | MKT 权威 |
| `title` / `edition` / `summary` | string | 目录/详情 | Revision 展示元数据 |
| `domain` / `tags[]` / `scenarios[]` | string[] | 目录/详情 | Revision 展示元数据 |
| `ownerDisplay` / `supportInfo` / `licenseSource` | string | 详情 | Revision 展示元数据 |
| `riskLevel`（LOW/MEDIUM/HIGH）/ `riskStatement` | enum/string | 目录/详情 | Revision |
| `dataScope[]` / `dataScopeStatement` | string[]/string | 目录/详情/申请 | Revision |
| `currentRevision` | `{revisionNo, revisionDigest, publishedAt, status}` | 目录/详情 | Revision 投影 |
| `source` | `{rolePackageId, packageDigest, releaseId, releaseDigest, evaluationRunId, evaluationDigest}` | 详情/审核/审批 | RBR 引用（只读） |
| `evaluation` | `{status, freshness, summary, bindingDigest}` | 目录/详情/审核 | EVA 投影（stale/样本不足必须透明） |
| `compatibility` | `{status: COMPATIBLE/UNKNOWN/INCOMPATIBLE, note}` | 目录/详情 | RBR/Fleet 投影 |
| `capabilities` | `{visible, requestable, installable, executable, reasons{}}` | 目录/详情 | SEC 能力投影（四类独立） |
| `grants[]` | `{grantId, subject, scope, status, grantedAt}` | 详情 | AST ShareGrant 投影 |
| `revisions[]` | `{revisionNo, digest, status, createdAt, note}` | 详情/审核 | 不可变历史 |
| `screenshotRefs[]` | string[] | 详情 | AST Artifact 引用，不复制二进制 |
| `updatedAt` / `dataFreshnessAt` | ISO string | 全部 | 新鲜度展示 |

### 2.2 SourceCandidate（上架来源候选）

| 字段 | 类型 | 说明 |
|---|---|---|
| `rolePackageId` / `packageDigest` | string | RBR 权威 |
| `releaseId` / `releaseDigest` | string | RBR 权威 |
| `evaluationRunId` / `evaluationDigest` | string | RBR/EVA 权威 |
| `frozen` / `closureComplete` | boolean | 上架资格 |
| `evaluationStatus` / `evaluationFreshness` | enum | PASSED/FAILED/PENDING/INSUFFICIENT；CURRENT/STALE |
| `compatible` | boolean | Runtime 兼容 |
| `eligible` / `ineligibleReasons[]` | boolean/string[] | 服务端计算，前端不可自行推断 |

### 2.3 AcquisitionRequest

| 字段 | 类型 | 说明 |
|---|---|---|
| `requestId` | string | 幂等主键关联 |
| `listingId` / `revisionNo` / `revisionDigest` | string | 固定版本（不可变） |
| `intent` | `ACQUIRE`/`UPGRADE` | 语义固定 |
| `targetEnv` / `targetInstanceId` | string | 同租户、兼容实例 |
| `dataScope[]` / `purpose` | string[]/string | 审批依据 |
| `requester` / `tenantId` | object/string | 申请人/租户（服务端确定） |
| `payloadHash` | `sha256:…` | canonical payload 复算 |
| `status` | enum | PENDING_APPROVAL/APPROVED/REJECTED/EXPIRED/INVALIDATED/DEPLOYED/READY/UNKNOWN/FAILED/CANCELLED |
| `approvalId` / `snapshotId` | string | 关联对象 |
| `createdAt` / `updatedAt` | ISO string | — |

### 2.4 ApprovalTask（SEC 投影）

| 字段 | 类型 | 说明 |
|---|---|---|
| `approvalId` / `kind` | string / enum | `market-listing-review` / `market-install` |
| `status` | enum | PENDING/APPROVED/REJECTED/EXPIRED/INVALIDATED/CONSUMED |
| `resource` | `{type, id, revision, digest}` | 固定审批对象 |
| `payloadHash` / `expiresAt` / `round` / `requiredRule` | — | SEC 权威字段 |
| `requester` / `decidedBy` / `decidedAt` / `reason` | — | 职责分离与审计 |
| `dutiesCheck` | `{separationOfDuties, selfApprovalBlocked, reasons[]}` | 页面展示 |

### 2.5 Installation（快照 + Assignment 投影）

| 字段 | 类型 | 说明 |
|---|---|---|
| `snapshotId` / `requestId` / `approvalId` | string | MKT 快照 |
| `listingId` / `revisionNo` / `edition` | string | 固定来源 |
| `releaseId` / `releaseDigest` / `snapshotDigest` | string | RBR + MKT 复算 |
| `targetInstanceId` | string | Fleet |
| `businessState` | enum | APPROVED/INSTALLING/DEPLOYED/COMPLETED/FAILED |
| `desired` | `{releaseId, artifactId, contentDigest}` | Fleet Desired |
| `observed` | `{releaseId, artifactId, contentDigest, state, lastHeartbeat, lastError}` / null | Fleet Observed（权威） |
| `ready` | boolean | 仅由 Observed==Desired && state=ready 计算 |
| `drift` | boolean | Observed≠Desired |
| `unknownReason` / `reconciliationState` | string/enum | UNKNOWN 解释，不改写业务状态 |

### 2.6 AuditEventRow

| 字段 | 说明 |
|---|---|
| `eventId` / `eventHash` / `prevHash` | append-only 完整性 |
| `type` | LISTING_SUBMITTED/APPROVED/REJECTED/UNLISTED、SENSITIVE_VIEW、ACQUISITION_SUBMITTED、APPROVAL_APPROVED/REJECTED、INSTALL_ACCEPTED、ASSIGNMENT_READY、GRANT_REVOKED、AUDIT_EXPORTED 等 |
| `actor` / `tenantId` / `role` | 身份 |
| `target` | `{type,id,revision,digest}` |
| `requestId` / `traceId` | 关联串链 |
| `outcome` | ACCEPTED/DENIED/EXECUTED/FAILED/UNKNOWN |
| `occurredAt` / `summary` | 展示字段；敏感原文默认不返回 |

## 3. 动作 → API → 幂等/审计/权限

| 动作 | API（建议） | 请求要点 | 幂等 | 成功语义 | 权限 | 审计事件 |
|---|---|---|---|---|---|---|
| 创建上架草稿 | `POST /api/v1/market/listings` | source 引用、visibility、首版元数据 | `Idempotency-Key` | 201 Listing/Revision=DRAFT | `mkt.listing.create` | LISTING_DRAFT_CREATED |
| 保存草稿 | `PUT .../revisions/{revisionNo}` | 完整元数据 + `If-Match: revisionDigest` | revision CAS | 200 新 revisionNo | `mkt.listing.update` | LISTING_REVISION_SAVED |
| 提交审核 | `POST .../revisions/{revisionNo}/submit` | `expectedRevisionDigest` | 幂等键 | 202 Revision=IN_REVIEW + SEC 待办 | `mkt.listing.submit` | LISTING_SUBMITTED |
| 审核决策 | `POST /api/v1/market/review-queue/{approvalId}/decision`（内部复用 SEC decide） | `decision`, `reasonCode`, `note`, `expectedPayloadHash` | 决策 nonce | PUBLISHED/REJECTED | `mkt.listing.review` | LISTING_APPROVED/REJECTED |
| 下架 | `POST /api/v1/market/listings/{id}/unlist` | `reason` | 幂等 | Listing=UNLISTED | `mkt.listing.unlist` | LISTING_UNLISTED |
| 提交申请 | `POST /api/v1/market/acquisition-requests` | intent、固定 revision/digest、target、scope、purpose、`Idempotency-Key` | 强幂等（同键同载荷返首响应；异载荷 409） | 201 PENDING_APPROVAL + SEC 待办 | `mkt.install.request` | ACQUISITION_SUBMITTED |
| 审批决策 | `POST /api/v1/approvals/{approvalId}/decide`（EXTEND kind/payload 校验） | decision、reason、`expectedPayloadHash` | 决策 nonce | 申请 APPROVED/REJECTED | `mkt.install.approve` | APPROVAL_APPROVED/REJECTED |
| 安装受理 | `POST /api/v1/market/acquisition-requests/{id}/install` | `expectedApprovalId`, `expectedPayloadHash` | 幂等（executionId 唯一） | 202 快照 CREATED + Assignment Desired | `mkt.install.execute` | INSTALL_ACCEPTED |
| 对账 | `POST /api/v1/market/installations/{id}/reconcile` | — | 幂等、只读外部事实 | 200 最新投影（可能仍 UNKNOWN） | `mkt.install.read` | INSTALL_RECONCILED |
| 撤权 | `POST /api/v1/market/share-grants/{grantId}/revoke`（复用 AST 语义） | reason | 幂等 | 后续 DENY；历史保留 | `ast.share.revoke` | GRANT_REVOKED |
| 审计导出 | `POST /api/v1/market/audit-exports` | filter、reason | 幂等任务 | 202 导出任务 + AUDIT_EXPORTED | `mkt.audit.export` | AUDIT_EXPORTED |
| 能力查询 | `GET /api/v1/market/me/capabilities` | tenant/context | 只读 | 四类能力 + 原因 | 身份自检 | 无（或授权查询日志） |

**HTTP 状态建议**：400 参数；401 未认证；403 无权限/职责分离；404 不存在或无权（统一）；409 冲突/失效/无合格 Release；202 已受理（异步）；200 成功；503 依赖不可用（错误面板）。

**错误码**：见 [Functional Specification](./functional-spec.md) §6。前端必须同时展示业务解释 + `requestId`。

## 4. 复用接口与缺口（阶段三必须确认）

| 能力 | 现状（代码/契约） | 本设计使用 | 缺口/建议 |
|---|---|---|---|
| 审批查询/决策 | `GET /api/v1/approvals`（返回全量 `items`，无 kind 过滤/分页）；`POST /api/v1/approvals/{id}/decide` | P10/P11 | **EXTEND**：按 `kind`、`status`、`tenant`、`cursor` 查询；返回 payloadHash/expiresAt/duties；决策幂等与 nonce 消费需 SEC 确认 |
| 发布/评估查询 | `GET /api/v1/package-releases`、`GET /api/v1/package-releases/{id}`、`GET /api/v1/evaluation-runs` | P02/P05/P07 | **EXTEND**：按 rolePackageId/releaseId 精确查询评估绑定证据 |
| Runtime 实例/Assignment | `GET /api/v1/runtime-instances`、`GET /api/v1/runtime-assignments?roleId&runtimeInstanceId` | P03/P12/P13 | 现有 `state/desired_release_id/observed_*/drift/last_heartbeat` 可支撑投影；需按岗位/申请关联查询 |
| 审计事件 | `GET /api/v1/audit/events`（run_ledger）、`GET /api/v1/audit/authz` | P14 | **EXTEND**：市场域事件类型、筛选、分页、eventHash 完整性；导出再授权与任务 |
| ShareGrant/撤权 | 当前代码未见 `share` 路由；C-04 未关闭 | P02/P13 | 由 SEC/AST 在阶段三确认接口与语义；本设计标 `PROPOSED` |
| Principal/Decision | C-02 未关闭 | 全页面能力投影 | 不得由前端推断权限；能力投影必须来自服务端 |
| Marketplace 对象 | 未实现 | 全部 | 新增 MKT 对象/表/API；需 ADR（对象模型、幂等、审计、投影边界） |

## 5. 跨域引用与 fail-closed 规则

| 依赖 | 页面影响 | 缺失/过期时的界面行为 |
|---|---|---|
| RolePackage 未冻结/闭包不闭合 | P05 来源候选 | 不可选 + 原因；服务端二次校验拒绝 |
| EvaluationRun 缺失/stale/样本不足 | P02/P05/P07 | 显示 STALE/样本不足/未知；不显示“安全/已通过”；申请/审核按策略阻断 |
| PackageRelease 缺失/不可部署 | P03/P09/P13 | 目标不可选或安装返回 `MKT_NO_DEPLOYABLE_RELEASE`；不伪造部署 |
| RuntimeAssignment/Observed 缺失 | P12/P13 | UNKNOWN + 最后观测时间 + 对账；不显示 ready |
| SEC 审批不可用 | P06/P07/P10/P11 | 错误面板 + requestId；不本地判定通过 |
| ShareGrant/撤权服务缺失 | P02/P09 | 授权面板显示“能力暂不可用”，申请 DENY（fail-closed） |
| Audit 写入失败 | 全写操作 | 业务动作不得显示“完全成功”；按 SEC 事务策略回滚或标记待补审计 |

> 原则：**来源不明 → 不展示为通过；回执不明 → 不展示为成功；权限不明 → 默认拒绝。**

## 6. 与控制台现有前端结构的衔接建议

| 项 | 现状 | Marketplace 建议 | 备注 |
|---|---|---|---|
| 全局导航 | `console/src/App.tsx` 的 `navGroups` | 新增一个分组 `marketplace`（label「Agent 市场」）与 7 个 view | 实施时只做增量；本阶段不改代码 |
| 页面容器 | `PlatformView` + `PlatformPage` 分发 | 新增 14 个 view 映射到页组件；详情用 view 内状态或路由 | 路由不绑定 API 路径（REQ-UI-001） |
| API 客户端 | `console/src/api.ts`（`get/post/put`、`{items,nextCursor}`） | 复用；新增错误码解析与 requestId 展示 | 错误对象已有 `{error:{code,message}}`，需补 requestId |
| 状态组件 | `StatusTag`、`StudioBoundary` 等 | 复用状态标签/边界组件；扩展双轨状态卡与 digest 组件 | 新增组件仅限 Marketplace 目录 |
| 身份 | 顶栏“当前用户（治理服务验证）” | 增加租户/能力投影显示；权限隐藏入口但仍由 PEP 判定 | 不在前端存储授权结论 |

## 7. 阶段三 Architect 需要回填/确认的清单

| # | 待确认项 | 影响的设计 | 期望产出 |
|---|---|---|---|
| H-01 | MKT 四个对象（Listing/Revision/AcquisitionRequest/InstallSnapshot）的正式数据模型、唯一键、CAS、幂等记录、Outbox、Migration | 读模型字段、状态机 | 数据模型/ER/Schema |
| H-02 | `mkt.*` 与 `ast.share.revoke` 的 canonical Action 注册与 PEP 判定点 | 页面按钮与 403/404 表现 | Permission Matrix / Action Registry 提案 |
| H-03 | API 路径/方法/请求响应/错误码/幂等头与 `approvals` 扩展方式 | Design Handoff §1～§3 | API Specification |
| H-04 | 安装受理 → 快照 → Release → Assignment → 对账的两阶段投影与时序 | P09/P12/P13、UNKNOWN | State Machine + Sequence Diagram |
| H-05 | 审计事件字段、完整性、导出再授权与保留策略 | P14 | Audit Schema |
| H-06 | 评估 stale/样本不足的权威判定与阈值 | P02/P05/P07 的 S-S 表现 | 策略/依赖说明 |
| H-07 | 目录查询防枚举、计数/分页与可见性过滤的实现 | P01/P02 的 404 与计数 | 查询契约与索引 |
| H-08 | 审批 kind 与升级 intent 的命名（OQ-02） | P10/P11 队列 | Decision Log |

## 8. 追溯

| 页面/动作 | 功能 | 规则 | 需求 | Demo |
|---|---|---|---|---|
| P01 目录 | F01 | PR-11/12 | REQ-MKT-004/009 | 3 |
| P02 详情 | F02/F12 | PR-12/13/14/15 | REQ-MKT-005/009 | 4/9 |
| P03 申请 | F07 | PR-16～19 | REQ-MKT-006/007 | 5/8 |
| P05 编辑器 | F03/F04/F05 | PR-01～06 | REQ-MKT-001/002/003 | 1 |
| P07 审核 | F06 | PR-07/08 | REQ-MKT-003 | 2 |
| P09/P13 安装 | F09/F10/F11 | PR-22/23 | REQ-MKT-006/008 | 7/8 |
| P11 审批 | F08 | PR-20/21 | REQ-MKT-007/008 | 6 |
| P14 审计 | F14 | PR-15/24 | REQ-MKT-010 | 全链 |

> 完整需求矩阵见 [traceability-matrix](./traceability-matrix.md)；未决事项见 [open-questions](./open-questions.md)。

## 9. 2026-11-11 双模式增补：数据、API 与 DSH 集成

> 依据 Human 决策 M-01～M-07；完整背景见 [product-mode-integration](./product-mode-integration.md)。以下 API 均为**建议契约**，阶段三正式化。

### 9.1 新增读模型

| 模型 | 关键字段 | 使用页面 |
|---|---|---|
| `UsageGrant` | grantId、tenantId、listingId/revision、orgPositionIds[]、allowedCapabilities{skills,tools,contexts,dataScopes}、environmentConstraints、status、effectiveAt、revokedAt/By/reason、approvalId | P15、D02、D04 |
| `AutomationSubscription` | subscriptionId、listingRevision、trigger、taskTemplate、poolSelector、dispatchPolicy、quotas、outputTarget、failurePolicy、reviewPolicy、status、approvalId | P16、D05 |
| `ExecutionPool` | poolId、fleetTags、compatibility、capacity/load、tenantScope、dispatchPolicy | P17、P18 |
| `AutomationRun` | taskId、subscriptionId、triggerRef、dispatchDecision、assignment/instance、state、reviewState、termination、evidence | P18、P19、D05 |
| `ReviewTask` | reviewTaskId、runId、riskReason、policyVersion、reviewer、sla、decision、decidedAt | P19、D05 |
| `DSHResource` | resourceId、tenantId、registrationStatus、compliance、fleetTags、lastSeen | D01 门禁、P17 |

### 9.2 新增 API（建议）

| API | 方法/路径 | 说明 | Action |
|---|---|---|---|
| 会话授权申请/查询 | `POST /api/v1/market/agent-grants`、`GET /api/v1/market/agent-grants/{id}`、`GET /api/v1/market/agent-grants` | 组织岗位、能力裁剪子集、环境约束；幂等 | `mkt.grant.request/read` |
| 会话授权审批 | 复用 `POST /api/v1/approvals/{id}/decide`（kind=`market-agent-grant`） | SEC 决策；能力子集 digest 校验 | `mkt.grant.approve` |
| 撤销授权/终止 | `POST /api/v1/market/agent-grants/{id}/revoke` | 新任务拒绝；运行中立即终止 | `mkt.grant.revoke` |
| DSH 市场目录 | `GET /api/v1/market/dsh/listings` | 需 `X-DSH-Resource-Id` + 资源注册/合规证明；未注册不返回条目 | `mkt.catalog.read` + resource gate |
| DSH 我的岗位 | `GET /api/v1/market/dsh/agents` | 返回 ACTIVE Grant + 池可用性 | `mkt.grant.read` |
| DSH 启动会话 | `POST /api/v1/market/dsh/tasks` | 创建 Task(mode=SESSION) + Session；绑定 grantId/revision/assignment | `mkt.task.start` |
| 自动化订阅 | `POST/GET/PUT /api/v1/market/automation-subscriptions`、`POST .../{id}/stop` | 触发/模板/池/配额/复核；停用即终止 | `mkt.automation.subscribe/manage` |
| 自动化订阅审批 | 复用 `POST /api/v1/approvals/{id}/decide`（kind=`market-automation-subscribe`） | 参数变化失效 | `mkt.automation.approve` |
| 执行池/调度 | `GET/POST /api/v1/market/pools`、`GET /api/v1/market/pools/{id}/capacity` | 池/标签、负载、容量 | `mkt.pool.manage/read` |
| 事件运行监控 | `GET /api/v1/market/automation-runs`、`GET .../{taskId}`、`POST .../{taskId}/terminate` | 调度决策、状态、终止 | `mkt.automation.read/terminate` |
| 人工复核 | `GET /api/v1/market/review-tasks`、`POST .../{id}/decide` | 通过/驳回/转会话；PDP 判定、PEP 阻断 | `mkt.automation.review` |
| 资源注册/校验 | `POST /api/v1/dsh/resources/register`、`GET /api/v1/dsh/resources/{id}/attestation` | 资源身份、合规、租户绑定（具体机制见 OQ-29） | `dsh.resource.register/attest` |

### 9.3 审批 kind 与状态

| kind | 对象 | 关键 payload | 决策后 |
|---|---|---|---|
| `market-listing-review` | ListingRevision | revisionDigest、证据、能力上限 | PUBLISHED/REJECTED |
| `market-agent-grant` | UsageGrant | orgPositionIds、allowedCapabilities、environmentConstraints、有效期（长期） | ACTIVE/REJECTED |
| `market-automation-subscribe` | AutomationSubscription | trigger、taskTemplate、poolSelector、quotas、output、reviewPolicy | ACTIVE/REJECTED |
| `market-install` | 退役 | — | 不再新建；历史映射见 OQ-31 |

Task/TaskRun 增补状态：`TERMINATION_REQUESTED → TERMINATED`、`AWAITING_REVIEW → APPROVED/REJECTED`；Session Task 需 `grantId/sessionId`；Event Task 需 `subscriptionId/triggerRef/dispatchDecision`。

### 9.4 DSH 集成约束（阶段三确认）

1. DSH 资源必须注册并携带可验证身份（mTLS/节点身份/设备合规，OQ-29）；未注册资源目录 API 返回空/拒绝，不泄露目录。
2. DSH 用户身份由 SEC SSO/Principle 提供；Grant 主体为组织岗位，人员归属由企业身份同步（OQ-28）。
3. DSH 只缓存展示数据；授权/能力/数据范围判断必须回服务端 PEP，缓存失效不替代 PEP。
4. 会话 Task 与 Event Task 都绑定固定 Release/digest；DSH 不提供版本切换。
5. 撤销/停用/终止通过事件或轮询下发到 DSH；运行中任务收到终止指令后停止新工具调用并按安全点结束。
6. 高风险复核结果在 DSH 只读展示；复核决策在后台 P19（阶段一）。

### 9.5 需 Architect 回填

H-09 UsageGrant/AutomationSubscription/ExecutionPool 数据模型与唯一键、幂等、Outbox；
H-10 三类审批 kind 的 SEC 注册/枚举与历史迁移；
H-11 DSH 资源注册与证明机制、目录 API 门禁；
H-12 调度器（池/标签、负载、容量、排队、去重）与 TaskRun 生命周期；
H-13 立即终止的安全点、工具调用中断、partial 标记与外部副作用补偿；
H-14 PDP 高风险判定输入、复核策略与 PEP 阻断点；
H-15 Session 池级部署/可用性证据（不产生 per-user 快照）与 Release 验签。

## 10. 会话资源下发/装载增补（2026-11-11）

> 完整流程与字段见 [session-resource-delivery](./session-resource-delivery.md)；以下为 API/数据握手建议，阶段三正式化。

### 10.1 两级 Manifest

| 模型 | 关键字段 | 使用方 |
|---|---|---|
| `ReleaseManifest` | releaseManifestId、tenantId、roleId/roleRevision、releaseId、contentDigest、entries[{type,ref,version,digest,delivery,mandatory}]、policyRef、signature | 发布、授权、会话解析 |
| `SessionManifest` | sessionManifestId、sessionId、principal/orgPositions、resourceId、releaseId、resolvedVersion、entries、authorization{grantId,capabilities,dataScopes,policyVersion,toolModes,dataFlowPolicy}、runtimeConfig、modelProfile、memoryRefs、kbRefs、lease{leaseId,expiresAt,nonce}、signature | DSH 装载、审计 |

### 10.2 会话/装载 API（建议）

| API | 方法/路径 | 说明 | Action |
|---|---|---|---|
| 创建会话 | `POST /api/v1/market/sessions` | principal+tenant+roleId+resourceId/attestation+purpose+idempotencyKey；返回 sessionId、resolvedVersion、状态 | `mkt.session.create` |
| 获取 SessionManifest | `GET /api/v1/market/sessions/{sessionId}/manifest` | 签名 Manifest；DSH 校验 | `mkt.session.read` |
| 上报装载/Ready | `POST /api/v1/market/sessions/{sessionId}/ready` | 签名装载证据；EAAGP 校验后激活 Lease | `mkt.session.ready` |
| 心跳/续租 | `POST /api/v1/market/sessions/{sessionId}/heartbeat` | 续租、上报健康 | `mkt.session.heartbeat` |
| 终止 | `POST /api/v1/market/sessions/{sessionId}/terminate` | 撤销/停用/人工终止 | `mkt.session.terminate` |
| 工具注册/查询 | `GET/POST /api/v1/market/tools` | toolId/runtimeToolName/schemaDigest/executionMode/executorRef/paramConstraints | `mkt.tool.read/manage` |
| ToolGrant | `POST /api/v1/market/tool-grants` | 绑定 session/resource/tool/schema/TTL/参数约束 | `mkt.tool.grant` |
| 本地执行证据 | `POST /api/v1/market/tool-executions` | argsHash/resultHash/resource/policyVersion + 签名 | `mkt.tool.execute` |
| 资源注册表 | `GET /api/v1/market/resources` | Role/Skill/KB/Model/Memory/Runtime 条目与版本 | `mkt.resource.read` |

### 10.3 Ready 证据 schema（摘要）

```json
{
  "sessionId": "ses_...", "sessionManifestDigest": "sha256:...", "resourceId": "dsh_...",
  "loaded": [{"type":"SKILL","ref":"skill_x","digest":"sha256:...","status":"LOADED"}],
  "connectors": [{"ref":"kb_y","status":"CONNECTED","version":"..."}],
  "pep": {"policyVersion":"...","evidenceRef":"..."},
  "runtimeConfigApplied": true, "startedAt":"...", "signature":"..."
}
```

### 10.4 装载/执行状态

`SESSION_CREATING → MANIFEST_READY → LOADING → READY / LOAD_FAILED / DEGRADED(可选资源) → ACTIVE → TERMINATION_REQUESTED → TERMINATED`；本地工具 `ToolGrant: ISSUED → USED/EXPIRED/REVOKED`。

### 10.5 阶段三回填

H-16 ReleaseManifest/SessionManifest schema 与签名/验签/防重放；
H-17 类型化资源下发通道（Artifact/Gateway/Connector/Config）与内容寻址；
H-18 ToolRegistry/Gateway/本地执行器/ToolGrant 契约与证据；
H-19 KB connector、Model profile、Memory consent、Runtime config 契约；
H-20 Ready 证据校验、Lease 激活/续租/终止与失败恢复。
