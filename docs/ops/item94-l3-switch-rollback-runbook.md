# item 94 ① / item 200：L3 运行时连接切换与秒级回滚 Runbook（PREPARED / NOT RUN）

- 日期：2026-12-25
- PR：[#176](https://github.com/damutour0-spec/deepseek-harness/pull/176)
- 状态：**PREPARED / NOT RUN（生产 phase ②，未获授权，本任务不执行）**。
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
| P1 | Owner 书面批准本次 phase ② 窗口、范围（仅 L3 运行时切换 + 回滚）、操作人/见证人、回滚责任人 | 变更单/窗口单 | **STOP** |
| P2 | **迁移/运行凭据拆分已落地**：方案 A（`MIGRATION_DATABASE_URL` 给迁移、`DATABASE_URL` 给运行）或经 Owner 批准的等效方案；`migrate-and-start` 不会以 `eaagp_app` 执行待迁移文件 | 代码/配置 PR、LAB 证据、窗口单 | **STOP**（禁止仅改 `DATABASE_URL` 直接切，见账号分离方案 §4） |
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

> 具体命令以经批准的部署包为准；下面给出最小可审计步骤。若方案 A 需要新镜像/新入口，按部署包先构建/部署；切换前仍须满足 §2。

1. **冻结变更面**：窗口内禁止其他部署/迁移/配置/开关变更；记录开始时刻 `T0`（UTC/CST）。
2. **准备 `eaagp_app` 登录凭据（密钥注入）**：
   - 使用部署密钥系统生成/注入独立随机口令；仅在受控数据库会话（不经 shell 历史、不落盘明文）执行 `ALTER ROLE eaagp_app LOGIN PASSWORD ...`，并确认 `rolcanlogin=true`、其余高危属性仍为 false。
   - 不把口令发到聊天/工单/证据；不在命令回显中出现。
3. **写入运行时连接配置**：
   - 将治理面运行配置中的 `DATABASE_URL` 设为 `eaagp_app` 角色连接 `postgres:5432/mfg_governance`；口令由受控密钥流程注入，不写入 git/文档/证据，连接串原值不落证据。
   - 确认迁移步骤只使用 `mfg` 的迁移凭据（方案 A 的 `MIGRATION_DATABASE_URL` 或等效流程），且**不会**以 `eaagp_app` 执行迁移。
   - 复核 `.env.prod`/生效 env：只有 `DATABASE_URL` 用户名变化，`AUTHZ_PEP_MODE`/`MARKET_*`/迁移清单/镜像其他配置未变。
4. **重建治理面容器（不 build）**：
   - 使用批准命令（示例）：`docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --no-deps --no-build governance`。
   - 记录 `T1`（recreate 发出）与 `T2`（healthz 200）。
5. **切换后验证（全部通过才算切换成功；任一失败按 §6 回滚/停窗）**：

| # | 检查 | 通过标准 |
|---|---|---|
| V1 | healthz / 容器 | 连续 200（观察窗内）；容器 running、restart 0；无启动断言失败 |
| V2 | 运行连接身份 | `pg_stat_activity` 中 governance 应用连接 `usename=eaagp_app`；迁移/运维短连接可为 `mfg`，不应持续存在 `mfg` 应用池连接 |
| V3 | 无未预期 42501 | 日志中 `42501` 仅出现在预期收紧（如手工越权探针/负向测试）；正常读写/发布/审计/outbox 无新增 `42501`；有异常即停 |
| V4 | 迁移/配置未变 | `schema_migrations` 计数与末项不变；`AUTHZ_PEP_MODE`/`MARKET_*` 未变；镜像 digest 为批准值 |
| V5 | 运行面健康 | 5xx 为 0 或阈值内；outbox relay 正常更新/无堆积异常；审计/决策/记录写入继续（按既有只读观测）；无认证异常激增 |
| V6 | 角色/ACL 未放宽 | `eaagp_app` 仍非所有者/非超级用户/无 DDL；v72/v75/v77 关键权限未变 |
| V7 | 观测与留证 | 记录 `T0/T1/T2`、切换窗口、操作人/见证人、验证输出（脱敏）、任何偏差 |

6. **观察窗**：按窗口单观察（建议至少 30–60 分钟；期间无未预期 42501、5xx、审计/outbox 中断）。关窗记录最终状态；若需延长，另行记录。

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

### 6.1 L3-R1：配置回滚（首选，秒级）

1. 记录回滚开始时刻 `R0` 与触发原因（关联 V 项/日志/时刻）。
2. 将 `.env.prod` 用 §3 的逐字节备份恢复（保留权限），核对 `sha256` 与切换前完全一致；确认 `DATABASE_URL` 回到 `mfg`（或切换前批准值），`AUTHZ_PEP_MODE`/`MARKET_*` 未被改动。
3. 使用同一批准命令重建治理面容器（不 build）：
   `docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --no-deps --no-build governance`
4. 等待/验证：
   - healthz 连续 200；容器 running、restart 0；
   - 记录 `R1`（回滚命令发出）与 `R2`（healthz 200），计算 `R2 - R1` 与窗口耗时；
   - `pg_stat_activity` 显示 governance 应用连接 `usename=mfg`（恢复切换前行为）；
   - 正常读写/审计/outbox 恢复；无新增异常 42501；
   - `schema_migrations`、关键表行数/审计链未被删除或改写（只做只读核对；不删审计/不改迁移/不 `DROP`/不 `GRANT` 放宽）。
5. 证据：回滚前后 `.env.prod` sha256、容器 inspect、healthz 输出、`pg_stat_activity` 脱敏租户聚合、日志脱敏片段、时刻与耗时、操作人/见证人/决定人。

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
