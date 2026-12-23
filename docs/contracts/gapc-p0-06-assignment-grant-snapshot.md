# GAPC-P0-06 Assignment 保存 Grant 快照（RUN 域；v81 expand / v82 swap）

- 状态：**实现与契约同 PR 提交（待独立 QA / 合并前 Owner 批准 v81/v82 迁移）**；不构成 M3 门禁 PASS、不构成生产准入
- 基线：主线 `feat/eaagp001-ontology-skill` @ `c23c15e`（已 fetch；含 GAPC-P0-05 / TD-02 / P0-04）；本任务分支 `feat/gapc-p0-06-assignment-grant-snapshot`
- 依据：`.tasks/in-progress/AC-M3-CONTRACT/contract.md` §1（§1.1–§1.5）、§3（TD-02 注记 C2）、§4.1 B1–B12、§4.2 R1–R13；`docs/contracts/gapc-p0-05-decision-grant-authority.md` §4/§5（`P06_GRANT_SNAPSHOT_FIELD_MAP`、`readAuthoritativeGrant`/`evaluateGrantAuthority`）；`docs/contracts/task-definition.md`
- 代码：`governance/src/assignment-grant.ts`、`governance/src/fleet-v1.ts`、`governance/src/task-definition.ts`
- 迁移：`governance/db/migration-v81-runtime-assignment-grant-snapshot.sql`（expand-only）、`governance/db/migration-v82-runtime-assignment-grant-unique.sql`（swap），按序登记在 `governance/db/migrations.mjs` v80 之后
- 证据：`.tasks/in-progress/GAPC-P0-06/evidence.md`
- 边界：不改 `governance/src/market/grant.ts`、`delivery/session-api.ts`、`pdp.ts`、`route-security.ts`、`runtime-identity/pep.ts`、v72–v80 迁移文本、`node-agent`、生产配置；不写 `release.CONSUMABLE`；不称准入/M3 PASS；不占用 v83。

## 1. 数据模型与迁移（v81 / v82）

### 1.1 v81 expand-only（旧行保持 NULL、不回填）

`runtime_assignments` 新增**可空**列（AC-M3 §1.1）：

| 创建时授权快照（写一次、事后不可改） | 类型 |
|---|---|
| `grant_id` | TEXT |
| `grant_revision_at_create` | INTEGER |
| `grant_epoch_at_create` | INTEGER |
| `release_id` | TEXT |
| `release_content_digest` | TEXT |
| `tenant_id` | TEXT |
| `subject_type` | TEXT |
| `subject_id` | TEXT |
| `subject_digest` | TEXT |
| `scope_digest` | TEXT |

| 只读观察投影（可更新，不是授权权威） | 类型 |
|---|---|
| `observed_grant_status` | TEXT |
| `observed_grant_epoch` | INTEGER（可空；仅观察/READY/漂移展示，不写 Grant、不替代 B 读权威 Grant） |

查询索引：`idx_runtime_assignments_grant_state ON runtime_assignments (grant_id, state)`。

