# -*- coding: utf-8 -*-
from pathlib import Path
p = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\static-analysis.txt")
lines = p.read_text(encoding="utf-8").splitlines()

def show(a,b,title=""):
    print(f"\n######## {title} lines {a}-{b} ########")
    for i in range(a, min(b,len(lines))+1):
        print(f"{i}:{lines[i-1]}")

# checklist 1703->1711 modification detail (lines 56-66 area already have first_diff)
show(56, 70, "1703-1711 first diff")
# added lines cancelscope and 1733 and current
show(123, 200, "cancelscope->1733 and start 1733->current added")
# need the rest of added 318-331 - around 150-200 might have it
# mojibake 343-425
show(343, 425, "mojibake")
# action-registry semantics from 932
show(831, 1183, "registry diffs + semantics")