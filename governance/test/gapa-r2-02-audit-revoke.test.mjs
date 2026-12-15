// AC-M2 item 110 / GAPA-R2-02 follow-up: DB-level audit / append-only REVOKE for eaagp_app.
//
// 隔离库优先级：
//   1) ITEM110_AUDIT_DATABASE_URL 指向一次性空库（例如 postgres:16，会话用户 mfg）；
//   2) CI 有 Docker 时自起一次性 postgres:16 容器（参照 gapa-r2-02-negative）；
//   3) 本机 Docker 不可用时回退一次性 embedded-postgres（并记录 docker_unavailable）。
// 不连生产，不用 eaagp_app 做清理。
//
// 覆盖：
//   1) v75 对 26 张已确认审计/追加表收回 eaagp_app 的 UPDATE/DELETE/TRUNCATE，保留 SELECT/INSERT；
//   2) eaagp_app 对每张表 UPDATE / DELETE / TRUNCATE 均为 42501，行数据不变；
//   3) 审计链（asset_audit_event）与同事务生命周期事实（asset_lifecycle_event + 投影 +
//      业务审计 + outbox_events）在 eaagp_app 下仍可 INSERT/推进；
//   4) outbox_events 仍保留 UPDATE/DELETE，relayOutboxOnce 在 eaagp_app 下能把 pending 标成 sent；
//   5) mfg（所有者/超级用户）仍可绕过，v75 文本可重放且不改变已写入的行。
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, rmSync } from 'node:fs';
import { Client, Pool } from 'pg';
import EmbeddedPostgres from './embedded-pg-lifecycle.mjs';
import { appendAssetAuditEvent } from '../src/assets/audit-service.ts';
import { recordLifecycleEvent } from '../src/asset-lifecycle.ts';
import { relayOutboxOnce } from '../src/outbox.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const DB = 'mfg_item110_audit';
const USER = 'mfg';
const PASS = 'mfg';
const TENANT = 'tenant-item110';
const EXTERNAL_DATABASE_URL = process.env.ITEM110_AUDIT_DATABASE_URL;
const PG_DIR = process.env.ITEM110_AUDIT_PGDATA || join(HERE, `../.pgdata-test-item110-${process.pid}`);

// 与 migration-v75-audit-append-only-revoke.sql 一一对应。
const REVOKED_TABLES = [
  'asset_audit_event',
  'asset_lifecycle_event',
  'audit_event',
  'audit_checkpoint',
  'erp_audit_event',
  'runtime_audit_event',
  'authorization_decisions',
  'authz_log',
  'run_ledger',
  'approval_decisions',
  'gate_decisions',
  'sec_resource_revocation_decision',
  'flt_resource_access_event',
  'flt_resource_attestation',
  'knowledge_index_build_event',
  'legacy_asset_version_map',
  'role_definition_revision',
  'schema_imports',
  'ontology_imports',
  'ontology_mapping_reviews',
  'lease_quarantine',
  'outbox_deliveries',
  'market_ready_evidence',
  'normalized_run_event',
  'artifact_release_pointer',
  'candidate_regression_evidence',
];

const hash = (ch) => `sha256:${ch.repeat(64)}`;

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

function record(line) {
  console.log(`ITEM110 ${line}`);
}

function runDocker(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8', timeout: 60_000 });
  const clean = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();
  return {
    ok: !result.error && result.status === 0,
    stdout: clean(result.stdout),
    stderr: clean(result.stderr || result.error?.message || ''),
  };
}

async function applyAllMigrations(client) {
  const mod = await import('../db/migrations.mjs');
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const beforeRoles = (await client.query("SELECT count(*)::int AS n FROM pg_roles WHERE rolname = 'eaagp_app'")).rows[0].n;
  assert.equal(beforeRoles, 0, 'fresh isolated database must not have eaagp_app before migrations');
  for (const file of mod.migrations) {
    await mod.ensureEaagpAppRole(client, file);
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }
  return mod;
}

