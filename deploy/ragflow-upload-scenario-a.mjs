// Upload EAAGP scenario-A corpus to RAGFlow and smoke-retrieve.
// Runs inside governance container (has /run/secrets/ragflow.json + node >=20 fetch/FormData).
import fs from 'node:fs';
import path from 'node:path';

const secret = JSON.parse(fs.readFileSync('/run/secrets/ragflow.json', 'utf8'));
const BASE = (secret.baseUrl || 'http://10.0.3.82:9380').replace(/\/$/, '');
const KEY = secret.apiKey;
const DS_NAME = process.env.DS_NAME || 'eaagp-scenario-a';
const DIR = process.env.DOC_DIR || '/tmp/ragflow-docs';

function authHeaders(extra = {}) {
  return { authorization: `Bearer ${KEY}`, ...extra };
}
async function req(method, p, { json, form, timeoutMs = 30000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const headers = authHeaders();
    let body;
    if (json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(json); }
    if (form) body = form;
    const res = await fetch(`${BASE}/api/v1${p}`, { method, headers, body, signal: ctrl.signal });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 400) }; }
    return { status: res.status, data };
  } finally { clearTimeout(t); }
}
async function listDatasets() {
  const r = await req('GET', '/datasets?page=1&page_size=100');
  if (r.status !== 200) throw new Error('list datasets failed ' + r.status + ' ' + JSON.stringify(r.data).slice(0, 300));
  return r.data.data || [];
}
async function ensureDataset() {
  const all = await listDatasets();
  const found = all.find((d) => d.name === DS_NAME);
  if (found) { console.log('dataset exists', found.id); return found.id; }
  const r = await req('POST', '/datasets', { json: { name: DS_NAME, parse_type: 1, parser_id: 'naive', permission: 'me' } });
  if (r.status !== 200 || !r.data?.data?.id) throw new Error('create dataset failed ' + r.status + ' ' + JSON.stringify(r.data).slice(0, 400));
  console.log('dataset created', r.data.data.id);
  return r.data.data.id;
}
async function upload(datasetId, file) {
  const buf = fs.readFileSync(file);
  const fd = new FormData();
  fd.append('file', new Blob([buf]), path.basename(file));
  const r = await req('POST', `/datasets/${datasetId}/documents`, { form: fd, timeoutMs: 60000 });
  if (r.status !== 200) throw new Error('upload ' + path.basename(file) + ' failed ' + r.status + ' ' + JSON.stringify(r.data).slice(0, 300));
  const arr = r.data?.data || [];
  return arr.map((x) => ({ id: x.id, name: x.name }));
}
async function parse(datasetId, documentIds) {
  const r = await req('POST', `/datasets/${datasetId}/chunks`, { json: { document_ids: documentIds } });
  console.log('parse', r.status, JSON.stringify(r.data).slice(0, 200));
}
async function listDocs(datasetId) {
  const r = await req('GET', `/datasets/${datasetId}/documents?page=1&page_size=100`);
  if (r.status !== 200) return [];
  return r.data?.data?.docs || r.data?.data || [];
}
async function waitParsed(datasetId, expected, timeoutMs = 180000) {
  const start = Date.now();
  let docs = [];
  while (Date.now() - start < timeoutMs) {
    docs = await listDocs(datasetId);
    const done = docs.filter((d) => ['DONE', 'SUCCESS', 'done', 'success'].includes(String(d.run)));
    if (docs.length >= expected && done.length >= expected) return docs;
    await new Promise((r) => setTimeout(r, 3000));
  }
  return docs;
}
async function retrieve(datasetId) {
  const r = await req('POST', '/retrieval', {
    json: { question: '隔圈 检查手顺 外观 尺寸', dataset_ids: [datasetId], page_size: 5, similarity_threshold: 0.2 },
  });
  const chunks = r.data?.data?.chunks || [];
  return { status: r.status, chunks };
}

const datasetId = await ensureDataset();
const files = fs.readdirSync(DIR).filter((f) => /\.(pdf|docx|xlsx)$/i.test(f)).map((f) => path.join(DIR, f));
console.log('files', files.map((f) => path.basename(f)));
const uploaded = [];
for (const f of files) {
  const docs = await upload(datasetId, f);
  uploaded.push(...docs);
  console.log('uploaded', path.basename(f), docs);
}
await parse(datasetId, uploaded.map((d) => d.id));
const docs = await waitParsed(datasetId, uploaded.length);
console.log('docs', JSON.stringify(docs.map((d) => ({ id: d.id, name: d.name, run: d.run, progress: d.progress, chunk_count: d.chunk_count }))));
const ret = await retrieve(datasetId);
console.log('retrieve_status', ret.status, 'hits', ret.chunks.length);
console.log('first_hit', JSON.stringify((ret.chunks[0] || {}).content || (ret.chunks[0] || {}).text || ret.chunks[0]).slice(0, 400));
console.log('RESULT', JSON.stringify({ datasetId, datasetName: DS_NAME, uploaded: uploaded.length, docs: docs.length, hits: ret.chunks.length }));
