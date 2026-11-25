# P1 MKT / SEC / RUN 权责与状态机契约

- 状态：**PROPOSED（P1-1 契约，待评审冻结）**
- 日期：2026-11-25
- 归属：MKT（Listing/Application/Grant/Subscription）+ SEC（Approval/Policy/PolicyDecision）+ DELIV/FLT（Session/Lease）
- 依据：`docs/planning/EAAGP-PHASE2-P1-方向决策稿-v1.0.md` §2 C4、§3.4、§6 D3（FROZEN）；ADR-0017；ADR-0010；ADR-0012
- 上游：[`asset-lifecycle-events.md`](./asset-lifecycle-events.md)（AssetPermission）、[`lease-vs-authz.md`](./lease-vs-authz.md)、[`session-observability.md`](./session-observability.md)、[`asset-evaluation-closure.md`](./asset-evaluation-closure.md)
- 实现基线：`governance/src/market/{listing,grant,listing-api,grant-api}.ts`、`governance/src/sec-approvals.ts`、`governance/src/sec-approval-kinds.ts`、`governance/src/{pdp,pep,policy}.ts`、`governance/src/delivery/{session-store,session-api,session-manifest}.ts`、`governance/db/migration-v31-market-{listing,grant}.sql`、`migration-v32-sec-approvals.sql`

> **一句话**：MKT 管「产品与使用关系」，SEC 管「审批与单次决策」，ASSET 管「资产内容权限」；Grant/Subscription 都不能替代 PDP。

## 1. 权责矩阵（P1 冻结）

| 能力 | MKT | SEC | ASSET | DELIV/RUN | 说明 |
|---|---|---|---|---|---|
| 产品上架/下架（Listing/Revision） | ✅ 写 | 只读（审批记录） | — | — | Listing 不是 Asset |
| 使用申请（Application） | ✅ 写 | — | — | — | 不授予能力 |
| 审批（Approval） | 只读 `approvalId` 投影 | ✅ 写 | 只读（版本 APPROVED 门引用） | — | P1 不新增 kind |
| 使用权（Grant） | ✅ 写（受 SEC 约束） | 只读校验 | — | 只读快照 | Grant 不替代 PDP |
| 订阅（Subscription） | ✅ 写 | — | — | 只读校验 | 不授予能力 |
| 策略与决策（Policy/PDP） | — | ✅ 写 | — | 调用 | 单次操作 |
| 资产内容权限 | — | — | ✅ 写 | — | VIEW/EDIT/MAINTAIN |
| 会话/Lease（Session） | 只读 | — | — | ✅ 写 | 需 Grant[+Subscription] |
| 工具/知识/上下文执行 | — | 决策 | — | ✅ 执行 + 审计 | 每次 PDP |

禁止：MKT 写 `policy`/`approvals` 决策；SEC 写 `market_*` 业务状态；ASSET 决定运行使用权；DELIV 扩大 Grant/Release 能力。

## 2. 对象与状态机

### 2.1 Listing / ListingRevision（复用 P0，不改）

```text
Listing:  DRAFT → IN_REVIEW → PUBLISHED → UNLISTED
                 ↘ REJECTED（终态；如需重试新建 Listing）
Revision: DRAFT → SUBMITTED → SUPERSEDED
```

- 约束沿用 P0：提交只能从 `DRAFT` Listing 的 `lrev_001`；`UNLISTED` 后禁止提交；Revision CAS（`expectedDigest`）；
- 每次提交在同一事务创建 SEC `market-listing-review` 审批；
- P1 **不新增** Listing 状态、不改 Revision 编号方案（OQ-12 仍开放）。

### 2.2 Application（P1 新增，MKT 对象）

```text
DRAFT → SUBMITTED → APPROVED → CONVERTED
   ↘ WITHDRAWN（终态）      ↘ REJECTED（终态）
                          ↘ EXPIRED（终态：审批过期/授权窗口过期）
```

