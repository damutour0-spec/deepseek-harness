/**
 * EAAGP-001 S4 验证任务编排与结果存储（validation service）。
 *
 * 规则：
 *   - validation 结果不可变并绑定输入 digest；重跑生成新 validationId，不覆盖历史；
 *   - 同步/异步只是执行方式，结论都来自同一个 versioned validator + directional checker；
 *   - validatorVersion 不匹配、不支持关键字、import 闭包 unresolved 或超大输入 → 显式 PARTIAL／truncated，
 *     不把部分结论伪装成完整结论；
 *   - 验证失败（incompatible）是成功运行的结论；文档/import/validator 错误另带 errorCode。
 */
import type { Pool } from 'pg';
import { digestContent } from '../compiler.js';
import {
  ASSET_ACTIONS, AssetRouteContext, assetError, assetTenantScope, principalIdOf,
} from '../assets/identity.js';
import {
  asString, auditSuccess, bodyOf, iso, newId, ownedAsset, queryOf, visibleVersion, withTransaction,
} from '../slices/shared.js';
import { collectFieldPaths, validateSchemaDocument, validatorVersionSupport } from './validator.js';
import { CompatibilityMode, CompatibilityResult, evaluateCompatibility, PathDiffEntry, UsageDirection } from './compatibility-checker.js';
import { computeSchemaImportClosure, SchemaClosure } from './import-resolver.js';

export const ASYNC_VALIDATION_FIELD_THRESHOLD = 200;
export const MAX_ANALYSIS_FIELDS = 5000;
const USAGE_DIRECTIONS: readonly UsageDirection[] = ['consumer_reads_producer', 'producer_reads_consumer'];
const MODES: readonly CompatibilityMode[] = ['backward', 'forward', 'full'];

export function validationView(row: any): Record<string, unknown> {
  return {
    validationId: row.id,
    tenantId: row.tenant_id,
    subjectVersionId: row.subject_version_id,
    candidateVersionId: row.candidate_version_id,
    usageDirection: row.usage_direction,
    mode: row.mode,
    validatorVersion: row.validator_version,
    status: row.status,
    result: row.result,
    subjectDigest: row.subject_digest,
    candidateDigest: row.candidate_digest,
    importClosureDigest: row.import_closure_digest,
    pathDiff: row.path_diff ?? [],
    cycles: row.cycles ?? [],
    partial: row.partial,
    truncated: row.truncated,
    validatedSubset: row.validated_subset ?? [],
    skippedReasons: row.skipped_reasons ?? [],
    errorCode: row.error_code ?? null,
    progress: Number(row.progress ?? 0),
    requestedBy: row.requested_by ?? null,
    requestId: row.request_id ?? null,
    createdAt: iso(row.created_at),
    finishedAt: iso(row.finished_at),
  };
}

interface ComputeInput {
  subjectSchema: unknown;
  candidateSchema: unknown;
  subjectClosure: SchemaClosure;
  candidateClosure: SchemaClosure;
  mode: CompatibilityMode;
  usageDirection: UsageDirection;
  validatorVersionSupport: { supported: boolean; validatorVersion: string; reason: string | null };
}

interface ComputeOutput {
  status: 'COMPLETED' | 'PARTIAL' | 'FAILED';
  result: 'compatible' | 'incompatible' | 'unknown' | 'error';
  validatorVersion: string;
  pathDiff: PathDiffEntry[];
  cycles: Array<{ path: string[]; type: 'hard' }>;
  partial: boolean;
  truncated: boolean;
  validatedSubset: string[];
  skippedReasons: string[];
  errorCode: string | null;
  progress: number;
  checks: unknown[];
  reasonCodes: string[];
}

