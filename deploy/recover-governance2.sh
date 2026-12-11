#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
cd /opt/eaagp/deploy
echo '=== 用 override 重建（command=node dist/index.js）==='
echo "$PW" | sudo -S docker compose -f docker-compose.yml -f docker-compose.override.yml --env-file .env.prod up -d --force-recreate governance 2>&1 | tail -4
sleep 15
echo "$PW" | sudo -S docker inspect -f 'Cmd={{json .Config.Cmd}} Status={{.State.Status}} Exit={{.State.ExitCode}}' deploy-governance-1 2>/dev/null | tr -d '\r'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' https://eaagp.lcetron.com:4433/healthz
echo "$PW" | sudo -S docker logs --tail 12 deploy-governance-1 2>&1 | tail -12
echo 'RECOVER2_DONE'
