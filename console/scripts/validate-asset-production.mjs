import { spawn, spawnSync } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

const root = process.cwd()
const outputDir = path.join(root, 'ui-validation')
const profile = path.join(root, 'node_modules', '.cache', 'asset-production-chrome-profile')
const appPort = Number(process.env.UI_TEST_PORT ?? 7173)
const appUrl = `http://127.0.0.1:${appPort}/`
const apiUrl = process.env.API_ORIGIN ?? 'http://127.0.0.1:3000'
const debugUrl = 'http://127.0.0.1:9225'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let vite
let chrome
let ws
let viteLog = ''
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
async function api(pathname) {
  const response = await fetch(`${apiUrl}${pathname}`)
  const data = await response.json()
  if (!response.ok) throw new Error(`${pathname}: ${response.status} ${JSON.stringify(data)}`)
  return data
}

try {
  const reportPath = process.env.ASSET_PRODUCTION_REPORT ?? path.join(root, '..', '.runtime', 'asset-production-formal-verification.json')
  const formal = JSON.parse(await readFile(reportPath, 'utf8'))
  if (!formal.ok) throw new Error(`Asset production verification is not successful: ${reportPath}`)
  const detail = await api(`/api/v1/assets/${encodeURIComponent(formal.toolId)}`)
  if (!detail.versions.some((item) => item.id === formal.toolVersionId)) throw new Error('Formal Tool AssetVersion is missing')

  await mkdir(outputDir, { recursive: true })
  try { const response = await fetch(appUrl); if (!response.ok) throw new Error('preview unavailable') } catch {
    vite = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(appPort), '--strictPort', '--force'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
    vite.stdout.on('data', (data) => { viteLog += data.toString() })
    vite.stderr.on('data', (data) => { viteLog += data.toString() })
    await waitFor(appUrl)
    await sleep(500)
  }
  chrome = spawn(process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-proxy-server', '--remote-debugging-port=9225', `--user-data-dir=${profile}`, '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' })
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
  const clickWorkspace = async (label) => {
    await evaluate(`[...document.querySelectorAll('.asset-workspace-tabs button')].find((item) => item.textContent.includes(${JSON.stringify(label)})).click()`)
    await sleep(700)
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Page.navigate', { url: appUrl })
  for (let i = 0; i < 80; i++) {
    if (await evaluate(`[...document.querySelectorAll('.global-nav button')].some((item) => item.textContent.includes('资产中心'))`)) break
    if (i === 79) throw new Error(`Asset navigation unavailable: ${await evaluate('document.body.innerText.slice(0, 1000)')}; vite=${viteLog}; exit=${vite?.exitCode}`)
    await sleep(250)
  }
  await evaluate(`[...document.querySelectorAll('.global-nav button')].find((item) => item.textContent.includes('资产中心')).click()`)
  await sleep(300)
  await evaluate(`[...document.querySelectorAll('.workspace-nav nav button')].find((item) => item.textContent.includes('资产目录与版本')).click()`)
  await sleep(1200)

  check('资产目录真实路由与六工作区', await evaluate(`document.querySelector('.main-stage')?.dataset.currentView === 'connectors' && document.querySelector('[data-view="assets-catalog"] h1')?.textContent === '资产中心' && document.querySelectorAll('.asset-workspace-tabs button').length === 6`))
  check('目录展示正式资产记录', await evaluate(`document.body.innerText.includes(${JSON.stringify(formal.toolId)}) && document.body.innerText.includes(${JSON.stringify(formal.schemaId)})`))
  await evaluate(`[...document.querySelectorAll('.asset-catalog-table tbody > tr:not(.platform-detail-row)')].find((item) => item.textContent.includes(${JSON.stringify(formal.toolId)})).click()`)
  await sleep(600)

  await clickWorkspace('草稿与冻结')
  await evaluate(`(() => { const select = document.querySelector('[aria-label="当前资产版本"]'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(select, ${JSON.stringify(formal.toolVersionId)}); select.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
  await sleep(250)
  await evaluate(`[...document.querySelectorAll('.asset-draft-list button')].find((item) => item.textContent.includes(${JSON.stringify(formal.toolDraftId)})).click()`)
  await sleep(250)
  check('真实 Draft 与乐观锁内容', await evaluate(`document.querySelector('[aria-label="草稿内容 JSON"]')?.value.includes('"runtimeToolName": "read"') && document.querySelector('[aria-label="草稿内容 JSON"]')?.value.includes(${JSON.stringify(formal.schemaVersionId)}) && document.body.innerText.includes(${JSON.stringify(formal.toolDraftId)})`))

  await clickWorkspace('版本与评估')
  check('不可变版本 digest 与评估证据', await evaluate(`document.querySelector('[aria-label="当前资产版本"]')?.value === ${JSON.stringify(formal.toolVersionId)} && document.body.innerText.includes(${JSON.stringify(formal.toolDigest)}) && document.body.innerText.includes(${JSON.stringify(formal.toolEvaluationId)}) && document.body.innerText.includes('dependencyClosure')`))

  await clickWorkspace('依赖图谱')
  check('真实依赖图包含 Schema 边', await evaluate(`document.querySelectorAll('.asset-graph-canvas svg g').length >= 3 && document.body.innerText.includes(${JSON.stringify(formal.schemaVersionId)}) && document.body.innerText.includes(${JSON.stringify(formal.toolVersionId)}) && document.body.innerText.includes('schemaInput')`))
  const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(outputDir, 'asset-production-workspaces.png'), Buffer.from(screenshot.data, 'base64'))

  await clickWorkspace('影响分析')
  check('影响分析追溯至 TaskRun 所在发布链', await evaluate(`document.body.innerText.includes(${JSON.stringify(formal.rolePackageId)}) && document.body.innerText.includes(${JSON.stringify(formal.artifactId)}) && document.body.innerText.includes(${JSON.stringify(formal.releaseId)}) && document.body.innerText.includes(${JSON.stringify(formal.instanceId)})`))

  const materializedVersion = `1.1.${Date.now()}`
  await clickWorkspace('资产目录')
  await evaluate(`[...document.querySelectorAll('.asset-catalog-table tbody > tr:not(.platform-detail-row)')].find((item) => item.textContent.includes(${JSON.stringify(formal.skillId)})).click()`)
  await sleep(600)
  await clickWorkspace('Variant 派生')
  await evaluate(`[...document.querySelectorAll('button')].find((item) => item.textContent.includes('保存 Variant')).click()`)
  await sleep(900)
  check('Variant 通过真实 API 保存', await evaluate(`document.querySelector('.asset-variant-list')?.innerText.includes(${JSON.stringify(`var.${formal.skillId}.`)}) && document.querySelector('.asset-variant-list')?.innerText.includes(${JSON.stringify(formal.skillVersionId)})`))
  const variantData = await api('/api/v1/variants?limit=100')
  const targetVariant = variantData.items.filter((item) => item.asset_id === formal.skillId && item.parent_version_id === formal.skillVersionId).sort((left, right) => right.id.localeCompare(left.id))[0]
  if (!targetVariant) throw new Error('Saved Variant was not returned by the real API')
  await evaluate(`(() => { const input = document.querySelector('[aria-label="物化版本号"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, ${JSON.stringify(materializedVersion)}); input.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
  await evaluate(`[...document.querySelectorAll('.asset-variant-list > div')].find((item) => item.textContent.includes(${JSON.stringify(targetVariant.id)})).querySelector('button').click()`)
  await sleep(1000)
  check('Variant 物化为独立未评估版本', await evaluate(`document.querySelector('[aria-label="当前资产版本"]')?.value === ${JSON.stringify(`${formal.skillId}@${materializedVersion}`)} && document.body.innerText.includes('unevaluated') && document.body.innerText.includes('当前版本尚无评估记录')`))

  check('最终产物技术评估入口存在', await evaluate(`(async () => { [...document.querySelectorAll('.global-nav button')].find((item) => item.textContent.includes('任务、岗位与发布')).click(); await new Promise((resolve) => setTimeout(resolve, 300)); [...document.querySelectorAll('.workspace-nav button')].find((item) => item.textContent.includes('岗位包工作台')).click(); await new Promise((resolve) => setTimeout(resolve, 700)); [...document.querySelectorAll('.package-stage-nav button')].find((item) => item.textContent.includes('审批与发布')).click(); await new Promise((resolve) => setTimeout(resolve, 300)); return [...document.querySelectorAll('button')].some((item) => item.textContent.includes('运行最终产物技术评估')) })()`))
  check('无浏览器运行时异常', errors.length === 0)
  const result = { ok: checks.every((item) => item.passed) && errors.length === 0, formalTaskRunId: formal.taskRunId, toolId: formal.toolId, checks, errors }
  await writeFile(path.join(outputDir, 'asset-production-validation-result.json'), JSON.stringify(result, null, 2))
  if (!result.ok) throw new Error('Asset production UI validation failed')
} finally {
  if (ws) ws.close()
  stop(chrome)
  stop(vite)
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
