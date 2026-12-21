# ACX-B-M2 一致性验证记录（M2-1 ~ M2-7，lab）

| 项 | 内容 |
|---|---|
| 文档 ID | `ACX-B-M2-VERIFY-2026-12-14` |
| 任务 | ACX-B-M2 一致性验证（B 线最终验收；只加测试/证据，不改产品） |
| 结论 | M2-1 ~ M2-7 在一次性隔离库实跑 **7 passed / 0 failed**；`tsc --noEmit` 通过 |
| 性质 | **LAB 证据**。不是生产准入，不代表 M2 门通过，不启动后续 Release |
| 数据库版本 | **本地 embedded PostgreSQL 18.4**（`embedded-postgres@18.4.0-beta.17`，本文件原取证，未跑 PG16）。**PG16 已由 CI Docker 复跑通过（实际 `server_version=16.16`）：item 109 使用当时默认 tag `postgres:16`（实际解析到 16.16），item 137 起测试默认镜像固定为 `postgres:16.16`。详见 [`acx-b-m2-pg16-rerun.md`](./acx-b-m2-pg16-rerun.md) 与 [`../ITEM137/evidence.md`](../ITEM137/evidence.md)。** |
| 基线 | `origin/feat/eaagp001-ontology-skill` @ `f2f64ec93d7f4ceb9532010afa478f3e3fb30081`（含 PR #91 `GAPA-R3-01.INTERRUPT`、`R3-01.TXN/DELIVER`、`ACX-A-REL-03`、`GAPA-R2-04`） |
| 分支 / PR | `lab/acx-b-m2-consistency` / PR #92（base `feat/eaagp001-ontology-skill`） |
| 取证时间 | 2026-12-14 18:14 +08:00 |
| 测试文件 | `governance/test/acx-b-m2-consistency.test.mjs`（item 137 后 SHA256 `1E4EC503BF2E8274EACAEA0743E083D1F5898B5D57070FAB48DFCC953FF36CBE`，Git blob LF；原 item 109 取证时 SHA256 `3398A7A4DCD0859006F8AFF8ADDB5E66A48DEF7D83107171AB9655CF9A2B00E1`） |
| 原始证据 | 同目录 `acx-b-m2-evidence.json`、`acx-b-m2-branch-rerun.txt` |

> 本记录只证明：在隔离 lab 库中，一次发布提交里「投影 + 生命周期事件 + 业务审计 + 审批消费引用」的原子性、可追溯性、审计只追加、引用完整性，以及提交前/后中断不产生半成品或第二次消费。它**不是生产准入**，也不把任何 `NOT RUN` 项改写成通过。

## 1. 环境与复现

任务建议一次性 PostgreSQL 16。本文件原取证时本机 Docker daemon 不可用，按任务允许的故障替代方案使用 **embedded-postgres**；PG16 后续已由 CI Docker 复跑（item 109，实际 `16.16`），item 137 起测试默认 Docker 镜像固定为 `postgres:16.16`：

- Node `v24.19.0`；`governance/package.json` 的 `embedded-postgres@18.4.0-beta.17`；
- 本地实际服务端版本：**PostgreSQL 18.4**（`postgres (PostgreSQL) 18.4`，Windows x64）。**本地 embedded 18.4 未跑 PG16；PG16 已由 CI Docker 复跑 PG16.16（见 §4.1），本文件原取证不能当作 PG16 结论；全量 `npm test` 未在本单执行（NOT RUN），本记录只覆盖 `acx-b-m2-consistency.test.mjs`。**
- 数据目录是一次性临时目录，测试结束即删除；不连生产、不连共享库；
- 非 ASCII 用户目录（`C:\Users\刘国良\...`）会让 `initdb` 把 GBK 路径字节写进 UTF8 bootstrap。按任务允许的「ASCII 路径」方案，用 `subst` 盘符 `Z:` 把 `governance/` 映射成 ASCII 路径，再通过 `Z:` 解析 `node_modules` 与 postgres 二进制；
- `AUTH_DISABLED=false`；测试内用 `x-test-auth` / `x-principal` 头注入 SSO 身份，不是生产身份；
- 只用 SEC 审批消费路径（`createApproval` + `/decide` 二票）建立真实审批；不 mock 审批行；
- M2-6/M2-7 复用 PR #91 的注入方式：`outbox_events` 上的测试触发器在 `COMMIT` 前 `pg_terminate_backend`（提交前），以及提交后销毁专用连接（提交后）。

