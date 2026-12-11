/**
 * EAAGP-PHASE2-P1 / P1-3：Knowledge 版本 + Index Build API（领域包装，复用 Asset V2）。
 *
 * 挂载点：`src/assets/routes.ts` 的 `registerAssetIdentityRoutes`（既有 index.ts 装配入口不变）。
 * 路径（契约 §8）：
 *   POST /api/v1/knowledge/assets/:assetId/versions        创建 eaagp.knowledge/v2 版本 + Document Manifest artifact
 *   GET  /api/v1/knowledge/assets/:assetId/versions        版本列表（只读视图）
 *   GET  /api/v1/knowledge/versions/:versionId             版本详情（digest 复算/artifact 绑定）
 *   POST /api/v1/knowledge/versions/:versionId/evaluate    技术评估（eaagp.knowledge/v2 digest 口径；
 *                                                          写入 asset_evaluation_runs + eval_status + EVALUATED）
 *   POST /api/v1/knowledge/versions/:versionId/index-builds 创建构建（Idempotency-Key 必填）
 *   GET  /api/v1/knowledge/versions/:versionId/index-builds 构建列表
 *   GET  /api/v1/knowledge/index-builds/:indexBuildId      构建详情（evidence 摘要）
 *   POST /api/v1/knowledge/index-builds/:indexBuildId/verify   验证探针
 *   POST /api/v1/knowledge/index-builds/:indexBuildId/publish  发布
 *   POST /api/v1/knowledge/index-builds/:indexBuildId/deprecate 废弃（需 reason）
 *   POST /api/v1/knowledge/index-builds/:indexBuildId/retrieve  Adapter/内部检索（P1-5 起统一走 Runtime Resolve）
 *
 * 兼容接线：既有 `POST /api/v1/assets/:id/versions` 若 body.schema.schemaVersion='eaagp.knowledge/v2'，
 * 由 preHandler 直接交给本模块（同一事务创建 artifact + 对齐 digest + FROZEN 事件），
 * 因此 knowledge.versions 是既有版本 API 的领域包装，不是第二套版本体系。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { assetRouteHandler, writeDenialAudit } from '../assets/audit-service.js';
import { actorOf, requestIdOf } from '../assets/identity.js';
import { KNOWLEDGE_ASSET_ID_PATTERN, KNOWLEDGE_SCHEMA_VERSION } from './knowledge-contract.js';
import { createKnowledgeVersion, getKnowledgeVersion, listKnowledgeVersions } from './knowledge-version.js';
import { evaluateKnowledgeVersion, requireKnowledgeEvaluateAccess } from './knowledge-evaluation.js';
import {
  createKnowledgeIndexBuild,
  deprecateKnowledgeIndexBuild,
  getKnowledgeIndexBuild,
  listKnowledgeIndexBuilds,
  publishKnowledgeIndexBuild,
  retrieveKnowledgeIndexBuild,
  verifyKnowledgeIndexBuild,
} from './index-build-service.js';

const ASSET_CREATE_PATH = '/api/v1/assets';
const GENERIC_FREEZE_PATH = /^\/api\/v1\/assets\/([^/]+)\/versions$/;

function sendKnowledgeError(req: any, reply: any, error: any): unknown {
  const status = Number(error?.status ?? 500);
  const requestId = requestIdOf(req);
  const body: Record<string, unknown> = {
    code: error?.code ?? 'INTERNAL',
    message: error?.message ?? 'knowledge route failed',
    requestId,
  };
  if (error?.decisionId) body.decisionId = error.decisionId;
  if (error?.details) body.details = error.details;
  return reply.code(Number.isFinite(status) && status >= 400 && status <= 599 ? status : 500).send({ error: body });
}

/**
 * 领域守卫：
 *   1) `POST /api/v1/assets` 且 kind='knowledge'：id 必须符合 `^knowledge\.[a-z0-9]...$`（契约 §2）；
 *   2) `POST /api/v1/assets/:id/versions` 且 schema 声明 eaagp.knowledge/v2：交给 Knowledge 版本服务
 *      （保证 artifact 与版本同事务，不产生「版本存在但 artifact 缺失」/ digest 不一致的行）。
 */
