#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
RUN="${1:-run.1795064958219}"
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT result::text FROM task_run WHERE id='$RUN'" 2>/dev/null > /tmp/result.json
python3 - <<'PY'
import json
d = json.loads(open('/tmp/result.json', encoding='utf-8').read().strip())
for e in d.get('events') or []:
    ev = e.get('event') or {}
    if ev.get('type') != 'assistant/message':
        continue
    data = ev.get('data') or {}
    print('usage =', json.dumps(data.get('usage'), ensure_ascii=False))
    msg = data.get('message') or {}
    print('role  =', msg.get('role'))
    blocks = msg.get('content')
    if isinstance(blocks, list):
        for i, b in enumerate(blocks):
            if not isinstance(b, dict):
                print(f'  block{i} =', b); continue
            bt = b.get('type')
            if bt == 'reasoning':
                print(f'  block{i} reasoning =', (b.get('text') or '')[:300])
            elif bt == 'text':
                print(f'  block{i} TEXT = {b.get("text")!r}')
            else:
                print(f'  block{i} {bt} =', json.dumps(b, ensure_ascii=False)[:200])
    # also pull block-end text from stream
    for item in (data.get('stream') or []):
        ch = item.get('chunk') or {}
        if ch.get('type') == 'block-end':
            blk = ch.get('block') or {}
            if blk.get('type') == 'text':
                print('stream block-end TEXT =', repr(blk.get('text')))
PY
