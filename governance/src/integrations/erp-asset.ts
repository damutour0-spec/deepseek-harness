/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：Ontology 资产 `ontology.erp-kitting` 的加载与语义校验。
 *
 * 资产文件：`governance/src/integrations/erp-assets/ontology.erp-kitting.yaml`（v0.2.0）。
 * 契约：docs/contracts/phase2-ontology-contract.md（eaagp.ontology/v1；M1-A 派生属性）。
 *
 * 复用 P0-3 编译器（不重造）：YAML → compiled JSON + sourceDigest/compiledDigest；
 * 本模块只增加“P0-7 场景必需语义”的断言（5 对象 / 5 Action toolRef / 2 Rule / 派生属性）。
 *
 * 打包说明：tsc 不复制 YAML；发布 `dist` 时需把 `erp-assets/` 一并拷贝（或由接入方传 `sourcePath`），
 * 否则 `loadErpKittingOntologySource` 会以 `ERP_CONFIG_INVALID` fail-closed（不让缺资产静默通过）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compileOntology, type OntologyCompileResult } from '../ontology-compiler.js';
import type { OntologyCompileOptions, OntologyCompiledDocument } from '../ontology-types.js';
import { ERP_ERROR_CODES, ErpError } from './erp-errors.js';

export const ERP_KITTING_ONTOLOGY_ASSET_ID = 'ontology.erp-kitting';
export const ERP_KITTING_ONTOLOGY_NAME = 'erp-kitting';
export const ERP_KITTING_ONTOLOGY_VERSION = '0.2.0';
export const ERP_KITTING_ONTOLOGY_SCHEMA_VERSION = 'eaagp.ontology/v1';
export const ERP_KITTING_ONTOLOGY_TENANT_ID = 'tenant-a';
export const ERP_KITTING_COMPILER_VERSION = 'ontology-compiler/0.1.0';

/** P0-7 场景要求的 5 个 Action toolRef（顺序稳定，便于断言）。 */
export const ERP_KITTING_REQUIRED_TOOL_REFS: readonly string[] = Object.freeze([
  'erp.query_work_order',
  'erp.query_work_order_materials',
  'erp.query_inventory_availability',
  'eaagp.check_kitting',
  'erp.update_work_order_status',
]);

/** Action id → toolRef（与资产 YAML 一致）。 */
export const ERP_KITTING_ACTION_TOOL_REFS: Readonly<Record<string, string>> = Object.freeze({
  query_work_order: 'erp.query_work_order',
  query_work_order_materials: 'erp.query_work_order_materials',
  query_inventory_availability: 'erp.query_inventory_availability',
  check_kitting: 'eaagp.check_kitting',
  release_work_order: 'erp.update_work_order_status',
});

export const ERP_KITTING_ONTOLOGY_OBJECT_IDS: readonly string[] = Object.freeze([
  'Inventory',
  'Material',
  'Warehouse',
  'WorkOrder',
  'WorkOrderMaterial',
]);

/** M1-A 派生属性（由 `eaagp.check_kitting` 计算）。 */
export const ERP_KITTING_DERIVED_PROPERTIES: readonly { name: string; derivedBy: string }[] = Object.freeze([
  { name: 'availableQty', derivedBy: 'eaagp.check_kitting' },
  { name: 'shortQty', derivedBy: 'eaagp.check_kitting' },
]);

export const ERP_KITTING_ONTOLOGY_RULE_IDS: readonly string[] = Object.freeze(['kitting_full', 'no_shortage']);

/** 资产 YAML 路径（源码树/tsx 运行）；测试可显式传 `sourcePath`。 */
export const ERP_KITTING_ONTOLOGY_SOURCE_PATH = fileURLToPath(
  new URL('./erp-assets/ontology.erp-kitting.yaml', import.meta.url),
);

export interface ErpKittingOntologyCompilation {
  source: string;
  sourcePath: string;
  report: OntologyCompileResult['report'];
  compiled: OntologyCompiledDocument;
  compiledJson: string;
  compiledDigest: string;
  sourceDigest: string;
  sizeBytes: number;
}

/** 读取 YAML 源码；缺失/为空 fail-closed。 */
export function loadErpKittingOntologySource(options: { sourcePath?: string } = {}): { source: string; sourcePath: string } {
  const sourcePath = options.sourcePath ?? ERP_KITTING_ONTOLOGY_SOURCE_PATH;
  if (!existsSync(sourcePath)) {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, 'ontology.erp-kitting asset file is missing (package the erp-assets/ directory with the build)', {
      details: { sourcePath },
    });
  }
  const source = readFileSync(sourcePath, 'utf8');
  if (!source.trim()) {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, 'ontology.erp-kitting asset file is empty', { details: { sourcePath } });
  }
  return { source, sourcePath };
}

/**
 * 编译 Ontology 资产并要求 READY_FOR_BUILD（P0-3 四层校验）。
 * 失败时抛出带 report 的 `ERP_ONTOLOGY_MISMATCH`，保留首个诊断码。
 */
