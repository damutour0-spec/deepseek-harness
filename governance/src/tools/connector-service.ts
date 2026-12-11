/**
 * EAAGP-001 S3 Connector 元数据与秘密引用策略。
 *
 * 复用 `connector` 表（studio-backends 已建 secret_ref / tenant_id / config 等列），本服务只：
 *   - 以 tenant scope 做归属校验（跨租户 404 投影）；
 *   - 对外只返回 secretRef 掩码与策略事实，绝不返回 `secret_ref` / `endpoint` 原文；
 *   - 风险级别提升为 HIGH 时要求管理员审批，并使该 Connector 上的 Tool 评估失效（重评）。
 */
import type { Pool } from 'pg';
import {
  ASSET_ACTIONS, AssetRouteContext, assetDenialError, assetError, assetTenantScope, hasActionGrant,
} from '../assets/identity.js';
import {
  asObject, auditSuccess, bodyOf, iso, queryOf, requireBodyTenant, withTransaction,
} from '../slices/shared.js';
import { invalidateToolEvaluationsForConnector } from './reevaluation-service.js';
import { findSecretMaterial, maskSecretRef, secretRefView, SECRET_REF_SCHEMES, validateSecretRef } from './secret-policy.js';
import { normalizeRiskLevel, requireHighRiskApproval } from './tool-service.js';

const CONNECTOR_CTX: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'connector' };

export function connectorView(row: any, projection: { includeEndpoint?: boolean; includeSecretRef?: boolean } = {}): Record<string, unknown> {
  const endpointRef = projection.includeEndpoint ? (typeof row.endpoint_ref === 'string' ? row.endpoint_ref : null) : null;
  const secret = projection.includeSecretRef
    ? { ...secretRefView(row.secret_ref), secretRefVisible: true }
    : {
      secretRef: null,
      secretRefMasked: true,
      secretRefRedacted: true,
      secretMaterialStored: false,
      secretRefPolicy: 'reference-only',
      secretRefVisible: false,
    };
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    tenantId: row.tenant_id,
    status: row.status,
    description: row.description ?? null,
    dataScope: row.data_scope ?? {},
    riskLevel: row.risk_level ?? 'LOW',
    revision: Number(row.revision ?? 1),
    migrationSource: row.migration_source ?? 'native',
    endpointConfigured: Boolean(row.endpoint || row.endpoint_ref),
    endpointRef,
    endpointRedacted: !projection.includeEndpoint,
    ...secret,
    updatedAt: iso(row.updated_at),
    lastSeen: iso(row.last_seen),
  };
}

function connectorProjection(req: any): { includeEndpoint: boolean; includeSecretRef: boolean } {
  return {
    includeEndpoint: hasActionGrant(req, ASSET_ACTIONS.connectorReadEndpoint),
    includeSecretRef: hasActionGrant(req, ASSET_ACTIONS.secretRefRead),
  };
}

async function loadOwnedConnector(pool: Pool, connectorId: string, scope: string[] | null, ctx: AssetRouteContext): Promise<any> {
  const row = (await pool.query('SELECT * FROM connector WHERE id=$1', [connectorId])).rows[0];
  if (!row) throw assetDenialError(404, 'CONNECTOR_NOT_FOUND', 'connector not found', ctx, scope?.[0] ?? 'unknown');
  if (scope !== null && !scope.includes(row.tenant_id ?? 'default')) {
    throw assetDenialError(404, 'CONNECTOR_NOT_FOUND', 'connector not found', ctx, row.tenant_id ?? 'unknown');
  }
  return row;
}

