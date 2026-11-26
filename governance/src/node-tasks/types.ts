/**
 * P1-12：节点任务卡协议（静态任务卡 + 报告回传）—— 契约常量与请求校验。
 *
 * 背景（Human 2026-11-26）：Manager 把任务卡放服务器 → 测试节点 Agent 下载执行 →
 * 完成后把报告回传到**服务器指定目录**。为此只引入最小基础设施：
 *   - 报告回传：POST /api/v1/node-tasks/:taskId/report（x-node-task-token 认证）；
 *   - 报告查询：GET  /api/v1/node-tasks/:taskId/reports（human admin，仅返回 index 元数据）；
 *   - 存储：NODE_TASK_EVIDENCE_DIR（默认 /data/node-task-evidence）下按 taskId 分目录，
 *     正文写 `<taskId>/<UTC timestamp>-<reportId>.json`，索引 append `<taskId>/index.jsonl`。
 *
 * 本文件只放**纯函数**（无 fs / 无 Fastify / 无 DB），便于单测与 route 复用。
 */

/** 报告回传路由前缀（全局 onRequest 只对 POST report 精确放行，见 index.ts）。 */
export const NODE_TASK_REPORT_PATH_PREFIX = '/api/v1/node-tasks/';

/** runtime_audit_event.action（不新增 SEC action registry 条目）。 */
export const NODE_TASK_REPORT_ACTION = 'node.task.report';

/** 报告正文上限 256KB（Fastify route bodyLimit，超限 413）。 */
export const MAX_NODE_TASK_REPORT_BYTES = 256 * 1024;

/** 证据目录默认值；compse bind mount 宿主 /opt/eaagp/evidence → 容器 /data/node-task-evidence。 */
export const DEFAULT_NODE_TASK_EVIDENCE_DIR = '/data/node-task-evidence';

/** 报告文件/索引 schema 版本（便于以后 expand-only 升级）。 */
export const NODE_TASK_REPORT_SCHEMA_VERSION = 'eaagp.node-task-report/v1';

/** taskId 白名单：小写字母/数字开头，3..64 位，只允许小写字母、数字、连字符（天然阻断路径穿越）。 */
export const TASK_ID_SOURCE = '[a-z0-9][a-z0-9-]{2,63}';
export const TASK_ID_PATTERN = new RegExp(`^${TASK_ID_SOURCE}$`);

/** reportId 白名单：字母/数字开头，1..128 位；用于文件名，禁止 `/`、`\`、前导 `.`。 */
export const REPORT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export const REPORT_STATUSES = ['SUCCESS', 'FAILED', 'PARTIAL'] as const;
export type NodeTaskReportStatus = (typeof REPORT_STATUSES)[number];

/** 单条步骤最多 500 条、summary 最多 8000 字符（正文总量仍受 256KB 限制）。 */
export const MAX_REPORT_STEPS = 500;
export const MAX_REPORT_SUMMARY_CHARS = 8000;
export const MAX_STEP_NAME_CHARS = 200;

export interface NodeTaskReportStep {
  /** 步骤名（必填，1..200 字符）。 */
  name: string;
  [key: string]: unknown;
}

export interface NodeTaskReportBody {
  reportId: string;
  taskId: string;
  status: NodeTaskReportStatus;
  startedAt: string;
  finishedAt: string;
  steps: NodeTaskReportStep[];
  summary: string;
  /** 结构化证据（对象或数组；不强制形状，正文由调用方自描述）。 */
  evidence: Record<string, unknown> | unknown[];
  [key: string]: unknown;
}

