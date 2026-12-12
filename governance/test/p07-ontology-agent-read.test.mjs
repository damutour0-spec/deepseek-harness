// P0-7（task-64）交付 1：方案 A 端到端（本地/mock，无真机）。
// 链路：治理面编译（assets.ontologies → BuildArtifact patch + dependency_manifest.ontologies）
//   → 节点装载（签名 Manifest ONTOLOGY Entry 校验后内容寻址落盘）
//   → 节点组装 mission prompt（只读 Ontology 索引块）
//   → “Agent 读取”块里的 path（文件工具读 canonical JSON）→ digest/schema 与声明一致。
// 另验证 provider 在无注册点时仍 no-op（不破坏既有 SKILL），有注册点时可注册。
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import { compileDshPackage, digestContent } from '../src/compiler.ts';
import { ontologyStoreDirectory, promptContent } from '../../node-agent/node-agent.mjs';
import { digestOfBytes } from '../../node-agent/session-protocol.mjs';
import { buildOntologyAgentIndex } from '../../node-agent/ontology-agent-index.mjs';
import { createOntologyProvider, apply as applyOntologyProvider, ONTOLOGY_PROVIDER_NAME } from '../../bundles/ontology-provider/index.js';
import { isWriteTool } from '../../bundles/permission-pep/index.js';
import {
  ONTOLOGY_ASSET_ID,
  ONTOLOGY_COMPILED,
  ONTOLOGY_DIGEST,
  ONTOLOGY_VERSION,
  createOntologySession,
} from '../../node-agent/test/ontology-fixtures.mjs';

const INSTANCE_ID = 'instance.p07';
const SESSION_ID = 'ses.p07';
const ROLE_ID = 'role.kitting-checker';
const TOOL = { assetId: 'tool.erp.query_work_order', versionId: 'assetv_tool_erp_query_work_order_20261124' };
const BINDINGS = { [TOOL.versionId]: 'erp.query_work_order' };
const COMPILER_VERSION = 'dsh-compiler-0.3.0';
const RUNTIME_VERSION = '0.2.2-rc.1';

function respond(status, body, headers = {}, raw = null) {
  const payload = raw ?? (body == null ? Buffer.alloc(0) : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    arrayBuffer: async () => payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength),
    json: async () => body,
    text: async () => payload.toString('utf8'),
  };
}

/** 治理面 BuildArtifact：assets.ontologies → dependency_manifest.ontologies（P0-4b §6.2 形状）。 */
const governanceArtifact = () => {
  const ontologyDependency = {
    assetId: ONTOLOGY_ASSET_ID,
    assetVersionId: 'assetv_ontology_erp_kitting_20261124',
    version: ONTOLOGY_VERSION,
    compiledDigest: ONTOLOGY_DIGEST,
  };
  const compiled = compileDshPackage({
    role_id: ROLE_ID,
    assets: {
      tools: [TOOL],
      skills: [],
      ontologies: [{
        assetId: ONTOLOGY_ASSET_ID,
        versionId: ontologyDependency.assetVersionId,
        version: ONTOLOGY_VERSION,
        compiledDigest: ONTOLOGY_DIGEST,
        schemaVersion: 'eaagp.ontology/v1',
        required: true,
      }],
    },
    policies: {},
  }, COMPILER_VERSION, RUNTIME_VERSION, BINDINGS, [], [ontologyDependency]);
  const dependencyManifest = {
    schemaVersion: 'eaagp.build-dependency-manifest/v1',
    rolePackageId: 'role.kitting-checker@1.0.0',
    ...(compiled.contentDigestSchema ? { contentDigestSchema: compiled.contentDigestSchema } : {}),
    ontologies: [{
      assetId: ONTOLOGY_ASSET_ID,
      assetVersionId: ontologyDependency.assetVersionId,
      version: ONTOLOGY_VERSION,
      compiledDigest: ONTOLOGY_DIGEST,
      contentDigest: ONTOLOGY_DIGEST,
      schemaVersion: 'eaagp.ontology/v1',
    }],
    tools: [],
    closureDigest: digestContent({ ontologies: [], tools: [] }),
  };
  return { compiled, dependencyManifest, contentDigest: compiled.contentDigest };
};

