#!/bin/bash
# OBS-9 真机复验：路径脱敏全量扫描 + PDP 决策 + 跨租户 + enforce 模式
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
D=/opt/eaagp/deploy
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

echo '=== 1) 列表并全量扫描详情（路径泄露检查）==='
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/list.json" -w '  list=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions?limit=100"
python3 - "$WORK/list.json" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
items=d.get('items') or d.get('sessions') or []
print(f"  sessions={len(items)}")
open('/tmp/obs9_sids.txt','w').write('\n'.join(i['sessionId'] for i in items))
PY
LEAK=0; CHECKED=0; MISS=0
while read -r SID; do
  [ -z "$SID" ] && continue
  CODE=$(curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/d.json" -w '%{http_code}' "$BASE/api/v1/tenants/tenant-a/sessions/$SID")
  CHECKED=$((CHECKED+1))
  if grep -qE 'C:\\\\|C:\\[A-Za-z]|node-agent|/opt/eaagp|/srv/|\\\\artifacts\\\\' "$WORK/d.json"; then
    LEAK=$((LEAK+1)); echo "  LEAK in $SID (status=$CODE)"; grep -oE 'C:\\\\[^"]{0,40}|node-agent[^"]{0,30}|/opt/eaagp[^"]{0,30}' "$WORK/d.json" | head -3
  fi
  if [ "$CODE" != "200" ]; then MISS=$((MISS+1)); echo "  NON200 $SID status=$CODE"; fi
done < /tmp/obs9_sids.txt
echo "  checked=$CHECKED leak=$LEAK non200=$MISS"
echo "  REDACTED_PATH 出现次数：$(grep -o REDACTED_PATH "$WORK/d.json" | wc -l)"

echo '=== 2) PDP 决策落库（应 EXPLICIT_ALLOW/FERMIT）==='
q "SELECT 'decisions='||count(1)||' permits='||count(1) FILTER (WHERE decision->>'decision'='ALLOW')||' reasons='||string_agg(DISTINCT COALESCE(decision->>'reasonCode','-'), ',') FROM authorization_decisions WHERE action='mkt.session.read' AND created_at > now() - interval '10 minutes'"
q "SELECT 'latest='||COALESCE(decision->>'decision','-')||'/'||COALESCE(decision->>'reasonCode','-')||' enforced='||COALESCE((decision->'environment'->>'enforce')::text, (decision->'environment'->>'enforced')::text,'-') FROM authorization_decisions WHERE action='mkt.session.read' ORDER BY created_at DESC LIMIT 1"

echo '=== 3) 跨租户仍 403 ==='
curl -sk -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  cross_tenant=%{http_code}\n' "$BASE/api/v1/tenants/tenant-b/sessions"

echo '=== 4) enforce 模式抽测（临时）==='
echo "$PW" | sudo -S cp "$ENVF" "$WORK/env.bak"
echo "$PW" | sudo -S bash -c "grep -q '^AUTHZ_PEP_ENFORCE_ROUTES=' $ENVF && sed -i 's|^AUTHZ_PEP_ENFORCE_ROUTES=.*|AUTHZ_PEP_ENFORCE_ROUTES=mkt.tenant.session.list,mkt.tenant.session.detail|' $ENVF || echo 'AUTHZ_PEP_ENFORCE_ROUTES=mkt.tenant.session.list,mkt.tenant.session.detail' >> $ENVF; grep '^AUTHZ_PEP_ENFORCE_ROUTES' $ENVF"
echo "$PW" | sudo -S bash -c "cd $D && docker compose --env-file $ENVF -f docker-compose.prod.yml up -d --force-recreate governance" 2>&1 | tail -3
for i in $(seq 1 8); do sleep 8; st=$(curl -sk -o /dev/null -w '%{http_code}' "$BASE/healthz"); [ "$st" = "200" ] && break; done
echo "  healthz=$st"
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/enf.json" -w '  enforce_list=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions?limit=1"
head -c 120 "$WORK/enf.json"; echo
q "SELECT 'enforce_decision='||COALESCE(decision->>'decision','-')||'/'||COALESCE(decision->>'reasonCode','-')||' env='||COALESCE(decision->'environment'::text,'-') FROM authorization_decisions WHERE action='mkt.session.read' ORDER BY created_at DESC LIMIT 1"

echo '=== 5) 还原 env 并重启 ==='
echo "$PW" | sudo -S bash -c "cp $WORK/env.bak $ENVF; grep -c '^AUTHZ_PEP_ENFORCE_ROUTES' $ENVF || true"
echo "$PW" | sudo -S bash -c "cd $D && docker compose --env-file $ENVF -f docker-compose.prod.yml up -d --force-recreate governance" 2>&1 | tail -2
for i in $(seq 1 8); do sleep 8; st=$(curl -sk -o /dev/null -w '%{http_code}' "$BASE/healthz"); [ "$st" = "200" ] && break; done
echo "  restored healthz=$st"
curl -sk -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  restored_list=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions?limit=1"
echo 'OBS9_VERIFY_DONE'
