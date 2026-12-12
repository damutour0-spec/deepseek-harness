-- GAPA-R2-01: legacy asset id/version -> authoritative AssetVersion map (expand-only, append-only).
--
-- Purpose:
--   The legacy single-table `asset` (id + version) must not stay the second source of
--   truth for Release references. This migration adds one append-only mapping table so a
--   legacy pair can be traced to the authoritative `asset_definition` / `asset_version`
--   rows and to the digest captured when the pair was mapped.
--
-- Boundaries:
--   1. Additive only: one new table, one read view, indexes. No column/constraint change
--      on `asset`, `asset_definition` or `asset_version`; no row is rewritten, dropped or
--      re-versioned here.
--   2. The table is append-only by design. A row is never UPDATEd or DELETEd. If a pair is
--      remapped later (e.g. an authoritative version appears after the first pass), the
--      mapper appends the next `mapping_revision`; `legacy_asset_version_map_current`
--      exposes the latest revision per pair.
--   3. `UNMAPPED` rows carry no authoritative target and no digest. They are the separate
--      unmapped list; a Release reference must fail closed instead of using them.
--   4. No PL/pgSQL, no trigger, no silent RULE: the shared migration runner splits on ';'
--      and strips '--' comment lines, so this file stays plain DDL.
--   5. Re-running the file is safe (IF NOT EXISTS / CREATE OR REPLACE VIEW).

CREATE TABLE IF NOT EXISTS legacy_asset_version_map (
  legacy_asset_id          TEXT NOT NULL,
  legacy_version           TEXT NOT NULL,
  legacy_kind              TEXT,
  authoritative_asset_id   TEXT,
  authoritative_version_id TEXT,
  content_digest           TEXT,
  mapping_status           TEXT NOT NULL CHECK (mapping_status IN ('MAPPED','UNMAPPED')),
  mapping_revision         INTEGER NOT NULL DEFAULT 1 CHECK (mapping_revision >= 1),
  mapped_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  mapped_by                TEXT NOT NULL DEFAULT 'system:legacy-asset-map',
  notes                    TEXT,
  PRIMARY KEY (legacy_asset_id, legacy_version, mapping_revision),
  CONSTRAINT legacy_asset_version_map_target_check CHECK (
    (mapping_status = 'MAPPED'
      AND authoritative_asset_id IS NOT NULL
      AND authoritative_version_id IS NOT NULL
      AND content_digest IS NOT NULL
      AND content_digest <> '')
    OR
    (mapping_status = 'UNMAPPED'
      AND authoritative_asset_id IS NULL
      AND authoritative_version_id IS NULL
      AND content_digest IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_legacy_asset_version_map_status
  ON legacy_asset_version_map(mapping_status, mapped_at DESC);

CREATE INDEX IF NOT EXISTS idx_legacy_asset_version_map_authority
  ON legacy_asset_version_map(authoritative_version_id)
  WHERE authoritative_version_id IS NOT NULL;

-- Latest revision per legacy pair is the only row a reader may consume.
CREATE OR REPLACE VIEW legacy_asset_version_map_current AS
SELECT DISTINCT ON (legacy_asset_id, legacy_version)
  legacy_asset_id,
  legacy_version,
  legacy_kind,
  authoritative_asset_id,
  authoritative_version_id,
  content_digest,
  mapping_status,
  mapping_revision,
  mapped_at,
  mapped_by,
  notes
FROM legacy_asset_version_map
ORDER BY legacy_asset_id, legacy_version, mapping_revision DESC;
