# A/C 只读复核：P0-06 window1 原始证据（2026-12-25）

- 复核角色：A/C（独立只读复核）
- 复核时间：2026-12-25（CST）；复核基线：mainline `9f356f4`（`407bc56` 之后仅 docs 变更；window1 冻结 `407bc56`）
- 原始证据来源：生产主机 `10.0.6.185` 的 `/opt/eaagp/evidence/P0-06-WINDOW-20261225/`（用户 `cocomao`）
- 原始证据归档：`docs/ops/evidence/p0-06-window-20261225/`（含 `manifest.md`、`README.md` 与 13 个文本文件；dump 仅元数据，未入库）
- 对照文档：`docs/ops/p0-06-window-result-20261225.md`、`docs/ops/p0-06-window-runbook-20261225.md`、`docs/ops/p0-06-window-preflight-20261225.md`、`docs/ops/r4-current-restore-20261225.md`
- 复核方式与范围边界：仅通过只读 SSH 执行 `ls`/`stat`/`sha256sum`/`cat` 与文本文件 `scp` 下载；**未做写探针、未开 `MARKET_*`、未做真实 RIT/QMS 写、未执行 sudo 写操作/docker 变更/DB 写入/文件修改或删除/重启；未改生产**。本报告不构成 M3 或生产准入声明。

## 1. 逐项核对

### 1.1 window-start / deploy（`window-start.txt`、`window-deploy.txt`、`window-health-wait.txt`）

| 核对项 | 原始证据 | 文档声明 | 结论 |
|---|---|---|---|
| 窗口开始 | `window_start_utc=2026-12-25T01:43:48Z` | start 01:43:48Z / 09:43 CST | 一致 |
| pre 镜像/健康/in-flight | `pre_health=200`；`pre_image=sha256:eb1681d18404549bf646d4baf962947372e0acb31d45dd39af5d03d613f80de4`；`pre_inflight=0` | `eb1681d`、200、in-flight 0 | 一致 |
| 部署时间 | `deploy_utc=2026-12-25T01:43:49Z` | 01:43:49Z | 一致 |
| after 镜像/健康 | `health_after_wait=200`；`after_image=sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917` | `830ec81c…`、health 200 | 一致 |
| 部署动作 | `Container deploy-governance-1 Recreate/Recreated/Starting/Started`（仅 governance 容器） | 仅 governance recreate/started；`--no-build --no-deps` | 容器范围一致；`--no-build --no-deps` 未逐字记录在证据中，仅能由“仅 governance 容器 recreate/started”佐证（观察项） |
| 健康等待 | `2026-12-25T01:44:01Z health=502` → `2026-12-25T01:44:03Z health=200` | 文档未单列 502 | 属启动瞬态，与窗口执行一致；文档未记录该瞬态（观察项，非阻断） |

- `window-deploy.txt` 原件含 1 处 sudo 提示前缀 `[sudo] password for cocomao:`，归档已脱敏为 `[sudo prompt]`；无真实口令（见 `manifest.md`）。
- `window-migrate-log.txt` 的启动日志含 `Server listening at http://127.0.0.1:3000`、`governance listening on :3000` 与 `ERP adapter mode ... production:true`，与结果文档“governance listening :3000 / ERP adapter mode=real”一致。

### 1.2 迁移日志与 ledger（`window-migrate-log.txt`、`window-verify.txt`、`window-close.txt`）

- 证据逐项列出 v65–v82 共 **18** 条 `已应用`：
  `v65-task-run-artifact`、`v66-sec-approval-consumption`、`v67-package-release-approval-consumption`、`v68-modeling-session-tenant`、`v69-package-release-approval-kind`、`v70-legacy-asset-version-map`、`v71-acx-a-type-schema-seed`、`v72-asset-version-content-revoke`、`v73-outbox-delivery`、`v74-artifact-release-pointer`、`v75-audit-append-only-revoke`、`v76-asset-version-draft-revision`、`v77-skill-content-digest-revoke`、`v78-role-package-authority-manifest`、`v79-market-listing-authority-reconciled`、`v80-task-definition`、`v81-runtime-assignment-grant-snapshot`、`v82-runtime-assignment-grant-unique`。
