-- TC-P1-IMPL-RBR-03（EAAGP-002 S2 / W01B）：EvaluationRun 完整绑定迁移（additive，只加不改）。
-- 依据：EAAGP-002/architecture-design-package.md:185-187（EvaluationRun 固定 evaluationBindingDigest，
-- applicability 查询时计算）；tc-d3-arc-02-v21-diff-2026-11-13.md:15、:67（R-2）。
-- evaluation_binding_digest 在评估创建时写入并保持不可变；历史行可为空，读取时按现有字段回算，不改写历史。
-- applicability 是查询时结论（CURRENT/STALE/UNRESOLVED），不落列，不覆盖历史结论。
ALTER TABLE evaluation_runs ADD COLUMN IF NOT EXISTS evaluation_binding_digest TEXT;
ALTER TABLE evaluation_runs ADD COLUMN IF NOT EXISTS runtime_version TEXT;
CREATE INDEX IF NOT EXISTS evaluation_runs_binding_idx ON evaluation_runs (artifact_id, evaluation_binding_digest);
