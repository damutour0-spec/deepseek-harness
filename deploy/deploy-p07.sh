#!/bin/bash
# 部署 P0-7 治理端（task-67/68/69）+ 冒烟
set -u
PW="${EAAGP_SUDO_PW:?}"
G=/opt/eaagp/governance
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
echo '=== 1) 解包并覆盖 ==='
echo "$PW" | sudo -S rm -rf /tmp/gov-x && echo "$PW" | sudo -S mkdir -p /tmp/gov-x
echo "$PW" | sudo -S tar -xzf /tmp/c2-governance.tar.gz -C /tmp/gov-x 2>&1 | tail -3
echo "$PW" | sudo -S cp -a /tmp/gov-x/. $G/ 2>&1 | tail -3
echo "$PW" | sudo -S grep -c "erp.tool.invoke" $G/src/pdp.ts 2>/dev/null || echo grep_fail
echo "$PW" | sudo -S ls $G/db/migration-v56-p07-erp-audit-persistence.sql $G/src/integrations/erp-mcp-http.ts $G/src/integrations/erp-mcp-server.ts 2>&1 | tail -4
echo '=== 2) 重建并启动 ==='
bash /tmp/deploy-c2b.sh 2>&1 | tail -8
echo '=== 3) 容器状态 ==='
echo "$PW" | sudo -S docker inspect -f 'Cmd={{json .Config.Cmd}} Status={{.State.Status}} RestartCount={{.RestartCount}} Started={{.State.StartedAt}}' $CT 2>/dev/null | tr -d '\r'
echo "$PW" | sudo -S docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' $CT 2>/dev/null | grep -E '^(NODE_ENV|ERP_ADAPTER_MODE|ERP_ALLOW_MOCK_IN_PRODUCTION)=' | tr -d '\r'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' "$BASE/healthz"
echo '=== 4) 迁移/表 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'migrations='||COALESCE(string_agg(filename,',' ORDER BY filename DESC),'(none)') FROM (SELECT DISTINCT filename FROM schema_migrations ORDER BY filename DESC LIMIT 6) x" 2>/dev/null | tr -d '\r'
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'erp_audit_event='||to_regclass('public.erp_audit_event')::text" 2>/dev/null | tr -d '\r'
echo '=== 5) MCP HTTP smoke ==='
JWT=$(echo "$PW" | sudo -S docker exec $CT sh -c 'printenv JWT_SECRET' 2>/dev/null | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' > /tmp/mcp-list.json
echo '--- 无 token（认证先于路由：预期 401 {"error":"unauthorized"}，不是 405/-32001）---'
curl -sk -X POST "$BASE/api/v1/integrations/erp/mcp" -H 'content-type: application/json' --data @/tmp/mcp-list.json -o /tmp/m1.json -w '  no_token=%{http_code}\n'
head -c 160 /tmp/m1.json; echo
echo '--- 有 token ---'
curl -sk -X POST "$BASE/api/v1/integrations/erp/mcp" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/mcp-list.json -o /tmp/m2.json -w '  with_token=%{http_code}\n'
python3 -c "import json;d=json.load(open('/tmp/m2.json'));print('  tools=',[t.get('name') for t in (d.get('result') or {}).get('tools',[])])" 2>/dev/null || head -c 300 /tmp/m2.json
echo '--- 适配器模式（只读端点：adapterMode / mockAllowed / guardState）---'
curl -sk -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/integrations/erp/adapter-status" -o /tmp/mode.json -w '  adapter_status=%{http_code}\n'
head -c 500 /tmp/mode.json; echo
echo '--- 守卫反证（临时 env：生产 + mock + 无豁免 → 预期 ERP_MOCK_FORBIDDEN_IN_PRODUCTION）---'
echo "$PW" | sudo -S docker exec -e NODE_ENV=production -e ERP_ADAPTER_MODE=mock -e ERP_ALLOW_MOCK_IN_PRODUCTION= $CT node -e '
import("./dist/integrations/erp-index.js").then((m) => {
  try { const a = m.createErpAdapter({ env: process.env }); console.log("GUARD_UNEXPECTED_ALLOW mode=" + a.mode); }
  catch (e) { console.log("GUARD_CODE=" + (e && e.code)); }
});' 2>&1 | tail -2 | tr -d '\r'
echo '--- tools/call 读工具（E2E-1 mock 例外窗口：预期 200 + isError=false + adapterMode=mock + fixture；真机窗口应返回真机数据）---'
echo '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"erp.query_work_order","arguments":{"workOrderNo":"WO-MOCK-KITTED-001"}}}' > /tmp/mcp-call.json
curl -sk -X POST "$BASE/api/v1/integrations/erp/mcp" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/mcp-call.json -o /tmp/m3.json -w '  call=%{http_code}\n'
head -c 400 /tmp/m3.json; echo
echo '=== 6) 决策落库 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'erp_decisions='||count(1) FROM authorization_decisions WHERE action='erp.tool.invoke'" 2>/dev/null | tr -d '\r'
echo '=== 7) 既有回归 ==='
curl -sk -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  asset-types=%{http_code}\n' "$BASE/api/v1/asset-types"
curl -sk -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  sessions=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions?limit=1"
echo 'DEPLOY_P07_DONE'
