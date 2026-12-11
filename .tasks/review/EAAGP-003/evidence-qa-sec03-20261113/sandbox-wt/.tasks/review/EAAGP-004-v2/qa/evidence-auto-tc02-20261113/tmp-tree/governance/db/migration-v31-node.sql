-- v3.1 Node / RuntimeInstance / TaskRun (stage 1.5/1.6, additive; idempotent)

-- node: server / factory host
CREATE TABLE IF NOT EXISTS node (
  id          TEXT PRIMARY KEY,       -- node-01
  name        TEXT,
  tenant_id   TEXT NOT NULL DEFAULT 'default',
  status      TEXT NOT NULL DEFAULT 'registered',
  last_seen   TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- runtime_instance: DSH process / deployment unit on a node
CREATE TABLE IF NOT EXISTS runtime_instance (
  id                   TEXT PRIMARY KEY,     -- dsh-01
  node_id              TEXT NOT NULL REFERENCES node(id),
  runtime_type         TEXT NOT NULL DEFAULT 'dsh',
  runtime_version      TEXT,
  desired_release_id   TEXT,                 -- target PackageRelease
  observed_artifact_id TEXT,                 -- current BuildArtifact
  observed_digest      TEXT,
  status               TEXT NOT NULL DEFAULT 'building',
  accept_new_tasks     BOOLEAN NOT NULL DEFAULT false,
  last_heartbeat       TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- task_run: one execution of a role task (fixed PackageRelease)
CREATE TABLE IF NOT EXISTS task_run (
  id                  TEXT PRIMARY KEY,      -- run-01
  runtime_instance_id TEXT NOT NULL REFERENCES runtime_instance(id),
  package_release_id  TEXT,
  role_package_id     TEXT,
  status              TEXT NOT NULL DEFAULT 'pending',
  checkpoint_ref      TEXT,
  session_id          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
