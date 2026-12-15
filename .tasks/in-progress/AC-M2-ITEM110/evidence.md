# AC-M2 item 110 — GAPA-R2-02 follow-up：DB 级审计 REVOKE（eaagp_app）

状态：实验室迁移 + 测试 + 文档。未改业务逻辑语义，未改 `migration-v72-asset-version-content-revoke.sql` 文本，未碰生产，未合并。

- 分支：`feat/eaagp-audit-db-revoke`
- 基线：主线 `0d6ed75`（`feat/eaagp001-ontology-skill`）
- 新迁移：`governance/db/migration-v75-audit-append-only-revoke.sql`
- 迁移登记：`governance/db/migrations.mjs`（v75 排在 v74 之后；`ensureEaagpAppRole` 在 v72 / v75 前确保 `eaagp_app`）
- 测试：`governance/test/gapa-r2-02-audit-revoke.test.mjs`
- 文档：`docs/ops/eaagp-app-role.md`
- 权限对象：`eaagp_app`。`mfg` 仍是所有者/超级用户，绕过 `GRANT` / `REVOKE`；运行时不改连 `eaagp_app`，不改 `deploy/docker-compose.yml`，不加口令。

## 字段 / 表判断依据

### 已确认撤销 UPDATE / DELETE / TRUNCATE 的 26 张表

| 表 | 依据（迁移 / 契约 / 应用写入面） |
|---|---|
| `asset_audit_event` | ASSET 唯一审计链；`governance/src/assets/audit-service.ts` 仅 `SELECT` + `INSERT`，哈希链 + 唯一序列 |
| `asset_lifecycle_event` | 生命周期权威历史，契约明确追加写；`asset-lifecycle.ts` 仅 `SELECT` + `INSERT ... ON CONFLICT DO NOTHING` |
| `audit_event` | EAAGP-003 审计链；`migration-v43-audit-export.sql` 明确应用角色只需 `INSERT` / `SELECT` |
| `audit_checkpoint` | 审计链 checkpoint；v43 明确应用角色只需 `INSERT` / `SELECT`；当前 `governance/src` 无 `UPDATE` / `DELETE` |
| `erp_audit_event` | v56 明确只追加 + 哈希链，应用只需 `INSERT` / `SELECT`；`integrations/erp-audit.ts` 仅 append |
| `runtime_audit_event` | P1-7 运行侧审计；`runtime-identity/audit.ts` 仅 `INSERT ... ON CONFLICT DO NOTHING` + 读 |
| `authorization_decisions` | PDP 允许/拒绝决策证据，逐请求唯一追加；`governance/src` 多个写入点全部只 `INSERT`，无 UPDATE/DELETE |
| `authz_log` | schema 注明「授权决策日志（审计）」；应用写入点全部只 `INSERT`，无 UPDATE/DELETE |
| `run_ledger` | schema「运行台账 / 审计」；`ledger.ts` 仅 `INSERT` + 读 |
| `approval_decisions` | 审批决定行；已决策不修改、新决策追加；`sec-approvals.ts` 仅 `INSERT` / `SELECT` |
| `gate_decisions` | 产物评估门禁决定证据；`asset-production.ts` 只 `INSERT` + `SELECT`，契约把评估行 + `gate_decisions` 作为审计证据（无 UPDATE/DELETE 路径） |
| `sec_resource_revocation_decision` | 资源吊销双人复核决定行，`UNIQUE(revocation_id, principal_id, decision)`；`sec-resource-revocation.ts` 仅 `INSERT` |
| `flt_resource_access_event` | v31 明确 append-only 门禁访问审计；`flt-dsh-resource.ts` 仅 `INSERT` / `SELECT` |
| `flt_resource_attestation` | v31 明确 append-only 证明历史；`flt-dsh-resource.ts` 仅 `INSERT` / `SELECT` |
| `knowledge_index_build_event` | v60 明确 append-only；`index-build-service.ts` 仅 `INSERT ... ON CONFLICT DO NOTHING` |
| `legacy_asset_version_map` | v70 明确 append-only，重映射追加下一 `mapping_revision`；`legacy-asset-map.ts` 仅 `INSERT ... ON CONFLICT DO NOTHING` |
| `role_definition_revision` | v37 明确 append-only revision 快照；`role-definitions.ts` 仅 `INSERT` / `SELECT` |
| `schema_imports` | 精确版本 Schema 导入边；`import-resolver.ts` / `schema-service.ts` 只 `INSERT ... ON CONFLICT DO NOTHING`；测试以 owner `UPDATE` 模拟篡改，不依赖应用角色 UPDATE |
| `ontology_imports` | 精确版本 Ontology 导入边；`import-closure.ts` 只 `INSERT ... ON CONFLICT DO NOTHING`，无 UPDATE/DELETE 路径；与 `schema_imports` 同口径 |
| `ontology_mapping_reviews` | v40 明确评审事件追加、不覆盖；`mapping-service.ts` 仅 `INSERT` / `SELECT` |
| `lease_quarantine` | v42 明确只追加、不删除；`governance/src` 无 UPDATE/DELETE |
| `outbox_deliveries` | v73 消费侧投递回执（inbox）；`outbox-delivery.ts` 只 `INSERT ... ON CONFLICT DO NOTHING` / `SELECT` |
| `market_ready_evidence` | v32 签名 Ready 证据原样保留 + 幂等键；`session-store.ts` 只 `INSERT`，无 UPDATE/DELETE |
| `normalized_run_event` | 统一运行证据事件；`events-v1.ts` / `task-run-late-report.ts` 只 `INSERT ... ON CONFLICT DO NOTHING` |
| `artifact_release_pointer` | v74 校验通过后才追加的可消费发布指针；`artifact-release.ts` 只 `INSERT` / `SELECT`，同幂等键不覆盖已提交指针 |
| `candidate_regression_evidence` | Candidate 回归证据，v47 语义「追加记录」；`candidates/regression-evidence.ts` 仅 `SELECT` / `INSERT`，唯一键 `(candidate_id, evidence_digest)`；无 UPDATE/DELETE 路径 |

