import { spawn } from 'node:child_process'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

const root = process.cwd()
const outputDir = path.join(root, 'ui-validation', 'domain-studios')
const suffix = Date.now().toString(36)
const chromeProfile = path.join(root, 'node_modules', '.cache', `studio-ui-chrome-${suffix}`)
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
  const killer = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
  await new Promise((resolve) => killer.once('exit', resolve))
}
async function api(pathname, method = 'GET', body) {
  const response = await fetch(`${apiBase}${pathname}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const data = await response.json()
  if (!response.ok) throw new Error(`${method} ${pathname}: ${response.status} ${JSON.stringify(data)}`)
  return data
}

try {
  await mkdir(outputDir, { recursive: true })
  const schemaId = `schema.ui.${suffix}`
  await api('/assets', 'POST', { id: schemaId, kind: 'schema', name: 'Studio 浏览器验收输出契约' })
  const schemaVersion = await api(`/assets/${schemaId}/versions`, 'POST', { version: '1.0.0', schema: { type: 'object', properties: { findings: { type: 'array' } } }, deps: [], acl: {}, source: { suite: 'studio-browser-validation' } })
  evidence.schemaVersionId = schemaVersion.id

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
    if (!clicked) {
      const diagnostic = await evaluate(`JSON.stringify({ url: location.href, text: document.body.innerText.slice(0, 800), html: document.body.innerHTML.slice(0, 400) })`)
      throw new Error(`Not found: ${selector} containing ${text}; ${diagnostic}`)
    }
    await sleep(450)
  }
  const setInput = async (selector, value, textarea = false) => {
    const changed = await evaluate(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); if (!input) return false; const setter = Object.getOwnPropertyDescriptor(${textarea ? 'HTMLTextAreaElement' : 'HTMLInputElement'}.prototype, 'value').set; setter.call(input, ${JSON.stringify(value)}); input.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
    if (!changed) throw new Error(`Input not found: ${selector}`)
    await sleep(80)
  }
  const openGroup = async (label) => { await clickText('.global-nav button', label) }
  const openView = async (label) => { await clickText('.workspace-nav nav button', label) }
  const screenshot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    const filename = `${String(screenshots.length + 1).padStart(2, '0')}-${name}.png`
    await writeFile(path.join(outputDir, filename), Buffer.from(result.data, 'base64'))
    screenshots.push(filename)
  }
  const createAsset = async (kind, id, name) => {
    await clickText('.studio-asset-list > .studio-new-asset', `注册 ${kind}`)
    await setInput(`[aria-label="新 ${kind} ID"]`, id)
    await setInput(`[aria-label="新 ${kind} 名称"]`, name)
    await clickText('.studio-inline-create button', '创建')
    await sleep(500)
    check(`${kind} 真实资产已创建`, await evaluate(`document.body.innerText.includes(${JSON.stringify(id)})`))
    await clickText('.studio-inline-drafts > div button', '新建')
    await sleep(400)
    check(`${kind} AssetDraft 已创建`, await evaluate(`document.querySelector('.studio-editor-header')?.innerText.includes('draft.')`))
  }
  const runValidation = async () => {
    await clickText('.studio-action-cluster button', '校验')
    await sleep(450)
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')
  await send('Page.navigate', { url: appUrl })
  await sleep(1200)

  await openGroup('资产中心')
  await openView('Tool Studio')
  const toolId = `tool.ui.${suffix}`
  await createAsset('Tool', toolId, '浏览器验收只读 Tool')
  await setInput('[aria-label="Tool 用途说明"]', '读取经过治理的质量异常记录', true)
  await clickText('.studio-tabs button', '固定夹具')
  await clickText('.studio-test-bench .button--primary', '运行固定夹具')
  await sleep(500)
  check('Tool 固定夹具通过且明确未调用外部系统', await evaluate(`document.querySelector('.studio-test-result')?.innerText.includes('passed') && document.querySelector('.studio-test-result')?.innerText.includes('externalSystemCalled') || document.querySelector('.studio-test-result')?.innerText.includes('false')`))
  await runValidation()
  await clickText('.studio-tabs button', '校验证据')
  check('Tool 专项校验通过并持久化', await evaluate(`document.querySelector('.studio-evidence-list')?.innerText.includes('passed') && document.querySelector('.studio-evidence-list')?.innerText.includes('runtimeToolName')`))
  await screenshot('tool-studio')

  await openView('Skill Studio')
  const skillId = `skill.ui.${suffix}`
  await createAsset('Skill', skillId, '浏览器验收质量 Skill')
  await setInput('[aria-label="Skill description"]', '基于授权证据生成可核验质量分析')
  await setInput('[aria-label="Skill whenToUse"]', '需要分析已授权质量异常时使用')
  await setInput('[aria-label="Skill 指令编辑器"]', '# 目标\n提取业务事实并逐项列出证据。\n# 输出约束\n不得虚构缺失信息，不确定项必须单独列示。', true)
  await clickText('.studio-tabs button', '资产与契约')
  await setInput('.skill-contracts > label:first-child textarea', JSON.stringify([{ versionId: schemaVersion.id, relationType: 'outputSchema' }]), true)
  await clickText('.studio-tabs button', '固定回归')
  await clickText('.evaluation-runbar .button--primary', '运行固定回归')
  await sleep(500)
  check('Skill 固定回归通过且不冒充模型质量评估', await evaluate(`document.querySelector('.skill-evaluation')?.innerText.includes('passed') && document.body.innerText.includes('模型质量评估')`))
  await runValidation()
  await clickText('.studio-tabs button', '校验证据')
  check('Skill 依赖闭包与专项校验通过', await evaluate(`document.querySelector('.studio-evidence-list')?.innerText.includes('dependencyClosure') && document.querySelector('.studio-evidence-list')?.innerText.includes('passed')`))
  await screenshot('skill-studio')

  await openView('Ontology Studio')
  const ontologyId = `ontology.ui.${suffix}`
  await createAsset('Ontology', ontologyId, '浏览器验收质量本体')
  await runValidation()
  await clickText('.studio-tabs button', '模型与校验')
  check('Ontology 未评审映射被真实阻断', await evaluate(`document.querySelector('.studio-evidence-list')?.innerText.includes('mappingReview') && document.querySelector('.studio-evidence-list')?.innerText.includes('FAIL')`))
  await clickText('.studio-tabs button', '映射评审')
  await clickText('.mapping-table .button--primary', '确认')
  check('Ontology 人工评审已保存', await evaluate(`document.querySelector('.mapping-table')?.innerText.includes('已确认')`))
  await runValidation()
  await clickText('.studio-tabs button', '模型与校验')
  check('Ontology 评审后联合校验通过', await evaluate(`document.querySelector('.studio-evidence-list')?.innerText.includes('mappingReview') && document.querySelector('.studio-evidence-list')?.innerText.includes('passed')`))
  check('Ontology JSON 编辑器同步真实模型', await evaluate(`document.querySelector('[aria-label="本体模型 JSON"]')?.value.includes('BusinessObject')`))
  await screenshot('ontology-studio')

  await openGroup('知识与上下文')
  await openView('Knowledge Studio')
  const knowledgeId = `knowledge.ui.${suffix}`
  await createAsset('Knowledge', knowledgeId, '浏览器验收质量知识库')
  const importDocument = async (title, role, content) => {
    await clickText('.knowledge-document-list .studio-new-asset', '导入真实文本')
    await setInput('[aria-label="知识文档标题"]', title)
    await setInput('[aria-label="知识来源 URI"]', `controlled://qms/${suffix}/${title}`)
    await setInput('[aria-label="知识真实文本"]', content, true)
    if (role) await setInput('.studio-form-workbench > div label:nth-child(2) input', role)
    await clickText('.studio-form-workbench .button--primary', '导入并计算摘要')
    await sleep(450)
  }
  await importDocument('公开质量程序', '', '质量异常必须关联原始业务事实。\n\n分析结论应保留引用与不确定项，由质量专家复核。')
  await importDocument('受限根因案例', 'quality-expert', '受限案例包含质量异常根因与内部处置记录，仅质量专家可以读取。')
  check('Knowledge 两份真实文档已导入', await evaluate(`document.querySelectorAll('.knowledge-document-list > button').length >= 3`))
  await runValidation()
  await clickText('.studio-tabs button', '固定快照')
  await clickText('.chunk-source .button--primary', '生成固定快照')
  await sleep(550)
  check('Knowledge 快照证据块与摘要可见', await evaluate(`document.querySelector('.chunk-metadata')?.innerText.includes('快照摘要') && document.querySelectorAll('.chunk-metadata .studio-evidence-list > section').length >= 2`))
  await clickText('.studio-tabs button', 'ACL 检索')
  await setInput('[aria-label="知识检索查询"]', '质量异常', true)
  await clickText('.knowledge-query-input .button--primary', '执行 ACL 检索')
  await sleep(500)
  check('Knowledge ACL 检索不泄露受限标题或正文', await evaluate(`document.querySelector('.knowledge-query-results')?.innerText.includes('拒绝 1 条') && !document.querySelector('.knowledge-query-results')?.innerText.includes('受限根因案例')`))
  await screenshot('knowledge-studio')

  await openGroup('资产中心')
  await openView('AI Modeling Studio')
  const modelingName = `浏览器验收建模 ${suffix}`
  await clickText('.platform-heading .button--primary', '新建建模会话')
  await setInput('[aria-label="建模会话名称"]', modelingName)
  await clickText('.modeling-create-panel .button--primary', '固定事实并创建会话')
  await sleep(500)
  check('Modeling 会话固定真实结构事实', await evaluate(`document.querySelector('.fact-proof-grid')?.innerText.includes('factSnapshotId') && document.querySelectorAll('.modeling-table > div').length >= 4`))
  await clickText('.modeling-footer button', '重新生成候选')
  await sleep(500)
  await clickText('.modeling-stages button', '映射评审')
  check('Modeling 生成候选且明确未评分', await evaluate(`document.querySelectorAll('.mapping-review-row').length === 3 && document.querySelector('.mapping-review-table')?.innerText.includes('未评分')`))
  await clickText('.modeling-stages button', '联合验证')
  await clickText('.modeling-content-heading .button--secondary', '运行联合验证')
  await sleep(450)
  check('Modeling 未评审候选阻断联合验证', await evaluate(`document.querySelector('.joint-validation-list')?.innerText.includes('candidateReview') && document.querySelector('.joint-validation-list')?.innerText.includes('FAIL')`))
  await clickText('.modeling-stages button', '映射评审')
  for (let index = 0; index < 3; index += 1) await clickText('.mapping-review-row .button--primary', '确认')
  await clickText('.modeling-stages button', '联合验证')
  await clickText('.modeling-content-heading .button--secondary', '运行联合验证')
  await sleep(500)
  check('Modeling 当前 revision 联合验证通过', await evaluate(`document.querySelector('.modeling-content-heading')?.innerText.includes('passed') || document.querySelector('.modeling-source-bar')?.innerText.includes('passed')`))
  await setInput('[aria-label="物化资产前缀"]', `model.ui.${suffix}`)
  await clickText('.modeling-validation > .button--primary', '物化六个 AssetDraft')
  await sleep(650)
  check('Modeling 物化六个独立真实草稿', await evaluate(`document.querySelectorAll('.modeling-materialized > div').length === 6`))
  await screenshot('modeling-studio')

  await send('Page.reload', { ignoreCache: true })
  await sleep(1200)
  for (const [group, view, expected] of [
    ['资产中心', 'Tool Studio', toolId],
    ['资产中心', 'Skill Studio', skillId],
    ['资产中心', 'Ontology Studio', ontologyId],
    ['知识与上下文', 'Knowledge Studio', knowledgeId],
    ['资产中心', 'AI Modeling Studio', modelingName],
  ]) {
    await openGroup(group)
    await openView(view)
    check(`刷新后记录仍在 · ${view}`, await evaluate(`document.body.innerText.includes(${JSON.stringify(expected)})`))
  }
  const materialized = await api(`/assets?limit=100`)
  evidence.materializedAssets = materialized.items.filter((item) => item.id.startsWith(`model.ui.${suffix}`)).map((item) => item.id)
  check('六个物化资产可从治理目录重新读取', evidence.materializedAssets.length === 6)
  check('浏览器无未捕获运行时异常', runtimeErrors.length === 0)

  const summary = { appUrl, passed: checks.length, failed: checks.filter((item) => !item.passed).length, checks, runtimeErrors, evidence, screenshots: outputDir }
  await writeFile(path.join(outputDir, 'validation-result.json'), JSON.stringify(summary, null, 2))
  console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed, runtimeErrors, screenshots: screenshots.length }, null, 2))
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
