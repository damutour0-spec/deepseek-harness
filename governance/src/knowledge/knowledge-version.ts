/**
 * EAAGP-PHASE2-P1 / P1-3：Knowledge Version 创建（asset_version 不可变内容事实）。
 *
 * 复用 Asset V2 路径，不新建资产/版本体系：
 *   - 逻辑身份仍是 `asset_definition`（kind/asset_type_code='knowledge'）；
 *   - 版本仍是 `asset_version`（id=<assetId>@<version>，content_digest 权威，schema 承载 eaagp.knowledge/v2）；
 *   - Document Manifest 以 `asset_artifact(kind='COMPILED')` 承载（inline NDJSON ≤1 MiB，正文/chunk 不入库）；
 *   - 生命周期事件仍写 `asset_lifecycle_event`（FROZEN）与 `asset_audit_event`（复用 P0-2 `recordLifecycleEvent`）。
 *
 * 与 P0 freeze 的唯一偏差（已登记 docs/contracts/phase2-p1-knowledge-implementation-notes.md）：
 *   `freezeAssetVersion` 原先把 `content_digest` 算成 `{schema,deps,acl,source}` 信封 digest；
 *   Knowledge v2 契约要求 `asset_version.content_digest` = 契约 §4.3 的 contentDigest。
 *   因此本服务在**同一事务内**调用 P0 freeze 完成不可变版本/依赖/秘密扫描后，立即把
 *   content_digest/compiled_digest/source_digest 对齐为契约 digest，随后写 artifact 与 FROZEN 事件；
 *   任一步失败整体回滚，不会留下「版本存在但 artifact 缺失」或 digest 不一致的行。
 *
 * 写入顺序（契约 §8）：manifest 字节 + digest 先算 → 创建 asset_version → 写 asset_artifact → 复算 digest。
 */
import type { Pool } from 'pg';
import { freezeAssetVersion } from '../asset-production.js';
import { recordLifecycleEvent } from '../asset-lifecycle.js';
import { requireAssetPermission } from '../asset-permission.js';
import {
  actorOf, ASSET_ACTIONS, requestIdOf,
} from '../assets/identity.js';
import { assetError } from '../assets/identity.js';
import {
  KNOWLEDGE_ASSET_ID_PATTERN,
  KNOWLEDGE_ERROR_CODES,
  KNOWLEDGE_SCHEMA_VERSION,
  buildKnowledgeVersionPlan,
  knowledgeVersionView,
  type KnowledgeVersionPlan,
} from './knowledge-contract.js';

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

export function knowledgeTypeCode(asset: any): string {
  return String(asset?.asset_type_code ?? asset?.canonical_kind ?? asset?.kind ?? '').trim().toLowerCase();
}

export interface CreateKnowledgeVersionResult {
  version: Record<string, unknown>;
  plan: KnowledgeVersionPlan;
  artifact: Record<string, unknown>;
}

/**
 * 创建 Knowledge Version。
 * 入参：`{ version, schema (eaagp.knowledge/v2), documentManifestLines | documentManifestNdjson, contentDigest? }`
 */
