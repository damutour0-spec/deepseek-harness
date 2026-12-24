# GAPC-P0-05 Decision 把 Grant 当前 epoch 当作输入：B 线接口契约

- 状态：**实现与契约同 PR 提交（B 线待复核）**；PR **#143**（https://github.com/damutour0-spec/deepseek-harness/pull/143）；不构成生产准入、不构成 M3 门禁 PASS
- 基线：主线 `feat/eaagp001-ontology-skill` @ `b5e3d52`；分支 `feat/p0-05-impl-20261223`
- 主责：B 线（PDP/PEP/Decision 证据/Grant 只读读取/缓存/工具门接线）
- 依据：`.tasks/in-progress/AC-M3-CONTRACT/contract.md` §1.3（T3）、§2.2（epoch 如何传到 Decision）、§4.1 B1–B12、§4.2 R6（`observed_grant_epoch` 仅投影）；`.tasks/in-progress/GAP-C/cross-domain-architecture-remediation-v1.md` §2.1/§2.2/§4.2、GAPC-P0-05；`docs/ops/p0-05-impl-plan-20261223.md`；`docs/ops/b-reply-ac-20261223.md` 六项接口承诺
- 边界（本卡不碰）：
  - **不写** `market_grant`（C 写路径）、`runtime_assignments`/`task_run`（RUN）、`market_session`/`market_lease`（DELIV/C）；
  - **不改** C `governance/src/market/grant.ts` 写入语义、RUN `governance/src/fleet-v1.ts`；
  - **不碰** P0-07 的 `delivery/session-api.ts` 消费逻辑（只读消费 Decision + 终止策略留给 P0-07）；
  - **不改** `AUTHZ_PEP_MODE` / `MARKET_*` / `RUNTIME_IDENTITY_MODE` / 生产配置；不部署；
  - **不新增迁移**：v81/v82 留给 P0-06；Grant 证据走明确 `environment` 路径 + 既有索引检索（见 §2.3）；v80 仍是最新迁移。
- 实现证据：`docs/ops/p0-05-impl-evidence-20261223.md`

## 1. 六项接口总览（对 A/C 2026-12-23 请求）

| # | 承诺 | 交付 | 位置 |
|---|---|---|---|
| ① | Decision 含 `grant_id` + `revocation_epoch`，可查询/可审计 | Decision 输入/输出 + `authorization_decisions.environment` 固定路径 + 查询 helper/SQL 示例（无新列/无迁移） | §2、§3 |
| ② | Grant 单一权威读取接口 | `readAuthoritativeGrant`（只读 SELECT，按 tenant+grant 隔离）+ `evaluateGrantAuthority` | §4 |
| ③ | `grantSnapshot` 字段对齐 P0-06 | `GrantAuthoritySnapshot` 字段 + P0-06 列映射表 + 稳定摘要 | §5 |
| ④ | ActionRegistry/PolicySnapshot | `loadDecisionPolicySnapshot`：复用 TD-02 `bPolicySnapshot`/`actionRegistry` 形状；Grant 策略目录 `pol.grant.*` | §6 |
| ⑤ | 撤权/旧 ALLOW 夹具 | `governance/test/gapc-p0-05-fixture.mjs` + 单测/真实库测试（撤权→新 DENY、旧 ALLOW 不重放、PDP 不可达 fail-closed、缓存失效） | §7、§8 |
| ⑥ | PR/窗口 | PR 开出即同步 A/C；预计 1–2 工作日；回滚见 §10 | §10 |

## 2. Decision 输入与判定（①）

### 2.1 PDP 输入

`governance/src/pdp.ts` 的 `EvaluateInput` 新增：

```ts
grantId?: string | null;
```

- `grantId` 必须由服务端从已验证的 RIT/会话/Manifest 派生（`SessionManifest.authorization.grantId` / 会话 `grant_id` / `runtimeActor.grantId`），**不接受请求体自报**作为 Decision 依据。
- 提供 `grantId` 时，`evaluateDecision` 每次调用都：
  1. 先读取策略快照 `loadPolicySnapshot`（失败向上抛，调用方 fail-closed）；
  2. **读取权威 Grant 行**：`readAuthoritativeGrant(db, { grantId, tenantId: 调用者租户, now })`（失败向上抛）；
  3. 在任何**缓存查询之前**完成 Grant 失效判定：
     - 失效 → 直接返回**新 DENY**（不查缓存、不写缓存）；
     - 有效 → `cache.observeGrant(grant)`（丢弃该 grant 更小 epoch 的缓存条目）后再查缓存/策略；
  4. 把 `grantId` / 当前 `revocationEpoch` / `grantStatus` / `grantRevision` 写入 `AuthzDecision` 与 `resourceDigest`。
