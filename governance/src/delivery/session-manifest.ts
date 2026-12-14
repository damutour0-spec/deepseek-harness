// SessionManifest 生成、签发与客户端侧验签（resource-manifest-contract §4/§6.1）。
//
// 本切片只做"签发前的解析/裁剪/不变量校验 + 签名 + 验签"纯函数层：
//   - ReleaseManifest 由 T4-ASSET 已实现（governance/src/asset-production.ts），此处只消费并复算 digest；
//   - UsageGrant / DSHResource 的权威数据源（S2 / S1b）尚未实现，调用方以快照传入，
//     本模块对快照做 fail-closed 校验，不代替 MKT/FLT 存储。
import { randomUUID } from 'node:crypto';
import { digestContent } from '../compiler.js';
import {
  SESSION_MANIFEST_SCHEMA_VERSION_V2,
  assertDigest,
  isSupportedReleaseManifestSchema,
  isSupportedSessionManifestSchema,
  assertNoLatest,
  bodyDigest,
  fail,
  iso,
  nowMs,
  satisfiesRuntimeRequirements,
  signDetached,
  verifyDetached,
  type SignatureEnvelope,
  type SigningConfig,
  type TrustedKey,
} from './schema.js';
import { buildSessionLease, type SessionLease } from './session-lease.js';
import {
  CONTEXT_PROVIDER_NODE_CAPABILITY,
  KNOWLEDGE_REFERENCE_NODE_CAPABILITY,
  contextProviderDeliveryForNode,
  contextProviderDeliveryLimitation,
  knowledgeReferenceDeliveryForNode,
  knowledgeReferenceDeliveryLimitation,
  ontologyDeliveryForNode,
  ontologyDeliveryLimitation,
} from './capabilities.js';

export type EntryType = 'ROLE' | 'SKILL' | 'TOOL' | 'KB' | 'POLICY' | 'MODEL' | 'MEMORY' | 'RUNTIME' | 'ONTOLOGY' | 'KNOWLEDGE' | 'CONTEXT';
export type DeliveryChannel = 'CONFIG' | 'ARTIFACT' | 'GATEWAY' | 'CONNECTOR' | 'REFERENCE';
/** P1-5：REFERENCE 通道的 Entry 类型（无正文，只固定「哪份资产的哪个版本/构建/Provider」）。 */
export type ReferenceEntryType = 'KNOWLEDGE' | 'CONTEXT';

/**
 * P0-5b：ONTOLOGY 下发 gate 的既有环境变量开关从 `capabilities.ts` 重导出（兼容既有导入方）。
 * 判定优先级：显式 `ontologyDelivery` > 节点上报 capability > 环境变量。
 */
export { ONTOLOGY_DELIVERY_GATE_ENV, ontologyDeliveryEnabled } from './capabilities.js';

export interface ManifestEntry {
  type: EntryType;
  ref: string;
  version: string;
  digest: string;
  delivery: DeliveryChannel;
  mandatory: boolean;
  /**
   * P1-5（契约 §1.1）：REFERENCE Entry 的冻结字段。KNOWLEDGE/CONTEXT 必填；
   * 历史 Entry（ROLE/SKILL/TOOL/POLICY/MODEL/RUNTIME/ONTOLOGY）不要求。
   * `ref`/`version`/`mandatory` 仍是权威 P0 字段，P1 只做「超集 + 等值约束」。
   */
  assetId?: string;
  assetVersionId?: string;
  indexBuildId?: string | null;
  providerRef?: string;
  accessScope?: string;
  required?: boolean;
  metadata?: Record<string, any>;
}

export interface CapabilitySet {
  skills: string[];
  tools: string[];
  contexts: string[];
  dataScopes: string[];
  /**
   * P1-5 第 5 维：`<assetId>@<version>` 形式的 KNOWLEDGE 能力。
   * **仅当 Grant 声明了 knowledge 能力时输出**（历史 Grant / SessionManifest 逐字节不变）。
   */
  knowledge?: string[];
}

export interface UsageGrantSnapshot {
  grantId: string;
  tenantId: string;
  status: string;
  subject: { userId?: string | null; orgPositionIds?: string[] };
  releaseId: string;
  releaseContentDigest: string;
  allowedCapabilities: Partial<CapabilitySet>;
  expiresAt?: string | null;
  revision?: number | string;
}

export interface DshResourceSnapshot {
  resourceId: string;
  tenantId: string;
  status: string;
  attestationDigest: string;
  attestationExpiresAt: string;
  runtimeVersion: string;
  nodeKeyId?: string | null;
}

export interface SessionPrincipal {
  userId: string;
  orgPositionIds: string[];
  subjectType?: string;
  displayRef?: string;
}

export interface BuildSessionManifestInput {
  principal: SessionPrincipal;
  grant: UsageGrantSnapshot;
  resource: DshResourceSnapshot;
  releaseManifest: Record<string, any>;
  releaseTrustedKeys?: TrustedKey[];
  sessionId?: string;
  sessionManifestId?: string;
  policyVersion?: string;
  dataFlowPolicy?: Record<string, unknown> | null;
  offlinePolicy?: { mode?: string; maxOfflineSeconds?: number; highRiskToolsAllowed?: boolean } | null;
  runtimeConfig?: Record<string, unknown> | null;
  leaseTtlSeconds?: number;
  maxLeaseTtlSeconds?: number;
  revocationEpoch?: number;
  resolvedVersionReason?: string;
  now?: Date | string | number;
  /**
   * P0-5b：节点上报的 capability（来自 node.capabilities / 节点心跳）。
   * - 数组（含空数组）= 已上报：只有 `ontology.artifact.v1` 才下发 ONTOLOGY；
   * - undefined/null = 未上报：回退环境变量 `EAAGP_ONTOLOGY_DELIVERY`（默认关闭）。
   */
  nodeCapabilities?: string[] | null;
  /**
   * P0-4：ONTOLOGY Entry 下发开关（显式覆盖，优先级最高）。
   * 未传时按节点 capability → 环境变量 `EAAGP_ONTOLOGY_DELIVERY` 判定。
   */
  ontologyDelivery?: boolean;
  /**
   * P1-5：KNOWLEDGE / CONTEXT Entry 下发开关（显式覆盖，优先级最高）。
   * 未传时按节点 capability（`knowledge.reference.v1` / `context.provider.v1`）→ 环境变量（默认关闭）判定。
   */
  knowledgeDelivery?: boolean;
  contextProviderDelivery?: boolean;
  /** 环境变量来源（默认 process.env；测试可注入，避免污染进程环境）。 */
  env?: NodeJS.ProcessEnv;
  signing: SigningConfig;
  /** 契约 §2.2 用途隔离：Lease 应与 Manifest 使用不同密钥；未提供时回退到 signing（仅隔离开发环境）。 */
  leaseSigning?: SigningConfig;
}

