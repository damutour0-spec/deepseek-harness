# AP-2 执行证据：tenant-a 订阅门单行写入（`market.subscription.required=true`）

- 状态：**AP-2 窗口（`D3-20261203-01`）`APPLIED / VERIFIED`；T1 结构 / T2 / T5 PASS；T1 元数据子项 FAIL（F-3）→ AP-4 处置（§14，2026-12-03）：已回滚（`D3-20261203-02`，删除行 `revision=1`）并以脚本 v1.0.2 重写（`D3-20261203-03`）——最终行 `revision=1`、`updated_by=00002018`、`note` 含窗口/操作人，T1（含元数据）/T2/T5 PASS；T3 `NOT RUN`；T4 按实际。最终状态以 §14 为准**
- 执行日期：2026-12-03（Asia/Shanghai）；实际窗口 **11:23–11:26 +08（03:23–03:26Z）**（Human 已批准 AP-2 并将原建议的 15:00 窗口提前至现在）
- 执行人：**刘国良（企业微信 userid `00002018`）**；工单指定复核人：**黄国庆（`00001509`）**
- 窗口 ID：**`D3-20261203-01`**；确认串：**`APPLY-TENANT-A`**
- 仓库基线：HEAD `6315c0b`；执行脚本 `deploy/d3-apply-tenant-config.sh` **v1.0.1**，sha256 **`89f1890f9b83178a88a0c36225f0b3a086a705a0489086f3976eb046436de4e3`**（操作端重算一致；包装器上传后远端 sha 比对一致，不一致会中止）
- 变更对象：`tenant_config` **一行** —— `tenant-a / market.subscription.required = true`（唯一写操作）
- 关联：[`ap-2-tenant-subscription-application.md`](./ap-2-tenant-subscription-application.md)（AP-2 权威设计）、[`ap-2-preflight-20261203.md`](./ap-2-preflight-20261203.md)（执行包）、[`d3-production-apply-runbook.md`](./d3-production-apply-runbook.md)、[`d3-change-package.md`](./d3-change-package.md)、[ADR-0022](../adr/0022-tenant-config-override.md)
- 服务器证据：`/opt/eaagp/evidence/ap-2-apply/`（日志 + MANIFEST）；备份：`/opt/eaagp/backups/d3-tenant-config/20261203T032415Z-D3-20261203-01/`

> **一句话：按批准范围写入 `tenant-a / market.subscription.required = true` 单行（`revision=1`、JSON boolean、`tenant_config` 0→1 行、无其他租户/键），领域解析 T2 = `tenant-a required=true source=tenant`、`default required=false source=global`，T5 业务计数逐项不变，`.env.prod` sha 不变、迁移仍 70、容器零重启。三条偏差必须知悉：① `--operator 刘国良` 被脚本只接受 ASCII 的校验拒绝（exit 2，未连网、未写库），改用其可验证的企业 userid `00002018`；② 脚本 v1.0.1 存在缺陷 **F-3**：`SQL_APPLY` 在参数解析前构造，`updated_by`/`note` 实际写成 `''` / `D3 acceptance window= operator=`（窗口/操作人只保留在 `evidence.json`/`manifest.txt`），按 AP-2 §4.1 属 T1 元数据不满足（S10 级审计偏差）；③ T3 HTTP 403 探针因 tenant-a `ACTIVE Grant=0` 仍 `NOT RUN`，T4 拒绝审计随之 `NOT RUN`。未回滚（无 AP-4 授权），等待 AP-3/AP-4 对元数据缺陷作处置决定。④ **AP-4 已于同日按批准执行**：回滚删除该行（`revision=1`，`D3-20261203-02`），以修复版脚本 **v1.0.2（sha256 `c01b85df…`）** 重写（`D3-20261203-03`），新行 `revision=1`、`updated_by=00002018`、`note=D3 acceptance window=D3-20261203-03 operator=00002018`，T1 元数据子项转 PASS（详见 §14）。**

---

## 0. 结果摘要

> 口径：§0–§12 为 AP-2 窗口（`D3-20261203-01`）的历史记录，保留「预期 vs 实际」与 F-2/F-3 原貌；AP-4 的回滚、脚本 v1.0.2 修复与重写见 **§14**；Human 最终确认与 O-1 证据目录加固见 **§15**。最终状态以 §14/§15 与本文件头为准。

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
| 2026-12-03 | **Human 确认段（§15，追加）**：Human 确认 AP-2 终态（`D3-20261203-03`）→ **`CLOSED (DB/domain verified; T3/T4 NOT RUN)`**，记录确认范围/排除项；O-1 由 Ops 将服务器证据目录 `777` → **`750 root:root`**，加固前后 `sha256sum -c 00-MANIFEST.txt` 结果一致、34 条目 `mode·属主·字节·mtime` 零差异、文件内容零改动（详见 §15 与 [`sec-qa-ap-2-signoff.md`](sec-qa-ap-2-signoff.md) §六） |
| 2026-12-03 | **AP-4 段（§14）**：脚本 v1.0.2（`c01b85df…`，修复 F-3 + `RETURNING updated_by,note` + `verify_metadata` + `--print-sql`）离线自检 10/10 PASS；回滚 `D3-20261203-02`（`DELETE … RETURNING` 记录删除行 `revision=1`，`tenant_config` 归 0）；重写 `D3-20261203-03`（`revision=1`、`updated_by=00002018`、`note` 含窗口）；T1（含元数据）/T2/T5 PASS；T3 `NOT RUN`；T4 按实际；未改 env/compose/容器/迁移、未重启、未做 C1/四眼/Grant/Subscription/Session/审批/Listing |

