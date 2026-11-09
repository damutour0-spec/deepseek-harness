export interface JsonSchema {
  type?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  description?: string;
  additionalProperties?: boolean;
  enum?: unknown[];
  format?: string;
  $schema?: string;
}

export interface SchemaContent {
  schema: JsonSchema;
  deps: string[];
  acl: Record<string, unknown>;
  source?: {
    studio: string;
    updatedAt: string;
    sourceType?: string;
    sourceRef?: string;
  };
}

export interface MappingRule {
  tableNameConvention?: string;
  fieldNameConvention?: string;
  typeMapping?: Record<string, string>;
}

export interface MappedSchema {
  tableName: string;
  fields: { name: string; type: string; required: boolean; description?: string }[];
}

export interface MappingPreviewResult {
  connectorId: string;
  mappingRules: MappingRule;
  preview: MappedSchema[];
  jsonSchema: JsonSchema;
  statistics: { tableCount: number; totalFields: number; requiredFields: number };
}

export interface ImportRun {
  id: string;
  draftId: string;
  sourceType: 'connector' | 'file' | 'manual' | 'ai';
  sourceRef: string;
  mappingRules: MappingRule | null;
  result: { tableCount: number; fieldsCount: number };
  status: 'success' | 'failed';
  createdAt: string;
  createdBy: string | null;
}

export interface ImportFromConnectorResult {
  importRun: ImportRun;
  draft: { draftId: string; revision: number; content: SchemaContent };
}

export interface ImportFromFileResult {
  importRun: ImportRun;
  draft: { draftId: string; revision: number; content: SchemaContent };
}

export interface ConversionResult {
  conversionType: 'normalize-names' | 'add-descriptions' | 'infer-required';
  draft: { draftId: string; revision: number; content: SchemaContent };
}

export interface AIGenerateResult {
  aiTask: { id: string; status: string; output?: { schema?: JsonSchema } };
  draft?: { draftId: string; revision: number; content: SchemaContent };
}

export interface ValidationResult {
  id: string;
  draftId: string;
  draftRevision: number;
  studioKind: string;
  contentDigest: string;
  validatorVersion: string;
  status: 'passed' | 'failed';
  checks: Array<{ key: string; passed: boolean; message: string; warning?: boolean }>;
  createdBy: string | null;
  createdAt: string;
}

export interface DiagnosisItem {
  check: string;
  suggestion: string;
  severity: 'error' | 'warning' | 'info';
}

export interface AIDiagnoseResult {
  validationRunId: string;
  diagnosis: DiagnosisItem[];
}
