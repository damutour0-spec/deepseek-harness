/**
 * EAAGP-PHASE2-P0 / P0-2：AssetType Registry（类型注册 / 查询 / 校验入口骨架）。
 *
 * 依据（FROZEN 输入）：
 *   docs/planning/P0-1-对象边界与契约冻结.md §4（首批四类型 Type Definition）/§5.2（类型注册加表不加目录）/
 *     §9.1（Registry 查询/校验 API；类型 Schema 由 P0-3 细化）/§13
 *   docs/planning/EAAGP-PHASE2-架构草案-v0.1.md §3（Registry 目标/Type Definition/编译校验契约/Evaluator/Adapter）
 *
 * 边界：
 *   - 类型是**数据**（asset_type + asset_type_schema，多版本只读共存），不是路由里的 if/else；
 *     `asset_definition.kind` 保留为兼容别名，新写入/查询用 `asset_type_code`。
 *   - schemaVersion 必须显式；禁止 "latest"/"stable"（架构 §3.3.2）。
 *   - 校验入口（`POST /api/v1/asset-types/:code/validate`）：
 *     - `ontology` 类型已接入 P0-3 真 Compiler/Validator（四层报告 + `ONT_*` diagnostics，QA F-01）；
 *     - `tool` v2 / `mcp-server` v1 走 P1 专用校验器；
 *     - `knowledge` v2 / `context` v1 走 P1-10 专用校验器（`eaagp.knowledge-validation/v2` /
 *       `eaagp.context-validation/v1`，`skeleton:false`）；
 *     - 其余（含 P0 骨架 `knowledge` v1 / `skill`）仍是**结构性骨架**（JSON Schema 的 required/const/enum/type/minItems
 *       + 有界检查），响应以 `validatorId` + `skeleton:true` 明示，不冒充真校验；
 *     - 两条路径的 P0-2 响应形状（`valid`/`report` 语义与 HTTP 状态）保持不变，新增字段均为 additive。
 *   - 注册是治理写操作：需要 platform admin（AUTH_DISABLED 本地开发视为 dev admin），写 `ast.type.register` 审计。
 *   - 不新建第二套类型目录；不覆盖已注册的 schema 版本（只追加）。
 */
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { digestContent } from './compiler.js';
import { auditAssetAllow, assetRouteHandler } from './assets/audit-service.js';
import { actorOf, assetDenialError, assetError, requestIdOf } from './assets/identity.js';
import { ASSET_V2_ACTIONS } from './asset-permission.js';
import { registerOntologyRoutes } from './ontology-api.js';
import { compileOntology } from './ontology-compiler.js';
import { ONTOLOGY_ERROR_CODES } from './ontology-diagnostics.js';
import { ONTOLOGY_COMPILER_VERSION } from './ontology-schema.js';
import type { OntologyDependencySnapshot } from './ontology-types.js';
import {
  MCP_SERVER_SCHEMA_VERSION, MCP_SERVER_VALIDATOR_ID, TOOL_SCHEMA_VERSION, TOOL_VALIDATOR_ID,
  validateMcpServerV1Content, validateToolV2Content,
} from './tools/tool-contract.js';
import {
  KNOWLEDGE_SCHEMA_VERSION,
  KNOWLEDGE_VALIDATOR_ID,
  computeKnowledgeContentDigest,
  normalizeKnowledgeContent,
} from './knowledge/knowledge-contract.js';
import {
  CONTEXT_ERROR_CODES,
  CONTEXT_PROVIDER_REF_PATTERN,
  CONTEXT_SCHEMA_VERSION,
  contextError,
  contextProviderContentDigest,
  normalizeProviderDeclaration,
  sectionsForSourceKind,
} from './context/context-provider-contract.js';
import { parseAccessScope } from './delivery/session-manifest.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export const ASSET_TYPE_STATUSES = Object.freeze(['active', 'disabled'] as const);
export const ASSET_CONTENT_MODELS = Object.freeze(['typed', 'bounded_json', 'hybrid'] as const);
export const MAX_TYPE_SCHEMA_BYTES = 1048576;
export const ASSET_TYPE_CODE_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
/** Evaluator/Adapter id 允许点号命名空间（如 ontology.semantic）。 */
export const ASSET_REGISTRY_ID_PATTERN = /^[a-z][a-z0-9._-]{0,63}$/;
export const ASSET_TYPE_SCHEMA_VERSION_PATTERN = /^[a-z][a-z0-9._-]*\/v[0-9]+$/;
export const STRUCTURAL_VALIDATOR_ID = 'asset-type-structural-skeleton/v1';

export const ASSET_TYPE_NOT_FOUND_CODE = 'ASSET_TYPE_NOT_FOUND';
export const ASSET_TYPE_INVALID_CODE = 'ASSET_TYPE_INVALID';
export const ASSET_TYPE_CONFLICT_CODE = 'ASSET_TYPE_CONFLICT';
export const ASSET_TYPE_SCHEMA_CONFLICT_CODE = 'ASSET_TYPE_SCHEMA_CONFLICT';
export const ASSET_TYPE_SCHEMA_UNKNOWN_CODE = 'ASSET_TYPE_SCHEMA_VERSION_UNKNOWN';
export const ASSET_TYPE_SCHEMA_VERSION_INVALID_CODE = 'ASSET_TYPE_SCHEMA_VERSION_INVALID';
export const ASSET_TYPE_FORBIDDEN_CODE = 'ASSET_TYPE_FORBIDDEN';
export const ASSET_TYPE_CONTENT_INVALID_CODE = 'ASSET_TYPE_CONTENT_INVALID';
export const ASSET_TYPE_CONTENT_TOO_LARGE_CODE = 'ASSET_TYPE_CONTENT_TOO_LARGE';

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

