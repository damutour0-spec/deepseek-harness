/**
 * GAPC-P0-01：消费侧回读 A 已经铸造的 Release。
 *
 * 依据：`.tasks/in-progress/AC-M2-PLAN/m2-task-plan-20261212.md` §4.1 `GAPC-P0-01`。
 *
 * 读模型只返回库里的 Release ID、Version、Digest、Tenant、冻结状态。
 * 查询参数里的 digest 只用于比对，不能当成返回值，也不能写回版本行。
 * 未冻结、未批准、尚未发布、Digest 不符都拒绝，响应里不出现 consumable。
 * 查询始终带调用方租户。空租户在读库之前拒绝，不按 Release ID 单独查找。
 *
 * 不改 `package_release` 的审批、灰度与状态迁移，也不把 PENDING_APPROVAL / ACTIVE
 * 改名为 release.*。冻结状态仍用 asset_version.lifecycle_state 的原词。
 * 回滚：停止调用本路由。已发布行保持不变。
 */
import type { FastifyInstance } from 'fastify';
import { buildPrincipal } from './pdp.js';
import { assetRouteHandler } from './assets/audit-service.js';
import { assetError } from './assets/identity.js';
import { authorizeSubresource, isAssetAuthDisabled } from './assets/subresource-boundary.js';

type Db = { query(text: string, values?: unknown[]): Promise<{ rows: any[] }> };

export const RELEASE_AUTHORITY_ROUTE = '/api/v1/asset-releases/:releaseId';

const FROZEN_OR_LATER = new Set(['FROZEN', 'EVALUATED', 'APPROVED', 'PUBLISHED', 'DEPRECATED']);

export interface AuthoritativeReleaseView {
  releaseId: string;
  version: string;
  digest: string;
  tenantId: string;
  freezeStatus: string;
  consumable: true;
}

interface MintedReleaseRow {
  releaseId: string;
  assetId: string;
  version: string;
  contentDigest: string | null;
  lifecycleState: string | null;
  approvalId: string | null;
  tenantId: string;
}

function textOf(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
}

/** 自报 digest。缺省表示调用方没有拿自己的值来比对。 */
export function claimedDigestFromQuery(query: unknown): string | null {
  if (!query || typeof query !== 'object') return null;
  const raw = (query as { digest?: unknown }).digest;
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string') throw assetError(400, 'RELEASE_DIGEST_INVALID', 'digest must be a string');
  return textOf(raw);
}

function reject(status: number, code: string, message: string, releaseId: string, freezeStatus: string | null): never {
  throw assetError(status, code, message, { releaseId, freezeStatus, consumable: false });
}

/**
 * 用 A 已落库的列决定是否可读。不读取调用方 digest 作为返回值。
 * `consumable: false` 只出现在拒绝明细里，成功体只有 `consumable: true`。
 */
export function projectAuthoritativeRelease(row: MintedReleaseRow, claimedDigest: string | null): AuthoritativeReleaseView {
  const freezeStatus = textOf(row.lifecycleState);
  if (!freezeStatus || !FROZEN_OR_LATER.has(freezeStatus)) {
    reject(409, 'RELEASE_NOT_FROZEN', 'the minted release is not frozen', row.releaseId, freezeStatus);
  }
  if (freezeStatus === 'DEPRECATED') {
    reject(409, 'RELEASE_NOT_PUBLISHED', 'a deprecated release is not consumable', row.releaseId, freezeStatus);
  }
  const approved = (freezeStatus === 'APPROVED' || freezeStatus === 'PUBLISHED') && textOf(row.approvalId) !== null;
  if (!approved) {
    reject(409, 'RELEASE_NOT_APPROVED', 'the minted release is not approved', row.releaseId, freezeStatus);
  }
  if (freezeStatus !== 'PUBLISHED') {
    reject(409, 'RELEASE_NOT_PUBLISHED', 'the minted release is not published', row.releaseId, freezeStatus);
  }
  const mintedDigest = textOf(row.contentDigest);
  if (!mintedDigest || (claimedDigest !== null && claimedDigest !== mintedDigest)) {
    reject(409, 'RELEASE_DIGEST_MISMATCH', 'caller digest is not the minted digest', row.releaseId, freezeStatus);
  }
  return {
    releaseId: row.releaseId,
    version: row.version,
    digest: mintedDigest,
    tenantId: row.tenantId,
    freezeStatus,
    consumable: true,
  };
}

