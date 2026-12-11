# -*- coding: utf-8 -*-
from pathlib import Path
import re, hashlib

repo = Path(r"E:\work\deepseek harness")
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\sec05b")

text = (ev/"gw-egress-proxy-numbered.txt").read_text(encoding="utf-8")
lines = text.splitlines()
print("======= proxy L73-198 =======")
for ln in lines:
    try:
        n = int(ln.split("|",1)[0])
    except ValueError:
        continue
    if n >= 73:
        print(ln)

print("\n======= RETRO around L68 =======")
retro = repo/".tasks/review/eaagp-001-003-audit-retro-2026-11-13.md"
rb = retro.read_bytes()
rt = rb.decode("utf-8")
rlines = rt.split("\n")
if rlines and rlines[-1]=="":
    rlines = rlines[:-1]
print("retro_lines", len(rlines), "sha", hashlib.sha256(rb).hexdigest().upper())
for i in range(max(1,60), min(len(rlines), 80)+1):
    print(f"{i}|{rlines[i-1]}")

recon = (repo/".tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md").read_text(encoding="utf-8")
m = re.search(r"eaagp-001-003-audit-retro-2026-11-13.md:68` 原文：「([^」]+)」", recon)
print("\n======= quote compare =======")
L68 = rlines[67]
print("L68 raw:", repr(L68))
if not m:
    print("FAILED to extract quote from reconcile")
else:
    q = m.group(1)
    print("SEC quoted text:", repr(q))
    body = re.sub(r"^[-*]\s+", "", L68)
    print("body after list marker:", repr(body))
    print("verbatim_eq", body == q)
    if body != q:
        lim = min(len(body), len(q))
        for i in range(lim):
            if body[i] != q[i]:
                print("first diff at", i)
                print(" body", repr(body[max(0,i-15):i+15]), "U+%04X" % ord(body[i]))
                print(" quote", repr(q[max(0,i-15):i+15]), "U+%04X" % ord(q[i]))
                break
        else:
            print("length mismatch", len(body), len(q))
            if len(body) > len(q):
                print("body extra", repr(body[len(q):]))
            else:
                print("quote extra", repr(q[len(body):]))