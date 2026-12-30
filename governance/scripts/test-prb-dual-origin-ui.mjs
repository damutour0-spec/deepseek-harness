/**
 * PR-B Phase 2 合并门禁：UI-B-05..07 真实双 Origin 浏览器 E2E 回归（100% 纯离线）。
 *
 * 启动四个真实本地 HTTPS Origin（全部绑定 127.0.0.1，经 Chrome --host-resolver-rules 映射真实域名）：
 *   1. https://eaagp.test:<consolePort>       — 控制台主域（下发 host-only mfg_token，校验零泄漏）
 *   2. https://embed.eaagp.test:<embedPort>   — 真实 Fastify Governance + 独立嵌入子域（下发 CHIPS mfg_embed_ro）
 *   3. https://oa.eaagp.test:<hostPort>       — 已授权 OA/MES/BI 宿主门户（命中 tenant-a 白名单）
 *   4. https://evil.eaagp.test:<evilPort>     — 未授权第三方宿主（未命中白名单，验证 CSP + 403 fail-closed）
 *
 * 覆盖验收项：
 *   - UI-B-05：真实双 Origin 嵌入握手（host:init -> embed:ready/resize/state/context.update）、
 *              sandbox="allow-scripts allow-same-origin"（无 allow-forms）、精确 targetOrigin（无 '*'）、
 *              未授权 Origin（evil.eaagp.test）被真实 Chrome CSP frame-ancestors 与 403 双重阻断、Kill-Switch 卸载；
 *   - UI-B-06：真实跨源 iframe 内点击触发 embed:open_internal_link，合法内网 /approve/* 以 noopener,noreferrer 放行，
 *              javascript: 与外部恶意域被宿主白名单拦截；
 *   - UI-B-07：真实浏览器跨源 DOM 隔离（SecurityError）、HttpOnly + host-only Cookie 物理隔离
 *              （mfg_token 不发往 embed.eaagp.test、mfg_embed_ro 不发往 eaagp.test、两端 document.cookie 均不可见）、
 *              Widget GET 严格 Origin 校验（缺 Origin / Origin: null / 错 Origin 一律 403 fail-closed）。
 */
import './assert-node-runtime.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import https from 'node:https';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { Pool } from 'pg';
import EmbeddedPostgres, { freePort } from '../test/embedded-pg-lifecycle.mjs';
import { ensureEaagpAppRole, migrations } from '../db/migrations.mjs';
import { buildGovernanceApp } from '../src/index.ts';
import { issueToken } from '../src/auth-tokens.ts';

const governanceDir = fileURLToPath(new URL('..', import.meta.url));
const rootDir = resolve(governanceDir, '..');
const outputDir = resolve(rootDir, 'console', 'ui-validation', 'prb-dual-origin');
const certWorkDir = resolve(rootDir, '.tmp', `prb-dual-origin-certs-${process.pid}`);
const chromeProfile = resolve(rootDir, '.tmp', `prb-dual-origin-chrome-${process.pid}`);
const pgDataDir = resolve(governanceDir, `.pgdata-prb-dual-ui-${process.pid}`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256Hex = (v) => createHash('sha256').update(v, 'utf8').digest('hex');

function findOpenSsl() {
  const candidates = [
    process.env.OPENSSL_BIN,
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
  ].filter(Boolean);
  for (const bin of candidates) {
    const res = spawnSync(bin, ['version'], { encoding: 'utf8', windowsHide: true });
    if (res.status === 0) return bin;
  }
  throw new Error('OpenSSL binary not found (required to generate ephemeral offline test certificate)');
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const bin of candidates) {
    if (existsSync(bin)) return bin;
  }
  throw new Error(`Chrome binary not found; checked: ${candidates.join(', ')}`);
}

function stopProcess(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    child.kill('SIGTERM');
  }
}

function generateTestCerts(dir) {
  mkdirSync(dir, { recursive: true });
  const opensslBin = findOpenSsl();
  const keyPath = resolve(dir, 'test.key');
  const certPath = resolve(dir, 'test.crt');
  const san = 'subjectAltName=DNS:eaagp.test,DNS:embed.eaagp.test,DNS:oa.eaagp.test,DNS:evil.eaagp.test,IP:127.0.0.1';
  const result = spawnSync(
    opensslBin,
    [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
      '-keyout', keyPath, '-out', certPath,
      '-days', '1',
      '-subj', '/CN=embed.eaagp.test',
      '-addext', san,
    ],
    { encoding: 'utf8', windowsHide: true },
  );
  if (result.status !== 0) {
    throw new Error(`Failed to generate ephemeral TLS cert: ${result.stderr}`);
  }
  return {
    key: readFileSync(keyPath),
    cert: readFileSync(certPath),
  };
}

