# `approval` 退役 / `approvals` 扩展的 Migration 顺序与兼容方案

- 文档状态：`proposed`（EAAGP-004-v2 P0 契约返工；**未经 Human/Manager/Human 审批，不构成实施授权**）
- 日期：2026-11-12（契约返工轮）
- 主责：SEC（执行）+ Architect（契约一致性）；流程负责人：Manager Agent（C-07 串行顺序）
- 返工来源：`joint-check-rework-task.md` P0-6；`joint-check-sec-flt.md` §3.3、MIG-JC-02/03/05、§9.2 FIX-11、§11.2 第 4 条
- 上游：`approvals-schema-migration.md`（字段/枚举 DDL）、`governance/src/v1.ts` L357–369、`governance/src/approvals.ts` L6–47、`web-legacy/src/pages/Approvals.tsx`、`governance/db/migration-p2.sql` L38
- 效力：只定义顺序、兼容、门禁与回滚；本轮不写/不执行 Migration，不改生产代码/PD 文件。

---

## 0. 原则

1. **Expand → Migrate → Contract**：先加列/建表 → 回填/双写 → 切读 → 停写 → 冻结 → 退役。
2. **任何一步失败可用 feature flag 回退，不 DROP 数据**；首个版本**不** `DROP approval`。
3. **SEC 先行**：审批扩展（M1–M5）必须先于任何创建审批的域（MKT Grant/订阅、SEC Bulk）。
4. **禁止改同一迁移**：所有 SEC Migration 进入 C-07 共享串行顺序，不得与 AST/RBR/FLT/MKT 并发抢跑。
5. **旧 UI 不中断**：`web-legacy` 的 `/approvals` 在退役前保持可用；决策枚举由适配层映射。

---

## 1. 现状与消费者（迁移约束）

| 调用方 | 表/端点 | 现状 | 迁移期要求 |
|---|---|---|---|
| `governance/src/v1.ts` L357–369 | `approvals`、`/api/v1/approvals` | GET + decide；无创建；decision `approve/reject`；写小写 | 保留端点；适配层映射；M3 后写大写 |
| `governance/src/approvals.ts` L6–47 | `approval`、`/approvals` | 创建/列表/决策；decision `approved/rejected` | M10 前保持可用；M10 切表；旧 ID 经 `legacy_approval_map` 解析 |
| `web-legacy/src/pages/Approvals.tsx` | `/approvals` | 轮询 5s；`approved/rejected` | 不改 UI；服务端适配；M11 前下线或切新 API |
| Console `GovernanceChainPages.tsx` | `/api/v1/package-releases` | 发布审批不走这两张表 | 不受影响 |

**结论**：`approval` 不是“没人用的历史表”，退役必须带桥接。

---

## 2. Migration 阶段（M0–M11）

> 每阶段都给出：动作、行为、门禁（Go/No-Go）、回滚。DDL 见 `approvals-schema-migration.md` §3。

### M0 预检（只读）

| 项 | 内容 |
|---|---|
| 动作 | 统计 `approval`/`approvals` 行数、`status` 分布、租户分布、`approval_decisions.decision` 分布、重复/孤儿行；全量备份（沿用 `.runtime/backups/`） |
| 行为 | 不改变任何数据/行为 |
| 门禁 | 备份可恢复演练通过；统计结果记录到 Task Order 证据 |
| 回滚 | 不需要 |

### M1 Action / kind 注册

| 项 | 内容 |
|---|---|
| 动作 | 建 `sec_action_registry`（若未建）与 `sec_approval_kind`；种入四类 kind + `sec.*`/`mkt.*`/`dsh.*` Action（含 `PROPOSED_NOT_REGISTERED` 与 `DEPRECATED` 的 `market-install`） |
| 行为 | 只影响校验 allowlist；不改变现有审批读写 |
| 门禁 | 注册行可查询；`market-grant-bulk-revoke` 为 `PROPOSED_NOT_REGISTERED`（ADR-15 批准前不得 `REGISTERED`） |
| 回滚 | 删除种子行 / 关闭校验 flag `sec.actionRegistry.enforce` |

