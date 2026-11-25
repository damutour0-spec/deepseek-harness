#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
CT=deploy-governance-1
PSQL() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance "$@" 2>&1; }
echo '##### A1. session_ontology_load #####'
PSQL -c "SELECT session_id, asset_id, asset_version, content_digest, schema_version, status, loaded_at, left(artifact_path,90) AS artifact_path FROM session_ontology_load ORDER BY loaded_at DESC LIMIT 4"
echo '##### A2. manifest ONTOLOGY entry #####'
PSQL -t -A -c "SELECT manifest_digest||' | '||(SELECT e::text FROM jsonb_array_elements(entries) e WHERE e->>'type'='ONTOLOGY' LIMIT 1) FROM session_manifest WHERE session_id='ses.1795585561217.01fb7f5d'"
echo '##### A3. task_run agent result (kitted/shortages) #####'
PSQL -t -A -c "SELECT jsonb_pretty(jsonb_strip_nulls(jsonb_build_object('id',id,'status',status,'completed_at',completed_at,'result_keys',(SELECT jsonb_agg(k) FROM jsonb_object_keys(result) k)))) FROM task_run WHERE id IN ('run.1795585623718','run.1795585741645')"
PSQL -t -A -c "SELECT result::text FROM task_run WHERE id='run.1795585623718'" | python3 -c "import sys,json; d=json.load(sys.stdin); s=json.dumps(d,ensure_ascii=False); import re; print('kitted' in s, s[:400])" 2>/dev/null
echo '##### A4. PEP gateway allow requests #####'
PSQL -t -A -c "SELECT e->'event'->>'type'||' | '||COALESCE(e->'event'->'data'->>'policy','')||' | '||COALESCE(e->'event'->'data'->>'decision','')||' | req='||COALESCE(e->'event'->'data'->>'requestId','') FROM task_run tr, jsonb_array_elements(tr.result->'events') e WHERE tr.id='run.1795585623718' AND e->'event'->>'type' LIKE '%permission-pep/decision%' LIMIT 12"
echo '##### A5. tool/result entries #####'
PSQL -t -A -c "SELECT e->'event'->>'seq'||' | '||COALESCE(e->'event'->'data'->>'name','')||' | isError='||COALESCE(e->'event'->'data'->>'isError','') FROM task_run tr, jsonb_array_elements(tr.result->'events') e WHERE tr.id='run.1795585623718' AND e->'event'->>'type'='tool/result' LIMIT 12"
echo '##### A6. chain verify (container env) #####'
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
echo '##### A7. tool_invocations count (known gap) #####'
PSQL -t -A -c "SELECT 'tool_invocations_rows='||count(1) FROM tool_invocations"
echo '##### A8. write idempotency + audit seq 60/61 #####'
PSQL -c "SELECT sequence, event_type, outcome, reason_code, decision_id FROM erp_audit_event WHERE sequence IN (58,59,60,61,62) ORDER BY sequence"
echo SECOND_COLLECT_DONE
