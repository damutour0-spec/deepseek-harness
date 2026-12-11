/**
 * EAAGP-PHASE2-P1 / P1-3 + P1-15：RAGFlow Adapter 的确定性 mock fixture。
 *
 * 用途：在 O-02（真实 RAGFlow 部署/数据负责人）未就绪前，跑通
 *   - build 模式：createDataset → uploadDocument → startIndexBuild → pollStatus → retrieve；
 *   - adopt 模式（P1-15）：getDataset → retrieve（既有数据集抽样）；
 * 并为 Index Build 验证探针提供**可重复**的命中/未命中/ACL 拒绝。
 *
 * 真实性边界：
 *   - 不是真实 RAGFlow 验收；dataset/indexVersion 是确定性 fixture（由 buildSpecDigest/dataset 文档集派生），
 *     不连接任何网络，不读写真实知识正文；
 *   - chunk 文本是合成的 `[mock-fixture] ...` 占位（或测试注入的 `adoptedDatasets[].chunkTexts`），
 *     只用于验证「来源+版本+digest」证据链形状，不得当作真实检索质量/内容证据；
 *   - ACL 判定按 manifest 行的 aclRef 与调用方 aclRefs 集合做模拟，真实 RAGFlow ACL 语义由 P1-5/O-02 验收；
 *   - adopt 的既有数据集必须由测试/调用方通过 `adoptedDatasets` / `registerAdoptedDataset` 显式注入，
 *     mock 不会凭空“发现”真实数据集（不伪造引擎事实）。
 */
import { createHash } from 'node:crypto';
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

/** P1-15：测试/本地可注入的既有 RAGFlow 数据集文档（已解析）。 */
export interface MockAdoptedDatasetDocument {
  /** 引擎侧 document id；缺省按 `doc-<序号>` 确定性生成。 */
  engineDocumentId?: string;
  /** 引擎侧文件名（现有数据集通常为人工命名，如 `质量异常处理流程.md`）。 */
  name: string;
  /** 已解析的 chunk 文本（顺序即引擎顺序）；contentDigest 由 sha256(text) 派生。 */
  chunkTexts: string[];
  /** 解析状态，默认 DONE；非 DONE 的文档不参与检索。 */
  runStatus?: string;
}

/** P1-15：测试/本地可注入的既有 RAGFlow 数据集。 */
export interface MockAdoptedDatasetSeed {
  engineDatasetId: string;
  name: string;
  description?: string;
  /** 缺省视为任意租户（mock 允许省略租户约束）；显式给出时检索校验租户一致。 */
  tenantId?: string;
  embeddingModel?: string;
  documents: MockAdoptedDatasetDocument[];
}

interface MockAdoptedDatasetState {
  engineDatasetId: string;
  name: string;
  description: string | null;
  tenantId: string | null;
  embeddingModel: string | null;
  documents: MockAdoptedDatasetDocument[];
}

export interface MockRagFlowAdapterOptions {
  providerRef?: string;
  /** 故障注入（仅供服务层失败路径单测；API 默认不启用）。 */
  failCreateDataset?: boolean;
  failIndexBuild?: boolean;
  /** P1-15：adopt 可读取的既有数据集（进程内 fixture）。 */
  adoptedDatasets?: MockAdoptedDatasetSeed[];
}

const shortHash = (payload: unknown): string => digestContent(payload).slice('sha256:'.length, 'sha256:'.length + 12);

const FIXTURE_PREFIX = '[mock-fixture]';

