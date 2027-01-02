// M5 预热（3a，E0 纯离线）：EVA L3 BusinessOutcome 脱敏经验回流契约、白名单投影与敏感信息红扫门禁。
//
// 安全与治理硬约束（100% fail-closed，默认 OFF）：
// - 独立硬开关 EVA_L3_FEEDBACK_ENABLED 仅严格接受 'true' / '1'，默认 false（OFF）；
// - 联动 DAG Kill-Switch（文件哨兵 / 内存锁存 / FS 异常确定性 fail-closed），激活时零副作用拒绝；
// - 强制要求 frozen_task_spec_verified === true、合法 sha256 frozen_spec_digest、同租户校验
//   （严禁跨租户泄漏 task_definition_id）且 template_id 属于已登记只读试点模板清单；
// - 严格采用显式字段白名单（含 metrics_summary 有限数值白名单）；检测到任意未声明字段立即 fail-closed 拒绝；
// - 确定性敏感信息红扫门禁（密钥/Token/口令/PEM/连接串/敏感本地路径/PII），命中即 EVA_L3_SENSITIVE_DATA_BLOCKED
//   且错误与审计对象绝不回显敏感原文；兼容 node-agent/tool-events.mjs 的 hash-only WAL 审计接口。
import { statSync } from 'node:fs';
import {
  DAG_ERROR_CODES,
  canonicalJson,
  deepFreeze,
  digestOf,
} from './dag-schema.mjs';
import { evaluateDagKillSwitch } from './dag-router.mjs';
import { isRegisteredPilotTemplateId } from './dag-pilot-templates.mjs';

export const EVA_L3_FEEDBACK_ENABLED_ENV = 'EVA_L3_FEEDBACK_ENABLED';
export const EVA_L3_BUSINESS_OUTCOME_SCHEMA_VERSION = 'eaagp.eva-l3-business-outcome/v1';

export const EVA_L3_REASON_CODES = Object.freeze({
  EVA_L3_FEEDBACK_DISABLED: 'EVA_L3_FEEDBACK_DISABLED',
  EVA_L3_KILL_SWITCH_ACTIVE: 'EVA_L3_KILL_SWITCH_ACTIVE',
  EVA_L3_FROZEN_SPEC_UNVERIFIED: 'EVA_L3_FROZEN_SPEC_UNVERIFIED',
  EVA_L3_FROZEN_DIGEST_INVALID: 'EVA_L3_FROZEN_DIGEST_INVALID',
  EVA_L3_TENANT_INVALID: 'EVA_L3_TENANT_INVALID',
  EVA_L3_TENANT_MISMATCH: 'EVA_L3_TENANT_MISMATCH',
  EVA_L3_TEMPLATE_NOT_ALLOWED: 'EVA_L3_TEMPLATE_NOT_ALLOWED',
  EVA_L3_UNKNOWN_FIELD_FORBIDDEN: 'EVA_L3_UNKNOWN_FIELD_FORBIDDEN',
  EVA_L3_SCHEMA_INVALID: 'EVA_L3_SCHEMA_INVALID',
  EVA_L3_SENSITIVE_DATA_BLOCKED: 'EVA_L3_SENSITIVE_DATA_BLOCKED',
  EVA_L3_EMIT_FAILED: 'EVA_L3_EMIT_FAILED',
  EVA_L3_EMITTED: 'EVA_L3_EMITTED',
});

export const EVA_L3_OUTCOME_STATUSES = Object.freeze([
  'SUCCEEDED',
  'FAILED',
  'REJECTED',
  'CANCELLED',
  'TIMED_OUT',
]);

export const EVA_L3_EXECUTION_MODES = Object.freeze([
  'DAG_DETERMINISTIC',
]);

/** 固定安全顶层字段白名单（与 EAAGP BusinessOutcome 脱敏契约 100% 对齐）。 */
export const EVA_L3_BUSINESS_OUTCOME_FIELDS = Object.freeze([
  'schema_version',
  'outcome_id',
  'tenant_id',
  'template_id',
  'task_definition_id',
  'frozen_spec_digest',
  'execution_mode',
  'outcome_status',
  'duration_ms',
  'step_count',
  'tool_call_count',
  'error_code',
  'metrics_summary',
  'desensitized_tags',
  'correlation_id',
  'lease_id',
  'recorded_at',
]);

/** metrics_summary 允许的有限数值指标白名单。 */
export const EVA_L3_ALLOWED_METRIC_KEYS = Object.freeze([
  'total_items',
  'shortage_count',
  'rework_count',
  'kitting_rate_pct',
  'material_line_count',
  'defect_record_count',
  'total_required_qty',
  'total_bad_amount',
]);

/** 允许出现在 error_code 中的受控安全枚举码白名单（拒绝任意报错原文/堆栈/SQL）。 */
export const EVA_L3_SAFE_ERROR_CODES = Object.freeze([
  ...Object.values(DAG_ERROR_CODES),
  ...Object.values(EVA_L3_REASON_CODES),
  'POOL_EXHAUSTED',
  'POOL_QUEUE_TIMEOUT',
  'ACTION_DENIED',
  'ERP_TOOL_DENIED',
  'TOOL_DENIED',
  'MCP_TOOL_DENIED',
  'LEASE_REVOKED',
  'LEASE_EXPIRED',
  'GRANT_REVOKED',
  'GRANT_EXPIRED',
  'PILOT_TEMPLATE_NOT_FOUND',
  'PILOT_TEMPLATE_DIGEST_MISMATCH',
  'PILOT_TEMPLATE_WRITE_TOOL_FORBIDDEN',
]);

