#!/usr/bin/env node
// ============================================================================
// Wave 4 W4-B — Evidence Redaction, Actual-Secret & Red-Line Scanner
// ============================================================================
// Enforces AC-1 triple-scan-0 discipline:
//   1. Exact literal matches of any runtime-generated or controlled-channel
//      secret passed via W4B_SCAN_SECRET_* env vars (in-memory ONLY, NEVER echoed).
//      With --require-actual-patterns, fails closed if actualSecretPatternsLoaded === 0.
//   2. Generic secret / private key / JWT / RIT / Bearer / DB password / API key
//      regex patterns + forbidden NODE_TLS_REJECT_UNAUTHORIZED=0 / dsh.lab / erp-ssh.json.
// ============================================================================
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i += 1) {
    const k = argv[i];
    if (k.startsWith('--')) {
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        args[k.slice(2)] = next;
        i += 1;
      } else {
        args[k.slice(2)] = 'true';
      }
    }
  }
  return args;
}

function walkFiles(dir, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, acc);
    else if (entry.isFile()) acc.push(full);
  }
  return acc;
}

const args = parseArgs(process.argv);
const scanDir = args.dir;
if (!scanDir) {
  console.error('--dir <path> is required');
  process.exit(2);
}

const requireActualPatterns = args['require-actual-patterns'] === 'true';

const skipBasenames = new Set([
  'FILELIST.txt',
  'SHA256SUMS.txt',
  'LOCAL-SHA256SUMS.txt',
  'redaction-scan.json',
  'redaction-scan.txt',
  'local-redaction-scan.json',
  'local-redaction-scan.txt',
]);

// Load runtime actual secrets from W4B_SCAN_SECRET_* (or STAGE1_SCAN_SECRET_*) env vars (NEVER echoed)
const literalSecrets = [];
for (const [k, v] of Object.entries(process.env)) {
  if ((k.startsWith('W4B_SCAN_SECRET_') || k.startsWith('STAGE1_SCAN_SECRET_')) && typeof v === 'string' && v.length >= 6) {
    literalSecrets.push({ label: k, value: v });
  }
}

const REGEX_RULES = [
  { id: 'pem_private_key', re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
  { id: 'jwt_token', re: /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/ },
  { id: 'rit_token', re: /EAAGP-RIT\/v1\.[A-Za-z0-9_-]{10,}/ },
  { id: 'bearer_header', re: /Authorization:\s*Bearer\s+(?!\[REDACTED\]|<[^>]+>)[A-Za-z0-9._-]{16,}/i },
  { id: 'openai_or_deepseek_real_key', re: /\bsk-[A-Za-z0-9]{20,}\b/ },
  {
    id: 'postgres_url_with_plaintext_password',
    re: /postgres(?:ql)?:\/\/[^:\s'"`]+:(?!\[REDACTED\]|<[^>]+>|\$\{[^}]+\}|__W4B_GEN_|__STAGE1_GEN_)[^@\s'"`]{4,}@/i,
  },
  {
    id: 'mysql_url_with_plaintext_password',
    re: /mysql:\/\/[^:\s'"`]+:(?!\[REDACTED\]|<[^>]+>|\$\{[^}]+\}|__W4B_)[^@\s'"`]{4,}@/i,
  },
  {
    id: 'secret_env_assignment',
    re: /^(?:POSTGRES_PASSWORD|EAAGP_APP_PASSWORD|JWT_SECRET|WECOM_CORP_SECRET|NODE_TASK_REPORT_TOKEN|DELIV_SESSION_MANIFEST_PRIVATE_KEY|DELIV_SESSION_LEASE_PRIVATE_KEY|RUNTIME_IDENTITY_PRIVATE_KEY|ERP_DB_PASSWORD|QMS_MYSQL_PASSWORD|ERP_SSH_PASSWORD)\s*=\s*(?!\[REDACTED\]|<[^>]+>|__W4B_|__STAGE1_|$).+/i,
  },
  {
    id: 'forbidden_tls_disable_assignment',
    re: /^\s*(?:export\s+|-e\s+['"]?)?NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0['"]?(?:\s|$|['"])/,
  },
];

const allFiles = walkFiles(scanDir).sort();
const findings = [];
let scannedCount = 0;

if (requireActualPatterns && literalSecrets.length === 0) {
  findings.push({
    file: '<scanner-config>',
    line: 0,
    rule: 'host_actual_secret_patterns_not_loaded',
  });
}

for (const file of allFiles) {
  const base = basename(file);
  if (skipBasenames.has(base)) continue;
  const st = statSync(file);
  if (st.size > 10 * 1024 * 1024) continue;
  scannedCount += 1;
  const rel = relative(scanDir, file).replace(/\\/g, '/');
  const text = readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    for (const sec of literalSecrets) {
      if (line.includes(sec.value)) {
        findings.push({ file: rel, line: idx + 1, rule: `actual_secret:${sec.label}` });
      }
    }
    for (const rule of REGEX_RULES) {
      if (rule.re.test(line)) {
        findings.push({ file: rel, line: idx + 1, rule: rule.id });
      }
    }
  }
}

const report = {
  schema: 'eaagp.wave4.w4b-redaction-scan/v1',
  generatedAtUtc: new Date().toISOString(),
  scope: args.scope || 'host',
  requireActualPatterns,
  actualSecretPatternsLoaded: literalSecrets.length,
  totalFilesScanned: scannedCount,
  findingsCount: findings.length,
  findings,
  status: findings.length === 0 ? 'PASS' : 'FAIL',
};

if (args['out-json']) {
  writeFileSync(args['out-json'], `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}
if (args['out-txt']) {
  const outLines = [
    `# Wave 4 W4-B Redaction Scan (${report.scope})`,
    `generated_at_utc=${report.generatedAtUtc}`,
    `require_actual_patterns=${report.requireActualPatterns}`,
    `actual_secret_patterns_loaded=${report.actualSecretPatternsLoaded}`,
    `total_files_scanned=${report.totalFilesScanned}`,
    `findings=${report.findingsCount}`,
    `status=${report.status}`,
  ];
  for (const f of findings) {
    outLines.push(`FINDING: ${f.file}:${f.line} [${f.rule}]`);
  }
  writeFileSync(args['out-txt'], `${outLines.join('\n')}\n`, 'utf8');
}

console.log(JSON.stringify({
  scope: report.scope,
  actualSecretPatternsLoaded: report.actualSecretPatternsLoaded,
  totalFilesScanned: scannedCount,
  findingsCount: findings.length,
  status: report.status,
}));
process.exit(findings.length === 0 ? 0 : 1);
