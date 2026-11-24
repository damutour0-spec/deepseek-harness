#!/bin/bash
# P0 生产冒烟：新端点 + console + 既有回归
# QA P0 C4-1：schema_migrations 的实际列是 filename（不是 version）；错误不得被 2>/dev/null 吞掉。
# DB 断言失败会打印原始错误并让脚本以非零退出（不再出现"检查输出为空却像通过"）。
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
FAILED=0
q() {
  local sql="$1" out rc
  out=$(echo "$PW" | sudo -S -p '' docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -v ON_ERROR_STOP=1 -c "$sql" 2>&1)
  rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "DB_CHECK_FAILED rc=$rc sql=$sql" >&2
    printf '%s\n' "$out" | tr -d '\r' >&2
    FAILED=1
    return 0
  fi
  printf '%s\n' "$out" | tr -d '\r'
}
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
# prod compose 的 JWT_SECRET 可能来自 prod 文件；若容器 env 与之不同，用容器内值
CID_JWT=$(echo "$PW" | sudo -S docker exec $CT sh -c 'printenv JWT_SECRET' 2>/dev/null | tr -d '\r')
[ -n "${CID_JWT:-}" ] && JWT="$CID_JWT"
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo '=== 1) 新端点（asset-types / lifecycle / ontology validate）==='
curl -sk -H "Authorization: Bearer $TOKEN" -o /tmp/at.json -w '  asset-types=%{http_code}\n' "$BASE/api/v1/asset-types"
head -c 320 /tmp/at.json; echo
curl -sk -X POST "$BASE/api/v1/ontologies/validate" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"yaml":"apiVersion: eaagp.io/v1\nkind: Ontology\nmetadata:\n  name: smoke\n  version: 1.0.0\ndomain:\n  id: smoke\n  name: smoke\nobjects:\n  - id: A\n    name: a\n    properties:\n      - name: x\n        type: string\n"}' \
  -o /tmp/ov.json -w '  validate=%{http_code}\n'
head -c 400 /tmp/ov.json; echo
echo '=== 2) 既有回归（会话列表/资产列表）==='
curl -sk -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  sessions=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions?limit=1"
curl -sk -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  assets=%{http_code}\n' "$BASE/api/v1/assets?limit=1"
echo '=== 3) console 新 bundle ==='
HTML=$(curl -sk -H 'Cache-Control: no-cache' "$BASE/")
echo "$HTML" | grep -oE 'assets/index-[A-Za-z0-9_-]+\.js' | head -2
JS=$(echo "$HTML" | grep -oE 'assets/index-[A-Za-z0-9_-]+\.js' | head -1)
[ -n "$JS" ] && curl -sk -o /dev/null -w "  $JS=%{http_code} size=%{size_download}\n" "$BASE/$JS"
echo '=== 4) DB 迁移与表 ==='
q "SELECT 'migrations='||COALESCE(string_agg(filename,',' ORDER BY filename),'(none)') FROM schema_migrations WHERE filename LIKE '%v5%'"
q "SELECT 'asset_types='||COALESCE(string_agg(code,','),'(none)') FROM asset_type"
echo "SMOKE_DONE failed=$FAILED"
exit "$FAILED"
