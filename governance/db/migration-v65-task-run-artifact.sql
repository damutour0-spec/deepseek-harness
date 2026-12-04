-- U-11：TaskRun 产物元数据与来源撤权（expand-only）。
--
-- 契约：task_run_artifact(run_id, digest, ref, retention, classification)。
-- ref 只是定位符，不是产物字节。run.task.read 只读元数据，不返回 ref，
-- 也不读取 task_run.input / task_run.result。产物字节属未登记的 run.artifact.read，本卡不注册、不调用。
--
-- task_run_source_grant 只在来源被撤权时插入一行。没有行表示来源仍有效。
-- 撤权不修改 task_run 的状态或结果列。
--
-- 语句均为单条 DDL，可被 migrate-up.mjs 按 ';' 切分。不写函数体，不写 DO 块。

CREATE TABLE IF NOT EXISTS task_run_artifact (
  run_id          TEXT NOT NULL REFERENCES task_run(id),
  digest          TEXT NOT NULL,
  ref             TEXT NOT NULL,
  retention       TEXT NOT NULL,
  classification  TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, digest),
  CONSTRAINT task_run_artifact_digest_chk CHECK (digest ~ '^sha256:[0-9a-f]{64}$'),
  CONSTRAINT task_run_artifact_ref_chk CHECK (char_length(ref) BETWEEN 1 AND 512),
  CONSTRAINT task_run_artifact_retention_chk CHECK (retention IN ('ephemeral', 'session', 'standard', 'legal-hold')),
  CONSTRAINT task_run_artifact_classification_chk CHECK (classification IN ('public', 'internal', 'confidential', 'restricted'))
);

CREATE INDEX IF NOT EXISTS idx_task_run_artifact_run ON task_run_artifact (run_id, created_at DESC);

CREATE TABLE IF NOT EXISTS task_run_source_grant (
  run_id          TEXT PRIMARY KEY REFERENCES task_run(id),
  status          TEXT NOT NULL,
  revoked_at      TIMESTAMPTZ NOT NULL,
  revoked_reason  TEXT NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT task_run_source_grant_status_chk CHECK (status = 'REVOKED'),
  CONSTRAINT task_run_source_grant_reason_chk CHECK (char_length(revoked_reason) BETWEEN 1 AND 500)
);
