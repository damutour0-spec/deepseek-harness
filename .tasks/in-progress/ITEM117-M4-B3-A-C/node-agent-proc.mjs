// Isolated item 117 node-agent process.
// Uses the product session protocol, loader, and session client. No copied whitelist.

process.title = 'node-agent-item117-ac';

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createNonceStore } from '../../../node-agent/session-protocol.mjs';
import { createSessionProtocol } from '../../../node-agent/session-client.mjs';
import { normalizeSessionEntries } from '../../../node-agent/session-protocol.mjs';
import { createSessionFixture } from '../../../node-agent/test/session-fixtures.mjs';

const GOV = process.env.GOV_URL;
const RUN_ID = process.env.LAB_RUN_ID;
const OUT = process.argv[2];
const fixture = createSessionFixture();
const items = [];

function digestOfText(text) {
  return `sha256:${createHash('sha256').update(text).digest('hex')}`;
}

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === 'nonce' || /password|privateKey|secret|token|cookie|connection/i.test(key)) out[key] = '[redacted]';
    else if (key === 'signature' && child && typeof child === 'object') out[key] = { ...redact(child), value: '[redacted]' };
    else out[key] = redact(child);
  }
  return out;
}

function record(id, status, evidence) {
  const row = { id, status, evidence: redact(evidence) };
  items.push(row);
  console.log(`${status} ${id}`);
  return row;
}

async function labFetch(path, init = {}) {
  const response = await fetch(new URL(path, GOV), {
    method: init.method ?? 'GET',
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      'x-lab-run': RUN_ID,
      ...(init.headers ?? {}),
    },
    body: init.body,
  });
  const text = await response.text();
  let payload = null;
  try { payload = text ? JSON.parse(text) : null; } catch { payload = { unparsed: text.slice(0, 300) }; }
  return {
    ok: response.ok,
    status: response.status,
    headers: { get: (name) => response.headers.get(name) },
    json: async () => payload,
    payload,
  };
}

function contextEntry(metadata, overrides = {}) {
  return {
    type: 'CONTEXT',
    ref: 'context.mfg-order',
    assetId: 'context.mfg-order',
    version: '1.2.0',
    assetVersionId: 'context.mfg-order@1.2.0',
    indexBuildId: null,
    providerRef: 'cp.mfg-order-context@1.2.0',
    delivery: 'REFERENCE',
    digest: digestOfText('item117-ac-context-entry'),
    accessScope: 'tenant:tenant-a',
    required: true,
    mandatory: true,
    metadata,
    ...overrides,
  };
}

function codeOf(error) {
  return error?.code ?? null;
}

function localNormalize(entry) {
  try {
    const [normalized] = normalizeSessionEntries([entry]);
    return { ok: true, code: null, entry: normalized };
  } catch (error) {
    return { ok: false, code: codeOf(error), message: String(error?.message ?? error).slice(0, 300) };
  }
}

function signedManifest(sessionId, entries) {
  return fixture.signManifest({
    ...fixture.manifest,
    sessionId,
    sessionManifestId: `sman.${sessionId}`,
    entries,
  });
}

async function counts() {
  const response = await labFetch('/lab/item117/counts');
  return response.payload?.counts ?? null;
}

const positiveDigest = digestOfText('item117-ac-context-reference');
const positiveRaw = contextEntry({
  schemaVersion: 'eaagp.context/v1',
  supportedSections: ['work', 'realtime'],
  freshnessSeconds: 30,
  verificationDigest: positiveDigest,
  evaluationRunId: 'aer.item117.ac.positive',
  unknownKey: 'drop-me',
  note: 'reference-only',
});

