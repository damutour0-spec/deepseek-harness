-- ============================================================================
-- EAAGP / B-1 — 节点会话发现专用路由的最小 DB policy（幂等 apply）
--
-- 目标行（唯一）：
--   subject    = 'node.win.1'
--   resource   = 'market-session:*'          -- 禁止 'market:*' / '*' / 前缀放宽
--   action     = 'mkt.session.read'
--   data_scope = NULL                        -- 路由级 PEP 不传 scope，必须为 NULL
--   effect     = 'allow'
--
-- 依据：
--   docs/ops/b-1-get-sessions-pdp-issue.md
--   docs/ops/b-1-fix-implementation.md §6.1
--   docs/ops/b-1-deploy-package.md §6
--   代码：governance/src/pdp.ts（node 主体进入 policy 匹配面；deny 优先；无行即 DENY）
--         governance/src/route-security.ts（mkt.session.node.list / market.node-session-list）
--         governance/src/delivery/session-api.ts（requireNodeSessionRead 复用同一 Decision）
--
-- 用法（服务器 /opt/eaagp/deploy；只读预检、单事务、可重复执行）：
--   sha256sum b-1-apply-policy.sql
--   docker exec -i deploy-postgres-1 psql -X -v ON_ERROR_STOP=1 -U mfg -d mfg_governance \
--     < b-1-apply-policy.sql | tee /opt/eaagp/evidence/b-1-<window>/policy/apply.txt
--
-- 语义与安全：
--   1) 幂等：完全相同的行已存在 → NOTICE + 不重复插入；重复执行结果恒为 1 行。
--   2) fail-closed：任何“更宽/不同 scope/重复/deny”既有行都会让本事务 RAISE 并回滚，
--      不会静默接受一个已被放宽的策略集。
--   3) 不改 schema、不写其他表、不删除任何行；唯一写操作是下方单行 INSERT。
--   4) 写 policy 会改变 PDP policyDigest → Decision 缓存自然失效；无需重启治理面。
--   5) 直接 SQL 写入不经过 sec.policy.write API（无 API 审计行）；因此必须配变更单、
--      执行人 + 见证人、前后行快照与 psql 输出证据（见部署包 §11）。
--
-- 回滚：见文件末尾“回滚段”（默认注释、不会被执行）或部署包 §11 的单行命令。
-- ============================================================================

\set ON_ERROR_STOP on

BEGIN;

SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

-- 序列化并发的 policy 写入；SHARE ROW EXCLUSIVE 不阻塞 PDP 的 SELECT 读取。
LOCK TABLE policy IN SHARE ROW EXCLUSIVE MODE;

-- ----------------------------------------------------------------------------
-- 1) 前置核对（任一不满足 → 抛错、整个事务回滚、不写入）
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_node_tenant      text;
  v_exact            int;
  v_other_allow      int;
  v_deny             int;
BEGIN
  IF to_regclass('public.policy') IS NULL THEN
    RAISE EXCEPTION 'B1-PRECONDITION: table policy does not exist';
  END IF;
  IF to_regclass('public.node') IS NULL THEN
    RAISE EXCEPTION 'B1-PRECONDITION: table node does not exist';
  END IF;

  SELECT tenant_id INTO v_node_tenant FROM node WHERE id = 'node.win.1';
  IF v_node_tenant IS NULL THEN
    RAISE EXCEPTION 'B1-PRECONDITION: node.win.1 is not registered';
  END IF;
  IF v_node_tenant <> 'tenant-a' THEN
    RAISE EXCEPTION 'B1-PRECONDITION: node.win.1 tenant_id=% (expected tenant-a)', v_node_tenant;
  END IF;

  SELECT count(*) INTO v_exact
    FROM policy
   WHERE subject = 'node.win.1'
     AND resource = 'market-session:*'
     AND action = 'mkt.session.read'
     AND effect = 'allow'
     AND data_scope IS NULL;

  -- 同一主体/动作下，除目标行外的任何 allow 都视为“已被放宽或 scope 不符”，必须人工处理。
  SELECT count(*) INTO v_other_allow
    FROM policy
   WHERE subject = 'node.win.1'
     AND action = 'mkt.session.read'
     AND effect = 'allow'
     AND NOT (resource = 'market-session:*' AND data_scope IS NULL);
  IF v_other_allow > 0 THEN
    RAISE EXCEPTION
      'B1-PRECONDITION: node.win.1 already has % other allow row(s) for mkt.session.read; '
      'review and remove broader/differently-scoped grants first (market:* is forbidden)', v_other_allow;
  END IF;

  -- deny 优先于 allow：存在 deny 时插入 allow 只会得到“看起来有策略、实际仍 DENY”。
  SELECT count(*) INTO v_deny
    FROM policy
   WHERE subject = 'node.win.1'
     AND action = 'mkt.session.read'
     AND effect <> 'allow';
  IF v_deny > 0 THEN
    RAISE EXCEPTION
      'B1-PRECONDITION: node.win.1 has % deny row(s) for mkt.session.read; '
      'an explicit deny wins over allow (SEC review required)', v_deny;
  END IF;

  IF v_exact > 1 THEN
    RAISE EXCEPTION
      'B1-PRECONDITION: duplicate exact allow rows (%) for node.win.1 / market-session:*; '
      'remove duplicates before retrying', v_exact;
  END IF;

  IF v_exact = 1 THEN
    RAISE NOTICE 'B1-APPLY: exact allow row already exists; idempotent no-op';
  ELSE
    RAISE NOTICE 'B1-APPLY: exact allow row absent; will insert one row';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2) 幂等写入（WHERE NOT EXISTS 保证最多一行；前置已排除重复）