---

## 14. AP-4 处置：回滚 + 脚本 v1.0.2 + 重写（2026-12-03）

- 决定/授权：Human 选择 **B** —— 批准 AP-4 回滚、修复脚本 v1.0.2 后重写；执行人 **刘国良 `00002018`**；工单指定复核人 **黄国庆 `00001509`**（本人独立复核/签署仍待补，见 §14.8 R-3）
- 时间：**11:38–11:43 +08（03:38–03:43Z）**；三个窗口：只读确认 → `D3-20261203-02` 回滚 → `D3-20261203-03` 重写
- 仓库基线：HEAD `5fa6e38`；唯一代码变更 `deploy/d3-apply-tenant-config.sh`：v1.0.1 `89f1890f…` → **v1.0.2 `c01b85df51ce9672ab9dc01368473c3bf81e3e527bfac1f38092dc31aa66eca0`**（41,729 B）；包装器 `.mjs` **未改**
- 结果：**回滚 `ROLLED_BACK`（删除行 `revision=1`）→ `tenant_config` 0 行 → v1.0.2 重写 `APPLIED_AND_VERIFIED`（`revision=1`、`updated_by=00002018`、`note=D3 acceptance window=D3-20261203-03 operator=00002018`）；T1（含元数据）/T2/T5 PASS；T3 `NOT RUN`；T4 按实际**

### 14.1 边界

| 已执行（全部 AP-4 范围内） | 未执行（NOT RUN / 未变更） |
|---|---|
| 只读 T0 确认；v1.0.2 修复 + 离线自检；rollback dry-run/apply；apply dry-run/apply；独立 T1/T2/T4/T5；服务器证据归档 | `.env.prod` / compose / 容器 env；迁移；部署/重建/重启；C1 / 四眼 / 准入；Grant / Subscription / Session / 审批 / Listing 写入；`DROP` / `ALTER` / 其他表写入；T3；**手工 SQL（全部经批准脚本）** |

### 14.2 回滚前只读确认（T0，03:38:14Z）

```
tenant-a|market.subscription.required|true|typeof=boolean|rev=1|2026-12-03 03:24:27.536905+00|updated_by=[](len=0)|note=[D3 acceptance window= operator=](len=31)
total=1  other=0
schema_migrations=70  env_prod_sha256=044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2 (46 lines)  compose_sha256=e9bb19f5583c917383da7fd0e7e904e8bb9b5c36acba3d8e3402494f1e9a6e38
image=sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51 started=2026-12-02T05:59:46.118353382Z restarts=0
MARKET_*=__UNSET__  RUNTIME_IDENTITY_MODE=__UNSET__  AUTH_DISABLED=false
healthz=200  tenant_a_active_grants=0
```

- 与 AP-2 写后状态一致；确认 F-3 元数据仍为空，未被后续动作改写。
- 既有备份快照 `/opt/eaagp/backups/d3-tenant-config/20261203T032415Z-D3-20261203-01/` 完整（root:root 700）：`mfg_governance.dump` **10,864,694 B** / sha256 `12c2b069…86a68a` / magic `PGDMP`；TOC **987 行**（`.err` 0 B）；`tenant_config.before.sql` sha256 `5609e2ce7b071af91c02f83dcdff8a6a47b1b319d94bdf45e9638713b85fdea6`；manifest sha256 `768b6e2c…e3c78c`。

### 14.3 脚本 v1.0.2 修复（F-3）

根因回顾：v1.0.1 的 `SQL_APPLY` / `SQL_ROLLBACK` 在**参数解析前**构造，`$OPERATOR` / `$WINDOW_ID` 恒为第 65–66 行的空串，故 `updated_by=''`、`note='D3 acceptance window= operator='`。

| # | 改动 | 说明 |
|---|---|---|
| 1 | `build_sql_statements()` | SQL 改为**参数解析校验之后**调用构造；删除模块级字面量 |
| 2 | `RETURNING` | apply 增加 `updated_by, note`；rollback 返回 `revision` + `updated_by, note` |
| 3 | `verify_metadata` | 写后与 `--mode verify` 断言：两字段非空且非 NULL、`updated_by == --operator`、`note` 含 `window=<id> operator=<op>`；未提供 `--window-id/--operator` 时判 **FAIL**（不静默跳过） |
| 4 | `--print-sql` | 新增**只读离线自检**（不连库、不 SSH、零写入）；拒绝与 `--apply` 同用（exit 2） |
| 5 | 版本记录/用法 | 增加 v1.0.2 版本记录；verify 示例带 `--window-id/--operator` |

- sha256 **`c01b85df51ce9672ab9dc01368473c3bf81e3e527bfac1f38092dc31aa66eca0`**（41,729 B，LF，无 BOM）；操作端重算 = 包装器上传后远端 `sha256sum` 一致（不一致包装器中止）。
- 离线自检（03:38:58Z，**10/10 PASS**）：`bash -n`；`--print-sql` exit 0；SQL 含 `'00002018'` 与 `window=D3-20261203-03 operator=00002018`；apply/rollback 两个 `RETURNING` 字段；`--print-sql + --apply` 被拒（exit 2）；错误确认串被拒（exit 2）；换窗口/操作人后 SQL 重建、无旧值残留。
- dry-run（零写入）：rollback `03:39:05Z`（展示当前行与 DELETE 计划）、apply `03:39:45Z`（`READY_TO_APPLY`，计划 SQL 已显示正确元数据）；两次均 `dryRun=true`。

