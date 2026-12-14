# ACX-B-M2 一致性验证记录（M2-1 ~ M2-5，lab）

| 项 | 内容 |
|---|---|
| 文档 ID | `ACX-B-M2-VERIFY-2026-12-14` |
| 任务 | ACX-B-M2 一致性验证（B 线最终验收；只加测试/证据，不改产品） |
| 结论 | M2-1 ~ M2-5 在一次性隔离库实跑 **5 passed / 0 failed** |
| 性质 | **LAB 证据**。不是生产准入，不代表 M2 门通过，不启动后续 Release |
| 基线 | `origin/feat/eaagp001-ontology-skill` @ `2fb6352c44c88ee6024c4edc1d5c56225c5d1b97`（已含 `GAPA-R3-01.TXN` `83756ae`，以及 R3-03 / REL-03 / R2-04） |
| 取证时间 | 2026-12-14 17:46 +08:00 |
| 测试文件 | `governance/test/acx-b-m2-consistency.test.mjs`（SHA256 `1D94936A69945D8D82BA974B2BDAB633DDADA59184A682AA91691FE00EC07E17`） |
| 原始证据 | 同目录 `acx-b-m2-evidence.json`、`acx-b-m2-final-run.log` |

> 本记录只证明：在隔离 lab 库中，一次发布提交里「投影 + 生命周期事件 + 业务审计 + 审批消费引用」的原子性、可追溯性、审计只追加和引用完整性。它**不是生产准入**，也不把任何 `NOT RUN` 项改写成通过。

## 1. 环境与复现

任务建议一次性 `postgres:16`。本机 Docker daemon 不可用，按任务允许的故障替代方案使用 **embedded-postgres**：

- Node `v24.19.0`；`governance/package.json` 的 `embedded-postgres@18.4.0-beta.17`；
- 实际服务端版本：**PostgreSQL 18.4**（`postgres (PostgreSQL) 18.4`，Windows x64）。这是与建议 `postgres:16` 的**已披露差异**；
- 数据目录是一次性临时目录，测试结束即删除；不连生产、不连共享库；
- 非 ASCII 用户目录（`C:\Users\刘国良\...`）会让 `initdb` 把 GBK 路径字节写进 UTF8 bootstrap。按任务允许的「ASCII 路径」方案，用 `subst` 盘符 `Z:` 把 `governance/` 映射成 ASCII 路径，再通过 `Z:` 解析 `node_modules` 与 postgres 二进制；
- `AUTH_DISABLED=false`；测试内用 `x-test-auth` / `x-principal` 头注入 SSO 身份，不是生产身份；
- 只用 SEC 审批消费路径（`createApproval` + `/decide` 二票）建立真实审批；不 mock 审批行。

复现命令（Windows lab，非生产）：

```powershell
subst Z: "<repo>/governance"
$env:ACX_B_M2_PGDATA = "Z:\.pgdata-acx-b-m2-<pid>"
$env:ACX_B_M2_EVIDENCE_PATH = "Z:\acx-b-m2-evidence.json"
node --import tsx "Z:\test\acx-b-m2-consistency.test.mjs"
subst Z: /D
```

ASCII/CI 环境可去掉 `subst` 与 `ACX_B_M2_PGDATA`，测试默认在 `governance/test/` 下建一次性数据目录。

实跑尾部（完整日志见本地 `acx-b-m2-final-run.log`；`*.log` 被 `.gitignore` 忽略，不入库）：

```text
✔ acx-b-m2 consistency (9401.0712ms)
ℹ tests 5
ℹ pass 5
ℹ fail 0
```

**分支复跑**：在 `lab/acx-b-m2-consistency`（base `2fb6352c44c88ee6024c4edc1d5c56225c5d1b97`）上用同一命令再次实跑，**5 passed / 0 failed**（8784 ms）。transcript 见 `acx-b-m2-branch-rerun.txt`；审批/事件 ID 是随机 UUID，复跑 ID 与本文 §2 首次取证的 ID 不同，结论一致。

## 2. 用例与证据

### M2-1 正向一致（PASS）

一次带 SEC 审批消费的发布（`POST /api/v1/assets/:id/versions/:version/publish`，`request-id` 由测试显式给出）。四类记录：

| 类 | 表 | 关键值 |
|---|---|---|
| 投影 | `asset_version` | `lifecycle_state=PUBLISHED`，`content_digest=sha256:9d0b40eb…ab89` |
| 生命周期事件 | `asset_lifecycle_event` | `event_id=ale.54158691-5c8c-4aaf-bdfd-88c7c8b7926f`，`event_type=ASSET_VERSION_PUBLISHED`，`approval_id=apr.mxn37ohs.031422586e5c446a` |
| 业务审计 | `asset_audit_event` | `event_id=event_6f1c675b-8afb-4c76-abc3-adbad8beb6d5`，`action=ast.version.publish`，`outcome=SUCCEEDED`，`safe_reason_code=ASSET_VERSION_PUBLISHED`，`request_id=acx-b-m2:m21:9ea09f1b-…ad38` |
| 审批消费引用 | `approvals` | `status=CONSUMED`，`consumed_asset_version_id=asset.acxbm2.m21@1.0.0`，`consumed_digest=sha256:9d0b40eb…ab89`，`consumed_action=ast.version.publish` |

