// GAPA-R2-02.NEGATIVE-TEST：REVOKE 之后，eaagp_app 不能改内容列、不能删版本行，
// 投影列仍可 UPDATE，Context / Knowledge / Tool 三条冻结路径仍能建版，
// 复算 Digest 与落库 content_digest 一致。
// 隔离库是本文件拉起的一次性 postgres:16。不连生产，不改权限，不用 eaagp_app 做清理。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, Pool } from 'pg';
import Fastify from 'fastify';

import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { digestContent } from '../src/compiler.ts';
import { registerContextStudio } from '../src/context-studio.ts';
import { contextProviderContentDigest } from '../src/context/context-provider-contract.ts';
import {
  QMS_TOOL_ID,
  buildQmsMcpServerV1Content,
  buildQmsToolV2Content,
} from '../src/integrations/qms-tool-adapter.ts';
import { recomputeKnowledgeContentDigest } from '../src/knowledge/knowledge-contract.ts';
import { registerSchemaGovernanceRoutes } from '../src/schemas/routes.ts';
import { registerV1 } from '../src/v1.ts';
import { TENANT, boundProviderBody, callJson as callContextJson } from './p1-context-fixtures.mjs';
import { buildKnowledgeFixture, callJson as callKnowledgeJson } from './p1-knowledge-fixtures.mjs';

