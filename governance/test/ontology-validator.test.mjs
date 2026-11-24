// EAAGP-PHASE2-P0 / P0-3：Ontology 分层 Validator 负向用例（N-01~N-13 + 边界）。
// 覆盖：
//   - P0-3 场景输入 §3.2 的 13 条负向：每条断言稳定错误码 + JSON Pointer path + 失败层；
//   - L0 语法 / L1 Schema / 重复 id / 主键 / reference / toolRef 白名单 /
//     Rule 操作符与类型 / 跨租户快照 / 环检测。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { compileOntology } from '../src/ontology-compiler.ts';
import { parseOntologyYaml } from '../src/ontology-yaml.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
// C5-1 测试可复现性：夹具以 LF 版本化（.gitattributes），这里再归一化一次作为防御。
// 本文件用含 "\n" 的字符串做变异匹配；CRLF 检出（core.autocrlf=true）下若不归一化，
// 模块级 `mutation did not apply` 断言会直接失败（QA P0 F-04a）。
const readFixture = (relativePath) => readFileSync(join(HERE, relativePath), 'utf8').replace(/\r\n?/g, '\n');
const BASE = readFixture('fixtures/ontology/p0-7-kitting.positive.yaml');

function mutate(source, search, replacement) {
  const next = source.replace(search, replacement);
  assert.notEqual(next, source, `mutation did not apply: ${search}`);
  return next;
}

function expectDiagnostic(result, code, path, stage) {
  const matches = result.report.diagnostics.filter((item) => item.code === code);
  assert.ok(matches.length > 0, `expected ${code}, got ${JSON.stringify(result.report.diagnostics.map((item) => `${item.code}@${item.path}`))}`);
  assert.ok(matches.some((item) => item.path === path), `expected ${code} at ${path}, got ${JSON.stringify(matches.map((item) => item.path))}`);
  if (stage) assert.ok(matches.some((item) => item.stage === stage), `expected stage ${stage} for ${code}`);
  assert.equal(result.report.readyForBuild, false);
}

