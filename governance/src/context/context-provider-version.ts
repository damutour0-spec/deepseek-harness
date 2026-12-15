/**
 * EAAGP-PHASE2-P1 / P1-4：Context Provider 资产化（asset_type=context 创建 / 版本 / 冻结 / 发布 + 绑定投影）。
 *
 * 复用 Asset V2，不新建资产/版本体系：
 *   - 逻辑身份：`asset_definition`（kind / asset_type_code = 'context'）；
 *   - 不可变版本：`asset_version`（id=<assetId>@<version>，`content_digest` = provider 声明 canonical JSON digest）；
 *   - 类型 schema：`eaagp.context/v1`（v58 已注册）；
 *   - 生命周期：`asset_lifecycle_event`（事件权威）+ `asset_version.lifecycle_state`（投影）；
 *   - 评估：`asset_evaluation_runs` 记录**真实执行**的 `context.provider-contract/1` 确定性校验结果，
 *     并把结果投影回 `asset_version.eval_status`（passed/failed，与评估行同事务）；
 *   - 注册投影：`context_provider_definitions`（v62 扩列 asset_id / asset_version_id / provider_ref / delivery）。
 *
 * 与 P0 信封 digest 的差异在冻结 INSERT 时写完：
 *   context 契约要求 `content_digest` = provider 声明 canonical JSON 复算值。
 *   `compiled_digest`、`source_digest`、`asset_type_code`、`type_schema_version` 与它同一条 INSERT 写入。
 *   随后只写 FROZEN 事件（投影列）。任一步失败整体回滚，不再在 INSERT 之后更新这些内容列。
 */
