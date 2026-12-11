/**
 * EAAGP-PHASE2-P0 / P0-3：Ontology 分层 Validator（L2 Semantic / L3 Dependency / L4 Ready）。
 *
 * 依据：
 *   docs/planning/P0-3-Ontology-Validator-场景输入.md §3（P/N 用例矩阵）
 *   docs/planning/EAAGP-PHASE2-架构草案-v0.1.md §5.3/§5.5（字段约束、四层校验）
 *   docs/planning/P0-1-对象边界与契约冻结.md §13（新增域内错误码）
 *   docs/contracts/phase2-ontology-contract.md §8/§9/§10（L2/L3/L4 语义、M1-A 派生属性）
 *
 * 语义要点：
 *   - L2 全部使用**源文档顺序**的数组下标生成 JSON Pointer（契约/用例矩阵按源顺序定位）；
 *     compiled JSON 才按 id 排序（Normalizer）。
 *   - Rule 表达式只允许受控声明式 `{op,left,right}`；`sum(...)` 等聚合/函数调用 fail-closed
 *     （M1-A：派生属性由 `eaagp.check_kitting` 计算，Ontology 只声明）。
 *   - L3 只校验依赖声明/绑定/精确版本/租户/环，不做授权；ToolRef 绑定 ≠ 调用授权。
 */
import type {
  OntologyCompileOptions,
  OntologyDependencyClosure,
  OntologyDependencySnapshot,
  OntologyOntologyDependency,
  OntologyToolDependency,
} from './ontology-types.js';
import {
  ONTOLOGY_ERROR_CODES,
  diagnostic,
  hasErrors,
  pointerJoin,
  type OntologyDiagnostic,
} from './ontology-diagnostics.js';

/** P0-3 M1 ToolRef 白名单（Manager 裁定：仅这 5 个 Tool 逻辑名可用于 ERP 齐套场景）。 */
export const ONTOLOGY_M1_TOOL_REF_ALLOWLIST: readonly string[] = Object.freeze([
  'erp.query_work_order',
  'erp.query_work_order_materials',
  'erp.query_inventory_availability',
  'eaagp.check_kitting',
  'erp.update_work_order_status',
]);

