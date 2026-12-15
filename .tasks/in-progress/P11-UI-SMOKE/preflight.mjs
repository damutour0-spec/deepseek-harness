#!/usr/bin/env node
// P11-139 lab/integration 只读预检骨架 (NOT production, NOT acceptance).
// - 仅 GET；不创建/装载/终止/修改任何对象。
// - 不调用写接口；仅在 /auth/me 成功且为人类/dev 身份（无 nodeId/serviceId）时才 GET Manifest，
//   避免非 humanRead 路径把首次取 Manifest 的会话置为 LOADING（写副作用）。
// - 输出前递归脱敏 nonce/token/cookie/secret/password；不输出请求头/环境变量。
// - 仍然需要人工复核后再归档到 .tasks/in-progress/P11-UI-SMOKE/。
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

const REDACTED = '[REDACTED_NONCE]'
const SECRET_KEY_RE = /nonce/i
const SECRET_VALUE_KEY_RE = /(authorization|cookie|password|secret|token)/i

export function sanitize(value) {
  if (Array.isArray(value)) return value.map((item) => sanitize(item))
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [key, item] of Object.entries(value)) {
    if (SECRET_KEY_RE.test(key)) {
      out[key] = item === undefined || item === null || item === '' ? item : REDACTED
    } else if (SECRET_VALUE_KEY_RE.test(key)) {
      out[key] = item === undefined || item === null || item === '' ? item : '[REDACTED]'
    } else {
      out[key] = sanitize(item)
    }
  }
  return out
}

function parseArgs(argv) {
  const args = {
    base: process.env.LAB_GOVERNANCE_URL ?? '',
    tenant: '',
    resource: '',
    statuses: 'READY,DEGRADED_READY,LOAD_FAILED',
    out: '',
    envTag: 'unspecified',
    timeoutMs: 10000,
    maxSessions: 5,
    cookieEnv: 'LAB_COOKIE',
  }
  for (let index = 2; index < argv.length; index += 1) {
    const key = argv[index]
    const next = argv[index + 1]
    const take = () => { index += 1; return next ?? '' }
    if (key === '--base') args.base = take()
    else if (key === '--tenant') args.tenant = take()
    else if (key === '--resource') args.resource = take()
    else if (key === '--statuses') args.statuses = take()
    else if (key === '--out') args.out = take()
    else if (key === '--env-tag') args.envTag = take()
    else if (key === '--timeout-ms') args.timeoutMs = Number(take())
    else if (key === '--max-sessions') args.maxSessions = Number(take())
    else if (key === '--cookie-env') args.cookieEnv = take()
    else if (key === '--help' || key === '-h') {
      console.log('Usage: node preflight.mjs --base <lab-url> [--tenant <id>] [--resource <resourceId>] [--out <file>]')
      console.log('Env: LAB_GOVERNANCE_URL (base), LAB_COOKIE (optional SSO session cookie; never committed)')
      process.exit(0)
    }
  }
  args.timeoutMs = Number.isFinite(args.timeoutMs) && args.timeoutMs > 0 ? args.timeoutMs : 10000
  args.maxSessions = Number.isFinite(args.maxSessions) && args.maxSessions > 0 ? Math.floor(args.maxSessions) : 5
  return args
}

function stripCredentials(base) {
  try {
    const url = new URL(base)
    url.username = ''
    url.password = ''
    return url.toString().replace(/\/$/, '')
  } catch {
    return String(base ?? '').replace(/\/$/, '')
  }
}

function headersFor(cookie) {
  const headers = { accept: 'application/json' }
  if (cookie) headers.cookie = cookie
  return headers
}

async function readResponse(response) {
  const text = await response.text()
  let body = null
  try { body = text ? JSON.parse(text) : null } catch { body = { text: text.slice(0, 500) } }
  return { status: response.status, ok: response.ok, body }
}

function errorSummary(response) {
  const body = response.body && typeof response.body === 'object' ? response.body : null
  const err = body?.error
  if (err && typeof err === 'object') {
    return {
      code: typeof err.code === 'string' ? err.code : null,
      message: typeof err.message === 'string' ? err.message : null,
      requestId: typeof err.requestId === 'string' ? err.requestId : null,
    }
  }
  if (typeof err === 'string') return { code: null, message: err, requestId: null }
  return { code: null, message: null, requestId: null }
}

