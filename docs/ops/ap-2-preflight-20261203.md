# AP-2 窗口前 preflight 与执行包（tenant-a 订阅门单行写入）

- 状态：**PREFLIGHT PASS — `READY_TO_APPLY`（failCount=0 / warnCount=0）；本文件只做只读 preflight 与执行包准备，未写库、未改 env、未重启、未执行 apply/verify/rollback**
- 日期：2026-12-03（Asia/Shanghai）；预检采集 **2026-12-03T03:01:40Z / 11:01:40+08**
- 授权：Human 已批准 **AP-2**；执行窗口 **2026-12-03 15:00–15:30 +08（07:00–07:30Z）**
- 仓库基线：HEAD `42974ed`（`docs(ops): 修正 AP-1 证据 D-1/D-2/D-4 并关闭 G-F1/G-F2`）
- 变更对象：`tenant_config` **一行** —— `tenant-a / market.subscription.required = true`（唯一写操作）
- 执行脚本：`deploy/d3-apply-tenant-config.sh` **v1.0.1**（本次 preflight 发现并修复 F-1，见 §4）/ `deploy/d3-apply-tenant-config.mjs` v1.0.0（操作端 SSH 包装器）
- 关联：[`ap-2-tenant-subscription-application.md`](./ap-2-tenant-subscription-application.md)（AP-2 权威设计）、[`d3-production-apply-runbook.md`](./d3-production-apply-runbook.md)、[`d3-change-package.md`](./d3-change-package.md)、[`ap-1-deployment-evidence.md`](./ap-1-deployment-evidence.md)、[ADR-0022](../adr/0022-tenant-config-override.md)
- 服务器证据：`/opt/eaagp/evidence/ap-2-preflight/`（只读日志 + MANIFEST）

> **一句话：生产只读基线全部命中 AP-2 的变更前值（v64=1 / 迁移 70 / `tenant_config` 0 行 / tenant-a 无行 / `.env.prod` sha `044eb636…`/46 行 / 容器 `MARKET_*`=0 / `RUNTIME_IDENTITY_MODE` 未设 / tenant-a ACTIVE Grant=0 / 镜像 `48684e18…` / healthz 200）。官方脚本 preflight `READY_TO_APPLY`、0 失败 0 警告，运行时解析探针在 tenant-a 与 default 均为 `required=false source=global`。窗口前发现脚本 v1.0.0 的运行时探针落盘在 `/tmp` 导致 `ERR_MODULE_NOT_FOUND`（`--mode verify` 会误判失败，S11），已在 v1.0.1 修复并复跑通过；脚本 sha 由 `ffc3aea6…` 变为 `89f1890f…`，需 Human 知悉/确认。15:00 命令见 §5。**

---

## 0. 结果摘要

| 项 | 期望（AP-2 §2.1） | 实测（2026-12-03T03:01:40Z） | 判定 |
|---|---|---|---|
| `schema_migrations` 总数 | 70 | **70** | PASS |
| v64 迁移行 | 1 | **1**（`migration-v64-p1-tenant-config.sql`，`2026-12-02 05:59:46.912882+00`） | PASS |
| `tenant_config` 行数 | 0 | **0** | PASS |
| tenant-a 覆盖行 | 0（无行） | **0**（`tenant-a_any=0`、`tenant_a_target=0`、`other_rows=0`） | PASS |
| 表结构 | 7 列 / PK / key_idx / FK | **7 列 / pk=1 / key_idx=1 / fk=1**；列 `tenant_id,config_key,value,revision,updated_at,updated_by,note` | PASS |
| 租户 | `tenant-a`、`default` 均存在且 active | **2**（`default` active、`tenant-a` active） | PASS |
| tenant-a ACTIVE Grant | 0 | **0**（19 条全 `REVOKED`） | PASS |
| ACTIVE Grant 无 ACTIVE Subscription | 0 | **0** | PASS |
| `market_subscription` | 不预填（以窗口内快照为准） | **0** | 基线 |
| 容器 `MARKET_*` | 0 | **0** | PASS |
| `MARKET_SUBSCRIPTION_REQUIRED`（容器） | UNSET/空 | **UNSET** | PASS |
| `RUNTIME_IDENTITY_MODE`（容器） | 未设置 | **UNSET** | PASS |
| `AUTH_DISABLED` | `false` | `false` | PASS |
| `.env.prod` sha256 | `044eb636…` | **`044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`** | PASS |
| `.env.prod` 行数 | 46 | **46**（2,869 B；mtime `2026-12-01 09:45:21 +0800`） | PASS |
| `.env.prod` `MARKET_*` / `MARKET_SUBSCRIPTION_REQUIRED*` / `RUNTIME_IDENTITY_MODE` 键 | 0 / 0 / 0 | **0 / 0 / 0** | PASS |
| compose sha256 | `e9bb19f5…` | **`e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38`** | PASS |
| 治理镜像 | `sha256:48684e18…` | **`sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51`** | PASS |
| 容器状态 | running / RestartCount=0 | running，**RestartCount=0**，started `2026-12-02T05:59:46Z` | PASS |
| healthz | 200 | **200** | PASS |
| migration advisory lock 101031 | 0 | **0** | PASS |
| 磁盘可用 | ≥ 512 MiB | **171,860 MiB**（175,985,388 KiB） | PASS |
| D3 代码 | `tenant-config.js` 存在 + `resolveSubscriptionRequired` 导出 | **均存在**（`dist/market/subscription.js` sha `ab0c6ce5…`；`dist/config/tenant-config.js` sha `c24dba0c…`） | PASS |
| 官方脚本 preflight | `READY_TO_APPLY` | **`READY_TO_APPLY`，exit 0，failCount=0，warnCount=0** | PASS |
| 运行时解析（pre-apply） | tenant-a / default 均为 `false/global` | **`required=false source=global global=false`**（两者） | PASS |

