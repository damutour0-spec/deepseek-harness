# SEC 读模型契约（Principal / Action / Audit / Bulk / Wave / Key）

- 文档状态：`proposed`（EAAGP-004-v2 P0 契约返工；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12（契约返工轮）
- 主责：Architect Agent；流程负责人：Manager Agent；数据 Owner = SEC
- 返工来源：`joint-check-rework-task.md` P0-7；`joint-check-sec-flt.md` §4、PAA-JC-01～06、§8 X-01/X-12、§9.1 NEW-02、§9.2 FIX-17、§11.2 第 5 条
- 上游：`pd-sec/06` §1/§2、`pd-sec/12` §2.1–2.8、`pd-sec/11` §1/§5/§6/§7
- 配套：`sec-approval-api-contract.md`（审批 API）、`adr-bulk-revoke-draft.md`（批量 kind）、`activation-receipt-contract.md`（回执）
- 效力：只定义读模型与必要命令；本轮不建表、不写 API、不改 SEC 注册表/PD 文件。

---

## 0. 覆盖范围

SEC 12 页中，本契约补齐 **8 页**此前完全/部分缺契约的读模型：

| 页面 | 读模型 | 本契约 |
|---|---|---|
| P09 身份与主体 | Principal | §2 |
| P01 授权管理 | Grant 列表 | 复用 `usage-grant-contract.md` G-02（扩展筛选） |
| P02 授权详情 | Grant 详情 + 授权链 | G-03 + 新增 `chain`（见 §2.5） |
| M01 单条撤销 | 影响预览 | G-05（复用；预览字段见 §2.5） |
| P12 批量撤权 | BulkRevocation | §6 |
| P05 审批中心 | Approval 列表 | `sec-approval-api-contract.md` §6 |
| P06 审批详情/决策 | Approval + ActivationReceipt | 同上 + `activation-receipt-contract.md` §5 |
| P03 撤权联动 | RevocationWave 列表 | §7 |
| P04 联动详情 | RevocationWave 详情/证据/fencing | §7 |
| P07 密钥与信任库 | Key/TrustAnchor/VerifyEvent | §8 |
| P08 密钥详情/轮换 | KeyDetail | §8 |
| P10 Action 注册表 | ActionRegistry | §4 |
| P11 安全审计关联 | AuditLink | §5 |
| 全局 | CapabilityProjection | §9 |

**前缀边界**：SEC 读模型统一 `/api/v1/sec/*`；审批保持 `/api/v1/approvals/*`；业务域 `/api/v1/market/*`。同一对象只允许一个权威前缀。

---

## 1. 通用约定

1. 列表 `{items,nextCursor}`；`limit` 默认 50、上限 200；游标稳定排序。
2. 错误 `{error:{code,message,requestId,details?}}`。
3. 所有聚合读模型返回 `asOf`（ISO-8601）；前端必须显示新鲜度。
4. 跨租户统一 `404`；不泄露存在性。
5. 读模型**只读**；命令端点单独标注。
6. 读模型不直接暴露敏感原文（payload 原文、密钥、审计明文）；敏感查看另授权 + 审计。
7. 读模型可用缓存（≤30s），但 `asOf` 必须反映缓存时间；缓存不得替代授权判定。

---

## 2. Principal 读模型（P09）

### 2.1 表

```text
sec_principal
  principal_id        TEXT PK                 -- usr./pos./svc./dsh.
  tenant_id           TEXT NOT NULL
  subject_type        TEXT NOT NULL            -- USER|ORG_POSITION|SERVICE|DSH_RESOURCE
  display_name        TEXT
  source              TEXT NOT NULL            -- SEC_SYNC|ENTERPRISE_IDP|SERVICE_REGISTRY|FLT_RESOURCE
  source_version      TEXT
  source_digest       TEXT
  status              TEXT NOT NULL            -- ACTIVE|DISABLED|LEFT|UNKNOWN|ORPHANED
  valid_from/to       TIMESTAMPTZ
  last_synced_at      TIMESTAMPTZ
  sync_status         TEXT NOT NULL            -- OK|STALE|MISSING_POSITION|MEMBER_MISMATCH|DIGEST_MISMATCH|SOURCE_UNAVAILABLE
  attrs               JSONB
  UNIQUE (tenant_id, source, principal_id)

sec_org_position
  position_id         TEXT PK                  -- pos.
  tenant_id           TEXT NOT NULL
  display_name        TEXT
  status              TEXT NOT NULL
  source_version / source_digest
  valid_from/to

sec_org_position_member
  position_id         TEXT NOT NULL REFERENCES sec_org_position(position_id)
  principal_id        TEXT NOT NULL REFERENCES sec_principal(principal_id)
  tenant_id           TEXT NOT NULL
  valid_from/to
  PRIMARY KEY (position_id, principal_id)

sec_principal_sync_exception
  exception_id        TEXT PK
  tenant_id           TEXT NOT NULL
  principal_id        TEXT
  code                TEXT NOT NULL            -- STALE|MISSING_POSITION|MEMBER_MISMATCH|DIGEST_MISMATCH|SOURCE_UNAVAILABLE
  detail              JSONB
  occurred_at         TIMESTAMPTZ
  resolved_at         TIMESTAMPTZ
```

