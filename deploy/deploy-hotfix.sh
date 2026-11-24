#!/bin/bash
# 部署热修并恢复正常 CMD（prod compose）
set -u
PW="${EAAGP_SUDO_PW:?}"
export EAAGP_SUDO_PW="$PW"
D=/opt/eaagp/deploy
BASE=https://eaagp.lcetron.com:4433
echo '=== 1) 移除临时 override ==='
echo "$PW" | sudo -S rm -f $D/docker-compose.override.yml && echo removed
echo '=== 2) 解包源码 ==='
echo "$PW" | sudo -S bash -c 'cd /opt/eaagp/governance && tar -xzf /tmp/c2-governance.tar.gz && echo extracted'
echo '=== 3) 重建 + 启动（deploy-c2b.sh，prod compose）==='
bash /tmp/deploy-c2b.sh 2>&1 | tail -14
echo '=== 4) 校验 ==='
echo "$PW" | sudo -S docker inspect -f 'Cmd={{json .Config.Cmd}} Status={{.State.Status}} Restarting={{.State.Restarting}}' deploy-governance-1 2>/dev/null | tr -d '\r'
curl -sk -o /dev/null -w 'healthz=%{http_code}\n' "$BASE/healthz"
echo "$PW" | sudo -S docker logs --tail 30 deploy-governance-1 2>&1 | grep -iE "listening|error|FATAL|password" | tail -8
echo 'DEPLOY_FINAL_DONE'
