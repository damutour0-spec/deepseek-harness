/**
 * ACX-A-TYPE-KNOWLEDGE.REFERENCE-CLOSURE：可消费 Release 的 KNOWLEDGE 引用闭包。
 *
 * Release 只固定五项引用，不复制外部正文：
 *   provider            外部引擎的可替换适配器，精确到 name@major.minor.patch
 *   exactVersion        资产版本标签，拒绝 latest/stable
 *   identity            治理身份 assetId@exactVersion，不是引擎表或 dataset
 *   contentIntegrity    asset_version.content_digest，不是正文
 *   verificationResult  已发布 index build 的 verification_digest，不能用 build_spec 顶替
 *
 * 缺任一字段则不能进入可消费 Release。外部 ACL 不是 PDP。引擎表结构不是 Asset Model。
 * 历史非 knowledge.* 身份（例如既有夹具 kb.*）仍要五项齐全，但不把新的正则套到旧短摘要上。
 */
import { assetError } from '../assets/identity.js';
import {
  KNOWLEDGE_ASSET_ID_PATTERN,
  KNOWLEDGE_DIGEST_PATTERN,
  KNOWLEDGE_ERROR_CODES,
  KNOWLEDGE_PROVIDER_REF_PATTERN,
} from './knowledge-contract.js';

export const KNOWLEDGE_RELEASE_REFERENCE_FIELDS = Object.freeze([
  'provider',
  'exactVersion',
  'identity',
  'contentIntegrity',
  'verificationResult',
] as const);

export type KnowledgeReleaseReferenceField = typeof KNOWLEDGE_RELEASE_REFERENCE_FIELDS[number];

export interface KnowledgeReleaseReference {
  provider: string;
  exactVersion: string;
  identity: string;
  contentIntegrity: string;
  verificationResult: string;
}

export interface KnowledgeReleaseReferenceFacts {
  assetId: unknown;
  version: unknown;
  assetVersionId: unknown;
  providerRef: unknown;
  contentDigest: unknown;
  verificationDigest: unknown;
  resolvedConfig?: unknown;
  acl?: unknown;
}

const FLOATING_VERSION = /^(latest|stable)$/i;

const ACL_AUTHORITY_KEYS = new Set([
  'skippdp',
  'pdpskipped',
  'bypasspdp',
  'pdpbypass',
  'aclauthoritative',
  'externalaclallows',
  'externalaclaspdp',
  'aclaspdp',
  'treataclasdecision',
  'acldecision',
]);

const ENGINE_MODEL_KEYS = new Set([
  'enginetable',
  'tableschema',
  'engineschema',
  'chunktable',
  'assetmodel',
  'enginestructure',
]);

const COPY_BODY_KEYS = new Set([
  'copybody',
  'includebody',
  'materializebody',
  'embedbody',
  'copydocumenttext',
  'includedocumenttext',
]);

const BODY_KEYS = new Set([
  'text',
  'body',
  'chunks',
  'chunk',
  'documents',
  'documenttext',
  'vectors',
  'embedding',
  'embeddings',
]);

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function keyOf(name: string): string {
  return name.toLowerCase().replace(/[_-]/g, '');
}

function incomplete(field: KnowledgeReleaseReferenceField, message: string, extra?: Record<string, unknown>): never {
  throw assetError(422, KNOWLEDGE_ERROR_CODES.REFERENCE_INCOMPLETE, message, {
    missingField: field,
    fields: [...KNOWLEDGE_RELEASE_REFERENCE_FIELDS],
    ...extra,
  });
}

function assertNoCopiedBody(value: unknown, where: string): void {
  if (!value || typeof value !== 'object') return;
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const normalized = keyOf(key);
    if (COPY_BODY_KEYS.has(normalized) && record[key] !== false && record[key] != null && record[key] !== '') {
      throw assetError(422, KNOWLEDGE_ERROR_CODES.EXTERNAL_BODY_FORBIDDEN,
        `external document text must not be copied into a Knowledge release reference (${where}.${key})`,
        { field: key, where });
    }
    if (BODY_KEYS.has(normalized) && record[key] != null && record[key] !== '' && !(Array.isArray(record[key]) && record[key].length === 0)) {
      throw assetError(422, KNOWLEDGE_ERROR_CODES.EXTERNAL_BODY_FORBIDDEN,
        `Knowledge release reference must not carry external body (${where}.${key})`,
        { field: key, where });
    }
  }
}

