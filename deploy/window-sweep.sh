#!/bin/bash
# 窗口收尾：sweep 过期 lease → 会话终结；记录 C2 释放语义
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
SID="${1:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo '=== 1) before ==='
q "SELECT 'session='||session_id||' status='||status FROM market_session WHERE session_id='$SID'"
q "SELECT 'lease='||lease_id||' '||status||' expires='||expires_at::text FROM market_lease WHERE session_id='$SID' ORDER BY created_at DESC LIMIT 1"
echo '=== 2) sweep #1（过期/宽限阶段）==='
curl -sk -X POST "$BASE/api/v1/task-runs/lease-expiry/sweep" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{}' -o /tmp/sw1.json -w '  sweep1=%{http_code}\n'
python3 -c "import json;d=json.load(open('/tmp/sw1.json'));print('  expired=',[(x['leaseId'],x.get('generationBefore'),x.get('generationAfter')) for x in d.get('expiredLeases',[])]);print('  grace=',[(x['leaseId']) for x in d.get('graceExpiredLeases',[])]);print('  reclaimed=',d.get('reclaimedSessions'));print('  terminatedTasks=',[(x.get('taskRunId'),x.get('errorCode')) for x in d.get('terminatedTasks',[])])" 2>/dev/null || head -c 300 /tmp/sw1.json
sleep 65
echo '=== 3) sweep #2（宽限后终结）==='
curl -sk -X POST "$BASE/api/v1/task-runs/lease-expiry/sweep" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{}' -o /tmp/sw2.json -w '  sweep2=%{http_code}\n'
python3 -c "import json;d=json.load(open('/tmp/sw2.json'));print('  expired=',[(x['leaseId']) for x in d.get('expiredLeases',[])]);print('  grace=',[(x['leaseId']) for x in d.get('graceExpiredLeases',[])]);print('  reclaimed=',d.get('reclaimedSessions'));print('  terminatedTasks=',[(x.get('taskRunId'),x.get('errorCode')) for x in d.get('terminatedTasks',[])])" 2>/dev/null || head -c 300 /tmp/sw2.json
echo '=== 4) after ==='
q "SELECT 'session='||session_id||' status='||status FROM market_session WHERE session_id='$SID'"
q "SELECT 'lease='||lease_id||' '||status||' gen='||lease_generation FROM market_lease WHERE session_id='$SID' ORDER BY created_at DESC LIMIT 1"
echo 'WINDOW_SWEEP_DONE'
