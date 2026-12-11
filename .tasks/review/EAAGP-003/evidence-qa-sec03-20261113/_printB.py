# -*- coding: utf-8 -*-
from pathlib import Path
# print added lines from static-analysis for cancelscope/1733/current and ARC-04, plus mojibake
p = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\static-analysis.txt")
lines = p.read_text(encoding="utf-8").splitlines()
# 90-160 is ARC-04 added + cancelscope->1733 + start of 1733->current
print("======= ANALYSIS 90-200 =======")
for i in range(90, 201):
    print(f"{i}:{lines[i-1]}")