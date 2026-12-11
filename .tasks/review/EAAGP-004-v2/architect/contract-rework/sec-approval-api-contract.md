# SEC 审批 API 契约（创建 / 列表 / 详情 / 决策 / 撤回 / nonce）

- 文档状态：`proposed`（EAAGP-004-v2 P0 契约返工；**未经 Human/Manager 审批，不构成实施授权**）
- 日期：2026-11-12（契约返工轮）
- 主责：Architect Agent；流程负责人：Manager Agent；审批语义与注册表由 SEC 落地
- 返工来源：`joint-check-rework-task.md` P0-2；`joint-check-sec-flt.md` §1.4、§1.6 SEC-JC-02/04/07/08/09、§9.2 FIX-04、§11.2 第 2 条
- 上游：`docs/adr/0011-market-install-retirement.md`、`adr-bulk-revoke-draft.md`、`usage-grant-contract.md` §5、`automation-subscription-contract.md` §5、`pd-sec/06` §1/§2.2/§3、`pd-sec/12` §2.3/§2.4/§4
- 配套：`approvals-schema-migration.md`（字段/枚举）、`approval-migration-order.md`（Migration 顺序）、`activation-receipt-contract.md`（回执）、`grant-subscription-state-machine.md`（业务状态机）、`sec-read-models.md`（读模型）
- 效力：只定义 API 与规则；**不修改** `governance/src/v1.ts`、`approvals.ts`、Migration、SEC 注册表、PD 文件。

---

## 0. 结论摘要

| 现状问题（已核实） | 本契约的处理 |
|---|---|
| 只有 `GET /api/v1/approvals` 与 `POST /api/v1/approvals/:id/decide`，**无创建 API**（`governance/src/v1.ts` L357–369） | 新增 `POST /api/v1/approvals`，并定义领域服务进程内调用约定 |
| decide 只更新状态，不校验 kind / payloadHash / expiry / SoD / nonce；且先插 decision 再更新 status，无事务 | 定义严格校验顺序 + 单事务 + CAS |
| 两层状态混用（审批决策 vs 业务生效） | 显式拆分 `approval.status` 与 `activationState`（见 §3、`grant-subscription-state-machine.md`） |
| 三套枚举冲突（`approve/reject`、`approved/rejected`、PD 的 `APPROVED/REJECTED`、DB 小写） | 统一对外 `APPROVE/REJECT`；输入兼容旧值；DB 统一大写（见 `approvals-schema-migration.md`） |
| `market-listing-review` 无 canonical schema | 定义 `eaagp.listing-review-proposal/v1`（§4.1） |
| 批量 kind 无 payload/SoD/影响快照 | 定义 `eaagp.bulk-revoke-proposal/v1`（`adr-bulk-revoke-draft.md` §3）+ 本契约创建/决策规则 |

**明确不做**：本契约不实现审批流引擎、不引入 BPMN、不做多级串行审批（除批量租户级“两名不同审批人”外）。

---

## 1. 权威与边界

| 事实 | 权威 | 说明 |
|---|---|---|
| Approval / Decision / nonce / payloadHash 校验 | **SEC** | 审批事实唯一权威；MKT 不写 `approvals` 表 |
| Grant / Subscription / Listing 业务状态 | **MKT** | SEC 只投影 `activationState` 与回执，不判定“已生效” |
| 批量撤权申请/执行编排 | **SEC**（本契约建议） | 逐 Grant 命令由 MKT 执行，见 `adr-bulk-revoke-draft.md` §2 决策 5 |
| Action / kind 注册 | **SEC** | MKT/FLT 只提案 |
| 回执 | MKT 生产、SEC 只读投影 | 见 `activation-receipt-contract.md` |

**前缀边界**（联合校验 X-03）：

- 审批：`/api/v1/approvals/*`（沿用现状路径，不加 `/sec` 前缀，避免破坏既有调用方）。
- SEC 其他读模型：`/api/v1/sec/*`。
- 业务域：`/api/v1/market/*`。
- 同一对象只允许一个权威前缀；`/sec/approvals` 不另行提供（可作为二期别名，MVP 不做）。

---

## 2. 通用约定

1. **响应包络**：成功直接返回对象；错误统一 `{ "error": { "code", "message", "requestId", "details?" } }`。
2. **列表**：`{ "items": [...], "nextCursor": "..." | null }`；`limit` 默认 50、上限 200；游标对 `(createdAt, approvalId)` 稳定排序。
3. **时间**：服务端时钟为权威；所有时间为 ISO-8601 UTC；`expiresAt` 是**决策截止时间**，不是激活截止时间。
4. **canonical JSON**：复用 `governance/src/compiler.ts::canonicalJson`（键排序、无空白、UTF-8、数字规范化）；禁止 `JSON.stringify` 直接哈希。
5. **digest**：`sha256:` 前缀 + 小写十六进制。
6. **幂等键**：写操作支持 `Idempotency-Key` 头；`(tenantId, idempotencyKey)` 唯一。审批创建另有业务唯一键 `(tenantId, kind, subjectRef, payloadHash)`。
7. **租户隔离**：跨租户对象统一 `404`，不泄露存在性；列表按调用者租户过滤，`tenantId` 参数只能收窄。
8. **权限**：每个端点声明 Action；创建者必须是已注册的**领域服务身份**（`svc.mkt`/`svc.sec`）或具备 `sec.approval.create` 的管理员服务账号。浏览器不得直连创建 API。
9. **不可变性**：`payload`、`kind`、`subjectRef`、`payloadHash` 在创建后不可修改；任何变化必须新建审批（旧审批 `INVALIDATED`）。
10. **大小限制**：`payload` ≤256 KiB；`targetGrantIds` ≤500（批量）。

---

## 3. 审批生命周期（两层状态）

### 3.1 `approval.status`（审批决策状态）

| 值 | 进入 | 可执行 | 退出 | 业务对象 |
|---|---|---|---|---|
| `PENDING` | 创建成功（注册表 `REGISTERED`） | 决策 / 撤回 / 过期扫描 | `APPROVED` / `REJECTED` / `EXPIRED` / `INVALIDATED` / `WITHDRAWN` | `DRAFT` 或 `PENDING_APPROVAL` |
| `APPROVED` | 决策通过（满足审批人数） | 等待激活 / 查询回执 / 重试激活 | 保持（`activationState` 变化） | 见 §10 |
| `REJECTED` | 决策驳回 | 只读 | 终态 | `REJECTED` |
| `EXPIRED` | 超过 `expiresAt`（惰性 + 扫描） | 只读 | 终态 | 回 `DRAFT`（需新审批） |
| `INVALIDATED` | payload/target/版本变化、撤销优先、激活前参数变化 | 只读 | 终态 | 回 `DRAFT` 或重新提交 |
| `WITHDRAWN` | 申请人撤回（flag） | 只读 | 终态 | 回 `DRAFT` |

### 3.2 `activationState`（审批通过后的跨模块生效状态）

| 值 | 含义 | 允许的 kind | 后续 |
|---|---|---|---|
| `N/A` | 不做跨模块激活，或激活流程尚未开始（审批未通过） | 所有 kind 在审批通过前；`market-grant-bulk-revoke`；历史 `market-install`/`TOOL_ACTION` | 需要激活的 kind 在审批通过后必须转 `ACTIVATION_PENDING`；批量/历史保持 `N/A` |
| `ACTIVATION_PENDING` | 审批已通过，等待 MKT 激活/回执 | grant / subscribe / listing-review | `ACTIVE` / `ACTIVATION_FAILED` / `RECEIPT_LOST` / `PARAM_CHANGED` |
| `ACTIVE` | MKT 回执成功且业务对象已生效 | 同上 | 事实态；后续撤销是另一条链 |
| `ACTIVATION_FAILED` | MKT 明确失败 | 同上 | 可重试；参数变化则重新审批 |
| `RECEIPT_LOST` | 超过 `activationDeadline` 未收到回执（服务端判定） | 同上 | 幂等查询；查到后转 ACTIVE/FAILED；**不是成功** |
| `PARAM_CHANGED` | 激活前参数变化 | 同上 | 旧审批 `INVALIDATED`；重新提交 |

