/**
 * EAAGP-001 S3 Tool 元数据与 runtimeBinding（版本固定）。
 *
 * Tool 的身份与内容仍以 `asset_definition` / `asset_version` 为唯一事实源；本服务只增加
 * “Tool 版本 ↔ Connector ↔ Schema 精确版本”的运行时绑定，风险级别与评估状态。
 * 绑定写入要求：Tool 为 tool kind、精确版本可消费、Connector 同租户、Schema 精确版本可见。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import { accessAllows, assetView, isOwnerTenant } from '../assets/access.js';
import {
  actorOf, ASSET_ACTIONS, AssetRouteContext, assertActionGrant, assetDenialError, assetError, assetTenantScope, principalIdOf,
} from '../assets/identity.js';
import {
  asObject, asString, assertConsumableVersion, auditSuccess, bodyOf, iso, newId, ownedAsset,
  parseLimit, queryOf, requireBodyTenant, visibleVersion, withTransaction,
} from '../slices/shared.js';
import { findSecretMaterial } from './secret-policy.js';

const TOOL_DETAILS_CTX: AssetRouteContext = { action: ASSET_ACTIONS.assetRead, resourceType: 'tool' };
const RISK_LEVELS = Object.freeze(['LOW', 'MEDIUM', 'HIGH'] as const);

export function normalizeRiskLevel(raw: unknown, fallback: 'LOW' | 'MEDIUM' | 'HIGH' = 'LOW'): 'LOW' | 'MEDIUM' | 'HIGH' {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw !== 'string') throw assetError(422, 'TOOL_RISK_INVALID', 'riskLevel must be LOW/MEDIUM/HIGH');
  const value = raw.trim().toUpperCase();
  if (!(RISK_LEVELS as readonly string[]).includes(value)) throw assetError(422, 'TOOL_RISK_INVALID', 'riskLevel must be LOW/MEDIUM/HIGH', { riskLevel: raw });
  return value as 'LOW' | 'MEDIUM' | 'HIGH';
}

/** 高风险审批：只认已登记的 ast.highrisk.approve。角色名不能代替该动作。 */
export function requireHighRiskApproval(req: any, _ctx: AssetRouteContext): string {
  if (process.env.AUTH_DISABLED === 'true') return 'auth-disabled';
  try {
    assertActionGrant(req, ASSET_ACTIONS.highRiskApprove);
  } catch (error: any) {
    if (error?.code === 'ACTION_NOT_REGISTERED') throw error;
    throw assetError(403, 'HIGH_RISK_APPROVAL_REQUIRED', 'HIGH risk changes require ast.highrisk.approve', { action: ASSET_ACTIONS.highRiskApprove });
  }
  return principalIdOf(req);
}

