# PG 口令轮换 Runbook（`POSTGRES_PASSWORD` / role `mfg`）

- 状态：**PREPARED / NOT RUN**（2026-12-01 v0.3：Human 已同意 PG 口令轮换使用**单独维护窗口**
  （仅窗口隔离，**执行未放行**）；补第二次只读复核（§1.5）、审计查询工具依赖（§1.2/§2.6）、
  单独窗口排期约束（§2.7）、OBS-1/OBS-2、AP-0 与 G-9/G-10。**未生成、未修改、未轮换任何口令**）
- 版本：v0.3（2026-12-01）
- 日期：2026-12-01
- 触发：任务输入表明 `POSTGRES_PASSWORD` 明文**曾在工具输出中出现**；本轮未再次读取/打印该值，
  也未确认扩散范围。按“可能已暴露”处理，轮换前先评估，轮换后旧口令立即失效。
- 对象：生产 PostgreSQL 16.16 容器 `deploy-postgres-1`，数据库 `mfg_governance`，角色 `mfg`
- 关联：
  - [只读基线](2026-12-01-d3-pg-readonly-baseline.md)
  - [Post-P1 未完成项 §4.2 PG-PWD](post-p1-open-items.md)
  - 部署 compose：[`deploy/docker-compose.prod.yml`](../../deploy/docker-compose.prod.yml)
  - 环境模板：[`deploy/.env.prod.example`](../../deploy/.env.prod.example)
  - 相邻但**互斥**的生产变更：[D3 生产应用 runbook](d3-production-apply-runbook.md)

> **本文不包含旧口令或新口令明文，也不授权执行轮换。**
> 轮换是生产变更：必须取得 §3 的授权、在维护窗口内由两人执行，并保留回滚口令。

