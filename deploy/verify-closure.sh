#!/bin/bash
# E3-7 #2 验证：migration-v49 生效 + 结构化闭包实际写入
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
q() {
  # QA P0 C4-1：schema_migrations 的列是 filename；psql 错误不再被 2>/dev/null 吞掉。
  local out rc
  out=$(echo "$PW" | sudo -S -p '' docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -v ON_ERROR_STOP=1 -c "$1" 2>&1)
  rc=$?
  if [ "$rc" -ne 0 ]; then
    echo "DB_CHECK_FAILED rc=$rc sql=$1" >&2
    printf '%s\n' "$out" | tr -d '\r' >&2
    return 0
  fi
  printf '%s\n' "$out" | tr -d '\r'
}
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+900, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo '=== [1] 迁移列 ==='
q "SELECT 'closure col: '||count(1) FROM information_schema.columns WHERE table_name='evaluation_runs' AND column_name='closure'"
q "SELECT 'closure_digest col: '||count(1) FROM information_schema.columns WHERE table_name='evaluation_runs' AND column_name='closure_digest'"
q "SELECT 'schema_migrations v49: '||count(1) FROM schema_migrations WHERE filename LIKE '%v49%'"

echo '=== [2] 有资产的岗位包是否存在产物 ==='
q "SELECT 'pkg='||rp.id||' artifact='||COALESCE((SELECT id FROM build_artifact b WHERE b.role_package_id=rp.id ORDER BY created_at DESC LIMIT 1),'(none)') FROM role_package rp WHERE rp.id='role.e37.quality@1.0.0'"

ART=$(q "SELECT COALESCE((SELECT id FROM build_artifact b WHERE b.role_package_id='role.e37.quality@1.0.0' ORDER BY created_at DESC LIMIT 1),'')")
RUN_ART="${ART:-art.001}"
echo "=== [3] 对 $RUN_ART 跑产物评估 ==="
curl -sk -X POST "$BASE/api/v1/evaluation-runs" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"artifactId\":\"$RUN_ART\",\"datasetVersion\":\"artifact-technical-regression-v1\"}" \
  -o /tmp/cl.json -w '  status=%{http_code}\n'
python3 - <<'PY'
import json
d=json.load(open('/tmp/cl.json'))
if 'error' in d:
    print('  error:', d['error'].get('code'), d['error'].get('message'))
else:
    cl=d.get('closure') or {}
    print('  evalId=', d.get('id'), 'status=', d.get('status'), 'tenant=', d.get('tenant_id'))
    print('  closureDigest=', d.get('closureDigest'))
    print('  closure.status=', cl.get('status'), 'declaredTotal=', cl.get('declaredTotal'), 'referencedTotal=', cl.get('referencedTotal'), 'failures=', cl.get('failures'))
    for a in cl.get('assets', []):
        print('    asset:', a.get('assetId'), a.get('version'), 'evalId=', a.get('evaluationId'), 'status=', a.get('evaluationStatus'), 'digest=', (a.get('contentDigest') or '')[:22])
PY

echo '=== [4] 数据库中的闭包落库 ==='
q "SELECT id||' | closure_digest='||COALESCE(left(closure_digest,26),'(null)')||' | assets='||COALESCE(jsonb_array_length(closure->'assets'),0)||' | status='||COALESCE(closure->>'status','(null)') FROM evaluation_runs WHERE closure IS NOT NULL ORDER BY created_at DESC LIMIT 3"
echo '=== [5] 老数据兼容（closure 为 NULL 的历史行数） ==='
q "SELECT 'legacy_rows='||count(1) FROM evaluation_runs WHERE closure IS NULL"
