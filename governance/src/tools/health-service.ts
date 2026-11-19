/**
 * EAAGP-001 S3 分层健康（config／connectivity／auth／capability／runtime）。
 *
 * 设计依据：implementation-slices.md S3「分层健康」、D-AST-06 决策 3「健康分配置、连通、认证、
 * 能力和真实调用，快照带 environmentClass」。
 *
 * 本卡只落固定夹具健康快照（`externalSystemCalled=false`，environmentClass=E0）；
 * runtime 层没有真实执行证据时一律 UNKNOWN，不用“无证据”推导 HEALTHY。
 */
import type { Pool } from 'pg';
import {
  ASSET_ACTIONS, AssetRouteContext, assetDenialError, assetError, assetTenantScope, actorOf,
} from '../assets/identity.js';
import { auditSuccess, bodyOf, iso, newId, ownedAsset, queryOf, withTransaction } from '../slices/shared.js';

const HEALTH_LAYERS = Object.freeze(['config', 'connectivity', 'auth', 'capability', 'runtime'] as const);
const HEALTH_STATUSES = Object.freeze(['HEALTHY', 'DEGRADED', 'UNHEALTHY', 'UNKNOWN'] as const);

export interface HealthLayerView {
  layer: string;
  status: string;
  reason: string | null;
  environmentClass: string;
  externalSystemCalled: boolean;
  checkedAt: string | null;
}

function layerView(row: any): HealthLayerView {
  return {
    layer: row.layer,
    status: row.status,
    reason: row.reason ?? null,
    environmentClass: row.environment_class,
    externalSystemCalled: row.external_system_called,
    checkedAt: iso(row.checked_at),
  };
}

function byLayer(rows: any[]): Map<string, any> {
  const map = new Map<string, any>();
  for (const row of rows) if (!map.has(row.layer)) map.set(row.layer, row);
  return map;
}

function aggregate(layers: Map<string, any>, subject: string): { status: string; reason: string | null; layers: HealthLayerView[] } {
  const rows = [...layers.values()];
  if (!rows.length) return { status: 'UNKNOWN', reason: `no health evidence for ${subject}`, layers: [] };
  const ordered = HEALTH_LAYERS.map((layer) => layers.get(layer)).filter(Boolean).map(layerView);
  const statuses = rows.map((row) => String(row.status));
  const status = statuses.includes('UNHEALTHY') ? 'UNHEALTHY'
    : statuses.includes('DEGRADED') ? 'DEGRADED'
      : statuses.includes('HEALTHY') ? 'HEALTHY' : 'UNKNOWN';
  const reasons = rows.filter((row) => row.reason).map((row) => `${row.layer}:${row.reason}`);
  return { status, reason: reasons.length ? reasons.join('; ') : null, layers: ordered };
}

async function loadTool(pool: Pool, req: any, ctx: AssetRouteContext): Promise<{ asset: any; scope: string[] | null }> {
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const asset = await ownedAsset(pool, String(req.params.id), scope, ctx, ['tool']);
  return { asset, scope };
}

/** `GET /api/v1/tools/:id/health`：connector / tool / runtime 三层聚合。 */
export async function getToolHealth(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'tool', resourceId: String(req.params.id) };
  const { asset } = await loadTool(pool, req, ctx);
  const toolRows = (await pool.query(
    `SELECT DISTINCT ON (layer) * FROM asset_health_snapshots
      WHERE subject_type='tool' AND subject_id=$1 ORDER BY layer, checked_at DESC`,
    [asset.id],
  )).rows;
  const connectorRows = (await pool.query(
    `SELECT DISTINCT ON (layer) * FROM asset_health_snapshots
      WHERE subject_type='connector' AND subject_id IN (
        SELECT DISTINCT connector_id FROM tool_runtime_bindings WHERE tool_asset_id=$1
      ) ORDER BY layer, checked_at DESC`,
    [asset.id],
  )).rows;
  const runtimeRows = (await pool.query(
    `SELECT DISTINCT ON (layer) * FROM asset_health_snapshots
      WHERE subject_type='runtime' AND subject_id=$1 ORDER BY layer, checked_at DESC`,
    [asset.id],
  )).rows;
  const connector = aggregate(byLayer(connectorRows), 'connector');
  const tool = aggregate(byLayer(toolRows), 'tool');
  const runtime = aggregate(byLayer(runtimeRows), 'runtime');
  return {
    toolAssetId: asset.id,
    connector: { status: connector.status, reason: connector.reason, lastCheck: connector.layers[0]?.checkedAt ?? null },
    tool: { status: tool.status, reason: tool.reason, lastCheck: tool.layers[0]?.checkedAt ?? null },
    runtime: { status: runtime.status, reason: runtime.layers.length ? runtime.reason : 'no recent execution', lastCheck: runtime.layers[0]?.checkedAt ?? null },
    layers: { connector: connector.layers, tool: tool.layers, runtime: runtime.layers },
    environmentClass: 'E0',
    externalSystemCalled: false,
    generatedAt: new Date().toISOString(),
  };
}