关键计数基线（写窗口内 T5 的对照值）：`market_grant=19`、`market_session=72`、`market_listing=17`、`approvals=33`、`approval_decisions=34`、`authz_log=1520`、`tenant_config=0`、`schema_migrations=70`、`market_subscription=0`。

---

## 1. 本次边界（做了什么 / 没做什么）

### 1.1 只读动作（已执行）

| # | 动作 | 方式 |
|---|---|---|
| P1 | 主机/容器/镜像/healthz/磁盘/迁移锁 | `ssh` 只读命令（`docker ps/inspect`、`curl`、`df`、`sha256sum`、`wc`） |
| P2 | DB 结构与行数（11 组 SELECT） | `docker exec deploy-postgres-1 psql -X -q -t -A -c "SELECT …"`（只读） |
| P3 | 容器 env 键名与值（不含 Secret） | `docker exec … env / printenv`（只打印 7 个白名单变量） |
| P4 | `.env.prod` 指纹 | `sha256sum` / `wc -l` / `grep -c '^MARKET_'`（**未读取文件内容、未打印任何行**） |
| P5 | 官方脚本 preflight | `node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode preflight`（脚本内部只读检查） |
| P6 | apply dry-run 计划 | `--mode apply`（**不带 `--apply`**；只打印计划，不写库、不建备份目录） |
| P7 | 运行时探针缺陷复现/修复验证 | 在治理容器内临时落盘 `.mjs` 探针 → 执行 → 立即删除（见 §4） |

### 1.2 明确未做（NOT RUN）

| 项 | 状态 |
|---|---|
| 写 `tenant_config` / 任何业务表 | **未做**（0 行仍是 0 行） |
| `--mode apply --apply` / `--mode verify` / `--mode rollback --apply` | **未做** |
| 改 `.env.prod` / compose / 容器 env / Secret | **未做**（sha 前后一致） |
| 跑迁移 / 改 `schema_migrations` | **未做**（70 不变） |
| 重启 / 重建 / 部署容器 | **未做**（RestartCount=0、startedAt 未变） |
| 开/关 `MARKET_*`、`RUNTIME_IDENTITY_MODE`、C1 enforce | **未做** |
| 创建 Grant / Subscription / Session / 审批 | **未做** |

> 预检结束后（`2026-12-03T03:06:08Z`）再次只读复核：`tenant_config` 仍 **0 行**、`.env.prod` sha 仍 **`044eb636…`/46 行**、迁移 **70**、计数不变、`RestartCount=0`、healthz **200** → **`NO_WRITE_OBSERVED`**（`post-preflight-recheck.log`）。

### 1.3 临时文件说明（诚实披露）

- 操作端包装器每次运行会把 `.sh` 上传到治理主机 `/tmp/eaagp-d3-apply-<pid>.sh`，运行后删除（本次两次 preflight + 一次 dry-run 均如此）。
- 脚本的运行时探针在治理容器 `/app/.d3-runtime-check-<pid>.mjs` 临时落盘，执行后删除（v1.0.1 起；v1.0.0 原为 `/tmp`）。
- 两者都**不是**数据库/配置/服务状态写入；容器重启即消失。

