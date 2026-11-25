/**
 * EAAGP-PHASE2-P1 / P1-2：Tool Asset v2 + MCP Server v1 契约（内容模型 / 校验 / PDP 映射）。
 *
 * 依据：
 *   docs/contracts/phase2-p1-tool-model.md §1–§5、§7（错误码）
 *   docs/contracts/phase2-p1-asset-unified-contract.md §2（类型注册）、§8（域内错误码）
 *   docs/adr/0014-unified-asset-model-tool-knowledge-context.md
 *
 * 边界：
 *   - 本模块只做「内容契约 + 校验 + PDP 映射 + 运行时绑定读取」；不新建资产身份/版本表，
 *     内容仍写 `asset_version.schema`（复用 Asset V2 freeze/生命周期/审计）。
 *   - `security.permissionRef` 映射为 PDP action；PDP resource 固定
 *     `<namespace>-tool:<runtimeToolName>`（P0 ERP 映射结果逐字不变：erp.tool.invoke + erp-tool:*）。
 *   - 内容禁止 endpoint/账号/secret/SQL 正文；只能存 endpointRef/secretRef（与 P0 secret-policy 一致）。
 *
 * Digest 说明（P1-2 实施注记，见 docs/contracts/phase2-p1-tool-implementation-notes.md）：
 *   - inputDigest/outputDigest = digestContent(schema.inputSchema / schema.outputSchema)，可复算；
 *   - Tool 契约内容 digest = digestContent(整个 eaagp.tool/v2 JSON)，由 freeze 后的类型投影写入
 *     `asset_version.compiled_digest`（`asset_version.content_digest` 保持 P0 冻结信封公式
 *     digestContent({schema,deps,acl,source})，不改写既有 digest 语义）。
 */
import { digestContent } from '../compiler.js';
import { assetError } from '../assets/identity.js';
import { findSecretMaterial } from './secret-policy.js';

type Db = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export const TOOL_SCHEMA_VERSION = 'eaagp.tool/v2';
export const MCP_SERVER_SCHEMA_VERSION = 'eaagp.mcp-server/v1';
export const TOOL_VALIDATOR_ID = 'eaagp.tool-validation/v2';
export const MCP_SERVER_VALIDATOR_ID = 'eaagp.mcp-server-validation/v1';

export const TOOL_ASSET_ID_PATTERN = /^tool\.[a-z0-9][a-z0-9._-]{1,120}$/;
export const TOOL_NAME_PATTERN = /^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_]*$/;
export const TOOL_NAMESPACE_PATTERN = /^[a-z][a-z0-9_-]{1,31}$/;
export const TOOL_PERMISSION_REF_PATTERN = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;
export const MCP_SERVER_NAME_PATTERN = /^[a-z][a-z0-9-]{1,31}$/;
export const TOOL_PROTOCOLS = Object.freeze(['MCP'] as const);
export const TOOL_PROTOCOL_VERSIONS = Object.freeze(['2025-06-18', '2025-03-26', '2024-11-05'] as const);
export const TOOL_EXECUTION_MODES = Object.freeze(['gateway', 'connector', 'local'] as const);
export const TOOL_RISK_CLASSES = Object.freeze(['READ', 'WRITE', 'ADMIN'] as const);
export const MCP_SERVER_TRANSPORTS = Object.freeze(['stdio', 'http'] as const);
/** 允许 Tool 引用的 MCP Server 版本状态（FROZEN 起即可被引用）。 */
export const TOOL_PROVIDER_LIFECYCLE_STATES = Object.freeze(['FROZEN', 'EVALUATED', 'APPROVED', 'PUBLISHED'] as const);
export const TOOL_SCHEMA_SUBTREE_LIMIT_BYTES = 64 * 1024;
export const TOOL_CONTENT_LIMIT_BYTES = 1024 * 1024;
export const MCP_SERVER_CONTENT_LIMIT_BYTES = 262144;

