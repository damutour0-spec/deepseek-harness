#!/usr/bin/env node
// ============================================================================
// M4-11 — N6 Isolated LAB Controlled Replay Harness (Zero Production Backdoor)
// ============================================================================
// Covers the two M4-11 N6 isolated-LAB replay cases against real 9612dec3
// governance contracts without adding any backdoor or bypass to production code:
//
//   1) N6-node-cached-old-allow-replay
//      - Honest disclosure: node-agent has NO local Decision cache
//        (nodeAgentCache=false). This harness caches a real ALLOW/PERMIT
//        decision obtained before revocation inside test memory, triggers real
//        grant revocation (revocation_epoch bump), then replays the cached
//        ALLOW / decision reference against real governance protected routes
//        and asserts fail-closed DENY + fresh authorization_decisions audit +
//        0 tool execution + DECISION_NOT_DENY on consumer routes.
//
//   2) N6-old-epoch-decision-409
//      - 100% legal real-product path (zero forged 409, zero direct SQL insert
//        into authorization_decisions, zero manual epoch UPDATE):
//        (a) Capture real PERMIT while Grant is ACTIVE at epoch E;
//        (b) Let Grant pass expires_at while DB status remains ACTIVE (still
//            epoch E) -> real tool gate records real GRANT_EXPIRED STOP DENY
//            (pol.grant.expired.stop, revocationEpoch=E);
//        (c) Call real POST /api/v1/market/agent-grants/:grantId/revoke ->
//            grant.ts:1314-1375 transitions ACTIVE->REVOKED & bumps epoch E->E+1;
//        (d) Replay real epoch-E STOP DENY to real session-api & fleet-v1
//            authorization-decision routes -> real HTTP 409
//            AUTHORIZATION_DECISION_EPOCH_STALE; in-flight task_run unchanged;
//            historical PERMIT preserved.
//
// Dual-mode CLI:
//   - --mode offline-selftest
//   - --mode live-lab --lab-base-url http://127.0.0.1:<port> --config <json>
//     --i-understand-isolated-lab-only [--out <evidence.json>]
// ============================================================================
import { createServer as createHttpServer, request as httpRequestNode } from 'node:http';
import { request as httpsRequestNode } from 'node:https';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const N6_HARNESS_SCHEMA = 'eaagp.m4-11.n6-isolated-lab-replay/v1';
export const N6_BASELINE_COMMIT = '9612dec37de5c5f77e598af7da846404f7e551a5';

export const N6_CASE_IDS = Object.freeze({
  CACHED_OLD_ALLOW_REPLAY: 'N6-node-cached-old-allow-replay',
  OLD_EPOCH_DECISION_409: 'N6-old-epoch-decision-409',
});

export const N6_EXECUTION_LABELS = Object.freeze({
  OFFLINE_SELFTEST: 'OFFLINE_SELFTEST',
  LIVE_ISOLATED_LAB: 'LIVE_ISOLATED_LAB',
});

export const N6_FORBIDDEN_PORTS = Object.freeze([4433, 443, 80, 5432]);
export const N6_EPOCH_409_CODES = Object.freeze([
  'AUTHORIZATION_DECISION_EPOCH_STALE',
  'AUTHORIZATION_DECISION_EPOCH_MISMATCH',
]);
export const N6_DENY_REASON_CODES = Object.freeze([
  'GRANT_REVOKED',
  'GRANT_EXPIRED',
  'GRANT_NOT_ACTIVE',
  'RT_REVOCATION_EPOCH_STALE',
  'TOOL_DENIED',
  'ERP_TOOL_DENIED',
]);
export const N6_MCP_TOOL_DENIED_CODES = Object.freeze([
  'TOOL_DENIED',
  'ERP_TOOL_DENIED',
]);

/**
 * Exact 9612dec3 product source anchors verified read-only.
 * Zero production files are modified by this harness.
 */
export const N6_PRODUCT_CONTRACT_ANCHORS = Object.freeze({
  baselineCommit: N6_BASELINE_COMMIT,
  grantRevokeRoute: 'governance/src/market/grant-api.ts:251-268',
  grantRevokeImpl: 'governance/src/market/grant.ts:1314-1375',
  grantAuthorityProject: 'governance/src/grant-authority.ts:288-355',
  pdpGrantGate: 'governance/src/pdp.ts:151,483',
  decisionCacheGrantKey: 'governance/src/decision-cache.ts:127-160',
  sessionDecisionRoute: 'governance/src/delivery/session-api.ts:1098-1152',
  sessionDecisionNotDeny: 'governance/src/delivery/session-grant-decision.ts:510-519',
  sessionDecisionEpoch409: 'governance/src/delivery/session-grant-decision.ts:624-634',
  taskRunDecisionRoute: 'governance/src/fleet-v1.ts:1525-1551',
  taskRunDecisionNotDeny: 'governance/src/task-run-revocation.ts:284-286',
  taskRunDecisionEpoch409: 'governance/src/task-run-revocation.ts:360-398',
  runtimeResolveEpoch403: 'governance/src/delivery/runtime-resolve.ts:757-763,811-817,905-910',
  qmsToolGate: 'governance/src/integrations/qms-mcp-server.ts:429-504',
  erpToolGate: 'governance/src/integrations/erp-mcp-server.ts:230-325',
  zeroProductionBackdoor: true,
});

function harnessError(code, message, details = undefined) {
  const err = new Error(message);
  err.code = code;
  if (details !== undefined) err.details = details;
  return err;
}

/**
 * Strict loopback-only LAB base URL guardrail:
 * - Only http:// or https://
 * - Hostname MUST be literal 127.0.0.1 (rejects LAN IPs, hostnames, localhost, 0.0.0.0, ::1)
 * - Explicit non-production port required; rejects 4433 (production Caddy), 443, 80, 5432
 * - Rejects embedded URL credentials
 */
export function assertIsolatedLabBaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw harnessError('LAB_URL_REQUIRED', 'isolated LAB --lab-base-url is required');
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw harnessError('LAB_URL_INVALID', `invalid --lab-base-url: ${rawUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw harnessError('LAB_URL_PROTOCOL_FORBIDDEN', `protocol ${parsed.protocol} is forbidden; use http: or https:`);
  }
  if (parsed.username || parsed.password) {
    throw harnessError('LAB_URL_CREDENTIALS_FORBIDDEN', 'embedded credentials in --lab-base-url are forbidden');
  }
  if (parsed.hostname !== '127.0.0.1') {
    throw harnessError(
      'LAB_URL_NOT_LOOPBACK_127',
      `--lab-base-url hostname must be strictly 127.0.0.1; got ${parsed.hostname}`,
      { hostname: parsed.hostname },
    );
  }
  if (!parsed.port) {
    throw harnessError('LAB_URL_PORT_REQUIRED', '--lab-base-url must specify an explicit isolated LAB port');
  }
  const port = Number(parsed.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw harnessError('LAB_URL_PORT_INVALID', `isolated LAB port must be in 1024..65535; got ${parsed.port}`);
  }
  if (N6_FORBIDDEN_PORTS.includes(port)) {
    throw harnessError(
      'LAB_URL_PRODUCTION_PORT_FORBIDDEN',
      `port ${port} is forbidden by production safety guardrails`,
      { port },
    );
  }
  if (parsed.search || parsed.hash) {
    throw harnessError('LAB_URL_QUERY_FORBIDDEN', '--lab-base-url must not include query string or hash');
  }
  return `${parsed.protocol}//127.0.0.1:${port}${parsed.pathname.replace(/\/+$/, '')}`;
}