export interface BuildSessionManifestResult {
  manifest: Record<string, any>;
  contentDigest: string;
  lease: SessionLease;
  resolvedVersion: { releaseId: string; revision: number | string; digest: string; reason: string };
  capabilities: CapabilitySet;
  limitations: string[];
}

const MAX_SESSION_ENTRIES = 256;
const MAX_MANIFEST_BYTES = 256 * 1024;
const ENTRY_TYPES = new Set<EntryType>([
  'ROLE', 'SKILL', 'TOOL', 'KB', 'POLICY', 'MODEL', 'MEMORY', 'RUNTIME', 'ONTOLOGY', 'KNOWLEDGE', 'CONTEXT',
]);
/** P0 历史 Entry 类型：只读兼容（历史 Manifest 仍可验签），P1 新构建禁止产出。 */
export const LEGACY_ENTRY_TYPES = Object.freeze(['KB', 'MEMORY'] as const);
export const LEGACY_ENTRY_TYPE_FORBIDDEN = 'MF_LEGACY_ENTRY_TYPE_FORBIDDEN';

/**
 * 契约 §1.1：`providerRef` 正则（P1-11 errata D1：name 允许点/下划线/连字符；版本部分逐字 `major.minor.patch`）。
 * providerRef 是独立必填字段，不从 assetId/provider id 派生。
 */
