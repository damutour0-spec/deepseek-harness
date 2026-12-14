/**
 * ACX-A-TYPE-CONTEXT.REFERENCE-CLOSURE：Context 的 REFERENCE 闭包（Release/Manifest 引用事实）。
 *
 * 与 Knowledge 的 REFERENCE 闭包同一套五项字段（M2 计划 §4.5 / §7-5）：
 *   1. provider          —— `providerRef`：active `context_provider_definitions` 绑定与声明逐字一致；
 *   2. exactVersion      —— 精确 AssetVersion（`assetVersionId` / `version`，PUBLISHED；不接受 latest/stable）；
 *   3. identity          —— `assetId`/`ref` 与租户身份：绑定资产、版本、定义租户三者一致；
 *   4. contentIntegrity  —— `digest` = `asset_version.content_digest` = 声明 canonical JSON 复算值；
 *   5. verification      —— 精确版本 + Digest 上的 passed `context.provider-contract/1` 评估结果
 *                           （`metadata.evaluationRunId` / `metadata.verificationDigest`）。
 *
 * REFERENCE 语义：不复制外部正文。实时解析（resolve / runtime resolve）只在运行期返回来源与片段，
 * 不产生新的 AssetVersion，也不把外部正文写入 Release/Manifest。
 *
 * 本模块只读 DB 事实并产出/校验引用闭包；不改 `context-provider-version.ts` 的冻结 INSERT 顺序，
 * 不改 node-agent。
 */
import { digestContent } from '../compiler.js';
import {
  CONTEXT_DELIVERY,
  CONTEXT_ERROR_CODES,
  CONTEXT_PROVIDER_REF_PATTERN,
  CONTEXT_SCHEMA_VERSION,
  CONTEXT_VERSION_LABEL_PATTERN,
  contextError,
  contextProviderContentDigest,
} from './context-provider-contract.js';

const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;
const nonEmpty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isDigest = (value: unknown): value is string => typeof value === 'string' && DIGEST_PATTERN.test(value);
const isPlainObject = (value: unknown): value is Record<string, any> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** 与 Knowledge 同口径的五项 REFERENCE 闭包字段。 */
export const CONTEXT_REFERENCE_CLOSURE_FIELDS = Object.freeze([
  'provider',
  'exactVersion',
  'identity',
  'contentIntegrity',
  'verification',
] as const);
export type ContextReferenceClosureField = (typeof CONTEXT_REFERENCE_CLOSURE_FIELDS)[number];

/** 验证结果门（与 `evaluateContextProviderContract` / `recordEvaluation` 同源）。 */
export const CONTEXT_VERIFICATION_GATE = 'context.provider-contract/1';
export const CONTEXT_VERIFICATION_DATASET = 'context-provider-contract/v1';

/** 域内新增错误码（不进入 TARGET_ERROR_CODES；缺任一闭包字段即拒绝进入可消费 Release）。 */
export const CONTEXT_REFERENCE_CLOSURE_ERROR_CODES = Object.freeze({
  CLOSURE_INCOMPLETE: 'CONTEXT_REFERENCE_CLOSURE_INCOMPLETE',
  CONTENT_INTEGRITY_INVALID: 'CONTEXT_REFERENCE_CONTENT_INTEGRITY_INVALID',
  VERIFICATION_MISSING: 'CONTEXT_REFERENCE_VERIFICATION_MISSING',
} as const);

export interface ContextReferenceClosure {
  provider: { providerId: string; providerRef: string; delivery: 'REFERENCE' };
  exactVersion: { assetId: string; assetVersionId: string; version: string };
  identity: { assetId: string; assetVersionId: string; tenantId: string };
  contentIntegrity: { contentDigest: string; declarationDigest: string; schemaVersion: string };
  verification: {
    evaluationRunId: string;
    gateVersion: string;
    status: 'passed';
    verificationDigest: string;
    verifiedAt: string | null;
  };
}

export interface ContextReferenceClosureDb {
  query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }>;
}

