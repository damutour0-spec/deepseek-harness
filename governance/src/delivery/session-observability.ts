// EAAGP-P1E305-OBSERVABILITY / OBS-3（task-22）：租户级会话可观测性只读接口 + Task 追溯。
//
// 权威契约：docs/contracts/session-observability.md
//   - §3 列表 GET /api/v1/tenants/:tenantId/sessions
//   - §4 详情 GET /api/v1/tenants/:tenantId/sessions/:sessionId
//   - §4.2 9 类信息 ← DB 字段来源矩阵；§5 执行证据 DTO；§6 缺失语义（null + reason，不得 500）
//   - §7 权限（人类只读 `mkt.session.read`、无 token 401、跨租户 403、只读）
//
// 硬约束（本文件实现口径）：
//   1. EAAGP DB 是唯一主数据源；节点回报只作为**已持久化的证据**返回。
//   2. 只读：不触发 LOADING、不写任何表（包括不写审计）——查询前后
//      market_session.status / market_lease.status / task_run.status 不变。
//   3. 不读取节点本地文件/agent 日志；`loadReport.loaded[].path` 只映射为
//      `localPathNote` 证据附注，原 `path` 字段不出现在响应中。
//   4. DSH runtime session 只取 task_run 的显式列（v51），禁止从
//      `result.events[*].sessionId` 推断（实测该值是 taskId；契约 F2/§2.1 #4）。
//   5. 缺失字段一律 `null + missing[{field,reason}]`，HTTP 200；只有基础设施故障才 5xx。
//   6. OBS-9（task-37）：授权判定只以 PDP 结论为准（见下方「授权」段落），本文件不再持有
//      任何管理员捷径或 actions/permissions 列表判定。
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { evaluateRoutePep, routeTemplateOf, type RoutePepResult } from '../pep.js';
import { findRouteSecurity, type RouteSecurityDb } from '../route-security.js';
import { fltPolicy } from '../flt-dsh-resource.js';
import { buildAttestationHealth, type AttestationHealthProjection } from './attestation-health.js';

export const SESSION_OBSERVABILITY_ACTION = 'mkt.session.read';

export const SESSION_OBSERVABILITY_PATHS = {
  list: (tenantId: string) => `/api/v1/tenants/${encodeURIComponent(tenantId)}/sessions`,
  detail: (tenantId: string, sessionId: string) =>
    `/api/v1/tenants/${encodeURIComponent(tenantId)}/sessions/${encodeURIComponent(sessionId)}`,
} as const;

/** 缺失 reason 枚举（契约 §6.3）。 */
export const OBSERVABILITY_REASONS = Object.freeze({
  RUNTIME_SESSION_NOT_RECORDED: 'RUNTIME_SESSION_NOT_RECORDED',
  PDP_DECISION_NOT_RECORDED: 'PDP_DECISION_NOT_RECORDED',
  READY_EVIDENCE_NOT_RECORDED: 'READY_EVIDENCE_NOT_RECORDED',
  MANIFEST_NOT_RECORDED: 'MANIFEST_NOT_RECORDED',
  ROLE_BASELINE_NOT_RECORDED: 'ROLE_BASELINE_NOT_RECORDED',
  RELEASE_NOT_RECORDED: 'RELEASE_NOT_RECORDED',
  ASSET_DEPENDENCIES_NOT_RECORDED: 'ASSET_DEPENDENCIES_NOT_RECORDED',
  NODE_BINDING_NOT_RECORDED: 'NODE_BINDING_NOT_RECORDED',
  ASSIGNMENT_NOT_RECORDED: 'ASSIGNMENT_NOT_RECORDED',
  LEASE_NOT_RECORDED: 'LEASE_NOT_RECORDED',
  TASK_NOT_RECORDED: 'TASK_NOT_RECORDED',
  EXECUTION_EVENTS_NOT_RECORDED: 'EXECUTION_EVENTS_NOT_RECORDED',
  LEGACY_TASK_WITHOUT_SESSION_BINDING: 'LEGACY_TASK_WITHOUT_SESSION_BINDING',
  TIMELINE_PARTIAL: 'TIMELINE_PARTIAL',
  NODE_LOCAL_PATH_NOT_SERVED: 'NODE_LOCAL_PATH_NOT_SERVED',
  // P11-140/153：node 有绑定但 attestation 记录缺失/不完整（state=null）。
  ATTESTATION_NOT_RECORDED: 'ATTESTATION_NOT_RECORDED',
} as const);

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const MAX_TASKS = 20;
const SUMMARY_LIMIT = 500;
const FINAL_OUTPUT_LIMIT = 2000;
const TOOL_CALL_LIMIT = 100;
const MAX_EPISODE_ROWS = 200;

/** 节点本地路径仅作证据附注，不返回原值、不读取、不拼接 URL（契约 §2.1 #3）。 */
const NODE_LOCAL_PATH_NOTE = 'node-local-path: evidence note only; not served, not accessible';

/**
 * 执行证据自由文本的节点本地路径脱敏（OBS-6 / QA N-1 + OBS-10 补漏）：
 *   - Windows 绝对路径反斜杠形式 `X:\...` 及其 JSON 转义形式 `X:\\...`；
 *   - OBS-10：Windows 正斜杠盘符 `X:/...`（生产会话泄露形态，含 markdown 链接）；
 *   - OBS-10：UNC `\\\\server\\share\\...`（2/4 个反斜杠，覆盖 JSON 转义）与 `//server/share/...`；
 *   - OBS-10：`file:///...` 整体替换（file URL 携带本地路径，不得按 URL 豁免）；
 *   - OBS-10：markdown 链接 `[label](本地路径)` 的展示文本同样可能泄露节点文件名
 *     （如 `[node-agent.mjs:1053]`），故整条链接脱敏，仅保留 `#L1053` 行号片段；
 *   - 常见 POSIX 绝对路径前缀 `/home/`、`/opt/`、`/var/`、`/srv/`、`/root/`、`/tmp/`；
 *   - 先保护 http/https/ws/wss/ftp/ftps URL，避免替换 URL 中的 `/` 路径；
 *   - OBS-11（task-39 / QA N-9）：路径**允许含空格**，只有遇到真正分隔符
 *     （`"`、`'`、换行、`)`、`]`、`}`、`|`、`<`、`>`、`,`、`;`、`#`、行尾）才停止；
 *     否则含空格路径（如 `C:\Program Files\...`、`E:\work dir\dsh`）只在空格处
 *     截断前半段，仍泄露节点目录布局。分隔符本身保留，路径整段替换为 `[REDACTED_PATH]`；
 *   - `\u0000` 是 URL 盾牌的占位符边界，也作为终止符，避免路径吞掉其后受保护的 URL；
 *   - 相对路径（`./tmp/x`、`home/x`）、普通非路径文本不替换。
 */
const REDACTED_PATH = '[REDACTED_PATH]';
const URL_SHIELD_PATTERN = /(?:https?|wss?|ftps?):\/\/[^\s"'<>]*/gi;
// `file:` 不在 URL 保护名单内：file URL 可能指向节点本地路径，必须整体替换。
const FILE_URL_PATTERN = /file:\/\/[^"'<>\r\n|#\)\]},;\u0000]*/gi;
// markdown 链接目标是本地路径时，连展示文本一起脱敏（展示文本常为节点文件名:行号）。
const MARKDOWN_LOCAL_LINK_PATTERN =
  /\[([^\]\r\n]*)\]\(((?:[A-Za-z]:[\\/]+|(?:\\\\){1,2}|\/\/|file:\/\/)[^)\r\n]*)\)/gi;