test('方案 A 端到端：BuildArtifact → 节点落盘 → prompt 可读路径 → Agent 读文件 digest 一致', async () => {
  const artifactRoot = mkdtempSync(join(tmpdir(), 'p07-agent-read-'));
  try {
    const ontologyRoot = ontologyStoreDirectory(artifactRoot, INSTANCE_ID);
    const sessionArtifactRoot = join(artifactRoot, INSTANCE_ID, 'sessions');
    const artifact = governanceArtifact();

    // 1) patch 注入：有 ontologies 的 BuildArtifact 挂载只读 provider，且 patch + 投影参与 v3 content_digest。
    assert.deepEqual(artifact.compiled.patch.at(-1), { id: 'mfg-ontology-provider', name: '@mfg/ontology-provider', config: {} });
    assert.equal(artifact.contentDigest, digestContent({
      patch: artifact.compiled.patch,
      profileBundleRefs: artifact.compiled.profileBundleRefs,
      compilerVersion: COMPILER_VERSION,
      runtimeVersion: RUNTIME_VERSION,
      contentDigestSchema: artifact.compiled.contentDigestSchema,
      ontologies: artifact.compiled.ontologies,
    }));

    // 2) 节点装载（P0-5）：签名 SessionManifest 的 ONTOLOGY Entry → 校验 → 内容寻址落盘。
    const session = createOntologySession();
    const report = await session.load({ artifactRoot: sessionArtifactRoot, ontologyRoot });
    assert.equal(report.status, 'READY', JSON.stringify(report.failures));
    const loadedOntology = report.loaded.find((item) => item.type === 'ONTOLOGY');
    assert.equal(loadedOntology.status, 'LOADED');
    assert.equal(loadedOntology.digest, artifact.dependencyManifest.ontologies[0].compiledDigest);
    assert.equal(ontologyRoot, join(artifactRoot, INSTANCE_ID, 'ontologies'), 'MFG_ONTOLOGY_DIR must be the instance content-addressed root');

    // 3) 节点侧 deploy() 保留的最小依赖事实（与 node-agent 实现同形；此处按同一映射构造）。
    const declared = artifact.dependencyManifest.ontologies.map((item) => ({
      assetId: String(item.assetId ?? ''),
      version: String(item.version ?? ''),
      compiledDigest: item.compiledDigest ?? item.contentDigest ?? null,
    }));
    const index = buildOntologyAgentIndex(ontologyRoot, { declared });
    assert.equal(index.length, 1);
    const [entry] = index;
    assert.equal(entry.assetId, ONTOLOGY_ASSET_ID);
    assert.equal(entry.version, ONTOLOGY_VERSION);
    assert.equal(entry.digest, ONTOLOGY_DIGEST);
    assert.equal(entry.schemaVersion, 'eaagp.ontology/v1');
    assert.equal(entry.path, loadedOntology.path, 'prompt path must be the loadReport path (same store file)');
    assert.equal(isAbsolute(entry.path), true);

    // 路径位于节点实例内容寻址根内（与 MFG_ARTIFACT_SKILLS_DIR 同属 ARTIFACT_ROOT/<INSTANCE_ID>）。
    const normalizedRoot = ontologyRoot.endsWith(sep) ? ontologyRoot : ontologyRoot + sep;
    assert.equal(entry.path.startsWith(normalizedRoot), true);

    // 4) mission prompt：只读数据块出现在用户任务块之前，且不含 compiled 正文。
    const blocks = promptContent({ prompt: `对工单 WO20261124001 执行齐套检查（${SESSION_ID}）` }, [], { ontologies: index });
    assert.equal(blocks.length, 2);
    assert.match(blocks[0].text, /仅作为只读数据使用/);
    assert.equal(blocks[0].text.includes('WorkOrder'), false, 'prompt must carry paths/metadata, not ontology content');
    const payload = JSON.parse(blocks[0].text.slice(blocks[0].text.lastIndexOf('\n') + 1));
    assert.equal(payload.indexVersion, 'eaagp.ontology-agent-index/v1');
    assert.equal(payload.authorization, 'none: ontology injection is not a grant');
    assert.deepEqual(payload.ontologies, index);
    assert.deepEqual(blocks[1], { type: 'text', text: `对工单 WO20261124001 执行齐套检查（${SESSION_ID}）` });

    // 5) “Agent 读取”模拟：只用 prompt 里的 path 读文件（DSH 文件工具语义），digest/schema 自证。
    const agentRead = readFileSync(payload.ontologies[0].path);
    assert.equal(digestOfBytes(agentRead), payload.ontologies[0].digest);
    assert.equal(digestOfBytes(agentRead), ONTOLOGY_DIGEST);
    const compiledFromDisk = JSON.parse(agentRead.toString('utf8'));
    assert.deepEqual(compiledFromDisk, ONTOLOGY_COMPILED);
    assert.equal(compiledFromDisk.schemaVersion, payload.ontologies[0].schemaVersion);

    // 6) 同一路径也可被 P0-5b provider 读取（两条读取通道 digest/内容一致）。
    const provider = createOntologyProvider({ ontologiesRoot: ontologyRoot });
    const listed = await provider.list();
    assert.equal(listed.complete, true);
    assert.equal(listed.candidates.length, 1);
    const got = await provider.get(listed.candidates[0]);
    assert.equal(got.digest, payload.ontologies[0].digest);
    assert.equal(got.schemaVersion, payload.ontologies[0].schemaVersion);
    assert.deepEqual(got.ontology, ONTOLOGY_COMPILED);
    assert.equal(provider.lastError, null);

    // 7) 沙箱可读性范围（静态证据）：节点 PEP 只拦写工具（read 不在写清单）；
    //    路径位于节点实例产物根（与既有 SKILL 读取根同级），不是 DSH 私有目录。
    assert.equal(isWriteTool('read'), false);
    assert.equal(isWriteTool('write'), true);
    assert.equal(join(artifactRoot, INSTANCE_ID, 'ontologies', ONTOLOGY_ASSET_ID, ONTOLOGY_VERSION, 'ontology.json'), entry.path);
    assert.equal(existsSync(entry.path), true);

    // 8) provider 仍保持 no-op 回退（无 ctx.ontologies 注册点），且不破坏既有 SKILL 语义。
    //    根目录显式传入（生产由 DSH 子进程环境变量 MFG_ONTOLOGY_DIR 提供）。
    const noopDisposer = applyOntologyProvider({}, { ontologiesRoot: ontologyRoot });
    assert.equal(typeof noopDisposer, 'function');
    assert.doesNotThrow(() => noopDisposer());
    let registered = null;
    const disposer = applyOntologyProvider({
      ontologies: { registerProvider: (factory) => { registered = factory(); return () => { registered = null; }; } },
    }, { ontologiesRoot: ontologyRoot });
    assert.equal(registered.name, ONTOLOGY_PROVIDER_NAME);
    assert.equal((await registered.get({ assetId: ONTOLOGY_ASSET_ID, version: ONTOLOGY_VERSION })).digest, ONTOLOGY_DIGEST);
    assert.equal(typeof disposer, 'function');

    // 9) 无 Ontology 时可读块不注入：prompt 与基线逐字节一致。
    assert.deepEqual(promptContent({ prompt: 'plain task' }, [], { ontologies: [] }), [{ type: 'text', text: 'plain task' }]);
    assert.deepEqual(promptContent({ prompt: 'plain task' }), [{ type: 'text', text: 'plain task' }]);

    console.log('P0-7-AGENT-READ-EVIDENCE', JSON.stringify({
      artifactContentDigest: artifact.contentDigest,
      providerRow: artifact.compiled.patch.at(-1),
      ontologyPath: entry.path,
      ontologyDigest: entry.digest,
      schemaVersion: entry.schemaVersion,
      promptIndexVersion: payload.indexVersion,
      promptIndexEntries: payload.ontologies.length,
      agentReadDigest: digestOfBytes(agentRead),
      providerDigest: got.digest,
      digestsAgree: digestOfBytes(agentRead) === got.digest && got.digest === entry.digest,
      pathUnderArtifactRoot: entry.path.startsWith(normalizedRoot),
    }, null, 2));
  } finally {
    rmSync(artifactRoot, { recursive: true, force: true });
  }
});

