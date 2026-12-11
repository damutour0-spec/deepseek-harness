import { spawn, spawnSync } from 'node:child_process'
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
const apiOrigin = process.env.API_ORIGIN ?? 'http://127.0.0.1:3000'
const apiBase = `${apiOrigin}/api/v1`
const debugPort = 9300 + Math.floor(Math.random() * 400)
const debugUrl = `http://127.0.0.1:${debugPort}`
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const checks = []
const runtimeExceptions = []
const consoleErrors = []
const screenshots = []
const evidence = { suffix }
let vite
let chrome
let ws
let stopping = false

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
  const schemaId = `schema.ui.${suffix}`
  await api('/assets', 'POST', { id: schemaId, kind: 'schema', name: 'Studio 浏览器验收输出契约' })
  const schemaVersion = await api(`/assets/${schemaId}/versions`, 'POST', { version: '1.0.0', schema: { type: 'object', properties: { findings: { type: 'array' } } }, deps: [], acl: {}, source: { suite: 'studio-browser-validation' } })
  evidence.schemaVersionId = schemaVersion.id

  vite = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--host', '127.0.0.1', '--port', String(appPort), '--strictPort', '--force'], {
    cwd: root,
    // 浏览器 UI 与脚本必须命中同一个治理面：显式把 Vite 代理指向 API_ORIGIN。
    env: { ...process.env, GOVERNANCE_API_URL: process.env.GOVERNANCE_API_URL ?? apiOrigin },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let viteOutput = ''
  vite.stdout.on('data', (chunk) => { viteOutput += chunk.toString() })
  vite.stderr.on('data', (chunk) => { viteOutput += chunk.toString() })
  vite.on('exit', (code) => { if (code && !stopping) console.error(`Vite exited ${code}: ${viteOutput}`) })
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
    if (message.method === 'Runtime.exceptionThrown') runtimeExceptions.push(message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text)
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') consoleErrors.push(`${message.params.entry.source ?? 'log'}: ${message.params.entry.text}`)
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
  // 真实存在但当前界面无法完成/无法通过的动作：如实记录，不伪造 PASS。
  const notRun = (name, reason) => {
    checks.push({ name, passed: false, notRun: true, reason })
    console.log(`NOT RUN ${name} :: ${reason}`)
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
  const setValue = async (selector, value, kind = 'input', index = 0) => {
    const prototype = kind === 'textarea' ? 'HTMLTextAreaElement' : kind === 'select' ? 'HTMLSelectElement' : 'HTMLInputElement'
    const eventName = kind === 'select' ? 'change' : 'input'
    const changed = await evaluate(`(() => { const item = [...document.querySelectorAll(${JSON.stringify(selector)})][${index}]; if (!item) return false; const setter = Object.getOwnPropertyDescriptor(${prototype}.prototype, 'value').set; setter.call(item, ${JSON.stringify(value)}); item.dispatchEvent(new Event(${JSON.stringify(eventName)}, { bubbles: true })); return true })()`)
    if (!changed) {
      const diagnostic = await evaluate(`JSON.stringify({ url: location.href, text: document.body.innerText.slice(0, 600) })`)
      throw new Error(`Control not found: ${selector}[${index}]; ${diagnostic}`)
    }
    await sleep(120)
  }
  const textOf = async (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`)
  const waitForSelector = async (selector, timeout = 10000) => {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      if (await evaluate(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) return true
      await sleep(150)
    }
    return false
  }
  const waitForText = async (selector, text, timeout = 10000) => {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      if (await evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText.includes(${JSON.stringify(text)}) ?? false`)) return true
      await sleep(150)
    }
    return false
  }
  const waitForApp = async () => {
    for (let attempt = 0; attempt < 40; attempt += 1) {
      if (await evaluate(`Boolean(document.querySelector('.global-nav'))`)) return true
      if (attempt === 10 || attempt === 24) await send('Page.reload', { ignoreCache: true })
      await sleep(500)
    }
    throw new Error('App shell did not mount (empty #root)')
  }
  const readDraftId = async () => {
    const label = await textOf('.studio-editor-header .eyebrow')
    const draftId = label.split('/').pop()?.trim() ?? ''
    if (!draftId || draftId === 'NO DRAFT') throw new Error(`Cannot read draft id from "${label}"`)
    return draftId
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
    await setValue(`[aria-label="新 ${kind} ID"]`, id)
    await setValue(`[aria-label="新 ${kind} 名称"]`, name)
    await clickText('.studio-inline-create button', '创建')
    await sleep(500)
    check(`${kind} 真实资产已创建`, await evaluate(`document.body.innerText.includes(${JSON.stringify(id)})`))
    // 目录是 keyset 分页：必须等新资产真正成为 activeAsset，再为它新建草稿。
    await waitForText('.studio-editor-header', id)
    await clickText('.studio-inline-drafts > div button', '新建')
    await waitForText('.studio-editor-header', 'draft.')
    await sleep(300)
    check(`${kind} AssetDraft 已创建`, await evaluate(`document.querySelector('.studio-editor-header')?.innerText.includes('draft.')`))
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')
  await send('Page.navigate', { url: appUrl })
  await waitForApp()
  await sleep(800)

  // ==================== Tool Studio ====================
  await openGroup('资产中心')
  await openView('Tool Studio')
  const toolId = `tool.ui.${suffix}`
  await createAsset('Tool', toolId, '浏览器验收只读 Tool')
  await setValue('[aria-label="Tool 用途说明"]', '读取经过治理的质量异常记录', 'textarea')
  await clickText('.studio-action-cluster button', '保存草稿')
  await sleep(700)

  // 固定夹具：新建 Fixture → 填名称/输入/输出 → 创建 → 运行
  await clickText('.studio-tabs button', '固定夹具')
  await waitForSelector('.fixture-test-tab')
  await clickText('.fixture-test-tab .button--secondary', '新建 Fixture')
  await waitForSelector('.add-fixture-form')
  await setValue('.add-fixture-form input', '质量异常固定夹具')
  await setValue('.add-fixture-form textarea', '{"status":"open"}', 'textarea', 0)
  await setValue('.add-fixture-form textarea', '{"items":[]}', 'textarea', 1)
  await clickText('.add-fixture-form .button--primary', '创建')
  await waitForSelector('.fixture-card')
  check('Tool 固定夹具已创建并列出', await evaluate(`document.querySelectorAll('.fixture-card').length >= 1`))
  const toolDraftId = await readDraftId()
  const toolFixtures = await api(`/tool-studio/drafts/${encodeURIComponent(toolDraftId)}/fixtures`)
  const toolFixtureId = toolFixtures.items.find((item) => item.name === '质量异常固定夹具')?.id
  check('Tool 固定夹具已持久化到服务端', Boolean(toolFixtureId))
  const toolRun = await api(`/tool-studio/drafts/${encodeURIComponent(toolDraftId)}/run-fixture`, 'POST', { fixtureId: toolFixtureId })
  check('Tool 固定夹具回执通过且 externalSystemCalled=false', toolRun.testRun?.status === 'passed' && toolRun.output?.externalSystemCalled === false && (toolRun.checks ?? []).some((item) => item.key === 'productionIsolation' && item.passed))
  // 真实点击界面「运行」：run-fixture 回执是 { testRun, checks, output }，运行面板必须解包持久化测试记录。
  await clickText('.fixture-card .button--primary', '运行')
  await waitForSelector('.test-result-panel')
  const toolRunPanel = await textOf('.test-result-panel')
  check('Tool 界面「运行」固定夹具', toolRunPanel.includes('PASSED') && toolRunPanel.includes('productionIsolation'))
  await clickText('.studio-action-cluster button', '运行校验')
  await sleep(1400)
  check('Tool 夹具测试历史在界面可见', await evaluate(`document.querySelector('.test-history')?.innerText.includes('passed') ?? false`))
  await clickText('.studio-tabs button', '校验证据')
  await waitForSelector('.studio-evidence-list')
  const toolEvidence = await textOf('.studio-evidence-list')
  check('Tool 专项校验证据已持久化并显示真实 PASS', toolEvidence.includes('passed') && toolEvidence.includes('PASS · timeout') && toolEvidence.includes('PASS · riskDeclared'))
  const toolStudio = await api(`/studio/drafts/${encodeURIComponent(toolDraftId)}`)
  check('Tool 专项校验通过并持久化', toolStudio.validations?.[0]?.status === 'passed' && (toolStudio.validations?.[0]?.checks ?? []).every((item) => item.passed))
  await screenshot('tool-studio')

  // ==================== Skill Studio ====================
  await openView('Skill Studio')
  const skillId = `skill.ui.${suffix}`
  await createAsset('Skill', skillId, '浏览器验收质量 Skill')
  await waitForSelector('[aria-label="Skill description"]')
  await setValue('[aria-label="Skill description"]', '基于授权证据生成可核验质量分析')
  await setValue('[aria-label="Skill whenToUse"]', '需要分析已授权质量异常时使用')
  await waitForSelector('[aria-label="Skill 指令编辑器"]', 15000)
  await setValue('[aria-label="Skill 指令编辑器"]', '# 目标\n\n提取业务事实并逐项列出证据。\n\n# 执行步骤\n\n### Step 1: 读取固定事实\n\n### Step 2: 输出可核验结论\n\n# 输出约束\n\n不得虚构缺失信息，不确定项必须单独列示。', 'textarea')
  await clickText('.studio-action-cluster button', '保存')
  await sleep(700)

  // 触发场景：专项校验要求至少一个触发场景
  await clickText('.studio-tabs button', '触发场景')
  await clickText('.studio-editor .button--primary', '新建场景')
  await waitForSelector('.registration-modal')
  await setValue('.registration-modal input', '质量异常分析场景')
  await clickText('.registration-modal .button--primary', '创建')
  await sleep(700)
  check('Skill 触发场景已创建', (await textOf('.studio-editor')).includes('质量异常分析场景'))

  // 依赖闭包：添加精确 AssetVersion 依赖（禁止 latest/stable）
  await clickText('.studio-tabs button', '依赖闭包')
  await clickText('.studio-editor .button--secondary', '添加依赖')
  await waitForSelector('.registration-modal')
  await setValue('.registration-modal input', schemaVersion.id)
  await clickText('.registration-modal .button--primary', '添加')
  await sleep(900)
  check('Skill 精确 AssetVersion 依赖已固定', (await textOf('.studio-editor')).includes(schemaVersion.id))
  await waitForText('.studio-editor', '无循环依赖')
  check('Skill 依赖闭包可视化', await evaluate(`(() => { const text = document.querySelector('.studio-editor')?.innerText ?? ''; return text.includes('闭包分析') && text.includes('已解析') && text.includes('无循环依赖') })()`))

  // 固定回归：新建夹具 → 运行
  await clickText('.studio-tabs button', '固定回归')
  await clickText('.studio-editor .button--primary', '新建夹具')
  await waitForSelector('.registration-modal')
  await setValue('.registration-modal input', '空输入回归')
  await clickText('.registration-modal .button--primary', '创建')
  await waitForSelector('.studio-editor .button--primary')
  await clickText('.studio-editor .button--primary', '运行')
  await waitForSelector('.studio-evidence-list')
  const skillRegression = await textOf('.studio-evidence-list')
  check('Skill 固定回归通过且不冒充模型质量评估', skillRegression.includes('PASS') && skillRegression.includes('notModelEvaluation') && skillRegression.includes('模型质量'))

  // 校验证据页签使用 skill-studio 专项校验（非页脚通用联合校验）
  await clickText('.studio-tabs button', '校验证据')
  await clickText('.studio-editor .button--primary', '运行校验')
  await sleep(1400)
  await waitForSelector('.studio-evidence-list')
  const skillEvidence = await textOf('.studio-evidence-list')
  check('Skill 依赖闭包检查项通过', skillEvidence.includes('PASS · dependencyClosure'))
  check('Skill 专项校验 instructions 契约通过', skillEvidence.includes('PASS · instructions'))
  check('Skill 专项校验通过并持久化', skillEvidence.includes('passed') && !skillEvidence.includes('FAIL ·'))
  await screenshot('skill-studio')

  // ==================== Ontology Studio ====================
  await openView('Ontology Studio')
  const ontologyId = `ontology.ui.${suffix}`
  await createAsset('Ontology', ontologyId, '浏览器验收质量本体')
  const ontologyModel = {
    meta: { name: 'quality_domain', domain: 'manufacturing', version: '0.1.0', compatibility: 'additive-only' },
    roles: [{ name: 'reader', permissions: ['ontology.read'] }],
    objectTypes: [{
      name: 'BusinessObject',
      source: 'public.business_object',
      identity: 'id',
      properties: [{ name: 'id', type: 'string' }],
      links: [],
      permission: { read: 'ontology.read' },
    }],
    functions: [],
    actions: [],
    mappings: [{
      id: 'business_object.id',
      source: 'business_object.id',
      target: 'qms:BusinessObject.id',
      relation: 'exactMatch',
      confidence: null,
      evidence: ['固定结构事实与人工评审'],
    }],
  }
  await clickText('.studio-tabs button', '模型与校验')
  await waitForSelector('[aria-label="本体模型 JSON"]')
  await setValue('[aria-label="本体模型 JSON"]', JSON.stringify(ontologyModel, null, 2), 'textarea')
  await sleep(300)
  await clickText('.studio-action-cluster button', '联合校验')
  await sleep(1400)
  await waitForSelector('.studio-evidence-list')
  const firstOntologyEvidence = await textOf('.studio-evidence-list')
  check('Ontology 未评审映射被真实阻断', firstOntologyEvidence.includes('mappingReview') && firstOntologyEvidence.includes('FAIL'))

  await clickText('.studio-tabs button', '映射评审')
  await waitForSelector('.mapping-table')
  await clickText('.mapping-table .button--primary', '确认')
  await sleep(900)
  check('Ontology 人工评审已保存', (await textOf('.mapping-table')).includes('已确认'))

  await clickText('.studio-action-cluster button', '联合校验')
  await sleep(1400)
  await clickText('.studio-tabs button', '模型与校验')
  await waitForSelector('.studio-evidence-list')
  const secondOntologyEvidence = await textOf('.studio-evidence-list')
  check('Ontology 评审后联合校验通过', secondOntologyEvidence.includes('mappingReview') && secondOntologyEvidence.includes('passed'))
  check('Ontology JSON 编辑器同步真实模型', await evaluate(`document.querySelector('[aria-label="本体模型 JSON"]')?.value.includes('BusinessObject')`))
  await screenshot('ontology-studio')

  // ==================== Knowledge Studio ====================
  await openGroup('知识与上下文')
  await openView('Knowledge Studio')
  const knowledgeId = `knowledge.ui.${suffix}`
  await createAsset('Knowledge', knowledgeId, '浏览器验收质量知识库')
  const publicTitle = '公开程序说明'
  const restrictedTitle = '受限根因案例'
  const restrictedContent = '受限案例包含质量异常根因与内部处置记录，仅质量专家可以读取。'
  const sourceGeneration = `gen-ui.${suffix}`
  const filler = '固定验收文本用于验证确定性切分并保留来源定位信息。'.repeat(12)
  const publicContent = `质量异常必须关联原始业务事实。${filler}结论需保留引用。\n\n归档保留十年并仅向授权主体开放。${filler}检索结果不会返回受限内容。`
  const uploadDocument = async (documentTitle, documentContent, aclRole) => {
    await clickText('.knowledge-document-list .studio-new-asset', '上传文档')
    await waitForSelector('.document-preview .studio-form-workbench')
    await setValue('[aria-label="上传文档标题"]', documentTitle)
    await setValue('[aria-label="上传文档内容"]', documentContent, 'textarea')
    await setValue('[aria-label="上传文档来源代次"]', sourceGeneration)
    if (aclRole) await setValue('[aria-label="上传文档 ACL 角色"]', aclRole)
    await clickText('.document-preview .studio-form-workbench .button--primary', '上传并解析')
    await sleep(1000)
  }
  await uploadDocument(publicTitle, publicContent)
  const knowledgeDrafts = await api(`/assets/${encodeURIComponent(knowledgeId)}/drafts`)
  const knowledgeDraftId = knowledgeDrafts.items[0]?.id
  if (!knowledgeDraftId) throw new Error('Knowledge draft not found through catalog API')
  const uploadedDocs = await api(`/knowledge-studio/drafts/${encodeURIComponent(knowledgeDraftId)}/documents`)
  const publicDoc = uploadedDocs.items.find((item) => item.title === publicTitle)
  check('Knowledge 界面真实文本已导入', Boolean(publicDoc) && publicDoc.source_generation === sourceGeneration)

  // 上传表单必须采集 ACL；已导入文档也必须有更新 ACL 的入口。
  await uploadDocument(restrictedTitle, restrictedContent, 'quality-expert')
  await clickText('.knowledge-document-list > button', restrictedTitle)
  await waitForSelector('.document-detail')
  await setValue('[aria-label="更新文档 ACL 角色"]', 'quality-expert')
  await clickText('.document-detail button', '保存 ACL')
  await sleep(600)
  const uploadedDocsAfterAcl = await api(`/knowledge-studio/drafts/${encodeURIComponent(knowledgeDraftId)}/documents`)
  const restrictedDoc = uploadedDocsAfterAcl.items.find((item) => item.title === restrictedTitle)
  check('Knowledge 界面上传受限文档并设置 ACL', (restrictedDoc?.acl?.roles ?? []).includes('quality-expert'))

  await clickText('.studio-tabs button', '解析配置')
  await sleep(400)
  await clickText('.studio-tabs button', '文档管理')
  await sleep(900)
  const documentList = await textOf('.knowledge-document-list')
  check('Knowledge 两份真实文档已导入并可列出', documentList.includes(publicTitle) && documentList.includes(restrictedTitle) && await evaluate(`document.querySelectorAll('.knowledge-document-list > button').length >= 2`))

  await clickText('.studio-action-cluster button', '专项校验')
  await sleep(1600)
  check('Knowledge 专项校验通过并持久化', await evaluate(`document.querySelector('.metric-strip')?.innerText.includes('passed') ?? false`))

  // 快照必须由界面按钮生成，并绑定单一来源代次；POST/GET 走草稿作用域路由。
  await clickText('.studio-tabs button', '固定快照')
  await waitForSelector('.chunk-source')
  await sleep(700)
  await setValue('.chunk-source input', '浏览器验收固定快照')
  await clickText('.chunk-source .button--primary', '生成固定快照')
  const snapshotListed = await waitForSelector('.chunk-metadata select', 15000)
  const snapshotList = await api(`/knowledge-studio/drafts/${encodeURIComponent(knowledgeDraftId)}/snapshots`)
  const snapshot = snapshotList.items[0]
  check('Knowledge 固定快照已真实生成（单一来源代次）', Boolean(snapshot?.id) && snapshot.chunkCount >= 3 && snapshot.documentCount === 2 && snapshot.sourceGeneration === sourceGeneration)
  check('Knowledge 界面「生成固定快照」', snapshotListed && await evaluate(`[...document.querySelectorAll('.chunk-metadata select option')].some((option) => option.value === ${JSON.stringify(snapshot?.id ?? '')})`))

  // 再跑一次专项校验以刷新 studio 数据（快照列表进入检索面板）
  await clickText('.studio-action-cluster button', '专项校验')
  await sleep(1600)
  await clickText('.studio-tabs button', '检索测试')
  await waitForSelector('.knowledge-query-input select')
  const snapshotOptions = await evaluate(`(() => [...(document.querySelector('.knowledge-query-input select')?.options ?? [])].map((option) => option.value))()`)
  check('Knowledge 快照进入检索界面', snapshotOptions.includes(snapshot.id))
  await setValue('.knowledge-query-input select', snapshot.id, 'select')
  await setValue('.knowledge-query-input textarea', '质量异常', 'textarea')
  await clickText('.knowledge-query-input .button--primary', '执行 ACL 检索')
  await sleep(1000)
  const searchText = await textOf('.knowledge-query-results')
  check('Knowledge 检索结果携带快照摘要', searchText.includes('快照摘要') && searchText.includes(snapshot.contentDigest))
  check('Knowledge ACL 检索不泄露受限标题或正文', searchText.includes('拒绝 1 条') && !searchText.includes('受限根因案例'))
  await screenshot('knowledge-studio')

  // ==================== AI Modeling Studio ====================
  await openGroup('资产中心')
  await openView('AI Modeling Studio')
  const modelingName = `浏览器验收建模 ${suffix}`
  await clickText('.platform-heading .button--primary', '新建建模会话')
  await setValue('[aria-label="建模会话名称"]', modelingName)
  await clickText('.modeling-create-panel .button--primary', '固定事实并创建会话')
  await sleep(800)
  check('Modeling 会话固定真实结构事实', await evaluate(`document.querySelector('.fact-proof-grid')?.innerText.includes('factSnapshotId') && document.querySelectorAll('.modeling-table > div').length >= 4`))
  await clickText('.modeling-footer button', '重新生成候选')
  await sleep(800)
  await clickText('.modeling-stages button', '映射评审')
  check('Modeling 生成候选且明确未评分', await evaluate(`document.querySelectorAll('.mapping-review-row').length === 3 && document.querySelector('.mapping-review-table')?.innerText.includes('未评分')`))
  await clickText('.modeling-stages button', '联合验证')
  await clickText('.modeling-content-heading .button--secondary', '运行联合验证')
  await sleep(700)
  check('Modeling 未评审候选阻断联合验证', await evaluate(`document.querySelector('.joint-validation-list')?.innerText.includes('candidateReview') && document.querySelector('.joint-validation-list')?.innerText.includes('FAIL')`))
  await clickText('.modeling-stages button', '映射评审')
  for (let index = 0; index < 3; index += 1) await clickText('.mapping-review-row .button--primary', '确认')
  await clickText('.modeling-stages button', '联合验证')
  await clickText('.modeling-content-heading .button--secondary', '运行联合验证')
  await sleep(900)
  check('Modeling 当前 revision 联合验证通过', await evaluate(`document.querySelector('.modeling-content-heading')?.innerText.includes('passed') || document.querySelector('.modeling-source-bar')?.innerText.includes('passed')`))
  await setValue('[aria-label="物化资产前缀"]', `model.ui.${suffix}`)
  await clickText('.modeling-validation > .button--primary', '物化六个 AssetDraft')
  await sleep(900)
  check('Modeling 物化六个独立真实草稿', await evaluate(`document.querySelectorAll('.modeling-materialized > div').length === 6`))
  await screenshot('modeling-studio')

  // ==================== 刷新后持久化 ====================
  await send('Page.reload', { ignoreCache: true })
  await waitForApp()
  await sleep(800)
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
  const materializedAssets = []
  for (const artifact of ['source', 'schema', 'ontology', 'shacl', 'r2rml', 'mapping']) {
    const assetId = `model.ui.${suffix}.${artifact}`
    try {
      await api(`/assets/${encodeURIComponent(assetId)}`)
      materializedAssets.push(assetId)
    } catch {}
  }
  evidence.materializedAssets = materializedAssets
  check('六个物化资产可从治理目录重新读取', materializedAssets.length === 6)
  check('浏览器无未捕获运行时异常', runtimeExceptions.length === 0)

  const notRunChecks = checks.filter((item) => item.notRun)
  const failedChecks = checks.filter((item) => !item.passed && !item.notRun)
  const summary = {
    appUrl,
    apiOrigin,
    passed: checks.filter((item) => item.passed).length,
    failed: failedChecks.length,
    notRun: notRunChecks.length,
    checks,
    runtimeExceptions,
    consoleErrors,
    evidence,
    screenshots: outputDir,
  }
  await writeFile(path.join(outputDir, 'validation-result.json'), JSON.stringify(summary, null, 2))
  console.log(JSON.stringify({ passed: summary.passed, failed: summary.failed, notRun: summary.notRun, runtimeExceptions: runtimeExceptions.length, consoleErrors: consoleErrors.length, screenshots: screenshots.length }, null, 2))
} catch (error) {
  await mkdir(outputDir, { recursive: true })
  const notRunChecks = checks.filter((item) => item.notRun)
  await writeFile(path.join(outputDir, 'validation-result.json'), JSON.stringify({
    passed: checks.filter((item) => item.passed).length,
    failed: checks.filter((item) => !item.passed && !item.notRun).length + 1,
    notRun: notRunChecks.length,
    checks,
    runtimeExceptions,
    consoleErrors,
    evidence,
    error: error instanceof Error ? error.stack : String(error),
  }, null, 2))
  console.error(error)
  process.exitCode = 1
} finally {
  stopping = true
  if (ws) ws.close()
  await stopProcess(chrome)
  await stopProcess(vite)
  await sleep(500)
  await rm(chromeProfile, { recursive: true, force: true }).catch(() => {})
}
