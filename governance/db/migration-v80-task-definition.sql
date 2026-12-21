-- ACX-RUN-TD-02：RUN 域 Task Definition 聚合与装配版本（expand-only）。
-- 编号是 v80，按序紧跟 v79（GAPC-P0-03，已合入主线 e07f6ed）：v78（P0-02）→ v79（P0-03）→ v80（TD-02）。
-- 不改 v72–v79 文本。归属 RUN，不是 A 的资产类型，不修改 A 的资产表，不写 Release/Grant/Decision/Policy 的第二份权威。
-- 状态枚举（本卡定稿）：
--   PENDING   已创建版本、尚未装配；不可用于创建或调度 TaskRun
--   ASSEMBLED 装配完成、事实不可变；只有该状态可用于创建与调度 TaskRun
--   FAILED    装配校验失败；不可调度，保留失败码与原因，重试需新建版本
-- 旧 task_run 行不回填：task_definition_version_id 保持 NULL，只读可查，dispatch/start 失败关闭。
-- 语句均为单条 DDL，可被 migrate-up.mjs 按 ';' 切分；不使用 DO 块、函数体或 PL/pgSQL。

CREATE TABLE IF NOT EXISTS task_definition (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL,
  name        TEXT NOT NULL,
  description TEXT,
  role_id     TEXT NOT NULL REFERENCES role_definition(id),
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT task_definition_nonempty_chk CHECK (
    btrim(id) <> '' AND btrim(tenant_id) <> '' AND btrim(name) <> ''
  )
);

CREATE INDEX IF NOT EXISTS idx_task_definition_tenant
  ON task_definition (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS task_definition_version (
  id                            TEXT PRIMARY KEY,
  task_definition_id            TEXT NOT NULL REFERENCES task_definition(id),
  version_label                 TEXT NOT NULL,
  tenant_id                     TEXT NOT NULL,
  status                        TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'ASSEMBLED', 'FAILED')),
  assignment_id                 TEXT NOT NULL REFERENCES runtime_assignments(id),
  runtime_instance_id           TEXT NOT NULL REFERENCES runtime_instance(id),
  role_id                       TEXT NOT NULL REFERENCES role_definition(id),
  role_package_release_id       TEXT REFERENCES package_release(id),
  role_package_release_digest   TEXT,
  role_package_id               TEXT REFERENCES role_package(id),
  role_package_digest           TEXT,
  artifact_id                   TEXT REFERENCES build_artifact(id),
  artifact_digest               TEXT,
  resource_binding              JSONB,
  policy_snapshot               JSONB,
  policy_snapshot_digest        TEXT,
  authorization_snapshot        JSONB,
  authorization_snapshot_digest TEXT,
  release_reference             JSONB,
  task_spec                     JSONB NOT NULL DEFAULT '{}'::jsonb,
  assembly_digest               TEXT,
  failure_code                  TEXT,
  failure_reason                TEXT,
  created_by                    TEXT,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  assembled_at                  TIMESTAMPTZ,
  failed_at                     TIMESTAMPTZ,
  CONSTRAINT task_definition_version_labels_uq UNIQUE (task_definition_id, version_label),
  CONSTRAINT task_definition_version_assembled_chk CHECK (
    status <> 'ASSEMBLED' OR (
      role_package_release_id IS NOT NULL AND btrim(role_package_release_id) <> ''
      AND role_package_release_digest IS NOT NULL AND btrim(role_package_release_digest) <> ''
      AND role_package_id IS NOT NULL AND btrim(role_package_id) <> ''
      AND role_package_digest IS NOT NULL AND btrim(role_package_digest) <> ''
      AND artifact_id IS NOT NULL AND btrim(artifact_id) <> ''
      AND artifact_digest IS NOT NULL AND btrim(artifact_digest) <> ''
      AND policy_snapshot_digest IS NOT NULL AND btrim(policy_snapshot_digest) <> ''
      AND authorization_snapshot_digest IS NOT NULL AND btrim(authorization_snapshot_digest) <> ''
      AND resource_binding IS NOT NULL
      AND policy_snapshot IS NOT NULL
      AND authorization_snapshot IS NOT NULL
      AND release_reference IS NOT NULL
      AND assembly_digest IS NOT NULL AND assembly_digest ~ '^sha256:[0-9a-f]{64}$'
      AND assembled_at IS NOT NULL
    )
  ),
  CONSTRAINT task_definition_version_failed_chk CHECK (
    status <> 'FAILED' OR (
      failure_code IS NOT NULL AND btrim(failure_code) <> '' AND failed_at IS NOT NULL
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_task_definition_version_tenant_status
  ON task_definition_version (tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_task_definition_version_assignment
  ON task_definition_version (assignment_id, status);

ALTER TABLE task_run ADD COLUMN IF NOT EXISTS task_definition_version_id TEXT REFERENCES task_definition_version(id);
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS role_package_release_digest TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS role_package_digest TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS artifact_digest TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS policy_snapshot_digest TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS authorization_snapshot_digest TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS assembly_digest TEXT;

CREATE INDEX IF NOT EXISTS idx_task_run_task_definition
  ON task_run (task_definition_version_id);