export const TOOL_ERROR_CODES = Object.freeze({
  TOOL_ASSET_NOT_FOUND: 'TOOL_ASSET_NOT_FOUND',
  TOOL_ASSET_ID_MISMATCH: 'TOOL_ASSET_ID_MISMATCH',
  TOOL_PROVIDER_VERSION_NOT_FOUND: 'TOOL_PROVIDER_VERSION_NOT_FOUND',
  TOOL_PROVIDER_TYPE_INVALID: 'TOOL_PROVIDER_TYPE_INVALID',
  TOOL_PROVIDER_REF_MISMATCH: 'TOOL_PROVIDER_REF_MISMATCH',
  TOOL_SCHEMA_DIGEST_MISMATCH: 'TOOL_SCHEMA_DIGEST_MISMATCH',
  TOOL_NAME_MISMATCH: 'TOOL_NAME_MISMATCH',
  TOOL_PROTOCOL_UNSUPPORTED: 'TOOL_PROTOCOL_UNSUPPORTED',
  TOOL_PERMISSION_REF_INVALID: 'TOOL_PERMISSION_REF_INVALID',
  TOOL_SECRET_MATERIAL_FORBIDDEN: 'TOOL_SECRET_MATERIAL_FORBIDDEN',
  TOOL_EXECUTION_MODE_INVALID: 'TOOL_EXECUTION_MODE_INVALID',
  TOOL_NOT_IN_ROLE_PACKAGE: 'TOOL_NOT_IN_ROLE_PACKAGE',
  TOOL_DENIED: 'TOOL_DENIED',
  TOOL_AUTHORIZATION_UNAVAILABLE: 'TOOL_AUTHORIZATION_UNAVAILABLE',
  TOOL_INVOCATION_NOT_RECORDED: 'TOOL_INVOCATION_NOT_RECORDED',
  TOOL_RUNTIME_BINDING_INVALID: 'TOOL_RUNTIME_BINDING_INVALID',
  ASSET_TYPE_CONTENT_INVALID: 'ASSET_TYPE_CONTENT_INVALID',
  ASSET_LEGACY_SCHEMA_PROMOTION_REQUIRED: 'ASSET_LEGACY_SCHEMA_PROMOTION_REQUIRED',
} as const);

export interface ToolPdpBinding {
  action: string;
  resource: string;
  namespace: string;
  runtimeToolName: string;
}

export interface NormalizedToolContent {
  content: Record<string, any>;
  assetId: string;
  name: string;
  runtimeToolName: string;
  namespace: string;
  permissionRef: string;
  inputDigest: string;
  outputDigest: string;
  contractDigest: string;
  provider: { assetId: string; assetVersionId: string; mcpServerName: string };
}

export interface ToolRuntimeBinding {
  assetId: string;
  assetVersionId: string;
  version: string;
  tenantId: string;
  contentDigest: string;
  contractDigest: string;
  lifecycleState: string;
  content: Record<string, any>;
}

const isRecord = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

function contentInvalid(message: string, details?: Record<string, unknown>): never {
  throw assetError(422, TOOL_ERROR_CODES.ASSET_TYPE_CONTENT_INVALID, message, details);
}

function forbidden(message: string, details?: Record<string, unknown>): never {
  throw assetError(422, TOOL_ERROR_CODES.TOOL_SECRET_MATERIAL_FORBIDDEN, message, details);
}

/** 禁止字段：endpoint/账号/密码/secret/SQL 正文（*Ref 引用形式允许）。 */
const FORBIDDEN_MATERIAL_KEY = /^(?:endpoint|url|account|username|password|passwd|secret|token|api[_-]?key|access[_-]?token|client[_-]?secret|private[_-]?key|sql|sqltext|statement)$/i;

function assertNoMaterial(value: unknown, path = '$'): void {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoMaterial(item, `${path}[${index}]`));
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, item] of Object.entries(value)) {
    const next = `${path}.${key}`;
    if (FORBIDDEN_MATERIAL_KEY.test(key) && item !== undefined && item !== null && item !== '') {
      forbidden(`tool content must not carry ${key}; store only endpointRef/secretRef references`, { path: next });
    }
    assertNoMaterial(item, next);
  }
}

function normalizeJsonSchema(value: unknown, field: string): Record<string, any> {
  if (!isRecord(value)) contentInvalid(`${field} must be a JSON Schema object`, { field });
  const bytes = Buffer.byteLength(JSON.stringify(value), 'utf8');
  if (bytes > TOOL_SCHEMA_SUBTREE_LIMIT_BYTES) {
    contentInvalid(`${field} exceeds ${TOOL_SCHEMA_SUBTREE_LIMIT_BYTES} bytes`, { field, bytes });
  }
  if (!Object.prototype.hasOwnProperty.call(value, 'additionalProperties')) {
    contentInvalid(`${field}.additionalProperties must be explicit`, { field });
  }
  return value as Record<string, any>;
}