const ALLOWED_TOP_FIELD_SET = new Set(EVA_L3_BUSINESS_OUTCOME_FIELDS);
const ALLOWED_METRIC_KEY_SET = new Set(EVA_L3_ALLOWED_METRIC_KEYS);
const SAFE_KNOWN_PATH_KEYS = new Set([
  ...EVA_L3_BUSINESS_OUTCOME_FIELDS,
  ...EVA_L3_ALLOWED_METRIC_KEYS,
]);
const SAFE_ERROR_CODE_SET = new Set(EVA_L3_SAFE_ERROR_CODES);
const OUTCOME_STATUS_SET = new Set(EVA_L3_OUTCOME_STATUSES);
const EXECUTION_MODE_SET = new Set(EVA_L3_EXECUTION_MODES);

const SHA256_DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const SAFE_BLOCKED_FIELD_RE = /^[a-zA-Z0-9_.-]{1,48}$/;
const TENANT_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const OUTCOME_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{1,95}$/;
const TASK_DEF_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:@-]{1,127}$/;
const SAFE_REF_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const SAFE_TAG_RE = /^[a-z0-9][a-z0-9._:-]{0,31}$/;
const ISO_TIMESTAMP_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,3})?Z$/;

const MAX_DURATION_MS = 3_600_000;
const MAX_STEP_COUNT = 32;
const MAX_TOOL_CALL_COUNT = 20;
const MAX_TAGS = 8;

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isNonNegInt = (value) => typeof value === 'number' && Number.isInteger(value) && value >= 0;

/**
 * 确定性敏感信息红扫规则集（不回显命中原文，仅报告 ruleId 与字段路径）：
 * - 明文密钥 / Token / 口令 / PEM 私钥；
 * - 数据库/消息凭据连接串与敏感本地路径；
 * - 个人隐私 PII（手机号、中国大陆 18 位身份证号、邮箱地址）。
 */
export const EVA_L3_SENSITIVE_PATTERNS = Object.freeze([
  Object.freeze({ id: 'secret_keyword_assignment', re: /(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|private[_-]?key|client[_-]?secret|enrollment[_-]?token)\s*[:=]/i }),
  Object.freeze({ id: 'secret_keyword_token', re: /\b(?:password|passwd|api_key|apikey|client_secret|private_key)\b/i }),
  Object.freeze({ id: 'bearer_token', re: /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/i }),
  Object.freeze({ id: 'sk_api_key', re: /\bsk-[A-Za-z0-9_-]{8,}\b/ }),
  Object.freeze({ id: 'github_token', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{16,}\b/ }),
  Object.freeze({ id: 'aws_access_key', re: /\bAKIA[0-9A-Z]{16}\b/ }),
  Object.freeze({ id: 'jwt_compact', re: /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/ }),
  Object.freeze({ id: 'enrollment_token', re: /\benr\.[0-9a-f]{16,}\b/i }),
  Object.freeze({ id: 'pem_private_key', re: /-----BEGIN\s+(?:[A-Z0-9 ]+\s+)?PRIVATE KEY-----/i }),
  Object.freeze({ id: 'db_connection_uri', re: /\b(?:postgres(?:ql)?|mysql|mariadb|oracle|mssql|sqlserver|mongodb(?:\+srv)?|redis|rediss|amqp|amqps):\/\/[^\s"']+/i }),
  Object.freeze({ id: 'windows_secret_path', re: /[A-Za-z]:[\\/]+(?:key|keys|secrets?|pki|eaagp[\\/]+secrets?)(?:[\\/]|$)/i }),
  Object.freeze({ id: 'unix_secret_path', re: /(?:\/run\/secrets|\/opt\/eaagp\/\.runtime\/security|\/etc\/(?:shadow|ssl\/private)|~\/\.ssh|\/\.ssh\/)/i }),
  Object.freeze({ id: 'secret_file_extension', re: /(?:^|[\s"'/\\:])[^\s"'/\\:]+\.(?:pem|key|p12|pfx|jks|keystore|jwt)(?:$|[\s"'/\\:,;])/i }),
  Object.freeze({ id: 'pii_cn_mobile', re: /(?:^|[^0-9A-Za-z])(?:\+?86[-\s]?)?1[3-9][0-9]{9}(?:[^0-9A-Za-z]|$)/ }),
  Object.freeze({ id: 'pii_cn_id_card', re: /(?:^|[^0-9A-Za-z])[1-9][0-9]{5}(?:19|20)[0-9]{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12][0-9]|3[01])[0-9]{3}[0-9Xx](?:[^0-9A-Za-z]|$)/ }),
  Object.freeze({ id: 'pii_email', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ }),
]);

/** 独立硬开关：仅严格精确匹配 'true' 或 '1'（不 trim）视为启用，其余一律 false（默认 OFF）。 */
export function isEvaL3FeedbackEnabled(env = process.env) {
  const raw = env?.[EVA_L3_FEEDBACK_ENABLED_ENV];
  return raw === 'true' || raw === '1';
}

function matchSensitiveRulesOnString(str) {
  if (typeof str !== 'string' || !str) return [];
  // 纯 SHA-256 哈希串（如 frozen_spec_digest）本身不含明文凭据或 PII，跳过防止随机十六进制串误报
  if (SHA256_DIGEST_RE.test(str)) return [];
  const hits = [];
  for (const rule of EVA_L3_SENSITIVE_PATTERNS) {
    if (rule.re.test(str)) hits.push(rule.id);
  }
  return hits;
}

function formatSafePathSegment(key) {
  if (SAFE_KNOWN_PATH_KEYS.has(key)) return `.${key}`;
  const hashPrefix = digestOf(String(key)).slice(7, 19);
  return `.[key#${hashPrefix}]`;
}

/**
 * 递归扫描全部对象键名（先于任何未声明字段处理执行）：
 * - 命中敏感规则的键名绝不回显原始键文本，仅返回 matchedRules、脱敏路径与 key sha256 哈希。
 */
function scanObjectKeysForSensitiveData(value, rootPath = '$') {
  const safeRoot = rootPath === '$' || SAFE_BLOCKED_FIELD_RE.test(rootPath) ? rootPath : '$';
  const matchedRuleSet = new Set();
  const blockedPathSet = new Set();
  let firstBlockedKeyHash = null;

  const walkKeys = (node, path, depth) => {
    if (depth > 12) return;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        walkKeys(node[i], `${path}[${i}]`, depth + 1);
      }
      return;
    }
    if (isPlainObject(node)) {
      for (const [k, v] of Object.entries(node)) {
        const nextPath = `${path}${formatSafePathSegment(k)}`;
        const keyHits = matchSensitiveRulesOnString(k);
        if (keyHits.length > 0) {
          if (!firstBlockedKeyHash) firstBlockedKeyHash = digestOf(String(k));
          for (const ruleId of keyHits) matchedRuleSet.add(ruleId);
          blockedPathSet.add(`${nextPath}.$key`);
        }
        walkKeys(v, nextPath, depth + 1);
      }
    }
  };

  walkKeys(value, safeRoot, 0);
  return Object.freeze({
    clean: matchedRuleSet.size === 0,
    matchedRules: Object.freeze([...matchedRuleSet].sort()),
    blockedPaths: Object.freeze([...blockedPathSet].sort()),
    blockedFieldHash: firstBlockedKeyHash,
  });
}

