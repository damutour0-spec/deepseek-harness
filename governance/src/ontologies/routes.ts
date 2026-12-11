/**
 * EAAGP-001 S5 路由：本体／术语／关系／import 闭包／映射评审／候选建议。
 *
 * 路径在 `/api/v1` 前缀内，与既有 `/api/v1/ontology-studio/*`（草稿级对象类型／属性／
 * 草稿级 term-mappings）互不冲突；本模块是精确版本的治理入口。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { assetRouteHandler } from '../assets/audit-service.js';
import { createOntology, getOntology, listOntologies } from './ontology-service.js';
import { createTerm, deprecateTerm, getTerm, listTerms } from './term-service.js';
import { createRelation, listRelations } from './relation-service.js';
import { addImport, getImportClosure, listImports } from './import-closure.js';
import { checkHardReference, createMapping, getMapping, listMappings, reviewMapping } from './mapping-service.js';
import {
  acceptCandidateSuggestion, createCandidateSuggestion, listCandidateSuggestions,
} from './candidate-service.js';

export function registerOntologyGovernanceRoutes(app: FastifyInstance, pool: Pool): void {
  // ==================== 本体 ====================
  app.post('/api/v1/ontologies', assetRouteHandler(pool, (req) => createOntology(pool, req)));
  app.get('/api/v1/ontologies', assetRouteHandler(pool, (req) => listOntologies(pool, req)));
  app.get('/api/v1/ontologies/:id', assetRouteHandler(pool, (req) => getOntology(pool, req)));

  // ==================== 术语 ====================
  app.get('/api/v1/ontologies/:id/terms', assetRouteHandler(pool, (req) => listTerms(pool, req)));
  app.post('/api/v1/ontologies/:id/terms', assetRouteHandler(pool, (req) => createTerm(pool, req)));
  app.get('/api/v1/ontology-terms/:termId', assetRouteHandler(pool, (req) => getTerm(pool, req)));
  app.post('/api/v1/ontology-terms/:termId/deprecate', assetRouteHandler(pool, (req) => deprecateTerm(pool, req)));

  // ==================== 关系 ====================
  app.get('/api/v1/ontologies/:id/relations', assetRouteHandler(pool, (req) => listRelations(pool, req)));
  app.post('/api/v1/ontologies/:id/relations', assetRouteHandler(pool, (req) => createRelation(pool, req)));

  // ==================== Import 闭包 ====================
  app.get('/api/v1/ontologies/:id/imports', assetRouteHandler(pool, (req) => listImports(pool, req)));
  app.post('/api/v1/ontologies/:id/imports', assetRouteHandler(pool, (req) => addImport(pool, req)));
  app.get('/api/v1/ontologies/:id/import-closure', assetRouteHandler(pool, (req) => getImportClosure(pool, req)));

  // ==================== 映射评审 ====================
  app.get('/api/v1/ontologies/:id/mappings', assetRouteHandler(pool, (req) => listMappings(pool, req)));
  app.post('/api/v1/ontologies/:id/mappings', assetRouteHandler(pool, (req) => createMapping(pool, req)));
  app.get('/api/v1/ontology-mappings/:mappingId', assetRouteHandler(pool, (req) => getMapping(pool, req)));
  app.post('/api/v1/ontology-mappings/:mappingId/reviews', assetRouteHandler(pool, (req) => reviewMapping(pool, req)));
  app.post('/api/v1/ontology-mappings/:mappingId/hard-reference-check', assetRouteHandler(pool, (req) => checkHardReference(pool, req)));

  // ==================== 自动候选（弱引用） ====================
  app.get('/api/v1/ontologies/:id/candidate-suggestions', assetRouteHandler(pool, (req) => listCandidateSuggestions(pool, req)));
  app.post('/api/v1/ontologies/:id/candidate-suggestions', assetRouteHandler(pool, (req) => createCandidateSuggestion(pool, req)));
  app.post('/api/v1/ontology-candidate-suggestions/:id/accept', assetRouteHandler(pool, (req) => acceptCandidateSuggestion(pool, req)));
}
