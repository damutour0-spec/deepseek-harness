/**
 * B-full 浏览器 e2e（E0 / 固定夹具后端）：真实 Chrome + 真实构建产物 dist/，后端是**进程内 stub**。
 *
 * 为什么用 stub 后端：任务禁止执行真实 Listing/Grant 写、禁止开 MARKET_* 窗口、禁止 SQL 改审批状态；
 * 因此这里只验证“页面 → API 的形状、顺序、错误码展示与入口收窄”，不声称任何生产/真实后端口径。
 * 真实治理面验收另见 docs/ops/four-eye-real-acceptance-card.md（模式 B 人工点击）。
 *
 * 覆盖：
 *   1. SEC 双票审批页：PENDING 列表、类型筛选、详情进度（0/2、1/2、distinct、pendingCode）；
 *   2. 审批资格：申请人自批 → 入口禁用；后端可投 → 二次确认后才 nonce → decide（顺序与请求体断言）；
 *   3. 负向：403 APPROVAL_SOD_VIOLATION、409 APPROVAL_SECOND_APPROVER_REQUIRED、409 APPROVAL_PAYLOAD_MISMATCH；
 *   4. 固定夹具 Listing：创建 → 提交（expectedRevisionDigest）→ 审批状态 → 发布（审批 APPROVED 后才可点）。
 *
 * 运行：node console/scripts/validate-four-eye-ui.mjs（需先 `node scripts/build.mjs` 或 vite build 产出 dist/）
 */
import { createServer } from 'node:http'
import { spawn, spawnSync } from 'node:child_process'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

const root = process.cwd()
const distDir = path.join(root, 'dist')
const outputDir = path.join(root, 'ui-validation', 'b-full-four-eye')
const appPort = Number(process.env.E2E_PORT ?? 7191)
const debugPort = Number(process.env.E2E_DEBUG_PORT ?? 9500 + Math.floor(Math.random() * 300))
const appUrl = `http://127.0.0.1:${appPort}/`
const chromeProfile = path.join(root, '..', '.tmp', `b-full-chrome-${process.pid}`)
const chromePath = process.env.CHROME_PATH ?? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const checks = []
const screenshots = []
const runtimeErrors = []
const apiLog = []
let chrome
let ws
let server

const check = (name, value, extra) => {
  const passed = Boolean(value)
  checks.push({ name, passed, ...(extra === undefined ? {} : { extra }) })
  console.log(`${passed ? 'PASS' : 'FAIL'} ${name}${passed || extra === undefined ? '' : ` :: ${JSON.stringify(extra)}`}`)
  return passed
}

// ============================ stub 后端状态 ============================
const ACTOR = '00001509'
const REQUESTER_OF_LISTING = '00002018'
const LISTING_APPROVAL = 'apr.e2e0001'
const GRANT_APPROVAL = 'apr.e2e0002'
/** 分页用例：120 条夹具审批 + 上面 2 条真实形状 = 122 条，首屏 100 条必须靠 cursor 再取 22 条。 */
const PAGINATION_SYNTHETIC_COUNT = 120

const state = {
  failMode: null,
  nonces: new Map(),
  consumed: new Set(),
  listing: null,
  listings: [],
  /** stub 专用：模拟后端 SEC_APPROVAL_WITHDRAW_ENABLED（默认关）。真实后端开关不受本脚本影响。 */
  withdrawGate: false,
  lastWithdraw: null,
  approvals: {
    [LISTING_APPROVAL]: {
      approvalId: LISTING_APPROVAL, tenantId: 'tenant-a', kind: 'market-listing-review', subjectType: 'LISTING',
      subjectRef: 'lst_e2e0001', status: 'PENDING', activationState: 'N/A',
      requester: { principalId: REQUESTER_OF_LISTING, displayName: '刘国良' },
      payloadHash: 'sha256:E2E_LISTING_PAYLOAD_0001', requiredApproverCount: 2, approvalsReceived: 0,
      createdAt: '2026-12-01T01:45:20.696Z', expiresAt: '2026-12-02T01:45:20.696Z', decidedAt: null,
      decisions: [],
    },
    [GRANT_APPROVAL]: {
      approvalId: GRANT_APPROVAL, tenantId: 'tenant-a', kind: 'market-agent-grant', subjectType: 'GRANT',
      subjectRef: 'agr_e2e0001', status: 'PENDING', activationState: 'N/A',
      requester: { principalId: ACTOR, displayName: '黄国庆' },
      payloadHash: 'sha256:E2E_GRANT_PAYLOAD_0001', requiredApproverCount: 2, approvalsReceived: 1,
      createdAt: '2026-12-01T01:40:00.000Z', expiresAt: '2026-12-02T01:40:00.000Z', decidedAt: null,
      decisions: [{ decisionId: 'ad_e2e_1', approverId: '00001481', decision: 'APPROVE', reason: 'FOUR_EYE', decidedAt: '2026-12-01T01:50:00.000Z' }],
    },
  },
}

// 分页夹具：created_at 都早于上面两条，保证首屏仍能看到 apr.e2e0001/0002。
for (let index = 0; index < PAGINATION_SYNTHETIC_COUNT; index += 1) {
  const seq = String(index + 1).padStart(4, '0')
  const approvalId = `apr.page${seq}`
  state.approvals[approvalId] = {
    approvalId, tenantId: 'tenant-a', kind: 'market-listing-review', subjectType: 'LISTING',
    subjectRef: `lst_page${seq}`, status: 'PENDING', activationState: 'N/A',
    requester: { principalId: REQUESTER_OF_LISTING, displayName: '刘国良' },
    payloadHash: `sha256:E2E_PAGE_PAYLOAD_${seq}`, requiredApproverCount: 2, approvalsReceived: 0,
    createdAt: new Date(Date.UTC(2026, 10, 30, 10, 0, 0) - index * 60_000).toISOString(),
    expiresAt: '2026-12-02T01:45:20.696Z', decidedAt: null, decisions: [],
  }
}

