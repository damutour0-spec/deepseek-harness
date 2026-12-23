# P0-06 v81/v82 生产受控部署门禁计划（2026-12-23）

> **状态：PREPARED / NOT RUN（计划草稿，供 Owner 批准）**
> 本文件只做只读事实盘点、门禁清单、回滚/验证计划与 Owner 决策项；**未执行任何生产部署、备份、恢复、迁移、配置修改或生产命令；生产验证/部署 NOT RUN**。不构成部署完成、不构成生产准入、不构成 M3 门禁 PASS。
> 起草：A/C（docs-only）；关联：Owner item 171（v81/v82 合入 mainline）、P0-06（GAPC-P0-06）、P0-07 RUN、B 线受控窗口请求。
> 生产基线证据：[`c-a-epoch-deploy-20261223.md`](c-a-epoch-deploy-20261223.md)、[`admission-remaining-after-ca-20261223.md`](admission-remaining-after-ca-20261223.md)、[`r4-isolated-restore-20261221.md`](r4-isolated-restore-20261221.md)、[`b-line-progress-20261223.md`](b-line-progress-20261223.md)、[`p0-07-b-pr-window-20261223.md`](p0-07-b-pr-window-20261223.md)；契约：[`gapc-p0-06-assignment-grant-snapshot.md`](../contracts/gapc-p0-06-assignment-grant-snapshot.md)、[`gapc-p0-05-decision-grant-authority.md`](../contracts/gapc-p0-05-decision-grant-authority.md)、[`gapc-p0-07-run-revocation.md`](../contracts/gapc-p0-07-run-revocation.md)、[`task-definition.md`](../contracts/task-definition.md)。

## 0. 关键结论与必须先看的更正

1. **生产 → mainline 是重大跨版本升级，不是 hotfix**：生产镜像 `eb1681d1…` 来自 `0235596` + epoch hotfix（`dd0dcc9`，仅 `session-store.ts` +12 行）；mainline 候选 `555bcad`（含 `af8459b`）相对 `0235596` 有 **576 个提交、1051 个文件变更**（`+155290 / -2808`，含大量测试/文档），且含 P0-05/P0-06/P0-07 RUN、TD-02、RS-4、P11、GAPA 等多个行为变更。**不能当 hotfix 仅回退镜像**。
2. **重要事实更正（与任务/常见口径「70 → v82 跨 12 个迁移」不一致）**：只读核对仓库真实 `governance/db/migrations.mjs`：
   - 生产镜像的基线 `0235596` 的迁移清单长度 = **70**，最后一项是 **`migration-v64-p1-tenant-config.sql`**（`0235596` 树内没有 v65–v70 文件）；
   - mainline `555bcad`/`af8459b` 的迁移清单长度 = **88**，旧 70 项是严格前缀，新增 **18** 项 = **v65–v70（6 项）+ v71–v82（12 项）**；
   - 因此本次受控升级实际是：**账本 70 → 88 条、最新迁移 v82、待应用 18 个文件（v65–v82）**；容器入口 `migrate-and-start.mjs` 会按清单一次性补齐全部未应用项，无法只挑 v81/v82；
   - 健康门与日志期望应为：`[migrate] 完成 applied=18 skipped=70 total=88`、`schema_migrations` **70 → 88**、最大文件名 `migration-v82-runtime-assignment-grant-unique.sql`（若目标提交比 `555bcad` 更新，必须重新核对清单与计数）；
   - **Owner 批准范围必须显式覆盖 v65–v82（18 个迁移），或明确另择不含 v65–v70 的发布源；仅批 v81/v82（12 项）不足以授权此次部署。**
3. **回滚 = 新镜像回退 + DB 恢复部署前全库 dump**：v65–v82 修改 schema/约束/数据（尤其 v82 DROP 旧唯一约束 + 新建唯一索引、v68 现有行补 `'default'`），且迁移器按文件逐个事务提交、失败时先前文件不回滚，**仅换回旧镜像会在 schema/约束不一致或旧代码假设失效时出问题**；详见 §2.6。
4. **旧数据兼容是硬门禁**：生产存在旧 `runtime_assignments` 行（无 `grant_id` 快照）与旧 `task_run` 行（无 `task_definition_version_id`）。新代码对旧 Assignment 的 heartbeat/新建/调度路径会失败关闭（`409 ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`），旧 TaskRun 的 `dispatch`/`start` 失败关闭（`TASK_DEFINITION_NOT_ASSEMBLED`），新 TaskRun 创建要求 `taskDefinitionVersionId`（TD-02）。部署前必须在生产只读盘点这些行与节点状态（§2.3），并由 Owner 接受或另作安排。
5. **建议分阶段**：window1 只部署含 v82 的 mainline governance 镜像，验证 migration/health/C-A 只读冒烟/核心只读；**不得与 MARKET_*/C-A 写窗口同开**；不改任何生产开关/env；不部署 console dist、不升级 node-agent 包；PR-B/PR-C 尚未完成/合入，不在本次发布源内。
6. **本计划未执行任何生产备份/部署/验证**；下文命令/SQL 均为计划草稿（只读核对用于开窗前，写操作须 Owner 批准后在窗口内由指定操作人执行）。

## 1. 事实盘点（只读仓库 + 既有在档证据）

### 1.1 生产当前状态（来自在档证据，非本会话连接生产）

| 项 | 当前事实 | 证据来源 |
|---|---|---|
| 运行镜像 | `deploy-governance:ca-epoch-20261223` → `sha256:eb1681d18404549bf646d4baf962947372e0acb31d45dd39af5d03d613f80de4`；来源 `dd0dcc9`（父 `0235596`，仅 `session-store.ts` +12 行） | `c-a-epoch-deploy-20261223.md`、`git diff --stat 0235596..dd0dcc9` |
| migrations | **70**（`schema_migrations` 70 行；对应 `0235596` 清单，末项 `migration-v64-p1-tenant-config.sql`） | `c-a-epoch-deploy-20261223.md`、`b-1-deploy-package.md`、`git show 0235596:governance/db/migrations.mjs` |
| 旧镜像 rollback tag | `deploy-governance:rollback-a038-20261223` → `sha256:a038a1f5…`（B-1 旧镜像；保留） | `c-a-epoch-deploy-20261223.md` |
| 部署前 DB dump（CA 窗口） | `/opt/eaagp/evidence/CA-EPOCH-20261223/pre-governance.dump`，31,490,544 B，sha `c58944e7…6b99` | `c-a-epoch-deploy-20261223.md` |
| `.env.prod` | 部署前 `/opt/eaagp/evidence/CA-EPOCH-20261223/env.prod.before`，sha `b64e2353…b688`；当前 `.env.prod` 已恢复并保持；`RUNTIME_IDENTITY_MODE=enforce`，无 `AUTHZ_PEP_MODE`，无 `MARKET_*` | `c-a-epoch-deploy-20261223.md`、`c-a-market-window-20261221.md`、`b-1-deploy-package.md` |
| policy | 既有 `policy#13` 基线 + C-A 补的 **id20 `mkt.session.ready` / id21 `mkt.session.heartbeat` / id22 `qms.tool.invoke`**（均 allow、已审计、保留） | `admission-remaining-after-ca-20261223.md`、`c-a-execution-evidence-20261222.md`、`c-a-epoch-deploy-20261223.md` |
| 容器/env 健康 | `AUTH_DISABLED=false`；`AUTHZ_PEP_MODE` unset（有效 shadow）；`MARKET_*` unset；`RUNTIME_IDENTITY_MODE=enforce`；healthz 200；5xx 0 | `c-a-epoch-deploy-20261223.md`、`c-a-execution-evidence-20261222.md` |
| 节点 | `node.win.1` 在线、epoch=2、心跳正常（C-A 回归时）；节点包/配置未随本次治理面镜像变更 | `c-a-epoch-deploy-20261223.md`、`b-line-progress-20261223.md` |
| 既有数据风险线索 | 生产仍有旧测试 Assignment（如 `asg.e3.001`/`asg.e37.001`/`asg.p07.e2e1`/`asg.1795750681335`）；R4 12-21 快照 `task_run=42` 行、`schema_migrations=70` | `2026-11-27-mkt-listing-window.md`、`c-a-execution-evidence-20261222.md`、`r4-isolated-restore-20261221.md` |

