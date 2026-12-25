// T4-ASSET：Skill 内容寻址（AC-1）、ReleaseManifest 两级 digest 绑定（AC-2）、评估绑定 release（AC-3）。
// 契约依据：.tasks/review/EAAGP-004-v2/architect/resource-manifest-contract.md §2.1/§2.2/§3。
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';

process.env.STORAGE_DIR = mkdtempSync(join(tmpdir(), 'dsh-asset-test-'));
process.env.AUTH_DISABLED = 'true';

const { canonicalJson, digestContent } = await import('../src/compiler.ts');
const { buildSkillBundle, freezeSkillBundle, stageVerifiedSkillBundle, verifySkillBundle, skillContentPayloadFromSchema } = await import('../src/skill-studio.ts');
const { issueReleaseManifest, verifyReleaseManifest, computeManifestContentDigest, loadBoundEvaluation, manifestSignatureInput, RELEASE_MANIFEST_SCHEMA_VERSION, RELEASE_MANIFEST_SCHEMA_VERSION_V2, runArtifactEvaluation, registerAssetProduction, computeEvaluationBindingDigest, evaluationBindingDigestForRun, evaluateEvaluationApplicability, assertArtifactApprovedEvaluation } = await import('../src/asset-production.ts');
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

import { createHash, generateKeyPairSync, sign as edSign } from 'node:crypto';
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

function freezeVerified(db, skill, createdBy = 'tester') {
  return freezeSkillBundle(db, {
    assetVersionId: 'skill.a@1.0.0',
    skill,
    createdBy,
    verified: stageVerifiedSkillBundle(skill),
  });
}

test('freezeSkillBundle refuses to stage when verified bytes were not supplied', async () => {
  const db = skillBundleDb();
  await assert.rejects(
    () => freezeSkillBundle(db, { assetVersionId: 'skill.a@1.0.0', skill: sampleSkill, createdBy: 'tester' }),
    (error) => error.status === 409 && error.code === 'ARTIFACT_VERIFY_FAILED',
  );
  assert.equal(db.rows.length, 0);
});

test('freezeSkillBundle is idempotent per version and rejects content drift (immutable skillVersion)', async () => {
  const db = skillBundleDb();
  const frozen = await freezeVerified(db, sampleSkill);
  const again = await freezeVerified(db, { ...sampleSkill }, 'other');
  assert.equal(again.content_digest, frozen.content_digest);
  assert.equal(db.rows.length, 1);
  const changed = { ...sampleSkill, skillMarkdown: '# 改了内容' };
  await assert.rejects(
    freezeVerified(db, changed),
    (error) => error.status === 409 && error.code === 'IMMUTABLE_SKILL_VERSION',
  );
  assert.equal(db.rows.length, 1);
});

test('verifySkillBundle rehashes stored files and detects tampering', async () => {
  const db = skillBundleDb();
  await freezeVerified(db, sampleSkill);
  const result = await verifySkillBundle(db, 'skill.a@1.0.0');
  assert.equal(result.passed, true);
  assert.equal(result.expected, db.rows[0].files_digest);
  db.rows[0].bundle.files[0].content = '# 存储被篡改';
  const tampered = await verifySkillBundle(db, 'skill.a@1.0.0');
  assert.equal(tampered.passed, false);
});

