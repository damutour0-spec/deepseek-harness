# PG 口令轮换 Runbook（`POSTGRES_PASSWORD` / role `mfg`）

- 状态：**PREPARED / NOT RUN**（只完成只读基线与步骤设计；未生成、未修改、未轮换任何口令）
- 日期：2026-12-01
- 触发：任务输入表明 `POSTGRES_PASSWORD` 明文**曾在工具输出中出现**；本轮未再次读取/打印该值，
  也未确认扩散范围。按“可能已暴露”处理，轮换前先评估，轮换后旧口令立即失效。
- 对象：生产 PostgreSQL 16.16 容器 `deploy-postgres-1`，数据库 `mfg_governance`，角色 `mfg`
- 关联：
  - [只读基线](2026-12-01-d3-pg-readonly-baseline.md)
  - [Post-P1 未完成项 §4.2 PG-PWD](post-p1-open-items.md)
  - 部署 compose：[`deploy/docker-compose.prod.yml`](../../deploy/docker-compose.prod.yml)
  - 环境模板：[`deploy/.env.prod.example`](../../deploy/.env.prod.example)

> **本文不包含旧口令或新口令明文，也不授权执行轮换。**
> 轮换是生产变更：必须取得 §3 的授权、在维护窗口内由两人执行，并保留回滚口令。

## 1. 范围与当前事实

### 1.1 资产

| 项 | 值 |
|---|---|
| 容器 | `deploy-postgres-1`（`postgres:16`，无公网端口） |
| 数据库 / 角色 | `mfg_governance` / `mfg`（superuser、可登录） |
| 口令来源 | `/opt/eaagp/deploy/.env.prod` 的 `POSTGRES_PASSWORD=`（1 行） |
| 消费方式 | compose 把同一值注入 `postgres` 容器环境，并拼成 governance 的 `DATABASE_URL=postgres://mfg:${POSTGRES_PASSWORD}@postgres:5432/mfg_governance` |
| 加密 | `password_encryption=scram-sha-256` |
| 连接面 | 容器内/`127.0.0.1`/`::1` 为 **trust**；其他地址（含 compose 网络 governance → `postgres`）为 **scram-sha-256** |
| 数据量 | 约 141 MB；`schema_migrations` 69 条（2026-12-01 基线） |
| 当前轮换证据 | **无**（`UNKNOWN / NOT RUN`） |

### 1.2 谁在用这个口令

| 使用方 | 是否受影响 | 说明 |
|---|---|---|
| governance 容器（`pg` 连接池、启动迁移） | **是** | 通过 compose 网络 TCP + scram；口令不匹配 → 新连接 `28P01`，DB 相关 API 5xx；启动迁移失败则不启动 |
| 容器内 `docker exec ... psql -U mfg` | 否 | 本地 socket 为 trust；这是**救援路径**，不验证口令 |
| 宿主机上读 `.env.prod` 的运维脚本 | 否（读取新值后自动生效） | 如 `fix-and-sign-release.sh`、`run-seed-*` 等；不要用写死 `mfg:mfg` 的旧诊断脚本做验证 |
| node-agent / 节点 | 否（间接） | 不直连 PG，只经治理 API；治理面中断时任务轮询会失败 |
| Caddy / Console 静态资源 | 否 | 不连 PG |
| 备份/监控脚本 | 视实现 | 用 `docker exec` 本地 trust 的不受影响；外部 `DATABASE_URL` 客户端需同步更新 |

> 注意：`deploy/collect-p07-evidence.sh` 等历史脚本内写死了 `mfg:mfg`（本地/历史默认），
> **不是生产口令**；轮换后不要用它做验证。

## 2. 影响与风险

### 2.1 可用性

- 轮换窗口内需要**短暂停止 governance**（推荐），避免“旧连接继续用、新连接用旧口令失败”的混合状态。
- 预计治理面不可用 1–3 分钟；总窗口 30 分钟（含备份/验证/回滚余量）。
- `postgres` 容器重建会短暂中断数据库（命名卷 `pgdata` 保留，**不丢数据**）。
- 进行中的 Session/TaskRun 可能收到 5xx 或超时；恢复后按幂等/重试语义继续；**不修改业务数据**。
- `/healthz` 是静态端点，**200 不代表数据库可用**；不能用它作为唯一验证。

