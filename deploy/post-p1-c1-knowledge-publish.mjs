// Post-P1 C1 step 1: evaluate + publish knowledge.mfg-quality@1.0.0 through the EXISTING governance APIs.
// Evaluation uses the Knowledge technical gate `POST /api/v1/knowledge/versions/:versionId/evaluate`
// (P1-3b, eaagp.knowledge/v2 contentDigest semantics). The legacy `POST /api/v1/asset-evaluation-runs`
// cannot be used for knowledge v2: it hashes the legacy envelope {schema,deps,acl,source} and always
// reports contentDigest=failed for a contract-correct knowledge version.
// Publish then uses the existing `POST /api/v1/assets/:id/versions/:version/publish` (same-digest gate,
// pushes asset_definition.status to active). No SQL writes, no direct edits of eval_status/status.
// Runs INSIDE the governance container; admin JWT is minted in memory and never printed.
import { createHmac } from 'node:crypto';

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const ADMIN = '00002018';
const ASSET = 'knowledge.mfg-quality';
const VERSION = '1.0.0';
const VERSION_ID = `${ASSET}@${VERSION}`;
const DATASET = process.env.EVAL_DATASET || 'knowledge.mfg-quality@1.0.0+ragflow-published-kib';

if (!SECRET) { console.error('JWT_SECRET missing'); process.exit(2); }

function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub, iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return body + '.' + createHmac('sha256', SECRET).update(body).digest('base64url');
}

async function call(method, path, body, headers = {}) {
  const res = await fetch(GOV + path, {
    method,
    headers: { authorization: 'Bearer ' + jwt(ADMIN), 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 800) }; }
  return { status: res.status, data };
}

const evidence = { asset: ASSET, version: VERSION, versionId: VERSION_ID, steps: [] };
function record(step, res, extra = {}) {
  evidence.steps.push({ step, status: res.status, ...extra });
  console.log(`[${step}] HTTP ${res.status} ${JSON.stringify(extra).slice(0, 900)}`);
}
const ok = (s) => s >= 200 && s < 300;

// 0) read-only snapshot before
const before = await call('GET', `/api/v1/assets/${ASSET}`);
const beforeVersion = Array.isArray(before.data?.versions)
  ? before.data.versions.find((v) => v.version === VERSION)
  : null;
record('read_asset_before', before, {
  definitionStatus: before.data?.status ?? before.data?.definition?.status ?? null,
  versionEvalStatus: beforeVersion?.eval_status ?? null,
  versionLifecycle: beforeVersion?.lifecycle_state ?? null,
  contentDigest: beforeVersion?.content_digest ?? null,
});

// 1) Knowledge technical evaluation (P1-3b endpoint).
const evalRes = await call('POST', `/api/v1/knowledge/versions/${encodeURIComponent(VERSION_ID)}/evaluate`, {
  id: process.env.EVAL_RUN_ID || undefined,
  datasetVersion: DATASET,
  gateVersion: 'knowledge-technical-gate-v1',
  reason: 'Post-P1 C1: knowledge technical gate before role package composition',
});
record('knowledge_evaluation', evalRes, {
  evaluationRunId: evalRes.data?.evaluation?.id,
  runStatus: evalRes.data?.status,
  contentDigest: evalRes.data?.contentDigest,
  lifecycleState: evalRes.data?.lifecycleState,
  checks: Array.isArray(evalRes.data?.checks)
    ? evalRes.data.checks.map((c) => ({ key: c.key, passed: c.passed, warning: c.warning ?? false, evidence: c.evidence ?? null }))
    : null,
  code: evalRes.data?.error?.code ?? evalRes.data?.code,
  message: evalRes.data?.error?.message ?? evalRes.data?.message,
});
if (!ok(evalRes.status) || evalRes.data?.status !== 'passed') {
  console.log('EVIDENCE ' + JSON.stringify({ ...evidence, result: { ok: false, phase: 'knowledge_evaluation' } }));
  process.exit(3);
}

// 2) publish (existing API): requires the passed digest-bound evaluation, sets asset_definition.status=active.
const publishRes = await call('POST', `/api/v1/assets/${ASSET}/versions/${VERSION}/publish`, {});
record('publish', publishRes, {
  versionId: publishRes.data?.id,
  evaluationRunId: publishRes.data?.evaluation_run_id,
  contentDigest: publishRes.data?.content_digest,
  lifecycleState: publishRes.data?.lifecycle_state,
  code: publishRes.data?.error?.code ?? publishRes.data?.code,
  message: publishRes.data?.error?.message ?? publishRes.data?.message,
});
if (!ok(publishRes.status)) {
  console.log('EVIDENCE ' + JSON.stringify({ ...evidence, result: { ok: false, phase: 'publish' } }));
  process.exit(5);
}

// 3) read-back: definition + version + lifecycle projection
const after = await call('GET', `/api/v1/assets/${ASSET}`);
const afterVersion = Array.isArray(after.data?.versions)
  ? after.data.versions.find((v) => v.version === VERSION)
  : null;
const lifecycle = await call('GET', `/api/v1/asset-versions/${encodeURIComponent(VERSION_ID)}/lifecycle`);
record('read_asset_after', after, {
  definitionStatus: after.data?.status ?? after.data?.definition?.status ?? null,
  currentVersion: after.data?.current_version ?? after.data?.definition?.current_version ?? null,
  versionEvalStatus: afterVersion?.eval_status ?? null,
  versionLifecycle: afterVersion?.lifecycle_state ?? null,
  versionStatus: afterVersion?.status ?? null,
  contentDigest: afterVersion?.content_digest ?? null,
});
record('read_lifecycle', lifecycle, {
  state: lifecycle.data?.state ?? lifecycle.data?.lifecycleState ?? null,
  events: Array.isArray(lifecycle.data?.events)
    ? lifecycle.data.events.map((e) => ({ from: e.from_state, to: e.to_state, reason: e.reason, occurredAt: e.occurred_at, actor: e.actor ?? e.actor_id }))
    : null,
});

const result = {
  ok: (after.data?.status ?? after.data?.definition?.status) === 'active'
    && (afterVersion?.eval_status === 'passed')
    && (afterVersion?.lifecycle_state === 'PUBLISHED'),
  evaluationRunId: evalRes.data?.evaluation?.id ?? null,
  evaluationStatus: evalRes.data?.status ?? null,
  contentDigest: afterVersion?.content_digest ?? null,
  definitionStatus: after.data?.status ?? after.data?.definition?.status ?? null,
  versionEvalStatus: afterVersion?.eval_status ?? null,
  lifecycleState: afterVersion?.lifecycle_state ?? null,
};
evidence.result = result;
console.log('EVIDENCE ' + JSON.stringify(evidence));
if (!result.ok) process.exit(6);
