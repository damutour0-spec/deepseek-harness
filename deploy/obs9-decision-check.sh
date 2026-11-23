#!/bin/bash
set -u
PW="${EAAGP_SUDO_PW:?}"
q() { echo "$PW" | sudo -S docker exec -i deploy-postgres-1 psql -U mfg -d mfg_governance -t -A -c "$1" 2>/dev/null | tr -d '\r'; }
echo '=== authorization_decisions 总量 ==='
q "SELECT count(1) FROM authorization_decisions"
echo '=== 最近 5 条（用 decided_at）==='
q "SELECT to_char(decided_at,'HH24:MI:SS')||' | '||action||' | '||COALESCE(decision::text,'-')||' | '||COALESCE(reason,'-')||' | '||left(COALESCE(environment::text,'-'),120) FROM authorization_decisions ORDER BY decided_at DESC LIMIT 5"
echo '=== 最近 24h 内 mkt.session.read 决策 ==='
q "SELECT count(1)||' rows; '||COALESCE(string_agg(DISTINCT COALESCE(decision::text,'-')||'/'||COALESCE(reason,'-'), ', '),'-') FROM authorization_decisions WHERE action='mkt.session.read' AND decided_at > now() - interval '24 hours'"
echo '=== 最近 10 分钟内的全部决策（不限 action）==='
q "SELECT count(1) FROM authorization_decisions WHERE decided_at > now() - interval '15 minutes'"
