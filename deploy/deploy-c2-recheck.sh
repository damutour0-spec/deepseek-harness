#!/bin/bash
# QA 复验 C2：重新部署使生产批次 = HEAD（含 task-74）+ compose fail-closed 默认 + .env.prod 显式 mock 例外
set -u
PW="${EAAGP_SUDO_PW:?}"
G=/opt/eaagp/governance
D=/opt/eaagp/deploy
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
echo '=== 1) 同步 governance 源码（临时目录解包 + cp -a）==='
echo "$PW" | sudo -S rm -rf /tmp/gov-x && echo "$PW" | sudo -S mkdir -p /tmp/gov-x
echo "$PW" | sudo -S tar -xzf /tmp/c2-governance.tar.gz -C /tmp/gov-x 2>&1 | tail -3
echo "$PW" | sudo -S cp -a /tmp/gov-x/. $G/ 2>&1 | tail -3
echo "$PW" | sudo -S grep -c "parseApiKeyHeader" $G/src/integrations/erp-config.ts 2>/dev/null || echo grep_fail
echo '=== 2) 同步 compose（UTF-8，避免 UTF-16LE）==='
echo "$PW" | sudo -S cp $D/docker-compose.prod.yml $D/docker-compose.prod.yml.bak-c2-$(date +%s) 2>/dev/null
echo "$PW" | sudo -S cp /tmp/docker-compose.prod.yml $D/docker-compose.prod.yml
echo "$PW" | sudo -S file $D/docker-compose.prod.yml
echo "$PW" | sudo -S grep -nE "NODE_ENV:|ERP_ADAPTER_MODE|ERP_ALLOW_MOCK" $D/docker-compose.prod.yml | head -5
echo '=== 3) .env.prod 显式登记 E2E-1 mock 例外 ==='
echo "$PW" | sudo -S touch $D/.env.prod
for kv in "ERP_ADAPTER_MODE=mock" "ERP_ALLOW_MOCK_IN_PRODUCTION=true"; do
  k="${kv%%=*}"
  if echo "$PW" | sudo -S grep -q "^${k}=" $D/.env.prod; then
    echo "$PW" | sudo -S sed -i "s|^${k}=.*|${kv}|" $D/.env.prod
  else
    echo "$PW" | sudo -S bash -c "printf '%s\n' '$kv' >> $D/.env.prod"
  fi
done
echo "$PW" | sudo -S grep -nE "ERP_ADAPTER_MODE|ERP_ALLOW_MOCK" $D/.env.prod | sed 's/=.*/=<set>/'
echo '=== 4) 重建（含 task-74）==='
echo "$PW" | sudo -S bash -c "cd $D && docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build governance" 2>&1 | tail -6
sleep 25
echo '=== 5) 容器状态/env ==='
echo "$PW" | sudo -S docker inspect -f 'Status={{.State.Status}} RestartCount={{.RestartCount}} Started={{.State.StartedAt}} Image={{.Image}}' $CT 2>/dev/null | tr -d '\r'
echo "$PW" | sudo -S docker exec $CT sh -c 'printenv NODE_ENV; printenv ERP_ADAPTER_MODE; printenv ERP_ALLOW_MOCK_IN_PRODUCTION' 2>/dev/null | tr -d '\r' | sed 's/^/  /'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' "$BASE/healthz"
echo '=== 6) 生产批次标记（task-74）==='
echo "$PW" | sudo -S docker exec $CT sh -c 'grep -c "parseApiKeyHeader" /app/dist/integrations/erp-config.js; grep -c "NON_CREDENTIAL_FIELD_NAMES" /app/dist/integrations/erp-secret.js' 2>/dev/null | tr -d '\r' | sed 's/^/  marker=/'
echo '=== 7) adapter-status + 读工具 ==='
JWT=$(echo "$PW" | sudo -S docker exec $CT sh -c 'printenv JWT_SECRET' 2>/dev/null | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
curl -sk -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/integrations/erp/adapter-status" -o /tmp/as2.json -w '  adapter_status=%{http_code}\n'
python3 -c "import json;d=json.load(open('/tmp/as2.json'));print('  mode=',d.get('adapterMode'),'guardState=',d.get('guardState'),'production=',d.get('production'),'source=',d.get('productionSource'),'mockAllowed=',d.get('mockAllowed'))" 2>/dev/null || head -c 300 /tmp/as2.json
echo '{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"erp.query_work_order","arguments":{"workOrderNo":"WO-MOCK-KITTED-001"}}}' > /tmp/mcp-call3.json
curl -sk -X POST "$BASE/api/v1/integrations/erp/mcp" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/mcp-call3.json -o /tmp/m5.json -w '  call=%{http_code}\n'
python3 -c "import json;d=json.load(open('/tmp/m5.json'));r=d.get('result') or {};sc=r.get('structuredContent') or {};print('  isError=',r.get('isError'),'mode=',sc.get('adapterMode'),'fixture=',sc.get('fixture'))" 2>/dev/null || head -c 300 /tmp/m5.json
echo '=== 8) 审计/迁移/回归 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'audit='||count(1) FROM erp_audit_event" 2>/dev/null | tr -d '\r'
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'latest_migrations='||string_agg(filename,',') FROM (SELECT DISTINCT filename FROM schema_migrations ORDER BY filename DESC LIMIT 3) x" 2>/dev/null | tr -d '\r'
curl -sk -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  asset-types=%{http_code}\n' "$BASE/api/v1/asset-types"
curl -sk -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  sessions=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions?limit=1"
echo 'C2_DEPLOY_DONE'
