// DRAFT ONLY - NOT RUN in the drafting task.
// item 182 external LAB read-only production baseline + LAB isolation proof (LAB182; NOT production acceptance).
//
// Purpose (Owner 2026-12-25 + A/C review points msg_824924bff683 / msg_e160004ad9a5):
//   - Capture a redacted READ-ONLY production baseline before the LAB window (--phase pre):
//       image 830ec81c, migrations 88 / v82, policies 20/21/22, health 200, MARKET_* absent,
//       AUTHZ_PEP_MODE unset, node.win.1 unchanged (epoch 2 / enrolled), node.lab.182 NOT registered,
//       and all four production containers including deploy-nats-1 (nats:2.10 anchor).
//   - During the LAB window (--phase mid `--baseline <pre.json>`) prove that the LAB stack
//       (containers/networks/ports/volumes/mounts) is completely separate from production.
//   - After teardown (--phase post `--baseline <pre.json>`) prove production is unchanged and that
//       all eaagp-lab182 containers/networks/volumes are gone.
//
// Safety:
//   - Default mode is a dry-run: it prints NOT RUN and executes NO docker/http/database command.
//   - Capture requires BOTH `--capture` AND env `LAB182_BASELINE_CONFIRM=LAB182-READONLY-BASELINE`.
//   - Every command is allowlisted read-only (docker ps/inspect/network ls|inspect/volume ls|inspect,
//     fixed SELECT-only `psql -c "SELECT ..."` against the production container, loopback HTTP GET).
//   - NEVER writes to production, NEVER starts/stops/restarts containers, NEVER reads/writes secrets
//     content. Container environment values are reduced to presence/absent facts and safe flags;
//     secret-bearing values are never printed or persisted.
//   - Evidence is redacted and labeled LAB182 / not-production-acceptance / not-admission /
//     not-M4-PASS / not-item182-verified.
//
// Run (future window only; ON the host with read-only Docker access, e.g. 10.0.6.185):
//   # dry-run (no side effect; NOT RUN)
//   node .tasks/in-progress/ITEM-182-EXTERNAL-LAB/baseline-prod-readonly.mjs
//   # pre / mid / post (Owner-approved window only)
//   LAB182_BASELINE_CONFIRM=LAB182-READONLY-BASELINE node baseline-prod-readonly.mjs \
//     --capture --phase pre --env-file .tasks/in-progress/ITEM-182-EXTERNAL-LAB/.env.lab182 \
//     --evidence-dir "$LAB182_RUN_DIR/evidence"
//   LAB182_BASELINE_CONFIRM=LAB182-READONLY-BASELINE node baseline-prod-readonly.mjs \
//     --capture --phase mid --baseline "$LAB182_RUN_DIR/evidence/baseline-pre.json" \
//     --env-file .tasks/in-progress/ITEM-182-EXTERNAL-LAB/.env.lab182 \
//     --evidence-dir "$LAB182_RUN_DIR/evidence"
//   LAB182_BASELINE_CONFIRM=LAB182-READONLY-BASELINE node baseline-prod-readonly.mjs \
//     --capture --phase post --baseline "$LAB182_RUN_DIR/evidence/baseline-pre.json" \
//     --env-file .tasks/in-progress/ITEM-182-EXTERNAL-LAB/.env.lab182 \
//     --evidence-dir "$LAB182_RUN_DIR/evidence"
//
// NOT RUN in the drafting task: only `node --check` was run. No docker/http/db command was executed.

import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  parseEnvFile,
  stripComments,
  isColonFingerprint,
  certificateFingerprintColon,
  isUnderTempLabDir,
} from './preflight-item182.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export const LABEL = Object.freeze({
  draft: true,
  environment: 'lab',
  labId: 'LAB182',
  notProduction: true,
  notAdmission: true,
  notM4Pass: true,
  notItem182Verified: true,
  evidenceScope: 'isolated LAB proof + production read-only baseline',
});

export const CONFIRM_ENV = 'LAB182_BASELINE_CONFIRM';
export const CONFIRM_VALUE = 'LAB182-READONLY-BASELINE';

export const REQUIRED_PROD_IMAGE_ID = 'sha256:830ec81cf13fc5bba021ff35ebc6d5886fdaa1d421dc124eab929614e1953917';
export const REQUIRED_PROD_IMAGE_TAG = 'deploy-governance:window1-407bc56-20261225';
export const REQUIRED_PROD_MIGRATIONS = 88;
export const REQUIRED_PROD_LAST_MIGRATION = 'migration-v82-runtime-assignment-grant-unique.sql';
export const REQUIRED_PROD_HEALTH_STATUS = 200;
export const REQUIRED_PROD_POLICY_202122 = 3;

export const PROD_GOVERNANCE_CONTAINER = 'deploy-governance-1';
export const PROD_POSTGRES_CONTAINER = 'deploy-postgres-1';
export const PROD_CADDY_CONTAINER = 'deploy-caddy-1';
export const PROD_NATS_CONTAINER = 'deploy-nats-1';
export const REQUIRED_PROD_NATS_IMAGE_ID = 'sha256:5498ba57b9471840be3d15b033a4eec554d1c02fa6c2cc0ca2d888637f6c6e2f';
export const REQUIRED_PROD_NATS_IMAGE_TAG = 'nats:2.10';
export const REQUIRED_PROD_NATS_STARTED_AT = '2026-11-24T07:55:08.264819863Z';
export const PROD_CONTAINERS = Object.freeze([
  PROD_GOVERNANCE_CONTAINER,
  PROD_POSTGRES_CONTAINER,
  PROD_CADDY_CONTAINER,
  PROD_NATS_CONTAINER,
]);
export const PROD_DB_USER = 'mfg';
export const PROD_DB_NAME = 'mfg_governance';
export const PROD_NODE_ID = 'node.win.1';
export const PROD_NODE_EPOCH = 2;
export const PROD_NODE_LAB_ID = 'node.lab.182';

export const DEFAULT_PROD_HEALTH_URL = 'http://127.0.0.1:8080/healthz';

export const LAB_PROJECT = 'eaagp-lab182';
export const LAB_CONTAINER_PREFIX = 'eaagp-lab182';
export const LAB_NETWORK_NAME = 'eaagp-lab182-net';
export const LAB_REQUIRED_CONTAINERS = Object.freeze([
  'eaagp-lab182-postgres',
  'eaagp-lab182-governance',
  'eaagp-lab182-caddy',
]);
export const LAB_REQUIRED_VOLUMES = Object.freeze([
  'eaagp-lab182-pgdata',
  'eaagp-lab182-caddy-data',
  'eaagp-lab182-caddy-config',
]);
export const LAB_SECRET_FILES = Object.freeze(['erp-oracle.json', 'qms-mysql.json', 'rit-private.pem']);
export const LAB_CERT_FILES = Object.freeze(['ca.pem', 'node.lab.182.key', 'node.lab.182.pem', 'server.key', 'server.pem']);

const PROD_HOST_PORTS_FORBIDDEN_FOR_LAB = Object.freeze([4433, 8080, 5432, 3000]);

const FORBIDDEN_MOUNT_TOKENS = Object.freeze([
  '/opt/eaagp/.runtime/security',
  '/opt/eaagp/deploy/.env.prod',
  '/opt/eaagp/secrets/mtls',
  '/opt/eaagp/deploy/mtls',
  'erp-ssh.json',
  'node.win.1',
]);

const PROD_PRESENCE_KEYS = Object.freeze([
  'AUTH_DISABLED',
  'RUNTIME_IDENTITY_MODE',
  'DEPLOYMENT_ENV',
  'AUTHZ_PEP_MODE',
  'MARKET_*',
  'ERP_SSH_*',
  'QMS_MCP_TOKEN',
  'QMS_MCP_TOKEN_FILE',
  'ERP_MCP_TOKEN',
  'ERP_MCP_TOKEN_FILE',
  'RIT_NODE_URL',
  'QMS_MYSQL_PASSWORD',
  'ERP_DB_PASSWORD',
  'RUNTIME_IDENTITY_PRIVATE_KEY',
]);

