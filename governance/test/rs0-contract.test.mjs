// RS-0：契约口径与新写入。不改历史行，不改 action-registry.json，不删 002 冻结定义。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  apiStatusToDefinition,
  definitionStatusToApi,
  exactVersionId,
  freezeAssetVersion,
  versionStatusToApi,
} from '../src/asset-production.ts';
import { CANONICAL_ASSET_KINDS, normalizeCanonicalAssetKind } from '../src/assets/identity.ts';
import { VARIANT_KINDS } from '../src/variants/variant-service.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../..');
const SCHEMA_001 = join(ROOT, '.tasks/review/EAAGP-001/data-contracts.schema.json');
const SCHEMA_002 = join(ROOT, '.tasks/review/EAAGP-002/data-contracts.schema.json');
const SCHEMA_003 = join(ROOT, '.tasks/review/EAAGP-003/data-contracts.schema.json');
const REGISTRY = join(ROOT, '.tasks/review/EAAGP-003/action-registry.json');
const ARCHITECTURE = join(ROOT, '.tasks/review/EAAGP-001/architecture-design-package.md');

const content = {
  schema: { description: 'd', whenToUse: '', skillMarkdown: '# v1', outputSchema: null },
  deps: [],
  acl: {},
  source: {},
};

function memoryDb(seed = []) {
  const rows = [...seed];
  return {
    query: async (sql, params = []) => {
      if (/SELECT \* FROM asset_definition/.test(sql)) {
        const id = params[0];
        if (id === 'av_001') return { rows: [{ id, kind: 'skill', status: 'active', tenant_id: 'tenant_a' }] };
        return { rows: [{ id: 'skill.e37.01', kind: 'tool', status: 'active', tenant_id: 'tenant_a' }] };
      }
      if (/SELECT id, content_digest FROM asset_version WHERE id=\$1/.test(sql) || /SELECT \* FROM asset_version WHERE id=\$1/.test(sql)) {
        return { rows: rows.filter((row) => row.id === params[0]) };
      }
      if (/INSERT INTO asset_version/.test(sql)) {
        const row = { id: params[0], asset_id: params[1], version: params[2], content_digest: params[3] };
        rows.push(row);
        return { rows: [row] };
      }
      if (/INSERT INTO asset_dependencies/.test(sql)) return { rows: [] };
      if (/SELECT \* FROM skill_bundle/.test(sql)) return { rows: [] };
      if (/INSERT INTO skill_bundle/.test(sql)) return { rows: [{ asset_version_id: params[0] }] };
      if (/UPDATE asset_definition SET current_version/.test(sql)) return { rows: [] };
      if (/SELECT source_version_id, target_version_id FROM asset_dependencies/.test(sql)) return { rows: [] };
      if (/SELECT av.id, av.asset_id/.test(sql)) return { rows: [] };
      return { rows: [] };
    },
    rows,
  };
}

test('C-1 / C-2：新写入拒绝 av_ 作为唯一 id，非 semver 为 400，已存非 semver 与 av_ 仍可读', async () => {
  const legacy = { id: 'av_001', version: 'draft-1', content_digest: `sha256:${'a'.repeat(64)}` };
  const stored = { id: 'skill.e37.01@draft-1', version: 'draft-1', content_digest: `sha256:${'b'.repeat(64)}` };
  const db = memoryDb([legacy, stored]);

  assert.equal(exactVersionId('av_001'), true);
  assert.equal(exactVersionId('skill.e37.01@draft-1'), true);
  assert.equal(exactVersionId('skill.e37.01@latest'), false);
  const legacyRow = (await db.query('SELECT * FROM asset_version WHERE id=$1', ['av_001'])).rows[0];
  const storedRow = (await db.query('SELECT * FROM asset_version WHERE id=$1', ['skill.e37.01@draft-1'])).rows[0];
  assert.equal(legacyRow.version, 'draft-1');
  assert.equal(storedRow.version, 'draft-1');

  await assert.rejects(
    () => freezeAssetVersion(db, { assetId: 'av_001', version: '1.0.0', content, createdBy: 'tester' }),
    (error) => error.status === 400 && error.code === 'LEGACY_VERSION_ID',
  );
  await assert.rejects(
    () => freezeAssetVersion(db, { assetId: 'skill.e37.01', version: 'draft-1', content, createdBy: 'tester' }),
    (error) => error.status === 400 && error.code === 'VERSION_NOT_SEMVER',
  );
  await assert.rejects(
    () => freezeAssetVersion(db, { assetId: 'skill.e37.01', version: 'latest', content, createdBy: 'tester' }),
    (error) => error.status === 400 && error.code === 'IMMUTABLE_VERSION_REQUIRED',
  );

  const created = await freezeAssetVersion(db, { assetId: 'skill.e37.01', version: '1.2.3', content, createdBy: 'tester' });
  assert.equal(created.id, 'skill.e37.01@1.2.3');
  assert.equal(created.version, '1.2.3');
  assert.equal((await db.query('SELECT * FROM asset_version WHERE id=$1', ['av_001'])).rows[0].version, 'draft-1');
  assert.equal((await db.query('SELECT * FROM asset_version WHERE id=$1', ['skill.e37.01@draft-1'])).rows[0].version, 'draft-1');
});

