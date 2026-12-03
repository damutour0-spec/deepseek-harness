# AP-2 执行证据：tenant-a 订阅门单行写入（`market.subscription.required=true`）

- 状态：**APPLIED / VERIFIED（脚本 `APPLIED_AND_VERIFIED`，exit 0）；T1 结构 / T2 / T5 PASS；T1 元数据子项 FAIL（`updated_by`/`note` 为空，脚本缺陷 F-3）；未回滚（需 AP-4）；T3 `NOT RUN`**
- 执行日期：2026-12-03（Asia/Shanghai）；实际窗口 **11:23–11:26 +08（03:23–03:26Z）**（Human 已批准 AP-2 并将原建议的 15:00 窗口提前至现在）
- 执行人：**刘国良（企业微信 userid `00002018`）**；工单指定复核人：**黄国庆（`00001509`）**
- 窗口 ID：**`D3-20261203-01`**；确认串：**`APPLY-TENANT-A`**
- 仓库基线：HEAD `6315c0b`；执行脚本 `deploy/d3-apply-tenant-config.sh` **v1.0.1**，sha256 **`89f1890f9b83178a88a0c36225f0b3a086a705a0489086f3976eb046436de4e3`**（操作端重算一致；包装器上传后远端 sha 比对一致，不一致会中止）
- 变更对象：`tenant_config` **一行** —— `tenant-a / market.subscription.required = true`（唯一写操作）
- 关联：[`ap-2-tenant-subscription-application.md`](./ap-2-tenant-subscription-application.md)（AP-2 权威设计）、[`ap-2-preflight-20261203.md`](./ap-2-preflight-20261203.md)（执行包）、[`d3-production-apply-runbook.md`](./d3-production-apply-runbook.md)、[`d3-change-package.md`](./d3-change-package.md)、[ADR-0022](../adr/0022-tenant-config-override.md)
- 服务器证据：`/opt/eaagp/evidence/ap-2-apply/`（日志 + MANIFEST）；备份：`/opt/eaagp/backups/d3-tenant-config/20261203T032415Z-D3-20261203-01/`

> **一句话：按批准范围写入 `tenant-a / market.subscription.required = true` 单行（`revision=1`、JSON boolean、`tenant_config` 0→1 行、无其他租户/键），领域解析 T2 = `tenant-a required=true source=tenant`、`default required=false source=global`，T5 业务计数逐项不变，`.env.prod` sha 不变、迁移仍 70、容器零重启。三条偏差必须知悉：① `--operator 刘国良` 被脚本只接受 ASCII 的校验拒绝（exit 2，未连网、未写库），改用其可验证的企业 userid `00002018`；② 脚本 v1.0.1 存在缺陷 **F-3**：`SQL_APPLY` 在参数解析前构造，`updated_by`/`note` 实际写成 `''` / `D3 acceptance window= operator=`（窗口/操作人只保留在 `evidence.json`/`manifest.txt`），按 AP-2 §4.1 属 T1 元数据不满足（S10 级审计偏差）；③ T3 HTTP 403 探针因 tenant-a `ACTIVE Grant=0` 仍 `NOT RUN`，T4 拒绝审计随之 `NOT RUN`。未回滚（无 AP-4 授权），等待 AP-3/AP-4 对元数据缺陷作处置决定。**

---

## 0. 结果摘要