### 明确不撤（留待单独决定或在证据/文档中保留理由）

| 表 | 理由 |
|---|---|
| `outbox_events` | Relay（`outbox.ts`）必须 `UPDATE status/sent_at/retry_count/last_error`；这是可重试队列，不是审计只追加表。误撤会打断投递。本次保留其 `SELECT/INSERT/UPDATE/DELETE` 并实测 relay 成功 |
| `approvals`、`approval_nonce`、`action_execution`、`rbr_approval_round` | 状态机 / 消费 / 清理需要 `UPDATE`（`approval_nonce` 还需要 `DELETE` 淘汰旧 nonce） |
| `export_job`、`schema_validations`、`schema_field_bindings` | 工作流 / 校验进度 / 绑定状态需要 `UPDATE` |
| `flt_resource_tool_event` | 事件载荷追加，但 `flt-tool-events.ts:54` 会 `UPDATE tool_state_sync_failed_at` / `tool_state_sync_error`；整表撤 `UPDATE` 会打断同步失败标记。若收口应另开卡按 v72 方式只授予这两列并撤 `DELETE` |
| `lease_usage` | 当前 `governance/src` 无中心写入方；迁移未声明只追加契约；`result_digest` 等结果列是否需要后补 `UPDATE` 未定，留待单独决定 |
| `task_cancel_request`、`session_ontology_load`、`review_task`、`studio_review_decisions` | 请求 / 投影 / 状态可更新，或不是审计追加事实；`session_ontology_load` 使用 `ON CONFLICT DO UPDATE` |
| `variant_revisions`、`market_listing_revision` 等不可变版本行 | 属于资产模型版本内容，不是本次审计 / 追加事实收口范围 |

## 隔离库环境

本机 Docker daemon 不可用（`dockerDesktopLinuxEngine` 未运行，`com.docker.service` 无法启动），无法在本机直接跑 Docker `postgres:16`。新测试的隔离库选择顺序是：`ITEM110_AUDIT_DATABASE_URL` 指向的一次性空库（PG16 可用）→ CI 有 Docker 时自起一次性 `postgres:16` 容器（参照 `gapa-r2-02-negative`）→ 本机 Docker 不可用时回退 `embedded-postgres` 并打印 `docker_unavailable=... fallback=embedded`。本次实际在 **PostgreSQL 16.16**（`embedded-postgres@16.16.0-beta.19` 附带的 PG16 二进制，独立 ASCII 路径 + 一次性空库，会话用户 `mfg`）上通过 `ITEM110_AUDIT_DATABASE_URL` 原样重跑，完整 stdout 见 [pg16-stdout.txt](./pg16-stdout.txt)；另外在 embedded PostgreSQL 18.4 回退路径也跑过同一测试。没有连接生产端口 5432 或任何生产库，部署/CI 上仍以 PG16 为准。

