/**
 * EAAGP-PHASE2-P1 / P1-4：ContextForge 可选 Adapter（**接口 + fail-closed 占位**）。
 *
 * ADR-0019 决策 3：
 *   - ContextForge 只做可选 PoC，允许以 Adapter 方式接入（providerRef=`context-forge@x.y.z`）；
 *   - 不得成为 P1 核心验收依赖（场景 A 不依赖它）；
 *   - 不得绕过 PDP/PEP，不得把 ContextForge 的 ACL 当作 EAAGP 授权；
 *   - 未完成选型门槛（版本固定、数据边界、退出机制）前只能标记「候选/待 PoC」。
 *
 * 实现边界（本卡硬约束）：
 *   - 不接生产、不发任何网络请求（测试用替换 globalThis.fetch 断言的正是这一点）；
 *   - 未配置 / 已配置但远端未实现，`resolve` 一律 503 fail-closed；
 *   - `describe` 只报告能力，不返回秘密，`externalSystemCalled:false`。
 */
import {
  CONTEXT_ERROR_CODES,
  contextError,
  isContextForgeProviderRef,
} from './context-provider-contract.js';

export type ContextForgeAdapterMode = 'disabled' | 'configured';

export interface ContextForgeAdapterInfo {
  kind: 'context-forge';
  providerRef: string;
  mode: ContextForgeAdapterMode;
  /** P1 恒为 false：接口已预留但真实远端未实现（NOT RUN，待 O-02/D1 选型）。 */
  available: false;
  failClosed: true;
  externalSystemCalled: false;
  reasonCode: string;
}

export interface ContextForgeAdapter {
  readonly providerRef: string;
  readonly mode: ContextForgeAdapterMode;
  describe(): ContextForgeAdapterInfo;
  /** 永远 fail-closed；返回类型为 never 以便调用方无需处理“部分内容”。 */
  resolve(): Promise<never>;
}

class DisabledContextForgeAdapter implements ContextForgeAdapter {
  readonly mode = 'disabled' as const;
  readonly providerRef: string;

  constructor(providerRef: string) {
    this.providerRef = providerRef;
  }

  describe(): ContextForgeAdapterInfo {
    return {
      kind: 'context-forge',
      providerRef: this.providerRef,
      mode: this.mode,
      available: false,
      failClosed: true,
      externalSystemCalled: false,
      reasonCode: CONTEXT_ERROR_CODES.CONTEXT_FORGE_UNAVAILABLE,
    };
  }

  async resolve(): Promise<never> {
    throw contextError(503, CONTEXT_ERROR_CODES.CONTEXT_FORGE_UNAVAILABLE,
      'ContextForge adapter is disabled; P1 context providers must resolve through an EAAGP provider (ADR-0019)', {
        providerRef: this.providerRef,
        hint: 'CONTEXT_FORGE_ADAPTER_MODE must remain disabled until O-02/D1 selection gates are closed',
      });
  }
}

class ConfiguredButUnimplementedContextForgeAdapter implements ContextForgeAdapter {
  readonly mode = 'configured' as const;
  readonly providerRef: string;
  readonly endpointRef: string | null;

  constructor(providerRef: string, endpointRef: string | null) {
    this.providerRef = providerRef;
    this.endpointRef = endpointRef;
  }

  describe(): ContextForgeAdapterInfo {
    return {
      kind: 'context-forge',
      providerRef: this.providerRef,
      mode: this.mode,
      available: false,
      failClosed: true,
      externalSystemCalled: false,
      reasonCode: CONTEXT_ERROR_CODES.CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED,
    };
  }

  async resolve(): Promise<never> {
    throw contextError(503, CONTEXT_ERROR_CODES.CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED,
      'ContextForge remote adapter is not implemented; no network call is made in P1 (NOT RUN, pending O-02/D1)', {
        providerRef: this.providerRef, endpointRef: this.endpointRef,
      });
  }
}

/**
 * 构造 ContextForge Adapter。**不抛错**：配置缺失也返回 disabled adapter，
 * 让 describe 仍可安全回显「不可用 / fail-closed」，resolve 则 503。
 */
