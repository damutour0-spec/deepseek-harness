#!/bin/bash
# 同步 deploy compose 并重建，验证 mock 守卫显式化
set -u
PW="${EAAGP_SUDO_PW:?}"
D=/opt/eaagp/deploy
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
echo '=== 1) 备份并替换 compose ==='
echo "$PW" | sudo -S cp $D/docker-compose.prod.yml $D/docker-compose.prod.yml.bak-task71-$(date +%s) 2>/dev/null
echo "$PW" | sudo -S cp /tmp/docker-compose.prod.yml $D/docker-compose.prod.yml
echo "$PW" | sudo -S grep -nE "NODE_ENV|ERP_ADAPTER_MODE|ERP_ALLOW_MOCK" $D/docker-compose.prod.yml | head -6
echo '=== 2) 重建 ==='
echo "$PW" | sudo -S bash -c "cd $D && docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --force-recreate governance" 2>&1 | tail -4
sleep 20
echo '=== 3) 容器 env ==='
echo "$PW" | sudo -S docker exec $CT sh -c 'printenv NODE_ENV; printenv ERP_ADAPTER_MODE; printenv ERP_ALLOW_MOCK_IN_PRODUCTION; printenv DEPLOYMENT_ENV' 2>/dev/null | tr -d '\r' | sed 's/^/  /'
echo "$PW" | sudo -S docker inspect -f 'Cmd={{json .Config.Cmd}} Status={{.State.Status}} RestartCount={{.RestartCount}} Started={{.State.StartedAt}}' $CT 2>/dev/null | tr -d '\r'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' "$BASE/healthz"
echo '=== 4) adapter-status ==='
JWT=$(echo "$PW" | sudo -S docker exec $CT sh -c 'printenv JWT_SECRET' 2>/dev/null | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
curl -sk -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/integrations/erp/adapter-status" -o /tmp/as.json -w '  status=%{http_code}\n'
head -c 500 /tmp/as.json; echo
echo '=== 5) 读工具（mock 豁免）==='
echo '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"erp.query_work_order","arguments":{"workOrderNo":"WO-MOCK-KITTED-001"}}}' > /tmp/mcp-call2.json
curl -sk -X POST "$BASE/api/v1/integrations/erp/mcp" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/mcp-call2.json -o /tmp/m4.json -w '  call=%{http_code}\n'
python3 -c "import json;d=json.load(open('/tmp/m4.json'));r=d.get('result') or {};sc=r.get('structuredContent') or {};print('  isError=',r.get('isError'),' adapterMode=',sc.get('adapterMode'),' fixture=',sc.get('fixture'),' _meta=',sc.get('_meta'))" 2>/dev/null || head -c 300 /tmp/m4.json
echo '=== 6) 审计/决策 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'audit_rows='||count(1) FROM erp_audit_event" 2>/dev/null | tr -d '\r'
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'erp_decisions='||count(1) FROM authorization_decisions WHERE action='erp.tool.invoke'" 2>/dev/null | tr -d '\r'
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'audit_decision_join='||count(1) FROM erp_audit_event e JOIN authorization_decisions d ON d.environment->>'pdpDecisionId'=e.decision_id WHERE e.decision_id IS NOT NULL" 2>/dev/null | tr -d '\r'
echo 'COMPOSE_SYNC_DONE'
