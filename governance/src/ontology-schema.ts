/**
 * EAAGP-PHASE2-P0 / P0-3：Ontology M1 JSON Schema（`eaagp.ontology/v1`）+ L1 结构校验。
 *
 * 依据：
 *   docs/planning/EAAGP-PHASE2-架构草案-v0.1.md §5.2（YAML 六类）/§5.3（JSON Schema 要点）
 *   docs/planning/P0-1-对象边界与契约冻结.md §4.1（Ontology Type Definition）
 *   docs/planning/P0-3-Ontology-Validator-场景输入.md §2（YAML fixture 骨架）
 *   docs/contracts/ontology-schema-v1.json（与本文常量逐字节一致，测试防漂移）
 *   docs/contracts/phase2-ontology-contract.md（结构/错误码/compiled JSON/digest/API）
 *
 * 说明：
 *   - 结构（required/type/enum/范围/额外字段）由本 Schema 承担（L1）。
 *   - 标识符格式中，`toolRef` 的格式**刻意留在 L2**（`ONT_TOOL_REF_INVALID`），
 *     以满足 P0-3 场景输入 N-01 的稳定错误码/路径；其余 id 模式在 L1。
 *   - `enum.values[]` 的元素类型留在 L2（`ONT_ENUM_VALUE_INVALID`），因为“枚举值合法性”
 *     是语义而非 JSON 结构（N-08）。
 *   - 本文件不引入第三方 JSON Schema 依赖；L1 校验器只支持 Schema 中实际用到的关键字子集，
 *     并由测试断言“未使用未支持关键字”。
 */
import type { OntologyDiagnostic } from './ontology-diagnostics.js';
import { ONTOLOGY_ERROR_CODES, diagnostic, pointerJoin } from './ontology-diagnostics.js';

export const ONTOLOGY_API_VERSION = 'eaagp.io/v1';
export const ONTOLOGY_KIND = 'Ontology';
export const ONTOLOGY_SCHEMA_VERSION = 'eaagp.ontology/v1';
export const ONTOLOGY_COMPILER_ID = 'ontology-compiler';
export const ONTOLOGY_COMPILER_VERSION = 'ontology-compiler/0.1.0';
export const ONTOLOGY_VALIDATOR_ID = 'ontology-compiler-validator/0.1.0';

export const ONTOLOGY_SOURCE_BYTES_LIMIT = 524288;
export const ONTOLOGY_COMPILED_BYTES_LIMIT = 1048576;
export const ONTOLOGY_MAX_OBJECTS = 500;
export const ONTOLOGY_MAX_PROPERTIES_PER_OBJECT = 200;
export const ONTOLOGY_MAX_RELATIONS = 1000;
export const ONTOLOGY_MAX_ACTIONS = 200;
export const ONTOLOGY_MAX_RULES = 200;
export const ONTOLOGY_MAX_ENUM_VALUES = 64;

export const ONTOLOGY_PROPERTY_TYPES = Object.freeze([
  'string', 'integer', 'number', 'boolean', 'date', 'datetime', 'enum', 'reference',
] as const);
export const ONTOLOGY_RELATION_TYPES = Object.freeze([
  'belongs_to', 'has_many', 'has_one', 'depends_on', 'related_to', 'refers_to', 'stocked_in', 'in',
] as const);
export const ONTOLOGY_CARDINALITIES = Object.freeze([
  'one_to_one', 'one_to_many', 'many_to_one', 'many_to_many',
] as const);

const PROPERTY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'type'],
  properties: {
    name: { type: 'string', pattern: '^[a-z][A-Za-z0-9]*$', maxLength: 64 },
    type: { type: 'string', enum: [...ONTOLOGY_PROPERTY_TYPES] },
    required: { type: 'boolean' },
    values: { type: 'array', maxItems: ONTOLOGY_MAX_ENUM_VALUES },
    reference: { type: 'string', minLength: 1, maxLength: 128 },
    derived: { type: 'boolean' },
    derivedBy: { type: 'string', minLength: 1, maxLength: 200 },
    description: { type: 'string', maxLength: 2000 },
    minimum: { type: 'number' },
    maximum: { type: 'number' },
    pattern: { type: 'string', maxLength: 512 },
  },
};

