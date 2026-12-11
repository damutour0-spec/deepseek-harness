/**
 * EAAGP-001 S3 路由：Tool 绑定／评估、Connector 元数据与秘密策略、发现运行与建议采纳、分层健康。
 *
 * 路径均在 `/api/v1` 前缀内，且不与既有 `connector-studio` / `tool-studio` 路由冲突：
 *   - 既有 `/api/v1/connectors*` 的连接器草稿级能力保持不变；
 *   - 本模块新增 `.../details`、`.../secret-policy`、`.../health-layers`、`discovery-runs`、
 *     `proposals/:id`、`tools/:id/*` 等版本化治理入口。
 * 幂等：`/api/v1/tools*`、`/api/v1/proposals*` 的 POST 由 v1.ts 的资产前缀钩子之外执行；
 * 本卡只保证业务幂等（binding／accept／evaluation 的重复提交返回同一结果），不改幂等键空间。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { assetRouteHandler } from '../assets/audit-service.js';
import {
  createToolBinding, getToolDetails, listToolEvaluations, recordToolEvaluation,
} from './tool-service.js';
import {
  getConnectorDetails, getConnectorSecretPolicy, updateConnectorDetails,
} from './connector-service.js';
import { getDiscoveryRun, runDiscovery } from './discovery-service.js';
import { acceptProposal, getProposal } from './proposal-service.js';
import { getConnectorHealth, getToolHealth, recordToolHealth } from './health-service.js';
import { listReevaluationState, reevaluateTool } from './reevaluation-service.js';

export function registerToolConnectorRoutes(app: FastifyInstance, pool: Pool): void {
  // ==================== Tool ====================
  app.get('/api/v1/tools/:id/details', assetRouteHandler(pool, (req) => getToolDetails(pool, req)));
  app.post('/api/v1/tools/:id/bindings', assetRouteHandler(pool, (req) => createToolBinding(pool, req)));
  app.get('/api/v1/tools/:id/evaluations', assetRouteHandler(pool, (req) => listToolEvaluations(pool, req)));
  app.post('/api/v1/tools/:id/evaluations', assetRouteHandler(pool, (req) => recordToolEvaluation(pool, req)));
  app.post('/api/v1/tools/:id/reevaluate', assetRouteHandler(pool, (req) => reevaluateTool(pool, req)));
  app.get('/api/v1/tools/:id/reevaluations', assetRouteHandler(pool, (req) => listReevaluationState(pool, req)));
  app.get('/api/v1/tools/:id/health', assetRouteHandler(pool, (req) => getToolHealth(pool, req)));
  app.post('/api/v1/tools/:id/health-checks', assetRouteHandler(pool, (req) => recordToolHealth(pool, req)));

  // ==================== Connector ====================
  app.get('/api/v1/connectors/:id/details', assetRouteHandler(pool, (req) => getConnectorDetails(pool, req)));
  app.put('/api/v1/connectors/:id/details', assetRouteHandler(pool, (req) => updateConnectorDetails(pool, req)));
  app.get('/api/v1/connectors/:id/secret-policy', assetRouteHandler(pool, (req) => getConnectorSecretPolicy(pool, req)));
  app.get('/api/v1/connectors/:id/health-layers', assetRouteHandler(pool, (req) => getConnectorHealth(pool, req)));
  app.post('/api/v1/connectors/:id/discovery-runs', assetRouteHandler(pool, (req) => runDiscovery(pool, req)));

  // ==================== Discovery / Proposal ====================
  app.get('/api/v1/discovery-runs/:id', assetRouteHandler(pool, (req) => getDiscoveryRun(pool, req)));
  app.get('/api/v1/proposals/:id', assetRouteHandler(pool, (req) => getProposal(pool, req)));
  app.post('/api/v1/proposals/:id/accept', assetRouteHandler(pool, (req) => acceptProposal(pool, req)));
}
