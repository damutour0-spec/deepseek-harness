/**
 * EAAGP-PHASE2-P1 / P1-4：Context Provider 治理 API（复用 P0 context-studio 路由族）。
 *
 * 路由：
 *   - POST   /api/v1/context-providers                       注册（可选资产化：context 创建/版本/冻结/发布）
 *   - GET    /api/v1/context-providers/:id/describe          能力 / 版本 / digest / scope / 绑定
 *   - POST   /api/v1/context-providers/:id/check-access      可解析性（Provider ACL + Session/Task/Grant + PDP）
 *   - POST   /api/v1/context-providers/:id/resolve           REFERENCE 解析（来源+版本+digest；不越权返回）
 *   - POST   /api/v1/context-providers/:id/versions          追加 context 资产版本并发布/重绑
 *   - POST   /api/v1/context-providers/:id/bind-asset        历史 provider 受控回填绑定
 *   - 既有 /context-previews* 保持不变
 *
 * 边界（ADR-0019）：
 *   - Studio describe/check-access 对历史未绑定 provider 仍可读；Session 语义与 resolve 必须 fail-closed。
 *   - Studio 路由不是 Agent 运行路径（Runtime Resolve 属 P1-5）；route-security 登记为 human 调用者。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { digestContent } from './compiler.js';
import type { ContextSection } from './context-composition.js';
import { composeGovernedContext, loadContextProvider, principalAllowed, resolveContextProvider } from './context-service.js';
import {
  CONTEXT_DELIVERY,
  CONTEXT_ERROR_CODES,
  CONTEXT_PROVIDER_ID_PATTERN,
  CONTEXT_SCHEMA_VERSION,
  assertProviderRef,
  contextError,
  normalizeProviderDeclaration,
  sectionsForSourceKind,
  type ContextProviderBinding,
} from './context/context-provider-contract.js';
import {
  assertProviderBindingForSession,
  createContextProviderVersion,
  loadContextProviderBinding,
  providerBindingView,
  publishContextProviderVersion,
} from './context/context-provider-version.js';
import { authorizeContextResolve, contextAccessError, CONTEXT_RESOLVE_ACTION } from './context/context-access.js';
import { contextForgeAdapterFor } from './context/context-forge-adapter.js';

const nowId = (prefix: string) => `${prefix}.${Date.now()}.${createHash('sha256').update(`${Math.random()}`).digest('hex').slice(0, 8)}`;
const actor = (req: any, body?: any) => process.env.AUTH_DISABLED === 'true' ? (body?.createdBy ?? 'dev') : req.auth?.userId;
const validSection = (value: any): value is ContextSection => ['enterprise', 'domain', 'role', 'work', 'realtime'].includes(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

function fail(reply: any, status: number, code: string, message: string, details?: Record<string, unknown>) {
  return reply.code(status).send({ error: { code, message, ...(details ? { details } : {}) } });
}

/** 唯一 ACL 实现来自 `context-service.ts`（P1-4 合并点，行为不变）。 */
function providerAclAllowed(provider: any, principal: any): boolean {
  const auth = { ...(provider.auth_requirements ?? {}), requiredRoles: provider.auth_requirements?.roles ?? [] };
  return principalAllowed(auth, principal ?? {}, provider.supported_scopes);
}

