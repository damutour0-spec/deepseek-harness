/**
 * TC-GW-02：出站代理强制点（egress proxy，Node 原生实现，无第三方依赖）。
 *
 * 补齐 Squid 样例的两处缺口（deploy/egress-proxy/squid.conf 只做域名 ACL）：
 *   1. 代理在转发前强制调用治理面 `POST /gateway/egress/check`；
 *   2. 只连接网关返回的 `pinnedIp`（保留 Host / SNI），代理自身不做 DNS 解析，消除 check→connect 的 rebinding 窗口。
 *
 * 失败即拒绝（fail-closed）：网关不可达 / 超时 / 非 2xx / allowed!==true / pinnedIp 缺失或不是 IP → 拒绝，不放行。
 * 端口：CONNECT 只允许 443；明文 HTTP 只允许 80（与 squid.conf 的 Safe_ports / SSL_ports 一致，可配置）。
 * 租户：不转发调用方自报的 tenantId，由网关按代理自身的认证身份推导（TC-GW-P1-02 口径）；
 *       调用方可带 `x-eaagp-session-id`，仅作为 sessionId 线索交给网关（网关记为 claimedSessionId，未校验）。
 *
 * 【安全边界（QA 条件②）】代理**不认证调用方**：任何能连到监听端口的进程都能借用代理自身调用网关的身份。
 *   因此默认只监听 127.0.0.1（节点本地）；不得对外暴露。确需监听非回环地址（受控网段内共享代理）时，
 *   必须显式设置 GW_EGRESS_ALLOW_NON_LOOPBACK=true，否则启动即拒绝；允许时启动日志写告警，
 *   并且必须由防火墙限定只有指定节点能访问代理端口（与 D-15 方案 F3/F4 对齐）。
 *
 * 【日志（TC-GW-02-LOG，SEC-05 §13(b) 接受条件）】每个允许 / 拒绝 / 失败分支都写一行 JSON（默认 stdout），字段统一：
 *   ts、kind（http|connect）、host、port、allowed、code、tenant、principal、requestId。
 *   - tenant：网关判定返回的身份租户（tenantId）；未到达网关或网关未返回时为 null。
 *   - principal：代理自身调用网关的身份标识（GW_EGRESS_PRINCIPAL，或 mTLS 证书 SHA-256 指纹，或开发令牌的 SHA-256 前 16 位）；
 *     绝不记录令牌本身。
 *   - requestId：网关返回的 requestId（可与 authz_log.data_scope.requestId 关联）；网关不可用 / 无响应 / 未调用网关的
 *     本地拒绝分支，由代理本地生成（`proxy-<uuid>`）。
 *
 * 【GW_EGRESS_TIMEOUT_MS（QA 条件④）】必须是正整数毫秒（1–60000）；非数字 / 非正数 / 超范围时**回落默认值 2000 并写告警**
 *   （选择回落而非退出：超时值只影响可用性，不影响 fail-closed 语义——超时一律按拒绝处理）。
 *
 * 状态：PROPOSED。测试见 governance/test/gw02-egress-proxy.test.mjs、gw02-egress-proxy-log.test.mjs；
 *       真实节点 + 宿主防火墙 + 企业网络（E2/E3）NOT RUN，方案见 D-15 实环境测试方案。
 *
 * 运行（示例，节点本地）：
 *   GW_EGRESS_GATEWAY_URL=https://governance:3000 \
 *   GW_EGRESS_CLIENT_CERT_FILE=... GW_EGRESS_CLIENT_KEY_FILE=... GW_EGRESS_CA_FILE=... \   # 或 GW_EGRESS_GATEWAY_TOKEN（仅开发）
 *   GW_EGRESS_LISTEN_HOST=127.0.0.1 GW_EGRESS_LISTEN_PORT=3128 \
 *   node deploy/egress-proxy/gw-egress-proxy.mjs
 */
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { createHash, randomUUID, X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection',
  'te', 'trailer', 'transfer-encoding', 'upgrade', 'x-eaagp-session-id',
]);

export const DEFAULT_TIMEOUT_MS = 2000;
const MAX_TIMEOUT_MS = 60000;

/** 本地生成的 requestId（网关不可用 / 未调用网关时使用）；格式 proxy-<uuid>，符合下方 requestId 白名单。 */
export const localRequestId = () => `proxy-${randomUUID()}`;

