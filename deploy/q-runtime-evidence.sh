#!/bin/bash
# 核实：DSH 子进程释放后，运行时/执行证据的持久化现状（只读）
set -u
PW="${EAAGP_SUDO_PW:?}"
TID="${1:-run.1795409357754}"
SID="${2:-ses.1795407766290.9f6b419d}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }

echo '=== 1) task_run 表结构（是否存 runtime session / checkpoint）==='
q "SELECT string_agg(column_name, ', ' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_name='task_run'"
echo '=== 2) 是否存在 runtime/dsh session 相关表 ==='
q "SELECT string_agg(table_name, ', ') FROM information_schema.tables WHERE table_schema='public' AND (table_name ILIKE '%runtime_session%' OR table_name ILIKE '%dsh_session%' OR table_name ILIKE '%agent_session%')"
echo '=== 3) 任务行：状态/绑定/checkpoint ==='
q "SELECT 'status='||status||' | session_id='||COALESCE(session_id,'(null)')||' | checkpoint_ref='||COALESCE(checkpoint_ref,'(null)')||' | release='||COALESCE(package_release_id,'-') FROM task_run WHERE id='$TID'"
echo '=== 4) result 顶层键 ==='
q "SELECT string_agg(key, ', ') FROM task_run, jsonb_object_keys(result) AS key WHERE id='$TID'"
echo '=== 5) result 中是否含运行时会话标识 ==='
q "SELECT 'events='||jsonb_array_length(result->'events')||' | messageId='||COALESCE(result->>'messageId','-')||' | activation='||COALESCE((result->'activation')::text,'(null)') FROM task_run WHERE id='$TID'"
echo '=== 6) 事件类型分布（可还原执行过程的粒度）==='
q "SELECT type||' : '||cnt FROM (SELECT (e->'event'->>'type') AS type, count(1) AS cnt FROM task_run, jsonb_array_elements(result->'events') e WHERE id='$TID' GROUP BY 1 ORDER BY 2 DESC) s"
echo '=== 7) 事件里的 sessionId 字段（DSH runtime session 是否被记录）==='
q "SELECT DISTINCT COALESCE(e->>'sessionId','(none)') FROM task_run, jsonb_array_elements(result->'events') e WHERE id='$TID' LIMIT 5"
echo '=== 8) 工具调用与结果是否持久化 ==='
q "SELECT 'tool_calls='||count(1) FILTER (WHERE (e->'event'->>'type')='tool/call')||' | tool_results='||count(1) FILTER (WHERE (e->'event'->>'type')='tool/result')||' | assistant_msgs='||count(1) FILTER (WHERE (e->'event'->>'type')='assistant/message') FROM task_run, jsonb_array_elements(result->'events') e WHERE id='$TID'"
echo '=== 9) Ready 证据中的 loadReport（Skill 装载结果是否可查）==='
q "SELECT 'evidence_digest='||left(evidence_digest,20)||' | loaded='||jsonb_array_length(COALESCE(evidence->'loadReport'->'loaded', evidence->'loaded','[]'::jsonb))||' | degraded='||jsonb_array_length(COALESCE(evidence->'loadReport'->'degraded','[]'::jsonb)) FROM market_ready_evidence WHERE session_id='$SID'"
q "SELECT (e->>'type')||' '||(e->>'ref')||' '||(e->>'status')||' materialized='||COALESCE(e->>'materialized','-')||' path='||COALESCE(e->>'path','-') FROM market_ready_evidence v, jsonb_array_elements(COALESCE(v.evidence->'loadReport'->'loaded', v.evidence->'loaded','[]'::jsonb)) e WHERE v.session_id='$SID'"
echo '=== 10) output delivery（结果投递）==='
q "SELECT 'deliveries='||count(1) FROM task_run_output_delivery WHERE task_run_id='$TID'" 2>/dev/null || echo '  (表/列名不符，见下)'
q "SELECT string_agg(column_name, ', ') FROM information_schema.columns WHERE table_name='task_run_output_delivery'"
echo '=== 11) outbox 事件（会话/任务）==='
q "SELECT aggregate_type||'/'||event_type||' : '||count(1) FROM outbox_events WHERE aggregate_id IN ('$TID','$SID') GROUP BY 1"
