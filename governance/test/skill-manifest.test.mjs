// T4-ASSET：Skill 内容寻址（AC-1）、ReleaseManifest 两级 digest 绑定（AC-2）、评估绑定 release（AC-3）。
// 契约依据：.tasks/review/EAAGP-004-v2/architect/resource-manifest-contract.md §2.1/§2.2/§3。
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';

process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'dsh-asset-test-'));
process.env.AUTH_DISABLED = 'true';

const { canonicalJson, digestContent } = await import('../src/compiler.ts');
const { buildSkillBundle, freezeSkillBundle, verifySkillBundle, skillContentPayloadFromSchema } = await import('../src/skill-studio.ts');
const { issueReleaseManifest, verifyReleaseManifest, computeManifestContentDigest, loadBoundEvaluation, manifestSignatureInput, RELEASE_MANIFEST_SCHEMA_VERSION, runArtifactEvaluation, registerAssetProduction } = await import('../src/asset-production.ts');
const { registerSkills } = await import('../src/skills.ts');

// ==================== AC-1：canonical contentDigest ====================

const sampleSkill = {
  description: '分析产线异常并按根因分级',
  whenToUse: '当质量指标偏离控制线时',
  skillMarkdown: '# 异常分析\n\n1. 读取 SPC 数据\n2. 定位失控点\n3. 输出根因报告',
  outputSchema: { type: 'object', properties: { rootCause: { type: 'string' } } },
};

test('skill bundle digest is canonical: key order and array position decide, not insertion order', () => {
  const first = buildSkillBundle(sampleSkill);
  const shuffled = buildSkillBundle({ outputSchema: sampleSkill.outputSchema, skillMarkdown: sampleSkill.skillMarkdown, whenToUse: sampleSkill.whenToUse, description: sampleSkill.description });
  assert.equal(first.contentDigest, shuffled.contentDigest);
  assert.equal(first.filesDigest, shuffled.filesDigest);
  // digest 语义与契约 §2.1 完全一致：sha256: + hex(sha256(canonicalJson))
  assert.match(first.contentDigest, /^sha256:[0-9a-f]{64}$/);
  const expected = 'sha256:' + require$sha256(canonicalJson({ description: sampleSkill.description, whenToUse: sampleSkill.whenToUse, skillMarkdown: sampleSkill.skillMarkdown, outputSchema: sampleSkill.outputSchema }));
  assert.equal(first.contentDigest, expected);
  // 内容一个字节的变化必须产生新 digest（INV-03）
  const edited = buildSkillBundle({ ...sampleSkill, skillMarkdown: sampleSkill.skillMarkdown + '\n' });
  assert.notEqual(edited.contentDigest, first.contentDigest);
});

import { createHash, generateKeyPairSync } from 'node:crypto';
function require$sha256(text) { return createHash('sha256').update(text, 'utf8').digest('hex'); }

test('skill bundle files are content-addressed with per-file digests and stable filesDigest', () => {
  const bundle = buildSkillBundle(sampleSkill);
  assert.equal(bundle.files.length, 2);
  const byPath = Object.fromEntries(bundle.files.map((file) => [file.path, file]));
  assert.deepEqual(Object.keys(byPath).sort(), ['SKILL.md', 'skill.json']);
  assert.equal(byPath['SKILL.md'].digest, 'sha256:' + createHash('sha256').update(sampleSkill.skillMarkdown, 'utf8').digest('hex'));
  assert.equal(bundle.entry, 'SKILL.md');
  assert.equal(bundle.mediaType, 'text/markdown');
  assert.equal(bundle.size, Buffer.byteLength(sampleSkill.skillMarkdown, 'utf8') + Buffer.byteLength(byPath['skill.json'].content, 'utf8'));
});

function skillBundleDb() {
  const rows = [];
  return {
    rows,
    async query(sql, params = []) {
      if (sql.startsWith('SELECT * FROM skill_bundle WHERE asset_version_id=$1')) return { rows: rows.filter((row) => row.asset_version_id === params[0]) };
      if (sql.startsWith('INSERT INTO skill_bundle')) {
        const [assetVersionId, contentDigest, filesDigest, entry, mediaType, size, bundle, objectUri, createdBy] = params;
        const row = { asset_version_id: assetVersionId, content_digest: contentDigest, files_digest: filesDigest, entry, media_type: mediaType, size, bundle: typeof bundle === 'string' ? JSON.parse(bundle) : bundle, object_uri: objectUri, created_by: createdBy };
        rows.push(row);
        return { rows: [row], rowCount: 1 };
      }
      throw new Error(`unhandled sql: ${sql}`);
    },
  };
}

