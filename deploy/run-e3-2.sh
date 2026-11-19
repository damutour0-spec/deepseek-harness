#!/bin/bash
# E3-2 一次完整重跑：建会话 → 等待 → 查状态/证据 → 查该会话的服务端请求
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
echo '=== 建会话 ==='
bash /tmp/create-e3-session.sh 2>&1 | tail -3 > /tmp/sess.out
cat /tmp/sess.out
SID=$(grep -o 'ses\.[0-9]*\.[0-9a-f]*' /tmp/sess.out | head -1)
[ -z "$SID" ] && { echo 'NO_SESSION_ID'; exit 1; }
echo "SID=$SID"
echo '=== 等待 45s 让节点轮询+装载+回传 ==='
sleep 45
bash /tmp/check-session-status.sh
echo '=== 该会话在服务端的请求 ==='
echo "$PW" | sudo -S docker logs deploy-governance-1 --since 4m 2>&1 | grep -E "$SID|/ready" | tail -12