> 注：以上为在档事实，**本计划未重新连接生产核对**；开窗前必须由 Ops 只读复核（§2.3）。

### 1.2 mainline 目标

| 项 | 事实 |
|---|---|
| 候选 mainline tip（本地仓库） | `555bcad`（`docs(ops): P0-07 PR-B interim 与联合 LAB/PR-C 窗口计划`），其父/核心为 `af8459b`（PR #147 merge）；`555bcad` 相对 `af8459b` 仅新增 1 个 docs 文件 |
| 远端 mainline 最新（核对时） | `origin/feat/eaagp001-ontology-skill` = `a2e572c`（仅 1 个 docs 提交：`docs/ops: A/C 确认 B→RUN helper 条件与 12-24 联合 LAB 窗口`，只改 `p0-07-b-pr-window-20261223.md`；`governance/` 与迁移清单与 `555bcad` 完全相同）。**Owner 可 pin `a2e572c`/`555bcad`/`af8459b` 或批准时的最新 mainline；pin 时须重新核对迁移清单仍为 88 项/待应用 18 项** |
| 已合入 mainline 的关键 PR | P0-05 #143（`6c3b955`/`3d02647`）、P0-06 #146（`9ca4d60`/`9959a03`/`9587be0`）、P0-07 RUN #147（`d9ed696`/`46b25d5`/`af8459b`）、TD-02 #126、P0-01 #72、P0-02 #119、P0-03 #125、P0-04 #128、RS-4 #132、P11 #140/#144/#145、item 100/101/102/105/111/137/138/158/159/160/165 等 |
| 迁移清单 | 88 项，末项 `migration-v82-runtime-assignment-grant-unique.sql`（待应用 18 项见 §1.3） |
| 未包含在发布源中的工作 | P0-07 PR-B（`feat/gapc-p0-07-b-session-api-20261223`，agent-9 进行中，文档称当日/12-24 上午目标）；PR-C（联合 LAB 后才启动）；v83 未占用 |
| 发布源要求 | 必须 **pin 精确提交**（建议 `555bcad` 或 Owner 指定的 `af8459b` 或更新），以 `git archive <commit> governance` 净源构建；构建时记录 archive sha256、tree、镜像 ID/digest；不得用工作区构建、不得覆盖 `eb1681d…` 与 `rollback-a038-20261223` tag |

### 1.3 待应用迁移清单（实际 18 项：v65–v82）

> 说明：下表的「不可逆/回滚」均指迁移文件自身是否有数据破坏或难以仅靠新镜像回退恢复的变更；**统一回滚方案仍是 DB dump 恢复**（§2.6）。迁移器 `governance/scripts/migrate-up.mjs`：按 `migrations.mjs` 顺序、每个文件一个事务、应用前 `ensureEaagpAppRole`（仅 v72/v75/v77 前，若 `eaagp_app` 不存在则 `CREATE ROLE eaagp_app NOLOGIN`）、`schema_migrations` 记文件名为幂等键、全程持有 advisory lock `101031`、失败即 `ROLLBACK` 并退出（已提交的前序文件不回滚，容器不启动）。
>
> **预期计数（生产 70 + 本 18 项）**：`applied=18 skipped=70 total=88`；`schema_migrations` **70 → 88**，末项 v82。

#### 1.3.1 补充待应用项 v65–v70（任务前提遗漏，必须纳入批准范围）

| 迁移文件 | 作用 | 不可逆/变更点 | 数据依赖与兼容 |
|---|---|---|---|
| `migration-v65-task-run-artifact.sql` | 新建 `task_run_artifact`、`task_run_source_grant` 表与索引（U-11） | expand-only；建表/索引；无 UPDATE/DELETE 历史行 | 依赖 `task_run`（v31 起）；无数据写入；可重放 |
| `migration-v66-sec-approval-consumption.sql` | `approvals` 新增 5 个可空 `consumed_*` 列 + 消费目标 CHECK（NOT VALID → VALIDATE）+ 部分索引（GAPA-R1-04） | expand；`VALIDATE CONSTRAINT` 会扫描既有 `approvals` 行 | 依赖 `approvals`（v31）；要求既有行满足新 CHECK（全 NULL 或目标字段齐全）；若历史行违反则迁移失败并回滚本文件 |
| `migration-v67-package-release-approval-consumption.sql` | `approvals.consumed_package_release_id` + 替换 v66 CHECK，使资产/发布消费目标互斥（NOT VALID → VALIDATE） | expand；同样 VALIDATE 既有行；替换约束名 `approvals_consumption_target_chk` | 依赖 v66（先 v66 后 v67）；既有行需满足互斥约束 |
| `migration-v68-modeling-session-tenant.sql` | `modeling_sessions.tenant_id TEXT NOT NULL DEFAULT 'default'` + 索引（GAPA-M1-6.2） | 加列带默认值：既有行在加列时获得 `'default'`（PG 常量默认）；文件注释给出 drop col/index 回滚 | 依赖 `modeling_sessions`（v31-domain-studios）；不回填其他值、不改历史业务事实 |
| `migration-v69-package-release-approval-kind.sql` | 放宽 `approvals` 的 `approval_type` / `subject_type` CHECK，加入 `package-release-approve` / `PACKAGE_RELEASE`（NOT VALID → VALIDATE） | expand；VALIDATE 既有行；新增 kind 值不删除 | 依赖 `approvals`；旧历史值保留；既有行需满足新旧并集 CHECK |
| `migration-v70-legacy-asset-version-map.sql` | 新建 append-only `legacy_asset_version_map` 表、当前视图与索引（GAPA-R2-01） | expand-only、append-only；不改 `asset`/`asset_definition`/`asset_version` | 依赖既有资产表（读侧映射）；无数据回填；可重放 |

#### 1.3.2 v71–v82 迁移清单

