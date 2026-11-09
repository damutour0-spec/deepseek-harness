# EAAGP-004 字段级数据契约

对象权威: MarketplaceListing (聚合)、ListingRevision (不可变)、AcquisitionRequest、InstallSnapshot; 复用 SEC ApprovalRequest/ActionExecution/AuditEvent。

| 对象/字段 | 类型 | 权威来源 | 不可变 | 唯一键 |
|---|---|---|---|---|
| listing.id/tenantId/sourceTenantId | string | MKT | 是 | (tenantId,id) |
| listing.sourceRolePackageId + digest | string | RBR 引用 | 是 | - |
| listing.sourceReleaseId + contentDigest | string | RBR 引用 | 是 | - |
| listing.sourceEvaluationRunId + bindingDigest | string | RBR 引用 | 是 | - |
| listing.status/visibility/revision | enum/string/int | MKT | 否 | revision CAS |
| listingRevision.revisionDigest | string | 服务端重算 | 是 | 复算一致 |
| acquisitionRequest.canonicalPayload | object | SEC 契约 | 是 | - |
| acquisitionRequest.payloadHash | string | SHA256(canonicalPayload) | 是 | 复算一致 |
| acquisitionRequest.nonceHash | string | SHA256(nonce) | 是 | (tenantId,nonceHash) 唯一 |
| installSnapshot.snapshotDigest | string | 服务端重算 | 是 | 复算一致 |
| installSnapshot.state/reconciliationState | enum | MKT+SEC | 分离 | UNKNOWN 不改写 state |
| auditEvent.eventHash | string | SHA256(去 hash 事件) | 是 | prev/event hash 连续 |

digest 关系: payloadHash = sha256(canonical(canonicalPayload)); snapshotDigest = sha256(canonical(snapshot 去 snapshotDigest)); eventHash = sha256(canonical(auditEvent 去 eventHash))。canonical = UTF-8 递归键排序无空白。
