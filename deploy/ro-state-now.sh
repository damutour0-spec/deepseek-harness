#!/bin/bash
# 只读确认：Assignment 现状 / 会话 / 任务（不改任何状态）
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== runtime_assignments（现状）==='
q "SELECT id||' | role='||role_id||' | desired='||COALESCE(desired_release_id,'(null)')||' | state='||state||' | observed='||COALESCE(observed_artifact_id,'-')||' | revision='||COALESCE(revision::text,'-')||' | updated='||COALESCE(updated_at::text,'-') FROM runtime_assignments ORDER BY id"
echo '=== 最近会话 ==='
q "SELECT session_id||' | '||status||' | '||COALESCE(created_at::text,'-') FROM market_session ORDER BY created_at DESC LIMIT 3"
echo '=== 最近任务 ==='
q "SELECT id||' | '||status||' | '||COALESCE(package_release_id,'-')||' | '||COALESCE(created_at::text,'-') FROM task_run ORDER BY created_at DESC LIMIT 3"
echo '=== 当前节点激活产物（asg.e37.001 观察值）==='
q "SELECT 'observed='||COALESCE(observed_artifact_id,'-')||' digest='||COALESCE(observed_digest,'-') FROM runtime_assignments WHERE id='asg.e37.001'"