| 项 | 期望（AP-2 §1/§4） | 实测 | 判定 |
|---|---|---|---|
| 脚本版本/sha | v1.0.1 / `89f1890f…` | **v1.0.1 / `89f1890f9b83…de4e3`**（本地=远端） | PASS |
| 窗口 ID / 确认串 | `D3-20261203-01` / `APPLY-TENANT-A` | 一致（脚本强制校验通过） | PASS |
| 写入语句 | 单事务 `INSERT … ON CONFLICT … RETURNING` | 单事务，返回 1 行 | PASS |
| `tenant_config` 行数 | 0 → **1** | **1** | PASS |
| 租户/键 | 仅 `tenant-a` / `market.subscription.required` | `total=1`、`other=0` | PASS |
| 值/类型 | JSON 布尔 `true` | `jsonb_typeof=boolean`、`value=true` | PASS |
| `revision` | 1 | **1** | PASS |
| `updated_at` | 窗口时间 | `2026-12-03 03:24:27.536905+00` | PASS |
| `updated_by` | 操作人标识 | **`''`（空串，非 NULL）** | **FAIL — F-3** |
| `note` | `D3 acceptance window=<id> operator=<op>` | **`D3 acceptance window= operator=`**（31 字符） | **FAIL — F-3** |
| T2 运行时解析 | tenant-a `true/tenant`；default `false/global` | **完全一致** | PASS |
| T5 计数 | 除 `tenant_config` 外逐项不变 | 19/0/72/17/33/34/1520/70 不变 | PASS |
| `.env.prod` | sha `044eb636…` / 46 行 | 前后一致 | PASS |
| `schema_migrations` | 70 | 70 | PASS |
| 容器 | 不重启 | `RestartCount=0`、`startedAt` 未变、镜像 `48684e18…` | PASS |
| healthz | 200 | 200 | PASS |
| T3 HTTP 403 | 条件执行 | **`NOT RUN`**（ACTIVE Grant=0） | NOT RUN |
| T4 拒绝审计 | 仅随 T3 | **`NOT RUN`**；审计证据=配置元数据（实际为空）+ 脚本证据 | 按实际记录 |
| 脚本 `--mode verify` | `VERIFIED`、exit 0 | **`VERIFIED`、exit 0、failCount=0 / warnCount=0** | PASS |

---

## 1. 边界（做了什么 / 没做什么）

### 1.1 已执行（全部为 AP-2 范围内）

| # | 动作 | 时间（UTC） | 结果 |
|---|---|---|---|
| 1 | 本地校验脚本 sha、窗口/确认串；`--operator 刘国良` 可用性验证 | 03:23:58 | 非 ASCII 被拒（exit 2，未连网/未写库，见 F-2） |
| 2 | 官方 preflight（只读） | 03:23:04 | `READY_TO_APPLY`，20 PASS，fail 0 / warn 0 |
| 3 | apply dry-run 计划（无 `--apply`） | 03:23:18 | 打印备份/证据路径与 SQL，零写入 |
| 4 | 窗口前基线（T5 前值 + env/容器指纹） | 03:23:37 | 与 AP-2 §2.1 一致 |
| 5 | 单事务 apply（含全库/表级备份 + 立即 verify） | 03:24:15 → 03:24:27 | `APPLIED_AND_VERIFIED`，`D3_APPLY_OK`，exit 0 |
| 6 | 独立 `--mode verify`（只读） | 03:24:38 | `VERIFIED`，exit 0 |
| 7 | 独立 T1/T5 SQL、T2 手工探针（只读） | 03:24:56–03:25:46 | 见 §6 |
| 8 | T4 实际元数据与审计窗口核查（只读） | 03:26 | 见 §7 |

### 1.2 明确未做（NOT RUN / 未变更）

| 项 | 状态 |
|---|---|
| `.env.prod` / compose / 容器 env / Secret | **未改**（sha 前后一致；未打印内容） |
| `MARKET_*` / `MARKET_SUBSCRIPTION_REQUIRED` / `RUNTIME_IDENTITY_MODE` | **未开/未设**（容器内仍 UNSET） |
| 迁移 / `schema_migrations` | **未跑/未改**（70 不变） |
| 部署 / 重建 / 重启 | **未做**（`RestartCount=0`、`startedAt` 未变） |
| C1 enforce / 准入 / RIT | **未做** |
| Grant / Subscription / Session / 审批 / Listing | **未写**（计数逐项不变；无 `mkt.session.create`） |
| 四眼窗口 / Listing 审核 / Application 提交 | **未做** |
| `DROP` / `ALTER` / 其他表写入 | **未做** |
| T3 HTTP `POST /api/v1/market/sessions` 403 探针 | **NOT RUN**（无合法夹具） |
| 回滚 | **未触发**（见 §9 的处置建议） |

