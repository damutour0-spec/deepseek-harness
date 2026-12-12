// P0-7（task-67）交付 3/4：Ontology Skill + 与 P0-4/task-64 交付机制集成。
//
// 链路（复用既有机制，不重造）：
//   governance compileDshPackage（assets.ontologies → patch + dependency_manifest）
//     → node-agent 签名 SessionManifest ONTOLOGY Entry 校验落盘（createOntologySession）
//     → mission prompt 只读 Ontology 索引块（buildOntologyAgentIndex + promptContent）
//     → “Agent”按 path 读 ontology.json（digest 自证）→ runErpKittingSkill
// 真实 DSH 会话内 Agent 读取与真实 ERP 调用 NOT RUN（需节点窗口/ERP 环境）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileDshPackage, digestContent } from '../src/compiler.ts';
import {
  assertErpKittingOntology,
  compileErpKittingOntology,
  createErpAdapter,
  createErpMockDataSource,
  ERP_ERROR_CODES,
  ERP_KITTING_REQUIRED_TOOL_REFS,
  ERP_MOCK_FIXTURE_IDS,
  runErpKittingSkill,
} from '../src/integrations/erp-index.ts';
import { buildOntologyAgentIndex } from '../../node-agent/ontology-agent-index.mjs';
import { digestOfBytes } from '../../node-agent/session-protocol.mjs';
import { ontologyStoreDirectory, promptContent } from '../../node-agent/node-agent.mjs';
import {
  createOntologyEntry,
  createOntologySession,
} from '../../node-agent/test/ontology-fixtures.mjs';
import { createAllowAuthorizer, createDenyAuthorizer } from './fixtures/erp-pdp.mjs';

const ACTOR = { subjectId: 'u-kitting-1', kind: 'human', tenantId: 'tenant-a', roles: ['kitting-operator'] };
const INSTANCE_ID = 'instance.p07-erp';
const COMPILER_VERSION = 'dsh-compiler-0.3.0';
const RUNTIME_VERSION = '0.2.2-rc.1';

function setup(options = {}) {
  const dataSource = createErpMockDataSource();
  const adapter = createErpAdapter({
    dataSource,
    authorizer: options.authorizer ?? createAllowAuthorizer(),
    settings: { requireWriteApproval: options.requireWriteApproval ?? false },
  });
  return { adapter, dataSource };
}

test('Ontology 资产 ontology.erp-kitting：READY_FOR_BUILD + 5 对象/5 Action/2 Rule + M1-A 派生属性', () => {
  const first = compileErpKittingOntology();
  const second = compileErpKittingOntology();
  assert.equal(first.report.readyForBuild, true);
  assert.deepEqual(first.report.layers, { schema: 'PASS', semantic: 'PASS', dependency: 'PASS', ready: 'PASS' });
  assert.deepEqual(first.compiled.counts, { objects: 5, properties: 32, relations: 5, actions: 5, rules: 2 });
  assert.equal(first.compiled.schemaVersion, 'eaagp.ontology/v1');
  assert.equal(first.compiled.metadata.name, 'erp-kitting');
  assert.equal(first.compiled.metadata.version, '0.2.0');
  assert.deepEqual(first.compiled.toolRefs, [...ERP_KITTING_REQUIRED_TOOL_REFS].sort());
  assert.equal(first.compiledDigest, second.compiledDigest, 'compiler must be deterministic');
  assert.equal(first.sourceDigest, second.sourceDigest);
  assert.equal(digestOfBytes(Buffer.from(first.compiledJson, 'utf8')), first.compiledDigest);
  assert.equal(first.sizeBytes, Buffer.byteLength(first.compiledJson));

  assert.doesNotThrow(() => assertErpKittingOntology(first.compiled));
  const materials = first.compiled.objects.find((object) => object.id === 'WorkOrderMaterial');
  const derived = Object.fromEntries(materials.properties.filter((property) => property.derived).map((property) => [property.name, property.derivedBy]));
  assert.deepEqual(derived, { availableQty: 'eaagp.check_kitting', shortQty: 'eaagp.check_kitting' });
  const rules = first.compiled.rules.map((rule) => rule.id).sort();
  assert.deepEqual(rules, ['kitting_full', 'no_shortage']);
  assert.deepEqual(first.report.toolRefs, [...ERP_KITTING_REQUIRED_TOOL_REFS].sort());
});