function listenHttpsServer(server) {
  return new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolveListen(addr.port);
    });
  });
}

function closeServer(server) {
  return new Promise((resolveClose) => {
    if (!server) return resolveClose();
    server.close(() => resolveClose());
  });
}

async function waitForUrl(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {}
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

/** 构造已授权 OA/MES/BI 宿主页面（严格镜像 packages/embed-sdk 的安全不变量） */
function buildAuthorizedHostHtml({ embedOrigin, consoleOrigin, tenantId, ticket }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>OA Authorized Host Portal</title>
</head>
<body>
  <h1>OA Portal (Authorized Dual-Origin Host)</h1>
  <div id="embed-slot"></div>
  <script>
  (function () {
    var PROTOCOL = 'eaagp.embed.msg/v1';
    var SANDBOX = 'allow-scripts allow-same-origin';
    var EMBED_ORIGIN = ${JSON.stringify(embedOrigin)};
    var CONSOLE_ORIGIN = ${JSON.stringify(consoleOrigin)};
    var TENANT_ID = ${JSON.stringify(tenantId)};
    var TICKET = ${JSON.stringify(ticket)};

    function genNonce() {
      var bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      var bin = '';
      for (var i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
      return btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/g, '');
    }

    function validateInternalTargetUrl(targetUrl, expectedConsoleOrigin) {
      if (typeof targetUrl !== 'string' || !targetUrl.trim()) return { valid: false, reason: 'TARGET_URL_EMPTY' };
      var raw = targetUrl.trim();
      if (/[\\u0000-\\u001f\\u007f\\\\]/.test(raw) || /%(?:2f|5c|0d|0a|00|25)/i.test(raw)) {
        return { valid: false, reason: 'TARGET_URL_FORBIDDEN_CHARS' };
      }
      var parsed;
      try { parsed = new URL(raw); } catch (e) { return { valid: false, reason: 'TARGET_URL_INVALID' }; }
      if (parsed.protocol !== 'https:') return { valid: false, reason: 'TARGET_URL_PROTOCOL_FORBIDDEN' };
      if (parsed.origin !== expectedConsoleOrigin) return { valid: false, reason: 'TARGET_URL_ORIGIN_MISMATCH' };
      if (parsed.pathname.indexOf('..') >= 0 || parsed.pathname.indexOf('//') >= 0) {
        return { valid: false, reason: 'TARGET_URL_PATH_TRAVERSAL' };
      }
      var allowed = parsed.pathname === '/pad'
        || parsed.pathname.indexOf('/pad/') === 0
        || (parsed.pathname.indexOf('/approve/') === 0 && parsed.pathname.length > '/approve/'.length);
      if (!allowed) return { valid: false, reason: 'TARGET_URL_PATH_NOT_ALLOWED' };
      return { valid: true, href: parsed.href };
    }

    var state = {
      hostOrigin: window.location.origin,
      embedOrigin: EMBED_ORIGIN,
      consoleOrigin: CONSOLE_ORIGIN,
      channelNonce: genNonce(),
      targetOriginsUsed: [],
      readyReceived: false,
      readyPayload: null,
      resizeHeight: null,
      states: [],
      openedLinks: [],
      blockedLinks: [],
      lastInboundSeq: 0,
      outboundSeq: 0,
      iframeSandbox: null,
      iframeReferrerPolicy: null,
      killSwitchActive: false
    };

    var container = document.getElementById('embed-slot');
    var iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', SANDBOX);
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.style.width = '100%';
    iframe.style.border = '0';
    iframe.src = EMBED_ORIGIN + '/embed/v1/t/' + encodeURIComponent(TENANT_ID) + '/kitting-summary';
    state.iframeSandbox = iframe.getAttribute('sandbox');
    state.iframeReferrerPolicy = iframe.getAttribute('referrerpolicy');

    function postToIframe(msg) {
      if (!iframe || !iframe.contentWindow) return;
      state.targetOriginsUsed.push(EMBED_ORIGIN);
      iframe.contentWindow.postMessage(msg, EMBED_ORIGIN);
    }

    function sendInit() {
      state.outboundSeq += 1;
      postToIframe({
        protocol: PROTOCOL,
        channelNonce: state.channelNonce,
        seq: state.outboundSeq,
        type: 'host:init',
        payload: {
          hostOrigin: window.location.origin,
          tenantId: TENANT_ID,
          widgetId: 'kitting-summary',
          ticket: TICKET,
          locale: 'zh-CN'
        }
      });
    }

    function onMessage(event) {
      if (event.origin !== EMBED_ORIGIN) return;
      if (event.source !== iframe.contentWindow) return;
      var msg = event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.protocol !== PROTOCOL) return;
      if (msg.channelNonce !== state.channelNonce) return;
      if (typeof msg.seq !== 'number' || msg.seq <= state.lastInboundSeq) return;
      state.lastInboundSeq = msg.seq;

      if (msg.type === 'embed:ready') {
        state.readyReceived = true;
        state.readyPayload = msg.payload;
        return;
      }
      if (msg.type === 'embed:resize') {
        state.resizeHeight = Math.round(msg.payload.heightPx);
        iframe.style.height = state.resizeHeight + 'px';
        return;
      }
      if (msg.type === 'embed:state') {
        state.states.push(msg.payload.status);
        return;
      }
      if (msg.type === 'embed:open_internal_link') {
        var checked = validateInternalTargetUrl(msg.payload.targetUrl, CONSOLE_ORIGIN);
        if (!checked.valid) {
          state.blockedLinks.push({ url: msg.payload.targetUrl, reason: checked.reason });
          return;
        }
        state.openedLinks.push({ url: checked.href, target: '_blank', features: 'noopener,noreferrer' });
      }
    }

    iframe.addEventListener('load', sendInit);
    window.addEventListener('message', onMessage);
    container.appendChild(iframe);

    window.__PRB_HOST__ = {
      state: state,
      updateContext: function (ctx) {
        state.outboundSeq += 1;
        postToIframe({
          protocol: PROTOCOL,
          channelNonce: state.channelNonce,
          seq: state.outboundSeq,
          type: 'host:context.update',
          payload: ctx
        });
      },
      checkDomIsolation: function () {
        try {
          var doc = iframe.contentWindow.document;
          return { isolated: false, title: doc && doc.title };
        } catch (err) {
          return { isolated: true, errorName: err.name || 'Error', message: String(err.message || err) };
        }
      },
      exchangeAndFetchWidget: async function () {
        var exRes = await fetch(EMBED_ORIGIN + '/api/v1/embed/session/exchange', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ticket: TICKET })
        });
        var exBody = await exRes.json().catch(function () { return null; });
        var wRes = await fetch(EMBED_ORIGIN + '/api/v1/embed/v1/widgets/kitting-summary?workOrderNo=WO-MOCK-KITTED-001', {
          method: 'GET',
          credentials: 'include'
        });
        var wBody = await wRes.json().catch(function () { return null; });
        var tRes = await fetch(EMBED_ORIGIN + '/api/v1/embed/v1/widgets/task-result-card?taskRunId=run-prb-ui-1', {
          method: 'GET',
          credentials: 'include'
        });
        var tBody = await tRes.json().catch(function () { return null; });
        return {
          exchangeStatus: exRes.status,
          exchangeBody: exBody,
          widgetStatus: wRes.status,
          widgetBody: wBody,
          taskCardStatus: tRes.status,
          taskCardBody: tBody,
          hostDocumentCookie: document.cookie
        };
      },
      activateKillSwitch: function () {
        state.killSwitchActive = true;
        iframe.removeEventListener('load', sendInit);
        window.removeEventListener('message', onMessage);
        iframe.remove();
        container.textContent = '';
        var box = document.createElement('div');
        box.setAttribute('data-eaagp-embed-state', 'disabled');
        box.textContent = 'EAAGP Embed disabled by Kill-Switch';
        container.appendChild(box);
        return {
          iframeCount: container.querySelectorAll('iframe').length,
          placeholderState: box.getAttribute('data-eaagp-embed-state')
        };
      }
    };
  })();
  </script>
