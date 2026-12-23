// Read the live lab DTO for each attestation fixture. Cookie and nonce stay out of the evidence files.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { LAB_NONCE, labTmp, redact, repoRoot } from '../../P11-UI-SMOKE/lab/lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const evidenceRoot = resolve(here, '..');
const apiDir = resolve(evidenceRoot, 'api');
const runDir = resolve(evidenceRoot, 'runs');
mkdirSync(apiDir, { recursive: true });
mkdirSync(runDir, { recursive: true });

function scrub(value) {
  return redact(JSON.parse(JSON.stringify(value).split(LAB_NONCE).join('[REDACTED_NONCE]')));
}

async function getJson(url, cookie) {
  const response = await fetch(url, { headers: { accept: 'application/json', cookie } });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text.slice(0, 500) };
  }
  return { status: response.status, body };
}

function pickAttestation(body, kind) {
  if (kind === 'detail') {
    return {
      attestation: body?.node?.attestation ?? null,
      attestationDigest: body?.node?.attestationDigest ?? null,
      registrationStatus: body?.node?.registrationStatus ?? null,
      missing: Array.isArray(body?.missing) ? body.missing.filter((entry) => String(entry.field || '').includes('attestation')) : [],
      loadReport: body?.skillLoad?.loadReport?.status ?? body?.skillLoad?.status ?? null,
    };
  }
  const resource = body?.session?.resource ?? null;
  return {
    attestation: resource?.attestation ?? null,
    attestationDigest: resource?.attestationDigest ?? null,
    attestationState: resource?.attestationState ?? null,
    registrationStatus: resource?.registrationStatus ?? null,
    flatExpiresAt: resource?.attestationExpiresAt ?? null,
  };
}

function sameInstant(left, right) {
  if (!left || !right) return left === right;
  const a = Date.parse(left);
  const b = Date.parse(right);
  return Number.isFinite(a) && Number.isFinite(b) && a === b;
}

async function main() {
  const state = JSON.parse(readFileSync(resolve(labTmp, 'state.json'), 'utf8'));
  if (state.authDisabled !== false || state.notProduction !== true) {
    throw new Error('refusing to probe a lab that is not the local synthetic session');
  }
  const fixture = JSON.parse(readFileSync(resolve(evidenceRoot, 'fixtures', 'cases.json'), 'utf8'));
  const cookie = `mfg_token=${state.adminToken}`;
  const results = [];
  for (const row of fixture.cases) {
    const detailUrl = `${state.proxyUrl}/api/v1/tenants/${fixture.tenantId}/sessions/${row.sessionId}`;
    const manifestUrl = `${state.proxyUrl}/api/v1/market/sessions/${row.sessionId}/manifest`;
    const detail = await getJson(detailUrl, cookie);
    const manifest = await getJson(manifestUrl, cookie);
    const detailView = pickAttestation(detail.body, 'detail');
    const manifestView = pickAttestation(manifest.body, 'manifest');
    const problems = [];
    if (detail.status !== 200) problems.push(`detail HTTP ${detail.status}`);
    if (manifest.status !== 200) problems.push(`manifest HTTP ${manifest.status}`);
    const expectedState = row.server.stateAttr === 'null' ? null : row.server.stateAttr;
    for (const [name, view] of [['detail', detailView], ['manifest', manifestView]]) {
      const got = view.attestation;
      if (!got) {
        problems.push(`${name} attestation missing on the real response`);
        continue;
      }
      if (got.state !== expectedState) problems.push(`${name} state ${JSON.stringify(got.state)} != ${JSON.stringify(expectedState)}`);
      if (String(got.valid) !== row.server.validText) {
        problems.push(`${name} valid ${got.valid} != ${row.server.validText}`);
      }
      if (row.server.expiresMode === 'unrecorded') {
        if (got.expiresAt !== null) problems.push(`${name} expiresAt ${got.expiresAt} expected null`);
      } else if (!sameInstant(got.expiresAt, row.expiresAt)) {
        problems.push(`${name} expiresAt ${got.expiresAt} != ${row.expiresAt}`);
      }
      if (view.registrationStatus !== row.registrationStatus) {
        problems.push(`${name} registrationStatus ${view.registrationStatus} != ${row.registrationStatus}`);
      }
      const digest = view.attestationDigest;
      if (row.server.digestPresent && !digest) problems.push(`${name} digest empty`);
      if (!row.server.digestPresent && digest) problems.push(`${name} digest unexpectedly present`);
    }
    const safe = scrub({
      sessionId: row.sessionId,
      resourceId: row.resourceId,
      detailStatus: detail.status,
      manifestStatus: manifest.status,
      detail: detailView,
      manifest: manifestView,
    });
    writeFileSync(resolve(apiDir, `${row.key}.sanitized.json`), `${JSON.stringify(safe, null, 2)}\n`);
    const outcome = problems.length ? 'FAIL' : 'PASS';
    results.push({
      id: `API-${row.key}`,
      outcome,
      note: problems.join('; ') || 'observability detail and manifest agree with the fixture',
      detail: detailView,
      manifest: manifestView,
    });
    console.log(`${outcome} API-${row.key} ${problems.join('; ')}`);
  }
  const sha = execSync('git rev-parse HEAD', { cwd: repoRoot, encoding: 'utf8' }).trim();
  const environment = {
    label: 'local-lab',
    notProduction: true,
    notWeComSso: true,
    authDisabled: false,
    gitSha: sha,
    node: process.version,
    proxy: state.proxyUrl,
    governance: state.governanceUrl,
    seededAt: fixture.seededAt,
    renewAheadSeconds: fixture.renewAheadSeconds,
    checkedAt: new Date().toISOString(),
  };
  writeFileSync(resolve(runDir, 'environment.json'), `${JSON.stringify(environment, null, 2)}\n`);
  writeFileSync(resolve(runDir, 'api-results.json'), `${JSON.stringify({ results }, null, 2)}\n`);
  if (results.some((item) => item.outcome === 'FAIL')) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
