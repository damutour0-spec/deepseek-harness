import { composeContext, type ContextItem, type ContextSection } from './context-composition.js';
import { digestContent } from './compiler.js';
import { assertProviderBindingForSession, loadContextProviderBinding } from './context/context-provider-version.js';
import { resolveRagflowIndexProvider } from './context/context-ragflow-provider.js';

export type QueryDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };
const validSection = (value: any): value is ContextSection => ['enterprise', 'domain', 'role', 'work', 'realtime'].includes(value);

/**
 * P1-4 ACL 合并：`context-studio.ts` 原先复制了同名实现，现统一由本函数提供（行为逐字不变）。
 * 语义：roles / scopes / requiredRoles 均「为空即不限制」，provider 的 supported_scopes 同样「为空即不限制」。
 */
export function principalAllowed(acl: any, principal: any, providerScopes: string[] = []) {
  const roles = acl?.roles ?? [];
  const scopes = acl?.scopes ?? [];
  const roleAllowed = !roles.length || roles.some((item: string) => (principal?.roles ?? []).includes(item));
  const scopeAllowed = !scopes.length || scopes.some((item: string) => (principal?.scopes ?? []).includes(item));
  const providerAllowed = !providerScopes.length || providerScopes.some((item: string) => (principal?.scopes ?? []).includes(item));
  const requiredRoles = acl?.requiredRoles ?? [];
  const requiredAllowed = !requiredRoles.length || requiredRoles.some((item: string) => (principal?.roles ?? []).includes(item));
  return roleAllowed && scopeAllowed && providerAllowed && requiredAllowed;
}

function queryTokens(query: string) {
  const latin = query.toLowerCase().match(/[a-z0-9_-]{2,}/g) ?? [];
  const chinese = (query.match(/[\u4e00-\u9fff]+/g) ?? []).flatMap((part) => part.length <= 2 ? [part] : Array.from({ length: part.length - 1 }, (_, index) => part.slice(index, index + 2)));
  return [...new Set([...latin, ...chinese])];
}

export async function loadContextProvider(db: QueryDb, id: string) {
  const provider = (await db.query('SELECT * FROM context_provider_definitions WHERE id=$1', [id])).rows[0];
  if (!provider) throw { status: 404, code: 'CONTEXT_PROVIDER_NOT_FOUND', message: 'ContextProvider not found' };
  if (provider.status !== 'active') throw { status: 409, code: 'CONTEXT_PROVIDER_DISABLED', message: 'ContextProvider is disabled' };
  return provider;
}

export function describeContextProvider(provider: any) {
  return {
    providerId: provider.id, schemaVersion: provider.schema_version, supportedScopes: provider.supported_scopes,
    freshness: { seconds: provider.freshness_seconds }, authRequirements: provider.auth_requirements,
    sourceKind: provider.source_kind, externalSystemCalled: false,
  };
}

