// Real Chrome against the local lab console and the real governance DTO.
// The cookie is the lab synthetic human admin. AUTH_DISABLED is not used.
// One session id (ses.lab.attest.legacy) has its nested attestation field removed
// in the page fetch hook so the old-DTO fallback can be seen. That is a browser
// stub, not a response the server omitted.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromePath, labTmp, repoRoot } from '../../P11-UI-SMOKE/lab/lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const evidenceRoot = resolve(here, '..');
const shotDir = resolve(evidenceRoot, 'screenshots');
const runDir = resolve(evidenceRoot, 'runs');
mkdirSync(shotDir, { recursive: true });
mkdirSync(runDir, { recursive: true });

const state = JSON.parse(readFileSync(resolve(labTmp, 'state.json'), 'utf8'));
const fixture = JSON.parse(readFileSync(resolve(evidenceRoot, 'fixtures', 'cases.json'), 'utf8'));
const apiResults = JSON.parse(readFileSync(resolve(runDir, 'api-results.json'), 'utf8'));

function observedExpires(key, surface) {
  const hit = apiResults.results.find((item) => item.id === `API-${key}`);
  const view = surface === 'manifest' ? hit?.manifest : hit?.detail;
  return view?.attestation?.expiresAt ?? null;
}
const vitePort = process.env.P11_VITE_PORT || '5175';
const cdpPort = process.env.P11_CDP_PORT || '9355';
const origin = `http://127.0.0.1:${vitePort}`;
const results = [];
const network = [];
const pageLogs = [];

function record(id, outcome, note) {
  results.push({ id, outcome, note });
  console.log(`${outcome} ${id} ${note}`);
}

function sleep(ms) {
  return new Promise((resolveWait) => setTimeout(resolveWait, ms));
}

function unrecordedView(registrationStatus) {
  return {
    stateAttr: 'null',
    label: '未记录',
    tone: 'neutral',
    validText: '未记录',
    expiresMode: 'unrecorded',
    forbidSuccess: true,
    registrationStatus,
    digestPresent: true,
  };
}

