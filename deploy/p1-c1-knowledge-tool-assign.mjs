// P1-C1 knowledge+tool E2E — runtime assignment switch / restore (TEST FIXTURE).
// Repoints the existing tenant-a assignment in place (same runtime instance + role_id) to a target
// Release and waits until the node reports the target Artifact as observed and ready.
//
// Runs INSIDE deploy-governance-1. No SQL writes: the only write is POST /api/v1/runtime-assignments.
import { createHmac } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire('/app/package.json');
const { Pool } = require('pg');

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
const ADMIN = '00002018';
const ASG = process.env.ASG_ID || 'asg.1795750681335';
const INSTANCE = process.env.RUNTIME_INSTANCE_ID || 'dsh.win.1';
const ROLE = process.env.TARGET_ROLE_ID;
const RELEASE = process.env.TARGET_RELEASE_ID;
const ARTIFACT = process.env.TARGET_ARTIFACT_ID;
const DIGEST = process.env.TARGET_DIGEST;
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS || 360000);

if (!SECRET || !ROLE || !RELEASE || !ARTIFACT || !DIGEST) {
  console.error(JSON.stringify({ step: 'fatal', ok: false, code: 'ARGS_MISSING' }));
  process.exit(2);
}

function jwt(sub) {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub, iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body) {
  const res = await fetch(GOV + path, {
    method,
    headers: { authorization: 'Bearer ' + jwt(ADMIN), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 600) }; }
  return { status: res.status, data };
}
const out = (step, payload) => console.log(JSON.stringify({ step, ts: new Date().toISOString(), ...payload }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function main() {
  const before = (await pool.query('SELECT * FROM runtime_assignments WHERE id=$1', [ASG])).rows[0];
  out('assignment.before', before ? {
    id: before.id, roleId: before.role_id, desiredReleaseId: before.desired_release_id,
    observedArtifactId: before.observed_artifact_id, state: before.state, acceptNewTasks: before.accept_new_tasks,
  } : { found: false });

  const updated = await call('POST', '/api/v1/runtime-assignments', {
    id: ASG, runtimeInstanceId: INSTANCE, roleId: ROLE, desiredReleaseId: RELEASE, acceptNewTasks: true,
  });
  out('assignment.upsert', {
    httpStatus: updated.status, id: updated.data?.id, roleId: updated.data?.role_id,
    desiredReleaseId: updated.data?.desired_release_id, state: updated.data?.state,
    acceptNewTasks: updated.data?.accept_new_tasks, code: updated.data?.error?.code ?? null,
    message: updated.data?.error?.message ?? null,
  });
  if (updated.status >= 300) process.exit(3);

  const started = Date.now();
  let last = null;
  while (Date.now() - started < TIMEOUT_MS) {
    const row = (await pool.query('SELECT * FROM runtime_assignments WHERE id=$1', [ASG])).rows[0];
    const key = row ? `${row.state}|${row.observed_artifact_id}|${row.observed_digest}|${row.observed_accept_new_tasks}` : 'missing';
    if (key !== last) {
      out('assignment.observed', row ? {
        state: row.state, observedArtifactId: row.observed_artifact_id, observedDigest: row.observed_digest,
        observedAcceptNewTasks: row.observed_accept_new_tasks, lastHeartbeat: row.last_heartbeat,
        lastError: row.last_error, elapsedMs: Date.now() - started,
      } : { found: false });
      last = key;
    }
    if (row && row.state === 'ready' && row.observed_artifact_id === ARTIFACT
      && row.observed_digest === DIGEST && row.observed_accept_new_tasks === true) {
      out('assignment.ready', {
        id: row.id, roleId: row.role_id, desiredReleaseId: row.desired_release_id,
        observedArtifactId: row.observed_artifact_id, observedDigest: row.observed_digest,
        state: row.state, observedAcceptNewTasks: row.observed_accept_new_tasks,
        elapsedMs: Date.now() - started,
      });
      await pool.end();
      return;
    }
    await sleep(3000);
  }
  const finalRow = (await pool.query('SELECT * FROM runtime_assignments WHERE id=$1', [ASG])).rows[0];
  out('assignment.timeout', {
    id: finalRow?.id, state: finalRow?.state, observedArtifactId: finalRow?.observed_artifact_id,
    observedDigest: finalRow?.observed_digest, lastError: finalRow?.last_error, lastHeartbeat: finalRow?.last_heartbeat,
    timeoutMs: TIMEOUT_MS,
  });
  await pool.end();
  process.exit(4);
}

main().catch(async (error) => {
  out('fatal', { message: error?.message ?? String(error), code: error?.code ?? null });
  await pool.end().catch(() => {});
  process.exit(1);
});