**关键约束**：

1. `ACTIVATION_PENDING/FAILED/RECEIPT_LOST` ⇒ `status=APPROVED`。
2. `status=PENDING`（审批未决）⇒ `activationState=N/A`（激活未开始）。
3. `PARAM_CHANGED` ⇒ `status=INVALIDATED` 且业务对象回 `DRAFT`。
4. `RECEIPT_LOST` 只能由服务端按 `activationDeadline`（默认 60s，可配）判定；**前端计时器不得判定 LOST**（联合校验 ACT-JC-04）。
5. `APPROVED` 后不可再次决策；只允许“查询回执 / 重试激活 / 参数变化后重新审批”。

### 3.3 状态图

```mermaid
stateDiagram-v2
  [*] --> PENDING: create (REGISTERED kind)
  PENDING --> APPROVED: decide APPROVE (SoD/nonce/hash/expiry ok)
  PENDING --> REJECTED: decide REJECT
  PENDING --> EXPIRED: expiresAt passed
  PENDING --> INVALIDATED: payload/target changed
  PENDING --> WITHDRAWN: requester withdraw (flag)
  APPROVED --> APPROVED: activationState = ACTIVATION_PENDING / ACTIVE / ACTIVATION_FAILED / RECEIPT_LOST
  APPROVED --> INVALIDATED: PARAM_CHANGED (before activation)
  INVALIDATED --> [*]
  REJECTED --> [*]
  EXPIRED --> [*]
  WITHDRAWN --> [*]
```

> `APPROVED` 不是终态；终态是 `REJECTED/EXPIRED/INVALIDATED/WITHDRAWN` 与“激活完成后的 APPROVED+ACTIVE”组合。

---

## 4. kind 注册与 canonical payload

### 4.1 `market-listing-review` — `eaagp.listing-review-proposal/v1`（**新增定义**，补 SEC-JC-04）

```json
{
  "schemaVersion": "eaagp.listing-review-proposal/v1",
  "tenantId": "tenant-a",
  "listingId": "lst_001",
  "revisionNo": 1,
  "revisionDigest": "sha256:...",
  "source": {
    "rolePackageId": "rpkg_001",
    "packageDigest": "sha256:...",
    "releaseId": "rel_001",
    "releaseContentDigest": "sha256:...",
    "evaluationRunId": "evr_001",
    "evaluationDigest": "sha256:...",
    "evaluationStatus": "PASSED"
  },
  "capabilityManifestDigest": "sha256:...",
  "riskProfileDigest": "sha256:...",
  "dataScopes": ["QMS-READ"],
  "visibility": "TENANT | ORG_POSITION | PUBLIC",
  "purpose": "质量异常分析上架",
  "submittedAt": "2026-11-12T08:00:00Z",
  "requestId": "req_..."
}
```

规则：

- `evaluationStatus` 必须 `PASSED` 且评估结果 `CURRENT`（未过期）；否则创建时 `409 LISTING_EVALUATION_NOT_CURRENT`。
- `revisionDigest` 由 MKT 生成并冻结；SEC 不重新计算 listing 内容，只校验 digest 与 payload 一致。
- 决策权限 `mkt.listing.review`；申请人（发布方）不得自审。

### 4.2 `market-agent-grant` — `eaagp.grant-proposal/v1`

字段沿用 `usage-grant-contract.md` §5.1：

```text
{ schemaVersion, tenantId, subject{type,orgPositionIds,orgPositionDigest},
  listingId, revisionNo, revisionDigest,
  rolePackageId, packageDigest, releaseId, releaseContentDigest,
  evaluationRunId, evaluationDigest,
  allowedCapabilities{skills,tools,contexts,dataScopes}, capabilityDigest,
  environmentConstraints{...}, purpose, expiresAt }
```

规则：

- 能力必须 ⊆ revision 的 `capabilityManifest`；越界 `409 GRANT_CAPABILITY_NOT_IN_REVISION`。
- `revisionNo` 必须为 `PUBLISHED` 且非 latest；否则 `409 GRANT_VERSION_NOT_PUBLISHED`。
- 审批通过后**不直接 ACTIVE**，进入 `ACTIVATION_PENDING`（见 §10 与状态机契约）。

### 4.3 `market-automation-subscribe` — `eaagp.subscription-proposal/v1`

字段沿用 `automation-subscription-contract.md` §5：

```text
{ schemaVersion, tenantId, listing, source, trigger, taskTemplate, templateDigest,
  poolSelector, dispatchPolicy, quotas, outputTarget, failurePolicy, reviewPolicy }
```

规则：

- `templateDigest` 覆盖 inputMapping/instructions/outputSchemaRef/contextPolicy/modelProfile/dataScopes/purpose。
- `poolSelector.poolId` 是软引用（FLT 拥有池），SEC 只校验非空与格式，不校验池是否存在（由 MKT 激活时校验，失败 → `ACTIVATION_FAILED`）。
- 审批通过后进入 `ACTIVATION_PENDING`。

### 4.4 `market-grant-bulk-revoke` — `eaagp.bulk-revoke-proposal/v1`

完整 schema 与规则见 `adr-bulk-revoke-draft.md` §3；本契约只强调：

- `targetGrantIds` 是**服务端展开后的最终集合**（排序去重）。
- `payloadHash` 必须覆盖 `impactSnapshot` 与 `impactSnapshotDigest`。
- 决策后 `activationState=N/A`；执行状态由 `sec_bulk_revocation.status` 承载。

### 4.5 payloadHash 责任与算法

| 责任方 | 动作 |
|---|---|
| 领域服务（MKT/SEC） | 用 `canonicalJson` 计算 `payloadHash`；作为创建请求的 `payloadHash` |
| SEC 创建时 | 复算 `payloadHash`；不一致 → `400 APPROVAL_PAYLOAD_HASH_MISMATCH`，拒绝创建 |
| SEC 决策时 | 复算得到 `payloadHashCurrent`；写 `payload_hash_result=MATCH/MISMATCH/UNKNOWN` |
| 前端 | **只展示**；可回传 `expectedPayloadHash` 做并发校验；不得作为权威 |

**hash 排除字段**：`payloadHash`、`signature`、`submittedAt`、`requestId`（这些字段存在也不参与哈希）。

**字符串规范化**：Unicode NFC；数组保持语义顺序（集合字段由 schema 规定先排序）；`null` 与缺失字段视为不同（禁止省略可选字段后哈希）。

---

## 5. 创建审批

### 5.1 端点

```http
POST /api/v1/approvals
```

请求头（建议）：`Idempotency-Key: grant-submit:agr_001:1`、`X-Request-Id`。

请求体：

```json
{
  "kind": "market-agent-grant",
  "tenantId": "tenant-a",
  "subjectType": "USAGE_GRANT",
  "subjectRef": "agr_001",
  "payload": { "...": "canonical proposal" },
  "payloadHash": "sha256:...",
  "policyVersion": "pol_20261112",
  "expiresAt": "2026-11-13T08:00:00Z",
  "idempotencyKey": "grant-submit:agr_001:1",
  "requester": { "principalId": "usr.……" }
}
```

- `kind` 由服务端校验；`subjectType` 必须与注册表一致，否则 `400 APPROVAL_SUBJECT_INVALID`。
- `requester` 字段**不接受客户端自报**：服务端从身份上下文生成；请求体中的 `requester` 只能作为断言，与上下文不一致 → `403 AUTHZ_DENIED`。
- `idempotencyKey` 可由 body 或头提供，二者不一致 → `400 IDEMPOTENCY_KEY_CONFLICT`。

响应 `201`：