/** 验证结果摘要：由 passed `context.provider-contract/1` 评估行确定性复算（QA 可复核）。 */
export function contextReferenceVerificationDigest(run: any): string {
  return digestContent({
    evaluationRunId: String(run?.id ?? ''),
    assetVersionId: String(run?.asset_version_id ?? ''),
    contentDigest: String(run?.content_digest ?? ''),
    gateVersion: String(run?.gate_version ?? ''),
    datasetVersion: String(run?.dataset_version ?? ''),
    status: String(run?.status ?? ''),
    checks: Array.isArray(run?.checks) ? run.checks : [],
  });
}

function closureIncomplete(
  missingFields: ContextReferenceClosureField[],
  details: Record<string, unknown> = {},
): never {
  const fields = [...new Set(missingFields)];
  throw contextError(
    409,
    CONTEXT_REFERENCE_CLOSURE_ERROR_CODES.CLOSURE_INCOMPLETE,
    `context REFERENCE closure is incomplete: missing ${fields.join(', ')}`,
    { missingFields: fields, field: fields[0], ...details },
  );
}

/** 纯函数：五项字段缺任一即拒绝（`CONTEXT_REFERENCE_CLOSURE_INCOMPLETE`）。 */
export function assertContextReferenceClosureComplete(closure: ContextReferenceClosure | null | undefined): ContextReferenceClosure {
  const missing: ContextReferenceClosureField[] = [];
  const c = isPlainObject(closure) ? closure as unknown as ContextReferenceClosure : null;
  const provider = c?.provider ?? null;
  const exactVersion = c?.exactVersion ?? null;
  const identity = c?.identity ?? null;
  const contentIntegrity = c?.contentIntegrity ?? null;
  const verification = c?.verification ?? null;

  if (!provider
    || !nonEmpty(provider.providerId)
    || !nonEmpty(provider.providerRef)
    || !CONTEXT_PROVIDER_REF_PATTERN.test(provider.providerRef)
    || provider.delivery !== CONTEXT_DELIVERY) {
    missing.push('provider');
  }
  if (!exactVersion
    || !nonEmpty(exactVersion.assetId)
    || !nonEmpty(exactVersion.assetVersionId)
    || !nonEmpty(exactVersion.version)
    || !CONTEXT_VERSION_LABEL_PATTERN.test(exactVersion.version)
    || exactVersion.assetVersionId !== `${exactVersion.assetId}@${exactVersion.version}`) {
    missing.push('exactVersion');
  }
  if (!identity
    || !nonEmpty(identity.assetId)
    || !nonEmpty(identity.assetVersionId)
    || !nonEmpty(identity.tenantId)
    || (exactVersion && nonEmpty(exactVersion.assetId) && identity.assetId !== exactVersion.assetId)
    || (exactVersion && nonEmpty(exactVersion.assetVersionId) && identity.assetVersionId !== exactVersion.assetVersionId)) {
    missing.push('identity');
  }
  if (!contentIntegrity
    || !isDigest(contentIntegrity.contentDigest)
    || !isDigest(contentIntegrity.declarationDigest)
    || contentIntegrity.contentDigest !== contentIntegrity.declarationDigest
    || contentIntegrity.schemaVersion !== CONTEXT_SCHEMA_VERSION) {
    missing.push('contentIntegrity');
  }
  if (!verification
    || !nonEmpty(verification.evaluationRunId)
    || !nonEmpty(verification.gateVersion)
    || verification.gateVersion !== CONTEXT_VERIFICATION_GATE
    || verification.status !== 'passed'
    || !isDigest(verification.verificationDigest)) {
    missing.push('verification');
  }
  if (missing.length) closureIncomplete(missing, { closure: c ?? null });
  return c as ContextReferenceClosure;
}

/**
 * 纯函数：校验一个 CONTEXT Release/Manifest Entry 是否带齐五项引用闭包字段。
 * 字段映射（与契约 §1.1 冻结形状兼容，仅在校验层面收紧；历史 Manifest 验签不强制）：
 *   provider         → providerRef + delivery=REFERENCE
 *   exactVersion     → version + assetVersionId(= ref@version) + indexBuildId=null（键必须存在）
 *   identity         → assetId(= ref)
 *   contentIntegrity → digest(= asset_version.content_digest)
 *   verification     → metadata.evaluationRunId + metadata.verificationDigest
 */
