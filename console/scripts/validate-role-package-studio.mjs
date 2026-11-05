import { spawn, spawnSync } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

const root = process.cwd()
const outputDir = path.join(root, 'ui-validation')
const profile = path.join(process.env.TEMP || root, 'role-package-studio-chrome-validation')
const appPort = Number(process.env.UI_TEST_PORT ?? 7173)
const appUrl = `http://127.0.0.1:${appPort}/`
const apiUrl = process.env.API_ORIGIN ?? 'http://127.0.0.1:3000'
const debugUrl = 'http://127.0.0.1:9224'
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
async function api(pathname) {
  const response = await fetch(`${apiUrl}${pathname}`)
  if (!response.ok) throw new Error(`${pathname}: HTTP ${response.status}`)
  return (await response.json()).items
}

try {
  const [roles, packages, builds, releases] = await Promise.all([
    api('/api/v1/roles'), api('/api/v1/role-packages'), api('/api/v1/build-artifacts'), api('/api/v1/package-releases'),
  ])
  const targetPackage = packages.find((pkg) => builds.some((build) => build.role_package_id === pkg.id && releases.some((release) => release.artifact_id === build.id)))
  const targetRole = roles.find((role) => role.id === targetPackage?.role_id)
  if (!targetRole || !targetPackage) throw new Error('No real role/package/build/release lineage available for validation')

  await mkdir(outputDir, { recursive: true })
  vite = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(appPort), '--strictPort', '--force'], { cwd: root, stdio: 'ignore' })
  await waitFor(appUrl)
  chrome = spawn(process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=9224', `--user-data-dir=${profile}`, '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' })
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
  const clickStage = async (label) => {
    await evaluate(`[...document.querySelectorAll('.package-stage-nav button')].find((item) => item.textContent.includes(${JSON.stringify(label)})).click()`)
    await sleep(250)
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
  await evaluate(`[...document.querySelectorAll('.global-nav button')].find((item) => item.textContent.includes('任务、岗位与发布')).click()`)
  await sleep(300)
  await evaluate(`[...document.querySelectorAll('.workspace-nav button')].find((item) => item.textContent.includes('岗位包工作台')).click()`)
  let studioReady = false
  for (let attempt = 0; attempt < 80 && !studioReady; attempt += 1) {
    studioReady = await evaluate(`document.querySelectorAll('.package-record-list button').length > 0`)
    if (!studioReady) await sleep(250)
  }
  if (!studioReady) throw new Error('Role package studio did not load')

  check('岗位包工作台真实路由', await evaluate(`document.querySelector('.main-stage')?.dataset.currentView === 'role-packages' && document.querySelector('[data-view="role-package-studio"] h1')?.textContent === '岗位包工作台'`))
  check('五阶段真实对象导航', await evaluate(`document.querySelectorAll('.package-stage-nav button').length === 5 && document.body.innerText.includes('Assignment')`))
  check('真实岗位目录来自 API', await evaluate(`document.querySelectorAll('.package-record-list button').length === ${roles.length} && document.body.innerText.includes(${JSON.stringify(targetRole.id)})`))
  await evaluate(`[...document.querySelectorAll('.package-record-list button')].find((item) => item.textContent.includes(${JSON.stringify(targetRole.id)})).click()`)
  await clickStage('冻结岗位包')
  check('真实岗位包与 digest', await evaluate(`document.querySelector('[aria-label="现有岗位包"]')?.value === ${JSON.stringify(targetPackage.id)} && document.querySelector('.package-digest code')?.textContent === ${JSON.stringify(targetPackage.content_digest)}`))
  check('岗位包创建字段不使用本地 mock', await evaluate(`Boolean(document.querySelector('[aria-label="资产闭包 JSON"]')) && document.body.innerText.includes('空数组是真实空闭包')`))
  await clickStage('中心构建')
  check('真实构建产物选择', await evaluate(`Boolean(document.querySelector('[aria-label="现有构建产物"]')) && document.body.innerText.includes('BuildArtifact contentDigest')`))
  await clickStage('审批与发布')
  check('真实发布状态机与血缘', await evaluate(`Boolean(document.querySelector('[aria-label="现有发布"]')) && document.body.innerText.includes('Release 固定 digest') && Boolean(document.querySelector('.package-audit-panel'))`))
  const screenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(outputDir, 'role-package-studio.png'), Buffer.from(screenshot.data, 'base64'))
  await clickStage('配置调度')
  check('Assignment 发布门禁可见', await evaluate(`document.body.innerText.includes('Assignment') && (document.body.innerText.includes('保存只写 Desired State') || document.body.innerText.includes('当前发布不可部署'))`))
  check('无浏览器运行时异常', errors.length === 0)
  await writeFile(path.join(outputDir, 'role-package-studio-validation-result.json'), JSON.stringify({ targetRole: targetRole.id, targetPackage: targetPackage.id, checks, errors }, null, 2))
  if (checks.some((item) => !item.passed) || errors.length) throw new Error('Role package studio UI validation failed')
} finally {
  if (ws) ws.close()
  stop(chrome)
  stop(vite)
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