### 2.2 安全

- 轮换后旧口令立即失效；这是对“明文曾出现在工具输出”的唯一有效止损。
- 旧口令仍可能存在于：历史终端滚动、聊天/工单、日志、备份、`docker inspect` 输出、shell history、
  其他机器的 `.env`。**轮换不能清理这些副本**，只能让旧值失效。
- 不要把新/旧口令写入仓库、文档、工单、聊天、命令参数、`docker run -e`、`docker inspect` 输出。
- `docker inspect` 会显示容器 env（含 `POSTGRES_PASSWORD`）；`docker compose config` 会展开 secret。
  **本 runbook 不使用这两条命令。**
- 当前 `.env.prod` 权限 **664**、compose **666**（属主 `cocomao`）。这是已记录加固项；
  轮换窗口可顺带收紧（`.env.prod` 600 root；compose 640 root:cocomao），但需 AP-1 明确批准，
  且收紧后要确认 cocomao 的运维脚本仍可读。

### 2.3 数据

- 口令轮换**不修改 schema、不删除数据**；不执行迁移。
- `pg_dump` 自定义格式**不包含角色口令哈希**；`pg_dumpall` 会包含，非必要不要用。
- 回滚是“改回旧口令”，不是恢复数据库；**不要**用全库 dump 做口令回滚。

### 2.4 新口令字符集（关键）

compose 直接拼接
`DATABASE_URL: postgres://mfg:${POSTGRES_PASSWORD}@postgres:5432/mfg_governance`，
**没有做 URL 编码**。因此新口令必须是 URL-safe 字符集，否则轮换后 governance 会连接串解析失败：

- 推荐：`openssl rand -hex 32`（64 个十六进制字符）；
- 或 base64url（`A-Z a-z 0-9 - _`，去掉 `=`）；
- **避免** `@ : / ? # % & + =`、空格、引号、反斜杠、`$`、换行；
- 长度至少 32 字符；用密码库生成/保存，不要手写。

## 3. 授权点与前置条件

| 授权点 | 谁批准 | 内容 |
|---|---|---|
| **AP-1** | Human（生产负责人） | 批准轮换原因、维护窗口、影响范围、是否同时收紧文件权限 |
| **AP-2** | 密码保管人 | 生成 32+ 字符随机新口令，写入密码库；旧口令保留至回滚截止 |
| **AP-3** | Ops + 见证人 | 两人执行：一人操作、一人核对命令与输出 |
| **AP-4** | Human / 值班负责人 | 验证通过后关闭窗口；失败时批准回滚 |
| **AP-5** | Human + DBA + SEC | 仅在口令彻底丢失/无法回滚等异常时，批准更激进的恢复（如本地 trust 重置） |

前置条件（全部满足才可开始）：

- [ ] AP-1 窗口已批准；避开 2026-12-02 真实四眼验收、D3 生产应用、任何迁移/发布窗口；
- [ ] 新口令已在密码库；**旧口令仍可取用**（回滚必需）；
- [ ] 全库备份完成并验证（§4）；
- [ ] `.env.prod` 与 compose 已备份（600），sha256 已记录；
- [ ] 当前没有迁移/部署在跑；`pg_stat_activity` 无长事务；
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

# 4) 基线
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c "
SELECT 'migrations='||count(*) FROM schema_migrations;
SELECT 'db_size='||pg_size_pretty(pg_database_size('mfg_governance'));
SELECT 'role='||rolname||' super='||rolsuper||' login='||rolcanlogin FROM pg_roles WHERE rolname='mfg';
" | sudo tee "$BK/baseline.txt"
```

验收：dump 以 `PGDMP` 开头、大小 > 1 KiB、`toc` 非空（`sudo wc -l "$BK/mfg_governance.toc"`）；
`before.sha256` 已记录。
备份包含业务数据与旧口令，按生产秘密管理；不复制到操作端本地。

## 5. 轮换步骤（维护窗口）

> 命令中的 `<NEW_PASSWORD>` / `<OLD_PASSWORD>` 只是占位符，**不要**把真实值粘贴到本文或日志。

### Step 0：只读 preflight

```bash
# 容器/健康/迁移/连接基线（不打印 env）
sudo docker ps --format '{{.Names}}\t{{.Status}}' | grep -E 'deploy-(postgres|governance)-1'
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c "
SELECT 'migrations='||count(*) FROM schema_migrations;
SELECT 'sessions='||count(*) FROM pg_stat_activity WHERE datname='mfg_governance';
SELECT 'long_tx='||count(*) FROM pg_stat_activity
 WHERE datname='mfg_governance' AND state='active' AND now()-query_start > interval '5 min';
