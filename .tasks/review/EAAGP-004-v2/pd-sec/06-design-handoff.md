# Design Handoff — 页面 · 数据 · API 映射（T4-SEC · v2 修订稿）

- 文档状态：**DRAFT / PROPOSED（2026-11-12）**；未冻结。
- 上位：[01-page-inventory-and-ia.md](./01-page-inventory-and-ia.md)、[11-business-flows.md](./11-business-flows.md)、[12-data-model-and-authority-contract.md](./12-data-model-and-authority-contract.md)
- **重要声明**
  1. 本文件 API/Action/字段为**产品侧建议契约**，不是已批准接口；阶段三 Architect 正式化，阶段四联合校验后冻结。
  2. 复用接口以当前代码为准（`governance/src/v1.ts`、`approvals.ts`、`policy.ts`、`release-signing.ts`），缺失能力标 `EXTEND`/`NEW`；不得据此修改生产代码、Migration、SEC 注册表。
  3. 新增 Action 保持 `PROPOSED_NOT_REGISTERED`（C-01）；新增表/字段由 Architect 设计（C-07）。
  4. **Human 决策（2026-11-12）**：扩展 `approvals` 表、`approval` 简化表退役/合并；SEC 页面归治理中心·安全与审批；组织岗位 SEC/企业身份权威 + MKT 只读投影；单条撤销可直接执行、批量需二次审批；密钥按目标态 5 purpose 画但仅 Release 已实现。

## 1. 页面 → 读模型 → API 总表

| 页面 | 读模型 | API（建议） | 状态 | 权限 Action（提案） | 刷新/异步 |
|---|---|---|---|---|---|
| P09 身份与主体 | `PrincipalPage` | `GET /api/v1/sec/principals?type&source&status&org&q&cursor`、`GET /api/v1/sec/principals/{principalId}`、`POST /api/v1/sec/principals/{id}/resync`（演示/命令） | **NEW** | `sec.principal.read` / `sec.principal.sync` | 手动刷新；同步异常可重试 |
| P01 授权管理 | `GrantPage` | `GET /api/v1/market/agent-grants?tenant&status&subject&orgPosition&member&expiry&source&creator&q&cursor` | **NEW**（契约 G-02 扩展筛选） | `mkt.grant.read` | 手动刷新；游标分页 |
| P02 授权详情 | `GrantDetail` + `AuthChain` | `GET /api/v1/market/agent-grants/{grantId}` + `.../chain`（Approval→Decision→Session→ToolGrant） | **NEW** | `mkt.grant.read` | 手动刷新；运行投影可轮询 |
| M01 单条撤销 | `RevocationImpact` | `POST /api/v1/market/agent-grants/{grantId}/revoke` | **NEW**（G-05） | `mkt.grant.revoke` | 幂等 + `Idempotency-Key` |
| P12 批量撤权 | `BulkRevocationPage/Detail` | `POST /api/v1/sec/bulk-revocations`（创建+提交）、`GET /api/v1/sec/bulk-revocations/{id}`、`POST .../{id}/submit`、`POST .../{id}/retry-failed` | **NEW** | `mkt.grant.bulk-revoke.request` / `sec.revocation.approve` | 审批 → 执行异步；逐项结果 |
| P05 审批中心 | `ApprovalPage` | `GET /api/v1/approvals?kind&status&tenant&q&cursor` | **EXTEND**（kind/筛选/四类） | `sec.approval.read` | 手动刷新 |
| P06 审批详情 | `ApprovalDetail` + `ActivationReceipt` | `GET /api/v1/approvals/{approvalId}`、`GET /api/v1/approvals/{id}/activation-receipt` | **NEW/EXTEND** | `sec.approval.read` | 回执可轮询/幂等查询 |
| P06 决策 | `ApprovalDecision` | `POST /api/v1/approvals/{id}/decide`（kind/payloadHash/expiry/SoD/nonce） | **EXTEND**（当前 L369–377 仅状态更新） | 按 kind 分权 | 决策单飞 + nonce |
| P03 撤权联动 | `RevocationWavePage` | `GET /api/v1/sec/revocations?trigger&status&responsibility&exception&cursor` | **NEW** | `sec.revocation.read` | 进行中可轮询 |
| P04 联动详情 | `RevocationWaveDetail` | `GET /api/v1/sec/revocations/{waveId}`、`.../evidence`、`.../fencing` | **NEW** | `sec.revocation.read` | 对账只读 |
| P07 密钥与信任库 | `KeyPage` / `TrustAnchorPage` / `VerifyEventPage` | `GET /api/v1/sec/keys`、`GET /api/v1/sec/trust-anchors`、`GET /api/v1/sec/verify-events` | **NEW**（无表） | `sec.key.read` | 手动刷新 |
| P08 密钥详情/轮换 | `KeyDetail` | `GET /api/v1/sec/keys/{keyId}`、`POST /api/v1/sec/keys/{keyId}/rotate`（正常轮换）；紧急吊销 `POST .../revoke` | **NEW** | `sec.key.read` / `sec.key.manage` | 轮换单飞；紧急吊销 **NOT RUN** |
| P10 Action 注册表 | `ActionRegistryPage` | `GET /api/v1/sec/actions?module&status&risk&deprecated` | **NEW** | `sec.action.read` | 只读，手动刷新 |
| P11 安全审计关联 | `AuditLinkPage` | `GET /api/v1/sec/audit-links?traceId|principalId|approvalId|grantId|sessionId&cursor` | **NEW** | `sec.audit.read` | 只读检索 |
| 全局 | `CapabilityProjection` | `GET /api/v1/me/capabilities?tenant&context=console`（G-08） | **NEW** | 身份自检 | 登录/身份变化 |

