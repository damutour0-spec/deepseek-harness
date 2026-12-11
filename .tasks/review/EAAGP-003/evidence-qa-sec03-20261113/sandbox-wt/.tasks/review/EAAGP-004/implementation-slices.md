# EAAGP-004 Full-stack 实施切片

五个切片 (MKT-S01..S05) 各自唯一 Developer 主责、输入契约、依赖顺序、回滚步骤。

## MKT-S01 合格来源上架与独立审核闭环

- 唯一 Developer: Full-stack Developer D。
- 输入契约: 来源 RolePackage 冻结 + 闭包闭合 + 评估 PASSED (AST/RBR 只读契约)。
- 新增文件: governance/src/marketplace.ts、governance/src/modules/marketplace/listing.ts、governance/db/migrations/0001-mkt-listing.sql、console/src/components/marketplace/PublisherWorkspace.tsx、console/src/components/marketplace/ReviewQueue.tsx、tests/marketplace/listing.test.ts。
- 依赖顺序: 依赖 SEC PDP 基座 (W02C) 与 AST/RBR 只读引用。
- Migration: 独立 additive SQL，含 listing/revision 唯一键与 revision CAS。
- 回滚步骤: 撤销路由注册与 Migration 回退；保留审计与决策记录。

## MKT-S02 授权目录、详情与证据下钻闭环

- 唯一 Developer: Full-stack Developer D。
- 输入契约: listing 与证据 read model。
- 新增文件: governance/src/modules/marketplace/catalog.ts、console/src/components/marketplace/CatalogPage.tsx、console/src/components/marketplace/ListingDetailPage.tsx、tests/marketplace/catalog.test.ts。
- 依赖顺序: 依赖 MKT-S01 与 ShareGrant 下推。
- Migration: catalog 索引与防枚举查询。
- 回滚步骤: 禁用目录路由；缓存失效。

## MKT-S03 获取申请、幂等与独立审批闭环

- 唯一 Developer: Full-stack Developer D。
- 输入契约: SEC 六段幂等 + ApprovalRequest(kind=market-install)。
- 新增文件: governance/src/modules/marketplace/acquisition.ts、console/src/components/marketplace/AcquisitionPage.tsx、tests/marketplace/acquisition.test.ts。
- 依赖顺序: 依赖 SEC approvals.ts (W06C) 与 IdempotencyRecord。
- Migration: acquisition/idempotency 唯一键。
- 回滚步骤: 停用申请路由；保留幂等记录。

## MKT-S04 固定安装快照、Release/Assignment 接入闭环

- 唯一 Developer: Full-stack Developer D。
- 输入契约: RBR PackageRelease + Fleet Assignment Desired/Observed 只读。
- 新增文件: governance/src/modules/marketplace/install.ts、governance/src/modules/marketplace/install-snapshot.ts、console/src/components/marketplace/DeploymentStatusPage.tsx、tests/marketplace/install.test.ts。
- 依赖顺序: 依赖 RBR release (W08B) 与 Fleet ready (W04F)。
- Migration: install_snapshot 唯一键与 reconciliationState。
- 回滚步骤: 停用 execute 路由；不写节点；对账。

## MKT-S05 升级、撤权、下架、历史与审计闭环

- 唯一 Developer: Full-stack Developer D。
- 输入契约: ast.share.revoke 与 sec.audit.export。
- 新增文件: governance/src/modules/marketplace/upgrade.ts、console/src/components/marketplace/UpgradePage.tsx、console/src/components/marketplace/HistoryPage.tsx、tests/marketplace/upgrade.test.ts。
- 依赖顺序: 依赖 SEC 撤权与审计。
- Migration: 历史查询索引。
- 回滚步骤: 停用升级/下架路由；保留历史审计。
