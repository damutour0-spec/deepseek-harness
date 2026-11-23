import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import Fastify from 'fastify';
import { authorizeAssignment, authorizeInstance, authorizeNode, authorizeTask, singleTenant, tenantScope } from '../src/fleet-auth.ts';
import { registerFleetV1 } from '../src/fleet-v1.ts';
import { registerEventsV1 } from '../src/events-v1.ts';

const previousAuthDisabled = process.env.AUTH_DISABLED;
afterEach(() => { process.env.AUTH_DISABLED = previousAuthDisabled; });
const production = () => { process.env.AUTH_DISABLED = 'false'; };
const code = async (fn) => {
  let captured;
  await assert.rejects(fn, (error) => { captured = error; return true; });
  return captured.code;
};

test('SSO tenant selector is constrained by authoritative memberships and default', async () => {
  production();
  const user = { auth: { userId: 'alice', tenantIds: ['plant-a', 'plant-b'], defaultTenantId: 'plant-a' } };
  assert.deepEqual(tenantScope(user), ['plant-a', 'plant-b']);
  assert.deepEqual(tenantScope(user, 'plant-b'), ['plant-b']);
  assert.equal(singleTenant(user), 'plant-a');
  assert.equal(singleTenant(user, 'plant-b'), 'plant-b');
  assert.equal(await code(async () => tenantScope(user, 'plant-c')), 'TENANT_ACCESS_DENIED');
  assert.equal(await code(async () => tenantScope({ auth: { userId: 'nobody', tenantIds: [] } })), 'TENANT_MEMBERSHIP_REQUIRED');
  const multi = { auth: { userId: 'alice', tenantIds: ['plant-a', 'plant-b'] } };
  assert.equal(await code(async () => singleTenant(multi)), 'TENANT_SELECTION_REQUIRED');
});

test('node tenant and object ownership fail closed across nodes and tenants', async () => {
  production();
  const own = { auth: { nodeId: 'node-a', tenantId: 'plant-a' } };
  assert.deepEqual(tenantScope(own), ['plant-a']);
  assert.equal(await code(async () => tenantScope(own, 'plant-b')), 'TENANT_ACCESS_DENIED');
  const nodeDb = { query: async () => ({ rows: [{ id: 'node-b', tenant_id: 'plant-b' }] }) };
  await assert.rejects(authorizeNode(nodeDb, own, 'node-b'), (error) => error.code === 'NODE_OBJECT_ACCESS_DENIED');
  const user = { auth: { userId: 'alice', tenantIds: ['plant-a'] } };
  await assert.rejects(authorizeNode(nodeDb, user, 'node-b'), (error) => error.code === 'TENANT_ACCESS_DENIED');
});

test('instance, Assignment and TaskRun ownership use the same node boundary', async () => {
  production();
  const own = { auth: { nodeId: 'node-a', tenantId: 'plant-a' } };
  const db = { query: async (sql) => {
    if (sql.includes('FROM runtime_assignments')) return { rows: [{ id: 'asg-a', runtime_instance_id: 'dsh-a', node_id: 'node-a', tenant_id: 'plant-a' }] };
    if (sql.includes('FROM task_run')) return { rows: [{ id: 'run-a', runtime_instance_id: 'dsh-a', node_id: 'node-a', tenant_id: 'plant-a' }] };
    return { rows: [{ id: 'dsh-a', node_id: 'node-a', tenant_id: 'plant-a' }] };
  } };
  assert.equal((await authorizeInstance(db, own, 'dsh-a', { nodeOnly: true })).node_id, 'node-a');
  assert.equal((await authorizeAssignment(db, own, 'asg-a', { nodeOnly: true })).id, 'asg-a');
  assert.equal((await authorizeTask(db, own, 'run-a', { nodeOnly: true })).id, 'run-a');
  const other = { auth: { nodeId: 'node-b', tenantId: 'plant-b' } };
  for (const authorize of [authorizeInstance, authorizeAssignment, authorizeTask]) {
    await assert.rejects(authorize(db, other, 'target', { nodeOnly: true }), (error) => error.code === 'NODE_OBJECT_ACCESS_DENIED');
  }
  await assert.rejects(authorizeTask(db, { auth: { userId: 'alice', tenantIds: ['plant-a'] } }, 'run-a', { nodeOnly: true }), (error) => error.code === 'NODE_IDENTITY_REQUIRED');
});