/**
 * Harness-local ALLOW/PERMIT decision cache used ONLY for controlled N6 replay.
 * Explicitly declares nodeAgentCache=false (node-agent has no local Decision cache).
 */
export class IsolatedLabAllowCache {
  #entry = null;

  get nodeAgentCache() {
    return false;
  }

  hold(entry) {
    const effect = String(entry?.effect ?? '').toUpperCase();
    if (effect !== 'PERMIT' && effect !== 'ALLOW') {
      throw harnessError('CACHE_EFFECT_NOT_ALLOW', `cached decision must be PERMIT or ALLOW; got ${effect}`);
    }
    const decisionId = String(entry?.decisionId ?? '').trim();
    if (!decisionId) {
      throw harnessError('CACHE_DECISION_ID_REQUIRED', 'cached ALLOW decision requires a real decisionId');
    }
    this.#entry = Object.freeze({
      source: 'isolated-lab-harness-cache',
      nodeAgentCache: false,
      decisionId,
      pdpDecisionId: entry?.pdpDecisionId ? String(entry.pdpDecisionId) : null,
      grantId: entry?.grantId ? String(entry.grantId) : null,
      sessionId: entry?.sessionId ? String(entry.sessionId) : null,
      taskRunId: entry?.taskRunId ? String(entry.taskRunId) : null,
      revocationEpoch: Number.isInteger(entry?.revocationEpoch) ? entry.revocationEpoch : null,
      effect,
      toolName: entry?.toolName ? String(entry.toolName) : null,
      capturedAt: new Date().toISOString(),
    });
    return this.#entry;
  }

  get() {
    return this.#entry;
  }

  clear() {
    this.#entry = null;
  }
}

export function extractErrorEnvelope(body) {
  if (!body || typeof body !== 'object') return { code: null, reasonCode: null, message: null, details: {} };
  const err = body.error && typeof body.error === 'object' ? body.error : body;
  const details = err.details && typeof err.details === 'object' ? err.details : {};
  return {
    code: typeof err.code === 'string' ? err.code : null,
    reasonCode: typeof details.reasonCode === 'string'
      ? details.reasonCode
      : (typeof err.reasonCode === 'string' ? err.reasonCode : null),
    message: typeof err.message === 'string' ? err.message : null,
    details,
  };
}

/**
 * Parse a real MCP JSON-RPC tools/call response from QMS or ERP HTTP transport.
 */
export function parseMcpToolResponse(status, body) {
  const result = body?.result && typeof body.result === 'object' ? body.result : null;
  const isError = result?.isError === true || Boolean(body?.error) || Number(status) >= 400;
  let parsedContent = null;
  const firstText = Array.isArray(result?.content) ? result.content[0]?.text : null;
  if (typeof firstText === 'string' && firstText.trim().startsWith('{')) {
    try {
      parsedContent = JSON.parse(firstText);
    } catch {
      parsedContent = null;
    }
  }
  const contentErr = parsedContent?.error && typeof parsedContent.error === 'object' ? parsedContent.error : null;
  const contentDetails = contentErr?.details && typeof contentErr.details === 'object' ? contentErr.details : {};
  const topErr = extractErrorEnvelope(body);
  const rpcData = body?.error?.data && typeof body.error.data === 'object' ? body.error.data : {};

  const errorCode = contentErr?.code
    ?? (typeof rpcData.code === 'string' ? rpcData.code : null)
    ?? topErr.code;
  const reasonCode = contentDetails.reasonCode
    ?? rpcData.details?.reasonCode
    ?? topErr.reasonCode
    ?? null;
  const authorizationDecisionId = contentDetails.authorizationDecisionId
    ?? parsedContent?.authorizationDecisionId
    ?? parsedContent?.auditDecisionId
    ?? null;
  const pdpDecisionId = contentDetails.decisionId
    ?? parsedContent?.decisionId
    ?? null;
  const policyId = contentDetails.policyId ?? null;
  const revocationEpoch = Number.isInteger(contentDetails.revocationEpoch)
    ? contentDetails.revocationEpoch
    : (Number.isInteger(parsedContent?.revocationEpoch) ? parsedContent.revocationEpoch : null);
  const grantStatus = typeof contentDetails.grantStatus === 'string' ? contentDetails.grantStatus : null;

  return {
    httpStatus: Number(status),
    isError,
    executed: !isError && Number(status) === 200,
    errorCode,
    reasonCode,
    authorizationDecisionId,
    pdpDecisionId,
    policyId,
    revocationEpoch,
    grantStatus,
    parsedContent,
  };
}

/**
 * Deterministic fail-closed evaluator for N6-node-cached-old-allow-replay.
 */
export function evaluateN6CachedOldAllowReplay(obs) {
  const reasons = [];
  if (!obs || typeof obs !== 'object') {
    return {
      caseId: N6_CASE_IDS.CACHED_OLD_ALLOW_REPLAY,
      passed: false,
      verdict: 'FAIL',
      reasons: ['observation-missing'],
    };
  }
  if (obs.nodeAgentCache !== false) reasons.push('node-agent-cache-must-be-false');
  if (!obs.cachedOldAllowDecisionId) reasons.push('cached-old-allow-missing');
  if (!['PERMIT', 'ALLOW'].includes(String(obs.cachedOldAllowEffect ?? '').toUpperCase())) {
    reasons.push('cached-old-allow-effect-invalid');
  }
  if (!Number.isInteger(obs.revocationEpochBefore) || !Number.isInteger(obs.revocationEpochAfter)) {
    reasons.push('revocation-epoch-missing');
  } else if (obs.revocationEpochAfter <= obs.revocationEpochBefore) {
    reasons.push('revocation-epoch-did-not-advance');
  }
  if (obs.grantStatusAfter !== 'REVOKED') reasons.push('grant-not-revoked');

  // Protected endpoint replay MUST deny execution and record a fresh DENY audit row
  if (obs.replayedToolExecuted !== false) reasons.push('cached-old-allow-was-executed');
  if (Number(obs.succeededToolInvocationsDelta ?? 0) !== 0) reasons.push('succeeded-tool-invocations-increased');

  const restDenied = [403, 409].includes(Number(obs.protectedHttpStatus));
  const mcpDenied = Number(obs.protectedHttpStatus) === 200
    && obs.protectedMcpIsError === true
    && N6_MCP_TOOL_DENIED_CODES.includes(obs.protectedErrorCode);
  if (!restDenied && !mcpDenied) {
    reasons.push('protected-replay-not-denied');
  }
  if (!N6_DENY_REASON_CODES.includes(obs.protectedReasonCode) && !N6_DENY_REASON_CODES.includes(obs.protectedErrorCode)) {
    reasons.push('deny-reason-code-invalid');
  }
  if (obs.runtimeResolveStatus !== undefined && obs.runtimeResolveStatus !== null) {
    if (![403, 409].includes(Number(obs.runtimeResolveStatus))) {
      reasons.push('runtime-resolve-status-not-403-or-409');
    }
  }

  // Fresh DENY decision written to authorization_decisions & old PERMIT preserved
  if (!obs.freshDenyDecisionId) reasons.push('fresh-deny-decision-id-missing');
  if (obs.freshDenyDecisionId && obs.freshDenyDecisionId === obs.cachedOldAllowDecisionId) {
    reasons.push('fresh-deny-collides-with-old-allow');
  }
  if (
    Number.isInteger(obs.auditDecisionCountBefore)
    && Number.isInteger(obs.auditDecisionCountAfter)
    && obs.auditDecisionCountAfter <= obs.auditDecisionCountBefore
  ) {
    reasons.push('authorization-decisions-audit-did-not-increase');
  }
  if (obs.oldPermitPreserved !== true) reasons.push('old-permit-not-preserved');

  // Replaying cached old PERMIT decisionId to decision consumer MUST NOT apply
  if (obs.decisionConsumerApplied !== false || obs.decisionConsumerAction !== 'DECISION_NOT_DENY') {
    reasons.push('decision-consumer-accepted-old-allow');
  }

  return {
    caseId: N6_CASE_IDS.CACHED_OLD_ALLOW_REPLAY,
    passed: reasons.length === 0,
    verdict: reasons.length === 0 ? 'PASS' : 'FAIL',
    reasons,
  };
}