| 迁移文件 | 作用 | 不可逆/变更点 | 数据依赖与兼容 |
|---|---|---|---|
| `migration-v71-acx-a-type-schema-seed.sql` | 种子：`asset_type.code='schema'`（`eaagp.schema/v1`）+ `asset_type_schema` 骨架（ACX-A-TYPE-SCHEMA.SEED） | 纯 INSERT `ON CONFLICT DO NOTHING`；不 UPDATE/DELETE；幂等；不删除已有种子（回滚注释仅在隔离环境无依赖时 DELETE 两行） | 依赖 `asset_type`/`asset_type_schema`（v53/v58 起）；无业务数据写入；`manifest_type=NULL` |
| `migration-v72-asset-version-content-revoke.sql` | 为 `eaagp_app` 授全表基础权限，再收回 `asset_version` 内容列 UPDATE 与整表 DELETE，仅授回投影列 UPDATE（GAPA-R2-02.DB-IMMUTABLE） | 权限 GRANT/REVOKE（不改数据/不 DROP）；**重放顺序敏感**：单独在 v75 之后重放 v72 会把审计表 UPDATE/DELETE 重新授回 | 角色由迁移器 `ensureEaagpAppRole` 保证（NOLOGIN，无口令）；运行时仍以 `mfg` 连接，本窗口不切 `eaagp_app` |
| `migration-v73-outbox-delivery.sql` | 新建 `outbox_deliveries`（消费回执/inbox）+ `outbox_events` 索引（GAPA-R3-01.DELIVER） | expand-only；建表/索引；无数据改写；可重放 | 依赖 `outbox_events`（v31）；新投递进程默认关闭（`OUTBOX_DELIVERY_ENABLED` 未设） |
| `migration-v74-artifact-release-pointer.sql` | 新建 `artifact_release_pointer` 表 + 幂等/对象 URI 唯一索引与 CHECK（ACX-A-REL-03） | expand-only；建表/索引；无数据写入；可重放 | 新表，无历史行依赖；不含对象字节；不表示运行时已消费 |
| `migration-v75-audit-append-only-revoke.sql` | 收回 `eaagp_app` 对 26 张审计/追加事实表的 UPDATE/DELETE/TRUNCATE，保留 SELECT/INSERT（AC-M2 item 110） | 权限 REVOKE（不改数据）；幂等；须在 v72 之后执行 | 依赖 `eaagp_app` 角色与各表存在（v32–v73）；不约束表所有者 `mfg`/superuser |
| `migration-v76-asset-version-draft-revision.sql` | `asset_version.draft_revision` 可空列（item 127） | expand-only；ADD COLUMN IF NOT EXISTS；不回填历史行 | 依赖 `asset_version`（v31）；只在 INSERT 写入；v72 未授予该列 UPDATE |
| `migration-v77-skill-content-digest-revoke.sql` | 收回 `eaagp_app` 对 `skill` 表的 UPDATE 与 `content_digest` 列级 UPDATE，仅授回其他列 UPDATE（item 125） | 权限 REVOKE/GRANT（不改数据）；幂等；必须在 v72 之后执行 | 依赖 `eaagp_app` 角色、`skill` 表（schema/v31-skill-manifest）；不改 `framework` 等历史行 |
| `migration-v78-role-package-authority-manifest.sql` | `role_package.dependency_manifest JSONB` 可空列（GAPC-P0-02） | expand-only；不回填、不重算摘要 | 旧 RolePackage 行保持 NULL；**NULL 不等于已对账**，新 Listing 不得将其当对账通过；可重放 |
| `migration-v79-market-listing-authority-reconciled.sql` | `market_listing_revision.authority_reconciled BOOLEAN NOT NULL DEFAULT false`（GAPC-P0-03） | expand-only；既有行取默认 `false`（不回填 `true`）；无 UPDATE | 依赖 `market_listing_revision`（v31-market-listing）；只有对账通过的新提交路径显式写 `true` |
| `migration-v80-task-definition.sql` | 新建 `task_definition` / `task_definition_version`（多 FK/CHECK/索引）；`task_run` 新增 7 个可空固定事实列 + 索引（ACX-RUN-TD-02） | expand-only；旧 `task_run` 行保持 NULL、不回填；新 TaskRun/dispatch/start 缺装配时失败关闭 | 依赖 `role_definition`、`package_release`、`build_artifact`、`runtime_assignments`、`runtime_instance`、`task_run`；可重放（IF NOT EXISTS） |
| `migration-v81-runtime-assignment-grant-snapshot.sql` | **expand-only**：`runtime_assignments` 新增 12 个可空列（10 个创建时授权快照列：`grant_id`、`grant_revision_at_create`、`grant_epoch_at_create`、`release_id`、`release_content_digest`、`tenant_id`、`subject_type`、`subject_id`、`subject_digest`、`scope_digest`；2 个观察投影列：`observed_grant_status`、`observed_grant_epoch`）+ 索引 `idx_runtime_assignments_grant_state(grant_id, state)`（GAPC-P0-06） | **不可逆性：低（expand）**；无 UPDATE/INSERT/DELETE、不回填、不删旧行、不猜 `grant_id`/revision/epoch/digest；旧行快照列保持 **NULL** | 依赖 `runtime_assignments`（v31-detailed）；旧无 `grant_id` 行在新 TaskRun/调度/TD-02/心跳路径失败关闭 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`（不把旧行当已授权）；可重放 |
| `migration-v82-runtime-assignment-grant-unique.sql` | **swap**：`DROP CONSTRAINT IF EXISTS runtime_assignments_runtime_instance_id_role_id_key`（旧 `UNIQUE (runtime_instance_id, role_id)`，来自 `migration-v31-detailed.sql` 内联 UNIQUE 的标准 PG 名）；`CREATE UNIQUE INDEX IF NOT EXISTS runtime_assignments_instance_grant_subject_uq ON runtime_assignments (runtime_instance_id, grant_id, subject_id)`（GAPC-P0-06） | **不可逆性：中（约束替换）**：旧唯一约束被删除；新唯一索引创建；不删除行、不回填；与新的 `ON CONFLICT (runtime_instance_id, grant_id, subject_id)` 写路径同一发布序列 | 旧行 `grant_id`/`subject_id` 均为 NULL，PG 唯一索引默认 `NULLS DISTINCT`，旧行不互斥；**开窗前必须核对生产 `pg_constraint` 中旧约束名确为上述名称**（否则 DROP IF EXISTS 静默不删，旧唯一约束残留会阻止同实例同 role 的多 Grant/多主体行）；有 `grant_id` 的新行由同一 `(runtime_instance_id, grant_id, subject_id)` 唯一索引保护 |

### 1.4 mainline 相对 `0235596` 的非迁移代码/配置变化（按功能）

> 规模：`git diff --stat 0235596..555bcad` = **1051 文件，+155,290 / -2,808**；其中 `governance/src` 105 文件、`governance/test` 155、`governance/db` 19、`console` 23、`node-agent` 14。以下为部署相关的行为/路由/权限变化摘要（完整清单见各 PR 与契约）。

| 领域 | 变化 | 对生产部署的影响 |
|---|---|---|
| P0-05（#143，`6c3b955`） | PDP 决策带 `grantId` 时先只读权威 `market_grant` 行并评估 ACTIVE/REVOKED/EXPIRED/期限/租户；失效产生新 DENY（`pol.grant.*`、`consumerGuidance`）；Decision 证据写入 `authorization_decisions.environment` 固定顶层键（`grantId`/`revocationEpoch`/`grantStatus`/`policyId`/`pdpDecisionId`）；新增 `grant-authority.ts`、`decision-policy-snapshot.ts`、缓存键 v2/`observeGrant`/`invalidateGrant`；接线 ERP/QMS 工具门、ERP 写门、route PEP（可选 `grantIdOf`）、`runtime-resolve`、`context-access`、E-01 证据 | 无需迁移；**工具门/受保护调用在 Grant 失效时失败关闭**（即使 `AUTHZ_PEP_MODE` 仍 unset）；旧 ALLOW 不重放；不写 `market_grant`/session/lease |
| P0-06（#146，`9ca4d60`+`9959a03`） | Assignment 创建时固定 Grant 快照（T0）；心跳观测投影/READY 条件；TD-02 `authorization_snapshot.grantSnapshot` 强制非空完整；TaskRun create/dispatch/start 当次回读权威 Grant（`ASSERT` 失败关闭）；`DRAINING` 投影；v81/v82 | **旧无 `grant_id` 的 `runtime_assignments` 行被拒绝**（heartbeat 409；create/dispatch/TD-02 409 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`）；新 Assignment 创建必须带 `grantId` 且满足 Grant/Release/主体/范围校验；生产旧 Assignment 不会自动回填 |
| P0-07 RUN（#147，`d9ed696`+`46b25d5`） | Assignment DRAINING 触发矩阵（心跳/fleet 报告/outbox 对账/派发前）；受影响 Grant 的 TaskRun create/dispatch/start 与自动化派发拒绝（0 新行）；新增 `POST /api/v1/task-runs/:id/authorization-decision` 与 `task-run-revocation.ts` 消费**新 DENY Decision**（按 `pol.grant.*` 执行 STOP/DENY_ONLY；只改允许的投影/状态；不写 session/lease/grant）；复用既有 Lease 门禁 | 无新迁移；**PR-B/PR-C 未合入**：`session-api.ts` 消费 Decision 终止会话/释放 Lease 与 C 移除旧级联不在本次；RUN 收尾由调用方提交 Decision ID 触发；旧历史 TaskRun/Release/Digest 不改写 |
| TD-02（#126，`6294be4` 等） | 新增 `/api/v1/task-definitions` 系列（创建/新版本/装配/读取）；`task_run` 固定 Task Definition 事实；**`POST /api/v1/task-runs` 新增必填 `taskDefinitionVersionId`**；`dispatch`/`start` 校验装配快照；旧 `task_run` 行（NULL）`dispatch`/`start` 失败关闭 `TASK_DEFINITION_NOT_ASSEMBLED` | **API 破坏性变化**：新 TaskRun 不能沿用旧请求体；旧 `task_run`（12-21 快照 42 行）历史只读保留，但不再可调度/启动；需在开窗前确认生产无依赖旧 TaskRun 调度的业务流程 |
| P0-01/02/03/04（#72/#119/#125/#128） | Release/RolePackage/Listing/Grant 权威回读与对账：RolePackage `dependency_manifest` 钉住、Listing `authority_reconciled`、新 Grant 钉住前回读对账 Release、新 RolePackage 经 A Release 读模型钉住本体闭包 | 新 Listing/Grant/RolePackage 路径更严格；旧行 NULL/`false` 不被当作已对账；无额外迁移（v78/v79 已在待应用清单） |
| RS-4（#132，`7e8d5bd`） | 闭包解析与 consume 许可分离：`resolveRoleClosure` 只解析闭包，`ast.version.consume` 由 SEC PEP/PDP 逐根求值并落 Decision；缺 obligations/自报 Principal 等前置拒绝；跨租户 consume 拒绝 | 影响授权 consume/read 行为；测试覆盖，未见新增迁移；B 线复核已合 |
| P11（#144/#145/#140 等） | `human list/manifest` 走 PDP + 租户成员；attestation health DTO（Session/Observability `attestation` 嵌套）；console UI-A/UI-B 消费字段与夹具 | governance 侧路由/权限行为变化（human 访问 `/api/v1/market/sessions` 等需 PDP PERMIT + 租户成员）；**console dist 不随 governance 镜像更新**（Caddy 挂载 host 静态），本次不部署 console |
| item 105/111/165/100/101/102/126/127/137 等 | staging GC（默认 dry-run、独立路径/审计）；outbox 投递进程（`OUTBOX_DELIVERY_ENABLED` 未设则关闭）；并发发布审计重试修复；迁移尾部健壮性/嵌入式 PG/启动韧性/知识缺字段错误投影/技能夹具/PG16 pin 等 | 新增可选 env 均默认安全/关闭（见 §1.5）；其余为修复/测试/工具链，不要求生产改配置 |
| 路由/入口 | `governance/src/index.ts` 新增 task-run-artifact 路由与条件 outbox 投递启动；P0-05 接线工具门/路由 PEP/证据字段；P11 human 读路径 PDP 化；TD-02/P0-07 新路由 | 启动断言/全局身份门保持（`assertProductionConfig` 不变：`DEPLOYMENT_ENV=production`、禁止 `AUTH_DISABLED=true`、要求 TLS/JWT/企微配置）；新路由随镜像生效 |