function routeHarness(auth, rows = {}) {
  const calls = [];
  const pool = { query: async (sql, args) => {
    calls.push({ sql, args });
    if (sql.includes('SELECT 1 FROM runtime_instance')) return { rows: [] };
    if (sql.includes('SELECT 1 FROM node')) return { rows: rows.node ? [{}] : [] };
    if (sql.includes('SELECT id,tenant_id FROM node')) return { rows: rows.node ? [rows.node] : [] };
    if (sql.includes('SELECT ri.id,ri.node_id,n.tenant_id')) return { rows: [rows.instance ?? { id: 'dsh-a', node_id: 'node-a', tenant_id: 'plant-a' }] };
    if (sql.includes('FROM task_run t JOIN runtime_instance')) return { rows: [rows.task ?? { id: 'run-a', runtime_instance_id: 'dsh-a', assignment_id: 'asg-a', node_id: 'node-a', tenant_id: 'plant-a' }] };
    if (sql.includes('FROM runtime_assignments a JOIN runtime_instance')) return { rows: [rows.assignment ?? { id: 'asg-a', runtime_instance_id: 'dsh-a', node_id: 'node-a', tenant_id: 'plant-a' }] };
    if (sql.startsWith('UPDATE runtime_instance SET observed_artifact_id')) return { rows: [{ id: 'dsh-a', node_id: 'node-a', status: 'ready' }] };
    if (sql.startsWith('UPDATE runtime_instance SET desired_release_id')) return { rows: [{ id: 'dsh-a', node_id: 'node-a', desired_release_id: 'rel-a' }] };
    if (sql.startsWith('SELECT * FROM task_run WHERE id=')) return { rows: [{ id: 'run-a', runtime_instance_id: 'dsh-a', status: 'DISPATCHING' }] };
    if (sql.startsWith('UPDATE task_run SET status=')) return { rows: [{ id: 'run-a', status: args[0] }] };
    if (sql.includes('INSERT INTO enrollment_tokens')) return { rows: [{}] };
    if (sql.includes('FROM package_release WHERE id=')) {
      if (rows.release === null) return { rows: [] };
      return { rows: [rows.release ?? { id: args?.[0] ?? 'rel-a', status: 'APPROVED' }] };
    }
    return { rows: [] };
  } };
  return { calls, pool };
}

async function routeApp(auth, rows) {
  production();
  const harness = routeHarness(auth, rows);
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => { req.auth = typeof auth === 'function' ? auth(req) : auth; });
  registerFleetV1(app, harness.pool);
  await app.ready();
  return { app, calls: harness.calls };
}

test('Fleet routes reject cross-node heartbeat and task completion before mutation', async () => {
  const { app, calls } = await routeApp({ nodeId: 'node-b', tenantId: 'plant-b' });
  try {
    const heartbeat = await app.inject({ method: 'POST', url: '/api/v1/runtime-instances/dsh-a/heartbeat', payload: { status: 'ready' } });
    assert.equal(heartbeat.statusCode, 403);
    assert.equal(heartbeat.json().error.code, 'NODE_OBJECT_ACCESS_DENIED');
    const completed = await app.inject({ method: 'POST', url: '/api/v1/task-runs/run-a/complete', payload: { result: { forged: true } } });
    assert.equal(completed.statusCode, 403);
    assert.equal(completed.json().error.code, 'NODE_OBJECT_ACCESS_DENIED');
    assert.equal(calls.some((call) => call.sql.startsWith('UPDATE runtime_instance SET observed_artifact_id')), false);
    assert.equal(calls.some((call) => call.sql.startsWith('UPDATE task_run SET status=')), false);
  } finally { await app.close(); }
});

test('Fleet routes allow owning node heartbeat but require humans for DesiredState', async () => {
  const { app } = await routeApp({ nodeId: 'node-a', tenantId: 'plant-a' });
  try {
    const heartbeat = await app.inject({ method: 'POST', url: '/api/v1/runtime-instances/dsh-a/heartbeat', payload: { status: 'ready', acceptNewTasks: true } });
    assert.equal(heartbeat.statusCode, 200, heartbeat.body);
    const desired = await app.inject({ method: 'PUT', url: '/api/v1/runtime-instances/dsh-a/desired', payload: { desiredReleaseId: 'rel-a' } });
    assert.equal(desired.statusCode, 401);
    assert.equal(desired.json().error.code, 'HUMAN_IDENTITY_REQUIRED');
  } finally { await app.close(); }
});