const OBJECT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'name', 'primaryKey', 'properties'],
  properties: {
    id: { type: 'string', pattern: '^[A-Z][A-Za-z0-9]*$', maxLength: 64 },
    name: { type: 'string', minLength: 1, maxLength: 200 },
    description: { type: 'string', maxLength: 2000 },
    primaryKey: {
      oneOf: [
        { type: 'string', minLength: 1, maxLength: 64 },
        { type: 'array', minItems: 2, maxItems: 8, items: { type: 'string', minLength: 1, maxLength: 64 } },
      ],
    },
    properties: { type: 'array', minItems: 1, maxItems: ONTOLOGY_MAX_PROPERTIES_PER_OBJECT, items: PROPERTY_SCHEMA },
  },
};

const RELATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'from', 'to', 'type', 'cardinality'],
  properties: {
    id: { type: 'string', pattern: '^[a-z][a-z0-9_]{1,62}$' },
    from: { type: 'string', pattern: '^[A-Z][A-Za-z0-9]*$', maxLength: 64 },
    to: { type: 'string', pattern: '^[A-Z][A-Za-z0-9]*$', maxLength: 64 },
    type: { type: 'string', enum: [...ONTOLOGY_RELATION_TYPES] },
    cardinality: { type: 'string', enum: [...ONTOLOGY_CARDINALITIES] },
    description: { type: 'string', maxLength: 2000 },
  },
};

const ACTION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'name', 'target', 'toolRef'],
  properties: {
    id: { type: 'string', pattern: '^[a-z][a-z0-9_]{1,62}$' },
    name: { type: 'string', minLength: 1, maxLength: 200 },
    target: { type: 'string', pattern: '^[A-Z][A-Za-z0-9]*$', maxLength: 64 },
    // 格式（^[a-z][a-z0-9]*(\.[a-z0-9_-]+)+$）由 L2 校验为 ONT_TOOL_REF_INVALID（N-01）。
    toolRef: { type: 'string', minLength: 1, maxLength: 200 },
    input: { type: 'object' },
    output: { type: 'array', maxItems: 32, items: { type: 'string', minLength: 1, maxLength: 128 } },
    description: { type: 'string', maxLength: 2000 },
  },
};

const RULE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'name', 'expression'],
  properties: {
    id: { type: 'string', pattern: '^[a-z][a-z0-9_]{1,62}$' },
    name: { type: 'string', minLength: 1, maxLength: 200 },
    severity: { type: 'string', enum: ['error', 'warning'] },
    description: { type: 'string', maxLength: 2000 },
    expression: { type: 'object', minProperties: 1 },
  },
};

const TOOL_DEPENDENCY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['toolRef', 'assetId', 'versionId'],
  properties: {
    toolRef: { type: 'string', minLength: 1, maxLength: 200 },
    assetId: { type: 'string', minLength: 1, maxLength: 200 },
    versionId: { type: 'string', minLength: 1, maxLength: 200 },
    tenantId: { type: 'string', minLength: 1, maxLength: 64 },
    description: { type: 'string', maxLength: 2000 },
  },
};

const ONTOLOGY_DEPENDENCY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['assetId', 'versionId'],
  properties: {
    assetId: { type: 'string', minLength: 1, maxLength: 200 },
    versionId: { type: 'string', minLength: 1, maxLength: 200 },
    tenantId: { type: 'string', minLength: 1, maxLength: 64 },
    imports: { type: 'array', maxItems: 500, items: { type: 'string', minLength: 1, maxLength: 200 } },
    description: { type: 'string', maxLength: 2000 },
  },
};

