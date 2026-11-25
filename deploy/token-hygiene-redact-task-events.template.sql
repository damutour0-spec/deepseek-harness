-- task-82：历史 task_run.result 凭据脱敏模板（**不自动执行**）
--
-- 目的：把 `task_run.result.events` 中已泄露的 JWT / enrollment token / API key 字符串替换为
--       `[REDACTED]`，保留事件结构与其他文本。默认整段在事务中，结尾为 ROLLBACK——
--       **直接执行不会落库**；人工核对后把最后的 ROLLBACK 改为 COMMIT。
--
-- 前置（缺一不可）：
--   1. Human 明确授权（记录工单/变更号），第二人复核 SQL；
--   2. 已按 docs/ops/node-token-hygiene.md §5.2 只读盘点，确定要处理的 run id 白名单；
--   3. 生产 DB 已完成备份（注意：备份本身仍含明文，需同步评估保留策略）；
--   4. 已接受“改写不可变任务证据”的审计影响（默认建议不清理，见文档 §5.4）。
--
-- 执行示例（仅示意，勿把连接串/口令写入仓库或日志）：
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f deploy/token-hygiene-redact-task-events.template.sql
--
-- 本文件在 task-82 中**未执行**（无生产 DB 授权），仅静态审阅。

\set ON_ERROR_STOP on

BEGIN;

-- ============================================================
-- 1) 人工白名单：只处理明确列出的 TaskRun，禁止全表正则替换
-- ============================================================
CREATE TEMP TABLE _redact_targets (id text PRIMARY KEY);

INSERT INTO _redact_targets (id) VALUES
  ('run.1795584008152')
  -- ,('run.<another-id>')
;

-- 白名单 id 必须存在，否则中止
DO $guard$
DECLARE
  missing int;
BEGIN
  SELECT count(*) INTO missing
  FROM _redact_targets t
  LEFT JOIN task_run tr ON tr.id = t.id
  WHERE tr.id IS NULL;
  IF missing > 0 THEN
    RAISE EXCEPTION 'task_run id(s) in _redact_targets not found: %', missing;
  END IF;
END
$guard$;

-- ============================================================
-- 2) 备份原 result（同事务；若最终 ROLLBACK，备份也不会留下）
-- ============================================================
CREATE TABLE IF NOT EXISTS task_run_result_redaction_backup (
  id            text        NOT NULL,
  backup_at     timestamptz NOT NULL DEFAULT now(),
  operator      text        NOT NULL,
  reason        text        NOT NULL,
  result_before jsonb       NOT NULL,
  PRIMARY KEY (id, backup_at)
);

INSERT INTO task_run_result_redaction_backup (id, operator, reason, result_before)
SELECT t.id,
       current_user,
       '<FILL: 授权工单号 + 清理原因；示例 task-82/Human approved YYYY-MM-DD>',
       t.result
FROM task_run t
JOIN _redact_targets x ON x.id = t.id
WHERE t.result IS NOT NULL;

-- ============================================================
-- 3) 递归脱敏函数（只替换字符串值，保留结构）
--    匹配：JWT (eyJ...eyJ...sig) / enrollment token (enr.<32hex>) / API key (sk-...)
-- ============================================================
CREATE OR REPLACE FUNCTION pg_temp.redact_credentials(value jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $fn$
DECLARE
  result jsonb;
BEGIN
  CASE jsonb_typeof(value)
    WHEN 'string' THEN
      RETURN to_jsonb(
        regexp_replace(
          value #>> '{}',
          '(eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})'
          || '|(enr\.[0-9a-f]{32})'
          || '|(sk-[A-Za-z0-9_-]{16,})',
          '[REDACTED]',
          'g'
        )
      );
    WHEN 'array' THEN
      SELECT COALESCE(jsonb_agg(pg_temp.redact_credentials(elem) ORDER BY ord), '[]'::jsonb)
        INTO result
      FROM jsonb_array_elements(value) WITH ORDINALITY AS t(elem, ord);
      RETURN result;
    WHEN 'object' THEN
      SELECT COALESCE(jsonb_object_agg(key, pg_temp.redact_credentials(val)), '{}'::jsonb)
        INTO result
      FROM jsonb_each(value) AS t(key, val);
      RETURN result;
    ELSE
      RETURN value;
  END CASE;
END
$fn$;

-- ============================================================
-- 4) 预览（人工核对；只打印脱敏后的前 1200 字符，不打印原值）
-- ============================================================
SELECT tr.id,
       left(pg_temp.redact_credentials(tr.result)::text, 1200) AS redacted_preview
FROM task_run tr
JOIN _redact_targets x ON x.id = tr.id
WHERE tr.result IS NOT NULL;

-- 人工停顿：确认上面没有误伤业务文本、且目标事件确实被替换后，再继续。
-- （psql 交互模式可在这里观察输出；脚本模式请先另存预览结果给复核人。）

-- ============================================================
-- 5) 执行脱敏（updated_at 故意不改，避免伪装成业务更新）
-- ============================================================
UPDATE task_run tr
SET result = pg_temp.redact_credentials(tr.result)
FROM _redact_targets x
WHERE tr.id = x.id
  AND tr.result IS NOT NULL;

-- ============================================================
-- 6) 复核：剩余疑似凭据计数必须为 0，否则中止
-- ============================================================
DO $check$
DECLARE
  remaining int;
BEGIN
  SELECT count(*) INTO remaining
  FROM task_run tr
  JOIN _redact_targets x ON x.id = tr.id
  CROSS JOIN LATERAL jsonb_array_elements(tr.result->'events') e
  WHERE e::text ~ '(eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|enr\.[0-9a-f]{32}|sk-[A-Za-z0-9_-]{16,})';

  IF remaining > 0 THEN
    RAISE EXCEPTION 'redaction incomplete: % event(s) still contain credential patterns', remaining;
  END IF;
END
$check$;

SELECT tr.id,
       count(*) AS events,
       count(*) FILTER (
         WHERE e::text ~ '(eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|enr\.[0-9a-f]{32}|sk-[A-Za-z0-9_-]{16,})'
       ) AS remaining_suspect_events
FROM task_run tr
JOIN _redact_targets x ON x.id = tr.id
CROSS JOIN LATERAL jsonb_array_elements(tr.result->'events') e
GROUP BY tr.id;

-- ============================================================
-- 7) 收尾：默认 ROLLBACK（安全默认）
--    人工确认预览/计数/授权后，才把下面 ROLLBACK 改为 COMMIT。
--    COMMIT 后《不要》再执行同一模板处理同一 id（备份表会有多条，但 result 已脱敏）。
-- ============================================================
-- COMMIT;
ROLLBACK;
