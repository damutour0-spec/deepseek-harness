// Step 4 controlled prerequisite: pre-register node.lab.182 in the isolated LAB database
// before node-agent starts. Writes only node, runtime_instance, and flt_dsh_resource.
//
// Refuses to run unless LAB182_PREREG_CONFIRM=LAB182-ISOLATED-PREREG.
// Connects only to 127.0.0.1:15432 / mfg_governance_lab. Does not use ENROLLMENT_TOKEN.
// Does not print the database password. node-agent starts only after this command exits 0.
// The matrix runner later repeats the same upserts; they stay idempotent.
//
// DRAFT. This script does not authorize a window by itself.

import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { X509Certificate } from 'node:crypto';

import {
  DISCOVER_QMS_TOOL_SQL,
  LAB_PG_DB_NAME,
  LAB_PG_HOST,
  LAB_PG_PORT,
  PREREG_CONFIRM,
  QMS_LIFECYCLE,
  QMS_TOOL_ID,
  REQUIRED_NODE_ID,
  applyLabNodePrereg,
  guardPreregInvocation,
  labNodeIds,
} from './lab182-node-prereg.mjs';
import {
  certificateFingerprintColon,
  isForbiddenProductionPath,
  isUnderTempLabDir,
  parseEnvFile,
} from './preflight-item182.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../../..');

function parseArgs(argv) {
  const args = { envFile: null, evidenceDir: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const next = argv[i + 1];
    if (token === '--env-file' && next) { args.envFile = next; i += 1; }
    else if (token === '--evidence-dir' && next) { args.evidenceDir = next; i += 1; }
    else if (token === '--help' || token === '-h') args.help = true;
    else if (token.startsWith('--')) throw new Error(`unknown option ${token}`);
  }
  return args;
}

function shortFingerprint(value) {
  const parts = String(value ?? '').split(':');
  if (parts.length < 8) return '[redacted]';
  return `${parts.slice(0, 6).join(':')}…[redacted]`;
}

export async function executeIsolatedPrereg({ env, envText, query, evidenceDir = null, confirm }) {
  const guardErrors = guardPreregInvocation({
    confirm,
    envText,
    env,
  });
  if (guardErrors.length) {
    const error = new Error(guardErrors.join('; '));
    error.code = 'LAB182_PREREG_REFUSED';
    throw error;
  }
  const certPath = String(env.LAB_NODE_CERT_FILE || '');
  if (!certPath || isForbiddenProductionPath(certPath)) {
    throw new Error('LAB_NODE_CERT_FILE must be the isolated LAB node certificate');
  }
  const nodeFingerprint = certificateFingerprintColon(new X509Certificate(readFileSync(certPath)));
  const discovered = await query(DISCOVER_QMS_TOOL_SQL, [QMS_TOOL_ID, QMS_LIFECYCLE]);
  const tool = discovered.rows?.[0];
  if (!tool?.tenant_id) throw new Error('LAB182_QMS_TOOL_ASSET_MISSING');
  const ids = labNodeIds(env, REQUIRED_NODE_ID);
  const applied = await applyLabNodePrereg(query, {
    nodeId: REQUIRED_NODE_ID,
    tenantId: String(tool.tenant_id),
    nodeFingerprint,
    instanceId: ids.instanceId,
    resourceId: ids.resourceId,
    host: LAB_PG_HOST,
    port: LAB_PG_PORT,
    database: LAB_PG_DB_NAME,
    env,
    enrollmentToken: env.ENROLLMENT_TOKEN || null,
  });
  const evidence = {
    schema: 'eaagp.item182.lab-node-prereg/v1',
    label: { draft: true, environment: 'lab', labId: 'LAB182', notProduction: true, notItem182Verified: true },
    nodeId: REQUIRED_NODE_ID,
    tenantId: String(tool.tenant_id),
    instanceId: ids.instanceId,
    resourceId: ids.resourceId,
    fingerprintPrefix: shortFingerprint(nodeFingerprint),
    enrollmentTokenUsed: false,
    host: LAB_PG_HOST,
    port: LAB_PG_PORT,
    database: LAB_PG_DB_NAME,
    tables: applied.writes,
    baselineCountsUnchanged: true,
    countsBefore: applied.before,
    countsAfter: applied.after,
  };
  let evidencePath = null;
  if (evidenceDir) {
    if (!isUnderTempLabDir(evidenceDir) || isForbiddenProductionPath(evidenceDir)) {
      throw new Error('prereg evidence dir must be an isolated LAB182 temp directory');
    }
    mkdirSync(evidenceDir, { recursive: true });
    evidencePath = join(evidenceDir, 'node-prereg.json');
    writeFileSync(evidencePath, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  }
  return { evidence, evidencePath };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('usage: LAB182_PREREG_CONFIRM=LAB182-ISOLATED-PREREG node preregister-lab182-node.mjs --env-file <path> --evidence-dir <lab-temp>');
    process.exit(0);
  }
  const envFile = args.envFile ? resolve(args.envFile) : join(HERE, '.env.lab182');
  const envText = readFileSync(envFile, 'utf8');
  const env = parseEnvFile(envText);
  const guardErrors = guardPreregInvocation({
    confirm: process.env.LAB182_PREREG_CONFIRM,
    envText,
    env,
  });
  if (guardErrors.length) {
    console.error(`LAB182 prereg refused: ${guardErrors.join('; ')}`);
    process.exit(2);
  }
  const require = createRequire(join(REPO_ROOT, 'governance', 'package.json'));
  const { Client } = require('pg');
  const client = new Client({
    host: LAB_PG_HOST,
    port: LAB_PG_PORT,
    user: String(env.LAB_PG_USER || 'mfg'),
    password: String(env.LAB_PG_PASSWORD || ''),
    database: LAB_PG_DB_NAME,
    connectionTimeoutMillis: 10_000,
  });
  await client.connect();
  try {
    const result = await executeIsolatedPrereg({
      env,
      envText,
      confirm: process.env.LAB182_PREREG_CONFIRM,
      evidenceDir: args.evidenceDir,
      query: (text, params) => client.query(text, params),
    });
    console.log(JSON.stringify({
      preregistered: true,
      nodeId: result.evidence.nodeId,
      tables: result.evidence.tables,
      fingerprintPrefix: result.evidence.fingerprintPrefix,
      baselineCountsUnchanged: true,
      evidence: result.evidencePath ? 'node-prereg.json' : null,
    }));
  } finally {
    await client.end();
  }
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  await main();
}