### 2.2 语义规则（收敛联合校验 PAA-JC-02）

1. **`source` 不含 `MKT_PROJECTION`**：SEC 是岗位权威（OQ-28）；MKT 只做只读投影，把 `MKT_PROJECTION` 作为 SEC 来源会形成“SEC 从 MKT 反向取身份”的循环。历史导入标 `legacy=true` 且只读。
2. **`status` 与 `syncStatus` 分离**：
   - `status` = 身份生命周期；`syncStatus` = 同步新鲜度。
   - `ACTIVE + STALE` 表示“主体仍有效但同步过期”，**不得渲染为绿色有效**。
   - `UNKNOWN` 只在来源完全不可判定时使用。
3. **`effectiveStatus` 由服务端计算**：

```text
effectiveStatus =
  status == 'LEFT' || 'DISABLED'        -> INVALID
  status == 'ORPHANED'                  -> ORPHANED
  status == 'UNKNOWN'                   -> UNKNOWN
  syncStatus == 'OK'                    -> ACTIVE
  syncStatus == 'STALE'                 -> STALE
  syncStatus ∈ {MISSING_POSITION, MEMBER_MISMATCH, DIGEST_MISMATCH} -> MISMATCH
  syncStatus == 'SOURCE_UNAVAILABLE'    -> UNKNOWN
```

4. **`orgPositionIds[]` 是派生值**：由 `sec_org_position_member` 聚合，不在 `sec_principal` 存 JSON 权威。
5. `related.{grants,leases,toolGrants,tasks}` 是跨域只读计数，必须带 `asOf`，**不得作为授权依据**。

### 2.3 API

```http
GET /api/v1/sec/principals?type=&source=&status=&effectiveStatus=&org=&q=&cursor=&limit=
GET /api/v1/sec/principals/{principalId}
POST /api/v1/sec/principals/{principalId}/resync
```

权限：`sec.principal.read`；`resync` 需 `sec.principal.sync`。

`PrincipalSummary`：

```json
{
  "principalId": "usr.1001",
  "tenantId": "tenant-a",
  "subjectType": "USER",
  "displayName": "李四",
  "source": "ENTERPRISE_IDP",
  "sourceVersion": "v2026-11-12",
  "status": "ACTIVE",
  "syncStatus": "STALE",
  "effectiveStatus": "STALE",
  "orgPositionIds": ["pos.quality.analyst"],
  "lastSyncedAt": "2026-11-12T06:00:00Z",
  "asOf": "2026-11-12T08:00:00Z"
}
```

`PrincipalDetail` 追加：`validFrom/validTo`、`sync.exceptions[]`、`related{grants,leases,toolGrants,tasks}` + `relatedAsOf`、`authority{source,isLegacy}`。

### 2.4 `resync` 语义

- 只触发一次来源重查，**不写企业主数据**。
- 幂等：按 `(source, sourceVersion, sourceDigest)`；同版本重复调用返回当前状态。
- 限流：同一 principal 60s 内最多 1 次。
- 来源不可达 → `503 PRINCIPAL_SYNC_UNAVAILABLE`；**不得伪造成功**。
- 审计：`PRINCIPAL_RESYNC_REQUESTED`/`PRINCIPAL_RESYNC_COMPLETED`。

### 2.5 Grant 详情补充（P02/M01）

- `GET /api/v1/market/agent-grants/{grantId}` 增加 `chain` 对象（服务端聚合，跨域只读）：

```json
{
  "chain": {
    "approval": { "approvalId": "apr.…", "status": "APPROVED", "decidedAt": "…" },
    "decision": { "approverId": "usr.…", "decision": "APPROVE" },
    "grant": { "grantId": "agr.…", "status": "ACTIVE" },
    "activation": { "state": "ACTIVE", "receiptId": "act.…" },
    "sessions": [ { "sessionId": "ses.…", "status": "ACTIVE" } ],
    "toolGrants": [ { "toolGrantId": "tg.…", "status": "ACTIVE" } ],
    "revocation": null,
    "missingLinks": []
  },
  "asOf": "…"
}
```