```json
{
  "approvalId": "apr.01J...",
  "kind": "market-agent-grant",
  "status": "PENDING",
  "payloadHash": "sha256:...",
  "payloadHashExpected": "sha256:...",
  "expiresAt": "2026-11-13T08:00:00Z",
  "createdAt": "2026-11-12T08:00:00Z"
}
```

幂等重放返回 `200` + 同一 `approvalId`（响应体相同，`Idempotent-Replay: true` 头）。

### 5.2 规则

1. **kind 校验**：查 `sec_approval_kind`（或注册表等价表）。
   - `REGISTERED` → 允许创建。
   - `PROPOSED_NOT_REGISTERED` → `403 ACTION_NOT_REGISTERED`（设计/灰度环境可通过 feature flag `sec.approval.allowProposed` 放开，但**不得用于生产决策**）。
   - `DEPRECATED`（`market-install`）→ `409 APPROVAL_KIND_DEPRECATED`。
   - 未知 → `400 APPROVAL_KIND_UNKNOWN`。
2. **payloadHash 复算**：服务端重算；不一致 → `400 APPROVAL_PAYLOAD_HASH_MISMATCH`。
3. **时效**：`expiresAt > now + clockSkew(≤60s)`；已过期 → `409 APPROVAL_EXPIRED_WINDOW`。缺失 `expiresAt`：使用 kind 默认窗口（建议 24h），并在响应回填。
4. **主体**：`subjectRef` 非空且符合 kind 前缀（`agr.`/`sub.`/`lst_`/`bkr.`）；批量必须传 `BULK_REVOCATION`。
5. **幂等**：
   - 唯一键 `(tenantId, kind, subjectRef, payloadHash)`。
   - 同键同载荷 → 返回首个 `approvalId`（200）。
   - 同键异载荷 → `409 IDEMPOTENT_CONFLICT`。
   - 同 `Idempotency-Key` 不同请求体 → `409 IDEMPOTENT_CONFLICT`。
6. **权限**：`sec.approval.create` 或对应 `mkt.*.request`；普通用户 token → `403 AUTHZ_DENIED`。
7. **审计**：写 `APPROVAL_CREATED`（含 kind/subjectRef/payloadHash/policyVersion/requester）。
8. **outbox**：与审批行同事务写 `approval.created.v1` 事件（供 P05 待办、通知）。

### 5.3 事务边界（关键）

**同库（MVP，推荐）**：

```text
MKT 事务 T:
  INSERT market_grant(status=DRAFT/PENDING_APPROVAL, ...)         -- MKT 表
  SEC createApproval(tx, input)  // 进程内函数，使用同一 PG 连接/事务
  INSERT outbox_events(...)
COMMIT
```

- SEC 暴露进程内 `createApproval(tx, input): Promise<{approvalId,status}>`；**不通过 HTTP 自调用**，避免分布式事务。
- 禁止“先建 Grant、后调 HTTP 创建审批”（会产生悬挂）。
- 若未来拆服务：改为 **outbox + `Idempotency-Key` + 补偿**；Grant 先 `DRAFT`，审批创建成功后置 `PENDING_APPROVAL`；禁止跨库两阶段提交。

**批量（SEC 自身事务）**：`sec_bulk_revocation` + `approvals` + `approval_decisions`(无) + outbox 同事务。

### 5.4 创建错误码

| 代码 | HTTP | 场景 |
|---|---|---|
| `APPROVAL_KIND_UNKNOWN` | 400 | 未注册 kind |
| `APPROVAL_KIND_DEPRECATED` | 409 | `market-install` |
| `ACTION_NOT_REGISTERED` | 403 | `PROPOSED_NOT_REGISTERED` |
| `APPROVAL_SUBJECT_INVALID` | 400 | subjectType/ref 不匹配 |
| `APPROVAL_PAYLOAD_HASH_MISMATCH` | 400 | 服务端复算不一致 |
| `APPROVAL_PAYLOAD_TOO_LARGE` | 413 | >256 KiB |
| `APPROVAL_EXPIRES_INVALID` / `APPROVAL_EXPIRED_WINDOW` | 400/409 | 时效非法/已过期 |
| `APPROVAL_DUPLICATE` | 409 | 同键同载荷但存在未决审批（可作为 200 返回首个，二选一，需固定语义） |
| `IDEMPOTENT_CONFLICT` | 409 | 同键异载荷 |
| `AUTHZ_DENIED` | 403 | 非服务身份/无权限 |

> 语义固定：**同键同载荷统一返回 200 + 首个审批**；`APPROVAL_DUPLICATE` 不用于该场景。

---

## 6. 列表与详情

### 6.1 列表

```http
GET /api/v1/approvals?kind=&status=&tenantId=&subjectRef=&requesterId=&activationState=&from=&to=&q=&cursor=&limit=
```

- 权限：`sec.approval.read`。
- 筛选：`kind` 可多值（逗号分隔）；`status` 可多值；`q` 仅匹配 `approvalId/subjectRef`（不搜 payload 明文）。
- 返回 `{items, nextCursor}`；`items` 为 `ApprovalSummary`（不含完整 payload）。
- 现状 `GET /api/v1/approvals` 无筛选/分页 → **EXTEND**。

`ApprovalSummary`：

```json
{
  "approvalId": "apr....",
  "tenantId": "tenant-a",
  "kind": "market-agent-grant",
  "subjectType": "USAGE_GRANT",
  "subjectRef": "agr_001",
  "status": "PENDING",
  "activationState": "N/A",
  "requester": { "principalId": "usr.…", "displayName": "…" },
  "payloadHashExpected": "sha256:…",
  "riskLevel": "MEDIUM",
  "expiresAt": "2026-11-13T08:00:00Z",
  "createdAt": "2026-11-12T08:00:00Z",
  "decidedAt": null
}
```

### 6.2 详情

```http
GET /api/v1/approvals/{approvalId}
```

`ApprovalDetail`：

```json
{
  "approvalId": "apr....",
  "tenantId": "tenant-a",
  "kind": "market-agent-grant",
  "subjectType": "USAGE_GRANT",
  "subjectRef": "agr_001",
  "requester": { "principalId": "usr.…", "displayName": "…", "orgPositionIds": ["pos.…"] },
  "payload": { "...": "canonical proposal" },
  "payloadHashExpected": "sha256:…",
  "payloadHashCurrent": "sha256:…",
  "payloadHashResult": "MATCH",
  "policyVersion": "pol_20261112",
  "status": "PENDING",
  "activationState": "N/A",
  "requiredApproverCount": 1,
  "decisions": [
    { "decisionId": "ad.…", "approverId": "usr.…", "decision": "APPROVE", "reason": "…", "decidedAt": "…" }
  ],
  "expiresAt": "2026-11-13T08:00:00Z",
  "decidedAt": null,
  "activationReceipt": null,
  "riskChange": { "before": "MEDIUM", "after": "HIGH" },
  "diff": { "...": "服务端生成的前后差异" },
  "capabilities": { "canDecide": true, "canWithdraw": false, "requiresNonce": true },
  "auditRefs": ["evt_…"]
}
```

规则：

- `payloadHashCurrent` 在详情读取时复算并缓存（TTL 30s）；决策时强制重算。
- `diff`/`riskChange` 服务端生成；前端不推断。
- `capabilities` 由服务端按调用者权限 + 状态 + SoD 计算；前端仅用于禁用按钮，**不得作为授权依据**。
- 租户隔离：非本租户 → `404 APPROVAL_NOT_FOUND`。
- `GET` 不改变状态；不因读取触发 EXPIRED（惰性过期在**写操作**与**列表查询**时处理，见 §6.3）。

### 6.3 惰性过期与扫描

- 详情读取：若 `status=PENDING && expiresAt<=now`，在同一事务内 CAS 置 `EXPIRED` 并写审计；响应返回 `EXPIRED`。
- 列表：同上批量处理（`UPDATE ... WHERE status='PENDING' AND expires_at<=now`），每租户每分钟最多一次。
- 独立 sweeper 每 60s 扫描一次；过期不发送“已通过”通知。

