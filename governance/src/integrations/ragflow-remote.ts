/**
 * EAAGP-PHASE2-P1 / P1-13：真实 RAGFlow Adapter（HTTP 实现，RAGFlow v1.0 API）。
 *
 * 依据：
 *   - RAGFlow v1.0 HTTP API（`POST /api/v1/datasets`、`GET /api/v1/datasets?id=`（P1-15 adopt）、
 *     `POST /api/v1/datasets/<id>/documents` multipart、`POST /api/v1/datasets/<id>/chunks` 触发解析、
 *     `GET /api/v1/datasets/<id>/documents` 读取解析状态、`POST /api/v1/retrieval`）；
 *   - P1-3 契约（docs/contracts/phase2-p1-knowledge-model.md §5/§6.2）；
 *   - 运行手册 docs/ops/p1-13-ragflow-remote-runbook.md。
 *
 * 关键映射与不变量：
 *   1. `createDataset` → 引擎 dataset；名称由 tenant/asset/version/digest 确定性派生，
 *      先按名查询实现幂等（RAGFlow 对同名会加 `(1)` 后缀，因此绝不盲创建）；
 *      **P1-17 运行版字段对齐**（Manager 在真实 RAGFlow v1.0 运行版实测）：
 *      body 只允许 `{name, parse_type:1, parser_id, permission:'me'}`；
 *      `description` / `chunk_method` 会被拒（`code 101 extra inputs are not permitted`）；
 *      `parse_type=1`（BuiltIn）缺 `parser_id` 会被拒（`code 102 parser_id is required`），
 *      因此 `parser_id` 必填且可由 `RAGFLOW_PARSER_ID` 覆盖（默认 `naive`）；
 *   2. `uploadDocument` → multipart 文件上传；**文件名编码** documentId/sourceId/
 *      sourceGeneration/aclRef，检索时从 `document_keyword` 反解（RAGFlow chunk 不带 EAAGP 元数据）。
 *      P1-3 接口不携带正文；缺正文 → fail-closed `RAGFLOW_DOCUMENT_CONTENT_MISSING`；
 *   3. `startIndexBuild` → 触发解析 + 有限轮询；`engineIndexVersion` 由引擎侧 dataset 文档集
 *      （id/名称/chunk_count/run）确定性派生（RAGFlow 无 index version 概念）；
 *   4. `pollStatus` → 读取文档解析状态；FAIL/CANCEL → FAILED；
 *   5. `retrieve` → 规范化 `source/documentId/contentDigest(sha256(text))/score/content/version`
 *      （version = sourceGeneration；引擎版本 = engineIndexVersion）。ACL 由 adapter 侧过滤：
 *      调用方 aclRefs 与文档 aclRef 求交，全部拒绝 → 403 `RAGFLOW_PROVIDER_DENIED`。
 *
 * 安全：
 *   - API Key 只从 `file:` / `env:` SecretRef 或测试直给值解析，仅保存在私有字段；
 *     不进入日志、错误 message/details、证据或缓存键；上游 message 会二次脱敏；
 *   - 超时：connect（等待响应头）与整体（含 body）分别计时；429/5xx fail-closed，不自动重试。
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve as resolvePath } from 'node:path';
import { digestContent } from '../compiler.js';
import {
  DEFAULT_RAGFLOW_PROVIDER_REF,
  RagFlowError,
  RAGFLOW_ERROR_CODES,
  type RagflowAdapter,
  type RagflowCreateDatasetInput,
  type RagflowDatasetDocumentSample,
  type RagflowDatasetHandle,
  type RagflowDatasetMetadata,
  type RagflowDocumentInput,
  type RagflowGetDatasetInput,
  type RagflowIndexBuildStarted,
  type RagflowPollStatusInput,
  type RagflowPollStatusResult,
  type RagflowRetrieveInput,
  type RagflowRetrieveItem,
  type RagflowRetrieveResult,
  type RagflowStartIndexBuildInput,
  type RagflowUploadDocumentInput,
  type RagflowUploadedDocument,
} from './ragflow-types.js';

export const DEFAULT_RAGFLOW_BASE_URL = 'http://10.0.3.82:9380';
export const RAGFLOW_REMOTE_DEFAULTS = Object.freeze({
  timeoutMs: 15000,
  connectTimeoutMs: 5000,
  indexPollTimeoutMs: 60000,
  indexPollIntervalMs: 1000,
  similarityThreshold: 0.2,
  /** 运行版 RAGFlow 内置解析器（`parse_type=1` 时必填）；可用 `RAGFLOW_PARSER_ID` 覆盖。 */
  parserId: 'naive',
} as const);

const MAX_BASE_URL_LENGTH = 2000;
const MAX_RETRIEVE_TOP_K = 100;
const MAX_DOCUMENT_NAME_LENGTH = 200;
const MAX_UPSTREAM_MESSAGE_LENGTH = 300;
const MAX_PAGES = 50;
const DOCUMENTS_PAGE_SIZE = 100;
const DEFAULT_DATASET_SAMPLE_SIZE = 20;
const MAX_DATASET_ID_LENGTH = 128;
const DATASET_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
/** RAGFlow 内置解析器名（chunk method）：字母/数字/下划线/连字符。 */
const PARSER_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const DOCUMENT_NAME_PREFIX = 'eaagp';
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]*$/;
const SECRET_REF_PATTERN = /^(env|file):(.+)$/;
const MIN_SECRET_LENGTH = 4;
const MAX_SECRET_LENGTH = 1024;

const MIME_EXTENSIONS: Readonly<Record<string, string>> = Object.freeze({
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/x-markdown': 'md',
  'text/html': 'html',
  'text/csv': 'csv',
  'text/xml': 'xml',
  'application/xml': 'xml',
  'application/json': 'json',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
});

export type RagflowRunStatus = 'UNSTART' | 'RUNNING' | 'CANCEL' | 'DONE' | 'FAIL' | 'SCHEDULE';

