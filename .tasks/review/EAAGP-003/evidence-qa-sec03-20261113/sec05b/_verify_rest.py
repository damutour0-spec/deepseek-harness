# -*- coding: utf-8 -*-
from pathlib import Path
import hashlib, re, json, subprocess

repo = Path(r"E:\work\deepseek harness")
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\sec05b")
base = repo / r".tasks\review\EAAGP-003"
cur = base / "sec-03-reconcile-2026-11-13.md"
bak_b = base / "sec-03-reconcile-2026-11-13.md.bak-20261113-sec05b"
bak_c = base / "sec-03-reconcile-2026-11-13.md.bak-20261113-sec05c"

def sha(p):
    b = Path(p).read_bytes()
    return hashlib.sha256(b).hexdigest().upper(), b

def enc_info(b):
    bom = b.startswith(b"\xef\xbb\xbf")
    crlf = b.count(b"\r\n")
    lf = b.count(b"\n") - crlf
    cr = b.count(b"\r") - crlf
    try:
        t = b.decode("utf-8"); utf8=True; fffd="\ufffd" in t
    except UnicodeDecodeError:
        t=None; utf8=False; fffd=None
    return dict(bom=bom, crlf=crlf, lf=lf, cr=cr, utf8=utf8, fffd=fffd, size=len(b))

def lines_of(b):
    t=b.decode("utf-8")
    ls=t.split("\n")
    if ls and ls[-1]=="": ls=ls[:-1]
    return ls

hb, bb = sha(bak_b)
hc, bc = sha(bak_c)
hcur, bcur = sha(cur)
print("=== CHAIN HASHES ===")
print("sec05b", hb, "size", len(bb), "enc", enc_info(bb))
print("sec05c", hc, "size", len(bc), "enc", enc_info(bc))
print("current", hcur, "size", len(bcur), "enc", enc_info(bcur))
print("claimed sec05b", "6CAE15AAEC55B5225F8973D554C8EBD0724249B60AD2E6D3182F241FD749258A", hb=="6CAE15AAEC55B5225F8973D554C8EBD0724249B60AD2E6D3182F241FD749258A")
print("claimed sec05c", "29E615BECBC2B50C4AC95EA1D5637FF8232E26717DB3FFA1274B998646D49B80", hc=="29E615BECBC2B50C4AC95EA1D5637FF8232E26717DB3FFA1274B998646D49B80")
# current claimed 117962AF...1811
print("current starts 117962AF ends 1811", hcur.startswith("117962AF") and hcur.endswith("1811"), hcur)

print("prefix sec05b in sec05c", bc.startswith(bb))
print("prefix sec05c in current", bcur.startswith(bc))
print("prefix sec05b in current", bcur.startswith(bb))

lb, lc, lcur = lines_of(bb), lines_of(bc), lines_of(bcur)
print("lines", len(lb), len(lc), len(lcur))
print("sec05c added range", f"L{len(lb)+1}-L{len(lc)}", "count", len(lc)-len(lb))
print("current added range", f"L{len(lc)+1}-L{len(lcur)}", "count", len(lcur)-len(lc))

# confirm first 317 of all equal, 318-357 of c and cur equal
print("L1-317 identical across 3", lb==lc[:317]==lcur[:317])
print("L318-357 sec05c==current", lc[317:]==lcur[317:357])

# L334 still present in current?
print("\n=== L334 in bak-sec05c and current ===")
print("sec05c L334:", lc[333] if len(lc)>=334 else "MISSING")
print("current L334:", lcur[333] if len(lcur)>=334 else "MISSING")
print("L334 unchanged", lc[333]==lcur[333] if len(lc)>=334 and len(lcur)>=334 else False)

# numstat
for a,b,label in [(bak_b,bak_c,"b->c"), (bak_c,cur,"c->cur"), (bak_b,cur,"b->cur")]:
    r = subprocess.run(["git","-c","core.autocrlf=false","diff","--no-index","--numstat","--",str(a),str(b)],
                       cwd=str(repo), capture_output=True)
    print(label, r.stdout.decode("utf-8","replace").strip(), "rc", r.returncode)

# write added sections
(ev/"sec05c-added.md").write_bytes(bcur[len(bc):])
# also refresh sec13 added from b->c (already have from earlier current which is now bak_c)
(ev/"sec05b-added.md").write_bytes(bc[len(bb):])

print("\n======= CURRENT L318-END =======")
for i, ln in enumerate(lcur[317:], start=318):
    print(f"{i}|{ln}")

# save
ev.joinpath("chain-hashes.txt").write_text(
    f"sec05b {hb}\nsec05c {hc}\ncurrent {hcur}\n"
    f"prefix_b_in_c {bc.startswith(bb)}\nprefix_c_in_cur {bcur.startswith(bc)}\n",
    encoding="utf-8")