### 1.3 临时文件（诚实披露）

- 包装器每次运行把本地 `.sh` 上传到治理主机 `/tmp/eaagp-d3-apply-<ts>-<pid>.sh`，运行后删除；本地/远端 sha 逐次比对。
- 脚本运行时探针落在容器 `/app/.d3-runtime-check-<pid>.mjs`，执行后删除。
- 本次独立 T2 探针：本地 `.tmp/d3-rt-probe.mjs` → 主机 `/tmp/d3-rt-probe.mjs` → 容器 `/app/.d3-rt-probe.mjs`，执行后三处均删除（已复核容器与主机均不存在）。
- 以上均为临时文件，不是数据库/配置/服务状态写入，容器重启即消失。

---

## 2. 执行参数与授权

| 参数 | 实际值 | 说明 |
|---|---|---|
| 主机 / 用户 / 密钥 | `10.0.6.185` / `cocomao` / `~/.ssh/eaagp_deploy` | 治理主机 `EAAGP` |
| 容器 / DB | `deploy-governance-1`、`deploy-postgres-1`；`mfg_governance` / `mfg` | 与 preflight 一致 |
| `--mode` | `preflight` → `apply`（dry-run）→ `apply --apply` → `verify` | 唯一写操作只在第 3 步 |
| `--window-id` | `D3-20261203-01` | 回滚窗口预留 `D3-20261203-02` |
| `--operator` | **`00002018`**（≠ 工单字面 `刘国良`，见 F-2） | `00002018` 为刘国良生产 userid（`users` 表 active、tenant-a、admin + mkt-grant-approver） |
| `--confirm` | `APPLY-TENANT-A` | 逐字符精确匹配；仅防误触，不替代授权 |
| sudo 口令 | 仅 `EAAGP_SUDO_PW` 环境变量 | 不落盘、不入仓库、命令用后清除 |
| 执行时间 | 2026-12-03 03:23–03:26Z / 11:23–11:26 +08 | Human 已批准提前执行 |

> 说明：`00002018` 与 `刘国良` 的对应关系有既有生产证据（[`four-eye-sso-readiness.md`](./four-eye-sso-readiness.md) §`00002018`、[`post-p1-open-items.md`](./post-p1-open-items.md) 四眼身份表）。本证据**不包含**复核人黄国庆的本人签署：其复核需在关窗前独立完成（见 §12）。

---

## 3. 窗口前基线（03:23Z）

### 3.1 preflight（脚本 v1.0.1，只读）

```
== D3 preflight (read-only) @ 2026-12-03T03:23:04Z ==
[PASS] docker / postgres_container / governance_container
[PASS] v64_migration / tenant_config_table / tenant_config_shape / deployed_code
[PASS] global_env / env_file_gate / tenant_exists / control_tenant_exists
[PASS] overrides (table empty 0 rows) / active_grants_without_sub / migration_lock
[PASS] disk_free (171859 MiB) / env_fingerprint / schema_migrations (70)
[PASS] healthz 200
[PASS] runtime_tenant_a: required=false source=global global=false
[PASS] runtime_control: required=false source=global global=false
== preflight status: READY_TO_APPLY ==   failCount=0  warnCount=0
```

### 3.2 dry-run 计划（无 `--apply`，零写入）

```
== DRY-RUN: apply plan (no writes performed) ==
   target: tenant-a / market.subscription.required = true
   backup: /opt/eaagp/backups/d3-tenant-config/20261203T032318Z-D3-20261203-01 (full pg_dump=1)
   evidence: /opt/eaagp/evidence/d3-tenant-config/20261203T032318Z-D3-20261203-01
   SQL: INSERT … ON CONFLICT … DO UPDATE … RETURNING …
   then: verify DB + runtime resolution (tenant-a true/tenant, default false/global)
   no .env.prod / compose / service restart changes
```