### 14.4 AP-4 回滚（`D3-20261203-02`，03:39:14Z）

```powershell
$env:EAAGP_SUDO_PW = '<vault-injected>'
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode rollback --apply `
  --window-id D3-20261203-02 --operator 00002018 --confirm ROLLBACK-TENANT-A `
  --out .tmp\d3-ap4-rollback-20261203.log
```

- 回滚前置表级快照：`/opt/eaagp/backups/d3-tenant-config/20261203T033914Z-D3-20261203-02/`；`tenant_config.before.sql` sha256 `cefa8f6b5ad77be5146cb11292c9b57809ddf97b71748861edbedf03b8273510`（内含被删行原值）。
- `DELETE … RETURNING`（已记录）：
```
tenant-a|market.subscription.required|true|1||D3 acceptance window= operator=
```
→ **删除行 `revision=1`**；`updated_by` 空 / `note` 为 v1.0.1 原始值，如实记录、未改写。
- 脚本 verify **7/7 PASS**（行不存在、隔离、env、healthz、迁移、tenant-a/default 两条运行时解析），`status=ROLLED_BACK`、`D3_ROLLBACK_OK`、exit 0；`warnCount=1` 为「回滚不建全库 dump」的预期告警（表级快照已覆盖该行）。
- 回滚后独立快照（03:39:34Z）：行不存在、`tenant_config total=0` / `other=0`、T5 计数与 env/镜像/容器/healthz 全部不变。

### 14.5 重写（`D3-20261203-03`，03:40:00 → 03:40:11Z）

```powershell
$env:EAAGP_SUDO_PW = '<vault-injected>'
node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode apply --apply `
  --window-id D3-20261203-03 --operator 00002018 --confirm APPLY-TENANT-A `
  --out .tmp\d3-ap4-apply-20261203.log
```

- preflight `READY_TO_APPLY`（20 PASS / 0 fail / 0 warn）；全库备份 **10,878,806 B** / sha256 `d8944090275775b825e9a9cd72d208172e06f1dc8a97f59ca57ffaba914a765c` / TOC 987 / magic `PGDMP`；表快照 sha256 `8c226ed3ddd4cdc83b5104b87d282bf8bc5634e586a108baf044b47131610a5f`。
- `RETURNING`：
```
tenant-a|market.subscription.required|true|1|2026-12-03 03:40:11.983712+00|00002018|D3 acceptance window=D3-20261203-03 operator=00002018
```
- 脚本 verify **8/8 PASS**（新增 `verify_metadata: updated_by/note match window=D3-20261203-03 operator=00002018`），`status=APPLIED_AND_VERIFIED`、`D3_APPLY_OK`、exit 0、fail 0 / warn 0。
- 独立 `--mode verify --window-id D3-20261203-03 --operator 00002018`（03:40:23Z）：`VERIFIED`、exit 0、8/8 PASS、fail 0 / warn 0。

### 14.6 写后独立验证（T1 / T2 / T5，03:40:46–03:42:33Z）

**T1（独立 SQL 断言 21/21 PASS）**

| 子项 | 期望 | 实测 | 判定 |
|---|---|---|---|
| 行数 / 隔离 | 1 / other=0 | 1 / 0 | PASS |
| 类型 / 值 | boolean / true | boolean / true | PASS |
| `revision` | 1 | 1 | PASS |
| `updated_by` | `00002018` 非空 | `00002018`（len=8，非 NULL） | **PASS** |
| `note` | 含 window/operator | `D3 acceptance window=D3-20261203-03 operator=00002018`（len=53） | **PASS** |
| `updated_at` | 窗口时间 | `2026-12-03 03:40:11.983712+00` | PASS |
| 其他租户/键 | 无 | `total=1, other=0` | PASS |

**T2（独立探针，03:40:51Z）**

```
D3_RUNTIME tenant-a required=true  source=tenant global=false ignored=null
D3_RUNTIME default  required=false source=global global=false ignored=null
probe_rc=0  probe_file_after=absent
```

**T5（计数与无副作用）**：`market_grant=19`、`market_subscription=0`、`market_session=72`、`market_listing=17`、`approvals=33`、`approval_decisions=34`、`authz_log=1520`、`tenant_config=1`、`schema_migrations=70` —— 除 `tenant_config` 外逐项与 AP-2 前值一致；`tenant-a` ACTIVE Grant 仍 0；`.env.prod` `044eb636…`/46 行、compose `e9bb19f5…`、镜像 `48684e18…`、`RestartCount=0`、`startedAt` 未变、`MARKET_*` 仍 UNSET、healthz 200。
- 03:41:52Z 复核：行/计数/指纹逐项一致 → **`NO_DRIFT_OBSERVED`**。

### 14.7 T3 / T4（按实际）

