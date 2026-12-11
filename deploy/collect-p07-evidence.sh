#!/bin/bash
# P0-7 真机验收证据采集（只读）
set -u
PW="${EAAGP_SUDO_PW:?}"
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
PSQL() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance "$@" 2>&1; }
JWT=$(echo "$PW" | sudo -S docker exec $CT sh -c 'printenv JWT_SECRET' 2>/dev/null | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
echo '########## A. E2E-1 ONTOLOGY LOAD ##########'
PSQL -c "SELECT session_id, asset_id, asset_version, content_digest, schema_version, status, loaded_at FROM session_ontology_load ORDER BY loaded_at DESC LIMIT 5"
echo '########## B. SESSION MANIFEST (ONTOLOGY ENTRY) ##########'
PSQL -c "SELECT session_id, manifest_digest, created_at, jsonb_array_length(entries) AS entries FROM session_manifest ORDER BY created_at DESC LIMIT 3"
PSQL -t -A -c "SELECT jsonb_pretty((SELECT e FROM jsonb_array_elements(entries) e WHERE e->>'type'='ONTOLOGY' LIMIT 1)) FROM session_manifest WHERE session_id='ses.1795585561217.01fb7f5d'"
echo '########## C. TASK RUNS / AGENT RESULT ##########'
PSQL -c "SELECT id, status, created_at, completed_at FROM task_run WHERE id IN ('run.1795585623718','run.1795585741645')"
PSQL -t -A -c "SELECT jsonb_pretty(result) FROM task_run WHERE id='run.1795585623718'" | head -80
echo '########## D. PEP/GATEWAY EVIDENCE (task events) ##########'
PSQL -t -A -c "SELECT jsonb_pretty(jsonb_agg(ev)) FROM (SELECT ev FROM task_run tr, jsonb_array_elements(tr.result->'events') ev WHERE tr.id='run.1795585623718' AND (ev::text LIKE '%mcpGateway%' OR ev::text LIKE '%tool/result%' OR ev::text LIKE '%tool/call%')) sub" | head -120
echo '########## E. AUDIT EVENTS (write + read) ##########'
PSQL -c "SELECT sequence, event_type, outcome, reason_code, adapter_mode, work_order_no, decision_id, left(chain_hash,20) AS chain FROM erp_audit_event WHERE sequence >= 58 ORDER BY sequence"
echo '########## F. AUTHORIZATION DECISIONS ##########'
PSQL -c "SELECT id, resource, action, decision, reason, policy_version, tenant_id, request_id FROM authorization_decisions WHERE action IN ('erp.tool.invoke','erp.update_work_order_status') ORDER BY decided_at DESC LIMIT 14"
echo '########## G. POLICY / APPROVAL / IDEMPOTENCY ##########'
PSQL -c "SELECT id,subject,resource,action,data_scope,effect FROM policy ORDER BY id"
PSQL -c "SELECT id,requester,tool,status,decided_by FROM approval ORDER BY id"
PSQL -c "SELECT idempotency_key, work_order_no, state, result_json->>'reasonCode' AS reason FROM erp_write_idempotency ORDER BY created_at DESC LIMIT 5"
echo '########## H. CHAIN VERIFY + ADAPTER STATUS ##########'
echo "$PW" | sudo -S docker exec -e DATABASE_URL='postgres://mfg:mfg@postgres:5432/mfg_governance' $CT node -e '
(async () => {
  try {
    const m = await import("/app/dist/integrations/erp-audit.js");
    const pg = (await import("/app/node_modules/pg/lib/index.js")).default;
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
    const r = await m.verifyErpAuditChain(pool);
    console.log(JSON.stringify(r));
    await pool.end();
  } catch (e) { console.log("VERIFY_ERR=" + e.message); }
})();' 2>/dev/null | tail -3
curl -sk -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/integrations/erp/adapter-status" | head -c 400; echo
echo '########## I. LIVE REAL READ (AEMF-21120001) ##########'
echo '{"jsonrpc":"2.0","id":31,"method":"tools/call","params":{"name":"erp.query_work_order","arguments":{"workOrderNo":"AEMF-21120001"}}}' > /tmp/ev1.json
curl -sk -X POST "$BASE/api/v1/integrations/erp/mcp" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/ev1.json | head -c 700; echo
echo '########## J. GATEWAY CHECK (admin) ##########'
echo '{"tool":"erp.query_work_order","server":"erp"}' > /tmp/ev2.json
curl -sk -X POST "$BASE/gateway/mcp/check" -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' --data @/tmp/ev2.json | head -c 500; echo
echo EVIDENCE_COLLECT_DONE