触发规则（同事务）：

| 迁移 | 触发 | 副作用 |
|---|---|---|
| `DRAFT → SUBMITTED` | 申请人提交 | 同事务创建 `market_grant(DRAFT)` + 提交审批（`PENDING_APPROVAL`）；写 `applicationId` 到 Grant |
| `SUBMITTED → APPROVED` | SEC 审批 `APPROVED` 且 `activateGrant` 成功 | Application 只投影；能力/范围/时效以 Grant 为准 |
| `APPROVED → CONVERTED` | Subscription 创建成功 | `subscriptionId` 回填 |
| `SUBMITTED/APPROVED → REJECTED` | 审批 `REJECTED` | Grant → `REJECTED` |
| `SUBMITTED → WITHDRAWN` | 申请人撤回（审批 `REVOKED`） | Grant → `REVOKED`（未激活则 `REJECTED` 语义按 Grant 实现） |
| `SUBMITTED/APPROVED → EXPIRED` | 审批 `EXPIRED`/`STALE` | Grant 不激活 |

Application 字段（新表 `market_application`）：

| 字段 | 规则 |
|---|---|
| `application_id` | `^appl\.[a-z0-9]+$`，主键 |
| `tenant_id` / `listing_id` / `revision_no` / `revision_digest` | 提交时从 ListingRevision 服务端读取，不接受客户端值 |
| `applicant_json` / `applicant_digest` | `{type:'USER'|'ORG_POSITION', id}`；组织岗位必须存在于 `market_org_position_projection` 且 ACTIVE |
| `requested_capabilities` | 五维（skills/tools/**knowledge**/contexts/dataScopes），必须是 revision `capabilityManifest` 精确子集 |
| `environment_constraints` | 复用 Grant `normalizeEnvironmentConstraints` |
| `purpose` | 非空 ≤512 字符 |
| `status` | 上述状态词 |
| `grant_id` / `approval_id` / `subscription_id` | 外键投影 |
| `payload_digest` / `idempotency_key` / `revision` | 内容寻址 + 幂等 + 乐观锁 |

不变量：

1. Application 不得增加 revision 未声明的能力（`GRANT_CAPABILITY_NOT_IN_REVISION` 复用）；
2. Application 本身不产生任何运行授权；
3. 同一主体对同一 revision 的 ACTIVE Grant 存在时再申请 → `409 APPLICATION_ALREADY_GRANTED`（除非显式 `extend=true` 且走新审批）。

### 2.3 Approval（SEC 复用，不改枚举）

状态（`sec-approval-kinds.ts` 为权威）：`PENDING → APPROVED | REJECTED | EXPIRED | REVOKED | STALE | CONSUMED | SUPERSEDED`；`UNKNOWN` 只读历史。

- P1 使用的 kind：`market-listing-review`、`market-agent-grant`；
- **不新增 kind**、不改 payload 校验、不改 `approvalPayloadHash`；
- 审批通过不直接产生授权：Grant 必须经 `activateGrant` 校验收据（审批 `APPROVED` + payloadHash 重算一致 + 岗位仍有效）后才 `ACTIVE`；
- 审批撤销/失效 → 已激活 Grant 走撤权链（§5）。

### 2.4 Grant（复用 P0，不改状态机）

```text
DRAFT → PENDING_APPROVAL → ACTIVE → REVOKED
                          ↘ REJECTED（终态）
ACTIVE → EXPIRED（到期）
任意非终态 → SUPERSEDED（被新 Grant 取代；P1 不做自动扫描）
```