---

## 2. 只读 preflight 实测明细

采集时间：`2026-12-03T03:01:40Z` / `11:01:40+08`；主机 `EAAGP`；执行用户 `cocomao`；内核 `6.8.0-111-generic`；DB `mfg_governance@mfg`，PostgreSQL `16.16`，`pg_is_in_recovery=false`。

### 2.1 容器

| 容器 | 状态 | 镜像 |
|---|---|---|
| `deploy-governance-1` | Up 21 hours | `deploy-governance`（Image ID `sha256:48684e18…bf51`） |
| `deploy-postgres-1` | Up 8 days (healthy) | `postgres:16` |
| `deploy-nats-1` | Up 8 days | `nats:2.10` |
| `deploy-caddy-1` | Up 7 days | `caddy:2` |

### 2.2 DB 只读断言

```
schema_migrations_total        = 70
v64_count                      = 1   (applied_at 2026-12-02 05:59:46.912882+00)
to_regclass(tenant_config)     = tenant_config
required_columns               = 7
pk / tenant_config_key_idx / fk= 1 / 1 / 1
tenant_config_total            = 0
tenant_a_any / tenant_a_target = 0 / 0
other_rows                     = 0
tenants_total                  = 2   (default=active, tenant-a=active)
tenant_a_active_grants         = 0   (REVOKED=19)
active_grants_without_sub      = 0
market_subscription_total      = 0
advisory_lock_101031           = 0
```

### 2.3 env / 文件指纹（只打印键名与哈希）

```
market_env_count               = 0
MARKET_SUBSCRIPTION_REQUIRED   = UNSET
MARKET_SUBSCRIPTION_REQUIRED_TENANTS = UNSET
MARKET_GRANT_ENABLED           = UNSET
MARKET_LISTING_ENABLED         = UNSET
MARKET_APPLICATION_ENABLED     = UNSET
RUNTIME_IDENTITY_MODE          = UNSET
AUTH_DISABLED                  = false
env_prod_sha256                = 044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2
env_prod_lines / bytes         = 46 / 2869
env_prod MARKET_ / gate / RIT keys = 0 / 0 / 0
compose_sha256                 = e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38
healthz_http                   = 200
deploy_fs_free_kb              = 175985388 (≈171,860 MiB)
```

### 2.4 官方脚本 preflight（v1.0.1）

```
[d3] script=deploy/d3-apply-tenant-config.sh sha256=89f1890f9b83178a88a0c36225f0b3a086a705a0489086f3976eb046436de4e3
== D3 preflight (read-only) @ 2026-12-03T03:00:47Z ==
[PASS] docker / postgres_container / governance_container
[PASS] v64_migration / tenant_config_table / tenant_config_shape / deployed_code
[PASS] global_env / env_file_gate / tenant_exists / control_tenant_exists
[PASS] overrides (table empty 0 rows) / active_grants_without_sub / migration_lock
[PASS] disk_free (171,860 MiB) / env_fingerprint / schema_migrations (70)
[PASS] healthz 200
[PASS] runtime_tenant_a: D3_RUNTIME tenant-a required=false source=global global=false ignored=null
[PASS] runtime_control: D3_RUNTIME default required=false source=global global=false ignored=null
== preflight status: READY_TO_APPLY ==
   reason: all preconditions passed
D3_EVIDENCE_JSON={... "status":"READY_TO_APPLY","exitCode":0,"failCount":0,"warnCount":0,
  "rowState":"none","tenantConfigRowsTotal":"0","envProdSha256":"044eb636…","schemaMigrationsTotal":"70" ...}
```

`--mode apply` dry-run（无 `--apply`）同样复跑 preflight 并输出计划：

```
== DRY-RUN: apply plan (no writes performed) ==
   target: tenant-a / market.subscription.required = true
   backup: /opt/eaagp/backups/d3-tenant-config/<UTC>-D3-20261203-01 (full pg_dump=1)
   evidence: /opt/eaagp/evidence/d3-tenant-config/<UTC>-D3-20261203-01
   SQL: INSERT … ON CONFLICT … DO UPDATE … RETURNING …
   then: verify DB + runtime resolution (tenant-a true/tenant, default false/global)
   no .env.prod / compose / service restart changes
```

> `--operator` / `--window-id` 只在 `--apply` 时强制校验；dry-run 计划里的 `updated_by` 为空是正常的（本次未指定操作人，**不得凭空填写**）。

---

## 3. 与 AP-2 文档基线的一致性

