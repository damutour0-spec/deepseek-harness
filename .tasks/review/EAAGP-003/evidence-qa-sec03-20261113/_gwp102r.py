# -*- coding: utf-8 -*-
import hashlib, re, subprocess, json
from pathlib import Path
from datetime import datetime

BASE = Path(r"E:\work\deepseek harness")
EV = BASE / r".tasks\review\EAAGP-003\evidence-qa-sec03-20261113"
chk = BASE / r".tasks\review\EAAGP-003"
buf=[]
def pr(*a):
    buf.append(" ".join(str(x) for x in a))

def sha(p):
    b=Path(p).read_bytes()
    return hashlib.sha256(b).hexdigest().upper(), len(b), b

def attrs(p):
    b=Path(p).read_bytes()
    bom=b.startswith(b"\xef\xbb\xbf")
    crlf=b.count(b"\r\n"); lf=b.count(b"\n")-crlf; cr=b.count(b"\r")-crlf
    style="CRLF" if crlf and not lf and not cr else "LF" if lf and not crlf and not cr else "MIXED" if crlf and lf else "OTHER"
    try: b.decode("utf-8"); inv=False
    except: inv=True
    lines=b.count(b"\n") + (0 if (not b or b.endswith(b"\n")) else 1)
    return dict(sha=hashlib.sha256(b).hexdigest().upper(), size=len(b), bom=bom, style=style, crlf=crlf, lf=lf, cr=cr, inv=inv, lines=lines, data=b)

def numstat(a,b):
    r=subprocess.run(["git","-c","core.autocrlf=false","diff","--no-index","--numstat","--",str(a),str(b)], cwd=str(BASE), capture_output=True)
    return (r.stdout or b"").decode("utf-8","replace").strip()

def lines_raw(b):
    parts=re.split(b'(?<=\n)', b)
    if parts and parts[-1]==b'': parts=parts[:-1]
    return parts

def dec(b):
    if b.endswith(b'\r\n'): body,e=b[:-2],'CRLF'
    elif b.endswith(b'\n'): body,e=b[:-1],'LF'
    else: body,e=b,'NONE'
    return e, body.decode('utf-8','replace')

pr("mtime_now", datetime.now().isoformat(timespec="seconds"))

# files
rec_files = [
    ("bak-1735", chk/"sec-03-reconcile-2026-11-13.md.bak-20261113-1735"),
    ("bak-sec05", chk/"sec-03-reconcile-2026-11-13.md.bak-20261113-sec05"),
    ("bak-gwp102", chk/"sec-03-reconcile-2026-11-13.md.bak-20261113-gwp102"),
    ("bak-gwp102r", chk/"sec-03-reconcile-2026-11-13.md.bak-20261113-gwp102r"),
    ("current", chk/"sec-03-reconcile-2026-11-13.md"),
]
pm_files = [
    ("bak-1725", chk/"permission-matrix.md.bak-20261113-1725"),
    ("bak-1735", chk/"permission-matrix.md.bak-20261113-1735"),
    ("bak-sec05", chk/"permission-matrix.md.bak-20261113-sec05"),
    ("bak-gwp102", chk/"permission-matrix.md.bak-20261113-gwp102"),
    ("bak-gwp102r", chk/"permission-matrix.md.bak-20261113-gwp102r"),
    ("current", chk/"permission-matrix.md"),
]
pr("\n===== RECONCILE CHAIN =====")
prev=None
for name,p in rec_files:
    if not p.exists():
        pr(f"MISSING {name} {p}")
        prev=(name,None); continue
    a=attrs(p)
    pr(f"{name}: SHA256={a['sha']} Size={a['size']} BOM={a['bom']} Style={a['style']} CRLF={a['crlf']} LF={a['lf']} Invalid={a['inv']} Lines={a['lines']} mtime={datetime.fromtimestamp(p.stat().st_mtime)}")
    if prev and prev[1] is not None and p.exists():
        oa,ob=prev[1].read_bytes(), p.read_bytes()
        pr(f"  NUMSTAT {prev[0]}->{name}: {numstat(prev[1],p)}")
        pr(f"  STRICT_APPEND={ob.startswith(oa)} prefix_eq_older={ob[:len(oa)]==oa if len(ob)>=len(oa) else False}")
        if ob.startswith(oa):
            la,lb=lines_raw(oa),lines_raw(ob)
            pr(f"  added_lines={len(lb)-len(la)} L{len(la)+1}-L{len(lb)}")
            if name in ("bak-gwp102r","current") or prev[0] in ("bak-gwp102","bak-gwp102r"):
                for i,line in enumerate(lb[len(la):], start=len(la)+1):
                    e,s=dec(line)
                    pr(f"    +L{i} [{e}] {s}")
    prev=(name,p)

