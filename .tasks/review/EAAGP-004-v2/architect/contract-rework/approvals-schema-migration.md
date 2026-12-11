# `approvals` 字段扩展与统一枚举（Schema 契约 + `approval` 退役桥接表）

- 文档状态：`proposed`（EAAGP-004-v2 P0 契约返工；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12（契约返工轮）
- 主责：SEC（Schema/Owner）+ Architect（契约一致性）；流程负责人：Manager Agent
- 返工来源：`joint-check-rework-task.md` P0-3；`joint-check-sec-flt.md` §3、§3.2、§3.3、§3.4、MIG-JC-01/03、§9.2 FIX-11、§11.2 第 4 条
- 上游（已核实）：`governance/db/migration-v31-detailed.sql` L132–153（`approvals`/`approval_decisions`）、`governance/db/migration-p2.sql` L38（`approval`）、`governance/db/schema.sql` L224（`approval`）、`governance/src/v1.ts` L357–369、`governance/src/approvals.ts` L6–47
- 配套：`approval-migration-order.md`（M0–M11 执行顺序）、`sec-approval-api-contract.md`（API 语义）、`adr-bulk-revoke-draft.md`（第 4 类 kind）
- 效力：**只给 Schema/枚举契约与 DDL 草案**；本轮不写 Migration、不改生产代码、不改 SEC 注册表、不改 PD 文件。执行顺序与回滚见 `approval-migration-order.md`。

---

## 0. 结论摘要

| 项 | 决策 |
|---|---|
| 主表 | **扩展 `approvals`**，不新建第二套审批表（Human OQ-SEC-03 已定：`approval` 退役/合并） |
| 物理 kind | 保留 `approvals.approval_type` 作为物理列；**API 暴露 `kind` 别名**；不新增 `kind` 列（避免双权威） |
| 状态枚举 | `PENDING / APPROVED / REJECTED / EXPIRED / INVALIDATED / WITHDRAWN`（大写，DB CHECK） |
| 决策枚举 | `APPROVE / REJECT`（大写，DB CHECK）；输入层兼容旧值 |
| `activationState` | `N/A / ACTIVATION_PENDING / ACTIVE / ACTIVATION_FAILED / RECEIPT_LOST / PARAM_CHANGED` |
| nonce | 独立表 `approval_nonce`（支持多审批人/重发）；`approvals` 不存明文 |
| 退役桥接 | `legacy_approval_map(legacy_id, approval_id)`；**禁止直接 DROP `approval`** |
| 枚举单一权威 | `governance/src/sec/enums.ts`（代码权威）+ DB CHECK 同值 + 单测校验二者一致；PD/API 引用同一列表 |
| 迁移顺序 | 见 `approval-migration-order.md`：expand → backfill → dual-write → freeze → retire；首个版本不 DROP |

---

## 1. 原则

1. **先加后改**：所有新列 nullable 或带默认值；不重命名既有列；不删除既有列。
2. **双读双写**：迁移期新旧 API 都能读；写统一大写；旧小写数据保留 `status_raw` 快照。
3. **单一权威**：`approval_type` 是物理 kind；`status/decision/activation_state` 是受控枚举；不在代码里散落字符串。
4. **可回滚**：任何一步关闭 feature flag 即可回退；数据不删；`approval` 只在 Human 批准 + 备份后 `RENAME`/`DROP`。
5. **租户隔离**：所有新表/索引带 `tenant_id`；`approval_decisions` 补 `tenant_id`（便于批量审计，不依赖 join）。

---

## 2. 现状（已核实，作为基线）

```text
approvals（migration-v31-detailed.sql L132–143）
  id TEXT PK
  tenant_id TEXT NOT NULL DEFAULT 'default'
  approval_type TEXT NOT NULL
  subject_ref TEXT
  payload_hash TEXT
  policy_version TEXT
  status TEXT NOT NULL DEFAULT 'pending'
  expires_at TIMESTAMPTZ
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  -- 缺：payload/requester/decided_at/kind 语义/nonce/activation_state/idempotency/required_approvers

approval_decisions（同文件 L145–153）
  id TEXT PK
  approval_id TEXT NOT NULL REFERENCES approvals(id)
  approver_id TEXT
  decision TEXT NOT NULL           -- 无 CHECK；现有代码写 approve/reject 或 approved/rejected
  reason TEXT
  decided_at TIMESTAMPTZ NOT NULL DEFAULT now()
  decision_signature TEXT
  -- 缺：tenant_id/nonce_hash/decision_round/signed_at

approval（migration-p2.sql L38；schema.sql L224）
  id BIGSERIAL PK
  requester TEXT NOT NULL
  tool TEXT NOT NULL
  reason TEXT
  status TEXT NOT NULL DEFAULT 'pending'
  decided_by TEXT
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  decided_at TIMESTAMPTZ
```