/** 纯计算入口（单测可直接调用，不碰数据库）。 */
export function computeValidation(input: ComputeInput): ComputeOutput {
  const skippedReasons: string[] = [];
  const cycles = [...input.subjectClosure.cycles, ...input.candidateClosure.cycles];
  if (!input.validatorVersionSupport.supported) skippedReasons.push(input.validatorVersionSupport.reason ?? 'VALIDATOR_VERSION_MISMATCH');
  const subjectReport = validateSchemaDocument(input.subjectSchema, input.validatorVersionSupport.validatorVersion);
  const candidateReport = validateSchemaDocument(input.candidateSchema, input.validatorVersionSupport.validatorVersion);
  const unsupported = [...new Set([...subjectReport.unsupportedKeywords, ...candidateReport.unsupportedKeywords])];
  for (const keyword of unsupported) skippedReasons.push(`UNSUPPORTED_KEYWORD:${keyword}`);
  if (input.subjectClosure.partial || input.candidateClosure.partial) skippedReasons.push('IMPORT_CLOSURE_PARTIAL');
  if (cycles.length) skippedReasons.push('IMPORT_CYCLE');
  if (!subjectReport.valid || !candidateReport.valid) {
    return {
      status: 'FAILED',
      result: 'error',
      validatorVersion: input.validatorVersionSupport.validatorVersion,
      pathDiff: [],
      cycles,
      partial: true,
      truncated: false,
      validatedSubset: [],
      skippedReasons,
      errorCode: 'SCHEMA_DOCUMENT_INVALID',
      progress: 100,
      checks: [...subjectReport.checks, ...candidateReport.checks],
      reasonCodes: ['SCHEMA_DOCUMENT_INVALID'],
    };
  }
  const candidateFields = [...collectFieldPaths(input.candidateSchema).keys()];
  const truncated = candidateFields.length > MAX_ANALYSIS_FIELDS;
  const validatedSubset = candidateFields.slice(0, MAX_ANALYSIS_FIELDS);
  if (truncated) skippedReasons.push('FIELD_LIMIT_TRUNCATED');
  const compatibility: CompatibilityResult = evaluateCompatibility({
    subjectSchema: input.subjectSchema,
    candidateSchema: input.candidateSchema,
    mode: input.mode,
    usageDirection: input.usageDirection,
  });
  const partial = skippedReasons.length > 0 || compatibility.pathDiff.length === 0 && (unsupported.length > 0 || cycles.length > 0);
  return {
    status: partial ? 'PARTIAL' : 'COMPLETED',
    result: cycles.length ? 'incompatible' : compatibility.result,
    validatorVersion: input.validatorVersionSupport.validatorVersion,
    pathDiff: compatibility.pathDiff,
    cycles,
    partial,
    truncated,
    validatedSubset,
    skippedReasons: [...new Set(skippedReasons)],
    errorCode: null,
    progress: 100,
    checks: [...subjectReport.checks, ...candidateReport.checks],
    reasonCodes: cycles.length ? [...new Set([...compatibility.reasonCodes, 'IMPORT_CYCLE'])] : compatibility.reasonCodes,
  };
}

function validationDigest(row: any): string {
  return digestContent({
    validatorVersion: row.validator_version,
    subjectDigest: row.subject_digest,
    candidateDigest: row.candidate_digest,
    importClosureDigest: row.import_closure_digest,
    usageDirection: row.usage_direction,
    mode: row.mode,
    pathDiff: row.path_diff ?? [],
  });
}

async function loadValidationRow(pool: Pool, validationId: string): Promise<any> {
  const row = (await pool.query('SELECT * FROM schema_validations WHERE id=$1', [validationId])).rows[0];
  if (!row) throw assetError(404, 'SCHEMA_VALIDATION_NOT_FOUND', 'schema validation not found');
  return row;
}

export function validationEnvelope(row: any): Record<string, unknown> {
  const pathDiff: PathDiffEntry[] = Array.isArray(row.path_diff) ? row.path_diff : [];
  const reasonCodes = [...new Set(pathDiff.filter((item) => item.compatibility === 'incompatible').map((item) => item.reasonCode))];
  if (Array.isArray(row.cycles) && row.cycles.length) reasonCodes.push('IMPORT_CYCLE');
  return { ...validationView(row), reasonCodes: [...new Set(reasonCodes)], validationDigest: validationDigest(row) };
}

