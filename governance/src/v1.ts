// src/v1.ts —— v3.1 五层资产模型 + 岗位四对象 API（/api/v1 前缀）
// 五层：Asset(asset_definition) → AssetVersion(asset_version) → Variant → BuildArtifact → PackageRelease
// 岗位：RoleDefinition → RolePackage → BuildArtifact → PackageRelease
// 直接切换：新接口只认五层模型，旧单表 asset/preset 不再作为权威。
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { compileDshPackage, digestContent, loadDshToolBindings } from './compiler.js';
import { enqueueOutbox } from './outbox.js';
import { loadReleaseSigningConfig, signPackageRelease } from './release-signing.js';
import { assertArtifactApprovedEvaluation, freezeAssetVersion } from './asset-production.js';
import { skillContentPayloadFromSchema, stageVerifiedSkillBundle } from './skill-studio.js';
import { assetIdempotencyOnSend, assetIdempotencyPreHandler, isAssetRoute } from './idempotency.js';
import { createAssetDefinition, getAssetDetail, queryCatalog } from './assets/catalog-service.js';
import { assetRouteHandler, writeDenialAudit } from './assets/audit-service.js';
import { assertNoHardCycleInVersionClosures, assetTypeRequiresApproval, publishConsumingApproval, publishExistingAssetVersion, recordFrozenAssetVersionFacts } from './asset-lifecycle.js';
import { createVariant } from './variants/variant-service.js';
import { ASSET_ACTIONS } from './assets/identity.js';
import { retireAssetDefinition } from './assets/retirement.js';
import {
  assertRelatedVersionsInTenant,
  authorizeSubresource, isAssetAuthDisabled, principalTenantIds, relatedVersionIdsFrom,
} from './assets/subresource-boundary.js';
import {
  PACKAGE_RELEASE_TRANSITION_ACTION,
  approveGuardedPackageRelease,
  isPackageReleaseAuthDisabled,
  transitionGuardedPackageRelease,
} from './package-release-auth.js';
import { PACKAGE_RELEASE_ID_PATTERN } from './sec-approval-kinds.js';
import {
  ONTOLOGY_ROLE_PACKAGE_USAGE_TYPE,
  buildOntologyDependencyManifest,
  buildToolOnlyDependencyManifest,
  isExactOntologyAssetVersionId,
  isNativeExactOntologyVersionId,
  loadOntologyVersionForPackage,
  loadToolBindingsForRolePackage,
} from './ontology-delivery.js';
import { loadReferencedSchemaDigests } from './schemas/schema-release-closure.js';
import {
  claimedDigestOf,
  pinRolePackageComponents,
  rereadPinnedRolePackageAuthority,
} from './role-package-authority.js';

function digest(content: unknown): string {
  return digestContent(content);
}

function fail(reply: any, code: number, ecode: string, message: string, decisionId?: string) {
  const error: Record<string, unknown> = { code: ecode, message };
  if (decisionId) error.decisionId = decisionId;
  return reply.code(code).send({ error });
}

// 游标分页（keyset：按 id）
function page(rows: any[], limit: number) {
  const list = rows.slice(0, limit + 1);
  const hasMore = list.length > limit;
  const items = hasMore ? list.slice(0, limit) : list;
  return { items, nextCursor: hasMore ? items[items.length - 1]?.id ?? null : null };
}

// 通用列表查询（游标分页，keyset by id；tenantColumn 非 null 时按该列过滤 tenantId）
async function list(pool: Pool, table: string, req: any, tenantColumn: string | null = 'tenant_id') {
  const limit = Math.min(Number((req.query as any).limit ?? 50), 100);
  const cursor = (req.query as any).cursor as string | undefined;
  const tenantId = (req.query as any).tenantId as string | undefined;
  const args: unknown[] = [limit + 1];
  let sql = `SELECT * FROM ${table} WHERE 1=1`;
  if (tenantColumn && tenantId) { args.push(tenantId); sql += ` AND ${tenantColumn} = $${args.length}`; }
  if (cursor) { args.push(cursor); sql += ` AND id > $${args.length}`; }
  sql += ' ORDER BY id LIMIT $1';
  const { rows } = await pool.query(sql, args);
  return page(rows, limit);
}

async function listVariants(pool: Pool, req: any, tenants: string[] | null) {
  // GAPA-R1-03：variant 表本身没有 tenant 列，跨租户可见性必须按所属 asset_definition 下推到 SQL。
  const limit = Math.min(Number((req.query as any).limit ?? 50), 100);
  const cursor = (req.query as any).cursor as string | undefined;
  const args: unknown[] = [limit + 1];
  let sql = `SELECT v.* FROM variant v JOIN asset_definition ad ON ad.id = v.asset_id WHERE 1=1`;
  if (tenants) { args.push(tenants); sql += ` AND ad.tenant_id = ANY($${args.length}::text[])`; }
  if (cursor) { args.push(cursor); sql += ` AND v.id > $${args.length}`; }
  sql += ' ORDER BY v.id LIMIT $1';
  const { rows } = await pool.query(sql, args);
  return page(rows, limit);
}

