// GAPC-P0-06 隔离回归夹具（脚本/冒烟用，**仅测试**，不是生产 Grant 签发路径）。
//
// 为已经通过真实 API 建好的 RolePackage → BuildArtifact → PackageRelease 链补一个可被
// Assignment 新写入路径 T0 校验的权威 `market_grant` 行：
//   - 只用于隔离测试库（DATABASE_URL），不连接生产/共享库；
//   - 若 RolePackage 尚未钉住 A Release 闭包，则补一份指向隔离库内合成 A Release 的
//     `dependency_manifest`（不改 content_digest；仅让 P0-02/P0-01 回读闭包可执行）；
//   - Grant 行只写隔离库 `market_grant`，不冒充真实四眼审批/签名/生产签发。
import { createHash, randomUUID } from 'node:crypto';
import { Client } from 'pg';

function canonicalJson(value) {
  const normalize = (input) => {
    if (Array.isArray(input)) return input.map((item) => (item === undefined ? null : normalize(item)));
    if (input && typeof input === 'object') {
      return Object.fromEntries(
        Object.keys(input).sort().flatMap((key) => (input[key] === undefined ? [] : [[key, normalize(input[key])]])),
      );
    }
    return input;
  };
  return JSON.stringify(normalize(value)) ?? 'null';
}