export function createContextForgeAdapter(
  providerRef: string,
  env: Record<string, string | undefined> = process.env,
): ContextForgeAdapter {
  const mode = String(env.CONTEXT_FORGE_ADAPTER_MODE ?? 'disabled').trim().toLowerCase();
  if (mode !== 'configured' && mode !== 'poc' && mode !== 'remote') return new DisabledContextForgeAdapter(providerRef);
  const endpoint = String(env.CONTEXT_FORGE_ENDPOINT ?? '').trim();
  const secretRef = String(env.CONTEXT_FORGE_SECRET_REF ?? '').trim();
  if (!endpoint || !secretRef) {
    // 配置不完整：仍 fail-closed，但把原因暴露为未配置（describe 可读）。
    return {
      providerRef,
      mode: 'configured',
      describe: () => ({
        kind: 'context-forge' as const,
        providerRef,
        mode: 'configured' as const,
        available: false as const,
        failClosed: true as const,
        externalSystemCalled: false as const,
        reasonCode: CONTEXT_ERROR_CODES.CONTEXT_FORGE_NOT_CONFIGURED,
      }),
      resolve: async (): Promise<never> => {
        throw contextError(503, CONTEXT_ERROR_CODES.CONTEXT_FORGE_NOT_CONFIGURED,
          'CONTEXT_FORGE_ADAPTER_MODE requires CONTEXT_FORGE_ENDPOINT and CONTEXT_FORGE_SECRET_REF (SecretRef only)', {
            providerRef,
          });
      },
    };
  }
  return new ConfiguredButUnimplementedContextForgeAdapter(providerRef, endpoint);
}

/** Provider 是否走 ContextForge Adapter（按 providerRef 前缀；与具体实现解耦）。 */
export function contextForgeAdapterFor(providerRef: unknown, env: Record<string, string | undefined> = process.env): ContextForgeAdapter | null {
  if (!isContextForgeProviderRef(providerRef)) return null;
  return createContextForgeAdapter(String(providerRef).trim(), env);
}

// M5 预热（默认 OFF）：最小只读治理适配器导出；不影响既有 P1 `createContextForgeAdapter` 默认 fail-closed 行为。
export {
  CONTEXTFORGE_ADAPTER_ENABLED_ENV,
  CONTEXTFORGE_ADAPTER_KILL_SWITCH_ENV,
  CONTEXTFORGE_ALLOWED_ORIGINS_ENV,
  CONTEXTFORGE_BASE_URL_ENV,
  CONTEXTFORGE_READONLY_ALLOWED_METHODS,
  CONTEXTFORGE_READONLY_DEFAULTS,
  CONTEXTFORGE_READONLY_ENDPOINTS,
  CONTEXTFORGE_READONLY_ERROR_CODES,
  CONTEXTFORGE_TIMEOUT_MS_ENV,
  ContextForgeReadOnlyError,
  assertOutboundOriginAllowed,
  assertReadOnlyHttpMethod,
  createContextForgeReadOnlyAdapter,
  evaluateContextForgeFeatureGate,
  formatContextForgeLogEntry,
  parseAllowedOrigins,
  sanitizeContextForgeText,
  validateBaseUrl,
  validateTenantId,
} from './context-forge-readonly-adapter.js';
export type {
  ContextForgeCatalogResult,
  ContextForgeDiscoverInput,
  ContextForgeDiscoverServersResult,
  ContextForgeDiscoverToolsResult,
  ContextForgeFeatureGateStatus,
  ContextForgeHealthInput,
  ContextForgeHealthResult,
  ContextForgeInputSchemaSummary,
  ContextForgeLogEventInput,
  ContextForgeReadOnlyAdapter,
  ContextForgeReadOnlyAdapterInfo,
  ContextForgeReadOnlyAdapterOptions,
  ContextForgeReadOnlyErrorCode,
  ContextForgeReadOnlyHttpMethod,
  ContextForgeSanitizedLogEntry,
  ContextForgeServerDescriptor,
  ContextForgeToolDescriptor,
} from './context-forge-readonly-adapter.js';
