# -*- coding: utf-8 -*-
import hashlib, re, shutil
from pathlib import Path
from datetime import datetime

BASE = Path(r"E:\work\deepseek harness")
EV = BASE / r".tasks\review\EAAGP-003\evidence-qa-sec03-20261113"
chk = BASE / r".tasks\review\EAAGP-003"
rec = chk/"sec-03-reconcile-2026-11-13.md"
# snapshot current bytes into evidence (copy, do not modify source)
snap = EV/"snap-sec-03-reconcile-at-qa-gwp102-check.md"
data = rec.read_bytes()
snap.write_bytes(data)
print(f"snapshot size={len(data)} sha={hashlib.sha256(data).hexdigest().upper()} mtime={datetime.fromtimestamp(rec.stat().st_mtime)}")

bak = (chk/"sec-03-reconcile-2026-11-13.md.bak-20261113-gwp102").read_bytes()
print(f"bak size={len(bak)} sha={hashlib.sha256(bak).hexdigest().upper()} prefix={data.startswith(bak)}")

def lines_raw(b):
    parts=re.split(b'(?<=\n)', b)
    if parts and parts[-1]==b'':
        parts=parts[:-1]
    return parts

def decode(b):
    if b.endswith(b'\r\n'):
        body,e=b[:-2],'CRLF'
    elif b.endswith(b'\n'):
        body,e=b[:-1],'LF'
    else:
        body,e=b,'NONE'
    return e, body.decode('utf-8','replace')

# reconstruct claimed current: bak + first 39 added lines (L269-307)
lb = lines_raw(bak)
lc = lines_raw(data)
print(f"bak_lines={len(lb)} current_lines={len(lc)}")
# SHA of first 307 lines of current (if 307 exists)
if len(lc)>=307:
    # rebuild bytes of first 307 lines
    first307 = b''.join(lc[:307])
    # if original ends these lines with nl they are included
    print(f"first307_bytes={len(first307)} sha={hashlib.sha256(first307).hexdigest().upper()}")
    # also bak + lines 269-307
    added39 = b''.join(lc[268:307])  # 0-based 268..306 = L269-307
    claimed = bak + added39
    print(f"bak+L269-307 bytes={len(claimed)} sha={hashlib.sha256(claimed).hexdigest().upper()} added39_lines={len(lc[268:307])}")

print("\n======= ADDED LINES from bak =======")
for i,line in enumerate(lc[len(lb):], start=len(lb)+1):
    e,s=decode(line)
    print(f"L{i} [{e}] {s}")

# matrix added
pmb=(chk/"permission-matrix.md.bak-20261113-gwp102").read_bytes()
pmc=(chk/"permission-matrix.md").read_bytes()
print("\n======= PERM-MATRIX ADDED =======")
print("strict", pmc.startswith(pmb), "sha", hashlib.sha256(pmc).hexdigest().upper())
lp=lines_raw(pmc); lpb=lines_raw(pmb)
for i,line in enumerate(lp[len(lpb):], start=len(lpb)+1):
    e,s=decode(line)
    print(f"L{i} [{e}] {s}")

# matrix mismatches from semantics
sem=Path(EV/"semantics-resolve-schema.txt").read_text(encoding="utf-8").splitlines()
print("\n======= MATRIX MISMATCH LINES 74-83 =======")
for i,l in enumerate(sem,1):
    if 74<=i<=83:
        print(f"{i}:{l}")