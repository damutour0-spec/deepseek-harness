#!/bin/bash
# P0-7 E2E-3：SSH 程序写受控验证（AEMF-21120002，Human 授权）
set -u
PW="${EAAGP_SUDO_PW:?}"
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
IC=/opt/oracle/instantclient_19_28
export LD_LIBRARY_PATH=$IC:${LD_LIBRARY_PATH:-}
WO=AEMF-21120002
PSQL() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance "$@" 2>&1; }
ORA() { $IC/sqlplus -L -S "LCCS/lccs@//192.168.1.246:1521/topprod" <<EOF 2>&1 | tr -d '\r'
set pagesize 20 linesize 120 feedback off
$1
exit;
EOF
}
echo '=== A. BEFORE: Oracle sfb04 ==='
ORA "select sfb01, sfb04 from sfb_file where sfb01='$WO';"
echo '=== B. 测试策略 + 授权审批（Human 授权测试审批人）==='
PSQL -t -A -c "INSERT INTO policy (subject,resource,action,data_scope,effect) VALUES ('admin','erp.work-order:$WO','erp.update_work_order_status','tenant-a','allow') RETURNING 'policy_id='||id" 2>&1 | tail -2
PSQL -t -A -c "INSERT INTO approval (requester,tool,reason,status,decided_by,decided_at) VALUES ('00002018','erp.update_work_order_status','P0-7 E2E-3 SSH program write validation (Human authorized 2026-11-25)','approved','p07-test-approver',now()) RETURNING 'approval_id='||id" 2>&1 | tail -2
APPROVAL_ID=$(PSQL -t -A -c "SELECT id FROM approval ORDER BY id DESC LIMIT 1" 2>/dev/null | tr -d '\r')
POLICY_ID=$(PSQL -t -A -c "SELECT id FROM policy ORDER BY id DESC LIMIT 1" 2>/dev/null | tr -d '\r')
echo "APPROVAL_ID=$APPROVAL_ID POLICY_ID=$POLICY_ID"
echo '=== C. JWT ==='
JWT=$(echo "$PW" | sudo -S docker exec $CT sh -c 'printenv JWT_SECRET' 2>/dev/null | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
echo '=== D. MCP write（ssh-program）==='
printf '{"jsonrpc":"2.0","id":51,"method":"tools/call","params":{"name":"erp.update_work_order_status","arguments":{"workOrderNo":"%s","targetStatus":"4","idempotencyKey":"p07-e2e3-ssh-1","approvalId":"%s","reason":"P0-7 E2E-3 program write validation"}}}' "$WO" "$APPROVAL_ID" > /tmp/w1.json
curl -sk -X POST "$BASE/api/v1/integrations/erp/mcp" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/w1.json -o /tmp/w1-out.json -w '  write_http=%{http_code}\n'
python3 -c "import json;d=json.load(open('/tmp/w1-out.json'));r=d.get('result') or {};sc=r.get('structuredContent') or {};print(json.dumps(sc,ensure_ascii=False)[:1500])" 2>/dev/null || head -c 800 /tmp/w1-out.json
echo '=== E. AFTER: Oracle sfb04 ==='
sleep 2
ORA "select sfb01, sfb04 from sfb_file where sfb01='$WO';"
echo '=== F. 审计/决策/幂等 ==='
PSQL -c "SELECT sequence, event_type, outcome, reason_code, adapter_mode, work_order_no, decision_id, detail->>'writeMode' AS write_mode, detail->'program'->>'exitCode' AS prog_rc, left(detail->'program'->>'stdout',80) AS prog_out FROM erp_audit_event WHERE work_order_no='$WO' ORDER BY sequence DESC LIMIT 6"
PSQL -c "SELECT id, resource, action, decision, reason, policy_version, tenant_id, request_id FROM authorization_decisions WHERE resource LIKE 'erp.work-order%' ORDER BY decided_at DESC LIMIT 4"
PSQL -c "SELECT idempotency_key, work_order_no, state, result_json->>'reasonCode' AS reason FROM erp_write_idempotency ORDER BY created_at DESC LIMIT 3"
echo '=== G. 链验证 ==='
echo "$PW" | sudo -S docker exec $CT node -e '
(async () => {
  try {
    const m = await import("/app/dist/integrations/erp-audit.js");
    const pg = (await import("/app/node_modules/pg/lib/index.js")).default;
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    console.log(JSON.stringify(await m.verifyErpAuditChain(pool)));
    await pool.end();
  } catch (e) { console.log("VERIFY_ERR=" + e.message); }
})();' 2>/dev/null | tail -2
echo '=== H. 清理测试写策略（保留审批/审计证据）==='
PSQL -t -A -c "DELETE FROM policy WHERE id=$POLICY_ID RETURNING 'deleted_policy='||id" 2>&1 | tail -1
PSQL -t -A -c "SELECT 'policy_rows='||count(1) FROM policy" 2>/dev/null | tr -d '\r'
echo E2E3_DONE