消费者：

| 调用方 | 表/端点 | 现状 |
|---|---|---|
| `governance/src/v1.ts` L357–369 | `approvals`、`/api/v1/approvals` | 仅 GET + decide；decision `approve/reject`；**无创建**；decision 与 status 分两条 SQL、无事务 |
| `governance/src/approvals.ts` L6–47 | `approval`、`/approvals` | 创建/列表/决策；decision `approved/rejected` |
| `web-legacy/src/pages/Approvals.tsx` | `/approvals` | 旧移动审批 UI；轮询 5s；decision `approved/rejected` |
| Console `GovernanceChainPages.tsx` | `/api/v1/package-releases` | 发布审批**不走**这两张表 |

**判定**：`approval` 仍在用，不能直接 DROP；`approvals` 字段不足以支撑四类 kind。

---

## 3. 目标 Schema（DDL 草案，未执行）

### 3.1 `approvals` 加列

| 列 | 类型 | 空/默认 | 约束 | 用途 | 阶段 |
|---|---|---|---|---|---|
| `subject_type` | TEXT | NULL → 回填后 `NOT NULL` | CHECK ∈ §4.2 | `USAGE_GRANT`/`AUTOMATION_SUBSCRIPTION`/`LISTING`/`BULK_REVOCATION`/`TOOL_ACTION`(legacy) | M2/M3 |
| `payload` | JSONB | NULL | `jsonb_typeof(payload)='object'` | canonical proposal 原文 | M2 |
| `payload_hash` | TEXT | 保留，NULL 允许 | — | expected hash（领域服务提交） | 已有 |
| `payload_hash_current` | TEXT | NULL | — | 决策时复算 | M2 |
| `payload_hash_result` | TEXT | NULL | CHECK ∈ `MATCH/MISMATCH/UNKNOWN` | 复核结论 | M2 |
| `requester_principal_id` | TEXT | NULL | — | 申请人主体 ID（服务端生成） | M2 |
| `requester_json` | JSONB | NULL | — | 申请人身份快照（displayName/orgPositionIds） | M2 |
| `status_raw` | TEXT | NULL | — | 迁移前原值快照，回滚/审计 | M3 |
| `invalid_reason` | TEXT | NULL | — | 参数变化/冲突/撤销优先 | M2 |
| `activation_state` | TEXT | `'N/A'` | CHECK ∈ §4.3 | 跨模块生效状态 | M2 |
| `required_approver_count` | INT | `1` | `>=1 AND <=5` | 批量租户级=2 | M2 |
| `approvals_received` | INT | `0` | `>=0` | 已批准人数（distinct） | M2 |
| `decided_at` | TIMESTAMPTZ | NULL | — | 决策完成时间 | M2 |
| `idempotency_key` | TEXT | NULL | — | 创建幂等 | M2 |
| `risk_level` | TEXT | NULL | CHECK ∈ `LOW/MEDIUM/HIGH` | P3 风险展示 | M2（可选） |
| `risk_summary` | JSONB | NULL | — | 风险摘要 | M2（可选） |
| `updated_at` | TIMESTAMPTZ | `now()` | — | 列表排序/审计 | M2 |

保留不动：`id`（TEXT PK）、`tenant_id`、`approval_type`（物理 kind）、`subject_ref`、`policy_version`、`expires_at`、`created_at`。

**不新增**：`kind` 列（`approval_type` 即 kind）；`nonce` 明文列；`activation_receipt_id`（通过 `sec_activation_receipt` 查）。

### 3.2 `approvals` 约束与索引

