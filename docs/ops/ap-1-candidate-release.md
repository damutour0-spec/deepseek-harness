# AP-1 候选发布记录：`ap1-clean` `92f05d7`（R1/R2 PASS；未部署）

- 状态：**候选源/镜像已固定；R1 只读 TOC 与 R2 一次性 PG16 恢复演练 PASS；AP-1 部署仍 STOP；未部署、未迁移生产、未改 `.env.prod`/compose/容器 env/任何 gate、未连接生产库、未 push 镜像**
- 日期：2026-12-02（Asia/Shanghai）
- 候选：`92f05d727d3658649dd923270c75d5e16b4dd58d`（branch `ap1-clean`，父 `4baac7e`；`governance/` tree `6e359d28de89775e3307791ad6f8f39d528c11db`）
- 生产基线：`2ff2b67`（生产镜像 `sha256:1e01f243…`，2026-11-30 部署）；本记录**未改变**生产
- 关联：[`ap-1-deploy-package.md`](./ap-1-deploy-package.md)、[`ap-1-scope-analysis.md`](./ap-1-scope-analysis.md)、[`d3-change-package.md`](./d3-change-package.md)

> **一句话结论：候选 `92f05d7` 已从 `git archive` 净源构建出 linux/amd64 governance 镜像（ID/清单 `sha256:61875d75…`）；B0 全库 dump 的本地副本 sha256 与 B0 一致，R1（`pg_restore -l`）退出 0、168 张表、8/8 关键表命中；R2 在独立网络/卷/回环端口的一次性 PG16 中全量恢复，退出 0、零告警，8 张关键表行数与 B0 完全一致（2/33/34/17/19/42/1518/69），演练后容器/卷/网络已删除。生产侧只做了 B0 文件的只读 scp，没有连接或写入生产库。**
>
> **边界：R1/R2 在操作端本地 Docker 上对 B0 副本执行，不等同于生产主机上的恢复演练（后者仍属 AP-1 窗口，未执行）。本候选未部署、未 push 镜像、未重新授权。**

---

## 0. 结论（先看）

| # | 结论 | 证据 |
|---|---|---|
| 1 | 候选源固定：`92f05d7`，commit tree `617f8d5d…`，`governance/` tree `6e359d28…` | §1 |
| 2 | 相对生产基线 `2ff2b67` 仅 **15 个文件**（+1369/−18），即 v64 + G-F1 + G-F2；已批准路径与 `4baac7e` 逐字节一致 | §2 |
| 3 | `git archive 92f05d7 governance` = `092adb02…`（10,014,720 B）；解包 629 文件，无未跟踪文件泄漏（`session-access-evaluator.ts` 不存在） | §3.1 |
| 4 | 本地镜像 `eaagp-governance:ap1-clean-92f05d7`：ID/清单 digest `sha256:61875d75…`，linux/amd64，390,480,268 B；base `node:22-slim` 解析 digest `sha256:4b150b48…` | §3.2 |
| 5 | **R1 PASS**：`pg_restore -l` 退出 0、stderr 为空、TOC 971 entries、168 张表、8/8 关键表 | §4 |
| 6 | **R2 PASS**：隔离 PG16 全量恢复退出 0、零输出（无 warning/error）；8 表计数 **8/8 MATCH**；168 表、v64=0、`tenant_config`=NULL | §5 |
| 7 | 隔离证明：独立 bridge 网络（仅本容器）、独立 named volume、仅 `127.0.0.1` 回环端口；容器内无 `DATABASE_URL`，生产 DB 主机名不可解析 | §5.3 |
| 8 | 未部署、未迁移、未改 env/compose/gate、未连接生产库、未 push 镜像；AP-1 部署仍需 Human 重新授权 | §6 |

---

## 1. 候选源与推送状态

