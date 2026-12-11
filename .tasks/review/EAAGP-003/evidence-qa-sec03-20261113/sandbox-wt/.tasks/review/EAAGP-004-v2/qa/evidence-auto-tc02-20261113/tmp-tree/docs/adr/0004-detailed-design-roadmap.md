# 0004. 详细方案 v3.1 落地路线（全量补全）

- 状态：accepted
- 日期：2026-10-29
- 依据：《企业Agent平台详细方案设计-v3.1》+ 评审结论

## 背景

详细方案 v3.1（生产级目标）与现有实现（阶段 1 MVP 骨架）存在差距（见《方案冲突与差距清单》）。评审结论：详细方案作为目标基线，现有实现作为迭代起点，全部补全。

## 决策

1. **数据模型渐进补全**（非一次性重构 33 表）：先补 `asset_draft`、`asset_dependencies`、`runtime_assignments`、`release_workflows`、`tool_invocations`、`context_snapshots`、`outbox_events`、`commands`/`command_receipts`、`approvals`/`approval_decisions`；`schema_details`/`ontology_*` 等 Schema/本体一等资产随「资产类型扩展」再补。
2. **对象存储**：引入对象存储（本地开发用本地目录，生产用 MinIO/S3），大内容走 `objectUri + size + digest`，Postgres 只存元数据。
3. **Outbox 可靠消息**：写操作采用「DB 事务 + outbox_events 同事务写入 → Outbox Relay 发布 NATS → 消费者按 eventId 幂等」，替换 fire-and-forget NATS。
4. **节点 mTLS**：节点注册采用 enrollment token + CSR + 证书，命令签名校验；阶段 2 落地。
5. **状态机补全**：PackageRelease 6 态 + 回滚/Superseded/Pause；TaskRun 8 态；条件更新 + 非法流转 409。
6. **前端参考**：以 `asset-center-ui`（http://localhost:7100/，7 工作区 38 视图）为高保真参考，现有 21 页逐步对齐。

## 后果

- 新增 10+ 表（分多批 migration）。
- 引入对象存储抽象 + Outbox Relay（独立工作器）。
- 状态机、审批、命令回执、事件批次等接口按 §6 契约改造。
- 前端按 7 工作区重构（资产中心/知识上下文/岗位发布/运行中心/评估运营/治理中心/系统设置）。