/**
 * TC-GW-03：写进响应头（x-request-id / x-eaagp-egress）的网关返回值做字符白名单，防止回车换行注入和原样回显。
 *   - requestId：UUID（小写）、proxy-<uuid>；过渡期另允许 Fastify 旧默认格式 req-<base36 序号>（只含 [0-9a-z]，最长 7 位，
 *     不可能注入；网关升级到 randomUUID 前仍可与 authz_log 关联，全部升级后可删除这一分支）。
 *   - code：^[A-Z0-9_]{1,64}$。
 *   不合规：requestId 换成本地 proxy-<uuid>，code 换成 GATEWAY_RESPONSE_INVALID；另写一行替换日志（统一字段 +
 *   replaced=true + replacedFields[{field,length,sha256}]，sha256 为原值 UTF-8 的 SHA-256 前 16 位十六进制），原值不入日志。
 */
const UUID_SRC = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export const REQUEST_ID_PATTERN = new RegExp(`^(?:(?:proxy-)?${UUID_SRC}|req-[0-9a-z]{1,7})$`);
export const CODE_PATTERN = /^[A-Z0-9_]{1,64}$/;
export const INVALID_CODE_REPLACEMENT = 'GATEWAY_RESPONSE_INVALID';
export const VALUE_REPLACED_CODE = 'GW_EGRESS_GATEWAY_VALUE_REPLACED';
export const isSafeRequestId = (value) => typeof value === 'string' && REQUEST_ID_PATTERN.test(value);
export const isSafeCode = (value) => typeof value === 'string' && CODE_PATTERN.test(value);
const fingerprintOf = (field, value) => {
  const text = typeof value === 'string' ? value : String(value);
  return { field, length: text.length, sha256: createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16) };
};

/** 对网关返回的 requestId / code 做白名单替换；返回替换后的结果和替换记录（只含长度与哈希，不含原值）。 */
export function sanitizeGatewayValues(result) {
  const replacedFields = [];
  let { requestId, code } = result;
  if (requestId !== null && requestId !== undefined && !isSafeRequestId(requestId)) {
    replacedFields.push(fingerprintOf('requestId', requestId));
    requestId = localRequestId();
  }
  if (!isSafeCode(code)) {
    replacedFields.push(fingerprintOf('code', code));
    code = INVALID_CODE_REPLACEMENT;
  }
  return { result: { ...result, requestId, code }, replacedFields };
}

/**
 * 解析超时：正整数毫秒（1–60000）。非法值回落 DEFAULT_TIMEOUT_MS，并通过 warn 回调告警。
 * 接受 number 或字符串；undefined / 空字符串视为未配置（直接用默认值，不告警）。
 */
export function resolveTimeoutMs(value, warn) {
  if (value === undefined || value === null || value === '') return DEFAULT_TIMEOUT_MS;
  const raw = typeof value === 'string' ? value.trim() : value;
  const n = typeof raw === 'number' ? raw : (/^\d+$/.test(raw) ? Number(raw) : NaN);
  if (Number.isSafeInteger(n) && n > 0 && n <= MAX_TIMEOUT_MS) return n;
  warn?.(`GW_EGRESS_TIMEOUT_MS=${JSON.stringify(value)} is invalid (expect integer 1-${MAX_TIMEOUT_MS}); falling back to ${DEFAULT_TIMEOUT_MS}`);
  return DEFAULT_TIMEOUT_MS;
}

/** 是否回环地址（127.0.0.0/8、::1、::ffff:127.x、localhost）。0.0.0.0 / :: 不是回环。 */
export function isLoopbackHost(host) {
  const h = String(host ?? '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (h === 'localhost') return true;
  if (h === '::1') return true;
  const v4 = h.startsWith('::ffff:') ? h.slice(7) : h;
  return net.isIPv4(v4) && v4.startsWith('127.');
}

/**
 * 解析监听地址：默认 127.0.0.1。非回环地址必须 GW_EGRESS_ALLOW_NON_LOOPBACK=true，否则抛错（启动拒绝）；
 * 允许时返回 warnings，由启动流程写告警日志。
 */
export function resolveListen(env = process.env) {
  const host = env.GW_EGRESS_LISTEN_HOST ? String(env.GW_EGRESS_LISTEN_HOST).trim() : '127.0.0.1';
  const portRaw = env.GW_EGRESS_LISTEN_PORT ?? '3128';
  const port = /^\d+$/.test(String(portRaw).trim()) ? Number(String(portRaw).trim()) : NaN;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`GW_EGRESS_LISTEN_PORT=${JSON.stringify(portRaw)} is invalid`);
  }
  const warnings = [];
  if (!isLoopbackHost(host)) {
    if (String(env.GW_EGRESS_ALLOW_NON_LOOPBACK ?? '').trim().toLowerCase() !== 'true') {
      throw new Error(`refusing to listen on non-loopback address ${host}: the proxy does not authenticate callers; `
        + 'set GW_EGRESS_ALLOW_NON_LOOPBACK=true only inside a firewall-restricted network');
    }
    warnings.push(`listening on non-loopback address ${host}: the proxy does not authenticate callers; `
      + 'the listen port MUST be restricted by firewall to designated nodes only');
  }
  return { host, port, warnings };
}