> 列表统一 `{items,nextCursor}`；错误统一 `{error:{code,message,requestId,details?}}`。**payloadHash 由服务端计算，前端只展示**（SEC-R12）。

## 2. 读模型字段（增量）

### 2.1 Principal（P09）

| 字段 | 类型 | 说明 |
|---|---|---|
| `principalId` / `subjectType` / `tenantId` | string/enum | USER / ORG_POSITION / SERVICE / DSH_RESOURCE |
| `displayName` / `source` / `sourceVersion` / `sourceDigest` | string/enum | 来源：SEC_SYNC / ENTERPRISE_IDP / MKT_PROJECTION / SERVICE_REGISTRY / FLT_RESOURCE |
| `orgPositionIds[]` | string[] | 岗位集合（Human 决策 OQ-28：SEC/企业身份权威） |
| `status` | enum | ACTIVE / DISABLED / LEFT / UNKNOWN / ORPHANED |
| `validFrom/validTo/lastSyncedAt` | ISO | 有效期与同步 |
| `sync.status` / `sync.exceptions[]` | enum/array | OK/STALE/MISSING_POSITION/MEMBER_MISMATCH/DIGEST_MISMATCH/SOURCE_UNAVAILABLE |
| `related.{grants,leases,toolGrants,tasks}` | object | 只读关联计数 |
| `authority` | object | 主数据权威（企业身份）与投影来源 |

### 2.2 Approval / Activation（P05/P06）

沿用 v1 字段并扩展：

| 字段 | 类型 | 说明 |
|---|---|---|
| `kind` | enum | 四类：grant / subscribe / listing-review / **bulk-revoke**；`market-install` 退役只读 |
| `payload` | object | kind 专属 canonical proposal（见 12 §4） |
| `payloadHash`（expected/current/result） | digest/enum | 服务端计算；`result`: MATCH/MISMATCH/UNKNOWN（SEC-R12） |
| `requester` / `policyVersion` / `expiresAt` / `nonceConsumed` | object/string/bool | SoD/时效/一次性 |
| `status` | enum | PENDING/APPROVED/REJECTED/EXPIRED/INVALIDATED |
| `activationState` | enum | N/A / ACTIVATION_PENDING / ACTIVE / ACTIVATION_FAILED / RECEIPT_LOST / PARAM_CHANGED |
| `activationReceipt` | object | RECEIVED/PENDING/LOST/FAILED、mktStatus、failureCode、evidenceRef |
| `riskChange` | object | 审批前/后风险摘要（P3） |
| `diff` | object | 审批前后差异（P3，服务端生成） |
| `decision` | object | 沿用 v1 |

### 2.3 BulkRevocation（P12）