export function toolBindingView(row: any): Record<string, unknown> {
  return {
    bindingId: row.id,
    tenantId: row.tenant_id,
    toolAssetId: row.tool_asset_id,
    toolVersionId: row.tool_version_id,
    connectorId: row.connector_id,
    schemaVersionId: row.schema_version_id,
    runtimeBinding: row.runtime_binding ?? {},
    inputDigest: row.input_digest,
    riskLevel: row.risk_level,
    riskRevision: Number(row.risk_revision ?? 1),
    evaluationStatus: row.evaluation_status,
    lastEvaluationId: row.last_evaluation_id ?? null,
    evaluationInvalidatedAt: iso(row.evaluation_invalidated_at),
    evaluationInvalidatedReason: row.evaluation_invalidated_reason ?? null,
    revision: Number(row.revision ?? 1),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

async function toolAssetOr404(pool: Pool, toolId: string, scope: string[] | null, ctx: AssetRouteContext): Promise<any> {
  return ownedAsset(pool, toolId, scope, ctx, ['tool']);
}

async function loadBindingRows(pool: Pool, toolId: string): Promise<any[]> {
  return (await pool.query('SELECT * FROM tool_runtime_bindings WHERE tool_asset_id=$1 ORDER BY created_at DESC', [toolId])).rows;
}

/** `GET /api/v1/tools/:id/details` */
export async function getToolDetails(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const scope = assetTenantScope(req, queryOf(req).tenantId, TOOL_DETAILS_CTX);
  const asset = await toolAssetOr404(pool, String(req.params.id), scope, TOOL_DETAILS_CTX);
  const currentVersionId = asset.current_version ? `${asset.id}@${asset.current_version}` : null;
  const bindings = await loadBindingRows(pool, asset.id);
  const health = (await pool.query(
    `SELECT DISTINCT ON (layer) layer, status, reason, environment_class, external_system_called, checked_at
       FROM asset_health_snapshots WHERE subject_type='tool' AND subject_id=$1
      ORDER BY layer, checked_at DESC`,
    [asset.id],
  )).rows;
  return {
    ...assetView(asset, { accessSource: 'OWNER' }),
    currentVersionId,
    bindings: bindings.map(toolBindingView),
    evaluations: bindings.map((row) => ({
      bindingId: row.id,
      evaluationStatus: row.evaluation_status,
      lastEvaluationId: row.last_evaluation_id ?? null,
      invalidatedAt: iso(row.evaluation_invalidated_at),
      invalidatedReason: row.evaluation_invalidated_reason ?? null,
    })),
    health: health.map((row) => ({
      layer: row.layer,
      status: row.status,
      reason: row.reason ?? null,
      environmentClass: row.environment_class,
      externalSystemCalled: row.external_system_called,
      checkedAt: iso(row.checked_at),
    })),
  };
}

/** `POST /api/v1/tools/:id/bindings` */
export async function createToolBinding(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.toolEvaluate, resourceType: 'tool', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const asset = await toolAssetOr404(pool, String(req.params.id), scope, ctx);
  const secrets = findSecretMaterial(body);
  if (secrets.length) throw assetError(422, 'SECRET_MATERIAL_FORBIDDEN', `secret material is not accepted at ${secrets.join(', ')}`);
  requireBodyTenant(body, scope);

  const connectorId = asString(body.connectorId, 'TOOL_CONNECTOR_REQUIRED', 'connectorId');
  const connector = (await pool.query('SELECT * FROM connector WHERE id=$1', [connectorId])).rows[0];
  if (!connector) throw assetDenialError(404, 'CONNECTOR_NOT_FOUND', 'connector not found', ctx, asset.tenant_id);
  if (!isOwnerTenant(scope, connector.tenant_id)) throw assetDenialError(404, 'CONNECTOR_NOT_FOUND', 'connector not found', ctx, connector.tenant_id);

  const toolVersionId = body.toolVersionId
    ? asString(body.toolVersionId, 'TOOL_VERSION_INVALID', 'toolVersionId')
    : (asset.current_version ? `${asset.id}@${asset.current_version}` : null);
  if (toolVersionId) {
    const row = await visibleVersion(pool, { versionId: toolVersionId, scope, principalId: principalIdOf(req), ctx });
    if (row.row.asset_id !== asset.id) throw assetError(422, 'TOOL_VERSION_MISMATCH', 'toolVersionId does not belong to this tool');
    if (!accessAllows(row, 'ast.version.read')) throw assetDenialError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found', ctx, asset.tenant_id);
    assertConsumableVersion(row.row);
  }

  const schemaVersionId = body.schemaVersionId ? asString(body.schemaVersionId, 'TOOL_SCHEMA_VERSION_REQUIRED', 'schemaVersionId') : null;
  if (schemaVersionId) {
    const schema = await visibleVersion(pool, { versionId: schemaVersionId, scope, principalId: principalIdOf(req), ctx });
    assertConsumableVersion(schema.row);
    if (String(schema.row.kind ?? '').toLowerCase() !== 'schema') throw assetError(422, 'TOOL_SCHEMA_VERSION_INVALID', 'schemaVersionId must reference a schema asset version');
  }

  const runtimeBinding = asObject(body.runtimeBinding ?? { schemaVersionId }, 'TOOL_RUNTIME_BINDING_INVALID', 'runtimeBinding');
  if (schemaVersionId && runtimeBinding.schemaVersionId !== undefined && runtimeBinding.schemaVersionId !== schemaVersionId) {
    throw assetError(422, 'TOOL_RUNTIME_BINDING_INVALID', 'runtimeBinding.schemaVersionId must match schemaVersionId');
  }
  const requestedRisk = normalizeRiskLevel(body.riskLevel, (connector.risk_level ?? 'LOW') as 'LOW' | 'MEDIUM' | 'HIGH');
  const highRiskApprover = requestedRisk === 'HIGH' ? requireHighRiskApproval(req, ctx) : null;
  const inputDigest = digestContent({ toolAssetId: asset.id, toolVersionId, connectorId, schemaVersionId, runtimeBinding });
  const actor = actorOf(req);

  return withTransaction(pool, async (client) => {
    const inserted = (await client.query(
      `INSERT INTO tool_runtime_bindings
         (id, tenant_id, tool_asset_id, tool_version_id, connector_id, schema_version_id, runtime_binding, input_digest, risk_level, risk_revision, evaluation_status, revision, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,1,'PENDING',1,$10)
       ON CONFLICT (tool_version_id, connector_id, input_digest) DO NOTHING
       RETURNING *`,
      [newId('trb_'), asset.tenant_id, asset.id, toolVersionId, connectorId, schemaVersionId, JSON.stringify(runtimeBinding), inputDigest, requestedRisk, actor.actorId],
    )).rows[0];
    if (!inserted) {
      const existing = (await client.query(
        'SELECT * FROM tool_runtime_bindings WHERE tool_version_id IS NOT DISTINCT FROM $1 AND connector_id=$2 AND input_digest=$3',
        [toolVersionId, connectorId, inputDigest],
      )).rows[0];
      return { ...toolBindingView(existing), idempotentReplay: true };
    }
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.toolEvaluate,
      resourceType: 'tool_runtime_binding',
      resourceId: inserted.id,
      reasonCode: 'TOOL_BINDING_CREATED',
      payload: { toolAssetId: asset.id, connectorId, schemaVersionId, riskLevel: requestedRisk, highRiskApprover },
    });
    return { ...toolBindingView(inserted), highRiskApprover };
  });
}

