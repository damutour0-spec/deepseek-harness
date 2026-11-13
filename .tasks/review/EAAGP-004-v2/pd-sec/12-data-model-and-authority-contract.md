# 数据模型与跨模块权威契约（T4-SEC · v2 修订稿）

- 文档状态：**DRAFT / PROPOSED（2026-11-12）**；未冻结，不作为实施授权。
- 用途：给 Architect 联合检查用的**逻辑数据模型 + 跨模块状态契约**；物理表/索引/Migration 由 Architect 定。
- 上游：[10-system-position-and-design-rationale.md](./10-system-position-and-design-rationale.md)、[11-business-flows.md](./11-business-flows.md)、[06-design-handoff.md](./06-design-handoff.md)
- 说明：标 `MKT`/`RUN`/`FLT`/`GW` 的实体**不归 SEC**，此处只定义 SEC 页面需要的引用与回执字段。

## 1. 实体关系

```mermaid
erDiagram
    PRINCIPAL ||--o{ ORG_POSITION_MEMBER : "归属"
    PRINCIPAL ||--o{ APPROVAL : "requester"
    PRINCIPAL ||--o{ USAGE_GRANT : "subject(ORG_POSITION)"
    PRINCIPAL ||--o{ PRINCIPAL_SYNC_EXCEPTION : "同步异常"
    ACTION ||--o{ APPROVAL : "kind/action"
    APPROVAL ||--o| APPROVAL_DECISION : "决策"
    APPROVAL ||--o| ACTIVATION_RECEIPT : "激活回执(MKT)"
    APPROVAL ||--o| BULK_REVOCATION : "批量撤权审批"
    BULK_REVOCATION ||--o{ BULK_REVOCATION_ITEM : "逐 Grant"
    BULK_REVOCATION ||--o{ REVOCATION_WAVE : "生成/关联"
    USAGE_GRANT ||--o{ REVOCATION_WAVE : "撤销"
    REVOCATION_WAVE ||--o{ REVOCATION_ITEM : "Lease/ToolGrant/会话"
    REVOCATION_WAVE ||--o{ SESSION_TERMINATION : "终止"
    KEY ||--o{ TRUST_ANCHOR : "信任锚"
    KEY ||--o{ VERIFY_EVENT : "验签事件"
    AUDIT_EVENT }o--o{ PRINCIPAL : "actor"
    AUDIT_EVENT }o--o{ APPROVAL : "关联"
    AUDIT_EVENT }o--o{ USAGE_GRANT : "关联"
    AUDIT_EVENT }o--o{ REVOCATION_WAVE : "关联"
```

## 2. SEC 侧实体（治理事实）

### 2.1 Principal（P09）

| 字段 | 类型 | 说明 |
|---|---|---|
| `principalId` | string | `usr.` / `pos.` / `svc.` / `dsh.` 前缀 |
| `subjectType` | enum | USER / ORG_POSITION / SERVICE / DSH_RESOURCE |
| `tenantId` | string | 租户 |
| `displayName` | string | 名称（不维护主数据，来自来源） |
| `source` | enum | SEC_SYNC / ENTERPRISE_IDP / MKT_PROJECTION / SERVICE_REGISTRY / FLT_RESOURCE |
| `sourceVersion` / `sourceDigest` | string | 来源版本与 digest（用于发现漂移） |
| `orgPositionIds[]` | string[] | 岗位集合（USER/ORG_POSITION） |
| `status` | enum | ACTIVE / DISABLED / LEFT / UNKNOWN / ORPHANED |
| `validFrom` / `validTo` | ISO | 有效期 |
| `lastSyncedAt` | ISO | 最近同步 |
| `syncStatus` | enum | OK / STALE / MISSING_POSITION / MEMBER_MISMATCH / DIGEST_MISMATCH / SOURCE_UNAVAILABLE |
| `related` | object | counts：grants/leases/toolGrants/tasks（只读投影） |
| `tenantId` + `source` + `principalId` | 唯一 | 跨租户默认拒绝 |

### 2.2 Action / kind（P10，只读）