const IDENT = /^[a-z_]+$/;
const DRAFT_ID = 'skill.neg.probe@0.1.0';
const REPLACEMENT_ID = 'skill.neg.probe@0.2.0';
const CONTEXT_ID = 'context.r2neg@1.0.0';
const KNOWLEDGE_ID = 'knowledge.r2neg@1.0.0';

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function docker(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`docker ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  }
  return (result.stdout || '').trim();
}

function columnList(sql, kind) {
  const pattern = kind === 'content'
    ? /REVOKE UPDATE \(([^)]+)\) ON TABLE asset_version FROM eaagp_app/
    : /GRANT UPDATE \(([^)]+)\) ON TABLE asset_version TO eaagp_app/;
  const match = sql.match(pattern);
  assert.ok(match, `${kind} column list missing from v72`);
  const columns = match[1].split(',').map((part) => part.trim()).filter(Boolean);
  for (const column of columns) assert.match(column, IDENT, column);
  return columns;
}

function assignment(column) {
  assert.match(column, IDENT, column);
  if (column === 'schema' || column === 'deps' || column === 'acl' || column === 'source') return `${column} = $2::jsonb`;
  if (column === 'lifecycle_state_at' || column === 'deprecated_at') return `${column} = $2::timestamptz`;
  if (column === 'lifecycle_revision') return `${column} = $2::integer`;
  return `${column} = $2`;
}

function contentValue(column) {
  switch (column) {
    case 'schema': return { probe: 'denied-schema' };
    case 'deps': return JSON.stringify([{ versionId: REPLACEMENT_ID }]);
    case 'acl': return { probe: 'denied-acl' };
    case 'source': return { probe: 'denied-source' };
    case 'content_digest': return `sha256:${'1'.repeat(64)}`;
    case 'compiled_digest': return `sha256:${'2'.repeat(64)}`;
    case 'source_digest': return `sha256:${'3'.repeat(64)}`;
    case 'asset_type_code': return 'denied-type';
    case 'type_schema_version': return 'denied/v0';
    default: throw new Error(`unexpected content column ${column}`);
  }
}

function projectionValue(column, replacementId) {
  switch (column) {
    case 'status': return 'DEPRECATED';
    case 'lifecycle_state': return 'VALIDATED';
    case 'lifecycle_state_at': return '2026-12-14T03:00:00.000Z';
    case 'eval_status': return 'passed';
    case 'approval_id': return 'apr.neg.probe';
    case 'replaced_by_version_id': return replacementId;
    case 'deprecated_at': return '2026-12-14T03:00:01.000Z';
    case 'deprecated_by': return 'neg.probe';
    case 'deprecation_reason': return 'projection probe';
    case 'lifecycle_revision': return 7;
    default: throw new Error(`unexpected projection column ${column}`);
  }
}

function sameValue(column, actual, expected) {
  if (column === 'lifecycle_state_at' || column === 'deprecated_at') {
    return new Date(actual).toISOString() === new Date(expected).toISOString();
  }
  if (column === 'lifecycle_revision') return Number(actual) === Number(expected);
  try {
    assert.deepEqual(actual, expected);
    return true;
  } catch {
    return false;
  }
}

function record(line) {
  console.log(`NEG ${line}`);
}

async function applyAllMigrations(client) {
  const { migrations } = await import('../db/migrations.mjs');
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  for (const file of migrations) {
    await (await import('../db/migrations.mjs')).ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
  return migrations;
}

async function waitForPostgres(config) {
  let lastError;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const client = new Client(config);
    try {
      await client.connect();
      await client.query('SELECT 1');
      await client.end();
      return;
    } catch (error) {
      lastError = error;
      await client.end().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw lastError;
}

function bindAppRole(pool) {
  const connect = pool.connect.bind(pool);
  const roleSql = 'SET ROLE eaagp_app';
  pool.connect = function connectAsApp(callback) {
    if (typeof callback === 'function') {
      return connect((err, client, release) => {
        if (err) return callback(err);
        client.query(roleSql).then(
          () => callback(null, client, release),
          (error) => {
            release(error);
            callback(error);
          },
        );
      });
    }
    return connect().then(async (client) => {
      try {
        await client.query(roleSql);
        return client;
      } catch (error) {
        client.release(error);
        throw error;
      }
    });
  };
  return pool;
}

test('eaagp_app：内容列与 DELETE 被拒，投影列与三条冻结路径仍成功', { timeout: 180_000 }, async (t) => {
  process.env.AUTH_DISABLED = 'true';
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'r2-neg-'));
  const container = `r202-neg-${process.pid}`;
  const port = await freePort();
  let owner;
  let appClient;
  let pool;
  let app;
  docker([
    'run', '-d', '--name', container,
    '-e', 'POSTGRES_USER=mfg',
    '-e', 'POSTGRES_PASSWORD=mfg',
    '-e', 'POSTGRES_DB=mfg_r202_neg',
    '-p', `127.0.0.1:${port}:5432`,
    'postgres:16',
  ]);
  t.after(async () => {
    await app?.close().catch(() => {});
    await pool?.end().catch(() => {});
    await appClient?.end().catch(() => {});
    await owner?.end().catch(() => {});
    spawnSync('docker', ['rm', '-f', container], { encoding: 'utf8' });
  });

  const config = {
    host: '127.0.0.1', port, user: 'mfg', password: 'mfg', database: 'mfg_r202_neg',
  };
  await waitForPostgres(config);
  owner = new Client(config);
  await owner.connect();
  const migrations = await applyAllMigrations(owner);
  assert.ok(migrations.includes('migration-v72-asset-version-content-revoke.sql'));
  const v72 = readFileSync(new URL('../db/migration-v72-asset-version-content-revoke.sql', import.meta.url), 'utf8');
  const contentColumns = columnList(v72, 'content');
  const projectionColumns = columnList(v72, 'projection');
  assert.deepEqual(contentColumns, [
    'schema', 'deps', 'acl', 'source', 'content_digest', 'compiled_digest',
    'source_digest', 'asset_type_code', 'type_schema_version',
  ]);
  assert.deepEqual(projectionColumns, [
    'status', 'lifecycle_state', 'lifecycle_state_at', 'eval_status', 'approval_id',
    'replaced_by_version_id', 'deprecated_at', 'deprecated_by', 'deprecation_reason',
    'lifecycle_revision',
  ]);

  const granted = (await owner.query(
    `SELECT column_name FROM information_schema.column_privileges
      WHERE grantee = 'eaagp_app' AND table_schema = 'public'
        AND table_name = 'asset_version' AND privilege_type = 'UPDATE'
      ORDER BY column_name`,
  )).rows.map((row) => row.column_name);
  assert.deepEqual(granted, [...projectionColumns].sort());
  const tablePrivileges = (await owner.query(
    `SELECT privilege_type FROM information_schema.table_privileges
      WHERE grantee = 'eaagp_app' AND table_schema = 'public' AND table_name = 'asset_version'
      ORDER BY privilege_type`,
  )).rows.map((row) => row.privilege_type);
  assert.deepEqual(tablePrivileges, ['INSERT', 'SELECT']);
  record(`column UPDATE = ${granted.join(',')}`);
  record(`table privileges = ${tablePrivileges.join(',')}`);

  appClient = new Client(config);
  await appClient.connect();
  await appClient.query('SET ROLE eaagp_app');
  const who = (await appClient.query(
    `SELECT current_user AS app_user, session_user AS login_user,
            r.rolsuper, r.rolcanlogin, r.rolbypassrls
       FROM pg_roles r WHERE r.rolname = current_user`,
  )).rows[0];
  assert.equal(who.app_user, 'eaagp_app');
  assert.equal(who.login_user, 'mfg');
  assert.equal(who.rolsuper, false);
  assert.equal(who.rolcanlogin, false);
  assert.equal(who.rolbypassrls, false);
  record(`current_user=${who.app_user} session_user=${who.login_user} rolsuper=${who.rolsuper}`);

  await appClient.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status)
     VALUES ('skill.neg.probe', 'skill', 'negative probe', 'dev', $1, 'active')`,
    [TENANT],
  );
  await appClient.query(
    `INSERT INTO asset_version (
       id, asset_id, version, lifecycle_state, status, eval_status, created_by,
       schema, deps, acl, source, content_digest, compiled_digest, source_digest,
       asset_type_code, type_schema_version
     ) VALUES
       ($1, 'skill.neg.probe', '0.1.0', 'DRAFT', 'ACTIVE', 'unevaluated', 'dev',
        '{"k":1}'::jsonb, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb,
        'sha256:draft-unfrozen', 'sha256:compiled-unfrozen', 'sha256:source-unfrozen',
        'skill', 'probe/v1'),
       ($2, 'skill.neg.probe', '0.2.0', 'DRAFT', 'ACTIVE', 'unevaluated', 'dev',
        '{"k":2}'::jsonb, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb,
        'sha256:draft-replacement', 'sha256:compiled-replacement', 'sha256:source-replacement',
        'skill', 'probe/v1')`,
    [DRAFT_ID, REPLACEMENT_ID],
  );
  const draftState = (await owner.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [DRAFT_ID])).rows[0];
  assert.equal(draftState.lifecycle_state, 'DRAFT');
  record(`inserted unfrozen ${DRAFT_ID} lifecycle_state=DRAFT as eaagp_app`);

  async function expectDenied(column, id) {
    const beforeRow = (await owner.query(`SELECT ${column} AS value FROM asset_version WHERE id=$1`, [id])).rows[0];
    await appClient.query('BEGIN');
    let caught = null;
    try {
      await appClient.query(`UPDATE asset_version SET ${assignment(column)} WHERE id = $1`, [id, contentValue(column)]);
    } catch (error) {
      caught = error;
    } finally {
      await appClient.query('ROLLBACK');
    }
    assert.ok(caught, `content UPDATE ${column} on ${id} succeeded under eaagp_app`);
    assert.equal(caught.code, '42501', `${id} ${column}: ${caught.code} ${caught.message}`);
    const afterRow = (await owner.query(`SELECT ${column} AS value FROM asset_version WHERE id=$1`, [id])).rows[0];
    assert.deepEqual(afterRow.value, beforeRow.value, `${id}.${column} changed after denied UPDATE`);
    record(`42501 UPDATE ${column} id=${id}`);
  }

  async function expectDeleteDenied(id) {
    await appClient.query('BEGIN');
    let caught = null;
    try {
      await appClient.query('DELETE FROM asset_version WHERE id = $1', [id]);
    } catch (error) {
      caught = error;
    } finally {
      await appClient.query('ROLLBACK');
    }
    assert.ok(caught, `DELETE succeeded for ${id} under eaagp_app`);
    assert.equal(caught.code, '42501', `${id} DELETE: ${caught.code} ${caught.message}`);
    assert.equal((await owner.query('SELECT count(*)::int AS n FROM asset_version WHERE id=$1', [id])).rows[0].n, 1);
    record(`42501 DELETE id=${id}`);
  }

  async function expectProjection(column, id) {
    const value = projectionValue(column, REPLACEMENT_ID);
    await appClient.query('BEGIN');
    try {
      const updated = await appClient.query(
        `UPDATE asset_version SET ${assignment(column)} WHERE id = $1 RETURNING ${column} AS value`,
        [id, value],
      );
      assert.equal(updated.rowCount, 1, `${id} ${column}`);
      assert.equal(sameValue(column, updated.rows[0].value, value), true, `${id} ${column} read-back`);
      record(`OK UPDATE ${column} id=${id}`);
    } finally {
      await appClient.query('ROLLBACK');
    }
    const actor = (await appClient.query('SELECT current_user AS app_user')).rows[0];
    assert.equal(actor.app_user, 'eaagp_app');
  }

  for (const column of contentColumns) await expectDenied(column, DRAFT_ID);
  await expectDeleteDenied(DRAFT_ID);
  for (const column of projectionColumns) await expectProjection(column, DRAFT_ID);

  pool = bindAppRole(new Pool({ ...config, max: 6 }));
  const poolUser = (await pool.query('SELECT current_user AS app_user, session_user AS login_user')).rows[0];
  assert.equal(poolUser.app_user, 'eaagp_app');
  assert.equal(poolUser.login_user, 'mfg');
  record(`freeze pool current_user=${poolUser.app_user}`);
  app = Fastify({ logger: false });
  registerV1(app, pool);
  registerAssetIdentityRoutes(app, pool);
  registerContextStudio(app, pool);
  registerSchemaGovernanceRoutes(app, pool);
  await app.ready();

  const context = await callContextJson(app, 'POST', '/api/v1/context-providers', boundProviderBody({
    id: 'cp.r2-neg',
    assetId: 'context.r2neg',
    assetVersion: '1.0.0',
    providerRef: 'r2-neg@1.0.0',
    tenantId: TENANT,
    publish: false,
  }));
  assert.equal(context.status, 200, JSON.stringify(context.body));
  const knowledgeAsset = await callKnowledgeJson(app, 'POST', '/api/v1/assets', {
    id: 'knowledge.r2neg', kind: 'knowledge', name: 'R2 negative knowledge', tenantId: TENANT,
  });
  assert.equal(knowledgeAsset.status, 200, JSON.stringify(knowledgeAsset.body));
  const fixture = buildKnowledgeFixture({ description: 'r2 negative test' });
  const knowledge = await callKnowledgeJson(app, 'POST', '/api/v1/assets/knowledge.r2neg/versions', {
    version: '1.0.0', schema: fixture.content, documentManifestLines: fixture.lines,
  });
  assert.equal(knowledge.status, 200, JSON.stringify(knowledge.body));
  const providerAsset = await callKnowledgeJson(app, 'POST', '/api/v1/assets', {
    id: 'mcp-server-qms', kind: 'mcp-server', canonicalKind: 'tool', name: 'QMS MCP Server', tenantId: TENANT,
  });
  assert.equal(providerAsset.status, 200, JSON.stringify(providerAsset.body));
  const providerFreeze = await callKnowledgeJson(app, 'POST', '/api/v1/assets/mcp-server-qms/versions', {
    version: '1.0.0', schema: buildQmsMcpServerV1Content(),
  });
  assert.equal(providerFreeze.status, 200, JSON.stringify(providerFreeze.body));
  const toolAsset = await callKnowledgeJson(app, 'POST', '/api/v1/assets', {
    id: QMS_TOOL_ID, kind: 'tool', name: 'QMS tool', tenantId: TENANT,
  });
  assert.equal(toolAsset.status, 200, JSON.stringify(toolAsset.body));
  const toolSchema = buildQmsToolV2Content();
  const tool = await callKnowledgeJson(app, 'POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, {
    version: '1.0.0', schema: toolSchema,
  });
  assert.equal(tool.status, 200, JSON.stringify(tool.body));
  const toolId = `${QMS_TOOL_ID}@1.0.0`;
  record(`freeze HTTP 200 context=${CONTEXT_ID} knowledge=${KNOWLEDGE_ID} tool=${toolId} provider=mcp-server-qms@1.0.0`);

  const frozenIds = [CONTEXT_ID, KNOWLEDGE_ID, toolId, 'mcp-server-qms@1.0.0'];
  for (const id of frozenIds) {
    const row = (await owner.query('SELECT * FROM asset_version WHERE id=$1', [id])).rows[0];
    assert.ok(row, `${id} missing after freeze`);
    assert.equal(row.lifecycle_state, 'FROZEN', id);
    let recomputed;
    if (id === CONTEXT_ID) recomputed = contextProviderContentDigest(row.schema);
    else if (id === KNOWLEDGE_ID) recomputed = recomputeKnowledgeContentDigest(row.schema);
    else {
      recomputed = digestContent({
        schema: row.schema, deps: row.deps ?? [], acl: row.acl ?? {}, source: row.source ?? {},
      });
    }
    assert.equal(recomputed, row.content_digest, `${id} digest`);
    record(`digest match id=${id} content_digest=${row.content_digest} lifecycle_state=${row.lifecycle_state}`);
  }

  const stillApp = (await pool.query('SELECT current_user AS app_user')).rows[0];
  assert.equal(stillApp.app_user, 'eaagp_app');
  for (const id of frozenIds) {
    for (const column of contentColumns) await expectDenied(column, id);
    await expectDeleteDenied(id);
  }
  for (const column of projectionColumns) await expectProjection(column, CONTEXT_ID);

  await owner.query('RESET ROLE');
  const cleaner = (await owner.query(
    `SELECT current_user AS app_user, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS rolsuper`,
  )).rows[0];
  assert.equal(cleaner.app_user, 'mfg');
  assert.equal(cleaner.rolsuper, true);
  const removed = await owner.query('DELETE FROM asset_version WHERE asset_id = $1', ['skill.neg.probe']);
  assert.equal(removed.rowCount, 2);
  await owner.query("DELETE FROM asset_definition WHERE id = 'skill.neg.probe'");
  record(`owner ${cleaner.app_user} deleted unfrozen probe rows=${removed.rowCount}`);
});
