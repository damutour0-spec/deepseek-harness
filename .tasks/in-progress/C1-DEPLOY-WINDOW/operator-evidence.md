# C1 部署窗口 · 操作人证据

- 任务: task_49e93b7ccfde 之后的 task_4d5bfd8992a5（操作人，Grok worker）
- 授权: A。用 c1-56a231b 的源在主机重建并替换 governance。
- 主机: 10.0.6.185（hostname EAAGP），用户 cocomao
- 第一次尝试：**DEPLOY_RESULT=FAIL**（下文第 1 至「镜像 ID」节，不改写）
- 2026-12-04 重试：**DEPLOY_RESULT=PASS**。见文末「重试」节。
- 本文件不代写见证人结论。

## 停止条件修正

第一次操作把无过滤的 `max(filename)=schema.sql` 写成了停止条件。该写法作废。

修正来源：

1. 见证人报告 `.tasks/in-progress/C1-DEPLOY-WINDOW/witness-baseline.md`（commit `9195303`）写明：无过滤的字母序 `max(filename)` 为既有种子行 `schema.sql`；按 `migration-%` 过滤，以及按 `applied_at` 的最新行，都是 `migration-v64-p1-tenant-config.sql`，与预期一致。
2. Manager 2026-12-03 的 preflight 实测就是 `70|schema.sql`。`schema.sql` 是种子文件，字母序 `s>m`，无过滤 `max(filename)` 不会是 v64。

修正后的门径：`schema_migrations` 总数 = 70；`max(filename) FILTER (filename LIKE 'migration-%')` = `migration-v64-p1-tenant-config.sql`；v64 行数 = 1；`tenant_config` = 1。

脚本 `c1_db_snapshot` 仍执行无过滤的 `SELECT max(filename)`。为让脚本比对的是实测种子行，而不是把种子行当成失败，当次命令导出了 `EXPECTED_MIGRATION_MAX=schema.sql`。授权门径仍是上面的过滤 max。脚本文件本身没有改，主机上四个脚本的 SHA256 与 `sha256-manifest-v3.txt` 一致。

## 时间线（UTC）

| 时间 | 事件 |
|---|---|
| 2026-12-03T17:41:16Z | 第一次 §3。误把 `max_filename=schema.sql` 当成停止，未部署。 |
| 2026-12-03T17:48:59Z–17:49:03Z | 按修正门径重跑 §3。`PREFLIGHT_GATE=PASS`。 |
| 2026-12-03T17:50:14Z | 开始 `deploy-governance-v3.sh`。`WITNESS_OLD_ID=MATCH`。 |
| 2026-12-03T17:50:37Z | 两阶段切换完成。旧树 `593a983f…`，新树 `d612b351…`。 |
| 2026-12-03T17:50:43Z 起 | 主机 `docker compose build`。基础镜像解析到已有的 `node:22-slim@sha256:e9f565d3…`，日志没有重新拉取。 |
| 2026-12-03T17:51:48Z 前 | 新镜像已 up。第一次 healthz 为 502。脚本触发 R4。 |
| 2026-12-03T17:51:47Z | R4 换回旧镜像并 recreate。第一次 healthz 仍为 502。`R4_RESULT=NOT_PASS`，退出码 60。 |
| 2026-12-03T17:52:38Z | 只读复核。运行镜像已是旧 ID，healthz 200。没有再次部署。 |

## 修正后的 §3

`export LC_ALL=C`。2026-12-03T17:48:59Z 原始结果：

```text
ENV_SHA=044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2
ENV_LINES=46
AUTH_DISABLED=false
OLD_ID=sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51
CONTAINER_ID=b6302b4236c8e3d314f2a4d1d4d74f71e1278f8d09ffe969963ca8c9ce27f65a
status=running restart=0
WITNESS_LINE=sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51
C_MODE=UNSET
C_LEGACY=UNSET
C_ADMIN=UNSET
C_AUTH=false
G1B_CODE=no
healthz=200
schema_migrations=70
max_filename_unfiltered=schema.sql
max_filename_migration=migration-v64-p1-tenant-config.sql
v64_rows=1
tenant_config=1
HEARTBEAT_ACCEPTED|PERMIT|14216
RUNTIME_IDENTITY_ISSUED|PERMIT|45
audit_nonpermit_or_other=0
COMPOSE sha256=e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38
COMPOSE_MODE_PRESENT=no
PREFLIGHT_GATE=PASS
```

