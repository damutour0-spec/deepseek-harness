-- EAAGP-003 S0 D-06（li 2026-11-17 拍板）：IdempotencyRecord Schema expand。
--   1) state 增 FAILED_RETRYABLE / FAILED_FINAL，保留一期 FAILED 为只读兼容值
--   2) responseBodyRef：新增 response_body_ref 列（正文仍内联在 response_body，引用按主键稳定生成）
--   3) legacyState：要求 NOT_LEGACY（不再允许 NULL），历史 LEGACY_QUARANTINED 保留
--   4) expiresAt：写入保留期（默认 now + 24h；代码侧 IDEMPOTENCY_RECORD_TTL_MS 可覆盖）
-- 不替换 001 资产前缀语义、不改旧表 request_idempotency（P0-2）。
-- 全部为可重跑的增量语句（测试 runner 按分号切分并去掉注释，不能用 DO 块）。

ALTER TABLE idempotency_record ADD COLUMN IF NOT EXISTS response_body_ref TEXT;

ALTER TABLE idempotency_record DROP CONSTRAINT IF EXISTS idempotency_record_state_check;
ALTER TABLE idempotency_record ADD CONSTRAINT idempotency_record_state_check CHECK (state IN ('IN_PROGRESS','SUCCEEDED','FAILED_RETRYABLE','FAILED_FINAL','UNKNOWN','FAILED')) NOT VALID;
ALTER TABLE idempotency_record VALIDATE CONSTRAINT idempotency_record_state_check;

ALTER TABLE idempotency_record ALTER COLUMN legacy_state SET DEFAULT 'NOT_LEGACY';
UPDATE idempotency_record SET legacy_state = 'NOT_LEGACY' WHERE legacy_state IS NULL;
ALTER TABLE idempotency_record ALTER COLUMN legacy_state SET NOT NULL;

ALTER TABLE idempotency_record DROP CONSTRAINT IF EXISTS idempotency_record_legacy_check;
ALTER TABLE idempotency_record ADD CONSTRAINT idempotency_record_legacy_check CHECK (legacy_state IN ('NOT_LEGACY','LEGACY_QUARANTINED')) NOT VALID;
ALTER TABLE idempotency_record VALIDATE CONSTRAINT idempotency_record_legacy_check;

ALTER TABLE idempotency_record ALTER COLUMN expires_at SET DEFAULT (now() + interval '24 hours');
UPDATE idempotency_record SET expires_at = created_at + interval '24 hours' WHERE expires_at IS NULL;

UPDATE idempotency_record SET response_body_ref = 'idempotency_record:' || id::text WHERE response_body_ref IS NULL AND response_body IS NOT NULL;

CREATE INDEX IF NOT EXISTS idempotency_record_expiry_idx ON idempotency_record (expires_at) WHERE expires_at IS NOT NULL;