> 该计划中 `updated_by`/`note` 已显示为空串 —— 当时被解释为「dry-run 未指定操作人」；事后证明是脚本缺陷 F-3（即使传了 `--operator` 也不会写入）。

### 3.3 基线计数与指纹（T5 前值）

| 指标 | 前值 |
|---|---|
| `market_grant` | 19 |
| `market_subscription` | 0 |
| `market_session` | 72 |
| `market_listing` | 17 |
| `approvals` | 33 |
| `approval_decisions` | 34 |
| `authz_log` | 1520 |
| `tenant_config` | **0** |
| `schema_migrations` | 70 |
| `tenant-a` ACTIVE Grant | 0 |
| `tenants` | 2（`default`、`tenant-a` 均 active） |
| `.env.prod` | `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2` / 46 行 / `MARKET_*`=0 |
| compose | `e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38` |
| 镜像 / 容器 | `sha256:48684e18…bf51`；`RestartCount=0`，started `2026-12-02T05:59:46.118Z` |
| 容器 gate | `MARKET_SUBSCRIPTION_REQUIRED`/`RUNTIME_IDENTITY_MODE`=UNSET，`AUTH_DISABLED=false` |
| healthz | 200 |

---

## 4. 备份（apply 内前置，B1 复用/新快照）

备份目录：`/opt/eaagp/backups/d3-tenant-config/20261203T032415Z-D3-20261203-01/`（root:root 700）

| 文件 | 内容 / 指纹 |
|---|---|
| `manifest.txt` | 窗口 `D3-20261203-01`、operator `00002018`、`tenant_config_rows_before=0`、`tenant_a_row_before=`、env/compose/image/迁移指纹 |
| `tenant_config.before.sql` | 表级 `--data-only --inserts` 快照；sha256 `5609e2ce7b071af91c02f83dcdff8a6a47b1b319d94bdf45e9638713b85fdea6` |
| `mfg_governance.dump` | 全库 `pg_dump -Fc`；**10,864,694 B**；sha256 `12c2b0699f7ecf952bcba7b534264da5f6be501e416428b93ecbd6e99986a68a`；magic `PGDMP` 校验通过 |
| `full_dump.toc` | `pg_restore -l` 输出；**987 行**（TOC 可读，`toc.err` 空） |

> 备份在事务写入**之前**完成；全库 dump 大小/魔数/TOC 三项检查均通过后才进入写库。备份内容为变更前状态（`tenant_config` 0 行）。

---

## 5. 单事务写入

执行命令（PowerShell，操作端；口令仅环境变量）：

```powershell
$env:EAAGP_SUDO_PW = '<vault-injected>'
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode apply --apply `
  --window-id D3-20261203-01 --operator 00002018 --confirm APPLY-TENANT-A `
  --out .tmp\d3-ap2-apply-20261203.log
```

实际单事务 SQL（脚本内唯一写语句）：

```sql
BEGIN;
INSERT INTO tenant_config (tenant_id, config_key, value, updated_by, note)
VALUES ('tenant-a', 'market.subscription.required', 'true'::jsonb, '', 'D3 acceptance window= operator=')
ON CONFLICT (tenant_id, config_key) DO UPDATE SET …
RETURNING tenant_id, config_key, value, revision, updated_at;
COMMIT;
```

> 上句中的 `''` 与 `window= operator=` **不是手工改写**，而是脚本 v1.0.1 在参数解析前构造 `SQL_APPLY` 的结果（F-3）；写入值与目标键正确，元数据为空。

写入结果（`RETURNING`，服务端时间）：

```
tenant-a|market.subscription.required|true|1|2026-12-03 03:24:27.536905+00
```

脚本随后立即 verify：`verify_row` / `verify_isolation` / `verify_env` / `verify_healthz` / `verify_migrations` / `verify_runtime_tenant_a` / `verify_runtime_control` **7/7 PASS**，状态 `APPLIED_AND_VERIFIED`，`D3_APPLY_OK`，exit 0。

