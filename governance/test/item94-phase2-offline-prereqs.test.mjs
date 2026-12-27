import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ITEM80_CONTENT_UPDATE_SQL,
  ITEM80_DELETE_SQL,
  ITEM80_FOR_UPDATE_SQL,
  ITEM80_INSERT_SQL,
  ITEM80_PROJECTION_UPDATE_SQL,
  PG16_IMAGE_TAG,
  PG16_RECORDED_INDEX_DIGEST,
  assertSafeCleanup,
  cleanupRunDirectory,
  planRunDirectory,
  prepareRunDirectory,
  resolvePgDataDir,
  resolvePgImage,
} from '../../.tasks/in-progress/ITEM-94-PHASE1-DRILL/drill-guards.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..');

function read(path) {
  return readFileSync(join(root, path), 'utf8');
}

test('postgres image pin rejects the floating tag and records the item 137 digest', () => {
  assert.equal(resolvePgImage(), PG16_IMAGE_TAG);
  assert.equal(resolvePgImage('postgres:16.16'), 'postgres:16.16');
  assert.equal(
    resolvePgImage(`postgres:16.16@${PG16_RECORDED_INDEX_DIGEST}`),
    `postgres:16.16@${PG16_RECORDED_INDEX_DIGEST}`,
  );
  assert.throws(() => resolvePgImage('postgres:16'), /floating postgres:16/);
  assert.throws(() => resolvePgImage('postgres:15'), /postgres:16\.16/);
  const drill = read('.tasks/in-progress/ITEM-94-PHASE1-DRILL/run-drill.mjs');
  assert.match(drill, /resolvePgImage/);
  assert.doesNotMatch(drill, /['"]postgres:16['"]/);
  assert.match(drill, /postgres:16\.16/);
});

test('temp directories are unique children and cleanup refuses the parent', () => {
  const sandbox = mkdtempSync(join(tmpdir(), 'item94-guard-'));
  try {
    const drillDir = join(sandbox, 'drill');
    mkdirSync(drillDir);
    const plan = planRunDirectory({ here: drillDir, runId: 'abcdef12', pid: 42 });
    prepareRunDirectory(plan);
    const other = planRunDirectory({ here: drillDir, runId: '1234abcd', pid: 42 });
    prepareRunDirectory(other);
    writeFileSync(join(other.runDir, 'keep.txt'), 'keep');
    assert.throws(() => prepareRunDirectory(plan), /share a temp cluster/);
    assert.throws(() => assertSafeCleanup({ ...plan, runDir: plan.parent }), /temp parent/);
    const emptied = cleanupRunDirectory(plan);
    assert.equal(emptied.removed, true);
    assert.equal(emptied.parentRemains, true);
    assert.equal(readFileSync(join(other.runDir, 'keep.txt'), 'utf8'), 'keep');
    writeFileSync(join(drillDir, '.tmp-file'), '');
    assert.throws(() => prepareRunDirectory({
      ...planRunDirectory({ here: drillDir, runId: 'ffffeeee', pid: 7 }),
      parent: join(drillDir, '.tmp-file'),
    }), /directory/);
    const dataDir = resolvePgDataDir(other.runDir);
    assert.equal(dataDir, resolve(other.runDir, 'pgdata'));
    assert.throws(() => resolvePgDataDir(other.runDir, sandbox), /escapes parent|direct child/);
    cleanupRunDirectory(other);
    assert.equal(existsSync(plan.parent), true);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('empty temp parent survives cleanup', () => {
  const sandbox = mkdtempSync(join(tmpdir(), 'item94-empty-'));
  try {
    const drillDir = join(sandbox, 'drill');
    mkdirSync(drillDir);
    const plan = planRunDirectory({ here: drillDir, runId: '0a0b0c0d', pid: 9 });
    assert.equal(plan.parent.endsWith('.tmp'), true);
    prepareRunDirectory(plan);
    cleanupRunDirectory(plan);
    assert.equal(existsSync(plan.parent), true);
    assert.deepEqual(readdirSync(plan.parent), []);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

test('item 80 SQL keeps FOR UPDATE and does not grant content writes', () => {
  assert.match(ITEM80_FOR_UPDATE_SQL, /SELECT id FROM asset_version WHERE id=\$1 FOR UPDATE/);
  assert.match(ITEM80_PROJECTION_UPDATE_SQL, /lifecycle_revision/);
  assert.doesNotMatch(ITEM80_PROJECTION_UPDATE_SQL, /content_digest|schema/);
  assert.match(ITEM80_INSERT_SQL, /INSERT INTO asset_dependencies/);
  assert.match(ITEM80_INSERT_SQL, /'hard'/);
  assert.match(ITEM80_CONTENT_UPDATE_SQL, /content_digest/);
  assert.match(ITEM80_DELETE_SQL, /DELETE FROM asset_version/);
  const guards = read('.tasks/in-progress/ITEM-94-PHASE1-DRILL/drill-guards.mjs');
  assert.doesNotMatch(guards, /\bGRANT\b/);
  assert.match(guards, /relrowsecurity/);
  const drill = read('.tasks/in-progress/ITEM-94-PHASE1-DRILL/run-drill.mjs');
  assert.match(drill, /item80-hard-edge-for-update/);
  assert.match(drill, /mfgBypassCountedAsPass: false/);
  assert.match(drill, /grantsAdded: false/);
});

test('offline docs state the credential split, drain, duties, and NOT RUN boundary', () => {
  const plan = read('docs/ops/item94-mfg-eaagp-app-account-separation-plan.md');
  assert.match(plan, /没有 `DATABASE_URL`/);
  assert.match(plan, /不得把 `POSTGRES_PASSWORD` 交给 `eaegp_app`/);
  assert.match(plan, /EAAGP_APP_PASSWORD/);
  assert.match(plan, /MIGRATION_DATABASE_URL/);
  assert.match(plan, /MIGRATION_PASSWORD_PLACEHOLDER/);
  assert.match(plan, /docker-compose\.l3-eaegp-app\.override\.yml/);
  const runbook = read('docs/ops/item94-l3-switch-rollback-runbook.md');
  assert.match(runbook, /2026-12-30 12:30 CST/);
  assert.match(runbook, /72h/);
  assert.match(runbook, /pg_terminate_backend/);
  assert.match(runbook, /idle in transaction/);
  assert.match(runbook, /docker stop --time 20/);
  assert.match(runbook, /--no-build/);
  assert.match(runbook, /A\/C 只见证/);
  assert.match(runbook, /不得长期作为运行池账号/);
  assert.match(runbook, /本 PR 不执行该复查，不执行切换/);
  const template = JSON.parse(read('.tasks/in-progress/ITEM-94-PHASE2-OFFLINE/evidence-template.json'));
  assert.equal(template.liveDrill, 'NOT RUN');
  assert.equal(template.expectedWhenRunOnIsolatedPg.denied.contentDigestUpdate, '42501');
  assert.equal(template.pg16Docker.registryPull, 'not invoked');
  const note = read('docs/ops/item94-phase2-offline-prereqs-20261227.md');
  assert.match(note, /NOT RUN/);
  assert.match(note, /不称 M4 PASS/);
});

test('changed scripts parse', () => {
  for (const file of [
    '.tasks/in-progress/ITEM-94-PHASE1-DRILL/drill-guards.mjs',
    '.tasks/in-progress/ITEM-94-PHASE1-DRILL/run-drill.mjs',
  ]) {
    const checked = spawnSync(process.execPath, ['--check', join(root, file)], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stderr);
  }
});