```sql
-- 状态/决策枚举
ALTER TABLE approvals ADD CONSTRAINT approvals_status_chk
  CHECK (status IN ('PENDING','APPROVED','REJECTED','EXPIRED','INVALIDATED','WITHDRAWN','UNKNOWN'));
ALTER TABLE approvals ADD CONSTRAINT approvals_activation_state_chk
  CHECK (activation_state IN ('N/A','ACTIVATION_PENDING','ACTIVE','ACTIVATION_FAILED','RECEIPT_LOST','PARAM_CHANGED'));
ALTER TABLE approvals ADD CONSTRAINT approvals_payload_hash_result_chk
  CHECK (payload_hash_result IS NULL OR payload_hash_result IN ('MATCH','MISMATCH','UNKNOWN'));
ALTER TABLE approvals ADD CONSTRAINT approvals_subject_type_chk
  CHECK (subject_type IS NULL OR subject_type IN ('USAGE_GRANT','AUTOMATION_SUBSCRIPTION','LISTING','BULK_REVOCATION','TOOL_ACTION'));

-- 创建幂等：同一未决/已通过审批同键同载荷只允许一条
CREATE UNIQUE INDEX approvals_active_idem_uq
  ON approvals (tenant_id, approval_type, subject_ref, payload_hash)
  WHERE status IN ('PENDING','APPROVED') AND payload_hash IS NOT NULL;

CREATE UNIQUE INDEX approvals_idem_key_uq
  ON approvals (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- 列表/扫描
CREATE INDEX approvals_tenant_kind_status_created_idx
  ON approvals (tenant_id, approval_type, status, created_at DESC);
CREATE INDEX approvals_tenant_subject_idx ON approvals (tenant_id, subject_ref);
CREATE INDEX approvals_pending_expiry_idx ON approvals (status, expires_at) WHERE status='PENDING';
```

> **关键语义**：幂等唯一索引是**部分索引**，只覆盖 `PENDING/APPROVED`。审批被 `INVALIDATED/REJECTED/EXPIRED/WITHDRAWN` 后，同 payload 可再次提交并生成新审批；这符合“参数变化/重新提交”的产品语义。

### 3.3 `approval_decisions` 扩展

| 列 | 类型 | 空/默认 | 约束 | 用途 |
|---|---|---|---|---|
| `tenant_id` | TEXT | 回填后 NOT NULL | — | 租户审计 |
| `decision_round` | INT | `1` | `>=1` | 多人审批轮次 |
| `nonce_hash` | TEXT | NULL | — | 一次性 nonce 的 hash |
| `signed_at` | TIMESTAMPTZ | NULL | — | 未来签名决策 |
| `decision_source` | TEXT | `'API'` | CHECK ∈ `API/LEGACY_ADAPTER/MIGRATION` | 兼容来源标记 |

```sql
ALTER TABLE approval_decisions ADD CONSTRAINT approval_decisions_decision_chk
  CHECK (decision IN ('APPROVE','REJECT'));
CREATE UNIQUE INDEX approval_decisions_approver_uq
  ON approval_decisions (approval_id, approver_id) WHERE approver_id IS NOT NULL;
CREATE UNIQUE INDEX approval_decisions_nonce_uq
  ON approval_decisions (approval_id, nonce_hash) WHERE nonce_hash IS NOT NULL;
CREATE INDEX approval_decisions_tenant_idx ON approval_decisions (tenant_id, decided_at DESC);
```

> `(approval_id, approver_id)` 唯一：同一审批人只能决策一次（多名审批人对应多行）；`REJECT` 后审批终态，不会被后续 `APPROVE` 覆盖。

### 3.4 新表 `approval_nonce`

```sql
CREATE TABLE approval_nonce (
  nonce_hash          TEXT PRIMARY KEY,          -- sha256(nonce)，不存明文
  tenant_id           TEXT NOT NULL,
  approval_id         TEXT NOT NULL REFERENCES approvals(id),
  approver_principal_id TEXT NOT NULL,
  issued_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at          TIMESTAMPTZ NOT NULL,
  consumed_at         TIMESTAMPTZ
);
CREATE INDEX approval_nonce_approver_idx ON approval_nonce (approval_id, approver_principal_id, consumed_at);
```

### 3.5 新表 `legacy_approval_map`（退役桥接）

