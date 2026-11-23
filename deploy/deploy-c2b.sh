#!/bin/bash
# C2 部署第二步：用 env 文件重建 governance 镜像并启动，校验迁移与健康
set -u
PW="${EAAGP_SUDO_PW:?}"
D=/opt/eaagp/deploy
echo '=== env 文件 ==='
ls -la "$D"/.env* 2>/dev/null | awk '{print $NF, $5}'
ENVF=""
[ -f "$D/.env.prod" ] && ENVF="--env-file $D/.env.prod"
echo "ENVF=$ENVF"

run_compose() { echo "$PW" | sudo -S bash -c "cd $D && docker compose $ENVF -f docker-compose.prod.yml $*" 2>&1 | tail -8; }

echo '=== 构建 governance 镜像 ==='
run_compose "build governance"
echo '=== 启动 ==='
run_compose "up -d governance"

echo '=== 等待并检查容器 ==='
for i in 1 2 3 4 5 6 7 8; do
  sleep 10
  st=$(echo "$PW" | sudo -S docker inspect -f '{{.State.Status}}' deploy-governance-1 2>/dev/null | tr -d '\r')
  echo "  t+$((i*10))s container=$st"
  [ "$st" = "running" ] && break
done
echo '--- 近 60 行日志（迁移/错误过滤）---'
echo "$PW" | sudo -S docker logs --tail 60 deploy-governance-1 2>&1 | grep -iE "migrat|schema|v50|error|listening|ready" | tail -20 || true

echo '=== 迁移校验 ==='
echo "$PW" | sudo -S docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -c "SELECT to_regclass('public.task_run_lease_binding') AS binding_table" 2>&1 | tail -4
echo "$PW" | sudo -S docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -c "SELECT column_name FROM information_schema.columns WHERE table_name='market_lease' AND column_name IN ('last_renewed_at','renewal_grace_until','lease_generation') ORDER BY 1" 2>&1 | tail -6
echo "$PW" | sudo -S docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -c "SELECT indexname FROM pg_indexes WHERE tablename='task_run_lease_binding' ORDER BY 1" 2>&1 | tail -8

echo '=== 健康检查 ==='
curl -sk -o /dev/null -w 'healthz_public=%{http_code}\n' https://eaagp.lcetron.com:4433/healthz || true
echo "$PW" | sudo -S docker inspect -f 'image={{.Config.Image}} started={{.State.StartedAt}}' deploy-governance-1 2>/dev/null | tr -d '\r'
