#!/bin/bash
# 部署 task-83（SSH 程序写路径）并验证
set -u
PW="${EAAGP_SUDO_PW:?}"
G=/opt/eaagp/governance
D=/opt/eaagp/deploy
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
PIN='SHA256:q8zx2PV21owhzxreGOI8nfWD96Hotx4GoW8/vKoROyE'
echo '=== 1) sync source ==='
echo "$PW" | sudo -S rm -rf /tmp/gov-x && echo "$PW" | sudo -S mkdir -p /tmp/gov-x
echo "$PW" | sudo -S tar -xzf /tmp/c2-governance.tar.gz -C /tmp/gov-x 2>&1 | tail -2
echo "$PW" | sudo -S cp -a /tmp/gov-x/. $G/ 2>&1 | tail -2
echo "$PW" | sudo -S ls $G/src/integrations/erp-ssh-program.ts $G/src/integrations/erp-ssh-write.ts 2>&1 | tail -2
echo "$PW" | sudo -S grep -c '"ssh2"' $G/package.json
echo '=== 2) .env.prod 配置 ==='
setkv() {
  k="$1"; v="$2"
  if echo "$PW" | sudo -S grep -q "^${k}=" $D/.env.prod; then
    echo "$PW" | sudo -S sed -i "s|^${k}=.*|${k}=${v}|" $D/.env.prod
  else
    echo "$PW" | sudo -S bash -c "printf '%s=%s\n' '$k' '$v' >> $D/.env.prod"
  fi
}
setkv ERP_WRITE_BACKEND ssh-program
setkv ERP_SSH_HOST 192.168.1.246
setkv ERP_SSH_PORT 22
setkv ERP_SSH_USER tiptop
setkv ERP_SSH_PASSWORD_SECRET file:/run/secrets/erp-ssh.json
setkv ERP_SSH_HOST_KEY_SHA256 "$PIN"
echo "$PW" | sudo -S grep -nE "^(ERP_WRITE_BACKEND|ERP_SSH_HOST|ERP_SSH_PORT|ERP_SSH_USER|ERP_SSH_PASSWORD_SECRET|ERP_SSH_HOST_KEY_SHA256)=" $D/.env.prod | sed 's/=.*/=<set>/'
echo '=== 3) rebuild + recreate ==='
echo "$PW" | sudo -S bash -c "cd $D && docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build governance" 2>&1 | tail -6
sleep 35
echo '=== 4) container ==='
echo "$PW" | sudo -S docker inspect -f 'Status={{.State.Status}} RestartCount={{.RestartCount}} Started={{.State.StartedAt}}' $CT 2>/dev/null | tr -d '\r'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' "$BASE/healthz"
echo "$PW" | sudo -S docker exec $CT sh -c 'printenv ERP_WRITE_BACKEND; printenv ERP_SSH_HOST; printenv ERP_SSH_USER; printenv ERP_SSH_HOST_KEY_SHA256; ls /run/secrets/erp-ssh.json' 2>/dev/null | tr -d '\r' | sed 's/^/  /'
echo "$PW" | sudo -S docker exec $CT node -e "try{require.resolve('ssh2');console.log('ssh2=ok')}catch(e){console.log('ssh2=MISSING')}" 2>/dev/null | tail -1
echo '=== 5) adapter-status ==='
JWT=$(echo "$PW" | sudo -S docker exec $CT sh -c 'printenv JWT_SECRET' 2>/dev/null | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
curl -sk -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/integrations/erp/adapter-status" -o /tmp/as4.json -w '  status=%{http_code}\n'
python3 -c "import json;d=json.load(open('/tmp/as4.json'));print('  mode=',d.get('adapterMode'),'backend=',d.get('backend'),'writeBackend=',d.get('writeBackend'),'writeMode=',d.get('writeMode'),'sshPinned=',d.get('sshHostKeyPinned'),'runtime=',d.get('runtime'))" 2>/dev/null || head -c 400 /tmp/as4.json
echo '=== 6) real read smoke（不写）==='
echo '{"jsonrpc":"2.0","id":41,"method":"tools/call","params":{"name":"erp.query_work_order","arguments":{"workOrderNo":"AEMF-21120001"}}}' > /tmp/tc4.json
curl -sk -X POST "$BASE/api/v1/integrations/erp/mcp" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/tc4.json -o /tmp/tc4-out.json -w '  read=%{http_code}\n'
python3 -c "import json;d=json.load(open('/tmp/tc4-out.json'));r=d.get('result') or {};sc=r.get('structuredContent') or {};print('  isError=',r.get('isError'),'mode=',sc.get('adapterMode'),'status=',(sc.get('workOrder') or {}).get('status'))" 2>/dev/null
echo DEPLOY_TASK83_DONE