- 单条可重放 DDL（`ALTER TABLE ... ADD COLUMN IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`）；不使用 `DO $$`、函数体或 PL/pgSQL；**不写 `UPDATE`/`INSERT`，不回填**。
- 旧行快照列保持 NULL；不删除旧行；不按 Listing/角色/当前 Grant 反推 `grant_id`/revision/epoch/digest。
- 新写入路径（T0）要求创建时快照列全部非空；旧无 `grant_id` 行在新 TaskRun/调度/TD-02 装配/心跳路径被拒绝并返回 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`（不猜回填、不把旧行当已授权）。

### 1.2 v82 swap（仅在新写入路径就绪后，与新代码同一发布序列）

- `DROP CONSTRAINT IF EXISTS runtime_assignments_runtime_instance_id_role_id_key`：旧 `UNIQUE (runtime_instance_id, role_id)` 在 `migration-v31-detailed.sql` 内联 UNIQUE 的标准 PostgreSQL 约束名（已在隔离 embedded PostgreSQL 核对：`runtime_assignments_runtime_instance_id_role_id_key`；生产/目标库落地前仍需查 `pg_constraint` 确认）。
- `CREATE UNIQUE INDEX IF NOT EXISTS runtime_assignments_instance_grant_subject_uq ON runtime_assignments (runtime_instance_id, grant_id, subject_id)`。
- 新写入 `ON CONFLICT (runtime_instance_id, grant_id, subject_id)`（与 v82 同一发布）；同三元组重复被拒（409 `ASSIGNMENT_ALREADY_EXISTS`），换 Grant/换主体必须新建 Assignment。
- 旧行快照列均为 NULL，PostgreSQL 唯一索引默认 `NULLS DISTINCT`，旧行不因新索引互相冲突；不删除历史行；不靠删行恢复旧约束。
- 旧约束仍在（仅 v1..v81）时，同实例同 role 的第二行（即使 grant/subject 不同）仍失败（`23505` 旧约束）；该失败只证明旧约束仍在，不代表目标多行模型已可用。

## 2. 新写入路径（T0，同一事务）

`POST /api/v1/runtime-assignments`（RUN/Assignment，`fleet-v1.ts`）：

### 2.0 TaskRun 创建/调度前当次权威 Grant 回读（不依赖心跳投影）

`POST /api/v1/task-runs` 创建与 `dispatch`/`start` 调度路径在进入新 TaskRun/状态迁移前**当次**调用
`assertAssignmentGrantAuthoritativeForTask`（P0-05 `readAuthoritativeGrant` + `evaluateGrantAuthority`，只读）：

- 校验 Grant 当前 `ACTIVE` 且 `now ∈ [effective_at, expires_at)`（即使 Grant `status` 列仍写 `ACTIVE` 但已过期也拒绝）、未撤销、租户一致；
- 校验权威 Grant 行与 Assignment 创建快照的 `grant_id`/`tenant_id`/`release_id`/`release_content_digest`/`subject_type`/`subject_digest`/`subject_id`（岗位在 Grant 主体快照内）一致；
- 失败关闭错误码（0 新行/状态不变）：`ASSIGNMENT_GRANT_REVOKED`（409）、`ASSIGNMENT_GRANT_EXPIRED`（409）、`ASSIGNMENT_GRANT_NOT_ACTIVE`（409）、`ASSIGNMENT_GRANT_NOT_FOUND`（404）、快照不一致 `ASSIGNMENT_GRANT_SNAPSHOT_MISMATCH`（409）；旧无 `grant_id` 行仍为 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`（409）；
- 不等下一次心跳把 Assignment 投影改为 `draining`，也不把上次心跳的 `ready`/`accept_new_tasks` 或 `observed_grant_epoch` 当作授权依据；其他 Grant 的正常 Assignment 不受影响。
- 创建路径在 Task Definition 门禁之前先做一次当次回读（明确错误码优先），并在写入事务内再次回读；调度路径在 Lease/TD 门禁前回读。

### 2.1 请求字段

- 必填：`runtimeInstanceId`、`grantId`（缺失 `grantId` → 400 `ASSIGNMENT_GRANT_REQUIRED`）。
- 可选：`id`、`roleId`（候选，服务端按 C Release 的 RolePackage 角色核验，可省略派生）、`desiredReleaseId`（候选，必须等于权威 Grant 的 `release_id`，否则 409 `ASSIGNMENT_RELEASE_MISMATCH`）、`acceptNewTasks`、`scope`/`capabilities`/`allowedCapabilities`（Assignment 生效能力子集候选；必须 `⊆ grant.allowed_capabilities`，否则 409 `ASSIGNMENT_SCOPE_EXCEEDS_GRANT`；非法形态 `ASSIGNMENT_SCOPE_INVALID`）。
- **禁止自报**（出现即 400 `ASSIGNMENT_FIELD_NOT_ALLOWED`，0 新行）：`status`/`state`/`tenantId`/`releaseId`/`releaseContentDigest`/`subjectType`/`subjectId`/`positionId`/`subjectIds`/`orgPositionIds`/`subjectDigest`/`userId`/`scopeDigest`/`capabilityDigest`/`observedGrantStatus`/`observedGrantEpoch`/`grantRevisionAtCreate`/`grantEpochAtCreate`/`effectiveAt`/`expiresAt` 等。

