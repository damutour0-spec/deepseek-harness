#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
RUN="${1:-run.1795064958219}"
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT result::text FROM task_run WHERE id='$RUN'" 2>/dev/null > /tmp/result.json
python3 - <<'PY'
import json
raw = open('/tmp/result.json', encoding='utf-8').read().strip()
d = json.loads(raw)
events = d.get('events') or []
print('events =', len(events))
for e in events:
    ev = e.get('event') or {}
    t = ev.get('type'); data = ev.get('data') or {}
    if t in ('assistant/attempt', 'system/message', 'user/message', 'turn/start', 'turn/end', 'step/end'):
        s = json.dumps(data, ensure_ascii=False)
        print(f'[{t}] {s[:700]}')
print('--- 是否包含 OK34 ---', 'OK34' in raw)
PY