| 字段 | 类型 | 说明 |
|---|---|---|
| `bulkRevocationId` / `status` | string/enum | DRAFT/PENDING_APPROVAL/APPROVED/REJECTED/INVALIDATED/EXECUTING/PARTIALLY_SUCCEEDED/SUCCEEDED/FAILED |
| `targetGrantIds[]` / `orgPositionIds[]` | string[] | 至少一个非空 |
| `reason` | enum/string | 必填 |
| `impactSnapshot` | object | grant 数/会话/Lease/ToolGrant/风险等级/digest |
| `payloadHash` / `approvalId` | digest/string | 二次审批绑定 |
| `requestedBy` / `approvedBy` | object | 职责分离 |
| `items[]` | array | 逐 Grant：grantId/state/未完成原因/重试/回执/waveId |
| `summary` / `closeCondition` | object | total/revoked/failed/skipped/conflict + 关闭条件 |

### 2.4 RevocationWave 扩展（P03/P04）

| 字段 | 类型 | 说明 |
|---|---|---|
| `responsibleModules[]` | enum[] | MKT / RUN / GW / DSH / SEC（责任模块） |
| `exceptionClass` | enum | NONE / OFFLINE / EVIDENCE_MISSING / PARTIAL / UNCERTAIN / CONFLICT |
| `riskLevel` / `owner` | enum/string | 风险等级与责任归属 |
| `fencing` | object | epoch 已下发/本地 PEP 已应用/在途调用/离线模式/证据 |
| `closeCondition` | object | 回执齐备/会话终态/补偿责任 |
| `items[]` | array | Lease/ToolGrant/会话逐项状态与证据 |
| `compensations[]` | array | 补偿结果与关闭状态 |

### 2.5 Key（P07/P08）

| 字段 | 类型 | 说明 |
|---|---|---|
| `keyId` / `purpose` / `algorithm` / `lifecycle` | string/enum | purpose 5 类；lifecycle：ROTATION / EMERGENCY |
| `implStatus` | enum | IMPLEMENTED / PLANNED（仅 Release IMPLEMENTED） |
| `status` | enum | ACTIVE / ROTATING / RETIRED / REVOKE_PENDING / REVOKED |
| `fingerprint` / `createdAt` / `rotateBy` | string/ISO | 公钥指纹、轮换期限 |
| `trustChain` | object | 依赖的 Manifest/Lease/ToolGrant/Ready 对象与 keyId（P3 可视化） |
| `operationsAllowed` | object | rotate/verify/emergencyRevoke 是否可用（未实现 purpose 禁用，SEC-R13） |

### 2.6 Action / AuditLink（P10/P11）

| 实体 | 字段 |
|---|---|
| Action | actionName/module/resourceType/action/risk/version/registrationStatus/availableRoles/requiresApproval/approvalKind/deprecated |
| AuditLink | traceId/requestId/chain[]（principal→approval→decision→grant→activation→session→toolGrant→revocation→termination）、missingLinks[]、occurredAt |

## 3. 页面动作 → 命令 → 幂等/并发

| 动作 | 命令 | 幂等/并发 | 校验 | 结果 |
|---|---|---|---|---|
| 单条撤销 | `POST /market/agent-grants/{id}/revoke` | `Idempotency-Key`；Grant revision CAS | ACTIVE + 权限 + 原因 | Grant REVOKED + wave |
| 批量撤权申请 | `POST /api/v1/sec/bulk-revocations` | `bulkRevocationId` 幂等；impactSnapshot digest | 目标 ACTIVE + 权限 + 原因 | 创建审批（待二次审批） |
| 批量审批 | `POST /api/v1/approvals/{id}/decide` | nonce | kind=bulk + SoD + impactSnapshot 一致 | APPROVED → 创建执行任务 |
| 批量执行/重试 | `POST /api/v1/sec/bulk-revocations/{id}/retry-failed` | 逐项 CAS | 仅失败且可重试 | 逐项结果更新 |
| 激活回执查询 | `GET /approvals/{id}/activation-receipt` | `approvalId+payloadHash` | — | RECEIVED/PENDING/LOST/FAILED |
| 主体重新同步 | `POST /sec/principals/{id}/resync` | 幂等（同一来源版本） | 来源可达 | 同步异常刷新（不维护主数据） |
| 密钥正常轮换 | `POST /sec/keys/{keyId}/rotate` | keyId 唯一 | IMPLEMENTED purpose + 权限 | 新钥 ACTIVE、旧钥 ROTATING |
| 紧急吊销 | `POST /sec/keys/{keyId}/revoke` | 幂等 | 更高权限 + 影响评估 | **NOT RUN（设计定义）** |
| 重试终止推送 | `POST /sec/revocations/{waveId}/retry-termination` | 同 wave 幂等 | IN_PROGRESS + 权限 | 只记录请求，不伪造终态 |
| 补偿决策 | `POST /sec/compensations/{id}/decide` | 决策幂等 | 人工确认 | 补偿结果/关闭状态（归 RUN） |