- 调用者租户 = `input.selectedTenantId ?? principal.selectedTenantId`；无法确定 → `GRANT_TENANT_REQUIRED`（fail-closed）。
- 未带 `grantId` 的既有调用（控制台/legacy）行为不变；`AuthzDecision` 新增字段显式为 `null`。

### 2.2 Grant 失效 → 新 DENY

| 权威 Grant 行状态 | `reasonCode` | `policyId`（B 策略 ID） | 消费建议 `consumerGuidance` | 判定要点 |
|---|---|---|---|---|
| `status=REVOKED`（或 `revoked_at` 非空） | `GRANT_REVOKED` | `pol.grant.revoked.stop` | `STOP_SESSION_AND_REVOKE_LEASE` | 撤权胜出；epoch 取自 Grant 行 |
| `status=EXPIRED`，或 `status=ACTIVE` 且 `now >= expires_at` | `GRANT_EXPIRED` | `pol.grant.expired.stop` | `STOP_SESSION_AND_REVOKE_LEASE` | 即使没人调用 expire、`status` 仍写 ACTIVE 也按过期处理（GAP-C §4.1） |
| `status` 为 `DRAFT`/`PENDING_APPROVAL`/`REJECTED`/`SUPERSEDED`，或 `now < effective_at`、`effective_at` 不可解析 | `GRANT_NOT_ACTIVE` | `pol.grant.not_active.stop` | `STOP_SESSION_AND_REVOKE_LEASE` | 未生效/非 ACTIVE 即无效 |
| 调用者租户下不存在（含跨租户） | `GRANT_NOT_FOUND` | `pol.grant.not_found.deny` | `DENY_ONLY` | 按 `(grant_id, tenant_id)` 读取；不泄露另一租户对象存在性；epoch 记 `null`（不伪造） |
| 调用者租户无法确定 | `GRANT_TENANT_REQUIRED` | `pol.grant.tenant_required.deny` | `DENY_ONLY` | fail-closed |

- 每个 DENY 都是**新的** `AuthzDecision`：新 `decisionId`（`dec_<uuid>`）、`effect='DENY'`、`reasonCode`、`policyId`、`policyVersion`（`pol_<digest16>`）、`policyDigest`（`sha256:...`）、`grantId`、`revocationEpoch`（能读到权威行时）、`grantStatus`、`grantRevision`；`obligations` 仍为 deny-safe 默认值。
- DENY 不缓存（`cacheKey=null`）。
- **旧 ALLOW 不重放**：
  - 失效判定先于缓存查询，缓存中旧 epoch 的 ALLOW 不会被返回；
  - 缓存键含 `grant_id` + `revocation_epoch` + `grantStatus` + `grantRevision` + 期限；epoch 递增自然 miss；
  - 观察到更大 epoch 时 `DecisionCache.observeGrant` 丢弃该 grant 更小 epoch 的条目；`invalidateGrant` 供事件/撤权驱动显式失效；
  - 过期不改变 epoch 时，仍因「先读权威行、后查缓存」得到新 DENY，不会命中旧 ALLOW。
- **PDP/Grant 不可达 fail-closed**：
  - `evaluateDecision` 在策略快照或 Grant 读取抛错时向上抛出；
  - 工具门（ERP/QMS）把异常收敛为 `DENY / AUTHORIZATION_UNAVAILABLE`（不触达 Adapter、不返回工具结果）；
  - 若决策存储同时不可用，工具门返回 503/`*_AUTHORIZATION_UNAVAILABLE`，不执行；
  - 缓存失效不能替代 PEP：缓存里即使还有旧 PERMIT，Grant 读取失败时也会抛出而不是回退缓存。

### 2.3 Policy ID 规则（非 Grant 失效场景）

`AuthzDecision.policyId` 的取值为「决定本 Decision 的 B Policy 标识」：

| 场景 | `policyId` |
|---|---|
| DB `policy` 行 allow/deny 命中（`EXPLICIT_ALLOW`/`EXPLICIT_DENY`） | `policy:<id>` |
| 内置 allow 基线命中（会话只读 / ERP 工具门） | `builtin:<subject>:<action>:<resource>` |
| Grant 授权门 DENY | `pol.grant.*`（见 §2.2） |
| 无匹配策略（`NO_MATCHING_POLICY`/`NO_ROLE_ASSIGNMENT`） | `null` |

