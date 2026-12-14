/**
 * EAAGP-PHASE2-P1 / P1-3：Knowledge 内容契约、Document Manifest 与四类 Digest（可复算）。
 *
 * 依据（FROZEN 输入）：
 *   docs/contracts/phase2-p1-knowledge-model.md §3（eaagp.knowledge/v2 字段）、§4（四类 digest 规则）、
 *     §6.3（验证探针判据）、§9（域内错误码）
 *   docs/adr/0015-knowledge-version-index-build-separation.md
 *
 * 边界：
 *   - 本文件只做**纯计算/校验**（不落库、不写审计），DB 事务在 knowledge-version.ts / index-build-service.ts；
 *   - digest 一律复用 `governance/src/compiler.ts` 的 `digestContent`（canonicalJson：键序无关、undefined 丢弃），
 *     不另写序列化，保证 JSONB 往返后复算一致；
 *   - Document Manifest 的字节 digest 使用 NDJSON 原始 UTF-8 字节（`sha256(bytes)`），行按
 *     (sourceId, documentId) 升序、固定字段顺序、`\n` 结尾，任何客户端/节点/QA 都能独立复算；
 *   - 正文/chunk/向量/embedding 一律不得进入版本内容（422 `ASSET_TYPE_CONTENT_INVALID`）。
 */
import { createHash } from 'node:crypto';
import { digestContent } from '../compiler.js';
import { assetError } from '../assets/identity.js';

export const KNOWLEDGE_SCHEMA_VERSION = 'eaagp.knowledge/v2';
export const KNOWLEDGE_VALIDATOR_ID = 'eaagp.knowledge-validation/v2';
export const KNOWLEDGE_MANIFEST_MEDIA_TYPE = 'application/vnd.eaagp.knowledge-document-manifest+json';
export const KNOWLEDGE_MANIFEST_SCHEMA_VERSION = 'eaagp.knowledge-document-manifest/v1';
export const KNOWLEDGE_VERIFY_SCHEMA_VERSION = 'eaagp.knowledge-verify/v1';

export const KNOWLEDGE_ASSET_ID_PATTERN = /^knowledge\.[a-z0-9][a-z0-9._-]{1,120}$/;
export const KNOWLEDGE_DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;
export const KNOWLEDGE_ARTIFACT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{1,160}$/;
export const KNOWLEDGE_DOCUMENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
/** providerRef（P1-11 errata D1）：`<name>@<major>.<minor>.<patch>`，name 允许点/下划线/连字符。 */
export const KNOWLEDGE_PROVIDER_REF_PATTERN = /^[a-z0-9][a-z0-9._-]{0,127}@[0-9]+\.[0-9]+\.[0-9]+$/;

/** 版本内容有界（P1 版本只放元数据/引用/digest，不放正文）。 */
export const MAX_KNOWLEDGE_CONTENT_BYTES = 262144;
/** Document Manifest 为 asset_artifact(kind=COMPILED) 的内联上限（≤1 MiB）。 */
export const MAX_KNOWLEDGE_MANIFEST_BYTES = 1048576;

/** 契约 §3 禁止字段：正文/切分/向量不得出现在版本内容任何层级。 */
export const KNOWLEDGE_FORBIDDEN_CONTENT_KEYS = Object.freeze([
  'documents', 'chunks', 'content', 'vectors', 'embedding', 'embeddings',
]);
/** acl 只存引用，不得内联用户/角色清单正文。 */
export const KNOWLEDGE_FORBIDDEN_ACL_KEYS = Object.freeze([
  'users', 'userlist', 'roles', 'rolelist', 'subjects', 'principals', 'groups', 'entries',
]);

/** 域内错误码（P1-3 实现；不进入 TARGET_ERROR_CODES）。 */
export const KNOWLEDGE_ERROR_CODES = Object.freeze({
  ASSET_NOT_FOUND: 'KNOWLEDGE_ASSET_NOT_FOUND',
  VERSION_NOT_FOUND: 'KNOWLEDGE_VERSION_NOT_FOUND',
  VERSION_NOT_FROZEN: 'KNOWLEDGE_VERSION_NOT_FROZEN',
  VERSION_NOT_PUBLISHED: 'KNOWLEDGE_VERSION_NOT_PUBLISHED',
  VERSION_DEPRECATED: 'KNOWLEDGE_VERSION_DEPRECATED',
  VERSION_IMMUTABLE: 'KNOWLEDGE_VERSION_IMMUTABLE',
  DIGEST_MISMATCH: 'KNOWLEDGE_DIGEST_MISMATCH',
  DOCUMENT_MANIFEST_MISSING: 'KNOWLEDGE_DOCUMENT_MANIFEST_MISSING',
  INDEX_BUILD_NOT_FOUND: 'KNOWLEDGE_INDEX_BUILD_NOT_FOUND',
  INDEX_BUILD_DUPLICATE: 'KNOWLEDGE_INDEX_BUILD_DUPLICATE',
  INDEX_BUILD_SPEC_MISMATCH: 'KNOWLEDGE_INDEX_BUILD_SPEC_MISMATCH',
  INDEX_BUILD_TRANSITION_INVALID: 'KNOWLEDGE_INDEX_BUILD_TRANSITION_INVALID',
  INDEX_BUILD_CONFLICT: 'KNOWLEDGE_INDEX_BUILD_CONFLICT',
  INDEX_BUILD_NOT_VERIFIED: 'KNOWLEDGE_INDEX_BUILD_NOT_VERIFIED',
  INDEX_BUILD_DEPRECATED: 'KNOWLEDGE_INDEX_BUILD_DEPRECATED',
  INDEX_BUILD_TENANT_MISMATCH: 'KNOWLEDGE_INDEX_BUILD_TENANT_MISMATCH',
  INDEX_BUILD_REASON_REQUIRED: 'KNOWLEDGE_INDEX_BUILD_REASON_REQUIRED',
  PROVIDER_UNAVAILABLE: 'KNOWLEDGE_PROVIDER_UNAVAILABLE',
  PROVIDER_DENIED: 'KNOWLEDGE_PROVIDER_DENIED',
  VERIFY_PROBE_INVALID: 'KNOWLEDGE_VERIFY_PROBE_INVALID',
  IDEMPOTENCY_KEY_REQUIRED: 'KNOWLEDGE_IDEMPOTENCY_KEY_REQUIRED',
  REFERENCE_INCOMPLETE: 'KNOWLEDGE_REFERENCE_INCOMPLETE',
  EXTERNAL_ACL_NOT_AUTHORITY: 'KNOWLEDGE_EXTERNAL_ACL_NOT_AUTHORITY',
  EXTERNAL_MODEL_NOT_ASSET: 'KNOWLEDGE_EXTERNAL_MODEL_NOT_ASSET',
  EXTERNAL_BODY_FORBIDDEN: 'KNOWLEDGE_EXTERNAL_BODY_FORBIDDEN',
} as const);

