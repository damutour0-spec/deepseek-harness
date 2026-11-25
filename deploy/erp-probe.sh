#!/bin/bash
# ERP 环境探测（只读，不改任何东西）
set -u
HOST=192.168.1.246
echo "=== ping ==="
ping -c 2 -W 2 "$HOST" 2>&1 | tail -3 || echo PING_FAIL
echo "=== 端口探测（/dev/tcp，2s 超时）==="
for p in 22 80 443 1433 1521 3306 3389 8080 8000 8001 9090; do
  if timeout 2 bash -c "echo > /dev/tcp/$HOST/$p" 2>/dev/null; then echo "  port $p OPEN"; else echo "  port $p closed/timeout"; fi
done
echo "=== HTTP 探测 ==="
for u in "http://$HOST/" "https://$HOST/" "http://$HOST:8080/" "https://$HOST:8080/"; do
  curl -sk -m 3 -o /dev/null -w "  $u -> %{http_code} (%{content_type})\n" "$u" 2>/dev/null || echo "  $u -> fail"
done
echo "=== 本机路由 ==="
ip route get 192.168.1.246 2>/dev/null | head -2 || echo no_route_info
echo "PROBE_DONE"