### 2.2 T0 服务器回读与校验（全部在同一事务）

1. **服务器租户**：`runtime_instance → node.tenant_id`（不取请求体）；实例不存在 404 `INSTANCE_NOT_FOUND`。
2. **权威 Grant 行**：`readAuthoritativeGrant(db, { grantId, tenantId, now })`（P0-05 只读 helper，按 `(grant_id, tenant_id)` 隔离；跨租户返回 `null` 不泄露存在性）＋ `evaluateGrantAuthority`：
   - 不存在/跨租户 → 404 `ASSIGNMENT_GRANT_NOT_FOUND`（不泄露另一租户对象细节）；
   - `REVOKED` → 409 `ASSIGNMENT_GRANT_REVOKED`；
   - `EXPIRED` 或 `ACTIVE` 但 `now >= expires_at` → 409 `ASSIGNMENT_GRANT_EXPIRED`；
   - 非 `ACTIVE`（`DRAFT`/`PENDING_APPROVAL`/`REJECTED`/`SUPERSEDED`）或未到 `effective_at` → 409 `ASSIGNMENT_GRANT_NOT_ACTIVE`。
3. **C Release 行**：按 `grant.release_id` 回读 `package_release → build_artifact → role_package → role_definition`（`loadAssignmentReleaseAuthority`）：
   - 不存在 → 404 `ASSIGNMENT_RELEASE_NOT_FOUND`；
   - 租户不一致 → 409 `ASSIGNMENT_RELEASE_AUTHORITY_MISMATCH`；
   - 状态不在可部署白名单（`APPROVED`/`CANARY`/`ONLINE_EVALUATING`/`ROLLOUT`/`ACTIVE`）→ 409 `ASSIGNMENT_RELEASE_NOT_DEPLOYABLE`；
   - `package_release.content_digest` ≠ `grant.release_content_digest`，或 `build_artifact.content_digest` ≠ Release digest → 409 `ASSIGNMENT_RELEASE_DIGEST_MISMATCH`。
4. **A Release 闭包**：RolePackage `dependency_manifest` 必须按 P0-02 钉住（`rolePackageManifestIsAuthorityPinned`），并在本事务内经 `rereadPinnedRolePackageAuthority`（P0-01 回读）核对；未钉住/回读失败/摘要漂移 → 409 `ASSIGNMENT_RELEASE_AUTHORITY_MISMATCH`。
5. **主体（服务器主体快照，不自报）**：取权威 Grant 快照的 `subject_type`/`subject_json.orgPositionIds[]`/`subject_digest`；非 `ORG_POSITION`、岗位为空或 `subject_digest` 为空 → 409 `ASSIGNMENT_SUBJECT_INVALID`。多岗位**每岗位一行**，每行 `subject_id` 为该岗位 `position_id`；不填调用方用户 ID、不把 `subject_id` 收成摘要。
6. **范围（R3）**：`scope_digest` 为 Assignment 本次生效能力子集（`scope ⊆ grant.allowed_capabilities`）的规范摘要：先按 P0-05 `normalizeGrantCapabilities` 规范化，再用 `digestContent(scope)` 计算；**不复制/混用** `market_grant.capability_digest`（已授全部）。即使请求省略 scope，也由 `allowed_capabilities` 规范复算，不直接取 `capability_digest` 列。
7. **写入**：一次写入全部快照列（`grant_id`、`grant_revision_at_create=grant.revision`、`grant_epoch_at_create=grant.revocation_epoch`、`release_id=grant.release_id`、`release_content_digest=grant.release_content_digest`、`tenant_id`、`subject_type`、`subject_id`、`subject_digest`、`scope_digest`）；观察投影初始为 `observed_grant_status=grant.effectiveStatus`、`observed_grant_epoch=grant.revocationEpoch`；`role_id` 保留 NOT NULL 兼容；`desired_release_id` 投影与 `release_id` 创建时相等；`state='pending'`、`observed_accept_new_tasks=false`。任一校验不符 → 事务回滚、**0 新行**。

