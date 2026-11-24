#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
G=/opt/eaagp/governance
echo '=== 1) 目录诊断 ==='
echo "$PW" | sudo -S ls -ld $G $G/src $G/db $G/test 2>&1 | tail -5
echo "$PW" | sudo -S df -h $G 2>/dev/null | tail -2
echo '=== 2) 临时目录解包 ==='
echo "$PW" | sudo -S rm -rf /tmp/gov-x && echo "$PW" | sudo -S mkdir -p /tmp/gov-x
echo "$PW" | sudo -S tar -xzf /tmp/c2-governance.tar.gz -C /tmp/gov-x 2>&1 | tail -5
echo "$PW" | sudo -S ls /tmp/gov-x/src/delivery/capabilities.ts /tmp/gov-x/db/migration-v55-phase2-node-capabilities.sql 2>&1 | tail -3
echo '=== 3) 覆盖到目标目录 ==='
echo "$PW" | sudo -S cp -a /tmp/gov-x/. $G/ 2>&1 | tail -5
echo "$PW" | sudo -S grep -c "validateOntologyAssetTypeContent" $G/src/asset-type-registry.ts 2>/dev/null || echo "grep_fail"
echo "$PW" | sudo -S ls $G/db/migration-v55-phase2-node-capabilities.sql 2>&1
echo '=== 4) 重建 ==='
bash /tmp/deploy-c2b.sh 2>&1 | tail -10
echo '=== 5) 校验 ==='
echo "$PW" | sudo -S docker inspect -f 'Cmd={{json .Config.Cmd}} Status={{.State.Status}} RestartCount={{.RestartCount}} Started={{.State.StartedAt}}' deploy-governance-1 2>/dev/null | tr -d '\r'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' https://eaagp.lcetron.com:4433/healthz
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'migrations='||COALESCE(string_agg(filename,',' ORDER BY filename DESC),'(none)') FROM (SELECT DISTINCT filename FROM schema_migrations ORDER BY filename DESC LIMIT 6) x" 2>/dev/null | tr -d '\r'
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT 'node_caps_col='||count(1) FROM information_schema.columns WHERE table_name='node' AND column_name='capabilities'" 2>/dev/null | tr -d '\r'
echo 'REDEPLOY_DONE'
