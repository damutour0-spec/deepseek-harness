// PR-A Phase 1 MVP（Owner item 289 / G-S2 PASS Rev 2）：
// DAG Plan JSON Schema（eaagp.dag-plan/v1）与纯函数静态校验器。
//
// 硬约束（OD-01..08 & R-02/R-03/R-04/R-06）：
// - 零外部 npm 依赖，100% 纯函数确定性校验；
// - Phase 1 仅支持 3 类节点：MCP_TOOL_CALL / BUILTIN_TRANSFORM / CONDITION_BRANCH（无 RUNTIME_RESOLVE）；
// - Phase 1 纯只读锁死：仅允许 5 个只读 MCP 工具（ERP 4 只读 + QMS 1 只读），无条件拒绝写工具；
// - MVP 仅允许 fallbackPolicy=FAIL_CLOSED 与 onError=FAIL_DAG（无 CONTINUE_WITH_NULL）；
// - 严格校验 Plan 体积（<=64KiB）、Schema 受控子集（<=16KiB, 深度<=6, ReDoS 防护）、
//   Kahn 无环、传递前驱闭包、when 分支闭包、outputBinding 非条件存在性、$ref 防原型污染与预算硬上限。
import { createHash } from 'node:crypto';

export const DAG_PLAN_SCHEMA_VERSION = 'eaagp.dag-plan/v1';
export const DAG_ROUTING_DECISION_SCHEMA_VERSION = 'eaagp.dag-routing-decision/v1';
export const FROZEN_TASK_SPEC_ENVELOPE_SCHEMA = 'eaagp.frozen-task-spec-envelope/v1';

// OD-08：保守硬上限（静态与运行期双重强制，不放松）
export const DAG_MAX_PLAN_BYTES = 65_536; // 64 KiB
export const DAG_MAX_SCHEMA_BYTES = 16_384; // 16 KiB
export const DAG_MAX_SCHEMA_DEPTH = 6;
export const DAG_MAX_SCHEMA_PROPERTIES = 64;
export const DAG_MAX_PATTERN_LENGTH = 128;
export const DAG_MAX_STEPS = 32;
export const DAG_MAX_DEPTH = 12;
export const DAG_MAX_DEPENDS_ON = 8;
export const DAG_MAX_STEP_CONCURRENCY = 4;
export const DAG_MIN_TIMEOUT_MS = 1_000;
export const DAG_MAX_TIMEOUT_MS = 120_000;
export const DAG_MIN_STEP_TIMEOUT_MS = 100;
export const DAG_MAX_STEP_TIMEOUT_MS = 30_000;
export const DAG_MAX_STEP_RETRIES = 2;
export const DAG_MIN_BACKOFF_MS = 100;
export const DAG_MAX_BACKOFF_MS = 5_000;
export const DAG_DEFAULT_BACKOFF_MS = 250;
export const DAG_MAX_REMOTE_CALLS = 20;
export const DAG_MIN_STEP_OUTPUT_BYTES = 1_024;
export const DAG_DEFAULT_STEP_OUTPUT_BYTES = 262_144; // 256 KiB
export const DAG_MAX_STEP_OUTPUT_BYTES = 262_144;
export const DAG_MIN_TOTAL_MEMORY_BYTES = 4_096;
export const DAG_DEFAULT_TOTAL_MEMORY_BYTES = 2_097_152; // 2 MiB
export const DAG_MAX_TOTAL_MEMORY_BYTES = 2_097_152;
export const DAG_MAX_REF_DEPTH = 8;

// OD-05 = B：Phase 1 仅 3 类节点
export const DAG_NODE_TYPES = Object.freeze([
  'MCP_TOOL_CALL',
  'BUILTIN_TRANSFORM',
  'CONDITION_BRANCH',
]);

// OD-02 = A：Phase 1 纯只读锁死，仅 5 个只读工具
export const DAG_READ_ONLY_MCP_TOOLS = Object.freeze({
  erp: Object.freeze([
    'erp.query_work_order',
    'erp.query_work_order_materials',
    'erp.query_inventory_availability',
    'eaagp.check_kitting',
  ]),
  qms: Object.freeze([
    'qms.search_quality_records',
  ]),
});

export const DAG_ALL_READ_ONLY_MCP_TOOLS = Object.freeze([
  ...DAG_READ_ONLY_MCP_TOOLS.erp,
  ...DAG_READ_ONLY_MCP_TOOLS.qms,
]);

export const DAG_FORBIDDEN_TRIGGER_TOOLS = Object.freeze([
  'schedule',
  'tool-schedule',
  'webhook',
]);

export const DAG_BUILTIN_OPERATORS = Object.freeze([
  'json.project',
  'json.filter',
  'json.merge',
  'table.aggregate',
  'kitting.summarize',
  'template.format_markdown',
]);

export const DAG_CONDITION_OPERATORS = Object.freeze([
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'exists',
]);

export const DAG_RESTRICTED_SCHEMA_KEYWORDS = Object.freeze([
  'type',
  'required',
  'properties',
  'additionalProperties',
  'items',
  'enum',
  'const',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'minItems',
  'maxItems',
  'pattern',
]);

const RESTRICTED_SCHEMA_KEYWORD_SET = new Set(DAG_RESTRICTED_SCHEMA_KEYWORDS);
const RESTRICTED_SCHEMA_TYPES = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);
const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

const DAG_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const SEMVER_RE = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const STEP_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const FIELD_SEGMENT_RE = /^[A-Za-z0-9_]+$/;
const FIELD_PATH_RE = /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$/;

const TOP_LEVEL_KEYS = new Set([
  'schemaVersion',
  'dagId',
  'dagVersion',
  'executionMode',
  'fallbackPolicy',
  'description',
  'inputSchema',
  'outputSchema',
  'budgets',
  'steps',
  'outputBinding',
]);

const BUDGET_KEYS = new Set([
  'timeoutMs',
  'maxStepConcurrency',
  'maxRemoteCalls',
  'maxStepOutputBytes',
  'maxTotalMemoryBytes',
]);

const STEP_KEYS = new Set([
  'stepId',
  'nodeType',
  'dependsOn',
  'when',
  'timeoutMs',
  'retry',
  'onError',
  'mcpTool',
  'transform',
  'condition',
]);

const WHEN_KEYS = new Set(['branchStepId', 'expected']);
const RETRY_KEYS = new Set(['maxRetries', 'initialBackoffMs']);
const MCP_TOOL_KEYS = new Set(['server', 'tool', 'accessMode', 'arguments']);
const TRANSFORM_KEYS = new Set(['operator', 'inputs', 'params']);
const CONDITION_KEYS = new Set(['left', 'op', 'right']);
const OUTPUT_BINDING_KEYS = new Set(['sourceStepId', 'path']);

