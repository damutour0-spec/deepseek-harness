#!/bin/bash
# 解决 "one DSH process cannot activate Assignments with different target Releases"
# 做法：卸掉 asg.e3.001 的 desired（置空）或统一指向 E3-7，让 asg.e37.001 独占目标
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>&1 | tr -d '\r'; }
echo '=== 卸掉 asg.e3.001 目标（置 NULL） ==='
OUT=$(q "UPDATE runtime_assignments SET desired_release_id=NULL, state='pending', accept_new_tasks=false, revision=COALESCE(revision,1)+1, updated_at=now() WHERE id='asg.e3.001'")
echo "  $OUT"
if echo "$OUT" | grep -qi 'ERROR'; then
  echo '=== 置空失败，回退为“统一指向 E3-7” ==='
  q "UPDATE runtime_assignments SET desired_release_id='rel.e3.7.001', state='ASSIGNED', accept_new_tasks=false, revision=COALESCE(revision,1)+1, updated_at=now() WHERE id='asg.e3.001'"
fi
echo '=== 当前 assignments ==='
q "SELECT id||' | role='||role_id||' | desired='||COALESCE(desired_release_id,'(null)')||' | state='||state||' | observed='||COALESCE(observed_artifact_id,'-') FROM runtime_assignments ORDER BY id"
echo '=== 观察 asg.e37.001 收敛（最多 120s） ==='
for i in $(seq 1 8); do
  sleep 15
  line=$(q "SELECT state||' | observed='||COALESCE(observed_artifact_id,'-')||' | err='||COALESCE(left(last_error,140),'-') FROM runtime_assignments WHERE id='asg.e37.001'")
  echo "  t+$((i*15))s $line"
  case "$line" in ready*ba.1795407427*) break;; esac
done
echo '=== 最终 ==='
q "SELECT 'asg.e37.001 state='||state||' observed='||COALESCE(observed_artifact_id,'-')||' digest='||COALESCE(observed_digest,'-')||' err='||COALESCE(last_error,'-') FROM runtime_assignments WHERE id='asg.e37.001'"
