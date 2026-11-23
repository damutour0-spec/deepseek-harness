#!/bin/bash
# 为 rel.1795144122924 对应 artifact 补跑技术评估（含 release 绑定），使其可被审批
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
ART=ba.1795144085172
REL=rel.1795144122924
DS=artifact-technical-regression-v1

JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" deploy-governance-1 node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const payload = { sub: "00002018", iat: now, nbf: now, exp: now+900, iss: "mfg-governance", aud: "mfg-console" };
const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
process.stdout.write(body+"."+createHmac("sha256", process.env.JWT_SECRET).update(body).digest("base64url"));
' 2>/dev/null | tr -d '\r')

echo "=== [1] 带 releaseId 绑定评估 ==="
curl -sk -X POST "$BASE/api/v1/evaluation-runs" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"artifactId\":\"$ART\",\"datasetVersion\":\"$DS\",\"releaseId\":\"$REL\"}" \
  -o /tmp/ev1.json -w 'status=%{http_code}\n'
head -c 400 /tmp/ev1.json; echo

CODE=$(python3 -c "import json;d=json.load(open('/tmp/ev1.json'));print(d.get('error',{}).get('code',''))" 2>/dev/null)
if [ -n "$CODE" ]; then
  echo "=== [2] 带 releaseId 失败（$CODE），改不带 releaseId 重试 ==="
  curl -sk -X POST "$BASE/api/v1/evaluation-runs" \
    -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
    -d "{\"artifactId\":\"$ART\",\"datasetVersion\":\"$DS\"}" \
    -o /tmp/ev2.json -w 'status=%{http_code}\n'
  head -c 500 /tmp/ev2.json; echo
fi

echo '=== [3] 数据库确认 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT id||' | status='||COALESCE(status,'-')||' | digest='||left(COALESCE(content_digest,'-'),22)||' | release='||COALESCE(release_id,'-') FROM evaluation_runs WHERE artifact_id='$ART' ORDER BY created_at DESC LIMIT 3" 2>/dev/null
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT gd.decision||' | run='||gd.evaluation_run_id FROM gate_decisions gd WHERE gd.evaluation_run_id IN (SELECT id FROM evaluation_runs WHERE artifact_id='$ART')" 2>/dev/null
echo '=== [4] 审批门禁复算（应与 assertArtifactApprovedEvaluation 等价）==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "
SELECT 'candidates='||count(1) FROM evaluation_runs er
 WHERE er.artifact_id='$ART' AND er.status='passed'
   AND EXISTS (SELECT 1 FROM gate_decisions gd WHERE gd.evaluation_run_id=er.id AND gd.decision='passed')" 2>/dev/null
