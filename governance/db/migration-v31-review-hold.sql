-- TC-RUN-03：结果投递闸门 + ReviewHold（H-13 一期范围 / C2 / C3 / D3 / H-1=A）
-- 只做「结果投递前」闸门：执行完成、结果尚未投递时由 PDP 判定高危 → AWAITING_REVIEW。
-- 复核期间释放执行槽位与 Lease（方案 A），改挂 ReviewHold；通过后按 payloadHash exactly-once 投递。
-- 不新增「创建即待复核」闸门；不做工具调用前闸门（H-13 → 二期）。

-- 1) task_run：复核/投递/终止投影（additive，历史行保持 NULL）
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS output_target JSONB;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS payload_hash TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS review_state TEXT;      -- PENDING|APPROVED|REJECTED|CANCELLED|NOT_REQUIRED
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS review_task_id TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS review_hold_id TEXT;
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS output_status TEXT;     -- GATED|DELIVERED|DENIED
ALTER TABLE task_run ADD COLUMN IF NOT EXISTS termination JSONB;      -- P3 §3 终止证据（含 chain/partial）

-- 2) policy_lease：把租约绑定到 TaskRun，复核挂起时按 run 精确释放
ALTER TABLE policy_lease ADD COLUMN IF NOT EXISTS task_run_id TEXT;
CREATE INDEX IF NOT EXISTS idx_policy_lease_task_run ON policy_lease(task_run_id) WHERE task_run_id IS NOT NULL;

-- 3) ReviewGate：一次结果投递闸门（一期只有 OUTPUT_DELIVERY 闸门点）
CREATE TABLE IF NOT EXISTS review_gate (
  id                     TEXT PRIMARY KEY,
  tenant_id              TEXT NOT NULL,
  task_run_id            TEXT NOT NULL REFERENCES task_run(id),
  gate_point             TEXT NOT NULL DEFAULT 'OUTPUT_DELIVERY',
  status                 TEXT NOT NULL DEFAULT 'AWAITING_DECISION',
  payload_hash           TEXT NOT NULL,
  risk_class             TEXT NOT NULL,
  review_required_reason TEXT NOT NULL,
  policy_version         TEXT NOT NULL,
  output_target          JSONB NOT NULL DEFAULT '{}'::jsonb,
  suspended              JSONB NOT NULL DEFAULT '{}'::jsonb,
  resume_count           INTEGER NOT NULL DEFAULT 0,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT review_gate_point CHECK (gate_point IN ('OUTPUT_DELIVERY')),
  CONSTRAINT review_gate_status CHECK (status IN (
    'GATE_OPEN', 'AWAITING_DECISION', 'RESUME_PENDING', 'RESUMED', 'DENIED', 'VOID', 'EXPIRED'
  ))
);

CREATE INDEX IF NOT EXISTS idx_review_gate_tenant_status ON review_gate(tenant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_review_gate_run ON review_gate(task_run_id, created_at DESC);

-- 4) ReviewTask：复核待办与结论（PENDING/APPROVED/REJECTED/EXPIRED/CANCELLED）
CREATE TABLE IF NOT EXISTS review_task (
  id                     TEXT PRIMARY KEY,
  tenant_id              TEXT NOT NULL,
  task_run_id            TEXT NOT NULL REFERENCES task_run(id),
  gate_id                TEXT NOT NULL REFERENCES review_gate(id),
  status                 TEXT NOT NULL DEFAULT 'PENDING',
  gate_point             TEXT NOT NULL DEFAULT 'OUTPUT_DELIVERY',
  payload_hash           TEXT NOT NULL,
  capability_digest      TEXT,
  review_required_reason TEXT NOT NULL,
  policy_version         TEXT NOT NULL,
  reviewer_role          TEXT,
  decided_by             TEXT,
  decided_at             TIMESTAMPTZ,
  decision_note          TEXT,
  sla_deadline_at        TIMESTAMPTZ,
  expires_at             TIMESTAMPTZ NOT NULL,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT review_task_status CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED'))
);

-- 同一运行同一时刻最多一个待决复核（P1：一个运行同时最多一个 open gate）
CREATE UNIQUE INDEX IF NOT EXISTS uq_review_task_pending_run
  ON review_task(task_run_id) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS idx_review_task_tenant_status ON review_task(tenant_id, status, created_at DESC);

-- 5) ReviewHold：复核期间「不占执行槽位、不占 Lease」的计数凭证（H-1=A）
CREATE TABLE IF NOT EXISTS review_hold (
  id                   TEXT PRIMARY KEY,
  tenant_id            TEXT NOT NULL,
  task_run_id          TEXT NOT NULL REFERENCES task_run(id),
  review_task_id       TEXT REFERENCES review_task(id),
  runtime_instance_id  TEXT NOT NULL,
  pool_id              TEXT,
  status               TEXT NOT NULL DEFAULT 'HELD',
  released_slot        BOOLEAN NOT NULL DEFAULT true,
  released_lease       BOOLEAN NOT NULL DEFAULT false,
  released_lease_ids   JSONB NOT NULL DEFAULT '[]'::jsonb,
  workload_snapshot    JSONB NOT NULL DEFAULT '{}'::jsonb,
  payload_hash         TEXT NOT NULL,
  release_reason       TEXT,
  held_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at          TIMESTAMPTZ,
  expires_at           TIMESTAMPTZ NOT NULL,
  CONSTRAINT review_hold_status CHECK (status IN ('HELD', 'RELEASED', 'VOID', 'EXPIRED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_review_hold_active_run
  ON review_hold(task_run_id) WHERE status = 'HELD';
CREATE INDEX IF NOT EXISTS idx_review_hold_tenant_status ON review_hold(tenant_id, status, held_at DESC);

-- 6) 结果投递幂等台账：payloadHash 即 effectKey，保证复核通过后 exactly-once
CREATE TABLE IF NOT EXISTS task_run_output_delivery (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL,
  task_run_id    TEXT NOT NULL REFERENCES task_run(id),
  output_type    TEXT NOT NULL,
  output_target  JSONB NOT NULL DEFAULT '{}'::jsonb,
  attempt        INTEGER NOT NULL DEFAULT 1,
  payload_hash   TEXT NOT NULL,
  effect_key     TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'DELIVERED',
  adapter        TEXT NOT NULL DEFAULT 'journal',
  review_task_id TEXT,
  result         JSONB,
  delivered_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT task_run_output_delivery_status CHECK (status IN ('DELIVERED', 'FAILED', 'DEAD_LETTER')),
  UNIQUE (task_run_id, output_type, attempt)
);

-- payloadHash（含 tenantId/taskRunId）全局唯一：重复 approve/重复投递不会产生第二条
CREATE UNIQUE INDEX IF NOT EXISTS uq_output_delivery_effect_key
  ON task_run_output_delivery(effect_key);
CREATE INDEX IF NOT EXISTS idx_output_delivery_run ON task_run_output_delivery(task_run_id, delivered_at DESC);