24 小时审计 SQL：

```sql
SELECT reason_code, outcome, count(*)
  FROM runtime_audit_event
 WHERE occurred_at > now() - interval '24 hours'
 GROUP BY reason_code, outcome;
```

换镜像前 `G1B_CODE=no` 是旧镜像的预期，不是停止条件。无过滤 max 为 `schema.sql` 也不是停止条件。

## 归档与脚本

本机 `git archive --format=tar c1-56a231b governance`，主机 `/tmp/governance-56a231b.tar` 复核：

| 项 | 值 |
|---|---|
| sha256 | `940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36` |
| 大小 | 10,158,080 字节 |

`/tmp/c1-v3/` 四个脚本 SHA256：

| 文件 | sha256 |
|---|---|
| c1-v3-lib.sh | `f3f25c1f0dbcfa7062f1774d7fa36035a7d48412221f7eccbb403d733690cee2` |
| switch-source-two-phase.sh | `4fb9a0478d5e98b0a497215b7984154e44cde7689fb848d6a79eff805b0daa9d` |
| rollback-r4.sh | `d048a188eb7c05505a1444845d674152c24d386ba92723f6d607311ae5e38091` |
| deploy-governance-v3.sh | `80b8871fe751e86832f8ed01eee74f46976bfdd6d24f050cbe41992c6d3b3087` |

## 部署

命令按 v3 包 §2.3，并加上任务规定的 `EXPECTED_OLD_ID`、`C1_REQUIRE_WITNESS_FILE=1`、`WITNESS_OLD_ID_FILE=/tmp/witness-old-id.txt`、`LC_ALL=C`，以及上面的 `EXPECTED_MIGRATION_MAX=schema.sql`。没有设置 `C1_SANDBOX`。没有 `docker save`，没有 `docker image prune`，没有改 `.env.prod`。

脚本关键输出：

```text
WITNESS_OLD_ID=MATCH
ENV_SHA=044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2
ENV_LINES=46
schema_migrations=70
migration_max=schema.sql
v64_rows=1
tenant_config=1
ROLLBACK_TAG_ID=sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51
PRE_SWITCH_TREE_SHA256=593a983ff4334d94c7a73ee3c345a70defb8db95c85142db00149a26a66c68ba
ARCHIVE_SHA256=940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36
STAGING_TREE_SHA256=d612b351d4b95e68bc67a15a1f59fc4b36e6becd61810aabdbc179a66efb7280
STAGING_FILE_COUNT=638
PHASE_A=PASS
PHASE_B=PASS
SWITCH_RC=0
NEW_ID=sha256:0e2c72f74802e55971bac0e786eda45e0b34a3e81ef377fd21590d803ae43068
CONTAINER_IMAGE_AFTER_UP=sha256:0e2c72f74802e55971bac0e786eda45e0b34a3e81ef377fd21590d803ae43068
CONTAINER_STATUS_AFTER_UP=running
RESTART_COUNT_AFTER_UP=0
healthz try=1 code=502 url=http://127.0.0.1:8080/healthz
ACCEPT_FAIL=healthz
R4_TRIGGER=acceptance_healthz
```

构建解析的基础镜像是主机上已有的 `node:22-slim@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee`。`FROM` 行 `resolve` 为 0.0s，没有 pull 进度。主机新镜像允许与本地 `624862f2…` 不同。

新容器的迁移日志没有留下来：R4 的 `up --force-recreate` 换掉了该容器。

## R4

触发原因：新容器第一次 healthz 为 502。脚本的 `c1_healthz_ok` 只在状态码为空或 `000` 时等待，502 会立刻失败。

```text
R4_PRECONDITIONS=PASS
SOURCE_RESTORE=PASS
LATEST_TAG_ID=sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51
CONTAINER_IMAGE=sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51
CONTAINER_STATUS=running
RESTART_COUNT=0
healthz try=1 code=502 url=http://127.0.0.1:8080/healthz
R4_RESULT=NOT_PASS
R4_FAIL=healthz is not 200
DEPLOY_FAILED_R4_NOT_PASS=1
DEPLOY_SCRIPT_RC=60
```

脚本没有把这次记成 R4 PASS。退出后没有再执行部署或第二次 R4。

## 17:52:38Z 只读复核

此时运行中的容器已经是回滚后的容器，不是新镜像。