export interface RemoteRagFlowConfig {
  /** 引擎基地址（`RAGFLOW_BASE_URL`）；缺省 `DEFAULT_RAGFLOW_BASE_URL`。 */
  baseUrl?: string;
  /** 兼容 P1-3 旧名（`RAGFLOW_ENDPOINT`）。 */
  endpoint?: string;
  /**
   * API Key SecretRef：`file:<path>`（JSON `{apiKey}` 或纯文本）或 `env:<NAME>`。
   * 无 scheme 的值按「测试直给」处理（生产禁止）。
   */
  apiKeySecret?: string;
  /** 兼容 P1-3 旧名（`RAGFLOW_API_KEY_SECRET_REF`），语义同上。 */
  secretRef?: string;
  providerRef?: string;
  timeoutMs?: number;
  connectTimeoutMs?: number;
  indexPollTimeoutMs?: number;
  indexPollIntervalMs?: number;
  similarityThreshold?: number;
  /**
   * dataset 内置解析器（`parser_id`）：运行版 RAGFlow 在 `parse_type=1` 时必填。
   * 缺省 `RAGFLOW_REMOTE_DEFAULTS.parserId`（`naive`）。
   */
  parserId?: string;
  /** `env:` SecretRef 的解析来源（默认 process.env；测试注入）。 */
  env?: Record<string, string | undefined>;
}

interface ResolvedSecret {
  apiKey: string;
  /** SecretRef 里可选的 baseUrl（ragflow.json 部署事实），仅作 baseUrl 缺省回退。 */
  baseUrl: string | null;
}

interface RagflowDocumentRecord {
  id: string;
  name: string;
  run?: string | number;
  chunk_count?: number | string;
  progress_msg?: string;
}

interface DocumentSummary {
  total: number;
  done: number;
  failed: number;
  chunkCount: number;
  allDone: boolean;
  failureReason: string | null;
}

interface DecodedDocumentName {
  documentId: string;
  sourceId: string;
  sourceGeneration: string;
  aclRef: string;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const positiveNumber = (value: unknown, fallback: number): number => {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, Math.max(1, ms)));

function base64UrlEncode(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function base64UrlDecode(value: string): string | null {
  if (!BASE64URL_PATTERN.test(value)) return null;
  try {
    return Buffer.from(value, 'base64url').toString('utf8');
  } catch {
    return null;
  }
}

/** `contentDigest` 规范化：`sha256:<hex>` over 原始 UTF-8 正文（P1-13 要求；不是 canonical-JSON digest）。 */
export function sha256TextDigest(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function extensionFor(mimeType: string, hint?: string): string {
  const hinted = hint ? /\.([A-Za-z0-9]{1,8})$/.exec(hint)?.[1]?.toLowerCase() : undefined;
  if (hinted) return hinted;
  return MIME_EXTENSIONS[String(mimeType ?? '').trim().toLowerCase()] ?? 'txt';
}

/**
 * 引擎侧文件名：携带 EAAGP 溯源元数据，检索 chunk 的 `document_keyword` 可无损反解。
 * 例：`eaagp.ZG9jLTAwMQ.a3MubWZn.LZ2VuLTE.YWNsLmtzQHYx.pdf`
 */
export function encodeRagFlowDocumentName(document: RagflowDocumentInput): string {
  const extension = extensionFor(document.mimeType, document.fileName);
  const name = [
    DOCUMENT_NAME_PREFIX,
    base64UrlEncode(String(document.documentId ?? '')),
    base64UrlEncode(String(document.sourceId ?? '')),
    base64UrlEncode(String(document.sourceGeneration ?? '')),
    base64UrlEncode(String(document.aclRef ?? '')),
  ].join('.') + `.${extension}`;
  if (name.length > MAX_DOCUMENT_NAME_LENGTH) {
    throw new RagFlowError(RAGFLOW_ERROR_CODES.ARGUMENT_INVALID, 422,
      'document metadata is too long to encode in a RAGFlow document name (max 200 chars)', {
        field: 'documentId',
        documentId: String(document.documentId ?? ''),
        encodedLength: name.length,
      });
  }
  return name;
}

export function decodeRagFlowDocumentName(name: unknown): DecodedDocumentName | null {
  const value = String(name ?? '');
  const match = /^eaagp\.([^.]*)\.([^.]*)\.([^.]*)\.([^.]*)\.([A-Za-z0-9]+)$/.exec(value);
  if (!match) return null;
  const decoded = [match[1], match[2], match[3], match[4]].map(base64UrlDecode);
  if (decoded.some((part) => part === null)) return null;
  const [documentId, sourceId, sourceGeneration, aclRef] = decoded as string[];
  if (!documentId) return null;
  return { documentId, sourceId, sourceGeneration, aclRef };
}

function runStatusOf(record: RagflowDocumentRecord): RagflowRunStatus {
  const raw = record.run;
  const text = typeof raw === 'number' ? String(raw) : String(raw ?? '').trim().toUpperCase();
  switch (text) {
    case '0':
    case 'UNSTART':
      return 'UNSTART';
    case '1':
    case 'RUNNING':
      return 'RUNNING';
    case '2':
    case 'CANCEL':
      return 'CANCEL';
    case '3':
    case 'DONE':
      return 'DONE';
    case '4':
    case 'FAIL':
      return 'FAIL';
    case 'SUCCESS':
      // 运行版探针脚本把 DONE/SUCCESS 视为同一成功态（Manager 真机样本）；只做成功别名，
      // 其余未知值仍按「未完成」处理，绝不把不确定当成成功。
      return 'DONE';
    case '5':
    case 'SCHEDULE':
      return 'SCHEDULE';
    default:
      // 未知状态按「未完成」处理：不把不确定当成成功。
      return 'UNSTART';
  }
}

function summarizeDocuments(records: RagflowDocumentRecord[]): DocumentSummary {
  let done = 0;
  let failed = 0;
  let chunkCount = 0;
  let failureReason: string | null = null;
  for (const record of records) {
    const status = runStatusOf(record);
    chunkCount += positiveNumber(record.chunk_count, 0);
    if (status === 'DONE') {
      done += 1;
    } else if (status === 'FAIL' || status === 'CANCEL') {
      failed += 1;
      if (failureReason === null) {
        const upstream = String(record.progress_msg ?? '').trim();
        failureReason = `${status}: ${upstream || String(record.name || record.id)}`;
      }
    }
  }
  return {
    total: records.length,
    done,
    failed,
    chunkCount,
    allDone: records.length > 0 && done === records.length,
    failureReason,
  };
}

function documentArray(data: unknown): RagflowDocumentRecord[] {
  const list = Array.isArray(data)
    ? data
    : isPlainObject(data) && Array.isArray(data.docs)
      ? data.docs
      : [];
  const records: RagflowDocumentRecord[] = [];
  for (const item of list) {
    if (!isPlainObject(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!id) continue;
    records.push({
      id,
      name: String(item.name ?? ''),
      ...(item.run === undefined ? {} : { run: item.run as string | number }),
      ...(item.chunk_count === undefined ? {} : { chunk_count: item.chunk_count as number | string }),
      ...(item.progress_msg === undefined ? {} : { progress_msg: String(item.progress_msg) }),
    });
  }
  return records;
}

function retryAfterMsOf(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  return null;
}

function slug(value: unknown, maxLength = 36): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/g, '');
}

/** 引擎 dataset 名：确定性 + 可追溯（tenant/asset/version + 规格摘要后缀，<=128 字符）。 */
export function ragFlowDatasetName(input: RagflowCreateDatasetInput): string {
  const suffix = digestContent({
    tenantId: input.tenantId,
    assetId: input.assetId,
    assetVersionId: input.assetVersionId,
    contentDigest: input.contentDigest,
    buildSpecDigest: input.buildSpecDigest,
  }).slice('sha256:'.length, 'sha256:'.length + 8);
  let name = `eaagp-${slug(input.tenantId)}-${slug(input.assetId)}-${slug(input.assetVersionId)}-${suffix}`
    .replace(/-+/g, '-')
    .replace(/-+$/g, '');
  if (name.length > 128) name = name.slice(0, 128).replace(/-+$/g, '');
  if (name.length < 3) name = `eaagp-${suffix}`;
  return name;
}

/**
 * `parser_id` 规范化（fail-closed）：运行版 RAGFlow 的 `parse_type=1` 必填内置解析器名。
 * 非法值在**构造期**拒绝，避免把坏配置带进真实创建请求。
 */
function normalizeParserId(raw: unknown): string {
  const value = String(raw ?? '').trim();
  if (!value) return RAGFLOW_REMOTE_DEFAULTS.parserId;
  if (!PARSER_ID_PATTERN.test(value)) {
    throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
      'RAGFLOW_PARSER_ID must match ^[A-Za-z0-9_-]{1,64}$ (builtin parser name, e.g. naive)',
      { field: 'RAGFLOW_PARSER_ID' });
  }
  return value;
}

