// GAPA-R1-05 scenario runner. Business operations go through the real
// governance HTTP API with real bearer auth / mTLS and real PostgreSQL.
// Base LAB data (tenants/users/policies/type bindings) is prepared separately.
import { join } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { loadEnv, poolOf, makeHttp, Evidence, writeEvidence, rid, DIGEST, assert } from './lib.mjs';

const runId = process.argv[3] || `run-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const only = process.argv[2] || 'all';
const env = loadEnv();
const h = makeHttp(env);
const pool = poolOf(env);
const evidenceDir = join(process.cwd(), '.tasks', 'in-progress', 'GAPA-R1-05', 'evidence', runId);
mkdirSync(evidenceDir, { recursive: true });
// Decision increments must be scoped to this run, not the whole LAB database.
const RUN_STARTED_AT = new Date().toISOString();

const R = {
  A: 'tenant-a', B: 'tenant-b',
  ownerA: 'u.owner.a', viewA: 'u.view.a', editA: 'u.edit.a', maintainA: 'u.maintain.a',
  outsiderA: 'u.outsider.a', deniedA: 'u.denied.a', adminA: 'u.admin.a',
  approver1: 'u.approver.a1', approver2: 'u.approver.a2',
  ownerB: 'u.owner.b', viewB: 'u.view.b', editB: 'u.edit.b',
};

async function snapshot(tables) {
  const out = {};
  for (const t of tables) out[t] = Number((await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n);
  return out;
}
async function deltaAfter(tables, before) {
  const out = {};
  for (const t of tables) out[t] = Number((await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n) - (before[t] ?? 0);
  return out;
}

const summary = (res) => ({ status: res.status, body: res.json ?? res.text });

async function createAsset(ec, opts) {
  const { assetId, owner, kind = 'skill', canonicalKind = 'skill', extra = {} } = opts;
  const res = await h.human(owner, 'POST', '/api/v1/assets', { id: assetId, kind, name: `R105 ${assetId}`, canonicalKind, ...extra });
  ec.check(`${assetId}.create`, res.status === 200, summary(res));
  ec.id(`${assetId}.create`, res.json);
  return res;
}
async function grant(ec, owner, assetId, subject, permission, versionId = null) {
  const res = await h.human(owner, 'POST', `/api/v1/assets/${encodeURIComponent(assetId)}/permissions`, {
    subjectKind: 'user', subject, permission, ...(versionId ? { versionId } : {}),
  });
  ec.check(`${assetId}.grant.${subject}.${permission}`, res.status === 200, summary(res));
  return res;
}
async function createDraft(ec, user, assetId, draftId, content = { schema: { name: 'r105' } }) {
  const res = await h.human(user, 'POST', `/api/v1/assets/${encodeURIComponent(assetId)}/drafts`, { id: draftId, content });
  ec.check(`${draftId}.create`, res.status === 200, summary(res));
  return res;
}
async function freezeVersion(ec, user, assetId, version, content = { schema: { name: 'r105' }, deps: [], acl: {}, source: { origin: 'r105-lab' } }) {
  const res = await h.human(user, 'POST', `/api/v1/assets/${encodeURIComponent(assetId)}/versions`, { version, ...content });
  ec.check(`freeze.${assetId}@${version}`, res.status === 200, summary(res));
  return res;
}
async function evalRun(ec, user, versionId, digest) {
  const res = await h.human(user, 'POST', '/api/v1/asset-evaluation-runs', {
    assetVersionId: versionId, contentDigest: digest, datasetVersion: 'ds.r105', gateVersion: 'gate.r105', status: 'passed',
  });
  ec.check(`eval.${versionId}`, res.status === 200, summary(res));
  return res;
}
async function lifecycle(ec, user, versionId, body) {
  const res = await h.human(user, 'POST', `/api/v1/asset-versions/${encodeURIComponent(versionId)}/lifecycle`, body);
  ec.check(`lifecycle.${versionId}.${body.to}`, res.status === 200, summary(res));
  return res;
}

// ---------- Scenario 1: same-tenant VIEW / EDIT / MAINTAIN + PDP vs AssetPermission ----------
async function scenario1() {
  const ec = new Evidence('s1-same-tenant');
  const A = rid('asset.s1');
  const V1 = `${A}@1.0.0`;
  await createAsset(ec, { assetId: A, owner: R.ownerA });
  await grant(ec, R.ownerA, A, R.viewA, 'VIEW');
  await grant(ec, R.ownerA, A, R.editA, 'EDIT');
  await grant(ec, R.ownerA, A, R.maintainA, 'MAINTAIN');

  // VIEW can read
  const vread = await h.human(R.viewA, 'GET', `/api/v1/assets/${encodeURIComponent(A)}/drafts`);
  ec.check('VIEW read drafts 200', vread.status === 200, summary(vread));
  // VIEW cannot write (PDP allows, AssetPermission denies)
  const vwrite = await h.human(R.viewA, 'POST', `/api/v1/assets/${encodeURIComponent(A)}/drafts`, { id: rid('draft.s1.view') });
  ec.check('VIEW write denied 403', vwrite.status === 403, summary(vwrite));
  ec.id('s1.viewDeny', vwrite.json?.error?.decisionId ?? null);

  // EDIT can create + update draft
  const dA = rid('draft.s1.edit');
  const created = await createDraft(ec, R.editA, A, dA);
  const revision = created.json?.revision ?? 1;
  const upd = await h.human(R.editA, 'PUT', `/api/v1/assets/${encodeURIComponent(A)}/drafts/${encodeURIComponent(dA)}`, {
    revision, content: { schema: { name: 'r105-edited' } },
  });
  ec.check('EDIT update draft 200', upd.status === 200, summary(upd));
  // EDIT cannot freeze / publish / deprecate
  const fz = await h.human(R.editA, 'POST', `/api/v1/assets/${encodeURIComponent(A)}/drafts/${encodeURIComponent(dA)}/freeze`, { version: '9.9.9', schema: { name: 'x' } });
  ec.check('EDIT freeze denied 403', fz.status === 403, summary(fz));
  const pub = await h.human(R.editA, 'POST', `/api/v1/assets/${encodeURIComponent(A)}/versions/9.9.9/publish`, {});
  ec.check('EDIT publish denied 403/404 (no privilege escalation)', pub.status === 403 || pub.status === 404, summary(pub));
  const dep = await h.human(R.editA, 'POST', `/api/v1/assets/${encodeURIComponent(A)}/deprecate`, {});
  ec.check('EDIT deprecate denied 403', dep.status === 403, summary(dep));

  // MAINTAIN freezes via real version API
  const frz = await freezeVersion(ec, R.maintainA, A, '1.0.0');
  const digest = frz.json?.content_digest;
  ec.id('s1.versionDigest', digest);
  assert(typeof digest === 'string' && digest.startsWith('sha256:'), 'version digest missing');
  // MAINTAIN deprecates (existing policy path)
  const dep2 = await h.human(R.maintainA, 'POST', `/api/v1/assets/${encodeURIComponent(A)}/deprecate`, {});
  ec.check('MAINTAIN deprecate 200 or already-deprecated 409', dep2.status === 200 || dep2.status === 409, summary(dep2));

  // AssetPermission does not replace Decision: explicit PDP DENY for operator on draft update.
  const dIsolated = rid('draft.s1.pdpdeny');
  await h.human(R.editA, 'POST', `/api/v1/assets/${encodeURIComponent(A)}/drafts`, { id: dIsolated });
  const beforeRev = (await pool.query('SELECT revision FROM asset_drafts WHERE id=$1', [dIsolated])).rows[0]?.revision;
  await pool.query("INSERT INTO policy (subject,resource,action,data_scope,effect) VALUES ('operator','asset-draft:*','ast.draft.update',NULL,'deny')");
  const denyRes = await h.human(R.editA, 'PUT', `/api/v1/assets/${encodeURIComponent(A)}/drafts/${encodeURIComponent(dIsolated)}`, { revision: beforeRev, content: { x: 1 } });
  await pool.query("DELETE FROM policy WHERE subject='operator' AND resource='asset-draft:*' AND action='ast.draft.update' AND effect='deny'");
  const afterRev = (await pool.query('SELECT revision FROM asset_drafts WHERE id=$1', [dIsolated])).rows[0]?.revision;
  ec.check('explicit PDP DENY overrides AssetPermission EDIT', denyRes.status === 403, summary(denyRes));
  ec.check('PDP DENY produced no business side effect', afterRev === beforeRev, { beforeRev, afterRev });
  ec.id('s1.pdpDenyDecision', denyRes.json?.error?.decisionId ?? null);

  // PDP allow but no AssetPermission: outsider (operator) has base VIEW only.
  const noPerm = await h.human(R.outsiderA, 'POST', `/api/v1/assets/${encodeURIComponent(A)}/drafts`, { id: rid('draft.s1.outsider') });
  ec.check('PDP allow without AssetPermission EDIT denied 403', noPerm.status === 403, summary(noPerm));

  // Evidence: decisions and audit exist for these paths
  const dec = await pool.query(
    "SELECT id,subject,resource,action,decision,reason FROM authorization_decisions WHERE action IN ('ast.draft.create','ast.draft.update') AND resource LIKE $1 ORDER BY decided_at DESC LIMIT 20",
    [`%${A}%`]);
  ec.id('s1.decisions', dec.rows);
  ewrite('s1', ec);
  return ec;
}

function denialShape(res) {
  return `${res.status}|${res.json?.error?.code ?? ''}|${res.json?.error?.message ?? ''}`;
}
function denialLeaks(res) {
  return res.text.includes('decisionId') || res.text.includes('dec_');
}

// ---------- Scenario 2: cross-tenant isolation and no existence leak ----------
async function scenario2() {
  const ec = new Evidence('s2-cross-tenant');
  const A = rid('asset.s2.a'); const B = rid('asset.s2.b');
  const VA = `${A}@1.0.0`; const VB = `${B}@1.0.0`;
  await createAsset(ec, { assetId: A, owner: R.ownerA });
  await createAsset(ec, { assetId: B, owner: R.ownerB });
  await grant(ec, R.ownerA, A, R.editA, 'EDIT');
  const dA = rid('draft.s2.a'); const dB = rid('draft.s2.b');
  await createDraft(ec, R.ownerA, A, dA);
  await createDraft(ec, R.ownerB, B, dB);
  const fA = await freezeVersion(ec, R.ownerA, A, '1.0.0');
  const fB = await freezeVersion(ec, R.ownerB, B, '1.0.0');
  await evalRun(ec, R.ownerA, VA, fA.json?.content_digest);
  await evalRun(ec, R.ownerB, VB, fB.json?.content_digest);
  // A second tenant-a evaluation so a cursor exists for the cursor-scope check.
  const A2 = rid('asset.s2.a2'); const VA2 = `${A2}@1.0.0`;
  await createAsset(ec, { assetId: A2, owner: R.ownerA });
  const fA2 = await freezeVersion(ec, R.ownerA, A2, '1.0.0');
  await evalRun(ec, R.ownerA, VA2, fA2.json?.content_digest);
  const missingAsset = rid('asset.s2.missing');
  const missingDraft = rid('draft.s2.missing');
  const missingVersion = `${missingAsset}@1.0.0`;

  const cross = [
    ['GET asset', `/api/v1/assets/${encodeURIComponent(B)}`, `/api/v1/assets/${encodeURIComponent(missingAsset)}`, 'GET'],
    ['GET drafts', `/api/v1/assets/${encodeURIComponent(B)}/drafts`, `/api/v1/assets/${encodeURIComponent(missingAsset)}/drafts`, 'GET'],
    ['GET studio draft', `/api/v1/studio/drafts/${encodeURIComponent(dB)}`, `/api/v1/studio/drafts/${encodeURIComponent(missingDraft)}`, 'GET'],
    ['GET dependency graph', `/api/v1/asset-dependencies?versionId=${encodeURIComponent(VB)}`, `/api/v1/asset-dependencies?versionId=${encodeURIComponent(missingVersion)}`, 'GET'],
  ];
  for (const [label, crossPath, missingPath, method] of cross) {
    const c = await h.human(R.editA, method, crossPath);
    const m = await h.human(R.editA, method, missingPath);
    ec.check(`${label}: cross-tenant equals nonexistent 404`, c.status === 404 && m.status === 404 && denialShape(c) === denialShape(m), { cross: denialShape(c), missing: denialShape(m) });
    if (label === 'GET asset') {
      // The asset-detail 404 only adds the local-guard decisionId for the cross-tenant case,
      // while a nonexistent asset ID returns the same code/message without that field.
      const crossKeys = Object.keys(c.json?.error ?? {});
      const missingKeys = Object.keys(m.json?.error ?? {});
      const crossHasDecisionId = crossKeys.includes('decisionId');
      const missingHasDecisionId = missingKeys.includes('decisionId');
      ec.check(
        `${label}: 404 must not expose decisionId (cross vs nonexistent)`,
        !crossHasDecisionId && !missingHasDecisionId,
        {
          crossKeys, missingKeys, crossHasDecisionId, missingHasDecisionId,
          sameCodeAndMessage: denialShape(c) === denialShape(m),
          existenceSideChannel: crossHasDecisionId !== missingHasDecisionId,
          crossBody: c.json, missingBody: m.json,
        },
      );
    } else {
      ec.check(`${label}: no existence/decisionId leak`, !denialLeaks(c), { text: c.text.slice(0, 300) });
    }
  }

  const dBefore = Number((await pool.query('SELECT count(*)::int AS n FROM asset_drafts WHERE asset_id=$1', [B])).rows[0].n);
  const crossCreate = await h.human(R.editA, 'POST', `/api/v1/assets/${encodeURIComponent(B)}/drafts`, { id: rid('draft.s2.cross') });
  const dAfter = Number((await pool.query('SELECT count(*)::int AS n FROM asset_drafts WHERE asset_id=$1', [B])).rows[0].n);
  ec.check('cross-tenant draft create 404', crossCreate.status === 404, summary(crossCreate));
  ec.check('cross-tenant draft create no row', dAfter === dBefore, { before: dBefore, after: dAfter });

  const eBefore = Number((await pool.query('SELECT count(*)::int AS n FROM asset_evaluation_runs WHERE asset_version_id=$1', [VB])).rows[0].n);
  const crossEval = await h.human(R.editA, 'POST', '/api/v1/asset-evaluation-runs', { assetVersionId: VB, datasetVersion: 'ds.r105-cross' });
  const eAfter = Number((await pool.query('SELECT count(*)::int AS n FROM asset_evaluation_runs WHERE asset_version_id=$1', [VB])).rows[0].n);
  ec.check('cross-tenant evaluation append 404', crossEval.status === 404, summary(crossEval));
  ec.check('cross-tenant evaluation append no row', eAfter === eBefore, { before: eBefore, after: eAfter });

  const lcBefore = (await pool.query('SELECT lifecycle_state, status FROM asset_version WHERE id=$1', [VB])).rows[0];
  const crossPub = await h.human(R.editA, 'POST', `/api/v1/assets/${encodeURIComponent(B)}/versions/1.0.0/publish`, {});
  const lcAfter = (await pool.query('SELECT lifecycle_state, status FROM asset_version WHERE id=$1', [VB])).rows[0];
  ec.check('cross-tenant publish denied 404/403', crossPub.status === 404 || crossPub.status === 403, summary(crossPub));
  ec.check('cross-tenant publish no lifecycle change', JSON.stringify(lcBefore) === JSON.stringify(lcAfter), { before: lcBefore, after: lcAfter });

  const bodyLinkedBefore = Number((await pool.query('SELECT count(*)::int AS n FROM asset_drafts WHERE asset_id=$1', [A])).rows[0].n);
  const bodyLinked = await h.human(R.editA, 'POST', `/api/v1/assets/${encodeURIComponent(A)}/drafts`, { id: rid('draft.s2.linked'), baseVersionId: VB });
  const bodyLinkedAfter = Number((await pool.query('SELECT count(*)::int AS n FROM asset_drafts WHERE asset_id=$1', [A])).rows[0].n);
  ec.check('body-linked foreign baseVersionId denied', bodyLinked.status === 404, summary(bodyLinked));
  ec.check('body-linked foreign baseVersionId no row', bodyLinkedAfter === bodyLinkedBefore, { before: bodyLinkedBefore, after: bodyLinkedAfter });

  const listB = await h.human(R.viewA, 'GET', `/api/v1/asset-evaluation-runs?tenantId=tenant-b`);
  const items = Array.isArray(listB.json?.items) ? listB.json.items : [];
  ec.check('evaluation list cannot see tenant-b rows', listB.status === 200 && !items.some((i) => i.asset_version_id === VB), { status: listB.status, count: items.length });

  const page1 = await h.human(R.viewA, 'GET', `/api/v1/asset-evaluation-runs?limit=1`);
  const cursor = page1.json?.nextCursor;
  let cursorLeak = null;
  if (cursor) {
    const page2 = await h.human(R.viewA, 'GET', `/api/v1/asset-evaluation-runs?limit=10&tenantId=tenant-b&cursor=${encodeURIComponent(cursor)}`);
    cursorLeak = Array.isArray(page2.json?.items) ? page2.json.items.some((i) => i.asset_version_id === VB) : false;
    ec.check('cursor cannot pull tenant-b rows', page2.status === 200 && !cursorLeak, { status: page2.status, cursorLeak });
  } else {
    ec.notRun('cursor cannot pull tenant-b rows', 'no cursor returned');
  }

  const variants = await h.human(R.viewA, 'GET', `/api/v1/variants?limit=50`);
  const vItems = Array.isArray(variants.json?.items) ? variants.json.items : [];
  ec.check('variant list excludes tenant-b assets', variants.status === 200 && !vItems.some((i) => String(i.asset_id ?? '').includes(B)), { status: variants.status, count: vItems.length });

  ewrite('s2', ec);
  return ec;
}

// ---------- Scenario 3: ShareGrant precise read, no inherited write ----------
async function scenario3() {
  const ec = new Evidence('s3-share-grant');
  const A = rid('asset.s3'); const V = `${A}@1.0.0`;
  await createAsset(ec, { assetId: A, owner: R.ownerA });
  await grant(ec, R.ownerA, A, R.viewA, 'VIEW');
  await grant(ec, R.ownerA, A, R.editA, 'EDIT');
  const f = await freezeVersion(ec, R.ownerA, A, '1.0.0');
  const digest = f.json?.content_digest;
  const expiresAt = new Date(Date.now() + 3600_000).toISOString();

  const share = await h.human(R.ownerA, 'POST', '/api/v1/asset-shares', {
    versionId: V, granteeTenantId: R.B, actions: ['ast.version.read'], expiresAt, reason: 'r105 share',
  });
  ec.check('ShareGrant create (read only) 200', share.status === 200, summary(share));
  const shareId = share.json?.id;
  ec.id('s3.shareId', shareId);

  const read = await h.human(R.viewB, 'GET', `/api/v1/asset-versions/${encodeURIComponent(V)}`);
  ec.check('grantee tenant reads exact version 200', read.status === 200, summary(read));

  const dBefore = Number((await pool.query('SELECT count(*)::int AS n FROM asset_drafts WHERE asset_id=$1', [A])).rows[0].n);
  const write = await h.human(R.viewB, 'POST', `/api/v1/assets/${encodeURIComponent(A)}/drafts`, { id: rid('draft.s3.write') });
  const dAfter = Number((await pool.query('SELECT count(*)::int AS n FROM asset_drafts WHERE asset_id=$1', [A])).rows[0].n);
  ec.check('ShareGrant read does not permit write (denied)', write.status === 404 || write.status === 403, summary(write));
  ec.check('ShareGrant write attempt no draft row', dAfter === dBefore, { before: dBefore, after: dAfter });

  const badAction = await h.human(R.ownerA, 'POST', '/api/v1/asset-shares', {
    versionId: V, granteeTenantId: R.B, actions: ['ast.draft.update'], expiresAt,
  });
  ec.check('ShareGrant write action rejected 422', badAction.status === 422 && badAction.json?.error?.code === 'SHARE_ACTION_NOT_ALLOWED', summary(badAction));

  const revoke = await h.human(R.ownerA, 'DELETE', `/api/v1/asset-shares/${encodeURIComponent(shareId)}`, { revision: share.json?.revision, reason: 'r105 revoke' });
  ec.check('ShareGrant revoke 200', revoke.status === 200, summary(revoke));
  const afterRead = await h.human(R.viewB, 'GET', `/api/v1/asset-versions/${encodeURIComponent(V)}`);
  ec.check('revoked share no longer reads 404', afterRead.status === 404, summary(afterRead));

  ewrite('s3', ec);
  return ec;
}

// ---------- Scenario 4: six-module Studio read/validate/test vs write gate ----------
async function scenario4() {
  const ec = new Evidence('s4-six-studio');
  const modules = [
    { kind: 'schema', asset: rid('asset.s4.schema'), draft: rid('draft.s4.schema'),
      write: (d, rev) => ['PUT', `/api/v1/schema-studio/drafts/${encodeURIComponent(d)}/content`, { revision: rev, content: { schema: { name: 'r105-schema' } } }] },
    { kind: 'skill', asset: rid('asset.s4.skill'), draft: rid('draft.s4.skill'),
      write: (d, rev) => ['PUT', `/api/v1/skill-studio/drafts/${encodeURIComponent(d)}/content`, { revision: rev, description: 'r105 skill' }] },
    { kind: 'tool', asset: rid('asset.s4.tool'), draft: rid('draft.s4.tool'),
      write: (d, rev) => ['PUT', `/api/v1/tool-studio/drafts/${encodeURIComponent(d)}/contract`, { revision: rev, description: 'r105 tool' }] },
    { kind: 'ontology', asset: rid('asset.s4.ontology'), draft: rid('draft.s4.ontology'),
      write: (d) => ['POST', `/api/v1/ontology-studio/drafts/${encodeURIComponent(d)}/object-types`, { name: `R105Type${Date.now().toString(36)}`, uri: 'https://r105.example/type', source: 'r105' }] },
    { kind: 'knowledge', asset: rid('knowledge.s4'), draft: rid('draft.s4.knowledge'),
      write: (d) => ['POST', `/api/v1/knowledge-studio/drafts/${encodeURIComponent(d)}/parser-configs`, { parserType: 'md' }] },
    { kind: 'connector', asset: rid('asset.s4.connector'), draft: rid('draft.s4.connector'), canonicalKind: 'tool',
      write: (d) => ['POST', '/api/v1/connectors', { name: `r105-conn-${Date.now().toString(36)}`, draftId: d, type: 'mcp' }] },
  ];
  const decisionsBefore = Number((await pool.query("SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.update'")).rows[0].n);
  const validationsBefore = Number((await pool.query('SELECT count(*)::int AS n FROM studio_validation_runs')).rows[0].n);

  for (const m of modules) {
    await createAsset(ec, { assetId: m.asset, owner: R.ownerA, kind: m.kind, canonicalKind: m.canonicalKind ?? m.kind });
    await grant(ec, R.ownerA, m.asset, R.viewA, 'VIEW');
    await grant(ec, R.ownerA, m.asset, R.editA, 'EDIT');
    await createDraft(ec, R.ownerA, m.asset, m.draft);

    const read = await h.human(R.viewA, 'GET', `/api/v1/studio/drafts/${encodeURIComponent(m.draft)}`);
    ec.check(`${m.kind}: VIEW read 200`, read.status === 200, summary(read));
    const validate = await h.human(R.viewA, 'POST', `/api/v1/studio/drafts/${encodeURIComponent(m.draft)}/validate`, {});
    ec.check(`${m.kind}: VIEW validate 200`, validate.status === 200, summary(validate));
    if (m.kind === 'tool' || m.kind === 'skill') {
      const tests = await h.human(R.viewA, 'POST', `/api/v1/studio/drafts/${encodeURIComponent(m.draft)}/tests`, { datasetVersion: 'ds.r105', input: {} });
      ec.check(`${m.kind}: VIEW tests 200`, tests.status === 200, summary(tests));
    } else {
      ec.notRun(`${m.kind}: viewer fixture tests`, 'fixed fixtures are only defined for Tool and Skill drafts');
    }

    const revisionRowsBefore = Number((await pool.query('SELECT revision FROM asset_drafts WHERE id=$1', [m.draft])).rows[0]?.revision ?? 1);
    const viewWrite = await h.human(R.viewA, ...m.write(m.draft, revisionRowsBefore));
    const afterViewRev = (await pool.query('SELECT revision FROM asset_drafts WHERE id=$1', [m.draft])).rows[0]?.revision;
    ec.check(`${m.kind}: VIEW write denied 403`, viewWrite.status === 403, summary(viewWrite));
    ec.check(`${m.kind}: VIEW write no revision change`, afterViewRev === revisionRowsBefore, { beforeRev: revisionRowsBefore, afterViewRev });

    const editWrite = await h.human(R.editA, ...m.write(m.draft, revisionRowsBefore));
    ec.check(`${m.kind}: EDIT write allowed`, editWrite.status === 200 || editWrite.status === 201, summary(editWrite));

    const cross = await h.human(R.viewB, ...m.write(m.draft, revisionRowsBefore));
    ec.check(`${m.kind}: cross-tenant write 404`, cross.status === 404, summary(cross));
  }

  // PDP storage unavailable -> 503, no write
  const target = modules[0];
  const rev = (await pool.query('SELECT revision FROM asset_drafts WHERE id=$1', [target.draft])).rows[0]?.revision ?? 1;
  const decBefore = Number((await pool.query('SELECT count(*)::int AS n FROM authorization_decisions')).rows[0].n);
  let pdpDown;
  try {
    await pool.query('ALTER TABLE policy RENAME TO policy_r105_tmp');
    pdpDown = await h.human(R.editA, ...target.write(target.draft, rev));
  } finally {
    await pool.query('ALTER TABLE policy_r105_tmp RENAME TO policy');
  }
  const decAfter = Number((await pool.query('SELECT count(*)::int AS n FROM authorization_decisions')).rows[0].n);
  const revAfterPdpDown = (await pool.query('SELECT revision FROM asset_drafts WHERE id=$1', [target.draft])).rows[0]?.revision;
  ec.check('PDP unreachable 503 AUTHORIZATION_UNAVAILABLE', pdpDown.status === 503 && pdpDown.json?.error?.code === 'AUTHORIZATION_UNAVAILABLE', summary(pdpDown));
  ec.check('PDP unreachable writes no Decision', decAfter === decBefore, { before: decBefore, after: decAfter });
  ec.check('PDP unreachable writes no business row', revAfterPdpDown === rev, { before: rev, after: revAfterPdpDown });

  // Decision/audit pairing for studio writes
  const pair = await pool.query(
    `SELECT ad.id, ad.decision, ad.action, ad.resource, aae.event_id, aae.outcome
       FROM authorization_decisions ad
       JOIN asset_audit_event aae ON aae.decision_id = ad.id
      WHERE ad.action='ast.draft.update' AND ad.decided_at > now() - interval '10 minutes'
      ORDER BY ad.decided_at DESC LIMIT 10`);
  ec.check('Studio write Decision+audit paired', pair.rows.length >= 1, { rows: pair.rows });
  const decCount = Number((await pool.query("SELECT count(*)::int AS n FROM authorization_decisions WHERE action='ast.draft.update' AND decided_at > now() - interval '10 minutes'")).rows[0].n);
  ec.check('Studio write Decisions exist (PERMIT+DENY)', decCount >= modules.length, { decCount, decisionsBefore, validationsBefore });

  ewrite('s4', ec);
  return ec;
}

// ---------- Scenario 5: owner forgery, unregistered Action, explicit DENY, PDP down ----------
async function scenario5() {
  const ec = new Evidence('s5-fail-closed');
  const A = rid('asset.s5');
  await createAsset(ec, { assetId: A, owner: R.ownerA });
  await grant(ec, R.ownerA, A, R.viewA, 'VIEW');

  const forged = await h.human(R.ownerA, 'POST', '/api/v1/assets', { id: rid('asset.s5.forged'), kind: 'skill', name: 'forged', owner: R.viewA });
  ec.check('owner forgery rejected 403 ASSET_OWNER_FORBIDDEN', forged.status === 403 && forged.json?.error?.code === 'ASSET_OWNER_FORBIDDEN', summary(forged));

  const unregistered = await h.human(R.viewA, 'POST', '/authz/check', { action: 'ast.r105.unregistered', selector: 'asset-draft:r105' });
  ec.check('unregistered Action fails closed 403', unregistered.status === 403 && (unregistered.json?.error?.code === 'ACTION_NOT_REGISTERED' || unregistered.json?.error?.legacyCode === 'ACTION_NOT_REGISTERED'), summary(unregistered));

  const draftCountBefore = Number((await pool.query('SELECT count(*)::int AS n FROM asset_drafts WHERE asset_id=$1', [A])).rows[0].n);
  const denied = await h.human(R.deniedA, 'GET', `/api/v1/assets/${encodeURIComponent(A)}/drafts`);
  ec.check('explicit PDP DENY fails closed 403', denied.status === 403, summary(denied));
  const denyDecision = denied.json?.error?.decisionId;
  ec.id('s5.denyDecision', denyDecision ?? null);
  if (denyDecision) {
    const row = (await pool.query('SELECT decision, action, subject FROM authorization_decisions WHERE id=$1', [denyDecision])).rows[0];
    ec.check('explicit PDP DENY recorded as DENY', row?.decision === 'DENY', row ?? {});
  } else {
    ec.check('explicit PDP DENY returned real decisionId', false, { body: denied.text });
  }
  ec.check('explicit PDP DENY no business row', Number((await pool.query('SELECT count(*)::int AS n FROM asset_drafts WHERE asset_id=$1', [A])).rows[0].n) === draftCountBefore, { draftCountBefore });

  const decBefore = Number((await pool.query('SELECT count(*)::int AS n FROM authorization_decisions')).rows[0].n);
  let down;
  try {
    await pool.query('ALTER TABLE policy RENAME TO policy_r105_tmp');
    down = await h.human(R.viewA, 'GET', `/api/v1/assets/${encodeURIComponent(A)}/drafts`);
  } finally {
    await pool.query('ALTER TABLE policy_r105_tmp RENAME TO policy');
  }
  const decAfter = Number((await pool.query('SELECT count(*)::int AS n FROM authorization_decisions')).rows[0].n);
  ec.check('PDP unavailable 503 fail-closed', down.status === 503 && down.json?.error?.code === 'AUTHORIZATION_UNAVAILABLE', summary(down));
  ec.check('PDP unavailable writes no Decision', decAfter === decBefore, { before: decBefore, after: decAfter });

  const noAuth = await h.call({ method: 'GET', path: `/api/v1/assets/${encodeURIComponent(A)}/drafts` });
  ec.check('missing token 401', noAuth.status === 401, summary(noAuth));

  ewrite('s5', ec);
  return ec;
}

// ---------- SEC approval helpers (real service mTLS create + human four-eye) ----------
function approvalPayloadR105(binding) {
  const D = (c) => `sha256:${String(c).repeat(64)}`;
  return {
    schemaVersion: 'eaagp.grant-proposal/v1',
    tenantId: binding.tenantId ?? R.A,
    subject: { type: 'ORG_POSITION', orgPositionIds: ['pos.r105.analyst'], orgPositionDigest: D('3') },
    listingId: 'lst_r105', revisionNo: 1, revisionDigest: D('4'),
    rolePackageId: 'rpkg_r105', packageDigest: D('5'),
    releaseId: 'rel_r105', releaseContentDigest: D('6'),
    evaluationRunId: 'evr_r105', evaluationDigest: D('7'),
    allowedCapabilities: {
      skills: [{ skillId: 'skill.r105', version: '1.0.0', contentDigest: D('1') }],
      tools: [{ toolId: 'tool.r105', version: '1.0.0', schemaDigest: D('2'), executionMode: 'CONNECTOR' }],
      contexts: [{ contextRef: 'ctx.r105', version: '1.0.0' }],
      dataScopes: ['R105-READ'],
    },
    capabilityDigest: D('8'),
    environmentConstraints: { tenantId: binding.tenantId ?? R.A, registeredResourceRequired: true },
    purpose: 'GAPA-R1-05 controlled release verification',
    expiresAt: null,
    ...binding,
  };
}

async function createServiceApproval(ec, label, binding, { tenantId = R.A, expiresAt = null } = {}) {
  const payload = approvalPayloadR105({ ...binding, tenantId, ...(expiresAt ? { expiresAt } : {}) });
  const subjectRef = `agr.r105.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}`;
  const res = await h.service('POST', '/api/v1/approvals', {
    kind: 'market-agent-grant', tenantId, subjectType: 'USAGE_GRANT', subjectRef, payload,
  });
  ec.check(`${label}: service approval create 200/201`, res.status === 200 || res.status === 201, summary(res));
  return res.json;
}
async function decideApproval(ec, label, approvalId, payloadHash, approver) {
  const n = await h.human(approver, 'POST', `/api/v1/approvals/${encodeURIComponent(approvalId)}/decision-nonce`);
  if (n.status !== 200) return n;
  return h.human(approver, 'POST', `/api/v1/approvals/${encodeURIComponent(approvalId)}/decide`, {
    decision: 'APPROVE', expectedPayloadHash: payloadHash, nonce: n.json?.nonce,
  });
}
async function approvePair(ec, label, created) {
  const first = await decideApproval(ec, `${label}.a1`, created.approvalId, created.payloadHash, R.approver1);
  ec.check(`${label}: first human approval 200 pending`, first.status === 200 && first.json?.status === 'PENDING', summary(first));
  const second = await decideApproval(ec, `${label}.a2`, created.approvalId, created.payloadHash, R.approver2);
  ec.check(`${label}: second human approval 200 approved`, second.status === 200 && second.json?.status === 'APPROVED', summary(second));
  return second;
}
async function approvalFact(id) {
  return (await pool.query('SELECT * FROM approvals WHERE id=$1', [id])).rows[0];
}
async function eventCount(versionId, toState) {
  return Number((await pool.query('SELECT count(*)::int AS n FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state=$2', [versionId, toState])).rows[0].n);
}
async function consumedOutbox(id) {
  return Number((await pool.query("SELECT count(*)::int AS n FROM outbox_events WHERE aggregate_id=$1 AND event_type='approval.consumed.v1'", [id])).rows[0].n);
}
async function negativeConsume(ec, label, versionId, body, expectedStatus, expectedCode, approvalId) {
  const codes = Array.isArray(expectedCode) ? expectedCode : [expectedCode];
  const evBefore = await eventCount(versionId, body.to);
  const outboxBefore = approvalId ? await consumedOutbox(approvalId) : 0;
  const res = await h.human(R.maintainA, 'POST', `/api/v1/asset-versions/${encodeURIComponent(versionId)}/lifecycle`, body);
  const evAfter = await eventCount(versionId, body.to);
  const outboxAfter = approvalId ? await consumedOutbox(approvalId) : 0;
  ec.check(`${label}: ${expectedStatus} ${codes.join('|')}`, res.status === expectedStatus && codes.includes(res.json?.error?.code), summary(res));
  if (approvalId) {
    const fact = await approvalFact(approvalId);
    ec.check(`${label}: approval not consumed`, fact.status !== 'CONSUMED' && fact.consumed_at === null, { status: fact.status, consumed_at: fact.consumed_at });
    ec.check(`${label}: no approval.consumed.v1`, outboxAfter === outboxBefore, { before: outboxBefore, after: outboxAfter });
  }
  ec.check(`${label}: no new lifecycle event`, evAfter === evBefore, { before: evBefore, after: evAfter });
  return res;
}

// ---------- Scenario 6: SEC four-eye approval, controlled approve/publish, negatives ----------
async function scenario6() {
  const ec = new Evidence('s6-sec-approval');
  const A = rid('asset.s6');
  const V = `${A}@1.0.0`;
  await createAsset(ec, { assetId: A, owner: R.ownerA });
  await grant(ec, R.ownerA, A, R.maintainA, 'MAINTAIN');
  const f = await freezeVersion(ec, R.maintainA, A, '1.0.0');
  const digest = f.json?.content_digest;
  await evalRun(ec, R.maintainA, V, digest);
  await lifecycle(ec, R.maintainA, V, { to: 'EVALUATED', reason: 'r105 eval' });

  const binding = { action: 'ast.version.approve', resource: V, assetVersionId: V, contentDigest: digest };
  const created = await createServiceApproval(ec, 's6.success', binding);
  ec.id('s6.successApproval', created);
  const p1 = await decideApproval(ec, 's6.success.a1', created.approvalId, created.payloadHash, R.approver1);
  ec.check('success: first vote pending', p1.status === 200 && p1.json?.status === 'PENDING', summary(p1));
  const p2 = await decideApproval(ec, 's6.success.a2', created.approvalId, created.payloadHash, R.approver2);
  ec.check('success: second vote APPROVED', p2.status === 200 && p2.json?.status === 'APPROVED', summary(p2));

  const approved = await h.human(R.maintainA, 'POST', `/api/v1/asset-versions/${encodeURIComponent(V)}/lifecycle`, { to: 'APPROVED', approvalId: created.approvalId });
  ec.check('controlled APPROVED 200 after consuming real approval', approved.status === 200, summary(approved));
  const fact = await approvalFact(created.approvalId);
  ec.check('approval CONSUMED with bound target', fact.status === 'CONSUMED' && fact.consumed_asset_version_id === V && fact.consumed_digest === digest && fact.consumed_action === 'ast.version.approve', { status: fact.status, target: fact.consumed_asset_version_id, digest: fact.consumed_digest, action: fact.consumed_action });
  const versionRow = (await pool.query('SELECT lifecycle_state, approval_id FROM asset_version WHERE id=$1', [V])).rows[0];
  ec.check('version projection APPROVED with approvalId', versionRow?.lifecycle_state === 'APPROVED' && versionRow?.approval_id === created.approvalId, versionRow);
  const evRows = (await pool.query("SELECT * FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='APPROVED' ORDER BY occurred_at DESC", [V])).rows;
  ec.check('APPROVED lifecycle event bound to approval+digest', evRows[0]?.approval_id === created.approvalId && evRows[0]?.content_digest === digest, evRows[0] ?? {});
  const consumedAudit = (await pool.query("SELECT count(*)::int AS n FROM authz_log WHERE allowed=true AND data_scope::text LIKE '%APPROVAL_CONSUMED%'")).rows[0].n;
  ec.check('allow audit APPROVAL_CONSUMED present', Number(consumedAudit) >= 1, { consumedAudit });
  ec.check('approval.consumed.v1 outbox written', (await consumedOutbox(created.approvalId)) === 1, { outbox: await consumedOutbox(created.approvalId) });
  ec.check('no package_release fabricated by approve', Number((await pool.query('SELECT count(*)::int AS n FROM package_release WHERE content_digest=$1', [digest])).rows[0].n) === 0, {});

  // Legal replay: same approval, same version/digest, no new key.
  const evBeforeReplay = await eventCount(V, 'APPROVED');
  const outboxBeforeReplay = await consumedOutbox(created.approvalId);
  const replay = await h.human(R.maintainA, 'POST', `/api/v1/asset-versions/${encodeURIComponent(V)}/lifecycle`, { to: 'APPROVED', approvalId: created.approvalId });
  ec.check('legal replay 200 idempotentReplay', replay.status === 200 && replay.json?.idempotentReplay === true, summary(replay));
  ec.check('legal replay no second event/consume', (await eventCount(V, 'APPROVED')) === evBeforeReplay && (await consumedOutbox(created.approvalId)) === outboxBeforeReplay, { evBeforeReplay, outboxBeforeReplay });

  // Re-open a cycle for mismatch negatives: APPROVED -> EVALUATED.
  await lifecycle(ec, R.maintainA, V, { to: 'EVALUATED', reason: 'r105 reopen' });

  // Missing approvalId
  const noApproval = await h.human(R.maintainA, 'POST', `/api/v1/asset-versions/${encodeURIComponent(V)}/lifecycle`, { to: 'APPROVED' });
  ec.check('APPROVED without approvalId 422', noApproval.status === 422 && noApproval.json?.error?.code === 'ASSET_APPROVAL_ID_REQUIRED', summary(noApproval));

  // Fake approvalId
  await negativeConsume(ec, 'fake approvalId', V, { to: 'APPROVED', approvalId: 'apr.r105.fake' }, 404, 'APPROVAL_NOT_FOUND', null);

  // Wrong digest
  const wrongDigest = await createServiceApproval(ec, 's6.wrongDigest', { ...binding, contentDigest: DIGEST('f') });
  await approvePair(ec, 's6.wrongDigest', wrongDigest);
  await negativeConsume(ec, 'wrong digest', V, { to: 'APPROVED', approvalId: wrongDigest.approvalId }, 409, 'APPROVAL_DIGEST_MISMATCH', wrongDigest.approvalId);

  // Wrong action
  const wrongAction = await createServiceApproval(ec, 's6.wrongAction', { ...binding, action: 'ast.version.publish' });
  await approvePair(ec, 's6.wrongAction', wrongAction);
  await negativeConsume(ec, 'wrong action', V, { to: 'APPROVED', approvalId: wrongAction.approvalId }, 409, 'APPROVAL_ACTION_MISMATCH', wrongAction.approvalId);

  // Wrong resource
  const wrongResource = await createServiceApproval(ec, 's6.wrongResource', { ...binding, resource: `asset-version:${A}:other` });
  await approvePair(ec, 's6.wrongResource', wrongResource);
  await negativeConsume(ec, 'wrong resource', V, { to: 'APPROVED', approvalId: wrongResource.approvalId }, 409, 'APPROVAL_RESOURCE_MISMATCH', wrongResource.approvalId);

  // Wrong version (approval bound to a different version id)
  const otherA = rid('asset.s6.other'); const otherV = `${otherA}@1.0.0`;
  await createAsset(ec, { assetId: otherA, owner: R.ownerA });
  const of = await freezeVersion(ec, R.ownerA, otherA, '1.0.0');
  const wrongVersion = await createServiceApproval(ec, 's6.wrongVersion', { ...binding, assetVersionId: otherV, contentDigest: of.json?.content_digest });
  await approvePair(ec, 's6.wrongVersion', wrongVersion);
  await negativeConsume(ec, 'wrong version', V, { to: 'APPROVED', approvalId: wrongVersion.approvalId }, 409, 'APPROVAL_VERSION_MISMATCH', wrongVersion.approvalId);

  // Insufficient four-eye (only one vote)
  const oneVote = await createServiceApproval(ec, 's6.oneVote', binding);
  const ov = await decideApproval(ec, 's6.oneVote.a1', oneVote.approvalId, oneVote.payloadHash, R.approver1);
  ec.check('oneVote: first vote pending', ov.status === 200 && ov.json?.status === 'PENDING', summary(ov));
  await negativeConsume(ec, 'insufficient four-eye', V, { to: 'APPROVED', approvalId: oneVote.approvalId }, 409, ['APPROVAL_SECOND_APPROVER_REQUIRED', 'APPROVAL_NOT_APPROVED'], oneVote.approvalId);
  const sameAgain = await decideApproval(ec, 's6.oneVote.same', oneVote.approvalId, oneVote.payloadHash, R.approver1);
  ec.check('same approver twice rejected 409', sameAgain.status === 409, summary(sameAgain));
  const serviceDecide = await h.service('POST', `/api/v1/approvals/${encodeURIComponent(oneVote.approvalId)}/decision-nonce`);
  ec.check('service identity cannot decide (self-approval blocked)', serviceDecide.status === 403, summary(serviceDecide));

  // Expired
  const expired = await createServiceApproval(ec, 's6.expired', binding);
  await approvePair(ec, 's6.expired', expired);
  await pool.query("UPDATE approvals SET expires_at=now()-interval '1 hour' WHERE id=$1", [expired.approvalId]);
  await negativeConsume(ec, 'expired approval', V, { to: 'APPROVED', approvalId: expired.approvalId }, 409, 'APPROVAL_EXPIRED', expired.approvalId);

  // Revoked: withdraw while still PENDING (real withdraw API by the service requester).
  const revoked = await createServiceApproval(ec, 's6.revoked', binding);
  const rv = await decideApproval(ec, 's6.revoked.a1', revoked.approvalId, revoked.payloadHash, R.approver1);
  ec.check('revoked: first vote pending', rv.status === 200 && rv.json?.status === 'PENDING', summary(rv));
  const withdraw = await h.service('POST', `/api/v1/approvals/${encodeURIComponent(revoked.approvalId)}/withdraw`, { reason: 'r105 revoke' });
  ec.check('withdraw 200 REVOKED', withdraw.status === 200 && withdraw.json?.status === 'REVOKED', summary(withdraw));
  await negativeConsume(ec, 'revoked approval', V, { to: 'APPROVED', approvalId: revoked.approvalId }, 409, 'APPROVAL_REVOKED', revoked.approvalId);

  // Wrong tenant request rejected before consumption
  const wt = await h.human(R.maintainA, 'POST', `/api/v1/asset-versions/${encodeURIComponent(V)}/lifecycle`, { to: 'APPROVED', approvalId: oneVote.approvalId, tenantId: R.B });
  ec.check('wrong-tenant request denied before consumption', wt.status === 404 || wt.status === 403, summary(wt));
  ec.check('wrong-tenant request did not consume', (await approvalFact(oneVote.approvalId)).status !== 'CONSUMED', {});

  // Wrong-tenant SEC create by tenant-a service
  const badTenantCreate = await h.service('POST', '/api/v1/approvals', {
    kind: 'market-agent-grant', tenantId: R.B, subjectType: 'USAGE_GRANT', subjectRef: 'agr.r105.badtenant', payload: approvalPayloadR105({ ...binding, tenantId: R.B }),
  });
  ec.check('service cannot create approval for another tenant 403', badTenantCreate.status === 403, summary(badTenantCreate));

  // Successful re-approval cycle (EVALUATED -> APPROVED) with a new approval
  const cycle = await createServiceApproval(ec, 's6.cycle', binding);
  await approvePair(ec, 's6.cycle', cycle);
  const cyc = await h.human(R.maintainA, 'POST', `/api/v1/asset-versions/${encodeURIComponent(V)}/lifecycle`, { to: 'APPROVED', approvalId: cycle.approvalId });
  ec.check('re-approval cycle 200', cyc.status === 200, summary(cyc));
  ec.check('re-approval cycle consumed new approval once', (await approvalFact(cycle.approvalId)).status === 'CONSUMED' && (await consumedOutbox(cycle.approvalId)) === 1, { status: (await approvalFact(cycle.approvalId)).status });

  // A second visible approval on an already APPROVED version conflicts, stays unconsumed.
  const second = await createServiceApproval(ec, 's6.second', binding);
  await approvePair(ec, 's6.second', second);
  const evBeforeSecond = await eventCount(V, 'APPROVED');
  const conflict = await h.human(R.maintainA, 'POST', `/api/v1/asset-versions/${encodeURIComponent(V)}/lifecycle`, { to: 'APPROVED', approvalId: second.approvalId });
  ec.check('second approval on target state 409 replay/conflict', conflict.status === 409 && ['ASSET_LIFECYCLE_REPLAY_MISMATCH', 'ASSET_LIFECYCLE_IDEMPOTENCY_CONFLICT'].includes(conflict.json?.error?.code), summary(conflict));
  ec.check('second approval stays APPROVED unconsumed', (await approvalFact(second.approvalId)).status === 'APPROVED' && (await approvalFact(second.approvalId)).consumed_at === null, {});
  ec.check('second approval wrote no new event', (await eventCount(V, 'APPROVED')) === evBeforeSecond, {});

  // Controlled PUBLISHED path: register an approval-requiring asset type.
  const typeCode = `r105approval${Date.now().toString(36).slice(-5)}`;
  const typeRes = await h.human(R.adminA, 'POST', '/api/v1/asset-types', {
    code: typeCode, displayName: 'R105 Approval Type', schemaVersion: 'eaagp.r105approval/v1', jsonSchema: { type: 'object', properties: {} }, contentModel: 'bounded_json', lifecyclePolicy: { requiresApproval: true },
  });
  ec.check('asset type with requiresApproval registered', typeRes.status === 200 || typeRes.status === 201, summary(typeRes));
  const T = rid('asset.s6.pub'); const TV = `${T}@1.0.0`;
  await createAsset(ec, { assetId: T, owner: R.ownerA });
  await grant(ec, R.ownerA, T, R.maintainA, 'MAINTAIN');
  await pool.query('UPDATE asset_definition SET asset_type_code=$2 WHERE id=$1', [T, typeCode]);
  const tf = await freezeVersion(ec, R.maintainA, T, '1.0.0');
  const tdigest = tf.json?.content_digest;
  await pool.query('UPDATE asset_version SET asset_type_code=$2 WHERE id=$1', [TV, typeCode]);
  await evalRun(ec, R.maintainA, TV, tdigest);
  await lifecycle(ec, R.maintainA, TV, { to: 'EVALUATED', reason: 'r105 publish eval' });
  const noPubApproval = await h.human(R.maintainA, 'POST', `/api/v1/assets/${encodeURIComponent(T)}/versions/1.0.0/publish`, {});
  ec.check('requiresApproval publish without approvalId 409', noPubApproval.status === 409 && noPubApproval.json?.error?.code === 'ASSET_APPROVAL_REQUIRED', summary(noPubApproval));
  const pubApproval = await createServiceApproval(ec, 's6.publish', { action: 'ast.version.publish', resource: TV, assetVersionId: TV, contentDigest: tdigest });
  await approvePair(ec, 's6.publish', pubApproval);
  const pub = await h.human(R.maintainA, 'POST', `/api/v1/assets/${encodeURIComponent(T)}/versions/1.0.0/publish`, { approvalId: pubApproval.approvalId });
  ec.check('controlled publish 200 after consuming approval', pub.status === 200, summary(pub));
  const pubFact = await approvalFact(pubApproval.approvalId);
  ec.check('publish approval CONSUMED for ast.version.publish', pubFact.status === 'CONSUMED' && pubFact.consumed_action === 'ast.version.publish' && pubFact.consumed_asset_version_id === TV, { status: pubFact.status, action: pubFact.consumed_action });
  const defRow = (await pool.query('SELECT status, current_version FROM asset_definition WHERE id=$1', [T])).rows[0];
  ec.check('published projection written (definition active/current)', defRow?.status === 'active' && defRow?.current_version === '1.0.0', defRow);
  ec.check('PUBLISHED lifecycle event bound to approval', (await pool.query("SELECT approval_id FROM asset_lifecycle_event WHERE asset_version_id=$1 AND to_state='PUBLISHED' ORDER BY occurred_at DESC", [TV])).rows[0]?.approval_id === pubApproval.approvalId, {});

  ec.id('s6.finalFact', { success: created.approvalId, cycle: cycle.approvalId, publish: pubApproval.approvalId });
  ewrite('s6', ec);
  return ec;
}

// ---------- Scenario 7: negative side-effect ledger ----------
async function scenario7() {
  const ec = new Evidence('s7-negative-side-effects');
  const A = rid('asset.s7');
  await createAsset(ec, { assetId: A, owner: R.ownerA });
  await grant(ec, R.ownerA, A, R.editA, 'EDIT');
  const dA = rid('draft.s7'); await createDraft(ec, R.ownerA, A, dA);

  const tables = ['package_release', 'market_grant', 'runtime_assignments', 'task_run', 'asset_drafts', 'asset_version', 'asset_evaluation_runs', 'connector', 'share_grant', 'approvals', 'approval_decisions', 'asset_permission', 'asset_lifecycle_event', 'outbox_events'];
  const before = await snapshot(tables);

  // Negative operations only (no successful business write).
  await h.human(R.viewA, 'POST', `/api/v1/assets/${encodeURIComponent(A)}/drafts`, { id: rid('draft.s7.view') });
  await h.human(R.viewB, 'POST', `/api/v1/assets/${encodeURIComponent(A)}/drafts`, { id: rid('draft.s7.cross') });
  await h.human(R.editA, 'POST', `/api/v1/assets/${encodeURIComponent(A)}/drafts`, { id: rid('draft.s7.linked'), baseVersionId: `${rid('asset.s7.missing')}@1.0.0` });
  await h.human(R.ownerA, 'POST', '/api/v1/assets', { id: rid('asset.s7.forged'), kind: 'skill', name: 'x', owner: R.viewA });
  await h.human(R.viewA, 'POST', '/authz/check', { action: 'ast.r105.unregistered', selector: 'asset-draft:r105' });
  await h.human(R.maintainA, 'POST', `/api/v1/asset-versions/${encodeURIComponent(`${A}@9.9.9`)}/lifecycle`, { to: 'APPROVED', approvalId: 'apr.r105.fake' });

  const after = await snapshot(tables);
  const deltas = {};
  for (const t of tables) deltas[t] = (after[t] ?? 0) - (before[t] ?? 0);
  const business = ['package_release', 'market_grant', 'runtime_assignments', 'task_run', 'asset_drafts', 'asset_version', 'asset_evaluation_runs', 'connector', 'share_grant', 'approval_decisions', 'asset_permission', 'asset_lifecycle_event'];
  const unexpected = {};
  for (const t of business) {
    if (Number(deltas[t]) !== 0) unexpected[t] = deltas[t];
  }
  ec.check('negatives produced no new valid business rows', Object.keys(unexpected).length === 0, { deltas, unexpected });
  ec.check('negatives may add denial audit only', deltas.approvals === 0 && deltas.outbox_events === 0, { approvals: deltas.approvals, outbox: deltas.outbox_events });
  ec.id('s7.deltas', deltas);
  ewrite('s7', ec);
  return ec;
}

// ---------- Scenario 8: evidence index (IDs, digests, decisions, policy snapshot) ----------
async function scenario8() {
  const ec = new Evidence('s8-evidence-index');
  const policy = (await pool.query('SELECT count(*)::int AS n FROM policy')).rows[0].n;
  const fullTableDecisions = (await pool.query("SELECT decision, count(*)::int AS n FROM authorization_decisions GROUP BY decision ORDER BY decision")).rows;
  const runDecisions = (await pool.query(
    "SELECT decision, count(*)::int AS n FROM authorization_decisions WHERE decided_at >= $1 GROUP BY decision ORDER BY decision",
    [RUN_STARTED_AT],
  )).rows;
  const enforcedBreakdown = (await pool.query(
    `SELECT COALESCE(environment->>'enforced','unknown') AS enforced, decision, count(*)::int AS n
       FROM authorization_decisions WHERE decided_at >= $1
      GROUP BY 1,2 ORDER BY 1,2`, [RUN_STARTED_AT],
  )).rows;
  const shadowDenyByAction = (await pool.query(
    `SELECT action, count(*)::int AS n FROM authorization_decisions
      WHERE decided_at >= $1 AND decision='DENY' AND COALESCE(environment->>'enforced','false') <> 'true'
      GROUP BY action ORDER BY n DESC`, [RUN_STARTED_AT],
  )).rows;
  const runCount = runDecisions.reduce((sum, row) => sum + Number(row.n), 0);
  const policyVersion = (await pool.query(
    'SELECT policy_version FROM authorization_decisions WHERE decided_at >= $1 ORDER BY decided_at DESC LIMIT 1', [RUN_STARTED_AT],
  )).rows[0]?.policy_version
    ?? (await pool.query('SELECT policy_version FROM authorization_decisions ORDER BY decided_at DESC LIMIT 1')).rows[0]?.policy_version ?? null;
  const digests = (await pool.query("SELECT id, content_digest FROM asset_version ORDER BY created_at DESC LIMIT 10")).rows;
  const approvals = (await pool.query("SELECT id, status, consumed_action, consumed_digest FROM approvals ORDER BY created_at DESC LIMIT 10")).rows;
  const audit = (await pool.query("SELECT action, outcome, count(*)::int AS n FROM asset_audit_event GROUP BY action, outcome ORDER BY action, outcome LIMIT 40")).rows;
  ec.check(
    'Authorization decisions include PERMIT and DENY',
    runDecisions.some((r) => r.decision === 'PERMIT') && runDecisions.some((r) => r.decision === 'DENY'),
    { runStartedAt: RUN_STARTED_AT, runScoped: runDecisions, runTotal: runCount, fullTable: fullTableDecisions, enforcedBreakdown, shadowDenyByAction },
  );
  ec.check('policy snapshot recorded', Number(policy) > 0 && Boolean(policyVersion), { policyRows: policy, policyVersion });
  ec.check('asset digests recorded', digests.length > 0 && digests.every((d) => typeof d.content_digest === 'string' && d.content_digest.startsWith('sha256:')), { digests });
  ec.check('approval facts recorded', approvals.length > 0, { approvals });
  ec.check('audit fact pairs recorded', audit.length > 0, { audit });
  ec.id('s8.index', {
    runStartedAt: RUN_STARTED_AT, policyRows: policy, policyVersion,
    runScopedDecisions: runDecisions, runTotal: runCount, fullTableDecisions,
    enforcedBreakdown, shadowDenyByAction, digests, approvals, audit,
  });
  ewrite('s8', ec);
  return ec;
}

function ewrite(name, ec, extra = {}) {
  writeEvidence(evidenceDir, '', ec, { runId, envCommit: env.commit, ...extra });
  // writeEvidence with empty runId places file at evidenceDir root, prefix by name already
}

const scenarios = { s1: scenario1, s2: scenario2, s3: scenario3, s4: scenario4, s5: scenario5, s6: scenario6, s7: scenario7, s8: scenario8 };
const selected = only === 'all' ? Object.keys(scenarios) : only.split(',').filter((k) => scenarios[k]);
const results = [];
for (const key of selected) {
  console.log(`[scenario] ${key} start`);
  try {
    const ec = await scenarios[key]();
    results.push(ec.summary());
    console.log(`[scenario] ${key} pass=${ec.counters.pass} fail=${ec.counters.fail} notRun=${ec.counters.notRun}`);
  } catch (e) {
    console.error(`[scenario] ${key} crashed:`, e && e.stack || e);
    results.push({ name: key, crashed: String(e && e.message || e) });
  }
}
writeFileSync(join(evidenceDir, 'run-summary.json'), JSON.stringify({ runId, commit: env.commit, branch: env.branch, baseUrl: env.baseUrl, generatedAt: new Date().toISOString(), results }, null, 2));
await pool.end();
if (results.some((r) => r.crashed || r.fail > 0)) process.exitCode = 1;