## 4. 四类 kind 的 payload 与决策后动作

| 维度 | `market-agent-grant` | `market-automation-subscribe` | `market-listing-review` | **`market-grant-bulk-revoke`** |
|---|---|---|---|---|
| 关键 payload | subject/listing 固定版本/能力/环境/purpose/expiresAt | trigger/template/pool/quota/output/failure/review | listing/revision/source digests/evaluation/dataScopes/visibility | targetGrantIds/orgPositionIds/reason/impactSnapshot |
| 决策权限 | `mkt.grant.approve` | `mkt.automation.approve` | `mkt.listing.review` | `sec.revocation.approve`（提案） |
| 通过后动作 | MKT 激活 + 回执 | 订阅 ACTIVE | Listing PUBLISHED | 创建批量执行任务（逐 Grant） |
| 失效条件 | 参数/版本变化 | 参数变化 | revision 变化 | impactSnapshot/目标状态变化 |
| UI 重点 | 能力 ⊆ revision、固定版本 | 复核策略/配额 | 评估/职责分离 | 影响快照、SoD、逐项结果 |

## 5. 跨模块状态表达（R03/R06）

页面不得把多层状态折叠成一个绿色徽标；至少分开显示：

| 层 | 状态来源 | 页面字段 |
|---|---|---|
| SEC 审批 | approval.status / decision | 审批状态、决策人、时间、nonce |
| MKT 激活 | activationState / activationReceipt | 激活动作、回执、失败原因、幂等查询 |
| MKT Grant | grant.status | ACTIVE/REVOKED/… |
| RUN/GW 凭证 | lease/toolGrant/epoch/fencing | 失效回执、epoch、fencing 应用、在途调用 |
| RUN/DSH 终止 | session state / safePoint | TERMINATED/PARTIAL/UNCERTAIN + 证据 |
| 补偿 | compensation.status | 待处理/进行中/已完成/失败 + 关闭条件 |

## 6. 错误码 → UI 映射（增量）

| 错误码（提案） | HTTP | 页面 | UI |
|---|---|---|---|
| `AUTHZ_DENIED` | 403 | 全部 | 403 面板 + 缺失能力 + requestId；不泄露对象 |
| `SEC_READ_MODEL_UNAVAILABLE` | 503 | 列表/详情 | 错误面板 + 重试 |
| `PRINCIPAL_SYNC_UNAVAILABLE` | 503 | P09 | 同步异常横幅；不显示为 ACTIVE |
| `PRINCIPAL_ORPHANED` | 409 | P09/P01 | 主体归属缺失；关联 Grant 标风险 |
| `ACTION_NOT_REGISTERED` | 403/409 | P10/P05 | 显示 PROPOSED_NOT_REGISTERED；不可用于新决策 |
| `APPROVAL_ALREADY_DECIDED` / `APPROVAL_NOT_PENDING` | 409 | P06 | 显示回执；不重复决策 |
| `GRANT_APPROVAL_PAYLOAD_MISMATCH` | 409 | P06 | INVALIDATED；旧审批失效 |
| `APPROVAL_SOD_VIOLATION` | 403 | P06 | SoD 失败；按钮禁用 |
| `ACTIVATION_RECEIPT_LOST` | 409/504 | P06/P02 | 回执丢失；幂等查询；不显示已生效 |
| `ACTIVATION_FAILED` | 409 | P06 | 激活失败 + 原因 |
| `BULK_IMPACT_CHANGED` | 409 | P12/P06 | 影响快照变化；需重新审批 |
| `BULK_APPROVAL_SOD_VIOLATION` | 403 | P12/P06 | 申请人=审批人；禁止 |
| `BULK_PARTIAL_FAILURE` | 207/409 | P12 | 逐项结果 + 重试；不回滚成功项 |
| `GRANT_CONCURRENT_STATE` | 409 | M01 | 冲突；撤销优先；刷新重试 |
| `FENCING_EPOCH_STALE` | 409 | P04 | epoch 落后；拒绝新调用；显示 fencing 状态 |
| `TERMINATION_NOT_FOUND` / `TERMINATION_CONFLICT` | 404/409 | P04 | 批次/会话状态不允许；刷新 |
| `KEY_PURPOSE_NOT_IMPLEMENTED` | 409 | P08 | 目标能力尚未开放；禁用轮换/验签 |
| `EMERGENCY_REVOKE_NOT_AVAILABLE` | 409 | P08 | 紧急吊销 NOT RUN；仅设计定义 |
| `IDEMPOTENT_CONFLICT` | 409 | 多处 | 同键异载荷；返回首个响应引用 |