| AP-2 §2.1 基线 | 本次实测 | 一致 |
|---|---|---|
| `tenant_config` 0 行 | 0 | ✅ |
| v64 已应用 / 迁移 70 | 1 / 70 | ✅ |
| 7 列 / PK / FK / key_idx | 7 / 1 / 1 / 1 | ✅ |
| `.env.prod` `044eb636…` / 46 行 | 一致 | ✅ |
| 容器 `MARKET_*`=0、RUNTIME_IDENTITY_MODE 未设 | 一致 | ✅ |
| tenant-a ACTIVE Grant=0 | 0 | ✅ |
| 镜像 `48684e18…` | 一致（完整 digest 已记录） | ✅ |
| healthz 200 | 200 | ✅ |
| 计数 19/17/33/34/72/1520 | 一致 | ✅ |

结论：AP-2 §2.3 的「基线失效」条件**均未出现**；但执行前仍需在窗口内重跑（见 §6），不得直接引用本表作为执行证据。

---

## 4. 阻断级发现 F-1（已在窗口前修复）

### 4.1 现象

脚本 v1.0.0 的 `runtime_check()` 把 Node ESM 探针写到容器 `/tmp/d3-runtime-check-$$.mjs`：

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'pg' imported from /tmp/d3-runtime-check-…mjs
```

原因：ESM 的 bare specifier 从**探针文件所在目录**向上找 `node_modules`；`/tmp` 下没有，而依赖在 `/app/node_modules`。结果：

- `--mode preflight` 只报 `WARN runtime_check`，状态仍 `READY_TO_APPLY`（易被忽略）；
- **`--mode verify` 会把运行时检查失败记为 `add_fail`（S11），最终 `VERIFY_FAILED`** —— 即 apply 成功后立即“验证失败”，按 AP-4 需人工回滚。这不是数据问题，是脚本缺陷。

### 4.2 复现证据（只读）

| 探针位置 | 结果 |
|---|---|
| `/tmp/.d3-probe-test.mjs` | `ERR_MODULE_NOT_FOUND: Cannot find package 'pg'` |
| `/app/.d3-probe-test.mjs` | `D3_RUNTIME tenant-a required=false source=global global=false ignored=null`；`D3_RUNTIME default required=false source=global global=false ignored=null` |

两处探针执行后均立即删除；`DATABASE_URL` 在容器内为 SET。

### 4.3 修复（v1.0.1）

- 仅改探针落盘路径：`/tmp/d3-runtime-check-$$.mjs` → **`/app/.d3-runtime-check-$$.mjs`**；其余（写库 SQL、备份、确认串、退出码、安全边界）**逐字未变**。
- `SCRIPT_VERSION` `1.0.0` → `1.0.1`；头部补版本记录与原因注释。

| 脚本 | 旧 sha256 | 新 sha256 |
|---|---|---|
| `deploy/d3-apply-tenant-config.sh` | `ffc3aea670d00cc4bc53b3356767363ce1b8d39508c0c23bbe8ebebc15d99b51` | **`89f1890f9b83178a88a0c36225f0b3a086a705a0489086f3976eb046436de4e3`** |
| `deploy/d3-apply-tenant-config.mjs` | `3893e439df2b8eb29ff84f3228589853ad4cd30370bdbd0edeb4fef765fd1d35` | 未变 |

### 4.4 复跑结果

v1.0.1 下 preflight **`READY_TO_APPLY`，failCount=0，warnCount=0**，两条运行时检查由 WARN 变为 **PASS**（输出见 §2.4）。

### 4.5 需要 Human 知悉的点

AP-2 申请（`2026-12-03` 版）记录的执行脚本 sha 是 `ffc3aea6…`。**本次把脚本升到 1.0.1，sha 变为 `89f1890f…`**。变更只在验证探针路径，但属于“执行工件变更”，建议：

1. Human/执行人在 15:00 前确认采用 v1.0.1；
2. 若不接受脚本变更，则**不得**用 v1.0.0 执行——它的 `verify` 会必然失败并触发 AP-4；届时应另择方案（例如仅用 v1.0.1 或先经单独评审），不要带着已知缺陷开窗。

> 操作端包装器每次运行都会把**本地** `.sh` 上传到主机 `/tmp` 并做 sha256 比对，所以不存在“服务器旧副本”不一致问题；主机 `/opt/eaagp/deploy/` 下目前**没有**该脚本（`absent`），也不需要预置。

---

## 5. 执行包（15:00 窗口）

### 5.1 参数与确认串

| 参数 | 值 | 说明 |
|---|---|---|
| 目标主机 | `10.0.6.185`（用户 `cocomao`，key `~/.ssh/eaagp_deploy`） | 治理主机 `EAAGP` |
| 容器 | `deploy-governance-1`、`deploy-postgres-1` | DB `mfg_governance` / 用户 `mfg` |
| `--mode` | `apply`（窗口 `apply`）；`verify`；`rollback` | 默认 `preflight` |
| 写开关 | `--apply` | **只有**带它才写库；不带 = dry-run |
| `--window-id` | `D3-20261203-01`（回滚 `D3-20261203-02`） | 建议值；须与工单一致 |
| `--operator` | **`<OPERATOR>`（唯一未定参数，须 Human 指定具名操作人）** | 写入 `updated_by`/`note`，不得凭空填写 |
| `--confirm` | **`APPLY-TENANT-A`**（回滚 `ROLLBACK-TENANT-A`） | 逐字符精确匹配，仅防误触，**不替代授权** |
| sudo 口令 | 仅 `$env:EAAGP_SUDO_PW`（密码库注入） | 不落盘、不入命令历史；用后 `Remove-Item Env:` |
| 超时 | 默认 900 s | `--timeout-sec` 可调 |

`--apply` 的强制校验（缺一即 exit 2）：`--window-id` 必填且仅 `[A-Za-z0-9._@-]`、`--operator` 必填且仅 `[A-Za-z0-9._@ -]`、`--confirm` 必须精确等于上表。

### 5.2 15:00 执行命令（PowerShell，操作端）

```powershell
Set-Location 'E:\work\deepseek harness'

