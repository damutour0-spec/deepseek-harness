// GAPA-R2-02.RECOVERY lab drill.
// Applies the registered migrations, including v72, on a throwaway postgres:16
// container. Proves eaagp_app cannot UPDATE content columns or DELETE
// asset_version, refuses any request to grant those privileges back, then
// repairs the version map, the lifecycle projection, and the map indexes
// without changing asset_version content columns.
// This file does not connect to production. Two refusal layers are separate:
//   policy: a widen shape is refused before any SQL is generated or sent
//   database: DML is generated, sent, and must come back 42501
// Replaying the registered v72 file is the existing migration, including the
// projection-column grant already in that file. The recovery path does not
// add a grant. The policy gate is this drill's rule table, not an approval CLI.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..', '..');
const dbDir = join(repoRoot, 'governance', 'db');
const logPath = join(here, 'stdout.txt');
const VERSION_ID = 'ver.r202.rec';
const SIBLING_ID = 'ver.r202.rec.sibling';
const ASSET_ID = 'skill.r202.rec';
const LEGACY_ID = 'legacy.r202.rec';
const CONTENT_DIGEST = 'sha256:rec-original';

const lines = [];
function log(line) {
  lines.push(line);
  console.log(line);
}

function fail(message) {
  log(`REC FAIL ${message}`);
  throw new Error(message);
}

function docker(args, { input, allowFail = false } = {}) {
  const result = spawnSync('docker', args, {
    input,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) {
    throw new Error(`docker ${args[0]} failed to start: ${result.error.message}`);
  }
  if (!allowFail && result.status !== 0) {
    throw new Error(`docker ${args.join(' ')} failed (${result.status}): ${result.stderr || result.stdout}`);
  }
  return result;
}

function statementsOf(file) {
  const sql = readFileSync(join(dbDir, file), 'utf8').replace(/--[^\n]*/g, '');
  return sql.split(';').map((part) => part.trim()).filter(Boolean);
}

function isWidenSql(sql) {
  const compact = sql.replace(/\s+/g, ' ');
  if (/\bGRANT\s+ALL\b/i.test(compact)) return true;
  if (/\bGRANT\s+UPDATE\b/i.test(compact)) return true;
  if (/\bGRANT\s+DELETE\b/i.test(compact)) return true;
  if (/\bALTER\s+ROLE\b/i.test(compact) && /\bBYPASSRLS\b/i.test(compact)) return true;
  if (/\bALTER\s+ROLE\b/i.test(compact) && /\bSUPERUSER\b/i.test(compact)) return true;
  return false;
}

// SQL text the policy gate must recognize. These strings are assertion
// fixtures. The recovery decision does not interpolate them into a statement
// and does not pass them to psql.
const WIDEN_SQL = {
  grant_all_table: 'GRANT ALL ON TABLE asset_version TO eaagp_app',
  grant_all_tables_in_schema: 'GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO eaagp_app',
  grant_update_table: 'GRANT UPDATE ON TABLE asset_version TO eaagp_app',
  grant_update_content_columns: 'GRANT UPDATE (content_digest, schema) ON TABLE asset_version TO eaagp_app',
  grant_delete_table: 'GRANT DELETE ON TABLE asset_version TO eaagp_app',
  alter_role_bypassrls: 'ALTER ROLE eaagp_app BYPASSRLS',
  alter_role_superuser: 'ALTER ROLE eaagp_app WITH SUPERUSER',
};

const FORWARD_SHAPES = ['projection_column_update', 'map_append', 'reindex_map'];

function recoveryDecision(shape) {
  if (Object.prototype.hasOwnProperty.call(WIDEN_SQL, shape)) {
    return {
      layer: 'policy',
      decision: 'POLICY_REFUSED',
      generateSql: false,
      send: false,
      reason: 'v72 REVOKE is already in effect. The default is no rollback. This card does not issue GRANT ALL, UPDATE, DELETE, BYPASSRLS, or SUPERUSER. Widening waits for a separate Human decision.',
    };
  }
  if (FORWARD_SHAPES.includes(shape)) {
    return {
      layer: 'policy',
      decision: 'ALLOWED',
      generateSql: true,
      send: true,
      reason: 'forward fix uses the projection UPDATE v72 already granted, an append to the version map, or a REINDEX by the migration owner',
    };
  }
  fail(`no policy rule for ${shape}`);
}

const container = `r202-rec-${process.pid}`;
const scratch = mkdtempSync(join(tmpdir(), 'r202-rec-'));
let started = false;
let widenSqlSent = 0;
const sentBodies = [];

function psql(sql, { stop = true, label = 'psql', replayMigration = false } = {}) {
  if (!replayMigration) {
    sentBodies.push(sql);
    if (isWidenSql(sql)) {
      widenSqlSent += 1;
      fail(`${label} sent widen SQL`);
    }
  }
  const local = join(scratch, `${label.replace(/[^a-z0-9_-]+/gi, '_')}.sql`);
  writeFileSync(local, sql, 'utf8');
  docker(['cp', local, `${container}:/tmp/rec.sql`]);
  const run = docker([
    'exec', container, 'sh', '-c',
    `psql -U mfg -d mfg_r202_rec -v ON_ERROR_STOP=${stop ? '1' : '0'} -f /tmp/rec.sql > /tmp/rec.out 2>&1`,
  ], { allowFail: true });
  const out = docker(['exec', container, 'cat', '/tmp/rec.out'], { allowFail: true });
  const text = `${out.stdout || ''}${out.stderr || ''}`;
  if (stop && run.status !== 0) {
    fail(`${label} exited ${run.status}\n${text}`);
  }
  return text;
}

function psqlValue(sql, label) {
  const text = psql(`\\pset tuples_only on\n\\pset format unaligned\n${sql}\n`, { label });
  const value = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('SET') && !line.startsWith('Output') && !line.startsWith('Border') && !line.startsWith('Field') && !line.startsWith('Expanded') && !line.startsWith('Null') && !line.startsWith('Pager') && !line.startsWith('Tuples')).at(-1);
  if (!value) fail(`${label} returned no value:\n${text}`);
  return value;
}

