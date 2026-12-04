# AP-0 PG 口令轮换 — 见证人独立复核

- **见证结论：PASS**（操作人 5 项声明全部独立核实通过；附 2 条观察项，不影响本次轮换正确性）
- 见证人：Kimi worker（独立复核，未参与执行）
- 复核时间：2026-12-04T04:05Z–04:09Z（服务器本地 12:05–12:09 CST）
- 主机：`EAAGP` / `10.0.6.185`，SSH 身份 `cocomao`
- 复核方式：只读 + 验证性连接。未修改任何生产配置；唯一临时动作是把 dump `docker cp` 进 postgres 容器做 `pg_restore -l`，副本已删除并确认不存在；探针使用 `--rm` 一次性容器。口令明文未进入本报告、未打印、未出现在命令行回显（仅以变量传递，指纹为 sha256 前 12 位）。

## 逐项核对

### 1. 备份独立验证 — PASS

声明：sha256=`e8b5e6dbe10225570036ce202c2db76ece27507bb5c9eed87d9d7137e4a5e928`，TOC 972 条。

见证人实测：

```
$ sha256sum /opt/eaagp/backups/pg-rotation-20261204T033340Z/pg-rotation.dump
e8b5e6dbe10225570036ce202c2db76ece27507bb5c9eed87d9d7137e4a5e928  （与声明一致）

$ head -c 5 pg-rotation.dump
PGDMP

$ docker cp 进 deploy-postgres-1 后 pg_restore -l：
编号条目数（grep -c '^[0-9]'）= 972   ← 与声明一致
总行数（含 15 行注释头）= 987
分类：INDEX 264 / CONSTRAINT 208 / TABLE 169 / TABLE DATA 169 / FK CONSTRAINT 122 / SEQUENCE 30 / DEFAULT 10（合计 972）
容器内临时副本已 rm 并确认 absent
```

### 2. 新口令 TCP + 读探针、healthz、迁移日志 — PASS

声明：新口令可连接；迁移 70、tenant_config 1；healthz 本地/公开 200；日志 `applied=0 skipped=70 total=70`。

见证人实测（口令取自 `.env.prod`，经 `deploy_default` 网络 TCP 连接 `postgres:5432`，命中 pg_hba 第 7 条 scram-sha-256，非本地 trust）：

```
db=mfg_governance user=mfg
SELECT count(*) FROM schema_migrations;      → 70
SELECT count(*) FROM tenant_config;          → 1
SELECT count(*) ... table_schema='public';   → 169
SELECT count(*) FROM market_session;         → 72
new_probe_exit=0

healthz：http://127.0.0.1:8080/healthz → 200
         https://eaagp.lcetron.com:4433/healthz（服务器侧）→ 200
         同上 URL（见证人本机外部访问）→ 200
         /audit/events → 401（非 5xx，符合预期）

docker logs deploy-governance-1：
[migrate] 完成 applied=0 skipped=70 total=70
governance listening on :3000
```

### 3. 旧口令失效 — PASS

声明：旧口令连接被拒。

见证人实测（口令取自回滚副本 `env.prod.before`，同一路径 TCP 连接）：

```
old_probe_exit=2
psql: error: connection to server at "postgres" (172.18.0.3), port 5432 failed:
FATAL:  password authentication failed for user "mfg"
```

### 4. 变更范围 — PASS

声明：`.env.prod` 600 cocomao:cocomao、sha=`35f68ed1…`，仅此一处变更。

见证人实测：

```
.env.prod：600 cocomao:cocomao 2885B mtime=2026-12-04 12:01:54 +0800
sha256 = 35f68ed11a3e8df1eb5de48fd1f331f60820d92c3d94a3dc9a2cc04a31e91d6d  （与声明一致）
46 行；与回滚副本逐行哈希比对：键集合完全相同，仅第 1 行不同，该行键名 = POSTGRES_PASSWORD

docker-compose.prod.yml：sha e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38，
  666 cocomao:cocomao 8895B mtime=2026-11-27（未变）；override 文件不存在
crontab：仍仅 `0 9 * * * bash /opt/eaagp/deploy/healthcheck.sh ... # eaagp-healthcheck`（未动）
03:00Z 以来 /opt/eaagp 下（除 backups/logs）有变化的文件：仅 .env.prod

