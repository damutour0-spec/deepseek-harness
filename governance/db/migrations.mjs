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
];
