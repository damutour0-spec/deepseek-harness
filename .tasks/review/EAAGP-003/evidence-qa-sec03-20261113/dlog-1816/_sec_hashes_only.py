# -*- coding: utf-8 -*-
from pathlib import Path
import hashlib, subprocess

repo = Path(r"E:\work\deepseek harness")

def sha_bytes(b):
    return hashlib.sha256(b).hexdigest().upper()

def sha_file(p):
    b = Path(p).read_bytes()
    return sha_bytes(b), len(b)

# default porcelain (untracked dirs collapsed) PLUS explicit paths
r = subprocess.run(["git","-c","core.autocrlf=false","status","--porcelain"], cwd=str(repo), capture_output=True)
por = r.stdout.decode("utf-8","replace").replace("\r\n","\n")
print("======= git status --porcelain (default, no -u) EAAGP-003 / decisions / p1 / qa-sec =======")
for line in por.splitlines():
    n = line.replace("\\","/")
    if any(s in n for s in ("EAAGP-003/", "decision-log-2026-11-13.md", "p1-review-gate", "qa/sec-f1-f3", "migrations.mjs")):
        # skip evidence and bak noise in this first list? still print all EAAGP-003 at dir level
        if "/evidence" in n or ".bak-" in n or "tmp-tree" in n or "sandbox" in n:
            continue
        print(line)

print("\n======= explicit path status =======")
candidates = [
    ".tasks/review/EAAGP-003/action-registry.json",
    ".tasks/review/EAAGP-003/action-registry.schema.json",
    ".tasks/review/EAAGP-003/permission-matrix.md",
    ".tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md",
    ".tasks/review/EAAGP-003/human-decision-checklist.md",
    ".tasks/review/EAAGP-003/task-order.md",
    ".tasks/review/EAAGP-003/t4-cgate-delivery-report.md",
    ".tasks/review/EAAGP-004-v2/architect/contract-rework/final-round/p1-review-gate.md",
    ".tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md",
    ".tasks/review/EAAGP-003/qa-sec03-cancelscope2-reverify-2026-11-13.md",
    ".tasks/review/EAAGP-003/qa-sec05-s13-reverify-2026-11-13.md",
    ".tasks/review/EAAGP-004-v2/qa/sec-f1-f3-resource-revocation-reverify-2026-11-13.md",
    ".tasks/review/EAAGP-004-v2/qa/sec-f1-f3-resource-revocation-reverify-2026-11-13.md.bak-20261113-qa-l3",
    "governance/db/migrations.mjs",
    ".tasks/review/EAAGP-003/adr-contract-drafts.md",
    ".tasks/review/EAAGP-003/data-contracts.schema.json",
    ".tasks/review/EAAGP-003/data-structures.md",
    ".tasks/review/EAAGP-003/manager-design-acceptance-results.json",
    ".tasks/review/EAAGP-003/scenario-validation-report.md",
    ".tasks/review/EAAGP-003/verification-guide.md",
]

qa = {
    ".tasks/review/EAAGP-003/action-registry.json": "077142FF66557163F4E719CCBA41A4B74A21BBEBE46CB8941B87215D06B88194",
    ".tasks/review/EAAGP-003/action-registry.schema.json": "CB50D1DC7C9F90248BB9513700BCC12F04415148ED7902A0879B4F1BFAA3994A",
    ".tasks/review/EAAGP-003/permission-matrix.md": "766F1BDD7BBF577AF90806434723B9EB0ED043DB23788680E74BA9E37CB47032",
    ".tasks/review/EAAGP-003/human-decision-checklist.md": "DAE57EADF0742F870B20F649E5FBB49C2215ADD507763225843116AFFDF49ECC",
    ".tasks/review/EAAGP-003/task-order.md": "F566CB314EE25ADE2C0659FA6CA164462B6B63BD0282071456BFFCE1602D6F8A",
    ".tasks/review/EAAGP-003/t4-cgate-delivery-report.md": "63C11C441BC1E11C48B4090BF202167C1336CBB2F3BD1037AF5BBE67C7EEA2CA",
    ".tasks/review/EAAGP-004-v2/architect/contract-rework/final-round/p1-review-gate.md": "2F35F002F37BE923DC5620B69FF0B5A023561399A440DAB41A3DD150478C0AED",
    ".tasks/review/EAAGP-003/qa-sec03-cancelscope2-reverify-2026-11-13.md": "8796E057E8D39F7C8714A90667142B3296F8E7005670C5DE60A81F1FF1AB2CA3",
    ".tasks/review/EAAGP-003/qa-sec05-s13-reverify-2026-11-13.md": "152F9CE90C5871F877C312E327917E781D9AB19BE0F5AAA7D5E24C0FDAFB8773",
    ".tasks/review/EAAGP-004-v2/qa/sec-f1-f3-resource-revocation-reverify-2026-11-13.md": "94BA33D9496419AD74B0355D76F1DA8EAC6F9EED5DAE7D7FA2CE1D6FDADEF779",
}

print("\n======= HASH TABLE =======")
for rel in candidates:
    p = repo / rel
    st = subprocess.run(["git","-c","core.autocrlf=false","status","--porcelain","--untracked-files=all","--",rel], cwd=str(repo), capture_output=True)
    stxt = st.stdout.decode("utf-8","replace").strip() or "CLEAN"
    hs = subprocess.run(["git","-c","core.autocrlf=false","show","HEAD:"+rel], cwd=str(repo), capture_output=True)
    head_sha = sha_bytes(hs.stdout) if hs.returncode==0 and hs.stdout else "NOT_IN_HEAD"
    if p.exists():
        wt, n = sha_file(p)
    else:
        wt, n = "MISSING", 0
    qah = qa.get(rel, "n/a")
    print(rel)
    print("  status", stxt)
    print("  WT  ", wt, "size", n)
    print("  HEAD", head_sha)
    print("  QA  ", qah)
    print("  WT==HEAD", wt==head_sha, "WT==QA", wt==qah, "HEAD==QA", head_sha==qah)