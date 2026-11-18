export type FileType = 'pdf' | 'word' | 'markdown' | 'html' | 'txt';
export type ParseStatus = 'pending' | 'parsing' | 'completed' | 'failed';
export type SearchMode = 'keyword' | 'semantic' | 'hybrid';
export type ChunkStrategy = 'paragraph' | 'fixed-length' | 'heading' | 'custom';

export interface KnowledgeDocument {
  id: string;
  draftId: string;
  title: string;
  sourceUri: string;
  sourceGeneration: string;
  contentDigest: string;
  fileType?: FileType;
  fileSize?: number;
  metadata?: Record<string, unknown>;
  acl?: { inheritParent?: boolean; roles?: string[]; scopes?: string[]; customRules?: ACLRule[] };
  parseStatus: ParseStatus;
  parseError?: string;
  chunkCount?: number;
  totalTokens?: number;
  createdAt: string;
}

export interface DocumentChunk {
  id: string;
  documentId: string;
  chunkIndex: number;
  text: string;
  textDigest: string;
  tokenCount: number;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface KnowledgeSnapshot {
  id: string;
  draftId: string;
  draftRevision: number;
  sourceGeneration: string;
  contentDigest: string;
  documentCount: number;
  chunkCount: number;
  status: 'draft' | 'frozen';
  documents?: Array<{
    chunkId: string;
    documentId: string;
    title: string;
    text: string;
    textDigest: string;
    sourceUri: string;
    locator: { parserVersion: string; chunk: number };
  }>;
  createdBy: string | null;
  createdAt: string;
}

export interface ACLRule {
  id: string;
  draftId: string;
  role: string;
  scope: string;
  permissions: string[];
  description?: string;
  documentFilter?: Record<string, unknown> | null;
  createdBy: string | null;
  createdAt: string;
}

export interface ParserConfig {
  id: string;
  draftId: string;
  parserType: string;
  fileType: string | null;
  config: Record<string, unknown>;
  chunkStrategy: {
    strategy: ChunkStrategy;
    maxChars: number;
  };
  metadataExtraction: Record<string, unknown>;
  createdBy: string | null;
  createdAt: string;
}

export interface SearchQuery {
  query: string;
  mode: SearchMode;
  limit: number;
  minRelevance?: number;
  filters?: {
    documentTypes?: FileType[];
    tags?: string[];
    timeRange?: { start: string; end: string };
  };
}

export interface SearchResult {
  chunkId: string;
  documentId: string;
  title: string;
  text: string;
  textDigest: string;
  sourceUri: string;
  locator: { parserVersion: string; chunk: number };
  score: number;
  matchType: SearchMode;
}

export interface SearchRun {
  searchRunId: string;
  mode: SearchMode;
  query: string;
  results: SearchResult[];
  totalCount: number;
  deniedCount: number;
  snapshotDigest: string;
}

export interface SearchStatistics {
  totalSearches: number;
  averageResults: number;
  averageDenied: number;
  recentSearches: Array<{
    id: string;
    queryText: string;
    resultCount: number;
    deniedCount: number;
    createdAt: string;
  }>;
}

export interface PermissionTestResult {
  documentId: string;
  title: string;
  allowed: boolean;
  matchedRule: string | null;
}
