#!/bin/bash
# 派发 E3-3 任务并等待节点执行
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
RUN="${1:-run.1795064508238}"

echo "=== dispatch $RUN ==="
curl -sk -X POST "$BASE/api/v1/task-runs/$RUN/dispatch" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{}' \
  -w '\nstatus=%{http_code}\n' 2>&1 | tail -3

echo '=== 等待节点执行（每 10s 查一次，最多 90s） ==='
for i in $(seq 1 9); do
  sleep 10
  row=$(echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
    -c "SELECT status FROM task_run WHERE id='$RUN'" 2>/dev/null | tr -d '\r')
  echo "  t+$((i*10))s status=$row"
  case "$row" in
    COMPLETED|FAILED|CANCELLED|ARCHIVED) break ;;
  esac
done

echo '=== 最终状态 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT id||' | status='||status||' | review='||COALESCE(review_state,'-') FROM task_run WHERE id='$RUN'" 2>/dev/null
echo '=== 结果 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT COALESCE(left(result::text, 900),'(null)') FROM task_run WHERE id='$RUN'" 2>/dev/null