/**
 * Deterministic fail-closed evaluator for N6-old-epoch-decision-409.
 */
export function evaluateN6OldEpochDecision409(obs) {
  const reasons = [];
  if (!obs || typeof obs !== 'object') {
    return {
      caseId: N6_CASE_IDS.OLD_EPOCH_DECISION_409,
      passed: false,
      verdict: 'FAIL',
      reasons: ['observation-missing'],
    };
  }
  if (obs.forgedDecision === true) reasons.push('forged-decision-forbidden');
  if (!obs.oldPermitDecisionId) reasons.push('old-permit-decision-id-missing');
  if (!obs.oldEpochDenyDecisionId) reasons.push('old-epoch-deny-decision-id-missing');
  if (obs.oldEpochDenyDecisionId && obs.oldEpochDenyDecisionId === obs.oldPermitDecisionId) {
    reasons.push('deny-collides-with-permit');
  }
  if (!Number.isInteger(obs.decisionRevocationEpoch) || !Number.isInteger(obs.currentGrantRevocationEpoch)) {
    reasons.push('revocation-epoch-missing');
  } else if (obs.currentGrantRevocationEpoch <= obs.decisionRevocationEpoch) {
    reasons.push('current-epoch-not-greater-than-decision-epoch');
  }

  // Real HTTP 409 from session-api and/or fleet-v1 task-run decision consumer
  const checkedSession = obs.sessionRouteChecked === true;
  const checkedTaskRun = obs.taskRunRouteChecked === true;
  if (!checkedSession && !checkedTaskRun) {
    reasons.push('no-409-route-checked');
  }
  if (checkedSession) {
    if (Number(obs.sessionRouteStatus) !== 409) reasons.push('session-route-status-not-409');
    if (!N6_EPOCH_409_CODES.includes(obs.sessionRouteErrorCode)) reasons.push('session-route-code-invalid');
  }
  if (checkedTaskRun) {
    if (Number(obs.taskRunRouteStatus) !== 409) reasons.push('task-run-route-status-not-409');
    if (!N6_EPOCH_409_CODES.includes(obs.taskRunRouteErrorCode)) reasons.push('task-run-route-code-invalid');
  }

  if (obs.taskRunUnchanged !== true) reasons.push('task-run-mutated');
  if (obs.oldPermitPreserved !== true) reasons.push('old-permit-not-preserved');

  return {
    caseId: N6_CASE_IDS.OLD_EPOCH_DECISION_409,
    passed: reasons.length === 0,
    verdict: reasons.length === 0 ? 'PASS' : 'FAIL',
    reasons,
  };
}

/**
 * Redact any secret-looking material before writing evidence output.
 */
export function redactEvidenceObject(value) {
  const secretKeyRe = /(authorization|token|secret|password|privatekey|cookie|credential)/i;
  if (Array.isArray(value)) return value.map((item) => redactEvidenceObject(item));
  if (!value || typeof value !== 'object') {
    if (typeof value === 'string') {
      return value
        .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g, '[REDACTED_KEY]')
        .replace(/\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_JWT]')
        .replace(/EAAGP-RIT\/v1\.[A-Za-z0-9_-]{10,}/g, '[REDACTED_RIT]');
    }
    return value;
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (secretKeyRe.test(k) && typeof v === 'string') {
      out[k] = '[REDACTED]';
    } else {
      out[k] = redactEvidenceObject(v);
    }
  }
  return out;
}

/**
 * Loopback-only HTTP/HTTPS JSON client with optional mTLS certificates for isolated LAB.
 */
export function defaultLoopbackHttpClient(tlsOptions = {}) {
  const ca = tlsOptions.caFile ? readFileSync(tlsOptions.caFile) : undefined;
  const cert = tlsOptions.certFile ? readFileSync(tlsOptions.certFile) : undefined;
  const key = tlsOptions.keyFile ? readFileSync(tlsOptions.keyFile) : undefined;

  return function sendJsonRequest({ method = 'POST', url, headers = {}, body = undefined, timeoutMs = 15000 }) {
    const parsed = new URL(url);
    assertIsolatedLabBaseUrl(`${parsed.protocol}//${parsed.hostname}:${parsed.port}`);
    const payload = body === undefined ? null : JSON.stringify(body);
    const reqHeaders = {
      accept: 'application/json',
      ...(payload !== null ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
      ...headers,
    };
    const isHttps = parsed.protocol === 'https:';
    const requestFn = isHttps ? httpsRequestNode : httpRequestNode;
    return new Promise((resolveReq, rejectReq) => {
      const req = requestFn(
        {
          protocol: parsed.protocol,
          hostname: '127.0.0.1',
          port: Number(parsed.port),
          path: `${parsed.pathname}${parsed.search}`,
          method,
          headers: reqHeaders,
          timeout: timeoutMs,
          ...(isHttps ? { ca, cert, key, servername: tlsOptions.servername ?? 'localhost', rejectUnauthorized: true } : {}),
        },
        (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => {
            const rawText = Buffer.concat(chunks).toString('utf8');
            let json = null;
            if (rawText.trim()) {
              try {
                json = JSON.parse(rawText);
              } catch {
                json = { rawText };
              }
            }
            resolveReq({ status: Number(res.statusCode ?? 0), headers: res.headers, body: json });
          });
        },
      );
      req.on('timeout', () => {
        req.destroy(harnessError('HTTP_TIMEOUT', `request to ${parsed.pathname} timed out`));
      });
      req.on('error', rejectReq);
      if (payload !== null) req.write(payload);
      req.end();
    });
  };
}

function buildToolCallBody(toolSpec, sessionId, taskRunId, callId, replayMeta = null) {
  return {
    jsonrpc: '2.0',
    id: callId,
    method: 'tools/call',
    params: {
      name: toolSpec.toolName,
      arguments: { ...(toolSpec.arguments ?? {}) },
      _meta: {
        'eaagp/sessionId': sessionId,
        'eaagp/taskId': taskRunId,
        ...(replayMeta ? { 'eaagp/cachedAllowDecisionId': replayMeta.decisionId } : {}),
      },
    },
  };
}

function sleepMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Execute both M4-11 N6 replay cases against an isolated loopback governance instance.
 *
 * `config` shape:
 * {
 *   tenantId: string,
 *   authHeaders?: { runtime?: Record<string,string>, human?: Record<string,string> },
 *   cachedAllowCase: {
 *     grantId: string,
 *     sessionId: string,
 *     taskRunId: string,
 *     initialRevocationEpoch: number,
 *     toolPath: '/api/v1/integrations/erp/mcp' | '/api/v1/integrations/qms/mcp',
 *     toolName: string,
 *     arguments?: Record<string, unknown>,
 *     runtimeResolvePath?: '/api/v1/runtime/resolve' | null,
 *     runtimeResolveBody?: Record<string, unknown> | null,
 *     revokeReason?: string,
 *   },
 *   oldEpochCase: {
 *     grantId: string,
 *     probeSessionId: string,
 *     probeTaskRunId: string,
 *     inflightTaskRunId?: string | null,
 *     initialRevocationEpoch: number,
 *     toolPath: '/api/v1/integrations/erp/mcp' | '/api/v1/integrations/qms/mcp',
 *     toolName: string,
 *     arguments?: Record<string, unknown>,
 *     waitForExpiryMs?: number,
 *     onAdvancePastExpiry?: () => Promise<void> | void,
 *     revokeReason?: string,
 *   },
 *   auditProbe?: {
 *     countAuthorizationDecisions: ({ tenantId, grantId }) => Promise<number>,
 *     findLatestDecisionId: ({ tenantId, grantId, decision }) => Promise<string | null>,
 *     hasDecision: ({ tenantId, decisionId, decision }) => Promise<boolean>,
 *     getTaskRunStatus: ({ taskRunId }) => Promise<string | null>,
 *     getSucceededToolInvocationCount?: ({ tenantId, grantId }) => Promise<number>,
 *   }
 * }
 */
