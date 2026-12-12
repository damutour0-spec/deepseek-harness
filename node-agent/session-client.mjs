// 会话装载 / Ready 回传的节点侧编排（DELIV S3 客户端，E-02 → 装载 → E-03）。
//
// 流程（resource-manifest-contract §6.1 / ready-evidence-schema §5）：
//   1. E-02 取签名 SessionManifest → 复算 digest（含 X-EAAGP-Manifest-Digest）→ 验签 → 校验
//      schema/audience/tenant/lease/nonce/entries（fail-closed，任一项失败停止装载）；
//   2. 按 entries 逐项装载（session-loader.mjs），记录 loaded/degraded/connectors/失败码；
//   3. 构造签名 Ready 证据（session-ready.mjs）并做 11 步本地预检；
//   4. E-03 回传证据；nonce 在回传前落本地单次记录，重复使用同一 Manifest 直接拒绝。
//
// 传输、时钟、运行时探针与信任库全部注入，生产由 node-agent.mjs 提供 mTLS transport。
import {
  SessionProtocolError,
  SESSION_MANIFEST_SCHEMA_VERSION,
  assertManifestDigestHeader,
  assertSessionManifest,
  digestOf,
  fail,
  nowMs,
} from './session-protocol.mjs';
import { loadSessionEntries } from './session-loader.mjs';
import {
  ONTOLOGY_ARTIFACT_MEDIA_TYPE,
  ONTOLOGY_ENTRY_TYPE,
  ONTOLOGY_LOAD_ERRORS,
} from './ontology-artifact.mjs';
import { buildReadyEvidence, validateReadyEvidenceLocal } from './session-ready.mjs';

export const DEFAULT_SESSION_PATHS = {
  base: '/market/sessions',
  manifest: (sessionId, base = '/market/sessions') => `${base}/${encodeURIComponent(sessionId)}/manifest`,
  ready: (sessionId, base = '/market/sessions') => `${base}/${encodeURIComponent(sessionId)}/ready`,
  content: (sessionId, entryRef, base = '/market/sessions') => `${base}/${encodeURIComponent(sessionId)}/entries/${encodeURIComponent(entryRef)}/content`,
  pending: (base = '/market/sessions') => `${base}?status=MANIFEST_READY`,
  /**
   * B-1（docs/ops/b-1-get-sessions-pdp-issue.md）：节点会话发现专用路由。
   * 与 human/legacy 的 `/market/sessions` 分离：节点身份 + 路径 nodeId 绑定 + handler 级
   * `mkt.session.read` 授权；`pendingRoute='nodes'` 时启用。
   */
  nodeSessions: (nodeId) => `/nodes/${encodeURIComponent(nodeId)}/sessions`,
};

async function readResponseBytes(response) {
  if (!response) return null;
  // transportRequest 提供 bytes()；测试/其它适配器可用 arrayBuffer()/buffer()。
  if (typeof response.bytes === 'function') return Buffer.from(await response.bytes());
  if (typeof response.arrayBuffer === 'function') {
    const buf = await response.arrayBuffer();
    return Buffer.from(buf);
  }
  if (typeof response.buffer === 'function') return Buffer.from(await response.buffer());
  if (Buffer.isBuffer(response.body)) return response.body;
  // 不提供 text() 兜底：二进制 artifact 被 utf8 解码后再复算 digest 会静默改变字节。
  return null;
}

function errorCodeOf(payload) {
  return typeof payload?.error?.code === 'string' ? payload.error.code : null;
}

