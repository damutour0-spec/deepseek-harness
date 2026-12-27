# item 94 ① / item 200：非生产隔离 PG 账号分离与 eaagp_app 运行池 42501 误伤演练（Phase 1）

- 日期：2026-12-25
- PR：[#176](https://github.com/damutour0-spec/deepseek-harness/pull/176)
- 分支：`docs/item94-phase1-pg16-account-drill-20261225`（base `feat/eaagp001-ontology-skill`）
- 演练脚本：`.tasks/in-progress/ITEM-94-PHASE1-DRILL/run-drill.mjs`
- 脱敏证据：`.tasks/in-progress/ITEM-94-PHASE1-DRILL/evidence/results.json`、`.tasks/in-progress/ITEM-94-PHASE1-DRILL/evidence/run-stdout.txt`
- 生成报告：`.tasks/in-progress/ITEM-94-PHASE1-DRILL/report.md`
- 配套文档：
  - 账号分离方案：[item94-mfg-eaagp-app-account-separation-plan.md](item94-mfg-eaagp-app-account-separation-plan.md)
  - L3 切换与秒级回滚 runbook：[item94-l3-switch-rollback-runbook.md](item94-l3-switch-rollback-runbook.md)
- 状态：**Phase 1 非生产隔离演练完成（embedded PostgreSQL 18.4）**；**PG16-Docker = NOT RUN**；**生产 phase ② = NOT RUN**（未获授权，不在本任务范围）。
- 2026-12-27：脚本后续修订（钉住 `postgres:16.16`、独立临时目录、item 80③ hard 边探针）见 [item94-phase2-offline-prereqs-20261227.md](item94-phase2-offline-prereqs-20261227.md)。本节计数仍是 2026-12-25 那次运行；旧证据文件未改，live 重跑 NOT RUN。

> 一句话：仅在本机一次性隔离库验证 `mfg`（迁移/所有者）与 `eaagp_app`（运行账号）分离，并用真实 `pg.Pool` 以 `eaagp_app` 登录执行运行期读写：**正常写路径无 42501 误伤**；内容列/身份列/`DELETE`/`skill.content_digest`/26 张审计表写保护仍按预期返回 `42501`。**没有连接生产、没有读取生产凭据或 dump、没有改产品代码/迁移/配置/开关。**

## 1. 范围与边界

- 仅本地隔离库演练：一次性数据库 `mfg_item94_drill`（及既有审计回归用的对侧空库 `mfg_item94_audit_regression`），监听 `127.0.0.1` 随机端口，结束后停止并清理；不连接 `5432` 生产端口。
- 不改产品代码、迁移文本、部署配置/开关；只新增 `.tasks/in-progress/ITEM-94-PHASE1-DRILL/` 脚本/证据和 `docs/ops/` 文档。
- 不写密码/token 到仓库或输出：隔离库引导口令与 `eaagp_app` 演练登录口令均由脚本在内存中随机生成，不打印、不落盘、不入证据；证据中的连接串/敏感字段已脱敏。
- 不为 `eaagp_app` 新增任何权限；v72/v75/v77 文本与迁移清单未改。迁移账号 `mfg` 的所有者绕过只作为边界证据记录，**不计为 `eaagp_app` 通过条件**。
- 生产 `eaagp_app` 启用 `LOGIN`、运行时 `DATABASE_URL` 切换、秒级回滚生产演练均属 **phase ②**，本任务不执行。

## 2. 环境与运行命令

- 运行环境：Windows x64；Node `v24.19.0`；演练时 HEAD `12212f924cf94ae8ca7bc26e6a561f3d60bea2c4`（base `feat/eaagp001-ontology-skill`）。
- 数据库：**embedded PostgreSQL 18.4**（`PostgreSQL 18.4 on x86_64-windows, compiled by msvc-19.44.35226, 64-bit`，来自 `governance/node_modules/embedded-postgres@18.4.0-beta.17`）。
- **PG16-Docker：NOT RUN**。本机 Docker daemon 不可用：
  `failed to connect to the docker API at npipe:////./pipe/docker_engine ... The system cannot find the file specified.`
  脚本实现了 Docker `postgres:16` 分支；在 Docker 可用环境会直接在该容器执行同一套演练并记录 PG16-Docker，否则如实回退 embedded PG 18.4。本次为回退路径。
- 运行命令（仓库根目录）：

```bash
node .tasks/in-progress/ITEM-94-PHASE1-DRILL/run-drill.mjs
```

> Windows 沙箱下 embedded PostgreSQL / tsx 子进程管道 spawn 可能被拒 `EPERM`；本次在授权本地完整访问的本机环境执行，仍仅连接 `127.0.0.1` 隔离库。CI/Linux 正常权限即可运行。

## 3. 结果（逐项 PASS / FAIL / NOT RUN）

统计：**PASS 16 / FAIL 0 / NOT RUN 1**（完整逐项细节见 `evidence/results.json`）。

| id | 结果 | 验证内容 |
|---|---|---|
| environment | PASS | 隔离环境标记、无生产 URL/凭据环境变量；仅本地一次性数据库，未连接生产 |
| pg16-docker | **NOT RUN** | Docker `postgres:16`：daemon 不可用（原因见 §2），按既定方案回退 embedded PostgreSQL 18.4 |
| embedded-pg-18.4 | PASS | 内嵌 PostgreSQL 18.4 隔离实例启动并创建隔离库 |
| existing-audit-regression | PASS | 既有 `governance/test/gapa-r2-02-audit-revoke.test.mjs` 在对侧空库实跑：26 张审计/追加表 `INSERT ok=26`、78 次 `42501` 拒绝、v75 重放幂等、outbox relay 更新 `status=sent` |
| migration-account | PASS | 迁移账号 `mfg`：`current_user=session_user=mfg`，`rolsuper=true`，与运行账号分离 |
| migrations-apply | PASS | 以 `mfg` 执行 `governance/scripts/migrate-up.mjs`：首次 `applied=88 skipped=0 total=88`；第二次 `applied=0 skipped=88 total=88`；`schema_migrations=88`（末项 v82） |
| role-created-nologin | PASS | 迁移器 `ensureEaagpAppRole` 确保的 `eaagp_app`：`rolcanlogin=false`、无口令、非超级用户/建库/建角色/BYPASSRLS |
| ownership-separation | PASS | `eaagp_app` 拥有表 0 张、序列 0 个；176 张 public 表归 `mfg`；`eaagp_app` 对 `public` 有 `USAGE`、无 `CREATE`；角色成员关系 0 |
| acl-matrix | PASS | 26 张审计/追加表 `eaagp_app`：SELECT/INSERT=true，UPDATE/DELETE/TRUNCATE=false；`asset_version` 9 个内容列 UPDATE=false、10 个投影列 UPDATE=true；`skill.content_digest` UPDATE=false、其余 9 列=true；`outbox_events` 保留 SELECT/INSERT/UPDATE/DELETE（relay 依赖） |
| mfg-owner-bypass | PASS（边界证据） | `mfg` 作为所有者/超级用户仍可 UPDATE `asset_version` / `asset_audit_event` / `skill`（含 `content_digest`）；**不计为 `eaagp_app` 通过** |
| lab-login-enabled | PASS（仅隔离演练） | 仅在隔离库为 `eaagp_app` 临时 `LOGIN` + 内存随机口令；仍非超级用户/建库/建角色/BYPASSRLS；口令不落仓库/输出/证据；生产角色仍为 NOLOGIN/无口令 |
| runtime-pool-login | PASS | 真实 `pg.Pool` 以 `eaagp_app` 登录（非 `SET ROLE`）：`current_user=session_user=eaagp_app`，非超级用户/非所有者，连接池可复用 |
| runtime-ddl-and-role-escalation-denied | PASS | `eaagp_app` 执行 `CREATE TABLE` / `CREATE ROLE` / `ALTER TABLE` / `DROP TABLE` / `SET ROLE mfg` 共 5 项全部 `42501` |
| runtime-legit-writes-no-false-42501 | PASS | 真实 `eaagp_app` 登录池正常运行写路径无 42501：`asset_version` INSERT×2 与投影列 UPDATE；`skill` INSERT 与允许列 UPDATE；`appendAssetAuditEvent` 链（seq 1→2 链接）；`recordLifecycleEvent`（幂等重放、投影 `FROZEN`）；`relayOutboxOnce` 更新 `outbox_events status=sent`；`runtime_audit_event` / `authorization_decisions` / `authz_log` / `run_ledger` / `normalized_run_event` / `artifact_release_pointer` INSERT |
| expected-42501-still-enforced | PASS | 预期收紧仍为 42501（6 项）：`asset_version` 内容列（`content_digest`、`schema`）、身份列 `created_by`、`DELETE`、内容列+投影列混合 UPDATE、`skill.content_digest` UPDATE；失败后内容/投影/`skill` 被允许列保持正确值 |
| audit-tables-denial-under-real-login | PASS | 真实 `eaagp_app` 登录下 26 张审计/追加表 UPDATE/DELETE/TRUNCATE 共 **78** 次全部 `42501`，且行数不变 |
| runtime-pool-after-checks | PASS | 全部检查后运行池仍可用：`current_user=eaagp_app`、无池错误、正常数据可读 |

## 4. 关键结论（42501 与账号分离）

1. **无 42501 误伤**：在 v72/v75/v77 全部应用后，真实以 `eaagp_app` 登录的 `pg.Pool` 执行运行期正常写路径（资产版本插入与投影更新、技能插入与允许列更新、审计链追加、生命周期事件/投影/审计/outbox 同事务、outbox relay 更新、运行期审计/决策/记录/证据表插入）均成功，未出现 `42501`。既有审计回归进一步覆盖 26 张审计/追加表的 `INSERT`（26/26 成功）。
2. **收紧仍生效**：`asset_version` 内容列/身份列/`DELETE`、`skill.content_digest`、混合更新、26 张审计/追加表的 UPDATE/DELETE/TRUNCATE 均返回 `42501`；说明未通过放宽权限来让演练变绿。
3. **账号分离**：`mfg` 是迁移/所有者/超级用户；`eaagp_app` 是非所有者、非超级用户、无 DDL/建角色/切换角色能力、无表/序列所有权；迁移由 `mfg` 执行，运行池用 `eaagp_app` 真实登录；`mfg` 绕过仅作边界证据。
4. **运维注意**：当前生产入口 `migrate-and-start.mjs` 与运行进程共用 `DATABASE_URL`，且 `deploy/docker-compose.prod.yml` 硬编码 `mfg` 连接。真正切到 `eaagp_app` 前，phase ② 必须先完成迁移凭据与运行凭据分离（见账号分离方案 §4），否则不得切换；切换/回滚步骤见 L3 runbook。

## 5. NOT RUN 项

- **PG16-Docker**：NOT RUN；本机 Docker daemon 不可用（§2）。脚本已实现 Docker `postgres:16` 分支，可在有 Docker 的环境原样重跑；不把 embedded 18.4 的结果冒充 PG16。
- **生产 phase ②**：`eaagp_app` 开启 `LOGIN`/口令、运行时切换到 `eaagp_app`、秒级回滚生产演练均 **NOT RUN**；需 Owner 另行批准。
- **生产 42501 检查/生产切换/生产回滚**：未连接生产、未读取生产凭据/dump，**NOT RUN**。
- **容器级 L3 切换/回滚耗时**：本机 Docker daemon 不可用，未实测；runbook 中的“秒级”是目标与设计性质，不是生产 SLA。
- **全量 `npm test`**：本 PR 仅新增演练脚本/证据/文档，未改产品代码；全量测试未在本机运行（由 CI 判定，结果见 PR）。

## 6. 证据与复现

- 脚本：`.tasks/in-progress/ITEM-94-PHASE1-DRILL/run-drill.mjs`
- 机器可读脱敏结果：`.tasks/in-progress/ITEM-94-PHASE1-DRILL/evidence/results.json`
- 运行日志：`.tasks/in-progress/ITEM-94-PHASE1-DRILL/evidence/run-stdout.txt`
- 生成报告：`.tasks/in-progress/ITEM-94-PHASE1-DRILL/report.md`
- 既有审计表回归原命令（独立运行时可自动 fallback embedded）：
  `cd governance && node --import tsx --test test/gapa-r2-02-audit-revoke.test.mjs`

## 7. PR 回滚

本 PR 只新增演练脚本/证据与 docs，不修改产品代码、迁移、部署配置或开关。回滚 = `git revert` 本 PR 的提交（或关闭/丢弃该分支）；不涉及数据库/生产回滚。
