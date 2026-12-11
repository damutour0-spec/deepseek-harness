# C1 部署窗口 · 见证人独立基线核验报告

- 任务: task_ee92549fb659（见证人，Kimi worker，独立于操作人 Grok worker）
- 窗口: C1 部署窗口（Human 已签核授权 A：用 c1-56a231b 的源在主机重建并替换 governance）
- 目标主机: 生产 10.0.6.185（hostname: EAAGP），用户 cocomao
- 访问方式: `ssh -i ~/.ssh/eaagp_deploy -o BatchMode=yes -o StrictHostKeyChecking=accept-new cocomao@10.0.6.185`
- 只读声明: 全程只读命令；唯一写入为 /tmp/witness-old-id.txt（任务允许）。未改任何生产配置/数据库/服务。
- 见证时间: 2026-12-04 01:17–01:33 CST（UTC+8）/ 2026-12-03 17:17–17:33 UTC
- **结论: BASELINE_MATCH — 同意操作人开工。**

环境说明（stderr 噪声，下文各命令输出中省略）: 本机 Git Bash 每次 ssh 均打印
`Could not create directory '/c/Users/\301\365\271\372\301\274/.ssh' (No such file or directory).` 与
`Failed to add the host to the list of known hosts ...`，系本机 home 路径含中文字符导致 known_hosts 无法落盘，不影响命令执行与输出。

---

## 1. 运行中镜像 OLD_ID（docker inspect 全文）

命令:

```sh
export LC_ALL=C
docker ps --filter name=deploy-governance-1 --format "{{.ID}} {{.Image}} {{.Status}}"
docker inspect -f "{{.Image}}" deploy-governance-1
docker inspect -f "{{.Id}}" deploy-governance-1
```

原始输出:

```
b6302b4236c8 deploy-governance Up 35 hours
sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51
b6302b4236c8e3d314f2a4d1d4d74f71e1278f8d09ffe969963ca8c9ce27f65a
```

- OLD_ID = `sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51`，前缀 `48684e18…` 与预期一致（对应源 92f05d7）。
- 容器 ID = `b6302b4236c8e3d314f2a4d1d4d74f71e1278f8d09ffe969963ca8c9ce27f65a`（短 ID b6302b4236c8，Up 35 hours）。

## 2. 见证文件 /tmp/witness-old-id.txt

命令:

```sh
OLD_ID=$(docker inspect -f "{{.Image}}" deploy-governance-1)
printf "%s\n" "$OLD_ID" > /tmp/witness-old-id.txt
cat /tmp/witness-old-id.txt
sha256sum /tmp/witness-old-id.txt
wc -l /tmp/witness-old-id.txt
```

原始输出:

```
sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51
3ef4a1f68b204bb83f7c331c133ce15261b15e5c11864deb7232d30d3cfb0c21  /tmp/witness-old-id.txt
1 /tmp/witness-old-id.txt
```

文件第一行即完整 OLD_ID 全值，可供操作人脚本见证门（WITNESS_OLD_ID_FILE）读取。

## 3. §0.2 基线独立复核

### 3.1 .env.prod sha256 与行数

命令:

```sh
ls -la /opt/eaagp/deploy/.env.prod
sha256sum /opt/eaagp/deploy/.env.prod
wc -l /opt/eaagp/deploy/.env.prod
```

原始输出:

```
-rw-rw-r-- 1 cocomao cocomao 2869 Dec  1 09:45 /opt/eaagp/deploy/.env.prod
044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2  /opt/eaagp/deploy/.env.prod
46 /opt/eaagp/deploy/.env.prod
```

sha256 前缀 `044eb636…` 与预期一致；46 行，与预期一致。

### 3.2 schema_migrations / tenant_config（只读 SQL）

表结构（`\d schema_migrations`）: 列 `filename text PK`、`applied_at timestamptz default now()`。

SQL 原文:

```sql
SELECT count(*) AS schema_migrations_count FROM schema_migrations;
SELECT max(filename) AS max_filename_alpha FROM schema_migrations;
SELECT filename AS latest_by_applied_at FROM schema_migrations ORDER BY applied_at DESC LIMIT 1;
SELECT count(*) AS v64_rows FROM schema_migrations WHERE filename = 'migration-v64-p1-tenant-config.sql';
SELECT count(*) AS tenant_config_count FROM tenant_config;
```

原始输出:

```
 schema_migrations_count
-------------------------
                      70
(1 row)

 max_filename_alpha
--------------------
 schema.sql
(1 row)

        latest_by_applied_at
------------------------------------
 migration-v64-p1-tenant-config.sql
(1 row)

 v64_rows
----------
        1
(1 row)

 tenant_config_count
---------------------
                   1
(1 row)
```

补充查询（澄清 "max" 口径）SQL 原文:

```sql
SELECT max(filename) AS max_migration_alpha FROM schema_migrations WHERE filename LIKE 'migration-%';
SELECT filename, applied_at FROM schema_migrations ORDER BY applied_at DESC LIMIT 5;
```

原始输出:

```
        max_migration_alpha
------------------------------------
 migration-v64-p1-tenant-config.sql
(1 row)

                       filename                        |          applied_at
-------------------------------------------------------+-------------------------------
 migration-v64-p1-tenant-config.sql                    | 2026-12-02 05:59:46.912882+00
 migration-v63-p1-knowledge-context-schema-tighten.sql | 2026-11-26 03:21:00.036248+00
 migration-v62-p1-context-provider-assets.sql          | 2026-11-26 03:21:00.007872+00
 migration-v61-p1-mkt-application-subscription.sql     | 2026-11-26 03:20:59.912045+00
 migration-v60-knowledge-index-build.sql               | 2026-11-26 03:20:59.84764+00
(5 rows)
```

说明: 无过滤的字母序 `max(filename)` 为 `schema.sql`（'s' > 'm'，属表内既有种子行）；按 `migration-%` 过滤的字母序 max 与按 applied_at 最新均为 `migration-v64-p1-tenant-config.sql`，与预期口径一致。计数 70、v64 行数 1、tenant_config 行数 1 全部与预期一致。

### 3.3 healthz

命令:

```sh
curl -s -o /dev/null -w "http_code=%{http_code}\n" http://localhost:8080/healthz
curl -sk -o /dev/null -w "http_code=%{http_code}\n" https://localhost:4433/healthz
docker inspect -f "{{if .State.Health}}{{.State.Health.Status}}{{else}}no-healthcheck{{end}}" deploy-governance-1
docker port deploy-governance-1
docker port deploy-caddy-1
```

原始输出:

```
== healthz via caddy 8080 ==
http_code=200
== healthz via caddy 4433 (https, -k) ==
http_code=000
== governance health status ==
no-healthcheck
（docker port deploy-governance-1 无输出，governance 不直接发布端口）
4433/tcp -> 0.0.0.0:4433
4433/tcp -> [::]:4433
8080/tcp -> 0.0.0.0:8080
8080/tcp -> [::]:8080
```

`http://localhost:8080/healthz` 返回 **200**，与预期一致（4433/https 不通，healthz 走 caddy 8080）。

### 3.4 break-glass 三项（均不得存在）

命令:

```sh
grep -nE "LEGACY_JWT|ALLOW_ADMIN_ISSUE|AUTH_DISABLED" /opt/eaagp/deploy/.env.prod
docker exec deploy-governance-1 sh -c 'env | grep -E "LEGACY_JWT|ALLOW_ADMIN_ISSUE|AUTH_DISABLED|RUNTIME_IDENTITY_MODE"'
```

原始输出:

```
5:AUTH_DISABLED=false
AUTH_DISABLED=false
```

