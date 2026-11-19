/**
 * EAAGP-003 S3：Connector 主体传播信封（warehouse／MCP envelope）。
 *
 * 设计依据：`implementation-slices.md` §5 S3（「Connector：warehouse／MCP envelope 传播
 * Principal／TaskRun／Assignment／Artifact／dataScope／payloadHash／policy，禁止匿名旧 API」）。
 *
 * 目标：
 *   1. 主体只从服务端认证上下文派生；匿名或自报主体在**构造**阶段即失败，调用方无法伪造 Connector 旁路；
 *   2. 信封绑定 TaskRun／Assignment／Artifact／contentDigest／payloadHash／policy，
 *      下游 Connector 校验「收到的请求」与「信封绑定」一致，防止换对象、换载荷、换策略；
 *   3. dataScope 必须是显式列表（禁止 `*`），与 `data-permission.ts` 的交集语义一致；
 *   4. 短 TTL（默认 60s，上限 5 min）+ nonce，超出窗口或换目的地即拒绝；
 *   5. 签名用 HMAC-SHA256（`CONNECTOR_ENVELOPE_SECRET` 或注入 secret）；生产建议升级为
 *      Ed25519／mTLS 服务密钥，本模块只锁定「必须签名＋必须校验」的口径，不改变该方向。
 *
 * 日志：`redactConnectorEnvelopeForLog` 只输出绑定摘要与主体 id 的短哈希，不输出签名与完整载荷。
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { canonicalJson, digestContent } from './compiler.js';

export const CONNECTOR_ENVELOPE_SCHEMA_VERSION = 'connector-envelope-v1';
export const CONNECTOR_ENVELOPE_SECRET_ENV = 'CONNECTOR_ENVELOPE_SECRET';
export const CONNECTOR_ENVELOPE_DEFAULT_TTL_MS = 60_000;
export const CONNECTOR_ENVELOPE_MAX_TTL_MS = 5 * 60 * 1000;
/** 允许的时钟偏差（下游节点／网关）。 */
export const CONNECTOR_ENVELOPE_CLOCK_SKEW_MS = 5_000;

export type ConnectorEnvelopeErrorCode =
  | 'AUTHENTICATION_REQUIRED'
  | 'CONNECTOR_ENVELOPE_INVALID'
  | 'CONNECTOR_ENVELOPE_EXPIRED'
  | 'CONNECTOR_ENVELOPE_BINDING_MISMATCH'
  | 'CONNECTOR_ENVELOPE_TENANT_MISMATCH'
  | 'CONNECTOR_ENVELOPE_KEY_UNAVAILABLE';

export class ConnectorEnvelopeError extends Error {
  readonly status: 401 | 403;
  readonly code: ConnectorEnvelopeErrorCode;
  constructor(status: 401 | 403, code: ConnectorEnvelopeErrorCode, message: string) {
    super(message);
    this.name = 'ConnectorEnvelopeError';
    this.status = status;
    this.code = code;
  }
}

export interface ConnectorPrincipalRef {
  kind: 'human' | 'node' | 'service' | 'runtime';
  subjectId: string;
  tenantId: string;
  roles: string[];
  statusVersion: number;
}

export interface ConnectorEnvelope {
  schemaVersion: typeof CONNECTOR_ENVELOPE_SCHEMA_VERSION;
  envelopeId: string;
  principal: ConnectorPrincipalRef;
  taskRunId: string;
  assignmentId: string;
  artifactId: string;
  contentDigest: string;
  dataScope: string[];
  payloadHash: string;
  policyVersion: string;
  policyDigest: string;
  issuedAt: string;
  expiresAt: string;
  nonce: string;
  signature: string;
}

