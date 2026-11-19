#!/bin/bash
# E3-3 完整重跑：建任务 → dispatch → 轮询 → 提取模型输出
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
ENVF=/opt/eaagp/deploy/.env.prod
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
BASE=https://eaagp.lcetron.com:4433
PGW=$(echo "$PW" | sudo -S grep '^POSTGRES_PASSWORD=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')

tok() {
  echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" deploy-governance-1 node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const payload = { sub: "00002018", iat: now, nbf: now, exp: now+900, iss: "mfg-governance", aud: "mfg-console" };
const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
process.stdout.write(body+"."+createHmac("sha256", process.env.JWT_SECRET).update(body).digest("base64url"));
' 2>/dev/null | tr -d '\r'
}
TOKEN=$(tok)

echo '=== 建任务 ==='
curl -sk -X POST "$BASE/api/v1/task-runs" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"assignmentId":"asg.e3.001","input":{"prompt":"这是 EAAGP E3-3 真机验证。请只回复四个字符：OK34"}}' \
  -o /tmp/task.json -w 'status=%{http_code}\n'
RUN=$(python3 -c "import json;print(json.load(open('/tmp/task.json')).get('id',''))" 2>/dev/null)
[ -z "$RUN" ] && { echo 'NO_TASK_ID'; cat /tmp/task.json | head -3; exit 1; }
echo "RUN=$RUN"

echo '=== dispatch ==='
curl -sk -X POST "$BASE/api/v1/task-runs/$RUN/dispatch" \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{}' \
  -w 'status=%{http_code}\n' -o /dev/null

echo '=== 等待执行 ==='
for i in $(seq 1 18); do
  sleep 10
  st=$(echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT status FROM task_run WHERE id='$RUN'" 2>/dev/null | tr -d '\r')
  echo "  t+$((i*10))s status=$st"
  case "$st" in COMPLETED|FAILED|CANCELLED|ARCHIVED) break;; esac
done

echo '=== 结果分析 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "SELECT result::text FROM task_run WHERE id='$RUN'" 2>/dev/null > /tmp/result.json
python3 - <<'PY'
import json, re
raw = open('/tmp/result.json', encoding='utf-8').read().strip()
if not raw:
    print('(no result)'); raise SystemExit
try:
    d = json.loads(raw)
except Exception as e:
    print('parse failed:', e); print(raw[:400]); raise SystemExit
events = d.get('events') or []
print('events =', len(events))
turn_end = None
texts = []
for e in events:
    ev = e.get('event') or {}
    t = ev.get('type')
    data = ev.get('data') or {}
    if t == 'turn/end':
        turn_end = data.get('reason')
    if t == 'assistant/attempt':
        # try common shapes
        for key in ('text', 'content', 'message'):
            v = data.get(key)
            if isinstance(v, str): texts.append(v)
            elif isinstance(v, dict):
                c = v.get('content')
                if isinstance(c, str): texts.append(c)
                elif isinstance(c, list):
                    for blk in c:
                        if isinstance(blk, dict) and isinstance(blk.get('text'), str): texts.append(blk['text'])
print('turn_end =', json.dumps(turn_end, ensure_ascii=False)[:400])
print('assistant_texts =', json.dumps(texts, ensure_ascii=False)[:600])
if 'MISSING_CREDENTIAL' in raw:
    print('!!! 仍缺模型凭证')
PY
