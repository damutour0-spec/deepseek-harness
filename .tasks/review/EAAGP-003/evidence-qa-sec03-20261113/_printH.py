# -*- coding: utf-8 -*-
from pathlib import Path
base = Path(r"E:\work\deepseek harness")
ev = base/r".tasks/review/EAAGP-003/evidence-qa-sec03-20261113"

print("======= t4-cgate L120-144 =======")
t4 = (base/r".tasks/review/EAAGP-003/t4-cgate-delivery-report.md").read_text(encoding="utf-8").splitlines()
for i in range(120, min(144,len(t4))+1):
    print(f"{i}:{t4[i-1]}")

print("\n======= QA report L100-115 + attrs =====")
qa = base/r".tasks/review/EAAGP-004-v2/qa/sec-f1-f3-resource-revocation-reverify-2026-11-13.md"
qb = qa.read_bytes()
import hashlib
print("sha", hashlib.sha256(qb).hexdigest().upper(), "size", len(qb), "bom", qb.startswith(b"\xef\xbb\xbf"))
crlf=qb.count(b"\r\n"); lf=qb.count(b"\n")-crlf
print("CRLF",crlf,"LF",lf,"trailing",repr(qb[-20:]))
ql=qa.read_text(encoding="utf-8").splitlines()
print("nlines",len(ql),"endswith_nl",qb.endswith(b"\n"))
for i in range(100, min(120,len(ql))+1):
    print(f"{i}:{ql[i-1]}")

print("\n======= deprecated list (analysis) =======")
lines=(ev/"static-analysis.txt").read_text(encoding="utf-8").splitlines()
for i,l in enumerate(lines,1):
    if "DEPRECATED" in l or "retirements" in l.lower() or i>=991 and i<=1035:
        if 990<=i<=1040 or "DEPRECATED" in l:
            print(f"{i}:{l[:400]}")

print("\n======= locate scripts =======")
for p in [
    base/r".tasks/review/validation/run_validation.py",
    base/r".tasks/review/cross-domain-joint-review-check.py",
]:
    print(p, p.exists(), p.stat().st_size if p.exists() else 0)
# glob manager-design and EAAGP-004 validation
for pat in ["**/manager-design-acceptance-check*", "**/run_validation.py"]:
    for p in (base/".tasks").rglob(pat.split("/")[-1] if "**" not in pat else pat):
        pass
for p in (base/".tasks").rglob("*"):
    if p.is_file() and p.name in {"run_validation.py","manager-design-acceptance-check.py","manager-design-acceptance-check.mjs","manager-design-acceptance-check.ts"} or (p.is_file() and "manager-design-acceptance" in p.name.lower() and "result" not in p.name.lower()):
        print("FOUND", p, p.stat().st_size)