/**
 * 对任意结构的所有对象键名、字符串字段及最终 JSON 序列化串执行确定性敏感信息红扫。
 * 严禁返回敏感原文或原始非白名单键名，仅返回命中的 ruleId 与脱敏字段路径。
 */
export function scanForSensitiveData(value, rootPath = '$') {
  const safeRoot = rootPath === '$' || SAFE_BLOCKED_FIELD_RE.test(rootPath) ? rootPath : '$';
  const matchedRuleSet = new Set();
  const blockedPathSet = new Set();

  const scanString = (str, path) => {
    const hits = matchSensitiveRulesOnString(str);
    for (const ruleId of hits) {
      matchedRuleSet.add(ruleId);
      blockedPathSet.add(path);
    }
  };

  const walk = (node, path, depth) => {
    if (depth > 12) return;
    if (typeof node === 'string') {
      scanString(node, path);
      return;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        walk(node[i], `${path}[${i}]`, depth + 1);
      }
      return;
    }
    if (isPlainObject(node)) {
      for (const [k, v] of Object.entries(node)) {
        const nextPath = `${path}${formatSafePathSegment(k)}`;
        scanString(k, `${nextPath}.$key`);
        walk(v, nextPath, depth + 1);
      }
    }
  };

  walk(value, safeRoot, 0);

  // 兜底：对整包规范化序列化文本（脱去合法 sha256 摘要占位）再扫一次，防止跨字段拼接绕过
  try {
    const serialized = canonicalJson(value).replace(/sha256:[0-9a-f]{64}/g, 'sha256:<digest>');
    scanString(serialized, `${safeRoot}.$serialized`);
  } catch {
    matchedRuleSet.add('unserializable_payload');
    blockedPathSet.add(`${safeRoot}.$serialized`);
  }

  return Object.freeze({
    clean: matchedRuleSet.size === 0,
    matchedRules: Object.freeze([...matchedRuleSet].sort()),
    blockedPaths: Object.freeze([...blockedPathSet].sort()),
  });
}

function buildSafeAuditEvent({
  eventType,
  emitted,
  reasonCode,
  tenantId = null,
  templateId = null,
  taskDefinitionId = null,
  frozenSpecDigest = null,
  outcomeId = null,
  outcomeDigest = null,
  killSwitchState = 'INACTIVE',
  matchedRules = [],
  blockedField = null,
  blockedFieldHash = null,
  occurredAt,
}) {
  const safeClean = (str, re) => (
    typeof str === 'string' && re.test(str) && matchSensitiveRulesOnString(str).length === 0 ? str : null
  );
  const suppressIdentifiers = reasonCode === EVA_L3_REASON_CODES.EVA_L3_SENSITIVE_DATA_BLOCKED;
  const safeBlockedField = (
    !suppressIdentifiers
    && typeof blockedField === 'string'
    && SAFE_BLOCKED_FIELD_RE.test(blockedField)
    && matchSensitiveRulesOnString(blockedField).length === 0
  ) ? blockedField : null;
  const safeBlockedFieldHash = typeof blockedFieldHash === 'string' && SHA256_DIGEST_RE.test(blockedFieldHash)
    ? blockedFieldHash
    : (typeof blockedField === 'string' && !safeBlockedField ? digestOf(blockedField) : null);
  return deepFreeze({
    eventType,
    emitted,
    reason_code: reasonCode,
    tenant_id: suppressIdentifiers ? null : safeClean(tenantId, TENANT_ID_RE),
    template_id: isRegisteredPilotTemplateId(templateId) ? templateId : null,
    task_definition_id: suppressIdentifiers ? null : safeClean(taskDefinitionId, TASK_DEF_ID_RE),
    frozen_spec_digest: typeof frozenSpecDigest === 'string' && SHA256_DIGEST_RE.test(frozenSpecDigest) ? frozenSpecDigest : null,
    outcome_id: suppressIdentifiers ? null : safeClean(outcomeId, OUTCOME_ID_RE),
    outcome_digest: typeof outcomeDigest === 'string' && SHA256_DIGEST_RE.test(outcomeDigest) ? outcomeDigest : null,
    kill_switch_state: killSwitchState,
    matched_rules: [...matchedRules],
    blocked_field: safeBlockedField,
    blocked_field_hash: safeBlockedFieldHash,
    occurred_at: occurredAt,
  });
}

