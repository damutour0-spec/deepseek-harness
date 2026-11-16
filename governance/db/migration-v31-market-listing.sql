-- T4-MKT S1: Listing / ListingRevision backend skeleton (D1 / D2).
-- Additive only. No Grant / Subscription tables. No asset binaries (D1).
-- visibility is reserved for OQ-05 (still open): default NULL / inert; S1 has no API switch.
-- Revision numbers use scheme A (lrev_001 draft, first submit lrev_002); pending OQ-12 confirmation.
-- Actions mkt.listing.create/update/submit/unlist and mkt.catalog.read are pending SEC freeze
-- (action-registry v2 status=proposed). Do not treat mkt.listing.read as registered.
-- Feature flag for rollback: market.listing.enabled (env MARKET_LISTING_ENABLED).

CREATE TABLE IF NOT EXISTS market_listing (
  id                       TEXT PRIMARY KEY,
  tenant_id                TEXT NOT NULL,
  status                   TEXT NOT NULL DEFAULT 'DRAFT',
  current_revision_no      TEXT,
  current_revision_digest  TEXT,
  publisher_id             TEXT NOT NULL,
  title                    TEXT,
  edition                  TEXT,
  summary                  TEXT,
  domain                   TEXT,
  visibility               TEXT,
  cas_version              INTEGER NOT NULL DEFAULT 1,
  unlisted_at              TIMESTAMPTZ,
  unlist_reason            TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT market_listing_status CHECK (status IN (
    'DRAFT', 'IN_REVIEW', 'PUBLISHED', 'REJECTED', 'UNLISTED'
  ))
);

CREATE INDEX IF NOT EXISTS idx_market_listing_tenant_status
  ON market_listing (tenant_id, status, created_at DESC);

-- ListingRevision: 条目 / Agent 能力包 metadata. This is not a 岗位 (org position);
-- there is no position / orgPosition field on the listing itself (H1-P1-1).
CREATE TABLE IF NOT EXISTS market_listing_revision (
  id                       TEXT PRIMARY KEY,
  listing_id               TEXT NOT NULL REFERENCES market_listing(id),
  tenant_id                TEXT NOT NULL,
  revision_no              TEXT NOT NULL,
  revision_digest          TEXT NOT NULL,
  cas_version              INTEGER NOT NULL DEFAULT 1,
  status                   TEXT NOT NULL DEFAULT 'DRAFT',
  title                    TEXT,
  edition                  TEXT,
  summary                  TEXT,
  domain                   TEXT,
  tags                     JSONB NOT NULL DEFAULT '[]'::jsonb,
  scenarios                JSONB NOT NULL DEFAULT '[]'::jsonb,
  owner_display            TEXT,
  support_info             JSONB,
  license_source           TEXT,
  role_package_id          TEXT,
  package_digest           TEXT,
  release_id               TEXT,
  release_content_digest   TEXT,
  evaluation_run_id        TEXT,
  evaluation_digest        TEXT,
  screenshot_refs          JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_frozen            BOOLEAN,
  dependencies_closed      BOOLEAN,
  evaluation_status        TEXT,
  execution_modes          TEXT,
  capability_manifest      JSONB,
  runtime_requirements     JSONB,
  automation_spec          JSONB,
  risk_profile             JSONB,
  data_scopes              JSONB NOT NULL DEFAULT '[]'::jsonb,
  submitted_at             TIMESTAMPTZ,
  submitted_by             TEXT,
  approval_id              TEXT,
  payload_hash             TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (listing_id, revision_no),
  CONSTRAINT market_listing_revision_status CHECK (status IN (
    'DRAFT', 'SUBMITTED', 'SUPERSEDED'
  )),
  CONSTRAINT market_listing_revision_screenshot_refs_is_array
    CHECK (jsonb_typeof(screenshot_refs) = 'array')
);

CREATE INDEX IF NOT EXISTS idx_market_listing_revision_listing
  ON market_listing_revision (tenant_id, listing_id, revision_no);