/** `GET /api/v1/connectors/:id/health-layers`：connector 侧分层健康。 */
export async function getConnectorHealth(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'connector', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const connector = (await pool.query('SELECT * FROM connector WHERE id=$1', [String(req.params.id)])).rows[0];
  if (!connector) throw assetDenialError(404, 'CONNECTOR_NOT_FOUND', 'connector not found', ctx, scope?.[0] ?? 'unknown');
  if (scope !== null && !scope.includes(connector.tenant_id ?? 'default')) throw assetDenialError(404, 'CONNECTOR_NOT_FOUND', 'connector not found', ctx, connector.tenant_id ?? 'unknown');
  const rows = (await pool.query(
    `SELECT DISTINCT ON (layer) * FROM asset_health_snapshots
      WHERE subject_type='connector' AND subject_id=$1 ORDER BY layer, checked_at DESC`,
    [connector.id],
  )).rows;
  const legacy = (await pool.query(
    'SELECT status, latency_ms, error, checked_at FROM connector_health_snapshots WHERE connector_id=$1 ORDER BY checked_at DESC LIMIT 1',
    [connector.id],
  )).rows[0];
  const aggregateView = aggregate(byLayer(rows), 'connector');
  return {
    connectorId: connector.id,
    status: aggregateView.status,
    reason: aggregateView.reason,
    lastCheck: legacy?.checked_at ? iso(legacy.checked_at) : aggregateView.layers[0]?.checkedAt ?? null,
    latencyMs: legacy?.latency_ms ?? null,
    legacyError: legacy?.error ?? null,
    layers: aggregateView.layers,
    environmentClass: 'E0',
    externalSystemCalled: false,
  };
}

/** `POST /api/v1/tools/:id/health-checks`：记录固定夹具分层健康（E0）。 */
export async function recordToolHealth(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.toolEvaluate, resourceType: 'tool', resourceId: String(req.params.id) };
  const { asset } = await loadTool(pool, req, ctx);
  if (!Array.isArray(body.layers) || !body.layers.length) throw assetError(422, 'HEALTH_LAYERS_REQUIRED', 'layers must be a non-empty array');
  if (body.layers.length > 20) throw assetError(422, 'HEALTH_LAYERS_TOO_LARGE', 'at most 20 layers per snapshot');
  if (body.mode === 'live' || body.externalSystemCalled === true) {
    throw assetError(501, 'HEALTH_EXTERNAL_NOT_CONFIGURED', 'real external health probes are not available in this card; record an E0 fixture');
  }
  const actor = actorOf(req);
  const normalized = (body.layers as any[]).map((layer: any) => {
    if (!layer || typeof layer !== 'object') throw assetError(422, 'HEALTH_LAYER_INVALID', 'each layer must be an object');
    const name = String(layer.layer ?? '').trim().toLowerCase();
    if (!(HEALTH_LAYERS as readonly string[]).includes(name)) throw assetError(422, 'HEALTH_LAYER_INVALID', `layer must be one of ${HEALTH_LAYERS.join('/')}`);
    const status = String(layer.status ?? '').trim().toUpperCase();
    if (!(HEALTH_STATUSES as readonly string[]).includes(status)) throw assetError(422, 'HEALTH_STATUS_INVALID', `status must be one of ${HEALTH_STATUSES.join('/')}`);
    return { layer: name, status, reason: typeof layer.reason === 'string' ? layer.reason.slice(0, 300) : null };
  });
  return withTransaction(pool, async (client) => {
    const inserted = [];
    for (const layer of normalized) {
      inserted.push((await client.query(
        `INSERT INTO asset_health_snapshots
           (id, tenant_id, subject_type, subject_id, layer, status, reason, environment_class, external_system_called, details, created_by)
         VALUES ($1,$2,'tool',$3,$4,$5,$6,'E0',false,$7::jsonb,$8) RETURNING *`,
        [newId('ahs_'), asset.tenant_id, asset.id, layer.layer, layer.status, layer.reason, JSON.stringify({ mode: 'fixture' }), actor.actorId],
      )).rows[0]);
    }
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.toolEvaluate,
      resourceType: 'asset_health_snapshot',
      resourceId: asset.id,
      reasonCode: 'TOOL_HEALTH_RECORDED',
      payload: { toolAssetId: asset.id, layers: normalized },
    });
    return {
      toolAssetId: asset.id,
      snapshots: inserted.map(layerView),
      environmentClass: 'E0',
      externalSystemCalled: false,
    };
  });
}
