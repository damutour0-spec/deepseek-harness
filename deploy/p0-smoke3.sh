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
python3 -c 'import json;print(json.dumps({"source":open("/tmp/ont-smoke.yaml").read()}))' > /tmp/ov-body.json
echo '=== ontology validate ==='
curl -sk -X POST "$BASE/api/v1/ontologies/validate" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/ov-body.json -o /tmp/ov2.json -w '  validate=%{http_code}\n'
head -c 700 /tmp/ov2.json; echo
echo '=== ontology compile ==='
curl -sk -X POST "$BASE/api/v1/ontologies/compile" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/ov-body.json -o /tmp/oc2.json -w '  compile=%{http_code}\n'
head -c 500 /tmp/oc2.json; echo
echo '=== asset-types ==='
curl -sk -H "Authorization: Bearer $TOKEN" -o /tmp/at.json -w '  asset-types=%{http_code}\n' "$BASE/api/v1/asset-types"
head -c 200 /tmp/at.json; echo
echo 'SMOKE3_DONE'
