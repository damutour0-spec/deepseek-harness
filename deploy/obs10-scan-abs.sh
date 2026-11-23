#!/bin/bash
# OBS-10 复扫（绝对路径口径）：全部会话详情不得含节点绝对路径 / file URL / UNC
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/list.json" "$BASE/api/v1/tenants/tenant-a/sessions?limit=100"
python3 - "$WORK/list.json" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
items=d.get('items') or d.get('sessions') or []
open('/tmp/sids2.txt','w').write('\n'.join(i['sessionId'] for i in items))
PY
ABS=0; CHECKED=0; RED=0
PAT='[A-Za-z]:\\\\|[A-Za-z]:/|file://|/opt/eaagp|/srv/console|\\\\\\\\[A-Za-z0-9._-]+\\\\'
while read -r SID; do
  [ -z "$SID" ] && continue
  curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/d.json" "$BASE/api/v1/tenants/tenant-a/sessions/$SID"
  CHECKED=$((CHECKED+1))
  HIT=$(grep -oE "$PAT" "$WORK/d.json" | sort | uniq -c | head -4 | tr '\n' ' ')
  if [ -n "$HIT" ]; then ABS=$((ABS+1)); echo "  ABS_HIT $SID: $HIT"; fi
  R=$(grep -o REDACTED_PATH "$WORK/d.json" | wc -l); [ "$R" -gt 0 ] && RED=$((RED+1))
done < /tmp/sids2.txt
echo "  checked=$CHECKED absolute_path_leaks=$ABS sessions_with_redaction=$RED"
echo '=== 重点会话 ==='
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/k.json" "$BASE/api/v1/tenants/tenant-a/sessions/ses.1795419323502.45c89a4e"
echo "  abs_hits=$(grep -oE "$PAT" "$WORK/k.json" | wc -l)  redacted=$(grep -o REDACTED_PATH "$WORK/k.json" | wc -l)"
echo 'ABS_SCAN_DONE'