const CASES = [
  {
    id: 'N-01',
    title: 'toolRef 格式非法 → L2 ONT_TOOL_REF_INVALID /actions/0/toolRef',
    source: mutate(BASE, '    toolRef: erp.query_work_order\n    input: { workOrderNo: string }', '    toolRef: erp-unknown\n    input: { workOrderNo: string }'),
    code: 'ONT_TOOL_REF_INVALID', path: '/actions/0/toolRef', stage: 'SEMANTIC', layer: 'semantic',
  },
  {
    id: 'N-02',
    title: '格式合法但无 Tool 依赖 → L3 ONT_TOOL_REF_UNBOUND',
    source: mutate(BASE, '    toolRef: erp.query_work_order\n    input: { workOrderNo: string }', '    toolRef: erp.unknown_tool\n    input: { workOrderNo: string }'),
    code: 'ONT_TOOL_REF_UNBOUND', path: '/actions/0/toolRef', stage: 'DEPENDENCY', layer: 'dependency',
  },
  {
    id: 'N-03',
    title: 'Rule 引用不存在属性 → L2 ONT_PROPERTY_REF_UNRESOLVED /rules/0/expression/left',
    source: mutate(BASE, 'left: WorkOrderMaterial.availableQty', 'left: WorkOrderMaterial.availableQtyX'),
    code: 'ONT_PROPERTY_REF_UNRESOLVED', path: '/rules/0/expression/left', stage: 'SEMANTIC', layer: 'semantic',
  },
  {
    id: 'N-04',
    title: 'Rule 使用 sum(shortQty) 聚合 → L2 ONT_RULE_OPERATOR_UNSUPPORTED（M1-A 不准聚合）',
    source: mutate(BASE, 'left: WorkOrderMaterial.shortQty', 'left: "sum(WorkOrderMaterial.shortQty)"'),
    code: 'ONT_RULE_OPERATOR_UNSUPPORTED', path: '/rules/1/expression/left', stage: 'SEMANTIC', layer: 'semantic',
  },
  {
    id: 'N-05',
    title: 'Relation from 不存在 → L2 ONT_RELATION_ENDPOINT_UNRESOLVED /relations/0/from',
    source: mutate(BASE, 'from: WorkOrder, to: WorkOrderMaterial', 'from: WorkOrderX, to: WorkOrderMaterial'),
    code: 'ONT_RELATION_ENDPOINT_UNRESOLVED', path: '/relations/0/from', stage: 'SEMANTIC', layer: 'semantic',
  },
  {
    id: 'N-06',
    title: 'Relation to 不存在 → L2 ONT_RELATION_ENDPOINT_UNRESOLVED /relations/2/to',
    source: mutate(BASE, 'from: WorkOrderMaterial, to: Material', 'from: WorkOrderMaterial, to: MaterialX'),
    code: 'ONT_RELATION_ENDPOINT_UNRESOLVED', path: '/relations/2/to', stage: 'SEMANTIC', layer: 'semantic',
  },
  {
    id: 'N-07',
    title: '重复 Object id → L2 ONT_DUPLICATE_OBJECT_ID /objects/5/id',
    source: mutate(BASE, '\nrelations:\n', `
  - id: WorkOrder
    name: 重复工单
    primaryKey: workOrderNo
    properties:
      - { name: workOrderNo, type: string, required: true }
relations:
`),
    code: 'ONT_DUPLICATE_OBJECT_ID', path: '/objects/5/id', stage: 'SEMANTIC', layer: 'semantic',
  },
  {
    id: 'N-08',
    title: 'enum 值非法（数字 99）→ L2 ONT_ENUM_VALUE_INVALID /objects/0/properties/1/values/8',
    source: mutate(BASE, '"8"]', '"8", 99]'),
    code: 'ONT_ENUM_VALUE_INVALID', path: '/objects/0/properties/1/values/8', stage: 'SEMANTIC', layer: 'semantic',
  },
  {
    id: 'N-09',
    title: 'Action.target 不存在 → L2 ONT_ACTION_TARGET_UNRESOLVED /actions/0/target',
    source: mutate(BASE, '    target: WorkOrder\n    toolRef: erp.query_work_order', '    target: WorkOrderX\n    toolRef: erp.query_work_order'),
    code: 'ONT_ACTION_TARGET_UNRESOLVED', path: '/actions/0/target', stage: 'SEMANTIC', layer: 'semantic',
  },
  {
    id: 'N-10',
    title: '跨租户依赖 → L3 ONT_CROSS_TENANT_DEPENDENCY /dependencies/tenantId',
    source: mutate(BASE, '  tenantId: tenant-a\n  tools:', '  tenantId: tenant-b\n  tools:'),
    code: 'ONT_CROSS_TENANT_DEPENDENCY', path: '/dependencies/tenantId', stage: 'DEPENDENCY', layer: 'dependency',
  },
  {
    id: 'N-11',
    title: 'Tool 依赖 versionId 非精确（latest）→ L3 ONT_EXACT_DEPENDENCY_REQUIRED',
    source: mutate(BASE, 'versionId: assetv_erp_query_work_order_20261124', 'versionId: latest'),
    code: 'ONT_EXACT_DEPENDENCY_REQUIRED', path: '/dependencies/tools/0/versionId', stage: 'DEPENDENCY', layer: 'dependency',
  },
  {
    id: 'N-12',
    title: 'Ontology 导入环 → L3 ONT_DEPENDENCY_CYCLE',
    source: mutate(BASE, '\nobjects:\n', `
  ontologies:
    - { assetId: ontology.other, versionId: assetv_other_20261124, tenantId: tenant-a, imports: [ontology.base] }
    - { assetId: ontology.base, versionId: assetv_base_20261124, tenantId: tenant-a, imports: [ontology.other] }
objects:
`),
    code: 'ONT_DEPENDENCY_CYCLE', path: '/dependencies/ontologies/1/imports', stage: 'DEPENDENCY', layer: 'dependency',
  },
  {
    id: 'N-13',
    title: '写 Action 未绑定写 Tool 依赖 → L3 ONT_TOOL_REF_UNBOUND /actions/4/toolRef',
    source: mutate(BASE, '    - { toolRef: erp.update_work_order_status, assetId: tool.erp.update_work_order_status, versionId: assetv_erp_update_work_order_status_20261124, tenantId: tenant-a }\n', ''),
    code: 'ONT_TOOL_REF_UNBOUND', path: '/actions/4/toolRef', stage: 'DEPENDENCY', layer: 'dependency',
  },
];

