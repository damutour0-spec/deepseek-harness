# EAAGP-004 逐消息时序

```mermaid
sequenceDiagram
  participant P as Publisher
  participant A as Marketplace API
  participant S as SEC/PDP
  participant R as RBR Release
  participant F as Fleet/Runtime
  participant AU as Audit/Outbox
```

## 1. 上架草稿与独立审核

前置条件: 来源 RolePackage 已冻结、闭包闭合、评估 PASSED、发布方持有 market_publisher 角色。

- 步骤: Publisher 提交来源选择 -> A 校验 sourceRolePackageDigest 与 sourceContentDigest 复算一致 -> S 校验 PEP (mkt.package.publish) -> A 事务写 Listing=DRAFT + Revision=DRAFT + Audit + Outbox。
- 失败分支: 闭包缺失/评估 stale -> A 返回 409 SOURCE_NOT_QUALIFIED，不写任何 Listing。
- 恢复步骤: 客户端重试同一 Idempotency-Key 返回同一 draft id；服务端崩溃按 Outbox 重投，不重复创建草稿。

## 2. 审核与上架

前置条件: 审核人与发布方职责分离 (非同一 subjectId)。
- 步骤: Reviewer 提交 review -> S 校验职责分离 -> A 事务写 Revision=APPROVED + Listing=PUBLISHED + publishedAt + Audit。
- 失败分支: 自审 403; 缺原因 422; revision CAS 冲突 409。
- 恢复步骤: 冲突后客户端以最新 revision 重试，不覆盖历史 Revision。

## 3. 授权目录与详情

前置条件: 查看方持有 mkt.catalog.read 与 mkt.package.read。
- 步骤: 目录查询在 SQL 下推 tenant + ShareGrant + status!=UNLISTED + classification -> 返回脱敏卡片；详情返回固定版本 digest 与证据投影。
- 失败分支: 隐藏条目与不存在统一 404 RESOURCE_NOT_FOUND，不泄露存在性；计数与分页不包含隐藏条目。
- 恢复步骤: 无副作用；缓存失效按 statusVersion/policyDigest 重新求值。

## 4. 获取申请与六段幂等

前置条件: 申请人持有 mkt.install.request，目标实例在 ShareGrant 范围。
- 步骤: 提交 canonicalPayload -> A 计算 payloadHash -> 六段唯一键占用 IdempotencyRecord -> S PEP -> A 事务写 AcquisitionRequest=PENDING_APPROVAL + SEC ApprovalRequest + Audit。
- 失败分支: 同键异载荷 409 IDEMPOTENCY_KEY_REUSED; IN_PROGRESS 409 无双写。
- 恢复步骤: 同键同载荷返回首响应；崩溃后按 IdempotencyRecord/Outbox 对账。

## 5. 审批与固定安装快照

前置条件: 审批人持有 mkt.install.approve，SEC ApprovalRequest kind=market-install 状态 APPROVED。
- 步骤: 消费 nonce -> S 原子 CONSUMED -> A 生成 InstallSnapshot(固定来源/目标/digest) -> 调用 RBR Release -> A 写 AcquisitionRequest=RELEASED + ActionExecution + Audit。
- 失败分支: 无 Release/兼容实例/越权 403; 审批过期 409 APPROVAL_EXPIRED; payload 不符 409。
- 恢复步骤: UNKNOWN 只对账不盲重试；补偿另审批。

## 6. Release/Assignment 与真实 ready

前置条件: InstallSnapshot 已交付 targetReleaseId。
- 步骤: RBR 下发 Desired -> F 节点上报 Observed -> Fleet 计算实例 ready 与 Assignment ready -> A 只读投影，不伪造 ready。
- 失败分支: 节点不可达 -> reconciliationState=PENDING，不显示成功。
- 恢复步骤: 按 businessReceipt 对账，重投不重复业务。

## 7. 升级

前置条件: 新版本完成新评估与审批。
- 步骤: 申请人 intent=UPGRADE 新 nonce -> 新 ApprovalRequest -> 新 InstallSnapshot。
- 失败分支: 复用旧审批/nonce 409; latest 静默替换 403。
- 恢复步骤: 旧版本 Assignment 保留；回滚走新 rollback Release。

## 8. 撤权

前置条件: ShareGrant 被 ast.share.revoke 撤销。
- 步骤: 撤销同事务更新权威版本 + Outbox + Audit -> 后续 PEP 按新 policyDigest 拒绝。
- 失败分支: 旧缓存/旧 grant 不得绕过；高风险每次重检。
- 恢复步骤: 在线即时；离线按 TTL/quota/epoch 收缩。

## 9. 下架

前置条件: 发布方或审核方持有 mkt.listing.unlist。
- 步骤: Listing=UNLISTED -> 目录/详情/新获取拒绝 -> 历史安装/运行/审计保留。
- 失败分支: 越权 403; 历史被删除则违反不变量。
- 恢复步骤: 恢复需 relist 新流程，不原地改写历史。

## 10. 审计与 raw/export 再授权

前置条件: 审计员持有 sec.audit.read；raw 需 sec.auditraw.read；export 需 sec.audit.export。
- 步骤: AuditEvent append-only -> eventHash 连续 -> raw/export 每次重新授权并追加审计。
- 失败分支: 拒绝也留审计；无授权 403。
- 恢复步骤: 事件不可 UPDATE/DELETE；订正走 correctsEventId。
