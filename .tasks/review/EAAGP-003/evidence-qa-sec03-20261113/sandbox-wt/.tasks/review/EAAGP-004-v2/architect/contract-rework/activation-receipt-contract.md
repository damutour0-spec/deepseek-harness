# ActivationReceipt 契约（激活回执：表 / 事件 / API / 错误码 / 传输 / 签名 / 幂等）

- 文档状态：`proposed`（EAAGP-004-v2 P0 契约返工；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12（契约返工轮）
- 主责：Architect Agent；流程负责人：Manager Agent；回执生产方 MKT，投影/查询方 SEC
- 返工来源：`joint-check-rework-task.md` P0-4；`joint-check-sec-flt.md` §2、ACT-JC-01～06、§9.2 FIX-04/FIX-23、§11.2 第 2 条
- 上游：`pd-sec/11-business-flows.md` §2、`pd-sec/12-data-model-and-authority-contract.md` §2.4/§3.1、`pd-sec/06` §2.2/§8
- 配套：`sec-approval-api-contract.md`、`grant-subscription-state-machine.md`、`approvals-schema-migration.md`
- 效力：只定义契约；本轮不建表、不写消费者、不改生产代码/SEC 注册表/PD 文件。

---

## 0. 摘要

PD 的核心产品承诺是 **“审批通过 ≠ 已生效”**：`APPROVED` 后显示 `ACTIVATION_PENDING`，只有 MKT 回执成功才显示 `ACTIVE`；回执丢失显示 `RECEIPT_LOST`，不显示成功。现有 `usage-grant-contract.md` §4 与 `automation-subscription-contract.md` §4 都是“审批通过 → ACTIVE”，**没有激活阶段、没有回执对象**。

本契约新增一个**通用** `ActivationReceipt`（不按 Grant 硬编码），覆盖三类需要跨模块激活的 kind：

| kind | subjectType | 是否回执 |
|---|---|---|
| `market-listing-review` | `LISTING` | 是（MKT 发布 Listing 后回执） |
| `market-agent-grant` | `USAGE_GRANT` | 是（MKT 激活 Grant 后回执） |
| `market-automation-subscribe` | `AUTOMATION_SUBSCRIPTION` | 是（MKT 激活订阅后回执） |
| `market-grant-bulk-revoke` | `BULK_REVOCATION` | 否；执行结果用 `BulkRevocationItem`，`activationState=N/A` |
| 历史 `market-install` / `TOOL_ACTION` | — | 否；`activationState=N/A`，只读 |

> 这条“Listing 也要回执”的选择，正面回答联合校验 PD-02（“订阅/Listing 的激活结果也需回执或明确例外”）：三类业务 kind 全部走同一条回执链；批量与历史是显式例外。

---

## 1. 权威与传输模型

| 对象/动作 | 权威 | 说明 |
|---|---|---|
| Approval / Decision / nonce | SEC | 审批事实；MKT 不覆盖 |
| Grant / Subscription / Listing 激活结果 | MKT | MKT 二次校验版本/能力/环境/参数/池后决定 ACTIVE/FAILED |
| ActivationReceipt | MKT 生产、SEC 只读投影 | SEC 记录/展示回执，不自行判定“已生效” |
| 传输 | MKT outbox → NATS → SEC 消费者 | 不跨域直写表；**浏览器不得提交回执** |
| 对账 | SEC → MKT 只读内部 API（mTLS） | 回执丢失时按 `approvalId + payloadHash` 幂等查询 |

**禁止**：

1. MKT 直接写 `sec_activation_receipt`；SEC 直接写 `market_grant`/`market_subscription`。
2. 前端用计时器判定 `RECEIPT_LOST`（必须服务端按 `deadline_at` 判定）。
3. 把 `ACTIVATION_PENDING` / `RECEIPT_LOST` 渲染为“已授权/已生效”。

---

## 2. 数据模型 `sec_activation_receipt`