- 缺环返回 `missingLinks[]`，不推断、不补造（联合校验 X-12）。
- `POST /agent-grants/{grantId}/revoke` 的**影响预览**（M01）由 `GET /agent-grants/{grantId}/revocation-impact` 提供（建议新增，只读）：`{affectedSessions, affectedLeases, affectedToolGrants, riskLevel, asOf}`；不写库。

### 2.6 错误码

| 代码 | HTTP | 场景 |
|---|---|---|
| `SEC_READ_MODEL_UNAVAILABLE` | 503 | 读模型不可用 |
| `PRINCIPAL_SYNC_UNAVAILABLE` | 503 | 来源不可达 |
| `PRINCIPAL_ORPHANED` | 409 | 主体归属缺失 |
| `PRINCIPAL_RESYNC_RATE_LIMITED` | 429 | 过于频繁 |
| `SEC_OBJECT_NOT_FOUND` | 404 | 不存在/跨租户 |

---

## 3. Approval 读模型（P05/P06）

已由 `sec-approval-api-contract.md` §6 完整定义（`ApprovalSummary`/`ApprovalDetail`/筛选/分页/惰性过期）。此处只补充跨页复用约定：

- P01/P02 的 `chain.approval` 复用 `ApprovalSummary` 子集。
- P05 列表必须支持 `kind/status/tenantId/subjectRef/requesterId/activationState/from/to/q/cursor`。
- P06 详情必须含 `payloadHashExpected/Current/Result`、`decisions[]`、`activationReceipt`、`capabilities`、`auditRefs`。
- 不在列表返回完整 `payload`（体积/敏感）；详情按权限返回。

---

## 4. Action 注册表（P10）

### 4.1 表 `sec_action_registry`

```text
sec_action_registry
  action_name         TEXT PK                  -- mkt.grant.read
  module              TEXT NOT NULL            -- MKT|AUTO|SEC|RUN|FLT|GW|DELIV|AST（历史命名空间）
  owner               TEXT NOT NULL            -- SEC|MKT|AUTO|RUN|FLT|GW|DELIV|AST（对象权威；C-5）
  resource_type       TEXT NOT NULL
  action              TEXT NOT NULL            -- read|write|execute|approve|revoke|terminate
  risk                TEXT NOT NULL            -- LOW|MEDIUM|HIGH
  version             TEXT NOT NULL
  registration_status TEXT NOT NULL            -- REGISTERED|PROPOSED_NOT_REGISTERED|DEPRECATED
  requires_approval   BOOLEAN NOT NULL DEFAULT false
  approval_kind       TEXT
  aliases             TEXT[] NOT NULL DEFAULT '{}'
  deprecated_at       TIMESTAMPTZ
  created_at/updated_at
```

规则（沿用联合校验 §4.2）：

1. **唯一注册表在 SEC**；MKT/FLT 只提案，不直接写。
2. `PROPOSED_NOT_REGISTERED` 可用于 UI 展示与设计评审，**不能用于新决策/新命令**。
3. `market-install` 标 `DEPRECATED`，只读历史。
4. 命名 `<module>.<resource>.<verb>`；命令/读/审批权限分开。
5. `aliases[]` 用于迁移期旧名解析；新代码不得依赖 alias。

### 4.2 API

```http
GET /api/v1/sec/actions?module=&status=&risk=&deprecated=&q=&cursor=&limit=
GET /api/v1/sec/actions/{actionName}
```

权限：`sec.action.read`（只读）。注册写入口不在 UI（运维/迁移脚本）。

响应：

```json
{
  "items": [
    {
      "actionName": "mkt.grant.approve",
      "module": "MKT",
      "resourceType": "USAGE_GRANT",
      "action": "approve",
      "risk": "HIGH",
      "version": "2026-11-12",
      "registrationStatus": "PROPOSED_NOT_REGISTERED",
      "requiresApproval": true,
      "approvalKind": "market-agent-grant",
      "aliases": [],
      "deprecatedAt": null
    }
  ],
  "nextCursor": null,
  "asOf": "2026-11-12T08:00:00Z"
}
```

### 4.3 建议种子（指向全量盘点，不再维护第二份清单）

> 完整 canonical 74 条见 `third-round/c1-c5-fix.md` §5.3；本节不再维护第二份种子清单，避免双源。登记时以该表 + `owner` 为准。

---

## 5. 审计读模型（P11）

### 5.1 表

