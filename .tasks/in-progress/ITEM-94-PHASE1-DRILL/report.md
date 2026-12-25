# item 94 ① 非生产隔离 PG 账号分离与 eaagp_app 运行池演练报告

- 生成时间：2026-12-25T06:59:10.907Z
- 隔离标记：`item94-phase1-isolated-lab-nonproduction`（仅本地隔离库；不连接生产、不读生产凭据/dump）
- 数据库模式：embedded-postgres；服务端：PostgreSQL 18.4 on x86_64-windows, compiled by msvc-19.44.35226, 64-bit
- PG16-Docker：**NOT RUN**（Docker daemon unavailable in this environment: failed to connect to the docker API at npipe:////./pipe/docker_engine; check if the path is correct and if the daemon is running: open //./pipe/docker_engine: The system cannot find the file specified.）
- 结论计数：PASS 16 / FAIL 0 / NOT RUN 1

| id | verdict | title |
|---|---|---|
| environment | PASS | 隔离环境：仅本地一次性数据库，无生产连接/生产凭据 |
| pg16-docker | NOT RUN | Docker postgres:16 演练（NOT RUN，回退到内嵌 PostgreSQL 18.4） |
| embedded-pg-18.4 | PASS | 内嵌 PostgreSQL 18.4 隔离实例启动（Docker PG16 不可用时的既定回退） |
| existing-audit-regression | PASS | 既有 gapa-r2-02-audit-revoke 回归（隔离集群先跑）：26 张审计表 INSERT 全部成功 + 78 次 42501 拒绝 |
| migration-account | PASS | 迁移账号 mfg：所有者/超级用户，独立于运行账号 |
| migrations-apply | PASS | 以 mfg 执行 migrate-up.mjs：首次应用全部迁移，第二次幂等跳过 |
| role-created-nologin | PASS | 迁移器确保的 eaagp_app（ensureEaagpAppRole）：NOLOGIN、无口令、非超级用户/建库/建角色/BYPASSRLS |
| ownership-separation | PASS | 对象所有权分离：eaagp_app 不拥有任何表/序列；表/序列归 mfg；eaagp_app 无 schema CREATE |
| acl-matrix | PASS | v72/v75/v77 权限矩阵：26 张审计/追加表仅 SELECT/INSERT，asset_version/skill 内容列收紧，outbox_events 保留 relay UPDATE |
| mfg-owner-bypass | PASS | 所有者绕过（mfg）：仅作为边界证据，不计为 eaagp_app 通过 |
| lab-login-enabled | PASS | 隔离演练专用：为 eaagp_app 临时打开 LOGIN 并设置随机口令（仅内存，不入仓库/输出/证据） |
| runtime-pool-login | PASS | 真实 pg.Pool 以 eaagp_app 登录：session_user=eaagp_app，非超级用户/非所有者 |
| runtime-ddl-and-role-escalation-denied | PASS | eaagp_app 不能 DDL/建角色/切换为 mfg（均 42501） |
| runtime-legit-writes-no-false-42501 | PASS | eaagp_app 运行池正常写路径（asset/skill/audit/outbox/audit-events）无 42501 误伤 |
| expected-42501-still-enforced | PASS | 预期收紧仍返回 42501（非误伤）：内容列/身份列/DELETE/skill.content_digest/混合更新 |
| audit-tables-denial-under-real-login | PASS | 真实 eaagp_app 登录下 26 张审计/追加表 UPDATE/DELETE/TRUNCATE 共 78 次均为 42501，且不改变行数 |
| runtime-pool-after-checks | PASS | 全部检查后运行池仍可用，无异常/掉线/未预期 42501 |

## 边界与不声称

- 不改产品代码、不改迁移文本、不改部署配置/开关；仅新增 `.tasks/in-progress/ITEM-94-PHASE1-DRILL/` 脚本与证据及 `docs/ops/` 文档。
- 不连接生产、未读取生产凭据或 dump；未在生产执行任何 SQL/切换/回滚。
- 生产 phase ②（`eaagp_app` 启用 LOGIN、切换运行时连接、秒级回滚生产演练）保持 **NOT RUN**，须 Owner 另行批准。
- 演练库中的临时登录口令仅为隔离演练在内存中随机生成，不写仓库、不打印、不入证据；生产角色仍为迁移器创建的 `NOLOGIN`、无口令。
- 本报告不构成生产准入、不构成生产恢复/回滚演练结论；未执行项均标 NOT RUN。

## 边界外 / NOT RUN 清单

- **pg16-docker**：Docker daemon unavailable in this environment: failed to connect to the docker API at npipe:////./pipe/docker_engine; check if the path is correct and if the daemon is running: open //./pipe/docker_engine: The system cannot find the file specified.
- **production-phase2-switch-rollback**：生产 phase ②（eaagp_app LOGIN、运行时切换与秒级回滚生产演练）未获授权且禁止在本任务执行
- **production-pg16-42501-check**：未连接生产、未读取生产凭据/dump，生产 42501 检查与切换均 NOT RUN
- **docker-container-recreate-timing**：本机 Docker daemon 不可用，生产/容器级 L3 切换与回滚耗时未实测
- **full-npm-test**：本 PR 仅新增演练脚本/证据/文档，不改产品代码；全量 npm test 未在本机运行（由 CI 判定）

完整脱敏结构化结果见 `evidence/results.json`；运行日志见 `evidence/run-stdout.txt`。
