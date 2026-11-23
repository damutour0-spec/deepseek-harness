#!/bin/bash
# 把节点 Assignment 切到 E3-7 链路（role.e37.quality + rel.e3.7.001），观察 Desired→Observed 收敛
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
ASG="${1:-asg.e3.001}"

echo '=== 切换前 ==='
q "SELECT 'asg='||id||' role='||role_id||' desired='||COALESCE(desired_release_id,'-')||' observed_art='||COALESCE(observed_artifact_id,'-')||' state='||state||' err='||COALESCE(left(last_error,60),'-') FROM runtime_assignments WHERE id='$ASG'"

echo '=== 更新 Desired 到 E3-7 ==='
q "UPDATE runtime_assignments SET role_id='role.e37.quality', desired_release_id='rel.e3.7.001', state='ASSIGNED', accept_new_tasks=true, last_error=NULL, revision=COALESCE(revision,1)+1, updated_at=now() WHERE id='$ASG' RETURNING id" >/dev/null
q "SELECT 'asg='||id||' role='||role_id||' desired='||desired_release_id||' state='||state FROM runtime_assignments WHERE id='$ASG'"

echo '=== 观察收敛（最多 90s） ==='
for i in $(seq 1 6); do
  sleep 15
  line=$(q "SELECT state||' | observed_art='||COALESCE(observed_artifact_id,'-')||' | observed_digest='||left(COALESCE(observed_digest,'-'),22)||' | accept='||COALESCE(observed_accept_new_tasks::text,'-')||' | err='||COALESCE(left(last_error,120),'-') FROM runtime_assignments WHERE id='$ASG'")
  echo "  t+$((i*15))s $line"
  case "$line" in ready*ba.1795407427*|ready*ba.17954014*) break;; esac
done
echo '=== 最终 ==='
q "SELECT 'state='||state||' observed='||COALESCE(observed_artifact_id,'-')||' digest='||COALESCE(observed_digest,'-') FROM runtime_assignments WHERE id='$ASG'"