```text
sec_activation_receipt
  receipt_id           TEXT PK                 -- act.<ulid>
  tenant_id            TEXT NOT NULL
  approval_id          TEXT NOT NULL REFERENCES approvals(id)
  subject_type         TEXT NOT NULL            -- LISTING|USAGE_GRANT|AUTOMATION_SUBSCRIPTION
  subject_id           TEXT NOT NULL            -- lst_.../agr..../sub....
  payload_hash         TEXT NOT NULL
  state                TEXT NOT NULL            -- PENDING|RECEIVED|FAILED|LOST
  mkt_status           TEXT NOT NULL            -- PENDING|ACTIVE|FAILED|PARAM_CHANGED|UNKNOWN
  failure_code         TEXT
  failure_reason       TEXT
  occurred_at          TIMESTAMPTZ
  received_at          TIMESTAMPTZ
  last_queried_at      TIMESTAMPTZ
  deadline_at          TIMESTAMPTZ NOT NULL
  source_event_id      TEXT
  receipt_digest       TEXT NOT NULL
  integrity_level      TEXT NOT NULL            -- SIGNED|SERVICE_IDENTITY
  signature_verified   BOOLEAN NOT NULL DEFAULT false
  evidence_ref         TEXT
  attempt              INT NOT NULL DEFAULT 1
  created_at / updated_at
  UNIQUE (tenant_id, approval_id, payload_hash)
  INDEX (state, deadline_at)                    -- LOST 扫描
  INDEX (tenant_id, subject_type, subject_id)
```

DDL 草案：

```sql
CREATE TABLE sec_activation_receipt (
  receipt_id         TEXT PRIMARY KEY,
  tenant_id          TEXT NOT NULL,
  approval_id        TEXT NOT NULL REFERENCES approvals(id),
  subject_type       TEXT NOT NULL CHECK (subject_type IN ('LISTING','USAGE_GRANT','AUTOMATION_SUBSCRIPTION')),
  subject_id         TEXT NOT NULL,
  payload_hash       TEXT NOT NULL,
  state              TEXT NOT NULL CHECK (state IN ('PENDING','RECEIVED','FAILED','LOST')),
  mkt_status         TEXT NOT NULL CHECK (mkt_status IN ('PENDING','ACTIVE','FAILED','PARAM_CHANGED','UNKNOWN')),
  failure_code       TEXT,
  failure_reason     TEXT,
  occurred_at        TIMESTAMPTZ,
  received_at        TIMESTAMPTZ,
  last_queried_at    TIMESTAMPTZ,
  deadline_at        TIMESTAMPTZ NOT NULL,
  source_event_id    TEXT,
  receipt_digest     TEXT NOT NULL,
  integrity_level    TEXT NOT NULL CHECK (integrity_level IN ('SIGNED','SERVICE_IDENTITY')),
  signature_verified BOOLEAN NOT NULL DEFAULT false,
  evidence_ref       TEXT,
  attempt            INT NOT NULL DEFAULT 1,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, approval_id, payload_hash)
);
```

字段规则：

1. `deadline_at`：审批 `APPROVED` 时由 SEC 写入，默认 `decidedAt + 60s`（可配 `activationDeadlineMs`），**与审批 `expiresAt` 无关**。
2. `receipt_digest = sha256(canonicalJson(receipt 去掉 receiptDigest/signature))`；用于审计与幂等。
3. `state` 是**回执投递/校验状态**；`mkt_status` 是**业务结果**。两者不可合并：
   - `state=RECEIVED, mkt_status=ACTIVE` = 成功；
   - `state=RECEIVED, mkt_status=FAILED` = 回执到了，但激活失败（合法组合）；
   - `state=FAILED` = **回执本身不可用**（签名/摘要/来源不符或消费失败），业务结果 `UNKNOWN`；
   - `state=LOST` = 超过 deadline 未收到可用回执（服务端判定，可恢复）。
4. `attempt` 只在 SEC 主动对账查询时 +1，不因重复事件 +1。
5. `signature_verified=false` 且 `integrity_level=SIGNED` 的 receipt 不允许置 `RECEIVED`。

---

## 3. 回执状态机

```text
(审批 APPROVED) --> PENDING(deadline_at)
PENDING --(有效回执, outcome=ACTIVE)----------> RECEIVED / mkt_status=ACTIVE      [终态成功]
PENDING --(有效回执, outcome=FAILED)---------> RECEIVED / mkt_status=FAILED      [终态失败]
PENDING --(有效回执, outcome=PARAM_CHANGED)--> RECEIVED / mkt_status=PARAM_CHANGED [终态，转 INVALIDATED]
PENDING --(回执无效: 签名/摘要/来源)----------> FAILED / mkt_status=UNKNOWN        [可对账恢复]
PENDING --(deadline_at 已过且无回执)---------> LOST / mkt_status=UNKNOWN           [可对账恢复]
LOST    --(对账查到有效回执)-----------------> RECEIVED / mkt_status=ACTIVE|FAILED|PARAM_CHANGED
FAILED  --(重投有效回执)---------------------> RECEIVED / mkt_status=...
RECEIVED -----------------------------------> 终态；后续撤销/失效是另一条链
```