export function normalizeAssetTypeCode(value: unknown): string {
  if (!isNonEmptyString(value)) throw assetError(422, ASSET_TYPE_INVALID_CODE, 'code must be a non-empty string', { field: 'code' });
  const code = value.trim().toLowerCase();
  if (!ASSET_TYPE_CODE_PATTERN.test(code)) {
    throw assetError(422, ASSET_TYPE_INVALID_CODE, 'code must match ^[a-z][a-z0-9_-]{0,31}$', { field: 'code', code });
  }
  return code;
}

function normalizeRegistryId(value: unknown, field: string): string {
  if (!isNonEmptyString(value)) throw assetError(422, ASSET_TYPE_INVALID_CODE, `${field} must be a non-empty string`, { field });
  const id = value.trim();
  if (!ASSET_REGISTRY_ID_PATTERN.test(id)) {
    throw assetError(422, ASSET_TYPE_INVALID_CODE, `${field} must match ^[a-z][a-z0-9._-]{0,63}$`, { field, value: id });
  }
  return id;
}

/** schemaVersion 必须显式、可版本化；禁止 latest/stable（P0-1 §4.0 / 架构 §3.3.2）。 */
export function normalizeSchemaVersion(value: unknown): string {
  if (!isNonEmptyString(value)) {
    throw assetError(422, ASSET_TYPE_SCHEMA_VERSION_INVALID_CODE, 'schemaVersion must be explicit (latest/stable are forbidden)', { field: 'schemaVersion' });
  }
  const version = value.trim();
  if (!ASSET_TYPE_SCHEMA_VERSION_PATTERN.test(version)) {
    throw assetError(422, ASSET_TYPE_SCHEMA_VERSION_INVALID_CODE, 'schemaVersion must look like eaagp.<type>/v<number>', { field: 'schemaVersion', schemaVersion: version });
  }
  return version;
}

function callerTenantId(req: any): string {
  const auth = req?.auth ?? {};
  if (isNonEmptyString(auth.defaultTenantId)) return auth.defaultTenantId.trim();
  if (Array.isArray(auth.tenantIds) && isNonEmptyString(auth.tenantIds[0])) return auth.tenantIds[0].trim();
  if (isNonEmptyString(auth.tenantId)) return auth.tenantId.trim();
  if (isNonEmptyString(auth.serviceTenantId)) return auth.serviceTenantId.trim();
  return 'platform';
}

function requirePlatformAdmin(req: any, resourceId: string): void {
  if (process.env.AUTH_DISABLED === 'true') return;
  const roles = Array.isArray(req?.auth?.roles)
    ? req.auth.roles.map((role: unknown) => String(role).trim().toLowerCase())
    : [];
  if (roles.includes('admin')) return;
  throw assetDenialError(403, ASSET_TYPE_FORBIDDEN_CODE, 'asset type registration requires a platform admin', {
    action: ASSET_V2_ACTIONS.typeRegister, resourceType: 'asset_type', resourceId,
  }, callerTenantId(req));
}

function typeView(row: any): Record<string, unknown> {
  return {
    code: row.code,
    type: row.code,
    displayName: row.display_name,
    schemaVersion: row.schema_version,
    contentModel: row.content_model,
    manifestType: row.manifest_type ?? null,
    deliveryChannels: Array.isArray(row.delivery_channels) ? row.delivery_channels : [],
    lifecyclePolicy: row.lifecycle_policy ?? {},
    limits: row.limits ?? {},
    status: row.status,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
  };
}

function schemaView(row: any, includeJsonSchema: boolean): Record<string, unknown> {
  const view: Record<string, unknown> = {
    schemaVersion: row.schema_version,
    status: row.status,
    validatorId: row.validator_id ?? null,
    compilerId: row.compiler_id ?? null,
    compilerVersion: row.compiler_version ?? null,
  };
  if (includeJsonSchema) view.jsonSchema = row.json_schema ?? null;
  return view;
}

function evaluatorView(row: any): Record<string, unknown> {
  return { evaluatorId: row.evaluator_id, evaluatorVersion: row.evaluator_version, config: row.config ?? {}, status: row.status };
}

function adapterView(row: any): Record<string, unknown> {
  return { adapterId: row.adapter_id, protocol: row.protocol, capabilities: row.capabilities ?? [], status: row.status };
}

/** 列出类型（默认全部；`status` 过滤 active/disabled）。列表不含 jsonSchema，详情才返回。 */
export async function listAssetTypes(db: Db, options: { status?: string | null } = {}): Promise<Array<Record<string, unknown>>> {
  const status = options.status ?? null;
  if (status !== null && !(ASSET_TYPE_STATUSES as readonly string[]).includes(status)) {
    throw assetError(400, ASSET_TYPE_INVALID_CODE, `status must be one of ${ASSET_TYPE_STATUSES.join('/')}`, { field: 'status' });
  }
  const types = (await db.query(
    `SELECT * FROM asset_type ${status ? 'WHERE status=$1' : ''} ORDER BY code`,
    status ? [status] : [],
  )).rows;
  if (!types.length) return [];
  const codes = types.map((row: any) => row.code);
  const schemas = (await db.query(
    'SELECT * FROM asset_type_schema WHERE asset_type_code = ANY($1::text[]) ORDER BY asset_type_code, schema_version',
    [codes],
  )).rows;
  const evaluators = (await db.query(
    'SELECT * FROM asset_type_evaluator WHERE asset_type_code = ANY($1::text[]) ORDER BY asset_type_code, evaluator_id, evaluator_version',
    [codes],
  )).rows;
  const adapters = (await db.query(
    'SELECT * FROM asset_type_adapter WHERE asset_type_code = ANY($1::text[]) ORDER BY asset_type_code, adapter_id',
    [codes],
  )).rows;
  return types.map((type: any) => ({
    ...typeView(type),
    schemaVersions: schemas.filter((row) => row.asset_type_code === type.code).map((row) => schemaView(row, false)),
    evaluators: evaluators.filter((row) => row.asset_type_code === type.code).map(evaluatorView),
    adapters: adapters.filter((row) => row.asset_type_code === type.code).map(adapterView),
  }));
}

