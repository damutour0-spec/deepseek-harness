// Isolated LAB DB pre-registration for node.lab.182.
// Writes only node, runtime_instance, and flt_dsh_resource. Idempotent upserts.
// No enrollment token, no production host, no other table writes.
//
// Step 4 of the LAB runbook runs this before node-agent starts.
// The matrix runner repeats the same upserts inside ensureLabWorld (still idempotent).

import { isColonFingerprint } from './preflight-item182.mjs';

export const REQUIRED_NODE_ID = 'node.lab.182';
export const LAB_PG_HOST = '127.0.0.1';
export const LAB_PG_PORT = 15432;
export const LAB_PG_DB_NAME = 'mfg_governance_lab';
export const PREREG_CONFIRM = 'LAB182-ISOLATED-PREREG';
export const PREREG_TABLES = Object.freeze(['node', 'runtime_instance', 'flt_dsh_resource']);
export const BASELINE_COUNT_TABLES = Object.freeze([
  'policy',
  'market_listing',
  'market_grant',
  'market_session',
  'market_lease',
  'market_session_manifest',
  'task_run',
]);
export const QMS_TOOL_ID = 'tool.qms.search_quality_records';
export const QMS_LIFECYCLE = Object.freeze(['FROZEN', 'EVALUATED', 'APPROVED', 'PUBLISHED']);
export const ATTESTATION_DIGEST = `sha256:${'c'.repeat(64)}`;

export const DISCOVER_QMS_TOOL_SQL = `SELECT av.id, av.asset_id, av.version, av.content_digest, av.lifecycle_state, ad.tenant_id, ad.canonical_kind
       FROM asset_version av JOIN asset_definition ad ON ad.id = av.asset_id
      WHERE av.asset_id = $1 AND av.lifecycle_state = ANY($2::text[])
      ORDER BY av.created_at DESC, av.version DESC LIMIT 1`;

export const NODE_UPSERT_SQL = `INSERT INTO node (id, name, tenant_id, status, certificate_fingerprint, enrollment_status, revocation_epoch, last_seen)
     VALUES ($1,$2,$3,'active',$4,'enrolled',1,now())
     ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, tenant_id=EXCLUDED.tenant_id, status='active',
       certificate_fingerprint=EXCLUDED.certificate_fingerprint, enrollment_status='enrolled',
       revocation_epoch=1, last_seen=now()
     RETURNING id, tenant_id, revocation_epoch, certificate_fingerprint`;

export const RUNTIME_INSTANCE_UPSERT_SQL = `INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks, last_heartbeat)
     VALUES ($1,$2,'ready',true,now())
     ON CONFLICT (id) DO UPDATE SET node_id=EXCLUDED.node_id, status='ready', accept_new_tasks=true, last_heartbeat=now()`;

export const FLT_DSH_RESOURCE_UPSERT_SQL = `INSERT INTO flt_dsh_resource
       (resource_id, tenant_id, node_id, runtime_instance_id, display_name, registration_status, tenant_binding,
        node_public_key, attestation_digest, attested_at, attestation_expires_at, attestation_version, attestation_state,
        certificate_fingerprint, last_seen, last_heartbeat_at)
     VALUES ($1,$2,$3,$4,'LAB182 isolated resource','REGISTERED',$2,'lab182-node-key',$5,now(),now() + interval '1 day',1,'VALID',$6,now(),now())
     ON CONFLICT (resource_id) DO UPDATE SET tenant_id=EXCLUDED.tenant_id, node_id=EXCLUDED.node_id,
       runtime_instance_id=EXCLUDED.runtime_instance_id, registration_status='REGISTERED', tenant_binding=EXCLUDED.tenant_binding,
       attestation_state='VALID', certificate_fingerprint=EXCLUDED.certificate_fingerprint, last_seen=now(), last_heartbeat_at=now()`;

export function labNodeIds(env, nodeId = REQUIRED_NODE_ID) {
  return {
    nodeId,
    instanceId: String(env?.LAB_NODE_INSTANCE_ID || `dsh.lab182.${nodeId}`),
    resourceId: String(env?.LAB_NODE_RESOURCE_ID || `dshres.lab182.${nodeId}`),
  };
}

