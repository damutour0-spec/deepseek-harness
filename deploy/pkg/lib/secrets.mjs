// Credential / secret detection shared by the node package builder and verifier.
//
// The scanner is deliberately conservative about *evidence*: it reports file name, pattern
// id and line number, never the matched value. That keeps build logs and CI output free of
// credentials while still failing the build on any suspected secret.

export const DENIED_BASENAMES = new Set([
  '.env',
  '.netrc',
  '.npmrc',
  'config.env',
  'resident.env',
  'id_rsa',
  'id_ed25519',
]);

export const DENIED_EXTENSIONS = new Set([
  '.jwt',
  '.key',
  '.keystore',
  '.jks',
  '.p12',
  '.pfx',
  '.pem',
  '.zip',
  '.gz',
  '.tgz',
  '.log',
]);

const SECRET_ENV_KEYS = [
  'DEEPSEEK_API_KEY',
  'ENROLLMENT_TOKEN',
  'ERP_MCP_TOKEN',
  'DSH_MCP_GATEWAY_TOKEN',
  'MTLS_CLIENT_KEY_FILE',
  'SESSION_RESOURCE_PRIVATE_KEY',
];

const PLACEHOLDER = /^(?:<[^>]*>|change[_-]?me|replace[_-]?me|redacted|example|todo|xxx+)$/i;

const CONTENT_PATTERNS = [
  { id: 'private-key-block', re: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g },
  { id: 'jwt-compact', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { id: 'enrollment-token', re: /\benr\.[0-9a-f]{32}\b/g },
  { id: 'deepseek-api-key', re: /\bsk-[A-Za-z0-9]{20,}\b/g },
  { id: 'github-token', re: /\bghp_[A-Za-z0-9]{30,}\b/g },
  { id: 'aws-access-key', re: /\bAKIA[0-9A-Z]{16}\b/g },
  {
    id: 'secret-env-assignment',
    // Only uncommented KEY=<non-empty, non-placeholder> lines are findings.
    re: new RegExp(`^(?:${SECRET_ENV_KEYS.join('|')})=(.*)$`, 'gm'),
    predicate: (match) => {
      const value = (match[1] ?? '').trim().replace(/^["']|["']$/g, '');
      if (!value) return false;
      if (PLACEHOLDER.test(value)) return false;
      if (value.startsWith('<') || value.endsWith('>')) return false;
      return true;
    },
  },
];

/** True when a file name must never ship inside a node package. */
export function isDeniedFileName(filePath) {
  const base = filePath.split('/').pop().toLowerCase();
  if (DENIED_BASENAMES.has(base)) return true;
  if (base.startsWith('.env.') && !base.endsWith('.example')) return true;
  if (base.includes('.bak-') || base.includes('.before-') || base.endsWith('~')) return true;
  if (base.startsWith('secrets.') && !base.endsWith('.example')) return true;
  const dot = base.lastIndexOf('.');
  if (dot > 0) {
    const ext = base.slice(dot);
    if (DENIED_EXTENSIONS.has(ext)) return true;
  }
  return false;
}

/** True when the buffer looks like UTF-8 text and is safe to pattern-scan. */
export function looksLikeText(buffer) {
  return !buffer.subarray(0, Math.min(buffer.length, 8192)).includes(0);
}

/**
 * Scan a text buffer for credential patterns.
 * @param {string} filePath path shown in the finding (relative to the package root)
 * @param {string} text
 * @returns {{file: string, pattern: string, line: number}[]}
 */
export function scanText(filePath, text) {
  const findings = [];
  const lineAt = (index) => text.slice(0, index).split('\n').length;
  for (const pattern of CONTENT_PATTERNS) {
    pattern.re.lastIndex = 0;
    let match;
    while ((match = pattern.re.exec(text)) !== null) {
      if (!pattern.predicate || pattern.predicate(match)) {
        findings.push({ file: filePath, pattern: pattern.id, line: lineAt(match.index) });
      }
      if (match[0].length === 0) pattern.re.lastIndex += 1;
    }
  }
  return findings;
}