-- ----------------------------------------------------------------------------
INSERT INTO policy (subject, resource, action, data_scope, effect)
SELECT 'node.win.1', 'market-session:*', 'mkt.session.read', NULL::text, 'allow'
WHERE NOT EXISTS (
  SELECT 1
    FROM policy
   WHERE subject = 'node.win.1'
     AND resource = 'market-session:*'
     AND action = 'mkt.session.read'
     AND effect = 'allow'
     AND data_scope IS NULL
);

-- ----------------------------------------------------------------------------
-- 3) 后置核对（同一事务；任一不满足 → 回滚刚才的插入）
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_exact       int;
  v_other_allow int;
  v_deny        int;
  v_wrong_scope int;
  v_market_star int;
BEGIN
  SELECT count(*) INTO v_exact
    FROM policy
   WHERE subject = 'node.win.1'
     AND resource = 'market-session:*'
     AND action = 'mkt.session.read'
     AND effect = 'allow'
     AND data_scope IS NULL;
  IF v_exact <> 1 THEN
    RAISE EXCEPTION 'B1-POSTCONDITION: expected exactly 1 exact allow row, found %', v_exact;
  END IF;

  SELECT count(*) INTO v_wrong_scope
    FROM policy
   WHERE subject = 'node.win.1'
     AND resource = 'market-session:*'
     AND action = 'mkt.session.read'
     AND effect = 'allow'
     AND data_scope IS NOT NULL;
  IF v_wrong_scope > 0 THEN
    RAISE EXCEPTION 'B1-POSTCONDITION: found % target row(s) with non-NULL data_scope', v_wrong_scope;
  END IF;

  SELECT count(*) INTO v_market_star
    FROM policy
   WHERE subject = 'node.win.1'
     AND action = 'mkt.session.read'
     AND effect = 'allow'
     AND resource = 'market:*';
  IF v_market_star > 0 THEN
    RAISE EXCEPTION 'B1-POSTCONDITION: broad market:* allow row exists for node.win.1 (forbidden)';
  END IF;

  SELECT count(*) INTO v_other_allow
    FROM policy
   WHERE subject = 'node.win.1'
     AND action = 'mkt.session.read'
     AND effect = 'allow'
     AND NOT (resource = 'market-session:*' AND data_scope IS NULL);
  IF v_other_allow > 0 THEN
    RAISE EXCEPTION 'B1-POSTCONDITION: node.win.1 has % other allow row(s) for mkt.session.read', v_other_allow;
  END IF;

  SELECT count(*) INTO v_deny
    FROM policy
   WHERE subject = 'node.win.1'
     AND action = 'mkt.session.read'
     AND effect <> 'allow';
  IF v_deny > 0 THEN
    RAISE EXCEPTION 'B1-POSTCONDITION: node.win.1 has % deny row(s) for mkt.session.read', v_deny;
  END IF;

  RAISE NOTICE 'B1-APPLY: post-conditions PASS (exact=1, data_scope=NULL, no market:*, no deny)';
END $$;

-- ----------------------------------------------------------------------------
-- 4) 证据输出：目标主体/动作下的全部策略行（期望只有 1 行）
-- ----------------------------------------------------------------------------
\echo '--- B1 policy after apply (expect exactly one row) ---'
SELECT id, subject, resource, action, data_scope, effect
  FROM policy
 WHERE subject = 'node.win.1'
   AND action = 'mkt.session.read'
 ORDER BY id;

\echo '--- B1 broad-scope guard (expect 0 rows) ---'
SELECT id, subject, resource, action, data_scope, effect
  FROM policy
 WHERE subject = 'node.win.1'
   AND action = 'mkt.session.read'
   AND effect = 'allow'
   AND resource IN ('market:*', '*');

COMMIT;

-- ============================================================================
-- 回滚段（R2；默认注释，不会在 apply 时执行）
--
-- 触发：部署失败、policy 写错、或节点已回 legacy 后的收尾回退。
-- 顺序：必须先让节点回到 legacy（删除 SESSION_PENDING_ROUTE 并重启），再删 policy；
--       否则仍在 nodes 路由的节点会立即 403。
-- 幂等：行不存在时 DELETE 0，不报错。
--
-- 执行方式（任选其一）：
--   A) 直接执行下面的语句（人工取消注释）；
--   B) docker exec -i deploy-postgres-1 psql -X -v ON_ERROR_STOP=1 -U mfg -d mfg_governance \
--        -c "DELETE FROM policy WHERE subject='node.win.1' AND resource='market-session:*'
--            AND action='mkt.session.read' AND effect='allow' AND data_scope IS NULL;"
--
-- 回滚后核对：
--   SELECT count(*) FROM policy
--    WHERE subject='node.win.1' AND action='mkt.session.read';   -- 期望 0（或仅剩人工保留行）
-- ============================================================================
-- BEGIN;
-- DELETE FROM policy
--  WHERE subject = 'node.win.1'
--    AND resource = 'market-session:*'
--    AND action = 'mkt.session.read'
--    AND effect = 'allow'
--    AND data_scope IS NULL;
-- COMMIT;