export function compileErpKittingOntology(
  options: { sourcePath?: string } & OntologyCompileOptions = {},
): ErpKittingOntologyCompilation {
  const { sourcePath, ...compileOptions } = options;
  const { source, sourcePath: resolvedPath } = loadErpKittingOntologySource({ sourcePath });
  const result = compileOntology({ source }, {
    tenantId: ERP_KITTING_ONTOLOGY_TENANT_ID,
    assetId: ERP_KITTING_ONTOLOGY_ASSET_ID,
    ...compileOptions,
  });
  const firstError = result.report.diagnostics.find((item) => item.severity === 'ERROR');
  if (!result.report.valid || !result.report.readyForBuild || !result.compiled || !result.compiledJson) {
    throw new ErpError(ERP_ERROR_CODES.ONTOLOGY_MISMATCH, 'ontology.erp-kitting did not reach READY_FOR_BUILD', {
      details: {
        sourcePath: resolvedPath,
        firstError: firstError ?? null,
        diagnostics: result.report.diagnostics,
        layers: result.report.layers,
      },
    });
  }
  return {
    source,
    sourcePath: resolvedPath,
    report: result.report,
    compiled: result.compiled,
    compiledJson: result.compiledJson,
    compiledDigest: result.report.compiledDigest as string,
    sourceDigest: result.report.sourceDigest as string,
    sizeBytes: Buffer.byteLength(result.compiledJson, 'utf8'),
  };
}

const propertyMap = (object: Record<string, unknown>): Map<string, Record<string, unknown>> => {
  const properties = Array.isArray(object.properties) ? object.properties as Record<string, unknown>[] : [];
  return new Map(properties.map((property) => [String(property.name ?? ''), property]));
};

/**
 * 断言 compiled JSON 具备 P0-7 场景语义（对象/Action toolRef/Rule/派生属性）。
 * 这是 Skill 的“读 Ontology”步骤：语义不匹配即拒绝执行（不靠 prompt 猜测）。
 */
export function assertErpKittingOntology(compiled: OntologyCompiledDocument | null | undefined): void {
  if (!compiled || typeof compiled !== 'object') {
    throw new ErpError(ERP_ERROR_CODES.ONTOLOGY_MISMATCH, 'compiled ontology document is required for the kitting skill');
  }
  function fail(message: string, details: Record<string, unknown> = {}): never {
    throw new ErpError(ERP_ERROR_CODES.ONTOLOGY_MISMATCH, message, { details });
  }
  if (compiled.schemaVersion !== ERP_KITTING_ONTOLOGY_SCHEMA_VERSION) {
    fail(`ontology schemaVersion ${String(compiled.schemaVersion)} is not ${ERP_KITTING_ONTOLOGY_SCHEMA_VERSION}`);
  }
  const metadata = (compiled.metadata ?? {}) as Record<string, unknown>;
  if (String(metadata.name ?? '') !== ERP_KITTING_ONTOLOGY_NAME) {
    fail(`ontology metadata.name ${String(metadata.name)} is not ${ERP_KITTING_ONTOLOGY_NAME}`);
  }

  const objects = new Map((compiled.objects ?? []).map((object) => [String(object.id ?? ''), object]));
  const missingObjects = ERP_KITTING_ONTOLOGY_OBJECT_IDS.filter((id) => !objects.has(id));
  if (missingObjects.length > 0) fail(`ontology is missing objects: ${missingObjects.join(', ')}`, { missingObjects });

  const toolRefs = [...new Set(compiled.toolRefs ?? [])].sort();
  const expected = [...ERP_KITTING_REQUIRED_TOOL_REFS].sort();
  if (JSON.stringify(toolRefs) !== JSON.stringify(expected)) {
    fail('ontology toolRefs do not match the P0-7 5-tool contract', {
      expected,
      actual: toolRefs,
      missing: expected.filter((ref) => !toolRefs.includes(ref)),
      unexpected: toolRefs.filter((ref) => !expected.includes(ref)),
    });
  }

  const actions = new Map((compiled.actions ?? []).map((action) => [String(action.id ?? ''), action]));
  for (const [actionId, expectedToolRef] of Object.entries(ERP_KITTING_ACTION_TOOL_REFS)) {
    const action = actions.get(actionId);
    if (!action) throw fail(`ontology is missing action ${actionId}`);
    if (String(action.toolRef ?? '') !== expectedToolRef) {
      throw fail(`ontology action ${actionId} toolRef must be ${expectedToolRef}`, { actionId, actual: action.toolRef });
    }
  }

  const materialObject = objects.get('WorkOrderMaterial') as Record<string, unknown>;
  const properties = propertyMap(materialObject);
  for (const { name, derivedBy } of ERP_KITTING_DERIVED_PROPERTIES) {
    const property = properties.get(name);
    if (!property) throw fail(`WorkOrderMaterial is missing derived property ${name}`);
    if (property.derived !== true) throw fail(`WorkOrderMaterial.${name} must be declared derived: true`);
    if (String(property.derivedBy ?? '') !== derivedBy) {
      throw fail(`WorkOrderMaterial.${name}.derivedBy must be ${derivedBy}`, { actual: property.derivedBy });
    }
  }

  const ruleIds = new Set((compiled.rules ?? []).map((rule) => String(rule.id ?? '')));
  const missingRules = ERP_KITTING_ONTOLOGY_RULE_IDS.filter((id) => !ruleIds.has(id));
  if (missingRules.length > 0) fail(`ontology is missing rules: ${missingRules.join(', ')}`, { missingRules });
}

/** 供 Skill/审计输出的最小 Ontology 摘要（不含正文）。 */
export function erpKittingOntologySummary(
  compilation: Pick<ErpKittingOntologyCompilation, 'compiled' | 'compiledDigest' | 'report'>,
): Record<string, unknown> {
  return {
    assetId: ERP_KITTING_ONTOLOGY_ASSET_ID,
    version: String(compilation.compiled.metadata?.version ?? ERP_KITTING_ONTOLOGY_VERSION),
    schemaVersion: compilation.compiled.schemaVersion,
    compiledDigest: compilation.compiledDigest,
    sourceDigest: compilation.report.sourceDigest,
    counts: compilation.compiled.counts,
    toolRefs: compilation.compiled.toolRefs,
  };
}