test('P0-4 集成：BuildArtifact(patch/dependency_manifest) → 节点落盘 → prompt 索引 → Agent 读 path → Skill 执行', async () => {
  const ontology = compileErpKittingOntology();
  const ontologyBytes = Buffer.from(ontology.compiledJson, 'utf8');
  const artifactRoot = mkdtempSync(join(tmpdir(), 'p07-erp-runtime-'));
  try {
    // 1) 治理面 BuildArtifact：assets.ontologies → @mfg/ontology-provider patch + dependency_manifest.ontologies。
    const pkg = compileDshPackage({
      role_id: 'role.kitting-checker',
      assets: {
        tools: [],
        skills: [],
        ontologies: [{
          assetId: 'ontology.erp-kitting',
          versionId: 'assetv_ontology_erp_kitting_20261125',
          version: '0.2.0',
          compiledDigest: ontology.compiledDigest,
          schemaVersion: 'eaagp.ontology/v1',
          required: true,
        }],
      },
      policies: {},
    }, COMPILER_VERSION, RUNTIME_VERSION, {}, [], [{
      assetId: 'ontology.erp-kitting',
      assetVersionId: 'assetv_ontology_erp_kitting_20261125',
      version: '0.2.0',
      compiledDigest: ontology.compiledDigest,
    }]);
    assert.deepEqual(pkg.patch.at(-1), { id: 'mfg-ontology-provider', name: '@mfg/ontology-provider', config: {} });
    const dependencyManifest = {
      schemaVersion: 'eaagp.build-dependency-manifest/v1',
      rolePackageId: 'role.kitting-checker@1.0.0',
      ...(pkg.contentDigestSchema ? { contentDigestSchema: pkg.contentDigestSchema } : {}),
      ontologies: [{
        assetId: 'ontology.erp-kitting',
        assetVersionId: 'assetv_ontology_erp_kitting_20261125',
        version: '0.2.0',
        compiledDigest: ontology.compiledDigest,
        contentDigest: ontology.compiledDigest,
        schemaVersion: 'eaagp.ontology/v1',
        sourceDigest: ontology.sourceDigest,
        toolRefs: ontology.compiled.toolRefs,
      }],
      tools: [],
      closureDigest: digestContent({ ontologies: [], tools: [] }),
    };

    // 2) 节点装载：签名 ONTOLOGY Entry → digest 校验 → 内容寻址落盘（沿用 P0-5 机制）。
    const ontologyRoot = ontologyStoreDirectory(artifactRoot, INSTANCE_ID);
    const entry = createOntologyEntry({
      ref: 'ontology.erp-kitting',
      version: '0.2.0',
      assetVersionId: 'ontology.erp-kitting@0.2.0',
      digest: ontology.compiledDigest,
      metadata: {
        schemaVersion: 'eaagp.ontology/v1',
        sourceDigest: ontology.sourceDigest,
        contentDigest: ontology.compiledDigest,
        compilerVersion: 'ontology-compiler/0.1.0',
        objectCount: 5,
        propertyCount: 32,
        relationCount: 5,
        actionCount: 5,
        ruleCount: 2,
        toolRefs: ontology.compiled.toolRefs,
        size: ontologyBytes.length,
      },
    });
    const session = createOntologySession({ entry, ontologyBytes });
    const report = await session.load({ artifactRoot: join(artifactRoot, INSTANCE_ID, 'sessions'), ontologyRoot });
    assert.equal(report.status, 'READY', JSON.stringify(report.failures));
    const loaded = report.loaded.find((item) => item.type === 'ONTOLOGY');
    assert.equal(loaded.status, 'LOADED');
    assert.equal(loaded.digest, ontology.compiledDigest);

    // 3) mission prompt 只读索引块：path = loadReport path，digest/schema 与声明一致。
    const declared = dependencyManifest.ontologies.map((item) => ({
      assetId: item.assetId,
      version: item.version,
      compiledDigest: item.compiledDigest,
    }));
    const index = buildOntologyAgentIndex(ontologyRoot, { declared });
    assert.equal(index.length, 1);
    assert.equal(index[0].path, loaded.path);
    assert.equal(index[0].digest, ontology.compiledDigest);
    assert.equal(index[0].schemaVersion, 'eaagp.ontology/v1');
    const blocks = promptContent({ prompt: '对工单 WO-MOCK-KITTED-001 执行齐套检查' }, [], { ontologies: index });
    const payload = JSON.parse(blocks[0].text.slice(blocks[0].text.lastIndexOf('\n') + 1));
    assert.equal(payload.authorization, 'none: ontology injection is not a grant');
    assert.equal(payload.ontologies[0].path, loaded.path);

    // 4) “Agent 读取”：只按 prompt 的 path 读文件，digest 自证后交给 Skill。
    const bytes = readFileSync(payload.ontologies[0].path);
    assert.equal(digestOfBytes(bytes), ontology.compiledDigest);
    const ontologyFromDisk = JSON.parse(bytes.toString('utf8'));
    assert.deepEqual(ontologyFromDisk, ontology.compiled);

    const { adapter, dataSource } = setup();
    const result = await runErpKittingSkill(
      { adapter, ontology: ontologyFromDisk, ontologyCompiledDigest: digestOfBytes(bytes) },
      { workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED, actor: ACTOR, approvalId: 'appr-p04-1' },
    );
    assert.equal(result.kitted, true);
    assert.equal(result.statusChanged, true);
    assert.equal(result.fromStatus, '2');
    assert.equal(result.toStatus, '4');
    assert.equal(result.ontology.compiledDigest, ontology.compiledDigest);
    assert.equal(dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '4');

    console.log('P0-7-ERP-INTEGRATION-EVIDENCE', JSON.stringify({
      ontologyAssetId: 'ontology.erp-kitting',
      ontologyVersion: '0.2.0',
      compiledDigest: ontology.compiledDigest,
      compiledSize: ontologyBytes.length,
      patchRow: pkg.patch.at(-1),
      promptIndexVersion: payload.indexVersion,
      agentReadPath: payload.ontologies[0].path,
      agentReadDigest: digestOfBytes(bytes),
      digestsAgree: digestOfBytes(bytes) === ontology.compiledDigest,
      skillResult: {
        workOrderNo: result.workOrderNo,
        kitted: result.kitted,
        shortages: result.shortages,
        statusChanged: result.statusChanged,
        fromStatus: result.fromStatus,
        toStatus: result.toStatus,
      },
      adapterMode: result.adapterMode,
      toolCalls: result.toolCalls,
    }, null, 2));
  } finally {
    rmSync(artifactRoot, { recursive: true, force: true });
  }
});

