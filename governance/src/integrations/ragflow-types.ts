/**
 * EAAGP-PHASE2-P1 / P1-3：RAGFlow Adapter 契约（外部检索引擎边界）。
 *
 * 依据：docs/contracts/phase2-p1-knowledge-model.md §5/§6.2/§6.3、§9（KNOWLEDGE_PROVIDER_* 错误码）；
 *       docs/ops/p1-knowledge-ragflow-runbook.md（mock → real 切换、凭证 SecretRef、数据负责人）。
 *
 * 边界：
 *   - Adapter 只负责「引擎侧 dataset/document/index/retrieve」；EAAGP 的版本权威永远在
 *     asset_version.content_digest，引擎返回的 dataset/indexVersion **不是** EAAGP 版本；
 *   - RemoteRagFlowAdapter 已按 RAGFlow v1.0 HTTP API 实现（P1-13），fake HTTP server 契约测试通过；
 *     真实 RAGFlow 读联调由 Manager 部署后执行，真实写（createDataset/upload/parse）仍 **NOT RUN**；
 *   - 凭证只接受 SecretRef（`RAGFLOW_API_KEY_SECRET`，支持 `file:/run/secrets/ragflow.json` / `env:<NAME>`），
 *     禁止把明文 API Key 写进资产/版本/日志/错误/审计。
 */

export const DEFAULT_RAGFLOW_PROVIDER_REF = 'ragflow-provider@1.0.0';
export const RAGFLOW_ADAPTER_MODES = Object.freeze(['mock', 'ragflow', 'remote'] as const);
export type RagFlowAdapterMode = 'mock' | 'remote';

export const RAGFLOW_ERROR_CODES = Object.freeze({
  ADAPTER_NOT_CONFIGURED: 'RAGFLOW_ADAPTER_NOT_CONFIGURED',
  ADAPTER_MODE_INVALID: 'RAGFLOW_ADAPTER_MODE_INVALID',
  /** 历史占位错误（P1-3 remote 骨架）。remote 已实现，保留常量仅为兼容外部引用，不再抛出。 */
  REMOTE_NOT_IMPLEMENTED: 'RAGFLOW_REMOTE_NOT_IMPLEMENTED',
  /** 401/109：API Key 无效、过期或缺失（部署/凭证问题；不是调用方 ACL 拒绝）。 */
  AUTHENTICATION_FAILED: 'RAGFLOW_AUTHENTICATION_FAILED',
  /** 403/108：引擎拒绝（dataset 权限/ACL）。 */
  PROVIDER_DENIED: 'RAGFLOW_PROVIDER_DENIED',
  /** 429：上游限流（fail-closed，不自动重试）。 */
  PROVIDER_RATE_LIMITED: 'RAGFLOW_PROVIDER_RATE_LIMITED',
  /** 连接/整体超时（504）。 */
  PROVIDER_TIMEOUT: 'RAGFLOW_PROVIDER_TIMEOUT',
  /** 5xx / 网络不可达 / 业务码 100/500（503）。 */
  PROVIDER_UNAVAILABLE: 'RAGFLOW_PROVIDER_UNAVAILABLE',
  /** 404：dataset/document 在引擎侧不存在。 */
  DATASET_NOT_FOUND: 'RAGFLOW_DATASET_NOT_FOUND',
  /** 索引/解析失败（引擎报告 FAIL/CANCEL 或构建前置条件不满足）。 */
  INDEX_BUILD_FAILED: 'RAGFLOW_INDEX_BUILD_FAILED',
  /** 400/101/102 等参数类错误（不含密钥）。 */
  ARGUMENT_INVALID: 'RAGFLOW_ARGUMENT_INVALID',
  /** 引擎响应不是合法 JSON 或缺少必需字段（502）。 */
  RESPONSE_INVALID: 'RAGFLOW_RESPONSE_INVALID',
  /** remote 上传缺少文档正文（P1-3 接口只携带元数据；不得用占位内容冒充真实文档）。 */
  DOCUMENT_CONTENT_MISSING: 'RAGFLOW_DOCUMENT_CONTENT_MISSING',
} as const);