---

## 6. 写后验证 T1 / T2 / T5（独立于脚本 verify 复跑）

### 6.1 T1 —— DB 只读断言（03:24:56Z）

```
tenant-a|market.subscription.required|true|1|2026-12-03 03:24:27.536905+00||D3 acceptance window= operator=
jsonb_typeof=boolean | value=true
total=1 | other=0
```

| 子项 | 期望 | 实测 | 判定 |
|---|---|---|---|
| 行数 | 1 | 1 | PASS |
| 仅 tenant-a / 唯一键 | other=0 | other=0 | PASS |
| 类型/值 | boolean true | boolean true | PASS |
| `revision` | 1 | 1 | PASS |
| `updated_by` / `note` | 操作人 / 含窗口 | `''` / `D3 acceptance window= operator=` | **FAIL（F-3）** |
| 是否 NULL | — | `updated_by` 为空串（`length=0`），非 NULL；`note` 31 字符 | 如实记录 |

**口径说明**：按本次工单的 T1 定义（「1 行、boolean、无其他租户」）为 **PASS**；按 AP-2 §4.1 的完整 T1（含 `updated_by`/`note` 与窗口一致）为 **不满足 → S10 级审计偏差**。两条口径同时保留，不相互覆盖。

### 6.2 T2 —— 领域解析（独立手工探针，03:25Z）

在治理容器内只读调用已部署的 `resolveSubscriptionRequired`（探针落 `/app`，执行后删除）：

```
D3_RUNTIME tenant-a required=true  source=tenant global=false ignored=null
D3_RUNTIME default  required=false source=global global=false ignored=null
probe_rc=0
```

判定：tenant-a `true/tenant`、default `false/global` —— **PASS**。脚本 `verify` 的两条 `D3_RUNTIME` 与 `--mode verify` 复验输出逐字一致。这是「仅 tenant-a 生效」的代码级证据（同一函数即 Session 检查点使用的解析器）。

### 6.3 T5 —— 计数与无副作用（03:24:56Z）

| 表 | 前值 | 后值 | 断言 |
|---|---:|---:|---|
| `market_grant` | 19 | 19 | 不变 |
| `market_subscription` | 0 | 0 | 不变 |
| `market_session` | 72 | 72 | 不变 |
| `market_listing` | 17 | 17 | 不变 |
| `approvals` | 33 | 33 | 不变 |
| `approval_decisions` | 34 | 34 | 不变 |
| `authz_log` | 1520 | 1520 | 不变 |
| `tenant_config` | 0 | **1** | 唯一预期变化 |
| `schema_migrations` | 70 | 70 | 不变 |

其他：`tenant-a` ACTIVE Grant 仍 0；`.env.prod` sha 前后一致（46 行）；compose sha 一致；`RestartCount=0`、`startedAt` 未变、镜像 digest 未变；healthz 200；`MARKET_*` 仍 UNSET。**由 AP-2 产生的新 ACTIVE Grant/Subscription/Session/审批/Listing = 0**。

apply 后复核（`03:28:51Z`）：行仍为 `tenant-a|true|1`、`other=0`、`tenant_config=1`、`market_grant=19`、`market_session=72`、`market_subscription=0`、`schema_migrations=70`、`.env.prod` `044eb636…`/46 行、`restarts=0`/`startedAt` 未变、healthz 200、容器内探针临时文件 `absent` → **`NO_DRIFT_OBSERVED`**（`post-recheck.log`）。

---

## 7. T3 / T4 —— 按实际

### 7.1 T3（HTTP `POST /api/v1/market/sessions` 403 探针）= NOT RUN

