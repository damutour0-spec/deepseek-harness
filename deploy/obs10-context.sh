#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/k.json" "$BASE/api/v1/tenants/tenant-a/sessions/ses.1795419323502.45c89a4e"
echo '=== node-agent 出现的上下文（前 8 处）==='
grep -oE '.{80}node-agent.{80}' "$WORK/k.json" | head -8
echo '=== 出现的字段路径（python 定位）==='
python3 - "$WORK/k.json" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
def walk(o,path=''):
    if isinstance(o,dict):
        for k,v in o.items(): yield from walk(v,f'{path}.{k}')
    elif isinstance(o,list):
        for i,v in enumerate(o): yield from walk(v,f'{path}[{i}]')
    elif isinstance(o,str) and 'node-agent' in o:
        yield path, o[:160]
seen=set(); n=0
for p,s in walk(d):
    key=p.split('[')[0]
    if key in seen: continue
    seen.add(key); n+=1
    print(f"  {p} => {s}")
    if n>=10: break
PY
echo 'DONE'