- 状态词、约束、CAS、`revocation_epoch`、outbox 事件全部沿用 `market/grant.ts`；
- P1 追加：`market_grant.application_id`（可空）、`subscription_id`（可空）——expand-only 迁移，不改变既有语义；
- **能力维度追加 `knowledge`**（P0 只有 skills/tools/contexts/dataScopes）：元素 `{knowledgeId, version, contentDigest}`，与 `tools` 同构；**兼容规则**：`canonicalCapabilities` 仅在 `knowledge` 非空时输出该键，历史 Grant 的 `capabilityDigest` 逐字节不变（新增测试锁定）；
- `allowedCapabilities` 必须 ⊆ Application ⊆ Revision；空数组 = 无能力（不是「全部」）。

### 2.5 Subscription（P1 新增，MKT 对象）

```text
PENDING → ACTIVE → SUSPENDED → ACTIVE（恢复）
ACTIVE/SUSPENDED → EXPIRED（到期）
ACTIVE/SUSPENDED/PENDING → CANCELLED（用户/管理员取消）
ACTIVE → REVOKED（源 Grant 被撤销/吊销）
```

字段（新表 `market_subscription`）：

| 字段 | 规则 |
|---|---|
| `subscription_id` | `^sub\.[a-z0-9]+$` |
| `tenant_id` / `listing_id` / `revision_no` / `revision_digest` | 服务端固定 |
| `subject_json` / `subject_digest` | 与 Grant `subject` 一致（`ORG_POSITION`） |
| `grant_id` | 必填；必须是 ACTIVE Grant，且其 `revision_digest` 与订阅一致 |
| `status` | 上述状态词 |
| `effective_at` / `expires_at` | `effective_at ≤ now < expires_at` 才 ACTIVE |
| `auto_renew` | P1 固定 `false`（不做计费/续费） |
| `cancelled_at/by/reason`、`revoked_at/by/reason` | 终态证据 |
| `revision` / `idempotency_key` | 乐观锁 + 幂等 |

不变量：

1. Subscription **不携带能力清单**；能力以 Grant 为准；
2. Subscription ACTIVE 的必要条件：Grant ACTIVE + Revision PUBLISHED + 主体匹配 + 未过 `expires_at`；
3. Grant REVOKED/EXPIRED → Subscription `REVOKED`（或 `SUSPENDED` 当为临时吊销，二选一并在 P1-6 冻结；本契约推荐 `REVOKED`）；
4. `grant_id` 不可变；换授权 = 新 Subscription。

### 2.6 Session / Lease（复用 P0，增加检查点）

会话状态沿用 `SESSION_STATUSES`：`SESSION_CREATING → MANIFEST_READY → LOADING → READY|DEGRADED_READY|LOAD_FAILED → ACTIVE → TERMINATION_REQUESTED → TERMINATING → TERMINATED`，离线另 `OFFLINE_HALTED`。

P1 新增检查点（`createSession`）：

| # | 检查 | 失败 |
|---|---|---|
| S1 | Grant ACTIVE、未过期、未撤销、tenant/subject 匹配（P0 既有） | `GRANT_*`（既有） |
| S2 | （若 `market.subscription.required=true`）Subscription ACTIVE 且 `grant_id` 匹配 | 403 `SESSION_SUBSCRIPTION_REQUIRED` / `SESSION_SUBSCRIPTION_INACTIVE` |
| S3 | Manifest Entry `accessScope` 与主体/租户/Grant 匹配（知识/上下文） | `MF_ACCESS_SCOPE_*` |
| S4 | 节点能力门（ONTOLOGY/KNOWLEDGE/CONTEXT） | `SM_REQUIRED_ENTRY_UNAVAILABLE` 或 limitation |
| S5 | required Entry 全部可解析（provider/build 存在且 PUBLISHED） | `SM_REQUIRED_ENTRY_UNAVAILABLE` |

灰度：`market.subscription.required` 按租户/产品配置，默认 `false`；P1-9 必须在 `true` 下完成场景验收，且发布说明中声明切换时间点。不得把它作为长期绕过 PDP/Grant 的开关。

## 3. 主链（冻结）

