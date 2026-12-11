#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
echo '=== 容器状态 ==='
echo "$PW" | sudo -S docker ps -a --filter name=deploy-governance-1 --format '{{.Status}} | {{.Image}}' 2>/dev/null | tr -d '\r'
echo '=== 最近日志（尾 60）==='
echo "$PW" | sudo -S docker logs --tail 60 deploy-governance-1 2>&1 | tail -60
echo '=== 健康检查容器内 ==='
echo "$PW" | sudo -S docker exec deploy-governance-1 sh -c 'wget -qO- http://127.0.0.1:3000/healthz 2>/dev/null || node -e "fetch(\"http://127.0.0.1:3000/healthz\").then(r=>r.text()).then(t=>console.log(t)).catch(e=>console.log(\"ERR\",e.message))"' 2>&1 | tail -5
