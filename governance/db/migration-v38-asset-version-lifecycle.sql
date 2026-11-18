-- EAAGP-001 S2（Draft 冻结 / 不可变版本 / 版本生命周期）expand migration.
-- Additive only: asset_version lifecycle columns + index. Frozen content is never
-- rewritten; historical rows keep their content_digest and become ACTIVE by default.
-- Re-running this file is safe: every statement uses IF NOT EXISTS / column defaults,
-- which the full-migration replay test relies on.
--
-- Design: .tasks/review/EAAGP-001/implementation-slices.md S2 (deprecate / reference
-- protection) and architecture-design-package.md 6.1. The immutable-content triggers
-- called for by the design slice are NOT added here (the shared migration runner splits
-- on ';' and cannot carry PL/pgSQL bodies); reference protection is enforced in the
-- service layer and recorded in the S2 implementation report as NOT RUN for DB triggers.

-- 1. Lifecycle state (ACTIVE -> DEPRECATED is one-way; no hard delete).
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DEPRECATED'));

-- 2. Replacement pointer: self-referencing FK (row must exist) + no self-replacement.
--    Column-level constraints are skipped by IF NOT EXISTS on re-run, so replay is safe.
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS replaced_by_version_id TEXT REFERENCES asset_version(id) CHECK (replaced_by_version_id IS NULL OR replaced_by_version_id <> id);
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS deprecated_at TIMESTAMPTZ;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS deprecated_by TEXT;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS deprecation_reason TEXT;
ALTER TABLE asset_version ADD COLUMN IF NOT EXISTS lifecycle_revision INTEGER NOT NULL DEFAULT 1;

-- 3. lifecycle lookup/guard index (list versions by lifecycle state).
CREATE INDEX IF NOT EXISTS idx_asset_version_lifecycle ON asset_version(asset_id, status);