### M2 `approvals` 加列 + 新表

| 项 | 内容 |
|---|---|
| 动作 | 按 `approvals-schema-migration.md` §3.1 加列（nullable/默认）；建 `approval_nonce`；建索引；约束先 `NOT VALID` |
| 行为 | 旧代码不受影响（新列可空/有默认） |
| 门禁 | `INSERT`/`SELECT` 旧代码回归通过；新列不阻塞写入 |
| 回滚 | 保留列（不删）；关闭新功能 flag |

### M3 历史规范化

| 项 | 内容 |
|---|---|
| 动作 | `UPDATE approvals SET status_raw=status, status=UPPER(status)`；未知值 → `UNKNOWN` + 审计；`approval_decisions.decision` 归一为 `APPROVE/REJECT`；补 `created_at/updated_at`；`decided_at` 对已决行回填 |
| 行为 | 新旧 API 都读大写；旧代码需适配大小写 |
| 门禁 | 验证 SQL（`approvals-schema-migration.md` §7）1–3 通过；`v1.ts` 已改为写大写（**同批发布**） |
| 回滚 | `status_raw` 可恢复；`UPDATE approvals SET status=status_raw`（仅回滚期） |

> **禁止**只改 DB 不改 API，或只改 API 不改 DB：否则同一张表同时出现大小写。

### M4 `approval` 桥接 + 双写

| 项 | 内容 |
|---|---|
| 动作 | 建 `legacy_approval_map`；用 **Node 脚本**（不能用 SQL 拼 hash）把历史 `approval` 行回填到 `approvals`/`approval_decisions`（规则见 §3）；开启 `sec.approval.dualWrite=true`：旧 `/approvals` 创建/决策时同步写 `approvals`（同一事务）。**M4 之后新建的旧式审批**使用新 ID `apr.<ulid>`、`approval_type='market-install'`、`subject_type='TOOL_ACTION'`，并写一条 `legacy_approval_map`（`legacy_id` = 旧表新行 id），保证新旧 ID 双向可解析。 |
| 行为 | 旧审批历史可在新表查；新审批也能被新 API 读 |
| 门禁 | 桥接完整率 100%（无孤儿）；重跑幂等；旧 UI 创建/决策仍成功 |
| 回滚 | 停双写；旧表仍在；删除回填行（按 `approval_id LIKE 'apr.legacy.%'`） |

### M5 审计表

| 项 | 内容 |
|---|---|
| 动作 | 建 `sec_audit_event`/`sec_audit_link`（见 `sec-read-models.md` §4）；先双写**关键审批事件**（created/decided/activated/invalidated/expired） |
| 行为 | 不改变业务路径；审计查询可先用新表 |
| 门禁 | 审批事件与 `approvals` 状态一致（抽样对账）；写入失败不阻断业务但标 `auditPending` |
| 回滚 | 关闭双写；保留表 |

### M6 ActivationReceipt

| 项 | 内容 |
|---|---|
| 动作 | 建 `sec_activation_receipt`（见 `activation-receipt-contract.md`）；部署 SEC 消费者与 MKT 生产者（flag 默认关） |
| 行为 | 只影响新 kind；Grant/订阅激活改为等待回执 |
| 门禁 | 回执契约测试（A-01～A-12）通过；flag 灰度 1 租户 |
| 回滚 | 关消费者/生产者；审批显示 `RECEIPT_LOST`（诚实降级） |

### M7 Principal

| 项 | 内容 |
|---|---|
| 动作 | 建 `sec_principal`/`sec_org_position`/`sec_org_position_member`/`sec_principal_sync_exception`；只读投影同步 |
| 行为 | 不写企业主数据 |
| 门禁 | 同步异常码可产生；`MKT_PROJECTION` 不作为 SEC 来源 |
| 回滚 | 停同步；保留表 |

### M8 Bulk / Wave

