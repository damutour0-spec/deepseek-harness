/**
 * EAAGP-PHASE2-P1 / P1-3：RAGFlow Adapter 的确定性 mock fixture。
 *
 * 用途：在 O-02（真实 RAGFlow 部署/数据负责人）未就绪前，跑通
 *   createDataset → uploadDocument → startIndexBuild → pollStatus → retrieve 全链，
 * 并为 Index Build 验证探针提供**可重复**的命中/未命中/ACL 拒绝。
 *
 * 真实性边界：
 *   - 不是真实 RAGFlow 验收；dataset/indexVersion 是确定性 fixture（由 buildSpecDigest 派生），
 *     不连接任何网络，不读写真实知识正文；
 *   - chunk 文本是合成的 `[mock-fixture] ...` 占位，只用于验证「来源+版本+digest」证据链形状，
 *     不得当作真实检索质量/内容证据；
 *   - ACL 判定按 manifest 行的 aclRef 与调用方 aclRefs 集合做模拟，真实 RAGFlow ACL 语义由 P1-5/O-02 验收。
 */
import { digestContent } from '../compiler.js';
import {
  DEFAULT_RAGFLOW_PROVIDER_REF,
  RagFlowError,
  RAGFLOW_ERROR_CODES,
  type RagflowAdapter,
  type RagflowCreateDatasetInput,
  type RagflowDatasetHandle,
  type RagflowDocumentInput,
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

interface MockDatasetState {
  engineDatasetId: string;
  tenantId: string;
  assetId: string;
  assetVersionId: string;
  contentDigest: string;
  buildSpecDigest: string;
  documents: RagflowDocumentInput[];
  engineIndexVersion: string | null;
  status: 'BUILDING' | 'BUILT' | 'FAILED';
}

export interface MockRagFlowAdapterOptions {
  providerRef?: string;
  /** 故障注入（仅供服务层失败路径单测；API 默认不启用）。 */
  failCreateDataset?: boolean;
  failIndexBuild?: boolean;
}

const shortHash = (payload: unknown): string => digestContent(payload).slice('sha256:'.length, 'sha256:'.length + 12);

const FIXTURE_PREFIX = '[mock-fixture]';

function fixtureChunkText(document: RagflowDocumentInput, chunkIndex: number): string {
  return `${FIXTURE_PREFIX} ${document.documentId} ${document.sourceId} ${document.sourceGeneration} chunk ${chunkIndex}`;
}

/**
 * 确定性 mock：同 buildSpec + 同文档集 → 同 datasetId / indexVersion / chunk 顺序 / score。
 * 查询按空白切分 token，token 需出现在 fixture 文本中才算命中（大小写不敏感）。
 */
export class MockRagFlowAdapter implements RagflowAdapter {
  readonly mode = 'mock' as const;
  readonly providerRef: string;
  readonly calls = { createDataset: 0, uploadDocument: 0, startIndexBuild: 0, pollStatus: 0, retrieve: 0 };
  private readonly datasets = new Map<string, MockDatasetState>();
  private readonly failCreateDataset: boolean;
  private readonly failIndexBuild: boolean;

  constructor(options: MockRagFlowAdapterOptions = {}) {
    this.providerRef = options.providerRef ?? DEFAULT_RAGFLOW_PROVIDER_REF;
    this.failCreateDataset = options.failCreateDataset === true;
    this.failIndexBuild = options.failIndexBuild === true;
  }

  async createDataset(input: RagflowCreateDatasetInput): Promise<RagflowDatasetHandle> {
    this.calls.createDataset += 1;
    if (this.failCreateDataset) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.INDEX_BUILD_FAILED, 503, 'mock: createDataset failed by fixture', {
        assetVersionId: input.assetVersionId,
      });
    }
    const engineDatasetId = `ds-${shortHash({ providerRef: this.providerRef, buildSpecDigest: input.buildSpecDigest })}`;
    this.datasets.set(engineDatasetId, {
      engineDatasetId,
      tenantId: input.tenantId,
      assetId: input.assetId,
      assetVersionId: input.assetVersionId,
      contentDigest: input.contentDigest,
      buildSpecDigest: input.buildSpecDigest,
      documents: [],
      engineIndexVersion: null,
      status: 'BUILDING',
    });
    return { engineDatasetId, engineIndexVersion: null };
  }

  async uploadDocument(input: RagflowUploadDocumentInput): Promise<RagflowUploadedDocument> {
    this.calls.uploadDocument += 1;
    const state = this.requireDataset(input.engineDatasetId);
    const duplicate = state.documents.find((doc) => doc.documentId === input.document.documentId);
    if (duplicate) {
      if (duplicate.contentDigest !== input.document.contentDigest) {
        throw new RagFlowError(RAGFLOW_ERROR_CODES.INDEX_BUILD_FAILED, 409,
          `mock: document ${input.document.documentId} already uploaded with a different contentDigest`, {
            documentId: input.document.documentId,
          });
      }
      return {
        documentId: duplicate.documentId,
        contentDigest: duplicate.contentDigest,
        chunkCount: duplicate.chunkCount,
      };
    }
    state.documents.push({ ...input.document });
    return {
      documentId: input.document.documentId,
      contentDigest: input.document.contentDigest,
      chunkCount: input.document.chunkCount,
    };
  }

  async startIndexBuild(input: RagflowStartIndexBuildInput): Promise<RagflowIndexBuildStarted> {
    this.calls.startIndexBuild += 1;
    const state = this.requireDataset(input.engineDatasetId);
    if (input.assetVersionId !== state.assetVersionId) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.PROVIDER_UNAVAILABLE, 409,
        'mock: dataset is bound to a different asset version', {
          expected: state.assetVersionId, requested: input.assetVersionId,
        });
    }
    if (this.failIndexBuild) {
      state.status = 'FAILED';
      throw new RagFlowError(RAGFLOW_ERROR_CODES.INDEX_BUILD_FAILED, 503, 'mock: startIndexBuild failed by fixture');
    }
    const documentCount = state.documents.length;
    const chunkCount = state.documents.reduce((sum, doc) => sum + doc.chunkCount, 0);
    const engineIndexVersion = `idx-${shortHash({
      buildSpecDigest: state.buildSpecDigest,
      documents: state.documents.map((doc) => ({ documentId: doc.documentId, contentDigest: doc.contentDigest })),
      chunking: input.chunking,
    })}`;
    state.engineIndexVersion = engineIndexVersion;
    state.status = 'BUILT';
    return {
      engineIndexVersion,
      status: 'BUILT',
      documentCount,
      chunkCount,
      builtAt: null,
    };
  }

  async pollStatus(input: RagflowPollStatusInput): Promise<RagflowPollStatusResult> {
    this.calls.pollStatus += 1;
    const state = this.requireDataset(input.engineDatasetId);
    return {
      status: state.status,
      engineIndexVersion: state.engineIndexVersion,
      reason: state.status === 'FAILED' ? 'mock: indexing failed by fixture' : null,
    };
  }

  async retrieve(input: RagflowRetrieveInput): Promise<RagflowRetrieveResult> {
    this.calls.retrieve += 1;
    const state = this.requireDataset(input.engineDatasetId);
    if (input.tenantId !== state.tenantId) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.PROVIDER_DENIED, 403,
        'mock: tenant mismatch between caller and engine dataset', {
          callerTenant: input.tenantId, datasetTenant: state.tenantId,
        });
    }
    if (state.status !== 'BUILT' || !state.engineIndexVersion) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.PROVIDER_UNAVAILABLE, 503,
        'mock: index build is not readable in its current state', { status: state.status });
    }

    const filter = Array.isArray(input.filterDocumentIds) && input.filterDocumentIds.length
      ? new Set(input.filterDocumentIds)
      : null;
    const aclRefs = Array.isArray(input.aclRefs) ? new Set(input.aclRefs) : null;

    let deniedCount = 0;
    const allowed: RagflowDocumentInput[] = [];
    for (const document of state.documents) {
      if (filter && !filter.has(document.documentId)) continue;
      if (aclRefs && !aclRefs.has(document.aclRef)) {
        deniedCount += 1;
        continue;
      }
      allowed.push(document);
    }
    if (state.documents.length && filter === null && allowed.length === 0) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.PROVIDER_DENIED, 403,
        'mock: every document was denied by ACL', { deniedCount });
    }

    const tokens = input.query.toLowerCase().split(/\s+/).map((token) => token.trim()).filter(Boolean);
    const items: RagflowRetrieveItem[] = [];
    for (const document of allowed) {
      for (let chunkIndex = 0; chunkIndex < document.chunkCount; chunkIndex += 1) {
        const text = fixtureChunkText(document, chunkIndex);
        const haystack = text.toLowerCase();
        const matched = tokens.filter((token) => haystack.includes(token)).length;
        if (tokens.length && matched === 0) continue;
        const score = Math.round(((matched / Math.max(tokens.length, 1)) * 0.9 + 0.1) * 10000) / 10000;
        items.push({
          chunkId: `${document.documentId}#c${chunkIndex}`,
          documentId: document.documentId,
          sourceId: document.sourceId,
          sourceGeneration: document.sourceGeneration,
          contentDigest: document.chunkingDigest,
          score,
          text,
        });
      }
    }
    items.sort((a, b) => (b.score - a.score) || (a.documentId < b.documentId ? -1 : a.documentId > b.documentId ? 1 : 0)
      || (a.chunkId < b.chunkId ? -1 : a.chunkId > b.chunkId ? 1 : 0));
    const topK = Number.isInteger(input.topK) && Number(input.topK) > 0 ? Number(input.topK) : 5;
    return {
      items: items.slice(0, topK),
      deniedCount,
      engineIndexVersion: state.engineIndexVersion,
    };
  }

  private requireDataset(engineDatasetId: string): MockDatasetState {
    const state = this.datasets.get(engineDatasetId);
    if (!state) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.DATASET_NOT_FOUND, 404,
        `mock: engine dataset ${engineDatasetId} is not known to this adapter instance`, { engineDatasetId });
    }
    return state;
  }
}

export function createMockRagFlowAdapter(options: MockRagFlowAdapterOptions = {}): MockRagFlowAdapter {
  return new MockRagFlowAdapter(options);
}
