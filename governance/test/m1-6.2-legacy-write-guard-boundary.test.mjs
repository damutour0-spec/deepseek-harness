// GAPA-M1-6.2：LEGACY_WRITE_GUARD_MODE 的影响边界。
// 默认 warn 只登记并告警已登记的旧写口（POST /connectors、POST /connectors/:name/heartbeat），
// 不改变响应。enforce 才对那些旧写口返回 410。off 不登记。
// /api/v1/connectors 与 /api/v1/connectors/:id/health-check 不在旧写清单里，三种模式都不拦截。
// 本文件不连数据库，也不覆盖 §6.2 的 PDP 结论。
import assert from 'node:assert/strict';
import test from 'node:test';
import { Writable } from 'node:stream';
import Fastify from 'fastify';
import {
  LEGACY_WRITE_DISABLED_CODE,
  LEGACY_WRITE_GUARD_MODE_ENV,
  legacyWriteMode,
  matchLegacyWriteRoute,
  registerLegacyWriteGuard,
} from '../src/legacy-write-guard.ts';

const savedMode = process.env[LEGACY_WRITE_GUARD_MODE_ENV];

function capturingLogger(lines) {
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(String(chunk));
      callback();
    },
  });
  return { level: 'warn', stream };
}

function writeHits(lines) {
  return lines.flatMap((line) => {
    try {
      const row = JSON.parse(line);
      return row?.event === 'legacy_write_hit' ? [row] : [];
    } catch {
      return [];
    }
  });
}

async function buildApp(lines) {
  const app = Fastify({ logger: capturingLogger(lines) });
  const reached = { legacy: 0, heartbeat: 0, v1: 0, health: 0 };
  registerLegacyWriteGuard(app);
  app.post('/connectors', async (req) => {
    reached.legacy += 1;
    return { ok: true, legacy: req.legacyWrite ?? null };
  });
  app.post('/connectors/:name/heartbeat', async (req) => {
    reached.heartbeat += 1;
    return { ok: true, legacy: req.legacyWrite ?? null };
  });
  app.post('/api/v1/connectors', async (req) => {
    reached.v1 += 1;
    return { ok: true, legacy: req.legacyWrite ?? null };
  });
  app.post('/api/v1/connectors/:id/health-check', async (req) => {
    reached.health += 1;
    return { ok: true, legacy: req.legacyWrite ?? null };
  });
  await app.ready();
  return { app, reached };
}

