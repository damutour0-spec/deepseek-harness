// E3-7 seed：在 tenant-a 上把已存在的角色包/产物接成可交付链路
//   role.e37.quality@1.0.0（含 skill.e37.01 资产闭包）
//     → package_release（APPROVED + 绑定通过的评估 + 签名）
//     → release_manifest（真实 issueReleaseManifest，entries 由 collectManifestEntries 生成，含 SKILL/ARTIFACT）
//     → market_grant（pinned 到该 release，capabilities 与 manifest 一致）
// 不手写 entries、不改任何契约；全部走治理面自身函数。
import pg from 'pg';
import { assertArtifactApprovedEvaluation, issueReleaseManifest } from '/app/dist/asset-production.js';
import { digestContent } from '/app/dist/compiler.js';
import { signPackageRelease } from '/app/dist/release-signing.js';

const TENANT = 'tenant-a';
const PKG = 'role.e37.quality@1.0.0';
const REL = 'rel.e3.7.001';
const GRANT = 'grant.e3.7.001';
const POS = 'pos.e37.quality';
const D = (v) => digestContent(v);

const client = new pg.Client(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {});
// 治理面函数按 Db 形状（仅 query）调用；避免它们对已连接的裸 Client 再取连接。
const db = { query: (text, params) => client.query(text, params) };

