#!/bin/bash
# 创建 E3-3 真实任务（TaskRun），绑定已 ready 的 assignment
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
ENVF=/opt/eaagp/deploy/.env.prod
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
BASE=https://eaagp.lcetron.com:4433
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" deploy-governance-1 node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const payload = { sub: "00002018", iat: now, nbf: now, exp: now+900, iss: "mfg-governance", aud: "mfg-console" };
const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
process.stdout.write(body+"."+createHmac("sha256", process.env.JWT_SECRET).update(body).digest("base64url"));
' 2>/dev/null | tr -d '\r')

echo '=== 触发任务 ==='
curl -sk -X POST "$BASE/api/v1/task-runs" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"assignmentId":"asg.e3.001","input":{"prompt":"这是 EAAGP E3-3 真机验证任务。请只回复：E3-3 OK"}}' \
  -w '\nstatus=%{http_code}\n' 2>&1 | tail -5