test('freezeSkillBundle is idempotent per version and rejects content drift (immutable skillVersion)', async () => {
  const db = skillBundleDb();
  const frozen = await freezeSkillBundle(db, { assetVersionId: 'skill.a@1.0.0', skill: sampleSkill, createdBy: 'tester' });
  const again = await freezeSkillBundle(db, { assetVersionId: 'skill.a@1.0.0', skill: { ...sampleSkill }, createdBy: 'other' });
  assert.equal(again.content_digest, frozen.content_digest);
  assert.equal(db.rows.length, 1);
  await assert.rejects(
    freezeSkillBundle(db, { assetVersionId: 'skill.a@1.0.0', skill: { ...sampleSkill, skillMarkdown: '# 改了内容' }, createdBy: 'tester' }),
    (error) => error.status === 409 && error.code === 'IMMUTABLE_SKILL_VERSION',
  );
  assert.equal(db.rows.length, 1);
});

test('verifySkillBundle rehashes stored files and detects tampering', async () => {
  const db = skillBundleDb();
  await freezeSkillBundle(db, { assetVersionId: 'skill.a@1.0.0', skill: sampleSkill, createdBy: 'tester' });
  const result = await verifySkillBundle(db, 'skill.a@1.0.0');
  assert.equal(result.passed, true);
  assert.equal(result.expected, db.rows[0].files_digest);
  db.rows[0].bundle.files[0].content = '# 存储被篡改';
  const tampered = await verifySkillBundle(db, 'skill.a@1.0.0');
  assert.equal(tampered.passed, false);
});

test('legacy skill registry returns canonical contentDigest and refuses silent content edits', async () => {
  const app = Fastify();
  const rows = [];
  const pool = {
    async query(sql, params = []) {
      if (sql.startsWith('INSERT INTO skill')) {
        const row = { id: params[0], name: params[1], description: params[2], when_to_use: params[3], content: params[4], version: params[5], content_digest: params[6] };
        rows.push(row);
        return { rows: [row] };
      }
      if (sql.includes('FROM skill WHERE name=$1')) return { rows: rows.filter((row) => row.name === params[0]) };
      if (sql.startsWith('UPDATE skill SET')) {
        const row = rows.find((item) => item.name === params.at(-1));
        if (!row) return { rows: [] };
        const fields = [...sql.matchAll(/(\w+)=\$(\d+)/g)];
        for (const [, column, index] of fields) row[column] = params[Number(index) - 1];
        return { rows: [row] };
      }
      throw new Error(`unhandled sql: ${sql}`);
    },
  };
  registerSkills(app, pool);
  const created = await app.inject({ method: 'POST', url: '/skills', payload: { name: 'anomaly-analysis', description: 'd', content: '# body', version: '1.0.0' } });
  assert.equal(created.statusCode, 200);
  const expectedDigest = buildSkillBundle({ description: 'd', whenToUse: '', skillMarkdown: '# body', outputSchema: null }).contentDigest;
  assert.equal(JSON.parse(created.body).content_digest, expectedDigest);
  const silent = await app.inject({ method: 'PATCH', url: '/skills/anomaly-analysis', payload: { content: '# 静默改写' } });
  assert.equal(silent.statusCode, 409);
  assert.equal(JSON.parse(silent.body).error, 'IMMUTABLE_SKILL_VERSION');
  const bumped = await app.inject({ method: 'PATCH', url: '/skills/anomaly-analysis', payload: { content: '# 新版本内容', version: '1.1.0' } });
  assert.equal(bumped.statusCode, 200);
  const fetched = await app.inject({ method: 'GET', url: '/skills/anomaly-analysis' });
  assert.equal(JSON.parse(fetched.body).contentDigest, buildSkillBundle({ description: 'd', whenToUse: '', skillMarkdown: '# 新版本内容', outputSchema: null }).contentDigest);
  await app.close();
});

// ==================== AC-2 / AC-3 fixtures ====================

