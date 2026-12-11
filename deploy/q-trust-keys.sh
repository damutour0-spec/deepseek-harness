#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
CT=deploy-governance-1
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== 新 manifest 的签名 key ==='
q "SELECT id||' | keyId='||COALESCE(signing_key_id,'-')||' | status='||status||' | has_sig='||(CASE WHEN signature IS NULL THEN 'no' ELSE 'yes' END) FROM release_manifest WHERE release_id='rel.e3.7.001' ORDER BY created_at DESC LIMIT 2"
echo '=== 治理面信任相关环境变量（只显示名字与是否存在） ==='
echo "$PW" | sudo -S docker exec $CT sh -c 'env | grep -iE "trusted|signing" | sed -E "s/=(.*)/=<set len=\${#_}>/" | sort' 2>/dev/null | tr -d '\r'
echo '=== 信任库文件（容器内） ==='
echo "$PW" | sudo -S docker exec $CT sh -c 'ls -la /app/*trusted* /app/config/*trusted* 2>/dev/null; echo ---; for f in /app/release-trusted-public-keys.json /app/config/release-trusted-public-keys.json; do [ -f "$f" ] && echo "FOUND $f" && head -c 400 "$f"; done' 2>/dev/null | tr -d '\r'
echo '=== 治理面当前发布签名公钥 ==='
curl -sk https://eaagp.lcetron.com:4433/api/v1/release-signing-keys | head -c 300; echo
