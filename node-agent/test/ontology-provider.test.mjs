// P0-5：ONTOLOGY provider（DSH 读取桥）行为：只读已校验落盘内容、读取时复核 digest、异常不冒泡。
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalJson } from '../session-protocol.mjs';
import { readOntologyArtifact } from '../ontology-artifact.mjs';
import { apply, createOntologyProvider } from '../ontology-provider.mjs';
import {
  ONTOLOGY_ASSET_ID,
  ONTOLOGY_BYTES,
  ONTOLOGY_COMPILED,
  ONTOLOGY_DIGEST,
  ONTOLOGY_VERSION,
  createOntologySession,
} from './ontology-fixtures.mjs';

async function stagedStore() {
  const root = mkdtempSync(join(tmpdir(), 'ontology-provider-'));
  const ontologyRoot = join(root, 'ontologies');
  const session = createOntologySession();
  const report = await session.load({ artifactRoot: join(root, 'sessions'), ontologyRoot });
  assert.equal(report.status, 'READY', JSON.stringify(report.failures));
  return {
    root,
    ontologyRoot,
    file: join(ontologyRoot, ONTOLOGY_ASSET_ID, ONTOLOGY_VERSION, 'ontology.json'),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test('provider list/get：读取已落盘 compiled JSON，返回 digest/schemaVersion 与原文', async () => {
  const store = await stagedStore();
  try {
    const provider = createOntologyProvider({ ontologiesRoot: store.ontologyRoot });
    assert.equal(provider.name, 'mfg-ontologies');

    const listed = await provider.list();
    assert.equal(listed.complete, true);
    assert.equal(listed.candidates.length, 1);
    const [candidate] = listed.candidates;
    assert.equal(candidate.assetId, ONTOLOGY_ASSET_ID);
    assert.equal(candidate.version, ONTOLOGY_VERSION);
    assert.equal(candidate.digest, ONTOLOGY_DIGEST);
    assert.equal(candidate.schemaVersion, 'eaagp.ontology/v1');

    const read = await provider.get(candidate);
    assert.ok(read, 'provider.get must resolve the staged ontology');
    assert.equal(read.ref, ONTOLOGY_ASSET_ID);
    assert.equal(read.digest, ONTOLOGY_DIGEST);
    assert.deepEqual(read.ontology, ONTOLOGY_COMPILED);
    assert.equal(read.content, canonicalJson(ONTOLOGY_COMPILED));
    assert.equal(read.metadata.origin, 'ARTIFACT');
    assert.equal(read.metadata.authorization, 'none: ontology injection is not a grant');
    assert.equal(provider.lastError, null);

    // locator-only 解析（DSH 候选可能只带 locator）。
    const byLocator = await provider.get({ locator: candidate.locator });
    assert.deepEqual(byLocator.ontology, ONTOLOGY_COMPILED);
  } finally {
    store.cleanup();
  }
});

test('provider fail-closed：落盘文件被替换后 get 返回 undefined 并记录 digest 错误，不返回内容', async () => {
  const store = await stagedStore();
  try {
    const provider = createOntologyProvider({ ontologiesRoot: store.ontologyRoot });
    const listed = await provider.list();
    writeFileSync(store.file, Buffer.from('{"tampered":true}', 'utf8'));

    const read = await provider.get(listed.candidates[0]);
    assert.equal(read, undefined);
    assert.equal(provider.lastError?.code, 'LOAD_ONTOLOGY_DIGEST_MISMATCH');

    // 直接读取同样抛结构化错误（不静默返回被替换的字节）。
    assert.throws(
      () => readOntologyArtifact(store.ontologyRoot, { assetId: ONTOLOGY_ASSET_ID, version: ONTOLOGY_VERSION }),
      (error) => {
        assert.equal(error?.code, 'LOAD_ONTOLOGY_DIGEST_MISMATCH');
        return true;
      },
    );
  } finally {
    store.cleanup();
  }
});

test('provider fail-closed：候选 digest 与装载记录不一致时拒绝（不按目录名信任）', async () => {
  const store = await stagedStore();
  try {
    const provider = createOntologyProvider({ ontologiesRoot: store.ontologyRoot });
    const read = await provider.get({
      assetId: ONTOLOGY_ASSET_ID,
      version: ONTOLOGY_VERSION,
      digest: `sha256:${'0'.repeat(64)}`,
    });
    assert.equal(read, undefined);
    assert.equal(provider.lastError?.code, 'LOAD_ONTOLOGY_DIGEST_MISMATCH');
  } finally {
    store.cleanup();
  }
});

test('provider 空目录/未配置根：list 为空且 complete=true，get 返回 undefined（不抛）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-provider-empty-'));
  try {
    const provider = createOntologyProvider({ ontologiesRoot: join(root, 'missing') });
    assert.deepEqual(await provider.list(), { candidates: [], complete: true });
    assert.equal(await provider.get({ assetId: ONTOLOGY_ASSET_ID, version: ONTOLOGY_VERSION }), undefined);

    const noRoot = createOntologyProvider({ ontologiesRoot: null, providerName: 'custom-ontologies' });
    assert.equal(noRoot.name, 'custom-ontologies');
    assert.deepEqual(await noRoot.list(), { candidates: [], complete: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('provider 环境变量 MFG_ONTOLOGY_DIR 回退，以及 apply(ctx) 在没有注册点时是 no-op', async () => {
  const store = await stagedStore();
  const previous = process.env.MFG_ONTOLOGY_DIR;
  try {
    process.env.MFG_ONTOLOGY_DIR = store.ontologyRoot;
    const provider = createOntologyProvider();
    const listed = await provider.list();
    assert.equal(listed.candidates.length, 1);

    // 没有 ontology 注册点：不注册、不伪造；返回可调用的 disposer。
    const applyDefault = apply({});
    assert.equal(typeof applyDefault, 'function');
    applyDefault();

    // 有注册点：注册同一个 provider 工厂。
    const registered = [];
    const disposer = apply({ ontologies: { registerProvider: (factory) => { registered.push(factory); return () => registered.pop(); } } }, {
      ontologiesRoot: store.ontologyRoot,
    });
    assert.equal(registered.length, 1);
    const providerFromFactory = registered[0]();
    assert.equal(providerFromFactory.name, 'mfg-ontologies');
    disposer();
    assert.equal(registered.length, 0);
  } finally {
    if (previous === undefined) delete process.env.MFG_ONTOLOGY_DIR;
    else process.env.MFG_ONTOLOGY_DIR = previous;
    store.cleanup();
  }
});

test('readOntologyArtifact：文件不存在返回 null；ONTOLOGY_BYTES 未落盘时可被独立校验', async () => {
  const root = mkdtempSync(join(tmpdir(), 'ontology-provider-read-'));
  try {
    assert.equal(readOntologyArtifact(root, { assetId: ONTOLOGY_ASSET_ID, version: ONTOLOGY_VERSION }), null);
    assert.equal(ONTOLOGY_BYTES.length > 0, true);
    assert.match(ONTOLOGY_DIGEST, /^sha256:[0-9a-f]{64}$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
