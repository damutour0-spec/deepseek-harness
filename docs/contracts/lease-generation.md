# Lease 代际与绑定契约（SessionLease + TaskRunLeaseBinding + leaseGeneration）

- 文档状态：`proposed`（C2 契约先行；**未授权实施**，不构成 Task Order 或代码改动）
- 日期：2026-11-23
- 任务：task-18（C2 契约先行）；权威规范：task-11（2026-11-23 13:40 修订，冲突时以 task-11 为准）
- 主责：Architect Agent；流程负责人：Manager Agent；实施 Owner：待派发（DELIV + RUN）
- 依据：`.tasks/approved/EAAGP-C2-LEASE/task-order.md`、task-11 权威规范、task-17（Lease≠授权）、[0009 会话资源交付](../adr/0009-session-resource-delivery.md)
- 代码事实基线：HEAD `a82d2d1`；`governance/db/migration-v32-deliv-session.sql` 的 `market_lease`；`governance/src/delivery/session-lease.ts`（纯函数：build/activate/renew/revoke/offline；**尚无 generation/binding**）
- 边界：只写 `docs/contracts/`；不改代码/Migration/注册表；不 commit/push（lead 统一推送）。

## 1. 范围与非目标

### 1.1 范围

本契约定义：

1. `SessionLease`（表 `market_lease`）的字段口径，含新增 `last_renewed_at`、`renewal_grace_until`、`lease_generation`；
2. `TaskRunLeaseBinding`（新表 `task_run_lease_binding`）：TaskRun 对 Lease 的占用关系；
3. `leaseGeneration` 语义：何时 +1、何时不变、何处校验、陈旧如何拒绝；
4. expand-only 迁移与向后兼容（历史 `task_run.session_id IS NULL` 只读）。

### 1.2 非目标（task-11 §C，硬约束）

- **Lease 只负责 Session 生命周期**，不替代 PDP/PEP 实时权限检查；敏感 Tool Call 仍必须经过 `permission-pep`/PDP（详见 [lease-vs-authz.md](./lease-vs-authz.md)）。
- 不新增 `EventLease`：Event TaskRun 一期**没有** Lease（沿用 N7 结论，Event 由派发门禁 + ToolGrant TTL + `revocationEpoch` 承载 fail-closed）。
- 不把 Lease 当 capability/token 使用；不在 Lease 上承载工具授权。
- 不改写历史 `task_run.session_id IS NULL` 记录的含义；不回填、不伪造绑定。

## 2. SessionLease（`market_lease`）

### 2.1 字段口径（逻辑名 ↔ 物理列）

| 逻辑名（task-11/契约） | 物理列（`market_lease`） | 类型 | 说明 |
|---|---|---|---|
| `leaseId` | `lease_id` | TEXT PK | 租约标识；续租不变，重签发换新 id |
| `tenantId` | `tenant_id` | TEXT | 权威租户；不得由客户端覆盖 |
| `sessionId` | `session_id` | TEXT FK | 所属会话；一个会话最多一个 ACTIVE |
| `sessionManifestDigest` | `session_manifest_digest` | TEXT | 绑定的 SessionManifest digest |
| `resourceId` | `resource_id` | TEXT | 绑定资源（节点身份校验用） |
| `leaseExpiresAt` | **`expires_at`**（现有，**不改名**） | TIMESTAMPTZ | 租约到期时间；task-11 的逻辑名 `lease_expires_at` 仅作文档/API 别名 |
| `lastRenewedAt` | **`last_renewed_at`（新增）** | TIMESTAMPTZ NULL | 最近一次成功续租时间；首次签发后为 NULL，续租成功写入 |
| `renewalGraceUntil` | **`renewal_grace_until`（新增）** | TIMESTAMPTZ NULL | 宽限期截止；续租失败时写入，续租成功清空 |
| `leaseGeneration` | **`lease_generation`（新增）** | INTEGER NOT NULL DEFAULT 1 | 租约代际；语义见 §4 |
| `sequence` | `sequence` | INTEGER | 租约版本序号（续租/重签均单调 +1，见 §4.3） |
| `revocationEpoch` | `revocation_epoch` | INTEGER | 撤销纪元；由 DELIV 单调递增 |
| `ttlSeconds` | `ttl_seconds` | INTEGER | 单次租约 TTL |
| `issuedAt` | `issued_at` | TIMESTAMPTZ | 首次签发时间（**不可变**；续租不覆写；重签发新 lease 才更新） |
| `renewAfter` | `renew_after` | TIMESTAMPTZ | 允许续租的起点（现有 = issued + 2/3 TTL） |
| `status` | `status` | TEXT | `ISSUED｜ACTIVE｜REVOKED｜EXPIRED｜OFFLINE_HALTED`（现有） |
| `nonce` | `nonce` | TEXT | 防重放 |
| `signingKeyId` | `signing_key_id` | TEXT | 签名 keyId |
| 签名租约原文 | `lease` | JSONB | 签名 SessionLease 实体；**新字段必须同时进入签名体**（§2.3） |
| `supersededBy` | `superseded_by` | TEXT NULL | 仅用于重签发/轮换指向新 lease_id；普通续租不使用 |

