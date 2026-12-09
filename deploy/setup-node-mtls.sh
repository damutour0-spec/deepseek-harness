#!/bin/bash
# EAAGP 节点 mTLS 证书生成（平台 CA）+ 分发包
set -eu
CERT_DIR=/etc/caddy/certs
OUT=/opt/eaagp/secrets/mtls
mkdir -p "$OUT"
cd "$OUT"

# 1. 平台 CA（若已存在则复用）
if [ ! -f eaagp-ca.key ]; then
  openssl genrsa -out eaagp-ca.key 4096
  openssl req -x509 -new -nodes -key eaagp-ca.key -sha256 -days 3650 \
    -subj "/CN=EAAGP Platform CA/O=EAAGP" -out eaagp-ca.pem
fi

# 2. 节点客户端证书（node.win.1）
openssl genrsa -out node.win.1.key 2048
openssl req -new -key node.win.1.key -subj "/CN=node.win.1/O=EAAGP-Node" -out node.win.1.csr
cat > node.win.1.ext <<EOF
basicConstraints=CA:FALSE
keyUsage=digitalSignature,keyEncipherment
extendedKeyUsage=clientAuth
subjectAltName=DNS:node.win.1,IP:0.0.0.0
EOF
openssl x509 -req -in node.win.1.csr -CA eaagp-ca.pem -CAkey eaagp-ca.key -CAcreateserial \
  -days 3650 -sha256 -extfile node.win.1.ext -out node.win.1.pem

# 3. 权限 + 校验
chmod 600 eaagp-ca.key node.win.1.key
openssl verify -CAfile eaagp-ca.pem node.win.1.pem

# 4. 分发包（zIP）
rm -f node-win.1-mtls.zip
zip -q node-win.1-mtls.zip node.win.1.pem node.win.1.key eaagp-ca.pem
ls -la
echo "=== 证书指纹（供 SERVICE_PRINCIPALS 用，可选）==="
openssl x509 -in node.win.1.pem -noout -fingerprint -sha256
