# ACX-B-M2 一致性验证记录（M2-1 ~ M2-5，lab）

| 项 | 内容 |
|---|---|
| 文档 ID | `ACX-B-M2-VERIFY-2026-12-14` |
| 任务 | ACX-B-M2 一致性验证（B 线最终验收；只加测试/证据，不改产品） |
| 结论 | M2-1 ~ M2-5 在一次性隔离库实跑 **5 passed / 0 failed**；`tsc --noEmit` 通过 |
| 性质 | **LAB 证据**。不是生产准入，不代表 M2 门通过，不启动后续 Release |
| 数据库版本 | **embedded PostgreSQL 18.4**（`embedded-postgres@18.4.0-beta.17`）。**不是 `postgres:16`；PG16 仍未覆盖。** |
| 基线 | `origin/feat/eaagp001-ontology-skill` @ `2fb6352c44c88ee6024c4edc1d5c56225c5d1b97`（已含 `GAPA-R3-01.TXN` `83756ae`，以及 R3-03 / REL-03 / R2-04） |
| 分支 / PR | `lab/acx-b-m2-consistency` / PR #92（base `feat/eaagp001-ontology-skill`） |
| 取证时间 | 2026-12-14 18:04 +08:00 |
| 测试文件 | `governance/test/acx-b-m2-consistency.test.mjs`（SHA256 `9EB09E2BC40DD9EE70214C33ED37F209F848155199BCCB7EB85C458E3D86BAEB`） |
| 原始证据 | 同目录 `acx-b-m2-evidence.json`、`acx-b-m2-branch-rerun.txt` |

> 本记录只证明：在隔离 lab 库中，一次发布提交里「投影 + 生命周期事件 + 业务审计 + 审批消费引用」的原子性、可追溯性、审计只追加和引用完整性。它**不是生产准入**，也不把任何 `NOT RUN` 项改写成通过。

## 1. 环境与复现

任务建议一次性 `postgres:16`。本机 Docker daemon 不可用，按任务允许的故障替代方案使用 **embedded-postgres**：