export interface ConnectorEnvelopeInput {
  /** 只接受 `req.auth`；body 中的 principal／actor 不进入构造。 */
  auth: any;
  taskRunId: string;
  assignmentId: string;
  artifactId: string;
  contentDigest: string;
  dataScope: string[];
  payloadHash: string;
  policyVersion: string;
  policyDigest: string;
  envelopeId?: string;
  nonce?: string;
  ttlMs?: number;
}

export interface ConnectorEnvelopeOptions {
  secret?: string;
  now?: Date;
  envelopeId?: string;
  nonce?: string;
}

export interface ConnectorEnvelopeExpectation {
  tenantId?: string;
  taskRunId?: string;
  assignmentId?: string;
  artifactId?: string;
  contentDigest?: string;
  payloadHash?: string;
  policyDigest?: string;
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const uniqueStrings = (values: unknown[]): string[] =>
  [...new Set(values.filter(isNonEmptyString).map((value) => (value as string).trim()))].sort();
const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

function envelopeSecret(explicit?: string): string {
  const secret = isNonEmptyString(explicit)
    ? explicit.trim()
    : String(process.env[CONNECTOR_ENVELOPE_SECRET_ENV] ?? process.env.JWT_SECRET ?? '').trim();
  if (!secret) {
    throw new ConnectorEnvelopeError(403, 'CONNECTOR_ENVELOPE_KEY_UNAVAILABLE', 'no connector envelope signing secret is configured');
  }
  return secret;
}

export function connectorEnvelopeTtlMs(override?: number): number {
  const raw = typeof override === 'number' && Number.isFinite(override) && override > 0 ? override : CONNECTOR_ENVELOPE_DEFAULT_TTL_MS;
  return Math.min(Math.floor(raw), CONNECTOR_ENVELOPE_MAX_TTL_MS);
}

/** 待签名字段集合（固定顺序由 canonicalJson 归一，不依赖对象字面量顺序）。 */
function signingPayload(envelope: Omit<ConnectorEnvelope, 'signature'>): Record<string, unknown> {
  return {
    schemaVersion: envelope.schemaVersion,
    envelopeId: envelope.envelopeId,
    principal: envelope.principal,
    taskRunId: envelope.taskRunId,
    assignmentId: envelope.assignmentId,
    artifactId: envelope.artifactId,
    contentDigest: envelope.contentDigest,
    dataScope: envelope.dataScope,
    payloadHash: envelope.payloadHash,
    policyVersion: envelope.policyVersion,
    policyDigest: envelope.policyDigest,
    issuedAt: envelope.issuedAt,
    expiresAt: envelope.expiresAt,
    nonce: envelope.nonce,
  };
}

export function signConnectorEnvelope(envelope: Omit<ConnectorEnvelope, 'signature'>, secret: string): string {
  return 'hmac-sha256:' + createHmac('sha256', secret).update(canonicalJson(signingPayload(envelope))).digest('hex');
}

function requireHash(value: unknown, field: string): string {
  if (!isNonEmptyString(value) || !HASH_PATTERN.test(value.trim())) {
    throw new ConnectorEnvelopeError(403, 'CONNECTOR_ENVELOPE_INVALID', `${field} must be a sha256:<64 hex> digest`);
  }
  return value.trim();
}

function requireText(value: unknown, field: string): string {
  if (!isNonEmptyString(value)) {
    throw new ConnectorEnvelopeError(403, 'CONNECTOR_ENVELOPE_INVALID', `${field} is required`);
  }
  return value.trim();
}

function principalFromAuth(auth: any): ConnectorPrincipalRef {
  const nodeId = isNonEmptyString(auth?.nodeId) ? auth.nodeId.trim() : null;
  const serviceId = isNonEmptyString(auth?.serviceId) ? auth.serviceId.trim() : null;
  const userId = isNonEmptyString(auth?.userId) ? auth.userId.trim() : null;
  const kind = nodeId ? 'node' : serviceId ? 'service' : auth?.kind === 'runtime' ? 'runtime' : userId ? 'human' : null;
  const subjectId = nodeId ?? serviceId ?? userId;
  if (!kind || !subjectId) {
    throw new ConnectorEnvelopeError(401, 'AUTHENTICATION_REQUIRED', 'a connector envelope requires an authenticated principal derived from req.auth');
  }
  const tenantId = kind === 'node'
    ? auth?.tenantId
    : kind === 'service'
      ? auth?.serviceTenantId
      : Array.isArray(auth?.tenantIds) && auth.tenantIds.length > 0
        ? auth.tenantIds[0]
        : null;
  if (!isNonEmptyString(tenantId)) {
    throw new ConnectorEnvelopeError(403, 'CONNECTOR_ENVELOPE_INVALID', 'an authenticated principal requires an authoritative tenant binding');
  }
  return {
    kind,
    subjectId,
    tenantId: tenantId.trim(),
    roles: uniqueStrings(Array.isArray(auth?.roles) ? auth.roles : []),
    statusVersion: Number.isInteger(auth?.statusVersion) && auth.statusVersion >= 1 ? auth.statusVersion : 1,
  };
}

/**
 * 构造信封。任何绑定缺失／哈希格式错误／dataScope 通配／无签名密钥都失败（fail-closed）。
 * 返回完整信封（含签名），调用方在跨进程边界传递；不得把签名写入普通业务日志。
 */
export function buildConnectorEnvelope(input: ConnectorEnvelopeInput, options: ConnectorEnvelopeOptions = {}): ConnectorEnvelope {
  const principal = principalFromAuth(input.auth);
  const dataScope = uniqueStrings(Array.isArray(input.dataScope) ? input.dataScope : []);
  if (dataScope.length === 0) {
    throw new ConnectorEnvelopeError(403, 'CONNECTOR_ENVELOPE_INVALID', 'dataScope must be an explicit non-empty list');
  }
  if (dataScope.includes('*')) {
    throw new ConnectorEnvelopeError(403, 'CONNECTOR_ENVELOPE_INVALID', 'dataScope must not be a wildcard');
  }
  const now = options.now ?? new Date();
  const ttlMs = connectorEnvelopeTtlMs(input.ttlMs);
  const envelopeId = isNonEmptyString(input.envelopeId) ? input.envelopeId.trim()
    : isNonEmptyString(options.envelopeId) ? options.envelopeId.trim()
      : `env_${digestContent({ principal: principal.subjectId, nonce: options.nonce ?? null, at: now.toISOString() }).slice(7, 23)}`;
  const unsigned: Omit<ConnectorEnvelope, 'signature'> = {
    schemaVersion: CONNECTOR_ENVELOPE_SCHEMA_VERSION,
    envelopeId,
    principal,
    taskRunId: requireText(input.taskRunId, 'taskRunId'),
    assignmentId: requireText(input.assignmentId, 'assignmentId'),
    artifactId: requireText(input.artifactId, 'artifactId'),
    contentDigest: requireHash(input.contentDigest, 'contentDigest'),
    dataScope,
    payloadHash: requireHash(input.payloadHash, 'payloadHash'),
    policyVersion: requireText(input.policyVersion, 'policyVersion'),
    policyDigest: requireHash(input.policyDigest, 'policyDigest'),
    issuedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + ttlMs).toISOString(),
    nonce: isNonEmptyString(input.nonce) ? input.nonce.trim()
      : isNonEmptyString(options.nonce) ? options.nonce.trim()
        : `nonce_${digestContent({ envelopeId, at: now.toISOString() }).slice(7, 23)}`,
  };
  return { ...unsigned, signature: signConnectorEnvelope(unsigned, envelopeSecret(options.secret)) };
}