| 项 | 结果 |
|---|---|
| 运行镜像 | `sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51` |
| `:latest` 与回滚 tag | 都是该 OLD_ID |
| 容器 ID | `7f13ea84406ecc09e78a901244dfb076a9363d2db6f67dfd971f51a3defce3c1` |
| 状态 | running，RestartCount=0，StartedAt `2026-12-03T17:51:47Z` |
| healthz | 200（这一次，不是脚本里的连续 3 次） |
| `.env.prod` | `044eb636…e2d2`，46 行 |
| `RUNTIME_IDENTITY_MODE` | 未设置 |
| G1B_CODE | no（旧镜像的预期） |
| 迁移日志 | `[migrate] 完成 applied=0 skipped=70 total=70` |
| 启动 | `governance listening on :3000`。这段日志里没有 `endpoint audience registry is not consistent` |
| 库 | 70 / 无过滤 max `schema.sql` / 过滤 max v64 / v64=1 / `tenant_config`=1 |
| 正式源目录树 | `593a983ff4334d94c7a73ee3c345a70defb8db95c85142db00149a26a66c68ba`（等于切换前基线） |
| 留下的新源 | `/opt/eaagp/governance.rolled-new-20261203T175014Z`，树 `d612b351d4b95e68bc67a15a1f59fc4b36e6becd61810aabdbc179a66efb7280` |

## §4.1

针对新镜像 `sha256:0e2c72f74802e55971bac0e786eda45e0b34a3e81ef377fd21590d803ae43068`：

| 检查 | 结果 |
|---|---|
| 容器仍跑新镜像、RestartCount=0 | 失败。脚本记录 up 后 running 且 RestartCount=0，随后 R4 已换回旧镜像 |
| healthz 连续 3 次 200 | 失败。第一次就是 502 |
| 新容器迁移日志恰好 `applied=0 skipped=70 total=70` | 未取到。容器已被 recreate 替换 |
| `tenant_config` 仍为 1，迁移计数仍为 70 / v64=1 | 复核时仍是 |
| G1B_CODE=yes | 未在留下的容器上成立。当前容器是旧镜像，G1B_CODE=no |
| `RUNTIME_IDENTITY_MODE` 为空 | 复核时为空 |
| `.env.prod` sha 不变 | 不变 |

## 镜像 ID

| 角色 | 全文 ID |
|---|---|
| OLD_ID（当前仍在跑） | `sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51` |
| NEW_ID（已构建，未留下） | `sha256:0e2c72f74802e55971bac0e786eda45e0b34a3e81ef377fd21590d803ae43068` |

主机证据目录：`/opt/eaagp/evidence/c1-image-20261203T175014Z/`。部署输出：`/tmp/c1-deploy-output.txt`。

## 重试（2026-12-04，授权 A 范围不变）

Human 授权按本机复现结论重试，只换镜像。重试 **DEPLOY_RESULT=PASS**。R4 未触发。

### 健康检查修改与自验

只改了 `c1_healthz_ok`：连接拒绝（curl `000` 或空）和 HTTP 502 视为未就绪，每 2 秒重试，最长 90 秒，超时才失败。其他非 200 立即失败。连续 3 次 200 仍要求，成功间隔仍是 5 秒。

`deploy-governance-v3.sh` 的 `do_r4` 在调用回滚之前把 `docker logs --timestamps` 和 `docker inspect` 写入证据目录。这次没有走 R4，所以没有产生那两份文件。

本机自验（Git Bash，临时 HTTP 服务，通过环境变量把间隔缩到 1 秒、拒绝场景的上限缩到 4 秒；生产默认值未改）：

| 用例 | 结果 |
|---|---|
| 先两次 502，之后 200 | PASS。`consecutive=3` |
| `127.0.0.1:9` 连接拒绝 | PASS。`last_code=000`，到上限后超时 |
| HTTP 500 | PASS。立即 `unexpected code=500`，耗时 1 秒 |

修改后的 SHA256（主机 `/tmp/c1-v3/` 复核一致）。另外两个脚本未改，仍等于清单：

| 文件 | sha256 |
|---|---|
| c1-v3-lib.sh | `18c6a316a7453edd42b07840578e91fc982f2c48239fd0dfce008b3177581082` |
| deploy-governance-v3.sh | `815d4671c80cf49872b27f7820164dd273428e4a3045edfa4ebf890ad877c167` |
| switch-source-two-phase.sh | `4fb9a0478d5e98b0a497215b7984154e44cde7689fb848d6a79eff805b0daa9d` |
| rollback-r4.sh | `d048a188eb7c05505a1444845d674152c24d386ba92723f6d607311ae5e38091` |