| 项 | 内容 |
|---|---|
| 动作 | 建 `sec_bulk_revocation`/`_item`、`sec_revocation_wave`（只读投影）；批量 kind 生效前提 |
| 行为 | 依赖 ADR-15 批准 + SEC 注册表 `REGISTERED` |
| 门禁 | 批量创建/审批/逐项执行契约测试通过；`market-grant-bulk-revoke` 已注册 |
| 回滚 | 停执行任务；kind 回 `PROPOSED_NOT_REGISTERED` |

### M9 Keys

| 项 | 内容 |
|---|---|
| 动作 | 建 `sec_key`/`sec_trust_anchor`/`sec_verify_event`；仅 Release purpose 有实现 |
| 行为 | 未实现 purpose 禁用轮换/验签 |
| 门禁 | `KEY_PURPOSE_NOT_IMPLEMENTED` 生效；紧急吊销仍 `NOT RUN` |
| 回滚 | 回退信任库；停用新表 |

### M10 冻结 `approval`（停写）

| 项 | 内容 |
|---|---|
| 动作 | 停写旧表；`/approvals` 端点改为读写 `approvals`；旧 ID 经 `legacy_approval_map` 解析；`approval` 只读 |
| 行为 | 旧 UI 仍可用（响应形状保持）；新 API 成为唯一写路径 |
| 门禁 | 旧 UI 创建/列表/决策 E2E 通过；双写已稳定 ≥1 发布周期；无未桥接行 |
| 回滚 | 重新开启旧写（flag `legacy.approval.write=true`）；旧表数据未删 |

### M11 退役（需 Human 批准 + 备份）

| 项 | 内容 |
|---|---|
| 动作 | 保留一个发布周期后：`ALTER TABLE approval RENAME TO approval_legacy`（优先）或 `DROP`（需 Human 批准 + 备份 + 审计留档） |
| 行为 | 历史只读；`legacy_approval_map` 仍可回查 |
| 门禁 | Human 书面批准；备份校验；无应用引用（grep 证据） |
| 回滚 | 恢复备份/改回表名 |

---

## 3. 回填规则（M4，必须用 Node 脚本）

```text
approval.id BIGSERIAL
  → approvals.id            = 'apr.legacy.' + id
  → tenant_id               = 'default'（旧表无租户；由 Manager/SEC 确认是否单租户）
  → approval_type           = 'market-install'（历史 kind；注册表标 DEPRECATED）
  → subject_type            = 'TOOL_ACTION'
  → subject_ref             = 'tool:' + approval.tool
  → payload                 = { tool, reason }
  → payload_hash            = canonicalDigest(payload)          // 用 compiler.ts::canonicalJson
  → policy_version          = 'legacy'
  → requester_json          = { displayName: approval.requester }
  → requester_principal_id  = NULL（旧表无主体 ID）
  → status                  = map(approval.status):
                              pending→PENDING, approved→APPROVED, rejected→REJECTED,
                              expired→EXPIRED, 其他→UNKNOWN（写审计）
  → status_raw              = approval.status
  → activation_state        = 'N/A'
  → decided_at              = approval.decided_at
  → idempotency_key         = 'legacy:approval:' + id
  → created_at              = approval.created_at
  → legacy_approval_map(legacy_id=id, approval_id='apr.legacy.'+id, source_status=...)

approval_decisions（对已决行）:
  → id            = 'ad.legacy.' + approval.id
  → tenant_id     = 'default'
  → approver_id   = approval.decided_by
  → decision      = decided_by? (approved→APPROVE, rejected→REJECT)
  → decision_source = 'MIGRATION'
  → nonce_hash    = NULL
  → decided_at    = approval.decided_at
```

**幂等**：同一 `legacy_id` 重跑必须 `ON CONFLICT DO NOTHING` 或先查 `legacy_approval_map`；不得产生重复 `approvals` 行。

**禁止**：

1. 用 SQL `md5()`/`sha256()` 拼 payload hash（与 canonical JSON 不一致）。
2. 把 `market-install` 历史映射成 `market-agent-grant` 或 `market-automation-subscribe`（ADR-0011 明确不伪造等价物）。
3. 修改历史 `created_at`/`decided_at`。

