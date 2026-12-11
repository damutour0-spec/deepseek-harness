// Scenario A setup: create knowledge asset/version + adopt existing RAGFlow dataset.
// Runs inside governance container (has JWT_SECRET env; local API on 127.0.0.1:3000).
import fs from 'node:fs';
import { createHmac } from 'node:crypto';

const GOV = process.env.GOV_BASE || 'http://127.0.0.1:3000';
const SECRET = process.env.JWT_SECRET;
if (!SECRET) { console.error('JWT_SECRET missing'); process.exit(1); }
const fixture = JSON.parse(fs.readFileSync(process.env.FIXTURE || '/tmp/kb-fixture.json', 'utf8'));
const ASSET_ID = process.env.ASSET_ID || 'knowledge.mfg-quality';
const VERSION = process.env.VERSION || '1.0.0';
const DATASET = process.env.ENGINE_DATASET_ID || 'de1d384e13404aeba04efa14754a619b';
const TENANT = process.env.TENANT_ID || 'tenant-a';

function jwt() {
  const now = Math.floor(Date.now() / 1000);
  const p = { sub: '00002018', iat: now, nbf: now, exp: now + 1800, iss: 'mfg-governance', aud: 'mfg-console' };
  const b = Buffer.from(JSON.stringify(p)).toString('base64url');
  return b + '.' + createHmac('sha256', SECRET).update(b).digest('base64url');
}
async function call(method, path, body, extraHeaders = {}) {
  const res = await fetch(GOV + path, {
    method,
    headers: { authorization: 'Bearer ' + jwt(), 'content-type': 'application/json', ...extraHeaders },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 500) }; }
  return { status: res.status, data };
}
function log(label, r, pick) {
  console.log(label, r.status, JSON.stringify(pick ? pick(r.data) : r.data).slice(0, 700));
}

// 1) asset
const a = await call('POST', '/api/v1/assets', { id: ASSET_ID, kind: 'knowledge', name: 'LC357/LC257A 制造质量知识库（场景 A）', tenantId: TENANT });
log('asset', a, (d) => ({ id: d.id, kind: d.kind, status: d.status }));
if (a.status !== 200 && a.status !== 409 && a.status !== 201) process.exit(2);

// 2) version
const v = await call('POST', `/api/v1/knowledge/assets/${ASSET_ID}/versions`, { version: VERSION, schema: fixture.content, documentManifestLines: fixture.lines });
log('version', v, (d) => ({ versionId: d.versionId, contentDigest: d.contentDigest, recomputed: d.contentDigestRecomputed, lifecycle: d.lifecycleState }));
if (![200, 201, 409].includes(v.status)) process.exit(3);

// 3) adopt index build
const build = await call('POST', `/api/v1/knowledge/versions/${ASSET_ID}@${VERSION}/index-builds`, {
  providerRef: 'ragflow-provider@1.0.0',
  indexBuildMode: 'adopt',
  engineDatasetId: DATASET,
  verificationProbe: { schemaVersion: 'eaagp.knowledge-verify/v1', query: '隔圈 检查手顺 外观 尺寸', topK: 5, expectMinChunks: 1, engineIndexVersionExpect: 'same-as-build' },
}, { 'Idempotency-Key': 'scenario-a-adopt-' + Date.now() });
log('build', build, (d) => ({ indexBuildId: d.indexBuildId, status: d.status, engineDatasetId: d.engineDatasetId, engineDatasetName: d.engineDatasetName, engineIndexVersion: d.engineIndexVersion, documentCount: d.documentCount, chunkCount: d.chunkCount, verify: d.verificationProbe }));
if (!build.data?.indexBuildId) process.exit(4);

// 4) verify persisted build
const got = await call('GET', `/api/v1/knowledge/index-builds/${build.data.indexBuildId}`);
log('build-get', got, (d) => ({ indexBuildId: d.indexBuildId, status: d.status, mode: d.indexBuildMode, engineIndexVersion: d.engineIndexVersion }));

// 5) retrieve via build
const r = await call('POST', `/api/v1/knowledge/index-builds/${build.data.indexBuildId}/retrieve`, { question: '隔圈 检查手顺 外观 尺寸', topK: 3 });
log('retrieve', r, (d) => ({ items: (d.items || d.chunks || []).length, first: ((d.items || d.chunks || [])[0] || {}) }));
console.log('RESULT', JSON.stringify({ assetId: ASSET_ID, versionId: `${ASSET_ID}@${VERSION}`, indexBuildId: build.data.indexBuildId, status: build.data.status }));
