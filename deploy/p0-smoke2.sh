#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
JWT=$(echo "$PW" | sudo -S docker exec $CT sh -c 'printenv JWT_SECRET' 2>/dev/null | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
cat > /tmp/ont-smoke.yaml <<'YAML'
apiVersion: eaagp.io/v1
kind: Ontology
metadata:
  name: smoke
  version: 1.0.0
domain:
  id: smoke
  name: smoke
objects:
  - id: A
    name: a
    properties:
      - name: x
        type: string
YAML
BODY=$(node -e 'const fs=require("fs");process.stdout.write(JSON.stringify({source:fs.readFileSync("/tmp/ont-smoke.yaml","utf8")}))')
echo "$BODY" > /tmp/ov-body.json
echo '=== ontology validate锛坰ource 瀛楁锛?=='
curl -sk -X POST "$BASE/api/v1/ontologies/validate" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/ov-body.json -o /tmp/ov2.json -w '  validate=%{http_code}\n'
head -c 600 /tmp/ov2.json; echo
echo '=== ontology compile ==='
curl -sk -X POST "$BASE/api/v1/ontologies/compile" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/ov-body.json -o /tmp/oc2.json -w '  compile=%{http_code}\n'
head -c 400 /tmp/oc2.json; echo
echo '=== OBS 浼氳瘽璇︽儏锛堝凡鏈変細璇濓級==='
SID=$(echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT session_id FROM market_session ORDER BY created_at DESC LIMIT 1" 2>/dev/null | tr -d '\r')
curl -sk -H "Authorization: Bearer $TOKEN" -o /tmp/ses.json -w "  detail($SID)=%{http_code}\n" "$BASE/api/v1/tenants/tenant-a/sessions/$SID"
python3 -c "import json;d=json.load(open('/tmp/ses.json'));print('  status=',d.get('status'),' authz=',((d.get('authorization') or {}).get('decision') or {}).get('decision'))" 2>/dev/null || true
echo 'SMOKE2_DONE'