> `lease_expires_at` 是 task-11 的逻辑名；实现**不得**为改名而改列（expand-only/兼容），API 与文档统一映射到 `expires_at`。若后续要改名，需单独 ADR。

### 2.1.1 时间字段语义（N-2 修正，2026-11-23）

- `issuedAt`（`issued_at`）：**不可变**——首次签发写入；普通续租、撤销、过期清扫均**不覆写**；只有重签发（新 `lease_id`）才写新的 `issuedAt`。
- `lastRenewedAt`（`last_renewed_at`）：每次**成功续租**推进；首次签发后/首次续租前为 NULL；续租失败不推进（仅写 `renewal_grace_until`）。
- `expiresAt`/`renewAfter`/`sequence`：每次成功续租推进（`sequence+1`、`expiresAt=now+ttl`、`renewAfter=now+2/3ttl`）。
- `leaseGeneration`：普通续租**不变**（§4.2）；仅代际事件变化。
- 因此续租 API 响应的 `issuedAt` 保持**首次签发值**；`lastRenewedAt`/`expiresAt`/`renewAfter`/`sequence` 反映本次续租（示例见 [lease-renewal-api.md](./lease-renewal-api.md) §2.2）。

### 2.2 状态机

```mermaid
stateDiagram-v2
  [*] --> ISSUED: 首次签发（generation=1, sequence=1）
  ISSUED --> ACTIVE: Ready 证据校验通过
  ISSUED --> REVOKED: 撤销/会话终止（未激活）
  ACTIVE --> REVOKED: 撤销/停用/资源失效/人工终止
  ACTIVE --> EXPIRED: 到期清扫（task-16）
  ACTIVE --> OFFLINE_HALTED: 控制面不可达且超过 TTL（offline 判定）
  REVOKED --> [*]
  EXPIRED --> [*]
  OFFLINE_HALTED --> [*]
```

- 合法流转以 `market_lease.status` 现有 CHECK 为准；**不允许**从 `REVOKED/EXPIRED/OFFLINE_HALTED` 回到 ACTIVE（恢复必须重签发新 lease，generation +1）。
- 一个 `session_id` 同时最多一个 ACTIVE（现有唯一索引 `market_lease_active_uq`）。
- 只有 DELIV 会话服务写 Lease（task-11 §B；单一写入方）；RUN/FLT 只读。

### 2.3 签名体（`lease` JSONB）与列的关系