/** 治理面 ARTIFACT 内容下载的单一来源 fetcher。 */
export function createGovernanceArtifactFetcher({ request, contentPath } = {}) {
  const pathOf = contentPath ?? ((sessionId, entryRef) => DEFAULT_SESSION_PATHS.content(sessionId, entryRef));
  return async ({ entry, sessionId } = {}) => {
    if (typeof request !== 'function') {
      fail('LOAD_ARTIFACT_UNAVAILABLE', 'artifact content request transport is required');
    }
    if (!sessionId || !entry?.ref) {
      fail('LOAD_ARTIFACT_UNAVAILABLE', 'sessionId and entry.ref are required to fetch artifact content');
    }
    const label = `${entry.ref}@${entry.version ?? '?'}`;
    const path = pathOf(sessionId, entry.ref);
    let response;
    try {
      response = await request(path, {
        method: 'GET',
        headers: {
          // ONTOLOGY 的媒体类型是 `application/vnd.eaagp.ontology+json`（P0-4 §4.2）；
          // 旧 SKILL 通道仍请求 octet-stream。
          accept: entry.type === ONTOLOGY_ENTRY_TYPE
            ? `${ONTOLOGY_ARTIFACT_MEDIA_TYPE}, application/octet-stream`
            : 'application/octet-stream',
        },
      });
    } catch (error) {
      // 网络/mTLS 失败与 HTTP 失败同属“内容不可用”，但绝不允许回退到 /skills 来源。
      fail('LOAD_ARTIFACT_UNAVAILABLE', `fetch artifact ${label} failed: ${error?.message ?? String(error)}`);
    }
    if (!response?.ok) {
      let serverCode = null;
      try { serverCode = errorCodeOf(await response?.json?.()); } catch { /* body 不是 JSON */ }
      fail(
        'LOAD_ARTIFACT_UNAVAILABLE',
        `fetch artifact ${label} failed: HTTP ${response?.status ?? 'unknown'}${serverCode ? ` ${serverCode}` : ''}`,
      );
    }
    if (entry.type === ONTOLOGY_ENTRY_TYPE) {
      // P0-4 §4.2 响应头：存在时必须与 Entry 一致（不一致 = 内容分派错误，fail-closed）。
      // 头部缺失不降级为“跳过校验”，字节 sha256/schemaVersion 仍由 session-loader 强制校验。
      const headerDigest = headerValue(response.headers, 'x-eaagp-content-digest');
      const headerType = headerValue(response.headers, 'x-eaagp-entry-type');
      const headerVersion = headerValue(response.headers, 'x-eaagp-entry-version');
      if (headerType && headerType !== ONTOLOGY_ENTRY_TYPE) {
        fail(ONTOLOGY_LOAD_ERRORS.METADATA_INVALID, `artifact ${label} served as ${headerType}, expected ONTOLOGY`);
      }
      if (headerVersion && headerVersion !== entry.version) {
        fail(ONTOLOGY_LOAD_ERRORS.METADATA_INVALID, `artifact ${label} served version ${headerVersion}, expected ${entry.version}`);
      }
      if (headerDigest && headerDigest !== entry.digest) {
        fail(ONTOLOGY_LOAD_ERRORS.DIGEST_MISMATCH, `artifact ${label} served digest ${headerDigest}, expected ${entry.digest}`);
      }
    }
    let bytes;
    try {
      bytes = await readResponseBytes(response);
    } catch (error) {
      fail('LOAD_ARTIFACT_UNAVAILABLE', `read artifact ${label} failed: ${error?.message ?? String(error)}`);
    }
    if (!bytes || bytes.length === 0) {
      fail('LOAD_ARTIFACT_UNAVAILABLE', `artifact ${label} has no content`);
    }
    return bytes;
  };
}

function headerValue(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') return headers.get(name);
  const lower = String(name).toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== lower) continue;
    return Array.isArray(value) ? value[0] : value;
  }
  return null;
}

async function readJson(response) {
  try {
    return await response?.json();
  } catch {
    return null;
  }
}

/**
 * R4-01 E-02 整改：外层 `session`/`lease` 副本不得覆盖已验签 Manifest 的内容。
 *
 * 仅在响应里出现外层副本字段时逐项比对；缺失的外层字段不推断（节点继续用签名
 * Manifest 的值）。任一与签名 Manifest 冲突即 fail-closed，且在装载/Ready 之前就拒绝，
 * 避免把未签名副本当成授权依据。
 */
function assertOuterCopyConsistent(manifest, payload) {
  const outerSession = payload?.session && typeof payload.session === 'object' ? payload.session : null;
  const outerLease = (outerSession?.lease && typeof outerSession.lease === 'object' ? outerSession.lease : null)
    ?? (payload?.lease && typeof payload.lease === 'object' ? payload.lease : null);
  const mismatches = [];
  if (outerSession) {
    if (outerSession.sessionId !== undefined && outerSession.sessionId !== manifest.sessionId) mismatches.push('session.sessionId');
    if (outerSession.tenantId !== undefined && outerSession.tenantId !== manifest.tenantId) mismatches.push('session.tenantId');
    if (outerSession.sessionManifestDigest !== undefined
      && outerSession.sessionManifestDigest !== manifest.contentDigest) mismatches.push('session.sessionManifestDigest');
    if (outerSession.revocationEpoch !== undefined
      && outerSession.revocationEpoch !== manifest.revocationEpoch) mismatches.push('session.revocationEpoch');
  }
  if (outerLease) {
    if (outerLease.leaseId !== undefined && outerLease.leaseId !== manifest.lease?.leaseId) mismatches.push('lease.leaseId');
    if (outerLease.nonce !== undefined && outerLease.nonce !== manifest.lease?.nonce) mismatches.push('lease.nonce');
    if (outerLease.audience !== undefined && outerLease.audience !== manifest.lease?.audience) mismatches.push('lease.audience');
  }
  if (mismatches.length) {
    fail('SES_OUTER_COPY_MISMATCH',
      `E-02 outer copy ${mismatches.join(', ')} disagrees with the signed SessionManifest`);
  }
  return { outerSession, outerLease };
}