### 1.5 环境变量/开关变化与要求

- **无必需新增 env**：`deploy/docker-compose.prod.yml`、`governance/Dockerfile`、`governance/package.json`、`governance/.env.example` 在 `0235596..af8459b` 无变更；`AUTHZ_PEP_MODE`、`RUNTIME_IDENTITY_MODE`、`MARKET_*`、`KNOWLEDGE_RELEVANCE_*` 的解析语义未见要求变更。
- **mainline 新增的 env 引用（均为可选，默认不改变生产）**：`OUTBOX_DELIVERY_ENABLED`（仅显式 `true` 才启动 outbox 投递进程；默认关闭）、`STAGING_GC_ACTOR`（仅 staging GC 审计 actor 名，默认 `system:staging-gc`）、`STORAGE_DIR`（对象存储根目录，默认 `<cwd>/storage` 不变）。**本窗口不设置这些变量**。
- **生产必须保持不变的开关（不得在本次窗口修改）**：

| 开关 | 生产当前 | 本次目标 | 说明 |
|---|---|---|---|
| `AUTH_DISABLED` | `false` | `false` | 生产禁止 true（启动断言） |
| `AUTHZ_PEP_MODE` | unset（有效 shadow） | **unset** | 不得启用 `enforce`；B-1/P0-05 等仍需独立审批与前置 |
| `MARKET_LISTING_ENABLED` | unset | unset | Listing 写口保持 fail-closed |
| `MARKET_GRANT_ENABLED` | unset | unset | Grant/Application 写口保持 fail-closed（G-F1/G-F2） |
| `MARKET_APPLICATION_ENABLED` | unset | unset | 不开申请写口 |
| `MARKET_SUBSCRIPTION_REQUIRED` | unset | unset | 默认 false；不启用订阅强制门 |
| `RUNTIME_IDENTITY_MODE` | `enforce` | `enforce` | 保持 C1 enforce，不改 |
| `OUTBOX_DELIVERY_ENABLED` | unset | unset | 不启动第二投递进程，避免与既有 relay 重复通知 |
| `STAGING_GC_ACTOR` / `STORAGE_DIR` | unset | unset | 不启用新 GC/存储变更 |
| `AUTHZ_DECISION_CACHE_MODE` | unset（默认 `on`） | 不变 | 代码默认 `on`（TTL 5s/上限 30s）；P0-05 已让 Grant 失效判定先于缓存；本窗口不改 |

### 1.6 部署形态（本次窗口范围）

- 仅重建/切换 `governance` 容器：沿用现有 compose + override（`image: <new tag>`），Caddy、postgres、nats、node-agent、console 静态、ERP/QMS/RAGFlow 外部依赖不动。
- 构建方式沿用既有受控流程：`git archive <pinned commit> governance` → 新目录 → `docker build -t deploy-governance:p0-06-<shortsha>-20261223`；不 `docker push`（除非 Owner 另行批准），不覆盖已有 tag。
- 数据库迁移随容器入口 `scripts/migrate-and-start.mjs` 自动执行（先迁移、成功后才 `dist/index.js` 启动）；迁移失败则容器退出、服务不可用，需按 §2.6 处理。

## 2. Go/No-Go 门禁清单

> 全部未勾选项默认 **No-Go**；任何一项未满足不得开窗。窗口内只允许计划内操作；出现偏差即停（S0）。

### 2.1 Owner 批准（预置条件）

- [ ] **批准范围**：明确授权生产从 `70` 迁移 (v64) 升级到 mainline `88` 迁移 / v82，覆盖 **v65–v82 共 18 个迁移**；明确不是「只批 12 个」。
- [ ] **批准发布源**：pin 精确提交（建议 `555bcad`；或 `af8459b` / 更新的 Owner 指定提交），并批准该提交对应的 `git archive` 校验值与镜像 tag；不得期间换成移动分支。
- [ ] **批准窗口与人员**：日期/时间（含时区与起止）、操作人、见证人、Owner/审批人、回滚责任人、证据目录与归档责任人。
- [ ] **批准回滚方案与 RTO**：接受「失败回退旧镜像 + DB 恢复部署前 dump」（§2.6）；接受目标 RTO 与回滚触发阈值；确认是否要求开窗前预演 DB 恢复。
- [ ] **批准范围约束**：本次不改 env/开关（尤其 `AUTHZ_PEP_MODE` 保持 unset、`MARKET_*` 保持 unset）、不部署 console/node-agent、不开 MARKET/C-A 写窗口、不做生产业务写入；窗口内除迁移/重建 governance 外无其他变更。
- [ ] **接受旧数据兼容后果**：明确接受旧 `runtime_assignments`（无快照）与新 TaskRun/TD-02 门禁在部署后失败关闭，或另行批准前置夹具/数据处置（不在本计划执行）。
- [ ] **批准备份与留存**：批准 DB 全库 dump、`.env.prod`/compose/policy/迁移账本快照的存放路径、校验与保留期限（建议至少保留至下一次稳定检查点 + 14 天，且不得在窗口内删除旧镜像 tag/dump）。

### 2.2 部署前备份（必须全部完成并校验）

