// PR-A Phase 1 MVP：纯内存确定性内置算子（6 白名单）与 CONDITION_BRANCH 布尔求值器。
// - 零 I/O、零网络、零 eval/Function、零原型链访问；
// - CONDITION_BRANCH 输出形状严格冻结为 { matched: boolean, operator: "<op>" }（无原始业务值泄露）。
import {
  DAG_BUILTIN_OPERATORS,
  DAG_CONDITION_OPERATORS,
  DAG_ERROR_CODES,
  canonicalJson,
  readSafeFieldPath,
  validateFieldPath,
} from './dag-schema.mjs';

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function dagError(code, message, details = {}) {
  const error = new Error(message);
  error.code = code;
  error.details = details;
  return error;
}

function compareValues(op, left, right) {
  switch (op) {
    case 'exists':
      return left !== undefined && left !== null;
    case 'eq':
      return canonicalJson(left) === canonicalJson(right);
    case 'ne':
      return canonicalJson(left) !== canonicalJson(right);
    case 'gt':
      return typeof left === 'number' && typeof right === 'number' && left > right;
    case 'gte':
      return typeof left === 'number' && typeof right === 'number' && left >= right;
    case 'lt':
      return typeof left === 'number' && typeof right === 'number' && left < right;
    case 'lte':
      return typeof left === 'number' && typeof right === 'number' && left <= right;
    case 'in': {
      if (!Array.isArray(right)) return false;
      const target = canonicalJson(left);
      return right.some((item) => canonicalJson(item) === target);
    }
    default:
      throw dagError(DAG_ERROR_CODES.DAG_INVALID_EXPRESSION, `Unsupported condition operator "${op}"`, { op });
  }
}

/**
 * CONDITION_BRANCH 求值（R-02 契约冻结）：
 * 仅返回 { matched: boolean, operator: "<op>" }，绝不包含原始业务值。
 */
export function evaluateCondition(condition, resolvedLeft) {
  if (!condition || !DAG_CONDITION_OPERATORS.includes(condition.op)) {
    throw dagError(DAG_ERROR_CODES.DAG_INVALID_EXPRESSION, 'Invalid condition specification');
  }
  const matched = Boolean(compareValues(condition.op, resolvedLeft, condition.right));
  return Object.freeze({ matched, operator: condition.op });
}

function safeFieldRead(item, fieldPath) {
  const parsed = validateFieldPath(fieldPath);
  if (!parsed.ok) {
    throw dagError(DAG_ERROR_CODES.DAG_REF_PATH_INVALID, `Unsafe field path "${fieldPath}"`, { fieldPath });
  }
  return readSafeFieldPath(item, parsed.segments);
}

function projectObject(obj, fields) {
  if (!isPlainObject(obj)) return {};
  const result = {};
  for (const field of fields) {
    const val = safeFieldRead(obj, field);
    if (val !== undefined) result[field] = structuredClone(val);
  }
  return result;
}

function opJsonProject(inputs, params = {}) {
  const fields = Array.isArray(params.fields) ? params.fields : [];
  if (!fields.length || !fields.every((f) => typeof f === 'string')) {
    throw dagError(DAG_ERROR_CODES.DAG_INVALID_EXPRESSION, 'json.project requires params.fields string array');
  }
  const source = Object.prototype.hasOwnProperty.call(inputs, 'source') ? inputs.source : inputs;
  if (Array.isArray(source)) {
    return source.map((row) => projectObject(row, fields));
  }
  return projectObject(source, fields);
}

function opJsonFilter(inputs, params = {}) {
  const items = Array.isArray(inputs.items) ? inputs.items : (Array.isArray(inputs.source) ? inputs.source : null);
  if (!items) {
    throw dagError(DAG_ERROR_CODES.DAG_INVALID_EXPRESSION, 'json.filter requires inputs.items array');
  }
  const { field, op, value } = params;
  if (typeof field !== 'string' || !DAG_CONDITION_OPERATORS.includes(op)) {
    throw dagError(DAG_ERROR_CODES.DAG_INVALID_EXPRESSION, 'json.filter requires valid params.field and params.op');
  }
  return items
    .filter((row) => compareValues(op, safeFieldRead(row, field), value))
    .map((row) => structuredClone(row));
}

function opJsonMerge(inputs, params = {}) {
  const sortedKeys = Object.keys(inputs).sort();
  if (params.mode === 'assign') {
    const merged = {};
    for (const key of sortedKeys) {
      const value = inputs[key];
      if (isPlainObject(value)) {
        for (const innerKey of Object.keys(value).sort()) {
          merged[innerKey] = structuredClone(value[innerKey]);
        }
      }
    }
    return merged;
  }
  const out = {};
  for (const key of sortedKeys) {
    out[key] = inputs[key] === undefined ? null : structuredClone(inputs[key]);
  }
  return out;
}