pr("\n===== PERM-MATRIX CHAIN =====")
prev=None
for name,p in pm_files:
    if not p.exists():
        pr(f"MISSING {name}")
        prev=(name,None); continue
    a=attrs(p)
    pr(f"{name}: SHA256={a['sha']} Size={a['size']} BOM={a['bom']} Style={a['style']} CRLF={a['crlf']} LF={a['lf']} Invalid={a['inv']} Lines={a['lines']} mtime={datetime.fromtimestamp(p.stat().st_mtime)}")
    if prev and prev[1] is not None:
        oa,ob=prev[1].read_bytes(), p.read_bytes()
        pr(f"  NUMSTAT {prev[0]}->{name}: {numstat(prev[1],p)}")
        pr(f"  STRICT_APPEND={ob.startswith(oa)}")
        if ob.startswith(oa):
            la,lb=lines_raw(oa),lines_raw(ob)
            pr(f"  added_lines={len(lb)-len(la)} L{len(la)+1}-L{len(lb) if lb else 0}")
            if name in ("bak-gwp102r","current") or prev[0] in ("bak-gwp102","bak-gwp102r"):
                for i,line in enumerate(lb[len(la):], start=len(la)+1):
                    e,s=dec(line)
                    pr(f"    +L{i} [{e}] {s}")
    prev=(name,p)

# gateway cited lines 600-635 and mapping table targets
gw=BASE/"governance/src/gateway.ts"
gwb=gw.read_bytes()
pr(f"\n===== gateway.ts SHA256={hashlib.sha256(gwb).hexdigest().upper()} lines={gwb.count(bchr) if False else gwb.count(10)} =====")
gl=gw.read_text(encoding="utf-8").splitlines()
pr(f"splitlines={len(gl)} sha_still_16594F3E={hashlib.sha256(gwb).hexdigest().upper()=='16594F3EAE49A1DEE0418386EC4DC22F68B349C8DA9FE744D39B28AFE550D308'}")
# print mapping targets
ranges=[(70,110),(160,226),(248,314),(318,365),(378,455),(468,575),(600,640)]
# only print 600-640 fully and verify key lines exist
pr("\n----- L600-640 -----")
for i in range(600, min(640,len(gl))+1):
    pr(f"{i}:{gl[i-1]}")
pr("\n----- key mapping lines -----")
for n in [91,94,105,165,180,185,190,192,193,202,207,220,222,226,232,248,249,250,258,259,262,268,271,272,293,295,314,321,324,327,330,332,336,345,361,382,391,402,416,425,436,448,471,486,500,501,539,554,568,608,612,619,629]:
    if 1<=n<=len(gl):
        pr(f"{n}:{gl[n-1]}")
    else:
        pr(f"{n}: OUT OF RANGE (file has {len(gl)})")

# test sha
tf=BASE/"governance/test/gateway-tenant-isolation.test.mjs"
if tf.exists():
    pr(f"\ntest SHA256={hashlib.sha256(tf.read_bytes()).hexdigest().upper()} lines={len(tf.read_text(encoding='utf-8').splitlines())}")

# 17:47 mentions
pr("\n===== files mentioning 17:47 =====")
root=BASE/".tasks/review"
for p in root.rglob("*"):
    if not p.is_file() or p.suffix.lower() not in {".md",".txt",".json"}: continue
    if "evidence" in p.parts or "node_modules" in p.parts or "sandbox" in p.parts: continue
    try: text=p.read_text(encoding="utf-8")
    except: continue
    if "17:47" in text:
        rel=p.relative_to(BASE)
        hits=[f"  {i}:{l}" for i,l in enumerate(text.splitlines(),1) if "17:47" in l]
        pr(f"{rel}:")
        pr("\n".join(hits[:15]))

# also docs and decisions
for p in (BASE/r".tasks/review/EAAGP-004-v2/decisions").glob("*.md"):
    t=p.read_text(encoding="utf-8", errors="replace")
    if "17:47" in t or "GW-P1-02" in t or "claimedResourceId" in t or "claimedSessionId" in t:
        for i,l in enumerate(t.splitlines(),1):
            if any(k in l for k in ("17:47","GW-P1-02","claimedResourceId","审计动作名")):
                pr(f"  DECISION {p.name}:{i}:{l}")

dest=EV/"gwp102r-chain-and-cites.txt"
dest.write_text("\n".join(buf)+"\n", encoding="utf-8")
print("WROTE", dest, "lines", len(buf))