# EAAGP-004 Architecture Design Package

- 状态: proposed; 基线 HEAD 见 task-completion-report.md
- 需求: REQ-MKT-001 ~ 010

## 1. 端到端主线

合格 RolePackage/受控投影 -> Listing 草稿与独立审核 -> 授权目录与详情 -> 固定版本获取申请 -> 六段幂等与 payloadHash -> 独立审批 -> 固定 InstallSnapshot -> 现有 Release/Assignment -> Desired/Observed/真实 ready -> 升级/撤权/下架/历史/审计。

## 2. 逐路由 API 契约

| method | path | Action | 请求 | 响应 | 错误码 | PEP | 幂等 | 事务 | 审计 | UI |
|---|---|---|---|---|---|---|---|---|---|---|
| POST | /api/v1/marketplace/listings | mkt.listing.create(PROPOSED) | 来源 ID+digest | 201 listingId | 409 SOURCE_NOT_QUALIFIED/403 | publish | 六段键 | Listing+Revision+Audit | actor/来源 | §2.1 |
| PUT | /api/v1/marketplace/listings/:id/revisions/:rev | mkt.listing.update | 必填元数据 | 200 revision | 422 缺必填/409 CAS | publish | revision CAS | Revision+Audit | actor | §2.2 |
| POST | /api/v1/marketplace/listings/:id/review | mkt.listing.review(PROPOSED) | 决策+原因 | 200 status | 403 自审/422 缺原因 | review | 六段键 | Revision.status+Audit | actor/decision | §2.3 |
| POST | /api/v1/marketplace/listings/:id/unlist | mkt.listing.unlist(PROPOSED) | 原因 | 200 UNLISTED | 403 越权 | publish | 六段键 | Listing.status+Audit | actor | §2.5 |
| GET | /api/v1/marketplace/catalog | mkt.catalog.read | 筛选/分页 | 200 卡片 | 403/404 防枚举 | catalog | 无 | 只读下推 | 无 | §3.1 |
| GET | /api/v1/marketplace/listings/:id | mkt.package.read | - | 200 详情 | 404 防枚举 | package | 无 | 只读 | 无 | §3.2 |
| POST | /api/v1/marketplace/acquisitions | mkt.install.request | canonicalPayload | 202 acqId | 409 同键异载荷/403 | install | 六段键 | Idempotency+Acq+Approval+Audit | actor/payloadHash | §3.3 |
| POST | /api/v1/marketplace/acquisitions/:id/approve | mkt.install.approve | 决策 | 200 APPROVED | 403/409 过期 | approve | nonce | Decision+Audit | actor | §3.4 |
| POST | /api/v1/marketplace/acquisitions/:id/execute | mkt.install.execute | - | 202 aexId | 409 改包/403 | execute | executionId | Snapshot+Execution+Audit | actor | §3.4 |
| GET | /api/v1/marketplace/acquisitions/:id | mkt.install.read(PROPOSED) | - | 200 状态 | 404 | install | 无 | 只读投影 | 无 | §3.4 |

## 3. 数据设计

表 (候选): mkt_listing、mkt_listing_revision、mkt_acquisition_request、mkt_install_snapshot; 复用 SEC approval_request/decision/action_execution/idempotency_record/audit_event。

| 表 | 唯一键 | 外键/引用 | 索引 | 不可变 | revision CAS | 隔离 | Outbox |
|---|---|---|---|---|---|---|---|
| mkt_listing | (tenant_id,id) | sourceRolePackageId | status | source digest 不可变 | 是 | READ_COMMITTED | 写事件 |
| mkt_listing_revision | (tenant_id,id) | listingId | listingId | revisionDigest 不可变 | 是 | READ_COMMITTED | 写事件 |
| mkt_acquisition_request | (tenant_id,id) | listingRevisionId | payloadHash | canonicalPayload 不可变 | 是 | READ_COMMITTED | 写事件 |
| mkt_install_snapshot | (tenant_id,id) | acquisitionRequestId | targetReleaseId | snapshotDigest 不可变 | 是 | READ_COMMITTED | 写事件 |