export const ONTOLOGY_TOOL_REF_PATTERN = /^[a-z][a-z0-9]*(?:\.[a-z0-9_-]+)+$/;
export const ONTOLOGY_EXACT_VERSION_PATTERN = /^assetv[._-][A-Za-z0-9][A-Za-z0-9._-]{2,127}$/;
const PROPERTY_REF_PATTERN = /^([A-Z][A-Za-z0-9]*)\.([a-z][A-Za-z0-9]*)$/;
const RULE_OPERATORS = new Set(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'between', 'and', 'or', 'not']);
const ACTION_IO_PRIMITIVES = new Set(['string', 'integer', 'number', 'boolean', 'date', 'datetime', 'enum', 'reference', 'array', 'object']);
const EXACT_VERSION_FORBIDDEN = new Set(['latest', 'stable', 'current', 'head', 'main', '*', 'any', '']);

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function isPlainObject(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 对象 id → 声明（第一次出现为准）。 */
interface ObjectIndexEntry {
  object: Record<string, any>;
  index: number;
  properties: Map<string, Record<string, any>>;
}

function buildObjectIndex(objects: Record<string, any>[]): Map<string, ObjectIndexEntry> {
  const index = new Map<string, ObjectIndexEntry>();
  objects.forEach((object, objectIndex) => {
    const id = text(object?.id);
    if (!id || index.has(id)) return;
    const properties = new Map<string, Record<string, any>>();
    for (const property of Array.isArray(object.properties) ? object.properties : []) {
      const name = text(property?.name);
      if (name && !properties.has(name)) properties.set(name, property);
    }
    index.set(id, { object, index: objectIndex, properties });
  });
  return index;
}

function propertyTypeOf(property: Record<string, any> | undefined): string {
  const type = text(property?.type);
  if (type === 'integer' || type === 'number') return 'number';
  if (type === 'enum') return 'enum';
  if (type === 'date' || type === 'datetime') return 'temporal';
  if (type === 'boolean') return 'boolean';
  if (type === 'reference') return 'string';
  return type || 'unknown';
}

function isExactVersionId(value: unknown): boolean {
  const version = text(value).trim();
  if (!version || EXACT_VERSION_FORBIDDEN.has(version.toLowerCase())) return false;
  return ONTOLOGY_EXACT_VERSION_PATTERN.test(version);
}

// ==================== L2 Semantic ====================

/**
 * L2 语义校验：对象/属性/关系/动作/规则的引用、唯一性、枚举、主键、派生属性、
 * Rule 受控表达式（操作符白名单/属性存在/类型兼容）。
 */
export function validateOntologySemantics(document: Record<string, any>): OntologyDiagnostic[] {
  const diagnostics: OntologyDiagnostic[] = [];
  const fail = (code: string, path: string, message: string) => diagnostics.push(
    diagnostic('SEMANTIC', code, path, message),
  );

  const objects = Array.isArray(document.objects) ? document.objects as Record<string, any>[] : [];
  const relations = Array.isArray(document.relations) ? document.relations as Record<string, any>[] : [];
  const actions = Array.isArray(document.actions) ? document.actions as Record<string, any>[] : [];
  const rules = Array.isArray(document.rules) ? document.rules as Record<string, any>[] : [];

  // ---------- Object / Property ----------
  const seenObjects = new Set<string>();
  objects.forEach((object, objectIndex) => {
    const id = text(object?.id);
    const objectPath = pointerJoin('', 'objects', objectIndex);
    if (seenObjects.has(id)) {
      fail(ONTOLOGY_ERROR_CODES.DUPLICATE_OBJECT_ID, pointerJoin(objectPath, 'id'), `object id "${id}" is duplicated; object ids must be globally unique`);
    } else {
      seenObjects.add(id);
    }

    const propertyNames = new Set<string>();
    const propertyByName = new Map<string, Record<string, any>>();
    const properties = Array.isArray(object?.properties) ? object.properties as Record<string, any>[] : [];
    properties.forEach((property, propertyIndex) => {
      const propertyPath = pointerJoin(objectPath, 'properties', propertyIndex);
      const name = text(property?.name);
      if (propertyNames.has(name)) {
        fail(ONTOLOGY_ERROR_CODES.DUPLICATE_PROPERTY, pointerJoin(propertyPath, 'name'), `property "${name}" is declared more than once on object "${id}"`);
      } else {
        propertyNames.add(name);
        propertyByName.set(name, property);
      }

      if (property?.type === 'enum') {
        const values = property.values;
        if (!Array.isArray(values) || values.length === 0) {
          fail(ONTOLOGY_ERROR_CODES.ENUM_VALUE_INVALID, pointerJoin(propertyPath, 'values'), `enum property "${id}.${name}" must declare a non-empty values[] array`);
        } else {
          const seenValues = new Set<string>();
          values.forEach((value: unknown, valueIndex: number) => {
            const valuePath = pointerJoin(propertyPath, 'values', valueIndex);
            if (typeof value !== 'string' || value.trim() === '') {
              fail(ONTOLOGY_ERROR_CODES.ENUM_VALUE_INVALID, valuePath, `enum values must be non-empty strings (got ${typeof value})`);
              return;
            }
            if (value.length > 200) {
              fail(ONTOLOGY_ERROR_CODES.ENUM_VALUE_INVALID, valuePath, 'enum value must be at most 200 characters');
            }
            if (seenValues.has(value)) {
              fail(ONTOLOGY_ERROR_CODES.ENUM_VALUE_INVALID, valuePath, `enum value "${value}" is duplicated`);
            }
            seenValues.add(value);
          });
        }
      }

      if (property?.type === 'reference') {
        const reference = text(property.reference);
        if (!reference || !buildObjectIdSet(objects).has(reference)) {
          fail(ONTOLOGY_ERROR_CODES.REFERENCE_UNRESOLVED, pointerJoin(propertyPath, 'reference'), `reference property "${id}.${name}" points to unresolved object type "${reference}"`);
        }
      }

      if (property?.derivedBy !== undefined && property?.derived !== true) {
        fail(ONTOLOGY_ERROR_CODES.DERIVED_PROPERTY_INVALID, pointerJoin(propertyPath, 'derivedBy'), `property "${id}.${name}" declares derivedBy without derived: true`);
      }
    });

    // primaryKey：字符串或复合键数组；必须是已声明且 required:true 的属性。
    const primaryKey = object?.primaryKey;
    const keyFields = Array.isArray(primaryKey) ? primaryKey : [primaryKey];
    if (Array.isArray(primaryKey)) {
      if (primaryKey.length < 2) {
        fail(ONTOLOGY_ERROR_CODES.PRIMARY_KEY_INVALID, pointerJoin(objectPath, 'primaryKey'), `compound primaryKey of "${id}" requires at least two properties`);
      }
      if (new Set(primaryKey).size !== primaryKey.length) {
        fail(ONTOLOGY_ERROR_CODES.PRIMARY_KEY_INVALID, pointerJoin(objectPath, 'primaryKey'), `compound primaryKey of "${id}" contains duplicates`);
      }
    }
    keyFields.forEach((field: unknown, keyIndex: number) => {
      const name = typeof field === 'string' ? field : '';
      const keyPath = Array.isArray(primaryKey) ? pointerJoin(objectPath, 'primaryKey', keyIndex) : pointerJoin(objectPath, 'primaryKey');
      if (!name) {
        fail(ONTOLOGY_ERROR_CODES.PRIMARY_KEY_INVALID, keyPath, `primaryKey of "${id}" must be a non-empty property name`);
        return;
      }
      const property = propertyByName.get(name);
      if (!property) {
        fail(ONTOLOGY_ERROR_CODES.PRIMARY_KEY_INVALID, keyPath, `primaryKey property "${name}" of "${id}" is not declared in properties[]`);
        return;
      }
      if (property.required !== true) {
        fail(ONTOLOGY_ERROR_CODES.PRIMARY_KEY_INVALID, keyPath, `primaryKey property "${id}.${name}" must declare required: true`);
      }
    });
  });

  // ---------- Relation ----------
  const objectIds = buildObjectIdSet(objects);
  const seenRelations = new Set<string>();
  relations.forEach((relation, relationIndex) => {
    const relationPath = pointerJoin('', 'relations', relationIndex);
    const id = text(relation?.id);
    if (seenRelations.has(id)) {
      fail(ONTOLOGY_ERROR_CODES.DUPLICATE_RELATION_ID, pointerJoin(relationPath, 'id'), `relation id "${id}" is duplicated`);
    } else {
      seenRelations.add(id);
    }
    for (const endpoint of ['from', 'to'] as const) {
      const target = text(relation?.[endpoint]);
      if (!objectIds.has(target)) {
        fail(ONTOLOGY_ERROR_CODES.RELATION_ENDPOINT_UNRESOLVED, pointerJoin(relationPath, endpoint), `relation "${id}" ${endpoint} references unresolved object type "${target}"`);
      }
    }
  });

  // ---------- Action ----------
  const actionToolRefs = new Set<string>();
  const seenActions = new Set<string>();
  actions.forEach((action, actionIndex) => {
    const actionPath = pointerJoin('', 'actions', actionIndex);
    const id = text(action?.id);
    if (seenActions.has(id)) {
      fail(ONTOLOGY_ERROR_CODES.DUPLICATE_ACTION_ID, pointerJoin(actionPath, 'id'), `action id "${id}" is duplicated`);
    } else {
      seenActions.add(id);
    }
    const target = text(action?.target);
    if (!objectIds.has(target)) {
      fail(ONTOLOGY_ERROR_CODES.ACTION_TARGET_UNRESOLVED, pointerJoin(actionPath, 'target'), `action "${id}" target "${target}" is not a declared object type`);
    }
    const toolRef = text(action?.toolRef);
    if (!toolRef || !ONTOLOGY_TOOL_REF_PATTERN.test(toolRef) || toolRef.length > 200) {
      fail(ONTOLOGY_ERROR_CODES.TOOL_REF_INVALID, pointerJoin(actionPath, 'toolRef'), `action "${id}" toolRef "${toolRef}" must match ${ONTOLOGY_TOOL_REF_PATTERN}`);
    } else {
      actionToolRefs.add(toolRef);
    }
    const outputs = Array.isArray(action?.output) ? action.output as unknown[] : [];
    outputs.forEach((entry, outputIndex) => {
      const name = text(entry);
      const base = name.endsWith('[]') ? name.slice(0, -2) : name;
      if (!objectIds.has(base) && !ACTION_IO_PRIMITIVES.has(base)) {
        fail(ONTOLOGY_ERROR_CODES.ACTION_IO_INVALID, pointerJoin(actionPath, 'output', outputIndex), `action "${id}" output "${name}" references an unknown object/primitive type`);
      }
    });
  });

  // ---------- M1-A derived property（先收集 Action.toolRef 再校验） ----------
  objects.forEach((object, objectIndex) => {
    const id = text(object?.id);
    const properties = Array.isArray(object?.properties) ? object.properties as Record<string, any>[] : [];
    properties.forEach((property, propertyIndex) => {
      if (property?.derived !== true) return;
      const propertyPath = pointerJoin('', 'objects', objectIndex, 'properties', propertyIndex);
      const derivedBy = text(property?.derivedBy);
      if (!derivedBy) {
        fail(ONTOLOGY_ERROR_CODES.DERIVED_PROPERTY_INVALID, pointerJoin(propertyPath, 'derivedBy'), `derived property "${id}.${text(property?.name)}" must declare derivedBy (ToolRef of the computing Action)`);
        return;
      }
      if (!ONTOLOGY_TOOL_REF_PATTERN.test(derivedBy)) {
        fail(ONTOLOGY_ERROR_CODES.DERIVED_PROPERTY_INVALID, pointerJoin(propertyPath, 'derivedBy'), `derived property "${id}.${text(property?.name)}" derivedBy "${derivedBy}" is not a valid ToolRef`);
        return;
      }
      if (!actionToolRefs.has(derivedBy)) {
        fail(ONTOLOGY_ERROR_CODES.DERIVED_PROPERTY_INVALID, pointerJoin(propertyPath, 'derivedBy'), `derived property "${id}.${text(property?.name)}" derivedBy "${derivedBy}" is not declared as an Action.toolRef in this ontology`);
      }
    });
  });

  // ---------- Rule ----------
  const seenRules = new Set<string>();
  rules.forEach((rule, ruleIndex) => {
    const rulePath = pointerJoin('', 'rules', ruleIndex);
    const id = text(rule?.id);
    if (seenRules.has(id)) {
      fail(ONTOLOGY_ERROR_CODES.DUPLICATE_RULE_ID, pointerJoin(rulePath, 'id'), `rule id "${id}" is duplicated`);
    } else {
      seenRules.add(id);
    }
    const context: ExpressionContext = {
      objectIndex: buildObjectIndex(objects),
      objectIds,
      fail,
    };
    validateExpression(rule?.expression, pointerJoin(rulePath, 'expression'), context);
  });

  return diagnostics;
}

function buildObjectIdSet(objects: Record<string, any>[]): Set<string> {
  const ids = new Set<string>();
  for (const object of objects) {
    const id = text(object?.id);
    if (id) ids.add(id);
  }
  return ids;
}

interface ExpressionContext {
  objectIndex: Map<string, ObjectIndexEntry>;
  objectIds: Set<string>;
  fail: (code: string, path: string, message: string) => void;
}

interface OperandInfo {
  type: string;
  resolved: boolean;
}

interface ExpressionInfo {
  type: 'boolean';
  resolved: boolean;
}

const EXPRESSION_KEYS: Record<string, readonly string[]> = {
  and: ['op', 'operands'],
  or: ['op', 'operands'],
  not: ['op', 'operand'],
  in: ['op', 'left', 'right'],
  between: ['op', 'left', 'right'],
};

function allowedKeys(op: string): readonly string[] {
  return EXPRESSION_KEYS[op] ?? ['op', 'left', 'right'];
}

function validateExpression(expression: unknown, path: string, context: ExpressionContext): ExpressionInfo {
  if (!isPlainObject(expression)) {
    context.fail(ONTOLOGY_ERROR_CODES.RULE_EXPRESSION_INVALID, path, 'rule expression must be an object');
    return { type: 'boolean', resolved: false };
  }
  const op = text(expression.op);
  if (!op) {
    context.fail(ONTOLOGY_ERROR_CODES.RULE_EXPRESSION_INVALID, pointerJoin(path, 'op'), 'rule expression requires a string "op"');
    return { type: 'boolean', resolved: false };
  }
  if (!RULE_OPERATORS.has(op)) {
    context.fail(ONTOLOGY_ERROR_CODES.RULE_OPERATOR_UNSUPPORTED, pointerJoin(path, 'op'), `rule operator "${op}" is not supported (allowed: ${[...RULE_OPERATORS].join('/')}); M1-A uses derived properties instead of aggregate functions`);
    return { type: 'boolean', resolved: false };
  }

  const allowed = allowedKeys(op);
  for (const key of Object.keys(expression)) {
    if (!allowed.includes(key)) {
      context.fail(ONTOLOGY_ERROR_CODES.RULE_EXPRESSION_INVALID, pointerJoin(path, key), `operator "${op}" does not allow key "${key}"`);
    }
  }

  if (op === 'and' || op === 'or') {
    const operands = expression.operands;
    if (!Array.isArray(operands) || operands.length === 0) {
      context.fail(ONTOLOGY_ERROR_CODES.RULE_EXPRESSION_INVALID, pointerJoin(path, 'operands'), `operator "${op}" requires a non-empty operands[] array`);
      return { type: 'boolean', resolved: false };
    }
    let resolved = true;
    operands.forEach((operand: unknown, index: number) => {
      if (!isPlainObject(operand)) {
        context.fail(ONTOLOGY_ERROR_CODES.RULE_EXPRESSION_INVALID, pointerJoin(path, 'operands', index), `operand of "${op}" must be a nested expression object`);
        resolved = false;
        return;
      }
      const info = validateExpression(operand, pointerJoin(path, 'operands', index), context);
      resolved = resolved && info.resolved;
    });
    return { type: 'boolean', resolved };
  }

  if (op === 'not') {
    if (!isPlainObject(expression.operand)) {
      context.fail(ONTOLOGY_ERROR_CODES.RULE_EXPRESSION_INVALID, pointerJoin(path, 'operand'), 'operator "not" requires a nested operand expression object');
      return { type: 'boolean', resolved: false };
    }
    const info = validateExpression(expression.operand, pointerJoin(path, 'operand'), context);
    return { type: 'boolean', resolved: info.resolved };
  }

  // binary / in / between
  if (!Object.prototype.hasOwnProperty.call(expression, 'left')) {
    context.fail(ONTOLOGY_ERROR_CODES.RULE_EXPRESSION_INVALID, pointerJoin(path, 'left'), `operator "${op}" requires "left"`);
    return { type: 'boolean', resolved: false };
  }
  const left = validateOperand(expression.left, pointerJoin(path, 'left'), context);

  if (op === 'in' || op === 'between') {
    const right = expression.right;
    if (!Array.isArray(right)) {
      context.fail(ONTOLOGY_ERROR_CODES.RULE_EXPRESSION_INVALID, pointerJoin(path, 'right'), `operator "${op}" requires an array literal on the right`);
      return { type: 'boolean', resolved: false };
    }
    if (op === 'between' && right.length !== 2) {
      context.fail(ONTOLOGY_ERROR_CODES.RULE_EXPRESSION_INVALID, pointerJoin(path, 'right'), 'operator "between" requires exactly two bounds');
    }
    if (op === 'in' && right.length === 0) {
      context.fail(ONTOLOGY_ERROR_CODES.RULE_EXPRESSION_INVALID, pointerJoin(path, 'right'), 'operator "in" requires a non-empty array');
    }
    let resolved = left.resolved;
    right.forEach((element: unknown, index: number) => {
      const info = validateOperand(element, pointerJoin(path, 'right', index), context);
      resolved = resolved && info.resolved;
      if (left.resolved && info.resolved && !compatibleEquality(left.type, info.type)) {
        context.fail(ONTOLOGY_ERROR_CODES.RULE_TYPE_MISMATCH, pointerJoin(path, 'right', index), `"${op}" element type ${info.type} is not comparable with left type ${left.type}`);
      }
    });
    return { type: 'boolean', resolved };
  }

  if (!Object.prototype.hasOwnProperty.call(expression, 'right')) {
    context.fail(ONTOLOGY_ERROR_CODES.RULE_EXPRESSION_INVALID, pointerJoin(path, 'right'), `operator "${op}" requires "right"`);
    return { type: 'boolean', resolved: false };
  }
  const right = validateOperand(expression.right, pointerJoin(path, 'right'), context);
  if (left.resolved && right.resolved) {
    if (op === 'eq' || op === 'neq') {
      if (!compatibleEquality(left.type, right.type)) {
        context.fail(ONTOLOGY_ERROR_CODES.RULE_TYPE_MISMATCH, pointerJoin(path, 'right'), `"${op}" cannot compare ${left.type} with ${right.type}`);
      }
    } else if (!compatibleOrdering(left.type, right.type)) {
      context.fail(ONTOLOGY_ERROR_CODES.RULE_TYPE_MISMATCH, pointerJoin(path, 'right'), `"${op}" requires comparable ordered types (got ${left.type} vs ${right.type})`);
    }
  }
  return { type: 'boolean', resolved: left.resolved && right.resolved };
}

function validateOperand(operand: unknown, path: string, context: ExpressionContext): OperandInfo {
  if (typeof operand === 'string') {
    if (PROPERTY_REF_PATTERN.test(operand)) {
      const [, objectId, propertyName] = operand.match(PROPERTY_REF_PATTERN) as RegExpMatchArray;
      const entry = context.objectIndex.get(objectId);
      if (!entry) {
        context.fail(ONTOLOGY_ERROR_CODES.PROPERTY_REF_UNRESOLVED, path, `rule operand references unresolved object type "${objectId}"`);
        return { type: 'unknown', resolved: false };
      }
      const property = entry.properties.get(propertyName);
      if (!property) {
        context.fail(ONTOLOGY_ERROR_CODES.PROPERTY_REF_UNRESOLVED, path, `rule operand references unresolved property "${operand}"`);
        return { type: 'unknown', resolved: false };
      }
      if (property.derived === true && !text(property.derivedBy)) {
        context.fail(ONTOLOGY_ERROR_CODES.DERIVED_PROPERTY_INVALID, path, `rule operand "${operand}" is derived but has no derivedBy`);
        return { type: propertyTypeOf(property), resolved: false };
      }
      return { type: propertyTypeOf(property), resolved: true };
    }
    if (/[()]/.test(operand)) {
      context.fail(ONTOLOGY_ERROR_CODES.RULE_OPERATOR_UNSUPPORTED, path, `function/aggregate expression "${operand}" is not supported; declare a derived property computed by a Tool (M1-A)`);
      return { type: 'unknown', resolved: false };
    }
    return { type: 'string', resolved: true };
  }
  if (typeof operand === 'number') return { type: 'number', resolved: true };
  if (typeof operand === 'boolean') return { type: 'boolean', resolved: true };
  if (operand === null) {
    context.fail(ONTOLOGY_ERROR_CODES.RULE_EXPRESSION_INVALID, path, 'null literals are not supported in M1 rule expressions');
    return { type: 'unknown', resolved: false };
  }
  if (isPlainObject(operand)) {
    if (typeof operand.op === 'string') {
      const info = validateExpression(operand, path, context);
      return { type: 'boolean', resolved: info.resolved };
    }
    context.fail(ONTOLOGY_ERROR_CODES.RULE_EXPRESSION_INVALID, path, 'object operands are only allowed as nested expressions with "op"');
    return { type: 'unknown', resolved: false };
  }
  context.fail(ONTOLOGY_ERROR_CODES.RULE_EXPRESSION_INVALID, path, `unsupported operand of type ${Array.isArray(operand) ? 'array' : typeof operand}`);
  return { type: 'unknown', resolved: false };
}

function compatibleEquality(left: string, right: string): boolean {
  if (left === 'unknown' || right === 'unknown') return true;
  if (left === right) return true;
  const scalarLike = new Set(['string', 'enum', 'temporal']);
  return scalarLike.has(left) && scalarLike.has(right);
}

function compatibleOrdering(left: string, right: string): boolean {
  if (left === 'unknown' || right === 'unknown') return false;
  if (left === 'temporal' && right === 'string') return true;
  if (left === 'string' && right === 'temporal') return true;
  if (left === 'enum' && right === 'string') return true;
  if (left === 'string' && right === 'enum') return true;
  return left === right && ['number', 'string', 'temporal', 'enum'].includes(left);
}

// ==================== L3 Dependency ====================

interface DependencyOrigin<T> {
  dependency: T;
  path: string;
}

export interface DependencyValidationResult {
  diagnostics: OntologyDiagnostic[];
  closure: OntologyDependencyClosure;
  toolRefs: string[];
}

/**
 * L3 依赖校验：
 *   - Action.toolRef 必须在依赖中绑定（N-02/N-13）；
 *   - 依赖必须使用精确 versionId（N-11），跨租户默认拒绝（N-10）；
 *   - Ontology 导入图禁止成环（N-12）；
 *   - 白名单（P0-3 M1）之外的已绑定 ToolRef 拒绝。
 */
export function validateOntologyDependencies(
  document: Record<string, any>,
  options: OntologyCompileOptions = {},
): DependencyValidationResult {
  const diagnostics: OntologyDiagnostic[] = [];
  const fail = (code: string, path: string, message: string) => diagnostics.push(
    diagnostic('DEPENDENCY', code, path, message),
  );

  const declared = isPlainObject(document.dependencies) ? document.dependencies as Record<string, any> : {};
  const snapshot: OntologyDependencySnapshot = options.dependencySnapshot ?? {};
  const rootTenant = text(options.tenantId)
    || text(declared.tenantId)
    || text(snapshot.tenantId)
    || 'platform';

  if (text(declared.tenantId) && text(options.tenantId) && text(declared.tenantId) !== text(options.tenantId)) {
    fail(ONTOLOGY_ERROR_CODES.CROSS_TENANT_DEPENDENCY, pointerJoin('', 'dependencies', 'tenantId'), `ontology dependency tenant "${declared.tenantId}" does not match caller tenant "${options.tenantId}"`);
  }
  if (text(snapshot.tenantId) && text(snapshot.tenantId) !== rootTenant) {
    fail(ONTOLOGY_ERROR_CODES.CROSS_TENANT_DEPENDENCY, pointerJoin('', 'dependenciesSnapshot', 'tenantId'), `dependency snapshot tenant "${snapshot.tenantId}" does not match caller tenant "${rootTenant}"`);
  }

  const toolOrigins: Array<DependencyOrigin<OntologyToolDependency>> = [];
  (Array.isArray(declared.tools) ? declared.tools : []).forEach((dependency: OntologyToolDependency, index: number) => {
    toolOrigins.push({ dependency, path: pointerJoin('', 'dependencies', 'tools', index) });
  });
  (Array.isArray(snapshot.tools) ? snapshot.tools : []).forEach((dependency: OntologyToolDependency, index: number) => {
    toolOrigins.push({ dependency, path: pointerJoin('', 'dependenciesSnapshot', 'tools', index) });
  });

  const toolByRef = new Map<string, DependencyOrigin<OntologyToolDependency>>();
  for (const origin of toolOrigins) {
    const dependency = origin.dependency ?? {} as OntologyToolDependency;
    const toolRef = text(dependency.toolRef);
    if (!toolRef || !ONTOLOGY_TOOL_REF_PATTERN.test(toolRef)) {
      fail(ONTOLOGY_ERROR_CODES.DEPENDENCY_INVALID, pointerJoin(origin.path, 'toolRef'), `tool dependency toolRef "${toolRef}" is not a valid ToolRef`);
    }
    if (!isExactVersionId(dependency.versionId)) {
      fail(ONTOLOGY_ERROR_CODES.EXACT_DEPENDENCY_REQUIRED, pointerJoin(origin.path, 'versionId'), `tool dependency "${toolRef}" must pin an exact versionId (latest/stable or malformed "${text(dependency.versionId)}" is rejected)`);
    }
    const tenant = text(dependency.tenantId) || rootTenant;
    if (tenant !== rootTenant) {
      fail(ONTOLOGY_ERROR_CODES.CROSS_TENANT_DEPENDENCY, pointerJoin(origin.path, dependency.tenantId ? 'tenantId' : 'assetId'), `tool dependency "${toolRef}" belongs to tenant "${tenant}", not "${rootTenant}"`);
    }
    if (toolRef) toolByRef.set(toolRef, origin);
  }

  // Action → Tool 绑定 + 白名单（绑定先于白名单：未绑定统一报 UNBOUND，符合 N-02/N-13）。
  const allowlist = options.toolRefAllowlist ?? ONTOLOGY_M1_TOOL_REF_ALLOWLIST;
  const actions = Array.isArray(document.actions) ? document.actions as Record<string, any>[] : [];
  actions.forEach((action, actionIndex) => {
    const toolRef = text(action?.toolRef);
    if (!toolRef || !ONTOLOGY_TOOL_REF_PATTERN.test(toolRef)) return; // L2 already reported ONT_TOOL_REF_INVALID
    const origin = toolByRef.get(toolRef);
    if (!origin) {
      fail(ONTOLOGY_ERROR_CODES.TOOL_REF_UNBOUND, pointerJoin('', 'actions', actionIndex, 'toolRef'), `action "${text(action?.id)}" toolRef "${toolRef}" is not bound to a Tool dependency (declaration is not authorization)`);
      return;
    }
    if (!allowlist.includes(toolRef)) {
      fail(ONTOLOGY_ERROR_CODES.TOOL_REF_NOT_ALLOWED, pointerJoin('', 'actions', actionIndex, 'toolRef'), `toolRef "${toolRef}" is not in the M1 ToolRef allowlist`);
    }
  });

  // ---------- Ontology imports / cycle ----------
  const ontologyOrigins: Array<DependencyOrigin<OntologyOntologyDependency>> = [];
  (Array.isArray(declared.ontologies) ? declared.ontologies : []).forEach((dependency: OntologyOntologyDependency, index: number) => {
    ontologyOrigins.push({ dependency, path: pointerJoin('', 'dependencies', 'ontologies', index) });
  });
  (Array.isArray(snapshot.ontologies) ? snapshot.ontologies : []).forEach((dependency: OntologyOntologyDependency, index: number) => {
    ontologyOrigins.push({ dependency, path: pointerJoin('', 'dependenciesSnapshot', 'ontologies', index) });
  });

  const rootAssetId = text(options.assetId) || `ontology.${text(document.metadata?.name) || 'unknown'}`;
  interface GraphNode {
    imports: string[];
    path: string;
    versionId: string;
  }
  const graph = new Map<string, GraphNode>();
  graph.set(rootAssetId, {
    imports: ontologyOrigins.map((origin) => text(origin.dependency?.assetId)).filter(Boolean),
    path: pointerJoin('', 'dependencies', 'ontologies'),
    versionId: '',
  });

  for (const origin of ontologyOrigins) {
    const dependency = origin.dependency ?? {} as OntologyOntologyDependency;
    const assetId = text(dependency.assetId);
    if (!assetId) {
      fail(ONTOLOGY_ERROR_CODES.DEPENDENCY_INVALID, pointerJoin(origin.path, 'assetId'), 'ontology dependency assetId must be a non-empty string');
      continue;
    }
    if (!isExactVersionId(dependency.versionId)) {
      fail(ONTOLOGY_ERROR_CODES.EXACT_DEPENDENCY_REQUIRED, pointerJoin(origin.path, 'versionId'), `ontology dependency "${assetId}" must pin an exact versionId (latest/stable or malformed "${text(dependency.versionId)}" is rejected)`);
    }
    const tenant = text(dependency.tenantId) || rootTenant;
    if (tenant !== rootTenant) {
      fail(ONTOLOGY_ERROR_CODES.CROSS_TENANT_DEPENDENCY, pointerJoin(origin.path, dependency.tenantId ? 'tenantId' : 'assetId'), `ontology dependency "${assetId}" belongs to tenant "${tenant}", not "${rootTenant}"`);
    }
    const imports = Array.isArray(dependency.imports)
      ? dependency.imports.map((item) => text(item)).filter(Boolean)
      : [];
    const existing = graph.get(assetId);
    if (existing) {
      existing.imports = [...new Set([...existing.imports, ...imports])];
    } else {
      graph.set(assetId, { imports, path: pointerJoin(origin.path, 'imports'), versionId: text(dependency.versionId) });
    }
    if (imports.includes(rootAssetId)) {
      graph.get(rootAssetId)!.imports = [...new Set([...graph.get(rootAssetId)!.imports, rootAssetId])];
    }
  }

  const cycle = findCycle(rootAssetId, graph);
  if (cycle) {
    fail(ONTOLOGY_ERROR_CODES.DEPENDENCY_CYCLE, cycle.path, `ontology dependency cycle detected: ${cycle.chain.join(' -> ')}`);
  }

  const closure: OntologyDependencyClosure = {
    toolVersionIds: [...new Set(toolOrigins.map((origin) => text(origin.dependency?.versionId)).filter(isExactVersionId))].sort(),
    ontologyVersionIds: [...new Set(ontologyOrigins.map((origin) => text(origin.dependency?.versionId)).filter(isExactVersionId))].sort(),
  };
  const toolRefs = [...new Set(actions.map((action) => text(action?.toolRef)).filter(Boolean))].sort();

  return { diagnostics, closure, toolRefs };
}

function findCycle(root: string, graph: Map<string, { imports: string[]; path: string; versionId: string }>): { path: string; chain: string[] } | null {
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];

  const visit = (node: string): { path: string; chain: string[] } | null => {
    color.set(node, 1);
    stack.push(node);
    const entry = graph.get(node);
    for (const next of entry?.imports ?? []) {
      const state = color.get(next) ?? 0;
      if (state === 1) {
        const start = stack.indexOf(next);
        const chain = [...stack.slice(start >= 0 ? start : 0), next];
        const path = entry?.path ?? pointerJoin('', 'dependencies', 'ontologies');
        return { path, chain };
      }
      if (state === 0) {
        const result = visit(next);
        if (result) return result;
      }
    }
    color.set(node, 2);
    stack.pop();
    return null;
  };

  return visit(root);
}

