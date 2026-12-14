// AC7 test RIT minting via node mTLS identity (node.win.1 only).
// Writes tokens to an ACL-restricted file; never prints token values.
import fs from 'node:fs';
import https from 'node:https';

const args = Object.fromEntries(process.argv.slice(2).map((a) => {
  const i = a.indexOf('=');
  return i > 0 ? [a.slice(0, i), a.slice(i + 1)] : [a, 'true'];
}));
const base = args.base ?? 'https://eaagp.lcetron.com:4433';
const cert = args.cert ?? 'C:\\eaagp\\secrets\\node.win.1.pem';
const key = args.key ?? 'C:\\eaagp\\secrets\\node.win.1.key';
const ca = args.ca ?? 'C:\\eaagp\\secrets\\server-ca.pem';
const out = args.out ?? 'C:\\eaagp\\tmp\\ac7-tokens.json';

const url = new URL('/api/v1/runtime/identity/token', base);
const tls = { cert: fs.readFileSync(cert), key: fs.readFileSync(key), ca: fs.readFileSync(ca), rejectUnauthorized: true };

function post(body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = https.request({
      host: url.hostname, port: url.port || 4433, path: url.pathname, method: 'POST',
      ...tls, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) },
    }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, body: text }));
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

const RESOURCE_ID = 'dshres.tenant-a.node.win.1.dsh.win.1';
const cases = [
  { name: 'gateway', audience: 'eaagp-gateway', requestedScope: ['mkt.session.read'], ttlSeconds: 300 },
  { name: 'gatewayNarrowScope', audience: 'eaagp-gateway', requestedScope: ['mkt.session.read'], ttlSeconds: 300 },
  { name: 'resolveAudience', audience: 'eaagp-runtime-resolve', requestedScope: ['mkt.session.read'], ttlSeconds: 300 },
  { name: 'expiredGateway', audience: 'eaagp-gateway', requestedScope: ['mkt.session.read'], ttlSeconds: 2 },
  { name: 'revokedGateway', audience: 'eaagp-gateway', requestedScope: ['mkt.session.read'], ttlSeconds: 900 },
];

const outData = { schemaVersion: 1, note: 'AC7 test tokens; do not copy into evidence', issuedAt: new Date().toISOString() };
for (const c of cases) {
  const r = await post({ nodeId: 'node.win.1', audience: c.audience, requestedScope: c.requestedScope, ttlSeconds: c.ttlSeconds, resourceId: RESOURCE_ID });
  let parsed = null;
  try { parsed = r.body ? JSON.parse(r.body) : null; } catch {}
  if (r.status !== 200 || !parsed?.token) {
    console.error(`MINT_FAIL ${c.name} status=${r.status} body=${String(r.body).slice(0, 300)}`);
    process.exit(1);
  }
  outData[c.name] = {
    token: parsed.token, jti: parsed.jti, expiresAt: parsed.expiresAt,
    audience: parsed.audience, scope: parsed.scope, tenantId: parsed.tenantId,
  };
  console.log(`MINT_OK ${c.name} jti=${parsed.jti} exp=${parsed.expiresAt} aud=${parsed.audience}`);
}
fs.mkdirSync(out.substring(0, out.lastIndexOf('\\')), { recursive: true });
fs.writeFileSync(out, JSON.stringify(outData, null, 2));
fs.chmodSync(out, 0o600);
console.log(`TOKENS_FILE=${out}`);