// OBS-10：分隔符 `[\\/]{1,2}` 同时覆盖 `X:\`、`X:\\`（JSON 转义）与 `X:/`。
// OBS-11：路径体允许空格，遇到真正分隔符才停止（详见上方说明）。
const WINDOWS_ABSOLUTE_PATH_PATTERN = /(^|[^A-Za-z0-9_])([A-Za-z]:[\\/]{1,2}[^"'<>\r\n|#\)\]},;\u0000]*)/g;
// OBS-10：UNC 反斜杠形式；`(?:\\\\){1,2}` 匹配 2 或 4 个反斜杠（含 JSON 转义层级）。
const UNC_BACKSLASH_PATH_PATTERN = /(?<![A-Za-z0-9_])(?:(?:\\\\){1,2}[A-Za-z0-9._$-]+(?:\\|\/)[^"'<>\r\n|#\)\]},;\u0000]*)/g;
// OBS-10：UNC 正斜杠形式 `//server/share/...`。
const UNC_FORWARD_PATH_PATTERN = /(?<![A-Za-z0-9_.:\/-])\/\/[A-Za-z0-9._$-]+\/[^"'<>\r\n|#\)\]},;\u0000]*/g;
const POSIX_ABSOLUTE_PATH_PATTERN = /(?<![A-Za-z0-9_.:\/-])\/(?:home|opt|var|srv|root|tmp)\/[^"'<>\r\n|#\)\]},;\u0000]*/g;
const TRAILING_PUNCTUATION_PATTERN = /[\s.,;:!?)\]}]+$/;

function redactedPathFor(candidate: string): string {
  const trailing = candidate.match(TRAILING_PUNCTUATION_PATTERN)?.[0] ?? '';
  return `${REDACTED_PATH}${trailing}`;
}

function redactNodeLocalPaths(raw: string): string {
  const urls: string[] = [];
  const shielded = raw.replace(URL_SHIELD_PATTERN, (url) => {
    urls.push(url);
    return `\u0000URL${urls.length - 1}\u0000`;
  });
  const redacted = shielded
    .replace(MARKDOWN_LOCAL_LINK_PATTERN, (_match, _label: string, target: string) => {
      // 保留 `#L1053` 这类锚点片段；链接文本与目标路径均不再回显。
      const anchor = target.match(/#[^\s)<>"'|]*/)?.[0] ?? '';
      return `[${REDACTED_PATH}](${REDACTED_PATH}${anchor})`;
    })
    .replace(FILE_URL_PATTERN, (candidate) => redactedPathFor(candidate))
    .replace(WINDOWS_ABSOLUTE_PATH_PATTERN, (_match, prefix: string, candidate: string) =>
      `${prefix}${redactedPathFor(candidate)}`)
    .replace(UNC_BACKSLASH_PATH_PATTERN, (candidate) => redactedPathFor(candidate))
    .replace(UNC_FORWARD_PATH_PATTERN, (candidate) => redactedPathFor(candidate))
    .replace(POSIX_ABSOLUTE_PATH_PATTERN, (candidate) => redactedPathFor(candidate));
  return redacted.replace(/\u0000URL(\d+)\u0000/g, (_match, index: string) => urls[Number(index)] ?? '');
}

const SESSION_STATUS_SET = new Set([
  'SESSION_CREATING', 'MANIFEST_READY', 'LOADING', 'READY', 'DEGRADED_READY', 'LOAD_FAILED',
  'ACTIVE', 'TERMINATION_REQUESTED', 'TERMINATING', 'TERMINATED', 'OFFLINE_HALTED',
]);

type ObsAuth = {
  userId?: string;
  roles?: string[];
  tenantIds?: string[];
  defaultTenantId?: string | null;
  nodeId?: string;
  serviceId?: string;
  tenantId?: string;
  serviceTenantId?: string;
};

type ApiFailure = { status: number; code: string; message: string; details?: unknown };
type Missing = { field: string; reason: string };
type Row = Record<string, any>;

const authDisabled = () => process.env.AUTH_DISABLED === 'true';
const authOf = (req: FastifyRequest): ObsAuth => ((req as FastifyRequest & { auth?: ObsAuth }).auth ?? {});
const requestIdOf = (req: FastifyRequest): string =>
  String((req as any).id ?? req.headers['x-request-id'] ?? randomUUID());

function fail(status: number, code: string, message: string): never {
  throw { status, code, message } as ApiFailure;
}

function isApiFailure(value: unknown): value is ApiFailure {
  return Boolean(value && typeof value === 'object' && 'status' in value && 'code' in value);
}

function sendFailure(reply: FastifyReply, req: FastifyRequest, error: ApiFailure) {
  return reply.code(error.status).send({
    error: { code: error.code, message: error.message, requestId: requestIdOf(req) },
  });
}

function respondFailure(reply: FastifyReply, req: FastifyRequest, error: unknown) {
  if (isApiFailure(error)) return sendFailure(reply, req, error);
  // 基础设施故障（DB 不可用/查询超时/内部异常）才是 5xx；缺数据必须走 200 + missing（契约 §6.1/§6.2）。
  (req as any).log?.error?.({ err: error }, 'session observability read failed');
  return sendFailure(reply, req, {
    status: 500,
    code: 'INTERNAL',
    message: 'session observability query failed',
  });
}

// ---------------------------------------------------------------------------------------------
// 授权（OBS-9 / task-37）：以 PDP 结论为唯一依据
// ---------------------------------------------------------------------------------------------
//
// 背景（OBS-7 新发现，比 QA N-2 更深）：原实现有两处本地授权判定与 PDP 分叉：
//   1) `roles.includes('admin')` 捷径 —— 与 PDP 无关的第二套管理员判定；
//   2) `held.includes(action)` 读取 `auth.actions` / `auth.permissions`，但 `index.ts` 的
//      onRequest 只填 userId/roles/tenantIds/defaultTenantId，从不填 actions →
//      JWT 人类恒 false，导致 tenant-gateway-admin / tenant-admin 即使被 PDP
//      EXPLICIT_ALLOW 也 403（违反 Task Order §3「租户管理员可查本租户」）。
//
// 现口径：
//   - 授权只认 PDP 结论，优先读全局 route-PEP 写入的 `req.routePep.decision`
//     （`pep.ts` 接线：registry → Principal → evaluateDecision）；
//   - shadow 与 enforce 同口径：`decision.effect === 'PERMIT'` 才放行；shadow 不因
//     「PEP 不 enforce」放宽，也不会出现「shadow 下管理员 403」；
//   - PDP PERMIT 之外仍保留 handler 的 JWT 租户成员校验 → 跨租户 403 不放宽；
//   - 无第二套授权逻辑：admin 捷径与 actions/permissions 判定已删除。node/service 与
//     未登录属**身份前置**（契约 §7「人类只读」），不是授权判定。
//
// 唯一 fallback（条件明确）：`req.routePep` 不存在时（全局 route-PEP 未挂载，
// 或 `AUTHZ_PEP_MODE=off`），用**同一个** `evaluateRoutePep` 求值函数补算 PDP 结论：
// registry entry / resourceResolver / Principal / policy snapshot 全部复用，未重新实现策略；
// 补算不写 `authorization_decisions`（Decision 证据仍由全局 route-PEP 负责）。

type PdpDecisionView = {
  effect: 'PERMIT' | 'DENY';
  reasonCode: string;
};

function routePepOf(req: FastifyRequest): RoutePepResult | null {
  const value = (req as FastifyRequest & { routePep?: RoutePepResult }).routePep;
  return value && typeof value === 'object' ? value : null;
}

/** PEP 求值失败 → 统一 fail-closed 投影（沿用 `pep.ts` 的 AUTHORIZATION_UNAVAILABLE 语义）。 */
function failFromPepFailure(code: string): never {
  if (code === 'AUTHORIZATION_UNAVAILABLE') {
    fail(503, 'AUTHORIZATION_UNAVAILABLE', 'authorization policy storage is unavailable; decision not issued');
  }
  if (code === 'AUTHENTICATION_REQUIRED') {
    fail(401, 'AUTHENTICATION_REQUIRED', 'an authenticated human principal is required');
  }
  fail(403, 'AUTHZ_DENIED', `authorization decision could not be issued (${code})`);
}

/** 取本次请求的 PDP 结论；正常路径来自全局 route-PEP，缺失时复用同一求值函数补算。 */
async function resolvePdpDecision(req: FastifyRequest, db: RouteSecurityDb): Promise<PdpDecisionView> {
  const pep = routePepOf(req);
  if (pep) {
    if (pep.failure) failFromPepFailure(pep.failure.code);
    if (!pep.decision) fail(403, 'AUTHZ_DENIED', 'route PEP did not issue a policy decision');
    return { effect: pep.decision.effect, reasonCode: pep.decision.reasonCode };
  }
  const template = routeTemplateOf(req);
  const entry = template ? findRouteSecurity(req.method, template) : undefined;
  // 本端点已在 route-security 登记；未登记即 fail-closed，不回退到任何角色判定。
  if (!entry || !entry.security.action) fail(403, 'AUTHZ_DENIED', 'this route is not registered for policy evaluation');
  const evaluated = await evaluateRoutePep(db, entry, req, { mode: 'shadow' });
  if (evaluated.failure) failFromPepFailure(evaluated.failure.code);
  if (!evaluated.decision) fail(403, 'AUTHZ_DENIED', 'route PEP did not issue a policy decision');
  return { effect: evaluated.decision.effect, reasonCode: evaluated.decision.reasonCode };
}

/**
 * 身份前置（契约 §7「人类只读」）：不属于授权判定，故与 PDP 分开。
 * `AUTH_DISABLED` 仅用于本地/测试（与既有 session-api 一致），生产由 production-config 禁止。
 */
function assertHumanIdentity(req: FastifyRequest): void {
  if (authDisabled()) return;
  const auth = authOf(req);
  if (auth.nodeId || auth.serviceId) {
    fail(403, 'HUMAN_ONLY', 'session observability is a human read-only surface; node/service identities are rejected');
  }
  if (!auth.userId) fail(401, 'AUTHENTICATION_REQUIRED', 'an authenticated human principal is required');
}

/**
 * 人类只读调用者校验（契约 §7）：
 *   无 token → 401；node/service → 403 HUMAN_ONLY；PDP 非 PERMIT → 403；跨租户 → 403。
 * 授权结论只来自 PDP（`resolvePdpDecision`）；shadow／enforce 同口径。
 */
async function authorizeTenantRead(req: FastifyRequest, tenantId: string, db: RouteSecurityDb): Promise<string> {
  if (authDisabled()) return 'dev';
  assertHumanIdentity(req);
  const decision = await resolvePdpDecision(req, db);
  if (decision.effect !== 'PERMIT') {
    fail(403, 'AUTHZ_DENIED', `policy decision point denied this request (${decision.reasonCode})`);
  }
  const auth = authOf(req);
  // PDP 不按路径 tenantId 授权（资源解析不含 tenant 参数），租户隔离仍由 handler 执行。
  const allowed = Array.isArray(auth.tenantIds) ? auth.tenantIds.filter((item) => typeof item === 'string' && item) : [];
  if (!tenantId || !allowed.includes(tenantId)) {
    fail(403, 'AUTHZ_DENIED', 'tenant is missing or not in the caller\'s membership');
  }
  return String(auth.userId);
}

function asObject(value: unknown): Row | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Row) : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function isoOf(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function sanitizeText(raw: string): string {
  const secretRedacted = raw
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
    .replace(/(\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|password|passwd|secret|client[_-]?secret|authorization)"?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi, '$1[REDACTED]')
    .replace(/sk-[A-Za-z0-9]{10,}/g, '[REDACTED]');
  // OBS-6 / QA N-1：执行摘要里的工具参数、工具结果、最终输出不得回显节点本地绝对路径。
  return redactNodeLocalPaths(secretRedacted);
}

function clip(raw: unknown, limit: number): { text: string; truncated: boolean } | null {
  if (raw === null || raw === undefined) return null;
  const text = typeof raw === 'string' ? raw : safeJson(raw);
  const cleaned = sanitizeText(text);
  if (cleaned.length <= limit) return { text: cleaned, truncated: false };
  return { text: `${cleaned.slice(0, limit)}…[truncated]`, truncated: true };
}

function summaryOf(raw: unknown): { text: string | null; truncated: boolean } {
  const clipped = clip(raw, SUMMARY_LIMIT);
  return clipped ? clipped : { text: null, truncated: false };
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function pushMissing(missing: Missing[], field: string, reason: string): void {
  if (!missing.some((item) => item.field === field && item.reason === reason)) missing.push({ field, reason });
}

function taskCountMissing(missing: Missing[], count: number): void {
  if (count === 0) pushMissing(missing, 'taskCount', OBSERVABILITY_REASONS.LEGACY_TASK_WITHOUT_SESSION_BINDING);
}

// ---------------------------------------------------------------------------------------------
// 列表
// ---------------------------------------------------------------------------------------------

type Cursor = { createdAt: string; sessionId: string };

function decodeCursor(raw: unknown): Cursor | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw.trim(), 'base64url').toString('utf8'));
    const createdAt = str(parsed?.c);
    const sessionId = str(parsed?.s);
    if (!createdAt || !sessionId || !Number.isFinite(Date.parse(createdAt))) return null;
    return { createdAt, sessionId };
  } catch {
    return null;
  }
}

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify({ c: cursor.createdAt, s: cursor.sessionId }), 'utf8').toString('base64url');
}

