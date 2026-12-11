# SEC / FLT 联合校验（Architect · 联合校验轮）

- 文档状态：**proposed / 校验记录**（不是审批结论，不是实施授权）
- 日期：2026-11-12
- 主责：Architect Agent；流程负责人：Manager Agent
- 校验对象：SEC 修订稿（`pd-sec/11`、`pd-sec/12`、`pd-sec/06`）、FLT 设计包（`pd-flt/functional-points.md`、`review-focus.md`、`integration-context.md`、`design-handoff.md`）、Architect 契约与 ADR-0006～0012
- 校验方式：只读核对 PD 文档、Architect 契约、ADR、现状代码与 Migration；**未修改**生产代码、Migration、SEC 注册表或任何 PD 文件；未 commit / push；未替代 Human 决策。
- 状态图例：`一致` = 无冲突；`部分` = 方向一致但字段/状态/边界需补；`不一致` = 明确冲突，必须改一方；`缺口` = 契约/API/表尚未定义但 PD 已依赖。

## 0. 结论摘要

**结论：需返工项。当前不具备进入 Human 设计基线冻结的条件。**

- 产品设计包可以提交 Human 做业务/体验走查，但 FLT 的 P0-1/2/3/4/7、SEC 的 OQ-SEC-10/14 仍待 Human/Manager，且 Human 三评审点尚未进行；不能表述为“已评审/可冻结”。
- 技术侧存在 **10 项 P0 阻塞**，主要集中在：SEC 第 4 类 kind 未进入 ADR/注册表、审批创建 API 与 ActivationReceipt 契约缺失、`approvals` 扩展与 `approval` 退役顺序未定义、D5 成员表未正式删除、`execution_pool` 归属在部分架构文档中仍为 MKT、FLT 读取 API 缺口未补。
- 其中 **6 项是“PD 已按目标态画、Architect 契约仍停留在旧目标态”** 的版本错位，不是产品设计本身错误；返工应优先修契约与架构文档，再让 PD 做少量字段回写。
- 返工完成并重新联合校验后，方可进入 Human 冻结。

### 0.1 主要一致项

1. `market-agent-grant` 与 `market-automation-subscribe` 的 canonical payload 方向已由 `usage-grant-contract.md` §5.1、`automation-subscription-contract.md` §5 定义；PD 的 payload 要点与其一致。
2. 审批幂等键 `(approvalId, payloadHash)`、激活回执幂等键 `(approvalId, payloadHash)` 在 PD-SEC 文档内部一致。
3. 撤权三层权威（SEC 命令/审批 → MKT Grant/回执 → RUN/GW/DSH 凭证/终止）与 `immediate-termination.md` 的“先失效、后终止”一致。
4. D5 的“成员动态派生、不物化、不得手工加/移成员、容量按资源全局并发”与 FLT PD 一致；缺的是契约化。
5. D1 的“`execution_pool` 归 FLT、AUTO 只调度使用”与 `docs/architecture/技术方案.md` §8（2026-11-12 归属修正）一致；缺的是其他架构文档回写。
6. 未注册资源“列表 200 空 / 动作 403 / 不泄露目录”在 ADR-0010、`execution-pool-and-dsh-registration.md` §4.4 与 FLT PD 中一致。

### 0.2 阻塞项速览

| # | 阻塞 | 影响 | 见 |
|---|---|---|---|
| P0-1 | ADR-13 只列 3 类 kind，PD/Lead 已新增第 4 类 `market-grant-bulk-revoke` | 批量撤权无合法审批 kind/注册表依据 | §1、§9 |
| P0-2 | SEC 无审批创建 API 契约（MKT 如何创建、事务边界、幂等） | Grant/订阅/Listing/批量均无法提交审批 | §1 |
| P0-3 | `approvals` 字段不足，且两套状态/决策枚举（`approved` vs `approve` vs `APPROVED`）冲突 | 新审批无法落库/查询/决策 | §3 |
| P0-4 | 无 ActivationReceipt 契约（表/事件/API/错误码/传输） | PD 的 ACTIVATION_PENDING/LOST 无技术落点 | §2 |
| P0-5 | `usage-grant`/`automation-subscription` 状态机仍 `审批通过 → ACTIVE`，没有激活阶段 | 审批通过≠生效的 UI 承诺无法实现 | §2 |
| P0-6 | `approval` 退役/`approvals` 扩展的 Migration 顺序未定义 | 两套表并存、老移动审批断链 | §3 |
| P0-7 | SEC 读模型 API（Principal/Action/Audit/Bulk/Wave/Key）在 Architect 包中完全缺失 | SEC 12 页中 8 页完全缺契约，P05/P06 仅部分覆盖 | §4、§8 |
| P0-8 | D5 未正式删除/降级 `market_pool_member`；候选 API 与原因码未定义 | 池候选页无稳定契约，可能被实现成物化名单 | §5 |
| P0-9 | 部分架构文档仍写 `execution_pool`/`market_pool` 归 MKT | 与 D1/技术方案 §8 冲突，迁移可能抢跑 | §6 |
| P0-10 | FLT 读取 API 缺口（资源列表/详情、池详情/候选、matched-pools、健康、门禁事件、rotate-key） | FLT 10 页中 5 页完全缺读契约、4 页仅部分覆盖 | §7 |

---

## 1. SEC 四类 kind：payload / API / 审批生命周期

### 1.1 逐 kind 核对

| kind | PD 定义 | Architect 契约 | 结论 | 关键问题 |
|---|---|---|---|---|
| `market-listing-review` | `pd-sec/12` §4：listing/revision/source digests/evaluation/dataScopes/visibility | ADR-0011 列名；`architecture-design-package.md` §5.4 只在 ER 中出现；**无 payload/创建/决策契约** | **缺口** | canonical proposal、hash 覆盖范围、决策权限、通过后 Listing 发布回执均未定义 |
| `market-agent-grant` | `pd-sec/12` §4；`pd-sec/06` §4 | `usage-grant-contract.md` §5：payload/hash/decide 已有；§4 状态机为 `PENDING_APPROVAL → ACTIVE` | **部分** | payload 基本一致；**缺激活阶段与回执**；创建 API 仍写“调用 SEC 创建审批（需扩展）”但无契约 |
| `market-automation-subscribe` | `pd-sec/12` §4；`pd-sec/06` §4 | `automation-subscription-contract.md` §5：payload/hash 已有；§4 状态机同样直达 ACTIVE | **部分** | 同 Grant：缺激活/回执；订阅 ACTIVE 由 MKT 完成，但 SEC 页面看不到失败/丢失 |
| `market-grant-bulk-revoke` | `pd-sec/12` §2.5/§4；Lead H-4 已确认批量需二次审批 | **ADR-0011 只列 3 类 kind；无任何 Architect 契约/表/API** | **不一致** | 第 4 类 kind 未进入已 accepted 的 ADR-13，也未进入 SEC 注册表提案；批量 payload/执行/逐项回执全缺 |

**判定**：ADR-0011 的“三类 kind”是 2026-11-11 的已接受决策；2026-11-12 的 H-4 新增第 4 类，属于对 accepted ADR 的增量变更，必须以 **ADR 增补/新 ADR + SEC 注册表提案** 落地，不能只存在于 PD 文档。否则 `market-grant-bulk-revoke` 在实现时会被 `ACTION_NOT_REGISTERED` / kind 校验拒绝。

### 1.2 第 4 类 kind 的建议契约

**名称**：`market-grant-bulk-revoke`

**subject**：`subjectRef = bulkRevocationId`，`subjectType = BULK_REVOCATION`

**canonical proposal**（`eaagp.bulk-revoke-proposal/v1`）：

```json
{
  "schemaVersion": "eaagp.bulk-revoke-proposal/v1",
  "tenantId": "tenant-a",
  "bulkRevocationId": "bkr.<ulid>",
  "targetGrantIds": ["agr_001", "agr_002"],
  "orgPositionIds": ["pos.quality.analyst"],
  "reasonCode": "SECURITY_INCIDENT | POSITION_DISABLED | TENANT_DISABLED | POLICY_CHANGE | OTHER",
  "reasonText": "……",
  "impactSnapshot": {
    "capturedAt": "2026-11-12T08:00:00Z",
    "resolvedGrantCount": 2,
    "affectedSessionCount": 3,
    "affectedLeaseCount": 4,
    "affectedToolGrantCount": 5,
    "riskLevel": "HIGH",
    "targetDigest": "sha256:..."
  },
  "impactSnapshotDigest": "sha256:...",
  "requesterPrincipalId": "usr.……",
  "policyVersion": "pol_20261112"
}
```

规则：

1. `targetGrantIds`、`orgPositionIds` 是**集语义**，hash 前必须按字典序排序并去重；执行时同一排序，避免“同一集合不同顺序”导致假失效。
2. `payloadHash` 必须覆盖 `impactSnapshot`（含 `targetDigest`）；执行前重新计算 `impactSnapshotDigest`，不一致 → `BULK_IMPACT_CHANGED` 409，阻止执行并使旧审批 `INVALIDATED`。
3. `reasonCode` 比自由文本更适合审计与权限分级；`reasonText` 为补充，不参与权限判定。
4. 批量上限建议（待 Human/Manager 确认）：单批 ≤500 个 Grant；租户级批量可分片异步执行，但审批对象仍是一个 `bulkRevocationId`。
5. 执行结果不复用 M01 的单 wave：逐 Grant 生成 `BulkRevocationItem`，成功项关联 `waveId`，失败项保留 `failureCode/retryable/attempts`；不回滚已成功项。
6. 关闭条件：全部 item 终态 + 受影响会话 `TERMINATED/PARTIAL/UNCERTAIN` 有证据 + 补偿责任明确。

### 1.3 四类 kind 的 payload/hash/决策/后置动作

| 维度 | `market-listing-review` | `market-agent-grant` | `market-automation-subscribe` | `market-grant-bulk-revoke` |
|---|---|---|---|---|
| canonical schema | `eaagp.listing-review-proposal/v1`（**建议新增**） | `eaagp.grant-proposal/v1`（已有） | `eaagp.subscription-proposal/v1`（已有） | `eaagp.bulk-revoke-proposal/v1`（**建议新增**） |
| 关键字段 | tenant/listingId/revisionNo/revisionDigest/source digests/evaluation/dataScopes/visibility/capabilityManifestDigest/riskProfileDigest | tenant/subject/listing pins/source/allowedCapabilities/capabilityDigest/environmentConstraints/purpose/expiresAt | tenant/listing/source/trigger/taskTemplate+templateDigest/poolSelector/dispatchPolicy/quotas/outputTarget/failurePolicy/reviewPolicy | tenant/bulkRevocationId/target sets/reason/impactSnapshot/impactSnapshotDigest |
| hash 排除 | `payloadHash`、`signature`、`submittedAt`、`requestId` | 同左 | 同左 | 同左 |
| 决策 Action（提案） | `mkt.listing.review` | `mkt.grant.approve` | `mkt.automation.subscribe.approve` | `sec.revocation.approve` |
| 通过后动作 | Listing → PUBLISHED；建议产生 effect receipt | MKT 激活 Grant → ACTIVATION_PENDING → ACTIVE；ActivationReceipt | MKT 激活订阅 → ACTIVE；ActivationReceipt | 创建批量执行任务（逐 Grant 幂等命令） |
| 失效条件 | revision/source/evaluation 变化 | 参数/范围/版本变化 | 参数/模板/池/配额变化 | impactSnapshot/target 状态/风险等级变化 |
| 特殊校验 | 评估 PASSED/CURRENT；上架可见性 | 能力 ⊆ revision；固定版本 | 高风险复核策略 | 申请人≠审批人；目标均在 ACTIVE；快照一致；租户级双人（OQ-SEC-14） |

**payloadHash 责任澄清**：

- PD-SEC 的“服务端计算”是正确的，但必须明确是**领域服务端**而非浏览器：MKT/SEC 领域服务用 `canonicalJson` 计算 `payloadHash`；SEC 在创建时与决策时各复算一次。
- SEC 存 `payload` 原文（canonical JSONB）与 `payload_hash_expected`；决策时复算得到 `payload_hash_current` 并写 `payload_hash_result=MATCH|MISMATCH|UNKNOWN`。
- 前端只展示，不提交权威 hash；前端传 `expectedPayloadHash` 仅用于并发校验，服务端必须复算。
- 若 `payloadHash` 不一致：审批 `INVALIDATED`，业务对象回 `DRAFT`（或 `PENDING_APPROVAL` 撤回），返回 `GRANT_APPROVAL_PAYLOAD_MISMATCH` / `APPROVAL_PAYLOAD_MISMATCH` 409。

### 1.4 审批 API 契约（建议）

