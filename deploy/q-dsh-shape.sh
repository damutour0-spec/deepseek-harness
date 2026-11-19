#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?set EAAGP_SUDO_PW before running}"
run() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null; }
echo '=== 主键列 ==='
run "SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey) WHERE i.indrelid='flt_dsh_resource'::regclass AND i.indisprimary"
echo '=== 现有 PEM 存储形态 ==='
run "SELECT COALESCE(node_key_id,'(null)')||' | len='||COALESCE(length(node_public_key),0)||' | real_newlines='||COALESCE((length(node_public_key)-length(replace(node_public_key,chr(10),''))),0)||' | literal_bslash_n='||COALESCE((length(node_public_key)-length(replace(node_public_key,'\\n','')))/2,0) FROM flt_dsh_resource"
echo '=== 该行 node_public_key 前 60 字符 ==='
run "SELECT substring(node_public_key from 1 for 60) FROM flt_dsh_resource"
