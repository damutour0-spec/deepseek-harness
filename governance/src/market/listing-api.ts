/**
 * T4-MKT S1 HTTP API for Listing / ListingRevision.
 *
 * Prefix: /api/v1/market ; errors: {error:{code,message,requestId,details?}}
 * (06-design-handoff.md §1 / §3; formal contract still proposed).
 *
 * Routes: GET/POST /api/v1/market/listings, GET /listings/{id},
 * PUT /listings/{id}/revisions/{no}, PUT /listings/{id}/scheme-a-draft
 * (scheme A draft alias for lrev_001), POST .../submit, POST /listings/{id}/unlist.
 *
 * Permissions used (pending SEC freeze, registry status=proposed):
 *   mkt.listing.create / mkt.listing.update / mkt.listing.submit / mkt.listing.unlist
 *   mkt.catalog.read
 * Do not treat mkt.listing.read as registered. No mkt.install.* writes, no G-09,
 * no G-08 "usable in DSH" helper, no relist route, no visibility API switch (OQ-05).
 *
 * Feature flag market.listing.enabled (MARKET_LISTING_ENABLED): when off, write
 * APIs are unavailable. Default off (fail-closed).
 */
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  createListing,
  getListingForTenant,
  isListingFailure,
  isMarketListingEnabled,
  listCatalog,
  listRevisions,
  listingFail,
  MARKET_LISTING_READ_ACTION,
  publishListingFromApproval,
  saveDraftRevision,
  submitListingRevision,
  unlistListing,
  type ListingDraftInput,
  type ListingReviewApprovalClient,
} from './listing.js';
import { MockSecApprovalClient } from './listing-review-client.js';

export type ListingAuth = {
  userId?: string;
  roles?: string[];
  tenantIds?: string[];
  defaultTenantId?: string | null;
  actions?: string[];
};

export type ListingApiOptions = {
  reviewClient?: ListingReviewApprovalClient;
  /** 按请求构造真实 SEC 客户端时使用（index.ts 接线）；优先于 reviewClient。 */
  reviewClientForRequest?: (req: FastifyRequest) => ListingReviewApprovalClient;
  enabled?: () => boolean;
};

function requestIdOf(req: FastifyRequest): string {
  return String(req.headers['x-request-id'] ?? randomUUID());
}

function sendError(reply: FastifyReply, req: FastifyRequest, error: { status: number; code: string; message: string; details?: unknown }) {
  const body: { error: { code: string; message: string; requestId: string; details?: unknown } } = {
    error: { code: error.code, message: error.message, requestId: requestIdOf(req) },
  };
  if (error.details !== undefined) body.error.details = error.details;
  return reply.code(error.status).send(body);
}

function authOf(req: FastifyRequest): ListingAuth {
  return ((req as FastifyRequest & { auth?: ListingAuth }).auth) ?? {};
}

function actionsOf(req: FastifyRequest, auth: ListingAuth): string[] {
  if (Array.isArray(auth.actions) && auth.actions.length) return auth.actions;
  // 仅 AUTH_DISABLED 本地开发允许从请求头取 actions；生产/测试身份一律由注入的 auth.actions 决定，
  // 避免客户端用 x-actions 自我授权。
  if (process.env.AUTH_DISABLED === 'true') {
    const header = req.headers['x-actions'];
    if (typeof header === 'string' && header.trim()) {
      return header.split(',').map((part) => part.trim()).filter(Boolean);
    }
  }
  return [];
}

function isPlatformAdmin(auth: ListingAuth): boolean {
  return (auth.roles ?? []).includes('admin');
}

function resolveTenant(req: FastifyRequest): string {
  const auth = authOf(req);
  const allowed = auth.tenantIds ?? [];
  const header = typeof req.headers['x-tenant-id'] === 'string' ? req.headers['x-tenant-id'] : undefined;
  const candidate = header || auth.defaultTenantId || allowed[0] || null;
  if (!candidate || !allowed.includes(candidate)) {
    throw listingFail(403, 'AUTHZ_DENIED', 'tenant is missing or not in the caller\'s membership');
  }
  return candidate;
}

function requireUser(req: FastifyRequest): string {
  const userId = authOf(req).userId;
  if (!userId) throw listingFail(401, 'UNAUTHORIZED', 'principal is required');
  return userId;
}

function requireAction(req: FastifyRequest, action: string): void {
  if (isPlatformAdmin(authOf(req))) return;
  const actions = actionsOf(req, authOf(req));
  if (!actions.includes(action)) {
    throw listingFail(403, 'AUTHZ_DENIED', `missing action ${action} (pending SEC freeze; registry status=proposed)`);
  }
}

function hasAnyAction(req: FastifyRequest, actions: string[]): boolean {
  if (isPlatformAdmin(authOf(req))) return true;
  const held = actionsOf(req, authOf(req));
  return actions.some((action) => held.includes(action));
}

