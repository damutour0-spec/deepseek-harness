#!/usr/bin/env node
// AC7-08 / AC7-09 生产负向探针（PREPARED / NOT RUN；只准备，不执行生产）
//
// 目的：在**生产窗口**（见 docs/ops/ac7-ac8-production-window-card-20261215.md §1/§2）里，对 C1
// 运行时身份端点执行一条可复核、可脱敏、可 JSON 留证的**负向**矩阵：
//   - 无凭据 / mTLS-only（无 RIT）/ 纯 Bearer 非 RIT / 错受众 / 错 scope / 过期 RIT / 已撤销 RIT /
//     错 tenant（条件可执行）；
//   - AC7-09 的 B-1 路由（mTLS-only）**按设计 200**，记为 N/A，不写 PASS；
//   - 全部负向用例「不得 200」；出现 2xx 立即 STOP。
//
// 真实性边界（务必与 LAB 证据区分）：
//   - 本脚本走**真实 HTTPS**，客户端证书由**真实 mTLS 握手**提供（生产由 Caddy 终止 mTLS 后注入
//     `X-Client-Cert-Fingerprint`；脚本**绝不**自己设置该头，否则等于伪造 mTLS）。
//   - RIT 是**治理面签发的短 TTL 生产 token**（由 Ops 按前置步骤签发后经 --tokens 文件传入）；
//     脚本**不签发、不签名、不撤销、不解密、不打印**任何 token/私钥。
//   - 不使用 embedded PostgreSQL、不连 DB、不改配置；审计由 QA 用只读 SQL 另行复核。
//   - LAB 的 embedded-PG 矩阵是另一份证据（governance/test/c1-ac7-negative-matrix.test.mjs），
//     **不能**用它的结果冒充生产。
//
// 只读/最小请求边界：
//   - 预检与 N/A 用例只发 GET（/healthz、/api/v1/nodes、B-1 /api/v1/nodes/:id/sessions）；
//   - 负向用例只发最小 POST（/gateway/mcp/check、/api/v1/nodes/:id/heartbeat、/api/v1/runtime/resolve，
//     后者 body 为 `{}`，在全局受众门即被拒，不会进入 handler 业务逻辑）；
//   - 若某负向用例**意外**通过（2xx）：gateway check 只会多写审计/决策行；heartbeat 会刷新
//     `node.last_seen`（与节点正常心跳等价）；resolve 空 body 会在 handler 校验失败（400）。
//     即便如此，2xx 仍触发 STOP，必须停窗。
//
// 安全约束：
//   - 绝不设置 rejectUnauthorized:false；不跟随重定向；不发送 Cookie；
//   - token 只从 --tokens 指定的**文件**读取（不进 argv/命令历史/进程列表），
//     输出只保留 `tokenFingerprint`（sha256 前 16 位）、jti、exp 等无密事实；
//   - 证据 JSON 不写入 token、私钥、Cookie、完整请求头；响应体做脱敏 + 限长。
//
// 退出码：0 = 无可执行用例 FAIL / 无 STOP（BLOCKED 允许，逐条列明）
//         1 = 有 FAIL（非 2xx 但与期望状态/错误码不一致）
//         2 = STOP（负向用例出现 2xx 等停止条件）
//         64 = 参数/输入错误（未知参数、PEM/token 文件不可读、用例 id 不存在）
//         70 = 环境/前置失败（TLS 不可达、证书未登记、证书与节点行不一致、模式非 enforce）
//
// 用法示例（窗口内，在持有节点证书的机器上；证书/私钥不复制、不导出）：
//   node deploy/ac7-production-negative-probe.mjs \
//     --base-url https://eaagp.lcetron.com:4433 \
//     --cert C:\eaagp\secrets\node.win.1.pem \
//     --key  C:\eaagp\secrets\node.win.1.key \
//     --ca   C:\eaagp\secrets\server-ca.pem \
//     --resource-id dshres.tenant-a.node.win.1.dsh.win.1 \
//     --tokens C:\eaagp\secrets\ac7-negative-tokens.json \
//     --evidence-dir docs/ops/evidence/ac7-production-negative-20261215 \
//     --window-label AC7-PROD-20261215 --operator "<执行人>" --expect-mode enforce
//
// 先 dry-run（不发任何请求）：
//   node deploy/ac7-production-negative-probe.mjs ... --dry-run
//
// 注意：本文件是**未执行**的准备工作。仓库内不存在本脚本针对生产运行过的证据；
//       生产 AC7-08/09 仍为 NOT RUN，准入状态不变。
import { readFileSync, statSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { createHash, X509Certificate } from 'node:crypto';
import { request as httpsRequest } from 'node:https';
import { fileURLToPath } from 'node:url';
import { join, resolve as resolvePath } from 'node:path';

export const PROBE_VERSION = 'eaagp/ac7-production-negative-probe/v1';
export const EVIDENCE_SCHEMA_VERSION = 'eaagp.ac7-production-negative-probe/v1';

const RIT_TYP = 'EAAGP-RIT/v1';
const DEFAULT_TIMEOUT_MS = 10000;
const MAX_BODY_BYTES = 16384;
const CLOCK_SKEW_SECONDS = 60;

const AUDIENCE_GATEWAY = 'eaagp-gateway';
const AUDIENCE_RESOLVE = 'eaagp-runtime-resolve';
const TOOL_INVOKE_SCOPES = Object.freeze(['erp.tool.invoke', 'qms.tool.invoke', 'knowledge.retrieve', 'context.resolve']);

const ERROR_STATUS = Object.freeze({
  RUNTIME_IDENTITY_REQUIRED: 401,
  RUNTIME_IDENTITY_INVALID: 401,
  RUNTIME_KEY_UNKNOWN: 401,
  RUNTIME_IDENTITY_EXPIRED: 401,
  RUNTIME_IDENTITY_NOT_YET_VALID: 401,
  RUNTIME_IDENTITY_AUDIENCE_MISMATCH: 401,
  RUNTIME_IDENTITY_TENANT_MISMATCH: 403,
  RUNTIME_IDENTITY_REVOKED: 401,
  RUNTIME_IDENTITY_EPOCH_STALE: 401,
  RUNTIME_IDENTITY_SCOPE_DENIED: 403,
  RUNTIME_LEGACY_JWT_FORBIDDEN: 401,
  RUNTIME_NODE_NOT_ENROLLED: 403,
  RUNTIME_AUDIT_UNAVAILABLE: 503,
  AUTHORIZATION_UNAVAILABLE: 503,
});

const EXIT = Object.freeze({ OK: 0, FAIL: 1, STOP: 2, USAGE: 64, ENV: 70 });

/** STOP 时的排查提示（按用例；只打印，不改变判定）。 */
const STOP_HINTS = Object.freeze({
  'PN-02': '心跳未拒绝 → 优先核查 RUNTIME_IDENTITY_MODE 是否误为 shadow（enforce 下 mTLS-only 必须 401 REQUIRED）',
  'PN-03': 'gateway 未拒绝 mTLS-only → 同上核查 mode；另查 Caddy 是否把客户端证书指纹注入到该路径',
  'PN-10': '过期 token 未拒绝 → 核查 token 是否真的满足 now > exp+60s、执行机与治理面时钟偏差、是否发错 token 文件',
  'PN-11': '撤销 token 未拒绝 → 优先核查 jti 撤销是否成功（应有 runtime.identity.revoke / RUNTIME_IDENTITY_TOKEN_REVOKED 审计）',
  'PN-12': '租户不一致未拒绝 → 核查 crossTenant token 的 tenantId 与证书节点权威 tenant 是否确实不同',
  'PN-06': '错 scope 未拒绝 → 核查 token scope 是否确实不含 erp/qms/knowledge/context 任一',
  'PN-07': '纯 Bearer 错 scope 未拒绝 → 同上；并核查是否被当作 legacy/human 路径放行',
});

const TOKEN_ROLES = Object.freeze([
  'gateway',
  'gatewayNarrowScope',
  'resolveAudience',
  'expiredGateway',
  'revokedGateway',
  'crossTenant',
  // 仅声明、**永不发送**：策略禁止使用生产人类凭据（窗口卡 §1）。
  'humanJwt',
]);
const TOKEN_ROLES_SENT = Object.freeze(TOKEN_ROLES.filter((role) => role !== 'humanJwt'));

const KNOWN_FLAGS = Object.freeze([
  'base-url', 'cert', 'key', 'ca', 'servername',
  'node-id', 'resource-id', 'tokens', 'case',
  'timeout', 'dry-run', 'evidence-dir', 'window-label', 'operator',
  'expect-mode', 'no-mtls', 'no-stop-on-200', 'list-cases', 'help', 'version',
]);

const usage = `AC7-08/09 生产负向探针（PREPARED / NOT RUN；只发负向请求）

用法:
  node deploy/ac7-production-negative-probe.mjs --base-url <https-url> [--cert <pem> --key <pem>]
       [--ca <pem>] [--servername <name>] [--node-id <id>] [--resource-id <id>]
       [--tokens <json>] [--case <id[,id]>] [--timeout <ms>] [--dry-run]
       [--evidence-dir <dir>] [--window-label <label>] [--operator <name>]
       [--expect-mode enforce] [--no-mtls] [--no-stop-on-200] [--list-cases] [--version] [--help]

必填:
  --base-url   生产入口（必须 https://；例如 https://eaagp.lcetron.com:4433）。
               禁止在 URL 内嵌账号口令。脚本只允许与 base-url 同源的固定路径。

证书（mTLS 用例需要）；也可用环境变量 MTLS_CLIENT_CERT_FILE / MTLS_CLIENT_KEY_FILE / MTLS_CA_FILE:
  --cert       客户端叶证书 PEM（节点证书；私钥不出机、不复制）。
  --key        客户端私钥 PEM（只读取，不打印、不落证据）。
  --ca         校验服务端的 CA 链（缺省使用系统信任库）。

对象:
  --node-id    mTLS 证书对应节点 id；缺省由 GET /api/v1/nodes 自动探测并与证书指纹交叉校验。
  --resource-id B-1 路由（AC7-09 N/A）所需的 resourceId；缺省时该用例标记 BLOCKED。

输入:
  --tokens     测试 token JSON 文件（结构见 docs/ops/ac7-production-negative-harness.md）：
               {"gateway":"<RIT>","gatewayNarrowScope":"<RIT>","resolveAudience":"<RIT>",
                "expiredGateway":"<RIT>","revokedGateway":"<RIT>","crossTenant":"<RIT>"}。
               token 只从文件读，绝不进 argv/命令历史；脚本不签发/不撤销 token。
  --case       只执行指定用例（逗号分隔或重复传入；--list-cases 查看 id）。

运行:
  --dry-run    只打印计划与 BLOCKED 原因，不发任何网络请求、不读私钥。
  --expect-mode 只接受 enforce（缺省）；shadow 下拒绝会被折叠为 200，本矩阵不适用。
  --no-mtls    不加载客户端证书；所有 mTLS 用例标记 BLOCKED（仅执行无凭据/纯 Bearer 用例）。
  --no-stop-on-200 关闭「负向用例遇 2xx 立即停止」（默认开启；不建议关闭）。
  --timeout    单请求超时毫秒（默认 ${DEFAULT_TIMEOUT_MS}）。
  --evidence-dir 结果 JSON 目录（脱敏；不写 token/私钥）。
  --window-label / --operator  证据元数据（窗口编号、执行人）。

退出码: 0 无 FAIL/STOP；1 有 FAIL；2 STOP（负向出现 2xx）；64 参数/输入错误；70 环境/前置失败。

安全: 只发负向/只读请求；不设置 X-Client-Cert-Fingerprint；不跟随重定向；不读 token 环境变量；
      不打印 token/私钥；任何负向 2xx 都是停止条件。`;

/* ==================== 纯函数（可单测；不含 IO） ==================== */

/** requestId → 审计 `details.requestIdTag`（与 governance/src/runtime-identity/audit-input.ts 逐字一致）。 */
export function requestIdTagOf(requestId) {
  if (typeof requestId !== 'string') return null;
  const value = requestId.trim();
  if (!value) return null;
  const digest = createHash('sha256').update(`eaagp/audit/request-id/v1\n${value}`, 'utf8').digest('hex');
  return `rid_${digest.slice(0, 32)}`;
}

/** token 指纹（sha256 前 16 hex）；用于证据关联，不可反推 token。 */
export function tokenFingerprintOf(token) {
  return createHash('sha256').update(String(token ?? ''), 'utf8').digest('hex').slice(0, 16);
}

/** 证书指纹归一化为 `XX:XX:…` 大写（与 node.certificate_fingerprint 同口径）。 */
export function normalizeFingerprint(value) {
  const hex = String(value ?? '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (hex.length !== 64) return null;
  return hex.match(/.{2}/g).join(':');
}

/**
 * 解析 RIT 的 header/payload（**不验签**；仅用于让探针在发包前发现「token 材料不对」并标 BLOCKED，
 * 以及输出 jti/exp/aud/scope 等无密事实）。验签在生产服务端完成。
 */
export function decodeRitMetadata(token) {
  if (typeof token !== 'string' || !token.trim()) return { ok: false, reason: 'token 为空' };
  const parts = token.trim().split('.');
  if (parts.length !== 3) return { ok: false, reason: '不是三段 compact JWS' };
  let header;
  let payload;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return { ok: false, reason: 'header/payload 不是合法 base64url JSON' };
  }
  if (!header || typeof header !== 'object') return { ok: false, reason: 'header 不是对象' };
  if (header.typ !== RIT_TYP) return { ok: false, reason: `header.typ 不是 ${RIT_TYP}` };
  if (!payload || typeof payload !== 'object') return { ok: false, reason: 'payload 不是对象' };
  const scope = Array.isArray(payload.scope) ? payload.scope.filter((item) => typeof item === 'string') : [];
  return {
    ok: true,
    meta: {
      kid: typeof header.kid === 'string' ? header.kid : null,
      aud: typeof payload.aud === 'string' ? payload.aud : null,
      jti: typeof payload.jti === 'string' ? payload.jti : null,
      exp: Number.isInteger(payload.exp) ? payload.exp : null,
      nbf: Number.isInteger(payload.nbf) ? payload.nbf : null,
      iat: Number.isInteger(payload.iat) ? payload.iat : null,
      tenantId: typeof payload.tenantId === 'string' ? payload.tenantId : null,
      nodeId: typeof payload.nodeId === 'string' ? payload.nodeId : null,
      kind: typeof payload.kind === 'string' ? payload.kind : null,
      resourceId: typeof payload.resourceId === 'string' ? payload.resourceId : null,
      revocationEpoch: Number.isInteger(payload.revocationEpoch) ? payload.revocationEpoch : null,
      scope,
    },
    fingerprint: tokenFingerprintOf(token),
    decodedAt: new Date().toISOString(),
    verified: false,
  };
}

/** 从响应 JSON 提取错误码（覆盖 `{error:'unauthorized'}` / `{error:{code}}` 两种形状）。 */
export function errorCodeOf(json) {
  if (!json || typeof json !== 'object') return null;
  const err = json.error;
  if (typeof err === 'string') return err;
  if (err && typeof err === 'object') {
    if (typeof err.code === 'string') return err.code;
    if (typeof err.error === 'string') return err.error;
  }
  if (typeof json.code === 'string') return json.code;
  return null;
}

/** 从响应 JSON 提取 requestId（route PEP 拒绝会回显；全局门/心跳不回显）。 */
export function requestIdOf(json) {
  if (!json || typeof json !== 'object') return null;
  const err = json.error;
  if (err && typeof err === 'object' && typeof err.requestId === 'string' && err.requestId.trim()) return err.requestId.trim();
  if (typeof json.requestId === 'string' && json.requestId.trim()) return json.requestId.trim();
  return null;
}

/** 只取有界、已知的拒绝详情字段（不把任意调用方文本写进证据）。 */
export function boundedErrorDetails(json) {
  const err = json && typeof json === 'object' ? json.error : null;
  const details = err && typeof err === 'object' && err.details && typeof err.details === 'object' ? err.details : null;
  if (!details) return null;
  const keys = [
    'audienceGate', 'tokenAudience', 'expectedAudience', 'resolvedAudience',
    'requiredScope', 'requiredAnyScope', 'scope', 'reasonCode', 'sessionId',
    'expectedTenantId', 'tokenTenantId', 'shadowFolded', 'endpointId', 'error',
  ];
  const out = {};
  for (const key of keys) {
    const value = details[key];
    if (typeof value === 'string') out[key] = value.slice(0, 256);
    else if (typeof value === 'number' || typeof value === 'boolean') out[key] = value;
    else if (Array.isArray(value)) out[key] = value.slice(0, 32).map((item) => (typeof item === 'string' ? item.slice(0, 64) : null)).filter((item) => item !== null);
  }
  return Object.keys(out).length ? out : null;
}

const COMPACT_JWS_THREE = /[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g;
const COMPACT_JWS_TWO = /[A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{16,}/g;

/** 响应体脱敏 + 限长（绝不把 token 形态字符串写入 stdout/证据）。 */
export function redactBody(text, limit = 1200) {
  let value = String(text ?? '');
  value = value.replace(COMPACT_JWS_THREE, '<redacted-compact-jws>');
  value = value.replace(COMPACT_JWS_TWO, '<redacted-compact-token>');
  return value.replace(/\s+/g, ' ').slice(0, limit);
}

/**
 * 单条用例判定：
 *   - BLOCKED：材料/前置缺失（不伪造、不降级为 PASS）；
 *   - STOP：负向用例出现 2xx（停止条件）；
 *   - MATCH：状态与错误码均符合契约；
 *   - FAIL：非 2xx 但与期望不一致（含 fail-closed 的 503，属契约不一致，不算 PASS）。
 */
export function classifyResult({ kind, expected, actual, transportError }) {
  if (transportError) return { classification: 'TRANSPORT_ERROR', failClosed: false };
  if (kind === 'na') {
    if (actual.status === 200) return { classification: 'N/A_DESIGN' };
    if (actual.status >= 200 && actual.status < 300) return { classification: 'N/A_DESIGN' };
    return { classification: 'N/A_UNEXPECTED', failClosed: actual.status >= 400 };
  }
  if (actual.status >= 200 && actual.status < 300) return { classification: 'STOP', failClosed: false };
  const statusOk = actual.status === expected.status;
  const codeOk = expected.code === null || actual.code === expected.code;
  if (statusOk && codeOk) return { classification: 'MATCH', failClosed: false };
  return { classification: 'FAIL', failClosed: actual.status >= 400, expectedStatus: expected.status, expectedCode: expected.code };
}

/* ==================== 用例定义 ==================== */

const GATEWAY_BODY = Object.freeze({ server: 'erp', tool: 'query_work_order' });

function certNodeId(ctx) {
  return ctx.nodeId ?? '<node-id-from-precheck>';
}

/**
 * 用例表（与 docs/ops/ac7-production-negative-harness.md §5 一一对应）。
 * 每条：
 *   - needsCert：是否携带客户端证书（真实 mTLS）；
 *   - tokens：需要的 token 角色；
 *   - build(ctx)：构造最小请求；
 *   - precheck(ctx)：返回字符串 = BLOCKED 原因；
 *   - expected：契约状态 + 错误码（来自 governance/src/runtime-identity/errors.ts 等）。
 */
function caseDefinitions() {
  return [
    {
      id: 'PN-01',
      ac: 'AC7-08',
      title: '无任何凭据 → 全局门 401 unauthorized（不进入 runtime 审计）',
      kind: 'negative',
      needsCert: false,
      tokens: [],
      request: () => ({ method: 'POST', path: '/gateway/mcp/check', body: GATEWAY_BODY }),
      expected: { status: 401, code: 'unauthorized' },
      note: '全局 onRequest 身份门先于路由；无 runtime_audit_event（F5 已知设计）。',
    },
    {
      id: 'PN-02',
      ac: 'AC7-09',
      title: 'mTLS 节点证书、无 RIT → 心跳 401 RUNTIME_IDENTITY_REQUIRED',
      kind: 'negative',
      needsCert: true,
      tokens: [],
      request: (ctx) => ({ method: 'POST', path: `/api/v1/nodes/${encodeURIComponent(certNodeId(ctx))}/heartbeat`, body: {} }),
      expected: { status: 401, code: 'RUNTIME_IDENTITY_REQUIRED' },
      note: 'AC7-09 主证据：mTLS 只是传输层身份，不是 runtime identity。心跳拒绝不回显 requestId。',
    },
    {
      id: 'PN-03',
      ac: 'AC7-09',
      title: 'mTLS 节点证书、无 RIT → gateway 401 RUNTIME_IDENTITY_REQUIRED（回显 requestId）',
      kind: 'negative',
      needsCert: true,
      tokens: [],
      request: () => ({ method: 'POST', path: '/gateway/mcp/check', body: GATEWAY_BODY }),
      expected: { status: 401, code: 'RUNTIME_IDENTITY_REQUIRED' },
      note: '同一 PEP 的 gateway 分支；拒绝体含 requestId，可精确关联审计 requestIdTag。',
    },
    {
      id: 'PN-04',
      ac: 'AC7-08',
      title: '纯 Bearer gateway 受众 RIT 打 resolve → 全局受众门 401 AUDIENCE_MISMATCH',
      kind: 'negative',
      needsCert: false,
      tokens: ['gateway'],
      request: (ctx) => ({ method: 'POST', path: '/api/v1/runtime/resolve', body: {}, authorization: ctx.tokens.gateway.rawToken }),
      expected: { status: 401, code: 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH' },
      precheck: (ctx) => tokenPrecheck(ctx, 'gateway', { audience: AUDIENCE_GATEWAY }),
      note: '端点受众注册表：resolve 要求 eaagp-runtime-resolve；拒绝发生在请求体解析前（body 用 {} 也不触达业务）。',
    },
    {
      id: 'PN-05',
      ac: 'AC7-08',
      title: 'mTLS + resolve 受众 RIT 打 gateway → route PEP 401 AUDIENCE_MISMATCH',
      kind: 'negative',
      needsCert: true,
      tokens: ['resolveAudience'],
      request: (ctx) => ({ method: 'POST', path: '/gateway/mcp/check', body: GATEWAY_BODY, authorization: ctx.tokens.resolveAudience.rawToken }),
      expected: { status: 401, code: 'RUNTIME_IDENTITY_AUDIENCE_MISMATCH' },
      precheck: (ctx) => tokenPrecheck(ctx, 'resolveAudience', { audience: AUDIENCE_RESOLVE }),
      note: 'mTLS 分支跳过全局 Bearer 受众门，由路由 PEP 拦截（audienceGate=route-pep，shadowFolded=false）。',
    },
    {
      id: 'PN-06',
      ac: 'AC7-08',
      title: 'mTLS + 缺工具 scope 的 RIT 打 gateway → 403 RUNTIME_IDENTITY_SCOPE_DENIED',
      kind: 'negative',
      needsCert: true,
      tokens: ['gatewayNarrowScope'],
      request: (ctx) => ({ method: 'POST', path: '/gateway/mcp/check', body: GATEWAY_BODY, authorization: ctx.tokens.gatewayNarrowScope.rawToken }),
      expected: { status: 403, code: 'RUNTIME_IDENTITY_SCOPE_DENIED' },
      precheck: (ctx) => tokenPrecheck(ctx, 'gatewayNarrowScope', { audience: AUDIENCE_GATEWAY, requireNoToolScope: true }),
      note: '网关工具门 requiredAnyScope = erp/qms/knowledge/context 任一；token 只带 mkt.session.read/session.manifest.read 即可触发。',
    },
    {
      id: 'PN-07',
      ac: 'AC7-08',
      title: '纯 Bearer（无 mTLS）缺工具 scope 的 RIT 打 gateway → 403 SCOPE_DENIED（关闭 shadow 绕过点）',
      kind: 'negative',
      needsCert: false,
      tokens: ['gatewayNarrowScope'],
      request: (ctx) => ({ method: 'POST', path: '/gateway/mcp/check', body: GATEWAY_BODY, authorization: ctx.tokens.gatewayNarrowScope.rawToken }),
      expected: { status: 403, code: 'RUNTIME_IDENTITY_SCOPE_DENIED' },
      precheck: (ctx) => tokenPrecheck(ctx, 'gatewayNarrowScope', { audience: AUDIENCE_GATEWAY, requireNoToolScope: true }),
      note: 'LAB 矩阵 N9 的生产等价：纯 Bearer 不因缺少 mTLS 而降级放行。',
    },
    {
      id: 'PN-08',
      ac: 'AC7-08',
      title: '纯 Bearer 非 RIT 令牌（无 mTLS）→ 全局门 401 unauthorized',
      kind: 'negative',
      needsCert: false,
      tokens: [],
      request: () => ({ method: 'POST', path: '/gateway/mcp/check', body: GATEWAY_BODY, authorization: 'ac7-negative-probe-not-a-runtime-token' }),
      expected: { status: 401, code: 'unauthorized' },
      note: '形状非 RIT（无三段/无 typ）→ 不走 RIT 路径、human 校验失败 → 401（不含 runtime 审计）。',
    },
    {
      id: 'PN-09',
      ac: 'AC7-08',
      title: '有效 human JWT 作为运行身份 → 401 RUNTIME_LEGACY_JWT_FORBIDDEN',
      kind: 'negative',
      needsCert: false,
      tokens: ['humanJwt'],
      request: (ctx) => ({ method: 'POST', path: '/gateway/mcp/check', body: GATEWAY_BODY, authorization: ctx.tokens.humanJwt.rawToken }),
      expected: { status: 401, code: 'RUNTIME_LEGACY_JWT_FORBIDDEN' },
      precheck: () => '策略 BLOCKED：窗口卡 §1 禁止使用生产用户凭据（human token）；本探针永不发送人类凭据。需另立授权后由控制台口径取证。',
      note: 'LAB 矩阵 N2 的等价：这是「human JWT 不是运行身份」的语义；生产中不以人类凭据执行。',
    },
    {
      id: 'PN-10',
      ac: 'AC7-08',
      title: 'mTLS + 已过期 RIT → 401 RUNTIME_IDENTITY_EXPIRED',
      kind: 'negative',
      needsCert: true,
      tokens: ['expiredGateway'],
      request: (ctx) => ({ method: 'POST', path: '/gateway/mcp/check', body: GATEWAY_BODY, authorization: ctx.tokens.expiredGateway.rawToken }),
      expected: { status: 401, code: 'RUNTIME_IDENTITY_EXPIRED' },
      precheck: (ctx) => tokenPrecheck(ctx, 'expiredGateway', { audience: AUDIENCE_GATEWAY, requireExpired: true }),
      note: '短 TTL 签发后等待 exp + 60s（时钟偏移）再执行；token 必须仍可验签。',
    },
    {
      id: 'PN-11',
      ac: 'AC7-08',
      title: 'mTLS + 已撤销 jti 的 RIT → 401 RUNTIME_IDENTITY_REVOKED',
      kind: 'negative',
      needsCert: true,
      tokens: ['revokedGateway'],
      request: (ctx) => ({ method: 'POST', path: '/gateway/mcp/check', body: GATEWAY_BODY, authorization: ctx.tokens.revokedGateway.rawToken }),
      expected: { status: 401, code: 'RUNTIME_IDENTITY_REVOKED' },
      precheck: (ctx) => tokenPrecheck(ctx, 'revokedGateway', { audience: AUDIENCE_GATEWAY }),
      note: 'jti 撤销须由 Ops 在授权通道单独执行（控制台/撤销 API）；探针只消费已撤销 token，不执行撤销。',
    },
    {
      id: 'PN-12',
      ac: 'AC7-08',
      title: 'mTLS 证书节点权威 tenant 与 RIT tenant 不一致 → 403 RUNTIME_IDENTITY_TENANT_MISMATCH',
      kind: 'negative',
      needsCert: true,
      tokens: ['crossTenant'],
      request: (ctx) => ({ method: 'POST', path: '/gateway/mcp/check', body: GATEWAY_BODY, authorization: ctx.tokens.crossTenant.rawToken }),
      expected: { status: 403, code: 'RUNTIME_IDENTITY_TENANT_MISMATCH' },
      precheck: (ctx) => {
        const base = tokenPrecheck(ctx, 'crossTenant', { audience: AUDIENCE_GATEWAY });
        if (base) return base;
        const tokenTenant = ctx.tokens.crossTenant.meta.tenantId;
        if (!ctx.nodeTenant) return 'BLOCKED：未取得证书节点的权威 tenant（需 mTLS 预检成功）';
        if (!tokenTenant) return 'BLOCKED：crossTenant token 缺少 tenantId claim';
        if (tokenTenant === ctx.nodeTenant) {
          return `BLOCKED：crossTenant token 的 tenantId=${tokenTenant} 与证书节点 tenant 相同，无法构造租户不一致；需第二个租户的已登记节点 RIT（不得用生产签发密钥伪造 claim）`;
        }
        return null;
      },
      note: 'F1 回归语义：证书节点 tenant 权威。默认 BLOCKED；仅当存在「另一租户的已登记节点」且其 RIT 合法可签发时可执行。',
    },
    {
      id: 'NA-01',
      ac: 'AC7-09',
      title: 'B-1 路由 mTLS-only（无 RIT）→ 按设计 200，记 N/A（不写 PASS）',
      kind: 'na',
      needsCert: true,
      tokens: [],
      request: (ctx) => ({
        method: 'GET',
        path: `/api/v1/nodes/${encodeURIComponent(certNodeId(ctx))}/sessions?resourceId=${encodeURIComponent(ctx.resourceId ?? '')}`,
      }),
      expected: { status: 200, code: null },
      precheck: (ctx) => (ctx.resourceId ? null : 'BLOCKED：缺少 --resource-id，无法覆盖「mTLS-only 200」的 B-1 路由（否则只会得到 400 SES_RESOURCE_REQUIRED）'),
      note: 'AC7-09 在该路由 N/A（设计接受 mTLS 无 RIT）；无论观测如何都不写 PASS。',
    },
  ];
}

/* ==================== 参数与输入 ==================== */

function parseArgv(argv) {
  const values = new Map();
  const lists = new Map();
  const flags = new Set();
  let i = 0;
  while (i < argv.length) {
    const raw = argv[i];
    if (!raw.startsWith('--')) {
      throw new UsageError(`不支持的位置参数: ${raw}`);
    }
    const eq = raw.indexOf('=');
    const name = (eq >= 0 ? raw.slice(2, eq) : raw.slice(2)).trim();
    if (!KNOWN_FLAGS.includes(name)) throw new UsageError(`未知参数 --${name}（--help 查看支持项）`);
    if (name === 'case') {
      const value = eq >= 0 ? raw.slice(eq + 1) : argv[i + 1];
      if (value === undefined || value.startsWith('--')) throw new UsageError('--case 需要一个值');
      if (eq < 0) i += 1;
      lists.set('case', [...(lists.get('case') ?? []), ...String(value).split(',').map((item) => item.trim()).filter(Boolean)]);
      i += 1;
      continue;
    }
    const booleanFlags = new Set(['dry-run', 'no-mtls', 'no-stop-on-200', 'list-cases', 'help', 'version']);
    if (booleanFlags.has(name)) {
      if (eq >= 0) throw new UsageError(`--${name} 不接受值`);
      flags.add(name);
      i += 1;
      continue;
    }
    const value = eq >= 0 ? raw.slice(eq + 1) : argv[i + 1];
    if (value === undefined || value.startsWith('--')) throw new UsageError(`--${name} 需要一个值`);
    if (eq < 0) i += 1;
    values.set(name, value);
    i += 1;
  }
  return { values, lists, flags };
}

class UsageError extends Error {}

function envFirst(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (value && value.trim()) return value.trim();
  }
  return undefined;
}

function resolveConfig(parsed) {
  const { values, flags } = parsed;
  const baseUrlRaw = values.get('base-url');
  if (!baseUrlRaw) throw new UsageError('缺少 --base-url（必须 https://；例如 https://eaagp.lcetron.com:4433）');
  let baseUrl;
  try {
    baseUrl = new URL(baseUrlRaw);
  } catch {
    throw new UsageError(`--base-url 不是合法 URL: ${baseUrlRaw}`);
  }
  if (baseUrl.protocol !== 'https:') throw new UsageError(`探针只允许 https://（收到 ${baseUrl.protocol}）`);
  if (baseUrl.username || baseUrl.password) throw new UsageError('--base-url 禁止内嵌账号口令');
  baseUrl.pathname = '/';
  baseUrl.search = '';
  baseUrl.hash = '';

  const expectMode = String(values.get('expect-mode') ?? 'enforce').trim().toLowerCase();
  if (expectMode !== 'enforce') {
    throw new UsageError(`--expect-mode 只接受 enforce（收到 ${expectMode}）：shadow 下拒绝会被折叠为 200，AC7 负向矩阵不适用`);
  }

  const timeout = Number(values.get('timeout') ?? DEFAULT_TIMEOUT_MS);
  if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 120000) throw new UsageError('--timeout 必须是 1..120000 毫秒');

  return {
    baseUrl,
    baseUrlText: baseUrlRaw,
    certFile: values.get('cert') ?? envFirst('MTLS_CLIENT_CERT_FILE', 'CLIENT_CERT_FILE'),
    keyFile: values.get('key') ?? envFirst('MTLS_CLIENT_KEY_FILE', 'CLIENT_KEY_FILE'),
    caFile: values.get('ca') ?? envFirst('MTLS_CA_FILE', 'CA_FILE'),
    servername: values.get('servername') ?? undefined,
    nodeId: values.get('node-id') ?? undefined,
    resourceId: values.get('resource-id') ?? undefined,
    tokensFile: values.get('tokens') ?? undefined,
    timeout,
    dryRun: flags.has('dry-run'),
    noMtls: flags.has('no-mtls'),
    noStopOn200: flags.has('no-stop-on-200'),
    listCases: flags.has('list-cases'),
    evidenceDir: values.get('evidence-dir') ?? undefined,
    windowLabel: values.get('window-label') ?? null,
    operator: values.get('operator') ?? null,
    expectMode,
    caseFilter: parsed.lists.get('case') ?? [],
  };
}

function readFileChecked(label, file) {
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size === 0) throw new Error('不是非空文件');
    return readFileSync(file);
  } catch (error) {
    throw new UsageError(`无法读取${label} ${file}: ${error.message}`);
  }
}