运行态口令指纹（sha256 前 12 位）：.env.prod / postgres env / governance env /
  governance DATABASE_URL 内嵌口令 四处均为 4f776fed39ec（= 声明的 NEW_FP）
容器：postgres、 governance RestartCount=0，镜像 ID 与轮换前记录一致
  （dd2bf3ce2dc8… / 055be0b328cb…）；nats、caddy 启动时间仍为 2026-11-24/11-25，未重启

无 AC7/enforce 变更、无 break-glass：
  .env.prod 与 governance 容器 env 中唯一匹配项为既有键 LEASE_ENFORCEMENT=enforce，
  该行与轮换前逐字节一致（行哈希 fcc093a0eb4cff93 两侧相同），本窗口未触碰
  可登录角色（非 pg_%）= 1（仅 mfg），未新增 break-glass 账号
```

### 5. 回滚就绪 — PASS

```
备份：/opt/eaagp/backups/pg-rotation-20261204T033340Z/pg-rotation.dump
      600 cocomao:cocomao 11,544,109B，sha 复核一致（见第 1 项）
回滚副本：/home/cocomao/.ap0-rotation/env.prod.before
      600 cocomao:cocomao 2869B，sha256 = 044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2
      （= 轮换前基线 sha，内容确为旧配置）
      目录 /home/cocomao/.ap0-rotation 为 700 cocomao:cocomao
临时口令文件：.pgpass / new.pw / old.pw（home 与 /tmp）均不存在
```

## 观察项（不影响 PASS，供 Human 决策）

- **OBS-1：备份目录权限为 755 root:root**，与 runbook §4 的 `root:root 700` 要求不符。dump 文件本身已收紧为 600 cocomao:cocomao，内容受文件级权限保护；cocomao 无权 chmod root 属主目录。操作人证据 §8.1 已如实记录 755。建议后续窗口用 sudo 收紧到 700。
- **OBS-2：旧口令仍留存于 5 个历史 `.env.prod.bak-*` 文件**（口令泄露扫描命中，均为本窗口之前产生，mtime 2026-11-19 至 12-02）：
  - `/opt/eaagp/deploy/.env.prod.bak-deliv-20261119104924`（600）
  - `/opt/eaagp/deploy/.env.prod.bak-p1-1795662331`（**644 root:root，任何本地用户可读**）
  - `/opt/eaagp/deploy/.env.prod.bak-20261123-113213`、`.bak-20261123-113305`、`.bak-four-eye-window-20261202T023917Z`（均 664）
  
  证据 §8.3 称回滚副本是"唯一保留的旧口令副本"，严格说不准确（应限定为"本次轮换保留的回滚副本"）。鉴于旧口令已在 PG 侧失效，残留风险取决于该口令是否在其他系统复用；建议 Human 决策是否删除或收紧这些历史 bak 文件（独立于本窗口处理）。
- 口令泄露扫描同时确认：除上述历史 bak 与声明的回滚副本外，home、/tmp、deploy 目录下无其他文件含旧口令；新口令仅存在于 `.env.prod`（600）。操作人工作文件（result*.txt、ap0-*.py 等）均不含口令明文。

## 复核结论

操作人声明的 5 项全部与见证人独立实测一致：**PASS**。轮换真实生效（新口令可用、旧口令被拒、运行态指纹四处一致）、变更范围干净（仅 `POSTGRES_PASSWORD` 一行）、回滚资产在位。两条观察项（备份目录 755、历史 bak 文件残留旧口令）均为既有状况或已披露事项，不构成 FAIL，建议列入后续窗口处理。
