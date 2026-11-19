# -*- coding: utf-8 -*-
from pathlib import Path
import re, json
base = Path(r"E:\work\deepseek harness")
ev = base/r".tasks/review/EAAGP-003/evidence-qa-sec03-20261113"
out=[]
def pr(*a):
    out.append(" ".join(str(x) for x in a))

scripts = [
    base/r".tasks/review/validation/run_validation.py",
    base/r".tasks/review/cross-domain-joint-review-check.py",
    base/r".tasks/review/EAAGP-003/manager-design-acceptance-check.py",
    base/r".tasks/review/EAAGP-004/validation/run_validation.py",
]
for p in scripts:
    text = p.read_text(encoding="utf-8")
    pr(f"\n===== {p.relative_to(base)} lines={text.count(chr(10))+1} =====")
    # argparse / write / open / Path
    for i,l in enumerate(text.splitlines(),1):
        if re.search(r"argparse|add_argument|write_text|open\(|results|output|Path\(|__file__|sys\.argv|chdir|docs/", l) and not l.strip().startswith("#"):
            pr(f"  {i}:{l[:220]}")

# retirements in registry
reg=json.loads((base/r".tasks/review/EAAGP-003/action-registry.json").read_text(encoding="utf-8"))
pr("\n===== registry meta =====")
pr("status", reg.get("status"), "schemaVersion", reg.get("schemaVersion"), "aliasVersion", reg.get("aliasVersion"))
pr("ambiguousAliases", json.dumps(reg.get("ambiguousAliases"), ensure_ascii=False)[:2000])
pr("retirements", json.dumps(reg.get("retirements"), ensure_ascii=False)[:4000])
pr("v2Changes", json.dumps(reg.get("v2Changes"), ensure_ascii=False)[:3000])

# schema
sch=json.loads((base/r".tasks/review/EAAGP-003/action-registry.schema.json").read_text(encoding="utf-8"))
pr("\n===== schema keys =====")
pr(json.dumps(sch, ensure_ascii=False, indent=2)[:4000])

# task-order 148-176
to=(base/r".tasks/review/EAAGP-003/task-order.md").read_text(encoding="utf-8").splitlines()
pr("\n===== task-order 148-176 =====")
for i in range(148, min(176,len(to))+1):
    pr(f"{i}:{to[i-1]}")

dest=ev/"scripts-inspect-and-registry-meta.txt"
dest.write_text("\n".join(out)+"\n", encoding="utf-8")
print("WROTE", dest, "lines", len(out))