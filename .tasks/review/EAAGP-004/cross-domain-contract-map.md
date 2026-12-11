# EAAGP-004 跨域契约映射

| 上游字段/对象/Action/digest/状态 | 版本 | 采用位置 | 缺口 | fail-closed | 主责 |
|---|---|---|---|---|---|
| SEC Principal(kind/subjectId/tenantIds) | principal-v1 | MKT 所有 PEP | C-02 未关闭 | 请求体身份忽略 | AST/A |
| SEC Decision(effect/reasonCode) | decision-v1 | 审计 authzDecisionId | C-02 未关闭 | 默认 DENY | AST/A |
| SEC 六段幂等键 | idempotency-v1 | AcquisitionRequest | 共享向量未固化 | 同键异载荷 409 | Manager |
| SEC ApprovalRequest/Decision/ActionExecution | sec-v1 | 审批与消费 | C-03 对齐 | CONSUME_PENDING 两阶段 | RBR/B |
| SEC AuditEvent append-only | audit-v1 | 全流程审计 | - | eventHash 连续 | SEC/C |
| RBR RolePackage/packageDigest | rbr-v1 | listing 引用 | C-06 未关闭 | 闭包缺失拒绝 freeze | AST/A |
| RBR PackageRelease/contentDigest | rbr-v1 | 详情与快照 | C-03 对齐 | 无 Release 拒绝 | RBR/B |
| RBR EvaluationRun/bindingDigest | rbr-v1 | 详情证据 | - | stale 不显示安全 | RBR/B |
| Fleet Assignment Desired/Observed/ready | fleet-v1 | ready 只读投影 | - | 不伪造 ready | Fleet |
| ShareGrant 撤权 | ast.share.revoke | 撤权 | C-04 未关闭 | 缓存失效不替代 PEP | AST/A+SEC/C |
| mkt.* 六 Action | action-registry-v1 | 权限矩阵 | 语义澄清 | 未注册拒绝 | SEC/C |

mkt.package.publish 的 resource=MarketplacePackage 指 Listing 投影，非 RolePackage。