export const ONTOLOGY_JSON_SCHEMA = Object.freeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'eaagp.ontology/v1',
  title: 'EAAGP Ontology M1 (eaagp.ontology/v1)',
  description: 'EAAGP 二期 Ontology M1 六类结构（Domain/ObjectType/Property/Relation/Action/Rule）+ 依赖声明。',
  type: 'object',
  additionalProperties: false,
  required: ['apiVersion', 'kind', 'metadata', 'domain', 'objects'],
  properties: {
    apiVersion: { type: 'string', const: ONTOLOGY_API_VERSION },
    kind: { type: 'string', const: ONTOLOGY_KIND },
    metadata: {
      type: 'object',
      additionalProperties: false,
      required: ['name', 'version'],
      properties: {
        name: { type: 'string', pattern: '^[a-z][a-z0-9-]{1,62}$' },
        version: { type: 'string', pattern: '^\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.-]+)?$', maxLength: 64 },
        description: { type: 'string', maxLength: 2000 },
        labels: { type: 'object', additionalProperties: { type: 'string' } },
      },
    },
    domain: {
      type: 'object',
      additionalProperties: false,
      required: ['id', 'name'],
      properties: {
        id: { type: 'string', pattern: '^[a-z][a-z0-9-]{1,62}$' },
        name: { type: 'string', minLength: 1, maxLength: 200 },
      },
    },
    objects: { type: 'array', minItems: 1, maxItems: ONTOLOGY_MAX_OBJECTS, items: OBJECT_SCHEMA },
    relations: { type: 'array', maxItems: ONTOLOGY_MAX_RELATIONS, items: RELATION_SCHEMA },
    actions: { type: 'array', maxItems: ONTOLOGY_MAX_ACTIONS, items: ACTION_SCHEMA },
    rules: { type: 'array', maxItems: ONTOLOGY_MAX_RULES, items: RULE_SCHEMA },
    dependencies: {
      type: 'object',
      additionalProperties: false,
      properties: {
        tenantId: { type: 'string', minLength: 1, maxLength: 64 },
        tools: { type: 'array', maxItems: 500, items: TOOL_DEPENDENCY_SCHEMA },
        ontologies: { type: 'array', maxItems: 500, items: ONTOLOGY_DEPENDENCY_SCHEMA },
      },
    },
  },
});

/** L1 校验器支持的 JSON Schema 关键字（不含注解）；测试断言 Schema 未使用其他关键字。 */
export const ONTOLOGY_SCHEMA_KEYWORDS: readonly string[] = Object.freeze([
  '$schema', '$id', 'title', 'description',
  'type', 'const', 'enum', 'required', 'properties', 'additionalProperties',
  'items', 'minItems', 'maxItems', 'minLength', 'maxLength', 'minProperties',
  'pattern', 'minimum', 'maximum', 'oneOf', 'anyOf', 'allOf',
]);

export const ONTOLOGY_SCHEMA_ANNOTATION_KEYWORDS: readonly string[] = Object.freeze(['$schema', '$id', 'title', 'description']);

type JsonSchema = Record<string, unknown>;

function jsonTypeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function matchesType(value: unknown, expected: string): boolean {
  const actual = jsonTypeOf(value);
  if (expected === 'number') return actual === 'number' || actual === 'integer';
  return actual === expected;
}

function schemaTypeMatches(value: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) return expected.some((item) => typeof item === 'string' && matchesType(value, item));
  return typeof expected !== 'string' || matchesType(value, expected);
}