async function computeInputFor(
  pool: Pool,
  input: {
    subjectRow: any;
    candidateRow: any;
    mode: CompatibilityMode;
    usageDirection: UsageDirection;
    validatorSupport: { supported: boolean; validatorVersion: string; reason: string | null };
  },
): Promise<{ computed: ComputeOutput; subjectClosure: SchemaClosure; candidateClosure: SchemaClosure }> {
  const subjectClosure = await computeSchemaImportClosure(pool, input.subjectRow.id);
  const candidateClosure = await computeSchemaImportClosure(pool, input.candidateRow.id);
  const computed = computeValidation({
    subjectSchema: input.subjectRow.schema,
    candidateSchema: input.candidateRow.schema,
    subjectClosure,
    candidateClosure,
    mode: input.mode,
    usageDirection: input.usageDirection,
    validatorVersionSupport: input.validatorSupport,
  });
  return { computed, subjectClosure, candidateClosure };
}

async function runPendingValidation(pool: Pool, validationId: string): Promise<void> {
  const row = await loadValidationRow(pool, validationId);
  try {
    await pool.query("UPDATE schema_validations SET status='RUNNING', progress=25 WHERE id=$1", [validationId]);
    const subjectRow = (await pool.query('SELECT * FROM asset_version WHERE id=$1', [row.subject_version_id])).rows[0];
    const candidateRow = (await pool.query('SELECT * FROM asset_version WHERE id=$1', [row.candidate_version_id])).rows[0];
    const { computed, subjectClosure, candidateClosure } = await computeInputFor(pool, {
      subjectRow, candidateRow, mode: row.mode, usageDirection: row.usage_direction,
      validatorSupport: validatorVersionSupport(row.requested_validator_version),
    });
    await pool.query(
      `UPDATE schema_validations
          SET status=$2, result=$3, path_diff=$4::jsonb, cycles=$5::jsonb, partial=$6, truncated=$7,
              validated_subset=$8::jsonb, skipped_reasons=$9::jsonb, error_code=$10, progress=100, finished_at=now(),
              import_closure_digest=$11
        WHERE id=$1`,
      [validationId, computed.status, computed.result, JSON.stringify(computed.pathDiff), JSON.stringify(computed.cycles),
        computed.partial, computed.truncated, JSON.stringify(computed.validatedSubset), JSON.stringify(computed.skippedReasons),
        computed.errorCode, digestContent({ subject: subjectClosure.closureDigest, candidate: candidateClosure.closureDigest })],
    );
  } catch (error: any) {
    await pool.query(
      "UPDATE schema_validations SET status='FAILED', result='error', error_code=$2, progress=100, finished_at=now() WHERE id=$1",
      [validationId, error?.code ?? 'VALIDATION_EXECUTION_FAILED'],
    ).catch(() => {});
  }
}