</body>
</html>`;
}

/** 构造未授权第三方宿主页面（验证真实 Chrome CSP frame-ancestors 与 CORS/403 拒绝） */
function buildEvilHostHtml({ embedOrigin, tenantId }) {
  return `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>Unauthorized Evil Host</title></head>
<body>
  <h1>Evil Host</h1>
  <div id="evil-slot"></div>
  <script>
  (function () {
    var EMBED_ORIGIN = ${JSON.stringify(embedOrigin)};
    var TENANT_ID = ${JSON.stringify(tenantId)};
    var state = {
      origin: window.location.origin,
      readyReceived: false,
      messagesReceived: 0,
      fetchBlocked: false,
      fetchError: null
    };
    var iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin');
    iframe.src = EMBED_ORIGIN + '/embed/v1/t/' + encodeURIComponent(TENANT_ID) + '/kitting-summary';
    window.addEventListener('message', function (ev) {
      if (ev.origin === EMBED_ORIGIN) {
        state.messagesReceived += 1;
        if (ev.data && ev.data.type === 'embed:ready') state.readyReceived = true;
      }
    });
    iframe.addEventListener('load', function () {
      try {
        iframe.contentWindow.postMessage({
          protocol: 'eaagp.embed.msg/v1',
          channelNonce: 'evil_nonce_1234567890123456',
          seq: 1,
          type: 'host:init',
          payload: { hostOrigin: window.location.origin, tenantId: TENANT_ID, widgetId: 'kitting-summary' }
        }, EMBED_ORIGIN);
      } catch (e) {}
    });
    document.getElementById('evil-slot').appendChild(iframe);
    window.__EVIL_HOST__ = {
      state: state,
      attemptUnauthorizedFetch: async function () {
        try {
          var res = await fetch(EMBED_ORIGIN + '/api/v1/embed/v1/widgets/kitting-summary?workOrderNo=WO-MOCK-KITTED-001', {
            method: 'GET',
            credentials: 'include'
          });
          return { blocked: !res.ok, status: res.status };
        } catch (err) {
          state.fetchBlocked = true;
          state.fetchError = String(err && err.message || err);
          return { blocked: true, error: state.fetchError };
        }
      }
    };
  })();
  </script>
