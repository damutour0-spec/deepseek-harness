# -*- coding: utf-8 -*-
from pathlib import Path
import hashlib

qa = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-004-v2\qa\sec-f1-f3-resource-revocation-reverify-2026-11-13.md")
bak = Path(str(qa) + ".bak-20261113-qa-l3")
orig = bak.read_bytes()
assert hashlib.sha256(orig).hexdigest().upper() == "3BA64ABA5915F6DCDF9B4B804BC29B9B968718D4AFA0F2B7BA537218A8B858FF"
bq = chr(96)  # markdown backtick
note = f"""
## QA 更正注（2026-11-13）

> 只追加，不改上文。追加人：QA（Grok Bot 执行者），2026-11-13（UTC+8）。本条更正第 110 行（L3）「显式权限点的路径已经可用」的措辞，不改变本报告原 PASS 结论。

第 110 行原措辞不准确。显式权限点的判定逻辑在代码中存在，测试也可以注入：{bq}governance/src/sec-resource-revocation.ts:371{bq} 的 {bq}hasPermission{bq} 读取 {bq}auth.permissions{bq}，{bq}governance/src/gateway.ts:180{bq}、{bq}:185{bq} 在规则写入判定中同样读取该字段；测试注入见 {bq}governance/test/sec-resource-revocation.test.mjs:49-52{bq}、{bq}governance/test/gateway-rules-authz.test.mjs:130{bq}。但生产认证路径不填充 {bq}auth.permissions{bq}：

- {bq}AUTH_DISABLED{bq}：{bq}governance/src/index.ts:69{bq}（只填 {bq}userId{bq} / {bq}roles{bq}）
- 服务 mTLS：{bq}governance/src/index.ts:78{bq}（{bq}serviceId{bq} / {bq}serviceTenantId{bq} / {bq}fingerprint{bq}）
- 节点证书登记：{bq}governance/src/index.ts:81{bq}
- 已登记节点证书：{bq}governance/src/index.ts:84{bq}（{bq}nodeId{bq} / {bq}tenantId{bq} / {bq}fingerprint{bq}）
- 人员 Bearer/SSO：{bq}governance/src/index.ts:96-101{bq}（只填 {bq}userId{bq} / {bq}roles{bq} / {bq}tenantIds{bq} / {bq}defaultTenantId{bq}）

在接入权限点映射之前，生产路径仅按角色生效。本更正不改变原 F1–F3 PASS 结论。
"""
note = note.replace("\r\n", "\n").replace("\r", "\n")
if not note.startswith("\n"):
    note = "\n" + note
if not note.endswith("\n"):
    note = note + "\n"
# no BEL/tab/unexpected controls except newline
assert "\x07" not in note and "\x0c" not in note
append = note.encode("utf-8")
new = orig + append
qa.write_bytes(new)
written = qa.read_bytes()
assert written.startswith(orig), "PREFIX MISMATCH"
assert written[:len(orig)] == orig
assert not written.startswith(b"\xef\xbb\xbf")
assert b"\r\n" not in written
sha = hashlib.sha256(written).hexdigest().upper()
rec = Path(r"E:\work\deepseek harness\.tasks\review\EAAGP-003\evidence-qa-sec03-20261113\qa-l3-append-record.txt")
rec.write_text(
    "QA L3 append (rewritten after PowerShell backtick escape corruption; prefix restored from bak)\n"
    f"bak_sha=3BA64ABA5915F6DCDF9B4B804BC29B9B968718D4AFA0F2B7BA537218A8B858FF\n"
    f"before_size={len(orig)}\n"
    f"after_sha={sha}\n"
    f"after_size={len(written)}\n"
    f"prefix_ok=True\n"
    f"CRLF=0 LF={written.count(bchr) if False else written.count(10)}\n"
    f"ends_with_nl={written.endswith(bchrn) if False else written.endswith(b'''\n''')}\n"
    f"bel_in_append={b'\\x07' in append}\n".replace("\\\\x07","\\x07"),
    encoding="utf-8",
)
print("after_sha", sha, "size", len(written), "prefix_ok True")
print("---TAIL---")
print("\n".join(written.decode("utf-8").splitlines()[-22:]))
# verify no control chars in append except \\n
bad = [hex(c) for c in append if c < 32 and c != 10]
print("control_in_append_other_than_lf", bad)