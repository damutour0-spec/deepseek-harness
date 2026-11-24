/**
 * EAAGP-PHASE2-P0 / P0-3：Ontology Compiler（YAML Parser → Normalizer → Compiled JSON + 双 digest）。
 *
 * 依据：
 *   docs/planning/EAAGP-PHASE2-架构草案-v0.1.md §5.4（确定性/规范化/双摘要/compilerVersion 不进 digest）
 *   docs/planning/P0-3-Ontology-Validator-场景输入.md §2/§3（fixture、P-01~P-05、双 digest）
 *   docs/planning/P0-4-Ontology-交付设计输入.md §1（compiled JSON / digest / compilerVersion 消费）
 *   docs/contracts/phase2-ontology-contract.md（冻结的 compiled JSON 形状与 digest 规则）
 *
 * 确定性保证：
 *   - 同一 source + compilerVersion 生成同一 compiled JSON / compiledDigest（不读时钟/环境/随机数/外部系统）；
 *   - Normalizer 按 id 排序对象/关系/动作/规则，补默认值（property.required=false、rule.severity=error）；
 *   - compiled JSON **不含** compilerVersion / digest 自身，保证
 *     `sha256(canonicalJson(compiled)) === compiledDigest` 且升级编译器不会让“内容相同但 digest 变”；
 *   - sourceDigest 记录原始 UTF-8 字节（审计/来源），compiledDigest 记录规范化 JSON（交付/Manifest/节点校验），
 *     `content_digest = compiledDigest`。
 */
import { createHash } from 'node:crypto';
import { canonicalJson } from './compiler.js';
import {
  ONTOLOGY_API_VERSION,
  ONTOLOGY_COMPILED_BYTES_LIMIT,
  ONTOLOGY_COMPILER_ID,
  ONTOLOGY_COMPILER_VERSION,
  ONTOLOGY_KIND,
  ONTOLOGY_MAX_OBJECTS,
  ONTOLOGY_MAX_RULES,
  ONTOLOGY_SCHEMA_VERSION,
  ONTOLOGY_SOURCE_BYTES_LIMIT,
  ONTOLOGY_VALIDATOR_ID,
  validateOntologyJsonSchema,
} from './ontology-schema.js';
import { OntologyYamlError, parseOntologyYaml } from './ontology-yaml.js';
import {
  ONTOLOGY_ERROR_CODES,
  diagnostic,
  hasErrors,
  type OntologyDiagnostic,
  type OntologyLayerState,
  type OntologyLayers,
} from './ontology-diagnostics.js';
import type {
  OntologyCompiledDocument,
  OntologyCompileOptions,
  OntologyCounts,
  OntologyDependencyClosure,
} from './ontology-types.js';
import {
  checkOntologyReadiness,
  validateOntologyDependencies,
  validateOntologySemantics,
} from './ontology-validator.js';

export interface OntologyCompileInput {
  source?: string;
  /** 直接提供已解析文档（内部/测试）；此时 sourceDigest 取 options.sourceDigest 或 null。 */
  document?: unknown;
}

export interface OntologyValidationReport {
  apiVersion: string;
  kind: string;
  schemaVersion: string;
  validatorId: string;
  compilerId: string;
  compilerVersion: string;
  valid: boolean;
  readyForBuild: boolean;
  layers: OntologyLayers;
  diagnostics: OntologyDiagnostic[];
  counts: OntologyCounts;
  sourceDigest: string | null;
  compiledDigest: string | null;
  contentDigest: string | null;
  toolRefs: string[];
  dependencyClosure: OntologyDependencyClosure;
}

export interface OntologyCompileResult {
  report: OntologyValidationReport;
  compiled: OntologyCompiledDocument | null;
  /** canonical JSON（交付/校验用；sha256 = compiledDigest）。 */
  compiledJson: string | null;
}

function sha256Hex(payload: string | Buffer): string {
  return `sha256:${createHash('sha256').update(payload).digest('hex')}`;
}

