#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
SID="${1:-ses.1795484937570.308168b9}"
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo "=== 会话 $SID 状态 ==="
q "SELECT 'session='||session_id||' status='||status||' created='||created_at::text FROM market_session WHERE session_id='$SID'"
echo '=== 该 session 的全部决策行 ==='
q "SELECT left(id,20)||' | action='||action||' | decision='||decision||' | reason='||reason||' | resource='||left(resource,52)||' | pv='||COALESCE(policy_version,'-') FROM authorization_decisions WHERE resource='market-session:$SID' OR environment->>'sessionId'='$SID' ORDER BY decided_at"
echo '=== Ready 证据（节点是否装载新会话）==='
q "SELECT 'ready_rows='||count(1)||' latest_status='||COALESCE(max(status),'-') FROM market_ready_evidence WHERE session_id='$SID'"
echo '=== OBS 详情关键段 ==='
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/d.json" -w '  detail=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions/$SID"
python3 - "$WORK/d.json" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
print("  status=", d.get('status'))
a=d.get('authorization') or {}
print("  decision=", (a.get('decision') or {}).get('decision'), "reason=", (a.get('decision') or {}).get('reason'))
sl=d.get('skillLoad') or {}
print("  skillLoad.status=", sl.get('status'), "loaded=", len(sl.get('loaded') or []))
print("  missing=", [m.get('field') for m in (d.get('missing') or [])])
PY
echo 'EXTRA_CHECK_DONE'
