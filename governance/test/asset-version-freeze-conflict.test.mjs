// A02 / P1-10：同一 AssetVersion 再次冻结必须 409，而不是把唯一约束 23505 冒成 500。
//
// 归属说明：本文件原为 O-03 接管前遗留的未跟踪测试；P1-10（2026-11-26）按 QA BLOCKER-2
// 放行条件将其纳入干净树（提交后必须可在干净 HEAD 上复跑）。纯内存 db 桩，无需 Embedded Postgres。
// 路由层 409（v1.ts:error.status ?? 500）在 p1-10-manifest-wiring.test.mjs 用真实 DB + Fastify 覆盖。
import assert from 'node:assert/strict';
import test from 'node:test';
import { freezeAssetVersion } from '../src/asset-production.ts';

function memoryDb(existing = null) {
  const rows = existing ? [existing] : [];
  return {
    query: async (sql, params = []) => {
      if (/SELECT \* FROM asset_definition/.test(sql)) {
        return { rows: [{ id: 'skill.e37.01', kind: 'tool', status: 'active', tenant_id: 'tenant-a' }] };
      }
      if (/SELECT id, content_digest FROM asset_version WHERE id=\$1/.test(sql) || /SELECT \* FROM asset_version WHERE id=\$1/.test(sql)) {
        return { rows: rows.filter((row) => row.id === params[0]) };
      }
      if (/INSERT INTO asset_version/.test(sql)) {
        if (rows.some((row) => row.id === params[0])) {
          const error = new Error('duplicate key value violates unique constraint "asset_version_pkey"');
          error.code = '23505';
          error.constraint = 'asset_version_pkey';
          throw error;
        }
        const row = { id: params[0], asset_id: params[1], version: params[2], content_digest: params[3], schema: params[4] };
        rows.push(row);
        return { rows: [row] };
      }
      if (/INSERT INTO asset_dependencies/.test(sql)) return { rows: [] };
      if (/SELECT \* FROM skill_bundle/.test(sql)) return { rows: [] };
      if (/INSERT INTO skill_bundle/.test(sql)) return { rows: [{ asset_version_id: params[0] }] };
      if (/UPDATE asset_definition SET current_version/.test(sql)) return { rows: [] };
      if (/SELECT av.id, av.asset_id/.test(sql)) return { rows: [] };
      return { rows: [] };
    },
  };
}

const content = {
  schema: { description: 'd', whenToUse: '', skillMarkdown: '# v1', outputSchema: null },
  deps: [],
  acl: {},
  source: {},
};

test('首次冻结写入版本并返回 digest', async () => {
  const created = await freezeAssetVersion(memoryDb(), {
    assetId: 'skill.e37.01',
    version: '1.0.0',
    content,
    createdBy: 'tester',
  });
  assert.equal(created.id, 'skill.e37.01@1.0.0');
  assert.equal(created.version, '1.0.0');
  assert.match(created.content_digest, /^sha256:[0-9a-f]{64}$/);
});

test('同一版本再次冻结（含改 schema）→ 409 ASSET_VERSION_ALREADY_EXISTS，digest 不变', async () => {
  const first = await freezeAssetVersion(memoryDb(), {
    assetId: 'skill.e37.01',
    version: '1.0.0',
    content,
    createdBy: 'tester',
  });
  const db = memoryDb({ id: first.id, content_digest: first.content_digest, schema: content.schema });
  await assert.rejects(
    () => freezeAssetVersion(db, {
      assetId: 'skill.e37.01',
      version: '1.0.0',
      content: { ...content, schema: { ...content.schema, skillMarkdown: '# changed' } },
      createdBy: 'tester',
    }),
    (error) => error.status === 409 && error.code === 'ASSET_VERSION_ALREADY_EXISTS' && error.code !== '23505',
  );
  const still = (await db.query('SELECT * FROM asset_version WHERE id=$1', ['skill.e37.01@1.0.0'])).rows[0];
  assert.equal(still.content_digest, first.content_digest);
});

test('受保护列随 INSERT 参数写入，冻结函数不再 UPDATE asset_version', async () => {
  const sqls = [];
  const db = memoryDb();
  const original = db.query.bind(db);
  db.query = async (sql, params) => {
    sqls.push(sql);
    return original(sql, params);
  };
  const contractDigest = `sha256:${'c'.repeat(64)}`;
  const created = await freezeAssetVersion(db, {
    assetId: 'skill.e37.01',
    version: '1.0.0',
    content,
    createdBy: 'tester',
    protectedColumns: {
      contentDigest: contractDigest,
      compiledDigest: contractDigest,
      sourceDigest: `sha256:${'d'.repeat(64)}`,
      assetTypeCode: 'context',
      typeSchemaVersion: 'eaagp.context/v1',
    },
  });
  assert.equal(created.content_digest, contractDigest);
  const insert = sqls.find((sql) => /INSERT INTO asset_version/.test(sql));
  assert.match(insert, /compiled_digest/);
  assert.match(insert, /source_digest/);
  assert.match(insert, /asset_type_code/);
  assert.match(insert, /type_schema_version/);
  assert.equal(sqls.filter((sql) => /UPDATE\s+asset_version/i.test(sql)).length, 0);
});

test('并发下唯一约束 23505 也被映射为 409，而不是 500', async () => {
  const db = memoryDb();
  const originalQuery = db.query.bind(db);
  db.query = async (sql, params) => {
    if (/SELECT id, content_digest FROM asset_version WHERE id=\$1/.test(sql)) return { rows: [] };
    return originalQuery(sql, params);
  };
  await freezeAssetVersion(memoryDb(), { assetId: 'skill.e37.01', version: '1.0.0', content, createdBy: 'a' });
  // 第二路：预检查未看到行，INSERT 触发 23505。
  const racing = memoryDb({ id: 'skill.e37.01@1.0.0', content_digest: 'sha256:' + 'b'.repeat(64) });
  const query = racing.query.bind(racing);
  racing.query = async (sql, params) => {
    if (/SELECT id, content_digest FROM asset_version WHERE id=\$1/.test(sql)) return { rows: [] };
    return query(sql, params);
  };
  await assert.rejects(
    () => freezeAssetVersion(racing, { assetId: 'skill.e37.01', version: '1.0.0', content, createdBy: 'b' }),
    (error) => error.status === 409 && error.code === 'ASSET_VERSION_ALREADY_EXISTS',
  );
});
