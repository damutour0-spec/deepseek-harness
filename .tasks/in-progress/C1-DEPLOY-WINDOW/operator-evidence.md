# C1 部署窗口 · 操作人证据

- 任务: task_49e93b7ccfde（操作人，Grok worker）
- 授权: A。用 c1-56a231b 的源在主机重建并替换 governance。Human 已签核，接受 SEC 7 句。
- 主机: 10.0.6.185（hostname EAAGP），用户 cocomao
- 访问: `ssh -i ~/.ssh/eaagp_deploy -o BatchMode=yes -o StrictHostKeyChecking=accept-new cocomao@10.0.6.185`
- **DEPLOY_RESULT=STOP**
- 停止点: §3 / §0.2。`SELECT max(filename) FROM schema_migrations` 的结果是 `schema.sql`，不是 `migration-v64-p1-tenant-config.sql`。
- 未执行: 源目录切换、`docker compose build`、`up`、R4、改 `.env.prod`、写 `tenant_config`、改 `schema_migrations`、切 enforce、AC7、`docker save`、`docker image prune`。
- 本文件不代写见证人结论。

## 时间线（UTC）

| 时间 | 事件 |
|---|---|
| 2026-12-03T17:40:45Z | 第一次只读探测。`docker exec -i` 吃掉了后续 stdin，只拿到 `schema_migrations=70`。该次结果与下面完整重跑一致。 |
| 2026-12-03T17:41:16Z–17:41:21Z | 完整 §3 preflight。命中停止条件。 |
| 2026-12-03T17:41:21Z 之后 | 补查 §9 的 `occurred_at` 24 小时分组，然后删除本次放到 `/tmp` 的两个只读辅助脚本。未上传归档，未运行部署脚本。 |

本机归档在 preflight 之前做好，sha256 与期望值一致。因为 §3 已停止，归档和四个脚本都没有 scp 到主机。

## 本机准备

工作区分支 `c1-window-operator`，HEAD `edc9b342500360e0ba08e4eea762255544819384`。未跟踪文件只有 `package-lock.json`，没有进入归档。

tag `c1-56a231b` 指向 `56a231b2433bf97aed28130d4c292811149a3532`。

```text
git archive --format=tar -o governance-56a231b.tar c1-56a231b governance
```

| 项 | 结果 |
|---|---|
| archive sha256 | `940c2bfe2211d3b625f77f1c3a57b69acd0c8673d94047c2bd1283395b687f36`（与期望值一致） |
| 大小 | 10,158,080 字节 |
| 成员 | 638 个文件，28 个目录 |

四个脚本的工作区 SHA256 与 `sha256-manifest-v3.txt` 一致（LF）：

| 文件 | sha256 |
|---|---|
| c1-v3-lib.sh | `f3f25c1f0dbcfa7062f1774d7fa36035a7d48412221f7eccbb403d733690cee2` |
| switch-source-two-phase.sh | `4fb9a0478d5e98b0a497215b7984154e44cde7689fb848d6a79eff805b0daa9d` |
| rollback-r4.sh | `d048a188eb7c05505a1444845d674152c24d386ba92723f6d607311ae5e38091` |
| deploy-governance-v3.sh | `80b8871fe751e86832f8ed01eee74f46976bfdd6d24f050cbe41992c6d3b3087` |

## §3 preflight 命令与输出

主机上 `export LC_ALL=C`。下面是 2026-12-03T17:41:16Z 那次的原始输出。没有打印 `.env.prod` 全文。

```text
PREFLIGHT_UTC=2026-12-03T17:41:16Z
PREFLIGHT_LOCAL=Fri Dec  4 01:41:16 CST 2026
HOSTNAME=EAAGP
===ENV===
044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2  /opt/eaagp/deploy/.env.prod
ENV_LINES=46
===ENV_KEY_LINES===
AUTH_DISABLED=false
===ENV_KEY_COUNTS===
COUNT_RUNTIME_IDENTITY_MODE=0
COUNT_RUNTIME_IDENTITY_LEGACY_JWT=0
COUNT_RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE=0
COUNT_AUTH_DISABLED=1
===IMAGE===
sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51
b6302b4236c8e3d314f2a4d1d4d74f71e1278f8d09ffe969963ca8c9ce27f65a
status=running restart=0 created=2026-12-02T05:59:35.431305566Z
===WITNESS===
WITNESS_LINE=sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51
1 /tmp/witness-old-id.txt
3ef4a1f68b204bb83f7c331c133ce15261b15e5c11864deb7232d30d3cfb0c21  /tmp/witness-old-id.txt
===ROLLBACK_TAG===
ROLLBACK_TAG_ABSENT
===CONTAINER_ENV===
RUNTIME_IDENTITY_MODE=UNSET
RUNTIME_IDENTITY_LEGACY_JWT=UNSET
RUNTIME_IDENTITY_ALLOW_ADMIN_ISSUE=UNSET
false
===G1B_BEFORE===
G1B_CODE=no
===HEALTHZ===
healthz=200
===DB===
schema_migrations=70
max_filename=schema.sql
max_migration=migration-v64-p1-tenant-config.sql
latest_applied=migration-v64-p1-tenant-config.sql
v64_rows=1
tenant_config=1
schema_sql_rows=1
===AUDIT===
created_at
occurred_at
db_now=2026-12-03 17:41:20.189859+00
HEARTBEAT_ACCEPTED|PERMIT|14310
RUNTIME_IDENTITY_ISSUED|PERMIT|45
total_24h_created_at=14355
===COMPOSE===
e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38  /opt/eaagp/deploy/docker-compose.prod.yml
COMPOSE_MODE_PRESENT=no
PREFLIGHT_END=2026-12-03T17:41:21Z
```

