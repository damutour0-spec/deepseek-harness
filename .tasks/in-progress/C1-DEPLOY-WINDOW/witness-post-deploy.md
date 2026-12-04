# C1 部署窗口 · 见证人部署后独立复核报告

- 任务: task_bb9b18057d16（见证人，Kimi worker，独立于操作人 Grok worker）
- 背景: 操作人重试报 DEPLOY_RESULT=PASS（新镜像 055be0b3…，一次 502 后连续 3 次 healthz 200，applied=0 skipped=70 total=70，G1B_CODE=yes，RUNTIME_IDENTITY_MODE 未设置，R4 未触发）。本报告为见证人**独立只读复核，不复述操作人结论**。
- 目标主机: 生产 10.0.6.185（hostname: EAAGP），用户 cocomao
- 复核时间: 2026-12-04 09:52–09:56 CST（UTC+8）/ 2026-12-04 01:52–01:56 UTC
- 只读声明: 全程只读命令，未写生产任何配置/数据库/服务（本任务未要求写 /tmp 见证文件）。
- **独立结论: PASS — 12 项复核全部通过，授权 A 部署结果与操作人报告一致。**

环境说明（stderr 噪声，下文省略）: 本机 Git Bash 每次 ssh 打印两行 known_hosts 警告（home 路径含中文字符所致），不影响执行。

---

## 1) 运行中镜像 / 容器状态 / RestartCount

命令:

```sh
docker ps --filter name=deploy-governance-1 --format "{{.ID}} {{.Image}} {{.Status}}"
docker inspect -f "Image={{.Image}}
Id={{.Id}}
Status={{.State.Status}}
Running={{.State.Running}}
RestartCount={{.RestartCount}}
StartedAt={{.State.StartedAt}}" deploy-governance-1
```

原始输出:

```
48921be53418 deploy-governance Up 2 minutes
Image=sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46
Id=48921be53418c760a9e724b6c52facaef28ab30f02e9580e53598a882020f7c7
Status=running
Running=true
RestartCount=0
StartedAt=2026-12-04T01:49:41.637408232Z
```

运行中镜像 = `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46`（与操作人报告全值一致）；Status=running；RestartCount=0。

## 2) healthz 连续 3 次

命令:

```sh
for i in 1 2 3; do curl -s -o /dev/null -w "attempt=$i http_code=%{http_code}\n" http://localhost:8080/healthz; sleep 2; done
```

原始输出:

```
attempt=1 http_code=200
attempt=2 http_code=200
attempt=3 http_code=200
```

## 3) 迁移日志原文

命令:

```sh
docker logs deploy-governance-1 2>&1 | grep -iE "migrat|applied|skipped|total" | tail -20
docker logs deploy-governance-1 2>&1 | head -6
```

原始输出（日志首行即迁移行，随后为正常启动日志）:

```
[migrate] 完成 applied=0 skipped=70 total=70
{"level":30,"time":1796348983304,"pid":1,"hostname":"48921be53418","event":"erp.adapter.mode","erpAdapterMode":"real","modeSource":"explicit","mockAllowed":true,"guardState":"real","production":true,"productionSource":"NODE_ENV","configError":null,"runtime":"lazy","msg":"ERP adapter mode resolved at startup (runtime is constructed lazily)"}
{"level":30,"time":1796348983377,"pid":1,"hostname":"48921be53418","enforcementMode":"enforce","envVar":"LEASE_ENFORCEMENT","configured":"enforce","msg":"[lease] TaskRun SessionLease enforcement mode: enforce"}
{"level":30,"time":1796348983493,"pid":1,"hostname":"48921be53418","msg":"Server listening at http://127.0.0.1:3000"}
{"level":30,"time":1796348983493,"pid":1,"hostname":"48921be53418","msg":"Server listening at http://172.18.0.4:3000"}
{"level":30,"time":1796348983494,"pid":1,"hostname":"48921be53418","msg":"governance listening on :3000"}
```

`applied=0 skipped=70 total=70` 与操作人报告一致；启动日志无 ERROR，erpAdapterMode=real，lease enforcement=enforce。

## 4) schema_migrations / tenant_config（只读 SQL）

SQL 原文:

```sql
SELECT count(*) AS schema_migrations_count FROM schema_migrations;
SELECT max(filename) AS max_migration_alpha FROM schema_migrations WHERE filename LIKE 'migration-%';
SELECT count(*) AS v64_rows FROM schema_migrations WHERE filename = 'migration-v64-p1-tenant-config.sql';
SELECT count(*) AS tenant_config_count FROM tenant_config;
```

原始输出:

```
 schema_migrations_count
-------------------------
                      70

        max_migration_alpha
------------------------------------
 migration-v64-p1-tenant-config.sql

 v64_rows
----------
        1

 tenant_config_count
---------------------
                   1
```

70 / v64 / v64=1 / tenant_config=1，与部署前基线一致（迁移幂等，无新增）。

## 5) G1B_CODE=yes（独立判定）

G1-B 代码标记（本地仓库 commit `b3a3b5d` 新增文件 `governance/src/runtime-identity/audience-registry.ts`，且 `b3a3b5d` 是部署源 `56a231b` 的祖先，已本地核实 `git merge-base --is-ancestor`）。

命令:

```sh
ls -la /opt/eaagp/governance/src/runtime-identity/ | head
sha256sum /opt/eaagp/governance/src/runtime-identity/audience-registry.ts
ls /opt/eaagp/governance.bak-c1-image-20261204T014859Z/src/runtime-identity/
docker exec deploy-governance-1 sh -c 'ls /app; sha256sum /app/src/runtime-identity/audience-registry.ts 2>/dev/null || echo "no ts in image"; ls /app/dist/runtime-identity/ | head'
```

原始输出:

```
-rw-rw-r-- 1 cocomao cocomao 18602 Dec  3 21:10 audience-registry.ts
...
aec9b7907e6d56ec5b354463109f6e43b208a40bc787afa281f830994e2c6963  /opt/eaagp/governance/src/runtime-identity/audience-registry.ts

== 部署前备份（旧源）runtime-identity 目录 ==
audit.ts
authority.ts
claims.ts
errors.ts
index.ts
keys.ts
pep.ts
revocation.ts
routes.ts
token.ts
（无 audience-registry.ts）

== 容器 /app ==
config  db  dist  node_modules  package-lock.json  package.json  public  scripts
no ts in image
audience-registry.js
audit-input.js
audit-throttle.js
audit.js
authority.js
claims.js
errors.js
index.js
keys.js
pep.js
```

新源含 G1-B 标记文件（sha256 aec9b790…），部署前旧源备份**不含**该文件；运行中镜像 `dist/runtime-identity/audience-registry.js` 存在（镜像为编译产物，无 .ts 属正常）。**G1B_CODE=yes 独立成立。**

## 6) RUNTIME_IDENTITY_MODE / AUTH_DISABLED / break-glass

命令:

```sh
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE; echo "exit=$?"
docker exec deploy-governance-1 printenv AUTH_DISABLED
docker exec deploy-governance-1 sh -c 'env | grep -E "LEGACY_JWT|ALLOW_ADMIN_ISSUE|AUTH_DISABLED"'
```

原始输出:

```
exit=1
false
AUTH_DISABLED=false
```

`RUNTIME_IDENTITY_MODE` 未设置（printenv exit=1，代码默认 shadow，未切 enforce）；`AUTH_DISABLED=false`；无 `LEGACY_JWT`、无 `ALLOW_ADMIN_ISSUE`。break-glass 三项禁止态均不存在。

## 7) .env.prod 未变

命令:

```sh
sha256sum /opt/eaagp/deploy/.env.prod
wc -l /opt/eaagp/deploy/.env.prod
```

原始输出:

```
044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2  /opt/eaagp/deploy/.env.prod
46 /opt/eaagp/deploy/.env.prod
```

与部署前基线（044eb636…/46 行）逐字符一致，未变。

## 8) compose 文件未变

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

与基线（e9bb19f5…）一致；无 `RUNTIME_IDENTITY_MODE`。

## 9) 24h 审计无异常 DENY 增长

SQL 原文:

