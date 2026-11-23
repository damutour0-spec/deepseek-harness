#!/bin/bash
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

echo '=== 泄露原样（该会话详情）==='
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/leak.json" -w '  status=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions/ses.1795419323502.45c89a4e"
grep -oE '.{0,60}(C:/eaagp|C:\\\\eaagp).{0,60}' "$WORK/leak.json" | head -4

echo '=== authorization_decisions 表结构 ==='
q "SELECT string_agg(column_name, ', ' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_name='authorization_decisions'"
echo '=== 最近 3 条 ==='
q "SELECT left(row_to_json(t)::text, 400) FROM authorization_decisions t ORDER BY created_at DESC LIMIT 3"
echo '=== 表名候选 ==='
q "SELECT string_agg(table_name, ', ') FROM information_schema.tables WHERE table_schema='public' AND table_name LIKE '%decision%'"