/** 代理自身调用网关的身份标识（绝不包含令牌本身）。 */
export function derivePrincipal({ principal, cert, token } = {}) {
  if (principal) return String(principal);
  if (cert) {
    try {
      const der = new X509Certificate(cert).raw;
      return `mtls:sha256:${createHash('sha256').update(der).digest('hex')}`;
    } catch {
      return 'mtls:unparsed-certificate';
    }
  }
  if (token) return `token:sha256:${createHash('sha256').update(String(token)).digest('hex').slice(0, 16)}`;
  return null;
}

/** 调用治理面 /gateway/egress/check；任何异常都返回 { ok:false }（fail-closed）。 */
export async function checkEgress({ gatewayUrl, token, tls, timeoutMs = DEFAULT_TIMEOUT_MS }, target) {
  let url;
  try {
    url = new URL('/gateway/egress/check', gatewayUrl);
  } catch {
    return { ok: false, status: 0, code: 'GW_EGRESS_GATEWAY_URL_INVALID', pinnedIp: null, requestId: null, tenant: null };
  }
  const body = JSON.stringify(target);
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; resolve(value); } };
    const unavailable = { ok: false, status: 0, code: 'GW_EGRESS_GATEWAY_UNAVAILABLE', pinnedIp: null, requestId: null, tenant: null };
    const req = transport.request(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      timeout: timeoutMs,
      ...(url.protocol === 'https:' && tls ? tls : {}),
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let json = {};
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { json = {}; }
        if (!json || typeof json !== 'object') json = {};
        const ok = res.statusCode >= 200 && res.statusCode < 300 && json.allowed === true;
        const rid = json.requestId ?? json.error?.requestId;
        done({
          ok,
          status: res.statusCode,
          code: ok ? 'EGRESS_ALLOWED' : (typeof json.error?.code === 'string' ? json.error.code : `GATEWAY_HTTP_${res.statusCode}`),
          pinnedIp: typeof json.pinnedIp === 'string' ? json.pinnedIp : null,
          requestId: typeof rid === 'string' && rid ? rid : null,
          tenant: typeof json.tenantId === 'string' && json.tenantId ? json.tenantId : null,
        });
      });
      res.on('error', () => done(unavailable));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => done(unavailable));
    req.end(body);
  });
}

const stdoutLog = (entry) => { process.stdout.write(`${JSON.stringify(entry)}\n`); };

/**
 * 创建代理服务器（未 listen）。
 * options:
 *   gatewayUrl（必填）、token、tls（{ca,cert,key}，网关为 https 时的 mTLS 客户端身份）、timeoutMs（非法值回落默认并告警）、
 *   principal（日志用身份标识；缺省按 tls.cert / token 推导）、
 *   allowedConnectPorts（默认 [443]）、allowedHttpPorts（默认 [80]）、
 *   log(entry)：日志行输出（默认 stdout JSON 行）；onDecision(entry)：同一条日志的回调（兼容旧接口）；warn(message)；
 *   dial(ip, port) → {host, port}：仅测试注入，把 pinnedIp 映射到本地夹具；生产不得配置（CLI 不暴露）。
 */