function assertExternalFactsAreNotAuthority(value: unknown, where: string): void {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const normalized = keyOf(key);
    if (ACL_AUTHORITY_KEYS.has(normalized) && child !== false && child != null && child !== '') {
      throw assetError(422, KNOWLEDGE_ERROR_CODES.EXTERNAL_ACL_NOT_AUTHORITY,
        `external ACL is not an authorization authority and cannot skip PDP (${where}.${key})`,
        { field: key, where });
    }
    if (ENGINE_MODEL_KEYS.has(normalized) && typeof child === 'string' && child.trim()) {
      throw assetError(422, KNOWLEDGE_ERROR_CODES.EXTERNAL_MODEL_NOT_ASSET,
        `external engine table structure is not the Asset Model (${where}.${key})`,
        { field: key, where });
    }
  }
}

/**
 * 从已冻结的版本与已发布 index build 抽出五项引用。
 * 不读取、不返回文档正文。build_spec_digest 不能充当验证结果。
 */
export function bindKnowledgeReleaseReference(facts: KnowledgeReleaseReferenceFacts): KnowledgeReleaseReference {
  assertNoCopiedBody(facts.resolvedConfig, 'resolvedConfig');
  assertExternalFactsAreNotAuthority(facts.resolvedConfig, 'resolvedConfig');
  assertExternalFactsAreNotAuthority(facts.acl, 'acl');

  const assetId = trimmed(facts.assetId);
  const exactVersion = trimmed(facts.version);
  const assetVersionId = trimmed(facts.assetVersionId);
  const provider = trimmed(facts.providerRef);
  const contentIntegrity = trimmed(facts.contentDigest);
  const verificationResult = trimmed(facts.verificationDigest);
  const governed = KNOWLEDGE_ASSET_ID_PATTERN.test(assetId);

  if (!provider) incomplete('provider', 'Knowledge release reference is missing provider');
  if (governed && !KNOWLEDGE_PROVIDER_REF_PATTERN.test(provider)) {
    incomplete('provider', `Knowledge provider ${provider} must be <name>@<major.minor.patch>`);
  }
  if (!exactVersion || FLOATING_VERSION.test(exactVersion)) {
    incomplete('exactVersion', 'Knowledge release reference requires an exact version label');
  }
  const identity = assetVersionId;
  if (!assetId || !identity || identity !== `${assetId}@${exactVersion}`) {
    incomplete('identity', 'Knowledge release identity must be the governed assetId@exactVersion', {
      assetId: assetId || null,
      assetVersionId: identity || null,
      exactVersion,
    });
  }
  if (!contentIntegrity) incomplete('contentIntegrity', 'Knowledge release reference is missing content integrity');
  if (governed && !KNOWLEDGE_DIGEST_PATTERN.test(contentIntegrity)) {
    incomplete('contentIntegrity', 'Knowledge content integrity must be sha256:<64 lowercase hex>');
  }
  if (!verificationResult) {
    incomplete('verificationResult', 'Knowledge release reference is missing the index-build verification result');
  }
  if (governed && !KNOWLEDGE_DIGEST_PATTERN.test(verificationResult)) {
    incomplete('verificationResult', 'Knowledge verification result must be sha256:<64 lowercase hex>');
  }

  return { provider, exactVersion, identity, contentIntegrity, verificationResult };
}

/** 从已签发的 KNOWLEDGE Release 条目还原五项。缺任一字段即拒绝。 */
export function parseKnowledgeReleaseReference(entry: Record<string, unknown> | null | undefined): KnowledgeReleaseReference {
  if (!entry || typeof entry !== 'object') {
    incomplete('provider', 'Knowledge release entry is missing');
  }
  assertNoCopiedBody(entry, 'entry');
  assertNoCopiedBody(entry.metadata, 'entry.metadata');
  assertExternalFactsAreNotAuthority(entry, 'entry');
  assertExternalFactsAreNotAuthority(entry.metadata, 'entry.metadata');
  const metadata = entry.metadata && typeof entry.metadata === 'object' ? entry.metadata as Record<string, unknown> : {};
  return bindKnowledgeReleaseReference({
    assetId: entry.assetId ?? entry.ref,
    version: entry.version,
    assetVersionId: entry.assetVersionId,
    providerRef: entry.providerRef ?? entry.provider,
    contentDigest: entry.digest ?? entry.contentIntegrity,
    verificationDigest: metadata.indexBuildDigest ?? entry.verificationResult,
    resolvedConfig: entry.resolvedConfig,
    acl: metadata.acl && typeof metadata.acl === 'object' ? metadata.acl : undefined,
  });
}

/** BuildArtifact 投影不得包含外部原文字符串。旧 Digest 不在这里重算。 */
export function assertKnowledgeProjectionOmitsExternalBody(projection: unknown, externalText: string): void {
  const needle = externalText.trim();
  if (!needle) return;
  const serialized = JSON.stringify(projection ?? null);
  if (serialized.includes(needle)) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.EXTERNAL_BODY_FORBIDDEN,
      'BuildArtifact projection contains external document text; Knowledge release references must not copy it',
      { externalTextLength: needle.length });
  }
}