function assertDigest(value: unknown, field: string, expected: string): void {
  if (typeof value !== 'string' || value !== expected) {
    throw assetError(409, TOOL_ERROR_CODES.TOOL_SCHEMA_DIGEST_MISMATCH, `${field} does not match the canonical schema digest`, {
      field, expected, actual: typeof value === 'string' ? value : null,
    });
  }
}

/**
 * 纯内容校验（不访问 DB）：结构、schema digest、permissionRef、secret scan。
 * `assetId` 传入时校验 `schema.id` 与资产 id 逐字一致。
 */
export function validateToolContentShape(
  content: unknown,
  options: { assetId?: string | null } = {},
): NormalizedToolContent {
  if (!isRecord(content)) contentInvalid('tool content must be a JSON object');
  if (content.schemaVersion !== TOOL_SCHEMA_VERSION) {
    contentInvalid(`schemaVersion must be ${TOOL_SCHEMA_VERSION}`, { schemaVersion: content.schemaVersion ?? null });
  }
  const bytes = Buffer.byteLength(JSON.stringify(content), 'utf8');
  if (bytes > TOOL_CONTENT_LIMIT_BYTES) {
    contentInvalid(`tool content exceeds ${TOOL_CONTENT_LIMIT_BYTES} bytes`, { bytes });
  }
  const id = isNonEmptyString(content.id) ? content.id.trim() : '';
  if (!TOOL_ASSET_ID_PATTERN.test(id)) {
    throw assetError(422, TOOL_ERROR_CODES.TOOL_ASSET_ID_MISMATCH, 'tool content id must match ^tool\\.[a-z0-9][a-z0-9._-]{1,120}$', { id });
  }
  if (isNonEmptyString(options.assetId) && options.assetId !== id) {
    throw assetError(409, TOOL_ERROR_CODES.TOOL_ASSET_ID_MISMATCH, 'tool content id must equal the asset definition id', {
      assetId: options.assetId, contentId: id,
    });
  }
  const name = isNonEmptyString(content.name) ? content.name.trim() : '';
  const runtimeToolName = isNonEmptyString(content.runtimeToolName) ? content.runtimeToolName.trim() : '';
  if (!TOOL_NAME_PATTERN.test(name) || !TOOL_NAME_PATTERN.test(runtimeToolName)) {
    throw assetError(422, TOOL_ERROR_CODES.TOOL_NAME_MISMATCH, 'name/runtimeToolName must match <namespace>.<operation>', { name, runtimeToolName });
  }
  if (name !== runtimeToolName) {
    throw assetError(422, TOOL_ERROR_CODES.TOOL_NAME_MISMATCH, 'name and runtimeToolName must be identical in P1', { name, runtimeToolName });
  }
  const namespace = isNonEmptyString(content.namespace) ? content.namespace.trim() : '';
  if (!TOOL_NAMESPACE_PATTERN.test(namespace) || name.split('.')[0] !== namespace) {
    throw assetError(422, TOOL_ERROR_CODES.TOOL_NAME_MISMATCH, 'namespace must match the name prefix', { namespace, name });
  }
  if (!isRecord(content.provider)) contentInvalid('provider is required', { field: 'provider' });
  const provider = content.provider as Record<string, any>;
  for (const field of ['assetId', 'assetVersionId', 'mcpServerName']) {
    if (!isNonEmptyString(provider[field])) contentInvalid(`provider.${field} is required`, { field: `provider.${field}` });
  }
  if (!/^mcp-server-[a-z0-9][a-z0-9-]*$/.test(provider.assetId)) {
    contentInvalid('provider.assetId must reference an mcp-server asset id', { assetId: provider.assetId });
  }
  if (!String(provider.assetVersionId).startsWith(`${provider.assetId}@`)) {
    throw assetError(409, TOOL_ERROR_CODES.TOOL_PROVIDER_VERSION_NOT_FOUND, 'provider.assetVersionId must be <providerAssetId>@<version>', {
      assetVersionId: provider.assetVersionId,
    });
  }
  if (!MCP_SERVER_NAME_PATTERN.test(provider.mcpServerName)) {
    throw assetError(422, TOOL_ERROR_CODES.TOOL_PROVIDER_REF_MISMATCH, 'provider.mcpServerName must match ^[a-z][a-z0-9-]{1,31}$', {
      mcpServerName: provider.mcpServerName,
    });
  }
  if (content.protocol !== 'MCP') {
    throw assetError(422, TOOL_ERROR_CODES.TOOL_PROTOCOL_UNSUPPORTED, 'P1 only supports protocol MCP', { protocol: content.protocol ?? null });
  }
  if (!TOOL_PROTOCOL_VERSIONS.includes(content.protocolVersion)) {
    throw assetError(422, TOOL_ERROR_CODES.TOOL_PROTOCOL_UNSUPPORTED, 'protocolVersion is not a supported MCP version', {
      protocolVersion: content.protocolVersion ?? null, supported: [...TOOL_PROTOCOL_VERSIONS],
    });
  }
  if (!TOOL_EXECUTION_MODES.includes(content.executionMode)) {
    throw assetError(422, TOOL_ERROR_CODES.TOOL_EXECUTION_MODE_INVALID, 'executionMode must be gateway/connector/local (lowercase)', {
      executionMode: content.executionMode ?? null,
    });
  }
  if (!isRecord(content.schema)) contentInvalid('schema is required', { field: 'schema' });
  const schema = content.schema as Record<string, any>;
  const inputSchema = normalizeJsonSchema(schema.inputSchema, 'schema.inputSchema');
  const outputSchema = normalizeJsonSchema(schema.outputSchema, 'schema.outputSchema');
  const inputDigest = digestContent(inputSchema);
  const outputDigest = digestContent(outputSchema);
  assertDigest(schema.inputDigest, 'schema.inputDigest', inputDigest);
  assertDigest(schema.outputDigest, 'schema.outputDigest', outputDigest);
  if (!isRecord(content.security)) contentInvalid('security is required', { field: 'security' });
  const security = content.security as Record<string, any>;
  const permissionRef = isNonEmptyString(security.permissionRef) ? security.permissionRef.trim() : '';
  if (!TOOL_PERMISSION_REF_PATTERN.test(permissionRef)) {
    throw assetError(422, TOOL_ERROR_CODES.TOOL_PERMISSION_REF_INVALID, 'security.permissionRef must match <namespace>.tool.invoke', {
      permissionRef,
    });
  }
  if (!TOOL_RISK_CLASSES.includes(security.riskClass)) {
    contentInvalid('security.riskClass must be READ/WRITE/ADMIN', { riskClass: security.riskClass ?? null });
  }
  if (!Array.isArray(security.dataScopes) || security.dataScopes.some((scope: unknown) => typeof scope !== 'string')) {
    contentInvalid('security.dataScopes must be an array of strings', { field: 'security.dataScopes' });
  }
  if (typeof security.requiresApproval !== 'boolean') {
    contentInvalid('security.requiresApproval must be boolean', { field: 'security.requiresApproval' });
  }
  if ((security.riskClass === 'WRITE' || security.riskClass === 'ADMIN') && security.requiresApproval !== true) {
    contentInvalid('WRITE/ADMIN tools must declare requiresApproval=true', { riskClass: security.riskClass });
  }
  const secrets = findSecretMaterial(content);
  if (secrets.length) forbidden('tool content carries secret material; store only secretRef', { paths: secrets });
  assertNoMaterial(content);
  return {
    content,
    assetId: id,
    name,
    runtimeToolName,
    namespace,
    permissionRef,
    inputDigest,
    outputDigest,
    contractDigest: digestContent(content),
    provider: {
      assetId: provider.assetId,
      assetVersionId: provider.assetVersionId,
      mcpServerName: provider.mcpServerName,
    },
  };
}

