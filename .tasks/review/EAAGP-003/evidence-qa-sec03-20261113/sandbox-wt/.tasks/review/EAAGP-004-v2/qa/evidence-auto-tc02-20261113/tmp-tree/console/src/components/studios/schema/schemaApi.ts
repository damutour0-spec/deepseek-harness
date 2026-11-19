import { get, post, put } from '@/api';
import type {
  SchemaContent,
  MappingPreviewResult,
  ImportFromConnectorResult,
  ImportFromFileResult,
  ConversionResult,
  AIGenerateResult,
  ValidationResult,
  AIDiagnoseResult,
  ImportRun,
  JsonSchema,
} from './types';

const base = (draftId: string) => `/api/v1/schema-studio/drafts/${encodeURIComponent(draftId)}`;

export const schemaApi = {
  getContent: (draftId: string) =>
    get<SchemaContent>(`${base(draftId)}/content`),

  updateContent: (draftId: string, revision: number, content: Partial<SchemaContent>) =>
    put<SchemaContent>(`${base(draftId)}/content`, { revision, content }),

  mappingPreview: (data: { connectorId: string; tables: { name: string; columns: { name: string; type: string }[] }[]; mappingRules?: Record<string, string> }) =>
    post<MappingPreviewResult>('/api/v1/schema-studio/mapping-preview', data),

  importFromConnector: (draftId: string, data: { connectorId: string; connectorVersionId: string; tables: string[]; mappingRules?: Record<string, string> }) =>
    post<ImportFromConnectorResult>(`${base(draftId)}/import-from-connector`, data),

  importFromFile: (draftId: string, data: { format: 'json-schema' | 'openapi' | 'graphql' | 'avro'; fileContent: string | object; fileName?: string }) =>
    post<ImportFromFileResult>(`${base(draftId)}/import-file`, data),

  applyConversion: (draftId: string, conversionType: 'normalize-names' | 'add-descriptions' | 'infer-required') =>
    post<ConversionResult>(`${base(draftId)}/apply-conversion`, { conversionType }),

  aiGenerate: (draftId: string, data: { description?: string; exampleInput?: unknown; exampleOutput?: unknown }) =>
    post<AIGenerateResult>(`${base(draftId)}/ai-generate`, data),

  validate: (draftId: string) =>
    post<ValidationResult>(`${base(draftId)}/validate`, {}),

  aiDiagnose: (draftId: string) =>
    post<AIDiagnoseResult>(`${base(draftId)}/ai-diagnose`, {}),

  getImportRuns: (draftId: string, limit?: number) => {
    const qs = limit ? `?limit=${limit}` : '';
    return get<{ items: ImportRun[]; nextCursor: string | null }>(`${base(draftId)}/import-runs${qs}`);
  },

  updateSchema: (draftId: string, revision: number, schema: JsonSchema) =>
    put<SchemaContent>(`${base(draftId)}/content`, { revision, content: { schema } }),
};