/** 类型详情：含各 schema 版本的完整 jsonSchema（有界）。未知 code → null。 */
export async function getAssetType(db: Db, rawCode: string): Promise<Record<string, unknown> | null> {
  const code = normalizeAssetTypeCode(rawCode);
  const type = (await db.query('SELECT * FROM asset_type WHERE code=$1', [code])).rows[0];
  if (!type) return null;
  const schemas = (await db.query(
    'SELECT * FROM asset_type_schema WHERE asset_type_code=$1 ORDER BY schema_version',
    [code],
  )).rows;
  const evaluators = (await db.query(
    'SELECT * FROM asset_type_evaluator WHERE asset_type_code=$1 ORDER BY evaluator_id, evaluator_version',
    [code],
  )).rows;
  const adapters = (await db.query(
    'SELECT * FROM asset_type_adapter WHERE asset_type_code=$1 ORDER BY adapter_id',
    [code],
  )).rows;
  return {
    ...typeView(type),
    schemas: schemas.map((row) => schemaView(row, true)),
    evaluators: evaluators.map(evaluatorView),
    adapters: adapters.map(adapterView),
  };
}

/** fail-closed 断言：未注册/已停用的类型不能被冻结/评估/发布引用（P0-3/P0-4 复用入口）。 */
export async function assertAssetTypeRegistered(db: Db, rawCode: string): Promise<any> {
  const code = normalizeAssetTypeCode(rawCode);
  const row = (await db.query('SELECT * FROM asset_type WHERE code=$1', [code])).rows[0];
  if (!row) throw assetError(422, ASSET_TYPE_NOT_FOUND_CODE, `asset type ${code} is not registered`, { code });
  if (row.status !== 'active') throw assetError(422, ASSET_TYPE_NOT_FOUND_CODE, `asset type ${code} is disabled`, { code, status: row.status });
  return row;
}

/**
 * 解析 schemaVersion：显式传入则必须是已注册且 active 的版本；未传则用类型的当前指针
 * （仍是具体版本号，不是 latest 语义）。未知版本 fail-closed（422），不静默跳过校验。
 */
export async function resolveTypeSchemaVersion(db: Db, rawCode: string, requested?: unknown): Promise<{ type: any; schema: any; schemaVersion: string }> {
  const type = await assertAssetTypeRegistered(db, rawCode);
  const schemaVersion = requested === undefined || requested === null || requested === ''
    ? type.schema_version
    : normalizeSchemaVersion(requested);
  const schema = (await db.query(
    'SELECT * FROM asset_type_schema WHERE asset_type_code=$1 AND schema_version=$2',
    [type.code, schemaVersion],
  )).rows[0];
  if (!schema) throw assetError(422, ASSET_TYPE_SCHEMA_UNKNOWN_CODE, `schema version ${schemaVersion} is not registered for type ${type.code}`, { code: type.code, schemaVersion });
  if (schema.status !== 'active') throw assetError(422, ASSET_TYPE_SCHEMA_UNKNOWN_CODE, `schema version ${schemaVersion} is disabled for type ${type.code}`, { code: type.code, schemaVersion, status: schema.status });
  return { type, schema, schemaVersion };
}

// ==================== 结构性校验骨架（P0-3 替换为真 compiler/validator） ====================

export interface TypeDiagnostic {
  stage: 'SCHEMA' | 'SEMANTIC' | 'DEPENDENCY' | 'BUILD';
  code: string;
  path: string;
  message: string;
  severity: 'ERROR' | 'WARNING';
}

function valueType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * 基于已注册 JSON Schema 的最小结构校验（无第三方依赖）：
 *   - 顶层必须是 object；`required` 缺失、`properties[].const/enum/type/minItems` 不符逐条报码。
 * 不做 $ref/allOf/oneOf/pattern/format 等完整语义（P0-3 的四层 Validator 负责）。
 */
export function structuralValidate(jsonSchema: any, content: any, limits: any = {}): TypeDiagnostic[] {
  const diagnostics: TypeDiagnostic[] = [];
  const fail = (code: string, path: string, message: string) =>
    diagnostics.push({ stage: 'SCHEMA', code, path, message, severity: 'ERROR' });

  if (jsonSchema?.type === 'object' && valueType(content) !== 'object') {
    fail(ASSET_TYPE_CONTENT_INVALID_CODE, '/', 'content must be a JSON object');
    return diagnostics;
  }
  if (valueType(content) !== 'object') return diagnostics;

  const required = Array.isArray(jsonSchema?.required) ? jsonSchema.required : [];
  for (const field of required) {
    if (!(field in content) || content[field] === undefined || content[field] === null) {
      fail('ASSET_TYPE_SCHEMA_FIELD_REQUIRED', `/${field}`, `required field ${String(field)} is missing`);
    }
  }
  const properties = jsonSchema?.properties && typeof jsonSchema.properties === 'object' ? jsonSchema.properties : {};
  for (const [field, rule] of Object.entries<any>(properties)) {
    if (!(field in content) || content[field] === undefined) continue;
    const value = content[field];
    if (rule && Object.prototype.hasOwnProperty.call(rule, 'const') && value !== rule.const) {
      fail('ASSET_TYPE_SCHEMA_FIELD_CONST_MISMATCH', `/${field}`, `field ${field} must equal ${JSON.stringify(rule.const)}`);
    }
    if (rule && Array.isArray(rule.enum) && !rule.enum.includes(value)) {
      fail('ASSET_TYPE_SCHEMA_FIELD_ENUM_MISMATCH', `/${field}`, `field ${field} must be one of ${JSON.stringify(rule.enum)}`);
    }
    if (rule && typeof rule.type === 'string' && rule.type !== '*') {
      const actual = valueType(value);
      const expected = rule.type;
      const matches = expected === 'integer' ? Number.isInteger(value) : actual === expected;
      if (!matches) fail('ASSET_TYPE_SCHEMA_FIELD_TYPE_MISMATCH', `/${field}`, `field ${field} must be ${expected} (got ${actual})`);
    }
    if (rule && Number.isInteger(rule.minItems) && Array.isArray(value) && value.length < rule.minItems) {
      fail('ASSET_TYPE_SCHEMA_MIN_ITEMS', `/${field}`, `field ${field} requires at least ${rule.minItems} items`);
    }
  }

  const bytes = Buffer.byteLength(JSON.stringify(content), 'utf8');
  const limit = Number(limits?.compiledBytes ?? limits?.sourceBytes ?? MAX_TYPE_SCHEMA_BYTES);
  if (Number.isFinite(limit) && limit > 0 && bytes > limit) {
    fail(ASSET_TYPE_CONTENT_TOO_LARGE_CODE, '/', `content is ${bytes} bytes, exceeding the type limit of ${limit} bytes`);
  }
  return diagnostics;
}