function typeCodeOf(row: any): string {
  return String(row?.asset_type_code ?? row?.canonical_kind ?? row?.kind ?? '').trim().toLowerCase();
}

/**
 * Freeze/验证入口：内容契约 + provider（MCP Server 版本）存在/类型/生命周期/引用一致性。
 * 返回规范化内容，调用方可继续走既有 freezeAssetVersion（不重写资产体系）。
 */
export async function validateToolV2Content(
  db: Db,
  input: { assetId?: string | null; content: unknown; versionLabel?: string | null },
): Promise<NormalizedToolContent> {
  const normalized = validateToolContentShape(input.content, { assetId: input.assetId ?? null });
  const assetId = normalized.assetId;
  const definition = (await db.query('SELECT * FROM asset_definition WHERE id=$1', [assetId])).rows[0];
  if (!definition) throw assetError(404, TOOL_ERROR_CODES.TOOL_ASSET_NOT_FOUND, `tool asset ${assetId} not found`, { assetId });
  if (typeCodeOf(definition) !== 'tool') {
    throw assetError(422, TOOL_ERROR_CODES.ASSET_TYPE_CONTENT_INVALID, `asset ${assetId} is not a tool asset`, {
      assetId, assetType: typeCodeOf(definition),
    });
  }
  const provider = normalized.provider;
  const providerVersion = (await db.query(
    `SELECT av.*, ad.asset_type_code AS provider_type_code, ad.canonical_kind AS provider_canonical_kind,
            ad.kind AS provider_kind, ad.tenant_id AS provider_tenant_id, ad.id AS provider_asset_id
       FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id
      WHERE av.id=$1`,
    [provider.assetVersionId],
  )).rows[0];
  if (!providerVersion) {
    throw assetError(409, TOOL_ERROR_CODES.TOOL_PROVIDER_VERSION_NOT_FOUND, `provider version ${provider.assetVersionId} not found`, {
      providerAssetVersionId: provider.assetVersionId,
    });
  }
  if (providerVersion.provider_tenant_id !== definition.tenant_id) {
    throw assetError(409, TOOL_ERROR_CODES.TOOL_PROVIDER_VERSION_NOT_FOUND, 'provider version is not visible to this tool tenant', {
      providerAssetVersionId: provider.assetVersionId,
    });
  }
  if (providerVersion.provider_asset_id !== provider.assetId || typeCodeOf({
    asset_type_code: providerVersion.provider_type_code,
    canonical_kind: providerVersion.provider_canonical_kind,
    kind: providerVersion.provider_kind,
  }) !== 'mcp-server') {
    throw assetError(422, TOOL_ERROR_CODES.TOOL_PROVIDER_TYPE_INVALID, 'provider.assetId must reference an mcp-server asset', {
      providerAssetId: provider.assetId,
    });
  }
  const providerState = providerVersion.lifecycle_state;
  if (!providerState || !TOOL_PROVIDER_LIFECYCLE_STATES.includes(providerState)) {
    throw assetError(409, TOOL_ERROR_CODES.TOOL_PROVIDER_VERSION_NOT_FOUND,
      `provider version ${provider.assetVersionId} must be FROZEN/EVALUATED/APPROVED/PUBLISHED before a tool can reference it`, {
        providerAssetVersionId: provider.assetVersionId, lifecycleState: providerState ?? null,
      });
  }
  const providerContent = providerVersion.schema;
  if (!isRecord(providerContent) || providerContent.schemaVersion !== MCP_SERVER_SCHEMA_VERSION) {
    throw assetError(409, TOOL_ERROR_CODES.TOOL_PROVIDER_VERSION_NOT_FOUND,
      `provider version ${provider.assetVersionId} does not carry ${MCP_SERVER_SCHEMA_VERSION}`, {
        providerAssetVersionId: provider.assetVersionId, schemaVersion: providerContent?.schemaVersion ?? null,
      });
  }
  if (providerContent.serverName !== provider.mcpServerName) {
    throw assetError(409, TOOL_ERROR_CODES.TOOL_PROVIDER_REF_MISMATCH, 'provider.mcpServerName does not match the provider version content', {
      mcpServerName: provider.mcpServerName, providerServerName: providerContent.serverName ?? null,
    });
  }
  if (!Array.isArray(providerContent.toolAllowlist) || !providerContent.toolAllowlist.includes(normalized.runtimeToolName)) {
    throw assetError(409, TOOL_ERROR_CODES.TOOL_PROVIDER_REF_MISMATCH, 'runtimeToolName is not in the provider toolAllowlist', {
      runtimeToolName: normalized.runtimeToolName,
    });
  }
  return normalized;
}

