# -*- coding: utf-8 -*-
from pathlib import Path
base = Path(r"E:\work\deepseek harness")
idx = (base/"governance/src/index.ts").read_text(encoding="utf-8").splitlines()
out = []
out.append(f"index.ts total lines={len(idx)}")
out.append("----- auth-related lines -----")
for i,l in enumerate(idx,1):
    if any(k in l for k in ("auth", "permission", "mTLS", "mtls", "cert", "AUTH_DISABLED", "req.auth", "fingerprint", "principal")):
        out.append(f"{i}:{l}")
out.append("\n----- L60-200 -----")
for i in range(60, min(200,len(idx))+1):
    out.append(f"{i}:{idx[i-1]}")
dest = base/r".tasks\review\EAAGP-003\evidence-qa-sec03-20261113\index-ts-auth-slice.txt"
dest.write_text("\n".join(out)+"\n", encoding="utf-8")
print("WROTE", dest, "lines", len(out))