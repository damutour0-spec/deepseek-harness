// item 94 phase ② offline guards for the isolated drill.
// Pure filesystem and string checks. This module does not start Docker,
// PostgreSQL, or any network client, and it does not read credentials.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, basename, dirname, join, relative, resolve } from 'node:path';

export const PG16_IMAGE_TAG = 'postgres:16.16';
// Recorded by item 137 from Docker Hub library/postgres tag 16.16 on 2026-12-21.
// This offline preparation does not pull the image and does not re-query the registry.
export const PG16_RECORDED_INDEX_DIGEST = 'sha256:ecbbbb0453093dc78b6b392958709fe7a7c631c1e860f0123ef4938c2c5246ea';
export const PG16_PIN_BASIS = 'item 137 evidence: library/postgres tag 16.16 OCI index digest queried 2026-12-21 from https://hub.docker.com/v2/repositories/library/postgres/tags/16.16; code pins the tag, digest is recorded and not re-verified by a pull in this preparation';

export const ITEM80_LOCK_KEY = 'governance.asset_dependencies.hard_edge';
export const ITEM80_FOR_UPDATE_SQL = 'SELECT id FROM asset_version WHERE id=$1 FOR UPDATE';
export const ITEM80_PROJECTION_UPDATE_SQL = 'UPDATE asset_version SET lifecycle_revision = lifecycle_revision WHERE id=$1';
export const ITEM80_INSERT_SQL = `INSERT INTO asset_dependencies
  (dependency_id, tenant_id, source_version_id, target_version_id, relation_type, source_path, required,
   compatibility_policy, review_status, dependency_digest, provenance, created_by, edge_revision, edge_source)
VALUES ($1,$2,$3,$4,'hard',NULL,true,NULL,'confirmed',$5,'{}'::jsonb,$6,1,'s7')`;
export const ITEM80_READ_SQL = 'SELECT dependency_id, relation_type, source_version_id, target_version_id FROM asset_dependencies WHERE dependency_id=$1';
export const ITEM80_CONTENT_UPDATE_SQL = 'UPDATE asset_version SET content_digest=$2 WHERE id=$1';
export const ITEM80_SCHEMA_UPDATE_SQL = `UPDATE asset_version SET schema='{"item80":"denied"}'::jsonb WHERE id=$1`;
export const ITEM80_DELETE_SQL = 'DELETE FROM asset_version WHERE id=$1';
export const ITEM80_RLS_SQL = `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relname IN ('asset_version', 'asset_dependencies')
 ORDER BY c.relname`;
export const ITEM80_TABLE_PRIV_SQL = `SELECT c.relname,
       has_table_privilege('eaagp_app', c.oid, 'SELECT') AS can_select,
       has_table_privilege('eaagp_app', c.oid, 'INSERT') AS can_insert,
       has_table_privilege('eaagp_app', c.oid, 'UPDATE') AS can_update,
       has_table_privilege('eaagp_app', c.oid, 'DELETE') AS can_delete
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relname IN ('asset_version', 'asset_dependencies')
 ORDER BY c.relname`;
export const ITEM80_COLUMN_PRIV_SQL = `SELECT a.attname,
       has_column_privilege('eaagp_app', 'public.asset_version', a.attname, 'SELECT') AS can_select,
       has_column_privilege('eaagp_app', 'public.asset_version', a.attname, 'UPDATE') AS can_update
  FROM pg_attribute a
  JOIN pg_class c ON c.oid = a.attrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relname = 'asset_version' AND a.attnum > 0 AND NOT a.attisdropped
   AND a.attname = ANY($1::text[])
 ORDER BY a.attname`;

export const OWNER_MARKER = '.item94-drill-owner';
const RUN_NAME_RE = /^run-[1-9][0-9]*-[0-9a-f]{8,32}$/;

export function resolvePgImage(raw = PG16_IMAGE_TAG) {
  const value = String(raw ?? '').trim();
  if (value === 'postgres:16') {
    throw new Error('refusing floating postgres:16 tag; pin postgres:16.16');
  }
  if (!/^postgres:16\.16(?:@sha256:[a-f0-9]{64})?$/.test(value)) {
    throw new Error('PG image must be postgres:16.16 or postgres:16.16@sha256:<64 hex>');
  }
  return value;
}

function keyOf(path) {
  const resolved = resolve(path);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isFilesystemRoot(path) {
  const resolved = resolve(path);
  return dirname(resolved) === resolved;
}

export function assertInsideDir(parent, child) {
  const rel = relative(keyOf(parent), keyOf(child));
  if (!rel || rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`path escapes parent: ${child}`);
  }
  return rel;
}

export function planRunDirectory({ here, runId, pid = process.pid, tempRoot } = {}) {
  if (!here || !isAbsolute(resolve(here))) throw new Error('here must be an absolute directory');
  if (!/^[0-9a-f]{8,32}$/.test(String(runId ?? ''))) throw new Error('runId must be 8-32 hex chars');
  if (!Number.isInteger(pid) || pid < 1) throw new Error('pid must be a positive integer');
  const drillDir = resolve(here);
  if (!existsSync(drillDir)) throw new Error('drill directory does not exist');
  const drillStat = lstatSync(drillDir);
  if (!drillStat.isDirectory() || drillStat.isSymbolicLink()) throw new Error('drill directory must be a real directory');
  let parent;
  if (tempRoot === undefined || tempRoot === null || tempRoot === '') {
    parent = resolve(drillDir, '.tmp');
  } else {
    if (!isAbsolute(tempRoot)) throw new Error('ITEM94_TEMP_ROOT must be absolute');
    parent = resolve(tempRoot);
  }
  if (isFilesystemRoot(parent)) throw new Error('refusing filesystem root as temp parent');
  if (keyOf(parent) === keyOf(drillDir)) throw new Error('temp parent must not be the drill directory');
  const name = `run-${pid}-${runId}`;
  if (!RUN_NAME_RE.test(name)) throw new Error('run directory name rejected');
  const runDir = resolve(parent, name);
  if (basename(runDir) !== name) throw new Error('run directory basename mismatch');
  assertInsideDir(parent, runDir);
  if (relative(keyOf(parent), keyOf(runDir)).includes('..')) throw new Error('run directory is not a direct child');
  return { parent, runDir, name, runId: String(runId), pid };
}

