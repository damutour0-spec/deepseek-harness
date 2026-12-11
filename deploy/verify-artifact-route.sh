#!/bin/bash
# task-1 生产验证：路由已上线 + 鉴权行为符合契约（人类身份必须被拒）
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+900, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')

echo '=== [1] dist 内是否含新路由 ==='
echo -n '  ARTIFACT_CONTENT_PATH: '; echo "$PW" | sudo -S docker exec $CT sh -c 'grep -c "entries/:entryRef/content" /app/dist/delivery/session-artifact-content.js 2>/dev/null || echo 0'
echo -n '  registerSessionArtifactContent 已挂载: '; echo "$PW" | sudo -S docker exec $CT sh -c 'grep -c "registerSessionArtifactContent" /app/dist/index.js 2>/dev/null || echo 0'

echo '=== [2] 人类身份调用 → 期望 403 NODE_IDENTITY_REQUIRED ==='
curl -sk -o /tmp/c1.json -w '  status=%{http_code}\n' \
  -H "Authorization: Bearer $TOKEN" \
  "$BASE/api/v1/market/sessions/ses.nonexistent/entries/skill.x/content"
head -c 220 /tmp/c1.json; echo

echo '=== [3] 不存在会话（人类身份）→ 应先 403 而非 404（鉴权优先） ==='
curl -sk -o /tmp/c2.json -w '  status=%{http_code}\n' \
  "$BASE/api/v1/market/sessions/ses.nonexistent/entries/skill.x/content"
head -c 220 /tmp/c2.json; echo

echo '=== [4] 真实 E3 会话（已 READY 的历史会话）人类身份 → 期望 403 ==='
SID=$(echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT session_id FROM market_session ORDER BY created_at DESC LIMIT 1" 2>/dev/null | tr -d '\r')
echo "  sessionId=$SID"
curl -sk -o /tmp/c3.json -w '  status=%{http_code}\n' -H "Authorization: Bearer $TOKEN" \
  "$BASE/api/v1/market/sessions/$SID/entries/skill.e37.01/content"
head -c 240 /tmp/c3.json; echo