function recordToolEventSafe(toolEvents, {
  taskRunId,
  sessionId,
  emitted,
  reasonCode,
  taskDefinitionId,
  frozenSpecDigest,
  leaseId,
  correlationId,
  killSwitchState,
  durationMs,
  outcomeDigest,
  matchedRules,
}) {
  if (typeof toolEvents?.recordDirectToolEvent !== 'function') return null;
  const safeTaskRunId = typeof taskRunId === 'string' && taskRunId.trim() ? taskRunId.trim() : 'eva-l3-offline';
  const resultHash = digestOf({
    emitted,
    reasonCode,
    outcomeDigest: outcomeDigest ?? null,
    matchedRules: matchedRules ?? [],
  });
  try {
    return toolEvents.recordDirectToolEvent({
      taskRunId: safeTaskRunId,
      sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null,
      toolCallId: `eva-l3.${reasonCode.toLowerCase()}`,
      toolId: 'eva.l3.business_outcome',
      runtimeToolName: 'eva.l3.business_outcome',
      executionMode: 'DAG_DETERMINISTIC',
      phase: 'FINISHED',
      resultCode: emitted ? 'SUCCESS' : 'DENIED',
      resultHash,
      taskDefinitionId: taskDefinitionId ?? null,
      frozenSpecDigest: frozenSpecDigest ?? null,
      leaseId: leaseId ?? null,
      correlationId: correlationId ?? null,
      killSwitchState,
      durationMs: typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0 ? Math.floor(durationMs) : null,
      outcome: emitted ? 'EMITTED' : 'BLOCKED',
      reasonCode,
    });
  } catch {
    // 审计落盘异常不得泄漏原文或改写 fail-closed 结论
    return null;
  }
}

/**
 * 纯函数校验与白名单投影（不检查环境开关、不执行外发）：
 * - 强制校验治理前置（frozen_task_spec_verified=true、tenant_id 一致性、已登记只读模板、sha256 digest）；
 * - 拒绝任何未声明的顶层字段与 metrics_summary 额外字段；
 * - 强制通过敏感信息红扫门禁（先扫白名单字符串，再校验格式，最后对规范化整包复扫）。
 */
