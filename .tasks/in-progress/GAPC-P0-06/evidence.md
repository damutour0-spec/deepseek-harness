# GAPC-P0-06 证据与验证记录

- 任务：`GAPC-P0-06` Assignment 保存 Grant 快照（RUN 域；v81 expand / v82 swap）
- PR：**#146** — https://github.com/damutour0-spec/deepseek-harness/pull/146（**不合并**；v81/v82 合并前需 Owner 明确批准迁移；CI 绿 + 独立 QA 后合）
- 分支：`feat/gapc-p0-06-assignment-grant-snapshot`，基于主线 `feat/eaagp001-ontology-skill` @ `c23c15e`（已 fetch）
- 契约：`docs/contracts/gapc-p0-06-assignment-grant-snapshot.md`；同步更新 `docs/contracts/task-definition.md`
- 运行环境：Windows；Node `v24.19.0`；npm `11.17.0`；隔离库默认 **embedded PostgreSQL 18.4 (Windows x64)**（动态端口、独立数据目录，测试后清理）。本机无可用 Docker daemon / PG16，**外部 PG16 = NOT RUN**（`GAPC_P0_06_PG_URL` / `GAPC_P0_06_MIG_PGDATA_DIR` 入口保留）。
- 边界声明：未改 B 文件（`pdp.ts`/`route-security.ts`/`pep.ts`/`session-api.ts`）、C `market/grant.ts`、v72–v80 迁移文本、`node-agent`、生产；不写 `release.CONSUMABLE`；不称 M3/生产准入；**v81/v82 合并前仍需 Owner 明确批准迁移**；PR 不合并。

## 1. 交付文件

新增：
- `governance/db/migration-v81-runtime-assignment-grant-snapshot.sql`
- `governance/db/migration-v82-runtime-assignment-grant-unique.sql`
- `governance/src/assignment-grant.ts`（Grant 创建快照/状态词表/T0 校验 helper）
- `governance/scripts/assignment-grant-fixture.mjs`（隔离库脚本夹具，非生产签发路径）
- `governance/test/gapc-p0-06-assignment-grant-snapshot.test.mjs`
- `governance/test/gapc-p0-06-migrations.test.mjs`
- `docs/contracts/gapc-p0-06-assignment-grant-snapshot.md`
- 本文件

