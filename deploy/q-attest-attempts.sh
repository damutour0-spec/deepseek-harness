#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
RID='dshres.tenant-a.node.win.1.dsh.win.1'

echo '=== 治理面近 30 分钟是否有 attest/challenge 请求 ==='
echo "$PW" | sudo -S docker logs deploy-governance-1 --since 30m 2>&1 \
  | python3 -c "
import sys, json
hits=[]
for line in sys.stdin:
    line=line.strip()
    if not line.startswith('{'): continue
    try: d=json.loads(line)
    except Exception: continue
    if d.get('msg')=='incoming request':
        url=str(d.get('req',{}).get('url',''))
        if 'attest' in url: hits.append(url)
print('  命中请求数:', len(hits))
for u in hits[-5:]: print('   ', u)
" 2>/dev/null || echo '  (日志解析失败)'

echo '=== 同样看 attests 的响应状态（若有） ==='
echo "$PW" | sudo -S docker logs deploy-governance-1 --since 30m 2>&1 \
  | grep -o '"statusCode":[0-9]*' | sort | uniq -c | tail -5

echo '=== 节点最近心跳（判断是否刚重启） ==='
q "SELECT 'assignment='||id||' state='||state||' last_hb='||COALESCE(last_heartbeat::text,'-')||' drift='||COALESCE(drift::text,'-') FROM runtime_assignments WHERE runtime_instance_id='dsh.win.1'"
q "SELECT 'resource updated_at='||COALESCE(updated_at::text,'-')||' revision='||COALESCE(revision::text,'-') FROM flt_dsh_resource WHERE resource_id='$RID'"

echo '=== 复证记录全量（看是否新增） ==='
q "SELECT 'records='||count(1) FROM flt_resource_attestation WHERE resource_id='$RID'"
q "SELECT COALESCE(result,'-')||' | v'||COALESCE(attestation_version::text,'-')||' | '||COALESCE(created_at::text,'-') FROM flt_resource_attestation WHERE resource_id='$RID' ORDER BY created_at DESC LIMIT 4"