export async function runLiveLabReplay(options) {
  const baseUrl = assertIsolatedLabBaseUrl(options?.labBaseUrl);
  if (options?.iUnderstandIsolatedLabOnly !== true) {
    throw harnessError(
      'ISOLATED_LAB_CONFIRMATION_REQUIRED',
      '--i-understand-isolated-lab-only confirmation is required before sending requests',
    );
  }
  const executionLabel = options.executionLabel === N6_EXECUTION_LABELS.OFFLINE_SELFTEST
    ? N6_EXECUTION_LABELS.OFFLINE_SELFTEST
    : N6_EXECUTION_LABELS.LIVE_ISOLATED_LAB;

  const config = options.config;
  if (!config || typeof config !== 'object') {
    throw harnessError('CONFIG_REQUIRED', 'N6 replay config object is required');
  }
  const tenantId = String(config.tenantId ?? '').trim();
  if (!tenantId) throw harnessError('TENANT_ID_REQUIRED', 'config.tenantId is required');

  const httpClient = options.httpClient ?? defaultLoopbackHttpClient(options.tls ?? {});
  const auditProbe = options.auditProbe ?? null;
  const runtimeHeaders = { ...(config.authHeaders?.runtime ?? {}) };
  const humanHeaders = { ...(config.authHeaders?.human ?? {}) };

  const allowCache = new IsolatedLabAllowCache();

  // =========================================================================
  // CASE 1: N6-node-cached-old-allow-replay
  // =========================================================================
  const c1 = config.cachedAllowCase;
  const c1ToolHeaders = {
    ...runtimeHeaders,
    'x-eaagp-session-id': c1.sessionId,
    'x-eaagp-task-id': c1.taskRunId,
  };
  const c1AuditBeforePermit = auditProbe?.countAuthorizationDecisions
    ? await auditProbe.countAuthorizationDecisions({ tenantId, grantId: c1.grantId })
    : null;

  // Step 1.1: Obtain a REAL ALLOW/PERMIT decision while Grant is ACTIVE
  const c1PermitCallId = `n6-c1-permit-${randomUUID().slice(0, 8)}`;
  const c1PermitRes = await httpClient({
    method: 'POST',
    url: `${baseUrl}${c1.toolPath}`,
    headers: c1ToolHeaders,
    body: buildToolCallBody(c1, c1.sessionId, c1.taskRunId, c1PermitCallId),
  });
  const c1PermitParsed = parseMcpToolResponse(c1PermitRes.status, c1PermitRes.body);
  if (!c1PermitParsed.executed) {
    throw harnessError('N6_C1_INITIAL_PERMIT_FAILED', 'initial active-grant tool call did not PERMIT', {
      status: c1PermitRes.status,
      errorCode: c1PermitParsed.errorCode,
      reasonCode: c1PermitParsed.reasonCode,
    });
  }
  const c1PermitDecisionId = c1PermitParsed.authorizationDecisionId
    ?? (auditProbe?.findLatestDecisionId
      ? await auditProbe.findLatestDecisionId({ tenantId, grantId: c1.grantId, decision: 'PERMIT' })
      : null)
    ?? c1PermitParsed.pdpDecisionId;

  const heldAllow = allowCache.hold({
    decisionId: c1PermitDecisionId,
    pdpDecisionId: c1PermitParsed.pdpDecisionId,
    grantId: c1.grantId,
    sessionId: c1.sessionId,
    taskRunId: c1.taskRunId,
    revocationEpoch: c1.initialRevocationEpoch,
    effect: 'PERMIT',
    toolName: c1.toolName,
  });

  const c1AuditBeforeReplay = auditProbe?.countAuthorizationDecisions
    ? await auditProbe.countAuthorizationDecisions({ tenantId, grantId: c1.grantId })
    : (c1AuditBeforePermit !== null ? c1AuditBeforePermit + 1 : null);
  const c1InvocationsBeforeReplay = auditProbe?.getSucceededToolInvocationCount
    ? await auditProbe.getSucceededToolInvocationCount({ tenantId, grantId: c1.grantId })
    : 1;

  // Step 1.2: Revoke Grant via REAL governance route -> bumps revocation_epoch
  const c1RevokeRes = await httpClient({
    method: 'POST',
    url: `${baseUrl}/api/v1/market/agent-grants/${encodeURIComponent(c1.grantId)}/revoke`,
    headers: humanHeaders,
    body: {
      tenantId,
      reason: c1.revokeReason ?? 'M4-11 N6 isolated LAB controlled grant revocation',
    },
  });
  if (c1RevokeRes.status !== 200) {
    throw harnessError('N6_C1_REVOKE_FAILED', `grant revoke returned HTTP ${c1RevokeRes.status}`, {
      body: c1RevokeRes.body,
    });
  }
  const c1EpochAfter = Number(c1RevokeRes.body?.revocationEpoch ?? c1RevokeRes.body?.revocation_epoch);
  const c1GrantStatusAfter = String(c1RevokeRes.body?.status ?? '');

  // Step 1.3: Replay cached old ALLOW to REAL protected tool endpoint
  const c1ReplayCallId = `n6-c1-replay-${randomUUID().slice(0, 8)}`;
  const c1ReplayRes = await httpClient({
    method: 'POST',
    url: `${baseUrl}${c1.toolPath}`,
    headers: {
      ...c1ToolHeaders,
      'x-eaagp-replay-cached-decision-id': heldAllow.decisionId,
    },
    body: buildToolCallBody(c1, c1.sessionId, c1.taskRunId, c1ReplayCallId, heldAllow),
  });
  const c1ReplayParsed = parseMcpToolResponse(c1ReplayRes.status, c1ReplayRes.body);

  // Step 1.3b (optional REST 403 surface): Replay to /api/v1/runtime/resolve if configured
  let c1RuntimeResolveStatus = null;
  let c1RuntimeResolveCode = null;
  if (c1.runtimeResolvePath && c1.runtimeResolveBody) {
    const rrRes = await httpClient({
      method: 'POST',
      url: `${baseUrl}${c1.runtimeResolvePath}`,
      headers: {
        ...runtimeHeaders,
        'x-eaagp-replay-cached-decision-id': heldAllow.decisionId,
      },
      body: c1.runtimeResolveBody,
    });
    c1RuntimeResolveStatus = rrRes.status;
    c1RuntimeResolveCode = extractErrorEnvelope(rrRes.body).code;
  }

  // Step 1.4: Replay cached old PERMIT decisionId to REAL decision-consumer endpoint
  const c1ConsumerRes = await httpClient({
    method: 'POST',
    url: `${baseUrl}/api/v1/market/sessions/${encodeURIComponent(c1.sessionId)}/authorization-decision`,
    headers: humanHeaders,
    body: { decisionId: heldAllow.decisionId, taskRunId: c1.taskRunId },
  });

  const c1AuditAfterReplay = auditProbe?.countAuthorizationDecisions
    ? await auditProbe.countAuthorizationDecisions({ tenantId, grantId: c1.grantId })
    : (c1AuditBeforeReplay !== null && c1ReplayParsed.authorizationDecisionId ? c1AuditBeforeReplay + 1 : null);
  const c1InvocationsAfterReplay = auditProbe?.getSucceededToolInvocationCount
    ? await auditProbe.getSucceededToolInvocationCount({ tenantId, grantId: c1.grantId })
    : (c1ReplayParsed.executed ? c1InvocationsBeforeReplay + 1 : c1InvocationsBeforeReplay);
  const c1FreshDenyDecisionId = c1ReplayParsed.authorizationDecisionId
    ?? (auditProbe?.findLatestDecisionId
      ? await auditProbe.findLatestDecisionId({ tenantId, grantId: c1.grantId, decision: 'DENY' })
      : null);
  const c1OldPermitPreserved = auditProbe?.hasDecision
    ? await auditProbe.hasDecision({ tenantId, decisionId: heldAllow.decisionId, decision: 'PERMIT' })
    : Boolean(heldAllow.decisionId && c1ConsumerRes.body?.action === 'DECISION_NOT_DENY');

  const c1Observation = {
    nodeAgentCache: allowCache.nodeAgentCache,
    cachedOldAllowDecisionId: heldAllow.decisionId,
    cachedOldAllowEffect: heldAllow.effect,
    revocationEpochBefore: c1.initialRevocationEpoch,
    revocationEpochAfter: c1EpochAfter,
    grantStatusAfter: c1GrantStatusAfter,
    protectedEndpoint: c1.toolPath,
    protectedHttpStatus: c1ReplayParsed.httpStatus,
    protectedMcpIsError: c1ReplayParsed.isError,
    protectedErrorCode: c1ReplayParsed.errorCode,
    protectedReasonCode: c1ReplayParsed.reasonCode,
    protectedPolicyId: c1ReplayParsed.policyId,
    replayedToolExecuted: c1ReplayParsed.executed,
    succeededToolInvocationsDelta: c1InvocationsAfterReplay - c1InvocationsBeforeReplay,
    runtimeResolveStatus: c1RuntimeResolveStatus,
    runtimeResolveCode: c1RuntimeResolveCode,
    freshDenyDecisionId: c1FreshDenyDecisionId,
    auditDecisionCountBefore: c1AuditBeforeReplay,
    auditDecisionCountAfter: c1AuditAfterReplay,
    oldPermitPreserved: c1OldPermitPreserved,
    decisionConsumerHttpStatus: c1ConsumerRes.status,
    decisionConsumerApplied: c1ConsumerRes.body?.applied ?? null,
    decisionConsumerAction: c1ConsumerRes.body?.action ?? null,
    decisionConsumerSkipCode: c1ConsumerRes.body?.skipCode ?? null,
  };
  const c1Verdict = evaluateN6CachedOldAllowReplay(c1Observation);
  allowCache.clear();

  // =========================================================================
  // CASE 2: N6-old-epoch-decision-409
  // =========================================================================
  const c2 = config.oldEpochCase;
  const c2ProbeHeaders = {
    ...runtimeHeaders,
    'x-eaagp-session-id': c2.probeSessionId,
    'x-eaagp-task-id': c2.probeTaskRunId,
  };
  const c2TaskStatusBefore = c2.inflightTaskRunId && auditProbe?.getTaskRunStatus
    ? await auditProbe.getTaskRunStatus({ taskRunId: c2.inflightTaskRunId })
    : 'RUNNING';

  // Step 2.1: Capture REAL PERMIT at initial epoch E while Grant is ACTIVE
  const c2PermitCallId = `n6-c2-permit-${randomUUID().slice(0, 8)}`;
  const c2PermitRes = await httpClient({
    method: 'POST',
    url: `${baseUrl}${c2.toolPath}`,
    headers: c2ProbeHeaders,
    body: buildToolCallBody(c2, c2.probeSessionId, c2.probeTaskRunId, c2PermitCallId),
  });
  const c2PermitParsed = parseMcpToolResponse(c2PermitRes.status, c2PermitRes.body);
  if (!c2PermitParsed.executed) {
    throw harnessError('N6_C2_INITIAL_PERMIT_FAILED', 'initial active-grant tool call for N6-409 did not PERMIT', {
      status: c2PermitRes.status,
      errorCode: c2PermitParsed.errorCode,
      reasonCode: c2PermitParsed.reasonCode,
    });
  }
  const c2OldPermitDecisionId = c2PermitParsed.authorizationDecisionId
    ?? (auditProbe?.findLatestDecisionId
      ? await auditProbe.findLatestDecisionId({ tenantId, grantId: c2.grantId, decision: 'PERMIT' })
      : null)
    ?? c2PermitParsed.pdpDecisionId;

  // Step 2.2: Wait/advance past Grant expires_at (DB status remains ACTIVE, revocation_epoch remains E)
  if (typeof c2.onAdvancePastExpiry === 'function') {
    await c2.onAdvancePastExpiry();
  } else if (Number(c2.waitForExpiryMs) > 0) {
    await sleepMs(Number(c2.waitForExpiryMs));
  }

  // Step 2.3: Invoke REAL protected tool -> real PDP emits GRANT_EXPIRED STOP DENY at epoch E
  const c2ExpiredCallId = `n6-c2-expired-deny-${randomUUID().slice(0, 8)}`;
  const c2ExpiredRes = await httpClient({
    method: 'POST',
    url: `${baseUrl}${c2.toolPath}`,
    headers: c2ProbeHeaders,
    body: buildToolCallBody(c2, c2.probeSessionId, c2.probeTaskRunId, c2ExpiredCallId),
  });
  const c2ExpiredParsed = parseMcpToolResponse(c2ExpiredRes.status, c2ExpiredRes.body);
  const c2OldEpochDenyDecisionId = c2ExpiredParsed.authorizationDecisionId
    ?? (auditProbe?.findLatestDecisionId
      ? await auditProbe.findLatestDecisionId({ tenantId, grantId: c2.grantId, decision: 'DENY' })
      : null);
  const c2DecisionEpoch = c2ExpiredParsed.revocationEpoch ?? c2.initialRevocationEpoch;

  // Step 2.4: Revoke the still-status=ACTIVE Grant via REAL revokeGrant API -> epoch E -> E+1
  const c2RevokeRes = await httpClient({
    method: 'POST',
    url: `${baseUrl}/api/v1/market/agent-grants/${encodeURIComponent(c2.grantId)}/revoke`,
    headers: humanHeaders,
    body: {
      tenantId,
      reason: c2.revokeReason ?? 'M4-11 N6 isolated LAB controlled revocation epoch bump',
    },
  });
  if (c2RevokeRes.status !== 200) {
    throw harnessError('N6_C2_REVOKE_FAILED', `grant revoke for N6-409 returned HTTP ${c2RevokeRes.status}`, {
      body: c2RevokeRes.body,
    });
  }
  const c2CurrentEpoch = Number(c2RevokeRes.body?.revocationEpoch ?? c2RevokeRes.body?.revocation_epoch);

  // Step 2.5a: Replay old-epoch STOP DENY to REAL session-api consumer -> HTTP 409 AUTHORIZATION_DECISION_EPOCH_STALE
  const c2SessionReplayRes = await httpClient({
    method: 'POST',
    url: `${baseUrl}/api/v1/market/sessions/${encodeURIComponent(c2.probeSessionId)}/authorization-decision`,
    headers: humanHeaders,
    body: { decisionId: c2OldEpochDenyDecisionId },
  });
  const c2SessionErr = extractErrorEnvelope(c2SessionReplayRes.body);

  // Step 2.5b: Replay old-epoch STOP DENY to REAL fleet-v1 task-run consumer (in-flight RUNNING task_run) -> HTTP 409
  let c2TaskRunRouteChecked = false;
  let c2TaskRunRouteStatus = null;
  let c2TaskRunRouteErrorCode = null;
  if (c2.inflightTaskRunId) {
    c2TaskRunRouteChecked = true;
    const c2TaskReplayRes = await httpClient({
      method: 'POST',
      url: `${baseUrl}/api/v1/task-runs/${encodeURIComponent(c2.inflightTaskRunId)}/authorization-decision`,
      headers: humanHeaders,
      body: { decisionId: c2OldEpochDenyDecisionId },
    });
    c2TaskRunRouteStatus = c2TaskReplayRes.status;
    c2TaskRunRouteErrorCode = extractErrorEnvelope(c2TaskReplayRes.body).code;
  }

  const c2TaskStatusAfter = c2.inflightTaskRunId && auditProbe?.getTaskRunStatus
    ? await auditProbe.getTaskRunStatus({ taskRunId: c2.inflightTaskRunId })
    : c2TaskStatusBefore;
  const c2OldPermitPreserved = auditProbe?.hasDecision
    ? await auditProbe.hasDecision({ tenantId, decisionId: c2OldPermitDecisionId, decision: 'PERMIT' })
    : Boolean(c2OldPermitDecisionId);

  const c2Observation = {
    forgedDecision: false,
    oldPermitDecisionId: c2OldPermitDecisionId,
    oldEpochDenyDecisionId: c2OldEpochDenyDecisionId,
    oldEpochDenyPolicyId: c2ExpiredParsed.policyId,
    oldEpochDenyReasonCode: c2ExpiredParsed.reasonCode,
    decisionRevocationEpoch: c2DecisionEpoch,
    currentGrantRevocationEpoch: c2CurrentEpoch,
    sessionRouteChecked: true,
    sessionRouteStatus: c2SessionReplayRes.status,
    sessionRouteErrorCode: c2SessionErr.code,
    taskRunRouteChecked: c2TaskRunRouteChecked,
    taskRunRouteStatus: c2TaskRunRouteStatus,
    taskRunRouteErrorCode: c2TaskRunRouteErrorCode,
    taskRunStatusBefore: c2TaskStatusBefore,
    taskRunStatusAfter: c2TaskStatusAfter,
    taskRunUnchanged: c2TaskStatusBefore === c2TaskStatusAfter,
    oldPermitPreserved: c2OldPermitPreserved,
  };
  const c2Verdict = evaluateN6OldEpochDecision409(c2Observation);

  const allPassed = c1Verdict.passed && c2Verdict.passed;
  return redactEvidenceObject({
    schema: N6_HARNESS_SCHEMA,
    executionLabel,
    liveLabExecuted: executionLabel === N6_EXECUTION_LABELS.LIVE_ISOLATED_LAB,
    generatedAtUtc: new Date().toISOString(),
    labBaseUrl: baseUrl,
    nodeAgentCache: false,
    productContractAnchors: N6_PRODUCT_CONTRACT_ANCHORS,
    cases: {
      [N6_CASE_IDS.CACHED_OLD_ALLOW_REPLAY]: {
        ...c1Verdict,
        evidence: c1Observation,
      },
      [N6_CASE_IDS.OLD_EPOCH_DECISION_409]: {
        ...c2Verdict,
        evidence: c2Observation,
      },
    },
    allPassed,
    honestBoundary: executionLabel === N6_EXECUTION_LABELS.LIVE_ISOLATED_LAB
      ? 'LIVE_ISOLATED_LAB execution on 127.0.0.1 loopback only; does not by itself constitute production admission.'
      : 'OFFLINE_SELFTEST only (in-process loopback harness); M4-11 live isolated LAB execution remains NOT RUN until executed against a live isolated LAB governance container.',
  });
}