export const MANIFEST_PROVIDER_REF_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}@[0-9]+\.[0-9]+\.[0-9]+$/;
/** 契约 §1.4：`accessScope` 语法（声明性，不是授权）。 */
export const MANIFEST_ACCESS_SCOPE_PATTERN = /^(tenant|data-scope|org-position|user):[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/;
/** 契约 §1.5：`metadata` 体量上限（>8 KiB → MF_INVALID_ENTRY）。 */
export const MAX_REFERENCE_ENTRY_METADATA_BYTES = 8 * 1024;
/** 契约 §1.5：允许的 metadata 键（白名单；其它键忽略且不参与 digest 语义）。 */
export const REFERENCE_ENTRY_METADATA_KEYS: Readonly<Record<ReferenceEntryType, readonly string[]>> = Object.freeze({
  KNOWLEDGE: Object.freeze(['schemaVersion', 'indexBuildDigest', 'retrievalMode', 'aclRef', 'contentLanguage', 'note']),
  // ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE：verificationDigest / evaluationRunId 是 CONTEXT 的验证结果
  // （精确版本 + Digest 上的 passed `context.provider-contract/1` 评估证据），属五项引用闭包之一。
  CONTEXT: Object.freeze(['schemaVersion', 'supportedSections', 'freshnessSeconds', 'sourceKind', 'verificationDigest', 'evaluationRunId', 'note']),
});
/** 契约 §1.5 禁止项：正文 / chunk / endpoint / secret / 用户清单。命中即拒绝（fail-closed）。 */
const FORBIDDEN_METADATA_KEYS = new Set([
  'text', 'content', 'body', 'chunks', 'chunk', 'endpoint', 'secret', 'secrets', 'credential', 'credentials',
  'users', 'userlist', 'documenttext',
]);

/** `accessScope` 解析（语法已由 normalize 校验；不可解析 → null，调用方 fail-closed）。 */
export function parseAccessScope(scope: string): { kind: 'tenant' | 'data-scope' | 'org-position' | 'user'; value: string } | null {
  const match = MANIFEST_ACCESS_SCOPE_PATTERN.exec(String(scope ?? '').trim());
  if (!match) return null;
  const kind = match[1] as 'tenant' | 'data-scope' | 'org-position' | 'user';
  return { kind, value: String(scope).trim().slice(kind.length + 1) };
}

export function isReferenceEntryType(type: unknown): type is ReferenceEntryType {
  return type === 'KNOWLEDGE' || type === 'CONTEXT';
}

/**
 * P1 新产物门：KB/MEMORY 只允许出现在历史 Manifest（由 `verifySessionManifest` 读取），
 * 新构建（RolePackage→BuildArtifact→ReleaseManifest）不得产出。
 * P1-2 只提供可执行断言；接线点是 P1-5 的构建映射（`asset-production.ts` 当前禁止修改，O-03）。
 */
export function assertNoLegacyEntryTypes(entries: unknown): void {
  if (!Array.isArray(entries)) return;
  for (const [index, entry] of entries.entries()) {
    if (entry && typeof entry === 'object' && (LEGACY_ENTRY_TYPES as readonly string[]).includes(String((entry as any).type))) {
      fail(422, LEGACY_ENTRY_TYPE_FORBIDDEN,
        `entries[${index}].type ${String((entry as any).type)} is a legacy-only alias (KB/MEMORY); new builds must emit KNOWLEDGE/CONTEXT`);
    }
  }
}
const DELIVERY_BY_TYPE: Record<EntryType, DeliveryChannel[]> = {
  ROLE: ['CONFIG'],
  SKILL: ['ARTIFACT'],
  // TOOL 的 LOCAL 工具 delivery 取值尚未冻结（handoff GAP-04）；仅允许 CONFIG + executionMode=local。
  TOOL: ['GATEWAY', 'CONNECTOR', 'CONFIG'],
  KB: ['CONNECTOR'],
  POLICY: ['CONFIG'],
  MODEL: ['REFERENCE'],
  MEMORY: ['REFERENCE'],
  RUNTIME: ['CONFIG'],
  // P0-4：Ontology compiled JSON 只经 ARTIFACT 下发（GATEWAY/CONNECTOR 是工具通道，不是语义交付）。
  ONTOLOGY: ['ARTIFACT'],
  // P1-5：KNOWLEDGE/CONTEXT 只经 REFERENCE 下发（无正文；正文由 Provider 在运行期按授权解析）。
  KNOWLEDGE: ['REFERENCE'],
  CONTEXT: ['REFERENCE'],
};
const DEFAULT_MANDATORY: Record<EntryType, boolean> = {
  ROLE: true,
  SKILL: false,
  TOOL: true,
  KB: false,
  POLICY: true,
  MODEL: false,
  MEMORY: false,
  RUNTIME: true,
  ONTOLOGY: true,
  KNOWLEDGE: false,
  CONTEXT: true,
};

const ONTOLOGY_SCHEMA_VERSION_PATTERN = /^eaagp\.ontology\/v[0-9]+$/;

function referenceEntryErrorCode(type: ReferenceEntryType): string {
  return type === 'KNOWLEDGE' ? 'MF_INVALID_KNOWLEDGE_ENTRY' : 'MF_INVALID_CONTEXT_ENTRY';
}

/**
 * 契约 §1.1/§2：KNOWLEDGE/CONTEXT Entry 的**纯结构**校验（无 DB）。
 * 数据库事实（版本存在性/租户一致/构建状态/Provider 绑定）由生产者与签发前检查在 §7 错误码上完成；
 * 本函数只保证形状与等值约束，pure function 单测可离线覆盖（契约 MF-15）。
 */
function normalizeReferenceEntry(
  raw: any,
  index: number,
  type: ReferenceEntryType,
  mandatory: boolean,
): { assetId: string; assetVersionId: string; indexBuildId: string | null; providerRef: string; accessScope: string; required: boolean; metadata?: Record<string, any> } {
  const code = referenceEntryErrorCode(type);
  const assetId = typeof raw.assetId === 'string' ? raw.assetId.trim() : '';
  if (!assetId) fail(422, code, `entries[${index}].assetId is required for ${type} entries`);
  if (assetId !== raw.ref) {
    fail(422, 'MF_ASSET_ID_REF_MISMATCH', `entries[${index}].assetId ${assetId} must equal ref ${String(raw.ref)} (P0 compatibility field)`);
  }
  const assetVersionId = typeof raw.assetVersionId === 'string' ? raw.assetVersionId.trim() : '';
  if (!assetVersionId) fail(422, code, `entries[${index}].assetVersionId is required for ${type} entries`);
  const expectedVersionId = `${raw.ref}@${raw.version}`;
  if (assetVersionId !== expectedVersionId) {
    fail(422, 'MF_ENTRY_VERSION_LABEL_MISMATCH',
      `entries[${index}].assetVersionId ${assetVersionId} must equal <ref>@<version> (${expectedVersionId})`);
  }
  // CONTEXT 必须显式声明 indexBuildId:null（键必须存在），KNOWLEDGE 必须非空：默认值会掩盖生产端漏填。
  if (!Object.prototype.hasOwnProperty.call(raw, 'indexBuildId')) {
    fail(422, code, `entries[${index}].indexBuildId key is required (${type === 'CONTEXT' ? 'must be null' : 'knowledge index build id'})`);
  }
  let indexBuildId: string | null;
  if (type === 'KNOWLEDGE') {
    if (typeof raw.indexBuildId !== 'string' || !raw.indexBuildId.trim()) {
      fail(422, code, `KNOWLEDGE entry ${raw.ref} requires a non-null indexBuildId (knowledge_index_build reference)`);
    }
    indexBuildId = raw.indexBuildId.trim();
  } else {
    if (raw.indexBuildId !== null) {
      fail(422, code, `CONTEXT entry ${raw.ref} must declare indexBuildId=null (context providers are not index built)`);
    }
    indexBuildId = null;
  }
  const providerRef = typeof raw.providerRef === 'string' ? raw.providerRef.trim() : '';
  if (!providerRef) fail(422, code, `entries[${index}].providerRef is required for ${type} entries`);
  if (!MANIFEST_PROVIDER_REF_PATTERN.test(providerRef)) {
    fail(422, 'MF_PROVIDER_REF_INVALID', `entries[${index}].providerRef ${providerRef} must match <name>@<major.minor.patch> (name: a-z0-9 . _ -)`);
  }
  const accessScope = typeof raw.accessScope === 'string' ? raw.accessScope.trim() : '';
  if (!accessScope) fail(422, code, `entries[${index}].accessScope is required for ${type} entries`);
  if (!MANIFEST_ACCESS_SCOPE_PATTERN.test(accessScope)) {
    fail(422, 'MF_ACCESS_SCOPE_INVALID',
      `entries[${index}].accessScope must match tenant:|data-scope:|org-position:|user:<id> (declaration, not authorization)`);
  }
  const required = raw.required === undefined ? DEFAULT_MANDATORY[type] : raw.required;
  if (typeof required !== 'boolean') fail(422, code, `entries[${index}].required must be boolean when present`);
  if (required !== mandatory) {
    fail(422, 'MF_REQUIRED_ENTRY_MISMATCH',
      `entries[${index}].required ${required} must equal the P0 compatibility field mandatory ${mandatory}`);
  }

  // metadata（有界、非权威、白名单）：未知键丢弃；禁止正文/秘密；>8 KiB 拒绝。
  let metadata: Record<string, any> | undefined;
  if (raw.metadata !== undefined && raw.metadata !== null) {
    if (typeof raw.metadata !== 'object' || Array.isArray(raw.metadata)) {
      fail(422, code, `entries[${index}].metadata must be an object for ${type} entries`);
    }
    const keys = Object.keys(raw.metadata);
    for (const key of keys) {
      if (FORBIDDEN_METADATA_KEYS.has(String(key).toLowerCase())) {
        fail(422, code, `entries[${index}].metadata.${key} is forbidden (no body/chunk/endpoint/secret/user list may be referenced)`);
      }
    }
    if (Buffer.byteLength(JSON.stringify(raw.metadata), 'utf8') > MAX_REFERENCE_ENTRY_METADATA_BYTES) {
      fail(422, 'MF_INVALID_ENTRY', `entries[${index}].metadata exceeds the ${MAX_REFERENCE_ENTRY_METADATA_BYTES} byte limit`);
    }
    const allowed = REFERENCE_ENTRY_METADATA_KEYS[type];
    metadata = {};
    for (const key of keys) {
      if (allowed.includes(key)) metadata[key] = raw.metadata[key];
    }
    if (metadata.indexBuildDigest !== undefined) assertDigest(metadata.indexBuildDigest);
    // ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE：结构校验（历史 Manifest 无该键仍可验签；生产者强制带齐）。
    if (metadata.verificationDigest !== undefined) assertDigest(metadata.verificationDigest);
    if (metadata.evaluationRunId !== undefined && (typeof metadata.evaluationRunId !== 'string' || !metadata.evaluationRunId.trim())) {
      fail(422, code, `entries[${index}].metadata.evaluationRunId must be a non-empty string when present`);
    }
    if (Object.keys(metadata).length === 0) metadata = undefined;
  }
  return { assetId, assetVersionId, indexBuildId, providerRef, accessScope, required, ...(metadata ? { metadata } : {}) };
}

function newId(prefix: string): string {
  return `${prefix}.${Date.now()}.${randomUUID().slice(0, 8)}`;
}

function normalizeEntry(raw: any, index: number): ManifestEntry {
  if (!raw || typeof raw !== 'object') fail(422, 'MF_INVALID_ENTRY', `entries[${index}] must be an object`);
  const type = raw.type as EntryType;
  if (!ENTRY_TYPES.has(type)) fail(422, 'MF_ENTRY_TYPE_UNSUPPORTED', `entries[${index}].type ${String(raw.type)} is not a typed delivery type (INV-01)`);
  if (typeof raw.ref !== 'string' || !raw.ref.trim()) fail(422, 'MF_INVALID_ENTRY', `entries[${index}].ref is required`);
  if (typeof raw.version !== 'string' || !raw.version.trim()) fail(422, 'MF_INVALID_ENTRY', `entries[${index}].version is required`);
  assertNoLatest(raw.version, `entries[${index}].version`);
  const digest = assertDigest(raw.digest);
  const delivery = raw.delivery as DeliveryChannel;
  if (!DELIVERY_BY_TYPE[type].includes(delivery)) {
    fail(422, 'MF_INVALID_DELIVERY', `entries[${index}] type ${type} cannot use delivery ${String(raw.delivery)}`);
  }
  const executionMode = raw.metadata?.executionMode;
  if (type === 'TOOL') {
    const mode = String(executionMode ?? '').toUpperCase();
    if (!['GATEWAY', 'LOCAL', 'CONNECTOR'].includes(mode)) {
      fail(422, 'SM_MODE_MISMATCH', `TOOL entry ${raw.ref} must declare executionMode GATEWAY/LOCAL/CONNECTOR`);
    }
    if (delivery === 'CONFIG' && mode !== 'LOCAL') {
      fail(422, 'MF_INVALID_DELIVERY', 'TOOL delivery CONFIG is only valid for LOCAL executionMode (handoff GAP-04, unfrozen)');
    }
  }
  if (type === 'ONTOLOGY') {
    // P0-4：ONTOLOGY Entry 只承载 compiled JSON（delivery=ARTIFACT），metadata 必须可追溯；
    // 不在这里判断授权（注入 ≠ 授权，见 docs/contracts/phase2-ontology-artifact-delivery.md §6）。
    const metadata = raw.metadata && typeof raw.metadata === 'object' ? raw.metadata as Record<string, any> : {};
    if (typeof metadata.schemaVersion !== 'string' || !ONTOLOGY_SCHEMA_VERSION_PATTERN.test(metadata.schemaVersion)) {
      fail(422, 'MF_INVALID_ENTRY', `ONTOLOGY entry ${raw.ref} must declare metadata.schemaVersion matching eaagp.ontology/vN`);
    }
    assertDigest(metadata.sourceDigest);
    if (typeof metadata.compilerVersion !== 'string' || !metadata.compilerVersion.trim()) {
      fail(422, 'MF_INVALID_ENTRY', `ONTOLOGY entry ${raw.ref} must declare metadata.compilerVersion`);
    }
    if (!Array.isArray(metadata.toolRefs)) {
      fail(422, 'MF_INVALID_ENTRY', `ONTOLOGY entry ${raw.ref} must declare metadata.toolRefs[] (binding declaration, not authorization)`);
    }
  }
  const mandatory = raw.mandatory === undefined ? DEFAULT_MANDATORY[type] : raw.mandatory;
  if (typeof mandatory !== 'boolean') fail(422, 'MF_INVALID_ENTRY', `entries[${index}].mandatory must be boolean`);
  // P1-5：KNOWLEDGE/CONTEXT 的冻结字段 + P0 等值约束（assetId=ref / assetVersionId=ref@version / required=mandatory）。
  const reference = isReferenceEntryType(type) ? normalizeReferenceEntry(raw, index, type, mandatory) : null;
  return {
    type,
    ref: raw.ref,
    version: raw.version,
    digest,
    delivery,
    mandatory,
    ...(reference ?? {}),
    ...(raw.metadata && typeof raw.metadata === 'object' && !reference ? { metadata: raw.metadata } : {}),
  };
}

export function normalizeManifestEntries(rawEntries: unknown): ManifestEntry[] {
  if (!Array.isArray(rawEntries)) fail(422, 'MF_INVALID_ENTRIES', 'entries must be an array');
  if (rawEntries.length > 512) fail(422, 'MF_TOO_MANY_ENTRIES', `${rawEntries.length} entries exceed the 512 limit`);
  const seen = new Set<string>();
  const entries = rawEntries.map((raw, index) => {
    const entry = normalizeEntry(raw, index);
    const key = `${entry.type}|${entry.ref}`;
    if (seen.has(key)) fail(422, 'MF_DUPLICATE_ENTRY', `duplicate session entry ${key}`);
    seen.add(key);
    return entry;
  });
  if (entries.length > MAX_SESSION_ENTRIES) {
    fail(409, 'SES_MANIFEST_ENTRY_LIMIT', `${entries.length} entries exceed the per-session limit ${MAX_SESSION_ENTRIES}`);
  }
  return entries;
}

function capabilityIndex(entries: ManifestEntry[]): { skills: Set<string>; tools: Set<string>; knowledge: Set<string>; contexts: Set<string> } {
  const skills = new Set<string>();
  const tools = new Set<string>();
  const knowledge = new Set<string>();
  const contexts = new Set<string>();
  for (const entry of entries) {
    const cap = `${entry.ref}@${entry.version}`;
    if (entry.type === 'SKILL') skills.add(cap);
    else if (entry.type === 'TOOL') tools.add(cap);
    // P1-5：KNOWLEDGE 有独立能力维度；MEMORY 是 CONTEXT 的历史别名（只读兼容）。
    else if (entry.type === 'KNOWLEDGE') knowledge.add(cap);
    else if (entry.type === 'MEMORY' || entry.type === 'CONTEXT') contexts.add(cap);
  }
  return { skills, tools, knowledge, contexts };
}

function verifyReleaseManifest(manifest: Record<string, any>, trustedKeys?: TrustedKey[]): string {
  if (!isSupportedReleaseManifestSchema(manifest?.schemaVersion)) {
    fail(400, 'MF_UNSUPPORTED_VERSION', `unsupported ReleaseManifest schemaVersion ${String(manifest?.schemaVersion)}`);
  }
  const digest = bodyDigest(manifest);
  if (manifest.contentDigest !== digest) fail(409, 'MF_DIGEST_MISMATCH', 'ReleaseManifest contentDigest does not bind its body');
  // R4-01：签发会话前，ReleaseManifest 的 body signingKeyId 必须与信封 keyId 相同，不得只信信封。
  if (typeof manifest.signingKeyId !== 'string' || manifest.signingKeyId.length === 0 || manifest.signingKeyId !== manifest.signature?.keyId) {
    fail(422, 'MF_SIGNING_KEY_MISMATCH', 'ReleaseManifest signingKeyId does not match signature.keyId');
  }
  if (!trustedKeys || trustedKeys.length === 0) {
    fail(422, 'MF_SIGNATURE_INVALID', 'ReleaseManifest must be verified against a trust store before session issuance (INV-06)');
  }
  let valid = false;
  try {
    valid = verifyDetached(manifest.signature, 'release-manifest', manifest.schemaVersion, manifest.contentDigest, trustedKeys);
  } catch {
    fail(422, 'MF_SIGNATURE_INVALID', 'ReleaseManifest signature envelope is missing, malformed or untrusted');
  }
  if (!valid) fail(422, 'MF_SIGNATURE_INVALID', 'ReleaseManifest signature is invalid');
  return digest;
}

function assertResourceEligible(resource: DshResourceSnapshot, tenantId: string, now: number): void {
  if (!resource || typeof resource !== 'object') fail(403, 'READY_RESOURCE_NOT_ELIGIBLE', 'resource snapshot is required');
  if (resource.tenantId !== tenantId) fail(403, 'READY_RESOURCE_NOT_ELIGIBLE', 'resource tenant does not match session tenant');
  if (resource.status !== 'REGISTERED') fail(403, 'SHR_RESOURCE_NOT_REGISTERED', `resource status ${resource.status} is not REGISTERED`);
  assertDigest(resource.attestationDigest);
  const expires = Date.parse(resource.attestationExpiresAt);
  if (!Number.isFinite(expires) || expires <= now) fail(403, 'SHR_ATTESTATION_EXPIRED', 'resource attestation is expired; new sessions are denied (fail-closed)');
}

function assertGrantEligible(grant: UsageGrantSnapshot, principal: SessionPrincipal, releaseManifest: Record<string, any>, now: number): void {
  if (!grant || typeof grant !== 'object') fail(403, 'GRANT_NOT_ACTIVE', 'grant snapshot is required');
  if (grant.status !== 'ACTIVE') fail(403, 'GRANT_NOT_ACTIVE', `grant status ${grant.status} is not ACTIVE`);
  if (grant.expiresAt) {
    const grantExpiry = Date.parse(grant.expiresAt);
    if (!Number.isFinite(grantExpiry)) fail(400, 'GRANT_EXPIRY_INVALID', 'grant expiresAt is not a valid timestamp');
    if (grantExpiry <= now) fail(403, 'GRANT_EXPIRED', 'grant expired; new sessions are denied');
  }
  if (grant.tenantId !== releaseManifest.tenantId) fail(403, 'GRANT_TENANT_MISMATCH', 'grant tenant does not match ReleaseManifest tenant');
  const subject = grant.subject ?? {};
  const subjectPositions = Array.isArray(subject.orgPositionIds) ? subject.orgPositionIds : [];
  if (subject.userId && subject.userId !== principal.userId) fail(403, 'GRANT_SUBJECT_MISMATCH', 'grant subject user does not match principal');
  if (subjectPositions.length === 0 && !subject.userId) fail(403, 'GRANT_SUBJECT_MISMATCH', 'grant subject is empty');
  if (subjectPositions.length > 0 && !subjectPositions.some((position) => principal.orgPositionIds.includes(position))) {
    fail(403, 'GRANT_SUBJECT_MISMATCH', 'principal does not hold any org position bound by the grant');
  }
  if (grant.releaseId !== releaseManifest.releaseId) {
    fail(409, 'GRANT_VERSION_MISMATCH', `grant pins release ${grant.releaseId}, ReleaseManifest is ${releaseManifest.releaseId}`);
  }
  if (grant.releaseContentDigest !== releaseManifest.releaseContentDigest) {
    fail(409, 'GRANT_VERSION_MISMATCH', 'grant releaseContentDigest does not match ReleaseManifest');
  }
}

function effectiveCapabilities(
  grant: UsageGrantSnapshot,
  releaseEntries: ManifestEntry[],
  deliveredEntries: ManifestEntry[],
  limitations: string[],
): CapabilitySet {
  const allowed = grant.allowedCapabilities ?? {};
  // 越界（escalation）永远对**ReleaseManifest 全量**判定：节点能力门只裁剪会话，
  // 不能把「Release 已声明但节点装载不了」误判成 Grant 越界。
  const releaseIndex = capabilityIndex(releaseEntries);
  const deliveredIndex = capabilityIndex(deliveredEntries);
  const dimensions: Array<['skills' | 'tools' | 'contexts', Set<string>]> = [
    ['skills', releaseIndex.skills],
    ['tools', releaseIndex.tools],
    ['contexts', releaseIndex.contexts],
  ];
  const result: CapabilitySet = { skills: [], tools: [], contexts: [], dataScopes: [] };
  for (const [dimension, releaseSet] of dimensions) {
    const requested = Array.isArray(allowed[dimension]) ? allowed[dimension] : [];
    for (const capability of requested) {
      if (typeof capability !== 'string' || !capability.includes('@')) {
        fail(409, 'SM_CAPABILITY_ESCALATION', `grant capability ${String(capability)} is not an exact ref@version`);
      }
      if (!releaseSet.has(capability)) {
        fail(409, 'SM_CAPABILITY_ESCALATION', `${dimension} capability ${capability} is not declared by ReleaseManifest`);
      }
    }
    result[dimension] = [...requested];
  }
  // P1-5 第 5 维（契约 §2.2）：与 skills/tools 同口径做「Grant ⊆ Release」越界检查；
  // 空 knowledge 不输出该键，保证历史 Grant / SessionManifest 的 canonical 形状逐字节不变。
  const requestedKnowledge = Array.isArray(allowed.knowledge) ? allowed.knowledge : [];
  for (const capability of requestedKnowledge) {
    if (typeof capability !== 'string' || !capability.includes('@')) {
      fail(409, 'SM_CAPABILITY_ESCALATION', `grant knowledge capability ${String(capability)} is not an exact ref@version`);
    }
    if (!releaseIndex.knowledge.has(capability)) {
      fail(409, 'SM_CAPABILITY_ESCALATION', `knowledge capability ${capability} is not declared by ReleaseManifest`);
    }
  }
  // 输出只包含**本会话实际下发**的 knowledge（能力只减不增）：节点能力门/未授权裁剪后不得回显。
  const deliveredKnowledge = requestedKnowledge.filter((capability) => deliveredIndex.knowledge.has(capability));
  if (deliveredKnowledge.length) result.knowledge = deliveredKnowledge;
  result.dataScopes = Array.isArray(allowed.dataScopes) ? [...allowed.dataScopes] : [];
  // ReleaseManifest v1 没有冻结 capabilityManifest/dataScope 清单；数据范围只能取 Grant，
  // 不能声称完成了 release ∩ tenantPolicy 交集。该限制写入结果并在评审中登记。
  limitations.push('dataScopeIntersection: ReleaseManifest v1 has no frozen capabilityManifest/dataScopes; effective dataScopes are grant-only');
  limitations.push('tenantPolicyIntersection: tenant policy source is not implemented in this slice');
  return result;
}

/**
 * 契约 §1.4 / 检查点 S3：签发时校验 `accessScope` 声明与 session 上下文一致。
 * 注意语义——通过本检查不代表授权，运行期每次检索仍过 PDP（Reference ≠ 权限绕过）。
 */
function assertReferenceEntryAccessScope(
  entry: ManifestEntry,
  context: { tenantId: string; principal: SessionPrincipal; grant: UsageGrantSnapshot },
): void {
  const scope = parseAccessScope(String(entry.accessScope ?? ''));
  if (!scope) fail(422, 'MF_ACCESS_SCOPE_INVALID', `${entry.type} entry ${entry.ref} has an invalid accessScope`);
  if (scope.kind === 'tenant') {
    if (scope.value !== context.tenantId) {
      fail(409, 'MF_ACCESS_SCOPE_MISMATCH',
        `${entry.type} entry ${entry.ref} declares tenant:${scope.value} but the release tenant is ${context.tenantId}`);
    }
    return;
  }
  if (scope.kind === 'data-scope') {
    const granted = (context.grant.allowedCapabilities?.dataScopes ?? []).map(String);
    if (!granted.includes(scope.value)) {
      fail(409, 'MF_ACCESS_SCOPE_NOT_GRANTED',
        `${entry.type} entry ${entry.ref} declares data-scope:${scope.value} which the grant does not allow`);
    }
    return;
  }
  if (scope.kind === 'org-position') {
    if (!context.principal.orgPositionIds.includes(scope.value)) {
      fail(409, 'MF_ACCESS_SCOPE_MISMATCH',
        `${entry.type} entry ${entry.ref} declares org-position:${scope.value} which the principal does not hold`);
    }
    return;
  }
  if (scope.kind === 'user' && scope.value !== context.principal.userId) {
    fail(409, 'MF_ACCESS_SCOPE_MISMATCH',
      `${entry.type} entry ${entry.ref} declares user:${scope.value} which is not the session principal`);
  }
}

function runtimeView(entries: ManifestEntry[]): {
  runtimeConfig: Record<string, unknown>;
  offlinePolicy: { mode: string; maxOfflineSeconds: number; highRiskToolsAllowed: boolean };
  toolExecutionModes: string[];
  scope: string;
} {
  const runtime = entries.find((entry) => entry.type === 'RUNTIME');
  const metadata = runtime?.metadata ?? {};
  const toolModes = [...new Set(
    entries.filter((entry) => entry.type === 'TOOL')
      .map((entry) => String(entry.metadata?.executionMode ?? 'unknown').toUpperCase()),
  )];
  return {
    runtimeConfig: {
      timeoutMs: metadata.timeoutMs ?? null,
      maxConcurrency: metadata.maxConcurrency ?? null,
      resourceLimits: metadata.resourceLimits ?? null,
      digest: metadata.runtimeConfigDigest ?? null,
    },
    offlinePolicy: metadata.offlinePolicy ?? { mode: 'TTL_ONLY', maxOfflineSeconds: 900, highRiskToolsAllowed: false },
    toolExecutionModes: toolModes,
    scope: String(runtime?.ref ?? 'runtime'),
  };
}

export function buildSessionManifest(input: BuildSessionManifestInput): BuildSessionManifestResult {
  const now = nowMs(input.now);
  const limitations: string[] = [];
  const releaseManifest = input.releaseManifest;
  const releaseDigest = verifyReleaseManifest(releaseManifest, input.releaseTrustedKeys);
  assertNoLatest(releaseManifest.releaseId, 'releaseManifest.releaseId');

  const tenantId = releaseManifest.tenantId;
  if (!tenantId) fail(422, 'MF_TENANT_MISSING', 'ReleaseManifest tenantId is required');
  assertResourceEligible(input.resource, tenantId, now);
  assertGrantEligible(input.grant, input.principal, releaseManifest, now);
  if (!satisfiesRuntimeRequirements(releaseManifest.runtimeRequirements, input.resource.runtimeVersion)) {
    fail(409, 'RUNTIME_VERSION_NOT_SUPPORTED', `resource runtime ${input.resource.runtimeVersion} does not satisfy release requirements`);
  }

  // P0-5b capability gate：显式开关 > 节点 capability > 环境变量。过滤只减不增，
  // 且被过滤的 Entry 必须在 limitations 中可见，避免“静默丢弃 mandatory”。
  const env = input.env ?? process.env;
  // ACX-A-TYPE-SCHEMA.RELEASE-CLOSURE：ReleaseManifest 的 SCHEMA 条目是治理面引用闭包
  // （asset_type.manifest_type=NULL，不向节点下发）；它不是 SessionManifest EntryType，
  // 在签发会话 Manifest 时排除，不进入节点交付。
  const deliverableReleaseEntries = Array.isArray(releaseManifest.entries)
    ? releaseManifest.entries.filter((entry: any) => entry?.type !== 'SCHEMA')
    : releaseManifest.entries;
  const releaseEntries = normalizeManifestEntries(deliverableReleaseEntries);
  const ontologyDelivery = input.ontologyDelivery ?? ontologyDeliveryForNode(input.nodeCapabilities, env);
  // P1-5：KNOWLEDGE/CONTEXT 的节点能力门（knowledge.reference.v1 / context.provider.v1）。
  const knowledgeDelivery = input.knowledgeDelivery ?? knowledgeReferenceDeliveryForNode(input.nodeCapabilities, env);
  const contextDelivery = input.contextProviderDelivery ?? contextProviderDeliveryForNode(input.nodeCapabilities, env);

  const withheldOntology = ontologyDelivery ? [] : releaseEntries.filter((entry) => entry.type === 'ONTOLOGY');
  const withheldKnowledge = knowledgeDelivery ? [] : releaseEntries.filter((entry) => entry.type === 'KNOWLEDGE');
  const withheldContext = contextDelivery ? [] : releaseEntries.filter((entry) => entry.type === 'CONTEXT');
  // 契约 §5.3：KNOWLEDGE/CONTEXT 的 required Entry 在能力门被裁掉时**签发失败**（知识证据是场景 A 的必需输入）；
  // ONTOLOGY 保持 P0 语义（required 也降级为 limitation），不改变既有会话行为。
  for (const entry of [...withheldKnowledge, ...withheldContext]) {
    if (entry.required === true || entry.mandatory === true) {
      fail(409, 'SM_REQUIRED_ENTRY_UNAVAILABLE',
        `required ${entry.type} entry ${entry.ref} cannot be delivered: node capability gate is OFF`, {
          entryRef: entry.ref,
          entryType: entry.type,
          assetVersionId: entry.assetVersionId ?? null,
          requiredCapability: entry.type === 'KNOWLEDGE' ? KNOWLEDGE_REFERENCE_NODE_CAPABILITY : CONTEXT_PROVIDER_NODE_CAPABILITY,
        });
    }
  }
  const withheldKeys = new Set([...withheldOntology, ...withheldKnowledge, ...withheldContext]
    .map((entry) => `${entry.type}|${entry.ref}`));
  let entries = withheldKeys.size ? releaseEntries.filter((entry) => !withheldKeys.has(`${entry.type}|${entry.ref}`)) : releaseEntries;
  if (withheldOntology.length) {
    limitations.push(ontologyDeliveryLimitation(withheldOntology.length, input.nodeCapabilities));
  }
  if (withheldKnowledge.length) {
    limitations.push(knowledgeReferenceDeliveryLimitation(withheldKnowledge.map((entry) => entry.ref), input.nodeCapabilities));
  }
  if (withheldContext.length) {
    limitations.push(contextProviderDeliveryLimitation(withheldContext.map((entry) => entry.ref), input.nodeCapabilities));
  }

  // 契约 §1.4（检查点 S3）：accessScope 只是「引用声明自己面向谁」，签发时与 tenant/Grant/Principal 比对；
  // 运行期仍以 PDP + Provider ACL 为准（Reference ≠ 权限绕过）。
  for (const entry of entries) {
    if (isReferenceEntryType(entry.type)) {
      assertReferenceEntryAccessScope(entry, { tenantId, principal: input.principal, grant: input.grant });
    }
  }

  // 契约 §2.2（P1-5 能力门）：Grant 未声明该 KNOWLEDGE 能力 → required 签发失败 / 非 required 裁掉并记 limitation。
  const grantedKnowledge = new Set((input.grant.allowedCapabilities?.knowledge ?? []).map(String));
  const ungrantedKnowledge = entries.filter((entry) => entry.type === 'KNOWLEDGE' && !grantedKnowledge.has(`${entry.ref}@${entry.version}`));
  for (const entry of ungrantedKnowledge) {
    if (entry.required === true || entry.mandatory === true) {
      fail(409, 'SM_KNOWLEDGE_NOT_GRANTED',
        `grant ${input.grant.grantId} does not declare knowledge capability ${entry.ref}@${entry.version}; required entries fail closed`, {
          entryRef: entry.ref,
          assetId: entry.assetId ?? entry.ref,
          capability: `${entry.ref}@${entry.version}`,
          grantId: input.grant.grantId,
        });
    }
  }
  if (ungrantedKnowledge.length) {
    const keys = new Set(ungrantedKnowledge.map((entry) => `${entry.type}|${entry.ref}`));
    entries = entries.filter((entry) => !keys.has(`${entry.type}|${entry.ref}`));
    limitations.push(
      `knowledgeGrant: SM_KNOWLEDGE_NOT_GRANTED withheld ${ungrantedKnowledge.length} optional KNOWLEDGE entr${ungrantedKnowledge.length === 1 ? 'y' : 'ies'} `
      + `(${ungrantedKnowledge.map((entry) => entry.assetId ?? entry.ref).join(', ')}); the grant does not declare these knowledge capabilities`,
    );
  }
  const capabilities = effectiveCapabilities(input.grant, releaseEntries, entries, limitations);
  const runtime = runtimeView(entries);

  if (input.policyVersion === undefined && !releaseManifest.policyRef?.policyVersion) {
    fail(409, 'SM_POLICY_VERSION_MISSING', 'policyVersion is mandatory for session issuance (DD-25)');
  }
  const policyVersion = input.policyVersion ?? releaseManifest.policyRef.policyVersion;

  const leaseTtlSeconds = input.leaseTtlSeconds ?? 300;
  const maxLeaseTtlSeconds = input.maxLeaseTtlSeconds ?? 900;
  if (!Number.isInteger(leaseTtlSeconds) || leaseTtlSeconds <= 0) fail(400, 'LEASE_TTL_INVALID', 'leaseTtlSeconds must be a positive integer');
  if (leaseTtlSeconds > maxLeaseTtlSeconds) fail(400, 'LEASE_TTL_INVALID', `leaseTtlSeconds ${leaseTtlSeconds} exceeds max ${maxLeaseTtlSeconds}`);
  let leaseExpiresMs = now + leaseTtlSeconds * 1000;
  if (input.grant.expiresAt) leaseExpiresMs = Math.min(leaseExpiresMs, Date.parse(input.grant.expiresAt));
  const effectiveTtlSeconds = Math.floor((leaseExpiresMs - now) / 1000);
  if (effectiveTtlSeconds < 1) fail(403, 'GRANT_EXPIRED', 'grant expires before any lease TTL can be issued');

  const sessionId = input.sessionId ?? newId('ses');
  const sessionManifestId = input.sessionManifestId ?? newId('sman');
  const leaseSigning = input.leaseSigning ?? input.signing;
  const lease = buildSessionLease({
    sessionId,
    tenantId,
    resourceId: input.resource.resourceId,
    // 先占位，拿到 Manifest digest 后回填签名（Manifest 内嵌 Lease 摘要，两者相互绑定）。
    sessionManifestDigest: 'sha256:' + '0'.repeat(64),
    issuedAt: now,
    ttlSeconds: effectiveTtlSeconds,
    sequence: 1,
    revocationEpoch: input.revocationEpoch ?? 1,
    signing: leaseSigning,
  });

  const resolvedVersion = {
    releaseId: releaseManifest.releaseId,
    revision: input.grant.revision ?? releaseManifest.roleRevision,
    digest: releaseManifest.releaseContentDigest,
    reason: input.resolvedVersionReason ?? 'GRANT_PINNED',
  };
  assertNoLatest(resolvedVersion.reason, 'resolvedVersion.reason');

  const body: Record<string, any> = {
    schemaVersion: SESSION_MANIFEST_SCHEMA_VERSION_V2,
    sessionManifestId,
    sessionId,
    tenantId,
    principal: {
      userId: input.principal.userId,
      orgPositionIds: [...input.principal.orgPositionIds],
      subjectType: input.principal.subjectType ?? 'ORG_POSITION',
      ...(input.principal.displayRef ? { displayRef: input.principal.displayRef } : {}),
    },
    resource: {
      resourceId: input.resource.resourceId,
      attestationDigest: input.resource.attestationDigest,
      runtimeVersion: input.resource.runtimeVersion,
    },
    roleId: releaseManifest.roleId,
    roleRevision: releaseManifest.roleRevision,
    releaseId: releaseManifest.releaseId,
    releaseManifestId: releaseManifest.releaseManifestId,
    releaseManifestDigest: releaseDigest,
    resolvedVersion,
    entries,
    authorization: {
      grantId: input.grant.grantId,
      grantDigest: digestContent(input.grant),
      allowedCapabilities: capabilities,
      policyVersion,
      toolExecutionModes: runtime.toolExecutionModes,
      dataFlowPolicy: input.dataFlowPolicy ?? { mode: 'DENY_BY_DEFAULT', rulesRef: null },
      offlinePolicy: input.offlinePolicy ?? runtime.offlinePolicy,
    },
    runtimeConfig: input.runtimeConfig ?? runtime.runtimeConfig,
    modelProfile: modelProfileFrom(entries),
    memoryRefs: memoryRefsFrom(entries),
    kbRefs: kbRefsFrom(entries),
    lease: {
      leaseId: lease.leaseId,
      issuedAt: lease.issuedAt,
      expiresAt: lease.expiresAt,
      renewAfter: lease.renewAfter,
      nonce: lease.nonce,
      audience: input.resource.resourceId,
      sequence: lease.sequence,
    },
    revocationEpoch: input.revocationEpoch ?? 1,
    createdAt: iso(now),
    signingKeyId: input.signing.keyId,
  };

  const contentDigest = bodyDigest(body);
  const manifest: Record<string, any> = {
    ...body,
    contentDigest,
    signature: signDetached('session-manifest', SESSION_MANIFEST_SCHEMA_VERSION_V2, contentDigest, input.signing),
  };
  if (Buffer.byteLength(JSON.stringify(manifest), 'utf8') > MAX_MANIFEST_BYTES) {
    fail(422, 'MF_TOO_LARGE', 'serialized SessionManifest exceeds 256 KiB');
  }

  const signedLease = buildSessionLease({
    sessionId,
    tenantId,
    resourceId: input.resource.resourceId,
    sessionManifestDigest: contentDigest,
    issuedAt: now,
    ttlSeconds: effectiveTtlSeconds,
    sequence: 1,
    revocationEpoch: input.revocationEpoch ?? 1,
    leaseId: lease.leaseId,
    nonce: lease.nonce,
    status: 'ISSUED',
    signing: leaseSigning,
  });

  return { manifest, contentDigest, lease: signedLease, resolvedVersion, capabilities, limitations };
}

function modelProfileFrom(entries: ManifestEntry[]): Record<string, unknown> | null {
  const entry = entries.find((candidate) => candidate.type === 'MODEL');
  if (!entry) return null;
  const metadata = entry.metadata ?? {};
  return {
    modelProfileId: metadata.modelProfileId ?? entry.ref,
    endpointRef: metadata.endpointRef ?? null,
    paramsDigest: metadata.paramsDigest ?? entry.digest,
    secretRef: metadata.secretRef ?? null,
    dataEgressPolicy: metadata.dataEgressPolicy ?? null,
  };
}

function memoryRefsFrom(entries: ManifestEntry[]): Array<Record<string, unknown>> {
  return entries.filter((entry) => entry.type === 'MEMORY').map((entry) => ({
    ref: entry.ref,
    version: entry.version,
    memoryScope: entry.metadata?.memoryScope ?? 'tenant',
    consentRef: entry.metadata?.consentRef ?? null,
    retentionPolicy: entry.metadata?.retentionPolicy ?? null,
  }));
}

function kbRefsFrom(entries: ManifestEntry[]): Array<Record<string, unknown>> {
  return entries.filter((entry) => entry.type === 'KB').map((entry) => ({
    kbId: entry.metadata?.kbId ?? entry.ref,
    connectorRef: entry.metadata?.connectorRef ?? null,
    filter: entry.metadata?.retrievalFilter ?? null,
    secretRef: entry.metadata?.secretRef ?? null,
  }));
}

export interface VerifySessionManifestOptions {
  trustedKeys: TrustedKey[];
  now?: Date | string | number;
  expectedResourceId?: string;
  expectedTenantId?: string;
  usedNonces?: Iterable<string>;
  clockSkewMs?: number;
}

export interface SessionManifestVerification {
  ok: boolean;
  checks: Record<string, boolean>;
  failures: Array<{ code: string; message: string }>;
}

/** 契约 §6.1 DSH 侧装载前校验（1～6 步中可离线判定的部分）。 */
export function verifySessionManifest(manifest: Record<string, any>, options: VerifySessionManifestOptions): SessionManifestVerification {
  const now = nowMs(options.now);
  const skew = options.clockSkewMs ?? 60_000;
  const usedNonces = new Set(options.usedNonces ?? []);
  const failures: Array<{ code: string; message: string }> = [];
  const checks: Record<string, boolean> = {};

  checks.schemaVersion = isSupportedSessionManifestSchema(manifest?.schemaVersion);
  if (!checks.schemaVersion) failures.push({ code: 'MF_UNSUPPORTED_VERSION', message: `unsupported SessionManifest schemaVersion ${String(manifest?.schemaVersion)}` });

  const computed = manifest?.contentDigest ? bodyDigest(manifest) : null;
  checks.contentDigest = computed !== null && computed === manifest.contentDigest;
  if (!checks.contentDigest) failures.push({ code: 'MF_DIGEST_MISMATCH', message: 'SessionManifest contentDigest does not bind its body' });

  checks.signatureValid = false;
  try {
    checks.signatureValid = checks.schemaVersion
      && computed !== null
      && verifyDetached(manifest.signature, 'session-manifest', manifest.schemaVersion, computed, options.trustedKeys);
  } catch (error: any) {
    failures.push({ code: 'SM_SIGNATURE_INVALID', message: error?.message ?? 'SessionManifest signature invalid' });
  }
  if (!checks.signatureValid && !failures.some((failure) => failure.code === 'SM_SIGNATURE_INVALID')) {
    failures.push({ code: 'SM_SIGNATURE_INVALID', message: 'SessionManifest signature is invalid' });
  }

  // R4-01：信封验签通过仍不够。body.signingKeyId 与 signature.keyId 不一致时 fail-closed。
  checks.signingKeyBound = typeof manifest?.signingKeyId === 'string'
    && manifest.signingKeyId.length > 0
    && manifest.signingKeyId === manifest?.signature?.keyId;
  if (!checks.signingKeyBound) {
    failures.push({ code: 'SM_SIGNING_KEY_MISMATCH', message: 'SessionManifest signingKeyId does not match signature.keyId' });
  }

  checks.audience = options.expectedResourceId === undefined
    ? true
    : manifest?.lease?.audience === options.expectedResourceId && manifest?.resource?.resourceId === options.expectedResourceId;
  if (!checks.audience) failures.push({ code: 'SM_AUDIENCE_MISMATCH', message: 'manifest audience/resource does not match this DSH resource' });

  checks.tenant = options.expectedTenantId === undefined || manifest?.tenantId === options.expectedTenantId;
  if (!checks.tenant) failures.push({ code: 'SM_TENANT_MISMATCH', message: 'manifest tenant does not match request tenant' });

  const issued = Date.parse(manifest?.lease?.issuedAt);
  const expires = Date.parse(manifest?.lease?.expiresAt);
  checks.leaseActive = Number.isFinite(issued) && Number.isFinite(expires) && issued - skew <= now && now <= expires + skew;
  if (!checks.leaseActive) failures.push({ code: 'LEASE_EXPIRED', message: 'manifest lease is not currently valid' });

  const nonce = manifest?.lease?.nonce;
  checks.nonceUnused = typeof nonce === 'string' && nonce.length > 0 && !usedNonces.has(nonce);
  if (!checks.nonceUnused) failures.push({ code: 'SM_NONCE_REPLAYED', message: 'manifest lease nonce is missing or already used' });

  checks.leaseSequence = Number.isInteger(manifest?.lease?.sequence) && manifest.lease.sequence >= 1;
  if (!checks.leaseSequence) failures.push({ code: 'SM_LEASE_SEQUENCE_INVALID', message: 'manifest lease sequence must be an integer >= 1' });

  checks.entriesValid = true;
  try {
    normalizeManifestEntries(manifest?.entries);
  } catch (error: any) {
    checks.entriesValid = false;
    failures.push({ code: error?.code ?? 'MF_INVALID_ENTRY', message: error?.message ?? 'manifest entries are invalid' });
  }

  return { ok: Object.values(checks).every(Boolean), checks, failures };
}

/** 供测试/节点侧构造 Ready 证据时复用的 canonical 摘要。 */
export function sessionManifestDigest(manifest: Record<string, any>): string {
  return bodyDigest(manifest);
}

export type { SignatureEnvelope };
