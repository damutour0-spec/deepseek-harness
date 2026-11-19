-- FLT D-14：tool_state 同步失败可追踪标记（事件已落库，失败不影响上报）
ALTER TABLE flt_resource_tool_event
  ADD COLUMN IF NOT EXISTS tool_state_sync_failed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS tool_state_sync_error TEXT;

CREATE INDEX IF NOT EXISTS idx_flt_tool_event_sync_failed
  ON flt_resource_tool_event (event_id)
  WHERE tool_state_sync_failed_at IS NOT NULL;