- **T3 = `NOT RUN`**：tenant-a ACTIVE Grant 仍为 0，无法在不造夹具（Grant/Subscription/审批/JWT）的前提下到达订阅门；**不宣称** HTTP 403 已验证。
- **T4 = 按实际**：
  - 变更审计证据：`tenant_config` 行 `updated_by=00002018`、`note=…window=D3-20261203-03 operator=00002018`（03:43:02Z 复核：非空、非 NULL、匹配 `--operator`、含窗口）+ 脚本 `evidence.json` + 备份 `manifest.txt`。
  - 拒绝审计仍 **`NOT RUN`**（无 T3）。
  - 窗口内 `authorization_decisions` 15 行，**全部**为既有 15 秒周期后台节点探针 `mkt.session.read / DENY / node`（03:38–03:41）；`mkt.session.create` = **0**；未写任何审批/授权决策。

### 14.8 偏差、残余与限制

| ID | 内容 | 影响 / 处置 |
|---|---|---|
| R-1 | 回滚备份 manifest 的 `compose_sha256=` 为空（`run_rollback` 未计算 compose 指纹，v1.0.1 起既有） | 仅证据字段不完整；表快照/行值/全库 dump 校验不受影响。为保持**已执行** sha `c01b85df…` 不变，**不在执行后热修**，留待后续版本 |
| R-2 | T3 与 T4 拒绝审计 `NOT RUN` | 与 AP-2 同口径；不声称 HTTP 拒绝已验证 |
| R-3 | 复核人黄国庆 `00001509` 未在本证据内签署 | 需其独立复核本 §14 与服务器证据后签署；**执行完成 ≠ 复核完成** |
| R-4 | 包装器 `.mjs` 版本仍为 1.0.0（逻辑未改） | 与脚本 v1.0.2 配对使用；证据以脚本 sha 为准 |
| — | F-2（`--operator 刘国良` 非 ASCII 被拒） | 沿用 `00002018`，未变 |

### 14.9 证据位置与指纹

**服务器 `/opt/eaagp/evidence/ap-2-apply/`（AP-4 新增 19 文件，root:root 640）**

| 文件 | sha256 |
|---|---|
| `ap4-readonly-precheck.log` | `e4086cec74ff19609635a6cd001c895f54c66c2393b8af0f50aec7b432a35685` |
| `ap4-script-selftest.log` | `ece2816311164d36c5e814f8dfe56556993992b404f62cac452ef9190ee57069` |
| `ap4-script-selftest.sh` | `b1e2d78640ef7f4b3e9aef2a13a3bb740463f0e4ba24eb088c18b12e94ed6d3a` |
| `ap4-script-v1.0.2.sh` | `c01b85df51ce9672ab9dc01368473c3bf81e3e527bfac1f38092dc31aa66eca0` |
| `ap4-script-diff-v1.0.1-v1.0.2.patch` | `31c3132250e71055126e48d8c6bb0a8628fc5f02be1a094594f5fbb67a929ee7` |
| `ap4-rollback-dryrun.log` | `53bd1249cf4041f397209262b5f1526f5725d6bc2e913dcf4b5485cddf15fa1b` |
| `ap4-rollback-apply.log` | `56672304b6c731f2be8392d023f545d474a3a4a63e53dc89c29551fb222a203a` |
| `ap4-rollback-returning.log` | `68f08af3487e7f7a7abbcc206afe3fe95e5437ab7d886ce1f98c0da4a7973601` |
| `ap4-postrollback-state.log` | `a0c19a6de2615f47a26091db3d20c2e5f5853db2a080e0a15797eb67b3f32bfe` |
| `ap4-apply-dryrun.log` | `ea1572e6197846a8940f44093edef8c098061a8430d83ae81b8a8fe67c334a63` |
| `ap4-apply.log` | `f23f34be64bd279898f2c160edabc61778a098865498b683865861bf9893a987` |
| `ap4-verify.log` | `1b59d1c60c88b0bfc91f61cf363b2ceee800ce143fdc9637dcce95e7629ce9f3` |
| `ap4-t1-t5-after.log` | `3647bcfe129b524c412198f7e5fb9be7c915dacfcf3b42e95e3622565c6e6fff` |
| `ap4-state-after.log` | `33f428c818933bcd4e2bdfa057d4c1659048656558fd8e0b74515b73f9b3d368` |
| `ap4-t2-runtime-probe.log` | `06a16ed13341b9f2c0f96a590ace5d7ed6bb30713bd0fef08add147a25510e49` |
| `ap4-t4-audit-window.log` | `5e6e67036e9fbc4b90e9e5148fe20577af0f0fd64a5ea18dc7b693d7b79662fb` |
| `ap4-metadata-confirm.log` | `6ab1dec0ba2455161787e52761bdab769c56100d699a1aa03a1f1bcaebd98026` |
| `ap4-backup-inspect.log` | `33afe0351a50153888ad805abb0db1356bd867f3c2aa3181daeeee12400812b7` |
| `ap4-post-recheck.log` | `cf6b618c00bd07a377aaca7bb8bb6d491f8cd70669d5fa326dd1b1040b77898d` |

> 本文件自身 sha256 在写入后计算并登记于服务器 `00-MANIFEST.txt` 的 AP-4 段（避免自引用）；该登记描述的是**服务器副本**——即 §15 追加前的快照 `cf831bad…`。§15 为 2026-12-03 的**仓库侧追加**，未回写服务器（O-1 要求证据目录零内容变更），追加后本地 sha256 见 [`sec-qa-ap-2-signoff.md`](sec-qa-ap-2-signoff.md) §六.5。

**备份与脚本证据**

