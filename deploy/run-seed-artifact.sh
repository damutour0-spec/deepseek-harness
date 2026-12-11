#!/bin/bash
# 在容器内运行 E3 真实产物 seed（sudo 密码经 stdin）
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
ENVF=/opt/eaagp/deploy/.env.prod
PGPW=$(echo "$PW" | sudo -S grep '^POSTGRES_PASSWORD=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')

echo "$PW" | sudo -S docker cp /tmp/seed-e3-artifact.mjs deploy-governance-1:/app/seed-artifact.mjs
# E3-7 专用 preset 构造模块（seed 的本地 import）
echo "$PW" | sudo -S docker cp /tmp/e3-7-preset.mjs deploy-governance-1:/app/e3-7-preset.mjs
echo "$PW" | sudo -S docker exec -e PGHOST=postgres -e PGUSER=mfg -e PGDATABASE=mfg_governance -e PGPASSWORD="$PGPW" \
  deploy-governance-1 node /app/seed-artifact.mjs

echo '=== build_artifact ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT id||' | digest='||content_digest||' | patch_len='||COALESCE(jsonb_array_length((dependency_manifest->'patch')),0) FROM build_artifact WHERE id='art.001'" 2>/dev/null
echo '=== assignment ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT id||' | ri='||runtime_instance_id||' | desired='||COALESCE(desired_release_id,'-')||' | accept='||accept_new_tasks FROM runtime_assignments WHERE runtime_instance_id='dsh.win.1'" 2>/dev/null
echo '=== package_release ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT id||' | digest='||content_digest||' | status='||status FROM package_release WHERE id='rel.e3.001'" 2>/dev/null
