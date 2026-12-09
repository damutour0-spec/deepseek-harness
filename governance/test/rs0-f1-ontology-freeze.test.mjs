// RS-0-F1：freezeOntologyVersion 新写入与资产侧 C-1/C-2 同口径。
// 负向在进入数据库之前返回 400。不改读路径，不改其他冻结路由。
import assert from 'node:assert/strict';
import test from 'node:test';
import { freezeOntologyVersion, isExactOntologyAssetVersionId } from '../src/ontology-delivery.ts';

const actor = {
  tenantId: 'tenant-a',
  actorType: 'human',
  actorId: 'u.owner-a',
  requestId: 'req-rs0-f1',
};

function input(overrides) {
  return { assetId: 'ontology.erp-kitting', version: '1.2.3', ...actor, ...overrides };
}

function rejectingPool() {
  return {
    query: async () => {
      throw new Error('freeze must reject before querying');
    },
  };
}

test('非 semver 新写入是 400 VERSION_NOT_SEMVER，且不查库', async () => {
  const pool = rejectingPool();
  for (const version of ['draft-1', '1.0', '9.9.9-rollback']) {
    await assert.rejects(
      () => freezeOntologyVersion(pool, input({ version })),
      (error) => error.status === 400 && error.code === 'VERSION_NOT_SEMVER',
      version,
    );
  }
});

test('空版本与 latest/stable 仍是 400 IMMUTABLE_VERSION_REQUIRED', async () => {
  const pool = rejectingPool();
  for (const version of ['', 'latest', 'stable', 'LATEST']) {
    await assert.rejects(
      () => freezeOntologyVersion(pool, input({ version })),
      (error) => error.status === 400 && error.code === 'IMMUTABLE_VERSION_REQUIRED',
      version,
    );
  }
});

test('av_ 作为唯一 id 或 assetId 新写入是 400 LEGACY_VERSION_ID，且不查库', async () => {
  const pool = rejectingPool();
  await assert.rejects(
    () => freezeOntologyVersion(pool, input({ assetId: 'av_001', version: '1.0.0' })),
    (error) => error.status === 400 && error.code === 'LEGACY_VERSION_ID',
  );
  await assert.rejects(
    () => freezeOntologyVersion(pool, input({ version: '1.0.0', assetVersionId: 'av_new_write' })),
    (error) => error.status === 400 && error.code === 'LEGACY_VERSION_ID',
  );
  await assert.rejects(
    () => freezeOntologyVersion(pool, input({ assetId: 'av_001', version: '1.0.0', assetVersionId: 'av_001' })),
    (error) => error.status === 400 && error.code === 'LEGACY_VERSION_ID',
  );
});

test('合法 semver 与 assetv 主键穿过新校验，读谓词仍接受已存非 semver id', async () => {
  const queries = [];
  const pool = {
    query: async (sql) => {
      queries.push(String(sql));
      return { rows: [] };
    },
  };
  await assert.rejects(
    () => freezeOntologyVersion(pool, input({ version: '1.2.3', assetVersionId: 'assetv_ontology_ok_20261124' })),
    (error) => error.status === 404 && error.code === 'ASSET_NOT_FOUND',
  );
  assert.ok(queries.some((sql) => sql.includes('asset_definition')));
  assert.equal(isExactOntologyAssetVersionId('ontology.legacy@draft-1'), true);
  assert.equal(isExactOntologyAssetVersionId('ontology.erp-kitting@1.0.0'), true);
  assert.equal(isExactOntologyAssetVersionId('ontology.legacy@latest'), false);
});