```text
ListingRevision(PUBLISHED)
  → Application(DRAFT→SUBMITTED)
      → Grant(DRAFT→PENDING_APPROVAL→ACTIVE)        [SEC market-agent-grant]
  → Application(APPROVED→CONVERTED)
      → Subscription(PENDING→ACTIVE)
  → Session(SESSION_CREATING→…)  [需 Grant ACTIVE（+ Subscription ACTIVE）]
  → TaskRun → Tool/Knowledge/Context 调用 [每次 PDP]
```

时序约束：

- 每一跳只消费上一跳的**已固定** id + digest；
- 新 Release 不静默改变既有 Grant（`GRANT_VERSION_MISMATCH`）；
- Listing 文案修订不改 Grant/Subscription；
- Grant 撤销不改写历史 TaskRun；只影响后续会话/调用。

## 4. `AssetPermission` vs `Grant` vs `PDP`（判定表）

| 问题 | 对象 | 判定输入 | 结果 |
|---|---|---|---|
| 我能看/改这份知识资产吗？ | `asset_permission` | 资产 id + 版本 + subject + `VIEW/EDIT/MAINTAIN` + DENY 优先 | 允许/拒绝（资产管理） |
| 我能使用这个产品能力吗？ | `Grant` | subject + revision + release digest + capability 子集 + 环境 + 时效 + 撤销纪元 | 允许/拒绝（使用权） |
| 我现在能执行这一次检索/调用吗？ | `PDP` | principal（node/service + delegatedBy）+ action + resource + session/task + grant + policy + data_scope | PERMIT/DENY（单次） |

组合规则（全部为 AND）：

```text
运行可使用 = Grant.ACTIVE
          ∧ (KNOWLEDGE Entry 必须 ∈ Grant.knowledge；否则该 Entry 不下发/required 时签发失败)
          ∧ (Subscription.ACTIVE if required)
          ∧ Session.Entry 存在且版本匹配
          ∧ PDP.PERMIT（每次）
          ∧ Provider/Tool 侧 ACL 通过
```

- `AssetPermission` **不**参与上述运行判定；
- `Grant` **不**能绕过 PDP；`PDP` **不**能扩大 Grant 的能力集合；
- `Approval` 只是 Grant 激活的前置事实，不是访问凭据；
- Tool Gateway 的 `ToolGrant`（ADR-0010）是执行期短期许可，与 MKT Grant 同名不同物，P1 不合并。

## 5. 越权 / 过期 / 撤销行为（必须可测）

| 场景 | 新会话 | 已存在会话的 Resolve/调用 | 错误码 | 审计 |
|---|---|---|---|---|
| Grant 未激活/非 ACTIVE | 拒绝 | 拒绝 | `GRANT_NOT_ACTIVE`(403) | DENY + Decision |
| Grant 过期 | 拒绝 | 拒绝 | `GRANT_EXPIRED`(403) | 同上 |
| Grant 撤销（`revocation_epoch+1`） | 拒绝 | 拒绝（epoch 不匹配） | `GRANT_REVOKED`(403) / `RT_REVOCATION_EPOCH_STALE`(403) | 同上 + outbox 终止事件 |
| Grant 版本漂移（Release 变了） | 拒绝 | 拒绝 | `GRANT_VERSION_MISMATCH`(409) | 同上 |
| 能力越界（请求 subset 外） | 拒绝 | 拒绝 | `GRANT_CAPABILITY_NOT_IN_REVISION`(409) / `SM_CAPABILITY_ESCALATION`(409) | 同上 |
| Subscription 未激活/过期/取消 | 拒绝（required 时） | 拒绝（required 时） | `SESSION_SUBSCRIPTION_REQUIRED` / `SESSION_SUBSCRIPTION_INACTIVE`(403) | 同上 |
| Subscription 的 Grant 被撤销 | 拒绝 | 拒绝 | `SUBSCRIPTION_GRANT_MISMATCH`(409) / `GRANT_REVOKED` | 同上 |
| 知识版本/索引构建 DEPRECATED | 拒绝 | 拒绝 | `KNOWLEDGE_INDEX_BUILD_DEPRECATED`(409) | 同上 |
| 上下文 provider 版本未发布/未绑定资产 | 拒绝 | 拒绝 | `CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED` / `CONTEXT_PROVIDER_ASSET_UNBOUND` | 同上 |
| 跨租户（tenant 不匹配） | 拒绝 | 拒绝 | `TENANT_ACCESS_DENIED` / `GRANT_TENANT_MISMATCH` | 同上，不泄露存在性 |
| Tool/Knowledge/Context 单次 PDP DENY | 拒绝 | 拒绝 | `TOOL_DENIED` / `KNOWLEDGE_ACCESS_DENIED` / `CONTEXT_RESOLVE_DENIED` | Decision + runtime audit |
| AssetPermission 撤销 | 不受影响 | 不受影响 | — | `ast.permission.revoke` 审计 |
| Runtime Identity 撤销 | 拒绝 | 拒绝（下次请求 401） | `RUNTIME_IDENTITY_REVOKED` | 身份审计 |