function parseLimit(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_LIMIT;
  const value = Number(raw);
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 1) return DEFAULT_LIMIT;
  return Math.min(value, MAX_LIMIT);
}

function roleOf(row: Row, manifestRoleId: string | null, manifestRoleRevision: string | null) {
  const roleId = str(row.rp_role_id) ?? manifestRoleId;
  if (!roleId) return null;
  return {
    roleId,
    roleName: str(row.rd_name),
    versionLabel: str(row.rp_version_label) ?? manifestRoleRevision,
  };
}

function releaseOf(row: Row) {
  if (!str(row.rel_id)) return null;
  return {
    releaseId: String(row.rel_id),
    contentDigest: str(row.rel_content_digest),
    status: str(row.rel_status),
  };
}

function nodeOf(row: Row, now: Date, policy: ReturnType<typeof fltPolicy>) {
  const resourceId = str(row.fdr_resource_id);
  if (!resourceId) return null;
  return {
    resourceId,
    nodeId: str(row.fdr_node_id),
    runtimeInstanceId: str(row.fdr_instance_id),
    // P11-140/153：列表摘要也携带 attestation health（additive；既有三字段不变）。
    attestation: buildAttestationHealth({
      registration_status: row.fdr_registration_status,
      attestation_digest: row.fdr_attestation_digest,
      attestation_state: row.fdr_attestation_state,
      attestation_expires_at: row.fdr_attestation_expires_at,
    }, now, policy),
  };
}

function leaseOf(row: Row) {
  const leaseId = str(row.l_lease_id);
  if (!leaseId) return null;
  return { leaseId, status: str(row.l_status), expiresAt: isoOf(row.l_expires_at) };
}

// ---------------------------------------------------------------------------------------------
// 执行证据（契约 §5）：只从 task_run.result.events 生成摘要，不返回原始事件全量。
// ---------------------------------------------------------------------------------------------

type ToolCallEntry = { name: string | null; argsSummary: string | null; resultSummary: string | null; success: boolean | null };

function eventBody(entry: unknown): Row | null {
  const record = asObject(entry);
  if (!record) return null;
  return asObject(record.event) ?? record;
}

function assistantTextOf(data: Row | null): string | null {
  if (!data) return null;
  const pieces: string[] = [];
  for (const block of asArray(data.message?.content ?? data.content)) {
    const item = asObject(block);
    if (item?.type === 'text' && typeof item.text === 'string' && item.text) pieces.push(item.text);
  }
  if (pieces.length) return pieces.join('');
  if (typeof data.text === 'string' && data.text) return data.text;
  if (typeof data.message?.text === 'string' && data.message.text) return data.message.text;
  return null;
}

