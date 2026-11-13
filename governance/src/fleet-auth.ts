import type { Pool } from 'pg';

type Db = Pick<Pool, 'query'>;
type Identity = {
  userId?: string;
  nodeId?: string;
  serviceId?: string;
  serviceTenantId?: string;
  tenantId?: string;
  tenantIds?: string[];
  defaultTenantId?: string;
  roles?: string[];
};

const disabled = () => process.env.AUTH_DISABLED === 'true';
const identity = (req: any): Identity => req.auth ?? {};
const deny = (code: string, message: string, status = 403): never => {
  throw { status, code, message };
};

export function requireUser(req: any): void {
  if (disabled()) return;
  if (!identity(req).userId) deny('HUMAN_IDENTITY_REQUIRED', 'this operation requires an authenticated user', 401);
}

export function requireNode(req: any): void {
  if (disabled()) return;
  if (!identity(req).nodeId) deny('NODE_IDENTITY_REQUIRED', 'this operation requires a verified node certificate', 401);
}

/** Query tenantId is only a selector; authoritative scope comes from the authenticated identity. */
export function tenantScope(req: any, requested?: unknown): string[] {
  if (disabled()) return typeof requested === 'string' && requested ? [requested] : [];
  if (requested !== undefined && (typeof requested !== 'string' || !requested)) deny('TENANT_ID_INVALID', 'tenantId must be a non-empty string', 400);
  const requestedTenant = requested as string | undefined;
  const auth = identity(req);
  if (auth.serviceId) {
    const serviceTenant = auth.serviceTenantId ?? process.env.SERVICE_TENANT_ID ?? 'default';
    if (requestedTenant && requestedTenant !== serviceTenant) deny('TENANT_ACCESS_DENIED', 'service principal cannot select another tenant');
    return [serviceTenant];
  }
  if (auth.nodeId) {
    const nodeTenant = auth.tenantId;
    if (!nodeTenant) deny('NODE_TENANT_REQUIRED', 'enrolled node has no authoritative tenant');
    if (requestedTenant && requestedTenant !== nodeTenant) deny('TENANT_ACCESS_DENIED', 'node cannot select another tenant');
    return [nodeTenant!];
  }
  requireUser(req);
  const tenants = Array.isArray(auth.tenantIds) ? [...new Set(auth.tenantIds.filter((item) => typeof item === 'string' && item))] : [];
  if (!tenants.length) deny('TENANT_MEMBERSHIP_REQUIRED', 'SSO user has no tenant membership');
  if (requestedTenant && !tenants.includes(requestedTenant)) deny('TENANT_ACCESS_DENIED', 'SSO user is not a member of the requested tenant');
  return requestedTenant ? [requestedTenant] : tenants;
}

export function singleTenant(req: any, requested?: unknown): string {
  const tenants = tenantScope(req, requested);
  if (disabled()) return tenants[0] ?? 'default';
  if (tenants.length === 1) return tenants[0]!;
  const defaultTenant = identity(req).defaultTenantId;
  if (!requested && defaultTenant && tenants.includes(defaultTenant)) return defaultTenant;
  return deny('TENANT_SELECTION_REQUIRED', 'tenantId is required when the identity has multiple tenants and no default', 400);
}

function assertRowAccess(req: any, row: any, nodeId: string, tenantId: string): void {
  if (disabled()) return;
  const auth = identity(req);
  if (auth.serviceId) {
    const serviceTenant = auth.serviceTenantId ?? process.env.SERVICE_TENANT_ID ?? 'default';
    if (serviceTenant !== tenantId) deny('TENANT_ACCESS_DENIED', 'service principal is not authorized for this tenant');
    return;
  }
  if (auth.nodeId) {
    if (auth.nodeId !== nodeId) deny('NODE_OBJECT_ACCESS_DENIED', 'verified node identity does not own the target object');
    return;
  }
  requireUser(req);
  tenantScope(req, tenantId);
}

export async function authorizeNode(db: Db, req: any, id: string, options: { nodeOnly?: boolean } = {}): Promise<any> {
  if (options.nodeOnly) requireNode(req);
  const { rows } = await db.query('SELECT id,tenant_id FROM node WHERE id=$1', [id]);
  if (!rows[0]) deny('NODE_NOT_FOUND', 'node not found', 404);
  assertRowAccess(req, rows[0], rows[0].id, rows[0].tenant_id);
  return rows[0];
}

export async function authorizeInstance(db: Db, req: any, id: string, options: { nodeOnly?: boolean } = {}): Promise<any> {
  if (options.nodeOnly) requireNode(req);
  const { rows } = await db.query('SELECT ri.id,ri.node_id,n.tenant_id FROM runtime_instance ri JOIN node n ON n.id=ri.node_id WHERE ri.id=$1', [id]);
  if (!rows[0]) deny('INSTANCE_NOT_FOUND', 'instance not found', 404);
  assertRowAccess(req, rows[0], rows[0].node_id, rows[0].tenant_id);
  return rows[0];
}

export async function authorizeAssignment(db: Db, req: any, id: string, options: { nodeOnly?: boolean } = {}): Promise<any> {
  if (options.nodeOnly) requireNode(req);
  const { rows } = await db.query(`SELECT a.id,a.runtime_instance_id,ri.node_id,n.tenant_id
    FROM runtime_assignments a JOIN runtime_instance ri ON ri.id=a.runtime_instance_id
    JOIN node n ON n.id=ri.node_id WHERE a.id=$1`, [id]);
  if (!rows[0]) deny('ASSIGNMENT_NOT_FOUND', 'runtime assignment not found', 404);
  assertRowAccess(req, rows[0], rows[0].node_id, rows[0].tenant_id);
  return rows[0];
}

export async function authorizeTask(db: Db, req: any, id: string, options: { nodeOnly?: boolean } = {}): Promise<any> {
  if (options.nodeOnly) requireNode(req);
  const { rows } = await db.query(`SELECT t.id,t.runtime_instance_id,t.assignment_id,ri.node_id,n.tenant_id
    FROM task_run t JOIN runtime_instance ri ON ri.id=t.runtime_instance_id
    JOIN node n ON n.id=ri.node_id WHERE t.id=$1`, [id]);
  if (!rows[0]) deny('RUN_NOT_FOUND', 'task run not found', 404);
  assertRowAccess(req, rows[0], rows[0].node_id, rows[0].tenant_id);
  return rows[0];
}

export async function authorizeSnapshot(db: Db, req: any, id: string): Promise<any> {
  const { rows } = await db.query(`SELECT cs.id,t.id AS task_run_id,ri.node_id,n.tenant_id
    FROM context_snapshots cs JOIN task_run t ON t.id=cs.task_run_id
    JOIN runtime_instance ri ON ri.id=t.runtime_instance_id
    JOIN node n ON n.id=ri.node_id WHERE cs.id=$1`, [id]);
  if (!rows[0]) deny('CONTEXT_SNAPSHOT_NOT_FOUND', 'context snapshot not found', 404);
  assertRowAccess(req, rows[0], rows[0].node_id, rows[0].tenant_id);
  return rows[0];
}
