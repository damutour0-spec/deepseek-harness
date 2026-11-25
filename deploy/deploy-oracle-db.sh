#!/bin/bash
# 部署 Oracle 直连后端（task-76）并切 real
set -u
PW="${EAAGP_SUDO_PW:?}"
G=/opt/eaagp/governance
D=/opt/eaagp/deploy
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
echo '=== 1) 同步 governance 源码 ==='
echo "$PW" | sudo -S rm -rf /tmp/gov-x && echo "$PW" | sudo -S mkdir -p /tmp/gov-x
echo "$PW" | sudo -S tar -xzf /tmp/c2-governance.tar.gz -C /tmp/gov-x 2>&1 | tail -2
echo "$PW" | sudo -S cp -a /tmp/gov-x/. $G/ 2>&1 | tail -2
echo "$PW" | sudo -S ls $G/src/integrations/erp-db-oracle.ts $G/src/integrations/erp-db-sql.ts 2>&1 | tail -2
echo "$PW" | sudo -S grep -c "oracledb" $G/package.json 2>/dev/null || echo pkg_grep_fail
echo '=== 2) 同步 compose ==='
echo "$PW" | sudo -S cp $D/docker-compose.prod.yml $D/docker-compose.prod.yml.bak-oracledb-$(date +%s) 2>/dev/null
echo "$PW" | sudo -S cp /tmp/docker-compose.prod.yml $D/docker-compose.prod.yml
echo "$PW" | sudo -S file $D/docker-compose.prod.yml
echo "$PW" | sudo -S grep -nE "instantclient|ERP_BACKEND|ERP_DB_|LD_LIBRARY_PATH" $D/docker-compose.prod.yml | head -12
echo '=== 3) 更新 .env.prod ==='
setkv() {
  k="$1"; v="$2"
  if echo "$PW" | sudo -S grep -q "^${k}=" $D/.env.prod; then
    echo "$PW" | sudo -S sed -i "s|^${k}=.*|${k}=${v}|" $D/.env.prod
  else
    echo "$PW" | sudo -S bash -c "printf '%s=%s\n' '$k' '$v' >> $D/.env.prod"
  fi
}
setkv ERP_ADAPTER_MODE real
setkv ERP_BACKEND oracle-db
setkv ERP_DB_CONNECT_STRING 192.168.1.246:1521/topprod
setkv ERP_DB_USER LCCS
setkv ERP_DB_PASSWORD_SECRET file:/run/secrets/erp-oracle.json
setkv ERP_DB_CLIENT_LIB_DIR /opt/oracle/instantclient_19_28
setkv ERP_ALLOW_MOCK_IN_PRODUCTION false
echo "$PW" | sudo -S grep -nE "^(ERP_ADAPTER_MODE|ERP_BACKEND|ERP_DB_CONNECT_STRING|ERP_DB_USER|ERP_DB_PASSWORD_SECRET|ERP_DB_CLIENT_LIB_DIR|ERP_ALLOW_MOCK_IN_PRODUCTION|GATEWAY_MCP_ALLOW)=" $D/.env.prod
echo '=== 4) 重建（Dockerfile 变更：libaio1 + oracledb）==='
echo "$PW" | sudo -S bash -c "cd $D && docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --build governance" 2>&1 | tail -8
sleep 30
echo '=== 5) 容器/env ==='
echo "$PW" | sudo -S docker inspect -f 'Status={{.State.Status}} RestartCount={{.RestartCount}} Started={{.State.StartedAt}}' $CT 2>/dev/null | tr -d '\r'
echo "$PW" | sudo -S docker exec $CT sh -c 'printenv NODE_ENV; printenv ERP_ADAPTER_MODE; printenv ERP_BACKEND; printenv ERP_DB_CONNECT_STRING; printenv ERP_DB_USER; printenv ERP_DB_CLIENT_LIB_DIR; printenv LD_LIBRARY_PATH' 2>/dev/null | tr -d '\r' | sed 's/^/  /'
echo "$PW" | sudo -S docker exec $CT ls -l /opt/oracle/instantclient_19_28/libclntsh.so 2>/dev/null | sed 's/^/  /'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' "$BASE/healthz"
echo '=== 6) adapter-status ==='
JWT=$(echo "$PW" | sudo -S docker exec $CT sh -c 'printenv JWT_SECRET' 2>/dev/null | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+3600, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
curl -sk -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/integrations/erp/adapter-status" -o /tmp/as3.json -w '  status=%{http_code}\n'
head -c 600 /tmp/as3.json; echo
echo '=== 7) 真实读工具 ==='
call() {
  name="$1"; args="$2"; id="$3"
  printf '{"jsonrpc":"2.0","id":%s,"method":"tools/call","params":{"name":"%s","arguments":%s}}' "$id" "$name" "$args" > /tmp/tc.json
  curl -sk -X POST "$BASE/api/v1/integrations/erp/mcp" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/tc.json -o /tmp/tc-out.json -w "  $name http=%{http_code}\n"
  python3 -c "import json;d=json.load(open('/tmp/tc-out.json'));r=d.get('result') or {};sc=r.get('structuredContent') or {};print('    isError=',r.get('isError'),'mode=',sc.get('adapterMode'),'keys=',list(sc.keys())[:8]);print('    data=',json.dumps(sc,ensure_ascii=False)[:600])" 2>/dev/null || head -c 400 /tmp/tc-out.json
}
call erp.query_work_order '{"workOrderNo":"AEMF-21120001"}' 11
call eaagp.check_kitting '{"workOrderNo":"AEMF-21120001"}' 12
call eaagp.check_kitting '{"workOrderNo":"AEMF-21120022"}' 13
echo '=== 8) 审计/回归 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'audit='||count(1) FROM erp_audit_event" 2>/dev/null | tr -d '\r'
curl -sk -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  asset-types=%{http_code}\n' "$BASE/api/v1/asset-types"
curl -sk -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  sessions=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions?limit=1"
echo ORACLE_DB_DEPLOY_DONE