- 日志末行 `[migrate] 完成 applied=18 skipped=70 total=88`，与结果文档完全一致。
- `window-verify.txt`：`migrations=88`、`migrations_last=migration-v82-runtime-assignment-grant-unique.sql`；`window-close.txt`：`migrations=88 last=...v82...`。ledger 88 / v82 一致。

### 1.3 部署后 verify（`window-verify.txt` 对照 `prod-counts-window.txt`）

| 核对项 | 原始证据 | 结果文档 | 结论 |
|---|---|---|---|
| 健康/镜像/重启/创建时间 | `verify_utc=2026-12-25T01:44:14Z`；`health=200`；`image=sha256:830ec81c…`；`created=2026-12-25T01:43:50.225583021Z`；`restart_count=0` | health 200；镜像 830ec81c；restart_count 0；created 01:43:50Z | 一致 |
| 迁移/ledger | `migrations=88`；末项 v82 | 88 / v82 | 一致 |
| 活动业务/in-flight | `inflight=0`；`active_grants=0`；`published_listings=0`；`live_sessions=0`；`active_leases=0` | ACTIVE Grant 0 / PUBLISHED Listing 0 / live Session 0 / ACTIVE Lease 0；in-flight 0 | 一致 |
| 关键表计数 | `listing=19`、`grant=22`、`session=80`、`lease=80`、`task_run=50`、`policy=5` | 19 / 22 / 80 / 80 / 50 / 5 | 一致 |
| 与窗口前计数比对 | `prod-counts-window.txt`：listing 19 / grant 22 / session 80 / lease 80 / market_session_manifest 80 / release_manifest 14 / package_release 15 / build_artifact 24 / task_run 50 / node 2 / policy 5 / schema_migrations 70 | 行数不变；ledger 70→88 | 生产行数逐项一致（ledger 由 70 增至 88 是本次迁移预期） |
| v82 旧约束 | `v82_constraints` 最终列表仅 `runtime_assignments_pkey`、`runtime_assignments_role_id_fkey`、`runtime_assignments_runtime_instance_id_fkey`；`old_constraint_count=0` | 旧键 `runtime_assignments_runtime_instance_id_role_id_key` 0 ✓ | 一致 |
| v82 新索引 | `v82_indexes` 含 `idx_runtime_assignments_grant_state` 与 `runtime_assignments_instance_grant_subject_uq`（`CREATE UNIQUE INDEX ... ON (runtime_instance_id, grant_id, subject_id)`）；`new_unique_index_count=1` | 新唯一索引 1 ✓ + `idx_runtime_assignments_grant_state` ✓ | 一致 |
| policy | 20/21/22 三行均 allow（`window-verify`、`window-close`、`preflight`、`window-restore-verify` 均有） | 20/21/22 均在 ✓ | 一致 |
| node | `node=node.win.1:2:registered`；close `node=node.win.1:2:age=4` | node.win.1 epoch=2 registered ✓ | 一致 |
| 未认证探针 | 4 条：`/api/v1/market/listings`、`/agent-grants`、`/sessions`、`/sessions/x/authorization-decision` 均 **401**；close 2 条（listings/sessions）401 | 4 条 401，未出现未授权 200 | 一致 |
| 5xx / errors | `5xx_since_deploy=0`；`errors_recent:` 为空 | 部署后 5xx 0；无 ERROR/FATAL | 一致 |

#### 旧行观察（重要，非阻断）

