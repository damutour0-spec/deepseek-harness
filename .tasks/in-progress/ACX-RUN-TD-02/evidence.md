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

## 7. PR #126 CI 红修复（真实测试失败，2026-12-15 追加）

### 根因

TaskRun 创建新增 `TASK_DEFINITION_NOT_ASSEMBLED` 门禁后，除已适配的 11 个 TaskRun/Lease 单元测试外，CI 的 `test:runtime` 与 `test:ui` 仍有两个 TaskRun 创建入口没有携带已装配 Task Definition：

- `governance/scripts/chain-smoke.mjs`（`test:runtime` 第 3 个脚本）：Provider 权限拒绝、稳定上下文超预算、缺上下文公钥、创建/派发/context-delivery/start 等全部在 `POST /task-runs` 前被 TD 门禁短路为 409 `TASK_DEFINITION_NOT_ASSEMBLED`，后续 ContextSnapshot/dispatch 等出现连锁 404/undefined。
- `governance/scripts/ui-fixture.mjs`（`test:ui` 夹具）：TaskRun 夹具创建未带 `taskDefinitionVersionId`。
- `fleet-smoke.mjs` 的“无 Assignment 创建 TaskRun 被拒绝”在 Assignment 解析阶段即返回 409 `ASSIGNMENT_REQUIRED`，早于 TD 门禁，无需改动，保持原断言。

### 修复（不放宽/不删除任何原有断言）

- 新增 `governance/scripts/task-definition-fixture.mjs`：纯 JS 隔离回归夹具（与 `session-lease-fixture.mjs` 同口径），按 `DATABASE_URL` 直写一条 `ASSEMBLED` Task Definition Version，快照/摘要算法与 `governance/src/task-definition.ts` 一致；仅用于隔离测试库，**不是生产铸版路径**，不做 P0-02 权威回读。
- `governance/scripts/chain-smoke.mjs`：在 Assignment 就绪后调用夹具生成 `taskDefinitionVersionId`，`taskRunBody` 携带该字段；原负向检查仍由原逻辑触发且期望码不变：
  - 未收敛 Assignment → `ASSIGNMENT_NOT_READY`（早于 TD 门禁）
  - 客户端替换 Release → `TASK_RELEASE_MISMATCH`（早于 TD 门禁）
  - Provider 权限拒绝 → `403 CONTEXT_PROVIDER_ACCESS_DENIED`（TD 门禁通过后才进入上下文组合）
  - 稳定上下文超预算 → `409 TASK_CONTEXT_OVER_BUDGET`
  - 缺上下文公钥 → `409 CONTEXT_DELIVERY_KEY_REQUIRED`
  - 创建、ContextSnapshot 证据、dispatch、context-delivery、start/complete 断言全部保持原样
  - 仅新增 1 条夹具准备检查 `准备已装配 Task Definition Version 夹具（隔离库直写，非生产铸版）`
- `governance/scripts/ui-fixture.mjs`：Assignment 心跳 ready 后生成 `taskDefinitionVersionId` 并在 `POST /task-runs` 携带；写入 fixture report 的 `taskDefinitionVersionId`；`test-ui-runtime` 已提供 `DATABASE_URL`，无需额外环境变量。
- 本轮未修改 `governance/test/*.test.mjs` 的任何断言（19 个引用 task-runs 的测试文件沿用上一轮适配，原断言保持不变）。

### 本轮验证（最终代码）

