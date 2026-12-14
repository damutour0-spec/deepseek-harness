/**
 * EAAGP-001 S4 路由：Schema 定义、import 闭包、方向性验证与字段术语绑定。
 *
 * 与既有 `/api/v1/schema-studio/*`（草稿级 import/validate）和 `/api/v1/studio/*` 互不冲突；
 * 本模块是资产精确版本的治理入口。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { assetRouteHandler } from '../assets/audit-service.js';
import { createSchema, createSchemaVersion, getSchema, listSchemas } from './schema-service.js';
import { addSchemaImport, getSchemaImports } from './import-resolver.js';
import { createValidation, getValidation } from './validation-service.js';
import { createFieldBinding, listFieldBindings } from './field-binding-service.js';
import { getSchemaReleaseReference } from './schema-release-closure.js';

export function registerSchemaGovernanceRoutes(app: FastifyInstance, pool: Pool): void {
  app.post('/api/v1/schemas', assetRouteHandler(pool, (req) => createSchema(pool, req)));
  app.get('/api/v1/schemas', assetRouteHandler(pool, (req) => listSchemas(pool, req)));
  app.get('/api/v1/schemas/:id', assetRouteHandler(pool, (req) => getSchema(pool, req)));
  app.post('/api/v1/schemas/:id/versions', assetRouteHandler(pool, (req) => createSchemaVersion(pool, req)));
  app.get('/api/v1/schemas/:id/imports', assetRouteHandler(pool, (req) => getSchemaImports(pool, req)));
  app.get('/api/v1/schemas/:id/release-reference', assetRouteHandler(pool, (req) => getSchemaReleaseReference(pool, req)));
  app.post('/api/v1/schemas/:id/imports', assetRouteHandler(pool, (req) => addSchemaImport(pool, req)));
  app.post('/api/v1/schemas/:id/validate', assetRouteHandler(pool, (req) => createValidation(pool, req)));
  app.get('/api/v1/schemas/:id/field-bindings', assetRouteHandler(pool, (req) => listFieldBindings(pool, req)));
  app.post('/api/v1/schemas/:id/field-bindings', assetRouteHandler(pool, (req) => createFieldBinding(pool, req)));
  app.get('/api/v1/validations/:id', assetRouteHandler(pool, (req) => getValidation(pool, req)));
}