| 备份项 | 内容/命令方向（窗口内执行） | 校验/留证 |
|---|---|---|
| 旧镜像 tag | 记录当前运行镜像 ID（`eb1681d18404…`）并保留既有 tag：`deploy-governance:ca-epoch-20261223`、`deploy-governance:rollback-a038-20261223`；建议额外打不可混淆的回滚 tag：`docker tag <current-image-id> deploy-governance:rollback-eb1681d-20261223` | `docker image inspect` 记录 ID/RepoDigests/Created；**不得覆盖已有 tag**；旧 tag 与新镜像 tag 均保留 |
| DB 全库 dump | 停止/静默写入口前（建议窗口开始即冻结业务写；本窗口本就无业务写计划）通过 `postgres` 容器执行 `pg_dump -Fc` 全库 Dump（沿用 R4/CA 方式；不导出/不打印口令）到新证据目录，例如 `/opt/eaagp/evidence/P0-06-V82-20261223/pre-deploy.dump` | 记录文件大小、`sha256sum`、`pg_restore -l` TOC 条数；确认 dump 可读；建议开窗前在隔离 PG 容器做一次 `pg_restore --no-owner --no-privileges --exit-on-error` 恢复校验（R4 已证明 28.7MB/26s 可行；本计划**不执行**）；记录与 `CA-EPOCH-20261223` dump 的区分 |
| 迁移账本快照 | 只读导出 `schema_migrations` 全量行（filename + applied_at）并计算排序清单 sha256；记录 `count(*)` 与 `max(filename)` | 期望 **70** 行、最大 `migration-v64-p1-tenant-config.sql`、与 `0235596` 清单一致；保存为 `pre-schema-migrations.txt` |
| `.env.prod` 指纹 | 复制 `.env.prod` 到证据目录（权限保持 600）；记录 `sha256sum`、字节数、行数、mode、`grep -c` 关键键（`AUTH_DISABLED`、`AUTHZ_PEP_MODE`、`MARKET_*`、`RUNTIME_IDENTITY_MODE`、`OUTBOX_DELIVERY_ENABLED`、`KNOWLEDGE_RELEVANCE_*`）；不打印密钥值 | 期望 sha `b64e2353…b688` 级别基线（以开窗实测为准）、`AUTHZ_PEP_MODE`=0、`MARKET_*`=0、`RUNTIME_IDENTITY_MODE`=1（enforce）；记录容器 `printenv` 只读快照（键名/值仅非敏感项） |
| compose/构建指纹 | 记录生产 compose 文件与 override 的 sha256、行数；记录旧镜像 `docker inspect` 的 env 键集合 | 与窗口内使用文件逐一比对；不得改动 compose/Caddy/其他服务 |
| policy 快照 | 只读导出 `policy` 全表（id/subject/resource/action/data_scope/effect）为 JSON/CSV 并记录 sha256；至少核对 id20/21/22 与总行数 | 期望保留 id20/21/22（内容见 §2.8）且总行数与开窗前一致；无遗漏/无新增/无修改 |
| 其他只读基线 | `node` 表（`node.win.1` 的 `revocation_epoch=2`、`status`、`last_seen`）；`runtime_assignments` 汇总（总数、`grant_id IS NULL` 数、按 state 分布）；`task_run` 汇总（总数、`task_definition_version_id IS NULL` 数、按 status 分布）；`approvals` 中 v66/v67/v69 CHECK 相关列分布；`pg_constraint` 旧唯一约束名；`pg_roles` 是否已有 `eaagp_app` 角色；PostgreSQL 版本与磁盘余量 | 作为部署后对比基线；**任何与预期不符**（例如已有 v65+ 迁移、节点 epoch≠2、policy 20/21/22 缺失、旧约束名不同、有未预期活动写）→ No-Go/先查清 |

> 证据目录建议：`/opt/eaagp/evidence/P0-06-V82-20261223/`（**尚未创建/未执行**）；保留 `00-MANIFEST`/SHA256SUMS 与大文件 dump 的分开留存说明。

### 2.3 开窗前只读预检（Pre-flight，全部 PASS 才 Go）

- [ ] **迁移基线**：`schema_migrations` = 70 行、max = `migration-v64-p1-tenant-config.sql`；不存在 v65–v82 任一文件名；`governance/db/migrations.mjs` 数组长度 = 88，旧 70 项为严格前缀，待应用 = 18（v65–v82），顺序与 §1.3 一致。
- [ ] **v82 旧约束名核对**：查询 `pg_constraint`（或 `\d runtime_assignments`）确认存在主键 `runtime_assignments_pkey` 以及旧唯一约束名 **`runtime_assignments_runtime_instance_id_role_id_key`**（定义 `UNIQUE (runtime_instance_id, role_id)`）；若名称不同，停止并重新评估 v82（`DROP CONSTRAINT IF EXISTS` 不会删除异名约束，可能留下旧唯一约束）。
- [ ] **新唯一索引前置无冲突**：`runtime_assignments` 当前无 `grant_id`/`subject_id` 非空行（v81 尚未加列，天然为空）；若存在任何手工预置/异常数据，先列出并裁定。
- [ ] **既有行盘点**：`runtime_assignments` 总数与状态、`grant_id IS NULL`（开窗后应不变）；`task_run` 总数/`task_definition_version_id IS NULL`（42 行左右，以实测为准）；确认是否有非终态 TaskRun 或活跃会话/租约依赖这些旧行。若有业务依赖，**先由 Owner 决定处置，不开窗**。
- [ ] **v66/v67/v69 数据约束预检**：只读检查 `approvals` 既有行的 `approval_type`/`subject_type`/`consumed_*` 值是否满足新 CHECK（特别是 v67 的互斥约束与 v69 的新枚举并集），避免 `VALIDATE CONSTRAINT` 失败导致迁移中止。
- [ ] **角色/权限预检**：确认生产 `mfg` 具备建角色/改表/授权权限；`eaagp_app` 角色当前是否存在（不存在则迁移器会 `CREATE ROLE eaagp_app NOLOGIN`，需确认不违反既有角色治理；运行时仍用 `mfg`，不切 `eaagp_app`）。
- [ ] **配置/开关基线**：`AUTH_DISABLED=false`；`AUTHZ_PEP_MODE` unset；`MARKET_*` unset；`RUNTIME_IDENTITY_MODE=enforce`；`.env.prod`/compose sha 与 §2.2 一致。
- [ ] **服务健康与观测基线**：healthz 200；5xx 基线（建议记录开窗前 15–30 分钟窗口）；node.win.1 在线、epoch=2、心跳间隔正常；policy 总行数/id20–22 一致；磁盘/备份空间足够（dump 约 30MB 级，但留足余量）。
- [ ] **发布源冻结与构建校验**：目标提交已 push 到远端并记录 commit/tree；`git archive <commit> governance` sha256/大小已记录；`git archive` 内容无未跟踪文件（对比 `git ls-tree -r <commit> governance` 清单）；确认发布源包含 18 项待应用迁移、`migrations.mjs` 88 项、无 PR-B/PR-C 未合入改动；构建镜像 `linux/amd64`、记录 image ID/digest 与构建目录；Dockerfile 未改、依赖未变。
- [ ] **回滚演练（建议）**：窗口前在隔离环境用本次 `pre-deploy.dump` 做一次恢复演练（走 §2.6 恢复步骤），确认恢复退出码 0、TOC/关键表行数一致、耗时；**本计划未执行该演练**；若 Owner 不要求，须在风险中记录「RTO 未经本次预演验证」。
- [ ] **窗口隔离**：确认无并行 MARKET/C-A 写窗口、无其他发布/迁移/配置变更；无长事务/备份任务占用 DB；锁定窗口内操作人与证据目录。

### 2.4 部署步骤（仅计划；NOT RUN）

1. 冻结变更/确认窗口开始；记录开始时间（UTC/CST）；留存开窗前最后一份只读基线。
2. 完成 §2.2 备份与校验（dump sha/`pg_restore -l`、env/compose/policy/迁移账本/镜像 tag 记录）。
3. 在主机从净源构建新镜像（新 tag，如 `deploy-governance:p0-06-<shortsha>-20261223`），记录镜像 ID/digest/构建来源 sha；**不覆盖** `eb1681d…` 与 `rollback-a038-20261223`。
4. 使用既有 compose + 新 override（仅替换 `governance.image`）重建 governance：`up -d --no-build --no-deps governance`；容器入口执行迁移并启动应用；观察容器日志 `[migrate]` 每文件应用记录与最终计数，不得跳过迁移日志核对。
5. 迁移失败时立即按 §2.6 处理（不继续验证、不手工改 `schema_migrations`、不删审计）。
6. 迁移与启动成功后，按 §2.8 健康门逐项核对；通过后按 §3 执行只读验证矩阵并持续观测（建议 ≥15–30 分钟）。
7. 记录结束时间、证据清单、结论与遗留项；是否关闭窗口/保留证据由 Owner 确认。