---

## 7. 决策

### 7.1 端点

```http
POST /api/v1/approvals/{approvalId}/decide
```

请求：

```json
{
  "decision": "APPROVE",
  "expectedPayloadHash": "sha256:...",
  "nonce": "n_...",
  "reason": "…"
}
```

- `decision` 接受 `APPROVE/REJECT`；兼容旧值 `approve/reject`、`approved/rejected`（适配层映射，一个发布周期后移除）。
- `expectedPayloadHash` **必填**；缺失 → `400 APPROVAL_PAYLOAD_HASH_REQUIRED`。
- `nonce` **必填**（`PENDING` 决策）；缺失 → `400 APPROVAL_NONCE_REQUIRED`。
- `reason`：`REJECT` 必填（≥4 字符）；`APPROVE` 可选。

响应 `200`：

```json
{
  "approvalId": "apr....",
  "status": "APPROVED",
  "decision": "APPROVE",
  "decidedAt": "2026-11-12T08:00:05Z",
  "activationState": "ACTIVATION_PENDING",
  "effect": {
    "kind": "market-agent-grant",
    "subjectRef": "agr_001",
    "next": "ACTIVATION_PENDING",
    "activationReceiptId": "act.…"
  }
}
```

### 7.2 校验顺序（固定，先失败先返回）

```text
1  认证与租户：调用者身份有效、tenant 匹配
2  权限：kind → decision_action（如 mkt.grant.approve / sec.revocation.approve）
3  读取审批（FOR UPDATE）；不存在/跨租户 → 404 APPROVAL_NOT_FOUND
4  状态 CAS：status 必须 PENDING
     - APPROVED/REJECTED/EXPIRED/INVALIDATED/WITHDRAWN → 409 APPROVAL_NOT_PENDING
     - 已由同一 nonce 决策过 → 返回首次结果（200，幂等）
5  时效：now > expiresAt → 事务内置 EXPIRED + 409 APPROVAL_EXPIRED
6  职责分离：requester.principalId == approver.principalId → 403 APPROVAL_SOD_VIOLATION
     - 批量/TENANT：已批准人数（distinct approver）不足 → 继续走“部分批准”分支，不置 APPROVED
7  nonce：hash 存在、未消费、未过期、绑定 approvalId → 否则 409 APPROVAL_NONCE_INVALID/EXPIRED/CONSUMED
8  payloadHash：复算 payloadHashCurrent
     - expectedPayloadHash 缺失 → 400
     - expected != current → 409 APPROVAL_PAYLOAD_MISMATCH（grant 用 GRANT_APPROVAL_PAYLOAD_MISMATCH）
       → 审批 INVALIDATED；业务对象回 DRAFT；写审计；返回
9  写入：approval_decisions + (满足人数? status=APPROVED : 保持 PENDING) + nonce consumed + decided_at
10 激活移交：按 kind 设置 activationState / 创建批量执行任务 / 触发 Listing 发布
11 outbox：approval.decided.v1 / approval.activated.v1
```

**事务边界**：步骤 3–11 在同一事务；步骤 10 只写**本域**状态与 outbox，跨域副作用由事件驱动。

### 7.3 两名审批人（批量租户级）

- `approvals.required_approver_count`（默认 1；`scope=TENANT` 的 bulk 为 2）。
- 第 1 名 `APPROVE`：写 decision，`status` 保持 `PENDING`，`approval_round=1`；返回 `200 {status:"PENDING", approvalsReceived:1, required:2}`。
- 第 2 名（不同 principal）`APPROVE`：置 `APPROVED`。
- 任一名 `REJECT`：立即 `REJECTED`（不可被后续 APPROVE 覆盖）。
- 同一审批人重复 `APPROVE`：幂等返回首次，不计数。

### 7.4 决策错误码

| 代码 | HTTP | 场景 |
|---|---|---|
| `APPROVAL_NOT_FOUND` | 404 | 不存在/跨租户 |
| `APPROVAL_NOT_PENDING` | 409 | 非 PENDING |
| `APPROVAL_ALREADY_DECIDED` | 409 | 同一审批人已决策且 nonce 不同 |
| `APPROVAL_EXPIRED` | 409 | 已过期 |
| `APPROVAL_SOD_VIOLATION` / `BULK_APPROVAL_SOD_VIOLATION` | 403 | 申请人=审批人 |
| `APPROVAL_NONCE_REQUIRED` / `APPROVAL_NONCE_INVALID` / `APPROVAL_NONCE_EXPIRED` / `APPROVAL_NONCE_CONSUMED` | 400/409 | nonce |
| `APPROVAL_PAYLOAD_HASH_REQUIRED` | 400 | 缺 expectedPayloadHash |
| `APPROVAL_PAYLOAD_MISMATCH` / `GRANT_APPROVAL_PAYLOAD_MISMATCH` | 409 | hash 不一致（后者兼容 Grant 既有错误码） |
| `APPROVAL_KIND_CHANGED` | 409 | payload 中 kind 与审批 kind 不一致 |
| `ACTION_NOT_REGISTERED` | 403 | 决策 Action 未注册 |

---

## 8. 撤回

```http
POST /api/v1/approvals/{approvalId}/withdraw
```

- 仅 `PENDING`；仅申请人/其服务身份；`403 AUTHZ_DENIED` 否则。
- 置 `WITHDRAWN`，业务对象回 `DRAFT`；写审计 `APPROVAL_WITHDRAWN`。
- feature flag `sec.approval.withdraw` 默认 **off**（MVP）。
  - flag off 时端点返回 `409 APPROVAL_WITHDRAWAL_DISABLED`；UI 不得暗示可撤回，只能“参数变更 → 新建审批，旧审批 INVALIDATED”。
  - flag on 时需 Human/SEC 确认撤回是否影响审计连续性。

---

## 9. nonce 管理

### 9.1 下发

```http
POST /api/v1/approvals/{approvalId}/decision-nonce
```

- 权限：`sec.approval.decide`（或 kind 对应审批权限）+ 非申请人。
- 响应：`{ "nonce": "n_...", "expiresAt": "...", "approvalId": "..." }`。
- nonce = 32B CSPRNG base64url；服务端只存 `sha256(nonce)`；TTL = `min(expiresAt, now+5min)`。
- 同一 `(approvalId, approver)` 允许并存 ≤3 个未消费 nonce；超出淘汰最旧。
- 详情 `GET` 不隐式下发 nonce（避免前端把展示当成授权）；若产品要求“详情内联 nonce”，只在 `capabilities.canDecide=true` 时返回，并记录 `nonce_issued` 审计。

### 9.2 消费

- 决策事务内：`UPDATE approval_nonce SET consumed_at=now() WHERE approval_id=$1 AND nonce_hash=$2 AND consumed_at IS NULL`；影响行数=0 → `APPROVAL_NONCE_CONSUMED`（若已有同 approvalId 的 decision，则返回首次结果）。
- `(approval_id, nonce_hash)` 唯一。
- nonce 不存明文；日志/审计不打印 nonce。

> `approval_nonce` 可并入 `approvals.nonce_hash`（单 nonce）或独立表（多 nonce）。**推荐独立表** `approval_nonce`，因为多审批人/重发需要多条；`approvals.nonce_hash` 仅保留“当前有效 nonce”冗余（可选）。

---

## 10. 决策后的跨域效果

