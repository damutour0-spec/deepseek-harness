# item 182 D4 隔离 pg_restore 实测方案（2026-12-27）

- 状态：**NOT RUN**。本机 Windows 有 Docker 客户端，但引擎未运行（`docker version` 无法连接 `npipe:////./pipe/docker_engine`），且 PATH 中无 `pg_restore`。因此没有执行真实恢复，也没有写成 PASS。
- 这不是 item 182 LAB 栈，不是 G1，不连接 `10.0.6.185`，不读生产 dump，不复制生产 secret。
- 不称 item 182 已验证、不称 M4 PASS、不称准入。

## 1. 代码修复（已在 compose，仍待隔离实测）

`compose.lab182.yml` 的 `lab-pg-restore` 不再把 `/usr/bin/pg_restore` 直接当入口。容器内 shell 执行：

```sh
exec /usr/bin/pg_restore --no-owner --no-privileges --exit-on-error -d "$PGDATABASE" /backup/current-20261225.dump
```

`PGHOST`、`PGPORT=5432`、`PGUSER`、`PGPASSWORD`、`PGDATABASE` 仍由 compose environment 注入。口令只留在 `PGPASSWORD`，不进 command，也不写入本方案。compose 文件里数据库名变量写成 `$$PGDATABASE`，避免被 `docker compose config` 提前展开。

窗口命令（未来窗口；本方案未执行）：

```bash
docker compose -p eaagp-lab182 --profile restore -f compose.lab182.yml --env-file .env.lab182 run --rm lab-pg-restore
```

## 2. 可执行的隔离探针

脚本：`.tasks/in-progress/ITEM-182-EXTERNAL-LAB/isolated-pg-restore-probe.mjs`

默认 dry-run，不启动容器，退出码 0，`runStatus=NOT RUN`，`measured=false`。

真实测量（仅隔离 Docker；本任务未跑）：

```bash
LAB182_D4_PROBE_CONFIRM=ISOLATED-PG-RESTORE-PROBE \
  node .tasks/in-progress/ITEM-182-EXTERNAL-LAB/isolated-pg-restore-probe.mjs --execute \
  --evidence-dir /tmp/eaagp-lab182-d4probe-evidence
```

探针只创建并在结束时删除：

- 网络 `eaagp-lab182-d4probe-net`
- 容器 `eaagp-lab182-d4probe-pg`（镜像 `postgres:16`）
- 库 `lab182_probe` 里一张 `d4_probe` 表，容器内 `pg_dump -Fc` 得到 `/tmp/probe.dump`

测量两步：

1. 不带 `-d`/`-f` 的 `pg_restore --no-owner --no-privileges --exit-on-error /tmp/probe.dump` 必须非 0，且 stderr 含 `one of -d/--dbname and -f/--file must be specified`。
2. `PGHOST=127.0.0.1`、`PGPORT=5432`、`PGUSER`、`PGPASSWORD`、`PGDATABASE` 注入后执行与 compose 相同的 shell。退出码 0，且 `SELECT count(*) FROM d4_probe` 为 1。

通过时 JSON 为 `runStatus=ISOLATED_PROBE_PASS`、`measured=true`。这只说明这条 argv 在隔离 `postgres:16` 上可恢复一张自造表。它不是生产 dump 恢复，也不是 item 182 验证。

口令在进程内随机生成，经 `docker -e POSTGRES_PASSWORD` / `docker exec -e PGPASSWORD` 传递，不出现在脚本输出。证据目录若路径含 `evidence-20261226` 或 `evidence-20261227`，脚本拒绝写入。`DOCKER_HOST` 或 `DATABASE_URL` 含 `10.0.6.185` 时拒绝执行。

## 3. 执行所需的时间与权限（待 B 与 A/C）

- 主机：非生产、非 `10.0.6.185` 的隔离 Docker。不要在 item 117 的 13:30–18:00 CST 窗口里借用那台生产或演练机。
- 权限：对该 Docker 引擎的 `network create/rm`、`run`、`exec`、`rm -f`，且只能作用于上面两个探针名字。不需要生产 root，不需要远端 `RUN_DIR` / `PREP`。
- 时间：本机已有 `postgres:16` 时约 1–2 分钟；需要拉取镜像时另加拉取时间。
- 成功后把脱敏 JSON 交给 A/C。失败则保留 `ISOLATED_PROBE_FAIL` 与去掉口令后的错误摘要，不要改记为 PASS。