| 用途 | 路径 / 指纹 |
|---|---|
| 回滚前表快照 | `/opt/eaagp/backups/d3-tenant-config/20261203T033914Z-D3-20261203-02/`（`tenant_config.before.sql` sha `cefa8f6b…`） |
| 重写前全库备份 | `/opt/eaagp/backups/d3-tenant-config/20261203T034000Z-D3-20261203-03/`（dump 10,878,806 B / sha `d8944090…` / TOC 987；表快照 `8c226ed3…`） |
| 脚本 evidence.json | `/opt/eaagp/evidence/d3-tenant-config/20261203T033914Z-D3-20261203-02/`（回滚）、`…/20261203T034000Z-D3-20261203-03/`（apply） |
| 操作端本地 `.tmp/` | `ap4-*` 日志；不入库 |

### 14.10 结论

- **AP-2 的语义目标与审计元数据均已满足**：`tenant-a / market.subscription.required=true` 单行、`revision=1`、boolean、`updated_by=00002018`、`note` 含窗口与操作人；T2 证明仅 tenant-a 生效（`default` 仍 `false/global`），T5 证明无其他业务表写入。
- **AP-4 执行层关闭**：回滚删除行 `revision=1` 已入证；重写由修复版 v1.0.2 产出并经离线自检 + 独立 verify 验证；F-3 不再存在，且 verify 无法再漏检该缺陷。
- **仍不进入**：C1 enforce、`MARKET_*` 开关、四眼窗口、AP-5、任何 Grant/Subscription/Session/审批/Listing 写入；复核人签署（R-3）与 R-1/R-2 保留。

---

## 15. Human 最终确认与 O-1 证据目录加固（2026-12-03）

> 本节为 **append-only 追加段**（§0–§14 正文除下表所列三处定向修订外未改写，可用 `git diff` 核对）；服务器证据目录未回写。

### 15.1 Human 最终确认

| 项 | 记录 |
|---|---|
| 确认人 | **Human（EAAGP 项目负责人）** |
| 确认日期 | **2026-12-03（Asia/Shanghai）** |
| 确认方式 | Human 在会话中明确确认 AP-2（以 §14 终态为准），并指示证据目录加固项 **O-1 交 Ops 执行** |
| 确认范围 | ① `D3-20261203-03` 单行写入的终态：`tenant_config` 仅 `tenant-a / market.subscription.required=true`、`revision=1`、JSON boolean、`updated_by=00002018`、`note=D3 acceptance window=D3-20261203-03 operator=00002018`；② T1（含元数据）/T2/T5 实测结论；③ 独立 QA/SEC 复核 [`sec-qa-ap-2-signoff.md`](sec-qa-ap-2-signoff.md) §一 18 项结论与 §三 残余记录 |
| 明确排除 | ① **T3 HTTP 403** 与 **T4 拒绝审计** 仍 **`NOT RUN`**（tenant-a `ACTIVE Grant=0`，无合法夹具）——确认**不表示**已验证，不得写成 PASS；② 不含 C1 enforce、`MARKET_*`/RIT 开关、四眼窗口、AP-5；③ 不含任何 Grant/Subscription/Session/审批/Listing 写入；④ R-1（回滚 manifest `compose_sha256` 空）、R-4（包装器 `.mjs` 1.0.0）、R-3（原签署人 `00001509` 签署单转历史存档）按记录保留，不回写已执行证据；⑤ **生产准入仍 `NOT ADMITTED`** |
| 结论 | **AP-2 → `CLOSED (DB/domain verified; T3/T4 NOT RUN)`**；关闭状态登记于 [`post-p1-open-items.md`](post-p1-open-items.md) P1-C4a |

- 关闭口径的边界：`CLOSED` 只覆盖 **配置行 / 领域解析 / 无业务副作用 / 证据链** 四项；T3/T4 待合法夹具另窗口补测（**不阻塞本次关闭**，也不因此获得 PASS）；AP-3 关窗另按治理流程记录。
- 本节不改变 AP-2 的语义结论，只补记 Human 确认事实与 O-1 闭环证据。

### 15.2 O-1：证据目录权限加固（`777` → `750 root:root`）

- 执行人：**Ops Agent（受 Human 指示）**；主机 `EAAGP`（10.0.6.185）；以 `sudo`（root）执行
- 时间：**2026-12-03 12:40:27–12:40:51 +08（04:40:27Z–04:40:51Z）**
- 动作：`chown root:root /opt/eaagp/evidence/ap-2-apply` + `chmod 750 /opt/eaagp/evidence/ap-2-apply`——**仅目录元数据**，不读写任何文件内容
- 路径：O-1 原记录为「`777 root:root`（文件 640）」；实际清单为 **34 个文件**：AP-4 新增 19 文件 + `ap-2-execution-evidence.md` 副本 + `00-MANIFEST.txt` 为 `640 root:root`，AP-2 期 13 文件为 `640 cocomao:cocomao`

| 时点 | `ls -ld`（原样） | 归一化 mode/owner | 文件数 |
|---|---|---|---|
| **before**（12:38 +08 / 04:38Z，加固前复核） | `drwxrwxrwx 2 root root 4096 Dec  3 11:45 /opt/eaagp/evidence/ap-2-apply/` | **`777 root:root`** | 34 |
| **after**（12:41 +08 / 04:41Z） | `drwxr-x--- 2 root root 4096 Dec  3 11:45 /opt/eaagp/evidence/ap-2-apply/` | **`750 root:root`** | 34 |