# 0) 口令只在内存
$env:EAAGP_SUDO_PW = (从密码库注入，勿写死/勿落盘)

# 1) 开窗只读门禁（必须 READY_TO_APPLY）
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode preflight `
  --out .tmp\d3-ap2-preflight-20261203.log

# 2) 计划复核（dry-run，不写库）
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode apply `
  --window-id D3-20261203-01 --out .tmp\d3-ap2-plan-20261203.log

# 3) 正式写入（唯一写操作；preflight→备份→事务→立即 verify）
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode apply --apply `
  --window-id D3-20261203-01 --operator <OPERATOR> --confirm APPLY-TENANT-A `
  --out .tmp\d3-ap2-apply-20261203.log

# 4) 独立复验（可选但建议；只读）
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode verify `
  --out .tmp\d3-ap2-verify-20261203.log

Remove-Item Env:EAAGP_SUDO_PW
```

退出码：`0` 成功/已应用/无行可回滚；`2` 用法；`3` 前置被阻断（零写入）；`4` 备份/写入失败；`5` 验证失败；`6` 回滚失败。

预期：步骤 1/2 末行 `status=READY_TO_APPLY`；步骤 3 末行 `status=APPLIED_AND_VERIFIED`、`D3_APPLY_OK`、`revision=1`、`tenant-a|market.subscription.required|true`；步骤 4 `status=VERIFIED`。

### 5.3 T1 —— 写后 DB 只读断言

```sql
-- 1) 唯一行与元数据（期望 1 行、revision=1、updated_by/note 与窗口记录一致）
SELECT tenant_id, config_key, value, revision, updated_at, updated_by, note
  FROM tenant_config ORDER BY tenant_id, config_key;

-- 2) 值与类型（必须是 JSON boolean true）
SELECT jsonb_typeof(value) AS vtype, value
  FROM tenant_config
 WHERE tenant_id='tenant-a' AND config_key='market.subscription.required';

-- 3) 总量与隔离（期望 total=1 / other=0）
SELECT count(*) AS total FROM tenant_config;
SELECT count(*) AS other FROM tenant_config
 WHERE NOT (tenant_id='tenant-a' AND config_key='market.subscription.required');
```

判定：`total=1`、`other=0`、`vtype=boolean`、`value=true`、`revision=1`、元数据与窗口一致；否则 S10。

### 5.4 T2 —— 领域解析（`resolveSubscriptionRequired` 只读探针）

**首选：脚本自动执行**（`--mode verify` / `apply` 的 `verify_applied` 内部调用），期望：

```
D3_RUNTIME tenant-a required=true  source=tenant global=false ignored=null
D3_RUNTIME default  required=false source=global global=false ignored=null
```

**手工等价命令（脚本不可用/需独立复核时）**：在治理主机上执行，探针必须落在 `/app`（v1.0.0 的 `/tmp` 缺陷见 §4）。

