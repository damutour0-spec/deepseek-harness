/**
 * EAAGP-PHASE2-P1 / P1-3：RAGFlow Adapter 工厂（mock 默认；真实实现预留、fail-closed）。
 *
 * `createRagFlowAdapterFromEnv` 是 Index Build 服务/路由的唯一构造入口：
 *   - `RAGFLOW_ADAPTER_MODE=mock`（默认）→ 确定性 mock fixture；
 *   - `RAGFLOW_ADAPTER_MODE=ragflow|remote` → 需要 `RAGFLOW_ENDPOINT` + `RAGFLOW_API_KEY_SECRET_REF`，
 *     构造成功但方法一律 `RAGFLOW_REMOTE_NOT_IMPLEMENTED`（真实 RAGFlow NOT RUN，待 O-02）；
 *   - 配置缺失/模式非法 → 构造期 fail-closed（503/422），绝不静默降级到 mock 冒充真实引擎。
 *
 * 本文件不读取任何明文凭证：`RAGFLOW_API_KEY_SECRET_REF` 只是 SecretRef 名称。
 */
import { createMockRagFlowAdapter, type MockRagFlowAdapterOptions } from './ragflow-mock.js';
import { RemoteRagFlowAdapter } from './ragflow-remote.js';
import {
  DEFAULT_RAGFLOW_PROVIDER_REF,
  RagFlowError,
  RAGFLOW_ERROR_CODES,
  type RagflowAdapter,
} from './ragflow-types.js';

export function createRagFlowAdapterFromEnv(
  env: Record<string, string | undefined> = process.env,
  options: MockRagFlowAdapterOptions = {},
): RagflowAdapter {
  const rawMode = String(env.RAGFLOW_ADAPTER_MODE ?? 'mock').trim().toLowerCase();
  const providerRef = String(env.RAGFLOW_PROVIDER_REF ?? '').trim() || DEFAULT_RAGFLOW_PROVIDER_REF;

  if (rawMode === 'mock') return createMockRagFlowAdapter({ ...options, providerRef });
  if (rawMode === 'ragflow' || rawMode === 'remote') {
    const endpoint = String(env.RAGFLOW_ENDPOINT ?? '').trim();
    const secretRef = String(env.RAGFLOW_API_KEY_SECRET_REF ?? '').trim();
    if (!endpoint || !secretRef) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
        'RAGFLOW_ADAPTER_MODE=ragflow requires RAGFLOW_ENDPOINT and RAGFLOW_API_KEY_SECRET_REF (SecretRef only)', {
          hasEndpoint: Boolean(endpoint), hasSecretRef: Boolean(secretRef),
        });
    }
    return new RemoteRagFlowAdapter({ endpoint, secretRef, providerRef });
  }
  throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_MODE_INVALID, 422,
    `RAGFLOW_ADAPTER_MODE must be mock/ragflow/remote, got ${rawMode}`, { mode: rawMode });
}

/** 供测试/服务复用：从错误恢复为领域错误码（不吞掉非 adapter 错误）。 */
export function ragflowErrorCode(error: unknown): string | null {
  return error instanceof RagFlowError ? error.code : null;
}

interface CachedAdapter {
  key: string;
  adapter: RagflowAdapter;
}

let cachedDefaultAdapter: CachedAdapter | null = null;

/**
 * 进程级默认 Adapter（按配置缓存）：mock 的 dataset 状态是进程内 fixture，
 * 必须让「创建 build → verify → retrieve」复用同一实例；remote 模式无状态，可安全缓存。
 * 测试可调用 `resetRagFlowAdapterCache()` 切换模式/注入故障。
 */
export function defaultRagFlowAdapter(
  env: Record<string, string | undefined> = process.env,
  options: MockRagFlowAdapterOptions = {},
): RagflowAdapter {
  const key = [
    String(env.RAGFLOW_ADAPTER_MODE ?? 'mock').trim().toLowerCase(),
    String(env.RAGFLOW_ENDPOINT ?? '').trim(),
    String(env.RAGFLOW_API_KEY_SECRET_REF ?? '').trim(),
    String(env.RAGFLOW_PROVIDER_REF ?? '').trim(),
    options.failCreateDataset ? 'failCreate' : '',
    options.failIndexBuild ? 'failIndex' : '',
  ].join('|');
  if (cachedDefaultAdapter && cachedDefaultAdapter.key === key) return cachedDefaultAdapter.adapter;
  const adapter = createRagFlowAdapterFromEnv(env, options);
  cachedDefaultAdapter = { key, adapter };
  return adapter;
}

export function resetRagFlowAdapterCache(): void {
  cachedDefaultAdapter = null;
}

export * from './ragflow-types.js';
export { createMockRagFlowAdapter, MockRagFlowAdapter } from './ragflow-mock.js';
export { RemoteRagFlowAdapter } from './ragflow-remote.js';
export type { MockRagFlowAdapterOptions } from './ragflow-mock.js';