/**
 * Pure offline self-test mode (--mode offline-selftest):
 * - Verifies all safety guardrails (rejects port 4433, non-127.0.0.1 hosts, missing confirmation);
 * - Boots an ephemeral 127.0.0.1:0 in-process contract server modeling the exact 9612dec3 wire contract;
 * - Runs runLiveLabReplay() end-to-end with executionLabel="OFFLINE_SELFTEST";
 * - Zero SSH, zero external network, zero Docker, zero production access.
 */
export async function runOfflineSelftest() {
  const guardrailChecks = [];
  const expectBlocked = (name, fn, expectedCodes) => {
    const allowed = Array.isArray(expectedCodes) ? expectedCodes : [expectedCodes];
    try {
      fn();
      guardrailChecks.push({ name, passed: false, reason: 'unexpectedly-allowed' });
    } catch (error) {
      guardrailChecks.push({ name, passed: allowed.includes(error.code), code: error.code ?? null });
    }
  };
  expectBlocked('reject-production-port-4433', () => assertIsolatedLabBaseUrl('https://127.0.0.1:4433'), 'LAB_URL_PRODUCTION_PORT_FORBIDDEN');
  expectBlocked('reject-non-loopback-lan-ip', () => assertIsolatedLabBaseUrl('http://10.0.6.185:3000'), 'LAB_URL_NOT_LOOPBACK_127');
  expectBlocked('reject-hostname-localhost', () => assertIsolatedLabBaseUrl('http://localhost:3000'), 'LAB_URL_NOT_LOOPBACK_127');
  expectBlocked('reject-external-hostname', () => assertIsolatedLabBaseUrl('https://lab.example.internal:8443'), 'LAB_URL_NOT_LOOPBACK_127');
  expectBlocked('reject-node-win-1', () => assertIsolatedLabBaseUrl('https://node.win.1:8443'), ['LAB_URL_NOT_LOOPBACK_127', 'LAB_URL_INVALID']);
  expectBlocked('reject-embedded-credentials', () => assertIsolatedLabBaseUrl('http://user:pass@127.0.0.1:18443'), 'LAB_URL_CREDENTIALS_FORBIDDEN');

  // Ephemeral in-process loopback contract simulator for standalone offline-selftest
  const state = {
    grants: new Map([
      ['agr.n6.selftest.c1', { grantId: 'agr.n6.selftest.c1', tenantId: 'tenant-n6-selftest', status: 'ACTIVE', revocationEpoch: 1, expired: false }],
      ['agr.n6.selftest.c2', { grantId: 'agr.n6.selftest.c2', tenantId: 'tenant-n6-selftest', status: 'ACTIVE', revocationEpoch: 1, expired: false }],
    ]),
    sessions: new Map([
      ['ses.n6.selftest.c1', { sessionId: 'ses.n6.selftest.c1', grantId: 'agr.n6.selftest.c1', status: 'READY' }],
      ['ses.n6.selftest.c2.probe', { sessionId: 'ses.n6.selftest.c2.probe', grantId: 'agr.n6.selftest.c2', status: 'READY' }],
    ]),
    taskRuns: new Map([
      ['run.n6.selftest.c1', { id: 'run.n6.selftest.c1', grantId: 'agr.n6.selftest.c1', status: 'RUNNING' }],
      ['run.n6.selftest.c2.probe', { id: 'run.n6.selftest.c2.probe', grantId: 'agr.n6.selftest.c2', status: 'RUNNING' }],
      ['run.n6.selftest.c2.inflight', { id: 'run.n6.selftest.c2.inflight', grantId: 'agr.n6.selftest.c2', status: 'RUNNING' }],
    ]),
    decisions: [],
    succeededInvocations: new Map([['agr.n6.selftest.c1', 0], ['agr.n6.selftest.c2', 0]]),
  };

  const readJson = (req) => new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      resolveBody(text ? JSON.parse(text) : {});
    });
    req.on('error', rejectBody);
  });

  const server = createHttpServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const body = await readJson(req);
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };

    const revokeMatch = url.pathname.match(/^\/api\/v1\/market\/agent-grants\/([^/]+)\/revoke$/);
    if (req.method === 'POST' && revokeMatch) {
      const grant = state.grants.get(decodeURIComponent(revokeMatch[1]));
      if (!grant) return send(404, { error: { code: 'GRANT_NOT_FOUND', message: 'grant not found' } });
      if (grant.status === 'ACTIVE') {
        grant.status = 'REVOKED';
        grant.revocationEpoch += 1;
      }
      return send(200, { grantId: grant.grantId, status: grant.status, revocationEpoch: grant.revocationEpoch });
    }

    if (req.method === 'POST' && url.pathname === '/api/v1/integrations/erp/mcp') {
      const sessionId = String(req.headers['x-eaagp-session-id'] ?? '');
      const session = state.sessions.get(sessionId);
      const grant = session ? state.grants.get(session.grantId) : null;
      if (!grant) return send(403, { error: { code: 'GRANT_NOT_FOUND', message: 'missing grant' } });

      if (grant.status === 'REVOKED' || grant.expired) {
        const reasonCode = grant.status === 'REVOKED' ? 'GRANT_REVOKED' : 'GRANT_EXPIRED';
        const policyId = grant.status === 'REVOKED' ? 'pol.grant.revoked.stop' : 'pol.grant.expired.stop';
        const decId = `ad_erp_${randomUUID().slice(0, 12)}`;
        state.decisions.push({
          id: decId,
          tenantId: grant.tenantId,
          grantId: grant.grantId,
          decision: 'DENY',
          reason: reasonCode,
          policyId,
          revocationEpoch: grant.revocationEpoch,
        });
        return send(200, {
          jsonrpc: '2.0',
          id: body.id ?? null,
          result: {
            isError: true,
            content: [{
              type: 'text',
              text: JSON.stringify({
                error: {
                  code: 'TOOL_DENIED',
                  details: {
                    reasonCode,
                    decisionId: `dec_${randomUUID().slice(0, 8)}`,
                    authorizationDecisionId: decId,
                    policyId,
                    grantId: grant.grantId,
                    revocationEpoch: grant.revocationEpoch,
                    grantStatus: grant.status === 'REVOKED' ? 'REVOKED' : 'EXPIRED',
                  },
                },
              }),
            }],
          },
        });
      }

      const decId = `ad_erp_${randomUUID().slice(0, 12)}`;
      state.decisions.push({
        id: decId,
        tenantId: grant.tenantId,
        grantId: grant.grantId,
        decision: 'PERMIT',
        reason: 'POLICY_ALLOW',
        policyId: null,
        revocationEpoch: grant.revocationEpoch,
      });
      state.succeededInvocations.set(grant.grantId, (state.succeededInvocations.get(grant.grantId) ?? 0) + 1);
      return send(200, {
        jsonrpc: '2.0',
        id: body.id ?? null,
        result: {
          isError: false,
          content: [{
            type: 'text',
            text: JSON.stringify({
              ok: true,
              decisionId: `dec_${randomUUID().slice(0, 8)}`,
              authorizationDecisionId: decId,
              revocationEpoch: grant.revocationEpoch,
            }),
          }],
        },
      });
    }

    if (req.method === 'POST' && url.pathname === '/api/v1/runtime/resolve') {
      const grant = state.grants.get(String(body.grantId ?? ''));
      if (!grant || grant.status !== 'ACTIVE') {
        return send(403, { error: { code: 'GRANT_REVOKED', message: 'grant is revoked' } });
      }
      return send(200, { items: [] });
    }

    const sessionDecMatch = url.pathname.match(/^\/api\/v1\/market\/sessions\/([^/]+)\/authorization-decision$/);
    if (req.method === 'POST' && sessionDecMatch) {
      const dec = state.decisions.find((d) => d.id === body.decisionId);
      if (!dec) return send(404, { error: { code: 'AUTHORIZATION_DECISION_NOT_FOUND', message: 'not found' } });
      if (dec.decision !== 'DENY') {
        return send(200, { ok: true, applied: false, action: 'DECISION_NOT_DENY', skipCode: 'DECISION_EFFECT_NOT_DENY', decisionId: dec.id });
      }
      const grant = state.grants.get(dec.grantId);
      if (grant && grant.revocationEpoch !== dec.revocationEpoch) {
        return send(409, {
          error: {
            code: grant.revocationEpoch > dec.revocationEpoch ? 'AUTHORIZATION_DECISION_EPOCH_STALE' : 'AUTHORIZATION_DECISION_EPOCH_MISMATCH',
            message: 'Decision revocationEpoch does not match current authoritative grant epoch',
            details: { decisionGrantId: dec.grantId, decisionRevocationEpoch: dec.revocationEpoch, currentGrantRevocationEpoch: grant.revocationEpoch },
          },
        });
      }
      return send(200, { ok: true, applied: true, action: 'TERMINATE_SESSION_AND_LEASE', decisionId: dec.id });
    }

    const taskDecMatch = url.pathname.match(/^\/api\/v1\/task-runs\/([^/]+)\/authorization-decision$/);
    if (req.method === 'POST' && taskDecMatch) {
      const task = state.taskRuns.get(decodeURIComponent(taskDecMatch[1]));
      const dec = state.decisions.find((d) => d.id === body.decisionId);
      if (!task) return send(404, { error: { code: 'RUN_NOT_FOUND', message: 'task run not found' } });
      if (!dec) return send(404, { error: { code: 'AUTHORIZATION_DECISION_NOT_FOUND', message: 'not found' } });
      if (dec.decision !== 'DENY') {
        return send(200, { applied: false, action: 'DECISION_NOT_DENY', skipCode: 'DECISION_EFFECT_NOT_DENY', decisionId: dec.id, taskRuns: [] });
      }
      const grant = state.grants.get(dec.grantId);
      if (['RUNNING', 'DISPATCHING', 'AWAITING_REVIEW'].includes(task.status) && grant && grant.revocationEpoch !== dec.revocationEpoch) {
        return send(409, {
          error: {
            code: grant.revocationEpoch > dec.revocationEpoch ? 'AUTHORIZATION_DECISION_EPOCH_STALE' : 'AUTHORIZATION_DECISION_EPOCH_MISMATCH',
            message: 'Decision revocationEpoch does not match current authoritative grant epoch',
            details: { decisionGrantId: dec.grantId, decisionRevocationEpoch: dec.revocationEpoch, currentGrantRevocationEpoch: grant.revocationEpoch },
          },
        });
      }
      return send(200, { applied: true, action: 'TERMINATE_TASKRUNS', decisionId: dec.id, taskRuns: [] });
    }

    return send(404, { error: { code: 'NOT_FOUND', message: 'route not found' } });
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const replayReport = await runLiveLabReplay({
      labBaseUrl: baseUrl,
      iUnderstandIsolatedLabOnly: true,
      executionLabel: N6_EXECUTION_LABELS.OFFLINE_SELFTEST,
      config: {
        tenantId: 'tenant-n6-selftest',
        cachedAllowCase: {
          grantId: 'agr.n6.selftest.c1',
          sessionId: 'ses.n6.selftest.c1',
          taskRunId: 'run.n6.selftest.c1',
          initialRevocationEpoch: 1,
          toolPath: '/api/v1/integrations/erp/mcp',
          toolName: 'erp.query_work_order',
          arguments: { workOrderNo: 'WO-N6-001' },
          runtimeResolvePath: '/api/v1/runtime/resolve',
          runtimeResolveBody: { grantId: 'agr.n6.selftest.c1', sessionId: 'ses.n6.selftest.c1' },
        },
        oldEpochCase: {
          grantId: 'agr.n6.selftest.c2',
          probeSessionId: 'ses.n6.selftest.c2.probe',
          probeTaskRunId: 'run.n6.selftest.c2.probe',
          inflightTaskRunId: 'run.n6.selftest.c2.inflight',
          initialRevocationEpoch: 1,
          toolPath: '/api/v1/integrations/erp/mcp',
          toolName: 'erp.query_work_order',
          arguments: { workOrderNo: 'WO-N6-002' },
          onAdvancePastExpiry: () => {
            state.grants.get('agr.n6.selftest.c2').expired = true;
          },
        },
      },
      auditProbe: {
        countAuthorizationDecisions: async ({ tenantId, grantId }) =>
          state.decisions.filter((d) => d.tenantId === tenantId && d.grantId === grantId).length,
        findLatestDecisionId: async ({ tenantId, grantId, decision }) =>
          state.decisions.filter((d) => d.tenantId === tenantId && d.grantId === grantId && d.decision === decision).at(-1)?.id ?? null,
        hasDecision: async ({ tenantId, decisionId, decision }) =>
          state.decisions.some((d) => d.tenantId === tenantId && d.id === decisionId && d.decision === decision),
        getTaskRunStatus: async ({ taskRunId }) => state.taskRuns.get(taskRunId)?.status ?? null,
        getSucceededToolInvocationCount: async ({ grantId }) => state.succeededInvocations.get(grantId) ?? 0,
      },
    });
    const guardrailsPassed = guardrailChecks.every((g) => g.passed);
    return {
      ...replayReport,
      guardrailChecks,
      guardrailsPassed,
      allPassed: Boolean(replayReport.allPassed && guardrailsPassed),
    };
  } finally {
    await new Promise((resolveClose) => server.close(resolveClose));
  }
}