`policyVersion`/`policyDigest` 始终是该次策略快照的版本/摘要；Grant 失效 DENY 也携带它们（策略快照仍须可读，否则 fail-closed）。

### 2.4 已接线的受保护调用

| 调用链 | Grant 上下文来源 | 结果/记录 |
|---|---|---|
| ERP MCP `tools/call`（工具门） | `runtimeActor.grantId` / `context.grantId`（RIT 会话绑定 → `SessionManifest.authorization.grantId`） | `evaluateDecision` → `authorization_decisions`（`environment.grantId`/`revocationEpoch`/…） |
| ERP MCP 写门 `erp.update_work_order_status` | 写服务 `input.runtimeActor.grantId` | 同上（写门 Decision 行） |
| QMS MCP `tools/call`（工具门） | `loadQmsSessionContext` → `QmsMcpSessionContext.grantId`（签名 Manifest）；缺省回退 `sessionManifest.authorization.grantId` | 同上（`recordToolDecision`） |
| Route PEP（`/authz` 敏感路由） | `registerRoutePep` 的可选 `grantIdOf(req, entry)`；`evaluateRoutePep(..., { grantId })` | 带 Grant 的路由：enforce DENY 也先落 Decision 行再拒绝；非 Grant 路由保持既有行为 |
| `delivery/runtime-resolve.ts` | `session.session.grantId` | PDP 输入带 `grantId`；环境字段含 `revocationEpoch`/`grantStatus`/`grantRevision`/`policyId`（既有 Grant 预检保留） |
| `context/context-access.ts` | 既有 `grant.grant_id` | PDP 输入带 `grantId`；预检与 PDP 的 Decision 证据补齐顶层 `revocationEpoch`/`grantStatus`/`grantRevision`/`policyId`（既有 reason/HTTP 码不变） |
| E-01 会话创建决策（`session-authz-decision.ts` 辅助） | 调用方 `grantId` | 证据补 `revocationEpoch`/`grantStatus`/`grantRevision`/`policyId`（只读 best-effort；`session-api.ts` 未改） |

**未接线/边界**：`delivery/session-api.ts` 的 P0-07 消费逻辑（Decision → 终止会话/释放租约）不在本卡；`registerRoutePep` 默认不注入 `grantIdOf`（P0-07/调用方按需注入）；LEGACY 无会话/无 Grant 路径保持原行为，P0-06/LEASE-M3 负责把「会话绑定 + grant 快照非空」变成前置。

> E-01 行是会话创建工作流证据（不是 PDP 策略匹配）：`SESSION_CREATE_ALLOWED` 的 `policyId` 为 `null`（沿用 `policyVersion`/`policyDigest`）；因 Grant 失效被拒的 E-01 行按 `reasonCode` 映射到 `pol.grant.*`。P0-07 若需要 E-01 层更强的策略引用，可在 session-api 侧消费 Decision 时补齐（本卡不改 `session-api.ts`）。

## 3. Decision 记录落点与查询（①）

### 3.1 落点：`environment` 固定路径（无新列、无迁移）

`authorization_decisions` 列不变；Grant 证据写在其 `environment` JSONB 的**顶层可查询字段**（与 E-01 既有 `environment.grantId` 一致）：

| 逻辑字段（snake/camel） | `environment` 路径 | 类型 | 来源 |
|---|---|---|---|
| `grant_id` / `grantId` | `environment->>'grantId'` | text | 本次权威读取的 `market_grant.grant_id`（读不到行时为调用方声明的 `grantId`，供审计） |
| `revocation_epoch` / `revocationEpoch` | `environment->>'revocationEpoch'` | integer | 本次权威读取的 `market_grant.revocation_epoch`（**不取** Assignment 快照/`observed_grant_epoch`） |
| `grant_status` / `grantStatus` | `environment->>'grantStatus'` | text | 本次读取时刻的有效状态（ACTIVE/REVOKED/EXPIRED/DRAFT/…） |
| `grant_revision` / `grantRevision` | `environment->>'grantRevision'` | integer | 本次权威读取的 `market_grant.revision` |
| `policy_id` / `policyId` | `environment->>'policyId'` | text | 决定本 Decision 的 Policy ID（§2.3） |
| `pdp_decision_id` / `pdpDecisionId` | `environment->>'pdpDecisionId'` | text | PDP 签发 `decisionId`（`dec_...`），工具门/写门行写入 |