function contentBytesOf(document: RagflowDocumentInput): Uint8Array | null {
  const content = document.content;
  if (typeof content === 'string') {
    if (!content.length) return null;
    return Buffer.from(content, 'utf8');
  }
  if (content instanceof Uint8Array && content.byteLength > 0) return content;
  return null;
}

function resolveApiKeySecret(spec: string, env: Record<string, string | undefined>): ResolvedSecret {
  const value = String(spec ?? '').trim();
  if (!value) {
    throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
      'RAGFLOW_API_KEY_SECRET is required for remote mode (SecretRef: file:<path> or env:<NAME>)', {
        field: 'RAGFLOW_API_KEY_SECRET',
      });
  }
  const ref = SECRET_REF_PATTERN.exec(value);
  if (!ref) {
    // 测试直给（无 scheme）。生产使用 file:/env:；该分支不记录值。
    return { apiKey: assertApiKey(value, 'literal'), baseUrl: null };
  }
  const scheme = ref[1];
  const target = ref[2].trim();
  if (!target) {
    throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
      `${scheme} SecretRef is missing its target`, { field: 'RAGFLOW_API_KEY_SECRET' });
  }
  if (scheme === 'env') {
    const raw = env[target];
    if (typeof raw !== 'string' || !raw.trim()) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
        `RAGFlow API key secret env:${target} is not set`, { field: 'RAGFLOW_API_KEY_SECRET' });
    }
    return { apiKey: assertApiKey(raw.trim(), 'env'), baseUrl: null };
  }
  const path = isAbsolute(target) ? target : resolvePath(process.cwd(), target);
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    // 不回显底层错误（可能含宿主路径细节），只报引用。
    throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
      `RAGFlow API key secret file:${target} cannot be read`, { field: 'RAGFLOW_API_KEY_SECRET' });
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
      `RAGFlow API key secret file:${target} is empty`, { field: 'RAGFLOW_API_KEY_SECRET' });
  }
  if (!trimmed.startsWith('{')) {
    return { apiKey: assertApiKey(trimmed, 'file'), baseUrl: null };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
      `RAGFlow API key secret file:${target} is not valid JSON (expected {"apiKey":"..."})`, {
        field: 'RAGFLOW_API_KEY_SECRET',
      });
  }
  const record = isPlainObject(parsed) ? parsed : {};
  const apiKey = assertApiKey(String(record.apiKey ?? record.api_key ?? '').trim(), 'file');
  const declaredBaseUrl = String(record.baseUrl ?? record.base_url ?? '').trim();
  return { apiKey, baseUrl: declaredBaseUrl || null };
}

function assertApiKey(value: string, source: 'env' | 'file' | 'literal'): string {
  const key = String(value ?? '').trim();
  if (key.length < MIN_SECRET_LENGTH || key.length > MAX_SECRET_LENGTH || /[\u0000-\u001f\u007f]/.test(key)) {
    throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
      `RAGFlow API key from ${source} is empty or malformed (value is never echoed)`, {
        field: 'RAGFLOW_API_KEY_SECRET', source,
      });
  }
  return key;
}

function validateBaseUrl(raw: string, field: string): string {
  const value = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(value) || value.length > MAX_BASE_URL_LENGTH) {
    throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
      `${field} must be an http(s) URL`, { field });
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
      `${field} is not a valid URL`, { field });
  }
  if (url.username || url.password) {
    throw new RagFlowError(RAGFLOW_ERROR_CODES.ADAPTER_NOT_CONFIGURED, 503,
      `${field} must not embed credentials (use RAGFLOW_API_KEY_SECRET)`, { field });
  }
  return value;
}

export class RemoteRagFlowAdapter implements RagflowAdapter {
  readonly mode = 'remote' as const;
  readonly providerRef: string;
  readonly baseUrl: string;
  readonly timeoutMs: number;
  readonly connectTimeoutMs: number;
  readonly indexPollTimeoutMs: number;
  readonly indexPollIntervalMs: number;
  readonly similarityThreshold: number;
  /** dataset 内置解析器（运行版 `parse_type=1` 必填），来自 `RAGFLOW_PARSER_ID`，默认 `naive`。 */
  readonly parserId: string;
  /** API Key：只存在于私有字段，不出现在日志/错误/details/证据。 */
  #apiKey: string;