| 项 | 值 |
|---|---|
| branch | `ap1-clean`（本地 + `origin/ap1-clean`） |
| commit | `92f05d727d3658649dd923270c75d5e16b4dd58d` |
| commit tree | `617f8d5dda64cb3098b18850a357e831886ba97b` |
| 父提交 | `4baac7e71108c3d0923da837276cfe173b40d4d4` |
| `governance/` tree | `6e359d28de89775e3307791ad6f8f39d528c11db` |
| commit 时间 | `2026-12-02T13:07:09+08:00` |
| 工作树 | `E:\work\deepseek harness\.tmp\worktrees\ap1-clean`（独立 worktree） |
| 远端 | `origin/ap1-clean` = `92f05d7`（**已 push**，新分支） |
| docs 分支 | `feat/eaagp001-ontology-skill`：`4baac7e..1e2ee0c` **已 push**（`1e2ee0c` = AP-1 范围/B0/候选分析文档） |

```bash
git rev-parse 92f05d7                       # 92f05d727d3658649dd923270c75d5e16b4dd58d
git rev-parse '92f05d7^{tree}'              # 617f8d5dda64cb3098b18850a357e831886ba97b
git ls-tree 92f05d7 governance              # tree 6e359d28de89775e3307791ad6f8f39d528c11db
git ls-remote --heads origin ap1-clean      # 92f05d7…
```

> 本记录所在 docs 提交在 `1e2ee0c` 之后，随 `feat/eaagp001-ontology-skill` 分支 push；候选分支 `ap1-clean` 保持 `92f05d7` 不变（文档更新不落在候选分支上）。

---

## 2. 范围证明（相对生产基线 `2ff2b67`）

```text
$ git diff --stat 2ff2b67 92f05d7 -- governance
 governance/.env.example                           |   3 +-
 governance/README.md                              |   4 +-
 governance/db/migration-v64-p1-tenant-config.sql  |  37 ++
 governance/db/migrations.mjs                      |   5 +
 governance/src/config/tenant-config.ts            | 322 ++++++++++++++++
 governance/src/delivery/session-store.ts          |   3 +-
 governance/src/market/api-common.ts               |   4 +-
 governance/src/market/application-api.ts          |  15 +-
 governance/src/market/application.ts              |  20 +-
 governance/src/market/grant.ts                    |  14 +-
 governance/src/market/subscription.ts             |  68 +++-
 governance/test/market-grant.test.mjs             |  88 ++++
 governance/test/p1-d3-tenant-config-gate.test.mjs | 436 ++++++++++++++++++++++
 governance/test/p1-mkt-application.test.mjs       | 107 +++-
 governance/test/tenant-config.test.mjs            | 261 +++++++++++++
 15 files changed, 1369 insertions(+), 18 deletions(-)
```

| 检查 | 结果 |
|---|---|
| 变更文件数 | **15**（`git diff --numstat` 15 行） |
| 增/删 | **+1369 / −18** |
| 组成 | v64（`migration-v64…`、`migrations.mjs`、`tenant-config.ts` 及测试）+ G-F1（`grant.ts`、`subscription.ts` 等）+ G-F2（`application.ts`、`application-api.ts` 等） |
| 已批准路径与 `4baac7e` 对比 | `git diff --name-only 4baac7e 92f05d7 -- <v64/G-F1/G-F2 paths>` = **空**（逐字节一致） |
| G1-B/G1-OL/D1-3-OBS | 相关源文件不在候选：`audience-registry.ts`、`global-runtime-auth.ts`、`audit-input.ts`、`audit-throttle.ts`、`relevance-gate.ts` 等均被 revert；`4baac7e..92f05d7` 的 25 文件 diff 就是这组回退 |
| 迁移范围 | 仅 v64；`migrations.mjs` 中 `tenant_config` 引用 1 处 |

完整生成证据：[`evidence/ap-1-candidate-20261202/scope-diff.txt`](./evidence/ap-1-candidate-20261202/scope-diff.txt)。

---

## 3. 净源归档与镜像构建（本地，未 push）

### 3.1 `git archive` 净源

```bash
git archive --format=tar -o .tmp/ap1-build/governance-92f05d7.tar 92f05d7 governance
```

