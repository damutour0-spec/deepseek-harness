/**
 * EAAGP-001 S7 路由：依赖边、授权依赖图／闭包、环检测与只读影响分析。
 * 不在本模块注册 `/api/v1/asset-dependencies` 或 `/api/v1/assets/:id/impact`（既有 S1／v1 入口保留）。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { assetRouteHandler } from '../assets/audit-service.js';
import { createDependency, listDependencies } from './dependency-service.js';
import { createDependencyClosure, getDependencyClosure, getDependencyGraph } from './closure-service.js';
import { detectGraphCycles } from './cycle-detector.js';
import { createImpactAnalysis, getImpactAnalysis, listImpactAnalyses } from './impact-analysis-service.js';

export function registerDependencyGovernanceRoutes(app: FastifyInstance, pool: Pool): void {
  app.post('/api/v1/dependencies', assetRouteHandler(pool, (req) => createDependency(pool, req)));
  app.get('/api/v1/dependencies', assetRouteHandler(pool, (req) => listDependencies(pool, req)));

  app.post('/api/v1/dependency-graph', assetRouteHandler(pool, (req) => createDependencyClosure(pool, req)));
  app.get('/api/v1/dependency-graph', assetRouteHandler(pool, (req) => getDependencyGraph(pool, req)));
  app.get('/api/v1/dependency-graph/cycle-detection', assetRouteHandler(pool, (req) => detectGraphCycles(pool, req)));
  app.get('/api/v1/dependency-closures/:id', assetRouteHandler(pool, (req) => getDependencyClosure(pool, req)));

  app.post('/api/v1/impact-analyses', assetRouteHandler(pool, (req) => createImpactAnalysis(pool, req)));
  app.get('/api/v1/impact-analyses', assetRouteHandler(pool, (req) => listImpactAnalyses(pool, req)));
  app.get('/api/v1/impact-analyses/:id', assetRouteHandler(pool, (req) => getImpactAnalysis(pool, req)));
}