export function createEgressProxy(options = {}) {
  const {
    gatewayUrl, token = null, tls = null,
    allowedConnectPorts = [443], allowedHttpPorts = [80],
    log = stdoutLog, onDecision, warn = (m) => process.stderr.write(`${JSON.stringify({ ts: new Date().toISOString(), level: 'warn', msg: m })}\n`),
    dial = (ip, port) => ({ host: ip, port }),
  } = options;
  if (!gatewayUrl) throw new Error('gatewayUrl is required (fail-closed)');
  const timeoutMs = resolveTimeoutMs(options.timeoutMs, warn);
  const principal = derivePrincipal({ principal: options.principal, cert: tls?.cert, token });
  const gateway = { gatewayUrl, token, tls, timeoutMs };

  /** 每个分支统一写一行日志；字段固定，缺失填 null。 */
  const record = ({ kind, host = null, port = null, allowed, code, tenant = null, requestId = null, extra = null }) => {
    const entry = {
      ts: new Date().toISOString(),
      kind,
      host: host ?? null,
      port: Number.isInteger(port) ? port : null,
      allowed: allowed === true,
      code,
      tenant: tenant ?? null,
      principal,
      requestId: requestId || localRequestId(),
      ...(extra ?? {}),
    };
    try { log?.(entry); } catch { /* 日志失败不影响判定 */ }
    try { onDecision?.(entry); } catch { /* 回调失败不影响判定 */ }
    return entry;
  };

  async function decide(kind, host, port, url, sessionId) {
    const target = { ...(url ? { url } : { host }), ...(sessionId ? { sessionId } : {}) };
    let result = await checkEgress(gateway, target);
    // TC-GW-03：网关返回值进响应头前先过白名单；不合规即替换并单独记一行日志（不记原值）。
    const sanitized = sanitizeGatewayValues(result);
    result = sanitized.result;
    if (sanitized.replacedFields.length) {
      record({
        kind, host, port, allowed: false, code: VALUE_REPLACED_CODE, tenant: result.tenant, requestId: result.requestId,
        extra: { replaced: true, replacedFields: sanitized.replacedFields },
      });
    }
    if (result.ok && (!result.pinnedIp || net.isIP(result.pinnedIp) === 0)) {
      result = { ...result, ok: false, status: 0, code: 'GW_EGRESS_PINNED_IP_MISSING' };
    }
    const entry = record({ kind, host, port, allowed: result.ok, code: result.code, tenant: result.tenant, requestId: result.requestId });
    return { ...result, requestId: entry.requestId };
  }

  const denyStatus = (result) => (result.status === 403 || result.status === 400 ? 403 : 503);

  const server = http.createServer(async (req, res) => {
    // 明文 HTTP 正向代理：请求行必须是绝对 URL。
    let target;
    try { target = new URL(req.url); } catch { target = null; }
    if (!target || target.protocol !== 'http:') {
      const entry = record({ kind: 'http', host: target?.hostname || null, port: null, allowed: false, code: 'GW_EGRESS_ABSOLUTE_HTTP_URL_REQUIRED' });
      res.writeHead(400, { 'content-type': 'text/plain', 'x-eaagp-egress': 'GW_EGRESS_ABSOLUTE_HTTP_URL_REQUIRED', 'x-request-id': entry.requestId });
      return res.end('absolute http:// URL required; use CONNECT for https\n');
    }
    const port = Number(target.port || 80);
    if (!allowedHttpPorts.includes(port)) {
      const entry = record({ kind: 'http', host: target.hostname, port, allowed: false, code: 'GW_EGRESS_PORT_DENIED' });
      res.writeHead(403, { 'content-type': 'text/plain', 'x-eaagp-egress': 'GW_EGRESS_PORT_DENIED', 'x-request-id': entry.requestId });
      return res.end('port denied\n');
    }
    const sessionId = typeof req.headers['x-eaagp-session-id'] === 'string' ? req.headers['x-eaagp-session-id'] : null;
    const result = await decide('http', target.hostname, port, target.href, sessionId);
    if (!result.ok) {
      res.writeHead(denyStatus(result), { 'content-type': 'text/plain', 'x-eaagp-egress': result.code, 'x-request-id': result.requestId });
      return res.end(`egress denied: ${result.code}\n`);
    }
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (!HOP_BY_HOP.has(k.toLowerCase())) headers[k] = v;
    headers.host = target.host; // 保留原始 Host
    const to = dial(result.pinnedIp, port);
    const upstream = http.request({ host: to.host, port: to.port, method: req.method, path: `${target.pathname}${target.search}`, headers }, (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    });
    upstream.on('error', () => {
      record({ kind: 'http', host: target.hostname, port, allowed: false, code: 'GW_EGRESS_UPSTREAM_FAILED', tenant: result.tenant, requestId: result.requestId });
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain', 'x-eaagp-egress': 'GW_EGRESS_UPSTREAM_FAILED', 'x-request-id': result.requestId });
      res.end();
    });
    req.pipe(upstream);
  });

  server.on('connect', async (req, socket, head) => {
    // HTTPS 隧道：CONNECT host:port。TLS 端到端由客户端完成，SNI 保留原域名；代理只连 pinnedIp。
    socket.on('error', () => {});
    const m = /^\[?([^\]]+?)\]?:(\d{1,5})$/.exec(String(req.url ?? ''));
    if (!m) {
      const entry = record({ kind: 'connect', host: null, port: null, allowed: false, code: 'GW_EGRESS_CONNECT_TARGET_INVALID' });
      socket.end(`HTTP/1.1 400 Bad Request\r\nx-eaagp-egress: GW_EGRESS_CONNECT_TARGET_INVALID\r\nx-request-id: ${entry.requestId}\r\n\r\n`);
      return;
    }
    const host = m[1];
    const port = Number(m[2]);
    if (!allowedConnectPorts.includes(port)) {
      const entry = record({ kind: 'connect', host, port, allowed: false, code: 'GW_EGRESS_PORT_DENIED' });
      socket.end(`HTTP/1.1 403 Forbidden\r\nx-eaagp-egress: GW_EGRESS_PORT_DENIED\r\nx-request-id: ${entry.requestId}\r\n\r\n`);
      return;
    }
    const sessionId = typeof req.headers['x-eaagp-session-id'] === 'string' ? req.headers['x-eaagp-session-id'] : null;
    const result = await decide('connect', host, port, null, sessionId);
    if (!result.ok) {
      const status = denyStatus(result);
      socket.end(`HTTP/1.1 ${status} ${status === 403 ? 'Forbidden' : 'Service Unavailable'}\r\nx-eaagp-egress: ${result.code}\r\nx-request-id: ${result.requestId}\r\n\r\n`);
      return;
    }
    const to = dial(result.pinnedIp, port);
    const upstream = net.connect(to.port, to.host, () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head?.length) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on('error', () => {
      record({ kind: 'connect', host, port, allowed: false, code: 'GW_EGRESS_UPSTREAM_FAILED', tenant: result.tenant, requestId: result.requestId });
      socket.end(`HTTP/1.1 502 Bad Gateway\r\nx-eaagp-egress: GW_EGRESS_UPSTREAM_FAILED\r\nx-request-id: ${result.requestId}\r\n\r\n`);
    });
  });

  return server;
}

