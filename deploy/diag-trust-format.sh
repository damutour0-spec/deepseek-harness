#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
echo "$PW" | sudo -S python3 - "$ENVF" <<'PY'
import sys, json, hashlib
path = sys.argv[1]
lines = open(path, encoding='utf-8').read().splitlines('\n')
print('total_lines=', len(lines))
for i, line in enumerate(lines, 1):
    for key in ('RELEASE_TRUSTED_PUBLIC_KEYS', 'RELEASE_SIGNING_PUBLIC_KEY', 'RELEASE_SIGNING_PRIVATE_KEY'):
        if line.startswith(key + '='):
            value = line.split('=', 1)[1]
            print(f'--- L{i} {key}: len={len(value)} has_literal_backslash_n={"\\\\n" in value} has_real_newline={"\\n" in value}')
            print('    repr_head=', repr(value[:60]))
            if key != 'RELEASE_SIGNING_PRIVATE_KEY':
                print('    repr_tail=', repr(value[-40:]))
print('--- 容器 env 中签名公钥的实际 keyId 计算 ---')
PY
echo "$PW" | sudo -S docker exec deploy-governance-1 node -e '
const { createHash } = require("crypto");
const raw = process.env.RELEASE_SIGNING_PUBLIC_KEY ?? "";
const unescaped = raw.replace(/\\n/g, "\n");
const trimmed = unescaped.trim();
for (const [label, value] of [["raw", raw], ["unescaped-trimmed", trimmed]]) {
  console.log("  " + label + " -> key." + createHash("sha256").update(value).digest("hex").slice(0,16));
}
' 2>/dev/null | tr -d '\r'
echo '--- .env.prod 中签名公钥按文件内容计算 ---'
echo "$PW" | sudo -S python3 - "$ENVF" <<'PY'
import sys, hashlib
path = sys.argv[1]
for line in open(path, encoding='utf-8').read().splitlines('\n'):
    if line.startswith('RELEASE_SIGNING_PUBLIC_KEY='):
        value = line.split('=', 1)[1]
        unescaped = value.replace('\\n', '\n').strip()
        print('  keyId=key.' + hashlib.sha256(unescaped.encode()).hexdigest()[:16])
PY