- 原因：tenant-a 当前 **ACTIVE Grant = 0**（19 条 Grant 全 `REVOKED`），生产 HTTP 层无法在无合法夹具的情况下到达订阅门；**不得**为观测 403 造 Grant/Subscription/审批/JWT。
- 因此不宣称「HTTP 拒绝已验证」；等价行为由真实 PostgreSQL 集成测试 `D3-AC2` 与 T2 解析器证据兜底（沿用 AP-2 §4.3/§4.6 口径）。

### 7.2 T4（审计）= 以「变更本身 + 脚本证据」为证据；拒绝审计随 T3 `NOT RUN`

| 证据 | 实际内容 |
|---|---|
| `tenant_config` 行元数据 | `revision=1`、`updated_at=2026-12-03 03:24:27.536905+00`、`updated_by=''`、`note='D3 acceptance window= operator='` —— **实际为空，不补写、不美化** |
| 脚本 `evidence.json` | `windowId=D3-20261203-01`、`operator=00002018`、`status=APPLIED_AND_VERIFIED`、`applySqlOutput`、`runtimeCheckAfter`、`envProdSha256*`、`schemaMigrationsTotalAfter`、备份路径与 sha |
| `manifest.txt` | `window_id`、`operator`、`tenant_config_rows_before=0`、dump sha/TOC |
| 拒绝决策 | **NOT RUN**（无 T3）；未写 `authorization_decisions`，未声称审计表记录 `configSource` |

补充观察（非 AP-2 产生）：窗口内 `authorization_decisions` 有一条既有的 **15 秒周期后台探针**写入 `mkt.session.read / DENY / NO_ROLE_ASSIGNMENT / tenant-a`（03:20–03:26 共 8 条，03:24:52 亦为其中一条）；窗口内 `mkt.session.create` = 0、新 Session = 0。该后台探针与 AP-2 无关，不改变 T5 断言（T5 不含该表，`authz_log` 保持 1520）。

---

## 8. 偏差与发现（必须知悉）

### F-2（执行参数）：`--operator 刘国良` 被脚本 ASCII 白名单拒绝

- 事实：包装器与 `.sh` 均只接受 `[A-Za-z0-9._@-]`（`validate_token`）。实测 `--operator 刘国良` → `ERROR: --operator has unsupported characters`，**exit 2，在本地参数解析阶段中止，未发起 SSH、未连库、未写库**（`.tmp/d3-ap2-operator-ascii-constraint.log`）。
- 处置：改用刘国良的可验证企业 userid **`00002018`**（生产 `users` 表 active；四眼文档同一标识）。姓名↔ID 映射记录于本文件与工单；未使用拼音等无法核验的标识。
- 影响：仅影响 `evidence.json`/`manifest.txt` 中的 `operator` 字段（`00002018`）。**由于 F-3，该值最终并未写入 DB**；DB 的 `updated_by` 为空串，故本偏差不改变行的审计值，只影响证据链的「预期 vs 实际」记录。

### F-3（阻断级脚本缺陷，v1.0.1）：`updated_by` / `note` 永远写成空

- 现象：写入行 `updated_by=''`、`note='D3 acceptance window= operator='`；而脚本头部日志为 `== APPLY window=D3-20261203-01 operator=00002018 ==`、`evidence.json`/`manifest.txt` 均含正确窗口/操作人。
- 根因：`SQL_APPLY` 在 **第 475 行（参数解析之前）** 用当时的 `$OPERATOR`/`$WINDOW_ID`（第 65–66 行默认空串）拼好；参数 `--window-id/--operator` 到 **第 843 行** 才解析。因此无论是否传参，SQL 字面量恒为 `''` 与 `window= operator=`。dry-run 计划里同一空值即是该缺陷的早期信号（preflight 文档曾误解释为「未指定操作人」）。
- 影响：配置语义/值/隔离/`revision` 均正确，**不影响 tenant-a 门是否生效**；但 AP-2 §4.1 要求的 DB 内审计元数据缺失，按 §4.6 属 T1 元数据不满足（S10 级）。`RETURNING` 未包含 `updated_by`/`note`，脚本自身 verify 无法发现该缺陷。
- 不在本窗口修脚本：修改 `.sh` 会改变已批准的 sha `89f1890f…`，属执行工件变更，需另行批准；按 S13「状态不确定 → 停」，本窗口不做脚本热修。
- 建议（供 AP-3/AP-4/后续窗口）：v1.0.2 把 `SQL_APPLY`/`SQL_ROLLBACK` 改为参数解析后构造（或函数内构造），并在 `RETURNING` 中加入 `updated_by, note`、在 verify 中断言二者；另需评估是否接受本次空元数据，或回滚后以修复版重新写入。