const distinctApprovers = (row) => new Set(row.decisions.filter((d) => d.decision === 'APPROVE').map((d) => d.approverId.trim().toLowerCase())).size
const secondApproverRequired = (row) => row.status === 'PENDING' && row.requiredApproverCount >= 2 && row.approvalsReceived < row.requiredApproverCount

function summary(row) {
  return {
    approvalId: row.approvalId, tenantId: row.tenantId, kind: row.kind, subjectType: row.subjectType, subjectRef: row.subjectRef,
    status: row.status, activationState: row.activationState, requester: row.requester, payloadHashExpected: row.payloadHash,
    requiredApproverCount: row.requiredApproverCount, approvalsReceived: row.approvalsReceived,
    approvalsRemaining: Math.max(row.requiredApproverCount - row.approvalsReceived, 0),
    policyVersion: 'eaagp.listing-review-proposal/v1', expiresAt: row.expiresAt, createdAt: row.createdAt, decidedAt: row.decidedAt,
  }
}

function detail(row) {
  const canDecide = row.status === 'PENDING' && row.requester.principalId !== ACTOR
    && !row.decisions.some((d) => d.approverId === ACTOR)
  // stub 开关默认关：与后端 detail.capabilities.canWithdraw 同口径（开关 AND PENDING AND 申请人本人）。
  const canWithdraw = state.withdrawGate && row.status === 'PENDING' && row.requester.principalId === ACTOR
  return {
    ...summary(row),
    payload: { fixture: true },
    payloadHashCurrent: row.payloadHash,
    payloadHashResult: 'MATCH',
    invalidReason: null,
    decisions: row.decisions.map((d) => ({ ...d })),
    distinctApproverCount: distinctApprovers(row),
    secondApproverRequired: secondApproverRequired(row),
    ...(secondApproverRequired(row) ? { pendingCode: 'APPROVAL_SECOND_APPROVER_REQUIRED' } : {}),
    activationReceipt: null, riskChange: null, diff: null, auditRefs: null,
    capabilities: { canDecide, canWithdraw, requiresNonce: true },
  }
}

function listingView(overrides = {}) {
  const base = state.listing ?? {
    listingId: 'lst_e2e0001', tenantId: 'tenant-a', status: 'DRAFT', currentRevisionNo: 'lrev_001',
    currentRevisionDigest: 'sha256:E2E_REVISION_DIGEST_0001', publisherId: REQUESTER_OF_LISTING,
    title: 'TEST_FIXTURE_FOUR_EYE_20261201', edition: '1.0', summary: 'fixture', domain: 'quality',
    createdAt: '2026-12-01T01:00:00.000Z', updatedAt: '2026-12-01T01:00:00.000Z',
    currentRevision: { revisionNo: 'lrev_001', revisionDigest: 'sha256:E2E_REVISION_DIGEST_0001', status: 'DRAFT', approvalId: null, payloadHash: null },
  }
  return { ...base, ...overrides }
}

const json = (res, status, body) => {
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(payload) })
  res.end(payload)
}
const fail = (res, status, code, message, details) =>
  json(res, status, { error: { code, message, requestId: 'e2e', ...(details === undefined ? {} : { details }) } })

async function readBody(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text) return {}
  try { return JSON.parse(text) } catch { return { raw: text } }
}

const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' }