const positiveLocal = localNormalize(positiveRaw);
const positiveRemote = await labFetch('/lab/item117/normalize', {
  method: 'POST',
  body: JSON.stringify({ entries: [...fixture.entries, positiveRaw] }),
});
const remoteContext = (positiveRemote.payload?.entries ?? []).find((entry) => entry.type === 'CONTEXT');
const positiveEcho = positiveLocal.ok
  && positiveRemote.payload?.ok === true
  && positiveLocal.entry.metadata.verificationDigest === positiveDigest
  && positiveLocal.entry.metadata.evaluationRunId === 'aer.item117.ac.positive'
  && positiveLocal.entry.metadata.unknownKey === undefined
  && remoteContext?.metadata?.verificationDigest === positiveDigest
  && remoteContext?.metadata?.evaluationRunId === 'aer.item117.ac.positive'
  && remoteContext?.metadata?.unknownKey === undefined
  && positiveRemote.payload.before.market_session === positiveRemote.payload.after.market_session;
record('positive-normalize-echo', positiveEcho ? 'PASS' : 'FAIL', {
  localMetadata: positiveLocal.entry?.metadata ?? null,
  localCode: positiveLocal.code,
  remoteCode: positiveRemote.payload?.code ?? null,
  remoteRequestId: positiveRemote.payload?.requestId ?? null,
  remoteContext: remoteContext ?? null,
  countsUnchanged: positiveRemote.payload?.before?.market_session === positiveRemote.payload?.after?.market_session,
});

let positiveSessionId = null;
if (positiveEcho) {
  const normalizedEntries = positiveRemote.payload.entries;
  positiveSessionId = 'ses.item117.ac.positive';
  const manifest = signedManifest(positiveSessionId, normalizedEntries);
  const accepted = await labFetch('/lab/item117/accept-manifest', {
    method: 'POST',
    body: JSON.stringify({
      manifest,
      trustedKeys: fixture.trustedSessionKeys,
      now: fixture.now,
      persist: true,
    }),
  });
  const storedContext = accepted.payload?.context?.[0] ?? null;
  const unknownDroppedFromStore = storedContext?.metadata?.unknownKey === undefined
    && storedContext?.metadata?.verificationDigest === positiveDigest;
  const wrote = accepted.payload?.persisted === true
    && accepted.payload.after.market_session === accepted.payload.before.market_session + 1
    && accepted.payload.after.market_session_manifest === accepted.payload.before.market_session_manifest + 1
    && accepted.payload.after.authorization_decisions === accepted.payload.before.authorization_decisions
    && accepted.payload.after.market_grant === accepted.payload.before.market_grant;
  record('positive-persist-verified-manifest', accepted.payload?.ok === true && wrote && unknownDroppedFromStore ? 'PASS' : 'FAIL', {
    requestId: accepted.payload?.requestId ?? null,
    digest: accepted.payload?.digest ?? null,
    failures: accepted.payload?.failures ?? null,
    checks: accepted.payload?.checks ?? null,
    storedContext,
    before: accepted.payload?.before ?? null,
    after: accepted.payload?.after ?? null,
  });

  const artifactRoot = join(tmpdir(), `item117-ac-${RUN_ID}`);
  mkdirSync(artifactRoot, { recursive: true });
  const fetched = [];
  const protocol = createSessionProtocol({
    request: (path, init) => labFetch(path, init),
    identity: fixture.resourceKey,
    trustedKeys: fixture.trustedSessionKeys,
    nonceStore: createNonceStore(),
    resourceId: fixture.resource.resourceId,
    tenantId: fixture.resource.tenantId,
    artifactRoot,
    fetchArtifact: async ({ entry }) => {
      fetched.push(entry.type);
      return entry.type === 'SKILL' ? fixture.artifact : null;
    },
    probeConnector: fixture.probeConnector,
    applyConfig: fixture.applyConfig,
    now: () => fixture.now,
  });
  let fetchedManifest;
  let loadError = null;
  let report = null;
  try {
    fetchedManifest = await protocol.fetchManifest(positiveSessionId);
    report = await protocol.loadSession(fetchedManifest.manifest, {
      lease: { nonce: fetchedManifest.manifest.lease?.nonce },
    });
  } catch (error) {
    loadError = { code: error?.code ?? null, message: String(error?.message ?? error).slice(0, 500) };
  }
  const loaded = report?.loaded?.find((item) => item.type === 'CONTEXT') ?? null;
  const names = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, name.name);
      if (name.isDirectory()) walk(path);
      else names.push(path.slice(artifactRoot.length + 1));
    }
  };
  try { walk(artifactRoot); } catch { /* empty root */ }
  const contextFiles = names.filter((name) => name.includes('CONTEXT'));
  const echo = loaded?.reference?.metadata?.verificationDigest === positiveDigest
    && loaded?.reference?.metadata?.evaluationRunId === 'aer.item117.ac.positive'
    && loaded?.reference?.metadata?.unknownKey === undefined
    && loaded?.materialized === false
    && loaded?.registered === true
    && loaded?.path === undefined
    && !fetched.includes('CONTEXT')
    && contextFiles.length === 0;
  record('positive-node-load-reference-only', echo ? 'PASS' : 'FAIL', {
    headerDigest: fetchedManifest?.headerDigest ?? null,
    loadStatus: report?.status ?? null,
    loadError,
    loaded: loaded ? {
      status: loaded.status,
      delivery: loaded.delivery,
      materialized: loaded.materialized,
      registered: loaded.registered,
      path: loaded.path ?? null,
      reference: loaded.reference ?? null,
    } : null,
    fetchedTypes: fetched,
    artifactFiles: names,
    contextFiles,
  });
}