Migration 策略: 独立 additive SQL (*-mkt-*.sql)，expand -> backfill -> shadow -> enforce -> quarantine；migrations.mjs 由 Manager 指定唯一合并人最后登记。回滚保留新表与审计，不原地删除历史。

## 4. 并发与幂等

- 消费锁顺序: IdempotencyRecord -> ApprovalRequest -> nonce/ActionExecution -> 业务对象 -> Audit/Outbox。
- 并发: 同一对象写用 revision CAS；同键同载荷返回首响应；同键异载荷 409；两个 IN_PROGRESS 竞争者只有一个产生副作用。
- 恢复: 崩溃后按 DB operation/outbox/SEC/Fleet receipt 恢复；UNKNOWN 只对账不盲重试。

## 5. 容量与降级

- 容量: 目录分页默认 50/页，附件限制 10MB/截图，普通只读缓存 TTL<=30 秒；建议目标 (未测量) 目录 P95 < 500ms。
- 降级: PDP 后端不可用 503 AUTHORIZATION_UNAVAILABLE；RBR/Fleet 不可用则申请受理但不伪造 ready；离线按 TTL/quota/epoch 收缩。
- 错误码: 401/403/404/409/422/503/202 UNKNOWN 见 cross-domain-contract-map。

## 6. 权限/审计/非功能

- 可见/raw/申请/安装/执行分离；撤权经 ShareGrant revoke + 实际 PEP；下架保留历史。
- 审计 append-only；raw/export 再授权；eventHash 连续。
- 回滚: 配置回滚不等于业务补偿；外部业务补偿单独审批并带 businessReceipt。

## 7. 错误码

| 条件 | HTTP | code |
|---|---|---|
| 未认证 | 401 | AUTHENTICATION_REQUIRED |
| 无成员/无动作 | 403 | TENANT_MEMBERSHIP_REQUIRED / ACTION_DENIED |
| 未注册/歧义 Action | 403 | ACTION_NOT_REGISTERED / ACTION_ALIAS_AMBIGUOUS |
| 他租户详情/不存在 | 404 | RESOURCE_NOT_FOUND |
| revision 冲突 | 409 | RESOURCE_CONFLICT |
| 需要审批 | 403/409 | APPROVAL_REQUIRED |
| hash/重放/旧轮次 | 409 | APPROVAL_PAYLOAD_MISMATCH / APPROVAL_REPLAYED / APPROVAL_STALE |
| 幂等并发/异载荷 | 409 | IDEMPOTENCY_IN_PROGRESS / IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD |
| PDP/归属故障 | 503 | AUTHORIZATION_UNAVAILABLE |
| 外部未知 | 202 | UNKNOWN (对账不盲重试) |
| 来源不合格 | 409 | SOURCE_NOT_QUALIFIED |

## 8. 事务与外部调用边界

- DB 事务内: IdempotencyRecord 占用、ApprovalRequest CONSUMED、nonce/Execution、业务对象、Audit/Outbox。
- 事务外: HTTP/Provider/RBR Release/Fleet 下发；提交后外部调用，结果 UNKNOWN 只对账。
- 两阶段投影: SEC Request=CONSUMED -> Execution -> InstallSnapshot -> 业务 receipt -> Assignment ready；任一步 UNKNOWN 不显示成功。

## 9. 闭包快照与兼容

- InstallSnapshot 固定 sourceRolePackageId + sourceRolePackageDigest + sourceReleaseId + sourceContentDigest + sourceEvaluationRunId + sourceEvaluationBindingDigest + provenance。
- C-06 未关闭: 缺 Role Closure 字段时 fail-closed，不得伪造 ready。
- 兼容矩阵与评估绑定 evaluationBindingDigest；stale/样本不足/UNKNOWN 明确展示。

## 10. 回滚与恢复

- 回滚: 撤销路由与 Migration 回退；保留审计与决策；业务写入补偿单独审批。
- 恢复: 崩溃按 Outbox/SEC/Fleet receipt 对账；同键同载荷重放首响应；UNKNOWN 对账。
- 撤权: 同事务更新权威版本 + Outbox + Audit；缓存失效不替代实际 PEP。
