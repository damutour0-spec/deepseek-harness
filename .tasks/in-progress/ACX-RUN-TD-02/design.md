# ACX-RUN-TD-02 设计：Task Definition 装配（RUN 域）

| 项 | 内容 |
|---|---|
| 任务 | ACX-RUN-TD-02（M3，RUN 域；A/C worker 以 RUN 域角色执行，B 线复核） |
| 基线 | 主线 `feat/eaagp001-ontology-skill` @ `853d638`（已 fetch；含 GAPC-P0-01/P0-02） |
| 分支 | `damutour0-spec/acx-run-td-02` |
| 依据 | roadmap §5（5.2 Task Definition、5.3 M3 链）；`ACX-RUN-TD-01`（Accepted：Task Definition 归 RUN，不是 A 资产）；AC-M3 对接契约 §3 / §4.2 R8（PR #118，已合入 `11433925`） |
| 边界 | 只改 Task Definition / TaskRun 相关代码、迁移、测试与证据；不改 `pdp.ts`/`route-security.ts`/`pep.ts`/`session-api.ts`、不改 node-agent、不碰生产、不写 `release.CONSUMABLE`、不重开 C2-13。**TD-02 完成不等于 M3 门通过；LEASE-M3 依赖本卡。** |

## 1. 归属与不变量

- Task Definition 是 **RUN 的独立治理对象**，不是 A 的资产类型；不改 A 的资产表，不新增资产类型/种子。
- A 只提供 Release ID + Digest 引用；装配时经 GAPC-P0-01 权威读模型（`readAuthoritativeAssetRelease`，通过 GAPC-P0-02 `rereadPinnedRolePackageAuthority`）回读核对，不写第二份权威。
- B 的 Policy/Decision 不重造；策略快照为只读快照：复制 `role_package.policies` 现有形状，并只读引用 B PDP `loadPolicySnapshot` 的 Policy ID/版本/digest 与 Action Registry 快照（不改 `pdp.ts`、不写 Policy/Decision 表）。**策略/授权快照不是 Decision；每次受保护调用仍需 B PDP/PEP 产生新的 Decision**（obligations 由该 Decision 给出）。Grant 引用按现有形状冻结：当前基线 `runtime_assignments` 尚无 P0-06 快照列，`authorization_snapshot.grantSnapshot = null`（不虚构、不回填）；P0-06 合入后（Assignment 有 `grant_id` 时）装配要求 `grantSnapshot` 非空且完整，缺失/不完整失败关闭，不得静默 `null`。
- 顺序：**Release → RolePackage → Assignment → Task Definition 装配 → TaskRun**。
- 未装配/缺 Task Definition → create/dispatch 均失败关闭，错误码 **`TASK_DEFINITION_NOT_ASSEMBLED`**；装配完成才允许创建/调度。
- 不回填旧 TaskRun 行；旧行只读兼容，dispatch/start 失败关闭。

## 2. 迁移与表

迁移文件：`governance/db/migration-v80-task-definition.sql`（expand-only；不写 UPDATE/回填；无 `DO $$`/函数体）。
在 `governance/db/migrations.mjs` 中按序登记为 **v80**：v78 = GAPC-P0-02（PR #119），v79 = GAPC-P0-03（PR #125，e07f6ed 已合入主线），v80 = ACX-RUN-TD-02；顺序 v78 → v79 → v80，无空号/重复/乱序。不改 v72–v79 文本。

### 2.1 `task_definition`（聚合头）

`id` PK、`tenant_id`、`name`、`description`、`role_id` FK role_definition、`created_by`、`created_at`。

### 2.2 `task_definition_version`（不可变装配版本）

关键列：
`id` PK（`<task_definition_id>@<versionLabel>`，versionLabel 服务端铸造 `v1`/`v2`/…）、`task_definition_id` FK、`version_label`、`tenant_id`、
`status` CHECK IN (**`PENDING`**, **`ASSEMBLED`**, **`FAILED`**)、`assignment_id` FK、`runtime_instance_id` FK、`role_id` FK、
`role_package_release_id` FK package_release、`role_package_release_digest`、`role_package_id` FK role_package、`role_package_digest`、
`artifact_id` FK build_artifact、`artifact_digest`、
`resource_binding` JSONB、`policy_snapshot` JSONB、`policy_snapshot_digest`、
`authorization_snapshot` JSONB、`authorization_snapshot_digest`、
`release_reference` JSONB（P0-01 回读的 A Release ID+Digest 闭包引用，不含 consumable）、`task_spec` JSONB、
`assembly_digest`、`failure_code`、`failure_reason`、`created_by`、`created_at`、`assembled_at`、`failed_at`。