/** 权威 DAG_* 错误码字典（RUN/节点域细码，不修改 governance TARGET_ERROR_CODES）。 */
export const DAG_ERROR_CODES = Object.freeze({
  DAG_FEATURE_DISABLED: 'DAG_FEATURE_DISABLED',
  DAG_KILL_SWITCH_ACTIVE: 'DAG_KILL_SWITCH_ACTIVE',
  DAG_POOL_EXHAUSTED: 'DAG_POOL_EXHAUSTED',
  DAG_INPUT_DAGPLAN_FORBIDDEN: 'DAG_INPUT_DAGPLAN_FORBIDDEN',
  DAG_TASK_DEF_NOT_ALLOWLISTED: 'DAG_TASK_DEF_NOT_ALLOWLISTED',
  DAG_PLAN_TOO_LARGE: 'DAG_PLAN_TOO_LARGE',
  DAG_SCHEMA_UNSUPPORTED_VERSION: 'DAG_SCHEMA_UNSUPPORTED_VERSION',
  DAG_SCHEMA_UNKNOWN_FIELD: 'DAG_SCHEMA_UNKNOWN_FIELD',
  DAG_SCHEMA_INVALID: 'DAG_SCHEMA_INVALID',
  DAG_SCHEMA_UNSUPPORTED_KEYWORD: 'DAG_SCHEMA_UNSUPPORTED_KEYWORD',
  DAG_SCHEMA_PATTERN_UNSAFE: 'DAG_SCHEMA_PATTERN_UNSAFE',
  DAG_NODE_TYPE_UNSUPPORTED: 'DAG_NODE_TYPE_UNSUPPORTED',
  DAG_TRANSFORM_OPERATOR_UNSUPPORTED: 'DAG_TRANSFORM_OPERATOR_UNSUPPORTED',
  DAG_WRITE_TOOL_DISABLED_IN_MVP: 'DAG_WRITE_TOOL_DISABLED_IN_MVP',
  DAG_FORBIDDEN_TOOL: 'DAG_FORBIDDEN_TOOL',
  DAG_TOOL_NOT_ALLOWED: 'DAG_TOOL_NOT_ALLOWED',
  DAG_REQUIRED_INTEGRATION_UNAVAILABLE: 'DAG_REQUIRED_INTEGRATION_UNAVAILABLE',
  DAG_CYCLE_DETECTED: 'DAG_CYCLE_DETECTED',
  DAG_DEPENDENCY_NOT_FOUND: 'DAG_DEPENDENCY_NOT_FOUND',
  DAG_WHEN_BRANCH_INVALID: 'DAG_WHEN_BRANCH_INVALID',
  DAG_UNDECLARED_DATA_DEPENDENCY: 'DAG_UNDECLARED_DATA_DEPENDENCY',
  DAG_REF_PATH_INVALID: 'DAG_REF_PATH_INVALID',
  DAG_INVALID_EXPRESSION: 'DAG_INVALID_EXPRESSION',
  DAG_OUTPUT_BINDING_INVALID: 'DAG_OUTPUT_BINDING_INVALID',
  DAG_OUTPUT_BINDING_CONDITIONAL_FORBIDDEN: 'DAG_OUTPUT_BINDING_CONDITIONAL_FORBIDDEN',
  DAG_BUDGET_STEPS_EXCEEDED: 'DAG_BUDGET_STEPS_EXCEEDED',
  DAG_BUDGET_DEPTH_EXCEEDED: 'DAG_BUDGET_DEPTH_EXCEEDED',
  DAG_BUDGET_CONCURRENCY_EXCEEDED: 'DAG_BUDGET_CONCURRENCY_EXCEEDED',
  DAG_BUDGET_REMOTE_CALLS_EXCEEDED: 'DAG_BUDGET_REMOTE_CALLS_EXCEEDED',
  DAG_BUDGET_TIMEOUT_EXCEEDED: 'DAG_BUDGET_TIMEOUT_EXCEEDED',
  DAG_BUDGET_MEMORY_EXCEEDED: 'DAG_BUDGET_MEMORY_EXCEEDED',
  DAG_INPUT_SCHEMA_INVALID: 'DAG_INPUT_SCHEMA_INVALID',
  DAG_OUTPUT_SCHEMA_INVALID: 'DAG_OUTPUT_SCHEMA_INVALID',
  DAG_SNAPSHOT_TAMPERED: 'DAG_SNAPSHOT_TAMPERED',
  DAG_RIT_UNAVAILABLE: 'DAG_RIT_UNAVAILABLE',
  DAG_SESSION_CONTEXT_REQUIRED: 'DAG_SESSION_CONTEXT_REQUIRED',
  DAG_GATEWAY_DENIED: 'DAG_GATEWAY_DENIED',
  DAG_PDP_DENIED: 'DAG_PDP_DENIED',
  DAG_REVOCATION_ABORTED: 'DAG_REVOCATION_ABORTED',
  DAG_SAFEPOINT_ABORTED: 'DAG_SAFEPOINT_ABORTED',
  DAG_UPSTREAM_ABORTED: 'DAG_UPSTREAM_ABORTED',
  DAG_CONDITION_NOT_MET: 'DAG_CONDITION_NOT_MET',
  DAG_TIMEOUT: 'DAG_TIMEOUT',
  DAG_STEP_FAILED: 'DAG_STEP_FAILED',
  DAG_OUTPUT_TOO_LARGE: 'DAG_OUTPUT_TOO_LARGE',
  DAG_ENGINE_INTERNAL_ERROR: 'DAG_ENGINE_INTERNAL_ERROR',
});

/** Phase 1 DAG Plan JSON Schema (Draft 2020-12，与设计文档 03 §1 对齐)。 */
export const DAG_PLAN_JSON_SCHEMA = Object.freeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://eaagp.internal/schemas/eaagp.dag-plan.v1.json',
  title: 'EAAGP Deterministic Read-Only DAG Plan v1 (Phase 1 MVP)',
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'dagId', 'dagVersion', 'executionMode', 'fallbackPolicy', 'budgets', 'steps', 'outputBinding'],
  properties: {
    schemaVersion: { const: DAG_PLAN_SCHEMA_VERSION },
    dagId: { type: 'string', pattern: '^[a-z0-9][a-z0-9._-]{1,63}$' },
    dagVersion: { type: 'string', pattern: '^[0-9]+\\.[0-9]+\\.[0-9]+$' },
    executionMode: { const: 'DAG_DETERMINISTIC' },
    fallbackPolicy: { const: 'FAIL_CLOSED' },
    description: { type: 'string', maxLength: 256 },
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    budgets: {
      type: 'object',
      additionalProperties: false,
      required: ['timeoutMs', 'maxStepConcurrency', 'maxRemoteCalls'],
      properties: {
        timeoutMs: { type: 'integer', minimum: DAG_MIN_TIMEOUT_MS, maximum: DAG_MAX_TIMEOUT_MS },
        maxStepConcurrency: { type: 'integer', minimum: 1, maximum: DAG_MAX_STEP_CONCURRENCY },
        maxRemoteCalls: { type: 'integer', minimum: 0, maximum: DAG_MAX_REMOTE_CALLS },
        maxStepOutputBytes: { type: 'integer', minimum: DAG_MIN_STEP_OUTPUT_BYTES, maximum: DAG_MAX_STEP_OUTPUT_BYTES, default: DAG_DEFAULT_STEP_OUTPUT_BYTES },
        maxTotalMemoryBytes: { type: 'integer', minimum: DAG_MIN_TOTAL_MEMORY_BYTES, maximum: DAG_MAX_TOTAL_MEMORY_BYTES, default: DAG_DEFAULT_TOTAL_MEMORY_BYTES },
      },
    },
    steps: {
      type: 'array',
      minItems: 1,
      maxItems: DAG_MAX_STEPS,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['stepId', 'nodeType', 'dependsOn', 'timeoutMs'],
        properties: {
          stepId: { type: 'string', pattern: '^[a-z0-9][a-z0-9_-]{0,47}$' },
          nodeType: { enum: [...DAG_NODE_TYPES] },
          dependsOn: {
            type: 'array',
            maxItems: DAG_MAX_DEPENDS_ON,
            uniqueItems: true,
            items: { type: 'string', pattern: '^[a-z0-9][a-z0-9_-]{0,47}$' },
          },
          when: {
            type: 'object',
            additionalProperties: false,
            required: ['branchStepId', 'expected'],
            properties: {
              branchStepId: { type: 'string', pattern: '^[a-z0-9][a-z0-9_-]{0,47}$' },
              expected: { type: 'boolean' },
            },
          },
          timeoutMs: { type: 'integer', minimum: DAG_MIN_STEP_TIMEOUT_MS, maximum: DAG_MAX_STEP_TIMEOUT_MS },
          retry: {
            type: 'object',
            additionalProperties: false,
            required: ['maxRetries'],
            properties: {
              maxRetries: { type: 'integer', minimum: 0, maximum: DAG_MAX_STEP_RETRIES },
              initialBackoffMs: { type: 'integer', minimum: DAG_MIN_BACKOFF_MS, maximum: DAG_MAX_BACKOFF_MS, default: DAG_DEFAULT_BACKOFF_MS },
            },
          },
          onError: { const: 'FAIL_DAG', default: 'FAIL_DAG' },
          mcpTool: {
            type: 'object',
            additionalProperties: false,
            required: ['server', 'tool', 'accessMode', 'arguments'],
            properties: {
              server: { enum: ['erp', 'qms'] },
              tool: { enum: [...DAG_ALL_READ_ONLY_MCP_TOOLS] },
              accessMode: { const: 'READ_ONLY' },
              arguments: { type: 'object' },
            },
          },
          transform: {
            type: 'object',
            additionalProperties: false,
            required: ['operator', 'inputs'],
            properties: {
              operator: { enum: [...DAG_BUILTIN_OPERATORS] },
              inputs: { type: 'object' },
              params: { type: 'object' },
            },
          },
          condition: {
            type: 'object',
            additionalProperties: false,
            required: ['left', 'op'],
            properties: {
              left: {
                type: 'object',
                additionalProperties: false,
                required: ['$ref'],
                properties: { $ref: { type: 'string', minLength: 5, maxLength: 160 } },
              },
              op: { enum: [...DAG_CONDITION_OPERATORS] },
              right: {},
            },
          },
        },
        allOf: [
          {
            if: { properties: { nodeType: { const: 'MCP_TOOL_CALL' } }, required: ['nodeType'] },
            then: {
              required: ['mcpTool'],
              not: { anyOf: [{ required: ['transform'] }, { required: ['condition'] }] },
            },
          },
          {
            if: { properties: { nodeType: { const: 'BUILTIN_TRANSFORM' } }, required: ['nodeType'] },
            then: {
              required: ['transform'],
              not: { anyOf: [{ required: ['mcpTool'] }, { required: ['condition'] }] },
            },
          },
          {
            if: { properties: { nodeType: { const: 'CONDITION_BRANCH' } }, required: ['nodeType'] },
            then: {
              required: ['condition'],
              not: { anyOf: [{ required: ['mcpTool'] }, { required: ['transform'] }] },
            },
          },
        ],
      },
    },
    outputBinding: {
      type: 'object',
      additionalProperties: false,
      required: ['sourceStepId'],
      properties: {
        sourceStepId: { type: 'string', pattern: '^[a-z0-9][a-z0-9_-]{0,47}$' },
        path: { type: 'string', pattern: '^[A-Za-z0-9_]+(\\.[A-Za-z0-9_]+){0,7}$' },
      },
    },
  },
});

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isInt = (value) => typeof value === 'number' && Number.isInteger(value);