function schemaErrors(value: unknown, schema: JsonSchema, path: string): OntologyDiagnostic[] {
  const diagnostics: OntologyDiagnostic[] = [];
  const fail = (message: string) => diagnostics.push(
    diagnostic('SCHEMA', ONTOLOGY_ERROR_CODES.SCHEMA_INVALID, path, message),
  );

  if (Object.prototype.hasOwnProperty.call(schema, 'const') && value !== schema.const) {
    fail(`${path} must equal ${JSON.stringify(schema.const)}`);
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    fail(`${path} must be one of ${JSON.stringify(schema.enum)}`);
  }
  if (schema.type !== undefined && !schemaTypeMatches(value, schema.type)) {
    fail(`${path} must be ${Array.isArray(schema.type) ? schema.type.join('|') : String(schema.type)} (got ${jsonTypeOf(value)})`);
  }

  for (const branch of Array.isArray(schema.allOf) ? schema.allOf : []) {
    diagnostics.push(...schemaErrors(value, branch as JsonSchema, path));
  }
  if (Array.isArray(schema.anyOf)) {
    const matched = schema.anyOf.some((branch) => schemaErrors(value, branch as JsonSchema, path).every((item) => item.severity !== 'ERROR'));
    if (!matched) fail(`${path} must match at least one allowed shape`);
  }
  if (Array.isArray(schema.oneOf)) {
    const matched = schema.oneOf.filter((branch) => schemaErrors(value, branch as JsonSchema, path).every((item) => item.severity !== 'ERROR')).length;
    if (matched !== 1) fail(`${path} must match exactly one allowed shape (matched ${matched})`);
  }

  if (Array.isArray(value)) {
    if (Number.isInteger(schema.minItems) && value.length < (schema.minItems as number)) {
      fail(`${path} requires at least ${schema.minItems} items (got ${value.length})`);
    }
    if (Number.isInteger(schema.maxItems) && value.length > (schema.maxItems as number)) {
      fail(`${path} allows at most ${schema.maxItems} items (got ${value.length})`);
    }
    if (schema.items && typeof schema.items === 'object' && !Array.isArray(schema.items)) {
      value.forEach((item, index) => diagnostics.push(...schemaErrors(item, schema.items as JsonSchema, pointerJoin(path, index))));
    }
    return diagnostics;
  }

  if (typeof value === 'string') {
    if (Number.isInteger(schema.minLength) && value.length < (schema.minLength as number)) {
      fail(`${path} must have at least ${schema.minLength} characters`);
    }
    if (Number.isInteger(schema.maxLength) && value.length > (schema.maxLength as number)) {
      fail(`${path} must have at most ${schema.maxLength} characters`);
    }
    if (typeof schema.pattern === 'string') {
      let regex: RegExp | null = null;
      try {
        regex = new RegExp(schema.pattern);
      } catch {
        fail(`${path} has an invalid pattern in the ontology schema`);
      }
      if (regex && !regex.test(value)) fail(`${path} must match pattern ${schema.pattern}`);
    }
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) fail(`${path} must be >= ${schema.minimum}`);
    if (typeof schema.maximum === 'number' && value > schema.maximum) fail(`${path} must be <= ${schema.maximum}`);
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const field of required) {
      if (!Object.prototype.hasOwnProperty.call(record, field) || record[field as string] === undefined) {
        diagnostics.push(diagnostic('SCHEMA', ONTOLOGY_ERROR_CODES.SCHEMA_INVALID, pointerJoin(path, String(field)), `required field ${String(field)} is missing`));
      }
    }
    if (Number.isInteger(schema.minProperties) && Object.keys(record).length < (schema.minProperties as number)) {
      fail(`${path} requires at least ${schema.minProperties} properties`);
    }
    const properties = schema.properties && typeof schema.properties === 'object' ? schema.properties as Record<string, JsonSchema> : {};
    for (const [field, fieldSchema] of Object.entries(properties)) {
      if (!Object.prototype.hasOwnProperty.call(record, field) || record[field] === undefined) continue;
      diagnostics.push(...schemaErrors(record[field], fieldSchema, pointerJoin(path, field)));
    }
    const additional = schema.additionalProperties;
    if (additional === false) {
      for (const field of Object.keys(record)) {
        if (Object.prototype.hasOwnProperty.call(properties, field)) continue;
        diagnostics.push(diagnostic('SCHEMA', ONTOLOGY_ERROR_CODES.SCHEMA_INVALID, pointerJoin(path, field), `unknown field ${field}`));
      }
    } else if (additional && typeof additional === 'object') {
      for (const [field, fieldValue] of Object.entries(record)) {
        if (Object.prototype.hasOwnProperty.call(properties, field)) continue;
        diagnostics.push(...schemaErrors(fieldValue, additional as JsonSchema, pointerJoin(path, field)));
      }
    }
  }

  return diagnostics;
}

/**
 * L1 结构校验：以 `eaagp.ontology/v1` JSON Schema 为唯一结构契约。
 * 返回结构化 diagnostics（stage=SCHEMA, code=ONT_SCHEMA_INVALID, JSON Pointer path）。
 */
export function validateOntologyJsonSchema(document: unknown): OntologyDiagnostic[] {
  return schemaErrors(document, ONTOLOGY_JSON_SCHEMA as unknown as JsonSchema, '');
}

/** 供契约测试/文档生成：Schema 中实际使用的关键字（去重、稳定顺序）。 */
export function collectOntologySchemaKeywords(): string[] {
  const found = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (key === 'properties' && value && typeof value === 'object') {
        found.add(key);
        Object.values(value as Record<string, unknown>).forEach(walk);
        continue;
      }
      found.add(key);
      walk(value);
    }
  };
  walk(ONTOLOGY_JSON_SCHEMA);
  return [...found];
}