DB 约束 `task_definition_version_assembled_chk` 强制：状态为 `ASSEMBLED` 时所有 Release/Artifact/RolePackage ID+Digest、三类快照、策略/授权快照摘要与 `assembly_digest`（`^sha256:[0-9a-f]{64}$`）、`assembled_at` 均非空；`FAILED` 必须带 `failure_code` 与 `failed_at`。

状态枚举语义：
- `PENDING`：已创建版本、尚未装配；**不可**用于创建/调度 TaskRun。
- `ASSEMBLED`：装配完成、事实不可变；**只有**该状态可用于创建/调度 TaskRun；重复 assemble 幂等返回同一行，不重写 digest。
- `FAILED`：装配校验失败；不可调度，保留失败码/原因；重试需新建版本（`POST /versions`）。

### 2.3 `task_run` 新增固定事实列（全部可空，不回填）

`task_definition_version_id` FK `task_definition_version`、`role_package_release_digest`、`role_package_digest`、`artifact_digest`、`policy_snapshot_digest`、`authorization_snapshot_digest`、`assembly_digest`。
旧行保持 NULL：GET 只读兼容；dispatch/start 失败关闭；不 UPDATE 历史行。

## 3. API（响应为 snake_case 行；请求字段为 camelCase）

| 动作 | 方法与路径 | 请求体（仅允许字段；自报权威字段 400 `TASK_DEFINITION_FIELD_NOT_ALLOWED`） | 结果 |
|---|---|---|---|
| 创建聚合头 + 初始版本 | `POST /api/v1/task-definitions` | `id?`、`name`、`description?`、`assignmentId`、`taskSpec?` | 200 `{ taskDefinition, version }`（version 为 `PENDING`） |
| 新建版本 | `POST /api/v1/task-definitions/:id/versions` | `assignmentId`、`taskSpec?` | 200 `{ taskDefinition, version }`（`PENDING`） |
| 装配 | `POST /api/v1/task-definitions/:id/versions/:versionLabel/assemble` | `{}`（空对象；未知字段 400） | 200 `task_definition_version` 行（`ASSEMBLED`；已装配幂等；`FAILED` → 409 `TASK_DEFINITION_ASSEMBLY_FAILED`） |
| 读取列表 | `GET /api/v1/task-definitions` | — | 200 `{ items }`（租户过滤） |
| 读取详情 | `GET /api/v1/task-definitions/:id` | — | 200 `{ taskDefinition, versions }` |
| 读取版本 | `GET /api/v1/task-definitions/:id/versions/:versionLabel` | — | 200 `task_definition_version` 行 |

TaskRun 创建在既有 `POST /api/v1/task-runs` 上新增必填 `taskDefinitionVersionId`（camelCase；版本 id 形如 `td.acx.td02@v1`）。返回 TaskRun 行含 `task_definition_version_id` 与 digest 快照列；新建状态保持 `PENDING`，与 `task_run_lease_binding`（`ACTIVE`、`lease_generation` 快照）同事务写入。

鉴权：`task-definitions` 写路径复用 `requireUser` + `authorizeAssignment`（按 Assignment 租户/节点归属）；读路径使用 `tenantScope`；`AUTH_DISABLED=true` 开发/隔离测试保持既有口径。

## 4. 装配校验与摘要