function readProvider(total: any, binding: ContextProviderBinding) {
  const adapter = contextForgeAdapterFor(total?.provider_ref ?? binding.providerRef);
  const sections = binding.declaration?.provider?.sections
    ?? sectionsForSourceKind(total?.source_kind ?? 'request-facts');
  return {
    providerId: total?.id,
    schemaVersion: total?.schema_version,
    status: total?.status,
    // 能力（非授权）：Provider 声明支持的分节 / 刷新窗口 / 通道。
    capabilities: {
      reference: true,
      sourceKind: total?.source_kind ?? null,
      sections,
      supportedScopes: total?.supported_scopes ?? [],
      freshnessSeconds: total?.freshness_seconds ?? null,
      required: binding.declaration?.required ?? true,
      delivery: CONTEXT_DELIVERY,
    },
    // 版本 / digest / scope：来自绑定的 asset_version（权威），不是运行时注册行。
    version: {
      providerSchemaVersion: total?.schema_version ?? null,
      assetSchemaVersion: binding.schemaVersion,
      assetVersionId: binding.assetVersionId,
      versionLabel: binding.versionLabel,
      lifecycleState: binding.lifecycleState,
    },
    digest: {
      assetContentDigest: binding.contentDigest,
      declarationDigestRecomputable: Boolean(binding.declaration),
    },
    accessScope: binding.tenantId ? `tenant:${binding.tenantId}` : null,
    delivery: binding.bound ? CONTEXT_DELIVERY : null,
    sourceKind: total?.source_kind,
    supportedScopes: total?.supported_scopes ?? [],
    freshness: { seconds: total?.freshness_seconds },
    authRequirements: total?.auth_requirements,
    externalSystemCalled: false,
    binding: providerBindingView(binding),
    adapter: adapter ? adapter.describe() : { kind: 'native', providerRef: total?.provider_ref ?? null, available: true, externalSystemCalled: false },
  };
}

function providerConflict(error: any): Error | null {
  if (error?.code !== '23505') return null;
  const constraint = String(error.constraint ?? '');
  if (constraint.includes('provider_ref')) {
    return contextError(409, 'CONTEXT_PROVIDER_REF_CONFLICT', 'providerRef is already bound to another provider', { constraint });
  }
  if (constraint.includes('asset_version')) {
    return contextError(409, 'CONTEXT_PROVIDER_ASSET_ALREADY_BOUND', 'asset version is already bound to another provider', { constraint });
  }
  if (constraint.includes('context_provider_definitions_pkey') || constraint.includes('pkey')) {
    return contextError(409, 'CONTEXT_PROVIDER_ALREADY_EXISTS', 'a ContextProvider with this id already exists', { constraint });
  }
  return contextError(409, 'CONTEXT_PROVIDER_CONFLICT', 'context provider registration conflicts with an existing row', { constraint });
}

function declarationInputFromBody(body: any, provider?: any): Record<string, unknown> {
  return {
    sourceKind: body.sourceKind ?? provider?.source_kind,
    supportedScopes: body.supportedScopes ?? provider?.supported_scopes,
    freshnessSeconds: body.freshnessSeconds ?? provider?.freshness_seconds,
    authRequirements: body.authRequirements ?? provider?.auth_requirements,
    config: body.config ?? provider?.config,
    required: body.required,
  };
}

async function providerRuntimeBinding(pool: Pool, provider: any): Promise<ContextProviderBinding> {
  return loadContextProviderBinding(pool, provider);
}

async function assertSnapshotExists(pool: Pool, config: any): Promise<void> {
  const snapshot = (await pool.query('SELECT id FROM knowledge_studio_snapshots WHERE id=$1', [config?.snapshotId])).rows[0];
  if (!snapshot) throw contextError(422, CONTEXT_ERROR_CODES.SNAPSHOT_REQUIRED, 'a persisted Knowledge snapshotId is required');
}

async function updateProviderBinding(pool: Pool, id: string, input: {
  assetId: string;
  assetVersionId: string;
  providerRef: string;
  declaration: any;
}): Promise<any> {
  try {
    const { rows } = await pool.query(
      `UPDATE context_provider_definitions
          SET asset_id=$2, asset_version_id=$3, provider_ref=$4, delivery=$5,
              source_kind=$6, supported_scopes=$7, freshness_seconds=$8,
              auth_requirements=$9, config=$10, updated_at=now()
        WHERE id=$1
        RETURNING *`,
      [
        id, input.assetId, input.assetVersionId, input.providerRef, CONTEXT_DELIVERY,
        input.declaration.sourceKind, JSON.stringify(input.declaration.supportedScopes),
        input.declaration.freshnessSeconds, JSON.stringify(input.declaration.authRequirements),
        JSON.stringify(input.declaration.config),
      ],
    );
    if (!rows[0]) throw contextError(404, CONTEXT_ERROR_CODES.PROVIDER_NOT_FOUND, `ContextProvider ${id} not found`);
    return rows[0];
  } catch (error: any) {
    const conflict = providerConflict(error);
    if (conflict) throw conflict;
    throw error;
  }
}