export function validateAndProjectBusinessOutcome({
  context = {},
  payload = null,
  now = () => new Date().toISOString(),
} = {}) {
  const occurredAt = typeof now === 'function' ? String(now()) : String(now);
  const ctx = isPlainObject(context) ? context : {};

  // 1) 治理前置：frozen_task_spec_verified 必须严格为 true（严禁回显/泄漏未验签 task_definition_id）
  if (ctx.frozen_task_spec_verified !== true) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_FROZEN_SPEC_UNVERIFIED,
      message: 'EVA L3 feedback requires frozen_task_spec_verified=true',
      details: { task_definition_id: null },
    };
  }

  if (!isPlainObject(payload)) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
      message: 'EVA L3 BusinessOutcome payload must be a plain object',
      details: {},
    };
  }

  // 2) 字段名先红扫：任意层级键名命中敏感规则立即 fail-closed（零原始键名回显）
  const keyScan = scanObjectKeysForSensitiveData(payload, 'outcome');
  if (!keyScan.clean) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SENSITIVE_DATA_BLOCKED,
      message: 'Sensitive data detected in field name by EVA L3 red-scan gate (blocked fail-closed)',
      details: {
        blockedField: null,
        blockedFieldHash: keyScan.blockedFieldHash,
        matchedRules: keyScan.matchedRules,
        blockedPaths: keyScan.blockedPaths,
      },
    };
  }

  // 3) 严格顶层字段白名单检查（未声明字段名仅在符合安全短标识符且未命中红扫时回显，否则置空并留哈希）
  for (const key of Object.keys(payload)) {
    if (!ALLOWED_TOP_FIELD_SET.has(key)) {
      const safeName = SAFE_BLOCKED_FIELD_RE.test(key) ? key : null;
      return {
        ok: false,
        reasonCode: EVA_L3_REASON_CODES.EVA_L3_UNKNOWN_FIELD_FORBIDDEN,
        message: safeName
          ? `Undeclared field "${safeName}" is forbidden in EVA L3 BusinessOutcome`
          : 'Undeclared field is forbidden in EVA L3 BusinessOutcome',
        details: {
          blockedField: safeName,
          blockedFieldHash: digestOf(String(key)),
        },
      };
    }
  }

  // 3) 租户合法性与跨租户隔离检查
  const tenantId = payload.tenant_id;
  if (typeof tenantId !== 'string' || !TENANT_ID_RE.test(tenantId)) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_TENANT_INVALID,
      message: 'Valid tenant_id is required for EVA L3 BusinessOutcome',
      details: { task_definition_id: null },
    };
  }
  const expectedTenantId = typeof ctx.expected_tenant_id === 'string' && ctx.expected_tenant_id.trim()
    ? ctx.expected_tenant_id.trim()
    : (typeof ctx.tenant_id === 'string' && ctx.tenant_id.trim() ? ctx.tenant_id.trim() : null);
  if (expectedTenantId && expectedTenantId !== tenantId) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_TENANT_MISMATCH,
      message: 'Cross-tenant BusinessOutcome emission is forbidden',
      details: { task_definition_id: null },
    };
  }

  // 4) 模板白名单与可信 frozen_spec_digest 检查
  if (!isRegisteredPilotTemplateId(payload.template_id)) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_TEMPLATE_NOT_ALLOWED,
      message: 'template_id is not in registered read-only pilot templates',
      details: { task_definition_id: null },
    };
  }
  if (typeof payload.frozen_spec_digest !== 'string' || !SHA256_DIGEST_RE.test(payload.frozen_spec_digest)) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_FROZEN_DIGEST_INVALID,
      message: 'Valid sha256 frozen_spec_digest is required',
      details: {},
    };
  }
  if (typeof ctx.expected_frozen_spec_digest === 'string' && ctx.expected_frozen_spec_digest !== payload.frozen_spec_digest) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_FROZEN_DIGEST_INVALID,
      message: 'frozen_spec_digest does not match verified execution digest',
      details: {},
    };
  }

  // 5) metrics_summary 额外字段检查（先于红扫拦截未声明指标键）
  if (payload.metrics_summary !== undefined && payload.metrics_summary !== null) {
    if (!isPlainObject(payload.metrics_summary)) {
      return {
        ok: false,
        reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
        message: 'metrics_summary must be a plain object',
        details: { field: 'metrics_summary' },
      };
    }
    for (const metricKey of Object.keys(payload.metrics_summary)) {
      if (!ALLOWED_METRIC_KEY_SET.has(metricKey)) {
        const candidate = `metrics_summary.${metricKey}`;
        const safeName = SAFE_BLOCKED_FIELD_RE.test(metricKey) && SAFE_BLOCKED_FIELD_RE.test(candidate)
          ? candidate
          : null;
        return {
          ok: false,
          reasonCode: EVA_L3_REASON_CODES.EVA_L3_UNKNOWN_FIELD_FORBIDDEN,
          message: safeName
            ? `Undeclared metric "${metricKey}" is forbidden in metrics_summary`
            : 'Undeclared metric is forbidden in metrics_summary',
          details: {
            blockedField: safeName,
            blockedFieldHash: digestOf(String(candidate)),
          },
        };
      }
    }
  }

  // 6) 敏感信息前置红扫（优先于字符串格式校验，确保注入密钥/PII/路径/连接串确定性触发 EVA_L3_SENSITIVE_DATA_BLOCKED 且零回显）
  const preScan = scanForSensitiveData(payload, 'outcome');
  if (!preScan.clean) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SENSITIVE_DATA_BLOCKED,
      message: 'Sensitive data detected by EVA L3 red-scan gate (blocked fail-closed)',
      details: {
        matchedRules: preScan.matchedRules,
        blockedPaths: preScan.blockedPaths,
      },
    };
  }

  // 7) 逐字段严格契约类型、枚举与边界校验
  const schemaVersion = payload.schema_version ?? EVA_L3_BUSINESS_OUTCOME_SCHEMA_VERSION;
  if (schemaVersion !== EVA_L3_BUSINESS_OUTCOME_SCHEMA_VERSION) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
      message: 'Unsupported schema_version for EVA L3 BusinessOutcome',
      details: { field: 'schema_version' },
    };
  }

  if (typeof payload.task_definition_id !== 'string' || !TASK_DEF_ID_RE.test(payload.task_definition_id)) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
      message: 'Verified same-tenant task_definition_id is required',
      details: { field: 'task_definition_id' },
    };
  }

  const executionMode = payload.execution_mode ?? 'DAG_DETERMINISTIC';
  if (!EXECUTION_MODE_SET.has(executionMode)) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
      message: 'execution_mode must be DAG_DETERMINISTIC',
      details: { field: 'execution_mode' },
    };
  }

  if (!OUTCOME_STATUS_SET.has(payload.outcome_status)) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
      message: 'outcome_status must be in allowed enum',
      details: { field: 'outcome_status' },
    };
  }

  if (!isNonNegInt(payload.duration_ms) || payload.duration_ms > MAX_DURATION_MS) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
      message: 'duration_ms must be an integer in 0..3600000',
      details: { field: 'duration_ms' },
    };
  }

  if (!isNonNegInt(payload.step_count) || payload.step_count > MAX_STEP_COUNT) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
      message: `step_count must be an integer in 0..${MAX_STEP_COUNT}`,
      details: { field: 'step_count' },
    };
  }

  if (!isNonNegInt(payload.tool_call_count) || payload.tool_call_count > MAX_TOOL_CALL_COUNT) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
      message: `tool_call_count must be an integer in 0..${MAX_TOOL_CALL_COUNT}`,
      details: { field: 'tool_call_count' },
    };
  }

  const errorCode = payload.error_code ?? null;
  if (errorCode !== null && (typeof errorCode !== 'string' || !SAFE_ERROR_CODE_SET.has(errorCode))) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
      message: 'error_code must be null or an allowlisted safe enum code',
      details: { field: 'error_code' },
    };
  }

  const metricsSummary = {};
  if (isPlainObject(payload.metrics_summary)) {
    for (const key of EVA_L3_ALLOWED_METRIC_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(payload.metrics_summary, key)) continue;
      const val = payload.metrics_summary[key];
      if (val === undefined) continue;
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
        return {
          ok: false,
          reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
          message: `metrics_summary.${key} must be a non-negative finite number`,
          details: { field: `metrics_summary.${key}` },
        };
      }
      if (key === 'kitting_rate_pct' && val > 100) {
        return {
          ok: false,
          reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
          message: 'metrics_summary.kitting_rate_pct must be in 0..100',
          details: { field: 'metrics_summary.kitting_rate_pct' },
        };
      }
      metricsSummary[key] = Number(val.toFixed(4));
    }
  }

  const rawTags = payload.desensitized_tags ?? [];
  if (!Array.isArray(rawTags) || rawTags.length > MAX_TAGS) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
      message: `desensitized_tags must be an array with at most ${MAX_TAGS} items`,
      details: { field: 'desensitized_tags' },
    };
  }
  const tagSet = new Set();
  for (const tag of rawTags) {
    if (typeof tag !== 'string' || !SAFE_TAG_RE.test(tag)) {
      return {
        ok: false,
        reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
        message: 'desensitized_tags entries must match safe short tag pattern',
        details: { field: 'desensitized_tags' },
      };
    }
    tagSet.add(tag);
  }

  const correlationId = payload.correlation_id ?? null;
  if (correlationId !== null && (typeof correlationId !== 'string' || !SAFE_REF_ID_RE.test(correlationId))) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
      message: 'correlation_id must be null or a safe identifier',
      details: { field: 'correlation_id' },
    };
  }

  const leaseId = payload.lease_id ?? null;
  if (leaseId !== null && (typeof leaseId !== 'string' || !SAFE_REF_ID_RE.test(leaseId))) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
      message: 'lease_id must be null or a safe identifier',
      details: { field: 'lease_id' },
    };
  }

  const recordedAt = payload.recorded_at ?? occurredAt;
  if (typeof recordedAt !== 'string' || !ISO_TIMESTAMP_RE.test(recordedAt)) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
      message: 'recorded_at must be an ISO-8601 UTC timestamp',
      details: { field: 'recorded_at' },
    };
  }

  const outcomeId = payload.outcome_id ?? `bo.${digestOf({
    tenant_id: tenantId,
    template_id: payload.template_id,
    frozen_spec_digest: payload.frozen_spec_digest,
    correlation_id: correlationId,
    recorded_at: recordedAt,
  }).slice(7, 23)}`;
  if (typeof outcomeId !== 'string' || !OUTCOME_ID_RE.test(outcomeId)) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SCHEMA_INVALID,
      message: 'outcome_id must match safe identifier pattern',
      details: { field: 'outcome_id' },
    };
  }

  const projected = deepFreeze({
    schema_version: EVA_L3_BUSINESS_OUTCOME_SCHEMA_VERSION,
    outcome_id: outcomeId,
    tenant_id: tenantId,
    template_id: payload.template_id,
    task_definition_id: payload.task_definition_id,
    frozen_spec_digest: payload.frozen_spec_digest,
    execution_mode: executionMode,
    outcome_status: payload.outcome_status,
    duration_ms: payload.duration_ms,
    step_count: payload.step_count,
    tool_call_count: payload.tool_call_count,
    error_code: errorCode,
    metrics_summary: metricsSummary,
    desensitized_tags: [...tagSet].sort(),
    correlation_id: correlationId,
    lease_id: leaseId,
    recorded_at: recordedAt,
  });

  // 8) 最终投影结果二次红扫兜底
  const postScan = scanForSensitiveData(projected, 'projected');
  if (!postScan.clean) {
    return {
      ok: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_SENSITIVE_DATA_BLOCKED,
      message: 'Sensitive data detected in projected EVA L3 BusinessOutcome',
      details: {
        matchedRules: postScan.matchedRules,
        blockedPaths: postScan.blockedPaths,
      },
    };
  }

  return {
    ok: true,
    outcome: projected,
    outcomeDigest: digestOf(projected),
  };
}