装配时服务端只读回读（不接受调用方自报）：
1. Assignment 存在、同租户、同角色，且已收敛就绪（`state=ready`、观测 artifact/digest 与 Release 一致、`accept_new_tasks`/`observed_accept_new_tasks`、实例 ready）。
2. `package_release` 存在且状态可部署（`APPROVED/CANARY/ONLINE_EVALUATING/ROLLOUT/ACTIVE`）。
3. `package_release.content_digest`、`build_artifact.content_digest`、`role_package.content_digest` 均非空；Release digest = Artifact digest；`role_package.content_digest` 必须等于 `digestContent({assets,policies,evaluation})`。
4. RolePackage 必须通过 GAPC-P0-02 权威钉住（`rolePackageManifestIsAuthorityPinned`，非空 `entries` 与 `ontologyClosure`，无 `consumable`），并用 `rereadPinnedRolePackageAuthority` 经 P0-01 回读确认 A Release ID+Digest 闭包。
5. 派生并冻结：
   - `resource_binding`：`assignmentId/runtimeInstanceId/nodeId/roleId/runtimeType/runtimeVersion/quota`；
   - `policy_snapshot`（只读策略快照，**不是 Decision**）：`rolePackageId/roleId/policies/policyDigest`（现有 `role_package.policies` 形状，不重造 Policy）+ `bPolicySnapshot`（`loadPolicySnapshot` 的 `policyVersion`/`policyDigest`/`policyIds`（含 builtin 合成 id 与 DB `policy:<id>`）/行数）+ `actionRegistry`（`registryId/schemaVersion/status/aliasVersion/digest/actions` canonical 动作名排序数组）+ `snapshotRole='READ_ONLY_POLICY_SNAPSHOT_NOT_A_DECISION'`；不含 `decisionId`/`effect`，不放行任何调用；
   - `authorization_snapshot`：`assignmentId/roleId/tenantId/runtimeInstanceId/rolePackageReleaseId/releaseContentDigest/grantSnapshot`（当前基线 P0-06 未合入时 `grantSnapshot=null` 允许；P0-06 合入后 Assignment 有 `grant_id` 时要求 `grantSnapshot` 非空且完整——`grant_id/grant_revision_at_create/grant_epoch_at_create/release_id/release_content_digest/tenant_id/subject_type/subject_id/subject_digest/scope_digest`——并校验租户/Release/digest 一致，否则 `TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_INCOMPLETE`/`MISMATCH` 失败关闭，不得静默 `null`）；
   - `release_reference`：`schemaVersion/authoritySchemaVersion/entries/ontologyClosure/...digests`（来自 P0-01/P0-02 回读结果，不保存 `consumable`）。
6. 计算 `policy_snapshot_digest`、`authorization_snapshot_digest`、`assembly_digest`（canonical JSON + SHA-256，`digestContent`）；`assembly_digest` 覆盖 Task Definition/Version、租户、Assignment/资源、Release/RolePackage/Artifact ID+digest、三类快照/摘要、`release_reference`、`task_spec`。
7. 校验失败 → 事务内把 `PENDING` 版本置 `FAILED` + `failure_code`/`failure_reason`/`failed_at`，返回结构化 409/404，**不产生 ASSEMBLED 对象**；`PENDING`/`FAILED` 版本均不能创建或调度 TaskRun。

## 5. TaskRun 创建/调度门禁

- 创建（`POST /api/v1/task-runs`）：
  - 既有顺序保留：输入校验 → 既有 Lease 参数校验（enforce 缺 leaseId/marketSessionId → `400 TASK_LEASE_BINDING_REQUIRED`）→ Assignment 读取/就绪校验 → `packageReleaseId`/`rolePackageId` 一致校验 → **Task Definition 门禁** → 上下文/事务（Lease 绑定同事务）→ 插入 `PENDING` TaskRun。
  - Task Definition 门禁：`taskDefinitionVersionId` 缺失/不存在/同租户找不到/非 `ASSEMBLED`/必需字段缺失/`assembly_digest` 复算不一致 → `409 TASK_DEFINITION_NOT_ASSEMBLED`；版本与 Assignment/当前 Release/Artifact/RolePackage digest/策略/授权快照不一致 → `409 TASK_DEFINITION_ASSIGNMENT_MISMATCH`。无任何新 TaskRun 行。
  - 成功时从 ASSEMBLED 版本复制固定事实（Assignment、package_release_id、role_package_id、artifact_id、运行类型/版本、`task_definition_version_id` 与全部 digest 快照），调用方自报 digest 被忽略；后续 Release 变化不改写旧 TaskRun。
- 调度（`POST /api/v1/task-runs/:id/dispatch` 与 `/start`，在 `applyTaskRunTransition` 同一事务内）：
  - 先执行既有 Lease 门禁（`assertTaskRunLeaseBound` / `assertRunningLeaseGate` / 完成门禁），C2 错误码语义与顺序保持不变（历史无 Lease 仍优先 `TASK_LEASE_BINDING_REQUIRED`）。
  - 再执行 Task Definition 门禁：`task_run.task_definition_version_id` 为空/版本缺失/非 `ASSEMBLED`/完整性不符 → `409 TASK_DEFINITION_NOT_ASSEMBLED`；冻结事实与版本不一致/跨租户 → `409 TASK_DEFINITION_MISMATCH`。状态不迁移、无 RUNNING。
  - `LEASE_ENFORCEMENT=shadow` 下 Task Definition 门禁仍然生效（不产生无 Task Definition 的调度）。

## 6. 错误码