---

## 4. 兼容层设计

### 4.1 `web-legacy`（不改 UI）

| 阶段 | 行为 |
|---|---|
| M4–M9 | `/approvals` 走旧表；服务端双写 `approvals`；decision `approved/rejected` 映射为 `APPROVE/REJECT` 后再落库 |
| M10 | `/approvals` 改为读写 `approvals`；`legacyId` 数字路径先查 `legacy_approval_map`；响应保持旧字段名（`id/requester/tool/status/decided_by`） |
| M11 | UI 下线或切换新页面；旧端点返回 `410 LEGACY_APPROVALS_RETIRED`（需 Manager 确认保留期） |

### 4.2 `governance/src/approvals.ts`

- 新增 `normalizeDecision()` 与 `legacyApprovalAdapter()`；旧值 `approved/rejected` 映射到 `APPROVE/REJECT`。
- M10 起停止 `INSERT INTO approval`；所有写走 `approvals` + `legacy_approval_map`。
- 旧响应字段由视图/映射函数生成，不要求 DB 保留旧列。

### 4.3 `governance/src/v1.ts`

- 保留 `/api/v1/approvals` GET/decide；新增 `POST /api/v1/approvals` 与详情（见 `sec-approval-api-contract.md`）。
- decide 必须带 `expectedPayloadHash` + `nonce`；**兼容期**对 `web-legacy` 来源（`X-Client: web-legacy` + 服务账号）由服务端代发 nonce，并写 `decision_source='LEGACY_ADAPTER'`。
- 兼容期结束（1 个发布周期）后移除代发逻辑。

---

## 5. C-07 共享 Migration 顺序（更新提案）

```text
1. SEC 基础：M1 注册表 → M2 approvals 加列 → M3 规范化 → M4 桥接/双写 → M5 审计
2. FLT 基础：flt_dsh_resource / flt_pool / flt_resource_attestation（additive）
3. SEC 扩展：M6 回执 → M7 Principal → M8 Bulk/Wave → M9 Keys
4. MKT：listing / grant / subscription（引用 SEC 审批与 FLT 池，不建 market_pool）
5. AUTO：调度器/队列（依赖 FLT 池与 MKT 订阅）
6. RUN/GW/DELIV：按 Manager 串行表
7. M10 冻结 approval → M11 退役（需 Human 批准）
```

**硬约束**：

- SEC `approvals` 扩展（M1–M5）**不晚于** MKT Grant/订阅、SEC Bulk 的创建 API。
- FLT 池/资源表**不晚于** MKT 订阅（`poolSelector.poolId`）与 AUTO 调度器。
- MKT Migration **不得**创建 `market_pool`/`market_pool_member`（见 `d5-pool-candidate-contract.md`）。
- 所有 Migration 进入共享串行顺序，禁止并发抢跑；回滚用 flag + 保留列。

---

## 6. 门禁与验收清单

- [ ] M0 备份可恢复；统计已记录。
- [ ] M1 注册表可查；`market-install` 为 `DEPRECATED`；第 4 类为 `PROPOSED_NOT_REGISTERED`。
- [ ] M2 旧代码回归通过；新列不阻塞写。
- [ ] M3 验证 SQL 通过；`v1.ts` 与 DB 同批写大写。
- [ ] M4 桥接 100%；重跑幂等；旧 UI 创建/决策仍可用。
- [ ] M5 审计双写；抽样与状态一致。
- [ ] M6 回执测试 A-01～A-12 通过；flag 灰度。
- [ ] M7 Principal 同步异常可产生；无 `MKT_PROJECTION` 作为 SEC 来源。
- [ ] M8 批量契约测试通过；kind 已 `REGISTERED`（ADR-15 批准后）。
- [ ] M9 未实现 purpose 禁用；紧急吊销仍 NOT RUN。
- [ ] M10 旧 UI E2E 通过；双写稳定 ≥1 发布周期；无未桥接行。
- [ ] M11 Human 书面批准 + 备份 + 无应用引用证据。

---