/** `GET /api/v1/tools/:id/evaluations`：绑定状态 + 评估/失效审计事件。 */
export async function listToolEvaluations(pool: Pool, req: any): Promise<Record<string, unknown>> {
  assertActionGrant(req, ASSET_ACTIONS.evaluationRead);
  const scope = assetTenantScope(req, queryOf(req).tenantId, { action: ASSET_ACTIONS.evaluationRead, resourceType: 'tool', resourceId: String(req.params.id) });
  const asset = await toolAssetOr404(pool, String(req.params.id), scope, { action: ASSET_ACTIONS.evaluationRead, resourceType: 'tool', resourceId: String(req.params.id) });
  const bindings = await loadBindingRows(pool, asset.id);
  const events = (await pool.query(
    `SELECT event_id, action, outcome, safe_reason_code, actor_id, resource_id, occurred_at, payload_hash
       FROM asset_audit_event
      WHERE tenant_id=$1 AND action=$2 AND resource_id=$3
      ORDER BY occurred_at DESC LIMIT $4`,
    [asset.tenant_id, ASSET_ACTIONS.toolEvaluate, asset.id, parseLimit(queryOf(req).limit, 50, 200)],
  )).rows;
  return {
    toolAssetId: asset.id,
    bindings: bindings.map(toolBindingView),
    evaluations: events.map((row) => ({
      eventId: row.event_id,
      action: row.action,
      outcome: row.outcome,
      reasonCode: row.safe_reason_code,
      actorId: row.actor_id,
      resourceId: row.resource_id,
      occurredAt: iso(row.occurred_at),
      payloadHash: row.payload_hash,
    })),
  };
}

/** `POST /api/v1/tools/:id/evaluations`：记录一次基于固定夹具或真实证据的评估。 */
export async function recordToolEvaluation(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.toolEvaluate, resourceType: 'tool', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const asset = await toolAssetOr404(pool, String(req.params.id), scope, ctx);
  const evaluationId = asString(body.evaluationId, 'TOOL_EVALUATION_ID_REQUIRED', 'evaluationId', { max: 200 });
  const inputDigest = asString(body.inputDigest, 'TOOL_EVALUATION_DIGEST_REQUIRED', 'inputDigest');
  const result = asString(body.result, 'TOOL_EVALUATION_RESULT_REQUIRED', 'result').toUpperCase();
  if (!['PASSED', 'FAILED'].includes(result)) throw assetError(422, 'TOOL_EVALUATION_RESULT_INVALID', 'result must be PASSED or FAILED');
  const binding = (await pool.query(
    'SELECT * FROM tool_runtime_bindings WHERE tool_asset_id=$1 AND input_digest=$2 ORDER BY created_at DESC LIMIT 1',
    [asset.id, inputDigest],
  )).rows[0];
  if (!binding) throw assetError(422, 'TOOL_EVALUATION_BINDING_MISMATCH', 'inputDigest does not match any runtime binding of this tool');
  const highRiskApprover = binding.risk_level === 'HIGH' && result === 'PASSED' ? requireHighRiskApproval(req, ctx) : null;
  const nextStatus = result === 'PASSED' ? 'CURRENT' : 'INVALIDATED';
  return withTransaction(pool, async (client) => {
    const updated = (await client.query(
      `UPDATE tool_runtime_bindings
          SET evaluation_status=$3, last_evaluation_id=$4,
              evaluation_invalidated_at=CASE WHEN $3='INVALIDATED' THEN now() ELSE NULL END,
              evaluation_invalidated_reason=CASE WHEN $3='INVALIDATED' THEN 'EVALUATION_FAILED' ELSE NULL END,
              revision=revision+1, updated_at=now()
        WHERE id=$1 AND revision=$2
        RETURNING *`,
      [binding.id, Number(body.revision ?? binding.revision), nextStatus, evaluationId],
    )).rows[0];
    if (!updated) throw assetError(409, 'TOOL_BINDING_REVISION_CONFLICT', 'the binding changed; reload before recording an evaluation');
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.toolEvaluate,
      resourceType: 'tool_runtime_binding',
      resourceId: binding.id,
      reasonCode: result === 'PASSED' ? 'TOOL_EVALUATION_PASSED' : 'TOOL_EVALUATION_FAILED',
      payload: { toolAssetId: asset.id, evaluationId, inputDigest, result, highRiskApprover },
    });
    return { ...toolBindingView(updated), evaluationId, result, highRiskApprover };
  });
}