/** 从环境变量读取代理配置（不含监听地址，见 resolveListen）。 */
export function fromEnv(env = process.env, warn) {
  const file = (name) => (env[name] ? readFileSync(env[name]) : undefined);
  const cert = file('GW_EGRESS_CLIENT_CERT_FILE');
  const key = file('GW_EGRESS_CLIENT_KEY_FILE');
  if (Boolean(cert) !== Boolean(key)) throw new Error('GW_EGRESS_CLIENT_CERT_FILE and GW_EGRESS_CLIENT_KEY_FILE must be configured together');
  const ca = file('GW_EGRESS_CA_FILE');
  const token = env.GW_EGRESS_GATEWAY_TOKEN || null;
  return {
    gatewayUrl: env.GW_EGRESS_GATEWAY_URL,
    token,
    tls: cert || ca ? { ...(ca ? { ca } : {}), ...(cert ? { cert, key } : {}) } : null,
    timeoutMs: resolveTimeoutMs(env.GW_EGRESS_TIMEOUT_MS, warn),
    principal: derivePrincipal({ principal: env.GW_EGRESS_PRINCIPAL, cert, token }),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const warn = (msg) => process.stderr.write(`${JSON.stringify({ ts: new Date().toISOString(), level: 'warn', event: 'startup', msg })}\n`);
  let listen;
  let opts;
  try {
    listen = resolveListen(process.env);
    opts = fromEnv(process.env, warn);
  } catch (error) {
    process.stderr.write(`${JSON.stringify({ ts: new Date().toISOString(), level: 'error', event: 'startup', msg: error.message })}\n`);
    process.exit(1);
  }
  for (const w of listen.warnings) warn(w);
  const server = createEgressProxy({ ...opts, warn });
  server.on('error', (error) => {
    process.stderr.write(`${JSON.stringify({ ts: new Date().toISOString(), level: 'error', event: 'startup', msg: `listen failed: ${error.code ?? error.message}` })}\n`);
    process.exit(1);
  });
  server.listen(listen.port, listen.host, () => process.stdout.write(`${JSON.stringify({ ts: new Date().toISOString(), level: 'info', event: 'startup', msg: `gw-egress-proxy listening on ${listen.host}:${server.address().port}`, principal: opts.principal })}\n`));
}