### 2.5 健康门（启动后必须全部满足）

| 项 | 期望值 | 核对方式 |
|---|---|---|
| 进程/容器 | `governance` running、`RestartCount=0`、无启动断言错误 | `docker inspect`/`docker logs` |
| health | `GET /healthz` → **200**（`{"status":"ok",...}`；经内网/既有入口） | curl/探针（只读） |
| 迁移日志 | 最终行 `[migrate] 完成 applied=18 skipped=70 total=88`（按 pin 提交核对；若目标提交更新则重新计算） | `docker logs`，逐文件应有 v65–v82 应用记录 |
| 迁移账本 | `schema_migrations` **70 → 88**行；最大文件 `migration-v82-runtime-assignment-grant-unique.sql`；v65–v82 各 1 行 | 只读 SQL |
| schema 结果 | v81 12 列存在且可空；v82 旧唯一约束已删除且新唯一索引存在；v80 表/列存在；v73/v74/v70/v65 新表存在；v78/v79/v76/v68 列存在 | 只读 SQL/`\d` |
| 5xx | 启动与观测窗口内 **5xx=0**（与开窗基线对比，排除已知探测/无影响 401） | 访问日志/指标；观测 ≥15–30 分钟 |
| `AUTH_DISABLED` | `false`（容器 env/`.env.prod` 未改） | `printenv`/sha 对比 |
| `AUTHZ_PEP_MODE` | **unset**（不得出现；有效 shadow） | `printenv`；`.env.prod` `grep -c`=0 |
| `MARKET_*` | 全部 **unset**（`MARKET_LISTING_ENABLED`/`MARKET_GRANT_ENABLED`/`MARKET_APPLICATION_ENABLED`/`MARKET_SUBSCRIPTION_REQUIRED` 等 0 项） | `printenv` 只读 |
| `RUNTIME_IDENTITY_MODE` | `enforce`（不变） | `printenv`/`.env.prod` |
| 节点 epoch | `node.win.1` `revocation_epoch=2`、在线/心跳正常（间隔与基线一致） | 只读 SQL/心跳记录 |
| policy 20/21/22 | 保留且内容不变：id20 `node.win.1 / market-session:* / mkt.session.ready / allow`；id21 `node.win.1 / market-session:* / mkt.session.heartbeat / allow`；id22 `node.win.1 / qms-tool:qms.search_quality_records / qms.tool.invoke / allow`；policy 总行数不变 | 只读 SQL/与快照 diff |
| 配置/镜像 | `.env.prod`/compose sha 与开窗前一致；运行镜像 ID = 新构建镜像（非旧 `eb1681d`）；旧 tag 仍在 | sha256/inspect |
| 数据库健康 | 无迁移失败、无长事务/锁堆积；`eaagp_app` 角色状态符合预期；无新增未授权数据写入 | 只读检查 |
| 已知启动依赖 | QMS/RAGFlow/ERP 外部配置与 SecretRef 未变；无新配置缺失错误 | 日志/既有探针 |

### 2.6 回滚方案（RTO/RPO/步骤/验证）

**原则**：因为 v65–v82 改变了 schema/约束/数据（尤其 v82 删除旧唯一约束、v68 既有行 `tenant_id` 默认值、v80 新表/列、v72/v75/v77 权限），**完整回滚 = 回退旧镜像 + 恢复部署前全库 dump**；不得只换镜像后宣称已回滚。禁止通过手工改 `schema_migrations`、删审计/历史行、drop 表或删除数据来「恢复」。

**决策矩阵**：

| 失败时点 | 状态 | 处置 |
|---|---|---|
| 迁移前/容器未启动且未应用任何新迁移（`schema_migrations` 仍 70） | 仅镜像变更 | 切回旧镜像 tag（`rollback-eb1681d-20261223` 或 `ca-epoch-20261223`）+ `up -d --no-build --no-deps governance`；验证 healthz/迁移=70/基础健康；无需恢复 DB |
| 迁移中失败（迁移器已回滚当前文件，但前序已应用文件已提交，账本在 70–87 之间） | 部分迁移 + 新镜像不可用 | **默认走完整回滚**：停 governance → 校验 dump → 全库恢复 dump → 切回旧镜像 → 启动 → 验证；若 Owner/Architect 决定向前修复，必须另行评估与批准，不得在本窗口自行决定 |
| 迁移全部成功但健康门/验证失败（或出现 5xx、节点/核心链路异常） | 新 schema + 新镜像 | 完整回滚：恢复 dump + 旧镜像；或由 Owner 决策向前修复（不得只换镜像） |
| 验证通过后需撤销（窗口后很短时间内） | 新 schema + 可能有写入 | 默认仍按完整回滚恢复 dump（RPO=开窗 dump 时点）；是否保留新 schema/数据由 Owner 决定 |

**完整回滚步骤（计划草稿；NOT RUN；写操作须窗口内由指定操作人执行）**：

1. **停止写入/服务**：停止/移除新 governance 容器（保留故障现场日志/容器配置证据；不要删除旧镜像 tag 与新镜像，便于留证）；确认无其他写入方（无 MARKET/C-A 窗口、无后台任务写库）。
2. **保存故障现场**：记录当前 `schema_migrations`、`docker logs`、容器 env 非敏感指纹；如可行，对故障状态另做一份 dump（不覆盖开窗前 dump）。
3. **校验备份**：核对 `pre-deploy.dump` 的 sha256/大小与 `pg_restore -l` 可读；确认 `.env.prod`/compose 备份 sha 与开窗前一致且未被修改。
4. **恢复 DB**：按既有生产恢复流程（须 Owner/DBA 确认具体命令）将 `pre-deploy.dump` 恢复到 `mfg_governance`；使用 `pg_restore --exit-on-error`（是否 `--clean --if-exists`、是否先 drop/recreate 数据库或恢复到新库再切换，由 DBA 按生产权限/连接情况确认；不管哪种，**必须恢复到开窗前 70 迁移状态**）；恢复后核对 `schema_migrations=70`、`max(filename)=migration-v64-p1-tenant-config.sql`、关键表行数与开窗前基线一致（`node`、`policy`、`runtime_assignments`、`task_run`、`market_*` 等）。
5. **切回旧镜像**：确保 override 指向旧镜像 tag（`deploy-governance:rollback-eb1681d-20261223` 或既有 `deploy-governance:ca-epoch-20261223`），`up -d --no-build --no-deps governance`；不重跑迁移（账本已是 70，旧镜像清单 70 项，预期日志 `applied=0 skipped=70 total=70`）。
6. **验证**：healthz 200；`schema_migrations=70`（无 v65–v82 行）；`runtime_assignments` 旧唯一约束 `runtime_assignments_runtime_instance_id_role_id_key` 已因恢复 dump 回到原状；`policy` 表含 id20/21/22 且无缺失；`node.win.1` epoch=2/心跳；`AUTH_DISABLED=false`、`AUTHZ_PEP_MODE` unset、`MARKET_*` unset、`RUNTIME_IDENTITY_MODE=enforce`；`.env.prod`/compose sha 未改；5xx=0（观测 ≥15 分钟）；确认旧镜像运行。
7. **记录与留证**：恢复耗时、失败原因、影响窗口（RPO）、是否丢失窗口内写入（本窗口预期无业务写入）、后续动作与 Owner 通知；保留 dump/tag 直至 Owner 批准清理。

**RTO/RPO 说明**：

