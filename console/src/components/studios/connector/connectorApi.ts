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

export const connectorApi = {
  list: (params?: { limit?: number; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.status) qs.set('status', params.status);
    return get<{ items: Connector[]; nextCursor: string | null }>(`/api/v1/connectors?${qs}`);
  },

  getById: (id: string) => get<Connector & { recentSnapshots?: MetadataSnapshot[] }>(base(id)),

  create: (data: Partial<Connector>) => post<Connector>('/api/v1/connectors', data),

  update: (id: string, data: Partial<Connector>) => put<Connector>(base(id), data),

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