async function handleApi(req, res, url) {
  const { pathname } = url
  const method = req.method ?? 'GET'
  apiLog.push({ method, path: pathname + (url.search || '') })

  if (method === 'GET' && pathname === '/auth/me') {
    return json(res, 200, { userId: ACTOR, roles: ['mkt-listing-reviewer', 'mkt-grant-approver'], tenantIds: ['tenant-a'], defaultTenantId: 'tenant-a' })
  }
  if (method === 'GET' && pathname === '/api/v1/approvals') {
    const status = url.searchParams.get('status')
    const kind = url.searchParams.get('kind')
    const limitRaw = url.searchParams.get('limit')
    const limit = limitRaw === null ? 50 : Number(limitRaw)
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
      return fail(res, 400, 'APPROVAL_QUERY_INVALID', 'limit must be an integer between 1 and 200')
    }
    let cursor = null
    const cursorRaw = url.searchParams.get('cursor')
    if (cursorRaw) {
      try {
        const parsed = JSON.parse(Buffer.from(cursorRaw, 'base64url').toString('utf8'))
        if (typeof parsed?.c !== 'string' || typeof parsed?.i !== 'string') throw new Error('bad cursor')
        cursor = parsed
      } catch {
        return fail(res, 400, 'APPROVAL_QUERY_INVALID', 'cursor is invalid')
      }
    }
    // 与真实后端同口径：created_at DESC, id DESC；cursor 是 (created_at, id) 的 base64url 不透明游标。
    const rows = Object.values(state.approvals)
      .filter((row) => !status || row.status === status)
      .filter((row) => !kind || row.kind === kind)
      .filter((row) => !cursor || `${row.createdAt}|${row.approvalId}` < `${cursor.c}|${cursor.i}`)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.approvalId.localeCompare(left.approvalId))
    const page = rows.slice(0, limit)
    const nextCursor = rows.length > limit
      ? Buffer.from(JSON.stringify({ c: page[page.length - 1].createdAt, i: page[page.length - 1].approvalId }), 'utf8').toString('base64url')
      : null
    return json(res, 200, { items: page.map(summary), nextCursor })
  }
  const detailMatch = /^\/api\/v1\/approvals\/([^/]+)$/.exec(pathname)
  if (method === 'GET' && detailMatch) {
    const row = state.approvals[decodeURIComponent(detailMatch[1])]
    if (!row) return fail(res, 404, 'APPROVAL_NOT_FOUND', 'approval not found')
    return json(res, 200, detail(row))
  }
  const nonceMatch = /^\/api\/v1\/approvals\/([^/]+)\/decision-nonce$/.exec(pathname)
  if (method === 'POST' && nonceMatch) {
    const row = state.approvals[decodeURIComponent(nonceMatch[1])]
    if (!row) return fail(res, 404, 'APPROVAL_NOT_FOUND', 'approval not found')
    if (state.failMode === 'sod') return fail(res, 403, 'APPROVAL_SOD_VIOLATION', 'requester (or subscription owner) cannot decide this approval')
    if (state.failMode === 'second-approver') return fail(res, 409, 'APPROVAL_SECOND_APPROVER_REQUIRED', 'this approver already approved this approval; a different second approver is required', { requiredApproverCount: 2, reason: 'SAME_APPROVER' })
    const nonce = `NONCE_E2E_${state.nonces.size + 1}`
    state.nonces.set(nonce, { approvalId: row.approvalId, approver: ACTOR })
    return json(res, 200, { approvalId: row.approvalId, nonce, expiresAt: '2026-12-01T02:05:00.000Z' })
  }
  const decideMatch = /^\/api\/v1\/approvals\/([^/]+)\/decide$/.exec(pathname)
  if (method === 'POST' && decideMatch) {
    const row = state.approvals[decodeURIComponent(decideMatch[1])]
    const body = await readBody(req)
    if (!row) return fail(res, 404, 'APPROVAL_NOT_FOUND', 'approval not found')
    const bound = state.nonces.get(body.nonce)
    if (!bound || bound.approvalId !== row.approvalId || bound.approver !== ACTOR) return fail(res, 409, 'APPROVAL_NONCE_INVALID', 'nonce is not valid for this approval and approver')
    if (state.consumed.has(body.nonce)) return fail(res, 409, 'APPROVAL_NONCE_CONSUMED', 'nonce was already consumed')
    if (state.failMode === 'nonce-expired') return fail(res, 409, 'APPROVAL_NONCE_EXPIRED', 'nonce expired; request a new one')
    if (body.expectedPayloadHash !== row.payloadHash) return fail(res, 409, 'APPROVAL_PAYLOAD_MISMATCH', 'expectedPayloadHash does not match the approval', { payloadHashResult: 'MISMATCH' })
    if (state.failMode === 'second-approver') return fail(res, 409, 'APPROVAL_SECOND_APPROVER_REQUIRED', 'a different second approver is required')
    if (row.decisions.some((d) => d.approverId === ACTOR)) return fail(res, 409, 'APPROVAL_SECOND_APPROVER_REQUIRED', 'this approver already approved this approval')
    state.consumed.add(body.nonce)
    row.decisions.push({ decisionId: `ad_e2e_${row.decisions.length + 1}`, approverId: ACTOR, decision: body.decision, reason: body.reason ?? null, decidedAt: '2026-12-01T02:02:00.000Z' })
    const distinct = distinctApprovers(row)
    row.approvalsReceived = body.decision === 'APPROVE' ? distinct : row.approvalsReceived
    row.status = body.decision === 'REJECT' ? 'REJECTED' : distinct >= row.requiredApproverCount ? 'APPROVED' : 'PENDING'
    row.activationState = row.status === 'APPROVED' ? 'ACTIVATION_PENDING' : 'N/A'
    row.decidedAt = row.status === 'PENDING' ? null : '2026-12-01T02:02:00.000Z'
    const pending = secondApproverRequired(row)
    return json(res, 200, {
      approvalId: row.approvalId, status: row.status, decision: body.decision, decidedAt: row.decidedAt, activationState: row.activationState,
      approvalsReceived: row.approvalsReceived, requiredApproverCount: row.requiredApproverCount,
      approvalsRemaining: Math.max(row.requiredApproverCount - row.approvalsReceived, 0), distinctApprovers: distinct,
      secondApproverRequired: pending, ...(pending ? { pendingCode: 'APPROVAL_SECOND_APPROVER_REQUIRED' } : {}),
      effect: { kind: row.kind, subjectRef: row.subjectRef, next: row.status, activationReceiptId: null },
    })
  }
  const withdrawMatch = /^\/api\/v1\/approvals\/([^/]+)\/withdraw$/.exec(pathname)
  if (method === 'POST' && withdrawMatch) {
    const row = state.approvals[decodeURIComponent(withdrawMatch[1])]
    const body = await readBody(req)
    if (!row) return fail(res, 404, 'APPROVAL_NOT_FOUND', 'approval not found')
    // 与后端同序：先开关（409），再鉴权（403），再状态（409）。
    if (!state.withdrawGate) return fail(res, 409, 'APPROVAL_WITHDRAWAL_DISABLED', 'approval withdrawal is disabled (sec.approval.withdraw)')
    if (row.requester.principalId !== ACTOR) return fail(res, 403, 'AUTHZ_DENIED', 'only the requester or a same-tenant holder of mkt.*.manage can withdraw this approval')
    if (row.status !== 'PENDING') return fail(res, 409, 'APPROVAL_NOT_PENDING', `status ${row.status} cannot be withdrawn`)
    state.lastWithdraw = { path: pathname, body }
    row.status = 'REVOKED'
    row.decidedAt = '2026-12-01T02:06:00.000Z'
    return json(res, 200, {
      approvalId: row.approvalId, status: 'REVOKED', idempotentReplay: false,
      withdrawnBy: ACTOR, onBehalfOf: row.requester.principalId, withdrawMode: 'SELF',
    })
  }
  // stub 专用：模拟后端 SEC_APPROVAL_WITHDRAW_ENABLED 开/关（只影响本进程 stub，不触碰真实后端/真实开关）。
  if (method === 'POST' && pathname === '/__stub/withdraw-enable') {
    state.withdrawGate = true
    return json(res, 200, { ok: true, stubOnly: true, withdrawGate: true })
  }
  if (method === 'POST' && pathname === '/__stub/withdraw-disable') {
    state.withdrawGate = false
    return json(res, 200, { ok: true, stubOnly: true, withdrawGate: false })
  }
  if (method === 'POST' && pathname === '/api/v1/market/listings') {
    const body = await readBody(req)
    if (state.failMode === 'window-closed') return fail(res, 403, 'FEATURE_DISABLED', 'market.listing.enabled is off; write APIs are unavailable')
    state.listing = listingView({ title: body.title ?? null, domain: body.domain ?? null })
    state.listings.push(state.listing)
    return json(res, 201, state.listing)
  }
  const listingDetail = /^\/api\/v1\/market\/listings\/([^/]+)$/.exec(pathname)
  if (method === 'GET' && listingDetail) {
    if (!state.listing) return fail(res, 404, 'LISTING_NOT_FOUND', 'listing not found')
    return json(res, 200, state.listing)
  }
  const submitMatch = /^\/api\/v1\/market\/listings\/([^/]+)\/revisions\/([^/]+)\/submit$/.exec(pathname)
  if (method === 'POST' && submitMatch) {
    const body = await readBody(req)
    if (!state.listing) return fail(res, 404, 'LISTING_NOT_FOUND', 'listing not found')
    if (body.expectedRevisionDigest !== state.listing.currentRevision.revisionDigest) {
      return fail(res, 409, 'REVISION_CAS_CONFLICT', 'expectedRevisionDigest does not match the current draft')
    }
    state.listing = listingView({
      status: 'IN_REVIEW',
      currentRevision: { revisionNo: 'lrev_001', revisionDigest: state.listing.currentRevision.revisionDigest, status: 'SUBMITTED', approvalId: LISTING_APPROVAL, payloadHash: state.approvals[LISTING_APPROVAL].payloadHash },
    })
    state.approvals[LISTING_APPROVAL].subjectRef = state.listing.listingId
    return json(res, 202, state.listing)
  }
  const publishMatch = /^\/api\/v1\/market\/listings\/([^/]+)\/publish$/.exec(pathname)
  if (method === 'POST' && publishMatch) {
    if (!state.listing) return fail(res, 404, 'LISTING_NOT_FOUND', 'listing not found')
    const approval = state.approvals[LISTING_APPROVAL]
    if (state.listing.status !== 'IN_REVIEW') return fail(res, 409, 'LISTING_NOT_PUBLISHABLE', `listing status ${state.listing.status} is not IN_REVIEW`)
    if (approval.status !== 'APPROVED') return fail(res, 409, 'LISTING_APPROVAL_NOT_APPROVED', 'the linked SEC approval is not APPROVED')
    state.listing = listingView({ status: 'PUBLISHED' })
    return json(res, 200, state.listing)
  }
  // e2e 专用：把 Listing 审批置为 APPROVED（模拟第二位真人 00001481 的第二票），
  // 仅存在于本 stub；浏览器流程里不通过 UI 投票，避免伪造“第二人点击”。
  if (method === 'POST' && pathname === '/__stub/approve-listing') {
    const approval = state.approvals[LISTING_APPROVAL]
    approval.decisions = [
      { decisionId: 'ad_e2e_1', approverId: ACTOR, decision: 'APPROVE', reason: 'FOUR_EYE', decidedAt: '2026-12-01T02:02:00.000Z' },
      { decisionId: 'ad_e2e_2', approverId: '00001481', decision: 'APPROVE', reason: 'FOUR_EYE', decidedAt: '2026-12-01T02:03:00.000Z' },
    ]
    approval.approvalsReceived = 2
    approval.status = 'APPROVED'
    approval.activationState = 'ACTIVATION_PENDING'
    approval.decidedAt = '2026-12-01T02:03:00.000Z'
    return json(res, 200, { ok: true, stubOnly: true })
  }
  // 其余未接入页面：返回空集合，避免无关页面用错误块干扰本次断言（不影响被断言的路径）
  if (method === 'GET' && pathname.startsWith('/api/')) {
    return json(res, 200, { items: [], nextCursor: null })
  }
  return fail(res, 404, 'NOT_FOUND', `no stub route for ${method} ${pathname}`)
}