  constructor(config: RemoteRagFlowConfig) {
    const secret = resolveApiKeySecret(
      String(config.apiKeySecret ?? config.secretRef ?? '').trim(),
      config.env ?? process.env,
    );
    this.#apiKey = secret.apiKey;
    const declaredBaseUrl = String(config.baseUrl ?? config.endpoint ?? '').trim();
    const fallbackBaseUrl = declaredBaseUrl || secret.baseUrl || DEFAULT_RAGFLOW_BASE_URL;
    this.baseUrl = validateBaseUrl(fallbackBaseUrl, 'RAGFLOW_BASE_URL');
    this.providerRef = String(config.providerRef ?? '').trim() || DEFAULT_RAGFLOW_PROVIDER_REF;
    this.timeoutMs = positiveNumber(config.timeoutMs, RAGFLOW_REMOTE_DEFAULTS.timeoutMs);
    this.connectTimeoutMs = positiveNumber(config.connectTimeoutMs, RAGFLOW_REMOTE_DEFAULTS.connectTimeoutMs);
    this.indexPollTimeoutMs = positiveNumber(config.indexPollTimeoutMs, RAGFLOW_REMOTE_DEFAULTS.indexPollTimeoutMs);
    this.indexPollIntervalMs = positiveNumber(config.indexPollIntervalMs, RAGFLOW_REMOTE_DEFAULTS.indexPollIntervalMs);
    const threshold = Number(config.similarityThreshold ?? RAGFLOW_REMOTE_DEFAULTS.similarityThreshold);
    this.similarityThreshold = Number.isFinite(threshold) ? clamp(threshold, 0, 1) : RAGFLOW_REMOTE_DEFAULTS.similarityThreshold;
    this.parserId = normalizeParserId(config.parserId);
  }

  // ==================== 六方法 ====================

