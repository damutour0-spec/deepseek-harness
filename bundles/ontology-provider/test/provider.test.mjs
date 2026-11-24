// task-62 / P0-5b：`@mfg/ontology-provider` 读取桥单测。
// 覆盖：发现/list/get、canonical+digest 复核、sidecar size/schema、目录缺失、注册点存在/缺失。
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  apply,
  canonicalJson,
  createOntologyProvider,
  listOntologyArtifacts,
  resetOntologyProviderDiagnostics,
  sha256Digest,
} from '../index.js';

const ASSET_ID = 'ontology.erp-kitting';
const VERSION = '0.1.0';
const SOURCE_DIGEST = `sha256:${'3'.repeat(64)}`;
const COMPILED = {
  apiVersion: 'eaagp.io/v1',
  kind: 'Ontology',
  schemaVersion: 'eaagp.ontology/v1',
  metadata: { name: 'erp-kitting', version: VERSION },
  domain: { id: 'manufacturing', name: '制造业务' },
  objects: [{ id: 'WorkOrder', name: '生产工单', primaryKey: 'workOrderNo', properties: [] }],
  relations: [],
  actions: [],
  rules: [],
  counts: { objects: 1, properties: 0, relations: 0, actions: 0, rules: 0 },
  toolRefs: ['erp.query_work_order'],
};
const COMPILED_TEXT = canonicalJson(COMPILED);
const COMPILED_BYTES = Buffer.from(COMPILED_TEXT, 'utf8');
const COMPILED_DIGEST = sha256Digest(COMPILED_BYTES);

function record(overrides = {}) {
  return {
    type: 'ONTOLOGY',
    schemaVersion: 'eaagp.ontology/v1',
    assetId: ASSET_ID,
    version: VERSION,
    digest: COMPILED_DIGEST,
    contentDigest: COMPILED_DIGEST,
    sourceDigest: SOURCE_DIGEST,
    compilerVersion: 'ontology-compiler/0.1.0',
    toolRefs: ['erp.query_work_order'],
    mediaType: 'application/vnd.eaagp.ontology+json',
    size: COMPILED_BYTES.length,
    loadedAt: '2026-11-24T00:00:00.000Z',
    ...overrides,
  };
}

