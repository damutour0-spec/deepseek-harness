#!/bin/bash
# P0-7 E2E-3 真机写验证：issue4(AEMF-21120002) + release(AEMF-21120003)
set -u
PW="${EAAGP_SUDO_PW:?}"
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
IC=/opt/oracle/instantclient_19_28
export LD_LIBRARY_PATH=$IC:${LD_LIBRARY_PATH:-}
WO_A=AEMF-21120002
WO_B=AEMF-21120003
PSQL() { echo "$PW" | sudo -S -p '' docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance "$@" 2>/dev/null; }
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

echo '=== 0. BEFORE (Oracle) ==='
ORA "select sfb01, sfb04 from sfb_file where sfb01 in ('$WO_A','$WO_B') order by sfb01;"

echo '=== 1. 策略 + 审批（Human 授权测试审批人 p07-test-approver）==='
PSQL -c "INSERT INTO policy (subject,resource,action,data_scope,effect) VALUES ('admin','erp.work-order:$WO_A','erp.update_work_order_status','tenant-a','allow'),('admin','erp.work-order:$WO_B','erp.update_work_order_status','tenant-a','allow')" 2>&1 | tail -1
AP_A=$(PSQL -t -A -c "INSERT INTO approval (requester,tool,reason,status,decided_by,decided_at) VALUES ('00002018','erp.update_work_order_status','P0-7 E2E-3 issue4 AEMF-21120002 2->4 (Human confirmed)','approved','p07-test-approver',now()) RETURNING id")
AP_B=$(PSQL -t -A -c "INSERT INTO approval (requester,tool,reason,status,decided_by,decided_at) VALUES ('00002018','erp.update_work_order_status','P0-7 E2E-3 release AEMF-21120003 1->2 (Human authorized)','approved','p07-test-approver',now()) RETURNING id")
POL_A=$(PSQL -t -A -c "SELECT id FROM policy WHERE resource='erp.work-order:$WO_A' AND subject='admin' ORDER BY id DESC LIMIT 1")
POL_B=$(PSQL -t -A -c "SELECT id FROM policy WHERE resource='erp.work-order:$WO_B' AND subject='admin' ORDER BY id DESC LIMIT 1")
echo "AP_A=[$AP_A] AP_B=[$AP_B] POL_A=[$POL_A] POL_B=[$POL_B]"
[ -z "$AP_A" ] || [ -z "$AP_B" ] || [ -z "$POL_A" ] || [ -z "$POL_B" ] && { echo 'FATAL: id capture failed'; exit 1; }

wcall() {
  local id="$1" wo="$2" target="$3" appr="$4" key="$5"
  printf '{"jsonrpc":"2.0","id":%s,"method":"tools/call","params":{"name":"erp.update_work_order_status","arguments":{"workOrderNo":"%s","target":"%s","idempotencyKey":"%s","approvalId":"%s","reason":"P0-7 E2E-3 %s validation"}}}' "$id" "$wo" "$target" "$key" "$appr" "$target" > /tmp/write-$id.json
  curl -sk -X POST "$BASE/api/v1/integrations/erp/mcp" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/write-$id.json -o /tmp/write-$id-out.json -w "  $wo $target http=%{http_code}\n"
  python3 -c "import json;d=json.load(open('/tmp/write-$id-out.json'));r=d.get('result') or {};sc=r.get('structuredContent') or {};print('  isError=',r.get('isError'));print('  ',json.dumps({k:sc.get(k) for k in ['workOrderNo','changed','fromStatus','toStatus','reasonCode','idempotencyKey','replayed','notice']},ensure_ascii=False));print('  program=',json.dumps(sc.get('program'),ensure_ascii=False)[:400])" 2>/dev/null || head -c 600 /tmp/write-$id-out.json
}

echo '=== 2. WRITE A: issue4 AEMF-21120002 (2->4) ==='
wcall 71 "$WO_A" issue4 "$AP_A" p07-e2e3-issue4-1
echo '=== 3. WRITE B: release AEMF-21120003 (1->2) ==='
wcall 72 "$WO_B" release "$AP_B" p07-e2e3-release-2

echo '=== 4. AFTER (Oracle) ==='
sleep 2
ORA "select sfb01, sfb04, sfb23, sfb24, sfb87 from sfb_file where sfb01 in ('$WO_A','$WO_B') order by sfb01;"

echo '=== 5. 审计（最近 10）==='
PSQL -c "SELECT sequence, work_order_no, event_type, outcome, reason_code, detail->>'target' AS target, detail->'program'->>'code' AS code, detail->'program'->>'message' AS msg, detail->>'statusTransition' AS trans FROM erp_audit_event WHERE work_order_no IN ('$WO_A','$WO_B') ORDER BY sequence DESC LIMIT 10"
echo '=== 6. 决策 ==='
PSQL -c "SELECT id, resource, decision, reason, request_id FROM authorization_decisions WHERE resource IN ('erp.work-order:$WO_A','erp.work-order:$WO_B') ORDER BY decided_at DESC LIMIT 4"
echo '=== 7. 幂等 ==='
PSQL -c "SELECT idempotency_key, work_order_no, state, result_json->>'reasonCode' AS reason, result_json->>'fromStatus' AS from_s, result_json->>'toStatus' AS to_s FROM erp_write_idempotency ORDER BY created_at DESC LIMIT 4"
echo '=== 8. 链验证 ==='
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
echo '=== 9. 清理测试写策略 ==='
PSQL -c "DELETE FROM policy WHERE id IN ($POL_A,$POL_B)" 2>&1 | tail -1
PSQL -t -A -c "SELECT 'policy_rows='||count(1) FROM policy"
echo E2E3_WRITES_DONE
