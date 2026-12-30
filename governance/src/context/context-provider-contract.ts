/**
 * EAAGP-PHASE2-P1 / P1-4：Context Provider 契约常量与声明校验。
 *
 * 依据：
 *   - docs/contracts/phase2-p1-asset-unified-contract.md §5.1（context_provider_definitions 扩列约束）
 *   - docs/contracts/phase2-p1-manifest-knowledge-context.md §1.1（providerRef 正则）/§3（CONTEXT 生产者映射）
 *   - docs/adr/0019-context-provider-vs-context-forge.md（决策 2：Provider 声明资产化）
 *
 * 边界：
 *   - Provider 声明内容的权威仍是 `asset_version.schema` + `asset_version.content_digest`；
 *     `context_provider_definitions` 只是运行时注册投影（本文件不写入该表）。
 *   - 本文件是纯函数层：不做 DB 查询、不触达外部系统、不读环境变量。
 *   - 错误码是**域内新增**（不进入 TARGET_ERROR_CODES）。
 */
import { digestContent } from '../compiler.js';

export const CONTEXT_SCHEMA_VERSION = 'eaagp.context/v1';
export const CONTEXT_DELIVERY = 'REFERENCE' as const;
export const CONTEXT_ASSET_TYPE_CODE = 'context';
export const CONTEXT_PROVIDER_REF_ENV_KEY = 'CONTEXT_PROVIDER_ADAPTER_MODE';

/**
 * 契约 §1.1 / §5.1 正则（P1-11 errata D1）：`<name>@<major>.<minor>.<patch>`。
 * name 允许点/下划线/连字符（与 P0 Studio provider id、契约 §1.2 示例 `cp.mfg-order-context@1.2.0` 一致）；
 * providerRef 仍是独立必填字段，不由 provider id 自动派生。
 */
export const CONTEXT_PROVIDER_REF_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}@[0-9]+\.[0-9]+\.[0-9]+$/;
/** P0 Studio 既有 provider id 形状（可含点），与 providerRef 是**两个字段**。 */
export const CONTEXT_PROVIDER_ID_PATTERN = /^cp\.[a-z0-9][a-z0-9.-]{1,120}$/;
/** context 资产 id 形状（与 knowledge/tool 同族）。 */
export const CONTEXT_ASSET_ID_PATTERN = /^context\.[a-z0-9][a-z0-9._-]{1,120}$/;
/** Context Provider 版本标签：P1 只允许语义化三段式（providerRef 的版本部分必须逐字相等）。 */
export const CONTEXT_VERSION_LABEL_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+$/;

export const CONTEXT_SOURCE_KINDS = Object.freeze(['request-facts', 'knowledge-snapshot', 'ragflow-index'] as const);
export type ContextSourceKind = (typeof CONTEXT_SOURCE_KINDS)[number];
export const RAGFLOW_INDEX_SCOPES = Object.freeze(['build', 'adopt'] as const);
export type RagflowIndexScope = (typeof RAGFLOW_INDEX_SCOPES)[number];

/** 校验可选的 `ragflow-index` 检索域（与 `ragflow-types.ts` `RagflowRetrieveInput['scope']` 对齐；非法值 fail-closed 422）。 */
export function normalizeRagflowScope(raw: unknown): RagflowIndexScope | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !(RAGFLOW_INDEX_SCOPES as readonly string[]).includes(raw)) {
    throw contextError(422, CONTEXT_ERROR_CODES.DECLARATION_INVALID,
      `config.scope must be one of ${RAGFLOW_INDEX_SCOPES.join('/')}`, { field: 'config.scope', scope: raw });
  }
  return raw as RagflowIndexScope;
}

