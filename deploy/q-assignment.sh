#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
run() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null; }
echo '=== 现有 assignment ==='
run "SELECT id||' | ri='||runtime_instance_id||' | role='||role_id||' | desired_release='||COALESCE(desired_release_id,'(null)')||' | observed_artifact='||COALESCE(observed_artifact_id,'(null)') FROM runtime_assignments"
echo '=== package_release 行 ==='
run "SELECT id||' | art='||artifact_id||' | status='||status||' | digest='||content_digest FROM package_release"
echo '=== role_package / role_definition ==='
run "SELECT rp.id||' | role='||rp.role_id||' | tenant='||rd.tenant_id FROM role_package rp JOIN role_definition rd ON rd.id=rp.role_id"
