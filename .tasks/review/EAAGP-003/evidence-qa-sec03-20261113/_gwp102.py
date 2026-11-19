# -*- coding: utf-8 -*-
import hashlib, re, subprocess
from pathlib import Path

BASE = Path(r"E:\work\deepseek harness")
EV = BASE / r".tasks\review\EAAGP-003\evidence-qa-sec03-20261113"
chk = BASE / r".tasks\review\EAAGP-003"
buf = []
def pr(*a):
    buf.append(" ".join(str(x) for x in a))

def sha256_bytes(b):
    return hashlib.sha256(b).hexdigest().upper()

def file_attrs(p):
    b = Path(p).read_bytes()
    bom = b.startswith(b"\xef\xbb\xbf")
    crlf = b.count(b"\r\n")
    lf = b.count(b"\n") - crlf
    cr = b.count(b"\r") - crlf
    if crlf and not lf and not cr:
        style = "CRLF"
    elif lf and not crlf and not cr:
        style = "LF"
    elif crlf and lf:
        style = "MIXED-CRLF+LF"
    elif cr:
        style = "HAS-CR"
    else:
        style = "NO-NL"
    try:
        b.decode("utf-8"); inv=False
    except UnicodeDecodeError:
        inv=True
    lines = b.count(b"\n")
    if b and not b.endswith(b"\n"):
        lines += 1
    return dict(sha=sha256_bytes(b), size=len(b), bom=bom, style=style, crlf=crlf, lf=lf, cr=cr, invalid=inv, lines=lines, data=b)

def lines_raw(data):
    parts = re.split(b"(?<=\n)", data)
    if parts and parts[-1] == b"":
        parts = parts[:-1]
    return parts

def decode_line(b):
    if b.endswith(b"\r\n"):
        body, ending = b[:-2], "CRLF"
    elif b.endswith(b"\n"):
        body, ending = b[:-1], "LF"
    else:
        body, ending = b, "NONE"
    try:
        s = body.decode("utf-8"); inv=False
    except UnicodeDecodeError:
        s = body.decode("utf-8","replace"); inv=True
    return ending, inv, s

def git_numstat(a,b):
    r = subprocess.run(["git","-c","core.autocrlf=false","diff","--no-index","--numstat","--",str(a),str(b)],
                       cwd=str(BASE), capture_output=True)
    return (r.stdout or b"").decode("utf-8","replace").strip()

pr("========== GWP102 FILE ATTRS ==========")
files = [
    chk/"sec-03-reconcile-2026-11-13.md.bak-20261113-gwp102",
    chk/"sec-03-reconcile-2026-11-13.md",
    chk/"permission-matrix.md.bak-20261113-gwp102",
    chk/"permission-matrix.md",
    BASE/"governance/src/gateway.ts",
    BASE/"governance/src/gateway.ts.bak-20261113-gwp1",
    BASE/"governance/src/gateway.ts.bak-20261113-gwp1b",
]
attrs = {}
for p in files:
    if not p.exists():
        pr(f"MISSING {p}")
        continue
    a = file_attrs(p)
    attrs[str(p)] = a
    pr(f"{p.relative_to(BASE)}: SHA256={a['sha']} Size={a['size']} BOM={a['bom']} Style={a['style']} CRLF={a['crlf']} LF={a['lf']} CR={a['cr']} InvalidUTF8={a['invalid']} Lines={a['lines']}")

# claimed hashes
pr("\nbak-gwp102 reconcile equals prior SEC-05 current BFA1323B...1588?", attrs[str(chk/'sec-03-reconcile-2026-11-13.md.bak-20261113-gwp102')]['sha'])
pr("bak-gwp102 perm-matrix equals prior SEC-05 current CA90EB12...7809?", attrs[str(chk/'permission-matrix.md.bak-20261113-gwp102')]['sha'])

