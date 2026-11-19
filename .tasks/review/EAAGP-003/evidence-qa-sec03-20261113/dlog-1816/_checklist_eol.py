# -*- coding: utf-8 -*-
from pathlib import Path
import hashlib, subprocess

repo = Path(r"E:\work\deepseek harness")
rel = ".tasks/review/EAAGP-003/human-decision-checklist.md"
p = repo / rel
wt = p.read_bytes()
hs = subprocess.run(["git","-c","core.autocrlf=false","show","HEAD:"+rel], cwd=str(repo), capture_output=True)
blob = hs.stdout
print("WT", hashlib.sha256(wt).hexdigest().upper(), "size", len(wt), "crlf", wt.count(b"\r\n"), "lf_only", wt.count(b"\n")-wt.count(b"\r\n"), "cr", wt.count(b"\r")-wt.count(b"\r\n"))
print("BLOB", hashlib.sha256(blob).hexdigest().upper(), "size", len(blob), "crlf", blob.count(b"\r\n"), "lf_only", blob.count(b"\n")-blob.count(b"\r\n"), "cr", blob.count(b"\r")-blob.count(b"\r\n"))
print("equal", wt==blob)
# git diff
d = subprocess.run(["git","-c","core.autocrlf=false","diff","--","HEAD", "--", rel], cwd=str(repo), capture_output=True)
print("diff_bytes", len(d.stdout), "rc", d.returncode)
print("diff_head", d.stdout[:200])
# hash-object
h1 = subprocess.run(["git","-c","core.autocrlf=false","hash-object","--",str(p)], cwd=str(repo), capture_output=True)
h2 = subprocess.run(["git","-c","core.autocrlf=false","rev-parse","HEAD:"+rel], cwd=str(repo), capture_output=True)
print("hash-object WT", h1.stdout.decode().strip())
print("rev-parse HEAD", h2.stdout.decode().strip())
# index
ls = subprocess.run(["git","-c","core.autocrlf=false","ls-files","-v","--",rel], cwd=str(repo), capture_output=True)
print("ls-files", ls.stdout.decode())
# compare with autocrlf true show?
# numstat no-index HEAD blob file vs WT
# write blob to ev and numstat
ev = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\dlog-1816")
(ev/"checklist-HEAD.bin").write_bytes(blob)
ns = subprocess.run(["git","-c","core.autocrlf=false","diff","--no-index","--numstat","--",str(ev/"checklist-HEAD.bin"),str(p)], cwd=str(repo), capture_output=True)
print("numstat HEAD-blob vs WT", ns.stdout.decode("utf-8","replace").strip())
# if only EOL, check after normalizing
def norm(b):
    return b.replace(b"\r\n", b"\n").replace(b"\r", b"\n")
print("equal after LF-norm", norm(wt)==norm(blob))
if norm(wt)!=norm(blob):
    # first line diff
    wtl = wt.decode("utf-8","replace").replace("\r\n","\n").split("\n")
    bl = blob.decode("utf-8","replace").replace("\r\n","\n").split("\n")
    if wtl and wtl[-1]=="": wtl=wtl[:-1]
    if bl and bl[-1]=="": bl=bl[:-1]
    print("lines WT", len(wtl), "HEAD", len(bl))
    for i,(a,b) in enumerate(zip(wtl,bl),1):
        if a!=b:
            print("first text diff L", i)
            print(" WT ", repr(a[:200]))
            print(" HEAD", repr(b[:200]))
            break
    else:
        print("prefix equal, length", len(wtl), len(bl))
        if len(wtl)>len(bl):
            print("WT extra from", len(bl)+1, wtl[len(bl):len(bl)+5])
        else:
            print("HEAD extra from", len(wtl)+1, bl[len(wtl):len(wtl)+5])