/** `POST /api/v1/schemas/:id/validate` */
export async function createValidation(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const schemaAssetId = String(req.params.id);
  const body = bodyOf(req);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.schemaValidate, resourceType: 'schema_validation', resourceId: schemaAssetId };
  const scope = assetTenantScope(req, body.tenantId, ctx);
  const asset = await ownedAsset(pool, schemaAssetId, scope, ctx, ['schema']);
  const subjectVersionId = typeof body.subjectVersionId === 'string' && body.subjectVersionId.trim()
    ? body.subjectVersionId.trim()
    : (asset.current_version ? `${asset.id}@${asset.current_version}` : null);
  if (!subjectVersionId) throw assetError(422, 'SCHEMA_SUBJECT_VERSION_REQUIRED', 'subjectVersionId is required when the schema has no current version');
  const candidateVersionId = asString(body.candidateVersionId, 'SCHEMA_CANDIDATE_VERSION_REQUIRED', 'candidateVersionId');
  const mode = (typeof body.mode === 'string' && body.mode.trim() ? body.mode.trim() : 'backward') as CompatibilityMode;
  if (!MODES.includes(mode)) throw assetError(422, 'SCHEMA_VALIDATION_MODE_INVALID', 'mode must be backward/forward/full');
  const usageDirection = (typeof body.usageDirection === 'string' && body.usageDirection.trim() ? body.usageDirection.trim() : 'consumer_reads_producer') as UsageDirection;
  if (!USAGE_DIRECTIONS.includes(usageDirection)) throw assetError(422, 'SCHEMA_USAGE_DIRECTION_INVALID', `usageDirection must be one of ${USAGE_DIRECTIONS.join('/')}`);
  const subject = await visibleVersion(pool, { versionId: subjectVersionId, scope, principalId: principalIdOf(req), ctx });
  if (subject.row.asset_id !== asset.id) throw assetError(422, 'SCHEMA_SUBJECT_VERSION_MISMATCH', 'subjectVersionId does not belong to this schema');
  const candidate = await visibleVersion(pool, { versionId: candidateVersionId, scope, principalId: principalIdOf(req), ctx });
  if (String(candidate.row.kind ?? '').toLowerCase() !== 'schema') throw assetError(422, 'SCHEMA_CANDIDATE_VERSION_INVALID', 'candidateVersionId must reference a schema asset version');
  const support = validatorVersionSupport(body.validatorVersion);
  const { computed, subjectClosure, candidateClosure } = await computeInputFor(pool, {
    subjectRow: subject.row, candidateRow: candidate.row, mode, usageDirection, validatorSupport: support,
  });
  const validationId = newId('sval_');
  const requestId = String(req?.id ?? 'schema-validation');
  const fieldCount = collectFieldPaths(candidate.row.schema).size;
  const runAsync = body.async === true || fieldCount > ASYNC_VALIDATION_FIELD_THRESHOLD;
  const closureDigest = digestContent({ subject: subjectClosure.closureDigest, candidate: candidateClosure.closureDigest });
  const requestedValidatorVersion = typeof body.validatorVersion === 'string' ? body.validatorVersion : null;
  await withTransaction(pool, async (client) => {
    await client.query(
      `INSERT INTO schema_validations
         (id, tenant_id, subject_version_id, candidate_version_id, usage_direction, mode, validator_version, requested_validator_version,
          status, result, subject_digest, candidate_digest, import_closure_digest, path_diff, cycles, partial, truncated, validated_subset,
          skipped_reasons, error_code, requested_by, request_id, progress, finished_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16,$17,$18::jsonb,$19::jsonb,$20,$21,$22,$23,$24)`,
      [validationId, asset.tenant_id, subject.row.id, candidate.row.id, usageDirection, mode, computed.validatorVersion, requestedValidatorVersion,
        runAsync ? 'PENDING' : computed.status, runAsync ? null : computed.result,
        subject.row.content_digest, candidate.row.content_digest, closureDigest,
        JSON.stringify(runAsync ? [] : computed.pathDiff), JSON.stringify(runAsync ? [] : computed.cycles),
        runAsync ? false : computed.partial, runAsync ? false : computed.truncated,
        JSON.stringify(runAsync ? [] : computed.validatedSubset), JSON.stringify(runAsync ? [] : computed.skippedReasons),
        runAsync ? null : computed.errorCode, req?.auth?.userId ?? 'dev', requestId,
        runAsync ? 0 : 100, runAsync ? null : new Date().toISOString()],
    );
    await auditSuccess(client, req, {
      tenantId: asset.tenant_id,
      action: ASSET_ACTIONS.schemaValidate,
      resourceType: 'schema_validation',
      resourceId: validationId,
      reasonCode: 'SCHEMA_VALIDATION_CREATED',
      payload: { validationId, subjectVersionId: subject.row.id, candidateVersionId: candidate.row.id, mode, usageDirection, runAsync },
    });
  });
  if (runAsync) {
    setTimeout(() => { void runPendingValidation(pool, validationId); }, 0);
    const row = await loadValidationRow(pool, validationId);
    return { ...validationEnvelope(row), async: true };
  }
  const row = await loadValidationRow(pool, validationId);
  return validationEnvelope(row);
}

/** `GET /api/v1/validations/:id` */
export async function getValidation(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const validationId = String(req.params.id);
  const row = await loadValidationRow(pool, validationId);
  const ctx: AssetRouteContext = { action: ASSET_ACTIONS.impactRead, resourceType: 'schema_validation', resourceId: validationId };
  const scope = assetTenantScope(req, queryOf(req).tenantId, ctx);
  await visibleVersion(pool, { versionId: row.subject_version_id, scope, principalId: principalIdOf(req), ctx });
  await visibleVersion(pool, { versionId: row.candidate_version_id, scope, principalId: principalIdOf(req), ctx });
  return validationEnvelope(row);
}
