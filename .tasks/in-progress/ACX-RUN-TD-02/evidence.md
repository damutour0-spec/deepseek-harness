# ACX-RUN-TD-02 证据与验证记录

- 分支：`damutour0-spec/acx-run-td-02`
- 基线：`853d638`（`origin/feat/eaagp001-ontology-skill`，含 GAPC-P0-01/P0-02）；已 `git fetch origin`
- 隔离库：默认 embedded PostgreSQL **18.4 (Windows x64)**，一次性目录在 `governance/` 下并在 `after` 清理；`ACX_RUN_TD_02_PG_URL` 支持指向一次性 PG16，但本机无 PG16/可用 Docker daemon，**PG16 外部库 = NOT RUN**。
- 生产/共享环境：未接触；未改 `pdp.ts`/`route-security.ts`/`pep.ts`/`session-api.ts`/node-agent。
- 边界声明：**TD-02 完成不等于 M3 门通过；LEASE-M3 依赖本卡。**

## 1. 改动清单

新增：
- `governance/db/migration-v80-task-definition.sql`
- `governance/src/task-definition.ts`
- `governance/test/task-definition-fixture.mjs`
- `governance/test/acx-run-td-02-task-definition.test.mjs`
- `docs/contracts/task-definition.md`
- `.tasks/in-progress/ACX-RUN-TD-02/design.md`、`evidence.md`

修改：
- `governance/db/migrations.mjs`（顺序 v78（P0-02）→ v79（P0-03，e07f6ed 已合入）→ v80（TD-02），无空号/重复/乱序）
- `governance/src/fleet-v1.ts`（Task Definition 路由注册/鉴权、TaskRun 创建与 dispatch/start 门禁、固定事实列）
- 11 个既有 TaskRun/Lease 测试：`lease-authz`、`lease-release`、`lease-sweep`、`run-offline-lease-sweep`、`run-tenant-termination`、`task-run-completion-lease-gate`、`task-run-lease-binding`、`task-run-lease-gate`、`task-run-review-lease-release`、`task-run-review`、`task-run-runtime-session`（仅预置已装配 Task Definition 夹具并携带 `taskDefinitionVersionId`，C2 断言不变）

## 2. 执行命令与结果

| 命令（governance 目录） | 结果 |
|---|---|
| `npm run build`（`tsc -p tsconfig.json` + copy-erp-assets） | **通过**（0 类型错误） |
| `git diff --check` | **通过**（exit 0） |
| `node --import tsx --test test/acx-run-td-02-task-definition.test.mjs` | **9/9 pass, 0 fail**（关键输出见 §3/§4；原始 `.log` 被 `.gitignore` 忽略，不提交） |
| `node --import tsx --test --test-concurrency=1 test/task-run-lease-binding.test.mjs test/task-run-lease-gate.test.mjs test/lease-release.test.mjs test/lease-authz.test.mjs test/lease-sweep.test.mjs test/run-offline-lease-sweep.test.mjs test/run-tenant-termination.test.mjs test/task-run-completion-lease-gate.test.mjs test/task-run-review-lease-release.test.mjs test/task-run-review.test.mjs test/task-run-runtime-session.test.mjs` | **117/117 pass, 0 fail**（最终代码重跑） |
| `node --import tsx --test --test-concurrency=1 test/task-run-artifact-u11.test.mjs test/task-run-turn-error-complete.test.mjs test/fleet-auth.test.mjs test/flt-tool-cancel.test.mjs test/task-pause-409.test.mjs test/run-legacy-resume.test.mjs test/run-legacy-tasks-410.test.mjs` | **31/31 pass, 0 fail** |
| 全量 `npm test`（core/UI/全仓库集成） | **NOT RUN**（本卡只跑相关模块与相邻 TaskRun 回归；集成/浏览器/跨平台由 PR CI 与 QA 执行） |

## 3. 正向证据（来自 TD-02 测试运行）

装配版本（P0-02 钉住的 RolePackage 经 P0-01 回读）：
- `taskDefinitionId`: `td.acx.td02`
- `taskDefinitionVersionId`: `td.acx.td02@v1`
- `status`: `ASSEMBLED`
- `assemblyDigest`: `sha256:8824076fd945177180a51ad967012f7e178160f3eb16143b47c98e36564d836b`
- `rolePackageReleaseId`: `rel.acx.td02`
- `rolePackageReleaseDigest`: `sha256:b05fba826026cdaa2053132cf1cd8d79be41a708e811ccddef57215bfff326d5`
- `rolePackageDigest`: `sha256:40d2fb90df1ee0f5d7ec7efa2acfc98ee64395ad1a79aba662bf57b2f5b2cf78`
- `artifactId`: `ba.acx.td02`
- `artifactDigest`: `sha256:b05fba826026cdaa2053132cf1cd8d79be41a708e811ccddef57215bfff326d5`
- `policySnapshotDigest`: `sha256:eed1ec8892379c8792e122a550f014a23305b06063d4516be781b07b2ec03d76`
- `authorizationSnapshotDigest`: `sha256:2ff71c486e1f51da52b40910cfae12ae080048e662b3c3161b92812d7769c0d0`
- 技能 Release：`skill.acx.td02@1.0.0` digest `sha256:aaaa…aaaa`
- 本体 Release：`assetv_acx_td02_ontology_1` digest `sha256:f8c4b091230f09396d414b4cc88c9e7cf00ce09c1398f9ead918b476c84a41a5`
- 快照不含 `consumable` / `release.CONSUMABLE`；重复装配幂等（同一 `assembly_digest` 与 `assembled_at`）。