```text
sec_audit_event
  event_id        TEXT PK
  tenant_id       TEXT NOT NULL
  event_type      TEXT NOT NULL
  source_module   TEXT NOT NULL
  trace_id        TEXT
  request_id      TEXT
  actor_type      TEXT
  actor_id        TEXT
  action          TEXT
  resource_type   TEXT
  resource_id     TEXT
  outcome         TEXT                  -- ALLOWED|DENIED|SUCCEEDED|FAILED|UNKNOWN
  before_ref      TEXT
  after_ref       TEXT
  occurred_at     TIMESTAMPTZ NOT NULL
  integrity_meta  JSONB                 -- hash/chain/signature
  payload_digest  TEXT

sec_audit_link
  event_id        TEXT NOT NULL REFERENCES sec_audit_event(event_id)
  link_type       TEXT NOT NULL         -- PRINCIPAL|APPROVAL|DECISION|GRANT|ACTIVATION|SESSION|TOOL_GRANT|REVOCATION|TERMINATION|BULK
  link_id         TEXT NOT NULL
  tenant_id       TEXT NOT NULL
  PRIMARY KEY (event_id, link_type, link_id)
  INDEX (tenant_id, link_type, link_id, occurred_at)
```

规则：

1. **append-only**：运行账号只有 `INSERT/SELECT`；修正用新事件 + 引用旧事件，不改写。
2. **关联检索**：按 `principalId/approvalId/grantId/sessionId/toolGrantId/waveId` 查 `sec_audit_link` 再 join `sec_audit_event`；缺环返回 `missingLinks[]`，不推断。
3. **跨域**：MKT/RUN/GW 写各自 outbox，SEC 消费者落 `sec_audit_event`；SEC 不直写 MKT/RUN 表。
4. **完整性**：`payload_digest` + 可选 hash chain；不存敏感原文。
5. **不要用 `authz_log` 替代审计账本**：`authz_log`（`schema.sql` L176–185）只能回答单次授权，无 traceId/对象链/append-only。
6. **保留/导出**：OQ-SEC-10 **保持 OPEN**；导出独立工作区 + `sec.audit.export` 再授权；本契约不提供页面内直接导出。

### 5.2 API

```http
GET /api/v1/sec/audit-links?principalId=&approvalId=&grantId=&sessionId=&toolGrantId=&waveId=&traceId=&from=&to=&cursor=&limit=
GET /api/v1/sec/audit-events/{eventId}
```

权限：`sec.audit.read`；敏感原文另授权。

`AuditLink` 响应：

```json
{
  "items": [
    {
      "eventId": "evt.…",
      "eventType": "GRANT_REVOKED",
      "sourceModule": "MKT",
      "actor": { "type": "USER", "id": "usr.…" },
      "action": "mkt.grant.revoke",
      "resource": { "type": "USAGE_GRANT", "id": "agr.…" },
      "outcome": "SUCCEEDED",
      "occurredAt": "…",
      "links": [ { "type": "APPROVAL", "id": "apr.…" }, { "type": "REVOCATION", "id": "wave.…" } ],
      "integrity": { "digest": "sha256:…", "chain": "…" }
    }
  ],
  "missingLinks": [ { "type": "TERMINATION", "id": null, "reason": "NOT_RECORDED" } ],
  "nextCursor": null,
  "asOf": "…"
}
```

- 允许的查询键至少一个；全部为空 → `400 AUDIT_QUERY_REQUIRED`。
- 时间范围默认近 7 天、上限 90 天（可配）；导出不走本端点。

---

## 6. BulkRevocation 读模型（P12）

### 6.1 对象与状态

表结构见 `adr-bulk-revoke-draft.md` §5。状态：

```text
DRAFT → PENDING_APPROVAL → (REJECTED | INVALIDATED | EXECUTING)
EXECUTING → PARTIALLY_SUCCEEDED | SUCCEEDED | FAILED
```

### 6.2 读 API

```http
GET /api/v1/sec/bulk-revocations?status=&requesterId=&approvalId=&from=&to=&cursor=&limit=
GET /api/v1/sec/bulk-revocations/{bulkRevocationId}
GET /api/v1/sec/bulk-revocations/{bulkRevocationId}/items?state=&cursor=&limit=
```

权限：`sec.bulk-revocation.read`。

`BulkRevocationDetail`：

```json
{
  "bulkRevocationId": "bkr.…",
  "tenantId": "tenant-a",
  "scope": "GRANTS",
  "status": "EXECUTING",
  "reasonCode": "SECURITY_INCIDENT",
  "reasonText": "……",
  "targetGrantIds": ["agr_001", "agr_002"],
  "orgPositionIds": ["pos.quality.analyst"],
  "impactSnapshot": {
    "capturedAt": "…",
    "resolvedGrantCount": 2,
    "affectedSessionCount": 3,
    "affectedLeaseCount": 4,
    "affectedToolGrantCount": 5,
    "riskLevel": "HIGH",
    "targetDigest": "sha256:…"
  },
  "impactSnapshotDigest": "sha256:…",
  "payloadHash": "sha256:…",
  "approvalId": "apr.…",
  "approvalStatus": "APPROVED",
  "requestedBy": { "principalId": "usr.…", "displayName": "…" },
  "approvedBy": [ { "principalId": "usr.…", "decidedAt": "…" } ],
  "execution": { "startedAt": "…", "finishedAt": null, "batchJobId": "…" },
  "summary": { "total": 2, "revoked": 1, "failed": 0, "skipped": 0, "conflict": 0 },
  "closeCondition": { "allItemsTerminal": false, "sessionsTerminal": false, "compensationAssigned": false },
  "asOf": "…"
}
```