| 项 | 值 |
|---|---|
| archive | `governance-92f05d7.tar` |
| sha256 | `092adb02620fc5c7d114259cec9ab2f575158527bfba36cf0bf658a586bf8705` |
| 大小 | **10,014,720 B** |
| 解包 | 解到 **git 仓库之外**的临时目录（`%TEMP%\eaagp-ap1-candidate-92f05d7`），避免 BuildKit 把当前仓库 HEAD 当作 VCS revision |
| 文件数 | **629**，与 `git ls-tree -r 92f05d7 governance` 的 629 条一致 |
| 未跟踪泄漏 | `governance/src/delivery/session-access-evaluator.ts` **不存在**（工作区未跟踪文件未进入构建） |
| `.git` | 不存在 |

### 3.2 构建命令与 digest

```powershell
$ctx = Join-Path $env:TEMP 'eaagp-ap1-candidate-92f05d7\governance'
docker buildx build --platform linux/amd64 --load `
  --metadata-file .tmp/ap1-build/metadata.json `
  --iidfile .tmp/ap1-build/iid.txt `
  -t eaagp-governance:ap1-clean-92f05d7 `
  -f (Join-Path $ctx 'Dockerfile') $ctx
```

| 项 | 值 |
|---|---|
| tag | `eaagp-governance:ap1-clean-92f05d7` |
| **Image ID / manifest list digest** | `sha256:61875d7555b67519b79b73b788b8afd8a5ad09726f965c4f599c298c8730a4a4` |
| linux/amd64 manifest | `sha256:c5207e4688434e931545a2a6fcd50c082f643d25035e87edfbe4290d9ea8ff5b` |
| Image config digest | `sha256:3ec7f872c3d0e8e64bd4b5ecd0bb43df88569905418da9c42558d51d34223998` |
| Attestation manifest | `sha256:6695fa6767953a10f927a27ebd0a5c4c4588ed34eb3b16b5962c46f78417e61d` |
| 平台 | `linux/amd64` |
| Created | `2026-12-02T05:38:05.931028601Z` |
| Size | **390,480,268 B**（约 390.5 MB / 372.4 MiB） |
| Base | `node:22-slim` → `sha256:4b150b48b4116e2a22f2c39cc27025fbf4f153e2078fd3b14d159fdb5c7279da`（Image ID 与 RepoDigest 一致） |
| Labels | `null`（无 OCI revision/source label） |
| RepoDigests | `eaagp-governance@sha256:61875d75…`（本地镜像存储；**无 registry push**） |
| Node（镜像内） | `v22.23.4` |

### 3.3 镜像内产物核验

| 检查 | 命令（镜像内） | 结果 |
|---|---|---|
| D3 代码 | `test -s /app/dist/config/tenant-config.js` | **存在**（rc 0） |
| v64 清单 | `grep -c tenant_config /app/db/migrations.mjs` | **1** |
| G-F2 gate 文案 | `grep -c 'Application submit creates a UsageGrant' /app/dist/market/application.js` | **1** |
| G-F2 gate 引用 | `grep -c isMarketGrantEnabled /app/dist/market/application.js` | **4** |
| G1-B 注册表 | `test -e /app/dist/runtime-identity/audience-registry.js` | **不存在**（rc 1） |
| G1-B 全局认证 | `test -e /app/dist/global-runtime-auth.js` | **不存在**（rc 1） |
| 工作区泄漏 | `test -e /app/dist/delivery/session-access-evaluator.js` | **不存在**（rc 1） |
| 迁移入口 | `test -s /app/scripts/migrate-and-start.mjs` | **存在**（rc 0） |

G-F1 判定矩阵（镜像内直接调用 `isMarketGrantEnabled`）：

```text
UNSET=false  EMPTY=false  BLANK=false  false=false  0=false  garbage=false
true=true    on=true      YES=true     market.grant.enabled=1 → true
```

即空值/非法值默认 fail-closed，仅显式 true/1/on/yes 开启；与 G-F1 修复卡一致。

### 3.4 可追溯性说明（重要）