**哈希复核（加固前后各一次；`cwd=/opt/eaagp/evidence/ap-2-apply`）**

| 项 | before | after |
|---|---|---|
| `sha256sum 00-MANIFEST.txt`（manifest 自身） | `78196ba44dbb6f4c48dd4ac69afe042a322c044cadbdd3fbbe0dd4e24e4aa9d3` | **同值**（未新增/未改写 manifest） |
| `sha256sum -c 00-MANIFEST.txt`（原样，34 条 sha256 记录） | **33 `OK` / 1 `FAILED`** | **33 `OK` / 1 `FAILED`**（同一条） |
| 其中 `## AP-4 sha256` 段（20 条） | **20/20 `OK`** | **20/20 `OK`** |
| 34 条目 `mode·属主·字节·mtime` 逐项比对 | 基线 | **0 差异（全部一致）** |
| `cocomao`（非 root）列目录 / 读 manifest | 可列（`777`）；读仍拒（文件 640） | **列目录拒绝（rc=2）、读拒绝（rc=1）** |

- **唯一 `FAILED` 是 manifest 内已登记的历史记录**：`## sha256` 段对 `ap-2-execution-evidence.md` 保留 AP-2 时代哈希 `388c5678…`，当前权威值为 AP-4 段 `cf831bad…`（该条 `OK`）；`ap4_note_manifest` 已说明「不得据此判定篡改」。**除该条历史记录外 0 不匹配**，与 [`sec-qa-ap-2-signoff.md`](sec-qa-ap-2-signoff.md) §一 #16 口径一致。
- 原样执行时另有 28 行非 64 位十六进制内容（manifest 头部 `key=value`、段落标题、`ap4_note_manifest` 说明），`sha256sum` 报 `improperly formatted`；这些**不是校验对象**，过滤后 34 条校验记录全部按上表判定。
- 文件权限本身**未改**（`640 root:root` / `640 cocomao:cocomao`），34 个文件内容与 mtime **零变更**——加固只收紧目录访问。
- 边界：**未改任何文件内容/数据**；未改 `tenant_config`/`.env.prod`/compose/容器 env/Secret/gate；未部署、未重启、未写库、未执行任何业务请求。
- 残余：加固后仅 **root** 可进入/读取该目录（`750 root:root` + 文件 `640`）；若后续需要非 root 自动化读取，须单独记录理由与范围，**不建议回退到 `777`**。

### 15.3 本文件哈希与服务器副本

- **服务器副本未变**：`/opt/eaagp/evidence/ap-2-apply/ap-2-execution-evidence.md` 仍为 §15 追加前快照，sha256 `cf831bad65ab3b4fa23973dd2892ad196e8c4bdff5308e74c9314b96be4791dd`——与 `00-MANIFEST.txt` 的 AP-4 段一致（O-1 未写该目录）。
- 本仓库文件在追加本节后哈希变化，属**仓库侧文档归档**；`git diff` 显示除本节追加外仅有 §0（口径指引）/§13（变更记录）/§14.9（哈希口径）三处定向修订，无正文删改。追加后 sha256 见 [`sec-qa-ap-2-signoff.md`](sec-qa-ap-2-signoff.md) §六.5。
- 因此「服务器同名副本与本文件一致」仅在 §15 追加前成立；manifest 描述对象是**服务器副本**，不随仓库追加变更。

### 15.4 服务器证据副本只读回写（2026-12-04）

> 本节继续 **append-only**。§0–§15.3 原文未改。生产目录未写入；服务器 `ap-2-execution-evidence.md` 仍是 §15.3 所记快照。本次把 2026-12-04 只读复核到的目录路径、文件清单、哈希、`750` 权限与 `sha256sum -c` 结果补进仓库。

| 项 | 记录 |
|---|---|
| 回写日期 | **2026-12-04 00:19:55 +08**（`2026-12-03T16:19:55Z`） |
| 执行人 | **Grok worker / Manager 集成** |
| 主机 | `EAAGP`（`cocomao@10.0.6.185`，`ssh -i ~/.ssh/eaagp_deploy -o BatchMode=yes -o StrictHostKeyChecking=accept-new`） |
| 目录 | `/opt/eaagp/evidence/ap-2-apply/` |
| 宿主 `ls -ld` | `drwxr-x--- 2 root root 4096 Dec  3 11:45 /opt/eaagp/evidence/ap-2-apply` → **`750 root:root`** |
| 读取路径 | 宿主 `ls -ld` 直接成功。目录对 `cocomao` 无执行位，`ls` 列内容 `Permission denied`（rc=2）；`sudo -n` 需要口令。文件名、大小、数字 uid、sha256 经既有入口 `docker exec -u 0 -w /data/node-task-evidence/ap-2-apply deploy-governance-1`（挂载 `/opt/eaagp/evidence` → `/data/node-task-evidence`，与 [`sec-qa-ap-2-review.md`](sec-qa-ap-2-review.md) §10 相同）。容器内命令只有 `ls`、`find -printf`、`sha256sum`、`sha256sum -c` |
| 原始输出 | [`.tasks/in-progress/AP-2-EVIDENCE-WRITE-BACK/logs/prod-readonly-20261204.txt`](../../.tasks/in-progress/AP-2-EVIDENCE-WRITE-BACK/logs/prod-readonly-20261204.txt) |
| 回写说明 | [`.tasks/in-progress/AP-2-EVIDENCE-WRITE-BACK/write-back.md`](../../.tasks/in-progress/AP-2-EVIDENCE-WRITE-BACK/write-back.md) |