同时保留既有字段（`source`/`routeId`/`toolName`/`sessionId`/`taskRunId`/`runtimeActor` 等）。`environment.runtimeActor.grantId` 仍是**运行身份关联**；`environment.grantId` + `environment.revocationEpoch` 是**本次 Decision 的授权依据/输入**，两者不得互相替代。

### 3.2 Decision ID 口径

- PDP 签发的 `AuthzDecision.decisionId`（`dec_<uuid>`）：每次求值/每次缓存命中重签，代表本次决策。
- 持久化行 `authorization_decisions.id`：
  - route PEP：等于 `decisionId`；
  - ERP/QMS 工具门/写门：内容寻址 `ad_erp_*`/`ad_tool_*`（同请求/同幂等键去重，带 Grant 时 grant+epoch 参与寻址）；PDP 的 `dec_*` 同时写入 `environment.pdpDecisionId`。
- P0-07 引用「Decision ID」时请明确取 `authorization_decisions.id`（证据行）与/或 `environment.pdpDecisionId`（PDP Decision）；两者都在同一行可读。

### 3.3 查询示例（只读）

```sql
-- Q1：某 Grant 当前 epoch 下的决策（先按 tenant + 时间窗走既有索引，再按 environment 过滤）
SELECT id,
       action,
       decision,
       reason,
       policy_version,
       policy_digest,
       decided_at,
       environment->>'pdpDecisionId'          AS pdp_decision_id,
       environment->>'grantId'                AS grant_id,
       NULLIF(environment->>'revocationEpoch','')::int AS revocation_epoch,
       environment->>'grantStatus'            AS grant_status,
       environment->>'policyId'               AS policy_id
  FROM authorization_decisions
 WHERE tenant_id = $1
   AND environment->>'grantId' = $2
   AND environment->>'revocationEpoch' = $3          -- 文本比较，避免对非目标行做 ::int
   AND decided_at >= $4::timestamptz                 -- 建议必传时间窗
 ORDER BY decided_at DESC, id DESC
 LIMIT $5;
```

```sql
-- Q2：撤权前后对照（同一 Grant 的旧 ALLOW 与撤权后新 DENY，不同 epoch 都要保留）
SELECT id, decision, reason,
       environment->>'grantId' AS grant_id,
       NULLIF(environment->>'revocationEpoch','')::int AS revocation_epoch,
       environment->>'grantStatus' AS grant_status,
       environment->>'policyId' AS policy_id,
       decided_at
  FROM authorization_decisions
 WHERE tenant_id = $1
   AND environment->>'grantId' = $2
   AND decided_at >= $3::timestamptz
 ORDER BY decided_at ASC, id ASC
 LIMIT 100;
```

```sql
-- Q3：按会话（`environment.sessionId` 有表达式索引）收窄后查该会话的 Grant 决策
SELECT id, action, decision, reason,
       environment->>'grantId' AS grant_id,
       NULLIF(environment->>'revocationEpoch','')::int AS revocation_epoch
  FROM authorization_decisions
 WHERE (environment->>'sessionId') = $1
   AND environment->>'grantId' IS NOT NULL
 ORDER BY decided_at DESC
 LIMIT 100;
```

- 程序侧只读 helper：`queryGrantDecisionEvidence(db, { tenantId, grantId, revocationEpoch?, since?, limit? })`（`governance/src/grant-authority.ts`）；返回 `grant_id`/`revocation_epoch`/`grant_status`/`grant_revision`/`policy_id`/`pdp_decision_id` 投影。测试见 §8。
- **索引/检索方式**：不新增列/索引/迁移；Q1/Q2 使用既有 `idx_authorization_decisions_tenant (tenant_id, decided_at)`（v33）收窄租户+时间窗；Q3 使用既有 `idx_authz_decisions_env_session ((environment->>'sessionId'))`（v52）。`environment->>'grantId'` 在收窄后过滤；不把整行 environment 当不透明 blob（字段为固定顶层键，可按 SQL 直接投影/过滤）。
- 若后续把「跨租户/大租户按 grant 查询」列为 SLO，可另立 **v83** 增加 `((environment->>'grantId'))` 表达式索引；本卡不占用 v81/v82，也不抢 v83（需先与 A/C 对齐后再登记）。

## 4. Grant 单一权威读取接口（②）