- **RPO** = 开窗前 DB dump 时点（窗口内无业务写入，理论上 RPO ≈ 0；若窗口内有任何写入，则丢失 dump 后写入，需 Owner 接受）。
- **RTO 目标建议**：完整回滚目标 **≤ 30 分钟**（含停服、校验、恢复 dump、切镜像、启动、核心验证）；**尚无本次生产实测，不得宣称已满足**。可引用的参考基线：R4 隔离恢复 28.7MB dump 耗时 **26s**（12-21，`r4-isolated-restore-20261221.md`；仅隔离环境）；LAB 镜像回退演练约 **4–5s**（`b-1-lab-drill-20261209.md` / `c1-rollback-drill.md`，非本次完整 schema 回滚）。本次 dump 约 31.5MB 量级（以实际为准），恢复本体预计数十秒至分钟级，但停服、人工核验与沟通占主要时间，故建议以 ≤30 分钟为目标并在开窗前演练确认。
- **回滚验证**：见步骤 6；任一项不满足继续排查，不得宣布回滚完成。
- **保留**：旧镜像 tag、`pre-deploy.dump`、env/compose/policy/迁移账本快照保留至少至 Owner 书面关闭窗口；建议 ≥14 天或至下一次稳定检查点（如 R4 当前状态备份刷新），期间不得删除或覆盖。

### 2.7 窗口/人员/见证/停止条件

- 窗口：由 Owner 指定（建议避开业务高峰与 MARKET/C-A 写入窗口）；建议预留 **2–3 小时**（含备份校验、迁移启动、观察、必要时回滚）；当天不改其他配置。
- 人员：Owner（批准/放行）、操作人（执行）、见证人（独立核对）、回滚责任人（DB 恢复/镜像回退）、证据归档人；角色不得由同一人兼任关键双签（按既有治理与四眼/见证要求，具体由 Owner 指定）。
- 停止条件（任一即停止并评估回滚/向前修复，由 Owner/操作人/见证人共同判定）：窗口/授权缺失或范围不符；基线不符（迁移≠70、env/compose/policy/节点/健康异常）；备份未完成或校验失败；迁移日志非预期/出现迁移失败；healthz ≠200 或启动断言失败；5xx 出现或持续超出阈值；`AUTHZ_PEP_MODE`/`MARKET_*`/`AUTH_DISABLED`/`RUNTIME_IDENTITY_MODE` 任一偏离基线；policy 20/21/22 丢失/变更；节点异常/心跳断档与变更相关；出现非计划写入或业务异常。
- 回滚触发阈值建议：迁移失败或启动失败（立即）；healthz 连续失败/5xx 非零且无法在观测窗内归因（立即）；节点/关键只读链路不可用（立即）；其余由 Owner 当场裁定。

## 3. 部署后验证矩阵

> **生产验证/部署 NOT RUN（本计划未执行）**。下表为开窗后必须执行/留证的检查；涉及写路径的项（新 Assignment/`grantSnapshot` 非空、C-A 写回归）需独立 MARKET/C-A 授权窗口或 LAB，不在 window1 执行。

