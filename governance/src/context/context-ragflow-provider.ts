/**
 * EAAGP-PHASE2-P1 / P1-4：RAGFlow Index Context Provider（P1-3 Adapter 的 Provider 实现）。
 *
 * 真实可用含义（在 mock 边界内）：
 *   - 走 P1-3 `integrations/ragflow-adapter.ts` 的**同一工厂**（默认确定性 mock；真实 RAGFlow 仍 NOT RUN，待 O-02）；
 *   - 返回内容带来源（sourceId / sourceGeneration）+ 版本（assetVersionId）+ digest（内容复算 digest）；
 *   - Provider ACL 拒绝 → 403 `CONTEXT_PROVIDER_ACCESS_DENIED`（不返回任何 chunk）；
 *   - 引擎不可用 → 503 `CONTEXT_PROVIDER_UNAVAILABLE`（required 时 fail-closed）。
 *
 * 边界：
 *   - 本文件不读取明文凭证；RAGFlow 模式仍由 P1-3 工厂按 SecretRef 配置并 fail-closed。
 *   - 引擎返回的 dataset/indexVersion **不是** EAAGP 版本；版本权威仍是 `asset_version.content_digest`。
 */
import type { ContextItem } from '../context-composition.js';
import { digestContent } from '../compiler.js';
import { defaultRagFlowAdapter, RagFlowError } from '../integrations/ragflow-adapter.js';
import {
  CONTEXT_ERROR_CODES,
  contextError,
  normalizeRagflowScope,
  type ContextProviderBinding,
} from './context-provider-contract.js';

export interface RagflowProviderResolution {
  items: ContextItem[];
  deniedCount: number;
  engineIndexVersion: string | null;
  providerRef: string | null;
  assetVersionId: string | null;
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function mergeAclRefs(...inputs: unknown[]): string[] {
  const values: string[] = [];
  for (const input of inputs) if (Array.isArray(input)) values.push(...input.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map((item) => item.trim()));
  return [...new Set(values)];
}

/**
 * 解析 `source_kind='ragflow-index'` 的 Provider。
 * `binding` 必须是已绑定/已发布的 eaagp.context/v1 版本（调用方在 Session 语义下已过门）。
 */
export async function resolveRagflowIndexProvider(input: {
  provider: any;
  binding: ContextProviderBinding;
  body: any;
  principalTenantId: string | null;
}): Promise<RagflowProviderResolution> {
  const { provider, binding, body } = input;
  const declarationConfig = isObject(binding.declaration?.provider?.config) ? binding.declaration.provider.config : {};
  const runtimeConfig = isObject(provider?.config) ? provider.config : {};
  const config = { ...declarationConfig, ...runtimeConfig };
  const engineDatasetId = typeof config.engineDatasetId === 'string' ? config.engineDatasetId.trim() : '';
  const indexBuildId = typeof config.indexBuildId === 'string' ? config.indexBuildId.trim() : '';
  const assetVersionId = binding.assetVersionId;
  if (!engineDatasetId || !assetVersionId) {
    throw contextError(503, CONTEXT_ERROR_CODES.PROVIDER_UNAVAILABLE,
      'ragflow-index provider is missing engineDatasetId or a bound asset version', { providerId: provider?.id ?? null });
  }
  const tenantId = input.principalTenantId ?? binding.tenantId;
  if (!tenantId) {
    throw contextError(403, CONTEXT_ERROR_CODES.TENANT_MISMATCH,
      'a tenant is required to resolve a ragflow-index provider', { providerId: provider?.id ?? null });
  }
  const aclRefs = mergeAclRefs(config.aclRefs, body?.aclRefs);
  const topK = Number.isInteger(body?.topK) ? Number(body.topK) : (Number.isInteger(config.topK) ? Number(config.topK) : 5);
  const scope = normalizeRagflowScope(config.scope);
  const adapter = defaultRagFlowAdapter();
  try {
    const result = await adapter.retrieve({
      tenantId,
      assetVersionId,
      indexBuildId,
      engineDatasetId,
      engineIndexVersion: typeof config.engineIndexVersion === 'string' ? config.engineIndexVersion : null,
      query: String(body?.query ?? '').trim(),
      topK,
      aclRefs,
      filterDocumentIds: Array.isArray(body?.filters?.documentIds) ? body.filters.documentIds : undefined,
      ...(scope !== undefined ? { scope } : {}),
    });
    const items: ContextItem[] = result.items.map((item) => ({
      key: `knowledge:${item.chunkId}`,
      section: 'work',
      name: item.chunkId,
      text: item.text,
      sourceRef: item.sourceId,
      sourceVersion: item.sourceGeneration,
      stable: false,
      // 契约 §4.4：contentDigest 必须可复算（对 text 复算），引擎 chunk digest 只放 locator 供追溯。
      contentDigest: digestContent(item.text),
      locator: {
        providerId: provider?.id ?? null,
        providerRef: binding.providerRef,
        assetVersionId,
        indexBuildId,
        engineDatasetId,
        engineIndexVersion: result.engineIndexVersion,
        documentId: item.documentId,
        chunkId: item.chunkId,
        providerChunkDigest: item.contentDigest,
        score: item.score,
      },
    }));
    return {
      items,
      deniedCount: result.deniedCount,
      engineIndexVersion: result.engineIndexVersion,
      providerRef: binding.providerRef,
      assetVersionId,
    };
  } catch (error: any) {
    if (error instanceof RagFlowError) {
      if (error.code === 'RAGFLOW_PROVIDER_DENIED') {
        throw contextError(403, CONTEXT_ERROR_CODES.PROVIDER_ACCESS_DENIED,
          'RAGFlow denied every candidate chunk for this principal', { providerId: provider?.id ?? null });
      }
      throw contextError(503, CONTEXT_ERROR_CODES.PROVIDER_UNAVAILABLE,
        `RAGFlow provider is unavailable: ${error.code}`, { providerId: provider?.id ?? null, adapterCode: error.code });
    }
    throw error;
  }
}