test('Fleet routes enforce SSO tenant scope for management and list queries', async () => {
  const { app, calls } = await routeApp({ userId: 'alice', tenantIds: ['plant-a'], defaultTenantId: 'plant-a', roles: ['operator'] });
  try {
    const desired = await app.inject({ method: 'PUT', url: '/api/v1/runtime-instances/dsh-a/desired', payload: { desiredReleaseId: 'rel-a', acceptNewTasks: true } });
    assert.equal(desired.statusCode, 200, desired.body);
    const cross = await app.inject({ method: 'GET', url: '/api/v1/runtime-instances?tenantId=plant-b' });
    assert.equal(cross.statusCode, 403);
    assert.equal(cross.json().error.code, 'TENANT_ACCESS_DENIED');
    const list = await app.inject({ method: 'GET', url: '/api/v1/runtime-instances?tenantId=plant-a' });
    assert.equal(list.statusCode, 200);
    const listQuery = calls.find((call) => call.sql.includes('LEFT JOIN package_release'));
    assert.deepEqual(listQuery.args[0], ['plant-a']);
  } finally { await app.close(); }
});

test('enrollment tenant is derived from SSO identity rather than caller input', async () => {
  const { app, calls } = await routeApp({ userId: 'alice', tenantIds: ['plant-a'], defaultTenantId: 'plant-a' });
  try {
    const rejected = await app.inject({ method: 'POST', url: '/api/v1/enrollment-tokens', payload: { nodeId: 'node-new', tenantId: 'plant-b' } });
    assert.equal(rejected.statusCode, 403);
    const accepted = await app.inject({ method: 'POST', url: '/api/v1/enrollment-tokens', payload: { nodeId: 'node-new', tenantId: 'plant-a' } });
    assert.equal(accepted.statusCode, 200, accepted.body);
    const insert = calls.find((call) => call.sql.includes('INSERT INTO enrollment_tokens'));
    assert.equal(insert.args[1], 'plant-a');
  } finally { await app.close(); }
});

test('multi-tenant admin cannot move an existing node with an enrollment token', async () => {
  const { app, calls } = await routeApp(
    { userId: 'alice', tenantIds: ['plant-a', 'plant-b'], defaultTenantId: 'plant-a', roles: ['admin'] },
    { node: { id: 'node-a', tenant_id: 'plant-a' } },
  );
  try {
    const response = await app.inject({ method: 'POST', url: '/api/v1/enrollment-tokens', payload: { nodeId: 'node-a', tenantId: 'plant-b' } });
    assert.equal(response.statusCode, 403);
    assert.equal(response.json().error.code, 'TENANT_ACCESS_DENIED');
    assert.equal(calls.some((call) => call.sql.includes('INSERT INTO enrollment_tokens')), false);
  } finally { await app.close(); }
});

test('development mode retains existing unauthenticated runtime regression contract', async () => {
  process.env.AUTH_DISABLED = 'true';
  const harness = routeHarness({});
  const app = Fastify({ logger: false });
  registerFleetV1(app, harness.pool);
  await app.ready();
  try {
    const response = await app.inject({ method: 'POST', url: '/api/v1/runtime-instances/dsh-a/heartbeat', payload: { status: 'ready' } });
    assert.equal(response.statusCode, 200, response.body);
  } finally { await app.close(); }
});

test('event ingestion rejects cross-node and forged tenant before any event insert', async () => {
  production();
  const harness = routeHarness({ nodeId: 'node-b', tenantId: 'plant-b' });
  harness.pool.connect = async () => ({ query: harness.pool.query, release: () => {} });
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => { req.auth = { nodeId: 'node-b', tenantId: 'plant-b' }; });
  registerFleetV1(app, harness.pool);
  registerEventsV1(app, harness.pool);
  await app.ready();
  const calls = harness.calls;
  try {
    const response = await app.inject({ method: 'POST', url: '/api/v1/events', payload: {
      eventId: 'evt-cross-node', eventType: 'task.completed', runtimeInstanceId: 'dsh-a', taskRunId: 'run-a',
    } });
    assert.equal(response.statusCode, 403);
    assert.equal(response.json().error.code, 'NODE_OBJECT_ACCESS_DENIED');
    assert.equal(calls.some((call) => call.sql.includes('INSERT INTO normalized_run_event')), false);
  } finally { await app.close(); }
});

