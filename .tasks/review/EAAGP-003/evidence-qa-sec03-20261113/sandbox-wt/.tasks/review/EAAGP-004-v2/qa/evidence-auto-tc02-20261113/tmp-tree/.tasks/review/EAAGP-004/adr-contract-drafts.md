# EAAGP-004 ADR 与契约草案

- 状态: 全部 proposed; 未改共享 docs/adr 或接受状态。

**MKT-ADR-01 上架对象与受控投影 (H-MKT-01)**

A RoleDefinition 直接上架: 拒绝，非冻结无评估绑定。B RolePackage 直接引用: 权威但需防复制。C 受控投影 (推荐): Listing 引用 ID+digest。

**MKT-ADR-02 获取/订阅/安装/升级术语 (H-MKT-02)**

统一为 AcquisitionRequest(intent=ACQUIRE/UPGRADE); 受理/审批/Execution/Desired/Observed/ready 分离。

**MKT-ADR-03 上架审核与 PackageRelease 审批分离 (H-MKT-03)**

上架审核 (mkt.listing.review) 与安装审批 (SEC ApprovalRequest) 职责分离; quorum 由 SEC。

**MKT-ADR-04 可见/申请/安装/执行权限分离 (H-MKT-04/05)**

四层独立; 撤权经 ShareGrant revoke + 实际 PEP; 下架保留历史。

**MKT-ADR-05 六段幂等与 payloadHash**

(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key); payloadHash 服务端重算。
