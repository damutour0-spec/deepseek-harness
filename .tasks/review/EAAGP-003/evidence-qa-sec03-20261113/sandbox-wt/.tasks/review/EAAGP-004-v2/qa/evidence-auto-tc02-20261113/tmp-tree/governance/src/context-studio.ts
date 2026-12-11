import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { digestContent } from './compiler.js';
import type { ContextItem, ContextSection } from './context-composition.js';
import { composeGovernedContext } from './context-service.js';

const nowId = (prefix: string) => `${prefix}.${Date.now()}.${createHash('sha256').update(`${Math.random()}`).digest('hex').slice(0, 8)}`;
const actor = (req: any, body?: any) => process.env.AUTH_DISABLED === 'true' ? (body?.createdBy ?? 'dev') : req.auth?.userId;
const fail = (reply: any, status: number, code: string, message: string) => reply.code(status).send({ error: { code, message } });
const validSection = (value: any): value is ContextSection => ['enterprise', 'domain', 'role', 'work', 'realtime'].includes(value);

function principalAllowed(acl: any, principal: any, providerScopes: string[] = []) {
  const roles = acl?.roles ?? [];
  const scopes = acl?.scopes ?? [];
  const roleAllowed = !roles.length || roles.some((item: string) => (principal?.roles ?? []).includes(item));
  const scopeAllowed = !scopes.length || scopes.some((item: string) => (principal?.scopes ?? []).includes(item));
  const providerAllowed = !providerScopes.length || providerScopes.some((item) => (principal?.scopes ?? []).includes(item));
  const requiredRoles = acl?.requiredRoles ?? [];
  const requiredAllowed = !requiredRoles.length || requiredRoles.some((item: string) => (principal?.roles ?? []).includes(item));
  return roleAllowed && scopeAllowed && providerAllowed && requiredAllowed;
}

function queryTokens(query: string) {
  const latin = query.toLowerCase().match(/[a-z0-9_-]{2,}/g) ?? [];
  const chinese = (query.match(/[\u4e00-\u9fff]+/g) ?? []).flatMap((part) => part.length <= 2 ? [part] : Array.from({ length: part.length - 1 }, (_, index) => part.slice(index, index + 2)));
  return [...new Set([...latin, ...chinese])];
}

