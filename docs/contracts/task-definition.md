# Task Definition 装配契约（RUN 域）

- 状态：已实现（ACX-RUN-TD-02，M3 RUN 域）；**TD-02 完成不等于 M3 门通过**，不构成生产准入
- 归属：Task Definition 归 RUN，不是 A 的资产类型；不建第二份 Release/Grant/Policy/Decision 权威
- 代码：`governance/src/task-definition.ts`、`governance/src/fleet-v1.ts`
- 迁移：`governance/db/migration-v80-task-definition.sql`（登记于 `governance/db/migrations.mjs` v80）
- 依据：roadmap §5（5.2/5.3）；`ACX-RUN-TD-01`（Accepted）；AC-M3 对接契约 §3、§4.2 R8（PR #118）
- 相关：[lease-generation.md](./lease-generation.md)（C2 Lease 门禁，保持不变）

## 1. 顺序与不变量

**Release → RolePackage → Assignment → Task Definition 装配 → TaskRun**。

- 装配前 TaskRun 不能创建或调度；未装配/缺 Task Definition → 失败关闭 `TASK_DEFINITION_NOT_ASSEMBLED`。
- A 只提供 Release ID + Digest 引用（经 GAPC-P0-01 权威读模型回读，P0-02 钉住的 RolePackage 经 `rereadPinnedRolePackageAuthority` 复核）。
- B 的 Policy/Decision 不重造：策略快照为只读快照（复制 `role_package.policies` 现有形状，并引用 B PDP `loadPolicySnapshot` 的 Policy ID/版本/digest 与 Action Registry 快照，**不改 `pdp.ts`、不写 Policy/Decision 表**）；Grant 引用按 Assignment 的 P0-06 快照（`grantSnapshot` 与 P0-05 契约 §5 字段映射对齐）：Assignment 有 `grant_id` 时必须非空且完整，缺失/不完整/租户或 Release/digest 不一致失败关闭（`TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_INCOMPLETE`/`_MISMATCH`），不得静默 `null`；旧无 `grant_id` 行拒绝 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`。
- **策略/授权快照不是 Decision**：`policy_snapshot` / `authorization_snapshot` 只固定装配时点的事实；每次受保护调用仍必须由 B PDP/PEP 产生新的 Decision（obligations 由该 Decision 给出，快照不放行任何调用）。
- 后续 Release 变化不改写旧 TaskRun；不回填历史 TaskRun；不写 `release.CONSUMABLE`；不把 Task Definition 做成 A 资产或第二份权威。

## 2. 表与状态（v80，expand-only）

`task_definition`：`id`、`tenant_id`、`name`、`description`、`role_id`、`created_by`、`created_at`。

`task_definition_version`：`id`（`<task_definition_id>@<versionLabel>`，服务端铸造 `v1`/`v2`/…）、`task_definition_id`、`version_label`、`tenant_id`、`status`、`assignment_id`、`runtime_instance_id`、`role_id`、`role_package_release_id`、`role_package_release_digest`、`role_package_id`、`role_package_digest`、`artifact_id`、`artifact_digest`、`resource_binding`、`policy_snapshot`、`policy_snapshot_digest`、`authorization_snapshot`、`authorization_snapshot_digest`、`release_reference`、`task_spec`、`assembly_digest`、`failure_code`、`failure_reason`、`created_by`、`created_at`、`assembled_at`、`failed_at`。

枚举：`PENDING`（已建未装配，不可调度）→ `ASSEMBLED`（装配完成、不可变、可调度）/ `FAILED`（装配失败、不可调度；重试需新版本）。DB CHECK 保证 `ASSEMBLED` 必需字段与 `assembly_digest` 完整。

`task_run` 新增可空列（不回填）：`task_definition_version_id`、`role_package_release_digest`、`role_package_digest`、`artifact_digest`、`policy_snapshot_digest`、`authorization_snapshot_digest`、`assembly_digest`。历史行保持 NULL，只读可查，dispatch/start 失败关闭。

## 3. API

| 动作 | 方法/路径 | 说明 |
|---|---|---|
| 创建 | `POST /api/v1/task-definitions` | 仅允许 `id?`、`name`、`description?`、`assignmentId`、`taskSpec?`；创建头 + `PENDING` v1，返回 `{ taskDefinition, version }` |
| 新版本 | `POST /api/v1/task-definitions/:id/versions` | 仅允许 `assignmentId`、`taskSpec?`；返回 `{ taskDefinition, version }` |
| 装配 | `POST /api/v1/task-definitions/:id/versions/:versionLabel/assemble` | 空对象；`PENDING → ASSEMBLED`（幂等）；校验失败 `PENDING → FAILED` 并返回错误 |
| 读取 | `GET /api/v1/task-definitions`、`GET /api/v1/task-definitions/:id`、`GET /api/v1/task-definitions/:id/versions/:versionLabel` | 租户过滤；详情返回 `{ taskDefinition, versions }` |

TaskRun：`POST /api/v1/task-runs` 新增必填 `taskDefinitionVersionId`；成功时从 `ASSEMBLED` 版本复制固定事实并写 digest 快照；状态 `PENDING`，与 `task_run_lease_binding` 同事务。`dispatch`/`start` 在既有 Lease 门禁之后校验 Task Definition 固定事实。P0-06 起，TaskRun 创建与 `dispatch`/`start` 前当次回读权威 Grant 行（不依赖上次心跳投影）：撤权/过期/非 ACTIVE 或快照不一致失败关闭（`ASSIGNMENT_GRANT_REVOKED`/`ASSIGNMENT_GRANT_EXPIRED`/`ASSIGNMENT_GRANT_NOT_ACTIVE`/`ASSIGNMENT_GRANT_SNAPSHOT_MISMATCH`，0 新行/状态不变）。

自报权威字段（如 `rolePackageReleaseId`、`assemblyDigest`、`versionLabel`）一律 `400 TASK_DEFINITION_FIELD_NOT_ALLOWED`；服务端只从 Assignment/Release/RolePackage 与 P0-01 回读派生。

响应为 snake_case 数据库行；请求字段为 camelCase。

## 4. 错误码

- `TASK_DEFINITION_NOT_ASSEMBLED`：未装配、缺 Task Definition、PENDING/FAILED、缺必需字段、`assembly_digest` 复算不一致、历史无 Task Definition 的 create/dispatch/start。
- `TASK_DEFINITION_ASSIGNMENT_MISMATCH`：装配版本与 Assignment/Release/Artifact/角色不一致。
- `TASK_DEFINITION_MISMATCH`：TaskRun 冻结事实与 Task Definition Version 不一致或跨租户。
- 装配校验：`TASK_DEFINITION_RELEASE_REQUIRED`、`TASK_DEFINITION_RELEASE_NOT_DEPLOYABLE`、`TASK_DEFINITION_ARTIFACT_REQUIRED`、`TASK_DEFINITION_RELEASE_DIGEST_MISSING`、`TASK_DEFINITION_DIGEST_MISMATCH`、`TASK_DEFINITION_ASSIGNMENT_NOT_READY`、`TASK_DEFINITION_INSTANCE_NOT_READY`、`TASK_DEFINITION_ROLE_PACKAGE_NOT_AUTHORITY_PINNED`、`TASK_DEFINITION_RELEASE_AUTHORITY_MISMATCH`、`TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_INCOMPLETE`、`TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_MISMATCH`、`TASK_DEFINITION_POLICY_SNAPSHOT_INVALID`。
- 生命周期：`TASK_DEFINITION_ASSEMBLY_FAILED`、`TASK_DEFINITION_ASSEMBLY_CONFLICT`、`TASK_DEFINITION_NOT_FOUND`、`TASK_DEFINITION_VERSION_NOT_FOUND`、`TASK_DEFINITION_ALREADY_EXISTS`、`TASK_DEFINITION_TENANT_MISMATCH`、`TASK_DEFINITION_FIELD_NOT_ALLOWED`、`TASK_DEFINITION_BODY_INVALID`、`TASK_DEFINITION_ID_INVALID`、`TASK_DEFINITION_NAME_REQUIRED`、`TASK_DEFINITION_TASK_SPEC_INVALID`。
- 既有 C2 错误码（`TASK_LEASE_BINDING_REQUIRED`、`LEASE_*` 等）保持不变，且在 dispatch/start 先于 Task Definition 门禁执行。

## 5. 快照与摘要

- `resource_binding`：`assignmentId/runtimeInstanceId/nodeId/roleId/runtimeType/runtimeVersion/quota`。
- `policy_snapshot`（只读策略快照，**不是 Decision**）：
  - `rolePackageId/roleId/policies/policyDigest`：复制现有 `role_package.policies` 形状及其摘要；
  - `bPolicySnapshot`：B PDP `loadPolicySnapshot` 只读引用——`source='pdp.loadPolicySnapshot'`、`policyVersion`（`pol_<16hex>`）、`policyDigest`（sha256，覆盖内建基线行与 DB `policy` 行）、`policyIds`（`builtin:...` 合成 id + `policy:<id>`）、`builtinPolicyCount`、`databasePolicyCount`；
  - `actionRegistry`：B Action Registry 只读引用——`source='action-registry'`、`registryId`、`schemaVersion`、`status`、`aliasVersion`、`digest`（对 `ACTION_REGISTRY_DATA` 的 canonical digest）、`actions`（canonical 动作名排序数组）；
  - `snapshotRole='READ_ONLY_POLICY_SNAPSHOT_NOT_A_DECISION'`：显式声明不是 Decision，不含 `decisionId`/`effect`；每次受保护调用仍需 B PDP/PEP 新 Decision。
- `authorization_snapshot`：`assignmentId/roleId/tenantId/runtimeInstanceId/rolePackageReleaseId/releaseContentDigest/grantSnapshot`。P0-06 起 `grantSnapshot` 对 Assignment 必须非空且完整：`grantId/grantRevisionAtCreate/grantEpochAtCreate/revision/revocationEpoch/releaseId/releaseContentDigest/tenantId/subjectType/subjectId/subjectDigest/scopeDigest` 及冻结的 `observedGrantStatus`/`observedGrantEpoch`，且租户/Release/digest 与 Assignment 一致；缺字段 → `TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_INCOMPLETE`，不一致 → `_MISMATCH`，失败关闭、不得静默 `null`；旧无 `grant_id` 行拒绝 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`。
- `release_reference`：P0-01/P0-02 回读的 `entries`/`ontologyClosure` 与 Release/RolePackage/Artifact 引用/digest；不含 `consumable`/`release.CONSUMABLE`。
- `assembly_digest`：canonical JSON（`canonicalJson`）+ SHA-256（`digestContent`），覆盖版本身份、租户、Assignment/资源、Release/RolePackage/Artifact ID+digest、三类快照/摘要、`release_reference`、`task_spec`。创建与调度前复算比对。