修改：
- `governance/db/migrations.mjs`（v80 后按序登记 v81 → v82）
- `governance/src/fleet-v1.ts`（Assignment T0 新写入路径：同事务回读 Grant/C Release/A Release 闭包、多岗位每岗位一行、scope 子集摘要、新 `ON CONFLICT (runtime_instance_id, grant_id, subject_id)`；心跳 T1/T2 投影；旧行 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`；TaskRun 创建/dispatch/start 当次回读权威 Grant（不依赖心跳投影，撤权/过期立即拒绝）；心跳同时 scope+scopeDigest 时校验规范摘要一致且 `scope ⊆ Grant 当前 allowed_capabilities`；列名 `node_tenant_id` 避免快照 `tenant_id` 碰撞）
- `governance/src/task-definition.ts`（`grantSnapshot` 非空完整校验、旧无 `grant_id` 拒绝、租户列别名对齐）
- `governance/scripts/task-definition-fixture.mjs`（脚本夹具按新形状生成 `grantSnapshot` 与 `node_tenant_id`）
- `governance/scripts/chain-smoke.mjs`、`ui-fixture.mjs`、`asset-production-smoke.mjs`、`formal-policy-check.mjs`、`formal-connectivity-check.mjs`、`asset-production-formal.mjs`、`assignment-live-check.mjs`（Assignment 创建改走 `grantId` + 隔离库 Grant 夹具；chain-smoke/ui-fixture 心跳带 `scopeDigest`）
- 11 个既有 TaskRun/Lease 测试与 `session-observability.test.mjs`、`acx-run-td-02-task-definition.test.mjs`（夹具补完整 Grant 快照/权威 `market_grant` 行/更新旧 `grantSnapshot=null` 断言为新断言；断言未删未弱化）
- `governance/test/gapc-p0-05-grant-decisions-db.test.mjs`（P0-05 不占用 v81/v82 的断言改为兼容后续 P0-06 登记，仍校验 P0-05 无自有迁移/v81 不被 grant-authority 占用）

## 2. 迁移与旧键状态

| 项 | 结果 |
|---|---|
| v81 列（12 列，全部 nullable） | `grant_id`、`grant_revision_at_create`、`grant_epoch_at_create`、`release_id`、`release_content_digest`、`tenant_id`、`subject_type`、`subject_id`、`subject_digest`、`scope_digest`、`observed_grant_status`、`observed_grant_epoch` |
| v81 查询索引 | `idx_runtime_assignments_grant_state (grant_id, state)` |
| v81 内容约束 | 无 `DO $$`/函数/PLpgSQL；无 `UPDATE`/`INSERT`；无回填；可重放（测试在 v82 后再执行一次仍成功） |
| v82 旧约束实际名（隔离 embedded PG 核对） | `runtime_assignments_runtime_instance_id_role_id_key`（由 `migration-v31-detailed.sql` 内联 `UNIQUE (runtime_instance_id, role_id)` 生成；`pg_constraint` 已核对） |
| v82 swap | `DROP CONSTRAINT IF EXISTS runtime_assignments_runtime_instance_id_role_id_key` + `CREATE UNIQUE INDEX IF NOT EXISTS runtime_assignments_instance_grant_subject_uq (runtime_instance_id, grant_id, subject_id)`；可重放；无 `DO $$`/`UPDATE` |
| v82 前（v1..v81） | 旧约束存在；新唯一索引不存在；同实例同 role 第二行（不同 grant/subject）插入失败 `23505` 旧约束（只证明旧约束仍在） |
| v82 后 | 旧约束退役；新唯一索引存在；同实例不同 grant/subject 多行成功；同三元组重复 `23505` 新索引 |
| 旧行数量统计 | 迁移测试：prefix 库在 v80 基线插入旧行 1 行；v81/v82 后仍为 1 行，快照 12 列全部 NULL，未被删除/回填；新行 3 行（total=4, legacy=1, snapshot=3；`asg.mig.legacy`） |
| 迁移顺序 | `v72..v82` 连续无空号/重复/乱序；`v80` 后紧跟 `v81`、`v82`；断言不依赖 `migrations.at(-1)` |

## 3. 正向证据（`gapc-p0-06-assignment-grant-snapshot.test.mjs`）

### 3.1 ACTIVE Grant 创建快照逐项一致（对象 ID）

- Assignment：`asg.p006.main`；Grant：`agr.p006.main`
- `grant_revision_at_create=7`、`grant_epoch_at_create=3`（来自权威 Grant 行，非当前 epoch 推断）
- `release_id=rel.p006.main` = Grant `release_id` = C Release 行 ID = `desired_release_id`
- `release_content_digest=sha256:bbbb…bbbb` = Grant `release_content_digest` = `package_release.content_digest` = `build_artifact.content_digest`
- `tenant_id=tenant-gapc-p006`（来自 runtime_instance→node 服务器租户，非请求体）
- `subject_type=ORG_POSITION`、`subject_id=pos.p006.one`、`subject_digest=sha256:111…111`（来自 Grant 服务器主体快照）
- `scope_digest=sha256:e24885787163e5d9907d4cbeced847dda9a5e54eb2e34d896111b02e527bac53`（请求 `scope={skills:[skill.p006@1.0.0], dataScopes:[QMS-READ]}` 的规范子集摘要；为验证不混用 `capability_digest`，测试把 Grant `capability_digest` 故意写成 `sha256:ffff…ffff`，结果仍为规范复算值而非 `ffff…`）
- `state=pending`、`observed_accept_new_tasks=false`、`observed_grant_status=ACTIVE`、`observed_grant_epoch=3`
- `role_id` 由 C Release 的 RolePackage 派生（省略请求 `roleId` 的第二条 Assignment `asg.p006.full` 验证）；`role_id` 保留 NOT NULL 兼容

### 3.2 新唯一键/多岗位/多 Grant

- `asg.p006.multi.g1` / `asg.p006.multi.g2`：同实例同 role 不同 `grant_id` 两行均成功；
- 多岗位 Grant `agr.p006.multi.positions`（`orgPositionIds=['pos.p006.b','pos.p006.a']`）：自动生成 **2 行**，`subject_id` 分别为 `pos.p006.a`、`pos.p006.b`，每行各自保存同一服务器主体快照摘要；
- 同三元组重复 POST → `409 ASSIGNMENT_ALREADY_EXISTS`，插入计数增量 **0**。

### 3.3 T1 READY / T2 投影（R5/R6/R12）

- `asg.p006.ready`（Grant `agr.p006.ready`，revision=2，epoch=5）：
  - 仅观测 digest 错误 → `state=drift`、`observed_accept_new_tasks=false`；
  - 上报 `scopeDigest` 不匹配 → 非 READY、`observed_accept_new_tasks=false`（观测投影仍为 `ACTIVE`/epoch=5），响应 `scopeReason/readinessReason=SCOPE_DIGEST_MISMATCH`；
  - 上报 `scope` 对象不匹配（`skill.other@1.0.0`）→ 非 READY；
  - 观测 digest 一致 + scope 规范复算匹配 + Grant 当前有效 ACTIVE → `state=ready`、`observed_accept_new_tasks=true`、`drift=false`；随后 TaskRun 创建通过 Assignment + 当次权威 Grant 门禁（因缺 Task Definition 报 `TASK_DEFINITION_NOT_ASSEMBLED`，非 `ASSIGNMENT_NOT_READY`/`ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`），0 新 TaskRun；
  - C 撤权（`revokeGrantFixture`: status=REVOKED、epoch 5→6）后同心跳：`state=draining`、`accept_new_tasks=false`、`observed_accept_new_tasks=false`、`observed_grant_status=REVOKED`、`observed_grant_epoch=6`；12 个快照/角色/Release 列前后逐项相等（快照不可变）；新 TaskRun → `409 ASSIGNMENT_NOT_READY`，0 新行；
  - `DRAINING`/`RETIRED` 状态词表映射测试通过（旧 `deploying/paused/offline/drift` 保留读兼容；只有 READY 接新任务）。
- `asg.p006.readyexp`（Grant 行 status 仍 ACTIVE 但 `expires_at` 已过）：心跳后 `state=draining`、`observed_grant_status=EXPIRED`、`observed_accept_new_tasks=false`。

### 3.4 独立复核补修 1：TaskRun 创建/调度当次回读权威 Grant（不等心跳）

测试 `TaskRun 创建/调度当次回读权威 Grant...`（`GAPC-P0-06-TASKRUN-RECHECK`）：

| 场景（均未在撤权/过期后再跑心跳，Assignment 投影仍保留旧 ready/ACTIVE） | 结果 |
|---|---|
| `asg.p006.recheck.revoked`（grant 撤权，progress `revoked=REVOKED`） 新 TaskRun 创建 | `409 ASSIGNMENT_GRANT_REVOKED`，**0 新 task_run 行** |
| 同 Assignment 的 PENDING TaskRun `dispatch` | `409 ASSIGNMENT_GRANT_REVOKED`，状态保持 `PENDING` |
| `asg.p006.recheck.expired`（Grant status 仍 ACTIVE 但 `expires_at` 已过） 新 TaskRun 创建 | `409 ASSIGNMENT_GRANT_EXPIRED`，**0 新行** |
| 同 Assignment `dispatch` | `409 ASSIGNMENT_GRANT_EXPIRED`，状态保持 `PENDING` |
| 其他 Grant 的正常 Assignment `asg.p006.recheck.other`（active Grant） | 通过 Assignment + 当次 Grant 门禁（仅因缺 Task Definition 报 `TASK_DEFINITION_NOT_ASSEMBLED`），证明互不影响 |

- 创建路径在 Task Definition 门禁前先回读一次（保证撤权/过期错误码优先），并在写入事务内再次回读；`dispatch`/`start` 在 Lease/TD 门禁前回读。
- 回读校验还包括 Grant 与 Assignment 快照的 `grant_id`/`tenant_id`/`release_id`/`release_content_digest`/`subject_type`/`subject_digest`/`subject_id` 一致（不一致 `409 ASSIGNMENT_GRANT_SNAPSHOT_MISMATCH`）。

### 3.5 独立复核补修 2：心跳同时提供 `scope` 与 `scopeDigest` 的失败关闭校验

测试 `心跳同时提供 scope 与 scopeDigest...`（`GAPC-P0-06-SCOPE-BOTH`）：

| 心跳输入（Grant 当前 allowed_capabilities 含 `skill.p006@1.0.0` / `tool.p006@1.0.0` / `QMS-READ`；Assignment 生效 scope 为 skill.p006@1.0.0 + QMS-READ） | 结果 |
|---|---|
| `scope={skill.forbidden@1.0.0,QMS-READ}` + 与 scope 自洽的 `scopeDigest` | 非 READY，`observed_accept_new_tasks=false`，`scopeReason=readinessReason=SCOPE_EXCEEDS_GRANT`（scope 超出 Grant 当前 allowed_capabilities） |
| `scope=合法 Assignment scope` + `scopeDigest=sha256:000…`（与 scope 不符） | 非 READY，`SCOPE_DIGEST_MISMATCH` |
| `scope` 在 Grant allowed 内但超出 Assignment 生效子集（含 tool）且 digest 自洽 | 非 READY，`SCOPE_MISMATCH` |
| `scope=合法 Assignment scope` + `scopeDigest` 一致（Grant ACTIVE + 观测 digest 一致） | READY，`observed_accept_new_tasks=true`，`readinessReason=READY`，`scopeReason=SCOPE_MATCH` |
| 仅提供合法 `scopeDigest`（Grant ACTIVE + 观测 digest 一致） | READY，`scopeReason=SCOPE_DIGEST_MATCH` |

- 响应记录 `readinessReason` 与 `scopeReason`；失败关闭，不置 READY、不降级继续。未上报 scope 字段时仍兼容既有 node-agent，沿用创建时已核验的 `scope_digest` 快照。

## 4. 负向证据（全部 0 新行；`GAPC-P0-06-NEGATIVE` 诊断输出）

`gapc-p0-06-assignment-grant-snapshot.test.mjs` 断言的 31 个负向用例：

| 类别 | 用例 → 错误码 |
|---|---|
| 缺字段 | 缺 `grantId` → 400 `ASSIGNMENT_GRANT_REQUIRED` |
| 自报权威字段 | `status`/`tenantId`/`releaseContentDigest`/`subjectId`/`positionId`/`subjectDigest`/`scopeDigest`/`capabilityDigest`/`effectiveAt`/`expiresAt` → 400 `ASSIGNMENT_FIELD_NOT_ALLOWED` |
| 非 ACTIVE | DRAFT/PENDING_APPROVAL/SUPERSEDED/REJECTED → 409 `ASSIGNMENT_GRANT_NOT_ACTIVE`；REVOKED → 409 `ASSIGNMENT_GRANT_REVOKED`；EXPIRED → 409 `ASSIGNMENT_GRANT_EXPIRED` |
| 期限 | ACTIVE 但 `expires_at` 已过 → 409 `ASSIGNMENT_GRANT_EXPIRED`；ACTIVE 但未到 `effective_at` → 409 `ASSIGNMENT_GRANT_NOT_ACTIVE` |
| 跨租户 | 另一租户 Grant → 404 `ASSIGNMENT_GRANT_NOT_FOUND`，响应不含另一租户 ID/Grant ID |
| Release/Digest | `release_content_digest` 不符 → 409 `ASSIGNMENT_RELEASE_DIGEST_MISMATCH`；C Release 不存在 → 404 `ASSIGNMENT_RELEASE_NOT_FOUND`；C Release 租户不符 → 409 `ASSIGNMENT_RELEASE_AUTHORITY_MISMATCH`；Release 非可部署 → 409 `ASSIGNMENT_RELEASE_NOT_DEPLOYABLE` |
| A Release 闭包 | 篡改闭包内 A `asset_version.content_digest` → 409 `ASSIGNMENT_RELEASE_AUTHORITY_MISMATCH` |
| 主体 | Grant `orgPositionIds=[]` / `subject_digest=''` → 409 `ASSIGNMENT_SUBJECT_INVALID`；调用方自报岗位 → 400 `ASSIGNMENT_FIELD_NOT_ALLOWED` |
| 范围扩大 | `scope` 含未授 skill / 未授 dataScope → 409 `ASSIGNMENT_SCOPE_EXCEEDS_GRANT`；非法 scope 形态 → 409 `ASSIGNMENT_SCOPE_INVALID` |
| 候选不一致 | `roleId` 不符 → 409 `ASSIGNMENT_ROLE_RELEASE_MISMATCH`；`desiredReleaseId` 不符 → 409 `ASSIGNMENT_RELEASE_MISMATCH` |
| 旧唯一约束仍在 | 迁移测试 prefix 库（v1..v81）：同实例同 role 第二行 → `23505` `runtime_assignments_runtime_instance_id_role_id_key`，行数不变 |

## 5. 旧无 `grant_id` 行与回滚口径

测试 `旧无 grant_id 行...` 断言（`GAPC-P0-06-LEGACY`）：

- `asg.p006.legacy` 直接按旧列插入（快照 12 列 NULL，`grant_id=null`、`grant_revision_at_create=null`、state=ready、observed 匹配）：
  - 新 TaskRun 创建 → `409 ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`，0 新 TaskRun；
  - 既有 TaskRun `run.p006.legacy-dispatch` dispatch → `409 ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`，状态保持 PENDING；
  - TD-02 装配 `td.p006.legacy@v1` → `409 ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`，版本 `FAILED`、`assembly_digest=null`（无可调度对象）；
  - 心跳 → `409 ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`，行不变、不转 READY、`observed_grant_status` 保持 NULL；
  - 不回填：`grant_id` 保持 NULL；不删除旧行。
- 回滚/退役：`asg.p006.retired` 标 `state='retired'`、`accept_new_tasks=false`，行保留（count=1，不 DELETE），新 TaskRun → `409 ASSIGNMENT_NOT_READY`；旧行不被当已授权。
- 回滚操作口径见契约 §6（停写路径、失败关闭、不回填/不删历史、v82 回退先停写并核对冲突行）。

## 6. TD-02 装配证据（`acx-run-td-02-task-definition.test.mjs`）

- 正向装配 `td.acx.td02@v1`：`authorization_snapshot.grantSnapshot` 非空且完整，逐项断言 `grantId=grant.acx.td02`、`grantRevisionAtCreate=1`、`grantEpochAtCreate=1`、`revision=1`、`revocationEpoch=1`、`releaseId=rel.acx.td02`、`releaseContentDigest=mainReleaseDigest`、`tenantId=tenant-acx-td02`、`subjectType=ORG_POSITION`、`subjectId=pos.acx.td02`、`subjectDigest`、`scopeDigest`；`authorization_snapshot_digest=digestContent(authorization_snapshot)`；原有 9 个 TD-02 用例断言保持通过（重复装配幂等、策略快照/Release 引用/固定事实/Lease 门禁等）。
- P0-06 集成新增用例（`ACX-RUN-TD-02-P006`）：
  - 旧无 `grant_id` 行装配 → `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`（版本 FAILED，无 ASSEMBLED），新 TaskRun 也拒绝 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`、0 新行；
  - 有 `grant_id` 但缺 `subject_digest` → `TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_INCOMPLETE`（details.missing 含 `subject_digest`）；
  - 快照 `tenant_id` / `release_id` / `release_content_digest` 与 Assignment 不一致 → 三次均 `TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_MISMATCH`；全部失败关闭，失败版本 `FAILED`、`assembly_digest=null`、0 ASSEMBLED 行。
