// GAPA-R1-05 LAB base data preparation (separate from business acceptance).
// Creates two tenants, human actors, role assignments and PDP policies.
// No approvals, assets, drafts or business results are fabricated here.
import { loadEnv, poolOf } from './lib.mjs';

const env = loadEnv();
const pool = poolOf(env);

const TENANTS = [
  ['tenant-a', 'ta', 'Tenant A (LAB)'],
  ['tenant-b', 'tb', 'Tenant B (LAB)'],
];
const USERS = [
  // tenant A humans
  ['u.owner.a', 'Owner A', 'tenant-a'],
  ['u.view.a', 'Viewer A', 'tenant-a'],
  ['u.edit.a', 'Editor A', 'tenant-a'],
  ['u.maintain.a', 'Maintainer A', 'tenant-a'],
  ['u.outsider.a', 'Outsider A (PDP allow, no AssetPermission)', 'tenant-a'],
  ['u.denied.a', 'Denied A (explicit PDP DENY)', 'tenant-a'],
  ['u.approver.a1', 'Approver A1', 'tenant-a'],
  ['u.approver.a2', 'Approver A2', 'tenant-a'],
  ['u.admin.a', 'Platform Admin A', 'tenant-a'],
  // tenant B humans
  ['u.owner.b', 'Owner B', 'tenant-b'],
  ['u.view.b', 'Viewer B', 'tenant-b'],
  ['u.edit.b', 'Editor B', 'tenant-b'],
  ['u.maintain.b', 'Maintainer B', 'tenant-b'],
];
const ROLES = {
  'u.owner.a': ['operator'], 'u.view.a': ['operator'], 'u.edit.a': ['operator'], 'u.maintain.a': ['operator'],
  'u.outsider.a': ['operator'], 'u.denied.a': ['denied-role'],
  'u.approver.a1': ['mkt-grant-approver'], 'u.approver.a2': ['mkt-grant-approver'], 'u.admin.a': ['admin'],
  'u.owner.b': ['operator'], 'u.view.b': ['operator'], 'u.edit.b': ['operator'], 'u.maintain.b': ['operator'],
};

try {
  for (const [id, code, name] of TENANTS) {
    await pool.query(
      "INSERT INTO tenants (id,code,name,status) VALUES ($1,$2,$3,'active') ON CONFLICT (id) DO UPDATE SET status='active'",
      [id, code, name]);
  }
  for (const [id, name, tenant] of USERS) {
    await pool.query("INSERT INTO users (id,name,status) VALUES ($1,$2,'active') ON CONFLICT (id) DO UPDATE SET status='active'", [id, name]);
    await pool.query(
      `INSERT INTO user_tenants (user_id,tenant_id,is_default) VALUES ($1,$2,true)
       ON CONFLICT (user_id,tenant_id) DO UPDATE SET is_default=true`, [id, tenant]);
  }
  for (const [user, roles] of Object.entries(ROLES)) {
    const tenant = USERS.find((u) => u[0] === user)[2];
    for (const role of roles) {
      await pool.query(
        `INSERT INTO role_assignment (user_id, role, tenant_id) VALUES ($1,$2,$3)
         ON CONFLICT DO NOTHING`, [user, role, tenant]);
    }
  }

  // PDP policies: explicit allow rows for operator and role-specific denies.
  await pool.query("DELETE FROM policy WHERE subject IN ('operator','viewer','denied-role')");
  const allow = (subject, resource, action) => [subject, resource, action, null, 'allow'];
  const deny = (subject, resource, action) => [subject, resource, action, null, 'deny'];
  const rows = [];
  const operatorResources = [
    'asset:*', 'asset-definition:*', 'asset-version:*', 'asset-draft:*', 'asset-evaluation:*',
    'asset-dependency:*', 'asset-impact:*', 'asset-variant:*', 'asset-permission:*', 'share_grant:*',
    'asset-type:*', 'approval:*',
  ];
  const operatorActions = [
    'ast.definition.create', 'ast.definition.read', 'ast.definition.update', 'ast.asset.list', 'ast.asset.read',
    'ast.version.read', 'ast.content.read', 'ast.version.freeze', 'ast.version.publish', 'ast.version.deprecate',
    'ast.version.approve', 'ast.version.evaluate', 'ast.draft.create', 'ast.draft.read', 'ast.draft.update',
    'ast.evaluation.append', 'ast.evaluation.read', 'ast.dependency.readgraph', 'ast.dependency.update',
    'ast.variant.read', 'ast.variant.create', 'ast.variant.update', 'ast.variant.materialize',
    'ast.impact.read', 'ast.permission.read', 'ast.permission.grant', 'ast.permission.revoke',
    'ast.share.create', 'ast.share.read', 'ast.share.revoke', 'ast.type.register', 'ast.type.read',
    'ast.audit.read', 'ast.version.readreferences', 'ast.definition.read',
  ];
  for (const resource of operatorResources) for (const action of operatorActions) rows.push(allow('operator', resource, action));
  for (const action of ['ast.draft.read', 'ast.version.read', 'ast.content.read', 'ast.asset.read', 'ast.definition.read']) {
    rows.push(allow('viewer', 'asset-draft:*', action));
    rows.push(allow('viewer', 'asset-version:*', action));
  }
  // denied-role: broad allow + explicit deny on draft read (deny must win).
  for (const resource of operatorResources) for (const action of operatorActions) rows.push(allow('denied-role', resource, action));
  rows.push(deny('denied-role', 'asset-draft:*', 'ast.draft.read'));

  for (const [subject, resource, action, scope, effect] of rows) {
    await pool.query(
      'INSERT INTO policy (subject,resource,action,data_scope,effect) VALUES ($1,$2,$3,$4,$5)',
      [subject, resource, action, scope, effect]);
  }

  const counts = {};
  for (const t of ['tenants', 'users', 'user_tenants', 'role_assignment', 'policy']) {
    counts[t] = Number((await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n);
  }
  const policyDigest = (await pool.query("SELECT md5(string_agg(subject||resource||action||coalesce(effect,''), '|' ORDER BY id)) AS d FROM policy")).rows[0].d;
  console.log(JSON.stringify({ ok: true, counts, policyRows: rows.length, policyDigest, tenants: TENANTS.map((t) => t[0]), users: USERS.map((u) => u[0]) }, null, 2));
} finally {
  await pool.end();
}
