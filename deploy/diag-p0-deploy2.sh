#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
echo '=== 退出码/重启 ==='
echo "$PW" | sudo -S docker inspect -f 'ExitCode={{.State.ExitCode}} Restarting={{.State.Restarting}} StartedAt={{.State.StartedAt}} Cmd={{json .Config.Cmd}} Entrypoint={{json .Config.Entrypoint}}' deploy-governance-1 2>/dev/null | tr -d '\r'
echo '=== 全量日志（最近 200 行，含 stderr）==='
echo "$PW" | sudo -S docker logs --tail 200 deploy-governance-1 2>&1 | tail -80
echo '=== 源码入口 main 检查 ==='
echo "$PW" | sudo -S bash -c 'cd /opt/eaagp/governance && grep -n "isMain\|listen(\|buildGovernanceApp\|startOutboxRelay" src/index.ts | head -20' 2>&1 | tr -d '\r'