export const CONTEXT_ERROR_CODES = Object.freeze({
  PROVIDER_NOT_FOUND: 'CONTEXT_PROVIDER_NOT_FOUND',
  PROVIDER_DISABLED: 'CONTEXT_PROVIDER_DISABLED',
  PROVIDER_ID_INVALID: 'CONTEXT_PROVIDER_ID_INVALID',
  PROVIDER_KIND_INVALID: 'CONTEXT_PROVIDER_KIND_INVALID',
  FRESHNESS_INVALID: 'CONTEXT_FRESHNESS_INVALID',
  SNAPSHOT_REQUIRED: 'PROVIDER_SNAPSHOT_REQUIRED',
  SNAPSHOT_UNAVAILABLE: 'PROVIDER_SNAPSHOT_UNAVAILABLE',
  QUERY_REQUIRED: 'CONTEXT_QUERY_REQUIRED',
  FACT_TEXT_REQUIRED: 'CONTEXT_FACT_TEXT_REQUIRED',
  /** 契约 §5.1：未绑定资产的历史 Provider，新 Session 禁止引用。 */
  ASSET_UNBOUND: 'CONTEXT_PROVIDER_ASSET_UNBOUND',
  /** 契约 §5.1：provider_ref 与其绑定版本的声明不一致。 */
  REF_MISMATCH: 'CONTEXT_PROVIDER_REF_MISMATCH',
  /** 实现注记新增：已绑定但版本未发布（lifecycle_state !== PUBLISHED）。 */
  VERSION_NOT_PUBLISHED: 'CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED',
  /** 实现注记新增：绑定资产/版本的租户与调用主体/会话租户不一致。 */
  TENANT_MISMATCH: 'CONTEXT_PROVIDER_TENANT_MISMATCH',
  DECLARATION_INVALID: 'CONTEXT_PROVIDER_DECLARATION_INVALID',
  VERSION_LABEL_INVALID: 'CONTEXT_PROVIDER_VERSION_LABEL_INVALID',
  EVALUATION_FAILED: 'CONTEXT_PROVIDER_EVALUATION_FAILED',
  /** 契约 §4.4 / §7 的同义域内码：PDP/Provider ACL 拒绝。 */
  ACCESS_DENIED: 'CONTEXT_RESOLVE_DENIED',
  PROVIDER_ACCESS_DENIED: 'CONTEXT_PROVIDER_ACCESS_DENIED',
  PROVIDER_UNAVAILABLE: 'CONTEXT_PROVIDER_UNAVAILABLE',
  /** ADR-0019：ContextForge 仅可选 Adapter；未启用/未完成选型前 fail-closed。 */
  CONTEXT_FORGE_UNAVAILABLE: 'CONTEXT_FORGE_ADAPTER_UNAVAILABLE',
  CONTEXT_FORGE_NOT_CONFIGURED: 'CONTEXT_FORGE_ADAPTER_NOT_CONFIGURED',
  CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED: 'CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED',
} as const);

export interface DomainErrorLike extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;
}

/** 统一的域内错误（Fastify 路由的 wrap 读取 `error.status` / `error.code`）。 */
export function contextError(status: number, code: string, message: string, details?: Record<string, unknown>): DomainErrorLike {
  const error = new Error(message) as DomainErrorLike;
  error.status = status;
  error.code = code;
  if (details) error.details = details;
  return error;
}

export interface ContextProviderAuthRequirements {
  roles: string[];
}

export interface ContextProviderDeclaration {
  sourceKind: ContextSourceKind;
  supportedScopes: string[];
  freshnessSeconds: number;
  authRequirements: ContextProviderAuthRequirements;
  config: Record<string, unknown>;
  required: boolean;
}

const uniqueStrings = (values: unknown[]): string[] => [
  ...new Set(values.filter((value): value is string => typeof value === 'string').map((value) => value.trim()).filter(Boolean)),
];

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const nonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

/** Provider 声明中禁止出现明文秘密键（只允许 `secretRef` / `endpointRef`）。 */
const FORBIDDEN_CONFIG_KEY = /^(secret|apikey|api_key|password|passwd|token|credential|credentials|privatekey|private_key)$/i;