function normalizeJsonSchema(value: unknown): Record<string, any> {
  if (value === undefined || value === null) return { type: 'object' };
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw assetError(422, ASSET_TYPE_INVALID_CODE, 'jsonSchema must be a JSON object', { field: 'jsonSchema' });
  }
  const bytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
  if (bytes > MAX_TYPE_SCHEMA_BYTES) {
    throw assetError(422, ASSET_TYPE_INVALID_CODE, `jsonSchema must be at most ${MAX_TYPE_SCHEMA_BYTES} bytes`, { bytes });
  }
  return value as Record<string, any>;
}

function normalizeStringArray(value: unknown, field: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw assetError(422, ASSET_TYPE_INVALID_CODE, `${field} must be an array of strings`, { field });
  return value.map((item) => {
    if (!isNonEmptyString(item)) throw assetError(422, ASSET_TYPE_INVALID_CODE, `${field} entries must be non-empty strings`, { field });
    return item.trim();
  });
}

function normalizeObject(value: unknown, field: string, maxBytes: number): Record<string, any> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw assetError(422, ASSET_TYPE_INVALID_CODE, `${field} must be a JSON object`, { field });
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > maxBytes) throw assetError(422, ASSET_TYPE_INVALID_CODE, `${field} exceeds ${maxBytes} bytes`, { field });
  return value as Record<string, any>;
}