## 7. 现状差距与五项决策（更新）

| # | 差距 | 现状 | 目标/决策 | 影响 |
|---|---|---|---|---|
| GAP-01 | 审批创建 API 缺失 | v1 仅 GET/decide；`approvals` 无创建 | T4-SEC 扩展创建 API（四类 kind） | P05/P06/P12 |
| GAP-02 | decide 不校验 payloadHash/过期/SoD/nonce | v1 L369–377 | EXTEND decide | P06 |
| GAP-03 | 无审批详情 API | 仅列表 | NEW `GET /approvals/{id}` | P06 |
| GAP-04 | 审批字段不足 | `approvals` 无 requester/risk/kind 语义 | 扩展字段 + 读模型；`approval_type` 语义确认 | P05/P06 |
| GAP-05 | 两套审批表 | `approval` 与 `approvals` | **Human 决策：扩展 `approvals`；`approval` 退役/合并** | 数据一致性 |
| GAP-06 | 无 Grant/激活回执 | `market_grant` 仅建议 | MKT 实施 Grant + 回执；SEC 记录/展示 | P01/P02/P06 |
| GAP-07 | 无撤权 wave 读模型 | 无 | NEW 聚合读模型（SEC/RUN/GW/DSH） | P03/P04 |
| GAP-08 | 无 Principal Registry | 仅 `users.dept` | NEW 读模型 + 同步异常（OQ-28 已决策） | P09/P01 |
| GAP-09 | 无 BulkRevocation | 无 | NEW 表 + 审批 kind + 执行任务 | P12/P06 |
| GAP-10 | 无 Action 注册表 | `policy` 粗粒度 | NEW Action/kind 注册表（C-01） | P10/P05 |
| GAP-11 | 无审计关联 | audit 事件有限 | NEW links/traceId 关联 | P11 |
| GAP-12 | 密钥/信任锚无表 | 仅 Release 签名 | NEW Key/TrustAnchor/VerifyEvent；未实现 purpose 禁用 | P07/P08 |
| GAP-13 | epoch/fencing 未实现 | Lease 最小实现 | NEW epoch/fencing/短 TTL | P04 |
| GAP-14 | 组织岗位同步未落地 | OQ-28 已决策、实现未做 | 同步 + 投影 + 异常 | P09 |

## 8. 刷新/异步/一致性

| 场景 | 策略 |
|---|---|
| 列表 | 游标分页，默认 50；筛选变化重置 |
| 详情 | 手动刷新；运行投影可 10s 轮询；不覆盖用户正在确认的模态 |
| 审批 | 单飞；`expectedPayloadHash` + nonce；回执未知按 approvalId 查询 |
| 激活回执 | 通过后轮询（建议 2s×5 → 降频）；超时显示 RECEIPT_LOST，不显示已生效 |
| 批量撤权 | 审批通过后执行异步；逐项结果轮询；部分失败可重试；不自动回滚 |
| 撤销/终止 | 先凭证失效、后终止；fencing 证据先于终态；UNKNOWN 不显示成功 |
| 密钥轮换 | 单飞；轮换后跳新钥；旧钥重叠倒计时 |
| 审计关联 | 只读检索；缺环显式标"证据缺失" |

## 9. 跨模块归属

