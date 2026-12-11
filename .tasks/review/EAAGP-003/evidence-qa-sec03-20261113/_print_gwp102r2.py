# -*- coding: utf-8 -*-
from pathlib import Path
p=Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\gwp102r-chain-and-cites.txt")
lines=p.read_text(encoding="utf-8").splitlines()
# print perm chain and current reconcile and key mapping and 17:47
for i,l in enumerate(lines,1):
    if "PERM-MATRIX" in l or l.startswith("bak-") or l.startswith("current:") or "NUMSTAT" in l or "STRICT" in l or "added_lines" in l or l.startswith("    +L") or "gateway.ts SHA" in l or "splitlines" in l or "key mapping" in l or l[:4].isdigit() and (l.startswith(tuple(str(n) for n in range(70,120))) or True):
        pass
# just print from PERM-MATRIX to test SHA, and key mapping
start=None
for i,l in enumerate(lines,1):
    if "PERM-MATRIX CHAIN" in l:
        start=i; break
print("======= from PERM-MATRIX =======")
if start:
    for i in range(start, min(start+80, len(lines)+1)):
        print(f"{i}:{lines[i-1]}")

print("\n======= key mapping / 608 / test / 17:47 =======")
for i,l in enumerate(lines,1):
    if "key mapping" in l or "splitlines" in l or "SHA256=" in l and "gateway" in l or "test SHA" in l or "17:47" in l or "DECISION" in l:
        # print from key mapping to end of mapping
        pass
for i,l in enumerate(lines,1):
    if i>= (next((j for j,x in enumerate(lines,1) if "key mapping" in x), 0)):
        if "key mapping" in l or (i>0 and any(x in l for x in ("key mapping","----- L600","test SHA","17:47","DECISION","splitlines","gateway.ts SHA"))):
            print(f"{i}:{l}")

# print last 80 lines
print("\n======= LAST 90 LINES =======")
for i in range(max(1,len(lines)-90), len(lines)+1):
    print(f"{i}:{lines[i-1]}")