#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== task_run 列 ==='
q "SELECT string_agg(column_name, ', ' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_name='task_run'"
echo '=== 是否存在 runtime/dsh/agent session 表 ==='
q "SELECT COALESCE(string_agg(table_name, ', '), '(none)') FROM information_schema.tables WHERE table_schema='public' AND (table_name ILIKE '%runtime_session%' OR table_name ILIKE '%dsh_session%' OR table_name ILIKE '%agent_session%')"
echo '=== 与执行证据相关的表（task_run / ready_evidence / output_delivery）==='
q "SELECT COALESCE(string_agg(table_name, ', '), '(none)') FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('task_run','task_run_output_delivery','market_ready_evidence','market_session','market_lease','outbox_events')"
echo '=== task_run 是否有 session_id/checkpoint_ref/runtime_session 列 ==='
q "SELECT column_name FROM information_schema.columns WHERE table_name='task_run' AND column_name IN ('session_id','checkpoint_ref','runtime_session_id','runtime_session_ref')"