| 数据/动作 | 所有者 | SEC 页面行为 |
|---|---|---|
| Grant 对象/状态/激活回执 | MKT | 只读 + 调 revoke/查询回执 |
| Approval/Decision/nonce | SEC | 权威 |
| Principal/岗位/同步异常 | SEC/企业身份 | 治理视图 + 重新同步（演示） |
| Action/kind 注册 | SEC | 只读治理视图（注册写入口不在 UI） |
| Lease/ToolGrant/epoch/fencing | RUN/GW/DSH | 只读投影 + 重试请求 |
| 终止/partial/补偿 | RUN/DSH | 跟踪 + 补偿决策入口（建议） |
| Key/TrustAnchor | SEC | 权威（轮换/吊销） |
| 审计关联 | SEC（聚合） | 只读检索 |

## 10. 阶段三/四需确认

1. 四类 kind（含 bulk-revoke）payload/Hash/审批字段与执行任务数据结构。
2. ActivationReceipt 接口/幂等/异常码。
3. epoch/fencing 的传递与证据（推送/心跳/本地持久化）。
4. Principal Registry 读模型与同步异常来源。
5. Action 注册表字段与注册状态（C-01）。
6. 审计关联索引/关联键。
7. `approvals` 扩展字段、`approval` 退役/合并 Migration 顺序（C-07）。
8. 批量撤权 impactSnapshot 变化阈值、租户级审批强度（OQ-SEC-14）。

## 11. NOT RUN

- 未新增/修改 API、表、Migration、Action 注册；未调用真实接口；未做契约测试。
- 未验证真实审批事务、激活回执、批量执行、fencing、终止/补偿、密钥轮换/吊销。
- E2/E3、QA、Human 验收：NOT RUN / PENDING。

## 12. TC-PD-SEC-01 / TC-SEC-03 增量（2026-11-13）

### 12.1 资源吊销 R-05（202 REQUESTED）

| 动作 | API（建议） | 语义 |
|---|---|---|
| 发起吊销 | `POST /api/v1/market/dsh/resources/{id}/revoke` | **202** `{revocationRequestId,payloadHash,expiresAt,status:"REQUESTED"}`；资源状态不变；TTL 15min |
| 暂停（对照） | `POST /api/v1/market/dsh/resources/{id}/suspend` | 200 立即生效；security 原因运行中按 ADR-14 终止 |
| 审批 | `POST /api/v1/sec/resource-revocations/{id}/decide` | 双人/SoD/事件号校验；通过后执行+级联 |
| 读模型 | `GET /api/v1/sec/resource-revocations`、`/{id}` | P05 视图；状态/TTL/事件号/影响 |
| break-glass 建号 | `POST /api/v1/sec/security-incidents`（mode=BREAK_GLASS） | 立即返回 `sec-inc-YYYYMMDD-NNNN`；保留 externalIncidentRef |
| 事件关联 | `GET /api/v1/sec/audit-links?incidentId|externalIncidentRef` | P11；`link_type=SECURITY_INCIDENT` |

字段：`revocationRequestId/resourceId/expectedRevision/reason/securityIncidentId/externalIncidentRef/requestedBy/expiresAt/status/payloadHash/impact{leases,toolGrants,sessions}/approvedBy/breakGlass{by,at,postReviewDeadline,postReviewStatus}/cascade{epoch,terminationIds}`。

SoD：`request` 与 `approve` 不能同一 Principal（S-E）；同人 → `SOD_VIOLATION`；缺事件号 → `SECURITY_INCIDENT_REQUIRED`；TTL 过期 → `REVOCATION_REQUEST_EXPIRED`；break-glass 逾期 → `BREAK_GLASS_REVIEW_PENDING`。
用途/暂停与吊销不混用；**不新增第 5 类 approvals kind**（S-C：专用 `sec_resource_revocation`，二期并入）。

### 12.2 DSH 版本锁定（TC-SEC-03）

- 建议锁 **0.2.2-rc.1**（方案 A）；唯一来源 `governance/config/dsh-version.lock`；SEC 侧清单见 `14-dsh-version-lock-and-trigger-guard.md`。
- 需同步 `DSH_RUNTIME_VERSION`、node-agent 默认、README、fixture；CI 断言版本 + 禁止触发器（`schedule`/`tool-schedule`/`webhook`）。
- 工程执行 **NOT RUN**（未改配置/未跑复测）。