function readTokensFile(file) {
  const raw = readFileChecked('token 文件', file).toString('utf8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new UsageError(`token 文件不是合法 JSON: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new UsageError('token 文件必须是 JSON 对象');
  const unknown = Object.keys(parsed).filter((key) => !TOKEN_ROLES.includes(key) && !['schemaVersion', 'note', 'issuedAt', 'operator'].includes(key));
  if (unknown.length) throw new UsageError(`token 文件含未知字段: ${unknown.join(', ')}（允许: ${TOKEN_ROLES.join(', ')}）`);
  const tokens = {};
  for (const role of TOKEN_ROLES) {
    const entry = parsed[role];
    if (entry === undefined || entry === null) continue;
    const rawToken = typeof entry === 'string' ? entry.trim() : (entry && typeof entry === 'object' && typeof entry.token === 'string' ? entry.token.trim() : '');
    if (!rawToken) throw new UsageError(`token 文件字段 ${role} 为空或不是字符串`);
    if (role === 'humanJwt') {
      // 仅登记，永不发送（策略禁止生产人类凭据）。
      tokens[role] = { role, present: true, ignored: true, reason: '策略禁止：不发送生产人类凭据' };
      continue;
    }
    const decoded = decodeRitMetadata(rawToken);
    tokens[role] = {
      role,
      rawToken, // 只保存在内存；绝不打印/落证据
      present: true,
      ...(decoded.ok
        ? { meta: decoded.meta, fingerprint: decoded.fingerprint, decode: 'ok' }
        : { decode: 'invalid', decodeReason: decoded.reason }),
      ...(entry && typeof entry === 'object' && typeof entry.note === 'string' ? { note: entry.note.slice(0, 200) } : {}),
    };
  }
  return tokens;
}

function tokenPrecheck(ctx, role, options = {}) {
  const token = ctx.tokens[role];
  if (!token) return `BLOCKED：未在 --tokens 提供 ${role} 的测试 RIT（不伪造 token）`;
  if (token.decode !== 'ok') return `BLOCKED：${role} token 形状非法（${token.decodeReason ?? 'unknown'}）`;
  const meta = token.meta;
  const now = Math.floor(ctx.nowMs / 1000);
  if (options.audience && meta.aud !== options.audience) {
    return `BLOCKED：${role} token 的 aud=${meta.aud ?? '<none>'}，本用例需要 ${options.audience}`;
  }
  if (!meta.jti) return `BLOCKED：${role} token 缺少 jti`;
  if (options.requireExpired) {
    const expiredAt = (meta.exp ?? 0) + CLOCK_SKEW_SECONDS;
    if (now <= expiredAt) {
      const wait = Math.max(1, expiredAt - now + 1);
      return `BLOCKED：${role} token 尚未过期（exp=${isoSeconds(meta.exp)}，按 60s 时钟偏移还需约 ${wait}s）`;
    }
    return null;
  }
  if (meta.exp === null || now > meta.exp + CLOCK_SKEW_SECONDS) {
    return `BLOCKED：${role} token 已过期（exp=${isoSeconds(meta.exp)}），本用例需要有效窗口内的 token（PN-10 除外）`;
  }
  if (meta.nbf !== null && meta.nbf > now + CLOCK_SKEW_SECONDS) {
    return `BLOCKED：${role} token 尚未生效（nbf=${isoSeconds(meta.nbf)}，按 60s 时钟偏移）`;
  }
  if (options.requireNoToolScope) {
    const toolScopes = (meta.scope ?? []).filter((scope) => TOOL_INVOKE_SCOPES.includes(scope));
    if (toolScopes.length) {
      return `BLOCKED：${role} token 携带工具调用 scope（${toolScopes.join(',')}）；需仅含 mkt.session.read/session.manifest.read 的窄 scope token`;
    }
    if (!(meta.scope ?? []).length) return `BLOCKED：${role} token 的 scope 为空`;
  }
  return null;
}

function isoSeconds(seconds) {
  return Number.isInteger(seconds) ? new Date(seconds * 1000).toISOString() : '<unknown>';
}

/* ==================== 上下文构建（dry-run 不读私钥/不发请求） ==================== */

function buildContext(config) {
  const nowMs = Date.now();
  const ctx = {
    config,
    nowMs,
    baseUrl: config.baseUrl,
    baseUrlText: config.baseUrlText,
    timeout: config.timeout,
    nodeId: config.nodeId ?? null,
    nodeTenant: null,
    resourceId: config.resourceId ?? null,
    cert: null,
    key: null,
    ca: null,
    certInfo: null,
    tokens: {},
    mtlsConfigured: false,
    mtlsBlockReason: null,
  };

  if (config.noMtls) {
    ctx.mtlsBlockReason = 'BLOCKED：--no-mtls 未加载客户端证书；mTLS 用例不执行';
  } else if (!config.certFile || !config.keyFile) {
    ctx.mtlsBlockReason = 'BLOCKED：缺少客户端证书/私钥（--cert/--key 或 MTLS_CLIENT_CERT_FILE/MTLS_CLIENT_KEY_FILE）';
  }
  // 服务端信任链（--ca）与客户端证书彼此独立：无客户端证书/预检 GET 也必须按 --ca 校验服务端证书链。
  if (config.caFile && !config.dryRun) {
    ctx.ca = readFileChecked('服务端 CA', config.caFile);
  }
  if (config.dryRun) {
    if (config.noMtls || !config.certFile || !config.keyFile) {
      // dry-run 下不读文件，直接按已算出的 BLOCKED 原因展示。
    } else {
    // dry-run 不读私钥，只校验文件存在/非空（避免把「路径写错」当成 READY）。
      try {
        for (const file of [config.certFile, config.keyFile]) {
          const stat = statSync(file);
          if (!stat.isFile() || stat.size === 0) throw new Error('不是非空文件');
        }
        ctx.mtlsConfigured = true;
      } catch (error) {
        ctx.mtlsBlockReason = `BLOCKED：证书/私钥不可读（${error.message}）；mTLS 用例不执行`;
      }
    }
  } else if (!config.noMtls && config.certFile && config.keyFile) {
    ctx.cert = readFileChecked('客户端证书', config.certFile);
    ctx.key = readFileChecked('客户端私钥', config.keyFile);
    ctx.mtlsConfigured = true;
    try {
      const x509 = new X509Certificate(ctx.cert);
      ctx.certInfo = {
        subjectCN: x509.subject ?? null,
        issuerCN: x509.issuer ?? null,
        validTo: x509.validTo ?? null,
        fingerprint256: normalizeFingerprint(x509.fingerprint256),
      };
    } catch {
      throw new UsageError(`客户端证书不是可解析的 X509 PEM: ${config.certFile}`);
    }
  }

  if (config.tokensFile) ctx.tokens = readTokensFile(config.tokensFile);
  return ctx;
}

/* ==================== HTTP（真实 TLS，不跟随重定向，不设置伪造头） ==================== */

function assertSameOrigin(ctx, path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.includes('..') || path.includes('\\')) {
    throw new UsageError(`用例路径非法: ${String(path)}`);
  }
  const url = new URL(path, ctx.baseUrl);
  if (url.origin !== ctx.baseUrl.origin) throw new UsageError(`用例路径跨源被拒绝: ${path}`);
  return url;
}

