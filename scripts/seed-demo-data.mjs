#!/usr/bin/env node
// EAAGP-001 Demo local seed data.
// Usage (repo root): node scripts/seed-demo-data.mjs
// Requires the governance API. Default BASE_URL=http://localhost:3000.
// Creates local drafts/documents only. It does not connect to a real MySQL.
// A failed test-connection is an expected controlled result.
// Each run uses a timestamp suffix. Results are printed from actual HTTP statuses.

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const stamp = Date.now().toString(36);
const results = [];

async function call(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try { json = await res.json(); } catch { /* non-json */ }
  return { status: res.status, json };
}

function note(step, status, detail) {
  const row = { step, status, detail };
  results.push(row);
  const mark = status === 'ok' ? 'OK' : status === 'controlled' ? 'CONTROLLED' : 'FAIL';
  console.log('  [' + mark + '] ' + step + ' - ' + detail);
  return row;
}

async function createAssetAndDraft(kind, name) {
  const id = kind + '.demo.' + stamp;
  const a = await call('POST', '/api/v1/assets', { id, kind, name, owner: 'demo-user' });
  if (![200, 201].includes(a.status)) {
    note('create ' + kind + ' asset', 'fail', 'HTTP ' + a.status);
    return { id, draftId: null };
  }
  const d = await call('POST', '/api/v1/assets/' + encodeURIComponent(id) + '/drafts', { content: {} });
  const draftId = d.json && d.json.id;
  if (!draftId || ![200, 201].includes(d.status)) {
    note('create ' + kind + ' draft', 'fail', 'HTTP ' + d.status);
    return { id, draftId: null, revision: null };
  }
  note('create ' + kind + ' asset+draft', 'ok', 'asset=' + id + ' draft=' + draftId + ' HTTP ' + d.status);
  return { id, draftId, revision: (d.json && (d.json.revision || (d.json.draft && d.json.draft.revision))) || null };
}

async function main() {
  console.log('EAAGP-001 seed-demo-data  BASE=' + BASE + '  stamp=' + stamp + '\n');
  let health;
  try {
    health = await fetch(BASE + '/healthz');
  } catch (err) {
    console.error('Cannot reach governance API ' + BASE + ': ' + err.message);
    console.error('Start the stack as described in demo-script section 0.1, or set BASE_URL, then retry.');
    process.exit(1);
  }
  if (!health.ok) {
    console.error('governance healthz HTTP ' + health.status + ', stop.');
    process.exit(1);
  }
  note('healthz', 'ok', 'HTTP ' + health.status);

  const connector = await call('POST', '/api/v1/connectors', {
    name: 'manufacturing-mysql-' + stamp,
    type: 'MySQL',
    host: '192.168.1.100',
    port: 3306,
    database: 'mes_production',
    owner: 'demo',
  });
  const connectorId = connector.json && (connector.json.id || (connector.json.connector && connector.json.connector.id));
  if (connectorId && [200, 201].includes(connector.status)) {
    note('create connector draft', 'ok', 'id=' + connectorId + ' HTTP ' + connector.status);
    const test = await call('POST', '/api/v1/connectors/' + encodeURIComponent(connectorId) + '/test-connection', {});
    const testKind = [200, 201].includes(test.status) ? 'ok' : [400, 422, 502, 503].includes(test.status) ? 'controlled' : 'fail';
    note('test-connection', testKind, 'HTTP ' + test.status + ' (controlled failure is expected without a real MySQL)');
  } else {
    note('create connector draft', 'fail', 'HTTP ' + connector.status);
  }

  await createAssetAndDraft('schema', 'work-orders-schema');
  const ontology = await createAssetAndDraft('ontology', 'manufacturing-ontology');
  if (ontology.draftId) {
    const ot = await call('POST', '/api/v1/ontology-studio/drafts/' + encodeURIComponent(ontology.draftId) + '/object-types', {
      uri: 'http://example.com/ontology/WorkOrder',
      name: 'WorkOrder',
      description: 'MES work order',
      source: 'mes.work_order',
    });
    note('create object-type WorkOrder', [200, 201].includes(ot.status) ? 'ok' : 'fail', 'HTTP ' + ot.status);
  }
  await createAssetAndDraft('tool', 'queryWorkOrders');
  await createAssetAndDraft('skill', 'work-order-query-skill');
  const knowledge = await createAssetAndDraft('knowledge', 'manufacturing-handbook');
  if (knowledge.draftId) {
    const content = 'Manufacturing handbook: before changing equipment parameters, confirm the current process sheet, safety interlocks, and the rated range on the equipment nameplate. Adjust gradually and record readings before and after the change, including operator and time. If an alarm occurs or a reading exceeds the allowed range, restore the last known stable parameters and report it.';
    const doc = await call('POST', '/api/v1/knowledge-studio/drafts/' + encodeURIComponent(knowledge.draftId) + '/upload-document', {
      title: 'manufacturing-handbook v2.1',
      content: content,
      sourceUri: 'file://manufacturing-handbook.txt',
    });
    note('upload knowledge document', [200, 201].includes(doc.status) ? 'ok' : 'fail', 'HTTP ' + doc.status + (doc.json && doc.json.id ? ' id=' + doc.json.id : ''));
    const list = await call('GET', '/api/v1/knowledge-studio/drafts/' + encodeURIComponent(knowledge.draftId) + '/documents');
    const listOk = list.status === 200 && Array.isArray(list.json && list.json.items);
    note('list knowledge documents', listOk ? 'ok' : 'fail', 'HTTP ' + list.status + (listOk ? ' total=' + list.json.total : ''));
  }

  const failed = results.filter((r) => r.status === 'fail');
  const controlled = results.filter((r) => r.status === 'controlled');
  const ok = results.filter((r) => r.status === 'ok');
  console.log('\nSUMMARY  ok=' + ok.length + '  controlled=' + controlled.length + '  fail=' + failed.length);
  if (failed.length) {
    console.log('FAILURES:');
    for (const row of failed) console.log('  - ' + row.step + ' - ' + row.detail);
    process.exitCode = 1;
    return;
  }
  console.log('Seed data was written according to the actual results above. Controlled failures (for example unreachable MySQL) are not treated as script errors.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
