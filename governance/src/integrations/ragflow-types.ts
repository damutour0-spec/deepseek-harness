/**
 * EAAGP-PHASE2-P1 / P1-3：RAGFlow Adapter 契约（外部检索引擎边界）。
 *
 * 依据：docs/contracts/phase2-p1-knowledge-model.md §5/§6.2/§6.3、§9（KNOWLEDGE_PROVIDER_* 错误码）；
 *       docs/ops/p1-knowledge-ragflow-runbook.md（mock → real 切换、凭证 SecretRef、数据负责人）。
 *
 * 边界：
 *   - Adapter 只负责「引擎侧 dataset/document/index/retrieve」；EAAGP 的版本权威永远在
 *     asset_version.content_digest，引擎返回的 dataset/indexVersion **不是** EAAGP 版本；
 *   - 真实 RAGFlow 实现目前只预留接口（RemoteRagFlowAdapter，fail-closed，不发网络请求）；
 *     P1-3 验收只使用确定性 mock fixture，真实 RAGFlow NOT RUN（待 O-02）；
 *   - 凭证只接受 SecretRef（`RAGFLOW_API_KEY_SECRET_REF`），禁止把明文 API Key 写进资产/版本/日志。
 */

export const DEFAULT_RAGFLOW_PROVIDER_REF = 'ragflow-provider@1.0.0';
export const RAGFLOW_ADAPTER_MODES = Object.freeze(['mock', 'ragflow', 'remote'] as const);
export type RagFlowAdapterMode = 'mock' | 'remote';

export const RAGFLOW_ERROR_CODES = Object.freeze({
  ADAPTER_NOT_CONFIGURED: 'RAGFLOW_ADAPTER_NOT_CONFIGURED',
  ADAPTER_MODE_INVALID: 'RAGFLOW_ADAPTER_MODE_INVALID',
  REMOTE_NOT_IMPLEMENTED: 'RAGFLOW_REMOTE_NOT_IMPLEMENTED',
  PROVIDER_UNAVAILABLE: 'RAGFLOW_PROVIDER_UNAVAILABLE',
  PROVIDER_DENIED: 'RAGFLOW_PROVIDER_DENIED',
  DATASET_NOT_FOUND: 'RAGFLOW_DATASET_NOT_FOUND',
  INDEX_BUILD_FAILED: 'RAGFLOW_INDEX_BUILD_FAILED',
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