test('LEGACY_WRITE_GUARD_MODE 默认 warn 只告警旧 connector 写口；enforce 拒绝旧写口；/api/v1 与 health-check 三种模式都放行', async () => {
  try {
    delete process.env[LEGACY_WRITE_GUARD_MODE_ENV];
    assert.equal(legacyWriteMode(), 'warn');
    process.env[LEGACY_WRITE_GUARD_MODE_ENV] = 'ENFORCE-typo';
    assert.equal(legacyWriteMode(), 'warn', '非法值回退 warn，不能因此拒绝 §6.2 路由');
    delete process.env[LEGACY_WRITE_GUARD_MODE_ENV];

    assert.equal(matchLegacyWriteRoute('POST', '/connectors')?.route.family, 'connectors');
    assert.equal(matchLegacyWriteRoute('POST', '/connectors')?.route.replacement, '/api/v1/connectors');
    assert.equal(matchLegacyWriteRoute('POST', '/connectors')?.route.status, 410);
    assert.equal(matchLegacyWriteRoute('POST', '/connectors/warehouse/heartbeat')?.route.replacement, '/api/v1/nodes/:id/heartbeat');
    assert.equal(matchLegacyWriteRoute('POST', '/api/v1/connectors'), null);
    assert.equal(matchLegacyWriteRoute('POST', '/api/v1/connectors/connector.a/health-check'), null);
    assert.equal(matchLegacyWriteRoute('POST', '/api/v1/connectors/connector.a/test-connection'), null);
    assert.equal(matchLegacyWriteRoute('GET', '/api/v1/connectors/connector.a'), null);
    assert.equal(matchLegacyWriteRoute('GET', '/connectors'), null);

    const warnLines = [];
    const warnApp = await buildApp(warnLines);
    try {
      const legacy = await warnApp.app.inject({ method: 'POST', url: '/connectors', payload: {} });
      assert.equal(legacy.statusCode, 200, legacy.body);
      const legacyBody = JSON.parse(legacy.body);
      assert.equal(legacyBody.ok, true);
      assert.equal(legacyBody.legacy.family, 'connectors');
      assert.equal(legacyBody.legacy.path, '/connectors');
      assert.equal(legacyBody.legacy.replacement, '/api/v1/connectors');
      assert.equal(warnApp.reached.legacy, 1, 'warn 必须进入旧 handler，而不是改成 410');

      const heartbeat = await warnApp.app.inject({ method: 'POST', url: '/connectors/warehouse/heartbeat', payload: {} });
      assert.equal(heartbeat.statusCode, 200, heartbeat.body);
      assert.equal(JSON.parse(heartbeat.body).legacy.family, 'connectors');
      assert.equal(warnApp.reached.heartbeat, 1);

      const hitsAfterLegacy = writeHits(warnLines);
      assert.equal(hitsAfterLegacy.length, 2);
      assert.deepEqual(hitsAfterLegacy.map((hit) => hit.route), ['/connectors', '/connectors/:name/heartbeat']);
      assert.ok(hitsAfterLegacy.every((hit) => hit.mode === 'warn' && hit.family === 'connectors' && hit.event === 'legacy_write_hit'));

      const v1 = await warnApp.app.inject({ method: 'POST', url: '/api/v1/connectors', payload: { name: 'conn.boundary' } });
      const health = await warnApp.app.inject({ method: 'POST', url: '/api/v1/connectors/connector.a/health-check', payload: {} });
      assert.equal(v1.statusCode, 200, v1.body);
      assert.equal(health.statusCode, 200, health.body);
      assert.equal(JSON.parse(v1.body).legacy, null);
      assert.equal(JSON.parse(health.body).legacy, null);
      assert.equal(warnApp.reached.v1, 1);
      assert.equal(warnApp.reached.health, 1);
      assert.equal(writeHits(warnLines).length, 2, '§6.2 的 /api/v1 写与 health-check 不产生 legacy_write_hit');
    } finally {
      await warnApp.app.close();
    }

    process.env[LEGACY_WRITE_GUARD_MODE_ENV] = 'enforce';
    assert.equal(legacyWriteMode(), 'enforce');
    const enforceLines = [];
    const enforceApp = await buildApp(enforceLines);
    try {
      const denied = await enforceApp.app.inject({ method: 'POST', url: '/connectors', payload: { secretRef: 'secretref.should-not-echo' } });
      assert.equal(denied.statusCode, 410, denied.body);
      const deniedBody = JSON.parse(denied.body);
      assert.equal(deniedBody.error.code, LEGACY_WRITE_DISABLED_CODE);
      assert.equal(deniedBody.error.family, 'connectors');
      assert.equal(deniedBody.error.replacement, '/api/v1/connectors');
      assert.equal(JSON.stringify(deniedBody).includes('secretref.should-not-echo'), false);
      assert.equal(enforceApp.reached.legacy, 0, 'enforce 不得进入旧 connector handler');

      const heartbeat = await enforceApp.app.inject({ method: 'POST', url: '/connectors/warehouse/heartbeat', payload: {} });
      assert.equal(heartbeat.statusCode, 410, heartbeat.body);
      assert.equal(JSON.parse(heartbeat.body).error.replacement, '/api/v1/nodes/:id/heartbeat');
      assert.equal(enforceApp.reached.heartbeat, 0);

      const hits = writeHits(enforceLines);
      assert.equal(hits.length, 2);
      assert.ok(hits.every((hit) => hit.mode === 'enforce' && hit.family === 'connectors'));

      const v1 = await enforceApp.app.inject({ method: 'POST', url: '/api/v1/connectors', payload: {} });
      const health = await enforceApp.app.inject({ method: 'POST', url: '/api/v1/connectors/connector.a/health-check', payload: {} });
      assert.equal(v1.statusCode, 200, v1.body);
      assert.equal(health.statusCode, 200, health.body);
      assert.equal(JSON.parse(v1.body).legacy, null);
      assert.equal(JSON.parse(health.body).legacy, null);
      assert.equal(enforceApp.reached.v1, 1);
      assert.equal(enforceApp.reached.health, 1);
      assert.equal(writeHits(enforceLines).length, 2, 'enforce 仍然不拦截 §6.2 /api/v1 与 health-check');
    } finally {
      await enforceApp.app.close();
    }

    process.env[LEGACY_WRITE_GUARD_MODE_ENV] = 'off';
    assert.equal(legacyWriteMode(), 'off');
    const offLines = [];
    const offApp = await buildApp(offLines);
    try {
      const legacy = await offApp.app.inject({ method: 'POST', url: '/connectors', payload: {} });
      const health = await offApp.app.inject({ method: 'POST', url: '/api/v1/connectors/connector.a/health-check', payload: {} });
      assert.equal(legacy.statusCode, 200, legacy.body);
      assert.equal(health.statusCode, 200, health.body);
      assert.equal(JSON.parse(legacy.body).legacy, null, 'off 不登记 legacyWrite');
      assert.equal(JSON.parse(health.body).legacy, null);
      assert.equal(offApp.reached.legacy, 1);
      assert.equal(offApp.reached.health, 1);
      assert.deepEqual(writeHits(offLines), []);
    } finally {
      await offApp.app.close();
    }
  } finally {
    if (savedMode === undefined) delete process.env[LEGACY_WRITE_GUARD_MODE_ENV];
    else process.env[LEGACY_WRITE_GUARD_MODE_ENV] = savedMode;
  }
});