for (const item of CASES) {
  test(`${item.id} ${item.title}`, () => {
    const result = compileOntology({ source: item.source }, { tenantId: 'tenant-a' });
    expectDiagnostic(result, item.code, item.path, item.stage);
    const stages = new Set(result.report.diagnostics.map((diagnostic) => diagnostic.stage));
    assert.ok(stages.has(item.stage));
    // L1/L2 失败时 compiled 不应产出；L3 失败时 compiled 可存在但不得 ready。
    if (item.layer === 'schema' || item.layer === 'semantic') assert.equal(result.compiled, null);
    if (item.layer === 'dependency') assert.equal(result.report.valid, false);
  });
}

test('L0 YAML 语法错误：ONT_YAML_INVALID（stage=SCHEMA + line/column），不产出 compiled', () => {
  const result = compileOntology({ source: 'apiVersion: eaagp.io/v1\nobjects: [unclosed\n' }, { tenantId: 'tenant-a' });
  const error = result.report.diagnostics.find((item) => item.code === 'ONT_YAML_INVALID');
  assert.ok(error, JSON.stringify(result.report.diagnostics));
  assert.equal(error.stage, 'SCHEMA');
  assert.equal(result.report.layers.schema, 'FAIL');
  assert.equal(result.compiled, null);
  assert.ok(Number.isInteger(error.line) && error.line >= 1);
  assert.ok(Number.isInteger(error.column) && error.column >= 1);
});

test('L0 不支持的 YAML 构造（锚点）→ ONT_YAML_UNSUPPORTED', () => {
  const result = compileOntology({ source: 'apiVersion: eaagp.io/v1\nmetadata: &m\n  name: x\n' }, { tenantId: 'tenant-a' });
  assert.ok(result.report.diagnostics.some((item) => item.code === 'ONT_YAML_UNSUPPORTED'));
  assert.equal(result.report.layers.schema, 'FAIL');
});

test('L1 Schema：缺必填字段 → ONT_SCHEMA_INVALID + 精确 path', () => {
  const source = mutate(BASE, 'kind: Ontology\n', '');
  const result = compileOntology({ source }, { tenantId: 'tenant-a' });
  assert.ok(result.report.diagnostics.some((item) => item.code === 'ONT_SCHEMA_INVALID' && item.path === '/kind'));
  assert.equal(result.report.layers.schema, 'FAIL');
  assert.equal(result.report.layers.semantic, 'SKIPPED');
});

test('重复 relation/action/rule/property id 的诊断码与 path', () => {
  const cases = [
    {
      source: mutate(BASE, '\n  - { id: material_belongs_to_wo,', '\n  - { id: wo_has_materials, from: WorkOrder, to: WorkOrderMaterial, type: has_many, cardinality: one_to_many }\n  - { id: material_belongs_to_wo,'),
      code: 'ONT_DUPLICATE_RELATION_ID', path: '/relations/1/id',
    },
    {
      source: mutate(BASE, '  - id: query_work_order_materials\n', '  - id: query_work_order\n'),
      code: 'ONT_DUPLICATE_ACTION_ID', path: '/actions/1/id',
    },
    {
      source: mutate(BASE, '  - id: no_shortage\n', '  - id: kitting_full\n'),
      code: 'ONT_DUPLICATE_RULE_ID', path: '/rules/1/id',
    },
    {
      source: mutate(BASE, '      - { name: issuedQty,', '      - { name: requiredQty,'),
      code: 'ONT_DUPLICATE_PROPERTY', path: '/objects/1/properties/3/name',
    },
  ];
  for (const item of cases) {
    const result = compileOntology({ source: item.source }, { tenantId: 'tenant-a' });
    expectDiagnostic(result, item.code, item.path, 'SEMANTIC');
  }
});

