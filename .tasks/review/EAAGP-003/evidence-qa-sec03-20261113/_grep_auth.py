# -*- coding: utf-8 -*-
"""Scan governance/src (and test) for auth.permissions fills. Do not modify anything."""
from pathlib import Path
import re
src = Path(r"E:\work\deepseek harness\governance")
out = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\grep-auth-permissions.txt")
buf = []
# all ts/js/mjs except bak and node_modules
files = []
for p in src.rglob("*"):
    if not p.is_file():
        continue
    if "node_modules" in p.parts or ".pgdata" in str(p):
        continue
    if p.suffix.lower() not in {".ts", ".js", ".mjs", ".cjs", ".mts"}:
        continue
    files.append(p)

patterns = [
    re.compile(r"auth\.permissions"),
    re.compile(r"permissions\s*:"),
    re.compile(r"req\.auth\s*="),
    re.compile(r"\.auth\s*="),
    re.compile(r"permissions\s*="),
]
for p in sorted(files):
    rel = p.relative_to(src)
    is_bak = ".bak" in p.name
    text = p.read_text(encoding="utf-8", errors="replace")
    for i, line in enumerate(text.splitlines(), 1):
        if any(rx.search(line) for rx in patterns):
            tag = "BAK" if is_bak else ("TEST" if "test" in p.parts or p.suffix==".mjs" and "test" in str(rel) else "SRC")
            # refine
            srel = str(rel).replace("\\","/")
            if is_bak:
                tag = "BAK"
            elif srel.startswith("test/") or "/test/" in srel:
                tag = "TEST"
            elif srel.startswith("src/"):
                tag = "SRC"
            else:
                tag = "OTHER"
            buf.append(f"{tag}\t{srel}:{i}:{line}")

out.write_text("\n".join(buf)+"\n", encoding="utf-8")
print(f"WROTE {out} matches={len(buf)} files_scanned={len(files)}")
# print non-bak
for line in buf:
    if not line.startswith("BAK"):
        print(line)