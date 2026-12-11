#!/bin/bash
# 更新已存在的 role.e37.quality Assignment，使其指向 rel.e3.7.001 并观察收敛
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>&1 | tr -d '\r'; }
echo '=== 现有 assignments ==='
q "SELECT id||' | role='||role_id||' | desired='||COALESCE(desired_release_id,'-')||' | observed='||COALESCE(observed_artifact_id,'-')||' | state='||state||' | accept='||COALESCE(accept_new_tasks::text,'-')||' | err='||COALESCE(left(last_error,80),'-') FROM runtime_assignments ORDER BY id"
ASG=$(echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT id FROM runtime_assignments WHERE role_id='role.e37.quality' LIMIT 1" 2>/dev/null | tr -d '\r')
echo "target asg=$ASG"
[ -z "$ASG" ] && { echo NO_E37_ASSIGNMENT; exit 1; }
q "UPDATE runtime_assignments SET desired_release_id='rel.e3.7.001', state='ASSIGNED', accept_new_tasks=true, last_error=NULL, revision=COALESCE(revision,1)+1, updated_at=now() WHERE id='$ASG'"
echo '=== 更新后 ==='
q "SELECT 'asg='||id||' desired='||COALESCE(desired_release_id,'-')||' state='||state||' observed='||COALESCE(observed_artifact_id,'-') FROM runtime_assignments WHERE id='$ASG'"
echo '=== 观察收敛（最多 90s） ==='
for i in $(seq 1 6); do
  sleep 15
  line=$(q "SELECT state||' | observed='||COALESCE(observed_artifact_id,'-')||' | digest='||left(COALESCE(observed_digest,'-'),22)||' | err='||COALESCE(left(last_error,140),'-') FROM runtime_assignments WHERE id='$ASG'")
  echo "  t+$((i*15))s $line"
  case "$line" in ready*ba.1795407427*) break;; esac
done
echo '=== 最终 ==='
q "SELECT 'state='||state||' observed='||COALESCE(observed_artifact_id,'-')||' digest='||COALESCE(observed_digest,'-')||' err='||COALESCE(last_error,'-') FROM runtime_assignments WHERE id='$ASG'"