function assertRealDirectory(path, label) {
  if (!existsSync(path)) throw new Error(`${label} does not exist: ${path}`);
  const st = lstatSync(path);
  if (st.isSymbolicLink()) throw new Error(`${label} must not be a symlink: ${path}`);
  if (!st.isDirectory()) throw new Error(`${label} must be a directory: ${path}`);
  const real = realpathSync(path);
  if (keyOf(real) !== keyOf(path)) throw new Error(`${label} realpath escaped: ${path}`);
  return real;
}

export function prepareRunDirectory(plan) {
  if (!plan?.parent || !plan?.runDir || !plan?.runId) throw new Error('incomplete temp plan');
  if (existsSync(plan.parent)) {
    assertRealDirectory(plan.parent, 'temp parent');
  } else {
    if (basename(plan.parent) !== '.tmp' && plan.parent !== resolve(plan.parent)) {
      throw new Error('refusing to create an unresolved temp parent');
    }
    mkdirSync(plan.parent, { recursive: false });
  }
  assertRealDirectory(plan.parent, 'temp parent');
  if (existsSync(plan.runDir)) throw new Error('run directory already exists; refusing to share a temp cluster');
  mkdirSync(plan.runDir, { recursive: false });
  const marker = join(plan.runDir, OWNER_MARKER);
  writeFileSync(marker, `${plan.runId}\n`, { encoding: 'utf8', flag: 'wx' });
  assertSafeCleanup(plan);
  return plan.runDir;
}

export function assertSafeCleanup(plan) {
  if (!plan?.parent || !plan?.runDir || !plan?.runId) throw new Error('incomplete cleanup plan');
  if (isFilesystemRoot(plan.runDir) || isFilesystemRoot(plan.parent)) throw new Error('refusing to delete a filesystem root');
  if (keyOf(plan.runDir) === keyOf(plan.parent)) throw new Error('refusing to delete the temp parent');
  if (!RUN_NAME_RE.test(basename(plan.runDir))) throw new Error('refusing to delete a non-run directory');
  assertInsideDir(plan.parent, plan.runDir);
  assertRealDirectory(plan.parent, 'temp parent');
  if (!existsSync(plan.runDir)) return { exists: false };
  const st = lstatSync(plan.runDir);
  if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('refusing to delete a non-directory run path');
  const realParent = realpathSync(plan.parent);
  const realRun = realpathSync(plan.runDir);
  assertInsideDir(realParent, realRun);
  if (basename(realRun) !== basename(plan.runDir)) throw new Error('run directory realpath basename mismatch');
  if (existsSync(join(plan.runDir, 'run-drill.mjs'))) throw new Error('refusing to delete a directory that contains the drill script');
  const markerPath = join(plan.runDir, OWNER_MARKER);
  if (!existsSync(markerPath)) throw new Error('refusing to delete a run directory without this drill marker');
  const marked = readFileSync(markerPath, 'utf8').trim();
  if (marked !== plan.runId) throw new Error('refusing to delete a run directory owned by another run');
  return { exists: true };
}

export function cleanupRunDirectory(plan) {
  const check = assertSafeCleanup(plan);
  if (!check.exists) return { removed: false, parentRemains: existsSync(plan.parent) };
  const siblingsBefore = readdirSync(plan.parent);
  rmSync(plan.runDir, { recursive: true, force: false, maxRetries: 20, retryDelay: 250 });
  if (!existsSync(plan.parent)) throw new Error('temp parent disappeared during cleanup');
  if (existsSync(plan.runDir)) throw new Error('run directory still exists after cleanup');
  const siblingsAfter = readdirSync(plan.parent);
  for (const name of siblingsBefore) {
    if (name !== basename(plan.runDir) && !siblingsAfter.includes(name)) {
      throw new Error(`cleanup removed a sibling temp directory: ${name}`);
    }
  }
  return { removed: true, parentRemains: true, parentEntries: siblingsAfter.length };
}

export function resolvePgDataDir(runDir, requested) {
  const dataDir = requested ? resolve(requested) : resolve(runDir, 'pgdata');
  if (requested && !isAbsolute(requested)) throw new Error('ITEM94_PGDATA must be absolute when set');
  assertInsideDir(runDir, dataDir);
  const parentName = basename(runDir);
  if (basename(dirname(dataDir)) !== parentName) throw new Error('PGDATA must be a direct child of the run directory');
  if (existsSync(dataDir)) {
    const st = lstatSync(dataDir);
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('PGDATA must be a real directory');
    const entries = readdirSync(dataDir);
    if (entries.length > 0) throw new Error('refusing to reuse a non-empty PGDATA directory');
  }
  return dataDir;
}