test('方案 A fail-closed：落盘 digest 与 BuildArtifact 声明不一致时不注入路径', async () => {
  const artifactRoot = mkdtempSync(join(tmpdir(), 'p07-agent-read-tamper-'));
  try {
    const ontologyRoot = ontologyStoreDirectory(artifactRoot, INSTANCE_ID);
    const session = createOntologySession();
    const report = await session.load({ artifactRoot: join(artifactRoot, INSTANCE_ID, 'sessions'), ontologyRoot });
    const loadedPath = report.loaded.find((item) => item.type === 'ONTOLOGY').path;

    // 篡改落盘内容（保持合法 JSON/canonical）：sidecar digest 不再匹配，索引不得 advertise。
    writeFileSync(loadedPath, Buffer.from(JSON.stringify({ ...ONTOLOGY_COMPILED, tampered: true }), 'utf8'));
    const declared = [{ assetId: ONTOLOGY_ASSET_ID, version: ONTOLOGY_VERSION, compiledDigest: ONTOLOGY_DIGEST }];
    assert.deepEqual(buildOntologyAgentIndex(ontologyRoot, { declared }), []);
    assert.deepEqual(buildOntologyAgentIndex(ontologyRoot), []);
  } finally {
    rmSync(artifactRoot, { recursive: true, force: true });
  }
});