- 既有 TD-02 夹具已更新为带完整 Grant 快照的新 Assignment；断言未删除/弱化。

## 7. 执行命令与结果

| 命令（`governance` 目录） | 结果 |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` | **PASS**（0 错误；复核对补修后重跑） |
| `node --import tsx --test --test-concurrency=1 test/gapc-p0-06-assignment-grant-snapshot.test.mjs` | **9/9 pass, 0 fail**（含新增 TaskRun 当次 Grant 回读 1 例 + 心跳 scope/scopeDigest 双校验 1 例） |
| `node --import tsx --test --test-concurrency=1 test/gapc-p0-06-migrations.test.mjs` | **3/3 pass, 0 fail** |
| `node --import tsx --test --test-concurrency=1 test/acx-run-td-02-task-definition.test.mjs` | **10/10 pass, 0 fail** |
| `npm run test:runtime` | **PASS**（`Runtime regression suites passed`；asset-production-smoke、chain-smoke、fleet-smoke 全部通过；补修后重跑结果见 §11） |
| TaskRun/Lease/observability 回归（12 文件：`task-run-lease-binding`、`task-run-lease-gate`、`lease-release`、`lease-authz`、`lease-sweep`、`run-offline-lease-sweep`、`run-tenant-termination`、`task-run-completion-lease-gate`、`task-run-review-lease-release`、`task-run-review`、`task-run-runtime-session`、`session-observability`，`--test-concurrency=1`；补修后夹具补 `market_grant` 行并重跑） | **144/144 pass, 0 fail** |
| P0-05/P0-04/Release/迁移回归（`gapc-p0-06-migrations`、`gapc-p0-05-grant-authority`、`gapc-p0-05-grant-decisions-db`、`gapc-p0-04-grant-authority`、`gapc-p0-01/02/03`、`release-signing`、`package-release-sec-auth`、`market-grant`、`p17-rit-migration`、`asset-v2-migration`、`s3-s6-migrations`、`role-assignment-tenant`，`--test-concurrency=1`；补修后重跑） | **115/115 pass, 0 fail**（P0-05 23/23、P0-04 9/9、P0-01/02/03、Release、迁移全部通过） |
| `git diff --check` | **PASS**（无输出） |
| `npm run test:ui` | **NOT RUN**（浏览器/Chrome 环境未在本任务执行；本卡只跑后端/TaskRun/迁移相关回归） |
| 外部 PG16 / Docker PG16 | **NOT RUN**（本机无 PostgreSQL 16 / 可用 Docker daemon；embedded PostgreSQL 18.4 实跑） |
| 全量 `npm test` | **NOT RUN**（本机 Windows 受既有 Docker postgres:16 测试/高并发 embedded PG 超时限制；PR CI 单独执行） |

## 8. 与 P0-07 接口口径（已确认，写入契约 §5）

1. **Decision ID**：`authorization_decisions.id` 为主（P0-07 消费引用此 id）；`environment->>'pdpDecisionId'` 关联 PDP 签发（可查/可审计）；P0-06 不依赖 `decisionId`。
2. **`pol.grant.*` consumerGuidance**：`STOP_SESSION_AND_REVOKE_LEASE`（revoked/expired/not_active）与 `DENY_ONLY`（not_found/tenant_required）为约定；P0-07 三边（C 只写授权状态 / B session-api 消费新 DENY 终止会话并释放 Lease / RUN DRAINING + 在途受保护调用新 DENY + 旧 ALLOW 不重放）对齐。P0-06 提供 `draining` 语义与观察投影，不实现 P0-07 消费/终止。
3. **不加 v83**：P0-06 用 v81/v82；v83 `((environment->>'grantId'))` 表达式索引留待 P0-06 合入后按查询量/SLO 评估，另立迁移并登记（不占 v83）。当前限制：Decision 证据按既有 `idx_authorization_decisions_tenant (tenant_id, decided_at)`（v33）+ `idx_authz_decisions_env_session ((environment->>'sessionId'))`（v52）收窄后再按 `environment->>'grantId'` / `revocationEpoch` 过滤，无按 `grantId` 的专用表达式索引。

## 9. R1–R13 对照（AC-M3 §4.2）

| # | 口径 | 本卡落实 |
|---|---|---|
| R1 | 用 `release_content_digest`，不新增 `grant_digest` | 列与快照均用 `release_content_digest`；无 `grant_digest` |
| R2 | 保留 `role_id NOT NULL`；`release_id` 快照不可变、`desired_release_id` 创建时相等；换 Grant/Release 新建行 | `role_id` 保留；创建写入二者相等；快照不可变（T2 验证 12 列不变）；同三元组重复拒绝，不提供改绑 |
| R3 | `scope_digest` = 本次生效子集规范摘要；校验子集；不混用 `capability_digest` | `resolveAssignmentScope` 规范复算；超集 `ASSIGNMENT_SCOPE_EXCEEDS_GRANT`；测试篡改 `capability_digest` 仍取复算值 |
| R4 | v81 expand / v82 swap 按序 v80 后；`ON CONFLICT` 切新三元组；落地前核对旧约束名；替换前不插冲突第二行 | 已按序登记 v81→v82；`ON CONFLICT (runtime_instance_id, grant_id, subject_id)`；embedded PG 核对旧约束名；v81-only 测试证明旧约束仍阻止第二行 |
| R5 | 新增 `draining`/`retired` 语义；旧值读兼容；映射表与测试；DRAINING 不接新任务 | `ASSIGNMENT_STATE_MAP`、`normalizeAssignmentState`/`assignmentStateSemantics`/`assignmentStateAcceptsNewTasks`；测试覆盖；DRAINING/RETIRED 新 TaskRun 拒绝 |
| R6 | `observed_grant_status` 投影；新增可空 `observed_grant_epoch` 只读观察列，不写 Grant、不授权 | v81 可空两列；心跳从权威 Grant 行更新投影；不写 `market_grant`；T2 验证快照不变 |
| R7 | `task_run` 不改加 `grant_id` | 未加列；经 `task_run.assignment_id → runtime_assignments.grant_id` 关联 |
| R8 | TD-02 未装配失败关闭 | 既有 `TASK_DEFINITION_NOT_ASSEMBLED` 保持；P0-06 快照缺失/不一致失败关闭 |
| R9 | 复用现有 Lease 门禁，不新增第二套 | 未改 Lease 门禁逻辑/顺序（旧 Assignment 快照检查只作用于旧行；C2 测试回归通过） |
| R10 | A 只读 Release 引用；C 提供 Grant 全量夹具 | 只读回读 A 闭包与 C Release；测试夹具见上 |
| R11 | 旧无 `grant_id` 行新路径拒绝 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`；不猜回填 | TaskRun 创建/dispatch/start/TD-02/心跳均拒绝；旧行保持 NULL |
| R12 | 单一 epoch 来源；READY 不以创建快照 epoch 授权；READY 需观测 digest + Grant 有效 ACTIVE + scope 匹配 | 心跳每次读权威 Grant 行判定当前有效 ACTIVE；不以 `grant_epoch_at_create`/`observed_grant_epoch` 授权 |
| R13 | P0-07 RUN 侧文件边界仅 `fleet-v1.ts`（及 RUN 声明文件） | 改动集中在 RUN 文件 `fleet-v1.ts`、`task-definition.ts`、新增 `assignment-grant.ts`；未越 B/C 边界 |

