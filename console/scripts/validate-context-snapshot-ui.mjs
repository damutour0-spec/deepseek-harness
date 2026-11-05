import { spawn, spawnSync } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

const outputDir = path.join(process.cwd(), 'ui-validation', 'context-snapshot')
// Chrome 的会话锁文件不能放在 Vite 监听目录内，否则 Windows 会以 EBUSY 停止开发服务器。
const profile = path.join(process.cwd(), '..', '.tmp', 'context-snapshot-chrome-profile')
const chromePath = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const appPort = Number(process.env.UI_TEST_PORT ?? 7173)
const appUrl = `http://127.0.0.1:${appPort}/`
const debugUrl = 'http://127.0.0.1:9224'
const apiOrigin = process.env.API_ORIGIN ?? 'http://127.0.0.1:3000'
const taskRunId = process.env.TASK_RUN_ID ?? 'run.1793671490932'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let vite
let chrome
let ws

async function waitFor(url, timeout = 20000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    try { const response = await fetch(url); if (response.ok) return } catch {}
    await sleep(200)
  }
  throw new Error(`Timed out waiting for ${url}`)
}

function stop(child) {
  if (!child?.pid) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  else child.kill('SIGTERM')
}

try {
  await mkdir(outputDir, { recursive: true })
  const runData = await (await fetch(`${apiOrigin}/api/v1/task-runs`)).json()
  const run = runData.items.find((item) => item.id === taskRunId)
  if (!run) throw new Error(`TaskRun not found: ${taskRunId}`)
  const snapshot = await (await fetch(`${apiOrigin}/api/v1/context-snapshots/${run.context_snapshot_id}`)).json()

  let viteOutput = ''
  vite = spawn(process.execPath, [path.join(process.cwd(), 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(appPort), '--strictPort', '--force'], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] })
  vite.stdout.on('data', (chunk) => { viteOutput += chunk.toString() })
  vite.stderr.on('data', (chunk) => { viteOutput += chunk.toString() })
  vite.on('exit', (code) => { if (code) console.error(`Vite exited early (${code}): ${viteOutput}`) })
  await waitFor(appUrl)
  chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=9224', `--user-data-dir=${profile}`, '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' })
  await waitFor(`${debugUrl}/json/version`)
  await waitFor(appUrl)
  const pages = await (await fetch(`${debugUrl}/json/list`)).json()
  const page = pages.find((item) => item.type === 'page')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let id = 0
  const pending = new Map()
  const errors = []
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.id && pending.has(message.id)) {
      const handlers = pending.get(message.id)
      pending.delete(message.id)
      message.error ? handlers.reject(new Error(message.error.message)) : handlers.resolve(message.result)
    }
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text)
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const key = ++id
    pending.set(key, { resolve, reject })
    ws.send(JSON.stringify({ id: key, method, params }))
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result.value
  }
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Page.navigate', { url: appUrl })
  let appReady = false
  for (let attempt = 0; attempt < 50 && !appReady; attempt += 1) {
    appReady = await evaluate(`document.querySelectorAll('.global-nav button').length > 0`)
    if (!appReady) await sleep(200)
  }
  if (!appReady) {
    console.log(JSON.stringify({ body: await evaluate('document.body.innerText'), errors }, null, 2))
    throw new Error('Application navigation did not render')
  }
  await evaluate(`(() => { const b = [...document.querySelectorAll('.global-nav button')].find(x => x.textContent.trim().startsWith('运行中心')); if (!b) throw new Error('运行中心 not found'); b.click() })()`)
  await sleep(250)
  await evaluate(`(() => { const b = [...document.querySelectorAll('.workspace-nav nav button')].find(x => x.textContent.trim().startsWith('Task / TaskRun')); if (!b) throw new Error('Task / TaskRun not found'); b.click() })()`)
  await sleep(600)
  await evaluate(`(() => { const b = [...document.querySelectorAll('.task-item')].find(x => x.textContent.includes(${JSON.stringify(taskRunId)})); if (!b) throw new Error('TaskRun row not found'); b.click() })()`)
  await sleep(800)
  const evidence = await evaluate(`(() => { const p = document.querySelector('.context-snapshot-evidence'); return p ? { text: p.innerText, hash: p.querySelector('dd.mono')?.textContent } : null })()`)
  const checks = {
    taskRunSelected: await evaluate(`document.querySelector('.task-detail')?.innerText.includes(${JSON.stringify(taskRunId)})`),
    snapshotRendered: Boolean(evidence),
    hashMatches: evidence?.hash === snapshot.runtime_context_hash,
    sensitiveTextNotStored: evidence?.text.includes('未持久化'),
    deliveryConsumed: !run.context_delivery_required || evidence?.text.includes('已确认消费'),
    deliveryLeaseVisible: !run.context_delivery_required || evidence?.text.includes(snapshot.contextDelivery?.lease_id),
    noCiphertextRendered: !evidence?.text.includes('ephemeralPublicKey') && !evidence?.text.includes('ciphertext'),
    compositionInputPresent: await evaluate(`Boolean(document.querySelector('[aria-label="TaskRun 上下文组合"]'))`),
    noHorizontalOverflow: await evaluate(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`),
    noRuntimeErrors: errors.length === 0,
  }
  const capture = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(outputDir, 'context-snapshot.png'), Buffer.from(capture.data, 'base64'))
  const report = { taskRunId, contextSnapshotId: snapshot.id, checks, errors, evidence, screenshot: path.join(outputDir, 'context-snapshot.png') }
  await writeFile(path.join(outputDir, 'validation-result.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  if (Object.values(checks).some((value) => !value)) throw new Error('Context snapshot UI validation failed')
} finally {
  if (ws) ws.close()
  stop(chrome)
  stop(vite)
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