TaskRun 固定事实 + Lease：
- `taskRunId`: `run.acx.td02.ok`；创建后 `status=PENDING`（非 RUNNING），dispatch → `DISPATCHING`，start → `RUNNING`
- 固定：`task_definition_version_id=td.acx.td02@v1`、`assignment_id=asg.acx.td02`、`package_release_id=rel.acx.td02`、`role_package_id=role.acx.td02@1.0.0`、`artifact_id=ba.acx.td02`、`assembly_digest=sha256:8824…836b`
- `task_run_lease_binding`：`lease_id=lease.acx.td02`、`session_id=ses.acx.td02`、`lease_generation=3`、`status=ACTIVE`（与 TaskRun 同事务写入）
- 调用方自报 `rolePackageReleaseDigest` 未进入固定事实（被忽略）。

## 4. 负向证据（全部真实断言）

- 未装配/缺 `taskDefinitionVersionId`/不存在版本/PENDING/FAILED/篡改摘要 → `409 TASK_DEFINITION_NOT_ASSEMBLED`，**0 新 TaskRun 行**；篡改详因 `ASSEMBLY_DIGEST_MISMATCH`。
- 已装配版本与 Assignment 不一致 → `409 TASK_DEFINITION_ASSIGNMENT_MISMATCH`，0 新行。
- 装配失败（不产生 ASSEMBLED 对象，版本置 `FAILED` 且 `assembly_digest IS NULL`，重试同版本 → `TASK_DEFINITION_ASSEMBLY_FAILED`，用失败版本建 TaskRun → `TASK_DEFINITION_NOT_ASSEMBLED`、0 新行）：
  - 缺 Release：`TASK_DEFINITION_RELEASE_REQUIRED`
  - 缺 Digest：`TASK_DEFINITION_RELEASE_DIGEST_MISSING`
  - Release 非可部署：`TASK_DEFINITION_RELEASE_NOT_DEPLOYABLE`
  - Assignment 未就绪：`TASK_DEFINITION_ASSIGNMENT_NOT_READY`
  - RolePackage 未按 P0-02 钉住（`dependency_manifest IS NULL`）：`TASK_DEFINITION_ROLE_PACKAGE_NOT_AUTHORITY_PINNED`
  - A Release digest 变化后 P0-01 回读失配：`TASK_DEFINITION_RELEASE_AUTHORITY_MISMATCH`
- 历史无 Task Definition 的 TaskRun：GET 只读可查、`task_definition_version_id/assembly_digest` 保持 NULL（不回填）；有合法 Lease binding 的 dispatch → `409 TASK_DEFINITION_NOT_ASSEMBLED`（状态保持 PENDING）；历史 DISPATCHING 的 start → 同样失败关闭；无 Lease 的历史行仍优先 `409 TASK_LEASE_BINDING_REQUIRED`（C2 语义保持）。
- 无 Lease 创建 → `400 TASK_LEASE_BINDING_REQUIRED`（0 新行）；过期 Lease dispatch 成功、start → `409 LEASE_EXPIRED`，状态保持 DISPATCHING。
- 自报权威字段（`rolePackageReleaseId`/`assemblyDigest`）→ `400 TASK_DEFINITION_FIELD_NOT_ALLOWED`，0 新 Task Definition/Version。
- 后续 Release/Assignment 变化后重读旧 TaskRun：固定事实列、input/result/status 与旧 Task Definition `assembly_digest` 均未改写。
- 负向 JSON：`{"assignmentMismatch":"TASK_DEFINITION_ASSIGNMENT_MISMATCH","tampered":"TASK_DEFINITION_NOT_ASSEMBLED","legacyBoundDispatch":"TASK_DEFINITION_NOT_ASSEMBLED","legacyUnboundDispatch":"TASK_LEASE_BINDING_REQUIRED","runningTaskRunsFromFailedCases":0}`

## 5. 边界静态检查

- 迁移 v80 无 `UPDATE`/`DO $$`，不涉及 `asset_type`/`asset_definition`/`asset_version`；`task_run` 新列全部可空（不回填）。
- `task-definition.ts` 不 `INSERT/UPDATE/DELETE asset_*`，不写 `release.CONSUMABLE`，不写 `policy`/`authorization_decisions`；装配经 `rereadPinnedRolePackageAuthority`（P0-01/P0-02 权威模型）。
- 既有 C2 文件/门禁保持：`resolveLeaseBindingTarget`、`assertRunningLeaseGate`、`task_run_lease_binding` 同事务、创建状态 `PENDING`；`lease-generation.md` 行为未改。
- 迁移编号：rebased 到含 v79（P0-03，PR #125/e07f6ed）的主线后，顺序为 v78 → v79 → v80，无空号/重复/乱序；v72–v79 文本未改。

## 6. 未覆盖 / 待后续

- `ACX-RUN-LEASE-M3`（依赖本卡，单独验收）
- B 线复核（不修改 `pdp.ts`/`route-security.ts`/`pep.ts`/`session-api.ts`）
- 跨平台 QA / Linux PG16 实跑（本机仅 Windows embedded PG18.4；`ACX_RUN_TD_02_PG_URL` 已预留）
- P0-06 的 Assignment Grant 快照列合入后 rebase（按 B 线复核 `docs/ops/acx-run-td-02-b-review-20261215.md`，P0-06 迁移号需改为 v81/v82，契约正文同步由对应任务处理）：`authorization_snapshot.grantSnapshot` 自动冻结/校验；旧无 `grant_id` 行由 P0-06 新路径拒绝
- M3 Governed Consumption Gate 仍为 **BLOCKED**，不称 M3/准入通过