export function assertProviderRef(value: unknown, field = 'providerRef'): string {
  if (typeof value !== 'string' || !CONTEXT_PROVIDER_REF_PATTERN.test(value.trim())) {
    throw contextError(422, 'MF_PROVIDER_REF_INVALID',
      `${field} must match ^[a-z0-9][a-z0-9._-]{0,127}@[0-9]+\\.[0-9]+\\.[0-9]+$`, { field });
  }
  return value.trim();
}

export function versionLabelOfProviderRef(providerRef: string): string | null {
  const match = CONTEXT_PROVIDER_REF_PATTERN.exec(providerRef);
  return match ? providerRef.slice(providerRef.indexOf('@') + 1) : null;
}

/**
 * 规范化并校验 Provider 声明（纯函数）。
 *
 * 与 P0 Studio 入参保持兼容：`sourceKind / supportedScopes / freshnessSeconds / authRequirements / config`
 * 字段名不变；`required` 是 P1 新增（契约 §3 CONTEXT 分支：缺省 true）。
 */
export function normalizeProviderDeclaration(input: any, options: { providerId?: string; providerRef?: string } = {}): ContextProviderDeclaration {
  const sourceKind = input?.sourceKind;
  if (!CONTEXT_SOURCE_KINDS.includes(sourceKind)) {
    throw contextError(400, CONTEXT_ERROR_CODES.PROVIDER_KIND_INVALID,
      `sourceKind must be one of ${CONTEXT_SOURCE_KINDS.join('/')}`, { sourceKind: sourceKind ?? null });
  }
  const freshnessSeconds = Number(input?.freshnessSeconds ?? 30);
  if (!Number.isInteger(freshnessSeconds) || freshnessSeconds < 1 || freshnessSeconds > 86400) {
    throw contextError(422, CONTEXT_ERROR_CODES.FRESHNESS_INVALID, 'freshnessSeconds must be between 1 and 86400', { freshnessSeconds });
  }
  const supportedScopes = Array.isArray(input?.supportedScopes) ? uniqueStrings(input.supportedScopes) : [];
  const roles = Array.isArray(input?.authRequirements?.roles) ? uniqueStrings(input.authRequirements.roles) : [];
  const rawConfig = isObject(input?.config) ? input.config : {};
  for (const key of Object.keys(rawConfig)) {
    if (FORBIDDEN_CONFIG_KEY.test(key)) {
      throw contextError(422, 'SECRET_CONTENT_DETECTED',
        `provider config must reference secrets by secretRef only, forbidden key: ${key}`, { key });
    }
  }
  const config: Record<string, unknown> = {};
  if (sourceKind === 'knowledge-snapshot') {
    if (!nonEmptyString(rawConfig.snapshotId)) {
      throw contextError(422, CONTEXT_ERROR_CODES.SNAPSHOT_REQUIRED, 'a persisted Knowledge snapshotId is required', { field: 'config.snapshotId' });
    }
    config.snapshotId = rawConfig.snapshotId.trim();
  } else if (sourceKind === 'ragflow-index') {
    if (!nonEmptyString(rawConfig.engineDatasetId)) {
      throw contextError(422, CONTEXT_ERROR_CODES.DECLARATION_INVALID, 'ragflow-index requires config.engineDatasetId', { field: 'config.engineDatasetId' });
    }
    if (!nonEmptyString(rawConfig.indexBuildId)) {
      throw contextError(422, CONTEXT_ERROR_CODES.DECLARATION_INVALID, 'ragflow-index requires config.indexBuildId (provenance pin)', { field: 'config.indexBuildId' });
    }
    config.engineDatasetId = rawConfig.engineDatasetId.trim();
    config.indexBuildId = rawConfig.indexBuildId.trim();
    if (rawConfig.engineIndexVersion !== undefined && rawConfig.engineIndexVersion !== null) {
      config.engineIndexVersion = String(rawConfig.engineIndexVersion).trim();
    }
    if (Array.isArray(rawConfig.aclRefs)) config.aclRefs = uniqueStrings(rawConfig.aclRefs);
    const topK = rawConfig.topK === undefined ? null : Number(rawConfig.topK);
    if (topK !== null) {
      if (!Number.isInteger(topK) || topK < 1 || topK > 50) {
        throw contextError(422, CONTEXT_ERROR_CODES.DECLARATION_INVALID, 'config.topK must be an integer between 1 and 50', { topK });
      }
      config.topK = topK;
    }
    const scope = normalizeRagflowScope(rawConfig.scope);
    if (scope !== undefined) config.scope = scope;
  }
  const required = input?.required === undefined ? true : input.required === true;
  return { sourceKind, supportedScopes, freshnessSeconds, authRequirements: { roles }, config, required };
}

