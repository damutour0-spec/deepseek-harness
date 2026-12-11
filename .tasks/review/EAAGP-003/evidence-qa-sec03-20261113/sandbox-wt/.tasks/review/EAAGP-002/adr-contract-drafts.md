

## 10. 设计返工跨域对齐摘要（仍为 proposed）

| 集成 review 项 | 本领域具体对齐 | 仍由谁确认 |
|---|---|---|
| C-01 Action 命名与注册 | 文内候选 action 统一符合 `<domain>.<noun>.<verb>` 三段形状；候选映射不等于注册，旧四段以上名不作为 SEC Action。共享 `action-registry.json` 尚不存在。 | SEC owner 提供唯一 accepted registry、候选/旧名映射和兼容窗口；C-01 仍 OPEN |
| C-02 Principal/Decision 权威 | SEC JSON 使用 Principal kind `human/node/service/runtime` 与 `requesterSubjectId` 等 subject 字段；授权 `Decision.decisionId/effect` 映射 RBR audit `authzDecisionId/effect`，并与 ApprovalDecision.id 严格分开。 | 共享 Principal/Decision schema、缓存失效和跨域拒绝语义未定；C-02 仍 OPEN |
| C-03 审批事实与消费 | RBR SEC 边界 schema 与当前 SEC ApprovalRequest/ApprovalDecision/ActionExecution 字段对齐；Round.id ↔ `rbrRoundId`、SEC request id、decision id、execution id 和状态投影双向关联；nonce 仅 SEC 原子消费。 | SEC MGR-SEC-01/02 与共享事务/receipt 拓扑仍未解决；C-03 保持 OPEN/BLOCKED |
| C-05 幂等 | 唯一键是 `(tenant_id, actor_kind, actor_id, method, route_template, idempotency_key)` 六段；requestHash 单独存储，仅用于同键异载荷 409。 | SEC 公共 middleware、canonical bytes 和共享向量 JSON 缺失；C-05 仍 OPEN/BLOCKED |
| C-06 AST 精确闭包 | 明确 AST 当前只提供 ownerVersionId/closureDigest/nodes/edges/algorithmVersion/partial/truncated；其余 RBR 冻结字段逐项映射为 unresolved，字段缺失即阻断 freeze。 | AST schema 扩展或权威关联响应和映射尚未接受；C-06 仍 OPEN/BLOCKED |
| C-07 共享文件和 Migration 顺序 | approvals.ts→asset-production.ts→fleet-v1.ts→RBR 隔离 service/v1.ts 注册→共享 UI→migrations.mjs 最后登记；各域独立 additive SQL 先 expand，所有共享文件唯一写入人串行。 | 仅 DESIGN_ALIGNED；不构成编码或 Migration 授权，实际 owner/Task Order 仍待定 |

### 10.1 Human 决策卡与安全默认

- 灰度累计批次 bps、首批规模、min sample、观察窗、失败计数/率、分母/去重、重试分类和紧急暂停/回滚双人规则均未决；对应字段保持 null、Human decision status=PENDING_HUMAN_DECISION、fail-closed=true。
- 旧 PENDING 是否统一在调度点 fail-closed、暂停时是否撤回 Desired、外部业务补偿责任与证据形式，分别由 Runtime/Fleet 和业务 Owner 决策；在决定前采用不扩散新任务、保持 RUNNING pinned、不宣称业务已补偿。
- 回滚目标的历史 Evaluation 是否可复用，必须由 EVA applicability 查询决定；输入不匹配就新评估，不根据“历史上通过”推断当前适用。

现有 ADR 草案编号仅为本地索引，不是正式架构编号。本摘要不接受 ADR、不关闭 C 项，也不授权编码、Migration 或真实发布。

## 勘误注（TC-D3-ARC-02，2026-11-13，Architect）

> 只追加，不覆盖上文。上文 §10 表格是 2026-11-06～11-09 修订时的状态快照，原文保留。

- **C-03／C-05／C-06 已通过，上文 `:9-11` 的“OPEN/BLOCKED”已过期。** 依据：
  - C-03：`../cross-domain-joint-review.md:31`，2026-11-09 复审即为 `PASS / DESIGN_ALIGNED`。
  - C-05、C-06（以及 C-03）：`../cross-domain-joint-review.md:216-230`，2026-11-10 Architect A 返工复审后 `C-01～C-07 全部 PASS；overall=DESIGN_ALIGNED，open=0`（`:223`）；C-05 由共享向量 `.tasks/review/validation/cross-domain-idempotency-vectors.json` 关闭（`:229`）。
  - 结构化结果：`../cross-domain-joint-review-results.json` 中 C-03（`:56-58`）、C-05（`:94-96`）、C-06（`:118-120`）均为 `"status": "PASS"`。
  - 本域任务单：`./task-order.md:108`（2026-11-10 状态行）。
- **同一表格 `:7-8` 的 C-01、C-02“仍 OPEN”同样已过期**（同上依据，2026-11-10 全部 PASS）；审核复盘只点名 C-03/05/06，此处一并说明，不改原文。
- **口径限制**：PASS 仅为 `DESIGN_ALIGNED`（设计对齐），`closedForImplementation=false`；不代表独立 QA、Human 验收或实施授权（`../cross-domain-joint-review.md:232`）。
- 平台 v2.1 差分见 `./tc-d3-arc-02-v21-diff-2026-11-13.md`（DRAFT，DSH 相关项待 TC-D3-AST-01）。本注未提交（D-16）。
