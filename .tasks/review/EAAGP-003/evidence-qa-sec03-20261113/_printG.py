# -*- coding: utf-8 -*-
from pathlib import Path
import json, re, hashlib
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113")
base = Path(r"E:\work\deepseek harness")
lines = (ev/"static-analysis.txt").read_text(encoding="utf-8").splitlines()
print("======= CHANGED + DEPRECATED 962-1060 =======")
for i in range(962, 1061):
    print(f"{i}:{lines[i-1]}")

print("\n======= HEAD vs bak-1725 diffs (stat + first 80 hunk lines each) =======")
for name in ["diff-HEAD-vs-bak1725-action-registry.diff","diff-HEAD-vs-bak1725-schema.diff","diff-HEAD-vs-bak1725-perm-matrix.diff","diff-action-registry-1725-1735.diff","diff-schema-1725-current.diff"]:
    p = ev/name
    t = p.read_text(encoding="utf-8")
    print(f"\n----- {name} size={len(t)} -----")
    ls = t.splitlines()
    # print only +/- /@@ /stat-like, skip huge context for registry 1725-1735 if needed
    if name.startswith("diff-action-registry-1725"):
        for l in ls:
            if l.startswith(("+","-","@@","diff","index")) and not l.startswith(("+++","---")):
                print(l)
            elif l.startswith(("+++","---")):
                print(l)
    else:
        for l in ls[:120]:
            print(l)
        if len(ls)>120:
            print(f"... {len(ls)-120} more lines")

# task-order 140-176
print("\n======= task-order.md L140-176 =======")
to = (base/r".tasks/review/EAAGP-003/task-order.md").read_text(encoding="utf-8").splitlines()
for i in range(140, min(176,len(to))+1):
    print(f"{i}:{to[i-1]}")

# old QA report around 100-120 + line ending
qa = base/r".tasks/review/EAAGP-004-v2/qa/sec-f1-f3-resource-revocation-reverify-2026-11-13.md"
qb = qa.read_bytes()
print(f"\n======= old QA report attrs size={len(qb)} sha={hashlib.sha256(qb).hexdigest().upper()} bom={qb.startswith(b'\\xef\\xbb\\xbf')} =====")
crlf=qb.count(b'\r\n'); lf=qb.count(b'\n')-crlf
print(f"CRLF={crlf} LF={lf} style={'CRLF' if crlf and not lf else 'LF' if lf and not crlf else 'MIXED'}")
ql = qa.read_text(encoding="utf-8").splitlines()
print(f"lines={len(ql)}")
for i in range(100, min(130,len(ql))+1):
    print(f"{i}:{ql[i-1]}")
# also last 8 lines
print("--- tail ---")
for i in range(max(1,len(ql)-8), len(ql)+1):
    print(f"{i}:{ql[i-1]}")