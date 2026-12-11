-- D-14 / SEC S7（2026-11-13）：派发唯一键改为 (tenant_id, dispatch_key)；dispatch_key 格式不变。
-- 不同租户同 dispatch_key 可共存；去掉跨租户撞键 409。attempt 表随之带 tenant_id，复合外键。
-- 可重复执行：每个 ADD CONSTRAINT 之前先 DROP ... IF EXISTS；注意本文件不得含 DO 块（测试按分号切分语句）。

ALTER TABLE market_dispatch_attempt ADD COLUMN IF NOT EXISTS tenant_id TEXT;
UPDATE market_dispatch_attempt a SET tenant_id = d.tenant_id
  FROM market_trigger_dispatch d WHERE a.tenant_id IS NULL AND d.dispatch_key = a.dispatch_key;
UPDATE market_dispatch_attempt SET tenant_id = 'default' WHERE tenant_id IS NULL;
ALTER TABLE market_dispatch_attempt ALTER COLUMN tenant_id SET NOT NULL;

ALTER TABLE market_dispatch_attempt DROP CONSTRAINT IF EXISTS market_dispatch_attempt_dispatch_key_fkey;
ALTER TABLE market_dispatch_attempt DROP CONSTRAINT IF EXISTS market_dispatch_attempt_tenant_dispatch_fkey;
ALTER TABLE market_dispatch_attempt DROP CONSTRAINT IF EXISTS market_dispatch_attempt_dispatch_key_attempt_no_key;
ALTER TABLE market_dispatch_attempt DROP CONSTRAINT IF EXISTS market_dispatch_attempt_tenant_dispatch_attempt_key;
ALTER TABLE market_dispatch_attempt DROP CONSTRAINT IF EXISTS market_dispatch_attempt_pkey;
ALTER TABLE market_trigger_dispatch DROP CONSTRAINT IF EXISTS market_trigger_dispatch_pkey;

ALTER TABLE market_trigger_dispatch ADD CONSTRAINT market_trigger_dispatch_pkey PRIMARY KEY (tenant_id, dispatch_key);
ALTER TABLE market_dispatch_attempt ADD CONSTRAINT market_dispatch_attempt_pkey PRIMARY KEY (tenant_id, attempt_key);
ALTER TABLE market_dispatch_attempt ADD CONSTRAINT market_dispatch_attempt_tenant_dispatch_attempt_key
  UNIQUE (tenant_id, dispatch_key, attempt_no);
ALTER TABLE market_dispatch_attempt ADD CONSTRAINT market_dispatch_attempt_tenant_dispatch_fkey
  FOREIGN KEY (tenant_id, dispatch_key) REFERENCES market_trigger_dispatch(tenant_id, dispatch_key) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_market_dispatch_run ON market_trigger_dispatch(tenant_id, run_id);
CREATE INDEX IF NOT EXISTS idx_market_dispatch_task ON market_trigger_dispatch(tenant_id, task_id);