test('PrimaryKey：未声明属性 / 未 required → ONT_PRIMARY_KEY_INVALID', () => {
  const missing = mutate(BASE, '    primaryKey: workOrderNo\n    properties:\n      - { name: workOrderNo, type: string, required: true, description: 工单号（sfb01） }', '    primaryKey: missingKey\n    properties:\n      - { name: workOrderNo, type: string, required: true, description: 工单号（sfb01） }');
  const result = compileOntology({ source: missing }, { tenantId: 'tenant-a' });
  expectDiagnostic(result, 'ONT_PRIMARY_KEY_INVALID', '/objects/0/primaryKey', 'SEMANTIC');

  const optional = mutate(BASE, '      - { name: warehouseCode, type: string, required: true, description: 仓库编码（img02 去重） }', '      - { name: warehouseCode, type: string, description: 仓库编码（img02 去重） }');
  const optionalResult = compileOntology({ source: optional }, { tenantId: 'tenant-a' });
  expectDiagnostic(optionalResult, 'ONT_PRIMARY_KEY_INVALID', '/objects/4/primaryKey', 'SEMANTIC');
});

test('Compound primaryKey 支持：workOrderNo+materialCode 通过语义校验', () => {
  const source = mutate(
    BASE,
    '  - id: WorkOrderMaterial\n    name: 工单备料\n    primaryKey: workOrderNo\n',
    '  - id: WorkOrderMaterial\n    name: 工单备料\n    primaryKey: [workOrderNo, materialCode]\n',
  );
  const result = compileOntology({ source }, { tenantId: 'tenant-a' });
  assert.deepEqual(result.report.layers, { schema: 'PASS', semantic: 'PASS', dependency: 'PASS', ready: 'PASS' });
  assert.deepEqual(result.compiled.objects.find((object) => object.id === 'WorkOrderMaterial').primaryKey, ['workOrderNo', 'materialCode']);
});

test('Reference 属性指向不存在对象 → ONT_REFERENCE_UNRESOLVED', () => {
  const source = mutate(BASE, '      - { name: warehouse, type: string, required: true, description: 仓库（img02） }', '      - { name: warehouse, type: reference, reference: WarehouseX, required: true, description: 仓库（img02） }');
  const result = compileOntology({ source }, { tenantId: 'tenant-a' });
  expectDiagnostic(result, 'ONT_REFERENCE_UNRESOLVED', '/objects/3/properties/1/reference', 'SEMANTIC');
});

test('ToolRef 白名单：已绑定但不在 M1 白名单 → ONT_TOOL_REF_NOT_ALLOWED', () => {
  const source = mutate(BASE, 'toolRef: erp.query_work_order\n', 'toolRef: erp.custom_tool\n');
  const withDependency = mutate(source, 'toolRef: erp.query_work_order, assetId', 'toolRef: erp.custom_tool, assetId');
  const result = compileOntology({ source: withDependency }, { tenantId: 'tenant-a' });
  expectDiagnostic(result, 'ONT_TOOL_REF_NOT_ALLOWED', '/actions/0/toolRef', 'DEPENDENCY');
});

test('Rule 表达式：未知操作符 / 类型不匹配 / 未知键 / 空操作数均稳定报码', () => {
  const unknownOperator = mutate(BASE, 'expression: { op: eq, left: WorkOrderMaterial.shortQty, right: 0 }', 'expression: { op: xor, left: WorkOrderMaterial.shortQty, right: 0 }');
  expectDiagnostic(compileOntology({ source: unknownOperator }, { tenantId: 'tenant-a' }), 'ONT_RULE_OPERATOR_UNSUPPORTED', '/rules/1/expression/op', 'SEMANTIC');

  const typeMismatch = mutate(BASE, 'right: WorkOrderMaterial.requiredQty', 'right: "not-a-number"');
  expectDiagnostic(compileOntology({ source: typeMismatch }, { tenantId: 'tenant-a' }), 'ONT_RULE_TYPE_MISMATCH', '/rules/0/expression/right', 'SEMANTIC');

  const unknownKey = mutate(BASE, 'expression: { op: eq, left: WorkOrderMaterial.shortQty, right: 0 }', 'expression: { op: eq, left: WorkOrderMaterial.shortQty, right: 0, scope: all }');
  expectDiagnostic(compileOntology({ source: unknownKey }, { tenantId: 'tenant-a' }), 'ONT_RULE_EXPRESSION_INVALID', '/rules/1/expression/scope', 'SEMANTIC');

  const emptyOperands = mutate(BASE, 'expression: { op: eq, left: WorkOrderMaterial.shortQty, right: 0 }', 'expression: { op: and, operands: [] }');
  expectDiagnostic(compileOntology({ source: emptyOperands }, { tenantId: 'tenant-a' }), 'ONT_RULE_EXPRESSION_INVALID', '/rules/1/expression/operands', 'SEMANTIC');
});

