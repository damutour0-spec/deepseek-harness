import { get, post, put, del } from '@/api';
import type {
  Connector,
  MetadataSnapshot,
  HealthSnapshot,
  ChangeProposal,
  TestConnectionResult,
  MetadataSyncResult,
  HealthCheckSummary,
  MetadataDiffResult,
} from './types';

const base = (id: string) => `/api/v1/connectors/${encodeURIComponent(id)}`;

type ApiRow = Record<string, unknown>;

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function objectOrNull<T>(value: unknown): T | null {
  return value && typeof value === 'object' ? (value as T) : null;
}

/**
 * 治理面返回数据库行（snake_case），Connector Studio 使用 camelCase 视图模型。
 * 同时兼容 camelCase 夹具，避免 API 形态变化时表单字段再次变空。
 */
export function normalizeConnector(row: ApiRow): Connector {
  return {
    id: String(row.id ?? ''),
    name: String(row.name ?? ''),
    type: String(row.type ?? 'mcp'),
    endpoint: text(row.endpoint),
    databaseConfig: objectOrNull<Connector['databaseConfig']>(row.databaseConfig ?? row.database_config),
    authType: text(row.authType ?? row.auth_type),
    secretRef: text(row.secretRef ?? row.secret_ref),
    description: readString(row.description),
    tenantId: text(row.tenantId ?? row.tenant_id),
    connectorVersion: text(row.connectorVersion ?? row.connector_version),
    config: objectOrNull<Record<string, unknown>>(row.config),
    status: String(row.status ?? 'unknown'),
    lastSyncAt: text(row.lastSyncAt ?? row.last_sync_at),
    syncStatus: text(row.syncStatus ?? row.sync_status),
    draftId: text(row.draftId ?? row.draft_id),
    createdBy: text(row.createdBy ?? row.created_by),
    createdAt: String(row.createdAt ?? row.created_at ?? ''),
    updatedAt: String(row.updatedAt ?? row.updated_at ?? ''),
  };
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** 仅当连接实体尚未创建时返回 true；其他 404 不应触发自动创建。 */
export function isConnectorNotFoundError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'CONNECTOR_NOT_FOUND' || code === 'HTTP_404';
}

export const connectorApi = {
  list: (params?: { limit?: number; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.status) qs.set('status', params.status);
    return get<{ items: Connector[]; nextCursor: string | null }>(`/api/v1/connectors?${qs}`);
  },

  getById: async (id: string): Promise<Connector & { recentSnapshots?: MetadataSnapshot[] }> => {
    const row = await get<ApiRow>(base(id));
    return {
      ...normalizeConnector(row),
      recentSnapshots: Array.isArray(row.recentSnapshots)
        ? (row.recentSnapshots as MetadataSnapshot[])
        : undefined,
    };
  },

  create: async (data: Partial<Connector>) => normalizeConnector(await post<ApiRow>('/api/v1/connectors', data)),

  update: async (id: string, data: Partial<Connector>) => normalizeConnector(await put<ApiRow>(base(id), data)),

  delete: (id: string) => del<{ deleted: boolean }>(base(id)),

  testConnection: (id: string) => post<TestConnectionResult>(`${base(id)}/test-connection`),

  metadataSync: (id: string, createdBy?: string) =>
    post<MetadataSyncResult>(`${base(id)}/metadata-sync`, { createdBy }),

  getMetadataSnapshots: (id: string, limit?: number) => {
    const qs = limit ? `?limit=${limit}` : '';
    return get<{ items: MetadataSnapshot[]; nextCursor: string | null }>(`${base(id)}/metadata-snapshots${qs}`);
  },

  getSnapshot: (id: string, snapshotId: string) =>
    get<MetadataSnapshot>(`${base(id)}/metadata-snapshots/${encodeURIComponent(snapshotId)}`),

  getMetadataDiff: (id: string, from: string, to: string) =>
    get<MetadataDiffResult>(`${base(id)}/metadata-diff?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),

  healthCheck: (id: string) => post<HealthSnapshot>(`${base(id)}/health-check`),

  getHealthHistory: (id: string, hours?: number) => {
    const qs = hours ? `?hours=${hours}` : '';
    return get<HealthCheckSummary>(`${base(id)}/health-history${qs}`);
  },

  getProposals: (id: string, params?: { status?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.limit) qs.set('limit', String(params.limit));
    return get<{ items: ChangeProposal[]; nextCursor: string | null }>(`${base(id)}/change-proposals?${qs}`);
  },

  getProposal: (id: string, proposalId: string) =>
    get<ChangeProposal>(`${base(id)}/change-proposals/${encodeURIComponent(proposalId)}`),

  approveProposal: (id: string, proposalId: string, reason?: string, createdBy?: string) =>
    post<ChangeProposal>(`${base(id)}/change-proposals/${encodeURIComponent(proposalId)}/approve`, { reason, createdBy }),

  rejectProposal: (id: string, proposalId: string, reason?: string, createdBy?: string) =>
    post<ChangeProposal>(`${base(id)}/change-proposals/${encodeURIComponent(proposalId)}/reject`, { reason, createdBy }),
};