## 6. 迁移编号说明与回滚

迁移顺序为 **v78（GAPC-P0-02）→ v79（GAPC-P0-03）→ v80（ACX-RUN-TD-02）→ v81/v82（GAPC-P0-06，Assignment Grant 快照 expand + 唯一键 swap）**，按序登记于 `migrations.mjs`，无空号/重复/乱序；不改 v72–v80 文本。P0-06 实现见 `docs/contracts/gapc-p0-06-assignment-grant-snapshot.md`；v81/v82 合并前需 Owner 批准。

回滚：停用路由/门禁或回退代码；v80 仅扩展表/可空列，不回填、不改写历史 TaskRun/Release/Digest；`FAILED`/`ASSEMBLED` 版本保留证据，不删除历史数据（必要时由运维流程另行处理 DROP，不在本卡执行）。

## 7. 测试与证据

- `governance/test/acx-run-td-02-task-definition.test.mjs`：正向装配/TaskRun 固定/负向门禁/装配失败/历史兼容/边界；隔离库默认 embedded PostgreSQL，`ACX_RUN_TD_02_PG_URL` 可指向一次性 PG16（PG16 外部库 `NOT RUN`）。
- 既有 TaskRun/Lease 测试通过 `governance/test/task-definition-fixture.mjs` 预置已装配版本，C2 断言保持并回归通过。
- `test:runtime` 的 `scripts/chain-smoke.mjs` 与 `test:ui` 的 `scripts/ui-fixture.mjs` 通过 `governance/scripts/task-definition-fixture.mjs` 在隔离测试库预置已装配版本并携带 `taskDefinitionVersionId`（仅回归夹具，非生产铸版路径；原 Provider 权限拒绝/超预算/缺上下文公钥/Release 不一致等断言保持不变）。
- 证据目录：`.tasks/in-progress/ACX-RUN-TD-02/`。