复现命令（Windows lab，非生产）：

```powershell
subst Z: "<repo>/governance"
$env:ACX_B_M2_PGDATA = "Z:\.pgdata-acx-b-m2-<pid>"
$env:ACX_B_M2_EVIDENCE_PATH = "<repo>/.tasks/in-progress/ACX-B-M2/acx-b-m2-evidence.json"
node --import tsx "Z:\test\acx-b-m2-consistency.test.mjs"
node node_modules/typescript/bin/tsc -p tsconfig.json --noEmit
subst Z: /D
```

ASCII/CI 环境可去掉 `subst` 与 `ACX_B_M2_PGDATA`，测试默认在 `governance/test/` 下建一次性数据目录。

实跑结果：

```text
✔ acx-b-m2 consistency (9663.0229ms)
ℹ tests 7
ℹ pass 7
ℹ fail 0
tsc --noEmit: exit 0（无输出）
```

**分支复跑**：在本分支 `lab/acx-b-m2-consistency`（base `f2f64ec`，已合并 PR #91）上用同一命令实跑，**7 passed / 0 failed**，`tsc --noEmit` 通过。transcript 见 `acx-b-m2-branch-rerun.txt`。

## 2. 用例与证据

### M2-1 正向一致（PASS）

一次带 SEC 审批消费的发布（`POST /api/v1/assets/:id/versions/:version/publish`，`request-id` 由测试显式给出）。四类记录：

| 类 | 表 | 关键值 |
|---|---|---|
| 投影 | `asset_version` | `lifecycle_state=PUBLISHED`，`content_digest=sha256:9d0b40eb…ab89` |
| 生命周期事件 | `asset_lifecycle_event` | `event_id=ale.178e67a5-65ba-42e0-9a8a-9482b62831a8`，`event_type=ASSET_VERSION_PUBLISHED`，`approval_id=apr.mxn47mda.34f307162b6b430a` |
| 业务审计 | `asset_audit_event` | `event_id=event_bebd119e-b441-459f-acb2-1c44dfd07495`，`action=ast.version.publish`，`outcome=SUCCEEDED`，`safe_reason_code=ASSET_VERSION_PUBLISHED`，`request_id=acx-b-m2:m21:daeaa6af-…581f`，`sequence=2`，`event_hash=sha256:5a32ed2c…c198` |
| 审批消费引用 | `approvals` | `status=CONSUMED`，`consumed_asset_version_id=asset.acxbm2.m21@1.0.0`，`consumed_digest=sha256:9d0b40eb…ab89`，`consumed_action=ast.version.publish` |

**同一事务（tx id）**：用 PostgreSQL `xmin` 校验，投影更新、生命周期事件、业务审计、审批更新、`asset_version` outbox、`approval` outbox、审批消费 `authz_log` **7 处均为同一事务 id**：

```text
asset_version=1644  lifecycle_event=1644  business_audit=1644
approval=1644  asset_outbox=1644  approval_outbox=1644  consume_audit=1644
```

> `1644` 是本次隔离库的事务 id（xid），只用于证明「同一提交」，不是业务编号；换一次运行会变化，业务追溯仍以 `assetVersionId` / `approvalId` / `requestId` 为准。

**一致性**：事件 `approval_id` = 审批行 `id`；事件 `content_digest` = 审批 `consumed_digest` = 投影 `content_digest`；审批 `consumed_asset_version_id` = 事件 `asset_version_id`；业务审计 `request_id` = 审批消费 `authz_log.data_scope.requestId` = 测试给定的 request id。

