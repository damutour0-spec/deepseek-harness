/**
 * EAAGP-001 S3 评估失效与重评编排（Reevaluation service）。
 *
 * 语义（adr-contract-drafts.md D-AST-06 决策 5／评估失效事件）：
 *   - Connector 风险提升、secretRef 变化、runtimeBinding／Schema 变化使既有 Tool 评估失效；
 *   - 失效只把评估状态置为 INVALIDATED 并追加审计事件，不改写历史评估/版本；
 *   - 重评需要显式 `POST /tools/:id/reevaluate` 与新的 PASSED 评估；HIGH 风险还需管理员审批。
 * 本模块不发起任何真实外部调用。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import { auditAssetAllow, AssetAuditDb } from '../assets/audit-service.js';
import {
  actorOf, ASSET_ACTIONS, AssetRouteContext, assertActionGrant, assetError, assetTenantScope, requestIdOf,
} from '../assets/identity.js';
import { bodyOf, iso, queryOf, withTransaction } from '../slices/shared.js';
import { ownedAsset } from '../slices/shared.js';
import { requireHighRiskApproval } from './tool-service.js';

export const REEVALUATION_ALGORITHM_VERSION = 'asset-reevaluation-v1';

/** Connector 级别失效：使该连接器上所有未失效 Tool 绑定进入重评。 */
export async function invalidateToolEvaluationsForConnector(
  db: AssetAuditDb,
  input: { tenantId: string; connectorId: string; reasonCode: string; requestId: string },
): Promise<Record<string, unknown>> {
  const rows = (await db.query(
    `SELECT * FROM tool_runtime_bindings
      WHERE connector_id=$1 AND evaluation_status <> 'INVALIDATED'
      ORDER BY created_at`,
    [input.connectorId],
  )).rows;
  const eventIds: string[] = [];
  for (const binding of rows) {
    const payload = {
      versionId: binding.tool_version_id,
      reasonCode: input.reasonCode,
      previousEvaluationId: binding.last_evaluation_id ?? null,
      inputDigest: binding.input_digest,
      requiredAction: 'reevaluate_and_approve',
      requestId: input.requestId,
    };
    const event = await auditAssetAllow(db, {
      tenantId: input.tenantId,
      action: ASSET_ACTIONS.toolEvaluate,
      resourceType: 'tool_runtime_binding',
      resourceId: binding.id,
      outcome: 'ACCEPTED',
      safeReasonCode: input.reasonCode,
      actorType: 'service',
      actorId: 'asset-reevaluation',
      requestId: input.requestId,
      payload,
      payloadHash: digestContent(payload),
      classification: 'internal',
    });
    eventIds.push(event.eventId);
  }
  if (rows.length) {
    await db.query(
      `UPDATE tool_runtime_bindings
          SET evaluation_status='INVALIDATED', evaluation_invalidated_at=now(),
              evaluation_invalidated_reason=$2, revision=revision+1, updated_at=now()
        WHERE connector_id=$1 AND evaluation_status <> 'INVALIDATED'`,
      [input.connectorId, input.reasonCode],
    );
  }
  return {
    connectorId: input.connectorId,
    invalidatedBindings: rows.map((row) => row.id),
    requiredAction: 'reevaluate_and_approve',
    eventIds,
    algorithmVersion: REEVALUATION_ALGORITHM_VERSION,
  };
}

/** `POST /api/v1/tools/:id/reevaluate`：显式触发失效／重评（不自动批准）。 */
export async function reevaluateTool(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const toolId = String(req.params.id);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.toolEvaluate, resourceType: 'tool', resourceId: toolId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const asset = await ownedAsset(pool, toolId, scope, ctx, ['tool']);
  const reasonCode = typeof body.reasonCode === 'string' && body.reasonCode.trim() ? body.reasonCode.trim().toUpperCase() : 'MANUAL_REEVALUATION';
  if (!/^[A-Z][A-Z0-9_]{2,63}$/.test(reasonCode)) throw assetError(422, 'TOOL_REEVALUATION_REASON_INVALID', 'reasonCode must be an upper-case machine code');
  const highRiskApprover = body.riskLevel === 'HIGH' ? requireHighRiskApproval(req, ctx) : null;
  const actor = actorOf(req);
  return withTransaction(pool, async (client) => {
    const bindings = (await client.query(
      `SELECT * FROM tool_runtime_bindings WHERE tool_asset_id=$1 AND evaluation_status <> 'INVALIDATED' FOR UPDATE`,
      [asset.id],
    )).rows;
    const eventIds: string[] = [];
    for (const binding of bindings) {
      const payload = {
        versionId: binding.tool_version_id,
        reasonCode,
        previousEvaluationId: binding.last_evaluation_id ?? null,
        inputDigest: binding.input_digest,
        requiredAction: 'reevaluate_and_approve',
        requestId: requestIdOf(req),
      };
      const event = await auditAssetAllow(client, {
        tenantId: asset.tenant_id,
        action: ASSET_ACTIONS.toolEvaluate,
        resourceType: 'tool_runtime_binding',
        resourceId: binding.id,
        outcome: 'ACCEPTED',
        safeReasonCode: reasonCode,
        actorType: actor.actorType,
        actorId: actor.actorId,
        requestId: requestIdOf(req),
        payload,
        payloadHash: digestContent(payload),
        classification: 'internal',
      });
      eventIds.push(event.eventId);
    }
    if (bindings.length) {
      await client.query(
        `UPDATE tool_runtime_bindings
            SET evaluation_status='INVALIDATED', evaluation_invalidated_at=now(),
                evaluation_invalidated_reason=$2, revision=revision+1, updated_at=now()
          WHERE tool_asset_id=$1 AND evaluation_status <> 'INVALIDATED'`,
        [asset.id, reasonCode],
      );
    }
    return {
      toolAssetId: asset.id,
      state: bindings.length ? 'REEVALUATION_REQUIRED' : 'NO_BINDINGS',
      reasonCode,
      invalidatedBindings: bindings.map((row) => row.id),
      eventIds,
      requiredAction: 'reevaluate_and_approve',
      highRiskApprover,
      evaluatedAt: new Date().toISOString(),
      algorithmVersion: REEVALUATION_ALGORITHM_VERSION,
    };
  });
}

/** `GET /api/v1/tools/:id/reevaluations`：当前需要重评的绑定（只读视图）。 */
export async function listReevaluationState(pool: Pool, req: any): Promise<Record<string, unknown>> {
  assertActionGrant(req, ASSET_ACTIONS.evaluationRead);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.evaluationRead, resourceType: 'tool', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const asset = await ownedAsset(pool, String(req.params.id), scope, ctx, ['tool']);
  const bindings = (await pool.query('SELECT * FROM tool_runtime_bindings WHERE tool_asset_id=$1 ORDER BY created_at DESC', [asset.id])).rows;
  return {
    toolAssetId: asset.id,
    algorithmVersion: REEVALUATION_ALGORITHM_VERSION,
    invalidated: bindings.filter((row) => row.evaluation_status === 'INVALIDATED').map((row) => ({
      bindingId: row.id,
      connectorId: row.connector_id,
      reasonCode: row.evaluation_invalidated_reason,
      invalidatedAt: iso(row.evaluation_invalidated_at),
      requiredAction: 'reevaluate_and_approve',
    })),
    current: bindings.filter((row) => row.evaluation_status === 'CURRENT').map((row) => row.id),
  };
}