`governance/src/grant-authority.ts`（B 线只读 helper；只执行 `SELECT`）：

```ts
readAuthoritativeGrant(db, { grantId, tenantId, now? }): Promise<GrantAuthoritySnapshot | null>
```

- SQL：`SELECT * FROM market_grant WHERE grant_id=$1 AND tenant_id=$2`（只读；无 INSERT/UPDATE/DELETE）。
- 返回 `null`：`grantId`/`tenantId` 为空、该租户下不存在、或 Grant 属于其他租户（不泄露另一租户存在性）。
- 抛出：数据库错误向上抛；调用方（PDP/工具门）fail-closed。
- `projectAuthoritativeGrant(row, now)`：行 → 快照（不发起 IO；供测试/工具复算）。
- `evaluateGrantAuthority(snapshot, { expectedTenantId, now? })`：按 §2.2 判定，返回 `{ valid, reasonCode, policyId, detail }`。
- `GRANT_DENY_POLICY_CATALOG`：`pol.grant.*` 的 `reasonCode`/`effect`/`consumerGuidance`/`description`；`grantDenyPolicyOf(reasonCode)` / `grantDenyPolicyIdOf(reasonCode)` 供 P0-07 引用。
- **不写 Grant**：不修改 `market_grant`、不修改 C `market/grant.ts`；不读 Assignment 快照/`observed_grant_epoch` 作为授权依据。
- 语义与 C 对齐：`effectiveStatus`（ACTIVE+过期 → EXPIRED）与能力规范化（五维、knowledge 为空不输出、非法项丢弃）由测试对 `market/grant.ts` 的 `effectiveGrantStatus` / `canonicalCapabilities` 做 parity 校验（防漂移）；本模块不运行时导入 `market/grant.ts`（避免 `pdp ↔ release-authority-read` 循环依赖）。
- 现有 `context-access.ts`/`runtime-resolve.ts` 的既有 Grant 预检保留（它们本来就读取权威 Grant 行并拒绝失效 Grant）；P0-05 为其补 Decision 证据字段，不重写其预检。

## 5. `grantSnapshot` 字段对齐 P0-06（③）

`GrantAuthoritySnapshot`（`schemaVersion='eaagp.grant-authority/v1'`）字段：

| 分组 | 字段 |
|---|---|
| 标识/租户 | `grantId`、`tenantId`、`status`、`effectiveStatus`、`active` |
| epoch/版本 | `revocationEpoch`、`revision`、`digest`（内容寻址摘要） |
| Release | `releaseId`、`releaseContentDigest` |
| 主体 | `subjectType`、`subject: { type, orgPositionIds[], digest }`、`subjectDigest` |
| 能力 | `allowedCapabilities`（五维规范对象）、`capabilityRefs`（`ref@version` 投影）、`capabilityDigest` |
| 期限/撤销 | `effectiveAt`、`expiresAt`、`expired`、`revokedAt`、`revokedBy`、`revokeReason` |

P0-06 `runtime_assignments` 快照列 / `authorization_snapshot.grantSnapshot` 映射（同表亦以 `P06_GRANT_SNAPSHOT_FIELD_MAP` 导出）：

| P0-06 列（snake） | 本快照字段（camel） | 说明 |
|---|---|---|
| `grant_id` | `grantId` | 权威 `market_grant.grant_id` |
| `grant_revision_at_create` | `revision` | 创建事务内快照；之后 Grant 变化不改此列 |
| `grant_epoch_at_create` | `revocationEpoch` | 创建时 epoch 快照；**不是**当前 epoch（当前 epoch 由 B 读 Grant 行） |
| `release_id` | `releaseId` | 钉住的 Release |
| `release_content_digest` | `releaseContentDigest` | Release 内容摘要 |
| `tenant_id` | `tenantId` | 服务端租户 |
| `subject_type` | `subjectType` | 当前 `ORG_POSITION` |
| `subject_id` | `subject.orgPositionIds[]` 中经服务器主体快照核验的单个岗位 | 多岗位每个岗位一行；禁止用调用方用户 ID；不把 `subject_id` 收成摘要 |
| `subject_digest` | `subjectDigest` | 主体快照摘要 |
| `allowed_capabilities` | `allowedCapabilities` | 五维对象；Assignment 生效范围必须是其子集（`capabilityRefs` 便于比对） |
| `capability_digest` | `capabilityDigest` | Grant 全量能力摘要（不混用 `scope_digest`） |
| `status` / `observed_grant_status` | `status` / `effectiveStatus` | `observed_grant_status` 是 RUN 从 Grant 行观察的投影；`effectiveStatus` 已应用期限 |
| `observed_grant_epoch` | `revocationEpoch` | RUN 只读观察列（可空）；仅投影，不替代 B 读权威 Grant |
| `effective_at` / `expires_at` | `effectiveAt` / `expiresAt` | 期限；`active` 已综合 `[effective_at, expires_at)` |

