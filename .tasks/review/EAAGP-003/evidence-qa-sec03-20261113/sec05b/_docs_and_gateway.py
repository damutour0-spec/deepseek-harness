# -*- coding: utf-8 -*-
from pathlib import Path
import hashlib, re

repo = Path(r"E:\work\deepseek harness")
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\sec05b")

def lines_of(p):
    b = Path(p).read_bytes()
    t = b.decode("utf-8")
    ls = t.split("\n")
    if ls and ls[-1]=="":
        ls = ls[:-1]
    return ls, hashlib.sha256(b).hexdigest().upper(), len(b)

# ---- GW plan ----
plan = repo/".tasks/review/EAAGP-004-v2/gw/GW-D15-live-env-test-plan-2026-11-13.md"
pl, ph, pn = lines_of(plan)
print("======= GW-D15 plan", ph, "lines", len(pl), "=======")
# print section 8.2 and cited lines neighborhoods
for i,ln in enumerate(pl,1):
    if re.search(r"S[0-9]|§8|8\.2|GW_EGRESS|方案 C|原因码", ln):
        print(f"HIT {i}|{ln}")

print("\n----- L70-100 -----")
for i in range(70, min(101, len(pl)+1)):
    print(f"{i}|{pl[i-1]}")
print("\n----- L125-145 -----")
for i in range(125, min(146, len(pl)+1)):
    print(f"{i}|{pl[i-1]}")
print("\n----- L165-196 -----")
for i in range(165, min(len(pl)+1, 197)):
    print(f"{i}|{pl[i-1]}")

# ---- decision-log ----
dlog = repo/".tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md"
dl, dh, dn = lines_of(dlog)
print("\n======= decision-log-2026-11-13", dh, "size", dn, "lines", len(dl), "=======")
# search times and keywords
keys = re.compile(r"18:11|18:14|18:03|17:32|17:37|17:47|ambiguousAliases|裸.?execute|GW_EGRESS|S6|S4|有条件接受|mkt\.tool\.execute|sec05|SEC-05|D-15", re.I)
print("--- keyword hits ---")
for i,ln in enumerate(dl,1):
    if keys.search(ln):
        print(f"{i}|{ln}")

# also dump last ~80 lines (likely newest appends)
print("\n----- decision-log last 100 lines -----")
start = max(1, len(dl)-99)
for i in range(start, len(dl)+1):
    print(f"{i}|{dl[i-1]}")

# short decision-log.md
dshort = repo/".tasks/review/EAAGP-004-v2/decision-log.md"
sl, sh, sn = lines_of(dshort)
print("\n======= decision-log.md (short)", sh, "lines", len(sl), "=======")
for i,ln in enumerate(sl,1):
    if keys.search(ln):
        print(f"{i}|{ln}")

# ---- gateway.ts 540-580 ----
gw = repo/"governance/src/gateway.ts"
gl, gh, gn = lines_of(gw)
print("\n======= gateway.ts", gh, "lines", len(gl), "=======")
for i in range(540, min(580, len(gl)+1)):
    print(f"{i}|{gl[i-1]}")
# also confirm emit-related / mcp
for i,ln in enumerate(gl,1):
    if "gateway.mcp" in ln or "mkt.tool.execute" in ln:
        print(f"MCPHIT {i}|{ln}")

# ---- rbr.release.execute exists (line 77 already seen) ----
# ---- search mkt.tool.execute in governance (src+test) for 注记 ----
gov = repo/"governance"
print("\n======= mkt.tool.execute / bare execute outside src comments =====")
pat_mkt = "mkt.tool.execute"
pat_bare = re.compile(r"""(?:'execute'|"execute"|`execute`|\bexecute\b)""")
for p in gov.rglob("*"):
    if not p.is_file():
        continue
    if any(x in p.as_posix() for x in ("/node_modules/", "/.pgdata", "\\node_modules\\", "\\.pgdata")):
        continue
    if p.suffix.lower() not in {".ts",".js",".mjs",".cjs",".json",".md"} and p.suffix:
        continue
    try:
        t = p.read_text(encoding="utf-8")
    except Exception:
        continue
    rel = str(p.relative_to(repo)).replace("\\","/")
    for i,ln in enumerate(t.splitlines(),1):
        if pat_mkt in ln:
            print(f"MKT {rel}:{i}: {ln}")

# policy.ts:5 exact
pol = repo/"governance/src/policy.ts"
pols, _, _ = lines_of(pol)
print("\n======= policy.ts L1-15 =======")
for i in range(1, min(16, len(pols)+1)):
    print(f"{i}|{pols[i-1]}")

# quote after proper strip
retro = repo/".tasks/review/eaagp-001-003-audit-retro-2026-11-13.md"
rl, _, _ = lines_of(retro)
L68 = rl[67]
body = re.sub(r"^\s*[-*]\s+", "", L68)
recon = (repo/".tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md").read_text(encoding="utf-8")
m = re.search(r"eaagp-001-003-audit-retro-2026-11-13.md:68` 原文：「([^」]+)」", recon)
print("\n======= quote after stripping indent+marker =======")
print("eq", body==m.group(1) if m else "no extract")
print("body", repr(body))

# slash char check ／
print("slash in L68", "／" in L68, "U+", format(ord("／"),"04X"))