| 命令/套件 | 结果 |
|---|---|
| `npm run test:runtime`（embedded PG + 治理服务 + 5 个 smoke） | **通过**：`context-studio-smoke` 通过后，`chain-smoke` **39 通过 0 失败**（含 Provider deny / 超预算 / 缺公钥原断言），`fleet-smoke` **19 通过 0 失败**，其余 smoke 全部通过；输出 `Runtime regression suites passed` |
| `npm run test:ui`（embedded PG + 治理服务 + UI fixture + Chrome 浏览器套件） | **通过**：`UI fixture ready: taskRun=run...`，浏览器套件 `Hermetic UI regression suites passed`（含 context snapshot UI 10 项 checks 全 true） |
| 19 个引用 task-runs 的 governance 测试 + `automation-dispatch.test.mjs`（`--test-concurrency=1`） | **194/194 pass, 0 fail**：`acx-run-td-02`、`lease-*`、`run-*`、`task-run-*`、`fleet-auth`、`flt-tool-cancel`、`task-pause-409`、`automation-dispatch` |
| `npm run build`（tsc） | **通过**（0 类型错误） |
| `node --check scripts/task-definition-fixture.mjs scripts/chain-smoke.mjs scripts/ui-fixture.mjs` | **通过** |
| `git diff --check` | **通过**（exit 0） |
| 完整 `node --test test/*.test.mjs`（本机 Windows） | **环境受限，非本卡回归**：本机无可用 Docker daemon，`acx-a-type-{context,knowledge}-verify/ontology-release-closure` 等既有测试在 win32 硬选 `docker run postgres:16`；且高并发下多个 embedded PG before-hook 在 Windows 上超过 180s 超时（超时后同文件后续用例连锁失败）。单跑 `acx-a-type-context-verify` 明确报 `docker run ... postgres:16` 失败（无 daemon）。这些测试不涉及 Task Definition 路径；CI Ubuntu 走 embedded 分支。 |
| 外部 PG16（`ACX_RUN_TD_02_PG_URL`） | **NOT RUN**（本机无 PG16/可用 Docker daemon） |

### 修复后提交

- 新 SHA 与 PR #126 更新见协调消息（不合并、不碰生产）。

## 8. Rebase 到含 v79（GAPC-P0-03）主线（2026-12-15 追加）

- 主线：`origin/feat/eaagp001-ontology-skill` @ `e07f6ed`（PR #125 GAPC-P0-03 / v79 已合入）。
- 操作：`git fetch origin` 后 `git rebase origin/feat/eaagp001-ontology-skill`；仅 `governance/db/migrations.mjs` 冲突，按序保留 v79 后追加 v80，并同步更新 `migration-v80-task-definition.sql` 头注释、`acx-run-td-02-task-definition.test.mjs`、`design.md`、`evidence.md`、`docs/contracts/task-definition.md` 的编号说明（B 线复核 `docs/ops/acx-run-td-02-b-review-20261215.md` 指出 P0-06 后续迁移号应改 v81/v82，本卡文档已改述，AC-M3 契约正文同步由对应任务处理）。
- **迁移顺序确认**：`migrations.mjs` 数组顺序 **v78（`migration-v78-role-package-authority-manifest.sql`）→ v79（`migration-v79-market-listing-authority-reconciled.sql`）→ v80（`migration-v80-task-definition.sql`）**；v72–v80 连续、无空号/重复/乱序；v72–v79 文本未改。TD 专项测试新增断言：registry 无重复、v78 后紧跟 v79、v79 后紧跟 v80、v72–v80 尾段精确等于预期顺序，且新基线含 v79 列 `market_listing_revision.authority_reconciled`（默认 `false`），v80 与 v79 共存。
- **按序子集/迁移兼容测试（rebased 后）**：
  - `node --import tsx --test --test-concurrency=1 test/acx-run-td-02-task-definition.test.mjs test/p17-rit-migration.test.mjs test/gapc-p0-03-listing-authority.test.mjs test/gapc-p0-02-role-package-authority.test.mjs test/asset-v2-migration.test.mjs test/legacy-asset-version-map.test.mjs test/role-assignment-tenant.test.mjs test/s3-s6-migrations.test.mjs` → **51/51 pass, 0 fail**（p17 在 v59 后应用含 v78/v79/v80 的全部迁移通过；P0-03 v79 顺序断言 `migrations[v79Index-1] === v78` 通过）。