### M2-2 全缺席（PASS）

把「特性未启用」落为「发布门禁未放行、发布事务未启动」的两种拒绝。**四类发布业务事实**定义为：投影、生命周期事件、业务成功审计、审批消费引用。

| 子例 | 响应 | 四类业务事实 | 事务外审计（不属于四类，显式计数） |
|---|---|---|---|
| 要求审批的类型未给 `approvalId` | `409 ASSET_APPROVAL_REQUIRED` | 全部不存在；投影仍 `EVALUATED` | permit 审计 1 条；**DENY 0 条**（审批消费前即返回） |
| 审批真实存在但属于另一租户、对本租户不可见 | `404 APPROVAL_NOT_FOUND` | 全部不存在；投影仍 `EVALUATED` | **DENY 1 条**（`safe_reason_code=APPROVAL_NOT_FOUND`，`xmin=1664`，与业务事务不同 xid）；`authz_log` DENY 1 条 |

四类缺席逐项断言：无 `ASSET_VERSION_PUBLISHED` 事件、无 `ASSET_VERSION_PUBLISHED` 业务成功审计、审批保持 `APPROVED` 且 `consumed_at/consumed_*` 为空、无 `asset.version.published.v1` 与 `approval.consumed.v1` outbox。

**口径说明（显式处理事务外 DENY）**：跨租户拒绝会在业务事务之外留下 `asset_audit_event` DENY 审计和 `authz_log` DENY 审计。它不是这四类发布业务事实，故**排除**在「全缺席」之外，但本用例显式采集并断言其存在（2b 至少 1 条，且带同一 `request_id`），避免把「四类全缺席」写成「没有任何拒绝审计」。2a 因在审批消费之前返回，本来就没有 DENY 审计；授权路径的 `ASSET_SUBRESOURCE_PERMIT` 审计同样在事务外，单独计数。

### M2-3 回滚原子性（PASS）

在 `outbox_events` 上注入 `BEFORE INSERT` 触发器，只对本次 `asset_version` 的 outbox 写入失败：

| 项 | 值 |
|---|---|
| 注入点 | `BEFORE INSERT outbox_events for aggregate_id=asset version` |
| 响应 | `500`，`code=P0001` |
| 投影 | 回滚为 `EVALUATED`（`eventRows=0`） |
| 生命周期事件 | `PUBLISHED` 行数 0 |
| 业务审计 | `ASSET_VERSION_PUBLISHED` 行数 0（`orphanBusinessAudit=0`） |
| 审批消费 | 保持 `APPROVED`，`consumed_at=null`，`consumed_asset_version_id=null` |
| Outbox | `asset.version.published.v1` 0 行；`approval.consumed.v1` 0 行 |

即：审批消费 outbox 已经写入后、资产发布 outbox 才失败，整笔仍回滚，没有半成品。审批 `apr.mxn47mjt.75ea1fb5f9134c60`，request `acx-b-m2:m23:62fa10f8-…6bb7`。

### M2-4 审计不可改写（PASS，仅应用层）

- **静态**：扫描 `governance/src` 全部 `.ts/.mjs/.js`，对 `asset_audit_event` 的 `UPDATE` / `DELETE FROM` 语句 **0** 条；写入只经 `INSERT`。另核对 `governance/db/*.sql`：只有 `migration-v36-asset-identity-s1.sql` 建表，没有对 `asset_audit_event` 的 UPDATE/DELETE。
- **运行时（前后哈希/序号不变）**：追加一次新的发布事实前，审计链 6 行；追加后 8 行。既有 6 行逐字段（`event_id/chain_id/sequence/tenant_id/prev_event_hash/event_hash/payload_hash`）**完全不变**。同一链 `tenant-a:2026-12-14:a` 的既有序号与哈希前后一致：