| 字段 | 类型 | 说明 |
|---|---|---|
| `actionName` | string | 如 `mkt.grant.approve`（提案） |
| `module` | enum | MKT / AUTO / SEC / RUN / FLT / GW / DELIV / AST |
| `resourceType` | string | grant/approval/session/tool/key… |
| `action` | enum | read/write/execute/approve/revoke/terminate… |
| `risk` | enum | LOW / MEDIUM / HIGH |
| `version` | string | 注册版本/别名版本 |
| `registrationStatus` | enum | REGISTERED / PROPOSED_NOT_REGISTERED / DEPRECATED |
| `availableRoles[]` | string[] | 可用角色（投影） |
| `requiresApproval` / `approvalKind` | bool/string | 是否需审批、对应 kind |
| `deprecatedAt` | ISO | 废弃时间 |

### 2.3 Approval / ApprovalDecision（P05/P06，SEC 权威）

沿用 `approvals` 表并扩展（Human 决策 OQ-SEC-03：扩展 `approvals`，`approval` 表退役/合并）：

| 字段 | 类型 | 说明 |
|---|---|---|
| `approvalId` | string | `apr.` |
| `tenantId` | string | 租户 |
| `kind` | enum | `market-listing-review` / `market-agent-grant` / `market-automation-subscribe` / **`market-grant-bulk-revoke`**；`market-install` 退役只读 |
| `subjectRef` | string | Grant/Subscription/Listing/BulkRevocation ID |
| `requester` | object | userId/name/orgPositionIds（服务端权威） |
| `payload` | JSONB | canonical proposal（kind 专属，见 §4） |
| `payloadHashExpected` / `payloadHashCurrent` | digest | **服务端计算**；前端只展示（SEC-R12） |
| `payloadHashResult` | enum | MATCH / MISMATCH / UNKNOWN |
| `policyVersion` | string | PDP 策略版本引用 |
| `expiresAt` | ISO | 时效 |
| `nonce` / `nonceConsumed` | string/bool | 一次性消费 |
| `status` | enum | PENDING / APPROVED / REJECTED / EXPIRED / INVALIDATED |
| `invalidReason` | string | 参数变化/过期/冲突原因 |
| `activationState` | enum | N/A / ACTIVATION_PENDING / ACTIVE / ACTIVATION_FAILED / RECEIPT_LOST / PARAM_CHANGED |
| `createdAt` / `decidedAt` | ISO | 时间 |

`ApprovalDecision`：`decisionId`、`approvalId`、`approverId`、`decision`、`reason`、`decidedAt`、`decisionSignature`（沿用现有 `approval_decisions`，不新造等价物）。

### 2.4 ActivationReceipt（R06，跨模块回执，SEC 记录/展示）

| 字段 | 类型 | 说明 |
|---|---|---|
| `receiptId` | string | `act.` |
| `approvalId` / `payloadHash` | string/digest | 幂等键：同 approval+hash 只激活一次 |
| `grantId` | string | MKT Grant |
| `state` | enum | RECEIVED / PENDING / LOST / FAILED |
| `mktStatus` | enum | ACTIVE / FAILED / PARAM_CHANGED |
| `receivedAt` / `lastQueriedAt` | ISO | 回执时间 |
| `failureCode` / `failureReason` | string | 失败原因 |
| `idempotencyKey` | string | 幂等查询键 |
| `evidenceRef` | string | 回执证据 |

### 2.5 BulkRevocation / Item（R02）

| 字段 | 类型 | 说明 |
|---|---|---|
| `bulkRevocationId` | string | `bkr.` |
| `tenantId` / `status` | string/enum | DRAFT/PENDING_APPROVAL/APPROVED/REJECTED/INVALIDATED/EXECUTING/PARTIALLY_SUCCEEDED/SUCCEEDED/FAILED |
| `targetGrantIds[]` / `orgPositionIds[]` | string[] | 至少一个非空 |
| `reason` | enum/string | 必填；安全事件/岗位停用/租户停用/策略变更/其他 |
| `impactSnapshot` | object | 审批时影响快照：grant 数、会话/Lease/ToolGrant 数、风险等级、digest |
| `payloadHash` | digest | canonical payload 绑定 |
| `approvalId` | string | 二次审批 |
| `requestedBy` / `approvedBy` | object | 职责分离 |
| `execution` | object | startedAt/finishedAt/batchJobId |
| `summary` | object | total/revoked/failed/skipped/conflict |
| `closeCondition` | object | 回执齐备 + 会话终态 + 补偿责任 |

`BulkRevocationItem`：`itemId`、`bulkRevocationId`、`grantId`、`state`（PENDING/REVOKED/FAILED/SKIPPED/CONFLICT）、`mktReceipt`、`waveId`、`failureCode`、`retryable`、`attempts`。

