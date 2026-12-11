#!/bin/bash
# P1-E3-03：把仓库 governance 构建输入同步到服务器并从源码重建镜像
set -u
PW="${EAAGP_SUDO_PW:?need EAAGP_SUDO_PW}"
G=/opt/eaagp/governance
TS=$(date +%Y%m%d-%H%M%S)

echo '=== [1/6] 解包到 /tmp/gov-new ==='
rm -rf /tmp/gov-new && mkdir -p /tmp/gov-new
tar -xzf /tmp/governance-sync.tgz -C /tmp/gov-new || { echo 'EXTRACT_FAILED'; exit 1; }

echo '=== [2/6] 差异清单（仓库 src 对比服务器 src，前 20 条） ==='
diff -rq /tmp/gov-new/governance/src "$G/src" 2>/dev/null | head -20
echo "差异条目数: $(diff -rq /tmp/gov-new/governance/src "$G/src" 2>/dev/null | wc -l)"

echo '=== [3/6] 备份现有 governance ==='
echo "$PW" | sudo -S cp -a "$G" "/opt/eaagp/governance.bak-$TS" && echo "备份: /opt/eaagp/governance.bak-$TS"

echo '=== [4/6] 同步构建输入 ==='
echo "$PW" | sudo -S cp -a /tmp/gov-new/governance/. "$G/" && echo SYNCED

echo '=== [5/6] 关键修复落位检查（src/market/grant.ts 中 TERMINATED 次数） ==='
grep -c TERMINATED "$G/src/market/grant.ts" || true

echo '=== [6/6] 构建镜像（耗时数分钟） ==='
echo "$PW" | sudo -S bash -c 'cd /opt/eaagp/deploy && docker compose -f docker-compose.prod.yml --env-file .env.prod build governance' 2>&1 | tail -10
echo "BUILD_EXIT=$?"
