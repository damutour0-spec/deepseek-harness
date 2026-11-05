-- v3.1 five-layer asset model + role four objects (stage 1.1, additive; does not touch existing asset/preset tables)
-- Five layers: Asset(asset_definition) -> AssetVersion(asset_version) -> Variant -> BuildArtifact -> PackageRelease
-- Roles: RoleDefinition -> RolePackage -> BuildArtifact -> PackageRelease
-- Idempotent; safe to re-run.

-- 1. asset definition (logical identity, no version)
CREATE TABLE IF NOT EXISTS asset_definition (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL,
  name            TEXT NOT NULL,
  owner           TEXT,
  tenant_id       TEXT NOT NULL DEFAULT 'default',
  current_version TEXT,
  status          TEXT NOT NULL DEFAULT 'draft',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. asset version (immutable content)
CREATE TABLE IF NOT EXISTS asset_version (
  id              TEXT PRIMARY KEY,
  asset_id        TEXT NOT NULL REFERENCES asset_definition(id),
  version         TEXT NOT NULL,
  content_digest  TEXT,
  schema          JSONB,
  deps            JSONB DEFAULT '[]',
  acl             JSONB DEFAULT '{}',
  eval_status     TEXT,
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (asset_id, version)
);

-- 3. variant (derivation rule, fixed parent version)
CREATE TABLE IF NOT EXISTS variant (
  id                TEXT PRIMARY KEY,
  asset_id          TEXT NOT NULL REFERENCES asset_definition(id),
  parent_version_id TEXT NOT NULL REFERENCES asset_version(id),
  overlay           JSONB DEFAULT '{}',
  merge_rules       JSONB DEFAULT '{}',
  applicable_scope  JSONB DEFAULT '{}',
  owner             TEXT,
  status            TEXT NOT NULL DEFAULT 'draft',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. role definition (editable)
CREATE TABLE IF NOT EXISTS role_definition (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  owner       TEXT,
  tenant_id   TEXT NOT NULL DEFAULT 'default',
  status      TEXT NOT NULL DEFAULT 'draft',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. role package (runtime-neutral immutable composition)
CREATE TABLE IF NOT EXISTS role_package (
  id                   TEXT PRIMARY KEY,
  role_id              TEXT NOT NULL REFERENCES role_definition(id),
  version_label        TEXT NOT NULL,
  runtime_requirements JSONB DEFAULT '{}',
  assets               JSONB DEFAULT '{}',
  policies             JSONB DEFAULT '{}',
  evaluation           JSONB DEFAULT '{}',
  content_digest       TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. build artifact (runtime-specific immutable)
CREATE TABLE IF NOT EXISTS build_artifact (
  id                  TEXT PRIMARY KEY,
  role_package_id     TEXT NOT NULL REFERENCES role_package(id),
  runtime_type        TEXT NOT NULL DEFAULT 'dsh',
  runtime_version     TEXT,
  compiler_version    TEXT,
  profile_bundle_refs JSONB DEFAULT '[]',
  dependency_manifest JSONB DEFAULT '{}',
  content_digest      TEXT,
  build_log_ref       TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 7. package release (approval + rollout + rollback)
CREATE TABLE IF NOT EXISTS package_release (
  id                            TEXT PRIMARY KEY,
  artifact_id                   TEXT NOT NULL REFERENCES build_artifact(id),
  content_digest                TEXT,
  evaluation_run_id             TEXT,
  approved_by                   TEXT,
  approved_at                   TIMESTAMPTZ,
  signature                     TEXT,
  target_selector               JSONB DEFAULT '{}',
  rollout_policy                JSONB DEFAULT '{}',
  rollback_policy               JSONB DEFAULT '{}',
  status                        TEXT NOT NULL DEFAULT 'draft',
  previous_successful_release_id TEXT,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 8. request idempotency (Idempotency-Key)
CREATE TABLE IF NOT EXISTS request_idempotency (
  key        TEXT PRIMARY KEY,
  response   JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