export function registerContextStudio(app: FastifyInstance, pool: Pool) {
  const wrap = (handler: (req: any, reply: any) => Promise<any>) => async (req: any, reply: any) => {
    try { return await handler(req, reply); } catch (error: any) {
      return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'error', error.details);
    }
  };
  const loadProvider = (id: string) => loadContextProvider(pool, id);

  app.get('/api/v1/context-providers', wrap(async () => ({
    items: (await pool.query('SELECT * FROM context_provider_definitions ORDER BY created_at DESC LIMIT 100')).rows.map((item) => ({
      ...item,
      config: { snapshotId: item.config?.snapshotId ?? null },
      assetBound: Boolean(item.asset_id),
    })),
    nextCursor: null,
  })));

  app.post('/api/v1/context-providers', wrap(async (req) => {
    const body = req.body ?? {};
    if (typeof body.id !== 'string' || !CONTEXT_PROVIDER_ID_PATTERN.test(body.id)) {
      throw contextError(400, CONTEXT_ERROR_CODES.PROVIDER_ID_INVALID, 'provider id must match cp.domain.name');
    }
    const providerId = body.id;
    const declaration = normalizeProviderDeclaration(declarationInputFromBody(body), { providerId });
    if (declaration.sourceKind === 'knowledge-snapshot') await assertSnapshotExists(pool, declaration.config);
    const duplicate = (await pool.query('SELECT 1 FROM context_provider_definitions WHERE id=$1', [providerId])).rows[0];
    if (duplicate) throw contextError(409, 'CONTEXT_PROVIDER_ALREADY_EXISTS', `ContextProvider ${providerId} already exists`);

    // 资产化是可选的：显式给出 assetId/assetVersion/providerRef 才创建/绑定 context 资产版本。
    const wantsBinding = body.assetId !== undefined || body.assetVersion !== undefined || body.assetVersionLabel !== undefined || body.providerRef !== undefined;
    let assetization: Record<string, unknown> | null = null;
    let assetId: string | null = null;
    let assetVersionId: string | null = null;
    let providerRef: string | null = null;
    let delivery: string | null = null;
    if (wantsBinding) {
      if (!isNonEmptyString(body.assetId)) throw contextError(422, CONTEXT_ERROR_CODES.DECLARATION_INVALID, 'assetId is required when binding a provider asset', { field: 'assetId' });
      const versionLabel = body.assetVersion ?? body.assetVersionLabel;
      if (!isNonEmptyString(versionLabel)) throw contextError(422, CONTEXT_ERROR_CODES.VERSION_LABEL_INVALID, 'assetVersion is required when binding a provider asset', { field: 'assetVersion' });
      providerRef = assertProviderRef(body.providerRef);
      const created = await createContextProviderVersion(pool, req, {
        assetId: String(body.assetId).trim(),
        version: String(versionLabel).trim(),
        providerId,
        providerRef,
        declarationInput: body,
        name: typeof body.name === 'string' ? body.name : undefined,
        tenantId: isNonEmptyString(body.tenantId) ? body.tenantId.trim() : null,
        publish: body.publish !== false,
      });
      assetId = String((created.asset as any)?.id ?? body.assetId);
      assetVersionId = String(created.assetVersionId);
      delivery = CONTEXT_DELIVERY;
      assetization = {
        assetId, assetVersionId, providerRef, contentDigest: created.contentDigest,
        state: created.state, delivery: CONTEXT_DELIVERY,
        evaluationRunId: (created.published as any)?.evaluationRunId ?? null,
      };
    }

    let inserted;
    try {
      inserted = (await pool.query(
        `INSERT INTO context_provider_definitions
           (id, schema_version, source_kind, supported_scopes, freshness_seconds,
            auth_requirements, config, status, created_by, asset_id, asset_version_id, provider_ref, delivery)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         RETURNING *`,
        [
          providerId, String(body.schemaVersion ?? 'context-provider-v1'), declaration.sourceKind,
          JSON.stringify(declaration.supportedScopes), declaration.freshnessSeconds,
          JSON.stringify(declaration.authRequirements), JSON.stringify(declaration.config),
          'active', actor(req, body), assetId, assetVersionId, providerRef, delivery,
        ],
      )).rows[0];
    } catch (error: any) {
      const conflict = providerConflict(error);
      if (conflict) throw conflict;
      throw error;
    }
    const binding = await providerRuntimeBinding(pool, inserted);
    return {
      ...inserted,
      assetization,
      describe: readProvider(inserted, binding),
      ...(binding.bound ? {} : {
        assetUnbound: {
          code: CONTEXT_ERROR_CODES.ASSET_UNBOUND,
          message: 'this provider is not bound to an eaagp.context/v1 asset version; new sessions must not reference it',
        },
      }),
    };
  }));

  app.post('/api/v1/context-providers/:id/versions', wrap(async (req) => {
    const provider = await loadProvider(req.params.id);
    const body = req.body ?? {};
    const assetId = String(provider.asset_id ?? body.assetId ?? '').trim();
    if (!assetId) {
      throw contextError(409, CONTEXT_ERROR_CODES.ASSET_UNBOUND,
        'provider is not bound to a context asset yet; use POST /api/v1/context-providers/:id/bind-asset first', { providerId: provider.id });
    }
    const versionLabel = body.version ?? body.assetVersion;
    if (!isNonEmptyString(versionLabel)) throw contextError(422, CONTEXT_ERROR_CODES.VERSION_LABEL_INVALID, 'version is required', { field: 'version' });
    const providerRef = assertProviderRef(body.providerRef);
    const declaration = normalizeProviderDeclaration(declarationInputFromBody(body, provider), { providerId: provider.id, providerRef });
    if (declaration.sourceKind === 'knowledge-snapshot') await assertSnapshotExists(pool, declaration.config);
    const created = await createContextProviderVersion(pool, req, {
      assetId,
      version: String(versionLabel).trim(),
      providerId: provider.id,
      providerRef,
      declarationInput: declaration,
      publish: body.publish !== false,
    });
    const updated = await updateProviderBinding(pool, provider.id, {
      assetId, assetVersionId: String(created.assetVersionId), providerRef, declaration,
    });
    const binding = await providerRuntimeBinding(pool, updated);
    return {
      ...updated,
      assetization: {
        assetId, assetVersionId: created.assetVersionId, providerRef, contentDigest: created.contentDigest,
        state: created.state, delivery: CONTEXT_DELIVERY,
        evaluationRunId: (created.published as any)?.evaluationRunId ?? null,
      },
      describe: readProvider(updated, binding),
    };
  }));

  app.post('/api/v1/context-providers/:id/bind-asset', wrap(async (req) => {
    const provider = await loadProvider(req.params.id);
    const body = req.body ?? {};
    const assetId = isNonEmptyString(body.assetId)
      ? body.assetId.trim()
      : `context.${provider.id.replace(/^cp\./, '')}`;
    const versionLabel = body.assetVersion ?? body.version;
    if (!isNonEmptyString(versionLabel)) throw contextError(422, CONTEXT_ERROR_CODES.VERSION_LABEL_INVALID, 'assetVersion is required', { field: 'assetVersion' });
    const providerRef = assertProviderRef(body.providerRef);
    const declaration = normalizeProviderDeclaration(declarationInputFromBody(body, provider), { providerId: provider.id, providerRef });
    const versionId = `${assetId}@${String(versionLabel).trim()}`;
    const existing = (await pool.query(
      `SELECT av.*, ad.tenant_id AS definition_tenant_id FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id WHERE av.id=$1`,
      [versionId],
    )).rows[0];
    let created: Record<string, unknown>;
    if (existing) {
      const declarationDigest = digestContent(existing.schema);
      if (declarationDigest !== existing.content_digest) {
        throw contextError(409, CONTEXT_ERROR_CODES.DECLARATION_INVALID,
          'bound asset version content_digest is not the recomputed provider declaration digest', {
            assetVersionId: versionId, recomputed: declarationDigest, stored: existing.content_digest,
          });
      }
      const published = await publishContextProviderVersion(pool, req, versionId);
      created = {
        assetVersionId: versionId,
        contentDigest: published.contentDigest,
        state: published.state,
        published: { evaluationRunId: published.evaluationRunId },
      };
    } else {
      created = await createContextProviderVersion(pool, req, {
        assetId,
        version: String(versionLabel).trim(),
        providerId: provider.id,
        providerRef,
        declarationInput: declaration,
        tenantId: isNonEmptyString(body.tenantId) ? body.tenantId.trim() : null,
        publish: body.publish !== false,
      });
    }
    const updated = await updateProviderBinding(pool, provider.id, {
      assetId, assetVersionId: String(created.assetVersionId), providerRef, declaration,
    });
    const binding = await providerRuntimeBinding(pool, updated);
    return {
      ...updated,
      assetization: {
        assetId, assetVersionId: created.assetVersionId, providerRef,
        contentDigest: created.contentDigest, state: created.state, delivery: CONTEXT_DELIVERY,
      },
      describe: readProvider(updated, binding),
    };
  }));

  app.get('/api/v1/context-providers/:id/describe', wrap(async (req) => {
    const provider = await loadProvider(req.params.id);
    return readProvider(provider, await providerRuntimeBinding(pool, provider));
  }));

  app.post('/api/v1/context-providers/:id/check-access', wrap(async (req) => {
    const provider = await loadProvider(req.params.id);
    const binding = await providerRuntimeBinding(pool, provider);
    const body = req.body ?? {};
    const access = await authorizeContextResolve(pool, { provider, binding, body, req });
    const aclAllowed = providerAclAllowed(provider, body.principal);
    const response = {
      providerId: provider.id,
      allow: access.allow && aclAllowed,
      decision: access.allow && aclAllowed ? 'allow' : 'deny',
      checkedScopes: provider.supported_scopes,
      resourceContentReturned: false,
      action: access.action,
      resource: access.resource,
      tenantId: access.tenantId,
      sessionScoped: access.sessionScoped,
      binding: providerBindingView(binding),
      providerAcl: { allow: aclAllowed },
      pdp: access.decision ? {
        evaluated: true,
        effect: access.decision.effect,
        reasonCode: access.decision.reasonCode,
        decisionId: access.decision.decisionId,
        policyVersion: access.decision.policyVersion,
      } : { evaluated: false },
      session: access.session,
      grant: access.grant,
      checks: access.checks,
    };
    if (!access.allow) {
      const error = contextAccessError(access) as any;
      throw {
        status: error.status, code: error.code, message: error.message,
        details: { ...(error.details ?? {}), ...response },
      };
    }
    if (!aclAllowed) {
      throw contextError(403, CONTEXT_ERROR_CODES.PROVIDER_ACCESS_DENIED,
        'provider ACL denies this principal for the requested scope', {
          providerId: provider.id, decisionId: access.decisionId, providerAcl: { allow: false },
        });
    }
    return response;
  }));

  app.post('/api/v1/context-providers/:id/resolve', wrap(async (req) => {
    const provider = await loadProvider(req.params.id);
    const binding = await providerRuntimeBinding(pool, provider);
    const body = req.body ?? {};
    // resolve 必须有来源/版本/digest；未绑定资产的 provider 不满足 REFERENCE 语义 → fail-closed。
    if (!binding.bound) {
      assertProviderBindingForSession(binding, { providerId: provider.id });
    }
    const access = await authorizeContextResolve(pool, { provider, binding, body, req });
    if (!access.allow) throw contextAccessError(access);
    if (!providerAclAllowed(provider, body.principal)) {
      throw contextError(403, CONTEXT_ERROR_CODES.PROVIDER_ACCESS_DENIED,
        'provider ACL denies this principal; no context items are returned', {
          providerId: provider.id, decisionId: access.decisionId, deniedCount: 1,
        });
    }
    const adapter = contextForgeAdapterFor(provider.provider_ref);
    if (adapter) await adapter.resolve(); // 恒 fail-closed（不触达外部系统）
    const resolved = await resolveContextProvider(pool, provider, body, validSection(body.section) ? body.section : 'realtime');
    const observedAt = new Date();
    const expiresAt = new Date(observedAt.getTime() + provider.freshness_seconds * 1000);
    const contextHash = digestContent({
      assetVersionId: binding.assetVersionId,
      providerRef: binding.providerRef,
      assetContentDigest: binding.contentDigest,
      items: resolved.items.map((item) => ({ key: item.key, digest: item.contentDigest, sourceRef: item.sourceRef, sourceVersion: item.sourceVersion })),
    });
    return {
      ...readProvider(provider, binding),
      // REFERENCE 语义：只返回解析结果与来源引用，不返回资产字节 / artifact 地址。
      reference: {
        assetId: binding.assetId,
        assetVersionId: binding.assetVersionId,
        providerRef: binding.providerRef,
        assetContentDigest: binding.contentDigest,
        delivery: CONTEXT_DELIVERY,
      },
      contextItems: resolved.items,
      deniedCount: resolved.deniedCount,
      dataComplete: resolved.deniedCount === 0,
      contextHash,
      observedAt,
      expiresAt,
      sourceRefs: resolved.items.map((item) => ({
        sourceRef: item.sourceRef,
        sourceVersion: item.sourceVersion ?? null,
        contentDigest: item.contentDigest,
        locator: item.locator ?? null,
      })),
      decision: access.decision ? { decisionId: access.decision.decisionId, effect: access.decision.effect, action: access.action, resource: access.resource } : null,
      session: access.session,
      grant: access.grant,
      sensitiveTextStored: false,
    };
  }));

  // ==================== 既有 Context Preview（P0，不变） ====================
  app.get('/api/v1/context-previews', wrap(async () => ({
    items: (await pool.query(`SELECT id,principal,stable_asset_versions,work_context_refs,provider_ids,context_hash,status,token_budget,estimated_tokens,injected_tokens,denied_count,trimmed_count,observed_at,expires_at,created_at FROM context_preview_runs ORDER BY created_at DESC LIMIT 100`)).rows,
    nextCursor: null,
  })));
  app.get('/api/v1/context-previews/:id', wrap(async (req) => {
    const preview = (await pool.query('SELECT * FROM context_preview_runs WHERE id=$1', [req.params.id])).rows[0];
    if (!preview) throw { status: 404, code: 'CONTEXT_PREVIEW_NOT_FOUND', message: 'context preview not found' };
    return { ...preview, sensitiveTextStored: false };
  }));
  app.post('/api/v1/context-previews', wrap(async (req) => {
    const body = req.body ?? {};
    const composed = await composeGovernedContext(pool, body);
    const id = nowId('ctxp');
    const { rows } = await pool.query(`INSERT INTO context_preview_runs
      (id,principal,stable_asset_versions,work_context_refs,provider_ids,manifest,context_hash,status,token_budget,estimated_tokens,injected_tokens,denied_count,trimmed_count,observed_at,expires_at,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`, [
      id, composed.principal, JSON.stringify(composed.stableAssetVersions), JSON.stringify(composed.workContextRefs), JSON.stringify(composed.providerIds), JSON.stringify(composed.manifest), composed.contextHash,
      composed.status, composed.tokenBudget, composed.estimatedTokens, composed.injectedTokens, composed.deniedCount, composed.trimmedCount, composed.observedAt, composed.expiresAt, actor(req, body),
    ]);
    return { ...rows[0], contextHash: composed.contextHash, injected: composed.injected, conflictCount: composed.conflictCount, stableTokens: composed.stableTokens, sensitiveTextStored: false, tokenSemantics: 'deterministic-estimate-not-model-tokenizer' };
  }));
}

// 供 P1-5 / 测试复用（不在路由内使用）。
export {
  CONTEXT_RESOLVE_ACTION,
  CONTEXT_SCHEMA_VERSION,
};
