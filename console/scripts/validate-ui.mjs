import { spawn, spawnSync } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

const root = process.cwd()
const outputDir = path.join(root, 'ui-validation', 'current-smoke')
const appPort = Number(process.env.UI_TEST_PORT ?? 7173)
const debugPort = Number(process.env.UI_TEST_DEBUG_PORT ?? 9400 + Math.floor(Math.random() * 400))
const appUrl = `http://127.0.0.1:${appPort}/`
const debugUrl = `http://127.0.0.1:${debugPort}`
const chromeProfile = path.join(root, '..', '.tmp', `current-ui-chrome-${process.pid}`)
const chromePath = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const runtimeErrors = []
const checks = []
const screenshots = []
const visitedViews = []
let vite
let chrome
let ws
let viteOutput = ''

const groups = [
  { group: '总览', items: [['平台运行总览', 'overview']] },
  { group: '资产中心', items: [['资产目录与版本', 'connectors'], ['Tool Studio', 'tool-studio'], ['Skill Studio', 'skill-studio'], ['Ontology Studio', 'ontology-studio'], ['AI Modeling Studio', 'modeling-studio']] },
  { group: '知识与上下文', items: [['Knowledge Studio', 'knowledge-studio'], ['知识源', 'knowledge-sources'], ['ContextProvider', 'context-providers'], ['组合与注入预览', 'context-preview']] },
  { group: '任务、岗位与发布', items: [['RoleDefinition', 'role-definitions'], ['岗位包工作台', 'role-packages'], ['BuildArtifact', 'builds'], ['PackageRelease', 'releases'], ['发布审批', 'approvals'], ['统一部署中心', 'deployments']] },
  { group: '运行中心', items: [['Node 与实例', 'fleet'], ['岗位 Assignment', 'assignments'], ['Task / TaskRun', 'tasks'], ['运行台账', 'ledger'], ['交付会话', 'delivery-sessions']] },
]

async function waitFor(url, timeout = 20000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    try { const response = await fetch(url); if (response.ok) return response } catch {}
    await sleep(250)
  }
  throw new Error(`Timed out waiting for ${url}`)
}

async function waitForVite() {
  const started = Date.now()
  let lastFailure = 'No successful response'
  while (Date.now() - started < 20000) {
    if (vite.exitCode !== null) throw new Error(`Vite exited before UI validation:\n${viteOutput}`)
    // CI 的 ANSI 颜色码可能拆开 "Local:"，HTTP 探测不能依赖终端文案。
    try {
      const response = await fetch(appUrl)
      lastFailure = `HTTP ${response.status} ${response.statusText}`
      if (response.ok) return
    } catch (error) {
      lastFailure = error instanceof Error ? error.stack : String(error)
    }
    await sleep(250)
  }
  throw new Error(`Timed out waiting for isolated Vite server: ${lastFailure}\n${viteOutput}`)
}

function stopProcess(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  else child.kill('SIGTERM')
}