> 现状：`GET /api/v1/approvals` 与 `POST /api/v1/approvals/:id/decide` 已存在（`governance/src/v1.ts` L365–377），但**没有创建 API**，decide 只更新状态、不校验 kind/payloadHash/expiry/SoD/nonce；`approvals` 表也没有 `payload`/`requester`/`activation_state`/`decided_at` 字段。

#### 1.4.1 创建审批

```http
POST /api/v1/approvals
```

请求（由领域服务调用；不建议浏览器直连）：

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
  "idempotencyKey": "grant-submit:agr_001:1"
}
```

响应 `201`：

```json
{
  "approvalId": "apr.<ulid>",
  "status": "PENDING",
  "kind": "market-agent-grant",
  "payloadHash": "sha256:...",
  "createdAt": "2026-11-12T08:00:00Z"
}
```

规则：

1. **事务边界**：在治理面同一 PG 内，建议 SEC 提供进程内 `createApproval(tx, input)`，由 MKT 在创建 `market_grant(DRAFT)` 的同一事务中调用，避免“Grant 已建、审批未建”或反向悬挂。若未来拆服务，必须改为 outbox + `Idempotency-Key`，不得跨库两阶段提交。
2. **幂等**：`(tenantId, kind, subjectRef, payloadHash)` 唯一；同键同载荷返回首个 `approvalId`（200 或 201 均可，但要固定语义）；同键异载荷 `IDEMPOTENT_CONFLICT` 409。
3. **权限**：创建者必须是已注册的领域服务身份（`sec.approval.create` 或对应 `mkt.*.request`），不能由普通用户伪造 requester；`requester` 由服务端从身份上下文生成。
4. **kind 校验**：`kind` 必须在 `sec_action_registry` / kind allowlist 中为 `REGISTERED` 或 `PROPOSED_NOT_REGISTERED`（仅设计/灰度）；`market-install` 为 `DEPRECATED`，拒绝新创建。
5. **时效**：`expiresAt` 必须晚于当前时间；过期后创建返回 `APPROVAL_EXPIRED_WINDOW` 400/409。
6. **错误码**：`APPROVAL_KIND_UNKNOWN`、`APPROVAL_SUBJECT_INVALID`、`APPROVAL_PAYLOAD_HASH_MISMATCH`、`APPROVAL_EXPIRES_INVALID`、`APPROVAL_DUPLICATE`、`ACTION_NOT_REGISTERED`、`AUTHZ_DENIED`。

#### 1.4.2 列表与详情

```http
GET /api/v1/approvals?kind=&status=&tenantId=&subjectRef=&q=&cursor=
GET /api/v1/approvals/{approvalId}
```

`ApprovalDetail` 至少返回：

```json
{
  "approvalId": "apr.<ulid>",
  "tenantId": "tenant-a",
  "kind": "market-agent-grant",
  "approvalType": "market-agent-grant",
  "subjectType": "USAGE_GRANT",
  "subjectRef": "agr_001",
  "requester": { "principalId": "usr.……", "displayName": "……", "orgPositionIds": ["pos.……"] },
  "payload": { "...": "canonical proposal" },
  "payloadHashExpected": "sha256:...",
  "payloadHashCurrent": "sha256:...",
  "payloadHashResult": "MATCH",
  "policyVersion": "pol_20261112",
  "status": "PENDING",
  "activationState": "N/A",
  "expiresAt": "2026-11-13T08:00:00Z",
  "decidedAt": null,
  "decision": null,
  "activationReceipt": null,
  "riskChange": { "before": "MEDIUM", "after": "HIGH" },
  "diff": { "...": "服务端生成的前后差异" },
  "auditRefs": ["evt_..."]
}
```

- `kind` 是 API 字段；物理列建议继续用 `approvals.approval_type`（见 §3），不要同时维护 `kind` 与 `approval_type` 两个权威字段。
- `diff`/`riskChange` 由服务端生成；前端不自行推断。
- 列表必须支持 `kind/status/tenantId/subjectRef/cursor`，并返回 `{items,nextCursor}`；现状 `GET /api/v1/approvals` 无筛选、无分页，需 EXTEND。
- 租户隔离：非本租户对象统一 404/403，不泄露存在性。

#### 1.4.3 决策

```http
POST /api/v1/approvals/{approvalId}/decide
```

请求：

```json
{
  "decision": "APPROVE | REJECT",
  "expectedPayloadHash": "sha256:...",
  "nonce": "一次性 nonce（由 SEC 在详情/待办中下发）",
  "reason": "……"
}
```

规则：

1. 状态 CAS：仅 `PENDING` 可决策；`APPROVED/REJECTED/EXPIRED/INVALIDATED/WITHDRAWN` 返回 409 `APPROVAL_NOT_PENDING` / `APPROVAL_ALREADY_DECIDED`。
2. 服务端复算 `payloadHashCurrent`；与 `expectedPayloadHash` 不一致 → 409 `GRANT_APPROVAL_PAYLOAD_MISMATCH`，审批 `INVALIDATED`，业务对象回 `DRAFT`。
3. 校验 `expiresAt`；过期 → 409 `APPROVAL_EXPIRED`。
4. 职责分离：`requester.principalId != approver.principalId`；批量/租户级要求两名不同审批人（OQ-SEC-14），否则 403 `APPROVAL_SOD_VIOLATION`。
5. nonce：服务端生成/下发，存 hash，不存明文；`(approvalId, nonce_hash)` 唯一；重复决策返回首次结果，无第二次副作用（幂等）。
6. 决策写入 `approval_decisions` 与 `approvals.status` 同一事务；`decidedAt` 由服务端写；发 outbox 事件（供审计/业务消费）。
7. 决策成功后：
   - `market-listing-review`：MKT 发布 Listing；`activationState` 可按 Listing 发布结果填 `ACTIVE/FAILED`（若采用通用回执）。
   - `market-agent-grant`：`activationState=ACTIVATION_PENDING`；Grant 仍为 `PENDING_APPROVAL`，等 MKT 激活回执后才 `ACTIVE`。
   - `market-automation-subscribe`：同上，订阅等激活回执后 `ACTIVE`。
   - `market-grant-bulk-revoke`：创建批量执行任务，状态 `EXECUTING`；逐项回执走 `BulkRevocationItem`。
8. 兼容：旧调用方传 `approve/reject` 或 `approved/rejected` 时，SEC 适配层接受并在一个发布周期内映射到 `APPROVE/REJECT`；响应状态统一大写。现状两个 API 的输入枚举不一致（`governance/src/v1.ts` 用 `approve|reject`；`governance/src/approvals.ts` 用 `approved|rejected`），必须在 SEC 适配层收敛。

#### 1.4.4 撤回

建议新增（PD 现有 Grant 状态机有“撤回/参数变更”，但没有审批侧撤回）：

```http
POST /api/v1/approvals/{approvalId}/withdraw
```

- 仅 `PENDING` 可撤回；置 `WITHDRAWN`，业务对象回 `DRAFT`；审计 `APPROVAL_WITHDRAWN`。
- 若 MVP 不做撤回，需在契约中明确“参数变更只能新建审批，旧审批置 INVALIDATED”，不要让 UI 暗示可以撤回。

### 1.5 审批生命周期

**两层状态必须分开**：

- `approval.status`：审批决策状态。
- `approval.activation_state`：审批通过后的跨模块生效状态。
- `grant.status` / `subscription.status`：业务对象状态，由 MKT 权威。

| `approval.status` | 进入 | 可执行 | 退出 | 说明 |
|---|---|---|---|---|
| `PENDING` | 创建成功 | 决策、撤回、过期扫描 | `APPROVED`/`REJECTED`/`EXPIRED`/`INVALIDATED`/`WITHDRAWN` | payload 不可变；变更即新审批 |
| `APPROVED` | 决策通过 | 等待激活、查询回执、重试激活 | 保持 `APPROVED`；`activationState` 变化 | 审批通过 ≠ 业务生效 |
| `REJECTED` | 决策驳回 | 只读 | 终态 | 业务对象 `REJECTED` |
| `EXPIRED` | 决策窗口到期 | 只读 | 终态 | 需新审批 |
| `INVALIDATED` | payload/target/版本变化、撤销优先、激活前参数变化 | 只读 | 终态 | 业务对象回 `DRAFT` 或重新提交 |
| `WITHDRAWN`（建议） | 申请人撤回 | 只读 | 终态 | 若不做，需显式说明 |

| `activationState` | 含义 | 后续 |
|---|---|---|
| `N/A` | 该 kind 不需要跨模块激活（如纯 Listing 审核可立即完成） | — |
| `ACTIVATION_PENDING` | 审批已通过，等待 MKT 激活/回执 | `ACTIVE` / `ACTIVATION_FAILED` / `RECEIPT_LOST` / `PARAM_CHANGED` |
| `ACTIVE` | MKT 回执成功且业务对象已生效 | 终态；后续撤销是另一条链 |
| `ACTIVATION_FAILED` | MKT 明确失败（版本/能力/环境/参数） | 可重试；参数变化则重新审批 |
| `RECEIPT_LOST` | 超过 `activationDeadline` 未收到回执 | 可幂等查询；查到后转 ACTIVE/FAILED；**不是成功** |
| `PARAM_CHANGED` | 激活前参数变化 | 旧审批 `INVALIDATED`；重新提交 |

**关键约束**：

1. `expiresAt` 是**决策截止时间**，不是激活截止时间；审批通过后另设 `activationDeadline`（建议 60s，可配）。PD 的“轮询 2s×5 → 超时显示 RECEIPT_LOST”只能作为 UI 降频策略，**LOST 必须由服务端按 deadline 判定**，不能由浏览器计时器判定。
2. `APPROVED` 后不允许再次决策；只允许“查询回执/重试激活/参数变化后重新审批”。
3. 激活失败若为瞬态（环境不可用），允许用同一 `approvalId` 重试，`ActivationReceipt` 幂等；若 payload 变化，必须新审批。
4. 审批与撤销并发：撤销优先（安全侧）；审批方收到 409 `GRANT_CONCURRENT_STATE`，不得把已撤销对象改回 ACTIVE。

### 1.6 本节核查结论

| ID | 结论 | 说明 |
|---|---|---|
| SEC-JC-01 | **不一致** | ADR-13 三类 kind vs PD 四类；`market-grant-bulk-revoke` 缺 ADR/注册表依据 |
| SEC-JC-02 | **缺口** | 无审批创建 API/事务边界/幂等契约 |
| SEC-JC-03 | **不一致** | `approvals` 字段不足；两套既有 API 的决策枚举与状态大小写冲突 |
| SEC-JC-04 | **缺口** | `market-listing-review` payload/canonical schema 未定义 |
| SEC-JC-05 | **部分** | grant/subscribe payload 已定义，但审批后激活阶段缺失（直达 ACTIVE） |
| SEC-JC-06 | **缺口** | bulk payload/impactSnapshot/执行/重试/关闭条件未定义 |
| SEC-JC-07 | **缺口** | 新 Action（`sec.revocation.approve`、`mkt.grant.bulk-revoke.request`、`sec.approval.*`、`sec.principal.*` 等）未注册 |
| SEC-JC-08 | **部分** | 生命周期缺 WITHDRAWN/激活截止/重试/撤回语义 |
| SEC-JC-09 | **部分** | payloadHash 计算责任与 canonical 规则需统一 |
| SEC-JC-10 | **部分** | `market-install` 历史只读映射存在被误读为“等价迁移”的风险（见 §10 OQ-SEC-09） |

---

## 2. ActivationReceipt 契约

### 2.1 为什么必须有

PD-SEC 的核心产品承诺是“**审批通过 ≠ 已生效**”：`APPROVED` 后显示 `ACTIVATION_PENDING`，只有 MKT 回执 `ACTIVE` 才显示已激活；回执丢失显示 `RECEIPT_LOST`，不显示成功。Architect 契约目前没有这个对象：

- `usage-grant-contract.md` §4：`PENDING_APPROVAL → ACTIVE: SEC 审批通过 + payloadHash 一致`；
- `automation-subscription-contract.md` §4：`PENDING_APPROVAL → ACTIVE: SEC 审批通过且 payloadHash 一致`；
- 两者都没有“审批已通过、激活未完成/丢失”的状态，也没有 MKT → SEC 的回执事件/API。

这是 **P0 契约断层**：不是 PD 多做了一层 UI，而是 Architect 状态机少了一个真实跨模块阶段。

### 2.2 权威与传输模型

| 对象/动作 | 权威 | 说明 |
|---|---|---|
| Approval / Decision / nonce | SEC | 审批事实；不被 MKT 覆盖 |
| Grant / Subscription / Listing 激活结果 | MKT | MKT 二次校验版本/能力/环境/参数后决定 ACTIVE/FAILED |
| ActivationReceipt | MKT 生产、SEC 只读投影 | SEC 记录/展示回执，不自行判定“已生效” |
| 传输 | MKT outbox 事件 + SEC 消费；SEC 查询时可按 approvalId 向 MKT 做幂等对账 | 不跨域直接写表；不让浏览器提交回执 |

**建议事件**：`market.activation.receipt.v1`

```json
{
  "eventId": "evt_...",
  "tenantId": "tenant-a",
  "approvalId": "apr_...",
  "subjectType": "USAGE_GRANT | AUTOMATION_SUBSCRIPTION | LISTING",
  "subjectId": "agr_...",
  "payloadHash": "sha256:...",
  "state": "RECEIVED | FAILED",
  "mktStatus": "ACTIVE | FAILED | PARAM_CHANGED",
  "failureCode": null,
  "failureReason": null,
  "occurredAt": "2026-11-12T08:00:08Z",
  "sourceService": "mkt",
  "receiptDigest": "sha256:...",
  "signature": { "alg": "ed25519", "keyId": "key.mkt-receipt-1", "purpose": "activation-receipt", "value": "..." }
}
```

- 同一事务内：MKT 更新 Grant/订阅为 `ACTIVE`（或失败） + 写 outbox 回执；避免“状态已变、回执未发”。
- SEC 消费幂等：`(tenantId, approvalId, payloadHash)` 唯一；重复事件只更新 `lastReceivedAt`，不重复激活、不重复审计“已生效”。
- 回执签名建议使用服务身份密钥（与 Release/Manifest 密钥分 purpose）；最低要求是 mTLS 服务身份 + `receiptDigest`。若暂不做签名，必须在契约中标注 `INTEGRITY_LEVEL=SERVICE_IDENTITY`，且 SEC 只接受来自 MKT 服务身份的事件。
- SEC 查询对账：`GET /api/v1/market/activation-receipts?approvalId=`（MKT 侧只读 API）或 SEC 通过内部服务查询；SEC 不直读 MKT 表。

### 2.3 `ActivationReceipt` 数据模型（建议）

```text
sec_activation_receipt
  receipt_id           TEXT PK                 -- act.<ulid>
  tenant_id            TEXT NOT NULL
  approval_id          TEXT NOT NULL REFERENCES approvals(id)
  subject_type         TEXT NOT NULL            -- USAGE_GRANT|AUTOMATION_SUBSCRIPTION|LISTING
  subject_id           TEXT NOT NULL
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
  evidence_ref         TEXT
  attempt              INT NOT NULL DEFAULT 1
  UNIQUE (tenant_id, approval_id, payload_hash)
