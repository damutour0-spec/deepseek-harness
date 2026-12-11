# EAAGP-004 逐边状态机

| 状态 | 命令 | actor | 进入条件 | 守卫 | 原子写入 | 退出条件 | 非法流转 | 并发 | 恢复 |
|---|---|---|---|---|---|---|---|---|---|
| Listing=DRAFT | create | publisher | 来源冻结+闭包闭合 | mkt.listing.create PEP | Listing+Revision+Audit+Outbox | 提交审核 | DRAFT->PUBLISHED 拒绝 | revision CAS | 同键重试返同草稿 |
| Listing=IN_REVIEW | submit | publisher | 必填元数据齐全 | mkt.listing.review 职责分离 | Revision.status+Audit | 通过/驳回 | 自审拒绝 | CAS 冲突 409 | 以最新 revision 重试 |
| Listing=PUBLISHED | approve | reviewer | Revision=APPROVED | 非自审 quorum | Listing.status+publishedAt+Audit | 下架/修订 | PUBLISHED 原地改拒绝 | CAS | 不覆盖历史 Revision |
| Listing=UNLISTED | unlist | publisher/reviewer | 已发布 | mkt.listing.unlist PEP | Listing.status+Audit | 历史保留 | UNLISTED->PUBLISHED 拒绝 | CAS | relist 走新流程 |
| Revision=DRAFT | create | publisher | 来源合格 | 必填字段 | Revision+revisionDigest+Audit | 提交审核 | DRAFT->APPROVED 拒绝 | revision CAS | 重算 digest |
| Revision=PUBLISHED | publish | reviewer | APPROVED | 职责分离 | Revision.status+publishedAt | 新修订 SUPERSEDED | 原地改拒绝 | CAS | 新 Revision 引用 |
| AcquisitionRequest=DRAFT | create | requester | 可见+可申请 | mkt.install.request PEP | Idempotency+Acq+Approval+Audit | 受理 | 越权 403 | 六段键 | 同键同载荷返首响应 |
| AcquisitionRequest=PENDING_APPROVAL | approve | approver | SEC Request=APPROVED | mkt.install.approve PEP | nonce 消费+Decision+Audit | 生成快照 | 自审/改包 409 | nonce 唯一 | UNKNOWN 只对账 |
| AcquisitionRequest=RELEASED | execute | service | Snapshot=RELEASED | mkt.install.execute PEP | Snapshot+Execution+Audit | 交付 Release | 直接写节点拒绝 | executionId 唯一 | 按 businessReceipt 对账 |
| InstallSnapshot=CREATED | consume | service | Approval=CONSUMED | 来源/目标 digest 一致 | Snapshot+payloadHash+Audit | 调用 RBR | 篡改 digest 409 | CAS | 重投不重复业务 |
| InstallSnapshot=RELEASED | reconcile | service | 业务 receipt 到位 | state/reconciliationState 分离 | reconciliationState+Audit | 真实 ready | UNKNOWN 显示成功拒绝 | 对账幂等 | 补偿另审批 |

