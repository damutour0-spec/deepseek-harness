-- T2/#2：产物评估的结构化资产闭包（E3-7 前置）
--
-- 目的：让 assetEvaluationClosure 从「只看 eval_status 的 {id,passed}」升级为
--       可审计、可绑定的结构：精确版本 + 摘要 + 资产评估 id + 生成时间 + 产物摘要。
--
-- expand-only：只加列；历史评估行 closure/closure_digest 为 NULL，读取侧按「老数据」兼容。

ALTER TABLE evaluation_runs
  ADD COLUMN IF NOT EXISTS closure JSONB;

ALTER TABLE evaluation_runs
  ADD COLUMN IF NOT EXISTS closure_digest TEXT;