</body>
</html>`;
}

async function httpsRawRequest(url, headers = {}) {
  return new Promise((resolveReq, rejectReq) => {
    const parsed = new URL(url);
    const req = https.request(
      {
        hostname: '127.0.0.1',
        port: Number(parsed.port),
        path: parsed.pathname + parsed.search,
        method: 'GET',
        headers: { host: parsed.host, ...headers },
        rejectUnauthorized: false,
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk.toString('utf8'); });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(body); } catch {}
          resolveReq({ status: res.statusCode, headers: res.headers, body, json });
        });
      },
    );
    req.on('error', rejectReq);
    req.end();
  });
}

const checks = [];
const check = (id, name, passed, details = undefined) => {
  const ok = Boolean(passed);
  checks.push({ id, name, passed: ok, ...(details !== undefined ? { details } : {}) });
  console.log(`${ok ? 'PASS' : 'FAIL'} [${id}] ${name}`);
  return ok;
};

let epg;
let pool;
let govApp;
let consoleServer;
let hostServer;
let evilServer;
let chrome;
let ws;

const ENV_KEYS = [
  'JWT_SECRET',
  'AUTH_DISABLED',
  'EMBED_ENABLED',
  'EMBED_KILL_SWITCH',
  'EMBED_PUBLIC_ORIGIN',
  'CONSOLE_PUBLIC_ORIGIN',
  'EMBED_TENANT_ORIGINS_JSON',
  'AUTH_COOKIE_SECURE',
  'ERP_ADAPTER_MODE',
  'QMS_DB_MODE',
];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));

try {
  await mkdir(outputDir, { recursive: true });
  const tlsCreds = generateTestCerts(certWorkDir);
  const jwtSecret = 'prb-phase2-dual-origin-ui-secret-at-least-32-chars';

  // 1) Isolated DB (reuse PRB_UI_DATABASE_URL from test-ui-runtime if provided, else spin up ephemeral EmbeddedPostgres)
  if (process.env.PRB_UI_DATABASE_URL) {
    pool = new Pool({ connectionString: process.env.PRB_UI_DATABASE_URL });
  } else {
    const pgPort = await freePort();
    epg = new EmbeddedPostgres({ databaseDir: pgDataDir, user: 'mfg', password: 'mfg', port: pgPort, persistent: false });
    await epg.initialise();
    await epg.start();
    await epg.createDatabase('prb_dual_ui_test');
    pool = epg.track(new Pool({ host: '127.0.0.1', port: epg.options.port, user: 'mfg', password: 'mfg', database: 'prb_dual_ui_test' }));
    const client = await pool.connect();
    try {
      const dbDir = fileURLToPath(new URL('../db/', import.meta.url));
      for (const file of migrations) {
        await ensureEaagpAppRole(client, file);
        const sql = readFileSync(`${dbDir}${file}`, 'utf8').replace(/--[^\n]*/g, '');
        for (const stmt of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
          await client.query(stmt);
        }
      }
    } finally {
      client.release();
    }
  }

  // Seed deterministic offline test entities (tenant-a, prb-ui-user, policies, task_run)
  await pool.query("INSERT INTO tenants (id, code, name, status) VALUES ('tenant-a','ta','Tenant A','active'),('tenant-b','tb','Tenant B','active') ON CONFLICT (id) DO NOTHING");
  await pool.query("INSERT INTO users (id, name, status) VALUES ('prb-ui-user','PR-B UI User','active') ON CONFLICT (id) DO NOTHING");
  await pool.query("INSERT INTO user_tenants (user_id, tenant_id, is_default) VALUES ('prb-ui-user','tenant-a',true) ON CONFLICT DO NOTHING");
  await pool.query("INSERT INTO role_assignment (user_id, role, tenant_id) VALUES ('prb-ui-user','embed.widget.read','tenant-a') ON CONFLICT DO NOTHING");
  await pool.query(
    `INSERT INTO policy (subject, resource, action, data_scope, effect) VALUES
      ('embed.widget.read', 'erp-tool:erp.query_work_order', 'erp.tool.invoke', 'tenant-a', 'allow'),
      ('embed.widget.read', 'erp-tool:erp.query_work_order_materials', 'erp.tool.invoke', 'tenant-a', 'allow'),
      ('embed.widget.read', 'erp-tool:erp.query_inventory_availability', 'erp.tool.invoke', 'tenant-a', 'allow'),
      ('embed.widget.read', 'erp-tool:eaagp.check_kitting', 'erp.tool.invoke', 'tenant-a', 'allow'),
      ('embed.widget.read', 'qms-tool:qms.search_quality_records', 'qms.tool.invoke', 'tenant-a', 'allow')`,
  );
  await pool.query("INSERT INTO node (id, name, tenant_id, status) VALUES ('node-prb-ui','Node PRB UI','tenant-a','online') ON CONFLICT (id) DO NOTHING");
  await pool.query("INSERT INTO runtime_instance (id, node_id, status) VALUES ('ri-prb-ui','node-prb-ui','ready') ON CONFLICT (id) DO NOTHING");
  await pool.query("INSERT INTO task_run (id, runtime_instance_id, status) VALUES ('run-prb-ui-1','ri-prb-ui','completed') ON CONFLICT (id) DO NOTHING");

  // 2) Start Console HTTPS origin (eaagp.test)
  const consoleToken = issueToken('prb-ui-user', { env: { JWT_SECRET: jwtSecret }, claims: { authMethod: 'wecom-sso' } });
  consoleServer = https.createServer(tlsCreds, (req, res) => {
    const path = (req.url || '/').split('?')[0];
    if (path === '/set-console-cookie') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'set-cookie': `mfg_token=${consoleToken}; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600; Secure`,
      });
      res.end('<!doctype html><html><body><div id="console-cookie-set">OK</div></body></html>');
      return;
    }
    if (path === '/echo-cookies') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ cookieHeader: req.headers.cookie || '' }));
      return;
    }
    if (path.startsWith('/approve/')) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body><h1>Mode A Approval Landing</h1><code>${path}</code></body></html>`);
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('eaagp-console');
  });
  const consolePort = await listenHttpsServer(consoleServer);
  const consoleOrigin = `https://eaagp.test:${consolePort}`;

  // 3) Start Authorized Host Portal & Evil Host Portal (ports needed before configuring Governance allowlist)
  let embedOrigin = '';
  let oneTimeTicket = randomBytes(32).toString('base64url');
  hostServer = https.createServer(tlsCreds, (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(buildAuthorizedHostHtml({ embedOrigin, consoleOrigin, tenantId: 'tenant-a', ticket: oneTimeTicket }));
  });
  const hostPort = await listenHttpsServer(hostServer);
  const hostOrigin = `https://oa.eaagp.test:${hostPort}`;

  evilServer = https.createServer(tlsCreds, (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(buildEvilHostHtml({ embedOrigin, tenantId: 'tenant-a' }));
  });
  const evilPort = await listenHttpsServer(evilServer);
  const evilOrigin = `https://evil.eaagp.test:${evilPort}`;

  // 4) Start REAL HTTPS Fastify Governance app on independent subdomain embed.eaagp.test
  const embedPort = await freePort();
  embedOrigin = `https://embed.eaagp.test:${embedPort}`;

  Object.assign(process.env, {
    JWT_SECRET: jwtSecret,
    AUTH_DISABLED: 'false',
    EMBED_ENABLED: 'true',
    EMBED_KILL_SWITCH: 'false',
    EMBED_PUBLIC_ORIGIN: embedOrigin,
    CONSOLE_PUBLIC_ORIGIN: consoleOrigin,
    EMBED_TENANT_ORIGINS_JSON: JSON.stringify({
      'tenant-a': [hostOrigin],
    }),
    AUTH_COOKIE_SECURE: 'true',
    ERP_ADAPTER_MODE: 'mock',
    QMS_DB_MODE: 'mock',
  });

  // Insert one-time E-1 ticket for real browser exchange
  await pool.query(
    `INSERT INTO embed_exchange_ticket (ticket_hash, tenant_id, user_id, host_origin, issued_by_service, expires_at)
     VALUES ($1,'tenant-a','prb-ui-user',$2,'portal-oa-a', now() + interval '5 minutes')`,
    [sha256Hex(oneTimeTicket), hostOrigin],
  );

  // Track cookies received on embed.eaagp.test to prove mfg_token NEVER leaks from eaagp.test!
  const cookiesObservedOnEmbed = [];
  const fastifyInstance = Fastify({ logger: false, https: tlsCreds });
  fastifyInstance.addHook('onRequest', async (req) => {
    cookiesObservedOnEmbed.push({ url: req.url, cookie: String(req.headers.cookie ?? '') });
  });
  govApp = buildGovernanceApp(pool, fastifyInstance);
  await govApp.listen({ host: '127.0.0.1', port: embedPort });

  // 5) Launch real headless Chrome with deterministic offline host mapping
  const chromePath = findChrome();
  const debugPort = await freePort();
  const hostRules = 'MAP oa.eaagp.test 127.0.0.1, MAP embed.eaagp.test 127.0.0.1, MAP eaagp.test 127.0.0.1, MAP evil.eaagp.test 127.0.0.1';
  chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--no-proxy-server',
      '--ignore-certificate-errors',
      `--host-resolver-rules=${hostRules}`,
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${chromeProfile}`,
      '--window-size=1280,900',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  const debugUrl = `http://127.0.0.1:${debugPort}`;
  await waitForUrl(`${debugUrl}/json/version`);
  let page;
  for (let i = 0; i < 30; i += 1) {
    const pages = await (await fetch(`${debugUrl}/json/list`)).json();
    page = pages.find((p) => p.type === 'page');
    if (page) break;
    await sleep(200);
  }
  if (!page) throw new Error('No Chrome page target found');

  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let seq = 0;
  const pending = new Map();
  const executionContexts = new Map();
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve: res, reject: rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message));
      else res(msg.result);
      return;
    }
    if (msg.method === 'Runtime.executionContextCreated') {
      const ctx = msg.params.context;
      executionContexts.set(ctx.id, ctx);
    } else if (msg.method === 'Runtime.executionContextDestroyed') {
      executionContexts.delete(msg.params.executionContextId);
    } else if (msg.method === 'Runtime.executionContextsCleared') {
      executionContexts.clear();
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { resolve: res, reject: rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression, contextId = undefined) => {
    const result = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      ...(contextId !== undefined ? { contextId } : {}),
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    }
    return result.result.value;
  };
  const navigateAndWait = async (url) => {
    executionContexts.clear();
    await send('Page.navigate', { url });
    for (let i = 0; i < 60; i += 1) {
      const ready = await evaluate('document.readyState === "complete"').catch(() => false);
      if (ready) break;
      await sleep(150);
    }
    await sleep(300);
  };

  await send('Page.enable');
  await send('Runtime.enable');

  // --- Step A: Set host-only console cookie (mfg_token) on https://eaagp.test ---
  await navigateAndWait(`${consoleOrigin}/set-console-cookie`);
  const consoleDocCookie = await evaluate('document.cookie');
  check(
    'UI-B-07',
    'Console mfg_token is HttpOnly (invisible to document.cookie on eaagp.test)',
    !consoleDocCookie.includes('mfg_token'),
  );

  // --- Step B: UI-B-05 Authorized Dual-Origin Handshake on https://oa.eaagp.test ---
  await navigateAndWait(`${hostOrigin}/`);
  let hostState = null;
  for (let i = 0; i < 40; i += 1) {
    hostState = await evaluate('window.__PRB_HOST__ && window.__PRB_HOST__.state');
    if (hostState?.readyReceived && hostState?.resizeHeight === 240 && hostState?.states?.includes('ready')) break;
    await sleep(150);
  }
  check(
    'UI-B-05',
    'Authorized dual-origin iframe completes host:init -> embed:ready/resize/state handshake',
    Boolean(hostState?.readyReceived && hostState?.resizeHeight === 240 && hostState?.states?.includes('ready')),
    { hostOrigin, embedOrigin, resizeHeight: hostState?.resizeHeight, states: hostState?.states },
  );
  check(
    'UI-B-05',
    'Iframe enforces minimal sandbox without allow-forms/allow-top-navigation and no-referrer',
    hostState?.iframeSandbox === 'allow-scripts allow-same-origin' && hostState?.iframeReferrerPolicy === 'no-referrer',
  );
  check(
    'UI-B-05',
    'postMessage uses CSPRNG channelNonce and exact embedOrigin targetOrigin (never *)',
    /^[A-Za-z0-9_-]{22,64}$/.test(String(hostState?.channelNonce ?? ''))
      && Array.isArray(hostState?.targetOriginsUsed)
      && hostState.targetOriginsUsed.length > 0
      && hostState.targetOriginsUsed.every((o) => o === embedOrigin && o !== '*'),
  );

  // Send context update from host -> cross-origin iframe and verify iframe execution context received it
  await evaluate('window.__PRB_HOST__.updateContext({ workOrderNo: "WO-MOCK-KITTED-001" })');
  await sleep(300);

  // Locate the real cross-origin iframe execution context (origin === embedOrigin)
  let iframeCtx = [...executionContexts.values()].find((c) => c.origin === embedOrigin);
  if (!iframeCtx) {
    const frameTree = await send('Page.getFrameTree');
    const childFrame = frameTree.frameTree.childFrames?.[0]?.frame;
    if (childFrame) {
      const world = await send('Page.createIsolatedWorld', { frameId: childFrame.id, worldName: 'prb-inspect' });
      iframeCtx = { id: world.executionContextId, origin: embedOrigin };
    }
  }
  const iframeRenderedText = iframeCtx
    ? await evaluate('document.body.innerText', iframeCtx.id)
    : '';
  check(
    'UI-B-05',
    'Cross-origin iframe receives host:context.update with WO-MOCK-KITTED-001',
    iframeRenderedText.includes('READY:tenant-a:kitting-summary') && iframeRenderedText.includes('WO-MOCK-KITTED-001'),
  );

  // --- Step C: UI-B-06 Real Browser embed:open_internal_link Whitelist & Blocking ---
  if (iframeCtx) {
    await evaluate('document.querySelector("[data-testid=embed-open-valid-link]").click()', iframeCtx.id);
    await evaluate('document.querySelector("[data-testid=embed-open-evil-link]").click()', iframeCtx.id);
    await evaluate('document.querySelector("[data-testid=embed-open-external-link]").click()', iframeCtx.id);
    await sleep(300);
  }
  const linkState = await evaluate('({ opened: window.__PRB_HOST__.state.openedLinks, blocked: window.__PRB_HOST__.state.blockedLinks })');
  check(
    'UI-B-06',
    'Valid internal console link (/approve/apr.ui-b-06) opens with noopener,noreferrer',
    linkState?.opened?.length === 1
      && linkState.opened[0].url === `${consoleOrigin}/approve/apr.ui-b-06`
      && linkState.opened[0].features === 'noopener,noreferrer',
    linkState?.opened,
  );
  check(
    'UI-B-06',
    'Malicious javascript: and external evil links are blocked by host SDK whitelist',
    linkState?.blocked?.length === 2
      && linkState.blocked.some((b) => b.reason === 'TARGET_URL_PROTOCOL_FORBIDDEN')
      && linkState.blocked.some((b) => b.reason === 'TARGET_URL_ORIGIN_MISMATCH'),
    linkState?.blocked,
  );

  // --- Step D: UI-B-07 Cross-Origin DOM & Cookie Isolation + Widget GET Origin Hardening ---
  const domIso = await evaluate('window.__PRB_HOST__.checkDomIsolation()');
  check(
    'UI-B-07',
    'Host portal cannot access cross-origin iframe DOM (real browser SecurityError)',
    domIso?.isolated === true && /SecurityError/i.test(String(domIso?.errorName ?? '')),
    domIso,
  );

  const apiResult = await evaluate('window.__PRB_HOST__.exchangeAndFetchWidget()');
  check(
    'UI-B-07',
    'Authorized dual-origin ticket exchange (200) and Widget GET kitting-summary + task-result-card (200) succeed via CHIPS mfg_embed_ro cookie',
    apiResult?.exchangeStatus === 200
      && apiResult?.widgetStatus === 200
      && apiResult?.widgetBody?.kitting?.kitted === true
      && apiResult?.widgetBody?.auditTrace?.toolDecisions?.length === 4
      && apiResult?.taskCardStatus === 200
      && apiResult?.taskCardBody?.taskRun?.taskRunId === 'run-prb-ui-1',
    {
      exchangeStatus: apiResult?.exchangeStatus,
      widgetStatus: apiResult?.widgetStatus,
      kitted: apiResult?.widgetBody?.kitting?.kitted,
      taskCardStatus: apiResult?.taskCardStatus,
    },
  );

  const iframeDocCookie = iframeCtx ? await evaluate('document.cookie', iframeCtx.id) : '';
  check(
    'UI-B-07',
    'HttpOnly cookies (mfg_token & mfg_embed_ro) are invisible to document.cookie in both host and iframe',
    !String(apiResult?.hostDocumentCookie ?? '').includes('mfg_token')
      && !String(apiResult?.hostDocumentCookie ?? '').includes('mfg_embed_ro')
      && !String(iframeDocCookie).includes('mfg_token')
      && !String(iframeDocCookie).includes('mfg_embed_ro'),
  );
  check(
    'UI-B-07',
    'Console host-only mfg_token NEVER leaks to independent embed.eaagp.test subdomain',
    cookiesObservedOnEmbed.length > 0 && cookiesObservedOnEmbed.every((entry) => !entry.cookie.includes('mfg_token=')),
  );

  // Verify Widget GET Origin hardening directly against real HTTPS Governance server
  const embedCookieHeader = cookiesObservedOnEmbed.find((c) => c.cookie.includes('mfg_embed_ro='))?.cookie ?? '';
  const noOriginWidget = await httpsRawRequest(`${embedOrigin}/api/v1/embed/v1/widgets/kitting-summary?workOrderNo=WO-MOCK-KITTED-001`, {
    cookie: embedCookieHeader,
  });
  const nullOriginWidget = await httpsRawRequest(`${embedOrigin}/api/v1/embed/v1/widgets/kitting-summary?workOrderNo=WO-MOCK-KITTED-001`, {
    cookie: embedCookieHeader,
    origin: 'null',
  });
  const evilOriginWidget = await httpsRawRequest(`${embedOrigin}/api/v1/embed/v1/widgets/kitting-summary?workOrderNo=WO-MOCK-KITTED-001`, {
    cookie: embedCookieHeader,
    origin: evilOrigin,
  });
  check(
    'UI-B-07',
    'Widget GET strictly rejects missing Origin, Origin: null, and unauthorized Origin with 403 fail-closed',
    noOriginWidget.status === 403 && noOriginWidget.json?.error?.code === 'EMBED_ORIGIN_REQUIRED'
      && nullOriginWidget.status === 403 && nullOriginWidget.json?.error?.code === 'EMBED_ORIGIN_REQUIRED'
      && evilOriginWidget.status === 403 && evilOriginWidget.json?.error?.code === 'EMBED_ORIGIN_NOT_ALLOWED',
    {
      noOrigin: noOriginWidget.status,
      nullOrigin: nullOriginWidget.status,
      evilOrigin: evilOriginWidget.status,
    },
  );

  // Kill-Switch verification on authorized host
  const ksResult = await evaluate('window.__PRB_HOST__.activateKillSwitch()');
  check(
    'UI-B-05',
    'WebSDK Kill-Switch immediately removes iframe and renders safe disabled placeholder',
    ksResult?.iframeCount === 0 && ksResult?.placeholderState === 'disabled',
  );

  // Verify embed cookie does NOT leak back to console origin eaagp.test
  await navigateAndWait(`${consoleOrigin}/echo-cookies`);
  const echoText = await evaluate('document.body.innerText');
  let echoJson = {};
  try { echoJson = JSON.parse(echoText); } catch {}
  check(
    'UI-B-07',
    'Embed mfg_embed_ro cookie NEVER leaks back to console domain eaagp.test (while console keeps mfg_token)',
    String(echoJson.cookieHeader ?? '').includes('mfg_token=')
      && !String(echoJson.cookieHeader ?? '').includes('mfg_embed_ro='),
  );

  // --- Step E: UI-B-05 Unauthorized Evil Host Blocked by CSP frame-ancestors & 403 ---
  await navigateAndWait(`${evilOrigin}/`);
  await sleep(800);
  const evilState = await evaluate('window.__EVIL_HOST__ && window.__EVIL_HOST__.state');
  const evilFetchRes = await evaluate('window.__EVIL_HOST__.attemptUnauthorizedFetch()');
  check(
    'UI-B-05',
    'Unauthorized host (evil.eaagp.test) is blocked by real Chrome CSP frame-ancestors and cross-origin fetch fails closed',
    evilState?.readyReceived === false && evilState?.messagesReceived === 0 && evilFetchRes?.blocked === true,
    { evilState, evilFetchRes },
  );

  const failed = checks.filter((c) => !c.passed);
  const summary = {
    suite: 'prb-phase2-dual-origin-browser',
    offline: true,
    origins: { consoleOrigin, embedOrigin, hostOrigin, evilOrigin },
    passed: checks.length - failed.length,
    failed: failed.length,
    total: checks.length,
    checks,
  };
  await writeFile(resolve(outputDir, 'validation-result.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed, total: summary.total }, null, 2));
  if (failed.length > 0) {
    throw new Error(`PR-B dual-origin browser validation failed: ${failed.length} failed checks`);
  }
} finally {
  if (ws) ws.close();
  stopProcess(chrome);
  await govApp?.close().catch(() => {});
  await closeServer(consoleServer);
  await closeServer(hostServer);
  await closeServer(evilServer);
  await pool?.end().catch(() => {});
  if (epg) await epg.stop().catch(() => {});
  rmSync(certWorkDir, { recursive: true, force: true });
  await rm(chromeProfile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  if (!process.env.PRB_UI_DATABASE_URL) {
    await rm(pgDataDir, { recursive: true, force: true }).catch(() => {});
  }
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
}