容器 env 最后一行 `false` 是 `printenv AUTH_DISABLED` 的成功输出（值为 false，不是未设置）。

数据库 SQL（只读）：

```sql
SELECT count(*) FROM schema_migrations;
SELECT max(filename) FROM schema_migrations;
SELECT max(filename) FROM schema_migrations WHERE filename LIKE 'migration-%';
SELECT filename FROM schema_migrations ORDER BY applied_at DESC LIMIT 1;
SELECT count(*) FROM schema_migrations WHERE filename = 'migration-v64-p1-tenant-config.sql';
SELECT count(*) FROM tenant_config;
SELECT count(*) FROM schema_migrations WHERE filename = 'schema.sql';
```

24 小时审计，先按 `created_at`（见证人基线用的列）：

```sql
SELECT reason_code, outcome, count(*)
  FROM runtime_audit_event
 WHERE created_at >= now() - interval '24 hours'
 GROUP BY reason_code, outcome
 ORDER BY reason_code, outcome;
```

随后按就绪包 §9 的 `occurred_at` 再查一次（`>`，不是 `>=`）：

```text
HEARTBEAT_ACCEPTED|PERMIT|14294
RUNTIME_IDENTITY_ISSUED|PERMIT|45
total_24h_occurred_at=14339
```

两组都只有 PERMIT，没有 DENY，也没有其他 reason_code。见证人在 2026-12-03T17:32:39Z 记的 `created_at` 总数是 14459，本次 17:41:20Z 是 14355。差值来自 24 小时窗口滑动，不另立为异常停止。

## 逐项对照

| 项 | 要求 | 当场结果 | 判定 |
|---|---|---|---|
| `.env.prod` sha | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` | 相同 | 符合 |
| `.env.prod` 行数 | 46 | 46 | 符合 |
| `schema_migrations` 行数 | 70 | 70 | 符合 |
| `max(filename)` | `migration-v64-p1-tenant-config.sql` | `schema.sql` | **停止** |
| migration 文件名的 max / 最新 applied_at | v64 文件 | `migration-v64-p1-tenant-config.sql` | 符合这一个口径 |
| v64 行数 | 1 | 1 | 符合 |
| `tenant_config` | 1 | 1 | 符合 |
| 运行镜像 | 含 `48684e18`，不含 `1e01f243` | `sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51` | 符合 |
| 见证人文件 | 与当场 inspect 相同 | 第一行就是该 OLD_ID | 符合 |
| break-glass | 无 `LEGACY_JWT=allow`，无 `ALLOW_ADMIN_ISSUE`，`AUTH_DISABLED` 不是 true | 前两项未设置；`AUTH_DISABLED=false` | 符合 |
| healthz | 200 | 200 | 符合 |
| 24h 审计 | 当场记录，无异常 | 仅两条 PERMIT | 已记录，无异常码 |
| 换镜像前 G1-B | 旧镜像没有该文件，不是停止条件 | `G1B_CODE=no` | 预期 |
| compose | 记录用。文件内无 `RUNTIME_IDENTITY_MODE` | sha `e9bb19f5…6e38`，无该键 | 符合 |
| 回滚 tag | 部署前可以不存在 | `deploy-governance:pre-c1-56a231b` 不存在 | 未创建 |

`schema.sql` 在 `schema_migrations` 里有 1 行。无过滤的 `max(filename)` 按字母序大于 `migration-*`。v3 包 §0.2 / §3 和 `c1-v3-lib.sh` 的 `c1_db_snapshot` 用的都是这条无过滤 SQL，期望值是 v64 文件名。两条对不上。

因此没有进入 §2。`deploy-governance-v3.sh` 会在 `c1_db_matches_expected` 失败时打印 `STOP: database baseline mismatch; source not switched` 并退出，而且该检查位于 `docker tag` 和源目录切换之前。这次没有在主机上运行该脚本，所以主机上没有新的 `/opt/eaagp/evidence/c1-image-*` 目录，也没有回滚 tag。

## 部署后

| 项 | 结果 |
|---|---|
| NEW_ID | 无。主机运行镜像仍是 OLD_ID |
| OLD_ID | `sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51` |
| 容器 ID | `b6302b4236c8e3d314f2a4d1d4d74f71e1278f8d09ffe969963ca8c9ce27f65a` |
| §4.1 | NOT RUN |
| R4 | 未触发。没有需要回滚的切换或新容器 |
| DEPLOY_RESULT | STOP |

## 主机上本次留下的痕迹

只在 `/tmp` 放过两个只读辅助脚本（`c1-operator-preflight.sh`、`c1-operator-audit.sh`），查完已删除。`/tmp/witness-old-id.txt` 未改。`/opt/eaagp` 未写。
