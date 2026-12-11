# -*- coding: utf-8 -*-
from pathlib import Path
from datetime import datetime
import hashlib, os

ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113")
gov = Path(r"E:\work\deepseek harness\governance")

tap = ev/"gov-full-serial.tap.log"
b = tap.read_bytes()
print("tap_sha", hashlib.sha256(b).hexdigest().upper())
print("tap_bom", b.startswith(b"\xef\xbb\xbf"), "utf16", b.startswith(b"\xff\xfe") or b.startswith(b"\xfe\xff"))
print("tap_crlf", b.count(b"\r\n"), "lf_only", b.count(b"\n")-b.count(b"\r\n"))
text = b.decode("utf-8")
# extract summary
for ln in text.splitlines():
    if ln.startswith(("# tests ","# pass ","# fail ","# duration","# cancelled","# skipped","1..")):
        print("SUM", ln)

err = ev/"gov-full-serial.stderr.log"
print("stderr_size", err.stat().st_size if err.exists() else "missing")

# pgdata created during 18:03:00-18:10:00
print("\n======= pgdata mtimes >= 18:03 =======")
mine=[]
others_recent=[]
for p in gov.glob(".pgdata-test-*"):
    if not p.is_dir():
        continue
    m = datetime.fromtimestamp(p.stat().st_mtime)
    c = datetime.fromtimestamp(p.stat().st_ctime)
    rec = f"{p.name} ctime={c.strftime('%H:%M:%S')} mtime={m.strftime('%H:%M:%S')}"
    if c >= datetime(2026,11,13,18,3,0) or m >= datetime(2026,11,13,18,3,0):
        mine.append((p, rec))
        print("NEW/RECENT", rec)
print("recent_count", len(mine))

# tsc log
tsc = ev/"tsc-noemit.log"
print("\nTSC", tsc.read_text(encoding="utf-8", errors="replace")[:500] if tsc.exists() else "missing")

# confirm no leftover postgres
print("done listing")