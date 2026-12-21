// Drives the real console against the lab governance process and saves screenshots.
import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tokenFor } from './lab.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SHOTS = path.join(HERE, 'screenshots')
const APP = 'http://127.0.0.1:5173/'
const API = 'http://127.0.0.1:7175'
const LISTING = 'lst_0b69c047bc64497e'
const REVISION = 'lrev_002'
const POSITION = 'pos.lab.analyst'
const POSITION_B = 'pos.lab.f'
const POSITION_C = 'pos.lab.g'
const POSITION_D = 'pos.lab.h'
const SKILL = 'skill.gapc.p2@1.0.0'
const STAMP = Date.now().toString(36)
const APP_PURPOSE = `LAB 能力申请 ${STAMP}`
const GRANT_PURPOSE = `LAB Grant 草稿 ${STAMP}`
const CHROME = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const captured = []
let chrome
let ws

async function waitFor(url) {
  for (let i = 0; i < 40; i += 1) {
    try {
      const response = await fetch(url)
      if (response.ok || response.status === 503) return
    } catch { /* retry */ }
    await sleep(250)
  }
  throw new Error(`timed out waiting for ${url}`)
}

function startChrome(debugPort) {
  const profile = path.join(HERE, `.tmp-chrome-${process.pid}`)
  chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`,
    '--window-size=1600,1000', 'about:blank',
  ], { stdio: 'ignore' })
}

async function connect() {
  const version = await (await fetch('http://127.0.0.1:9333/json/version')).json()
  const pages = await (await fetch('http://127.0.0.1:9333/json/list')).json()
  const page = pages.find((item) => item.type === 'page')
  if (!page) throw new Error('no chrome page')
  ws = new WebSocket(page.webSocketDebuggerUrl || version.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let sequence = 0
  const pending = new Map()
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) reject(new Error(message.error.message))
      else resolve(message.result)
      return
    }
    if (message.method === 'Network.requestWillBeSent') {
      const url = String(message.params.request?.url ?? '')
      if (url.includes('/api/v1/market') || url.includes('/auth/wecom')) {
        captured.push({ requestId: message.params.requestId, url, method: message.params.request.method, status: null })
      }
    }
    if (message.method === 'Network.responseReceived') {
      const item = captured.find((entry) => entry.requestId === message.params.requestId)
      if (item) item.status = message.params.response.status
    }
    if (message.method === 'Network.loadingFinished') {
      const item = captured.find((entry) => entry.requestId === message.params.requestId && !entry.bodyPromise)
      if (!item) return
      item.bodyPromise = send('Network.getResponseBody', { requestId: item.requestId })
        .then((result) => { item.body = String(result.body ?? '').slice(0, 4000) })
        .catch((error) => { item.bodyError = String(error.message || error) })
    }
  }
  return send
}

async function main() {
  await mkdir(SHOTS, { recursive: true })
  await waitFor(APP)
  startChrome(9333)
  await waitFor('http://127.0.0.1:9333/json/version')
  const send = await connect()
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result.value
  }
  const shot = async (name) => {
    await evaluate(`(() => { const el = document.querySelector('[data-server-code]'); if (el) el.scrollIntoView({ block: 'center' }); })()`)
    await sleep(200)
    const result = await send('Page.captureScreenshot', { format: 'png' })
    await writeFile(path.join(SHOTS, `${name}.png`), Buffer.from(result.data, 'base64'))
  }
  const body = () => evaluate('document.body.innerText')
  const codes = () => evaluate(`JSON.stringify([...document.querySelectorAll('[data-server-code]')].map((node) => ({ code: node.getAttribute('data-server-code'), text: node.innerText.slice(0, 400) })))`)
  const waitText = async (needle, timeout = 15000) => {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      const text = await body()
      if (text.includes(needle)) return text
      await sleep(250)
    }
    throw new Error(`missing ${needle}\n${(await body()).slice(0, 1500)}\ncodes=${await codes()}`)
  }
  const click = async (label) => {
    const ok = await evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((item) => item.textContent.includes(${JSON.stringify(label)}));
      if (!button) return false;
      button.click();
      return true;
    })()`)
    if (!ok) throw new Error(`button not found: ${label}\n${(await body()).slice(0, 800)}`)
  }
  const fill = async (view, placeholder, value, textarea = false) => {
    const ok = await evaluate(`(() => {
      const root = document.querySelector(${JSON.stringify(`[data-view="${view}"] .panel-simple`)}) || document.querySelector(${JSON.stringify(`[data-view="${view}"]`)});
      const el = [...root.querySelectorAll(${textarea ? "'textarea'" : "'input'"})].find((item) => (item.getAttribute('placeholder') || '').includes(${JSON.stringify(placeholder)}));
      if (!el) return false;
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const tracker = el._valueTracker;
      if (tracker) tracker.setValue('');
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return el.value === ${JSON.stringify(value)};
    })()`)
    if (!ok) throw new Error(`field ${placeholder} not found in ${view}`)
  }
  const setCookie = async (userId) => {
    await send('Network.setCookie', {
      name: 'mfg_token', value: tokenFor(userId), url: APP, httpOnly: true, path: '/',
    })
  }
  const openView = async (label, view) => {
    await click('任务、岗位与发布')
    await sleep(300)
    await click(label)
    await waitText(view === 'market-apply' ? '能力申请' : 'UsageGrant 使用权')
  }
  const evidence = { shots: [], api: [] }
  const remember = async (name) => {
    await shot(name)
    evidence.shots.push(name)
    evidence[name] = { codes: JSON.parse(await codes()), excerpt: (await body()).slice(0, 1200) }
  }

  await send('Page.enable')
  await send('Network.enable')
  await send('Runtime.enable')
  await setCookie('u.lab.admin')
  await send('Page.navigate', { url: APP })
  await waitText('平台运行总览')
  if (process.env.ONLY_403 !== '1') {
  await openView('能力申请', 'market-apply')
  await click('新建申请')
  await fill('market-apply', 'lst_', LISTING)
  await fill('market-apply', 'lrev_', REVISION)
  await fill('market-apply', 'pos.quality', POSITION_D)
  await fill('market-apply', '质量部', 'LAB 越界能力', true)
  await fill('market-apply', 'skill.quality', 'skill.not.in.listing@9.9.9')
  await fill('market-apply', 'QMS-READ', 'QMS-READ')
  await click('创建申请草稿')
  await waitText('APPLICATION_CAPABILITY_INVALID')
  await remember('03-application-409')
  if (process.env.ONLY_CAP === '1') return
  await click('重新生成 key')
  await fill('market-apply', 'pos.quality', POSITION_B)
  await fill('market-apply', '质量部', APP_PURPOSE, true)
  await fill('market-apply', 'skill.quality', SKILL)
  await click('创建申请草稿')
  await waitText(APP_PURPOSE)
  const applicationId = await evaluate(`(() => { const item = [...document.querySelectorAll('.task-item')].find((node) => node.innerText.includes(${JSON.stringify(APP_PURPOSE)})); return item?.querySelector('code')?.textContent ?? ''; })()`)
  if (!applicationId) throw new Error(`no application id\n${(await body()).slice(0, 800)}`)
  evidence.applicationId = applicationId
  await remember('01-application-created')
  await click(APP_PURPOSE)
  await click('提交审批')
  let submittedApplication = null
  for (let i = 0; i < 20; i += 1) {
    const response = await fetch(`${API}/api/v1/market/applications/${applicationId}`, { headers: { authorization: `Bearer ${tokenFor('u.lab.admin')}` } })
    submittedApplication = await response.json()
    if (submittedApplication.grantId) break
    await sleep(300)
  }
  if (!submittedApplication?.grantId) throw new Error(`application did not submit ${JSON.stringify(submittedApplication).slice(0, 500)}`)
  evidence.submittedApplication = { applicationId, status: submittedApplication.status, grantId: submittedApplication.grantId, approvalId: submittedApplication.approvalId }
  await waitText(submittedApplication.grantId)
  await remember('02-application-submitted')

  await click('新建申请')
  await fill('market-apply', 'lst_', LISTING)
  await fill('market-apply', 'lrev_', REVISION)
  await fill('market-apply', 'pos.quality', POSITION)
  await fill('market-apply', '质量部', 'LAB 重复岗位', true)
  await fill('market-apply', 'skill.quality', SKILL)
  await click('创建申请草稿')
  await waitText('APPLICATION_ALREADY_GRANTED')
  await remember('03b-application-already-granted')

  await openView('UsageGrant 使用权', 'grants')
  await click('新建 UsageGrant')
  await fill('grants', 'lst_', LISTING)
  await fill('grants', '3', REVISION)
  await fill('grants', 'pos.quality.analyst, pos.dept', POSITION_C)
  await fill('grants', '质量部', 'LAB 越界 Grant', true)
  await fill('grants', 'skill.quality', 'skill.not.in.listing@9.9.9')
  await fill('grants', 'plant-shanghai', 'lab')
  await click('创建草稿')
  await waitText('GRANT_CAPABILITY_NOT_IN_REVISION')
  await remember('07-grant-409')
  await click('重新生成 key')
  await fill('grants', 'pos.quality.analyst, pos.dept', POSITION_C)
  await fill('grants', '质量部', GRANT_PURPOSE, true)
  await fill('grants', 'skill.quality', SKILL)
  await click('创建草稿')
  await waitText(GRANT_PURPOSE)
  const grantId = await evaluate(`(() => { const item = [...document.querySelectorAll('.task-item')].find((node) => node.innerText.includes(${JSON.stringify(GRANT_PURPOSE)})); return item?.querySelector('code')?.textContent ?? ''; })()`)
  if (!grantId) throw new Error(`no grant id\n${(await body()).slice(0, 800)}`)
  evidence.grantId = grantId
  await remember('04-grant-created')
  await click('提交审批')
  let pending = null
  for (let i = 0; i < 20; i += 1) {
    pending = await (await fetch(`${API}/api/v1/market/agent-grants/${grantId}`, { headers: { authorization: `Bearer ${tokenFor('u.lab.admin')}` } })).json()
    if (pending.status === 'PENDING_APPROVAL') break
    await sleep(300)
  }
  if (pending?.status !== 'PENDING_APPROVAL') throw new Error(`grant did not submit ${JSON.stringify(pending).slice(0, 500)}`)
  await remember('05-grant-submitted')

  const detail = pending
  evidence.grantBeforeApproval = {
    grantId: detail.grantId,
    status: detail.status,
    approvalId: detail.approval?.approvalId,
    payloadHash: detail.approval?.payloadHash,
  }
  for (const userId of ['u.lab.approver1', 'u.lab.approver2']) {
    const nonce = await (await fetch(`${API}/api/v1/approvals/${detail.approval.approvalId}/decision-nonce`, {
      method: 'POST', headers: { authorization: `Bearer ${tokenFor(userId)}` },
    })).json()
    const decided = await fetch(`${API}/api/v1/approvals/${detail.approval.approvalId}/decide`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tokenFor(userId)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ decision: 'APPROVE', expectedPayloadHash: detail.approval.payloadHash, nonce: nonce.nonce }),
    })
    evidence[`decide-${userId}`] = { status: decided.status, body: await decided.json() }
  }
  await click('刷新')
  await waitText('USAGE GRANT / PENDING_APPROVAL')
  await click('消费审批事实并激活')
  await waitText('USAGE GRANT / ACTIVE')
  await remember('06-grant-activated')
  }

  await setCookie('u.lab.member')
  await send('Page.reload', { ignoreCache: true })
  await waitText('平台运行总览')
  await openView('能力申请', 'market-apply')
  await click('新建申请')
  await fill('market-apply', 'lst_', LISTING)
  await fill('market-apply', 'lrev_', REVISION)
  await fill('market-apply', 'pos.quality', POSITION_D)
  await fill('market-apply', '质量部', 'LAB 无权限申请', true)
  await fill('market-apply', 'skill.quality', SKILL)
  await click('创建申请草稿')
  await waitText('AUTHZ_DENIED')
  await remember('08-application-403')
  await openView('UsageGrant 使用权', 'grants')
  await waitText('AUTHZ_DENIED')
  await remember('09-grant-403')

  await Promise.all(captured.map((item) => item.bodyPromise ?? Promise.resolve()))
  evidence.network = captured.map(({ bodyPromise, ...item }) => item)
  evidence.keyResponses = {
    application409: captured.filter((item) => item.url.endsWith('/api/v1/market/applications') && item.status === 409).map(({ url, status, body, bodyError }) => ({ url, status, body, bodyError })),
    applicationWrite: captured.filter((item) => item.method === 'POST' && item.url.includes('/api/v1/market/applications') && item.status !== 409).map(({ url, status, body, bodyError }) => ({ url, status, body, bodyError })),
    grant409: captured.filter((item) => item.method === 'POST' && item.url.endsWith('/api/v1/market/agent-grants') && item.status === 409).map(({ url, status, body, bodyError }) => ({ url, status, body, bodyError })),
    grantWrite: captured.filter((item) => item.method === 'POST' && item.url.includes('/api/v1/market/agent-grants') && item.status !== 409).map(({ url, status, body, bodyError }) => ({ url, status, body, bodyError })),
    denied: captured.filter((item) => item.status === 403).map(({ method, url, status, body, bodyError }) => ({ method, url, status, body, bodyError })),
  }
  await writeFile(path.join(HERE, 'ui-evidence.json'), JSON.stringify(evidence, null, 2))
  console.log(JSON.stringify({
    applicationId: evidence.applicationId,
    grantId: evidence.grantId,
    decide: [evidence['decide-u.lab.approver1']?.status, evidence['decide-u.lab.approver2']?.status],
    codes: {
      created: evidence['01-application-created']?.codes,
      app409: evidence['03-application-409']?.codes,
      grant409: evidence['07-grant-409']?.codes,
      app403: evidence['08-application-403']?.codes,
      grant403: evidence['09-grant-403']?.codes,
    },
  }, null, 2))
}

try {
  await main()
} finally {
  ws?.close()
  if (chrome?.pid) spawn('taskkill.exe', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore' })
}
