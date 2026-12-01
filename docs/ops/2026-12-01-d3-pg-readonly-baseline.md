# 2026-12-01 D3 / PG 只读基线（生产）

- 状态：**只读核对完成；未执行任何写操作**
- 时间：2026-12-01T04:44:54Z（CST 12:44:54）
- 仓库 HEAD：`67ff0fcd35977228240c0fb7cddc0b2aaf4b3f6c`
- 目标主机：`EAAGP`（治理面 `10.0.6.185`；`cocomao` + sudo）
- 关联：
  - [D3 生产应用 runbook](d3-production-apply-runbook.md)
  - [PG 口令轮换 runbook](pg-password-rotation-runbook.md)
  - [D3 实现记录](d3-tenant-config-implementation.md)
  - [Post-P1 未完成项 §4.2 PG-PWD](post-p1-open-items.md)

> 本文只记录**只读**事实，不包含任何口令、密钥或 `.env.prod` 内容。
> 所有 SQL 均通过 `docker exec ... psql` 执行，未写库、未迁移、未改 `.env.prod`、未重启服务。

## 1. 结论（先看）

| 问题 | 结论 | 证据 |
|---|---|---|
| v64 是否已应用？ | **否**。`schema_migrations` 共 **69** 条，最新为 `migration-v63-p1-knowledge-context-schema-tighten.sql`；v64 行数 **0** | §3.1 |
| `tenant_config` 是否存在/空表？ | **表不存在**（`to_regclass('public.tenant_config')` = NULL），因此也无“空表”可言 | §3.2 |
| D3 代码是否已部署？ | **否**。镜像 `sha256:1e01f243…` 构建于 `2026-12-01T01:45:22Z`，早于 D3 提交 `54fb132`（`2026-12-01T11:52:03+08:00`）；`/app/dist/config/tenant-config.js` 不存在，`resolveSubscriptionRequired` 导出计数 0 | §3.3 |
| tenant-a 是否已有覆盖行？ | **否**（表不存在，无行） | §3.2 |
| 全局 `market.subscription.required` 是否开启？ | **否**。容器 env `MARKET_SUBSCRIPTION_REQUIRED` 未设置；`.env.prod` 无该键 | §3.4 |
| 现在能否应用 tenant-a 覆盖行？ | **不能**。前置 `v64` 与 D3 代码均未就绪；dry-run 已返回 `BLOCKED` | §4 |
| PG 口令轮换是否已执行？ | **否**。仅完成只读基线与 runbook；轮换 **NOT RUN** | §5 |

## 2. 访问与复现方式

> 仅记录命令形状；sudo 口令通过环境变量注入，**未写入本文/脚本/日志**。

```powershell
# 操作端（Windows PowerShell）
$env:EAAGP_SUDO_PW = '<从密码库注入>'
ssh -i "$env:USERPROFILE\.ssh\eaagp_deploy" `
    -o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL `
    cocomao@10.0.6.185
```

```bash
# 治理主机（只读示例）
sudo -S docker exec -i deploy-postgres-1 \
  psql -U mfg -d mfg_governance -X -q -t -A -F '|' \
  -c "SELECT filename, applied_at FROM schema_migrations ORDER BY applied_at DESC LIMIT 3;"
```

## 3. 只读证据

### 3.1 迁移状态

```text
MIG_TOTAL=69
MIG_LATEST=migration-v63-p1-knowledge-context-schema-tighten.sql@2026-11-26 03:21:00.036248+00
V64_COUNT=0
```

SQL：

```sql
SELECT count(*) FROM schema_migrations;
SELECT filename, applied_at FROM schema_migrations ORDER BY applied_at DESC LIMIT 1;
SELECT count(*) FROM schema_migrations
 WHERE filename='migration-v64-p1-tenant-config.sql';
```

### 3.2 `tenant_config`

```text
TENANT_CONFIG_REGCLASS=NULL
```

```sql
SELECT COALESCE(to_regclass('public.tenant_config')::text,'NULL');
```

因为表不存在，未执行 `SELECT count(*) FROM tenant_config`（执行会报错）。
`tenant-a` 的覆盖行自然也不存在。

### 3.3 已部署代码与镜像

```text
IMAGE_ID=sha256:1e01f243bba4aef0a5a627885e46a52fc9fef556ea487d19f44c298681279490
IMAGE_CREATED=2026-12-01T01:45:22.048056831Z
GOV_TENANT_CONFIG_JS=no
GOV_RESOLVE_EXPORT=0
```

```bash
sudo -S docker inspect -f '{{.Image}} {{.Created}}' deploy-governance-1
sudo -S docker exec deploy-governance-1 test -s /app/dist/config/tenant-config.js; echo $?
sudo -S docker exec deploy-governance-1 \
  grep -c resolveSubscriptionRequired /app/dist/market/subscription.js
```

解读：镜像构建时间早于 D3 提交；当前镜像没有 `tenant-config` 模块，也没有
`resolveSubscriptionRequired` 导出。**此时即使写入 tenant-a 覆盖行也不会生效**。
D3 代码部署需按 [D3 runbook](d3-production-apply-runbook.md) §4 的独立授权执行；
容器入口 `scripts/migrate-and-start.mjs` 会在启动时自动应用 v64（只建表）。

### 3.4 全局 gate 与环境文件

```text
GATE_ENV=REQ=__UNSET__ TENANTS=__UNSET__
MARKET_LINE_COUNT=0
PG_PASSWORD_LINE_COUNT=1
ENV_STAT=664|cocomao|cocomao|2869|2026-12-01 09:45:21.236341971 +0800
ENV_SHA=044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2
COMPOSE_STAT=666|cocomao|cocomao|8895|2026-11-27 23:39:59.534207690 +0800
COMPOSE_SHA=e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38
```