import type { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { digestContent } from '../compiler.js';
import { freezeAssetVersion, projectAssetEvaluationStatus } from '../asset-production.js';
import {
  deriveLifecycleState,
  getAssetVersionLifecycle,
  recordLifecycleEvent,
  transitionAssetVersionLifecycle,
} from '../asset-lifecycle.js';
import { createAssetDefinition } from '../assets/catalog-service.js';
import { actorOf, requestIdOf } from '../assets/identity.js';
import {
  CONTEXT_ASSET_ID_PATTERN,
  CONTEXT_ASSET_TYPE_CODE,
  CONTEXT_DELIVERY,
  CONTEXT_ERROR_CODES,
  CONTEXT_PROVIDER_REF_PATTERN,
  CONTEXT_SCHEMA_VERSION,
  CONTEXT_VERSION_LABEL_PATTERN,
  UNBOUND_BINDING,
  assertProviderRef,
  buildContextProviderContent,
  contextError,
  contextProviderContentDigest,
  normalizeProviderDeclaration,
  versionLabelOfProviderRef,
  type ContextProviderBinding,
  type ContextProviderDeclaration,
} from './context-provider-contract.js';

const nonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

/** 内部：把 Provider 声明固化为 context 资产版本（不发布）。 */
export async function freezeContextProviderVersion(pool: Pool, req: any, input: {
  assetId: string;
  version: string;
  providerId: string;
  providerRef: string;
  declaration: ContextProviderDeclaration;
  label?: string | null;
}): Promise<{ versionId: string; contentDigest: string; version: any; content: Record<string, unknown> }> {
  const assetId = String(input.assetId).trim();
  if (!CONTEXT_ASSET_ID_PATTERN.test(assetId)) {
    throw contextError(422, CONTEXT_ERROR_CODES.DECLARATION_INVALID,
      'context asset id must match ^context\\.[a-z0-9][a-z0-9._-]{1,120}$', { assetId });
  }
  const versionLabel = String(input.version).trim();
  if (!CONTEXT_VERSION_LABEL_PATTERN.test(versionLabel)) {
    throw contextError(422, CONTEXT_ERROR_CODES.VERSION_LABEL_INVALID,
      'context provider version must be semantic major.minor.patch', { version: versionLabel });
  }
  const providerRef = assertProviderRef(input.providerRef);
  if (versionLabelOfProviderRef(providerRef) !== versionLabel) {
    throw contextError(409, CONTEXT_ERROR_CODES.REF_MISMATCH,
      `providerRef ${providerRef} must end with the bound asset version ${versionLabel}`, { providerRef, version: versionLabel });
  }
  const definition = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [assetId])).rows[0];
  if (!definition) throw contextError(404, 'ASSET_NOT_FOUND', `context asset ${assetId} not found`);
  const tenantId = String(definition.tenant_id);
  const content = buildContextProviderContent({
    providerId: input.providerId,
    providerRef,
    declaration: input.declaration,
    tenantId,
    label: input.label ?? null,
  });
  const contentDigest = contextProviderContentDigest(content);
  const versionId = `${assetId}@${versionLabel}`;
  const actor = actorOf(req);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const frozen = await freezeAssetVersion(client as any, {
      assetId,
      version: versionLabel,
      content: { schema: content, deps: [], acl: {}, source: {} },
      createdBy: actor.actorId,
      protectedColumns: {
        contentDigest,
        compiledDigest: contentDigest,
        sourceDigest: digestContent({ providerId: input.providerId, providerRef, tenantId }),
        assetTypeCode: CONTEXT_ASSET_TYPE_CODE,
        typeSchemaVersion: CONTEXT_SCHEMA_VERSION,
      },
    });
    if (!frozen?.id) throw contextError(409, 'ASSET_VERSION_ALREADY_EXISTS', `asset version ${versionId} disappeared during freeze`);
    await client.query(
      'UPDATE asset_definition SET asset_type_code=$2, updated_at=now() WHERE id=$1 AND (asset_type_code IS DISTINCT FROM $2)',
      [assetId, CONTEXT_ASSET_TYPE_CODE],
    );
    await recordLifecycleEvent(client, {
      assetId,
      versionId,
      toState: 'FROZEN',
      fromState: null,
      actorType: actor.actorType,
      actorId: actor.actorId,
      requestId: requestIdOf(req),
      tenantId,
      reason: 'context provider declaration frozen as eaagp.context/v1',
      contentDigest,
      idempotencyKey: `context-provider:freeze:${versionId}:${contentDigest}`,
      safeReasonCode: 'ASSET_VERSION_FROZEN',
    });
    await client.query('COMMIT');
    return { versionId, contentDigest, version: frozen, content };
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** 确保 context 资产存在（复用 P0 `createAssetDefinition`，不直接 INSERT）。 */
export async function ensureContextAsset(pool: Pool, req: any, input: {
  assetId: string;
  name?: string | null;
  tenantId?: string | null;
  owner?: string | null;
}): Promise<any> {
  const assetId = String(input.assetId).trim();
  if (!CONTEXT_ASSET_ID_PATTERN.test(assetId)) {
    throw contextError(422, CONTEXT_ERROR_CODES.DECLARATION_INVALID,
      'context asset id must match ^context\\.[a-z0-9][a-z0-9._-]{1,120}$', { assetId });
  }
  const existing = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [assetId])).rows[0];
  if (existing) {
    const kind = String(existing.asset_type_code ?? existing.canonical_kind ?? existing.kind ?? '').toLowerCase();
    if (kind !== CONTEXT_ASSET_TYPE_CODE) {
      throw contextError(409, CONTEXT_ERROR_CODES.DECLARATION_INVALID,
        `asset ${assetId} exists but is not a context asset`, { assetId, kind });
    }
    if (input.tenantId && String(existing.tenant_id) !== String(input.tenantId)) {
      throw contextError(409, CONTEXT_ERROR_CODES.TENANT_MISMATCH,
        `asset ${assetId} belongs to a different tenant`, { assetId });
    }
    return existing;
  }
  const syntheticReq = { auth: req?.auth, id: req?.id, body: {} };
  return createAssetDefinition(pool, {
    ...syntheticReq,
    body: {
      id: assetId,
      kind: CONTEXT_ASSET_TYPE_CODE,
      canonicalKind: CONTEXT_ASSET_TYPE_CODE,
      name: input.name ?? assetId,
      tenantId: input.tenantId ?? undefined,
      owner: input.owner ?? (typeof req?.auth?.userId === 'string' ? req.auth.userId : null),
    },
  });
}

/**
 * 确定性 Provider 契约评估（`context.provider-contract/1`）。
 * 只做本地结构/摘要复算，不触达外部系统；结果写入 asset_evaluation_runs 作为真实证据。
 */