/** 注册/追加一个类型（类型行 + schema 版本 + evaluators/adapters）。幂等；冲突 409；不覆盖旧 schema。 */
export async function registerAssetType(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const code = normalizeAssetTypeCode(body.code ?? body.type);
  requirePlatformAdmin(req, code);
  const displayName = isNonEmptyString(body.displayName ?? body.display_name)
    ? String(body.displayName ?? body.display_name).trim()
    : code;
  if (displayName.length > 120) throw assetError(422, ASSET_TYPE_INVALID_CODE, 'displayName must be at most 120 characters', { field: 'displayName' });
  const schemaVersion = normalizeSchemaVersion(body.schemaVersion ?? body.schema_version);
  const jsonSchema = normalizeJsonSchema(body.jsonSchema ?? body.schema);
  const contentModel = isNonEmptyString(body.contentModel) ? String(body.contentModel).trim() : 'bounded_json';
  if (!(ASSET_CONTENT_MODELS as readonly string[]).includes(contentModel)) {
    throw assetError(422, ASSET_TYPE_INVALID_CODE, `contentModel must be one of ${ASSET_CONTENT_MODELS.join('/')}`, { field: 'contentModel' });
  }
  const manifestType = isNonEmptyString(body.manifestType) ? String(body.manifestType).trim() : null;
  const deliveryChannels = normalizeStringArray(body.deliveryChannels, 'deliveryChannels');
  const lifecyclePolicy = normalizeObject(body.lifecyclePolicy, 'lifecyclePolicy', 4096);
  const limits = normalizeObject(body.limits, 'limits', 4096);
  const evaluators = Array.isArray(body.evaluators) ? body.evaluators : [];
  const adapters = Array.isArray(body.adapters) ? body.adapters : [];
  const actor = actorOf(req);
  const tenantId = callerTenantId(req);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = (await client.query('SELECT * FROM asset_type WHERE code=$1', [code])).rows[0];
    if (existing) {
      const same = existing.display_name === displayName
        && existing.schema_version === schemaVersion
        && existing.content_model === contentModel
        && (existing.manifest_type ?? null) === manifestType;
      if (!same) {
        throw assetError(409, ASSET_TYPE_CONFLICT_CODE, `asset type ${code} is already registered with a different definition`, {
          code,
          existing: { displayName: existing.display_name, schemaVersion: existing.schema_version, contentModel: existing.content_model, manifestType: existing.manifest_type ?? null },
          requested: { displayName, schemaVersion, contentModel, manifestType },
        });
      }
    } else {
      await client.query(
        `INSERT INTO asset_type (code, display_name, schema_version, content_model, manifest_type, delivery_channels, lifecycle_policy, limits, status)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb,'active')`,
        [code, displayName, schemaVersion, contentModel, manifestType,
          JSON.stringify(deliveryChannels), JSON.stringify(lifecyclePolicy), JSON.stringify(limits)],
      );
    }

    const existingSchema = (await client.query(
      'SELECT * FROM asset_type_schema WHERE asset_type_code=$1 AND schema_version=$2',
      [code, schemaVersion],
    )).rows[0];
    if (existingSchema) {
      if (digestContent(existingSchema.json_schema) !== digestContent(jsonSchema)) {
        throw assetError(409, ASSET_TYPE_SCHEMA_CONFLICT_CODE, `schema ${schemaVersion} of type ${code} is immutable once registered`, { code, schemaVersion });
      }
    } else {
      await client.query(
        `INSERT INTO asset_type_schema (asset_type_code, schema_version, json_schema, validator_id, compiler_id, compiler_version, status)
         VALUES ($1,$2,$3::jsonb,$4,NULL,NULL,'active')`,
        [code, schemaVersion, JSON.stringify(jsonSchema), STRUCTURAL_VALIDATOR_ID],
      );
    }

    for (const entry of evaluators) {
      const evaluatorId = normalizeRegistryId((entry as any)?.id ?? (entry as any)?.evaluatorId, 'evaluator.id');
      const evaluatorVersion = isNonEmptyString((entry as any)?.version ?? (entry as any)?.evaluatorVersion)
        ? String((entry as any).version ?? (entry as any).evaluatorVersion).trim()
        : '1';
      const config = normalizeObject((entry as any)?.config, 'evaluator.config', 4096);
      await client.query(
        `INSERT INTO asset_type_evaluator (asset_type_code, evaluator_id, evaluator_version, config, status)
         VALUES ($1,$2,$3,$4::jsonb,'active') ON CONFLICT (asset_type_code, evaluator_id, evaluator_version) DO NOTHING`,
        [code, evaluatorId, evaluatorVersion, JSON.stringify(config)],
      );
    }
    for (const entry of adapters) {
      const adapterId = normalizeRegistryId((entry as any)?.id ?? (entry as any)?.adapterId, 'adapter.id');
      const protocol = isNonEmptyString((entry as any)?.protocol) ? String((entry as any).protocol).trim() : 'artifact';
      const capabilities = normalizeStringArray((entry as any)?.capabilities, 'adapter.capabilities');
      await client.query(
        `INSERT INTO asset_type_adapter (asset_type_code, adapter_id, protocol, capabilities, status)
         VALUES ($1,$2,$3,$4::jsonb,'active') ON CONFLICT (asset_type_code, adapter_id) DO NOTHING`,
        [code, adapterId, protocol, JSON.stringify(capabilities)],
      );
    }

    const payload = {
      code,
      displayName,
      schemaVersion,
      contentModel,
      manifestType,
      deliveryChannels,
      schemaDigest: digestContent(jsonSchema),
      evaluators: evaluators.length,
      adapters: adapters.length,
      replayed: Boolean(existing && existingSchema),
    };
    // 仅真实新增时写审计；纯回放不重复记账（Manager C4：同一事实只记一次）。
    if (!existing || !existingSchema) {
      await auditAssetAllow(client, {
        tenantId,
        action: ASSET_V2_ACTIONS.typeRegister,
        resourceType: 'asset_type',
        resourceId: code,
        safeReasonCode: 'ASSET_TYPE_REGISTERED',
        actorType: actor.actorType,
        actorId: actor.actorId,
        requestId: requestIdOf(req),
        payload,
        payloadHash: digestContent(payload),
        classification: 'internal',
      });
    }
    await client.query('COMMIT');
    const detail = await getAssetType(pool, code);
    return { type: detail, idempotentReplay: Boolean(existing && existingSchema) };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

// ==================== Ontology P0-3 真校验接入（QA F-01） ====================

interface ResolvedTypeSchema {
  type: any;
  schema: any;
  schemaVersion: string;
}

function positiveLimit(value: unknown): number | undefined {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

/** 依赖快照与 `/api/v1/ontologies/*` 同形；显式非法时 fail-closed（422），不静默丢弃。 */
function normalizeOntologyDependencySnapshot(value: unknown): OntologyDependencySnapshot | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.DEPENDENCY_INVALID, 'dependencies must be an object', { field: 'dependencies' });
  }
  const snapshot = value as Record<string, unknown>;
  if (snapshot.tools !== undefined && !Array.isArray(snapshot.tools)) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.DEPENDENCY_INVALID, 'dependencies.tools must be an array', { field: 'dependencies.tools' });
  }
  if (snapshot.ontologies !== undefined && !Array.isArray(snapshot.ontologies)) {
    throw assetError(422, ONTOLOGY_ERROR_CODES.DEPENDENCY_INVALID, 'dependencies.ontologies must be an array', { field: 'dependencies.ontologies' });
  }
  return {
    tenantId: isNonEmptyString(snapshot.tenantId) ? snapshot.tenantId.trim() : undefined,
    tools: Array.isArray(snapshot.tools) ? snapshot.tools as any : [],
    ontologies: Array.isArray(snapshot.ontologies) ? snapshot.ontologies as any : [],
  };
}

/**
 * P0-3 真校验：ontology 内容（结构化 document 或 YAML source）走 Compiler/Validator 四层流水线。
 * P0-2 响应字段语义保留：`code/schemaVersion/valid/diagnostics/contentDigest`；
 * `validatorId` 改为 P0-3 validator；`report/layers/readyForBuild/counts/...` 为 additive 字段。
 * 失败仍返回 422 + `ASSET_TYPE_CONTENT_INVALID`（P0-2 契约），稳定 `ONT_*` 码/路径在 diagnostics，
 * 并 additively 提供 `firstError`，避免“假阳性”。
 */