/**
 * 纯函数辅助：从两套只读试点模板的 executeDagTask 返回结果投影出严格白名单 BusinessOutcome 载荷。
 * 绝不透传原始工单内容、原料明细、QMS 缺陷正文或 Markdown 报表全文。
 */
export function buildBusinessOutcomePayloadFromDagResult({
  templateId,
  tenantId,
  task = {},
  dagResult = {},
  desensitizedTags = [],
  outcomeId = undefined,
  now = () => new Date().toISOString(),
} = {}) {
  const obs = isPlainObject(dagResult?.dagSummary?.observability) ? dagResult.dagSummary.observability : {};
  const usage = isPlainObject(dagResult?.dagSummary?.usage) ? dagResult.dagSummary.usage : {};
  const steps = Array.isArray(dagResult?.dagSummary?.steps) ? dagResult.dagSummary.steps : [];
  const out = isPlainObject(dagResult?.output) ? dagResult.output : {};

  let outcomeStatus = 'FAILED';
  if (dagResult?.ok === true) outcomeStatus = 'SUCCEEDED';
  else if (dagResult?.cancelled === true) outcomeStatus = 'CANCELLED';
  else if (dagResult?.errorCode === DAG_ERROR_CODES.DAG_TIMEOUT) outcomeStatus = 'TIMED_OUT';
  else if (obs.outcome === 'REJECTED') outcomeStatus = 'REJECTED';

  const metricsSummary = {};
  if (templateId === 'daily-production-report-ro' && dagResult?.ok === true) {
    if (typeof out.materialSummary?.totalRows === 'number') metricsSummary.material_line_count = out.materialSummary.totalRows;
    if (typeof out.materialSummary?.sum === 'number') metricsSummary.total_required_qty = out.materialSummary.sum;
    if (typeof out.qualitySummary?.totalRows === 'number') metricsSummary.defect_record_count = out.qualitySummary.totalRows;
    if (typeof out.qualitySummary?.sum === 'number') metricsSummary.total_bad_amount = out.qualitySummary.sum;
  } else if (templateId === 'workstation-kitting-lookup-ro' && dagResult?.ok === true) {
    if (typeof out.totalItems === 'number') metricsSummary.total_items = out.totalItems;
    if (typeof out.kittingSummary?.shortageCount === 'number') metricsSummary.shortage_count = out.kittingSummary.shortageCount;
    if (typeof out.reworkSummary?.totalRows === 'number') metricsSummary.rework_count = out.reworkSummary.totalRows;
    if (typeof out.kittingRatePct === 'number') metricsSummary.kitting_rate_pct = out.kittingRatePct;
  }

  return {
    schema_version: EVA_L3_BUSINESS_OUTCOME_SCHEMA_VERSION,
    ...(outcomeId !== undefined ? { outcome_id: outcomeId } : {}),
    tenant_id: tenantId ?? task?.tenant_id ?? null,
    template_id: templateId,
    task_definition_id: task?.frozen_task_spec_verified === true
      ? (obs.task_definition_id ?? task?.task_definition_id ?? null)
      : null,
    frozen_spec_digest: obs.frozen_spec_digest ?? dagResult?.dagSummary?.dagSpecDigest ?? null,
    execution_mode: 'DAG_DETERMINISTIC',
    outcome_status: outcomeStatus,
    duration_ms: typeof obs.duration_ms === 'number' ? Math.max(0, Math.floor(obs.duration_ms)) : (typeof usage.elapsedMs === 'number' ? Math.max(0, Math.floor(usage.elapsedMs)) : 0),
    step_count: steps.length,
    tool_call_count: typeof usage.remoteToolCalls === 'number' ? Math.max(0, Math.floor(usage.remoteToolCalls)) : 0,
    error_code: dagResult?.ok === true ? null : (dagResult?.errorCode ?? null),
    metrics_summary: metricsSummary,
    desensitized_tags: [...desensitizedTags],
    correlation_id: obs.correlation_id ?? task?.dag_trigger_meta?.correlation_id ?? null,
    lease_id: obs.lease_id ?? null,
    recorded_at: typeof now === 'function' ? String(now()) : String(now),
  };
}