### 2.6 RevocationWave / Item / SessionTermination（P03/P04）

| 实体 | 字段 | 责任 |
|---|---|---|
| RevocationWave | waveId、trigger、grantId/subscriptionId/bulkRevocationId、epochBefore/After、status、startedAt/completedAt、responsibleModules[]、exceptionClass、riskLevel、closeCondition、evidenceRef | SEC 聚合读模型（OQ-SEC-07 待定） |
| RevocationItem | itemId、waveId、objectType（LEASE/TOOL_GRANT/SESSION）、objectId、state、invalidatedAt、fencingApplied、evidenceRef | RUN/GW |
| SessionTermination | sessionId、resourceId、state、safePoint、steps、partial、sideEffects、compensation、evidenceRef | RUN/DSH |
| Compensation | compensationId、sessionId、toolId、mode、status、owner、closeCondition | RUN（SEC 只读） |

### 2.7 Key / TrustAnchor / VerifyEvent（P07/P08）

| 实体 | 字段 | 说明 |
|---|---|---|
| Key | keyId、purpose（RELEASE/MANIFEST/LEASE/TOOL_GRANT/READY）、algorithm、status、implStatus（IMPLEMENTED/PLANNED）、publicKeyFingerprint、createdAt、rotateBy、lifecycle | 正常轮换与紧急吊销分开 |
| TrustAnchor | anchorId、keyId、source、fingerprint、status（TRUSTED/RETIRED/REVOKED/UNKNOWN）、validFrom/To、overlapWindow | 轮换重叠 |
| VerifyEvent | eventId、type、keyId、subjectRef、result（PASS/FAIL/UNKNOWN）、reason、occurredAt | 失败可见 |

### 2.8 AuditEvent / AuditLink（P11）

| 字段 | 类型 | 说明 |
|---|---|---|
| `eventId` / `tenantId` / `traceId` / `requestId` | string | 审计主键与关联 |
| `actor` / `action` / `resource` | object/string | 主体/动作/对象 |
| `beforeRef` / `afterRef` | string | 前后值引用 |
| `occurredAt` | ISO | 时间 |
| `integrityMeta` | object | 哈希/签名/链 |
| `links[]` | object[] | 关联对象类型+ID（Principal/Approval/Grant/Session/ToolGrant/Wave/Termination） |

## 3. 跨模块状态契约（R03/R06）

### 3.1 Approval × Grant 激活

| SEC Approval | MKT Grant | ActivationReceipt | 页面表达 |
|---|---|---|---|
| PENDING | PENDING_APPROVAL | N/A | 待审批 |
| APPROVED | PENDING_APPROVAL | PENDING | 审批通过 · 等待激活（不显示已授权） |
| APPROVED | ACTIVE | RECEIVED | 已激活（显示回执） |
| APPROVED | PENDING_APPROVAL | LOST | 回执丢失 · 幂等查询（不显示已生效） |
| APPROVED | — | FAILED | 激活失败 + 原因 |
| INVALIDATED | DRAFT | PARAM_CHANGED | 参数变化 · 旧审批失效 |
| REJECTED | REJECTED | N/A | 已驳回 |

### 3.2 撤销命令 × 凭证失效 × 终止

| SEC（命令/证据） | MKT（Grant） | RUN/GW（Lease/ToolGrant/epoch） | Session | 页面表达 |
|---|---|---|---|---|
| 已命令 | ACTIVE | 无回执 | — | 命令已发出 · 等待 MKT 回执（不显示已撤销） |
| 已命令 | REVOKED | 无回执 | — | 已撤销 · 凭证失效待确认 |
| 已命令 | REVOKED | epoch 已升/Lease 失效 | TERMINATING | 凭证失效 · 终止中 |
| 证据齐备 | REVOKED | 失效 | TERMINATED | 撤权完成 |
| 证据不齐 | REVOKED | 部分/未知 | PARTIAL/UNCERTAIN | 部分完成/UNKNOWN + 关闭条件 |
| 批量 | 逐项不同 | 逐项不同 | 逐项不同 | 逐 Grant 结果 + 汇总，不折叠成单一状态 |

### 3.3 fencing / epoch