function assertWritesEnabled(enabled: () => boolean): void {
  if (!enabled()) {
    throw listingFail(403, 'FEATURE_DISABLED', 'market.listing.enabled is off; write APIs are unavailable');
  }
}

function normalizeDraftAssets(body: any): unknown[] {
  // B11: UI may send assetRefs while the server historically required assets.
  // Accept either name (and asset_refs); both missing or null => []. Request
  // contract only — there is no assets column to persist.
  if (body == null || typeof body !== 'object') return [];
  const raw = Object.prototype.hasOwnProperty.call(body, 'assets')
    ? body.assets
    : Object.prototype.hasOwnProperty.call(body, 'assetRefs')
      ? body.assetRefs
      : Object.prototype.hasOwnProperty.call(body, 'asset_refs')
        ? body.asset_refs
        : undefined;
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw listingFail(400, 'VALIDATION_FAILED', `expected array, received ${typeof raw}`);
  }
  return raw;
}

function draftFromBody(body: any): ListingDraftInput {
  if (body == null || typeof body !== 'object') return {};
  // B11: tolerate assetRefs / assets / asset_refs and default missing to [].
  normalizeDraftAssets(body);
  // visibility is reserved (OQ-05) and deliberately ignored — no API switch.
  const { visibility: _ignoredVisibility, position: _ignoredPosition, usableInDsh: _ignoredUsable, ...rest } = body;
  return {
    title: rest.title ?? null,
    edition: rest.edition ?? null,
    summary: rest.summary ?? null,
    domain: rest.domain ?? null,
    tags: rest.tags,
    scenarios: rest.scenarios,
    ownerDisplay: rest.ownerDisplay ?? rest.owner_display ?? null,
    supportInfo: rest.supportInfo ?? rest.support_info,
    licenseSource: rest.licenseSource ?? rest.license_source ?? null,
    source: rest.source,
    screenshotRefs: rest.screenshotRefs ?? rest.screenshot_refs,
    executionModes: rest.executionModes ?? rest.execution_modes ?? null,
    capabilityManifest: rest.capabilityManifest ?? rest.capability_manifest,
    runtimeRequirements: rest.runtimeRequirements ?? rest.runtime_requirements,
    automationSpec: rest.automationSpec ?? rest.automation_spec,
    riskProfile: rest.riskProfile ?? rest.risk_profile,
    dataScopes: rest.dataScopes ?? rest.data_scopes,
  };
}

