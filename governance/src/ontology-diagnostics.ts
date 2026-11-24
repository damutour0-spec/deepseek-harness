/**
 * EAAGP-PHASE2-P0 / P0-3：Ontology Compiler / Validator 的诊断模型与域内错误码。
 *
 * 依据（FROZEN 输入）：
 *   docs/planning/P0-3-Ontology-Validator-场景输入.md §3（P-01~P-05 / N-01~N-13 稳定码 + path）
 *   docs/planning/EAAGP-PHASE2-架构草案-v0.1.md §5.3（JSON Schema）/§5.4（Compiler 流水线）/§5.5（分层）
 *   docs/planning/P0-1-对象边界与契约冻结.md §13（允许新增域内错误码，不改 TARGET_ERROR_CODES）
 *   docs/contracts/phase2-ontology-contract.md（本卡登记的 YAML/错误码/compiled JSON/digest/API 契约）
 *
 * 边界：
 *   - 这里只定义 ontology 域内诊断码；不修改 `src/error-codes.ts` 的 TARGET_ERROR_CODES 语义。
 *   - `stage` 与 P0-2 `asset-type-registry.ts` 的 TypeDiagnostic 形状保持兼容（SCHEMA/SEMANTIC/DEPENDENCY/BUILD）。
 *   - path 使用 JSON Pointer 风格（`/objects/0/properties/1/values/8`），便于 UI/调用方精确落点。
 */

/** 校验阶段（L0 语法错误计入 SCHEMA 层失败；L4 BUILD 即 READY_FOR_BUILD）。 */
export const ONTOLOGY_VALIDATION_STAGES = Object.freeze(['SCHEMA', 'SEMANTIC', 'DEPENDENCY', 'BUILD'] as const);
export type OntologyValidationStage = (typeof ONTOLOGY_VALIDATION_STAGES)[number];

export const ONTOLOGY_SEVERITIES = Object.freeze(['ERROR', 'WARNING'] as const);
export type OntologySeverity = (typeof ONTOLOGY_SEVERITIES)[number];

/** 四层通过标志（P0-3 交付口径：SCHEMA_VALID / SEMANTIC_VALID / DEPENDENCY_VALID / READY_FOR_BUILD）。 */
export const ONTOLOGY_LAYER_NAMES = Object.freeze(['schema', 'semantic', 'dependency', 'ready'] as const);
export type OntologyLayerName = (typeof ONTOLOGY_LAYER_NAMES)[number];
export type OntologyLayerState = 'PASS' | 'FAIL' | 'SKIPPED';
export type OntologyLayers = Readonly<Record<OntologyLayerName, OntologyLayerState>>;

export interface OntologyDiagnostic {
  stage: OntologyValidationStage;
  /** 稳定域内错误码（见 ONTOLOGY_ERROR_CODES）。 */
  code: string;
  /** JSON Pointer 风格定位，例如 `/actions/0/toolRef`。 */
  path: string;
  message: string;
  severity: OntologySeverity;
  /** L0 YAML 语法错误时提供 1-based 行/列（其他阶段不填）。 */
  line?: number;
  column?: number;
}

/**
 * P0-3 域内错误码（登记于 docs/contracts/phase2-ontology-contract.md §7）。
 * 全部为新增域内码；不进入 TARGET_ERROR_CODES，不改既有码语义。
 */