async function loadMintedRelease(db: Db, releaseId: string, tenantIds: string[]): Promise<MintedReleaseRow | null> {
  const { rows } = await db.query(
    `SELECT av.id AS release_id, av.asset_id, av.version, av.content_digest,
            av.lifecycle_state, av.approval_id, ad.tenant_id
       FROM asset_version av
       JOIN asset_definition ad ON ad.id = av.asset_id
      WHERE av.id = $1
        AND ad.tenant_id = ANY($2::text[])`,
    [releaseId, tenantIds],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    releaseId: String(row.release_id),
    assetId: String(row.asset_id),
    version: String(row.version),
    contentDigest: row.content_digest ?? null,
    lifecycleState: row.lifecycle_state ?? null,
    approvalId: row.approval_id ?? null,
    tenantId: String(row.tenant_id),
  };
}

/** 本读模型会当成可消费的行数。读路径不增加这个计数。 */
export async function countConsumableAuthoritativeReleases(db: Db): Promise<number> {
  const { rows } = await db.query(
    `SELECT count(*)::int AS n
       FROM asset_version av
       JOIN asset_definition ad ON ad.id = av.asset_id
      WHERE av.lifecycle_state = 'PUBLISHED'
        AND av.approval_id IS NOT NULL
        AND btrim(av.approval_id) <> ''
        AND av.content_digest IS NOT NULL
        AND btrim(av.content_digest) <> ''`,
  );
  return Number(rows[0]?.n ?? 0);
}

export async function getAuthoritativeAssetRelease(db: Db, req: any): Promise<AuthoritativeReleaseView> {
  const releaseId = textOf(req?.params?.releaseId);
  if (!releaseId) throw assetError(400, 'RELEASE_ID_INVALID', 'release id is required');
  const principal = buildPrincipal(req?.auth ?? {});
  if (!principal) throw assetError(401, 'HUMAN_IDENTITY_REQUIRED', 'an authenticated principal is required');
  if (principal.tenantIds.length === 0) {
    throw assetError(403, 'TENANT_MEMBERSHIP_REQUIRED', 'a tenant membership is required to read a minted release');
  }
  const claimedDigest = claimedDigestFromQuery(req?.query);
  const row = await loadMintedRelease(db, releaseId, principal.tenantIds);
  if (!row) throw assetError(404, 'RELEASE_NOT_FOUND', 'release not found');
  if (!isAssetAuthDisabled()) {
    await authorizeSubresource(db, req, {
      action: 'ast.version.read',
      effect: 'read',
      resourceType: 'asset_version',
      resourceId: row.releaseId,
      routeTemplate: RELEASE_AUTHORITY_ROUTE,
      pdpResource: `asset-version:${row.releaseId}`,
      objectTenantId: row.tenantId,
      assetId: row.assetId,
      versionId: row.releaseId,
      permissionLevel: 'VIEW',
      notFoundCode: 'RELEASE_NOT_FOUND',
      notFoundMessage: 'release not found',
    });
  }
  return projectAuthoritativeRelease(row, claimedDigest);
}

/**
 * 服务端钉住入口。组包只许走这里回读 A 的 Release。
 * 可消费条件仍是 `projectAuthoritativeRelease`，不另写一套。
 * 自报 digest 只作为比对；返回的 digest 永远是库里的那一列。
 */
export async function readAuthoritativeAssetRelease(
  db: Db,
  releaseId: string,
  tenantIds: string[],
  claimedDigest: string | null,
): Promise<AuthoritativeReleaseView> {
  const id = textOf(releaseId);
  if (!id) throw assetError(400, 'RELEASE_ID_INVALID', 'release id is required');
  if (!Array.isArray(tenantIds) || tenantIds.length === 0) {
    throw assetError(403, 'TENANT_MEMBERSHIP_REQUIRED', 'a tenant membership is required to read a minted release');
  }
  const row = await loadMintedRelease(db, id, tenantIds);
  if (!row) throw assetError(404, 'RELEASE_NOT_FOUND', 'release not found');
  return projectAuthoritativeRelease(row, claimedDigest);
}

export function registerReleaseAuthorityRoutes(app: FastifyInstance, pool: Db): void {
  app.get(RELEASE_AUTHORITY_ROUTE, assetRouteHandler(pool, (req) => getAuthoritativeAssetRelease(pool, req)));
}