```sql
SELECT reason_code, outcome, count(*) AS cnt FROM runtime_audit_event WHERE created_at >= now() - interval '24 hours' GROUP BY reason_code, outcome ORDER BY reason_code, outcome;
SELECT count(*) AS deny_24h FROM runtime_audit_event WHERE created_at >= now() - interval '24 hours' AND outcome <> 'PERMIT';
```

原始输出:

```
       reason_code       | outcome | cnt
-------------------------+---------+------
 HEARTBEAT_ACCEPTED      | PERMIT  | 8806
 RUNTIME_IDENTITY_ISSUED | PERMIT  |   34

 deny_24h
----------
        0
```

24h 窗口内 8840 条全部 PERMIT，非 PERMIT 计数为 0，无 DENY 增长（部署后新代码正常签发/心跳）。

## 10) 源目录已是新源 / .bak 在档

命令:

```sh
ls -la /opt/eaagp/
docker inspect -f "{{.Created}}" sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46
docker images deploy-governance --format "{{.ID}} {{.Tag}} {{.CreatedAt}} {{.Size}}"
diff -rq /opt/eaagp/governance /opt/eaagp/governance.bak-c1-image-20261204T014859Z | wc -l
diff -rq /opt/eaagp/governance /opt/eaagp/governance.bak-c1-image-20261204T014859Z | grep -v node_modules | head -25
```

原始输出（关键行）:

```
drwxrwxr-x  9 cocomao cocomao  4096 Dec  3 21:10 governance
drwxr-xr-x  9 root    root     4096 Dec  2 13:59 governance.bak-c1-image-20261204T014859Z
drwxrwxr-x  9 cocomao cocomao  4096 Dec  3 21:10 governance.rolled-new-20261203T175014Z
（另有 governance.bak-2026111*~2026112* 历史备份 8 个、 governance.bak-ap1-20261202T055745Z 在档）

2026-12-04T01:51:04.227961601+08:00   ← 新镜像构建时间（本机，部署窗口内）

055be0b328cb latest            2026-12-04 01:51:04 +0800 CST 390MB
48684e185c05 pre-c1-56a231b    2026-12-02 13:59:32 +0800 CST 390MB
1e01f243bba4 pre-ap1           2026-11-30 14:59:08 +0800 CST 390MB
d78609248b4e 9fc69cb…          2026-11-23 10:37:05 +0800 CST 366MB

24   ← 新源 vs 部署前备份的差异条目数
Files .../src/delivery/runtime-resolve.ts differ
Files .../src/fleet-v1.ts differ
Files .../src/gateway.ts differ
Only in /opt/eaagp/governance/src: global-runtime-auth.ts
Files .../src/index.ts differ
Files .../src/integrations/erp-mcp-http.ts differ
Files .../src/integrations/qms-mcp-http.ts differ
Only in /opt/eaagp/governance/src/runtime-identity: audience-registry.ts
Only in /opt/eaagp/governance/src/runtime-identity: audit-input.ts
Only in /opt/eaagp/governance/src/runtime-identity: audit-throttle.ts
Files .../src/runtime-identity/authority.ts differ
Files .../src/runtime-identity/claims.ts differ
Files .../src/runtime-identity/index.ts differ
Files .../src/runtime-identity/pep.ts differ
Files .../test/fixtures/ontology/p0-7-kitting.positive.yaml differ
Only in /opt/eaagp/governance/test: g1b-audit-denial-correlation.test.mjs
Only in /opt/eaagp/governance/test: g1b-audit-input-bounds.test.mjs
Only in /opt/eaagp/governance/test: g1b-endpoint-audience-registry.test.mjs
Only in /opt/eaagp/governance/test: g1b-hasroute-failclosed.test.mjs
Only in /opt/eaagp/governance/test: g1b-o7-max-param-length.test.mjs
Files .../test/p1-16-qms-mcp-http.test.mjs differ
Files .../test/p1-7b-bearer-rit.test.mjs differ
Files .../test/p1-runtime-resolve.test.mjs differ
Files .../test/p17-rit-pep.test.mjs differ
```

差异文件集与本地仓库 G1-B（b3a3b5d）/G1-OL（2c73c65）提交的文件清单吻合，证明 `/opt/eaagp/governance` 已切换为含 G1-B 的新源；部署前源备份 `governance.bak-c1-image-20261204T014859Z` 在档；旧镜像保留为 tag `pre-c1-56a231b`（48684e18…，即部署前运行镜像，可回滚）。