/**
 * 安全地描述一条用例的请求（dry-run/BLOCKED 也要展示 endpoint，但缺 token 时 request() 会抛错）。
 * 只返回方法/路径/是否携带凭据，绝不返回 token。
 */
function describeRequest(ctx, definition) {
  try {
    const spec = definition.request(ctx);
    return {
      method: spec.method,
      path: spec.path,
      authorization: spec.authorization ? 'bearer-token(redacted)' : 'none',
      clientCertificate: definition.needsCert && ctx.mtlsConfigured ? 'sent(real-mTLS)' : 'not-sent',
      bodyBytes: spec.body === undefined ? 0 : Buffer.byteLength(JSON.stringify(spec.body)),
    };
  } catch {
    return {
      method: '?',
      path: '<unavailable:token-material-missing>',
      authorization: 'none',
      clientCertificate: definition.needsCert ? 'not-sent(blocked)' : 'not-sent',
      bodyBytes: 0,
    };
  }
}

function sendRequest(ctx, spec) {
  const url = assertSameOrigin(ctx, spec.path);
  const started = Date.now();
  const headers = {
    accept: 'application/json',
    'user-agent': 'eaagp-ac7-production-negative-probe/1.0 (negative-only)',
  };
  const hasBody = spec.body !== undefined && spec.body !== null;
  if (hasBody) headers['content-type'] = 'application/json';
  if (spec.authorization) headers.authorization = `Bearer ${spec.authorization}`;
  const bodyText = hasBody ? JSON.stringify(spec.body) : null;
  if (bodyText) headers['content-length'] = Buffer.byteLength(bodyText);

  // 安全不变量：探针绝不能自报 mTLS 指纹头（那是 Caddy/受信代理的职责）。
  if (Object.keys(headers).some((name) => name.toLowerCase() === 'x-client-cert-fingerprint')) {
    throw new Error('refusing to set x-client-cert-fingerprint');
  }

  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => {
      if (settled) return;
      settled = true;
      resolve({ ...result, elapsedMs: Date.now() - started, at: new Date().toISOString() });
    };

    let req;
    try {
      req = httpsRequest(url, {
        method: spec.method,
        headers,
        // CA 与客户端证书彼此独立：只读预检同样需要按 --ca 校验服务端证书链。
        ...(ctx.ca ? { ca: ctx.ca } : {}),
        ...(spec.useClientCert && ctx.cert ? { cert: ctx.cert, key: ctx.key } : {}),
        ...(ctx.config.servername ? { servername: ctx.config.servername } : {}),
        minVersion: 'TLSv1.2',
        rejectUnauthorized: true, // 固定为真：探针必须证明真实校验通过
        timeout: ctx.timeout,
      }, (res) => {
        const socket = res.socket;
        const peer = socket?.getPeerCertificate?.() ?? {};
        const tls = {
          protocol: socket?.getProtocol?.() ?? 'unknown',
          cipher: socket?.getCipher?.()?.name ?? 'unknown',
          peerCN: peer.subject?.CN ?? '<none>',
          serverAuthorized: socket?.authorized === true,
          clientCertSent: Boolean(spec.useClientCert && ctx.cert),
        };
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total <= MAX_BODY_BYTES) chunks.push(chunk);
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch { json = null; }
          done({
            status: res.statusCode,
            headers: pickResponseHeaders(res.headers),
            bodyText: redactBody(text),
            json,
            code: errorCodeOf(json),
            requestId: requestIdOf(json),
            errorDetails: boundedErrorDetails(json),
            tls,
          });
        });
      });
    } catch (error) {
      done({ transportError: `${error.code ?? 'ERROR'}: ${error.message}` });
      return;
    }

    req.on('timeout', () => req.destroy(Object.assign(new Error(`timeout after ${ctx.timeout}ms`), { code: 'ETIMEDOUT' })));
    req.on('error', (error) => done({ transportError: `${error.code ?? 'ERROR'}: ${error.message}` }));
    if (bodyText) req.write(bodyText);
    req.end();
  });
}