| kind | approval.status | activationState | 立即动作 | 回执/后续 |
|---|---|---|---|---|
| `market-listing-review` | `APPROVED` | `ACTIVATION_PENDING` | MKT 事件 `market.listing.publish-requested.v1` | MKT 发布 Listing → 回执 `subjectType=LISTING`；成功 `ACTIVE`，失败 `ACTIVATION_FAILED` |
| `market-agent-grant` | `APPROVED` | `ACTIVATION_PENDING` | MKT 校验固定版本/能力/环境 → 激活 Grant | 回执 `subjectType=USAGE_GRANT`；成功 Grant → `ACTIVE` |
| `market-automation-subscribe` | `APPROVED` | `ACTIVATION_PENDING` | MKT 生成不可变 revision 快照 → 激活订阅 | 回执 `subjectType=AUTOMATION_SUBSCRIPTION`；成功订阅 → `ACTIVE` |
| `market-grant-bulk-revoke` | `APPROVED` | `N/A` | SEC 创建批量执行任务，`sec_bulk_revocation.status=EXECUTING` | 逐项 `BulkRevocationItem` + wave；无 ActivationReceipt |

**硬约束**：任何 kind 都不得在决策事务内直接把业务对象置 `ACTIVE`；`ACTIVE` 只能由回执消费者在验证回执后写入（见 `activation-receipt-contract.md`、`grant-subscription-state-machine.md`）。

---

## 11. 并发与幂等汇总

| 动作 | 幂等键 | 并发控制 | 重放语义 |
|---|---|---|---|
| 创建 | `(tenantId, kind, subjectRef, payloadHash)` + `Idempotency-Key` | 唯一约束 | 同键同载荷 → 200 首个；异载荷 → 409 |
| 决策 | `(approvalId, nonceHash)` | `SELECT ... FOR UPDATE` + status CAS | 同 nonce → 200 首次结果；不同 nonce 且已决 → 409 |
| 撤回 | `(approvalId, approver)` | status CAS | 重复 → 200 首次 |
| 过期 | `approvalId` | `UPDATE ... WHERE status='PENDING'` | 幂等 |
| 激活移交 | `(approvalId, payloadHash)` | 回执唯一键 | 不重复激活 |
| 批量执行 | `bulkRevocationId` | 状态 CAS + 逐项 CAS | 部分失败不回滚 |

**审批与撤销并发**：撤销优先（安全侧）。若 Grant 已被撤销，审批方决策通过 → 激活时 MKT 返回 `409 GRANT_CONCURRENT_STATE`，审批 `activationState=ACTIVATION_FAILED`（`failureCode=GRANT_CONCURRENT_STATE`），不得把已撤销对象改回 ACTIVE。

---

## 12. 审计事件

| 事件 | 关键字段 |
|---|---|
| `APPROVAL_CREATED` | approvalId、kind、subjectRef、payloadHash、policyVersion、requester、tenant、requestId |
| `APPROVAL_NONCE_ISSUED` | approvalId、approverId、expiresAt（不记 nonce 明文） |
| `APPROVAL_DECIDED` | approvalId、decision、approverId、decidedAt、SoD 结果、payloadHashResult |
| `APPROVAL_PARTIALLY_APPROVED` | approvalId、approvalsReceived、requiredApproverCount |
| `APPROVAL_WITHDRAWN` | approvalId、actor、reason |
| `APPROVAL_EXPIRED` / `APPROVAL_INVALIDATED` | approvalId、reason、before/after |
| `APPROVAL_ACTIVATION_PENDING` / `ACTIVE` / `FAILED` / `RECEIPT_LOST` | approvalId、receiptId、mktStatus、failureCode |

审计表设计见 `sec-read-models.md` §4（`sec_audit_event` / `sec_audit_link`）；`link_type=APPROVAL|DECISION`。

---

## 13. 兼容层（现有代码 → 本契约）

| 现状 | 兼容策略 | 移除窗口 |
|---|---|---|
| `v1.ts` decide 接受 `approve/reject` | 适配层映射到 `APPROVE/REJECT`；响应 `status` 大写 | 1 个发布周期 |
| `approvals.ts` decide 接受 `approved/rejected`（`approval` 表） | 兼容层接受并映射；**写路径切到 `approvals`**（见 Migration 顺序） | 同上 |
| `GET /api/v1/approvals` 无筛选/分页 | 新实现同时接受旧无参调用；默认 `limit=50` | 无（向后兼容） |
| `POST /api/v1/approvals/:id/decide` 无 body 校验 | 新实现强制 `expectedPayloadHash`/`nonce`；旧移动端在兼容期由**服务端代发 nonce**（仅 `web-legacy` 身份），并标 `legacyAdapter=true` 审计 | 1 个发布周期；之后 400 |
| DB `approvals.status` 小写 | 读取时 `UPPER()` 兼容；写入统一大写；见 Migration M3 | M3 后写大写，读兼容保留 1 周期 |

**注意**：`web-legacy` 的 `/approvals` 端点（`approval` 表）在退役前保持可用，但 UI 决策值 `approved/rejected` 必须由适配层映射；不得让旧 UI 直接调用新 `/api/v1/approvals`。

---

## 14. 需修改的既有契约/代码（提案，本轮不执行）

| 文件/端点 | 修改 | Owner |
|---|---|---|
| `governance/src/v1.ts` L357–369 | 拆出 `routes/sec-approvals.ts`；实现本契约；旧路径保留兼容 | SEC |
| `governance/src/approvals.ts` L6–47 | 加兼容适配；停止写 `approval`（按 Migration M10） | SEC |
| `governance/db/migration-v31-detailed.sql` L132–153 | 加列/索引/nonce 表（见 `approvals-schema-migration.md`） | SEC |
| `usage-grant-contract.md` §5.2 | 决策成功不再直接 ACTIVE；改 `ACTIVATION_PENDING` + 回执 | Architect（下一轮授权后） |
| `automation-subscription-contract.md` §5 | 同上 | Architect（下一轮授权后） |
| `architecture-design-package.md` §5.5 | 增加 `/api/v1/approvals/*` 与 `/api/v1/sec/*` | Architect（下一轮授权后） |

---

## 15. 测试向量（供后续 E1/E2，本轮 NOT RUN）

| # | 场景 | 期望 |
|---|---|---|
| T-01 | 创建同键同载荷两次 | 第 2 次 200 + 同一 approvalId；仅 1 行 |
| T-02 | 创建同键异载荷 | 409 `IDEMPOTENT_CONFLICT` |
| T-03 | 创建 `market-install` | 409 `APPROVAL_KIND_DEPRECATED` |
| T-04 | 创建 `PROPOSED_NOT_REGISTERED` kind | 403 `ACTION_NOT_REGISTERED` |
| T-05 | 决策缺 `expectedPayloadHash` | 400；无状态变化 |
| T-06 | payload 被篡改后决策 | 409 `APPROVAL_PAYLOAD_MISMATCH`；审批 `INVALIDATED`；业务回 `DRAFT` |
| T-07 | 申请人自批 | 403 `APPROVAL_SOD_VIOLATION` |
| T-08 | 同一 nonce 重放 | 200 首次结果；无第二条 decision |
| T-09 | 已过期决策 | 409 `APPROVAL_EXPIRED`；审批 `EXPIRED` |
| T-10 | 租户级批量第 1 人批准 | 200 `PENDING` + `approvalsReceived=1`；不置 APPROVED |
| T-11 | 租户级批量第 2 人（不同）批准 | 200 `APPROVED` |
| T-12 | 租户级批量同一人两次批准 | 第 2 次幂等；不计数 |
| T-13 | 决策通过 Grant | `activationState=ACTIVATION_PENDING`；Grant 非 ACTIVE |
| T-14 | 回执 ACTIVE 后查询 | 审批 `ACTIVE`；Grant `ACTIVE` |
| T-15 | 撤销与审批通过并发 | 撤销优先；审批侧 `ACTIVATION_FAILED`，不复活 Grant |

---

## 16. NOT RUN / 未执行

- 未修改 `governance/src/v1.ts`/`approvals.ts`、Migration、SEC 注册表、PD 文件；未新增表/端点/Action。
- 未执行创建/决策/撤回/nonce/SoD/payloadHash/过期/批量双人；未做 E1/E2/E3。
- 未 commit / push；未伪造 Human 确认。

---

## 勘误注（TC-P1-IMPL-ARC-02，2026-11-14 追加）