function releaseFixtureDb() {
  const state = {
    releases: [{ id: 'rel.1', artifact_id: 'ba.1', content_digest: null, status: 'APPROVED', evaluation_run_id: null }],
    artifacts: [],
    rolePackages: [{
      id: 'rp@1.0.0', role_id: 'role.quality', version_label: '1.0.0',
      runtime_requirements: { minRuntimeVersion: '0.2.1', timeoutMs: 30000 },
      assets: { skills: ['skill.a@1.0.0'], tools: ['tool.x@1.0.0'], knowledge: ['kb.a@1.0.0'], contexts: [] },
      policies: { toolDeny: ['write'] }, evaluation: {}, content_digest: 'sha256:role-package-1',
    }],
    rolePackageAssets: [
      { asset_version_id: 'skill.a@1.0.0', usage_type: 'skills' },
      { asset_version_id: 'tool.x@1.0.0', usage_type: 'tools' },
      { asset_version_id: 'kb.a@1.0.0', usage_type: 'knowledge' },
    ],
    assetVersions: {
      'skill.a@1.0.0': { id: 'skill.a@1.0.0', asset_id: 'skill.a', version: '1.0.0', content_digest: 'sha256:av-skill', kind: 'skill', schema: sampleSkill, eval_status: 'passed' },
      'tool.x@1.0.0': { id: 'tool.x@1.0.0', asset_id: 'tool.x', version: '2.0.0', content_digest: 'sha256:av-tool', kind: 'tool', schema: { runtimeToolName: 'read', executionMode: 'gateway', riskClass: 'low', namespace: 'mfg', paramConstraints: { maxLen: 10 } }, eval_status: 'passed' },
      'kb.a@1.0.0': { id: 'kb.a@1.0.0', asset_id: 'kb.a', version: '1.0.0', content_digest: 'sha256:av-kb', kind: 'knowledge', schema: { connectorRef: 'conn.a', kbId: 'kb-1', required: true }, eval_status: 'passed' },
    },
    evaluationRuns: [],
    manifests: [],
    log: [],
  };
  const db = {
    state,
    async query(sql, params = []) {
      state.log.push(sql.split('\n')[0].trim());
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (sql.startsWith('SELECT * FROM package_release WHERE id=$1')) return { rows: state.releases.filter((row) => row.id === params[0]) };
      if (sql.startsWith('SELECT * FROM build_artifact WHERE id=$1')) return { rows: state.artifacts.filter((row) => row.id === params[0]) };
      if (sql.startsWith('SELECT * FROM role_package WHERE id=$1')) return { rows: state.rolePackages.filter((row) => row.id === params[0]) };
      if (sql.startsWith('SELECT tenant_id FROM role_definition')) return { rows: [{ tenant_id: 'tenant-a' }] };
      if (sql.startsWith('SELECT rd.tenant_id FROM role_definition rd JOIN role_package')) return { rows: [{ tenant_id: 'tenant-a' }] };
      if (sql.startsWith('SELECT * FROM evaluation_runs WHERE release_id=$1')) return { rows: state.evaluationRuns.filter((row) => row.release_id === params[0]).slice(-1) };
      if (sql.startsWith('SELECT * FROM evaluation_runs WHERE id=$1')) return { rows: state.evaluationRuns.filter((row) => row.id === params[0]) };
      if (sql.startsWith('SELECT asset_version_id, usage_type FROM role_package_assets')) return { rows: state.rolePackageAssets };
      if (sql.includes('FROM role_package_assets rpa') && sql.includes("usage_type='tools'")) {
        return { rows: state.rolePackageAssets.filter((row) => row.usage_type === 'tools').map((row) => ({ asset_version_id: row.asset_version_id, schema: state.assetVersions[row.asset_version_id].schema })) };
      }
      if (sql.startsWith('SELECT av.id, av.asset_id, av.version, av.content_digest, av.schema, ad.kind FROM asset_version av')) {
        const version = state.assetVersions[params[0]];
        return { rows: version ? [{ ...version }] : [] };
      }
      if (sql.startsWith('SELECT * FROM release_manifest WHERE tenant_id=$1 AND release_id=$2')) {
        return { rows: state.manifests.filter((row) => row.tenant_id === params[0] && row.release_id === params[1] && row.status === 'ACTIVE') };
      }
      if (sql.startsWith('SELECT * FROM release_manifest WHERE id=$1')) {
        return { rows: state.manifests.filter((row) => row.id === params[0]) };
      }
      if (sql.startsWith('SELECT * FROM release_manifest WHERE release_id=$1')) {
        return { rows: state.manifests.filter((row) => row.release_id === params[0] && row.status === 'ACTIVE').slice(-1) };
      }
      if (sql.startsWith('INSERT INTO release_manifest')) {
        // P1-1 回归防护：模拟部分唯一索引 (tenant_id, release_id) WHERE status='ACTIVE'。
        if (state.manifests.some((item) => item.tenant_id === params[2] && item.release_id === params[3] && item.status === 'ACTIVE')) {
          throw Object.assign(new Error('duplicate key value violates unique constraint "release_manifest_active_per_release"'), { code: '23505' });
        }
        const row = {
          id: params[0], schema_version: params[1], tenant_id: params[2], release_id: params[3], role_id: params[4],
          role_package_id: params[5], role_package_digest: params[6], release_content_digest: params[7], artifact_id: params[8],
          compiler_version: params[9], runtime_requirements: params[10], entries: typeof params[11] === 'string' ? JSON.parse(params[11]) : params[11], evaluation_run_id: params[12],
          evaluation_digest: params[13], content_digest: params[14], manifest: typeof params[15] === 'string' ? JSON.parse(params[15]) : structuredClone(params[15]),
          signature: typeof params[16] === 'string' ? JSON.parse(params[16]) : params[16],
          signing_key_id: params[17], status: 'ACTIVE', superseded_by: null, created_by: params[18],
        };
        state.manifests.push(row);
        return { rows: [row], rowCount: 1 };
      }
      if (sql.startsWith('UPDATE release_manifest SET status=$2, superseded_by=$3')) {
        const row = state.manifests.find((item) => item.id === params[0] && item.status === params[3]);
        if (row) { row.status = params[1]; row.superseded_by = params[2]; }
        return { rows: [], rowCount: row ? 1 : 0 };
      }
      if (sql.startsWith('SELECT * FROM build_artifact WHERE id=$1')) return { rows: state.artifacts.filter((row) => row.id === params[0]) };
      if (sql.startsWith('SELECT * FROM package_release WHERE id=$1')) return { rows: state.releases.filter((row) => row.id === params[0]) };
      if (sql.startsWith('SELECT id, artifact_id, content_digest FROM package_release')) return { rows: state.releases.filter((row) => row.id === params[0]) };
      if (sql.startsWith('SELECT av.*, ad.kind FROM asset_version av')) {
        const version = state.assetVersions[params[0]];
        return { rows: version ? [{ ...version, asset_id: version.asset_id, tenant_id: 'tenant-a', schema: version.schema }] : [] };
      }
      if (sql.startsWith('SELECT * FROM asset_dependencies WHERE source_version_id=$1')) return { rows: [] };
      if (sql.startsWith('SELECT 1 FROM asset_version WHERE id=$1')) return { rows: state.assetVersions[params[0]] ? [{ '?column?': 1 }] : [] };
      if (sql.startsWith('INSERT INTO evaluation_runs')) {
        const row = {
          id: params[0], tenant_id: 'default', artifact_id: params[1], content_digest: params[2], dataset_version: params[3],
          gate_version: params[4], status: params[5], checks: params[6], release_id: params[7] ?? null, release_content_digest: params[8] ?? null,
          finished_at: new Date().toISOString(),
        };
        state.evaluationRuns.push(row);
        return { rows: [row], rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO gate_decisions')) return { rows: [], rowCount: 1 };
      if (sql.startsWith('SELECT eval_status FROM asset_version WHERE id=$1')) {
        const version = state.assetVersions[params[0]];
        return { rows: version ? [{ eval_status: version.eval_status }] : [] };
      }
      if (sql.startsWith('SELECT asset_version_id FROM role_package_assets')) return { rows: state.rolePackageAssets };
      throw new Error(`unhandled sql: ${sql}`);
    },
  };
  // 走真实事务分支：BEGIN → UPDATE 旧 ACTIVE → INSERT 新 ACTIVE → COMMIT。
  db.connect = async () => ({ query: (sql, params) => db.query(sql, params ?? []), release: () => {} });
  return db;
}

// artifact digest 必须与编译器输出一致，用同一 canonical 语义计算 fixture。
const { compileDshPackage } = await import('../src/compiler.ts');
const fixtureArtifactDigest = compileDshPackage(releaseFixtureDb().state.rolePackages[0], 'dsh-compiler-0.2.0', '0.2.1', { 'tool.x@1.0.0': 'read' }).contentDigest;

function readyRelease() {
  const db = releaseFixtureDb();
  db.state.artifacts.push({ id: 'ba.1', role_package_id: 'rp@1.0.0', runtime_type: 'dsh', runtime_version: '0.2.1', compiler_version: 'dsh-compiler-0.2.0', content_digest: fixtureArtifactDigest, dependency_manifest: { patch: [] } });
  db.state.releases[0].content_digest = fixtureArtifactDigest;
  db.state.releases[0].evaluation_run_id = 'evr.1'; // R-2 A+：审批时固定的评估
  db.state.evaluationRuns.push({ id: 'evr.1', artifact_id: 'ba.1', content_digest: fixtureArtifactDigest, release_id: 'rel.1', release_content_digest: fixtureArtifactDigest, dataset_version: 'ds.2026-11', gate_version: 'artifact-technical-gate-v1', status: 'passed', checks: [], finished_at: new Date().toISOString() });
  return db;
}

// ==================== AC-2：ReleaseManifest 两级 digest ====================

test('issued ReleaseManifest carries typed entries and both digest bindings (AC-2)', async () => {
  const db = readyRelease();
  const envelope = await issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' });
  // P2-1：签名 manifest 对象保持纯净（无 status 注入），存储元数据放信封外层
  assert.equal(envelope.manifest.status, undefined);
  assert.equal(envelope.status, 'ACTIVE');
  const manifest = envelope.manifest;
  assert.equal(manifest.schemaVersion, RELEASE_MANIFEST_SCHEMA_VERSION);
  assert.equal(manifest.rolePackageDigest, 'sha256:role-package-1');
  assert.equal(manifest.releaseContentDigest, fixtureArtifactDigest);
  assert.ok(manifest.evaluationDigest && manifest.evaluationRunId === 'evr.1');
  const types = manifest.entries.map((entry) => entry.type);
  assert.deepEqual(types, ['ROLE', 'SKILL', 'TOOL', 'KB', 'POLICY', 'RUNTIME']);
  assert.ok(manifest.entries.every((entry) => typeof entry.digest === 'string' && entry.digest.startsWith('sha256:')));
  const skill = manifest.entries.find((entry) => entry.type === 'SKILL');
  assert.equal(skill.metadata.filesDigest, buildSkillBundle(sampleSkill).filesDigest);
  assert.equal(skill.digest, buildSkillBundle(sampleSkill).contentDigest);
  // 第一级绑定：contentDigest 覆盖条目 digest 列表与 RolePackage/Release/Evaluation digest
  assert.equal(computeManifestContentDigest(manifest), manifest.contentDigest);
  assert.equal(envelope.contentDigest, manifest.contentDigest);
  // 第二级绑定：Ed25519 签名按域分隔覆盖 contentDigest
  const stored = db.state.manifests[0];
  const config = (await import('../src/release-signing.ts')).loadReleaseSigningConfig(process.env);
  const result = verifyReleaseManifest(stored.manifest, [{ keyId: config.keyId, publicKey: config.publicKey }]);
  assert.deepEqual(result, { digestBound: true, signatureValid: true });
  assert.equal(manifest.signingKeyId, config.keyId);
  assert.equal(manifest.signature.purpose, 'release-manifest');
});

test('ReleaseManifest round-trips through JSON-stable storage and re-signing detects tampering', async () => {
  const db = readyRelease();
  await issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' });
  const stored = structuredClone(JSON.parse(JSON.stringify(db.state.manifests[0].manifest)));
  assert.equal(computeManifestContentDigest(stored), stored.contentDigest);
  stored.entries[1].digest = 'sha256:' + '0'.repeat(64);
  assert.notEqual(computeManifestContentDigest(stored), stored.contentDigest);
  // 签名输入必须含 schemaVersion+purpose 域分隔（防跨用途重放）
  assert.equal(manifestSignatureInput(RELEASE_MANIFEST_SCHEMA_VERSION, 'release-manifest', 'sha256:x'), `EAAGP/${RELEASE_MANIFEST_SCHEMA_VERSION}/release-manifest\nsha256:x`);
});

test('reissue supersedes the previous ACTIVE manifest instead of mutating history (INV-03)', async () => {
  const db = readyRelease();
  const first = await issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' });
  db.state.rolePackages[0].policies = { toolDeny: ['edit'] };
  const second = await issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' });
  assert.notEqual(second.contentDigest, first.contentDigest);
  assert.equal(db.state.manifests.length, 2);
  assert.equal(db.state.manifests[0].status, 'SUPERSEDED');
  assert.equal(db.state.manifests[0].superseded_by, second.manifest.releaseManifestId);
  assert.equal(db.state.manifests[1].status, 'ACTIVE');
  const config = (await import('../src/release-signing.ts')).loadReleaseSigningConfig(process.env);
  assert.equal(verifyReleaseManifest(db.state.manifests[0].manifest, [{ keyId: config.keyId, publicKey: config.publicKey }]).signatureValid, true);
});

test('reissue without semantic change is idempotent and demotes ACTIVE before INSERT (P1-1)', async () => {
  const db = readyRelease();
  const first = await issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' });
  // 随机 manifestId/createdAt 不得再破坏幂等分支：语义等价 → 原样返回 ACTIVE，不写新行
  const again = await issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' });
  assert.equal(again.unchanged, true);
  assert.equal(again.contentDigest, first.contentDigest);
  assert.equal(again.manifest.releaseManifestId, first.manifest.releaseManifestId);
  assert.equal(db.state.manifests.length, 1);
  // 内容漂移后的重签必须走 BEGIN → UPDATE(旧 ACTIVE→SUPERSEDED) → INSERT → COMMIT，
  // 否则 mock 模拟的部分唯一索引会抛 23505（QA 在真实 PG 观测到的回归）。
  db.state.rolePackages[0].policies = { toolDeny: ['edit'] };
  const third = await issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' });
  assert.equal(third.unchanged, undefined);
  assert.equal(db.state.manifests.length, 2);
  const transaction = db.state.log.slice(db.state.log.lastIndexOf('BEGIN'));
  const updateAt = transaction.findIndex((sql) => sql.startsWith('UPDATE release_manifest SET status=$2'));
  const insertAt = transaction.findIndex((sql) => sql.startsWith('INSERT INTO release_manifest'));
  assert.ok(updateAt >= 0 && insertAt >= 0 && updateAt < insertAt, `UPDATE must precede INSERT: ${transaction.join(' | ')}`);
  assert.equal(transaction.at(-1), 'COMMIT');
});

test('manifest issuance enforces contract limits (512 entries / 256 KiB) (P2-3)', async () => {
  const tooMany = readyRelease();
  for (let i = 0; i < 510; i++) {
    const id = `skill.bulk${i}@1.0.0`;
    tooMany.state.assetVersions[id] = { id, asset_id: `skill.bulk${i}`, version: '1.0.0', content_digest: `sha256:bulk-${i}`, kind: 'skill', schema: sampleSkill, eval_status: 'passed' };
    tooMany.state.rolePackageAssets.push({ asset_version_id: id, usage_type: 'skills' });
  }
  await assert.rejects(issueReleaseManifest(tooMany, { releaseId: 'rel.1', createdBy: 'svc.test' }), (error) => error.status === 422 && error.code === 'MF_TOO_MANY_ENTRIES');

  const tooLarge = readyRelease();
  tooLarge.state.assetVersions['kb.a@1.0.0'].schema = { connectorRef: 'conn.a', kbId: 'kb-1', required: true, retrievalFilter: 'x'.repeat(300 * 1024) };
  await assert.rejects(issueReleaseManifest(tooLarge, { releaseId: 'rel.1', createdBy: 'svc.test' }), (error) => error.status === 422 && error.code === 'MF_TOO_LARGE');
});

test('verifyReleaseManifest fails closed on missing signature or untrusted key (P2-3)', async () => {
  const db = readyRelease();
  const envelope = await issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' });
  const unsigned = { ...envelope.manifest, signature: null };
  assert.throws(() => verifyReleaseManifest(unsigned, []), (error) => error.status === 422 && error.code === 'MF_SIGNATURE_MISSING');
  assert.throws(() => verifyReleaseManifest(envelope.manifest, [{ keyId: 'key.unknown', publicKey: 'unused' }]), (error) => error.status === 401 && error.code === 'MF_KEY_UNTRUSTED');
});

test('manifest issuance is fail-closed on unpublished release or unbound evaluation (INV-06)', async () => {
  const notPublishable = readyRelease();
  notPublishable.state.releases[0].status = 'PENDING_APPROVAL';
  await assert.rejects(issueReleaseManifest(notPublishable, { releaseId: 'rel.1', createdBy: 'svc.test' }), (error) => error.status === 409 && error.code === 'RELEASE_NOT_PUBLISHABLE');

  const noEval = readyRelease();
  noEval.state.evaluationRuns.length = 0;
  await assert.rejects(issueReleaseManifest(noEval, { releaseId: 'rel.1', createdBy: 'svc.test' }), (error) => error.status === 409 && error.code === 'EVALUATION_NOT_BOUND');

  const staleEval = readyRelease();
  staleEval.state.evaluationRuns[0].content_digest = 'sha256:' + 'f'.repeat(64);
  await assert.rejects(issueReleaseManifest(staleEval, { releaseId: 'rel.1', createdBy: 'svc.test' }), (error) => error.status === 409 && error.code === 'EVALUATION_STALE');

  const unresolved = readyRelease();
  unresolved.state.rolePackageAssets.push({ asset_version_id: 'ghost.a@1.0.0', usage_type: 'skills' });
  await assert.rejects(issueReleaseManifest(unresolved, { releaseId: 'rel.1', createdBy: 'svc.test' }), (error) => error.status === 422 && error.code === 'MF_ENTRY_UNRESOLVED');
});

// ==================== AC-3：EvalRun ↔ release 绑定 ====================

function fakeReply() {
  return {
    statusCode: 200,
    code(status) { this.statusCode = status; return this; },
    send(body) { this.body = body; return body; },
  };
}

test('artifact evaluation can bind to a release with its exact digest (AC-3)', async () => {
  const db = readyRelease();
  const evaluation = await runArtifactEvaluation(db, { body: { artifactId: 'ba.1', datasetVersion: 'ds.2026-11', releaseId: 'rel.1', id: 'evr.9' } }, fakeReply());
  assert.equal(evaluation.release_id, 'rel.1');
  assert.equal(evaluation.release_content_digest, fixtureArtifactDigest);
  assert.equal(evaluation.status, 'passed');
  assert.equal(evaluation.gateDecision, 'passed');
  const binding = await loadBoundEvaluation(db, db.state.releases[0]);
  assert.equal(binding.bound, true);
  // R-2 A+：审批后补跑的带 release 评估只作记录，不替换审批时固定的 evaluation_run_id
  assert.equal(binding.run.id, 'evr.1');
  assert.equal(db.state.releases[0].evaluation_run_id, 'evr.1');
});

test('evaluation rejects release/artifact mismatch and stale digests fail-closed (INV-02)', async () => {
  const db = readyRelease();
  db.state.releases[0].content_digest = 'sha256:' + 'a'.repeat(64);
  const rejected = await runArtifactEvaluation(db, { body: { artifactId: 'ba.1', datasetVersion: 'ds.1', releaseId: 'rel.1' } }, fakeReply());
  assert.equal(rejected.error.code, 'RELEASE_DIGEST_MISMATCH');

  const otherArtifact = readyRelease();
  otherArtifact.state.releases[0].artifact_id = 'ba.99';
  const mismatch = await runArtifactEvaluation(otherArtifact, { body: { artifactId: 'ba.1', datasetVersion: 'ds.1', releaseId: 'rel.1' } }, fakeReply());
  assert.equal(mismatch.error.code, 'RELEASE_ARTIFACT_MISMATCH');

  // digest 漂移后绑定过期：release 重发布必须重新评估
  const stale = readyRelease();
  stale.state.releases[0].content_digest = 'sha256:' + 'b'.repeat(64);
  const binding = await loadBoundEvaluation(stale, stale.state.releases[0]);
  assert.equal(binding.bound, false);
  assert.equal(binding.run.content_digest !== stale.state.releases[0].content_digest, true);
});

test('release evaluation endpoint reports bound/stale/unevaluated via loadBoundEvaluation semantics (AC-3)', async () => {
  const bound = readyRelease();
  assert.equal((await loadBoundEvaluation(bound, bound.state.releases[0])).bound, true);
  const legacy = readyRelease();
  legacy.state.evaluationRuns.length = 0;
  legacy.state.releases[0].evaluation_run_id = 'evr.7';
  legacy.state.evaluationRuns.push({ id: 'evr.7', artifact_id: 'ba.1', content_digest: fixtureArtifactDigest, release_id: null, status: 'passed', finished_at: new Date().toISOString() });
  const viaApproval = await loadBoundEvaluation(legacy, legacy.state.releases[0]);
  assert.equal(viaApproval.bound, true, 'approval-time evaluation_run_id must also count as a binding');
  const none = readyRelease();
  none.state.evaluationRuns.length = 0;
  assert.equal(await loadBoundEvaluation(none, none.state.releases[0]), null);
});

// ==================== P2-2：路由级主体/租户鉴权 ====================

test('release manifest routes enforce principal and tenant authorization (P2-2)', async () => {
  const db = readyRelease();
  const saved = { auth: process.env.AUTH_DISABLED, priv: process.env.RELEASE_SIGNING_PRIVATE_KEY, pub: process.env.RELEASE_SIGNING_PUBLIC_KEY };
  const pair = generateKeyPairSync('ed25519');
  process.env.AUTH_DISABLED = 'false';
  process.env.RELEASE_SIGNING_PRIVATE_KEY = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  process.env.RELEASE_SIGNING_PUBLIC_KEY = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const app = Fastify();
  app.addHook('onRequest', async (req) => { const raw = req.headers['x-mock-auth']; if (raw) req.auth = JSON.parse(String(raw)); });
  registerAssetProduction(app, db);
  const auth = (value) => ({ 'x-mock-auth': JSON.stringify(value) });
  const issueUrl = '/api/v1/releases/rel.1/release-manifests';
  try {
    const anon = await app.inject({ method: 'POST', url: issueUrl, payload: {} });
    assert.equal(anon.statusCode, 401);
    assert.equal(anon.json().error.code, 'AUTH_REQUIRED');

    const node = await app.inject({ method: 'POST', url: issueUrl, payload: {}, headers: auth({ nodeId: 'node.1', tenantId: 'tenant-a' }) });
    assert.equal(node.statusCode, 403);
    assert.equal(node.json().error.code, 'NODE_PRINCIPAL_FORBIDDEN');

    const outsider = await app.inject({ method: 'POST', url: issueUrl, payload: {}, headers: auth({ userId: 'u.outsider', roles: ['editor'], tenantIds: ['tenant-b'] }) });
    assert.equal(outsider.statusCode, 403);
    assert.equal(outsider.json().error.code, 'TENANT_FORBIDDEN');

    const member = await app.inject({ method: 'POST', url: issueUrl, payload: {}, headers: auth({ userId: 'u.member', roles: ['editor'], tenantIds: ['tenant-a'] }) });
    assert.equal(member.statusCode, 200);
    const envelope = member.json();
    // P2-1：路由返回信封——签名对象无注入字段，信封 contentDigest 可复算
    assert.equal(envelope.status, 'ACTIVE');
    assert.equal(envelope.manifest.status, undefined);
    assert.equal(envelope.manifest.createdBy, 'u.member');
    assert.equal(computeManifestContentDigest(envelope.manifest), envelope.contentDigest);

    const manifestUrl = `/api/v1/release-manifests/${envelope.manifest.releaseManifestId}`;
    const crossTenantRead = await app.inject({ method: 'GET', url: manifestUrl, headers: auth({ userId: 'u.outsider', roles: ['editor'], tenantIds: ['tenant-b'] }) });
    assert.equal(crossTenantRead.statusCode, 403);
    assert.equal(crossTenantRead.json().error.code, 'TENANT_FORBIDDEN');
    const nodeRead = await app.inject({ method: 'GET', url: manifestUrl, headers: auth({ nodeId: 'node.1', tenantId: 'tenant-a' }) });
    assert.equal(nodeRead.statusCode, 403);
    const adminRead = await app.inject({ method: 'GET', url: manifestUrl, headers: auth({ userId: 'u.admin', roles: ['admin'], tenantIds: [] }) });
    assert.equal(adminRead.statusCode, 200);
    assert.equal(adminRead.json().contentDigest, envelope.contentDigest);

    const nodeVerify = await app.inject({ method: 'POST', url: `${manifestUrl}/verify`, payload: {}, headers: auth({ nodeId: 'node.1', tenantId: 'tenant-a' }) });
    assert.equal(nodeVerify.statusCode, 403);
    const memberVerify = await app.inject({ method: 'POST', url: `${manifestUrl}/verify`, payload: {}, headers: auth({ userId: 'u.member', roles: ['editor'], tenantIds: ['tenant-a'] }) });
    assert.equal(memberVerify.statusCode, 200);
    assert.deepEqual(memberVerify.json(), { manifestId: envelope.manifest.releaseManifestId, status: 'ACTIVE', digestBound: true, signatureValid: true });

    const nodeEval = await app.inject({ method: 'GET', url: '/api/v1/releases/rel.1/evaluation', headers: auth({ nodeId: 'node.1', tenantId: 'tenant-a' }) });
    assert.equal(nodeEval.statusCode, 403);
    const memberEval = await app.inject({ method: 'GET', url: '/api/v1/releases/rel.1/evaluation', headers: auth({ userId: 'u.member', roles: ['editor'], tenantIds: ['tenant-a'] }) });
    assert.equal(memberEval.statusCode, 200);
    assert.equal(memberEval.json().binding, 'bound');
  } finally {
    await app.close();
    if (saved.auth === undefined) delete process.env.AUTH_DISABLED; else process.env.AUTH_DISABLED = saved.auth;
    if (saved.priv === undefined) delete process.env.RELEASE_SIGNING_PRIVATE_KEY; else process.env.RELEASE_SIGNING_PRIVATE_KEY = saved.priv;
    if (saved.pub === undefined) delete process.env.RELEASE_SIGNING_PUBLIC_KEY; else process.env.RELEASE_SIGNING_PUBLIC_KEY = saved.pub;
  }
});

// ==================== TC-P1-IMPL-RBR-00 R-1：可签发状态与 002 状态机 / Fleet 对齐 ====================
// 依据：EAAGP-002/tc-d3-arc-02-v21-diff-2026-11-13.md:14、:66；release-state-machine.md:75；fleet-v1.ts:249,618。

test('ReleaseManifest issues from every dispatchable release status incl. ONLINE_EVALUATING (R-1)', async () => {
  for (const status of ['APPROVED', 'CANARY', 'ONLINE_EVALUATING', 'ROLLOUT', 'ACTIVE']) {
    const db = readyRelease();
    db.state.releases[0].status = status;
    const envelope = await issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' });
    assert.equal(envelope.manifest.releaseId, 'rel.1', `status ${status} must be publishable`);
  }
  for (const status of ['PENDING_APPROVAL', 'REJECTED', 'PAUSED', 'SUPERSEDED', 'FAILED', 'CANCELLED']) {
    const db = readyRelease();
    db.state.releases[0].status = status;
    await assert.rejects(issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' }), (error) => error.status === 409 && error.code === 'RELEASE_NOT_PUBLISHABLE', `status ${status} must stay non-publishable`);
  }
});

// ==================== TC-P1-IMPL-RBR-00 R-2：只认审批固定的 evaluation_run_id（架构口径 A+，TC-P1-IMPL-ARC-03） ====================

test('R-2: unpinned release is not bound even when a passed release-bound evaluation exists', async () => {
  const db = readyRelease();
  db.state.releases[0].evaluation_run_id = null;
  assert.equal(db.state.evaluationRuns.some((run) => run.release_id === 'rel.1' && run.status === 'passed'), true);
  assert.equal(await loadBoundEvaluation(db, db.state.releases[0]), null);
  await assert.rejects(issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' }), (error) => error.status === 409 && error.code === 'EVALUATION_NOT_BOUND');
});

test('R-2: pinned evaluation must belong to this release and artifact', async () => {
  const otherRelease = readyRelease();
  otherRelease.state.evaluationRuns[0].release_id = 'rel.other';
  assert.equal((await loadBoundEvaluation(otherRelease, otherRelease.state.releases[0])).bound, false);
  await assert.rejects(issueReleaseManifest(otherRelease, { releaseId: 'rel.1', createdBy: 'svc.test' }), (error) => error.status === 409 && error.code === 'EVALUATION_STALE');

  const otherArtifact = readyRelease();
  otherArtifact.state.evaluationRuns[0].artifact_id = 'ba.99';
  assert.equal((await loadBoundEvaluation(otherArtifact, otherArtifact.state.releases[0])).bound, false);

  const approvalOnly = readyRelease();
  approvalOnly.state.evaluationRuns[0].release_id = null;
  assert.equal((await loadBoundEvaluation(approvalOnly, approvalOnly.state.releases[0])).bound, true, 'approval-time evaluation without release_id stays valid');
});