export async function createKnowledgeVersion(
  pool: Pool,
  req: any,
  options: { assetId?: string } = {},
): Promise<CreateKnowledgeVersionResult> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const assetId = String(options.assetId ?? req.params?.assetId ?? req.params?.id ?? '').trim();
  if (!assetId) throw assetError(400, 'ASSET_FIELDS_REQUIRED', 'assetId is required');

  const permission = await requireAssetPermission(pool, req, {
    assetId,
    level: 'EDIT',
    action: ASSET_ACTIONS.versionFreeze,
    resourceType: 'asset_version',
    requestedTenant: body.tenantId,
  });
  const asset = permission.asset;
  if (knowledgeTypeCode(asset) !== 'knowledge') {
    throw assetError(404, KNOWLEDGE_ERROR_CODES.ASSET_NOT_FOUND, `asset ${assetId} is not a knowledge asset`);
  }
  if (!KNOWLEDGE_ASSET_ID_PATTERN.test(assetId)) {
    throw assetError(422, 'ASSET_TYPE_CONTENT_INVALID',
      'knowledge asset id must match ^knowledge\\.[a-z0-9][a-z0-9._-]{1,120}$', {
        domainCode: 'KNOWLEDGE_ASSET_ID_INVALID', assetId,
      });
  }

  const versionLabel = isNonEmptyString(body.version) ? body.version.trim() : '';
  if (!versionLabel) {
    throw assetError(400, 'IMMUTABLE_VERSION_REQUIRED', 'an explicit immutable version label is required');
  }
  const rawContent = body.schema ?? body.content;
  const manifestLines = body.documentManifestLines ?? body.documentManifestNdjson ?? body.documentManifestContent;
  const plan = buildKnowledgeVersionPlan({
    content: rawContent,
    manifestLines,
    declaredContentDigest: body.contentDigest,
  });
  const versionId = `${assetId}@${versionLabel}`;
  const tenantId = String(asset.tenant_id);

  // artifactId 与版本绑定；已被其它版本占用时 fail-closed（不允许跨版本共享 manifest 定位）。
  const bound = (await pool.query('SELECT artifact_id, asset_version_id FROM asset_artifact WHERE artifact_id=$1', [
    plan.content.documentManifest.artifactId,
  ])).rows[0];
  if (bound && bound.asset_version_id !== versionId) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.DOCUMENT_MANIFEST_MISSING,
      `document manifest artifactId ${plan.content.documentManifest.artifactId} is already bound to ${bound.asset_version_id}`, {
        artifactId: plan.content.documentManifest.artifactId, boundVersionId: bound.asset_version_id,
      });
  }

  const actor = actorOf(req);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // 1) P0 freeze：不可变版本 id、版本唯一、依赖精确、秘密扫描、definition.current_version。
    const frozen = await freezeAssetVersion(client as any, {
      assetId,
      version: versionLabel,
      content: {
        schema: plan.content,
        deps: [],
        acl: plan.content.acl as unknown as Record<string, unknown>,
        source: {
          sourceId: plan.content.sourceSnapshot.sourceId,
          sourceKind: plan.content.sourceSnapshot.sourceKind,
          generation: plan.content.sourceSnapshot.generation,
          uriRef: plan.content.sourceSnapshot.uriRef,
        },
      },
      createdBy: typeof body.createdBy === 'string' && body.createdBy.trim()
        ? body.createdBy.trim()
        : (process.env.AUTH_DISABLED === 'true' ? 'dev' : (req?.auth?.userId ?? null)),
    });

    // 2) 契约 §4.3：content_digest = 复算的 eaagp.knowledge/v2 contentDigest（同一事务内对齐）。
    const aligned = (await client.query(
      `UPDATE asset_version
          SET content_digest=$2,
              compiled_digest=$2,
              source_digest=$3,
              asset_type_code='knowledge',
              type_schema_version=$4
        WHERE id=$1
        RETURNING *`,
      [versionId, plan.contentDigest, plan.sourceDigest, KNOWLEDGE_SCHEMA_VERSION],
    )).rows[0];
    if (!aligned) throw assetError(409, KNOWLEDGE_ERROR_CODES.VERSION_IMMUTABLE, `asset version ${versionId} disappeared during freeze`);
    await client.query(
      'UPDATE asset_definition SET asset_type_code=$2, updated_at=now() WHERE id=$1 AND (asset_type_code IS DISTINCT FROM $2)',
      [assetId, 'knowledge'],
    );

    // 3) Document Manifest 落 asset_artifact(COMPILED)：正文/chunk 不入库，只存 manifest 元数据字节。
    const artifact = (await client.query(
      `INSERT INTO asset_artifact
         (artifact_id, asset_version_id, tenant_id, kind, media_type, digest, size_bytes, uri, inline_json, meta, created_by)
       VALUES ($1,$2,$3,'COMPILED',$4,$5,$6,NULL,$7::jsonb,$8::jsonb,$9)
       RETURNING *`,
      [
        plan.content.documentManifest.artifactId,
        versionId,
        tenantId,
        plan.content.documentManifest.mediaType,
        plan.documentManifestDigest,
        Buffer.byteLength(plan.ndjson, 'utf8'),
        JSON.stringify({
          schemaVersion: 'eaagp.knowledge-document-manifest/v1',
          format: 'ndjson',
          content: plan.ndjson,
        }),
        JSON.stringify({
          sourceId: plan.content.sourceSnapshot.sourceId,
          generation: plan.content.sourceSnapshot.generation,
          documentCount: plan.documentCount,
          chunkCount: plan.chunkCount,
        }),
        actor.actorId,
      ],
    )).rows[0];

    // 4) FROZEN 生命周期事件 + 审计（同一事务；复用 P0-2 recordLifecycleEvent，action=ast.version.freeze）。
    await recordLifecycleEvent(client, {
      assetId,
      versionId,
      toState: 'FROZEN',
      fromState: null,
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId: requestIdOf(req),
      tenantId,
      reason: 'knowledge version frozen with document manifest artifact',
      contentDigest: plan.contentDigest,
      idempotencyKey: `asset-lifecycle:freeze:${versionId}:${plan.contentDigest}`,
      safeReasonCode: 'ASSET_VERSION_FROZEN',
    });

    await client.query('COMMIT');
    const fresh = (await pool.query('SELECT * FROM asset_version WHERE id=$1', [versionId])).rows[0];
    return {
      version: knowledgeVersionView(fresh ?? aligned, artifact),
      plan,
      artifact: {
        artifactId: artifact.artifact_id,
        assetVersionId: artifact.asset_version_id,
        kind: artifact.kind,
        mediaType: artifact.media_type,
        digest: artifact.digest,
        sizeBytes: Number(artifact.size_bytes ?? 0),
        inlineStored: true,
      },
    };
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (error?.code === '23505' && String(error?.constraint ?? '').includes('artifact')) {
      throw assetError(422, KNOWLEDGE_ERROR_CODES.DOCUMENT_MANIFEST_MISSING,
        'document manifest artifactId is already bound to another version', {
          artifactId: plan.content.documentManifest.artifactId,
        });
    }
    throw error;
  } finally {
    client.release();
  }
}

