-- PackageRelease asymmetric signing metadata (idempotent).
ALTER TABLE package_release ADD COLUMN IF NOT EXISTS signature_algorithm TEXT;
ALTER TABLE package_release ADD COLUMN IF NOT EXISTS signature_key_id TEXT;
ALTER TABLE package_release ADD COLUMN IF NOT EXISTS signed_at TIMESTAMPTZ;
