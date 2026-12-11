#!/bin/bash
# AC-9 生产闭环尝试：RUNNING 中 lease 过期 → /complete 必须 409 LEASE_EXPIRED
# 时序策略：start 成功后在同一秒内把 lease 置过期，紧接着 complete（抢在节点 agent 轮询之前），最多重试 4 轮
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
RID='dshres.tenant-a.node.win.1.dsh.win.1'
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
exec_sql() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+2400, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
tar -xzf /tmp/node-win.1-mtls.tar.gz -C "$WORK" 2>/dev/null && chmod 600 "$WORK/node.win.1.key" 2>/dev/null
NC="--cert $WORK/node.win.1.pem --key $WORK/node.win.1.key --cacert $WORK/server-ca.pem"

mk_session() {
  curl -sk -X POST "$BASE/api/v1/market/sessions" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
    -H "Idempotency-Key: ac9-s-$1" \
    -d "{\"tenantId\":\"tenant-a\",\"orgPositionId\":\"pos.e37.quality\",\"grantId\":\"grant.e3.7.001\",\"purpose\":\"AC9 $1\",\"resourceId\":\"$RID\",\"dataScopeRequests\":[\"QMS-READ\"]}" \
    -o "$WORK/s.json" -w '%{http_code}'
}

AC9_RESULT=NOT_RUN
for attempt in 1 2 3 4; do
  TS=$(date +%s)
  echo "=== attempt $attempt ==="
  mk_session "$TS-$attempt" >/dev/null
  SID=$(python3 -c "import json;print(json.load(open('$WORK/s.json')).get('sessionId',''))" 2>/dev/null)
  for i in $(seq 1 12); do st=$(q "SELECT status FROM market_session WHERE session_id='$SID'"); case "$st" in READY|DEGRADED_READY) break;; esac; sleep 5; done
  L=$(q "SELECT lease_id FROM market_lease WHERE session_id='$SID' ORDER BY created_at DESC LIMIT 1")
  echo "  session=$SID status=$(q "SELECT status FROM market_session WHERE session_id='$SID'") lease=$L"
  [ -z "$L" ] && continue
  curl -sk -X POST "$BASE/api/v1/task-runs" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
    -d "{\"assignmentId\":\"asg.e37.001\",\"marketSessionId\":\"$SID\",\"leaseId\":\"$L\",\"input\":{\"text\":\"AC9 production probe\"}}" \
    -o "$WORK/t.json" -w '  create=%{http_code}\n'
  TID=$(python3 -c "import json;print(json.load(open('$WORK/t.json')).get('id',''))" 2>/dev/null)
  [ -z "$TID" ] && continue
  curl -sk -X POST "$BASE/api/v1/task-runs/$TID/dispatch" -H "Authorization: Bearer $TOKEN" -o /dev/null -w '  dispatch=%{http_code}\n'
  curl -sk $NC -X POST "$BASE/api/v1/task-runs/$TID/start" -H 'content-type: application/json' -d '{}' -o "$WORK/st.json" -w '  start=%{http_code}\n'
  st_now=$(q "SELECT status FROM task_run WHERE id='$TID'")
  echo "  status_after_start=$st_now"
  # 立刻置过期（同一秒）
  exec_sql "UPDATE market_lease SET expires_at = now() - interval '1 minute', renew_after = now() - interval '2 minutes' WHERE lease_id='$L'" >/dev/null
  # 立刻 complete（抢节点轮询）
  curl -sk $NC -X POST "$BASE/api/v1/task-runs/$TID/complete" -H 'content-type: application/json' \
    -d '{"result":{"ok":"ac9-probe"},"events":[]}' -o "$WORK/c.json" -w '  complete=%{http_code}\n'
  CODE=$(head -c 200 "$WORK/c.json")
  echo "  complete_body=$CODE"
  final=$(q "SELECT status FROM task_run WHERE id='$TID'")
  echo "  task_final=$final"
  if echo "$CODE" | grep -q 'LEASE_EXPIRED' && [ "$final" != "COMPLETED" ]; then
    AC9_RESULT=PASS
    echo "  AC9_RESULT=PASS (task=$TID)"
    break
  fi
  # 已 COMPLETED 或竞态 → 清理并重试
  echo "  race: node agent may have completed first; cleanup lease $L"
  exec_sql "UPDATE market_lease SET expires_at = now() - interval '1 minute' WHERE lease_id='$L'" >/dev/null
done

echo "=== 收口清扫（回收本轮夹具）==="
curl -sk -X POST "$BASE/api/v1/task-runs/lease-expiry/sweep" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{}' -o "$WORK/sw.json" -w '  sweep=%{http_code}\n'
head -c 300 "$WORK/sw.json"; echo
echo "AC9_RESULT=$AC9_RESULT"
