/**
 * EAAGP-001 S3 Connector 发现运行与快照（Discovery service）。
 *
 * 本卡不发起真实外部系统调用：只接受显式固定夹具快照（E0），并把它写为
 * `connector_metadata_snapshots` + `connector_discovery_runs`。`mode='live'` 显式返回 501，
 * 真实 DSH／Connector 联调留待 E2（NOT RUN）。
 *
 * 发现结果只生成 ChangeProposal（由 proposal-service 创建），不直接修改任何资产或版本。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetDenialError, assetError, assetTenantScope, actorOf,
} from '../assets/identity.js';
import {
  asObject, bodyOf, iso, newId, queryOf, withTransaction,
} from '../slices/shared.js';
import { createProposalFromDiff, proposalView } from './proposal-service.js';
import { normalizeRiskLevel } from './tool-service.js';

export const DISCOVERY_ALGORITHM_VERSION = 'connector-discovery-fixture-v1';

interface ColumnSnapshot { name: string; type: string; nullable: boolean }
interface TableSnapshot { name: string; columns: ColumnSnapshot[] }

function normalizeTables(raw: unknown): TableSnapshot[] {
  if (raw === undefined || raw === null) throw assetError(422, 'DISCOVERY_SNAPSHOT_REQUIRED', 'snapshot.tables is required');
  if (!Array.isArray(raw)) throw assetError(422, 'DISCOVERY_SNAPSHOT_INVALID', 'snapshot.tables must be an array');
  if (raw.length > 500) throw assetError(422, 'DISCOVERY_SNAPSHOT_TOO_LARGE', 'snapshot.tables supports at most 500 tables');
  return raw.map((table: any) => {
    if (!table || typeof table !== 'object' || typeof table.name !== 'string' || !table.name.trim()) {
      throw assetError(422, 'DISCOVERY_SNAPSHOT_INVALID', 'each table requires a non-empty name');
    }
    const columns = Array.isArray(table.columns) ? table.columns : [];
    if (columns.length > 2000) throw assetError(422, 'DISCOVERY_SNAPSHOT_TOO_LARGE', 'each table supports at most 2000 columns');
    return {
      name: table.name.trim(),
      columns: columns.map((column: any) => {
        if (!column || typeof column !== 'object' || typeof column.name !== 'string' || !column.name.trim()) {
          throw assetError(422, 'DISCOVERY_SNAPSHOT_INVALID', 'each column requires a non-empty name');
        }
        return {
          name: column.name.trim(),
          type: typeof column.type === 'string' && column.type.trim() ? column.type.trim() : 'unknown',
          nullable: column.nullable !== false,
        };
      }),
    };
  });
}

function tableMap(tables: TableSnapshot[]): Map<string, Map<string, ColumnSnapshot>> {
  const map = new Map<string, Map<string, ColumnSnapshot>>();
  for (const table of tables) map.set(table.name, new Map(table.columns.map((column) => [column.name, column])));
  return map;
}

export interface DiscoveryChange {
  changeType: 'COLUMN_ADDED' | 'COLUMN_REMOVED' | 'COLUMN_MODIFIED' | 'TABLE_ADDED' | 'TABLE_REMOVED';
  table: string;
  column?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
  fields?: string[];
}

export function diffSnapshots(previous: TableSnapshot[], next: TableSnapshot[]): DiscoveryChange[] {
  const before = tableMap(previous);
  const after = tableMap(next);
  const changes: DiscoveryChange[] = [];
  for (const [tableName, columns] of after) {
    const previousColumns = before.get(tableName);
    if (!previousColumns) {
      changes.push({ changeType: 'TABLE_ADDED', table: tableName, after: { columns: columns.size } });
      for (const column of columns.values()) changes.push({ changeType: 'COLUMN_ADDED', table: tableName, column: column.name, after: column as unknown as Record<string, unknown> });
      continue;
    }
    for (const [columnName, column] of columns) {
      const previousColumn = previousColumns.get(columnName);
      if (!previousColumn) {
        changes.push({ changeType: 'COLUMN_ADDED', table: tableName, column: columnName, after: column as unknown as Record<string, unknown> });
        continue;
      }
      const fields: string[] = [];
      if (previousColumn.type !== column.type) fields.push('type');
      if (previousColumn.nullable !== column.nullable) fields.push('nullable');
      if (fields.length) changes.push({ changeType: 'COLUMN_MODIFIED', table: tableName, column: columnName, before: previousColumn as unknown as Record<string, unknown>, after: column as unknown as Record<string, unknown>, fields });
    }
    for (const [columnName, column] of previousColumns) {
      if (!columns.has(columnName)) changes.push({ changeType: 'COLUMN_REMOVED', table: tableName, column: columnName, before: column as unknown as Record<string, unknown> });
    }
  }
  for (const [tableName, columns] of before) {
    if (!after.has(tableName)) {
      changes.push({ changeType: 'TABLE_REMOVED', table: tableName, before: { columns: columns.size } });
      for (const column of columns.values()) changes.push({ changeType: 'COLUMN_REMOVED', table: tableName, column: column.name, before: column as unknown as Record<string, unknown> });
    }
  }
  return changes;
}

export function riskLevelForChanges(changes: DiscoveryChange[], requested?: unknown): 'LOW' | 'MEDIUM' | 'HIGH' {
  if (requested !== undefined && requested !== null && requested !== '') return normalizeRiskLevel(requested);
  if (!changes.length) return 'LOW';
  const breaking = changes.some((change) => change.changeType === 'COLUMN_REMOVED' || change.changeType === 'TABLE_REMOVED'
    || (change.changeType === 'COLUMN_MODIFIED' && (change.fields ?? []).includes('type')));
  if (breaking) return 'HIGH';
  return 'MEDIUM';
}

export function discoveryRunView(row: any, proposals: Array<Record<string, unknown>> = []): Record<string, unknown> {
  return {
    discoveryRunId: row.id,
    tenantId: row.tenant_id,
    connectorId: row.connector_id,
    status: row.status,
    previousSnapshotId: row.previous_snapshot_id ?? null,
    snapshotId: row.snapshot_id ?? null,
    diff: row.diff ?? {},
    externalSystemCalled: row.external_system_called,
    environmentClass: row.environment_class,
    evidenceLevel: row.external_system_called ? 'E2' : 'E0',
    error: row.error ?? null,
    createdBy: row.created_by ?? null,
    createdAt: iso(row.created_at),
    finishedAt: iso(row.finished_at),
    algorithmVersion: DISCOVERY_ALGORITHM_VERSION,
    proposals,
  };
}

/** `POST /api/v1/connectors/:id/discovery-runs`（E0 固定夹具；live 模式显式 501）。 */
export async function runDiscovery(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const connectorId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.connectorDiscover, resourceType: 'connector', resourceId: connectorId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const connector = (await pool.query('SELECT * FROM connector WHERE id=$1', [connectorId])).rows[0];
  if (!connector) throw assetDenialError(404, 'CONNECTOR_NOT_FOUND', 'connector not found', ctx, scope?.[0] ?? 'unknown');
  if (scope !== null && !scope.includes(connector.tenant_id ?? 'default')) throw assetDenialError(404, 'CONNECTOR_NOT_FOUND', 'connector not found', ctx, connector.tenant_id ?? 'unknown');
  const mode = typeof body.mode === 'string' ? body.mode.trim().toLowerCase() : 'fixture';
  if (mode !== 'fixture') throw assetError(501, 'DISCOVERY_EXTERNAL_NOT_CONFIGURED', 'live connector discovery is not available in this card; submit an E0 fixture snapshot', { mode });
  const snapshot = asObject(body.snapshot, 'DISCOVERY_SNAPSHOT_REQUIRED', 'snapshot');
  const tables = normalizeTables(snapshot.tables);
  const actor = actorOf(req);
  const previousSnapshot = (await pool.query(
    'SELECT * FROM connector_metadata_snapshots WHERE connector_id=$1 ORDER BY captured_at DESC LIMIT 1',
    [connectorId],
  )).rows[0];
  const previousTables = Array.isArray(previousSnapshot?.tables) ? (previousSnapshot.tables as TableSnapshot[]) : [];
  const changes = diffSnapshots(previousTables, tables);
  const riskLevel = riskLevelForChanges(changes, body.riskLevel);
  const contentDigest = digestContent({ connectorId, tables });
  const snapshotId = newId('cms_', { connectorId, contentDigest });
  const runId = newId('dr_', { connectorId, snapshotId });
  const columnCount = tables.reduce((total, table) => total + table.columns.length, 0);

  return withTransaction(pool, async (client) => {
    await client.query(
      `INSERT INTO connector_metadata_snapshots
         (id, connector_id, snapshot_version, tables, table_count, column_count, content_digest, created_by)
       VALUES ($1,$2,COALESCE((SELECT MAX(snapshot_version)+1 FROM connector_metadata_snapshots WHERE connector_id=$2),1),$3::jsonb,$4,$5,$6,$7)`,
      [snapshotId, connectorId, JSON.stringify(tables), tables.length, columnCount, contentDigest, actor.actorId],
    );
    const run = (await client.query(
      `INSERT INTO connector_discovery_runs
         (id, tenant_id, connector_id, status, previous_snapshot_id, snapshot_id, diff, external_system_called, environment_class, created_by, finished_at)
       VALUES ($1,$2,$3,'COMPLETED',$4,$5,$6::jsonb,false,'E0',$7,now())
       RETURNING *`,
      [runId, connector.tenant_id ?? 'default', connectorId, previousSnapshot?.id ?? null, snapshotId,
        JSON.stringify({ changes, added: changes.filter((c) => c.changeType === 'COLUMN_ADDED').length, removed: changes.filter((c) => c.changeType === 'COLUMN_REMOVED').length, modified: changes.filter((c) => c.changeType === 'COLUMN_MODIFIED').length }), actor.actorId],
    )).rows[0];
    const proposal = await createProposalFromDiff(client, {
      tenantId: connector.tenant_id ?? 'default',
      connectorId,
      discoveryRunId: runId,
      changes,
      riskLevel,
      baseAssetId: typeof body.baseAssetId === 'string' ? body.baseAssetId : null,
      baseVersionId: typeof body.baseVersionId === 'string' ? body.baseVersionId : null,
      createdBy: actor.actorId,
    });
    return discoveryRunView(run, [proposal]);
  });
}

/** `GET /api/v1/discovery-runs/:id` */
export async function getDiscoveryRun(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'discovery_run', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const run = (await pool.query('SELECT * FROM connector_discovery_runs WHERE id=$1', [String(req.params.id)])).rows[0];
  if (!run) throw assetDenialError(404, 'DISCOVERY_RUN_NOT_FOUND', 'discovery run not found', ctx, scope?.[0] ?? 'unknown');
  if (scope !== null && !scope.includes(run.tenant_id)) throw assetDenialError(404, 'DISCOVERY_RUN_NOT_FOUND', 'discovery run not found', ctx, run.tenant_id);
  const proposals = (await pool.query('SELECT * FROM connector_change_proposals WHERE discovery_run_id=$1 ORDER BY created_at', [run.id])).rows;
  return discoveryRunView(run, proposals.map((row) => proposalView(row)));
}
