export type RiskLevel = 'read-only' | 'managed-write' | 'recommend-only';

export type RelationType = 'hard' | 'soft';

export interface JsonSchema {
  type?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  description?: string;
  additionalProperties?: boolean;
  enum?: unknown[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  format?: string;
}

export interface SideEffects {
  modifiesFileSystem: boolean;
  callsExternalAPI: boolean;
  writesToDatabase: boolean;
  sendsMessages: boolean;
  other: string[];
}

export interface ToolRuntimeConfig {
  riskLevel: RiskLevel;
  timeoutMs: number;
  retryCount: number;
  concurrencyLimit: number;
  writeScope?: string;
  approvalRequired?: boolean;
}

export interface ToolDependency {
  id: string;
  draftId: string;
  assetId: string;
  versionId: string;
  relationType: RelationType;
  createdBy: string | null;
  createdAt: string;
}

export interface ConnectorBinding {
  id: string;
  draftId: string;
  connectorId: string;
  connectorVersionId: string | null;
  purpose: string;
  callConfig: {
    operationType?: string;
    endpoint?: string;
    targetTable?: string;
    timeoutMs?: number;
    retryCount?: number;
  };
  createdBy: string | null;
  createdAt: string;
}

export interface TestFixture {
  id: string;
  draftId: string;
  name: string;
  description?: string;
  fixedInput: Record<string, unknown>;
  expectedOutput: Record<string, unknown>;
  expectedBehaviors: string[];
  forbiddenStrings: string[];
  createdBy: string | null;
  createdAt: string;
}

export interface TestRun {
  id: string;
  draftId: string;
  draftRevision: number;
  testKind: string;
  datasetVersion: string;
  status: 'passed' | 'failed';
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  checks: Array<{ key: string; passed: boolean; message: string; warning?: boolean }>;
  createdBy: string | null;
  createdAt: string;
}

export interface RunFixtureResult {
  testRun: TestRun;
  checks: Array<{ key: string; passed: boolean; message: string; warning?: boolean }>;
  output: Record<string, unknown>;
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

export interface ToolContract {
  runtimeToolName: string;
  description: string;
  displayName: string;
  owner: string;
  tags: string[];
  runtimeConfig: ToolRuntimeConfig;
  sideEffects: SideEffects;
  inputSchema: JsonSchema;
  outputSchema: JsonSchema;
  dependencies: ToolDependency[];
}

export interface AvailableConnector {
  id: string;
  name: string;
  type: string;
  status: string;
  endpoint: string | null;
}