- 来源：TC-P1-IMPL-ARC-02（Manager 2026-11-14 10:26 下发）；架构评审依据 `/workspace/impl-sec01/arc-review-sec01.md`（box，sha256 `73e72f786d232bb2047d227519748964d1bc6a58b44d1d2b36b5bab09c5811d8`）。
- 本节为追加勘误注，不改原行；原行保留作历史，阅读与实施以本节为准。不构成 ACCEPTED/FROZEN，也不代替任何 li 勾选。

### E-1 决策时 payloadHash 不一致的处理（对应原 :453-456、:607 T-06；评审 Q-06）

- 决定来源：**li 2026-11-14 10:25 定（经 Manager 转达）**，选方案 B。
- 原 :455-456「expected != current → 409 … → 审批 INVALIDATED」改按以下两种情形区分：
  - (a) **存储被篡改**：服务端复算 `hash(已存 payload)` 与已存 `payload_hash` 不一致 → 审批置 `INVALIDATED`，写审计与 outbox（SEC 实施方案拟用 `approval.invalidated.v1`），**先 COMMIT 再返回** `409 APPROVAL_PAYLOAD_MISMATCH`（grant 用 `GRANT_APPROVAL_PAYLOAD_MISMATCH`）。业务对象回 `DRAFT` 由 MKT 消费该事件完成，SEC 不写 MKT 表（见本文件 :32）。
  - (b) **提交方期望值不符**：复算一致，但请求的 `expectedPayloadHash` 与已存 `payload_hash` 不一致 → 只返回 `409 APPROVAL_PAYLOAD_MISMATCH`，**审批状态不变**；决策事务回滚，nonce 不消费；在事务外写拒绝审计（`payloadHashResult=MISMATCH`）。
- 理由摘要：本文件 :57 规定 payload 创建后不可变，所以未篡改时 (b) 只可能是客户端错误或恶意调用；若照原文一律作废，任何持有决策权的非申请人传一个错 hash 就能作废他人审批。
- T-06（:607）对应情形 (a)，原期望不变；另应补一条测试向量：「(b) expected 不符 → 409，status 仍为 PENDING，无 decision 行，nonce 未消费」。

### E-2 subjectRef 前缀（对应原 :217、:226、:231、:333、:359、:433 示例；评审 Q-08 第 1 条）

- 决定来源：Manager 裁定（2026-11-14 10:26，TC-P1-IMPL-ARC-02 转述），按架构评审结论执行。
- 只认规则 :265 的前缀：`agr.` / `sub.` / `lst_` / `bkr.`。上述示例中的 `agr_001` 一律读作 `agr.<ulid>`（如 `agr.01J...`），例如 `Idempotency-Key: grant-submit:agr.01J...:1`。
- 依据：本文件 :265；`approvals-schema-migration.md:237-240`；`../usage-grant-contract.md:41`（`agr.<ulid>`）；`activation-receipt-contract.md:157`。不同时接受 `agr_` 形态（尚无 Grant 存量数据，无兼容需求）。

### E-3 grant proposal 的评估字段（对应原 :160；评审 Q-08 第 3 条）

- 决定来源：Manager 裁定（2026-11-14 10:26，TC-P1-IMPL-ARC-02 转述）。
- `evaluationRunId`、`evaluationDigest` 为 **必含键，值为 `string | null`**，不得省略；与 :205「`null` 与缺失字段视为不同」一致。`usage-grant-contract.md` §5.1 的 proposal 同步补这两个键（见该文件末尾勘误注）。

### E-4 创建 Action 名（对应原 :56、:271；评审 Q-08 第 4 条）

- 决定来源：Manager 裁定（2026-11-14 10:26，TC-P1-IMPL-ARC-02 转述）。
- 以注册表为准：创建 Action 为 **`sec.approval.request`**（`.tasks/review/EAAGP-003/action-registry.json:96`，`status: active`，alias `approval.request`）。原文 `sec.approval.create` 注册表中不存在，一律读作 `sec.approval.request`。

### E-5 payloadHash 的字符串规范化（对应原 :52 与 :203-205 的矛盾；评审 Q-08 第 5 条）

- 决定来源：Manager 裁定（2026-11-14 10:26，TC-P1-IMPL-ARC-02 转述）。
- `governance/src/compiler.ts:14-25` 的 `canonicalJson` 不做 NFC，且同时用于发布 digest，**不改它**。
- 审批 payloadHash 改用 SEC 新建并导出的 `approvalPayloadHash(payload)`：先按 :203 去掉顶层排除字段 → 对所有键与字符串值做 Unicode NFC → 调用 `digestContent`（`compiler.ts:27-29`）。
- 创建时把 payload 规范化为 NFC 后再入库，使「已存 payload」与「参与哈希的 payload」为同一份。
- MKT 一律 import SEC 导出的函数，不自行实现（MKT S1 的 `listingReviewPayloadHash` 的改造归 MKT 后续卡）。
- :52 读作「键排序、无空白等沿用 `canonicalJson`；NFC 由 `approvalPayloadHash` 前置完成」。

### E-6 决策后的业务状态（确认 §10 与 §14 :592-593；评审 Q-08 第 6 条）

- 决定来源：Manager 裁定（2026-11-14 10:26，TC-P1-IMPL-ARC-02 转述）。
- 以本文件 :169、:184、:529-536 为准：决策通过后 `activationState=ACTIVATION_PENDING`，决策事务内不得把业务对象置 `ACTIVE`。
- `../usage-grant-contract.md:206` 已追加同口径勘误注；`../automation-subscription-contract.md:279` 同样以本契约为准，但该文件工作区有他方未提交修改，本轮未在该文件追加注。

### E-7 批量撤权的决策 Action（对应原 :444；评审 Q-08 第 9 条）

- 决定来源：Manager 裁定（2026-11-14 10:26，TC-P1-IMPL-ARC-02 转述）。
- `sec.revocation.approve` 目前**不在** `.tasks/review/EAAGP-003/action-registry.json` 中；按 `adr-bulk-revoke-draft.md:175` 属 `PROPOSED_NOT_REGISTERED`，ADR-15 批准并登记前不得使用。
- 不得用 `sec.resourcerevocation.approve`（`action-registry.json:113`，资源对象为 `ResourceRevocation`）替代。一期 `market-grant-bulk-revoke` 保持 `PROPOSED_NOT_REGISTERED`，不受影响。

### E-8 实现路径映射（对应原 :589；评审 Q-02a）

- 决定来源：Manager 裁定（2026-11-14 10:26，TC-P1-IMPL-ARC-02 转述），按架构评审结论执行（平铺，无异议）。
- 设计包中的路径提法映射到实际平铺文件如下：

| 设计提法 | 出处 | 实际文件 |
|---|---|---|
| `routes/sec-approvals.ts` | 本文件 :589 | `governance/src/sec-approvals.ts`（服务函数、路由、sweep 端点） |
| `governance/src/sec/enums.ts` | `approvals-schema-migration.md:215` | `governance/src/sec-approval-kinds.ts`（枚举、kind 注册表、payload 校验器、`approvalPayloadHash`） |
| `governance/src/modules/security/approval/**`（W06C） | `.tasks/review/cross-domain-implementation-sequence.json:104` | 上面两个平铺文件 |

- 「MKT 不直接写 SEC 表」由边界测试守住：除上述两个文件外，`governance/src` 下不得出现写 `approvals` / `approval_decisions` / `approval_nonce` 的 SQL；白名单精确到这两个文件，不放宽为 `sec-*`。
- 序列文件是 JSON，不能加注，W06C 的路径映射记录在本节。migration 文件名仍按 Q-02b（Manager）另定。

### E-9 订阅 proposal 的版本号（对应原 :171；评审 Q-08 第 2 条）