## 10. 未覆盖 / 待后续

- 外部/Docker PostgreSQL 16 实跑 **NOT RUN**（本机仅 embedded PostgreSQL 18.4；CI Ubuntu 走 embedded/自托管 runner）。
- 真实 `node-agent` 心跳未上报 scope：按契约兼容沿用 Assignment 创建时已核验的 `scope_digest`；若后续要求节点上报 scope，需另立节点任务（本卡不改 node-agent）。
- P0-07 消费侧（C 撤权拆分、B session-api 消费新 DENY 终止会话/释放 Lease、RUN 在途收尾/旧 ALLOW 不重放、v83 索引评估）不在本卡范围。
- `formal-*.mjs` / `assignment-live-check.mjs` / `asset-production-formal.mjs` 等需真实 DSH/节点/外部库的 live 检查 **NOT RUN**；已补 grant fixture 与 `grantId` 传参，但真实节点链路仍需 LAB 执行。
- 生产环境、部署、`AUTHZ_PEP_MODE`/`MARKET_*`/`RUNTIME_IDENTITY_MODE` 未触碰；不写 `release.CONSUMABLE`；M3 门禁/生产准入不因本卡改变。
- 独立复核后补修仍保留的边界：TaskRun 创建/调度的当次 Grant 回读发生在既有 Lease 门禁/业务参数校验之后、Task Definition 门禁之前（创建），以及 Lease/TD 门禁之前（dispatch/start）；若请求本身缺少必填 Lease 字段，仍按既有 API 校验先返回 `TASK_LEASE_BINDING_REQUIRED`。心跳 `scope`+`scopeDigest` 双字段校验依赖 Grant 行当前 `allowed_capabilities`；未上报 scope 的既有 node-agent 兼容路径仍沿用创建时已核验快照。
- PR 合并前需 Owner 明确批准 v81/v82 迁移；CI 绿 + 独立 QA 后合。

