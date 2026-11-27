/**
 * EAAGP-PHASE2-P1 / P1-3b：Knowledge 版本技术评估门。
 *
 * 为什么不能复用 `POST /api/v1/asset-evaluation-runs`：
 *   既有 `runAssetEvaluation` 以 `digestContent({schema,deps,acl,source})` 作为 `content_digest`，
 *   而 Knowledge v2 契约 §4.3 要求 `content_digest = computeKnowledgeContentDigest(schema)`
 *   （`eaagp.knowledge/v2` 内容摘要，不覆盖信封键）。两者口径不同，直接复用会把合法的
 *   Knowledge 版本判为 `contentDigest=failed`（2026-11-27 C1 执行实测：stored c9f343…，
 *   legacy recomputed 434f413f…）。
 *
 * 与 Ontology 技术评估门同口径（`evaluateOntologyVersion`）：
 *   - 只复核版本自洽性（契约 §4.3 digest / Document Manifest artifact 绑定 / sourceDigest /
 *     文档计数 / 依赖闭包），不执行检索、不触达外部引擎；
 *   - 结果写入既有 `asset_evaluation_runs`（真实执行证据，`content_digest` 必须等于版本权威 digest，
 *     以便既有 `/api/v1/assets/:id/versions/:version/publish` 的同 digest 门禁通过）；
 *   - 通过时把 `asset_version.eval_status` 置 `passed` 并写 `asset_lifecycle_event`
 *     （FROZEN→EVALUATED）+ `asset_audit_event`（`ast.version.evaluate`，同一事务）。
 *
 * 边界：本门不发布资产、不发布 Index Build、不创建 Release/Session/Grant；发布仍走既有
 * `/versions/:version/publish`（要求 passed 评估 + 定义状态推进到 active）。
 */
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { requireAssetPermission, ASSET_V2_ACTIONS } from '../asset-permission.js';
import { recordLifecycleEvent, writeLifecycleAudit } from '../asset-lifecycle.js';
import { assetError } from '../assets/identity.js';
import {
  KNOWLEDGE_SCHEMA_VERSION,
  computeKnowledgeContentDigest,
  computeSourceDigest,
  manifestLinesFromArtifact,
  normalizeKnowledgeContent,
  type KnowledgeManifestLine,
  type NormalizedKnowledgeContent,
} from './knowledge-contract.js';
import { knowledgeTypeCode } from './knowledge-version.js';

export const KNOWLEDGE_EVALUATION_DEFAULT_DATASET = 'knowledge-manifest-selfcheck/v1';
export const KNOWLEDGE_EVALUATION_DEFAULT_GATE = 'knowledge-technical-gate-v1';

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

async function withTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

interface KnowledgeEvaluationCheck {
  key: string;
  passed: boolean;
  evidence?: unknown;
  missing?: unknown;
  warning?: boolean;
}

export interface KnowledgeEvaluateInput {
  versionId: string;
  tenantId: string;
  actorType: string;
  actorId: string;
  requestId: string;
  datasetVersion?: string;
  gateVersion?: string;
  reason?: string | null;
  evaluationId?: string;
}

/**
 * Knowledge 版本技术评估（真实执行 + 结果落库）。
 *
 * 失败也会落一条 `status='failed'` 的评估（证据可审计），不伪造通过；
 * 只有全部非 warning 检查通过才把 `eval_status` 置 `passed`。
 */