test('Skill 齐套输出：JSON 六字段 + 状态 2→4；重复执行不再写', async () => {
  const ontology = compileErpKittingOntology();
  const { adapter, dataSource } = setup();
  const first = await runErpKittingSkill({ adapter, ontology: ontology.compiled, ontologyCompiledDigest: ontology.compiledDigest }, {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED, actor: ACTOR, approvalId: 'appr-1',
  });
  for (const key of ['workOrderNo', 'kitted', 'shortages', 'statusChanged', 'fromStatus', 'toStatus']) {
    assert.equal(Object.hasOwn(first, key), true, `skill output must include ${key}`);
  }
  assert.deepEqual(first.shortages, []);
  assert.equal(first.statusChanged, true);
  assert.equal(first.adapterMode, 'mock');
  assert.equal(first.ontology.schemaVersion, 'eaagp.ontology/v1');
  assert.deepEqual(first.toolCalls, [
    'erp.query_work_order',
    'erp.query_work_order_materials',
    'erp.query_inventory_availability',
    'erp.query_inventory_availability',
    'eaagp.check_kitting',
    'erp.update_work_order_status',
  ]);
  assert.equal(dataSource.writes, 1);

  const second = await runErpKittingSkill({ adapter, ontology: ontology.compiled, ontologyCompiledDigest: ontology.compiledDigest }, {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED, actor: ACTOR, approvalId: 'appr-1',
  });
  assert.equal(second.kitted, true);
  assert.equal(second.statusChanged, false);
  assert.equal(second.fromStatus, '4');
  assert.equal(second.toStatus, '4');
  assert.equal(second.notice, 'ALREADY_AT_TARGET_STATUS');
  assert.equal(dataSource.writes, 1, 're-running the skill must not write ERP again');
});

