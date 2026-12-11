# -*- coding: utf-8 -*-
from pathlib import Path
p = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\gwp102-and-gateway.txt")
lines = p.read_text(encoding="utf-8").splitlines()
# print symbol hits (around 89-135) and test hits (410-end)
print("======= SYMBOL HITS + SLICES need selected lines =======")
# find "symbol line hits"
start=None
for i,l in enumerate(lines,1):
    if "symbol line hits" in l:
        start=i
        break
if start:
    for i in range(start, min(start+80, 140)):
        print(f"{i}:{lines[i-1]}")

print("\n======= TEST FILE from 410 =======")
for i in range(410, len(lines)+1):
    print(f"{i}:{lines[i-1]}")