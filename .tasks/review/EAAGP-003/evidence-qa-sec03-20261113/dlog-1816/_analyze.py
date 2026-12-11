# -*- coding: utf-8 -*-
from pathlib import Path
import hashlib, subprocess, re, json

repo = Path(r"E:\work\deepseek harness")
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\dlog-1816")

def sha(b):
    return hashlib.sha256(b).hexdigest().upper()

def enc_info(b):
    bom = b.startswith(b"\xef\xbb\xbf")
    crlf = b.count(b"\r\n")
    lf = b.count(b"\n") - crlf
    cr = b.count(b"\r") - crlf
    try:
        t = b.decode("utf-8")
        utf8 = True
        fffd = "\ufffd" in t
    except UnicodeDecodeError as e:
        t = None
        utf8 = False
        fffd = None
        print("UTF8_ERROR", e)
    return dict(bom=bom, crlf=crlf, lf=lf, cr=cr, utf8=utf8, fffd=fffd, size=len(b))

def lines_of(b):
    t = b.decode("utf-8")
    ls = t.split("\n")
    if ls and ls[-1] == "":
        ls = ls[:-1]
    return ls

# ---- decision-log ----
dbase = repo / r".tasks\review\EAAGP-004-v2\decisions"
cur = dbase / "decision-log-2026-11-13.md"
bak = dbase / "decision-log-2026-11-13.md.bak-20261113-1820"
rel = ".tasks/review/EAAGP-004-v2/decisions/decision-log-2026-11-13.md"

bc = cur.read_bytes()
bb = bak.read_bytes()
print("=== DECISION-LOG HASHES ===")
print("bak", sha(bb), "size", len(bb), enc_info(bb))
print("cur", sha(bc), "size", len(bc), enc_info(bc))
print("claimed_bak", sha(bb)=="E67DEEBCE81D43AD57740D203B8DAE5679215986B79E0D36D1AF3BAB4FD5F298")
print("claimed_cur", sha(bc).startswith("8575B838") and sha(bc).endswith("7A26"), sha(bc))
print("prefix_ok", bc.startswith(bb))
print("delta_bytes", len(bc)-len(bb), "eq_2178", len(bc)-len(bb)==2178)
added = bc[len(bb):]
print("added enc", enc_info(added))
print("bak_endswith_LF", bb.endswith(b"\n"))

# git show 611a0b8 with autocrlf=false; write raw to file via git
outblob = ev / "dlog-611a0b8.bin"
r = subprocess.run(
    ["git","-c","core.autocrlf=false","show","611a0b8:"+rel],
    cwd=str(repo), capture_output=True)
print("git_show_rc", r.returncode, "stderr", r.stderr.decode("utf-8","replace")[:400])
shown = r.stdout
outblob.write_bytes(shown)
print("611a0b8 size", len(shown), "sha", sha(shown), enc_info(shown))
print("611a0b8 == bak", shown == bb)
print("611a0b8 == cur", shown == bc)

r2 = subprocess.run(["git","-c","core.autocrlf=false","ls-tree","-r","611a0b8","--",rel],
                    cwd=str(repo), capture_output=True)
print("ls-tree", r2.stdout.decode("utf-8","replace").strip())

r3 = subprocess.run(["git","-c","core.autocrlf=false","diff","--no-index","--numstat","--",str(bak),str(cur)],
                    cwd=str(repo), capture_output=True)
print("numstat_dlog", r3.stdout.decode("utf-8","replace").strip())

lb, lc = lines_of(bb), lines_of(bc)
print("lines bak", len(lb), "cur", len(lc), "added_lines", len(lc)-len(lb),
      "range", f"L{len(lb)+1}-L{len(lc)}")
print("=== LAST 12 OF BAK (previous section) ===")
# find previous section header
for i,ln in enumerate(lb,1):
    if "17:32" in ln or ln.startswith("## "):
        if "17:32" in ln or i>=277:
            print(f"HDR {i}|{ln}")

print("--- bak L291-end ---")
for i in range(291, len(lb)+1):
    print(f"{i}|{lb[i-1]}")

print("=== ADDED SECTION ===")
(ev/"dlog-added.md").write_bytes(added)
for i,ln in enumerate(lc[len(lb):], start=len(lb)+1):
    print(f"{i}|{ln}")

# times in previous section (from header 291 to end of bak)
print("\n=== TIMES IN PREVIOUS SECTION (L291-end of bak) ===")
times = []
for i in range(291, len(lb)+1):
    for m in re.finditer(r"(1[7-9]:\d{2})", lb[i-1]):
        times.append((i, m.group(1), lb[i-1][:160]))
        print(f"TIME {i}|{m.group(1)}|{lb[i-1]}")
print("earliest_latest_body", times[0][1] if times else None, times[-1][1] if times else None)
# ruling times typically start lines like "- 17:32"
ruling = [t for t in times if re.match(r"- " + t[1], t[2].lstrip() if False else t[2]) or t[2].lstrip().startswith("- "+t[1])]
print("ruling_like", [(t[0],t[1]) for t in ruling])

# ---- reconcile sec05d ----
rbase = repo / r".tasks\review\EAAGP-003"
rcur = rbase / "sec-03-reconcile-2026-11-13.md"
rbak = rbase / "sec-03-reconcile-2026-11-13.md.bak-20261113-sec05d"
rb, rcb = rbak.read_bytes(), rcur.read_bytes()
print("\n=== RECONCILE sec05d ===")
print("bak", sha(rb), "size", len(rb), enc_info(rb))
print("cur", sha(rcb), "size", len(rcb), enc_info(rcb))
print("claimed_bak_117962AF_1811", sha(rb).startswith("117962AF") and sha(rb).endswith("1811"), sha(rb))
print("claimed_cur_7C544E30_73DF", sha(rcb).startswith("7C544E30") and sha(rcb).endswith("73DF"), sha(rcb))
print("prefix_ok", rcb.startswith(rb))
print("delta", len(rcb)-len(rb))
radded = rcb[len(rb):]
print("added enc", enc_info(radded))
rlb, rlc = lines_of(rb), lines_of(rcb)
print("lines", len(rlb), len(rlc), "range", f"L{len(rlb)+1}-L{len(rlc)}")
r4 = subprocess.run(["git","-c","core.autocrlf=false","diff","--no-index","--numstat","--",str(rbak),str(rcur)],
                    cwd=str(repo), capture_output=True)
print("numstat_recon", r4.stdout.decode("utf-8","replace").strip())
print("=== L358-end current reconcile ===")
for i,ln in enumerate(rlc[357:], start=358):
    print(f"{i}|{ln}")
print("L334 unchanged", rlb[333]==rlc[333] if len(rlb)>=334 else False)
(ev/"recon-added.md").write_bytes(radded)

# compare with 611a0b8 version of reconcile
relr = ".tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md"
r5 = subprocess.run(["git","-c","core.autocrlf=false","show","611a0b8:"+relr], cwd=str(repo), capture_output=True)
print("611a0b8 reconcile rc", r5.returncode, "size", len(r5.stdout), "sha", sha(r5.stdout) if r5.stdout else "empty")
if r5.stdout:
    print("611a0b8 recon == bak-sec05d", r5.stdout==rb)
    print("611a0b8 recon == cur", r5.stdout==rcb)
    print("611a0b8 recon enc", enc_info(r5.stdout))