- Node `v24.19.0`；`governance/package.json` 的 `embedded-postgres@18.4.0-beta.17`；
- 实际服务端版本：**PostgreSQL 18.4**（`postgres (PostgreSQL) 18.4`，Windows x64）。**这是与建议 `postgres:16` 的已披露差异；PG16 仍未覆盖，不能把本记录当作 PG16 结论。**
- 数据目录是一次性临时目录，测试结束即删除；不连生产、不连共享库；
- 非 ASCII 用户目录（`C:\Users\刘国良\...`）会让 `initdb` 把 GBK 路径字节写进 UTF8 bootstrap。按任务允许的「ASCII 路径」方案，用 `subst` 盘符 `Z:` 把 `governance/` 映射成 ASCII 路径，再通过 `Z:` 解析 `node_modules` 与 postgres 二进制；
- `AUTH_DISABLED=false`；测试内用 `x-test-auth` / `x-principal` 头注入 SSO 身份，不是生产身份；
- 只用 SEC 审批消费路径（`createApproval` + `/decide` 二票）建立真实审批；不 mock 审批行。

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
✔ acx-b-m2 consistency (7680.1387ms)
ℹ tests 5
ℹ pass 5
ℹ fail 0
tsc --noEmit: exit 0（无输出）
```

**分支复跑**：在本分支 `lab/acx-b-m2-consistency`（base `2fb6352c44c88ee6024c4edc1d5c56225c5d1b97`）上用同一命令实跑，**5 passed / 0 failed**，`tsc --noEmit` 通过。transcript 见 `acx-b-m2-branch-rerun.txt`。

## 2. 用例与证据

### M2-1 正向一致（PASS）

一次带 SEC 审批消费的发布（`POST /api/v1/assets/:id/versions/:version/publish`，`request-id` 由测试显式给出）。四类记录：

| 类 | 表 | 关键值 |
|---|---|---|
| 投影 | `asset_version` | `lifecycle_state=PUBLISHED`，`content_digest=sha256:9d0b40eb…ab89` |
| 生命周期事件 | `asset_lifecycle_event` | `event_id=ale.a87fab73-4563-4424-82e1-057b6ae54c68`，`event_type=ASSET_VERSION_PUBLISHED`，`approval_id=apr.mxn3veug.a4e2aa8d9aa048e1` |
| 业务审计 | `asset_audit_event` | `event_id=event_eabf4ff4-2037-41fe-94f4-dfd60d352b06`，`action=ast.version.publish`，`outcome=SUCCEEDED`，`safe_reason_code=ASSET_VERSION_PUBLISHED`，`request_id=acx-b-m2:m21:2c26f2e8-…0c1c`，`sequence=2`，`event_hash=sha256:a528fc94…3e9c` |
| 审批消费引用 | `approvals` | `status=CONSUMED`，`consumed_asset_version_id=asset.acxbm2.m21@1.0.0`，`consumed_digest=sha256:9d0b40eb…ab89`，`consumed_action=ast.version.publish` |

**同一事务（tx id）**：用 PostgreSQL `xmin` 校验，投影更新、生命周期事件、业务审计、审批更新、`asset_version` outbox、`approval` outbox、审批消费 `authz_log` **7 处均为同一事务 id**：

```text
asset_version=1640  lifecycle_event=1640  business_audit=1640
approval=1640  asset_outbox=1640  approval_outbox=1640  consume_audit=1640
```

> `1640` 是本次隔离库的事务 id（xid），只用于证明「同一提交」，不是业务编号；换一次运行会变化，业务追溯仍以 `assetVersionId` / `approvalId` / `requestId` 为准。

**一致性**：事件 `approval_id` = 审批行 `id`；事件 `content_digest` = 审批 `consumed_digest` = 投影 `content_digest`；审批 `consumed_asset_version_id` = 事件 `asset_version_id`；业务审计 `request_id` = 审批消费 `authz_log.data_scope.requestId` = 测试给定的 request id。

### M2-2 全缺席（PASS）

把「特性未启用」落为「发布门禁未放行、发布事务未启动」的两种拒绝。**四类发布业务事实**定义为：投影、生命周期事件、业务成功审计、审批消费引用。

| 子例 | 响应 | 四类业务事实 | 事务外审计（不属于四类，显式计数） |
|---|---|---|---|
| 要求审批的类型未给 `approvalId` | `409 ASSET_APPROVAL_REQUIRED` | 全部不存在；投影仍 `EVALUATED` | permit 审计 1 条；**DENY 0 条**（审批消费前即返回） |
| 审批真实存在但属于另一租户、对本租户不可见 | `404 APPROVAL_NOT_FOUND` | 全部不存在；投影仍 `EVALUATED` | **DENY 1 条**（`safe_reason_code=APPROVAL_NOT_FOUND`，`xmin=1660`，与业务事务不同 xid）；`authz_log` DENY 1 条 |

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

即：审批消费 outbox 已经写入后、资产发布 outbox 才失败，整笔仍回滚，没有半成品。

### M2-4 审计不可改写（PASS，仅应用层）

- **静态**：扫描 `governance/src` 全部 `.ts/.mjs/.js`，对 `asset_audit_event` 的 `UPDATE` / `DELETE FROM` 语句 **0** 条；写入只经 `INSERT`。另核对 `governance/db/*.sql`：只有 `migration-v36-asset-identity-s1.sql` 建表，没有对 `asset_audit_event` 的 UPDATE/DELETE。
- **运行时（前后哈希/序号不变）**：追加一次新的发布事实前，审计链 6 行；追加后 8 行。既有 6 行逐字段（`event_id/chain_id/sequence/tenant_id/prev_event_hash/event_hash/payload_hash`）**完全不变**。同一链 `tenant-a:2026-12-14:a` 的既有序号与哈希前后一致：

| sequence | event_id | event_hash（前=后） | payload_hash（前=后） |
|---|---|---|---|
| 1 | `event_86857ec8-e2b4-4908-960b-bcc6cb0d1615` | `sha256:4a7ee3ec…7bb4` | `sha256:27d8975a…6524` |
| 2 | `event_eabf4ff4-2037-41fe-94f4-dfd60d352b06` | `sha256:a528fc94…3e9c` | `sha256:6ed3a85d…d12c` |
| 3 | `event_df7a5384-2c4e-4b51-b3da-fcf83799bfc5` | `sha256:70b54d09…d997a1` | `sha256:27d8975a…6524` |
| 4 | `event_51e1cabd-be69-4ada-b043-ccf852ecb16a` | `sha256:42a26686…c0c1bb` | `sha256:27d8975a…6524` |
| 5 | `event_ad3ed696-a70e-43d9-9c15-de267cbc6977` | `sha256:56224290…a7f37` | `sha256:cf542a91…7c1ea` |

- **链式完整性**：每条链 `sequence` 从 1 连续递增，`prev_event_hash` 等于前一行的 `event_hash`；新行只追加在尾部。
- **序号不可复用**：以同一 `(chain_id, sequence)` 插入被唯一约束拒绝：`23505 duplicate key value violates unique constraint "asset_audit_event_chain_sequence_key"`。

> **边界（必须按残余理解）**：这里的 PASS 是**应用层**只追加 + 链式哈希 + `(chain_id, sequence)` 唯一约束，**不是数据库权限层强制**。`migration-v72` 只 REVOKE `asset_version` 的内容列，**没有**对 `asset_audit_event`（或其它 append-only 表）收回 `eaagp_app` 的 UPDATE/DELETE。数据库级审计不可改写需要单独的权限迁移，见 §4。

### M2-5 引用完整（PASS）

**先澄清 `asset_version.approval_id` 的适用性**：发布路径（`publishExistingAssetVersion` / `publishConsumingApproval`）**不写** `asset_version.approval_id`；发布事实的审批引用写在 `asset_lifecycle_event.approval_id`。因此本用例不再对该列做恒为 0 的发布悬空检查，改为：

1. 断言 M2-1 的已发布版本 `asset_version.approval_id IS NULL`，真正引用是 `asset_lifecycle_event.approval_id`（`event_id=ale.a87fab73-…4c68` → `approval_id=apr.mxn3veug.a4e2aa8d9aa048e1`）；
2. 用**实际会被写入的列/表**做悬空检查（事件→审批、审批→版本、outbox→审批/版本），并断言 `asset_lifecycle_event.approval_id` 非空行数 ≥ 1，避免检查空转；
3. 新增 **APPROVED 正向子例**：对另一资产消费真实审批并迁移到 `APPROVED`，证明该列在适用路径被写入且可解析：`asset_version.approval_id=apr.mxn3vf7j.d92ec2922eba4a9e` → `approvals.id` 解析成功（`status=CONSUMED`），且 `asset_version.approval_id` 非空行数=1、悬空行数=0。

悬空引用计数（实际写入的列/表）全部为 0：

| 检查 | 结果 |
|---|---|
| 生命周期事件 `approval_id` 找不到审批行 | 0 |
| 审批 `consumed_asset_version_id` 找不到版本行 | 0 |
| `status=CONSUMED` 但消费目标/时间/digest 不完整 | 0 |
| `approval.consumed.v1` outbox 指向不存在的审批 | 0 |
| `asset_version` outbox 指向不存在的版本 | 0 |
| 带 `approval_id` 的生命周期事件行数（防空转） | 2 |

具体一次发布可互解析：`event_id=ale.7dac91b1-9369-4be1-9ef0-96313972f54b` → `approval_id=apr.mxn3vf6c.ce9cb07f08a64309`（`CONSUMED`）→ `asset_version_id=asset.acxbm2.m24@1.0.0`；事件 `content_digest` = 审批 `consumed_digest`，审批 `consumed_action=ast.version.publish`。

## 3. NOT RUN（明确保留）

以下项依赖 `GAPA-R3-01.INTERRUPT`，不在 `ACX-B-M2` 本单范围，本次 **NOT RUN**，不得由本记录推导为通过：

- **M2-6** 提交前中断：进程在提交前中断时没有 Release 行、没有可消费半成品；
- **M2-7** 同一幂等键重试不产生第二份 Release。

## 4. 残余与边界（不构成生产准入）

1. **PG16 未覆盖**：本次在 embedded **PostgreSQL 18.4** 上实跑；任务建议的 `postgres:16` 未执行。不要把本记录当作 PG16 结论；PG16 需在具备 Docker/`postgres:16` 的环境另跑。
2. **数据库级审计不可改写未发放（后续项）**：`migration-v72` 只对 `asset_version` 的内容列 REVOKE，`eaagp_app` 对 `asset_audit_event`（以及其它 append-only 表）仍有表级 UPDATE/DELETE。本单 M2-4 的 PASS 仅是**应用层 + 链式哈希 + `(chain_id, sequence)` 唯一约束**，不暗示数据库级已强制。后续应单独开权限迁移：对 `asset_audit_event` 等 append-only 表 REVOKE UPDATE/DELETE，并把运行时角色切到 `eaagp_app`；该迁移不在本单。
3. **授权/拒绝审计在业务事务之外**：`ASSET_SUBRESOURCE_PERMIT` 与跨租户 `DENY` 审计由授权/拒绝路径在业务事务之外写入（如 M2-2 的 DENY `xmin=1660` 与业务 `1640` 不同），本单的「四类发布业务事实」不包含它们，已显式计数并写明排除原因。
4. **embedded PostgreSQL 18.4 ≠ postgres:16**：环境受限的替代方案，已注明版本；不代表在 postgres:16 上的结论，也不代表生产库结论。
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
| `governance/test/acx-b-m2-consistency.test.mjs` | 独立测试文件，文件名含 `acx-b-m2`；M2-1 ~ M2-5；M2-6/7 以注释和证据 JSON 中的 `notRun` 标注 |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-evidence.json` | 本次实跑的结构化证据（tx id、四类记录、DENY 计数、悬空计数、审计前后哈希样本、APPROVED 子例） |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-branch-rerun.txt` | 分支 `lab/acx-b-m2-consistency` 实跑的完整 stdout（UTF-8，入库） |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-final-run.log` | 首次取证 stdout（本地保留；`*.log` 被 `.gitignore` 忽略，不入库） |

校验和：

```text
sha256  9EB09E2BC40DD9EE70214C33ED37F209F848155199BCCB7EB85C458E3D86BAEB  governance/test/acx-b-m2-consistency.test.mjs
sha256  38FAF084366BF4155A8EB916277121888FC4D31EAC2829419AF746BA27D98276  .tasks/in-progress/ACX-B-M2/acx-b-m2-evidence.json
sha256  9F9BFC2AA83D902E62E94444CFE4FBF01B16531C9AAEFDBFD40D371083AFE847  .tasks/in-progress/ACX-B-M2/acx-b-m2-branch-rerun.txt
sha256  E9B679E6988FCF195F6AE96EB95FA544D65DB54C270620B5454032BE9D549FAF  .tasks/in-progress/ACX-B-M2/acx-b-m2-final-run.log   # 本地保留，不入库
```
