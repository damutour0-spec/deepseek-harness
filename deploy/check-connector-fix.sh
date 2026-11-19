#!/bin/bash
echo "=== 服务器 connector-studio.ts 中 draft_id 次数 ==="
grep -c 'draft_id' /opt/eaagp/governance/src/connector-studio.ts
echo "=== 关键行 ==="
grep -n 'draft_id\|draftId' /opt/eaagp/governance/src/connector-studio.ts | head -10
echo "=== DB connector 最近 3 条 ==="
echo "$EAAGP_SUDO_PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -c "SELECT id, draft_id, name FROM connector ORDER BY updated_at DESC LIMIT 3" 2>&1 | tail -8
echo "=== 容器内 dist 是否含 draft_id ==="
docker exec deploy-governance-1 sh -c "grep -c draft_id /app/dist/connector-studio.js 2>/dev/null || grep -rc draft_id /app/dist 2>/dev/null | head -2" 2>&1 | head -3
