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
  assert.match(plan, /不得把 `POSTGRES_PASSWORD` 交给 `eaagp_app`/);
  assert.match(plan, /EAAGP_APP_PASSWORD/);
  assert.match(plan, /MIGRATION_DATABASE_URL/);
  assert.match(plan, /MIGRATION_PASSWORD_PLACEHOLDER/);
  assert.match(plan, /docker-compose\.l3-eaagp-app\.override\.yml/);
  assert.match(plan, /解耦/);
  assert.match(plan, /事件驱动/);
  assert.match(plan, /未获书面授权前不执行/);
  assert.match(plan, /2026-12-30 12:30 CST/);
  assert.match(plan, /72h/);
  assert.match(plan, /只读复查/);
  assertNoOldSwitchGate(plan);
  const runbook = read('docs/ops/item94-l3-switch-rollback-runbook.md');
  assert.match(runbook, /2026-12-30 12:30 CST/);
  assert.match(runbook, /72h/);
  assert.match(runbook, /解耦/);
  assert.match(runbook, /事件驱动/);
  assert.match(runbook, /单窗排他/);
  assert.match(runbook, /A\/C 同步见证/);
  assert.match(runbook, /相对窗长 cutoff/);
  assert.match(runbook, /未获 Owner 书面授权前不执行/);
  assert.match(runbook, /只读复查/);
  assert.match(runbook, /RBK-ITEM117-NODE-20261227-121738/);
  assertNoOldSwitchGate(runbook);
  assert.match(runbook, /pg_terminate_backend/);
  assert.match(runbook, /idle in transaction/);
  assert.match(runbook, /docker stop --time 20/);
  assert.match(runbook, /--no-build/);
  assert.match(runbook, /A\/C 只见证/);
  assert.match(runbook, /不得长期作为运行池账号/);
  assert.match(runbook, /本 PR 不执行切换，也不构成该批准/);
  const template = JSON.parse(read('.tasks/in-progress/ITEM-94-PHASE2-OFFLINE/evidence-template.json'));
  assert.equal(template.liveDrill, 'NOT RUN');
  assert.equal(template.expectedWhenRunOnIsolatedPg.sessionUser, 'eaagp_app');
  assert.equal(template.expectedWhenRunOnIsolatedPg.denied.contentDigestUpdate, '42501');
  assert.equal(template.pg16Docker.registryPull, 'not invoked');
  const note = read('docs/ops/item94-phase2-offline-prereqs-20261227.md');
  assert.match(note, /NOT RUN/);
  assert.match(note, /不称 M4 PASS/);
  assert.match(note, /解耦/);
  assert.match(note, /事件驱动/);
  assert.match(note, /未获 Owner 书面授权前/);
  assert.match(note, /2026-12-30 12:30 CST/);
  assert.match(note, /72h 保留只读复查要求保留/);
  assertNoOldSwitchGate(note);
  assert.equal(note.includes(misspelledStem), false);
  const index = read('docs/ops/README.md');
  assert.match(index, /波次3与 node\.win\.1 72h 观察解耦/);
  assertNoOldSwitchGate(index);
});

const misspelledStem = ['eae', 'gp'].join('');
const misspelledRole = `${misspelledStem}_app`;
const misspelledEnv = `${misspelledStem}-app`;
const oldSwitchGate = [
  '必须' + '等',
  '72h 稳定复查已经 ' + 'PASS',
  '72h 稳定复查 ' + 'PASS',
  '72h ' + 'PASS 之后',
  '72h 后另行' + '批准',
];

function assertNoOldSwitchGate(text) {
  for (const phrase of oldSwitchGate) {
    assert.equal(text.includes(phrase), false, phrase);
  }
}

test('PR text uses eaagp_app and does not keep the misspelled role or env names', () => {
  const files = [
    'docs/ops/item94-phase2-offline-prereqs-20261227.md',
    'docs/ops/item94-l3-switch-rollback-runbook.md',
    'docs/ops/item94-mfg-eaagp-app-account-separation-plan.md',
    'docs/ops/item94-phase1-pg16-account-drill-20261225.md',
    'docs/ops/README.md',
    '.tasks/in-progress/ITEM-94-PHASE1-DRILL/drill-guards.mjs',
    '.tasks/in-progress/ITEM-94-PHASE1-DRILL/run-drill.mjs',
    '.tasks/in-progress/ITEM-94-PHASE2-OFFLINE/evidence-template.json',
  ];
  for (const file of files) {
    const text = read(file);
    assert.equal(text.includes(misspelledRole), false, file);
    assert.equal(text.includes(misspelledEnv), false, file);
    assert.match(text, /eaagp_app/, file);
  }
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