export function assertContextReferenceEntry(entry: any): any {
  const raw = isPlainObject(entry) ? entry : {};
  const metadata = isPlainObject(raw.metadata) ? raw.metadata : {};
  const missing: ContextReferenceClosureField[] = [];

  const providerOk = raw.delivery === CONTEXT_DELIVERY
    && nonEmpty(raw.providerRef)
    && CONTEXT_PROVIDER_REF_PATTERN.test(raw.providerRef);
  if (!providerOk) missing.push('provider');

  const versionOk = nonEmpty(raw.version)
    && CONTEXT_VERSION_LABEL_PATTERN.test(raw.version)
    && nonEmpty(raw.assetVersionId)
    && raw.assetVersionId === `${raw.ref}@${raw.version}`
    && Object.prototype.hasOwnProperty.call(raw, 'indexBuildId')
    && raw.indexBuildId === null;
  if (!versionOk) missing.push('exactVersion');

  const identityOk = nonEmpty(raw.assetId) && nonEmpty(raw.ref) && raw.assetId === raw.ref && nonEmpty(raw.version);
  if (!identityOk) missing.push('identity');

  const integrityOk = isDigest(raw.digest) && (metadata.schemaVersion === undefined || metadata.schemaVersion === CONTEXT_SCHEMA_VERSION);
  if (!integrityOk) missing.push('contentIntegrity');

  const verificationOk = nonEmpty(metadata.evaluationRunId) && isDigest(metadata.verificationDigest);
  if (!verificationOk) missing.push('verification');

  if (missing.length) {
    closureIncomplete(missing, {
      entry: { type: raw.type ?? null, ref: raw.ref ?? null, version: raw.version ?? null },
    });
  }
  return raw;
}

function contextDefinitionKind(definition: any): string {
  return String(definition?.asset_type_code ?? definition?.canonical_kind ?? definition?.kind ?? '').trim().toLowerCase();
}

/**
 * 从 DB 读事实并解析 CONTEXT 的 REFERENCE 闭包。
 * 缺任一字段立即拒绝（明确错误码），不返回可进入 Release 的半成品。
 *
 * 错误码（全部 fail-closed）：
 *   - Provider 未绑定 / 非 active       → 409 CONTEXT_PROVIDER_ASSET_UNBOUND
 *   - 精确版本未 PUBLISHED              → 409 CONTEXT_PROVIDER_VERSION_NOT_PUBLISHED
 *   - Provider 声明/绑定漂移             → 409 CONTEXT_PROVIDER_REF_MISMATCH
 *   - 租户不一致                         → 409 CONTEXT_PROVIDER_TENANT_MISMATCH
 *   - 内容完整性（digest/复算/schema）失败 → 409 CONTEXT_REFERENCE_CONTENT_INTEGRITY_INVALID
 *   - 无 passed 评估结果                 → 409 CONTEXT_REFERENCE_VERIFICATION_MISSING
 *   - 评估存在但未通过/checks 不通过       → 409 CONTEXT_PROVIDER_EVALUATION_FAILED
 *   - 其他五项字段不完整                  → 409 CONTEXT_REFERENCE_CLOSURE_INCOMPLETE
 */