"
curl -s -o /dev/null -w 'healthz=%{http_code}\n' http://127.0.0.1:8080/healthz
```

记录 `.env.prod` 的 sha256/权限（不读内容）：

```bash
sudo stat -c '%a %U:%G %s %y' /opt/eaagp/deploy/.env.prod
sudo sha256sum /opt/eaagp/deploy/.env.prod
```

### Step 1：停止 governance（推荐）

```bash
cd /opt/eaagp/deploy
sudo docker compose -f docker-compose.prod.yml --env-file .env.prod stop governance
sudo docker ps --format '{{.Names}}\t{{.Status}}' | grep -E 'deploy-(postgres|governance)-1'
```

postgres 保持运行；治理面此时不可用（预期）。

### Step 2：修改 role `mfg` 的口令

在容器内用交互式 `\password`，避免口令进入 argv / shell history：

```bash
sudo docker exec -it deploy-postgres-1 psql -U mfg -d mfg_governance
# psql 提示符内：
#   \password mfg
#   输入新口令两次（SCRAM）
#   \q
```

说明：

- 本地 socket 是 trust，所以即使旧口令未知也能进入并执行 `\password`（这是救援路径）。
- `\password` 会发送 `ALTER ROLE ... PASSWORD`，不把明文写进 shell 历史；仍不要录屏/复制终端。
- 若自动化环境无法交互，可由 DBA 通过受控 stdin 执行 `ALTER ROLE`；禁止把口令放在 `psql -c "..."`
  或 `docker exec -e PGPASSWORD=...` 的参数中。
- 修改后**现有连接仍可用**（旧连接已认证）；新连接开始要求新口令。

### Step 3：更新 `.env.prod`（只改一行）

推荐用“从 stdin 读新口令、原子替换、不停留在 argv”的小工具。示例（先保存为
`/tmp/set_pg_password.py`，**脚本本身不含 secret**）：

```python
#!/usr/bin/env python3
# 从 stdin 读取一行新口令；原子替换 .env.prod 的 POSTGRES_PASSWORD 行。
# 不打印口令；保留其他行；结果权限 600。
import os, sys, tempfile

path = "/opt/eaagp/deploy/.env.prod"
new = sys.stdin.readline().rstrip("\n")
if len(new) < 32:
    raise SystemExit("new password too short (min 32 chars)")
if "\n" in new or "\r" in new:
    raise SystemExit("new password must be one line")

with open(path, "r", encoding="utf-8") as fh:
    lines = fh.readlines()
idx = [i for i, line in enumerate(lines) if line.startswith("POSTGRES_PASSWORD=")]
if len(idx) != 1:
    raise SystemExit(f"expected exactly one POSTGRES_PASSWORD line, found {len(idx)}")
lines[idx[0]] = f"POSTGRES_PASSWORD={new}\n"

fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), prefix=".env.prod.", text=True)
try:
    os.fchmod(fd, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        fh.writelines(lines)
    os.replace(tmp, path)
finally:
    if os.path.exists(tmp):
        os.unlink(tmp)
```

执行：

```bash
# 新口令从密码库取出；不要 echo / 不要写命令参数
read -rs NEW_PASSWORD
printf '%s\n' "$NEW_PASSWORD" | sudo python3 /tmp/set_pg_password.py
unset NEW_PASSWORD
sudo rm -f /tmp/set_pg_password.py

sudo stat -c '%a %U:%G %s %y' /opt/eaagp/deploy/.env.prod
sudo sha256sum /opt/eaagp/deploy/.env.prod
```

验证：

- `POSTGRES_PASSWORD=` 仍恰好 1 行；
- 文件权限 600（本模板默认收紧；需 AP-1 批准；如不批准，改用保留原 mode 的实现并在台账记录）；
- 其他行未改（可用 `sudo diff` **只看行号/键名**，不要把含 secret 的 diff 输出到日志）；
- 旧 `.env.prod` 备份在 §4。

> 不要用 `sed -i "s/.../$NEW/"`：新口令会进入 argv/进程列表和 shell history。

### Step 4：重建 postgres + governance

```bash
cd /opt/eaagp/deploy
sudo docker compose -f docker-compose.prod.yml --env-file .env.prod \
  up -d --force-recreate postgres governance

# 等待
sudo docker compose -f docker-compose.prod.yml --env-file .env.prod ps
sudo docker inspect -f 'postgres={{.State.Status}} health={{if .State.Health}}{{.State.Health.Status}}{{else}}n/a{{end}}' deploy-postgres-1
sudo docker inspect -f 'governance={{.State.Status}}' deploy-governance-1
```

说明：

- `postgres` 容器的 `POSTGRES_PASSWORD` 仅在**首次初始化数据目录**时用于建角色；对已存在的
  `pgdata` 卷，重建容器**不会**改角色口令。真正改口令的是 Step 2 的 `ALTER ROLE`。
- 仍要重建 postgres，是为了让容器 env 与真实口令一致，避免未来“删卷重建/灾难恢复”时用旧值初始化。
  命名卷 `pgdata` 保留，数据不丢；重建期间 DB 短暂中断。
- 如采用“最小变更”方案（只重建 governance、暂不重建 postgres），必须在记录中注明
  postgres 容器 env 仍是旧值，并在下一次维护补齐；不推荐。
- governance 启动时会跑 `migrate-and-start.mjs`；口令正确时迁移清单不变，**不应新增迁移**。

### Step 5：验证

#### 5.1 连接/日志

```bash
# 治理面健康（静态；仅参考）
curl -s -o /dev/null -w 'healthz=%{http_code}\n' http://127.0.0.1:8080/healthz

# 认证失败/连接错误（应为空）
sudo docker logs --since 10m deploy-governance-1 2>&1 \
  | grep -Ei 'password authentication failed|28P01|ECONNREFUSED|too many clients' || echo 'no auth/connection errors'

# 连接池已建立（client_addr 为 compose 网络地址，非 127.0.0.1）
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c "
SELECT usename, COALESCE(client_addr::text,'local'), state, count(*)
  FROM pg_stat_activity WHERE datname='mfg_governance'
 GROUP BY 1,2,3 ORDER BY 1,2,3;"
```

#### 5.2 显式验证“新口令可通过、旧口令被拒”（scram，非 loopback）

由于容器内 `127.0.0.1` 是 trust，必须在**另一个容器**里经 compose 网络连 `postgres` 才验证口令。
用临时 `.pgpass`（600，挂载只读），避免 `-e PGPASSWORD` 进入 argv：

```bash
NET=$(sudo docker inspect -f '{{range $k, $_ := .NetworkSettings.Networks}}{{$k}}{{end}}' deploy-postgres-1)
echo "network=$NET"

# 新口令：期望 SELECT 1
TMP=$(mktemp); chmod 600 "$TMP"
printf 'postgres:5432:mfg_governance:mfg:%s\n' "<NEW_PASSWORD>" > "$TMP"
sudo docker run --rm --network "$NET" --user "$(id -u):$(id -g)" \
  -v "$TMP:/tmp/.pgpass:ro" -e PGPASSFILE=/tmp/.pgpass \
  --entrypoint psql postgres:16 -h postgres -U mfg -d mfg_governance -c 'SELECT 1 AS new_password_ok;'
rm -f "$TMP"

# 旧口令：期望失败（password authentication failed）
TMP=$(mktemp); chmod 600 "$TMP"
printf 'postgres:5432:mfg_governance:mfg:%s\n' "<OLD_PASSWORD>" > "$TMP"
sudo docker run --rm --network "$NET" --user "$(id -u):$(id -g)" \
  -v "$TMP:/tmp/.pgpass:ro" -e PGPASSFILE=/tmp/.pgpass \
  --entrypoint psql postgres:16 -h postgres -U mfg -d mfg_governance -c 'SELECT 1;' \
  ; echo "old_password_exit=$? (expect non-zero)"
rm -f "$TMP"
```

注意：

- 真实口令只写入临时文件（600），容器以宿主机当前 uid 运行，避免 root/999 读不到；
  不进入 argv/env/日志。`<NEW_PASSWORD>`/`<OLD_PASSWORD>` 必须由操作者从密码库安全代入，
  **不要**把本段复制到公共终端回滚区。
- 若口令包含 `:` 或 `\`，`.pgpass` 需要反斜杠转义；建议生成 base64 字符集口令以简化。
- 如果旧口令验证意外成功，说明 `ALTER ROLE` 未生效或连到了错误实例；停止并回滚/排查。
- 若镜像 `postgres:16` 不在本地且无法拉取，可改用已存在的 `deploy-postgres` 镜像 tag；
  不要为此安装新组件。

#### 5.3 迁移与数据

```bash
sudo docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -X -q -t -A -F '|' -c "
SELECT 'migrations='||count(*) FROM schema_migrations;
SELECT 'latest='||filename FROM schema_migrations ORDER BY applied_at DESC LIMIT 1;
SELECT 'sessions='||count(*) FROM market_session;"
```

期望：迁移数与 §4 基线一致；无新增迁移；业务表可读。治理面恢复后做一次只读 API/健康检查
（如现有 Console 页面或只读查询）；**不要**为了验证而写业务数据。

## 6. 回滚

### 6.1 触发条件

- governance 无法连接（连续 `28P01`/`ECONNREFUSED`），重启后仍失败；
- 新口令验证失败，或旧口令仍可通过（说明改动不一致）；
- 迁移/启动失败，或出现无法解释的 5xx；
- 操作错误（改错文件/改错实例/口令不可用）；
- AP-4 决定回滚。

### 6.2 步骤

1. 停止 governance（避免继续失败连接）：
   ```bash
   cd /opt/eaagp/deploy
   sudo docker compose -f docker-compose.prod.yml --env-file .env.prod stop governance
   ```
2. 恢复 `.env.prod`（§4 备份，600）：
   ```bash
   sudo install -m 600 -o root -g root \
     /opt/eaagp/backups/pg-rotation-<TS>/env.prod.before \
     /opt/eaagp/deploy/.env.prod
   sudo sha256sum /opt/eaagp/deploy/.env.prod
   ```
3. 用旧口令执行 `\password mfg`（旧值从密码库取；不要写命令行）：
   ```bash
   sudo docker exec -it deploy-postgres-1 psql -U mfg -d mfg_governance
   # \password mfg  → 旧口令
   ```
4. 重建：
   ```bash
   sudo docker compose -f docker-compose.prod.yml --env-file .env.prod \
     up -d --force-recreate postgres governance
   ```
5. 按 §5.1/§5.2 验证：新（此处为旧）口令通过、错误口令被拒、日志无 `28P01`、迁移数不变。
6. 记录回滚时间、原因、旧/新 sha256 前 12 位、验证证据、后续重试计划。

### 6.3 回滚限制

- 旧口令必须仍然可用；**没有旧口令就不要开始轮换**。
- 如果旧口令已从密码库删除、且新口令也遗忘：本地 socket 是 trust，仍可用
  `docker exec -it deploy-postgres-1 psql -U mfg` 进入并 `\password` 重置（mfg 是 superuser）；
  这是最后救援路径，需 AP-5。
- 回滚不恢复数据；不需要/不应该恢复 §4 的全库 dump（除非发生独立的数据事故）。
- 回滚后旧口令重新有效；若旧口令已泄露，应尽快安排下一次轮换，而不是长期停留在旧值。

## 7. 演练计划（不触碰生产）

### 7.1 桌面演练（可立即）

1. 按 §1/§2 核对消费方与影响面；
2. 用只读命令跑 §5 Step 0（不改任何值）；
3. 确认密码库可取新/旧口令、两人角色、回滚截止；
4. 复核 §5.2 的临时 `.pgpass` 命令（在非生产先跑通）；
5. 产出：演练记录与问题清单。

### 7.2 非生产全链路演练（建议）

1. 用一次性 compose 栈（postgres:16 + 一个读取 `DATABASE_URL` 的 dummy 客户端）复刻
   `POSTGRES_PASSWORD` → `DATABASE_URL` 的注入方式；
2. 按 §4–§5 完整执行：备份 → 停客户端 → `\password` → 改 `.env` → 重建 → §5.2 新旧口令验证；
3. 按 §6 回滚，验证旧口令恢复；
4. 记录耗时、失败点、命令修正；
5. **不得**把生产 `.env.prod` 或真实口令带入演练。本项 **NOT RUN**。

### 7.3 生产演练

不建议为演练而反复改生产口令；真实轮换即演练，回滚只在失败时执行。

## 8. 证据与台账

### 8.1 证据清单

| # | 证据 | 位置/形式 |
|---|---|---|
| P1 | AP-1 授权、窗口、人员 | 工单 |
| P2 | 备份 manifest、dump sha256、TOC 行数 | `/opt/eaagp/backups/pg-rotation-<TS>/` |
| P3 | `.env.prod` 前后 sha256、权限、行数 | 台账 + `stat` 输出（不含值） |
| P4 | `ALTER ROLE` 时间/操作人/见证人 | 台账（不记录口令） |
| P5 | 新口令 TCP 验证 `SELECT 1` 成功 | 命令输出（不含口令） |
| P6 | 旧口令 TCP 验证失败（`28P01`） | 命令输出 |
| P7 | governance 日志无 `28P01`/连接错误 | 日志摘录 |
| P8 | `pg_stat_activity` 连接池恢复 | SQL 输出 |
| P9 | `schema_migrations` 数不变 | SQL 输出 |
| P10 | 回滚（如发生）时间/原因/验证 | 台账 |

### 8.2 轮换台账模板（不写明文）

| 时间(UTC) | 操作人 | 见证人 | 窗口 | 旧值 sha256 前 12 | 新值 sha256 前 12 | `.env.prod` sha256 前/后 | 迁移数 | 新口令验证 | 旧口令拒绝 | 回滚截止 | 结果 |
|---|---|---|---|---|---|---|---|---|---|---|---|
|  |  |  |  |  |  |  |  |  |  |  |  |

> “sha256 前 12 位”用于对照，不足以恢复口令；仍按敏感信息保护。

## 9. 风险与未决

| # | 风险/未决 | 处理 |
|---|---|---|
| R1 | 单角色 `mfg` 且为 superuser | 本 runbook 不改角色权限；后续另立最小权限/分角色卡 |
| R2 | PostgreSQL 单角色只有一个口令，无法双口令平滑过渡 | 接受 1–3 分钟治理面停机；停 governance 后再改，避免混合失败 |
| R3 | `.env.prod` 664 / compose 666 | 轮换窗口经 AP-1 批准后收紧；否则记录为遗留风险 |
| R4 | 旧口令可能已扩散到日志/备份/终端 | 轮换使旧值失效；清理历史副本需单独授权，不能替代轮换 |
| R5 | `docker inspect` / `compose config` / `-e PGPASSWORD` 会泄露 | 本 runbook 明确禁用；用 `.pgpass` 临时文件（600）并清理 |
| R6 | 轮换期间恰逢 D3/四眼窗口 | 禁止合并；排期互斥 |
| R7 | 回滚需要旧口令 | 开始前确认密码库可取；否则不开始 |
| R8 | 真实演练 NOT RUN | 先在非生产按 §7.2 演练，再排生产 |

## 10. 当前 NOT RUN 声明

- 口令生成/读取/打印：**NOT RUN**（本轮未读取 `.env.prod` 的值）；
- `ALTER ROLE` / `\password`：**NOT RUN**；
- `.env.prod` / compose 修改、容器重建：**NOT RUN**；
- 新旧口令 TCP 验证、回滚：**NOT RUN**；
- 非生产演练：**NOT RUN**。

## 11. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-01 | 首版：范围/影响/备份/轮换/验证/回滚/授权点/演练；生产 NOT RUN；不含任何口令明文 |