**同一事务（tx id）**：用 PostgreSQL `xmin` 校验，投影更新、生命周期事件、业务审计、审批更新、`asset_version` outbox、`approval` outbox、审批消费 `authz_log` **7 处均为同一事务 id**：

```text
asset_version=1640  lifecycle_event=1640  business_audit=1640
approval=1640  asset_outbox=1640  approval_outbox=1640  consume_audit=1640
```

> `1640` 是本次隔离库的事务 id（xid），只用于证明「同一提交」，不是业务编号；换一次运行会变化，业务追溯仍以 `assetVersionId` / `approvalId` / `requestId` 为准。

**一致性**：事件 `approval_id` = 审批行 `id`；事件 `content_digest` = 审批 `consumed_digest` = 投影 `content_digest`；审批 `consumed_asset_version_id` = 事件 `asset_version_id`；业务审计 `request_id` = 审批消费 `authz_log.data_scope.requestId` = 测试给定的 request id。

### M2-2 全缺席（PASS）

把「特性未启用」落为「发布门禁未放行、发布事务未启动」的两种拒绝：

| 子例 | 响应 | 结果 |
|---|---|---|
| 要求审批的类型未给 `approvalId` | `409 ASSET_APPROVAL_REQUIRED` | 四类业务事实全部不存在；投影仍是 `EVALUATED` |
| 审批真实存在但属于另一租户、对本租户不可见 | `404 APPROVAL_NOT_FOUND` | 四类业务事实全部不存在；投影仍是 `EVALUATED` |

四类缺席逐项断言：无 `ASSET_VERSION_PUBLISHED` 事件、无 `ASSET_VERSION_PUBLISHED` 业务审计、审批保持 `APPROVED` 且 `consumed_at/consumed_*` 为空、无 `asset.version.published.v1` 与 `approval.consumed.v1` outbox。

**口径说明**：授权路径自己的 `ASSET_SUBRESOURCE_PERMIT` 审计（`asset_audit_event` 内）不是这四类业务事实；它由 `authorizeSubresource` 在业务事务之外写入，故 M2-2 不计入、也不把它冒充为发布事实。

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

### M2-4 审计不可改写（PASS）

- **静态**：扫描 `governance/src` 全部 `.ts/.mjs/.js`，对 `asset_audit_event` 的 `UPDATE` / `DELETE FROM` 语句 **0** 条；写入只经 `INSERT`。另核对 `governance/db/*.sql`：只有 `migration-v36-asset-identity-s1.sql` 建表，没有对 `asset_audit_event` 的 UPDATE/DELETE。
- **运行时（前后哈希/序号不变）**：追加一次新的发布事实前，审计链 6 行；追加后 8 行。既有 6 行逐字段（`event_id/chain_id/sequence/tenant_id/prev_event_hash/event_hash/payload_hash`）**完全不变**。同一链 `tenant-a:2026-12-14:a` 的既有序号与哈希前后一致：

| sequence | event_id | event_hash（前=后） | payload_hash（前=后） |
|---|---|---|---|
| 1 | `event_4548ea9b-a661-416b-91e8-23646bc35b17` | `sha256:f8fd878f…f96fcb` | `sha256:27d8975a…d896524` |
| 2 | `event_6f1c675b-8afb-4c76-abc3-adbad8beb6d5` | `sha256:bc632b2c…b7ef48` | `sha256:8bc9d758…f532a3` |
| 3 | `event_e943cafd-4638-4546-b869-2f5bb7d235f0` | `sha256:685690df…27dbdf` | `sha256:27d8975a…d896524` |
| 4 | `event_c9676885-470d-40ab-b9fe-a70b25f550e3` | `sha256:141108bf…bf3f10` | `sha256:27d8975a…d896524` |
| 5 | `event_24fe8aac-908d-468f-91c0-b1f31e6aaadf` | `sha256:2bbe4732…af56d3` | `sha256:cf542a91…7c1ea` |

- **链式完整性**：每条链 `sequence` 从 1 连续递增，`prev_event_hash` 等于前一行的 `event_hash`；新行只追加在尾部。
- **序号不可复用**：以同一 `(chain_id, sequence)` 插入被唯一约束拒绝：`23505 duplicate key value violates unique constraint "asset_audit_event_chain_sequence_key"`。

### M2-5 引用完整（PASS）

六类悬空引用计数全部为 0：

