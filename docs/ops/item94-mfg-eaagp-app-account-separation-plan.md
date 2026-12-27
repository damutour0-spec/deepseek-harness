# item 94 ① / item 200：迁移账号 `mfg` 与运行池 `eaagp_app` 账号分离方案

- 日期：2026-12-25；§4/§5 于 2026-12-27 按 item 223 / item 94 phase ② 离线准备修订（Owner item 222 event e3240 只批准离线准备）
- PR：[#176](https://github.com/damutour0-spec/deepseek-harness/pull/176)（阶段①已合并）；本修订在其后的独立 PR，不合并
- 状态：**方案（PREPARED）/ 非生产演练已做（Phase 1）；生产 phase ② NOT RUN**。本文不授权生产变更，不改任何产品代码/迁移/配置/开关，不写真实口令。
- 关系：本文是 [item94-l3-switch-rollback-runbook.md](item94-l3-switch-rollback-runbook.md) 的前置方案；隔离库演练证据见 [item94-phase1-pg16-account-drill-20261225.md](item94-phase1-pg16-account-drill-20261225.md)。
- 依据：`docs/ops/eaagp-app-role.md`、`docs/ops/gapa-r2-02-recovery.md`、`governance/db/migration-v72-asset-version-content-revoke.sql`、`governance/db/migration-v75-audit-append-only-revoke.sql`、`governance/db/migration-v77-skill-content-digest-revoke.sql`、`governance/scripts/migrate-up.mjs`、`governance/scripts/migrate-and-start.mjs`、`deploy/docker-compose.prod.yml`。

> 一句话：把“执行迁移/建对象”的 `mfg` 与“运行期 DML”的 `eaagp_app` 拆成两个账号和两套凭据；`mfg` 只用于迁移与受控运维，`eaagp_app` 只用于运行时连接，受 v72/v75/v77 收紧约束。当前生产仍以 `mfg` 运行，保护尚未落到运行连接上；切换属 phase ②，另批。

## 1. 当前状态（演练前事实）

| 项 | 现状 | 说明 |
|---|---|---|
| 迁移/所有者账号 | `mfg` | `deploy/docker-compose.prod.yml` 的 `POSTGRES_USER=mfg`；表/序列所有者，超级用户，绕过 `GRANT`/`REVOKE` |
| 运行账号 | 仍是 `mfg` | `deploy/docker-compose.prod.yml` 的 governance `DATABASE_URL` 以 `POSTGRES_USER=mfg` 与 `${POSTGRES_PASSWORD}` 连接 `postgres:5432/mfg_governance`；运行时连接是所有者/超级用户 |
| `eaagp_app` 角色 | 已由迁移器 `ensureEaagpAppRole` 按需 `CREATE ROLE eaagp_app NOLOGIN` | 非所有者、非超级用户、不能建库/建角色、不能绕 RLS；**无口令、不能登录** |
| ACL 收紧 | v72 / v75 / v77 已进入迁移清单（当前 88 条，末项 v82） | v72 收紧 `asset_version` 内容列与 `DELETE`；v75 收紧 26 张审计/追加表 UPDATE/DELETE/TRUNCATE；v77 收紧 `skill.content_digest`。这些只约束 `eaagp_app`，不约束 `mfg` |
| 迁移与运行凭据 | **同一个 `DATABASE_URL`** | 容器入口 `governance/scripts/migrate-and-start.mjs` 先用当前 `DATABASE_URL` 跑 `runMigrations()`，再 `import('../dist/index.js')` 启动 API；同一连接串同时承担迁移和运行 |

结论：在把运行时 `DATABASE_URL` 切到 `eaagp_app` 之前，v72/v75/v77 对运行中的写路径**尚未生效**（因为运行连接是所有者 `mfg`）。这是分离动机，也是 phase ② 的验收重点。

## 2. 目标状态（角色与职责分离）

| 账号 | 角色定位 | 属性 | 用途 | 凭据/配置位置 | 禁止事项 |
|---|---|---|---|---|---|
| `mfg` | 迁移/对象所有者/受控运维账号 | 现有 `POSTGRES_USER`，`SUPERUSER`、表/序列所有者 | 仅执行迁移（`migrate-up.mjs`）、建对象/授权、受控备份恢复/DBA 操作 | 仅迁移作业/运维环境使用；不进运行时容器 env；不入 git/日志/证据 | 不作为常驻运行池账号；不把长连接应用切回 `mfg` 作为常规回滚方案（事故回滚仅限受控窗口，见 L3 runbook） |
| `eaagp_app` | 运行时应用账号（运行池） | 非所有者、非超级用户、`CREATEDB=false`、`CREATEROLE=false`、`BYPASSRLS=false`、`rolinherit` 默认、无角色成员关系；生产默认 `NOLOGIN`，phase ② 部署时按受控流程改为 `LOGIN` 并设置独立口令 | governance 运行池 `DATABASE_URL` 的唯一正常账号；只做 DML：按 v72/v75/v77 的允许列/表读写 | 生产口令只来自部署密钥/受控 env（不进 git、不进镜像层、不出现在文档/日志/证据）；运行时容器 `DATABASE_URL` 只出现该角色 | 不执行 DDL/迁移/建角色/删表；不执行 `SET ROLE mfg`；不拥有对象；不把口令写进迁移 SQL |

### 2.1 权限边界（v72/v75/v77 现状；本任务不改）

- `asset_version`：`eaagp_app` 可 `INSERT`/`SELECT`、可 `UPDATE` 10 个投影列（`status`、`lifecycle_state`、`lifecycle_state_at`、`eval_status`、`approval_id`、`replaced_by_version_id`、`deprecated_at`、`deprecated_by`、`deprecation_reason`、`lifecycle_revision`）；内容列（`schema`、`deps`、`acl`、`source`、`content_digest`、`compiled_digest`、`source_digest`、`asset_type_code`、`type_schema_version`）、身份列、表级 `DELETE` 被拒 `42501`。
- `skill`：`eaagp_app` 可 `SELECT`/`INSERT`/`DELETE`（v77 未收 `DELETE`），可 `UPDATE` 除 `content_digest` 外的业务列；`UPDATE content_digest` 为 `42501`。
- 26 张审计/追加表：`eaagp_app` 保留 `SELECT`/`INSERT`，`UPDATE`/`DELETE`/`TRUNCATE` 为 `42501`；`outbox_events` 故意保留 `UPDATE`/`DELETE`（relay 需要更新 `status`/`sent_at`/`retry_count`/`last_error`）。
- `mfg` 是所有者/超级用户，绕过上述 `GRANT`/`REVOKE`；见 `docs/ops/eaagp-app-role.md`。误伤处置默认向前修，不把内容列/`DELETE` 加回可更新名单；见 `docs/ops/gapa-r2-02-recovery.md`。

### 2.2 账号分离控制点

1. **凭据分离**：`mfg` 口令与 `eaagp_app` 口令各自独立生成、独立保管、独立轮换；不得相同，不得共用 `.env.prod` 中同一变量。`eaagp_app` 口令建议 ≥32 字节随机值，SCRAM-SHA-256 存储（PostgreSQL 默认），只存放于部署密钥/受控 env；任何口令/token 不进入仓库、文档、聊天、日志或证据。
2. **连接分离**：迁移作业只拿 `mfg` 连接串；governance 运行容器只拿 `eaagp_app` 连接串。两者不得出现在同一进程环境（见 §4）。
3. **权限分离**：`eaagp_app` 不具备 DDL/建角色/切换角色能力；`mfg` 不用于应用运行池。对象所有权保持在 `mfg`，不转给 `eaagp_app`。
4. **最小权限与默认拒绝**：不新增 `GRANT`/`REVOKE`；不修改 v72/v75/v77 文本；不放宽 `BYPASSRLS`/`SUPERUSER`/`CREATE`/`DELETE`；不改 `AUTHZ_PEP_MODE`、`MARKET_*`。
5. **可审计**：可查询 `pg_stat_activity.usename` 区分迁移/运行连接；部署后运行连接应为 `eaagp_app`，不应长期出现 `mfg` 应用连接（运维/迁移短连接除外）。
6. **应急语义**：`mfg` 绕过不是常规运行权限，也不作为“让 42501 消失”的长期方案；事故回滚若临时切回 `mfg`，必须按 L3 runbook 留证、限期并另行审批修复。

## 3. 演练已验证（Phase 1，非生产）

`.tasks/in-progress/ITEM-94-PHASE1-DRILL/run-drill.mjs` 在隔离库（embedded PostgreSQL 18.4；PG16-Docker NOT RUN）确认：

- 迁移账号 `mfg` 执行 `migrate-up.mjs`：`applied=88 skipped=0 total=88`，二次运行 `applied=0 skipped=88 total=88`；`schema_migrations=88`。
- `eaagp_app` 初始为 `NOLOGIN`/无口令/非超级用户；表 0 张、序列 0 个归其所有；无角色成员关系；对 `public` 有 `USAGE` 无 `CREATE`。
- ACL 矩阵与 §2.1 一致；`mfg` 所有者绕过作为边界证据单列。
- 仅隔离库临时为 `eaagp_app` 打开 `LOGIN` 并用内存随机口令建立真实 `pg.Pool`：`current_user=session_user=eaagp_app`；`CREATE TABLE`/`CREATE ROLE`/`ALTER TABLE`/`DROP TABLE`/`SET ROLE mfg` 均 `42501`。
- 运行期正常写路径无 `42501` 误伤：`asset_version` INSERT/投影 UPDATE、`skill` INSERT/允许列 UPDATE、`asset_audit_event` 链、`asset_lifecycle_event`+投影+审计+outbox 同事务、`relayOutboxOnce` 更新 `outbox_events`，以及运行期审计/决策/记录/证据表插入。
- 预期收紧仍生效：内容列/身份列/`DELETE`/`skill.content_digest`/混合更新/26 张审计表 `UPDATE`/`DELETE`/`TRUNCATE`（78 次）均 `42501`；既有 `gapa-r2-02-audit-revoke` 回归 26 张审计表 `INSERT ok=26`。
- 明确 NOT RUN：PG16-Docker、生产 phase ② 全部动作。

## 4. phase ② 切换前必须先完成的“迁移/运行凭据拆分”（本任务不改代码/配置）

当前缺口有两层，不能再写成“改 `.env.prod` 里的 `DATABASE_URL`”。`governance/scripts/migrate-and-start.mjs` 把同一个连接串用于迁移和 API；`deploy/docker-compose.prod.yml` 把 `DATABASE_URL` 写成 `postgres://mfg:${POSTGRES_PASSWORD}@postgres:5432/mfg_governance`。`.env.prod` 没有 `DATABASE_URL` 键，复用点是 owner 口令 `POSTGRES_PASSWORD`。不得把 `POSTGRES_PASSWORD` 交给 `eaagp_app`。只改运行用户会导致：

- 启动时 `runMigrations()` 以 `eaagp_app` 连接；当前无待迁移时可能跳过，但**一旦存在待迁移文件，DDL 会因非所有者/无 `CREATE` 失败**，容器进入 fail-closed 重启循环；
- 或在迁移阶段绕过 `mfg` 角色要求，破坏“迁移账号/运行账号分离”的口径。

下面的值都是占位符，不是口令。本文件不写真实口令，也不改服务器上的 `.env.prod`。

### 4.1 精确配置单元

| 单元 | 变量 / 路径 | 谁消费 | 权限 | 轮换 | 回滚 |
|---|---|---|---|---|---|
| owner 口令 | `.env.prod` 的 `POSTGRES_PASSWORD`（保持 1 行）。该文件继续没有 `DATABASE_URL` | 只进入 postgres 服务的 `POSTGRES_PASSWORD`，供 `mfg` 使用 | 目标 mode 0600、root。本 PR 不改服务器文件 | 只按 `pg-password-rotation-runbook.md` 轮换 `mfg`。新值仍须 URL-safe（`[A-Za-z0-9_-]`），因为 compose 拼接未做 URL 编码 | 按口令轮换 runbook 恢复该行。这不是 L3 应用切换的回滚单元 |
| 迁移连接 | 变量 `MIGRATION_DATABASE_URL`。提议密钥文件 `/opt/eaagp/.runtime/security/mfg-migration.url`，内容占位 `postgres://mfg:<MIGRATION_PASSWORD_PLACEHOLDER>@postgres:5432/mfg_governance` | 只挂到一次性迁移作业或将来拆分后的迁移入口 | mode 0600、root；不进 git、不进镜像层、不进 governance 长期环境 | 与 `mfg` 口令同时换；不把新值抄到 `EAAGP_APP_PASSWORD` | 恢复该文件字节并核对 sha256。不把内容写回 `.env.prod` |
| 运行口令 | 变量 `EAAGP_APP_PASSWORD`。提议文件 `/opt/eaagp/deploy/eaagp-app.env`，唯一键占位 `EAAGP_APP_PASSWORD=<APP_PASSWORD_PLACEHOLDER>` | 只被 compose override 插进运行 `DATABASE_URL` | mode 0600。不放进 `.env.prod`，避免 `env_file: .env.prod` 把 owner 口令和应用口令一起注入 | `ALTER ROLE eaagp_app PASSWORD`（会话不回显）后只更新该文件并只重建 governance。不改 `POSTGRES_PASSWORD` | 启动命令去掉 `--env-file eaagp-app.env`。另批可把角色设回 `NOLOGIN`；不删除角色 |
| 运行 URL | 不是 `.env.prod` 的键。今天的单元是 compose 里写死的 `postgres://mfg:${POSTGRES_PASSWORD}@postgres:5432/mfg_governance`。切换单元是服务器本地 `/opt/eaagp/deploy/docker-compose.l3-eaagp-app.override.yml`（不入库），只把 governance 的 `DATABASE_URL` 覆盖为 `postgres://eaagp_app:${EAAGP_APP_PASSWORD}@postgres:5432/mfg_governance`，且不向 governance 传入 `POSTGRES_PASSWORD` | governance 进程只读 `DATABASE_URL` | mode 0600。文件里不写出口令字面量 | 随 `EAAGP_APP_PASSWORD` | 重建时不带这份 override，用户名回到 `mfg`。只恢复 `.env.prod` 不会改变用户名 |

将来的代码/配置 PR 还要让 governance 生效环境的键名里不再出现 `POSTGRES_PASSWORD`，并让迁移只读 `MIGRATION_DATABASE_URL`、API 只读 `DATABASE_URL`。缺任一变量或角色不符即 fail-closed。核对只用键名，不打印值。本任务不改这些文件。

因此 phase ② 必须选择以下一种受控方案（需要单独的代码/配置 PR 与 Owner 批准，**不在本任务执行**）：

| 方案 | 做法 | 影响面 | 建议 |
|---|---|---|---|
| **A（推荐）** | 上表四单元同时落地。迁移作业只拿 `MIGRATION_DATABASE_URL`；运行容器只拿 override 拼出的 `eaagp_app` URL 和 `EAAGP_APP_PASSWORD`。L3 生产执行与 node.win.1 72h 观察解耦，按事件驱动：前置离线准备、隔离演练与 A/C 复核 PASS 后可提请 Owner 书面审批；未获书面授权前不执行。保留对象仍保留至 2026-12-30 12:30 CST 只读复查后再议清理 | 单独 PR、非生产 LAB、Owner 窗口 | 采用 |
| B（无新代码的最小作业分离） | 用一次性迁移作业（只挂 `mfg-migration.url`）跑完 `migrate-up.mjs`，再用 override 启动 governance，并保证重启不会再以 `eaagp_app` 跑迁移 | 依赖 compose/命令 override 与运维流程；需确保不会因容器重启再次以 `eaagp_app` 执行迁移 | 可作备选；必须把“启动内迁移必须停用/不触发待迁移分支”写进窗口单并演练；不如 A 可维护 |
| 禁止 | 把 `POSTGRES_PASSWORD` 抄给 `eaagp_app`，或只改 `.env.prod` 就认为 `DATABASE_URL` 已切换 | 用户名不在 `.env.prod` 里 | 禁止 |

> 本任务只提出方案与前置条件，不改 `migrate-and-start.mjs`、`docker-compose.prod.yml`、`.env.prod` 或任何开关。

## 5. phase ② 验收口径（供 A/C 审阅，生产仍 NOT RUN）

1. 迁移作业以 `mfg` 完成且 `schema_migrations` 符合预期。governance 生效环境有 `DATABASE_URL`，用户名是 `eaagp_app`，键名列表里没有 `POSTGRES_PASSWORD`。`.env.prod` 仍然没有 `DATABASE_URL`，并且没有 `EAAGP_APP_PASSWORD`。两份口令文件只记录 sha256。
2. `pg_stat_activity` 显示 governance 运行连接 `usename=eaagp_app`；`eaagp_app` 仍非所有者/非超级用户/无 DDL；对象所有者仍 `mfg`。
3. 隔离演练覆盖正常写路径，包括 item 80 条件③的 hard 边 `SELECT ... FOR UPDATE` 与允许写入无 `42501`，内容列 UPDATE / DELETE 仍为 `42501`。Phase 1 与本准备都不代替生产验收。生产切换后的观察当前 NOT RUN。
4. 回滚单元是 override 与 `eaagp-app.env` 的 sha256，加上未改动的 `.env.prod` sha256 和镜像 digest。回滚命令见 L3 runbook §6.1，不是把 `.env.prod` 里不存在的 `DATABASE_URL` 改回去。
5. 未执行项如实标 `NOT RUN`。不得把本地 LAB、离线文档或本 PR 写成生产完成、全量验证、M4 PASS 或准入。

## 6. 风险与缓解

| 风险 | 影响 | 缓解 |
|---|---|---|
| 运行改 `eaagp_app` 后某个合法写路径被 `REVOKE` 误伤（`42501`） | 发布/审计/outbox 等写失败 | 先按 Phase 1/LAB 覆盖正常路径；生产窗口按 L3 runbook 监控并按默认向前修/回滚处理；不把放宽权限作为第一反应 |
| `migrate-and-start` 同一 URL 导致切换后迁移失败/循环 | 容器无法启动 | 先完成 §4 凭据拆分（方案 A 推荐）再切；回滚为配置级切回 |
| 口令进入仓库/日志/镜像 | 凭据泄漏 | 只存部署密钥/受控 env；不打印、不落证据；证据脱敏；独立轮换 |
| 所有者 `mfg`/超级用户绕过让人误以为 ACL 已生效 | 虚假安全感 | 以 `pg_stat_activity.usename` 和隔离库真实 `eaagp_app` 登录验证；不拿 `mfg` 当通过条件 |
| 回滚被误用为“删审计/改迁移” | 审计丢失/不可逆 | 回滚仅限配置/镜像层，不删审计、不手工改 `schema_migrations`；数据恢复走独立审批窗口 |

## 7. 参考

- [eaagp-app-role.md](eaagp-app-role.md)（角色前提、v72/v75/v77 范围与重放顺序）
- [gapa-r2-02-recovery.md](gapa-r2-02-recovery.md)（误伤定位、默认不回滚、拒绝放宽）
- [item94-phase1-pg16-account-drill-20261225.md](item94-phase1-pg16-account-drill-20261225.md)（本次隔离演练）
- [item94-l3-switch-rollback-runbook.md](item94-l3-switch-rollback-runbook.md)（L3 切换/秒级回滚 runbook）
- `docs/ops/pg-password-rotation-runbook.md`（口令轮换通用约束；`eaagp_app` 独立口令按同原则另行保管）