- `digest` 只覆盖 Grant 行事实（不含 `effectiveStatus`/`active`/`expired` 等读取时刻派生值），同一行在不同时刻读取摘要稳定；`grantAuthoritySnapshotDigest(withoutDigest)` 可复算。
- P0-06 可据此强制 `authorization_snapshot.grantSnapshot` 非空且完整（`grant_id` 存在时）；本卡不修改 RUN 的 `task-definition.ts`/`fleet-v1.ts`。

## 6. ActionRegistry / PolicySnapshot 只读快照（④）

`governance/src/decision-policy-snapshot.ts`：

```ts
loadDecisionPolicySnapshot(db): Promise<DecisionPolicySnapshot>
```

- `bPolicySnapshot`：与 TD-02 `buildPolicySnapshot` 的 `bPolicySnapshot` **逐字段一致**（`source='pdp.loadPolicySnapshot'`、`policyVersion`、`policyDigest`、`policyIds`、`builtinPolicyCount`、`databasePolicyCount`）。
- `actionRegistry`：与 TD-02 `actionRegistry` **逐字段一致**（`source`、`registryId`、`schemaVersion`、`status`、`aliasVersion`、`digest`、排序后的 `actions`）。
- `snapshotRole='READ_ONLY_POLICY_SNAPSHOT_NOT_A_DECISION'`：显式声明不是 Decision；每次受保护调用仍需新的 Decision。
- `grantPolicies`：追加 `GRANT_DENY_POLICY_CATALOG`（不改变 TD-02 的 builtin/database 计数与 `policyIds`；Grant 授权门不是 role policy 行）。
- TD-02 的 `policies`/`policyDigest`/`rolePackageId`/`roleId` 属于 ROLE/RUN 装配上下文，不在本 B 只读引用内（P0-06/TD-02 保留原样）。
- 供 P0-07 DENY 引用：
  - `Policy ID`：读 `environment->>'policyId'`（`pol.grant.*` / `policy:<id>` / `builtin:...`）；`pol.grant.*` 的语义/消费建议见 `GRANT_DENY_POLICY_CATALOG`；
  - `Decision ID`：`authorization_decisions.id` 与 `environment->>'pdpDecisionId'`（见 §3.2）；
  - `原因`：`reason`/`reasonCode`（`GRANT_REVOKED`/`GRANT_EXPIRED`/`GRANT_NOT_ACTIVE`）与 `policyVersion`/`policyDigest`。
- 一致性由测试对 TD-02 `buildPolicySnapshot` 输出做 `deepEqual` 校验（单测 + 真实库测试）。

## 7. 缓存（①/⑤）

`governance/src/decision-cache.ts`：

- 键版本 `DECISION_CACHE_KEY_VERSION='decision-cache-v2'`；`decisionCacheKey` 含：
  - `tenantIds` + `selectedTenantId`；
  - `grant: { tenantId, grantId, revocationEpoch, status, revision, expiresAt }`（无 Grant 时为 `null`）；
  - `action`、`resource`、`scope`、`requestHash`（Digest）、`policyDigest` + `policyVersion`（缺省由 digest 派生）；
  - 既有主体三版本 + 主体撤销 epoch + context。
- `DecisionCache.observeGrant({ tenantId, grantId, revocationEpoch })`：更大 epoch → 丢弃该 `(tenant, grant)` 更小 epoch 的条目；同/更小 epoch 不降级；返回清除数。
- `DecisionCache.invalidateGrant(grantId, tenantId?)`：显式事件驱动失效；`grantEpochObserved(...)` 供诊断/测试。
- 行为：只缓存 R0/R1 普通只读 PERMIT；DENY 不缓存；带 Grant 的失效判定先于缓存；有效 Grant 的 PERMIT 缓存仍绑定当前 epoch/状态/revision/期限；PDP/Grant 读取失败时抛错，不返回缓存。
- `AUTHZ_DECISION_CACHE_MODE` 语义不变（`on`/`shadow`/`off`）；`shadow` 的 `observeGrant` 也委托底层缓存。

