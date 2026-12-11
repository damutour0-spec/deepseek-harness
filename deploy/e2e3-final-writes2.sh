#!/bin/bash
# E2E-3 写验证 v2：使用已创建审批 id=3/4，干净传参
set -u
PW="${EAAGP_SUDO_PW:?}"
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
IC=/opt/oracle/instantclient_19_28
export LD_LIBRARY_PATH=$IC:${LD_LIBRARY_PATH:-}
WO_A=AEMF-21120002
WO_B=AEMF-21120003
PSQL() { echo "$PW" | sudo -S -p '' docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -q -t -A "$@" 2>/dev/null; }
ORA() { $IC/sqlplus -L -S "LCCS/lccs@//192.168.1.246:1521/topprod" <<EOF 2>&1 | tr -d '\r'
set pagesize 30 linesize 140 feedback off
$1
exit;
EOF
}
JWT=$(echo "$PW" | sudo -S -p '' docker exec $CT sh -c 'printenv JWT_SECRET' | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S -p '' docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' | tr -d '\r')

echo '=== 0. 审批单状态 ==='
PSQL -c "SELECT id, requester, tool, status, decided_by FROM approval ORDER BY id"
AP_A=$(PSQL -c "SELECT id FROM approval WHERE decided_by='p07-test-approver' AND reason LIKE '%issue4%' AND status='approved' ORDER BY id DESC LIMIT 1")
AP_B=$(PSQL -c "SELECT id FROM approval WHERE decided_by='p07-test-approver' AND reason LIKE '%release%' AND status='approved' ORDER BY id DESC LIMIT 1")
echo "AP_A=[$AP_A] AP_B=[$AP_B]"
case "$AP_A" in ''|*[!0-9]*) echo 'FATAL: bad AP_A'; exit 1;; esac
case "$AP_B" in ''|*[!0-9]*) echo 'FATAL: bad AP_B'; exit 1;; esac
echo '=== 1. BEFORE ==='
ORA "select sfb01, sfb04 from sfb_file where sfb01 in ('$WO_A','$WO_B') order by sfb01;"
echo '=== 2. 策略 ==='
PSQL -c "INSERT INTO policy (subject,resource,action,data_scope,effect) VALUES ('admin','erp.work-order:$WO_A','erp.update_work_order_status','tenant-a','allow'),('admin','erp.work-order:$WO_B','erp.update_work_order_status','tenant-a','allow')"
PSQL -c "SELECT 'policy_rows='||count(1) FROM policy"

wcall() {
  local id="$1" wo="$2" target="$3" appr="$4" key="$5"
  printf '{"jsonrpc":"2.0","id":%s,"method":"tools/call","params":{"name":"erp.update_work_order_status","arguments":{"workOrderNo":"%s","target":"%s","idempotencyKey":"%s","approvalId":"%s","reason":"P0-7 E2E-3 %s validation"}}}' "$id" "$wo" "$target" "$key" "$appr" "$target" > /tmp/write2-$id.json
  curl -sk -X POST "$BASE/api/v1/integrations/erp/mcp" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/write2-$id.json -o /tmp/write2-$id-out.json -w "  $wo $target http=%{http_code}\n"
  python3 -c "
import json
d=json.load(open('/tmp/write2-$id-out.json'))
r=d.get('result') or {}; sc=r.get('structuredContent') or {}
keys=['workOrderNo','changed','fromStatus','toStatus','reasonCode','idempotencyKey','replayed','notice','requestedTargetStatus']
print('  isError=',r.get('isError'))
print('  result=',json.dumps({k:sc.get(k) for k in keys},ensure_ascii=False))
prog=sc.get('program') or {}
print('  program_code=',prog.get('code'),' msg=',prog.get('message'),' rc=',prog.get('exitCode'))
if r.get('isError'): print('  error=',json.dumps(sc.get('error') or d.get('error'),ensure_ascii=False)[:500])
" 2>/dev/null || head -c 700 /tmp/write2-$id-out.json
}
echo '=== 3. WRITE A: issue4 AEMF-21120002 (2->4) ==='
wcall 73 "$WO_A" issue4 "$AP_A" p07-e2e3-issue4-1
echo '=== 4. WRITE B: release AEMF-21120003 (1->2) ==='
wcall 74 "$WO_B" release "$AP_B" p07-e2e3-release-2
echo '=== 5. AFTER ==='
sleep 2
ORA "select sfb01, sfb04, sfb23, sfb24, sfb87 from sfb_file where sfb01 in ('$WO_A','$WO_B') order by sfb01;"
echo '=== 6. 审计（最近 8）==='
PSQL -c "SELECT sequence, work_order_no, outcome, reason_code, detail->>'target' AS target, detail->'program'->>'code' AS code, detail->>'statusTransition' AS trans FROM erp_audit_event WHERE work_order_no IN ('$WO_A','$WO_B') ORDER BY sequence DESC LIMIT 8"
echo '=== 7. 幂等 ==='
PSQL -c "SELECT idempotency_key, work_order_no, state, result_json->>'reasonCode' AS reason, result_json->>'fromStatus' AS f, result_json->>'toStatus' AS t FROM erp_write_idempotency ORDER BY created_at DESC LIMIT 4"
echo '=== 8. 链 ==='
echo "$PW" | sudo -S -p '' docker exec $CT node -e '
(async () => {
  try {
    const m = await import("/app/dist/integrations/erp-audit.js");
    const pg = (await import("/app/node_modules/pg/lib/index.js")).default;
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    console.log(JSON.stringify(await m.verifyErpAuditChain(pool)));
    await pool.end();
  } catch (e) { console.log("VERIFY_ERR=" + e.message); }
})();' 2>/dev/null | tail -2
echo '=== 9. 清理测试策略 ==='
PSQL -c "DELETE FROM policy WHERE resource IN ('erp.work-order:$WO_A','erp.work-order:$WO_B')"
PSQL -c "SELECT 'policy_rows='||count(1) FROM policy"
echo E2E3_WRITES_V2_DONE