- 决定来源：Manager 裁定（2026-11-14 10:32，TC-P1-IMPL-ARC-02b）。
- 原 :171 写的是「`market-automation-subscribe` — `eaagp.subscription-proposal/v1`」，应为 **`eaagp.subscription-proposal/v1.1`**。
- 依据：:173 已写明「字段沿用 `automation-subscription-contract.md` §5」，而该处是 v1.1（`../automation-subscription-contract.md:264`）。:176-177 的字段表缺 `owner`、`priorityClass`、`allowedCapabilities` 等字段，是旧摘要，字段以该文件 :264-270 为准。
- `../automation-subscription-contract.md:279` 不在本节处理（Manager 已列为挂起项）。

### E-10 决策校验顺序（对应原 §7.2 :440-462；评审 Q-05）

- 决定来源：Manager 裁定（2026-11-14 10:32，TC-P1-IMPL-ARC-02b），具体顺序以架构评审 `/workspace/impl-sec01/arc-review-sec01.md` 的 Q-05 结论为准。
- 原顺序的问题：
  - 原第 2 步「权限：kind → decision_action」（:444）排在第 3 步「读取审批」（:445）之前，但 kind 只能从审批行读出，所以按原文无法实现；
  - 原文也没有区分人和机器身份。
- 决策端点的校验顺序改为以下各步（先失败先返回）：

| 新序号 | 检查 | 失败返回 | 对应原行 |
|---|---|---|---|
| 1 | 身份类型：节点或服务身份不得决策（HUMAN_ONLY） | 403（码名按 Q-07 另定，SEC 方案草案为 `APPROVAL_DECIDE_HUMAN_ONLY`） | 新增；原 :443 第 1 步的一部分 |
| 2 | 未认证 | 401 `HUMAN_IDENTITY_REQUIRED` | 原 :443 第 1 步 |
| 3 | 粗粒度权限：调用者至少持有任一 kind 的审批角色或权限点；**在读审批行之前**判定，避免从 404 与 403 的差别推断审批是否存在 | 403 `AUTHZ_DENIED` | 新增；把原 :444 拆成两段中的第一段 |
| 4 | 无锁预读审批行，取 `tenant_id` 与 kind；不存在或跨租户一律返回 404，跨租户时写拒绝审计 `TENANT_ACCESS_DENIED` | 404 `APPROVAL_NOT_FOUND` | 原 :445 的读取与 404 部分（加锁读改到第 8 步） |
| 5 | 按 kind 校验决策 Action 和角色 | 403 `AUTHZ_DENIED` | 原 :444（拆成两段中的第二段） |
| 6 | 参数：decision 取值、`expectedPayloadHash` 必填、`nonce` 必填、REJECT 的 reason | 400 `APPROVAL_DECISION_INVALID`（新码，按 Q-07）/ `APPROVAL_PAYLOAD_HASH_REQUIRED` / `APPROVAL_NONCE_REQUIRED` | 原 :418-420、:454 |
| 7 | 取事务连接失败 | 503 `AUTHZ_AUDIT_UNAVAILABLE` | 新增 |
| 8 | 事务内 `SELECT … FOR UPDATE` | 404（并发删除） | 原 :445 的加锁部分 |
| 9 | **重复 nonce 识别**：按 `nonce_hash` 查 `approval_decisions`，若已由同一 nonce 决策过，返回首次结果 200（幂等）。**必须先于第 10 步状态检查**，否则会落到 409 | 200（首次结果） | 原 :448、:519 |
| 10 | 状态 CAS：`status` 必须为 `PENDING` | 409 `APPROVAL_NOT_PENDING` | 原 :446-447 |
| 11 | 时效：`now > expiresAt` → 事务内置 `EXPIRED` 并写审计，**先 COMMIT 再返回错误** | 409 `APPROVAL_EXPIRED` | 原 :449（并按 E-11） |
| 12 | 职责分离：申请人不得审批，APPROVE 与 REJECT 都检查，主体比较前做规范化；订阅另查 `approver ≠ payload.owner.userId` | 403 `APPROVAL_SOD_VIOLATION` | 原 :450-451；`../automation-subscription-contract.md:275` |
| 13 | nonce：存在、绑定本审批和本审批人、未过期、未消费 | 409 `APPROVAL_NONCE_INVALID` / `_EXPIRED` / `_CONSUMED` | 原 :452 |
| 14 | payloadHash：按本节 E-1 的 (a)/(b) 处理 | 409 `APPROVAL_PAYLOAD_MISMATCH` 等 | 原 :453-456（已由 E-1 勘误） |
| 15 | 写入 decision、状态（满足人数）、nonce consumed、`decided_at` | 23505 → 409 `APPROVAL_ALREADY_DECIDED` | 原 :457 |
| 16 | 激活移交（按 kind 设 `activationState`，决策事务内不得置业务对象 `ACTIVE`） | — | 原 :458；§10 :529-536 |
| 17 | 放行审计与 outbox，与第 15、16 步在同一事务；审计写失败则整体回滚 | 503 `AUTHZ_AUDIT_UNAVAILABLE` | 原 :459 |

- 事务边界：原 :462「步骤 3–11 在同一事务」改读作「新序号 8–17 在同一事务；第 11 步的过期分支单独提交」。
- AUTH_DISABLED 下跳过新序号 1、2、3、5 的身份和角色检查；租户、SoD、nonce、payloadHash、过期、审计与 fail-closed 照常生效。
- 拒绝审计在事务外写，写失败不吞掉原拒绝码。

### E-11 过期处理（对应原 :388 与 :392-394 的矛盾；评审 Q-09）

- 决定来源：Manager 裁定（2026-11-14 10:32，TC-P1-IMPL-ARC-02b）。
- 原文矛盾：
  - :388 写「`GET` 不改变状态；不因读取触发 EXPIRED」，同一句又写「惰性过期在写操作与**列表查询**时处理」，而列表本身就是 GET；
  - :392 写「详情读取：… 在同一事务内 CAS 置 `EXPIRED` 并写审计」，:393 写列表批量 UPDATE。
  - 一律以本节为准。
- **读路径（列表、详情）一律不写库。** 对「`status=PENDING` 且 `expiresAt<=now`」的行，响应中按 `EXPIRED` 显示，同时 `capabilities.canDecide=false`。列表按 `status=PENDING` 筛选时，同时加 `expires_at > now()` 条件。原 :392、:393 的读时写库作废。
- **写路径惰性过期。** 决策、下发 nonce、撤回遇到已过期的审批时：事务内用 `UPDATE … WHERE status='PENDING'` CAS 置 `EXPIRED`，写审计和 outbox（`approval.expired.v1`），**先 COMMIT，再返回** 409 `APPROVAL_EXPIRED`。不得让 EXPIRED 随错误一起回滚。
- **sweeper（对应原 :394）改为 POST 端点，由部署方每 60 秒调用一次：**
  - 不在进程内 `setInterval`，不用 DSH 定时触发器。依据：`.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md:464`（B3：sweep 用 POST 端点，不用进程内 `setInterval`）、同文件 :90（禁用 DSH 定时和 webhook）。
  - 端点路径由 SEC 实施时确定，例如 `POST /api/v1/approvals/expiry/sweep`。
  - 允许调用的角色为 `admin` / `automation-operator`。
  - 鉴权口径同 `decision-log-2026-11-13.md:479-486`（N2）：节点身份和服务身份返回 403；未认证或缺 userId 返回 401；所有 401/403 都写拒绝审计；作用租户经 `singleTenant` 确定；忽略请求体中的 `now`。
  - 每批最多处理 200 行，`UPDATE … WHERE status='PENDING' AND expires_at<=$now` CAS，逐行写审计和 outbox `approval.expired.v1`，并与状态更新在同一事务；剩余的由下一次调用继续。写法参照 `governance/src/task-run-offline-sweep.ts`（RUN-01）。
  - 过期不发送「已通过」通知（保留原 :394 后半句）。

### E-12 SEC-01 实施问题勘误（对应 TC-P1-IMPL-SEC-01 第二步报告第 11 节；ARC-04 裁定第 1、3、4、6、7、8 条）