## 命令与结果

### 新测试（PostgreSQL 16.16 原样重跑，`ITEM110_AUDIT_DATABASE_URL`）

```text
ITEM110_AUDIT_DATABASE_URL=postgres://mfg@127.0.0.1:55416/mfg_item110_audit \
  node --import tsx --test --test-reporter=spec --test-timeout=300000 test/gapa-r2-02-audit-revoke.test.mjs
```

退出码 0，1 pass / 0 fail。完整 stdout 已保存为 [pg16-stdout.txt](./pg16-stdout.txt)，开头为：

```text
ITEM110 database=external
ITEM110 server=PostgreSQL 16.16, compiled by Visual C++ build 1944, 64-bit
ITEM110 migrations=applied
ITEM110 revoked_tables=26
ITEM110 role=eaagp_app nologin/non-superuser
ITEM110 42501 denial probes=78 (UPDATE/DELETE/TRUNCATE)
ITEM110 INSERT ok=26
ITEM110 asset_audit_event chain=2 asset_lifecycle_event=FROZEN projection=FROZEN
ITEM110 outbox_events relay UPDATE status=sent as eaagp_app
ITEM110 v75 replay x2 idempotent; privileges unchanged; rows unchanged
ITEM110 owner_bypass=mfg; owner tests not used as eaagp_app pass
ℹ tests 1 / pass 1 / fail 0
```

### 新测试（本机 Docker 不可用，回退 embedded PostgreSQL 18.4）

```text
node --import tsx --test --test-reporter=spec --test-timeout=300000 test/gapa-r2-02-audit-revoke.test.mjs
```

退出码 0，1 pass / 0 fail。输出开头：

```text
ITEM110 docker_unavailable=failed to connect to the docker API ... fallback=embedded
ITEM110 database=embedded
ITEM110 server=PostgreSQL 18.4 on x86_64-windows, compiled by msvc-19.44.35226, 64-bit
ITEM110 migrations=applied
ITEM110 revoked_tables=26
ITEM110 role=eaagp_app nologin/non-superuser
ITEM110 42501 denial probes=78 (UPDATE/DELETE/TRUNCATE)
ITEM110 INSERT ok=26
ITEM110 asset_audit_event chain=2 asset_lifecycle_event=FROZEN projection=FROZEN
ITEM110 outbox_events relay UPDATE status=sent as eaagp_app
ITEM110 v75 replay x2 idempotent; privileges unchanged; rows unchanged
ITEM110 owner_bypass=mfg; owner tests not used as eaagp_app pass
```

测试断言覆盖：

- 26 张表 `eaagp_app` 的 catalog 权限：`SELECT/INSERT=true`，`UPDATE/DELETE/TRUNCATE=false`；`mfg` 三项均为 true。
- 每张表实际 `UPDATE` / `DELETE` / `TRUNCATE` 均为 `42501`（共 26×3=78 次；插入行之后再次验证 `UPDATE` / `DELETE` 仍为 `42501`）。
- 26 张表均以 `eaagp_app` 实际 `INSERT` 成功并落行（`INSERT ok=26`）；`asset_audit_event` 连续追加两条（sequence 1→2，`prev_event_hash` 衔接前条 `event_hash`）。
- 同一事务内 `recordLifecycleEvent`（`asset_lifecycle_event` + `asset_version` 投影 + `asset_audit_event` + `outbox_events`）在 `eaagp_app` 下成功，幂等回放不重复写。
- `outbox_events` 未被误伤：`eaagp_app` 保留 `UPDATE/DELETE`，`relayOutboxOnce` 在 `eaagp_app` 下把 pending 行标为 `sent`。
- `v75` 连续重放两次幂等，权限、行数不变；`mfg` 仍可 `UPDATE asset_audit_event`（所有者绕过，仅作 bypass 证据，不计为 `eaagp_app` 通过条件）。
- 迁移文本无 `CREATE ROLE`，角色仍由 `ensureEaagpAppRole` 确保。

### 实际迁移脚本两次运行（隔离库 `mfg_item110_migrate`）

```text
DATABASE_URL=postgres://mfg@127.0.0.1:55432/mfg_item110_migrate node governance/scripts/migrate-up.mjs
```

