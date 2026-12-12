/**
 * EAAGP-001 S1 路由注册：
 *   - 扩展既有 `/api/v1/assets*` 族：`PATCH /api/v1/assets/:id`、`GET /api/v1/assets/:id/versions`；
 *   - 新增 `/api/v1/asset-shares`（创建/列表/详情/撤销）；
 *   - 新增 `/api/v1/asset-audit-events`（审计读取）；
 *   - 版本详情／引用：`/api/v1/asset-versions/:versionId`、`.../references`。
 *
 * P0-1：本模块**不注册**任何无前缀 `/assets` 路由（legacy 由独立 deprecate 卡处理）。
 * P0-2：`/api/v1/assets*` 与 `/api/v1/asset-shares` 的 POST/PATCH 由 v1.ts 注册的
 * assetIdempotencyPreHandler/onSend 使用 canonical 六段键；本模块不重复注册钩子。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { assetRouteHandler, listAssetAuditEvents } from './audit-service.js';
import {
  getAssetVersionDetail, listAssetVersionReferences, listAssetVersions, patchAssetMetadata,
} from './catalog-service.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetDenialError, assetTenantScope, isAuditReader,
} from './identity.js';
import {
  createShareGrant, getShareGrant, listShareGrants, revokeShareGrant,
} from './share-grant-service.js';
import { rejectUndecidedAssetArchive } from './retirement.js';
import { deprecateAssetVersion } from './version-lifecycle.js';
import { registerAssetV2 } from '../asset-v2.js';
import { registerToolAssetGovernanceRoutes } from '../tools/tool-governance.js';
import { registerKnowledgeRoutes } from '../knowledge/routes.js';

function denialTenant(req: any): string {
  const auth = req?.auth ?? {};
  if (typeof auth.defaultTenantId === 'string' && auth.defaultTenantId) return auth.defaultTenantId;
  if (Array.isArray(auth.tenantIds) && typeof auth.tenantIds[0] === 'string') return auth.tenantIds[0];
  if (typeof auth.tenantId === 'string' && auth.tenantId) return auth.tenantId;
  if (typeof auth.serviceTenantId === 'string' && auth.serviceTenantId) return auth.serviceTenantId;
  return 'unknown';
}

export function registerAssetIdentityRoutes(app: FastifyInstance, pool: Pool): void {
  // ==================== 目录元数据（扩展既有 /api/v1/assets*） ====================
  app.patch('/api/v1/assets/:id', assetRouteHandler(pool, (req) => patchAssetMetadata(pool, req)));

  app.get('/api/v1/assets/:id/versions', assetRouteHandler(pool, (req) => listAssetVersions(pool, req)));

  // S2 版本生命周期：deprecate + replacedBy（历史读取保留 digest，新消费拒绝）。
  // 路由在 /api/v1/assets 前缀内，POST 自动落到 canonical 六段键幂等记录。
  app.post('/api/v1/assets/:id/versions/:version/deprecate', assetRouteHandler(pool, (req) => deprecateAssetVersion(pool, req)));

  // GAPA-R3-04：归档请求失败关闭，不写入新状态。停用仍走 deprecate → DEPRECATED。
  app.post('/api/v1/assets/:id/archive', assetRouteHandler(pool, async () => rejectUndecidedAssetArchive()));
  app.post('/api/v1/assets/:id/versions/:version/archive', assetRouteHandler(pool, async () => rejectUndecidedAssetArchive()));
  app.post('/api/v1/asset-versions/:versionId/archive', assetRouteHandler(pool, async () => rejectUndecidedAssetArchive()));

  // ==================== 精确版本与引用 ====================
  app.get('/api/v1/asset-versions/:versionId', assetRouteHandler(pool, (req) => getAssetVersionDetail(pool, req)));

  app.get('/api/v1/asset-versions/:versionId/references', assetRouteHandler(pool, (req) => listAssetVersionReferences(pool, req)));

  // ==================== ShareGrant（新增族） ====================
  app.post('/api/v1/asset-shares', assetRouteHandler(pool, (req) => createShareGrant(pool, req)));

  app.get('/api/v1/asset-shares', assetRouteHandler(pool, (req) => listShareGrants(pool, req)));

  app.get('/api/v1/asset-shares/:id', assetRouteHandler(pool, (req) => getShareGrant(pool, req)));

  app.delete('/api/v1/asset-shares/:id', assetRouteHandler(pool, (req) => revokeShareGrant(pool, req)));

  // ==================== 资产审计（新增族） ====================
  app.get('/api/v1/asset-audit-events', assetRouteHandler(pool, async (req) => {
    const ctx: AssetRouteContext = { action: ASSET_ACTIONS.auditRead, resourceType: 'asset_audit_event' };
    const scope = assetTenantScope(req, (req.query ?? {}).tenantId, ctx);
    if (!isAuditReader(req)) {
      throw assetDenialError(403, 'ASSET_AUDIT_FORBIDDEN', 'asset audit requires an auditor or administrator role', ctx, denialTenant(req));
    }
    return listAssetAuditEvents(pool, req, { tenantIds: scope });
  }));

  // ==================== EAAGP-PHASE2-P0 / P0-2：Asset Model V2 ====================
  // 类型注册/查询/校验入口 + 最小 AssetPermission + AssetVersion 生命周期投影/审计补齐。
  // 只新增族与事件，不改既有资产路由语义（P0-1 §9.1）。
  registerAssetV2(app, pool);

  // ==================== EAAGP-PHASE2-P1 / P1-2：Tool 资产治理 ====================
  // 复用既有 Asset V2 freeze 路由（不新建资产体系）：freeze 前跑 Tool v2 / MCP Server v1 契约校验，
  // freeze 后补齐类型投影；另加 tools-only BuildArtifact 与 Tool 版本只读视图。
  registerToolAssetGovernanceRoutes(app, pool);

  // ==================== EAAGP-PHASE2-P1 / P1-3：Knowledge Version / Index Build ====================
  // 复用既有 Asset V2（同一 asset_definition/asset_version/asset_artifact），不新建资产体系：
  // 版本创建包装既有 freeze 语义（artifact + digest 同事务），Index Build 是 Version 的 1:N 派生投影。
  registerKnowledgeRoutes(app, pool);
}
