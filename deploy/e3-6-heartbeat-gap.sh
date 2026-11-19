#!/bin/bash
# 从 governance 访问日志还原心跳时间线，找出断网空档
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
echo "$PW" | sudo -S docker logs deploy-governance-1 --since 30m 2>&1 \
  | grep '/heartbeat' | grep 'incoming request' > /tmp/hb.log 2>/dev/null || true
echo "heartbeat 请求数: $(wc -l < /tmp/hb.log)"
python3 - <<'PY'
import json, datetime
times = []
for line in open('/tmp/hb.log', encoding='utf-8', errors='ignore'):
    line = line.strip()
    if not line.startswith('{'):
        continue
    try:
        d = json.loads(line)
    except Exception:
        continue
    t = d.get('time')
    if isinstance(t, (int, float)):
        times.append(int(t))
times.sort()
if not times:
    print('未解析到心跳请求'); raise SystemExit
def fmt(ms):
    return datetime.datetime.fromtimestamp(ms/1000, datetime.timezone(datetime.timedelta(hours=8))).strftime('%H:%M:%S')
print('第一条:', fmt(times[0]), ' 最后一条:', fmt(times[-1]))
print('总数:', len(times))
print('--- 相邻间隔 > 25s 的空档 ---')
found = False
for a, b in zip(times, times[1:]):
    gap = (b - a) / 1000
    if gap > 25:
        found = True
        print(f'  空档: {fmt(a)} → {fmt(b)}  = {gap:.1f}s')
if not found:
    print('  (无 >25s 空档)')
print('--- 断点前后各 3 次心跳 ---')
maxgap, idx = 0, -1
for i, (a, b) in enumerate(zip(times, times[1:])):
    if b - a > maxgap:
        maxgap, idx = b - a, i
if idx >= 0:
    for t in times[max(0, idx-2): idx+4]:
        print('   ', fmt(t))
    print(f'最大空档 = {maxgap/1000:.1f}s')
PY
