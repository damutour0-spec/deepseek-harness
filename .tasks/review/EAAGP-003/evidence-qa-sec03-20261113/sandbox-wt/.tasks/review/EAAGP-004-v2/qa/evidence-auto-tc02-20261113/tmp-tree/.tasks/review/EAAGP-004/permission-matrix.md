# EAAGP-004 Marketplace 权限矩阵

可见/raw/申请/安装/执行是不同权限; 安装不自动获得执行权。

| 主体 -> 资源 / canonical Action | 对象范围与守卫 | 拒绝 / HTTP | PEP | 审计 |
|---|---|---|---|---|
| human -> Catalog / mkt.catalog.read | ShareGrant + 目录脱敏 | 未共享 404 | Catalog query PEP | sourceTenant/filterDigest |
| human -> Package / mkt.package.read | 精确版本/digest + 共享有效 | 撤销 403/404 | Package Resolver | packageDigest/grantId |
| publisher -> Package / mkt.package.publish | 来源 tenant + 供应链扫描 | 来源不明 409 | Publish PEP | provenanceDigest |
| installer -> InstallRequest / mkt.install.request | source/target tenant + 目标范围 + 固定包 | 可见即安装 403 | InstallRequest PEP | 双 tenant/payloadHash |
| approver -> InstallRequest / mkt.install.approve | 目标租户审批 + 职责分离 + quorum | 自审/来源变化 409 | ApprovalRequest 关联 | approvalId/round |
| service -> InstallSnapshot / mkt.install.execute | 原子消费 + 固定快照 + 来源一致 | 改包/重放 409 | 安装事务 + Artifact PEP | snapshotDigest/executionId |

新增提案 (PROPOSED_NOT_REGISTERED): mkt.listing.create/update/review/unlist、mkt.catalog.raw.read、mkt.install.read/cancel。撤权复用 ast.share.revoke 与 SEC 政策。

逻辑角色上限: market_publisher / market_installer / approver 各自独立; 安装不授予 rbr.role.execute。
