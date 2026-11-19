#!/bin/bash
# 更新治理侧 flt_dsh_resource 节点公钥为节点真实身份公钥
# 注意：sudo -S 需要 stdin 传密码，因此 SQL 必须用 psql -c 传入（不能让 stdin 被文件占用）
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
RID='dshres.tenant-a.node.win.1.dsh.win.1'
KID='key.52c834644296c1ff'

SQL=$(cat <<'SQL'
UPDATE flt_dsh_resource
   SET node_key_id = 'key.52c834644296c1ff',
       node_public_key = $pem$-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEANCRkuIsu/e0eNWtLfHTR4HtwDVZtfkLNkExXjolfEbQ=
-----END PUBLIC KEY-----$pem$,
       updated_at = now()
 WHERE resource_id = 'dshres.tenant-a.node.win.1.dsh.win.1'
SQL
)

echo "$PW" | sudo -S docker exec -i deploy-postgres-1 \
  psql -U mfg -d mfg_governance -v ON_ERROR_STOP=1 -c "$SQL"

echo '=== 更新后 ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT resource_id||' | '||node_key_id||' | len='||length(node_public_key) FROM flt_dsh_resource WHERE resource_id='$RID'" 2>/dev/null

echo '=== 由库内 PEM 复算 keyId（应等于 '$KID'） ==='
echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A \
  -c "SELECT node_public_key FROM flt_dsh_resource WHERE resource_id='$RID'" 2>/dev/null > /tmp/pk2.txt
python3 - <<'PY'
import hashlib
pem = open('/tmp/pk2.txt', encoding='utf-8').read().strip()
print('computed=key.' + hashlib.sha256(pem.encode('utf-8')).hexdigest()[:16])
PY