/** 读取版本行 + 同名 COMPILED artifact（不含正文）。 */
export async function loadKnowledgeVersion(pool: Pool, versionId: string): Promise<{ version: any; artifact: any | null } | null> {
  const version = (await pool.query(
    `SELECT av.*, ad.tenant_id AS definition_tenant_id, ad.kind AS definition_kind,
            ad.canonical_kind AS definition_canonical_kind, ad.asset_type_code AS definition_asset_type_code,
            ad.status AS definition_status
       FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id
      WHERE av.id=$1`,
    [versionId],
  )).rows[0];
  if (!version) return null;
  const artifact = (await pool.query(
    `SELECT * FROM asset_artifact
      WHERE asset_version_id=$1 AND kind='COMPILED' AND media_type=$2
      ORDER BY created_at DESC LIMIT 1`,
    [versionId, 'application/vnd.eaagp.knowledge-document-manifest+json'],
  )).rows[0] ?? null;
  return { version, artifact };
}

/** `GET /api/v1/knowledge/versions/:versionId`（VIEW）。 */
export async function getKnowledgeVersion(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const versionId = String(req.params.versionId ?? '').trim();
  const loaded = await loadKnowledgeVersion(pool, versionId);
  if (!loaded) throw assetError(404, KNOWLEDGE_ERROR_CODES.VERSION_NOT_FOUND, `knowledge version ${versionId} not found`);
  await requireAssetPermission(pool, req, {
    assetId: loaded.version.asset_id,
    versionId,
    level: 'VIEW',
    action: ASSET_ACTIONS.versionRead,
    resourceType: 'asset_version',
    resourceId: versionId,
    requestedTenant: (req.query as any)?.tenantId,
    assetRow: {
      id: loaded.version.asset_id,
      tenant_id: loaded.version.definition_tenant_id,
      owner: null,
      status: loaded.version.definition_status,
      asset_type_code: loaded.version.definition_asset_type_code,
      canonical_kind: loaded.version.definition_canonical_kind,
      kind: loaded.version.definition_kind,
    },
  });
  return knowledgeVersionView(loaded.version, loaded.artifact);
}

/** `GET /api/v1/knowledge/assets/:assetId/versions`（VIEW；按创建时间倒序，不返回正文）。 */
export async function listKnowledgeVersions(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const assetId = String(req.params.assetId ?? '').trim();
  const permission = await requireAssetPermission(pool, req, {
    assetId,
    level: 'VIEW',
    action: ASSET_ACTIONS.versionRead,
    resourceType: 'asset_definition',
    requestedTenant: (req.query as any)?.tenantId,
  });
  if (knowledgeTypeCode(permission.asset) !== 'knowledge') {
    throw assetError(404, KNOWLEDGE_ERROR_CODES.ASSET_NOT_FOUND, `asset ${assetId} is not a knowledge asset`);
  }
  const rows = (await pool.query(
    `SELECT * FROM asset_version WHERE asset_id=$1 ORDER BY created_at DESC, version DESC LIMIT 200`,
    [assetId],
  )).rows;
  const artifacts = rows.length
    ? (await pool.query(
      `SELECT * FROM asset_artifact WHERE asset_version_id = ANY($1::text[]) AND kind='COMPILED'`,
      [rows.map((row: any) => row.id)],
    )).rows
    : [];
  const byVersion = new Map(artifacts.map((row: any) => [row.asset_version_id, row]));
  return {
    assetId,
    items: rows.map((row: any) => knowledgeVersionView(row, byVersion.get(row.id) ?? null)),
    nextCursor: null,
  };
}
