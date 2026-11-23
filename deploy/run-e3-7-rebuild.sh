#!/bin/bash
# E3-7 重建编排：artifact（重建产物，加入 provider）→ 产物评估 → finish（release/manifest/grant）
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
DBURL=$(echo "$PW" | sudo -S docker exec "$CT" printenv DATABASE_URL | tr -d '\r')

echo "$PW" | sudo -S docker cp /tmp/seed-e3-7.mjs "$CT":/app/seed-e3-7.mjs >/dev/null || { echo COPY_FAILED; exit 1; }
phase() { echo "$PW" | sudo -S docker exec -w /app -e DATABASE_URL="$DBURL" "$CT" node seed-e3-7.mjs "$1"; }

echo '=== [1] phase=artifact ==='
OUT=$(phase artifact) || { echo "$OUT"; exit 1; }
echo "$OUT"
DIGEST=$(printf '%s\n' "$OUT" | sed -n 's/^ARTIFACT_REBUILT=//p')
ART=$(printf '%s\n' "$OUT" | sed -n 's/^PHASE=[^ ]* ARTIFACT=\([^ ]*\).*/\1/p')

if [ -n "${DIGEST:-}" ] && [ -n "${ART:-}" ]; then
  echo "=== [2] 对新产物跑技术评估（artifactId=$ART） ==="
  curl -sk -X POST "$BASE/api/v1/evaluation-runs" \
    -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
    -d "{\"artifactId\":\"$ART\",\"datasetVersion\":\"artifact-technical-regression-v1\"}" \
    -o /tmp/e37eval.json -w '  status=%{http_code}\n'
  python3 - <<'PY'
import json
try:
    d=json.load(open('/tmp/e37eval.json'))
except Exception:
    print('  无法解析评估响应'); raise SystemExit
if 'error' in d:
    print('  error:', d['error'].get('code'), d['error'].get('message'))
else:
    cl=d.get('closure') or {}
    print('  evalId=', d.get('id'), 'status=', d.get('status'), 'closure=', cl.get('status'),
          'assets=', len(cl.get('assets') or []), 'failures=', cl.get('failures'))
PY
else
  echo '  (产物已含 provider，跳过重建与评估)'
fi

echo '=== [3] phase=finish ==='
phase finish
echo "EXIT=$?"