「已存在会话」的处置原则：**每次调用实时求值**，不依赖会话创建时的快照；撤销即时性优先于可用性（fail-closed）。

## 6. API（P1-6 新增/复用）

| 方法/路径 | 权限 | 状态 |
|---|---|---|
| `POST /api/v1/market/listings`、`PUT .../revisions/:no`、`POST .../submit`、`POST .../unlist` | 既有 `mkt.listing.*` | 复用 P0 |
| `POST /api/v1/market/applications` | 认证用户/岗位 | 新增 |
| `POST /api/v1/market/applications/:id/submit` | 申请人 | 新增（同事务建 Grant + 审批） |
| `POST /api/v1/market/applications/:id/withdraw` | 申请人 | 新增 |
| `GET /api/v1/market/applications`、`/:id` | 本人/管理员 | 新增 |
| `POST /api/v1/market/grants/:id/submit`、`/activate`、`/revoke` | 既有 | 复用 P0 |
| `POST /api/v1/market/subscriptions` | 管理员（基于 ACTIVE Grant） | 新增 |
| `POST /api/v1/market/subscriptions/:id/suspend`、`/resume`、`/cancel` | 管理员 | 新增 |
| `GET /api/v1/market/subscriptions`、`/:id` | 本人/管理员 | 新增 |
| `POST /api/v1/market/sessions`（既有） | Grant/Subscription/PDP | 扩展检查点 |

约束：所有写 API 带 `Idempotency-Key`；审计 action 必须先在 SEC action registry 登记（P1-6 前置，见 P0 差距清单）；跨租户 404/403 且写拒绝审计。

## 7. 错误码（域内新增，不进入 `TARGET_ERROR_CODES`）

| 码 | HTTP | 触发 |
|---|---|---|
| `APPLICATION_NOT_FOUND` | 404 | 不存在/跨租户 |
| `APPLICATION_STATE_INVALID` | 409 | 非当前状态允许的动作 |
| `APPLICATION_FIELDS_REQUIRED` | 422 | 缺 applicant/purpose/capabilities |
| `APPLICATION_CAPABILITY_INVALID` | 409 | 能力不是 revision 子集 |
| `APPLICATION_ALREADY_GRANTED` | 409 | 已有 ACTIVE Grant |
| `APPLICATION_APPLICANT_INVALID` | 403 | 岗位不存在/非 ACTIVE |
| `SUBSCRIPTION_NOT_FOUND` | 404 | 不存在/跨租户 |
| `SUBSCRIPTION_STATE_INVALID` | 409 | 非法迁移 |
| `SUBSCRIPTION_GRANT_MISMATCH` | 409 | grant/revision/subject 不一致 |
| `SUBSCRIPTION_GRANT_NOT_ACTIVE` | 409 | 引用的 Grant 非 ACTIVE |
| `SUBSCRIPTION_EXPIRED` | 403 | 已过期 |
| `SESSION_SUBSCRIPTION_REQUIRED` | 403 | required 但无 Subscription |
| `SESSION_SUBSCRIPTION_INACTIVE` | 403 | Subscription 非 ACTIVE |

