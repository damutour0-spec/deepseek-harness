/**
 * EAAGP-001 S6 路由：Variant 详情／编辑／diff／rebase。
 *
 * 创建与物化沿用既有入口（`POST /api/v1/variants`、`POST /api/v1/variants/:id/materialize`），
 * 避免重复注册路由；本模块只新增版本化治理读写。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { assetRouteHandler } from '../assets/audit-service.js';
import { editVariant, getVariantDetail, getVariantDiff } from './variant-service.js';
import { rebaseVariant } from './rebase-service.js';

export function registerVariantGovernanceRoutes(app: FastifyInstance, pool: Pool): void {
  app.get('/api/v1/variants/:id', assetRouteHandler(pool, (req) => getVariantDetail(pool, req)));
  app.put('/api/v1/variants/:id', assetRouteHandler(pool, (req) => editVariant(pool, req)));
  app.get('/api/v1/variants/:id/diff', assetRouteHandler(pool, (req) => getVariantDiff(pool, req)));
  app.post('/api/v1/variants/:id/rebase', assetRouteHandler(pool, (req) => rebaseVariant(pool, req)));
}