function hasLoneSurrogate(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function cloneJson<T>(value: T): T {
  return value === undefined ? value : JSON.parse(JSON.stringify(value)) as T;
}

function countsOf(document: unknown): OntologyCounts {
  const doc = (document && typeof document === 'object' && !Array.isArray(document)) ? document as Record<string, any> : {};
  const objects = Array.isArray(doc.objects) ? doc.objects : [];
  return {
    objects: objects.length,
    properties: objects.reduce((sum: number, object: any) => sum + (Array.isArray(object?.properties) ? object.properties.length : 0), 0),
    relations: Array.isArray(doc.relations) ? doc.relations.length : 0,
    actions: Array.isArray(doc.actions) ? doc.actions.length : 0,
    rules: Array.isArray(doc.rules) ? doc.rules.length : 0,
  };
}

function toolRefsOf(document: unknown): string[] {
  const doc = (document && typeof document === 'object' && !Array.isArray(document)) ? document as Record<string, any> : {};
  const actions = Array.isArray(doc.actions) ? doc.actions : [];
  return [...new Set(actions.map((action: any) => (typeof action?.toolRef === 'string' ? action.toolRef : '')).filter(Boolean))].sort();
}

function byId(left: Record<string, any>, right: Record<string, any>): number {
  return String(left.id).localeCompare(String(right.id));
}

function normalizeProperty(property: Record<string, any>): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: property.name,
    type: property.type,
    required: property.required === true,
  };
  if (property.values !== undefined) out.values = [...property.values];
  if (property.reference !== undefined) out.reference = property.reference;
  if (property.derived !== undefined) out.derived = property.derived;
  if (property.derivedBy !== undefined) out.derivedBy = property.derivedBy;
  if (property.description !== undefined) out.description = property.description;
  if (property.minimum !== undefined) out.minimum = property.minimum;
  if (property.maximum !== undefined) out.maximum = property.maximum;
  if (property.pattern !== undefined) out.pattern = property.pattern;
  return out;
}

/**
 * 规范化（Normalizer）：补默认值、按 id 排序、只保留契约允许字段。
 * 纯函数：不修改输入；同一输入恒等输出。
 */
export function normalizeOntologyDocument(document: Record<string, any>): OntologyCompiledDocument {
  const metadata: Record<string, unknown> = {
    name: document.metadata.name,
    version: document.metadata.version,
  };
  if (document.metadata.description !== undefined) metadata.description = document.metadata.description;
  if (document.metadata.labels !== undefined) metadata.labels = cloneJson(document.metadata.labels);

  const objects = (Array.isArray(document.objects) ? document.objects : []).map((object: Record<string, any>) => {
    const out: Record<string, unknown> = {
      id: object.id,
      name: object.name,
      primaryKey: Array.isArray(object.primaryKey) ? [...object.primaryKey] : object.primaryKey,
      properties: (Array.isArray(object.properties) ? object.properties : []).map(normalizeProperty),
    };
    if (object.description !== undefined) out.description = object.description;
    return out;
  }).sort(byId);

  const relations = (Array.isArray(document.relations) ? document.relations : []).map((relation: Record<string, any>) => {
    const out: Record<string, unknown> = {
      id: relation.id,
      from: relation.from,
      to: relation.to,
      type: relation.type,
      cardinality: relation.cardinality,
    };
    if (relation.description !== undefined) out.description = relation.description;
    return out;
  }).sort(byId);

  const actions = (Array.isArray(document.actions) ? document.actions : []).map((action: Record<string, any>) => {
    const out: Record<string, unknown> = {
      id: action.id,
      name: action.name,
      target: action.target,
      toolRef: action.toolRef,
    };
    if (action.input !== undefined) out.input = cloneJson(action.input);
    if (action.output !== undefined) out.output = cloneJson(action.output);
    if (action.description !== undefined) out.description = action.description;
    return out;
  }).sort(byId);

  const rules = (Array.isArray(document.rules) ? document.rules : []).map((rule: Record<string, any>) => {
    const out: Record<string, unknown> = {
      id: rule.id,
      name: rule.name,
      severity: rule.severity ?? 'error',
      expression: cloneJson(rule.expression),
    };
    if (rule.description !== undefined) out.description = rule.description;
    return out;
  }).sort(byId);

  return {
    apiVersion: ONTOLOGY_API_VERSION,
    kind: ONTOLOGY_KIND,
    schemaVersion: ONTOLOGY_SCHEMA_VERSION,
    metadata,
    domain: { id: document.domain.id, name: document.domain.name },
    objects,
    relations,
    actions,
    rules,
    counts: {
      objects: objects.length,
      properties: objects.reduce((sum, object) => sum + ((object.properties as unknown[])?.length ?? 0), 0),
      relations: relations.length,
      actions: actions.length,
      rules: rules.length,
    },
    toolRefs: [...new Set(actions.map((action) => String(action.toolRef)).filter(Boolean))].sort(),
  };
}

