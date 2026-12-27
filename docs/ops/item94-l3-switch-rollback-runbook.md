# item 94 ① / item 200：L3 运行时连接切换与秒级回滚 Runbook（PREPARED / NOT RUN）

- 日期：2026-12-25；§4/§6.1 于 2026-12-27 按 item 223 / item 94 phase ② 离线准备修订（Owner item 222 event e3240 只批准离线准备）
- PR：[#176](https://github.com/damutour0-spec/deepseek-harness/pull/176)（阶段①已合并）；本修订在其后的独立 PR，不合并
- 状态：**PREPARED / NOT RUN**。Owner 2026-12-27 18:22 CST：波次3（生产切到 `eaagp_app`、新治理镜像生产发布含 item 204 PR #180 生产只读 SQL 核对）与 node.win.1 的 72h 观察解耦，按事件驱动。前置离线准备、隔离演练与 A/C 复核 PASS 后，可随时提请 Owner 书面审批启动；仍须单窗排他、A/C 同步见证、相对窗长 cutoff。未获 Owner 书面授权前不执行，不启动远端窗口。本 PR 不执行切换，也不构成该批准。兜底不变：node.win.1 回滚点 `RBK-ITEM117-NODE-20261227-121738`、备份 191、staging、解包与 `$E` 23 文件继续保留至 **2026-12-30 12:30 CST** 做只读复查后再议清理（清理另批）；72h 保留只读复查要求保留。
- 适用：`mfg`（迁移/所有者）与 `eaagp_app`（运行池）账号分离方案落地后的 **L3 运行时连接切换**与配置级快速回滚。
- 前置方案：[item94-mfg-eaagp-app-account-separation-plan.md](item94-mfg-eaagp-app-account-separation-plan.md)；演练证据：[item94-phase1-pg16-account-drill-20261225.md](item94-phase1-pg16-account-drill-20261225.md)。

> 术语：本文的 **L3** 指账号分离三层中的**运行时连接层**：L1 角色/ACL 迁移（v72/v75/v77）、L2 账号/凭据分离（`mfg` 迁移 vs `eaagp_app` 运行）、**L3 治理面运行池 `DATABASE_URL` 切到 `eaagp_app` 及配置级回滚**。它与产品评估指标 L0–L3 无关。
>
> 一句话：切换本身只改运行时数据库凭据/连接，不改 schema、不删数据；回滚因此可以只回配置与容器（不依赖 DB dump 恢复），目标秒级。**生产窗口、L3 切换与计时均 NOT RUN，须 Owner 另批。**

## 1. 范围与红线

- 本 runbook 仅用于 **生产 phase ②** 经 Owner 书面批准的受控窗口；当前生产仍以 `mfg` 运行，**不得擅自执行本文任何写操作**。
- 不在本 runbook 中执行：代码/迁移发布、ACL 放宽、删审计、改 `schema_migrations`、改 `AUTHZ_PEP_MODE`、开 `MARKET_*`、改节点/ERP/QMS 配置。
- 不把口令/token 写入仓库、文档、聊天、日志或证据；命令中的口令一律来自部署密钥/受控 env，不打印。证据中只记录脱敏后的连接用户名/角色/计数/时间/哈希。
- 先决条件不满足时 **STOP**，不得跳过。

## 2. 先决条件（开窗前逐项确认）

| # | 条件 | 证据/检查 | 不满足处置 |
|---|---|---|---|
| P0 | 波次3（L3 生产切 `eaagp_app`、新治理镜像生产发布含 item 204 PR #180 生产只读 SQL 核对）与 node.win.1 72h 观察已解耦，按事件驱动。前置离线准备、隔离演练与 A/C 复核 PASS，且 Owner 已书面批准本次窗口（单窗排他、A/C 同步见证、相对窗长 cutoff）。未获该书面授权不得开窗。保留对象的 2026-12-30 12:30 CST 只读复查不是本次切换硬门禁 | 离线准备、隔离演练、A/C 复核 PASS 与 Owner 书面批准。本 PR 不是该批准，也不执行切换。回滚点 `RBK-ITEM117-NODE-20261227-121738`、备份 191、staging、解包与 `$E` 23 文件继续保留至该时点做只读复查，清理另批 | **STOP** |
| P1 | Owner 书面批准本次 phase ② 窗口、范围（仅 L3 运行时切换 + 回滚）、操作人、复核人、止损决定人、记录人；A/C 只见证 | 变更单/窗口单 | **STOP** |
| P2 | **迁移/运行凭据拆分已落地**：`MIGRATION_DATABASE_URL` 只给迁移作业；运行 URL 来自 `docker-compose.l3-eaagp-app.override.yml` + `EAAGP_APP_PASSWORD`；`POSTGRES_PASSWORD` 不进入 governance，也不交给 `eaagp_app`。`.env.prod` 仍无 `DATABASE_URL`。`migrate-and-start` 不会以 `eaagp_app` 执行待迁移文件 | 代码/配置 PR、LAB 证据、窗口单 | **STOP**（见账号分离方案 §4） |
| P3 | 当前迁移已全部应用、无待迁移 | 只读查询 `schema_migrations` 计数与末项（当前基线 88 / v82）；确认本次不夹带新迁移 | **STOP** |
| P4 | `eaagp_app` 角色/ACL 基线符合 v72/v75/v77（非所有者、非超级用户、NOLOGIN 时无口令） | 只读 catalog 查询（见 §3） | **STOP** |
| P5 | `eaagp_app` 独立口令已按部署密钥流程生成并注入受控环境（不是 `mfg` 口令，不在 git/镜像/历史明文） | 密钥系统记录；不打印值 | **STOP** |
| P6 | 运行时 `.env.prod` 与当前镜像 digest 已记录，`.env.prod` 逐字节备份并核对 sha256 | `sha256sum`、镜像 inspect；备份路径与访问权限 0600 | **STOP** |
| P7 | LAB/隔离环境已覆盖“正常写路径无 42501 误伤 + 预期收紧仍 42501”（至少 Phase 1 证据），且回滚命令就绪 | 本文 §6 + Phase 1 证据 | **STOP** |
| P8 | 观测/告警/沟通就绪：healthz、5xx、42501 日志检索、outbox/审计写入观察、值班/见证人 | 窗口单 | **STOP** |
| P9 | 变更前只读基线：healthz 200、容器 running/restart 0、`pg_stat_activity` 无异常、AUTHZ/MARKET 未改 | 只读输出（脱敏） | **STOP** |

## 3. 切换前只读预检（不改任何东西）

> 以下命令在治理面主机执行（按实际目录/容器名调整），输出均需脱敏后入证据。不要把 `DATABASE_URL` 或任何口令打印到终端/证据。

1. 基线记录（脱敏）：
   - `healthz` 连续 200、`docker ps` 容器状态、镜像 digest（`docker image inspect -f '{{.Id}}' <image>`）。
   - `.env.prod` 权限与 sha256；**逐字节备份**到 root-only 目录（如 `/opt/eaagp/backups/l3-<window>/env.prod.pre`，0600），再次 sha256 核对一致。
   - 记录 `AUTHZ_PEP_MODE`/`MARKET_*` 当前状态（只记录存在/不存在，不打印值）。
2. 迁移与角色预检（只读 SQL，使用 `mfg` 的只读会话或容器内 `psql -U mfg -d mfg_governance`；证据只保留脱敏结果）：
   - `SELECT count(*) FROM schema_migrations;` 与末项（预期 88 / `migration-v82-...`）。
   - 角色属性：`SELECT rolname, rolsuper, rolcanlogin, rolcreatedb, rolcreaterole, rolbypassrls FROM pg_roles WHERE rolname IN ('mfg','eaagp_app');`（切换前 `eaagp_app` 应 `rolcanlogin=false`）。
   - 所有权/成员关系：`eaagp_app` 拥有表/序列 0；`eaagp_app` 无角色成员关系。
   - ACL 关键点：26 张审计/追加表仅 SELECT/INSERT；`asset_version` 内容列 UPDATE=false、投影列=true；`skill.content_digest` UPDATE=false；`outbox_events` UPDATE=true。
   - 现有连接：`SELECT usename, application_name, state, count(*) FROM pg_stat_activity WHERE datname='mfg_governance' GROUP BY 1,2,3;`（仅聚合，不打印连接串）。
3. 预检结果与窗口单逐项勾选；任一不符 → STOP。

## 4. L3 切换步骤（生产窗口；本次 NOT RUN）

> 本节是 runbook，不是本次授权。容器名使用 2026-12-01 只读基线里的 `deploy-postgres-1` 与 `deploy-governance-1`；开窗时先核对实际名称。工作目录为 `/opt/eaagp/deploy`。命令里不出现口令值。

1. **冻结变更面**：窗口内禁止其他部署、迁移、配置和开关变更（单窗排他）。记录 `T0`。确认 P0：前置离线准备、隔离演练与 A/C 复核已经 PASS，Owner 书面批准已在窗口单上，且本窗口有 A/C 同步见证和相对窗长 cutoff。node.win.1 保留对象的 2026-12-30 12:30 CST 72h 只读复查不是本切换的硬门禁。未获书面授权则 STOP。
2. **职责**：操作人执行下列命令；复核人核对命令文本、override 与 `eaagp-app.env` 的 sha256，并确认 override 没有把 `POSTGRES_PASSWORD` 交给 `eaagp_app`；止损决定人在触发条件出现时宣布回滚；记录人写入脱敏证据；A/C 只见证，不发批准、不在生产主机上执行写命令。
3. **准备独立运行口令**：在不回显的数据库会话里执行 `ALTER ROLE eaagp_app LOGIN PASSWORD`，口令只写入 `/opt/eaagp/deploy/eaagp-app.env` 的 `EAAGP_APP_PASSWORD`。该值不得等于 `.env.prod` 的 `POSTGRES_PASSWORD`。核对 `rolcanlogin=true`，`rolsuper` / `rolcreatedb` / `rolcreaterole` / `rolbypassrls` 仍为 false。不修改 `.env.prod`。
4. **放置切换单元**：写入 mode 0600 的 `/opt/eaagp/deploy/docker-compose.l3-eaagp-app.override.yml`，只覆盖 governance 的 `DATABASE_URL` 为 `postgres://eaagp_app:${EAAGP_APP_PASSWORD}@postgres:5432/mfg_governance`。不要在 `.env.prod` 里新增 `DATABASE_URL`：这个文件今天没有该键，用户名写在 compose 里。迁移作业另行使用 `MIGRATION_DATABASE_URL`，不进入这个 override。记录两份新文件的 sha256，不记录内容。
5. **连接排空**（先停应用，再处理在途事务）：
   - 只读查看：`docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -c "SELECT pid, usename, state, wait_event_type, wait_event, now()-xact_start AS xact_age FROM pg_stat_activity WHERE datname='mfg_governance' AND pid<>pg_backend_pid() ORDER BY xact_start NULLS LAST;"`。预期是脱敏后的行集，无连接串。
   - 排空：`docker stop --time 20 deploy-governance-1`。预期退出码 0，容器在 20 秒内停止。
   - 在途：`docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -c "SELECT count(*) AS idle_in_transaction FROM pg_stat_activity WHERE datname='mfg_governance' AND state='idle in transaction';"`。预期 `idle_in_transaction=0`。若非 0，最多再等 30 秒重查；仍非 0 则 STOP，除非止损决定人与复核人同意后才进入终止。
   - 终止残留的客户端后端（不终止本会话、autovacuum、复制）：`docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -c "SELECT pid, pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='mfg_governance' AND backend_type='client backend' AND application_name<>'psql' AND pid<>pg_backend_pid();"`。预期每个残留后端一行 `t`，随后同一查询的客户端后端数为 0。调用方对中断连接自行重试；本步骤不代替应用层幂等。
   - 可观测：记录 stop 的退出码、`idle_in_transaction`、终止行数，以及随后 health 代理从 200 变为不可用。不把查询正文里的字面量写入证据。
6. **只重建 governance 容器，不构建镜像**：`docker compose -f docker-compose.prod.yml -f docker-compose.l3-eaagp-app.override.yml --env-file .env.prod --env-file eaagp-app.env up -d --no-deps --no-build --force-recreate governance`。`--no-build` 禁止在本步骤构建或更换镜像。不重建 postgres，不 `docker compose pull`，不启动远端 LAB。记录 `T1`（命令发出）和 `T2`（healthz 连续 200）。镜像重建或镜像回滚不属于本命令。波次3若包含新治理镜像生产发布（含 item 204 PR #180 生产只读 SQL 核对），与 node.win.1 72h 观察解耦，仍须写在单独的 Owner 书面批准里，并先记录旧镜像 id。未获该书面授权前不换镜像。本 PR 不批准换镜像。保留对象继续保留至 2026-12-30 12:30 CST 只读复查。
7. **旧 `mfg` 凭据**：`POSTGRES_PASSWORD` 继续只服务于 postgres 角色 `mfg` 和迁移密钥。成功切换后不得留在 governance 容器环境里，也不得长期作为运行池账号。回滚可以暂时恢复 `mfg` 运行连接，但那是事故路径，必须限时并另开窗口，不能把 owner 凭据留在应用容器里当稳态。
8. **切换后验证（全部通过才算切换成功；任一失败按 §6 回滚）**：

| # | 检查 | 通过标准 |
|---|---|---|
| V1 | healthz / 容器 | 连续 200（观察窗内）；容器 running、restart 0；无启动断言失败 |
| V2 | 运行连接身份 | `pg_stat_activity` 中 governance 应用连接 `usename=eaagp_app`；迁移/运维短连接可为 `mfg`，不应持续存在 `mfg` 应用池连接 |
| V3 | 无未预期 42501 | 日志中 `42501` 仅出现在预期收紧（如手工越权探针/负向测试）；正常读写/发布/审计/outbox 无新增 `42501`；有异常即停 |
| V4 | 迁移/配置未变 | `schema_migrations` 计数与末项不变；`AUTHZ_PEP_MODE`/`MARKET_*` 未变；镜像 digest 为批准值 |
| V5 | 运行面健康 | 5xx 为 0 或阈值内；outbox relay 正常更新/无堆积异常；审计/决策/记录写入继续（按既有只读观测）；无认证异常激增 |
| V6 | 角色/ACL 未放宽 | `eaagp_app` 仍非所有者/非超级用户/无 DDL；v72/v75/v77 关键权限未变 |
| V7 | 观测与留证 | 记录 `T0/T1/T2`、切换窗口、操作人/见证人、验证输出（脱敏）、任何偏差 |

9. **观察窗**：按窗口单观察（建议至少 30–60 分钟；期间无未预期 42501、5xx、审计/outbox 中断）。关窗记录最终状态；若需延长，另行记录。不得把本次观察写成生产完成、全量验证、M4 PASS 或准入。

## 5. 触发回滚的条件（任一满足即按 §6 处置，不等待）

- 正常业务写路径出现未预期 `42501`（内容列/审计表/outbox 正常写入被拒、发布/冻结/审计失败）；
- healthz 非 200，容器重启/循环，或启动失败；
- 5xx/认证失败/超时异常激增，且与本次切换相关或无法归因；
- outbox relay 停滞/堆积、审计写入中断或数据不一致迹象；
- 运行连接未使用 `eaagp_app`（配置未生效）或出现无法解释的 `mfg` 运行池连接；
- 操作人/见证人/回滚责任人判定需要中止，或窗口超时/人员不齐。

> 顺序：先停止影响扩大（如必要时停止治理面流量/滚动重启由批准命令），再执行 §6。回滚决定人按窗口单；A/C 见证不代替批准。

## 6. 秒级回滚（配置级，不删数据、不改迁移/权限）

> 设计性质：L3 切换只改变运行凭据/连接配置；`mfg` 仍是表所有者/超级用户，且 v72/v75/v77 从未改数据/schema。因此回滚只需**恢复切换前配置并重建治理面容器**，不需要 DB dump 恢复、不需要把内容列 `GRANT` 回来、不需要改 `schema_migrations`。目标为配置回切 + 容器重建 + healthz 恢复在**秒级**完成；**实际生产耗时 NOT RUN，未实测不得写成 SLA**。

### 6.1 L3-R1：配置回滚（首选；本次 NOT RUN）

回滚单元是**去掉 override 和 `eaagp-app.env` 后重建 governance**。`.env.prod` 没有 `DATABASE_URL`，默认切换也不改这个文件，所以恢复 `.env.prod` 不会把用户名改回 `mfg`。用户名在 `docker-compose.prod.yml` 里，去掉 override 后才会回到 `postgres://mfg:${POSTGRES_PASSWORD}@postgres:5432/mfg_governance`。

1. 记录 `R0` 和触发原因。止损决定人宣布回滚，操作人执行，复核人核对命令，记录人留证，A/C 只见证。
2. 若 `.env.prod` 的 sha256 与切换前一致，不要改它。只有该文件被误改时，才用切换前的逐字节备份恢复并再核对 sha256。恢复后它仍然不应该出现 `DATABASE_URL` 或 `EAAGP_APP_PASSWORD`。
3. 按 §4 的排空顺序停止当前 governance，确认 `idle in transaction` 为 0，再按同一 `pg_terminate_backend` 语句清理残留客户端后端。
4. 回滚命令（不构建、不重建 postgres、不换镜像）：`docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --no-deps --no-build --force-recreate governance`。不要再传入 `-f docker-compose.l3-eaagp-app.override.yml` 或 `--env-file eaagp-app.env`。
5. 验证：healthz 连续 200；容器 running、restart 0；记录 `R1`（命令发出）与 `R2`（healthz 200）。`pg_stat_activity` 中 governance 应用连接 `usename=mfg`。正常读写、审计和 outbox 恢复。`schema_migrations` 与审计链只做只读核对。不 `DROP`、不 `GRANT`、不删除审计。governance 环境键名里可以再次出现 `POSTGRES_PASSWORD`，因为这是切回现行 compose 的事故状态；关窗记录必须写明这不是稳态，owner 口令不得长期留在运行容器。
6. 证据只记 sha256、退出码、`usename` 计数、`42501` 计数、时刻和人员。不记口令或 URL 原值。镜像 id 应与切换前相同。若一份更晚的单独批准真的换过镜像，镜像回滚才是把容器指回切换前记录的镜像 id，并且那份批准不在本 PR 里。

### 6.2 回滚后收口（可审批后追加，不属于秒级恢复本身）

- 若本次只做配置回滚并保持 `mfg` 运行，`eaagp_app` 的 `LOGIN`/口令可经批准复位为 `NOLOGIN` 并清理临时密钥（不删除角色、不改 v72/v75/v77、不删审计）；记录处置时刻与操作人。
- 修复导致回滚的问题（按 `gapa-r2-02-recovery.md` 默认向前修/另开 PR），重新评审后再申请新窗口；**不在同一窗口反复盲切**。
- 不得把 `mfg` 长期运行当作“已修复”；保护仍未落到运行连接上，需另排 window 重试。

### 6.3 其他层级（非本 runbook 的秒级回滚）

| 层级 | 场景 | 做法 | 备注 |
|---|---|---|---|
| L3-R2 镜像回滚 | 仅当本次窗口同时包含镜像/代码变更并失败 | 回切切换前镜像 tag，保持配置回滚 | 若未改镜像不需要；仍不得把 DB dump 当代码回滚 |
| L3-R3 数据恢复 | 出现数据损坏/误删（账号切换本身不应造成） | 停写 → 按另行批准的备份恢复流程（隔离验证后） | 属独立灾难恢复审批，**不是秒级回滚**，不在本窗口常规路径 |
| 权限放宽 | 误伤排查 | **禁止**作为回滚：默认不把内容列/`DELETE` 加回；按 `gapa-r2-02-recovery.md` 定位并向前修 | Human 另行决定 |

## 7. 停止点（STOP）

- §2 任一先决条件不满足（尤其 P2 凭据拆分未落地、P3 有待迁移、P4 ACL 基线不符、P6 备份未校验）；
- 切换/回滚命令输出中出现非预期错误、容器反复重启、healthz 不恢复；
- 发现未登记的配置/镜像/环境变化、`AUTHZ_PEP_MODE`/`MARKET_*` 被改；
- 人员不齐/见证缺失/窗口超时/无法取得回滚批准人确认；
- 任一触发回滚的条件出现而未闭环。

## 8. 证据清单（窗口内留存，脱敏后归档）

| 证据 | 内容 | 脱敏要求 |
|---|---|---|
| 窗口授权 | Owner 批准、窗口 ID/时间、操作人/见证人/回滚责任人 | 不含口令/token |
| 切换前基线 | `.env.prod` sha256、备份 sha256、镜像 digest、迁移计数/末项、角色/ACL、healthz、`pg_stat_activity` 聚合 | 不打印 `DATABASE_URL`/口令 |
| 切换操作 | 命令、时刻 `T0/T1/T2`、配置变更摘要（只写用户名变化，不写口令） | 不写口令/连接串原值 |
| 切换后验证 | V1–V7 逐项输出、观察窗计数/日志脱敏摘要 | 仅脱敏指标/错误码/用户名 |
| 回滚（若触发） | 触发原因、`R0/R1/R2`、耗时、回滚前后 sha256、验证输出 | 同上 |
| 关窗记录 | 最终状态（保持新连接或已回滚）、残余风险、后续行动、负责人 | 不称生产验收超范围 |

## 9. 残余风险与不声称

- **NOT RUN**：生产 L3 切换、生产 `ALTER ROLE eaagp_app LOGIN`/口令设置、生产回滚和计时均未执行；Phase 1 只做本地隔离演练（embedded PG 18.4；PG16-Docker NOT RUN）。
- **秒级不是 SLA**：本 runbook 给出配置级回滚的机制与时序目标；实际耗时取决于主机/ Docker/容器启动/健康检查，须在批准窗口实测并记录，未测不得宣称。
- **依赖 P2 凭据拆分**：当前 `migrate-and-start.mjs` 与运行共用 `DATABASE_URL`，若未完成拆分就切 `eaagp_app`，下一迁移会失败；本任务不改代码/配置，P2 需单独授权 PR/窗口。
- **误伤与恢复**：若生产出现 `42501`，先区分预期收紧（内容列/审计表写保护）与真正误伤；默认向前修，不通过放宽权限/切回 `mfg` 长期掩盖。
- 不改变生产准入、M4、`MARKET_*`、`AUTHZ_PEP_MODE` 或任何既有门禁状态。