function toolResultTextOf(data: Row | null): string | null {
  if (!data) return null;
  const pieces: string[] = [];
  for (const block of asArray(data.message?.content ?? data.content)) {
    const item = asObject(block);
    if (typeof item?.text === 'string' && item.text) pieces.push(item.text);
  }
  if (pieces.length) return pieces.join('');
  if (typeof data.text === 'string' && data.text) return data.text;
  if (typeof data.output === 'string') return data.output;
  if (data.output !== undefined) return safeJson(data.output);
  return null;
}

function errorOfResult(result: unknown): string | null {
  if (result === null || result === undefined) return null;
  if (typeof result === 'string') return result;
  const record = asObject(result);
  if (!record) return null;
  return str(record.message) ?? str(record.code) ?? (typeof record.error === 'string' ? record.error : null) ?? safeJson(record);
}

function buildExecutionEvidence(result: unknown) {
  const resultObject = asObject(result);
  const events = Array.isArray(resultObject?.events) ? (resultObject!.events as unknown[]) : [];
  if (!events.length) {
    return {
      source: 'task_run.result.events',
      available: false,
      reason: OBSERVABILITY_REASONS.EXECUTION_EVENTS_NOT_RECORDED,
      eventCount: 0,
      counts: { assistantMessage: 0, toolCall: 0, toolResult: 0, other: 0 },
      finalOutput: null,
      errors: [],
      toolCalls: [] as ToolCallEntry[],
      truncated: false,
    };
  }

  let assistantMessage = 0;
  let toolCall = 0;
  let toolResult = 0;
  let truncated = false;
  let finalText: string | null = null;
  let finalMessageId: string | null = str(resultObject?.messageId);
  const errors: Array<{ type: string; message: string; at: string | null }> = [];
  const calls: Array<ToolCallEntry & { callId: string | null }> = [];
  const byCallId = new Map<string, ToolCallEntry & { callId: string | null }>();

  for (const entry of events) {
    const event = eventBody(entry);
    if (!event) continue;
    const type = str(event.type) ?? 'unknown';
    const data = asObject(event.data);
    const at = isoOf(data?.at ?? data?.timestamp ?? data?.time ?? event.timestamp ?? event.at);
    if (type === 'assistant/message') {
      assistantMessage += 1;
      const text = assistantTextOf(data);
      if (text !== null) {
        const clipped = clip(text, FINAL_OUTPUT_LIMIT);
        if (clipped) {
          finalText = clipped.text;
          truncated = truncated || clipped.truncated;
          finalMessageId = str(data?.message?.id) ?? str(data?.messageId) ?? finalMessageId;
        }
      }
    } else if (type === 'tool/call') {
      toolCall += 1;
      const callId = str(data?.callId) ?? str(data?.toolCallId) ?? str(data?.id);
      const args = summaryOf(data?.arguments ?? data?.input ?? data?.args);
      truncated = truncated || args.truncated;
      const record: ToolCallEntry & { callId: string | null } = {
        callId,
        name: str(data?.name) ?? str(data?.toolName),
        argsSummary: args.text,
        resultSummary: null,
        success: null,
      };
      calls.push(record);
      if (callId) byCallId.set(callId, record);
    } else if (type === 'tool/result') {
      toolResult += 1;
      const callId = str(data?.callId) ?? str(data?.toolCallId);
      const succeeded = data ? data.error === undefined || data.error === null : true;
      if (!succeeded) {
        const failure = clip(errorOfResult(data?.error) ?? 'tool call failed', SUMMARY_LIMIT);
        errors.push({ type: 'TOOL_RESULT_ERROR', message: failure?.text ?? 'tool call failed', at });
      }
      const summary = summaryOf(toolResultTextOf(data));
      truncated = truncated || summary.truncated;
      const record = callId ? byCallId.get(callId) : undefined;
      if (record) {
        record.resultSummary = summary.text;
        record.success = succeeded;
      } else {
        const standalone: ToolCallEntry & { callId: string | null } = {
          callId: callId ?? null,
          name: str(data?.name) ?? str(data?.toolName),
          argsSummary: null,
          resultSummary: summary.text,
          success: succeeded,
        };
        calls.push(standalone);
        if (callId) byCallId.set(callId, standalone);
      }
    }
    const eventError = data?.error ?? event.error;
    if (eventError !== undefined && eventError !== null) {
      const failure = clip(errorOfResult(eventError) ?? 'event error', SUMMARY_LIMIT);
      if (failure && !errors.some((item) => item.message === failure.text)) {
        errors.push({ type: 'EVENT_ERROR', message: failure.text, at });
        truncated = truncated || failure.truncated;
      }
    }
  }

  const resultError = errorOfResult(resultObject?.error);
  if (resultError) {
    const failure = clip(resultError, SUMMARY_LIMIT);
    if (failure) {
      errors.push({ type: 'TASK_RESULT_ERROR', message: failure.text, at: null });
      truncated = truncated || failure.truncated;
    }
  }

  const other = Math.max(0, events.length - assistantMessage - toolCall - toolResult);
  const toolCalls = calls.slice(0, TOOL_CALL_LIMIT);
  return {
    source: 'task_run.result.events',
    available: true,
    eventCount: events.length,
    counts: { assistantMessage, toolCall, toolResult, other },
    finalOutput: finalText === null ? null : { messageId: finalMessageId, text: finalText },
    errors,
    toolCalls: toolCalls.map(({ callId: _callId, ...rest }) => rest),
    // 摘要截断或 toolCalls 超过 100 条上限都置 truncated（契约 §5.1；QA N-6）。
    truncated: truncated || calls.length > TOOL_CALL_LIMIT,
  };
}

// ---------------------------------------------------------------------------------------------
// Skill 装载（契约 §4.2 #6）：evidence.loadReport（或旧版 evidence 顶层），path 仅 localPathNote。
// ---------------------------------------------------------------------------------------------

function redactLoadItem(item: unknown): Row | null {
  const record = asObject(item);
  if (!record) return null;
  return {
    type: str(record.type),
    ref: str(record.ref),
    version: str(record.version),
    status: str(record.status),
    code: str(record.code) ?? str(record.errorCode),
    message: (() => {
      const clipped = clip(record.message ?? record.reason, SUMMARY_LIMIT);
      return clipped?.text ?? null;
    })(),
  };
}

function buildSkillLoad(readyRow: Row | null, missing: Missing[]) {
  if (!readyRow) {
    pushMissing(missing, 'skillLoad', OBSERVABILITY_REASONS.READY_EVIDENCE_NOT_RECORDED);
    return {
      status: null,
      errorCode: null,
      receivedAt: null,
      loaded: [],
      degraded: [],
      failures: [],
      missingReason: OBSERVABILITY_REASONS.READY_EVIDENCE_NOT_RECORDED,
    };
  }
  const evidence = asObject(readyRow.evidence) ?? {};
  const report = asObject(evidence.loadReport) ?? evidence;
  const loadedRaw = asArray(report.loaded);
  const degradedRaw = asArray(report.degraded);
  const failuresRaw = asArray(report.failures);
  const loaded = loadedRaw
    .map((item) => {
      const record = asObject(item);
      if (!record) return null;
      return {
        type: str(record.type),
        ref: str(record.ref),
        version: str(record.version),
        status: str(record.status),
        materialized: record.materialized === true,
        contentDigest: str(record.contentDigest) ?? str(record.digest),
        localPathNote: str(record.path) ? NODE_LOCAL_PATH_NOTE : null,
      };
    })
    .filter(Boolean);
  const hadLocalPath = loadedRaw.some((item) => Boolean(str(asObject(item)?.path)));
  if (hadLocalPath) {
    pushMissing(missing, 'skillLoad.loaded[].path', OBSERVABILITY_REASONS.NODE_LOCAL_PATH_NOT_SERVED);
  }
  const status = str(readyRow.status) ?? str(report.status) ?? str(evidence.result);
  const errorCode = str(readyRow.error_code) ?? str(evidence.error) ?? str(report.errorCode);
  const hasReport = loadedRaw.length > 0 || degradedRaw.length > 0 || failuresRaw.length > 0;
  if (!hasReport) pushMissing(missing, 'skillLoad.loaded', OBSERVABILITY_REASONS.READY_EVIDENCE_NOT_RECORDED);
  return {
    status,
    errorCode,
    receivedAt: isoOf(readyRow.received_at),
    loaded,
    degraded: degradedRaw.map(redactLoadItem).filter(Boolean),
    failures: failuresRaw.map(redactLoadItem).filter(Boolean),
    missingReason: hasReport ? null : OBSERVABILITY_REASONS.READY_EVIDENCE_NOT_RECORDED,
  };
}

