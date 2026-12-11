# -*- coding: utf-8 -*-
from pathlib import Path
import hashlib, re, os, json, sys

repo = Path(r"E:\work\deepseek harness")
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\sec05b")

# print added section with line numbers
added = (ev/"sec05b-added.md").read_text(encoding="utf-8")
# starts at 318
print("======= §13 ADDED L318-357 =======")
for i, ln in enumerate(added.splitlines(), start=318):
    print(f"{i}|{ln}")

# action-registry around line 199
reg = repo / "action-registry.json"
if not reg.exists():
    # maybe under .tasks or governance?
    cands = list(repo.rglob("action-registry.json"))
    print("REGISTRY CANDIDATES", [str(c.relative_to(repo)) for c in cands])
else:
    print("REGISTRY", reg)

# search typical locations
for p in [
    repo/"action-registry.json",
    repo/"governance/action-registry.json",
    repo/".tasks/review/EAAGP-003/action-registry.json",
]:
    if p.exists():
        print("FOUND", p)