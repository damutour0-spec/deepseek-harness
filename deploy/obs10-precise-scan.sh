#!/bin/bash
# 精确扫描（python JSON 遍历）：真正的节点绝对路径 / file URL / UNC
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
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/list.json" "$BASE/api/v1/tenants/tenant-a/sessions?limit=100"
python3 - "$WORK/list.json" "$WORK" "$BASE" "$TOKEN" <<'PY'
import json,sys,subprocess,re,os
lst=json.load(open(sys.argv[1])); work=sys.argv[2]; base=sys.argv[3]; token=sys.argv[4]
items=lst.get('items') or lst.get('sessions') or []
DRIVE=re.compile(r'(?<![A-Za-z0-9_])([A-Za-z]:[\\/])')
UNC=re.compile(r'(?:(?<![\\/])\\\\[A-Za-z0-9._-]+\\|(?<![:\w/])//[A-Za-z0-9._-]+/)')
FILE_URL=re.compile(r'file://', re.I)
POSIX=re.compile(r'(?<![\w.])/(?:opt|srv|home|var|root|tmp)/')
def hits(s):
    out=[]
    for name,rx in (('DRIVE',DRIVE),('UNC',UNC),('FILE_URL',FILE_URL),('POSIX',POSIX)):
        for m in rx.finditer(s):
            out.append((name, s[max(0,m.start()-60):m.end()+40]))
    return out
total=0; sessions=0
for it in items:
    sid=it['sessionId']
    out=os.path.join(work,'d.json')
    subprocess.run(['curl','-sk','-H',f'Authorization: Bearer {token}','-o',out,f"{base}/api/v1/tenants/tenant-a/sessions/{sid}"])
    try: d=json.load(open(out))
    except Exception: continue
    found=[]
    def walk(o,path=''):
        if isinstance(o,dict):
            for k,v in o.items(): walk(v,f'{path}.{k}')
        elif isinstance(o,list):
            for i,v in enumerate(o): walk(v,f'{path}[{i}]')
        elif isinstance(o,str):
            for name,ctx in hits(o): found.append((path,name,ctx))
    walk(d)
    if found:
        sessions+=1; total+=len(found)
        print(f"  {sid}: {len(found)} hits")
        for p,n,c in found[:4]: print(f"    [{n}] {p} :: ...{c}...")
print(f"  sessions_with_hits={sessions} total_hits={total}")
PY
echo 'PRECISE_SCAN_DONE'