| 错误码 | 场景 |
|---|---|
| `TASK_DEFINITION_NOT_ASSEMBLED` | 未装配/缺 `taskDefinitionVersionId`/PENDING/FAILED/缺必需字段/篡改摘要/历史无 TD 的 dispatch/start |
| `TASK_DEFINITION_ASSIGNMENT_MISMATCH` | 已装配版本与 Assignment/Release/Artifact/角色不一致（创建/新版本） |
| `TASK_DEFINITION_MISMATCH` | TaskRun 冻结事实与 Task Definition Version 不一致或跨租户 |
| `TASK_DEFINITION_FIELD_NOT_ALLOWED` / `TASK_DEFINITION_BODY_INVALID` | 自报权威字段/非法请求体 |
| `TASK_DEFINITION_RELEASE_REQUIRED` / `RELEASE_NOT_DEPLOYABLE` / `ARTIFACT_REQUIRED` / `RELEASE_DIGEST_MISSING` / `DIGEST_MISMATCH` | 装配缺 Release/Artifact/Digest 或 digest 不符 |
| `TASK_DEFINITION_ASSIGNMENT_NOT_READY` / `INSTANCE_NOT_READY` | 装配时 Assignment/实例未就绪 |
| `TASK_DEFINITION_ROLE_PACKAGE_NOT_AUTHORITY_PINNED` / `RELEASE_AUTHORITY_MISMATCH` | P0-02 未钉住 / P0-01 回读失配 |
| `TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_INCOMPLETE` / `AUTHORIZATION_SNAPSHOT_MISMATCH` / `POLICY_SNAPSHOT_INVALID` | 授权/策略快照不完整或不符 |
| `TASK_DEFINITION_ASSEMBLY_FAILED` / `ASSEMBLY_CONFLICT` / `NOT_FOUND` / `VERSION_NOT_FOUND` / `ALREADY_EXISTS` / `TENANT_MISMATCH` / `ID_INVALID` / `NAME_REQUIRED` / `TASK_SPEC_INVALID` | 生命周期与参数 |

既有 C2 错误码（`TASK_LEASE_BINDING_REQUIRED`、`LEASE_*`、`SESSION_TERMINATED`、`ASSIGNMENT_NOT_READY` 等）保持原样。

## 7. 正向/负向验收与证据

- 测试：`governance/test/acx-run-td-02-task-definition.test.mjs`（隔离库；默认 embedded PostgreSQL 18.4，支持 `ACX_RUN_TD_02_PG_URL` 指向一次性 PG16；embedded 已在本机 Windows 实跑通过，PG16 外部库 `NOT RUN`）。
- 既有 C2/C3 测试：11 个 TaskRun 相关测试改用 `test/task-definition-fixture.mjs` 预置已装配版本并携带 `taskDefinitionVersionId`；C2 门禁断言保持不变并全部通过。
- 证据：见同目录 `evidence.md`（命令、结果、关键摘要/ID）。

## 8. 回滚

- 应用回滚：移除/停用 Task Definition 路由与 TaskRun 门禁调用，回到基线代码；v80 为 expand-only，新增列/Task Definition 行可保留（不回填、不改写旧 TaskRun）；旧代码忽略新列。
- 如需移除新表：仅在停止新路径且确认无引用后按运维流程执行（不在本卡执行 DROP；回滚不清历史 TaskRun/Release/Digest）。
- `FAILED` 版本保留失败证据，不改为 `ASSEMBLED`；已装配版本不可变；历史 TaskRun 只读兼容、dispatch/start 在门禁下失败关闭。
- 不 force-push，不回填旧行，不把旧无 Task Definition 行当作可调度。

## 9. 未覆盖/后续

- `ACX-RUN-LEASE-M3` 依赖本卡；本卡完成**不**表示 M3 Governed Consumption Gate 通过；不称生产准入。
- P0-06 的 Assignment Grant 快照列合入后需按顺序 rebase：按 B 线复核（`docs/ops/acx-run-td-02-b-review-20261215.md`），P0-06 迁移号改为 **v81 expand / v82 swap**（AC-M3 契约正文由另一 docs PR 同步；本卡 design/evidence 不再把 P0-06 写成 v79/v80）；届时 Assignment 有 `grant_id` 时 `authorization_snapshot.grantSnapshot` 必须非空且完整（不得静默 `null`），旧无 `grant_id` Assignment 的新路径拒绝由 P0-06 错误码 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED` 承担。
- B 线复核（不修改 B 线文件）+ 跨平台 QA（Linux/PG16 实跑）待 PR 流程完成。
