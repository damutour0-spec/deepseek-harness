-- 制造企业数字员工运行平台 · 治理面数据库 schema（M0-1）
-- PostgreSQL 14+ / 16+

-- 统一资产注册（蓝图 §6.2）
CREATE TABLE IF NOT EXISTS asset (
  id          TEXT PRIMARY KEY,               -- 语义化命名空间 id，如 tool.mes.read_workorder
  kind        TEXT NOT NULL,                  -- tool|skill|ontology|knowledge|preset|agent|dataProduct
  name        TEXT NOT NULL,
  version     TEXT NOT NULL,
  owner       TEXT NOT NULL,
  tags        TEXT[]  NOT NULL DEFAULT '{}',
  schema      JSONB,                          -- 出入参 JSON Schema（Typert 托管）
  deps        TEXT[]  NOT NULL DEFAULT '{}',  -- 依赖的其它资产 id
  acl_roles   TEXT[]  NOT NULL DEFAULT '{}',  -- RBAC 角色
  acl_scopes  TEXT[]  NOT NULL DEFAULT '{}',  -- ABAC 数据范围
  status      TEXT    NOT NULL DEFAULT 'active', -- active|deprecated
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, version)
);
CREATE INDEX IF NOT EXISTS idx_asset_kind ON asset(kind);

