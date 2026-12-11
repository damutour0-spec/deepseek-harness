#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
ART=ba.1795144085172
REL=rel.1795144122924

echo '=== package_release 行 ==='
q "SELECT id||' | art='||COALESCE(artifact_id,'-')||' | digest='||COALESCE(content_digest,'-')||' | status='||status||' | created='||created_at FROM package_release WHERE id='$REL'"
echo '=== build_artifact 行 ==='
q "SELECT id||' | pkg='||COALESCE(role_package_id,'-')||' | runtime='||COALESCE(runtime_type,'-')||'/'||COALESCE(runtime_version,'-')||' | digest='||COALESCE(content_digest,'-')||' | compiler='||COALESCE(compiler_version,'-') FROM build_artifact WHERE id='$ART'"
echo '=== 该 artifact 的 evaluation_runs ==='
q "SELECT column_name FROM information_schema.columns WHERE table_name='evaluation_runs' ORDER BY ordinal_position"
echo '---'
q "SELECT id||' | status='||COALESCE(status,'-')||' | digest='||COALESCE(content_digest,'-')||' | art='||COALESCE(artifact_id,'-')||' | finished='||COALESCE(finished_at::text,'-') FROM evaluation_runs WHERE artifact_id='$ART' ORDER BY created_at DESC LIMIT 5"
echo '=== 该 artifact 全部 evaluation_runs 数量 ==='
q "SELECT 'count='||count(1) FROM evaluation_runs WHERE artifact_id='$ART'"
echo '=== 全库 evaluation_runs 概况 ==='
q "SELECT status||' : '||count(1) FROM evaluation_runs GROUP BY status"
echo '=== gate_decisions 概况 ==='
q "SELECT decision||' : '||count(1) FROM gate_decisions GROUP BY decision"
echo '=== 该 digest 的 gate_decisions ==='
q "SELECT gd.decision||' | run='||gd.evaluation_run_id FROM gate_decisions gd WHERE gd.evaluation_run_id IN (SELECT id FROM evaluation_runs WHERE artifact_id='$ART') LIMIT 5"
