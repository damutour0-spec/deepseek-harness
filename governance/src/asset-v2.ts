/**
 * EAAGP-PHASE2-P0 / P0-2：Asset Model V2 组合入口。
 *
 * 只组合 P0-2 新增的资产 V2 能力，不重写既有资产/Studio 路由：
 *   - AssetType Registry（类型注册/查询/校验入口骨架）
 *   - 最小 AssetPermission（VIEW/EDIT/MAINTAIN + tenant）
 *   - AssetVersion 生命周期（事件 → 投影 + 显式迁移 API）
 *   - GAPC-P0-01：按租户回读已铸造 Release（只读，不改 package_release 状态机）
 *   - 既有冻结/评估/发布路由的生命周期事件与审计补齐观察器
 *
 * 挂载点：`src/assets/routes.ts` 的 registerAssetIdentityRoutes（由 index.ts 调用），
 * 不新增第二个应用组装入口，也不改 v1.ts/asset-production.ts 的既有语义。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { installAssetVersionLifecycleObserver, registerAssetLifecycleRoutes } from './asset-lifecycle.js';
import { registerAssetPermissionRoutes } from './asset-permission.js';
import { registerReleaseAuthorityRoutes } from './release-authority-read.js';
import { registerAssetTypeRegistry } from './asset-type-registry.js';

export function registerAssetV2(app: FastifyInstance, pool: Pool): void {
  registerAssetTypeRegistry(app, pool);
  registerAssetPermissionRoutes(app, pool);
  registerAssetLifecycleRoutes(app, pool);
  registerReleaseAuthorityRoutes(app, pool);
  installAssetVersionLifecycleObserver(app, pool);
}

export {
  listAssetTypes, getAssetType, assertAssetTypeRegistered, resolveTypeSchemaVersion,
  registerAssetType, validateAssetTypeContent, structuralValidate,
} from './asset-type-registry.js';
export {
  ASSET_PERMISSION_LEVELS, ASSET_SUBJECT_KINDS, ASSET_V2_ACTIONS,
  resolveAssetPermission, requireAssetPermission,
} from './asset-permission.js';
export {
  ASSET_LIFECYCLE_STATES, ASSET_LIFECYCLE_TRANSITIONS, ASSET_LIFECYCLE_AUDIT_ACTIONS,
  deriveLifecycleState, projectLifecycleState, isLegalLifecycleTransition,
  recordLifecycleEvent, getAssetVersionLifecycle, transitionAssetVersionLifecycle,
} from './asset-lifecycle.js';