- 第一次构建把构建上下文放在仓库内，BuildKit 自动附加了 `vcs:revision=1e2ee0c`（当前 docs HEAD），与候选 `92f05d7` **不符**；该镜像已丢弃，未作为候选。
- 上表 digest 来自**仓库外**的净源解包目录；最终镜像的 provenance 只含 base 材料（`node@22-slim` → `4b150b48…`），**不含 VCS revision**。
- 因此源身份由「archive sha256 + `governance/` tree + 629 文件 + 镜像内产物检查」共同证明；镜像本身仍无 OCI revision label（沿用 AP-1 包 §1.4 的已知缺口，本窗口不改 Dockerfile）。
- **本地镜像未 push、未 `docker save` 到生产**；生产必须在主机上从同一源重建，生产 digest 与本地不同（预期）。

证据：[`evidence/ap-1-candidate-20261202/image-build.txt`](./evidence/ap-1-candidate-20261202/image-build.txt)。

---

## 4. R1：B0 副本只读 TOC 验证（不连接/不写生产库）

### 4.1 获取方式（只读 scp）

```powershell
scp -i "$env:USERPROFILE\.ssh\eaagp_deploy" `
    -o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL `
    cocomao@10.0.6.185:/opt/eaagp/backups/ap1-b0-20261202T045549Z/mfg_governance.pre-ap1.dump `
    .tmp/ap1-r1r2/b0/
```

| 项 | 值 |
|---|---|
| 源 | `/opt/eaagp/backups/ap1-b0-20261202T045549Z/mfg_governance.pre-ap1.dump` |
| 大小 | **9,621,215 B**（与 B0 一致） |
| sha256 | `362ad573f3ff6ef543bc8b90033fe1c3a65bc9abdb3bdff60aaf5f1888d3b005`（与 B0 一致） |
| 服务器写操作 | **无**；仅 `ls`/`sha256sum`/`stat` 与 scp 读取 |

### 4.2 只读清单命令

```powershell
docker run --rm --name ap1-r1-toc `
  -v "<local>\.tmp\ap1-r1r2\b0:/dump:ro" `
  postgres:16 pg_restore -l /dump/mfg_governance.pre-ap1.dump
```

| 项 | 结果 |
|---|---|
| `postgres:16` 镜像 | `sha256:9e2cf6287f25c3151f4c9421ccce2b17f3e60061c111a29165e0d2cdd9ff0a97` |
| 退出码 | **0** |
| stderr | **空** |
| TOC Entries（归档头） | **971** |
| `pg_restore -l` 输出 | **982 行**（15 行注释 + 967 行对象；两个口径均记录，不据此推断缺失） |
| public 表 | **168** |
| 关键表 | **8/8 命中** |
| dump 头 | created `2026-12-02 04:55:52 UTC`，dbname `mfg_governance`，CUSTOM/gzip，dump v1.15-0，源 PG 16.16 |

关键表 TOC 行（节选）：

```text
265; 1259 16937 TABLE public approval_decisions mfg
264; 1259 16927 TABLE public approvals mfg
235; 1259 16557 TABLE public authz_log mfg
331; 1259 18031 TABLE public market_grant mfg
329; 1259 17993 TABLE public market_listing mfg
243; 1259 16629 TABLE public schema_migrations mfg
254; 1259 16782 TABLE public task_run mfg
266; 1259 16950 TABLE public tenants mfg
```

> R1 只读：`pg_restore -l` 仅解析归档，不建立数据库连接；未对生产库执行任何 SQL。

证据：[`evidence/ap-1-candidate-20261202/r1-toc.txt`](./evidence/ap-1-candidate-20261202/r1-toc.txt)。

---

## 5. R2：一次性隔离 PG16 全量恢复演练

### 5.1 隔离边界

| 维度 | 值 |
|---|---|
| 时间（UTC） | `2026-12-02T05:36:58Z` → `2026-12-02T05:37:14Z` |
| 容器 | `ap1-r2-pg-20261202T053657Z`（ID `95b91e67…`） |
| 网络 | 新建 `ap1-r2-net-20261202T053657Z`（ID `fb20508f…`，bridge，子网 `172.19.0.0/16`） |
| 网络内端点 | **仅本容器** `172.19.0.2` |
| 卷 | 新建 `ap1-r2-pgdata-20261202T053657Z`（挂载 `/var/lib/postgresql/data`） |
| 端口 | `127.0.0.1:29846 → 5432`（**仅回环**，未绑定 0.0.0.0） |
| 镜像 | `postgres:16` = `sha256:9e2cf628…`（与 R1 同一镜像） |
| 口令 | PowerShell CSPRNG 生成 48 hex，**仅进程内**；未写文件、未打印、未入证据；`docker run -e` 传入后不再使用 |
| 容器 env | 仅 `POSTGRES_USER=postgres`、`POSTGRES_DB=mfg_governance`；`DATABASE_URL` 计数 **0** |
| 生产连接 | **无**；仅从 10.0.6.185 scp 读 B0 文件，未连生产 PG |

### 5.2 恢复与计数

```bash
docker exec <ctr> pg_restore -U postgres -d mfg_governance \
  --no-owner --no-privileges /tmp/pre-ap1.dump