## 11) 无 R4 触发痕迹

R4 = 回滚阶梯最高级「全库恢复」（docs/ops/d3-change-package.md §R4 / ap-1-deploy-package.md）。核查命令与原始输出:

```sh
docker exec deploy-postgres-1 sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "SELECT filename, applied_at FROM schema_migrations ORDER BY applied_at DESC LIMIT 2;"'
```
```
 migration-v64-p1-tenant-config.sql                    | 2026-12-02 05:59:46.912882+00
 migration-v63-p1-knowledge-context-schema-tighten.sql | 2026-11-26 03:21:00.036248+00
```
v64 applied_at 与部署前基线**逐字符相同**（未发生重灌/重迁移）。

```sh
docker logs deploy-postgres-1 --since 24h 2>&1 | grep -iE "restore|pg_restore|DROP TABLE|DROP DATABASE|CREATE DATABASE" | head
```
```
（无输出）
```

```sh
ls -lat /opt/eaagp/backups/ | head -8
```
```
drwx------   5 root    root     4096 Dec  3 11:40 d3-tenant-config
drwx------   2 cocomao cocomao  4096 Dec  2 14:02 ap1-b1-20261202T055745Z
drwx------   2 cocomao cocomao  4096 Dec  2 13:08 ap1-b0-20261202T045549Z
（最新备份目录为 Dec 3 11:40，窗口内无新增 dump/恢复产物）
```

```sh
grep -ri "R4" /opt/eaagp/logs/; echo "logs grep exit=$?"
docker logs deploy-governance-1 2>&1 | grep -c "R4"
```
```
logs grep exit=1
0
```

```sh
tail -5 /opt/eaagp/logs/health.log   # 09:00 cron 已运行
```
```
--- 企业微信连通 ---
qyapi=200
RESULT=OK
```

另：`docker ps -a` 仅 4 个容器（governance 为新容器 48921be53418，旧容器 b6302b4236c8 已移除，无残留回滚容器）；运行镜像为新镜像而非 R2 回滚目标。**无任何 R4（全库恢复）触发痕迹，亦无 R2 回滚痕迹。**

## 12) 独立结论

| # | 复核项 | 操作人报告 | 见证人实测 | 结果 |
|---|--------|-----------|-----------|------|
| 1 | 运行镜像/状态 | 055be0b3… running | 全值一致，running，RestartCount=0 | PASS |
| 2 | healthz | 连续 3 次 200 | 200/200/200 | PASS |
| 3 | 迁移日志 | applied=0 skipped=70 total=70 | 原文一致 | PASS |
| 4 | DB 基线 | — | 70 / v64 / v64=1 / tenant_config=1 | PASS |
| 5 | G1B_CODE | yes | 新源+镜像均含 audience-registry，旧源不含 | PASS |
| 6 | 开关/break-glass | 未设置/无 | RUNTIME_IDENTITY_MODE 未设置，AUTH_DISABLED=false，无 LEGACY_JWT/ALLOW_ADMIN_ISSUE | PASS |
| 7 | .env.prod | 未变 | 044eb636…/46 行，与基线一致 | PASS |
| 8 | compose | 未变 | e9bb19f5…，无 RUNTIME_IDENTITY_MODE | PASS |
| 9 | 24h 审计 | — | 8840 条全 PERMIT，deny=0 | PASS |
| 10 | 源目录/.bak | 已替换 | 新源含 G1-B 文件集，.bak-c1-image 在档，镜像窗口内本机构建 | PASS |
| 11 | R4 痕迹 | 未触发 | applied_at 未变、无 restore 日志、无新 dump、无 R4 字面痕迹 | PASS |

**见证人独立结论：PASS。** 授权 A（用 c1-56a231b 的源在主机重建并替换 governance）的部署结果与操作人 DEPLOY_RESULT=PASS 报告一致，验收证据链完整。遗留说明（非阻断）：镜像构建于 2026-12-04 01:51:04 CST（首次尝试窗口），当前容器为 09:49:41 CST 重试时以该镜像重建，与「一次 502 后重试 PASS」的时间线自洽。