约束：

1. `RECEIVED` 是终态；后续到达的相反结果**不得**覆盖，只能走撤销/失效链；冲突写审计 `ACTIVATION_RECEIPT_CONFLICT` 并告警。
2. `LOST`/`FAILED` 不是终态：对账可恢复；恢复后 `attempt+1`、`last_queried_at=now()`。
3. 同一 `(approvalId, payloadHash)` 只有一条回执行；重复事件只更新 `last_received_at`（如实现）或忽略，不重复激活。
4. `mkt_status=PARAM_CHANGED` 时，审批置 `INVALIDATED`、业务对象回 `DRAFT`（见 §7）。

---

## 4. 事件 `market.activation.receipt.v1`

### 4.1 Schema

```json
{
  "schemaVersion": "market.activation.receipt.v1",
  "eventId": "evt.01J...",
  "tenantId": "tenant-a",
  "approvalId": "apr.01J...",
  "subjectType": "USAGE_GRANT",
  "subjectId": "agr.01J...",
  "payloadHash": "sha256:...",
  "outcome": "ACTIVE | FAILED | PARAM_CHANGED",
  "failureCode": null,
  "failureReason": null,
  "detail": { "grantRevision": 2, "activatedAt": "2026-11-12T08:00:08Z" },
  "occurredAt": "2026-11-12T08:00:08Z",
  "sourceService": "mkt",
  "receiptDigest": "sha256:...",
  "integrityLevel": "SIGNED | SERVICE_IDENTITY",
  "signature": {
    "alg": "ed25519",
    "keyId": "key.mkt-receipt-1",
    "purpose": "activation-receipt",
    "value": "base64url(...)"
  }
}
```

**字段命名说明**：联合校验初稿用 `state: RECEIVED|FAILED`。本契约改为 `outcome: ACTIVE|FAILED|PARAM_CHANGED`，由 SEC 根据“回执是否可验证”派生 `state`。理由：`state` 与 `mktStatus` 若都出现在事件里，会被实现成同一含义（联合校验 ACT-JC-04 已指出该风险）；让事件只表达**业务结果**、让投影表表达**投递/校验状态**，语义唯一。

### 4.2 传输

| 环节 | 约定 |
|---|---|
| 生产 | MKT 在同一事务内：更新 Grant/订阅/Listing 状态 + 写 `outbox_events`（`topic=market.activation.receipt.v1`） |
| 发布 | 现有 outbox relay → NATS JetStream，stream `MARKET_EVENTS`，subject `market.activation.receipt.v1` |
| 消费 | SEC durable consumer `sec-activation-receipt`；at-least-once |
| 顺序 | 按 `occurredAt` 单调；同一 approval 的旧事件（occurredAt 更小）忽略 |
| 重试 | 消费失败 → NAK + 指数退避（1s/5s/30s，最多 5 次）→ DLQ `sec.activation.receipt.dlq` + 告警 |
| 跨域 | 不跨域写表；SEC 只写 `sec_activation_receipt` + `sec_audit_*` + `approvals.activation_state` |

### 4.3 完整性与签名

| 级别 | 要求 | 使用条件 |
|---|---|---|
| `SIGNED`（推荐） | 服务身份密钥 Ed25519，`purpose=activation-receipt`，与 Release/Manifest 密钥**分离**；签名内容 = `"EAAGP/ACTIVATION-RECEIPT/v1\n" + receiptDigest` | 一期目标 |
| `SERVICE_IDENTITY`（最低） | mTLS 服务身份 + `sourceService=mkt` 白名单 + `receiptDigest` 校验 | 签名未实现时的显式降级；必须在契约与配置中标注，不得默认 |

规则：

1. `receipt_digest` 由 MKT 计算；SEC 复算；不一致 → `state=FAILED` + `ACTIVATION_RECEIPT_DIGEST_MISMATCH`。
2. 签名验证失败 → `state=FAILED` + `ACTIVATION_RECEIPT_SIGNATURE_INVALID`；**不得**回退到“信任事件”继续激活。
3. `integrity_level` 必须由 SEC 配置决定最低要求；生产默认 `SIGNED`，`SERVICE_IDENTITY` 需 SEC 书面接受风险。
4. 密钥/信任锚查询走 `sec_trust_anchor`（见 `sec-read-models.md` §7）；回执不携带明文密钥。

---

## 5. API

### 5.1 查询