export interface KnowledgeSourceSnapshot {
  sourceId: string;
  sourceKind: string;
  generation: string;
  uriRef: string;
  sourceDigest: string;
  aclRef: string;
}

export interface KnowledgeDocumentManifest {
  artifactId: string;
  artifactDigest: string;
  mediaType: string;
  documentCount: number;
  chunkCount: number;
}

export interface KnowledgeParser {
  parserId: string;
  parserVersion: string;
}

export interface KnowledgeChunking {
  strategy: string;
  maxChars: number;
  overlapChars: number;
  unit: 'CHAR' | 'TOKEN';
}

export interface KnowledgeAcl {
  aclRef: string;
  aclVersion: string;
  policyRef?: string;
}

export interface KnowledgeRetrieval {
  mode: 'hybrid' | 'vector' | 'keyword';
  topK: number;
  scoreThreshold: number;
  filtersDigest?: string;
}

export interface NormalizedKnowledgeContent {
  schemaVersion: typeof KNOWLEDGE_SCHEMA_VERSION;
  description: string;
  sourceSnapshot: KnowledgeSourceSnapshot;
  documentManifest: KnowledgeDocumentManifest;
  parser: KnowledgeParser;
  chunking: KnowledgeChunking;
  acl: KnowledgeAcl;
  retrieval: KnowledgeRetrieval;
  required: boolean;
}

export interface KnowledgeManifestLine {
  documentId: string;
  sourceId: string;
  sourceGeneration: string;
  mimeType: string;
  contentDigest: string;
  chunkCount: number;
  chunkingDigest: string;
  aclRef: string;
}

export interface KnowledgeVerificationProbe {
  schemaVersion: string;
  query: string;
  topK: number;
  expectDocumentIds: string[];
  expectMinChunks: number;
  engineIndexVersionExpect: string;
}

export interface KnowledgeVerificationItem {
  chunkId: string;
  documentId: string;
  sourceId: string;
  sourceGeneration: string;
  contentDigest: string;
  score: number;
}

export interface KnowledgeVerificationFailure {
  code: string;
  detail: string;
}

const SOURCE_SNAPSHOT_KEYS = ['sourceId', 'sourceKind', 'generation', 'uriRef', 'sourceDigest', 'aclRef'];
const DOCUMENT_MANIFEST_KEYS = ['artifactId', 'artifactDigest', 'mediaType', 'documentCount', 'chunkCount'];
const PARSER_KEYS = ['parserId', 'parserVersion'];
const CHUNKING_KEYS = ['strategy', 'maxChars', 'overlapChars', 'unit'];
const ACL_KEYS = ['aclRef', 'aclVersion', 'policyRef'];
const RETRIEVAL_KEYS = ['mode', 'topK', 'scoreThreshold', 'filtersDigest'];
const MANIFEST_LINE_KEYS = ['documentId', 'sourceId', 'sourceGeneration', 'mimeType', 'contentDigest', 'chunkCount', 'chunkingDigest', 'aclRef'];
const PROBE_KEYS = ['schemaVersion', 'query', 'topK', 'expectDocumentIds', 'expectMinChunks', 'engineIndexVersionExpect'];

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function contentInvalid(message: string, details: Record<string, unknown>): never {
  throw assetError(422, 'ASSET_TYPE_CONTENT_INVALID', message, {
    domainCode: 'KNOWLEDGE_CONTENT_INVALID',
    ...details,
  });
}

function fieldInvalid(field: string, message: string): never {
  contentInvalid(`knowledge content field ${field} is invalid: ${message}`, { field });
}

function assertKnownKeys(value: Record<string, unknown>, allowed: string[], field: string): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length) fieldInvalid(field, `unknown keys ${unknown.join(',')} are not part of eaagp.knowledge/v2`);
}

function requiredString(value: unknown, field: string, max: number): string {
  if (!isNonEmptyString(value)) fieldInvalid(field, 'must be a non-empty string');
  const text = value.trim();
  if (text.length > max) fieldInvalid(field, `must be at most ${max} characters`);
  return text;
}

function optionalString(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  return requiredString(value, field, max);
}

function requiredDigest(value: unknown, field: string): string {
  if (typeof value !== 'string' || !KNOWLEDGE_DIGEST_PATTERN.test(value.trim())) {
    fieldInvalid(field, 'must be sha256:<64 lowercase hex>');
  }
  return value.trim();
}