const sha256TextDigest = (text: string): string =>
  `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

function fixtureChunkText(document: RagflowDocumentInput, chunkIndex: number): string {
  return `${FIXTURE_PREFIX} ${document.documentId} ${document.sourceId} ${document.sourceGeneration} chunk ${chunkIndex}`;
}

function queryTokens(query: string): string[] {
  return query.toLowerCase().split(/\s+/).map((token) => token.trim()).filter(Boolean);
}

function scoreOf(text: string, tokens: string[]): number | null {
  if (!tokens.length) return 0.5;
  const haystack = text.toLowerCase();
  const matched = tokens.filter((token) => haystack.includes(token)).length;
  if (matched === 0) return null;
  return Math.round(((matched / Math.max(tokens.length, 1)) * 0.9 + 0.1) * 10000) / 10000;
}

/**
 * 确定性 mock：同 buildSpec + 同文档集 → 同 datasetId / indexVersion / chunk 顺序 / score。
 * 查询按空白切分 token，token 需出现在 fixture 文本中才算命中（大小写不敏感）。
 */
export class MockRagFlowAdapter implements RagflowAdapter {
  readonly mode = 'mock' as const;
  readonly providerRef: string;
  readonly calls = {
    getDataset: 0, createDataset: 0, uploadDocument: 0, startIndexBuild: 0, pollStatus: 0, retrieve: 0,
  };
  private readonly datasets = new Map<string, MockDatasetState>();
  private readonly adoptedDatasets = new Map<string, MockAdoptedDatasetState>();
  private readonly failCreateDataset: boolean;
  private readonly failIndexBuild: boolean;

  constructor(options: MockRagFlowAdapterOptions = {}) {
    this.providerRef = options.providerRef ?? DEFAULT_RAGFLOW_PROVIDER_REF;
    this.failCreateDataset = options.failCreateDataset === true;
    this.failIndexBuild = options.failIndexBuild === true;
    for (const seed of options.adoptedDatasets ?? []) this.registerAdoptedDataset(seed);
  }

  /** P1-15：注册/覆盖一个既有数据集 fixture（测试或本地联调用；不触达网络）。 */
  registerAdoptedDataset(seed: MockAdoptedDatasetSeed): void {
    const engineDatasetId = String(seed?.engineDatasetId ?? '').trim();
    if (!engineDatasetId) throw new Error('mock: adopted dataset requires engineDatasetId');
    const documents = (seed.documents ?? []).map((document, index) => ({
      engineDocumentId: String(document.engineDocumentId ?? `doc-${index + 1}`).trim(),
      name: String(document.name ?? '').trim(),
      chunkTexts: Array.isArray(document.chunkTexts) ? document.chunkTexts.map((text) => String(text)) : [],
      runStatus: String(document.runStatus ?? 'DONE').toUpperCase(),
    }));
    this.adoptedDatasets.set(engineDatasetId, {
      engineDatasetId,
      name: String(seed.name ?? '').trim(),
      description: seed.description ? String(seed.description) : null,
      tenantId: seed.tenantId ? String(seed.tenantId).trim() : null,
      embeddingModel: seed.embeddingModel ? String(seed.embeddingModel) : null,
      documents,
    });
  }

  // ==================== P1-15 adopt ====================

  async getDataset(input: RagflowGetDatasetInput): Promise<RagflowDatasetMetadata> {
    this.calls.getDataset += 1;
    const engineDatasetId = String(input?.engineDatasetId ?? '').trim();
    if (!engineDatasetId) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.ARGUMENT_INVALID, 422, 'mock: getDataset requires engineDatasetId', {
        field: 'engineDatasetId',
      });
    }
    const metadata = this.datasetMetadata(engineDatasetId);
    if (!metadata) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.DATASET_NOT_FOUND, 404,
        `mock: engine dataset ${engineDatasetId} is not known to this adapter instance`, { engineDatasetId });
    }
    if (!metadata.documentCount) {
      throw new RagFlowError(RAGFLOW_ERROR_CODES.DATASET_EMPTY, 409,
        `mock: engine dataset ${engineDatasetId} has no document to adopt`, { engineDatasetId });
    }
    const sampleSize = Number.isInteger(Number(input.sampleSize)) && Number(input.sampleSize) > 0
      ? Math.min(Number(input.sampleSize), 100)
      : 20;
    return { ...metadata, documents: metadata.documents.slice(0, sampleSize), sampleSize: Math.min(sampleSize, metadata.documents.length) };
  }

  /** build 模式创建的 dataset 与 adopt 注入的既有 dataset 统一为元数据视图。 */
  private datasetMetadata(engineDatasetId: string): (Omit<RagflowDatasetMetadata, 'sampleSize'> & {
    documents: RagflowDatasetDocumentSample[];
  }) | null {
    const adopted = this.adoptedDatasets.get(engineDatasetId);
    if (adopted) {
      const samples: RagflowDatasetDocumentSample[] = adopted.documents.map((document) => ({
        engineDocumentId: document.engineDocumentId ?? '',
        name: document.name,
        chunkCount: document.chunkTexts.length,
        runStatus: document.runStatus ?? null,
        managed: false,
        documentId: null,
        sourceId: null,
        sourceGeneration: null,
      }));
      return {
        engineDatasetId,
        name: adopted.name,
        description: adopted.description,
        documentCount: samples.length,
        chunkCount: samples.reduce((sum, sample) => sum + sample.chunkCount, 0),
        embeddingModel: adopted.embeddingModel,
        engineIndexVersion: this.deriveAdoptIndexVersion(engineDatasetId, adopted.documents),
        documents: samples,
      };
    }
    const state = this.datasets.get(engineDatasetId);
    if (!state) return null;
    const samples: RagflowDatasetDocumentSample[] = state.documents.map((document) => ({
      engineDocumentId: `mock.${document.documentId}`,
      name: document.documentId,
      chunkCount: document.chunkCount,
      runStatus: state.status === 'BUILT' ? 'DONE' : state.status === 'FAILED' ? 'FAIL' : 'RUNNING',
      managed: true,
      documentId: document.documentId,
      sourceId: document.sourceId,
      sourceGeneration: document.sourceGeneration,
    }));
    return {
      engineDatasetId,
      name: engineDatasetId,
      description: null,
      documentCount: samples.length,
      chunkCount: samples.reduce((sum, sample) => sum + sample.chunkCount, 0),
      embeddingModel: null,
      engineIndexVersion: this.deriveAdoptIndexVersion(engineDatasetId, state.documents.map((document) => ({
        engineDocumentId: `mock.${document.documentId}`,
        name: document.documentId,
        chunkTexts: new Array(document.chunkCount).fill(''),
        runStatus: 'DONE',
      }))),
      documents: samples,
    };
  }

  private deriveAdoptIndexVersion(engineDatasetId: string, documents: MockAdoptedDatasetDocument[]): string {
    const digest = digestContent({
      scope: 'adopt',
      providerRef: this.providerRef,
      engineDatasetId,
      documents: documents
        .map((document) => ({
          id: document.engineDocumentId,
          name: document.name,
          chunkCount: document.chunkTexts.length,
          run: document.runStatus ?? 'DONE',
        }))
        .sort((left, right) => (String(left.id) < String(right.id) ? -1 : String(left.id) > String(right.id) ? 1 : 0)),
    });
    return `ds-${digest.slice('sha256:'.length, 'sha256:'.length + 12)}`;
  }

  // ==================== P1-3 build ====================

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
    const adopted = this.adoptedDatasets.get(input.engineDatasetId);
    if (adopted) {
      if (adopted.tenantId && input.tenantId !== adopted.tenantId) {
        throw new RagFlowError(RAGFLOW_ERROR_CODES.PROVIDER_DENIED, 403,
          'mock: tenant mismatch between caller and adopted engine dataset', {
            callerTenant: input.tenantId, datasetTenant: adopted.tenantId,
          });
      }
      return this.retrieveAdopted(input, adopted.engineDatasetId, adopted.documents.map((document) => ({
        engineDocumentId: document.engineDocumentId ?? '',
        name: document.name,
        chunkTexts: document.chunkTexts,
        runStatus: document.runStatus ?? 'DONE',
        managed: false,
      })));
    }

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

    if (input.scope === 'adopt') {
      // 把 build 模式 dataset 当作 adopt 目标读取（EAAGP 编码文档，managed=true）。
      return this.retrieveAdopted(input, state.engineDatasetId, state.documents.map((document) => ({
        engineDocumentId: `mock.${document.documentId}`,
        name: document.documentId,
        chunkTexts: Array.from({ length: document.chunkCount }, (_, index) => fixtureChunkText(document, index)),
        runStatus: 'DONE',
        managed: true,
        documentId: document.documentId,
        sourceId: document.sourceId,
        sourceGeneration: document.sourceGeneration,
      })), state.engineIndexVersion);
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

    const tokens = queryTokens(input.query);
    const items: RagflowRetrieveItem[] = [];
    for (const document of allowed) {
      for (let chunkIndex = 0; chunkIndex < document.chunkCount; chunkIndex += 1) {
        const text = fixtureChunkText(document, chunkIndex);
        const score = scoreOf(text, tokens);
        if (score === null) continue;
        items.push({
          chunkId: `${document.documentId}#c${chunkIndex}`,
          documentId: document.documentId,
          sourceId: document.sourceId,
          sourceGeneration: document.sourceGeneration,
          contentDigest: document.chunkingDigest,
          score,
          text,
          documentName: document.documentId,
          managed: true,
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

  /** P1-15 adopt 检索：非 EAAGP 文档也返回，contentDigest=sha256(text)，不逐文档 ACL 过滤。 */
  private retrieveAdopted(
    input: RagflowRetrieveInput,
    engineDatasetId: string,
    documents: Array<{
      engineDocumentId: string;
      name: string;
      chunkTexts: string[];
      runStatus: string;
      managed: boolean;
      documentId?: string;
      sourceId?: string;
      sourceGeneration?: string;
    }>,
    engineIndexVersion?: string,
  ): RagflowRetrieveResult {
    const version = engineIndexVersion
      ?? this.deriveAdoptIndexVersion(engineDatasetId, documents.map((document) => ({
        engineDocumentId: document.engineDocumentId,
        name: document.name,
        chunkTexts: document.chunkTexts,
        runStatus: document.runStatus,
      })));
    const filter = Array.isArray(input.filterDocumentIds) && input.filterDocumentIds.length
      ? new Set(input.filterDocumentIds.map((value) => String(value)))
      : null;
    const candidates = documents.filter((document) => {
      if (!filter) return true;
      return filter.has(document.engineDocumentId)
        || filter.has(document.name)
        || Boolean(document.documentId && filter.has(document.documentId));
    });
    if (!candidates.length) {
      return { items: [], deniedCount: 0, engineIndexVersion: version };
    }
    const tokens = queryTokens(input.query);
    const items: RagflowRetrieveItem[] = [];
    for (const document of candidates) {
      if (document.runStatus !== 'DONE') continue;
      for (let index = 0; index < document.chunkTexts.length; index += 1) {
        const text = document.chunkTexts[index];
        if (typeof text !== 'string' || !text.trim()) continue;
        const score = scoreOf(text, tokens);
        if (score === null) continue;
        items.push({
          chunkId: `${document.engineDocumentId}#c${index}`,
          documentId: document.documentId ?? document.engineDocumentId,
          sourceId: document.sourceId ?? (document.name || document.engineDocumentId),
          sourceGeneration: document.sourceGeneration ?? version,
          contentDigest: sha256TextDigest(text),
          score,
          text,
          documentName: document.name,
          managed: document.managed,
        });
      }
    }
    items.sort((a, b) => (b.score - a.score)
      || (a.chunkId < b.chunkId ? -1 : a.chunkId > b.chunkId ? 1 : 0));
    const topK = Number.isInteger(input.topK) && Number(input.topK) > 0 ? Number(input.topK) : 5;
    return {
      items: items.slice(0, topK),
      deniedCount: 0,
      engineIndexVersion: version,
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