export function canonicalJson(value) {
  const normalize = (input) => {
    if (Array.isArray(input)) return input.map((item) => (item === undefined ? null : normalize(item)));
    if (input && typeof input === 'object') {
      return Object.fromEntries(
        Object.keys(input).sort().flatMap((key) => (input[key] === undefined ? [] : [[key, normalize(input[key])]])),
      );
    }
    return input;
  };
  return JSON.stringify(normalize(value)) ?? 'null';
}

export function digestOf(payload) {
  return 'sha256:' + createHash('sha256').update(canonicalJson(payload)).digest('hex');
}

export function computeDagSpecDigest(normalizedPlan) {
  return digestOf(normalizedPlan);
}

export function isForbiddenTriggerToolName(name) {
  const normalized = String(name ?? '').trim().toLowerCase();
  if (!normalized) return false;
  if (DAG_FORBIDDEN_TRIGGER_TOOLS.includes(normalized)) return true;
  const tail = normalized.includes('.') ? normalized.slice(normalized.lastIndexOf('.') + 1) : normalized;
  return DAG_FORBIDDEN_TRIGGER_TOOLS.includes(tail);
}

export function isWriteToolName(name) {
  const value = String(name ?? '').trim();
  if (!value) return false;
  if (value === 'erp.update_work_order_status') return true;
  const check = (part) => ['write', 'edit', 'str_replace_editor', 'pwsh', 'bash', 'run_code'].includes(part)
    || /^(write|update|delete|create|execute|deploy|edit|apply|mkdir)(_|$)/i.test(part)
    || /_(write|delete|edit|update|create)$/i.test(part);
  if (check(value)) return true;
  const dotIdx = value.indexOf('.');
  if (dotIdx !== -1 && check(value.slice(dotIdx + 1))) return true;
  return false;
}

function unknownFieldIn(obj, allowedKeys, context) {
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) return { code: DAG_ERROR_CODES.DAG_SCHEMA_UNKNOWN_FIELD, details: { context, field: key } };
  }
  return null;
}

function fail(code, message, details = {}) {
  return { ok: false, code, message, details };
}

/**
 * 静态 ReDoS 正则安全检查（R-02）：
 * - 长度 <= 128；语法合法；
 * - 拒绝反向引用（\1..\9）、环视（(?= / (?! / (?<= / (?<!）；
 * - 拒绝嵌套量词（如 (a+)+, (a*)*, ([a-z]+){2,}, (a+b*)+, ++, *+ 等）与高风险重复分支量词。
 */
export function isSafeRegexPattern(pattern) {
  if (typeof pattern !== 'string') return false;
  if (pattern.length === 0 || pattern.length > DAG_MAX_PATTERN_LENGTH) return false;
  if (/\\[1-9]/.test(pattern)) return false;
  if (/\(\?[=!<]/.test(pattern)) return false;
  try {
    // eslint-disable-next-line no-new
    new RegExp(pattern);
  } catch {
    return false;
  }

  // 逐字符扫描：检测相邻量词、以及组内含可变/重复量词且组外再接量词（嵌套量词 ReDoS）
  let inCharClass = false;
  let prevWasQuantifier = false;
  const groupStack = [];
  let lastClosedGroupHasQuantifier = false;
  let lastClosedGroupHasAlternation = false;

  const isQuantifierStart = (ch, idx) => {
    if (ch === '+' || ch === '*') return true;
    if (ch === '{') {
      const rest = pattern.slice(idx);
      return /^\{\d+(,\d*)?\}/.test(rest);
    }
    return false;
  };

  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === '\\') {
      i += 1;
      prevWasQuantifier = false;
      lastClosedGroupHasQuantifier = false;
      lastClosedGroupHasAlternation = false;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') inCharClass = false;
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      prevWasQuantifier = false;
      lastClosedGroupHasQuantifier = false;
      lastClosedGroupHasAlternation = false;
      continue;
    }
    if (ch === '(') {
      groupStack.push({ hasQuantifier: false, hasAlternation: false });
      prevWasQuantifier = false;
      lastClosedGroupHasQuantifier = false;
      lastClosedGroupHasAlternation = false;
      continue;
    }
    if (ch === ')') {
      const popped = groupStack.pop();
      lastClosedGroupHasQuantifier = Boolean(popped?.hasQuantifier);
      lastClosedGroupHasAlternation = Boolean(popped?.hasAlternation);
      if (groupStack.length > 0 && lastClosedGroupHasQuantifier) {
        groupStack[groupStack.length - 1].hasQuantifier = true;
      }
      prevWasQuantifier = false;
      continue;
    }
    if (ch === '|') {
      if (groupStack.length > 0) groupStack[groupStack.length - 1].hasAlternation = true;
      prevWasQuantifier = false;
      lastClosedGroupHasQuantifier = false;
      lastClosedGroupHasAlternation = false;
      continue;
    }
    if (isQuantifierStart(ch, i)) {
      let unboundedOrMulti = ch === '+' || ch === '*';
      let advance = 0;
      if (ch === '{') {
        const match = pattern.slice(i).match(/^\{(\d+)(?:,(\d*))?\}/);
        if (match) {
          advance = match[0].length - 1;
          const min = Number(match[1]);
          const max = match[2] === undefined ? min : (match[2] === '' ? Infinity : Number(match[2]));
          unboundedOrMulti = max > 1 || max === Infinity;
        }
      }
      if (prevWasQuantifier) return false;
      if (unboundedOrMulti && (lastClosedGroupHasQuantifier || lastClosedGroupHasAlternation)) {
        return false;
      }
      if (groupStack.length > 0) groupStack[groupStack.length - 1].hasQuantifier = true;
      i += advance;
      if (pattern[i + 1] === '?') i += 1; // non-greedy suffix
      prevWasQuantifier = true;
      lastClosedGroupHasQuantifier = false;
      lastClosedGroupHasAlternation = false;
      continue;
    }
    if (ch === '?') {
      prevWasQuantifier = false;
      lastClosedGroupHasQuantifier = false;
      lastClosedGroupHasAlternation = false;
      continue;
    }
    prevWasQuantifier = false;
    lastClosedGroupHasQuantifier = false;
    lastClosedGroupHasAlternation = false;
  }
  return true;
}