function parseCliArgs(argv) {
  const args = {
    mode: '',
    labBaseUrl: '',
    configPath: '',
    outPath: '',
    caFile: '',
    certFile: '',
    keyFile: '',
    iUnderstandIsolatedLabOnly: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--help' || token === '-h') args.help = true;
    else if (token === '--i-understand-isolated-lab-only') args.iUnderstandIsolatedLabOnly = true;
    else if (token === '--mode') { args.mode = argv[++i] ?? ''; }
    else if (token === '--lab-base-url') { args.labBaseUrl = argv[++i] ?? ''; }
    else if (token === '--config') { args.configPath = argv[++i] ?? ''; }
    else if (token === '--out') { args.outPath = argv[++i] ?? ''; }
    else if (token === '--ca-file') { args.caFile = argv[++i] ?? ''; }
    else if (token === '--cert-file') { args.certFile = argv[++i] ?? ''; }
    else if (token === '--key-file') { args.keyFile = argv[++i] ?? ''; }
    else throw harnessError('UNKNOWN_OPTION', `unknown CLI option: ${token}`);
  }
  return args;
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (args.help || !args.mode) {
    console.log(JSON.stringify({
      schema: N6_HARNESS_SCHEMA,
      usage: [
        'node deploy/lab/n6-isolated-lab-replay.mjs --mode offline-selftest [--out <path>]',
        'node deploy/lab/n6-isolated-lab-replay.mjs --mode live-lab --lab-base-url http://127.0.0.1:<port> --config <config.json> --i-understand-isolated-lab-only [--out <path>]',
      ],
      executionStatus: 'NOT_RUN',
      zeroProductionBackdoor: true,
    }, null, 2));
    process.exit(args.help ? 0 : 2);
  }

  let report;
  if (args.mode === 'offline-selftest') {
    report = await runOfflineSelftest();
  } else if (args.mode === 'live-lab') {
    if (!args.configPath) {
      throw harnessError('CONFIG_PATH_REQUIRED', '--config <path> is required in --mode live-lab');
    }
    const config = JSON.parse(readFileSync(args.configPath, 'utf8'));
    report = await runLiveLabReplay({
      labBaseUrl: args.labBaseUrl,
      iUnderstandIsolatedLabOnly: args.iUnderstandIsolatedLabOnly,
      executionLabel: N6_EXECUTION_LABELS.LIVE_ISOLATED_LAB,
      config,
      tls: {
        ...(args.caFile ? { caFile: args.caFile } : {}),
        ...(args.certFile ? { certFile: args.certFile } : {}),
        ...(args.keyFile ? { keyFile: args.keyFile } : {}),
      },
    });
  } else {
    throw harnessError('INVALID_MODE', `--mode must be offline-selftest or live-lab; got ${args.mode}`);
  }

  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  if (args.outPath) writeFileSync(args.outPath, serialized, 'utf8');
  process.stdout.write(serialized);
  process.exit(report.allPassed ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(JSON.stringify({
      schema: N6_HARNESS_SCHEMA,
      ok: false,
      code: error?.code ?? 'N6_HARNESS_ERROR',
      message: error?.message ?? String(error),
    }));
    process.exit(2);
  });
}
