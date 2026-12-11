/**
 * EAAGP-001 S8 路由：Candidate 创建／读取／脱敏通用化／评审／回归证据／Handoff。
 * 旧 `/flywheel/promote` 不在此模块复用，也不被本卡认定为合规 Candidate 来源。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { assetRouteHandler } from '../assets/audit-service.js';
import {
  createCandidate, getCandidate, listCandidates, reverifyCandidate,
} from './candidate-service.js';
import { transformCandidate } from './transformation-service.js';
import { listReviews, reviewCandidate } from './review-service.js';
import { attachRegressionEvidence } from './regression-evidence.js';
import { handoffCandidate } from './handoff-service.js';
import { getCandidateWorkspace } from './candidate-workspace.js';

export function registerCandidateGovernanceRoutes(app: FastifyInstance, pool: Pool): void {
  app.post('/api/v1/candidates', assetRouteHandler(pool, (req) => createCandidate(pool, req)));
  app.get('/api/v1/candidates', assetRouteHandler(pool, (req) => listCandidates(pool, req)));
  app.get('/api/v1/candidates/:id', assetRouteHandler(pool, (req) => getCandidate(pool, req)));
  app.get('/api/v1/candidates/:id/workspace', assetRouteHandler(pool, (req) => getCandidateWorkspace(pool, req)));
  app.post('/api/v1/candidates/:id/reverify', assetRouteHandler(pool, (req) => reverifyCandidate(pool, req)));
  app.post('/api/v1/candidates/:id/transform', assetRouteHandler(pool, (req) => transformCandidate(pool, req)));
  app.get('/api/v1/candidates/:id/reviews', assetRouteHandler(pool, (req) => listReviews(pool, req)));
  app.post('/api/v1/candidates/:id/review', assetRouteHandler(pool, (req) => reviewCandidate(pool, req)));
  app.post('/api/v1/candidates/:id/regression-evidence', assetRouteHandler(pool, (req) => attachRegressionEvidence(pool, req)));
  app.post('/api/v1/candidates/:id/handoff', assetRouteHandler(pool, (req) => handoffCandidate(pool, req)));
}
