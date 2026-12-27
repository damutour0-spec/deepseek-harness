# eaagp_app 角色与部署前提

状态：v72（`asset_version` 列级收回）已在 PR #83 准备；v75（审计 / 追加表 DB 级收口，AC-M2 item 110）在本分支准备；v77（`skill.content_digest` 列级收回，item 125）在本分支准备。运行时还没有改连这个角色。本文不授权生产变更。

## 角色

`eaagp_app` 是非所有者应用角色。属性是 `NOLOGIN`，没有口令，不是超级用户，不能建库、不能建角色、不能绕过 RLS。

`mfg` 仍是 `deploy/docker-compose.yml` 里的 `POSTGRES_USER`，也是表所有者。所有者和超级用户绕过 `GRANT` / `REVOKE`。因此这些权限只约束 `eaagp_app`，不约束 `mfg`。

## 谁创建角色

角色不写在 `governance/db/migration-v72-asset-version-content-revoke.sql`、`migration-v75-audit-append-only-revoke.sql` 或 `migration-v77-skill-content-digest-revoke.sql` 里。`governance/db/migrations.mjs` 的 `ensureEaagpAppRole` 在应用权限迁移（v72、v75 与 v77）之前查 `pg_roles`。没有 `eaagp_app` 才执行这一条：

```sql
CREATE ROLE eaagp_app NOLOGIN
```

没有 PL/pgSQL。角色已经存在就跳过，所以整套迁移可以再执行。v72、v75 与 v77 都只保留 `GRANT` / `REVOKE`。

`governance/scripts/migrate-up.mjs` 和会整文件执行迁移的测试运行器都在读到 v72、v75、v77 时调用这个函数。

## 这个迁移实际收紧的范围

### v72：`asset_version`

只针对 `asset_version`：

- `eaagp_app` 不能 `UPDATE` 内容列：`schema`、`deps`、`acl`、`source`、`content_digest`、`compiled_digest`、`source_digest`、`asset_type_code`、`type_schema_version`。未冻结行和已冻结行一样。
- `eaagp_app` 不能 `DELETE asset_version`。
- 投影列仍可 `UPDATE`：`status`、`lifecycle_state`、`lifecycle_state_at`、`eval_status`、`approval_id`、`replaced_by_version_id`、`deprecated_at`、`deprecated_by`、`deprecation_reason`、`lifecycle_revision`。
- `INSERT` 仍可写入全部列，包括内容列。

### v77：`skill.content_digest`

只针对旧表 `skill` 的 `content_digest`：

- `eaagp_app` 不能 `UPDATE skill.content_digest`。直接更新得到 `42501`。
- 表级 `UPDATE` 先收回，再把 `UPDATE` 授回其余列：`id`、`name`、`description`、`when_to_use`、`content`、`version`、`source_run_id`、`status`、`updated_at`。应用仍可改技能正文和版本。
- `SELECT` 与 `INSERT` 保留。`INSERT` 仍可写入 `content_digest`。`DELETE` 不在本卡收回。
- `mfg` 不受影响。本迁移不碰生产，也不把运行时连接改成 `eaagp_app`。

单独重放 v72 会把 `skill` 的表级 `UPDATE` 授回去。重放时按顺序先 v72，再 v75，再 v77。

### v75：审计 / 追加表

`migration-v75-audit-append-only-revoke.sql` 对 `eaagp_app` 收回下列表的 `UPDATE`、`DELETE`、`TRUNCATE`；`SELECT`、`INSERT` 仍保留（由 v72 的整库授权继续有效）：

