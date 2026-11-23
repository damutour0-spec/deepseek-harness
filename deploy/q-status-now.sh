#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== 服务健康 ==='
for u in /healthz; do echo -n "  8080$u -> "; curl -s -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:8080$u"; done
echo -n '  https:4433/ -> '; curl -sk -o /dev/null -w '%{http_code}\n' https://eaagp.lcetron.com:4433/
echo '=== 容器 ==='
echo "$PW" | sudo -S docker ps --format '{{.Names}}\t{{.Status}}' 2>/dev/null
echo "$PW" | sudo -S docker inspect -f 'governance created={{.Created}} image={{.Image}}' deploy-governance-1 2>/dev/null
echo '=== 已部署 dist 是否含 P1-E3-01 修复（CLOSED_SESSION_STATUSES） ==='
echo -n '  '; echo "$PW" | sudo -S docker exec deploy-governance-1 sh -c 'grep -c CLOSED_SESSION_STATUSES /app/dist/delivery/session-api.js 2>/dev/null || echo 0'
echo '=== 已部署 dist 是否仍硬编码 evaluation tenant=default ==='
echo -n '  '; echo "$PW" | sudo -S docker exec deploy-governance-1 sh -c "grep -o \"'default'\`\" /app/dist/asset-production.js 2>/dev/null | wc -l"
echo '=== E3 关键数据 ==='
q "SELECT 'sessions='||count(1) FROM market_session"
q "SELECT 'tasks='||count(1) FROM task_run"
q "SELECT 'ready_evidence='||count(1) FROM market_ready_evidence"
q "SELECT 'evaluations='||count(1) FROM evaluation_runs"
q "SELECT 'asset_defs='||count(1) FROM asset_definition"
q "SELECT 'role_packages='||count(1) FROM role_package"
q "SELECT 'releases='||count(1) FROM package_release"
echo '=== 最近活动（近 3 天） ==='
q "SELECT 'latest session='||COALESCE(max(created_at)::text,'-') FROM market_session"
q "SELECT 'latest task='||COALESCE(max(created_at)::text,'-') FROM task_run"
q "SELECT 'latest evaluation='||COALESCE(max(created_at)::text,'-') FROM evaluation_runs"
q "SELECT 'latest release='||COALESCE(max(created_at)::text,'-') FROM package_release"
echo '=== 节点在线？ ==='
q "SELECT id||' | status='||status||' | last_seen='||COALESCE(last_seen::text,'-') FROM runtime_instance WHERE id='dsh.win.1'" 2>/dev/null || q "SELECT id||' | status='||status FROM runtime_instance WHERE id='dsh.win.1'"
q "SELECT id||' | state='||state||' | last_hb='||COALESCE(last_heartbeat::text,'-') FROM runtime_assignments WHERE runtime_instance_id='dsh.win.1'"
