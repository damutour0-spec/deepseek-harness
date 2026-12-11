/**
 * EAAGP-001 S8 脱敏与通用化转换。
 *
 * 规则（adr-contract-drafts.md D-AST-07 决策 4）：
 *   - SANITIZE 移除密钥类字段并屏蔽 PII；输出 digest + redactedPaths 追加记录；
 *   - GENERALIZE 把租户／用户／TaskRun 等具体标识替换为占位符，形成可复用模式；
 *   - 转换绑定 candidateRevision，输入相同返回同一记录（不重复追加）；
 *   - sourceSnapshot 原文永不通过 API 返回，只返回转换后的输出。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope, requireHumanActor,
} from '../assets/identity.js';
import {
  auditSuccess, bodyOf, iso, newId, withTransaction,
} from '../slices/shared.js';
import { candidateView, loadOwnedCandidate, requireSourceGate } from './candidate-service.js';

export const TRANSFORMATION_TYPES = Object.freeze(['SANITIZE', 'GENERALIZE'] as const);
const SECRET_KEY_PATTERN = /(?:password|passwd|api[_-]?key|access[_-]?token|secret|private[_-]?key|authorization|bearer|credential)/i;
const PII_KEY_PATTERN = /(?:email|phone|mobile|idcard|id_card|ssn|address)/i;
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_PATTERN = /(?:\+?\d{1,3}[- ]?)?1[3-9]\d{9}\b/g;
const ID_CARD_PATTERN = /\b\d{17}[\dXx]\b/g;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function sanitizeContent(input: unknown, rules: string[] = []): { output: unknown; redactedPaths: string[] } {
  const removeSecrets = rules.length === 0 || rules.includes('remove-api-keys');
  const maskPii = rules.length === 0 || rules.includes('mask-pii');
  const redactedPaths: string[] = [];
  const walk = (value: unknown, path: string): unknown => {
    if (typeof value === 'string') {
      if (!maskPii) return value;
      const masked = value
        .replace(EMAIL_PATTERN, '[MASKED_EMAIL]')
        .replace(PHONE_PATTERN, '[MASKED_PHONE]')
        .replace(ID_CARD_PATTERN, '[MASKED_ID]');
      if (masked !== value) redactedPaths.push(path);
      return masked;
    }
    if (Array.isArray(value)) return value.map((item, index) => walk(item, `${path}[${index}]`));
    if (isObject(value)) {
      const result: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        const childPath = path ? `${path}.${key}` : key;
        if (removeSecrets && SECRET_KEY_PATTERN.test(key)) {
          result[key] = '[REDACTED_SECRET]';
          redactedPaths.push(childPath);
          continue;
        }
        if (maskPii && PII_KEY_PATTERN.test(key) && (typeof item === 'string' || typeof item === 'number')) {
          result[key] = '[MASKED_PII]';
          redactedPaths.push(childPath);
          continue;
        }
        result[key] = walk(item, childPath);
      }
      return result;
    }
    return value;
  };
  return { output: walk(input, ''), redactedPaths: [...new Set(redactedPaths)] };
}

export function generalizeContent(input: unknown, rules: string[] = []): { output: unknown; redactedPaths: string[] } {
  const generalizeAll = rules.length === 0 || rules.includes('extract-common-patterns');
  const redactedPaths: string[] = [];
  const replaceString = (value: string, path: string): string => {
    if (!generalizeAll) return value;
    let next = value
      .replace(/\btenant[-_][a-z0-9-]+\b/gi, '<TENANT>')
      .replace(/\bu\.[a-z0-9._-]+\b/gi, '<USER>')
      .replace(/\b(?:taskrun|run)[-_.][a-z0-9._-]+\b/gi, '<TASK_RUN>')
      .replace(/\basset[-_.][a-z0-9._-]+\b/gi, '<ASSET>');
    if (next !== value) redactedPaths.push(path);
    return next;
  };
  const walk = (value: unknown, path: string): unknown => {
    if (typeof value === 'string') return replaceString(value, path || '$');
    if (Array.isArray(value)) return value.map((item, index) => walk(item, `${path}[${index}]`));
    if (isObject(value)) {
      const result: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) result[key] = walk(item, path ? `${path}.${key}` : key);
      return result;
    }
    return value;
  };
  return { output: walk(input, ''), redactedPaths: [...new Set(redactedPaths)] };
}

export function transformationView(row: any): Record<string, unknown> {
  return {
    transformationId: row.id,
    candidateId: row.candidate_id,
    transformationType: row.transformation_type,
    rules: row.rules ?? [],
    inputDigest: row.input_digest,
    outputDigest: row.output_digest,
    output: row.output,
    redactedPaths: row.redacted_paths ?? [],
    createdBy: row.created_by ?? null,
    createdAt: iso(row.created_at),
  };
}

/** `POST /api/v1/candidates/:id/transform` */
export async function transformCandidate(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.candidateTransform, resourceType: 'asset_candidate', resourceId: String(req.params.id) };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  requireHumanActor(req, ctx);
  const candidate = await loadOwnedCandidate(pool, String(req.params.id), scope, ctx);
  if (candidate.status === 'BLOCKED') throw assetError(409, 'CANDIDATE_BLOCKED', 'a blocked candidate cannot be transformed', { blockedReason: candidate.blocked_reason });
  if (candidate.status === 'HANDED_OFF') throw assetError(409, 'CANDIDATE_HANDED_OFF', 'a handed-off candidate is immutable');
  await requireSourceGate(pool, candidate, scope, ctx, req);
  const type = String(body.type ?? body.transformationType ?? '').trim().toUpperCase();
  if (!(TRANSFORMATION_TYPES as readonly string[]).includes(type)) throw assetError(422, 'CANDIDATE_TRANSFORMATION_TYPE_INVALID', 'type must be SANITIZE or GENERALIZE');
  const rules = Array.isArray(body.rules) ? body.rules.map((rule: unknown) => String(rule)).slice(0, 20) : [];
  const gates = candidate.gates ?? {};
  if (type === 'GENERALIZE' && gates.sanitized !== true) throw assetError(409, 'CANDIDATE_SANITIZATION_REQUIRED', 'GENERALIZE requires the candidate to be sanitized first');
  const sourceInput = type === 'SANITIZE' ? candidate.source_snapshot : (candidate.sanitized_content ?? candidate.source_snapshot);
  if (!sourceInput || typeof sourceInput !== 'object' || !Object.keys(sourceInput).length) throw assetError(422, 'CANDIDATE_SOURCE_SNAPSHOT_REQUIRED', 'candidate has no source snapshot to transform');
  const inputRevision = body.candidateRevision === undefined ? Number(candidate.candidate_revision) : Number(body.candidateRevision);
  const inputDigest = digestContent({ candidateId: candidate.id, candidateRevision: inputRevision, type, rules, input: sourceInput });
  const existing = (await pool.query(
    'SELECT * FROM candidate_transformations WHERE candidate_id=$1 AND transformation_type=$2 AND input_digest=$3',
    [candidate.id, type, inputDigest],
  )).rows[0];
  if (existing) {
    return { ...transformationView(existing), candidate: candidateView(candidate), idempotentReplay: true };
  }
  if (body.candidateRevision !== undefined && Number(body.candidateRevision) !== Number(candidate.candidate_revision)) {
    throw assetError(409, 'CANDIDATE_REVISION_CONFLICT', 'the candidate changed while transforming', { currentRevision: Number(candidate.candidate_revision), requestedRevision: body.candidateRevision });
  }
  const transformed = type === 'SANITIZE' ? sanitizeContent(sourceInput, rules) : generalizeContent(sourceInput, rules);
  const outputDigest = digestContent(transformed.output);
  const actor = req?.auth?.userId ?? 'dev';
  return withTransaction(pool, async (client) => {
    const current = (await client.query('SELECT * FROM asset_candidates WHERE id=$1 FOR UPDATE', [candidate.id])).rows[0];
    if (Number(current.candidate_revision) !== Number(candidate.candidate_revision)) {
      throw assetError(409, 'CANDIDATE_REVISION_CONFLICT', 'the candidate changed while transforming', { currentRevision: Number(current.candidate_revision) });
    }
    const nextRevision = Number(current.candidate_revision) + 1;
    const transformation = (await client.query(
      `INSERT INTO candidate_transformations
         (id, candidate_id, transformation_type, rules, input_digest, output_digest, output, redacted_paths, created_by)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7::jsonb,$8::jsonb,$9) RETURNING *`,
      [newId('ctr_'), candidate.id, type, JSON.stringify(rules), inputDigest, outputDigest, JSON.stringify(transformed.output), JSON.stringify(transformed.redactedPaths), actor],
    )).rows[0];
    const nextGates = { ...(current.gates ?? {}), sanitized: current.gates?.sanitized === true || type === 'SANITIZE', generalized: current.gates?.generalized === true || type === 'GENERALIZE' };
    const nextStatus = type === 'SANITIZE' ? 'GENERALIZATION_PENDING' : 'REVIEW_PENDING';
    const updated = (await client.query(
      `UPDATE asset_candidates
          SET ${type === 'SANITIZE' ? 'sanitized_content=$2::jsonb' : 'generalized_content=$2::jsonb'},
              gates=$3::jsonb, status=$4, candidate_revision=$5, updated_at=now()
        WHERE id=$1 RETURNING *`,
      [candidate.id, JSON.stringify(transformed.output), JSON.stringify(nextGates), nextStatus, nextRevision],
    )).rows[0];
    await auditSuccess(client, req, {
      tenantId: current.tenant_id,
      action: ASSET_ACTIONS.candidateTransform,
      resourceType: 'asset_candidate',
      resourceId: candidate.id,
      reasonCode: type === 'SANITIZE' ? 'CANDIDATE_SANITIZED' : 'CANDIDATE_GENERALIZED',
      payload: { candidateId: candidate.id, type, rules, inputDigest, outputDigest, redactedPathCount: transformed.redactedPaths.length, revision: nextRevision },
    });
    return { ...transformationView(transformation), candidate: candidateView(updated), idempotentReplay: false };
  });
}
