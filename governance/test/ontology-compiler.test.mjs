// EAAGP-PHASE2-P0 / P0-3：Ontology Compiler 正向/确定性/双 digest 验证（纯函数，无 DB）。
// 覆盖：
//   1) P-01 正向四层 PASS（5 Object/5 Relation/5 Action/2 Rule；Tool 依赖准确绑定）；
//   2) P-02 精确 versionId → L3 PASS + closure 含 5 个 Tool AssetVersion；
//   3) P-03 重复编译/重排输入 → 同 compiled JSON/digest；sourceDigest 记录原始字节；
//   4) P-04 改 metadata.version → 双 digest 必变；
//   5) P-05 可选属性未使用仍 PASS；
//   6) 双 digest 分离：content_digest=compiledDigest、compilerVersion 不进 compiledDigest；
//   7) M1-A 派生属性可声明/可校验（Rule 只做逐行比较，不启用聚合）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { compileOntology } from '../src/ontology-compiler.ts';
import { canonicalJson } from '../src/compiler.ts';
import { parseOntologyYaml } from '../src/ontology-yaml.ts';
import {
  ONTOLOGY_JSON_SCHEMA,
  ONTOLOGY_SCHEMA_ANNOTATION_KEYWORDS,
  ONTOLOGY_SCHEMA_KEYWORDS,
  collectOntologySchemaKeywords,
} from '../src/ontology-schema.ts';
import { ONTOLOGY_ERROR_CODE_VALUES } from '../src/ontology-diagnostics.ts';
import { TARGET_ERROR_CODES } from '../src/error-codes.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(HERE, 'fixtures/ontology/p0-7-kitting.positive.yaml');
// C5-1 测试可复现性：夹具以 LF 版本化（.gitattributes）；这里归一化换行，保证 CRLF 检出下
// sourceDigest 仍等于契约 §6 的固定向量（sha256:0236aea8…），不随本机 core.autocrlf 漂移。
const SOURCE = readFileSync(FIXTURE, 'utf8').replace(/\r\n?/g, '\n');

const sha256 = (payload) => 'sha256:' + createHash('sha256').update(payload).digest('hex');

function codes(report) {
  return report.diagnostics.filter((item) => item.severity === 'ERROR').map((item) => item.code);
}