### 6.3 命令端点（P12 需要，随读模型一并定义）

| 端点 | 用途 | 权限 | 幂等 |
|---|---|---|---|
| `POST /api/v1/sec/bulk-revocations/preview` | 影响预览（只读计算，不写库） | `mkt.grant.bulk-revoke.request` | 只读 |
| `POST /api/v1/sec/bulk-revocations` | 创建 + 提交审批（同事务） | `mkt.grant.bulk-revoke.request` | `bulkRevocationId` / `Idempotency-Key` |
| `POST /api/v1/sec/bulk-revocations/{id}/submit` | 草稿提交（若创建分两步） | 同上 | 幂等 |
| `POST /api/v1/sec/bulk-revocations/{id}/retry-failed` | 重试失败且可重试项 | `sec.bulk-revocation.retry` | 逐项 CAS |

`preview` 响应：

```json
{
  "targetGrantIds": ["agr_001", "agr_002"],
  "impactSnapshot": { "...": "同 payload" },
  "impactSnapshotDigest": "sha256:…",
  "warnings": [ { "code": "BULK_TARGET_NOT_ACTIVE", "grantId": "agr_002" } ]
}
```

- 创建时服务端**重新展开并复核** `orgPositionIds` → `targetGrantIds`；与客户端提交不一致 → `409 BULK_TARGET_CHANGED`。
- 执行前再次复核 `impactSnapshotDigest`；不一致 → `409 BULK_IMPACT_CHANGED`，审批 `INVALIDATED`。

### 6.4 错误码

| 代码 | HTTP | 场景 |
|---|---|---|
| `BULK_TARGET_LIMIT_EXCEEDED` | 400 | >500 |
| `BULK_TARGET_EMPTY` | 400 | 两个集合都空 |
| `BULK_TARGET_CHANGED` | 409 | 展开结果与提交不一致 |
| `BULK_IMPACT_CHANGED` | 409 | 执行前快照变化 |
| `BULK_APPROVAL_SOD_VIOLATION` | 403 | 申请人=审批人 |
| `BULK_PARTIAL_FAILURE` | 207/409 | 部分失败（逐项结果） |
| `BULK_NOT_RETRYABLE` | 409 | 无可重试项 |
| `BULK_NOT_FOUND` | 404 | 不存在/跨租户 |

---

## 7. RevocationWave 读模型（P03/P04）

### 7.1 归属与投影原则

- 运行事实（Lease/ToolGrant/epoch/终止/补偿）归 RUN/GW/DSH；SEC 建 `sec_revocation_wave` **只读投影**，`waveId` 由 MKT revoke 回执返回（OQ-SEC-07 建议关闭）。
- SEC **只展示/对账**，不写运行事实；补偿队列归 RUN，SEC 提供只读 + 决策入口。

### 7.2 表（读模型）

```text
sec_revocation_wave
  wave_id             TEXT PK
  tenant_id           TEXT NOT NULL
  trigger             TEXT NOT NULL            -- MANUAL|BULK|POSITION_DISABLED|TENANT_DISABLED|EXPIRED
  grant_id            TEXT
  subscription_id     TEXT
  bulk_revocation_id  TEXT
  epoch_before        BIGINT
  epoch_after         BIGINT
  status              TEXT NOT NULL            -- IN_PROGRESS|COMPLETED|PARTIAL|UNCERTAIN|FAILED
  responsible_modules TEXT[]                   -- MKT|RUN|GW|DSH|SEC
  exception_class     TEXT                     -- NONE|OFFLINE|EVIDENCE_MISSING|PARTIAL|UNCERTAIN|CONFLICT
  risk_level          TEXT
  started_at / completed_at
  close_condition     JSONB
  evidence_ref        TEXT
  as_of               TIMESTAMPTZ
  source_digest       TEXT
```

### 7.3 API

```http
GET /api/v1/sec/revocations?trigger=&status=&responsibility=&exception=&from=&to=&cursor=&limit=
GET /api/v1/sec/revocations/{waveId}
GET /api/v1/sec/revocations/{waveId}/evidence
GET /api/v1/sec/revocations/{waveId}/fencing
POST /api/v1/sec/revocations/{waveId}/retry-termination
```