```http
GET /api/v1/approvals/{approvalId}/activation-receipt
GET /api/v1/approvals/{approvalId}/activation-receipt?refresh=1
```

权限：`sec.approval.read`（或 `mkt.grant.read` 的跨域只读投影，需 SEC 确认）。

响应 `200`：

```json
{
  "receiptId": "act.01J...",
  "approvalId": "apr.01J...",
  "tenantId": "tenant-a",
  "subjectType": "USAGE_GRANT",
  "subjectId": "agr.01J...",
  "payloadHash": "sha256:...",
  "state": "RECEIVED",
  "mktStatus": "ACTIVE",
  "failureCode": null,
  "failureReason": null,
  "occurredAt": "2026-11-12T08:00:08Z",
  "receivedAt": "2026-11-12T08:00:09Z",
  "lastQueriedAt": null,
  "deadlineAt": "2026-11-12T08:01:05Z",
  "integrityLevel": "SIGNED",
  "evidenceRef": "evt.01J...",
  "attempt": 1
}
```

规则：

1. **`state=LOST` 也返回 200**，不用 409/504 表达“丢失”；否则监控/前端会把业务状态当传输错误（联合校验 FIX-23）。
2. `refresh=1`：
   - 上游对账被受理且尚未返回 → `202` + `{state:"PENDING", retryAfterMs: 2000}`；
   - 已查到/已有结果 → `200`。
   - `refresh=1` 限流：同一 approval 每 2s 最多 1 次；超限 `429 ACTIVATION_RECEIPT_REFRESH_RATE_LIMITED`。
3. `503 ACTIVATION_RECEIPT_UNAVAILABLE`：SEC 读模型或上游不可用（**不是激活失败**）。
4. `404`：审批不存在/跨租户（统一，不泄露）。
5. 审批尚未 `APPROVED`：`409 APPROVAL_NOT_APPROVED`（不能提前查询激活回执）。

### 5.2 内部对账 API（MKT 提供，SEC 调用）

```http
GET /internal/market/activation-receipts?tenantId=&approvalId=&payloadHash=
```

- mTLS 服务身份；只读；返回 200 `{found:boolean, receipt?: {...}}`。
- 幂等；不产生副作用；不触发重新激活。
- 供 SEC sweeper 使用，不对浏览器暴露。

---

## 6. 幂等与并发

| 场景 | 键 | 语义 |
|---|---|---|
| 事件重复投递 | `(tenantId, approvalId, payloadHash)` 唯一 | 只保留一条；不重复激活、不重复审计“已生效” |
| 事件乱序 | `occurredAt` | 旧事件忽略；`RECEIVED` 后相反结果不覆盖 |
| `refresh=1` 并发 | `approvalId` | 单飞（DB advisory lock 或 `SKIP LOCKED`）；返回相同结果 |
| 消费重试 | `eventId` | 已处理 `eventId` 记录（或 receipt 的 `source_event_id`）→ 直接 ack |
| 对账结果与事件竞争 | `(approvalId,payloadHash)` | 以先到且可验证者为准；后到冲突写审计 |

**幂等写 SQL 草案**：

```sql
INSERT INTO sec_activation_receipt (...)
VALUES (...)
ON CONFLICT (tenant_id, approval_id, payload_hash) DO UPDATE
SET mkt_status = EXCLUDED.mkt_status,
    state = 'RECEIVED',
    received_at = now(),
    source_event_id = EXCLUDED.source_event_id,
    updated_at = now()
WHERE sec_activation_receipt.state <> 'RECEIVED';   -- 已 RECEIVED 不覆盖
```

---

## 7. 与审批/业务状态的映射

| 回执 | `approvals.activation_state` | `approvals.status` | Grant/Subscription status | Listing | 页面 |
|---|---|---|---|---|---|
| `PENDING` | `ACTIVATION_PENDING` | `APPROVED` | `PENDING_APPROVAL` + `activation_state=ACTIVATION_PENDING` | `PENDING_PUBLISH` | 审批通过 · 等待激活（**不显示已授权**） |
| `RECEIVED/ACTIVE` | `ACTIVE` | `APPROVED` | `ACTIVE` + `activation_state=ACTIVE` | `PUBLISHED` | 已激活（显示回执） |
| `RECEIVED/FAILED` | `ACTIVATION_FAILED` | `APPROVED` | 保持 `PENDING_APPROVAL` + `activation_state=ACTIVATION_FAILED` | `PUBLISH_FAILED` | 激活失败 + 原因（可重试） |
| `RECEIVED/PARAM_CHANGED` | `PARAM_CHANGED` | `INVALIDATED` | `DRAFT` + `activation_state=PARAM_CHANGED` | `DRAFT` | 参数变化 · 旧审批失效 |
| `LOST` | `RECEIPT_LOST` | `APPROVED` | 保持 `PENDING_APPROVAL` + `activation_state=RECEIPT_LOST` | `PUBLISH_UNKNOWN` | 回执丢失 · 幂等查询（**不显示已生效**） |
| `FAILED`（回执无效） | `RECEIPT_LOST`（或 `ACTIVATION_FAILED`，按 `failure_code`） | `APPROVED` | 保持 `PENDING_APPROVAL` | `PUBLISH_UNKNOWN` | 回执不可用 · 告警 + 对账 |