- **TD-02 专项 / TaskRun / Lease / context 回归（rebased 后）**：
  - 19 个引用 task-runs 的 governance 测试 + `automation-dispatch.test.mjs` → **194/194 pass, 0 fail**
  - context 相关 7 文件（`context-delivery`、`context-composition`、`p1-context-provider`、`p1-context-acl-merge`、`p1-context-forge-adapter`、`p1-10-manifest-wiring`、`p1-12-node-tasks`）→ **50/50 pass, 0 fail**
  - `npm run test:runtime` → **通过**（`Runtime regression suites passed`；chain-smoke 39/0、fleet-smoke 19/0、context-studio/asset/domain smokes 通过）
  - `npm run test:ui` → **通过**（`UI fixture ready: taskRun=run...`；`Hermetic UI regression suites passed`，context snapshot UI 检查无 runtime error）
- **构建/检查**：`npm run build`（tsc）通过；`git diff --check` 通过（exit 0）。
- **未覆盖**：完整 `test/*.test.mjs` 本机 Windows 仍受无 Docker daemon（既有 ACX-A Docker postgres:16 测试）与高并发 embedded PG 超时限制；外部 PG16/跨平台 QA（CI Ubuntu）仍待 CI 结果；PR #126 不合并、不碰生产。

## 9. B 线复核条件 C1–C4 落实（PR #126，2026-12-16 追加）

依据协调消息转达的 B 线复核条件（`docs/ops/acx-run-td-02-b-review-20261215.md`，34514da）：

- **C1（Policy 快照）落实（选方案②）**：`governance/src/task-definition.ts` 的 `policy_snapshot` 在保留 `rolePackageId/roleId/policies/policyDigest`（`role_package.policies` 现有形状）基础上，新增只读引用：
  - `bPolicySnapshot`：来自 B PDP `loadPolicySnapshot`（只读调用，不改 `pdp.ts`）——`source='pdp.loadPolicySnapshot'`、`policyVersion`（`pol_<16hex>`）、`policyDigest`（sha256，覆盖内建基线行 + DB `policy` 行）、`policyIds`（`builtin:<subject>:<action>:<resource>` 合成 id + `policy:<id>`）、`builtinPolicyCount`、`databasePolicyCount`；
  - `actionRegistry`：来自 B 的 `action-registry.data.ts` / `action-registry.ts` 只读引用——`source='action-registry'`、`registryId`、`schemaVersion`、`status`、`aliasVersion`、`digest`（对 `ACTION_REGISTRY_DATA` 的 canonical digest）、`actions`（canonical 动作名排序数组，去重）；
  - `snapshotRole='READ_ONLY_POLICY_SNAPSHOT_NOT_A_DECISION'`，显式声明**策略/授权快照不是 Decision，不含 `decisionId`/`effect`**；每次受保护调用仍必须由 B PDP/PEP 产生新的 Decision（obligations 由该 Decision 给出）。
  - 未修改 `pdp.ts`/`route-security.ts`/`pep.ts`/`session-api.ts`，未写 `policy`/`authorization_decisions` 表；TD 专项测试已断言上述字段、`bPolicySnapshot.policyIds` 含 DB `policy:<id>` 与 builtin 合成 id、`actionRegistry.actions` 为排序去重且含 `run.tool.invoke`/`mkt.session.read`，且快照无 `decisionId`/`effect`。
  - `docs/contracts/task-definition.md` 与 `design.md` 已写入字段清单与“不是 Decision”声明。
