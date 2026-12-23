// UI-B human admin browser E2E against the local lab. The cookie is a synthetic
// HMAC token for the seeded admin, checked by the real auth, membership, and PDP
// path. It is not a WeCom SSO login. AUTH_DISABLED is not used.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromePath, evidenceRoot, labTmp, redact, repoRoot } from './lib.mjs';

const state = JSON.parse(readFileSync(resolve(labTmp, 'state.json'), 'utf8'));
const ids = state.ids;
const shotDir = resolve(evidenceRoot, 'screenshots');
const runDir = resolve(evidenceRoot, 'runs');
mkdirSync(shotDir, { recursive: true });
mkdirSync(runDir, { recursive: true });
const stamp = '20261223-lab';
const results = [];
const network = [];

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
      // vite is still starting
    }
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${url}`);
    await sleep(300);
  }
}

function startVite() {
  const child = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5173', '--strictPort'], {
    cwd: resolve(repoRoot, 'console'),
    env: { ...process.env, GOVERNANCE_API_URL: state.proxyUrl },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = [];
  child.stdout.on('data', (chunk) => log.push(chunk.toString()));
  child.stderr.on('data', (chunk) => log.push(chunk.toString()));
  child.log = () => log.join('').slice(-2000);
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

async function main() {
  let vite = null;
  let startedVite = false;
  try {
    await fetch('http://127.0.0.1:5173', { signal: AbortSignal.timeout(2000) });
  } catch {
    vite = startVite();
    startedVite = true;
  }
  const profile = resolve(labTmp, 'chrome-profile');
  rmSync(profile, { recursive: true, force: true });
  mkdirSync(profile, { recursive: true });
  const chrome = spawn(chromePath(), [
    '--headless=new',
    '--remote-debugging-port=9333',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--disable-gpu',
    '--window-size=1440,1100',
    'about:blank',
  ], { stdio: 'ignore' });
  try {
    if (startedVite) {
      const viteDeadline = Date.now() + 90000;
      for (;;) {
        if (vite.log().includes('Local:')) break;
        if (vite.exitCode !== null || Date.now() > viteDeadline) throw new Error(vite.log() || 'vite did not start');
        await sleep(300);
      }
    }
    await fetch('http://127.0.0.1:5173/src/main.tsx');
    await fetch('http://127.0.0.1:5173/src/App.tsx');
    await waitForHttp('http://127.0.0.1:5173', 20000);
    await waitForHttp('http://127.0.0.1:9333/json/version', 20000);
    const version = await (await fetch('http://127.0.0.1:9333/json/version')).json();
    const browser = await connectCdp(version.webSocketDebuggerUrl);
    const created = await browser.send('Target.createTarget', { url: 'about:blank' });
    const targets = await (await fetch('http://127.0.0.1:9333/json/list')).json();
    const page = targets.find((item) => item.id === created.targetId);
    const cdp = await connectCdp(page.webSocketDebuggerUrl);
    const pageLogs = [];
    cdp.on((message) => {
      if (message.method === 'Runtime.exceptionThrown') pageLogs.push(JSON.stringify(message.params.exceptionDetails).slice(0, 600));
      if (message.method === 'Runtime.consoleAPICalled') pageLogs.push((message.params.args || []).map((item) => item.value || item.description).join(' ').slice(0, 300));
      if (message.method === 'Network.requestWillBeSent') {
        const request = message.params.request;
        const url = new URL(request.url);
        if (url.hostname === '127.0.0.1') network.push(`${request.method} ${url.pathname}${url.search}`);
      }
    });
    await cdp.send('Network.enable');
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.setCookie', {
      name: 'mfg_token',
      value: state.adminToken,
      url: 'http://127.0.0.1:5173',
      httpOnly: true,
      secure: false,
    });
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:5173' });
    await sleep(1200);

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
          const text = await evaluate('document.body ? document.body.innerText.slice(0, 800) : ""');
          const html = await evaluate('document.documentElement ? document.documentElement.outerHTML.slice(0, 1500) : ""');
          throw new Error(`timeout at ${href}\nTEXT:${text}\nHTML:${html}\nLOGS:${pageLogs.slice(-8).join('\n')}\nexpr ${expression.slice(0, 180)}`);
        }
        await sleep(400);
      }
    }
    async function shot(name) {
      const image = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const file = resolve(shotDir, `${stamp}-${name}.png`);
      writeFileSync(file, Buffer.from(image.data, 'base64'));
      return file;
    }
    async function domText() {
      const text = await evaluate('document.body.innerText');
      return String(text).split(state.nonceSentinel).join('[REDACTED_NONCE]');
    }
    async function openSession(sessionId) {
      await evaluate(`(() => {
        const back = [...document.querySelectorAll('button')].find((item) => item.textContent.includes('返回会话列表'));
        if (back) back.click();
        return true;
      })()`);
      await waitFor(`document.body.innerText.includes(${JSON.stringify(sessionId)})`);
      await evaluate(`(() => {
        const cell = [...document.querySelectorAll('.obs-session-id')].find((item) => item.textContent.includes(${JSON.stringify(sessionId)}));
        cell.closest('tr').click();
        return true;
      })()`);
      return waitFor(`(() => {
        const detail = document.querySelector('[data-session-id=${JSON.stringify(sessionId)}]');
        const projection = detail && detail.querySelector('[data-testid="delivery-projection"]');
        if (!projection) return '';
        return projection.dataset.projection + '|' + projection.dataset.loadReport;
      })()`);
    }

    const meText = await waitFor(`document.getElementById('root')?.childElementCount > 0 && (document.body.innerText.includes('运行中心') || document.body.innerText.includes(${JSON.stringify(ids.adminUserId)}))`, 120000);
    await evaluate(`(() => { const button = [...document.querySelectorAll('button')].find((item) => item.textContent.includes('运行中心')); button.click(); return true; })()`);
    await waitFor(`[...document.querySelectorAll('button')].some((item) => item.textContent.includes('会话可观测性'))`);
    await evaluate(`(() => { const button = [...document.querySelectorAll('button')].find((item) => item.textContent.includes('会话可观测性')); button.click(); return true; })()`);
    await waitFor(`document.querySelector('[data-current-view="sessions"]') && document.body.innerText.includes(${JSON.stringify(ids.sessions.ready)})`);
    const listText = await domText();
    const nonceOnList = (await evaluate('document.body.innerText')).includes(state.nonceSentinel);
    await shot('e2e-b01-list-pass');
    writeFileSync(resolve(runDir, 'e2e-b01-list.txt'), listText.slice(0, 4000));
    const listReady = await evaluate(`(() => {
      const cell = [...document.querySelectorAll('.obs-session-id')].find((item) => item.textContent.includes(${JSON.stringify(ids.sessions.ready)}));
      const projection = cell.closest('tr').querySelector('[data-projection]');
      return projection.dataset.projection + '|' + projection.innerText;
    })()`);
    record('E2E-B1', listText.includes('会话可观测性') && listText.includes('未记录') && listReady.startsWith('unrecorded') && !nonceOnList ? 'PASS' : 'FAIL', `list projection for READY row: ${listReady}; nonce visible=${nonceOnList}`);

    const ready = await openSession(ids.sessions.ready);
    const readyText = await domText();
    await shot('e2e-b02-ready-detail-pass');
    writeFileSync(resolve(runDir, 'e2e-b02-ready.txt'), readyText.slice(0, 5000));
    record('E2E-B2', ready.startsWith('loaded|yes') && readyText.includes('Loaded / Ready') ? 'PASS' : 'FAIL', ready.split('\n')[0]);

    const noReport = await openSession(ids.sessions.noReport);
    const noReportText = await domText();
    await shot('e2e-b03-unrecorded-detail-pass');
    writeFileSync(resolve(runDir, 'e2e-b03-unrecorded.txt'), noReportText.slice(0, 4000));
    record('E2E-B3', noReport.startsWith('unrecorded|no') && noReportText.includes('未记录') && !noReportText.includes('Loaded / Ready') ? 'PASS' : 'FAIL', noReport.split('\n')[0]);

    const degraded = await openSession(ids.sessions.degraded);
    const degradedText = await domText();
    await shot('e2e-b04-degraded-pass');
    writeFileSync(resolve(runDir, 'e2e-b04-degraded.txt'), degradedText.slice(0, 4000));
    record('E2E-B4-degraded', degraded.startsWith('degraded|yes') && degradedText.includes('SKILL_DEGRADED') && degradedText.includes('lab degraded message') && !degradedText.includes('Loaded / Ready') ? 'PASS' : 'FAIL', degraded.split('\n')[0]);

    const failed = await openSession(ids.sessions.loadFailed);
    const failedText = await domText();
    await shot('e2e-b04-failed-pass');
    writeFileSync(resolve(runDir, 'e2e-b04-failed.txt'), failedText.slice(0, 4000));
    record('E2E-B4-failed', failed.startsWith('load_failed|yes') && failedText.includes('SKILL_LOAD_FAILED') && failedText.includes('lab failure message') ? 'PASS' : 'FAIL', failed.split('\n')[0]);

    const gaps = await openSession(ids.sessions.noDigest);
    const gapText = await domText();
    await shot('e2e-b05-gaps-pass');
    writeFileSync(resolve(runDir, 'e2e-b05-gaps.txt'), gapText.slice(0, 4000));
    record('E2E-B5', gapText.includes('ATTESTATION_NOT_RECORDED') && gapText.includes('attestation 未记录') ? 'PASS' : 'FAIL', gaps.split('\n')[0]);

    await evaluate(`(() => {
      const back = [...document.querySelectorAll('button')].find((item) => item.textContent.includes('返回会话列表'));
      if (back) back.click();
      return true;
    })()`);
    await waitFor(`Boolean(document.querySelector('[aria-label="resourceId 筛选"]'))`);
    await evaluate(`(() => {
      const input = document.querySelector('[aria-label="resourceId 筛选"]');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(ids.resourceEmpty)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return input.value;
    })()`);
    await waitFor(`document.body.innerText.includes('该租户暂无匹配会话')`);
    const emptyText = await domText();
    await shot('e2e-b06-empty-pass');
    writeFileSync(resolve(runDir, 'e2e-b06-empty.txt'), emptyText.slice(0, 2000));
    record('E2E-B6-empty', emptyText.includes('该租户暂无匹配会话') ? 'PASS' : 'FAIL', 'empty filter');
    record('E2E-B6-403', 'NOT RUN', 'tenant dropdown only lists member tenants; cross-tenant 403 was asserted on the API');
    record('E2E-B6-404', 'NOT RUN', 'the page has no URL for an arbitrary session id; 404 was asserted on the API');
    record('E2E-A', 'BLOCKED', 'UI-A human browser E2E remains blocked on P11-B-HUMAN-READ; human list returned NODE_IDENTITY_REQUIRED');

    const writeButtons = await evaluate(`[...document.querySelectorAll('[data-view="sessions"] button, .obs-detail button')].map((item) => item.innerText.replace(/\\s+/g, ' ').trim()).filter((text) => /创建|装载|终止|重试/.test(text))`);
    const methods = [...new Set(network.map((line) => line.split(' ')[0]))];
    const unsafe = network.filter((line) => !line.startsWith('GET ') && !line.startsWith('HEAD '));
    writeFileSync(resolve(runDir, 'e2e-b07-network.txt'), `${network.filter((line) => line.includes('/api/') || line.includes('/auth/')).join('\n')}\n`);
    record('E2E-B7', writeButtons.length === 0 && unsafe.length === 0 ? 'PASS' : 'FAIL', `session-view write buttons ${JSON.stringify(writeButtons)}; methods ${methods.join(',')}; non-get ${unsafe.length}`);
    const pageNonce = (await evaluate('document.body.innerText')).includes(state.nonceSentinel);
    record('E2E-nonce', pageNonce ? 'FAIL' : 'PASS', pageNonce ? 'sentinel nonce was visible in the page text' : 'page text did not contain the lease nonce sentinel');

    writeFileSync(resolve(runDir, 'browser-e2e-results.json'), `${JSON.stringify({
      label: 'local-lab',
      syntheticHumanAdmin: true,
      notWeComSso: true,
      notProduction: true,
      authDisabled: false,
      meTextSeen: Boolean(meText),
      results,
    }, null, 2)}\n`);
    const failedCases = results.filter((item) => item.outcome === 'FAIL');
    console.log(`BROWSER_E2E_DONE fail=${failedCases.length}`);
    if (failedCases.length) process.exitCode = 2;
  } catch (error) {
    writeFileSync(resolve(runDir, 'browser-e2e-error.txt'), `${error instanceof Error ? error.stack : error}\n${vite?.log?.() || ''}\n`);
    throw error;
  } finally {
    chrome.kill();
    if (startedVite) vite.kill();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
