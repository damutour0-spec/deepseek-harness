/**
 * EAAGP-PHASE2-P1 / P1-3 + P1-13：RAGFlow Adapter 工厂（mock 默认；remote 真实 HTTP）。
 *
 * `createRagFlowAdapterFromEnv` 是 Index Build 服务/路由的唯一构造入口：
 *   - `RAGFLOW_MODE=mock`（默认，测试/离线）→ 确定性 mock fixture；
 *   - `RAGFLOW_MODE=remote`（生产；兼容旧名 `RAGFLOW_ADAPTER_MODE=ragflow|remote`）
 *     → `RemoteRagFlowAdapter`，需要 `RAGFLOW_API_KEY_SECRET`（SecretRef）；
 *   - 配置缺失/模式非法 → 构造期 fail-closed（503/422），绝不静默降级到 mock 冒充真实引擎。
 *
 * 配置（新名优先，旧名兼容）：
 *   | 新名 | 旧名（兼容） | 默认 |
 *   |---|---|---|
 *   | RAGFLOW_MODE | RAGFLOW_ADAPTER_MODE | mock |
 *   | RAGFLOW_BASE_URL | RAGFLOW_ENDPOINT | http://10.0.3.82:9380 |
 *   | RAGFLOW_API_KEY_SECRET | RAGFLOW_API_KEY_SECRET_REF | 空（remote 必须） |
 *   | RAGFLOW_TIMEOUT_MS / RAGFLOW_CONNECT_TIMEOUT_MS | — | 15000 / 5000 |
 *   | RAGFLOW_INDEX_POLL_TIMEOUT_MS / RAGFLOW_INDEX_POLL_INTERVAL_MS | — | 60000 / 1000 |
 *   | RAGFLOW_RETRIEVE_SIMILARITY_THRESHOLD | — | 0.2 |
 *   | RAGFLOW_PARSER_ID | — | naive（P1-17：运行版 `parse_type=1` 必填的内置解析器） |
 *   | RAGFLOW_PROVIDER_REF | — | ragflow-provider@1.0.0 |
 *
 * 凭证：工厂只把 SecretRef 字符串传给 Adapter；`file:`/`env:` 由 Adapter 在构造期解析，
 * 明文值不进入返回对象、缓存键、错误或日志（缓存键使用摘要指纹）。
 */
import { digestContent } from '../compiler.js';
import { createMockRagFlowAdapter, type MockRagFlowAdapterOptions } from './ragflow-mock.js';
import {
  RAGFLOW_REMOTE_DEFAULTS,
  RemoteRagFlowAdapter,
} from './ragflow-remote.js';
import {
  DEFAULT_RAGFLOW_PROVIDER_REF,
  RagFlowError,
  RAGFLOW_ERROR_CODES,
  type RagflowAdapter,
} from './ragflow-types.js';