function pickResponseHeaders(headers) {
  const out = {};
  for (const name of ['content-type', 'content-length', 'request-id', 'x-request-id', 'retry-after']) {
    const value = headers[name];
    if (value !== undefined) out[name] = Array.isArray(value) ? value.join(',') : String(value).slice(0, 200);
  }
  return out;
}

/* ==================== 预检 ==================== */

async function precheckHealthz(ctx) {
  const result = await sendRequest(ctx, { method: 'GET', path: '/healthz' });
  return {
    id: 'PRE-0',
    title: 'GET /healthz（公开；证明 base-url/TLS 可达）',
    expected: { status: 200 },
    actual: { status: result.status ?? null, code: result.code ?? null, requestId: result.requestId ?? null },
    transportError: result.transportError ?? null,
    elapsedMs: result.elapsedMs,
    at: result.at,
    tls: result.tls ?? null,
    body: result.bodyText ?? null,
    ok: !result.transportError && result.status === 200,
  };
}

async function precheckNodeIdentity(ctx) {
  const result = await sendRequest(ctx, { method: 'GET', path: '/api/v1/nodes', useClientCert: true });
  const node = result.json && Array.isArray(result.json.items) ? result.json.items[0] : null;
  const rowFingerprint = node && typeof node.certificate_fingerprint === 'string' ? normalizeFingerprint(node.certificate_fingerprint) : null;
  const localFingerprint = ctx.certInfo?.fingerprint256 ?? null;
  const fingerprintMatches = rowFingerprint && localFingerprint ? rowFingerprint === localFingerprint : null;
  return {
    id: 'PRE-1',
    title: 'GET /api/v1/nodes（mTLS；证明证书已登记并取得权威 nodeId/tenant）',
    expected: { status: 200 },
    actual: {
      status: result.status ?? null,
      code: result.code ?? null,
      requestId: result.requestId ?? null,
      nodeId: node?.id ?? null,
      tenantId: node?.tenant_id ?? null,
      enrollmentStatus: node?.enrollment_status ?? null,
      nodeRowFingerprintPresent: Boolean(rowFingerprint),
    },
    transportError: result.transportError ?? null,
    elapsedMs: result.elapsedMs,
    at: result.at,
    tls: result.tls ?? null,
    certFingerprintMatchesNodeRow: fingerprintMatches,
    ok: !result.transportError && result.status === 200 && Boolean(node)
      && fingerprintMatches !== false,
    _node: node,
    _result: result,
  };
}