- 第一遍：`applied=81 skipped=0 total=81`，最后一条 `migration-v75-audit-append-only-revoke.sql`，退出码 0。
- 第二遍：`applied=0 skipped=81 total=81`，退出码 0。
- 库内查询：`schema_migrations` 81 行；`eaagp_app` 存在且 `rolcanlogin=false`；`has_table_privilege('eaagp_app','public.asset_audit_event','UPDATE')=false`；`has_table_privilege('eaagp_app','public.outbox_events','UPDATE')=true`。

### 相关既有测试

全部在 ASCII 路径的一次性隔离副本中运行（避免 Windows 中文用户目录导致 `initdb` GBK/路径问题；仓库测试文件不改）。`--test-concurrency=1`。

**审计 / 生命周期 / Outbox 批次：**

```text
node --import tsx --test --test-reporter=spec --test-concurrency=1 --test-timeout=300000 \
  test/outbox.test.mjs test/s6-audit-export.test.mjs test/p07-erp-audit-db.test.mjs \
  test/asset-v2-lifecycle.test.mjs test/asset-version-lifecycle.test.mjs \
  test/gapa-r3-01-txn.test.mjs test/gapa-r3-01-deliver.test.mjs test/gapa-r3-01-interrupt.test.mjs \
  test/gapa-r2-00-app-write.test.mjs test/gapa-r2-02-audit-revoke.test.mjs
```

- 其余 9 个文件全部通过（`outbox`、`s6-audit-export`、`p07-erp-audit-db`、`asset-v2-lifecycle`、`asset-version-lifecycle`、`gapa-r3-01-txn`、`gapa-r3-01-deliver`、`gapa-r3-01-interrupt`、`gapa-r2-02-audit-revoke`）。
- `gapa-r2-00-app-write.test.mjs` 的隔离库段在本机失败于 Docker daemon 不可用（`docker run ... postgres:16` 无法连接 named pipe），与 v75 无关；其静态扫描段通过。
- 以仅位于 ASCII 临时副本的本地 PG 适配版复跑 `gapa-r2-00-app-write.test.mjs` 与 `gapa-r2-02-negative.test.mjs`（把 Docker 启动替换为一次性本地 PG，不改仓库测试）：**8 pass / 0 fail**（含 `gapa-r2-02-negative` 的 1 test，内容列/DELETE 42501、投影列成功、三条冻结路径 HTTP 200、Digest 一致全部通过）。

**发布 / Schema / 审批 / 角色修订 / 一致性批次：**

```text
node --import tsx --test --test-reporter=spec --test-concurrency=1 --test-timeout=300000 \
  test/gapa-r2-03-canonical-create.test.mjs test/gapa-r2-04-asset-read-projection.test.mjs \
  test/gapc-p0-01-release-authority.test.mjs test/legacy-asset-version-map.test.mjs \
  test/skill-type-matrix.test.mjs test/asset-schema-s4.test.mjs \
  test/acx-a-type-schema-release-closure.test.mjs test/acx-a-type-schema-verify.test.mjs \
  test/rbr-role-definition-pg.test.mjs test/p1-knowledge-index-build.test.mjs \
  test/acx-a-type-ontology-release-closure.test.mjs test/ontology-api.test.mjs \
  test/sec-approvals-migration.test.mjs test/sec-approvals-decide.test.mjs \
  test/sec-approvals-lifecycle.test.mjs test/sec-approval-asset-consumption.test.mjs \
  test/package-release-sec-auth.test.mjs test/acx-b-m2-consistency.test.mjs test/asset-role-closure.test.mjs
```

- 直接结果：169 tests，166 pass / 3 fail；3 个失败全部来自 `acx-a-type-ontology-release-closure.test.mjs` 的 Windows 分支 `docker run postgres:16`（Docker daemon 不可用），其余 18 个文件 0 失败。
- 该文件在临时副本把 Windows Docker 分支改为 embedded 后复跑：**3 pass / 0 fail**。未修改仓库测试文件。
- 其余 18 个文件全部通过（含 `acx-a-type-schema-verify` 81 个迁移全部应用并跑通 Schema 八行矩阵、`acx-b-m2-consistency` 四类事实一致/审计不可改写、`sec-approvals-*`、`package-release-sec-auth`、`legacy-asset-version-map`、`rbr-role-definition-pg`、`p1-knowledge-index-build` 等）。