async function probe(base, pathname, options, cookie) {
  const url = `${base}${pathname}`
  const method = 'GET'
  try {
    const response = await fetch(url, {
      method,
      headers: headersFor(cookie),
      signal: AbortSignal.timeout(options.timeoutMs),
    })
    const parsed = await readResponse(response)
    return {
      path: pathname,
      status: parsed.status,
      ok: parsed.ok,
      body: parsed.body,
      headers: {
        manifestDigest: response.headers.get('x-eaagp-manifest-digest'),
        cacheControl: response.headers.get('cache-control'),
      },
      error: parsed.ok ? null : errorSummary(parsed),
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { path: pathname, status: null, ok: false, body: null, error: { code: 'NETWORK_ERROR', message, requestId: null } }
  }
}

function summarizeSession(session) {
  if (!session || typeof session !== 'object') return session
  return {
    sessionId: session.sessionId ?? null,
    status: session.status ?? null,
    tenantId: session.tenantId ?? null,
    resourceId: session.resourceId ?? null,
    manifestRef: session.manifestRef ?? null,
    expiresAt: session.expiresAt ?? null,
    taskCount: session.taskCount ?? null,
    missing: Array.isArray(session.missing) ? session.missing : undefined,
  }
}

function summarizeDetail(detail) {
  if (!detail || typeof detail !== 'object') return detail
  return {
    sessionId: detail.sessionId ?? null,
    tenantId: detail.tenantId ?? null,
    status: detail.status ?? null,
    role: detail.role ?? null,
    release: detail.release ?? null,
    manifest: detail.manifest
      ? {
          sessionManifestId: detail.manifest.sessionManifestId ?? null,
          digest: detail.manifest.digest ?? null,
          schemaVersion: detail.manifest.schemaVersion ?? null,
          status: detail.manifest.status ?? null,
          signingKeyId: detail.manifest.signingKeyId ?? null,
          issuedAt: detail.manifest.issuedAt ?? null,
          manifest: sanitize(detail.manifest.manifest ?? null),
        }
      : null,
    authorization: detail.authorization
      ? {
          grantId: detail.authorization.grantId ?? null,
          grantStatus: detail.authorization.grantStatus ?? null,
          decision: detail.authorization.decision ?? null,
          decisionMissingReason: detail.authorization.decisionMissingReason ?? null,
        }
      : null,
    node: detail.node
      ? {
          resourceId: detail.node.resourceId ?? null,
          nodeId: detail.node.nodeId ?? null,
          runtimeInstanceId: detail.node.runtimeInstanceId ?? null,
          registrationStatus: detail.node.registrationStatus ?? null,
          attestationDigest: detail.node.attestationDigest ?? null,
          assignment: detail.node.assignment
            ? {
                assignmentId: detail.node.assignment.assignmentId ?? null,
                state: detail.node.assignment.state ?? null,
                desiredReleaseId: detail.node.assignment.desiredReleaseId ?? null,
              }
            : null,
        }
      : null,
    skillLoad: detail.skillLoad
      ? {
          status: detail.skillLoad.status ?? null,
          errorCode: detail.skillLoad.errorCode ?? null,
          receivedAt: detail.skillLoad.receivedAt ?? null,
          loadedCount: Array.isArray(detail.skillLoad.loaded) ? detail.skillLoad.loaded.length : null,
          degraded: detail.skillLoad.degraded ?? [],
          failures: detail.skillLoad.failures ?? [],
          missingReason: detail.skillLoad.missingReason ?? null,
        }
      : null,
    missing: Array.isArray(detail.missing) ? detail.missing : undefined,
  }
}

export async function runPreflight(args) {
  const base = stripCredentials(args.base)
  if (!base) throw new Error('Missing --base (or LAB_GOVERNANCE_URL); refusing to run')
  const cookie = process.env[args.cookieEnv] ?? ''
  const report = {
    generatedAt: new Date().toISOString(),
    environmentTag: args.envTag,
    note: 'LAB/INTEGRATION ONLY - NOT PRODUCTION ACCEPTANCE; read-only GET probe skeleton',
    base,
    cookieProvided: Boolean(cookie),
    checks: {},
    resources: null,
    uiA: { pending: null, byStatus: {} },
    uiB: { list: null, details: [] },
    warnings: [],
  }

  const health = await probe(base, '/healthz', args, cookie)
  report.checks.healthz = { status: health.status, ok: health.ok, error: health.error }
  if (!health.ok) {
    report.warnings.push('healthz not OK; stop further probes')
    return report
  }

  const me = await probe(base, '/auth/me', args, cookie)
  const meBody = me.ok && me.body && typeof me.body === 'object' ? me.body : null
  report.checks.authMe = {
    status: me.status,
    ok: me.ok,
    userId: meBody?.userId ?? null,
    roles: Array.isArray(meBody?.roles) ? meBody.roles : null,
    tenantIds: Array.isArray(meBody?.tenantIds) ? meBody.tenantIds : null,
    defaultTenantId: meBody?.defaultTenantId ?? null,
    error: me.ok ? null : me.error,
  }
  if (!me.ok || !meBody) {
    report.warnings.push('auth/me not OK; refusing session/manifest probes (no cookie or auth mode not ready)')
    return report
  }
  if (meBody.nodeId || meBody.serviceId) {
    report.warnings.push('non-human identity detected; refusing session/manifest probes to avoid LOADING side effects')
    return report
  }

  const tenants = await probe(base, '/auth/tenants', args, cookie)
  report.checks.authTenants = {
    status: tenants.status,
    ok: tenants.ok,
    items: tenants.ok && Array.isArray(tenants.body?.items) ? tenants.body.items : null,
    error: tenants.ok ? null : tenants.error,
  }

  const tenant = (args.tenant || meBody.defaultTenantId || meBody.tenantIds?.[0] || 'default').trim()
  report.tenant = tenant

  const resources = await probe(base, '/api/v1/market/dsh/resources?limit=100', args, cookie)
  report.checks.resources = { status: resources.status, ok: resources.ok, error: resources.ok ? null : resources.error }
  if (resources.ok && Array.isArray(resources.body?.items)) {
    report.resources = {
      count: resources.body.items.length,
      items: resources.body.items.map((item) => ({
        resourceId: item?.resourceId ?? null,
        tenantId: item?.tenantId ?? null,
        nodeId: item?.nodeId ?? null,
        runtimeInstanceId: item?.runtimeInstanceId ?? null,
        displayName: item?.displayName ?? null,
        registrationStatus: item?.registrationStatus ?? null,
        attestationState: item?.attestation?.state ?? null,
        legacyInstance: item?.legacyInstance ?? false,
      })),
    }
  }

  const chosenResource = args.resource
    || (report.resources?.items ?? []).find((item) => item.resourceId && item.tenantId === tenant)?.resourceId
    || (report.resources?.items ?? []).find((item) => item.resourceId)?.resourceId
    || ''
  report.resource = chosenResource || null
  if (!chosenResource) {
    report.warnings.push('no resourceId available (provide --resource or seed F-01); skipping UI-A session probes')
  } else {
    const baseQuery = new URLSearchParams({ resourceId: chosenResource, tenantId: tenant, limit: '100' })
    const pending = await probe(base, `/api/v1/market/sessions?${baseQuery.toString()}`, args, cookie)
    report.uiA.pending = {
      status: pending.status,
      ok: pending.ok,
      error: pending.ok ? null : pending.error,
      items: pending.ok && Array.isArray(pending.body?.items) ? pending.body.items.map(summarizeSession) : null,
      nextCursor: pending.body?.nextCursor ?? null,
    }
    const statuses = String(args.statuses ?? '').split(',').map((item) => item.trim()).filter(Boolean)
    for (const status of statuses) {
      const query = new URLSearchParams(baseQuery)
      query.set('status', status)
      const response = await probe(base, `/api/v1/market/sessions?${query.toString()}`, args, cookie)
      report.uiA.byStatus[status] = {
        status: response.status,
        ok: response.ok,
        error: response.ok ? null : response.error,
        items: response.ok && Array.isArray(response.body?.items) ? response.body.items.map(summarizeSession) : null,
      }
    }

    const manifestIds = new Set()
    for (const item of report.uiA.pending?.items ?? []) if (item.sessionId) manifestIds.add(item.sessionId)
    for (const bucket of Object.values(report.uiA.byStatus)) {
      for (const item of bucket.items ?? []) if (item.sessionId) manifestIds.add(item.sessionId)
    }
    report.uiA.manifests = []
    for (const sessionId of [...manifestIds].slice(0, args.maxSessions)) {
      const response = await probe(base, `/api/v1/market/sessions/${encodeURIComponent(sessionId)}/manifest`, args, cookie)
      report.uiA.manifests.push({
        sessionId,
        status: response.status,
        ok: response.ok,
        error: response.ok ? null : response.error,
        headers: response.headers,
        body: response.ok && response.body && typeof response.body === 'object'
          ? sanitize({
              manifest: response.body.manifest ?? null,
              session: response.body.session ?? null,
              lease: response.body.lease ?? null,
              serverTime: response.body.serverTime ?? null,
            })
          : null,
      })
    }
  }

  const obsList = await probe(base, `/api/v1/tenants/${encodeURIComponent(tenant)}/sessions?limit=100`, args, cookie)
  report.uiB.list = {
    status: obsList.status,
    ok: obsList.ok,
    error: obsList.ok ? null : obsList.error,
    items: obsList.ok && Array.isArray(obsList.body?.items) ? obsList.body.items.map(summarizeSession) : null,
    nextCursor: obsList.body?.nextCursor ?? null,
    ignoredFilters: obsList.body?.ignoredFilters ?? null,
  }
  if (obsList.ok && Array.isArray(obsList.body?.items)) {
    for (const item of obsList.body.items.slice(0, args.maxSessions)) {
      if (!item?.sessionId) continue
      const detail = await probe(base, `/api/v1/tenants/${encodeURIComponent(tenant)}/sessions/${encodeURIComponent(item.sessionId)}`, args, cookie)
      report.uiB.details.push({
        sessionId: item.sessionId,
        status: detail.status,
        ok: detail.ok,
        error: detail.ok ? null : detail.error,
        detail: detail.ok && detail.body && typeof detail.body === 'object' ? sanitize(summarizeDetail(detail.body)) : null,
      })
    }
  }

  return report
}

async function main() {
  const args = parseArgs(process.argv)
  const report = await runPreflight(args)
  const text = `${JSON.stringify(report, null, 2)}\n`
  if (args.out) {
    const target = path.resolve(args.out)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, text, 'utf8')
    console.log(`Wrote sanitized preflight report to ${target}`)
  } else {
    process.stdout.write(text)
  }
  if (!report.checks.healthz?.ok || !report.checks.authMe?.ok) {
    process.exitCode = 1
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`preflight failed: ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}