---

## 9. 停止点复核（S1–S15）

| 停止点 | 结论 |
|---|---|
| S1 preflight 非 BLOCKED | 通过：`READY_TO_APPLY`，20 PASS / 0 FAIL / 0 WARN |
| S2 `tenant_config` 仍 0 行 | 通过（写前 0 行；写后 1 行且为本次唯一行） |
| S3 无其他租户/键覆盖 | 通过（`other=0`） |
| S4 全局 gate 未开 | 通过（容器 UNSET、`.env.prod` 无键） |
| S5 tenant-a ACTIVE Grant=0 | 通过（0） |
| S6 env/compose/容器指纹一致 | 通过（`044eb636…` / `e9bb19f5…` / `MARKET_*`=0 / `RUNTIME_IDENTITY_MODE` UNSET） |
| S7 healthz/迁移锁/磁盘/备份/sha | 通过（200、无锁、171,859 MiB、备份三项校验通过、sha 一致） |
| S8 人员/授权到位 | **部分**：执行人在线；复核人由工单指定但未在本证据内签署；AP-2 授权在手 |
| S9 apply SQL 失败 | 未触发（成功返回 1 行） |
| S10 写后验证失败 | **触发（元数据子项）**：未自动回滚，保留现场，待 AP-4/AP-3 处置 |
| S11 运行时检查不可用 | 未触发（两条 `D3_RUNTIME` 均 PASS） |
| S12 非预期 403/5xx/认证异常 | 未观察到（healthz 200；无 `mkt.session.create`；后台探针为既有行为） |
| S13 超时/人员不齐/状态不确定 | 本窗口因 F-3 进入「状态不确定 → 停」，未做脚本热修/未重试 |
| S14 验证通过 → STOP | **未进入**（S10 未关闭前不得关窗、不得进 C1/四眼/AP-5） |
| S15 验证未通过/已回滚 → STOP | 按 S10 处理：不重试 apply；由 AP-2/AP-4 重新评审 |

---

## 10. 回滚（未触发，命令与 revision 记录备用）

- 触发条件：AP-4 批准「因元数据缺陷不接受本行」或业务异常。
- 首选命令（脚本，先表级快照再删）：

```powershell
$env:EAAGP_SUDO_PW = '<vault-injected>'
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode rollback --apply `
  --window-id D3-20261203-02 --operator 00002018 --confirm ROLLBACK-TENANT-A `
  --out .tmp\d3-ap2-rollback-20261203.log
```

- 等价 SQL（仅 AP-4 + 双人时）：`BEGIN; DELETE … WHERE tenant_id='tenant-a' AND config_key='market.subscription.required' RETURNING …; COMMIT;`
- 当前行 `revision=1`；删除后 `tenant_config` 归 0，再次 apply 从 `revision=1` 重新开始（DB 不保留历史，删除值须入证据）。
- **本次未执行回滚**：配置值/隔离/运行时均正确，缺的是审计元数据；在 AP-4 明确前不回滚（AP-2 §7.3 硬约束 3）。

---

## 11. 证据位置与指纹

### 11.1 服务器 `/opt/eaagp/evidence/ap-2-apply/`

