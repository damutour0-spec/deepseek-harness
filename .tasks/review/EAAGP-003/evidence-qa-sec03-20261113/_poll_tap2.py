from pathlib import Path
p=Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\gov-full-serial.tap.log")
if not p.exists():
    print("NO STDOUT")
else:
    b=p.read_bytes()
    if b.startswith(b"\xff\xfe") or b.startswith(b"\xfe\xff"):
        text=b.decode("utf-16"); enc="utf-16"
    else:
        text=b.decode("utf-8", errors="replace"); enc="utf-8"
    lines=text.splitlines()
    ok=sum(1 for ln in lines if ln.startswith("ok ") and " # " not in ln.split(" - ")[0])
    # count TAP result lines more carefully
    ok=sum(1 for ln in lines if ln.startswith("ok "))
    notok=sum(1 for ln in lines if ln.startswith("not ok "))
    print(f"enc={enc} bytes={len(b)} lines={len(lines)} ok={ok} not_ok={notok}")
    for ln in lines[-15:]:
        print(ln[:220])
err=Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\gov-full-serial.stderr.log")
if err.exists() and err.stat().st_size:
    eb=err.read_bytes()
    print("STDERR", len(eb))
    print(eb[:500].decode("utf-8","replace"))