| sequence | event_id | event_hash（前=后） | payload_hash（前=后） |
|---|---|---|---|
| 1 | `event_07e52317-522c-4f9e-807e-fcafbcda434f` | `sha256:fc10385d…904c` | `sha256:27d8975a…6524` |
| 2 | `event_bebd119e-b441-459f-acb2-1c44dfd07495` | `sha256:5a32ed2c…c198` | `sha256:6497a5eb…7343` |
| 3 | `event_80db653e-9132-4f72-aef0-6b566795901f` | `sha256:df33a13e…c835` | `sha256:27d8975a…6524` |
| 4 | `event_fb81b9b2-64e6-4ad2-9469-2194e8ad79f9` | `sha256:4b900f58…8f68` | `sha256:27d8975a…6524` |
| 5 | `event_ffeafa53-3b99-4957-aec8-a004bf6faf5b` | `sha256:f36c5daa…4d97` | `sha256:cf542a91…7c1ea` |

- **链式完整性**：每条链 `sequence` 从 1 连续递增，`prev_event_hash` 等于前一行的 `event_hash`；新行只追加在尾部。
- **序号不可复用**：以同一 `(chain_id, sequence)` 插入被唯一约束拒绝：`23505 duplicate key value violates unique constraint "asset_audit_event_chain_sequence_key"`。

> **边界（必须按残余理解）**：这里的 PASS 是**应用层**只追加 + 链式哈希 + `(chain_id, sequence)` 唯一约束，**不是数据库权限层强制**。`migration-v72` 只 REVOKE `asset_version` 的内容列，**没有**对 `asset_audit_event`（或其它 append-only 表）收回 `eaagp_app` 的 UPDATE/DELETE。数据库级审计不可改写需要单独的权限迁移，见 §4。

### M2-5 引用完整（PASS）

**先澄清 `asset_version.approval_id` 的适用性**：发布路径（`publishExistingAssetVersion` / `publishConsumingApproval`）**不写** `asset_version.approval_id`；发布事实的审批引用写在 `asset_lifecycle_event.approval_id`。因此本用例不再对该列做恒为 0 的发布悬空检查，改为：

1. 断言 M2-1 的已发布版本 `asset_version.approval_id IS NULL`，真正引用是 `asset_lifecycle_event.approval_id`（`event_id=ale.178e67a5-…31a8` → `approval_id=apr.mxn47mda.34f307162b6b430a`）；
2. 用**实际会被写入的列/表**做悬空检查（事件→审批、审批→版本、outbox→审批/版本），并断言 `asset_lifecycle_event.approval_id` 非空行数 ≥ 1，避免检查空转（本次为 2）；
3. 新增 **APPROVED 正向子例**：对另一资产消费真实审批并迁移到 `APPROVED`，证明该列在适用路径被写入且可解析：`asset_version.approval_id=apr.mxn47mo6.e56433c1e91f4c75` → `approvals.id` 解析成功（`status=CONSUMED`），且 `asset_version.approval_id` 非空行数=1、悬空行数=0。

悬空引用计数（实际写入的列/表）全部为 0：

| 检查 | 结果 |
|---|---|
| 生命周期事件 `approval_id` 找不到审批行 | 0 |
| 审批 `consumed_asset_version_id` 找不到版本行 | 0 |
| `status=CONSUMED` 但消费目标/时间/digest 不完整 | 0 |
| `approval.consumed.v1` outbox 指向不存在的审批 | 0 |
| `asset_version` outbox 指向不存在的版本 | 0 |

具体一次发布可互解析：`event_id=ale.eead8f1a-e505-4ac4-a213-db1279599721` → `approval_id=apr.mxn47mmn.08a3c1a712e44701`（`CONSUMED`）→ `asset_version_id=asset.acxbm2.m24@1.0.0`；事件 `content_digest` = 审批 `consumed_digest`，审批 `consumed_action=ast.version.publish`。

### M2-6 提交前/后中断（PASS）