| 字段 | 责任 | 契约 |
|---|---|---|
| `revocationEpoch` | RUN/GW | 单调递增；DSH 本地缓存；收到更高 epoch 立即失效 ToolGrant/Lease |
| `fencingToken` | RUN/GW → PEP | 工具调用前校验本地 epoch ≥ 服务端；旧 epoch 拒绝 |
| `shortTTL` | DELIV/GW | Lease/ToolGrant 短 TTL；控制面不可达时 fail-closed |
| `fencingAppliedAt` / `fencingEvidence` | PEP/RUN | 页面显示"fencing 已应用"及证据；无证据显示未知 |

## 4. 四类审批 kind 的 payload 要点

| 维度 | grant | subscribe | listing-review | **bulk-revoke（新增）** |
|---|---|---|---|---|
| 关键字段 | subject/listing 固定版本/能力裁剪/environment/purpose/expiresAt | trigger/templateDigest/pool/quota/output/failure/review | listing/revision/source digests/evaluation/dataScopes/visibility | **targetGrantIds/orgPositionIds/reason/impactSnapshot** |
| payloadHash | canonical proposal | 同左 | 同左 | 必须覆盖 impactSnapshot |
| 决策权限 | `mkt.grant.approve` | `mkt.automation.approve` | `mkt.listing.review` | `sec.revocation.approve`（提案） |
| 通过后动作 | MKT 激活 + 回执 | 订阅 ACTIVE | Listing PUBLISHED | 批量执行任务 + 逐项结果 |
| 失效条件 | 参数/版本变化 | 参数变化 | revision 变化 | **impactSnapshot 变化/目标 Grant 状态变化** |
| 特殊校验 | 能力 ⊆ revision | 高风险复核策略 | 评估 PASSED/CURRENT | 申请人≠审批人；目标均在 ACTIVE；影响快照一致 |

## 5. 幂等与并发键

| 动作 | 幂等键 | 并发控制 | 失败/重放 |
|---|---|---|---|
| 创建审批 | `Idempotency-Key` + tenant | 唯一键 | 同键异载荷 → 409 |
| 决策 | `approvalId + nonce` | 状态 CAS | 重复返回首次结果 |
| 激活回执 | `approvalId + payloadHash` | 唯一键 | 重复回调不重复激活 |
| 单条撤销 | `grantId + revoke command id` | Grant revision CAS | 重复返回首次 wave |
| 批量撤权 | `bulkRevocationId` | 状态 CAS + 逐项 CAS | 部分失败不回滚，逐项重试 |
| 密钥轮换 | `keyId + newKeyId` | 唯一 keyId | 防重复轮换 |
| fencing | `revocationEpoch` 单调 | 服务端 epoch / 本地持久化 | 旧 epoch 拒绝 |

## 6. 与现有实现的差距（供 Architect）

| # | 差距 | 现状 | 目标 | 影响 |
|---|---|---|---|---|
| DM-01 | 审批表两套 | `approval`（移动审批）与 `approvals`（v1）并存 | 扩展 `approvals`；`approval` 退役/合并（Human OQ-SEC-03） | P05/P06 |
| DM-02 | 无 Principal Registry/岗位表 | 仅 `users.dept`、`org_sync_run` | Principal + 岗位 + 同步异常 + 投影 | P09/P01/P12 |
| DM-03 | 无 ActivationReceipt | 无 | 新表/读模型 + 幂等键 | P06/P02 |
| DM-04 | 无 BulkRevocation/Item | 无 | 新表 + 审批 kind + 执行任务 | P12/P06/P03 |
| DM-05 | 无 RevocationWave 读模型 | 无 | 聚合 SEC/RUN/GW/DSH | P03/P04 |
| DM-06 | 无 Action 注册表 | `policy` 粗粒度 read/write/execute/* | Action + kind 注册表 | P10/C-01 |
| DM-07 | 无密钥/信任锚表 | 仅 Release 签名（环境变量） | Key/TrustAnchor/VerifyEvent | P07/P08 |
| DM-08 | 无审计关联索引 | audit 事件有限 | links/traceId 关联 | P11/R08 |
| DM-09 | `revocationEpoch`/fencing 未实现 | Lease 最小实现 | epoch/fencing/短 TTL | P04/R04 |
| DM-10 | 组织岗位同步未落地 | OQ-28 已决策，实现未做 | 同步/投影/异常 | P09 |

## 7. NOT RUN

- 未创建任何表/字段/API；未运行审批、批量撤权、激活回执、fencing、终止/补偿、密钥轮换。
- 数据模型为逻辑建议，物理设计/索引/Migration 顺序由 Architect 在联合检查中确认（C-07）。