| 表 | 判断依据 |
|---|---|
| `asset_audit_event` | ASSET 唯一审计链，哈希链；应用只 `INSERT` / `SELECT` |
| `asset_lifecycle_event` | 生命周期权威历史，契约明确追加写；应用只 `INSERT` / `SELECT` |
| `audit_event` | EAAGP-003 审计事件链；v43 明确应用角色只需 `INSERT` / `SELECT` |
| `audit_checkpoint` | 审计链 checkpoint；v43 明确应用角色只需 `INSERT` / `SELECT` |
| `erp_audit_event` | ERP 只追加哈希链；v56 明确应用只需 `INSERT` / `SELECT` |
| `runtime_audit_event` | P1-7 运行侧审计；应用只 `INSERT` / `SELECT` |
| `authorization_decisions` | PDP 允许/拒绝决策证据，逐请求追加；应用只 `INSERT` / `SELECT` |
| `authz_log` | 授权决策审计日志；应用只 `INSERT` / `SELECT` |
| `run_ledger` | 运行台账 / 审计；应用只 `INSERT` / `SELECT` |
| `approval_decisions` | 审批决定行；已决策记录不修改，只追加新决策 |
| `gate_decisions` | 产物评估门禁决定证据；`asset-production.ts` 只 `INSERT`，读路径只 `SELECT`，契约以评估行 + `gate_decisions` 作为审计证据 |
| `sec_resource_revocation_decision` | 资源吊销双人复核决定行；应用只 `INSERT` / `SELECT` |
| `flt_resource_access_event` | 资源门禁访问审计；v31 明确 append-only |
| `flt_resource_attestation` | 资源证明历史；v31 明确 append-only |
| `knowledge_index_build_event` | Index Build 生命周期事件；v60 明确 append-only |
| `legacy_asset_version_map` | 旧 ID 到权威版本对照表；v70 明确 append-only，重映射追加下一 `mapping_revision` |
| `role_definition_revision` | 角色定义修订快照；v37 明确 append-only |
| `schema_imports` | 精确版本 Schema 导入边；写入只 `INSERT ... ON CONFLICT DO NOTHING`，无 UPDATE/DELETE 路径 |
| `ontology_imports` | 精确版本 Ontology 导入边；写入只 `INSERT ... ON CONFLICT DO NOTHING`，无 UPDATE/DELETE 路径 |
| `ontology_mapping_reviews` | Ontology 映射评审历史；v40 明确评审事件追加、不覆盖 |
| `lease_quarantine` | 离线租约缺口 / 超界证据；v42 明确只追加、不删除 |
| `outbox_deliveries` | 消费侧投递回执（inbox）；v73 只 `INSERT ... ON CONFLICT DO NOTHING` |
| `market_ready_evidence` | 签名 Ready 证据行；只 `INSERT` / `SELECT`，重复请求按幂等键拒绝或复用 |
| `normalized_run_event` | 归一化运行证据事件；只 `INSERT ... ON CONFLICT DO NOTHING` |
| `artifact_release_pointer` | 校验通过后追加的可消费发布指针；同幂等键不覆盖已提交指针 |
| `candidate_regression_evidence` | Candidate 回归证据；v47 语义「追加记录」，`regression-evidence.ts` 与读路径只 `SELECT` / `INSERT`，唯一键 `(candidate_id, evidence_digest)` |

以下表**故意不撤**（如果以后要撤，需要新的判断和人审决定）：

| 表 | 不撤的原因 |
|---|---|
| `outbox_events` | Relay 需要 `UPDATE status` / `sent_at` / `retry_count` / `last_error`；它是可重试队列，不是只追加审计表。误撤会打断投递 |
| `approvals`、`approval_nonce`、`action_execution`、`rbr_approval_round` | 状态机 / 消费 / 清理需要 `UPDATE`（`approval_nonce` 还需要 `DELETE` 淘汰旧 nonce） |
| `export_job`、`schema_validations`、`schema_field_bindings` | 工作流 / 校验进度与绑定状态需要 `UPDATE` |
| `flt_resource_tool_event` | 事件载荷追加，但 `flt-tool-events.ts` 会 `UPDATE tool_state_sync_failed_at` / `tool_state_sync_error`；整表撤 `UPDATE` 会打断失败标记。若要收口，应另开一卡按 v72 方式只授予这两列并撤 `DELETE` |
| `lease_usage` | 当前 `governance/src` 没有中心写入方，也没有明确的只追加契约；结果列是否需要后补 `UPDATE` 未定，留待单独决定 |
| `task_cancel_request`、`session_ontology_load`、`review_task`、`studio_review_decisions` 等 | 请求 / 投影 / 状态可更新，或不是审计追加事实 |
| 其他不可变版本 / 产物行（如 `variant_revisions`、`market_listing_revision`） | 属于资产模型版本内容，不是本次「审计 / 追加事实」收口范围；本卡不改它们的授权 |