export function evaluateContextProviderContract(version: any, definition: any): { status: 'passed' | 'failed'; checks: Array<Record<string, unknown>> } {
  const schema = version?.schema ?? null;
  const checks: Array<Record<string, unknown>> = [];
  const add = (id: string, ok: boolean, detail?: unknown) => checks.push({ id, status: ok ? 'passed' : 'failed', ...(detail === undefined ? {} : { detail }) });
  add('schema-version', version?.type_schema_version === CONTEXT_SCHEMA_VERSION, { actual: version?.type_schema_version ?? null });
  add('content-schema-version', schema?.schemaVersion === CONTEXT_SCHEMA_VERSION, { actual: schema?.schemaVersion ?? null });
  add('provider-ref-format', typeof schema?.providerRef === 'string' && CONTEXT_PROVIDER_REF_PATTERN.test(schema.providerRef), { providerRef: schema?.providerRef ?? null });
  add('provider-ref-consistent', schema?.provider?.providerRef === schema?.providerRef, {
    declarationRef: schema?.provider?.providerRef ?? null, topLevelRef: schema?.providerRef ?? null,
  });
  add('delivery-reference', schema?.delivery === CONTEXT_DELIVERY, { delivery: schema?.delivery ?? null });
  add('source-kind', ['request-facts', 'knowledge-snapshot', 'ragflow-index'].includes(schema?.provider?.sourceKind), { sourceKind: schema?.provider?.sourceKind ?? null });
  add('sections', Array.isArray(schema?.provider?.sections) && schema.provider.sections.length > 0, { sections: schema?.provider?.sections ?? null });
  const freshness = schema?.provider?.freshnessSeconds;
  add('freshness', Number.isInteger(freshness) && freshness >= 1 && freshness <= 86400, { freshnessSeconds: freshness ?? null });
  const recomputed = schema ? contextProviderContentDigest(schema) : null;
  add('digest-recompute', Boolean(recomputed) && recomputed === version?.content_digest, {
    recomputed, stored: version?.content_digest ?? null,
  });
  const expectedScope = definition?.tenant_id ? `tenant:${definition.tenant_id}` : null;
  add('access-scope', Boolean(expectedScope) && schema?.accessScope === expectedScope, {
    accessScope: schema?.accessScope ?? null, expected: expectedScope,
  });
  const config = schema?.provider?.config ?? {};
  const forbidden = Object.keys(config).filter((key) => /^(secret|apikey|api_key|password|passwd|token|credential|credentials|privatekey|private_key)$/i.test(key));
  add('no-plaintext-secret', forbidden.length === 0, forbidden.length ? { keys: forbidden } : undefined);
  return { status: checks.every((check) => check.status === 'passed') ? 'passed' : 'failed', checks };
}

async function recordEvaluation(pool: Pool, input: {
  version: any;
  tenantId: string;
  actorId: string;
  status: 'passed' | 'failed';
  checks: Array<Record<string, unknown>>;
}): Promise<{ evaluationRunId: string; replayed: boolean }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const projectStatus = async () => {
      // 与其它类型评估门同口径：通过 asset-production 共享投影路径回写兼容列 eval_status，
      // 供 RolePackage 组包等同 digest 门禁使用；评估行与投影同事务提交。
      await projectAssetEvaluationStatus(client, {
        versionId: input.version.id,
        status: input.status,
        contentDigest: input.version.content_digest,
      });
    };
    if (input.status === 'passed') {
      const existing = (await client.query(
        `SELECT id FROM asset_evaluation_runs
          WHERE asset_version_id=$1 AND content_digest=$2 AND status='passed'
          ORDER BY finished_at DESC NULLS LAST, created_at DESC LIMIT 1`,
        [input.version.id, input.version.content_digest],
      )).rows[0];
      if (existing) {
        await projectStatus();
        await client.query('COMMIT');
        return { evaluationRunId: existing.id, replayed: true };
      }
    }
    const id = `aer.ctx.${randomUUID()}`;
    await client.query(
      `INSERT INTO asset_evaluation_runs
         (id, tenant_id, asset_version_id, content_digest, dataset_version, gate_version, status, checks, created_by, finished_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,now())`,
      [
        id, input.tenantId, input.version.id, input.version.content_digest,
        'context-provider-contract/v1', 'context.provider-contract/1', input.status,
        JSON.stringify(input.checks), input.actorId,
      ],
    );
    await projectStatus();
    await client.query('COMMIT');
    return { evaluationRunId: id, replayed: false };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function lifecycleReq(req: any, versionId: string, to: string) {
  return { auth: req?.auth, id: req?.id, params: { versionId }, body: { to } };
}

/**
 * 发布 context 资产版本：真实评估 → EVALUATED → PUBLISHED（复用权威生命周期状态机）。
 * 未通过评估时**不**伪造 passed 行，直接 409 `CONTEXT_PROVIDER_EVALUATION_FAILED`。
 */