/** 校验 inputSchema / outputSchema 受控 JSON Schema 子集（R-02）。 */
export function validateRestrictedSchema(schema, label = 'schema') {
  if (!isPlainObject(schema)) {
    return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${label} must be a plain object`, { label });
  }
  let serialized;
  try {
    serialized = JSON.stringify(schema);
  } catch {
    return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${label} is not JSON-serializable`, { label });
  }
  if (Buffer.byteLength(serialized, 'utf8') > DAG_MAX_SCHEMA_BYTES) {
    return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${label} exceeds maximum size of ${DAG_MAX_SCHEMA_BYTES} bytes`, { label });
  }

  function walk(node, depth, path) {
    if (!isPlainObject(node)) {
      return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${path} must be a schema object`, { path });
    }
    if (depth > DAG_MAX_SCHEMA_DEPTH) {
      return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${path} exceeds max schema nesting depth ${DAG_MAX_SCHEMA_DEPTH}`, { path, maxDepth: DAG_MAX_SCHEMA_DEPTH });
    }
    for (const key of Object.keys(node)) {
      if (!RESTRICTED_SCHEMA_KEYWORD_SET.has(key)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_UNSUPPORTED_KEYWORD, `${path} uses unsupported schema keyword "${key}"`, { path, keyword: key });
      }
    }
    if (node.type !== undefined) {
      if (typeof node.type !== 'string' || !RESTRICTED_SCHEMA_TYPES.has(node.type)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${path}.type is invalid`, { path });
      }
    }
    if (node.additionalProperties !== undefined && typeof node.additionalProperties !== 'boolean') {
      return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${path}.additionalProperties must be a boolean`, { path });
    }
    if (node.required !== undefined) {
      if (!Array.isArray(node.required) || !node.required.every((k) => typeof k === 'string' && k.length > 0)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${path}.required must be an array of non-empty strings`, { path });
      }
    }
    if (node.properties !== undefined) {
      if (!isPlainObject(node.properties)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${path}.properties must be an object`, { path });
      }
      const propKeys = Object.keys(node.properties);
      if (propKeys.length > DAG_MAX_SCHEMA_PROPERTIES) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${path}.properties exceeds max ${DAG_MAX_SCHEMA_PROPERTIES} keys`, { path });
      }
      for (const propKey of propKeys) {
        if (FORBIDDEN_PATH_SEGMENTS.has(propKey)) {
          return fail(DAG_ERROR_CODES.DAG_REF_PATH_INVALID, `${path}.properties contains forbidden key "${propKey}"`, { path, propKey });
        }
        const sub = walk(node.properties[propKey], depth + 1, `${path}.properties.${propKey}`);
        if (!sub.ok) return sub;
      }
    }
    if (node.items !== undefined) {
      const sub = walk(node.items, depth + 1, `${path}.items`);
      if (!sub.ok) return sub;
    }
    if (node.enum !== undefined) {
      if (!Array.isArray(node.enum) || node.enum.length === 0) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${path}.enum must be a non-empty array`, { path });
      }
    }
    for (const numKey of ['minLength', 'maxLength', 'minItems', 'maxItems']) {
      if (node[numKey] !== undefined && (!isInt(node[numKey]) || node[numKey] < 0)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${path}.${numKey} must be a non-negative integer`, { path });
      }
    }
    for (const boundKey of ['minimum', 'maximum']) {
      if (node[boundKey] !== undefined && (typeof node[boundKey] !== 'number' || !Number.isFinite(node[boundKey]))) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${path}.${boundKey} must be a finite number`, { path });
      }
    }
    if (node.pattern !== undefined) {
      if (!isSafeRegexPattern(node.pattern)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_PATTERN_UNSAFE, `${path}.pattern is unsafe or exceeds length limit`, { path });
      }
    }
    return { ok: true };
  }

  return walk(schema, 1, label);
}

/** 用受控 JSON Schema 子集校验运行时数据（input / output）。 */
export function validateDataAgainstRestrictedSchema(data, schema, path = '$') {
  if (!schema) return { ok: true };
  const schemaCheck = validateRestrictedSchema(schema, path);
  if (!schemaCheck.ok) return schemaCheck;

  function checkValue(val, node, currentPath) {
    if (node.const !== undefined) {
      if (canonicalJson(val) !== canonicalJson(node.const)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${currentPath} does not match const`, { path: currentPath });
      }
    }
    if (node.enum !== undefined) {
      const target = canonicalJson(val);
      if (!node.enum.some((item) => canonicalJson(item) === target)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${currentPath} is not in allowed enum`, { path: currentPath });
      }
    }
    if (node.type !== undefined) {
      const okType = (
        (node.type === 'null' && val === null)
        || (node.type === 'boolean' && typeof val === 'boolean')
        || (node.type === 'string' && typeof val === 'string')
        || (node.type === 'number' && typeof val === 'number' && Number.isFinite(val))
        || (node.type === 'integer' && typeof val === 'number' && Number.isInteger(val))
        || (node.type === 'array' && Array.isArray(val))
        || (node.type === 'object' && isPlainObject(val))
      );
      if (!okType) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${currentPath} expected type ${node.type}`, { path: currentPath, expected: node.type });
      }
    }
    if (typeof val === 'string') {
      if (node.minLength !== undefined && val.length < node.minLength) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${currentPath} shorter than minLength ${node.minLength}`, { path: currentPath });
      }
      if (node.maxLength !== undefined && val.length > node.maxLength) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${currentPath} longer than maxLength ${node.maxLength}`, { path: currentPath });
      }
      if (node.pattern !== undefined) {
        const re = new RegExp(node.pattern);
        if (!re.test(val)) {
          return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${currentPath} does not match pattern`, { path: currentPath });
        }
      }
    }
    if (typeof val === 'number') {
      if (node.minimum !== undefined && val < node.minimum) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${currentPath} less than minimum ${node.minimum}`, { path: currentPath });
      }
      if (node.maximum !== undefined && val > node.maximum) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${currentPath} greater than maximum ${node.maximum}`, { path: currentPath });
      }
    }
    if (Array.isArray(val)) {
      if (node.minItems !== undefined && val.length < node.minItems) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${currentPath} has fewer than ${node.minItems} items`, { path: currentPath });
      }
      if (node.maxItems !== undefined && val.length > node.maxItems) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${currentPath} has more than ${node.maxItems} items`, { path: currentPath });
      }
      if (node.items) {
        for (let i = 0; i < val.length; i += 1) {
          const itemRes = checkValue(val[i], node.items, `${currentPath}[${i}]`);
          if (!itemRes.ok) return itemRes;
        }
      }
    }
    if (isPlainObject(val)) {
      if (Array.isArray(node.required)) {
        for (const reqKey of node.required) {
          if (!Object.prototype.hasOwnProperty.call(val, reqKey) || val[reqKey] === undefined) {
            return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${currentPath} missing required field "${reqKey}"`, { path: currentPath, field: reqKey });
          }
        }
      }
      const declaredProps = isPlainObject(node.properties) ? node.properties : null;
      if (node.additionalProperties === false && declaredProps) {
        for (const key of Object.keys(val)) {
          if (!Object.prototype.hasOwnProperty.call(declaredProps, key)) {
            return fail(DAG_ERROR_CODES.DAG_SCHEMA_UNKNOWN_FIELD, `${currentPath} contains unknown field "${key}"`, { path: currentPath, field: key });
          }
        }
      }
      if (declaredProps) {
        for (const [propKey, propSchema] of Object.entries(declaredProps)) {
          if (Object.prototype.hasOwnProperty.call(val, propKey) && val[propKey] !== undefined) {
            const propRes = checkValue(val[propKey], propSchema, `${currentPath}.${propKey}`);
            if (!propRes.ok) return propRes;
          }
        }
      }
    }
    return { ok: true };
  }

  return checkValue(data, schema, path);
}