export async function resolveContextReferenceClosure(
  db: ContextReferenceClosureDb,
  input: { versionRow: any; tenantId: string },
): Promise<ContextReferenceClosure> {
  const versionRow = isPlainObject(input?.versionRow) ? input.versionRow : {};
  const tenantId = String(input?.tenantId ?? '').trim();
  const versionId = String(versionRow.id ?? '').trim();
  const assetId = String(versionRow.asset_id ?? '').trim();
  const versionLabel = String(versionRow.version ?? '').trim();

  if (!versionId || !assetId || !versionLabel) {
    const fields: ContextReferenceClosureField[] = [];
    if (!versionId || !versionLabel) fields.push('exactVersion');
    if (!assetId) fields.push('identity');
    closureIncomplete(fields, { versionId: versionId || null, assetId: assetId || null });
  }
  if (versionRow.lifecycle_state !== 'PUBLISHED') {
    throw contextError(409, CONTEXT_ERROR_CODES.VERSION_NOT_PUBLISHED,
      `context provider version ${versionId} is ${versionRow.lifecycle_state ?? 'unknown'}; new sessions require PUBLISHED`, {
        assetVersionId: versionId, lifecycleState: versionRow.lifecycle_state ?? null,
      });
  }
  if (!CONTEXT_VERSION_LABEL_PATTERN.test(versionLabel) || versionId !== `${assetId}@${versionLabel}`) {
    closureIncomplete(['exactVersion'], {
      assetVersionId: versionId, assetId, version: versionLabel,
      reason: 'exact version label must be major.minor.patch and assetVersionId must equal <assetId>@<version>',
    });
  }
  const declaration = isPlainObject(versionRow.schema) ? versionRow.schema : null;
  if (!declaration) {
    closureIncomplete(['contentIntegrity'], { assetVersionId: versionId, reason: 'asset_version.schema is missing' });
  }

  // 1) Provider：active 绑定且 provider_ref 与声明逐字一致。
  const provider = (await db.query(
    `SELECT id, provider_ref, asset_id, asset_version_id, delivery, status
       FROM context_provider_definitions
      WHERE asset_version_id=$1 AND status='active'`,
    [versionId],
  )).rows[0];
  if (!provider) {
    throw contextError(409, CONTEXT_ERROR_CODES.ASSET_UNBOUND,
      `context version ${versionId} has no active context_provider_definitions row (bind the provider to an asset version first)`, {
        assetVersionId: versionId,
      });
  }
  if (!nonEmpty(provider.provider_ref)
    || !CONTEXT_PROVIDER_REF_PATTERN.test(String(provider.provider_ref))
    || provider.delivery !== CONTEXT_DELIVERY) {
    closureIncomplete(['provider'], {
      assetVersionId: versionId, providerId: provider.id ?? null,
      providerRef: provider.provider_ref ?? null, delivery: provider.delivery ?? null,
    });
  }
  if (String(declaration.providerRef ?? '') !== provider.provider_ref
    || String(declaration.provider?.providerRef ?? '') !== provider.provider_ref) {
    throw contextError(409, CONTEXT_ERROR_CODES.REF_MISMATCH,
      `provider_ref ${provider.provider_ref} does not match the bound version declaration`, {
        providerRef: provider.provider_ref,
        declarationRef: declaration.providerRef ?? null,
        nestedDeclarationRef: declaration.provider?.providerRef ?? null,
      });
  }

  // 2) Identity：资产定义、绑定资产、版本 id、租户必须一致。
  const definition = (await db.query(
    'SELECT id, tenant_id, asset_type_code, canonical_kind, kind FROM asset_definition WHERE id=$1',
    [assetId],
  )).rows[0];
  if (!definition
    || String(definition.id ?? '') !== assetId
    || String(provider.asset_id ?? '') !== assetId
    || String(provider.asset_version_id ?? '') !== versionId
    || contextDefinitionKind(definition) !== 'context') {
    closureIncomplete(['identity'], {
      assetVersionId: versionId,
      assetId,
      providerAssetId: provider.asset_id ?? null,
      providerAssetVersionId: provider.asset_version_id ?? null,
      definitionKind: definition ? contextDefinitionKind(definition) : null,
    });
  }
  if (String(definition.tenant_id ?? '') !== tenantId) {
    throw contextError(409, CONTEXT_ERROR_CODES.TENANT_MISMATCH,
      `asset version ${versionId} belongs to tenant ${definition.tenant_id}, not ${tenantId}`, {
        assetVersionId: versionId, assetTenantId: definition.tenant_id ?? null, tenantId,
      });
  }

  // 3) Content integrity：content_digest 必须等于声明 canonical JSON 复算值。
  const recomputed = contextProviderContentDigest(declaration);
  const storedDigest = String(versionRow.content_digest ?? '');
  if (!isDigest(storedDigest)
    || recomputed !== storedDigest
    || declaration.schemaVersion !== CONTEXT_SCHEMA_VERSION
    || String(versionRow.type_schema_version ?? '') !== CONTEXT_SCHEMA_VERSION) {
    throw contextError(409, CONTEXT_REFERENCE_CLOSURE_ERROR_CODES.CONTENT_INTEGRITY_INVALID,
      `context version ${versionId} failed content integrity closure (declaration digest recompute / schema version)`, {
        assetVersionId: versionId,
        stored: storedDigest || null,
        recomputed,
        declarationSchemaVersion: declaration.schemaVersion ?? null,
        typeSchemaVersion: versionRow.type_schema_version ?? null,
      });
  }

  // 4) Verification result：精确版本 + Digest 上的 passed 评估结果。
  const passedRun = (await db.query(
    `SELECT id, asset_version_id, content_digest, dataset_version, gate_version, status, checks, finished_at
       FROM asset_evaluation_runs
      WHERE asset_version_id=$1 AND content_digest=$2 AND gate_version=$3 AND status='passed'
      ORDER BY finished_at DESC NULLS LAST, created_at DESC LIMIT 1`,
    [versionId, storedDigest, CONTEXT_VERIFICATION_GATE],
  )).rows[0];
  if (!passedRun) {
    const anyRun = (await db.query(
      `SELECT id, status, gate_version, content_digest
         FROM asset_evaluation_runs
        WHERE asset_version_id=$1 AND content_digest=$2 AND gate_version=$3
        ORDER BY finished_at DESC NULLS LAST, created_at DESC LIMIT 1`,
      [versionId, storedDigest, CONTEXT_VERIFICATION_GATE],
    )).rows[0];
    if (anyRun) {
      throw contextError(409, CONTEXT_ERROR_CODES.EVALUATION_FAILED,
        `context version ${versionId} evaluation ${anyRun.id} is ${anyRun.status}; a passed ${CONTEXT_VERIFICATION_GATE} run is required`, {
          assetVersionId: versionId, evaluationRunId: anyRun.id ?? null, status: anyRun.status ?? null,
        });
    }
    throw contextError(409, CONTEXT_REFERENCE_CLOSURE_ERROR_CODES.VERIFICATION_MISSING,
      `context version ${versionId} has no passed ${CONTEXT_VERIFICATION_GATE} evaluation run for digest ${storedDigest}`, {
        assetVersionId: versionId, contentDigest: storedDigest, gateVersion: CONTEXT_VERIFICATION_GATE,
      });
  }
  const checks = Array.isArray(passedRun.checks) ? passedRun.checks : [];
  if (checks.length === 0 || !checks.every((check: any) => check?.status === 'passed')) {
    throw contextError(409, CONTEXT_ERROR_CODES.EVALUATION_FAILED,
      `context version ${versionId} evaluation ${passedRun.id} has missing or failed checks`, {
        assetVersionId: versionId, evaluationRunId: passedRun.id ?? null,
      });
  }

  const closure: ContextReferenceClosure = {
    provider: {
      providerId: String(provider.id),
      providerRef: String(provider.provider_ref),
      delivery: CONTEXT_DELIVERY,
    },
    exactVersion: { assetId, assetVersionId: versionId, version: versionLabel },
    identity: { assetId, assetVersionId: versionId, tenantId: String(definition.tenant_id) },
    contentIntegrity: {
      contentDigest: storedDigest,
      declarationDigest: recomputed,
      schemaVersion: CONTEXT_SCHEMA_VERSION,
    },
    verification: {
      evaluationRunId: String(passedRun.id),
      gateVersion: CONTEXT_VERIFICATION_GATE,
      status: 'passed',
      verificationDigest: contextReferenceVerificationDigest(passedRun),
      verifiedAt: passedRun.finished_at ? new Date(passedRun.finished_at).toISOString() : null,
    },
  };
  return assertContextReferenceClosureComplete(closure);
}
