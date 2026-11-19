from pathlib import Path
p = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\static-file-attrs.txt")
text = p.read_text(encoding="utf-8")
# print from sec-03-reconcile onwards until HEAD vs bak
start = text.find("FILE=.tasks\\review\\EAAGP-003\\sec-03-reconcile")
mid = text.find("=== git HEAD hashes")
num = text.find("=== NUMSTAT")
head = text.find("=== HEAD vs bak")
print("LEN", len(text), "start", start, "mid", mid, "num", num)
print("----- REMAINING FILE ATTRS -----")
print(text[start:mid])
print("----- NUMSTAT -----")
print(text[num:head])