```

| 项 | 结果 |
|---|---|
| `pg_restore` 退出码 | **0** |
| 输出行数 | **0**（无 error，也无 warning） |
| public 表 | **168**（与 R1/B0 一致） |

| 表 | B0 | 隔离库 | 判定 |
|---|---:|---:|---|
| `tenants` | 2 | **2** | MATCH |
| `approvals` | 33 | **33** | MATCH |
| `approval_decisions` | 34 | **34** | MATCH |
| `market_listing` | 17 | **17** | MATCH |
| `market_grant` | 19 | **19** | MATCH |
| `task_run` | 42 | **42** | MATCH |
| `authz_log` | 1518 | **1518** | MATCH |
| `schema_migrations` | 69 | **69** | MATCH |

- **8/8 MATCH，0 mismatch**。
- v64 行数 **0**；`tenant_config` = **NULL**（`to_regclass`）；最新迁移仍为 `migration-v63-p1-knowledge-context-schema-tighten.sql`。
- 与 B0 基线（迁移 69、v64=0、`tenant_config` NULL）一致。

### 5.3 隔离证明

```text
HostConfig.NetworkMode = ap1-r2-net-20261202T053657Z
PortBindings = {"5432/tcp":[{"HostIp":"127.0.0.1","HostPort":"29846"}]}
Network.Containers = { "95b91e67…": {"Name":"ap1-r2-pg-20261202T053657Z","IPv4Address":"172.19.0.2/16"} }
Volume = ap1-r2-pgdata-20261202T053657Z -> /var/lib/docker/volumes/…/_data
容器 /etc/hosts = 127.0.0.1 localhost / ::1 localhost / 172.19.0.2 95b91e67f786
getent hosts deploy-postgres-1 -> 退出 2（生产 DB 主机名不可解析）
DATABASE_URL_COUNT = 0
```

即：自定义 bridge 上只有演练容器一个端点，卷为新建 named volume，端口只绑回环，容器内没有生产 DB 地址/连接串，生产 compose 服务名不可解析。

### 5.4 清理

| 项 | 结果 |
|---|---|
| 容器删除 | 已 `docker rm -f`；`docker ps -a --filter name=ap1-r2` 为空 |
| 卷删除 | 已 `docker volume rm`；`docker volume ls --filter name=ap1-r2` 为空 |
| 网络删除 | 已 `docker network rm`；`docker network ls --filter name=ap1-r2` 为空 |
| 容器内临时 dump | 随容器删除 |
| 本地 B0 副本 | 保留在 `.tmp/ap1-r1r2/b0/`（gitignored；如需长期保留另行归档） |

> R2 的结论是「B0 dump 可在 **PG16** 中完整恢复且行数一致」。它不覆盖：生产主机上的 `docker cp`/`pg_restore` 路径、生产磁盘/权限、B1 迁移后备份、以及生产故障切换；这些仍属 AP-1 窗口，**NOT RUN**。

证据（完整 key=value 输出）：[`evidence/ap-1-candidate-20261202/r2-restore.txt`](./evidence/ap-1-candidate-20261202/r2-restore.txt)。

---

## 6. 未部署声明 / NOT RUN

- 生产 AP-1 部署、生产镜像重建、容器重启：**NOT RUN**；
- v64 生产迁移、`tenant_config` 创建/写入：**NOT RUN**；
- 生产库连接、SQL 读写、`pg_dump`/`pg_restore` 对生产：**NOT RUN**；本记录只有对 B0 文件的只读 scp；
- `.env.prod`/compose/容器 env/任何 gate（`MARKET_*`、`RUNTIME_IDENTITY_MODE`、`KNOWLEDGE_RELEVANCE_*`、`AUTH_DISABLED`）：**未改**；
- 镜像 push/registry、`docker save` 到生产：**NOT RUN**；
- B1/B2/B3、AP-2 覆盖行、生产 G-F1/F2 403 探针、真实四眼窗口：**NOT RUN**；
- 本候选仍需 Human 对 `92f05d7` 重新授权后才能进入 AP-1 窗口；本文不构成部署批准。

---

## 7. 复现命令（只读/本地）

```powershell
# 1) 候选源
git rev-parse 92f05d7
git ls-tree 92f05d7 governance