/* ==================== 执行 ==================== */

function planCases(ctx) {
  const cases = caseDefinitions();
  return cases.map((definition) => {
    const missingCert = definition.needsCert && !ctx.mtlsConfigured;
    let blocked = null;
    if (missingCert) blocked = ctx.mtlsBlockReason ?? 'BLOCKED：需要客户端证书';
    else if (definition.precheck) blocked = definition.precheck(ctx);
    return { definition, blocked, ready: !blocked };
  });
}

function summaryOf(records) {
  const count = (classification) => records.filter((entry) => entry.classification === classification).length;
  return {
    total: records.length,
    match: count('MATCH'),
    blocked: count('BLOCKED'),
    fail: count('FAIL'),
    stop: count('STOP'),
    transportError: count('TRANSPORT_ERROR'),
    naDesign: count('N/A_DESIGN'),
    naUnexpected: count('N/A_UNEXPECTED'),
  };
}

/**
 * 内建用例表自检（启动即 fail-closed）：负向用例必须声明 401/403 契约码，且状态与
 * `errors.ts` 的固定映射一致；id 不得重复。防止「文档/用例/契约」漂移后静默跑错矩阵。
 */
function validateCaseTable() {
  const problems = [];
  const seen = new Set();
  for (const def of caseDefinitions()) {
    if (!def.id || !/^[A-Z]+-\d{2}$/.test(def.id)) problems.push(`非法用例 id: ${String(def.id)}`);
    if (seen.has(def.id)) problems.push(`重复用例 id: ${def.id}`);
    seen.add(def.id);
    if (!['AC7-08', 'AC7-09'].includes(def.ac)) problems.push(`${def.id}: 非法 AC 归属 ${String(def.ac)}`);
    if (def.kind === 'negative') {
      if (!def.expected || typeof def.expected.status !== 'number' || typeof def.expected.code !== 'string') {
        problems.push(`${def.id}: 负向用例必须声明 {status, code}`);
      } else if (Object.prototype.hasOwnProperty.call(ERROR_STATUS, def.expected.code)
        && ERROR_STATUS[def.expected.code] !== def.expected.status) {
        problems.push(`${def.id}: ${def.expected.code} 的契约状态是 ${ERROR_STATUS[def.expected.code]}，用例写成 ${def.expected.status}`);
      }
      if (!def.expected.code || def.expected.code === '200') problems.push(`${def.id}: 负向用例不得期望 2xx`);
    }
    if (def.needsCert && def.kind === 'na' && !def.expected) problems.push(`${def.id}: N/A 用例缺少 expected`);
  }
  if (problems.length) throw new UsageError(`内建用例表自检失败: ${problems.join('; ')}`);
}