**权限与校验（本次只读）**

- 目录 mtime 仍为 **2026-12-03 11:45:31 +08**（容器内 `2026-12-03T03:45:31Z`），与 §15.2 加固后记录相同。文件 **34** 个，模式均为 `640`。
- 容器内 uid `0` 显示 `root:root`，共 21 个：`00-MANIFEST.txt`、`ap-2-execution-evidence.md`、19 个 `ap4-*`。uid `1000` 显示 `node:node`，共 13 个 AP-2 期文件。宿主 `id` 为 `uid=1000(cocomao)`，容器 passwd 把 uid `1000` 显示成 `node`。这 13 个文件的数字属主与 §15.2 所记 `640 cocomao:cocomao` 一致。宿主侧不能再 `stat` 这些文件（目录无 others 执行位）。
- `sha256sum 00-MANIFEST.txt` = `78196ba44dbb6f4c48dd4ac69afe042a322c044cadbdd3fbbe0dd4e24e4aa9d3`（5538 B），与 §15.2 相同。
- 服务器 `ap-2-execution-evidence.md` = `cf831bad65ab3b4fa23973dd2892ad196e8c4bdff5308e74c9314b96be4791dd`（39930 B），与 §15.3 及 manifest AP-4 段相同。
- `sha256sum -c 00-MANIFEST.txt`：**33 `OK` / 1 `FAILED`**（34 条记录）。`## AP-4 sha256` 段 **20/20 `OK`**。唯一 `FAILED` 仍是 `## sha256` 段对 `ap-2-execution-evidence.md` 的 AP-2 时代历史记录（当前权威值在 AP-4 段为 `OK`）。另有 `28 lines are improperly formatted`（非校验对象）与 `1 computed checksum did NOT match`。
- §14.9 列出的 19 个 `ap4-*` sha256 与本次读到的值逐条相同。

**文件清单与哈希**（mtime 取容器 `ls`，时区为 UTC；对应 +08 时刻加 8 小时。哈希清单亦即下表；原始 `sha256sum` 输出见上面的日志。）

