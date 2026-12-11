from pathlib import Path
def show(path, a, b):
    lines = Path(path).read_text(encoding="utf-8").splitlines()
    print(f"\n===== {path} L{a}-{b} (file has {len(lines)} lines) =====")
    for i in range(a, min(b, len(lines))+1):
        print(f"{i}:{lines[i-1]}")
base = r"E:\work\deepseek harness"
show(base + r"\governance\src\index.ts", 1, 200)
show(base + r"\governance\src\gateway.ts", 60, 220)