复用既有：`GRANT_*`、`LS_*`（listing）、`APPROVAL_*`、`ASSET_*`、`SM_CAPABILITY_ESCALATION`、`TENANT_ACCESS_DENIED`。

## 8. 验收用例

- **MK-01**：Listing 提交 → 审批 `PENDING` → 审批通过 → Revision `PUBLISHED`；文案修订不改变 RolePackage/Grant。
- **MK-02**：Application `DRAFT→SUBMITTED` 同事务生成 Grant `DRAFT→PENDING_APPROVAL`；审批通过后 Grant `ACTIVE` 需 `activateGrant` 校验收据（不得直接 ACTIVE）。
- **MK-03**：Application 请求 revision 外能力 → `APPLICATION_CAPABILITY_INVALID`/`GRANT_CAPABILITY_NOT_IN_REVISION`，不创建 Grant。
- **MK-04**：Subscription 基于 ACTIVE Grant 创建 → `ACTIVE`；Grant 撤销 → Subscription `REVOKED`，新会话 `SESSION_SUBSCRIPTION_INACTIVE`。
- **MK-05**：`market.subscription.required=false` 时 P0 会话回归 PASS；`true` 时无 Subscription → `SESSION_SUBSCRIPTION_REQUIRED`。
- **MK-06**：Grant 过期后已有会话的下一次 Resolve → `GRANT_EXPIRED`，审计 DENY 行数 +1，响应无内容。
- **MK-07**：Grant 撤销后 `revocation_epoch` +1；旧纪元请求 → `RT_REVOCATION_EPOCH_STALE`。
- **MK-08**：跨租户申请/订阅/会话 → 拒绝且不泄露存在性。
- **MK-09**：`AssetPermission` 被撤销后，运行链路**仍然**按 Grant/PDP 判定（证明两者不互相替代）。
- **MK-10**：审批 `STALE`/`EXPIRED` → Application `EXPIRED`，Grant 不激活，新会话拒绝。

## 9. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-11-25 | P1-1 初版：权责矩阵、六个状态机（Listing/Application/Approval/Grant/Subscription/Session）、三权判定表、越权/过期/撤销行为、API/错误码/验收。 |
| 2026-11-25 | **P1-6 实施注记**（不改契约语义）：v61 expand-only 迁移、Application/Subscription 领域服务、S2 检查点接线、API/错误码落地与偏差（D-1～D-7）。见 [`phase2-p1-mkt-application-subscription-impl-notes.md`](./phase2-p1-mkt-application-subscription-impl-notes.md)；runbook 见 [`../ops/p1-6-mkt-application-subscription-runbook.md`](../ops/p1-6-mkt-application-subscription-runbook.md)。 |
| 2026-11-25 | **P1-8a 实施注记**（不改 §2.3 审批语义）：legacy 移动审批（`approval` 单表）迁到 `/api/v1/approvals/legacy*`，补租户/角色/SoD/审计；legacy `/approvals*` 保留为过渡口（`Deprecation` 头 + `LEGACY_WRITE_GUARD_MODE`，enforce → 410 `LEGACY_APPROVAL_WRITE_DISABLED`）；**不新增 kind**、不写 SEC `approvals*` 表。见 [`phase2-p1-legacy-approval-api.md`](./phase2-p1-legacy-approval-api.md)；runbook 见 [`../ops/p1-8a-legacy-approval-migration-runbook.md`](../ops/p1-8a-legacy-approval-migration-runbook.md)。 |