| # | 验证项 | 检查/期望 | 证据保存 | 状态（本计划） |
|---|---|---|---|---|
| V1 | 迁移计数与顺序 | `schema_migrations` 70→88；v65–v82 各 1 行且无缺号/乱序；末项 v82；容器日志 `applied=18 skipped=70 total=88` | 迁移日志、账本导出、sha256 | NOT RUN（计划） |
| V2 | v82 旧唯一键退役 | `pg_constraint` 中旧 `runtime_assignments_runtime_instance_id_role_id_key` 不存在；检查约束/索引快照 | 只读 SQL 输出 | NOT RUN（计划） |
| V3 | v82 新唯一键生效 | 存在唯一索引 `runtime_assignments_instance_grant_subject_uq`，定义确为 `(runtime_instance_id, grant_id, subject_id)`（`pg_indexes`/`pg_constraint`）；无重复冲突 | 只读 SQL 输出 | NOT RUN（计划） |
| V4 | 旧行保持 NULL、不回填、不删行 | `COUNT(*)` 与开窗前一致；旧行 12 个快照/观察列均为 NULL（特别是 `grant_id`/`grant_epoch_at_create`/`scope_digest` 等）；`observed_*` NULL；无 UPDATE/INSERT 迁移痕迹 | 只读 SQL 前后对比 | NOT RUN（计划） |
| V5 | 旧行不被当已授权 | 对旧 `runtime_assignments`（无 `grant_id`）的读/心跳/新 TaskRun/调度路径应失败关闭 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`（heartbeat 409、create/dispatch/TD-02 装配 409）；**不得出现旧行被放行**。生产写探针须 Owner 批准；至少只读核对旧行 NULL + LAB/既有测试证据；若做受控负向探针须使用测试节点且有回滚/清理方案 | 探针响应/日志/Decision 行（如有） | NOT RUN（计划；需授权或不写生产，用 LAB 证明） |
| V6 | `grantSnapshot` 非空（新写入路径） | 新 Assignment 创建（需 `grantId`）后行内 10 个快照列非空；TD-02 装配 `authorization_snapshot.grantSnapshot` 非空完整；缺字段/不一致失败关闭。**window1 无 MARKET/C-A 写窗口时生产无法产生新行** → 在 LAB/集成测试验证；生产仅核对未被回填/无新行 | LAB 证据 + 生产只读 SQL | NOT RUN（计划；LAB 或后续授权窗口） |
| V7 | 健康门复核 | §2.5 全部满足；healthz 200；5xx=0（观测 ≥15–30 分钟）；容器 running/restart 0 | health 响应、日志统计、inspect | NOT RUN（计划） |
| V8 | 开关/cap 未变 | `AUTH_DISABLED=false`；`AUTHZ_PEP_MODE` unset；`MARKET_*` unset；`RUNTIME_IDENTITY_MODE=enforce`；`.env.prod`/compose sha 与开窗前一致 | `printenv`、sha256、diff | NOT RUN（计划） |
| V9 | 节点/策略 | `node.win.1` epoch=2、在线心跳正常；policy id20/21/22 内容与快照一致、总行数不变；未被迁移影响 | 只读 SQL、心跳/日志 | NOT RUN（计划） |
| V10 | C-A 冒烟（只读） | healthz 200；未认证受保护端点返回 401（非 200）；human 登录/只读检查（如 `/auth/me`、既有会话/登录流程；**不得用 `AUTH_DISABLED`**）；只读列表（`GET /api/v1/market/listings`、`/api/v1/market/agent-grants`、`/api/v1/market/sessions`、`/api/v1/runtime-assignments` 等，按实际权限/既有只读会话返回 200 或按既有权限 403，不得出现 5xx/未授权 200）；**不做任何写操作、不开 MARKET_*、不创建 Grant/Session/TaskRun** | 状态码、响应摘要、日志 | NOT RUN（计划） |
| V11 | 旧 TaskRun/TD-02 兼容确认 | 只读核对 `task_run` 历史行 `task_definition_version_id` 仍 NULL、未回填；`dispatch`/`start` 对旧行失败关闭属预期（不得在生产用旧行做写探针；由 LAB/代码测试证明） | 只读 SQL + LAB 证据 | NOT RUN（计划） |
| V12 | 权限/审计约束生效（v72/v75/v77） | 只读核对 `eaagp_app` 角色存在且无 LOGIN/口令；`has_column_privilege`/`has_table_privilege` 与 v72/v75/v77 预期一致（如无查询权限则记录并以 LAB 测试证据补足） | SQL 输出或 LAB 证据 | NOT RUN（计划） |
| V13 | 回滚演练建议 | 开窗前用 `pre-deploy.dump` 在隔离 PG 做 §2.6 恢复演练并计时（不碰生产）；生产流量切换/恢复演练需 Owner 另批窗口 | 演练日志、耗时、一致性对比 | NOT RUN（计划；建议） |
| V14 | 观察窗 | 启动后 ≥15–30 分钟：5xx=0、无迁移错误、节点心跳正常、无异常 401/403 风暴、无未授权数据写入；记录开窗/关窗时间与偏差 | 观测记录、日志导出 | NOT RUN（计划） |

## 4. 风险与未决

### 4.1 主要风险

1. **B-1 → mainline 重大升级**（非 hotfix）：576 commits / 1051 files；P0-05/P0-06/P0-07 RUN、TD-02、RS-4、P11 等代码行为随镜像立即生效（`AUTHZ_PEP_MODE` 仍 shadow 但工具门/受保护路径的 Grant 权威判定与失败关闭、TaskRun/TD-02 门禁、human 读路径 PDP 化等已生效）；不能以「B-1 稳定 + 只多两个迁移」评估。建议优先 window1 仅做部署与只读冒烟，不与 C-A/MARKET 写窗口同开。
2. **迁移范围与前提不一致（18 vs 12）**：如 Owner 仅按「12 个迁移 / 70→82」批准，而实际部署 mainline 会应用 v65–v82 共 18 项并使账本到 88——构成超授权范围。必须先解决（扩大批准范围或换发布源）。
3. **v65–v82 一次 apply 的失败点/部分失败**：
   - 迁移器每文件独立事务、失败不回滚已提交的前序文件；容器随后不启动，服务中断；
   - v66/v67/v69 对既有 `approvals` 行 `VALIDATE CONSTRAINT`，若有历史异常值会失败；
   - v72/v75/v77 依赖 `ensureEaagpAppRole` 建角色（需要建角色权限）与执行顺序（v72 必须在 v75/v77 前；重放 v72 会破坏 v75/v77 收权）；
   - v80/v81/v82 涉及 `runtime_assignments`/`task_run` DDL 与约束（表体量小、耗时预计短，但 `DROP CONSTRAINT`/`CREATE UNIQUE INDEX` 会持有 DDL 锁；需避免并发长事务）；
   - 部分失败后「仅回退旧镜像」不可靠（schema 已变、约束可能已换、旧代码假设可能不满足），默认应恢复 dump。
4. **旧数据兼容**：
   - 旧 `runtime_assignments` 行无 `grant_id` 快照，新代码拒绝其 heartbeat/新 TaskRun/装配/调度（`ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`）；生产若仍有节点绑定旧 Assignment（如 `asg.1795750681335` 等测试/历史行），部署后节点可能无法 READY/派发失败；
   - 旧 `task_run` 行无 `task_definition_version_id`，`dispatch`/`start` 失败关闭；新 TaskRun 请求体需 `taskDefinitionVersionId`；依赖旧接口的调用方会收到 4xx/409；
   - v81 旧行 NULL 不等于未授权错误——但必须在契约/验收中明确「NULL 不当已授权」，新写入路径必须带完整快照；不批量回填；
   - v78 旧 RolePackage `dependency_manifest` NULL、v79 旧 Listing revision `authority_reconciled=false` 保持保守（不得当成已对账）。
5. **回滚 tag / DB dump 留存**：现有 `deploy-governance:rollback-a038-20261223` 是更早的 `a038a1f5`（B-1 旧镜像），不是当前 `eb1681d1`；回滚到当前运行版本需要新增/确认 `eb1681d` 的可引用 tag（建议 `rollback-eb1681d-20261223`），避免误切 `a038`。DB dump、env/compose/policy/迁移账本必须与 `CA-EPOCH-20261223` 旧证据分目录存放并保留至 Owner 关闭窗口；不得覆盖。
6. **分阶段建议**：window1 = 部署含 v82 的 mainline governance（只迁移+重建 governance+只读/健康验证，`MARKET_*`/`AUTHZ_PEP_MODE` 不变，无业务写）；window2+（另行授权）才做 MARKET/C-A 写回归或新 Assignment/TaskDefinition 的 `grantSnapshot` 验证；避免与非 P0-06 变更（PG16、node-agent 升级、console dist、PR-B/PR-C 合入、v83）捆绑。PR-B（agent-9）与 PR-C 尚在进行/未合入，本次发布不包含。
7. **其他**：
   - console dist 与 node-agent 包不随 governance 镜像更新，mainline 的 console/node-agent 变更在本次生产不生效；旧 node-agent 与 mainline governance 的协议兼容性需在健康/心跳/只读冒烟中确认（node-agent 本次不改）；
   - P0-07 RUN 的 DRAINING/Decision 消费路径随镜像生效，但 PR-B（session-api 消费终止）未合入，C 旧级联仍在；如窗口中出现撤权/Decision 相关行为需按契约核对；
   - 迁移日志 `applied=18` 依赖生产确为 `0235596` 的 70 项前缀；若生产实际账本与预期不符（例如被他人手工改过），立即 No-Go；
   - `R4-3` 提示旧备份（12-21）晚于其后变化；建议开窗 dump 作为新的当前状态基线，并评估是否需按 Owner 决策刷新 R4 证据（不在本计划执行）。

### 4.2 需 Owner 决策项

| # | 决策项 | 建议/说明 |
|---|---|---|
| D-1 | 是否批准 **v65–v82 共 18 个迁移**（账本 70→88）而非仅 v81/v82（12 项）？或改选只含 v71–v82 的发布源（需重新评估与仓库历史）？ | 建议显式批准 v65–v82（否则不能部署当前 mainline）；若拒绝，暂停部署计划 |
| D-2 | 精确目标提交与发布源（`555bcad` / `af8459b` / 更新）及镜像 tag 命名 | 建议 pin `555bcad` 或 Owner 指定提交；构建时记录 archive sha/镜像 ID；不覆盖旧 tag |
| D-3 | 窗口日期/时长/操作人/见证人/回滚责任人/证据目录 | 建议 2–3 小时独立窗口，不与 MARKET/C-A 写入窗口同开 |
| D-4 | 是否要求开窗前用 `pre-deploy.dump` 做隔离恢复演练（及生产回滚演练是否另开窗口） | 建议开窗前至少做隔离恢复演练验证 RTO；生产回滚/切换演练另批 |
| D-5 | 旧 Assignment/TaskRun 在部署后的预期行为：接受失败关闭（暂停相关任务派发/节点 READY）还是要求先有夹具/迁移方案？ | 必须先盘点生产行与业务依赖；若有业务依赖则不建议直接开窗 |
| D-6 | 回滚接受「旧镜像 + 全库 dump 恢复」，RTO 目标（建议 ≤30 分钟）与回滚触发阈值 | 需书面确认；不能仅换镜像 |
| D-7 | 备份/dump/旧 tag/证据保留期限与清理责任人（建议 ≥14 天或至下一稳定检查点，窗口内不删） | 尤其保留 `CA-EPOCH-20261223` 旧 dump 与本次新 dump |
| D-8 | 本次是否只部署 governance（不更新 console dist / node-agent / compose / env），且 `AUTHZ_PEP_MODE` 保持 unset、`MARKET_*` 保持 unset | 建议是；任何开关变化另行审批 |
| D-9 | 是否接受 mainline 中 P0-05/P0-06/P0-07 RUN/RS-4/P11 等行为变更随镜像立即生效（PR-B/PR-C 未包含） | 建议同步 B 线复核与只读冒烟；如要求先完成联合 LAB 再部署，则顺延 |
| D-10 | 若迁移部分失败：由谁/什么条件下决定向前修复 vs 恢复 dump；是否禁止窗口内向前修复 | 建议默认恢复 dump；向前修复须 Architect+Owner 另行批准 |

## 5. 索引更新与本卡边界

- 本文件已登记到 [`docs/ops/README.md`](README.md) 的 `Post-P1：2026-12-23` 索引表。
- 本卡仅 docs-only：**未修改** `governance/`、`deploy/`、迁移 SQL、配置、生产数据或镜像；**未执行**部署/备份/恢复/迁移命令；**未合并** PR、**未部署**、**未碰生产**。
- 本卡未执行 `npm test`/构建（docs-only 改动，无代码/迁移变更）；已执行 `git diff --check` 作为文档门禁（结果见 PR 描述）。
- **生产验证/部署 NOT RUN（本计划未执行）**；后续任何窗口执行需 Owner 逐项批准并另行留证。