// ---------------------------------------------------------------------------------------------
// 详情装配
// ---------------------------------------------------------------------------------------------

type DetailContext = {
  pool: Pool;
  session: Row;
  missing: Missing[];
};

async function loadManifest(pool: Pool, sessionId: string) {
  const { rows } = await pool.query(
    `SELECT * FROM market_session_manifest
      WHERE session_id=$1
      ORDER BY (status='ACTIVE') DESC, issued_at DESC
      LIMIT 1`,
    [sessionId],
  );
  return (rows[0] as Row | undefined) ?? null;
}

async function loadGrant(pool: Pool, grantId: string, tenantId: string) {
  const { rows } = await pool.query('SELECT * FROM market_grant WHERE grant_id=$1 AND tenant_id=$2', [grantId, tenantId]);
  return (rows[0] as Row | undefined) ?? null;
}

async function loadRolePackage(pool: Pool, rolePackageId: string | null) {
  if (!rolePackageId) return null;
  const { rows } = await pool.query(
    `SELECT rp.id, rp.role_id, rp.version_label, rp.content_digest, rd.name AS role_name
       FROM role_package rp
       LEFT JOIN role_definition rd ON rd.id = rp.role_id
      WHERE rp.id=$1`,
    [rolePackageId],
  );
  return (rows[0] as Row | undefined) ?? null;
}

async function loadRelease(pool: Pool, releaseId: string | null) {
  if (!releaseId) return null;
  const { rows } = await pool.query(
    `SELECT pr.id, pr.content_digest, pr.status, pr.artifact_id,
            ba.id AS real_artifact_id, ba.content_digest AS artifact_digest,
            ba.compiler_version, ba.runtime_version
       FROM package_release pr
       LEFT JOIN build_artifact ba ON ba.id = pr.artifact_id
      WHERE pr.id=$1`,
    [releaseId],
  );
  return (rows[0] as Row | undefined) ?? null;
}

async function loadNode(pool: Pool, resourceId: string, tenantId: string) {
  const { rows } = await pool.query(
    `SELECT f.resource_id, f.node_id, f.runtime_instance_id, f.registration_status,
            f.attestation_digest, f.attestation_state, f.attestation_expires_at, f.last_heartbeat_at,
            ri.id AS instance_id, ri.runtime_version, ri.observed_artifact_id, ri.observed_digest,
            ri.status AS instance_status, ri.accept_new_tasks, ri.last_heartbeat
       FROM flt_dsh_resource f
       LEFT JOIN runtime_instance ri ON ri.id = f.runtime_instance_id
      WHERE f.resource_id=$1 AND f.tenant_id=$2`,
    [resourceId, tenantId],
  );
  return (rows[0] as Row | undefined) ?? null;
}

async function loadAssignment(pool: Pool, runtimeInstanceId: string, roleId: string | null) {
  const { rows } = await pool.query(
    `SELECT * FROM runtime_assignments
      WHERE runtime_instance_id=$1 AND ($2::text IS NULL OR role_id=$2::text)
      ORDER BY updated_at DESC
      LIMIT 1`,
    [runtimeInstanceId, roleId],
  );
  return (rows[0] as Row | undefined) ?? null;
}

async function loadLease(pool: Pool, sessionId: string) {
  const { rows } = await pool.query(
    `SELECT * FROM market_lease
      WHERE session_id=$1
      ORDER BY (status='ACTIVE') DESC, sequence DESC
      LIMIT 1`,
    [sessionId],
  );
  return (rows[0] as Row | undefined) ?? null;
}

async function loadReadyEvidence(pool: Pool, sessionId: string) {
  const { rows } = await pool.query(
    'SELECT * FROM market_ready_evidence WHERE session_id=$1 ORDER BY received_at DESC LIMIT 1',
    [sessionId],
  );
  return (rows[0] as Row | undefined) ?? null;
}

async function loadTasks(pool: Pool, sessionId: string) {
  const { rows } = await pool.query(
    'SELECT * FROM task_run WHERE session_id=$1 ORDER BY created_at DESC, id DESC LIMIT $2',
    [sessionId, MAX_TASKS + 1],
  );
  return rows as Row[];
}

