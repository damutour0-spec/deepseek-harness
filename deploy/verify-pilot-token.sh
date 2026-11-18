#!/bin/bash
# 验证试点用户 token → API
set -u
ENVF=/opt/eaagp/deploy/.env.prod
JWT=$(grep '^JWT_SECRET=' "$ENVF" | cut -d= -f2-)
echo "jwt_len=${#JWT}"

docker exec -e JWT_SECRET="$JWT" deploy-governance-1 node -e '
const { createHmac } = require("crypto");
function issue(sub){
  const now = Math.floor(Date.now()/1000);
  const payload = { sub, iat: now, nbf: now, exp: now+3600, iss: "mfg-governance", aud: "mfg-console" };
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", process.env.JWT_SECRET).update(body).digest("base64url");
  return body+"."+sig;
}
console.log(issue(process.argv[1]));
' 00002018 > /tmp/tok.txt 2>/dev/null
TOKEN=$(cat /tmp/tok.txt)
echo "token_len=${#TOKEN}"
echo "=== /auth/me ==="
curl -s -m 10 -H "Authorization: Bearer $TOKEN" https://eaagp.lcetron.com:4433/auth/me
echo
echo "=== /api/v1/assets ==="
curl -s -m 10 -H "Authorization: Bearer $TOKEN" https://eaagp.lcetron.com:4433/api/v1/assets | head -c 300
echo