// ==================== L4 Ready ====================

export interface ReadinessInput {
  counts: { objects: number; properties: number; relations: number; actions: number; rules: number };
  compiledBytes: number;
  compiledDigest: string;
  recomputedDigest: string;
  contentDigest: string;
  limits?: { compiledBytes?: number; maxObjects?: number; maxRules?: number; maxRelations?: number; maxActions?: number };
}

/**
 * L4 READY_FOR_BUILD：编译产物有界、digest 自洽、content_digest = compiledDigest。
 * 只有 L1/L2/L3 全 PASS 时才进入；失败返回 BUILD 阶段诊断。
 */
export function checkOntologyReadiness(input: ReadinessInput): OntologyDiagnostic[] {
  const diagnostics: OntologyDiagnostic[] = [];
  const fail = (code: string, path: string, message: string) => diagnostics.push(
    diagnostic('BUILD', code, path, message),
  );
  const limits = input.limits ?? {};
  const compiledLimit = limits.compiledBytes ?? 1048576;

  if (input.compiledBytes > compiledLimit) {
    fail(ONTOLOGY_ERROR_CODES.COMPILED_TOO_LARGE, '/', `compiled ontology is ${input.compiledBytes} bytes, exceeding the limit of ${compiledLimit} bytes`);
  }
  if (Number.isInteger(limits.maxObjects) && input.counts.objects > (limits.maxObjects as number)) {
    fail(ONTOLOGY_ERROR_CODES.READY_CHECK_FAILED, '/counts/objects', `ontology declares ${input.counts.objects} objects, exceeding the limit of ${limits.maxObjects}`);
  }
  if (Number.isInteger(limits.maxRules) && input.counts.rules > (limits.maxRules as number)) {
    fail(ONTOLOGY_ERROR_CODES.READY_CHECK_FAILED, '/counts/rules', `ontology declares ${input.counts.rules} rules, exceeding the limit of ${limits.maxRules}`);
  }
  if (Number.isInteger(limits.maxRelations) && input.counts.relations > (limits.maxRelations as number)) {
    fail(ONTOLOGY_ERROR_CODES.READY_CHECK_FAILED, '/counts/relations', `ontology declares ${input.counts.relations} relations, exceeding the limit of ${limits.maxRelations}`);
  }
  if (Number.isInteger(limits.maxActions) && input.counts.actions > (limits.maxActions as number)) {
    fail(ONTOLOGY_ERROR_CODES.READY_CHECK_FAILED, '/counts/actions', `ontology declares ${input.counts.actions} actions, exceeding the limit of ${limits.maxActions}`);
  }
  if (input.compiledDigest !== input.recomputedDigest) {
    fail(ONTOLOGY_ERROR_CODES.COMPILED_DIGEST_MISMATCH, '/', `compiledDigest ${input.compiledDigest} does not match recomputed digest ${input.recomputedDigest}`);
  }
  if (input.contentDigest !== input.compiledDigest) {
    fail(ONTOLOGY_ERROR_CODES.COMPILED_DIGEST_MISMATCH, '/contentDigest', `content_digest ${input.contentDigest} must equal compiledDigest ${input.compiledDigest}`);
  }
  return diagnostics;
}

export { hasErrors };