/** 校验安全字段路径（用于 $ref 与 outputBinding.path）。 */
export function validateFieldPath(fieldPath) {
  if (typeof fieldPath !== 'string' || !fieldPath || !FIELD_PATH_RE.test(fieldPath)) {
    return { ok: false, segments: null };
  }
  const segments = fieldPath.split('.');
  if (segments.length > DAG_MAX_REF_DEPTH) {
    return { ok: false, segments: null };
  }
  for (const seg of segments) {
    if (!FIELD_SEGMENT_RE.test(seg) || FORBIDDEN_PATH_SEGMENTS.has(seg)) {
      return { ok: false, segments: null };
    }
  }
  return { ok: true, segments };
}

/**
 * 解析受控 $ref（V-07）：
 * 仅允许 4 种精确形式：
 *   - `input`
 *   - `input.<fieldPath>`
 *   - `steps.<ancestorStepId>.output`
 *   - `steps.<ancestorStepId>.output.<fieldPath>`
 */
export function parseSafeRef(ref) {
  if (typeof ref !== 'string' || !ref || ref.length > 160) {
    return { ok: false, code: DAG_ERROR_CODES.DAG_REF_PATH_INVALID };
  }
  if (ref === 'input') {
    return { ok: true, kind: 'input', path: [] };
  }
  if (ref.startsWith('input.')) {
    const rest = ref.slice('input.'.length);
    const parsed = validateFieldPath(rest);
    if (!parsed.ok) return { ok: false, code: DAG_ERROR_CODES.DAG_REF_PATH_INVALID };
    return { ok: true, kind: 'input', path: parsed.segments };
  }
  if (ref.startsWith('steps.')) {
    const rest = ref.slice('steps.'.length);
    const firstDot = rest.indexOf('.');
    if (firstDot <= 0) return { ok: false, code: DAG_ERROR_CODES.DAG_REF_PATH_INVALID };
    const stepId = rest.slice(0, firstDot);
    if (!STEP_ID_RE.test(stepId) || FORBIDDEN_PATH_SEGMENTS.has(stepId)) {
      return { ok: false, code: DAG_ERROR_CODES.DAG_REF_PATH_INVALID };
    }
    const afterStep = rest.slice(firstDot + 1);
    if (afterStep === 'output') {
      return { ok: true, kind: 'step', stepId, path: [] };
    }
    if (afterStep.startsWith('output.')) {
      const fieldRest = afterStep.slice('output.'.length);
      const parsed = validateFieldPath(fieldRest);
      if (!parsed.ok) return { ok: false, code: DAG_ERROR_CODES.DAG_REF_PATH_INVALID };
      return { ok: true, kind: 'step', stepId, path: parsed.segments };
    }
    return { ok: false, code: DAG_ERROR_CODES.DAG_REF_PATH_INVALID };
  }
  return { ok: false, code: DAG_ERROR_CODES.DAG_REF_PATH_INVALID };
}

export function readSafeFieldPath(root, segments) {
  let current = root;
  for (const seg of segments) {
    if (FORBIDDEN_PATH_SEGMENTS.has(seg)) {
      throw Object.assign(new Error(`Forbidden field segment: ${seg}`), { code: DAG_ERROR_CODES.DAG_REF_PATH_INVALID });
    }
    if (current === null || current === undefined || typeof current !== 'object') {
      return undefined;
    }
    if (!Object.prototype.hasOwnProperty.call(current, seg)) {
      return undefined;
    }
    current = current[seg];
  }
  return current;
}

export function resolveSafeRefValue(ref, frozenInput, stepOutputs) {
  const parsed = parseSafeRef(ref);
  if (!parsed.ok) {
    throw Object.assign(new Error(`Invalid $ref: ${ref}`), { code: DAG_ERROR_CODES.DAG_REF_PATH_INVALID });
  }
  const base = parsed.kind === 'input'
    ? frozenInput
    : (stepOutputs instanceof Map ? stepOutputs.get(parsed.stepId) : stepOutputs?.[parsed.stepId]);
  if (parsed.path.length === 0) return base;
  return readSafeFieldPath(base, parsed.path);
}

function isRefObject(value) {
  if (!isPlainObject(value)) return false;
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0] === '$ref';
}

export function resolveSafeRefs(value, frozenInput, stepOutputs) {
  if (isRefObject(value)) {
    return resolveSafeRefValue(value.$ref, frozenInput, stepOutputs);
  }
  if (Array.isArray(value)) {
    return value.map((item) => resolveSafeRefs(item, frozenInput, stepOutputs));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (FORBIDDEN_PATH_SEGMENTS.has(key)) {
        throw Object.assign(new Error(`Forbidden object key: ${key}`), { code: DAG_ERROR_CODES.DAG_REF_PATH_INVALID });
      }
      const resolved = resolveSafeRefs(item, frozenInput, stepOutputs);
      if (resolved !== undefined) out[key] = resolved;
    }
    return out;
  }
  return value;
}

function collectRefs(value, acc = [], path = '') {
  if (isRefObject(value)) {
    acc.push({ ref: value.$ref, path });
    return acc;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => collectRefs(item, acc, `${path}[${idx}]`));
    return acc;
  }
  if (isPlainObject(value)) {
    for (const [key, item] of Object.entries(value)) {
      if (FORBIDDEN_PATH_SEGMENTS.has(key)) {
        acc.push({ forbiddenKey: key, path: `${path}.${key}` });
      } else {
        collectRefs(item, acc, path ? `${path}.${key}` : key);
      }
    }
  }
  return acc;
}

export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/**
 * 完整静态校验与规范化（V-01 ~ V-09 + 预算硬上限 + Kahn 无环 + 传递前驱闭包 + 只读锁死）。
 */
