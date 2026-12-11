/**
 * EAAGP-001 S3 发现差异建议与人工采纳（ChangeProposal）。
 *
 * 规则（adr-contract-drafts.md D-AST-06 决策 4）：
 *   - 发现只写 ChangeProposal，绝不直接修改已冻结资产／AssetVersion；
 *   - 采纳必须人工触发，且只创建一个普通 AssetDraft（未冻结），仍走既有冻结与评估门禁；
 *   - 风险等级由 LOW→HIGH 提升时需要管理员审批，并触发 Tool 评估失效重评；
 *   - 不发起真实外部调用：E0 固定夹具写 `externalSystemCalled=false`。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetDenialError, assetError, assetTenantScope,
} from '../assets/identity.js';
import {
  assertConsumableVersion, auditSuccess, bodyOf, iso, newId, ownedAsset, queryOf, withTransaction,
} from '../slices/shared.js';
import { invalidateToolEvaluationsForConnector } from './reevaluation-service.js';
import { requireHighRiskApproval } from './tool-service.js';

const PROPOSAL_CTX: AssetRouteContext = { action: ASSET_ACTIONS.connectorAcceptProposal, resourceType: 'change_proposal' };

export function proposalView(row: any): Record<string, unknown> {
  return {
    proposalId: row.id,
    tenantId: row.tenant_id,
    connectorId: row.connector_id,
    discoveryRunId: row.discovery_run_id ?? null,
    proposalType: row.proposal_type,
    changes: row.changes ?? [],
    status: row.status,
    riskLevel: row.risk_level,
    previousRiskLevel: row.previous_risk_level,
    riskDelta: row.risk_delta,
    suggestedAction: row.suggested_action,
    baseAssetId: row.base_asset_id ?? null,
    baseVersionId: row.base_version_id ?? null,
    acceptedDraftId: row.accepted_draft_id ?? null,
    acceptedBy: row.accepted_by ?? null,
    acceptedAt: iso(row.accepted_at),
    validationId: row.validation_id ?? null,
    reevaluationEventId: row.reevaluation_event_id ?? null,
    revision: Number(row.revision ?? 1),
    createdBy: row.created_by ?? null,
    createdAt: iso(row.created_at),
    reason: row.reason ?? null,
  };
}

function riskRank(value: unknown): number {
  const normalized = String(value ?? 'LOW').toUpperCase();
  return normalized === 'HIGH' ? 3 : normalized === 'MEDIUM' ? 2 : 1;
}

/** 由发现运行创建 Proposal（discovery-service 事务内调用）。 */
export async function createProposalFromDiff(
  db: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> },
  input: {
    tenantId: string;
    connectorId: string;
    discoveryRunId: string;
    changes: unknown[];
    riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
    baseAssetId?: string | null;
    baseVersionId?: string | null;
    createdBy: string | null;
  },
): Promise<Record<string, unknown>> {
  const previous = (await db.query(
    'SELECT risk_level FROM connector_change_proposals WHERE connector_id=$1 ORDER BY created_at DESC LIMIT 1',
    [input.connectorId],
  )).rows[0];
  const previousRisk = (previous?.risk_level as 'LOW' | 'MEDIUM' | 'HIGH' | undefined) ?? 'LOW';
  const delta = riskRank(input.riskLevel) > riskRank(previousRisk) ? 'INCREASED' : riskRank(input.riskLevel) < riskRank(previousRisk) ? 'DECREASED' : 'UNCHANGED';
  const id = newId('chg_', { connectorId: input.connectorId, discoveryRunId: input.discoveryRunId });
  const inserted = (await db.query(
    `INSERT INTO connector_change_proposals
       (id, tenant_id, connector_id, discovery_run_id, proposal_type, changes, status, risk_level, previous_risk_level,
        risk_delta, suggested_action, base_asset_id, base_version_id, created_by)
     VALUES ($1,$2,$3,$4,'schema_diff',$5::jsonb,'pending',$6,$7,$8,$9,$10,$11,$12)
     RETURNING *`,
    [
      id, input.tenantId, input.connectorId, input.discoveryRunId, JSON.stringify(input.changes), input.riskLevel,
      previousRisk, delta, input.changes.length ? 'CREATE_NEW_DRAFT' : 'NONE', input.baseAssetId ?? null,
      input.baseVersionId ?? null, input.createdBy,
    ],
  )).rows[0];
  return proposalView(inserted);
}