function positiveInt(value: string | undefined, fallback: number): number {
  const number = Number(String(value ?? '').trim());
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

function threshold(value: string | undefined): number {
  const number = Number(String(value ?? '').trim());
  return Number.isFinite(number) && number >= 0 && number <= 1 ? number : RAGFLOW_REMOTE_DEFAULTS.similarityThreshold;
}

export function createRagFlowAdapterFromEnv(
  env: Record<string, string | undefined> = process.env,
  options: MockRagFlowAdapterOptions = {},
): RagflowAdapter {
  const rawMode = String(env.RAGFLOW_MODE ?? env.RAGFLOW_ADAPTER_MODE ?? 'mock').trim().toLowerCase();
  const providerRef = String(env.RAGFLOW_PROVIDER_REF ?? '').trim() || DEFAULT_RAGFLOW_PROVIDER_REF;

  if (rawMode === 'mock') return createMockRagFlowAdapter({ ...options, providerRef });
  if (rawMode === 'ragflow' || rawMode === 'remote') {
    // 兼容旧名：P1-3 时代只接受 `RAGFLOW_ENDPOINT` + `RAGFLOW_API_KEY_SECRET_REF`。
    // 显式 baseUrl 才传给 Adapter；未配置时由 Adapter 使用 ragflow.json 的 baseUrl 或生产默认值。
    const configuredBaseUrl = String(env.RAGFLOW_BASE_URL ?? env.RAGFLOW_ENDPOINT ?? '').trim();
    const apiKeySecret = String(env.RAGFLOW_API_KEY_SECRET ?? env.RAGFLOW_API_KEY_SECRET_REF ?? '').trim();
    if (!apiKeySecret) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
        'RAGFLOW_MODE=remote requires RAGFLOW_API_KEY_SECRET (SecretRef: file:<path> or env:<NAME>)', {
          hasApiKeySecret: false,
        });
    }
    return new RemoteRagFlowAdapter({
      ...(configuredBaseUrl ? { baseUrl: configuredBaseUrl } : {}),
      apiKeySecret,
      providerRef,
      env,
      timeoutMs: positiveInt(env.RAGFLOW_TIMEOUT_MS, RAGFLOW_REMOTE_DEFAULTS.timeoutMs),
      connectTimeoutMs: positiveInt(env.RAGFLOW_CONNECT_TIMEOUT_MS, RAGFLOW_REMOTE_DEFAULTS.connectTimeoutMs),
      indexPollTimeoutMs: positiveInt(env.RAGFLOW_INDEX_POLL_TIMEOUT_MS, RAGFLOW_REMOTE_DEFAULTS.indexPollTimeoutMs),
      indexPollIntervalMs: positiveInt(env.RAGFLOW_INDEX_POLL_INTERVAL_MS, RAGFLOW_REMOTE_DEFAULTS.indexPollIntervalMs),
      similarityThreshold: threshold(env.RAGFLOW_RETRIEVE_SIMILARITY_THRESHOLD),
      parserId: String(env.RAGFLOW_PARSER_ID ?? '').trim() || undefined,
    });
  }
  throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_MODE_INVALID, 422,
    `RAGFLOW_MODE must be mock/remote (legacy ragflow accepted), got ${rawMode}`, { mode: rawMode });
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
 * 缓存键中的凭证使用摘要指纹，明文 API Key 不进入缓存键。
 * 测试可调用 `resetRagFlowAdapterCache()` 切换模式/注入故障。
 */
export function defaultRagFlowAdapter(
  env: Record<string, string | undefined> = process.env,
  options: MockRagFlowAdapterOptions = {},
): RagflowAdapter {
  const mode = String(env.RAGFLOW_MODE ?? env.RAGFLOW_ADAPTER_MODE ?? 'mock').trim().toLowerCase();
  const secretSpec = String(env.RAGFLOW_API_KEY_SECRET ?? env.RAGFLOW_API_KEY_SECRET_REF ?? '').trim();
  const key = [
    mode,
    String(env.RAGFLOW_BASE_URL ?? env.RAGFLOW_ENDPOINT ?? '').trim(),
    secretSpec ? digestContent(secretSpec).slice('sha256:'.length, 'sha256:'.length + 16) : '',
    String(env.RAGFLOW_PROVIDER_REF ?? '').trim(),
    String(env.RAGFLOW_TIMEOUT_MS ?? '').trim(),
    String(env.RAGFLOW_CONNECT_TIMEOUT_MS ?? '').trim(),
    String(env.RAGFLOW_INDEX_POLL_TIMEOUT_MS ?? '').trim(),
    String(env.RAGFLOW_INDEX_POLL_INTERVAL_MS ?? '').trim(),
    String(env.RAGFLOW_RETRIEVE_SIMILARITY_THRESHOLD ?? '').trim(),
    String(env.RAGFLOW_PARSER_ID ?? '').trim(),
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
export {
  DEFAULT_RAGFLOW_BASE_URL,
  decodeRagFlowDocumentName,
  encodeRagFlowDocumentName,
  RAGFLOW_REMOTE_DEFAULTS,
  RemoteRagFlowAdapter,
  ragFlowDatasetName,
  sha256TextDigest,
} from './ragflow-remote.js';
export type { MockRagFlowAdapterOptions, MockAdoptedDatasetDocument, MockAdoptedDatasetSeed } from './ragflow-mock.js';
export type { RagflowRunStatus, RemoteRagFlowConfig } from './ragflow-remote.js';