/** MCP Server v1 内容校验：只存引用、白名单、协议版本；secret 原文一律拒绝。 */
export function validateMcpServerV1Content(content: unknown): Record<string, any> {
  if (!isRecord(content)) contentInvalid('mcp-server content must be a JSON object');
  if (content.schemaVersion !== MCP_SERVER_SCHEMA_VERSION) {
    contentInvalid(`schemaVersion must be ${MCP_SERVER_SCHEMA_VERSION}`, { schemaVersion: content.schemaVersion ?? null });
  }
  const bytes = Buffer.byteLength(JSON.stringify(content), 'utf8');
  if (bytes > MCP_SERVER_CONTENT_LIMIT_BYTES) {
    contentInvalid(`mcp-server content exceeds ${MCP_SERVER_CONTENT_LIMIT_BYTES} bytes`, { bytes });
  }
  const serverName = isNonEmptyString(content.serverName) ? content.serverName.trim() : '';
  if (!MCP_SERVER_NAME_PATTERN.test(serverName)) {
    contentInvalid('serverName must match ^[a-z][a-z0-9-]{1,31}$', { serverName });
  }
  if (!MCP_SERVER_TRANSPORTS.includes(content.transport)) {
    contentInvalid('transport must be stdio or http', { transport: content.transport ?? null });
  }
  if (!TOOL_PROTOCOL_VERSIONS.includes(content.protocolVersion)) {
    throw assetError(422, TOOL_ERROR_CODES.TOOL_PROTOCOL_UNSUPPORTED, 'protocolVersion is not a supported MCP version', {
      protocolVersion: content.protocolVersion ?? null,
    });
  }
  const endpointRef = isNonEmptyString(content.endpointRef) ? content.endpointRef.trim() : '';
  const secretRef = isNonEmptyString(content.secretRef) ? content.secretRef.trim() : '';
  if (!endpointRef && !secretRef) contentInvalid('endpointRef or secretRef is required (references only)', { field: 'endpointRef/secretRef' });
  for (const [field, value] of [['endpointRef', endpointRef], ['secretRef', secretRef]] as const) {
    if (value && !/^[A-Za-z][A-Za-z0-9._:/-]{2,200}$/.test(value)) {
      contentInvalid(`${field} must be a bounded reference, not secret material`, { field, value });
    }
  }
  if (!Array.isArray(content.toolAllowlist) || content.toolAllowlist.length === 0
    || content.toolAllowlist.some((name: unknown) => !isNonEmptyString(name) || !TOOL_NAME_PATTERN.test(name.trim()))) {
    contentInvalid('toolAllowlist must be a non-empty array of <namespace>.<operation> names', { field: 'toolAllowlist' });
  }
  if (content.capabilities !== undefined && (!Array.isArray(content.capabilities)
    || content.capabilities.some((cap: unknown) => typeof cap !== 'string'))) {
    contentInvalid('capabilities must be an array of strings', { field: 'capabilities' });
  }
  if (content.connectorRef !== undefined && (!isNonEmptyString(content.connectorRef) || content.connectorRef.length > 200)) {
    contentInvalid('connectorRef must be a bounded string when present', { field: 'connectorRef' });
  }
  const secrets = findSecretMaterial(content);
  if (secrets.length) forbidden('mcp-server content carries secret material; store only endpointRef/secretRef', { paths: secrets });
  assertNoMaterial(content);
  return content;
}