-- 数字员工岗位档案（蓝图 §4.4）
CREATE TABLE IF NOT EXISTS preset (
  id                TEXT PRIMARY KEY,         -- preset.<post>，如 preset.pmc-planning
  post              TEXT NOT NULL,            -- 岗位名（对齐企业微信岗位）
  description       TEXT,
  responsibilities  JSONB NOT NULL DEFAULT '[]',
  boundaries        JSONB NOT NULL DEFAULT '[]',
  kpi               TEXT[] NOT NULL DEFAULT '{}',
  roles             TEXT[] NOT NULL DEFAULT '{}',
  data_scopes       TEXT[] NOT NULL DEFAULT '{}',
  skills            TEXT[] NOT NULL DEFAULT '{}',
  tools             TEXT[] NOT NULL DEFAULT '{}',
  knowledge         TEXT[] NOT NULL DEFAULT '{}',
  agent_templates   TEXT[] NOT NULL DEFAULT '{}',
  human_checkpoints TEXT[] NOT NULL DEFAULT '{}',
  memory            JSONB,
  runtime           JSONB,
  version           TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'active',
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 用户目录（企业微信同步，蓝图 §9.1）
CREATE TABLE IF NOT EXISTS users (
  id        TEXT PRIMARY KEY,                 -- 企业微信 userid
  name      TEXT NOT NULL,
  dept      TEXT,
  status    TEXT NOT NULL DEFAULT 'active',   -- active|left（离职联动吊销）
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 策略（RBAC/ABAC，Casbin 策略，蓝图 §9.2）
CREATE TABLE IF NOT EXISTS policy (
  id         BIGSERIAL PRIMARY KEY,
  subject    TEXT NOT NULL,                   -- user / role
  resource   TEXT NOT NULL,                   -- asset id 或命名空间前缀
  action     TEXT NOT NULL,                   -- read|write|execute
  data_scope TEXT,                            -- ABAC 数据范围
  effect     TEXT NOT NULL DEFAULT 'allow'
);
CREATE INDEX IF NOT EXISTS idx_policy_subject ON policy(subject);

-- 实例（舰队注册，蓝图 §7.1）
CREATE TABLE IF NOT EXISTS instance (
  instance_id    TEXT PRIMARY KEY,
  tenant         TEXT NOT NULL,
  post           TEXT NOT NULL,
  alive          BOOLEAN NOT NULL DEFAULT false,
  asset_version  TEXT,
  queue_depth    INT DEFAULT 0,
  last_heartbeat TIMESTAMPTZ
);

-- 运行台账 / 审计（蓝图 §7.2）
CREATE TABLE IF NOT EXISTS run_ledger (
  id           BIGSERIAL PRIMARY KEY,
  who          TEXT NOT NULL,
  when_ts      TIMESTAMPTZ NOT NULL DEFAULT now(),
  instance_id  TEXT,
  post         TEXT,
  tools        JSONB NOT NULL DEFAULT '[]',
  data_changed JSONB NOT NULL DEFAULT '[]',
  result       JSONB,
  cost         JSONB,                          -- token 用量 / 成本（借鉴 orca 用量追踪）
  trace_id     TEXT
);
CREATE INDEX IF NOT EXISTS idx_run_ledger_who ON run_ledger(who, when_ts);

-- 黄金评测集（蓝图 §11.2）
CREATE TABLE IF NOT EXISTS eval_case (
  id            BIGSERIAL PRIMARY KEY,
  scenario      TEXT NOT NULL,
  golden_input  JSONB NOT NULL,
  golden_expect JSONB,
  judge         TEXT,                          -- rule|llm-judge|data-compare
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 评估结果（蓝图 §11.3）
CREATE TABLE IF NOT EXISTS eval_result (
  id            BIGSERIAL PRIMARY KEY,
  case_id       BIGINT REFERENCES eval_case(id),
  asset_id      TEXT,
  asset_version TEXT,
  passed        BOOLEAN NOT NULL,
  metrics       JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 角色分配（企业微信用户 → 角色，蓝图 §9.2 RBAC）
CREATE TABLE IF NOT EXISTS role_assignment (
  user_id TEXT NOT NULL,
  role    TEXT NOT NULL,
  PRIMARY KEY (user_id, role)
);

-- 技能库（skill body，蓝图 §8.2 · M1-5 远程 SkillProvider 数据源）
CREATE TABLE IF NOT EXISTS skill (
  id          TEXT PRIMARY KEY,        -- skill.<name>
  name        TEXT NOT NULL UNIQUE,    -- kebab-case
  description TEXT NOT NULL,
  when_to_use TEXT,
  content     TEXT NOT NULL,           -- markdown body
  version     TEXT NOT NULL,
  source_run_id BIGINT,                -- 溯源：由哪次运行沉淀而来（资产飞轮，M5-1）
  status      TEXT NOT NULL DEFAULT 'active',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 团队空间（协作空间，蓝图 §7.6）
CREATE TABLE IF NOT EXISTS space (
  id          TEXT PRIMARY KEY,        -- space.<name>
  name        TEXT NOT NULL,
  description TEXT,
  owner       TEXT NOT NULL,           -- 创建人（企业微信 userid）
  status      TEXT NOT NULL DEFAULT 'active',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 空间成员（人 或 数字员工岗位）
CREATE TABLE IF NOT EXISTS space_member (
  space_id    TEXT NOT NULL REFERENCES space(id),
  member_id   TEXT NOT NULL,           -- userid 或 preset id
  member_type TEXT NOT NULL,           -- human | employee
  role        TEXT NOT NULL DEFAULT 'member',
  PRIMARY KEY (space_id, member_id, member_type)
);

-- 空间上下文条目（任务/进度/产物/结论，上下文飞轮）
CREATE TABLE IF NOT EXISTS space_note (
  id         BIGSERIAL PRIMARY KEY,
  space_id   TEXT NOT NULL REFERENCES space(id),
  author     TEXT NOT NULL,            -- 谁（userid 或 agent 身份）
  kind       TEXT NOT NULL,            -- task | progress | artifact | conclusion
  content    JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_space_note ON space_note(space_id, created_at);

-- 数字员工任务（长周期生命周期，蓝图 §7.5 · M2-4）
CREATE TABLE IF NOT EXISTS task (
  id             TEXT PRIMARY KEY,        -- task.<slug>
  instance_id    TEXT NOT NULL,
  post           TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'pending',  -- pending|running|paused|completed|failed|archived
  checkpoint_ref TEXT,                     -- DSH session checkpoint 引用（暂停/恢复）
  payload        JSONB NOT NULL DEFAULT '{}',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_task_status ON task(status, instance_id);

-- 授权决策日志（审计：谁被允许/拒绝，蓝图 §9.5）
CREATE TABLE IF NOT EXISTS authz_log (
  id         BIGSERIAL PRIMARY KEY,
  user_id    TEXT NOT NULL,
  resource   TEXT NOT NULL,
  action     TEXT NOT NULL,
  data_scope TEXT,
  allowed    BOOLEAN NOT NULL,
  when_ts    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_authz_log ON authz_log(user_id, when_ts);

-- 知识库（蓝图 §10.1 · 页面端「知识库」）
CREATE TABLE IF NOT EXISTS knowledge (
  id         TEXT PRIMARY KEY,          -- kb.<name>
  name       TEXT NOT NULL UNIQUE,
  title      TEXT NOT NULL,
  category   TEXT,                      -- SOP / 手册 / 故障案例
  content    TEXT NOT NULL,
  version    TEXT NOT NULL DEFAULT '1.0.0',
  status     TEXT NOT NULL DEFAULT 'active',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 模型用量/成本（借鉴 orca 用量追踪 · 页面端「用量」）
CREATE TABLE IF NOT EXISTS usage_log (
  id            BIGSERIAL PRIMARY KEY,
  who           TEXT NOT NULL,
  post          TEXT,
  model         TEXT,
  input_tokens  INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost          NUMERIC(12,4) NOT NULL DEFAULT 0,
  when_ts       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_usage_who ON usage_log(who, when_ts);

-- MCP 连接器注册（蓝图 §8.1 · 页面端「连接器」）
CREATE TABLE IF NOT EXISTS connector (
  id         TEXT PRIMARY KEY,          -- connector.<name>
  name       TEXT NOT NULL UNIQUE,
  type       TEXT NOT NULL DEFAULT 'mcp',   -- mcp | native
  endpoint   TEXT,                      -- stdio 命令 或 streamable-http URL
  status     TEXT NOT NULL DEFAULT 'unknown',
  last_seen  TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 审批队列（蓝图 §9.4 强制人审 · 页面端「移动审批」）
CREATE TABLE IF NOT EXISTS approval (
  id         BIGSERIAL PRIMARY KEY,
  requester  TEXT NOT NULL,             -- 谁发起（数字员工/agent）
  tool       TEXT NOT NULL,             -- 待审批的工具/动作
  reason     TEXT,
  status     TEXT NOT NULL DEFAULT 'pending',  -- pending|approved|rejected
  decided_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_approval_status ON approval(status, created_at);

-- 数据网关规则（脱敏 + 限流，蓝图 P2）
CREATE TABLE IF NOT EXISTS gateway_rule (
  id         TEXT PRIMARY KEY,          -- gateway.<resource>
  resource   TEXT NOT NULL UNIQUE,      -- 数据资源（如 mcp__erp__get_order / tool.mes.*）
  mask_fields TEXT[] NOT NULL DEFAULT '{}',  -- 需脱敏的字段路径（点分隔）
  rate_limit INTEGER NOT NULL DEFAULT 60,    -- 每分钟限流次数
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