/** 校验信封；返回规范化信封（下游可据此构造 PDP 输入）。任何不匹配都抛出，不返回布尔。 */
export function verifyConnectorEnvelope(
  envelope: ConnectorEnvelope,
  options: ConnectorEnvelopeOptions & { expected?: ConnectorEnvelopeExpectation } = {},
): ConnectorEnvelope {
  if (!envelope || envelope.schemaVersion !== CONNECTOR_ENVELOPE_SCHEMA_VERSION) {
    throw new ConnectorEnvelopeError(403, 'CONNECTOR_ENVELOPE_INVALID', 'unsupported connector envelope schema version');
  }
  const secret = envelopeSecret(options.secret);
  const expectedSignature = signConnectorEnvelope(envelope, secret);
  const actual = String(envelope.signature ?? '');
  if (actual.length !== expectedSignature.length || !timingSafeEqual(Buffer.from(actual), Buffer.from(expectedSignature))) {
    throw new ConnectorEnvelopeError(403, 'CONNECTOR_ENVELOPE_INVALID', 'connector envelope signature is invalid');
  }
  const now = (options.now ?? new Date()).getTime();
  const issuedAt = Date.parse(String(envelope.issuedAt));
  const expiresAt = Date.parse(String(envelope.expiresAt));
  if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt) || expiresAt <= issuedAt) {
    throw new ConnectorEnvelopeError(403, 'CONNECTOR_ENVELOPE_INVALID', 'connector envelope timestamps are invalid');
  }
  if (expiresAt - issuedAt > CONNECTOR_ENVELOPE_MAX_TTL_MS + CONNECTOR_ENVELOPE_CLOCK_SKEW_MS) {
    throw new ConnectorEnvelopeError(403, 'CONNECTOR_ENVELOPE_INVALID', 'connector envelope TTL exceeds the maximum');
  }
  if (issuedAt > now + CONNECTOR_ENVELOPE_CLOCK_SKEW_MS) {
    throw new ConnectorEnvelopeError(403, 'CONNECTOR_ENVELOPE_INVALID', 'connector envelope is issued in the future');
  }
  if (expiresAt <= now) {
    throw new ConnectorEnvelopeError(403, 'CONNECTOR_ENVELOPE_EXPIRED', 'connector envelope has expired');
  }
  const expected = options.expected ?? {};
  if (isNonEmptyString(expected.tenantId) && expected.tenantId.trim() !== envelope.principal.tenantId) {
    throw new ConnectorEnvelopeError(403, 'CONNECTOR_ENVELOPE_TENANT_MISMATCH', 'connector envelope tenant does not match the target tenant');
  }
  for (const field of ['taskRunId', 'assignmentId', 'artifactId', 'contentDigest', 'payloadHash', 'policyDigest'] as const) {
    const want = expected[field];
    if (want !== undefined && String(want).trim() !== String(envelope[field])) {
      throw new ConnectorEnvelopeError(403, 'CONNECTOR_ENVELOPE_BINDING_MISMATCH', `connector envelope ${field} does not match the received request`);
    }
  }
  return envelope;
}

/** 日志投影：只保留绑定摘要，不含签名与 dataScope 明细。 */
export function redactConnectorEnvelopeForLog(envelope: ConnectorEnvelope): Record<string, unknown> {
  return {
    schemaVersion: envelope.schemaVersion,
    envelopeId: envelope.envelopeId,
    principal: {
      kind: envelope.principal?.kind,
      subjectHash: envelope.principal?.subjectId ? `sha256:${digestContent(envelope.principal.subjectId).slice(7, 23)}` : null,
      tenantId: envelope.principal?.tenantId ?? null,
    },
    taskRunId: envelope.taskRunId,
    assignmentId: envelope.assignmentId,
    artifactId: envelope.artifactId,
    contentDigest: envelope.contentDigest,
    payloadHash: envelope.payloadHash,
    policyVersion: envelope.policyVersion,
    policyDigest: envelope.policyDigest,
    issuedAt: envelope.issuedAt,
    expiresAt: envelope.expiresAt,
    nonce: envelope.nonce,
    signature: '[redacted]',
  };
}