async function loadProposal(pool: Pool, proposalId: string, scope: string[] | null, ctx: AssetRouteContext): Promise<any> {
  const row = (await pool.query('SELECT * FROM connector_change_proposals WHERE id=$1', [proposalId])).rows[0];
  if (!row) throw assetDenialError(404, 'PROPOSAL_NOT_FOUND', 'change proposal not found', ctx, scope?.[0] ?? 'unknown');
  if (scope !== null && !scope.includes(row.tenant_id ?? 'default')) {
    throw assetDenialError(404, 'PROPOSAL_NOT_FOUND', 'change proposal not found', ctx, row.tenant_id ?? 'unknown');
  }
  return row;
}

/** `GET /api/v1/proposals/:id` */
export async function getProposal(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const ctx: AssetRouteContext = { ...PROPOSAL_CTX, action: ASSET_ACTIONS.assetRead, resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  const row = await loadProposal(pool, String(req.params.id), scope, ctx);
  return proposalView(row);
}

/**
 * `POST /api/v1/proposals/:id/accept`
 * body：`{assetId, draftId?, baseVersionId?, highRiskApproved?: true}`
 */
export async function acceptProposal(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const proposalId = String(req.params.id);
  const ctx: AssetRouteContext = { ...PROPOSAL_CTX, resourceId: proposalId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const proposal = await loadProposal(pool, proposalId, scope, ctx);
  if (proposal.status === 'rejected') throw assetError(409, 'PROPOSAL_REJECTED', 'a rejected proposal cannot be accepted');
  if (proposal.accepted_draft_id) {
    return {
      ...proposalView(proposal),
      draftId: proposal.accepted_draft_id,
      assetId: proposal.base_asset_id ?? null,
      idempotentReplay: true,
      frozenVersionCreated: false,
    };
  }
  const assetId = typeof body.assetId === 'string' && body.assetId.trim() ? body.assetId.trim() : proposal.base_asset_id;
  if (!assetId) throw assetError(422, 'PROPOSAL_ASSET_REQUIRED', 'assetId is required to adopt a proposal without a base asset');
  const asset = await ownedAsset(pool, assetId, scope, ctx, ['tool', 'schema']);
  if (proposal.base_asset_id && proposal.base_asset_id !== assetId) {
    throw assetError(422, 'PROPOSAL_BASE_ASSET_MISMATCH', 'proposal base asset does not match the target asset', { baseAssetId: proposal.base_asset_id, assetId });
  }
  if (proposal.risk_level === 'HIGH') requireHighRiskApproval(req, ctx);
  let baseVersionId: string | null = typeof body.baseVersionId === 'string' ? body.baseVersionId : proposal.base_version_id ?? null;
  if (baseVersionId) {
    const base = (await pool.query('SELECT av.id, av.asset_id, av.status FROM asset_version av WHERE av.id=$1', [baseVersionId])).rows[0];
    if (!base || base.asset_id !== asset.id) throw assetError(422, 'PROPOSAL_BASE_VERSION_INVALID', 'baseVersionId must be an existing version of the target asset');
    if (base.status === 'DEPRECATED') throw assetError(409, 'ASSET_VERSION_DEPRECATED', `base version ${baseVersionId} is deprecated`);
    assertConsumableVersion(base);
  } else if (asset.current_version) {
    baseVersionId = `${asset.id}@${asset.current_version}`;
  }
  const draftId = typeof body.draftId === 'string' && body.draftId.trim() ? body.draftId.trim() : `draft.${proposalId}.${Number(proposal.revision ?? 1)}`;
  const content = {
    schema: {
      connectorBinding: {
        connectorId: proposal.connector_id,
        discoveryRunId: proposal.discovery_run_id ?? null,
        proposalId,
        adoptedChanges: proposal.changes ?? [],
        riskLevel: proposal.risk_level,
        externalSystemCalled: false,
      },
    },
    deps: [],
    acl: {},
    source: {
      proposalId,
      discoveryRunId: proposal.discovery_run_id ?? null,
      connectorId: proposal.connector_id,
      adoptedAt: new Date().toISOString(),
      externalSystemCalled: false,
      frozen: false,
    },
  };
  const actor = req?.auth?.userId ?? 'dev';
  return withTransaction(pool, async (client) => {
    const current = (await client.query('SELECT * FROM connector_change_proposals WHERE id=$1 FOR UPDATE', [proposalId])).rows[0];
    if (current?.accepted_draft_id) {
      return {
        ...proposalView(current),
        draftId: current.accepted_draft_id,
        assetId: current.base_asset_id ?? asset.id,
        idempotentReplay: true,
        frozenVersionCreated: false,
      };
    }
    const draft = (await client.query(
      `INSERT INTO asset_drafts (id, asset_id, base_version_id, content, revision, updated_by)
       VALUES ($1,$2,$3,$4::jsonb,1,$5)
       ON CONFLICT (id) DO NOTHING
       RETURNING *`,
      [draftId, asset.id, baseVersionId, JSON.stringify(content), actor],
    )).rows[0] ?? (await client.query('SELECT * FROM asset_drafts WHERE id=$1', [draftId])).rows[0];
    if (!draft || draft.asset_id !== asset.id) throw assetError(409, 'PROPOSAL_DRAFT_CONFLICT', 'draftId already exists for another asset');
    const updated = (await client.query(
      `UPDATE connector_change_proposals
          SET status='accepted', accepted_draft_id=$2, accepted_by=$3, accepted_at=now(),
              revision=revision+1, decided_by=$3, decided_at=now(), reason=$4
        WHERE id=$1 AND accepted_draft_id IS NULL
        RETURNING *`,
      [proposalId, draft.id, actor, typeof body.reason === 'string' ? body.reason.slice(0, 500) : 'adopted as new draft'],
    )).rows[0];
    if (!updated) {
      const replay = (await client.query('SELECT * FROM connector_change_proposals WHERE id=$1', [proposalId])).rows[0];
      return {
        ...proposalView(replay),
        draftId: replay.accepted_draft_id ?? null,
        assetId: asset.id,
        idempotentReplay: true,
        frozenVersionCreated: false,
      };
    }
    let invalidation: Record<string, unknown> | null = null;
    if (updated.risk_level === 'HIGH' || updated.risk_delta === 'INCREASED') {
      invalidation = await invalidateToolEvaluationsForConnector(client, {
        tenantId: asset.tenant_id,
        connectorId: updated.connector_id,
        reasonCode: updated.risk_level === 'HIGH' ? 'RISK_LEVEL_INCREASED' : 'DISCOVERY_CHANGE_ADOPTED',
        requestId: String(req?.id ?? 'proposal-accept'),
      });
    }
    const handoffPayload = { proposalId, draftId: draft.id, assetId: asset.id, riskLevel: updated.risk_level, changes: updated.changes ?? [], frozenVersionCreated: false };
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.connectorAcceptProposal,
      resourceType: 'change_proposal',
      resourceId: proposalId,
      reasonCode: 'PROPOSAL_ACCEPTED',
      payload: handoffPayload,
    });
    return {
      ...proposalView(updated),
      draftId: draft.id,
      assetId: asset.id,
      assetDraft: draft,
      frozenVersionCreated: false,
      externalSystemCalled: false,
      invalidation,
      handoffDigest: digestContent(handoffPayload),
    };
  });
}