function printCaseLine(record) {
  const target = `${record.request.method} ${record.request.path}`;
  if (record.classification === 'BLOCKED') {
    console.log(`[${record.ac} ${record.id}] BLOCKED  ${target} — ${record.blockReason}`);
    return;
  }
  const expectedText = record.expected.code ? `${record.expected.status} ${record.expected.code}` : String(record.expected.status);
  const actualText = record.transportError
    ? `transport ${record.transportError}`
    : `${record.actual.status ?? 'none'} ${record.actual.code ?? '(no code)'}`;
  const requestId = record.actual?.requestId ? `requestId=${record.actual.requestId}` : 'requestId=(not echoed)';
  console.log(`[${record.ac} ${record.id}] ${record.classification.padEnd(8)} ${target} — expected ${expectedText}; got ${actualText}; ${requestId}; ${record.elapsedMs}ms`);
}

async function runCase(ctx, definition) {
  const spec = {
    ...definition.request(ctx),
    useClientCert: definition.needsCert,
  };
  const result = await sendRequest(ctx, spec);
  const actual = {
    status: result.transportError ? null : result.status,
    code: result.transportError ? null : result.code,
    requestId: result.transportError ? null : result.requestId,
    requestIdTag: result.transportError ? null : requestIdTagOf(result.requestId),
    errorDetails: result.transportError ? null : result.errorDetails,
    tls: result.tls ?? null,
  };
  const verdict = classifyResult({
    kind: definition.kind,
    expected: definition.expected,
    actual,
    transportError: result.transportError,
  });
  const record = {
    id: definition.id,
    ac: definition.ac,
    title: definition.title,
    kind: definition.kind,
    at: result.at ?? new Date().toISOString(),
    elapsedMs: result.elapsedMs ?? null,
    request: {
      method: spec.method,
      path: spec.path,
      // 证据只记录「是否携带凭据」，绝不记录 token/私钥。
      authorization: spec.authorization ? 'bearer-token(redacted)' : 'none',
      clientCertificate: spec.useClientCert ? 'sent(real-mTLS)' : 'not-sent',
      bodyBytes: spec.body === undefined ? 0 : Buffer.byteLength(JSON.stringify(spec.body)),
    },
    expected: definition.expected,
    actual,
    bodyExcerpt: result.bodyText ?? null,
    transportError: result.transportError ?? null,
    classification: verdict.classification,
    failClosed: verdict.failClosed,
    note: definition.note ?? null,
  };
  if (result.transportError) {
    record.blockReason = null;
  }
  return record;
}