```

- `state` 是“回执投递状态”；`mkt_status` 是“业务结果”。二者不可合并：`RECEIVED + FAILED` 是合法组合（回执到了，但激活失败）；`RECEIVED + ACTIVE` 才是成功。
- `LOST` 是**服务端按 `deadline_at` 推导的可变状态**，不是终态；后续查询到回执可转 `RECEIVED/FAILED`。`deadline_at` 默认 60s（可配），不与审批 `expiresAt` 混用。
- `receiptDigest` = digest(canonical(receipt 去掉 `receiptDigest`/`signature`))；用于审计与幂等。
- 若 MKT 暂时无法给出 `subjectType`，至少存 `subjectId` 与 `grantId/subscriptionId/listingId` 之一；不要用 `grantId` 字段硬编码所有 kind。

### 2.4 回执状态机

```
PENDING --(MKT success, mktStatus=ACTIVE)--> RECEIVED(ACTIVE)
PENDING --(MKT failure)-------------------> FAILED
PENDING --(deadline passed, no receipt)---> LOST
LOST    --(later query finds receipt)-----> RECEIVED / FAILED
RECEIVED/FAILED ---------------------------> terminal（业务后续撤销是另一条链）
```

- `PENDING` 期间 UI 显示“审批通过 · 等待激活”，不显示已授权。
- `LOST` 期间 UI 显示“回执丢失 · 可按 approvalId 重查”，不显示成功。
- `FAILED` 显示失败码/原因；若 `failureCode=PARAM_CHANGED`，审批置 `INVALIDATED`，业务对象回 `DRAFT`。
- 重试激活不新建 approval；同一 `(approvalId,payloadHash)` 重试只更新 `attempt` 与时间。

### 2.5 API

```http
GET /api/v1/approvals/{approvalId}/activation-receipt
GET /api/v1/approvals/{approvalId}/activation-receipt?refresh=1
```

- `200` 返回回执读模型（含 `state/mktStatus/failureCode/lastQueriedAt/evidenceRef`）；即使 `state=LOST` 也返回 200，**不要用 409/504 表达“丢失”**，否则监控与前端会把业务状态当传输错误。
- `202` 仅在 `refresh=1` 且上游对账被受理、尚未返回结果时使用；响应体带 `state=PENDING` 与 `retryAfterMs`。
- `503 ACTIVATION_RECEIPT_UNAVAILABLE` 表示 SEC 读模型/上游不可用，不是激活失败。
- `404` 审批不存在或无权（统一，不泄露）。
- 错误码建议：`ACTIVATION_RECEIPT_LOST`（仅用于“要求成功”的客户端/命令，不用于 GET 读模型）、`ACTIVATION_FAILED`、`ACTIVATION_PARAM_CHANGED`、`ACTIVATION_RECEIPT_UNAVAILABLE`、`ACTIVATION_RECEIPT_FORBIDDEN`。

### 2.6 对现有契约的最小修改

| 契约 | 修改 |
|---|---|
| `usage-grant-contract.md` §4/§5.2 | `PENDING_APPROVAL` 增加子状态 `activationState=ACTIVATION_PENDING`；只有 MKT 回执 `ACTIVE` 才转 `ACTIVE`；补 `ACTIVATION_FAILED/RECEIPT_LOST/PARAM_CHANGED`；明确 `APPROVED` 不等于 `ACTIVE` |
| `automation-subscription-contract.md` §4/§5 | 同上；订阅 ACTIVE 也必须有回执，不能只在 Grant 上做 |
| `architecture-design-package.md` §5.5 | 增加 SEC activation-receipt/approval API；不要只列 MKT API |
| 新增 `sec-approval-lifecycle-and-activation-receipt.md` | 把 §1–§2 的 kind/payload/hash/lifecycle/receipt/API 固化为一份 proposed 契约 |

### 2.7 本节核查结论

| ID | 结论 | 说明 |
|---|---|---|
| ACT-JC-01 | **缺口** | 无 ActivationReceipt 表/事件/API/错误码 |
| ACT-JC-02 | **不一致** | usage-grant/subscription 状态机无激活阶段，直接 ACTIVE，与 PD 回执模型冲突 |
| ACT-JC-03 | **部分** | PD 回执模型只覆盖 Grant；订阅/Listing 未覆盖；建议通用 `subjectType` |
| ACT-JC-04 | **部分** | `state`/`mktStatus`/`RECEIPT_LOST` 终态语义未定义；客户端计时器会误判 |
| ACT-JC-05 | **缺口** | 传输/签名/幂等/错误码未定义 |
| ACT-JC-06 | **一致** | `(approvalId,payloadHash)` 幂等键在 PD 文档内部一致 |

---

## 3. `approvals` 扩展 + `approval` 退役的 Migration 顺序

### 3.1 现状事实（已核实）

```text
approvals（migration-v31-detailed.sql L132–143）
  id TEXT PK, tenant_id, approval_type, subject_ref, payload_hash,
  policy_version, status DEFAULT 'pending', expires_at, created_at
  -- 无 payload/requester/decided_at/kind/nonce/activation_state/idempotency

approval_decisions（同文件 L145–153）
  id TEXT PK, approval_id FK, approver_id, decision, reason,
  decided_at, decision_signature
  -- 无 tenant_id、无 nonce、decision 值无约束

approval（migration-p2.sql L38；schema.sql L224）
  id BIGSERIAL PK, requester, tool, reason, status DEFAULT 'pending',
  decided_by, created_at, decided_at
```

消费者/调用方：

| 调用方 | 表/端点 | 现状 |
|---|---|---|
| `governance/src/approvals.ts` L6–47 | `approval`，`/approvals` | 移动审批：创建/列表/决策；决策输入 `approved/rejected` |
| `governance/src/v1.ts` L365–377 | `approvals`，`/api/v1/approvals` | 仅 GET + decide；决策输入 `approve/reject`；无创建 |
| `web-legacy/src/pages/Approvals.tsx` L13–30 | `/approvals` | 旧移动审批 UI |
| Console `GovernanceChainPages.tsx` | `/api/v1/package-releases` | 发布审批**不走**这两张表 |

**结论**：`approval` 不是“没人用的历史表”，`web-legacy` 与 `governance/src/approvals.ts` 仍在用；退役必须带桥接，不能直接 DROP。

### 3.2 `approvals` 目标字段（建议）

| 字段 | 处理 | 说明 |
|---|---|---|
| `approval_type` | 保留，作为物理 `kind` | API 暴露 `kind` 别名；**不要再加一个 `kind` 列**，避免双权威 |
| `subject_type` | 新增 | `USAGE_GRANT/AUTOMATION_SUBSCRIPTION/LISTING/BULK_REVOCATION` |
| `subject_ref` | 保留 | Grant/Subscription/Listing/Bulk 的 ID |
| `requester_principal_id` / `requester_json` | 新增 | 服务端身份快照；不信任客户端 |
| `payload` | 新增 JSONB | canonical proposal 原文 |
| `payload_hash` | 保留 = expected | 领域服务提交；SEC 复算 |
| `payload_hash_current` | 新增 | 决策时复算 |
| `payload_hash_result` | 新增 | `MATCH/MISMATCH/UNKNOWN` |
| `status` | 规范化 | 目标 `PENDING/APPROVED/REJECTED/EXPIRED/INVALIDATED/WITHDRAWN`；历史小写先映射 |
| `invalid_reason` | 新增 | 参数变化/冲突/撤销优先 |
| `activation_state` | 新增 | 见 §1.5 |
| `nonce_hash` | 新增 | 一次性；不存明文 |
| `decided_at` | 新增 | `approvals` 目前没有 |
| `idempotency_key` | 新增 | `(tenant_id, idempotency_key)` 唯一 |
| `risk_level` / `risk_summary` | 新增（可选） | P3 风险变化展示 |
| `created_at` / `updated_at` | 保留/新增 | 列表排序与审计 |

`approval_decisions` 扩展：

- 新增 `nonce_hash`、`tenant_id`（便于租户索引；也可通过 join 获取，但批量审计需要）。
- `decision` 值统一为 `APPROVE/REJECT`；旧值在适配层映射。
- `(approval_id, nonce_hash)` 唯一（`nonce_hash` 为空的历史行不参与）。
- `decision_signature` 保留；若未来做签名决策，补 `signed_at`。

### 3.3 Migration 顺序（expand / migrate / contract）

> 原则：先加后改、双读双写、最后退役；任何一步失败可以用 feature flag 回退，不 DROP 数据。

| 阶段 | 迁移/动作 | 行为 | 回滚 |
|---|---|---|---|
| M0 预检 | 只读统计 `approval`/`approvals` 行数、状态值、租户分布；备份 | 不改变行为 | 无 |
| M1 Action/kind 注册 | 建 `sec_action_registry`，种入四类 kind 与 Action（含 `PROPOSED_NOT_REGISTERED`） | 只影响校验 allowlist | 删除种子/关闭校验 |
| M2 `approvals` 加列 | 加 §3.2 字段（nullable）、索引 `(tenant_id, approval_type, status, created_at)`、`(subject_ref)` | 旧代码不受影响 | 保留列即可 |
| M3 历史规范化 | `UPDATE approvals SET status=UPPER(status)`；未知状态映射 `UNKNOWN` + 审计；补 `created_at/updated_at` | 新旧 API 都能读大写；旧代码需适配大小写 | 保留原始 `status_raw` 快照 |
| M4 `approval` 桥接 | 建 `legacy_approval_map(legacy_id, approval_id)`；用 Node 脚本按 canonicalJson 回填 `approvals`/`approval_decisions` | 移动审批历史可在新表查 | 停止桥接，旧表仍在 |
| M5 审计表 | 建 `sec_audit_event`/`sec_audit_link`；先双写关键审批事件 | 不改业务路径 | 关闭双写 |
| M6 ActivationReceipt | 建 `sec_activation_receipt`；MKT 回执事件开始写入 | 只影响新 kind | 关闭消费 |
| M7 Principal | 建 `sec_principal`/`sec_org_position`/`sec_org_position_member`/`sec_principal_sync_exception` | 只读投影；不写主数据 | 停同步 |
| M8 Bulk/Wave | 建 `sec_bulk_revocation`/`_item`、`sec_revocation_wave`（读模型） | 批量 kind 生效 | 停执行任务 |
| M9 Keys | 建 `sec_key`/`sec_trust_anchor`/`sec_verify_event`；仅 Release purpose 有实现 | 未实现 purpose 禁用 | 回退信任库 |
| M10 冻结 `approval` | 停写旧表；移动 API 改为读写 `approvals`；`approval` 只读 | 旧 UI 仍可用 | 重新开启旧写 |
| M11 退役 | 保留一个发布周期后，`RENAME approval TO approval_legacy` 或 DROP（需 Human 批准 + 备份） | 历史只读 | 恢复备份/改名 |

**回填规则**（M4，必须用 Node 脚本，不能用 SQL 拼 hash）：

```text
approval.id BIGSERIAL
  → approvals.id = 'apr.legacy.' + id
  → approval_type = 'legacy.mobile-tool-approval'
  → subject_type = 'TOOL_ACTION'
  → subject_ref = 'tool:' + approval.tool
  → payload = { tool, reason }
  → payload_hash = canonicalDigest(payload)   // 用 compiler.ts::canonicalJson
  → requester_json = { displayName: approval.requester }
  → status = map(approval.status): pending→PENDING, approved→APPROVED,
             rejected→REJECTED, 其他→UNKNOWN
  → decided_at = approval.decided_at
  → idempotency_key = 'legacy:approval:' + id
  → legacy_approval_map(legacy_id, approval_id)