export function registerContextStudio(app: FastifyInstance, pool: Pool) {
  const wrap = (handler: (req: any, reply: any) => Promise<any>) => async (req: any, reply: any) => {
    try { return await handler(req, reply); } catch (error: any) { return fail(reply, error.status ?? 500, error.code ?? 'INTERNAL', error.message ?? 'error'); }
  };
  const loadProvider = async (id: string) => {
    const provider = (await pool.query('SELECT * FROM context_provider_definitions WHERE id=$1', [id])).rows[0];
    if (!provider) throw { status: 404, code: 'CONTEXT_PROVIDER_NOT_FOUND', message: 'ContextProvider not found' };
    if (provider.status !== 'active') throw { status: 409, code: 'CONTEXT_PROVIDER_DISABLED', message: 'ContextProvider is disabled' };
    return provider;
  };
  const describe = (provider: any) => ({
    providerId: provider.id, schemaVersion: provider.schema_version, supportedScopes: provider.supported_scopes,
    freshness: { seconds: provider.freshness_seconds }, authRequirements: provider.auth_requirements,
    sourceKind: provider.source_kind, externalSystemCalled: false,
  });
  const resolve = async (provider: any, body: any, defaultSection: ContextSection) => {
    const principal = body.principal ?? {};
    const auth = { ...(provider.auth_requirements ?? {}), requiredRoles: provider.auth_requirements?.roles ?? [] };
    if (!principalAllowed(auth, principal, provider.supported_scopes)) return { items: [] as ContextItem[], deniedCount: 1 };
    let deniedCount = 0;
    if (provider.source_kind === 'knowledge-snapshot') {
      const snapshotId = provider.config?.snapshotId;
      const snapshot = (await pool.query('SELECT * FROM knowledge_studio_snapshots WHERE id=$1', [snapshotId])).rows[0];
      if (!snapshot) throw { status: 409, code: 'PROVIDER_SNAPSHOT_UNAVAILABLE', message: 'the fixed Knowledge snapshot is unavailable' };
      const tokens = queryTokens(String(body.query ?? '').trim());
      if (!tokens.length) throw { status: 400, code: 'CONTEXT_QUERY_REQUIRED', message: 'query is required for a Knowledge provider' };
      const items: ContextItem[] = [];
      for (const chunk of snapshot.documents) {
        if (!principalAllowed(chunk.acl, principal)) { deniedCount += 1; continue; }
        const haystack = `${chunk.title} ${chunk.text}`.toLowerCase();
        if (!tokens.some((token) => haystack.includes(token))) continue;
        items.push({
          key: `knowledge:${chunk.chunkId}`, section: 'work', name: chunk.title, text: chunk.text,
          sourceRef: chunk.sourceUri, sourceVersion: snapshot.source_generation, stable: false,
          contentDigest: chunk.textDigest, locator: { snapshotId: snapshot.id, ...chunk.locator, chunkId: chunk.chunkId },
        });
      }
      return { items, deniedCount };
    }
    const facts = Array.isArray(body.facts) ? body.facts : [];
    const items: ContextItem[] = [];
    facts.forEach((fact: any, index: number) => {
      if (!fact || typeof fact.text !== 'string' || !fact.text.trim()) throw { status: 422, code: 'CONTEXT_FACT_TEXT_REQUIRED', message: 'each imported fact requires text' };
      if (!principalAllowed(fact.acl, principal)) { deniedCount += 1; return; }
      const section = validSection(fact.section) ? fact.section : defaultSection;
      const ref = String(fact.sourceRef ?? fact.ref ?? `${provider.id}.fact.${index + 1}`);
      items.push({
        key: String(fact.key ?? `fact:${ref}`), section, name: String(fact.name ?? fact.key ?? ref), text: fact.text,
        sourceRef: ref, sourceVersion: fact.version == null ? undefined : String(fact.version), stable: false,
        contentDigest: digestContent(fact.text), locator: { providerId: provider.id, importedFact: index + 1 },
      });
    });
    return { items, deniedCount };
  };

  app.get('/api/v1/context-providers', wrap(async () => ({
    items: (await pool.query('SELECT * FROM context_provider_definitions ORDER BY created_at DESC LIMIT 100')).rows.map((item) => ({ ...item, config: { snapshotId: item.config?.snapshotId ?? null } })),
    nextCursor: null,
  })));
  app.post('/api/v1/context-providers', wrap(async (req) => {
    const body = req.body ?? {};
    if (typeof body.id !== 'string' || !/^cp\.[a-z0-9][a-z0-9.-]{1,120}$/.test(body.id)) throw { status: 400, code: 'CONTEXT_PROVIDER_ID_INVALID', message: 'provider id must match cp.domain.name' };
    if (!['request-facts', 'knowledge-snapshot'].includes(body.sourceKind)) throw { status: 400, code: 'CONTEXT_PROVIDER_KIND_INVALID', message: 'sourceKind must be request-facts or knowledge-snapshot' };
    const freshnessSeconds = Number(body.freshnessSeconds ?? 30);
    if (!Number.isInteger(freshnessSeconds) || freshnessSeconds < 1 || freshnessSeconds > 86400) throw { status: 422, code: 'CONTEXT_FRESHNESS_INVALID', message: 'freshnessSeconds must be between 1 and 86400' };
    if (body.sourceKind === 'knowledge-snapshot') {
      const snapshot = (await pool.query('SELECT id FROM knowledge_studio_snapshots WHERE id=$1', [body.config?.snapshotId])).rows[0];
      if (!snapshot) throw { status: 422, code: 'PROVIDER_SNAPSHOT_REQUIRED', message: 'a persisted Knowledge snapshotId is required' };
    }
    const provider = {
      id: body.id, schemaVersion: String(body.schemaVersion ?? 'context-provider-v1'), sourceKind: body.sourceKind,
      supportedScopes: Array.isArray(body.supportedScopes) ? body.supportedScopes.map(String) : [],
      freshnessSeconds, authRequirements: { roles: Array.isArray(body.authRequirements?.roles) ? body.authRequirements.roles.map(String) : [] },
      config: body.sourceKind === 'knowledge-snapshot' ? { snapshotId: body.config.snapshotId } : {},
    };
    const { rows } = await pool.query(`INSERT INTO context_provider_definitions
      (id,schema_version,source_kind,supported_scopes,freshness_seconds,auth_requirements,config,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [provider.id, provider.schemaVersion, provider.sourceKind, JSON.stringify(provider.supportedScopes), provider.freshnessSeconds, JSON.stringify(provider.authRequirements), JSON.stringify(provider.config), actor(req, body)]);
    return rows[0];
  }));
  app.get('/api/v1/context-providers/:id/describe', wrap(async (req) => describe(await loadProvider(req.params.id))));
  app.post('/api/v1/context-providers/:id/check-access', wrap(async (req) => {
    const provider = await loadProvider(req.params.id);
    const body = req.body ?? {};
    const allowed = principalAllowed({ ...(body.resourceAcl ?? {}), requiredRoles: provider.auth_requirements?.roles ?? [] }, body.principal ?? {}, provider.supported_scopes);
    return { providerId: provider.id, allow: allowed, decision: allowed ? 'allow' : 'deny', checkedScopes: provider.supported_scopes, resourceContentReturned: false };
  }));
  app.post('/api/v1/context-providers/:id/resolve', wrap(async (req) => {
    const provider = await loadProvider(req.params.id);
    const resolved = await resolve(provider, req.body ?? {}, validSection(req.body?.section) ? req.body.section : 'realtime');
    const observedAt = new Date();
    const expiresAt = new Date(observedAt.getTime() + provider.freshness_seconds * 1000);
    return {
      ...describe(provider), contextItems: resolved.items, deniedCount: resolved.deniedCount,
      contextHash: digestContent(resolved.items.map((item) => ({ key: item.key, digest: item.contentDigest, sourceRef: item.sourceRef, sourceVersion: item.sourceVersion }))),
      observedAt, expiresAt, sourceRefs: resolved.items.map((item) => ({ sourceRef: item.sourceRef, sourceVersion: item.sourceVersion ?? null })),
    };
  }));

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