/** PDP 映射：action = permissionRef；resource = `<namespace>-tool:<runtimeToolName>`（ERP 结果不变）。 */
export function toolPdpResource(namespace: string, runtimeToolName: string): string {
  if (!TOOL_NAMESPACE_PATTERN.test(namespace)) {
    throw assetError(422, TOOL_ERROR_CODES.TOOL_PERMISSION_REF_INVALID, 'namespace is not a valid PDP resource prefix', { namespace });
  }
  return `${namespace}-tool:${runtimeToolName}`;
}

export function toolPdpBinding(contentOrNormalized: {
  permissionRef?: string;
  security?: { permissionRef?: string };
  namespace: string;
  runtimeToolName: string;
}): ToolPdpBinding {
  const raw = contentOrNormalized.permissionRef ?? contentOrNormalized.security?.permissionRef;
  const permissionRef = isNonEmptyString(raw) ? raw.trim() : '';
  if (!TOOL_PERMISSION_REF_PATTERN.test(permissionRef)) {
    throw assetError(422, TOOL_ERROR_CODES.TOOL_PERMISSION_REF_INVALID, 'security.permissionRef is missing or invalid', { permissionRef });
  }
  return {
    action: permissionRef,
    resource: toolPdpResource(contentOrNormalized.namespace, contentOrNormalized.runtimeToolName),
    namespace: contentOrNormalized.namespace,
    runtimeToolName: contentOrNormalized.runtimeToolName,
  };
}