export async function publishContextProviderVersion(pool: Pool, req: any, versionId: string): Promise<Record<string, unknown>> {
  const version = (await pool.query('SELECT * FROM asset_version WHERE id=$1', [versionId])).rows[0];
  if (!version) throw contextError(404, 'ASSET_VERSION_NOT_FOUND', `asset version ${versionId} not found`);
  if (String(version.asset_type_code ?? '').toLowerCase() !== CONTEXT_ASSET_TYPE_CODE && version.type_schema_version !== CONTEXT_SCHEMA_VERSION) {
    throw contextError(422, CONTEXT_ERROR_CODES.DECLARATION_INVALID, `asset version ${versionId} is not an eaagp.context/v1 version`, {
      assetTypeCode: version.asset_type_code ?? null, typeSchemaVersion: version.type_schema_version ?? null,
    });
  }
  const definition = (await pool.query('SELECT * FROM asset_definition WHERE id=$1', [version.asset_id])).rows[0];
  const evaluation = evaluateContextProviderContract(version, definition);
  const actor = actorOf(req);
  const recorded = await recordEvaluation(pool, {
    version,
    tenantId: String(definition?.tenant_id ?? 'default'),
    actorId: actor.actorId,
    status: evaluation.status,
    checks: evaluation.checks,
  });
  if (evaluation.status !== 'passed') {
    throw contextError(409, CONTEXT_ERROR_CODES.EVALUATION_FAILED,
      'context provider declaration failed the context.provider-contract/1 evaluation', {
        evaluationRunId: recorded.evaluationRunId, failedChecks: evaluation.checks.filter((check) => check.status !== 'passed'),
      });
  }
  let state = deriveLifecycleState(version, definition).state;
  if (state === 'FROZEN') {
    await transitionAssetVersionLifecycle(pool, lifecycleReq(req, versionId, 'EVALUATED'));
    state = 'EVALUATED';
  }
  if (state !== 'PUBLISHED') {
    await transitionAssetVersionLifecycle(pool, lifecycleReq(req, versionId, 'PUBLISHED'));
    state = 'PUBLISHED';
  }
  const lifecycle = await getAssetVersionLifecycle(pool, { ...lifecycleReq(req, versionId, 'PUBLISHED'), query: {}, body: {} });
  const fresh = (await pool.query('SELECT * FROM asset_version WHERE id=$1', [versionId])).rows[0];
  return {
    assetId: version.asset_id,
    assetVersionId: versionId,
    contentDigest: fresh?.content_digest ?? version.content_digest,
    typeSchemaVersion: fresh?.type_schema_version ?? version.type_schema_version,
    evaluationRunId: recorded.evaluationRunId,
    evaluationReplayed: recorded.replayed,
    state,
    lifecycle,
  };
}

/**
 * 创建（或复用）context 资产并冻结/发布一个 provider 声明版本。
 * `publish=false` 时只到 FROZEN（Studio 灰度/草稿场景），Session 引用仍会 fail-closed。
 */
export async function createContextProviderVersion(pool: Pool, req: any, input: {
  assetId: string;
  version: string;
  providerId: string;
  providerRef: string;
  declarationInput: any;
  name?: string | null;
  tenantId?: string | null;
  owner?: string | null;
  publish?: boolean;
}): Promise<Record<string, unknown>> {
  // 先校验声明再创建资产：非法声明不应留下孤立资产/审计噪声。
  const declaration = normalizeProviderDeclaration(input.declarationInput, {
    providerId: input.providerId, providerRef: input.providerRef,
  });
  const asset = await ensureContextAsset(pool, req, {
    assetId: input.assetId,
    name: input.name ?? `Context Provider ${input.providerId}`,
    tenantId: input.tenantId ?? null,
    owner: input.owner ?? null,
  });
  const frozen = await freezeContextProviderVersion(pool, req, {
    assetId: asset.id,
    version: input.version,
    providerId: input.providerId,
    providerRef: input.providerRef,
    declaration,
  });
  const published = input.publish === false ? null : await publishContextProviderVersion(pool, req, frozen.versionId);
  return {
    asset,
    assetVersionId: frozen.versionId,
    contentDigest: frozen.contentDigest,
    providerRef: input.providerRef,
    delivery: CONTEXT_DELIVERY,
    declaration,
    state: published?.state ?? 'FROZEN',
    published,
  };
}

