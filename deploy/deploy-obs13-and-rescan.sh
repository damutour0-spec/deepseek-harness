#!/bin/bash
# 部署 OBS-13 控制台产物（保留 dist 目录 inode，只在目录内替换内容）并复扫 N-9
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
D=/opt/eaagp/console/dist
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
TS=$(date +%Y%m%d-%H%M%S)
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }

echo '=== 1) 备份并替换 dist 内容（不删目录）==='
echo "$PW" | sudo -S bash -c "cd /opt/eaagp/console && tar -czf dist.bak-obs13-$TS.tar.gz dist 2>/dev/null; rm -rf $D/* && tar -xzf /tmp/console-dist.tar.gz -C /opt/eaagp/console && ls $D && ls $D/assets"
echo '=== 2) 容器内可见性（无需重建 caddy）==='
echo "$PW" | sudo -S docker exec deploy-caddy-1 sh -c 'ls /srv/console/assets | head -3' 2>&1
echo '=== 3) 公网 ==='
HTML=$(curl -sk "$BASE/")
JS=$(echo "$HTML" | grep -oE 'assets/index-[A-Za-z0-9_-]+\.js' | head -1)
echo "  root_len=${#HTML} asset=$JS"
[ -n "$JS" ] && curl -sk -o /dev/null -w '  js=%{http_code} size=%{size_download}\n' "$BASE/$JS"

echo '=== 4) N-9 复扫（全部会话，含空格路径残留）==='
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
open('/tmp/sids3.txt','w').write('\n'.join(i['sessionId'] for i in items))
PY
LEAK=0; CHECKED=0
while read -r SID; do
  [ -z "$SID" ] && continue
  curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/d.json" "$BASE/api/v1/tenants/tenant-a/sessions/$SID"
  CHECKED=$((CHECKED+1))
  HIT=$(grep -oE 'Program Files|DeepSeek Harness|dsh\.cmd|work dir|REDACTED_PATH\] (Files|dir)' "$WORK/d.json" | sort -u | tr '\n' ' ')
  if [ -n "$HIT" ]; then LEAK=$((LEAK+1)); echo "  LEAK $SID: $HIT"; fi
done < /tmp/sids3.txt
echo "  checked=$CHECKED n9_leak=$LEAK"
echo 'OBS11_DEPLOY_VERIFY_DONE'
