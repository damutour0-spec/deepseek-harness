-- EAAGP-002 B 阶段（非闭包增量）：RoleDefinition definitionJson / revision / 编辑器与审计（additive，只加不改）。
-- 依据：.tasks/review/EAAGP-002/s0-c06-ast-closure.md §4.3 B 行；
--       architecture-design-package.md §4.1、§8.1、§10.2、§15.1；data-structures.md §2.1；
--       data-contracts.schema.json $defs.roleDefinition。
-- 边界：不创建 closure / frozen / packageDigest / knowledgeSnapshots 列，不做真实冻结；
--       AST 生产端（G2）未就绪前不得把本迁移扩展到闭包字段。
-- revision 是单调递增的 CAS 计数；definition_json 是客户端可编辑定义的 canonical 快照（服务端字段不落此列）。
-- 历史行由列默认值获得 revision=1 / definition_json='{}'；不伪造历史 revision 快照。

ALTER TABLE role_definition ADD COLUMN IF NOT EXISTS definition_json JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE role_definition ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE role_definition ADD COLUMN IF NOT EXISTS definition_digest TEXT;
ALTER TABLE role_definition ADD COLUMN IF NOT EXISTS role_key TEXT;
ALTER TABLE role_definition ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE role_definition ADD COLUMN IF NOT EXISTS updated_by TEXT;
ALTER TABLE role_definition ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS role_definition_tenant_idx ON role_definition (tenant_id, id);
-- data-structures.md §2.1：(tenantId, roleKey) 租户内唯一。历史行 role_key 为空，不参与唯一约束。
CREATE UNIQUE INDEX IF NOT EXISTS role_definition_tenant_role_key_uq ON role_definition (tenant_id, role_key) WHERE role_key IS NOT NULL;

-- append-only revision 快照：每次成功编辑追加一行（revision 与 role_definition.revision 对应）。
-- 本阶段不在数据库层加不可变 trigger（Migrations runner 以 ';' 切分语句）；应用层不发出 UPDATE/DELETE。
CREATE TABLE IF NOT EXISTS role_definition_revision (
  role_definition_id TEXT NOT NULL REFERENCES role_definition(id),
  revision           INTEGER NOT NULL,
  tenant_id          TEXT NOT NULL,
  definition_json    JSONB NOT NULL,
  definition_digest  TEXT NOT NULL,
  change_summary     JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor              TEXT NOT NULL,
  request_id         TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (role_definition_id, revision)
);

CREATE INDEX IF NOT EXISTS role_definition_revision_tenant_idx ON role_definition_revision (tenant_id, role_definition_id, revision DESC);