pairs = [
    ("reconcile bak-gwp102 -> current", chk/"sec-03-reconcile-2026-11-13.md.bak-20261113-gwp102", chk/"sec-03-reconcile-2026-11-13.md"),
    ("perm-matrix bak-gwp102 -> current", chk/"permission-matrix.md.bak-20261113-gwp102", chk/"permission-matrix.md"),
]
pr("\n========== GWP102 NUMSTAT / PREFIX ==========")
for name,a,b in pairs:
    pr(f"NUMSTAT {name}: {git_numstat(a,b)}")
    oa, ob = a.read_bytes(), b.read_bytes()
    if ob.startswith(oa):
        pr(f"  RESULT: STRICT APPEND suffix_bytes={len(ob)-len(oa)}")
    else:
        n=min(len(oa),len(ob)); i=0
        while i<n and oa[i]==ob[i]:
            i+=1
        pr(f"  NOT strict append common_prefix={i}")
        la, lb = lines_raw(oa), lines_raw(ob)
        first=None
        for j in range(min(len(la),len(lb))):
            if la[j]!=lb[j]:
                first=j; break
        pr(f"  first_diff_line={None if first is None else first+1} older_lines={len(la)} newer_lines={len(lb)}")
        if first is not None:
            e1,i1,s1=decode_line(la[first]); e2,i2,s2=decode_line(lb[first])
            pr(f"  older: {e1} {s1!r}")
            pr(f"  newer: {e2} {s2!r}")
    la, lb = lines_raw(oa), lines_raw(ob)
    if len(lb)>=len(la) and all(la[i]==lb[i] for i in range(len(la))):
        added = [(len(la)+1+k, lb[len(la)+k]) for k in range(len(lb)-len(la))]
        pr(f"  added {len(added)} lines L{added[0][0]}-L{added[-1][0]}")
        for i,line in added:
            ending,inv,s=decode_line(line)
            pr(f"    +L{i} [{ending}{' INVALID' if inv else ''}] {s}")

# gateway.ts details
gw = BASE/"governance/src/gateway.ts"
gwa = file_attrs(gw)
claimed = "16594F3E"
pr("\n========== gateway.ts ==========")
pr(f"SHA256={gwa['sha']}")
pr(f"starts_with_claimed_16594F3E={gwa['sha'].startswith(claimed)} equal_full_unknown_until_printed")
pr(f"lines={gwa['lines']} size={gwa['size']} style={gwa['style']} bom={gwa['bom']} mtime will be from fs")
# print key line ranges
glines = gw.read_text(encoding="utf-8").splitlines()
pr(f"splitlines_count={len(glines)} (may differ from LF count if no trailing nl)")
# cited lines
cited = {
    "resolveCheckScope": (262, 293),
    "sessionVerified_area": (260, 280),
    "denyWithAudit": (295, 314),
    "gateway.rules.read": (320, 340),
    "gateway.mask": (380, 410),
    "gateway.ratelimit": (415, 455),
    "claimedSessionId_writes": (475, 575),
}
# also search symbols
pr("\n----- symbol line hits -----")
keys = [
    "gateway.rules.read", "gateway.mask", "gateway.ratelimit", "denyWithAudit",
    "resolveCheckScope", "sessionVerified", "claimedSessionId",
    "tenant-gateway-admin", "tenant-admin", "GATEWAY_TENANT_ADMIN",
    "auth.permissions", "GATEWAY_RULES_WRITE", "roles",
]
for i,l in enumerate(glines,1):
    if any(k in l for k in keys):
        pr(f"  L{i}:{l}")

pr("\n----- cited slices -----")
ranges = [(250, 330), (380, 460), (475, 580)]
for a,b in ranges:
    pr(f"\n===== gateway.ts L{a}-{b} =====")
    for i in range(a, min(b, len(glines))+1):
        pr(f"{i}:{glines[i-1]}")

# test file cited lines
tf = BASE/"governance/test/gateway-tenant-isolation.test.mjs"
if tf.exists():
    tl = tf.read_text(encoding="utf-8").splitlines()
    pr(f"\n===== gateway-tenant-isolation.test.mjs lines={len(tl)} =====")
    for a,b in [(290, 350)]:
        for i in range(a, min(b,len(tl))+1):
            pr(f"{i}:{tl[i-1]}")
    for i,l in enumerate(tl,1):
        if "sessionVerified" in l or "claimedSessionId" in l or "P1-02" in l or "p1-02" in l or "session" in l.lower() and ("303"==str(i) or "329"==str(i) or True):
            pass
    for i,l in enumerate(tl,1):
        if any(k in l for k in ("sessionVerified","claimedSessionId","P1-02","p102","session_id","sessionId")):
            pr(f"  HIT L{i}:{l}")

dest = EV/"gwp102-and-gateway.txt"
dest.write_text("\n".join(buf)+"\n", encoding="utf-8")
print("WROTE", dest, "lines", len(buf), "gwsha", gwa['sha'], "gwlines", gwa['lines'])