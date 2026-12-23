// Browser check for the lab user with no tenant membership. Synthetic HMAC cookie,
// not WeCom SSO. A fresh Chrome profile avoids reusing the admin cookie.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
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
const vitePort = process.env.P11_VITE_PORT || '5174';
const cdpPort = process.env.P11_CDP_PORT || '9345';
const origin = `http://127.0.0.1:${vitePort}`;

function sleep(ms) {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms));
}

function connectCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let next = 0;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const waiter = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
      else waiter.resolve(message.result);
    }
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
      close() { ws.close(); },
    }));
    ws.addEventListener('error', () => rejectReady(new Error('cdp websocket failed')));
  });
}

async function main() {
  let vite = null;
  try {
    await fetch(origin, { signal: AbortSignal.timeout(1500) });
  } catch {
    vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', vitePort, '--strictPort'], {
      cwd: resolve(repoRoot, 'console'),
      env: { ...process.env, GOVERNANCE_API_URL: state.proxyUrl, AUTH_DISABLED: 'false' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const log = [];
    vite.stdout.on('data', (chunk) => log.push(chunk.toString()));
    vite.stderr.on('data', (chunk) => log.push(chunk.toString()));
    const deadline = Date.now() + 90000;
    for (;;) {
      if (log.join('').includes('Local:')) break;
      if (vite.exitCode !== null || Date.now() > deadline) throw new Error(log.join('').slice(-2000) || 'vite did not start');
      await sleep(300);
    }
  }
  const profile = resolve(labTmp, 'chrome-profile-p11-144-outsider');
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
    const deadline = Date.now() + 20000;
    let version = null;
    for (;;) {
      try {
        version = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json();
        break;
      } catch {
        if (Date.now() > deadline) throw new Error('cdp did not start');
        await sleep(300);
      }
    }
    const browser = await connectCdp(version.webSocketDebuggerUrl);
    const created = await browser.send('Target.createTarget', { url: 'about:blank' });
    const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const page = targets.find((item) => item.id === created.targetId);
    const cdp = await connectCdp(page.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.setCookie', {
      name: 'mfg_token',
      value: state.outsiderToken,
      url: origin,
      httpOnly: true,
      secure: false,
    });
    await cdp.send('Page.navigate', { url: origin });
    async function evaluate(expression) {
      const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluate failed');
      return result.result.value;
    }
    const until = Date.now() + 120000;
    let me = null;
    for (;;) {
      me = await evaluate(`fetch('/auth/me', { credentials: 'include' }).then(async (response) => ({ status: response.status, userId: (await response.json().catch(() => ({}))).userId || '' })).catch((error) => ({ status: 0, userId: '', error: String(error) }))`);
      if (me.userId === ids.outsiderUserId || Date.now() > until) break;
      await sleep(400);
    }
    if (me.userId !== ids.outsiderUserId) throw new Error(`expected outsider session, got ${JSON.stringify(me)}`);
    const shellDeadline = Date.now() + 60000;
    for (;;) {
      const text = await evaluate('document.body ? document.body.innerText : ""');
      if (text.includes('运行中心')) break;
      if (Date.now() > shellDeadline) throw new Error(`outsider shell did not render: ${text.slice(0, 400)}`);
      await sleep(400);
    }
    await evaluate(`(() => { const button = [...document.querySelectorAll('button')].find((item) => item.textContent.includes('运行中心')); button.click(); return true; })()`);
    const navDeadline = Date.now() + 30000;
    for (;;) {
      const ready = await evaluate(`[...document.querySelectorAll('button')].some((item) => item.textContent.trim() === '交付会话')`);
      if (ready) break;
      if (Date.now() > navDeadline) throw new Error('交付会话 button missing for outsider');
      await sleep(300);
    }
    await evaluate(`(() => { const button = [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === '交付会话'); button.click(); return true; })()`);
    const pageDeadline = Date.now() + 30000;
    for (;;) {
      const ready = await evaluate(`!!document.querySelector('[data-current-view="delivery-sessions"]')`);
      if (ready) break;
      if (Date.now() > pageDeadline) throw new Error('delivery page missing for outsider');
      await sleep(300);
    }
    const optionDeadline = Date.now() + 30000;
    let hasResource = false;
    let sawError = false;
    for (;;) {
      hasResource = await evaluate(`[...document.querySelectorAll('select[aria-label="选择 DSHResource"] option')].some((item) => item.value === ${JSON.stringify(ids.resourceMain)})`);
      sawError = await evaluate(`document.body.innerText.includes('403') || document.body.innerText.includes('401') || document.body.innerText.includes('AUTHZ_DENIED')`);
      if (hasResource || sawError) break;
      if (Date.now() > optionDeadline) throw new Error(await evaluate('document.body.innerText.slice(0, 800)'));
      await sleep(300);
    }
    if (hasResource) {
      await evaluate(`(() => {
        const el = document.querySelector('select[aria-label="选择 DSHResource"]');
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(el, ${JSON.stringify(ids.resourceMain)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`);
      const denyDeadline = Date.now() + 30000;
      for (;;) {
        sawError = await evaluate(`document.body.innerText.includes('403') || document.body.innerText.includes('AUTHZ_DENIED') || document.body.innerText.includes('401')`);
        if (sawError) break;
        if (Date.now() > denyDeadline) break;
        await sleep(300);
      }
    }
    const text = String(await evaluate('document.body.innerText')).split(state.nonceSentinel).join('[REDACTED_NONCE]');
    writeFileSync(resolve(runDir, 'e2e-a06-outsider.txt'), text.slice(0, 8000));
    const image = await cdp.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(resolve(shotDir, '20261223-lab-e2e-a06-outsider.png'), Buffer.from(image.data, 'base64'));
    const leaked = text.includes(ids.sessions.manifestReady) || text.includes(ids.sessions.ready);
    const rejected = (text.includes('403') || text.includes('401') || text.includes('AUTHZ_DENIED')) && !text.includes('NODE_IDENTITY_REQUIRED') && !leaked;
    const outcome = rejected ? 'PASS' : 'FAIL';
    const result = {
      id: 'E2E-A6-outsider',
      outcome,
      note: rejected ? 'no-membership subject is rejected on the delivery page' : 'outsider page did not show a rejection',
      authUser: ids.outsiderUserId,
    };
    writeFileSync(resolve(runDir, 'outsider-browser-results.json'), `${JSON.stringify(redact({
      label: 'local-lab',
      syntheticHumanSession: true,
      notWeComSso: true,
      notProduction: true,
      authDisabled: false,
      results: [result],
    }), null, 2)}\n`);
    console.log(`${outcome} E2E-A6-outsider ${result.note}`);
    if (outcome !== 'PASS') process.exitCode = 1;
  } finally {
    if (chrome.exitCode === null) chrome.kill();
    if (vite && vite.exitCode === null) vite.kill();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