async function handleStatic(res, pathname) {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
  const filePath = path.join(distDir, relative)
  if (!filePath.startsWith(distDir)) {
    res.writeHead(403); res.end('forbidden'); return
  }
  try {
    const content = await readFile(filePath)
    res.writeHead(200, { 'content-type': mime[path.extname(filePath)] ?? 'application/octet-stream', 'content-length': content.length })
    res.end(content)
  } catch {
    res.writeHead(404); res.end('not found')
  }
}

// ============================ e2e 主体 ============================
try {
  await mkdir(outputDir, { recursive: true })
  server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', appUrl)
    try {
      if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/auth/') || url.pathname.startsWith('/__stub/')) {
        return await handleApi(req, res, url)
      }
      return await handleStatic(res, url.pathname)
    } catch (error) {
      fail(res, 500, 'STUB_ERROR', error instanceof Error ? error.message : String(error))
    }
  })
  await new Promise((resolve) => server.listen(appPort, '127.0.0.1', resolve))
  console.log(`stub server ${appUrl}`)

  chrome = spawn(chromePath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--no-proxy-server', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${chromeProfile}`, '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' })
  let pages
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      pages = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()
      if (pages.some((page) => page.type === 'page')) break
    } catch { /* chrome not ready */ }
    await sleep(250)
  }
  const page = pages?.find((item) => item.type === 'page')
  if (!page) throw new Error('no Chrome page target')
  ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })

  let sequence = 0
  const pendingCalls = new Map()
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data)
    if (message.id && pendingCalls.has(message.id)) {
      const { resolve, reject } = pendingCalls.get(message.id)
      pendingCalls.delete(message.id)
      if (message.error) reject(new Error(message.error.message))
      else resolve(message.result)
      return
    }
    if (message.method === 'Runtime.exceptionThrown') runtimeErrors.push(message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text)
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') runtimeErrors.push(message.params.entry.text)
  }
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence
    pendingCalls.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
    return result.result.value
  }
  const waitFor = async (expression, label, attempts = 60) => {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (await evaluate(expression)) return true
      await sleep(200)
    }
    throw new Error(`timeout: ${label} :: ${await evaluate('document.body.innerText.slice(0,800)')}`)
  }
  const clickText = async (selector, text) => evaluate(`(() => {
    const node = [...document.querySelectorAll(${JSON.stringify(selector)})].find((item) => item.textContent.trim().startsWith(${JSON.stringify(text)}));
    if (!node) throw new Error('not found: ' + ${JSON.stringify(text)});
    node.click(); return true;
  })()`)
  const clickContains = async (selector, text) => evaluate(`(() => {
    const node = [...document.querySelectorAll(${JSON.stringify(selector)})].find((item) => item.textContent.includes(${JSON.stringify(text)}));
    if (!node) throw new Error('not found: ' + ${JSON.stringify(text)});
    node.click(); return true;
  })()`)
  const clickButton = async (label) => evaluate(`(() => {
    const buttons = [...document.querySelectorAll('button')];
    const exact = buttons.find((item) => item.textContent.trim() === ${JSON.stringify(label)});
    const partial = exact ?? buttons.find((item) => item.textContent.includes(${JSON.stringify(label)}));
    if (!partial) throw new Error('button not found: ' + ${JSON.stringify(label)});
    if (partial.disabled) throw new Error('button disabled: ' + ${JSON.stringify(label)});
    partial.click(); return true;
  })()`)
  const buttonDisabled = async (label) => evaluate(`(() => {
    const buttons = [...document.querySelectorAll('button')];
    const node = buttons.find((item) => item.textContent.includes(${JSON.stringify(label)}));
    return node ? node.disabled : null;
  })()`)
  /** 错误后确认面板保持打开（需显式取消）：e2e 里点“取消”再继续。 */
  const dismissDialog = async () => {
    const open = await evaluate(`document.querySelector('[role="dialog"]') !== null`)
    if (open) {
      await clickButton('取消')
      await waitFor(`document.querySelector('[role="dialog"]') === null`, 'dialog dismissed')
    }
  }
  const refreshProgress = async () => {
    await clickButton('刷新进度')
    await sleep(350)
  }
  const screenshot = async (name) => {
    const file = `${String(screenshots.length + 1).padStart(2, '0')}-${name}.png`
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(outputDir, file), Buffer.from(result.data, 'base64'))
    screenshots.push(file)
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Log.enable')
  await send('Page.navigate', { url: appUrl })
  await waitFor(`document.querySelectorAll('.global-nav button').length === 5`, 'app shell')
  check('构建产物可加载（dist + 5 个导航分组）', true)

  // ---------- SEC 双票审批页 ----------
  await clickText('.global-nav button', '任务、岗位与发布')
  await sleep(300)
  await clickText('.workspace-nav nav button', 'SEC 双票审批')
  await waitFor(`document.querySelector('.main-stage')?.dataset.currentView === 'sec-approvals'`, 'sec-approvals view')
  await waitFor(`document.body.innerText.includes('apr.e2e0001') && document.body.innerText.includes('apr.e2e0002')`, 'PENDING list')
  check('SEC 页渲染 PENDING 列表（两种 kind）', await evaluate(`document.body.innerText.includes('market-listing-review') && document.body.innerText.includes('market-agent-grant')`))
  check('列表展示 四眼进度（0/2 与 1/2）', await evaluate(`document.body.innerText.includes('进度 0/2') && document.body.innerText.includes('进度 1/2')`))
  await screenshot('sec-approvals-list')

  // ---------- 分页：>100 条审批（后端 limit + nextCursor；没有 offset） ----------
  check('首屏按 limit=100 请求列表且不带 cursor', apiLog.some((entry) => entry.path.startsWith('/api/v1/approvals?')
    && entry.path.includes('limit=100') && !entry.path.includes('cursor=')))
  check('首屏只加载 100 条并展示「加载更多」', await evaluate(`document.querySelector('[data-testid="approval-list-progress"]')?.textContent.includes('已加载 100 条') === true && document.querySelector('[data-testid="load-more"]') !== null`))
  await clickButton('加载更多')
  await waitFor(`document.querySelector('[data-testid="approval-list-progress"]')?.textContent.includes('已加载 122 条')`, 'pagination loaded all')
  check('加载更多带 cursor 且保持 limit=100/status=PENDING', apiLog.some((entry) => entry.path.startsWith('/api/v1/approvals?')
    && entry.path.includes('cursor=') && entry.path.includes('limit=100') && entry.path.includes('status=PENDING')))
  check('翻页结束后 nextCursor=null（没有更多）', await evaluate(`document.querySelector('[data-testid="load-more"]') === null && document.querySelector('[data-testid="approval-list-progress"]').textContent.includes('没有更多了')`))
  check('累计 122 条且 approvalId 无重复（去重 + 服务端顺序）', await evaluate(`(() => {
    const ids = [...document.querySelectorAll('.task-list button .task-item-top code')].map((node) => node.textContent);
    return ids.length === 122 && new Set(ids).size === 122;
  })()`))
  await screenshot('sec-approvals-pagination')

  // 类型筛选：只留 grant
  await evaluate(`(() => {
    const select = document.querySelector('select[aria-label="审批类型筛选"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, 'market-agent-grant');
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`)
  await sleep(400)
  check('类型筛选会按 kind 重新请求', apiLog.some((entry) => entry.path.includes('kind=market-agent-grant')))
  check('筛选后 grant 审批仍在列表', await evaluate(`document.body.innerText.includes('apr.e2e0002')`))

  // 选中 grant 审批（申请人是当前身份）：审批资格应被前端收窄
  await clickContains('.task-list button', 'apr.e2e0002')
  await waitFor(`document.body.innerText.includes('APPROVAL_SOD_VIOLATION')`, 'sod blocker')
  check('申请人自批：前端显示 APPROVAL_SOD_VIOLATION 且投票入口禁用', await buttonDisabled('投 APPROVE') === true)
  await screenshot('sec-approvals-sod-blocked')

  // 切回全部类型，选中 listing 审批
  await evaluate(`(() => {
    const select = document.querySelector('select[aria-label="审批类型筛选"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(select, 'ALL');
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`)
  await sleep(400)
  await clickContains('.task-list button', 'apr.e2e0001')
  await waitFor(`document.body.innerText.includes('tenant-a') && document.body.innerText.includes('00002018')`, 'listing approval detail')
  check('详情展示 payloadHash / 申请人 / 进度', await evaluate(`document.body.innerText.includes('sha256:E2E_LISTING_PAYLOA') && document.body.innerText.includes('00002018') && document.body.innerText.includes('0/2')`))

  // 负向 1：后端 403 APPROVAL_SOD_VIOLATION（前端看不出原因，但必须原样展示）
  state.failMode = 'sod'
  await clickButton('投 APPROVE')
  await waitFor(`document.querySelector('[role="dialog"]') !== null`, 'confirm dialog')
  check('点 APPROVE 先出二次确认面板（未确认前不发请求）', apiLog.filter((entry) => entry.path.endsWith('/decision-nonce')).length >= 0 && await evaluate(`document.querySelector('[role="dialog"]')?.textContent.includes('payloadHashExpected')`))
  const nonceCallsBefore = apiLog.filter((entry) => entry.path.endsWith('/decision-nonce')).length
  check('二次确认前没有 nonce 请求', nonceCallsBefore === 0, nonceCallsBefore)
  await screenshot('sec-approvals-confirm')
  await clickButton('确认投出 APPROVE')
  await waitFor(`document.querySelector('[data-error-code]')?.getAttribute('data-error-code') === 'APPROVAL_SOD_VIOLATION'`, 'sod error code')
  check('展示 403 APPROVAL_SOD_VIOLATION 错误码与 SoD 指引', await evaluate(`document.body.innerText.includes('403 职责分离') && document.body.innerText.includes('请由另一位具备该类型审批角色的审批人投票')`))
  await screenshot('sec-approvals-sod-403')
  await dismissDialog()

  // 负向 2：payloadHash 不匹配（页面持有旧 hash，后端已变 → 409）
  state.failMode = null
  await refreshProgress()
  await waitFor(`![...document.querySelectorAll('button')].find((item) => item.textContent.includes('投 APPROVE'))?.disabled`, 'approve enabled after sod error')
  await clickButton('投 APPROVE')
  await waitFor(`document.querySelector('[role="dialog"]') !== null`, 'confirm dialog 2')
  state.approvals[LISTING_APPROVAL].payloadHash = 'sha256:E2E_PAYLOAD_CHANGED'
  await clickButton('确认投出 APPROVE')
  await waitFor(`document.querySelector('[data-error-code]')?.getAttribute('data-error-code') === 'APPROVAL_PAYLOAD_MISMATCH'`, 'payload mismatch code')
  check('展示 409 APPROVAL_PAYLOAD_MISMATCH（payloadHash 不匹配）', await evaluate(`document.body.innerText.includes('409 payloadHash 不匹配')`))
  await screenshot('sec-approvals-payload-mismatch')
  await dismissDialog()
  state.approvals[LISTING_APPROVAL].payloadHash = 'sha256:E2E_LISTING_PAYLOAD_0001'
  await refreshProgress()

  // 负向 3：同人第二票 → 409 SECOND_APPROVER_REQUIRED（在 nonce 阶段被拒）
  state.failMode = 'second-approver'
  if (await buttonDisabled('投 APPROVE') === false) {
    await clickButton('投 APPROVE')
    await waitFor(`document.querySelector('[role="dialog"]') !== null`, 'confirm dialog 3')
    await clickButton('确认投出 APPROVE')
    await waitFor(`document.querySelector('[data-error-code]')?.getAttribute('data-error-code') === 'APPROVAL_SECOND_APPROVER_REQUIRED'`, 'second approver code')
    check('展示 409 APPROVAL_SECOND_APPROVER_REQUIRED（换人指引）', await evaluate(`document.body.innerText.includes('409 需要不同的第二审批人')`))
    await screenshot('sec-approvals-second-approver')
    await dismissDialog()
  } else {
    check('同人第二票：前端已禁用入口（后端 409 由单测覆盖）', true)
  }
  state.failMode = null

  // 正向：第 1 票 APPROVE → PENDING + 1/2 + pendingCode
  await refreshProgress()
  await clickButton('投 APPROVE')
  await waitFor(`document.querySelector('[role="dialog"]') !== null`, 'confirm dialog 4')
  await clickButton('确认投出 APPROVE')
  await waitFor(`document.querySelector('[data-decision-result]')?.getAttribute('data-decision-result') === 'PENDING'`, 'decision result')
  check('第 1 票成功：状态仍 PENDING，进度 1/2', await evaluate(`document.body.innerText.includes('1/2')`))
  check('第 1 票后展示 pendingCode APPROVAL_SECOND_APPROVER_REQUIRED', await evaluate(`document.body.innerText.includes('APPROVAL_SECOND_APPROVER_REQUIRED')`))
  const decideCalls = apiLog.filter((entry) => entry.path.endsWith('/decide'))
  check('decide 请求已发送（nonce 之后）', decideCalls.length >= 1)
  const nonceIndex = apiLog.findIndex((entry) => entry.path.endsWith('/decision-nonce'))
  const decideIndex = apiLog.findIndex((entry) => entry.path.endsWith('/decide'))
  check('顺序为 decision-nonce → decide', nonceIndex >= 0 && decideIndex > nonceIndex)
  await screenshot('sec-approvals-first-vote')

  // ---------- withdraw：默认关（禁用 + 提示）→ stub 开闸 → 二次确认撤回（E0） ----------
  await clickContains('.task-list button', 'apr.e2e0002')
  await waitFor(`document.querySelector('[data-withdraw-state="disabled"]') !== null`, 'withdraw disabled by default')
  check('默认关闭：撤回入口禁用（后端 capabilities.canWithdraw=false）', (await buttonDisabled('撤回审批')) === true)
  check('默认关闭提示含 APPROVAL_WITHDRAWAL_DISABLED / 默认关 / 身份原因', await evaluate(`(() => {
    const hint = document.querySelector('[data-testid="withdraw-disabled-hint"]');
    return Boolean(hint) && hint.textContent.includes('APPROVAL_WITHDRAWAL_DISABLED') && hint.textContent.includes('默认关') && hint.textContent.includes('申请人');
  })()`))
  check('默认关闭时页面没有发送 /withdraw 请求', apiLog.filter((entry) => entry.method === 'POST' && entry.path.endsWith('/withdraw')).length === 0)
  await screenshot('sec-approvals-withdraw-disabled')

  // stub 专用：模拟后端 SEC_APPROVAL_WITHDRAW_ENABLED 开闸（不影响真实后端开关）
  await fetch(`http://127.0.0.1:${appPort}/__stub/withdraw-enable`, { method: 'POST' })
  await clickButton('刷新进度')
  await waitFor(`document.querySelector('[data-withdraw-state="enabled"]') !== null`, 'withdraw enabled after stub gate')
  check('stub 开闸后撤回入口可用（申请人本人）', (await buttonDisabled('撤回审批')) === false)
  const withdrawPostsBeforeConfirm = apiLog.filter((entry) => entry.method === 'POST' && entry.path.endsWith('/withdraw')).length
  await clickButton('撤回审批')
  await waitFor(`document.querySelector('[role="dialog"][data-withdraw="true"]') !== null`, 'withdraw confirm dialog')
  check('撤回同样需要二次确认（确认前 0 次 /withdraw）', apiLog.filter((entry) => entry.method === 'POST' && entry.path.endsWith('/withdraw')).length === withdrawPostsBeforeConfirm)
  await evaluate(`(() => {
    const input = document.querySelector('input[aria-label="撤回理由"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'E2E 撤回验证');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`)
  await screenshot('sec-approvals-withdraw-confirm')
  await clickButton('确认撤回')
  await waitFor(`document.querySelector('[data-withdraw-result]')?.getAttribute('data-withdraw-result') === 'REVOKED'`, 'withdraw result')
  check('撤回成功：POST …/withdraw 的 body 只带 trim 后的 reason', state.lastWithdraw?.path?.endsWith('/withdraw') === true
    && state.lastWithdraw?.body?.reason === 'E2E 撤回验证')
  check('撤回后审批状态 REVOKED，结果含 withdrawMode=SELF', state.approvals[GRANT_APPROVAL].status === 'REVOKED'
    && (await evaluate(`document.body.innerText.includes('withdrawMode=SELF')`)))
  check('撤回后入口消失（非 PENDING 不再展示撤回）', await evaluate(`document.querySelector('[data-withdraw-state]') === null`))
  await screenshot('sec-approvals-withdrawn')

  // 开关已开但当前身份不是申请人：仍禁用（后端 capability=false，前端只收窄）
  await clickContains('.task-list button', 'apr.e2e0001')
  await waitFor(`document.querySelector('[data-testid="withdraw-button"]') !== null`, 'listing withdraw entry')
  check('开关开启但非申请人：撤回仍禁用（不绕过鉴权）', (await buttonDisabled('撤回审批')) === true)

  // ---------- 固定夹具 Listing 页 ----------
  await clickText('.workspace-nav nav button', 'Listing 固定夹具')
  await waitFor(`document.querySelector('.main-stage')?.dataset.currentView === 'fixture-listing'`, 'fixture-listing view')
  check('夹具页展示固定夹具事实与证据等级 E0', await evaluate(`document.body.innerText.includes('TEST_FIXTURE_FOUR_EYE_20261201') && document.body.innerText.includes('E0')`))
  check('夹具页没有作者编辑输入框', await evaluate(`document.querySelectorAll('input[type="text"], textarea').length === 0`))
  check('创建前：提交/发布均禁用', (await buttonDisabled('提交审核')) === true && (await buttonDisabled('发布 Listing')) === true)
  await screenshot('fixture-listing-initial')

  await clickButton('创建夹具 Listing')
  await waitFor(`document.body.innerText.includes('DRAFT')`, 'listing created')
  // 创建响应先 adopt，随后 GET 详情刷新；等提交按钮真正可用（避免与详情加载竞态）
  await waitFor(`![...document.querySelectorAll('button')].find((item) => item.textContent.includes('提交审核'))?.disabled`, 'submit enabled after create')
  check('创建成功：提交审核可用', (await buttonDisabled('提交审核')) === false)
  await clickButton('提交审核')
  await waitFor(`document.body.innerText.includes('apr.e2e0001')`, 'listing submitted with approval')
  check('提交带 expectedRevisionDigest（stub 已校验 CAS）', state.listing.status === 'IN_REVIEW')
  check('提交后审批 PENDING：发布入口禁用', (await buttonDisabled('发布 Listing')) === true)
  check('夹具页没有投票按钮（投票在 SEC 页）', await evaluate(`![...document.querySelectorAll('button')].some((b) => b.textContent.includes('投 APPROVE'))`))
  await screenshot('fixture-listing-submitted')

  // 第二位真人的第二票不在此页伪造：用 stub 专用端点置 APPROVED，再点“读取审批状态”
  await fetch(`http://127.0.0.1:${appPort}/__stub/approve-listing`, { method: 'POST' })
  await clickButton('读取审批状态')
  // 页面静态说明里始终含 "APPROVED" 字样，不能拿它当状态就绪信号；以「发布入口真的可点」为准
  // （approval detail 已更新为 APPROVED 且 Listing 仍 IN_REVIEW）。
  await waitFor(`![...document.querySelectorAll('button')].find((item) => item.textContent.includes('发布 Listing'))?.disabled`, 'publish enabled after approval approved')
  check('审批 APPROVED 后发布入口放开', (await buttonDisabled('发布 Listing')) === false)
  await clickButton('发布 Listing')
  await waitFor(`document.body.innerText.includes('PUBLISHED')`, 'listing published')
  check('发布成功：Listing PUBLISHED（消费审批事实）', state.listing.status === 'PUBLISHED')
  check('发布请求已发送到真实路径 /publish', apiLog.some((entry) => entry.method === 'POST' && entry.path === '/api/v1/market/listings/lst_e2e0001/publish'))
  await screenshot('fixture-listing-published')

  const failedChecks = checks.filter((item) => !item.passed)
  // 负向用例会得到 403/409，Chrome 会记一条 "Failed to load resource"；这不是 JS 异常。
  const networkNoise = runtimeErrors.filter((entry) => /Failed to load resource/.test(String(entry)))
  const jsErrors = runtimeErrors.filter((entry) => !/Failed to load resource/.test(String(entry)))
  const summaryDoc = {
    kind: 'BROWSER_E2E_WITH_STUB_BACKEND',
    evidenceClass: 'E0（浏览器 + 固定夹具后端；不是真实治理面验收）',
    note: '真实后端验收需两名真人按 docs/ops/four-eye-real-acceptance-card.md 操作；本脚本不断言任何生产状态。',
    appUrl,
    distAssets: (await readFile(path.join(distDir, 'index.html'), 'utf8')).match(/assets\/[^"']+/g) ?? [],
    checks,
    passed: checks.length - failedChecks.length,
    failed: failedChecks.length,
    apiLog,
    secondVoteInStub: 'true（/__stub/approve-listing 直接置 APPROVED；浏览器里没有代替 00001481 点击）',
    runtimeErrors,
    networkNoiseFromNegativeCases: networkNoise,
    jsErrors,
    screenshots,
  }
  await writeFile(path.join(outputDir, 'validation-result.json'), JSON.stringify(summaryDoc, null, 2))
  console.log(JSON.stringify({ passed: summaryDoc.passed, failed: summaryDoc.failed, screenshots: screenshots.length, jsErrors, networkNoise: networkNoise.length }, null, 2))
  if (failedChecks.length) throw new Error(`e2e failed: ${failedChecks.length} checks`)
  if (jsErrors.length) throw new Error(`e2e had JS errors: ${JSON.stringify(jsErrors)}`)
} finally {
  if (ws) { try { ws.close() } catch { /* ignore */ } }
  if (chrome?.pid) {
    if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(chrome.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    else chrome.kill('SIGTERM')
  }
  if (server) await new Promise((resolve) => server.close(resolve))
  await rm(chromeProfile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