const negatives = [
  ['empty-evaluation-run-id', contextEntry({ schemaVersion: 'eaagp.context/v1', evaluationRunId: '' }), 'MF_INVALID_CONTEXT_ENTRY'],
  ['blank-evaluation-run-id', contextEntry({ schemaVersion: 'eaagp.context/v1', evaluationRunId: '   ' }), 'MF_INVALID_CONTEXT_ENTRY'],
  ['bad-verification-digest', contextEntry({ schemaVersion: 'eaagp.context/v1', verificationDigest: 'sha256:not-a-digest', evaluationRunId: 'aer.item117.ac.bad' }), 'MF_BAD_DIGEST'],
  ['uppercase-verification-digest', contextEntry({ schemaVersion: 'eaagp.context/v1', verificationDigest: `SHA256:${'ab'.repeat(32)}`, evaluationRunId: 'aer.item117.ac.bad' }), 'MF_BAD_DIGEST'],
  ['short-verification-digest', contextEntry({ schemaVersion: 'eaagp.context/v1', verificationDigest: `sha256:${'a'.repeat(63)}`, evaluationRunId: 'aer.item117.ac.bad' }), 'MF_BAD_DIGEST'],
  ['missing-index-build-id', (() => { const entry = contextEntry({ schemaVersion: 'eaagp.context/v1' }); delete entry.indexBuildId; return entry; })(), 'MF_INVALID_CONTEXT_ENTRY'],
  ['missing-provider-ref', (() => { const entry = contextEntry({ schemaVersion: 'eaagp.context/v1' }); delete entry.providerRef; return entry; })(), 'MF_INVALID_CONTEXT_ENTRY'],
  ['forbidden-content-key', contextEntry({ schemaVersion: 'eaagp.context/v1', content: 'must-not-materialize' }), 'MF_INVALID_CONTEXT_ENTRY'],
];