/**
 * 运行时绑定读取：Tool 版本必须存在、类型为 tool、生命周期可消费、内容为 eaagp.tool/v2 且 digest 可复算。
 * 返回 AssetVersion.content_digest（Manifest/Entry 权威 digest）与 Tool 契约内容 digest（compiled_digest）。
 */
export async function loadToolRuntimeBinding(db: Db, versionId: string): Promise<ToolRuntimeBinding> {
  const row = (await db.query(
    `SELECT av.*, ad.asset_type_code AS ad_type_code, ad.canonical_kind AS ad_canonical_kind,
            ad.kind AS ad_kind, ad.tenant_id AS ad_tenant_id, ad.id AS ad_id
       FROM asset_version av JOIN asset_definition ad ON ad.id=av.asset_id
      WHERE av.id=$1`,
    [versionId],
  )).rows[0];
  if (!row) throw assetError(404, TOOL_ERROR_CODES.TOOL_ASSET_NOT_FOUND, `tool asset version ${versionId} not found`, { versionId });
  const typeCode = String(row.ad_type_code ?? row.ad_canonical_kind ?? row.ad_kind ?? '').trim().toLowerCase();
  if (typeCode !== 'tool') {
    throw assetError(404, TOOL_ERROR_CODES.TOOL_ASSET_NOT_FOUND, `asset version ${versionId} is not a tool asset`, { versionId });
  }
  if (!row.lifecycle_state || !TOOL_PROVIDER_LIFECYCLE_STATES.includes(row.lifecycle_state)) {
    throw assetError(409, TOOL_ERROR_CODES.TOOL_PROVIDER_VERSION_NOT_FOUND,
      `tool version ${versionId} is not consumable (lifecycle_state=${row.lifecycle_state ?? 'null'})`, { versionId, lifecycleState: row.lifecycle_state ?? null });
  }
  const content = row.schema;
  if (!isRecord(content) || content.schemaVersion !== TOOL_SCHEMA_VERSION) {
    throw assetError(409, TOOL_ERROR_CODES.ASSET_LEGACY_SCHEMA_PROMOTION_REQUIRED,
      `tool version ${versionId} must be upgraded to ${TOOL_SCHEMA_VERSION} before runtime use`, {
        versionId, schemaVersion: content?.schemaVersion ?? null,
      });
  }
  const normalized = validateToolContentShape(content, { assetId: row.asset_id });
  return {
    assetId: String(row.asset_id),
    assetVersionId: String(row.id),
    version: String(row.version),
    tenantId: String(row.ad_tenant_id),
    contentDigest: String(row.content_digest),
    contractDigest: normalized.contractDigest,
    lifecycleState: String(row.lifecycle_state),
    content,
  };
}

/** 视图：Tool 契约 digest 可由内容复算；assetVersionContentDigest 是 Entry/Manifest 权威。 */
export function toolContentView(row: any): Record<string, unknown> {
  const content = row?.schema ?? {};
  return {
    assetId: row?.asset_id ?? null,
    assetVersionId: row?.id ?? null,
    version: row?.version ?? null,
    typeSchemaVersion: row?.type_schema_version ?? null,
    lifecycleState: row?.lifecycle_state ?? null,
    assetVersionContentDigest: row?.content_digest ?? null,
    toolContractDigest: content && typeof content === 'object' ? digestContent(content) : null,
    inputDigest: content?.schema?.inputDigest ?? null,
    outputDigest: content?.schema?.outputDigest ?? null,
    permissionRef: content?.security?.permissionRef ?? null,
    pdp: isNonEmptyString(content?.security?.permissionRef)
      && TOOL_NAMESPACE_PATTERN.test(String(content?.namespace ?? ''))
      && isNonEmptyString(content?.runtimeToolName)
      ? { action: content.security.permissionRef, resource: toolPdpResource(String(content.namespace), String(content.runtimeToolName)) }
      : null,
  };
}
