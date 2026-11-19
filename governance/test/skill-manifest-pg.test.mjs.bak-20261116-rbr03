// T4-ASSET P1-1/P2-1 真实回归：embedded PostgreSQL + 全量迁移。
// 覆盖 QA 观测面：部分唯一索引 release_manifest_active_per_release、先 UPDATE 后 INSERT 的重签、
// 语义幂等分支可达性、签名对象经 JSONB 往返后 contentDigest 可复算且无注入字段。
import assert from 'node:assert/strict';
import test, { before, after } from 'node:test';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync } from 'node:crypto';
import EmbeddedPostgres from 'embedded-postgres';
import { Client, Pool } from 'pg';

const PG_PORT = Number(process.env.TEST_PG_PORT_MANIFEST ?? 55441);
const DB = 'mfg_manifest_test';
const DB_USER = 'mfg';
const DB_PASS = 'mfg';

let epg;
let pool;
let asset;
let signing;

before(async () => {
  process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'dsh-manifest-pg-'));
  const pair = generateKeyPairSync('ed25519');
  process.env.AUTH_DISABLED = 'false';
  process.env.RELEASE_SIGNING_PRIVATE_KEY = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RELEASE_SIGNING_PUBLIC_KEY = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  epg = new EmbeddedPostgres({ databaseDir: `.pgdata-test-manifest-${process.pid}`, user: DB_USER, password: DB_PASS, port: PG_PORT, persistent: false });
  await epg.initialise();
  await epg.start();
  await epg.createDatabase(DB);

  const client = new Client({ host: 'localhost', port: PG_PORT, user: DB_USER, password: DB_PASS, database: DB });
  await client.connect();
  const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
  const { migrations } = await import('../db/migrations.mjs');
  for (const file of migrations) {
    const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
    for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
      await client.query(statement);
    }
  }

  const skill = {
    description: '产线异常根因分析',
    whenToUse: 'SPC 失控时',
    skillMarkdown: '# 根因分析\n\n1. 读取 SPC\n2. 输出报告',
    outputSchema: { type: 'object', properties: { rootCause: { type: 'string' } } },
  };
  await client.query(`INSERT INTO role_definition (id, name, tenant_id) VALUES ('role.pg', 'pg role', 'tenant-a')`);
  await client.query(`INSERT INTO role_package (id, role_id, version_label, runtime_requirements, assets, policies, content_digest)
    VALUES ('rp.pg@1.0.0', 'role.pg', '1.0.0', $1, $2, $3, 'sha256:rp-pg-1')`,
    [{ timeoutMs: 30000 }, { skills: ['skill.pg@1.0.0'], tools: ['tool.pg@1.0.0'], knowledge: ['kb.pg@1.0.0'], contexts: [] }, { toolDeny: ['write'] }]);
  await client.query(`INSERT INTO asset_definition (id, kind, name, tenant_id) VALUES ('skill.pg', 'skill', 'pg skill', 'tenant-a'), ('tool.pg', 'tool', 'pg tool', 'tenant-a'), ('kb.pg', 'knowledge', 'pg kb', 'tenant-a')`);
  await client.query(`INSERT INTO asset_version (id, asset_id, version, content_digest, schema, eval_status) VALUES
    ('skill.pg@1.0.0', 'skill.pg', '1.0.0', 'sha256:av-skill-pg', $1, 'passed'),
    ('tool.pg@1.0.0', 'tool.pg', '1.0.0', 'sha256:av-tool-pg', $2, 'passed'),
    ('kb.pg@1.0.0', 'kb.pg', '1.0.0', 'sha256:av-kb-pg', $3, 'passed')`,
    [skill, { executionMode: 'gateway', riskClass: 'low', namespace: 'mfg', paramConstraints: { maxLen: 10 } }, { connectorRef: 'conn.pg', kbId: 'kb-pg', required: true }]);
  await client.query(`INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type) VALUES
    ('rp.pg@1.0.0', 'skill.pg@1.0.0', 'skills'), ('rp.pg@1.0.0', 'tool.pg@1.0.0', 'tools'), ('rp.pg@1.0.0', 'kb.pg@1.0.0', 'knowledge')`);
  await client.query(`INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, compiler_version, dependency_manifest, content_digest)
    VALUES ('ba.pg', 'rp.pg@1.0.0', 'dsh', '0.2.1', 'dsh-compiler-0.2.0', $1, 'sha256:art-pg')`, [{ patch: [] }]);
  await client.query(`INSERT INTO package_release (id, artifact_id, content_digest, status) VALUES ('rel.pg', 'ba.pg', 'sha256:art-pg', 'APPROVED')`);
  await client.query(`INSERT INTO evaluation_runs (id, tenant_id, artifact_id, content_digest, dataset_version, gate_version, status, finished_at, release_id, release_content_digest)
    VALUES ('evr.pg', 'tenant-a', 'ba.pg', 'sha256:art-pg', 'ds.pg', 'artifact-technical-gate-v1', 'passed', now(), 'rel.pg', 'sha256:art-pg')`);
  await client.query(`UPDATE package_release SET evaluation_run_id='evr.pg' WHERE id='rel.pg'`); // R-2 A+：模拟审批时固定评估
  await client.end();

  pool = new Pool({ host: 'localhost', port: PG_PORT, user: DB_USER, password: DB_PASS, database: DB, max: 4 });
  asset = await import('../src/asset-production.ts');
  signing = await import('../src/release-signing.ts');
});