## 3. T1 观测 / T2 投影 / R5 状态词表

`POST /api/v1/runtime-assignments/:id/heartbeat`：

- 旧无 `grant_id` 行 → 409 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`，不更新、不转 READY。
- 权威 Grant 行由 RUN 只读回读（`readAuthoritativeGrant` + `evaluateGrantAuthority`），只更新观察投影 `observed_grant_status`（Grant 行 `effectiveStatus`）与 `observed_grant_epoch`（Grant 行 `revocation_epoch`）；**不写 Grant、投影不作授权来源**；快照列一律不变。
- **READY 条件（全部满足）**：`state` 允许接任务、`observed_artifact_id == 目标 artifact_id`、观测 digest 等于 `release_content_digest`（且等于 `package_release.content_digest`）、上报 scope 与 `scope_digest` 匹配且不超出 Grant 当前 `allowed_capabilities`、Grant 当前有效 ACTIVE（`[effective_at, expires_at)`）、实例/Assignment 快照租户一致。
- **scope 与 scopeDigest 同时上报**：服务端按同一规范算法计算 `digest(规范化 scope)`，必须满足（1）`digest(scope) == scopeDigest`、（2）`scope ⊆ Grant 当前 allowed_capabilities`（从当次回读的权威 Grant 行读取）、（3）`digest(scope) == Assignment.scope_digest`；任一不符即保持非 READY，失败关闭，并在心跳响应记录 `scopeReason`/`readinessReason`（`SCOPE_DIGEST_MISMATCH`/`SCOPE_EXCEEDS_GRANT`/`SCOPE_MISMATCH`/`SCOPE_INVALID`/`SCOPE_DIGEST_INVALID`）。
- **仅上报 scopeDigest/observedScopeDigest**：必须等于 Assignment `scope_digest`，且仍需 Grant 当前有效 ACTIVE + 观测 digest 一致才允许 READY。
- **仅上报 scope 对象**：必须 `scope ⊆ Grant 当前 allowed_capabilities` 且规范摘要等于 Assignment `scope_digest`。
- **未上报 scope 字段**（兼容既有 node-agent，本卡不改 node-agent）：沿用创建时已核验的 `scope_digest` 快照（不忽略任何已上报的不匹配值）。
- 非 READY 心跳响应包含 `readinessReason`（如 `OBSERVED_DIGEST_MISMATCH`、`SCOPE_*`、`GRANT_*`、`ASSIGNMENT_RETIRED`）与 `scopeReason`，供观测/调试；不因此放宽任何门禁。
- 观测不一致或 scope 不匹配 → 保持非 READY（`drift` 等），`observed_accept_new_tasks=false`，不降级继续。
- Grant 不再有效 ACTIVE（含过期、撤权、非 ACTIVE、跨租户/缺失）→ 投影转 `draining`、`accept_new_tasks=false`、`observed_accept_new_tasks=false`；快照不变；`DRAINING` 不接新任务。
- **R5 状态词表**（单一映射，`ASSIGNMENT_STATE_MAP`）：存储小写 `pending` / `ready` / `deploying` / `paused` / `offline` / `drift` / `draining` / `retired`；读语义大写 `PENDING` / `READY` / `DEPLOYING` / `PAUSED` / `OFFLINE` / `DRIFT` / `DRAINING` / `RETIRED`。旧值保留读兼容，不静默改名。`RETIRED` 保留行不 DELETE。只有 `READY` 可接新任务。

## 4. TD-02 集成（`authorization_snapshot.grantSnapshot`）

- Assignment 有 `grant_id` 时，`grantSnapshot` 必须非空且完整（`grant_id/grant_revision_at_create/grant_epoch_at_create/release_id/release_content_digest/tenant_id/subject_type/subject_id/subject_digest/scope_digest` 及映射字段）：输出 `grantId`、`grantRevisionAtCreate`、`grantEpochAtCreate`、`revision`、`revocationEpoch`、`releaseId`、`releaseContentDigest`、`tenantId`、`subjectType`、`subjectId`、`subjectDigest`、`scopeDigest`，并冻结当前观察值 `observedGrantStatus`/`observedGrantEpoch`（可为 null）。
- 缺字段 → `TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_INCOMPLETE`；租户/Release/digest 不一致或 `subject_type` 非 `ORG_POSITION` → `TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_MISMATCH`；失败关闭、不得静默 `null`。
- 旧无 `grant_id` 行在 TD-02 装配/新 TaskRun/调度路径拒绝 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`；不回填、不把旧行当已授权。
- 既有 TD-02 断言不弱化；测试夹具已适配为带完整快照的新 Assignment 夹具/新路径，并新增旧无 `grant_id`、缺字段、租户/Release/digest 不一致负向。

