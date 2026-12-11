#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
D=/opt/eaagp/deploy
HOSTDIR=/opt/eaagp/console/dist
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
echo '=== 1) 发布节点包 b + 脚本 ==='
echo "$PW" | sudo -S cp /tmp/node-pkg-20261125b.zip $HOSTDIR/node-pkg-20261125b.zip
echo "$PW" | sudo -S cp /tmp/node-update-p07b.ps1 $HOSTDIR/node-update-p07b.ps1
echo "$PW" | sudo -S chmod 644 $HOSTDIR/node-pkg-20261125b.zip $HOSTDIR/node-update-p07b.ps1
curl -sk -o /dev/null -w '  zip=%{http_code}/%{size_download}\n' "$BASE/node-pkg-20261125b.zip"
curl -sk -o /dev/null -w '  ps1=%{http_code}/%{size_download}\n' "$BASE/node-update-p07b.ps1"
echo "$PW" | sudo -S sha256sum $HOSTDIR/node-pkg-20261125b.zip | awk '{print "  server_sha256="$1}'
echo '=== 2) 网关 MCP 放行 env（E2E-1）==='
if echo "$PW" | sudo -S grep -q '^GATEWAY_MCP_ALLOW=' $D/.env.prod; then
  echo "$PW" | sudo -S sed -i 's|^GATEWAY_MCP_ALLOW=.*|GATEWAY_MCP_ALLOW=erp:*|' $D/.env.prod
else
  echo "$PW" | sudo -S bash -c "printf 'GATEWAY_MCP_ALLOW=erp:*\n' >> $D/.env.prod"
fi
echo "$PW" | sudo -S grep -n '^GATEWAY_MCP_ALLOW=' $D/.env.prod | sed 's/=.*/=<set>/'
echo '=== 3) 重建治理面（env 变更）==='
echo "$PW" | sudo -S bash -c "cd $D && docker compose --env-file .env.prod -f docker-compose.prod.yml up -d governance" 2>&1 | tail -4
sleep 20
echo "$PW" | sudo -S docker inspect -f 'Status={{.State.Status}} RestartCount={{.RestartCount}} Started={{.State.StartedAt}}' $CT 2>/dev/null | tr -d '\r'
echo "$PW" | sudo -S docker exec $CT sh -c 'printenv GATEWAY_MCP_ALLOW' 2>/dev/null | tr -d '\r' | sed 's/^/  gateway_mcp_allow=/'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' "$BASE/healthz"
echo '=== 4) 生成节点用 JWT（12h，E2E-1 临时）==='
JWT=$(echo "$PW" | sudo -S docker exec $CT sh -c 'printenv JWT_SECRET' 2>/dev/null | tr -d '\r')
echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+43200, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r' | sed 's/^/NODE_TOKEN=/'
echo '=== 5) 冒烟 ==='
JWT=$(echo "$PW" | sudo -S docker exec $CT sh -c 'printenv JWT_SECRET' 2>/dev/null | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
curl -sk -X POST "$BASE/api/v1/integrations/erp/mcp" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' -o /tmp/tl.json -w '  tools_list=%{http_code}\n'
python3 -c "import json;d=json.load(open('/tmp/tl.json'));print('  tools=',[t['name'] for t in (d.get('result') or {}).get('tools',[])])" 2>/dev/null
echo 'PUBLISH_P07B_DONE'
