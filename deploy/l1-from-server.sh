#!/bin/bash
# E3-7 L1 取证（服务器侧）：以节点 mTLS 身份下载 ARTIFACT 内容，与 Manifest digest 比对
# 私钥仅临时落盘用于本次验证，脚本结束即删除。
set -u
PW="${EAAGP_SUDO_PW:?}"
SID="${1:-ses.1795404817728.8f50b204}"
REF="${2:-skill.e37.01}"
EXPECT="${3:-sha256:a2b04f6287ebb607077faf9ae375f136fe4b71c8126fbe1ce4724e67132f0976}"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
tar -xzf /tmp/node-win.1-mtls.tar.gz -C "$WORK"
chmod 600 "$WORK/node.win.1.key"

URL="https://eaagp.lcetron.com:4433/api/v1/market/sessions/$SID/entries/$REF/content"
echo "URL=$URL"
curl -sS --cert "$WORK/node.win.1.pem" --key "$WORK/node.win.1.key" --cacert "$WORK/server-ca.pem" \
  -D "$WORK/headers.txt" -o "$WORK/content.bin" -w 'HTTP=%{http_code}\n' "$URL"

echo '--- 响应头 ---'
grep -iE 'HTTP/|content-type|content-length|x-eaagp|cache-control' "$WORK/headers.txt" || true

if [ -s "$WORK/content.bin" ]; then
  SIZE=$(wc -c < "$WORK/content.bin")
  ACTUAL="sha256:$(sha256sum "$WORK/content.bin" | awk '{print $1}')"
  echo "bytes=$SIZE"
  echo "actual=$ACTUAL"
  echo "expect=$EXPECT"
  if [ "$ACTUAL" = "$EXPECT" ]; then echo 'L1_RESULT=MATCH'; else echo 'L1_RESULT=MISMATCH'; fi
  echo '--- 前 160 字节 ---'
  head -c 160 "$WORK/content.bin"; echo
else
  echo 'L1_RESULT=NO_BODY'
  cat "$WORK/headers.txt" | head -5
fi
