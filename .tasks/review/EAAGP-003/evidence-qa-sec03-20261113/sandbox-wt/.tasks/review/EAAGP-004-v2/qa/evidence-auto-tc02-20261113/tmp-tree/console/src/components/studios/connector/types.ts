export interface ConnectorDatabaseConfig {
  host: string;
  port: number;
  database: string;
  username?: string;
  ssl?: boolean;
}

export interface Connector {
  id: string;
  name: string;
  type: string;
  endpoint: string | null;
  databaseConfig: ConnectorDatabaseConfig | null;
  authType: string | null;
  secretRef: string | null;
  description: string;
  tenantId: string | null;
  connectorVersion: string | null;
  config: Record<string, unknown> | null;
  status: string;
  lastSyncAt: string | null;
  syncStatus: string | null;
  draftId: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MetadataSnapshot {
  id: string;
  connectorId: string;
  snapshotVersion: number;
  tableCount: number;
  columnCount: number;
  contentDigest: string;
  tables: Record<string, unknown>[] | null;
  capturedAt: string;
  createdBy: string | null;
}

export interface HealthSnapshot {
  id: string;
  connectorId: string;
  status: 'healthy' | 'unhealthy';
  latencyMs: number;
  error: string | null;
  details: Record<string, unknown>;
  checkedAt: string;
}

export interface DiffItem {
  type: 'table_added' | 'table_removed' | 'column_added' | 'column_removed' | 'column_type_changed';
  table: string;
  column?: string;
  oldValue?: string;
  newValue?: string;
}

export interface ChangeProposal {
  id: string;
  connectorId: string;
  proposalType: string;
  title: string;
  description: string;
  status: 'pending' | 'approved' | 'rejected';
  diffItems: DiffItem[];
  decidedBy: string | null;
  decidedAt: string | null;
  reason: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface TestConnectionResult {
  connectorId: string;
  status: 'ok' | 'error';
  latencyMs: number;
  details: {
    serverVersion?: string;
    database?: string;
    schemas?: string[];
    connectedAt?: string;
  };
}

export interface MetadataSyncResult {
  connectorId: string;
  status: 'synced' | 'unchanged';
  snapshot?: MetadataSnapshot;
  tableCount?: number;
  columnCount?: number;
  message?: string;
  snapshotVersion?: number;
}

export interface HealthCheckSummary {
  connectorId: string;
  hours: number;
  items: HealthSnapshot[];
  summary: {
    total: number;
    healthy: number;
    unhealthy: number;
    avgLatencyMs: number;
  };
}

export interface MetadataDiffResult {
  from: { id: string; version: number; capturedAt: string };
  to: { id: string; version: number; capturedAt: string };
  changes: DiffItem[];
  summary: { added: number; removed: number; modified: number };
}