## 7. 风险与回滚

| 风险 | 缓解 | 回滚 |
|---|---|---|
| 大小写混写 | M3 与 API 同批；单测断言写大写 | `status_raw` 恢复 |
| 桥接漏行/重复 | 脚本幂等 + 唯一映射 + 对账 SQL | 删除 `apr.legacy.%` 回填行 |
| 旧 UI 断链 | M10 保持响应形状；legacyId 解析 | 重开旧写 flag |
| 双写不一致 | 同事务；对账任务 | 停双写，以 `approvals` 为准修数 |
| 迁移抢跑 | C-07 串行 + Manager 锁 | 回退该迁移，保留数据 |
| 直接 DROP 丢历史 | 首个版本只 `RENAME`；DROP 需 Human | 备份恢复 |

---

## 8. NOT RUN / 未执行

- 未编写/执行 Migration M0–M11；未改 `v1.ts`/`approvals.ts`/`web-legacy`；未创建表/列/索引。
- 未回填任何历史数据；未跑对账/验证 SQL；未做 E1/E2/E3。
- 未 commit / push；未伪造 Human 确认；`approval` 退役仍需 Human 批准。

---

## 勘误注：一期偏离 M1 建表（TC-P1-IMPL-ARC-02，2026-11-14 追加；评审 Q-03）

- 来源：TC-P1-IMPL-ARC-02（Manager 2026-11-14 10:26 下发）；架构评审依据 `/workspace/impl-sec01/arc-review-sec01.md`（box，sha256 `73e72f786d232bb2047d227519748964d1bc6a58b44d1d2b36b5bab09c5811d8`）。
- 本节为追加勘误注，不改原行；原行保留作历史，阅读与实施以本节为准。不构成 ACCEPTED/FROZEN，也不代替任何 li 勾选。
- 决定来源：**Manager 裁定（2026-11-14 10:26，TC-P1-IMPL-ARC-02 转述）**，同意架构评审的三个条件。本节不是 li 决定。
- 偏离内容：
  - M1（本文件 :48-55，动作在 :52）要求建 `sec_action_registry` 与 `sec_approval_kind`；
  - `approvals-schema-migration.md:202`、:348 要求两表「必须先于创建 API」。
  - 一期**不建这两张表**，改用代码静态注册表（`as const`，实际文件 `governance/src/sec-approval-kinds.ts`，见 `sec-approval-api-contract.md` 末尾勘误注 E-8），DB 侧用 CHECK 兜底。
  - `sec-approval-api-contract.md:258` 允许「注册表等价表」；`approvals-schema-migration.md:215` 把代码枚举定为唯一权威。
- 条件 1：保留 M1 门禁语义。`market-grant-bulk-revoke` 为 `PROPOSED_NOT_REGISTERED`（:54），由变异用例守住，不能在运行时改为 `REGISTERED`。M1 回滚开关 `sec.actionRegistry.enforce`（:55）与 `sec.approval.allowProposed`（`sec-approval-api-contract.md:260`）一期不提供。
- 条件 2：一致性单测。
  - **不在运行时读 `.tasks`，测试里也不读**，而是在测试中写死期望枚举，并在注释中注明出处行号：
    - kind 名对照 `.tasks/review/EAAGP-003/data-contracts.schema.json:126`；
    - 状态等枚举对照 `approvals-schema-migration.md:225-230`；
    - Action 名对照 `.tasks/review/EAAGP-003/action-registry.json:96-99`、:124-136；
    - `market-install` 退役对照 `action-registry.json:202-208`。
  - 测试断言代码注册表、DB CHECK 与写死的期望值三者一致。
- 条件 3：`approval_type` CHECK 在 M0 之后确定。M0 结果：据 SEC 自报、经 Manager 核对，开发库审批三表均为 0 行；li 称目前还没有生产库（经 Manager 转达）。因此 `approval_type` CHECK 可以上，仍按「先 `NOT VALID`、后 `VALIDATE`」执行。
- 二期如果需要后台可配置，再按 M1 建表，并从代码常量种入数据。