权限：`sec.revocation.read`；`retry-termination` 需 `sec.revocation.approve` 或 `mkt.grant.revoke`（SEC 确认）。

`RevocationWaveDetail`：

```json
{
  "waveId": "wave.…",
  "tenantId": "tenant-a",
  "trigger": "MANUAL",
  "grantId": "agr.…",
  "status": "PARTIAL",
  "epoch": { "before": 7, "after": 8 },
  "responsibleModules": ["MKT", "RUN", "GW", "DSH"],
  "items": [
    { "objectType": "LEASE", "objectId": "lease.…", "state": "INVALIDATED", "invalidatedAt": "…", "fencingApplied": true, "evidenceRef": "evt.…" },
    { "objectType": "TOOL_GRANT", "objectId": "tg.…", "state": "INVALIDATED", "fencingApplied": true },
    { "objectType": "SESSION", "objectId": "ses.…", "state": "TERMINATED", "isPartial": true, "safePoint": "SP2" }
  ],
  "fencing": { "epochIssued": true, "localPepApplied": true, "inFlightCalls": 1, "offlineMode": false, "evidenceRef": "evt.…" },
  "compensations": [ { "compensationId": "cmp.…", "status": "PENDING", "owner": "RUN" } ],
  "closeCondition": { "receiptsComplete": true, "sessionsTerminal": false, "compensationAssigned": true },
  "exceptionClass": "PARTIAL",
  "asOf": "…"
}
```

规则：

1. `fencing` 字段来自 RUN/GW 回执投影；无证据显示 `UNKNOWN`，不得显示“已应用”。
2. `POST .../retry-termination` 只记录请求，不伪造终态；幂等；返回 202。
3. `POST /api/v1/sec/compensations/{id}/decide`（提案）只做人工决策记录，执行归 RUN；幂等。

### 7.4 错误码

| 代码 | HTTP | 场景 |
|---|---|---|
| `REVOCATION_WAVE_NOT_FOUND` | 404 | 不存在/跨租户 |
| `TERMINATION_NOT_FOUND` / `TERMINATION_CONFLICT` | 404/409 | 会话/批次状态不允许 |
| `FENCING_EPOCH_STALE` | 409 | epoch 落后 |
| `REVOCATION_NOT_IN_PROGRESS` | 409 | 重试终止时状态不允许 |
| `COMPENSATION_NOT_DECIDABLE` | 409 | 补偿已关闭/非人工 |

---

## 8. Key / TrustAnchor / VerifyEvent（P07/P08）

### 8.1 表

```text
sec_key
  key_id              TEXT PK
  tenant_id           TEXT
  purpose             TEXT NOT NULL            -- RELEASE|MANIFEST|LEASE|TOOL_GRANT|READY|ACTIVATION_RECEIPT
  algorithm           TEXT NOT NULL            -- ed25519
  status              TEXT NOT NULL            -- ACTIVE|ROTATING|RETIRED|REVOKE_PENDING|REVOKED
  impl_status         TEXT NOT NULL            -- IMPLEMENTED|PLANNED
  public_key_fingerprint TEXT
  lifecycle           TEXT NOT NULL            -- ROTATION|EMERGENCY
  created_at / rotate_by / retired_at

sec_trust_anchor
  anchor_id           TEXT PK
  key_id              TEXT NOT NULL REFERENCES sec_key(key_id)
  source              TEXT NOT NULL
  fingerprint         TEXT NOT NULL
  status              TEXT NOT NULL            -- TRUSTED|RETIRED|REVOKED|UNKNOWN
  valid_from/to
  overlap_window_seconds INT

sec_verify_event
  event_id            TEXT PK
  type                TEXT NOT NULL            -- MANIFEST|LEASE|TOOL_GRANT|READY|RECEIPT
  key_id              TEXT
  subject_ref         TEXT
  result              TEXT NOT NULL            -- PASS|FAIL|UNKNOWN
  reason              TEXT
  occurred_at         TIMESTAMPTZ
```

### 8.2 API

```http
GET /api/v1/sec/keys?purpose=&status=&implStatus=&cursor=&limit=
GET /api/v1/sec/keys/{keyId}
GET /api/v1/sec/trust-anchors?status=&keyId=&cursor=&limit=
GET /api/v1/sec/verify-events?type=&keyId=&result=&from=&to=&cursor=&limit=
POST /api/v1/sec/keys/{keyId}/rotate      （正常轮换；仅 IMPLEMENTED purpose）
POST /api/v1/sec/keys/{keyId}/revoke      （紧急吊销；NOT RUN，返回 409）
```

权限：读 `sec.key.read`；轮换/吊销 `sec.key.manage`。

`KeyDetail`：

