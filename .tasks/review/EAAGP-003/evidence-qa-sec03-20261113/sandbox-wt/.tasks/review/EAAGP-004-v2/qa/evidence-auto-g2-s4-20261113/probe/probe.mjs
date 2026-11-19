// QA 只读探针：G2 反向验证（变异体）+ S4 未覆盖点。只读被验文件；PG 数据目录放在本目录。
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { isDeepStrictEqual } from 'node:util';

const GOV = 'E:/work/deepseek harness/governance/';
const HERE = fileURLToPath(new URL('./', import.meta.url));
const req = createRequire(GOV + 'package.json');
const imp = (m) => import(pathToFileURL(req.resolve(m)).href);
const Fastify = (await imp('fastify')).default;
const EmbeddedPostgres = (await imp('embedded-postgres')).default;
const pgm = await imp('pg'); const { Client, Pool } = pgm.default ?? pgm;
const D = await import(pathToFileURL(GOV + 'src/automation/dispatch.ts').href);
const variants = {
  M0_control: await import(new URL('./flt-m0.ts', import.meta.url).href),
  M1_flt_filter_removed: await import(new URL('./flt-m1.ts', import.meta.url).href),
  M2_flt_filter_and_auto_guard_removed: await import(new URL('./flt-m2.ts', import.meta.url).href),
};
const freePort = () => new Promise((res, rej) => { const s = createServer(); s.unref(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
const PORT = await freePort();
const USER = 'mfg', PASS = 'mfg', DB = 'qa_probe', TENANT = 'tenant-a', TENANT_B = 'tenant-b', RUNTIME = 'dsh.a';
const dataDir = `${HERE}pgdata-qa-probe-${process.pid}`;
const out = { pgPort: PORT, dataDir, g2: {}, g2_flt_unknown_after_invoked: null, s4: {} };
const epg = new EmbeddedPostgres({ databaseDir: dataDir, user: USER, password: PASS, port: PORT, persistent: false });
await epg.initialise(); await epg.start(); await epg.createDatabase(DB);
let pool;
try {
  const c = new Client({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB }); await c.connect();
  const { migrations } = await import(pathToFileURL(GOV + 'db/migrations.mjs').href);
  for (const f of migrations) for (const st of readFileSync(GOV + 'db/' + f, 'utf8').replace(/--[^\n]*/g, '').split(';').map((x) => x.trim()).filter(Boolean)) await c.query(st);
  await c.query(`INSERT INTO node (id, name, tenant_id, status) VALUES ('node.a','qa-probe',$1,'registered')`, [TENANT]);
  await c.query(`INSERT INTO runtime_instance (id, node_id, status, accept_new_tasks) VALUES ($1,'node.a','ready',true)`, [RUNTIME]);
  await c.end();
  pool = new Pool({ host: 'localhost', port: PORT, user: USER, password: PASS, database: DB, max: 4 });

  const mkApp = async (flt, authFn) => {
    const a = Fastify({ logger: false });
    a.addHook('onRequest', async (r) => { r.auth = authFn(r); });
    D.registerAutomationDispatch(a, pool);
    if (flt) flt.registerFltToolEvents(a, pool);
    await a.ready(); return a;
  };
  const opAuth = (r) => {
    const t = String(r.headers['x-tenant'] ?? TENANT);
    if (r.headers['x-node']) return { nodeId: 'node.a', tenantId: t };
    return { userId: 'u.auto', roles: ['automation-operator'], tenantIds: [t], defaultTenantId: t };
  };
  const outboxOf = async (k, e) => (await pool.query('SELECT payload FROM outbox_events WHERE aggregate_id=$1 AND event_type=$2 ORDER BY available_at, id', [k, e])).rows.map((r) => r.payload);
  const check = (fn) => { try { fn(); return 'PASS'; } catch (e) { return 'FAIL: ' + String(e.message).split('\n')[0].slice(0, 160); } };

  // ---- G2 反向验证 ----
  for (const [name, flt] of Object.entries(variants)) {
    const app = await mkApp(flt, opAuth);
    const inj = (o) => app.inject({ ...o, headers: { ...(o.headers ?? {}) } });
    const sub = `sub.qa.g2.${name}`;
    const cr = await inj({ method: 'POST', url: '/api/v1/automation/dispatches', payload: { subscriptionId: sub, subscriptionRevision: 1, triggerType: 'SCHEDULE', dedupKey: sub, bucket: 'b' } });
    const key = cr.json().dispatch.dispatch_key;
    const runId = (await inj({ method: 'POST', url: `/api/v1/automation/dispatches/${key}/dispatch`, payload: { runtimeInstanceId: RUNTIME } })).json().runId;
    const t = Date.now(); const at = (s) => new Date(t + s * 1000).toISOString();
    const ev = (p) => inj({ method: 'POST', url: '/api/v1/market/dsh/tool-events', headers: { 'x-node': '1' }, payload: { runtimeInstanceId: RUNTIME, taskRunId: runId, ...p } });
    await ev({ eventId: `e.${name}.a.s`, toolCallId: 'a', toolId: 'pwsh', phase: 'STARTED', sequence: 1, occurredAt: at(1) });
    await ev({ eventId: `e.${name}.a.f`, toolCallId: 'a', toolId: 'pwsh', phase: 'FINISHED', resultCode: 'SUCCESS', sequence: 2, occurredAt: at(2) });
    const before = (await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [key])).rows[0];
    const b = await ev({ eventId: `e.${name}.b.f`, toolCallId: 'b', toolId: 'pwsh', phase: 'FINISHED', resultCode: 'FAILED', sequence: 4, occurredAt: at(4) });
    const row = (await pool.query('SELECT * FROM market_trigger_dispatch WHERE dispatch_key=$1', [key])).rows[0];
    const audits = await outboxOf(key, 'automation.dispatch.tool_state_synced');
    await pool.query("UPDATE market_trigger_dispatch SET status='REJECTED', last_error='EVT_RUN_FAILED' WHERE dispatch_key=$1", [key]);
    const retry = await inj({ method: 'POST', url: `/api/v1/automation/dispatches/${key}/retry`, payload: { runtimeInstanceId: RUNTIME } });
    out.g2[name] = {
      pre_flt_state_NOT_INVOKED: check(() => assert.equal(b.json().state.state, 'NOT_INVOKED')),
      tool_state_INVOKED: check(() => assert.equal(row.tool_state, 'INVOKED')),
      NEW_row_deepEqual_incl_updated_at: check(() => assert.deepEqual(row, before)),
      NEW_exactly_two_APPLIED: check(() => assert.deepEqual(audits.map((a) => [a.result, a.from, a.to]), [['APPLIED', 'NOT_INVOKED', 'INVOKED_RESULT_UNKNOWN'], ['APPLIED', 'INVOKED_RESULT_UNKNOWN', 'INVOKED']])),
      OLD_some_REJECTED_REGRESSION_to_NOT_INVOKED: check(() => assert.ok(audits.some((a) => a.result === 'REJECTED_REGRESSION' && a.to === 'NOT_INVOKED'))),
      retry_409_DISPATCH_TOOL_INVOKED: check(() => { assert.equal(retry.statusCode, 409); assert.equal(retry.json().error, 'DISPATCH_TOOL_INVOKED'); }),
      observed_audits: audits.map((a) => `${a.result}:${a.from}->${a.to}`),
      observed_tool_state: row.tool_state,
    };
    await app.close();
  }
  // FLT 路径仍可能产生的回退：INVOKED 后新调用 c 只有 STARTED → INVOKED_RESULT_UNKNOWN（被验代码 M0 不变）
  {
    const app = await mkApp(variants.M0_control, opAuth);
    const inj = (o) => app.inject(o);
    const cr = await inj({ method: 'POST', url: '/api/v1/automation/dispatches', payload: { subscriptionId: 'sub.qa.unk', subscriptionRevision: 1, triggerType: 'SCHEDULE', dedupKey: 'unk', bucket: 'b' } });
    const key = cr.json().dispatch.dispatch_key;
    const runId = (await inj({ method: 'POST', url: `/api/v1/automation/dispatches/${key}/dispatch`, payload: { runtimeInstanceId: RUNTIME } })).json().runId;
    const t = Date.now(); const at = (s) => new Date(t + s * 1000).toISOString();
    const ev = (p) => inj({ method: 'POST', url: '/api/v1/market/dsh/tool-events', headers: { 'x-node': '1' }, payload: { runtimeInstanceId: RUNTIME, taskRunId: runId, ...p } });
    await ev({ eventId: 'u.a.s', toolCallId: 'a', phase: 'STARTED', sequence: 1, occurredAt: at(1) });
    await ev({ eventId: 'u.a.f', toolCallId: 'a', phase: 'FINISHED', resultCode: 'SUCCESS', sequence: 2, occurredAt: at(2) });
    const c3 = await ev({ eventId: 'u.c.s', toolCallId: 'c', phase: 'STARTED', sequence: 3, occurredAt: at(3) });
    const row = (await pool.query('SELECT tool_state FROM market_trigger_dispatch WHERE dispatch_key=$1', [key])).rows[0];
    out.g2_flt_unknown_after_invoked = { flt_state: c3.json().state.state, tool_state: row.tool_state, audits: (await outboxOf(key, 'automation.dispatch.tool_state_synced')).map((a) => `${a.result}:${a.from}->${a.to}`) };
    await app.close();
  }

  // ---- S4 补充探针（原始代码）----
  const opApp = await mkApp(null, opAuth);
  const mk = async (tenant, sub) => (await opApp.inject({ method: 'POST', url: '/api/v1/automation/dispatches', headers: { 'x-tenant': tenant }, payload: { subscriptionId: sub, subscriptionRevision: 1, triggerType: 'SCHEDULE', dedupKey: sub, bucket: 'b' } })).json().dispatch;
  const other = await mk(TENANT_B, 'sub.qa.s4.b');
  await pool.query(`UPDATE market_trigger_dispatch SET status='REJECTED', attempt_no=1, dead_letter_id='dl_qa', dead_letter_reason='RETRY_EXHAUSTED', dead_letter_at=now() WHERE dispatch_key=$1`, [other.dispatch_key]);
  const adminAuth = (tenantIds) => () => ({ userId: 'u.qa.admin', roles: ['admin'], tenantIds, defaultTenantId: tenantIds[0] });
  const admin = await mkApp(null, adminAuth([TENANT]));
  const ai = (method, url, payload) => admin.inject({ method, url, payload });
  const cmp = {};
  for (const [op, body] of [['dispatch', { runtimeInstanceId: RUNTIME }], ['retry', { runtimeInstanceId: RUNTIME }], ['replay', { runtimeInstanceId: RUNTIME, reason: 'x' }], ['replay(无理由)', { runtimeInstanceId: RUNTIME }], ['tool-state', { toolState: 'INVOKED', reason: 'x' }], ['tool-state(无理由)', { toolState: 'INVOKED' }]]) {
    const path = op.replace(/\(.*\)/, '');
    const x = await ai('POST', `/api/v1/automation/dispatches/${other.dispatch_key}/${path}`, body);
    const n = await ai('POST', `/api/v1/automation/dispatches/dk_qa_never_exists/${path}`, body);
    cmp[op] = { crossTenant: [x.statusCode, x.body], nonexistent: [n.statusCode, n.body], identical: x.statusCode === n.statusCode && isDeepStrictEqual(x.json(), n.json()) };
  }
  out.s4.cross_vs_nonexistent_404 = cmp;
  out.s4.authz_rows_for_nonexistent = (await pool.query("SELECT count(*)::int n FROM authz_log WHERE resource='automation_dispatch:dk_qa_never_exists'")).rows[0].n;
  out.s4.authz_rows_cross = (await pool.query('SELECT action, data_scope FROM authz_log WHERE resource=$1 ORDER BY id', [`automation_dispatch:${other.dispatch_key}`])).rows.map((r) => [r.action, JSON.parse(r.data_scope)]);
  const sel = {};
  for (const [label, method, url, payload] of [
    ['list', 'GET', `/api/v1/automation/dispatches?tenantId=${TENANT_B}`],
    ['create', 'POST', `/api/v1/automation/dispatches?tenantId=${TENANT_B}`, { subscriptionId: 'sub.qa.sel', subscriptionRevision: 1, triggerType: 'SCHEDULE', dedupKey: 'sel', bucket: 'b' }],
    ['ttl-sweep', 'POST', `/api/v1/automation/dispatches/ttl-sweep?tenantId=${TENANT_B}`, {}],
    ['dispatch(按 key + 选择器)', 'POST', `/api/v1/automation/dispatches/${other.dispatch_key}/dispatch?tenantId=${TENANT_B}`, { runtimeInstanceId: RUNTIME }],
  ]) { const r = await ai(method, url, payload); sel[label] = [r.statusCode, r.json().error]; }
  out.s4.selector_denied = sel;
  out.s4.selector_authz_rows = (await pool.query("SELECT action, resource, data_scope FROM authz_log WHERE user_id='u.qa.admin' AND data_scope LIKE '%requestedTenant%' ORDER BY id")).rows.map((r) => [r.action, r.resource, JSON.parse(r.data_scope)]);
  out.s4.selector_leak_rows = (await pool.query("SELECT count(*)::int n FROM market_trigger_dispatch WHERE subscription_id='sub.qa.sel'")).rows[0].n;
  const bodyT = await ai('POST', '/api/v1/automation/dispatches', { subscriptionId: 'sub.qa.body', subscriptionRevision: 1, triggerType: 'SCHEDULE', dedupKey: 'body', bucket: 'b', tenantId: TENANT_B });
  out.s4.body_tenantId_ignored = [bodyT.statusCode, bodyT.json().dispatch?.tenant_id];
  await admin.close();
  const admin0 = await mkApp(null, adminAuth([]));
  const r0 = await admin0.inject({ method: 'GET', url: '/api/v1/automation/dispatches' });
  out.s4.admin_without_membership_list = [r0.statusCode, r0.json().error];
  await admin0.close(); await opApp.close();
} finally {
  await pool?.end().catch(() => {});
  await epg.stop().catch(() => {});
}
writeFileSync(HERE + 'probe-result.json', JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));