export const ONTOLOGY_ERROR_CODES = Object.freeze({
  // L0 语法
  YAML_INVALID: 'ONT_YAML_INVALID',
  YAML_UNSUPPORTED: 'ONT_YAML_UNSUPPORTED',
  SOURCE_ENCODING_INVALID: 'ONT_SOURCE_ENCODING_INVALID',
  SOURCE_TOO_LARGE: 'ONT_SOURCE_TOO_LARGE',
  // L1 Schema
  SCHEMA_INVALID: 'ONT_SCHEMA_INVALID',
  // L2 Semantic
  DUPLICATE_OBJECT_ID: 'ONT_DUPLICATE_OBJECT_ID',
  DUPLICATE_RELATION_ID: 'ONT_DUPLICATE_RELATION_ID',
  DUPLICATE_ACTION_ID: 'ONT_DUPLICATE_ACTION_ID',
  DUPLICATE_RULE_ID: 'ONT_DUPLICATE_RULE_ID',
  DUPLICATE_PROPERTY: 'ONT_DUPLICATE_PROPERTY',
  PRIMARY_KEY_INVALID: 'ONT_PRIMARY_KEY_INVALID',
  ENUM_VALUE_INVALID: 'ONT_ENUM_VALUE_INVALID',
  REFERENCE_UNRESOLVED: 'ONT_REFERENCE_UNRESOLVED',
  RELATION_ENDPOINT_UNRESOLVED: 'ONT_RELATION_ENDPOINT_UNRESOLVED',
  ACTION_TARGET_UNRESOLVED: 'ONT_ACTION_TARGET_UNRESOLVED',
  ACTION_IO_INVALID: 'ONT_ACTION_IO_INVALID',
  TOOL_REF_INVALID: 'ONT_TOOL_REF_INVALID',
  PROPERTY_REF_UNRESOLVED: 'ONT_PROPERTY_REF_UNRESOLVED',
  RULE_OPERATOR_UNSUPPORTED: 'ONT_RULE_OPERATOR_UNSUPPORTED',
  RULE_EXPRESSION_INVALID: 'ONT_RULE_EXPRESSION_INVALID',
  RULE_TYPE_MISMATCH: 'ONT_RULE_TYPE_MISMATCH',
  DERIVED_PROPERTY_INVALID: 'ONT_DERIVED_PROPERTY_INVALID',
  // L3 Dependency
  DEPENDENCY_INVALID: 'ONT_DEPENDENCY_INVALID',
  TOOL_REF_UNBOUND: 'ONT_TOOL_REF_UNBOUND',
  TOOL_REF_NOT_ALLOWED: 'ONT_TOOL_REF_NOT_ALLOWED',
  EXACT_DEPENDENCY_REQUIRED: 'ONT_EXACT_DEPENDENCY_REQUIRED',
  CROSS_TENANT_DEPENDENCY: 'ONT_CROSS_TENANT_DEPENDENCY',
  DEPENDENCY_CYCLE: 'ONT_DEPENDENCY_CYCLE',
  // L4 Ready
  COMPILED_TOO_LARGE: 'ONT_COMPILED_TOO_LARGE',
  COMPILED_DIGEST_MISMATCH: 'ONT_COMPILED_DIGEST_MISMATCH',
  READY_CHECK_FAILED: 'ONT_READY_CHECK_FAILED',
  // 资产类型/API 接入（复用 P0-2 Registry 的 fail-closed 结果）
  ASSET_TYPE_MISMATCH: 'ONT_ASSET_TYPE_MISMATCH',
  ASSET_NOT_FOUND: 'ONT_ASSET_NOT_FOUND',
  DRAFT_NOT_FOUND: 'ONT_DRAFT_NOT_FOUND',
  DRAFT_CONFLICT: 'ONT_DRAFT_CONFLICT',
  DRAFT_REVISION_REQUIRED: 'ONT_DRAFT_REVISION_REQUIRED',
  DRAFT_REVISION_CONFLICT: 'ONT_DRAFT_REVISION_CONFLICT',
  DRAFT_SOURCE_REQUIRED: 'ONT_DRAFT_SOURCE_REQUIRED',
  DRAFT_SOURCE_TOO_LARGE: 'ONT_DRAFT_SOURCE_TOO_LARGE',
  COMPILED_NOT_FOUND: 'ONT_COMPILED_NOT_FOUND',
  COMPILE_NOT_READY: 'ONT_COMPILE_NOT_READY',
} as const);

export type OntologyErrorCode = (typeof ONTOLOGY_ERROR_CODES)[keyof typeof ONTOLOGY_ERROR_CODES];

/** 错误码全集（供契约测试/文档生成断言使用，顺序稳定）。 */
export const ONTOLOGY_ERROR_CODE_VALUES: readonly string[] = Object.freeze(Object.values(ONTOLOGY_ERROR_CODES));

export function isOntologyDiagnostic(value: unknown): value is OntologyDiagnostic {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return (ONTOLOGY_VALIDATION_STAGES as readonly string[]).includes(String(item.stage))
    && typeof item.code === 'string'
    && typeof item.path === 'string'
    && typeof item.message === 'string'
    && (ONTOLOGY_SEVERITIES as readonly string[]).includes(String(item.severity));
}

export function hasErrors(diagnostics: readonly OntologyDiagnostic[]): boolean {
  return diagnostics.some((item) => item.severity === 'ERROR');
}

export function errorsOfStage(diagnostics: readonly OntologyDiagnostic[], stage: OntologyValidationStage): OntologyDiagnostic[] {
  return diagnostics.filter((item) => item.stage === stage && item.severity === 'ERROR');
}

/** 首个关键错误（确定性：保持诊断产生顺序）。 */
export function firstError(diagnostics: readonly OntologyDiagnostic[]): OntologyDiagnostic | null {
  return diagnostics.find((item) => item.severity === 'ERROR') ?? null;
}

export function diagnostic(
  stage: OntologyValidationStage,
  code: string,
  path: string,
  message: string,
  extra: { severity?: OntologySeverity; line?: number; column?: number } = {},
): OntologyDiagnostic {
  const item: OntologyDiagnostic = {
    stage,
    code,
    path: path || '/',
    message,
    severity: extra.severity ?? 'ERROR',
  };
  if (Number.isInteger(extra.line)) item.line = extra.line;
  if (Number.isInteger(extra.column)) item.column = extra.column;
  return item;
}

/** JSON Pointer 片段转义（RFC 6901）。 */
export function pointerSegment(value: string | number): string {
  return String(value).replace(/~/g, '~0').replace(/\//g, '~1');
}

export function pointerJoin(base: string, ...segments: Array<string | number>): string {
  const suffix = segments.map((segment) => `/${pointerSegment(segment)}`).join('');
  return (base === '/' ? '' : base) + suffix || '/';
}