```sql
CREATE TABLE legacy_approval_map (
  legacy_id     BIGINT PRIMARY KEY,              -- approval.id
  approval_id   TEXT NOT NULL UNIQUE REFERENCES approvals(id),
  tenant_id     TEXT NOT NULL DEFAULT 'default',
  source_status TEXT,                            -- 迁移前 approval.status
  bridged_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

用途：① 旧 `/approvals/{legacyId}` 能解析到新审批；② 回填幂等（先查映射）；③ 退役后可追溯来源。

### 3.6 建议同批创建的依赖表（详细定义见对应契约）

| 表 | 契约 | 说明 |
|---|---|---|
| `sec_approval_kind` / `sec_action_registry` | `adr-bulk-revoke-draft.md` §4、`sec-read-models.md` §3 | 创建 API 的 kind/Action 校验前提；**必须先于创建 API** |
| `sec_activation_receipt` | `activation-receipt-contract.md` | 审批通过后的回执投影 |
| `sec_audit_event` / `sec_audit_link` | `sec-read-models.md` §4 | 审批审计 |
| `sec_bulk_revocation` / `_item` | `adr-bulk-revoke-draft.md` §5 | 第 4 类 kind |

---

## 4. 统一枚举（单一权威）

### 4.1 权威位置与校验机制

| 层 | 位置 | 角色 |
|---|---|---|
| 代码 | `governance/src/sec/enums.ts`（建议新增，`as const`） | **唯一权威**；导出类型与值数组 |
| DB | 迁移中的 `CHECK (... IN (...))` | 与代码同值；防止绕过应用写脏值 |
| API | `sec-approval-api-contract.md` | 输入/输出枚举；兼容映射在此层 |
| PD | `pd-sec/06`、`pd-sec/12` | 引用同一列表；不自行发明值 |
| 契约 | 本文件 + 各契约 | 文档层引用 |

**强制一致**：新增单测 `sec/enums.consistency.test.ts` 解析迁移文件中的 `CHECK` 值集合，断言与 `enums.ts` 完全相同；CI 失败即阻断。

```ts
// governance/src/sec/enums.ts（草案，未写入）
export const APPROVAL_STATUS = ['PENDING','APPROVED','REJECTED','EXPIRED','INVALIDATED','WITHDRAWN','UNKNOWN'] as const;
export const APPROVAL_DECISION = ['APPROVE','REJECT'] as const;
export const ACTIVATION_STATE = ['N/A','ACTIVATION_PENDING','ACTIVE','ACTIVATION_FAILED','RECEIPT_LOST','PARAM_CHANGED'] as const;
export const PAYLOAD_HASH_RESULT = ['MATCH','MISMATCH','UNKNOWN'] as const;
export const SUBJECT_TYPE = ['USAGE_GRANT','AUTOMATION_SUBSCRIPTION','LISTING','BULK_REVOCATION','TOOL_ACTION'] as const;
export const APPROVAL_KIND = ['market-listing-review','market-agent-grant','market-automation-subscribe','market-grant-bulk-revoke','market-install'] as const;
```

### 4.2 `subject_type`

| 值 | 对应 kind | 说明 |
|---|---|---|
| `USAGE_GRANT` | `market-agent-grant` | `subjectRef = agr.<ulid>` |
| `AUTOMATION_SUBSCRIPTION` | `market-automation-subscribe` | `subjectRef = sub.<ulid>` |
| `LISTING` | `market-listing-review` | `subjectRef = lst_...` |
| `BULK_REVOCATION` | `market-grant-bulk-revoke` | `subjectRef = bkr.<ulid>` |
| `TOOL_ACTION` | `market-install`（legacy） | 历史/移动审批桥接；只读 |

### 4.3 `activation_state`

见 `sec-approval-api-contract.md` §3.2；本文件只固定取值与 DB CHECK。

### 4.4 三层枚举冲突收敛（现状 → 目标）

| 来源 | 现在 | 目标 | 迁移处理 |
|---|---|---|---|
| `approvals.status`（DB） | `pending/approved/rejected` 小写 | `PENDING/APPROVED/REJECTED/EXPIRED/INVALIDATED/WITHDRAWN` | M3 `UPPER()` + 未知值 → `UNKNOWN` + 审计 |
| `approval.status`（DB，旧表） | 小写 | 桥接映射；不再新增 | M4 回填到 `approvals`；M10 停写 |
| `v1.ts` decide 输入 | `approve`/`reject` | 接受 `APPROVE/REJECT`，兼容旧值 | 适配层；1 周期后拒绝旧值 |
| `v1.ts` 写入 status | 小写 `approved/rejected` | 大写 | 与 M3 同批发布 |
| `approvals.ts` decide 输入 | `approved`/`rejected` | 接受 `APPROVE/REJECT`，兼容旧值 | 适配层 |
| `approval_decisions.decision` | 无约束、值混乱 | `APPROVE/REJECT` + CHECK | M3 归一 + M4 回填 |
| PD 文档 | `APPROVED/REJECTED`（决策输入也用大写） | 与目标一致 | PD 不改（已一致）；`decide` 传 `APPROVE/REJECT` |
| `activation_state` | 不存在 | 6 值 | M2 加列默认 `N/A` |

**归一映射函数**（适配层，草案）：

```ts
function normalizeDecision(v: string): 'APPROVE' | 'REJECT' | null {
  const s = String(v ?? '').trim().toUpperCase();
  if (s === 'APPROVE' || s === 'APPROVED') return 'APPROVE';
  if (s === 'REJECT' || s === 'REJECTED') return 'REJECT';
  return null;
}
```

---

## 5. 历史状态回填映射

| 原值（小写/其他） | 目标 | 说明 |
|---|---|---|
| `pending` / `PENDING` | `PENDING` | — |
| `approved` / `APPROVED` | `APPROVED` | — |
| `rejected` / `REJECTED` | `REJECTED` | — |
| `expired` / `EXPIRED` | `EXPIRED` | 若历史已有 |
| `invalidated` / `INVALIDATED` | `INVALIDATED` | 若历史已有 |
| `withdrawn` / `WITHDRAWN` | `WITHDRAWN` | 若历史已有 |
| 其他/NULL | `UNKNOWN` | **不猜测**；写审计 `APPROVAL_STATUS_UNKNOWN`，并在列表标黄 |

回填时同时写 `status_raw = 原值`；`updated_at = now()`；不修改 `created_at`。

---

## 6. 数据完整性规则（应用层 + DB）

| ID | 规则 |
|---|---|
| DB-01 | `status='APPROVED'` ⇒ `decided_at IS NOT NULL`（M3 后加 CHECK，历史行先回填） |
| DB-02 | `payload_hash_result='MISMATCH'` ⇒ `status='INVALIDATED'` |
| DB-03 | `activation_state IN ('ACTIVATION_PENDING','ACTIVATION_FAILED','RECEIPT_LOST')` ⇒ `status='APPROVED'` |
| DB-04 | `activation_state='PARAM_CHANGED'` ⇒ `status='INVALIDATED'` |
| DB-05 | `approvals_received <= required_approver_count` |
| DB-06 | `decided_at >= created_at`；`expires_at > created_at`（新行） |
| APP-01 | `payload` 在创建后不可变更（应用层禁止 UPDATE；审计表 append-only） |
| APP-02 | `approval_type` 与 `subject_type` 必须匹配 §4.2（应用层校验；DB 可用触发器或 CHECK 子集） |
| APP-03 | 决策通过数 = `SELECT count(DISTINCT approver_id) WHERE decision='APPROVE'`；由应用事务维护 `approvals_received` |

> DB-03/DB-04 的 CHECK 需要在 M3 回填完成后 `VALIDATE`；迁移期用 `NOT VALID` 加约束，避免旧行阻塞。

---

## 7. 验证 SQL（迁移后应通过）

```sql
-- 1) 无小写状态残留
SELECT count(*) FROM approvals WHERE status <> upper(status);            -- 期望 0
-- 2) 无未知决策值
SELECT decision, count(*) FROM approval_decisions GROUP BY decision;      -- 期望仅 APPROVE/REJECT
-- 3) 每个 APPROVED 都有 decided_at
SELECT count(*) FROM approvals WHERE status='APPROVED' AND decided_at IS NULL; -- 期望 0
-- 4) 幂等唯一索引存在
SELECT indexname FROM pg_indexes WHERE tablename='approvals';            -- 含 approvals_active_idem_uq
-- 5) 桥接完整
SELECT count(*) FROM approval a LEFT JOIN legacy_approval_map m ON m.legacy_id=a.id WHERE m.legacy_id IS NULL; -- 期望 0（M4 后）
-- 6) 枚举与代码一致（由单测执行，不在此 SQL）
```

---

## 8. 与 Migration 顺序的关系

本文件只定义**目标 Schema 与枚举**；执行顺序、feature flag、双写、冻结、退役、回滚与 `web-legacy` 兼容见 **`approval-migration-order.md`**。两文件共同满足 P0-3 与 P0-6。

**顺序速览（详见 `approval-migration-order.md` §2）**：

```text
M0 预检/备份
→ M1 Action/kind 注册（sec_action_registry / sec_approval_kind）
→ M2 approvals 加列 + approval_nonce + 索引（本文件 §3）
→ M3 历史规范化（UPPER + 未知→UNKNOWN + decision 归一）
→ M4 approval 桥接 + 双写（legacy_approval_map + Node 回填）
→ M5 审计表（sec_audit_event/link）
→ M6 ActivationReceipt
→ M7 Principal
→ M8 Bulk/Wave
→ M9 Keys
→ M10 冻结 approval（停写，切读写）
→ M11 退役（RENAME/DROP，需 Human 批准 + 备份）
```

**强依赖**：

1. `sec_action_registry` / `sec_approval_kind`（M1）必须先于本文件 §3 的创建 API 生效。
2. M2（加列）必须先于 M3（规范化）；M3 必须与 API 适配层**同批发布**，否则 `v1.ts` 会继续写小写。
3. M4（桥接）必须先于 M10（停写 `approval`）。
4. `sec_activation_receipt`（M6）必须先于任何 Grant/Subscription 激活（MKT 切片）。

---

## 9. NOT RUN / 未执行

- 未编写/执行任何 Migration；未创建表/列/索引/约束；未修改生产代码、SEC 注册表、PD 文件。
- 未跑验证 SQL；未做 E1/E2/E3；未 commit / push；未伪造 Human 确认。
- DDL 为草案，字段类型/索引名需 SEC/DB 负责人在 Task Order 中确认。

---

## 勘误注（TC-P1-IMPL-ARC-02，2026-11-14 追加；评审 Q-03、Q-02a）

- 来源：TC-P1-IMPL-ARC-02（Manager 2026-11-14 10:26 下发）；架构评审依据 `/workspace/impl-sec01/arc-review-sec01.md`（box，sha256 `73e72f786d232bb2047d227519748964d1bc6a58b44d1d2b36b5bab09c5811d8`）。
- 本节为追加勘误注，不改原行；原行保留作历史，阅读与实施以本节为准。不构成 ACCEPTED/FROZEN，也不代替任何 li 勾选。
- 决定来源：Manager 裁定（2026-11-14 10:26，TC-P1-IMPL-ARC-02 转述）。
- :202、:348「`sec_approval_kind` / `sec_action_registry` 必须先于创建 API」：一期改用代码静态注册表，不建这两张表。偏离说明、三个条件和 M0 结果见 `approval-migration-order.md` 末尾勘误注。
- :215 `governance/src/sec/enums.ts` 的实际文件为平铺的 `governance/src/sec-approval-kinds.ts`。路径映射见 `sec-approval-api-contract.md` 末尾勘误注 E-8。
- :221 的一致性单测：测试文件名以 SEC 实施交付为准。测试不读取 `.tasks`，期望枚举在测试中写死并注明出处行号（同上勘误注条件 2）。

## 勘误注（TC-P1-IMPL-ARC-05，2026-11-14 追加；ARC-04 裁定第 2、7 条）

- 决定来源：Manager 采纳（2026-11-14 11:42，TC-P1-IMPL-ARC-05，依据 ARC-04 裁定 a110d644…de04）。
- ARC-04 裁定全文：共享 box 上 `/workspace/impl-sec01/arc-04-ruling.md`（sha256 `a110d64452ec070704739a46e0ae924378886588c245ce2455f7057144a8de04`），不在仓库内。
- 本节为追加勘误注，不改原行；原行保留作历史，阅读与实施以本节为准。不构成 ACCEPTED/FROZEN，也不代替任何 li 勾选。
- §3.3 `approval_decisions` 扩展补一列：

| 列 | 类型 | 空/默认 | 约束 | 用途 |
|---|---|---|---|---|
| `requester_principal_id` | TEXT | NULL | 见下 | 申请人主体冗余（从 `approvals.requester_principal_id` 复制），供 SoD 的 DB 兜底 |

- 约束：
  - `approval_decisions_sod_chk CHECK (approver_id IS NULL OR requester_principal_id IS NULL OR lower(btrim(approver_id)) <> lower(btrim(requester_principal_id)))`；
  - `approval_decisions_requester_present_chk CHECK (decision_source <> 'API' OR requester_principal_id IS NOT NULL)`；
  - 两条都按「DROP IF EXISTS → ADD … NOT VALID → VALIDATE」写，可重跑。
- 规范化口径与应用层 `samePrincipal`（去首尾空白、小写）一致；应用层检查在前，DB 只作兜底。订阅 `owner.userId` 的 SoD 只在应用层。
- 实施见 `governance/db/migration-v32-sec-approvals.sql:62-63`、`:75-77`（SEC 工作区版本，未提交）；`requester_present_chk` 由 SEC 按 ARC-04 第 2 条追加。
- :152 `decision_round`：同一条审批上的决策轮次；参数变化一律新建审批，一期恒为 1；两名审批人的先后以 `decided_at` 区分，不递增。见 `sec-approval-api-contract.md` 末尾勘误 E-12-5。