function sqlStatements(file) {
  const sql = readFileSync(file, 'utf8').replace(/--[^\n]*/g, '');
  return sql.split(';').map((part) => part.trim()).filter(Boolean);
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

async function expectDenied(client, label, sql, params = []) {
  await client.query('BEGIN');
  let caught = null;
  try {
    await client.query(sql, params);
  } catch (error) {
    caught = error;
  } finally {
    await client.query('ROLLBACK');
  }
  assert.ok(caught, `${label} succeeded under eaagp_app`);
  assert.equal(caught.code, '42501', `${label}: ${caught.code} ${caught.message}`);
}

test('item110：eaagp_app 审计/追加表 UPDATE/DELETE/TRUNCATE 被拒，INSERT/生命周期/outbox 正常', { timeout: 300_000 }, async (t) => {
  let epg;
  let owner;
  let appClient;
  let appPool;
  const cleanup = [];

  let config;
  if (EXTERNAL_DATABASE_URL) {
    config = { connectionString: EXTERNAL_DATABASE_URL };
    await waitForPostgres(config);
    const probe = new Client(config);
    await probe.connect();
    const tables = (await probe.query("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'")).rows[0].n;
    const who = (await probe.query('SELECT current_user AS user_name')).rows[0];
    await probe.end();
    assert.equal(tables, 0, 'ITEM110_AUDIT_DATABASE_URL must point at an empty isolated database');
    assert.equal(who.user_name, 'mfg', 'ITEM110_AUDIT_DATABASE_URL must connect as session user mfg');
    record('database=external');
  } else {
    // CI 有 Docker 时优先一次性 postgres:16；本机 Docker 不可用则记录并回退 embedded。
    const dockerProbe = runDocker(['version', '--format', '{{.Server.Version}}']);
    if (dockerProbe.ok) {
      const container = `item110-audit-${process.pid}`;
      const port = await freePort();
      runDocker(['rm', '-f', container]);
      cleanup.push(async () => { runDocker(['rm', '-f', container]); });
      const started = runDocker([
        'run', '-d', '--name', container,
        '-e', `POSTGRES_USER=${USER}`,
        '-e', `POSTGRES_PASSWORD=${PASS}`,
        '-e', `POSTGRES_DB=${DB}`,
        '-p', `127.0.0.1:${port}:5432`,
        'postgres:16',
      ]);
      if (started.ok) {
        config = { host: '127.0.0.1', port, user: USER, password: PASS, database: DB };
        try {
          await waitForPostgres(config);
          record(`database=docker postgres:16 container=${container} docker_server=${dockerProbe.stdout}`);
        } catch (error) {
          record(`docker_postgres16_ready_failed=${String(error?.message ?? error).replace(/\s+/g, ' ').slice(0, 160)} fallback=embedded`);
          config = null;
          runDocker(['rm', '-f', container]);
        }
      } else {
        record(`docker_run_failed=${(started.stderr || 'unknown').slice(0, 160)} fallback=embedded`);
      }
    } else {
      record(`docker_unavailable=${(dockerProbe.stderr || 'unknown').slice(0, 160)} fallback=embedded`);
    }
    if (!config) {
      const port = await freePort();
      epg = new EmbeddedPostgres({
        databaseDir: PG_DIR,
        user: USER,
        password: PASS,
        port,
        persistent: false,
        initdbFlags: ['--locale=C', '--encoding=UTF8'],
        onLog: () => {},
      });
      try {
        await epg.initialise();
        await epg.start();
        await epg.createDatabase(DB);
      } catch (error) {
        await epg.stop().catch(() => {});
        throw new Error(
          `embedded PostgreSQL failed to start: ${error?.message ?? error}\n`
          + 'Windows non-ASCII install path can break initdb; set ITEM110_AUDIT_DATABASE_URL '
          + 'to a one-off postgres:16 instance (or ITEM110_AUDIT_PGDATA to an ASCII data directory).',
        );
      }
      cleanup.push(async () => {
        await epg?.stop().catch(() => {});
        try { rmSync(PG_DIR, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { /* Windows 句柄可能晚释放 */ }
      });
      config = { host: '127.0.0.1', port, user: USER, password: PASS, database: DB };
      await waitForPostgres(config);
      record('database=embedded');
    }
  }

  t.after(async () => {
    await appPool?.end().catch(() => {});
    await appClient?.end().catch(() => {});
    await owner?.end().catch(() => {});
    for (const step of cleanup) await step();
  });

  owner = new Client(config);
  await owner.connect();
  const version = (await owner.query('SELECT version() AS v')).rows[0].v;
  record(`server=${version}`);
  const migrationsModule = await applyAllMigrations(owner);
  assert.ok(migrationsModule.migrations.includes('migration-v75-audit-append-only-revoke.sql'));
  assert.ok(migrationsModule.EAAGP_APP_ROLE_MIGRATIONS.includes('migration-v75-audit-append-only-revoke.sql'));
  record('migrations=applied');

  const v75Path = new URL('../db/migration-v75-audit-append-only-revoke.sql', import.meta.url);
  const v75Statements = sqlStatements(v75Path);
  assert.equal(v75Statements.length, REVOKED_TABLES.length, 'v75 must have one REVOKE per confirmed table');
  const v75Text = readFileSync(v75Path, 'utf8');
  assert.equal(/CREATE\s+ROLE/i.test(v75Text), false, 'role creation stays in migrations.mjs ensureEaagpAppRole');
  for (const table of REVOKED_TABLES) {
    assert.ok(v75Text.includes(`ON TABLE ${table} FROM eaagp_app`), `v75 missing table ${table}`);
  }

  const checkPrivileges = async (where) => {
    for (const table of REVOKED_TABLES) {
      const p = (await owner.query(
        `SELECT has_table_privilege('eaagp_app', $1, 'SELECT') AS sel,
                has_table_privilege('eaagp_app', $1, 'INSERT') AS ins,
                has_table_privilege('eaagp_app', $1, 'UPDATE') AS upd,
                has_table_privilege('eaagp_app', $1, 'DELETE') AS del,
                has_table_privilege('eaagp_app', $1, 'TRUNCATE') AS tru`,
        [`public.${table}`],
      )).rows[0];
      assert.deepEqual(
        { sel: p.sel, ins: p.ins, upd: p.upd, del: p.del, tru: p.tru },
        { sel: true, ins: true, upd: false, del: false, tru: false },
        `${where}: eaagp_app privileges on ${table}`,
      );
      const o = (await owner.query(
        `SELECT has_table_privilege('mfg', $1, 'UPDATE') AS upd,
                has_table_privilege('mfg', $1, 'DELETE') AS del,
                has_table_privilege('mfg', $1, 'TRUNCATE') AS tru`,
        [`public.${table}`],
      )).rows[0];
      assert.deepEqual({ upd: o.upd, del: o.del, tru: o.tru }, { upd: true, del: true, tru: true }, `owner bypass on ${table}`);
    }
    // outbox_events is deliberately untouched so the relay can still UPDATE status/retry metadata.
    const outbox = (await owner.query(
      `SELECT has_table_privilege('eaagp_app', 'public.outbox_events', 'SELECT') AS sel,
              has_table_privilege('eaagp_app', 'public.outbox_events', 'INSERT') AS ins,
              has_table_privilege('eaagp_app', 'public.outbox_events', 'UPDATE') AS upd,
              has_table_privilege('eaagp_app', 'public.outbox_events', 'DELETE') AS del`,
    )).rows[0];
    assert.deepEqual(outbox, { sel: true, ins: true, upd: true, del: true }, `${where}: outbox_events must keep relay UPDATE`);
  };
  await checkPrivileges('after v75');
  record(`revoked_tables=${REVOKED_TABLES.length}`);

  appClient = new Client(config);
  await appClient.connect();
  await appClient.query('SET ROLE eaagp_app');
  const who = (await appClient.query(
    `SELECT current_user AS app_user, session_user AS login_user, r.rolsuper, r.rolcanlogin, r.rolbypassrls
       FROM pg_roles r WHERE r.rolname = current_user`,
  )).rows[0];
  assert.deepEqual(who, { app_user: 'eaagp_app', login_user: 'mfg', rolsuper: false, rolcanlogin: false, rolbypassrls: false });
  record('role=eaagp_app nologin/non-superuser');

  // Denial for every revoked table using real SQL (PostgreSQL checks privilege before rows).
  for (const table of REVOKED_TABLES) {
    const column = (await owner.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema='public' AND table_name=$1 AND is_generated='NEVER'
        ORDER BY ordinal_position LIMIT 1`,
      [table],
    )).rows[0].column_name;
    assert.ok(column, `no column for ${table}`);
    await expectDenied(appClient, `UPDATE ${table}`, `UPDATE public."${table}" SET "${column}" = "${column}" WHERE false`);
    await expectDenied(appClient, `DELETE ${table}`, `DELETE FROM public."${table}" WHERE false`);
    await expectDenied(appClient, `TRUNCATE ${table}`, `TRUNCATE TABLE public."${table}"`);
  }
  record(`42501 denial probes=${REVOKED_TABLES.length * 3} (UPDATE/DELETE/TRUNCATE)`);

  // Prerequisite asset/version rows can still be INSERTed as eaagp_app.
  await appClient.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status) VALUES
       ('asset.item110', 'tool', 'item110 tool', 'u.owner', $1, 'active'),
       ('asset.item110.import', 'tool', 'item110 import', 'u.owner', $1, 'active'),
       ('asset.item110.ont', 'ontology', 'item110 ontology', 'u.owner', $1, 'active')`,
    [TENANT],
  );
  await appClient.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, schema, deps, acl, source, asset_type_code, type_schema_version)
     VALUES
       ('asset.item110@1.0.0', 'asset.item110', '1.0.0', $1, '{}'::jsonb, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb, 'tool', 'eaagp.tool/v1'),
       ('asset.item110.import@1.0.0', 'asset.item110.import', '1.0.0', $2, '{}'::jsonb, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb, 'tool', 'eaagp.tool/v1')`,
    [hash('1'), hash('2')],
  );

  const fixtures = {
    async asset_audit_event() {
      const first = await appendAssetAuditEvent(appClient, {
        tenantId: TENANT,
        chainId: `${TENANT}:item110:a`,
        action: 'ast.version.freeze',
        resourceType: 'asset_version',
        resourceId: 'asset.item110@1.0.0',
        outcome: 'SUCCEEDED',
        safeReasonCode: 'ITEM110_APPEND_1',
        requestId: 'req-item110-audit-1',
      });
      const second = await appendAssetAuditEvent(appClient, {
        tenantId: TENANT,
        chainId: `${TENANT}:item110:a`,
        action: 'ast.version.freeze',
        resourceType: 'asset_version',
        resourceId: 'asset.item110@1.0.0',
        outcome: 'SUCCEEDED',
        safeReasonCode: 'ITEM110_APPEND_2',
        requestId: 'req-item110-audit-2',
      });
      assert.equal(first.sequence, 1);
      assert.equal(second.sequence, 2);
      assert.equal(second.prevEventHash, first.eventHash);
    },
    async asset_lifecycle_event() {
      const input = {
        assetId: 'asset.item110',
        versionId: 'asset.item110@1.0.0',
        toState: 'FROZEN',
        fromState: null,
        actorType: 'service',
        actorId: 'item110',
        requestId: 'req-item110-lifecycle',
        tenantId: TENANT,
        reason: 'item110 audit revoke test',
        idempotencyKey: 'item110:lifecycle:freeze',
      };
      await appClient.query('BEGIN');
      try {
        const first = await recordLifecycleEvent(appClient, input);
        const replay = await recordLifecycleEvent(appClient, input);
        assert.equal(first.replayed, false);
        assert.equal(replay.replayed, true);
        assert.equal(replay.event.event_id, first.event.event_id);
        await appClient.query('COMMIT');
      } catch (error) {
        await appClient.query('ROLLBACK').catch(() => {});
        throw error;
      }
    },
    async audit_event() {
      await appClient.query(
        `INSERT INTO audit_event
           (event_id, chain_id, sequence, tenant_id, occurred_at, actor_type, actor_id, action,
            resource_type, resource_id, outcome, prev_event_hash, event_hash)
         VALUES ('evt.item110.audit', 'chain.item110', 1, $1, now(), 'service', 'item110',
                 'ast.version.freeze', 'asset_version', 'asset.item110@1.0.0', 'SUCCEEDED', $2, $3)`,
        [TENANT, hash('a'), hash('b')],
      );
    },
    async audit_checkpoint() {
      await appClient.query(
        `INSERT INTO audit_checkpoint
           (checkpoint_id, chain_id, from_sequence, to_sequence, head_event_hash, merkle_root, signed_at, key_id)
         VALUES ('chk.item110', 'chain.item110', 1, 1, $1, $2, now(), 'item110-key')`,
        [hash('c'), hash('d')],
      );
    },
    async erp_audit_event() {
      await appClient.query(
        `INSERT INTO erp_audit_event
           (event_id, sequence, tenant_id, occurred_at, actor_type, actor_id, event_type, outcome,
            adapter_mode, payload_hash, prev_chain_hash, chain_hash)
         VALUES ('erp.item110', 1, $1, now(), 'service', 'item110', 'erp.query_work_order', 'SUCCEEDED',
                 'mock', $2, $3, $4)`,
        [TENANT, hash('e'), hash('f'), hash('0')],
      );
    },
    async runtime_audit_event() {
      await appClient.query(
        `INSERT INTO runtime_audit_event
           (event_id, tenant_id, runtime_identity, action, resource, outcome)
         VALUES ('rt.item110', $1, 'rit.item110', 'knowledge.retrieve', 'asset.item110@1.0.0', 'PERMIT')`,
        [TENANT],
      );
    },
    async authorization_decisions() {
      await appClient.query(
        `INSERT INTO authorization_decisions (id, subject, resource, action, decision, tenant_id)
         VALUES ('dec.item110', 'u.owner', 'asset.item110', 'ast.version.read', 'PERMIT', $1)`,
        [TENANT],
      );
    },
    async authz_log() {
      await appClient.query(
        `INSERT INTO authz_log (user_id, resource, action, data_scope, allowed)
         VALUES ('u.owner', 'asset.item110', 'ast.version.read', '{}', true)`,
      );
    },
    async run_ledger() {
      await appClient.query(`INSERT INTO run_ledger (who, post) VALUES ('u.owner', 'item110')`);
    },
    async approval_decisions() {
      await appClient.query(
        `INSERT INTO approvals (id, tenant_id, approval_type, status)
         VALUES ('apr.item110', $1, 'action', 'PENDING')`,
        [TENANT],
      );
      await appClient.query(
        `INSERT INTO approval_decisions
           (id, approval_id, approver_id, decision, tenant_id, decision_source, requester_principal_id)
         VALUES ('ad.item110', 'apr.item110', 'u.approver', 'APPROVE', $1, 'API', 'u.requester')`,
        [TENANT],
      );
    },
    async gate_decisions() {
      await appClient.query(
        `INSERT INTO evaluation_runs (id, tenant_id, artifact_id)
         VALUES ('evr.item110', $1, 'art.item110')`,
        [TENANT],
      );
      await appClient.query(
        `INSERT INTO gate_decisions (id, evaluation_run_id, decision, reasons)
         VALUES ('gd.item110', 'evr.item110', 'passed', '{}'::jsonb)`,
      );
    },
    async sec_resource_revocation_decision() {
      await appClient.query(
        `INSERT INTO sec_resource_revocation
           (id, tenant_id, resource_id, reason, security_incident_id, payload_hash, requested_by, expires_at)
         VALUES ('rev.item110', $1, 'res.item110', 'item110 test', 'inc.item110', $2, 'u.requester', now() + interval '1 hour')`,
        [TENANT, hash('9')],
      );
      await appClient.query(
        `INSERT INTO sec_resource_revocation_decision (id, tenant_id, revocation_id, principal_id, decision)
         VALUES ('revd.item110', $1, 'rev.item110', 'u.approver', 'APPROVE')`,
        [TENANT],
      );
    },
    async flt_resource_access_event() {
      await appClient.query(
        `INSERT INTO flt_resource_access_event (event_id, tenant_id, action, decision, http_status)
         VALUES ('flt.access.item110', $1, 'resource.gate', 'ALLOW', 200)`,
        [TENANT],
      );
    },
    async flt_resource_attestation() {
      await appClient.query(
        `INSERT INTO flt_dsh_resource
           (resource_id, tenant_id, node_id, runtime_instance_id, display_name, tenant_binding, node_public_key)
         VALUES ('flt.res.item110', $1, 'node.item110', 'rin.item110', 'item110 resource', $1, 'pubkey-item110')`,
        [TENANT],
      );
      await appClient.query(
        `INSERT INTO flt_resource_attestation (attestation_id, tenant_id, resource_id, attestation_version, result)
         VALUES ('flt.att.item110', $1, 'flt.res.item110', 1, 'PASS')`,
        [TENANT],
      );
    },
    async knowledge_index_build_event() {
      await appClient.query(
        `INSERT INTO knowledge_index_build
           (index_build_id, tenant_id, asset_id, asset_version_id, content_digest, document_manifest_digest,
            build_spec_digest, provider_ref, engine, engine_config_digest, idempotency_key)
         VALUES ('kib.item110', $1, 'asset.item110', 'asset.item110@1.0.0', $2, $3, $4, 'ragflow@1', 'ragflow', $5, 'item110-build')`,
        [TENANT, hash('3'), hash('4'), hash('5'), hash('6')],
      );
      await appClient.query(
        `INSERT INTO knowledge_index_build_event
           (event_id, idempotency_key, tenant_id, index_build_id, from_status, to_status)
         VALUES ('kibe.item110', 'item110-build-event', $1, 'kib.item110', null, 'PENDING')`,
        [TENANT],
      );
    },
    async legacy_asset_version_map() {
      await appClient.query(
        `INSERT INTO legacy_asset_version_map
           (legacy_asset_id, legacy_version, mapping_status, mapping_revision)
         VALUES ('asset.item110', '1.0.0', 'UNMAPPED', 1)`,
      );
    },
    async role_definition_revision() {
      await appClient.query(`INSERT INTO role_definition (id, name, tenant_id) VALUES ('role.item110', 'item110 role', $1)`, [TENANT]);
      await appClient.query(
        `INSERT INTO role_definition_revision
           (role_definition_id, revision, tenant_id, definition_json, definition_digest, actor)
         VALUES ('role.item110', 1, $1, '{}'::jsonb, $2, 'u.owner')`,
        [TENANT, hash('7')],
      );
    },
    async schema_imports() {
      await appClient.query(
        `INSERT INTO schema_imports
           (id, tenant_id, schema_version_id, imported_version_id, imported_digest, required, created_by)
         VALUES ('simp.item110', $1, 'asset.item110@1.0.0', 'asset.item110.import@1.0.0', $2, true, 'u.owner')`,
        [TENANT, hash('2')],
      );
    },
    async ontology_imports() {
      await appClient.query(
        `INSERT INTO ontology_imports
           (id, tenant_id, ontology_id, imported_ontology_id, imported_version, required, created_by)
         VALUES ('oimp.item110', $1, 'asset.item110.ont', 'asset.item110.import', '1.0.0', true, 'u.owner')`,
        [TENANT],
      );
    },
    async ontology_mapping_reviews() {
      await appClient.query(
        `INSERT INTO ontology_terms (id, tenant_id, ontology_id, stable_uri, version, version_uri, label) VALUES
           ('term.item110.a', $1, 'asset.item110.ont', 'urn:item110:a', '1.0.0', 'urn:item110:a:1.0.0', 'A'),
           ('term.item110.b', $1, 'asset.item110.ont', 'urn:item110:b', '1.0.0', 'urn:item110:b:1.0.0', 'B')`,
        [TENANT],
      );
      await appClient.query(
        `INSERT INTO ontology_mappings (id, tenant_id, ontology_id, source_term_id, target_term_id, input_digest)
         VALUES ('map.item110', $1, 'asset.item110.ont', 'term.item110.a', 'term.item110.b', $2)`,
        [TENANT, hash('8')],
      );
      await appClient.query(
        `INSERT INTO ontology_mapping_reviews (id, mapping_id, mapping_revision, decision, reviewer_id, input_digest)
         VALUES ('maprev.item110', 'map.item110', 1, 'REVIEWED', 'u.owner', $1)`,
        [hash('8')],
      );
    },
    async lease_quarantine() {
      await appClient.query(
        `INSERT INTO lease_quarantine (id, lease_id, node_id, reason_code, sequence, detail)
         VALUES ('lq.item110', 'lease.item110', 'node.item110', 'SEQUENCE_GAP', 2, '{}'::jsonb)`,
      );
    },
    async outbox_deliveries() {
      const event = (await appClient.query(
        "SELECT id FROM outbox_events WHERE aggregate_type='asset_version' AND aggregate_id='asset.item110@1.0.0' ORDER BY id LIMIT 1",
      )).rows[0];
      assert.ok(event, 'lifecycle outbox row must exist before delivery receipt insert');
      await appClient.query(
        `INSERT INTO outbox_deliveries (consumer, outbox_event_id, delivery_key)
         VALUES ('item110-consumer', $1, 'item110-delivery-key')`,
        [event.id],
      );
    },
    async market_ready_evidence() {
      await appClient.query(
        `INSERT INTO market_session
           (session_id, tenant_id, principal_user_id, org_position_id, grant_id, release_id,
            release_manifest_id, release_manifest_digest, resolved_version, resource_id, resource_tenant_id,
            attestation_digest, purpose, idempotency_key, create_request_digest, session_manifest_id,
            manifest_digest, lease_id)
         VALUES ('session.item110', $1, 'u.owner', 'pos.item110', 'grant.item110', 'rel.item110',
                 'rm.item110', $2, '{}'::jsonb, 'flt.res.item110', $1, $3, 'item110', 'item110-session',
                 $4, 'sm.item110', $5, 'lease.item110')`,
        [TENANT, hash('a'), hash('b'), hash('c'), hash('d')],
      );
      await appClient.query(
        `INSERT INTO market_lease
           (lease_id, tenant_id, session_id, session_manifest_digest, resource_id, sequence, nonce,
            ttl_seconds, issued_at, expires_at, renew_after, signing_key_id, lease)
         VALUES ('lease.item110', $1, 'session.item110', $2, 'flt.res.item110', 1, 'nonce-item110',
                 300, now(), now() + interval '5 minutes', now() + interval '1 minute', 'key.item110', '{}'::jsonb)`,
        [TENANT, hash('d')],
      );
      await appClient.query(
        `INSERT INTO market_ready_evidence
           (evidence_row_id, tenant_id, session_id, session_manifest_id, session_manifest_digest, lease_id,
            nonce, idempotency_key, request_digest, evidence_digest, status, evidence)
         VALUES ('ev.item110', $1, 'session.item110', 'sm.item110', $2, 'lease.item110',
                 'nonce-item110-ready', 'item110-ready', $3, $4, 'READY', '{}'::jsonb)`,
        [TENANT, hash('d'), hash('e'), hash('f')],
      );
    },
    async normalized_run_event() {
      await appClient.query(
        `INSERT INTO normalized_run_event (event_id, event_type, tenant_id) VALUES ('nre.item110', 'run.completed', $1)`,
        [TENANT],
      );
    },
    async artifact_release_pointer() {
      await appClient.query(
        `INSERT INTO artifact_release_pointer
           (id, idempotency_key, version_ids, version_set_digest, content_digest, size_bytes, object_uri, payload_digest)
         VALUES ('rel.item110', 'item110-release-key', '["asset.item110@1.0.0"]'::jsonb, $1, $2, 3, 'file:///item110.bin', $3)`,
        [hash('1'), hash('2'), hash('3')],
      );
    },
    async candidate_regression_evidence() {
      await appClient.query(
        `INSERT INTO asset_candidates (id, tenant_id, source_task_run_id, source_digest)
         VALUES ('cand.item110', $1, 'run.item110', $2)`,
        [TENANT, hash('c')],
      );
      await appClient.query(
        `INSERT INTO candidate_regression_evidence
           (id, candidate_id, environment_level, evidence_digest, test_results, external_system_called, model_invoked, created_by)
         VALUES ('cev.item110', 'cand.item110', 'E0', $1, '[]'::jsonb, false, false, 'u.owner')`,
        [hash('d')],
      );
    },
  };

  for (const table of REVOKED_TABLES) {
    const fixture = fixtures[table];
    assert.ok(fixture, `missing INSERT fixture for ${table}`);
    await fixture();
    const count = (await owner.query(`SELECT count(*)::int AS n FROM public."${table}"`)).rows[0].n;
    assert.ok(count >= 1, `INSERT did not leave a row in ${table}`);
  }
  record(`INSERT ok=${REVOKED_TABLES.length}`);

  // audit chain rows are linked; lifecycle projection + audit + outbox were written in one txn.
  const chain = (await owner.query(
    `SELECT sequence, prev_event_hash, event_hash FROM asset_audit_event
      WHERE chain_id=$1 ORDER BY sequence`,
    [`${TENANT}:item110:a`],
  )).rows;
  assert.equal(chain.length, 2);
  assert.equal(chain[0].sequence, 1);
  assert.equal(chain[1].sequence, 2);
  assert.equal(chain[1].prev_event_hash, chain[0].event_hash);
  const lifecycle = (await owner.query(
    `SELECT e.event_id, e.to_state, av.lifecycle_state
       FROM asset_lifecycle_event e JOIN asset_version av ON av.id=e.asset_version_id
      WHERE e.idempotency_key='item110:lifecycle:freeze'`,
  )).rows[0];
  assert.equal(lifecycle.to_state, 'FROZEN');
  assert.equal(lifecycle.lifecycle_state, 'FROZEN');
  record(`asset_audit_event chain=2 asset_lifecycle_event=FROZEN projection=FROZEN`);

  // outbox relay still works as eaagp_app (UPDATE outbox_events status/retry columns must not be revoked).
  appPool = bindAppRole(new Pool({ ...config, max: 4 }));
  const subjects = [];
  const sent = await relayOutboxOnce(appPool, async (subject) => { subjects.push(subject); });
  assert.ok(sent >= 1, `relayOutboxOnce sent=${sent}`);
  assert.ok(subjects.includes('asset.version.frozen.v1'), `subjects=${subjects.join(',')}`);
  const outboxRow = (await owner.query(
    `SELECT status, sent_at FROM outbox_events
      WHERE aggregate_type='asset_version' AND aggregate_id='asset.item110@1.0.0'
        AND event_type='asset.version.frozen.v1' ORDER BY id LIMIT 1`,
  )).rows[0];
  assert.equal(outboxRow.status, 'sent');
  assert.ok(outboxRow.sent_at);
  record('outbox_events relay UPDATE status=sent as eaagp_app');

  // Denial still holds with rows present, and owner mfg bypass remains.
  for (const table of REVOKED_TABLES) {
    const column = (await owner.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema='public' AND table_name=$1 AND is_generated='NEVER'
        ORDER BY ordinal_position LIMIT 1`,
      [table],
    )).rows[0].column_name;
    await expectDenied(appClient, `UPDATE ${table} with rows`, `UPDATE public."${table}" SET "${column}" = "${column}"`);
    await expectDenied(appClient, `DELETE ${table} with rows`, `DELETE FROM public."${table}"`);
  }
  const countsBeforeReplay = Object.fromEntries(
    await Promise.all(REVOKED_TABLES.map(async (table) => [table, (await owner.query(`SELECT count(*)::int AS n FROM public."${table}"`)).rows[0].n])),
  );
  await owner.query('BEGIN');
  try {
    const own = await owner.query(
      "UPDATE asset_audit_event SET safe_reason_code='OWNER_BYPASS' WHERE request_id='req-item110-audit-1'",
    );
    assert.equal(own.rowCount, 1, 'mfg (owner/superuser) should still bypass the revoke');
  } finally {
    await owner.query('ROLLBACK');
  }

  // v75 is idempotent: replay twice, privileges stay revoked, rows untouched.
  for (let round = 0; round < 2; round += 1) {
    for (const statement of v75Statements) await owner.query(statement);
  }
  await checkPrivileges('after v75 replay');
  for (const table of REVOKED_TABLES) {
    const after = (await owner.query(`SELECT count(*)::int AS n FROM public."${table}"`)).rows[0].n;
    assert.equal(after, countsBeforeReplay[table], `replaying v75 changed rows in ${table}`);
  }
  record('v75 replay x2 idempotent; privileges unchanged; rows unchanged');
  record(`owner_bypass=mfg; owner tests not used as eaagp_app pass`);
});
