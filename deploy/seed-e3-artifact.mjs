// E3 真实产物 seed：用 governance 自己的 compileDshPackage 生成真实 bundle，
// 写入 build_artifact / package_release，并建立 runtime assignment 驱动节点部署激活。
import pg from 'pg';
import { compileDshPackage, digestContent } from '/app/dist/compiler.js';
import { assertE3_7ArtifactOnlyPatch, buildE3_7ArtifactOnlyPatch } from './e3-7-preset.mjs';

const REL = 'rel.e3.001';
const ART = 'art.001';
const RPKG = 'rpkg.001';
const RI = 'dsh.win.1';
const ROLE = 'role.quality-analysis';
const COMPILER = 'dsh-compiler-0.3.0';
const RUNTIME = '0.2.2-rc.1';

const client = new pg.Client();
await client.connect();
try {
  const { rows: pkgRows } = await client.query(
    'SELECT id, role_id, assets, policies FROM role_package WHERE id=$1', [RPKG],
  );
  const pkg = pkgRows[0];
  if (!pkg) throw new Error(`role_package not found: ${RPKG}`);

  const rolePackage = {
    role_id: pkg.role_id,
    assets: pkg.assets ?? {},
    policies: pkg.policies ?? {},
  };

  // 真实编译：产出 patch（含 @mfg/permission-pep + preset + sdk-preset-binding）。
  // E3-7 单一来源：收紧为专用 preset，只保留 permission-pep，移除远程 skill-registry；
  // ARTIFACT 装载由节点 session-loader 按 SessionManifest digest 完成。
  const compiled = compileDshPackage(rolePackage, COMPILER, RUNTIME, {});
  if (!Array.isArray(compiled.patch) || !compiled.patch.length) throw new Error('compileDshPackage returned empty patch');
  const patch = buildE3_7ArtifactOnlyPatch(compiled.patch);
  const e3_7 = assertE3_7ArtifactOnlyPatch(patch);
  // patch 已改变，digest 必须用治理面同一 canonical 算法按新 patch 复算。
  const out = {
    ...compiled,
    patch,
    contentDigest: digestContent({
      patch,
      profileBundleRefs: compiled.profileBundleRefs,
      compilerVersion: COMPILER,
      runtimeVersion: RUNTIME,
    }),
  };

  await client.query('BEGIN');

  await client.query(
    `UPDATE build_artifact
        SET compiler_version=$2, profile_bundle_refs=$3, dependency_manifest=$4, content_digest=$5
      WHERE id=$1`,
    [ART, COMPILER, JSON.stringify(out.profileBundleRefs), JSON.stringify({ patch: out.patch }), out.contentDigest],
  );

  await client.query(
    `UPDATE package_release SET content_digest=$2, status='APPROVED' WHERE id=$1`,
    [REL, out.contentDigest],
  );

  const existing = await client.query(
    'SELECT id FROM runtime_assignments WHERE runtime_instance_id=$1 AND role_id=$2', [RI, ROLE],
  );
  if (existing.rows[0]) {
    await client.query(
      `UPDATE runtime_assignments
          SET desired_release_id=$3, accept_new_tasks=true, state='ASSIGNED',
              revision=revision+1, updated_at=now()
        WHERE id=$1 AND runtime_instance_id=$2`,
      [existing.rows[0].id, RI, REL],
    );
    console.log('ASSIGNMENT_UPDATED=' + existing.rows[0].id);
  } else {
    await client.query(
      `INSERT INTO runtime_assignments
         (id, runtime_instance_id, role_id, desired_release_id, state, accept_new_tasks, quota, revision)
       VALUES ($1,$2,$3,$4,'ASSIGNED',true,'{}'::jsonb,1)`,
      ['asg.e3.001', RI, ROLE, REL],
    );
    console.log('ASSIGNMENT_CREATED=asg.e3.001');
  }

  await client.query('COMMIT');
  console.log('ARTIFACT_DIGEST=' + out.contentDigest);
  console.log('PATCH_ENTRIES=' + out.patch.length);
  console.log('E3_7_PRESET_ID=' + e3_7.presetId);
  console.log('E3_7_PRESET_PLUGINS=' + JSON.stringify(e3_7.plugins));
  console.log('PROFILE_BUNDLE_REFS=' + JSON.stringify(out.profileBundleRefs));
} catch (error) {
  try { await client.query('ROLLBACK'); } catch {}
  console.error('SEED_ARTIFACT_FAILED:', error?.message ?? JSON.stringify(error));
  process.exitCode = 1;
} finally {
  await client.end();
}
