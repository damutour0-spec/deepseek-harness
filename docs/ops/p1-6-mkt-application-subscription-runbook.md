# P1-6 MKT Application / Subscription 运行手册

- 状态：**P1-6 实施随附 runbook**（迁移 / 开关 / 灰度 / 回滚 / 排障）
- 日期：2026-11-25
- 契约：`docs/contracts/phase2-p1-mkt-sec-run.md`；实施注记：`docs/contracts/phase2-p1-mkt-application-subscription-impl-notes.md`
- 迁移：`governance/db/migration-v61-p1-mkt-application-subscription.sql`（expand-only，已登记 `governance/db/migrations.mjs`）
- 代码：`governance/src/market/{application,application-api,subscription,subscription-api,tx}.ts`；接入点 `governance/src/index.ts`（`buildGovernanceApp` 显式注册，task-94 起不再经 Grant 链式挂载）/ `market/grant.ts` / `market/grant-api.ts` / `delivery/session-store.ts`
- 部署：**NOT RUN**（本卡只交付代码/迁移/文档，未在任何真实环境执行）

> 一句话：v61 只**加表加列**；回滚先关写开关，再删两张新表与两列反向投影。
> `market.subscription.required` 默认 `false`，开启前必须完成 P1-9 场景验收。

## 1. 迁移

### 1.1 内容（expand-only）

| 对象 | 动作 |
|---|---|
| `market_application` | 新建（状态机 7 态；创建/提交幂等唯一索引；`(tenant,grant_id)` 唯一） |
| `market_subscription` | 新建（状态机 6 态；`auto_renew=false` CHECK；`(tenant,grant_id,subject_digest)` 仅 ACTIVE 唯一） |
| `market_grant.application_id` / `.subscription_id` | 加可空列 + 部分索引（历史行 NULL，语义不变） |

不改：`approvals` / `approval_decisions` / `approval_nonce` / `policies` / `asset_permission` / `market_listing*` / `market_session*`。

### 1.2 执行

```powershell
# 在 governance/
$env:DATABASE_URL = '<生产连接串>'
node scripts/migrate-up.mjs            # 按 migrations.mjs 顺序执行；v61 在最后
```

要点：

- 迁移所有语句都 `IF NOT EXISTS` / `ADD COLUMN IF NOT EXISTS`，可**重复执行**；
- 唯一约束/索引已命名（`market_application_*_uq`、`market_subscription_*_uq`），便于单独 `DROP INDEX` 重建；
- 表级 CHECK 不可 `ADD ... IF NOT EXISTS`：回滚后重建请整表重建（见 §1.4）。

### 1.3 验证（迁移后）

```sql
-- 两表存在 + 期望列
SELECT table_name, column_name, is_nullable
  FROM information_schema.columns
 WHERE table_name IN ('market_application','market_subscription')
 ORDER BY table_name, ordinal_position;

-- 反向投影列存在
SELECT column_name FROM information_schema.columns
 WHERE table_name='market_grant' AND column_name IN ('application_id','subscription_id');

-- 状态 CHECK 存在
SELECT conname FROM pg_constraint
 WHERE conrelid IN ('market_application'::regclass,'market_subscription'::regclass)
   AND contype='c' ORDER BY conname;

-- 历史数据未被改写（应为 0）
SELECT count(*) FROM market_grant WHERE application_id IS NOT NULL OR subscription_id IS NOT NULL;
```

### 1.4 回滚

```sql
-- 1) 先关写开关（见 §2），确认无在途写入
-- 2) 反向投影列
ALTER TABLE market_grant DROP COLUMN IF EXISTS subscription_id;
ALTER TABLE market_grant DROP COLUMN IF EXISTS application_id;
-- 3) Subscription（若 E-02/观测读侧引用，先停读）
DROP TABLE IF EXISTS market_subscription;
-- 4) Application
DROP TABLE IF EXISTS market_application;
```