function validateOntologyAssetTypeContent(
  resolved: ResolvedTypeSchema,
  content: unknown,
  body: Record<string, unknown>,
  req: any,
): Record<string, unknown> {
  const limits = resolved.type?.limits ?? {};
  const allowlist = Array.isArray(body.toolRefAllowlist)
    ? body.toolRefAllowlist.filter(isNonEmptyString).map((item) => item.trim())
    : undefined;
  const options = {
    compilerVersion: ONTOLOGY_COMPILER_VERSION,
    tenantId: callerTenantId(req),
    assetId: isNonEmptyString(body.assetId) ? String(body.assetId).trim() : undefined,
    dependencySnapshot: normalizeOntologyDependencySnapshot(body.dependencies ?? body.dependencySnapshot),
    toolRefAllowlist: allowlist,
    sourceBytesLimit: positiveLimit(limits.sourceBytes),
    compiledBytesLimit: positiveLimit(limits.compiledBytes),
    maxObjects: Number.isInteger(limits.maxObjects) ? Number(limits.maxObjects) : undefined,
    maxRules: Number.isInteger(limits.maxRules) ? Number(limits.maxRules) : undefined,
  };
  // 字符串按 YAML source 处理（P0-3 SoT）；对象按已解析 document 处理（内部/测试路径）。
  const result = typeof content === 'string'
    ? compileOntology({ source: content }, options)
    : compileOntology({ document: content }, options);
  const report = result.report;
  const response: Record<string, unknown> = {
    code: resolved.type.code,
    schemaVersion: resolved.schemaVersion,
    validatorId: report.validatorId,
    valid: report.valid,
    diagnostics: report.diagnostics,
    // P0-2 语义：提交内容的摘要（不是 compiledDigest）；compiledDigest 见 additive 字段。
    contentDigest: content === null || content === undefined ? null : digestContent(content),
    skeleton: false,
    readyForBuild: report.readyForBuild,
    layers: report.layers,
    counts: report.counts,
    compilerId: report.compilerId,
    compilerVersion: report.compilerVersion,
    sourceDigest: report.sourceDigest,
    compiledDigest: report.compiledDigest,
    toolRefs: report.toolRefs,
    dependencyClosure: report.dependencyClosure,
    report,
  };
  if (!response.valid) {
    const firstError = report.diagnostics.find((item) => item.severity === 'ERROR') ?? null;
    throw assetError(422, ASSET_TYPE_CONTENT_INVALID_CODE, 'asset content failed ontology compile/validation', {
      ...response,
      firstError,
    });
  }
  return response;
}

/**
 * P1-2 Tool v2 校验：内容契约 + provider 版本/类型/生命周期 + 两个 schema digest 复算。
 * 校验失败时保持 P0-2 的 422 `ASSET_TYPE_CONTENT_INVALID` 响应形状，域内码放在 `details.code`。
 */
async function validateToolAssetTypeContent(
  pool: Pool,
  resolved: ResolvedTypeSchema,
  content: unknown,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const assetId = isNonEmptyString(body.assetId) ? String(body.assetId).trim() : null;
  try {
    const normalized = await validateToolV2Content(pool, { assetId, content });
    return {
      code: resolved.type.code,
      schemaVersion: resolved.schemaVersion,
      validatorId: TOOL_VALIDATOR_ID,
      valid: true,
      diagnostics: [],
      contentDigest: content === null || content === undefined ? null : digestContent(content),
      toolContractDigest: normalized.contractDigest,
      assetId: assetId ?? normalized.assetId,
      inputDigest: normalized.inputDigest,
      outputDigest: normalized.outputDigest,
      permissionRef: normalized.permissionRef,
      pdp: {
        action: normalized.permissionRef,
        resource: `${normalized.namespace}-tool:${normalized.runtimeToolName}`,
      },
      skeleton: false,
    };
  } catch (error: any) {
    const response = {
      code: resolved.type.code,
      schemaVersion: resolved.schemaVersion,
      validatorId: TOOL_VALIDATOR_ID,
      valid: false,
      domainCode: error?.code ?? null,
      diagnostics: [{ stage: 'SEMANTIC', code: error?.code ?? ASSET_TYPE_CONTENT_INVALID_CODE, path: '/', message: error?.message ?? 'tool content is invalid', severity: 'ERROR' }],
      contentDigest: content === null || content === undefined ? null : digestContent(content),
      skeleton: false,
    };
    throw assetError(422, ASSET_TYPE_CONTENT_INVALID_CODE, 'asset content failed tool v2 validation', {
      ...response, domainDetails: error?.details ?? null,
    });
  }
}

/** P1-2 MCP Server v1 校验：serverName/transport/引用/白名单/协议版本/secret 扫描。 */
function validateMcpServerAssetTypeContent(
  resolved: ResolvedTypeSchema,
  content: unknown,
): Record<string, unknown> {
  try {
    const normalized = validateMcpServerV1Content(content);
    return {
      code: resolved.type.code,
      schemaVersion: resolved.schemaVersion,
      validatorId: MCP_SERVER_VALIDATOR_ID,
      valid: true,
      diagnostics: [],
      contentDigest: content === null || content === undefined ? null : digestContent(normalized),
      serverName: normalized.serverName,
      transport: normalized.transport,
      skeleton: false,
    };
  } catch (error: any) {
    const response = {
      code: resolved.type.code,
      schemaVersion: resolved.schemaVersion,
      validatorId: MCP_SERVER_VALIDATOR_ID,
      valid: false,
      domainCode: error?.code ?? null,
      diagnostics: [{ stage: 'SEMANTIC', code: error?.code ?? ASSET_TYPE_CONTENT_INVALID_CODE, path: '/', message: error?.message ?? 'mcp-server content is invalid', severity: 'ERROR' }],
      contentDigest: content === null || content === undefined ? null : digestContent(content),
      skeleton: false,
    };
    throw assetError(422, ASSET_TYPE_CONTENT_INVALID_CODE, 'asset content failed mcp-server v1 validation', {
      ...response, domainDetails: error?.details ?? null,
    });
  }
}