> 具体状态机见 `grant-subscription-state-machine.md`；`activation_state` 的权威列在 `approvals`（投影）与业务表（子状态）两处，保持同值。

---

## 8. 回执丢失判定与对账（服务端）

```text
Sweeper（SEC，每 5s）:
  SELECT * FROM sec_activation_receipt
   WHERE state='PENDING' AND deadline_at <= now()
   LIMIT 100;

  for each r:
    mark last_queried_at, attempt+1
    GET MKT /internal/market/activation-receipts?approvalId=r.approval_id&payloadHash=r.payload_hash
    if found:
      validate digest/signature → apply receipt（RECEIVED 或 FAILED）
    else:
      state = LOST；approvals.activation_state = RECEIPT_LOST
      写审计 ACTIVATION_RECEIPT_LOST（不写“失败”）
      继续按 5s→30s→5m 退避重查（最多 24h）
```

**硬约束**：

1. `LOST` 只由服务端按 `deadline_at` 判定；前端最多显示“等待中”，不得自行改文案为“已生效”。
2. 24h 仍 `LOST` → 告警 + 人工对账；不得自动标记成功。
3. 对账查询**不得**触发 MKT 重新激活；只读。
4. 重试激活不新建 approval；同一 `(approvalId, payloadHash)` 重试只更新 `attempt` 与时间。

---

## 9. 错误码

| 代码 | HTTP | 含义 | 使用点 |
|---|---|---|---|
| `APPROVAL_NOT_APPROVED` | 409 | 审批未通过，不能查回执 | GET |
| `ACTIVATION_RECEIPT_NOT_FOUND` | 404 | 审批存在但尚未创建回执行（竞态） | GET（可用 202 替代，需固定） |
| `ACTIVATION_RECEIPT_UNAVAILABLE` | 503 | SEC 读模型/上游不可用 | GET |
| `ACTIVATION_RECEIPT_REFRESH_RATE_LIMITED` | 429 | 刷新过频 | GET refresh |
| `ACTIVATION_RECEIPT_SIGNATURE_INVALID` | — | 回执签名无效（内部状态） | 消费者 |
| `ACTIVATION_RECEIPT_DIGEST_MISMATCH` | — | 摘要不符（内部状态） | 消费者 |
| `ACTIVATION_RECEIPT_CONFLICT` | — | 终态后收到相反结果（内部告警） | 消费者 |
| `ACTIVATION_RECEIPT_LOST` | 409 | **仅用于要求成功的命令**，不用于 GET 读模型 | 命令/CLI |
| `ACTIVATION_FAILED` / `ACTIVATION_PARAM_CHANGED` | 409 | 命令要求成功时 | 命令/CLI |
| `ACTIVATION_RECEIPT_FORBIDDEN` | 403 | 服务身份无权 | 内部 API |

> 语义固定：**读模型永远 200 + `state`**；409 只属于“命令要求成功但未成功”的调用方。

---

## 10. 审计、保留与可观测

| 事件 | 关键字段 |
|---|---|
| `ACTIVATION_RECEIPT_RECEIVED` | approvalId、receiptId、mktStatus、occurredAt、integrityLevel |
| `ACTIVATION_RECEIPT_REJECTED` | approvalId、reason（SIGNATURE/DIGEST/SOURCE）、eventId |
| `ACTIVATION_RECEIPT_LOST` | approvalId、deadlineAt、attempt |
| `ACTIVATION_RECEIPT_RECONCILED` | approvalId、before/after、attempt |
| `ACTIVATION_RECEIPT_CONFLICT` | approvalId、firstOutcome、lateOutcome |