- `lease` 列保存**已签名的 SessionLease 原文**；`expires_at`/`last_renewed_at`/`renewal_grace_until`/`lease_generation` 等列是该原文的**可查询投影**。
- 写入顺序：构建签名体（含新字段）→ 验签/规范化 → 同一事务更新列 + `lease`。**禁止**只改列不改签名体（会导致验签与列不一致）。
- 兼容：历史 Lease（v1 签名体不含新字段）按缺省解释：`leaseGeneration=1`、`lastRenewedAt=null`、`renewalGraceUntil=null`；不得因缺字段拒绝历史合法 Lease。
- Schema 版本：保持 `eaagp.session-lease/v1` + **可选新增字段**（向后兼容）；若未来要求强制字段，升级 schemaVersion 并保留旧版读取窗口。

### 2.4 迁移（expand-only，示意；本次不执行）

```sql
ALTER TABLE market_lease ADD COLUMN IF NOT EXISTS last_renewed_at TIMESTAMPTZ;
ALTER TABLE market_lease ADD COLUMN IF NOT EXISTS renewal_grace_until TIMESTAMPTZ;
ALTER TABLE market_lease ADD COLUMN IF NOT EXISTS lease_generation INTEGER NOT NULL DEFAULT 1;

-- 幂等加约束（PG 不支持 ADD CONSTRAINT IF NOT EXISTS）
DO $$
BEGIN
  ALTER TABLE market_lease
    ADD CONSTRAINT market_lease_generation_chk CHECK (lease_generation >= 1);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_market_lease_generation
  ON market_lease (session_id, lease_generation);
CREATE INDEX IF NOT EXISTS idx_market_lease_renewal
  ON market_lease (status, expires_at, renewal_grace_until);
```

- 只加列/索引，不改现有列、不重命名 `expires_at`；历史行 `lease_generation=1`、`last_renewed_at=NULL`、`renewal_grace_until=NULL`（**不回填**）。
- 迁移与代码分开提交；迁移先行，读路径先兼容 NULL（旧行），再启用写入。

## 3. TaskRunLeaseBinding（`task_run_lease_binding`）

### 3.1 实体字段

```json
{
  "bindingId": "trlb.<ulid>",
  "taskRunId": "run-01",
  "leaseId": "lease.1795407766290.a3bd22c9",
  "tenantId": "tenant-a",
  "sessionId": "ses.001",
  "leaseGeneration": 3,
  "boundAt": "2026-11-23T08:00:00Z",
  "releasedAt": null,
  "releaseReason": null,
  "status": "ACTIVE"
}
```

| 字段 | 类型 | 规则 |
|---|---|---|
| `binding_id` | TEXT PK | `trlb.<ulid>` |
| `task_run_id` | TEXT NOT NULL | FK → `task_run(id)`；**同一 task_run 同时最多一条 ACTIVE** |
| `lease_id` | TEXT NOT NULL | FK → `market_lease(lease_id)` |
| `tenant_id` | TEXT NOT NULL | 与 task_run/lease 一致（应用层强校验） |
| `session_id` | TEXT NOT NULL | 与 lease.session_id 一致 |
| `lease_generation` | INTEGER NOT NULL | **绑定时快照**；不回填、不随续租变化 |
| `bound_at` | TIMESTAMPTZ NOT NULL | 建立占用时间 |
| `released_at` | TIMESTAMPTZ NULL | NULL = 仍占用；释放后写时间（**不删行**） |
| `release_reason` | TEXT NULL | `TASK_COMPLETED｜TASK_FAILED｜TASK_CANCELLED｜TASK_ARCHIVED｜LEASE_REVOKED｜LEASE_EXPIRED｜SWEEP_RECOVERY`（建议枚举，最终以 task-15 定稿） |
| `status` | TEXT NOT NULL | `ACTIVE｜RELEASED｜REVOKED`；`released_at IS NULL` ⇔ `status='ACTIVE'` |

### 3.2 唯一约束与索引（必须）