try {
  await mkdir(outputDir, { recursive: true })
  vite = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(appPort), '--strictPort', '--force'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
  vite.stdout.on('data', (chunk) => { viteOutput += chunk.toString() })
  vite.stderr.on('data', (chunk) => { viteOutput += chunk.toString() })
  await waitForVite()

  chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--no-proxy-server', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${chromeProfile}`, '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' })
  await waitFor(`${debugUrl}/json/version`)
  let pages
  for (let attempt = 0; attempt < 30; attempt += 1) {
    pages = await (await fetch(`${debugUrl}/json/list`)).json()
    if (pages.some((page) => page.type === 'page')) break
    await sleep(200)
  }
  const page = pages.find((item) => item.type === 'page')
  if (!page) throw new Error('No Chrome page target found')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })

  let sequence = 0
  const pending = new Map()
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) reject(new Error(message.error.message))
      else resolve(message.result)
      return
    }
    if (message.method === 'Runtime.exceptionThrown') runtimeErrors.push(message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text)
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') runtimeErrors.push(message.params.entry.text)
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result.value
  }
  const check = (name, value) => {
    const passed = Boolean(value)
    checks.push({ name, passed })
    console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`)
    return passed
  }
  const screenshot = async (view) => {
    const name = `${String(screenshots.length + 1).padStart(2, '0')}-${view}.png`
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(outputDir, name), Buffer.from(result.data, 'base64'))
    screenshots.push(name)
  }
  const openGroup = async (label) => {
    await evaluate(`(() => { const button = [...document.querySelectorAll('.global-nav button')].find((item) => item.textContent.trim().startsWith(${JSON.stringify(label)})); if (!button) throw new Error('Group not found: ${label}'); button.click(); return true })()`)
    await sleep(300)
  }
  const clickView = async (label) => {
    await evaluate(`(() => { const button = [...document.querySelectorAll('.workspace-nav nav button')].find((item) => item.textContent.trim().startsWith(${JSON.stringify(label)})); if (!button) throw new Error('View not found: ${label}'); button.click(); return true })()`)
    await sleep(500)
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')
  await send('Page.navigate', { url: appUrl })
  let appReady = false
  for (let attempt = 0; attempt < 80 && !appReady; attempt += 1) {
    appReady = await evaluate(`document.querySelectorAll('.global-nav button').length === 5`)
    if (!appReady) await sleep(250)
  }
  if (!appReady) throw new Error(`Application navigation did not render: ${await evaluate('document.body.innerText.slice(0, 1200)')}; errors=${JSON.stringify(runtimeErrors)}`)
  check('应用初始总览渲染', await evaluate(`document.querySelector('.main-stage')?.dataset.currentView === 'overview' && document.body.innerText.includes('平台运行总览')`))

  for (const group of groups) {
    await openGroup(group.group)
    for (const [label, view] of group.items) {
      await clickView(label)
      const rendered = await evaluate(`(() => { const main = document.querySelector('.main-stage'); const heading = document.querySelector('.view-content h1'); return main?.dataset.currentView === ${JSON.stringify(view)} && Boolean(heading) && !document.body.innerText.includes('页面配置不存在') })()`)
      check(`视图渲染 · ${view}`, rendered)
      if (rendered) { visitedViews.push(view); await screenshot(view) }
    }
  }
  check('21 个正式视图全部覆盖', visitedViews.length === 21)

  await evaluate(`(() => { const input = document.querySelector('.global-search-wrap input'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, 'ContextProvider'); input.dispatchEvent(new Event('input', { bubbles: true })); input.focus(); return true })()`)
  await sleep(200)
  check('全局页面搜索', await evaluate(`document.querySelector('.search-results')?.innerText.includes('ContextProvider')`))

  await send('Emulation.setDeviceMetricsOverride', { width: 760, height: 900, deviceScaleFactor: 1, mobile: false })
  await sleep(200)
  check('移动端保留二级工作区导航', await evaluate(`getComputedStyle(document.querySelector('.workspace-nav')).display !== 'none' && document.querySelector('.workspace-nav nav').getBoundingClientRect().height >= 40`))
  await screenshot('mobile-secondary-navigation')
  await send('Emulation.clearDeviceMetricsOverride')

  const failedChecks = checks.filter((item) => !item.passed)
  const summary = { appUrl, viewsCovered: visitedViews.length, views: visitedViews, checks, passed: checks.length - failedChecks.length, failed: failedChecks.length, runtimeErrors, screenshots: outputDir }
  await writeFile(path.join(outputDir, 'validation-result.json'), JSON.stringify(summary, null, 2))
  console.log(JSON.stringify({ viewsCovered: visitedViews.length, passed: summary.passed, failed: summary.failed, runtimeErrors, screenshots: screenshots.length }, null, 2))
  if (failedChecks.length || runtimeErrors.length) throw new Error(`Validation failed: ${failedChecks.length} checks, ${runtimeErrors.length} runtime errors`)
} finally {
  if (ws) ws.close()
  stopProcess(chrome)
  stopProcess(vite)
  await rm(chromeProfile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