```bash
# 1) 在主机上准备探针文件（内容如下），或直接从 deploy/d3-apply-tenant-config.sh 的 RUNTIME_JS 复制
cat > /tmp/d3-rt-probe.mjs <<'JS'
import pg from "pg";
import { resolveSubscriptionRequired } from "file:///app/dist/market/subscription.js";
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
try {
  for (const tenant of ["tenant-a", "default"]) {
    const r = await resolveSubscriptionRequired(pool, tenant, process.env);
    console.log(`D3_RUNTIME ${tenant} required=${r.required} source=${r.source} global=${r.globalRequired} ignored=${r.ignoredReason === null ? "null" : r.ignoredReason}`);
  }
} finally { await pool.end(); }
JS

# 2) 放进容器 /app 执行（只读），然后删除
docker cp /tmp/d3-rt-probe.mjs deploy-governance-1:/app/.d3-rt-probe.mjs
docker exec deploy-governance-1 node /app/.d3-rt-probe.mjs
docker exec deploy-governance-1 rm -f /app/.d3-rt-probe.mjs
rm -f /tmp/d3-rt-probe.mjs
```

判定：tenant-a 必须 `required=true source=tenant global=false`；`default` 必须 `required=false source=global`。任一不符 → S10/S11，**不得**仅凭 DB 行宣称“仅 tenant-a 生效”。

### 5.5 T5 —— 计数与无副作用（apply 前 / verify 后各一次）

```sql
SELECT 'market_grant' AS t, count(*) FROM market_grant
UNION ALL SELECT 'market_subscription', count(*) FROM market_subscription
UNION ALL SELECT 'market_session',    count(*) FROM market_session
UNION ALL SELECT 'market_listing',    count(*) FROM market_listing
UNION ALL SELECT 'approvals',         count(*) FROM approvals
UNION ALL SELECT 'approval_decisions',count(*) FROM approval_decisions
UNION ALL SELECT 'authz_log',         count(*) FROM authz_log
UNION ALL SELECT 'tenant_config',     count(*) FROM tenant_config
UNION ALL SELECT 'schema_migrations', count(*) FROM schema_migrations
ORDER BY 1;
```

| 断言 | 期望 |
|---|---|
| `tenant_config` | **0 → 1**（唯一预期变化） |
| `market_grant` / `market_subscription` / `market_session` / `market_listing` / `approvals` / `approval_decisions` | 与窗口前快照逐项一致：**19 / 0 / 72 / 17 / 33 / 34** |
| `authz_log` | **1520**（写配置不走 HTTP/业务路由；若窗口内有其他合法业务写入，须逐条解释） |
| `schema_migrations` | **70** |
| `.env.prod` sha256 | 与 apply 前一致（脚本 `envProdSha256After`） |
| healthz | 200（仅参考，不证明 DB） |
| 新 ACTIVE Grant / Subscription / Session / 审批 / Listing | 0（由 AP-2 产生） |

### 5.6 T4 —— 审计说明（本次口径）

- **T3（HTTP `POST /api/v1/market/sessions` 403 探针）= `NOT RUN`**：tenant-a 当前 **ACTIVE Grant=0**，没有合法、非为验收制造的夹具；生产 HTTP 层无法到达订阅门。**不得**为观测 403 去造 Grant/Subscription/审批。
- 因此 T4 的审计证据 = **变更本身**：
  - `tenant_config` 行内 `revision=1 / updated_by=<operator> / note=D3 acceptance window=D3-20261203-01 operator=<operator> / updated_at`；
  - 脚本 `evidence.json`（`/opt/eaagp/evidence/d3-tenant-config/<UTC>-<window>/`）+ `manifest.txt`（`.env.prod`/compose sha、dump sha、`tenant_a_row_before`）；
  - 备份 `/opt/eaagp/backups/d3-tenant-config/<UTC>-<window>/`（表级 `tenant_config.before.sql` + 全库 `mfg_governance.dump`，含 sha256/TOC 行数）。
- **不写** `authorization_decisions`：解析结果只进响应 `details.configSource`，不进审计表；不得声称审计表记录了配置来源。
- 若未来 T3 被授权执行，再补：
  ```sql
  SELECT decision, reason, count(*) FROM authorization_decisions
   WHERE action='mkt.session.create' AND decided_at >= '<窗口开始>'
   GROUP BY 1,2;
  ```
  期望出现 `DENY / SESSION_SUBSCRIPTION_REQUIRED`，且无探针产生的 `ALLOW`。