/** P1-10：knowledge/context 专用校验失败的统一出口（422 ASSET_TYPE_CONTENT_INVALID + 域内码）。 */
function invalidKnowledgeContextContent(
  resolved: ResolvedTypeSchema,
  validatorId: string,
  content: unknown,
  error: any,
  kind: 'knowledge' | 'context',
): never {
  const domainCode = error?.details?.domainCode
    ?? error?.code
    ?? (kind === 'knowledge' ? 'KNOWLEDGE_CONTENT_INVALID' : CONTEXT_ERROR_CODES.DECLARATION_INVALID);
  const response = {
    code: resolved.type.code,
    schemaVersion: resolved.schemaVersion,
    validatorId,
    valid: false,
    domainCode,
    diagnostics: [{
      stage: 'SEMANTIC',
      code: domainCode,
      path: error?.details?.field ? `/${String(error.details.field)}` : '/',
      message: error?.message ?? `${kind} content is invalid`,
      severity: 'ERROR',
    }],
    contentDigest: content === null || content === undefined ? null : digestContent(content),
    // P1-10 D4：不允许再以 skeleton:true 冒充真校验。
    skeleton: false,
  };
  throw assetError(422, ASSET_TYPE_CONTENT_INVALID_CODE, `asset content failed ${kind} v2 validation`, {
    ...response,
    domainDetails: error?.details ?? null,
  });
}

/**
 * P1-10 / D4：`eaagp.knowledge/v2` 专用校验。
 * 复用 `normalizeKnowledgeContent`（未知顶层键 / 禁止内联正文·chunk·向量 / 必填 complete / 有界），
 * 成功时 `contentDigest` 为冻结将写入的契约 §4.3 digest（不是 P0 信封 digest）。
 */
function validateKnowledgeAssetTypeContent(
  resolved: ResolvedTypeSchema,
  content: unknown,
): Record<string, unknown> {
  try {
    const normalized = normalizeKnowledgeContent(content);
    return {
      code: resolved.type.code,
      schemaVersion: resolved.schemaVersion,
      validatorId: KNOWLEDGE_VALIDATOR_ID,
      valid: true,
      diagnostics: [],
      contentDigest: computeKnowledgeContentDigest(normalized),
      required: normalized.required,
      documentManifest: {
        artifactId: normalized.documentManifest.artifactId,
        artifactDigest: normalized.documentManifest.artifactDigest,
        documentCount: normalized.documentManifest.documentCount,
        chunkCount: normalized.documentManifest.chunkCount,
      },
      skeleton: false,
    };
  } catch (error: any) {
    return invalidKnowledgeContextContent(resolved, KNOWLEDGE_VALIDATOR_ID, content, error, 'knowledge');
  }
}

const CONTEXT_CONTENT_KEYS = Object.freeze([
  'schemaVersion', 'label', 'provider', 'providerRef', 'delivery', 'required', 'accessScope', 'capabilities',
]);
const CONTEXT_PROVIDER_DECLARATION_KEYS = Object.freeze([
  'providerId', 'providerRef', 'sourceKind', 'supportedScopes', 'freshnessSeconds', 'authRequirements',
  'config', 'required', 'sections',
]);

/**
 * P1-10 / D4：`eaagp.context/v1` 专用校验。
 * 复用 `normalizeProviderDeclaration`（sourceKind / freshness / secretRef-only / snapshot·ragflow-index 约束）
 * 与 `sectionsForSourceKind`，并校验 providerRef（P1-11 D1 允许点）/ delivery / accessScope / 绑定回显。
 * 不触达外部 Provider，不写库。
 */
function validateContextAssetTypeContent(
  resolved: ResolvedTypeSchema,
  content: unknown,
): Record<string, unknown> {
  const invalid = (message: string, field?: string): never => {
    throw contextError(422, CONTEXT_ERROR_CODES.DECLARATION_INVALID, message, field ? { field } : undefined);
  };
  try {
    if (!content || typeof content !== 'object' || Array.isArray(content)) {
      invalid('context version content must be a JSON object', 'schema');
    }
    const record = content as Record<string, unknown>;
    const unknownTop = Object.keys(record).filter((key) => !CONTEXT_CONTENT_KEYS.includes(key));
    if (unknownTop.length) invalid(`unknown top-level keys ${unknownTop.join(',')} are not part of eaagp.context/v1`, 'schema');
    if (record.schemaVersion !== CONTEXT_SCHEMA_VERSION) invalid(`schemaVersion must equal ${CONTEXT_SCHEMA_VERSION}`, 'schemaVersion');
    if (typeof record.providerRef !== 'string' || !CONTEXT_PROVIDER_REF_PATTERN.test(record.providerRef.trim())) {
      invalid('providerRef must match ^[a-z0-9][a-z0-9._-]{0,127}@[0-9]+\\.[0-9]+\\.[0-9]+$', 'providerRef');
    }
    const providerRef = String(record.providerRef).trim();
    if (record.delivery !== 'REFERENCE') invalid('delivery must equal REFERENCE', 'delivery');
    if (typeof record.required !== 'boolean') invalid('required must be a boolean', 'required');
    if (typeof record.accessScope !== 'string' || !parseAccessScope(record.accessScope)) {
      invalid('accessScope must be tenant:/data-scope:/org-position:/user:', 'accessScope');
    }
    if (!record.provider || typeof record.provider !== 'object' || Array.isArray(record.provider)) {
      invalid('provider must be a JSON object', 'provider');
    }
    const provider = record.provider as Record<string, unknown>;
    const unknownProvider = Object.keys(provider).filter((key) => !CONTEXT_PROVIDER_DECLARATION_KEYS.includes(key));
    if (unknownProvider.length) invalid(`unknown provider keys ${unknownProvider.join(',')}`, 'provider');
    if (typeof provider.providerId !== 'string' || !provider.providerId.trim()) invalid('provider.providerId is required', 'provider.providerId');
    if (provider.providerRef !== providerRef) {
      throw contextError(422, CONTEXT_ERROR_CODES.REF_MISMATCH,
        'provider.providerRef must equal the top-level providerRef (single declaration per version)', {
          field: 'provider.providerRef', providerRef, declarationProviderRef: provider.providerRef ?? null,
        });
    }
    const declaration = normalizeProviderDeclaration(provider, {
      providerId: String(provider.providerId).trim(),
      providerRef,
    });
    const sections = sectionsForSourceKind(declaration.sourceKind);
    if (!Array.isArray(provider.sections) || provider.sections.length !== sections.length
      || provider.sections.some((section, index) => String(section) !== sections[index])) {
      invalid(`provider.sections must equal ${sections.join('/')} for sourceKind ${declaration.sourceKind}`, 'provider.sections');
    }
    if (record.capabilities !== undefined && record.capabilities !== null
      && (typeof record.capabilities !== 'object' || Array.isArray(record.capabilities))) {
      invalid('capabilities must be a JSON object when present', 'capabilities');
    }
    return {
      code: resolved.type.code,
      schemaVersion: resolved.schemaVersion,
      validatorId: 'eaagp.context-validation/v1',
      valid: true,
      diagnostics: [],
      contentDigest: contextProviderContentDigest(record),
      providerRef,
      sourceKind: declaration.sourceKind,
      required: record.required,
      accessScope: record.accessScope,
      sections,
      skeleton: false,
    };
  } catch (error: any) {
    return invalidKnowledgeContextContent(resolved, 'eaagp.context-validation/v1', content, error, 'context');
  }
}