- 原始证据 `old_rows:` 记录：`assignments=5 grant_null=5 accept_true=2`；`task_run=50 td_null=50`。
- 结果文档 §2 记录了 `runtime_assignments=5`、`grant_id NULL=5`、`task_run=50`、`task_definition_version_id NULL=50`（旧行不回填、fail-closed），但**未记录 `accept_true=2`**。
- 如实记录：生产仍有 **2 条旧 Assignment 的 `accept_new_tasks=true` 且 `grant_id NULL`**（5 条旧 Assignment 中 2 条带接受新任务标志；另有 5 条全部无 grant 快照）。这些行未被回填，也不会被当作已授权：
  - 代码：`governance/src/assignment-grant.ts:271-311` 的 `assertAssignmentGrantAuthoritativeForTask` 在 `grant_id` 为空时于 `:277-282` 返回 `409 ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`；`governance/src/fleet-v1.ts:968,1029,1267`（TaskRun 创建 / dispatch/start 路径）调用该断言；心跳路径 `fleet-v1.ts:1602-1607` 同样以 409 拒绝旧行；TD-02 装配 `governance/src/task-definition.ts:131-137,553` 以同错误码拒绝；调度扫描 `governance/src/automation/dispatch.ts:241` 记录 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED` 失败项。
  - 测试：`governance/test/gapc-p0-06-assignment-grant-snapshot.test.mjs:903-961` 明确构造 `grant_id IS NULL` 且 `accept_new_tasks=true` 的旧行，验证新 TaskRun 创建、dispatch、TD-02 装配、心跳全部 409 `ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED`，且 `0` 新 `task_run` 行、旧行保持 `grant_id=null`、状态不变；`governance/test/acx-run-td-02-task-definition.test.mjs:941-964` 亦覆盖 TD-02 拒绝。
  - 契约：`docs/contracts/gapc-p0-06-assignment-grant-snapshot.md` 明确旧无 `grant_id` 行 fail-closed（不猜回填、不把旧行当已授权）。
- 评估：**非阻断观察项**。新 TaskRun/调度/装配/心跳均 fail-closed；但 2 条带 `accept_new_tasks=true` 的旧行仍存在于生产，可能产生节点心跳 409 的预期噪音，且属历史遗留数据。**建议后续由 Owner/B 评估是否做受控清理（如标记 RETIRED/清理历史测试行）**；此不在 window1 范围，A/C 未自行修改生产。

#### flags 证据口径（重要观察）

- `window-verify.txt` 的 `env:` 与 `window-close.txt` 的 `flags:` **仅直接列出**：`AUTH_DISABLED=false`、`RUNTIME_IDENTITY_MODE=enforce`。
- **原始 evidence 文件未直接列出 `AUTHZ_PEP_MODE` 与 `MARKET_*`**。结果文档/runbook/preflight 声称 `AUTHZ_PEP_MODE unset`、`MARKET_* absent`，该声明在本证据包中属于**文档声明**，并以未认证只读探针全部 401（`window-verify.txt` 4 条、`window-close.txt` 2 条）作为间接佐证；原始 evidence 没有对应的 `printenv`/环境变量转储。特此如实记录该口径差异（观察项，非阻断）。

### 1.4 窗口前备份隔离恢复（`window-restore-timing.txt`、`window-restore-verify.txt`、`window-restore.log`）

- `window-restore-timing.txt`：`restore_exit=0 restore_ms=31107 restore_s=31.11`，与 preflight 文档 31.11s 一致。
- `window-restore-verify.txt`：`time=2026-12-25T01:41:02Z`；`migrations_count=70`；`migrations_last=migration-v64-p1-tenant-config.sql`；12 项表计数与 `prod-counts-window.txt`（窗口前生产）逐项一致；`orphans` 4 项均 `0`；policy 20/21/22 均存在；`digest_diff=3`。
- **口径说明**：本组证据是 **窗口前备份 `pre-window-20261225.dump`（migrations 70 / v64）的隔离恢复**，不是部署后 88/v82 的恢复。window1 后当前状态（88/v82）的备份与隔离恢复另见 `docs/ops/r4-current-restore-20261225.md`（`current-20261225.dump`，sha `ab3c16b9…`，exit 0，**32.30s**）。两份记录的对象和时点不同，不得混用。
- `window-restore.log` 原件为 **0 字节**（空文件，sha256 `e3b0c442…`），已在 `manifest.md` / `README.md` 如实记录；恢复结果由 timing 与 verify 文件承载。
- `window-restore-verify.txt` 的 `migrations_count`、`migrations_last` 两行原件含 sudo 提示前缀，归档已脱敏为 `[sudo prompt]`。
- `digest_diff=3` 与 preflight 和 R4 当前状态记录一致（历史基线既有，Owner 已接受为残余基线，不属本次 window1 迁移新增）。

### 1.5 观察窗与关窗（`window-observation.txt`、`window-close.txt`）

- `window-observation.txt` 实读核对：**32** 条采样行（`2026-12-25T01:45:12Z` 至 `2026-12-25T02:01:16Z`，30s 间隔），另有 `observation_end_utc=2026-12-25T02:01:47Z`。
  - `health=200`：32/32；`5xx_10m=0`：全部；`errors_10m=0`：全部；`node_age_s` 最小 1、最大 **15**（≤15s）。
  - 采样窗口时长 01:45:12Z→02:01:47Z = 16m35s（约 16.58 分钟）；结果文档记“16.5 分钟”为取整，采样数 32 一致。
- `window-close.txt`：`window_close_utc=2026-12-25T02:02:06Z`；`window_status=CLOSED_SUCCESS`；`health=200`；镜像 `830ec81c…`；`migrations=88 last=…v82…`；`inflight=0 active_grant=0 published=0`；`old_key=0 new_index=1`；`node=node.win.1:2:age=4`；`5xx_10m=0`；`errors_10m=0`；policy 20/21/22；flags `AUTH_DISABLED=false`、`RUNTIME_IDENTITY_MODE=enforce`；`unauth_401` listings/sessions=401；`rollback_not_triggered=true`。与结果文档 §4 逐项一致。

## 2. 差异汇总

### 阻断项（Blocking）
- **无**。未发现与结果文档/runbook 相矛盾或影响 window1 成功判定的证据。

### 观察项（非阻断）
1. **文档遗漏 `accept_true=2`**：原始证据 `old_rows: assignments=5 grant_null=5 accept_true=2`；结果文档只写 `grant_id NULL=5`。2 条旧 Assignment 仍 `accept_new_tasks=true`（grant_id NULL），新 TaskRun/调度/TD-02/心跳由代码与测试确认以 `409 ASSIGNMENT_GRANT_SNAPSHOT_REQUIRED` 拒绝；建议后续可选受控清理（非 window1 范围，未改生产）。
2. **flags 口径差异**：`AUTHZ_PEP_MODE unset` / `MARKET_* absent` 未由原始证据文件直接列出，仅有 `AUTH_DISABLED=false`、`RUNTIME_IDENTITY_MODE=enforce` 的直接记录 + 未认证只读探针 401 佐证；属文档声明层面的证据补强空间，不影响 fail-closed 观察。
3. **启动瞬态**：`window-health-wait.txt` 记录 01:44:01Z health=502 → 01:44:03Z health=200，结果文档未单列该瞬态；与启动期表现一致，非矛盾。
4. **部署命令参数**：`--no-build --no-deps` 未逐字出现在 `window-deploy.txt`，证据仅显示 governance 容器 recreate/started；范围一致。
5. **恢复口径**：`window-restore-*` 为窗口前备份 70/v64 的隔离恢复；部署后 88/v82 的隔离恢复在 R4 当前状态记录（32.30s）。结果文档已指向 R4，但未在该证据段明确标注“非 post-deploy 恢复”；本报告与 README 已补充说明。
6. **小格式现象**：`window-verify.txt` 中 `v82_constraints:` 标题出现两次（首个为空、后一个有 3 行约束列表）；不影响关键值（`old_constraint_count=0`、`new_unique_index_count=1`）。

## 3. 结论

- **A/C 只读复核结论：PASS**（原始证据与 `docs/ops/p0-06-window-result-20261225.md` / runbook 逐项一致；无阻断差异；差异均为上述非阻断观察项）。
- 范围边界：本次仅只读 SSH 拉取与本地归档；未做写探针、未开 `MARKET_*`、未做真实 RIT/QMS 写、未改生产、未入库存 dump。**本复核不构成 M3 或生产准入声明**。
- 归档位置：`docs/ops/evidence/p0-06-window-20261225/`（原始文本 13 个 + `manifest.md` + `README.md`；dump 仅元数据）。
