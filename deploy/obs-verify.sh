#!/bin/bash
# OBS 真机验证：v51 迁移 + 两个只读端点 + 隔离/只读 约束
set -u
PW="${EAAGP_SUDO_PW:?}"
ENVF=/opt/eaagp/deploy/.env.prod
BASE=https://eaagp.lcetron.com:4433
CT=deploy-governance-1
WORK=$(mktemp -d); trap 'rm -rf "$WORK"' EXIT
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
JWT=$(echo "$PW" | sudo -S grep '^JWT_SECRET=' "$ENVF" 2>/dev/null | cut -d= -f2- | tr -d '\r')
TOKEN=$(echo "$PW" | sudo -S docker exec -e JWT_SECRET="$JWT" $CT node -e '
const { createHmac } = require("crypto");
const now = Math.floor(Date.now()/1000);
const p = { sub: "00002018", iat: now, nbf: now, exp: now+1800, iss: "mfg-governance", aud: "mfg-console" };
const b = Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256", process.env.JWT_SECRET).update(b).digest("base64url"));' 2>/dev/null | tr -d '\r')
tar -xzf /tmp/node-win.1-mtls.tar.gz -C "$WORK" 2>/dev/null && chmod 600 "$WORK/node.win.1.key" 2>/dev/null
NC="--cert $WORK/node.win.1.pem --key $WORK/node.win.1.key --cacert $WORK/server-ca.pem"

echo '=== 1) v51 迁移校验 ==='
q "SELECT 'runtime_cols='||COALESCE(string_agg(column_name||':'||data_type, ', ' ORDER BY column_name),'(missing)') FROM information_schema.columns WHERE table_name='task_run' AND column_name LIKE 'runtime_%'"
q "SELECT 'idx='||COALESCE(string_agg(indexname,','),'(missing)') FROM pg_indexes WHERE tablename='task_run' AND indexname='idx_task_run_session_created'"
echo '--- 启动日志迁移行 ---'
echo "$PW" | sudo -S docker logs --tail 80 deploy-governance-1 2>&1 | grep -iE "migrate|v51" | tail -4

echo '=== 2) 只读快照（调用前后对比）==='
SNAP1=$(q "SELECT md5(string_agg(session_id||status||COALESCE(updated_at::text,''), '|' ORDER BY session_id)) FROM market_session")
echo "  sessions_hash=$SNAP1"

echo '=== 3) 无 token → 期望 401 ==='
curl -sk -o "$WORK/noauth.json" -w '  status=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions"
head -c 200 "$WORK/noauth.json"; echo

echo '=== 4) 列表（tenant-a 管理员）==='
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/list.json" -w '  status=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions?limit=5"
python3 - "$WORK/list.json" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
items=d.get('items', d.get('sessions', []))
print(f"  count={len(items)} nextCursor={d.get('nextCursor')}")
for it in items[:3]:
    print("   -", it.get('sessionId'), it.get('status'), "role=", (it.get('role') or {}).get('roleId'), "release=", (it.get('release') or {}).get('releaseId'), "node=", (it.get('node') or {}).get('nodeId'), "taskCount=", it.get('taskCount'))
PY

echo '=== 5) 详情（取列表首个会话）==='
SID=$(python3 -c "import json;d=json.load(open('$WORK/list.json'));items=d.get('items') or d.get('sessions') or [];print(items[0]['sessionId'] if items else '')" 2>/dev/null)
echo "  session=$SID"
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/detail.json" -w '  status=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions/$SID"
python3 - "$WORK/detail.json" <<'PY'
import json,sys
d=json.load(open(sys.argv[1]))
print("  top_keys=", sorted(d.keys()))
for k in ['role','release','manifest','authorization','node','skillLoad','runtimeSession','tasks','lifecycle','traceability','missing']:
    v=d.get(k)
    if isinstance(v,(list,dict)):
        print(f"  {k}: {'list['+str(len(v))+']' if isinstance(v,list) else 'obj'} keys={list(v)[:6] if isinstance(v,dict) else ''}")
    else:
        print(f"  {k}: {v}")
man=d.get('manifest') or {}
print("  manifest.digest=", man.get('digest') or man.get('contentDigest'))
print("  missing=", d.get('missing'))
PY

echo '=== 6) 跨租户：tenant-a 用户访问 tenant-b → 期望 403 ==='
curl -sk -H "Authorization: Bearer $TOKEN" -o "$WORK/cross.json" -w '  status=%{http_code}\n' "$BASE/api/v1/tenants/tenant-b/sessions"
head -c 200 "$WORK/cross.json"; echo

echo '=== 7) 节点身份访问 → 期望 403 HUMAN_ONLY ==='
curl -sk $NC -o "$WORK/node.json" -w '  status=%{http_code}\n' "$BASE/api/v1/tenants/tenant-a/sessions"
head -c 160 "$WORK/node.json"; echo

echo '=== 8) 只读复核 ==='
SNAP2=$(q "SELECT md5(string_agg(session_id||status||COALESCE(updated_at::text,''), '|' ORDER BY session_id)) FROM market_session")
echo "  before=$SNAP1"
echo "  after =$SNAP2"
[ "$SNAP1" = "$SNAP2" ] && echo '  READONLY_RESULT=UNCHANGED' || echo '  READONLY_RESULT=CHANGED'
echo 'OBS_VERIFY_DONE'