### 类型检查与 diff

```text
governance> node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
```

退出码 0。

```text
git diff --check
```

无输出（干净）。

## 未完成 / 未覆盖

- 生产环境：未连接、未执行迁移、未改 `DATABASE_URL`，**NOT RUN**。
- 运行时切换到 `eaagp_app`（`LOGIN` + 口令 + 连接池）仍是部署步骤，不在本卡。
- 本机 Docker daemon 不可用，上述两处既有 Docker 依赖测试以临时副本/本地隔离 PG 复跑；新测试已实际在 PostgreSQL 16.16 上重跑（见 [pg16-stdout.txt](./pg16-stdout.txt)），CI Docker `postgres:16` 路径已接入测试优先级（本机无法实跑 Docker 分支，CI 有 Docker 时可原样跑）。
- `flt_resource_tool_event` 列级收口（保留 `tool_state_sync_failed_at` / `tool_state_sync_error` 两列 UPDATE，撤 DELETE 与其他列 UPDATE）留待后续卡。
- `lease_usage` 是否只追加以及结果列是否需要后补 UPDATE，留给 **Owner 决定**，不在本卡擅自撤销。
- 运行时连接切换到 `eaagp_app`（`LOGIN`、口令、连接池）仍是后续部署步骤，不在本迁移；本证据不构成生产准入（**NOT ADMITTED**），生产迁移/切换 **NOT RUN**。
- 未执行全量 `npm test`（本卡只跑相关审计/生命周期/Outbox/发布/Schema/审批/角色修订文件 + tsc）。
- PR 尚未合并；迁移类合入需 owner 批准。

## 跟随修复（PR #110 CI 双 fail）

CI 三个失败用例都来自 `governance/test/p17-rit-migration.test.mjs`：旧 before hook 用 `migrations.filter((file) => file !== V59)`，把 v59 之后的全部迁移（现含 v75）提前到 v59 之前应用；v75 对 `runtime_audit_event` 做 REVOKE 时该表尚未由 v59 创建，报 `relation "runtime_audit_event" does not exist` (42P01)，导致 3 个用例 hook failed。

修复（只改测试迁移应用顺序，不改 v59 expand-only 断言，不改 `migrations.mjs` 顺序语义）：

- `p17-rit-migration.test.mjs` before hook 改为：`migrations.slice(0, v59Index)` → 插入 legacy `node` 行并捕获 `legacyNodeBeforeV59` → `applyFiles([V59])` → `migrations.slice(v59Index + 1)`（含 v60..v75）。
- 用例里对「v59 未应用时 legacy 行无 `revocation_epoch`」的断言改为对 `legacyNodeBeforeV59` 断言（原意图保留）；用例仍会再次应用 v59 验证可重入。

迁移列表乱序/排除扫描（`migrations.filter` / `slice` / 显式子集）：

- `p17-rit-migration.test.mjs`：唯一 `filter(file !== V59)` 用法，已按上面修复。
- `asset-v2-migration.test.mjs`：仅 `slice(0, v53Index)` 后单独应用 v53，不应用 v75；不受影响。
- `legacy-asset-version-map.test.mjs`：仅 `slice(0, v70Index)` 后单独应用 v70，不应用 v75；不受影响。
- `role-assignment-tenant.test.mjs`：仅 `slice(0, v35)` 后单独应用 v35，不应用 v75；不受影响。
- `s3-s6-migrations.test.mjs`：显式 `PREREQUISITES` + `v41/v42/v43` 子集，不应用 v75；不受影响。
- `authz-decision-index.test.mjs` 仅用 `migrations.filter` 统计登记次数；其余测试都按 `migrations.mjs` 完整顺序应用（v72 在 v75 前、v59/v60 建表在 v75 前）。无其它迁移顺序需要调整。

修复后复跑（ASCII 临时副本，默认 embedded PG 18.4）：

```text
node --import tsx --test --test-reporter=spec --test-timeout=300000 test/p17-rit-migration.test.mjs
```

- **3 pass / 0 fail**（退出码 0）。