/** `GET /api/v1/connectors/:id/details` */
export async function getConnectorDetails(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const ctx: AssetRouteContext = { ...CONNECTOR_CTX, resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const row = await loadOwnedConnector(pool, String(req.params.id), scope, ctx);
  const health = (await pool.query(
    `SELECT DISTINCT ON (layer) layer, status, reason, environment_class, external_system_called, checked_at
       FROM asset_health_snapshots WHERE subject_type='connector' AND subject_id=$1
      ORDER BY layer, checked_at DESC`,
    [row.id],
  )).rows;
  return {
    ...connectorView(row, connectorProjection(req)),
    health: health.map((item) => ({
      layer: item.layer,
      status: item.status,
      reason: item.reason ?? null,
      environmentClass: item.environment_class,
      externalSystemCalled: item.external_system_called,
      checkedAt: iso(item.checked_at),
    })),
  };
}

/** `PUT /api/v1/connectors/:id/details`：元数据与 secretRef 引用更新（不保存秘密原文）。 */
export async function updateConnectorDetails(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.definitionUpdate, resourceType: 'connector', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const row = await loadOwnedConnector(pool, String(req.params.id), scope, ctx);
  requireBodyTenant(body, scope);
  const secrets = findSecretMaterial(body);
  if (secrets.length) throw assetError(422, 'SECRET_MATERIAL_FORBIDDEN', `secret material is not accepted at ${secrets.join(', ')}`);
  if (!Number.isInteger(body.revision) || body.revision < 1) throw assetError(400, 'CONNECTOR_REVISION_REQUIRED', 'revision is required');
  const nextRisk = body.riskLevel === undefined ? row.risk_level ?? 'LOW' : normalizeRiskLevel(body.riskLevel);
  const riskIncreased = riskRank(nextRisk) > riskRank(row.risk_level ?? 'LOW');
  const highRiskApprover = nextRisk === 'HIGH' && riskIncreased ? requireHighRiskApproval(req, ctx) : null;
  let secretRef = row.secret_ref ?? null;
  if (body.secretRef !== undefined) {
    if (body.secretRef === null || body.secretRef === '') secretRef = null;
    else secretRef = validateSecretRef(body.secretRef).ref;
  }
  const dataScope = body.dataScope === undefined ? row.data_scope ?? {} : asObject(body.dataScope, 'CONNECTOR_DATA_SCOPE_INVALID', 'dataScope');
  const endpointRef = body.endpointRef === undefined ? row.endpoint_ref ?? null : (typeof body.endpointRef === 'string' && body.endpointRef.trim() ? body.endpointRef.trim() : null);
  const description = body.description === undefined ? row.description ?? null : (typeof body.description === 'string' ? body.description.trim().slice(0, 1000) : null);

  return withTransaction(pool, async (client) => {
    const updated = (await client.query(
      `UPDATE connector
          SET data_scope=$3::jsonb, risk_level=$4, secret_ref=$5, endpoint_ref=$6, description=$7,
              revision=revision+1, updated_by=$8, updated_at=now()
        WHERE id=$1 AND revision=$2
        RETURNING *`,
      [row.id, body.revision, JSON.stringify(dataScope), nextRisk, secretRef, endpointRef, description, req?.auth?.userId ?? 'dev'],
    )).rows[0];
    if (!updated) throw assetError(409, 'CONNECTOR_REVISION_CONFLICT', 'the connector was modified by another writer; reload and retry');
    let invalidation: Record<string, unknown> | null = null;
    if (riskIncreased || (body.secretRef !== undefined && secretRef !== row.secret_ref)) {
      invalidation = await invalidateToolEvaluationsForConnector(client, {
        tenantId: row.tenant_id ?? 'default',
        connectorId: row.id,
        reasonCode: nextRisk === 'HIGH' || riskIncreased ? 'RISK_LEVEL_INCREASED' : 'SECRET_REFERENCE_CHANGED',
        requestId: String(req?.id ?? 'connector-update'),
      });
    }
    await auditSuccess(client, req, {
      tenantId: row.tenant_id ?? 'default',
      action: ASSET_ACTIONS.definitionUpdate,
      resourceType: 'connector',
      resourceId: row.id,
      reasonCode: 'CONNECTOR_UPDATED',
      payload: { connectorId: row.id, riskLevel: nextRisk, previousRiskLevel: row.risk_level, secretRefChanged: secretRef !== row.secret_ref, dataScopeDigest: maskSecretRef(JSON.stringify(dataScope)), highRiskApprover },
    });
    return { ...connectorView(updated, connectorProjection(req)), highRiskApprover, invalidation };
  });
}

/** `GET /api/v1/connectors/:id/secret-policy`：只返回策略与示例，不返回任何引用原文。 */
export async function getConnectorSecretPolicy(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const ctx: AssetRouteContext = { ...CONNECTOR_CTX, resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const row = await loadOwnedConnector(pool, String(req.params.id), scope, ctx);
  return {
    connectorId: row.id,
    tenantId: row.tenant_id ?? 'default',
    allowedSchemes: SECRET_REF_SCHEMES,
    referenceOnly: true,
    secretMaterialStored: false,
    rawSecretReadable: false,
    maskedExample: 'vault://****/example',
    ...(connectorProjection(req).includeSecretRef
      ? { ...secretRefView(row.secret_ref), secretRefVisible: true }
      : { secretRef: null, secretRefMasked: true, secretRefRedacted: true, secretMaterialStored: false, secretRefPolicy: 'reference-only', secretRefVisible: false }),
  };
}

function riskRank(value: unknown): number {
  const normalized = String(value ?? 'LOW').toUpperCase();
  return normalized === 'HIGH' ? 3 : normalized === 'MEDIUM' ? 2 : 1;
}
