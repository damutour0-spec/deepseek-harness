-- GAPA-R2-02.DB-IMMUTABLE: column privileges for asset_version (lab only).
--
-- HD-3 option A, confirmed for this card: content columns are not UPDATEable
-- after INSERT, for every version row, not only rows already marked frozen.
-- The non-owner application role is eaagp_app. This file does not create it.
-- governance/db/migrations.mjs ensureEaagpAppRole checks pg_roles and, when
-- the role is missing, runs one CREATE ROLE eaagp_app NOLOGIN statement
-- before this file is applied. There is no PL/pgSQL. This file only GRANTs
-- the ordinary table privileges the application uses today, then takes
-- UPDATE away from the content columns and takes DELETE away from the table.
-- Projection columns stay UPDATEable. GRANT and REVOKE are idempotent, so
-- this file can be applied again.
--
-- Role and owner:
--   mfg is the database user in deploy/docker-compose.yml and the migration
--   owner. A table owner and a superuser bypass GRANT and REVOKE. These
--   statements therefore do not constrain mfg. Protection applies only to
--   eaagp_app. The migrator ensures the role. Runtime should connect as
--   eaagp_app. Switching the pool is a later deployment step: it is not this
--   card, and this card does not touch production. The role is NOLOGIN with
--   no password. A password must not be added to this file. LOGIN and the
--   password belong to that later deployment step.
--
-- Content columns (REVOKE UPDATE), from the accepted GAPA-R0-02 list, checked
-- against migration-v31.sql, migration-v31-asset-production.sql,
-- migration-v53-phase2-asset-v2.sql:
--   schema, deps, acl, source, content_digest, compiled_digest, source_digest,
--   asset_type_code, type_schema_version.
--   asset_definition.asset_type_code is not a version content column.
--
-- Projection columns (GRANT UPDATE), from the same list plus the deprecation
-- columns written by asset-lifecycle.ts and assets/version-lifecycle.ts:
--   status, lifecycle_state, lifecycle_state_at, eval_status, approval_id,
--   replaced_by_version_id, deprecated_at, deprecated_by, deprecation_reason,
--   lifecycle_revision.
--
-- Why both a table-level REVOKE UPDATE and a column-level REVOKE UPDATE:
--   A column-level REVOKE does not remove a table-level UPDATE privilege.
--   The table-level UPDATE is revoked, then UPDATE is granted back only on
--   the projection columns. The column-level REVOKE names the content columns
--   so they are not left with a column grant. Identity columns (id, asset_id,
--   version, created_by, created_at, draft_id, source_variant_id,
--   source_variant_revision, compiler_version) are not in the projection
--   grant. INSERT still writes every column, including content columns.
--
-- Boundaries:
--   No data change, no DROP, no trigger, no RULE, no PL/pgSQL, no DO block.
--   The shared runner strips '--' comments and splits on ';', then runs each
--   file in one transaction. Role creation stays in the migrator so a second
--   pass of this file does not hit "role eaagp_app already exists".
--   Default is not to grant the content-column UPDATE or the table DELETE
--   back. Widening that is a separate Human decision.
--
-- Rollback note (comment only, not executed): do not restore UPDATE on the
-- content columns and do not restore DELETE on asset_version. A missed
-- projection column is fixed by a later GRANT of that projection column only.

GRANT USAGE ON SCHEMA public TO eaagp_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO eaagp_app;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO eaagp_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO eaagp_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO eaagp_app;

REVOKE UPDATE ON TABLE asset_version FROM eaagp_app;

REVOKE DELETE ON TABLE asset_version FROM eaagp_app;

REVOKE UPDATE (
  schema,
  deps,
  acl,
  source,
  content_digest,
  compiled_digest,
  source_digest,
  asset_type_code,
  type_schema_version
) ON TABLE asset_version FROM eaagp_app;

GRANT SELECT, INSERT ON TABLE asset_version TO eaagp_app;

GRANT UPDATE (
  status,
  lifecycle_state,
  lifecycle_state_at,
  eval_status,
  approval_id,
  replaced_by_version_id,
  deprecated_at,
  deprecated_by,
  deprecation_reason,
  lifecycle_revision
) ON TABLE asset_version TO eaagp_app;