要点：

- 容器内 `MARKET_SUBSCRIPTION_REQUIRED` 与 `..._TENANTS` 均未设置；
- `.env.prod` 无 `MARKET_SUBSCRIPTION_REQUIRED*` 行（`MARKET_LINE_COUNT=0`）；
- `.env.prod` 中 `POSTGRES_PASSWORD=` 行数为 1（未读取其值）；
- `.env.prod` 权限为 **664**、compose 为 **666**（属主 `cocomao`）。这是已记录的安全加固项，
  本轮**未修改**（见 PG runbook §2.2/§9）。

### 3.5 租户、Grant 与数据库

```text
TENANTS=default:active,tenant-a:active
DB_SIZE=141 MB
PG_VERSION=16.16 (Debian 16.16-1.pgdg13+1)
GRANTS=tenant-a:REVOKED:18
```

- 生产只有 `default` 与 `tenant-a` 两个租户；D3 的对照租户使用 `default`
  （设计/测试文档中的 `tenant-b` 是测试夹具名）。
- 当前 `market_grant` 只有 tenant-a 的 **18 条 REVOKED**，**没有 ACTIVE Grant**。
  因此“tenant-a 无订阅 → 创建 Session 被 403”这条 HTTP 行为验收**当前无法真实执行**；
  需先有 ACTIVE Grant/Subscription 夹具，或改为等夹具就绪后的独立验收（不得伪造）。

### 3.6 PG 认证与连接

```text
PASSWORD_ENCRYPTION=scram-sha-256
ROLES=mfg:super=true:login=true
ACTIVITY=mfg::idle:2,mfg:psql:active:1
HBA:
  local   all          all                  trust
  host    all          all  127.0.0.1       trust
  host    all          all  ::1             trust
  local   replication  all                  trust
  host    replication  all  127.0.0.1       trust
  host    replication  all  ::1             trust
  host    all          all  all             scram-sha-256
```

解读：

- `mfg` 是**超级用户**且可登录；密码用 SCRAM-SHA-256 存储；
- 容器内/回环连接是 `trust`（所以 `docker exec psql -U mfg` 不需要口令），
  其他地址（含 compose 网络里 governance → `postgres`）走 `scram-sha-256`；
- 因此 PG 口令轮换会影响 governance 的 TCP 连接，但不影响容器内本地 `psql` 救援路径。

### 3.7 健康与临时文件

```text
HEALTHZ=200
TMP_LEFTOVER=0
```

`/healthz` 是**静态**端点（`governance/src/index.ts`），200 不代表数据库可用；
PG 轮换验证不能只看 healthz。D3 dry-run 上传的临时脚本已清理（`/tmp/eaagp-d3-apply-*` 剩余 0）。

## 4. D3 dry-run 实测（只读）

执行（无 `--apply`，不写库）：

```powershell
$env:EAAGP_SUDO_PW = '<从密码库注入>'
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode preflight
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode apply --no-full-backup
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode rollback
```

结果：

| 命令 | 退出码 | 状态 | 说明 |
|---|---|---|---|
| `--mode preflight` | 0 | `BLOCKED` | v64 未应用、`tenant_config` 不存在、D3 代码未部署 |
| `--mode apply`（无 `--apply`） | 3 | `BLOCKED` | 打印计划前即中止；**未建目录、未备份、未写库** |
| `--mode rollback`（无 `--apply`） | 0 | `NOT_APPLICABLE` | 表不存在，无行可回滚；**未写库** |

`--mode verify` 与任何 `--apply` 均 **NOT RUN**（前置未满足 / 未授权）。
完整输出已由脚本以 `D3_EVIDENCE_JSON=...` 单行 JSON 打印；本次未落盘为生产证据文件
（dry-run 不创建 evidence 目录）。

## 5. PG 口令轮换基线

| 项 | 当前值 |
|---|---|
| 轮换状态 | **NOT RUN** |
| 触发 | 任务输入：`POSTGRES_PASSWORD` 明文曾出现在工具输出中（详见 PG runbook §1） |
| 角色 | `mfg`（superuser / login） |
| 加密 | `scram-sha-256` |
| 连接面 | 无公网端口；仅 compose 网络 + 宿主机 loopback |
| `.env.prod` | 664，含 1 行 `POSTGRES_PASSWORD=`（未读取值） |
| 备份 | 未执行（轮换尚未授权；runbook 要求先备份） |
| 轮换记录 | 无 |

## 6. 本次未执行（NOT RUN）

- 生产迁移 / `npm run migrate` / 任何 DDL；
- 写入 `tenant_config` 或任何业务表；
- 修改 `.env.prod` / compose / 全局 env；
- 重启/重建任何容器；
- PG 口令轮换、`ALTER ROLE`、`.env.prod` 改写；
- `--mode verify`（无已应用对象）、`--apply`、`--mode rollback --apply`；
- 真实 HTTP 订阅门验收（当前无 ACTIVE Grant 夹具）。

## 7. 复现与证据边界

- 本文所有数字均来自 2026-12-01T04:44:54Z 的只读查询；
- `schema_migrations` 会随任何授权部署变化，应用前必须重新跑 preflight，不能复用本基线；
- `.env.prod` 的 sha256 仅用于完整性对照，不包含口令明文；
- 证据保留：本文件 + 操作端 dry-run 输出（建议后续落盘到
  `/opt/eaagp/evidence/d3-tenant-config/`，本次 dry-run 未创建目录）。

## 8. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-01 | 首版：v64/tenant_config/D3 代码/全局 gate/租户/PG 认证只读基线；D3 dry-run 结果；PG 轮换 NOT RUN |