- 决定来源：Manager 采纳（2026-11-14 11:42，TC-P1-IMPL-ARC-05，依据 ARC-04 裁定 a110d644…de04）。
- ARC-04 裁定全文：共享 box 上 `/workspace/impl-sec01/arc-04-ruling.md`（sha256 `a110d64452ec070704739a46e0ae924378886588c245ce2455f7057144a8de04`），不在仓库内。
- 本节为追加勘误，不改原行；原行保留作历史，阅读与实施以本节为准。不构成 ACCEPTED/FROZEN，也不代替任何 li 勾选。
- 下文引用的 `governance/src/*` 行号来自 SEC 工作区版本（未提交），以 SEC 交付为准。

#### E-12-1 AUTH_DISABLED 下的租户检查（更正 E-10 :729）

- :729 改读作：AUTH_DISABLED 下跳过新序号 1、2、3、5 的身份和角色检查，并跳过第 4 步中「调用者是否属于审批所在租户」的比较（与 `governance/src/fleet-auth.ts:33`、`:57` 一致，dev 身份没有 tenantIds）。
- 以下照常生效：第 4 步的存在性判断（404）、`payload.tenantId` 与审批 `tenantId` 一致、SoD（含 dev 自审，DB CHECK 兜底）、nonce、payloadHash、过期、审计与 fail-closed。
- AUTH_DISABLED 只用于本地开发，生产禁止开启（`.tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md:337`）。

#### E-12-2 创建幂等的业务唯一键（对应 :54、§5.2 :266-270、§5.4 :305、§11 :544、T-02 :603）

- 业务唯一键 `(tenantId, kind, subjectRef, payloadHash)` 只在 `status ∈ {PENDING, APPROVED}` 范围内唯一（部分唯一索引，以 `approvals-schema-migration.md:129-145` 为准）。
- REJECTED/EXPIRED/INVALIDATED/WITHDRAWN 之后，同一 payload 可以再提交并生成新审批。
- 「同键异载荷 → 409 `IDEMPOTENT_CONFLICT`」只适用于 `Idempotency-Key`（同一个 key、不同请求体）。
- 创建时命中一条已超期但尚未扫掉的 PENDING：按 E-11 写路径惰性过期，先在同一事务内把旧行 CAS 置 `EXPIRED`（写审计和 `approval.expired.v1`），再创建新审批；不得把超期行作为 PENDING 返回。

#### E-12-3 `revisionNo` 的类型（对应 §4.1 :125、§4.2 :158；另见 `../usage-grant-contract.md:52`、`:232`，`../automation-subscription-contract.md:114`）

- `revisionNo`（含 `listingRef.revisionNo`）的类型以 MKT 权威列 `market_listing_revision.revision_no`（TEXT，例如 `lrev_002`）为准。
- 一期 SEC 对 grant、订阅、listing 三类 kind 统一接受「整数或非空字符串」；MKT 必须原样透传 DB 值。
- payloadHash 对 JSON 类型敏感，同一 revision 不得混用两种类型。
- OQ-12 关闭后再决定是否收紧为只收字符串。
- listing payload 的 `visibility` 可缺省，`capabilityManifestDigest` / `riskProfileDigest` 可为 null；OQ-05 关闭后收紧。

#### E-12-4 撤回（对应 §8 :495-499）

- 一期 flag `sec.approval.withdraw` 关闭（环境变量 `SEC_APPROVAL_WITHDRAW_ENABLED`，默认 false）。
- HTTP 撤回只允许 `requester_principal_id` 本人；:495「其服务身份」一期不适用，MKT 不得代用户撤回（**但见 E-12-4a：li 11:47 已裁定 B，撤回开关打开后同租户 `mkt.*.manage` 可经 MKT 代撤，以 E-12-4a 为准**）。
- MKT 需要放弃待审审批时，调用进程内 `invalidateApproval`（reason 写明来源），审批进入 `INVALIDATED`。
- 打开撤回开关之前，「谁可以撤回」**待 li 裁定**，选项：
  - A：只有申请人本人可以撤回；
  - B：同租户内持 `mkt.*.manage` 的用户可以经 MKT 代撤回，审计记录操作者与申请人（onBehalfOf）。
  - li 裁定后另行追加勘误。
- 经 HTTP 由服务身份创建的 kind 上线之前，必须先记录真实发起人；否则申请人记为服务身份，SoD 对真实发起人无效。

#### E-12-5 `decision_round` 的语义（对应 §7.3 :467；另见 `approvals-schema-migration.md:152`）

- `decision_round` 是同一条审批上的决策轮次。
- 参数变化一律新建审批（:57），所以一期恒为 1。
- 两名审批人的先后以 `decided_at` 区分，不递增 `decision_round`。
- :467 的 `approval_round` 读作 `decision_round`。

#### E-12-6 订阅 `poolSelector`（对应 §4.3 :183）

- `poolSelector.poolId` 在 `POOL` 和 `TAGS` 两种模式下都必填（软引用，SEC 只校验非空与格式）。
- `mode ∈ {POOL, TAGS}`；`TAGS` 模式还要求 `fleetTags` 为非空字符串数组，标签只在该池内筛选节点（依据 `../scheduling-and-capacity.md:185`，一期不跨池）。
- `../automation-subscription-contract.md:279` 仍按 Manager 挂起项处理，本条不涉及。

#### E-12-4a 撤回权限已定（补充 E-12-4）

- 决定来源：li 2026-11-14 11:47 裁定（经 Manager 转达，TC-P1-IMPL-ARC-05b）。
- 本条为追加勘误，不改 E-12-4 原行；与 E-12-4 不一致之处，以本条为准。

1. li 11:47 裁定撤回权限为 **B**：撤回开关打开后，同租户内持有 `mkt.*.manage` 的人可以经 MKT 代申请人撤回，审计同时记录操作人和申请人。本条取代 E-12-4 中「谁可以撤回」待 li 裁定的表述及其 A/B 选项。
2. E-12-4 中「HTTP 撤回只允许 `requester_principal_id` 本人」描述的是一期代码现状，不是裁定。一期撤回开关默认关闭，代撤留到打开开关时再实现。

#### E-11a sweep 调用角色已确认（补充 E-11）

- 决定来源：li 2026-11-14 11:47 确认（经 Manager 转达，TC-P1-IMPL-ARC-05c）。
- 本条为追加勘误，不改原行。
- 正文：E-11（:744）中 sweep 端点允许 admin 和 automation-operator 调用，已经 li 11:47 确认；:744 的定值措辞以此为依据。

#### E-12-3a payload 数值规则（澄清 arc-review-sec01 :98，回应 QA N1）

- 决定来源：架构师裁定，Manager 2026-11-14 11:53 采纳。
- 本条为追加勘误，不改原行。

1. 范围：三类 kind 的 payload，递归到所有嵌套对象和数组。
   - JSON number 接受有限数，包括小数，例如订阅 payload `failurePolicy.alert.onFailureRate: 0.2`（`automation-subscription-contract.md:88`）。
   - 以下一律 400 拒绝：非有限数、超出 `Number.isSafeInteger` 范围的整数、`-0`。
   - 需要更大整数时，用字符串传。
2. 理由：按 Q-06 B，复算 hash 不一致即判为存储篡改。只要 `payload_hash` 是对 JS 解析后的值做 canonicalJson，并且写入 JSONB 的也是同一份序列化结果，有限 double 经 JSONB 往返后会还原为同一个值（推断）。`-0` 会被序列化成 `0`，所以拒绝。
3. 验证：SEC 补单测。
   - 含 `onFailureRate: 0.2` 的订阅 payload，经真实 JSONB 写读后复算 hash，结果必须为 MATCH。
   - `-0` 被拒绝。
   - 测试不过时报架构师再定，不自行改规则。
4. arc-review-sec01 :98 所说「浮点数……拒绝」的表述作废，以本条为准。
