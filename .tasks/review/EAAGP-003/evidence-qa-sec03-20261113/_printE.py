# -*- coding: utf-8 -*-
from pathlib import Path
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113")

# D-20 remaining lines from analysis 151-180 already partial; print 151-170
lines = (ev/"static-analysis.txt").read_text(encoding="utf-8").splitlines()
print("======= D-20 added + remaining 151-175 =======")
for i in range(151, 176):
    print(f"{i}:{lines[i-1]}")

print("\n======= task-order 165-176 from analysis 497-556 =======")
for i in range(497, 557):
    print(f"{i}:{lines[i-1]}")

# ARC-04 lines hex inspect
print("\n======= ARC-04 L283-305 non-ascii / unusual =======")
chk = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\human-decision-checklist.md")
import re
data = chk.read_bytes()
# split lines keeping endings
parts = re.split(b'(?<=\n)', data)
if parts and parts[-1]==b'':
    parts=parts[:-1]
for i, raw in enumerate(parts,1):
    if i < 283 or i > 331:
        continue
    body = raw[:-2] if raw.endswith(b'\r\n') else (raw[:-1] if raw.endswith(b'\n') else raw)
    # list non-ascii
    unusual = []
    try:
        s = body.decode('utf-8')
        inv = False
    except UnicodeDecodeError as e:
        s = body.decode('utf-8','replace')
        inv = True
        unusual.append(f"INVALID:{e}")
    for j,ch in enumerate(s):
        o = ord(ch)
        if o > 127:
            # flag if not CJK, not common punct, not fullwidth
            if not (0x4E00<=o<=0x9FFF or 0x3000<=o<=0x303F or 0xFF00<=o<=0xFFEF or o in (0x201C,0x201D,0x2018,0x2019,0x2014,0x2013,0x2026,0x00A0,0x2212)):
                unusual.append(f"U+{o:04X}@{j} {ch!r}")
    if inv or unusual or b'\xff' in body or 0xEF in body and b'\xef\xbf\xbd' in body:
        print(f"L{i} inv={inv} unusual={unusual} utf8={s!r}")
        print(f"  hex={body.hex()}")
    # also print if contains replacement
    if '\ufffd' in s:
        print(f"L{i} REPLACEMENT {s!r} hex={body.hex()}")

print("\n======= SHA of cited ts files + backups =====")
import hashlib
base = Path(r"E:\work\deepseek harness")
for rel in [
    r"governance/src/task-run-state.ts",
    r"governance/src/fleet-v1.ts",
    r"governance/src/task-run-review.ts",
    r"governance/src/index.ts",
    r"governance/src/fleet-v1.ts.bak-20261113-run",
]:
    p = base/rel
    if not p.exists():
        print(f"MISSING {rel}")
        continue
    h = hashlib.sha256(p.read_bytes()).hexdigest().upper()
    print(f"{rel} SHA256={h} size={p.stat().st_size}")