```

- `approval_decisions` 对已决行插入 `approver_id=decided_by`、`decision=APPROVE/REJECT`、`reason`、`decided_at`；`nonce_hash` 为空。
- 同一 `legacy_id` 重跑必须幂等（`ON CONFLICT DO NOTHING` 或先查映射）。

### 3.4 状态/决策枚举收敛

| 来源 | 现在 | 目标 |
|---|---|---|
| `approvals.status` | `pending/approved/rejected` 小写 | `PENDING/APPROVED/REJECTED/EXPIRED/INVALIDATED/WITHDRAWN` |
| `approval.status` | `pending/approved/rejected` 小写 | 桥接映射；不再新增 |
| `v1.ts` decide 输入 | `approve/reject` | 接受 `APPROVE/REJECT`；兼容旧值 |
| `approvals.ts` decide 输入 | `approved/rejected` | 接受 `APPROVE/REJECT`；兼容旧值 |
| `approval_decisions.decision` | 无约束 | `APPROVE/REJECT` + CHECK |

**注意**：不要只改 API 不改 DB，否则同一张表会同时出现大小写；也不要只改 DB 不改旧 API，否则 `v1.ts` 的 `UPDATE ... status=$2` 会写入小写。必须 M3 + 适配层同批发布。

### 3.5 与 C-07 共享 Migration 顺序

- **SEC 先行**：M1（Action/kind）+ M2～M5（approvals/audit）必须先于任何创建审批的域（MKT Grant/订阅、SEC Bulk）。
- **FLT 池/资源先行**：`execution_pool`/`dsh_resource` 的 FLT Migration 必须先于 MKT 订阅（`poolSelector.poolId`）与 AUTO 调度器；MKT Migration **不得**再创建 `market_pool`/`market_pool_member`。
- RUN/GW 的具体位置按 Manager 的 C-07 顺序；本文件只要求“SEC 与 FLT 的上述表不晚于 MKT/AUTO 消费方”。
- 所有 SEC Migration 进入共享串行顺序，禁止与 AST/RBR/FLT/MKT 迁移并发抢跑；回滚用 feature flag + 保留列，不在首个版本 DROP。

### 3.6 本节核查结论

| ID | 结论 | 说明 |
|---|---|---|
| MIG-JC-01 | **不一致** | `approvals` 字段不足；`approval_decisions` 无 nonce/tenant；`decided_at` 缺失 |
| MIG-JC-02 | **不一致** | `approval` 与 `approvals` 两套 ID/字段/消费者不同；退役顺序未定义 |
| MIG-JC-03 | **部分** | 状态/决策大小写迁移未定义；历史行可能混合 |
| MIG-JC-04 | **缺口** | activation/bulk/wave/principal/action/audit 表创建顺序未定义 |
| MIG-JC-05 | **不一致** | C-07 共享顺序未包含 SEC 扩展与 FLT 池迁移；MKT 仍可能先建池 |
| MIG-JC-06 | **一致** | 可用 expand/contract；先加列、双读双写、最后退役，技术上可行 |

---

## 4. Principal / Action / Audit 读模型

### 4.1 Principal（P09）

**结论：部分/缺口。** PD 的字段方向可落地，但 Architect 没有表/API/同步来源契约，且有 3 个语义要收敛。

建议表：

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
  source_version/digest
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
  code                TEXT NOT NULL            -- STALE/MISSING_POSITION/...
  detail              JSONB
  occurred_at         TIMESTAMPTZ
  resolved_at         TIMESTAMPTZ
```

语义收敛：

1. **`source` 不要包含 `MKT_PROJECTION`**：SEC 是岗位权威（OQ-28），MKT 只做只读投影；把 `MKT_PROJECTION` 作为 SEC Principal 的来源会形成“SEC 从 MKT 反向取身份”的循环。若历史导入需要，标 `legacy=true` 并限定只读。
2. **`status` 与 `syncStatus` 分开**：`status` 是身份生命周期；`syncStatus` 是同步新鲜度。`ACTIVE + STALE` 表示“主体仍有效但同步过期”，不能渲染为 `ACTIVE` 的绿色有效；`UNKNOWN` 只在来源完全不可判定时使用。建议读模型加 `effectiveStatus = f(status, syncStatus)`，由服务端计算。
3. **`orgPositionIds[]` 是派生值**：不要在 `sec_principal` 存 JSON 数组作为权威；由 `sec_org_position_member` 聚合。PD 的 `related.{grants,leases,toolGrants,tasks}` 是跨域只读计数，必须带 `asOf`，不能作为授权依据。
4. **`resync` 是诊断命令**：`POST /api/v1/sec/principals/{id}/resync` 只触发一次来源重查，不写企业主数据；按 `(source,sourceVersion,sourceDigest)` 幂等；限流 + 审计；来源不可达返回 503 `PRINCIPAL_SYNC_UNAVAILABLE`，不要伪造成功。
5. **租户隔离**：`(tenant_id, source, principal_id)` 唯一；跨租户默认 404；DSH_RESOURCE 通过 `resourceId` 关联 FLT，不由 SEC 复制资源事实。

API：

```http
GET /api/v1/sec/principals?type=&source=&status=&org=&q=&cursor=
GET /api/v1/sec/principals/{principalId}
POST /api/v1/sec/principals/{principalId}/resync
```

### 4.2 Action 注册表（P10）

**结论：缺口。** Architect 只在影响方案里说“约 25 个 Action”，没有表、种子或 API；PD 页面直接依赖 `actionName/module/risk/registrationStatus/approvalKind`。

建议表：

