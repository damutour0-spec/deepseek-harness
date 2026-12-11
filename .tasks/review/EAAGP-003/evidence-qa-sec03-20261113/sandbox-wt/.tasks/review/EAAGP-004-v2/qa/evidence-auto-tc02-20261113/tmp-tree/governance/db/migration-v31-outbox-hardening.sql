-- Reliable Outbox delivery metadata (idempotent).
ALTER TABLE outbox_events ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
ALTER TABLE outbox_events ADD COLUMN IF NOT EXISTS last_error TEXT;
CREATE INDEX IF NOT EXISTS idx_outbox_pending_ready ON outbox_events(status, available_at);
