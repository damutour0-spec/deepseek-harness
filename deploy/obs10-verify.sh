#!/bin/bash
# OBS-10 真机复扫：全部会话详情不得含节点本地路径/文件名；API 与仅读检查
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo '=== 全量会话详情扫描 ==='
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/list.json" -w '  list=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions?limit=100"
python3 - "$WORK/list.json" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
items=d.get('items') or d.get('sessions') or []
print(f"  sessions={len(items)}")
open('/tmp/obs10_sids.txt','w').write('\n'.join(i['sessionId'] for i in items))
PY
LEAK=0; CHECKED=0; RED=0
while read -r SID; do
  [ -z "$SID" ] && continue
  curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/d.json" "$BASE/api/v1/tenants/tenant-a/sessions/$SID"
  CHECKED=$((CHECKED+1))
  HIT=$(grep -oE 'C:/eaagp|C:\\\\eaagp|node-agent|/opt/eaagp|file://|fileserver|/srv/console' "$WORK/d.json" | head -3)
  if [ -n "$HIT" ]; then LEAK=$((LEAK+1)); echo "  LEAK $SID: $(echo "$HIT" | tr '\n' ' ')"; fi
  R=$(grep -o REDACTED_PATH "$WORK/d.json" | wc -l); [ "$R" -gt 0 ] && RED=$((RED+1))
done < /tmp/obs10_sids.txt
echo "  checked=$CHECKED leak=$LEAK sessions_with_redaction=$RED"

echo '=== 重点会话（此前泄露者）单独核验 ==='
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/key.json" "$BASE/api/v1/tenants/tenant-a/sessions/ses.1795419323502.45c89a4e"
echo "  leak_hits=$(grep -oE 'C:/eaagp|node-agent|/opt/eaagp|file://' "$WORK/key.json" | wc -l) redacted=$(grep -o REDACTED_PATH "$WORK/key.json" | wc -l)"

echo '=== 只读复核（session 状态哈希）==='
S1=$(q "SELECT md5(string_agg(session_id||status, '|' ORDER BY session_id)) FROM market_session")
echo "  hash=$S1"
echo '=== 控制台资产 ==='
curl -sk -o /dev/null -w '  root=%{http_code}\n' "$BASE/"
echo 'OBS10_VERIFY_DONE'
