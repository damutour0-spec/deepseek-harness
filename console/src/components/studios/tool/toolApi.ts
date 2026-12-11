import { get, post, put, del } from '@/api';
import type {
  ToolContract,
  ToolDependency,
  ConnectorBinding,
  TestFixture,
  TestRun,
  RunFixtureResult,
  ValidationResult,
  AvailableConnector,
  JsonSchema,
} from './types';

const base = (draftId: string) => `/api/v1/tool-studio/drafts/${encodeURIComponent(draftId)}`;

export const toolApi = {
  getContract: (draftId: string) => get<ToolContract>(`${base(draftId)}/contract`),

  updateContract: (draftId: string, revision: number, data: Partial<ToolContract>) =>
    put<ToolContract>(`${base(draftId)}/contract`, { revision, ...data }),

  getIOSchema: (draftId: string) =>
    get<{ inputSchema: JsonSchema; outputSchema: JsonSchema }>(`${base(draftId)}/io-schema`),

  updateIOSchema: (draftId: string, revision: number, inputSchema: JsonSchema, outputSchema: JsonSchema) =>
    put<{ inputSchema: JsonSchema; outputSchema: JsonSchema }>(`${base(draftId)}/io-schema`, {
      revision, inputSchema, outputSchema,
    }),

  getDependencies: (draftId: string) =>
    get<{ items: ToolDependency[]; total: number }>(`${base(draftId)}/dependencies`),

  addDependency: (draftId: string, data: { assetId: string; versionId: string; relationType?: string }) =>
    post<ToolDependency>(`${base(draftId)}/dependencies`, data),

  removeDependency: (draftId: string, dependencyId: string) =>
    del(`${base(draftId)}/dependencies/${encodeURIComponent(dependencyId)}`),

  getBindings: (draftId: string) =>
    get<{ items: ConnectorBinding[]; total: number }>(`${base(draftId)}/bindings`),

  addBinding: (draftId: string, data: { connectorId: string; connectorVersionId?: string; purpose?: string; callConfig?: Record<string, unknown> }) =>
    post<ConnectorBinding>(`${base(draftId)}/bindings`, data),

  updateBinding: (draftId: string, bindingId: string, data: Partial<ConnectorBinding>) =>
    put<ConnectorBinding>(`${base(draftId)}/bindings/${encodeURIComponent(bindingId)}`, data),

  removeBinding: (draftId: string, bindingId: string) =>
    del(`${base(draftId)}/bindings/${encodeURIComponent(bindingId)}`),

  testConnection: (draftId: string, bindingId: string) =>
    post<{ status: string; latencyMs: number }>(`${base(draftId)}/test-connection`, { bindingId }),

  getFixtures: (draftId: string) =>
    get<{ items: TestFixture[]; total: number }>(`${base(draftId)}/fixtures`),

  createFixture: (draftId: string, data: Partial<TestFixture>) =>
    post<TestFixture>(`${base(draftId)}/fixtures`, data),

  updateFixture: (draftId: string, fixtureId: string, data: Partial<TestFixture>) =>
    put<TestFixture>(`${base(draftId)}/fixtures/${encodeURIComponent(fixtureId)}`, data),

  deleteFixture: (draftId: string, fixtureId: string) =>
    del(`${base(draftId)}/fixtures/${encodeURIComponent(fixtureId)}`),

  runFixture: (draftId: string, fixtureId: string, datasetVersion?: string) =>
    post<RunFixtureResult>(`${base(draftId)}/run-fixture`, { fixtureId, datasetVersion }),

  getTestHistory: (draftId: string) =>
    get<{ items: TestRun[]; total: number }>(`${base(draftId)}/test-history`),

  validate: (draftId: string) =>
    post<ValidationResult>(`${base(draftId)}/validate`, {}),

  getAvailableConnectors: () =>
    get<{ items: AvailableConnector[]; total: number }>('/api/v1/tool-studio/available-connectors'),

  generateSchema: (draftId: string, data: { description?: string; exampleInput?: unknown; exampleOutput?: unknown }) =>
    post('/api/v1/ai/tool-schema-generate', { draftId, ...data }),
};