| 文件 | 字节 | mode | 容器内属主（uid） | mtime (UTC) | sha256 |
|---|---:|---|---|---|---|
| `00-MANIFEST.txt` | 5538 | 640 | root:root (0) | 2026-12-03 03:45 | `78196ba44dbb6f4c48dd4ac69afe042a322c044cadbdd3fbbe0dd4e24e4aa9d3` |
| `ap-2-execution-evidence.md` | 39930 | 640 | root:root (0) | 2026-12-03 03:45 | `cf831bad65ab3b4fa23973dd2892ad196e8c4bdff5308e74c9314b96be4791dd` |
| `ap4-apply-dryrun.log` | 5039 | 640 | root:root (0) | 2026-12-03 03:42 | `ea1572e6197846a8940f44093edef8c098061a8430d83ae81b8a8fe67c334a63` |
| `ap4-apply.log` | 7189 | 640 | root:root (0) | 2026-12-03 03:42 | `f23f34be64bd279898f2c160edabc61778a098865498b683865861bf9893a987` |
| `ap4-backup-inspect.log` | 12112 | 640 | root:root (0) | 2026-12-03 03:42 | `33afe0351a50153888ad805abb0db1356bd867f3c2aa3181daeeee12400812b7` |
| `ap4-metadata-confirm.log` | 383 | 640 | root:root (0) | 2026-12-03 03:43 | `6ab1dec0ba2455161787e52761bdab769c56100d699a1aa03a1f1bcaebd98026` |
| `ap4-post-recheck.log` | 1117 | 640 | root:root (0) | 2026-12-03 03:42 | `cf6b618c00bd07a377aaca7bb8bb6d491f8cd70669d5fa326dd1b1040b77898d` |
| `ap4-postrollback-state.log` | 957 | 640 | root:root (0) | 2026-12-03 03:42 | `a0c19a6de2615f47a26091db3d20c2e5f5853db2a080e0a15797eb67b3f32bfe` |
| `ap4-readonly-precheck.log` | 4088 | 640 | root:root (0) | 2026-12-03 03:42 | `e4086cec74ff19609635a6cd001c895f54c66c2393b8af0f50aec7b432a35685` |
| `ap4-rollback-apply.log` | 2964 | 640 | root:root (0) | 2026-12-03 03:42 | `56672304b6c731f2be8392d023f545d474a3a4a63e53dc89c29551fb222a203a` |
| `ap4-rollback-dryrun.log` | 1063 | 640 | root:root (0) | 2026-12-03 03:42 | `53bd1249cf4041f397209262b5f1526f5725d6bc2e913dcf4b5485cddf15fa1b` |
| `ap4-rollback-returning.log` | 78 | 640 | root:root (0) | 2026-12-03 03:42 | `68f08af3487e7f7a7abbcc206afe3fe95e5437ab7d886ce1f98c0da4a7973601` |
| `ap4-script-diff-v1.0.1-v1.0.2.patch` | 7393 | 640 | root:root (0) | 2026-12-03 03:42 | `31c3132250e71055126e48d8c6bb0a8628fc5f02be1a094594f5fbb67a929ee7` |
| `ap4-script-selftest.log` | 1481 | 640 | root:root (0) | 2026-12-03 03:42 | `ece2816311164d36c5e814f8dfe56556993992b404f62cac452ef9190ee57069` |
| `ap4-script-selftest.sh` | 2273 | 640 | root:root (0) | 2026-12-03 03:38 | `b1e2d78640ef7f4b3e9aef2a13a3bb740463f0e4ba24eb088c18b12e94ed6d3a` |
| `ap4-script-v1.0.2.sh` | 41729 | 640 | root:root (0) | 2026-12-03 03:37 | `c01b85df51ce9672ab9dc01368473c3bf81e3e527bfac1f38092dc31aa66eca0` |
| `ap4-state-after.log` | 1117 | 640 | root:root (0) | 2026-12-03 03:42 | `33f428c818933bcd4e2bdfa057d4c1659048656558fd8e0b74515b73f9b3d368` |
| `ap4-t1-t5-after.log` | 929 | 640 | root:root (0) | 2026-12-03 03:42 | `3647bcfe129b524c412198f7e5fb9be7c915dacfcf3b42e95e3622565c6e6fff` |
| `ap4-t2-runtime-probe.log` | 263 | 640 | root:root (0) | 2026-12-03 03:42 | `06a16ed13341b9f2c0f96a590ace5d7ed6bb30713bd0fef08add147a25510e49` |
| `ap4-t4-audit-window.log` | 615 | 640 | root:root (0) | 2026-12-03 03:42 | `5e6e67036e9fbc4b90e9e5148fe20577af0f0fd64a5ea18dc7b693d7b79662fb` |
| `ap4-verify.log` | 5177 | 640 | root:root (0) | 2026-12-03 03:42 | `1b59d1c60c88b0bfc91f61cf363b2ceee800ce143fdc9637dcce95e7629ce9f3` |
| `apply-dryrun-plan.log` | 4983 | 640 | node:node (1000) | 2026-12-03 03:23 | `4ac6fc56babba3c39771c949a3196454f3e6fcfef8529952cffbc607982a5f43` |
| `apply.log` | 6803 | 640 | node:node (1000) | 2026-12-03 03:24 | `663a622bc589e79016b99f6f440b655946e8d04286f36a02c29971f2724e12a0` |
| `backup-manifest.txt` | 894 | 640 | node:node (1000) | 2026-12-03 03:27 | `768b6e2c68b7e368d3138a6a13560ddbe7070c25f938cd8ed4fc645c4de3c78c` |
| `baseline-t5-before.log` | 2366 | 640 | node:node (1000) | 2026-12-03 03:23 | `9e6f4e6a633c9574fbe725e17fe17805f23f0efcfd41f2cef26b9cbe434dacab` |
| `metadata-confirm.log` | 1166 | 640 | node:node (1000) | 2026-12-03 03:26 | `44385a53a4c3ea61ebb1723647182c965a84740e63396f3f82d28b7e16772fb9` |
| `operator-ascii-constraint.log` | 782 | 640 | node:node (1000) | 2026-12-03 03:23 | `292986b86f29e9f00464ebe12c89fe0abac289dc06c8544728003c1cd06c5246` |
| `post-recheck.log` | 1616 | 640 | node:node (1000) | 2026-12-03 03:29 | `a7c8875a2eb3a9f3eff9bd1e821951a4f245d21aeba0abd8258e034e4fac4c12` |
| `preflight.log` | 4033 | 640 | node:node (1000) | 2026-12-03 03:23 | `986ecaea123d1298889ae4ac2b722960af5ab88394d50f138aaa7cfee2b80244` |
| `script-evidence.json` | 4406 | 640 | node:node (1000) | 2026-12-03 03:27 | `06e30cb7522b850a6bf4f391dc102b913403bd55e4da61bdf9595941003202de` |
| `t1-t5-after.log` | 3252 | 640 | node:node (1000) | 2026-12-03 03:24 | `9f359d24e2d0d7a0c016956898ea843df9033d2e87cfde5daaf6937d623fbe68` |
| `t2-runtime-probe.log` | 1170 | 640 | node:node (1000) | 2026-12-03 03:25 | `8b26dd35852f8d218cbf4c12b0135f98bc93bbdbc243971ad48090f6203b917e` |
| `t4-audit-window.log` | 5398 | 640 | node:node (1000) | 2026-12-03 03:26 | `2244c1d5e27b9a7fae726ae38caeafca2ffffe3b58c3b8086c259408a9b01c37` |
| `verify.log` | 4895 | 640 | node:node (1000) | 2026-12-03 03:24 | `8b29f34014205b6acfb9b3b7a527c33ec2818a4cd314d740cc34ae27d40182b3` |

- 上表 34 行。AP-2 期 13 个 uid `1000` 文件的 sha256 是本次第一次写入本文件的全量哈希；§11.1 原先只有文件名。19 个 `ap4-*` 与 §14.9 重复且数值相同，列在这里是为了让服务器目录清单自洽。
- 边界：生产侧没有创建、修改或删除文件。manifest 与服务器副本的 sha256 保持 §15.2/§15.3 的值。本仓库文件因追加本节而继续不同于服务器副本；manifest 的描述对象仍是服务器副本。未读取证据正文，未读取 secret 正文，未改 `tenant_config` / env / gate，未部署，未重启。T3/T4 仍为 `NOT RUN`。本次不改变 AP-2 `CLOSED (DB/domain verified; T3/T4 NOT RUN)` 口径，生产准入仍 `NOT ADMITTED`。
