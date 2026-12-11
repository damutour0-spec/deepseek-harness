# -*- coding: utf-8 -*-
from pathlib import Path
import hashlib, re

# gwp102r file: find current reconcile
p=Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\gwp102r-chain-and-cites.txt")
lines=p.read_text(encoding="utf-8").splitlines()
print("======= gwp102r lines mentioning current / 10 / 1 / 6CAE / 766F =======")
for i,l in enumerate(lines,1):
    if any(k in l for k in ("current:", "6CAE", "766F", "added_lines=10", "added_lines=1", "gwp102r->current", "bak-gwp102r->")):
        print(f"{i}:{l}")
# print lines 40-70 and 100-130
print("\n======= L40-70 =======")
for i in range(40, min(71,len(lines)+1)):
    print(f"{i}:{lines[i-1]}")
print("\n======= L100-135 =======")
for i in range(100, min(136,len(lines)+1)):
    print(f"{i}:{lines[i-1]}")

base=Path(r"E:\work\deepseek harness")
# confirm current hashes now
for rel in [r".tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md", r".tasks/review/EAAGP-003/permission-matrix.md"]:
    b=(base/rel).read_bytes()
    print(rel, hashlib.sha256(b).hexdigest().upper(), len(b), (base/rel).stat().st_mtime)

# matrix L55-65 and L310-316
pm=(base/r".tasks/review/EAAGP-003/permission-matrix.md").read_text(encoding="utf-8").splitlines()
print("\n======= permission-matrix L55-65 =======")
for i in range(55,66):
    print(f"{i}:{pm[i-1]}")
print("\n======= permission-matrix L308-316 =======")
for i in range(308,317):
    print(f"{i}:{pm[i-1]}")

# action-registry around new entries line numbers
reg=(base/r".tasks/review/EAAGP-003/action-registry.json").read_text(encoding="utf-8").splitlines()
print("\n======= action-registry selected lines =====")
for i,l in enumerate(reg,1):
    if any(k in l for k in ("sec.egress","sec.gatewayrules","sec.resourcerevocation","sec.securityincident","mkt.package.read","mkt.package.publish","mkt.automation.","mkt.listing.read","mkt.task.start","mkt.resource.revoke","dsh.version","run.task.control","run.tool.invoke","gateway.rules","gateway.egress","gateway.mcp","gateway.dsh")):
        print(f"{i}:{l}")

# verify mapping functions exist at cited starts
gw=(base/"governance/src/gateway.ts").read_text(encoding="utf-8").splitlines()
print("\n======= mapping verification =====")
for n in [73,80,82,91,94,105,165,180,185,190,192,193,202,207,220,222,226,232,321,324,327,330,332,336,345,361,382,391,402,416,425,436,448]:
    print(f"{n}:{gw[n-1]}")