# 2) 净源归档 + 校验
git archive --format=tar -o .tmp/ap1-build/governance-92f05d7.tar 92f05d7 governance
Get-FileHash .tmp/ap1-build/governance-92f05d7.tar -Algorithm SHA256
tar -xf .tmp/ap1-build/governance-92f05d7.tar -C "<git-free-temp>"

# 3) 本地构建（不 push）
docker buildx build --platform linux/amd64 --load `
  --metadata-file .tmp/ap1-build/metadata.json `
  --iidfile .tmp/ap1-build/iid.txt `
  -t eaagp-governance:ap1-clean-92f05d7 `
  -f "<git-free-temp>\governance\Dockerfile" "<git-free-temp>\governance"

# 4) R1（B0 副本只读 TOC）
docker run --rm -v "<local-b0>:/dump:ro" postgres:16 `
  pg_restore -l /dump/mfg_governance.pre-ap1.dump

# 5) R2：见 evidence/ap-1-candidate-20261202/r2-restore.txt 的容器/网络/卷/端口与计数输出；
#    恢复命令：pg_restore -U postgres -d mfg_governance --no-owner --no-privileges /tmp/pre-ap1.dump
```

---

## 8. 证据清单

| 证据 | 路径 |
|---|---|
| 本文（结论/命令/隔离/未部署声明） | `docs/ops/ap-1-candidate-release.md` |
| 范围与 15 文件 delta | [`evidence/ap-1-candidate-20261202/scope-diff.txt`](./evidence/ap-1-candidate-20261202/scope-diff.txt) |
| R1 TOC | [`evidence/ap-1-candidate-20261202/r1-toc.txt`](./evidence/ap-1-candidate-20261202/r1-toc.txt) |
| R2 完整输出（含隔离/计数/清理） | [`evidence/ap-1-candidate-20261202/r2-restore.txt`](./evidence/ap-1-candidate-20261202/r2-restore.txt) |
| 镜像 archive/digest/产物检查/矩阵/provenance | [`evidence/ap-1-candidate-20261202/image-build.txt`](./evidence/ap-1-candidate-20261202/image-build.txt) |
| B0 原始 manifest（服务器，只读） | `/opt/eaagp/backups/ap1-b0-20261202T045549Z/{MANIFEST.txt,SHA256SUMS,VERIFY-B0.txt}` |

---

## 9. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-02 | 首版：候选 `92f05d7` 源/tree/archive/镜像 digest 与净源构建；R1 只读 TOC（971 entries/168 表/8 关键表）；R2 隔离 PG16 恢复（退出 0、8/8 计数一致、隔离与清理证据）；push 状态；**未部署、未改 env/compose/gate、未连接生产库、未 push 镜像** |
