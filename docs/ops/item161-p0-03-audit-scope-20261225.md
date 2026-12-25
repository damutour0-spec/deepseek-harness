# item 161：P0-03 对账失败审计 `data_scope` 口径（2026-12-25）

- 范围：`governance/src/market/listing.ts` 对账失败审计 `authz_log.data_scope`；不改变拒绝体/状态/自报 digest 不采纳语义
- Owner 判定：item 161 为**准入转正及开启 `MARKET_*` 前必关**；B 线 12-25 提前启动
- 分支：`fix/followups-117-161-164-20261225`；PR 见回报

## 1. 决策（B 线）
1. **`rolePackageId`：加入审计 `data_scope`**
   - 值取自**服务端已落库 draft 的 `market_listing_revision.role_package_id`**（失败事务回滚后只读查询；不取请求体回显）
   - 用于定位本次对账尝试针对的 RolePackage；是对象引用，不是 digest
2. **自报 digest：不写入审计/拒绝体**
   - 保持 P0-03 原口径：自报 `releaseContentDigest`/`packageDigest` 只与服务器列比对；不接受、不回显原始自报值
   - 审计新增显式事实字段：`selfReportedDigestRecorded: false`；保留 `claimedDigestAccepted: false`、`authorityReconciled: false`
   - 已有服务器权威值 `authoritativeReleaseId` / `authoritativeDigest` / `authoritativePackageDigest` / `freezeStatus` 不变
3. 拒绝体不变（不新增 `rolePackageId`/自报 digest；原“自报 digest 不在拒绝体/审计 JSON”测试保持）

## 2. 实现
- `recordListingAuthorityFailure` 新增输入 `rolePackageId`，写入 `data_scope.rolePackageId`、`selfReportedDigestRecorded:false`
- `submitListingRevision` 的 authority 失败 catch：只读查询 draft `role_package_id` 后传入（查询失败仅置 null，不掩盖原错误）
- 不改 `reconcileListingAuthority` 判定、不改变错误码/响应、不写 `authz_log` 以外表、不 UPDATE 审计

## 3. 测试
- `governance/test/gapc-p0-03-listing-authority.test.mjs` 增补断言：
  - 未冻结失败审计：`rolePackageId=OPEN_PACKAGE`、`selfReportedDigestRecorded=false`、自报 digest 不出现
  - 连续两次 digest 失败审计：两行均带 `rolePackageId=GOOD_PACKAGE`、`selfReportedDigestRecorded=false`、自报 digest 不出现；第一行不被改
- 运行：`npx tsc --noEmit` PASS；`gapc-p0-03-listing-authority.test.mjs` + `gapc-p0-04-grant-authority.test.mjs` **14/14 PASS**
- NOT RUN：生产写入/MARKET 窗口/真实外部；本卡不部署

## 4. 结论/关闭
- item 161：**B 线口径已定并落地 + 测试通过**；待 A/C 复核后关闭；**不改变 P0-03 安全语义**
- 回滚：revert 本提交；无迁移/无数据变更
