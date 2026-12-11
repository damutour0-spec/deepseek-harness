#!/bin/bash
# C2 部署到生产治理端：备份源码 → 覆盖 → 重建镜像 → 启动（自动迁移 v50）→ 校验
set -u
PW="${EAAGP_SUDO_PW:?}"
TS=$(date +%Y%m%d-%H%M%S)
G=/opt/eaagp/governance
D=/opt/eaagp/deploy
TAR=/tmp/c2-governance.tar.gz
COMPOSE="docker compose -f $D/docker-compose.prod.yml"

echo "=== 1) 备份现有源码（不含 node_modules）ts=$TS ==="
echo "$PW" | sudo -S bash -c "cd $G && tar -czf $G.bak-c2-$TS.tar.gz --exclude=node_modules --exclude=dist --exclude=.pgdata* src db scripts config public package.json package-lock.json tsconfig.json Dockerfile 2>/dev/null; ls -lh $G.bak-c2-$TS.tar.gz" 2>&1 | tail -2

echo '=== 2) 记录部署前迁移版本/关键表 ==='
echo "$PW" | sudo -S docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'before: table='||to_regclass('public.task_run_lease_binding')::text||' lease_gen_col='||(SELECT count(1) FROM information_schema.columns WHERE table_name='market_lease' AND column_name='lease_generation')" 2>/dev/null | tr -d '\r'

echo '=== 3) 覆盖源码 ==='
echo "$PW" | sudo -S bash -c "cd $G && tar -xzf $TAR && echo extracted" 2>&1 | tail -2
echo "$PW" | sudo -S bash -c "grep -c 'LEASE_ENFORCEMENT' $G/src/fleet-v1.ts; grep -n 'scanGraceExpiry\|LEASE_DISPATCH_TIMEOUT' $G/src/lease-sweep.ts | head -3" 2>&1 | tail -4

echo '=== 4) 重建镜像并启动 ==='
echo "$PW" | sudo -S bash -c "cd $D && $COMPOSE build governance 2>&1 | tail -5" 
echo "$PW" | sudo -S bash -c "cd $D && $COMPOSE up -d governance 2>&1 | tail -5"

echo '=== 5) 等待启动 + 迁移 ==='
sleep 25
for i in 1 2 3 4 5 6; do
  st=$(echo "$PW" | sudo -S docker inspect -f '{{.State.Status}}' deploy-governance-1 2>/dev/null | tr -d '\r')
  echo "  t+$((i*10))s container=$st"
  [ "$st" = "running" ] && break
  sleep 10
done
echo '--- 启动日志（迁移相关）---'
echo "$PW" | sudo -S docker logs --tail 40 deploy-governance-1 2>&1 | grep -iE "migrat|v50|lease|listening|error" | tail -15

echo '=== 6) 部署后校验 ==='
echo "$PW" | sudo -S docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'after: table='||COALESCE(to_regclass('public.task_run_lease_binding')::text,'(missing)')||' lease_cols='||(SELECT string_agg(column_name,',') FROM information_schema.columns WHERE table_name='market_lease' AND column_name IN ('last_renewed_at','renewal_grace_until','lease_generation'))" 2>/dev/null | tr -d '\r'
echo "$PW" | sudo -S docker exec deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'binding_idx='||count(1) FROM pg_indexes WHERE tablename='task_run_lease_binding'" 2>/dev/null | tr -d '\r'
echo '--- 健康检查 ---'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' -H 'Host: eaagp.lcetron.com' https://127.0.0.1:4433/healthz || true
curl -sk -o /dev/null -w 'healthz_public=%{http_code}\n' https://eaagp.lcetron.com:4433/healthz || true
echo "DEPLOY_TS=$TS"
