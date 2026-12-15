// GAPA-R2-00.APP-WRITE：Context / Knowledge / Tool 在冻结 INSERT 时写齐受保护列。
// 隔离库默认一次性 Docker postgres:16；无 Docker 时可设 GAPA_R2_APP_WRITE_PG=embedded 用 embedded-postgres。
// 不连生产，不执行 REVOKE。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test, { after, before, describe } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, Pool } from 'pg';
import Fastify from 'fastify';

import { freezeAssetVersion } from '../src/asset-production.ts';
import { registerAssetIdentityRoutes } from '../src/assets/routes.ts';
import { digestContent } from '../src/compiler.ts';
import { registerContextStudio } from '../src/context-studio.ts';
import { registerSchemaGovernanceRoutes } from '../src/schemas/routes.ts';
import { registerV1 } from '../src/v1.ts';
import {
  QMS_TOOL_ID,
  buildQmsMcpServerV1Content,
  buildQmsToolV2Content,
} from '../src/integrations/qms-tool-adapter.ts';
import { boundProviderBody, callJson as callContextJson } from './p1-context-fixtures.mjs';
import { buildKnowledgeFixture, callJson as callKnowledgeJson } from './p1-knowledge-fixtures.mjs';
import { bootEmbeddedPostgres, embeddedDataDir } from './embedded-pg-lifecycle.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '../src');
const PROTECTED = [
  'schema', 'deps', 'acl', 'source', 'content_digest', 'compiled_digest',
  'source_digest', 'asset_type_code', 'type_schema_version',
];
const TENANT = 'tenant-a';
const PROVIDER_ID = 'mcp-server-qms';

function readSource(name) {
  return readFileSync(join(SRC, name), 'utf8');
}

function freezeFunctionSource() {
  const source = readSource('asset-production.ts');
  const start = source.indexOf('export async function freezeAssetVersion');
  const end = source.indexOf('export async function runAssetEvaluation');
  assert.ok(start >= 0 && end > start, 'freezeAssetVersion source must be locatable');
  return source.slice(start, end);
}