await client.connect();
try {
  const art = (await client.query(
    'SELECT * FROM build_artifact WHERE role_package_id=$1 ORDER BY created_at DESC LIMIT 1', [PKG],
  )).rows[0];
  if (!art) throw new Error(`no build_artifact for ${PKG}`);
  const pkg = (await client.query('SELECT * FROM role_package WHERE id=$1', [PKG])).rows[0];
  if (!pkg) throw new Error(`role_package not found: ${PKG}`);
  const role = (await client.query('SELECT * FROM role_definition WHERE id=$1', [pkg.role_id])).rows[0];
  if (!role) throw new Error(`role_definition not found: ${pkg.role_id}`);
  console.log(`ARTIFACT=${art.id} DIGEST=${art.content_digest} ROLE=${pkg.role_id} TENANT=${role.tenant_id}`);
  if (role.tenant_id !== TENANT) throw new Error(`role tenant ${role.tenant_id} != ${TENANT}`);

  // ReleaseManifest 的 POLICY 条目 version 取 role_package.policies.policyVersion；
  // 缺失会触发 E-01 的 MF_INVALID_ENTRY(entries[n].version is required)，故补齐为夹具默认值。
  if (!pkg.policies || !pkg.policies.policyVersion) {
    await client.query(
      `UPDATE role_package SET policies = COALESCE(policies,'{}'::jsonb) || '{"policyVersion":"pol.v1"}'::jsonb WHERE id=$1`,
      [PKG],
    );
    pkg.policies = { ...(pkg.policies ?? {}), policyVersion: 'pol.v1' };
    console.log('POLICY_VERSION_SET=pol.v1');
  }

  // 1) Release：先落可审批记录，再绑定通过的评估并签名置 APPROVED
  await client.query(
    `INSERT INTO package_release (id, artifact_id, content_digest, status)
     VALUES ($1,$2,$3,'PENDING_APPROVAL')
     ON CONFLICT (id) DO UPDATE SET artifact_id=EXCLUDED.artifact_id, content_digest=EXCLUDED.content_digest, status='PENDING_APPROVAL'`,
    [REL, art.id, art.content_digest],
  );
  const evaluationRunId = await assertArtifactApprovedEvaluation(db, art.id, art.content_digest);
  const signed = signPackageRelease({ id: REL, artifact_id: art.id, content_digest: art.content_digest });
  await client.query(
    `UPDATE package_release
        SET status='APPROVED', approved_by='seed.e3-7', approved_at=now(), signed_at=now(),
            signature=$2, signature_algorithm=$3, signature_key_id=$4, evaluation_run_id=$5
      WHERE id=$1`,
    [REL, signed.signature, signed.algorithm, signed.keyId, evaluationRunId],
  );
  console.log(`EVALUATION_RUN=${evaluationRunId} SIGNING_KEY=${signed.keyId}`);

  // 2) ReleaseManifest：真实签发（entries 由 collectManifestEntries 生成，SKILL 条目为 delivery=ARTIFACT）
  const envelope = await issueReleaseManifest(db, { releaseId: REL, createdBy: 'seed.e3-7' });
  const manifest = envelope.manifest;
  const skillEntries = (manifest.entries ?? []).filter((entry) => entry.type === 'SKILL');
  console.log(`RELEASE_MANIFEST=${manifest.releaseManifestId} DIGEST=${envelope.contentDigest} ENTRIES=${manifest.entries.length} SKILLS=${skillEntries.length}`);
  if (!skillEntries.length) throw new Error('release manifest has no SKILL entry: role_package_assets 闭包为空？');
  for (const entry of skillEntries) {
    console.log(`SKILL_ENTRY ref=${entry.ref} version=${entry.version} delivery=${entry.delivery} digest=${entry.digest} assetVersionId=${entry.assetVersionId ?? '(none)'}`);
  }

  // 3) Grant：capabilities 必须与 manifest 声明一致（否则 E-01 报 SM_CAPABILITY_ESCALATION）
  const caps = {
    skills: skillEntries.map((entry) => ({ skillId: entry.ref, version: entry.version, contentDigest: entry.digest })),
    tools: [],
    contexts: [],
    dataScopes: ['QMS-READ'],
  };
  await client.query(
    `INSERT INTO market_org_position_projection (position_id,tenant_id,status,display_name,position_version,position_digest,source)
     VALUES ($1,$2,'ACTIVE','质量异常分析岗','v1',$3,'SEC')
     ON CONFLICT (position_id) DO UPDATE SET status='ACTIVE', tenant_id=EXCLUDED.tenant_id`,
    [POS, TENANT, D('pos.e37')],
  );
  await client.query(
    `INSERT INTO market_grant
       (grant_id,tenant_id,status,subject_type,subject_json,subject_digest,listing_id,listing_status_at_grant,
        revision_no,revision_digest,role_package_id,package_digest,release_id,release_content_digest,
        allowed_capabilities,capability_digest,environment_constraints,expires_at,revocation_epoch,
        approval_id,approval_payload_hash,requested_by,purpose,idempotency_key,create_request_digest,revision)
     VALUES ($1,$2,'ACTIVE','ORG_POSITION',$3,$4,'lst_e3_7_001','PUBLISHED','lrev_001',$5,$6,$7,$8,$9,$10,$11,$12,NULL,1,'apv.e3.7',$13,$14,'E3-7 联动验证 Grant','grant-e3-7-1',$15,1)
     ON CONFLICT (grant_id) DO UPDATE SET status='ACTIVE', expires_at=NULL, revoked_at=NULL, revoked_by=NULL, revoke_reason=NULL,
        release_id=EXCLUDED.release_id, release_content_digest=EXCLUDED.release_content_digest,
        role_package_id=EXCLUDED.role_package_id, package_digest=EXCLUDED.package_digest,
        allowed_capabilities=EXCLUDED.allowed_capabilities, capability_digest=EXCLUDED.capability_digest`,
    [GRANT, TENANT, JSON.stringify({ type: 'ORG_POSITION', orgPositionIds: [POS] }), D('subj.e37'),
      D('lrev.e37'), pkg.id, pkg.content_digest ?? D('pkg'), REL, art.content_digest,
      JSON.stringify(caps), D('caps.e37'),
      JSON.stringify({ fleetTags: ['plant'], allowedExecutionModes: ['GATEWAY', 'CONNECTOR'], resources: [] }),
      D('apv.payload.e37'), JSON.stringify({ userId: '00002018', orgPositionIds: [POS] }), D('req.e37')],
  );

  console.log('SEED_E3_7_OK');
  console.log('GRANT=' + GRANT);
  console.log('RELEASE=' + REL);
  console.log('MANIFEST_DIGEST=' + envelope.contentDigest);
} catch (error) {
  console.error('SEED_E3_7_FAILED:', error?.message ?? JSON.stringify(error), error?.code ?? '', error?.detail ?? '');
  process.exitCode = 1;
} finally {
  await client.end();
}
