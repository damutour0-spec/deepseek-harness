#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
RUN="${1:-run.1795064958219}"
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT result::text FROM task_run WHERE id='$RUN'" 2>/dev/null > /tmp/result.json
python3 - <<'PY'
import json
d = json.loads(open('/tmp/result.json', encoding='utf-8').read().strip())
events = d.get('events') or []
print('total events =', len(events))
for e in events:
    ev = e.get('event') or {}
    data = ev.get('data') or {}
    print(f"seq={ev.get('seq')} type={ev.get('type')} keys={sorted(data.keys())}")
print('--- 含 role=assistant 的事件 ---')
for e in events:
    ev = e.get('event') or {}
    s = json.dumps(ev, ensure_ascii=False)
    if '"role": "assistant"' in s or '"role":"assistant"' in s:
        print(f"seq={ev.get('seq')} type={ev.get('type')}")
        print(s[:1200])
PY