```sql
CREATE TABLE IF NOT EXISTS task_run_lease_binding (
  binding_id        TEXT PRIMARY KEY,
  task_run_id       TEXT NOT NULL REFERENCES task_run(id),
  lease_id          TEXT NOT NULL REFERENCES market_lease(lease_id),
  tenant_id         TEXT NOT NULL,
  session_id        TEXT NOT NULL,
  lease_generation  INTEGER NOT NULL CHECK (lease_generation >= 1),
  bound_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at       TIMESTAMPTZ,
  release_reason    TEXT,
  status            TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE','RELEASED','REVOKED')),
  CHECK ((status = 'ACTIVE') = (released_at IS NULL))
);

-- 同一 task_run 仅一条 ACTIVE（task-11 A.2 硬约束）
CREATE UNIQUE INDEX IF NOT EXISTS task_run_lease_binding_one_active
  ON task_run_lease_binding (task_run_id) WHERE status = 'ACTIVE';

-- 占用计数：同一 lease 的 ACTIVE 绑定数
CREATE INDEX IF NOT EXISTS idx_task_run_lease_binding_lease_active
  ON task_run_lease_binding (lease_id, status);
CREATE INDEX IF NOT EXISTS idx_task_run_lease_binding_session
  ON task_run_lease_binding (session_id, status);
CREATE INDEX IF NOT EXISTS idx_task_run_lease_binding_tenant
  ON task_run_lease_binding (tenant_id, status);
```

- **权威**：`task_run_lease_binding` 是占用关系权威。`task_run.lease_id`（task-12 若要加）只能是**非权威投影**，必须与 binding 同事务写入；读取/判定以 binding 为准，冲突时以 binding 为准并告警。
- 不允许删除行；释放 = 置 `released_at/status/release_reason`（审计可追溯）。
- 释放必须幂等：重复释放不改变首次 `released_at/release_reason`，返回首次结果。

### 3.3 占用/释放规则

| 事件 | 动作 | 条件/证据 |
|---|---|---|
| 创建 TaskRun | INSERT binding(ACTIVE, generation=当前 lease 快照) | 必须带 `marketSessionId + leaseId`；见 [lease-renewal-api.md](./lease-renewal-api.md) 的创建前置（task-12 实现） |
| 进入 RUNNING | 复核 binding.generation == lease.generation 且 lease 有效 | 与状态迁移同事务（task-13） |
| 任务终态（COMPLETED/FAILED/CANCELLED/ARCHIVED） | UPDATE binding → RELEASED + `released_at/release_reason` | 幂等；异常路径由清扫兜底 |
| Lease 撤销/过期 | binding → REVOKED（`release_reason=LEASE_REVOKED/EXPIRED`） | 不得静默保持 ACTIVE |
| Session 释放判定 | 仅当该 lease 的 ACTIVE 绑定数为 0 且无其他 lease 依赖 | **仍有其他 ACTIVE 绑定 → 不得释放 Session**（task-11 B.4） |

## 4. leaseGeneration 语义（本契约核心）

### 4.1 定义

`lease_generation` 是**租约代际**：标识"这一份会话租约身份"的代际。执行者（node-agent/TaskRun）在建立占用与回传结果时携带它；服务端用它拒绝**陈旧执行者**，防止过期/撤销/轮换后的旧执行者继续提交成功或宣称结果有效。

- 类型：整数，**≥1**；首次签发 = 1。
- 权威写入方：DELIV 会话服务；RUN/FLT/节点只读/只携带。
- 与 `sequence`、`revocation_epoch` 严格区分（见 §4.3）。

### 4.2 何时 +1 / 何时不变（硬规则）