```text
sec_action_registry
  action_name         TEXT PK                  -- mkt.grant.read
  module              TEXT NOT NULL            -- MKT|AUTO|SEC|RUN|FLT|GW|DELIV|AST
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

规则：

1. **唯一注册表在 SEC**；MKT/FLT 只提案，不直接写。`PROPOSED_NOT_REGISTERED` 可用于 UI 展示与设计评审，但**不能用于新决策/新命令**（否则 403 `ACTION_NOT_REGISTERED`）。
2. **`market-install` 标 `DEPRECATED`**，只读历史；不得作为新 kind/新 Action 创建。
3. **命名规则**：`<module>.<resource>.<verb>`；命令与读权限分开（`mkt.grant.revoke` vs `mkt.grant.read`）；审批权限单独（`mkt.grant.approve` / `sec.revocation.approve`）。
4. **建议种子（节选）**：
   - SEC：`sec.approval.read/create/decide`、`sec.principal.read/sync`、`sec.revocation.read/approve`、`sec.key.read/manage`、`sec.action.read`、`sec.audit.read/export`。
   - MKT：`mkt.grant.read/request/revoke/approve`、`mkt.grant.bulk-revoke.request`、`mkt.revocation.read/manage`（PD 提案；读权限建议后续收敛为 `sec.revocation.read`）、`mkt.automation.subscribe/approve/manage/read/trigger/terminate/review`、`mkt.listing.review`、`mkt.catalog.read`、`mkt.task.start`。
   - FLT：`mkt.pool.read/manage`、`mkt.resource.read/manage`、`dsh.resource.register/attest/heartbeat`。
5. **命名冲突需收敛**：PD-SEC P03/P04 用 `mkt.revocation.read`，但页面归 SEC 治理中心；建议读模型用 `sec.revocation.read`，命令仍 `mkt.grant.revoke`，审批用 `sec.revocation.approve`。如坚持 `mkt.revocation.read`，必须在契约中说明“SEC 页面消费 MKT 读权限”，并保证租户/角色投影一致。

API：

```http
GET /api/v1/sec/actions?module=&status=&risk=&deprecated=&cursor=
```

只读；注册写入口不在 UI（运维/迁移脚本）。

### 4.3 审计读模型（P11）

**结论：缺口。** 现状只有：

- `authz_log`（`schema.sql` L176–185）：`user_id/resource/action/data_scope/allowed/when_ts`，只能回答“某次授权允许/拒绝”，不能承载完整审计链。
- `normalized_run_event`（`migration-v31-events.sql` L3–25）：运行事件，偏 TaskRun，不是通用审计账本。

PD 需要 Principal → Approval → Decision → Grant → Activation → Session → ToolGrant → Revocation → Termination 的关联检索、缺环显式标注、完整性元数据。建议：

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

1. **append-only**：运行账号只有 INSERT/SELECT，无 UPDATE/DELETE；修正用新事件 + 引用旧事件，不改写。
2. **关联检索**：P11 按 `principalId/approvalId/grantId/sessionId/toolGrantId/waveId` 查 `sec_audit_link`，再 join `sec_audit_event`；缺环返回 `missingLinks[]`，不推断。
3. **跨域**：MKT/RUN/GW 写各自 outbox，SEC 消费者落 `sec_audit_event`；SEC 不直接写 MKT/RUN 表。事件必须带 `tenantId/traceId/requestId` 与对象 ID/digest。
4. **完整性**：`payload_digest` + 可选 hash chain；不要让审计事件包含敏感原文；敏感查看另授权。
5. **保留/导出**：保留期与分区策略待 SEC/Human（OQ-SEC-10）；导出独立工作区，`sec.audit.export` 再授权，导出行为本身审计。
6. **不要用 `authz_log` 替代审计账本**：它没有 requestId/traceId/对象链，也没有 append-only 约束；可以作为审计的一个来源表，但不是 P11 的主表。

### 4.4 本节核查结论

| ID | 结论 | 说明 |
|---|---|---|
| PAA-JC-01 | **缺口** | Principal/岗位/同步异常表与 API 缺失 |
| PAA-JC-02 | **部分** | source/status/syncStatus 语义重叠；MKT projection 权威性；related counts 需 asOf |
| PAA-JC-03 | **缺口** | Action 注册表/种子/API 缺失；`sec.*` 未枚举 |
| PAA-JC-04 | **部分** | `mkt.revocation.read` vs `sec.*` 命名需收敛 |
| PAA-JC-05 | **缺口** | 通用审计事件/链接表缺失；`authz_log` 不可替代 |
| PAA-JC-06 | **部分** | 审计导出/保留/敏感原文未定义（OQ-SEC-10） |

---

## 5. FLT D5 契约化

### 5.1 决策复述

D5（Lead 2026-11-12）：

1. 池成员**动态派生、不物化**；资源吊销/证明过期自动从所有池排除，无窗口。
2. 仅**调度时点**物化 `dispatchDecision`（审计/幂等），不物化成员名单。
3. 容量按**资源全局并发**扣减；池页只写“本池成员可供并发”，标注“跨池不可相加”。
4. **不提供**手工加/移成员；移除=改标签/修复资源/复证。
5. 资源详情补“匹配的池”反查。

### 5.2 必须删除/降级的物化

| 文档 | 现状 | 结论 | 建议 |
|---|---|---|---|
| `architecture-design-package.md` §5.4 | `market_pool` / `market_pool_member` 表；ER `MARKET_POOL ||--o{ MARKET_POOL_MEMBER` | **不一致** | 删除 `market_pool_member`；池表改 `execution_pool` 归 FLT；ER 改为“池—资源”派生关系，不画物化成员 |
| `tech-solution-v1.2-changes.md` §3.2 | 支撑表 `pool_member`（“标签匹配冗余”） | **不一致** | 删除或降级为带 TTL 的只读缓存；默认不建 |
| `tech-solution-v1.2-changes.md` §3.3 | ER `EXECUTION_POOL ||--o{ POOL_MEMBER` | **不一致** | 删除该关系；成员由查询派生 |
| `execution-pool-and-dsh-registration.md` §3.2 | 文字说“池成员 = 同时满足…”但未明确“不物化” | **部分** | 增加不变量：`EP-INV-08 成员关系不物化；任何表不得作为成员权威` |
| `scheduling-and-capacity.md` §4.3 | `dispatchDecision.considered[].reason` 单字符串 | **部分** | 扩展为 `checks[]/exclusionCodes[]`，见 §5.4 |

**建议新增不变量**：

- `EP-INV-08`：池成员是查询结果，不是持久化关系；`market_pool_member`/`pool_member` 不得作为授权、候选或容量权威。
- `EP-INV-09`：候选判定由服务端统一实现；前端不得用标签自行计算成员/候选。
- `EP-INV-10`：`dispatchDecision` 是唯一允许的“时点物化”，只用于审计/幂等，不作为成员名单回放。

### 5.3 候选判定：`member` 与 `eligible` 必须分开

PD-FLT 目前用 `member = boolean` 表示“全部 checks 通过”，但调度候选还需要 Assignment ready、容量、合规等条件。若把“池成员”和“可调度候选”合成一个布尔，会出现：

- 池成员页显示“成员”，但实际不可调度（Assignment 未 ready/容量满）；
- 调度器排除原因与页面原因不一致；
- 审计无法解释“为什么成员没被选中”。

建议：

| 概念 | 定义 | 用途 |
|---|---|---|
| `member` | tenant ∧ fleetTags ∧ runtime 兼容 ∧ REGISTERED ∧ attestation 有效 ∧ 心跳/drift 正常 | 池成员关系（资源视角） |
| `eligible` | `member` ∧ Assignment.ready/accept_new_tasks/observed_accept_new_tasks ∧ 容量可用 ∧ 合规/数据范围允许 | 调度候选（AUTO 视角） |

- 候选 API 同时返回 `member` 与 `eligible`；PD 页面可分别标注“池成员/可调度候选”。
- 若产品坚持单布尔，必须把它命名为 `eligible`，并在 UI 明确“可调度候选”，不能叫“成员”。
- `checks[]` 覆盖两者；`exclusionCodes[]` 是失败项集合；`member` 失败原因与 `eligible` 失败原因分开。

**判定顺序**（与 `scheduling-and-capacity.md` §4.1 C1–C9 对齐）：

```text
1  TENANT_SCOPE          租户/池 tenantScope 一致
2  REGISTRATION          status=REGISTERED（PENDING/SUSPENDED/REVOKED 排除）
3  ATTESTATION           attestation 存在且未过期
4  FLEET_TAGS            池标签 AND 匹配
5  RUNTIME_COMPAT        runtimeType/version/capabilities/tool namespaces/skill ids
6  HEALTH                心跳未超时（3×）、无 drift
7  ASSIGNMENT_READY      Assignment.state=ready + accept_new_tasks + observed_accept_new_tasks
8  CAPACITY              resource 全局并发未满；池逻辑上限未满
9  COMPLIANCE/SCOPE      合规/数据范围（若启用硬门禁，OQ-29）
```

**统一原因码**（建议）：

| code | 含义 | 层 |
|---|---|---|
| `CAND_TENANT_MISMATCH` | 租户不匹配 | member |
| `CAND_NOT_REGISTERED` | 未注册 | member |
| `CAND_RESOURCE_SUSPENDED` | 已暂停 | member |
| `CAND_RESOURCE_REVOKED` | 已吊销 | member |
| `CAND_ATTESTATION_MISSING` | 无证明 | member |
| `CAND_ATTESTATION_EXPIRED` | 证明过期 | member |
| `CAND_TAGS_MISMATCH` | 标签不匹配 | member |
| `CAND_RUNTIME_INCOMPATIBLE` | 版本/能力不兼容 | member |
| `CAND_HEARTBEAT_STALE` | 心跳超时 | member |
| `CAND_DRIFT` | 配置漂移 | member |
| `CAND_ASSIGNMENT_NOT_READY` | Assignment 未 ready | eligible |
| `CAND_ACCEPT_NEW_TASKS_FALSE` | 不接新任务 | eligible |
| `CAND_CAPACITY_FULL` | 资源/池容量满 | eligible |
| `CAND_COMPLIANCE_DENIED` | 合规/数据范围拒绝 | eligible |
| `CAND_UNKNOWN` | 无法判定 | 两者 |

**纠偏**：PD-FLT `design-handoff.md` §2.2 写 `exclusionCodes[]` 用 `SHR_*`。`SHR_*` 是 DSH 市场门禁错误码（`SHR_RESOURCE_NOT_REGISTERED` 等），不应被池候选复用；池候选改用 `CAND_*`，门禁拒绝仍用 `SHR_*`。两套码在 UI 上可以并列展示，但语义不能混。

### 5.4 候选 API 与 `dispatchDecision`

**候选 API**：

```http
GET /api/v1/market/pools/{poolId}/candidates?filter=all|member|excluded&cursor=
```

返回：

```json
{
  "items": [
    {
      "resourceId": "dshres.……",
      "displayName": "质量部-上海-01",
      "tenantId": "tenant-a",
      "tags": ["plant-shanghai"],
      "registrationStatus": "REGISTERED",
      "attestation": { "digest": "sha256:...", "expiresAt": "..." },
      "runtime": { "type": "dsh", "version": "0.2.1", "capabilities": ["executable"] },
      "health": "ONLINE",
      "member": true,
      "eligible": false,
      "checks": [
        { "code": "CAND_TENANT_MISMATCH", "ok": true, "detail": null },
        { "code": "CAND_CAPACITY_FULL", "ok": false, "detail": "activeRuns=4/4" }
      ],
      "exclusionCodes": ["CAND_CAPACITY_FULL"],
      "asOf": "2026-11-12T08:00:00Z"
    }
  ],
  "nextCursor": null,
  "asOf": "2026-11-12T08:00:00Z"
}
```

- 服务端统一派生；不缓存为权威；`asOf` 必填；`filter=excluded` 只返回 `member=true && eligible=false`（或按产品定义）。
- 分页：候选集可能较大，建议 `limit` 默认 50、上限 200；`cursor` 基于 `(resourceId)` 稳定排序。
- 只读权限 `mkt.pool.read`；不泄露其他租户资源。

**`dispatchDecision` v1.1**（建议）：

```json
{
  "schemaVersion": "eaagp.dispatch-decision/v1.1",
  "dispatchKey": "...",
  "subscriptionId": "sub.001",
  "poolId": "pool.quality-desk",
  "poolRevision": 7,
  "considered": [
    {
      "resourceId": "dshres...01",
      "member": true,
      "eligible": false,
      "checks": [
        { "code": "CAND_CAPACITY_FULL", "ok": false, "detail": "activeRuns=4/4" }
      ],
      "exclusionCodes": ["CAND_CAPACITY_FULL"],
      "score": null,
      "utilization": 1.0,
      "globalActiveRuns": 4,
      "resourceMaxConcurrent": 4
    }
  ],
  "selected": "dshres...02",
  "capacitySnapshot": {
    "pool": { "maxConcurrentRuns": 32, "activeRuns": 12, "queueDepth": 3 },
    "resources": [
      { "resourceId": "dshres...02", "globalActiveRuns": 1, "maxConcurrentRuns": 4 }
    ]
  },
  "policy": "LOAD_AWARE@1",
  "candidateSetDigest": "sha256:...",
  "decidedAt": "2026-11-12T08:00:01Z",
  "asOf": "2026-11-12T08:00:00Z"
}
```

- `candidateSetDigest` 覆盖候选集合与排除原因，供审计复现；`poolRevision` 固定决策时的池配置。
- 只物化在 `market_trigger_dispatch.dispatch_decision`（或 AUTO 的等价调度记录）；**不**反写成员表。
- 保留期与审计一致；调度重放使用同一 `dispatchKey`，不重复建 Task。

### 5.5 容量口径

| 指标 | 定义 | 用途 | 注意 |
|---|---|---|---|
| `resource.globalActiveRuns` | 该资源上所有会话/事件运行的并发总数（中心计数为准） | 资源槽位扣减 | 不按池拆分；节点上报只做交叉校验 |
| `resource.maxConcurrentRuns` | 资源并发上限 | 单资源上限 | 心跳/注册声明 |
| `pool.capacity.maxConcurrentRuns` | 池逻辑上限 | 池级调度闸门 | 不是资源容量总和 |
| `pool.load.activeRuns` | 本池当前派发的运行数 | 池页展示 | 不等于资源全局 active |
| `pool.memberAvailableConcurrency` | Σ 合格成员 `max(0, maxConcurrentRuns - globalActiveRuns)` | 池页“成员可供并发” | **展示值**，跨池不可相加 |
| `fleet.globalActiveRuns` | Σ 资源 globalActiveRuns | 健康页全局视图 | 权威是逐资源计数 |
| `fleet.availableConcurrency` | Σ `max(0, maxConcurrentRuns - globalActiveRuns)` | 全局视图 | 不与池口径相加 |

**纠偏**：`scheduling-and-capacity.md` §5.1 的“池容量 = Σ 池成员资源槽位 × (1-headroomRatio)”容易被实现成“跨池相加”。必须补一句：

> 池容量只是该池的**逻辑上限/展示口径**；资源槽位是全局共享的，同一资源被多个池引用时不得重复计入全局可用容量；调度扣减以 `resource.globalActiveRuns` 为准。

### 5.6 匹配的池（`matched-pools`）

建议独立 API，复用同一派生函数，避免前端自己算：

```http
GET /api/v1/market/dsh/resources/{resourceId}/matched-pools
```

返回：

```json
{
  "items": [
    {
      "poolId": "pool.quality-desk",
      "displayName": "质量部 DSH 执行池",
      "status": "ACTIVE",
      "matched": true,
      "member": true,
      "eligible": false,
      "checks": [ { "code": "CAND_CAPACITY_FULL", "ok": false, "detail": "..." } ],
      "exclusionCodes": ["CAND_CAPACITY_FULL"],
      "noMatchReason": null,
      "asOf": "2026-11-12T08:00:00Z"
    }
  ],
  "nextCursor": null,
  "asOf": "2026-11-12T08:00:00Z"
}
```

- 不物化、不写 `pool_member`；不构成调度承诺。
- MVP 可返回全部匹配/未匹配池（池数量有界），超过 200 个池再分页；`noMatchReason` 只给首要原因，完整原因看 `checks[]`。
- 权限 `mkt.resource.read`；跨租户返回空/404，不泄露。

### 5.7 本节核查结论

| ID | 结论 | 说明 |
|---|---|---|
| D5-JC-01 | **不一致** | `market_pool_member`/`pool_member` 仍在架构包/技术方案增补中；契约未明确删除 |
| D5-JC-02 | **缺口** | 候选 API 缺失；`checks/exclusionCodes` 未定义；C1–C9 与 PD 原因码未对齐 |
| D5-JC-03 | **部分** | `member` 与 `eligible` 混同；Assignment/容量/合规未分层 |
| D5-JC-04 | **部分** | `dispatchDecision` 结构不足（无 per-resource global active、候选 digest、asOf、pool revision） |
| D5-JC-05 | **部分** | 若保留缓存表，TTL/非权威/重建规则未定义 |
| D5-JC-06 | **一致** | 不提供手工成员、资源吊销自动排除的原则一致 |
| D5-JC-07 | **不一致** | “池容量 Σ 成员”与“跨池不可相加”需明确限定为展示上限 |

---

## 6. `execution_pool` 归属更正（MKT → FLT）

### 6.1 正确模型

| 对象/职责 | Owner | 说明 |
|---|---|---|
| `execution_pool` 定义/配置（标签、兼容、容量、租户、策略、候选） | **FLT** | 池是资源视角的选择器 + 容量策略；写操作 `mkt.pool.manage` 由平台运维持有 |
| 池的调度使用（评分、排队、配额、复核、停用） | **AUTO** | AUTO 只读池/候选，不拥有池定义；ADR-9 的“AUTO 决策包含 ExecutionPool”指消费，不是表归属 |
| 订阅的 `poolSelector` | **MKT** | 只引用 `poolId`/标签；不复制池定义 |
| 池运行指标 | **FLT** 提供 / AUTO 消费 | 容量/健康事实来自 FLT；调度决策由 AUTO 记录 |
| `resource_attestation` | **FLT** | 不是 MKT/FLT 共管；SEC 只消费门禁事实 |

### 6.2 文档现状与冲突

| 文档 | 现状 | 结论 | 建议 |
|---|---|---|---|
| `docs/architecture/技术方案.md` §8 L292–293 | 2026-11-12 已写“`execution_pool` 归 FLT；`market_pool_member` 动态派生” | **一致（权威）** | 保持；以此为准 |
| `tech-solution-v1.2-changes.md` §3.1 行 5 | `execution_pool` 归属 **MKT** | **不一致** | 改为 FLT；同步 §3.2/§3.4 |
| `tech-solution-v1.2-changes.md` §3.4 | `execution_pool` → `market_pool` | **不一致** | 改为 FLT 物理名（建议 `flt_pool` 或 `execution_pool`） |
| `architecture-design-package.md` §5.4 | 表清单 `market_pool`/`market_pool_member`；ER `MARKET_POOL_MEMBER` | **不一致** | 删除成员表；池表归 FLT；ER 改派生 |
| `architecture-design-package.md` §5.3 L244 | “MKT Automation：Subscription/Pool/调度绑定/复核” | **部分** | 拆为“FLT 池定义；AUTO 调度；MKT 订阅引用” |
| `architecture-design-package.md` §5.1 L183 | `DSHResource` 归 `MKT/FLT` | **部分** | 改为 FLT（SEC 只读门禁事实） |
| `module-impact-plans/flt.md` L18 | “`ExecutionPool` 表归 MKT，但资源数据源在 FLT” | **不一致** | 改为 FLT 表；AUTO 只调度 |
| `implementation-slices.md` S2/S6 | S2 含 `market_dsh_resource`；S6 含 `market_pool` | **不一致** | 资源/池表移到 FLT 切片；MKT 切片只保留订阅引用 |
| `adr-drafts.md` L103（ADR-MKT-02 草案） | “Listing/Revision/Grant/Subscription/Pool/Resource… 归 MKT” | **不一致** | 改为 Pool/Resource 归 FLT；MKT 只引用 |
| `docs/architecture/架构蓝图.md` L128/L187 | `ExecutionPool` 画在 AUTO 板块 | **部分** | 加注“池定义/配置归 FLT，AUTO 只调度”；或把组件移到 FLT |
| `architect-assignment.md` L85 | 新增表清单未标归属 | **部分** | 标注 `execution_pool`/`resource_attestation` 归 FLT |
| `adr-0007`（ADR-9） | “AUTO 决策包含 ExecutionPool…” | **一致（需解释）** | 增加澄清注：AUTO 消费池，不拥有池定义/表；无需推翻 ADR |

### 6.3 物理命名建议

- 逻辑名保持 `execution_pool` / `dsh_resource` / `resource_attestation`。
- 物理名建议：
  - `flt_pool`（替代 `market_pool`）
  - `flt_dsh_resource`（替代 `market_dsh_resource`）
  - `flt_resource_attestation`（证明事件/历史）
  - **不建** `market_pool_member` / `flt_pool_member`；如必须缓存，`flt_pool_member_cache` 带 `computed_at/ttl_seconds/checks_digest`，只读、可重建、不参与授权。
- API 路径可保留 `/api/v1/market/pools` 作为外部契约（避免 D2 深链与已有契约大改），但在契约中注明“由 FLT 拥有，路径名不代表 MKT 所有权”。若 Manager 允许，二期再引入 `/api/v1/fleet/pools` 别名。

### 6.4 Migration 顺序

1. FLT Migration 创建 `flt_pool`/`flt_dsh_resource`/`flt_resource_attestation`（additive），并创建候选查询所需索引。
2. MKT Migration **不得**创建 `market_pool`/`market_pool_member`；只创建订阅/授权表，`poolSelector.poolId` 为软引用（不跨域 FK）。
3. AUTO 调度器在 FLT 表可用后启用；`dispatchDecision` 存 AUTO 自己的调度记录，不写 FLT 池表。
4. C-07 顺序更新：SEC（Action/approvals/audit）→ FLT（resource/pool）→ MKT（listing/grant/subscription）→ AUTO/RUN/GW/DELIV（按 Manager 串行表）；至少保证 SEC/FLT 不晚于 MKT/AUTO 消费方。

### 6.5 本节核查结论

| ID | 结论 | 说明 |
|---|---|---|
| OWN-JC-01 | **不一致** | `tech-solution-v1.2-changes.md`、架构包、FLT 影响方案仍写 MKT |
| OWN-JC-02 | **部分** | 物理名 `market_pool` 与 FLT 归属不符；需改名/别名 |
| OWN-JC-03 | **部分** | `resource_attestation` 归属 `MKT/FLT` 模糊；应为 FLT |
| OWN-JC-04 | **部分** | 蓝图把 ExecutionPool 画在 AUTO；需注明“FLT 定义、AUTO 调度” |
| OWN-JC-05 | **一致** | 技术方案 §8 已按 D1 修正，是唯一正确来源 |
| OWN-JC-06 | **不一致** | C-07/迁移顺序未更新，MKT 仍可能抢跑建池 |

---

## 7. FLT 读取 API 缺口

### 7.1 缺口总表

> 现状：`execution-pool-and-dsh-registration.md` §6 只有 R-01～R-08；PD-FLT 的 10 个页面需要更多读模型。下表编号为**建议新增**，不复用 R-01～R-08。

| # | 方法/路径 | 用途 | 页面 | 权限（提案） | 现状 |
|---|---|---|---|---|---|
| R-09 | `GET /api/v1/market/dsh/resources?status=&attestation=&health=&tenantId=&q=&cursor=` | 资源列表（管理面全量） | P05 | `mkt.resource.read` | **GAP** |
| R-10 | `GET /api/v1/market/dsh/resources/{resourceId}` | 资源详情（身份/证明/容量/Assignment 摘要） | P06 | `mkt.resource.read` | **GAP** |
| R-11 | `GET /api/v1/market/dsh/resources/{resourceId}/matched-pools` | 资源→池反查（派生） | P06 | `mkt.resource.read` | **GAP**（OQ-FLT-17） |
| R-12 | `POST /api/v1/market/dsh/resources/{resourceId}/rotate-key` | 轮换节点密钥 | P08 | `mkt.resource.manage` | **GAP**（OQ-FLT-11） |
| R-13 | `GET /api/v1/market/pools/{poolId}` | 池详情 | P02 | `mkt.pool.read` | **GAP**（R-06 只有列表/创建/容量） |
| R-14 | `GET /api/v1/market/pools/{poolId}/candidates` | 候选/排除/原因码 | P03 | `mkt.pool.read` | **GAP**（OQ-FLT-08） |
| R-15 | `PUT /api/v1/market/pools/{poolId}` | 编辑池（`If-Match: revision`） | P04 | `mkt.pool.manage` | **GAP** |
| R-16 | `POST /api/v1/market/pools/{poolId}/{pause\|resume\|drain\|close}` | 池状态动作 | P02 | `mkt.pool.manage` | **GAP** |
| R-17 | `GET /api/v1/market/pools/{poolId}/audit` | 池审计时间线 | P02 | `mkt.pool.read` | **GAP** |
| R-18 | `GET /api/v1/market/fleet/health` | 舰队健康聚合 | P09 | `mkt.resource.read` | **GAP** |
| R-19 | `GET /api/v1/market/dsh/resource-access-events?decision=&resourceId=&from=&to=&cursor=` | 门禁事件 | P10 | `mkt.resource.read`（+审计读） | **GAP** |
| R-20 | `POST /api/v1/market/dsh/resources/register/challenge` | 注册挑战 | P07 | `dsh.resource.register` | **GAP**（R-01 未定义挑战获取） |
| R-21 | `POST /api/v1/market/dsh/resources/{id}/attest/challenge` | 复证挑战 | P08 | `dsh.resource.attest` | **GAP**（R-02 未定义挑战获取） |
| R-03 | `POST /api/v1/market/dsh/resources/{id}/heartbeat` | 心跳 v2 | P05/P06/P09 | `dsh.resource.heartbeat` | 契约有，字段未定义（OQ-FLT-10） |
| R-05 | `POST /api/v1/market/dsh/resources/{id}/suspend\|revoke` | 暂停/吊销 | P08 | `mkt.resource.manage` | 契约有，缺 `expectedRevision`/`reason` 细节 |
| S-04 | `GET /api/v1/market/pools/{poolId}/capacity` | 池容量/负载/队列 | P01/P02/P09 | `mkt.pool.read` | 契约有（调度契约 S-04） |

### 7.2 资源注册/复证的挑战流程缺口

**现状矛盾**：

- `execution-pool-and-dsh-registration.md` §4.3 步骤 3 要求 `POST /resources/register` 请求携带 `nonce`，步骤 4c 又说“服务端下发 challenge nonce，客户端签名”——同一请求既提交又接收 challenge，单次调用无法完成签名。
- R-02 复证同样需要“先取 challenge、再签名提交”，但契约只列了一个 POST。
- PD-FLT P07 明确画了“挑战获取与 Ed25519 签名验证”两个步骤。

**建议**：显式两阶段：

```http
POST /api/v1/market/dsh/resources/register/challenge
{ "tenantId": "...", "nodeId": "...", "runtimeInstanceId": "...", "purpose": "REGISTER" }
→ 200 { "challengeId": "chl...", "challenge": "base64url(32B)", "expiresAt": "..." }

POST /api/v1/market/dsh/resources/register
{ "challengeId": "...", "nodePublicKey": "...", "signature": "...", ... }
→ 200 { "resourceId": "...", "registrationStatus": "REGISTERED", "attestationDigest": "...", "expiresAt": "..." }
```

- challenge 一次性、绑定 tenant/node/purpose、TTL ≤ 5min；重放返回 `SHR_CHALLENGE_EXPIRED`。
- 复证同理：`POST /resources/{id}/attest/challenge` → `POST /resources/{id}/attest`。
- 若坚持单次 POST，则必须在请求中携带**预先获取**的 challenge，并新增 `GET .../challenge`；不能“POST 内又下发又验签”。

### 7.3 心跳 v2（OQ-FLT-10）

建议扩展现有 `POST /api/v1/runtime-instances/{id}/heartbeat`（兼容旧节点），并新增资源级 R-03；两者都落同一资源健康读模型：

```json
{
  "resourceId": "dshres.tenant-a.node-01.dsh-01",
  "attestationDigest": "sha256:...",
  "runtimeVersion": "0.2.1-rc.3",
  "capacity": { "maxConcurrentRuns": 4, "activeRuns": 1, "queueDepth": 0 },
  "assignments": [
    { "assignmentId": "asg.quality-desk", "state": "ready", "acceptNewTasks": true, "observedAcceptNewTasks": true }
  ],
  "sessionLeases": [ { "leaseId": "lease.001", "sequence": 3 } ],
  "observedAt": "2026-11-12T08:00:00Z",
  "sequence": 17
}
```

规则：

1. **additive**：旧节点不传 `resourceId/capacity/assignments` 时，服务端保留旧行为；缺失字段读模型为 `UNKNOWN`，**不得填 0**。
2. **权威**：资源门禁/健康以资源表为准；Assignment 接单仍以 `runtime_assignments` 为权威（ADR-0005），心跳只更新 observed 快照。
3. **新鲜度**：`lastSeen` 超 3×心跳（默认 15s → 45s）→ `UNREACHABLE`；`asOf` 必须随读模型返回。
4. **防重放**：`sequence` 单调（可选）；同一 `observedAt` 重复上报幂等；不信任节点自报容量作为唯一计数，中心计数为准。
5. **审计**：采样审计，避免每 15s 写爆审计；容量异常/drift 必写。

### 7.4 池/资源 revision 与 CAS（OQ-FLT-13）

| 对象 | revision 递增 | 写操作 | 冲突 |
|---|---|---|---|
| `execution_pool` | 每次创建/编辑/状态动作 | `PUT` 带 `If-Match: revision`；`POST /{action}` 带 `expectedRevision` | 409 `FLT_POOL_REVISION_CONFLICT` |
| `dsh_resource` | 注册/复证/暂停/吊销/轮换 | 动作带 `expectedRevision` | 409 `FLT_RESOURCE_REVISION_CONFLICT` |
| 证明 | 独立 `attestationVersion`/`digest` | 复证产生新 digest | 不复用资源 revision 作为证明版本 |

- 列表/详情返回 `revision` 与 `ETag`；前端提交前回填。
- 冲突时不覆盖，返回当前对象摘要 + `currentRevision`；审计记录冲突。
- `If-Match` 缺失时，MVP 可要求必填（安全侧），或服务端用 `expectedRevision` 字段；不要“最后写入者赢”。

### 7.5 错误码与 HTTP

| 场景 | 建议 |
|---|---|
| 资源列表/详情读取失败 | 503 `FLT_READ_MODEL_UNAVAILABLE` + requestId |
| 资源不存在/无权 | 404（统一，不泄露） |
| 资源未注册/暂停/吊销/证明过期（门禁动作） | 403 `SHR_*`（沿用契约 §6） |
| 池不存在 | 404 `FLT_POOL_NOT_FOUND` |
| 池 revision 冲突 | 409 `FLT_POOL_REVISION_CONFLICT` |
| 资源 revision 冲突 | 409 `FLT_RESOURCE_REVISION_CONFLICT` |
| 候选为空/不兼容 | 200 + `items=[]` + `exclusionCodes`；不要 404 |
| 无容量（调度） | 202 排队 / 503 `EVT_NO_CAPACITY`（按调度契约，不静默） |
| 挑战过期/重放 | 401 `SHR_CHALLENGE_EXPIRED` |
| 轮换未实现/不允许 | 409 `FLT_ROTATE_NOT_ALLOWED` / `KEY_PURPOSE_NOT_IMPLEMENTED` |

### 7.6 本节核查结论

| ID | 结论 | 说明 |
|---|---|---|
| API-JC-01 | **缺口** | 资源列表/详情 R-09/R-10 |
| API-JC-02 | **缺口** | 池详情/候选 R-13/R-14 |
| API-JC-03 | **缺口** | matched-pools R-11 |
| API-JC-04 | **缺口** | 舰队健康 R-18、门禁事件 R-19 |
| API-JC-05 | **缺口** | rotate-key R-12 |
| API-JC-06 | **缺口** | 池编辑/状态/审计 R-15/R-16/R-17 |
| API-JC-07 | **缺口** | 注册/复证挑战 R-20/R-21 |
| API-JC-08 | **部分** | 心跳 v2 字段/兼容未定义 |
| API-JC-09 | **部分** | revision/CAS 未定义 |
| API-JC-10 | **部分** | 管理面全量 vs DSH 门禁空列表的可见性口径待 Human（OQ-FLT-02） |
| API-JC-11 | **部分** | 错误码/HTTP 映射需统一（`SHR_*` vs `CAND_*` vs `FLT_*`） |

---

## 8. 与 `pd-sec` / `pd-flt` Design Handoff 的交叉检查

| # | 检查点 | PD Handoff | Architect 契约 | 结论 |
|---|---|---|---|---|
| X-01 | SEC 页面 API 总表 | `pd-sec/06` §1：12 页 + `sec/*`、`approvals/*`、`bulk-revocations/*`、`revocations/*`、`keys/*`、`actions/*`、`audit-links/*` | `architecture-design-package.md` §5.5 只列 MKT/Session/Tool/Pool/Resource API；**无 SEC 读模型 API** | **不一致** |
| X-02 | FLT 页面 API 总表 | `pd-flt/design-handoff.md` §1：R-01～R-08 + 多个 `PROPOSED_GAP` | 契约只有 R-01～R-08；候选/详情/健康/门禁事件/rotate-key 未定义 | **不一致** |
| X-03 | API 前缀/路径 | SEC：`/api/v1/sec/*`；FLT：`/api/v1/market/*`；审批：`/api/v1/approvals/*` | 既有代码：`/api/v1/*`（无 `/sec` 前缀）；契约：`/api/v1/market/*` | **部分**：需明确“SEC 读模型 `/sec`、业务域 `/market`”的边界，避免同一对象多前缀 |
| X-04 | 决策/状态枚举 | PD：`APPROVED/REJECTED`；`decide` 传 `APPROVED/REJECTED` | 现状 `v1.ts` 传 `approve/reject`，`approvals.ts` 传 `approved/rejected`；DB 小写 | **不一致**：三层枚举 |
| X-05 | 激活语义 | PD：审批通过 ≠ 生效；`ACTIVATION_PENDING` → `ACTIVE/FAILED/LOST/PARAM_CHANGED` | usage-grant/subscription：审批通过即 ACTIVE；无回执 | **不一致** |
| X-06 | 撤销/终止顺序 | PD-SEC：授权失效先于终止回执 | `immediate-termination.md` §8：MKT 状态 CAS → epoch+1 → 终止推送 | **一致**（但 epoch 归属需收敛，见 X-07） |
| X-07 | `revocationEpoch` 权威 | PD-SEC §3.3：责任 RUN/GW；DSH 本地缓存 | `resource-manifest-contract.md` §5.2：Lease 携带 epoch，撤销时 +1；`immediate-termination.md` §8：MKT 状态 CAS → epoch+1 | **不一致**：生产者/存储位置三说 |
| X-08 | `market-install` 历史 | PD：退役只读；历史审批映射到 Grant/Subscription（`pd-sec/12` §2.3） | ADR-0011：历史只读、不伪造等价物；OQ-31 待定 | **部分**：PD 的“映射”可能被实现成等价迁移，需明确“只读视图、不新建 Grant” |
| X-09 | Grant 授权链 API | PD：`GET /market/agent-grants/{id}/chain` | 契约 G-03 只有详情，无 chain | **缺口** |
| X-10 | Action 命名 | PD：`mkt.grant.bulk-revoke.request`、`sec.revocation.approve`、`mkt.revocation.read`、`sec.approval.read` 等 | 仅有 `mkt.*`/`dsh.*` 提案；未列 `sec.*`；`market-install` 退役 | **部分/缺口** |
| X-11 | 申请/审批权限 | PD：申请人≠审批人；批量二次审批 | 契约：decide 需校验 SoD（usage-grant §5.2），但无批量/租户级双人参数 | **部分** |
| X-12 | 审计关联 | PD：Principal→Approval→Decision→Grant→Activation→Session→ToolGrant→Revocation→Termination | 各契约有审计事件，但无统一 `AuditEvent/AuditLink` 表/查询 | **缺口** |
| X-13 | 资源/池归属 | PD-FLT：D1 池归 FLT；D5 成员派生 | 架构包/影响方案仍写 MKT；技术方案 §8 已修正 | **不一致**（文档版本错位） |
| X-14 | 未注册资源可见性 | PD-FLT：管理面全量，DSH 门禁空/403 | 契约 §4.4 只定义 DSH 门禁，未定义管理面全量读 API | **部分**（OQ-FLT-02 待 Human） |

**交叉检查结论**：

- PD 的 API 清单比 Architect 契约“多出”约 20 个端点；这不是 PD 越权，而是 Architect 阶段三契约未覆盖 SEC 读模型与 FLT 聚合读。需补契约，而不是让 PD 删页面。
- 最危险的错位是 **X-05 激活语义** 与 **X-07 epoch 权威**：前者会让“审批通过=已生效”的旧契约直接违背 PD 的安全承诺；后者会让 fencing 出现多生产者。

---

## 9. 需修正的契约清单（含建议）

> P0 = 必须修完才能进入 Human 冻结；P1 = 进入 T5 实施前必须修完；P2 = 可在实施中迭代，但不能从基线中消失。

### 9.1 必须新增的契约文档

| ID | 文档 | 内容 | 优先级 |
|---|---|---|---|
| NEW-01 | `architect/sec-approval-lifecycle-and-activation-receipt.md` | §1 四类 kind payload/hash/lifecycle/API + §2 ActivationReceipt/传输/错误码 | **P0** |
| NEW-02 | `architect/sec-read-model-contract.md`（或并入 SEC 影响方案） | Principal/职位/同步异常、Action registry、Audit event/link、Bulk/Wave/Key 读模型 | **P0** |
| NEW-03 | `architect/flt-read-api-and-candidate-contract.md`（或并入 execution-pool 契约） | R-09～R-21、候选派生/原因码、心跳 v2、rotate-key、revision/CAS、容量展示 | **P0** |

### 9.2 必须修改的契约

| ID | 契约/文档 | 问题 | 建议 | 优先级 |
|---|---|---|---|---|
| FIX-01 | `docs/adr/0011-market-install-retirement.md`（ADR-13） | 只列 3 类 kind | 增补第 4 类 `market-grant-bulk-revoke`，或新 ADR；同步 SEC 注册表提案 | **P0** |
| FIX-02 | `usage-grant-contract.md` §4/§5.2 | `PENDING_APPROVAL → ACTIVE` 直达；无回执 | 增加 `activationState=ACTIVATION_PENDING`；只有 MKT 回执 ACTIVE 才转 ACTIVE；补失败/丢失/参数变化 | **P0** |
| FIX-03 | `automation-subscription-contract.md` §4/§5 | 同上 | 同上；订阅 ACTIVE 也要回执 | **P0** |
| FIX-04 | 新增/扩展 SEC 审批契约 | 无创建 API；decide 不校验 | 定义 `POST /api/v1/approvals`、`GET/{id}`、decide 扩展、withdraw、错误码；事务边界 | **P0** |
| FIX-05 | `architecture-design-package.md` §5.4/§5.5 | `market_pool`/`market_pool_member`；无 SEC API | 删除成员表；池表归 FLT；增加 SEC API/读模型 | **P0** |
| FIX-06 | `tech-solution-v1.2-changes.md` §3.1/§3.2/§3.4 | `execution_pool` 归 MKT；`pool_member` 支撑表 | 改 FLT；删 `pool_member`；映射改 `flt_pool`/`flt_dsh_resource` | **P0** |
| FIX-07 | `module-impact-plans/flt.md` L18 | “ExecutionPool 表归 MKT” | 改 FLT；AUTO 只调度 | **P0** |
| FIX-08 | `implementation-slices.md` S2/S6 | MKT 切片含 `market_dsh_resource`/`market_pool` | 移到 FLT 切片；MKT 只引用 | **P0** |
| FIX-09 | `execution-pool-and-dsh-registration.md` §3.2/§6 | 未明确不物化；候选/详情/健康 API 缺 | 加 `EP-INV-08/09/10`；补 R-09～R-21 | **P0** |
| FIX-10 | `scheduling-and-capacity.md` §4.3/§5.1 | `dispatchDecision` 原因单字符串；池容量 Σ 成员 | 扩展 `checks/exclusionCodes/candidateSetDigest`；明确容量只是池逻辑上限/展示口径 | **P0** |
| FIX-11 | `approvals`/`approval` Migration（C-07） | 两套表、字段不足、枚举不一致 | 按 §3 的 M0–M11 顺序；先加列/桥接，再冻结/退役 | **P0** |
| FIX-12 | `architecture-design-package.md` §5.1/§5.3 | DSHResource 归 MKT/FLT；MKT 包含 Pool | 改 FLT；拆池/调度/订阅 | **P1** |
| FIX-13 | `docs/architecture/架构蓝图.md` L128/L187 | ExecutionPool 画在 AUTO | 加注“FLT 定义、AUTO 调度”或移动组件 | **P1** |
| FIX-14 | `architect-assignment.md` L85 | 新表未标归属 | 标注 `execution_pool`/`resource_attestation` 归 FLT | **P1** |
| FIX-15 | `adr-drafts.md` L103 | Pool/Resource 归 MKT | 改为 FLT；MKT 只引用 | **P1** |
| FIX-16 | `usage-grant-contract.md` §6 G-03 | 无 `/chain` | 增加 `GET /agent-grants/{id}/chain` 或详情内 `chain` | **P1** |
| FIX-17 | `architecture-design-package.md` §5.5 | 无 SEC 读模型 API | 增加 `/api/v1/sec/*` 与 `/api/v1/approvals/*` | **P1** |
| FIX-18 | `execution-pool-and-dsh-registration.md` §4.3 | 注册 challenge 单/双阶段矛盾 | 显式 challenge 端点 + 提交端点；复证同理 | **P1** |
| FIX-19 | `execution-pool-and-dsh-registration.md` §6 R-05/R-06 | 缺 `expectedRevision`/池状态动作/PUT | 补 CAS/动作/审计 | **P1** |
| FIX-20 | `immediate-termination.md` §8 / `resource-manifest` §5.2 | epoch 生产者/存储位置不一致 | 明确单一生产者（建议 MKT/DELIV 会话服务），per-resource 单调，GW/RUN/DSH 消费 | **P1** |
| FIX-21 | SEC Action 注册 | 无表/种子/命名规则 | 建 `sec_action_registry`；种入 `sec.*`/`mkt.*`/`dsh.*`；`market-install` 退役 | **P1** |
| FIX-22 | `market-install` 历史 | PD 写“映射到 Grant/Subscription” | 改为“只读历史视图，不新建等价 Grant/Subscription”；Manager/SEC 确认 | **P1** |
| FIX-23 | `approvals` API 错误码 | `ACTIVATION_RECEIPT_LOST` 用 409/504 表达读状态 | GET 回执返回 200 + `state`；409 只用于命令/要求成功的客户端 | **P2** |
| FIX-24 | 审计导出 | 无 `sec.audit.export`/再授权 | 独立审计工作区；导出再授权；保留期/分区 | **P2** |
| FIX-25 | 池成员缓存 | 若保留 `*_pool_member*` | 明确 TTL ≤60s、只读、可重建、不参与授权；默认不建 | **P2** |

### 9.3 需 PD 回写的少量项（不要求重做设计）

| ID | PD 文档 | 回写建议 |
|---|---|---|
| PD-01 | `pd-sec/06` §1/§2.2 | ActivationReceipt 增加 `subjectType/subjectId/deadlineAt`；明确 GET 读模型返回 200 + `state`，客户端不做 LOST 计时 |
| PD-02 | `pd-sec/06` §4 | 订阅/Listing 的激活结果也需回执或明确“无回执”的例外；不能只画 Grant |
| PD-03 | `pd-flt/design-handoff.md` §2.2 | `exclusionCodes[]` 改用 `CAND_*`；`checks[]` 增加 `asOf/source` |
| PD-04 | `pd-flt/functional-points.md` FP-POOL-13/15 | 增加 `eligible` 与 `member` 分列（或把单布尔改名为 `eligible`） |
| PD-05 | `pd-flt/design-handoff.md` §1 | 标注 R-09～R-21 为建议契约；接受 `revision/If-Match` |
| PD-06 | `pd-sec/06` §3 | 批量 kind 的 `impactSnapshot` 增加 `targetDigest`；执行前复核 |
| PD-07 | `pd-sec/09` §5 | 联合校验状态从“待校验”更新为“已校验、需返工”（本文件） |

---

## 10. 残余开放问题（OQ）

> 说明：以下为本次联合校验必须给出处置建议的 11 个 OQ；其余 OQ（OQ-FLT-02/03/05/07/12/14/15/16、OQ-31 等）仍按 PD 文档保留，不因本文件自动关闭。

### 10.1 OQ-SEC-07/09/10/14/15

| OQ | 问题 | 本次建议 | 剩余决策人 | 状态 |
|---|---|---|---|---|
| **OQ-SEC-07** | 终止证据/补偿队列归属：SEC 聚合 vs RUN 提供 | 事实归 RUN/GW/DSH；SEC 建 `sec_revocation_wave` **只读投影**，`waveId` 由 MKT revoke 回执返回；SEC 只展示/对账，不写运行事实；补偿队列归 RUN，SEC 只读 + 决策入口 | RUN + SEC 确认字段 | **建议关闭**（字段确认后） |
| **OQ-SEC-09** | `market-install` 历史审批只读映射范围 | 当前代码无 `market_install` 表；历史只读视图标 `legacy=true`，**不新建等价 Grant/Subscription**；若外部系统有历史，只做引用映射，不做语义迁移 | Manager + SEC 确认是否存在历史数据 | **建议关闭**（以“只读、不迁移”为口径） |
| **OQ-SEC-10** | 审计导出再授权入口 | 独立审计工作区；`POST /api/v1/sec/audit-exports` + `sec.audit.export`；导出再认证、脱敏、审计导出行为；不在 P11 页面内直接导出 | Human + SEC | **保持 OPEN**（不阻塞本期契约） |
| **OQ-SEC-14** | 批量撤权 impactSnapshot 变化后的重审批阈值 | 任何**增加**（目标数/影响会话/风险等级/租户范围）→ 旧审批 `INVALIDATED`，重新审批；任何**减少** → 审批人确认 + 审计，不重新审批；目标 Grant 已非 ACTIVE → 移出批次 + 审计；租户级要求两名不同审批人 | SEC + Human 确认双人规则 | **建议关闭**（规则写入契约后） |
| **OQ-SEC-15** | `revocationEpoch`/fencing 本地缓存持久化与防回滚 | 单一生产者（建议 MKT/DELIV 会话服务）维护 **per-resource** 单调 epoch；Lease/ToolGrant 携带 `revocationEpoch + issuedAt + nonce`；DSH 本地持久化最大 epoch（文件/SQLite），启动校验；收到更低 epoch → 拒绝并告警；本地状态损坏/不可读 → fail-closed（不发起工具调用），重新注册/复证 | SEC + RUN/GW 确认生产者 | **建议关闭**（生产者确认后） |

### 10.2 OQ-FLT-08/10/11/13/17/18

| OQ | 问题 | 本次建议 | 剩余决策人 | 状态 |
|---|---|---|---|---|
| **OQ-FLT-08** | 读取 API 缺口 | 按 §7 增加 R-09～R-21；契约补齐后 PD 的 `PROPOSED_GAP` 转正式 API | Architect（本文件） | **建议关闭**（写入契约后） |
| **OQ-FLT-10** | 心跳 v2 字段与兼容 | 按 §7.3 additive；旧节点缺字段读为 `UNKNOWN`，不填 0；资源级 R-03 与实例心跳并存，权威分离 | Architect + DSH | **建议关闭**（字段/兼容写入契约后） |
| **OQ-FLT-11** | 轮换密钥接口 | R-12：`newNodePublicKey/challenge/signature/gracePeriodSeconds/expectedRevision`；返回新 `nodeKeyId` + `graceUntil`；旧钥在窗口内可验签，窗口后失效；吊销级联 Lease/ToolGrant（由 SEC/termination 契约联动） | Architect + SEC | **建议关闭**（接口写入契约后） |
| **OQ-FLT-13** | 池/资源 revision 与并发 | 按 §7.4：池/资源各自 `revision`；`If-Match`/`expectedRevision`；409 冲突；证明用独立 `attestationVersion` | Architect | **建议关闭** |
| **OQ-FLT-17** | matched-pools 反查口径 | 独立 API R-11，复用候选派生函数；返回 `matched/member/eligible/checks/exclusionCodes/noMatchReason/asOf`；MVP 全量（池数有界），超 200 分页 | Architect + FLT | **建议关闭** |
| **OQ-FLT-18** | 容量全局扣减展示口径 | 按 §5.5：`resource.globalActiveRuns` 为扣减权威；池页只显示“本池成员可供并发”；健康页显示全局视图；跨池不可相加；告警阈值按池/资源分别配置 | Architect + AUTO | **建议关闭**（指标口径写入契约后） |

### 10.3 仍会影响实现、但不由本文件关闭的 OQ

- **OQ-FLT-02**（管理面是否展示 PENDING/SUSPENDED/REVOKED 全量）：PD 假设“管理面全量”，契约需在 R-09 明确 `scope=management` 与权限；最终由 Human/Manager 拍板。
- **OQ-FLT-03**（DRAINING 语义）：池状态动作 R-16 的前置；需 AUTO/Manager 定义“运行中是否继续、是否可恢复”。
- **OQ-FLT-05**（心跳/临期阈值 15s/3×/2h）：建议值未实测；契约可先按建议值 + 配置化。
- **OQ-FLT-07/14/15/16**（资源管理权限切分、合规硬门禁、Action 注册、吊销审批）：SEC 决策，影响 R-09/R-12/R-19 的权限与字段。
- **OQ-31**（历史 node/instance 无 DSHResource）：additive 展示；R-09 可加 `legacyInstance` 标记，不迁移历史。

---

## 11. 结论

### 11.1 判定

**需返工项。不可直接进入 Human 设计基线冻结。**

理由：

1. **P0 契约断层 10 项**（§0.2）：第 4 类 kind 无 ADR 依据、审批创建/激活回执/Migration 顺序缺失、D5 成员表未删、`execution_pool` 归属文档错位、FLT 读取 API 缺口。此时冻结会把“未定义”固化成“已批准”。
2. **两处安全语义冲突**：审批通过 ≠ 生效（X-05）与 epoch 单一生产者（X-07）未收敛；冻结后实现很可能回到“审批通过即 ACTIVE”，违背 PD 的 RECEIPT_LOST 设计。
3. **Human 评审尚未完成**：FLT 三评审点、SEC OQ-SEC-10/14 仍待 Human/Manager；本文件不替代 Human 决策。

### 11.2 返工完成后的冻结门槛

满足以下条件后，可重新提交联合校验并进入 Human 冻结：

- [ ] ADR-13 增补/新 ADR 纳入第 4 类 kind；SEC 注册表提案列出 `market-grant-bulk-revoke` 与 `sec.revocation.approve`。
- [ ] 新增 `sec-approval-lifecycle-and-activation-receipt.md`，覆盖四类 kind、创建/决策/回执 API、错误码、事务边界。
- [ ] `usage-grant`/`automation-subscription` 状态机加入激活阶段与回执；`APPROVED` 不再直接等于 `ACTIVE`。
- [ ] §3 的 `approvals` 扩展 + `approval` 退役 Migration 顺序经 Manager/C-07 确认；`web-legacy` 迁移路径明确。
- [ ] SEC Principal/Action/Audit/Bulk/Wave/Key 读模型契约补齐；`architecture-design-package.md` §5.5 不再只有 MKT API。
- [ ] D5 契约化：删除 `market_pool_member`/`pool_member`；候选 API + `CAND_*` 原因码 + `dispatchDecision` v1.1 写入契约。
- [ ] `execution_pool`/`resource_attestation` 归属在所有架构文档/ADR 草案中改为 FLT；技术方案 §8 作为唯一权威。
- [ ] FLT R-09～R-21 写入契约；心跳 v2、rotate-key、revision/CAS、challenge 流程明确。
- [ ] OQ-SEC-07/09/14/15 与 OQ-FLT-08/10/11/13/17/18 有明确处置（关闭或带 owner 的遗留）。
- [ ] Human 三评审点完成；SEC/FLT PD 按 §9.3 做少量回写；重新联合校验通过。

### 11.3 已可确认、无需返工的部分

- Grant/Subscription/Listing 的 canonical payload 方向、固定版本、能力裁剪、payloadHash 绑定、幂等键设计。
- 撤权三层权威与“授权失效先于终止”的顺序原则（实现时需按 §10.1 OQ-SEC-15 收敛 epoch 生产者）。
- D5 的“不物化成员、不手工加/移成员、资源吊销自动排除、容量全局扣减”产品原则。
- D1 的“池定义归 FLT、AUTO 只调度”方向；技术方案 §8 已正确。
- 未注册资源“列表空/动作 403/不泄露目录”的门禁语义。

### 11.4 NOT RUN

- 未修改任何生产代码、Migration、SEC 注册表、PD 文件；未创建任何表/API/Action。
- 未运行审批、激活回执、批量撤权、fencing、终止/补偿、密钥轮换、资源注册/复证/候选查询。
- 未做 E1/E2/E3、QA、Human 验收；ADR-0006～0012 仍为 `accepted`（本文件未修改其状态），新增/修改契约仍为 `proposed`。
- 未 commit / push；未伪造 Human 确认。

---

## 附录 A：核查证据索引

| 证据 | 位置 |
|---|---|
| `approvals`/`approval_decisions` 现状 | `governance/db/migration-v31-detailed.sql` L132–153 |
| `approval` 现状 | `governance/db/migration-p2.sql` L38；`governance/db/schema.sql` L224 |
| 移动审批实现 | `governance/src/approvals.ts` L6–47 |
| v1 审批 GET/decide | `governance/src/v1.ts` L365–377 |
| 旧移动审批 UI | `web-legacy/src/pages/Approvals.tsx` L13–30 |
| 现有实例心跳 | `governance/src/fleet-v1.ts` L170–205 |
| 技术方案 §8 D1 修正 | `docs/architecture/技术方案.md` L292–293 |
| 蓝图中 ExecutionPool 位置 | `docs/architecture/架构蓝图.md` L128、L187 |
| ADR-13 三类 kind | `docs/adr/0011-market-install-retirement.md` |
| PD-SEC 四类 kind/回执 | `pd-sec/11-business-flows.md` §2/§4；`pd-sec/12-data-model-and-authority-contract.md` §2.3–2.5/§4 |
| PD-SEC Handoff | `pd-sec/06-design-handoff.md` §1/§4 |
| PD-FLT D5/功能点 | `pd-flt/functional-points.md` §0/§3/§8 |
| PD-FLT 读取 API 缺口 | `pd-flt/design-handoff.md` §1/§5（H-FLT-01/13/14） |
| PD-FLT 评审重点 | `pd-flt/review-focus.md` §1 P0-6 |
| D1–D5 决策 | `OQ-closure-and-parallel-plan.md` §7/§7.1 |
| 执行池契约 | `architect/execution-pool-and-dsh-registration.md` §3/§4/§6 |
| 调度/容量契约 | `architect/scheduling-and-capacity.md` §4.1/§4.3/§5.1 |
| Grant 契约 | `architect/usage-grant-contract.md` §4/§5/§6 |
| 订阅契约 | `architect/automation-subscription-contract.md` §4/§5 |
| Manifest/Lease/epoch | `architect/resource-manifest-contract.md` §5.2 |
| 立即终止/epoch | `architect/immediate-termination.md` §8 |