## 8. 夹具与测试（⑤）

夹具（**仅测试**）：`governance/test/gapc-p0-05-fixture.mjs`

- `grantAuthorityRow(overrides)` / `insertGrantRow(client, overrides)`：构造/插入 `market_grant` 行（ACTIVE/EXPIRED/DRAFT/跨租户）。
- `revokeGrantFixture(client, { tenantId, grantId, reason })`：**仅测试**模拟 C 撤权事务结果（`status=REVOKED`、`revocation_epoch+1`、`revision+1`、`revoked_at/by/reason`）；不写 session/lease/task_run；B 代码不调用。
- `runtimeActorForGrant(grantId, {...})`：进程内 `runtimeActor` 投影（非真实 RIT 签名）。
- `P005_*` 常量、`P005_ERP_TOOL_POLICY`、`P005_DEFAULT_CAPABILITIES`。

测试：

| 文件 | 类型 | 覆盖 |
|---|---|---|
| `governance/test/gapc-p0-05-grant-authority.test.mjs` | fake DB 单测（17 例） | Grant 读取/快照/判定；P0-06 字段映射；parity（effectiveStatus/capabilities）；ACTIVE→PERMIT；撤权/过期/非 ACTIVE/不存在/跨租户/无租户→DENY + Policy ID；PDP 不可达；工具门透传；缓存键/旧 ALLOW 不重放/过期不命中/observeGrant/invalidateGrant；Route PEP Grant DENY 留证；PolicySnapshot 与 TD-02 形状一致；证据查询 helper |
| `governance/test/gapc-p0-05-grant-decisions-db.test.mjs` | embedded-postgres + 全量迁移（6 例） | 无新迁移/v81–v82 未占用；真实 `market_grant` 读取（只读、字段、跨租户、过期）；TD-02 快照 parity；ERP MCP 工具门 ACTIVE→PERMIT（epoch=1）→ C 撤权（epoch=2）→ 同一 requestId 新 DENY `GRANT_REVOKED`、Adapter 未执行、旧 ALLOW 行不改、按 environment 路径查新旧 epoch；过期/DRAFT/不存在/跨租户 DENY；Grant 存储不可达 fail-closed（无执行、DENY `AUTHORIZATION_UNAVAILABLE` 留证） |

复用方式（供 P0-06 / P0-07 / ACX-B-M3）：用 `grantAuthorityRow`/`insertGrantRow` 造 Grant 行；用 `revokeGrantFixture` 模拟 C 撤权结果；用 `runtimeActorForGrant` 投影运行身份；断言 `authorization_decisions` 的 `environment->>'grantId'` / `->>'revocationEpoch'` / `->>'policyId'` 与 `decision`/`reason`。

**NOT RUN / 未覆盖**：真实 RIT + 真实 DB 的 HTTP 端到端（ERP/QMS `tools/call` + 撤权 + 新 DENY）在 LAB/ACX-B-M3（本卡不是生产验收）；`session-api.ts` 消费 Decision 终止会话/释放租约（P0-07）；C `grant.ts` 撤权事务实际改写（C 域）；RUN Assignment 快照/`DRAINING`（P0-06/P0-07 RUN）；`AUTHZ_PEP_MODE=enforce` 生产窗口；完整 `npm test`（见证据文档实际执行清单）。

## 9. 变更文件与边界

- 新增：`governance/src/grant-authority.ts`、`governance/src/decision-policy-snapshot.ts`、`governance/test/gapc-p0-05-fixture.mjs`、两个测试文件、本契约、`docs/ops/p0-05-impl-evidence-20261223.md`
- 修改（B 线）：`governance/src/pdp.ts`、`decision-cache.ts`、`pep.ts`、`tools/tool-invocation.ts`、`integrations/erp-decisions.ts`、`erp-mcp-server.ts`、`erp-mcp-http.ts`、`erp-write.ts`、`erp-types.ts`、`qms-mcp-server.ts`、`qms-mcp-http.ts`、`delivery/runtime-resolve.ts`、`delivery/session-authz-decision.ts`、`context/context-access.ts`、`test/p1-16-qms-mcp-http.test.mjs`（fake DB 补 `market_grant` 行）、`test/p1-tool-asset-v2.test.mjs`（补 `market_grant` 夹具行）
- 未改：`market/grant.ts`、`fleet-v1.ts`、`delivery/session-api.ts`、`task-definition.ts`、`migrations.mjs`、任何迁移 SQL、生产配置/开关。