```json
{
  "keyId": "key.rel-2026-11",
  "purpose": "RELEASE",
  "algorithm": "ed25519",
  "status": "ACTIVE",
  "implStatus": "IMPLEMENTED",
  "fingerprint": "sha256:…",
  "createdAt": "…",
  "rotateBy": "2027-05-01T00:00:00Z",
  "lifecycle": "ROTATION",
  "trustChain": {
    "manifests": [ { "id": "rm.…", "keyId": "key.rel-2026-11" } ],
    "leases": [], "toolGrants": [], "readyEvidence": []
  },
  "operationsAllowed": { "rotate": true, "verify": true, "emergencyRevoke": false },
  "asOf": "…"
}
```

规则：

1. **PD 目标态为 5 个 purpose**（RELEASE/MANIFEST/LEASE/TOOL_GRANT/READY）；本契约**提案新增第 6 个 `ACTIVATION_RECEIPT`**（回执签名与 Release/Manifest 密钥分离）。该新增需 SEC 确认；未确认前回执只能用 `SERVICE_IDENTITY` 完整性级别（见 `activation-receipt-contract.md` §4.3），不得复用 Release 密钥。5 个目标 purpose 中仅 Release `impl_status=IMPLEMENTED`；其余 `PLANNED` → 禁用轮换/验签，显示“目标能力，尚未开放”（`409 KEY_PURPOSE_NOT_IMPLEMENTED`）。
2. 轮换：`newPublicKey` + 挑战签名 + `gracePeriodSeconds`（3/7/14 天）+ `expectedRevision`；返回新 `keyId` + `graceUntil`；旧钥 `ROTATING`，窗口后 `RETIRED`。
3. 紧急吊销：**NOT RUN**；端点存在但返回 `409 EMERGENCY_REVOKE_NOT_AVAILABLE`；不得展示为可用。
4. 回执签名 purpose 新增 `ACTIVATION_RECEIPT`（见 `activation-receipt-contract.md` §4.3），与 Release/Manifest 密钥分离。

### 8.3 错误码

| 代码 | HTTP | 场景 |
|---|---|---|
| `KEY_NOT_FOUND` | 404 | 不存在/无权 |
| `KEY_PURPOSE_NOT_IMPLEMENTED` | 409 | 目标 purpose 未实现 |
| `KEY_ROTATE_CONFLICT` | 409 | 并发轮换 |
| `EMERGENCY_REVOKE_NOT_AVAILABLE` | 409 | 紧急吊销 NOT RUN |
| `KEY_REVISION_CONFLICT` | 409 | `expectedRevision` 不符 |

---

## 9. CapabilityProjection（全局）

```http
GET /api/v1/me/capabilities?tenant=&context=console|dsh
```

权限：身份自检（登录态）。

响应：

```json
{
  "principalId": "usr.…",
  "tenantId": "tenant-a",
  "roles": ["role.quality.manager"],
  "orgPositionIds": ["pos.quality.manager"],
  "actions": {
    "sec.approval.read": true,
    "sec.approval.decide": false,
    "mkt.grant.request": true,
    "mkt.pool.manage": false
  },
  "reasons": { "mkt.pool.manage": "ROLE_MISSING" },
  "asOf": "…"
}
```

- **仅供 UI 隐藏/禁用按钮**；不构成授权判定。每个写操作仍由服务端 PEP 校验。
- 前端不得缓存超过登录会话；身份/角色变化后失效。

---

## 10. 页面 → API 矩阵（SEC 12 页）

| 页面 | API | 权限 |
|---|---|---|
| P01 授权管理 | `GET /market/agent-grants?...` | `mkt.grant.read` |
| P02 授权详情 | `GET /market/agent-grants/{id}`（含 chain）、`GET .../revocation-impact` | `mkt.grant.read` |
| M01 单条撤销 | `POST /market/agent-grants/{id}/revoke` | `mkt.grant.revoke` |
| P12 批量撤权 | `POST /sec/bulk-revocations/preview`、`POST /sec/bulk-revocations`、`GET /sec/bulk-revocations/{id}`、`POST .../retry-failed` | `mkt.grant.bulk-revoke.request` / `sec.bulk-revocation.read` / `sec.bulk-revocation.retry` |
| P05 审批中心 | `GET /approvals?...` | `sec.approval.read` |
| P06 审批详情 | `GET /approvals/{id}`、`GET /approvals/{id}/activation-receipt`、`POST /approvals/{id}/decide`、`POST /approvals/{id}/decision-nonce` | `sec.approval.read` / kind 审批权限 |
| P03 撤权联动 | `GET /sec/revocations?...` | `sec.revocation.read` |
| P04 联动详情 | `GET /sec/revocations/{id}`、`.../evidence`、`.../fencing`、`POST .../retry-termination` | `sec.revocation.read` |
| P07 密钥 | `GET /sec/keys`、`GET /sec/trust-anchors`、`GET /sec/verify-events` | `sec.key.read` |
| P08 密钥详情 | `GET /sec/keys/{id}`、`POST /sec/keys/{id}/rotate`（`/revoke` NOT RUN） | `sec.key.read/manage` |
| P09 身份与主体 | `GET /sec/principals`、`GET /sec/principals/{id}`、`POST .../resync` | `sec.principal.read/sync` |
| P10 Action 注册表 | `GET /sec/actions` | `sec.action.read` |
| P11 安全审计关联 | `GET /sec/audit-links`、`GET /sec/audit-events/{id}` | `sec.audit.read` |
| 全局 | `GET /me/capabilities` | 身份自检 |