复用 PR #91 的注入方式：`outbox_events` 上的 `AFTER INSERT` 测试触发器在 `COMMIT` 前 `pg_terminate_backend(pg_backend_pid())`；以及提交后销毁专用连接。txid 用 `pg_current_xact_id()` / `backend_xid` 记录。

| 场景 | 注入 | txid | 投影 | 事件 | 业务审计 | 审批消费 | Outbox | 结论 |
|---|---|---|---|---|---|---|---|---|
| 提交前 | outbox 触发器 kill 后端（HTTP 500） | `1722`（backend 28276） | `EVALUATED` | 0 | 0 | `APPROVED`，`consumed_at=null` | 0 / 0 | **四类全无**，无部分写入 |
| 提交后 | 专用连接写四类事实 → `COMMIT` → 销毁 socket | `1736`（backend 33552） | `PUBLISHED` | 1 | 1 | `CONSUMED`，`consumed_asset_version_id=asset.acxbm2.m26-post@1.0.0` | 1 / 1 | **四类全有**，同一 tx `1736` |

- 提交前：事务内已写入的四类事实在 kill 后全部回滚；库外看投影仍 `EVALUATED`、审批仍 `APPROVED`、事件/审计/Outbox 均 0。
- 提交后：`COMMIT` 已返回再销毁连接，四类事实全部保留；`asset_version` / 生命周期事件 / 业务审计 / 审批更新的 `xmin` 都是 `1736`。
- 两种场景都没有出现部分写入；`package_release` 保持 0（本路由不写它）。

### M2-7 中断不导致审计改写/重复消费（PASS）

| 场景 | 动作 | 结果 |
|---|---|---|
| 提交前中断后重试 | 同审批、同一发布幂等键重试 + 再试一次 | 只产生 1 份事件/业务审计/Outbox，审批只消费一次；业务审计 `event_6072fb1b-6842-49e4-b20e-f14c4a986e35`，`sequence=13`，`event_hash=sha256:3dd01582…638b`；再试为幂等重放，**无第二份** |
| 提交后中断再重放 | 同审批、同一发布幂等键重放 | `idempotentReplay=true`；事件/业务审计/Outbox 仍各 1；业务审计 `event_fe1f4c3f-02f3-4f7b-8a46-7a8337e24039`，`sequence=11`，`event_hash=sha256:bb241970…e86c`；审批 `consumed_at` 保持 `2026-12-14T10:13:44.482Z`，`consumed_asset_version_id` 保持 `asset.acxbm2.m26-post@1.0.0` |

- **审计不改写**：每次重试/重放前后，既有 `asset_audit_event` 行逐字段不变（含 `event_hash`、`sequence`、`prev_event_hash`），链式完整性保持；只有追加。
- **不重复消费**：`approvals` 保持同一条 `CONSUMED`，`consumed_at`/`consumed_asset_version_id`/`consumed_digest` 前后一致；`approval.consumed.v1` Outbox 保持 1 行。
- 提交前的中断本身没有消费审批（回滚后仍是 `APPROVED`），重试才消费一次；提交后的重放不再消费。

## 3. NOT RUN（明确保留）

以下不是 `ACX-B-M2` 本单可完整覆盖的项，本次 **NOT RUN**，不得由本记录推导为通过：

- **治理进程本身 SIGKILL / OS 崩溃**：本单只做隔离库里的连接/后端注入，没有对治理进程发 SIGKILL，也没有拔生产连接。
- **投递进行中被打断**：测试没有启动 Outbox relay 或投递进程，投递中断属于 `GAPA-R3-01.DELIVER` 的范围。
- **并发/多进程同幂等键发布**：本文件 `--test-concurrency=1`，没有做多后端竞态。

## 4. 残余与边界（不构成生产准入）