/* ==================== 入口 ==================== */

function nowIso() {
  return new Date().toISOString();
}

function writeEvidence(ctx, payload) {
  const dir = resolvePath(ctx.config.evidenceDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stamp = nowIso().replace(/[:.]/g, '-');
  const label = ctx.config.windowLabel ? String(ctx.config.windowLabel).replace(/[^A-Za-z0-9._-]/g, '_') : 'ac7-negative';
  const file = join(dir, `${label}-${stamp}.json`);
  writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  return file;
}

function printPlan(ctx, planned) {
  console.log(`# AC7-08/09 生产负向探针 — DRY RUN（不发任何请求；不读取私钥）`);
  console.log(`# target=${ctx.baseUrlText} expectMode=${ctx.config.expectMode} probe=${PROBE_VERSION}`);
  console.log(`# now=${nowIso()} node=${process.version} platform=${process.platform} pid=${process.pid}`);
  console.log(`# cert=${ctx.config.certFile ? 'configured(not-read)' : 'NOT-CONFIGURED'} key=${ctx.config.keyFile ? 'configured(not-read)' : 'NOT-CONFIGURED'} ca=${ctx.config.caFile ?? 'system'}`);
  console.log(`# tokens=${ctx.config.tokensFile ?? 'NONE'}（角色: ${Object.keys(ctx.tokens).join(',') || 'none'}）`);
  console.log(`# resourceId=${ctx.config.resourceId ?? 'NOT-SET'} nodeId=${ctx.config.nodeId ?? 'AUTO(precheck)'}`);
  console.log('');
  let ready = 0;
  let blocked = 0;
  for (const item of planned) {
    const def = item.definition;
    const expectedText = def.expected.code ? `${def.expected.status} ${def.expected.code}` : String(def.expected.status);
    const described = describeRequest(ctx, def);
    if (item.ready) {
      ready += 1;
      console.log(`[${def.ac} ${def.id}] READY    ${described.method} ${described.path} — expect ${expectedText}${def.kind === 'na' ? '（N/A，不写 PASS）' : ''}`);
    } else {
      blocked += 1;
      console.log(`[${def.ac} ${def.id}] BLOCKED  ${described.method} ${described.path} — ${item.blocked}`);
    }
  }
  console.log('');
  console.log(`# READY=${ready} BLOCKED=${blocked}（BLOCKED 不伪造、不计 PASS）`);
  console.log('# 令牌材料缺失/形状不符的用例保持 BLOCKED；严禁用生产签发密钥为通过而伪造 claim。');
}

async function main(argv) {
  let parsed;
  try {
    parsed = parseArgv(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`ERROR: ${error.message}`);
      console.error(usage);
      return EXIT.USAGE;
    }
    throw error;
  }

  if (parsed.flags.has('help')) {
    console.log(usage);
    return EXIT.OK;
  }
  if (parsed.flags.has('version')) {
    console.log(PROBE_VERSION);
    return EXIT.OK;
  }
  try {
    validateCaseTable();
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`ERROR: ${error.message}`);
      return EXIT.USAGE;
    }
    throw error;
  }
  if (parsed.flags.has('list-cases')) {
    for (const def of caseDefinitions()) console.log(`${def.id}\t${def.ac}\t${def.title}`);
    return EXIT.OK;
  }

  let config;
  let ctx;
  try {
    config = resolveConfig(parsed);
    ctx = buildContext(config);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`ERROR: ${error.message}`);
      return EXIT.USAGE;
    }
    throw error;
  }

  // 用例过滤（预检始终执行，因为它们决定 mTLS 用例是否可执行）。
  const allCases = caseDefinitions();
  const knownIds = new Set(allCases.map((def) => def.id));
  if (config.caseFilter.length) {
    const unknown = config.caseFilter.filter((id) => !knownIds.has(id));
    if (unknown.length) {
      console.error(`ERROR: 未知用例 id: ${unknown.join(', ')}`);
      console.error(`可用: ${[...knownIds].join(', ')}`);
      return EXIT.USAGE;
    }
  }
  const selected = config.caseFilter.length
    ? allCases.filter((def) => config.caseFilter.includes(def.id))
    : allCases;

  if (config.dryRun) {
    const planned = planCases(ctx).filter((item) => !config.caseFilter.length || config.caseFilter.includes(item.definition.id));
    printPlan(ctx, planned);
    return EXIT.OK;
  }

  // ===== 预检（任一失败 → 不执行任何负向用例） =====
  console.log(`# AC7-08/09 生产负向探针（NEGATIVE ONLY）target=${ctx.baseUrlText} expectMode=${config.expectMode}`);
  console.log(`# at=${nowIso()} node=${process.version} platform=${process.platform} pid=${process.pid}`);
  console.log('');

  const preconditions = [];
  const healthz = await precheckHealthz(ctx);
  preconditions.push(healthz);
  if (!healthz.ok) {
    console.error(`ERROR: 预检 PRE-0 失败（GET /healthz → ${healthz.actual.status ?? healthz.transportError}）；不执行负向用例。`);
    return finish(ctx, preconditions, [], EXIT.ENV);
  }
  console.log(`[PRE-0] OK  GET /healthz → ${healthz.actual.status}（TLS ${healthz.tls?.protocol ?? '?'}）`);

  if (ctx.mtlsConfigured) {
    const nodeProbe = await precheckNodeIdentity(ctx);
    preconditions.push(nodeProbe);
    if (!nodeProbe.ok) {
      console.error(`ERROR: 预检 PRE-1 失败（GET /api/v1/nodes → ${nodeProbe.actual.status ?? nodeProbe.transportError}）；证书可能未登记或与目标不符，不执行 mTLS 用例。`);
      return finish(ctx, preconditions, [], EXIT.ENV);
    }
    const detectedNodeId = nodeProbe._node?.id ? String(nodeProbe._node.id) : null;
    const detectedTenant = nodeProbe._node?.tenant_id ? String(nodeProbe._node.tenant_id) : null;
    if (config.nodeId && detectedNodeId && config.nodeId !== detectedNodeId) {
      console.error(`ERROR: --node-id=${config.nodeId} 与证书对应节点 ${detectedNodeId} 不一致；停止。`);
      return finish(ctx, preconditions, [], EXIT.ENV);
    }
    ctx.nodeId = detectedNodeId ?? config.nodeId ?? null;
    ctx.nodeTenant = detectedTenant;
    console.log(`[PRE-1] OK  GET /api/v1/nodes → ${nodeProbe.actual.status}；nodeId=${ctx.nodeId} tenant=${ctx.nodeTenant ?? '<unknown>'} certMatchesNodeRow=${nodeProbe.certFingerprintMatchesNodeRow}`);
  } else {
    console.log(`[PRE-1] SKIP  客户端证书未配置：${ctx.mtlsBlockReason}`);
  }
  console.log('');

  // ===== 负向矩阵 =====
  const records = [];
  let exitCode = EXIT.OK;
  for (const definition of selected) {
    const missingCert = definition.needsCert && !ctx.mtlsConfigured;
    let blockReason = missingCert ? (ctx.mtlsBlockReason ?? 'BLOCKED：需要客户端证书') : null;
    if (!blockReason && definition.precheck) blockReason = definition.precheck(ctx);
    if (blockReason) {
      const described = describeRequest(ctx, definition);
      records.push({
        id: definition.id,
        ac: definition.ac,
        title: definition.title,
        kind: definition.kind,
        at: nowIso(),
        request: described,
        expected: definition.expected,
        actual: null,
        classification: 'BLOCKED',
        blockReason,
        note: definition.note ?? null,
      });
      printCaseLine(records[records.length - 1]);
      continue;
    }
    const record = await runCase(ctx, definition);
    records.push(record);
    printCaseLine(record);

    if (record.classification === 'STOP') {
      console.error('');
      console.error(`STOP TRIGGERED: 负向用例 ${record.id} 返回 ${record.actual.status}（期望 ${record.expected.status} ${record.expected.code ?? ''}）。`);
      if (STOP_HINTS[record.id]) console.error(`疑似原因：${STOP_HINTS[record.id]}`);
      console.error('→ 立即停止窗口、保留现场、通知 Owner/QA/SEC；不得继续。');
      if (!config.noStopOn200) {
        exitCode = EXIT.STOP;
        break;
      }
      exitCode = EXIT.STOP;
    } else if (record.classification === 'TRANSPORT_ERROR' && exitCode === EXIT.OK) {
      // 传输层错误：可能是网络/TLS 抖动；继续执行剩余用例，但整体判 FAIL 并提示复核。
      exitCode = EXIT.FAIL;
    } else if (record.classification === 'FAIL' && exitCode === EXIT.OK) {
      exitCode = EXIT.FAIL;
    }
  }

  console.log('');
  const summary = summaryOf(records);
  console.log(`# summary: total=${summary.total} MATCH=${summary.match} BLOCKED=${summary.blocked} FAIL=${summary.fail} STOP=${summary.stop} TRANSPORT=${summary.transportError} N/A_DESIGN=${summary.naDesign} N/A_UNEXPECTED=${summary.naUnexpected}`);
  const blockedIds = records.filter((entry) => entry.classification === 'BLOCKED').map((entry) => entry.id);
  if (blockedIds.length) console.log(`# BLOCKED（未执行，不伪造）：${blockedIds.join(', ')}`);
  if (summary.naDesign || summary.naUnexpected) console.log('# AC7-09 B-1 路由：N/A（设计接受 mTLS 无 RIT），不写 PASS。');
  if (exitCode === EXIT.OK && summary.fail === 0 && summary.stop === 0) {
    console.log('# 结果：所有可执行负向用例均与契约期望一致（BLOCKED 仍需逐条在报告中列明）。');
  }

  return finish(ctx, preconditions, records, exitCode);
}

