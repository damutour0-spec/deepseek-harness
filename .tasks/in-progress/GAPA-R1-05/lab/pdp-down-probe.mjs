// GAPA-R1-05 QA condition 3: scope the PDP-down claim precisely.
// With the real `policy` table temporarily renamed:
//   - a PDP-wired asset subresource read (/drafts) must be 503;
//   - a Studio write (ast.draft.update) must be 503;
//   - GET /api/v1/assets/:id is NOT PDP-wired and still returns 200.
// This probe does not count toward the 250 scenario checks.
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadEnv, poolOf, makeHttp } from './lib.mjs';

const env = loadEnv();
const h = makeHttp(env);
const pool = poolOf(env);
const outDir = join(process.cwd(), '.tasks', 'in-progress', 'GAPA-R1-05', 'evidence', 'm1-full-run');
mkdirSync(outDir, { recursive: true });

const result = { generatedAt: new Date().toISOString(), commit: env.commit, scope: {} };
try {
  // A tenant-a schema draft with EDIT granted to u.edit.a (created by scenario 4).
  const row = (await pool.query(
    `SELECT d.id AS draft_id, d.asset_id, d.revision, a.kind
       FROM asset_drafts d JOIN asset_definition a ON a.id=d.asset_id
      WHERE a.tenant_id='tenant-a' AND a.kind='schema'
      ORDER BY d.created_at DESC LIMIT 1`,
  )).rows[0];
  if (!row) throw new Error('no tenant-a schema draft available from the scenario run');

  const decisionsBefore = Number((await pool.query('SELECT count(*)::int AS n FROM authorization_decisions')).rows[0].n);
  let assetDetail;
  let draftList;
  let studioWrite;
  try {
    await pool.query('ALTER TABLE policy RENAME TO policy_r105_scope_probe');
    assetDetail = await h.human('u.view.a', 'GET', `/api/v1/assets/${encodeURIComponent(row.asset_id)}`);
    draftList = await h.human('u.view.a', 'GET', `/api/v1/assets/${encodeURIComponent(row.asset_id)}/drafts`);
    studioWrite = await h.human('u.edit.a', 'PUT', `/api/v1/schema-studio/drafts/${encodeURIComponent(row.draft_id)}/content`, {
      revision: row.revision, content: { schema: { name: 'pdp-down-scope-probe' } },
    });
  } finally {
    await pool.query('ALTER TABLE policy_r105_scope_probe RENAME TO policy');
  }
  const decisionsAfter = Number((await pool.query('SELECT count(*)::int AS n FROM authorization_decisions')).rows[0].n);

  result.scope = {
    sampledAsset: row.asset_id,
    sampledDraft: row.draft_id,
    assetDetailNotPdpWired: { status: assetDetail.status, expected: 200, body: assetDetail.json ?? assetDetail.text },
    pdpWiredDraftList: { status: draftList.status, expected: 503, code: draftList.json?.error?.code ?? null },
    pdpWiredStudioWrite: { status: studioWrite.status, expected: 503, code: studioWrite.json?.error?.code ?? null },
    decisionDelta: decisionsAfter - decisionsBefore,
  };
  result.pass = assetDetail.status === 200
    && draftList.status === 503 && draftList.json?.error?.code === 'AUTHORIZATION_UNAVAILABLE'
    && studioWrite.status === 503 && studioWrite.json?.error?.code === 'AUTHORIZATION_UNAVAILABLE'
    && decisionsAfter === decisionsBefore;
} catch (error) {
  result.error = String(error && error.stack || error);
  result.pass = false;
} finally {
  await pool.end();
}
writeFileSync(join(outDir, 'pdp-down-scope-probe.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ pass: result.pass, scope: result.scope, error: result.error }, null, 2));
if (!result.pass) process.exitCode = 1;
