// GAPA-R1-05 M1 gate inputs: commit/sequence, contract digests, PDP snapshot,
// identity snapshot and the disclosure anchors. Writes evidence/m1-inputs.json.
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadEnv, poolOf } from './lib.mjs';

const env = loadEnv();
const pool = poolOf(env);
const evDir = join(process.cwd(), '.tasks', 'in-progress', 'GAPA-R1-05', 'evidence');
mkdirSync(evDir, { recursive: true });
const git = (cmd) => execSync(`git ${cmd}`, { encoding: 'utf8' }).trim();
const sha256 = (buf) => 'sha256:' + createHash('sha256').update(buf).digest('hex');

const { loadPolicySnapshot } = await import(pathToFileURL(join(process.cwd(), 'governance', 'dist', 'pdp.js')).href);

const contractsDir = join(process.cwd(), 'docs', 'contracts');
const contractDigests = {};
for (const f of readdirSync(contractsDir).sort()) {
  contractDigests[f] = sha256(readFileSync(join(contractsDir, f)));
}

const protectedFiles = [
  'governance/src/pdp.ts', 'governance/src/route-security.ts', 'governance/src/runtime-identity/pep.ts',
  'governance/src/delivery/session-api.ts', 'node-agent/node-agent.mjs', 'node-agent/session-client.mjs',
];
const prOf = (merge) => {
  const files = git(`diff --name-only ${merge}~1 ${merge}`).split(/\r?\n/).filter(Boolean);
  return { merge, files, touchesProtected: protectedFiles.filter((p) => files.includes(p)) };
};

const pdp = await loadPolicySnapshot(pool);
const identity = {};
for (const tenant of ['tenant-a', 'tenant-b']) {
  identity[tenant] = (await pool.query(
    `SELECT ut.user_id, ra.role FROM user_tenants ut LEFT JOIN role_assignment ra ON ra.user_id=ut.user_id AND ra.tenant_id=ut.tenant_id
      WHERE ut.tenant_id=$1 ORDER BY ut.user_id, ra.role`, [tenant])).rows;
}
const counts = {};
for (const t of ['tenants', 'users', 'policy', 'authorization_decisions', 'approvals', 'approval_decisions', 'asset_version', 'asset_lifecycle_event', 'outbox_events', 'package_release', 'market_grant', 'runtime_assignments', 'task_run']) {
  counts[t] = Number((await pool.query(`SELECT count(*)::int AS n FROM ${t}`)).rows[0].n);
}

const inputs = {
  generatedAt: new Date().toISOString(),
  commit: git('rev-parse HEAD'),
  branch: git('branch --show-current'),
  commitDate: git('show -s --format=%cI HEAD'),
  headIsAfter46: (() => { try { execSync('git merge-base --is-ancestor 355ba0c 8c6eac4'); return true; } catch { return false; } })(),
  headIsAfter42: (() => { try { execSync('git merge-base --is-ancestor c367105 8c6eac4'); return true; } catch { return false; } })(),
  sequence: [
    { pr: 42, merge: 'c367105', title: 'm1-a-tenant-isolation', changed: prOf('c367105') },
    { pr: 46, merge: '355ba0c', title: 'r1-03-action-pdp', changed: prOf('355ba0c') },
    { pr: 47, merge: '8c6eac4', title: 'r1-04-sec-consumption', changed: prOf('8c6eac4') },
  ],
  contracts: contractDigests,
  pdp: { policyDigest: pdp.digest, policyVersion: pdp.version, dbPolicyRows: pdp.rows.length },
  identity,
  counts,
  disclosures: {
    registeredReleaseManifestOrLifecycleActions: false,
    packageReleaseApproveConsumesSecApproval: false,
    seedRequiresApprovalFalseTypes: ['ontology', 'tool', 'knowledge', 'skill', 'context', 'mcp-server'],
    item41: {
      legacyConnectorNoDraftIdHasNoAuthz: 'governance/src/connector-studio.ts POST /api/v1/connectors without draftId: no loadDraft/authorize, tenantId from body (default "default")',
      modelingSessionsHaveNoAuthorization: 'governance/src/domain-studios.ts /api/v1/modeling/sessions* routes wrap handlers without authorizeSubresource; materialize creates asset_definition/asset_drafts',
    },
  },
};
writeFileSync(join(evDir, 'm1-inputs.json'), JSON.stringify(inputs, null, 2));
console.log(JSON.stringify({
  commit: inputs.commit, sequence: inputs.sequence.map((s) => ({ pr: s.pr, merge: s.merge, touchesProtected: s.changed.touchesProtected, files: s.changed.files.length })),
  pdp: inputs.pdp, counts, contracts: Object.keys(inputs.contracts).length, identity: Object.fromEntries(Object.entries(identity).map(([k, v]) => [k, v.length])),
}, null, 2));
await pool.end();
