# -*- coding: utf-8 -*-
from pathlib import Path
import hashlib, re, json

repo = Path(r"E:\work\deepseek harness")
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\sec05b")

def lines_of(p):
    b = Path(p).read_bytes()
    t = b.decode("utf-8")
    ls = t.split("\n")
    if ls and ls[-1]=="": ls=ls[:-1]
    return ls, hashlib.sha256(b).hexdigest().upper(), b

# ---- proxy full dump with annotations ----
proxy = repo/"deploy/egress-proxy/gw-egress-proxy.mjs"
pl, ph, pb = lines_of(proxy)
print("======= gw-egress-proxy.mjs", ph, "lines", len(pl), "=======")
for i,ln in enumerate(pl,1):
    print(f"{i}|{ln}")

# save
(ev/"gw-egress-proxy-numbered.txt").write_text("\n".join(f"{i}|{ln}" for i,ln in enumerate(pl,1))+"\n", encoding="utf-8")

# find emit, reason codes, returns/rejects
print("\n======= proxy emit / reason / return analysis =======")
for i,ln in enumerate(pl,1):
    if re.search(r"\bemit\s*\(|GW_EGRESS_|reasonCode|reason_code|authz_log|tenant|principal|requestId|console\.(log|info|warn|error)|writeFile|appendFile", ln):
        print(f"HIT {i}|{ln}")

# function definitions
print("\n======= function / export / listen =======")
for i,ln in enumerate(pl,1):
    if re.search(r"\b(function|export|createServer|listen|reject|deny|end\(|writeHead|statusCode)", ln):
        print(f"{i}|{ln}")