判定: 禁止项为 `LEGACY_JWT=allow`、`ALLOW_ADMIN_ISSUE` 存在、`AUTH_DISABLED=true` 三种 break-glass 状态。
实际: `.env.prod` 与运行容器 env 中均无 `LEGACY_JWT`、无 `ALLOW_ADMIN_ISSUE`；`AUTH_DISABLED` 存在但值为 `false`（非 break-glass 态）。三项禁止状态均不存在，通过。

## 4. 24h runtime_audit_event 计数（只读 SQL）

SQL 原文:

```sql
SELECT now() AS db_now;
SELECT reason_code, outcome, count(*) AS cnt
FROM runtime_audit_event
WHERE created_at >= now() - interval '24 hours'
GROUP BY reason_code, outcome
ORDER BY reason_code, outcome;
SELECT count(*) AS total_24h FROM runtime_audit_event WHERE created_at >= now() - interval '24 hours';
```

原始输出:

```
            db_now
-------------------------------
 2026-12-03 17:32:39.313688+00
(1 row)

       reason_code       | outcome |  cnt
-------------------------+---------+-------
 HEARTBEAT_ACCEPTED      | PERMIT  | 14414
 RUNTIME_IDENTITY_ISSUED | PERMIT  |    45
(2 rows)

 total_24h
-----------
     14459
(1 row)
```

24h 内共 14459 条，全部 PERMIT，无 DENY/异常 reason_code。

## 5. docker-compose.prod.yml

命令:

```sh
sha256sum /opt/eaagp/deploy/docker-compose.prod.yml
grep -n "RUNTIME_IDENTITY_MODE" /opt/eaagp/deploy/docker-compose.prod.yml; echo "grep exit=$?"
```

原始输出:

```
e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38  /opt/eaagp/deploy/docker-compose.prod.yml
grep exit=1
```

sha256 = `e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38`；文件内无 `RUNTIME_IDENTITY_MODE`（grep exit=1，无匹配）。

## 6. 当前时间与 cron 窗口

命令:

```sh
date; date -u
crontab -l
```

原始输出（服务器）:

```
Fri Dec  4 01:32:44 CST 2026
Thu Dec  3 17:32:44 UTC 2026
0 9 * * * bash /opt/eaagp/deploy/healthcheck.sh >> /opt/eaagp/logs/health.log 2>&1 # eaagp-healthcheck
```

见证人本机时间: `2026-12-04 01:32:40 +0800`（与服务器同处 UTC+8）。

健康检查 cron 为服务器本地每天 09:00；当前 01:32，距窗口约 7.5 小时，**不在**健康检查 cron 运行窗口内。

## 7. 结论

| # | 核验项 | 预期 | 实测 | 结果 |
|---|--------|------|------|------|
| 1 | OLD_ID | 48684e18…（92f05d7） | sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51 | 符合 |
| 2 | 见证文件 | 第一行完整 OLD_ID | 已写入并回读校验（1 行） | 符合 |
| 3 | .env.prod | sha256 044eb636…、46 行 | 044eb6363c05…e2d2、46 行 | 符合 |
| 4 | schema_migrations | 70 / max v64 / v64 行数 1 | 70 / migration-v64-p1-tenant-config.sql / 1 | 符合 |
| 5 | tenant_config | 1 行 | 1 行 | 符合 |
| 6 | healthz | 200 | 200（caddy :8080） | 符合 |
| 7 | break-glass | 三项禁止态均不存在 | 均不存在（AUTH_DISABLED=false） | 符合 |
| 8 | 24h audit | 记录分组计数与 SQL | 14459 条全 PERMIT | 已记录 |
| 9 | compose | 记录 sha256、无 RUNTIME_IDENTITY_MODE | e9bb19f5…、无匹配 | 符合 |
| 10 | 时间窗口 | 不在 09:00 cron 窗口 | 01:32 CST，不在窗口 | 符合 |

**BASELINE_MATCH — 见证人同意操作人按授权 A 开工。**
