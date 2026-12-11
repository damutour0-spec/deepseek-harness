-- EAAGP-P1E305-OBSERVABILITY / OBS-2（task-21）：会话 ↔ DSH Runtime Session 关联（expand-only）。
--
-- 契约（权威）：docs/contracts/session-observability.md §9.1（v51 定稿）、§4.2 #7、§9.2。
-- 语义：
--   * 一个 task_run 至多关联一个 DSH runtime session（0..1），因此用列而不是独立 link 表；
--   * runtime_session_ref 只能由 node-agent 显式上报，**不得**从 task_run.result.events[*].sessionId 推断
--     （实测该字段是 taskId，不是 DSH runtime session；见契约 §2.1 #4 / F2）；
--   * 历史数据不回填：既有行四列保持 NULL，读侧以 null + RUNTIME_SESSION_NOT_RECORDED 表达。
--
-- 约束：只加列/建索引；不改名、不删除既有列；不改变状态机、CHECK 与写入语义。
-- 注：测试 runner 按分号切分并剥离注释，因此不使用 DO 块；
--     ADD COLUMN IF NOT EXISTS / CREATE INDEX IF NOT EXISTS 保证迁移可重入。

-- 1) task_run 运行时关联列（expand-only）。
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS runtime_session_ref TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS runtime_session_status TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS runtime_started_at TIMESTAMPTZ;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS runtime_ended_at TIMESTAMPTZ;

-- 2) 读侧主查询索引：某会话下按创建时间倒序取任务（task_run.session_id 是 C2-1 起的绑定投影）。
CREATE INDEX IF NOT EXISTS idx_task_run_session_created
  ON task_run (session_id, created_at DESC);

-- 3) market_ready_evidence(session_id) 索引已由 migration-v32-deliv-session.sql
--    的 idx_market_ready_evidence_session (session_id, received_at DESC) 建立，此处不重复创建。