async function resolveOption(value, context) {
  return typeof value === 'function' ? value(context) : value;
}

/**
 * @param {object} options
 * @param {(path:string, init:object)=>Promise<{ok:boolean,status:number,headers?:any,json:()=>Promise<any>}>} options.request
 * @param {{privateKey:any,publicKey:string,keyId:string}} options.identity 资源身份密钥
 * @param {Array<{keyId:string,publicKey:string}>} options.trustedKeys 会话 Manifest 信任库
 * @param {object} options.nonceStore createNonceStore() 结果
 * @param {string} options.resourceId 本资源 resourceId（audience 校验必需）
 * @param {string} [options.tenantId] 本资源 tenant 绑定（可选加强）
 */
export function createSessionProtocol(options = {}) {
  const {
    request,
    identity,
    trustedKeys = [],
    nonceStore,
    resourceId = null,
    tenantId = null,
    artifactRoot = null,
    // P0-5：ONTOLOGY 落盘根（实例级）。缺省由 session-loader 从 artifactRoot 推导。
    ontologyRoot = null,
    sessionBase = DEFAULT_SESSION_PATHS.base,
    paths: pathOverrides = null,
    /** B-1：`legacy`（默认，`/market/sessions`）或 `nodes`（专用节点发现路由，需 `nodeId`）。 */
    pendingRoute = 'legacy',
    nodeId = null,
    readyTimeoutSeconds = 120,
    allowDegradedReady,
    runtimeRequirements = null,
    loadDurationMs = 0,
    logger = console,
    now,
  } = options;

  if (typeof request !== 'function') throw new Error('session protocol requires a request(path, init) transport');
  if (!identity?.privateKey) throw new Error('session protocol requires a resource identity');
  if (!nonceStore?.remember) throw new Error('session protocol requires a nonce store');
  if (pendingRoute !== 'legacy' && pendingRoute !== 'nodes') {
    throw new Error(`session protocol pendingRoute must be 'legacy' or 'nodes' (got ${String(pendingRoute)})`);
  }
  // B-1：专用节点发现路由要求路径 nodeId；缺配置时构造即 fail-closed，不静默回退 legacy。
  if (pendingRoute === 'nodes' && !nodeId) {
    throw new Error("session protocol pendingRoute='nodes' requires nodeId (NODE_ID)");
  }

  const paths = {
    manifest: pathOverrides?.manifest ?? ((sessionId) => DEFAULT_SESSION_PATHS.manifest(sessionId, sessionBase)),
    ready: pathOverrides?.ready ?? ((sessionId) => DEFAULT_SESSION_PATHS.ready(sessionId, sessionBase)),
    pending: pathOverrides?.pending ?? (pendingRoute === 'nodes'
      ? (query = '') => `${DEFAULT_SESSION_PATHS.nodeSessions(nodeId)}?status=MANIFEST_READY${query}`
      : (query = '') => `${DEFAULT_SESSION_PATHS.pending(sessionBase)}${query}`),
  };
  const clock = () => (typeof now === 'function' ? now() : now ?? new Date());

  function assertResourceBinding() {
    if (!resourceId) {
      fail('SM_RESOURCE_ID_UNCONFIGURED', 'SESSION_RESOURCE_ID is required: manifest audience cannot be verified without the registered resourceId');
    }
  }

  async function fetchManifest(sessionId) {
    if (typeof sessionId !== 'string' || !sessionId) fail('SESSION_FETCH_FAILED', 'sessionId is required to fetch a SessionManifest');
    assertResourceBinding();
    const response = await request(paths.manifest(sessionId), {
      method: 'GET',
      headers: { accept: 'application/json' },
    });
    const payload = await readJson(response);
    if (!response?.ok) {
      const code = payload?.error?.code ?? payload?.code ?? null;
      fail(
        'SESSION_FETCH_FAILED',
        `fetch SessionManifest ${sessionId} failed: HTTP ${response?.status ?? 'unknown'}${code ? ` ${code}` : ''}`,
      );
    }
    const manifest = payload?.manifest ?? payload;
    if (!manifest || typeof manifest !== 'object' || manifest.schemaVersion !== SESSION_MANIFEST_SCHEMA_VERSION) {
      fail('SESSION_FETCH_FAILED', 'E-02 response does not contain a supported SessionManifest');
    }
    if (manifest.sessionId !== sessionId) {
      fail('SESSION_FETCH_FAILED', `E-02 returned SessionManifest for session ${String(manifest.sessionId)}, expected ${sessionId}`);
    }
    const headerDigest = headerValue(response.headers, 'x-eaagp-manifest-digest');
    assertManifestDigestHeader(manifest, headerDigest ?? null);
    const verification = assertSessionManifest(manifest, {
      trustedKeys,
      now: clock(),
      expectedResourceId: resourceId,
      expectedTenantId: tenantId ?? undefined,
      usedNonces: nonceStore.all(),
    });
    // 验签通过后先做外层副本一致性检查：冲突立即拒绝，不进入装载。
    assertOuterCopyConsistent(manifest, payload);
    return {
      manifest,
      verification,
      session: payload?.session ?? null,
      lease: payload?.lease ?? null,
      serverTime: payload?.serverTime ?? null,
      headerDigest,
    };
  }

  function sessionFrom(fetched) {
    const manifest = fetched.manifest;
    const serverSession = fetched.session ?? {};
    const outerLease = serverSession.lease ?? fetched.lease ?? null;
    return {
      sessionId: manifest.sessionId,
      // 签名覆盖的字段一律用已验签 Manifest；外层副本只保留签名里没有的运行态字段。
      tenantId: manifest.tenantId,
      status: serverSession.status ?? 'MANIFEST_READY',
      sessionManifestDigest: manifest.contentDigest,
      revocationEpoch: manifest.revocationEpoch,
      lease: {
        leaseId: manifest.lease.leaseId,
        nonce: manifest.lease.nonce,
        sequence: manifest.lease.sequence,
        status: outerLease?.status ?? 'ISSUED',
      },
      manifestStatus: serverSession.manifestStatus ?? 'ACTIVE',
      grant: serverSession.grant ?? null,
      resource: serverSession.resource ?? null,
    };
  }

  async function loadSession(manifest, session = null) {
    return loadSessionEntries({
      manifest,
      now: clock(),
      durationMs: loadDurationMs,
      artifactRoot,
      ontologyRoot,
      fetchArtifact: options.fetchArtifact ?? null,
      probeConnector: options.probeConnector ?? null,
      probeTool: options.probeTool ?? null,
      probeReference: options.probeReference ?? null,
      applyConfig: options.applyConfig ?? null,
      maxArtifactBytes: options.maxArtifactBytes,
      expectedNonce: session?.lease?.nonce,
    });
  }

  async function buildEvidence({ manifest, loadReport, session = null, serverTime = null, lease = null }) {
    const context = { manifest, loadReport, session };
    const moment = clock();
    const clockSkewMs = options.clockSkewMs !== undefined
      ? options.clockSkewMs
      : (serverTime ? Date.parse(serverTime) - nowMs(moment) : undefined);
    const pep = await resolveOption(options.pep, context);
    const runtimeConfigApplied = await resolveOption(options.runtimeConfigApplied, context);
    const executorVersions = await resolveOption(options.executorVersions, context);
    return buildReadyEvidence({
      manifest,
      loadReport,
      identity,
      resource: session?.resource ?? null,
      pep: pep ?? null,
      runtimeConfigApplied: runtimeConfigApplied ?? null,
      executorVersions: executorVersions ?? {},
      clockSkewMs,
      now: moment,
      lease,
    });
  }

  function preflight({ evidence, session, manifest, now: at = clock() }) {
    return validateReadyEvidenceLocal({
      evidence,
      session,
      manifest,
      resource: session?.resource ?? null,
      grant: session?.grant ?? null,
      manifestStatus: session?.manifestStatus ?? 'ACTIVE',
      trustedKeys: [{ keyId: identity.keyId, publicKey: identity.publicKey }],
      now: at,
      usedNonces: nonceStore.all(),
      readyTimeoutSeconds,
      allowDegradedReady,
      runtimeRequirements,
    });
  }

  async function submitReady(sessionId, evidence) {
    const nonce = evidence?.lease?.nonce;
    // 先落本地单次记录再发送：网络失败后同一 Manifest 不可重试（契约要求换新 nonce）。
    nonceStore.remember(nonce, {
      sessionId,
      manifestDigest: evidence?.sessionManifestDigest ?? null,
      readyEvidenceId: evidence?.readyEvidenceId ?? null,
      result: evidence?.result ?? null,
    });
    const idempotencyKey = digestOf({
      sessionId,
      manifestDigest: evidence?.sessionManifestDigest ?? null,
      nonce,
    });
    const response = await request(paths.ready(sessionId), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
      body: JSON.stringify(evidence),
    });
    const body = await readJson(response);
    if (response?.ok) {
      return { ok: true, httpStatus: response.status, status: body?.status ?? null, lease: body?.lease ?? null, body };
    }
    return {
      ok: false,
      httpStatus: response?.status ?? null,
      errorCode: body?.error?.code ?? body?.code ?? 'READY_REJECTED',
      error: body?.error ?? body ?? null,
      body,
    };
  }

  /**
   * 完整跑一次会话：取 Manifest → 验签 → 装载 → 生成证据 → 本地预检 → E-03。
   * 返回值区分失败阶段，便于节点日志/证据回查；不会把验证失败的 Manifest 用于装载。
   */
  async function runSession(sessionId) {
    const fetched = await fetchManifest(sessionId);
    const manifest = fetched.manifest;
    const session = sessionFrom(fetched);
    const loadReport = await loadSession(manifest, session);
    const evidence = await buildEvidence({
      manifest,
      loadReport,
      session,
      serverTime: fetched.serverTime,
      lease: null,
    });
    const check = preflight({ evidence, session, manifest });

    if (loadReport.status === 'FAILED') {
      let submission = null;
      try {
        submission = await submitReady(sessionId, evidence);
      } catch (error) {
        submission = { ok: false, errorCode: error?.code ?? 'READY_SUBMIT_FAILED', error: error?.message ?? String(error) };
      }
      if (!submission.ok) {
        logger.error?.(`[node-agent] session ${sessionId} Ready 拒绝/未确认：${submission.errorCode ?? 'unknown'}`);
      }
      return {
        ok: false,
        phase: 'load',
        errorCode: loadReport.failures[0]?.code ?? 'LOAD_FAILED',
        fetched,
        session,
        manifest,
        loadReport,
        evidence,
        preflight: check,
        submission,
      };
    }

    if (!check.ok) {
      logger.error?.(`[node-agent] session ${sessionId} Ready 本地预检失败：${check.errorCode}`);
      return {
        ok: false,
        phase: 'preflight',
        errorCode: check.errorCode,
        fetched,
        session,
        manifest,
        loadReport,
        evidence,
        preflight: check,
        submission: null,
      };
    }

    const submission = await submitReady(sessionId, evidence);
    return {
      ok: submission.ok,
      phase: 'submitted',
      errorCode: submission.ok ? null : submission.errorCode,
      fetched,
      session,
      manifest,
      loadReport,
      evidence,
      preflight: check,
      submission,
    };
  }

  async function listPending(extraQuery = '') {
    assertResourceBinding();
    const base = paths.pending('');
    const separator = base.includes('?') ? '&' : '?';
    const response = await request(`${base}${separator}resourceId=${encodeURIComponent(resourceId)}${extraQuery}`, {
      method: 'GET',
      headers: { accept: 'application/json' },
    });
    const payload = await readJson(response);
    if (!response?.ok) {
      const code = payload?.error?.code ?? payload?.code ?? null;
      fail('SESSION_FETCH_FAILED', `list pending sessions failed: HTTP ${response?.status ?? 'unknown'}${code ? ` ${code}` : ''}`);
    }
    return Array.isArray(payload?.items) ? payload.items : [];
  }

  return {
    fetchManifest,
    loadSession,
    buildEvidence,
    preflight,
    submitReady,
    runSession,
    listPending,
    identity,
    resourceId,
    tenantId,
    paths,
  };
}

export { SessionProtocolError };
