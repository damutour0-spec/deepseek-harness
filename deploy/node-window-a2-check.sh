#!/bin/bash
# 节点窗口 Phase A2 后核对 + 清理历史 DISPATCHING 遗留
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
mkt() { echo "$PW" | sudo -S grep "^JWT_SECRET=" "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r'; }
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(mkt)
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo '=== 1) 资源/attestation（应续期）==='
q "SELECT resource_id||' | reg='||registration_status||' | state='||attestation_state||' | ver='||attestation_version||' | attested='||attested_at::text||' | expires='||attestation_expires_at::text FROM flt_dsh_resource"
echo '=== 2) 遗留 DISPATCHING 任务 ==='
q "SELECT count(1)||' rows' FROM task_run WHERE status='DISPATCHING'"
echo '=== 3) 清理（sweep）==='
curl -sk -X POST "$BASE/api/v1/task-runs/lease-expiry/sweep" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{}' -o /tmp/sw1.json -w '  sweep1=%{http_code}\n'
head -c 400 /tmp/sw1.json; echo
sleep 65
curl -sk -X POST "$BASE/api/v1/task-runs/lease-expiry/sweep" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{}' -o /tmp/sw2.json -w '  sweep2=%{http_code}\n'
head -c 400 /tmp/sw2.json; echo
echo '=== 4) 清理后状态 ==='
q "SELECT id||' | '||status||' | term='||COALESCE(termination->>'reason','-') FROM task_run WHERE status IN ('DISPATCHING','RUNNING') ORDER BY created_at DESC LIMIT 5"
q "SELECT 'total_dispatch='||count(1) FROM task_run WHERE status='DISPATCHING'"
echo '=== 5) 最近会话/lease ==='
q "SELECT session_id||' | '||status FROM market_session ORDER BY created_at DESC LIMIT 3"
echo 'PHASE_A2_CHECK_DONE'