| 事件 | `lease_generation` | 说明 |
|---|---|---|
| 首次签发 | **= 1** | 新会话首份租约 |
| **普通续租**（未过期、ACTIVE、成功） | **不变** | task-11 明确禁止续租递增；`sequence` +1 |
| 续租失败进入宽限 | **不变** | 只写 `renewal_grace_until`；不复制/不重生 |
| 宽限内恢复续租成功 | **不变** | 清空 grace、`last_renewed_at` 更新 |
| 到期清扫（ACTIVE→EXPIRED） | **+1**（同一行） | task-11 D/task-16：清扫即代际变化，旧 generation 的完成上报必须被拒 |
| 撤销（ACTIVE/ISSUED→REVOKED） | **+1**（同一行，首次撤销） | 重复撤销幂等，不再 +1 |
| 撤销后重发 / 过期后重建 / 显式轮换 | **新 Lease generation = 前代 generation + 1**（新 `lease_id`） | task-11 A.3：重新签发即代际变化 |
| 读取/心跳/查询 | **不变** | 任何只读路径不得写 generation |

> 允许同一会话跨多次代际事件 generation 连续递增（如过期 +1，随后重发再 +1）；要求**严格单调**与**事件幂等**，不要求每次只增 1。严禁"每次续租 +1"（会误杀在跑任务，task-order §7 风险 3）。

### 4.3 `lease_generation` / `sequence` / `revocation_epoch` 区别（防混用）

| 字段 | 回答的问题 | 递增时机 | 消费者 |
|---|---|---|---|
| `lease_generation` | "这是同一会话租约的第几代身份？" | 重签发/撤销/过期清扫/显式轮换 | 执行者回传、RUNNING 门禁、结果校验 |
| `sequence` | "这是同一租约的第几次续租版本？" | **每次续租与每次重签**（session 内唯一） | 续租幂等/防重放（现有 `LEASE_STALE_SEQUENCE`） |
| `revocation_epoch` | "撤销纪元是否推进？" | 撤销/资源失效等安全事件（DELIV 单调） | PEP/终止链/DSH 缓存失效 |

- 现有 `renewSessionLease`（`session-lease.ts`）返回的新 Lease 会 `sequence+1`；契约要求**同一 `lease_id` 行内更新**（task-11 B.3：更新 `last_renewed_at`、延长 `expires_at`），不要为普通续租插入新行；`sequence` 仍在同一行 +1 以满足现有唯一索引/防重放。
- 重签发（新 `lease_id`）时 `sequence` 取该 session 当前最大值 +1（满足现有 `market_lease (session_id, sequence)` 唯一索引），`lease_generation = 前代 + 1`。

### 4.4 校验点与陈旧拒绝

执行者携带 `leaseGeneration` 的位置（至少）：

1. 创建 TaskRun 绑定（写入 binding 的 `lease_generation` 快照）；
2. `DISPATCHING → RUNNING` 门禁（事务内比较 binding.generation == lease.generation）；
3. TaskRun 结果/证据回传（complete/fail/late-report/termination evidence）；
4. 续租请求（携带当前 generation，服务端校验）。

服务端规则：

```text
if presentedGeneration != currentLease.lease_generation:
    reject with 409 LEASE_GENERATION_STALE
    (不得置 COMPLETED/成功；记录证据与审计；旧 generation 不因 Tool 授权通过而放行)
```

- **过期期间完成的任务不得被判成功**：清扫器把 generation +1 后，旧执行者携带旧 generation 的 complete → `LEASE_GENERATION_STALE`，任务不得 COMPLETED（task-11 B.5 / task-16）。
- 若 lease 已 REVOKED/EXPIRED 且 generation 已推进，先按 §5 错误码顺序判 `LEASE_NOT_ACTIVE`/`LEASE_EXPIRED`，generation 校验仍必须执行（不得因状态失败而跳过陈旧判定；错误码可优先状态，但不得接受结果）。
- 生成/校验必须原子：RUNNING 门禁与状态迁移同一事务；结果回传用条件更新（`WHERE status='RUNNING' AND lease_generation=...` 或事务内复核）。

### 4.5 代际事件与运行中任务