test('skill content changes do not assign the legacy skill digest column', () => {
  const source = readFileSync(new URL('../src/skills.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /content_digest\s*=(?!=)/);
  assert.match(source, /INSERT INTO asset_version/);
  assert.match(source, /authoritativeVersionId/);
  assert.doesNotMatch(source, /INSERT\s+INTO\s+asset\s*\(/);
  assert.doesNotMatch(source, /INSERT INTO skill_bundle/);
  assert.doesNotMatch(source, /UPDATE\s+asset_version/i);
});

test('legacy skill registry returns canonical contentDigest and refuses silent content edits', async () => {
  const app = Fastify();
  const rows = [];
  const definitions = [];
  const versions = [];
  async function query(sql, params = []) {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
    if (sql.startsWith('INSERT INTO skill')) {
      const row = { id: params[0], name: params[1], description: params[2], when_to_use: params[3], content: params[4], version: params[5], content_digest: params[6] };
      rows.push(row);
      return { rows: [row] };
    }
    if (sql.startsWith('SELECT content_digest FROM asset_version WHERE id=$1')) {
      return { rows: versions.filter((row) => row.id === params[0]).map((row) => ({ content_digest: row.content_digest })) };
    }
    if (sql.startsWith('SELECT id FROM asset_definition WHERE id=$1')) {
      return { rows: definitions.filter((row) => row.id === params[0]) };
    }
    if (sql.startsWith('INSERT INTO asset_definition')) {
      definitions.push({ id: params[0], name: params[2] });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO asset_version')) {
      const row = { id: params[0], asset_id: params[1], version: params[2], content_digest: params[3], schema: JSON.parse(params[4]) };
      versions.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (sql.startsWith('UPDATE asset_definition SET current_version')) {
      const row = definitions.find((item) => item.id === params[0]);
      if (row) row.current_version = params[1];
      return { rows: row ? [row] : [] };
    }
    if (sql.includes('FROM skill WHERE name=$1')) return { rows: rows.filter((row) => row.name === params[0]) };
    if (sql.startsWith('UPDATE skill SET')) {
      if (sql.includes('content_digest')) throw new Error(`skill.content_digest must not be updated: ${sql}`);
      const row = rows.find((item) => item.name === params.at(-1));
      if (!row) return { rows: [] };
      const fields = [...sql.matchAll(/(\w+)=\$(\d+)/g)];
      for (const [, column, index] of fields) row[column] = params[Number(index) - 1];
      return { rows: [row] };
    }
    throw new Error(`unhandled sql: ${sql}`);
  }
  const client = { query, release() {} };
  const pool = { query, async connect() { return client; } };
  registerSkills(app, pool);
  const created = await app.inject({ method: 'POST', url: '/skills', payload: { name: 'anomaly-analysis', description: 'd', content: '# body', version: '1.0.0' } });
  assert.equal(created.statusCode, 200);
  const expectedDigest = buildSkillBundle({ description: 'd', whenToUse: '', skillMarkdown: '# body', outputSchema: null }).contentDigest;
  assert.equal(JSON.parse(created.body).content_digest, expectedDigest);
  assert.equal(versions.length, 0);
  const silent = await app.inject({ method: 'PATCH', url: '/skills/anomaly-analysis', payload: { content: '# 静默改写' } });
  assert.equal(silent.statusCode, 409);
  assert.equal(JSON.parse(silent.body).error, 'IMMUTABLE_SKILL_VERSION');
  assert.equal(versions.length, 0);
  assert.equal(rows[0].content_digest, expectedDigest);
  const nextDigest = buildSkillBundle({ description: 'd', whenToUse: '', skillMarkdown: '# 新版本内容', outputSchema: null }).contentDigest;
  const bumped = await app.inject({ method: 'PATCH', url: '/skills/anomaly-analysis', payload: { content: '# 新版本内容', version: '1.1.0' } });
  assert.equal(bumped.statusCode, 200);
  const bumpedBody = JSON.parse(bumped.body);
  assert.equal(bumpedBody.content_digest, expectedDigest);
  assert.equal(bumpedBody.authoritativeContentDigest, nextDigest);
  assert.equal(bumpedBody.authoritativeVersionId, 'skill.anomaly-analysis@1.1.0');
  assert.equal(rows[0].content_digest, expectedDigest);
  assert.equal(rows[0].content, '# 新版本内容');
  assert.equal(definitions.length, 1);
  assert.equal(versions.length, 1);
  assert.equal(versions[0].content_digest, nextDigest);
  assert.equal(versions[0].schema.skillMarkdown, '# 新版本内容');
  assert.notEqual(versions[0].content_digest, rows[0].content_digest);
  const fetched = await app.inject({ method: 'GET', url: '/skills/anomaly-analysis' });
  assert.equal(JSON.parse(fetched.body).contentDigest, nextDigest);
  const rewind = await app.inject({ method: 'PATCH', url: '/skills/anomaly-analysis', payload: { version: '1.0.0' } });
  assert.equal(rewind.statusCode, 409);
  assert.equal(JSON.parse(rewind.body).error, 'IMMUTABLE_SKILL_VERSION');
  assert.equal(rows[0].version, '1.1.0');
  assert.equal(rows[0].content, '# 新版本内容');
  assert.equal(rows[0].content_digest, expectedDigest);
  assert.equal(versions.length, 1);
  const rewound = await app.inject({ method: 'GET', url: '/skills/anomaly-analysis' });
  const rewoundBody = JSON.parse(rewound.body);
  assert.equal(rewoundBody.content, '# 新版本内容');
  assert.equal(rewoundBody.contentDigest, nextDigest);
  const thirdDigest = buildSkillBundle({ description: 'd', whenToUse: '', skillMarkdown: '# 再改', outputSchema: null }).contentDigest;
  const again = await app.inject({ method: 'PATCH', url: '/skills/anomaly-analysis', payload: { content: '# 再改', version: '1.2.0' } });
  assert.equal(again.statusCode, 200);
  assert.equal(rows[0].content_digest, expectedDigest);
  assert.equal(definitions.length, 1);
  assert.equal(versions.length, 2);
  assert.equal(versions[0].content_digest, nextDigest);
  assert.equal(versions[1].id, 'skill.anomaly-analysis@1.2.0');
  assert.equal(versions[1].content_digest, thirdDigest);
  const mismatch = await app.inject({ method: 'PATCH', url: '/skills/anomaly-analysis', payload: { version: '1.1.0' } });
  assert.equal(mismatch.statusCode, 409);
  assert.equal(JSON.parse(mismatch.body).error, 'IMMUTABLE_SKILL_VERSION');
  assert.equal(rows[0].version, '1.2.0');
  assert.equal(rows[0].content, '# 再改');
  assert.equal(versions.length, 2);
  const mismatchGet = await app.inject({ method: 'GET', url: '/skills/anomaly-analysis' });
  assert.equal(JSON.parse(mismatchGet.body).content, '# 再改');
  assert.equal(JSON.parse(mismatchGet.body).contentDigest, thirdDigest);
  const retry = await app.inject({ method: 'PATCH', url: '/skills/anomaly-analysis', payload: { content: '# 再改', version: '1.2.0' } });
  assert.equal(retry.statusCode, 200);
  assert.equal(versions.length, 2);
  assert.equal(rows[0].content_digest, expectedDigest);
  versions.push({ id: 'skill.anomaly-analysis@9.9.9', asset_id: 'skill.anomaly-analysis', version: '9.9.9', content_digest: `sha256:${'ab'.repeat(32)}`, schema: {} });
  const conflict = await app.inject({ method: 'PATCH', url: '/skills/anomaly-analysis', payload: { content: '# 冲突', version: '9.9.9' } });
  assert.equal(conflict.statusCode, 409);
  assert.equal(JSON.parse(conflict.body).error, 'IMMUTABLE_SKILL_VERSION');
  assert.equal(rows[0].content, '# 再改');
  assert.equal(rows[0].content_digest, expectedDigest);
  assert.equal(versions.length, 3);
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
      // P1-10：knowledge 必须是 PUBLISHED，并有唯一已发布 index build，签发才会产出 KNOWLEDGE 而不是历史 KB。
      'kb.a@1.0.0': { id: 'kb.a@1.0.0', asset_id: 'kb.a', version: '1.0.0', content_digest: 'sha256:av-kb', kind: 'knowledge', schema: { connectorRef: 'conn.a', kbId: 'kb-1', required: true }, eval_status: 'passed', lifecycle_state: 'PUBLISHED', definition_tenant_id: 'tenant-a' },
    },
    knowledgeIndexBuilds: [{
      index_build_id: 'kib.a', asset_id: 'kb.a', asset_version_id: 'kb.a@1.0.0', tenant_id: 'tenant-a',
      provider_ref: 'ragflow:kb-1', status: 'PUBLISHED', verification_digest: 'sha256:kib-verify-a', build_spec_digest: 'sha256:kib-spec-a',
    }],
    evaluationRuns: [],
    roleDefinitions: [{ id: 'role.quality', tenant_id: 'tenant-a' }],
    manifests: [],
    // GAPA-R1-03-MANIFEST-LIFECYCLE：路由已接真实 evaluateDecision，夹具需提供最小 policy /
    // authorization_decisions / asset_audit_event 表行（仍是进程内桩，不是真实 PDP 存储）。
    policies: [],
    authorizationDecisions: [],
    auditEvents: [],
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
      if (sql.startsWith('SELECT tenant_id FROM role_definition')) {
        return { rows: state.roleDefinitions.filter((row) => row.id === params[0] && row.tenant_id).map((row) => ({ tenant_id: row.tenant_id })) };
      }
      if (sql.startsWith('SELECT rd.tenant_id FROM role_definition rd JOIN role_package')) return { rows: [{ tenant_id: 'tenant-a' }] };
      if (sql.startsWith('SELECT * FROM evaluation_runs WHERE release_id=$1')) return { rows: state.evaluationRuns.filter((row) => row.release_id === params[0]).slice(-1) };
      if (sql.startsWith('SELECT * FROM evaluation_runs WHERE artifact_id=$1')) {
        return { rows: state.evaluationRuns
          .filter((row) => row.artifact_id === params[0])
          .sort((left, right) => String(left.finished_at ?? '').localeCompare(String(right.finished_at ?? '')))
          .slice(-1) };
      }
      if (sql.startsWith('SELECT er.* FROM evaluation_runs er')) {
        return { rows: state.evaluationRuns
          .filter((row) => row.artifact_id === params[0] && row.content_digest === params[1] && row.status === 'passed')
          .sort((left, right) => String(right.finished_at ?? '').localeCompare(String(left.finished_at ?? ''))) };
      }
      if (sql.startsWith('SELECT * FROM evaluation_runs WHERE id=$1')) return { rows: state.evaluationRuns.filter((row) => row.id === params[0]) };
      if (sql.startsWith('SELECT asset_version_id, usage_type FROM role_package_assets')) return { rows: state.rolePackageAssets };
      if (sql.startsWith('SELECT asset_version_id, usage_type, resolved_config FROM role_package_assets')) {
        return { rows: state.rolePackageAssets.map((row) => ({ resolved_config: row.resolved_config ?? {}, ...row })) };
      }
      if (sql.includes('av.lifecycle_state') && sql.includes('definition_tenant_id')) {
        const version = state.assetVersions[params[0]];
        return { rows: version ? [{ ...version, lifecycle_state: version.lifecycle_state ?? null, definition_tenant_id: version.definition_tenant_id ?? 'tenant-a' }] : [] };
      }
      if (sql.includes('FROM knowledge_index_build')) {
        return { rows: state.knowledgeIndexBuilds.filter((row) => row.asset_version_id === params[0] && row.status === 'PUBLISHED') };
      }
      // E3-7 #2：结构化资产闭包查询（角色包资产 ⋈ 资产版本 ⋈ 通过的资产评估）。
      // 夹具以 eval_status='passed' 代表「存在通过的资产评估」，据此合成 evaluation_id。
      if (sql.startsWith('SELECT rpa.asset_version_id, rpa.usage_type, av.asset_id')) {
        return {
          rows: state.rolePackageAssets.map((ref) => {
            const av = state.assetVersions[ref.asset_version_id] ?? {};
            return {
              asset_version_id: ref.asset_version_id,
              usage_type: ref.usage_type,
              asset_id: av.asset_id ?? null,
              version: av.version ?? null,
              content_digest: av.content_digest ?? null,
              eval_status: av.eval_status ?? null,
              evaluation_id: av.eval_status === 'passed' ? `aer.${ref.asset_version_id}` : null,
            };
          }),
        };
      }
      if (sql.includes('FROM role_package_assets rpa') && sql.includes("usage_type='tools'")) {
        return { rows: state.rolePackageAssets.filter((row) => row.usage_type === 'tools').map((row) => ({ asset_version_id: row.asset_version_id, schema: state.assetVersions[row.asset_version_id].schema })) };
      }
      // ACX-A-TYPE-SCHEMA.RELEASE-CLOSURE：夹具没有 Schema 绑定 → 采集查询返回空。
      if (sql.includes('tool_runtime_bindings') && sql.includes('role_package_assets')) {
        return { rows: [] };
      }
      if (sql.startsWith('SELECT av.id, av.asset_id, av.version, av.content_digest, av.schema')) {
        const version = state.assetVersions[params[0]];
        const manifestTypeByKind = { skill: 'SKILL', tool: 'TOOL', knowledge: 'KNOWLEDGE', context: 'CONTEXT', ontology: 'ONTOLOGY' };
        return { rows: version ? [{ ...version, asset_type_manifest_type: manifestTypeByKind[version.kind] ?? null }] : [] };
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
          id: params[0], tenant_id: params[1], artifact_id: params[2], content_digest: params[3], dataset_version: params[4],
          gate_version: params[5], runtime_version: params[6], baseline_artifact_id: params[7], evaluation_binding_digest: params[8],
          status: params[9], checks: params[10], release_id: params[11] ?? null, release_content_digest: params[12] ?? null,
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
      // GAPA-R1-03-MANIFEST-LIFECYCLE：路由接真实 evaluateDecision / recordRouteDecision / asset_audit_event。
      // 本夹具只模拟这三张表的必要 SQL，方便 P2-2 用例继续用进程内 release 图。
      if (sql.startsWith('SELECT id, subject, resource, action, data_scope, effect FROM policy')
        || sql.startsWith('SELECT id, effect, data_scope FROM policy')) {
        const subjects = params[0] ?? [];
        const requestResource = String(params[1] ?? '');
        const requestAction = String(params[2] ?? '');
        const scope = params[3];
        const like = (pattern, value) => {
          const escaped = String(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          return new RegExp(`^${escaped.replace(/\\\*/g, '.*')}$`).test(value);
        };
        const rows = state.policies
          .filter((row) => subjects.includes(row.subject)
            && like(row.resource, requestResource)
            && (row.action === '*' || row.action === requestAction)
            && (row.data_scope == null || row.data_scope === '*' || row.data_scope === scope))
          .map((row) => (sql.startsWith('SELECT id, effect, data_scope')
            ? { id: row.id, effect: row.effect, data_scope: row.data_scope }
            : { id: row.id, subject: row.subject, resource: row.resource, action: row.action, data_scope: row.data_scope, effect: row.effect }));
        return { rows };
      }
      if (sql.startsWith('INSERT INTO authorization_decisions')) {
        state.authorizationDecisions.push({
          id: params[0], subject: params[1], resource: params[2], action: params[3], environment: params[4],
          policy_version: params[5], decision: params[6], reason: params[7], tenant_id: params[8],
          subject_kind: params[9], request_id: params[10], policy_digest: params[11], request_hash: params[12],
          resource_digest: params[13], filter_scope: params[14], obligations: params[15],
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.startsWith('SELECT COALESCE(MAX(sequence), 0)::int AS last_sequence')) {
        const chainId = params[0];
        const events = state.auditEvents.filter((row) => row.chain_id === chainId);
        return { rows: [{ last_sequence: events.length, previous_hash: events.at(-1)?.event_hash ?? null }] };
      }
      if (sql.startsWith('INSERT INTO asset_audit_event')) {
        state.auditEvents.push({
          event_id: params[0], schema_version: params[1], chain_id: params[2], sequence: params[3],
          tenant_id: params[4], occurred_at: params[5], actor_type: params[6], actor_id: params[7],
          action: params[8], resource_type: params[9], resource_id: params[10], outcome: params[11],
          safe_reason_code: params[12], request_id: params[13], trace_id: params[14], decision_id: params[15],
          policy_version: params[16], policy_digest: params[17], payload_hash: params[18], execution_id: params[19],
          classification: params[20], prev_event_hash: params[21], event_hash: params[22],
          checkpoint_id: params[23], corrects_event_id: params[24],
        });
        // 与真实 PostgreSQL `INSERT ... RETURNING event_id` 语义一致：插入成功返回新行。
        return { rows: [{ event_id: params[0] }], rowCount: 1 };
      }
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
  db.state.evaluationRuns.push({ id: 'evr.1', artifact_id: 'ba.1', content_digest: fixtureArtifactDigest, release_id: 'rel.1', release_content_digest: fixtureArtifactDigest, dataset_version: 'ds.2026-11', gate_version: 'artifact-technical-gate-v1', runtime_version: '0.2.1', status: 'passed', checks: [], finished_at: new Date().toISOString() });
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
  assert.equal(manifest.schemaVersion, RELEASE_MANIFEST_SCHEMA_VERSION_V2);
  assert.equal(manifest.rolePackageDigest, 'sha256:role-package-1');
  assert.equal(manifest.releaseContentDigest, fixtureArtifactDigest);
  assert.ok(manifest.evaluationDigest && manifest.evaluationRunId === 'evr.1');
  const types = manifest.entries.map((entry) => entry.type);
  assert.deepEqual(types, ['ROLE', 'SKILL', 'TOOL', 'KNOWLEDGE', 'POLICY', 'RUNTIME']);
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
  assert.equal(
    manifestSignatureInput(RELEASE_MANIFEST_SCHEMA_VERSION_V2, 'release-manifest', 'sha256:x', '2026-12-12T00:00:00.000Z'),
    `EAAGP/${RELEASE_MANIFEST_SCHEMA_VERSION_V2}/release-manifest\nsha256:x\n2026-12-12T00:00:00.000Z`,
  );
  assert.throws(
    () => manifestSignatureInput(RELEASE_MANIFEST_SCHEMA_VERSION_V2, 'release-manifest', 'sha256:x'),
    (error) => error.code === 'SIG_SIGNED_AT_INVALID',
  );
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
  // 知识版本正文不再整份写入 Manifest。超限载荷放进会被原样签入 body 的 runtimeRequirements。
  tooLarge.state.rolePackages[0].runtime_requirements = { ...tooLarge.state.rolePackages[0].runtime_requirements, oversized: 'x'.repeat(300 * 1024) };
  await assert.rejects(issueReleaseManifest(tooLarge, { releaseId: 'rel.1', createdBy: 'svc.test' }), (error) => error.status === 422 && error.code === 'MF_TOO_LARGE');
});

test('verifyReleaseManifest fails closed on missing signature or untrusted key (P2-3)', async () => {
  const db = readyRelease();
  const envelope = await issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' });
  const unsigned = { ...envelope.manifest, signature: null };
  assert.throws(() => verifyReleaseManifest(unsigned, []), (error) => error.status === 422 && error.code === 'MF_SIGNATURE_MISSING');
  assert.throws(() => verifyReleaseManifest(envelope.manifest, [{ keyId: 'key.unknown', publicKey: 'unused' }]), (error) => error.status === 401 && error.code === 'MF_KEY_UNTRUSTED');
});

test('v2 ReleaseManifest binds signedAt; replacing it fails verification without changing contentDigest (R4-01)', async () => {
  const db = readyRelease();
  const envelope = await issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' });
  assert.equal(envelope.manifest.schemaVersion, RELEASE_MANIFEST_SCHEMA_VERSION_V2);
  const config = (await import('../src/release-signing.ts')).loadReleaseSigningConfig(process.env);
  const keys = [{ keyId: config.keyId, publicKey: config.publicKey }];
  assert.deepEqual(verifyReleaseManifest(envelope.manifest, keys), { digestBound: true, signatureValid: true });
  const tampered = structuredClone(envelope.manifest);
  tampered.signature = { ...tampered.signature, signedAt: '2020-01-01T00:00:00.000Z' };
  assert.equal(computeManifestContentDigest(tampered), tampered.contentDigest);
  assert.equal(verifyReleaseManifest(tampered, keys).signatureValid, false);
});

test('verifyReleaseManifest rejects a body signingKeyId that differs from signature.keyId (R4-01)', async () => {
  const db = readyRelease();
  const envelope = await issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' });
  const { keyIdForPublicKey, loadReleaseSigningConfig } = await import('../src/release-signing.ts');
  const config = loadReleaseSigningConfig(process.env);
  assert.equal(envelope.manifest.signingKeyId, config.keyId);
  assert.equal(envelope.manifest.signature.keyId, config.keyId);
  assert.deepEqual(
    verifyReleaseManifest(envelope.manifest, [{ keyId: config.keyId, publicKey: config.publicKey }]),
    { digestBound: true, signatureValid: true },
  );

  const other = generateKeyPairSync('ed25519');
  const otherPublicKey = other.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const otherKeyId = keyIdForPublicKey(otherPublicKey);
  const value = edSign(
    null,
    Buffer.from(manifestSignatureInput(envelope.manifest.schemaVersion, 'release-manifest', envelope.manifest.contentDigest, envelope.manifest.signature.signedAt), 'utf8'),
    other.privateKey,
  ).toString('base64url');
  const mismatched = {
    ...envelope.manifest,
    signature: { ...envelope.manifest.signature, keyId: otherKeyId, value },
  };
  const trusted = [
    { keyId: config.keyId, publicKey: config.publicKey },
    { keyId: otherKeyId, publicKey: otherPublicKey },
  ];
  assert.throws(
    () => verifyReleaseManifest(mismatched, trusted),
    (error) => error.status === 422 && error.code === 'MF_SIGNING_KEY_MISMATCH',
  );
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
  assert.equal(evaluation.tenant_id, 'tenant-a');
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
  // GAPA-R1-03-MANIFEST-LIFECYCLE：四个管理路由接真实 PDP 后的最小策略夹具。
  db.state.policies.push(
    { id: 'pol.issue', subject: 'editor', resource: 'release:*', action: 'rbr.manifest.issue', data_scope: null, effect: 'allow' },
    { id: 'pol.read.release', subject: 'editor', resource: 'release:*', action: 'rbr.manifest.read', data_scope: null, effect: 'allow' },
    { id: 'pol.read.manifest', subject: 'editor', resource: 'release-manifest:*', action: 'rbr.manifest.read', data_scope: null, effect: 'allow' },
    { id: 'pol.verify', subject: 'editor', resource: 'release-manifest:*', action: 'rbr.manifest.verify', data_scope: null, effect: 'allow' },
    { id: 'pol.admin.read.release', subject: 'admin', resource: 'release:*', action: 'rbr.manifest.read', data_scope: null, effect: 'allow' },
    { id: 'pol.admin.read.manifest', subject: 'admin', resource: 'release-manifest:*', action: 'rbr.manifest.read', data_scope: null, effect: 'allow' },
    { id: 'pol.deny.viewer', subject: 'viewer', resource: 'release-manifest:*', action: 'rbr.manifest.read', data_scope: null, effect: 'deny' },
  );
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

    // 跨租户写按不可见对象 404 投影，与不存在的 Release 正文一致，不泄露存在性。
    const outsider = await app.inject({ method: 'POST', url: issueUrl, payload: {}, headers: auth({ userId: 'u.outsider', roles: ['editor'], tenantIds: ['tenant-b'] }) });
    const missingIssue = await app.inject({ method: 'POST', url: '/api/v1/releases/rel.missing/release-manifests', payload: {}, headers: auth({ userId: 'u.member', roles: ['editor'], tenantIds: ['tenant-a'] }) });
    assert.equal(outsider.statusCode, 404);
    assert.equal(outsider.json().error.code, 'RELEASE_NOT_FOUND');
    assert.equal(outsider.json().error.code, missingIssue.json().error.code);
    assert.equal(outsider.json().error.message, missingIssue.json().error.message);
    assert.equal(outsider.json().error.decisionId, undefined);

    const member = await app.inject({ method: 'POST', url: issueUrl, payload: {}, headers: auth({ userId: 'u.member', roles: ['editor'], tenantIds: ['tenant-a'] }) });
    assert.equal(member.statusCode, 200);
    const envelope = member.json();
    // P2-1：路由返回信封——签名对象无注入字段，信封 contentDigest 可复算
    assert.equal(envelope.status, 'ACTIVE');
    assert.equal(envelope.manifest.status, undefined);
    assert.equal(envelope.manifest.createdBy, 'u.member');
    assert.equal(computeManifestContentDigest(envelope.manifest), envelope.contentDigest);

    const issueAllow = db.state.auditEvents.find((event) => event.action === 'rbr.manifest.issue' && event.outcome === 'SUCCEEDED');
    assert.ok(issueAllow, 'issue allow must write an audit event');
    assert.match(issueAllow.decision_id, /^dec_/);
    assert.ok(db.state.authorizationDecisions.some((decision) => decision.id === issueAllow.decision_id && decision.decision === 'PERMIT'));

    const manifestUrl = `/api/v1/release-manifests/${envelope.manifest.releaseManifestId}`;
    const crossTenantRead = await app.inject({ method: 'GET', url: manifestUrl, headers: auth({ userId: 'u.outsider', roles: ['editor'], tenantIds: ['tenant-b'] }) });
    assert.equal(crossTenantRead.statusCode, 404);
    assert.equal(crossTenantRead.json().error.code, 'RELEASE_MANIFEST_NOT_FOUND');
    assert.equal(crossTenantRead.json().error.decisionId, undefined);
    const nodeRead = await app.inject({ method: 'GET', url: manifestUrl, headers: auth({ nodeId: 'node.1', tenantId: 'tenant-a' }) });
    assert.equal(nodeRead.statusCode, 403);
    // item 62 ③ / T1：admin 角色不替代显式租户 membership。空 tenantIds 的平台 admin 与
    // 非 admin 空租户、跨租户一样按不可见对象 404 投影，不返回 decisionId、不泄露清单。
    const adminRead = await app.inject({ method: 'GET', url: manifestUrl, headers: auth({ userId: 'u.admin', roles: ['admin'], tenantIds: [] }) });
    assert.equal(adminRead.statusCode, 404);
    assert.equal(adminRead.json().error.code, 'RELEASE_MANIFEST_NOT_FOUND');
    assert.equal(adminRead.json().error.decisionId, undefined);
    assert.equal(adminRead.json().error.message, crossTenantRead.json().error.message);
    // 显式 tenant-a membership 的 admin 保持其租户内能力（admin allow 策略可命中）。
    const adminMemberRead = await app.inject({ method: 'GET', url: manifestUrl, headers: auth({ userId: 'u.admin.a', roles: ['admin'], tenantIds: ['tenant-a'] }) });
    assert.equal(adminMemberRead.statusCode, 200);
    assert.equal(adminMemberRead.json().contentDigest, envelope.contentDigest);
    // 只属于其他租户的 admin 不能跨租户读。
    const adminOtherRead = await app.inject({ method: 'GET', url: manifestUrl, headers: auth({ userId: 'u.admin.b', roles: ['admin'], tenantIds: ['tenant-b'] }) });
    assert.equal(adminOtherRead.statusCode, 404);
    assert.equal(adminOtherRead.json().error.code, 'RELEASE_MANIFEST_NOT_FOUND');
    assert.equal(adminOtherRead.json().error.decisionId, undefined);
    // 非 admin 的空 tenantIds 仍按不可见对象 404，与跨租户同形。
    const emptyTenantRead = await app.inject({ method: 'GET', url: manifestUrl, headers: auth({ userId: 'u.empty', roles: ['editor'], tenantIds: [] }) });
    assert.equal(emptyTenantRead.statusCode, 404);
    assert.equal(emptyTenantRead.json().error.code, 'RELEASE_MANIFEST_NOT_FOUND');
    assert.equal(emptyTenantRead.json().error.decisionId, undefined);
    assert.equal(emptyTenantRead.json().error.message, crossTenantRead.json().error.message);

    const nodeVerify = await app.inject({ method: 'POST', url: `${manifestUrl}/verify`, payload: {}, headers: auth({ nodeId: 'node.1', tenantId: 'tenant-a' }) });
    assert.equal(nodeVerify.statusCode, 403);
    const memberVerify = await app.inject({ method: 'POST', url: `${manifestUrl}/verify`, payload: {}, headers: auth({ userId: 'u.member', roles: ['editor'], tenantIds: ['tenant-a'] }) });
    assert.equal(memberVerify.statusCode, 200);
    assert.deepEqual(memberVerify.json(), { manifestId: envelope.manifest.releaseManifestId, status: 'ACTIVE', digestBound: true, signatureValid: true });

    // 同租户显式 DENY：403 带真实 Decision，审计 decision_id 与 authorization_decisions 配对。
    const viewerDenied = await app.inject({ method: 'GET', url: manifestUrl, headers: auth({ userId: 'u.viewer', roles: ['viewer'], tenantIds: ['tenant-a'] }) });
    assert.equal(viewerDenied.statusCode, 403);
    assert.equal(viewerDenied.json().error.code, 'ACTION_DENIED');
    assert.match(viewerDenied.json().error.decisionId, /^dec_/);
    const viewerDecision = db.state.authorizationDecisions.find((decision) => decision.id === viewerDenied.json().error.decisionId);
    assert.equal(viewerDecision?.decision, 'DENY');
    assert.ok(db.state.auditEvents.some((event) => event.resource_id === envelope.manifest.releaseManifestId
      && event.outcome === 'DENY' && event.decision_id === viewerDenied.json().error.decisionId));

    const nodeEval = await app.inject({ method: 'GET', url: '/api/v1/releases/rel.1/evaluation', headers: auth({ nodeId: 'node.1', tenantId: 'tenant-a' }) });
    assert.equal(nodeEval.statusCode, 403);
    const memberEval = await app.inject({ method: 'GET', url: '/api/v1/releases/rel.1/evaluation', headers: auth({ userId: 'u.member', roles: ['editor'], tenantIds: ['tenant-a'] }) });
    assert.equal(memberEval.statusCode, 200);
    assert.equal(memberEval.json().binding, 'bound');
    // 既有 Release 管理守卫同样要求显式 membership（item 62 ③ T1）：admin 角色不替代 membership。
    const adminEvalNone = await app.inject({ method: 'GET', url: '/api/v1/releases/rel.1/evaluation', headers: auth({ userId: 'u.admin', roles: ['admin'], tenantIds: [] }) });
    assert.equal(adminEvalNone.statusCode, 403);
    assert.equal(adminEvalNone.json().error.code, 'TENANT_FORBIDDEN');
    const adminEvalOther = await app.inject({ method: 'GET', url: '/api/v1/releases/rel.1/evaluation', headers: auth({ userId: 'u.admin.b', roles: ['admin'], tenantIds: ['tenant-b'] }) });
    assert.equal(adminEvalOther.statusCode, 403);
    assert.equal(adminEvalOther.json().error.code, 'TENANT_FORBIDDEN');
    const adminEvalMember = await app.inject({ method: 'GET', url: '/api/v1/releases/rel.1/evaluation', headers: auth({ userId: 'u.admin.a', roles: ['admin'], tenantIds: ['tenant-a'] }) });
    assert.equal(adminEvalMember.statusCode, 200);
    assert.equal(adminEvalMember.json().binding, 'bound');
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

// ==================== TC-P1-IMPL-RBR-03：evaluationBindingDigest / applicability（EAAGP-002 S2） ====================
// 依据：002/architecture-design-package.md:185-187、:231；tc-d3-arc-02-v21-diff-2026-11-13.md:15、:67；
// QA-RBR00 N1（只读标签）、N6（PG 负向覆盖）、ARC-03 过渡期缺口（审批后同绑定补跑失败须重新挡住签发）。

test('RBR-03: evaluationBindingDigest covers artifact/dataset/gate/runtime/baseline, not time or result', () => {
  const base = { artifactId: 'ba.1', contentDigest: 'sha256:art', datasetVersion: 'ds.1', gateVersion: 'gate.1', runtimeVersion: '0.2.1', baselineArtifactId: null };
  const digest = computeEvaluationBindingDigest(base);
  assert.match(digest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(computeEvaluationBindingDigest({ ...base }), digest, 'canonical: same binding has the same digest');
  for (const [key, value] of Object.entries({ artifactId: 'ba.2', contentDigest: 'sha256:other', datasetVersion: 'ds.2', gateVersion: 'gate.2', runtimeVersion: '0.2.2', baselineArtifactId: 'ba.base' })) {
    assert.notEqual(computeEvaluationBindingDigest({ ...base, [key]: value }), digest, `${key} must change the binding digest`);
  }
  // 执行时间和结果不参与绑定（002：digest 不覆盖执行时间和结果）
  assert.equal(computeEvaluationBindingDigest({ ...base, status: 'failed', checks: [{ key: 'x', passed: false }], finished_at: '2026-01-01T00:00:00Z' }), digest);
});

test('RBR-03: legacy rows without a stored digest are recomputed without rewriting history', () => {
  const legacy = { id: 'evr.legacy', artifact_id: 'ba.1', content_digest: 'sha256:art', dataset_version: 'ds.1', gate_version: 'gate.1', runtime_version: '0.2.1', baseline_artifact_id: null, status: 'passed' };
  const digest = evaluationBindingDigestForRun(legacy);
  assert.equal(digest, computeEvaluationBindingDigest({ artifactId: 'ba.1', contentDigest: 'sha256:art', datasetVersion: 'ds.1', gateVersion: 'gate.1', runtimeVersion: '0.2.1', baselineArtifactId: null }));
  assert.equal(legacy.evaluation_binding_digest, undefined, 'read-side migration must not mutate the historical run');
  assert.equal(evaluationBindingDigestForRun({ id: 'evr.incomplete' }), null);
  assert.deepEqual(evaluateEvaluationApplicability({ id: 'evr.incomplete' }, null, null), { applicability: 'UNRESOLVED', staleReasons: ['BINDING_INCOMPLETE'] });
  // 存库 digest 不可变，优先于回算
  const stored = { ...legacy, evaluation_binding_digest: 'sha256:' + 'a'.repeat(64) };
  assert.equal(evaluationBindingDigestForRun(stored), stored.evaluation_binding_digest);
});

test('RBR-03: evaluation creation persists the binding digest and runtime version', async () => {
  const db = readyRelease();
  const created = await runArtifactEvaluation(db, { body: { artifactId: 'ba.1', datasetVersion: 'ds.2026-11', releaseId: 'rel.1', id: 'evr.bind' } }, fakeReply());
  const expected = computeEvaluationBindingDigest({ artifactId: 'ba.1', contentDigest: fixtureArtifactDigest, datasetVersion: 'ds.2026-11', gateVersion: 'artifact-technical-gate-v1', runtimeVersion: '0.2.1', baselineArtifactId: null });
  assert.equal(created.runtime_version, '0.2.1');
  assert.equal(created.evaluation_binding_digest, expected);
  assert.equal(created.applicability, 'CURRENT');
  // 固定 pin 仍是审批时固定的 evr.1；补跑只作记录
  assert.equal(db.state.releases[0].evaluation_run_id, 'evr.1');
  const binding = await loadBoundEvaluation(db, db.state.releases[0]);
  assert.equal(binding.applicability, 'CURRENT');
  assert.deepEqual(binding.staleReasons, []);
  assert.equal(binding.bindingDigest, evaluationBindingDigestForRun(db.state.evaluationRuns[0]));
});

test('RBR-03: a newer failed evaluation with the same binding re-blocks issuance (ARC-03 transition gap)', async () => {
  const db = readyRelease();
  // 让补跑的技术检查失败（明文私钥），但不改变 binding 输入
  db.state.artifacts[0].dependency_manifest = { patch: [], leaked: '-----BEGIN PRIVATE KEY-----' };
  const rerun = await runArtifactEvaluation(db, { body: { artifactId: 'ba.1', datasetVersion: 'ds.2026-11', releaseId: 'rel.1', id: 'evr.failed' } }, fakeReply());
  assert.equal(rerun.status, 'failed');
  assert.equal(rerun.evaluation_binding_digest, evaluationBindingDigestForRun(db.state.evaluationRuns[0]), 'failed rerun keeps the same binding');
  const binding = await loadBoundEvaluation(db, db.state.releases[0]);
  assert.equal(binding.applicability, 'STALE');
  assert.deepEqual(binding.staleReasons, ['NEWER_FAILED_EVALUATION']);
  assert.equal(binding.bound, false);
  assert.equal(db.state.releases[0].evaluation_run_id, 'evr.1', 'a failed rerun must not replace the approved pin');
  await assert.rejects(issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' }), (error) => error.status === 409 && error.code === 'EVALUATION_STALE');
});

test('RBR-03: changed dataset/gate/runtime binding marks the pinned evaluation STALE (BINDING_CHANGED)', async () => {
  const db = readyRelease();
  await runArtifactEvaluation(db, { body: { artifactId: 'ba.1', datasetVersion: 'ds.2027-01', releaseId: 'rel.1', id: 'evr.newbinding' } }, fakeReply());
  const binding = await loadBoundEvaluation(db, db.state.releases[0]);
  assert.equal(binding.applicability, 'STALE');
  assert.deepEqual(binding.staleReasons, ['BINDING_CHANGED']);
  await assert.rejects(issueReleaseManifest(db, { releaseId: 'rel.1', createdBy: 'svc.test' }), (error) => error.status === 409 && error.code === 'EVALUATION_STALE');
});

test('RBR-03: evaluation endpoint labels binding problems as stale and gate failures as failed (QA-RBR00 N1)', async () => {
  const mismatch = readyRelease();
  mismatch.state.evaluationRuns[0].artifact_id = 'ba.99';
  const mismatchApp = Fastify();
  registerAssetProduction(mismatchApp, mismatch);
  try {
    const staleResponse = await mismatchApp.inject({ method: 'GET', url: '/api/v1/releases/rel.1/evaluation' });
    assert.equal(staleResponse.statusCode, 200);
    const staleBody = staleResponse.json();
    assert.equal(staleBody.binding, 'stale', 'artifact mismatch is a stale binding, not a failed gate');
    assert.equal(staleBody.applicability, 'STALE');
    assert.ok(staleBody.staleReasons.includes('ARTIFACT_MISMATCH'));
    assert.equal(staleBody.evaluationBindingDigest, evaluationBindingDigestForRun(mismatch.state.evaluationRuns[0]));
  } finally { await mismatchApp.close(); }

  const failed = readyRelease();
  failed.state.evaluationRuns[0].status = 'failed';
  const failedApp = Fastify();
  registerAssetProduction(failedApp, failed);
  try {
    const failedBody = (await failedApp.inject({ method: 'GET', url: '/api/v1/releases/rel.1/evaluation' })).json();
    assert.equal(failedBody.binding, 'failed', 'gate failure with a current binding stays failed');
    assert.equal(failedBody.applicability, 'CURRENT');
  } finally { await failedApp.close(); }
});

test('RBR-03: approval pin selection skips superseded evidence and fails closed (pin 选择)', async () => {
  const current = { id: 'evr.1', artifact_id: 'ba.1', content_digest: 'sha256:art', dataset_version: 'ds.1', gate_version: 'gate.1', runtime_version: '0.2.1', status: 'passed', finished_at: '2026-11-14T01:00:00Z' };
  const failedLater = { ...current, id: 'evr.2', status: 'failed', finished_at: '2026-11-14T02:00:00Z' };
  const changedBinding = { ...current, id: 'evr.3', dataset_version: 'ds.2', finished_at: '2026-11-14T03:00:00Z' };
  const dbWith = (runs) => ({
    async query(sql) {
      if (sql.startsWith('SELECT er.* FROM evaluation_runs er')) return { rows: runs.filter((run) => run.status === 'passed') };
      if (sql.startsWith('SELECT * FROM evaluation_runs WHERE artifact_id=$1')) {
        return { rows: runs.slice().sort((left, right) => left.finished_at.localeCompare(right.finished_at)).slice(-1) };
      }
      throw new Error(`unhandled sql: ${sql}`);
    },
  });
  // 最新的一条通过评估就是当前证据，审批固定它
  assert.equal(await assertArtifactApprovedEvaluation(dbWith([current]), 'ba.1', 'sha256:art'), 'evr.1');
  // 新 dataset/gate/runtime 的最新通过评估优先于旧评估
  assert.equal(await assertArtifactApprovedEvaluation(dbWith([current, changedBinding]), 'ba.1', 'sha256:art'), 'evr.3');
  // ARC-03：最新一条同绑定补跑失败，旧通过评估已经过期，审批 fail-closed
  await assert.rejects(assertArtifactApprovedEvaluation(dbWith([current, failedLater]), 'ba.1', 'sha256:art'), (error) => error.status === 409 && error.code === 'EVALUATION_STALE');
  // 最新一条换了绑定且失败：旧通过评估不再适用，且没有可固定的新证据
  await assert.rejects(assertArtifactApprovedEvaluation(dbWith([current, { ...changedBinding, status: 'failed' }]), 'ba.1', 'sha256:art'), (error) => error.status === 409 && error.code === 'EVALUATION_STALE');
  await assert.rejects(assertArtifactApprovedEvaluation(dbWith([]), 'ba.1', 'sha256:art'), (error) => error.status === 409 && error.code === 'ARTIFACT_EVALUATION_REQUIRED');
});

test('artifact evaluation writes role_definition tenant_id without releaseId (not default)', async () => {
  const db = readyRelease();
  const evaluation = await runArtifactEvaluation(db, { body: { artifactId: 'ba.1', datasetVersion: 'ds.2026-11', id: 'evr.tenant-a' } }, fakeReply());
  assert.equal(evaluation.tenant_id, 'tenant-a');
  assert.notEqual(evaluation.tenant_id, 'default');
  const stored = db.state.evaluationRuns.find((row) => row.id === 'evr.tenant-a');
  assert.ok(stored);
  assert.equal(stored.tenant_id, 'tenant-a');
  assert.equal(stored.release_id, null);
});

test('artifact evaluation fails closed when role_definition tenant_id is missing', async () => {
  const db = readyRelease();
  db.state.roleDefinitions = [];
  const rejected = await runArtifactEvaluation(db, { body: { artifactId: 'ba.1', datasetVersion: 'ds.2026-11', id: 'evr.no-tenant' } }, fakeReply());
  assert.equal(rejected.error.code, 'ROLE_TENANT_UNRESOLVED');
  assert.equal(db.state.evaluationRuns.some((row) => row.id === 'evr.no-tenant'), false);
});