after(async () => {
  await pool?.end().catch(() => {});
  await epg?.stop().catch(() => {});
});

test('schema guard: partial unique index rejects a second ACTIVE manifest per (tenant, release)', async () => {
  const insert = `INSERT INTO release_manifest (id, tenant_id, release_id, role_id, role_package_id, role_package_digest, release_content_digest, artifact_id, content_digest, manifest)
    VALUES ($1, 'tenant-a', 'rel.pg', 'role.pg', 'rp.pg@1.0.0', 'sha256:rp-pg-1', 'sha256:art-pg', 'ba.pg', $2, '{}'::jsonb)`;
  await pool.query(insert, ['rmf.dup.1', 'sha256:aaa']);
  await assert.rejects(
    pool.query(insert, ['rmf.dup.2', 'sha256:bbb']),
    (error) => error.code === '23505' && /release_manifest_active_per_release/.test(error.message),
  );
  await pool.query('DELETE FROM release_manifest WHERE id=$1', ['rmf.dup.1']);
});

test('reissue on real PostgreSQL demotes ACTIVE before INSERT and never hits 23505 (P1-1)', async () => {
  const first = await asset.issueReleaseManifest(pool, { releaseId: 'rel.pg', createdBy: 'svc.pg' });
  assert.equal(first.status, 'ACTIVE');
  assert.equal(first.manifest.status, undefined);
  assert.equal(asset.computeManifestContentDigest(first.manifest), first.contentDigest);

  // 幂等分支必须可达：无漂移重签返回 unchanged，不写新行
  const again = await asset.issueReleaseManifest(pool, { releaseId: 'rel.pg', createdBy: 'svc.pg' });
  assert.equal(again.unchanged, true);
  assert.equal(again.manifest.releaseManifestId, first.manifest.releaseManifestId);
  // 信封来自 DB JSONB 往返——签名对象仍可精确复算
  assert.equal(asset.computeManifestContentDigest(again.manifest), again.contentDigest);

  // 语义漂移后重签：修复前这里必现 23505 release_manifest_active_per_release
  await pool.query(`UPDATE role_package SET policies='{"toolDeny":["edit"]}'::jsonb WHERE id='rp.pg@1.0.0'`);
  const second = await asset.issueReleaseManifest(pool, { releaseId: 'rel.pg', createdBy: 'svc.pg' });
  assert.notEqual(second.contentDigest, first.contentDigest);
  const statuses = (await pool.query("SELECT status, count(*)::int AS n FROM release_manifest WHERE release_id='rel.pg' GROUP BY status ORDER BY status")).rows;
  assert.deepEqual(statuses, [{ status: 'ACTIVE', n: 1 }, { status: 'SUPERSEDED', n: 1 }]);
  const superseded = (await pool.query("SELECT superseded_by FROM release_manifest WHERE release_id='rel.pg' AND status='SUPERSEDED'")).rows[0];
  assert.equal(superseded.superseded_by, second.manifest.releaseManifestId);

  // ACTIVE 读取路径返回 DB 存储对象：digest 复算 + Ed25519 验签均须通过（P2-1）
  const active = await asset.getActiveReleaseManifest(pool, 'rel.pg');
  assert.equal(active.contentDigest, second.contentDigest);
  const config = signing.loadReleaseSigningConfig(process.env);
  assert.deepEqual(asset.verifyReleaseManifest(active.manifest, [{ keyId: config.keyId, publicKey: config.publicKey }]), { digestBound: true, signatureValid: true });
});
