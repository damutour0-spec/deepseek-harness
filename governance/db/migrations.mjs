// Explicit dependency order shared by every isolated database verification.
export const migrations = [
  'schema.sql',
  'migration-p2.sql',
  'migration-v31.sql',
  'migration-v31-node.sql',
  'migration-v31-detailed.sql',
  'migration-v31-detailed2.sql',
  'migration-v31-events.sql',
  'migration-v31-lease.sql',
  'migration-v31-mtls.sql',
  'migration-v31-orgsync.sql',
  'migration-v31-sample.sql',
  'migration-v31-runtime-hardening.sql',
  'migration-v31-release-signing.sql',
  'migration-v31-outbox-hardening.sql',
  'migration-v31-auth-hardening.sql',
  'migration-v31-assignment-authority.sql',
  'migration-v31-asset-production.sql',
  'migration-v31-domain-studios.sql',
  'migration-v31-context-studio.sql',
  'migration-v31-task-context.sql',
  'migration-v31-context-delivery.sql',
  'migration-v31-tenant-authz.sql',
  'migration-v31-studio-backends.sql',
  'migration-p2-tool-dependencies.sql',
  'migration-v31-skill-manifest.sql',
  'migration-v31-sec-resource-revocation.sql',
  'migration-v31-review-hold.sql',
  'migration-v31-resource-tool-events.sql',
  'migration-v31-flt-dsh-resource.sql',
  'migration-v31-automation-dispatch.sql',
  'migration-v31-automation-dispatch-tenant-key.sql',
  'migration-v31-flt-tool-state-sync-failed.sql',
  'migration-v32-sec-approvals.sql',
  'migration-v32-rbr-evaluation-binding.sql',
  // T4-MKT：Listing/Revision（S1）与 UsageGrant / 组织岗位投影（S2，TC-P1-IMPL-MKT-01）。
  // 此前 market-listing 未登记在共享顺序里，仅由 market-listing 测试手动追加；本期一并登记。
  'migration-v31-market-listing.sql',
  'migration-v31-market-grant.sql',
  // T4-DELIV S3.2/S3.3：会话 / SessionManifest / SessionLease / Ready 证据（E-01～E-03 持久化）。
  'migration-v32-deliv-session.sql',
  // SEC PEP/PDP 补齐 + SEC-ADR-09 六段键 IdempotencyRecord（expand；旧全局键表不动）。
  'migration-v33-sec-pdp-idempotency.sql',
  // EAAGP-003 S0 D-02：审批状态词表映射（INVALIDATED→STALE、WITHDRAWN→REVOKED、新增 CONSUMED）。
  'migration-v34-sec-approval-status.sql',
  // EAAGP-003 S0 D-06：IdempotencyRecord Schema expand（FAILED_RETRYABLE/FAILED_FINAL、response_body_ref、legacy_state、expires_at）。
  'migration-v34-sec-idempotency-expand.sql',
  // EAAGP-003 S1：role_assignment 租户化（expand tenant_id + 索引 + user_tenants 权威回填 + global quarantine；
  // 主键 (user_id, role) 保留，swap 二期再切 (tenant_id, user_id, role)）。
  'migration-v35-role-assignment-tenant.sql',
  // EAAGP-001 S1：资产身份／目录 expand（canonical_kind、revision、ShareGrant、AssetAuditEvent）。
  // 只服务 /api/v1/assets* + /api/v1/asset-shares + /api/v1/asset-audit-events；legacy /assets 不改。
  'migration-v36-asset-identity-s1.sql',
  // EAAGP-002 B 阶段（非闭包增量）：RoleDefinition definition_json / revision / 审计 revision 历史。
  // 不创建闭包、frozen、packageDigest 列；C 阶段闭包冻结另行 expand。
  'migration-v37-rbr-role-definition.sql',
  // EAAGP-001 S2：asset_version 生命周期（ACTIVE/DEPRECATED、replacedBy、deprecatedAt/By/Reason）。
  // expand only：历史版本按默认 ACTIVE 保留，冻结正文与 content_digest 不改写。
  'migration-v38-asset-version-lifecycle.sql',
  // EAAGP-001 S3：Tool runtimeBinding、Connector 秘密引用元数据、发现运行／建议、分层健康。
  // 复用既有 connector / connector_metadata_snapshots / connector_change_proposals，不建第二套事实源。
  'migration-v39-tool-connector-s3.sql',
  // EAAGP-001 S5：本体精确版本（terms / relations / imports / mappings / review events / candidates）。
  // 与既有 ontology-studio 草稿级数据并存，不影响旧路由。
  'migration-v40-ontology-s5.sql',
  // EAAGP-003 S4：审批 round/rbr_round_id expand，新增 action_execution 与 rbr_approval_round。
  'migration-v41-sec-action-execution.sql',
  // EAAGP-003 S5：离线租约 lease-v2（offline_lease / lease_usage / lease_quarantine），policy_lease 只 expand。
  'migration-v42-offline-lease-v2.sql',
  // EAAGP-003 S6：AuditEvent 链 / AuditCheckpoint / ExportJob（含缺锚点不得 VERIFIED 的 CHECK）。
  'migration-v43-audit-export.sql',
  // EAAGP-001 S4：Schema 精确版本、import 闭包、方向性 validation 与字段术语绑定。
  // 依赖 S5 的 ontology_terms（termVersionId）与既有 asset_version.schema。
  'migration-v44-schema-s4.sql',
  // EAAGP-001 S6：Variant kind/parentDigest、VariantRevision、Conflict 与唯一 materializationKey。
  'migration-v45-variant-s6.sql',
  // EAAGP-001 S7：依赖边元数据、持久化 Closure、只读 ImpactAnalysis/Item。
  'migration-v46-dependency-s7.sql',
  // EAAGP-001 S8：AssetCandidate、Transformation、Review、RegressionEvidence、Handoff。
  'migration-v47-candidate-s8.sql',
  // DSH 发起会话（T3）：flt_dsh_resource.owner_user_id，使 E-01 能在服务端校验「用户 ↔ 资源」授权。
  'migration-v48-resource-owner.sql',
  // E3-7：产物评估的结构化资产闭包（版本/摘要/评估 id），供审批与追溯使用。
  'migration-v49-artifact-closure.sql',
  // EAAGP-C2-LEASE / C2-1：TaskRun ↔ SessionLease 绑定（expand-only）。
  // market_lease 增 last_renewed_at / renewal_grace_until / lease_generation；新增 task_run_lease_binding
  // 与部分唯一索引 (task_run_id) WHERE status='ACTIVE'。依据 docs/contracts/lease-generation.md §2.4/§3.2。
  'migration-v50-task-run-lease-binding.sql',
  // EAAGP-P1E305-OBSERVABILITY / OBS-2（task-21）：TaskRun ↔ DSH Runtime Session 关联（expand-only）。
  // task_run 增 runtime_session_ref / runtime_session_status / runtime_started_at / runtime_ended_at
  // 与 (session_id, created_at DESC) 索引；历史不回填，缺失由读侧 null + reason 表达。
  // 依据 docs/contracts/session-observability.md §9.1/§9.2。
  'migration-v51-runtime-session-link.sql',
  // EAAGP-PHASE1-CLOSURE / task-44：authorization_decisions 查询索引（expand-only）。
  // 新增 (resource) / ((environment->>'sessionId')) / (subject) 三个索引，服务 OBS 详情
  // loadAuthorizationDecision 的 OR 查询；仅索引，不改列/约束/语义。
  // 依据 docs/contracts/session-observability.md §4.3.5（含 EXPLAIN 评估结论）。
  'migration-v52-authz-decision-indexes.sql',
  // EAAGP-PHASE2-P0 / P0-2：Asset Model V2（expand-only）。
  // 新增 asset_type / asset_type_schema / asset_type_evaluator / asset_type_adapter / asset_artifact /
  // asset_permission / asset_lifecycle_event；asset_version/asset_definition/asset_drafts/asset_dependencies
  // 加可空列；首批类型（Ontology/Tool/Knowledge/Skill）种子 + 旧数据回填（只填 NULL，不改写冻结内容）。
  // 依据 docs/planning/P0-1-对象边界与契约冻结.md §2.1/§5.2/§9.1/§13；
  // 事件名见 docs/contracts/asset-lifecycle-events.md。
  'migration-v53-phase2-asset-v2.sql',
  // EAAGP-PHASE2-P0 / P0-4：Ontology 冻结到交付（expand-only）。
  // 新增 ontology_spec（AssetVersion 的类型详情快照：compiled JSON + source/compiled/content digest + toolRefs 闭包）
  // 与 session_ontology_load（loadReport 的 ONTOLOGY 条目持久化）。
  // 不覆盖 P0-2 已注册的 asset_type_schema（eaagp.ontology/v1 仍为骨架；正式 JSON Schema 见 P0-3 契约与代码常量）。
  // 依据 docs/planning/P0-4-Ontology-交付设计输入.md §1/§2/§7；
  // 契约见 docs/contracts/phase2-ontology-artifact-delivery.md。
  'migration-v54-phase2-ontology-delivery.sql',
  // EAAGP-PHASE2-P0 / P0-5b：节点 capability 上报（expand-only）。
  // node 增 capabilities JSONB（默认 '[]'），heartbeat 写入；DELIV 按节点能力 gate ONTOLOGY 下发。
  // 依据 docs/contracts/phase2-ontology-artifact-delivery.md §2.2/§5。
  'migration-v55-phase2-node-capabilities.sql',
  // EAAGP-PHASE2-P0 / P0-7 前置（task-69）：ERP 审计事件持久化（expand-only）。
  // 新增 erp_audit_event（只追加 + prev_chain_hash/chain_hash 哈希链 + event_id 内容寻址幂等），
  // 服务读/写工具的审计追溯与整链验证；不改 audit_event / authorization_decisions。
  // 依据 docs/contracts/phase2-erp-mcp-adapter.md §6.5 / §14.5；
  // 部署与回滚见 docs/ops/p0-7-deploy-runbook.md。
  'migration-v56-p07-erp-audit-persistence.sql',
  // EAAGP-PHASE2-P0 / P0-7 E2E-2（task-81）：ERP 写幂等持久化（expand-only）。
  // 新增 erp_write_idempotency（幂等键主键 + payload_hash + 首次 result_json + 过期清理）；
  // 写服务在治理 DB 可用时默认使用，替代进程内内存（重启/多实例一致性）。
  // 依据 docs/contracts/phase2-erp-mcp-adapter.md §6.4、E2E-2 记录 D11。
  'migration-v57-p07-erp-write-idempotency.sql',
  // EAAGP-PHASE2-P1 / P1-7：Runtime Identity（RIT）+ 双撤销 + 审计 actor 六字段（expand-only）。
  // node 增 revocation_epoch（默认 1）；新增 runtime_identity_revocation / runtime_audit_event；
  // erp_audit_event 补 runtime_identity/session_id/task_id/grant_id/delegated_by。
  // 依据 docs/contracts/phase2-p1-runtime-identity-audit.md §3.3/§5、ADR-0018；
  // 部署与回滚见 docs/ops/p1-7-runtime-identity-runbook.md。
  // 注意：P1-2 的 asset-type 迁移为 v58，与本文件无依赖；合并顺序不改变本迁移语义。
  'migration-v59-phase2-runtime-identity.sql',
  // EAAGP-PHASE2-P1 / P1-2（tool-asset-v2）：Tool 资产统一治理链路（expand-only）。
  // 追加 asset_type context/mcp-server、asset_type_schema eaagp.tool/v2 + knowledge/v2 + context/v1 +
  // mcp-server/v1、P1 evaluator/adapter；knowledge.manifest_type KB→KNOWLEDGE（数据更新，可回滚）；
  // tool_invocations 追加 tenant/session/task/tool/decision/result/digest 列与索引（P0 表 0 写入方接线）。
  // 不修改 migration-v53 已注册的 P0 骨架 schema 行。依据 docs/contracts/phase2-p1-tool-model.md、
  // docs/contracts/phase2-p1-asset-unified-contract.md §2/§6。
  'migration-v58-p1-asset-types.sql',
  // EAAGP-PHASE2-P1 / P1-3：Knowledge Index Build 派生投影（expand-only）。
  // 新增 knowledge_index_build（Version 1:N Build；content/manifest/buildSpec/engineConfig digest、
  // 状态机 PENDING..PUBLISHED/DEPRECATED/FAILED/VERIFY_FAILED、幂等键、验证探针/证据）与
  // knowledge_index_build_event（append-only 生命周期事件）。不改 v53/v58 的资产类型与版本表语义。
  // 依据 docs/contracts/phase2-p1-knowledge-model.md §5/§6、ADR-0015；
  // 部署与回滚见 docs/ops/p1-knowledge-v60-migration.md。
  'migration-v60-knowledge-index-build.sql',
  // EAAGP-PHASE2-P1 / P1-6：MKT Application + Subscription（expand-only）。
  // 新增 market_application / market_subscription；market_grant 加可空 application_id / subscription_id
  // 反向投影列（历史行 NULL）。不新增 SEC 审批 kind，不改 approvals*；Grant/Subscription 都不替代 PDP。
  // 依据 docs/contracts/phase2-p1-mkt-sec-run.md §2.2/§2.5/§6、ADR-0017。
  // 部署/回滚见 docs/ops/p1-6-mkt-application-subscription-runbook.md。
  'migration-v61-p1-mkt-application-subscription.sql',
  // EAAGP-PHASE2-P1 / P1-4：Context Provider 资产化（expand-only）。
  // context_provider_definitions 追加可空列 asset_id / asset_version_id / provider_ref / delivery；
  // source_kind 允许值追加 ragflow-index；新增资产/版本/ref 索引。历史 provider 行保持 NULL（不自动回填，
  // 新 Session fail-closed CONTEXT_PROVIDER_ASSET_UNBOUND；受控回填走治理 API）。
  // 依据 docs/contracts/phase2-p1-asset-unified-contract.md §5.1、ADR-0019。
  // 部署/回滚见 docs/ops/p1-4-context-provider-runbook.md。
  'migration-v62-p1-context-provider-assets.sql',
  // EAAGP-PHASE2-P1 / P1-10（D4）：knowledge/context 正式 JSON Schema 收紧（同版本一次性 UPDATE）。
  // `eaagp.knowledge/v2` / `eaagp.context/v1` 改为 additionalProperties:false + 必填完整 +
  // x-p02-skeleton:false；不新增 schema 版本，P0 骨架行（knowledge/v1）只读保留。
  // 依据 docs/contracts/phase2-p1-contract-errata-2026-11-25.md §4；
  // 回滚说明与 v58 前值登记见迁移文件末尾注释。
  'migration-v63-p1-knowledge-context-schema-tighten.sql',
  // EAAGP-PHASE2-P1 / D3（P1-C4a）：租户级配置覆盖（expand-only）。
  // 新增 tenant_config（tenant_id + config_key 主键、JSONB value、revision/updated_at/updated_by/note），
  // 读侧优先级「租户覆盖 > 全局 env > 内置默认」；只建表，不写任何租户行、不改 env、不改既有默认值。
  // 依据 docs/adr/0022-tenant-config-override.md、docs/ops/d3-tenant-config-implementation.md。
  'migration-v64-p1-tenant-config.sql',
  // U-11：TaskRun 产物元数据与来源撤权（expand-only）。
  // 新增 task_run_artifact(run_id, digest, ref, retention, classification) 与
  // task_run_source_grant（仅撤权时插入）。不改 task_run 既有列，不把 input/result 当作授权产物。
  // run.task.read 只读元数据；产物字节仍属未登记的 run.artifact.read。
  'migration-v65-task-run-artifact.sql',
  // GAPA-R1-04：SEC 审批消费目标（expand-only）。
  // approvals 追加可空 consumed_asset_version_id / consumed_digest / consumed_action /
  // consumed_resource / consumed_approver_id。不改历史审批正文，不把已消费行改回未消费。
  // 受控资产生命周期在消费成功后才写既有 Release/发布投影。
  'migration-v66-sec-approval-consumption.sql',
  // GAPA-R1-04 package release：审批消费目标区分 PackageRelease 与 AssetVersion。
  // 追加可空 consumed_package_release_id，并替换 v66 的 CHECK，使两类目标互斥。
  // 不把 package id 写入 consumed_asset_version_id，不改历史审批正文。
  'migration-v67-package-release-approval-consumption.sql',
  // GAPA-M1-6.2: tenant-scope modeling sessions (expand-only).
  'migration-v68-modeling-session-tenant.sql',
  // PackageRelease 专用 SEC kind：只扩展 approval_type / subject_type CHECK。
  'migration-v69-package-release-approval-kind.sql',
  // GAPA-R2-01：旧单表 asset(id, version) → 权威 asset_definition / asset_version 对照表（expand-only）。
  // 新增 append-only 表 legacy_asset_version_map + 最新 revision 视图；只追加对照行，不改写旧 asset 与
  // asset_version 冻结内容/digest。未映射、目标缺失、Digest 漂移在读取侧失败关闭。
  // 依据 .tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md §4.1 GAPA-R2-01；
  // 设计/回滚见 docs/assets/legacy-asset-version-map.md。
  'migration-v70-legacy-asset-version-map.sql',
  // ACX-A-TYPE-SCHEMA.SEED：补上 asset_type.code=schema 类型注册行与 eaagp.schema/v1 骨架 schema
  // （expand-only）。Schema 的类型化配置 dialect=json-schema / dialectVersion=2020-12 以类型 schema
  // 的 x-schema-dialect / x-schema-dialect-version 声明，不改变 schema_details 写路径；manifest_type
  // 保持 NULL（Schema 不是 SessionManifest 条目）。依据 m2-task-plan-20261212.md §4.1。
  'migration-v71-acx-a-type-schema-seed.sql',
  // GAPA-R2-02.DB-IMMUTABLE：非所有者角色 eaagp_app 不能 UPDATE asset_version 内容列，
  // 也不能 DELETE asset_version。投影列仍可 UPDATE。角色由 ensureEaagpAppRole 在应用本文件前
  // 创建（已存在则跳过），所以本文件只含可重放的 GRANT/REVOKE。mfg 是表所有者，所有者绕过这些
  // REVOKE。运行时改用 eaagp_app 连接是后续部署步骤，不在本迁移、不碰生产。
  'migration-v72-asset-version-content-revoke.sql',
  // GAPA-R3-01.DELIVER：消费侧投递回执（inbox），不是第二套 Outbox。
  // outbox_events 仍由业务事务写；投递进程只读它，成功副作用与回执同事务，失败保留待重试。
  'migration-v73-outbox-delivery.sql',
  // ACX-A-REL-03：校验通过后才插入的可消费发布指针。不含对象字节，不含生命周期事务。
  'migration-v74-artifact-release-pointer.sql',
  // AC-M2 item 110（GAPA-R2-02 follow-up）：对 eaagp_app 收回已确认的审计/追加事实表的
  // UPDATE、DELETE、TRUNCATE，保留 SELECT/INSERT 与 outbox_events 的 relay UPDATE。
  // 角色仍由 ensureEaagpAppRole 在应用权限迁移前确保；不写进 SQL 文件。
  'migration-v75-audit-append-only-revoke.sql',
  // item 127：冻结版本记下草稿修订号，供 SKILL 回归夹具按 draft_revision 绑定。
  // 编号是 v76，紧跟 item 110 的 migration-v75-audit-append-only-revoke.sql，中间不空号。
  // 本文件不依赖 v75：asset_version 自 v31 起就存在，语句是 ADD COLUMN IF NOT EXISTS。
  // 「先应用审计 v75、再应用本文件」和「迁移子集里没有 v75、只应用本文件」都可以。
  // expand-only。不写入 content_digest，不把 source_variant_revision 当作草稿修订。
  // 该列只在 INSERT 时写入，不加入 v72 的投影 UPDATE 授权。
  'migration-v76-asset-version-draft-revision.sql',
  // item 125：eaagp_app 不能 UPDATE skill.content_digest。编号是 v77，紧跟 v76。
  // 表级 UPDATE 先收回，再把 UPDATE 授回除 content_digest 以外的列。SELECT / INSERT 保留。
  // 不改 v72 / v75 / v76。角色仍由 ensureEaagpAppRole 在应用本文件前确保。
  // 单独重放 v72 会把表级 UPDATE 授回去，所以 v77 必须留在 v72 之后。
  'migration-v77-skill-content-digest-revoke.sql',
  // GAPC-P0-02：新 RolePackage 的 dependency_manifest（Ontology 闭包）。可空，不回填，不改 content_digest。
  // 不改 v72 / v75 / v76 / v77。旧行保持 NULL，不得当成已对账。
  'migration-v78-role-package-authority-manifest.sql',
  // GAPC-P0-03：listing revision 是否经服务器回读对账。NOT NULL DEFAULT false。
  // 已有行保持 false，不回填 true。不改 v72–v78。只依赖 v31 的 market_listing_revision，
  // 所以跳过 v78 的子集，以及 p17 在 v59 之后的后半段，都可以应用本文件。
  'migration-v79-market-listing-authority-reconciled.sql',
  // ACX-RUN-TD-02：RUN 域 Task Definition 聚合（task_definition / task_definition_version）
  // 与 TaskRun 固定事实列（task_definition_version_id + digest 快照，expand-only，不回填）。
  // 编号是 v80，紧跟 v79（GAPC-P0-03，已合入主线）：v78（P0-02）→ v79（P0-03）→ v80（TD-02），
  // 无空号/重复/乱序。不改 v72–v79 文本。旧 task_run 行保持 NULL，只读兼容；dispatch/start 失败关闭。
  'migration-v80-task-definition.sql',
  // GAPC-P0-06：Assignment 保存 Grant 创建时快照 + 观察投影（expand-only，可空，不回填）。
  // 编号 v81，紧跟 v80；不写回填、不改 v72–v80 文本。新写入路径要求快照列非空。
  'migration-v81-runtime-assignment-grant-snapshot.sql',
  // GAPC-P0-06：Assignment 唯一键替换（swap）：旧 (runtime_instance_id, role_id) 退役，
  // 新 (runtime_instance_id, grant_id, subject_id)；与新写入/ON CONFLICT 目标同一发布。
  'migration-v82-runtime-assignment-grant-unique.sql',
  // PR-B Phase 1（IM / WebSDK / /pad）：expand-only，紧跟 v82，不改 v72-v82 文本。
  // 增补 oauth_login_state.redirect_path 及 IM 映射/投递/深链撤销、WebSDK ticket/session、
  // /pad 工位登记/会话/QR 一次性消费/查询幂等表。
  'migration-v83-prb-im-websdk-pad-phase1.sql',
];