---

## 11. 权限矩阵（提案，`PROPOSED_NOT_REGISTERED`）

| Action | 风险 | 说明 |
|---|---|---|
| `sec.principal.read` | MEDIUM | P09 列表/详情 |
| `sec.principal.sync` | HIGH | 触发来源重查；限流 + 审计 |
| `sec.action.read` | LOW | P10 只读 |
| `sec.audit.read` | HIGH | P11 关联检索 |
| `sec.audit.export` | HIGH | 导出（OQ-SEC-10 OPEN，不本轮实现） |
| `sec.approval.read` | MEDIUM | P05/P06 |
| `sec.approval.create` | MEDIUM | 领域服务；浏览器不持有 |
| `sec.approval.decide` | HIGH | 按 kind 再分权 |
| `sec.approval.withdraw` | MEDIUM | flag 控制 |
| `sec.revocation.read` | MEDIUM | P03/P04 |
| `sec.revocation.approve` | HIGH | 批量撤权审批 |
| `sec.bulk-revocation.read` | MEDIUM | P12 |
| `sec.bulk-revocation.retry` | HIGH | 失败项重试 |
| `sec.key.read` | MEDIUM | P07/P08 |
| `sec.key.manage` | HIGH | 轮换/吊销 |

> 所有 Action 在 SEC 注册表登记前为 `PROPOSED_NOT_REGISTERED`；不得用于生产决策。

---

## 12. 建表/迁移顺序（引用）

| 表 | 阶段 | 契约 |
|---|---|---|
| `sec_principal` 等 4 表 | M7 | 本文 §2 |
| `sec_action_registry` / `sec_approval_kind` | M1 | 本文 §4、`adr-bulk-revoke-draft.md` §4 |
| `sec_audit_event` / `sec_audit_link` | M5 | 本文 §5 |
| `sec_bulk_revocation` / `_item` | M8 | 本文 §6、`adr-bulk-revoke-draft.md` §5 |
| `sec_revocation_wave` | M8 | 本文 §7 |
| `sec_key` / `sec_trust_anchor` / `sec_verify_event` | M9 | 本文 §8 |

完整顺序见 `approval-migration-order.md` §2/§5。

---

## 13. NOT RUN / 未执行

- 未创建任何表/API；未实现读模型/聚合/同步/审计检索；未修改 SEC 注册表、生产代码、PD 文件。
- 未运行 Principal 同步、Action 查询、审计关联、批量撤权、wave 对账、密钥轮换/吊销；未做 E1/E2/E3。
- OQ-SEC-10（审计导出/保留）保持 OPEN；OQ-SEC-07/14/15 按 `joint-check-rework-task.md` §3 处置建议，仍需 SEC/Human 确认。
- 未 commit / push；未伪造 Human 确认。

---

## 勘误注（TC-P1-IMPL-ARC-02，2026-11-14 追加）

- 来源：TC-P1-IMPL-ARC-02（Manager 2026-11-14 10:26 下发）；架构评审依据 `/workspace/impl-sec01/arc-review-sec01.md`（box，sha256 `73e72f786d232bb2047d227519748964d1bc6a58b44d1d2b36b5bab09c5811d8`）。
- 本节为追加勘误注，不改原行；原行保留作历史，阅读与实施以本节为准。不构成 ACCEPTED/FROZEN，也不代替任何 li 勾选。
- 决定来源：Manager 裁定（2026-11-14 10:26，TC-P1-IMPL-ARC-02 转述）（评审 Q-08 第 1 条）。
- 本文件 :382、:419、:422 示例中的 `agr_001`、`agr_002` 一律读作 `agr.<ulid>` 形态（如 `agr.01J...`）。Grant ID 前缀以 `sec-approval-api-contract.md:265`、`approvals-schema-migration.md:237`、`../usage-grant-contract.md:41` 为准，只认 `agr.`。