function stage({ bytes = COMPILED_BYTES, entry = {}, writeEntry = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'bundled-ontology-provider-'));
  const dir = join(root, ASSET_ID, VERSION);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'ontology.json'), bytes);
  if (writeEntry) writeFileSync(join(dir, 'entry.json'), JSON.stringify(record(entry), null, 2));
  return {
    root,
    dir,
    ontologyFile: join(dir, 'ontology.json'),
    entryFile: join(dir, 'entry.json'),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test('发现/list/get：只读已落盘 canonical JSON，返回 digest/schema 与原文', async () => {
  const store = stage();
  try {
    const found = listOntologyArtifacts(store.root);
    assert.deepEqual(found.map((item) => `${item.assetId}@${item.version}`), [`${ASSET_ID}@${VERSION}`]);

    const provider = createOntologyProvider({ ontologiesRoot: store.root });
    assert.equal(provider.name, 'mfg-ontologies');
    const listed = await provider.list();
    assert.equal(listed.complete, true);
    assert.equal(listed.candidates.length, 1);
    const [candidate] = listed.candidates;
    assert.equal(candidate.assetId, ASSET_ID);
    assert.equal(candidate.version, VERSION);
    assert.equal(candidate.digest, COMPILED_DIGEST);
    assert.equal(candidate.schemaVersion, 'eaagp.ontology/v1');
    assert.equal(candidate.sourceDigest, SOURCE_DIGEST);

    const read = await provider.get(candidate);
    assert.ok(read);
    assert.equal(read.ref, ASSET_ID);
    assert.equal(read.digest, COMPILED_DIGEST);
    assert.deepEqual(read.ontology, COMPILED);
    assert.equal(read.content, COMPILED_TEXT);
    assert.equal(read.metadata.origin, 'ARTIFACT');
    assert.equal(read.metadata.authorization, 'none: ontology injection is not a grant');
    assert.equal(provider.lastError, null);

    // locator-only：DSH 候选可能只保留 locator。
    const byLocator = await provider.get({ locator: candidate.locator });
    assert.deepEqual(byLocator.ontology, COMPILED);

    // 环境变量回退（DSH 子进程由 node-agent 注入 MFG_ONTOLOGY_DIR）。
    const previous = process.env.MFG_ONTOLOGY_DIR;
    process.env.MFG_ONTOLOGY_DIR = store.root;
    try {
      const fromEnv = createOntologyProvider();
      assert.equal((await fromEnv.list()).candidates.length, 1);
    } finally {
      if (previous === undefined) delete process.env.MFG_ONTOLOGY_DIR;
      else process.env.MFG_ONTOLOGY_DIR = previous;
    }
  } finally {
    store.cleanup();
  }
});

test('fail-closed：字节被替换（digest 不符）→ get 返回 undefined 且记录 DIGEST_MISMATCH', async () => {
  const store = stage();
  try {
    const provider = createOntologyProvider({ ontologiesRoot: store.root });
    const listed = await provider.list();
    writeFileSync(store.ontologyFile, Buffer.from('{"tampered":true}', 'utf8'));

    const read = await provider.get(listed.candidates[0]);
    assert.equal(read, undefined);
    assert.equal(provider.lastError?.code, 'LOAD_ONTOLOGY_DIGEST_MISMATCH');
  } finally {
    store.cleanup();
  }
});

test('fail-closed：非 canonical JSON → 拒绝；候选 digest 与装载记录不一致 → 拒绝', async () => {
  const store = stage({ bytes: Buffer.from(JSON.stringify(COMPILED, null, 2), 'utf8') });
  try {
    const provider = createOntologyProvider({ ontologiesRoot: store.root });
    const listed = await provider.list();
    assert.equal(await provider.get(listed.candidates[0]), undefined);
    assert.equal(provider.lastError?.code, 'LOAD_ONTOLOGY_CONTENT_INVALID');
  } finally {
    store.cleanup();
  }

  const other = stage();
  try {
    const provider = createOntologyProvider({ ontologiesRoot: other.root });
    const read = await provider.get({
      assetId: ASSET_ID,
      version: VERSION,
      digest: `sha256:${'0'.repeat(64)}`,
    });
    assert.equal(read, undefined);
    assert.equal(provider.lastError?.code, 'LOAD_ONTOLOGY_DIGEST_MISMATCH');
  } finally {
    other.cleanup();
  }
});

test('fail-closed：sidecar size/schema 与字节不一致 → 拒绝返回内容', async () => {
  const sizeMismatch = stage({ entry: { size: COMPILED_BYTES.length + 1 } });
  try {
    const provider = createOntologyProvider({ ontologiesRoot: sizeMismatch.root });
    const listed = await provider.list();
    assert.equal(await provider.get(listed.candidates[0]), undefined);
    assert.equal(provider.lastError?.code, 'LOAD_ONTOLOGY_SIZE_MISMATCH');
  } finally {
    sizeMismatch.cleanup();
  }

  const schemaUnsupported = stage({ entry: { schemaVersion: 'eaagp.ontology/v2' } });
  try {
    const provider = createOntologyProvider({ ontologiesRoot: schemaUnsupported.root });
    const listed = await provider.list();
    assert.equal(await provider.get(listed.candidates[0]), undefined);
    assert.equal(provider.lastError?.code, 'LOAD_ONTOLOGY_SCHEMA_UNSUPPORTED');
  } finally {
    schemaUnsupported.cleanup();
  }
});

test('目录缺失/未配置根：list 为空且 complete=true，get undefined（不抛）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'bundled-ontology-empty-'));
  try {
    const provider = createOntologyProvider({ ontologiesRoot: join(root, 'missing') });
    assert.deepEqual(await provider.list(), { candidates: [], complete: true });
    assert.equal(await provider.get({ assetId: ASSET_ID, version: VERSION }), undefined);

    const noRoot = createOntologyProvider({ ontologiesRoot: null, providerName: 'custom-ontologies' });
    assert.equal(noRoot.name, 'custom-ontologies');
    assert.deepEqual(await noRoot.list(), { candidates: [], complete: true });

    const unlocatable = await noRoot.get({ name: 'whatever' });
    assert.equal(unlocatable, undefined);
    assert.equal(noRoot.lastError?.code, 'ONTOLOGY_PROVIDER_TARGET_INVALID');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('apply：ctx.ontologies.registerProvider 存在时注册同一 provider 并返回 disposer', async () => {
  const store = stage();
  try {
    const registered = [];
    const disposer = () => {};
    const ctx = {
      ontologies: {
        registerProvider(factory) {
          registered.push(factory);
          return disposer;
        },
      },
    };
    const returned = apply(ctx, { ontologiesRoot: store.root });
    assert.equal(returned, disposer);
    assert.equal(registered.length, 1);
    const provider = registered[0]();
    assert.equal(provider.name, 'mfg-ontologies');
    assert.equal((await provider.list()).candidates.length, 1);
  } finally {
    store.cleanup();
  }
});

test('apply：没有注册点 → no-op + 一次性诊断，不伪造到 skills/tools', async () => {
  const store = stage();
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (message) => warnings.push(String(message));
  resetOntologyProviderDiagnostics();
  try {
    const calls = [];
    const ctx = {
      skills: { registerProvider: (...args) => calls.push(['skills', args]) },
      tools: { register: (...args) => calls.push(['tools', args]) },
    };
    const first = apply(ctx, { ontologiesRoot: store.root });
    const second = apply(ctx, { ontologiesRoot: store.root });
    assert.equal(typeof first, 'function');
    assert.equal(typeof second, 'function');
    first();
    assert.deepEqual(calls, [], 'must not fake registration on other services');
    assert.equal(warnings.length, 1, `one-time diagnostic expected: ${JSON.stringify(warnings)}`);
    assert.match(warnings[0], /ctx\.ontologies\.registerProvider/);

    // 另一个原因（根目录缺失）同样只提示一次，不重复刷屏。
    resetOntologyProviderDiagnostics();
    warnings.length = 0;
    apply({}, { ontologiesRoot: join(store.root, 'does-not-exist') });
    assert.ok(warnings.some((line) => line.includes('does not exist')));
    assert.ok(warnings.some((line) => line.includes('ctx.ontologies.registerProvider')));
  } finally {
    console.warn = originalWarn;
    resetOntologyProviderDiagnostics();
    store.cleanup();
  }
});
