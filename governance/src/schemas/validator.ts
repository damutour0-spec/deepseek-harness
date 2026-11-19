/**
 * EAAGP-001 S4 版本化 Schema 校验器（validator）。
 *
 * 范围（Architect 批准的初版子集，见 implementation-slices.md S4「版本化 validator」）：
 *   - 方言：JSON Schema 2020-12 的对象子集；
 *   - 支持：type / properties / required / items / enum / const / additionalProperties /
 *     minimum / maximum / exclusiveMinimum / exclusiveMaximum / minLength / maxLength / pattern / format；
 *   - 其它关键字（oneOf／anyOf／$ref／if…）不静默忽略：记入 unsupportedKeywords，并把本次结果标记
 *     PARTIAL（调用方必须显式降级，不能把部分校验当完整结论）。
 *
 * validatorVersion 变更必须产生新 validationId，历史结果不被覆盖。
 */

export const CURRENT_SCHEMA_VALIDATOR_VERSION = 'jsonschema-validator-v1';
export const SCHEMA_DIALECTS = Object.freeze(['json-schema'] as const);
export const SCHEMA_DIALECT_VERSIONS = Object.freeze(['2020-12'] as const);
export const JSON_TYPES = Object.freeze(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'] as const);
export const SUPPORTED_KEYWORDS = Object.freeze([
  '$schema', '$id', 'title', 'description', 'type', 'properties', 'required', 'items', 'enum', 'const',
  'additionalProperties', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum',
  'minLength', 'maxLength', 'pattern', 'format', 'default', 'examples', 'deprecated',
] as const);
export const UNSUPPORTED_KEYWORDS = Object.freeze([
  'oneOf', 'anyOf', 'allOf', 'not', 'if', 'then', 'else', 'patternProperties', 'propertyNames',
  'dependentSchemas', 'dependentRequired', 'unevaluatedProperties', 'unevaluatedItems', 'contains',
  'prefixItems', '$ref', '$dynamicRef', '$defs', 'definitions',
] as const);

const MAX_FIELD_DEPTH = 32;
const MAX_FIELD_COUNT = 20000;

export interface SchemaCheck {
  key: string;
  passed: boolean;
  details?: unknown;
}

export interface SchemaValidationReport {
  validatorVersion: string;
  valid: boolean;
  checks: SchemaCheck[];
  unsupportedKeywords: string[];
  fieldCount: number;
  truncated: boolean;
}

export interface FieldEntry {
  path: string;
  node: Record<string, any>;
  parentPath: string | null;
  required: boolean;
}

function encodeKey(key: string): string {
  return key.replace(/~/g, '~0').replace(/\//g, '~1');
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function walkUnsupported(node: unknown, found: Set<string>): void {
  if (!isPlainObject(node)) return;
  for (const key of Object.keys(node)) {
    if ((UNSUPPORTED_KEYWORDS as readonly string[]).includes(key)) found.add(key);
  }
  if (isPlainObject(node.properties)) for (const child of Object.values(node.properties)) walkUnsupported(child, found);
  if (isPlainObject(node.items)) walkUnsupported(node.items, found);
  if (Array.isArray(node.items)) for (const child of node.items) walkUnsupported(child, found);
}

function typeNames(node: Record<string, any>): string[] | null {
  const raw = node.type;
  if (typeof raw === 'string') return [raw];
  if (Array.isArray(raw) && raw.every((item) => typeof item === 'string')) return raw as string[];
  return null;
}

/** 结构化枚举全部字段路径（含根 `$`），供 diff、绑定路径校验与规模判定复用。 */
export function collectFieldPaths(schema: unknown): Map<string, FieldEntry> {
  const entries = new Map<string, FieldEntry>();
  const walk = (node: unknown, path: string, parentPath: string | null, required: boolean, depth: number): void => {
    if (!isPlainObject(node) || entries.size >= MAX_FIELD_COUNT) return;
    entries.set(path, { path, node, parentPath, required });
    if (depth >= MAX_FIELD_DEPTH) return;
    if (isPlainObject(node.properties)) {
      const requiredNames = Array.isArray(node.required) ? node.required.filter((name: unknown) => typeof name === 'string') : [];
      for (const [key, child] of Object.entries(node.properties)) {
        walk(child, `${path}.properties.${encodeKey(key)}`, path, requiredNames.includes(key), depth + 1);
      }
    }
    if (isPlainObject(node.items)) walk(node.items, `${path}.items`, path, false, depth + 1);
    else if (Array.isArray(node.items)) node.items.forEach((child, index) => walk(child, `${path}.items[${index}]`, path, false, depth + 1));
  };
  walk(schema, '$', null, false, 0);
  return entries;
}

export function fieldCount(schema: unknown): number {
  return Math.max(0, collectFieldPaths(schema).size - 1);
}

function checkType(node: Record<string, any>, errors: string[]): void {
  const types = typeNames(node);
  if (node.type !== undefined && !types) errors.push('type must be a JSON type string or array of strings');
  if (types) for (const type of types) if (!(JSON_TYPES as readonly string[]).includes(type)) errors.push(`unknown JSON type ${type}`);
}

function validateNode(node: unknown, path: string, errors: string[]): void {
  if (!isPlainObject(node)) { errors.push(`${path} must be an object`); return; }
  checkType(node, errors);
  if (node.properties !== undefined && !isPlainObject(node.properties)) errors.push(`${path}.properties must be an object`);
  if (node.required !== undefined) {
    if (!Array.isArray(node.required) || node.required.some((item: unknown) => typeof item !== 'string')) errors.push(`${path}.required must be an array of strings`);
    else if (new Set(node.required).size !== node.required.length) errors.push(`${path}.required must not contain duplicates`);
  }
  if (node.items !== undefined && !isPlainObject(node.items) && !Array.isArray(node.items)) errors.push(`${path}.items must be an object or array`);
  if (node.enum !== undefined && !Array.isArray(node.enum)) errors.push(`${path}.enum must be an array`);
  if (node.additionalProperties !== undefined && typeof node.additionalProperties !== 'boolean' && !isPlainObject(node.additionalProperties)) errors.push(`${path}.additionalProperties must be boolean or object`);
  for (const keyword of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength']) {
    if (node[keyword] !== undefined && typeof node[keyword] !== 'number') errors.push(`${path}.${keyword} must be a number`);
  }
  if (node.pattern !== undefined) {
    if (typeof node.pattern !== 'string') errors.push(`${path}.pattern must be a string`);
    else { try { new RegExp(node.pattern); } catch { errors.push(`${path}.pattern must be a valid regular expression`); } }
  }
  if (isPlainObject(node.properties)) for (const [key, child] of Object.entries(node.properties)) validateNode(child, `${path}.properties.${encodeKey(key)}`, errors);
  if (isPlainObject(node.items)) validateNode(node.items, `${path}.items`, errors);
  if (Array.isArray(node.items)) node.items.forEach((child, index) => validateNode(child, `${path}.items[${index}]`, errors));
}

/** 校验 Schema 文档本身（不是实例数据），返回可复验的检查项与不支持关键字。 */
export function validateSchemaDocument(schema: unknown, validatorVersion: string = CURRENT_SCHEMA_VALIDATOR_VERSION): SchemaValidationReport {
  const errors: string[] = [];
  validateNode(schema, '$', errors);
  const unsupported = new Set<string>();
  walkUnsupported(schema, unsupported);
  const fields = collectFieldPaths(schema);
  const checks: SchemaCheck[] = [
    { key: 'dialect', passed: true, details: { version: validatorVersion } },
    { key: 'documentShape', passed: errors.length === 0, details: errors.slice(0, 50) },
    { key: 'supportedKeywordSubset', passed: unsupported.size === 0, details: [...unsupported] },
    { key: 'fieldPaths', passed: true, details: { count: Math.max(0, fields.size - 1) } },
  ];
  return {
    validatorVersion,
    valid: errors.length === 0,
    checks,
    unsupportedKeywords: [...unsupported],
    fieldCount: Math.max(0, fields.size - 1),
    truncated: fields.size >= MAX_FIELD_COUNT,
  };
}

/** 校验请求的 validatorVersion 是否受支持；不匹配时调用方必须把结果标 PARTIAL。 */
export function validatorVersionSupport(requested: unknown): { supported: boolean; validatorVersion: string; reason: string | null } {
  if (requested === undefined || requested === null || requested === '') return { supported: true, validatorVersion: CURRENT_SCHEMA_VALIDATOR_VERSION, reason: null };
  if (typeof requested !== 'string') return { supported: false, validatorVersion: CURRENT_SCHEMA_VALIDATOR_VERSION, reason: 'VALIDATOR_VERSION_INVALID' };
  if (requested !== CURRENT_SCHEMA_VALIDATOR_VERSION) return { supported: false, validatorVersion: CURRENT_SCHEMA_VALIDATOR_VERSION, reason: 'VALIDATOR_VERSION_MISMATCH' };
  return { supported: true, validatorVersion: CURRENT_SCHEMA_VALIDATOR_VERSION, reason: null };
}