async function loadBindings(pool: Pool, taskRunIds: string[]) {
  if (!taskRunIds.length) return new Map<string, Row>();
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (task_run_id) * FROM task_run_lease_binding
      WHERE task_run_id = ANY($1::text[])
      ORDER BY task_run_id, bound_at DESC`,
    [taskRunIds],
  );
  return new Map<string, Row>((rows as Row[]).map((row) => [String(row.task_run_id), row]));
}

async function loadAssets(pool: Pool, rolePackageId: string | null, manifest: Row | null) {
  let assets: Row[] = [];
  let dependencies: Row[] = [];
  if (rolePackageId) {
    const { rows } = await pool.query(
      `SELECT rpa.asset_version_id, rpa.usage_type,
              av.id AS version_id, av.version, av.content_digest, av.eval_status,
              ad.id AS asset_id, ad.name AS asset_name, ad.kind AS asset_kind
         FROM role_package_assets rpa
         LEFT JOIN asset_version av ON av.id = rpa.asset_version_id
         LEFT JOIN asset_definition ad ON ad.id = av.asset_id
        WHERE rpa.role_package_id=$1
        ORDER BY rpa.asset_version_id`,
      [rolePackageId],
    );
    assets = (rows as Row[]).map((row) => ({
      assetId: str(row.asset_id) ?? str(row.version_id) ?? String(row.asset_version_id),
      assetVersionId: String(row.asset_version_id),
      version: str(row.version),
      contentDigest: str(row.content_digest),
      usageType: str(row.usage_type),
      evaluationStatus: str(row.eval_status),
      name: str(row.asset_name),
      kind: str(row.asset_kind),
    }));
    const versionIds = assets.map((asset) => asset.assetVersionId);
    if (versionIds.length) {
      const deps = await pool.query(
        `SELECT dependency_id, source_version_id, target_version_id, relation_type, required
           FROM asset_dependencies
          WHERE source_version_id = ANY($1::text[]) OR target_version_id = ANY($1::text[])
          ORDER BY dependency_id
          LIMIT $2`,
        [versionIds, MAX_EPISODE_ROWS],
      );
      dependencies = (deps.rows as Row[]).map((row) => ({
        sourceVersionId: String(row.source_version_id),
        targetVersionId: String(row.target_version_id),
        relationType: String(row.relation_type),
        required: row.required === true,
      }));
    }
  }
  // 回退：Manifest entries（role_package_assets 为空时仍可展示交付条目，契约 §4.2 #2）。
  if (!assets.length && manifest) {
    for (const item of asArray(manifest.entries)) {
      const entry = asObject(item);
      if (!entry) continue;
      const ref = str(entry.ref);
      const version = str(entry.version);
      if (!ref || !version) continue;
      assets.push({
        assetId: ref,
        assetVersionId: `${ref}@${version}`,
        version,
        contentDigest: str(entry.metadata?.contentDigest) ?? str(entry.digest),
        usageType: usageTypeOf(str(entry.type)),
        evaluationStatus: null,
        name: str(entry.metadata?.name),
        kind: str(entry.type),
      });
    }
  }
  if (!assets.length) return null;
  return { assets, dependencies };
}

function usageTypeOf(type: string | null): string | null {
  if (!type) return null;
  const map: Record<string, string> = {
    SKILL: 'skills', TOOL: 'tools', KB: 'knowledge', CONTEXT: 'contexts',
    MODEL: 'models', MEMORY: 'memory', RUNTIME: 'runtime', CONNECTOR: 'connectors',
    // P0-4：ONTOLOGY ARTIFACT 条目在 OBS 侧归入 ontologies 维度（只读投影，不是授权）。
    ONTOLOGY: 'ontologies',
  };
  return map[type.toUpperCase()] ?? type.toLowerCase();
}

function normalizeCapabilities(authorization: Row | null, grant: Row | null) {
  const source = asObject(authorization?.allowedCapabilities) ?? asObject(grant?.allowed_capabilities) ?? {};
  return {
    skills: asArray(source.skills).map(String),
    tools: asArray(source.tools).map(String),
    contexts: asArray(source.contexts).map(String),
    dataScopes: asArray(source.dataScopes).map(String),
  };
}

async function loadAuthorizationDecision(pool: Pool, sessionId: string, grantId: string | null) {
  // task-42：E-01 决策行以 `market-session:<sessionId>` 落库，并在 `environment.sessionId` 重复登记；
  // 同时兼容历史/夹具中以裸 sessionId 作为 resource 的行（OBS-6 N-6.1 回归）。
  // `mkt.session.create` 行优先于同资源的读取决策（详情页只读请求也会由 route-PEP 写 read 行）。
  const { rows } = await pool.query(
    `SELECT * FROM authorization_decisions
      WHERE resource = $1
         OR resource = $2
         OR (environment->>'sessionId') = $1
         OR ($3::text IS NOT NULL AND subject = $3::text)
      ORDER BY (action = $4) DESC, decided_at DESC
      LIMIT 1`,
    [sessionId, `market-session:${sessionId}`, grantId, 'mkt.session.create'],
  );
  return (rows[0] as Row | undefined) ?? null;
}

function buildAuthorization(session: Row, manifest: Row | null, grant: Row | null, decisionRow: Row | null, missing: Missing[]) {
  const snapshot = asObject(manifest?.authorization);
  if (!snapshot && !grant) {
    pushMissing(missing, 'authorization', OBSERVABILITY_REASONS.MANIFEST_NOT_RECORDED);
    return null;
  }
  const capabilities = normalizeCapabilities(snapshot, grant);
  const reason = decisionRow ? str(decisionRow.reason) : null;
  const decision = decisionRow
    ? {
        decision: str(decisionRow.decision),
        reason,
        // task-42：契约 §4.2 #4 的「reasonCode」在既有 DTO 中叫 `reason`；两个键同值返回，
        // 不删除旧键（向后兼容），消费方可任选其一。
        reasonCode: reason,
        policyVersion: str(decisionRow.policy_version),
        decidedAt: isoOf(decisionRow.decided_at),
        decisionId: str(decisionRow.id),
      }
    : null;
  // 仅当确实取不到决策行时才标记缺失；有决策行时不得再追加 PDP_DECISION_NOT_RECORDED（QA N-6）。
  if (!decision) pushMissing(missing, 'authorization.decision', OBSERVABILITY_REASONS.PDP_DECISION_NOT_RECORDED);
  return {
    grantId: str(snapshot?.grantId) ?? str(grant?.grant_id) ?? str(session.grant_id),
    grantStatus: str(grant?.status),
    orgPositionId: str(session.org_position_id),
    allowedCapabilities: capabilities,
    capabilityDigest: str(grant?.capability_digest),
    environmentConstraints: asObject(grant?.environment_constraints) ?? {},
    policyVersion: str(snapshot?.policyVersion),
    toolExecutionModes: asArray(snapshot?.toolExecutionModes).map(String),
    dataFlowPolicy: asObject(snapshot?.dataFlowPolicy) ?? {},
    decision,
    decisionMissingReason: decision ? null : OBSERVABILITY_REASONS.PDP_DECISION_NOT_RECORDED,
  };
}

function buildNode(node: Row | null, assignment: Row | null, missing: Missing[], now: Date, policy: ReturnType<typeof fltPolicy>) {
  if (!node) {
    pushMissing(missing, 'node', OBSERVABILITY_REASONS.NODE_BINDING_NOT_RECORDED);
    pushMissing(missing, 'node.assignment', OBSERVABILITY_REASONS.ASSIGNMENT_NOT_RECORDED);
    return null;
  }
  if (!assignment) pushMissing(missing, 'node.assignment', OBSERVABILITY_REASONS.ASSIGNMENT_NOT_RECORDED);
  // P11-140/153：attestation health 取自当前 flt_dsh_resource 行（与 node.attestationDigest 同源），
  // 不改既有 attestationDigest/registrationStatus 字段语义；无记录时 state=null + missing reason。
  const attestation: AttestationHealthProjection = buildAttestationHealth(node, now, policy);
  if (attestation.state === null) {
    pushMissing(missing, 'node.attestation', OBSERVABILITY_REASONS.ATTESTATION_NOT_RECORDED);
  }
  return {
    resourceId: str(node.resource_id),
    nodeId: str(node.node_id),
    runtimeInstanceId: str(node.runtime_instance_id),
    registrationStatus: str(node.registration_status),
    attestationDigest: str(node.attestation_digest),
    attestation,
    runtime: node.instance_id
      ? {
          runtimeVersion: str(node.runtime_version),
          observedArtifactId: str(node.observed_artifact_id),
          observedDigest: str(node.observed_digest),
          status: str(node.instance_status),
          acceptNewTasks: node.accept_new_tasks === true,
          lastHeartbeat: isoOf(node.last_heartbeat),
        }
      : null,
    assignment: assignment
      ? {
          assignmentId: str(assignment.id),
          state: str(assignment.state),
          desiredReleaseId: str(assignment.desired_release_id),
          observedArtifactId: str(assignment.observed_artifact_id),
          observedDigest: str(assignment.observed_digest),
          acceptNewTasks: assignment.accept_new_tasks === true,
          lastHeartbeat: isoOf(assignment.last_heartbeat),
        }
      : null,
  };
}

function buildTasks(taskRows: Row[], bindings: Map<string, Row>, truncatedByCount: boolean, missing: Missing[]) {
  const tasks = taskRows.map((row) => {
    const binding = bindings.get(String(row.id));
    return {
      taskRunId: String(row.id),
      status: str(row.status),
      createdAt: isoOf(row.created_at),
      updatedAt: isoOf(row.updated_at),
      leaseBinding: binding
        ? {
            leaseId: String(binding.lease_id),
            leaseGeneration: Number(binding.lease_generation ?? 1),
            status: str(binding.status),
          }
        : null,
      executionEvidence: buildExecutionEvidence(row.result),
    };
  });
  if (tasks.length > 0) {
    for (const task of tasks) {
      if (task.executionEvidence.available) continue;
      pushMissing(missing, `tasks[${task.taskRunId}].executionEvidence`, OBSERVABILITY_REASONS.EXECUTION_EVENTS_NOT_RECORDED);
    }
  }
  return { tasks, truncated: truncatedByCount };
}

function buildRuntimeSession(taskRows: Row[], missing: Missing[]) {
  for (const row of taskRows) {
    const ref = str(row.runtime_session_ref);
    if (!ref) continue;
    return {
      taskRunId: String(row.id),
      runtimeSessionRef: ref,
      status: str(row.runtime_session_status),
      startedAt: isoOf(row.runtime_started_at),
      endedAt: isoOf(row.runtime_ended_at),
      missingReason: null,
    };
  }
  pushMissing(missing, 'runtimeSession', OBSERVABILITY_REASONS.RUNTIME_SESSION_NOT_RECORDED);
  return {
    taskRunId: null,
    runtimeSessionRef: null,
    status: null,
    startedAt: null,
    endedAt: null,
    missingReason: OBSERVABILITY_REASONS.RUNTIME_SESSION_NOT_RECORDED,
  };
}

function buildLifecycle(
  session: Row,
  manifest: Row | null,
  lease: Row | null,
  ready: Row | null,
  taskRows: Row[],
  bindings: Map<string, Row>,
  truncatedByCount: boolean,
  missing: Missing[],
) {
  const items: Array<{ at: string | null; event: string; source: string }> = [];
  items.push({ at: isoOf(session.created_at), event: 'SESSION_CREATED', source: 'market_session.created_at' });
  if (manifest) items.push({ at: isoOf(manifest.issued_at), event: 'MANIFEST_ISSUED', source: 'market_session_manifest.issued_at' });
  if (lease) items.push({ at: isoOf(lease.issued_at), event: 'LEASE_ISSUED', source: 'market_lease.issued_at' });
  if (ready) items.push({ at: isoOf(ready.received_at), event: 'READY', source: 'market_ready_evidence.received_at' });
  for (const task of taskRows) {
    const binding = bindings.get(String(task.id));
    if (binding) {
      items.push({ at: isoOf(binding.bound_at), event: 'TASK_RUN_LEASE_BOUND', source: 'task_run_lease_binding.bound_at' });
      if (binding.released_at) {
        items.push({ at: isoOf(binding.released_at), event: 'TASK_RUN_LEASE_RELEASED', source: 'task_run_lease_binding.released_at' });
      }
    }
    items.push({
      at: isoOf(task.updated_at),
      event: `TASK_RUN_${String(task.status ?? 'UNKNOWN').toUpperCase()}`,
      source: 'task_run.updated_at',
    });
  }
  const ordered = items
    .map((item, index) => ({ ...item, index }))
    .sort((a, b) => {
      const at = a.at ?? '';
      const bt = b.at ?? '';
      if (at === bt) return a.index - b.index;
      if (!at) return 1;
      if (!bt) return -1;
      return at.localeCompare(bt);
    })
    .map(({ index: _index, ...rest }) => rest);
  const partial = !manifest || !lease || !ready || truncatedByCount;
  if (partial) pushMissing(missing, 'lifecycle', OBSERVABILITY_REASONS.TIMELINE_PARTIAL);
  return ordered;
}

async function detailResponse(pool: Pool, tenantId: string, sessionId: string) {
  const { rows: sessionRows } = await pool.query('SELECT * FROM market_session WHERE session_id=$1', [sessionId]);
  const session = sessionRows[0] as Row | undefined;
  // 不泄露其他租户会话的存在性（契约 §4/§7）。
  if (!session || String(session.tenant_id) !== tenantId) fail(404, 'RESOURCE_NOT_FOUND', 'session not found');

  const missing: Missing[] = [];
  const manifestRow = await loadManifest(pool, sessionId);
  const manifest = asObject(manifestRow?.manifest);
  if (!manifestRow) pushMissing(missing, 'manifest', OBSERVABILITY_REASONS.MANIFEST_NOT_RECORDED);

  const grant = await loadGrant(pool, String(session.grant_id), tenantId);
  const rolePackage = await loadRolePackage(pool, str(grant?.role_package_id));
  const roleId = str(rolePackage?.role_id) ?? str(manifest?.roleId);
  const role = roleId
    ? {
        roleId,
        roleName: str(rolePackage?.role_name),
        rolePackageId: str(grant?.role_package_id),
        packageDigest: str(grant?.package_digest),
        versionLabel: str(rolePackage?.version_label) ?? str(manifest?.roleRevision),
      }
    : null;
  if (!role) pushMissing(missing, 'role', OBSERVABILITY_REASONS.ROLE_BASELINE_NOT_RECORDED);

  const releaseRow = await loadRelease(pool, str(session.release_id));
  let release = null;
  if (releaseRow) {
    release = {
      releaseId: String(releaseRow.id),
      contentDigest: str(releaseRow.content_digest),
      status: str(releaseRow.status),
      artifactId: str(releaseRow.real_artifact_id) ?? str(releaseRow.artifact_id),
      artifactDigest: str(releaseRow.artifact_digest),
      compilerVersion: str(releaseRow.compiler_version),
      runtimeVersion: str(releaseRow.runtime_version),
    };
  } else {
    pushMissing(missing, 'release', OBSERVABILITY_REASONS.RELEASE_NOT_RECORDED);
  }

  const assets = await loadAssets(pool, str(grant?.role_package_id), manifest);
  if (!assets) pushMissing(missing, 'assets', OBSERVABILITY_REASONS.ASSET_DEPENDENCIES_NOT_RECORDED);

  const decisionRow = await loadAuthorizationDecision(pool, sessionId, str(grant?.grant_id));
  const authorization = buildAuthorization(session, manifest, grant, decisionRow, missing);

  const nodeRow = await loadNode(pool, String(session.resource_id), tenantId);
  const assignmentRow = nodeRow && str(nodeRow.runtime_instance_id)
    ? await loadAssignment(pool, String(nodeRow.runtime_instance_id), roleId)
    : null;
  // P11-140/153：attestation health 在本次查询时刻求值（不是持久化的旧状态）。
  const node = buildNode(nodeRow ?? null, assignmentRow ?? null, missing, new Date(), fltPolicy());

  const lease = await loadLease(pool, sessionId);
  if (!lease) pushMissing(missing, 'lease', OBSERVABILITY_REASONS.LEASE_NOT_RECORDED);

  const ready = await loadReadyEvidence(pool, sessionId);
  const skillLoad = buildSkillLoad(ready ?? null, missing);

  const taskRowsAll = await loadTasks(pool, sessionId);
  const truncatedByCount = taskRowsAll.length > MAX_TASKS;
  const taskRows = taskRowsAll.slice(0, MAX_TASKS);
  const bindings = await loadBindings(pool, taskRows.map((row) => String(row.id)));
  const { tasks, truncated: tasksTruncated } = buildTasks(taskRows, bindings, truncatedByCount, missing);
  if (!taskRows.length) {
    pushMissing(missing, 'tasks', OBSERVABILITY_REASONS.TASK_NOT_RECORDED);
    const legacy = await pool.query(
      `SELECT count(*)::int AS count FROM task_run tr
         JOIN runtime_instance ri ON ri.id = tr.runtime_instance_id
         JOIN node n ON n.id = ri.node_id
        WHERE tr.session_id IS NULL AND n.tenant_id=$1`,
      [tenantId],
    );
    if (Number(legacy.rows[0]?.count ?? 0) > 0) {
      pushMissing(missing, 'tasks', OBSERVABILITY_REASONS.LEGACY_TASK_WITHOUT_SESSION_BINDING);
    }
  }

  const runtimeSession = buildRuntimeSession(taskRows, missing);
  const lifecycle = buildLifecycle(session, manifestRow ?? null, lease ?? null, ready ?? null, taskRows, bindings, truncatedByCount, missing);

  const traceability = {
    taskRunId: taskRows.length ? String(taskRows[0].id) : null,
    sessionId,
    releaseManifestId: str(session.release_manifest_id),
    releaseManifestDigest: str(session.release_manifest_digest),
    sessionManifestId: manifestRow ? String(manifestRow.session_manifest_id) : null,
    manifestDigest: manifestRow ? String(manifestRow.digest) : null,
    releaseId: str(session.release_id),
    releaseContentDigest: release ? release.contentDigest : null,
    artifactId: release ? release.artifactId : null,
    artifactDigest: release ? release.artifactDigest : null,
    roleId,
    rolePackageId: str(grant?.role_package_id),
    rolePackageDigest: str(grant?.package_digest),
    assetVersionIds: assets ? assets.assets.map((asset) => asset.assetVersionId) : [],
    assetIds: assets ? assets.assets.map((asset) => asset.assetId) : [],
  };

  const orderedMissing = missing
    .filter((item, index) => missing.findIndex((other) => other.field === item.field && other.reason === item.reason) === index)
    .sort((a, b) => (a.field === b.field ? a.reason.localeCompare(b.reason) : a.field.localeCompare(b.field)));

  return {
    sessionId,
    tenantId,
    status: String(session.status),
    createdAt: isoOf(session.created_at),
    updatedAt: isoOf(session.updated_at),
    role,
    release,
    assets,
    manifest: manifestRow
      ? {
          sessionManifestId: String(manifestRow.session_manifest_id),
          digest: String(manifestRow.digest),
          schemaVersion: str(manifestRow.schema_version),
          status: str(manifestRow.status),
          signingKeyId: str(manifestRow.signing_key_id),
          issuedAt: isoOf(manifestRow.issued_at),
          manifest: manifest ?? {},
        }
      : null,
    authorization,
    node,
    skillLoad,
    runtimeSession,
    tasks,
    // 契约 §5.1 要求 `tasks[]` 超过 20 条时置 `truncated:true`，但未定义承载字段名；
    // 按 OBS-6 任务卡约定用详情顶层 `truncated` 表示「tasks 列表被截断」
    // （toolCalls 截断仍由各自的 executionEvidence.truncated 表示）。
    truncated: tasksTruncated,
    lifecycle,
    traceability,
    missing: orderedMissing,
  };
}

/** Fastify 只读路由注册（人类身份 + PDP 授权 + 租户成员；零写操作）。 */
export function registerSessionObservability(app: FastifyInstance, pool: Pool): void {
  const listPath = '/api/v1/tenants/:tenantId/sessions';
  const detailPath = '/api/v1/tenants/:tenantId/sessions/:sessionId';

  // 身份前置放在路由级 onRequest：它先于全局 route-PEP 的 preHandler 执行，保证 enforce
  // 模式下 node/service 仍按契约返回 403 HUMAN_ONLY（否则会被 PEP 的 ACTION_DENIED 抢先），
  // 且 shadow／enforce 的身份行为一致。授权判定仍全部在 PDP（见 resolvePdpDecision）。
  const humanOnlyGuard = async (req: FastifyRequest, reply: FastifyReply) => {
    try {
      assertHumanIdentity(req);
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  };

  app.get(listPath, { onRequest: [humanOnlyGuard] }, async (req, reply) => {
    try {
      const { tenantId } = req.params as { tenantId: string };
      await authorizeTenantRead(req, tenantId, pool);
      const query = req.query as Record<string, unknown>;

      const rawStatus = str(query.status);
      const status = rawStatus && SESSION_STATUS_SET.has(rawStatus) ? rawStatus : null;
      const roleId = str(query.roleId);
      const resourceId = str(query.resourceId);
      const ignoredFilters: string[] = [];
      if (rawStatus && !status) ignoredFilters.push('status');
      if (Array.isArray(query.status)) ignoredFilters.push('status');

      const limit = parseLimit(query.limit);
      const cursor = decodeCursor(query.cursor);
      if (query.cursor !== undefined && query.cursor !== '' && !cursor) {
        fail(400, 'INVALID_CURSOR', 'cursor is invalid');
      }

      const params = [
        tenantId,
        status,
        roleId,
        resourceId,
        cursor?.createdAt ?? null,
        cursor?.sessionId ?? null,
        limit + 1,
      ];
      const { rows } = await pool.query(
        `SELECT s.session_id, s.tenant_id, s.status, s.created_at, s.updated_at, s.grant_id, s.release_id,
                s.resource_id, s.session_manifest_id, s.manifest_digest,
                g.role_package_id AS grant_role_package_id, g.package_digest AS grant_package_digest,
                rp.role_id AS rp_role_id, rp.version_label AS rp_version_label, rd.name AS rd_name,
                pr.id AS rel_id, pr.content_digest AS rel_content_digest, pr.status AS rel_status,
                fdr.resource_id AS fdr_resource_id, fdr.node_id AS fdr_node_id,
                fdr.runtime_instance_id AS fdr_instance_id,
                fdr.registration_status AS fdr_registration_status,
                fdr.attestation_digest AS fdr_attestation_digest,
                fdr.attestation_state AS fdr_attestation_state,
                fdr.attestation_expires_at AS fdr_attestation_expires_at,
                l.lease_id AS l_lease_id, l.status AS l_status, l.expires_at AS l_expires_at,
                (SELECT count(*)::int FROM task_run tr WHERE tr.session_id = s.session_id) AS task_count,
                (m.manifest->>'roleId') AS manifest_role_id,
                (m.manifest->>'roleRevision') AS manifest_role_revision
           FROM market_session s
           LEFT JOIN market_grant g ON g.grant_id = s.grant_id AND g.tenant_id = s.tenant_id
           LEFT JOIN role_package rp ON rp.id = g.role_package_id
           LEFT JOIN role_definition rd ON rd.id = rp.role_id
           LEFT JOIN package_release pr ON pr.id = s.release_id
           LEFT JOIN flt_dsh_resource fdr ON fdr.resource_id = s.resource_id AND fdr.tenant_id = s.tenant_id
           LEFT JOIN LATERAL (
             SELECT ml.lease_id, ml.status, ml.expires_at
               FROM market_lease ml
              WHERE ml.session_id = s.session_id
              ORDER BY (ml.status='ACTIVE') DESC, ml.sequence DESC
              LIMIT 1
           ) l ON true
           LEFT JOIN market_session_manifest m ON m.session_id = s.session_id AND m.status='ACTIVE'
          WHERE s.tenant_id = $1
            AND ($2::text IS NULL OR s.status = $2::text)
            AND ($3::text IS NULL OR rp.role_id = $3::text)
            AND ($4::text IS NULL OR s.resource_id = $4::text)
            AND ($5::timestamptz IS NULL OR (s.created_at, s.session_id) < ($5::timestamptz, $6::text))
          ORDER BY s.created_at DESC, s.session_id DESC
          LIMIT $7`,
        params,
      );

      const pageRows = (rows as Row[]).slice(0, limit);
      // P11-140/153：列表 attestation health 与详情同口径（同一 now/policy 求值）。
      const listNow = new Date();
      const listPolicy = fltPolicy();
      const items = pageRows.map((row) => {
        const missing: Missing[] = [];
        const role = roleOf(row, str(row.manifest_role_id), str(row.manifest_role_revision));
        const release = releaseOf(row);
        const node = nodeOf(row, listNow, listPolicy);
        const lease = leaseOf(row);
        const taskCount = Number(row.task_count ?? 0);
        if (!role) pushMissing(missing, 'role', OBSERVABILITY_REASONS.ROLE_BASELINE_NOT_RECORDED);
        if (!release) pushMissing(missing, 'release', OBSERVABILITY_REASONS.RELEASE_NOT_RECORDED);
        if (!node) pushMissing(missing, 'node', OBSERVABILITY_REASONS.NODE_BINDING_NOT_RECORDED);
        if (!lease) pushMissing(missing, 'lease', OBSERVABILITY_REASONS.LEASE_NOT_RECORDED);
        taskCountMissing(missing, taskCount);
        return {
          sessionId: String(row.session_id),
          tenantId: String(row.tenant_id),
          status: String(row.status),
          createdAt: isoOf(row.created_at),
          updatedAt: isoOf(row.updated_at),
          role,
          release,
          node,
          taskCount,
          lease,
          missing,
        };
      });
      const hasMore = rows.length > limit;
      const last = pageRows[pageRows.length - 1];
      return {
        items,
        nextCursor: hasMore && last
          ? encodeCursor({ createdAt: isoOf(last.created_at) ?? '', sessionId: String(last.session_id) })
          : null,
        ...(ignoredFilters.length ? { ignoredFilters: [...new Set(ignoredFilters)] } : {}),
      };
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });

  app.get(detailPath, { onRequest: [humanOnlyGuard] }, async (req, reply) => {
    try {
      const { tenantId, sessionId } = req.params as { tenantId: string; sessionId: string };
      await authorizeTenantRead(req, tenantId, pool);
      const payload = await detailResponse(pool, tenantId, sessionId);
      return payload;
    } catch (error) {
      return respondFailure(reply, req, error);
    }
  });
}
