// U-12 / C-8：001 调用点的 Action 必须能在 003 注册表解析。
// 短名不得登记成别名，角色名不得代替已登记动作，未登记动作保持 403。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSET_ACTIONS, assertActionGrant } from '../src/assets/identity.ts';
import { resolveAction } from '../src/action-registry.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '../src');
const REGISTRY_PATH = join(HERE, '../../.tasks/review/EAAGP-003/action-registry.json');
const LEGACY_NAMES = [
  'readMetadata',
  'readEvaluation',
  'readEndpoint',
  'readSecretRef',
  'highRiskApprove',
  'readRuntimeReference',
  'readSourceTaskRun',
  'attachEvidence',
  'readGraph',
];
const NEW_ACTIONS = [
  'ast.evaluation.read',
  'ast.connector.readendpoint',
  'ast.highrisk.approve',
  'ast.impact.readruntimereference',
  'ast.candidate.attachevidence',
];
const CALL_ROOTS = ['assets', 'tools', 'candidates', 'dependencies', 'slices'];

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function walkTs(dir) {
  const files = [];
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, name.name);
    if (name.isDirectory()) files.push(...walkTs(path));
    else if (name.name.endsWith('.ts')) files.push(path);
  }
  return files;
}

test('U-12：切片短名未登记，也不是别名或歧义白名单', () => {
  const registry = JSON.parse(readFileSync(REGISTRY_PATH, 'utf8'));
  const aliases = new Set();
  for (const item of registry.actions) for (const alias of item.aliases ?? []) aliases.add(alias);
  for (const alias of Object.keys(registry.ambiguousAliases ?? {})) aliases.add(alias);
  for (const name of LEGACY_NAMES) {
    assert.equal(resolveAction(name).kind, 'unregistered', name);
    assert.equal(aliases.has(name), false, `${name} must not be an alias`);
  }
  assert.equal(resolveAction('ast.dependency.readgraph').kind, 'canonical');
  assert.equal(resolveAction('asset.readGraph').action, 'ast.dependency.readgraph');
  assert.equal(resolveAction('asset.metadata.read').action, 'ast.asset.read');
  assert.equal(resolveAction('sec.secretref.read').kind, 'canonical');
  assert.equal(resolveAction('run.task.read').kind, 'canonical');
  assert.notEqual(resolveAction('sec.secretref.read').action, resolveAction('sec.secret.resolve').action);
});

test('U-12：新增动作带资源、风险、语义和授权规则，且没有宽泛别名', () => {
  const registry = JSON.parse(readFileSync(REGISTRY_PATH, 'utf8'));
  for (const action of NEW_ACTIONS) {
    const item = registry.actions.find((candidate) => candidate.action === action);
    assert.ok(item, action);
    assert.equal(item.domain, 'ast');
    assert.equal(item.status, 'active');
    assert.ok(item.resource);
    assert.ok(['R0', 'R1', 'R2', 'R3'].includes(item.risk));
    assert.equal(typeof item.semantics, 'string');
    assert.equal(typeof item.authorization, 'string');
    assert.deepEqual(item.aliases, []);
    assert.equal(resolveAction(action).kind, 'canonical');
  }
});

test('U-12：001 代码里的 Action 字面量必须已登记，短名不能作为调用值', () => {
  const literal = /['"]((?:ast|rbr|sec|mkt|fleet|run|kcx|dsh)\.[a-z0-9]+\.[a-z0-9]+)['"]/g;
  const legacyQuoted = new RegExp(`['"](${LEGACY_NAMES.join('|')})['"]`, 'g');
  const offenders = [];
  for (const root of CALL_ROOTS) {
    for (const file of walkTs(join(SRC, root))) {
      const source = stripComments(readFileSync(file, 'utf8'));
      for (const match of source.matchAll(literal)) {
        const resolved = resolveAction(match[1]);
        if (resolved.kind !== 'canonical' && resolved.kind !== 'alias') {
          offenders.push(`${file} ${match[1]}`);
        }
      }
      for (const match of source.matchAll(legacyQuoted)) offenders.push(`${file} legacy ${match[1]}`);
    }
  }
  assert.deepEqual(offenders, []);
  for (const action of Object.values(ASSET_ACTIONS)) {
    const resolved = resolveAction(action);
    assert.equal(resolved.kind, 'canonical', action);
    assert.equal(resolved.entry.status, 'active', action);
  }
});

test('U-12：未登记动作 403，角色名不能授予 ast.highrisk.approve', () => {
  const previous = process.env.AUTH_DISABLED;
  process.env.AUTH_DISABLED = 'false';
  try {
    assert.throws(
      () => assertActionGrant({ auth: { roles: ['admin'], permissions: ['admin', 'readMetadata'] } }, 'readMetadata'),
      (error) => error.code === 'ACTION_NOT_REGISTERED',
    );
    assert.throws(
      () => assertActionGrant({ auth: { roles: ['admin', 'tenant-admin'], permissions: [] } }, 'ast.highrisk.approve'),
      (error) => error.code === 'ACTION_DENIED',
    );
    assert.doesNotThrow(() => assertActionGrant({ auth: { permissions: ['ast.highrisk.approve'] } }, 'ast.highrisk.approve'));
    const toolService = readFileSync(join(SRC, 'tools/tool-service.ts'), 'utf8');
    assert.equal(toolService.includes('HIGH_RISK_APPROVER_ROLES'), false);
  } finally {
    if (previous === undefined) delete process.env.AUTH_DISABLED;
    else process.env.AUTH_DISABLED = previous;
  }
});