function expectedDigestOf(req: FastifyRequest, body: any): string {
  const header = req.headers['if-match'];
  const fromHeader = typeof header === 'string' ? header.replace(/^W\//, '').replaceAll('"', '').trim() : '';
  const fromBody = body?.expectedRevisionDigest ?? body?.expectedDigest ?? '';
  const digest = fromHeader || fromBody;
  if (!digest) {
    throw listingFail(428, 'REVISION_CAS_REQUIRED', 'If-Match or expectedRevisionDigest is required');
  }
  if (fromHeader && fromBody && fromHeader !== fromBody) {
    throw listingFail(400, 'REVISION_CAS_CONFLICTING_PRECONDITION', 'If-Match and expectedRevisionDigest do not match');
  }
  return digest;
}

export function registerListingApi(app: FastifyInstance, pool: Pool, options: ListingApiOptions = {}): ListingReviewApprovalClient {
  const reviewClient = options.reviewClient ?? new MockSecApprovalClient();
  const enabled = options.enabled ?? (() => isMarketListingEnabled());
  const reviewClientFor = (req: FastifyRequest): ListingReviewApprovalClient =>
    options.reviewClientForRequest?.(req) ?? reviewClient;

  app.post('/api/v1/market/listings', async (req, reply) => {
    try {
      assertWritesEnabled(enabled);
      requireAction(req, 'mkt.listing.create');
      const tenantId = resolveTenant(req);
      const publisherId = requireUser(req);
      const created = await createListing(pool, { tenantId, publisherId, draft: draftFromBody(req.body) });
      return reply.code(201).send(created);
    } catch (error) {
      if (isListingFailure(error)) return sendError(reply, req, error);
      throw error;
    }
  });

  app.get('/api/v1/market/listings', async (req, reply) => {
    try {
      requireAction(req, MARKET_LISTING_READ_ACTION);
      const tenantId = resolveTenant(req);
      const query = req.query as { cursor?: string; limit?: string; q?: string; domain?: string; visibility?: string };
      // query.visibility is ignored (OQ-05 reserved, inert).
      const limit = Math.min(Math.max(Number(query.limit ?? 50), 1), 200);
      const page = await listCatalog(pool, { tenantId, cursor: query.cursor, limit, q: query.q, domain: query.domain });
      return { items: page.items, nextCursor: page.nextCursor };
    } catch (error) {
      if (isListingFailure(error)) return sendError(reply, req, error);
      throw error;
    }
  });

  app.get('/api/v1/market/listings/:id', async (req, reply) => {
    try {
      const tenantId = resolveTenant(req);
      const { id } = req.params as { id: string };
      const listing = await getListingForTenant(pool, { tenantId, listingId: id });
      if (!listing) {
        throw listingFail(404, 'LISTING_NOT_FOUND', 'listing not found');
      }
      const userId = authOf(req).userId;
      const isOwner = Boolean(userId && listing.publisherId === userId);
      const canManageOwn = isOwner && hasAnyAction(req, ['mkt.listing.create', 'mkt.listing.update', 'mkt.listing.submit', 'mkt.listing.unlist']);
      if (listing.status === 'PUBLISHED') {
        if (!actionsOf(req, authOf(req)).includes(MARKET_LISTING_READ_ACTION) && !canManageOwn) {
          throw listingFail(404, 'LISTING_NOT_FOUND', 'listing not found');
        }
        return listing;
      }
      // Draft / in-review / unlisted / rejected: do not leak existence to non-owners (404).
      if (!canManageOwn) throw listingFail(404, 'LISTING_NOT_FOUND', 'listing not found');
      return listing;
    } catch (error) {
      if (isListingFailure(error)) return sendError(reply, req, error);
      throw error;
    }
  });

  app.put('/api/v1/market/listings/:id/revisions/:no', async (req, reply) => {
    try {
      assertWritesEnabled(enabled);
      requireAction(req, 'mkt.listing.update');
      const tenantId = resolveTenant(req);
      const actorId = requireUser(req);
      const { id, no } = req.params as { id: string; no: string };
      const body = req.body as any;
      const saved = await saveDraftRevision(pool, {
        tenantId,
        listingId: id,
        revisionNo: no,
        expectedDigest: expectedDigestOf(req, body),
        actorId,
        draft: draftFromBody(body),
      });
      return saved;
    } catch (error) {
      if (isListingFailure(error)) return sendError(reply, req, error);
      throw error;
    }
  });

  // B11: UI calls scheme-a-draft for the scheme A first draft (lrev_001).
  app.put('/api/v1/market/listings/:id/scheme-a-draft', async (req, reply) => {
    try {
      assertWritesEnabled(enabled);
      requireAction(req, 'mkt.listing.update');
      const tenantId = resolveTenant(req);
      const actorId = requireUser(req);
      const { id } = req.params as { id: string };
      const body = req.body as any;
      const saved = await saveDraftRevision(pool, {
        tenantId,
        listingId: id,
        revisionNo: 'lrev_001',
        expectedDigest: expectedDigestOf(req, body),
        actorId,
        draft: draftFromBody(body),
      });
      return saved;
    } catch (error) {
      if (isListingFailure(error)) return sendError(reply, req, error);
      throw error;
    }
  });

  app.post('/api/v1/market/listings/:id/revisions/:no/submit', async (req, reply) => {
    try {
      assertWritesEnabled(enabled);
      requireAction(req, 'mkt.listing.submit');
      const tenantId = resolveTenant(req);
      const actorId = requireUser(req);
      const { id, no } = req.params as { id: string; no: string };
      const body = req.body as any;
      const submitted = await submitListingRevision(pool, {
        tenantId,
        listingId: id,
        revisionNo: no,
        expectedDigest: expectedDigestOf(req, body),
        actorId,
        reviewClient: reviewClientFor(req),
      });
      return reply.code(202).send(submitted);
    } catch (error) {
      if (isListingFailure(error)) return sendError(reply, req, error);
      throw error;
    }
  });

  // 过渡入口：SEC 决策事实 → Listing PUBLISHED（`approval.decided.v1` 消费者落地前）。
  app.post('/api/v1/market/listings/:id/publish', async (req, reply) => {
    try {
      assertWritesEnabled(enabled);
      requireAction(req, 'mkt.listing.submit');
      const tenantId = resolveTenant(req);
      const actorId = requireUser(req);
      const { id } = req.params as { id: string };
      const published = await publishListingFromApproval(pool, {
        tenantId,
        listingId: id,
        actorId,
        requestId: requestIdOf(req),
      });
      return published;
    } catch (error) {
      if (isListingFailure(error)) return sendError(reply, req, error);
      throw error;
    }
  });

  app.post('/api/v1/market/listings/:id/unlist', async (req, reply) => {
    try {
      assertWritesEnabled(enabled);
      requireAction(req, 'mkt.listing.unlist');
      const tenantId = resolveTenant(req);
      const actorId = requireUser(req);
      const { id } = req.params as { id: string };
      const body = req.body as any;
      const unlisted = await unlistListing(pool, {
        tenantId,
        listingId: id,
        actorId,
        reason: body?.reason ?? null,
      });
      return unlisted;
    } catch (error) {
      if (isListingFailure(error)) return sendError(reply, req, error);
      throw error;
    }
  });

  // Intentionally no POST /relist and no "new revision after unlist" route (OQ-11).

  return reviewClient;
}

export { listRevisions };