export async function resolveContextProvider(db: QueryDb, provider: any, body: any, defaultSection: ContextSection) {
  const principal = body.principal ?? {};
  const auth = { ...(provider.auth_requirements ?? {}), requiredRoles: provider.auth_requirements?.roles ?? [] };
  if (!principalAllowed(auth, principal, provider.supported_scopes)) return { items: [] as ContextItem[], deniedCount: 1, providerDenied: true };
  let deniedCount = 0;
  if (provider.source_kind === 'ragflow-index') {
    // P1-3 RAGFlow Adapter Provider：版本/来源/digest 来自绑定资产版本；Session 语义下 fail-closed。
    const binding = await loadContextProviderBinding(db, provider);
    assertProviderBindingForSession(binding, { providerId: provider.id });
    const resolved = await resolveRagflowIndexProvider({
      provider,
      binding,
      body,
      principalTenantId: typeof body?.principal?.tenantId === 'string' ? body.principal.tenantId.trim() : binding.tenantId,
    });
    return {
      items: resolved.items,
      deniedCount: resolved.deniedCount,
      providerDenied: false,
      assetVersionId: resolved.assetVersionId,
      providerRef: resolved.providerRef,
      engineIndexVersion: resolved.engineIndexVersion,
    };
  }
  if (provider.source_kind === 'knowledge-snapshot') {
    const snapshotId = provider.config?.snapshotId;
    const snapshot = (await db.query('SELECT * FROM knowledge_studio_snapshots WHERE id=$1', [snapshotId])).rows[0];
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
    return { items, deniedCount, providerDenied: false };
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
  return { items, deniedCount, providerDenied: false };
}

export type ContextCompositionInput = {
  principal: any;
  tokenBudget: number;
  stableAssets?: Array<{ section: ContextSection; versionId: string }>;
  knowledge?: { providerId?: string; query?: string };
  workProviderId?: string;
  workFacts?: any[];
  realtimeProviderId?: string;
  realtimeFacts?: any[];
  additionalWorkContextRefs?: unknown[];
};

export async function composeGovernedContext(db: QueryDb, body: ContextCompositionInput) {
  const tokenBudget = Number(body.tokenBudget);
  if (!Number.isInteger(tokenBudget) || tokenBudget < 100 || tokenBudget > 100000) throw { status: 400, code: 'CONTEXT_TOKEN_BUDGET_INVALID', message: 'tokenBudget must be an integer between 100 and 100000' };
  const principal = body.principal ?? {};
  const stableInputs = Array.isArray(body.stableAssets) ? body.stableAssets : [];
  const items: ContextItem[] = [];
  const stableAssetVersions: Array<Record<string, unknown>> = [];
  for (const input of stableInputs) {
    if (!validSection(input.section) || !['enterprise', 'domain', 'role'].includes(input.section)) throw { status: 422, code: 'STABLE_CONTEXT_SECTION_INVALID', message: 'stable assets belong to enterprise, domain or role sections' };
    const asset = (await db.query('SELECT av.id,av.schema,a.kind,a.name FROM asset_version av JOIN asset_definition a ON a.id=av.asset_id WHERE av.id=$1', [input.versionId])).rows[0];
    if (!asset) throw { status: 422, code: 'STABLE_ASSET_VERSION_NOT_FOUND', message: `stable AssetVersion not found: ${input.versionId}` };
    const text = JSON.stringify({ kind: asset.kind, schema: asset.schema });
    stableAssetVersions.push({ section: input.section, versionId: asset.id });
    items.push({ key: `asset:${asset.id}`, section: input.section, name: asset.name, text, sourceRef: asset.id, sourceVersion: asset.id, stable: true, contentDigest: digestContent(text), locator: { assetVersionId: asset.id } });
  }
  const providerIds: string[] = [];
  let deniedCount = 0;
  const usedProviders: any[] = [];
  const sourceRefs: Array<Record<string, unknown>> = [];
  const resolve = async (provider: any, request: any, section: ContextSection) => {
    const resolved = await resolveContextProvider(db, provider, request, section);
    if (resolved.providerDenied) throw { status: 403, code: 'CONTEXT_PROVIDER_ACCESS_DENIED', message: `principal is not allowed to resolve ${provider.id}` };
    items.push(...resolved.items);
    sourceRefs.push(...resolved.items.map((item) => ({ providerId: provider.id, sourceRef: item.sourceRef, sourceVersion: item.sourceVersion ?? null, contentDigest: item.contentDigest })));
    deniedCount += resolved.deniedCount;
    providerIds.push(provider.id);
    usedProviders.push(provider);
  };
  if (body.knowledge?.providerId) {
    const provider = await loadContextProvider(db, body.knowledge.providerId);
    if (provider.source_kind !== 'knowledge-snapshot') throw { status: 422, code: 'KNOWLEDGE_PROVIDER_REQUIRED', message: 'knowledge.providerId must reference a Knowledge provider' };
    await resolve(provider, { principal, query: body.knowledge.query }, 'work');
  }
  for (const [section, providerId, facts] of [['work', body.workProviderId, body.workFacts], ['realtime', body.realtimeProviderId, body.realtimeFacts]] as const) {
    if (providerId) {
      const provider = await loadContextProvider(db, providerId);
      if (provider.source_kind !== 'request-facts') throw { status: 422, code: 'REQUEST_FACTS_PROVIDER_REQUIRED', message: `${section} provider must use imported request facts` };
      await resolve(provider, { principal, facts }, section);
    } else if (Array.isArray(facts) && facts.length) throw { status: 400, code: 'CONTEXT_PROVIDER_REQUIRED', message: `${section} facts require a ContextProvider` };
  }
  const composed = composeContext(items, tokenBudget);
  const observedAt = new Date();
  const freshness = usedProviders.length ? Math.min(...usedProviders.map((provider) => provider.freshness_seconds)) : null;
  const expiresAt = freshness == null ? null : new Date(observedAt.getTime() + freshness * 1000);
  const workContextRefs = [
    ...(Array.isArray(body.additionalWorkContextRefs) ? body.additionalWorkContextRefs : []),
    ...(Array.isArray(body.workFacts) ? body.workFacts : []).map((fact: any) => ({ ref: fact.sourceRef ?? fact.ref ?? null, version: fact.version ?? null })),
  ];
  const contextHash = digestContent({ stableAssetVersions, workContextRefs, providerIds, manifest: composed.manifest, injected: composed.injected.map((item) => ({ key: item.key, digest: item.contentDigest, tokens: item.estimatedTokens })) });
  return {
    principal, stableAssetVersions, workContextRefs, providerIds, sourceRefs, contextHash,
    manifest: composed.manifest, injected: composed.injected, status: composed.status,
    tokenBudget, estimatedTokens: composed.estimatedTokens, injectedTokens: composed.injectedTokens,
    deniedCount, trimmedCount: composed.trimmedCount, conflictCount: composed.conflictCount,
    stableTokens: composed.stableTokens, observedAt, expiresAt,
  };
}