- **普通续租**不影响在跑任务（generation 不变）。
- **显式轮换/撤销重发/过期清扫**会使旧 generation 陈旧：
  - 已绑定且未终态的任务：按终止链处理（`LEASE_REVOKED`/`LEASE_EXPIRED`），不得继续执行成功；
  - 建议：显式轮换在存在 ACTIVE 绑定时**拒绝**（需先终止/释放），错误码建议 `LEASE_IN_USE`（本批不新增目标码，见 §6）；若允许强制轮换，必须先撤销旧 lease 并走终止链。
- 多任务共享同一 lease：同一 generation 对多任务有效；任务结束释放 binding，不影响其他任务；generation 只在代际事件变化。

## 5. 错误码（租约域）与 §6.2 关系

### 5.1 本契约要求的可区分错误码

| 代码 | 含义 | 建议 HTTP（legacy 模式） |
|---|---|---|
| `LEASE_NOT_FOUND` | leaseId/session 不存在（或不可见） | 404 |
| `LEASE_NOT_ACTIVE` | 存在但状态非 ACTIVE（ISSUED/REVOKED/OFFLINE_HALTED） | 409 |
| `LEASE_EXPIRED` | 已过期（含清扫后） | 409 |
| `LEASE_SESSION_MISMATCH` | lease 不属于该 session/task 绑定 | 409 |
| `LEASE_TENANT_MISMATCH` | lease 与 task/节点租户不一致 | 403 |
| `LEASE_GENERATION_STALE` | 携带的 generation ≠ 当前 lease generation | 409 |

补充（现有/建议保留）：`LEASE_STALE_SEQUENCE`（409，续租旧 sequence）、`LEASE_RENEW_TOO_EARLY`（409，早于 `renew_after`）、`LEASE_REVOKED`（409，epoch 推进）、`LEASE_NOT_ACTIVATABLE`/`LEASE_ACTIVATION_WITHOUT_READY`（409，激活侧）、`LEASE_TTL_INVALID`/`LEASE_SEQUENCE_INVALID`（400，参数）。

### 5.2 与 §6.2 的 17 个目标错误码（不得放宽）

- `governance/src/error-codes.ts` 的 `TARGET_ERROR_CODES`（§6.2 的 17 个具名码）**本契约不新增、不替换、不放宽**；`LEASE_INVALID`/`LEASE_QUOTA_EXCEEDED`/`LEASE_RECONCILIATION_REQUIRED` 语义保持不变。
- 上述 `LEASE_*` 细码是**租约域码**（DELIV 内部/legacy 对外）。若未来启用 `SEC_ERROR_CODE_CONTRACT=target`，建议在 D-04 批次增加**边界映射**（不是新增目标码）：
  - `LEASE_NOT_FOUND → RESOURCE_NOT_FOUND`
  - `LEASE_NOT_ACTIVE`/`LEASE_EXPIRED`/`LEASE_SESSION_MISMATCH`/`LEASE_TENANT_MISMATCH`/`LEASE_GENERATION_STALE`/`LEASE_STALE_SEQUENCE`/`LEASE_RENEW_TOO_EARLY`/`LEASE_REVOKED → LEASE_INVALID`
  - 具体码保留在 `legacyCode` 字段（`boundaryErrorCode` 现有机制），审计仍写内部真实码。
- **本批不修改 `error-codes.ts`、不切换默认 `legacy` 模式**；映射仅作为提案，需 Manager/li 的 D-04 批次另行批准。

## 6. 迁移与向后兼容

1. **expand-only**：先加列/建表/索引，不做数据回填、不改历史行语义；`lease_generation DEFAULT 1` 让历史 Lease 可读。
2. **读兼容**：历史 Lease 缺新字段 → `generation=1`、`lastRenewedAt=null`、`graceUntil=null`；读路径不得因 NULL 崩溃；不得据此伪造续租/代际事件。
3. **历史 `task_run.session_id IS NULL`**：只读可查；无 binding；**不得再次 dispatch**（返回 `TASK_LEASE_BINDING_REQUIRED`，task-12）；不参与 generation 校验（其终态为历史事实，不改写）。
4. **新任务**：创建必须带 `marketSessionId + leaseId`，写 binding；缺失拒绝。