归档仍是 `940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36`。

### 重试前漂移检查

2026-12-04T01:48:14Z，`PREFLIGHT_GATE=PASS`。与上次回滚后的现场一致，没有漂移：

```text
OLD_ID=sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51
CONTAINER_ID=7f13ea84406ecc09e78a901244dfb076a9363d2db6f67dfd971f51a3defce3c1
status=running restart=0
WITNESS_LINE 与 OLD_ID 相同
ENV_SHA=044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2
ENV_LINES=46
AUTH_DISABLED=false
C_MODE=UNSET
healthz=200
schema_migrations=70
max_unfiltered=schema.sql
max_migration=migration-v64-p1-tenant-config.sql
v64_rows=1
tenant_config=1
ROLLBACK_TAG_ID=OLD_ID
LATEST_TAG_ID=OLD_ID
COMPOSE_MODE_PRESENT=no
OFFICIAL_TREE=593a983ff4334d94c7a73ee3c345a70defb8db95c85142db00149a26a66c68ba
G1B_CODE=no
```

### 执行

参数与上次相同：`LC_ALL=C`，`EXPECTED_OLD_ID` 为上面的旧镜像全文，`C1_REQUIRE_WITNESS_FILE=1`，`WITNESS_OLD_ID_FILE=/tmp/witness-old-id.txt`，`EXPECTED_MIGRATION_MAX=schema.sql`，`up --no-deps --no-build --pull never --force-recreate`。没有 `C1_SANDBOX`，没有改 `.env.prod`。

```text
DEPLOY_START=2026-12-04T01:48:59Z
WITNESS_OLD_ID=MATCH
PHASE_A=PASS
PHASE_B=PASS
SWITCH_RC=0
PRE_SWITCH_TREE_SHA256=593a983ff4334d94c7a73ee3c345a70defb8db95c85142db00149a26a66c68ba
STAGING_TREE_SHA256=d612b351d4b95e68bc67a15a1f59fc4b36e6becd61810aabdbc179a66efb7280
NEW_ID=sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46
healthz poll code=502 waited=0s ok=0/3
healthz poll code=200 waited=2s ok=0/3
healthz poll code=200 waited=7s ok=1/3
healthz poll code=200 waited=12s ok=2/3
healthz ready consecutive=3
DEPLOY_RESULT=PASS
DEPLOY_SCRIPT_RC=0
DEPLOY_END=2026-12-04T01:49:56Z
```

构建仍解析已有的 `node:22-slim@sha256:e9f565d3…`，没有重新拉取。镜像配置层与第一次构建的 `sha256:aa73f3c4…` 相同；清单列表因为 attestation 不同，全文 ID 与第一次的 `sha256:0e2c72f7…` 不同。主机镜像允许与本地 `624862f2…` 不同。

### §4.1（2026-12-04T01:50:14Z）

| 检查 | 结果 |
|---|---|
| 容器 | running，RestartCount=0，镜像等于 NEW_ID，不是 OLD_ID |
| 容器 ID | `48921be53418c760a9e724b6c52facaef28ab30f02e9580e53598a882020f7c7` |
| healthz | 连续 3 次 200（502 之后第 2 秒起） |
| 迁移日志 | `[migrate] 完成 applied=0 skipped=70 total=70` |
| 库 | 70 / 无过滤 max `schema.sql` / 过滤 max v64 / v64=1 / `tenant_config`=1 |
| G1B_CODE | yes |
| 启动 | `governance listening on :3000`。这段日志没有 `endpoint audience registry is not consistent` |
| `RUNTIME_IDENTITY_MODE` | 未设置 |
| `.env.prod` | `044eb636…e2d2`，46 行 |
| 正式源目录树 | `d612b351d4b95e68bc67a15a1f59fc4b36e6becd61810aabdbc179a66efb7280`，等于暂存树 |
| 回滚 tag | 仍指向 OLD_ID |
| R4 | 未触发 |

主机证据目录：`/opt/eaagp/evidence/c1-image-20261204T014859Z/`。部署输出：`/tmp/c1-deploy-retry-output.txt`。