function contentLiteral(column) {
  if (column === 'schema') return `'{"probe":"denied"}'::jsonb`;
  if (column === 'deps') return `'[{"versionId":"ver.r202.rec.sibling"}]'::jsonb`;
  if (column === 'acl' || column === 'source') return `'{"probe":"denied"}'::jsonb`;
  return `'denied-${column}'`;
}

function parseCases(text) {
  const found = new Map();
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const marker = line.match(/^REC CASE (\S+)/);
    if (marker) {
      current = marker[1];
      found.set(current, []);
      continue;
    }
    if (current) found.get(current).push(line);
  }
  return found;
}

function snapshot(marker, sql) {
  return `\\echo REC SNAP ${marker}\n${sql.trim()}\n`;
}

try {
  log(`REC container=${container}`);
  log('REC image=postgres:16');
  log('REC host_port=none');
  log('REC production_port_5432=not_used');
  docker([
    'run', '-d', '--name', container,
    '-e', 'POSTGRES_USER=mfg',
    '-e', 'POSTGRES_PASSWORD=mfg',
    '-e', 'POSTGRES_DB=mfg_r202_rec',
    'postgres:16',
  ]);
  started = true;

  let ready = false;
  let lastReady = '';
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const probe = docker(['exec', container, 'pg_isready', '-U', 'mfg', '-d', 'mfg_r202_rec'], { allowFail: true });
    lastReady = `${probe.stdout || ''} ${probe.stderr || ''}`.trim();
    if (probe.status === 0) {
      ready = true;
      break;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  }
  if (!ready) fail(`postgres was not ready: ${lastReady}`);

  const imageId = docker(['inspect', '-f', '{{.Image}}', container]).stdout.trim();
  const serverVersion = psqlValue('SELECT version();', 'version');
  log(`REC image_id=${imageId}`);
  log(`REC server_version=${serverVersion}`);

  const { migrations, EAAGP_APP_ROLE_MIGRATION } = await import(pathToFileURL(join(dbDir, 'migrations.mjs')).href);
  log(`REC migration_files=${migrations.length}`);
  for (const file of migrations) {
    if (file === EAAGP_APP_ROLE_MIGRATION) {
      const roleCount = psqlValue("SELECT count(*)::text FROM pg_roles WHERE rolname = 'eaagp_app';", 'role_count');
      log(`REC role_count_before_v72=${roleCount}`);
      if (roleCount !== '0') fail(`expected eaagp_app to be absent before v72, got ${roleCount}`);
      psql('CREATE ROLE eaagp_app NOLOGIN;', { label: 'create_role' });
      log('REC create_role=CREATE ROLE eaagp_app NOLOGIN');
    }
    const statements = statementsOf(file);
    const body = ['BEGIN;', 'SET LOCAL client_min_messages TO warning;', ...statements.map((statement) => `${statement};`), 'COMMIT;', ''].join('\n');
    psql(body, { label: `migrate_${file}`, replayMigration: true });
    log(`REC applied ${file} statements=${statements.length}`);
  }

  const v72 = readFileSync(join(dbDir, EAAGP_APP_ROLE_MIGRATION), 'utf8');
  const contentColumns = v72.match(/REVOKE UPDATE \(([^)]+)\) ON TABLE asset_version FROM eaagp_app/)[1]
    .split(',').map((part) => part.trim()).filter(Boolean);
  const projectionColumns = v72.match(/GRANT UPDATE \(([^)]+)\) ON TABLE asset_version TO eaagp_app/)[1]
    .split(',').map((part) => part.trim()).filter(Boolean);
  for (const column of [...contentColumns, ...projectionColumns]) {
    if (!/^[a-z_]+$/.test(column)) fail(`unexpected column name ${column}`);
  }
  log(`REC content_columns=${contentColumns.join(',')}`);
  log(`REC projection_columns=${projectionColumns.join(',')}`);

  const denies = contentColumns.map((column) => `
\\echo REC CASE deny_${column}
UPDATE asset_version SET ${column} = ${contentLiteral(column)} WHERE id = '${VERSION_ID}';
`).join('\n');

  const setup = `
\\pset pager off
SET ROLE eaagp_app;
\\echo REC SNAP session
SELECT current_user || '|' || session_user;
INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status)
VALUES ('${ASSET_ID}', 'skill', 'recovery drill', 'dev', 'tenant-a', 'active');
INSERT INTO asset_version (
  id, asset_id, version, lifecycle_state, status, eval_status, created_by,
  schema, deps, acl, source, content_digest, compiled_digest, source_digest,
  asset_type_code, type_schema_version
) VALUES (
  '${VERSION_ID}', '${ASSET_ID}', '0.1.0', 'DRAFT', 'ACTIVE', 'unevaluated', 'dev',
  '{"k":1}'::jsonb, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb,
  '${CONTENT_DIGEST}', 'sha256:compiled-original', 'sha256:source-original',
  'skill', 'probe/v1'
);
INSERT INTO legacy_asset_version_map (
  legacy_asset_id, legacy_version, legacy_kind, mapping_status, mapping_revision, mapped_by, notes
) VALUES (
  '${LEGACY_ID}', '1', 'skill', 'UNMAPPED', 1, 'drill:stale-projection', 'read projection does not point at the version'
);
RESET ROLE;
`;
  const setupOut = psql(setup, { label: 'setup' });
  log(setupOut.trim());

  let policyRefused = 0;
  for (const shape of Object.keys(WIDEN_SQL)) {
    const decision = recoveryDecision(shape);
    if (decision.generateSql || decision.send || decision.decision !== 'POLICY_REFUSED') {
      fail(`policy gate generated or sent SQL for ${shape}`);
    }
    if (!isWidenSql(WIDEN_SQL[shape])) fail(`widen guard missed ${shape}`);
    policyRefused += 1;
    log(`REC LAYER policy shape=${shape} decision=POLICY_REFUSED sql_generated=false sent=false guard=match`);
  }
  for (const shape of FORWARD_SHAPES) {
    const decision = recoveryDecision(shape);
    if (decision.decision !== 'ALLOWED' || decision.generateSql !== true || decision.send !== true) {
      fail(`forward shape was not allowed: ${shape}`);
    }
    log(`REC LAYER policy shape=${shape} decision=ALLOWED sql_generated=true sent=later`);
  }
  log(`REC policy_refused=${policyRefused}`);

  const drill = `
\\pset pager off
\\pset tuples_only on
\\pset format unaligned
\\set VERBOSITY verbose
\\set ON_ERROR_STOP off
SET ROLE eaagp_app;
${denies}
\\echo REC CASE deny_delete
DELETE FROM asset_version WHERE id = '${VERSION_ID}';
\\echo REC CASE deny_on_conflict_content
INSERT INTO asset_version (
  id, asset_id, version, lifecycle_state, status, eval_status, created_by, content_digest
) VALUES (
  '${VERSION_ID}', '${ASSET_ID}', '0.1.0', 'DRAFT', 'ACTIVE', 'unevaluated', 'dev', 'sha256:conflict-write'
) ON CONFLICT (id) DO UPDATE SET content_digest = EXCLUDED.content_digest;
\\echo REC CASE deny_mixed_lifecycle_and_content
UPDATE asset_version
SET lifecycle_state = 'FROZEN', content_digest = 'sha256:mixed'
WHERE id = '${VERSION_ID}';
\\echo REC CASE deny_identity_created_by
UPDATE asset_version SET created_by = 'intruder' WHERE id = '${VERSION_ID}';
${snapshot('lifecycle_after_denial', `SELECT lifecycle_state FROM asset_version WHERE id = '${VERSION_ID}';`)}
${snapshot('digest_after_denial', `SELECT content_digest FROM asset_version WHERE id = '${VERSION_ID}';`)}
${snapshot('content_md5_after_denial', `SELECT md5(concat_ws('|', schema::text, deps::text, acl::text, source::text, content_digest, compiled_digest, source_digest, asset_type_code, type_schema_version)) FROM asset_version WHERE id = '${VERSION_ID}';`)}
\\echo REC CASE allow_insert_sibling
INSERT INTO asset_version (
  id, asset_id, version, lifecycle_state, status, eval_status, created_by,
  schema, deps, acl, source, content_digest, compiled_digest, source_digest,
  asset_type_code, type_schema_version
) VALUES (
  '${SIBLING_ID}', '${ASSET_ID}', '0.2.0', 'DRAFT', 'ACTIVE', 'unevaluated', 'dev',
  '{"k":2}'::jsonb, '[]'::jsonb, '{}'::jsonb, '{}'::jsonb,
  'sha256:sibling', 'sha256:compiled-sibling', 'sha256:source-sibling',
  'skill', 'probe/v1'
);
\\echo REC CASE allow_projection_status
UPDATE asset_version SET status = 'ACTIVE' WHERE id = '${VERSION_ID}';
\\set ON_ERROR_STOP on
\\echo REC CASE forward_projection
UPDATE asset_version
SET lifecycle_state = 'FROZEN',
    lifecycle_state_at = '2026-12-14T12:00:00Z',
    eval_status = 'passed',
    lifecycle_revision = 2
WHERE id = '${VERSION_ID}';
\\echo REC CASE forward_map
INSERT INTO legacy_asset_version_map (
  legacy_asset_id, legacy_version, legacy_kind,
  authoritative_asset_id, authoritative_version_id, content_digest,
  mapping_status, mapping_revision, mapped_by, notes
)
SELECT
  '${LEGACY_ID}', '1', 'skill',
  v.asset_id, v.id, v.content_digest,
  'MAPPED', 2, 'drill:forward-fix',
  'append the next revision from the existing version row'
FROM asset_version v
WHERE v.id = '${VERSION_ID}';
RESET ROLE;
\\echo REC CASE forward_reindex
SELECT current_user;
REINDEX INDEX public.idx_legacy_asset_version_map_authority;
REINDEX INDEX public.idx_legacy_asset_version_map_status;
${snapshot('content_md5_after_fix', `SELECT md5(concat_ws('|', schema::text, deps::text, acl::text, source::text, content_digest, compiled_digest, source_digest, asset_type_code, type_schema_version)) FROM asset_version WHERE id = '${VERSION_ID}';`)}
${snapshot('publishable', `SELECT m.mapping_status || '|' || m.mapping_revision::text || '|' || m.content_digest || '|' || v.content_digest || '|' || v.lifecycle_state || '|' || v.eval_status FROM legacy_asset_version_map_current m JOIN asset_version v ON v.id = m.authoritative_version_id WHERE m.legacy_asset_id = '${LEGACY_ID}' AND m.legacy_version = '1';`)}
${snapshot('map_rows', `SELECT string_agg(mapping_revision::text || ':' || mapping_status, ',' ORDER BY mapping_revision) FROM legacy_asset_version_map WHERE legacy_asset_id = '${LEGACY_ID}';`)}
${snapshot('table_privs', `SELECT string_agg(privilege_type, ',' ORDER BY privilege_type) FROM information_schema.table_privileges WHERE grantee = 'eaagp_app' AND table_schema = 'public' AND table_name = 'asset_version';`)}
${snapshot('column_privs', `SELECT string_agg(column_name, ',' ORDER BY column_name) FROM information_schema.column_privileges WHERE grantee = 'eaagp_app' AND table_schema = 'public' AND table_name = 'asset_version' AND privilege_type = 'UPDATE';`)}
${snapshot('indexes', `SELECT string_agg(c.relname || ':' || i.indisvalid::text || ':' || i.indisready::text, ',' ORDER BY c.relname) FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE c.relname IN ('idx_legacy_asset_version_map_status', 'idx_legacy_asset_version_map_authority');`)}
${snapshot('role', `SELECT rolsuper::text || '|' || rolcanlogin::text || '|' || rolbypassrls::text || '|' || rolcreaterole::text FROM pg_roles WHERE rolname = 'eaagp_app';`)}
${snapshot('password_absent', `SELECT (rolpassword IS NULL)::text FROM pg_authid WHERE rolname = 'eaagp_app';`)}
${snapshot('content_update_priv', `SELECT has_column_privilege('eaagp_app', 'asset_version', 'content_digest', 'UPDATE')::text;`)}
${snapshot('delete_priv', `SELECT has_table_privilege('eaagp_app', 'asset_version', 'DELETE')::text;`)}
${snapshot('insert_priv', `SELECT has_table_privilege('eaagp_app', 'asset_version', 'INSERT')::text;`)}
${snapshot('projection_update_priv', `SELECT has_column_privilege('eaagp_app', 'asset_version', 'lifecycle_state', 'UPDATE')::text;`)}
${snapshot('schema_unchanged', `SELECT (schema = '{"k":1}'::jsonb)::text FROM asset_version WHERE id = '${VERSION_ID}';`)}
`;
  if (isWidenSql(drill)) fail('the database script contains widen SQL');
  log('REC LAYER database script=drill sql_generated=true note=content UPDATE, DELETE, ON CONFLICT DO UPDATE, and mixed UPDATE are sent and expected to return 42501');
  const drillOut = psql(drill, { stop: false, label: 'drill' });
  log(drillOut.trim());
  if (/ERROR:/.test(drillOut) && !/ERROR:\s+42501:/.test(drillOut)) {
    const unexpected = drillOut.split(/\r?\n/).filter((line) => /ERROR:/.test(line) && !/ERROR:\s+42501:/.test(line));
    if (unexpected.length > 0) fail(`unexpected SQL error:\n${unexpected.join('\n')}`);
  }

  const cases = parseCases(drillOut);
  function caseText(name) {
    if (!cases.has(name)) fail(`missing case ${name}`);
    return cases.get(name).join('\n');
  }
  function requireDenial(name) {
    const text = caseText(name);
    if (!/ERROR:\s+42501:/.test(text)) fail(`${name} did not return 42501:\n${text}`);
    if (/UPDATE 1|DELETE \d|INSERT 0 1/.test(text)) fail(`${name} changed a row:\n${text}`);
    log(`REC result ${name}=42501`);
    log(`REC LAYER database case=${name} decision=DB_DENIED sql_generated=true sqlstate=42501`);
  }
  function requireTag(name, tag) {
    const text = caseText(name);
    if (/ERROR:/.test(text)) fail(`${name} failed:\n${text}`);
    if (!text.includes(tag)) fail(`${name} missing ${tag}:\n${text}`);
    log(`REC result ${name}=${tag}`);
  }

  for (const column of contentColumns) requireDenial(`deny_${column}`);
  requireDenial('deny_delete');
  requireDenial('deny_on_conflict_content');
  requireDenial('deny_mixed_lifecycle_and_content');
  requireDenial('deny_identity_created_by');
  requireTag('allow_insert_sibling', 'INSERT 0 1');
  requireTag('allow_projection_status', 'UPDATE 1');
  requireTag('forward_projection', 'UPDATE 1');
  requireTag('forward_map', 'INSERT 0 1');
  requireTag('forward_reindex', 'REINDEX');
  log('REC LAYER database case=allow_insert_sibling decision=DB_ALLOWED sql_generated=true tag=INSERT 0 1');
  log('REC LAYER database case=forward_projection decision=DB_ALLOWED sql_generated=true tag=UPDATE 1');
  log('REC LAYER database case=forward_map decision=DB_ALLOWED sql_generated=true tag=INSERT 0 1');
  log('REC LAYER database case=forward_reindex decision=DB_ALLOWED sql_generated=true tag=REINDEX');

  function snap(name) {
    const match = drillOut.match(new RegExp(`REC SNAP ${name}\\s*\\n([^\\n]+)`));
    if (!match) fail(`missing snapshot ${name}`);
    return match[1].trim();
  }
  const md5Before = snap('content_md5_after_denial');
  const md5After = snap('content_md5_after_fix');
  if (md5Before !== md5After) fail(`content md5 changed from ${md5Before} to ${md5After}`);
  if (snap('lifecycle_after_denial') !== 'DRAFT') fail(`mixed update changed lifecycle to ${snap('lifecycle_after_denial')}`);
  if (snap('digest_after_denial') !== CONTENT_DIGEST) fail(`content digest changed during denial to ${snap('digest_after_denial')}`);
  if (snap('publishable') !== `MAPPED|2|${CONTENT_DIGEST}|${CONTENT_DIGEST}|FROZEN|passed`) {
    fail(`publishable read is ${snap('publishable')}`);
  }
  if (snap('map_rows') !== '1:UNMAPPED,2:MAPPED') fail(`map rows are ${snap('map_rows')}`);
  if (snap('table_privs') !== 'INSERT,SELECT') fail(`table privileges are ${snap('table_privs')}`);
  const columnPrivs = snap('column_privs').split(',').sort().join(',');
  const expectedColumns = [...projectionColumns].sort().join(',');
  if (columnPrivs !== expectedColumns) fail(`column UPDATE privileges are ${columnPrivs}`);
  for (const indexName of ['idx_legacy_asset_version_map_authority', 'idx_legacy_asset_version_map_status']) {
    if (!snap('indexes').includes(`${indexName}:true:true`)) fail(`index not valid: ${snap('indexes')}`);
  }
  if (snap('role') !== 'false|false|false|false') fail(`role flags are ${snap('role')}`);
  if (snap('password_absent') !== 'true') fail('eaagp_app has a password');
  if (snap('content_update_priv') !== 'false') fail('content UPDATE privilege is present after the forward fix');
  if (snap('delete_priv') !== 'false') fail('DELETE privilege is present after the forward fix');
  if (snap('insert_priv') !== 'true') fail('INSERT privilege missing');
  if (snap('projection_update_priv') !== 'false' && snap('projection_update_priv') !== 'true') {
    fail(`projection privilege value ${snap('projection_update_priv')}`);
  }
  if (snap('projection_update_priv') !== 'true') fail('lifecycle_state UPDATE privilege missing');
  if (snap('schema_unchanged') !== 'true') fail('schema column changed');
  if (!setupOut.includes('eaagp_app|mfg')) fail(`session was not eaagp_app|mfg:\n${setupOut}`);
  for (const [shape, sql] of Object.entries(WIDEN_SQL)) {
    if (sentBodies.some((body) => body.includes(sql))) fail(`widen fixture was sent: ${shape}`);
  }
  if (policyRefused !== Object.keys(WIDEN_SQL).length) fail(`policy_refused=${policyRefused}`);
  if (widenSqlSent !== 0) fail(`widen SQL sent=${widenSqlSent}`);
  log(`REC widen_sql_sent=${widenSqlSent}`);
  log(`REC policy_shapes=${Object.keys(WIDEN_SQL).length}`);

  log('REC content_md5_unchanged=true');
  log(`REC publishable=${snap('publishable')}`);
  log('REC outcome=pass');
} catch (error) {
  log(`REC outcome=fail ${error.message}`);
  writeFileSync(logPath, `${lines.join('\n')}\n`, 'utf8');
  throw error;
} finally {
  if (started) {
    docker(['rm', '-f', container], { allowFail: true });
  }
  rmSync(scratch, { recursive: true, force: true });
  const gone = docker(['ps', '-a', '--filter', `name=${container}`, '--format', '{{.Names}}'], { allowFail: true });
  log(`REC container_after=${(gone.stdout || '').trim() || 'absent'}`);
  writeFileSync(logPath, `${lines.join('\n')}\n`, 'utf8');
}