  /**
   * P1-15 adopt：只读读取既有 dataset 元数据（不创建、不上传、不触发解析）。
   *
   * - `GET /api/v1/datasets?id=<id>`（RAGFlow v1.0 支持 id 过滤）；若上游忽略过滤，则按
   *   `page/page_size` 分页扫描并精确匹配 id（不会把同名其它 dataset 当成目标）；
   * - 不存在 → 404 `RAGFLOW_DATASET_NOT_FOUND`；
   * - 存在但无文档 → 409 `RAGFLOW_DATASET_EMPTY`（空数据集不可采纳，避免必然的 VERIFY_FAILED）；
   * - `engineIndexVersion` 由 dataset 文档集（id/名称/chunk_count/run）确定性派生 `ds-<12hex>`，
   *   与 `retrieve(scope='adopt')` 同一算法，供 verify / runtime resolve 校验 dataset 未漂移。
   */
  async getDataset(input: RagflowGetDatasetInput): Promise<RagflowDatasetMetadata> {
    const engineDatasetId = String(input.engineDatasetId ?? '').trim();
    if (!engineDatasetId) {
      throw this.failure(RAGFLOW_ERROR_CODES.ARGUMENT_INVALID, 422, 'getDataset requires engineDatasetId', {
        operation: 'getDataset', field: 'engineDatasetId',
      });
    }
    if (engineDatasetId.length > MAX_DATASET_ID_LENGTH || !DATASET_ID_PATTERN.test(engineDatasetId)) {
      throw this.failure(RAGFLOW_ERROR_CODES.ARGUMENT_INVALID, 422,
        'engineDatasetId must match ^[A-Za-z0-9_-]{1,128}$ (no path/query characters)', {
          operation: 'getDataset', field: 'engineDatasetId',
        });
    }
    const dataset = await this.findDatasetById(engineDatasetId);
    const documents = await this.listAllDocuments(engineDatasetId, 'getDataset');
    if (!documents.length) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.DATASET_EMPTY, 409,
        `RAGFlow dataset ${engineDatasetId} exists but has no document to adopt`, {
          operation: 'getDataset', engineDatasetId,
        });
    }
    const requestedSample = Number(input.sampleSize);
    const sampleSize = Number.isInteger(requestedSample) && requestedSample > 0
      ? clamp(requestedSample, 1, DOCUMENTS_PAGE_SIZE)
      : DEFAULT_DATASET_SAMPLE_SIZE;
    const documentsSample: RagflowDatasetDocumentSample[] = documents.slice(0, sampleSize).map((record) => {
      const decoded = decodeRagFlowDocumentName(record.name);
      return {
        engineDocumentId: record.id,
        name: record.name,
        chunkCount: positiveNumber(record.chunk_count, 0),
        runStatus: record.run === undefined || record.run === null ? null : String(record.run),
        managed: Boolean(decoded),
        documentId: decoded?.documentId ?? null,
        sourceId: decoded?.sourceId ?? null,
        sourceGeneration: decoded?.sourceGeneration ?? null,
      };
    });
    const embeddingModel = isPlainObject(dataset) && typeof dataset.embedding_model === 'string'
      ? dataset.embedding_model.trim() || null
      : null;
    return {
      engineDatasetId,
      name: isPlainObject(dataset) ? String(dataset.name ?? '').trim() : '',
      description: isPlainObject(dataset) && typeof dataset.description === 'string' && dataset.description.trim()
        ? this.sanitize(dataset.description)
        : null,
      documentCount: documents.length,
      chunkCount: documents.reduce((sum, record) => sum + positiveNumber(record.chunk_count, 0), 0),
      embeddingModel,
      engineIndexVersion: this.deriveAdoptIndexVersion(engineDatasetId, documents),
      documents: documentsSample,
      sampleSize: documentsSample.length,
    };
  }

  /**
   * P1-17：运行版 RAGFlow v1.0 createDataset body **精确对齐**（Manager 真机实测）。
   *
   * - 只发送 `{name, parse_type:1, parser_id, permission:'me'}`：多字段会被拒
   *   （`description`/`chunk_method` → `code 101 extra inputs are not permitted`）；
   * - `parse_type=1`（BuiltIn）缺 `parser_id` → `code 102 parser_id is required`，
   *   因此始终发送（默认 `naive`，可用 `RAGFLOW_PARSER_ID` 覆盖）；
   * - 溯源信息已全部编码在确定性 dataset 名中（tenant/asset/version/digest 后缀），
   *   不再依赖已被拒的 `description`；`embedding_model` 在运行版**未验证**，
   *   发包前不发送（用引擎/租户默认 embedding），待 Manager 探针确认后再作为可选字段。
   */
  async createDataset(input: RagflowCreateDatasetInput): Promise<RagflowDatasetHandle> {
    const name = ragFlowDatasetName(input);
    const existing = await this.findDatasetByName(name);
    if (existing) return { engineDatasetId: existing, engineIndexVersion: null };

    const body: Record<string, unknown> = {
      name,
      parse_type: 1,
      parser_id: this.parserId,
      permission: 'me',
    };
    const result = await this.requestJson('POST', '/api/v1/datasets', { operation: 'createDataset', body });
    const data = result.data;
    const candidate = Array.isArray(data) ? data[0] : data;
    const engineDatasetId = isPlainObject(candidate) ? String(candidate.id ?? '').trim() : '';
    if (!engineDatasetId) {
      throw this.failure(RAGFLOW_ERROR_CODES.RESPONSE_INVALID, 502,
        'RAGFlow createDataset response did not contain a dataset id', { operation: 'createDataset' });
    }
    return { engineDatasetId, engineIndexVersion: null };
  }

  async uploadDocument(input: RagflowUploadDocumentInput): Promise<RagflowUploadedDocument> {
    const document = input.document;
    const datasetPath = this.datasetPath(input.engineDatasetId);
    const content = contentBytesOf(document);
    if (!content) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.DOCUMENT_CONTENT_MISSING, 422,
        'remote RAGFlow upload requires document.content (P1-3 manifest lines carry digests only; '
        + 'no placeholder content is ever uploaded)', {
          method: 'uploadDocument',
          engineDatasetId: String(input.engineDatasetId ?? ''),
          documentId: String(document.documentId ?? ''),
        });
    }
    const fileName = encodeRagFlowDocumentName(document);
    const existing = await this.findDocumentByName(input.engineDatasetId, fileName);
    if (existing) {
      return {
        documentId: document.documentId,
        contentDigest: document.contentDigest,
        chunkCount: positiveNumber(existing.chunk_count, document.chunkCount),
      };
    }

    const bytes = content.byteOffset === 0 && content.byteLength === content.buffer.byteLength
      ? content.buffer as ArrayBuffer
      : (content.buffer as ArrayBuffer).slice(content.byteOffset, content.byteOffset + content.byteLength);
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: document.mimeType || 'application/octet-stream' }), fileName);
    const result = await this.requestJson('POST', `${datasetPath}/documents`, {
      operation: 'uploadDocument', form,
    });
    const list = Array.isArray(result.data) ? result.data : [result.data];
    const records = documentArray(list);
    const uploaded = records.find((record) => record.name === fileName) ?? records[0] ?? null;
    if (!uploaded) {
      throw this.failure(RAGFLOW_ERROR_CODES.RESPONSE_INVALID, 502,
        'RAGFlow uploadDocument response did not contain the uploaded document', {
          operation: 'uploadDocument', documentId: document.documentId,
        });
    }
    return {
      documentId: document.documentId,
      contentDigest: document.contentDigest,
      chunkCount: positiveNumber(uploaded.chunk_count, document.chunkCount),
    };
  }

  async startIndexBuild(input: RagflowStartIndexBuildInput): Promise<RagflowIndexBuildStarted> {
    const datasetPath = this.datasetPath(input.engineDatasetId);
    const manifest = new Map(input.documents.map((document) => [document.documentId, document]));
    if (!manifest.size) {
      throw this.failure(RAGFLOW_ERROR_CODES.ARGUMENT_INVALID, 422,
        'startIndexBuild requires at least one manifest document', { operation: 'startIndexBuild' });
    }

    let engineDocuments = await this.listAllDocuments(input.engineDatasetId, 'startIndexBuild');
    const engineByDocumentId = new Map<string, RagflowDocumentRecord>();
    for (const record of engineDocuments) {
      const decoded = decodeRagFlowDocumentName(record.name);
      if (decoded) engineByDocumentId.set(decoded.documentId, record);
    }
    const missing = [...manifest.keys()].filter((documentId) => !engineByDocumentId.has(documentId));
    if (missing.length) {
      throw this.failure(RAGFLOW_ERROR_CODES.INDEX_BUILD_FAILED, 409,
        `${missing.length} manifest document(s) are not present in the RAGFlow dataset`, {
          operation: 'startIndexBuild',
          engineDatasetId: String(input.engineDatasetId ?? ''),
          missingCount: missing.length,
          missingDocumentIds: missing.slice(0, 5),
        });
    }

    const engineDocumentIds = [...engineByDocumentId.entries()]
      .filter(([documentId]) => manifest.has(documentId))
      .map(([, record]) => record.id);
    await this.requestJson('POST', `${datasetPath}/chunks`, {
      operation: 'startIndexBuild',
      body: { document_ids: engineDocumentIds },
      allowRunning: true,
    });

    const deadline = Date.now() + this.indexPollTimeoutMs;
    for (;;) {
      engineDocuments = await this.listAllDocuments(input.engineDatasetId, 'startIndexBuild');
      const manifestRecords = engineDocuments.filter((record) => {
        const decoded = decodeRagFlowDocumentName(record.name);
        return Boolean(decoded && manifest.has(decoded.documentId));
      });
      const summary = summarizeDocuments(manifestRecords);
      if (summary.failed) {
        throw this.failure(RAGFLOW_ERROR_CODES.INDEX_BUILD_FAILED, 409,
          `RAGFlow indexing failed: ${summary.failureReason ?? 'engine reported FAIL/CANCEL'}`, {
            operation: 'startIndexBuild',
            engineDatasetId: String(input.engineDatasetId ?? ''),
            failedCount: summary.failed,
          });
      }
      if (summary.allDone) {
        return {
          engineIndexVersion: this.deriveEngineIndexVersion(input.engineDatasetId, engineDocuments),
          status: 'BUILT',
          documentCount: manifest.size,
          chunkCount: summary.chunkCount,
          builtAt: new Date().toISOString(),
        };
      }
      if (Date.now() >= deadline) {
        return {
          engineIndexVersion: this.deriveEngineIndexVersion(input.engineDatasetId, engineDocuments),
          status: 'BUILDING',
          documentCount: manifest.size,
          chunkCount: summary.chunkCount,
          builtAt: null,
        };
      }
      await sleep(this.indexPollIntervalMs);
    }
  }

  async pollStatus(input: RagflowPollStatusInput): Promise<RagflowPollStatusResult> {
    const engineDocuments = await this.listAllDocuments(input.engineDatasetId, 'pollStatus');
    if (!engineDocuments.length) {
      return { status: 'BUILDING', engineIndexVersion: input.engineIndexVersion ?? null, reason: null };
    }
    const summary = summarizeDocuments(engineDocuments);
    if (summary.failed) {
      return {
        status: 'FAILED',
        engineIndexVersion: null,
        reason: this.sanitize(summary.failureReason ?? 'RAGFlow reported a failed document'),
      };
    }
    if (summary.allDone) {
      return {
        status: 'BUILT',
        engineIndexVersion: this.deriveEngineIndexVersion(input.engineDatasetId, engineDocuments),
        reason: null,
      };
    }
    return {
      status: 'BUILDING',
      engineIndexVersion: input.engineIndexVersion
        ?? this.deriveEngineIndexVersion(input.engineDatasetId, engineDocuments),
      reason: null,
    };
  }

  async retrieve(input: RagflowRetrieveInput): Promise<RagflowRetrieveResult> {
    const query = String(input.query ?? '').trim();
    if (!query) {
      throw this.failure(RAGFLOW_ERROR_CODES.ARGUMENT_INVALID, 422, 'retrieve query must not be empty', {
        operation: 'retrieve',
      });
    }
    const adopt = input.scope === 'adopt';
    const engineDocuments = await this.listAllDocuments(input.engineDatasetId, 'retrieve');
    // build 与 adopt 使用不同的派生算法/前缀（idx- vs ds-）；同一 dataset 状态 → 同一版本。
    const engineIndexVersion = adopt
      ? this.deriveAdoptIndexVersion(input.engineDatasetId, engineDocuments)
      : this.deriveEngineIndexVersion(input.engineDatasetId, engineDocuments);
    const filter = Array.isArray(input.filterDocumentIds) && input.filterDocumentIds.length
      ? new Set(input.filterDocumentIds.map((value) => String(value)))
      : null;
    // adopt：既有 dataset 没有 EAAGP 逐文档 aclRef，授权由 Version 级 PDP 承担，adapter 不做逐文档过滤。
    const aclRefs = adopt ? null : (Array.isArray(input.aclRefs) ? new Set(input.aclRefs) : null);

    const candidates: Array<{ record: RagflowDocumentRecord; decoded: DecodedDocumentName | null }> = [];
    for (const record of engineDocuments) {
      const decoded = decodeRagFlowDocumentName(record.name);
      if (!adopt && !decoded) continue; // build 模式：非 EAAGP 编码文档不进入检索（dataset 专属一个 Version）。
      // 过滤值可以是引擎 document id、引擎文件名或（build 模式）EAAGP documentId。
      if (filter && !filter.has(record.id) && !filter.has(record.name)
        && !(decoded && filter.has(decoded.documentId))) continue;
      candidates.push({ record, decoded });
    }
    const allowed = adopt
      ? candidates
      : candidates.filter(({ decoded }) => !aclRefs || (decoded !== null && aclRefs.has(decoded.aclRef)));
    const deniedCount = adopt
      ? 0
      : candidates
        .filter(({ decoded }) => aclRefs !== null && !(decoded && aclRefs.has(decoded.aclRef)))
        .reduce((sum, { record }) => sum + positiveNumber(record.chunk_count, 0), 0);
    if (!adopt && aclRefs && candidates.length > 0 && allowed.length === 0) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.PROVIDER_DENIED, 403,
        'RAGFlow denied every candidate document for the caller aclRefs', {
          operation: 'retrieve',
          engineDatasetId: String(input.engineDatasetId ?? ''),
          deniedDocuments: candidates.length,
          deniedChunks: deniedCount,
        });
    }
    if (!allowed.length) {
      return { items: [], deniedCount, engineIndexVersion };
    }

    const topK = Number.isInteger(input.topK) && Number(input.topK) > 0
      ? clamp(Number(input.topK), 1, MAX_RETRIEVE_TOP_K)
      : 5;
    const body: Record<string, unknown> = {
      question: query,
      dataset_ids: [String(input.engineDatasetId).trim()],
      page: 1,
      page_size: topK,
      similarity_threshold: this.similarityThreshold,
      ...(aclRefs || filter ? { document_ids: allowed.map(({ record }) => record.id) } : {}),
    };
    const result = await this.requestJson('POST', '/api/v1/retrieval', { operation: 'retrieve', body });
    const data = isPlainObject(result.data) ? result.data : {};
    const chunks = Array.isArray(data.chunks) ? data.chunks : [];
    const allowedById = new Map(allowed.map(({ record, decoded }) => [record.id, { record, decoded }]));
    const allowedByName = new Map(allowed.map(({ record, decoded }) => [record.name, { record, decoded }]));
    const allowedByDocumentId = new Map<string, { record: RagflowDocumentRecord; decoded: DecodedDocumentName }>();
    for (const candidate of allowed) {
      if (candidate.decoded) allowedByDocumentId.set(candidate.decoded.documentId, {
        record: candidate.record, decoded: candidate.decoded,
      });
    }

    const items: RagflowRetrieveItem[] = [];
    const seen = new Set<string>();
    for (const raw of chunks) {
      if (!isPlainObject(raw)) continue;
      const chunkId = String(raw.id ?? '').trim();
      const text = typeof raw.content === 'string' ? raw.content : '';
      if (!chunkId || !text || seen.has(chunkId)) continue;
      const documentKey = String(raw.document_id ?? '').trim();
      const keyword = String(raw.document_keyword ?? '').trim();
      // 优先 document_id（RAGFlow 稳定回显）；否则按 document_keyword（文件名）匹配已授权文档。
      const matched = allowedById.get(documentKey)
        ?? allowedByName.get(keyword)
        ?? (() => {
          if (adopt) return undefined;
          const decoded = decodeRagFlowDocumentName(keyword);
          return decoded ? allowedByDocumentId.get(decoded.documentId) : undefined;
        })();
      if (!matched) continue;
      const { record, decoded } = matched;
      // 防御性二次过滤：引擎回显的 document_id/文件名必须仍在本次允许集合内。
      if (filter && !filter.has(record.id) && !filter.has(record.name)
        && !(decoded && filter.has(decoded.documentId))) continue;
      if (aclRefs && (!decoded || !aclRefs.has(decoded.aclRef))) continue;
      const rawScore = Number(raw.similarity ?? raw.score ?? 0);
      seen.add(chunkId);
      items.push({
        chunkId,
        documentId: decoded?.documentId ?? record.id,
        sourceId: decoded?.sourceId ?? (record.name || record.id),
        sourceGeneration: decoded?.sourceGeneration ?? engineIndexVersion,
        contentDigest: sha256TextDigest(text),
        score: Number.isFinite(rawScore) ? clamp(rawScore, 0, 1) : 0,
        text,
        documentName: record.name,
        managed: Boolean(decoded),
      });
    }
    items.sort((left, right) => (right.score - left.score)
      || (left.chunkId < right.chunkId ? -1 : left.chunkId > right.chunkId ? 1 : 0));
    return {
      items: items.slice(0, topK),
      deniedCount,
      engineIndexVersion,
    };
  }

  // ==================== HTTP ====================

  private datasetPath(engineDatasetId: unknown): string {
    const id = String(engineDatasetId ?? '').trim();
    if (!id) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.ARGUMENT_INVALID, 422, 'engineDatasetId is required', {
        field: 'engineDatasetId',
      });
    }
    return `/api/v1/datasets/${encodeURIComponent(id)}`;
  }

  private rawUrl(path: string, query?: Record<string, string | undefined>): string {
    const url = new URL(`${this.baseUrl}${path}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined && value !== '') url.searchParams.set(key, value);
    }
    return url.toString();
  }

  private datasetList(data: unknown): Array<Record<string, unknown>> {
    const list = Array.isArray(data)
      ? data
      : isPlainObject(data) && Array.isArray(data.datasets)
        ? data.datasets
        : isPlainObject(data) && Array.isArray(data.items)
          ? data.items
          : [];
    return list.filter(isPlainObject);
  }

  /**
   * 按 id 精确读取 dataset 元数据。先带 `id` 过滤查询（RAGFlow v1.0 支持），
   * 若上游忽略过滤参数则分页扫描；绝不把“列表里的第一个”当作目标。
   */
  private async findDatasetById(engineDatasetId: string): Promise<Record<string, unknown>> {
    const direct = await this.requestJson('GET', '/api/v1/datasets', {
      operation: 'getDataset',
      query: { id: engineDatasetId, page: '1', page_size: String(DOCUMENTS_PAGE_SIZE) },
    });
    const directMatch = this.datasetList(direct.data)
      .find((item) => String(item.id ?? '').trim() === engineDatasetId);
    if (directMatch) return directMatch;

    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const result = await this.requestJson('GET', '/api/v1/datasets', {
        operation: 'getDataset',
        query: { page: String(page), page_size: String(DOCUMENTS_PAGE_SIZE) },
      });
      const list = this.datasetList(result.data);
      const match = list.find((item) => String(item.id ?? '').trim() === engineDatasetId);
      if (match) return match;
      if (list.length < DOCUMENTS_PAGE_SIZE) break;
    }
    throw new RagFlowError(RAGFLOW_ERROR_CODES.DATASET_NOT_FOUND, 404,
      `RAGFlow dataset ${engineDatasetId} was not found`, {
        operation: 'getDataset', engineDatasetId,
      });
  }

  private async findDatasetByName(name: string): Promise<string | null> {
    const result = await this.requestJson('GET', '/api/v1/datasets', {
      operation: 'createDataset',
      query: { name, page: '1', page_size: '100' },
    });
    const data = result.data;
    const list = Array.isArray(data)
      ? data
      : isPlainObject(data) && Array.isArray(data.datasets)
        ? data.datasets
        : isPlainObject(data) && Array.isArray(data.items)
          ? data.items
          : [];
    for (const item of list) {
      if (!isPlainObject(item)) continue;
      if (String(item.name ?? '').trim() !== name) continue;
      const id = String(item.id ?? '').trim();
      if (id) return id;
    }
    return null;
  }

  private async findDocumentByName(engineDatasetId: string, name: string): Promise<RagflowDocumentRecord | null> {
    const result = await this.requestJson('GET', `${this.datasetPath(engineDatasetId)}/documents`, {
      operation: 'uploadDocument',
      query: { page: '1', page_size: String(DOCUMENTS_PAGE_SIZE), name },
    });
    const records = documentArray(result.data);
    return records.find((record) => record.name === name) ?? null;
  }

  private async listAllDocuments(engineDatasetId: string, operation: string): Promise<RagflowDocumentRecord[]> {
    const path = `${this.datasetPath(engineDatasetId)}/documents`;
    const documents: RagflowDocumentRecord[] = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const result = await this.requestJson('GET', path, {
        operation,
        query: {
          page: String(page),
          page_size: String(DOCUMENTS_PAGE_SIZE),
          orderby: 'create_time',
          desc: 'true',
        },
      });
      const pageDocuments = documentArray(result.data);
      documents.push(...pageDocuments);
      if (pageDocuments.length < DOCUMENTS_PAGE_SIZE) break;
      const total = isPlainObject(result.data) ? Number(result.data.total ?? 0) : 0;
      if (Number.isFinite(total) && total > 0 && documents.length >= total) break;
    }
    return documents;
  }

  private deriveEngineIndexVersion(engineDatasetId: string, documents: RagflowDocumentRecord[]): string {
    const digest = digestContent({
      providerRef: this.providerRef,
      engineDatasetId: String(engineDatasetId ?? '').trim(),
      documents: documents
        .map((record) => ({
          id: record.id,
          documentId: decodeRagFlowDocumentName(record.name)?.documentId ?? null,
          chunkCount: positiveNumber(record.chunk_count, 0),
          run: runStatusOf(record),
        }))
        .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)),
    });
    return `idx-${digest.slice('sha256:'.length, 'sha256:'.length + 12)}`;
  }

  /**
   * P1-15 adopt：engineIndexVersion 由既有 dataset 的文档集（引擎 id/文件名/chunk_count/run）派生。
   * 使用 `ds-` 前缀与 build 模式的 `idx-` 区分；同一 dataset 状态 → 同一版本，
   * 文档增删/重解析/改名 → 版本变化（verify 与 runtime resolve 会拒绝漂移）。
   */
  private deriveAdoptIndexVersion(engineDatasetId: string, documents: RagflowDocumentRecord[]): string {
    const digest = digestContent({
      scope: 'adopt',
      providerRef: this.providerRef,
      engineDatasetId: String(engineDatasetId ?? '').trim(),
      documents: documents
        .map((record) => ({
          id: record.id,
          name: record.name,
          chunkCount: positiveNumber(record.chunk_count, 0),
          run: runStatusOf(record),
        }))
        .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)),
    });
    return `ds-${digest.slice('sha256:'.length, 'sha256:'.length + 12)}`;
  }

  private async requestJson(
    method: 'GET' | 'POST',
    path: string,
    options: {
      operation: string;
      query?: Record<string, string | undefined>;
      body?: unknown;
      form?: FormData;
      allowRunning?: boolean;
    },
  ): Promise<{ data: unknown; pending: boolean }> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      authorization: `Bearer ${this.#apiKey}`,
    };
    let body: BodyInit | undefined;
    if (options.form) {
      body = options.form;
    } else if (options.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(options.body);
    }

    const url = this.rawUrl(path, options.query);
    const controller = new AbortController();
    let timeoutPhase: 'connect' | 'request' | null = null;
    const connectTimer = setTimeout(() => {
      timeoutPhase = 'connect';
      controller.abort();
    }, Math.max(1, this.connectTimeoutMs));
    const totalTimer = setTimeout(() => {
      timeoutPhase = timeoutPhase ?? 'request';
      controller.abort();
    }, Math.max(1, this.timeoutMs));

    try {
      let response: Response;
      try {
        response = await fetch(url, { method, headers, body, signal: controller.signal });
      } catch (error) {
        if (controller.signal.aborted) {
          throw this.timeoutFailure(options.operation, timeoutPhase ?? 'connect');
        }
        throw this.failure(RAGFLOW_ERROR_CODES.PROVIDER_UNAVAILABLE, 503,
          `RAGFlow ${options.operation} is unreachable`, { operation: options.operation });
      }
      clearTimeout(connectTimer);

      let text: string;
      try {
        text = await response.text();
      } catch {
        if (controller.signal.aborted) throw this.timeoutFailure(options.operation, 'request');
        throw this.failure(RAGFLOW_ERROR_CODES.PROVIDER_UNAVAILABLE, 503,
          `RAGFlow ${options.operation} response could not be read`, { operation: options.operation });
      }
      return this.handleResponse(response, text, options);
    } finally {
      clearTimeout(connectTimer);
      clearTimeout(totalTimer);
    }
  }

  private timeoutFailure(operation: string, phase: 'connect' | 'request'): RagFlowError {
    const limit = phase === 'connect' ? this.connectTimeoutMs : this.timeoutMs;
    return new RagFlowError(RAGFLOW_ERROR_CODES.PROVIDER_TIMEOUT, 504,
      `RAGFlow ${operation} timed out (${phase} timeout ${limit}ms)`, { operation, phase, timeoutMs: limit });
  }

  private handleResponse(
    response: Response,
    text: string,
    options: { operation: string; allowRunning?: boolean },
  ): { data: unknown; pending: boolean } {
    const status = response.status;
    if (status === 401) {
      throw this.failure(RAGFLOW_ERROR_CODES.AUTHENTICATION_FAILED, 503,
        'RAGFlow rejected the API credential (HTTP 401)', {
          operation: options.operation, upstreamStatus: status,
        });
    }
    if (status === 403) {
      throw this.failure(RAGFLOW_ERROR_CODES.PROVIDER_DENIED, 403,
        'RAGFlow denied the request (HTTP 403)', { operation: options.operation, upstreamStatus: status });
    }
    if (status === 404) {
      throw this.failure(RAGFLOW_ERROR_CODES.DATASET_NOT_FOUND, 404,
        'RAGFlow resource was not found (HTTP 404)', { operation: options.operation, upstreamStatus: status });
    }
    if (status === 429) {
      const retryAfterMs = retryAfterMsOf(response.headers.get('retry-after'));
      throw this.failure(RAGFLOW_ERROR_CODES.PROVIDER_RATE_LIMITED, 429,
        'RAGFlow rate limit was exceeded (HTTP 429)', {
          operation: options.operation,
          upstreamStatus: status,
          ...(retryAfterMs === null ? {} : { retryAfterMs }),
        });
    }
    if (status >= 500) {
      throw this.failure(RAGFLOW_ERROR_CODES.PROVIDER_UNAVAILABLE, 503,
        `RAGFlow upstream failure (HTTP ${status})`, { operation: options.operation, upstreamStatus: status });
    }
    if (status < 200 || status >= 300) {
      throw this.failure(RAGFLOW_ERROR_CODES.ARGUMENT_INVALID, 422,
        `RAGFlow rejected the request (HTTP ${status})`, { operation: options.operation, upstreamStatus: status });
    }
    if (!text.trim()) {
      throw this.failure(RAGFLOW_ERROR_CODES.RESPONSE_INVALID, 502,
        'RAGFlow returned an empty response body', { operation: options.operation, upstreamStatus: status });
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw this.failure(RAGFLOW_ERROR_CODES.RESPONSE_INVALID, 502,
        'RAGFlow response was not valid JSON', { operation: options.operation, upstreamStatus: status });
    }
    if (!isPlainObject(parsed)) {
      throw this.failure(RAGFLOW_ERROR_CODES.RESPONSE_INVALID, 502,
        'RAGFlow response was not a JSON object', { operation: options.operation, upstreamStatus: status });
    }
    const code = typeof parsed.code === 'number' ? parsed.code : 0;
    if (code === 0) return { data: parsed.data ?? null, pending: false };
    const upstreamMessage = this.sanitize(String(parsed.message ?? ''));
    if (code === 106 && options.allowRunning) {
      return { data: parsed.data ?? null, pending: true };
    }
    throw this.businessFailure(code, upstreamMessage, options.operation);
  }

  private businessFailure(code: number, upstreamMessage: string, operation: string): RagFlowError {
    const details = { operation, upstreamCode: code, ...(upstreamMessage ? { upstreamMessage } : {}) };
    if (code === 401 || code === 109) {
      return new RagFlowError(RAGFLOW_ERROR_CODES.AUTHENTICATION_FAILED, 503,
        'RAGFlow rejected the API credential (business code 401/109)', details);
    }
    if (code === 403 || code === 108) {
      return new RagFlowError(RAGFLOW_ERROR_CODES.PROVIDER_DENIED, 403,
        'RAGFlow denied the request (business code 403/108)', details);
    }
    if (code === 404) {
      return new RagFlowError(RAGFLOW_ERROR_CODES.DATASET_NOT_FOUND, 404,
        'RAGFlow resource was not found (business code 404)', details);
    }
    if (code === 429) {
      return new RagFlowError(RAGFLOW_ERROR_CODES.PROVIDER_RATE_LIMITED, 429,
        'RAGFlow rate limit was exceeded (business code 429)', details);
    }
    if (code === 100 || code === 500 || code === 105 || code === 106) {
      return new RagFlowError(RAGFLOW_ERROR_CODES.PROVIDER_UNAVAILABLE, 503,
        `RAGFlow reported an upstream failure (business code ${code})`, details);
    }
    return new RagFlowError(RAGFLOW_ERROR_CODES.ARGUMENT_INVALID, 422,
      `RAGFlow rejected the request (business code ${code})`, details);
  }

  private failure(code: string, status: number, message: string, details: Record<string, unknown>): RagFlowError {
    return new RagFlowError(code, status, this.sanitize(message), details);
  }

  /** 上游文本二次脱敏：去掉控制字符、截断、并替换任何出现的 API Key（防御性，正常上游不回显）。 */
  private sanitize(value: string): string {
    const cleaned = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    const clipped = cleaned.slice(0, MAX_UPSTREAM_MESSAGE_LENGTH);
    if (this.#apiKey && this.#apiKey.length >= MIN_SECRET_LENGTH) {
      return clipped.split(this.#apiKey).join('[REDACTED]');
    }
    return clipped;
  }
}
