#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
G=/opt/eaagp/governance
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1"; }
echo '=== 1) 源码是否更新 ==='
echo "$PW" | sudo -S grep -c "validateOntologyAssetTypeContent" $G/src/asset-type-registry.ts 2>/dev/null || echo "grep_fail"
echo "$PW" | sudo -S ls $G/db/migration-v55-phase2-node-capabilities.sql $G/src/delivery/capabilities.ts 2>&1 | tail -3
echo '=== 2) 容器 ==='
echo "$PW" | sudo -S docker inspect -f 'Cmd={{json .Config.Cmd}} Status={{.State.Status}} RestartCount={{.RestartCount}} Started={{.State.StartedAt}}' $CT 2>/dev/null | tr -d '\r'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' "$BASE/healthz"
echo '=== 3) DB 迁移/列 ==='
q "SELECT 'migrations='||COALESCE(string_agg(filename,',' ORDER BY filename DESC),'(none)') FROM (SELECT DISTINCT filename FROM schema_migrations ORDER BY filename DESC LIMIT 6) x"
q "SELECT 'node_capabilities_col='||count(1) FROM information_schema.columns WHERE table_name='node' AND column_name='capabilities'"
echo '=== 4) validate 行为（C1）==='
JWT=$(echo "$PW" | sudo -S docker exec $CT sh -c 'printenv JWT_SECRET' 2>/dev/null | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
# 负向：无 objects
echo '{"content":{"apiVersion":"eaagp.io/v1","kind":"Ontology","metadata":{"name":"bad","version":"1.0.0"},"domain":{"id":"d","name":"d"},"objects":[]}}' > /tmp/neg.json
curl -sk -X POST "$BASE/api/v1/asset-types/ontology/validate" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/neg.json -o /tmp/neg-out.json -w '  negative_http=%{http_code}\n'
head -c 350 /tmp/neg-out.json; echo
# 正向：合法
cat > /tmp/pos.yaml <<'YAML'
apiVersion: eaagp.io/v1
kind: Ontology
metadata:
  name: smoke-ok
  version: 1.0.0
domain:
  id: smoke
  name: smoke
objects:
  - id: A
    name: a
    primaryKey: id
    properties:
      - name: id
        type: string
YAML
python3 -c 'import json;print(json.dumps({"content":open("/tmp/pos.yaml").read()}))' > /tmp/pos.json
curl -sk -X POST "$BASE/api/v1/asset-types/ontology/validate" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/pos.json -o /tmp/pos-out.json -w '  positive_http=%{http_code}\n'
head -c 350 /tmp/pos-out.json; echo
echo '=== 5) 既有回归 ==='
curl -sk -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  asset-types=%{http_code}\n' "$BASE/api/v1/asset-types"
curl -sk -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  sessions=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions?limit=1"
curl -sk -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  assets=%{http_code}\n' "$BASE/api/v1/assets?limit=1"
echo 'VERIFY_C3_DONE'
