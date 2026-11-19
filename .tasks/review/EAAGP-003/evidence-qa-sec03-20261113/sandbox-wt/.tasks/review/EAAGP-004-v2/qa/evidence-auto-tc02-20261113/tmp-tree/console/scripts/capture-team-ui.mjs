import { spawn } from 'node:child_process'
import { mkdir, rm, writeFile, stat } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

const root = process.cwd()
const outputDir = path.join(root, 'team-ui-validation')
const profile = path.join(process.env.TEMP || process.env.TMP || root, 'team-ui-chrome-capture')
const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const debugUrl = 'http://127.0.0.1:9224'
const sourceUrl = pathToFileURL(path.join(root, '..', 'team-ui-v8.html')).href
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let chrome
let ws

async function waitFor(url, timeout = 20000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    try { const response = await fetch(url); if (response.ok) return response } catch {}
    await sleep(250)
  }
  throw new Error(`Timed out waiting for ${url}`)
}

async function stopProcess(child) {
  if (!child?.pid || child.killed) return
  child.kill('SIGTERM')
  await sleep(300)
  if (!child.killed) child.kill('SIGKILL')
}

try {
  await mkdir(outputDir, { recursive: true })
  chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--allow-file-access-from-files', '--remote-debugging-port=9224', `--user-data-dir=${profile}`, '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' })
  await waitFor(`${debugUrl}/json/version`)
  const pages = await (await fetch(`${debugUrl}/json/list`)).json()
  const page = pages.find((item) => item.type === 'page')
  if (!page) throw new Error('No Chrome page target found')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let sequence = 0
  const pending = new Map()
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (!message.id || !pending.has(message.id)) return
    const { resolve, reject } = pending.get(message.id)
    pending.delete(message.id)
    if (message.error) reject(new Error(message.error.message))
    else resolve(message.result)
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text)
    return result.result.value
  }
  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false })
  await send('Page.navigate', { url: sourceUrl })
  await sleep(1200)
  const pageIds = await evaluate(`[...document.querySelectorAll('.nav-item[data-page]')].map((item) => item.dataset.page)`)
  for (let index = 0; index < pageIds.length; index += 1) {
    const pageId = pageIds[index]
    await evaluate(`openPage(${JSON.stringify(pageId)})`)
    await sleep(180)
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    const name = `${String(index + 1).padStart(2, '0')}-${pageId}.png`
    await writeFile(path.join(outputDir, name), Buffer.from(result.data, 'base64'))
    const info = await stat(path.join(outputDir, name))
    console.log(`${name}: ${info.size} bytes`)
  }
} finally {
  if (ws) ws.close()
  await stopProcess(chrome)
  await rm(profile, { recursive: true, force: true })
}