export async function evaluateKnowledgeVersion(
  pool: Pool,
  input: KnowledgeEvaluateInput,
): Promise<Record<string, unknown>> {
  const versionId = String(input.versionId ?? '').trim();
  if (!versionId) throw assetError(400, 'ASSET_VERSION_ID_REQUIRED', 'versionId is required');
  const datasetVersion = isNonEmptyString(input.datasetVersion)
    ? input.datasetVersion.trim()
    : KNOWLEDGE_EVALUATION_DEFAULT_DATASET;
  const gateVersion = isNonEmptyString(input.gateVersion)
    ? input.gateVersion.trim()
    : KNOWLEDGE_EVALUATION_DEFAULT_GATE;

  return withTransaction(pool, async (client) => {
    const row = (await client.query(
      `SELECT av.*,
              ad.status AS definition_status, ad.tenant_id AS definition_tenant_id,
              ad.asset_type_code AS definition_asset_type_code, ad.canonical_kind, ad.kind
         FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id
        WHERE av.id=$1 FOR UPDATE`,
      [versionId],
    )).rows[0];
    if (!row || row.definition_tenant_id !== input.tenantId) {
      throw assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
    }
    const typeCode = knowledgeTypeCode({
      asset_type_code: row.asset_type_code,
      canonical_kind: row.definition_asset_type_code ?? row.canonical_kind,
      kind: row.kind,
    });
    if (typeCode !== 'knowledge') {
      throw assetError(422, 'ASSET_TYPE_CONTENT_INVALID', `asset version ${versionId} is not a knowledge version`);
    }
    if (row.status === 'DEPRECATED') {
      throw assetError(409, 'ASSET_VERSION_DEPRECATED', `version ${versionId} is deprecated`);
    }

    const checks: KnowledgeEvaluationCheck[] = [];

    // 1) schema / 契约 §4.3 contentDigest（与存库权威 digest 逐字一致）。
    let content: NormalizedKnowledgeContent | null = null;
    let contentError: string | null = null;
    try {
      content = normalizeKnowledgeContent(row.schema);
    } catch (error: any) {
      contentError = String(error?.message ?? error);
    }
    if (!content) {
      checks.push({ key: 'schema', passed: false, evidence: contentError });
      checks.push({ key: 'contentDigest', passed: false, evidence: null });
    } else {
      const recomputed = computeKnowledgeContentDigest(content);
      checks.push({ key: 'schemaVersion', passed: content.schemaVersion === KNOWLEDGE_SCHEMA_VERSION, evidence: content.schemaVersion });
      checks.push({
        key: 'contentDigest',
        passed: recomputed === row.content_digest,
        evidence: { recomputed, stored: row.content_digest ?? null },
      });
    }

    // 2) Document Manifest artifact 绑定（artifact_id / artifactDigest / NDJSON 字节）。
    const artifact = (await client.query(
      "SELECT * FROM asset_artifact WHERE asset_version_id=$1 AND kind='COMPILED' ORDER BY created_at DESC, artifact_id LIMIT 1",
      [versionId],
    )).rows[0];
    let lines: KnowledgeManifestLine[] | null = null;
    let manifestError: string | null = null;
    if (artifact) {
      try {
        lines = manifestLinesFromArtifact(artifact);
      } catch (error: any) {
        manifestError = String(error?.message ?? error);
      }
    }
    if (content) {
      checks.push({
        key: 'documentManifestBinding',
        passed: Boolean(artifact)
          && artifact.artifact_id === content.documentManifest.artifactId
          && artifact.digest === content.documentManifest.artifactDigest,
        evidence: {
          artifactId: artifact?.artifact_id ?? null,
          artifactDigest: artifact?.digest ?? null,
          declaredArtifactId: content.documentManifest.artifactId,
          declaredArtifactDigest: content.documentManifest.artifactDigest,
        },
      });
      const declaredDocuments = Number(content.documentManifest.documentCount ?? 0);
      const declaredChunks = Number(content.documentManifest.chunkCount ?? 0);
      const actualDocuments = lines?.length ?? 0;
      const actualChunks = lines?.reduce((sum, line) => sum + Number(line.chunkCount ?? 0), 0) ?? 0;
      checks.push({
        key: 'documentManifestCounts',
        passed: Boolean(lines) && actualDocuments === declaredDocuments && actualChunks === declaredChunks,
        evidence: { declaredDocuments, actualDocuments, declaredChunks, actualChunks },
        ...(manifestError ? { missing: manifestError } : {}),
      });

      // 3) sourceDigest：契约 §4.1 复算 == schema 声明 == asset_version.source_digest。
      let recomputedSource: string | null = null;
      if (lines && lines.length) {
        try {
          recomputedSource = computeSourceDigest(content, lines);
        } catch {
          recomputedSource = null;
        }
      }
      const declaredSource = content.sourceSnapshot.sourceDigest ?? null;
      checks.push({
        key: 'sourceDigest',
        passed: Boolean(recomputedSource) && recomputedSource === declaredSource && declaredSource === row.source_digest,
        evidence: { recomputed: recomputedSource, declared: declaredSource, stored: row.source_digest ?? null },
      });
      checks.push({
        key: 'sourceDeclared',
        passed: Boolean(row.source && typeof row.source === 'object' && Object.keys(row.source).length > 0)
          && isNonEmptyString(content.sourceSnapshot.sourceId)
          && isNonEmptyString(content.sourceSnapshot.generation),
        evidence: {
          sourceId: content.sourceSnapshot.sourceId,
          generation: content.sourceSnapshot.generation,
          sourceKind: content.sourceSnapshot.sourceKind,
        },
      });
    } else {
      checks.push({ key: 'documentManifestBinding', passed: false, evidence: null });
      checks.push({ key: 'documentManifestCounts', passed: false, evidence: null });
      checks.push({ key: 'sourceDigest', passed: false, evidence: null });
    }

    // 4) 依赖闭包：Knowledge 版本当前只允许无 deps（或已存在的精确依赖必须可解析）。
    const dependencyRows = (await client.query('SELECT target_version_id FROM asset_dependencies WHERE source_version_id=$1', [versionId])).rows;
    const missing: string[] = [];
    for (const dependency of dependencyRows) {
      const target = await client.query('SELECT 1 FROM asset_version WHERE id=$1', [dependency.target_version_id]);
      if (!target.rows[0]) missing.push(dependency.target_version_id);
    }
    checks.push({ key: 'dependencyClosure', passed: missing.length === 0, missing });

    const passed = checks.every((check) => check.passed || check.warning);
    const evaluationId = isNonEmptyString(input.evaluationId) ? input.evaluationId.trim() : `aer.${randomUUID()}`;
    const evaluation = (await client.query(
      `INSERT INTO asset_evaluation_runs
         (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, checks, created_by, finished_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,now()) RETURNING *`,
      [
        evaluationId, input.tenantId, versionId, row.content_digest, datasetVersion, gateVersion,
        passed ? 'passed' : 'failed', JSON.stringify(checks), input.actorId,
      ],
    )).rows[0];
    await client.query('UPDATE asset_version SET eval_status=$2 WHERE id=$1', [versionId, passed ? 'passed' : 'failed']);

    let lifecycleState = row.lifecycle_state ?? null;
    if (passed) {
      // 已在更强状态（EVALUATED/APPROVED/PUBLISHED）时重复评估不迁移生命周期，只留评估事实。
      if (row.lifecycle_state === 'FROZEN') {
        const lifecycle = await recordLifecycleEvent(client, {
          assetId: row.asset_id,
          versionId,
          toState: 'EVALUATED',
          fromState: 'FROZEN',
          eventType: 'ASSET_VERSION_EVALUATED',
          action: ASSET_V2_ACTIONS.lifecycleEvaluate,
          actorType: input.actorType,
          actorId: input.actorId,
          requestId: input.requestId,
          tenantId: input.tenantId,
          reason: input.reason ?? 'knowledge technical gate passed (eaagp.knowledge/v2 contentDigest bound)',
          contentDigest: row.content_digest,
          idempotencyKey: `asset-lifecycle:evaluate:${versionId}:${row.content_digest}:${evaluationId}`,
          safeReasonCode: 'ASSET_EVALUATION_PASSED',
        });
        lifecycleState = 'EVALUATED';
        if (lifecycle.replayed) lifecycleState = row.lifecycle_state;
      }
    } else {
      await writeLifecycleAudit(client, {
        tenantId: input.tenantId,
        action: ASSET_V2_ACTIONS.lifecycleEvaluate,
        resourceId: versionId,
        actorType: input.actorType,
        actorId: input.actorId,
        requestId: input.requestId,
        safeReasonCode: 'ASSET_EVALUATION_FAILED',
        payload: { evaluationId, checks },
      });
    }
    // 以事务内最终投影为准（重复评估/并发写入时上面读到的 row 可能不是最新）。
    const freshState = (await client.query('SELECT lifecycle_state FROM asset_version WHERE id=$1', [versionId])).rows[0];
    if (freshState?.lifecycle_state) lifecycleState = freshState.lifecycle_state;

    return {
      evaluation: { ...evaluation, checks },
      status: passed ? 'passed' : 'failed',
      checks,
      assetVersionId: versionId,
      contentDigest: row.content_digest,
      lifecycleState,
      datasetVersion,
      gateVersion,
    };
  });
}

/** 供路由层统一做权限判定（与其它 Knowledge 写路由同口径：EDIT + human）。 */
export async function requireKnowledgeEvaluateAccess(pool: Pool, req: any, versionId: string, requestedTenant?: unknown): Promise<{ assetId: string; tenantId: string }> {
  const row = (await pool.query(
    'SELECT asset_id FROM asset_version WHERE id=$1',
    [versionId],
  )).rows[0];
  if (!row) throw assetError(404, 'ASSET_VERSION_NOT_FOUND', 'asset version not found');
  const access = await requireAssetPermission(pool, req, {
    assetId: row.asset_id,
    versionId,
    level: 'EDIT',
    action: ASSET_V2_ACTIONS.lifecycleEvaluate,
    resourceType: 'asset_version',
    resourceId: versionId,
    requestedTenant,
  });
  return { assetId: row.asset_id, tenantId: access.tenantId };
}