/** POST /api/v1/asset-types/:code/validate —— 校验入口（ontology=P0-3 真校验；knowledge v2/context v1/tool v2/mcp v1=专用校验；其余=结构骨架）。纯计算，不落库、不写审计。 */
export async function validateAssetTypeContent(pool: Pool, req: any): Promise<Record<string, unknown>> {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const code = normalizeAssetTypeCode(req.params.code);
  const content = body.content ?? body.value ?? body.source ?? null;
  // P1-10：knowledge 的类型指针仍是 P0 v1（历史只读），P1 内容带显式 schemaVersion 时按其选择已注册 v2。
  const contentSchemaVersion = content && typeof content === 'object' && !Array.isArray(content)
    && typeof (content as Record<string, unknown>).schemaVersion === 'string'
    ? String((content as Record<string, unknown>).schemaVersion)
    : null;
  const inferredSchemaVersion = (code === 'knowledge' && contentSchemaVersion === KNOWLEDGE_SCHEMA_VERSION)
    || (code === 'context' && contentSchemaVersion === CONTEXT_SCHEMA_VERSION)
    ? contentSchemaVersion
    : undefined;
  const resolved = await resolveTypeSchemaVersion(pool, code, body.schemaVersion ?? body.schema_version ?? inferredSchemaVersion);
  if (resolved.type.code === 'ontology') {
    return validateOntologyAssetTypeContent(resolved, content, body, req);
  }
  if (resolved.type.code === 'knowledge' && resolved.schemaVersion === KNOWLEDGE_SCHEMA_VERSION) {
    return validateKnowledgeAssetTypeContent(resolved, content);
  }
  if (resolved.type.code === 'context' && resolved.schemaVersion === CONTEXT_SCHEMA_VERSION) {
    return validateContextAssetTypeContent(resolved, content);
  }
  if (resolved.type.code === 'tool' && resolved.schemaVersion === TOOL_SCHEMA_VERSION) {
    return validateToolAssetTypeContent(pool, resolved, content, body);
  }
  if (resolved.type.code === 'mcp-server' && resolved.schemaVersion === MCP_SERVER_SCHEMA_VERSION) {
    return validateMcpServerAssetTypeContent(resolved, content);
  }
  const diagnostics = structuralValidate(resolved.schema.json_schema, content, resolved.type.limits ?? {});
  const response = {
    code: resolved.type.code,
    schemaVersion: resolved.schemaVersion,
    validatorId: resolved.schema.validator_id ?? STRUCTURAL_VALIDATOR_ID,
    valid: diagnostics.every((item) => item.severity !== 'ERROR'),
    diagnostics,
    contentDigest: content === null || content === undefined ? null : digestContent(content),
    // 非 ontology 类型仍是结构骨架：显式标识，调用方不得把 valid=true 当作真校验通过。
    skeleton: true,
  };
  if (!response.valid) {
    const error = assetError(422, ASSET_TYPE_CONTENT_INVALID_CODE, 'asset content failed structural validation', response);
    error.details = { ...response };
    throw error;
  }
  return response;
}

export function registerAssetTypeRegistry(app: FastifyInstance, pool: Pool): void {
  // 只读：类型列表/详情（全局注册表，不按租户隔离；全局 onRequest 认证已在生产挂载）。
  app.get('/api/v1/asset-types', assetRouteHandler(pool, async (req: any) => {
    const status = typeof req.query?.status === 'string' && req.query.status.trim() ? req.query.status.trim().toLowerCase() : null;
    return { items: await listAssetTypes(pool, { status }), nextCursor: null };
  }));

  app.get('/api/v1/asset-types/:code', assetRouteHandler(pool, async (req: any) => {
    const detail = await getAssetType(pool, String(req.params.code));
    if (!detail) throw assetError(404, ASSET_TYPE_NOT_FOUND_CODE, `asset type ${String(req.params.code)} is not registered`);
    return detail;
  }));

  // 治理写：注册/追加类型（platform admin；写 ast.type.register 审计）。
  app.post('/api/v1/asset-types', assetRouteHandler(pool, (req: any) => registerAssetType(pool, req)));

  // 校验入口：ontology 走 P0-3 真 Compiler/Validator（四层报告 + ONT_*）；其余类型为结构骨架（skeleton:true）。
  app.post('/api/v1/asset-types/:code/validate', assetRouteHandler(pool, (req: any) => validateAssetTypeContent(pool, req)));

  // P0-3 接入点：Ontology Compiler/Validator API（独立模块，复用本 Registry 的类型/schema 断言与 limits；
  // 不改变 P0-2 的 HTTP 契约/diagnostics 形状，也不覆盖已注册 schema）。契约：
  // docs/contracts/phase2-ontology-contract.md §11。
  registerOntologyRoutes(app, pool);
}