export function validateDagPlan(plan) {
  if (!isPlainObject(plan)) {
    return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'DAG plan must be a plain object');
  }
  let rawJson;
  try {
    rawJson = JSON.stringify(plan);
  } catch {
    return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'DAG plan is not JSON-serializable');
  }
  if (Buffer.byteLength(rawJson, 'utf8') > DAG_MAX_PLAN_BYTES) {
    return fail(DAG_ERROR_CODES.DAG_PLAN_TOO_LARGE, `DAG plan exceeds ${DAG_MAX_PLAN_BYTES} bytes`);
  }

  // 版本校验
  if (plan.schemaVersion !== DAG_PLAN_SCHEMA_VERSION) {
    return fail(DAG_ERROR_CODES.DAG_SCHEMA_UNSUPPORTED_VERSION, `Unsupported schemaVersion: ${String(plan.schemaVersion)}`, {
      expected: DAG_PLAN_SCHEMA_VERSION,
    });
  }

  // 顶层未知字段
  const topUnknown = unknownFieldIn(plan, TOP_LEVEL_KEYS, 'plan');
  if (topUnknown) return fail(topUnknown.code, `Unknown top-level field "${topUnknown.details.field}"`, topUnknown.details);

  // 顶层必填字段
  for (const field of ['dagId', 'dagVersion', 'executionMode', 'fallbackPolicy', 'budgets', 'steps', 'outputBinding']) {
    if (plan[field] === undefined) {
      return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `Missing required field "${field}"`, { field });
    }
  }
  if (typeof plan.dagId !== 'string' || !DAG_ID_RE.test(plan.dagId)) {
    return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'Invalid dagId format');
  }
  if (typeof plan.dagVersion !== 'string' || !SEMVER_RE.test(plan.dagVersion)) {
    return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'Invalid dagVersion format (semver required)');
  }
  if (plan.executionMode !== 'DAG_DETERMINISTIC') {
    return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'executionMode must be DAG_DETERMINISTIC');
  }
  if (plan.fallbackPolicy !== 'FAIL_CLOSED') {
    return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'fallbackPolicy must be FAIL_CLOSED in Phase 1 MVP');
  }
  if (plan.description !== undefined && (typeof plan.description !== 'string' || plan.description.length > 256)) {
    return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'description must be a string <= 256 chars');
  }

  // 受控 inputSchema / outputSchema
  if (plan.inputSchema !== undefined) {
    const res = validateRestrictedSchema(plan.inputSchema, 'inputSchema');
    if (!res.ok) return res;
  }
  if (plan.outputSchema !== undefined) {
    const res = validateRestrictedSchema(plan.outputSchema, 'outputSchema');
    if (!res.ok) return res;
  }

  // budgets 校验与默认值补齐（V-09 & OD-08）
  if (!isPlainObject(plan.budgets)) {
    return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'budgets must be a plain object');
  }
  const budgetUnknown = unknownFieldIn(plan.budgets, BUDGET_KEYS, 'budgets');
  if (budgetUnknown) return fail(budgetUnknown.code, `Unknown budgets field "${budgetUnknown.details.field}"`, budgetUnknown.details);

  const b = plan.budgets;
  if (!isInt(b.timeoutMs)) return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'budgets.timeoutMs must be an integer');
  if (b.timeoutMs > DAG_MAX_TIMEOUT_MS) return fail(DAG_ERROR_CODES.DAG_BUDGET_TIMEOUT_EXCEEDED, `budgets.timeoutMs exceeds ${DAG_MAX_TIMEOUT_MS}`);
  if (b.timeoutMs < DAG_MIN_TIMEOUT_MS) return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `budgets.timeoutMs below minimum ${DAG_MIN_TIMEOUT_MS}`);

  if (!isInt(b.maxStepConcurrency)) return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'budgets.maxStepConcurrency must be an integer');
  if (b.maxStepConcurrency > DAG_MAX_STEP_CONCURRENCY) return fail(DAG_ERROR_CODES.DAG_BUDGET_CONCURRENCY_EXCEEDED, `budgets.maxStepConcurrency exceeds ${DAG_MAX_STEP_CONCURRENCY}`);
  if (b.maxStepConcurrency < 1) return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'budgets.maxStepConcurrency must be >= 1');

  if (!isInt(b.maxRemoteCalls)) return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'budgets.maxRemoteCalls must be an integer');
  if (b.maxRemoteCalls > DAG_MAX_REMOTE_CALLS) return fail(DAG_ERROR_CODES.DAG_BUDGET_REMOTE_CALLS_EXCEEDED, `budgets.maxRemoteCalls exceeds ${DAG_MAX_REMOTE_CALLS}`);
  if (b.maxRemoteCalls < 0) return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'budgets.maxRemoteCalls must be >= 0');

  const maxStepOutputBytes = b.maxStepOutputBytes === undefined ? DAG_DEFAULT_STEP_OUTPUT_BYTES : b.maxStepOutputBytes;
  if (!isInt(maxStepOutputBytes)) return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'budgets.maxStepOutputBytes must be an integer');
  if (maxStepOutputBytes > DAG_MAX_STEP_OUTPUT_BYTES) return fail(DAG_ERROR_CODES.DAG_BUDGET_MEMORY_EXCEEDED, `budgets.maxStepOutputBytes exceeds ${DAG_MAX_STEP_OUTPUT_BYTES}`);
  if (maxStepOutputBytes < DAG_MIN_STEP_OUTPUT_BYTES) return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `budgets.maxStepOutputBytes below minimum ${DAG_MIN_STEP_OUTPUT_BYTES}`);

  const maxTotalMemoryBytes = b.maxTotalMemoryBytes === undefined ? DAG_DEFAULT_TOTAL_MEMORY_BYTES : b.maxTotalMemoryBytes;
  if (!isInt(maxTotalMemoryBytes)) return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'budgets.maxTotalMemoryBytes must be an integer');
  if (maxTotalMemoryBytes > DAG_MAX_TOTAL_MEMORY_BYTES) return fail(DAG_ERROR_CODES.DAG_BUDGET_MEMORY_EXCEEDED, `budgets.maxTotalMemoryBytes exceeds ${DAG_MAX_TOTAL_MEMORY_BYTES}`);
  if (maxTotalMemoryBytes < DAG_MIN_TOTAL_MEMORY_BYTES) return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `budgets.maxTotalMemoryBytes below minimum ${DAG_MIN_TOTAL_MEMORY_BYTES}`);

  // steps 校验
  if (!Array.isArray(plan.steps) || plan.steps.length === 0) {
    return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, 'steps must be a non-empty array');
  }
  if (plan.steps.length > DAG_MAX_STEPS) {
    return fail(DAG_ERROR_CODES.DAG_BUDGET_STEPS_EXCEEDED, `steps count ${plan.steps.length} exceeds ${DAG_MAX_STEPS}`);
  }

  const stepById = new Map();
  const normalizedSteps = [];

  for (let idx = 0; idx < plan.steps.length; idx += 1) {
    const rawStep = plan.steps[idx];
    const stepCtx = `steps[${idx}]`;
    if (!isPlainObject(rawStep)) {
      return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${stepCtx} must be an object`, { index: idx });
    }
    const stepUnknown = unknownFieldIn(rawStep, STEP_KEYS, stepCtx);
    if (stepUnknown) return fail(stepUnknown.code, `Unknown field "${stepUnknown.details.field}" in ${stepCtx}`, stepUnknown.details);

    if (typeof rawStep.stepId !== 'string' || !STEP_ID_RE.test(rawStep.stepId)) {
      return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${stepCtx}.stepId is invalid`, { index: idx });
    }
    if (stepById.has(rawStep.stepId)) {
      return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `Duplicate stepId "${rawStep.stepId}"`, { stepId: rawStep.stepId });
    }
    if (!DAG_NODE_TYPES.includes(rawStep.nodeType)) {
      return fail(DAG_ERROR_CODES.DAG_NODE_TYPE_UNSUPPORTED, `Unsupported nodeType "${String(rawStep.nodeType)}" in Phase 1 MVP`, {
        stepId: rawStep.stepId,
        nodeType: rawStep.nodeType,
      });
    }
    if (!Array.isArray(rawStep.dependsOn) || rawStep.dependsOn.length > DAG_MAX_DEPENDS_ON) {
      return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.dependsOn must be an array with <= ${DAG_MAX_DEPENDS_ON} items`, { stepId: rawStep.stepId });
    }
    const depSet = new Set();
    for (const dep of rawStep.dependsOn) {
      if (typeof dep !== 'string' || !STEP_ID_RE.test(dep)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.dependsOn contains invalid stepId`, { stepId: rawStep.stepId });
      }
      if (depSet.has(dep)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.dependsOn contains duplicate "${dep}"`, { stepId: rawStep.stepId });
      }
      depSet.add(dep);
    }
    if (!isInt(rawStep.timeoutMs)) {
      return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.timeoutMs must be an integer`, { stepId: rawStep.stepId });
    }
    if (rawStep.timeoutMs > DAG_MAX_STEP_TIMEOUT_MS) {
      return fail(DAG_ERROR_CODES.DAG_BUDGET_TIMEOUT_EXCEEDED, `${rawStep.stepId}.timeoutMs exceeds ${DAG_MAX_STEP_TIMEOUT_MS}`, { stepId: rawStep.stepId });
    }
    if (rawStep.timeoutMs < DAG_MIN_STEP_TIMEOUT_MS) {
      return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.timeoutMs below minimum ${DAG_MIN_STEP_TIMEOUT_MS}`, { stepId: rawStep.stepId });
    }

    // MVP 删除 CONTINUE_WITH_NULL，锁定 FAIL_DAG
    if (rawStep.onError !== undefined && rawStep.onError !== 'FAIL_DAG') {
      return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.onError must be "FAIL_DAG" in Phase 1 MVP`, {
        stepId: rawStep.stepId,
        onError: rawStep.onError,
      });
    }

    // retry 校验
    let normalizedRetry;
    if (rawStep.retry !== undefined) {
      if (!isPlainObject(rawStep.retry)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.retry must be an object`, { stepId: rawStep.stepId });
      }
      const retryUnknown = unknownFieldIn(rawStep.retry, RETRY_KEYS, `${rawStep.stepId}.retry`);
      if (retryUnknown) return fail(retryUnknown.code, `Unknown retry field "${retryUnknown.details.field}"`, retryUnknown.details);
      if (!isInt(rawStep.retry.maxRetries) || rawStep.retry.maxRetries < 0 || rawStep.retry.maxRetries > DAG_MAX_STEP_RETRIES) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.retry.maxRetries must be 0..${DAG_MAX_STEP_RETRIES}`, { stepId: rawStep.stepId });
      }
      const initialBackoffMs = rawStep.retry.initialBackoffMs === undefined ? DAG_DEFAULT_BACKOFF_MS : rawStep.retry.initialBackoffMs;
      if (!isInt(initialBackoffMs) || initialBackoffMs < DAG_MIN_BACKOFF_MS || initialBackoffMs > DAG_MAX_BACKOFF_MS) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.retry.initialBackoffMs must be ${DAG_MIN_BACKOFF_MS}..${DAG_MAX_BACKOFF_MS}`, { stepId: rawStep.stepId });
      }
      normalizedRetry = { maxRetries: rawStep.retry.maxRetries, initialBackoffMs };
    }

    // when 校验（结构）
    if (rawStep.when !== undefined) {
      if (!isPlainObject(rawStep.when)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.when must be an object`, { stepId: rawStep.stepId });
      }
      const whenUnknown = unknownFieldIn(rawStep.when, WHEN_KEYS, `${rawStep.stepId}.when`);
      if (whenUnknown) return fail(whenUnknown.code, `Unknown when field "${whenUnknown.details.field}"`, whenUnknown.details);
      if (typeof rawStep.when.branchStepId !== 'string' || !STEP_ID_RE.test(rawStep.when.branchStepId) || typeof rawStep.when.expected !== 'boolean') {
        return fail(DAG_ERROR_CODES.DAG_WHEN_BRANCH_INVALID, `${rawStep.stepId}.when requires valid branchStepId and boolean expected`, { stepId: rawStep.stepId });
      }
    }

    // 按 nodeType 执行 allOf/if/then 必填与互斥校验（R-02 & R-04）
    if (rawStep.nodeType === 'MCP_TOOL_CALL') {
      if (!isPlainObject(rawStep.mcpTool) || rawStep.transform !== undefined || rawStep.condition !== undefined) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}: MCP_TOOL_CALL requires mcpTool and forbids transform/condition`, { stepId: rawStep.stepId });
      }
      const mcpUnknown = unknownFieldIn(rawStep.mcpTool, MCP_TOOL_KEYS, `${rawStep.stepId}.mcpTool`);
      if (mcpUnknown) return fail(mcpUnknown.code, `Unknown mcpTool field "${mcpUnknown.details.field}"`, mcpUnknown.details);
      const { server, tool, accessMode, arguments: toolArgs } = rawStep.mcpTool;
      if (typeof tool !== 'string' || !tool.trim()) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.mcpTool.tool is required`, { stepId: rawStep.stepId });
      }
      if (isForbiddenTriggerToolName(tool)) {
        return fail(DAG_ERROR_CODES.DAG_FORBIDDEN_TOOL, `${rawStep.stepId}: trigger tool "${tool}" is forbidden`, { stepId: rawStep.stepId, tool });
      }
      // OD-02 = A：Phase 1 纯只读锁死，无条件拒绝写工具/写模式（不依赖 guardWrites）
      if (accessMode !== 'READ_ONLY' || isWriteToolName(tool)) {
        return fail(DAG_ERROR_CODES.DAG_WRITE_TOOL_DISABLED_IN_MVP, `${rawStep.stepId}: write tool or non-READ_ONLY accessMode is disabled in Phase 1 MVP`, {
          stepId: rawStep.stepId,
          tool,
          accessMode,
        });
      }
      if (server !== 'erp' && server !== 'qms') {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.mcpTool.server must be "erp" or "qms"`, { stepId: rawStep.stepId, server });
      }
      const otherServer = server === 'erp' ? 'qms' : 'erp';
      if (DAG_READ_ONLY_MCP_TOOLS[otherServer].includes(tool)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}: tool "${tool}" does not belong to server "${server}"`, { stepId: rawStep.stepId, server, tool });
      }
      if (!DAG_READ_ONLY_MCP_TOOLS[server].includes(tool)) {
        return fail(DAG_ERROR_CODES.DAG_TOOL_NOT_ALLOWED, `${rawStep.stepId}: tool "${tool}" is not in Phase 1 read-only allowlist for server "${server}"`, { stepId: rawStep.stepId, server, tool });
      }
      if (!isPlainObject(toolArgs)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.mcpTool.arguments must be an object`, { stepId: rawStep.stepId });
      }
    } else if (rawStep.nodeType === 'BUILTIN_TRANSFORM') {
      if (!isPlainObject(rawStep.transform) || rawStep.mcpTool !== undefined || rawStep.condition !== undefined) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}: BUILTIN_TRANSFORM requires transform and forbids mcpTool/condition`, { stepId: rawStep.stepId });
      }
      const trUnknown = unknownFieldIn(rawStep.transform, TRANSFORM_KEYS, `${rawStep.stepId}.transform`);
      if (trUnknown) return fail(trUnknown.code, `Unknown transform field "${trUnknown.details.field}"`, trUnknown.details);
      if (!DAG_BUILTIN_OPERATORS.includes(rawStep.transform.operator)) {
        return fail(DAG_ERROR_CODES.DAG_TRANSFORM_OPERATOR_UNSUPPORTED, `${rawStep.stepId}: unsupported operator "${String(rawStep.transform.operator)}"`, {
          stepId: rawStep.stepId,
          operator: rawStep.transform.operator,
        });
      }
      if (!isPlainObject(rawStep.transform.inputs)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.transform.inputs must be an object`, { stepId: rawStep.stepId });
      }
      if (rawStep.transform.params !== undefined && !isPlainObject(rawStep.transform.params)) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}.transform.params must be an object`, { stepId: rawStep.stepId });
      }
    } else if (rawStep.nodeType === 'CONDITION_BRANCH') {
      if (!isPlainObject(rawStep.condition) || rawStep.mcpTool !== undefined || rawStep.transform !== undefined) {
        return fail(DAG_ERROR_CODES.DAG_SCHEMA_INVALID, `${rawStep.stepId}: CONDITION_BRANCH requires condition and forbids mcpTool/transform`, { stepId: rawStep.stepId });
      }
      const condUnknown = unknownFieldIn(rawStep.condition, CONDITION_KEYS, `${rawStep.stepId}.condition`);
      if (condUnknown) return fail(condUnknown.code, `Unknown condition field "${condUnknown.details.field}"`, condUnknown.details);
      const { left, op, right } = rawStep.condition;
      if (!isPlainObject(left) || Object.keys(left).length !== 1 || typeof left.$ref !== 'string' || left.$ref.length < 5 || left.$ref.length > 160) {
        return fail(DAG_ERROR_CODES.DAG_INVALID_EXPRESSION, `${rawStep.stepId}.condition.left must be { "$ref": "..." }`, { stepId: rawStep.stepId });
      }
      if (!DAG_CONDITION_OPERATORS.includes(op)) {
        return fail(DAG_ERROR_CODES.DAG_INVALID_EXPRESSION, `${rawStep.stepId}.condition.op "${String(op)}" is invalid`, { stepId: rawStep.stepId, op });
      }
      if (op !== 'exists' && right === undefined) {
        return fail(DAG_ERROR_CODES.DAG_INVALID_EXPRESSION, `${rawStep.stepId}.condition.right is required for operator "${op}"`, { stepId: rawStep.stepId, op });
      }
      if (op === 'in' && !Array.isArray(right)) {
        return fail(DAG_ERROR_CODES.DAG_INVALID_EXPRESSION, `${rawStep.stepId}.condition.right must be an array for operator "in"`, { stepId: rawStep.stepId });
      }
    }

    const normalizedStep = {
      stepId: rawStep.stepId,
      nodeType: rawStep.nodeType,
      dependsOn: [...rawStep.dependsOn],
      ...(rawStep.when ? { when: { branchStepId: rawStep.when.branchStepId, expected: rawStep.when.expected } } : {}),
      timeoutMs: rawStep.timeoutMs,
      ...(normalizedRetry ? { retry: normalizedRetry } : {}),
      onError: 'FAIL_DAG',
      ...(rawStep.mcpTool ? { mcpTool: structuredClone(rawStep.mcpTool) } : {}),
      ...(rawStep.transform ? { transform: structuredClone(rawStep.transform) } : {}),
      ...(rawStep.condition ? { condition: structuredClone(rawStep.condition) } : {}),
    };
    stepById.set(normalizedStep.stepId, normalizedStep);
    normalizedSteps.push(normalizedStep);
  }

  // V-02：依赖存在性与自环检查
  for (const step of normalizedSteps) {
    for (const dep of step.dependsOn) {
      if (dep === step.stepId) {
        return fail(DAG_ERROR_CODES.DAG_CYCLE_DETECTED, `Self-dependency detected on step "${step.stepId}"`, { cycleStepIds: [step.stepId] });
      }
      if (!stepById.has(dep)) {
        return fail(DAG_ERROR_CODES.DAG_DEPENDENCY_NOT_FOUND, `Step "${step.stepId}" depends on unknown step "${dep}"`, { stepId: step.stepId, dependency: dep });
      }
    }
  }

  // V-03：Kahn 拓扑分层与环路检测 + 关键路径深度 <= 12
  const inDegree = new Map();
  const dependents = new Map();
  for (const step of normalizedSteps) {
    inDegree.set(step.stepId, step.dependsOn.length);
    dependents.set(step.stepId, []);
  }
  for (const step of normalizedSteps) {
    for (const dep of step.dependsOn) {
      dependents.get(dep).push(step.stepId);
    }
  }

  let frontier = normalizedSteps.filter((step) => inDegree.get(step.stepId) === 0);
  const topologicalLayers = [];
  let visited = 0;
  while (frontier.length > 0) {
    topologicalLayers.push(frontier);
    visited += frontier.length;
    const nextFrontier = [];
    for (const step of frontier) {
      for (const nextId of dependents.get(step.stepId)) {
        const deg = inDegree.get(nextId) - 1;
        inDegree.set(nextId, deg);
        if (deg === 0) nextFrontier.push(stepById.get(nextId));
      }
    }
    frontier = nextFrontier;
  }

  if (visited !== normalizedSteps.length) {
    const cycleStepIds = normalizedSteps
      .filter((step) => (inDegree.get(step.stepId) ?? 0) > 0)
      .map((step) => step.stepId)
      .slice(0, DAG_MAX_STEPS);
    return fail(DAG_ERROR_CODES.DAG_CYCLE_DETECTED, 'Cycle detected in DAG steps', { cycleStepIds });
  }

  if (topologicalLayers.length > DAG_MAX_DEPTH) {
    return fail(DAG_ERROR_CODES.DAG_BUDGET_DEPTH_EXCEEDED, `DAG depth ${topologicalLayers.length} exceeds maximum ${DAG_MAX_DEPTH}`, {
      depth: topologicalLayers.length,
      maxDepth: DAG_MAX_DEPTH,
    });
  }

  // 计算每个步骤的传递前驱集合
  const ancestorsOf = new Map();
  for (const layer of topologicalLayers) {
    for (const step of layer) {
      const ancestors = new Set();
      for (const dep of step.dependsOn) {
        ancestors.add(dep);
        for (const grand of ancestorsOf.get(dep) ?? []) ancestors.add(grand);
      }
      ancestorsOf.set(step.stepId, ancestors);
    }
  }

  // V-05 & V-07：when 传递前驱与 CONDITION_BRANCH 类型检查 + $ref 传递前驱与安全路径检查
  for (const step of normalizedSteps) {
    const ancestors = ancestorsOf.get(step.stepId);
    if (step.when) {
      const branchStep = stepById.get(step.when.branchStepId);
      if (!branchStep || !ancestors.has(step.when.branchStepId) || branchStep.nodeType !== 'CONDITION_BRANCH') {
        return fail(DAG_ERROR_CODES.DAG_WHEN_BRANCH_INVALID, `${step.stepId}.when.branchStepId "${step.when.branchStepId}" must be a transitive CONDITION_BRANCH ancestor`, {
          stepId: step.stepId,
          branchStepId: step.when.branchStepId,
        });
      }
    }

    const payloadToScan = step.nodeType === 'MCP_TOOL_CALL'
      ? step.mcpTool.arguments
      : (step.nodeType === 'BUILTIN_TRANSFORM' ? step.transform.inputs : step.condition.left);

    const refs = collectRefs(payloadToScan);
    for (const item of refs) {
      if (item.forbiddenKey) {
        return fail(DAG_ERROR_CODES.DAG_REF_PATH_INVALID, `${step.stepId} contains forbidden key "${item.forbiddenKey}"`, {
          stepId: step.stepId,
          key: item.forbiddenKey,
        });
      }
      const parsed = parseSafeRef(item.ref);
      if (!parsed.ok) {
        return fail(DAG_ERROR_CODES.DAG_REF_PATH_INVALID, `${step.stepId} contains invalid $ref "${String(item.ref)}"`, {
          stepId: step.stepId,
          path: item.path,
        });
      }
      if (parsed.kind === 'step' && !ancestors.has(parsed.stepId)) {
        return fail(DAG_ERROR_CODES.DAG_UNDECLARED_DATA_DEPENDENCY, `${step.stepId} references non-ancestor step "${parsed.stepId}"`, {
          stepId: step.stepId,
          referencedStepId: parsed.stepId,
        });
      }
    }
  }

  // V-08：outputBinding 校验（存在、非条件步骤、安全路径）
  if (!isPlainObject(plan.outputBinding)) {
    return fail(DAG_ERROR_CODES.DAG_OUTPUT_BINDING_INVALID, 'outputBinding must be an object');
  }
  const obUnknown = unknownFieldIn(plan.outputBinding, OUTPUT_BINDING_KEYS, 'outputBinding');
  if (obUnknown) return fail(obUnknown.code, `Unknown outputBinding field "${obUnknown.details.field}"`, obUnknown.details);
  const { sourceStepId, path: outputPath } = plan.outputBinding;
  if (typeof sourceStepId !== 'string' || !stepById.has(sourceStepId)) {
    return fail(DAG_ERROR_CODES.DAG_OUTPUT_BINDING_INVALID, `outputBinding.sourceStepId "${String(sourceStepId)}" does not exist`, { sourceStepId });
  }
  if (stepById.get(sourceStepId).when) {
    return fail(DAG_ERROR_CODES.DAG_OUTPUT_BINDING_CONDITIONAL_FORBIDDEN, `outputBinding.sourceStepId "${sourceStepId}" cannot point to a conditional step`, { sourceStepId });
  }
  if (outputPath !== undefined) {
    const parsedOutPath = validateFieldPath(outputPath);
    if (!parsedOutPath.ok) {
      return fail(DAG_ERROR_CODES.DAG_REF_PATH_INVALID, `outputBinding.path "${String(outputPath)}" is invalid`, { path: outputPath });
    }
  }

  const normalizedPlan = {
    schemaVersion: DAG_PLAN_SCHEMA_VERSION,
    dagId: plan.dagId,
    dagVersion: plan.dagVersion,
    executionMode: 'DAG_DETERMINISTIC',
    fallbackPolicy: 'FAIL_CLOSED',
    ...(plan.description !== undefined ? { description: plan.description } : {}),
    ...(plan.inputSchema !== undefined ? { inputSchema: structuredClone(plan.inputSchema) } : {}),
    ...(plan.outputSchema !== undefined ? { outputSchema: structuredClone(plan.outputSchema) } : {}),
    budgets: {
      timeoutMs: b.timeoutMs,
      maxStepConcurrency: b.maxStepConcurrency,
      maxRemoteCalls: b.maxRemoteCalls,
      maxStepOutputBytes,
      maxTotalMemoryBytes,
    },
    steps: normalizedSteps,
    outputBinding: {
      sourceStepId,
      ...(outputPath !== undefined ? { path: outputPath } : {}),
    },
  };

  const dagSpecDigest = computeDagSpecDigest(normalizedPlan);
  return {
    ok: true,
    normalizedPlan,
    dagSpecDigest,
    topologicalLayers,
    stepById,
    ancestorsOf,
  };
}
