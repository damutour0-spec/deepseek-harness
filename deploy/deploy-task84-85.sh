#!/bin/bash
# 部署 task-84+85（两阶段 SSH 程序写）并验证
set -u
PW="${EAAGP_SUDO_PW:?}"
G=/opt/eaagp/governance
D=/opt/eaagp/deploy
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
echo '=== 1) sync source ==='
echo "$PW" | sudo -S rm -rf /tmp/gov-x && echo "$PW" | sudo -S mkdir -p /tmp/gov-x
echo "$PW" | sudo -S tar -xzf /tmp/c2-governance.tar.gz -C /tmp/gov-x 2>&1 | tail -2
echo "$PW" | sudo -S cp -a /tmp/gov-x/. $G/ 2>&1 | tail -2
echo "$PW" | sudo -S grep -c "issue4" $G/src/integrations/erp-ssh-program.ts
echo "$PW" | sudo -S grep -c "Human" $G/src/integrations/erp-ssh-program.ts
echo '=== 2) rebuild ==='
echo "$PW" | sudo -S bash -c "cd $D && docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build governance" 2>&1 | tail -5
sleep 35
echo '=== 3) container ==='
echo "$PW" | sudo -S docker inspect -f 'Status={{.State.Status}} RestartCount={{.RestartCount}} Started={{.State.StartedAt}}' $CT 2>/dev/null | tr -d '\r'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' "$BASE/healthz"
echo '=== 4) adapter-status + tools/list ==='
JWT=$(echo "$PW" | sudo -S -p '' docker exec $CT sh -c 'printenv JWT_SECRET' | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S -p '' docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' | tr -d '\r')
echo '{"jsonrpc":"2.0","id":61,"method":"tools/list"}' > /tmp/tl2.json
curl -sk -X POST "$BASE/api/v1/integrations/erp/mcp" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/tl2.json -o /tmp/tl2-out.json -w '  tools_list=%{http_code}\n'
python3 - <<'PY'
import json
try:
    d=json.load(open('/tmp/tl2-out.json'))
    for t in (d.get('result') or {}).get('tools',[]):
        name=t.get('name'); desc=(t.get('description') or '')[:60]
        if name=='erp.update_work_order_status':
            print('  tool=',name)
            print('  desc=',desc)
            print('  schema=',json.dumps(t.get('inputSchema'),ensure_ascii=False)[:500])
except Exception as e:
    print('tools_parse_error',e)
PY
curl -sk -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/integrations/erp/adapter-status" | python3 -c "import sys,json;d=json.load(sys.stdin);print('  mode=',d.get('adapterMode'),'writeBackend=',d.get('writeBackend'),'writeMode=',d.get('writeMode'),'sshPinned=',d.get('sshHostKeyPinned'))" 2>/dev/null
echo '=== 5) real read smoke ==='
echo '{"jsonrpc":"2.0","id":62,"method":"tools/call","params":{"name":"erp.query_work_order","arguments":{"workOrderNo":"AEMF-21120002"}}}' > /tmp/tc5.json
curl -sk -X POST "$BASE/api/v1/integrations/erp/mcp" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/tc5.json -o /tmp/tc5-out.json -w '  read=%{http_code}\n'
python3 -c "import json;d=json.load(open('/tmp/tc5-out.json'));r=d.get('result') or {};sc=r.get('structuredContent') or {};print('  status=',(sc.get('workOrder') or {}).get('status'),'mode=',sc.get('adapterMode'))" 2>/dev/null
echo DEPLOY_8485_DONE