## 11. 独立复核（Grok，PR #146 @287fbe3）CONDITIONAL PASS 补修（2026-12-23）

独立复核确认 v81/v82 迁移、T0、TD-02、负向、边界，并指出两个真实缺口；已在 PR #146 分支补修（仍属 P0-06，不碰生产/B/C 文件/v72–v80/node-agent）：

1. **TaskRun 创建/调度当次回读权威 Grant**：新增 `assertAssignmentGrantAuthoritativeForTask`（P0-05 `readAuthoritativeGrant` + `evaluateGrantAuthority`），TaskRun 创建在 Task Definition 门禁前 + 写入事务内各回读一次；`dispatch`/`start` 在 Lease/TD 门禁前回读；校验 Grant 当前 ACTIVE/未过期/已生效与 `grant_id/tenant_id/release_id/release_content_digest/subject_type/subject_digest/subject_id` 快照一致。失败码：`ASSIGNMENT_GRANT_REVOKED`/`ASSIGNMENT_GRANT_EXPIRED`/`ASSIGNMENT_GRANT_NOT_ACTIVE`/`ASSIGNMENT_GRANT_NOT_FOUND`/`ASSIGNMENT_GRANT_SNAPSHOT_MISMATCH`（0 新行/状态不变）。测试覆盖撤权/过期后不跑心跳的新 TaskRun 创建与 dispatch 均被拒 0 行，其他 Grant 正常 Assignment 通过 Gate（`GAPC-P0-06-TASKRUN-RECHECK`）。
2. **心跳同时 `scope` + `scopeDigest` 的失败关闭校验**：`evaluateAssignmentHeartbeatScope` 校验 `digest(规范 scope) == scopeDigest`、`scope ⊆ Grant 当前 allowed_capabilities`（当次权威 Grant 行）且规范摘要与 Assignment `scope_digest` 一致；仅 `scopeDigest` 时按 digest 匹配并仍需 Grant ACTIVE + observed digest 一致；不一致返回 `scopeReason`/`readinessReason` 且不置 READY。测试覆盖 scope 超出 Grant allowed（`SCOPE_EXCEEDS_GRANT`）、scope 与 digest 不符（`SCOPE_DIGEST_MISMATCH`）、grant 允许但非 Assignment 生效子集（`SCOPE_MISMATCH`）、合法 scope+digest 才 READY、仅合法 digest 也 READY（`GAPC-P0-06-SCOPE-BOTH`）。
3. **复跑（补修后）**：P0-06 行为测试 **9/9**、P0-06 迁移 **3/3**、TD-02 **10/10**、TaskRun/Lease/observability 12 文件 **144/144**、P0-05/P0-04/Release/迁移 14 文件 **115/115**、`tsc --noEmit` PASS、`git diff --check` PASS、`npm run test:runtime` PASS（asset-production-smoke 24/0、chain-smoke 39/0、fleet-smoke 19/0，Runtime regression suites passed）；外部/Docker PG16、`test:ui`、完整 `npm test` 仍 **NOT RUN**（原因同上）。测试夹具补充权威 `market_grant` 行（11 个 TaskRun/Lease 文件 + TD-02 主夹具），未删除/弱化断言。
