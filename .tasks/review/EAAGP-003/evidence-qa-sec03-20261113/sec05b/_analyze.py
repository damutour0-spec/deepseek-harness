# -*- coding: utf-8 -*-
from pathlib import Path
import hashlib, re, os, json, subprocess

repo = Path(r"E:\work\deepseek harness")
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\sec05b")
base = repo / r".tasks\review\EAAGP-003"
cur = base / "sec-03-reconcile-2026-11-13.md"
bak = base / "sec-03-reconcile-2026-11-13.md.bak-20261113-sec05b"
out = ev / "static-analysis.txt"

def sha(p):
    b = Path(p).read_bytes()
    return hashlib.sha256(b).hexdigest().upper(), b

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
    return dict(bom=bom, crlf=crlf, lf=lf, cr=cr, utf8=utf8, fffd=fffd, size=len(b), lines=(b.count(b"\n")+ (0 if b.endswith(b"\n") or len(b)==0 else 1)))

lines = []
def P(*a):
    lines.append(" ".join(str(x) for x in a))

sha_cur, b_cur = sha(cur)
sha_bak, b_bak = sha(bak)
P("=== FILE HASHES ===")
P("bak path", bak)
P("bak sha", sha_bak, "size", len(b_bak))
P("cur path", cur)
P("cur sha", sha_cur, "size", len(b_cur))
P("claimed bak 6CAE15AAEC55B5225F8973D554C8EBD0724249B60AD2E6D3182F241FD749258A")
P("claimed cur 29E615BE...9B80")
P("bak_match_claimed", sha_bak == "6CAE15AAEC55B5225F8973D554C8EBD0724249B60AD2E6D3182F241FD749258A")
P("prefix_ok", b_cur.startswith(b_bak))
P("delta_bytes", len(b_cur)-len(b_bak))
P("bak enc", enc_info(b_bak))
P("cur enc", enc_info(b_cur))

# decode texts
t_bak = b_bak.decode("utf-8")
t_cur = b_cur.decode("utf-8")
# line counts: if ends with newline, split gives trailing empty
lb = t_bak.split("\n")
lc = t_cur.split("\n")
if lb and lb[-1]=="": lb=lb[:-1]
if lc and lc[-1]=="": lc=lc[:-1]
P("bak_lines", len(lb), "cur_lines", len(lc), "added", len(lc)-len(lb))
# first differing line
first_diff = None
for i,(a,c) in enumerate(zip(lb, lc), start=1):
    if a!=c:
        first_diff=i
        break
else:
    if len(lc)!=len(lb):
        first_diff = len(lb)+1
P("first_diff_line", first_diff)
if first_diff and first_diff==len(lb)+1:
    P("strict_append_line_start", first_diff)
    added = lc[len(lb):]
    P("added_line_range", f"L{len(lb)+1}-L{len(lc)}")
    P("added_count", len(added))

# encoding of added part only
added_bytes = b_cur[len(b_bak):]
P("added_bytes enc", enc_info(added_bytes))
# check bak ends with newline so append is clean
P("bak_endswith_LF", b_bak.endswith(b"\n"), "bak_endswith_CRLF", b_bak.endswith(b"\r\n"))

# write added section to file
(ev/"sec05b-added.md").write_bytes(added_bytes)

# numstat via git
cmd = ["git","-c","core.autocrlf=false","diff","--no-index","--numstat","--",str(bak),str(cur)]
r = subprocess.run(cmd, cwd=str(repo), capture_output=True)
# git diff --no-index returns 1 when different
P("numstat_stdout", r.stdout.decode("utf-8","replace").strip())
P("numstat_stderr", r.stderr.decode("utf-8","replace").strip())
P("numstat_rc", r.returncode)

# also --stat
r2 = subprocess.run(["git","-c","core.autocrlf=false","diff","--no-index","--stat","--",str(bak),str(cur)], cwd=str(repo), capture_output=True)
P("stat", r2.stdout.decode("utf-8","replace").strip())

out.write_text("\n".join(lines)+"\n", encoding="utf-8")
print("\n".join(lines))