### 5.7 回滚（R1：DELETE 单行，无需重启）

首选（脚本，先做表级快照再删）：

```powershell
$env:EAAGP_SUDO_PW = (从密码库注入)
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode rollback --apply `
  --window-id D3-20261203-02 --operator <OPERATOR> --confirm ROLLBACK-TENANT-A `
  --out .tmp\d3-ap2-rollback-20261203.log
Remove-Item Env:EAAGP_SUDO_PW
```

脚本实际执行的 SQL：

```sql
BEGIN;
DELETE FROM tenant_config
 WHERE tenant_id='tenant-a' AND config_key='market.subscription.required'
RETURNING tenant_id, config_key, value, revision;
COMMIT;
```

手工等价 SQL（仅脚本不可用 + **AP-4** + 双人，保留 `RETURNING` 输出）：

```sql
BEGIN;
DELETE FROM tenant_config
 WHERE tenant_id='tenant-a' AND config_key='market.subscription.required'
RETURNING tenant_id, config_key, value, revision, updated_at, updated_by, note;
COMMIT;
```

回滚后验证：行不存在；`tenant_config` 0 行；T2 两者均 `false/global`；`.env.prod` sha 不变；迁移 70；healthz 200；`status=ROLLED_BACK` / `D3_ROLLBACK_OK`；删除行的 `revision` 已写进日志（**再次 apply 会从 revision=1 重新开始**，不是异常）。

---

## 6. 停止点检查清单（S1–S15）

> 任一命中即停；**不绕过、不手工建表/写行、不在窗口内改脚本**。

### 6.1 开窗前（15:00 复核）

- [ ] **S1** preflight 非 `BLOCKED`（v64/表/代码/租户/全局 gate/env 指纹/磁盘/迁移锁/healthz 全 PASS）——本次为 `READY_TO_APPLY`
- [ ] **S2** `tenant_config` 仍 0 行、tenant-a 无行（若非 0 → 停止调查；**禁止 `--replace`**）
- [ ] **S3** 无其他租户/其他键的覆盖行
- [ ] **S4** 全局 gate 未开：容器 `MARKET_SUBSCRIPTION_REQUIRED` UNSET，`.env.prod` 无该键
- [ ] **S5** tenant-a `ACTIVE Grant` = 0（≠0 → 重新评估；无 ACTIVE Subscription 默认阻断）
- [ ] **S6** `.env.prod` sha=`044eb636…`/46 行、compose sha=`e9bb19f5…`、容器 `MARKET_*`=0、`RUNTIME_IDENTITY_MODE` 未设；与 §2 不一致视为并发变更 → 停
- [ ] **S7** healthz=200、无迁移锁、磁盘 ≥512 MiB、备份成功且 dump 可读（magic `PGDMP`/TOC）、脚本 sha=`89f1890f…`（或经确认的版本）
- [ ] **S8** 操作人/见证人/回滚责任人到位，AP-2 授权在手（`--confirm` 不替代授权）

### 6.2 apply / verify（15:05–15:15）

- [ ] **S9** apply SQL 失败 → 事务回滚、表不变、保留输出、exit 4；重跑 preflight 后再定
- [ ] **S10** apply 成功但 verify 失败（行/隔离/运行时/`.env.prod`/迁移/healthz）→ **不自动回滚**，保留现场，AP-4 批准后删行
- [ ] **S11** 运行时检查不可用 → 视为 verify 失败；不得声称“仅 tenant-a 生效”（F-1 已修复，仍须确认两条 `D3_RUNTIME` 输出）
- [ ] **S12** 出现非预期 403 增长/5xx/认证异常 → 停；相关则 AP-4 回滚
- [ ] **S13** 窗口超时/人员不齐/状态不确定 → 停；已写库则按 §5.7 留证处理

### 6.3 关窗

- [ ] **S14** 验证通过 → **STOP**：不进 C1、不开 `MARKET_*`、不做四眼窗口、不执行 AP-5；提交 AP-3
- [ ] **S15** 验证未通过/已回滚 → **STOP**：不重试 apply；由 AP-2/AP-4 重新评审后另开窗口

---

## 7. 30 分钟窗口时序（建议）