function digestContent(payload) {
  return 'sha256:' + createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

const FIXTURE_DIGEST = `sha256:${'6'.repeat(64)}`;

async function ensurePinnedFixtureClosure(client, release) {
  const suffix = String(release.id).replace(/[^A-Za-z0-9._:-]/g, '_').slice(0, 70);
  const assetId = `asset.p006.fixture.${suffix}`;
  const assetVersionId = `assetv_p006_fixture_${suffix}`;
  await client.query(
    `INSERT INTO asset_definition (id, kind, name, owner, tenant_id, status, canonical_kind, asset_type_code)
     VALUES ($1,'Skill','P0-06 fixture closure',$2,$3,'active','skill','skill')
     ON CONFLICT (id) DO NOTHING`,
    [assetId, 'fixture', release.tenant_id],
  );
  await client.query(
    `INSERT INTO asset_version
       (id, asset_id, version, content_digest, compiled_digest, schema, deps, acl, eval_status, created_by, status, lifecycle_state, approval_id, asset_type_code)
     VALUES ($1,$2,'1.0.0',$3,$3,'{}','[]','{}','passed','fixture','ACTIVE','PUBLISHED','apr.p006.fixture','skill')
     ON CONFLICT (id) DO NOTHING`,
    [assetVersionId, assetId, FIXTURE_DIGEST],
  );
  await client.query(
    `INSERT INTO ontology_spec
       (asset_version_id, tenant_id, schema_version, compiler_version, source_digest, compiled_digest, content_digest, compiled_json, dependency_closure, tool_refs)
     VALUES ($1,$2,'eaagp.ontology/v1','ontology-compiler/0.1.0',$3,$4,$4,'{"toolRefs":[]}'::jsonb,'{}'::jsonb,'[]'::jsonb)
     ON CONFLICT (asset_version_id) DO NOTHING`,
    [assetVersionId, release.tenant_id, digestContent({ fixture: assetVersionId }), FIXTURE_DIGEST],
  );
  const manifest = {
    schemaVersion: 'eaagp.role-package-authority/v1',
    entries: [{
      usageType: 'skills',
      releaseId: assetVersionId,
      assetId,
      version: '1.0.0',
      digest: FIXTURE_DIGEST,
      freezeStatus: 'PUBLISHED',
    }],
    ontologyClosure: [{
      releaseId: assetVersionId,
      assetId,
      version: '1.0.0',
      digest: FIXTURE_DIGEST,
      dependencyClosure: {},
    }],
  };
  await client.query('UPDATE role_package SET dependency_manifest=$2::jsonb WHERE id=$1', [release.role_package_id, JSON.stringify(manifest)]);
}

/**
 * 插入一条 ACTIVE `market_grant`（隔离库夹具）并返回 grantId。
 * options: { tenantId, releaseId, grantId?, positions?, allowedCapabilities?, expiresAt?, effectiveAt?, revision?, revocationEpoch?, status? }
 */
export async function seedAssignmentGrantFixture(options = {}) {
  const connectionString = options.databaseUrl ?? process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required to seed the P0-06 Assignment Grant fixture');
  if (!options.releaseId) throw new Error('seedAssignmentGrantFixture requires releaseId');
  const client = new Client({ connectionString });
  await client.connect();
  try {
    const release = (await client.query(
      `SELECT pr.id, pr.status, pr.content_digest, pr.artifact_id,
              ba.role_package_id, ba.content_digest AS artifact_digest,
              rp.role_id, rp.content_digest AS role_package_digest, rp.dependency_manifest,
              rd.tenant_id
         FROM package_release pr
         JOIN build_artifact ba ON ba.id = pr.artifact_id
         JOIN role_package rp ON rp.id = ba.role_package_id
         JOIN role_definition rd ON rd.id = rp.role_id
        WHERE pr.id = $1`,
      [options.releaseId],
    )).rows[0];
    if (!release) throw new Error(`seedAssignmentGrantFixture: package release ${options.releaseId} not found`);
    const tenantId = options.tenantId ?? release.tenant_id ?? 'default';
    if (release.tenant_id && release.tenant_id !== tenantId) {
      throw new Error(`seedAssignmentGrantFixture: release tenant ${release.tenant_id} does not match ${tenantId}`);
    }
    if (!release.content_digest) throw new Error('seedAssignmentGrantFixture: release has no content_digest');
    if (!options.skipManifestFixture && !release.dependency_manifest) {
      await ensurePinnedFixtureClosure(client, { ...release, tenant_id: tenantId });
    }
    const grantId = options.grantId ?? `agr.p006.${Date.now().toString(36)}${randomUUID().replace(/-/g, '').slice(0, 8)}`;
    const positions = Array.isArray(options.positions) && options.positions.length
      ? [...new Set(options.positions.map((item) => String(item).trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'en'))
      : ['pos.p006.fixture'];
    const allowedCapabilities = options.allowedCapabilities ?? { skills: [], tools: [], contexts: [], dataScopes: [] };
    const canonicalCapabilities = {
      skills: (allowedCapabilities.skills ?? []).map((item) => (typeof item === 'string' ? { skillId: item.split('@')[0], version: item.split('@')[1] ?? '1.0.0', contentDigest: null } : item)),
      tools: (allowedCapabilities.tools ?? []).map((item) => (typeof item === 'string' ? { toolId: item.split('@')[0], version: item.split('@')[1] ?? '1.0.0', schemaDigest: null, executionMode: null } : item)),
      contexts: (allowedCapabilities.contexts ?? []).map((item) => (typeof item === 'string' ? { contextRef: item.split('@')[0], version: item.split('@')[1] ?? '1.0.0' } : item)),
      dataScopes: [...new Set(allowedCapabilities.dataScopes ?? [])].sort((a, b) => a.localeCompare(b, 'en')),
    };
    if (Array.isArray(allowedCapabilities.knowledge) && allowedCapabilities.knowledge.length) {
      canonicalCapabilities.knowledge = allowedCapabilities.knowledge;
    }
    const capabilityDigest = digestContent(canonicalCapabilities);
    const now = Date.now();
    const effectiveAt = new Date(options.effectiveAt ?? now - 3600_000).toISOString();
    const expiresAt = options.expiresAt === undefined ? new Date(now + 86_400_000).toISOString() : options.expiresAt;
    const status = options.status ?? 'ACTIVE';
    const revokedAt = status === 'REVOKED' ? new Date(now - 1000).toISOString() : null;
    const subjectDigest = digestContent({ type: 'ORG_POSITION', orgPositionIds: positions });
    const listingId = `lst.p006.fixture.${grantId.slice(-8)}`;
    await client.query(
      `INSERT INTO market_grant
         (grant_id, tenant_id, status, subject_type, subject_json, subject_digest, listing_id, revision_no, revision_digest,
          role_package_id, package_digest, release_id, release_content_digest, allowed_capabilities, capability_digest,
          environment_constraints, requested_by, purpose, idempotency_key, create_request_digest, approval_id, approval_payload_hash,
          effective_at, expires_at, revoked_at, revoked_by, revoke_reason, revocation_epoch, revision)
       VALUES ($1,$2,$3,'ORG_POSITION',$4::jsonb,$5,$6,'1',$7,$8,$9,$10,$11,$12::jsonb,$13,$14::jsonb,$15::jsonb,
               'P0-06 isolated fixture',$16,$17,$18,$18,$19,$20,$21,$22,$23,$24,$25)`,
      [
        grantId, tenantId, status, JSON.stringify({ type: 'ORG_POSITION', orgPositionIds: positions }), subjectDigest,
        listingId, digestContent({ listing: listingId }), release.role_package_id, release.role_package_digest ?? digestContent({}),
        release.id, release.content_digest, JSON.stringify(canonicalCapabilities), capabilityDigest,
        JSON.stringify({ tenantId }), JSON.stringify({ userId: 'fixture' }),
        `idem.${grantId}`, digestContent({ request: grantId }), `apr.p006.fixture.${grantId}`,
        effectiveAt, expiresAt, revokedAt,
        revokedAt ? 'fixture' : null, revokedAt ? 'fixture revoke' : null,
        options.revocationEpoch ?? 1, options.revision ?? 1,
      ],
    );
    return { grantId, positions, subjectId: positions[0], releaseId: release.id, releaseContentDigest: release.content_digest };
  } finally {
    await client.end();
  }
}