`flt_resource_tool_event`、`lease_usage` 以及未来新增的审计 / 追加表仍由 v72 的默认授权获得 `UPDATE` / `DELETE`。`ALTER DEFAULT PRIVILEGES` 仍按 v72 保持四项授权，因此新增审计表必须在后续迁移里显式 `REVOKE`，不能只依赖旧迁移。

## 重放顺序

v72 先对全库 `GRANT SELECT, INSERT, UPDATE, DELETE`，v75 再对上面 26 张表收回 `UPDATE` / `DELETE` / `TRUNCATE`，v77 再收回 `skill.content_digest` 的 `UPDATE`。共享迁移列表按 v72、v75、v76、v77 的顺序执行，v75 与 v77 也可重复执行。不要在生产手工只重放 v72：那会把 v75 已收回的 `UPDATE` / `DELETE`，以及 v77 已收回的 `skill` 表级 `UPDATE`，重新授给 `eaagp_app`。需要重放时按迁移顺序先 v72，再 v75，再 v77。

## 部署前提

把运行时连接从 `mfg` 改成 `eaagp_app` 是部署事项，不是这几条迁移。

部署时才做这些事，而且不在迁移文件里写口令：

1. 给 `eaagp_app` 打开 `LOGIN`，口令放在部署配置，不进 git。
2. 把治理面的 `DATABASE_URL` 改成这个角色。在此之前，应用仍以 `mfg` 连接，所有者绕过仍然存在，内容列与审计表的保护还没有落到运行中的连接上。
3. 不要在生产上为了验证这些迁移而手工 `CREATE ROLE` 或重放迁移。迁移器会确保角色并按顺序应用。

本次没有改 `deploy/docker-compose.yml`，没有改生产 `DATABASE_URL`，没有给角色加口令。

## 后续项

- 运行时连接切换到 `eaagp_app` 仍是后续部署步骤。
- 账号分离方案见 [item94-mfg-eaagp-app-account-separation-plan.md](item94-mfg-eaagp-app-account-separation-plan.md)，L3 切换与秒级回滚 runbook 见 [item94-l3-switch-rollback-runbook.md](item94-l3-switch-rollback-runbook.md)，隔离演练见 [item94-phase1-pg16-account-drill-20261225.md](item94-phase1-pg16-account-drill-20261225.md)。
- `flt_resource_tool_event` 可按列级收口（保留两列同步失败标记的 `UPDATE`，撤 `DELETE` 与其他列 `UPDATE`），需要单独立卡。
- `lease_usage` 是否属于只追加事实需 Owner 决定。
- 新增审计 / 追加表必须在新增迁移里显式 `REVOKE`。

## 误伤

`REVOKE` 已经生效、旧 `UPDATE` 得到 `42501` 时，按 [gapa-r2-02-recovery.md](gapa-r2-02-recovery.md) 向前修投影。默认不回滚，不把内容列加回可更新名单，不恢复 `DELETE`。审计 / 追加表同样默认不恢复 `UPDATE` / `DELETE`；若某条合法写入被误伤，向前用只授予必要列 / 表的迁移修复，并由 Human 决定。那份说明不发放 `UPDATE`。