function requiredInteger(value: unknown, field: string, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN;
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    fieldInvalid(field, `must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

function requiredNumber(value: unknown, field: string, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN;
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    fieldInvalid(field, `must be a number between ${min} and ${max}`);
  }
  return parsed;
}

/** 递归扫描禁止字段（正文/切分/向量），命中即 422（契约 §3 禁止清单）。 */
function findForbiddenKey(value: unknown, keys: readonly string[], path = ''): string | null {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      const found = findForbiddenKey(value[index], keys, `${path}/${index}`);
      if (found) return found;
    }
    return null;
  }
  if (!isPlainObject(value)) return null;
  for (const [key, child] of Object.entries(value)) {
    if (keys.includes(key.trim().toLowerCase())) return `${path}/${key}`;
    const found = findForbiddenKey(child, keys, `${path}/${key}`);
    if (found) return found;
  }
  return null;
}

/** 归一化 `eaagp.knowledge/v2` 版本内容（纯函数）。 */
export function normalizeKnowledgeContent(raw: unknown): NormalizedKnowledgeContent {
  if (!isPlainObject(raw)) {
    contentInvalid('knowledge version content must be a JSON object', { field: 'schema' });
  }
  const forbidden = findForbiddenKey(raw, KNOWLEDGE_FORBIDDEN_CONTENT_KEYS);
  if (forbidden) {
    contentInvalid('knowledge version content must not inline documents/chunks/vectors/embeddings', { path: forbidden });
  }
  if (raw.schemaVersion !== KNOWLEDGE_SCHEMA_VERSION) {
    fieldInvalid('schemaVersion', `must equal ${KNOWLEDGE_SCHEMA_VERSION}`);
  }
  const union = new Set([
    'schemaVersion', 'description', 'sourceSnapshot', 'documentManifest', 'parser', 'chunking', 'acl', 'retrieval', 'required',
  ]);
  const unknownTop = Object.keys(raw).filter((key) => !union.has(key));
  if (unknownTop.length) fieldInvalid('schema', `unknown keys ${unknownTop.join(',')}`);

  const description = requiredString(raw.description, 'description', 2000);

  if (!isPlainObject(raw.sourceSnapshot)) fieldInvalid('sourceSnapshot', 'must be an object');
  const source = raw.sourceSnapshot as Record<string, unknown>;
  assertKnownKeys(source, SOURCE_SNAPSHOT_KEYS, 'sourceSnapshot');
  const sourceKind = requiredString(source.sourceKind, 'sourceSnapshot.sourceKind', 64);
  if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(sourceKind)) {
    fieldInvalid('sourceSnapshot.sourceKind', 'must be an upper snake case kind, e.g. SHARED_FOLDER');
  }
  const sourceSnapshot: KnowledgeSourceSnapshot = {
    sourceId: requiredString(source.sourceId, 'sourceSnapshot.sourceId', 200),
    sourceKind,
    generation: requiredString(source.generation, 'sourceSnapshot.generation', 128),
    uriRef: requiredString(source.uriRef, 'sourceSnapshot.uriRef', 2000),
    sourceDigest: source.sourceDigest === undefined || source.sourceDigest === null || source.sourceDigest === ''
      ? '' // 由 buildKnowledgeVersionPlan 依据 manifest 复算后填入；显式提供则必须一致。
      : requiredDigest(source.sourceDigest, 'sourceSnapshot.sourceDigest'),
    aclRef: requiredString(source.aclRef, 'sourceSnapshot.aclRef', 200),
  };

  if (!isPlainObject(raw.documentManifest)) fieldInvalid('documentManifest', 'must be an object');
  const manifest = raw.documentManifest as Record<string, unknown>;
  assertKnownKeys(manifest, DOCUMENT_MANIFEST_KEYS, 'documentManifest');
  const artifactId = requiredString(manifest.artifactId, 'documentManifest.artifactId', 200);
  if (!KNOWLEDGE_ARTIFACT_ID_PATTERN.test(artifactId)) {
    fieldInvalid('documentManifest.artifactId', 'must match ^[A-Za-z0-9][A-Za-z0-9._:-]{1,160}$');
  }
  const mediaType = optionalString(manifest.mediaType, 'documentManifest.mediaType', 200) ?? KNOWLEDGE_MANIFEST_MEDIA_TYPE;
  if (mediaType !== KNOWLEDGE_MANIFEST_MEDIA_TYPE) {
    fieldInvalid('documentManifest.mediaType', `must equal ${KNOWLEDGE_MANIFEST_MEDIA_TYPE}`);
  }
  const documentManifest: KnowledgeDocumentManifest = {
    artifactId,
    artifactDigest: requiredDigest(manifest.artifactDigest, 'documentManifest.artifactDigest'),
    mediaType,
    documentCount: manifest.documentCount === undefined ? 0 : requiredInteger(manifest.documentCount, 'documentManifest.documentCount', 0, 1000000),
    chunkCount: manifest.chunkCount === undefined ? 0 : requiredInteger(manifest.chunkCount, 'documentManifest.chunkCount', 0, 100000000),
  };

  if (!isPlainObject(raw.parser)) fieldInvalid('parser', 'must be an object');
  const parserRaw = raw.parser as Record<string, unknown>;
  assertKnownKeys(parserRaw, PARSER_KEYS, 'parser');
  const parser: KnowledgeParser = {
    parserId: requiredString(parserRaw.parserId, 'parser.parserId', 120),
    parserVersion: requiredString(parserRaw.parserVersion, 'parser.parserVersion', 64),
  };

  if (!isPlainObject(raw.chunking)) fieldInvalid('chunking', 'must be an object');
  const chunkingRaw = raw.chunking as Record<string, unknown>;
  assertKnownKeys(chunkingRaw, CHUNKING_KEYS, 'chunking');
  const unit = optionalString(chunkingRaw.unit, 'chunking.unit', 16) ?? 'CHAR';
  if (unit !== 'CHAR' && unit !== 'TOKEN') fieldInvalid('chunking.unit', 'must be CHAR or TOKEN');
  const maxChars = requiredInteger(chunkingRaw.maxChars, 'chunking.maxChars', 1, 1000000);
  const overlapChars = requiredInteger(chunkingRaw.overlapChars, 'chunking.overlapChars', 0, maxChars);
  const chunking: KnowledgeChunking = {
    strategy: requiredString(chunkingRaw.strategy, 'chunking.strategy', 64),
    maxChars,
    overlapChars,
    unit,
  };

  if (!isPlainObject(raw.acl)) fieldInvalid('acl', 'must be an object');
  const aclRaw = raw.acl as Record<string, unknown>;
  const forbiddenAcl = findForbiddenKey(aclRaw, KNOWLEDGE_FORBIDDEN_ACL_KEYS);
  if (forbiddenAcl) contentInvalid('knowledge acl must store references only, not inline principals', { path: `/acl${forbiddenAcl}` });
  assertKnownKeys(aclRaw, ACL_KEYS, 'acl');
  const acl: KnowledgeAcl = {
    aclRef: requiredString(aclRaw.aclRef, 'acl.aclRef', 200),
    aclVersion: requiredString(aclRaw.aclVersion, 'acl.aclVersion', 64),
  };
  const policyRef = optionalString(aclRaw.policyRef, 'acl.policyRef', 200);
  if (policyRef) acl.policyRef = policyRef;

  if (!isPlainObject(raw.retrieval)) fieldInvalid('retrieval', 'must be an object');
  const retrievalRaw = raw.retrieval as Record<string, unknown>;
  assertKnownKeys(retrievalRaw, RETRIEVAL_KEYS, 'retrieval');
  const mode = optionalString(retrievalRaw.mode, 'retrieval.mode', 16) ?? 'hybrid';
  if (mode !== 'hybrid' && mode !== 'vector' && mode !== 'keyword') {
    fieldInvalid('retrieval.mode', 'must be hybrid, vector or keyword');
  }
  const retrieval: KnowledgeRetrieval = {
    mode,
    topK: retrievalRaw.topK === undefined ? 8 : requiredInteger(retrievalRaw.topK, 'retrieval.topK', 1, 100),
    scoreThreshold: retrievalRaw.scoreThreshold === undefined ? 0 : requiredNumber(retrievalRaw.scoreThreshold, 'retrieval.scoreThreshold', 0, 1),
  };
  const filtersDigest = optionalString(retrievalRaw.filtersDigest, 'retrieval.filtersDigest', 100);
  if (filtersDigest) {
    if (!KNOWLEDGE_DIGEST_PATTERN.test(filtersDigest)) fieldInvalid('retrieval.filtersDigest', 'must be sha256:<64 lowercase hex>');
    retrieval.filtersDigest = filtersDigest;
  }

  if (typeof raw.required !== 'boolean') fieldInvalid('required', 'must be a boolean');

  const normalized: NormalizedKnowledgeContent = {
    schemaVersion: KNOWLEDGE_SCHEMA_VERSION,
    description,
    sourceSnapshot,
    documentManifest,
    parser,
    chunking,
    acl,
    retrieval,
    required: raw.required,
  };
  const bytes = Buffer.byteLength(JSON.stringify(normalized), 'utf8');
  if (bytes > MAX_KNOWLEDGE_CONTENT_BYTES) {
    throw assetError(422, 'ASSET_TYPE_CONTENT_TOO_LARGE', `knowledge content is ${bytes} bytes, exceeding ${MAX_KNOWLEDGE_CONTENT_BYTES}`, {
      domainCode: 'KNOWLEDGE_CONTENT_TOO_LARGE', bytes,
    });
  }
  return normalized;
}

/** 归一化单行 Document Manifest（缺省 sourceId/sourceGeneration/mimeType/aclRef 由版本内容补齐）。 */
function normalizeManifestLine(raw: unknown, index: number, content: NormalizedKnowledgeContent): KnowledgeManifestLine {
  if (!isPlainObject(raw)) fieldInvalid(`documentManifestLines[${index}]`, 'must be a JSON object');
  const line = raw as Record<string, unknown>;
  assertKnownKeys(line, MANIFEST_LINE_KEYS, `documentManifestLines[${index}]`);
  const documentId = requiredString(line.documentId, `documentManifestLines[${index}].documentId`, 128);
  if (!KNOWLEDGE_DOCUMENT_ID_PATTERN.test(documentId)) {
    fieldInvalid(`documentManifestLines[${index}].documentId`, 'must match ^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$');
  }
  const chunkCount = requiredInteger(line.chunkCount, `documentManifestLines[${index}].chunkCount`, 0, 1000000);
  return {
    documentId,
    sourceId: optionalString(line.sourceId, `documentManifestLines[${index}].sourceId`, 200) ?? content.sourceSnapshot.sourceId,
    sourceGeneration: optionalString(line.sourceGeneration, `documentManifestLines[${index}].sourceGeneration`, 128) ?? content.sourceSnapshot.generation,
    mimeType: optionalString(line.mimeType, `documentManifestLines[${index}].mimeType`, 200) ?? 'application/octet-stream',
    contentDigest: requiredDigest(line.contentDigest, `documentManifestLines[${index}].contentDigest`),
    chunkCount,
    chunkingDigest: requiredDigest(line.chunkingDigest, `documentManifestLines[${index}].chunkingDigest`),
    aclRef: optionalString(line.aclRef, `documentManifestLines[${index}].aclRef`, 200) ?? content.acl.aclRef,
  };
}

function compareManifestLines(a: KnowledgeManifestLine, b: KnowledgeManifestLine): number {
  if (a.sourceId !== b.sourceId) return a.sourceId < b.sourceId ? -1 : 1;
  if (a.documentId !== b.documentId) return a.documentId < b.documentId ? -1 : 1;
  return 0;
}

/**
 * 归一化 + 排序 Document Manifest 行（按 (sourceId, documentId) 升序），documentId 全局唯一。
 * 输入接受数组，或 NDJSON 字符串（每行一个对象）。
 */
export function normalizeManifestLines(rawLines: unknown, content: NormalizedKnowledgeContent): KnowledgeManifestLine[] {
  let list: unknown[];
  if (typeof rawLines === 'string') {
    if (!rawLines.trim()) {
      throw assetError(422, KNOWLEDGE_ERROR_CODES.DOCUMENT_MANIFEST_MISSING, 'document manifest is empty; a COMPILED manifest artifact is required', {
        field: 'documentManifestLines',
      });
    }
    list = rawLines.split('\n').map((line) => line.trim()).filter(Boolean).map((line, index) => {
      try {
        return JSON.parse(line);
      } catch {
        throw assetError(422, KNOWLEDGE_ERROR_CODES.DOCUMENT_MANIFEST_MISSING, `document manifest line ${index + 1} is not valid JSON`, {
          field: 'documentManifestLines', lineNumber: index + 1,
        });
      }
    });
  } else if (Array.isArray(rawLines)) {
    list = rawLines;
  } else {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.DOCUMENT_MANIFEST_MISSING,
      'documentManifestLines (array or NDJSON string) is required; the version must link a COMPILED document manifest artifact', {
        field: 'documentManifestLines',
      });
  }
  if (!list.length) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.DOCUMENT_MANIFEST_MISSING, 'document manifest must contain at least one document', {
      field: 'documentManifestLines',
    });
  }
  const lines = list.map((line, index) => normalizeManifestLine(line, index, content)).sort(compareManifestLines);
  const seen = new Set<string>();
  for (const line of lines) {
    if (seen.has(line.documentId)) fieldInvalid('documentManifestLines', `duplicate documentId ${line.documentId}`);
    seen.add(line.documentId);
  }
  return lines;
}

function manifestLineJson(line: KnowledgeManifestLine): string {
  // 固定字段顺序（契约 §4.2 示例）；JSON.stringify 对纯 ASCII 字段无转义歧义。
  return JSON.stringify({
    documentId: line.documentId,
    sourceId: line.sourceId,
    sourceGeneration: line.sourceGeneration,
    mimeType: line.mimeType,
    contentDigest: line.contentDigest,
    chunkCount: line.chunkCount,
    chunkingDigest: line.chunkingDigest,
    aclRef: line.aclRef,
  });
}

/** NDJSON 字节（UTF-8、无 BOM、`\n` 结尾）。 */
export function serializeManifestNdjson(lines: KnowledgeManifestLine[]): string {
  return `${lines.map(manifestLineJson).join('\n')}\n`;
}

export function sha256DigestOfBytes(bytes: Buffer | string): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

export function computeDocumentManifestDigest(lines: KnowledgeManifestLine[]): string {
  return sha256DigestOfBytes(Buffer.from(serializeManifestNdjson(lines), 'utf8'));
}

/** 契约 §4.1：sourceDigest 只覆盖来源身份 + 逐文档内容摘要（documentId 字典序）。 */
export function computeSourceDigest(content: NormalizedKnowledgeContent, lines: KnowledgeManifestLine[]): string {
  const documents = [...lines]
    .sort((a, b) => (a.documentId === b.documentId ? 0 : a.documentId < b.documentId ? -1 : 1))
    .map((line) => ({ documentId: line.documentId, contentDigest: line.contentDigest }));
  return digestContent({
    sourceId: content.sourceSnapshot.sourceId,
    sourceKind: content.sourceSnapshot.sourceKind,
    generation: content.sourceSnapshot.generation,
    uriRef: content.sourceSnapshot.uriRef,
    aclRef: content.sourceSnapshot.aclRef,
    documents,
  });
}

/** 契约 §4.3：contentDigest（artifactId 不入 digest，artifactDigest 入 digest）。 */
export function computeKnowledgeContentDigest(content: NormalizedKnowledgeContent): string {
  return digestContent({
    schemaVersion: content.schemaVersion,
    description: content.description,
    sourceSnapshot: {
      sourceId: content.sourceSnapshot.sourceId,
      sourceKind: content.sourceSnapshot.sourceKind,
      generation: content.sourceSnapshot.generation,
      uriRef: content.sourceSnapshot.uriRef,
      sourceDigest: content.sourceSnapshot.sourceDigest,
      aclRef: content.sourceSnapshot.aclRef,
    },
    documentManifest: {
      artifactDigest: content.documentManifest.artifactDigest,
      documentCount: content.documentManifest.documentCount,
      chunkCount: content.documentManifest.chunkCount,
    },
    parser: content.parser,
    chunking: content.chunking,
    acl: content.acl,
    retrieval: content.retrieval,
    required: content.required,
  });
}

export interface KnowledgeVersionPlan {
  content: NormalizedKnowledgeContent;
  lines: KnowledgeManifestLine[];
  ndjson: string;
  documentManifestDigest: string;
  sourceDigest: string;
  contentDigest: string;
  documentCount: number;
  chunkCount: number;
}

/**
 * 版本创建计划（纯计算）：内容归一 → manifest 归一/序列化 → digest 复算 → 与客户端声明逐字比对。
 * 客户端可显式提供 sourceDigest / artifactDigest / documentCount / chunkCount / contentDigest；
 * 不一致 → 409 KNOWLEDGE_DIGEST_MISMATCH（内容摘要）或 422 KNOWLEDGE_DOCUMENT_MANIFEST_MISSING（manifest 摘要）。
 */
export function buildKnowledgeVersionPlan(input: {
  content: unknown;
  manifestLines: unknown;
  declaredContentDigest?: unknown;
}): KnowledgeVersionPlan {
  const content = normalizeKnowledgeContent(input.content);
  const lines = normalizeManifestLines(input.manifestLines, content);
  const ndjson = serializeManifestNdjson(lines);
  const bytes = Buffer.byteLength(ndjson, 'utf8');
  if (bytes > MAX_KNOWLEDGE_MANIFEST_BYTES) {
    throw assetError(422, 'ASSET_TYPE_CONTENT_TOO_LARGE', `document manifest is ${bytes} bytes, exceeding ${MAX_KNOWLEDGE_MANIFEST_BYTES}`, {
      domainCode: 'KNOWLEDGE_MANIFEST_TOO_LARGE', bytes,
    });
  }
  const documentManifestDigest = sha256DigestOfBytes(Buffer.from(ndjson, 'utf8'));
  const documentCount = lines.length;
  const chunkCount = lines.reduce((sum, line) => sum + line.chunkCount, 0);

  if (content.documentManifest.artifactDigest !== documentManifestDigest) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.DOCUMENT_MANIFEST_MISSING,
      'documentManifest.artifactDigest does not match the NDJSON bytes of documentManifestLines', {
        field: 'documentManifest.artifactDigest',
        declared: content.documentManifest.artifactDigest,
        computed: documentManifestDigest,
        ndjsonBytes: bytes,
      });
  }
  if (content.documentManifest.documentCount !== 0 && content.documentManifest.documentCount !== documentCount) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.DOCUMENT_MANIFEST_MISSING,
      'documentManifest.documentCount does not match documentManifestLines', {
        field: 'documentManifest.documentCount', declared: content.documentManifest.documentCount, computed: documentCount,
      });
  }
  if (content.documentManifest.chunkCount !== 0 && content.documentManifest.chunkCount !== chunkCount) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.DOCUMENT_MANIFEST_MISSING,
      'documentManifest.chunkCount does not match the sum of manifest line chunkCount', {
        field: 'documentManifest.chunkCount', declared: content.documentManifest.chunkCount, computed: chunkCount,
      });
  }
  content.documentManifest.documentCount = documentCount;
  content.documentManifest.chunkCount = chunkCount;

  const computedSourceDigest = computeSourceDigest(content, lines);
  if (content.sourceSnapshot.sourceDigest && content.sourceSnapshot.sourceDigest !== computedSourceDigest) {
    throw assetError(409, KNOWLEDGE_ERROR_CODES.DIGEST_MISMATCH,
      'sourceSnapshot.sourceDigest does not match the recomputed source digest', {
        field: 'sourceSnapshot.sourceDigest', declared: content.sourceSnapshot.sourceDigest, computed: computedSourceDigest,
      });
  }
  content.sourceSnapshot.sourceDigest = computedSourceDigest;

  const contentDigest = computeKnowledgeContentDigest(content);
  if (input.declaredContentDigest !== undefined && input.declaredContentDigest !== null && input.declaredContentDigest !== '') {
    if (input.declaredContentDigest !== contentDigest) {
      throw assetError(409, KNOWLEDGE_ERROR_CODES.DIGEST_MISMATCH,
        'declared contentDigest does not match the recomputed eaagp.knowledge/v2 digest', {
          field: 'contentDigest', declared: input.declaredContentDigest, computed: contentDigest,
        });
    }
  }
  return { content, lines, ndjson, documentManifestDigest, sourceDigest: computedSourceDigest, contentDigest, documentCount, chunkCount };
}

/** 从已落库版本schema复算 contentDigest（构建/验证/读侧使用）。 */
export function recomputeKnowledgeContentDigest(schema: unknown): string {
  const content = normalizeKnowledgeContent(schema);
  return computeKnowledgeContentDigest(content);
}

/**
 * 校验版本行：schema 是合法 eaagp.knowledge/v2 且复算 digest 与 content_digest 逐字一致。
 * 不一致 → 409 KNOWLEDGE_DIGEST_MISMATCH（契约 §4.3 freeze/build 复算要求）。
 */
export function assertKnowledgeVersionDigest(row: any): NormalizedKnowledgeContent {
  const content = normalizeKnowledgeContent(row?.schema);
  const computed = computeKnowledgeContentDigest(content);
  if (!row?.content_digest || computed !== row.content_digest) {
    throw assetError(409, KNOWLEDGE_ERROR_CODES.DIGEST_MISMATCH,
      'asset_version.content_digest does not match the recomputed eaagp.knowledge/v2 digest', {
        assetVersionId: row?.id ?? null, stored: row?.content_digest ?? null, computed,
      });
  }
  return content;
}

/** 从 asset_artifact(kind=COMPILED) 的 inline JSON 还原 manifest 行（不依赖 DB 之外的存储）。 */
export function manifestLinesFromArtifact(artifact: any): KnowledgeManifestLine[] {
  const raw = artifact?.inline_json;
  const ndjson = typeof raw === 'string' ? raw : raw?.content;
  if (typeof ndjson !== 'string' || !ndjson.trim()) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.DOCUMENT_MANIFEST_MISSING,
      'document manifest artifact has no readable inline NDJSON content', { artifactId: artifact?.artifact_id ?? null });
  }
  if (artifact?.digest && artifact.digest !== sha256DigestOfBytes(Buffer.from(ndjson, 'utf8'))) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.DOCUMENT_MANIFEST_MISSING,
      'document manifest artifact digest does not match its stored bytes', {
        artifactId: artifact?.artifact_id ?? null, declared: artifact.digest,
        computed: sha256DigestOfBytes(Buffer.from(ndjson, 'utf8')),
      });
  }
  const lines: KnowledgeManifestLine[] = [];
  for (const [index, text] of ndjson.split('\n').map((line) => line.trim()).filter(Boolean).entries()) {
    let parsed: any;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw assetError(422, KNOWLEDGE_ERROR_CODES.DOCUMENT_MANIFEST_MISSING,
        `stored document manifest line ${index + 1} is not valid JSON`, { artifactId: artifact?.artifact_id ?? null });
    }
    lines.push({
      documentId: String(parsed.documentId),
      sourceId: String(parsed.sourceId),
      sourceGeneration: String(parsed.sourceGeneration),
      mimeType: String(parsed.mimeType),
      contentDigest: String(parsed.contentDigest),
      chunkCount: Number(parsed.chunkCount),
      chunkingDigest: String(parsed.chunkingDigest),
      aclRef: String(parsed.aclRef),
    });
  }
  return lines;
}

/** 归一化验证探针（契约 §6.3）；缺省探针取 manifest 首文档 + topK=5，保证可复现。 */
export function normalizeVerificationProbe(raw: unknown, fallback: { documentIds: string[]; topK?: number }): KnowledgeVerificationProbe {
  if (raw === undefined || raw === null || (isPlainObject(raw) && Object.keys(raw).length === 0)) {
    const first = fallback.documentIds[0];
    return {
      schemaVersion: KNOWLEDGE_VERIFY_SCHEMA_VERSION,
      query: first,
      topK: Math.min(5, Math.max(1, fallback.documentIds.length || 1)),
      expectDocumentIds: first ? [first] : [],
      expectMinChunks: 1,
      engineIndexVersionExpect: 'same-as-build',
    };
  }
  if (!isPlainObject(raw)) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.VERIFY_PROBE_INVALID, 'verification probe must be a JSON object');
  }
  const unknown = Object.keys(raw).filter((key) => !PROBE_KEYS.includes(key));
  if (unknown.length) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.VERIFY_PROBE_INVALID,
      `unknown verification probe keys: ${unknown.join(',')}`, { unknownKeys: unknown });
  }
  const schemaVersion = optionalString(raw.schemaVersion, 'verificationProbe.schemaVersion', 64) ?? KNOWLEDGE_VERIFY_SCHEMA_VERSION;
  if (schemaVersion !== KNOWLEDGE_VERIFY_SCHEMA_VERSION) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.VERIFY_PROBE_INVALID,
      `verification probe schemaVersion must equal ${KNOWLEDGE_VERIFY_SCHEMA_VERSION}`, { schemaVersion });
  }
  const query = requiredString(raw.query, 'verificationProbe.query', 500);
  const topK = raw.topK === undefined ? 5 : requiredInteger(raw.topK, 'verificationProbe.topK', 1, 50);
  if (raw.expectDocumentIds !== undefined && !Array.isArray(raw.expectDocumentIds)) {
    throw assetError(422, KNOWLEDGE_ERROR_CODES.VERIFY_PROBE_INVALID, 'verificationProbe.expectDocumentIds must be an array');
  }
  const expectDocumentIds = Array.isArray(raw.expectDocumentIds)
    ? raw.expectDocumentIds.map((item, index) => requiredString(item, `verificationProbe.expectDocumentIds[${index}]`, 128))
    : [fallback.documentIds[0]].filter(Boolean);
  const expectMinChunks = raw.expectMinChunks === undefined
    ? 1
    : requiredInteger(raw.expectMinChunks, 'verificationProbe.expectMinChunks', 0, 100000);
  const engineIndexVersionExpect = optionalString(raw.engineIndexVersionExpect, 'verificationProbe.engineIndexVersionExpect', 128) ?? 'same-as-build';
  return { schemaVersion, query, topK, expectDocumentIds, expectMinChunks, engineIndexVersionExpect };
}

export interface KnowledgeVerificationOutcome {
  passed: boolean;
  failures: KnowledgeVerificationFailure[];
  observed: {
    itemCount: number;
    documentIds: string[];
    chunkCount: number;
    engineIndexVersion: string | null;
    deniedCount: number;
  };
  verificationDigest: string;
}

/**
 * 验证通过判据（契约 §6.3，全部满足）：
 *   1) 返回 chunk ≥ expectMinChunks；
 *   2) 命中集合包含 expectDocumentIds；
 *   3) 每条返回的 contentDigest 与 manifest 行的 chunkingDigest 对上；
 *   4) engineIndexVersion 与构建返回值一致（'same-as-build' 或显式期望值）。
 */
export function evaluateKnowledgeVerification(input: {
  probe: KnowledgeVerificationProbe;
  items: KnowledgeVerificationItem[];
  engineIndexVersion: string | null;
  buildEngineIndexVersion: string | null;
  manifestLines: KnowledgeManifestLine[];
  deniedCount?: number;
}): KnowledgeVerificationOutcome {
  const failures: KnowledgeVerificationFailure[] = [];
  const byDocument = new Map(input.manifestLines.map((line) => [line.documentId, line]));
  const items = Array.isArray(input.items) ? input.items : [];

  if (items.length < input.probe.expectMinChunks) {
    failures.push({
      code: 'CHUNK_COUNT_BELOW_MIN',
      detail: `expected at least ${input.probe.expectMinChunks} chunks, got ${items.length}`,
    });
  }
  const hitDocuments = new Set(items.map((item) => item.documentId));
  const missing = input.probe.expectDocumentIds.filter((documentId) => !hitDocuments.has(documentId));
  if (missing.length) {
    failures.push({ code: 'EXPECTED_DOCUMENT_MISSING', detail: `missing documents: ${missing.join(',')}` });
  }
  for (const item of items) {
    const line = byDocument.get(item.documentId);
    if (!line) {
      failures.push({ code: 'UNKNOWN_DOCUMENT', detail: `returned document ${item.documentId} is not in the manifest` });
    } else if (line.chunkingDigest !== item.contentDigest) {
      failures.push({
        code: 'CHUNK_DIGEST_MISMATCH',
        detail: `document ${item.documentId} chunk digest ${item.contentDigest} does not match manifest ${line.chunkingDigest}`,
      });
    }
  }
  const expectedEngineVersion = input.probe.engineIndexVersionExpect === 'same-as-build'
    ? input.buildEngineIndexVersion
    : input.probe.engineIndexVersionExpect;
  if (expectedEngineVersion && input.engineIndexVersion !== expectedEngineVersion) {
    failures.push({
      code: 'ENGINE_INDEX_VERSION_MISMATCH',
      detail: `engine index version ${input.engineIndexVersion ?? 'null'} does not match expected ${expectedEngineVersion}`,
    });
  }

  const observed = {
    itemCount: items.length,
    documentIds: [...new Set(items.map((item) => item.documentId))].sort(),
    chunkCount: items.length,
    engineIndexVersion: input.engineIndexVersion,
    deniedCount: Number(input.deniedCount ?? 0),
  };
  const verificationDigest = digestContent({ probe: input.probe, observed });
  return { passed: failures.length === 0, failures, observed, verificationDigest };
}

/**
 * P1-15 / D14 errata：adopt 模式的验证项（chunk 级 `sha256(text)`）。
 * 与 build 模式（document 级 `chunkingDigest`）区分的判据见 `evaluateAdoptKnowledgeVerification`。
 */
export interface KnowledgeAdoptVerificationItem {
  chunkId: string;
  /** adopt 现有 dataset 时为 RAGFlow document id；EAAGP 编码文档时为解码后的 documentId。 */
  documentId: string;
  /** 引擎侧文件名（来源追溯；不落正文）。 */
  documentName?: string | null;
  sourceId: string;
  sourceGeneration: string;
  /** 必须等于 `sha256(text)`（chunk 级），不是 document manifest 的 `chunkingDigest`。 */
  contentDigest: string;
  score: number;
  /** Provider 返回的 chunk 正文；仅用于当次复算 digest，**不写库、不进证据**。 */
  text: string;
  managed?: boolean;
}

/** adopt 验证记录：只保留可审计的 chunk 元数据与 digest，不含正文。 */
export interface KnowledgeAdoptVerificationChunk {
  chunkId: string;
  documentId: string;
  documentName: string | null;
  sourceId: string;
  sourceGeneration: string;
  contentDigest: string;
  score: number;
  managed: boolean;
}

export interface KnowledgeAdoptVerificationOutcome {
  passed: boolean;
  failures: KnowledgeVerificationFailure[];
  observed: {
    itemCount: number;
    chunkCount: number;
    documentIds: string[];
    engineIndexVersion: string | null;
    deniedCount: number;
    digestAlgorithm: 'sha256(text)';
  };
  chunks: KnowledgeAdoptVerificationChunk[];
  verificationDigest: string;
}

function sha256TextDigest(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

/**
 * P1-15 / D14 errata：adopt 模式验证判据（与 build 模式不同）。
 *
 * 全部满足才通过：
 *   1) 抽样检索至少 1 条命中（`expectMinChunks` 下限强制 ≥1）；
 *   2) 每条命中的 `contentDigest` **逐字等于** `sha256(text)`（chunk 级）；
 *   3) 每条命中都带非空 `documentId/sourceId`（来源可追溯）；
 *   4) 返回的 `engineIndexVersion` 与采纳时派生的 `ds-<12hex>` 一致（dataset 未漂移）。
 *
 * 不比对 Document Manifest 的 `chunkingDigest`：adopt 的既有数据集文档不是 EAAGP 上传的，
 * 没有 document 级 chunkingDigest 可言（详见 `docs/contracts/phase2-p1-knowledge-contract-errata-d14-adopt.md`）。
 */
export function evaluateAdoptKnowledgeVerification(input: {
  probe: KnowledgeVerificationProbe;
  items: KnowledgeAdoptVerificationItem[];
  engineIndexVersion: string | null;
  buildEngineIndexVersion: string | null;
  deniedCount?: number;
}): KnowledgeAdoptVerificationOutcome {
  const failures: KnowledgeVerificationFailure[] = [];
  const items = Array.isArray(input.items) ? input.items : [];
  const minimum = Math.max(1, Number(input.probe.expectMinChunks) || 1);

  if (items.length < minimum) {
    failures.push({
      code: 'CHUNK_COUNT_BELOW_MIN',
      detail: `expected at least ${minimum} chunk(s) from the adopted dataset, got ${items.length}`,
    });
  }
  for (const item of items) {
    if (!KNOWLEDGE_DIGEST_PATTERN.test(String(item.contentDigest ?? ''))) {
      failures.push({
        code: 'CHUNK_DIGEST_INVALID',
        detail: `chunk ${item.chunkId} has no valid sha256 contentDigest`,
      });
      continue;
    }
    if (sha256TextDigest(String(item.text ?? '')) !== item.contentDigest) {
      failures.push({
        code: 'CHUNK_DIGEST_MISMATCH',
        detail: `chunk ${item.chunkId} contentDigest does not equal sha256(text)`,
      });
    }
    if (!isNonEmptyString(item.documentId) || !isNonEmptyString(item.sourceId)) {
      failures.push({
        code: 'SOURCE_MISSING',
        detail: `chunk ${item.chunkId} is missing its document/source metadata`,
      });
    }
  }
  const expectedEngineVersion = input.probe.engineIndexVersionExpect === 'same-as-build'
    ? input.buildEngineIndexVersion
    : input.probe.engineIndexVersionExpect;
  if (expectedEngineVersion && input.engineIndexVersion !== expectedEngineVersion) {
    failures.push({
      code: 'ENGINE_INDEX_VERSION_MISMATCH',
      detail: `engine index version ${input.engineIndexVersion ?? 'null'} does not match expected ${expectedEngineVersion}`,
    });
  }

  const observed = {
    itemCount: items.length,
    chunkCount: items.length,
    documentIds: [...new Set(items.map((item) => item.documentId))].sort(),
    engineIndexVersion: input.engineIndexVersion,
    deniedCount: Number(input.deniedCount ?? 0),
    digestAlgorithm: 'sha256(text)' as const,
  };
  const chunks: KnowledgeAdoptVerificationChunk[] = items.map((item) => ({
    chunkId: item.chunkId,
    documentId: item.documentId,
    documentName: item.documentName ?? null,
    sourceId: item.sourceId,
    sourceGeneration: item.sourceGeneration,
    contentDigest: item.contentDigest,
    score: item.score,
    managed: item.managed === true,
  }));
  const verificationDigest = digestContent({ probe: input.probe, observed, chunks });
  return { passed: failures.length === 0, failures, observed, chunks, verificationDigest };
}

export function knowledgeVersionView(row: any, artifact?: any | null): Record<string, unknown> {
  const content = row?.schema ?? {};
  let recomputed: string | null = null;
  let recomputeError: string | null = null;
  try {
    recomputed = recomputeKnowledgeContentDigest(content);
  } catch (error: any) {
    recomputeError = String(error?.message ?? error);
  }
  return {
    versionId: row?.id ?? null,
    assetId: row?.asset_id ?? null,
    version: row?.version ?? null,
    schemaVersion: row?.type_schema_version ?? content?.schemaVersion ?? null,
    description: content?.description ?? null,
    contentDigest: row?.content_digest ?? null,
    contentDigestRecomputed: recomputed,
    digestMatches: Boolean(recomputed && row?.content_digest && recomputed === row.content_digest),
    recomputeError,
    sourceDigest: row?.source_digest ?? content?.sourceSnapshot?.sourceDigest ?? null,
    documentManifestDigest: content?.documentManifest?.artifactDigest ?? null,
    sourceSnapshot: content?.sourceSnapshot ?? null,
    documentManifest: content?.documentManifest ?? null,
    parser: content?.parser ?? null,
    chunking: content?.chunking ?? null,
    acl: content?.acl ?? null,
    retrieval: content?.retrieval ?? null,
    required: content?.required ?? null,
    lifecycleState: row?.lifecycle_state ?? null,
    legacyStatus: row?.status ?? null,
    immutable: true,
    evalStatus: row?.eval_status ?? null,
    createdAt: row?.created_at instanceof Date ? row.created_at.toISOString() : row?.created_at ?? null,
    documentManifestArtifact: artifact
      ? {
        artifactId: artifact.artifact_id,
        kind: artifact.kind,
        mediaType: artifact.media_type,
        digest: artifact.digest,
        sizeBytes: Number(artifact.size_bytes ?? 0),
        present: true,
        digestMatches: content?.documentManifest?.artifactDigest === artifact.digest,
      }
      : { present: false, digestMatches: false },
  };
}
