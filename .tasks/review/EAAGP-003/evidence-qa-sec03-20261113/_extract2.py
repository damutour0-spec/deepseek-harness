# -*- coding: utf-8 -*-
from pathlib import Path
p = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\static-analysis.txt")
lines = p.read_text(encoding="utf-8").splitlines()

def show(a,b,title=""):
    print(f"\n######## {title} L{a}-{b} ########")
    for i in range(a, min(b,len(lines))+1):
        print(f"{i}:{lines[i-1]}")

# SEC-05 details
show(1, 55, "SEC-05")
# prefix results that failed / checklist first steps
show(56, 160, "checklist chain prefix+added start")
# mojibake
show(343, 425, "mojibake")
# task-order added cancelscope
show(497, 556, "task-order cancelscope + tails")
# perm L279 / whether changed
show(674, 830, "perm matrix L279 and tails")