test('owning node event identity is server-derived and event lists remain tenant scoped', async () => {
  production();
  const harness = routeHarness({ nodeId: 'node-a', tenantId: 'plant-a' });
  harness.pool.connect = async () => ({ query: harness.pool.query, release: () => {} });
  const app = Fastify({ logger: false });
  app.addHook('onRequest', async (req) => { req.auth = { nodeId: 'node-a', tenantId: 'plant-a' }; });
  registerFleetV1(app, harness.pool);
  registerEventsV1(app, harness.pool);
  await app.ready();
  try {
    const forged = await app.inject({ method: 'POST', url: '/api/v1/events', payload: {
      eventId: 'evt-forged-tenant', eventType: 'task.heartbeat', runtimeInstanceId: 'dsh-a', tenantId: 'plant-b',
    } });
    assert.equal(forged.statusCode, 403);
    assert.equal(forged.json().error.code, 'EVENT_TENANT_MISMATCH');
    const accepted = await app.inject({ method: 'POST', url: '/api/v1/events', payload: {
      eventId: 'evt-owned', eventType: 'task.heartbeat', runtimeInstanceId: 'dsh-a',
    } });
    assert.equal(accepted.statusCode, 200, accepted.body);
    const insert = harness.calls.find((call) => call.sql.includes('INSERT INTO normalized_run_event'));
    assert.equal(insert.args[3], 'plant-a');
    assert.equal(insert.args[4], 'node-a');
    const cross = await app.inject({ method: 'GET', url: '/api/v1/events?tenantId=plant-b' });
    assert.equal(cross.statusCode, 403);
    const list = await app.inject({ method: 'GET', url: '/api/v1/events' });
    assert.equal(list.statusCode, 200);
    const query = harness.calls.find((call) => call.sql.includes('FROM normalized_run_event WHERE'));
    assert.deepEqual(query.args, ['node-a']);
  } finally { await app.close(); }
});

test('DesiredState rejects unknown fields and non-deployable releases', async () => {
  const { app, calls } = await routeApp(
    { userId: 'alice', tenantIds: ['plant-a'], defaultTenantId: 'plant-a', roles: ['operator'] },
    { release: { id: 'rel.rejected', status: 'REJECTED' } },
  );
  try {
    const unknown = await app.inject({
      method: 'PUT', url: '/api/v1/runtime-instances/dsh-a/desired',
      payload: { releaseId: 'rel.rejected' },
    });
    assert.equal(unknown.statusCode, 400, unknown.body);
    assert.equal(unknown.json().error.code, 'DESIRED_STATE_UNKNOWN_FIELD');
    assert.equal(calls.some((call) => call.sql.startsWith('UPDATE runtime_instance SET desired_release_id')), false);

    const rejected = await app.inject({
      method: 'PUT', url: '/api/v1/runtime-instances/dsh-a/desired',
      payload: { desiredReleaseId: 'rel.rejected', acceptNewTasks: true },
    });
    assert.equal(rejected.statusCode, 409, rejected.body);
    assert.equal(rejected.json().error.code, 'RELEASE_NOT_DEPLOYABLE');
    assert.equal(calls.some((call) => call.sql.startsWith('UPDATE runtime_instance SET desired_release_id')), false);
  } finally { await app.close(); }

  const missing = await routeApp(
    { userId: 'alice', tenantIds: ['plant-a'], defaultTenantId: 'plant-a', roles: ['operator'] },
    { release: null },
  );
  try {
    const notFound = await missing.app.inject({
      method: 'PUT', url: '/api/v1/runtime-instances/dsh-a/desired',
      payload: { desiredReleaseId: 'rel.missing' },
    });
    assert.equal(notFound.statusCode, 404, notFound.body);
    assert.equal(notFound.json().error.code, 'RELEASE_NOT_FOUND');
    assert.equal(missing.calls.some((call) => call.sql.startsWith('UPDATE runtime_instance SET desired_release_id')), false);
  } finally { await missing.app.close(); }
});
