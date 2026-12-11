const { generateKeyPairSync, sign } = require('crypto');
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const pubPem = publicKey.export({ type: 'spki', format: 'pem' });
const base = 'http://localhost:3001';

async function main() {
  const chRes = await fetch(`${base}/api/v1/market/dsh/resources/register/challenge`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tenantId: 'tenant-a', nodeId: 'node.demo.1', runtimeInstanceId: 'ri.demo.1', nodePublicKey: pubPem }),
  });
  const ch = await chRes.json();
  console.log('challenge status:', chRes.status);
  if (!ch.signatureInput) { console.log('challenge body:', JSON.stringify(ch)); return; }
  const sig = sign(null, Buffer.from(ch.signatureInput, 'utf8'), privateKey).toString('base64url');
  const regRes = await fetch(`${base}/api/v1/market/dsh/resources/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tenantId: 'tenant-a', nodeId: 'node.demo.1', runtimeInstanceId: 'ri.demo.1',
      displayName: 'Demo DSH Resource', nodePublicKey: pubPem,
      challengeId: ch.challengeId, challenge: ch.challenge, signature: sig,
      runtime: { type: 'dsh', version: '0.2.2-rc.1', dshVersion: '0.2.2-rc.1' },
      capacity: { slots: 2, maxConcurrentRuns: 2 },
      complianceClaims: [],
    }),
  });
  console.log('register status:', regRes.status);
  console.log('register body:', await regRes.text());
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