**快速索引**：[1 事实](#1-范围与当前事实) · [1.5 二次复核](#15-2026-12-01t0538z-二次只读复核本次新增) ·
[2 影响/风险/生成/顺序](#2-影响与风险) · [2.7 单独窗口](#27-单独窗口与排期约束本次新增) ·
[3 授权](#3-授权点与前置条件) · [4 备份](#4-备份变更前) ·
[5 步骤](#5-轮换步骤维护窗口) · [6 旧口令失效](#6-旧口令失效确认与副本处置) ·
[7 回滚](#7-回滚) · [8 演练](#8-演练计划不触碰生产) ·
[9 证据](#9-证据与台账) · [10 风险](#10-风险与未决) ·
[11 NOT RUN](#11-当前-not-run-声明) · [12 执行前清单](#12-执行前检查清单pre-flightt-24h-起) ·
[13 窗口 checklist](#13-窗口-checklistt-60m--t-0--收尾)

## 1. 范围与当前事实

### 1.1 资产

| 项 | 值 |
|---|---|
| 容器 | `deploy-postgres-1`（`postgres:16`，本地镜像 id `dd2bf3ce2dc8`，**无发布端口**） |
| 数据库 / 角色 | `mfg_governance` / `mfg`（superuser、可登录、无 `rolvaliduntil`） |
| 口令来源 | `/opt/eaagp/deploy/.env.prod` 的 `POSTGRES_PASSWORD=`（恰好 1 行；**.env.prod 内没有 `DATABASE_URL`**） |
| 消费方式 | compose 把同一值注入 `postgres` 容器环境，并拼成 governance 的 `DATABASE_URL=postgres://mfg:${POSTGRES_PASSWORD}@postgres:5432/mfg_governance`（**未做 URL 编码**，见 §2.4） |
| 加密 | `password_encryption=scram-sha-256`（`\password` 生成 SCRAM 校验子，明文不过网） |
| 连接面 | 容器内 socket / `127.0.0.1` / `::1` 为 **trust**；其他地址（含 compose 网络 governance → `postgres`）为 **scram-sha-256**（`pg_hba_file_rules` 7 条，见 §1.3） |
| 数据量 | 142 MB（其中审计表 `runtime_audit_event` 35 MB / 59,204 行）；`public` 表 168；`schema_migrations` 69 条（2026-12-01T05:38Z 二次复核；首次核对为 141 MB） |
| 当前轮换证据 | **无**（`PREPARED / NOT RUN`；窗口已同意单独开窗，执行未放行） |

### 1.2 谁在用这个口令

| 使用方 | 是否受口令变更影响 | 说明 |
|---|---|---|
| governance 容器（`pg` 连接池、启动迁移） | **是** | compose 网络 TCP + scram；口令不匹配 → 新连接 `28P01`，DB 相关 API 5xx；启动迁移失败则**不监听** |
| `postgres` 容器自身 env | 是（仅运行态） | `POSTGRES_PASSWORD` 只在**首次初始化 `pgdata`** 时用于建角色；对已有卷重建不改角色口令。重建的目的是让运行态 env 与真实口令一致，避免未来灾难恢复用旧值 |
| 容器内 `docker exec ... psql -U mfg` | 否 | 本地 socket 为 trust；这是**救援路径**，不验证口令 |
| 宿主运维脚本 | 否（跟随新值） | 读 `.env.prod` 新值后自动生效；服务器上现存 `check-market-integrity.mjs`、`post-p1-*.mjs` 均为一次性脚本，读 `DATABASE_URL`，须在容器内/经 `docker exec -e DATABASE_URL` 运行 |
| 审计查询（`GET /audit/events` API、只读 SQL） | 间接 | API 走 governance 的 `pg` 连接池（同一 `DATABASE_URL`），治理面停止期间不可用（`401/502`），审计数据本身不丢；只读 SQL 走本地 trust，不受口令影响。实测（2026-12-01T05:38Z）未认证 `GET /audit/events` 返回 **401**；宿主**没有**独立审计查询客户端 |
| node-agent / 节点 | 否（间接） | 不直连 PG，只经治理 API；治理面中断时任务轮询/上报失败，可重试 |
| Caddy / Console 静态资源 | 否 | 不连 PG；governance 停止时反代返回 502，静态文件不受影响 |
| nats / QMS MySQL / RAGFlow / ERP Oracle | 否 | 各自独立凭据/SecretRef，与本口令无关 |
| 备份/监控脚本 | 视实现 | 服务器上 `healthcheck.sh` **不连 PG**；无 cron/systemd 定时任务（见 §1.3） |
| bash history / 终端滚动 / 工单 / 聊天 | 是（历史副本） | 轮换**不能**清理这些副本，只能让旧值失效（§6） |

> 注意：`deploy/collect-p07-evidence.sh` 等历史脚本内写死了 `mfg:mfg`（本地/历史默认），
> **不是生产口令**；轮换后不要用它做验证。

### 1.3 2026-12-01 只读核对结果（本次新增）

核对方式：SSH 只读命令 + `psql` 只读查询；**未读取/未打印任何口令值**，仅做键名、字符集、
长度桶与结构判断（不用 `docker inspect`(整体)、`compose config`、`printenv` 直接输出）。

| 项 | 实测 | 含义 |
|---|---|---|
| PG 版本 | `PostgreSQL 16.16 (Debian 16.16-1.pgdg13+1)` | 与基线一致 |
| 容器状态 | postgres `Up 6 days (healthy)`、restarts=0；governance `Up 4 hours`、restarts=0、**无 healthcheck**；nats、caddy 在跑 | governance 不能用 `docker inspect .State.Health` 判定 |
| 数据库 | `mfg_governance` 141 MB；`public` 表 168；`schema_migrations`=69 | 变更前基线（§5 Step 0 需复核） |
| 角色 | `mfg`：`rolsuper=t`、`rolcanlogin=t`、`rolvaliduntil` 为空；除内置角色外**只有它可登录** | 轮换只影响 mfg 一个身份 |
| 加密 | `password_encryption=scram-sha-256` | `\password` 存 SCRAM 校验子 |
| pg_hba | ①`local all all trust` ②`host all all 127.0.0.1 trust` ③`host all all ::1 trust` ④–⑥ replication trust ⑦`host all all all scram-sha-256` | 本地/回环 trust=救援路径；**跨容器 TCP 才验证口令** |
| 连接池上限 | `max_connections=100`；当前 mfg 连接 2（`172.18.0.4`=governance，idle/active）+ 1 条 local psql | 重建不会打满；无需先调池 |
| 网络 | postgres 无发布端口；compose 网络 `deploy_default`；governance 地址 `172.18.0.4` | 宿主无 TCP 客户端，只有容器网络内客户端能用口令 |
| `.env.prod` | 2869 B、mode **664** `cocomao:cocomao`；44 个键；`POSTGRES_PASSWORD` 恰好 1 行；**无 `DATABASE_URL` 键** | 口令唯一权威源；权限待 AP-1 收紧（§2.2） |
| compose | `docker-compose.prod.yml` 8895 B、mode **666** `cocomao:cocomao` | 同上 |
| 口令形态 | 仅 `[A-Za-z0-9_-]`、长度 ≥32（只判字符集与长度桶，**不记录值**） | 现值本身可安全拼进 URL；新值必须保持同一约束 |
| 容器 env 键 | postgres：`POSTGRES_USER/POSTGRES_PASSWORD/POSTGRES_DB` + 镜像自带；governance：**同时含 `DATABASE_URL` 与 `POSTGRES_PASSWORD`**（`env_file: .env.prod` 注入，应用代码只读 `DATABASE_URL`） | 两个容器都需重建，运行态 env 里才不再有旧值 |
| `DATABASE_URL` 结构 | `host=postgres` `port=5432` `db=/mfg_governance` `user=mfg`；**无 `%`**；`@` 计数 1；`new URL()` 解析成功 | 证实 compose **未 URL 编码**（§2.4） |
| 健康 | `healthz=200`（`127.0.0.1:8080`）；`long_tx=0`；`lock_waiters=0` | `/healthz` 是静态端点，**不代表 DB 可用** |
| 宿主消费者 | 无 crontab（root 空、`/etc/cron.d` 仅系统项）、无 systemd 单元、无发布端口 | 轮换无宿主侧配置文件要改 |
| 容器来源 | postgres 的 compose 标签含 `docker-compose.override.yml`，**该文件现已不存在**；但其 env 键 / 挂载（`deploy_pgdata` + `schema.sql:ro`）/ 端口（无）/ 网络（`deploy_default`）与 `docker-compose.prod.yml` **完全一致**；governance 标签只有 prod compose | 可用 prod compose 单独重建；仍列为 §12 门禁 **G-7**（重建前后比快照） |
| 旧口令副本 | `/opt/eaagp/deploy/.env.prod.bak-*` 共 4 个（mode `664`/`664`/`600`/`644`，其中 `-p1-…` 是 `root:root 644`） | 旧值失效后仍需处置（含其他 secret，§6.3） |
| 治理镜像 | `deploy-governance` @ `sha256:1e01f243…`；容器内 `node v22.23.5`、工作目录 `/app`、`node_modules/pg` 存在、**无 psql** | §5 Step 7.2 用 `node -e` + `pg` 做 TCP 探针；§5 Step 7.3 用 `postgres:16` 临时容器 |

> 2026-12-01T05:38Z 二次复核发现两处漂移：数据量 141 → 142 MB；宿主新增 cocomao 的每日巡检 cron。
> 另有一处待解释的整体重写（`.env.prod` mtime=ctime 2026-12-01T01:45:21Z）。详见 §1.5 的 OBS-1/OBS-2；
> 本节“无 crontab”的旧结论以 §1.5 为准。

可复跑命令（只读、不产生值）：

```bash
# 键名与口令形态（只输出键名/布尔，不输出值）
grep -oE '^[A-Za-z_][A-Za-z0-9_]*=' /opt/eaagp/deploy/.env.prod | tr -d '=' | sort
grep -cE '^POSTGRES_PASSWORD=' /opt/eaagp/deploy/.env.prod            # 期望 1
grep -qE '^POSTGRES_PASSWORD=[A-Za-z0-9_-]+$' /opt/eaagp/deploy/.env.prod \
  && echo pw_charset=url_safe_only || echo pw_charset=has_special
grep -qE '^DATABASE_URL=' /opt/eaagp/deploy/.env.prod && echo DATABASE_URL_IN_ENV=yes || echo DATABASE_URL_IN_ENV=no
stat -c '%n %a %U:%G %s' /opt/eaagp/deploy/.env.prod /opt/eaagp/deploy/docker-compose.prod.yml

# 容器 env 只列键名（绝不整体打印 env）
docker inspect -f '{{json .Config.Env}}' deploy-postgres-1 \
  | python3 -c 'import json,sys; print([e.split("=",1)[0] for e in json.load(sys.stdin)])'

# PG 设置 / pg_hba / 连接（无 secret）
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -c \
  "SELECT rule_number,type,database,user_name,address,auth_method FROM pg_hba_file_rules ORDER BY rule_number;"
docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -c \
  "SELECT usename, COALESCE(client_addr::text,'local') addr, state, count(*)
     FROM pg_stat_activity WHERE datname='mfg_governance' GROUP BY 1,2,3 ORDER BY 1,2,3;"
```

### 1.4 连接配置、连接池与依赖顺序（结论）

**① 配置键：只有一个。** 口令权威源是 `.env.prod` 的 `POSTGRES_PASSWORD`（1 行）；
`.env.prod` **没有** `DATABASE_URL`，后者由 compose 在 `governance.environment` 里用
`${POSTGRES_PASSWORD}` 拼接。因此本次变更**只改 1 行 + 重建 2 个容器**，不改 compose 文本、不改其他键。

**② URL 编码：没有做，所以新口令必须 URL-safe。** 实测 `DATABASE_URL` 无 `%`、`@` 计数为 1、
`new URL()` 解析出 `host=postgres / port=5432 / db=/mfg_governance / user=mfg`。若新口令含
`@ : / ? # % & + =` 等字符，URL 会被截断/解析错，governance 启动迁移直接失败。约束见 §2.4。

**③ 连接池：node-postgres（`pg`）默认值，不是 Hikari、也没有 PgBouncer。**

| 组件 | 配置 | 事实来源 |
|---|---|---|
| 治理面 API | `new Pool({ connectionString: process.env.DATABASE_URL })` —— **未显式设置** `max`/`idleTimeoutMillis`/`connectionTimeoutMillis`，即 node-postgres 默认 `max=10`、idle 10s、连接超时无限 | `governance/src/index.ts` |
| 启动迁移 | 单 `Client`（非池）+ `pg_advisory_lock(101031)`；连接重试 30 次 × 1s（最长约 30s）；迁移失败 → 容器退出、不监听 | `governance/scripts/migrate-up.mjs` |
| 容器入口 | `node scripts/migrate-and-start.mjs` → 迁移完再 `import('../dist/index.js')` | Dockerfile CMD / 容器 `Config.Cmd` |
| 服务端 | `max_connections=100`；当前 mfg 池连接 2 条 | `pg_settings` / `pg_stat_activity` |
| 其他 | 无 Java 组件（无 Hikari）、无 PgBouncer、无连接代理 | `grep` 全仓 + 容器清单 |

> 含义：口令错误时**不会**“慢慢耗尽连接”，而是治理面重启 → 迁移阶段就 `28P01` 退出
> （`restart: unless-stopped` 会抖动重启）。因此排障先看 governance 启动日志，而不是连接数。

**④ 依赖顺序（compose 声明）：**

```
postgres (healthcheck: pg_isready, 5s×10)   ← 必须 healthy
   └── governance  (depends_on: postgres=healthy, nats=started; 启动即跑迁移)
          └── caddy (depends_on: governance; reverse_proxy governance:3000)
nats (无认证, 与口令无关)
```

轮换顺序必须**postgres 先、governance 后**；否则 governance 会拿旧 `DATABASE_URL` 连上已被
重建的 postgres（或反之）并在启动迁移里反复失败。完整顺序见 §2.6。

### 1.5 2026-12-01T05:38Z 二次只读复核（本次新增）

同一台治理面、同一只读方式（SSH + `psql -c` / `docker inspect` 键名过滤），**未读取、未记录任何口令值**。
目的：在“窗口已同意、执行未放行”的状态下确认 §1.3 是否仍成立，并把“审计查询工具”纳入依赖面。

| 项 | 本次实测 | 与 §1.3 的差异 |
|---|---|---|
| 容器 | postgres `Up 6 days (healthy)`；governance `Up 4 hours`、restarts=0；nats/caddy 在跑 | 无 |
| 数据库 | 142 MB；`public` 168 表；`schema_migrations`=69；`runtime_audit_event` 35 MB / 59,204 行 | **141 → 142 MB**（审计表增长，正常） |
| 角色 | `mfg` super=t / login=t / 无 `rolvaliduntil`；内置角色之外**只有它可登录**（其他 0 个） | 无 |
| 加密 / pg_hba | `scram-sha-256`；7 条（local/127.0.0.1/::1 = trust；replication = trust；其余 `scram-sha-256`） | 无 |
| 连接 | `max_connections=100`；`mfg` 连接 2（`172.18.0.4` idle + local 1） | 无 |
| `.env.prod` | 44 键、`POSTGRES_PASSWORD` 恰好 1 行、`pw_charset=url_safe_only`、**无 `DATABASE_URL`**；mode 664、2869 B | 键/形态无变化，**但存在 OBS-1** |
| `DATABASE_URL` | `percent=false`、`at_count=1`、`host=postgres`、`port=5432`、`db=/mfg_governance`、`user=mfg`、无 query | 无（**仍未做 URL 编码**） |
| 连接池 | 容器内 `new Pool({ connectionString: process.env.DATABASE_URL })`；node v22.23.5、`pg` 8.23.1；**无 psql** | 无 |
| 迁移 | `/app/scripts/migrate-and-start.mjs`、`migrate-up.mjs` 存在；容器 `Cmd=node scripts/migrate-and-start.mjs` | 无 |
| 健康 | 内网 `healthz=200`；`long_tx=0`；`lock_waiters=0` | 无 |
| 审计查询 | `GET /audit/events` 未认证返回 **401**（需登录；读路径使用 governance 的 `pool`）；宿主**无**独立审计查询客户端 | 新增事实（§1.2/§2.6） |
| 宿主消费者 | **cocomao crontab 存在**：`0 9 * * * bash /opt/eaagp/deploy/healthcheck.sh >> /opt/eaagp/logs/health.log 2>&1` | **推翻 §1.3“无 crontab”**（OBS-2） |
| `healthcheck.sh` | 只做 `compose ps` / 两个 healthz / 磁盘 / 证书到期 / 企微连通；**不连 PG、不打印口令值**，但会 `--env-file .env.prod` | 新增事实 |
| 镜像 | postgres `sha256:dd2bf3ce2dc8`、governance `sha256:1e01f243…` | 无 |
| 备份目录 | **无** `/opt/eaagp/backups/pg-rotation-*`（轮换尚未开始） | 无 |
| 磁盘 | 根分区 195G、可用 169G（10%） | 无 |

**OBS-1（开窗前必须解释）：`.env.prod` 在 2026-12-01T01:45:21Z 被整体重写。**
`stat` 显示 `mtime == ctime == 2026-12-01 09:45:21 +0800`（大小仍 2869 B、44 键、权限仍 664）；
`sha256` 前 12 位为 `044eb6363c05`，与现存 4 份 `.env.prod.bak-*`（`acc01431f19e` ×2 /
`21082fd9df0a` / `e9b095c5235e`）**都不同**。本轮**没有读值**，无法判断改的是哪个键；这既可能是
一项未登记的正常变更，也可能是异常写入。处理：

- 由 AP-1 负责人在开窗前书面说明来源，并在台账登记；
- 窗口 T-0 的 `ENV_SHA_BEFORE` 必须取**当时**的 sha256，**不要**用本文的 `044eb636…` 当基线；
- 若无法解释，视为“来源不明的生产配置写入”，按 C 类安全事件先行排查，暂不开窗。

**OBS-2（排期/权限影响）：宿主存在每日巡检 cron。**
cocomao crontab：`0 9 * * * bash /opt/eaagp/deploy/healthcheck.sh >> /opt/eaagp/logs/health.log 2>&1`。
该脚本以 cocomao 身份执行 `docker compose --env-file .env.prod ps`，因此：

- 若窗口跨越本地 09:00，会与巡检重叠 → 建议避开整点，或经 AP-1 临时注释该 cron（窗口后恢复）；
- 若 §5 Step 5 选方案 C（`root:root 600`），cron 会读不到 `.env.prod` 而**静默失败**
  （`health.log` 出现 permission denied）；选 C 必须同时把 cron 改成 `sudo -n` 包装或迁到 root crontab；
- 巡检**不**连接 PostgreSQL，口令轮换不影响其判断语义（它只反映 compose 状态/healthz/证书）。

## 2. 影响与风险

### 2.1 可用性

- 轮换窗口内需要**短暂停止 governance**（推荐），避免“旧连接继续用、新连接用旧口令失败”的混合状态。
- 预计治理面不可用 1–3 分钟；总窗口 30 分钟（含备份/验证/回滚余量）。
- `postgres` 容器重建会短暂中断数据库（命名卷 `deploy_pgdata` 保留，**不丢数据**）。
- governance 容器**没有 healthcheck**：判断启动成功要用 `docker logs`（迁移完成 + `governance listening on :3000`）
  与 §5 Step 7 的探针，不能等 `(healthy)`。
- `restart: unless-stopped`：口令错时 governance 会不断重启，日志会刷 `28P01`；`RestartCount` 是重要证据。
- 进行中的 Session/TaskRun 可能收到 5xx 或超时；恢复后按幂等/重试语义继续；**不修改业务数据**。
- `/healthz` 是静态端点，**200 不代表数据库可用**；不能用它作为唯一验证。
- 审计查询（`GET /audit/events`）在 governance 停止/重建期间不可用（401/502）；审计写入随 API 一起暂停，
  **数据不丢**，恢复后照常追加。只读 SQL（本地 trust）不受影响。
- 每日 09:00（本地）有 cocomao 的巡检 cron（§1.5 OBS-2）；窗口跨越整点时注意与它重叠。
- 所有 `docker compose` 命令必须带 `--env-file .env.prod`；漏掉会因
  `${POSTGRES_PASSWORD:?POSTGRES_PASSWORD required}` 直接报错（fail-closed，但会打断窗口节奏）。
- 不要用 `docker compose down` / `-v`：会拆网络、停 caddy，甚至误删卷。

### 2.2 安全

- 轮换后旧口令立即失效；这是对“明文曾出现在工具输出”的唯一有效止损。
- 旧口令仍可能存在于：历史终端滚动、聊天/工单、日志、备份、`docker inspect` 输出、shell history、
  其他机器的 `.env`。**轮换不能清理这些副本**，只能让旧值失效（副本处置见 §6.3）。
- 服务器上现存 4 个 `.env.prod.bak-*`（其中 **3 个**组/其他可读：`664`、`664`、`root:root 644`）含旧口令
  与其他 secret；轮换后按 AP-6 处置（§6.3），不要留着当“历史”。
- 不要把新/旧口令写入仓库、文档、工单、聊天、命令参数、`docker run -e`、`docker inspect` 输出。
- `docker inspect`（整体）会显示容器 env（含 `POSTGRES_PASSWORD`）；`docker compose config` 会展开 secret。
  **本 runbook 不使用这两条命令**；只用 `{{json .Config.Env}}` + 键名过滤。
- `ALTER ROLE ... PASSWORD '<明文>'` 的**明文会进入 SQL 文本**（`pg_stat_activity.query`、
  开启 `log_statement` 时的服务端日志）。因此**必须用 `\password`**（§5 Step 4）。
- 当前 `.env.prod` 权限 **664**、compose **666**（属主 `cocomao`）。这是已记录加固项；
  轮换窗口可顺带收紧，但需 AP-1 明确批准，且**要保持 cocomao 的运维脚本仍可读**（见 §5 Step 5 的所有权选项）。
  新增约束（§1.5 OBS-2）：cocomao 的每日巡检 cron 会用 `--env-file .env.prod`，改为 `root:root 600`
  会让它静默失败——要么选方案 A/B，要么同窗改 cron。

### 2.3 数据

- 口令轮换**不修改 schema、不删除数据**；不执行迁移（启动迁移会跑，但清单已齐，`applied=0`）。
- `pg_dump` 自定义格式**不包含角色口令哈希**；`pg_dumpall` 会包含（角色级哈希），非必要不要用。
- 回滚是“改回旧口令”，不是恢复数据库；**不要**用全库 dump 做口令回滚。
- §4 的 `env.prod.before` 备份**含旧口令**，是回滚必需品；过了回滚截止必须按 §6.3 处置。

### 2.4 新口令字符集（关键，强制）

compose 直接拼接
`DATABASE_URL: postgres://mfg:${POSTGRES_PASSWORD}@postgres:5432/mfg_governance`，
**没有做 URL 编码**。因此新口令必须是 URL-safe 字符集：

- 推荐：`openssl rand -hex 32`（64 个十六进制字符，`[0-9a-f]`）；
- 或 base64url：`A-Z a-z 0-9 - _`（去掉 `=`）；
- **禁止**出现：`@ : / ? # % & + =`、空格、引号、反斜杠、`$`、反引号、换行；
- 长度至少 32 字符（推荐 64 hex）；
- `.pgpass` 验证路径还要求不含 `:` 与 `\`（hex 天然满足；若用 base64 记得去掉 `+` `/` `=`）；
- 生成后必须做字符集/长度自检（§2.5），不通过就**重新生成**，不允许手改。

### 2.5 口令生成与传递规范（本次新增）

#### 2.5.1 生成（三选一，优先密码管理器）

| 优先级 | 方式 | 命令/说明 |
|---|---|---|
| 1 | **密码管理器生成** | 条目：`eaagp/prod/postgres/mfg`；长度 64、字符集 `A-Z a-z 0-9 - _`；备注写轮换日期与 fingerprint（不写值） |
| 2 | `openssl rand -hex 32` | 服务器或受控工作站执行；64 hex，URL-safe、`.pgpass` 安全 |
| 3 | base64url | `openssl rand -base64 32 \| tr '+/' '-_' \| tr -d '='` |

```bash
# 生成 + 自检（自检不过就重新生成，不要手改）
NEW_PASSWORD="$(openssl rand -hex 32)"
printf '%s' "$NEW_PASSWORD" | grep -qE '^[A-Za-z0-9_-]{32,}$' \
  && echo new_pw_shape=ok || { echo new_pw_shape=BAD; unset NEW_PASSWORD; }
```

**禁止**的生成方式：`date | md5sum`、`/dev/urandom` 截断到 <32、复用其他系统口令、
可读短语/字典词、把旧口令改几个字符、把口令手工抄写后“大概一样”。

#### 2.5.2 明文只允许出现在这 4 个位置

1. 密码管理器条目（唯一长期存放处）；
2. 维护窗口内的 shell 变量（`read -rs` 读入，用后 `unset`）；
3. `psql \password` 的交互输入（不回显、不进 history、不进 SQL 文本）；
4. `.env.prod`（按 AP-1 批准的所有权/权限，见 §5 Step 5）。

#### 2.5.3 明令禁止的传递/暴露通道

- ❌ 聊天 / IM / 邮件 / 工单 / 文档 / commit / PR 评论 / 截图 / 录屏 / 共享终端；
- ❌ 命令参数（argv，`ps` 可见）：`psql -c "...PASSWORD '...'"`、`sed -i ...`、`docker run -e PGPASSWORD=...`；
- ❌ `-e PGPASSWORD` / `PGPASSWORD=` 前缀（进入宿主进程表与 docker daemon 记录）；
- ❌ `docker inspect`（整体）/ `docker compose config` / 直接 `printenv` 输出；
- ❌ shell history（`read -rs` 只进变量；不要 `export` 带值命令）、CI 日志、MCP/Agent 工具输出；
- ❌ 粘贴到任何“临时记事本/在线剪贴板”。

**传递方式**：密码库一次性共享（窗口内、两人同时可见），或加密信道/当面；
**不接受**把明文复制进聊天窗口完成“交接”。

**泄露即作废**：新口令一旦出现在任何日志/聊天/工具输出/录屏，立即停止、重新生成、在台账记事件；
不允许“凑合用”。

**记录**：只记 fingerprint —— `sha256` 前 12 位（`printf '%s' "$NEW_PASSWORD" | sha256sum | cut -c1-12`），
用于与运行态 env 对账；fingerprint 不足以恢复口令，但仍按敏感信息保护，不与值同处。

### 2.6 依赖服务与更新顺序（本次新增）

| 服务/对象 | 用 PG 口令？ | 本窗口动作 | 顺序 | 中断表现 |
|---|---|---|---|---|
| `postgres` | 是（env + 角色真实口令） | 更新 env 后 `--force-recreate` | **③** | 重建期 DB 不可达（数秒）；`pgdata` 保留 |
| `governance` | 是（`DATABASE_URL` + 启动迁移） | `--force-recreate`（必须在 postgres 之后） | **④** | 启动迁移数秒；失败则不监听并重启抖动 |
| `caddy` | 否（反代 `governance:3000`） | **不动** | — | governance 停止时 API 502；静态 console 仍可发 |
| `nats` | 否（无认证） | **不动** | — | 不影响 |
| 节点 / node-agent | 间接（只调 API） | 不动 | — | API 5xx 时任务失败，可重试 |
| QMS MySQL / RAGFlow / ERP Oracle | 否（各自 SecretRef） | 不动 | — | 不受影响 |
| 宿主一次性脚本 | 读容器 env 或本地 trust | 不动（自动跟随新值） | — | 不受影响 |
| 审计查询（`GET /audit/events`） | 间接（governance 的 `pg` 池） | 不动 | — | 治理面停止期间不可用；恢复后自动跟随新 `DATABASE_URL` |
| 备份/巡检（`healthcheck.sh`，cocomao cron 每日 09:00） | 否（不连 PG，只 `compose ps`/healthz/证书） | 不动 | — | 不受口令影响；但**受 `.env.prod` 权限变更影响**（OBS-2） |

**强制顺序：**

```text
① 备份 + 生成新口令 + preflight（§4 / §5 Step 0–2）
② stop governance                      ← 先断旧连接，消除“旧连接可用/新连接失败”混合态
③ up -d --force-recreate postgres      ← 新 env；等 healthy（pg_isready）
④ up -d --force-recreate governance    ← 新 DATABASE_URL；启动迁移 → 监听 :3000
⑤ 验证 + 旧口令失效确认（§5 Step 7 / §6）
```

**为什么不合成一条命令**：`depends_on: condition: service_healthy` 只在**创建**时等待；
一条命令里 governance 与 postgres 同时 recreate，governance 可能在 postgres 重启窗口内先启动、
迁移失败、被 `restart: unless-stopped` 拉起，日志混乱且难取证。两阶段便于逐段留证。
若因窗口紧张合并执行，必须额外确认 governance `RestartCount` 仍为 0、日志有 `listening on :3000`。

**不能先动 governance**：它的 `DATABASE_URL` 里带旧值；若先重建 governance 再改 postgres，
中间态是“新 env 旧口令”，迁移必失败（`28P01`）。

### 2.7 单独窗口与排期约束（本次新增）

Human 已于 2026-12-01 同意为 PG 口令轮换**单独开窗**（不与 D3 生产应用、代码部署、迁移、
真实四眼验收同窗）。这是**窗口隔离授权**，**不是执行放行**：`\password`、改 `.env.prod`、重建容器
仍需 §3 的 **AP-0** 单独放行。本文写作时**未指定具体时段**。

| 约束 | 要求 |
|---|---|
| 窗口形态 | 独立维护窗口，只做本 runbook；同窗不得合并任何其他生产变更 |
| 建议时长 | 45–60 min（变更 20–30 min + 验证 10–15 min + 回滚余量） |
| 时间 | 由 AP-1 指定具体日期/时段；避开 2026-12-02 真实四眼验收、每日本地 09:00 巡检、任何迁移窗口 |
| 互斥 | D3 配置行、D3 代码部署、迁移发布、四眼验收窗口（R6） |
| 参与人 | 操作人 + 见证人（AP-3）；同一时间最多 2 人在终端操作 |
| 通知 | 值班/业务/节点侧；写明治理面 1–3 min 不可用、恢复判据与回滚联系人 |
| 前置 | §12 全绿（含 G-9/G-10、OBS-1 已书面解释）才可开窗 |
| 收窗 | AP-4 依据 §5 Step 7.8 + §6 判定；证据入 `$BK` 并 600 |

## 3. 授权点与前置条件

| 授权点 | 谁批准 | 状态（2026-12-01） | 内容 |
|---|---|---|---|
| **AP-0** | Human（生产负责人） | **未获** | 执行放行：明确“可以开始轮换”的指令。在此之前只允许准备与只读核对；本文所有 Step 3–6 命令**不得执行** |
| **AP-1** | Human（生产负责人） | **窗口已获（仅隔离，2026-12-01）** | 同意单独维护窗口（§2.7）；仍需批准轮换原因、具体时段、影响范围、`.env.prod` 权限方案（§5 Step 5 三选一）、是否同时收紧 compose 权限 |
| **AP-2** | 密码保管人 | 未获 | 生成 32+ 字符 URL-safe 随机新口令，写入密码库；旧口令保留至回滚截止 |
| **AP-3** | Ops + 见证人 | 待窗口 | 两人执行：一人操作、一人核对命令与输出；禁止第三人旁观录屏 |
| **AP-4** | Human / 值班负责人 | 待窗口 | 验证通过后关闭窗口；失败时批准回滚；是否允许“业务读写 API”验证 |
| **AP-5** | Human + DBA + SEC | 备用 | 仅在口令彻底丢失/无法回滚等异常时，批准更激进的恢复（如本地 trust 重置） |
| **AP-6** | Human + SEC | 待窗口 | 批准旧口令副本处置（`.env.prod.bak-*` 4 份、轮换备份目录 `env.prod.before`、终端/工单历史） |

前置条件（全部满足才可开始；逐项见 §12）：

- [ ] **AP-0 已放行**（明确“可以开始轮换”）；AP-1 已同意单独窗口（2026-12-01）**且已指定具体时段**（§2.7）；避开
      2026-12-02 真实四眼验收、D3 生产应用、任何迁移/发布窗口与本日 09:00 巡检；
- [ ] OBS-1（`.env.prod` 01:45Z 整体重写）已由 AP-1 书面解释并登记；
- [ ] 新口令已在密码库（AP-2）；**旧口令仍可取用**（回滚必需）；
- [ ] 全库备份完成并验证（§4）；
- [ ] `.env.prod` 与 compose 已备份（600），sha256 已记录；
- [ ] 容器可观察配置快照已记录（无 secret，用于重建前后对比；G-7）；
- [ ] 当前没有迁移/部署在跑；`pg_stat_activity` 无长事务（`long_tx=0`）；
- [ ] 操作人/见证人/回滚责任人确定；维护通知已发；
- [ ] 明确不把本变更与 D3 配置行、D3 代码部署合并。

## 4. 备份（变更前）

目录：`/opt/eaagp/backups/pg-rotation-<UTC 时间>/`，`700`；不要放仓库。

```bash
TS=$(date -u +%Y%m%dT%H%M%SZ)
BK=/opt/eaagp/backups/pg-rotation-$TS
sudo install -d -m 700 -o root -g root "$BK"

# 1) 全库逻辑备份（自定义格式；不含角色口令）
sudo docker exec -i deploy-postgres-1 \
  pg_dump -U mfg -d mfg_governance -Fc | sudo tee "$BK/mfg_governance.dump" >/dev/null
sudo sha256sum "$BK/mfg_governance.dump" | sudo tee "$BK/mfg_governance.dump.sha256"

# 2) 备份可读性/完整性（TOC；BK 为 root 700，读写都需 sudo）
sudo docker cp "$BK/mfg_governance.dump" deploy-postgres-1:/tmp/pg-rotation.dump
sudo docker exec deploy-postgres-1 pg_restore -l /tmp/pg-rotation.dump | sudo tee "$BK/mfg_governance.toc" >/dev/null
sudo docker exec deploy-postgres-1 rm -f /tmp/pg-rotation.dump
sudo chmod 600 "$BK"/* 2>/dev/null || true

# 3) env/compose 备份（含旧口令；必须 600，禁止外传）
sudo install -m 600 -o root -g root /opt/eaagp/deploy/.env.prod "$BK/env.prod.before"
sudo install -m 600 -o root -g root /opt/eaagp/deploy/docker-compose.prod.yml "$BK/docker-compose.prod.yml.before"
sudo sha256sum /opt/eaagp/deploy/.env.prod /opt/eaagp/deploy/docker-compose.prod.yml | sudo tee "$BK/before.sha256"

# 4) 基线（迁移数/大小/角色/口令哈希指纹——只记指纹，不记哈希）
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c "
SELECT 'migrations='||count(*) FROM schema_migrations;
SELECT 'db_size='||pg_size_pretty(pg_database_size('mfg_governance'));
SELECT 'role='||rolname||' super='||rolsuper||' login='||rolcanlogin FROM pg_roles WHERE rolname='mfg';
SELECT 'pw_hash_fp='||substr(encode(sha256(rolpassword::bytea),'hex'),1,12) FROM pg_authid WHERE rolname='mfg';
" | sudo tee "$BK/baseline.txt"

# 5) 容器可观察配置快照（不含 env 值；用于重建后 diff，覆盖 G-7 的 override 漂移风险）
{
  echo "# postgres env keys"; sudo docker inspect -f '{{json .Config.Env}}' deploy-postgres-1 \
    | python3 -c 'import json,sys; print(sorted(e.split("=",1)[0] for e in json.load(sys.stdin)))'
  echo "# postgres mounts";  sudo docker inspect -f '{{json .Mounts}}' deploy-postgres-1
  echo "# postgres ports";   sudo docker inspect -f '{{json .HostConfig.PortBindings}}' deploy-postgres-1
  echo "# postgres net/binds"; sudo docker inspect -f 'mode={{.HostConfig.NetworkMode}} binds={{json .HostConfig.Binds}}' deploy-postgres-1
  echo "# governance env keys"; sudo docker inspect -f '{{json .Config.Env}}' deploy-governance-1 \
    | python3 -c 'import json,sys; print(sorted(e.split("=",1)[0] for e in json.load(sys.stdin)))'
  echo "# governance cmd";   sudo docker inspect -f '{{json .Config.Entrypoint}} {{json .Config.Cmd}}' deploy-governance-1
} | sudo tee "$BK/container-config.before.txt"
```

验收：dump 以 `PGDMP` 开头、大小 > 1 KiB、`toc` 非空（`sudo wc -l "$BK/mfg_governance.toc"`）；
`before.sha256` 与 `baseline.txt` 已记录；`container-config.before.txt` 非空。
备份包含业务数据与旧口令，按生产秘密管理；不复制到操作端本地。磁盘：数据库 142 MB，
当前根分区可用 ~169 GB，余量充足。

## 5. 轮换步骤（维护窗口）

> 命令中的 `<NEW_PASSWORD>` / `<OLD_PASSWORD>` / `<TS>` 只是占位符，**不要**把真实值粘贴到本文、终端历史或聊天。
> 所有 `docker compose` 命令都必须带 `--env-file .env.prod`。

### Step 0：只读 preflight（T-0，改任何值之前）

```bash
# 容器/健康/迁移/连接基线（不打印 env）
sudo docker ps --format '{{.Names}}\t{{.Status}}' | grep -E 'deploy-(postgres|governance|nats|caddy)-1'
sudo docker inspect -f 'governance status={{.State.Status}} restarts={{.RestartCount}} started={{.State.StartedAt}}' deploy-governance-1
sudo docker inspect -f 'postgres status={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}n/a{{end}} restarts={{.RestartCount}}' deploy-postgres-1

sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c "
SELECT 'migrations='||count(*) FROM schema_migrations;
SELECT 'dbsize='||pg_size_pretty(pg_database_size('mfg_governance'));
SELECT 'sessions='||count(*) FROM pg_stat_activity WHERE datname='mfg_governance';
SELECT 'long_tx='||count(*) FROM pg_stat_activity
 WHERE datname='mfg_governance' AND state='active' AND now()-query_start > interval '5 min';
SELECT 'lock_waiters='||count(*) FROM pg_stat_activity WHERE wait_event_type='Lock';
SELECT 'pw_hash_fp='||substr(encode(sha256(rolpassword::bytea),'hex'),1,12) FROM pg_authid WHERE rolname='mfg';
"
curl -s -o /dev/null -w 'healthz=%{http_code}\n' http://127.0.0.1:8080/healthz
```

记录 `.env.prod` 与 compose 的 sha256/权限（不读内容）：

```bash
sudo stat -c '%a %U:%G %s %y' /opt/eaagp/deploy/.env.prod /opt/eaagp/deploy/docker-compose.prod.yml
sudo sha256sum /opt/eaagp/deploy/.env.prod /opt/eaagp/deploy/docker-compose.prod.yml
```

记下 `pw_hash_fp`（旧值指纹，`OLD_HASH_FP`）与 `.env.prod` 的 sha256 前 12 位（`ENV_SHA_BEFORE`）。
**基线必须与 §4 一致**（`migrations=69`、`long_tx=0`、`healthz=200`），否则停止。

再补两项只读检查（不产生值）：

```bash
# 巡检 cron：窗口若跨越本地 09:00，需 AP-1 决定临时停用/避让（OBS-2）
crontab -l

# 审计查询面：401/200 都正常，5xx 才异常（走 governance 的 pg 池）
curl -s -o /dev/null -w 'audit_events=%{http_code}\n' http://127.0.0.1:8080/audit/events
```

若 `.env.prod` 的 `mtime`/`ctime` 与上次记录不同（参见 §1.5 OBS-1），**先解释来源再继续**；
`ENV_SHA_BEFORE` 必须取本次实测值，不要照抄历史的 `044eb636…`。

> 可选（强烈建议在 D-1 先试一次）：用 §7.2 的探针命令对**当前**口令跑一次 `SELECT 1`，
> 确认 `node -e` + `pg` 探针在 governance 容器里可用（只读，多一条连接，随后关闭）。

### Step 1：备份（§4）

执行 §4 全部命令，确认 `BK` 下 6 个文件齐全、`toc` 非空。**备份未完成不得继续。**

### Step 2：生成新口令（§2.5）

```bash
# 从密码库生成/取出；不要 echo、不要写命令参数
read -rs NEW_PASSWORD
printf '%s' "$NEW_PASSWORD" | grep -qE '^[A-Za-z0-9_-]{32,}$' \
  || { echo 'new_pw_shape=BAD (must be URL-safe, >=32)'; unset NEW_PASSWORD; exit 1; }
printf '%s' "$NEW_PASSWORD" | sha256sum | cut -c1-12   # → NEW_FP（记录，不记录值）
```

记录 `NEW_FP`。若自检失败：回到密码库重新生成，**不要**手工修补字符。

### Step 3：停止 governance（推荐）

```bash
cd /opt/eaagp/deploy
sudo docker compose -f docker-compose.prod.yml --env-file .env.prod stop governance
sudo docker ps --format '{{.Names}}\t{{.Status}}' | grep -E 'deploy-(postgres|governance)-1'
```

postgres/nats/caddy 保持运行；治理面此时不可用（预期；Caddy 反代 502）。

### Step 4：修改 role `mfg` 的口令（`\password`，禁止明文 ALTER）

```bash
sudo docker exec -it deploy-postgres-1 psql -U mfg -d mfg_governance
# psql 提示符内：
#   \password mfg
#   输入新口令两次（SCRAM；不回显）
#   \q
```

说明：

- 本地 socket 是 trust，所以即使旧口令未知也能进入并执行 `\password`（救援路径）。
- `\password` 在客户端用 `PQencryptPasswordConn` 取服务端 salt 后本地算 SCRAM 校验子，
  **明文不进入 SQL 文本**，因此不会出现在 `pg_stat_activity.query` / `log_statement` 日志；
  也不进 shell history。仍不要录屏/复制终端。
- **禁止** `psql -c "ALTER ROLE mfg PASSWORD '…'"`：明文会作为查询文本出现在
  `pg_stat_activity`（并可能落服务端日志）。若自动化环境确实无法交互，只能由 DBA 用
  `expect`/`script` 包装 TTY 喂 `\password`，并在台账注明；不得退化为明文 ALTER。
- 修改后**现有连接仍可用**（旧连接已认证）；新连接开始要求新口令——所以我们在 Step 3 先停了 governance。

立刻验证“哈希已变”（只记指纹）：

```bash
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -c \
  "SELECT 'pw_hash_fp='||substr(encode(sha256(rolpassword::bytea),'hex'),1,12) FROM pg_authid WHERE rolname='mfg';"
```

期望：与 `OLD_HASH_FP` **不同**，记为 `NEW_HASH_FP`。相同 → `\password` 未生效，停止并排查。

### Step 5：更新 `.env.prod`（只改一行；保留属主与权限）

**为什么不用 `sed -i`**：新口令会进入 argv/`ps` 与 shell history。

**为什么不直接 `-o root -g root` 写死**：`healthcheck.sh` 等脚本以 `cocomao` 运行
`docker compose --env-file .env.prod`，若文件变 `root:root 600`，这些脚本会读不到。按 AP-1 三选一：

| 方案 | 设置 | 影响 |
|---|---|---|
| **A（推荐）** | 保留 `cocomao:cocomao`，mode 收紧到 `600` | 访问模型不变，仅去组/其他读；脚本照常 |
| B | `root:cocomao` + `640` | cocomao 可读，root 拥有；脚本照常 |
| C | `root:root` + `600` | 最严；所有 `--env-file`/`grep` 调用需 `sudo` 包装（含 `healthcheck.sh` **及其每日 cron**） |

> **方案 C 的额外代价（2026-12-01 复核新增）**：cocomao 的每日巡检 cron 会 `cd /opt/eaagp/deploy` 并
> `docker compose --env-file .env.prod ps`；改成 `root:root 600` 后它以 cocomao 身份读不到文件，
> `health.log` 会持续出现 permission denied（静默失败，不告警）。选 C 必须同窗把 cron 改成
> `sudo -n bash ...` 或迁到 root crontab，并纳入 AP-1 批准范围；否则选 A（推荐）或 B。

保存为 `/tmp/set_pg_password.py`（**脚本本身不含 secret**），从 stdin 读值、原子替换、保留属主/权限：

```python
#!/usr/bin/env python3
# 从 stdin 读一行新口令；原子替换 .env.prod 的 POSTGRES_PASSWORD 行。
# 不打印口令；保留其他行；保留原属主/权限；结果权限受 AP-1 方案约束。
import os, re, sys, tempfile

path = "/opt/eaagp/deploy/.env.prod"
new = sys.stdin.readline().rstrip("\n")
if not re.fullmatch(r"[A-Za-z0-9_-]{32,}", new):
    raise SystemExit("new password rejected: must be URL-safe [A-Za-z0-9_-], >=32 chars")
if "\n" in new or "\r" in new:
    raise SystemExit("new password must be one line")

st = os.stat(path)
with open(path, "r", encoding="utf-8") as fh:
    lines = fh.readlines()
idx = [i for i, line in enumerate(lines) if line.startswith("POSTGRES_PASSWORD=")]
if len(idx) != 1:
    raise SystemExit(f"expected exactly one POSTGRES_PASSWORD line, found {len(idx)}")
lines[idx[0]] = f"POSTGRES_PASSWORD={new}\n"

fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".env.prod.", text=True)
try:
    os.fchmod(fd, st.st_mode & 0o777)
    os.fchown(fd, st.st_uid, st.st_gid)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.writelines(lines)
        fh.flush()
        os.fsync(fh.fileno())
    os.replace(tmp, path)
finally:
    if os.path.exists(tmp):
        os.unlink(tmp)
print(f"updated key=POSTGRES_PASSWORD lines={len(lines)} mode={oct(st.st_mode & 0o777)} uid={st.st_uid} gid={st.st_gid}")
```

执行（方案 A 示例）：

```bash
# 新口令已在 NEW_PASSWORD（Step 2）；不要 echo / 不要写命令参数
printf '%s\n' "$NEW_PASSWORD" | sudo python3 /tmp/set_pg_password.py
sudo rm -f /tmp/set_pg_password.py
unset NEW_PASSWORD

# 方案 A：显式收紧 mode（保留属主），需 AP-1 批准；不选 A 则跳过
sudo chmod 600 /opt/eaagp/deploy/.env.prod
sudo stat -c '%a %U:%G %s %y' /opt/eaagp/deploy/.env.prod
sudo sha256sum /opt/eaagp/deploy/.env.prod   # → ENV_SHA_AFTER
```

验证：

- `POSTGRES_PASSWORD=` 仍恰好 1 行；行数未变（`sudo wc -l` 前后一致）；
- 键名集合未变（用 `awk -F= '/^[A-Za-z_]/{print $1}'` 排序后 `diff`，**只比键名**，不比内容）；
- 权限/属主符合 AP-1 方案；
- 旧 `.env.prod` 已在 §4 备份（`env.prod.before`）。

### Step 5b：SecretRef 说明（现状与边界）

- **现状**：PG 口令是**普通 env**，不是 SecretRef。项目里走 SecretRef 的是
  ERP（`file:/run/secrets/erp-oracle.json`）、QMS（`qms-mysql.json`）、RAGFlow（`ragflow.json`）。
- 本窗口**不改结构**：改结构要动 compose、初始化路径与灾难恢复剧本，需另立变更 + ADR + 演练。
- 若未来改为 SecretRef：`POSTGRES_PASSWORD_FILE` 只在**首次初始化**数据目录时生效（对已有
  `deploy_pgdata` 无效），真正可行的是用 docker secret 承载 `DATABASE_URL` 并由启动脚本读取；
  且**仍然必须执行 `\password`**——角色口令的真相在数据库里，env/secret 只是消费端。
- 结论：本次只更新**值**（`.env.prod` 1 行 + 重建 2 容器），SecretRef 体系不受影响。

### Step 6：重建 postgres，再重建 governance（顺序强制）

```bash
cd /opt/eaagp/deploy

# ③ postgres：应用新 env；等 healthy
sudo docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --force-recreate postgres
for i in $(seq 1 30); do
  s=$(sudo docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' deploy-postgres-1)
  echo "postgres_health=$s"
  [ "$s" = "healthy" ] && break
  sleep 2
done

# ④ governance：新 DATABASE_URL；启动迁移 → 监听
sudo docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --force-recreate governance
sleep 10
sudo docker compose -f docker-compose.prod.yml --env-file .env.prod ps
sudo docker inspect -f 'governance status={{.State.Status}} restarts={{.RestartCount}} started={{.State.StartedAt}}' deploy-governance-1
sudo docker logs --tail 40 deploy-governance-1 2>&1 | tail -20
```

期望：`migrate` 输出 `applied=0 skipped=69 total=69`，随后 `governance listening on :3000`；
postgres `healthy`；governance `running` 且 `RestartCount=0`。

说明：

- `postgres` 容器的 `POSTGRES_PASSWORD` 仅在**首次初始化数据目录**时用于建角色；对已存在的
  `deploy_pgdata` 卷，重建容器**不会**改角色口令（真正改的是 Step 4）。重建是为了让运行态 env
  与真实口令一致，避免未来“删卷重建/灾难恢复”用旧值初始化。
- 命名卷 `deploy_pgdata` 保留，数据不丢；重建期间 DB 短暂中断。
- governance 启动时会跑 `migrate-and-start.mjs`；口令正确时迁移清单不变，**不应新增迁移**。
- 重建后对比 §4 快照：
  ```bash
  sudo docker inspect -f '{{json .Mounts}}' deploy-postgres-1
  sudo docker inspect -f '{{json .HostConfig.PortBindings}}' deploy-postgres-1
  # 与 $BK/container-config.before.txt 对比：挂载/端口/网络必须一致（G-7）
  ```
  不一致 → 停止，按 AP-4 决定回滚或记录经批准的结构差异。

### Step 7：验证（全部通过才算成功）

#### 7.1 容器与健康

```bash
curl -s -o /dev/null -w 'healthz=%{http_code}\n' http://127.0.0.1:8080/healthz
curl -s -o /dev/null -w 'healthz_public=%{http_code}\n' --max-time 10 https://eaagp.lcetron.com:4433/healthz
sudo docker compose -f docker-compose.prod.yml --env-file .env.prod ps --format '{{.Name}} {{.Status}}'
```

期望：`healthz=200`、`healthz_public=200`、四个容器 running、governance `RestartCount=0`。
（`/healthz` 是静态端点，只是“进程在听”，必须配合 7.2–7.5。）

#### 7.2 新口令 TCP 验证（scram，真实网络路径）

用治理面容器自身的 `pg` 客户端 + 容器内 `DATABASE_URL`（等价应用的连接方式）：

```bash
sudo docker exec deploy-governance-1 node -e '
const { Client } = require("pg");
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  const r = await c.query("SELECT 1 AS ok, current_user AS u, current_database() AS d");
  console.log("new_password_tcp=ok", JSON.stringify(r.rows[0]));
  await c.end();
})().catch((e) => { console.error("new_password_tcp=FAIL", e.code || e.message); process.exit(1); });
'
```

期望：`new_password_tcp=ok {"ok":1,"u":"mfg","d":"mfg_governance"}`。
失败（`28P01`）→ `DATABASE_URL` 未更新或 `\password` 未生效：停止并回滚。

#### 7.3 旧口令 TCP 验证（必须被拒）

容器内 `127.0.0.1` 是 trust，所以必须在**另一个容器**里经 compose 网络连 `postgres`。
用临时 `.pgpass`（600，只读挂载），避免 `-e PGPASSWORD` 进入 argv/env：

```bash
NET=$(sudo docker inspect -f '{{range $k, $_ := .NetworkSettings.Networks}}{{$k}}{{end}}' deploy-postgres-1)
echo "network=$NET"          # 期望 deploy_default

# 旧口令：期望失败（password authentication failed / 28P01）
TMP=$(mktemp); chmod 600 "$TMP"
printf 'postgres:5432:mfg_governance:mfg:%s\n' "<OLD_PASSWORD>" > "$TMP"
sudo docker run --rm --network "$NET" --user "$(id -u):$(id -g)" \
  -v "$TMP:/tmp/.pgpass:ro" -e PGPASSFILE=/tmp/.pgpass \
  --entrypoint psql postgres:16 -h postgres -U mfg -d mfg_governance -c 'SELECT 1;'
echo "old_password_exit=$? (expect non-zero)"
rm -f "$TMP"
```

期望：非 0 退出 + `password authentication failed for user "mfg"`。

- 若旧口令**意外成功**：说明 `ALTER` 未生效或连到了错误实例 → 停止、按 §7 回滚/排查。
- 若口令含 `:` 或 `\`，`.pgpass` 需要反斜杠转义；hex 口令天然安全（这也是 §2.4 推荐 hex 的原因）。
- 镜像 `postgres:16` 本地已存在（`dd2bf3ce2dc8`），无需拉取/安装新组件。

#### 7.4 读验证（只读查询）

```bash
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c "
SELECT 'migrations='||count(*) FROM schema_migrations;
SELECT 'market_session_rows='||count(*) FROM market_session;
SELECT 'tables='||count(*) FROM information_schema.tables WHERE table_schema='public';
"
```

期望：`migrations=69`（与 §4 基线一致）、`market_session_rows=72`（或变更前的同值）、`tables=168`。

> 注意：这条走本地 trust，只证明数据可读，**不证明口令**；口令证明在 7.2/7.3。

#### 7.5 写验证（临时表事务 + ROLLBACK，不落业务表）

```bash
sudo docker exec deploy-governance-1 node -e '
const { Client } = require("pg");
(async () => {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  await c.query("BEGIN");
  await c.query("CREATE TEMP TABLE rotation_probe(x int) ON COMMIT DROP");
  await c.query("INSERT INTO rotation_probe VALUES (1),(2)");
  const r = await c.query("SELECT count(*)::int AS n FROM rotation_probe");
  await c.query("ROLLBACK");
  console.log("write_probe_tx=ok rows=" + r.rows[0].n);
  await c.end();
})().catch((e) => { console.error("write_probe_tx=FAIL", e.code || e.message); process.exit(1); });
'
```

期望：`write_probe_tx=ok rows=2`；事务 `ROLLBACK`，不写业务表、不留临时对象。
（数据库 `TEMP` 权限已确认：`has_database_privilege('mfg', …, 'TEMP')=true`。）

> **业务读写 API 验证**（如登录 Console 看数据页、发一次真实写请求）属于 AP-4 单独授权项；
> 未获批准时**不执行**，也不把“未做”写成“已验证”。

#### 7.6 日志与连接池

```bash
# 认证失败/连接错误（应为空）
sudo docker logs --since 15m deploy-governance-1 2>&1 \
  | grep -Ei 'password authentication failed|28P01|ECONNREFUSED|too many clients' || echo 'no auth/connection errors'

# 连接池已建立（client_addr 为 compose 网络地址，非 127.0.0.1）
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -c "
SELECT usename, COALESCE(client_addr::text,'local') addr, state, count(*)
  FROM pg_stat_activity WHERE datname='mfg_governance' GROUP BY 1,2,3 ORDER BY 1,2,3;"
```

期望：无 `28P01`；`mfg` 有来自 `172.18.0.x` 的连接（池 ≤10），无异常堆积。

#### 7.7 迁移与数据不变

```bash
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c "
SELECT 'migrations='||count(*) FROM schema_migrations;
SELECT 'latest='||filename FROM schema_migrations ORDER BY applied_at DESC LIMIT 1;
SELECT 'dbsize='||pg_size_pretty(pg_database_size('mfg_governance'));
"
```

期望：迁移数与最新文件名与 §4 基线一致；无新增迁移；大小无异常变化。

#### 7.8 汇总判定（全绿才关窗）

| # | 检查 | 期望 |
|---|---|---|
| V1 | healthz 内网/公网 | 200 / 200 |
| V2 | governance RestartCount | 0 |
| V3 | 新口令 TCP（7.2） | `new_password_tcp=ok` |
| V4 | 旧口令 TCP（7.3） | 非 0 + `28P01` |
| V5 | 读验证（7.4） | migrations 69、tables 168 |
| V6 | 写探针（7.5） | `write_probe_tx=ok` |
| V7 | 日志（7.6） | 无 `28P01`/连接错误 |
| V8 | 迁移不变（7.7） | 与基线一致 |
| V9 | `pw_hash_fp` | ≠ `OLD_HASH_FP` |
| V10 | 运行态 env 指纹（§6.2） | 两容器均 = `NEW_FP` |

任一项失败 → 进入 §7 回滚或按 AP-4 处置。

## 6. 旧口令失效确认与副本处置

轮换的**目的**是让旧值失效；必须逐条取证，不能只看“新口令能连”。

### 6.1 直接证据：旧口令被拒

§5 Step 7.3 的 `28P01` 即核心证据（TCP + scram，不是 loopback trust）。
把命令输出（不含口令）存入证据目录，记为 **P6**。

### 6.2 运行态 env 指纹：旧值不再出现在容器里

```bash
# 只输出指纹，不输出值
sudo docker exec deploy-governance-1 sh -c 'printenv POSTGRES_PASSWORD | sha256sum | cut -c1-12'
sudo docker exec deploy-postgres-1  sh -c 'printenv POSTGRES_PASSWORD | sha256sum | cut -c1-12'
```

期望：两者都等于 `NEW_FP`（≠ `ENV` 中旧指纹）。governance 容器也持有该 env（`env_file` 注入，
应用不使用），所以它同样必须被重建。

> 若为旧指纹：容器未真正重建（compose 判定无变更）→ 用 `--force-recreate` 重跑 Step 6。

### 6.3 连接残留检查

```bash
# 重建后的连接必须晚于 ALTER（这里用 §5 Step 4 记录的 UTC 时间）
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -c "
SELECT 'conns_before_alter='||count(*) FROM pg_stat_activity
 WHERE datname='mfg_governance' AND backend_start < '<ALTER_TS>+00';"
```

期望 `0`。若 >0：说明还有进程持有旧口令建立的连接（通常是未停的旧容器/外部客户端），
按 §2.6 找出并停掉。

### 6.4 副本处置（AP-6）

| 副本 | 内容 | 处置 |
|---|---|---|
| §4 `$BK/env.prod.before` | **旧口令**+其他 secret | 回滚必需品：保留至回滚截止（建议 T+7d），到期 `shred`/删除并在台账记录 |
| `/opt/eaagp/deploy/.env.prod.bak-*`（4 个，`664/664/600/644`） | 历史旧口令 + 其他 secret | AP-6：归档到加密存储后删除，或至少 `chmod 600` 并登记；`root:root 644` 那份优先处理 |
| `docker-compose.prod.yml.bak-*`（4 个） | 不含口令（引用 `${POSTGRES_PASSWORD}`） | 低风险，按发布清理计划处理 |
| shell history / 终端滚动 / 工单 / 聊天 / 截图 | 旧口令可能明文 | 无法轮换清除：记录为残余风险（R4），按需单独清理授权 |
| 旧机器/其他 `.env` | 未知 | 记录为残余风险；旧值已失效，危害降为“历史明文” |

> 轮换**不**清理副本，只让旧值不能认证；副本清理是独立授权动作（AP-6），不得与轮换捆绑宣称“已完成”。

## 7. 回滚

### 7.1 触发条件

- governance 无法连接（连续 `28P01`/`ECONNREFUSED`），重启后仍失败；
- 新口令验证失败，或旧口令仍可通过（改动不一致）；
- 迁移/启动失败，或出现无法解释的 5xx；
- 重建后容器配置与 §4 快照不一致且未获批（G-7）；
- 操作错误（改错文件/改错实例/口令不可用）；
- AP-4 决定回滚。

### 7.2 步骤（把旧口令恢复为“当前有效口令”）

1. 停止 governance（避免继续失败连接）：
   ```bash
   cd /opt/eaagp/deploy
   sudo docker compose -f docker-compose.prod.yml --env-file .env.prod stop governance
   ```
2. 恢复 `.env.prod`（§4 备份，600；注意恢复后属主可能变 root，按 AP-1 方案调整）：
   ```bash
   sudo install -m 600 -o root -g root \
     /opt/eaagp/backups/pg-rotation-<TS>/env.prod.before \
     /opt/eaagp/deploy/.env.prod
   sudo chown <AP-1 方案属主>:<组> /opt/eaagp/deploy/.env.prod   # 方案 A: cocomao:cocomao
   sudo chmod 600 /opt/eaagp/deploy/.env.prod
   sudo sha256sum /opt/eaagp/deploy/.env.prod   # 应回到 ENV_SHA_BEFORE
   ```
3. 用旧口令执行 `\password mfg`（旧值从密码库取；不要写命令行）：
   ```bash
   sudo docker exec -it deploy-postgres-1 psql -U mfg -d mfg_governance
   # \password mfg  → 旧口令（两次）→ \q
   ```
4. 按 §5 Step 6 的顺序重建：**postgres → governance**（同样两阶段，不合并）。
5. 反向验证：
   - 旧口令 TCP `SELECT 1` 成功（用 §7.3 的 `.pgpass` 容器，换成旧值）；
   - 新口令 TCP 被拒（`28P01`）——证明回滚彻底；
   - `pw_hash_fp` 回到 `OLD_HASH_FP`；
   - healthz 200、日志无 `28P01`、迁移数不变。
6. 记录回滚时间、原因、`NEW_HASH_FP`/`OLD_HASH_FP`、`ENV_SHA_BEFORE/AFTER`、验证输出、后续重试计划。

### 7.3 回滚限制

- 旧口令必须仍然可用；**没有旧口令就不要开始轮换**（AP-2 前提）。
- 如果旧口令已从密码库删除、且新口令也遗忘：本地 socket 是 trust，仍可
  `docker exec -it deploy-postgres-1 psql -U mfg` 进入并 `\password` 重置（mfg 是 superuser）；
  这是最后救援路径，需 AP-5。
- 回滚不恢复数据；不需要/不应该恢复 §4 的全库 dump（除非发生独立的数据事故）。
- 回滚后旧口令重新有效；若旧口令已泄露，应尽快安排**下一次**轮换，而不是长期停留在旧值。
- 回滚同样会留下 `env.prod.before` 等副本，按 §6.4 管理。

## 8. 演练计划（不触碰生产）

### 8.1 桌面演练（可立即）

1. 按 §1/§2 核对消费方、连接池与影响面；
2. 用只读命令跑 §5 Step 0（不改任何值），并与 §1.3 结果对照；
3. 确认密码库可取新/旧口令、两人角色、回滚截止；
4. 复核 §5 Step 7.2/7.3/7.5 探针命令（在非生产先跑通）；
5. 产出：演练记录与问题清单。

### 8.2 非生产全链路演练（建议，窗口前完成）

1. 用一次性 compose 栈（`postgres:16` + 一个读取 `DATABASE_URL` 的 dummy 客户端）复刻
   `POSTGRES_PASSWORD` → `DATABASE_URL` 的注入方式；
2. 按 §4–§5 完整执行：备份 → 停客户端 → `\password` → 改 `.env` → 重建 → 新旧口令 TCP 验证 → 写探针；
3. 按 §7 回滚，验证旧口令恢复、新口令被拒；
4. 记录耗时、失败点、命令修正；
5. **不得**把生产 `.env.prod` 或真实口令带入演练。本项 **NOT RUN**。

### 8.3 生产演练

不建议为演练而反复改生产口令；真实轮换即演练，回滚只在失败时执行。

## 9. 证据与台账

### 9.1 证据清单

| # | 证据 | 位置/形式 |
|---|---|---|
| P1 | AP-1..AP-6 授权、窗口、人员 | 工单 |
| P2 | 备份 manifest、dump sha256、TOC 行数 | `/opt/eaagp/backups/pg-rotation-<TS>/` |
| P3 | `.env.prod`/compose 前后 sha256、权限、行数 | 台账 + `stat` 输出（不含值） |
| P4 | `\password`（或受控 ALTER）时间/操作人/见证人 | 台账（不记录口令） |
| P5 | `pw_hash_fp` 变更前/后（必须不同） | SQL 输出 |
| P6 | 新口令 TCP 验证成功（7.2） | 命令输出（不含口令） |
| P7 | 旧口令 TCP 验证失败（`28P01`，7.3） | 命令输出 |
| P8 | 运行态 env 指纹（§6.2，两容器 = `NEW_FP`） | 命令输出（仅指纹） |
| P9 | governance 日志无 `28P01`/连接错误 | 日志摘录 |
| P10 | `pg_stat_activity` 连接池恢复 | SQL 输出 |
| P11 | `schema_migrations`/表数/行数不变 | SQL 输出 |
| P12 | 读验证（7.4）与写探针（7.5） | 命令输出 |
| P13 | 容器配置 before 快照 + 重建后 inspect 对比（G-7） | `container-config.before.txt` 与重建后输出 diff |
| P14 | 只读核对（§1.3）时间/命令/结果 | 本文 + 台账 |
| P15 | 回滚（如发生）时间/原因/反向验证 | 台账 |
| P16 | 旧口令副本处置（AP-6） | 台账 |
| P17 | OBS-1 解释：`.env.prod` 01:45Z 整体重写来源（AP-1 书面说明） | 工单 + `stat`/sha256 输出（不含值） |
| P18 | OBS-2 处置：巡检 cron 与窗口/权限方案的一致性（含窗口跨越 09:00 时的停用/恢复记录） | `crontab -l` + `health.log` 片段 |

### 9.2 轮换台账模板（不写明文）

| 时间(UTC) | 操作人 | 见证人 | 窗口 | ENV_SHA 前/后 | OLD_HASH_FP | NEW_HASH_FP | NEW_FP | 迁移数 | 新口令 TCP | 旧口令拒绝 | 回滚截止 | 结果 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |  |  |  |  |  |  |

> “sha256 前 12 位”用于对照，不足以恢复口令；仍按敏感信息保护。

## 10. 风险与未决

| # | 风险/未决 | 处理 |
|---|---|---|
| R1 | 单角色 `mfg` 且为 superuser | 本 runbook 不改角色权限；后续另立最小权限/分角色卡 |
| R2 | PostgreSQL 单角色只有一个口令，无法双口令平滑过渡 | 接受 1–3 分钟治理面停机；停 governance 后再改，避免混合失败 |
| R3 | `.env.prod` 664 / compose 666 | 轮换窗口经 AP-1 批准后收紧（§5 Step 5 三选一）；否则记录为遗留风险 |
| R4 | 旧口令可能已扩散到日志/备份/终端 | 轮换使旧值失效；清理历史副本需 AP-6，不能替代轮换 |
| R5 | `docker inspect` / `compose config` / `-e PGPASSWORD` 会泄露 | 本 runbook 明确禁用；用 `.pgpass` 临时文件（600）并清理；env 只看键名 |
| R6 | 轮换期间恰逢 D3/四眼窗口 | 禁止合并；排期互斥 |
| R7 | 回滚需要旧口令 | 开始前确认密码库可取；否则不开始 |
| R8 | 真实演练 NOT RUN | 先在非生产按 §8.2 演练，再排生产 |
| R9 | postgres 容器当初由 `docker-compose.prod.yml` + 已删除的 `docker-compose.override.yml` 创建 | 实测可观察配置与 prod compose 一致；仍用 §4 快照 + Step 6 重建后 diff 作为门禁 G-7 |
| R10 | `.env.prod.bak-*` 4 份旧 secret 副本（含 `root:root 644`） | AP-6 处置；轮换不会自动清理 |
| R11 | governance 容器也持有 `POSTGRES_PASSWORD`（`env_file` 注入，应用未使用） | 必须与 postgres 一起重建，§6.2 用指纹核验 |
| R12 | governance 无 healthcheck | 不能等 `(healthy)`；用日志 + 7.2/7.6 判定 |
| R13 | `ALTER ROLE … PASSWORD '<明文>'` 会写进 `pg_stat_activity`/服务端日志 | 强制 `\password`（§5 Step 4） |
| R14 | compose 命令漏 `--env-file .env.prod` 直接失败 | 所有步骤模板已带；窗口 checklist 逐条核对 |

## 11. 当前 NOT RUN 声明

- 窗口：**已获 Human 同意（单独窗口，2026-12-01；§2.7）**，具体时段**未指定**；
  **执行放行（AP-0）未获** → 本轮仍 **NOT RUN**；
- 只读核对（§1.3）：**DONE**（2026-12-01；仅查询，无写入、无值读取/记录）；
- 二次只读复核（§1.5）：**DONE**（2026-12-01T05:38Z；仅查询；发现 OBS-1/OBS-2）；
- 口令生成/读取/打印：**NOT RUN**（本轮未读取 `.env.prod` 的值）；
- `ALTER ROLE` / `\password`：**NOT RUN**；
- `.env.prod` / compose 修改、容器重建：**NOT RUN**；
- 新旧口令 TCP 验证、读/写探针、回滚：**NOT RUN**；
- 非生产全链路演练：**NOT RUN**。

## 12. 执行前检查清单（Pre-flight，T-24h 起）

> 每项打勾并写证据位置；任何一项 ❌ 或 NOT RUN → 不开窗。

**授权与人员**

- [ ] **AP-0** 执行放行（“可以开始轮换”）已获；**AP-1** 已同意单独窗口（2026-12-01）并**指定具体时段**、
      范围、权限方案（A/B/C）书面批准，避开 D3、四眼、发布/迁移窗口与本日 09:00 巡检；
- [ ] AP-2 新口令已在密码库，`NEW_FP` 已登记；**旧口令可取**（回滚必需）；
- [ ] AP-3 操作人 + 见证人、AP-4 关窗/回滚决策人、AP-5/AP-6 联系方式确定；
- [ ] 维护通知已发（业务/值班/节点侧），窗口时长与不可用预期写清。

**只读复核（开窗前 24h 内重跑 §1.5，含 §1.3 命令）**

- [ ] `.env.prod` 44 键、`POSTGRES_PASSWORD` 1 行、无 `DATABASE_URL`；
- [ ] `pw_charset=url_safe_only`、长度 ≥32；
- [ ] `migrations=69`；`public` 表 168；`market_session` 72 行；`dbsize` 与 §1.5 同量级（~142 MB）；
- [ ] `long_tx=0`、`lock_waiters=0`、governance `RestartCount=0`、postgres `healthy`；
- [ ] `healthz=200`；pg_hba 与 §1.5 一致（trust 仅 local/loopback/replication）；
- [ ] 审计查询面 `GET /audit/events` 返回 401/200（非 5xx）；
- [ ] `.env.prod`/compose 的 mode/sha256 与 §1.5 记录一致（否则先解释差异）；
- [ ] **OBS-1**：`.env.prod` 的 `mtime`/`ctime` 未再出现无法解释的变化；01:45Z 那次重写已有 AP-1 书面说明（P17）。

**门禁（G-x）**

- [ ] **G-1** 全库 dump 已完成且 `pg_restore -l` 可列 TOC（§4）；
- [ ] **G-2** `env.prod.before` / `docker-compose.prod.yml.before` 已 600 备份；
- [ ] **G-3** `container-config.before.txt` 已生成（无 secret）；
- [ ] **G-4** 磁盘可用 ≥ 2×DB（当前 ~169 GB，远超）；
- [ ] **G-5** 探针可用：`postgres:16` 本地镜像存在、governance 容器内 `pg` 模块可用；
- [ ] **G-6** 非生产演练（§8.2）已完成，命令/耗时/坑已修正；
- [ ] **G-7** override 漂移已解释：postgres 容器配置与 prod compose 一致（R9），重建后必须 diff 快照；
- [ ] **G-8** 密码库可取新旧值；回滚截止时间已定（建议 T+7d）；
- [ ] **G-9** OBS-1 已解释：`.env.prod` 01:45:21Z 整体重写的来源有 AP-1 书面说明；T-0 的 `ENV_SHA_BEFORE` 已重取（P17）；
- [ ] **G-10** OBS-2 已处置：巡检 cron 与权限方案一致（选 C 时 cron 已改 `sudo -n`/root），且窗口避开 09:00（P18）。

**环境与观察**

- [ ] 监控/日志观察窗口打开（healthz 看板、`docker logs -f deploy-governance-1`）；
- [ ] 两个终端（操作/见证）就绪；录屏/共享按安全要求关闭；
- [ ] 明确“本次不做”：不执行迁移、不改业务数据、不改 compose 结构、不清理 `.env.prod.bak-*`（另行 AP-6）。

## 13. 窗口 checklist（T-60m / T-0 / 收尾）

**T-60m**

- [ ] 重跑 §5 Step 0，结果与 §12 复核一致；
- [ ] 确认 AP-0 已放行、本窗口为**单独窗口**（无其他变更加入）；
- [ ] 确认无部署/迁移在跑；无长事务；`pg_stat_activity` 无异常客户端；
- [ ] `crontab -l` 已确认；窗口与本地 09:00 巡检不重叠（或已按 AP-1 临时停用，见 OBS-2）；
- [ ] 备份（§4）已完成并在 T-0 前重新确认 dump 完整；
- [ ] 新/旧口令均已在密码库可取；`NEW_FP`、`OLD_HASH_FP`、`ENV_SHA_BEFORE`（T-60m 实测值）写在台账。

**T-0（逐项勾选，记录时间/操作人/见证人）**

- [ ] Step 1 备份完成（P2）
- [ ] Step 2 生成新口令 + 形状自检通过（P14）
- [ ] Step 3 governance 已停（`docker ps` 证据）
- [ ] Step 4 `\password` 完成；`pw_hash_fp` ≠ `OLD_HASH_FP`（P5）
- [ ] Step 5 `.env.prod` 已更新：1 行、键名未变、mode 符合 AP-1；`ENV_SHA_AFTER` 已记（P3）
- [ ] Step 5b 确认未动 SecretRef / compose 结构
- [ ] Step 6 ③ postgres 重建 → `healthy`
- [ ] Step 6 ④ governance 重建 → `running`、`RestartCount=0`、日志 `listening on :3000`
- [ ] Step 6 快照 diff 一致（G-7 / P13）
- [ ] 7.1 healthz 内网/公网 200（P9 一并归档）
- [ ] 7.2 新口令 TCP `SELECT 1` 成功（P6）
- [ ] 7.3 旧口令 TCP 被拒 `28P01`（P7）
- [ ] 7.4 读验证：migrations 69 / tables 168（P11、P12）
- [ ] 7.5 写探针 `write_probe_tx=ok`（P12）
- [ ] 7.6 日志无 `28P01`、连接池恢复（P9、P10）
- [ ] 7.7 迁移/大小不变（P11）
- [ ] §6.2 两容器 env 指纹 = `NEW_FP`（P8）
- [ ] §6.3 `conns_before_alter=0`
- [ ] AP-4 判定：**关窗** 或 **回滚（§7）**

**收尾（T+）**

- [ ] 台账填完（§9.2），证据归档到 `$BK` 并 600；
- [ ] 旧口令副本按 AP-6 处置并记录（P16）；
- [ ] 若窗口内临时停用巡检 cron，已恢复并验证下一次 09:00 正常（P18）；
- [ ] OBS-1/OBS-2 的说明与处置已归档（P17/P18）；
- [ ] 窗口关闭通知已发；业务侧确认恢复；
- [ ] 观察 24h：governance 无 `28P01`、`RestartCount` 稳定、healthz 正常；
- [ ] 如回滚：记录原因与下次重试计划，旧口令按“已泄露”处理，尽快另排轮换。

## 14. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-01 | 首版：范围/影响/备份/轮换/验证/回滚/授权点/演练；生产 NOT RUN；不含任何口令明文 |
| 2026-12-01 | v0.2：新增口令生成与传递禁令（§2.5）、依赖服务与更新顺序（§2.6）、连接配置/URL 编码/连接池结论（§1.4）、2026-12-01 只读核对（§1.3）、旧口令失效确认与副本处置（§6）、SecretRef 边界（§5 Step 5b）、执行前检查清单（§12）、窗口 checklist（§13）；补充 R9–R14；**仍不含任何口令明文，轮换仍 NOT RUN** |
| 2026-12-01 | v0.3：记录 Human 已同意**单独窗口**（§2.7、AP-1 状态；执行仍待 AP-0）；新增 05:38Z 二次只读复核（§1.5，含 OBS-1 `.env.prod` 01:45Z 整体重写、OBS-2 每日 09:00 巡检 cron）、审计查询工具依赖（§1.2/§2.6）、方案 C 与 cron 冲突、G-9/G-10、P17/P18、Step 0 与窗口 checklist 增项；**未生成/未修改/未轮换口令，未改 `.env.prod`，未重启任何服务** |