function opTableAggregate(inputs, params = {}) {
  const rows = Array.isArray(inputs.rows) ? inputs.rows : (Array.isArray(inputs.items) ? inputs.items : null);
  if (!rows) {
    throw dagError(DAG_ERROR_CODES.DAG_INVALID_EXPRESSION, 'table.aggregate requires inputs.rows array');
  }
  const groupBy = typeof params.groupBy === 'string' && params.groupBy ? params.groupBy : null;
  const sumField = typeof params.sumField === 'string' && params.sumField ? params.sumField : null;
  const groups = new Map();

  for (const row of rows) {
    const groupKey = groupBy ? String(safeFieldRead(row, groupBy) ?? '') : '__all__';
    let bucket = groups.get(groupKey);
    if (!bucket) {
      bucket = { key: groupKey, count: 0, sum: 0, min: null, max: null };
      groups.set(groupKey, bucket);
    }
    bucket.count += 1;
    if (sumField) {
      const n = Number(safeFieldRead(row, sumField));
      if (Number.isFinite(n)) {
        bucket.sum += n;
        bucket.min = bucket.min === null ? n : Math.min(bucket.min, n);
        bucket.max = bucket.max === null ? n : Math.max(bucket.max, n);
      }
    }
  }

  const ordered = [...groups.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  if (!groupBy) {
    const single = ordered[0] ?? { count: 0, sum: 0, min: null, max: null };
    return {
      totalRows: rows.length,
      count: single.count,
      ...(sumField ? { sum: single.sum, min: single.min, max: single.max } : {}),
    };
  }
  return {
    totalRows: rows.length,
    groups: ordered.map((g) => ({
      [groupBy]: g.key,
      count: g.count,
      ...(sumField ? { sum: g.sum, min: g.min, max: g.max } : {}),
    })),
  };
}

function opKittingSummarize(inputs) {
  const reportDate = typeof inputs.reportDate === 'string' ? inputs.reportDate : null;
  const kitting = isPlainObject(inputs.kitting) ? inputs.kitting : {};
  const shortageListRaw = Array.isArray(inputs.shortageMaterials)
    ? inputs.shortageMaterials
    : (Array.isArray(inputs.shortageMaterials?.items)
      ? inputs.shortageMaterials.items
      : (Array.isArray(inputs.shortageMaterials?.materials) ? inputs.shortageMaterials.materials : []));

  const rawShortageCount = Number(kitting.shortageCount);
  const shortageCount = Number.isFinite(rawShortageCount)
    ? rawShortageCount
    : (Array.isArray(kitting.shortages) ? kitting.shortages.length : shortageListRaw.length);
  const hasShortage = typeof inputs.hasShortage === 'boolean' ? inputs.hasShortage : shortageCount > 0;

  const shortageItems = shortageListRaw
    .map((item) => (isPlainObject(item) ? structuredClone(item) : { value: item }))
    .sort((a, b) => canonicalJson(a).localeCompare(canonicalJson(b)));

  return {
    reportDate,
    workOrderNo: kitting.workOrderNo ?? null,
    ready: !hasShortage && shortageCount === 0,
    hasShortage,
    shortageCount,
    shortageMaterialsIncluded: inputs.shortageMaterials !== null && inputs.shortageMaterials !== undefined,
    shortageItems,
    status: hasShortage ? 'SHORTAGE' : 'READY',
  };
}

function opTemplateFormatMarkdown(inputs, params = {}) {
  const template = typeof params.template === 'string' ? params.template : '';
  if (!template || template.length > 4096) {
    throw dagError(DAG_ERROR_CODES.DAG_INVALID_EXPRESSION, 'template.format_markdown requires non-empty params.template <= 4096 chars');
  }
  const rendered = template.replace(/\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g, (_match, expr) => {
    const val = safeFieldRead(inputs, expr);
    if (val === undefined || val === null) return '';
    if (typeof val === 'object') return canonicalJson(val);
    return String(val);
  });
  return { markdown: rendered };
}

const OPERATOR_HANDLERS = Object.freeze({
  'json.project': opJsonProject,
  'json.filter': opJsonFilter,
  'json.merge': opJsonMerge,
  'table.aggregate': opTableAggregate,
  'kitting.summarize': opKittingSummarize,
  'template.format_markdown': opTemplateFormatMarkdown,
});

/** 执行白名单内置纯内存算子。 */
export function runBuiltinTransform(operator, resolvedInputs, params = {}) {
  if (!DAG_BUILTIN_OPERATORS.includes(operator) || !Object.prototype.hasOwnProperty.call(OPERATOR_HANDLERS, operator)) {
    throw dagError(DAG_ERROR_CODES.DAG_TRANSFORM_OPERATOR_UNSUPPORTED, `Unsupported builtin transform operator "${String(operator)}"`, { operator });
  }
  const safeInputs = isPlainObject(resolvedInputs) ? resolvedInputs : {};
  const safeParams = isPlainObject(params) ? params : {};
  return OPERATOR_HANDLERS[operator](safeInputs, safeParams);
}
