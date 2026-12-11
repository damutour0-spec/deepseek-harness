import { spawn, spawnSync } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

const root = process.cwd()
const outputDir = path.join(root, 'ui-validation')
const profile = path.join(process.env.TEMP || root, 'asset-catalog-chrome-validation')
const appPort = Number(process.env.UI_TEST_PORT ?? 7173)
const appUrl = `http://127.0.0.1:${appPort}/`
const debugUrl = 'http://127.0.0.1:9223'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let vite
let chrome
let ws
const errors = []
const checks = []

async function waitFor(url) {
  for (let i = 0; i < 80; i++) {
    try { const response = await fetch(url); if (response.ok) return } catch {}
    await sleep(250)
  }
  throw new Error(`Timed out: ${url}`)
}
function stop(child) {
  if (!child?.pid || child.killed) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  else child.kill('SIGTERM')
}
function check(name, value) {
  checks.push({ name, passed: Boolean(value) })
  console.log(`${value ? 'PASS' : 'FAIL'} ${name}`)
}

try {
  await mkdir(outputDir, { recursive: true })
  vite = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(appPort), '--strictPort', '--force'], { cwd: root, stdio: 'ignore' })
  await waitFor(appUrl)
  chrome = spawn(process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=9223', `--user-data-dir=${profile}`, '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' })
  await waitFor(`${debugUrl}/json/version`)
  const pages = await (await fetch(`${debugUrl}/json/list`)).json()
  ws = new WebSocket(pages.find((page) => page.type === 'page').webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let id = 0
  const pending = new Map()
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
    const next = ++id
    pending.set(next, { resolve, reject })
    ws.send(JSON.stringify({ id: next, method, params }))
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
  for (let attempt = 0; attempt < 80 && !appReady; attempt += 1) {
    appReady = await evaluate(`document.querySelectorAll('.global-nav button').length === 5`)
    if (!appReady) await sleep(250)
  }
  if (!appReady) throw new Error('Application navigation did not render')
  await evaluate(`[...document.querySelectorAll('.global-nav button')].find((item) => item.textContent.includes('资产中心')).click()`)
  let catalogNav = false
  for (let attempt = 0; attempt < 40 && !catalogNav; attempt += 1) {
    catalogNav = await evaluate(`[...document.querySelectorAll('.workspace-nav nav button')].some((item) => item.textContent.includes('资产目录与版本'))`)
    if (!catalogNav) await sleep(250)
  }
  if (!catalogNav) throw new Error('资产目录与版本 navigation did not render')
  await evaluate(`[...document.querySelectorAll('.workspace-nav nav button')].find((item) => item.textContent.includes('资产目录与版本')).click()`)
  let catalogReady = false
  for (let attempt = 0; attempt < 80 && !catalogReady; attempt += 1) {
    catalogReady = await evaluate(`document.querySelectorAll('.asset-catalog-table tbody > tr:not(.platform-detail-row)').length > 0`)
    if (!catalogReady) await sleep(250)
  }
  if (!catalogReady) throw new Error('Asset catalog did not load')

  check('资产目录真实路由', await evaluate(`document.querySelector('.main-stage')?.dataset.currentView === 'connectors' && document.querySelector('[data-view="assets-catalog"] h1')?.textContent === '资产中心'`))
  check('真实资产记录与检查器', await evaluate(`document.querySelectorAll('.asset-catalog-table tbody > tr:not(.platform-detail-row)').length > 0 && Boolean(document.querySelector('.asset-inspector'))`))
  await evaluate(`document.querySelector('.asset-catalog-table tbody > tr:not(.platform-detail-row)').click()`)
  await sleep(500)
  check('版本展开与摘要区域', await evaluate(`Boolean(document.querySelector('.asset-version-expansion')) && document.body.innerText.includes('ASSET ACTIONS')`))
  check('六个真实资产治理工作区', await evaluate(`document.querySelectorAll('.asset-workspace-tabs button').length === 6 && document.body.innerText.includes('创建或编辑草稿')`))
  const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(outputDir, 'assets-catalog.png'), Buffer.from(screenshot.data, 'base64'))

  await evaluate(`(() => { const input = document.querySelector('[aria-label="搜索资产"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, '__NO_ASSET_MATCH__'); input.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
  await sleep(200)
  check('无匹配结果空态', await evaluate(`document.body.innerText.includes('没有匹配的资产')`))
  await evaluate(`[...document.querySelectorAll('button')].find((item) => item.textContent.includes('清除筛选')).click()`)
  await sleep(200)
  check('清除筛选恢复记录', await evaluate(`document.querySelectorAll('.asset-catalog-table tbody > tr:not(.platform-detail-row)').length > 0`))
  check('无浏览器运行时异常', errors.length === 0)
  await writeFile(path.join(outputDir, 'assets-validation-result.json'), JSON.stringify({ checks, errors }, null, 2))
  if (checks.some((item) => !item.passed) || errors.length) throw new Error('Asset UI validation failed')
} finally {
  if (ws) ws.close()
  stop(chrome)
  stop(vite)
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