- **C2（P0-06 后 grantSnapshot）**：`docs/contracts/task-definition.md` 与 `design.md` 已明确：当前基线（P0-06 未合入）`authorization_snapshot.grantSnapshot=null` 允许；P0-06 合入后若 Assignment 有 `grant_id`，装配要求 `grantSnapshot` 非空且完整（`grant_id/grant_revision_at_create/grant_epoch_at_create/release_id/release_content_digest/tenant_id/subject_type/subject_id/subject_digest/scope_digest`）且与租户/Release/digest 一致，缺失/不完整/不符分别以 `TASK_DEFINITION_AUTHORIZATION_SNAPSHOT_INCOMPLETE`/`MISMATCH` 失败关闭、不得静默 `null`；旧无 `grant_id` 行由 P0-06 新路径拒绝（`ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`）。实现位于 `task-definition.ts::grantSnapshotOf`（有 `grant_id` 即强校验，无则仅在当前基线返回 null）。
- **C3（迁移顺序与 P0-06 编号）**：rebased 到含 v79 的 e07f6ed 后，`migrations.mjs` 为 **v78（P0-02）→ v79（P0-03）→ v80（TD-02）**，无空号/重复/乱序；`design.md` / `docs/contracts/task-definition.md` 中 P0-06 迁移号已改为 **v81 expand / v82 swap**（AC-M3 契约正文由另一 docs PR 同步）。TD 测试新增 registry 顺序/唯一性/v72–v80 连续检查及 v79 列 `market_listing_revision.authority_reconciled` 共存断言。
- **C4（测试与 PG16 明示）**：本轮最终代码验证：
  - TD-02 专项 `test/acx-run-td-02-task-definition.test.mjs` → **9/9 pass, 0 fail**
  - 11 个 TaskRun/Lease 测试 + `p17-rit-migration` + context 相关 7 文件（`context-delivery`、`context-composition`、`p1-context-provider`、`p1-context-acl-merge`、`p1-context-forge-adapter`、`p1-10-manifest-wiring`、`p1-12-node-tasks`）→ **170/170 pass, 0 fail**
  - `npm run test:runtime` → 通过（chain-smoke 39/0、fleet-smoke 19/0、其余 smoke 通过）
  - `npm run test:ui` → 通过（UI fixture + 浏览器回归含上下文快照）
  - `npm run build`（tsc）与 `git diff --check` → 通过
  - 外部 PG16 实跑：**NOT RUN**（本机无 PG16/可用 Docker daemon；CI Ubuntu 走 embedded；`ACX_RUN_TD_02_PG_URL` 入口保留）
  - CI 全绿：待本次 push 后 GitHub Actions regression 结果（不合并、不碰生产）。

## 10. 第二次 rebase 到 aa757e6（含 P0-04 / contract v81/v82 / PR #127/#128，2026-12-16 追加）

- 主线：`origin/feat/eaagp001-ontology-skill` @ `aa757e6`（PR #128 GAPC-P0-04、PR #127 contract v81/v82 已合入）。
- 操作：`git fetch origin` 后 `git rebase origin/feat/eaagp001-ontology-skill`（无冲突）；4 个本卡提交全部重放到 aa757e6 之上。
- **P0-04 过时断言修复**（`governance/test/gapc-p0-04-grant-authority.test.mjs`，CI 真实失败点）：
  - 原因：原测试硬编码 `assert.equal(migrations.at(-1), 'migration-v79-market-listing-authority-reconciled.sql')`，在 v80（TD-02）追加后失败（expected v79, actual v80）。
  - 修复：改为面向未来且保留原意——`migrations.includes(v79)` 为真；`migrations.includes('migration-v81-market-grant-authority.sql')` 为假；既有 `migration-v31-market-grant.sql` 仍在；新增断言 migrations 中不存在匹配 `/p0[-_]?04|grant[-_]?authority|grant[-_]?pin/i` 的 P0-04/grant-authority 专属新迁移（v31 既有除外）。其余断言（grant 模块无 `准入`、无 `consumable:` 等）未删除/未放宽。
- 本轮验证结果：
  - `gapc-p0-04-grant-authority` + `gapc-p0-03-listing-authority` + `market-grant` + `acx-run-td-02-task-definition` + `p17-rit-migration` + `gapc-p0-02-role-package-authority` + `p1-mkt-application` + `p1-mkt-subscription` → **73/73 pass, 0 fail**
  - 11 个 TaskRun/Lease 测试 + `automation-dispatch` + 7 个 context 相关文件 → **204/204 pass, 0 fail**
  - `npm run build`（tsc）与 `git diff --check` → 通过
  - 外部 PG16 实跑：**NOT RUN**（本机无 PG16/可用 Docker daemon；CI Ubuntu 走 embedded；`ACX_RUN_TD_02_PG_URL` 入口保留）
  - CI 全绿：待本次 push 后 GitHub Actions regression 结果（不合并、不碰生产）。