| 文件 | 内容 |
|---|---|
| `00-MANIFEST.txt` | 生成时间、主机、窗口、操作人、逐文件 sha256、边界声明 |
| `preflight.log` | 官方 preflight（`READY_TO_APPLY`，03:23:04Z） |
| `apply-dryrun-plan.log` | dry-run 计划（零写入，03:23:18Z） |
| `baseline-t5-before.log` | 窗口前计数/指纹（03:23:37Z） |
| `apply.log` | 单事务 apply 全量输出 + `D3_EVIDENCE_JSON`（`APPLIED_AND_VERIFIED`） |
| `verify.log` | 独立 `--mode verify`（`VERIFIED`） |
| `t1-t5-after.log` | 独立 T1/T5 SQL（03:24:56Z） |
| `t2-runtime-probe.log` | 独立 T2 解析探针输出 |
| `t4-audit-window.log` | `authorization_decisions` 窗口核查 |
| `metadata-confirm.log` | `updated_by` 空串/`note` 精确值确认 |
| `backup-manifest.txt` | 备份 manifest 副本 |
| `script-evidence.json` | 脚本 `evidence.json` 副本（含窗口/操作人） |
| `operator-ascii-constraint.log` | F-2 复现（exit 2，零写入） |
| `post-recheck.log` | apply 后复核（`NO_DRIFT_OBSERVED`，03:28:51Z） |
| `ap-2-execution-evidence.md` | 本文件副本 |

### 11.2 备份 / 脚本证据

- `/opt/eaagp/backups/d3-tenant-config/20261203T032415Z-D3-20261203-01/`（manifest、表 dump、全库 dump、TOC）
- `/opt/eaagp/evidence/d3-tenant-config/20261203T032415Z-D3-20261203-01/evidence.json`

### 11.3 操作端（本地 `.tmp/`，不入库）

`d3-ap2-preflight-20261203.log`、`d3-ap2-plan-20261203.log`、`d3-ap2-baseline-20261203.log`、`d3-ap2-apply-20261203.log`、`d3-ap2-verify-20261203.log`、`d3-ap2-t1t5-20261203.log`、`d3-ap2-t2-20261203.log`、`d3-ap2-t4-20261203.log`、`d3-ap2-metadata-20261203.log`、`d3-ap2-operator-ascii-constraint.log`。

---

## 12. 结论与后续（STOP）

- **AP-2 的语义目标已达成并验证**：`tenant-a / market.subscription.required = true` 单行（`revision=1`、boolean），T2 证明仅 tenant-a 生效、`default` 仍 `false/global`；除 `tenant_config` 0→1 外无业务表变化；env/compose/镜像/容器零变更、零重启。
- **不能据此宣布 AP-2 完整 PASS**：T1 元数据子项（`updated_by`/`note`）为空，根因脚本 F-3；按 AP-2 §4.1/§4.6 属 S10，需 **AP-4/AP-3 明确处置**：
  1. 接受现状（审计追溯依赖 `evidence.json`/`manifest.txt`，DB 行元数据为空）；或
  2. AP-4 批准回滚（`D3-20261203-02`，记录删除行 `revision=1`），修复脚本（v1.0.2，sha 变更需新授权）后另开窗口重写。
- **不进入**：C1 enforce、`MARKET_*` 开关、四眼窗口、AP-5、任何 Grant/Subscription/Session/审批/Listing 写入。
- **待办**：复核人黄国庆独立复核本证据并签署；Manager 同步 AP-2 申请/Post-P1 开放项状态为「已执行，T1 元数据缺陷待处置」；AP-3 仅在 S10 关闭后关窗。

---

## 13. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-03 | 首版：AP-2 生产执行证据（`tenant_config` 单行 `tenant-a / market.subscription.required=true`，`revision=1`，`APPLIED_AND_VERIFIED`）；T1 结构/T2/T5 PASS；T3/T4 `NOT RUN`；记录 F-2（操作人 ASCII 限制，改用 `00002018`）与 F-3（脚本 v1.0.1 `SQL_APPLY` 参数解析前构造导致 `updated_by`/`note` 为空，S10 级）；未回滚、未改 env/脚本、未重启、未做 C1/四眼 |
