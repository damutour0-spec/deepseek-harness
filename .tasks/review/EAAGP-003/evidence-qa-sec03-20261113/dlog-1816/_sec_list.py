# -*- coding: utf-8 -*-
from pathlib import Path
import hashlib, subprocess

repo = Path(r"E:\work\deepseek harness")
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\dlog-1816")

def sha_bytes(b):
    return hashlib.sha256(b).hexdigest().upper()

def sha_file(p):
    b = Path(p).read_bytes()
    return sha_bytes(b), len(b)

# porcelain
r = subprocess.run(["git","-c","core.autocrlf=false","status","--porcelain","-u"], cwd=str(repo), capture_output=True)
# -u shows all untracked
porcelain = r.stdout.decode("utf-8", "replace").replace("\r\n","\n")
(ev/"git-status-porcelain.txt").write_text(porcelain, encoding="utf-8")
# filter SEC-relevant
keys = [
    "EAAGP-003/action-registry",
    "EAAGP-003/permission-matrix",
    "EAAGP-003/sec-03-reconcile",
    "EAAGP-003/human-decision-checklist",
    "EAAGP-003/task-order",
    "EAAGP-003/t4-cgate",
    "p1-review-gate",
    "action-registry.schema",
    "decision-log-2026-11-13.md",
    "qa-sec03",
    "qa-sec05",
    "qa-decision-log",
    "migrations.mjs",
    "sec-resource-revocation",
]
print("======= PORCELAIN FILTER (SEC-related or mentioned) =======")
for line in porcelain.splitlines():
    if any(k in line.replace("\\","/") for k in keys) or "EAAGP-003/" in line.replace("\\","/"):
        print(line)

# hash list of candidate files (WT, HEAD if exists)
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
    "governance/db/migrations.mjs",
]

# QA hashes from prior reports
qa = {
    ".tasks/review/EAAGP-003/action-registry.json": "077142FF66557163F4E719CCBA41A4B74A21BBEBE46CB8941B87215D06B88194",
    ".tasks/review/EAAGP-003/action-registry.schema.json": "CB50D1DC7C9F90248BB9513700BCC12F04415148ED7902A0879B4F1BFAA3994A",
    ".tasks/review/EAAGP-003/permission-matrix.md": "766F1BDD7BBF577AF90806434723B9EB0ED043DB23788680E74BA9E37CB47032",
    ".tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md": "117962AFEA9E7727014720890DDACF9043819C1F5E657A5BF6B6358747DF1811",  # s13.4 before L365; will note latest separately
    ".tasks/review/EAAGP-003/human-decision-checklist.md": "DAE57EADF0742F870B20F649E5FBB49C2215ADD507763225843116AFFDF49ECC",
    ".tasks/review/EAAGP-003/task-order.md": "F566CB314EE25ADE2C0659FA6CA164462B6B63BD0282071456BFFCE1602D6F8A",
    ".tasks/review/EAAGP-003/t4-cgate-delivery-report.md": "63C11C441BC1E11C48B4090BF202167C1336CBB2F3BD1037AF5BBE67C7EEA2CA",
    ".tasks/review/EAAGP-004-v2/architect/contract-rework/final-round/p1-review-gate.md": "2F35F002F37BE923DC5620B69FF0B5A023561399A440DAB41A3DD150478C0AED",
    ".tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md": "E67DEEBCE81D43AD57740D203B8DAE5679215986B79E0D36D1AF3BAB4FD5F298",  # pre this append
    ".tasks/review/EAAGP-003/qa-sec03-cancelscope2-reverify-2026-11-13.md": "8796E057E8D39F7C8714A90667142B3296F8E7005670C5DE60A81F1FF1AB2CA3",
    ".tasks/review/EAAGP-003/qa-sec05-s13-reverify-2026-11-13.md": "152F9CE90C5871F877C312E327917E781D9AB19BE0F5AAA7D5E24C0FDAFB8773",
    ".tasks/review/EAAGP-004-v2/qa/sec-f1-f3-resource-revocation-reverify-2026-11-13.md": "94BA33D9496419AD74B0355D76F1DA8EAC6F9EED5DAE7D7FA2CE1D6FDADEF779",
}

print("\n======= FILE HASH WT vs HEAD vs QA =======")
for rel in candidates:
    p = repo / rel.replace("/","\\")
    exists = p.exists()
    # porcelain for this path
    st = subprocess.run(["git","-c","core.autocrlf=false","status","--porcelain","--",rel], cwd=str(repo), capture_output=True)
    stxt = st.stdout.decode("utf-8","replace").strip()
    # HEAD blob
    hs = subprocess.run(["git","-c","core.autocrlf=false","show","HEAD:"+rel], cwd=str(repo), capture_output=True)
    head_sha = sha_bytes(hs.stdout) if hs.returncode==0 and hs.stdout else None
    if exists:
        wt, n = sha_file(p)
    else:
        wt, n = None, 0
    qah = qa.get(rel)
    print(f"FILE {rel}")
    print(f"  porcelain: {stxt or '(clean or not tracked-and-absent)'}")
    print(f"  WT   {wt} size={n}")
    print(f"  HEAD {head_sha}")
    print(f"  QA   {qah}")
    print(f"  WT==HEAD {wt==head_sha if wt and head_sha else None} WT==QA {wt==qah if wt and qah else None} HEAD==QA {head_sha==qah if head_sha and qah else None}")

# list all ?? and M under EAAGP-003 (non-bak, non-evidence)
print("\n======= ALL EAAGP-003 dirty/untracked (short) =======")
for line in porcelain.splitlines():
    norm = line.replace("\\","/")
    if "EAAGP-003/" in norm or "decision-log-2026-11-13.md" in norm or "p1-review-gate" in norm:
        print(line)