指标（建议）：`activation_receipt_pending_total`、`activation_receipt_lost_total`、`activation_receipt_received_seconds`（从 decidedAt 到 receivedAt 的 p50/p95）、`activation_receipt_dlq_total`。

保留：默认 ≥365 天且不少于审计保留期；`ACTIVE` 回执不得早于审计保留期删除。OQ-SEC-10（审计导出/保留）仍 OPEN，不因本契约关闭。

---

## 11. Migration 与启用

| 阶段 | 内容 | 回滚 |
|---|---|---|
| M6a | 建 `sec_activation_receipt`（additive） | 保留表，关闭消费者 |
| M6b | 部署 SEC 消费者（feature flag `sec.activationReceipt.consumer=false` 默认关） | 关 flag |
| M6c | MKT 回执生产者 + outbox topic（flag `mkt.activationReceipt.producer`） | 关 flag；审批侧显示 `RECEIPT_LOST`（诚实降级） |
| M6d | 打开 consumer → 灰度 1 个租户 → 全量 | 关 flag |

**启用顺序**：`sec_action_registry`（M1）→ `approvals` 扩展（M2/M3）→ 回执表（M6a）→ Grant/订阅激活 API 改为等待回执 → 回执生产者/消费者。**禁止**先改业务状态机再建回执表。

---

## 12. 需修改的既有契约（提案，本轮不执行）

| 契约 | 修改 | Owner |
|---|---|---|
| `usage-grant-contract.md` §4/§5.2 | `PENDING_APPROVAL` 增加 `activation_state=ACTIVATION_PENDING`；只有回执 ACTIVE 才 `ACTIVE`；补 FAILED/LOST/PARAM_CHANGED | Architect（下一轮授权后） |
| `automation-subscription-contract.md` §4/§5 | 同上；订阅 ACTIVE 也必须有回执 | Architect（下一轮授权后） |
| `architecture-design-package.md` §5.5 | 增加 `/approvals/{id}/activation-receipt` 与 SEC 读模型 | Architect（下一轮授权后） |
| `pd-sec/06` §2.2/§8 | 回执增加 `subjectType/subjectId/deadlineAt`；GET 200 + `state`；客户端不做 LOST 计时 | PD（PD-01/PD-02） |
| `approvals-schema-migration.md` | 已包含 `activation_state`；本文件补充回执表 | 已覆盖 |

---

## 13. 测试向量（E1/E2，本轮 NOT RUN）

| # | 场景 | 期望 |
|---|---|---|
| A-01 | 审批通过后立即查询 | 200 `PENDING` / `ACTIVATION_PENDING`；业务非 ACTIVE |
| A-02 | 有效 ACTIVE 回执 | receipt `RECEIVED/ACTIVE`；审批 `ACTIVE`；Grant `ACTIVE` |
| A-03 | 有效 FAILED 回执 | receipt `RECEIVED/FAILED`；审批 `ACTIVATION_FAILED`；Grant 仍 `PENDING_APPROVAL` |
| A-04 | PARAM_CHANGED 回执 | 审批 `INVALIDATED`；Grant `DRAFT`；`PARAM_CHANGED` |
| A-05 | 回执签名错误 | receipt `FAILED`；不激活；无“已生效”审计 |
| A-06 | 重复事件 ×3 | 仅 1 条 receipt；仅 1 次激活；无重复审计 |
| A-07 | 超过 deadline 无回执 | `LOST`；审批 `RECEIPT_LOST`；GET 仍 200 |
| A-08 | LOST 后对账查到 ACTIVE | 恢复 `RECEIVED/ACTIVE`；attempt+1 |
| A-09 | ACTIVE 后收到 FAILED | 不覆盖；`ACTIVATION_RECEIPT_CONFLICT` 告警 |
| A-10 | 未通过审批就查询回执 | 409 `APPROVAL_NOT_APPROVED` |
| A-11 | 上游不可用 | 503 `ACTIVATION_RECEIPT_UNAVAILABLE`；不改成 FAILED |
| A-12 | 批量 kind 查询回执 | 409/400 明确“批量无 ActivationReceipt，请查 bulk items” |

---

## 14. NOT RUN / 未执行

- 未创建 `sec_activation_receipt`、未实现 outbox/消费者/签名/对账 sweeper；未修改 `usage-grant`/`automation-subscription` 契约或生产代码。
- 未运行任何回执、激活、LOST、对账、签名场景；未做 E1/E2/E3。
- 未 commit / push；未伪造 Human 确认。所有签名/密钥方案仍待 SEC 确认（OQ-42 相关）。
