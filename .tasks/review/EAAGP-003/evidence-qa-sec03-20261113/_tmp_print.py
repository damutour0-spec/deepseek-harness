import pathlib
p = pathlib.Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\static-file-attrs.txt")
data = p.read_text(encoding="utf-8")
print(data)