/** 读取 Provider 的资产绑定投影；坏绑定 fail-closed（供 describe / check-access / resolve / P1-5 复用）。 */
export async function loadContextProviderBinding(pool: { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> }, provider: any): Promise<ContextProviderBinding> {
  if (!nonEmptyString(provider?.asset_id) || !nonEmptyString(provider?.asset_version_id)) return { ...UNBOUND_BINDING };
  if (!nonEmptyString(provider?.provider_ref)) return { ...UNBOUND_BINDING };
  const row = (await pool.query(
    `SELECT av.*, ad.tenant_id AS definition_tenant_id, ad.status AS definition_status,
            ad.current_version AS definition_current_version, ad.asset_type_code AS definition_asset_type_code
       FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id
      WHERE av.id=$1`,
    [provider.asset_version_id],
  )).rows[0];
  if (!row) {
    throw contextError(409, CONTEXT_ERROR_CODES.ASSET_UNBOUND,
      `provider ${provider.id} references missing asset version ${provider.asset_version_id}`, {
        providerId: provider.id, assetVersionId: provider.asset_version_id,
      });
  }
  if (row.asset_id !== provider.asset_id) {
    throw contextError(409, CONTEXT_ERROR_CODES.REF_MISMATCH,
      `provider ${provider.id} asset_id does not match the bound asset version`, {
        providerId: provider.id, assetId: provider.asset_id, versionAssetId: row.asset_id,
      });
  }
  if (row.type_schema_version !== CONTEXT_SCHEMA_VERSION) {
    throw contextError(409, 'ASSET_LEGACY_SCHEMA_PROMOTION_REQUIRED',
      `bound version ${row.id} is ${row.type_schema_version ?? 'untyped'}, CONTEXT requires ${CONTEXT_SCHEMA_VERSION}`, {
        assetVersionId: row.id, typeSchemaVersion: row.type_schema_version ?? null,
      });
  }
  const declaration = row.schema ?? null;
  if (declaration?.provider?.providerRef !== provider.provider_ref) {
    throw contextError(409, CONTEXT_ERROR_CODES.REF_MISMATCH,
      `provider_ref ${provider.provider_ref} does not match the bound version declaration`, {
        providerRef: provider.provider_ref, declarationRef: declaration?.provider?.providerRef ?? null,
      });
  }
  if ((declaration?.delivery ?? null) !== CONTEXT_DELIVERY || (provider.delivery ?? null) !== CONTEXT_DELIVERY) {
    throw contextError(409, CONTEXT_ERROR_CODES.REF_MISMATCH,
      'context provider delivery must be REFERENCE', { providerDelivery: provider.delivery ?? null, declarationDelivery: declaration?.delivery ?? null });
  }
  const effective = deriveLifecycleState(row, {
    status: row.definition_status,
    current_version: row.definition_current_version,
    asset_type_code: row.definition_asset_type_code,
  });
  return {
    bound: true,
    assetId: row.asset_id,
    assetVersionId: row.id,
    providerRef: provider.provider_ref,
    delivery: CONTEXT_DELIVERY,
    lifecycleState: effective.state,
    contentDigest: row.content_digest ?? null,
    schemaVersion: row.type_schema_version,
    versionLabel: row.version,
    tenantId: row.definition_tenant_id ?? null,
    assetStatus: row.definition_status ?? null,
    declaration,
  };
}

/** 新 Session 引用门（契约 §3 CONTEXT 分支 / §5.1）：未绑定或未发布 → fail-closed。 */
export function assertProviderBindingForSession(binding: ContextProviderBinding, options: { providerId?: string } = {}): ContextProviderBinding {
  if (!binding.bound) {
    throw contextError(409, CONTEXT_ERROR_CODES.ASSET_UNBOUND,
      'this context provider is not bound to a frozen/published eaagp.context/v1 asset version; new sessions must not reference it', {
        providerId: options.providerId ?? null, hint: 'bind via POST /api/v1/context-providers/:id/bind-asset',
      });
  }
  if (binding.lifecycleState !== 'PUBLISHED') {
    throw contextError(409, CONTEXT_ERROR_CODES.VERSION_NOT_PUBLISHED,
      `context provider asset version is ${binding.lifecycleState ?? 'unknown'}, new sessions require PUBLISHED`, {
        providerId: options.providerId ?? null, assetVersionId: binding.assetVersionId ?? null,
      });
  }
  if (binding.delivery !== CONTEXT_DELIVERY) {
    throw contextError(409, CONTEXT_ERROR_CODES.REF_MISMATCH, 'context provider delivery must be REFERENCE', {
      providerId: options.providerId ?? null, delivery: binding.delivery ?? null,
    });
  }
  return binding;
}

/** 对外可读的绑定视图（不含 raw declaration；供 describe/check-access 响应）。 */
export function providerBindingView(binding: ContextProviderBinding): Record<string, unknown> {
  return {
    bound: binding.bound,
    assetId: binding.assetId,
    assetVersionId: binding.assetVersionId,
    providerRef: binding.providerRef,
    delivery: binding.delivery,
    lifecycleState: binding.lifecycleState,
    contentDigest: binding.contentDigest,
    schemaVersion: binding.schemaVersion,
    versionLabel: binding.versionLabel,
    tenantId: binding.tenantId,
    assetStatus: binding.assetStatus,
  };
}