| 时间（+08） | 动作 | 产出 |
|---|---|---|
| 14:55 | 双人在线；记录窗口 ID/操作人/见证人；注入 `EAAGP_SUDO_PW` | 工单记录 |
| 15:00 | §5.2 步骤 1 preflight | `.tmp\d3-ap2-preflight-20261203.log`，必须 `READY_TO_APPLY` |
| 15:03 | §5.2 步骤 2 dry-run 计划 | `.tmp\d3-ap2-plan-20261203.log`（备份/证据路径、SQL） |
| 15:05 | §5.2 步骤 3 `--apply`（内部：preflight→全库 pg_dump→表 dump→事务写入→verify） | `.tmp\d3-ap2-apply-20261203.log`；`APPLIED_AND_VERIFIED` |
| 15:10 | T1 + T2 + T5（脚本 verify 已含 T1 行/隔离/T2/env/迁移/healthz） | SQL 输出 + `D3_EVIDENCE_JSON` |
| 15:15 | 独立 `--mode verify` 复验 | `.tmp\d3-ap2-verify-20261203.log`，`VERIFIED` |
| 15:20 | T4 记录 + 证据归档（本地 `.tmp` → 服务器 `/opt/eaagp/evidence/d3-tenant-config/…`） | evidence.json / manifest |
| 15:25 | 关窗记录：`revision`、`updated_by`、`note`、`.env.prod` sha 前后、计数比对、T3 `NOT RUN` | 关窗记录 |
| 15:30 | **STOP**（S14），提交 AP-3 | — |

若失败：按 S9–S13 停；回滚用 §5.7，窗口 ID `D3-20261203-02`。

---

## 8. 证据位置与指纹

### 8.1 服务器（只读日志）

`/opt/eaagp/evidence/ap-2-preflight/`（2026-12-03 创建）：

| 文件 | 内容 | sha256 |
|---|---|---|
| `preflight-explicit.log` | §2 只读实测原始输出（114 行） | 见 `MANIFEST.txt` |
| `preflight-script-v1.0.1.log` | 官方脚本 preflight 全量输出 + `D3_EVIDENCE_JSON` | 见 `MANIFEST.txt` |
| `apply-dryrun-plan.log` | `--mode apply` dry-run 计划（无写入） | 见 `MANIFEST.txt` |
| `preflight-check.sh` | 本文件 §2 的只读检查脚本（可复跑） | 见 `MANIFEST.txt` |
| `post-preflight-recheck.log` | 预检结束后复核：`tenant_config` 仍 0、env/镜像/计数/healthz 未变 → `NO_WRITE_OBSERVED` | 见 `MANIFEST.txt` |
| `ap-2-preflight-20261203.md` | 本报告副本 | 见 `MANIFEST.txt` |
| `MANIFEST.txt` | 生成时间、主机、逐文件 sha256、边界声明 | — |

### 8.2 仓库

- 本文件 `docs/ops/ap-2-preflight-20261203.md`
- 脚本修复 `deploy/d3-apply-tenant-config.sh`（v1.0.1）
- AP-2 申请更新：[`ap-2-tenant-subscription-application.md`](./ap-2-tenant-subscription-application.md) §1.2（脚本 sha/版本）

### 8.3 操作端（本地 `.tmp/`，不入库）

`d3-ap2-preflight-20261203.log`、`d3-ap2-plan-20261203.log`、`d3-ap2-apply-20261203.log`、`d3-ap2-verify-20261203.log`（窗口内生成）。

---

## 9. 未执行项（NOT RUN，如实保留）

| 项 | 原因 |
|---|---|
| `--mode apply --apply`（正式写库） | 未到 15:00 窗口 |
| `--mode verify` / `--mode rollback --apply` | 无行可验/可回滚；按计划窗口内执行 |
| T3 HTTP 403 探针 | 夹具不足：tenant-a ACTIVE Grant=0；不得造数 |
| T4 拒绝审计查询 | 随 T3 `NOT RUN`；T4 以配置元数据 + 脚本证据替代（§5.6） |
| 任何 Grant/Subscription/Session/审批/Listing 写入 | 超出 AP-2 范围 |
| C1 enforce / `MARKET_*` 开关 / 部署 / 迁移 / 重启 | 超出 AP-2 范围，另立授权 |

---

## 10. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-03 | 首版：AP-2 窗口前只读 preflight（全部命中基线，`READY_TO_APPLY`）+ 执行包（参数/确认串、15:00 命令、T1/T2/T5、T4 口径、DELETE 回滚、S1–S15）；发现并修复脚本 v1.0.0 运行时探针 `/tmp` 缺陷（v1.0.1，sha `89f1890f…`）；服务器证据 `/opt/eaagp/evidence/ap-2-preflight/`；**未写库、未改 env、未重启** |
