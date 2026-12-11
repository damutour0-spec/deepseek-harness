/**
 * EAAGP-PHASE2-P1 / P1-2：Tool 资产治理路由注册（additive）。
 *
 * 挂载点：`src/assets/routes.ts` 的 `registerAssetIdentityRoutes`（既有关闭 v1.ts/index.ts 修改）。
 * 只新增：
 *   - `POST /api/v1/tool-build-artifacts`：tools-only 的 BuildArtifact（dependency_manifest.tools）；
 *   - `GET  /api/v1/tool-assets/:id/versions/:version`：Tool v2 只读视图（digest/PDP 映射）。
 * 另安装 Tool/MCP Server freeze 校验与类型投影钩子（复用既有 `/api/v1/assets/:id/versions`）。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { assetRouteHandler } from '../assets/audit-service.js';
import { assetError } from '../assets/identity.js';
import { toolContentView, TOOL_ERROR_CODES } from './tool-contract.js';
import { createToolBuildArtifact } from './tool-delivery.js';
import { installToolAssetLifecycleGuards } from './tool-lifecycle.js';

export function registerToolAssetGovernanceRoutes(app: FastifyInstance, pool: Pool): void {
  installToolAssetLifecycleGuards(app, pool);

  // tools-only 构建：RolePackage assets.tools（精确版本）→ BuildArtifact dependency_manifest.tools。
  app.post('/api/v1/tool-build-artifacts', assetRouteHandler(pool, (req: any) => createToolBuildArtifact(pool, req)));

  // Tool v2 只读视图：内容契约 digest、input/output digest、permissionRef→PDP 映射、生命周期投影。
  app.get('/api/v1/tool-assets/:id/versions/:version', assetRouteHandler(pool, async (req: any) => {
    const assetId = String(req.params.id ?? '').trim();
    const version = String(req.params.version ?? '').trim();
    if (!assetId || !version) throw assetError(400, 'TOOL_VERSION_INVALID', 'asset id and version are required');
    const row = (await pool.query(
      `SELECT av.*, ad.asset_type_code AS ad_type_code, ad.canonical_kind AS ad_canonical_kind, ad.kind AS ad_kind
         FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id
        WHERE av.id=$1`,
      [`${assetId}@${version}`],
    )).rows[0];
    const typeCode = String(row?.ad_type_code ?? row?.ad_canonical_kind ?? row?.ad_kind ?? '').trim().toLowerCase();
    if (!row || typeCode !== 'tool') {
      throw assetError(404, TOOL_ERROR_CODES.TOOL_ASSET_NOT_FOUND, `tool asset version ${assetId}@${version} not found`, {
        assetId, version,
      });
    }
    return toolContentView(row);
  }));
}