相关回归复跑（`p17-rit-migration`、`p17-rit-pep`、`p1-7b-bearer-rit`、`p17-rit-authority`、`gapa-r2-02-audit-revoke`、`outbox`、`s6-audit-export`、`p07-erp-audit-db`、`asset-v2-lifecycle`、`asset-version-lifecycle`、`gapa-r3-01-txn/deliver/interrupt`、`gapa-r2-03-canonical-create`、`gapa-r2-04-asset-read-projection`、`gapc-p0-01-release-authority`、`legacy-asset-version-map`、`asset-v2-migration`、`role-assignment-tenant`、`s3-s6-migrations`、`skill-type-matrix`、`asset-schema-s4`、`acx-a-type-schema-release-closure`、`acx-a-type-schema-verify`、`rbr-role-definition-pg`、`p1-knowledge-index-build`、`ontology-api`、`sec-approvals-migration/decide/lifecycle`、`sec-approval-asset-consumption`、`package-release-sec-auth`、`acx-b-m2-consistency`、`asset-role-closure`）：

- **296 tests，296 pass / 0 fail**（退出码 0，`--test-concurrency=1`）。
- `governance> node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit`：退出码 0。
- `git diff --check`：干净。

## QA CONDITIONAL PASS 跟进（PR #110）

1. **补漏两张只插入表**：核实 `gate_decisions` 与 `candidate_regression_evidence` 均为只插入 / 追加语义，`governance/src`、`scripts`、`node-agent` 中无任何 `UPDATE` / `DELETE` / `TRUNCATE` 写路径：
   - `gate_decisions`：`asset-production.ts` 写评估时仅 `INSERT INTO gate_decisions ...`，读侧只 `SELECT`；`docs/contracts/asset-evaluation-closure.md` 以 evaluation 行 + `gate_decisions` 作为评估/审计证据。
   - `candidate_regression_evidence`：v47 语义「脱敏、通用化、评审、回归证据全部追加记录」；`candidates/regression-evidence.ts` 与各读路径仅 `SELECT` / `INSERT`，`UNIQUE (candidate_id, evidence_digest)` 做幂等。
   - 已把两张表补入 `migration-v75-audit-append-only-revoke.sql` 的 `REVOKE UPDATE, DELETE, TRUNCATE ... FROM eaagp_app`（现共 **26** 张表 / 26 条 REVOKE），并补进 `gapa-r2-02-audit-revoke.test.mjs` 的 `REVOKED_TABLES` 与真实 `INSERT` 夹具（catalog 权限断言、42501 拒绝探测、INSERT 落行均覆盖）。
2. **PG16 覆盖**：新测试隔离库优先级改为：`ITEM110_AUDIT_DATABASE_URL`（一次性空库，校验空库 + 会话用户 `mfg`）→ CI 有 Docker 时自起一次性 `postgres:16`（`docker run ... postgres:16`，失效或不可用则记录并回退）→ embedded-postgres 18.4 回退。本机 Docker daemon 不可用：嵌入回退输出 `docker_unavailable=... fallback=embedded` 并 1 pass；同时已用 `embedded-postgres@16.16.0-beta.19` 附带的 **PostgreSQL 16.16** 二进制启动独立一次性实例（ASCII 路径、空库、用户 `mfg`），通过 `ITEM110_AUDIT_DATABASE_URL=postgres://mfg@127.0.0.1:55416/mfg_item110_audit` 原样重跑同一测试：**1 pass / 0 fail**，`revoked_tables=26`、`42501 denial probes=78`、`INSERT ok=26`，完整 stdout 见 [pg16-stdout.txt](./pg16-stdout.txt)。并已在 PG16 空库执行 `migrate-up.mjs` 两遍：第一遍 `applied=81 skipped=0`（含 v75），第二遍 `applied=0 skipped=81`；`gate_decisions` UPDATE=false、`candidate_regression_evidence` DELETE=false、`outbox_events` UPDATE=true。CI 上有 Docker 时会走 Docker `postgres:16` 分支；本机因 daemon 不可用未实跑该分支（已注明）。
3. **未覆盖 / 后续项**已在上节写明：`flt_resource_tool_event` 列级收口后续卡、`lease_usage` 是否只追加留 Owner 决定、运行时切换 `eaagp_app`（LOGIN/口令/连接池）仍是部署步骤；本证据不构成生产准入（**NOT ADMITTED**），生产 **NOT RUN**。
4. **复跑**：`p17-rit-migration.test.mjs` 3/3 pass；相关批次 296/296 pass（退出码 0，`--test-concurrency=1`）；`tsc --noEmit` 退出码 0；`git diff --check` 干净。