export function assertPreregTarget(input) {
  const errors = [];
  const nodeId = String(input?.nodeId || '');
  const tenantId = String(input?.tenantId || '');
  const fingerprint = String(input?.nodeFingerprint || '');
  const host = String(input?.host || '');
  const port = Number(input?.port);
  const database = String(input?.database || '');
  if (nodeId !== REQUIRED_NODE_ID) errors.push(`node id must be ${REQUIRED_NODE_ID}`);
  if (!tenantId || tenantId === 'node.win.1') errors.push('tenant id must come from the isolated QMS tool asset');
  if (!isColonFingerprint(fingerprint)) errors.push('certificate fingerprint must be uppercase colon SHA-256');
  if (host !== LAB_PG_HOST) errors.push(`database host must be ${LAB_PG_HOST}`);
  if (port !== LAB_PG_PORT) errors.push(`database port must be ${LAB_PG_PORT}`);
  if (database !== LAB_PG_DB_NAME) errors.push(`database name must be ${LAB_PG_DB_NAME}`);
  if (input?.enrollmentToken) errors.push('ENROLLMENT_TOKEN must not be used');
  if (!String(input?.instanceId || labNodeIds(input?.env, nodeId).instanceId)) errors.push('instance id is required');
  if (!String(input?.resourceId || labNodeIds(input?.env, nodeId).resourceId)) errors.push('resource id is required');
  if (errors.length) {
    const error = new Error(`LAB182 prereg refused: ${errors.join('; ')}`);
    error.code = 'LAB182_PREREG_REFUSED';
    throw error;
  }
}

export function preregStatements(input) {
  const nodeId = String(input.nodeId || REQUIRED_NODE_ID);
  const ids = labNodeIds(input.env, nodeId);
  const instanceId = String(input.instanceId || ids.instanceId);
  const resourceId = String(input.resourceId || ids.resourceId);
  assertPreregTarget({ ...input, nodeId, instanceId, resourceId });
  return [
    {
      table: 'node',
      sql: NODE_UPSERT_SQL,
      params: [nodeId, nodeId, input.tenantId, input.nodeFingerprint],
    },
    {
      table: 'runtime_instance',
      sql: RUNTIME_INSTANCE_UPSERT_SQL,
      params: [instanceId, nodeId],
    },
    {
      table: 'flt_dsh_resource',
      sql: FLT_DSH_RESOURCE_UPSERT_SQL,
      params: [resourceId, input.tenantId, nodeId, instanceId, ATTESTATION_DIGEST, input.nodeFingerprint],
    },
  ];
}

export function classifyPreregSql(sql) {
  const text = String(sql ?? '').replace(/\s+/g, ' ').trim();
  if (/^SELECT\b/i.test(text)) return { kind: 'read', table: null };
  const match = /^INSERT INTO ([a-z_]+)\b/i.exec(text);
  if (match && PREREG_TABLES.includes(match[1])) return { kind: 'prereg-write', table: match[1] };
  return { kind: 'forbidden', table: match?.[1] ?? null };
}

async function readBaselineCounts(q) {
  const counts = {};
  for (const table of BASELINE_COUNT_TABLES) {
    const { rows } = await q(`SELECT count(*)::int AS n FROM ${table}`, []);
    counts[table] = Number(rows?.[0]?.n);
  }
  return counts;
}

export async function applyLabNodePrereg(q, input) {
  const before = await readBaselineCounts(q);
  const statements = preregStatements(input);
  const writes = [];
  for (const statement of statements) {
    const classified = classifyPreregSql(statement.sql);
    if (classified.kind !== 'prereg-write') {
      throw new Error(`prereg refused non-upsert statement for ${statement.table}`);
    }
    await q(statement.sql, statement.params);
    writes.push(statement.table);
  }
  const after = await readBaselineCounts(q);
  const changed = BASELINE_COUNT_TABLES.filter((table) => before[table] !== after[table]);
  if (changed.length) {
    throw new Error(`prereg changed baseline counts: ${changed.join(',')}`);
  }
  return { before, after, writes, statements };
}

export function guardPreregInvocation({ confirm, envText = '', env = {} } = {}) {
  const errors = [];
  if (confirm !== PREREG_CONFIRM) errors.push('LAB182_PREREG_CONFIRM is required');
  if (/^\s*ENROLLMENT_TOKEN\s*=\s*\S+/m.test(envText) || env.ENROLLMENT_TOKEN) {
    errors.push('ENROLLMENT_TOKEN must be absent');
  }
  if (env.LAB_NODE_ID && env.LAB_NODE_ID !== REQUIRED_NODE_ID) errors.push(`LAB_NODE_ID must be ${REQUIRED_NODE_ID}`);
  if (env.LAB_PG_DB_NAME && env.LAB_PG_DB_NAME !== LAB_PG_DB_NAME) errors.push(`LAB_PG_DB_NAME must be ${LAB_PG_DB_NAME}`);
  if (env.LAB_PG_PORT && Number(env.LAB_PG_PORT) !== LAB_PG_PORT) errors.push(`LAB_PG_PORT must be ${LAB_PG_PORT}`);
  return errors;
}