test('依赖快照跨租户：ONT_CROSS_TENANT_DEPENDENCY（snapshot，不写源 YAML）', () => {
  const result = compileOntology({ source: BASE }, {
    tenantId: 'tenant-a',
    dependencySnapshot: { tenantId: 'tenant-b', tools: [], ontologies: [] },
  });
  expectDiagnostic(result, 'ONT_CROSS_TENANT_DEPENDENCY', '/dependenciesSnapshot/tenantId', 'DEPENDENCY');
});

test('环检测：自导入根 Ontology → ONT_DEPENDENCY_CYCLE', () => {
  const source = mutate(BASE, '\nobjects:\n', `
  ontologies:
    - { assetId: ontology.erp-kitting, versionId: assetv_self_20261124, tenantId: tenant-a, imports: [] }
objects:
`);
  const result = compileOntology({ source }, { tenantId: 'tenant-a', assetId: 'ontology.erp-kitting' });
  expectDiagnostic(result, 'ONT_DEPENDENCY_CYCLE', '/dependencies/ontologies', 'DEPENDENCY');
});

test('L2 失败时 L3/L4 SKIPPED；L3 失败时 L4 SKIPPED（分层语义）', () => {
  const semanticFail = compileOntology({ source: mutate(BASE, 'left: WorkOrderMaterial.availableQty', 'left: WorkOrderMaterial.availableQtyX') }, { tenantId: 'tenant-a' });
  assert.deepEqual(semanticFail.report.layers, { schema: 'PASS', semantic: 'FAIL', dependency: 'SKIPPED', ready: 'SKIPPED' });
  const dependencyFail = compileOntology({ source: mutate(BASE, 'versionId: assetv_erp_query_work_order_20261124', 'versionId: latest') }, { tenantId: 'tenant-a' });
  assert.deepEqual(dependencyFail.report.layers, { schema: 'PASS', semantic: 'PASS', dependency: 'FAIL', ready: 'SKIPPED' });
  assert.ok(dependencyFail.compiled, 'L1/L2 pass still yields compiled JSON for diagnostics (never ready)');
});

test('diagnostics 形状稳定：code/path/message/severity/stage 均为结构化字段', () => {
  const result = compileOntology({ source: mutate(BASE, 'left: WorkOrderMaterial.availableQty', 'left: WorkOrderMaterial.availableQtyX') }, { tenantId: 'tenant-a' });
  for (const item of result.report.diagnostics) {
    assert.equal(typeof item.code, 'string');
    assert.equal(typeof item.path, 'string');
    assert.equal(typeof item.message, 'string');
    assert.ok(['ERROR', 'WARNING'].includes(item.severity));
    assert.ok(['SCHEMA', 'SEMANTIC', 'DEPENDENCY', 'BUILD'].includes(item.stage));
  }
});

test('source 超过上限 → ONT_SOURCE_TOO_LARGE（SCHEMA 层失败）', () => {
  const result = compileOntology({ source: BASE }, { tenantId: 'tenant-a', sourceBytesLimit: 10 });
  assert.ok(result.report.diagnostics.some((item) => item.code === 'ONT_SOURCE_TOO_LARGE'));
  assert.equal(result.report.layers.schema, 'FAIL');
});