/**
 * EVA L3 脱敏经验回流统一入口（纯离线、100% fail-closed、默认 OFF）。
 *
 * 门禁顺序：
 * 1) 独立硬开关 EVA_L3_FEEDBACK_ENABLED（默认 false → 立即零副作用返回 EVA_L3_FEEDBACK_DISABLED）；
 * 2) DAG Kill-Switch（文件哨兵 / 内存锁存 / FS 异常 → 确定性返回 EVA_L3_KILL_SWITCH_ACTIVE）；
 * 3) 治理前置 + 租户校验 + 白名单投影 + 敏感信息红扫；
 * 4) 全部通过后调用 onEmit（可选离线回调）、onAudit 与 toolEvents.recordDirectToolEvent（纯哈希审计）。
 */
export function emitEvaL3BusinessOutcome({
  env = process.env,
  context = {},
  payload = null,
  killSwitchFile = null,
  runtimeKillSwitch = false,
  statFn = statSync,
  onEmit = undefined,
  onAudit = undefined,
  toolEvents = undefined,
  warn = undefined,
  now = () => new Date().toISOString(),
} = {}) {
  const occurredAt = typeof now === 'function' ? String(now()) : String(now);
  const emitAuditSafe = (evt) => {
    if (typeof onAudit === 'function') {
      try {
        onAudit(evt);
      } catch {
        // 审计回调异常不得影响 fail-closed 结论
      }
    }
  };

  // 1) 硬开关 OFF：零副作用、零发射、不触发回调
  if (!isEvaL3FeedbackEnabled(env)) {
    return Object.freeze({
      emitted: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_FEEDBACK_DISABLED,
      killSwitchState: 'NOT_EVALUATED',
      outcome: null,
      outcomeDigest: null,
      auditEvent: null,
    });
  }

  // 2) Kill-Switch 联动门禁（含 FS 异常确定性 fail-closed）
  const ks = evaluateDagKillSwitch({
    env,
    killSwitchFile,
    runtimeKillSwitch,
    statFn,
    warn,
    onAudit: emitAuditSafe,
    now,
  });
  if (ks.active) {
    const auditEvent = buildSafeAuditEvent({
      eventType: 'eva.l3.feedback.blocked',
      emitted: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_KILL_SWITCH_ACTIVE,
      killSwitchState: ks.state,
      occurredAt,
    });
    emitAuditSafe(auditEvent);
    recordToolEventSafe(toolEvents, {
      taskRunId: context?.task_run_id,
      sessionId: context?.session_id,
      emitted: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_KILL_SWITCH_ACTIVE,
      killSwitchState: ks.state,
    });
    return Object.freeze({
      emitted: false,
      reasonCode: EVA_L3_REASON_CODES.EVA_L3_KILL_SWITCH_ACTIVE,
      killSwitchState: ks.state,
      outcome: null,
      outcomeDigest: null,
      auditEvent,
    });
  }

  // 3) 治理前置 + 严格白名单投影 + 敏感信息红扫
  const projected = validateAndProjectBusinessOutcome({ context, payload, now: () => occurredAt });
  if (!projected.ok) {
    const isVerifiedSameTenant = context?.frozen_task_spec_verified === true
      && projected.reasonCode !== EVA_L3_REASON_CODES.EVA_L3_TENANT_MISMATCH
      && projected.reasonCode !== EVA_L3_REASON_CODES.EVA_L3_TENANT_INVALID
      && projected.reasonCode !== EVA_L3_REASON_CODES.EVA_L3_TEMPLATE_NOT_ALLOWED;
    const auditEvent = buildSafeAuditEvent({
      eventType: 'eva.l3.feedback.blocked',
      emitted: false,
      reasonCode: projected.reasonCode,
      tenantId: isVerifiedSameTenant ? payload?.tenant_id : null,
      templateId: payload?.template_id,
      taskDefinitionId: isVerifiedSameTenant ? payload?.task_definition_id : null,
      frozenSpecDigest: payload?.frozen_spec_digest,
      killSwitchState: ks.state,
      matchedRules: projected.details?.matchedRules ?? [],
      blockedField: projected.details?.blockedField ?? projected.details?.field ?? null,
      blockedFieldHash: projected.details?.blockedFieldHash ?? null,
      occurredAt,
    });
    emitAuditSafe(auditEvent);
    recordToolEventSafe(toolEvents, {
      taskRunId: context?.task_run_id,
      sessionId: context?.session_id,
      emitted: false,
      reasonCode: projected.reasonCode,
      taskDefinitionId: auditEvent.task_definition_id,
      frozenSpecDigest: auditEvent.frozen_spec_digest,
      killSwitchState: ks.state,
      matchedRules: auditEvent.matched_rules,
    });
    return Object.freeze({
      emitted: false,
      reasonCode: projected.reasonCode,
      killSwitchState: ks.state,
      outcome: null,
      outcomeDigest: null,
      matchedRules: Object.freeze([...(projected.details?.matchedRules ?? [])]),
      blockedPaths: Object.freeze([...(projected.details?.blockedPaths ?? [])]),
      blockedField: auditEvent.blocked_field,
      blockedFieldHash: auditEvent.blocked_field_hash,
      auditEvent,
    });
  }

  // 4) 仅通过全部门禁后发射脱敏 BusinessOutcome 与纯哈希审计（安全捕获 onEmit 异常，绝不冒泡或回显原始错误堆栈）
  if (typeof onEmit === 'function') {
    try {
      onEmit(projected.outcome, { outcomeDigest: projected.outcomeDigest });
    } catch {
      const failAudit = buildSafeAuditEvent({
        eventType: 'eva.l3.feedback.emit_failed',
        emitted: false,
        reasonCode: EVA_L3_REASON_CODES.EVA_L3_EMIT_FAILED,
        tenantId: projected.outcome.tenant_id,
        templateId: projected.outcome.template_id,
        taskDefinitionId: projected.outcome.task_definition_id,
        frozenSpecDigest: projected.outcome.frozen_spec_digest,
        outcomeId: projected.outcome.outcome_id,
        outcomeDigest: projected.outcomeDigest,
        killSwitchState: ks.state,
        occurredAt,
      });
      emitAuditSafe(failAudit);
      recordToolEventSafe(toolEvents, {
        taskRunId: context?.task_run_id,
        sessionId: context?.session_id,
        emitted: false,
        reasonCode: EVA_L3_REASON_CODES.EVA_L3_EMIT_FAILED,
        taskDefinitionId: failAudit.task_definition_id,
        frozenSpecDigest: failAudit.frozen_spec_digest,
        leaseId: projected.outcome.lease_id,
        correlationId: projected.outcome.correlation_id,
        killSwitchState: ks.state,
        durationMs: projected.outcome.duration_ms,
        outcomeDigest: projected.outcomeDigest,
        matchedRules: [],
      });
      return Object.freeze({
        emitted: false,
        reasonCode: EVA_L3_REASON_CODES.EVA_L3_EMIT_FAILED,
        killSwitchState: ks.state,
        outcome: null,
        outcomeDigest: projected.outcomeDigest,
        auditEvent: failAudit,
      });
    }
  }
  const auditEvent = buildSafeAuditEvent({
    eventType: 'eva.l3.feedback.emitted',
    emitted: true,
    reasonCode: EVA_L3_REASON_CODES.EVA_L3_EMITTED,
    tenantId: projected.outcome.tenant_id,
    templateId: projected.outcome.template_id,
    taskDefinitionId: projected.outcome.task_definition_id,
    frozenSpecDigest: projected.outcome.frozen_spec_digest,
    outcomeId: projected.outcome.outcome_id,
    outcomeDigest: projected.outcomeDigest,
    killSwitchState: ks.state,
    occurredAt,
  });
  emitAuditSafe(auditEvent);
  recordToolEventSafe(toolEvents, {
    taskRunId: context?.task_run_id,
    sessionId: context?.session_id,
    emitted: true,
    reasonCode: EVA_L3_REASON_CODES.EVA_L3_EMITTED,
    taskDefinitionId: projected.outcome.task_definition_id,
    frozenSpecDigest: projected.outcome.frozen_spec_digest,
    leaseId: projected.outcome.lease_id,
    correlationId: projected.outcome.correlation_id,
    killSwitchState: ks.state,
    durationMs: projected.outcome.duration_ms,
    outcomeDigest: projected.outcomeDigest,
    matchedRules: [],
  });

  return Object.freeze({
    emitted: true,
    reasonCode: EVA_L3_REASON_CODES.EVA_L3_EMITTED,
    killSwitchState: ks.state,
    outcome: projected.outcome,
    outcomeDigest: projected.outcomeDigest,
    auditEvent,
  });
}
