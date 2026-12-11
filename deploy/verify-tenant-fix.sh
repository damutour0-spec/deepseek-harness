#!/bin/bash
# 验证 13f47f5：tenant-a 的产物评估必须写入 tenant-a，不得回退 default
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+900, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo '=== [1] art.001 的租户链路 ==='
q "SELECT 'artifact='||ba.id||' pkg='||ba.role_package_id||' role_tenant='||COALESCE(rd.tenant_id,'(null)')||' pkg_digest='||left(COALESCE(ba.content_digest,'-'),22) FROM build_artifact ba JOIN role_package rp ON rp.id=ba.role_package_id JOIN role_definition rd ON rd.id=rp.role_id WHERE ba.id='art.001'"

echo '=== [2] 部署后代码中的租户解析 ==='
echo -n '  dist 是否含 ROLE_TENANT_UNRESOLVED: '; echo "$PW" | sudo -S docker exec $CT sh -c 'grep -c ROLE_TENANT_UNRESOLVED /app/dist/asset-production.js 2>/dev/null || echo 0'
echo -n '  dist 是否仍有硬编码 ($1,\x27default\x27: '; echo "$PW" | sudo -S docker exec $CT sh -c 'grep -c ",\x27default\x27," /app/dist/asset-production.js 2>/dev/null || echo 0'

echo '=== [3] 对 art.001 跑产物评估（真实调用） ==='
curl -sk -X POST "$BASE/api/v1/evaluation-runs" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"artifactId":"art.001","datasetVersion":"artifact-technical-regression-v1"}' \
  -o /tmp/ev-tenant.json -w '  status=%{http_code}\n'
python3 - <<'PY'
import json
try:
    d=json.load(open('/tmp/ev-tenant.json'))
except Exception:
    print('  无法解析响应'); raise SystemExit
if 'error' in d:
    print('  error:', d['error'].get('code'), d['error'].get('message'))
else:
    print('  evalId=', d.get('id'), 'tenant_id=', d.get('tenant_id'), 'status=', d.get('status'), 'gate=', d.get('gateDecision'))
    for c in d.get('checks', []):
        if c.get('key') == 'assetEvaluationClosure':
            print('  closure=', json.dumps(c, ensure_ascii=False))
PY

echo '=== [4] 数据库确认（近 3 条评估租户分布） ==='
q "SELECT id||' | tenant='||tenant_id||' | art='||COALESCE(artifact_id,'-')||' | status='||COALESCE(status,'-') FROM evaluation_runs ORDER BY created_at DESC LIMIT 3"
echo '=== [5] 租户分布统计（应出现 tenant-a） ==='
q "SELECT tenant_id||' : '||count(1) FROM evaluation_runs GROUP BY tenant_id ORDER BY 1"