/** Provider 声明决定的分节能力（非授权；实际能否解析仍以 PDP + Provider ACL 为准）。 */
export function sectionsForSourceKind(sourceKind: string): string[] {
  if (sourceKind === 'request-facts') return ['work', 'realtime'];
  return ['work'];
}

/**
 * 构造 `eaagp.context/v1` 版本内容（asset_version.schema 的权威形态）。
 * 只放元数据/引用/digest，不放正文、chunk、endpoint、secret（契约 §4 禁止项）。
 */
export function buildContextProviderContent(input: {
  providerId: string;
  providerRef: string;
  declaration: ContextProviderDeclaration;
  tenantId: string;
  label?: string | null;
}): Record<string, unknown> {
  const providerRef = assertProviderRef(input.providerRef);
  const sections = sectionsForSourceKind(input.declaration.sourceKind);
  return {
    schemaVersion: CONTEXT_SCHEMA_VERSION,
    label: input.label ?? null,
    provider: {
      providerId: input.providerId,
      providerRef,
      sourceKind: input.declaration.sourceKind,
      supportedScopes: [...input.declaration.supportedScopes],
      freshnessSeconds: input.declaration.freshnessSeconds,
      authRequirements: { roles: [...input.declaration.authRequirements.roles] },
      config: { ...input.declaration.config },
      required: input.declaration.required,
      sections,
    },
    providerRef,
    delivery: CONTEXT_DELIVERY,
    required: input.declaration.required,
    accessScope: `tenant:${input.tenantId}`,
    capabilities: { reference: true, sourceKind: input.declaration.sourceKind, sections },
  };
}

/** 契约 §7 第 3 项：`content_digest` 由 provider 声明 canonical JSON 复算。 */
export function contextProviderContentDigest(content: unknown): string {
  return digestContent(content);
}

/** 绑定投影（describe / check-access / resolve 共用的只读视图）。 */
export interface ContextProviderBinding {
  bound: boolean;
  assetId: string | null;
  assetVersionId: string | null;
  providerRef: string | null;
  delivery: string | null;
  lifecycleState: string | null;
  contentDigest: string | null;
  schemaVersion: string | null;
  versionLabel: string | null;
  tenantId: string | null;
  assetStatus: string | null;
  declaration: any | null;
}

export const UNBOUND_BINDING: Readonly<ContextProviderBinding> = Object.freeze({
  bound: false,
  assetId: null,
  assetVersionId: null,
  providerRef: null,
  delivery: null,
  lifecycleState: null,
  contentDigest: null,
  schemaVersion: null,
  versionLabel: null,
  tenantId: null,
  assetStatus: null,
  declaration: null,
});

/** ContextForge 只允许作为 Adapter 接入（providerRef 前缀识别；不做核心验收依赖）。 */
export const CONTEXT_FORGE_PROVIDER_REF_PREFIX = 'context-forge@';
export function isContextForgeProviderRef(providerRef: unknown): boolean {
  return typeof providerRef === 'string' && providerRef.trim().startsWith(CONTEXT_FORGE_PROVIDER_REF_PREFIX);
}