export class RagFlowError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: string, status: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'RagFlowError';
    this.code = code;
    this.status = status;
    if (details) this.details = details;
  }
}

export interface RagflowEngineConfig {
  engine: string;
  engineVersion?: string;
  embeddingModelRef: string;
  indexParams: Record<string, unknown>;
  similarityMetric: string;
  chunkTableSchemaVersion: string;
}

export interface RagflowDocumentInput {
  documentId: string;
  sourceId: string;
  sourceGeneration: string;
  mimeType: string;
  contentDigest: string;
  chunkingDigest: string;
  chunkCount: number;
  aclRef: string;
  /**
   * P1-13 remote 扩展（可选）：上传到引擎的文档正文（UTF-8 文本或原始字节）。
   *
   * P1-3 的 manifest 行只携带元数据/digest，**不含正文**；remote 模式缺少正文时
   * fail-closed（`RAGFLOW_DOCUMENT_CONTENT_MISSING`），绝不用占位内容冒充真实文档。
   * mock 模式忽略该字段。
   */
  content?: string | Uint8Array;
  /** P1-13 remote 扩展（可选）：文件名提示，仅用于取扩展名；引擎侧文件名由 adapter 编码。 */
  fileName?: string;
}

export interface RagflowCreateDatasetInput {
  tenantId: string;
  assetId: string;
  assetVersionId: string;
  contentDigest: string;
  buildSpecDigest: string;
  engineConfig: RagflowEngineConfig;
}

export interface RagflowDatasetHandle {
  engineDatasetId: string;
  engineIndexVersion: string | null;
}

export interface RagflowUploadDocumentInput {
  engineDatasetId: string;
  document: RagflowDocumentInput;
}

export interface RagflowUploadedDocument {
  documentId: string;
  contentDigest: string;
  chunkCount: number;
}

export interface RagflowStartIndexBuildInput {
  engineDatasetId: string;
  assetVersionId: string;
  buildSpecDigest: string;
  documents: RagflowDocumentInput[];
  chunking: Record<string, unknown>;
}

export interface RagflowIndexBuildStarted {
  engineIndexVersion: string;
  status: 'BUILT' | 'BUILDING';
  documentCount: number;
  chunkCount: number;
  builtAt: string | null;
}

export interface RagflowPollStatusInput {
  engineDatasetId: string;
  engineIndexVersion: string | null;
}

export interface RagflowPollStatusResult {
  status: 'BUILDING' | 'BUILT' | 'FAILED';
  engineIndexVersion: string | null;
  reason: string | null;
}

export interface RagflowRetrieveInput {
  tenantId: string;
  assetVersionId: string;
  indexBuildId: string;
  engineDatasetId: string;
  engineIndexVersion: string | null;
  query: string;
  topK?: number;
  /** 调用方持有的 ACL 引用（来自 Version 的 aclRef；空数组表示无任何 ACL 授权 → 拒绝）。 */
  aclRefs?: string[];
  /** 可选文档过滤（manifest documentId）。 */
  filterDocumentIds?: string[];
}

export interface RagflowRetrieveItem {
  chunkId: string;
  documentId: string;
  sourceId: string;
  sourceGeneration: string;
  contentDigest: string;
  score: number;
  text: string;
}

export interface RagflowRetrieveResult {
  items: RagflowRetrieveItem[];
  deniedCount: number;
  engineIndexVersion: string | null;
}

/** 引擎边界接口：createDataset / uploadDocument / startIndexBuild / pollStatus / retrieve。 */
export interface RagflowAdapter {
  readonly providerRef: string;
  readonly mode: RagFlowAdapterMode;
  createDataset(input: RagflowCreateDatasetInput): Promise<RagflowDatasetHandle>;
  uploadDocument(input: RagflowUploadDocumentInput): Promise<RagflowUploadedDocument>;
  startIndexBuild(input: RagflowStartIndexBuildInput): Promise<RagflowIndexBuildStarted>;
  pollStatus(input: RagflowPollStatusInput): Promise<RagflowPollStatusResult>;
  retrieve(input: RagflowRetrieveInput): Promise<RagflowRetrieveResult>;
}