const SAFE_PRESENCE_VALUES = new Set(['AUTH_DISABLED', 'RUNTIME_IDENTITY_MODE', 'DEPLOYMENT_ENV']);

function isLoopbackHost(host) {
  const value = String(host ?? '').trim().toLowerCase();
  return value === '127.0.0.1' || value === 'localhost' || value === '::1' || value === '[::1]';
}

function isInside(child, parent) {
  const rel = relative(resolve(parent), resolve(child));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.includes(`..${sep}`));
}

function redactError(message) {
  return String(message ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\b[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_TOKEN]')
    .slice(0, 500);
}

function redactFingerprintPrefix(fp) {
  const colon = certificateFingerprintPrefixColon(fp);
  return colon ? `${colon.slice(0, 17)}…[redacted]` : '[redacted]';
}

function certificateFingerprintPrefixColon(fp) {
  const hex = String(fp ?? '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (hex.length !== 64) return '';
  return hex.match(/.{2}/g)?.join(':') ?? '';
}

function shortId(value) {
  const text = String(value ?? '');
  return text.length > 12 ? text.slice(0, 12) : text;
}

function normalizePath(value) {
  return String(value ?? '').replace(/\\/g, '/');
}

export function normalizeMountList(mounts) {
  const list = (Array.isArray(mounts) ? mounts : []).map((mount) => {
    if (!mount || typeof mount !== 'object') return mount;
    const copy = { ...mount };
    if (Array.isArray(copy.sourceForbiddenTokenHits)) {
      copy.sourceForbiddenTokenHits = [...copy.sourceForbiddenTokenHits].map(String).sort();
    }
    return copy;
  });
  const keyOf = (mount) => {
    if (!mount || typeof mount !== 'object') return JSON.stringify(mount);
    const keys = Object.keys(mount).sort();
    return JSON.stringify(keys.map((name) => [name, mount[name]]));
  };
  return list.sort((left, right) => {
    const a = keyOf(left);
    const b = keyOf(right);
    if (a < b) return -1;
    if (a > b) return 1;
    return 0;
  });
}

export function normalizeContainerSummaryForCompare(summary) {
  if (!summary || typeof summary !== 'object') return summary;
  return {
    ...summary,
    ...(Array.isArray(summary.mounts) ? { mounts: normalizeMountList(summary.mounts) } : {}),
    ...(Array.isArray(summary.ports) ? { ports: [...summary.ports].map(String).sort() } : {}),
    ...(Array.isArray(summary.networks) ? { networks: [...summary.networks].map(String).sort() } : {}),
  };
}

export function evaluateNatsAnchor(container) {
  const present = Boolean(container);
  const imageId = String(container?.Image ?? '');
  const imageRef = String(container?.Config?.Image ?? '');
  const state = String(container?.State?.Status ?? '');
  const restartCount = Number(container?.RestartCount ?? NaN);
  const startedAt = String(container?.State?.StartedAt ?? '');
  return [
    { id: 'prod-nats-present', ok: present, detail: { present } },
    {
      id: 'prod-nats-image-id',
      ok: imageId === REQUIRED_PROD_NATS_IMAGE_ID,
      detail: { matchesRequiredImage: imageId === REQUIRED_PROD_NATS_IMAGE_ID },
    },
    {
      id: 'prod-nats-image-tag',
      ok: imageRef === REQUIRED_PROD_NATS_IMAGE_TAG,
      detail: { matchesRequiredTag: imageRef === REQUIRED_PROD_NATS_IMAGE_TAG },
    },
    {
      id: 'prod-nats-running-restart0',
      ok: state === 'running' && restartCount === 0,
      detail: { state, restartCount: Number.isFinite(restartCount) ? restartCount : null },
    },
    {
      id: 'prod-nats-started-at-anchor',
      ok: startedAt === REQUIRED_PROD_NATS_STARTED_AT,
      detail: { matchesAnchor: startedAt === REQUIRED_PROD_NATS_STARTED_AT },
    },
  ];
}

function forbiddenMountTokensIn(value) {
  const text = normalizePath(value);
  return FORBIDDEN_MOUNT_TOKENS.filter((token) => text.includes(token));
}

function hasAnyToken(text, tokens) {
  const haystack = normalizePath(text);
  return tokens.filter((token) => haystack.includes(token));
}

/* ==================== read-only command allowlist ==================== */

function isReadOnlySql(sql) {
  const text = String(sql ?? '').trim().replace(/;\s*$/, '');
  if (!text) return false;
  if (!/^(SELECT|WITH)\b/i.test(text)) return false;
  if (text.includes(';')) return false;
  if (/\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|COPY|VACUUM|ANALYZE|LOCK|SET|RESET|CALL|DO|BEGIN|COMMIT|ROLLBACK)\b/i.test(text)) return false;
  return true;
}

export function assertReadOnlyDockerArgs(args) {
  if (!Array.isArray(args) || args.length === 0) throw new Error('empty docker args rejected');
  const [cmd, ...rest] = args;
  if (cmd === 'ps') return;
  if (cmd === 'inspect') return;
  if (cmd === 'image' && rest[0] === 'inspect') return;
  if (cmd === 'network' && (rest[0] === 'ls' || rest[0] === 'inspect')) return;
  if (cmd === 'volume' && (rest[0] === 'ls' || rest[0] === 'inspect')) return;
  if (cmd === 'exec') {
    const expectedPrefix = [
      'exec', '-i', PROD_POSTGRES_CONTAINER, 'psql',
      '-U', PROD_DB_USER, '-d', PROD_DB_NAME,
      '-X', '-q', '-t', '-A', '-F', '|', '-c',
    ];
    const ok = args.length === expectedPrefix.length + 1
      && expectedPrefix.every((token, index) => args[index] === token)
      && isReadOnlySql(args[expectedPrefix.length]);
    if (ok) return;
    throw new Error('docker exec rejected: only fixed read-only SELECT psql against the production container is allowed');
  }
  throw new Error(`docker subcommand rejected by read-only allowlist: ${cmd}`);
}

function runDocker(args, { timeoutMs = 15_000 } = {}) {
  assertReadOnlyDockerArgs(args);
  const probe = spawnSync('docker', args, {
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (probe.error) throw new Error(`docker ${args[0]} failed: ${redactError(probe.error.message)}`);
  if (probe.status !== 0) {
    throw new Error(`docker ${args[0]} exited ${probe.status}: ${redactError(String(probe.stderr ?? '').trim().slice(0, 200))}`);
  }
  return String(probe.stdout ?? '');
}

function runDockerJsonLines(args) {
  const out = runDocker(args);
  return out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch { throw new Error(`cannot parse docker JSON line output for ${args[0]}`); }
  });
}

function inspectContainer(name) {
  assertReadOnlyDockerArgs(['inspect', name]);
  const probe = spawnSync('docker', ['inspect', name], {
    encoding: 'utf8',
    timeout: 15_000,
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (probe.error || probe.status !== 0) return null;
  try {
    const parsed = JSON.parse(String(probe.stdout ?? '[]'));
    return Array.isArray(parsed) ? (parsed[0] ?? null) : null;
  } catch {
    return null;
  }
}

function psqlReadRows(sql) {
  const raw = runDocker([
    'exec', '-i', PROD_POSTGRES_CONTAINER, 'psql',
    '-U', PROD_DB_USER, '-d', PROD_DB_NAME,
    '-X', '-q', '-t', '-A', '-F', '|', '-c', sql,
  ]);
  return raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function httpGetStatus(urlValue) {
  const url = new URL(String(urlValue));
  if (!isLoopbackHost(url.hostname)) {
    return Promise.reject(new Error('production baseline health URL must be loopback (run ON the host; refuse remote production access)'));
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return Promise.reject(new Error('production baseline health URL must be http(s)'));
  }
  const caPath = String(process.env.PROD_BASELINE_CA_FILE ?? '').trim();
  return new Promise((resolveReq, rejectReq) => {
    const options = {
      method: 'GET',
      timeout: 10_000,
      headers: { accept: 'application/json' },
    };
    if (url.protocol === 'https:' && caPath) {
      if (!existsSync(caPath)) {
        rejectReq(new Error('PROD_BASELINE_CA_FILE does not exist'));
        return;
      }
      options.ca = readFileSync(caPath);
    }
    const client = url.protocol === 'https:' ? https : http;
    const req = client.request(url, options, (res) => {
      res.resume();
      res.on('end', () => resolveReq({ status: res.statusCode ?? 0 }));
    });
    req.on('timeout', () => req.destroy(new Error('production health request timeout')));
    req.on('error', (error) => rejectReq(new Error(`production health request failed: ${redactError(error.message)}`)));
    req.end();
  });
}

/* ==================== fact extraction (redacted) ==================== */

function containerPortsSummary(container) {
  const ports = container?.NetworkSettings?.Ports ?? {};
  const bound = [];
  for (const [containerPort, bindings] of Object.entries(ports)) {
    if (!Array.isArray(bindings)) continue;
    for (const binding of bindings) {
      bound.push(`${binding?.HostIp ?? ''}:${binding?.HostPort ?? ''}->${containerPort}`);
    }
  }
  return bound.sort();
}

function containerNetworks(container) {
  return Object.keys(container?.NetworkSettings?.Networks ?? {}).sort();
}

function containerMounts(container) {
  const mounts = Array.isArray(container?.Mounts)
    ? container.Mounts.map((mount) => ({
      type: String(mount?.Type ?? ''),
      name: mount?.Name ? String(mount.Name) : null,
      source: normalizePath(mount?.Source ?? ''),
      destination: normalizePath(mount?.Destination ?? ''),
      rw: Boolean(mount?.RW),
    }))
    : [];
  return normalizeMountList(mounts);
}

function summarizeContainer(container, { includeImage = false } = {}) {
  if (!container) return null;
  return {
    name: String(container.Name ?? '').replace(/^\//, ''),
    idPrefix: shortId(container.Id),
    ...(includeImage ? { imageId: String(container.Image ?? '') } : {}),
    imageRef: String(container.Config?.Image ?? ''),
    state: String(container.State?.Status ?? ''),
    status: String(container.State?.Status ?? ''),
    restartCount: Number(container.RestartCount ?? 0),
    startedAt: String(container.State?.StartedAt ?? ''),
    ports: containerPortsSummary(container),
    networks: containerNetworks(container),
    mounts: containerMounts(container),
  };
}

function sanitizeContainerSummary(summary) {
  if (!summary) return null;
  return {
    ...summary,
    mounts: (summary.mounts ?? []).map((mount) => ({
      type: mount.type,
      destination: mount.destination,
      rw: mount.rw,
      sourceBasename: mount.name ? mount.name : basename(mount.source),
      sourceIsLabTemp: /lab182/i.test(normalizePath(mount.source)),
      sourceForbiddenTokenHits: forbiddenMountTokensIn(`${mount.source}|${mount.destination}`),
    })),
  };
}

function buildPresenceOutput(envNames, envMap) {
  const out = {};
  for (const key of PROD_PRESENCE_KEYS) {
    if (key === 'MARKET_*') {
      const names = envNames.filter((name) => name.startsWith('MARKET_')).sort();
      out[key] = names.length
        ? { status: 'present([REDACTED])', names }
        : { status: 'absent(unset)' };
    } else if (key === 'ERP_SSH_*') {
      const names = envNames.filter((name) => name.startsWith('ERP_SSH_')).sort();
      out[key] = names.length
        ? { status: 'present([REDACTED])', names }
        : { status: 'absent(unset)' };
    } else if (envMap && Object.prototype.hasOwnProperty.call(envMap, key)) {
      const raw = String(envMap[key] ?? '');
      out[key] = {
        status: raw === '' ? 'present(empty)' : (SAFE_PRESENCE_VALUES.has(key) ? `present(${raw})` : 'present([REDACTED])'),
      };
    } else {
      out[key] = { status: 'absent(unset)' };
    }
  }
  return out;
}

async function collectProductionFacts(options) {
  const checks = [];
  const add = (id, ok, detail = null) => {
    const entry = { id, ok: Boolean(ok), ...(detail === null || detail === undefined ? {} : { detail }) };
    checks.push(entry);
    return Boolean(ok);
  };

  const gov = inspectContainer(PROD_GOVERNANCE_CONTAINER);
  const pg = inspectContainer(PROD_POSTGRES_CONTAINER);
  const caddy = inspectContainer(PROD_CADDY_CONTAINER);
  const nats = inspectContainer(PROD_NATS_CONTAINER);
  add('prod-containers-present', Boolean(gov && pg && caddy && nats), {
    governance: Boolean(gov), postgres: Boolean(pg), caddy: Boolean(caddy), nats: Boolean(nats),
  });
  if (!gov) throw new Error(`production container ${PROD_GOVERNANCE_CONTAINER} not found; fail-closed`);

  const envLines = Array.isArray(gov.Config?.Env) ? gov.Config.Env : [];
  const envMap = {};
  for (const line of envLines) {
    const idx = String(line).indexOf('=');
    if (idx > 0) envMap[String(line).slice(0, idx)] = String(line).slice(idx + 1);
  }
  const envNames = Object.keys(envMap).sort();
  const envPresence = buildPresenceOutput(envNames, envMap);

  const imageId = String(gov.Image ?? '');
  add('prod-image-830ec81c', imageId === REQUIRED_PROD_IMAGE_ID, { matchesRequiredImage: imageId === REQUIRED_PROD_IMAGE_ID });
  add('prod-governance-running', String(gov.State?.Status ?? '') === 'running' && Number(gov.RestartCount ?? 0) === 0, {
    state: String(gov.State?.Status ?? ''), restartCount: Number(gov.RestartCount ?? 0),
  });
  add('prod-postgres-running', Boolean(pg) && String(pg.State?.Status ?? '') === 'running');
  add('prod-caddy-running', Boolean(caddy) && String(caddy.State?.Status ?? '') === 'running');
  for (const check of evaluateNatsAnchor(nats)) add(check.id, check.ok, check.detail ?? null);

  const marketPresent = envPresence['MARKET_*'].status !== 'absent(unset)';
  const sshPresent = envPresence['ERP_SSH_*'].status !== 'absent(unset)';
  const authzPepPresent = envPresence.AUTHZ_PEP_MODE.status !== 'absent(unset)';
  add('prod-market-flags-absent', !marketPresent, { status: envPresence['MARKET_*'].status, names: envPresence['MARKET_*'].names ?? [] });
  add('prod-authz-pep-mode-absent-unset', !authzPepPresent, { status: envPresence.AUTHZ_PEP_MODE.status });
  add('prod-erp-ssh-env-known-baseline', sshPresent === true, { status: envPresence['ERP_SSH_*'].status, names: envPresence['ERP_SSH_*'].names ?? [], note: 'production write path uses ERP_SSH_*; LAB absence enforced by preflight/lab checks' });
  add('prod-forbidden-static-tokens-absent',
    ['QMS_MCP_TOKEN', 'QMS_MCP_TOKEN_FILE', 'ERP_MCP_TOKEN', 'ERP_MCP_TOKEN_FILE', 'RIT_NODE_URL', 'QMS_MYSQL_PASSWORD', 'ERP_DB_PASSWORD', 'RUNTIME_IDENTITY_PRIVATE_KEY']
      .every((key) => envPresence[key].status === 'absent(unset)'),
    {
      presence: Object.fromEntries(
        ['QMS_MCP_TOKEN', 'QMS_MCP_TOKEN_FILE', 'ERP_MCP_TOKEN', 'ERP_MCP_TOKEN_FILE', 'RIT_NODE_URL', 'QMS_MYSQL_PASSWORD', 'ERP_DB_PASSWORD', 'RUNTIME_IDENTITY_PRIVATE_KEY']
          .map((key) => [key, envPresence[key].status]),
      ),
    });
  add('prod-flags-expected',
    envPresence.AUTH_DISABLED.status === 'present(false)'
      && envPresence.RUNTIME_IDENTITY_MODE.status === 'present(enforce)',
    {
      AUTH_DISABLED: envPresence.AUTH_DISABLED.status,
      RUNTIME_IDENTITY_MODE: envPresence.RUNTIME_IDENTITY_MODE.status,
      DEPLOYMENT_ENV: envPresence.DEPLOYMENT_ENV.status,
    });

  // Health probe (read-only GET, loopback only).
  let healthStatus = null;
  try {
    const health = await httpGetStatus(options.healthUrl);
    healthStatus = health.status;
  } catch (error) {
    add('prod-health-200', false, { error: redactError(error.message) });
  }
  if (healthStatus !== null) {
    add('prod-health-200', healthStatus === REQUIRED_PROD_HEALTH_STATUS, { httpStatus: healthStatus });
  }

  // Read-only production DB queries (fixed SELECTs through the production postgres container).
  let migrationsCount = null;
  let lastMigration = null;
  let policy202122Count = null;
  let nodeWin1 = null;
  let nodeLab182Count = null;
  try {
    const migRows = psqlReadRows(
      "SELECT count(*)::text || '|' || COALESCE((SELECT filename FROM schema_migrations ORDER BY applied_at DESC, filename DESC LIMIT 1),'') FROM schema_migrations",
    );
    const migParts = String(migRows[0] ?? '').split('|');
    migrationsCount = Number(migParts[0] ?? NaN);
    lastMigration = String(migParts.slice(1).join('|') ?? '');
    add('prod-migrations-88-v82',
      migrationsCount === REQUIRED_PROD_MIGRATIONS && lastMigration === REQUIRED_PROD_LAST_MIGRATION,
      { migrationsCount, lastMigration });

    const policyRows = psqlReadRows("SELECT count(*)::text FROM policy WHERE id::text IN ('20','21','22')");
    policy202122Count = Number(policyRows[0] ?? NaN);
    add('prod-policy-20-21-22-present', policy202122Count === REQUIRED_PROD_POLICY_202122, { count: policy202122Count });

    const nodeRows = psqlReadRows(
      "SELECT id || '|' || COALESCE(status,'') || '|' || COALESCE(enrollment_status,'') || '|' || COALESCE(revocation_epoch::text,'') || '|' || COALESCE(tenant_id,'') || '|' || COALESCE(certificate_fingerprint,'') FROM node WHERE id='node.win.1'",
    );
    const nodeParts = String(nodeRows[0] ?? '').split('|');
    if (nodeParts.length >= 5 && nodeParts[0] === PROD_NODE_ID) {
      const prodNodeFingerprint = nodeParts[5] ?? '';
      nodeWin1 = {
        present: true,
        id: nodeParts[0],
        status: nodeParts[1],
        enrollment_status: nodeParts[2],
        revocation_epoch: Number(nodeParts[3]),
        tenant_id: nodeParts[4],
        certificate_fingerprint_prefix: redactFingerprintPrefix(prodNodeFingerprint),
        certificate_fingerprint_colon_format: isColonFingerprint(prodNodeFingerprint),
      };
    } else {
      nodeWin1 = { present: false };
    }
    add('prod-node-win1-baseline-unchanged',
      nodeWin1.present === true
        && nodeWin1.revocation_epoch === PROD_NODE_EPOCH
      && nodeWin1.enrollment_status === 'enrolled'
      && Boolean(nodeWin1.status),
      nodeWin1);
    add('prod-node-win1-fingerprint-colon-format',
      nodeWin1.present === true && nodeWin1.certificate_fingerprint_colon_format === true,
      {
        format: 'XX:XX:... (64 hex uppercase colon-separated; matches governance tls.ts)',
        fingerprintPrefix: nodeWin1.certificate_fingerprint_prefix ?? null,
      });

    const labNodeRows = psqlReadRows("SELECT count(*)::text FROM node WHERE id='node.lab.182'");
    nodeLab182Count = Number(labNodeRows[0] ?? NaN);
    add('prod-node-lab182-not-registered', nodeLab182Count === 0, { count: nodeLab182Count });
  } catch (error) {
    add('prod-db-readonly-queries', false, { error: redactError(error.message) });
  }

  // Production mounts/networks must not reference the LAB stack.
  const prodContainers = [gov, pg, caddy, nats].filter(Boolean);
  const prodMounts = prodContainers.flatMap((container) => containerMounts(container));
  const prodMountLabRef = prodMounts.filter((mount) => /eaagp-lab182/i.test(`${mount.source}|${mount.destination}|${mount.name ?? ''}`)).length;
  add('prod-no-lab-mount-reference', prodMountLabRef === 0, { labPathReferences: prodMountLabRef });
  const prodNetworkNames = [...new Set(prodContainers.flatMap((container) => containerNetworks(container)))].sort();
  add('prod-not-on-lab-network', !prodNetworkNames.includes(LAB_NETWORK_NAME) && !prodNetworkNames.some((name) => /^eaagp-lab182/.test(name)), {
    networks: prodNetworkNames,
  });

  return {
    checks,
    facts: {
      capturedAt: new Date().toISOString(),
      label: LABEL,
      production: {
        governance: sanitizeContainerSummary(summarizeContainer(gov, { includeImage: true })),
        postgres: sanitizeContainerSummary(summarizeContainer(pg, { includeImage: true })),
        caddy: sanitizeContainerSummary(summarizeContainer(caddy, { includeImage: true })),
        nats: sanitizeContainerSummary(summarizeContainer(nats, { includeImage: true })),
        containerNames: [gov, pg, caddy, nats].filter(Boolean).map((c) => String(c.Name ?? '').replace(/^\//, '')).sort(),
        networks: prodNetworkNames,
        mountSummary: {
          total: prodMounts.length,
          labPathReferences: prodMountLabRef,
        },
        envPresence,
        envFlags: {
          AUTH_DISABLED: envPresence.AUTH_DISABLED.status,
          RUNTIME_IDENTITY_MODE: envPresence.RUNTIME_IDENTITY_MODE.status,
          DEPLOYMENT_ENV: envPresence.DEPLOYMENT_ENV.status,
        },
        health: { hostLoopbackOnly: true, path: new URL(options.healthUrl).pathname, httpStatus: healthStatus },
        database: {
          container: PROD_POSTGRES_CONTAINER,
          database: PROD_DB_NAME,
          readOnlySelectsOnly: true,
          migrationsCount,
          lastMigration,
          policy202122Count,
          nodeWin1,
          nodeLab182Count,
        },
      },
    },
  };
}

function collectLabFacts(env, { includeContents = false } = {}) {
  const checks = [];
  const add = (id, ok, detail = null) => {
    const entry = { id, ok: Boolean(ok), ...(detail === null || detail === undefined ? {} : { detail }) };
    checks.push(entry);
    return Boolean(ok);
  };

  const psContainers = runDockerJsonLines(['ps', '-a', '--no-trunc', '--format', '{{json .}}']);
  const labPs = psContainers.filter((row) => {
    const names = String(row?.Names ?? '');
    const labels = String(row?.Labels ?? '');
    return names.split(',').some((name) => name.trim().startsWith(LAB_CONTAINER_PREFIX))
      || labels.split(',').some((pair) => pair.trim() === `com.docker.compose.project=${LAB_PROJECT}`);
  });
  const prodPs = psContainers.filter((row) => {
    const names = String(row?.Names ?? '');
    return names.split(',').some((name) => PROD_CONTAINERS.includes(name.trim()));
  });

  const labContainers = labPs.map((row) => {
    const inspected = inspectContainer(String(row?.Names ?? '').split(',')[0].trim());
    return inspected ? summarizeContainer(inspected, { includeImage: true }) : {
      name: String(row?.Names ?? '').split(',')[0].trim(),
      idPrefix: shortId(row?.ID),
      state: String(row?.State ?? ''),
      status: String(row?.Status ?? ''),
      ports: [],
      networks: [],
      mounts: [],
      imageRef: String(row?.Image ?? ''),
      inspectFailed: true,
    };
  });

  const networks = runDockerJsonLines(['network', 'ls', '--format', '{{json .}}'])
    .map((row) => ({ name: String(row?.Name ?? ''), driver: String(row?.Driver ?? ''), scope: String(row?.Scope ?? '') }));
  const volumes = runDockerJsonLines(['volume', 'ls', '--format', '{{json .}}'])
    .map((row) => ({ name: String(row?.Name ?? ''), driver: String(row?.Driver ?? ''), scope: String(row?.Scope ?? '') }));
  const labNetworkRows = networks.filter((net) => net.name.startsWith(LAB_CONTAINER_PREFIX) || net.name === LAB_NETWORK_NAME);
  const labVolumeRows = volumes.filter((row) => row.name.startsWith(LAB_CONTAINER_PREFIX));

  const labContainerByName = Object.fromEntries(labContainers.map((container) => [container.name, container]));
  const labContainerNames = labContainers.map((container) => container.name).sort();
  const prodContainerNames = prodPs.map((row) => String(row?.Names ?? '').split(',')[0].trim()).sort();

  const labHostPorts = [];
  const labMounts = [];
  for (const container of labContainers) {
    for (const bound of container.ports ?? []) {
      const match = /^(.*):(\d+)->(\d+\/\w+)$/.exec(bound);
      if (match) labHostPorts.push({ hostIp: match[1], hostPort: Number(match[2]), containerPort: match[3].split('/')[0], container: container.name });
    }
    for (const mount of container.mounts ?? []) labMounts.push({ ...mount, container: container.name });
  }

  // LAB published ports must be loopback-only and never reuse production ports.
  add('lab-ports-loopback-only',
    labHostPorts.length > 0 && labHostPorts.every((entry) => isLoopbackHost(entry.hostIp)),
    { published: labHostPorts.map((entry) => `${entry.hostIp}:${entry.hostPort}->${entry.containerPort}`) });
  add('lab-ports-distinct-from-production',
    labHostPorts.every((entry) => !PROD_HOST_PORTS_FORBIDDEN_FOR_LAB.includes(entry.hostPort) && entry.hostPort > 1024),
    { hostPorts: labHostPorts.map((entry) => entry.hostPort) });

  // Governance must not publish any host port; postgres/caddy only loopback.
  const gov = labContainerByName['eaagp-lab182-governance'];
  const labPg = labContainerByName['eaagp-lab182-postgres'];
  const labCaddy = labContainerByName['eaagp-lab182-caddy'];
  add('lab-governance-no-host-port', Boolean(gov) && (gov.ports ?? []).length === 0, { hostPorts: gov?.ports ?? [] });

  const labPgPort = Number(env.LAB_PG_PORT ?? 15432);
  const labCaddyPort = Number(env.LAB_CADDY_PORT ?? 14433);
  add('lab-postgres-port-expected',
    Boolean(labPg) && labPgPort !== 5432 && labPgPort !== 4433 && labPgPort !== 8080 && labPgPort !== 3000
      && (labPg.ports ?? []).some((bound) => {
      const match = /^(.*):(\d+)->(\d+)\/\w+$/.exec(bound);
      return Boolean(match) && isLoopbackHost(match[1]) && Number(match[2]) === labPgPort && Number(match[3]) === 5432;
    }),
    { expectedHostPort: labPgPort, actual: labPg?.ports ?? [] });
  add('lab-caddy-port-expected',
    Boolean(labCaddy) && labCaddyPort !== 4433 && labCaddyPort !== 8080 && labCaddyPort !== 3000
      && labCaddyPort !== 5432 && labCaddyPort !== labPgPort
      && (labCaddy.ports ?? []).some((bound) => {
      const match = /^(.*):(\d+)->(\d+)\/\w+$/.exec(bound);
      return Boolean(match) && isLoopbackHost(match[1]) && Number(match[2]) === labCaddyPort && Number(match[3]) === 14433;
    }),
    { expectedHostPort: labCaddyPort, actual: labCaddy?.ports ?? [] });

  // Networks / volumes separation.
  const labNetNames = labNetworkRows.map((row) => row.name).sort();
  add('lab-network-distinct',
    labNetNames.length === 1 && labNetNames[0] === LAB_NETWORK_NAME
      && labNetworkRows.every((row) => row.name.startsWith(LAB_CONTAINER_PREFIX))
      && labNetworkRows.filter((row) => row.name === LAB_NETWORK_NAME).every((row) => row.driver === 'bridge'),
    { expected: [LAB_NETWORK_NAME], labNetworks: labNetNames });
  const labVolNames = labVolumeRows.map((row) => row.name).sort();
  add('lab-volumes-distinct',
    LAB_REQUIRED_VOLUMES.every((name) => labVolNames.includes(name))
      && labVolNames.every((name) => name.startsWith(LAB_CONTAINER_PREFIX)),
    { expected: LAB_REQUIRED_VOLUMES, labVolumes: labVolNames });

  // Cross-attachment checks: no LAB container on a production network; no production container on a LAB network.
  const prodFromInspect = PROD_CONTAINERS
    .map((name) => inspectContainer(name))
    .filter(Boolean);
  const prodNetworksFromInspect = [...new Set(prodFromInspect.flatMap((container) => containerNetworks(container)))].sort();
  const prodMountsFromInspect = prodFromInspect.flatMap((container) => containerMounts(container));
  const labContainerNetworks = [...new Set(labContainers.flatMap((container) => container.networks ?? []))].sort();
  add('lab-containers-not-on-production-network',
    labContainerNetworks.every((name) => !prodNetworksFromInspect.includes(name) && /^eaagp-lab182/.test(name)),
    { labContainerNetworks, productionNetworks: prodNetworksFromInspect });
  add('production-containers-not-on-lab-network',
    prodNetworksFromInspect.every((name) => !/^eaagp-lab182/.test(name)),
    { productionNetworks: prodNetworksFromInspect });
  add('lab-container-names-disjoint-from-production',
    labContainerNames.every((name) => !prodContainerNames.includes(name) && name.startsWith(LAB_CONTAINER_PREFIX)),
    { labContainers: labContainerNames, productionContainers: prodContainerNames });

  // Port overlap: LAB host ports vs production published host ports.
  const prodHostPorts = prodFromInspect.flatMap((container) => containerPortsSummary(container))
    .map((bound) => {
      const match = /^.*:(\d+)->/.exec(bound);
      return match ? Number(match[1]) : null;
    })
    .filter((value) => Number.isInteger(value));
  const overlap = labHostPorts.map((entry) => entry.hostPort).filter((port) => prodHostPorts.includes(port));
  add('lab-ports-no-overlap-with-production', overlap.length === 0, { overlappingHostPorts: overlap });

  // Mount separation and forbidden production paths.
  const labMountSources = labMounts.map((mount) => mount.source);
  const prodMountSources = prodMountsFromInspect.map((mount) => mount.source);
  const overlappingMounts = labMountSources.filter((source) => source && prodMountSources.includes(source));
  const labMountForbidden = labMounts.flatMap((mount) => forbiddenMountTokensIn(`${mount.source}|${mount.destination}`));
  const prodMountLabRef = prodMountSources.filter((source) => /eaagp-lab182/i.test(source)).length;
  add('lab-mounts-no-production-path',
    labMountForbidden.length === 0 && overlappingMounts.length === 0 && prodMountLabRef === 0,
    {
      forbiddenTokenHits: [...new Set(labMountForbidden)],
      overlappingMountSources: overlappingMounts.length,
      productionMountsReferencingLab: prodMountLabRef,
    });

  // LAB secrets/certs mount checks (file names only; never read secret/cert contents).
  let secretsFileNames = null;
  let erpSshJsonPresent = null;
  let secretsMountReadOnly = null;
  let certsFileNames = null;
  let certsMountReadOnly = null;
  const secretsMount = labMounts.find((mount) => mount.destination === '/run/secrets');
  if (secretsMount) {
    secretsMountReadOnly = secretsMount.rw === false;
    const source = secretsMount.source;
    const sourceIsLabTemp = /lab182/i.test(normalizePath(source));
    if (sourceIsLabTemp && existsSync(source) && statSync(source).isDirectory()) {
      secretsFileNames = readdirSync(source).sort();
      erpSshJsonPresent = secretsFileNames.includes('erp-ssh.json');
    } else if (env.LAB_SECRETS_DIR && existsSync(env.LAB_SECRETS_DIR) && statSync(env.LAB_SECRETS_DIR).isDirectory()) {
      secretsFileNames = readdirSync(env.LAB_SECRETS_DIR).sort();
      erpSshJsonPresent = secretsFileNames.includes('erp-ssh.json');
    }
    add('lab-secrets-mount-readonly-isolated',
      secretsMountReadOnly && sourceIsLabTemp === true
        && Array.isArray(secretsFileNames)
        && secretsFileNames.length === LAB_SECRET_FILES.length
        && secretsFileNames.every((name, index) => name === LAB_SECRET_FILES[index])
        && erpSshJsonPresent === false,
      {
        readOnly: secretsMountReadOnly,
        sourceIsLabTemp,
        fileNames: secretsFileNames,
        erpSshJsonPresent,
      });
  } else {
    add('lab-secrets-mount-readonly-isolated', false, { reason: 'no /run/secrets mount found in LAB containers' });
  }
  const certsMount = labMounts.find((mount) => mount.destination === '/etc/caddy/certs');
  if (certsMount) {
    certsMountReadOnly = certsMount.rw === false;
    const source = certsMount.source;
    const sourceIsLabTemp = /lab182/i.test(normalizePath(source));
    if (sourceIsLabTemp && existsSync(source) && statSync(source).isDirectory()) {
      certsFileNames = readdirSync(source).sort();
    } else if (env.LAB_CERTS_DIR && existsSync(env.LAB_CERTS_DIR) && statSync(env.LAB_CERTS_DIR).isDirectory()) {
      certsFileNames = readdirSync(env.LAB_CERTS_DIR).sort();
    }
    add('lab-certs-mount-readonly-isolated',
      certsMountReadOnly && sourceIsLabTemp === true
        && Array.isArray(certsFileNames)
        && certsFileNames.length === LAB_CERT_FILES.length
        && certsFileNames.every((name, index) => name === LAB_CERT_FILES[index]),
      {
        readOnly: certsMountReadOnly,
        sourceIsLabTemp,
        fileNames: certsFileNames,
      });
  } else {
    add('lab-certs-mount-readonly-isolated', false, { reason: 'no /etc/caddy/certs mount found in LAB containers' });
  }

  // Required LAB containers present during the window.
  add('lab-required-containers-present',
    LAB_REQUIRED_CONTAINERS.every((name) => labContainerNames.includes(name)),
    { required: LAB_REQUIRED_CONTAINERS, present: labContainerNames });

  // LAB node client certificate fingerprint must use the canonical governance format so the
  // runner's DB pre-enrollment (`node.certificate_fingerprint`) matches the mTLS proxy fingerprint.
  const labNodeCertFile = String(env.LAB_NODE_CERT_FILE ?? '').trim();
  let labNodeCertFingerprintColon = '';
  let labNodeCertFingerprintOk = false;
  let labNodeCertFilePresent = false;
  if (labNodeCertFile && existsSync(labNodeCertFile)) {
    labNodeCertFilePresent = true;
    try {
      labNodeCertFingerprintColon = certificateFingerprintColon(new X509Certificate(readFileSync(labNodeCertFile)));
      labNodeCertFingerprintOk = isColonFingerprint(labNodeCertFingerprintColon);
    } catch {
      labNodeCertFingerprintOk = false;
    }
  }
  add('lab-node-cert-fingerprint-colon-format', labNodeCertFingerprintOk, {
    format: 'XX:XX:... (64 hex uppercase colon-separated; matches governance tls.ts)',
    certFilePresent: labNodeCertFilePresent,
    fingerprintPrefix: labNodeCertFingerprintOk ? redactFingerprintPrefix(labNodeCertFingerprintColon) : null,
  });

  const facts = {
    capturedAt: new Date().toISOString(),
    label: LABEL,
    lab: {
      containers: labContainers.map((container) => sanitizeContainerSummary(container)),
      containerNames: labContainerNames,
      networks: labNetNames,
      volumes: labVolNames,
      productionNetworkNamesSeen: prodNetworksFromInspect,
      productionContainerNamesSeen: prodContainerNames,
      secrets: {
        mountReadOnly: secretsMountReadOnly,
        fileNames: secretsFileNames,
        erpSshJsonPresent,
        productionSecretsDirectoryMounted: labMountForbidden.length > 0,
      },
      certs: {
        mountReadOnly: certsMountReadOnly,
        fileNames: certsFileNames,
        labTempOnly: Boolean(certsMount && /lab182/i.test(normalizePath(certsMount.source))),
      },
      forbiddenMountTokenHits: [...new Set(labMountForbidden)],
      ports: labHostPorts.map((entry) => `${entry.hostIp}:${entry.hostPort}->${entry.containerPort}`),
      nodeCertFingerprint: {
        certFilePresent: labNodeCertFilePresent,
        colonFormatOk: labNodeCertFingerprintOk,
        prefix: labNodeCertFingerprintOk ? redactFingerprintPrefix(labNodeCertFingerprintColon) : null,
        format: 'XX:XX:... (64 hex uppercase colon-separated)',
      },
    },
  };
  if (includeContents) {
    // Reserved for future non-secret additions; never include file contents.
  }
  return { checks, facts };
}

function collectAbsenceFacts() {
  const checks = [];
  const add = (id, ok, detail = null) => {
    const entry = { id, ok: Boolean(ok), ...(detail === null || detail === undefined ? {} : { detail }) };
    checks.push(entry);
    return Boolean(ok);
  };
  const psContainers = runDockerJsonLines(['ps', '-a', '--no-trunc', '--format', '{{json .}}']);
  const staleContainers = psContainers.filter((row) => {
    const names = String(row?.Names ?? '');
    const labels = String(row?.Labels ?? '');
    return names.split(',').some((name) => name.trim().startsWith(LAB_CONTAINER_PREFIX))
      || labels.split(',').some((pair) => pair.trim() === `com.docker.compose.project=${LAB_PROJECT}`);
  }).map((row) => String(row?.Names ?? '').split(',')[0].trim());
  add('lab-containers-absent', staleContainers.length === 0, { staleContainers });
  const networks = runDockerJsonLines(['network', 'ls', '--format', '{{json .}}'])
    .map((row) => String(row?.Name ?? ''))
    .filter((name) => name.startsWith(LAB_CONTAINER_PREFIX) || name === LAB_NETWORK_NAME);
  add('lab-networks-absent', networks.length === 0, { staleNetworks: networks });
  const volumes = runDockerJsonLines(['volume', 'ls', '--format', '{{json .}}'])
    .map((row) => String(row?.Name ?? ''))
    .filter((name) => name.startsWith(LAB_CONTAINER_PREFIX));
  add('lab-volumes-absent', volumes.length === 0, { staleVolumes: volumes });
  return { checks, facts: { labAbsentProof: { containers: staleContainers, networks, volumes } } };
}

export function diffFacts(base, current) {
  const checks = [];
  const add = (id, ok, detail = null) => {
    const entry = { id, ok: Boolean(ok), ...(detail === null || detail === undefined ? {} : { detail }) };
    checks.push(entry);
    return Boolean(ok);
  };
  const baseProd = base?.facts?.production;
  const curProd = current?.production;
  if (!baseProd || !curProd) {
    add('baseline-file-readable', false, { reason: 'baseline pre facts missing' });
    return checks;
  }
  const pick = (prod) => ({
    governance: prod.governance,
    postgres: prod.postgres,
    caddy: prod.caddy,
    nats: prod.nats,
    containerNames: prod.containerNames,
    networks: prod.networks,
    envPresence: prod.envPresence,
    envFlags: prod.envFlags,
    health: prod.health,
    migrationsCount: prod.database?.migrationsCount,
    lastMigration: prod.database?.lastMigration,
    policy202122Count: prod.database?.policy202122Count,
    nodeWin1: prod.database?.nodeWin1 ? {
      present: prod.database.nodeWin1.present,
      id: prod.database.nodeWin1.id,
      status: prod.database.nodeWin1.status,
      enrollment_status: prod.database.nodeWin1.enrollment_status,
      revocation_epoch: prod.database.nodeWin1.revocation_epoch,
      tenant_id: prod.database.nodeWin1.tenant_id,
      certificate_fingerprint_prefix: prod.database.nodeWin1.certificate_fingerprint_prefix ?? null,
      certificate_fingerprint_colon_format: prod.database.nodeWin1.certificate_fingerprint_colon_format ?? null,
    } : null,
    nodeLab182Count: prod.database?.nodeLab182Count,
  });
  const baseSel = pick(baseProd);
  const curSel = pick(curProd);
  const compareIds = [
    'prod-image-830ec81c',
    'prod-migrations-88-v82',
    'prod-policy-20-21-22-present',
    'prod-node-win1-baseline-unchanged',
    'prod-node-lab182-not-registered',
  ];
  const containerKeys = new Set(['governance', 'postgres', 'caddy', 'nats']);
  for (const key of Object.keys(baseSel)) {
    const left = containerKeys.has(key) ? normalizeContainerSummaryForCompare(baseSel[key]) : baseSel[key];
    const right = containerKeys.has(key) ? normalizeContainerSummaryForCompare(curSel[key]) : curSel[key];
    const same = JSON.stringify(left) === JSON.stringify(right);
    const id = containerKeys.has(key)
      ? `prod-container-unchanged:${key}`
      : `prod-baseline-unchanged:${key}`;
    add(id, same, same ? null : { baseline: baseSel[key], current: curSel[key] });
  }
  add('prod-baseline-image-migrations-policy-match-required',
    curSel.governance?.imageId === REQUIRED_PROD_IMAGE_ID
      && curSel.migrationsCount === REQUIRED_PROD_MIGRATIONS
      && curSel.lastMigration === REQUIRED_PROD_LAST_MIGRATION
      && curSel.policy202122Count === REQUIRED_PROD_POLICY_202122
      && curSel.health?.httpStatus === REQUIRED_PROD_HEALTH_STATUS,
    {
      imageMatches: curSel.governance?.imageId === REQUIRED_PROD_IMAGE_ID,
      migrationsCount: curSel.migrationsCount,
      lastMigration: curSel.lastMigration,
      policy202122Count: curSel.policy202122Count,
      healthStatus: curSel.health?.httpStatus,
    });
  add('prod-baseline-market-authz-absent',
    curSel.envPresence?.['MARKET_*']?.status === 'absent(unset)'
      && curSel.envPresence?.AUTHZ_PEP_MODE?.status === 'absent(unset)',
    {
      MARKET: curSel.envPresence?.['MARKET_*']?.status ?? null,
      AUTHZ_PEP_MODE: curSel.envPresence?.AUTHZ_PEP_MODE?.status ?? null,
    });
  add('prod-baseline-node-win1-epoch2-enrolled',
    curSel.nodeWin1?.present === true
      && curSel.nodeWin1?.revocation_epoch === PROD_NODE_EPOCH
      && curSel.nodeWin1?.enrollment_status === 'enrolled',
    curSel.nodeWin1);
  add('prod-baseline-node-lab182-absent',
    curSel.nodeLab182Count === 0,
    { nodeLab182Count: curSel.nodeLab182Count });
  // Referenced for clarity; image/migrations checks are explicit above.
  void compareIds;
  return checks;
}

/* ==================== main ==================== */

function parseArgs(argv) {
  const args = {
    phase: null, baseline: null, envFile: null, evidenceDir: null, healthUrl: null, capture: false, help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const next = argv[i + 1];
    if (token === '--capture') args.capture = true;
    else if (token === '--phase' && next) { args.phase = next; i += 1; }
    else if (token === '--baseline' && next) { args.baseline = next; i += 1; }
    else if (token === '--env-file' && next) { args.envFile = next; i += 1; }
    else if (token === '--evidence-dir' && next) { args.evidenceDir = next; i += 1; }
    else if (token === '--health-url' && next) { args.healthUrl = next; i += 1; }
    else if (token === '--help' || token === '-h') args.help = true;
    else if (token.startsWith('--')) throw new Error(`unknown option ${token}`);
  }
  return args;
}

function writeEvidence(evidenceDir, phase, payload) {
  mkdirSync(evidenceDir, { recursive: true });
  const jsonPath = join(evidenceDir, `baseline-${phase}.json`);
  const txtPath = join(evidenceDir, `baseline-${phase}.txt`);
  writeFileSync(jsonPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  writeFileSync(txtPath, renderBaselineText(payload), 'utf8');
  return { jsonPath, txtPath };
}

function renderBaselineText(payload) {
  const prod = payload.facts?.production;
  const lines = [
    `# item 182 LAB182 production READ-ONLY baseline (${payload.phase}) — DRAFT / NOT production acceptance`,
    `phase=${payload.phase}`,
    `capturedAt=${payload.capturedAt}`,
    'label=lab/LAB182/notProductionAcceptance/notAdmission/notM4Pass/notItem182Verified',
    '',
    `[production]`,
    `image=${prod?.governance?.imageId ?? 'unknown'}`,
    `governance_state=${prod?.governance?.state ?? 'unknown'} restart_count=${prod?.governance?.restartCount ?? 'unknown'}`,
    `nats_image=${prod?.nats?.imageId ?? 'unknown'} tag=${prod?.nats?.imageRef ?? 'unknown'} state=${prod?.nats?.state ?? 'unknown'} restart_count=${prod?.nats?.restartCount ?? 'unknown'} started_at=${prod?.nats?.startedAt ?? 'unknown'}`,
    `migrations=${prod?.database?.migrationsCount ?? 'unknown'} last=${prod?.database?.lastMigration ?? 'unknown'}`,
    `policy_20_21_22=${prod?.database?.policy202122Count ?? 'unknown'}`,
    `health=${prod?.health?.httpStatus ?? 'unknown'}`,
    `node.win.1=${prod?.database?.nodeWin1?.present ? `${prod.database.nodeWin1.id}:${prod.database.nodeWin1.revocation_epoch}:${prod.database.nodeWin1.enrollment_status}:${prod.database.nodeWin1.status}` : 'absent'}`,
    `node.lab.182_in_production=${prod?.database?.nodeLab182Count ?? 'unknown'}`,
    'explicit_absent_unset:',
    ...Object.entries(prod?.envPresence ?? {}).map(([key, value]) => `  ${key}=${value.status}${value.names?.length ? ` names=${value.names.join(',')}` : ''}`),
    '',
    `[lab]`,
    payload.phase === 'mid'
      ? `containers=${(payload.facts?.lab?.lab?.containerNames ?? []).join(',')}`
      : `labAbsent=${JSON.stringify(payload.facts?.labAbsentProof ?? {})}`,
    ...(payload.phase === 'mid'
      ? [
        `networks=${(payload.facts?.lab?.lab?.networks ?? []).join(',')}`,
        `volumes=${(payload.facts?.lab?.lab?.volumes ?? []).join(',')}`,
        `lab_secrets_files=${(payload.facts?.lab?.lab?.secrets?.fileNames ?? []).join(',')} erp-ssh.json=${payload.facts?.lab?.lab?.secrets?.erpSshJsonPresent}`,
        `lab_node_cert_fingerprint_colon_format=${payload.facts?.lab?.lab?.nodeCertFingerprint?.colonFormatOk} prefix=${payload.facts?.lab?.lab?.nodeCertFingerprint?.prefix ?? 'n/a'}`,
      ]
      : []),
    '',
    `[checks]`,
    ...(payload.checks ?? []).map((check) => `  ${check.ok ? 'PASS' : 'FAIL'} ${check.id}`),
    '',
    `checks: ${(payload.checks ?? []).filter((c) => c.ok).length} PASS / ${(payload.checks ?? []).filter((c) => !c.ok).length} FAIL`,
    '',
  ];
  return lines.join('\n');
}

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`baseline usage error: ${redactError(error.message)}`);
    process.exit(2);
  }
  if (args.help) {
    console.log('usage: node baseline-prod-readonly.mjs [--capture --phase pre|mid|post --baseline <pre.json> --env-file <.env.lab182> --evidence-dir <dir>]');
    console.log('default mode is dry-run (NOT RUN); capture requires LAB182_BASELINE_CONFIRM=LAB182-READONLY-BASELINE');
    process.exit(0);
  }
  if (!args.capture) {
    console.log(JSON.stringify({
      label: LABEL,
      runStatus: 'NOT RUN',
      mode: 'preflight-only/dry-run',
      note: 'No docker/http/database command was executed. Use --capture --phase <pre|mid|post> --evidence-dir <dir> with LAB182_BASELINE_CONFIRM=LAB182-READONLY-BASELINE at the approved window.',
      phases: {
        pre: 'capture production read-only baseline before LAB stack starts',
        mid: 'prove LAB stack separation from production while LAB is running',
        post: 'prove production baseline unchanged and LAB containers/networks/volumes absent after teardown',
      },
      notRun: [
        'Production read-only baseline capture NOT RUN',
        'LAB isolation proof NOT RUN',
        'No docker/http/database command executed',
        'Acceptance matrix and teardown NOT RUN by this script',
      ],
    }));
    process.exit(0);
  }
  if (String(process.env[CONFIRM_ENV] ?? '') !== CONFIRM_VALUE) {
    console.error(`refusing capture: ${CONFIRM_ENV}=${CONFIRM_VALUE} is required`);
    process.exit(2);
  }
  if (!['pre', 'mid', 'post'].includes(String(args.phase ?? ''))) {
    console.error('refusing capture: --phase pre|mid|post is required');
    process.exit(2);
  }
  if (!args.evidenceDir) {
    console.error('refusing capture: --evidence-dir is required (use the LAB evidence directory)');
    process.exit(2);
  }
  if (!isUnderTempLabDir(resolve(args.evidenceDir))) {
    console.error('refusing capture: --evidence-dir must be a LAB182 temp directory outside the repository (e.g. $LAB182_RUN_DIR/evidence)');
    process.exit(2);
  }
  if (args.phase !== 'pre' && !args.baseline) {
    console.error('refusing capture: --baseline <baseline-pre.json> is required for mid/post');
    process.exit(2);
  }
  const healthUrl = args.healthUrl ?? process.env.PROD_BASELINE_HEALTH_URL ?? DEFAULT_PROD_HEALTH_URL;
  let env = {};
  if (args.envFile) {
    if (!existsSync(args.envFile)) {
      console.error('refusing capture: env file does not exist');
      process.exit(2);
    }
    const envText = readFileSync(args.envFile, 'utf8');
    const forbiddenHits = hasAnyToken(stripComments(envText), ['node.win.1', '.runtime/security', '10.0.6.185', 'erp-ssh.json']);
    if (forbiddenHits.length) {
      console.error(`refusing capture: LAB env file contains production references: ${forbiddenHits.join(',')}`);
      process.exit(2);
    }
    env = parseEnvFile(envText);
  }

  const checks = [];
  const addChecks = (entries) => { for (const entry of entries) checks.push(entry); };
  try {
    const prod = await collectProductionFacts({ healthUrl });
    addChecks(prod.checks);
    const facts = { ...prod.facts };
    let baseline = null;
    if (args.baseline) {
      if (!existsSync(args.baseline)) throw new Error('baseline file does not exist');
      baseline = JSON.parse(readFileSync(args.baseline, 'utf8'));
      addChecks(diffFacts(baseline, facts));
    }
    if (args.phase === 'mid') {
      const lab = collectLabFacts(env);
      addChecks(lab.checks);
      facts.lab = lab.facts;
    } else {
      const absence = collectAbsenceFacts();
      addChecks(absence.checks);
      facts.labAbsentProof = absence.facts.labAbsentProof;
    }
    const failed = checks.filter((c) => !c.ok).map((c) => c.id);
    const passed = checks.filter((c) => c.ok).length;
    const payload = {
      schema: 'eaagp.item182.lab-baseline/v1',
      phase: args.phase,
      capturedAt: new Date().toISOString(),
      label: LABEL,
      readOnly: true,
      productionTouched: false,
      runStatus: failed.length === 0 ? 'EXECUTED_READONLY_PASS' : 'EXECUTED_READONLY_FAIL',
      baselineCompared: Boolean(baseline),
      checks,
      failedChecks: failed,
      facts: baseline ? { ...facts, baselinePre: { capturedAt: baseline.capturedAt ?? null, label: baseline.label ?? null } } : facts,
      notRun: [
        'No production write, container start/stop, migration, restart or secret read/write was performed',
        'Acceptance matrix P0-P4/N1-N7 is NOT RUN by this baseline script',
        'Teardown/cleanup is a separate runbook step; post phase only proves LAB resources are absent and production is unchanged',
        'Production acceptance / M4 PASS / admission / item 182 verification are NOT claimed',
      ],
    };
    const out = writeEvidence(resolve(args.evidenceDir), args.phase, payload);
    const summary = {
      label: LABEL,
      phase: args.phase,
      runStatus: payload.runStatus,
      readOnly: true,
      productionTouched: false,
      passed,
      failed,
      evidenceJson: basename(out.jsonPath),
      evidenceTxt: basename(out.txtPath),
      notRun: payload.notRun,
    };
    console.log(JSON.stringify(summary));
    process.exit(failed.length === 0 ? 0 : 1);
  } catch (error) {
    console.error(JSON.stringify({
      label: LABEL,
      phase: args.phase ?? null,
      runStatus: 'ABORTED',
      readOnly: true,
      error: redactError(error?.message ?? error),
      notRun: ['Baseline capture aborted; no production change was made by this script'],
    }));
    process.exit(1);
  }
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  await main();
}