test('P-01 正向 fixture：L1/L2/L3/L4 四层 PASS，计数与 toolRef/闭包稳定', () => {
  const result = compileOntology({ source: SOURCE }, { tenantId: 'tenant-a' });
  const { report } = result;
  assert.deepEqual(report.layers, { schema: 'PASS', semantic: 'PASS', dependency: 'PASS', ready: 'PASS' });
  assert.equal(report.valid, true);
  assert.equal(report.readyForBuild, true);
  assert.deepEqual(report.diagnostics, []);
  assert.deepEqual(report.counts, { objects: 5, properties: 27, relations: 5, actions: 5, rules: 2 });
  assert.equal(report.schemaVersion, 'eaagp.ontology/v1');
  assert.equal(report.compilerVersion, 'ontology-compiler/0.1.0');
  assert.match(report.sourceDigest, /^sha256:[0-9a-f]{64}$/);
  assert.match(report.compiledDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(report.contentDigest, report.compiledDigest);
  assert.deepEqual(report.toolRefs, [
    'eaagp.check_kitting',
    'erp.query_inventory_availability',
    'erp.query_work_order',
    'erp.query_work_order_materials',
    'erp.update_work_order_status',
  ]);
  assert.equal(report.dependencyClosure.toolVersionIds.length, 5);
  assert.ok(result.compiled, 'ready ontology must produce compiled JSON');
  assert.deepEqual(result.compiled.objects.map((object) => object.id), ['Inventory', 'Material', 'Warehouse', 'WorkOrder', 'WorkOrderMaterial']);
  assert.deepEqual(result.compiled.actions.map((action) => action.id), [
    'check_kitting', 'query_inventory_availability', 'query_work_order', 'query_work_order_materials', 'release_work_order',
  ]);
  assert.deepEqual(result.compiled.rules.map((rule) => rule.id), ['kitting_full', 'no_shortage']);
});

test('P-02 精确 versionId：closure 含 5 个 Tool AssetVersion（无 latest/stable）', () => {
  const result = compileOntology({ source: SOURCE }, { tenantId: 'tenant-a' });
  assert.equal(result.report.layers.dependency, 'PASS');
  assert.deepEqual(result.report.dependencyClosure.toolVersionIds, [
    'assetv_eaagp_check_kitting_20261124',
    'assetv_erp_query_inventory_availability_20261124',
    'assetv_erp_query_work_order_20261124',
    'assetv_erp_query_work_order_materials_20261124',
    'assetv_erp_update_work_order_status_20261124',
  ]);
  assert.deepEqual(result.report.dependencyClosure.ontologyVersionIds, []);
});

test('P-03 重复编译：source/compiled digest 稳定、compiled JSON 逐字节稳定', () => {
  const first = compileOntology({ source: SOURCE }, { tenantId: 'tenant-a' });
  const second = compileOntology({ source: SOURCE }, { tenantId: 'tenant-a' });
  assert.equal(first.report.sourceDigest, second.report.sourceDigest);
  assert.equal(first.report.compiledDigest, second.report.compiledDigest);
  assert.equal(first.compiledJson, second.compiledJson);
  assert.deepEqual(first.compiled, second.compiled);
  assert.deepEqual(first.report.layers, second.report.layers);
});

test('P-03b Normalizer 确定性：重排 objects/relations/actions/rules 仍得同一 compiledDigest', () => {
  const document = parseOntologyYaml(SOURCE);
  const reordered = {
    ...document,
    objects: [...document.objects].reverse(),
    relations: [...document.relations].reverse(),
    actions: [...document.actions].reverse(),
    rules: [...document.rules].reverse(),
  };
  const original = compileOntology({ source: SOURCE }, { tenantId: 'tenant-a' });
  const shuffled = compileOntology({ document: reordered }, { tenantId: 'tenant-a', assetId: 'ontology.erp-kitting' });
  assert.equal(shuffled.report.layers.ready, 'PASS');
  assert.equal(shuffled.report.compiledDigest, original.report.compiledDigest);
  assert.equal(shuffled.report.sourceDigest, null, 'document input has no raw YAML source');
});

test('P-04 仅改 metadata.version：sourceDigest 与 compiledDigest 均变化', () => {
  const base = compileOntology({ source: SOURCE }, { tenantId: 'tenant-a' });
  const changedSource = SOURCE.replace('version: 0.1.0', 'version: 0.1.1');
  assert.notEqual(changedSource, SOURCE);
  const changed = compileOntology({ source: changedSource }, { tenantId: 'tenant-a' });
  assert.equal(changed.report.layers.ready, 'PASS');
  assert.notEqual(changed.report.sourceDigest, base.report.sourceDigest);
  assert.notEqual(changed.report.compiledDigest, base.report.compiledDigest);
  assert.equal(changed.compiled.metadata.version, '0.1.1');
});

test('P-05 可选属性未使用仍 PASS（WorkOrder.sourceOrderNo 非 Rule 引用）', () => {
  const result = compileOntology({ source: SOURCE }, { tenantId: 'tenant-a' });
  assert.equal(result.report.readyForBuild, true);
  const workOrder = result.compiled.objects.find((object) => object.id === 'WorkOrder');
  const property = workOrder.properties.find((item) => item.name === 'sourceOrderNo');
  assert.equal(property.required, false);
  assert.ok(!result.compiled.rules.some((rule) => JSON.stringify(rule.expression).includes('sourceOrderNo')));
});

test('双 digest 分离：sourceDigest=YAML 字节；compiledDigest=canonical compiled JSON；content=compiled', () => {
  const result = compileOntology({ source: SOURCE }, { tenantId: 'tenant-a' });
  const rawBytes = Buffer.from(SOURCE, 'utf8');
  assert.equal(result.report.sourceDigest, sha256(rawBytes));
  assert.equal(result.report.compiledDigest, sha256(Buffer.from(canonicalJson(result.compiled), 'utf8')));
  assert.equal(result.report.contentDigest, result.report.compiledDigest);
  assert.equal(result.compiledJson, canonicalJson(result.compiled));

  // compilerVersion 记录在报告/descriptor，不进入 compiled JSON/digest（架构 §5.4 确定性规则）。
  assert.equal(Object.prototype.hasOwnProperty.call(result.compiled, 'compilerVersion'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(result.compiled, 'sourceDigest'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(result.compiled, 'compiledDigest'), false);
  const upgraded = compileOntology({ source: SOURCE }, { tenantId: 'tenant-a', compilerVersion: 'ontology-compiler/9.9.9' });
  assert.equal(upgraded.report.compilerVersion, 'ontology-compiler/9.9.9');
  assert.equal(upgraded.report.compiledDigest, result.report.compiledDigest);
  assert.equal(upgraded.report.sourceDigest, result.report.sourceDigest);
});

test('M1-A 派生属性：availableQty/shortQty 可声明并由 check_kitting 标注；Rule 逐行比较 PASS', () => {
  const result = compileOntology({ source: SOURCE }, { tenantId: 'tenant-a' });
  assert.equal(result.report.readyForBuild, true);
  const material = result.compiled.objects.find((object) => object.id === 'WorkOrderMaterial');
  for (const name of ['availableQty', 'shortQty']) {
    const property = material.properties.find((item) => item.name === name);
    assert.equal(property.derived, true);
    assert.equal(property.derivedBy, 'eaagp.check_kitting');
    assert.equal(property.required, false);
  }
  const rules = result.compiled.rules;
  assert.deepEqual(rules[0].expression, {
    op: 'gte', left: 'WorkOrderMaterial.availableQty', right: 'WorkOrderMaterial.requiredQty',
  });
  assert.deepEqual(rules[1].expression, { op: 'eq', left: 'WorkOrderMaterial.shortQty', right: 0 });
  assert.ok(!codes(result.report).includes('ONT_RULE_OPERATOR_UNSUPPORTED'));
});

test('M1-A 负向：派生属性缺 derivedBy / derivedBy 非 Action.toolRef 均 fail-closed', () => {
  const missing = SOURCE.replace('derived: true, derivedBy: eaagp.check_kitting, description: 派生：可用量', 'derived: true, description: 派生：可用量');
  const missingResult = compileOntology({ source: missing }, { tenantId: 'tenant-a' });
  assert.ok(codes(missingResult.report).includes('ONT_DERIVED_PROPERTY_INVALID'));
  assert.ok(missingResult.report.diagnostics.some((item) => item.path === '/objects/1/properties/6/derivedBy'));

  const unknown = SOURCE.replace('derivedBy: eaagp.check_kitting, description: 派生：可用量', 'derivedBy: eaagp.other_calc, description: 派生：可用量');
  const unknownResult = compileOntology({ source: unknown }, { tenantId: 'tenant-a' });
  assert.ok(codes(unknownResult.report).includes('ONT_DERIVED_PROPERTY_INVALID'));
  assert.ok(unknownResult.report.diagnostics.some((item) => item.path === '/objects/1/properties/6/derivedBy'));
});

test('JSON Schema 契约文件与 TS 常量一致，且未使用未支持的校验关键字', () => {
  const docsPath = join(HERE, '../../docs/contracts/ontology-schema-v1.json');
  const fromDocs = JSON.parse(readFileSync(docsPath, 'utf8'));
  assert.deepEqual(fromDocs, JSON.parse(JSON.stringify(ONTOLOGY_JSON_SCHEMA)));

  const used = collectOntologySchemaKeywords();
  const supported = new Set(ONTOLOGY_SCHEMA_KEYWORDS);
  for (const keyword of used) {
    assert.ok(supported.has(keyword), `JSON Schema keyword "${keyword}" is not supported by the L1 validator`);
  }
  for (const keyword of ONTOLOGY_SCHEMA_ANNOTATION_KEYWORDS) assert.ok(used.includes(keyword));
});

test('域内错误码登记：ONT_* 且不进入 TARGET_ERROR_CODES', () => {
  assert.ok(ONTOLOGY_ERROR_CODE_VALUES.length >= 30);
  for (const code of ONTOLOGY_ERROR_CODE_VALUES) {
    assert.match(code, /^ONT_[A-Z0-9_]+$/);
    assert.ok(!TARGET_ERROR_CODES.includes(code), `${code} must not enter TARGET_ERROR_CODES`);
  }
});