/**
 * 执行 Compiler 流水线：YAML → L1 Schema → L2 Semantic → Normalize/Compile → L3 Dependency → L4 Ready。
 * 不抛异常（除编程错误）：所有失败以稳定诊断返回；`report.valid`/`report.readyForBuild` 表示通过性。
 */
export function compileOntology(input: OntologyCompileInput, options: OntologyCompileOptions = {}): OntologyCompileResult {
  const compilerVersion = options.compilerVersion ?? ONTOLOGY_COMPILER_VERSION;
  const diagnostics: OntologyDiagnostic[] = [];
  const layers: { schema: OntologyLayerState; semantic: OntologyLayerState; dependency: OntologyLayerState; ready: OntologyLayerState } = {
    schema: 'SKIPPED', semantic: 'SKIPPED', dependency: 'SKIPPED', ready: 'SKIPPED',
  };
  const counts = countsOf(undefined);
  let sourceDigest: string | null = null;
  let document: unknown;
  let parsed = false;

  if (typeof input.source === 'string') {
    const bytes = Buffer.from(input.source, 'utf8');
    sourceDigest = sha256Hex(bytes);
    const sourceLimit = options.sourceBytesLimit ?? ONTOLOGY_SOURCE_BYTES_LIMIT;
    if (bytes.length > sourceLimit) {
      diagnostics.push(diagnostic('SCHEMA', ONTOLOGY_ERROR_CODES.SOURCE_TOO_LARGE, '/', `ontology source is ${bytes.length} bytes, exceeding the limit of ${sourceLimit} bytes`));
    } else if (input.source.includes('\u0000')) {
      diagnostics.push(diagnostic('SCHEMA', ONTOLOGY_ERROR_CODES.SOURCE_ENCODING_INVALID, '/', 'ontology source must not contain NUL characters'));
    } else if (hasLoneSurrogate(input.source)) {
      diagnostics.push(diagnostic('SCHEMA', ONTOLOGY_ERROR_CODES.SOURCE_ENCODING_INVALID, '/', 'ontology source must be valid UTF-8 (lone surrogate detected)'));
    } else {
      try {
        document = parseOntologyYaml(input.source);
        parsed = true;
      } catch (error) {
        if (error instanceof OntologyYamlError) {
          diagnostics.push(diagnostic('SCHEMA', error.code, '/', error.message, { line: error.line, column: error.column }));
        } else {
          throw error;
        }
      }
    }
  } else if (Object.prototype.hasOwnProperty.call(input, 'document')) {
    document = input.document;
    sourceDigest = options.sourceDigest ?? null;
    parsed = true;
  } else {
    diagnostics.push(diagnostic('SCHEMA', ONTOLOGY_ERROR_CODES.SOURCE_ENCODING_INVALID, '/', 'compile input requires a YAML "source" string (or an internal "document")'));
  }

  const baseReport = (compiled: OntologyCompiledDocument | null, compiledJson: string | null, compiledDigest: string | null, dependencyClosure: OntologyDependencyClosure): OntologyValidationReport => ({
    apiVersion: ONTOLOGY_API_VERSION,
    kind: ONTOLOGY_KIND,
    schemaVersion: ONTOLOGY_SCHEMA_VERSION,
    validatorId: ONTOLOGY_VALIDATOR_ID,
    compilerId: ONTOLOGY_COMPILER_ID,
    compilerVersion,
    valid: !hasErrors(diagnostics),
    readyForBuild: layers.ready === 'PASS',
    layers: { ...layers },
    diagnostics,
    counts: compiled ? { ...compiled.counts } : countsOf(document),
    sourceDigest,
    compiledDigest,
    contentDigest: compiledDigest,
    toolRefs: compiled ? [...compiled.toolRefs] : toolRefsOf(document),
    dependencyClosure,
  });

  const emptyClosure: OntologyDependencyClosure = { toolVersionIds: [], ontologyVersionIds: [] };

  if (!parsed) {
    layers.schema = 'FAIL';
    return { report: baseReport(null, null, null, emptyClosure), compiled: null, compiledJson: null };
  }

  // ---------- L1 Schema ----------
  const schemaDiagnostics = validateOntologyJsonSchema(document);
  diagnostics.push(...schemaDiagnostics);
  if (hasErrors(schemaDiagnostics)) {
    layers.schema = 'FAIL';
    return { report: baseReport(null, null, null, emptyClosure), compiled: null, compiledJson: null };
  }
  layers.schema = 'PASS';

  // ---------- L2 Semantic ----------
  const semanticDiagnostics = validateOntologySemantics(document as Record<string, any>);
  diagnostics.push(...semanticDiagnostics);
  if (hasErrors(semanticDiagnostics)) {
    layers.semantic = 'FAIL';
    return { report: baseReport(null, null, null, emptyClosure), compiled: null, compiledJson: null };
  }
  layers.semantic = 'PASS';

  // ---------- Normalize / Compile ----------
  const compiled = normalizeOntologyDocument(document as Record<string, any>);
  const compiledJson = canonicalJson(compiled);
  const compiledDigest = sha256Hex(compiledJson);

  // ---------- L3 Dependency ----------
  const dependency = validateOntologyDependencies(document as Record<string, any>, options);
  diagnostics.push(...dependency.diagnostics);
  if (hasErrors(dependency.diagnostics)) {
    layers.dependency = 'FAIL';
    return { report: baseReport(compiled, compiledJson, compiledDigest, dependency.closure), compiled, compiledJson };
  }
  layers.dependency = 'PASS';

  // ---------- L4 Ready ----------
  const compiledBytes = Buffer.byteLength(compiledJson, 'utf8');
  const readiness = checkOntologyReadiness({
    counts: compiled.counts,
    compiledBytes,
    compiledDigest,
    recomputedDigest: sha256Hex(compiledJson),
    contentDigest: compiledDigest,
    limits: {
      compiledBytes: options.compiledBytesLimit ?? ONTOLOGY_COMPILED_BYTES_LIMIT,
      maxObjects: options.maxObjects ?? ONTOLOGY_MAX_OBJECTS,
      maxRules: options.maxRules ?? ONTOLOGY_MAX_RULES,
      maxRelations: 1000,
      maxActions: 200,
    },
  });
  diagnostics.push(...readiness);
  layers.ready = hasErrors(readiness) ? 'FAIL' : 'PASS';

  return { report: baseReport(compiled, compiledJson, compiledDigest, dependency.closure), compiled, compiledJson };
}

/** 校验（不要求可构建）：返回与 compile 相同的分层报告（包含可计算时的 digest/compiled 摘要）。 */
export function validateOntologySource(input: OntologyCompileInput, options: OntologyCompileOptions = {}): OntologyValidationReport {
  return compileOntology(input, options).report;
}