## 5. 与 P0-07 接口口径（已确认）

1. **Decision ID**：以证据行 `authorization_decisions.id` 为主（P0-07 消费引用此 id）；`environment->>'pdpDecisionId'` 关联 PDP 签发（可查/可审计）；P0-06 不依赖 `decisionId`。
2. **`pol.grant.*` consumerGuidance**：`STOP_SESSION_AND_REVOKE_LEASE`（`revoked`/`expired`/`not_active`）与 `DENY_ONLY`（`not_found`/`tenant_required`）为约定；P0-07 三边对齐：C 只写授权状态；B `session-api` 消费新 DENY 终止会话/释放 Lease；RUN `DRAINING` + 在途受保护调用新 DENY + 旧 ALLOW 不重放。P0-06 提供 `draining` 状态语义与 `observed_grant_status`/`observed_grant_epoch` 投影，不实现 P0-07 消费/终止逻辑。
3. **RUN 侧 P0-07 收尾策略**：DRAINING 触发/新 TaskRun 拒绝/按 Decision 引用 `pol.grant.*` 策略终止在途 TaskRun（STOP vs DENY_ONLY）与 Decision 证据字段见 `docs/contracts/gapc-p0-07-run-revocation.md`。
4. **不占 v83**：P0-06 使用 v81/v82；v83 `((environment->>'grantId'))` 表达式索引留待 P0-06 合入后按查询量/SLO 评估，另立迁移并登记。当前 Decision 证据按既有 `idx_authorization_decisions_tenant (tenant_id, decided_at)`（v33）与 `idx_authz_decisions_env_session ((environment->>'sessionId'))`（v52）收窄后，再按 `environment->>'grantId'` / `environment->>'revocationEpoch'` 过滤；跨租户/大租户按 grant 直接检索尚未有专门表达式索引（限制已在证据中记录）。

## 6. 回滚

- 关闭新 Assignment 创建路径（停用路由/回退代码）；旧无 `grant_id` 行不得被新 TaskRun/调度/TD-02 当成已授权（失败关闭 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`）。
- 实验行标 `RETIRED`，不 DELETE；不批量回填、不改写旧行；不 DROP 表。
- 若 v82 已落地而需回退旧代码：先停写路径并核对无冲突行，再决定是否恢复旧约束；不得靠删除历史行恢复旧约束，也不得在回滚后宣称旧行已授权。
- 回滚不含改写历史 TaskRun/Release/Digest、不含 force-push、不碰生产。