### 6.5 灰度与默认值（C2 Task Order §9.1 裁定）

- **默认 enforce（fail-closed）**：`LEASE_ENFORCEMENT` 未设置、为空或未知值一律按 `enforce` 处理；默认模式下创建无绑定任务 → **400 `TASK_LEASE_BINDING_REQUIRED`**。
- `shadow` **不是默认值**，仅作为**显式兼容分支**用于既有路径/兼容验证；且 **task-19（C2-1b，commit `9878c0a`）已消除 legacy 测试对该分支的依赖**（`fleet-v1.ts` 默认值 = `'shadow' ? 'shadow' : 'enforce'`）。
- 「显式 shadow 降级」测试可保留，但属**兼容分支行为覆盖**，不是弱化验收；测试名称/注释须标明「仅为兼容分支验证，不是默认行为」（task-19 裁定）。
- 不得把 shadow 默认当作已通过；若新代码需要 shadow 观察，必须显式设置并单独评审，且不得作为 C2 关闭依据。

### 6.6 回滚

- 代码回滚即可；新列/新表保留（不 DROP 数据）；清扫器注册可关闭；历史任务不受影响。

## 7. 验收映射（与 Task Order AC）

| AC | 契约落点 | 证据 |
|---|---|---|
| AC-1 无 leaseId 创建拒绝 | §3.3/§5（`TASK_LEASE_BINDING_REQUIRED` 由 task-12 实现） | 测试输出 |
| AC-2 跨租户/跨 session lease | §5 `LEASE_TENANT_MISMATCH`/`LEASE_SESSION_MISMATCH` | 测试输出 |
| AC-3 创建写 ACTIVE binding + generation 快照 | §3.1/§3.2 | SQL 行内容 |
| AC-4 过期 dispatch 拒绝 | §4.4/§5 `LEASE_EXPIRED` | 状态+错误码 |
| AC-6 续租：`last_renewed_at` 推进、`expires_at` 延长、generation 不变 | §4.2/§4.3 | 前后对比 |
| AC-7 续租失败宽限 → 非 RUNNING | §4.2（grace）、[lease-renewal-api.md](./lease-renewal-api.md) | 故障注入输出 |
| AC-8 两任务共用 lease，结束其一 Session 不终止 | §3.3 占用计数 | 测试输出 |
| AC-9 过期期间完成不得 COMPLETED | §4.4 `LEASE_GENERATION_STALE`/`LEASE_EXPIRED` | 状态+错误码 |
| AC-10 清扫 generation+1 | §4.2 | SQL |
| AC-11 旧 generation 回传拒绝 | §4.4 | 测试输出 |
| AC-12 Lease 有效但工具未授权仍拒绝 | [lease-vs-authz.md](./lease-vs-authz.md) | 反例测试 |

## 8. 待决策/待定（不阻塞契约，但需 Manager 在派发代码卡时固化）

| # | 事项 | 建议 | 决策人 |
|---|---|---|---|
| D-1 | 重签发时 `sequence` 是否沿用 session 全局单调（当前唯一索引要求） | 是：新 lease `sequence = session max + 1`；普通续租同行走 +1 | Architect/DELIV |
| D-2 | 显式轮换在存在 ACTIVE 绑定时是否允许 | 建议拒绝（先终止/释放）；如需强制，必须先撤销并走终止链 | Manager/DELIV |
| D-3 | 宽限期语义（是否允许在 grace 内启动新 TaskRun） | 建议：grace 只允许**已在跑**任务继续并降级标注；新 TaskRun 严格 `now < expires_at` 且 ACTIVE | Architect |
| D-4 | `renewal_grace_until` 的控制面不可达场景 | 失败关闭：节点本地不以"宽限"为由延长超出 TTL；服务端恢复后续租才能清 grace | Architect/DELIV |
| D-5 | `task_run.lease_id` 冗余列是否保留 | 允许但非权威；binding 为准；同事务写 | Manager/RUN/DELIV |

