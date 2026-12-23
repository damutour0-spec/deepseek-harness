// UI-A human browser E2E against the local lab. The cookie is a synthetic HMAC
// token for the seeded admin, checked by the real auth, membership, and PDP path.
// It is not a WeCom SSO login. AUTH_DISABLED is not used.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath, labTmp, redact, repoRoot } from '../../P11-UI-SMOKE/lab/lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const evidenceRoot = resolve(here, '..');
const state = JSON.parse(readFileSync(resolve(labTmp, 'state.json'), 'utf8'));
const ids = state.ids;
const shotDir = resolve(evidenceRoot, 'screenshots');
const runDir = resolve(evidenceRoot, 'runs');
mkdirSync(shotDir, { recursive: true });
mkdirSync(runDir, { recursive: true });
const stamp = '20261223-lab';
const results = [];
const network = [];
const pageLogs = [];
const vitePort = process.env.P11_VITE_PORT || '5174';
const cdpPort = process.env.P11_CDP_PORT || '9344';
const origin = `http://127.0.0.1:${vitePort}`;

function record(id, outcome, note) {
  results.push({ id, outcome, note });
  console.log(`${outcome} ${id} ${note}`);
}

function sleep(ms) {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms));
}

async function waitForHttp(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const response = await fetch(url);
      if (response.ok || response.status < 500) return;
    } catch {
      // still starting
    }
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${url}`);
    await sleep(300);
  }
}

function startVite() {
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', vitePort, '--strictPort'], {
    cwd: resolve(repoRoot, 'console'),
    env: { ...process.env, GOVERNANCE_API_URL: state.proxyUrl, AUTH_DISABLED: 'false' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = [];
  child.stdout.on('data', (chunk) => log.push(chunk.toString()));
  child.stderr.on('data', (chunk) => log.push(chunk.toString()));
  child.log = () => log.join('').slice(-4000);
  return child;
}

function connectCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let next = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const waiter = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
      else waiter.resolve(message.result);
      return;
    }
    for (const listener of listeners) listener(message);
  });
  return new Promise((resolveReady, rejectReady) => {
    ws.addEventListener('open', () => resolveReady({
      send(method, params = {}) {
        const id = ++next;
        return new Promise((resolveCall, rejectCall) => {
          pending.set(id, { resolve: resolveCall, reject: rejectCall });
          ws.send(JSON.stringify({ id, method, params }));
        });
      },
      on(listener) { listeners.push(listener); },
      close() { ws.close(); },
    }));
    ws.addEventListener('error', () => rejectReady(new Error('cdp websocket failed')));
  });
}

function writeText(name, text) {
  const clean = String(text).split(state.nonceSentinel).join('[REDACTED_NONCE]');
  writeFileSync(resolve(runDir, name), clean.slice(0, 8000));
  return clean;
}

async function main() {
  if (state.authDisabled !== false || state.notWeComSso !== true) {
    throw new Error('refusing to run against a lab state that is not the synthetic local session');
  }
  const vite = startVite();
  const profile = resolve(labTmp, 'chrome-profile-p11-144');
  rmSync(profile, { recursive: true, force: true });
  mkdirSync(profile, { recursive: true });
  const chrome = spawn(chromePath(), [
    '--headless=new',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--disable-gpu',
    '--window-size=1440,1200',
    'about:blank',
  ], { stdio: 'ignore' });
  try {
    const viteDeadline = Date.now() + 90000;
    for (;;) {
      if (vite.log().includes('Local:')) break;
      if (vite.exitCode !== null || Date.now() > viteDeadline) throw new Error(vite.log() || 'vite did not start');
      await sleep(300);
    }
    await waitForHttp(origin, 20000);
    await waitForHttp(`http://127.0.0.1:${cdpPort}/json/version`, 20000);
    const version = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json();
    const browser = await connectCdp(version.webSocketDebuggerUrl);
    const created = await browser.send('Target.createTarget', { url: 'about:blank' });
    const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const page = targets.find((item) => item.id === created.targetId);
    const cdp = await connectCdp(page.webSocketDebuggerUrl);
    cdp.on((message) => {
      if (message.method === 'Runtime.exceptionThrown') pageLogs.push(JSON.stringify(message.params.exceptionDetails).slice(0, 500));
      if (message.method === 'Network.requestWillBeSent') {
        const request = message.params.request;
        try {
          const url = new URL(request.url);
          if (url.hostname === '127.0.0.1' && (url.pathname.startsWith('/api') || url.pathname.startsWith('/auth'))) {
            network.push(`${request.method} ${url.pathname}${url.search}`);
          }
        } catch {
          // ignore non-url debugger targets
        }
      }
    });
    await cdp.send('Network.enable');
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    async function evaluate(expression) {
      const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluate failed');
      return result.result.value;
    }
    async function waitFor(expression, timeoutMs = 30000) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const value = await evaluate(expression);
        if (value) return value;
        if (Date.now() > deadline) {
          const href = await evaluate('location.href');
          const text = await evaluate('document.body ? document.body.innerText.slice(0, 1200) : ""');
          throw new Error(`timeout at ${href}\nTEXT:${text}\nLOGS:${pageLogs.slice(-6).join('\n')}\nexpr ${expression.slice(0, 180)}`);
        }
        await sleep(400);
      }
    }
    async function shot(name) {
      const image = await cdp.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(resolve(shotDir, `${stamp}-${name}.png`), Buffer.from(image.data, 'base64'));
    }
    async function bodyText() {
      return writeText('last-body.txt', await evaluate('document.body.innerText'));
    }
    async function setControl(selector, value) {
      const ok = await evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        const proto = el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
        const setter = Object.getOwnPropertyDescriptor(proto.prototype, 'value').set;
        setter.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return el.value === ${JSON.stringify(value)};
      })()`);
      if (!ok) throw new Error(`could not set ${selector} to ${value}`);
    }
    async function openAs(token) {
      await cdp.send('Network.setCookie', {
        name: 'mfg_token',
        value: token,
        url: origin,
        httpOnly: true,
        secure: false,
      });
      await cdp.send('Page.navigate', { url: origin });
      await sleep(800);
    }
    async function clickButton(label) {
      const clicked = await evaluate(`(() => {
        const button = [...document.querySelectorAll('button')].find((item) => item.textContent.includes(${JSON.stringify(label)}));
        if (!button) return false;
        button.click();
        return true;
      })()`);
      if (!clicked) throw new Error(`button not found: ${label}`);
    }
    async function clickSession(sessionId) {
      const clicked = await evaluate(`(() => {
        const button = [...document.querySelectorAll('.task-item')].find((item) => item.textContent.includes(${JSON.stringify(sessionId)}));
        if (!button) return false;
        button.click();
        return true;
      })()`);
      if (!clicked) throw new Error(`session row not found: ${sessionId}`);
    }

    await openAs(state.adminToken);
    await waitFor(`document.getElementById('root')?.childElementCount > 0 && (document.body.innerText.includes('运行中心') || document.body.innerText.includes(${JSON.stringify(ids.adminUserId)}))`, 120000);
    await clickButton('运行中心');
    await waitFor(`[...document.querySelectorAll('button')].some((item) => item.textContent.trim() === '交付会话')`);
    await clickButton('交付会话');
    await waitFor(`document.querySelector('[data-current-view="delivery-sessions"]') && document.body.innerText.includes('交付会话')`);
    const navText = await bodyText();
    writeText('e2e-a01-navigate.txt', navText);
    await shot('e2e-a01-navigate');
    const nodeIdentityOnNav = navText.includes('NODE_IDENTITY_REQUIRED');
    record('E2E-A1', navText.includes('交付会话') && !nodeIdentityOnNav ? 'PASS' : 'FAIL', `delivery page visible; NODE_IDENTITY_REQUIRED=${nodeIdentityOnNav}`);

    await waitFor(`[...document.querySelectorAll('select[aria-label="选择 DSHResource"] option')].some((item) => item.value === ${JSON.stringify(ids.resourceMain)})`);
    await setControl('select[aria-label="选择 DSHResource"]', ids.resourceMain);
    await waitFor(`document.body.innerText.includes(${JSON.stringify(ids.sessions.manifestReady)}) && document.body.innerText.includes('待装载 · Manifest 就绪（MANIFEST_READY）')`);
    const pendingText = await bodyText();
    writeText('e2e-a02-list-pending.txt', pendingText);
    await shot('e2e-a02-list-pending');
    const pendingOk = pendingText.includes(ids.sessions.manifestReady)
      && pendingText.includes(ids.tenantA)
      && pendingText.includes('待装载 · Manifest 就绪（MANIFEST_READY）')
      && !pendingText.includes(ids.sessions.tenantB)
      && !pendingText.includes('NODE_IDENTITY_REQUIRED')
      && !pendingText.includes(state.nonceSentinel);
    record('E2E-A2', pendingOk ? 'PASS' : 'FAIL', 'default pending list shows tenant-a MANIFEST_READY and hides tenant-b');

    await clickSession(ids.sessions.manifestReady);
    await waitFor(`document.querySelector('h2') && document.querySelector('h2').textContent.includes(${JSON.stringify(ids.sessions.manifestReady)}) && document.body.innerText.includes('签名 Manifest') && document.body.innerText.includes('已下发（控制台不回显）')`);
    const detailText = await bodyText();
    writeText('e2e-a04-detail-manifest.txt', detailText);
    await shot('e2e-a04-detail-manifest');
    const detailOk = detailText.includes('签名 Manifest')
      && detailText.includes('Grant 只是使用权')
      && detailText.includes('已下发（控制台不回显）')
      && detailText.includes(ids.sessions.manifestReady)
      && !detailText.includes(state.nonceSentinel)
      && !detailText.includes('NODE_IDENTITY_REQUIRED');
    const detailHeading = await evaluate(`document.querySelector('h2') ? document.querySelector('h2').textContent.trim() : ''`);
    record('E2E-A4', detailOk && detailHeading === ids.sessions.manifestReady ? 'PASS' : 'FAIL', `F-03 heading=${detailHeading}`);

    async function filterStatus(status, sessionId, shotName) {
      await setControl('select[aria-label="会话状态筛选"]', status);
      await waitFor(`document.body.innerText.includes(${JSON.stringify(sessionId)})`);
      const text = await bodyText();
      writeText(`${shotName}.txt`, text);
      await shot(shotName);
      return text;
    }
    const readyText = await filterStatus('READY', ids.sessions.ready, 'e2e-a03-ready');
    record('E2E-A3-ready', readyText.includes(ids.sessions.ready) && readyText.includes('READY') && !readyText.includes('NODE_IDENTITY_REQUIRED') ? 'PASS' : 'FAIL', 'status=READY lists F-04');
    const degradedText = await filterStatus('DEGRADED_READY', ids.sessions.degraded, 'e2e-a03-degraded');
    record('E2E-A3-degraded', degradedText.includes(ids.sessions.degraded) && degradedText.includes('DEGRADED_READY') ? 'PASS' : 'FAIL', 'status=DEGRADED_READY lists F-05');
    const failedText = await filterStatus('LOAD_FAILED', ids.sessions.loadFailed, 'e2e-a03-failed');
    await clickSession(ids.sessions.loadFailed);
    await waitFor(`document.querySelector('h2') && document.querySelector('h2').textContent.includes(${JSON.stringify(ids.sessions.loadFailed)})`);
    const failedDetail = await bodyText();
    writeText('e2e-a05-load-failed.txt', failedDetail);
    await shot('e2e-a05-load-failed');
    record('E2E-A3-failed', failedText.includes(ids.sessions.loadFailed) && failedText.includes('LOAD_FAILED') ? 'PASS' : 'FAIL', 'status=LOAD_FAILED lists F-06');
    record('E2E-A5', failedDetail.includes('LOAD_FAILED') && failedDetail.includes('未记录') && !failedDetail.includes('已装载（READY）') ? 'PASS' : 'FAIL', 'LOAD_FAILED detail does not invent a Ready state');

    await setControl('select[aria-label="会话状态筛选"]', '');
    await setControl('select[aria-label="选择 DSHResource"]', ids.resourceEmpty);
    await waitFor(`document.body.innerText.includes('该资源暂无匹配会话')`);
    const emptyText = await bodyText();
    writeText('e2e-a06-empty.txt', emptyText);
    await shot('e2e-a06-empty');
    record('E2E-A6-empty', emptyText.includes('该资源暂无匹配会话') ? 'PASS' : 'FAIL', 'empty resource shows the empty state');

    await setControl('select[aria-label="选择 DSHResource"]', ids.resourceMain);
    await waitFor(`document.body.innerText.includes(${JSON.stringify(ids.sessions.manifestReady)})`);
    await setControl('input[aria-label="租户"]', ids.tenantB);
    await waitFor(`document.body.innerText.includes('403') || document.body.innerText.includes('AUTHZ_DENIED')`);
    const deniedText = await bodyText();
    writeText('e2e-a06-403.txt', deniedText);
    await shot('e2e-a06-403');
    record('E2E-A6-403', deniedText.includes('403') && deniedText.includes('AUTHZ_DENIED') && !deniedText.includes('NODE_IDENTITY_REQUIRED') && !deniedText.includes(ids.sessions.tenantB) ? 'PASS' : 'FAIL', 'cross-tenant tenant field is rejected');

    const writes = network.filter((line) => !line.startsWith('GET '));
    writeFileSync(resolve(runDir, 'e2e-a07-network.txt'), `${network.join('\n')}\n`);
    record('E2E-A7', writes.length === 0 && network.some((line) => line.startsWith('GET /api/v1/market/sessions')) && network.some((line) => line.includes('/manifest')) ? 'PASS' : 'FAIL', `non-GET=${writes.length}; api lines=${network.length}`);
    record('E2E-A-404-ui', 'NOT RUN', 'the delivery page has no arbitrary session URL; cross-tenant manifest 404 is recorded by the API script');

    writeFileSync(resolve(runDir, 'human-browser-results.json'), `${JSON.stringify(redact({
      label: 'local-lab',
      syntheticHumanSession: true,
      notWeComSso: true,
      notProduction: true,
      authDisabled: false,
      origin,
      results,
    }), null, 2)}\n`);
    if (results.some((item) => item.outcome === 'FAIL')) process.exitCode = 1;
  } finally {
    if (chrome.exitCode === null) chrome.kill();
    if (vite.exitCode === null) vite.kill();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