回滚后：Grant/会话/审批/审计保持可用（P0 语义），只是失去申请与订阅链路；历史 `market_grant` 行不回溯。

## 2. 开关

| 变量（等价键） | 默认 | 作用 |
|---|---|---|
| `MARKET_APPLICATION_ENABLED`（`market.application.enabled`） | `true` | `false` → Application **写** API 返回 `403 FEATURE_DISABLED`（读仍可用） |
| `MARKET_SUBSCRIPTION_ENABLED`（`market.subscription.enabled`） | `true` | `false` → Subscription 写 API 返回 `403 FEATURE_DISABLED`（读仍可用） |
| `MARKET_SUBSCRIPTION_REQUIRED`（`market.subscription.required`） | **`false`** | `true` → Session 创建在 Grant 之后强制 ACTIVE Subscription |
| `MARKET_SUBSCRIPTION_REQUIRED_TENANTS`（`market.subscription.required.tenants`） | 空 | 逗号分隔租户；非空时 required **只**对这些租户生效（收窄） |
| `MARKET_GRANT_ENABLED` | `true` | P0 开关；Grant 写 API |
| `MARKET_LISTING_ENABLED` | `false` | P0 开关；Listing 写 API（申请只能针对已存在的 PUBLISHED Listing） |

判定口径（`market/subscription.ts`）：

```text
required = MARKET_SUBSCRIPTION_REQUIRED ∈ {true,1,on,yes}
           AND (TENANTS 为空 OR TENANTS 包含当前租户)
```

## 3. 灰度切换 `market.subscription.required`（默认 false）

1. 确认该租户所有在用 Grant 都有 ACTIVE Subscription（否则会话创建立即 403）；
2. 先按租户收窄开启：`MARKET_SUBSCRIPTION_REQUIRED=true` + `MARKET_SUBSCRIPTION_REQUIRED_TENANTS=<tenant>`；
3. 观察 `authorization_decisions` 中 `SESSION_SUBSCRIPTION_REQUIRED / SESSION_SUBSCRIPTION_INACTIVE` 计数与 `market_session` 创建量；
4. 24h 无异常后再全局开启；
5. **不得**把开关作为长期绕过 Grant/PDP 的旁路（契约 §2.6）。

```sql
-- 3.1 有 Grant 但无 ACTIVE 订阅（开启前必须为 0，否则这些主体将无法建会话）
SELECT g.grant_id, g.tenant_id, g.status, s.subscription_id, s.status AS sub_status
  FROM market_grant g
  LEFT JOIN market_subscription s
         ON s.tenant_id=g.tenant_id AND s.grant_id=g.grant_id AND s.status='ACTIVE'
 WHERE g.status='ACTIVE' AND s.subscription_id IS NULL;

-- 3.2 开关生效后的拒绝证据
SELECT reason, count(*) FROM authorization_decisions
 WHERE action='mkt.session.create' AND decision='DENY'
   AND (reason LIKE 'SESSION_SUBSCRIPTION%')
 GROUP BY reason;
```

## 4. 常见运维动作

| 场景 | 动作 |
|---|---|
| 用户要申请能力 | `POST /api/v1/market/applications`（DRAFT）→ `POST .../submit`（同事务建 Grant + SEC 审批）→ 审批人决策 → `POST /api/v1/market/agent-grants/:id/activate` → 管理员 `POST /api/v1/market/subscriptions` |
| 申请写错了但还没提交 | `POST /api/v1/market/applications/:id/withdraw`（DRAFT 也可撤回） |
| 已提交但还没批 | 撤回：Grant 置 `REJECTED`、审批置 `STALE`；随后激活会幂等返回 `REJECTED`，不会 ACTIVE |
| 已批准在用，要停用 | `POST /api/v1/market/agent-grants/:id/revoke`（撤销即终止：会话 → TERMINATED、租约 → REVOKED、订阅 → REVOKED） |
| 临时停用（保留授权） | `POST /api/v1/market/subscriptions/:id/suspend`；恢复 `POST .../resume`（Grant 必须仍 ACTIVE 且窗口未过） |
| 到期 | Grant 到期由扫描/显式 `POST .../agent-grants/:id/expire` 落库；订阅同事务 EXPIRED。读路径即使未落库也按窗口派生 `EXPIRED` |
| 申请状态落后于审批（事件丢失） | `POST /api/v1/market/applications/:id/project`（幂等补偿；读模型本身已实时派生） |

