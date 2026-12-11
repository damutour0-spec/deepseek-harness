# -*- coding: utf-8 -*-
from pathlib import Path
logdir = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\script-logs")
for p in sorted(logdir.glob("*")):
    text = p.read_text(encoding="utf-8", errors="replace")
    print(f"\n======== {p.name} size={len(text)} lines={text.count(chr(10))} ========")
    # print last 40 and any SUMMARY-like lines
    lines=text.splitlines()
    # key lines
    for i,l in enumerate(lines,1):
        if any(k in l for k in ("overall=", "PASS ", "FAIL ", "INFO", "P1=", "P2=", "EAAGP-", "SEC-19", "results=", "schema=", "C-0", "error", "Error", "Traceback", "usage:")):
            if "PASS AST-" in l or "PASS RBR-" in l: 
                continue
            print(f"  {i}:{l[:300]}")
    print("--- TAIL ---")
    for l in lines[-25:]:
        print("  "+l[:300])

# resolveCheckScope 248-293
gw=Path(r"E:\work\deepseek harness\governance\src\gateway.ts").read_text(encoding="utf-8").splitlines()
print("\n======= gateway.ts L248-314 =======")
for i in range(248, 315):
    print(f"{i}:{gw[i-1]}")

# matrix L55-65 L308-316 if not printed fully