function installKnowledgeAssetGuards(app: FastifyInstance, pool: Pool): void {
  app.addHook('preHandler', async (req: any, reply: any) => {
    if (req.method !== 'POST') return;
    const path = String(req.url ?? '').split('?')[0];
    const body = (req.body ?? {}) as Record<string, unknown>;

    if (path === ASSET_CREATE_PATH && String(body.kind ?? '').trim().toLowerCase() === 'knowledge') {
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!KNOWLEDGE_ASSET_ID_PATTERN.test(id)) {
        return reply.code(422).send({
          error: {
            code: 'ASSET_TYPE_CONTENT_INVALID',
            message: 'knowledge asset id must match ^knowledge\\.[a-z0-9][a-z0-9._-]{1,120}$',
            requestId: requestIdOf(req),
            details: { domainCode: 'KNOWLEDGE_ASSET_ID_INVALID', assetId: id },
          },
        });
      }
      return;
    }

    const match = GENERIC_FREEZE_PATH.exec(path);
    if (!match) return;
    const schemaVersion = (body?.schema as any)?.schemaVersion;
    if (schemaVersion !== KNOWLEDGE_SCHEMA_VERSION) return;
    const assetId = decodeURIComponent(match[1]);
    try {
      const result = await createKnowledgeVersion(pool, req, { assetId });
      return reply.code(200).send(result.version);
    } catch (error: any) {
      if (error?.auditDenial) {
        try {
          error.decisionId = await writeDenialAudit(pool, req, error.auditDenial);
        } catch { /* 拒绝审计 best-effort，保持原错误 */ }
      }
      return sendKnowledgeError(req, reply, error);
    }
  });
}

export function registerKnowledgeRoutes(app: FastifyInstance, pool: Pool): void {
  installKnowledgeAssetGuards(app, pool);

  // ==================== Knowledge Version（复用 Asset V2 版本语义） ====================
  app.post('/api/v1/knowledge/assets/:assetId/versions', assetRouteHandler(pool, (req: any) =>
    createKnowledgeVersion(pool, req).then((result) => result.version)));
  app.get('/api/v1/knowledge/assets/:assetId/versions', assetRouteHandler(pool, (req: any) =>
    listKnowledgeVersions(pool, req)));
  app.get('/api/v1/knowledge/versions/:versionId', assetRouteHandler(pool, (req: any) =>
    getKnowledgeVersion(pool, req)));

  // Knowledge 版本技术评估门（content_digest = eaagp.knowledge/v2 契约 digest；与 legacy runAssetEvaluation 口径不同）。
  app.post('/api/v1/knowledge/versions/:versionId/evaluate', assetRouteHandler(pool, async (req: any) => {
    const versionId = String(req.params.versionId);
    const body = (req.body ?? {}) as Record<string, any>;
    const access = await requireKnowledgeEvaluateAccess(pool, req, versionId, body.tenantId);
    const actor = actorOf(req);
    return evaluateKnowledgeVersion(pool, {
      versionId,
      tenantId: access.tenantId,
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId: requestIdOf(req),
      datasetVersion: typeof body.datasetVersion === 'string' && body.datasetVersion.trim() ? body.datasetVersion.trim() : undefined,
      gateVersion: typeof body.gateVersion === 'string' && body.gateVersion.trim() ? body.gateVersion.trim() : undefined,
      reason: typeof body.reason === 'string' && body.reason.trim() ? body.reason.trim().slice(0, 500) : null,
      evaluationId: typeof body.id === 'string' && body.id.trim() ? body.id.trim() : undefined,
    });
  }));

  // ==================== Knowledge Index Build（Version 1:N Build） ====================
  app.post('/api/v1/knowledge/versions/:versionId/index-builds', assetRouteHandler(pool, async (req: any, reply: any) => {
    const result = await createKnowledgeIndexBuild(pool, req);
    return reply.code(result.created ? 201 : 200).send({ ...result.build, created: result.created, idempotentReplay: result.replayed });
  }));
  app.get('/api/v1/knowledge/versions/:versionId/index-builds', assetRouteHandler(pool, (req: any) =>
    listKnowledgeIndexBuilds(pool, req)));
  app.get('/api/v1/knowledge/index-builds/:indexBuildId', assetRouteHandler(pool, (req: any) =>
    getKnowledgeIndexBuild(pool, req)));
  app.post('/api/v1/knowledge/index-builds/:indexBuildId/verify', assetRouteHandler(pool, (req: any) =>
    verifyKnowledgeIndexBuild(pool, req)));
  app.post('/api/v1/knowledge/index-builds/:indexBuildId/publish', assetRouteHandler(pool, (req: any) =>
    publishKnowledgeIndexBuild(pool, req)));
  app.post('/api/v1/knowledge/index-builds/:indexBuildId/deprecate', assetRouteHandler(pool, (req: any) =>
    deprecateKnowledgeIndexBuild(pool, req)));
  // Adapter/内部检索；P1-5 统一走 Runtime Resolve（PDP + runtime_audit_event），本路由不对外承诺绕过 PDP。
  app.post('/api/v1/knowledge/index-builds/:indexBuildId/retrieve', assetRouteHandler(pool, (req: any) =>
    retrieveKnowledgeIndexBuild(pool, req)));
}