| 检查 | 结果 |
|---|---|
| 生命周期事件 `approval_id` 找不到审批行 | 0 |
| 审批 `consumed_asset_version_id` 找不到版本行 | 0 |
| `status=CONSUMED` 但消费目标/时间/digest 不完整 | 0 |
| `asset_version.approval_id` 找不到审批行 | 0 |
| `approval.consumed.v1` outbox 指向不存在的审批 | 0 |
| `asset_version` outbox 指向不存在的版本 | 0 |

具体一次发布可互解析：`event_id=ale.99823789-d9cd-4a72-a7fa-0e7c6dddf7e4` → `approval_id=apr.mxn37ovi.c03285a4b2fe4d71`（`CONSUMED`）→ `asset_version_id=asset.acxbm2.m24@1.0.0`；事件 `content_digest` = 审批 `consumed_digest`，审批 `consumed_action=ast.version.publish`。

## 3. NOT RUN（明确保留）

以下项依赖 `GAPA-R3-01.INTERRUPT`，不在 `ACX-B-M2` 本单范围，本次 **NOT RUN**，不得由本记录推导为通过：

- **M2-6** 提交前中断：进程在提交前中断时没有 Release 行、没有可消费半成品；
- **M2-7** 同一幂等键重试不产生第二份 Release。

## 4. 残余与边界（不构成生产准入）

1. **数据库级审计不可改写未由本单发放**：`migration-v72-asset-version-content-revoke.sql` 只对 `asset_version` 的内容列 REVOKE，未对 `asset_audit_event` REVOKE UPDATE/DELETE；`eaagp_app` 仍有表级 UPDATE/DELETE。本单验证的是**应用层只追加 + 链式哈希 + `(chain_id, sequence)` 唯一约束**，不是数据库权限层拒绝改写。若需要数据库级禁止 UPDATE/DELETE，必须另开权限迁移单（不在本单）。
2. **授权审计在业务事务之外**：`authorizeSubresource` 的 `ASSET_SUBRESOURCE_PERMIT` 审计与业务事务不是同一 xid；本单的「四类」不包含它，避免把它冒充为发布事实。
3. **embedded PostgreSQL 18.4 ≠ postgres:16**：环境受限的替代方案，已注明版本；不代表在 postgres:16 上的结论，也不代表生产库结论。
4. 测试数据库是**一次性隔离库**，不连生产、不设置生产开关、不改 `governance/src/pdp.ts`、`node-agent/*`、RIT/session/交付链路。
5. 本记录不关闭 M2 门，不启动发布，不把「验证通过」写成生产准入。

## 5. 交接触发核对

本单只新增测试与证据，**未触发**任务约定的交接触发：

- 未修改 `governance/src/pdp.ts`；
- 未修改 `node-agent/*`；
- 未修改 RIT / session / 交付链路；
- 未暴露 B-1 / 证书 / RIT 缺陷，未要求生产库或开关变更。

## 6. 交付文件

| 文件 | 说明 |
|---|---|
| `governance/test/acx-b-m2-consistency.test.mjs` | 独立测试文件，文件名含 `acx-b-m2`；M2-1 ~ M2-5；M2-6/7 以注释和证据 JSON 中的 `notRun` 标注 |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-evidence.json` | 本次实跑的结构化证据（tx id、四类记录、悬空计数、审计前后哈希样本） |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-branch-rerun.txt` | 分支 `lab/acx-b-m2-consistency` 复跑的完整 stdout（UTF-8，入库） |
| `.tasks/in-progress/ACX-B-M2/acx-b-m2-final-run.log` | 首次取证 stdout（本地保留；`*.log` 被 `.gitignore` 忽略，不入库） |

> 交付说明：本单文件由 worker worktree 产出；实跑基线是 mainline `2fb6352c44c88ee6024c4edc1d5c56225c5d1b97`。合并时必须落到该基线（或更新后的主线），不能在旧 `porcupinefish` 基线上运行此测试（旧基线没有 `publishConsumingApproval` 等 R3-01.TXN 入口）。

校验和：

```text
sha256  1D94936A69945D8D82BA974B2BDAB633DDADA59184A682AA91691FE00EC07E17  governance/test/acx-b-m2-consistency.test.mjs
sha256  8C76325DFFD22640BD5BAE13CAF338AC157605B801820C5AAD4BA3736327F598  .tasks/in-progress/ACX-B-M2/acx-b-m2-evidence.json
sha256  999DBAD54EBA6AB6E111974695D86E7C24618889F7EBC65D2CFE35357E650D0B  .tasks/in-progress/ACX-B-M2/acx-b-m2-branch-rerun.txt
sha256  E9B679E6988FCF195F6AE96EB95FA544D65DB54C270620B5454032BE9D549FAF  .tasks/in-progress/ACX-B-M2/acx-b-m2-final-run.log   # 本地保留，不入库
```