function finish(ctx, preconditions, records, exitCode) {
  const summary = summaryOf(records);
  const payload = {
    schemaVersion: EVIDENCE_SCHEMA_VERSION,
    probeVersion: PROBE_VERSION,
    generatedAt: nowIso(),
    status: exitCode === EXIT.OK ? 'COMPLETED_NO_FAIL' : exitCode === EXIT.STOP ? 'STOP_TRIGGERED' : exitCode === EXIT.ENV ? 'PRECONDITION_FAILED' : 'FAILED',
    environment: {
      baseUrl: ctx.baseUrlText,
      expectMode: ctx.config.expectMode,
      windowLabel: ctx.config.windowLabel,
      operator: ctx.config.operator,
      nodeVersion: process.version,
      platform: process.platform,
      pid: process.pid,
      cwd: process.cwd(),
    },
    target: {
      nodeId: ctx.nodeId,
      tenantId: ctx.nodeTenant,
      resourceId: ctx.resourceId,
      certificate: ctx.certInfo ? { ...ctx.certInfo } : null,
      tokensProvided: Object.fromEntries(Object.entries(ctx.tokens).map(([role, token]) => [role, {
        present: true,
        sent: role !== 'humanJwt',
        fingerprint: token.fingerprint ?? null,
        jti: token.meta?.jti ?? null,
        aud: token.meta?.aud ?? null,
        scope: token.meta?.scope ?? null,
        tenantId: token.meta?.tenantId ?? null,
        nodeId: token.meta?.nodeId ?? null,
        exp: token.meta?.exp ?? null,
        decode: token.decode ?? null,
        decodeReason: token.decodeReason ?? null,
        note: token.note ?? null,
      }])),
      // 证据最多只有指纹/jti/exp，绝不含 token 明文或私钥。
    },
    preconditions: preconditions.map((pre) => ({ ...pre, _node: undefined, _result: undefined })),
    cases: records,
    summary,
  };
  if (ctx.config.evidenceDir) {
    try {
      const file = writeEvidence(ctx, payload);
      console.log(`# evidence: ${file}`);
    } catch (error) {
      console.error(`ERROR: 证据写入失败: ${error.message}（结果仍以 stdout 为准）`);
    }
  } else {
    console.log('# evidence: 未指定 --evidence-dir（未落盘）');
  }
  return exitCode;
}

const invokedDirectly = (() => {
  try {
    const entry = process.argv[1];
    if (!entry) return false;
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (invokedDirectly) {
  main(process.argv.slice(2))
    .then((code) => { process.exitCode = code; })
    .catch((error) => {
      console.error(`ERROR: ${error?.stack ?? error}`);
      process.exitCode = EXIT.ENV;
    });
}

export { usage, caseDefinitions, planCases, resolveConfig, parseArgv, UsageError, EXIT };