1. **PG16 复跑（已完成；item 137 固定镜像 tag）**：本文件原取证在 embedded **PostgreSQL 18.4** 上实跑，任务建议的 PostgreSQL 16 当时未执行，不能把本记录当作 PG16 结论。PG16 复跑已在 item 109 补齐：CI `regression` run [49454873039](https://github.com/damutour0-spec/deepseek-harness/actions/runs/49454873039) 在 Docker `postgres:16`（当时默认浮动 tag，实际 `server_version=16.16 (Debian 16.16-1.pgdg13+1)`）上实跑 M2-1~7 全通过（`ok 1`~`ok 7`、`ok 66 - acx-b-m2 consistency`）。item 137 起测试默认 Docker 镜像固定为 `postgres:16.16`（Docker Hub tag；2026-12-21 查询该 tag 的 OCI image index digest 为 `sha256:ecbbbb0453093dc78b6b392958709fe7a7c631c1e860f0123ef4938c2c5246ea`，来源 `https://hub.docker.com/v2/repositories/library/postgres/tags/16.16`；代码固定 tag，需要时可用 `ACX_B_M2_PG_IMAGE=postgres:16.16@sha256:...` 进一步固定 digest）。本地仍为 Docker 不可用/启动超时回退 embedded 18.4（**本地未跑 PG16，PG16 NOT RUN locally**）；**`auto` 模式下 Docker 不可用或启动失败会回退 embedded 且用例仍通过，PG16 不是断言门禁**（要强制 PG16 需 `ACX_B_M2_PG_MODE=docker`，此时 Docker 不可用/启动失败即报错而不回退）。全量 `npm test` 为 **NOT RUN**（本单未执行）。详见 [`acx-b-m2-pg16-rerun.md`](./acx-b-m2-pg16-rerun.md) 与 [`../ITEM137/evidence.md`](../ITEM137/evidence.md)。
2. **数据库级审计不可改写未发放（后续项）**：`migration-v72` 只对 `asset_version` 的内容列 REVOKE，`eaagp_app` 对 `asset_audit_event`（以及其它 append-only 表）仍有表级 UPDATE/DELETE。本单 M2-4 的 PASS 仅是**应用层 + 链式哈希 + `(chain_id, sequence)` 唯一约束**，不暗示数据库级已强制。后续应单独开权限迁移：对 `asset_audit_event` 等 append-only 表 REVOKE UPDATE/DELETE，并把运行时角色切到 `eaagp_app`；该迁移不在本单。
3. **授权/拒绝审计在业务事务之外**：`ASSET_SUBRESOURCE_PERMIT` 与跨租户 `DENY` 审计由授权/拒绝路径在业务事务之外写入（如 M2-2 的 DENY `xmin=1664` 与业务 `1644` 不同），本单的「四类发布业务事实」不包含它们，已显式计数并写明排除原因。
4. **中断注入是测试注入**：M2-6/M2-7 在隔离库里终止后端/销毁连接，不是治理进程崩溃复现；提交后/投递中/并发仍未覆盖（见 §3）。
5. 测试数据库是**一次性隔离库**，不连生产、不设置生产开关、不改 `governance/src/pdp.ts`、`node-agent/*`、RIT/session/交付链路。
6. 本记录不关闭 M2 门，不启动发布，不把「验证通过」写成生产准入。

## 5. 交接触发核对

本单只新增测试与证据，**未触发**任务约定的交接触发：

- 未修改 `governance/src/pdp.ts`；
- 未修改 `node-agent/*`；
- 未修改 RIT / session / 交付链路；
- 未暴露 B-1 / 证书 / RIT 缺陷，未要求生产库或开关变更。
- §4.2 的数据库级审计权限是**后续项**，不是本单缺陷，也未在本单执行。

## 6. 交付文件

| 文件 | 说明 |
|---|---|
| `governance/test/acx-b-m2-consistency.test.mjs` | 独立测试文件，文件名含 `acx-b-m2`；M2-1 ~ M2-7；未覆盖项见证据 JSON 的 `notRun`；item 137 起默认 Docker 镜像 tag 固定为 `postgres:16.16`（断言未改） |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-evidence.json` | 本次实跑的结构化证据（tx id、四类记录、DENY 计数、悬空计数、审计前后哈希样本、APPROVED 子例、中断前后四类全无/全有、重试/重放一致性） |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-branch-rerun.txt` | 分支 `lab/acx-b-m2-consistency` 实跑的完整 stdout（UTF-8，入库） |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-pg16-rerun.md` | item 109 PG16 复跑记录（本地 embedded 18.4；CI Docker `postgres:16` 16.16 通过） |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-pg16-ci-log-excerpt.txt` | CI run 49454873039 日志摘录（`mode=docker image=postgres:16 server_version=16.16`、M2-1~7 全通过） |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-pg16-ci-evidence.json` | CI PG16 复跑的结构化证据（`pgMode=docker`、`pgImage=postgres:16`、`pgServerVersion=16.16...`、`pg16=true`） |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-rerun-local.txt` | item 109 本地复跑完整 stdout（embedded 18.4，`PG16 NOT RUN`） |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-rerun-local-evidence.json` | item 109 本地复跑结构化证据（`pgMode=embedded`、`pgServerVersion=18.4`、`pg16=false`） |
| `.tasks/in-progress/ITEM137/evidence.md` | item 137 证据 PG16 口径更新 + Docker 镜像 tag 固定（本地 embedded 验证、Docker 分支 NOT RUN、全量 `npm test` NOT RUN） |
| `.tasks/in-progress/ITEM137/acx-b-m2-item137-local.txt` | item 137 本地复跑完整 stdout（自动回退 embedded 18.4，`PG16 NOT RUN`） |
| `.tasks/in-progress/ITEM137/acx-b-m2-item137-local-evidence.json` | item 137 本地复跑结构化证据（`pgMode=embedded`、`pgServerVersion=18.4`、`pg16=false`、`pgFallbackReason`） |

校验和（**口径：Git blob（LF）内容哈希**）：

本节的 SHA256 按 **Git blob 的 LF 内容**计算，命令：

```sh
git show <ref>:<path> | sha256sum
```

```text
sha256  1E4EC503BF2E8274EACAEA0743E083D1F5898B5D57070FAB48DFCC953FF36CBE  governance/test/acx-b-m2-consistency.test.mjs
sha256  806FB5BFD7636EF88374FCB09ADFEBD1190302812F5067679F0EAABE6649709B  .tasks/in-progress/ACX-B-M2/acx-b-m2-evidence.json
sha256  A8910EC3CBCC25DB6F4963664361C1AA40618A24D59D168127E738DBA0C03B61  .tasks/in-progress/ACX-B-M2/acx-b-m2-branch-rerun.txt
```

**Windows checkout（CRLF）的对应值**：在 `core.autocrlf=true` 的 Windows 工作树上，文件被检出为 CRLF；直接对工作树文件计算（如 `Get-FileHash` / `certutil -hashfile`）会得到另一组 SHA256。这不是错误，只是口径不同；**以 Git blob（LF）值为准**：

```text
sha256  FD89B061014B21CB74D0CCF2B1740BCEC8A19DE1828FF288AD0B2750BFE30E62  governance/test/acx-b-m2-consistency.test.mjs
sha256  DBA34C7E28A411CBCABB807DAB8096FCCA1B57F2C042589BDB30613C23ED4804  .tasks/in-progress/ACX-B-M2/acx-b-m2-evidence.json
sha256  8A338A2DDB688D4A648268B99B2B580A374D7EC5E63B877DCABC34FC727D3938  .tasks/in-progress/ACX-B-M2/acx-b-m2-branch-rerun.txt
```

> 本次只修正校验和的说明口径；测试与证据 JSON 内容未改，Git blob（LF）哈希保持不变。
>
> item 137 追加：仅把测试默认 Docker 镜像 tag 从 `postgres:16` 固定为 `postgres:16.16` 并同步注释（断言未改），因此测试文件 Git blob（LF）哈希更新为上面的 `1E4EC503...`；`acx-b-m2-evidence.json` 与 `acx-b-m2-branch-rerun.txt` 仍保留原 item 109 取证内容，哈希不变。
