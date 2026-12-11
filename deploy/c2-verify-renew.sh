#!/bin/bash
# C2 真机验证：正向续租（等待 renew_after 窗口）→ sequence+1、generation 不变、幂等重放
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
SID='ses.1795418902481.872426a9'
L='lease.1795418902482.61f5e2c8'
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
tar -xzf /tmp/node-win.1-mtls.tar.gz -C "$WORK" 2>/dev/null && chmod 600 "$WORK/node.win.1.key" 2>/dev/null
NC="--cert $WORK/node.win.1.pem --key $WORK/node.win.1.key --cacert $WORK/server-ca.pem"

echo '=== 等待 renew_after 窗口（最多 240s）==='
for i in $(seq 1 24); do
  ok=$(q "SELECT (renew_after <= now())::text FROM market_lease WHERE lease_id='$L'")
  [ "$ok" = "true" ] && { echo "  ready at t+$((i*10))s"; break; }
  sleep 10
done
BASE_Q=$(q "SELECT 'before: seq='||sequence||' gen='||lease_generation||' expires='||expires_at::text||' renew_after='||renew_after::text FROM market_lease WHERE lease_id='$L'")
echo "  $BASE_Q"
SEQ=$(q "SELECT sequence FROM market_lease WHERE lease_id='$L'")
GEN=$(q "SELECT lease_generation FROM market_lease WHERE lease_id='$L'")

echo '=== 正向续租 ==='
curl -sk $NC -X POST "$BASE/api/v1/market/sessions/$SID/lease/renew" -H 'content-type: application/json' \
  -H "Idempotency-Key: c2-renew-positive-1" \
  -d "{\"leaseId\":\"$L\",\"presentedSequence\":$SEQ,\"leaseGeneration\":$GEN}" \
  -o "$WORK/r1.json" -w '  renew=%{http_code}\n'
head -c 460 "$WORK/r1.json"; echo
q "SELECT 'after: seq='||sequence||' gen='||lease_generation||' last_renewed='||COALESCE(last_renewed_at::text,'-')||' expires='||expires_at::text||' grace='||COALESCE(renewal_grace_until::text,'-') FROM market_lease WHERE lease_id='$L'"

echo '=== 幂等重放（同 Idempotency-Key 同载荷）==='
curl -sk $NC -X POST "$BASE/api/v1/market/sessions/$SID/lease/renew" -H 'content-type: application/json' \
  -H "Idempotency-Key: c2-renew-positive-1" \
  -d "{\"leaseId\":\"$L\",\"presentedSequence\":$SEQ,\"leaseGeneration\":$GEN}" \
  -D "$WORK/h2.txt" -o "$WORK/r2.json" -w '  replay=%{http_code}\n'
grep -i 'idempotent' "$WORK/h2.txt" || true
q "SELECT 'after_replay: seq='||sequence||' gen='||lease_generation FROM market_lease WHERE lease_id='$L'"

echo '=== generation 陈旧续租 → 期望 409 LEASE_GENERATION_STALE ==='
SEQ2=$(q "SELECT sequence FROM market_lease WHERE lease_id='$L'")
curl -sk $NC -X POST "$BASE/api/v1/market/sessions/$SID/lease/renew" -H 'content-type: application/json' \
  -H "Idempotency-Key: c2-renew-stale-$(date +%s)" \
  -d "{\"leaseId\":\"$L\",\"presentedSequence\":$SEQ2,\"leaseGeneration\":99}" \
  -o "$WORK/r3.json" -w '  stale=%{http_code}\n'
head -c 300 "$WORK/r3.json"; echo
echo 'RENEW_VERIFY_DONE'