for (const [id, entry, expected] of negatives) {
  const before = await counts();
  const local = localNormalize(entry);
  const remote = await labFetch('/lab/item117/normalize', {
    method: 'POST',
    body: JSON.stringify({ entries: [entry] }),
  });
  const sessionId = `ses.item117.ac.${id}`;
  const manifest = signedManifest(sessionId, [...fixture.entries, entry]);
  const accepted = await labFetch('/lab/item117/accept-manifest', {
    method: 'POST',
    body: JSON.stringify({
      manifest,
      trustedKeys: fixture.trustedSessionKeys,
      now: fixture.now,
      persist: true,
    }),
  });
  const after = await counts();
  const failureCodes = (accepted.payload?.failures ?? []).map((failure) => failure.code);
  const noWrite = before
    && after
    && before.market_session === after.market_session
    && before.market_session_manifest === after.market_session_manifest
    && before.market_lease === after.market_lease
    && before.authorization_decisions === after.authorization_decisions
    && before.market_grant === after.market_grant
    && accepted.payload?.persisted === false;
  const codesMatch = local.code === expected && remote.payload?.code === expected && failureCodes.includes(expected);
  record(`negative-${id}`, codesMatch && noWrite ? 'PASS' : 'FAIL', {
    expected,
    localCode: local.code,
    remoteCode: remote.payload?.code ?? null,
    remoteStatus: remote.payload?.status ?? null,
    remoteRequestId: remote.payload?.requestId ?? null,
    verifyFailures: failureCodes,
    acceptRequestId: accepted.payload?.requestId ?? null,
    persisted: accepted.payload?.persisted ?? null,
    before,
    after,
  });
}

const absent = contextEntry({
  schemaVersion: 'eaagp.context/v1',
  supportedSections: ['work'],
  freshnessSeconds: 30,
});
const absentLocal = localNormalize(absent);
const absentRemote = await labFetch('/lab/item117/normalize', {
  method: 'POST',
  body: JSON.stringify({ entries: [absent] }),
});
record('observation-absent-evaluation-run-id-accepted', absentLocal.ok && absentRemote.payload?.ok === true && absentLocal.entry.metadata.evaluationRunId === undefined ? 'PASS' : 'FAIL', {
  note: 'At 4311dd9 a missing evaluationRunId key is still accepted. Only an empty or blank value fails as MF_INVALID_CONTEXT_ENTRY.',
  localMetadata: absentLocal.entry?.metadata ?? null,
  localCode: absentLocal.code,
  remoteCode: absentRemote.payload?.code ?? null,
  remoteOk: absentRemote.payload?.ok ?? null,
});

const unknownOnly = contextEntry({ unknownKey: 'not-a-verification' });
const unknownLocal = localNormalize(unknownOnly);
const unknownRemote = await labFetch('/lab/item117/normalize', {
  method: 'POST',
  body: JSON.stringify({ entries: [unknownOnly] }),
});
record('unknown-key-discarded-not-sufficient', unknownLocal.ok && unknownRemote.payload?.ok === true && unknownLocal.entry.metadata === undefined && (unknownRemote.payload.entries?.[0]?.metadata === undefined || unknownRemote.payload.entries?.[0]?.metadata === null) ? 'PASS' : 'FAIL', {
  localMetadata: unknownLocal.entry?.metadata ?? null,
  remoteMetadata: unknownRemote.payload?.entries?.[0]?.metadata ?? null,
  localCode: unknownLocal.code,
  remoteCode: unknownRemote.payload?.code ?? null,
});

const environment = await (await labFetch('/lab/item117/environment')).payload;
const summary = {
  pid: process.pid,
  title: process.title,
  node: process.version,
  execPath: process.execPath,
  argv: process.argv.slice(1),
  govUrl: GOV,
  positiveSessionId,
  items,
  environment: environment ? {
    pid: environment.pid,
    title: environment.title,
    node: environment.node,
    authDisabled: environment.authDisabled,
    runtimeIdentityMode: environment.runtimeIdentityMode,
    authzPepMode: environment.authzPepMode,
    marketKeys: environment.marketKeys,
    deploymentEnv: environment.deploymentEnv,
    database: environment.database,
    postgresVersion: environment.postgresVersion,
    migrations: environment.migrations,
  } : null,
};
writeFileSync(OUT, `${JSON.stringify(redact(summary), null, 2)}\n`);
const failed = items.filter((item) => item.status !== 'PASS');
console.log(`NODE_AGENT_DONE pass=${items.length - failed.length} fail=${failed.length}`);
process.exit(failed.length === 0 ? 0 : 2);