describe('governance/src 冻结事务扫描', () => {
  test('onSend 不再调用 stampToolAssetMetadata，三条路径不再 UPDATE 受保护列', () => {
    const tool = readSource('tools/tool-lifecycle.ts');
    const context = readSource('context/context-provider-version.ts');
    const knowledge = readSource('knowledge/knowledge-version.ts');
    const freeze = freezeFunctionSource();
    assert.equal(tool.includes("addHook('onSend'"), false, 'tool onSend hook must be gone');
    assert.equal((tool.match(/stampToolAssetMetadata\s*\(/g) ?? []).length, 0, 'onSend must not call stampToolAssetMetadata');
    for (const [label, source] of [['context', context], ['knowledge', knowledge], ['tool', tool], ['freeze', freeze]]) {
      assert.equal(/UPDATE\s+asset_version/i.test(source), false, `${label} must not UPDATE asset_version after INSERT`);
    }
    assert.match(freeze, /compiled_digest/);
    assert.match(freeze, /source_digest/);
    assert.match(freeze, /asset_type_code/);
    assert.match(freeze, /type_schema_version/);
    assert.match(context, /protectedColumns/);
    assert.match(knowledge, /protectedColumns/);
    assert.match(tool, /protectedColumnsForToolSchema/);
  });
});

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

describe('隔离库：三条冻结路径的受保护列与回滚', () => {
  const container = `r2-app-write-${process.pid}`;
  let epg;
  let port;
  let pool;
  let client;
  let app;

  before(async () => {
    process.env.AUTH_DISABLED = 'true';
    process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'r2-app-write-'));
    port = await freePort();
    if (process.env.GAPA_R2_APP_WRITE_PG === 'embedded') {
      const pgDir = embeddedDataDir(HERE, 'gapa-r2-00-app-write');
      const base = { user: 'mfg', password: 'mfg', persistent: false };
      try {
        epg = await bootEmbeddedPostgres({
          ...base,
          databaseDir: pgDir,
          port,
          initdbFlags: ['--locale=C', '--encoding=UTF8'],
        });
      } catch (error) {
        const detail = `${error?.message ?? ''}`;
        if (!detail.includes('invalid byte sequence for encoding "UTF8"')) throw error;
        epg = await bootEmbeddedPostgres({
          ...base,
          databaseDir: `${pgDir}-sqlascii`,
          port: await freePort(),
          initdbFlags: ['--locale=C', '--encoding=SQL_ASCII'],
        });
      }
      port = epg.options.port;
      await epg.createDatabase('mfg_r2_app_write');
    } else {
      docker([
        'run', '-d', '--name', container,
        '-e', 'POSTGRES_USER=mfg',
        '-e', 'POSTGRES_PASSWORD=mfg',
        '-e', 'POSTGRES_DB=mfg_r2_app_write',
        '-p', `127.0.0.1:${port}:5432`,
        'postgres:16',
      ]);
    }
    const config = { host: '127.0.0.1', port, user: 'mfg', password: 'mfg', database: 'mfg_r2_app_write' };
    await waitForPostgres(config);
    client = new Client(config);
    await client.connect();
    await applyAllMigrations(client);
    await client.query(`
      CREATE TABLE app_write_insert_capture (
        id text PRIMARY KEY,
        schema jsonb,
        deps jsonb,
        acl jsonb,
        source jsonb,
        content_digest text,
        compiled_digest text,
        source_digest text,
        asset_type_code text,
        type_schema_version text
      )
    `);
    await client.query(`
      CREATE FUNCTION app_write_capture_insert() RETURNS trigger
      LANGUAGE plpgsql AS $fn$
      BEGIN
        INSERT INTO app_write_insert_capture
          (id, schema, deps, acl, source, content_digest, compiled_digest, source_digest, asset_type_code, type_schema_version)
        VALUES
          (NEW.id, NEW.schema, NEW.deps, NEW.acl, NEW.source, NEW.content_digest, NEW.compiled_digest, NEW.source_digest, NEW.asset_type_code, NEW.type_schema_version);
        RETURN NEW;
      END;
      $fn$
    `);
    await client.query(`
      CREATE TRIGGER app_write_capture_insert
      AFTER INSERT ON asset_version
      FOR EACH ROW EXECUTE FUNCTION app_write_capture_insert()
    `);
    await client.query(`
      CREATE FUNCTION app_write_forbid_protected_update() RETURNS trigger
      LANGUAGE plpgsql AS $fn$
      BEGIN
        IF NEW.schema IS DISTINCT FROM OLD.schema
           OR NEW.deps IS DISTINCT FROM OLD.deps
           OR NEW.acl IS DISTINCT FROM OLD.acl
           OR NEW.source IS DISTINCT FROM OLD.source
           OR NEW.content_digest IS DISTINCT FROM OLD.content_digest
           OR NEW.compiled_digest IS DISTINCT FROM OLD.compiled_digest
           OR NEW.source_digest IS DISTINCT FROM OLD.source_digest
           OR NEW.asset_type_code IS DISTINCT FROM OLD.asset_type_code
           OR NEW.type_schema_version IS DISTINCT FROM OLD.type_schema_version
        THEN
          RAISE EXCEPTION 'PROTECTED_COLUMN_UPDATED';
        END IF;
        RETURN NEW;
      END;
      $fn$
    `);
    await client.query(`
      CREATE TRIGGER app_write_forbid_protected_update
      BEFORE UPDATE ON asset_version
      FOR EACH ROW EXECUTE FUNCTION app_write_forbid_protected_update()
    `);
    await client.query(`
      CREATE FUNCTION app_write_fail_named_freeze() RETURNS trigger
      LANGUAGE plpgsql AS $fn$
      BEGIN
        IF NEW.asset_id IN ('context.r2rollback', 'knowledge.r2rollback') THEN
          RAISE EXCEPTION 'probe rollback';
        END IF;
        RETURN NEW;
      END;
      $fn$
    `);
    await client.query(`
      CREATE TRIGGER app_write_fail_named_freeze
      BEFORE INSERT ON asset_lifecycle_event
      FOR EACH ROW EXECUTE FUNCTION app_write_fail_named_freeze()
    `);
    pool = new Pool({ ...config, max: 6 });
    app = Fastify({ logger: false });
    registerV1(app, pool);
    registerAssetIdentityRoutes(app, pool);
    registerContextStudio(app, pool);
    registerSchemaGovernanceRoutes(app, pool);
    await app.ready();
  });

  after(async () => {
    await app?.close().catch(() => {});
    await pool?.end().catch(() => {});
    await client?.end().catch(() => {});
    if (epg) {
      await epg.stop().catch(() => {});
      const dataDir = epg.options?.databaseDir;
      if (dataDir) {
        try { rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
      }
    } else {
      spawnSync('docker', ['rm', '-f', container], { encoding: 'utf8' });
    }
  });

  async function insertedRow(versionId) {
    return (await client.query('SELECT * FROM app_write_insert_capture WHERE id=$1', [versionId])).rows[0];
  }

  async function currentRow(versionId) {
    return (await client.query('SELECT * FROM asset_version WHERE id=$1', [versionId])).rows[0];
  }

  async function assertProtectedMatchesInsert(versionId) {
    const current = await currentRow(versionId);
    const inserted = await insertedRow(versionId);
    assert.ok(current, `${versionId} must exist after commit`);
    assert.ok(inserted, `${versionId} insert capture missing`);
    for (const column of PROTECTED) {
      assert.deepEqual(current[column], inserted[column], `${versionId}.${column} changed after INSERT`);
    }
    return current;
  }

  test('Context 冻结成功后受保护列与 INSERT 行一致', async () => {
    const created = await callContextJson(app, 'POST', '/api/v1/context-providers', boundProviderBody({
      id: 'cp.r2-write',
      assetId: 'context.r2write',
      assetVersion: '1.0.0',
      providerRef: 'r2-write@1.0.0',
      tenantId: TENANT,
      publish: false,
    }));
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const versionId = 'context.r2write@1.0.0';
    const row = await assertProtectedMatchesInsert(versionId);
    assert.equal(row.asset_type_code, 'context');
    assert.equal(row.type_schema_version, 'eaagp.context/v1');
    assert.equal(row.content_digest, digestContent(row.schema));
    assert.equal(row.compiled_digest, row.content_digest);
    assert.equal(row.source_digest, digestContent({
      providerId: 'cp.r2-write', providerRef: 'r2-write@1.0.0', tenantId: TENANT,
    }));
    assert.equal(row.lifecycle_state, 'FROZEN');
  });

  test('Knowledge 冻结成功后受保护列与 INSERT 行一致', async () => {
    const assetId = 'knowledge.r2write';
    const created = await callKnowledgeJson(app, 'POST', '/api/v1/assets', {
      id: assetId, kind: 'knowledge', name: 'R2 write knowledge', tenantId: TENANT,
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const fixture = buildKnowledgeFixture();
    const frozen = await callKnowledgeJson(app, 'POST', `/api/v1/assets/${assetId}/versions`, {
      version: '1.0.0', schema: fixture.content, documentManifestLines: fixture.lines,
    });
    assert.equal(frozen.status, 200, JSON.stringify(frozen.body));
    const row = await assertProtectedMatchesInsert(`${assetId}@1.0.0`);
    assert.equal(row.asset_type_code, 'knowledge');
    assert.equal(row.type_schema_version, 'eaagp.knowledge/v2');
    assert.equal(row.content_digest, fixture.contentDigest);
    assert.equal(row.compiled_digest, fixture.contentDigest);
    assert.equal(row.source_digest, fixture.sourceDigest);
    const artifact = (await client.query('SELECT count(*)::int AS n FROM asset_artifact WHERE asset_version_id=$1', [`${assetId}@1.0.0`])).rows[0];
    assert.equal(artifact.n, 1);
  });

  test('Tool 与 MCP Server 冻结成功后受保护列与 INSERT 行一致', async () => {
    const provider = await callKnowledgeJson(app, 'POST', '/api/v1/assets', {
      id: PROVIDER_ID, kind: 'mcp-server', canonicalKind: 'tool', name: 'QMS MCP Server', tenantId: TENANT,
    });
    assert.equal(provider.status, 200, JSON.stringify(provider.body));
    const providerSchema = buildQmsMcpServerV1Content();
    const providerFreeze = await callKnowledgeJson(app, 'POST', `/api/v1/assets/${PROVIDER_ID}/versions`, {
      version: '1.0.0', schema: providerSchema,
    });
    assert.equal(providerFreeze.status, 200, JSON.stringify(providerFreeze.body));
    const providerRow = await assertProtectedMatchesInsert(`${PROVIDER_ID}@1.0.0`);
    assert.equal(providerRow.asset_type_code, 'mcp-server');
    assert.equal(providerRow.type_schema_version, 'eaagp.mcp-server/v1');
    assert.equal(providerRow.compiled_digest, digestContent(providerSchema));
    assert.equal(providerRow.content_digest, digestContent({ schema: providerSchema, deps: [], acl: {}, source: {} }));
    assert.equal(providerRow.lifecycle_state, 'FROZEN');
    const providerDefinition = (await client.query('SELECT asset_type_code, canonical_kind FROM asset_definition WHERE id=$1', [PROVIDER_ID])).rows[0];
    assert.equal(providerDefinition.asset_type_code, 'mcp-server');
    assert.equal(providerDefinition.canonical_kind, 'tool');

    const toolAsset = await callKnowledgeJson(app, 'POST', '/api/v1/assets', {
      id: QMS_TOOL_ID, kind: 'tool', name: 'QMS tool', tenantId: TENANT,
    });
    assert.equal(toolAsset.status, 200, JSON.stringify(toolAsset.body));
    const toolSchema = buildQmsToolV2Content();
    const toolFreeze = await callKnowledgeJson(app, 'POST', `/api/v1/assets/${QMS_TOOL_ID}/versions`, {
      version: '1.0.0', schema: toolSchema,
    });
    assert.equal(toolFreeze.status, 200, JSON.stringify(toolFreeze.body));
    const toolRow = await assertProtectedMatchesInsert(`${QMS_TOOL_ID}@1.0.0`);
    assert.equal(toolRow.asset_type_code, 'tool');
    assert.equal(toolRow.type_schema_version, 'eaagp.tool/v2');
    assert.equal(toolRow.compiled_digest, digestContent(toolSchema));
    assert.equal(toolRow.content_digest, digestContent({ schema: toolSchema, deps: [], acl: {}, source: {} }));
    assert.equal(toolRow.lifecycle_state, 'FROZEN');
  });

  test('Context 与 Knowledge 事务回滚不留版本行', async () => {
    const context = await callContextJson(app, 'POST', '/api/v1/context-providers', boundProviderBody({
      id: 'cp.r2-rollback',
      assetId: 'context.r2rollback',
      assetVersion: '1.0.0',
      providerRef: 'r2-rollback@1.0.0',
      tenantId: TENANT,
      publish: false,
    }));
    assert.notEqual(context.status, 200, JSON.stringify(context.body));
    assert.equal((await client.query("SELECT count(*)::int AS n FROM asset_version WHERE asset_id='context.r2rollback'")).rows[0].n, 0);

    const asset = await callKnowledgeJson(app, 'POST', '/api/v1/assets', {
      id: 'knowledge.r2rollback', kind: 'knowledge', name: 'R2 rollback knowledge', tenantId: TENANT,
    });
    assert.equal(asset.status, 200, JSON.stringify(asset.body));
    const fixture = buildKnowledgeFixture({ description: 'rollback probe' });
    const frozen = await callKnowledgeJson(app, 'POST', '/api/v1/assets/knowledge.r2rollback/versions', {
      version: '1.0.0', schema: fixture.content, documentManifestLines: fixture.lines,
    });
    assert.notEqual(frozen.status, 200, JSON.stringify(frozen.body));
    assert.equal((await client.query("SELECT count(*)::int AS n FROM asset_version WHERE asset_id='knowledge.r2rollback'")).rows[0].n, 0);
    assert.equal((await client.query("SELECT count(*)::int AS n FROM asset_artifact WHERE asset_version_id='knowledge.r2rollback@1.0.0'")).rows[0].n, 0);
  });

  test('Schema 内容带 eaagp.tool/v2 时不得写成 tool，类型列按种子投影为 schema', async () => {
    const schemaId = 'schema.r2notool';
    const schema = { schemaVersion: 'eaagp.tool/v2', name: 'probe', type: 'object' };
    const created = await callKnowledgeJson(app, 'POST', '/api/v1/schemas', {
      id: schemaId,
      name: 'Not a tool',
      version: '1.0.0',
      tenantId: TENANT,
      schema,
    });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const versionId = `${schemaId}@1.0.0`;
    const row = await assertProtectedMatchesInsert(versionId);
    assert.equal(row.asset_type_code, 'schema');
    assert.notEqual(row.asset_type_code, 'tool');
    assert.equal(row.type_schema_version, 'eaagp.schema/v1');
    assert.notEqual(row.type_schema_version, 'eaagp.tool/v2');
    assert.equal(row.lifecycle_state, 'FROZEN');
    assert.equal(row.compiled_digest, null);
    assert.equal(row.content_digest, digestContent({
      schema, deps: [], acl: {}, source: { dialect: 'json-schema', dialectVersion: '2020-12', governance: 'S4' },
    }));
    assert.notEqual(row.content_digest, digestContent(schema));
    const definition = (await client.query(
      'SELECT kind, canonical_kind, asset_type_code FROM asset_definition WHERE id=$1',
      [schemaId],
    )).rows[0];
    assert.equal(definition.kind, 'Schema');
    assert.equal(definition.canonical_kind, 'schema');
    assert.equal(definition.asset_type_code, 'schema');
    assert.notEqual(definition.asset_type_code, 'tool');
  });

  test('Tool 冻结事务回滚不留版本行', async () => {
    const asset = await callKnowledgeJson(app, 'POST', '/api/v1/assets', {
      id: 'tool.r2.rollback', kind: 'tool', name: 'R2 rollback tool', tenantId: TENANT,
    });
    assert.equal(asset.status, 200, JSON.stringify(asset.body));
    const schema = { schemaVersion: 'eaagp.tool/v2', name: 'probe' };
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const created = await freezeAssetVersion(db, {
        assetId: 'tool.r2.rollback',
        version: '1.0.0',
        content: { schema, deps: [], acl: {}, source: {} },
        createdBy: 'dev',
      });
      assert.equal(created.asset_type_code, 'tool');
      assert.equal(created.type_schema_version, 'eaagp.tool/v2');
      assert.equal(created.compiled_digest, digestContent(schema));
      assert.equal(created.lifecycle_state, 'FROZEN');
      const visible = (await db.query("SELECT id FROM asset_version WHERE id='tool.r2.rollback@1.0.0'")).rows[0];
      assert.ok(visible, 'version is visible inside the open transaction');
      await db.query('ROLLBACK');
    } finally {
      db.release();
    }
    assert.equal((await client.query("SELECT count(*)::int AS n FROM asset_version WHERE asset_id='tool.r2.rollback'")).rows[0].n, 0);
  });
});