## 5. 排障速查

| 现象 | 先看 | 说明 |
|---|---|---|
| 建会话 403 `SESSION_SUBSCRIPTION_REQUIRED` | `SELECT * FROM market_subscription WHERE tenant_id=.. AND grant_id=..` | required=true 但该 Grant 无订阅 |
| 建会话 403 `SESSION_SUBSCRIPTION_INACTIVE` | `status` / `expires_at` / `revoked_at` | 含窗口派生 EXPIRED；响应 `details.effectiveStatus` 给出派生状态 |
| 建会话 403 `GRANT_REVOKED` | `market_grant.status`、`revocation_epoch` | Grant 权威优先于订阅（撤销即终止） |
| 申请提交 409 `APPLICATION_CAPABILITY_INVALID` | ListingRevision `capability_manifest` vs 申请 `requested_capabilities` | 能力必须精确子集；`details.drifted/grantCode` 给出原因 |
| 申请提交 409 `APPLICATION_ALREADY_GRANTED` | 同 listing/revision/岗位的 ACTIVE/PENDING Grant | 需要新授权请带 `extend=true` 走新审批 |
| 订阅创建 409 `SUBSCRIPTION_GRANT_MISMATCH` | `market_listing.status` / `current_revision_digest` | Grant 固定的 revision 必须仍是当前 PUBLISHED revision |
| 订阅创建 409 `ALREADY_ACTIVE` | 同 `(tenant,grant,subject_digest)` 的 ACTIVE 行 | 换授权 = 新 Subscription；先取消旧的 |
| 写 API 403 `FEATURE_DISABLED` | 环境变量 | 对应写开关关闭 |
| 写 API 403 `AUTHZ_DENIED` | `auth.actions` | 需要 `mkt.grant.request` / `mkt.grant.manage`（见实施注记 D-2） |

## 6. 审计与事件

| 事件（outbox） | 时机 |
|---|---|
| `market.application.draft-created.v1` / `submitted.v1` / `withdrawn.v1` / `converted.v1` / `status-changed.v1` | Application 状态迁移 |
| `market.subscription.created.v1` / `suspended.v1` / `resumed.v1` / `cancelled.v1` | Subscription 状态迁移 |
| `market.grant.draft-created.v1` / `submitted.v1` / `activated.v1` / `rejected.v1` / `revoked.v1` / `expired.v1` | P0 Grant（不变） |

审计行写 `authz_log`（action 复用 `mkt.grant.*`，reason 区分 `APPLICATION_*` / `SUBSCRIPTION_*`）；`approvals*` 只有 SEC 模块可写（`test/sec-approvals-boundary.test.mjs` 机读校验）。

## 7. 回滚剧本（按时间顺序）

1. `MARKET_SUBSCRIPTION_REQUIRED=false`（若曾开启）→ 确认会话创建恢复；
2. `MARKET_APPLICATION_ENABLED=false`、`MARKET_SUBSCRIPTION_ENABLED=false`（写 API 停用，读/运行不受影响）；
3. 执行 §1.4 SQL；
4. 回滚代码版本（Application/Subscription 模块与 `grant.ts` 的 `*InTx` 拆分可整体回退到 P0 版本）；
5. 验证：`governance` `tsc=0` + `test/market-grant.test.mjs` + `test/market-listing.test.mjs` 全绿；
6. 事后：登记 incident，说明已产生的申请/订阅记录随表删除（如已开通 required，需人工恢复会话创建）。