## 10. PR / 窗口 / 回滚（⑥）

- PR：B 线独立 PR（分支 `feat/p0-05-impl-20261223`），不 force、不推主线；PR 描述含六项接口/字段/夹具/窗口/未覆盖/回滚。A/C 在 PR 开出后同步；P0-06 在 P0-05 合入后开工（不越过）。
- 预计窗口：PR 复核 + 合入 1–2 工作日；不部署、不碰生产；`AUTHZ_PEP_MODE`/`MARKET_*` 不变。
- 回滚：
  - 本卡不改变 `AUTHZ_PEP_MODE`/`MARKET_*`，无新迁移可回滚；回退即 revert 本 PR（Grant 证据/缓存键/工具门接线回退到 `b5e3d52` 行为）；
  - 若 C 侧旧级联已按 P0-07 移除，按 AC-M3 §2.4/§4.1 B8 与 GAPC-P0-05 回滚要求：**关闭 P0-05 必须与 P0-07 整段一起退回**，全程失败关闭：停止新的受保护执行，在途 TaskRun 在下一次受保护调用处停下，审计保留；PDP 不可达不得执行；不得恢复「没有 Decision 的放行」；不 DROP、不改写历史 TaskRun/Release/Digest、不 force-push。
  - 回滚后旧 `authorization_decisions` 行保留（含 `environment.grantId`/`revocationEpoch`），不删除。

## 11. 未决/待 A/C 确认

1. P0-07 消费方引用哪个「Decision ID」（`authorization_decisions.id` 还是 `environment.pdpDecisionId`）——本契约两者都保留并可查，建议以证据行 `id` 为主、`pdpDecisionId` 关联 PDP 签发；请 A/C 在 P0-07 契约中确认。
2. `pol.grant.*` 的 `consumerGuidance`（`STOP_SESSION_AND_REVOKE_LEASE`）是否与 P0-07 的实际终止策略一致；B 只声明建议语义，实际终止/释放/收尾由 P0-07 按 Decision 执行。
3. 是否需要在 P0-06 合入后追加 v83 表达式索引（`environment->>'grantId'`）——本卡不占 v83；按实际查询量再评估。

## 12. item 179 补丁：Grant 主体核对（2026-12-24）

- 适用：带 `grantId` 的受保护调用（PDP / QMS 工具门 / ERP 工具门）；**责任人**：`evaluateGrantAuthority` + 调用者岗位传递链。
- 规则（在撤权/过期/非 ACTIVE/未生效判定**之后**、有效返回之前）：
  1. Grant `subject_type` 必须为 `ORG_POSITION`；`subject_digest` 非空；Grant `subject_json.orgPositionIds` 非空；
  2. 调用者/会话主体岗位集合（`callerOrgPositionIds`，服务端派生：SessionManifest principal / RIT session / auth）非空；
  3. **Grant 的全部岗位 ∈ 调用者岗位集合**（多岗位；允许调用者有额外岗位）；
  4. 不一致 → `reasonCode=GRANT_SUBJECT_MISMATCH`、`policyId=pol.grant.subject_mismatch.deny`、`consumerGuidance=DENY_ONLY`；保留 Decision（Decision ID/Policy ID/grant_id/当前 epoch/reason）与审计；**只拒本次调用，不终止会话、不释放 Lease**；
  5. 撤权/过期/非 ACTIVE 仍返回原 STOP 策略（`pol.grant.*.stop`），优先于主体核对，避免漏终止。
- 调用链：
  - `EvaluateInput.subjectOrgPositionIds`（服务端）→ PDP `evaluateDecision` → `evaluateGrantAuthority({callerOrgPositionIds})`；
  - QMS：`QmsResolvedSession/QmsMcpSessionContext.orgPositionIds`（Manifest principal / session.orgPositionId）→ `evaluateToolDecision`；缺省 `[]` → fail-closed；
  - ERP：`RuntimeSessionBinding.orgPositionIds` → `ErpActor.orgPositionIds` → `principalAuthContext` + `erp-decisions` → `evaluateDecision`；
  - 未提供 `callerOrgPositionIds` 的内部 `evaluateGrantAuthority`（assignment/dispatch/fleet 仅判 Grant 有效性）保持原行为；生产工具门路径传岗位。
- 回滚：revert 本补丁；无迁移/无数据变更；STOP 路径与 `DENY_ONLY` 消费语义不变。