## 9. 与 task-11 / task-17 的一致性自查

| 检查项 | task-11/task-17 要求 | 本契约 | 结论 |
|---|---|---|---|
| SessionLease 字段 | `lease_expires_at`/`last_renewed_at`/`renewal_grace_until`/`lease_generation` + 现有字段 | §2.1 全列映射；`expires_at` 不改名 | 一致 |
| TaskRunLeaseBinding | 表 `task_run_lease_binding`，同一 task_run 仅一条 ACTIVE | §3.1/§3.2 字段 + 部分唯一索引 | 一致 |
| generation 递增 | 重签发/撤销重发/显式轮换 +1；普通续租不递增；过期清扫 +1 | §4.2 表；明确续租不变 | 一致 |
| 执行者携带 generation | 占用/回传结果携带；不等 → `LEASE_GENERATION_STALE` | §4.4 校验点与拒绝规则 | 一致 |
| 创建即绑定 | 必须绑定 sessionId+leaseId，写 binding 快照 | §3.3；创建前置由 lease-renewal-api/任务卡实现 | 一致 |
| RUNNING 前校验 | 同租户/同 Session/有效/未过期/generation 相等 | §4.4 + [lease-renewal-api.md](./lease-renewal-api.md) §4 | 一致 |
| 续租/宽限 | 更新 last_renewed_at、延长 expires_at；失败进 grace；结束暂停/终止 | §4.2 + [lease-renewal-api.md](./lease-renewal-api.md) §5/§6 | 一致 |
| 结束释放 | released_at 不删行；仍有 ACTIVE 不得释放 Session | §3.3 | 一致 |
| 过期清扫 | generation+1；旧 generation 完成必须拒绝 | §4.2/§4.4 | 一致 |
| 历史兼容 | expand-only；`session_id IS NULL` 只读 | §6 | 一致 |
| 默认 enforce / shadow 仅显式兼容 | C2 Task Order §9.1；task-19（C2-1b，`9878c0a`）已消除 legacy 测试依赖 shadow | §6.5：未设置/空/未知均 enforce；shadow 仅显式兼容分支 | 一致 |
| Lease≠授权 | Lease 不替代 PDP/PEP；敏感工具仍走 PEP | §1.2 + [lease-vs-authz.md](./lease-vs-authz.md) | 一致 |
| Event 无 Lease | 一期不引入 EventLease | §1.2 | 一致 |
| §6.2 17 目标码 | 不得放宽范围 | §5.2 不新增/不替换；仅提案映射 | 一致 |

## 10. NOT RUN

- 未改代码/Migration/注册表；未建表、未加列、未实现 binding/续租/清扫；未跑测试/DB/真机。
- 本契约为 `proposed`，待评审；Task Order 的代码卡在契约落地前**不得动代码**。

## 变更记录

| 日期 | 原因 | 变更 | 影响面 |
|---|---|---|---|
| 2026-11-23 | QA 独立复核 **N-2**（`issuedAt` 不可变语义未写明）；C2-12 | §2.1 `issuedAt` 标注不可变；新增 §2.1.1 时间字段语义（`issuedAt` 不覆写、`lastRenewedAt` 推进、`expiresAt`/`renewAfter`/`sequence` 推进、generation 普通续租不变） | **无代码变更**；仅契约措辞 |
| 2026-11-23 | QA 独立复核 **N-3**（创建阶段校验范围）；C2-12 同批 | 交叉引用 [lease-vs-authz.md](./lease-vs-authz.md) §3.1：创建仅绑定校验，`ACTIVE`/未过期在 RUNNING 前校验；本文件 §3.3 的“创建前置”以该口径为准 | **无代码变更**；仅契约措辞 |