export interface NodeTaskReportValidation {
  ok: boolean;
  errors: string[];
  report: NodeTaskReportBody | null;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isValidTaskId(value: unknown): value is string {
  return typeof value === 'string' && TASK_ID_PATTERN.test(value);
}

function timestampOf(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * 报告正文校验（字段、时间、步骤形状）。
 *
 * 注意：**不做**正文大小校验——大小由 Fastify route `bodyLimit` 在解析阶段拒绝（413），
 * 这样 256KB 是 wire 字节上限，而不是字符串长度估算。
 */
export function validateNodeTaskReport(input: unknown, pathTaskId: string): NodeTaskReportValidation {
  const errors: string[] = [];
  if (!isPlainObject(input)) {
    return { ok: false, errors: ['body must be a JSON object'], report: null };
  }

  const reportId = input.reportId;
  if (typeof reportId !== 'string' || !REPORT_ID_PATTERN.test(reportId)) {
    errors.push('reportId must be 1..128 chars of [A-Za-z0-9._-] and start with an alphanumeric');
  }

  const taskId = input.taskId;
  if (!isValidTaskId(taskId)) {
    errors.push(`taskId must match ^${TASK_ID_SOURCE}$`);
  } else if (taskId !== pathTaskId) {
    errors.push('body.taskId must equal the :taskId path parameter');
  }

  const status = input.status;
  if (typeof status !== 'string' || !(REPORT_STATUSES as readonly string[]).includes(status)) {
    errors.push(`status must be one of ${REPORT_STATUSES.join('/')}`);
  }

  const startedAt = timestampOf(input.startedAt);
  const finishedAt = timestampOf(input.finishedAt);
  if (startedAt === null) errors.push('startedAt must be a valid ISO-8601 timestamp');
  if (finishedAt === null) errors.push('finishedAt must be a valid ISO-8601 timestamp');
  if (startedAt !== null && finishedAt !== null && finishedAt < startedAt) {
    errors.push('finishedAt must not be earlier than startedAt');
  }

  const steps = input.steps;
  if (!Array.isArray(steps)) {
    errors.push('steps must be an array');
  } else if (steps.length > MAX_REPORT_STEPS) {
    errors.push(`steps must contain at most ${MAX_REPORT_STEPS} items`);
  } else {
    steps.forEach((step, index) => {
      if (!isPlainObject(step)) {
        errors.push(`steps[${index}] must be an object`);
        return;
      }
      const name = step.name;
      if (typeof name !== 'string' || !name.trim()) {
        errors.push(`steps[${index}].name must be a non-empty string`);
      } else if (name.length > MAX_STEP_NAME_CHARS) {
        errors.push(`steps[${index}].name must be at most ${MAX_STEP_NAME_CHARS} chars`);
      }
      if (step.status !== undefined && typeof step.status !== 'string') {
        errors.push(`steps[${index}].status must be a string when present`);
      }
    });
  }

  const summary = input.summary;
  if (typeof summary !== 'string') {
    errors.push('summary must be a string');
  } else if (summary.length > MAX_REPORT_SUMMARY_CHARS) {
    errors.push(`summary must be at most ${MAX_REPORT_SUMMARY_CHARS} chars`);
  }

  const evidence = input.evidence;
  if (!isPlainObject(evidence) && !Array.isArray(evidence)) {
    errors.push('evidence must be a JSON object or array');
  }

  if (errors.length) return { ok: false, errors, report: null };
  return { ok: true, errors: [], report: input as unknown as NodeTaskReportBody };
}

/**
 * 全局 onRequest 的精确放行判定：只放行 `POST /api/v1/node-tasks/<segment>/report`。
 *
 * 为什么需要：`buildGovernanceApp` 的全局 onRequest 要求 human Bearer / mTLS / RIT；
 * 节点任务卡的认证是服务端共享 token（x-node-task-token），没有人类身份，必须在进入
 * handler 前放行。该路径仍由 handler **强制**校验 token（缺失 401 / 不匹配 403）与
 * taskId（非法 400），因此这不是匿名写口；GET 查询接口**不放行**，继续走人类认证 + admin 角色。
 *
 * 用 `<segment>` 而非合法 taskId 形状，是为了让"非法 taskId"返回契约要求的 400 而不是
 * 认证层的 401；taskId 白名单仍由 handler 第一行校验。
 */
export const NODE_TASK_REPORT_REQUEST_PATTERN = new RegExp(
  `^${NODE_TASK_REPORT_PATH_PREFIX}[^/]+/report$`,
);

export function isNodeTaskReportRequest(method: string | undefined, url: string | undefined): boolean {
  if (String(method ?? '').toUpperCase() !== 'POST') return false;
  const path = String(url ?? '').split('?')[0].split('#')[0];
  return NODE_TASK_REPORT_REQUEST_PATTERN.test(path);
}

/** 文件名 UTC 时间戳：2026-11-26T10:53:37.123Z → 20261126T105337123Z（含毫秒，降低同名概率）。 */
export function nodeTaskFileTimestamp(date: Date = new Date()): string {
  return date.toISOString().replace(/[-:]/g, '').replace('.', '');
}