// v72、v75、v77 的 GRANT/REVOKE 对象都依赖同一个 eaagp_app 角色。
// 迁移器在应用这些文件前调用 ensureEaagpAppRole。单条 CREATE ROLE，无 PL/pgSQL。
// 角色已存在时不再创建，因此整套迁移可以再执行。mfg 仍是表所有者并绕过这些权限。
// 把运行时连接改成 eaagp_app 是部署步骤，不在这里做。
export const EAAGP_APP_ROLE = 'eaagp_app';
export const EAAGP_APP_ROLE_MIGRATION = 'migration-v72-asset-version-content-revoke.sql';
export const EAAGP_APP_AUDIT_REVOKE_MIGRATION = 'migration-v75-audit-append-only-revoke.sql';
export const EAAGP_APP_SKILL_DIGEST_REVOKE_MIGRATION = 'migration-v77-skill-content-digest-revoke.sql';
export const EAAGP_APP_PRB_PRIVILEGE_MIGRATION = 'migration-v83-prb-im-websdk-pad-phase1.sql';
export const EAAGP_APP_ROLE_MIGRATIONS = [
  EAAGP_APP_ROLE_MIGRATION,
  EAAGP_APP_AUDIT_REVOKE_MIGRATION,
  EAAGP_APP_SKILL_DIGEST_REVOKE_MIGRATION,
  EAAGP_APP_PRB_PRIVILEGE_MIGRATION,
];

export async function ensureEaagpAppRole(client, file = EAAGP_APP_ROLE_MIGRATION) {
  if (!EAAGP_APP_ROLE_MIGRATIONS.includes(file)) return;
  const existing = await client.query("SELECT 1 FROM pg_roles WHERE rolname = 'eaagp_app'");
  if (existing.rowCount === 0) {
    await client.query('CREATE ROLE eaagp_app NOLOGIN');
  }
}
