# item 182 D4 隔离 pg_restore 实测方案（2026-12-27，A/C 边界）

- 状态：方案正文保留为计划。隔离合成实测已于 **2026-12-27 10:07:34–10:07:48 CST** 由 B/ops 在 `10.0.6.185` 执行并 **PASS**（`ISOLATED_PROBE_PASS`，`measured=true`，`negativeExitNonZero=true`，`restoreExitCode=0`，`restoredRowCount=2`）。证据不入库：`evidence-d1d5-fixes-20261227/REPORT.md` sha256 `47a081cb91ea61f2cd7eaddf17810951abd7a96f43d5650d50d9199ea203c62d`；`SHA256SUMS.txt` sha256 `798b9aa2b180609cbf8394524e1ef8fef5a60f176192c32f4b013d43b84ed66a`（内容 8/8）；stdout JSON 321 B sha256 `4a17257ee4da6f842e172cc340574c8fe6e1f79f3581d37999ef2d493688b466`。cleanup 残留 0，生产 4 容器未变，无生产写入。**仅隔离合成 fixture，不是生产 dump 恢复，不是 item 182 验证，不是 M4 PASS/准入。** 起草时本地 Windows 没有运行中的 Docker 引擎，也没有 `pg_restore`；「当时 NOT RUN」只描述那个起草时点。封存 REPORT §6 的「未执行」是实测前历史，文件不改。
- 执行人：已由 B/ops 在 A/C Go 之后于 `10.0.6.185` 执行上述一次隔离合成探针。未设确认短语时脚本仍打印 `runStatus=NOT RUN` 并退出 2。不得把这次 PASS 当成再次授权。
- 时间：争取 11:30 CST 前把本方案交给 B 转 A/C 预审。11:45 仍无 Go，或无法在 12:30 CST 前完成实测并清理，则不启动，改到当日 18:00 之后或 12-28 早间。不占用 item 117 的 12:10/13:10/13:20/13:30 窗口。
- 这不是 item 182 LAB，不重跑 G1，不跑 runner 或 preflight。不称 item 182 已验证、不称 M4 PASS、不称准入。

## 1. 代码修复（已在 compose；隔离合成实测 PASS，生产 dump 仍未测）

`compose.lab182.yml` 的 `lab-pg-restore` 由容器 shell 执行：

```sh
exec /usr/bin/pg_restore --no-owner --no-privileges --exit-on-error -d "$PGDATABASE" /backup/current-20261225.dump
```

口令只留在 `PGPASSWORD`。compose 文件里变量写成 `$$PGDATABASE`。

## 2. B/ops 在 Go 之后执行的脚本

脚本：`.tasks/in-progress/ITEM-182-EXTERNAL-LAB/isolated-pg-restore-remote-probe.sh`

未设置确认短语时，脚本打印 `runStatus=NOT RUN`、`measured=false` 并退出 2，不创建容器。

Go 之后：

```bash
LAB182_D4_AC_GO=AC-GO-SYNTHETIC-PGRESTORE-20261227 \
  bash .tasks/in-progress/ITEM-182-EXTERNAL-LAB/isolated-pg-restore-remote-probe.sh
```

脚本只创建并在结束时删除：

- 目录 `/tmp/eaagp-pgrestore-test-20261227`（0700；删除前 `realpath` 必须等于该路径）
- compose project `eaagp-pgrestore-test-20261227`
- bridge 网络 `eaagp-pgrestore-test-20261227-net`
- volume `eaagp-pgrestore-test-20261227-pgdata`

数据是临时 `postgres:16` 里自建的 `synthetic_probe.d4_probe` 两行，再 `pg_dump -Fc`。不读取生产 dump，不读取 `/opt/eaagp`、`/run/secrets` 或 `.env.prod`。容器内挂载路径仍是 `/backup/current-20261225.dump`，文件内容是这次合成 dump。只用主机上已有的 `postgres:16`，`pull_policy: never`，缺失则退出 2，不拉取。

不使用、不触碰 `eaagp-lab182`、`/tmp/eaagp-lab182*`、RUN_DIR、PREP、旧 evidence、生产 compose、生产容器、生产网络、生产卷、node.win.1。compose 不发布端口，不用 host 网络，不占用 14433 或 15432。

测量：

1. 不带 `-d`/`-f` 的 `pg_restore` 必须非 0，且 stderr 含 `one of -d/--dbname and -f/--file must be specified`。
2. 正向路径是 `docker compose -p eaagp-pgrestore-test-20261227 --profile restore run --rm --no-deps lab-pg-restore`。临时 compose 写入的命令与仓库服务定义相同：`--no-owner --no-privileges --exit-on-error -d "$$PGDATABASE" /backup/current-20261225.dump`。退出码 0，且 `SELECT count(*) FROM d4_probe` 为 2。

通过时 JSON 为 `runStatus=ISOLATED_PROBE_PASS`、`measured=true`。2026-12-27 10:07:34–10:07:48 CST 的实测 stdout 就是这个结果。这只说明修复后的 compose 服务定义能恢复一张自造表。

口令由 `openssl rand` 写入模式 600 的临时文件，经 `POSTGRES_PASSWORD_FILE` 和 `env_file` 注入，不打印，不写入证据。结束后 `docker compose down -v --remove-orphans`，删除临时目录，然后 `sudo -k`。只读核对生产四容器仍在运行、RestartCount 为 0，且 `deploy-nats-1` 的镜像、标签和 StartedAt 仍是既有锚点。

`.tasks/in-progress/ITEM-182-EXTERNAL-LAB/isolated-pg-restore-probe.mjs` 只保留本地 dry-run。它不是这次远端步骤。

## 3. 证据

结果已写入未跟踪目录 `evidence-d1d5-fixes-20261227/`，包含 REPORT、FILELIST、SHA256SUMS 和 redaction 0。不写入 `evidence-20261226/` 或 `evidence-20261227/`。该目录封存后不改。REPORT §4 的 CI pending 与 §6「未执行」是历史时点；终局 CI 以 PR #173 最新 head 的 3 checks 全绿为准。`governance-node24` 不含 item182 单测。两路 `regression` 才包含这 7 条单测。
