#!/bin/bash
# 为服务器生成 DELIV 会话签名密钥并写入 .env.prod（幂等：已存在则跳过）
set -eu
ENVF=/opt/eaagp/deploy/.env.prod

if grep -q '^DELIV_SESSION_MANIFEST_PRIVATE_KEY=' "$ENVF" 2>/dev/null; then
  echo "DELIV keys 已存在，跳过"
  exit 0
fi

docker exec deploy-governance-1 node -e '
const { generateKeyPairSync } = require("crypto");
const gen = (prefix) => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const priv = privateKey.export({ format: "pem", type: "pkcs8" }).toString();
  const pub = publicKey.export({ format: "pem", type: "spki" }).toString();
  return { priv, pub, keyId: prefix + "." + Date.now().toString(36) };
};
const s = gen("deliv.session");
const l = gen("deliv.lease");
const out = {
  DELIV_SESSION_MANIFEST_PRIVATE_KEY: JSON.stringify(s.priv),
  DELIV_SESSION_MANIFEST_PUBLIC_KEY: JSON.stringify(s.pub),
  DELIV_SESSION_MANIFEST_KEY_ID: s.keyId,
  DELIV_SESSION_LEASE_PRIVATE_KEY: JSON.stringify(l.priv),
  DELIV_SESSION_LEASE_PUBLIC_KEY: JSON.stringify(l.pub),
  DELIV_SESSION_LEASE_KEY_ID: l.keyId,
  SESSION_PROTOCOL_ENABLED: "true",
};
for (const [k, v] of Object.entries(out)) console.log(k + "=" + v);
' 2>/dev/null | tee /tmp/deliv-keys.env >/dev/null

cp "$ENVF" "$ENVF.bak-deliv-$(date +%Y%m%d%H%M%S)"
cat /tmp/deliv-keys.env >> "$ENVF"
echo "已追加 DELIV 配置到 .env.prod"
grep -c '^DELIV_' "$ENVF"