function uiExpect(row, surface) {
  if (row.uiMode === 'stripped-detail' && surface !== 'list') return unrecordedView(row.registrationStatus);
  if (surface === 'detail' && row.key === 'missing') {
    return { ...row.server, validText: '未记录', expiresMode: 'unrecorded' };
  }
  return row.server;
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

async function main() {
  if (state.authDisabled !== false || state.notWeComSso !== true || state.notProduction !== true) {
    throw new Error('refusing to browse a lab that is not the synthetic local session');
  }
  const vite = startVite();
  const profile = resolve(labTmp, 'chrome-profile-p11-145-153');
  rmSync(profile, { recursive: true, force: true });
  mkdirSync(profile, { recursive: true });
  const chrome = spawn(chromePath(), [
    '--headless=new',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--disable-gpu',
    '--window-size=1440,1400',
    'about:blank',
  ], { stdio: 'ignore' });
  try {
    const viteDeadline = Date.now() + 90000;
    for (;;) {
      if (vite.log().includes('Local:')) break;
      if (vite.exitCode !== null || Date.now() > viteDeadline) throw new Error(vite.log() || 'vite did not start');
      await sleep(300);
    }
    await waitForHttp(`http://127.0.0.1:${cdpPort}/json/version`, 20000);
    const version = await (await fetch(`http://127.0.0.1:${cdpPort}/json/version`)).json();
    writeFileSync(resolve(runDir, 'browser-version.json'), `${JSON.stringify({
      browser: version.Browser,
      protocol: version['Protocol-Version'],
      userAgent: version['User-Agent'],
      vite: origin,
      node: process.version,
      authDisabled: false,
      notWeComSso: true,
      notProduction: true,
    }, null, 2)}\n`);
    const browser = await connectCdp(version.webSocketDebuggerUrl);
    const created = await browser.send('Target.createTarget', { url: 'about:blank' });
    const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const page = targets.find((item) => item.id === created.targetId);
    const cdp = await connectCdp(page.webSocketDebuggerUrl);
    cdp.on((message) => {
      if (message.method === 'Runtime.exceptionThrown') pageLogs.push(JSON.stringify(message.params.exceptionDetails).slice(0, 400));
      if (message.method === 'Network.requestWillBeSent') {
        try {
          const url = new URL(message.params.request.url);
          if (url.hostname === '127.0.0.1' && (url.pathname.startsWith('/api') || url.pathname.startsWith('/auth'))) {
            const keep = ['resourceId', 'status', 'limit', 'tenantId'];
            const search = keep.filter((key) => url.searchParams.has(key)).map((key) => `${key}=${url.searchParams.get(key)}`).join('&');
            network.push(`${message.params.request.method} ${url.pathname}${search ? `?${search}` : ''}`);
          }
        } catch {
          // ignore debugger targets
        }
      }
    });
    await cdp.send('Page.enable');
    await cdp.send('Network.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => {
        const original = window.fetch.bind(window);
        window.fetch = async (input, init) => {
          const response = await original(input, init);
          const url = typeof input === 'string' ? input : (input && input.url) || '';
          if (!url.includes('ses.lab.attest.legacy')) return response;
          const type = response.headers.get('content-type') || '';
          if (!type.includes('json')) return response;
          const data = await response.clone().json();
          if (data && data.node && Object.prototype.hasOwnProperty.call(data.node, 'attestation')) delete data.node.attestation;
          if (data && data.session && data.session.resource && Object.prototype.hasOwnProperty.call(data.session.resource, 'attestation')) {
            delete data.session.resource.attestation;
          }
          const headers = new Headers(response.headers);
          headers.delete('content-length');
          return new Response(JSON.stringify(data), { status: response.status, statusText: response.statusText, headers });
        };
      })();`,
    });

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
          const text = await evaluate('document.body ? document.body.innerText.slice(0, 1000) : ""');
          throw new Error(`timeout at ${href}\n${text}\n${pageLogs.slice(-4).join('\n')}\n${expression.slice(0, 180)}`);
        }
        await sleep(400);
      }
    }
    async function shot(name) {
      const image = await cdp.send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(resolve(shotDir, name), Buffer.from(image.data, 'base64'));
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
      if (!ok) throw new Error(`could not set ${selector}`);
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

    await cdp.send('Network.setCookie', {
      name: 'mfg_token',
      value: state.adminToken,
      url: origin,
      httpOnly: true,
      secure: false,
    });
    await cdp.send('Page.navigate', { url: origin });
    await waitFor(`document.body && (document.body.innerText.includes('运行中心') || document.body.innerText.includes(${JSON.stringify(state.ids.adminUserId)}))`, 120000);
    await clickButton('运行中心');
    await waitFor(`[...document.querySelectorAll('button')].some((item) => item.textContent.includes('会话可观测性'))`);
    await clickButton('会话可观测性');
    await waitFor(`Boolean(document.querySelector('[data-current-view="sessions"]'))`);

    for (const row of fixture.cases) {
      const expect = uiExpect(row, 'list');
      await setControl('[aria-label="resourceId 筛选"]', row.resourceId);
      await waitFor(`[...document.querySelectorAll('.obs-session-id')].some((item) => item.textContent.includes(${JSON.stringify(row.sessionId)}))`);
      const list = await evaluate(`(() => {
        const cell = [...document.querySelectorAll('.obs-session-id')].find((item) => item.textContent.includes(${JSON.stringify(row.sessionId)}));
        const badge = cell.closest('tr').querySelector('.attestation-health');
        return { state: badge.dataset.attestationState, tone: badge.dataset.attestationTone, text: badge.innerText.replace(/\\s+/g, ' ').trim(), success: Boolean(badge.querySelector('.platform-status--success')) };
      })()`);
      const listProblems = problemsFor(list, expect, null);
      await evaluate(`(() => {
        const cell = [...document.querySelectorAll('.obs-session-id')].find((item) => item.textContent.includes(${JSON.stringify(row.sessionId)}));
        cell.closest('tr').click();
        return true;
      })()`);
      await waitFor(`Boolean(document.querySelector(${JSON.stringify(`[data-session-id="${row.sessionId}"] .attestation-health`)}))`);
      await evaluate(`document.querySelector(${JSON.stringify(`[data-session-id="${row.sessionId}"] .attestation-health`)})?.scrollIntoView({block:'center'})`);
      const detail = await evaluate(`(() => {
        const root = document.querySelector(${JSON.stringify(`[data-session-id="${row.sessionId}"]`)});
        const fields = {};
        for (const div of root.querySelectorAll('.kv-grid > div')) {
          const label = div.querySelector(':scope > span')?.textContent?.trim();
          const strong = div.querySelector(':scope > strong');
          const badge = strong?.querySelector('.attestation-health');
          if (!label || !strong) continue;
          fields[label] = badge ? {
            state: badge.dataset.attestationState,
            tone: badge.dataset.attestationTone,
            text: badge.innerText.replace(/\\s+/g, ' ').trim(),
            success: Boolean(badge.querySelector('.platform-status--success')),
          } : strong.innerText.replace(/\\s+/g, ' ').trim();
        }
        const projection = root.querySelector('[data-testid="delivery-projection"]');
        return { fields, projection: projection ? projection.dataset.projection + '|' + projection.dataset.loadReport : '' };
      })()`);
      const detailExpect = uiExpect(row, 'detail');
      const detailProblems = problemsFor(detail.fields['attestation.state'], detailExpect, {
        expires: detail.fields['attestation.expiresAt'],
        valid: detail.fields['attestation.valid'],
        registration: detail.fields.registrationStatus,
        digest: detail.fields.attestationDigest,
        expectedExpires: observedExpires(row.key, 'detail') ?? row.expiresAt,
      });
      if (!String(detail.projection).startsWith('loaded|yes')) detailProblems.push(`projection ${detail.projection}`);
      await shot(`ui-b-${row.key}.png`);
      writeFileSync(resolve(runDir, `ui-b-${row.key}.json`), `${JSON.stringify({ list, detail }, null, 2)}\n`);
      const outcome = listProblems.length || detailProblems.length ? 'FAIL' : 'PASS';
      record(`UI-B-${row.key}`, outcome, [...listProblems.map((item) => `list ${item}`), ...detailProblems].join('; ') || detailExpect.label);
      await clickButton('返回会话列表');
      await waitFor(`Boolean(document.querySelector('[aria-label="resourceId 筛选"]'))`);
    }

    const listGate = {
      expired: 'SHR_ATTESTATION_EXPIRED',
      unknown: 'SHR_ATTESTATION_INVALID',
      'revoked-security': 'SHR_ATTESTATION_INVALID',
      'revoked-registration': 'SHR_RESOURCE_REVOKED',
      missing: 'SHR_ATTESTATION_INVALID',
      suspended: 'SHR_RESOURCE_SUSPENDED',
    };
    await clickButton('交付会话');
    await waitFor(`Boolean(document.querySelector('[data-current-view="delivery-sessions"]'))`);
    for (const row of fixture.cases) {
      await waitFor(`[...document.querySelectorAll('select[aria-label="选择 DSHResource"] option')].some((item) => item.value === ${JSON.stringify(row.resourceId)})`, 20000);
      await setControl('select[aria-label="选择 DSHResource"]', row.resourceId);
      await setControl('select[aria-label="会话状态筛选"]', 'READY');
      if (listGate[row.key]) {
        const code = listGate[row.key];
        await waitFor(`document.body.innerText.includes(${JSON.stringify(code)})`);
        const text = await evaluate('document.body.innerText');
        const invented = text.includes(row.sessionId) && text.includes('有效VALID');
        await shot(`ui-a-${row.key}.png`);
        writeFileSync(resolve(runDir, `ui-a-${row.key}.txt`), text.slice(0, 2500));
        record(`UI-A-${row.key}`, text.includes(code) && !invented ? 'PASS' : 'FAIL', `list gate ${code}; session.resource.attestation is not rendered`);
        record(`UI-A-${row.key}-fields`, 'NOT RUN', `GET /api/v1/market/sessions is denied with ${code}, so the console cannot open the manifest; the manifest DTO itself is in api/${row.key}.sanitized.json`);
        continue;
      }
      await waitFor(`[...document.querySelectorAll('.task-item')].some((item) => item.textContent.includes(${JSON.stringify(row.sessionId)}))`);
      await evaluate(`(() => {
        const button = [...document.querySelectorAll('.task-item')].find((item) => item.textContent.includes(${JSON.stringify(row.sessionId)}));
        button.click();
        return true;
      })()`);
      await waitFor(`document.querySelector('h2') && document.querySelector('h2').textContent.includes(${JSON.stringify(row.sessionId)}) && document.body.innerText.includes('session.resource.attestation.state')`);
      await evaluate(`(() => { const el = [...document.querySelectorAll('.kv-grid span')].find((item) => item.textContent === 'session.resource.attestation.state'); el?.scrollIntoView({block:'center'}); return true; })()`);
      const detail = await evaluate(`(() => {
        const fields = {};
        for (const div of document.querySelectorAll('.kv-grid > div')) {
          const label = div.querySelector(':scope > span')?.textContent?.trim();
          const strong = div.querySelector(':scope > strong');
          const badge = strong?.querySelector('.attestation-health');
          if (!label || !strong) continue;
          fields[label] = badge ? {
            state: badge.dataset.attestationState,
            tone: badge.dataset.attestationTone,
            text: badge.innerText.replace(/\\s+/g, ' ').trim(),
            success: Boolean(badge.querySelector('.platform-status--success')),
          } : strong.innerText.replace(/\\s+/g, ' ').trim();
        }
        return fields;
      })()`);
      const expect = uiExpect(row, 'manifest');
      const found = problemsFor(detail['session.resource.attestation.state'], expect, {
        expires: detail['session.resource.attestation.expiresAt'],
        valid: detail['session.resource.attestation.valid'],
        registration: detail['session.resource.registrationStatus'],
        digest: detail['session.resource.attestationDigest'],
        expectedExpires: observedExpires(row.key, 'manifest') ?? row.expiresAt,
        digestEmptyText: '未记录',
      });
      if (row.uiMode === 'stripped-detail') {
        const flat = detail['session.resource.attestationState'];
        if (flat !== 'VALID') found.push(`flat attestationState ${flat} (old field must remain and must not paint the nested badge)`);
        if (detail['session.resource.attestation.state']?.state !== 'null') found.push('stripped nested state was inferred');
      }
      await shot(`ui-a-${row.key}.png`);
      writeFileSync(resolve(runDir, `ui-a-${row.key}.json`), `${JSON.stringify(detail, null, 2)}\n`);
      record(`UI-A-${row.key}`, found.length ? 'FAIL' : 'PASS', found.join('; ') || expect.label);
    }

    const writes = network.filter((line) => !line.startsWith('GET ') && !line.startsWith('HEAD '));
    writeFileSync(resolve(runDir, 'network.txt'), `${network.join('\n')}\n`);
    record('UI-network', writes.length === 0 && network.some((line) => line.includes('/sessions')) ? 'PASS' : 'FAIL', `non-GET=${writes.length}; lines=${network.length}`);
    record('NOT-RUN-illegal-canonical', 'NOT RUN', 'flt_dsh_resource rejects an attestation_state outside the canonical check, so the defensive UNKNOWN branch cannot be seeded');
    record('NOT-RUN-expires-equal-now', 'NOT RUN', 'the lab uses an expiry one hour in the past for EXPIRED; the expiresAt == now normalization is not re-timed in the browser');
    record('NOT-RUN-production', 'NOT RUN', 'local lab only; this is not production acceptance');
    writeFileSync(resolve(runDir, 'browser-results.json'), `${JSON.stringify({
      label: 'local-lab',
      syntheticHumanSession: true,
      notWeComSso: true,
      notProduction: true,
      authDisabled: false,
      legacyStub: 'page fetch drops nested attestation only when the URL contains ses.lab.attest.legacy',
      results,
    }, null, 2)}\n`);
    if (results.some((item) => item.outcome === 'FAIL')) process.exitCode = 1;
  } finally {
    if (chrome.exitCode === null) chrome.kill();
    if (vite.exitCode === null) vite.kill();
  }
}

function problemsFor(badge, expect, extra) {
  const problems = [];
  if (!badge) return ['badge missing'];
  if (badge.state !== expect.stateAttr) problems.push(`state ${badge.state} != ${expect.stateAttr}`);
  if (badge.tone !== expect.tone) problems.push(`tone ${badge.tone} != ${expect.tone}`);
  if (!String(badge.text).includes(expect.label)) problems.push(`text ${badge.text} missing ${expect.label}`);
  if (expect.forbidSuccess && badge.success) problems.push('success/green class present');
  if (!extra) return problems;
  if (expect.expiresMode === 'unrecorded') {
    if (extra.expires !== '未记录') problems.push(`expires ${extra.expires}`);
  } else if (extra.expectedExpires && extra.expires !== extra.expectedExpires) {
    problems.push(`expires ${extra.expires} != ${extra.expectedExpires}`);
  }
  if (extra.valid !== expect.validText) problems.push(`valid ${extra.valid} != ${expect.validText}`);
  if (extra.registration !== expect.registrationStatus) problems.push(`registration ${extra.registration} != ${expect.registrationStatus}`);
  const emptyDigest = extra.digestEmptyText || '—';
  if (expect.digestPresent) {
    if (!String(extra.digest).startsWith('sha256:')) problems.push(`digest ${extra.digest}`);
  } else if (extra.digest !== emptyDigest) {
    problems.push(`digest ${extra.digest} != ${emptyDigest}`);
  }
  return problems;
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

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