export function registerV1(app: FastifyInstance, pool: Pool) {
  // C2-11（QA N-1）：续租端点路径判定（参考 idempotency.ts 的 isAssetRoute 写法）。
  // 续租幂等的作用域是 (tenantId, sessionId, key)，唯一权威在 delivery/lease-renewal.ts 的
  // 路由级 canonical 六段键；v1.ts 的旧全局钩子对该端点必须既不回放也不记账。
  const delivLeaseRenewPath = /^\/api\/v1\/market\/sessions\/[^/]+\/lease\/renew$/;
  const isDeliveryLeaseRenewRoute = (req: { url?: string }): boolean => {
    const path = String(req.url ?? '').split('?')[0];
    return delivLeaseRenewPath.test(path);
  };

  // task-46（QA N-2，与 C2-11 同类）：E-01 建会话端点（POST /api/v1/market/sessions）。
  // 该端点的幂等唯一权威是 delivery/session-api.ts 的 canonical 会话幂等：
  //   market_session (tenant_id, idempotency_key) + create_request_digest ——
  //   同键同载荷 200 + Idempotent-Replay 重放，同键异载荷 409 IDEMPOTENT_CONFLICT。
  // 旧全局钩子（key 全局、不比较载荷/路由）不得抢先回放或记账，否则会把首响应
  // 跨载荷/跨路由返回给客户端。只按**完整路径**精确匹配这一个端点，不放宽全局；
  // E-03 ready、续租等其它路由的幂等归属保持不变（续租见上方 C2-11）。
  const delivSessionCreatePath = '/api/v1/market/sessions';
  const isDeliverySessionCreateRoute = (req: { url?: string }): boolean => {
    const path = String(req.url ?? '').split('?')[0];
    return path === delivSessionCreatePath;
  };

  // C2-11（QA N-1/Q11）：续租 Key 跨会话复用必须确定性 409。
  // 路由级作用域含 sessionId，同一 Key 换 session 会被视为新作用域而“正常续租另一会话”；
  // 旧缺陷则是回放他会话响应。这里只读 canonical `idempotency_record` 做隔离判定，
  // 不回放、不写入、不参与同作用域的 REPLAY/REUSED 裁决（那些仍完全由路由负责）。
  //
  // C2-13（QA O-3）：本 guard 只是顺序复用请求的**快速失败**路径，其「先读后判」在并发下
  // 不是权威。权威判定在 delivery/lease-renewal.ts 的 beginLeaseRenewalIdempotency：
  // 「跨会话判定 + canonical 首记录写入」在同一把键级 `pg_advisory_xact_lock` 内完成，
  // 并发同 Key 的两会话由数据库串行化，恰好一个成功、另一个 409。
  // 两处判定口径必须保持一致（续租路由 LIKE + route_template 排除自身）。
  const rejectLeaseRenewKeyFromOtherSession = async (req: any, reply: any) => {
    const rawKey = req.headers['idempotency-key'];
    const key = Array.isArray(rawKey) ? rawKey[0] : rawKey;
    if (typeof key !== 'string' || !key.trim()) return;
    const sessionId = typeof req.params?.sessionId === 'string' ? req.params.sessionId : '';
    if (!sessionId) return;
    const auth = req.auth ?? {};
    const actorId = typeof auth.nodeId === 'string' && auth.nodeId ? auth.nodeId : `dev:${auth.userId ?? 'local'}`;
    const tenantId = typeof auth.tenantId === 'string' && auth.tenantId ? auth.tenantId : null;
    const routeTemplate = `/api/v1/market/sessions/${sessionId}/lease/renew`;
    // tenant 通常来自 mTLS 节点身份；以 (tenant_id, actor_kind, actor_id, method) 为索引前缀
    // （idempotency_record_scope_key）避免全表扫描。仅本机 AUTH_DISABLED 缺 tenant 时退化为
    // 按 actor+key 过滤（开发模式，数据量小）。
    const { rows } = tenantId
      ? await pool.query(
        `SELECT 1 FROM idempotency_record
          WHERE tenant_id=$1 AND actor_kind='node' AND actor_id=$2 AND method='POST' AND idempotency_key=$3
            AND route_template LIKE '/api/v1/market/sessions/%/lease/renew'
            AND route_template <> $4
          LIMIT 1`,
        [tenantId, actorId, key.trim(), routeTemplate],
      )
      : await pool.query(
        `SELECT 1 FROM idempotency_record
          WHERE actor_kind='node' AND actor_id=$1 AND method='POST' AND idempotency_key=$2
            AND route_template LIKE '/api/v1/market/sessions/%/lease/renew'
            AND route_template <> $3
          LIMIT 1`,
        [actorId, key.trim(), routeTemplate],
      );
    if (!rows[0]) return;
    return reply.code(409).send({
      error: {
        code: 'IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_PAYLOAD',
        message: 'the Idempotency-Key was already used to renew another session lease',
        requestId: String(req.id ?? 'lease-renew'),
        details: { idempotencyKey: key.trim() },
      },
    });
  };

  // 幂等（Idempotency-Key）：POST 且带 key 时，已处理则直接返回首结果。
  // 注意：这是全平台旧钩子（request_idempotency，key 全局），按 X-5 / P0-2 **保持原行为**，
  // 仅把 001 的 /api/v1/assets* 前缀让给 idempotency.ts 的 SEC-ADR-09 六段键记录，
  // 把 DELIV 续租端点让给路由级会话作用域幂等（C2-11），
  // 以及把 E-01 建会话端点让给 canonical 会话幂等（task-46）；
  // 其他路由（RBR/SEC/MKT/DELIV/RUN…）继续使用旧键空间，直到 003 enforce 波次。
  const isPrbScopedRoute = (req: { url: string }) => {
    const path = req.url.split('?')[0];
    return path.startsWith('/api/v1/pad/') || path.startsWith('/api/v1/embed/') || path.startsWith('/api/v1/im/');
  };

  app.addHook('preHandler', async (req, reply) => {
    if (req.method !== 'POST') return;
    if (isDeliveryLeaseRenewRoute(req)) return rejectLeaseRenewKeyFromOtherSession(req, reply);
    if (isDeliverySessionCreateRoute(req)) return;
    if (isAssetRoute(req)) return;
    if (isPrbScopedRoute(req)) return;
    const key = req.headers['idempotency-key'] as string | undefined;
    if (!key) return;
    const { rows } = await pool.query('SELECT response FROM request_idempotency WHERE key=$1', [key]);
    if (rows[0]) {
      const r = rows[0].response;
      return reply.code(r?.status ?? 200).send(r?.body);
    }
  });
  app.addHook('onSend', async (req, reply, payload) => {
    if (req.method !== 'POST') return payload;
    if (isDeliveryLeaseRenewRoute(req)) return payload;
    if (isDeliverySessionCreateRoute(req)) return payload;
    if (isAssetRoute(req)) return payload;
    if (isPrbScopedRoute(req)) return payload;
    const key = req.headers['idempotency-key'] as string | undefined;
    if (!key) return payload;
    const status = reply.raw.statusCode ?? reply.statusCode;
    if (status < 200 || status >= 300) return payload;
    let body: unknown = payload;
    if (typeof payload === 'string') { try { body = JSON.parse(payload); } catch {} }
    await pool.query('INSERT INTO request_idempotency (key, response) VALUES ($1,$2) ON CONFLICT (key) DO NOTHING', [key, { status, body }]);
    return payload;
  });

  // 001 资产前缀：canonical IdempotencyRecord（六段键，独立于旧全局键空间）。
  app.addHook('preHandler', assetIdempotencyPreHandler(pool));
  app.addHook('onSend', assetIdempotencyOnSend(pool));

  // ==================== 资产 Asset + AssetVersion ====================
  // S1：创建保留 tags/source/license/canonicalKind，租户从认证上下文派生；目录走服务端筛选与稳定游标。
  app.post('/api/v1/assets', assetRouteHandler(pool, (req) => createAssetDefinition(pool, req)));

  app.get('/api/v1/assets', assetRouteHandler(pool, (req) => queryCatalog(pool, req)));

  app.get('/api/v1/assets/:id', assetRouteHandler(pool, (req) => getAssetDetail(pool, req)));

  // 兼容入口与 Draft 冻结共用同一不可变版本、秘密扫描和精确依赖校验。
  app.post('/api/v1/assets/:id/versions', async (req, reply) => {
    const { id } = req.params as any;
    const b = req.body as any;
    const asset = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [id])).rows[0];
    if (!asset) return fail(reply, 404, 'ASSET_NOT_FOUND', 'asset not found');
    const content = { schema: b.schema ?? null, deps: b.deps ?? [], acl: b.acl ?? {}, source: b.source ?? {} };
    if (!isAssetAuthDisabled()) {
      try {
        await authorizeSubresource(pool, req, {
          action: ASSET_ACTIONS.versionFreeze,
          effect: 'write',
          resourceType: 'asset_version',
          resourceId: `${id}@${typeof b.version === 'string' ? b.version : ''}`,
          routeTemplate: '/api/v1/assets/:id/versions',
          pdpResource: `asset-version:${id}`,
          objectTenantId: asset.tenant_id,
          assetId: asset.id,
          assetRow: asset,
          permissionLevel: 'MAINTAIN',
          notFoundCode: 'ASSET_NOT_FOUND',
          notFoundMessage: 'asset not found',
        });
        await assertRelatedVersionsInTenant(pool, asset.tenant_id, relatedVersionIdsFrom(content.deps));
      } catch (error: any) {
        return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'error', error.decisionId);
      }
    }
    let verifiedSkillBundle;
    try {
      if (asset.kind === 'skill') verifiedSkillBundle = stageVerifiedSkillBundle(skillContentPayloadFromSchema(content.schema));
    } catch (error: any) {
      return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'error', error.decisionId);
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const created = await freezeAssetVersion(client, { assetId: id, version: b.version, content, createdBy: process.env.AUTH_DISABLED === 'true' ? (b.createdBy ?? 'dev') : (req as any).auth?.userId, verifiedSkillBundle });
      // GAPA-R3-01.TXN：冻结投影 + 生命周期事件 + 业务审计 + Outbox 与版本行同一事务提交。
      await recordFrozenAssetVersionFacts(client, req, created.id);
      await client.query('COMMIT');
      return created;
    } catch (error: any) {
      await client.query('ROLLBACK').catch(() => {});
      return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'error', error.decisionId);
    } finally { client.release(); }
  });

  // 发布只接受同 digest 的真实技术评估结果，不再直接改写 eval_status。
  app.post('/api/v1/assets/:id/versions/:version/publish', async (req, reply) => {
    const { id, version } = req.params as any;
    const current = await pool.query('SELECT * FROM asset_version WHERE asset_id=$1 AND version=$2', [id, version]);
    const assetVersion = current.rows[0];
    if (!assetVersion) return fail(reply, 404, 'VERSION_NOT_FOUND', 'version not found');
    if (!isAssetAuthDisabled()) {
      try {
        const asset = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [id])).rows[0];
        if (!asset) return fail(reply, 404, 'VERSION_NOT_FOUND', 'version not found');
        await authorizeSubresource(pool, req, {
          action: ASSET_ACTIONS.versionPublish,
          effect: 'write',
          resourceType: 'asset_version',
          resourceId: assetVersion.id,
          routeTemplate: '/api/v1/assets/:id/versions/:version/publish',
          pdpResource: `asset-version:${assetVersion.id}`,
          objectTenantId: asset.tenant_id,
          assetId: asset.id,
          assetRow: asset,
          versionId: assetVersion.id,
          permissionLevel: 'MAINTAIN',
          notFoundCode: 'VERSION_NOT_FOUND',
          notFoundMessage: 'version not found',
        });
      } catch (error: any) {
        return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'error', error.decisionId);
      }
    }
    // EAAGP-001 S2：已废弃版本不能再发布（生命周期单向 ACTIVE → DEPRECATED）。
    if (assetVersion.status === 'DEPRECATED') return fail(reply, 409, 'ASSET_VERSION_DEPRECATED', `version ${assetVersion.id} is deprecated${assetVersion.replaced_by_version_id ? `; use ${assetVersion.replaced_by_version_id}` : ''}`);
    const evaluation = await pool.query("SELECT id FROM asset_evaluation_runs WHERE asset_version_id=$1 AND content_digest=$2 AND status='passed' ORDER BY finished_at DESC LIMIT 1", [assetVersion.id, assetVersion.content_digest]);
    if (!evaluation.rows[0] || assetVersion.eval_status !== 'passed') return fail(reply, 409, 'ASSET_EVALUATION_REQUIRED', 'a passed evaluation for this exact asset digest is required before publish');
    const assetForPolicy = (await pool.query('SELECT asset_type_code FROM asset_definition WHERE id=$1', [id])).rows[0];
    if (await assetTypeRequiresApproval(pool, assetVersion.asset_type_code ?? assetForPolicy?.asset_type_code)) {
      const body = (req.body ?? {}) as any;
      const approvalId = typeof body?.approvalId === 'string' ? body.approvalId.trim() : '';
      if (!approvalId) return fail(reply, 409, 'ASSET_APPROVAL_REQUIRED', 'this asset type requires an approval before publish');
      try {
        return await publishConsumingApproval(pool, req, {
          versionId: assetVersion.id,
          approvalId,
          approverId: typeof body?.approverId === 'string' ? body.approverId : null,
          evaluationRunId: evaluation.rows[0].id,
        });
      } catch (error: any) {
        let decisionId = error?.decisionId as string | undefined;
        if (error?.auditDenial) decisionId = await writeDenialAudit(pool, req, error.auditDenial) ?? undefined;
        return fail(reply, error?.status ?? 500, error?.code ?? 'INTERNAL', error?.message ?? 'error', decisionId);
      }
    }
    try {
      return await publishExistingAssetVersion(pool, req, {
        versionId: assetVersion.id,
        evaluationRunId: evaluation.rows[0].id,
      });
    } catch (error: any) {
      return fail(reply, error?.status ?? 500, error?.code ?? 'INTERNAL', error?.message ?? 'error', error?.decisionId);
    }
  });

  app.post('/api/v1/assets/:id/deprecate', async (req, reply) => {
    const { id } = req.params as any;
    const asset = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [id])).rows[0];
    if (!asset) return fail(reply, 404, 'ASSET_NOT_FOUND', 'asset not found');
    if (!isAssetAuthDisabled()) {
      try {
        const decision = await authorizeSubresource(pool, req, {
          action: ASSET_ACTIONS.versionDeprecate,
          effect: 'write',
          resourceType: 'asset_definition',
          resourceId: asset.id,
          routeTemplate: '/api/v1/assets/:id/deprecate',
          pdpResource: `asset-version:${asset.id}`,
          objectTenantId: asset.tenant_id,
          assetId: asset.id,
          assetRow: asset,
          permissionLevel: 'MAINTAIN',
          notFoundCode: 'ASSET_NOT_FOUND',
          notFoundMessage: 'asset not found',
          // 成功审计由 retireAssetDefinition 里的生命周期事件配对写入，避免只留下授权审计。
          auditSuccess: false,
        });
        try {
          return await retireAssetDefinition(pool, req, id, decision);
        } catch (error: any) {
          const body: Record<string, unknown> = {
            code: error?.code ?? 'INTERNAL',
            message: error?.message ?? 'error',
          };
          if (error?.decisionId) body.decisionId = error.decisionId;
          if (error?.details) body.details = error.details;
          return reply.code(error?.status ?? 500).send({ error: body });
        }
      } catch (error: any) {
        return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'error', error.decisionId);
      }
    }
    try {
      return await retireAssetDefinition(pool, req, id, null);
    } catch (error: any) {
      const body: Record<string, unknown> = {
        code: error?.code ?? 'INTERNAL',
        message: error?.message ?? 'error',
      };
      if (error?.details) body.details = error.details;
      return reply.code(error?.status ?? 500).send({ error: body });
    }
  });

  // ==================== Variant 派生 ====================
  // EAAGP-001 S6：same-asset / kind / 白名单 / parent digest / revision 统一由 variant-service 校验；
  // 错误码保持 S2 兼容（ASSET_VERSION_DEPRECATED 等）。
  app.post('/api/v1/variants', assetRouteHandler(pool, (req) => createVariant(pool, req)));
  app.get('/api/v1/variants', async (req, reply) => {
    // GAPA-R1-03：ast.variant.read 已登记。认证开启时先取真实 Decision；允许与拒绝都写
    // authorization_decisions + asset_audit_event。列表按 Principal 租户下推，不返回他租户行。
    try {
      const tenants = principalTenantIds(req);
      if (!isAssetAuthDisabled()) {
        await authorizeSubresource(pool, req, {
          action: ASSET_ACTIONS.variantRead,
          effect: 'read',
          resourceType: 'variant',
          resourceId: '*',
          routeTemplate: '/api/v1/variants',
          pdpResource: 'asset-variant:*',
          objectTenantId: tenants?.[0] ?? 'unknown',
          permissionLevel: 'VIEW',
          notFoundCode: 'VARIANT_NOT_FOUND',
          notFoundMessage: 'variant not found',
        });
      }
      return listVariants(pool, req, tenants);
    } catch (error: any) {
      return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'error', error.decisionId);
    }
  });

  // ==================== 岗位 RoleDefinition + RolePackage ====================
  app.post('/api/v1/roles', async (req, reply) => {
    const b = req.body as any;
    if (!b.id || !b.name) return fail(reply, 400, 'ROLE_FIELDS_REQUIRED', 'id/name are required');
    try {
      const { rows } = await pool.query(
        'INSERT INTO role_definition (id, name, description, owner, tenant_id) VALUES ($1,$2,$3,$4,$5) RETURNING *',
        [b.id, b.name, b.description ?? null, b.owner ?? null, b.tenantId ?? 'default'],
      );
      return rows[0];
    } catch (error: any) {
      // B9：唯一约束冲突不得冒成 Fastify 500（constraint 名随 23505 返回）。
      if (error?.code === '23505') {
        const constraint = String(error?.constraint ?? '');
        if (constraint.includes('role_definition_tenant_role_key_uq')) {
          return fail(reply, 409, 'ROLE_KEY_CONFLICT', 'roleKey already exists in this tenant');
        }
        return fail(reply, 409, 'ROLE_ALREADY_EXISTS', 'a RoleDefinition with this id already exists');
      }
      throw error;
    }
  });
  app.get('/api/v1/roles', async (req) => list(pool, 'role_definition', req));

  // 组装岗位包：所有非空生产引用必须固定到已评估、已发布的精确 AssetVersion。
  // P0-4b：`assets.ontologies` 走原生路径（严格 P0-3 精确 ID：assetv.../UUID；拒绝 @ 形态），
  // 校验 frozen/evaluated/published、类型、租户、compiledDigest 自洽与 toolRefs 绑定。
  // GAPC-P0-02：带 ontology 的新包把每一项钉到 P0-01 读模型，闭包写入 dependency_manifest。
  // 无 ontologies 时不写该列（NULL），content_digest 仍只覆盖 assets/policies/evaluation。
  // 请求自报 digest 只用于比对；对不上、@latest、废弃、缺本体闭包都不插入。
  app.post('/api/v1/roles/:id/packages', async (req, reply) => {
    const { id } = req.params as any;
    const b = req.body as any;
    if (!b.versionLabel) return fail(reply, 400, 'VERSION_LABEL_REQUIRED', 'versionLabel is required');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const role = await client.query('SELECT tenant_id FROM role_definition WHERE id=$1', [id]);
      if (!role.rows[0]) throw { status: 404, code: 'ROLE_NOT_FOUND', message: 'role not found' };
      const roleTenantId = String(role.rows[0].tenant_id ?? 'default');
      const rawOntologies = b.assets?.ontologies;
      if (rawOntologies !== undefined && !Array.isArray(rawOntologies)) {
        throw { status: 422, code: 'ONTOLOGY_REFERENCES_INVALID', message: 'assets.ontologies must be an array of {assetId, assetVersionId, required?}' };
      }
      // P0-4b：只有“携带 ontologies 的组包”才放宽四个既有数组的精确版本形态（P0-3 assetv/UUID），
      // 因为 Ontology 的 L3 toolRefs 闭包按 P0-3 精确工具版本固定；无 ontologies 时保持既有 @ 语义不变。
      const ontologyAwareComposition = Array.isArray(rawOntologies) && rawOntologies.length > 0;
      const assets: Record<string, any> = {
        skills: b.assets?.skills ?? [], tools: b.assets?.tools ?? [],
        knowledge: b.assets?.knowledge ?? [], contexts: b.assets?.contexts ?? [],
      };
      const resolvedReferences: Array<{ versionId: string; usageType: string; assetId: string; claimedDigest: string | null }> = [];
      for (const [usageType, references] of Object.entries(assets)) {
        for (const reference of references as any[]) {
          const versionId = typeof reference === 'string' ? reference : reference.versionId;
          const exactVersion = ontologyAwareComposition
            ? isExactOntologyAssetVersionId(versionId)
            : typeof versionId === 'string' && versionId.includes('@');
          if (!exactVersion || (typeof versionId === 'string' && /@(latest|stable)$/i.test(versionId))) throw { status: 422, code: 'EXACT_ASSET_VERSION_REQUIRED', message: `${usageType} references must use exact AssetVersion IDs` };
          const target = await client.query(`SELECT av.asset_id, av.eval_status, av.status AS version_status, av.lifecycle_state, av.replaced_by_version_id, ad.status FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`, [versionId]);
          if (!target.rows[0]) throw { status: 422, code: 'ASSET_VERSION_NOT_FOUND', message: `${versionId} not found` };
          if (reference.assetId && reference.assetId !== target.rows[0].asset_id) throw { status: 422, code: 'ASSET_VERSION_MISMATCH', message: `${versionId} does not belong to ${reference.assetId}` };
          // EAAGP-001 S2 引用保护：新组包不能引用已废弃版本；历史 RolePackage 仍保留原 digest。
          if (target.rows[0].version_status === 'DEPRECATED' || target.rows[0].lifecycle_state === 'DEPRECATED') throw { status: 409, code: 'ASSET_VERSION_DEPRECATED', message: `${versionId} is deprecated${target.rows[0].replaced_by_version_id ? `; use ${target.rows[0].replaced_by_version_id}` : ''}` };
          if (target.rows[0].eval_status !== 'passed' || target.rows[0].status !== 'active') throw { status: 409, code: 'ASSET_VERSION_NOT_PUBLISHED', message: `${versionId} must pass evaluation and be published before production composition` };
          resolvedReferences.push({
            versionId,
            usageType,
            assetId: String(target.rows[0].asset_id),
            claimedDigest: claimedDigestOf(reference),
          });
        }
      }

      // P0-4b：ontology 精确版本（assetv.../UUID）。未提供/空数组 → 不写 assets.ontologies，保持基线 digest。
      const resolvedOntologies: Array<Record<string, unknown>> = [];
      if (Array.isArray(rawOntologies) && rawOntologies.length) {
        const { boundToolRefs } = await loadToolBindingsForRolePackage(client, assets);
        const seenOntologyVersions = new Set<string>();
        for (const raw of rawOntologies) {
          const versionId = typeof raw === 'string' ? raw : (raw?.assetVersionId ?? raw?.versionId);
          if (!isNativeExactOntologyVersionId(versionId)) {
            throw { status: 422, code: 'ONT_EXACT_DEPENDENCY_REQUIRED', message: 'assets.ontologies[].assetVersionId must be an exact P0-3 AssetVersion ID (assetv.../UUID); assetId@version is not accepted' };
          }
          if (seenOntologyVersions.has(versionId)) {
            throw { status: 422, code: 'ASSET_VERSION_MISMATCH', message: `duplicate ontology reference ${versionId}` };
          }
          seenOntologyVersions.add(versionId);
          // 复用 P0-4 校验：类型/租户/未废弃/frozen（compiled_digest+ontology_spec）/digest 自洽/evaluated/published。
          const ontology = await loadOntologyVersionForPackage(client, {
            ...(raw && typeof raw === 'object' ? raw : {}),
            versionId,
          }, roleTenantId);
          const unbound = ontology.toolRefs.filter((toolRef) => !boundToolRefs.has(toolRef));
          if (unbound.length) {
            throw { status: 422, code: 'ONT_TOOL_REF_UNBOUND', message: `ontology ${versionId} declares toolRefs not bound by RolePackage tools: ${unbound.join(', ')}` };
          }
          resolvedOntologies.push({
            assetId: ontology.assetId,
            versionId: ontology.versionId,
            compiledDigest: ontology.compiledDigest,
            schemaVersion: ontology.schemaVersion,
            ...(raw && typeof raw === 'object' && raw.required === false ? { required: false } : {}),
          });
        }
        resolvedOntologies.sort((left, right) => String(left.assetId).localeCompare(String(right.assetId)));
        assets[ONTOLOGY_ROLE_PACKAGE_USAGE_TYPE] = resolvedOntologies;
      }

      // GAPC-P0-02：带 ontology 时每一项（含本体）必须经 P0-01 对上 Release ID 与 Digest。
      // 自报 digest 只作比对。闭包不齐、digest 不符、未发布、已废弃都不插入。
      // 无 ontology 的旧组包路径不写 dependency_manifest，content_digest 公式不变。
      // 若这类请求自带 digest，仍用同一读模型比对，对不上就不插入。
      let dependencyManifest: unknown = null;
      const pinReferences = resolvedReferences.map((reference) => ({
        usageType: reference.usageType,
        releaseId: reference.versionId,
        assetId: reference.assetId,
        claimedDigest: reference.claimedDigest,
      }));
      if (Array.isArray(rawOntologies) && rawOntologies.length) {
        const pinned = await pinRolePackageComponents(client, {
          tenantId: roleTenantId,
          references: pinReferences,
          ontologies: resolvedOntologies.map((ontology) => ({
            releaseId: String(ontology.versionId),
            assetId: String(ontology.assetId),
            claimedDigest: typeof ontology.compiledDigest === 'string' ? ontology.compiledDigest : null,
          })),
          requireOntologyClosure: true,
        });
        dependencyManifest = pinned.dependencyManifest;
      } else {
        const claimed = pinReferences.filter((reference) => reference.claimedDigest);
        if (claimed.length) {
          await pinRolePackageComponents(client, {
            tenantId: roleTenantId,
            references: claimed,
            ontologies: [],
            requireOntologyClosure: false,
          });
        }
      }

      const policies = b.policies ?? {};
      const evaluation = b.evaluation ?? {};
      const d = digest({ assets, policies, evaluation });
      const inserted = await client.query(
        `INSERT INTO role_package (id, role_id, version_label, runtime_requirements, assets, policies, evaluation, content_digest, dependency_manifest)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [`${id}@${b.versionLabel}`, id, b.versionLabel, b.runtimeRequirements ?? {}, assets, policies, evaluation, d, dependencyManifest],
      );
      for (const reference of resolvedReferences) {
        await client.query('INSERT INTO role_package_assets (role_package_id, asset_version_id, usage_type) VALUES ($1,$2,$3)', [inserted.rows[0].id, reference.versionId, reference.usageType]);
      }
      // P0-4b 已知偏差（契约 §8.1(5)）：ontology 只固定进 role_package.assets.ontologies（声明式），
      // 暂不写 role_package_assets 行——asset-production.ts 的 declaredAssetTotal 不统计 ontologies，
      // 且 USAGE_TYPE_TO_ENTRY 无 ontologies 映射（该文件本卡禁止修改）；写入行会让
      // runArtifactEvaluation 闭包 CLOSURE_DECLARED_ASSETS_MISMATCH，并让 ReleaseManifest 基础签发
      // 422 MF_ENTRY_TYPE_UNSUPPORTED。因此 declaredAssetTotal 与 role_package_assets 行数保持一致
      // （都排除 ontologies）；待 asset-production.ts 放开后补行写入 + 计数维度 + usage type 映射。
      await client.query('COMMIT');
      return inserted.rows[0];
    } catch (error: any) {
      await client.query('ROLLBACK').catch(() => {});
      return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'error');
    } finally { client.release(); }
  });
  app.get('/api/v1/role-packages', async (req) => list(pool, 'role_package', req, null));

  // ==================== BuildArtifact ====================
  // P1-10：BuildArtifact 固定 KNOWLEDGE/CONTEXT 的精确版本 + content_digest（与 ReleaseManifest 生产者同源）。
  // 只读采集 role_package_assets（usage_type ∈ knowledge/contexts），空则不加键——保持基线 `{ patch }` 字节不变。
  async function buildKnowledgeContextDependencyManifest(db: Pool, rolePackageId: string): Promise<Record<string, unknown>> {
    const rows = (await db.query(
      `SELECT rpa.usage_type, av.id AS asset_version_id, av.asset_id, av.version, av.content_digest
         FROM role_package_assets rpa
         JOIN asset_version av ON av.id = rpa.asset_version_id
        WHERE rpa.role_package_id=$1 AND rpa.usage_type IN ('knowledge','contexts')
        ORDER BY rpa.usage_type, av.id`,
      [rolePackageId],
    )).rows;
    if (!rows.length) return {};
    const bucket = (usageType: string) => rows
      .filter((row: any) => row.usage_type === usageType)
      .map((row: any) => ({
        assetId: row.asset_id,
        assetVersionId: row.asset_version_id,
        version: row.version,
        digest: row.content_digest,
      }));
    const knowledge = bucket('knowledge');
    const contexts = bucket('contexts');
    return {
      ...(knowledge.length ? { knowledge } : {}),
      ...(contexts.length ? { contexts } : {}),
    };
  }

  // P0-4b：RolePackage 声明了 assets.ontologies 时，dependency_manifest 追加 ontology + tool 的精确
  // 版本/digest/executionMode（P0-4 契约 §6.2 形状 + closureDigest，闭包校验失败即拒绝构建）；
  // 无 ontologies 时 dependency_manifest 保持基线 `{ patch }`，构建行为/摘要完全不变。
  app.post('/api/v1/build-artifacts', async (req, reply) => {
    const b = req.body as any;
    if (!b.rolePackageId) return fail(reply, 400, 'ROLE_PACKAGE_REQUIRED', 'rolePackageId is required');
    const rp = await pool.query('SELECT * FROM role_package WHERE id=$1', [b.rolePackageId]);
    if (!rp.rows[0]) return fail(reply, 404, 'ROLE_PACKAGE_NOT_FOUND', 'role package not found');
    const compilerVersion = b.compilerVersion ?? 'dsh-compiler-0.2.0';
    const runtimeVersion = b.runtimeVersion ?? '0.2.1-rc.2';
    const declaredOntologies = Array.isArray(rp.rows[0].assets?.ontologies) ? rp.rows[0].assets.ontologies : [];
    let out;
    let dependencyManifest: Record<string, unknown>;
    try {
      const toolBindings = await loadDshToolBindings(pool, rp.rows[0].id);
      const knowledgeContext = await buildKnowledgeContextDependencyManifest(pool, rp.rows[0].id);
      // P1-BA-KD：knowledge 精确依赖（id@version+digest）参与 contentDigest；非空时进入 v2 口径。
      const knowledgeDependencies = Array.isArray((knowledgeContext as any).knowledge)
        ? (knowledgeContext as any).knowledge
        : [];
      // ADR-0024：ontology 精确依赖先解析为闭包，再作为同一份投影传入编译；非空时 contentDigest 进入 v3。
      const ontologyClosure = declaredOntologies.length
        ? await buildOntologyDependencyManifest(pool, rp.rows[0].id)
        : null;
      const ontologyDependencies = Array.isArray(ontologyClosure?.ontologies) ? ontologyClosure!.ontologies : [];
      out = compileDshPackage(rp.rows[0], compilerVersion, runtimeVersion, toolBindings, knowledgeDependencies, ontologyDependencies);
      // P1-C2：tools 闭包不再依赖 ontology 声明；无 ontology 但有 assets.tools 时写同形状 tools（无 tools 时保持 {patch}）。
      const toolOnlyManifest = declaredOntologies.length
        ? null
        : await buildToolOnlyDependencyManifest(pool, rp.rows[0].id);
      const digestSchema = out.contentDigestSchema ? { contentDigestSchema: out.contentDigestSchema } : {};
      dependencyManifest = declaredOntologies.length
        ? { patch: out.patch, ...digestSchema, ...ontologyClosure!, ...knowledgeContext }
        : { patch: out.patch, ...digestSchema, ...(toolOnlyManifest ?? {}), ...knowledgeContext };
      // Schema digest 只追加进 manifest。无引用时不加键，content_digest 仍由 compileDshPackage 决定。
      const schemaDigests = await loadReferencedSchemaDigests(pool, rp.rows[0].id);
      if (schemaDigests.length) dependencyManifest = { ...dependencyManifest, schemas: schemaDigests };
      // GAPC-P0-02：已钉住的包在构建前再读一次 A。digest 取这次读模型的返回值。
      // 旧包 dependency_manifest 为 NULL，不追加 ontologyClosure，content_digest 仍由 compileDshPackage 决定。
      const authorityPin = await rereadPinnedRolePackageAuthority(pool, rp.rows[0]);
      if (authorityPin) {
        dependencyManifest = {
          ...dependencyManifest,
          ontologyClosure: authorityPin.dependencyManifest.ontologyClosure,
          authorityEntries: authorityPin.dependencyManifest.entries,
        };
      }
      // GAPA-R3-03：构建入口兜底。对本次构建固定的目标版本（role_package 绑定 + 解析出的
      // ontology/tool/knowledge/context 精确版本）逐个复查 hard 环依赖闭包；任一版本含 hard 环即拒绝，
      // INSERT build_artifact 不会执行。复查只读，不写生命周期事件/投影/审计/Outbox。
      const targetVersionIds = new Set<string>();
      const collectTargetVersions = (entries: unknown) => {
        if (!Array.isArray(entries)) return;
        for (const entry of entries as any[]) {
          const id = entry?.assetVersionId;
          if (typeof id === 'string' && id.trim()) targetVersionIds.add(id.trim());
        }
      };
      for (const row of (await pool.query(
        'SELECT DISTINCT asset_version_id FROM role_package_assets WHERE role_package_id=$1',
        [rp.rows[0].id],
      )).rows) targetVersionIds.add(String(row.asset_version_id));
      collectTargetVersions((ontologyClosure as any)?.ontologies);
      collectTargetVersions((ontologyClosure as any)?.tools);
      collectTargetVersions((toolOnlyManifest as any)?.tools);
      collectTargetVersions((knowledgeContext as any)?.knowledge);
      collectTargetVersions((knowledgeContext as any)?.contexts);
      collectTargetVersions((dependencyManifest as any)?.schemas);
      await assertNoHardCycleInVersionClosures(pool, targetVersionIds);
    } catch (error: any) {
      return fail(reply, error.status ?? 500, error.code ?? 'BUILD_FAILED', error.message ?? 'artifact compilation failed');
    }
    const { rows } = await pool.query(
      `INSERT INTO build_artifact (id, role_package_id, runtime_type, runtime_version, compiler_version, profile_bundle_refs, dependency_manifest, content_digest)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [b.id ?? `ba.${Date.now()}`, b.rolePackageId, out.runtimeType, runtimeVersion, compilerVersion, JSON.stringify(out.profileBundleRefs), JSON.stringify(dependencyManifest), out.contentDigest],
    );
    return rows[0];
  });
  app.get('/api/v1/build-artifacts', async (req) => list(pool, 'build_artifact', req, null));
  app.get('/api/v1/build-artifacts/:id', async (req, reply) => {
    const { id } = req.params as any;
    const { rows } = await pool.query('SELECT * FROM build_artifact WHERE id=$1', [id]);
    if (!rows[0]) return fail(reply, 404, 'ARTIFACT_NOT_FOUND', 'artifact not found');
    return rows[0];
  });

  // ==================== PackageRelease ====================
  // ==================== PackageRelease 状态机（§3.4.4）====================
  const RELEASE_TRANSITIONS: Record<string, string[]> = {
    APPROVED: ['PENDING_APPROVAL'],
    REJECTED: ['PENDING_APPROVAL'],
    CANARY: ['APPROVED'],
    ONLINE_EVALUATING: ['CANARY', 'ROLLOUT'],
    ROLLOUT: ['ONLINE_EVALUATING'],
    ACTIVE: ['ROLLOUT'],
    PAUSED: ['CANARY', 'ONLINE_EVALUATING', 'ROLLOUT'],
    SUPERSEDED: ['ACTIVE'],
  };

  // 创建发布（PENDING_APPROVAL）。id 与审批 subjectRef 共用 PACKAGE_RELEASE_ID_PATTERN，原样拒绝非法字符。
  app.post('/api/v1/package-releases', async (req, reply) => {
    const b = req.body as any;
    const requestedId = b?.id;
    let releaseId: string;
    if (requestedId === undefined || requestedId === null) {
      releaseId = `rel.${Date.now()}`;
    } else if (typeof requestedId !== 'string' || !PACKAGE_RELEASE_ID_PATTERN.test(requestedId)) {
      return fail(reply, 400, 'RELEASE_ID_INVALID', 'package release id may only contain letters, digits, ".", "_" and "-"');
    } else {
      releaseId = requestedId;
    }
    if (!b?.artifactId) return fail(reply, 400, 'ARTIFACT_REQUIRED', 'artifactId is required');
    const art = await pool.query('SELECT * FROM build_artifact WHERE id=$1', [b.artifactId]);
    if (!art.rows[0]) return fail(reply, 404, 'ARTIFACT_NOT_FOUND', 'artifact not found');
    const { rows } = await pool.query(
      "INSERT INTO package_release (id, artifact_id, content_digest, target_selector, status) VALUES ($1,$2,$3,$4,'PENDING_APPROVAL') RETURNING *",
      [releaseId, b.artifactId, art.rows[0].content_digest, b.targetSelector ?? {}],
    );
    return rows[0];
  });

  // 状态转移（条件更新 + revision 乐观锁）；非法流转抛 {status, code, message}
  async function transitionRelease(id: string, to: string, db: any = pool): Promise<any> {
    const cur = await db.query('SELECT status, content_digest, paused_from_status FROM package_release WHERE id=$1', [id]);
    if (!cur.rows[0]) throw { status: 404, code: 'RELEASE_NOT_FOUND', message: 'release not found' };
    const from = cur.rows[0].status as string;

    if (to === 'RESUME') {
      const backTo = cur.rows[0].paused_from_status;
      if (!backTo) throw { status: 409, code: 'RELEASE_INVALID_TRANSITION', message: 'release is not paused' };
      const r = await db.query(
        'UPDATE package_release SET status=$2, paused_from_status=NULL, revision=revision+1 WHERE id=$1 AND status=$3 RETURNING *',
        [id, backTo, from],
      );
      if (!r.rows[0]) throw { status: 409, code: 'RELEASE_CONFLICT', message: 'concurrent update' };
      return r.rows[0];
    }

    if (!(RELEASE_TRANSITIONS[to] ?? []).includes(from)) {
      throw { status: 409, code: 'RELEASE_INVALID_TRANSITION', message: `cannot ${to.toLowerCase()} from ${from}` };
    }
    const r = await db.query(
      to === 'PAUSED'
        ? "UPDATE package_release SET status='PAUSED', paused_from_status=$2, revision=revision+1 WHERE id=$1 AND status=$3 RETURNING *"
        : 'UPDATE package_release SET status=$2, revision=revision+1 WHERE id=$1 AND status=$3 RETURNING *',
      to === 'PAUSED' ? [id, from, from] : [id, to, from],
    );
    if (!r.rows[0]) throw { status: 409, code: 'RELEASE_CONFLICT', message: 'concurrent update' };
    return r.rows[0];
  }

  const wrap = (handler: (req: any, reply: any) => Promise<any>) => async (req: any, reply: any) => {
    try { return await handler(req, reply); }
    catch (e: any) { return fail(reply, e.status ?? 500, e.code ?? 'INTERNAL', e.message ?? 'error', e.decisionId); }
  };

  // approve：隔离开发保持原事务。正式路径消费 SEC 审批，并与签名、状态、Outbox 同一事务提交。
  app.post('/api/v1/package-releases/:id/approve', wrap(async (req) => {
    if (isPackageReleaseAuthDisabled()) {
      const approvedBy = 'dev';
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const current = await client.query('SELECT id, artifact_id, content_digest FROM package_release WHERE id=$1 FOR UPDATE', [req.params.id]);
        if (!current.rows[0]) throw { status: 404, code: 'RELEASE_NOT_FOUND', message: 'release not found' };
        const evaluationRunId = await assertArtifactApprovedEvaluation(client, current.rows[0].artifact_id, current.rows[0].content_digest);
        const signed = signPackageRelease(current.rows[0]);
        const rel = await transitionRelease(req.params.id, 'APPROVED', client);
        const upd = await client.query(
          `UPDATE package_release SET approved_by=$2, approved_at=now(), signed_at=now(), evaluation_run_id=$6,
           signature=$3, signature_algorithm=$4, signature_key_id=$5 WHERE id=$1 RETURNING *`,
          [rel.id, approvedBy, signed.signature, signed.algorithm, signed.keyId, evaluationRunId],
        );
        await enqueueOutbox(client, 'release', upd.rows[0].id, 'releases.approved', upd.rows[0]);
        await client.query('COMMIT');
        return upd.rows[0];
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    }
    return approveGuardedPackageRelease(pool, req, transitionRelease);
  }));

  // 公钥只用于带外分发与审计；节点必须预置信任，不能在下载 Release 时动态信任新钥。
  app.get('/api/v1/release-signing-keys', async () => {
    const config = loadReleaseSigningConfig();
    return { items: [{ keyId: config.keyId, algorithm: 'ed25519', publicKey: config.publicKey }] };
  });

  app.post('/api/v1/package-releases/:id/reject', wrap(async (req) => {
    if (isPackageReleaseAuthDisabled()) {
      const rel = await transitionRelease(req.params.id, 'REJECTED');
      const upd = await pool.query(
        'UPDATE package_release SET approved_by=$2, approved_at=now() WHERE id=$1 RETURNING *',
        [rel.id, 'dev'],
      );
      return upd.rows[0];
    }
    return transitionGuardedPackageRelease(pool, req, {
      to: 'REJECTED',
      action: PACKAGE_RELEASE_TRANSITION_ACTION.reject,
      routeTemplate: '/api/v1/package-releases/:id/reject',
      transition: transitionRelease,
      mutate: async (client, row, authz) => {
        const upd = await client.query(
          'UPDATE package_release SET approved_by=$2, approved_at=now() WHERE id=$1 RETURNING *',
          [row.id, authz.actorId],
        );
        return upd.rows[0];
      },
    });
  }));

  const guarded = (to: string, action: string | null, routeTemplate: string) => wrap((req) => transitionGuardedPackageRelease(pool, req, {
    to, action, routeTemplate, transition: transitionRelease,
  }));
  app.post('/api/v1/package-releases/:id/canary', guarded('CANARY', PACKAGE_RELEASE_TRANSITION_ACTION.canary, '/api/v1/package-releases/:id/canary'));
  app.post('/api/v1/package-releases/:id/online-evaluate', guarded('ONLINE_EVALUATING', null, '/api/v1/package-releases/:id/online-evaluate'));
  app.post('/api/v1/package-releases/:id/rollout', guarded('ROLLOUT', PACKAGE_RELEASE_TRANSITION_ACTION.rollout, '/api/v1/package-releases/:id/rollout'));
  app.post('/api/v1/package-releases/:id/activate', guarded('ACTIVE', null, '/api/v1/package-releases/:id/activate'));
  app.post('/api/v1/package-releases/:id/pause', guarded('PAUSED', PACKAGE_RELEASE_TRANSITION_ACTION.pause, '/api/v1/package-releases/:id/pause'));
  app.post('/api/v1/package-releases/:id/resume', guarded('RESUME', PACKAGE_RELEASE_TRANSITION_ACTION.resume, '/api/v1/package-releases/:id/resume'));
  app.post('/api/v1/package-releases/:id/supersede', guarded('SUPERSEDED', null, '/api/v1/package-releases/:id/supersede'));

  app.get('/api/v1/package-releases', async (req) => list(pool, 'package_release', req, null));
  app.get('/api/v1/package-releases/:id', async (req, reply) => {
    const { id } = req.params as any;
    const { rows } = await pool.query('SELECT * FROM package_release WHERE id=$1', [id]);
    if (!rows[0]) return fail(reply, 404, 'RELEASE_NOT_FOUND', 'release not found');
    return rows[0];
  });

  // ==================== ReleaseTargets（灰度批次收敛）====================
  app.get('/api/v1/release-targets', async () => {
    const { rows } = await pool.query('SELECT * FROM release_targets ORDER BY id LIMIT 200');
    return { items: rows, nextCursor: null };
  });
  app.post('/api/v1/release-targets', async (req, reply) => {
    const b = req.body as any;
    if (!b.packageReleaseId || !b.runtimeInstanceId) return fail(reply, 400, 'TARGET_FIELDS_REQUIRED', 'packageReleaseId/runtimeInstanceId are required');
    const { rows } = await pool.query(
      `INSERT INTO release_targets (id, package_release_id, runtime_instance_id, batch_no, desired_action)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (package_release_id, runtime_instance_id) DO UPDATE SET batch_no=EXCLUDED.batch_no, desired_action=EXCLUDED.desired_action, updated_at=now()
       RETURNING *`,
      [`tgt.${Date.now()}`, b.packageReleaseId, b.runtimeInstanceId, b.batchNo ?? 1, b.desiredAction ?? 'activate'],
    );
    return rows[0];
  });

  // ==================== Approvals（通用审批 + 决策，双人可扩展）====================
  // TC-P1-IMPL-SEC-01：/api/v1/approvals 全部路由已迁到 sec-approvals.ts（registerSecApprovals），此处不再注册，避免重复路由。
}