test('Skill 缺料：输出缺料 JSON、不改状态、不调用写工具', async () => {
  const ontology = compileErpKittingOntology();
  const { adapter, dataSource } = setup();
  const result = await runErpKittingSkill({ adapter, ontology: ontology.compiled }, {
    workOrderNo: ERP_MOCK_FIXTURE_IDS.SHORTAGE, actor: ACTOR, approvalId: 'appr-1',
  });
  assert.deepEqual(
    { workOrderNo: result.workOrderNo, kitted: result.kitted, shortages: result.shortages, statusChanged: result.statusChanged, fromStatus: result.fromStatus, toStatus: result.toStatus },
    {
      workOrderNo: ERP_MOCK_FIXTURE_IDS.SHORTAGE,
      kitted: false,
      shortages: [{ materialCode: 'M-2001', requiredQty: 40, availableQty: 10, shortQty: 30 }],
      statusChanged: false,
      fromStatus: '1',
      toStatus: '1',
    },
  );
  assert.equal(result.notice, 'SHORTAGE_NO_STATUS_CHANGE');
  assert.equal(result.toolCalls.includes('erp.update_work_order_status'), false);
  assert.equal(dataSource.writes, 0);
  assert.equal(dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.SHORTAGE), '1');
});

test('Skill 负向：5+ 状态 / 未产生备料档 / 审批缺失 / 无写权限 → 明确错误且不改状态', async () => {
  const ontology = compileErpKittingOntology();

  const invalid = setup();
  await assert.rejects(
    runErpKittingSkill({ adapter: invalid.adapter, ontology: ontology.compiled }, {
      workOrderNo: ERP_MOCK_FIXTURE_IDS.INVALID_STATUS, actor: ACTOR, approvalId: 'appr-1',
    }),
    (error) => error.code === ERP_ERROR_CODES.WORK_ORDER_STATUS_NOT_CHECKABLE,
  );
  assert.equal(invalid.dataSource.writes, 0);
  assert.equal(invalid.dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.INVALID_STATUS), '5');

  const noMaterials = setup();
  await assert.rejects(
    runErpKittingSkill({ adapter: noMaterials.adapter, ontology: ontology.compiled }, {
      workOrderNo: ERP_MOCK_FIXTURE_IDS.NO_MATERIAL_LIST, actor: ACTOR, approvalId: 'appr-1',
    }),
    (error) => error.code === ERP_ERROR_CODES.MATERIAL_LIST_NOT_GENERATED,
  );
  assert.equal(noMaterials.dataSource.writes, 0);

  const approval = setup({ requireWriteApproval: true });
  await assert.rejects(
    runErpKittingSkill({ adapter: approval.adapter, ontology: ontology.compiled }, {
      workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED, actor: ACTOR,
    }),
    (error) => error.code === ERP_ERROR_CODES.WRITE_APPROVAL_REQUIRED,
  );
  assert.equal(approval.dataSource.writes, 0);
  assert.equal(approval.dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '2');

  const unauthorized = setup({ authorizer: createDenyAuthorizer() });
  await assert.rejects(
    runErpKittingSkill({ adapter: unauthorized.adapter, ontology: ontology.compiled }, {
      workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED, actor: ACTOR, approvalId: 'appr-1',
    }),
    (error) => error.code === ERP_ERROR_CODES.WRITE_DENIED,
  );
  assert.equal(unauthorized.dataSource.writes, 0);
  assert.equal(unauthorized.dataSource.statusOf(ERP_MOCK_FIXTURE_IDS.KITTED), '2');
});

test('Skill fail-closed：Ontology 语义不匹配（toolRef 缺失）→ 拒绝执行且不调用任何工具', async () => {
  const ontology = compileErpKittingOntology();
  const tampered = {
    ...ontology.compiled,
    toolRefs: ontology.compiled.toolRefs.filter((ref) => ref !== 'eaagp.check_kitting'),
  };
  const { adapter, dataSource } = setup();
  await assert.rejects(
    runErpKittingSkill({ adapter, ontology: tampered }, {
      workOrderNo: ERP_MOCK_FIXTURE_IDS.KITTED, actor: ACTOR, approvalId: 'appr-1',
    }),
    (error) => error.code === ERP_ERROR_CODES.ONTOLOGY_MISMATCH,
  );
  assert.equal(Object.values(dataSource.calls).reduce((sum, count) => sum + count, 0), 0);
  assert.equal(dataSource.writes, 0);
});

test('Skill 输入非法：空工单号拒绝；审计链仍自校验（仅错误路径）', async () => {
  const ontology = compileErpKittingOntology();
  const { adapter } = setup();
  await assert.rejects(
    runErpKittingSkill({ adapter, ontology: ontology.compiled }, { workOrderNo: '   ', actor: ACTOR }),
    (error) => error.code === ERP_ERROR_CODES.INVALID_ARGUMENT,
  );
  assert.equal(adapter.auditView().verified.valid, true);
});
