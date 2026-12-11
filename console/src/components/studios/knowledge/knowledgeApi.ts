import { get, post, put, del } from '@/api';
import type {
  KnowledgeDocument,
  DocumentChunk,
  KnowledgeSnapshot,
  ACLRule,
  ParserConfig,
  SearchRun,
  SearchStatistics,
  PermissionTestResult,
} from './types';

const base = (draftId: string) => `/api/v1/knowledge-studio/drafts/${encodeURIComponent(draftId)}`;

export const knowledgeApi = {
  getDocuments: (draftId: string) =>
    get<{ items: KnowledgeDocument[]; total: number }>(`${base(draftId)}/documents`),

  uploadDocument: (draftId: string, data: {
    title: string;
    content: string;
    sourceUri?: string;
    sourceGeneration?: string;
    fileName?: string;
    metadata?: Record<string, unknown>;
    acl?: { roles?: string[] };
  }) => post<KnowledgeDocument>(`${base(draftId)}/upload-document`, data),

  getDocument: (documentId: string) =>
    get<KnowledgeDocument & { chunkCount: number; totalTokens: number }>(
      `/api/v1/knowledge-studio/documents/${encodeURIComponent(documentId)}`,
    ),

  getDocumentPreview: (documentId: string) =>
    get<{ id: string; title: string; sourceUri: string; content: string; contentDigest: string }>(
      `/api/v1/knowledge-studio/documents/${encodeURIComponent(documentId)}/preview`,
    ),

  getDocumentChunks: (documentId: string) =>
    get<{ document: KnowledgeDocument; chunks: DocumentChunk[]; chunkCount: number }>(
      `/api/v1/knowledge-studio/documents/${encodeURIComponent(documentId)}/chunks`,
    ),

  deleteDocument: (draftId: string, documentId: string) =>
    del(`${base(draftId)}/documents/${encodeURIComponent(documentId)}`),

  updateDocumentAcl: (draftId: string, documentId: string, data: { acl: { roles?: string[]; scopes?: string[] } }) =>
    put<KnowledgeDocument>(`${base(draftId)}/documents/${encodeURIComponent(documentId)}/acl`, data),

  reparseDocument: (draftId: string, documentId: string, configId?: string) =>
    post<{ documentId: string; chunkCount: number }>(
      `${base(draftId)}/documents/${encodeURIComponent(documentId)}/reparse`,
      { configId },
    ),

  importFromUrl: (draftId: string, data: { url: string; title?: string; depth?: number; selector?: string }) =>
    post<{ document: KnowledgeDocument }>(`${base(draftId)}/import-url`, data),

  batchImport: (draftId: string, data: { files: Array<{ name: string; content: string; fileType?: string }> }) =>
    post<{ imported: number; skipped: number; errors: number }>(`${base(draftId)}/batch-import`, data),

  getParserConfigs: (draftId: string) =>
    get<{ items: ParserConfig[]; total: number }>(`${base(draftId)}/parser-configs`),

  createParserConfig: (draftId: string, data: Partial<ParserConfig>) =>
    post<ParserConfig>(`${base(draftId)}/parser-configs`, data),

  updateParserConfig: (draftId: string, configId: string, data: Partial<ParserConfig>) =>
    put<ParserConfig>(`${base(draftId)}/parser-configs/${encodeURIComponent(configId)}`, data),

  deleteParserConfig: (draftId: string, configId: string) =>
    del(`${base(draftId)}/parser-configs/${encodeURIComponent(configId)}`),

  testParser: (draftId: string, data: { content: string; configId?: string; chunkStrategy?: { maxChars: number } }) =>
    post<{ chunkCount: number; chunks: Array<{ index: number; text: string; length: number }> }>(
      `${base(draftId)}/test-parser`, data,
    ),

  getSnapshots: (draftId: string) =>
    get<{ items: KnowledgeSnapshot[]; total: number }>(`${base(draftId)}/snapshots`),

  createSnapshot: (draftId: string, data: { revision: number; description?: string }) =>
    post<KnowledgeSnapshot>(`${base(draftId)}/snapshots`, data),

  getSnapshotDiff: (snapshotId: string, compareWith: string) =>
    get<{ statistics: { added: number; removed: number; modified: number }; added: Array<Record<string, unknown>>; removed: Array<Record<string, unknown>>; modified: Array<Record<string, unknown>> }>(
      `/api/v1/knowledge-studio/snapshots/${encodeURIComponent(snapshotId)}/diff?compareWith=${encodeURIComponent(compareWith)}`,
    ),

  rollbackToSnapshot: (draftId: string, snapshotId: string) =>
    post<{ restoredDocuments: number; restoredChunks: number }>(`${base(draftId)}/rollback`, { snapshotId }),

  exportSnapshot: (snapshotId: string) =>
    get<KnowledgeSnapshot>(`/api/v1/knowledge-studio/snapshots/${encodeURIComponent(snapshotId)}/export`),

  getACLRules: (draftId: string) =>
    get<{ items: ACLRule[]; total: number }>(`${base(draftId)}/acl-rules`),

  addACLRule: (draftId: string, data: { role: string; scope?: string; permissions?: string[]; description?: string }) =>
    post<ACLRule>(`${base(draftId)}/acl-rules`, data),

  updateACLRule: (draftId: string, ruleId: string, data: Partial<ACLRule>) =>
    put<ACLRule>(`${base(draftId)}/acl-rules/${encodeURIComponent(ruleId)}`, data),

  deleteACLRule: (draftId: string, ruleId: string) =>
    del(`${base(draftId)}/acl-rules/${encodeURIComponent(ruleId)}`),

  testPermission: (draftId: string, data: { principal: { roles: string[]; scopes?: string[] }; action?: string }) =>
    post<{ results: PermissionTestResult[]; summary: { total: number; allowed: number; denied: number } }>(
      `${base(draftId)}/test-permission`, data,
    ),

  search: (draftId: string, data: { snapshotId: string; query: string; mode?: string; principal?: Record<string, unknown>; limit?: number; filters?: Record<string, unknown> }) =>
    post<SearchRun>(`${base(draftId)}/search`, data),

  submitFeedback: (searchRunId: string, chunkId: string, relevance: number, comment?: string) =>
    post('/api/v1/knowledge-studio/search-feedback', { searchRunId, chunkId, relevance, comment }),

  getSearchStatistics: (draftId: string) =>
    get<SearchStatistics>(`${base(draftId)}/search-statistics`),
};