test('C-3：定义表小写与版本表大写双向映射，不把两张表收成同一种大小写', () => {
  assert.equal(definitionStatusToApi('active'), 'ACTIVE');
  assert.equal(definitionStatusToApi('deprecated'), 'DEPRECATED');
  assert.equal(definitionStatusToApi('draft'), null);
  assert.equal(apiStatusToDefinition('ACTIVE'), 'active');
  assert.equal(apiStatusToDefinition('DEPRECATED'), 'deprecated');
  assert.equal(apiStatusToDefinition('draft'), null);
  assert.equal(versionStatusToApi('DEPRECATED'), 'DEPRECATED');
  assert.equal(versionStatusToApi('ACTIVE'), 'ACTIVE');
  assert.notEqual(apiStatusToDefinition('ACTIVE'), 'ACTIVE');
  assert.notEqual(versionStatusToApi('DEPRECATED'), 'deprecated');
});

test('C-4 / C-5：tenant-A 不过 ^tenant_，prompt 不是资产 kind', () => {
  const schema = JSON.parse(readFileSync(SCHEMA_001, 'utf8'));
  const tenantPattern = new RegExp(schema.$defs.assetVersion.properties.tenantId.pattern);
  const assetPattern = new RegExp(schema.$defs.assetVersion.properties.assetId.pattern);
  const idPattern = new RegExp(schema.$defs.assetVersion.properties.id.pattern);
  assert.equal(tenantPattern.test('tenant-A'), false);
  assert.equal(tenantPattern.test('tenant_A'), true);
  assert.equal(assetPattern.test('asset-A'), false);
  assert.equal(assetPattern.test('asset_A'), true);
  assert.equal(idPattern.test('av_001'), false);
  assert.equal(idPattern.test('asset_A@1.0.0'), true);
  assert.equal(schema.$defs.assetVersion.properties.version.type, 'string');
  assert.equal(schema.$defs.assetVersion.properties.canonicalKind.enum.includes('prompt'), false);
  assert.deepEqual(schema.$defs.assetVersion.properties.canonicalKind.enum, [...CANONICAL_ASSET_KINDS]);
  assert.deepEqual([...VARIANT_KINDS], ['skill', 'prompt']);
  assert.equal(schema.$defs.variant.properties.kind.enum.includes('prompt'), true);
  assert.equal(schema.$defs.variant.properties.kind.enum.includes('tool'), false);

  assert.throws(
    () => normalizeCanonicalAssetKind('prompt'),
    (error) => error.status === 422 && error.code === 'ASSET_KIND_INVALID',
  );
  assert.equal(normalizeCanonicalAssetKind('dataProduct'), 'dataProduct');
  assert.equal(normalizeCanonicalAssetKind('Skill'), 'skill');
});

test('C-7：架构注记的动作条数等于 action-registry.json，引用块不再写死 44', () => {
  const registry = JSON.parse(readFileSync(REGISTRY, 'utf8'));
  const doc = readFileSync(ARCHITECTURE, 'utf8');
  const block = doc.match(/<!-- rs0-registry-citation\r?\n([\s\S]*?)-->/);
  assert.ok(block, 'architecture package must carry rs0-registry-citation');
  const citation = Object.fromEntries(block[1].trim().split(/\r?\n/).map((line) => {
    const index = line.indexOf(':');
    return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
  }));
  const astCount = registry.actions.filter((item) => String(item.action).startsWith('ast.')).length;
  assert.equal(citation.aliasVersion, registry.aliasVersion);
  assert.equal(Number(citation.actionCount), registry.actions.length);
  assert.equal(Number(citation.astActionCount), astCount);
  assert.equal(block[1].includes('44'), false);
  assert.match(doc, /aliasVersion=`aliases-v1`/);
  const line295 = doc.split(/\r?\n/)[294];
  assert.match(line295, /aliases-v1/);
  assert.equal(line295.includes('188'), false);
});

test('A-2：002 审批必填集与属性集是 003 的子集，且 002 定义仍在', () => {
  const left = JSON.parse(readFileSync(SCHEMA_002, 'utf8'));
  const right = JSON.parse(readFileSync(SCHEMA_003, 'utf8'));
  assert.ok(left.$defs.secApprovalRequest);
  assert.ok(right.$defs.approvalRequest);
  for (const name of left.$defs.secApprovalRequest.required) {
    assert.equal(right.$defs.approvalRequest.required.includes(name), true, name);
  }
  for (const name of Object.keys(left.$defs.secApprovalRequest.properties)) {
    assert.equal(Object.prototype.hasOwnProperty.call(right.$defs.approvalRequest.properties, name), true, name);
  }
  for (const name of left.$defs.actionExecution.required) {
    assert.equal(right.$defs.actionExecution.required.includes(name), true, name);
  }
  for (const name of Object.keys(left.$defs.actionExecution.properties)) {
    assert.equal(Object.prototype.hasOwnProperty.call(right.$defs.actionExecution.properties, name), true, name);
  }
});
