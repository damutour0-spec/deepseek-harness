import { spawn, spawnSync } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

const root = process.cwd()
const outputDir = path.join(root, 'ui-validation', 'context-studio')
const suffix = Date.now().toString(36)
const chromeProfile = path.join(root, 'node_modules', '.cache', `context-ui-chrome-${suffix}`)
const chromePath = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const appPort = Number(process.env.UI_TEST_PORT ?? 7173)
const appUrl = `http://127.0.0.1:${appPort}/`
const apiBase = `${process.env.API_ORIGIN ?? 'http://127.0.0.1:3000'}/api/v1`
const debugPort = 9300 + Math.floor(Math.random() * 400)
const debugUrl = `http://127.0.0.1:${debugPort}`
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const checks = []
const runtimeErrors = []
const screenshots = []
const evidence = { suffix }
let vite
let chrome
let ws

async function waitFor(url, timeout = 25000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    try { const response = await fetch(url); if (response.ok) return response } catch {}
    await sleep(250)
  }
  throw new Error(`Timed out waiting for ${url}`)
}
async function stopProcess(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return
  if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  else child.kill('SIGTERM')
}
async function api(pathname, method = 'GET', body) {
  const response = await fetch(`${apiBase}${pathname}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await response.json()
  if (!response.ok) throw new Error(`${method} ${pathname}: ${response.status} ${JSON.stringify(data)}`)
  return data
}

try {
  await mkdir(outputDir, { recursive: true })
  await waitFor(`${apiBase.replace('/api/v1', '')}/healthz`)
  const schemaId = `schema.context.ui.${suffix}`
  await api('/assets', 'POST', { id: schemaId, name: '上下文浏览器验收安全契约', kind: 'schema' })
  const schemaVersion = await api(`/assets/${schemaId}/versions`, 'POST', { version: '1.0.0', schema: { type: 'object', description: '企业安全规则不可覆盖', properties: { tenantId: { type: 'string' } } }, deps: [], acl: {}, source: { suite: 'context-browser-validation' } })
  evidence.schemaVersionId = schemaVersion.id
  const knowledgeId = `knowledge.context.ui.${suffix}`
  await api('/assets', 'POST', { id: knowledgeId, name: '上下文浏览器验收知识库', kind: 'knowledge' })
  const draft = await api(`/assets/${knowledgeId}/drafts`, 'POST', { content: { schema: { description: '受控上下文证据', parserVersion: 'plain-text-paragraph-v1', chunkStrategy: { kind: 'paragraph', maxChars: 180 } }, deps: [], acl: {}, source: { studio: 'knowledge', studioValidationRequired: true } } })
  const sensitiveText = `浏览器受限根因-${suffix}-不得落库`
  evidence.sensitiveText = sensitiveText
  await api('/knowledge-studio/documents', 'POST', { draftId: draft.id, title: '公开质量程序', sourceUri: `controlled://qms/${suffix}/public`, sourceGeneration: 'qms-context-ui-v1', content: '质量异常处理必须保留原始事实、引用和复核结论。', metadata: {}, acl: { roles: [], scopes: [] } })
  await api('/knowledge-studio/documents', 'POST', { draftId: draft.id, title: '受限根因案例', sourceUri: `controlled://qms/${suffix}/restricted`, sourceGeneration: 'qms-context-ui-v1', content: `质量异常${sensitiveText}`, metadata: {}, acl: { roles: ['quality-expert'], scopes: ['plant-a'] } })
  const validation = await api(`/studio/drafts/${draft.id}/validate`, 'POST', {})
  if (validation.status !== 'passed') throw new Error('Knowledge validation failed')
  const snapshot = await api('/knowledge-studio/snapshots', 'POST', { draftId: draft.id, revision: draft.revision })
  evidence.snapshotId = snapshot.id

  vite = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(appPort), '--strictPort', '--force'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
  let viteOutput = ''
  vite.stdout.on('data', (chunk) => { viteOutput += chunk.toString() })
  vite.stderr.on('data', (chunk) => { viteOutput += chunk.toString() })
  vite.on('exit', (code) => { if (code) console.error(`Vite exited ${code}: ${viteOutput}`) })
  await waitFor(appUrl)
  chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${chromeProfile}`, '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' })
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
    if (!passed) throw new Error(name)
  }
  const clickText = async (selector, text) => {
    let clicked = false
    for (let attempt = 0; attempt < 24 && !clicked; attempt += 1) {
      clicked = await evaluate(`(() => { const item = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.textContent.includes(${JSON.stringify(text)})); if (!item) return false; item.click(); return true })()`)
      if (!clicked) await sleep(250)
    }
    if (!clicked) throw new Error(`Not found: ${selector} containing ${text}`)
    await sleep(400)
  }
  const setInput = async (selector, value, kind = 'input') => {
    const changed = await evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); if (!input) return false; const proto = ${kind === 'textarea' ? 'HTMLTextAreaElement' : kind === 'select' ? 'HTMLSelectElement' : 'HTMLInputElement'}.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event(${JSON.stringify(kind === 'select' ? 'change' : 'input')}, { bubbles: true })); return true })()`)
    if (!changed) throw new Error(`Input not found: ${selector}`)
    await sleep(100)
  }
  const screenshot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    const filename = `${String(screenshots.length + 1).padStart(2, '0')}-${name}.png`
    await writeFile(path.join(outputDir, filename), Buffer.from(result.data, 'base64'))
    screenshots.push(filename)
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')
  await send('Page.navigate', { url: appUrl })
  await sleep(1200)
  await clickText('.global-nav button', '知识与上下文')
  await clickText('.workspace-nav nav button', 'ContextProvider')
  check('ContextProvider 工作区展示真实空态或目录', await evaluate(`document.querySelector('[data-view="context-providers"]') !== null`))

  const factsProviderId = `cp.qms.ui-facts-${suffix}`
  await clickText('.platform-heading .button--primary', '注册 Provider')
  await setInput('[aria-label="Provider ID"]', factsProviderId)
  await clickText('.context-register-form > .button--primary', '保存 Provider 契约')
  await sleep(400)
  check('请求事实 Provider 通过 UI 注册并显示 describe', await evaluate(`document.querySelector('.context-contract-header')?.innerText.includes(${JSON.stringify(factsProviderId)}) && document.querySelector('.context-contract-grid')?.innerText.includes('schemaVersion')`))
  evidence.factsProviderId = factsProviderId

  await setInput('[aria-label="资源 ACL 角色"]', 'quality-expert')
  await clickText('.context-access-test .button--secondary', '执行 checkAccess')
  check('UI 权限拒绝不返回资源正文', await evaluate(`document.querySelector('.context-access-result.is-denied')?.innerText.includes('deny') && document.querySelector('.context-access-result')?.innerText.includes('资源内容返回：false') && !document.querySelector('.context-access-result')?.innerText.includes(${JSON.stringify(sensitiveText)})`))
  const factsProviderRef = `qms-ui-facts-${suffix}@1.0.0`
  const boundFacts = await api(`/context-providers/${encodeURIComponent(factsProviderId)}/bind-asset`, 'POST', { assetVersion: '1.0.0', providerRef: factsProviderRef })
  if (boundFacts.provider_ref !== factsProviderRef) throw new Error(`facts provider bound to ${boundFacts.provider_ref}`)
  const policyOrigin = process.env.API_ORIGIN ?? 'http://127.0.0.1:3000'
  const policyResponse = await fetch(`${policyOrigin}/policy`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subject: 'admin', resource: `context-provider:${factsProviderRef}`, action: 'context.resolve', effect: 'allow' }) })
  const policyBody = await policyResponse.json()
  if (policyResponse.status !== 200 || policyBody.effect !== 'allow') throw new Error(`POST /policy: ${policyResponse.status} ${JSON.stringify(policyBody)}`)
  await setInput('[aria-label="Provider 请求事实"]', JSON.stringify([{ key: 'ui-observation', text: '设备状态已由本次请求导入', sourceRef: `request://ui/${suffix}` }]), 'textarea')
  await clickText('.context-resolve-test > .button--primary', '执行 resolve')
  check('UI resolve 返回 hash、时效和实际来源', await evaluate(`document.querySelector('.context-resolve-result')?.innerText.includes('observedAt') && document.querySelector('.context-resolve-result')?.innerText.includes('设备状态已由本次请求导入')`))
  await screenshot('provider-contract')

  const knowledgeProviderId = `cp.qms.ui-knowledge-${suffix}`
  await clickText('.platform-heading .button--primary', '注册 Provider')
  await setInput('[aria-label="Provider ID"]', knowledgeProviderId)
  await setInput('[aria-label="Provider 来源类型"]', 'knowledge-snapshot', 'select')
  await sleep(200)
  await setInput('[aria-label="Provider 知识快照"]', snapshot.id, 'select')
  await setInput('[aria-label="Provider 要求角色"]', '')
  await setInput('[aria-label="Provider 要求范围"]', '')
  await clickText('.context-register-form > .button--primary', '保存 Provider 契约')
  await sleep(400)
  check('固定知识快照 Provider 通过 UI 注册', await evaluate(`document.querySelector('.context-contract-header')?.innerText.includes(${JSON.stringify(knowledgeProviderId)})`))
  evidence.knowledgeProviderId = knowledgeProviderId

  await clickText('.workspace-nav nav button', '组合与注入预览')
  await setInput('[aria-label="企业稳定资产"]', schemaId, 'select')
  await sleep(300)
  await setInput('[aria-label="企业 AssetVersion"]', schemaVersion.id, 'select')
  await setInput('[aria-label="组合 Knowledge Provider"]', knowledgeProviderId, 'select')
  await setInput('[aria-label="工作事实 Provider"]', factsProviderId, 'select')
  await setInput('[aria-label="组合工作事实"]', JSON.stringify([{ key: 'work-order', text: '当前工单事实'.repeat(45), sourceRef: `request://work/${suffix}`, version: 'work-v1' }]), 'textarea')
  await setInput('[aria-label="实时事实 Provider"]', factsProviderId, 'select')
  await setInput('[aria-label="组合实时事实"]', JSON.stringify([{ key: 'device-state', text: '实时设备状态'.repeat(45), sourceRef: `request://device/${suffix}`, version: 'observation-v1' }]), 'textarea')
  await setInput('[aria-label="上下文 Token 预算"]', '180')
  await clickText('.context-compose-form > .button--primary', '生成并保存组合预览')
  await sleep(600)
  check('组合预览固定企业、工作、实时顺序', await evaluate(`(() => { const sections = [...document.querySelectorAll('.context-sections article header > span:first-child')].map((item) => item.textContent); return sections.length === 4 && sections[0].includes('企业') && sections[1].includes('工作') && sections[2].includes('工作') && sections[3].includes('实时') })()`))
  check('知识 ACL 拒绝与低优先级裁剪可见', await evaluate(`document.querySelector('.context-preview-stats')?.innerText.includes('拒绝 1') && document.querySelector('.context-preview-stats')?.innerText.includes('裁剪') && document.querySelector('.context-sections article.is-omitted') !== null`))
  evidence.previewId = await evaluate(`document.querySelector('.context-preview-summary strong')?.textContent`)
  evidence.contextHash = await evaluate(`document.querySelector('.context-preview-summary code')?.textContent`)
  check('预览 contextHash 与持久化 ID 可见', Boolean(evidence.previewId && evidence.contextHash))
  await screenshot('context-composition')

  await clickText('.context-history-list button', evidence.previewId)
  check('历史记录明确不保存动态敏感原文', await evaluate(`document.querySelector('.context-history-detail')?.innerText.includes('sensitiveTextStored: false') && !document.querySelector('.context-history-detail')?.innerText.includes(${JSON.stringify(sensitiveText)})`))
  await send('Page.reload', { ignoreCache: true })
  await sleep(1200)
  await clickText('.global-nav button', '知识与上下文')
  await clickText('.workspace-nav nav button', '组合与注入预览')
  check('刷新后历史预览记录仍在', await evaluate(`document.querySelector('.context-history-list')?.innerText.includes(${JSON.stringify(evidence.previewId)})`))
  const saved = await api(`/context-previews/${evidence.previewId}`)
  check('后端历史证据不包含受限动态正文', !JSON.stringify(saved).includes(sensitiveText) && !('injected' in saved))
  check('历史证据保留稳定版本、来源清单和时效', saved.stable_asset_versions[0]?.versionId === schemaVersion.id && saved.manifest.length === 4 && Boolean(saved.observed_at && saved.expires_at))
  const deniedLoads = runtimeErrors.filter((item) => item === 'Failed to load resource: the server responded with a status of 403 (Forbidden)')
  const otherRuntimeErrors = runtimeErrors.filter((item) => item !== 'Failed to load resource: the server responded with a status of 403 (Forbidden)')
  check('浏览器无未捕获运行时异常', otherRuntimeErrors.length === 0 && deniedLoads.length === 1)

  const summary = { appUrl, passed: checks.length, failed: 0, checks, runtimeErrors, evidence, screenshots: outputDir }
  await writeFile(path.join(outputDir, 'validation-result.json'), JSON.stringify(summary, null, 2))
  console.log(JSON.stringify({ passed: summary.passed, failed: 0, runtimeErrors, screenshots: screenshots.length }, null, 2))
} catch (error) {
  await mkdir(outputDir, { recursive: true })
  await writeFile(path.join(outputDir, 'validation-result.json'), JSON.stringify({ passed: checks.filter((item) => item.passed).length, failed: checks.filter((item) => !item.passed).length + 1, checks, runtimeErrors, evidence, error: error instanceof Error ? error.stack : String(error) }, null, 2))
  console.error(error)
  process.exitCode = 1
} finally {
  if (ws) ws.close()
  await stopProcess(chrome)
  await stopProcess(vite)
  await sleep(500)
  await rm(chromeProfile, { recursive: true, force: true }).catch(() => {})
}
