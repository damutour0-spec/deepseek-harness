-- AC-M2 item 110 / GAPA-R2-02 follow-up: DB-level append-only privilege closure for eaagp_app.
--
-- QA gap from GAPA-R2-02: v72 only revoked UPDATE on asset_version content columns and
-- DELETE on asset_version from eaagp_app. Audit and append-only fact tables still had
-- UPDATE and DELETE granted by v72's blanket GRANT ... ON ALL TABLES. This file revokes
-- UPDATE, DELETE and TRUNCATE from the non-owner application role eaagp_app on the
-- confirmed audit / append-only tables listed below. SELECT and INSERT stay granted
-- (v72 granted them; this file does not take them away).
--
-- Role and owner:
--   mfg owns the tables and is a superuser. Owners and superusers bypass GRANT/REVOKE.
--   These statements therefore do not constrain mfg. Runtime switching to eaagp_app is
--   still a later deployment step, not this migration; no production change is made here.
--   The role is created by governance/db/migrations.mjs ensureEaagpAppRole (NOLOGIN, no
--   password), not by this file. No PL/pgSQL, no trigger, no RULE, no DO block.
--
-- Confirmed revoked tables (audit / event chain / decision evidence / append-only fact):
--   asset_audit_event              asset audit hash chain, INSERT/SELECT only
--   asset_lifecycle_event          authoritative lifecycle history, append-only
--   audit_event                    EAAGP-003 audit event chain, v43: app role INSERT/SELECT
--   audit_checkpoint               audit chain checkpoint, v43: app role INSERT/SELECT
--   erp_audit_event                ERP audit hash chain, v56: append-only
--   runtime_audit_event            P1-7 runtime-side audit, INSERT/SELECT only
--   authorization_decisions        PDP allow/deny decision evidence, INSERT/SELECT only
--   authz_log                      authorization audit log, INSERT/SELECT only
--   run_ledger                     run ledger / audit, INSERT/SELECT only
--   approval_decisions             approver decision rows, INSERT/SELECT only
--   gate_decisions                 artifact evaluation gate decision evidence, INSERT/SELECT only
--   sec_resource_revocation_decision  two-person revocation decision rows, INSERT/SELECT only
--   flt_resource_access_event      resource gate access audit, v31: append-only
--   flt_resource_attestation       resource attestation history, v31: append-only
--   knowledge_index_build_event    index build lifecycle events, v60: append-only
--   legacy_asset_version_map       legacy-to-authoritative map, v70: append-only
--   role_definition_revision       role definition revision snapshots, v37: append-only
--   schema_imports                 frozen Schema import edges, INSERT/SELECT only
--   ontology_imports               frozen Ontology import edges, INSERT/SELECT only
--   ontology_mapping_reviews       ontology mapping review history, v40: append-only
--   lease_quarantine               offline lease quarantine evidence, v42: append-only
--   outbox_deliveries              delivery inbox receipts, v73: INSERT/SELECT only
--   market_ready_evidence          signed Ready evidence rows, INSERT/SELECT only
--   normalized_run_event           normalized run evidence, INSERT ... ON CONFLICT DO NOTHING
--   artifact_release_pointer       verified consumable release pointer, INSERT/SELECT only
--   candidate_regression_evidence  candidate regression evidence rows, INSERT/SELECT only
--
-- Deliberately NOT revoked here (see docs/ops/eaagp-app-role.md for the full inventory):
--   outbox_events                  relay UPDATEs status/sent_at/retry_count/last_error
--   approvals, approval_nonce, action_execution, rbr_approval_round
--                                  state-machine/replay rows require UPDATE (or DELETE)
--   export_job, schema_validations, schema_field_bindings
--                                  workflow / validation state requires UPDATE
--   flt_resource_tool_event        flt-tool-events.ts UPDATEs tool_state_sync_* columns
--   lease_usage                    no explicit append-only contract; deferred pending owner decision
--   task_cancel_request, session_ontology_load, variant_revisions, etc.
--                                  not audit/append-only contracts, or mutable projections
--
-- Boundaries:
--   No data change, no DROP, no trigger, no RULE, no PL/pgSQL, no DO block.
--   The shared runner strips '--' comments and splits on ';', then applies these
--   statements in one transaction. GRANT/REVOKE are idempotent; replaying this file is
--   safe. Migration order matters: replaying v72 after v75 would re-grant UPDATE/DELETE
--   to eaagp_app on these tables, so any manual replay must run v72 first and v75 after.
--
-- Rollback note (comment only, not executed): do not restore UPDATE or DELETE on these
--   audit / append-only tables. A missed legitimate projection column or table is fixed
--   forward by a later migration that grants only that column/table, with a Human decision.

REVOKE UPDATE, DELETE, TRUNCATE ON TABLE asset_audit_event FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE asset_lifecycle_event FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_event FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_checkpoint FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE erp_audit_event FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE runtime_audit_event FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE authorization_decisions FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE authz_log FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE run_ledger FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE approval_decisions FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE gate_decisions FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE sec_resource_revocation_decision FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE flt_resource_access_event FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE flt_resource_attestation FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE knowledge_index_build_event FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE legacy_asset_version_map FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE role_definition_revision FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE schema_imports FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE ontology_imports FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE ontology_mapping_reviews FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE lease_quarantine FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE outbox_deliveries FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE market_ready_evidence FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE normalized_run_event FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE artifact_release_pointer FROM eaagp_app;
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE candidate_regression_evidence FROM eaagp_app;
