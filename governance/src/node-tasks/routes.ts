/**
 * P1-12：节点任务卡报告回传 / 查询路由。
 *
 * 契约（详见 docs/ops/node-task-card-template.md、docs/ops/node-task-report-runbook.md）：
 *
 *   POST /api/v1/node-tasks/:taskId/report
 *     headers: x-node-task-token: <NODE_TASK_REPORT_TOKEN>
 *     body:    { reportId, taskId, status, startedAt, finishedAt, steps[], summary, evidence }
 *     201 → { storedPath, reportId, receivedAt }                 首次落盘
 *     200 → { storedPath, reportId, receivedAt, replayed: true }  同 reportId 重放（幂等）
 *     401 缺 token / 403 token 不匹配 / 400 参数或正文非法 / 413 >256KB / 500 存储或审计失败
 *
 *   GET /api/v1/node-tasks/:taskId/reports
 *     human admin（平台 admin 角色）→ 200 { taskId, count, reports:[index 元数据] }，不返回正文
 *     未认证 401 / 非 admin 403 / 非法 taskId 400
 *
 * 认证说明：POST report 没有人类身份，由 index.ts 的全局 onRequest 精确放行（仅该 POST 路径），
 * 然后**由本 handler** 用 timing-safe 比较校验共享 token；缺失 401、错误 403，绝不匿名写。
 * GET 查询接口不放行，仍走全局 human 认证 + 本 handler 的 admin 角色判定。
 *
 * 审计：写 runtime_audit_event（action=`node.task.report`，outcome=PERMIT/DENY/ERROR），
 * details 只含元数据（reportId/status/size/storedPath/errorCode），**不含报告正文**。
 * 成功路径审计失败 → 500 fail-closed（正文可能已落盘，同 reportId 重试会幂等返回并补审计）。
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { recordRuntimeAuditEvent, type RuntimeActor, type RuntimeAuditOutcome } from '../runtime-identity/audit.js';
import { PLATFORM_ADMIN_ROLES } from '../route-security.js';
import { evidenceDirFromEnv, listNodeTaskReports, storeNodeTaskReport } from './store.js';
import {
  MAX_NODE_TASK_REPORT_BYTES,
  NODE_TASK_REPORT_ACTION,
  NODE_TASK_REPORT_PATH_PREFIX,
  TASK_ID_SOURCE,
  isValidTaskId,
  validateNodeTaskReport,
} from './types.js';

export const NODE_TASK_REPORT_PATH = `${NODE_TASK_REPORT_PATH_PREFIX}:taskId/report`;
export const NODE_TASK_REPORTS_PATH = `${NODE_TASK_REPORT_PATH_PREFIX}:taskId/reports`;

/** 错误码（响应体 `error.code`；测试与 runbook 直接引用）。 */
export const NODE_TASK_ERROR_CODES = Object.freeze({
  TOKEN_NOT_CONFIGURED: 'NODE_TASK_REPORT_TOKEN_NOT_CONFIGURED',
  TOKEN_MISSING: 'NODE_TASK_TOKEN_MISSING',
  TOKEN_INVALID: 'NODE_TASK_TOKEN_INVALID',
  INVALID_TASK_ID: 'INVALID_TASK_ID',
  INVALID_REPORT: 'INVALID_REPORT',
  INVALID_JSON_BODY: 'INVALID_JSON_BODY',
  REPORT_TOO_LARGE: 'NODE_TASK_REPORT_TOO_LARGE',
  UNSUPPORTED_CONTENT_TYPE: 'UNSUPPORTED_CONTENT_TYPE',
  STORE_FAILED: 'NODE_TASK_REPORT_STORE_FAILED',
  AUDIT_UNAVAILABLE: 'NODE_TASK_REPORT_AUDIT_UNAVAILABLE',
  UNAUTHORIZED: 'UNAUTHORIZED',
  ADMIN_REQUIRED: 'ADMIN_REQUIRED',
  REQUEST_FAILED: 'NODE_TASK_REQUEST_FAILED',
});

export interface NodeTaskRouteOptions {
  /** 覆盖 NODE_TASK_EVIDENCE_DIR（缺省读 env；测试可注入 tmp 目录）。 */
  evidenceDir?: string;
  /** 覆盖 NODE_TASK_REPORT_TOKEN（缺省读 env）。 */
  reportToken?: string;
  /** runtime_audit_event.tenant_id（缺省 NODE_TASK_REPORT_TENANT_ID → SERVICE_TENANT_ID → default）。 */
  tenantId?: string;
}

interface ErrorBody {
  error: { code: string; message: string; details?: unknown };
}

function errorBody(code: string, message: string, details?: unknown): ErrorBody {
  return details === undefined ? { error: { code, message } } : { error: { code, message, details } };
}

function headerValue(req: FastifyRequest, name: string): string {
  const raw = req.headers[name];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' ? value.trim() : '';
}

function reportTokenOf(options: NodeTaskRouteOptions): string {
  return (options.reportToken ?? process.env.NODE_TASK_REPORT_TOKEN ?? '').trim();
}

function evidenceDirOf(options: NodeTaskRouteOptions): string {
  return options.evidenceDir?.trim() || evidenceDirFromEnv();
}

function tenantIdOf(options: NodeTaskRouteOptions): string {
  return (
    options.tenantId?.trim()
    || process.env.NODE_TASK_REPORT_TENANT_ID?.trim()
    || process.env.SERVICE_TENANT_ID?.trim()
    || 'default'
  );
}

/**
 * timing-safe token 比较：先各自 SHA-256 再 timingSafeEqual，长度不同也不会短路/抛错，
 * 避免通过响应时间推断 token 长度。
 */
export function nodeTaskTokenMatches(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const providedDigest = createHash('sha256').update(provided, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

interface AuditInput {
  tenantId: string;
  taskId: string | null;
  outcome: RuntimeAuditOutcome;
  details: Record<string, unknown>;
  /** 仅成功路径传 reportId：同报告重放复用同一 event_id（ON CONFLICT DO NOTHING，不重复留证）。 */
  reportId?: string | null;
}

/**
 * 写运行侧审计；返回是否成功。
 * 拒绝路径 best-effort（审计不可用不改变 401/403/400 结论）；成功路径由调用方 fail-closed。
 */
async function recordReportAudit(pool: Pool, input: AuditInput): Promise<boolean> {
  const actor: RuntimeActor = {
    runtimeIdentity: 'node-task:report',
    tenantId: input.tenantId,
    sessionId: null,
    taskId: input.taskId,
    grantId: null,
    delegatedBy: null,
  };
  try {
    await recordRuntimeAuditEvent(pool, {
      runtimeActor: actor,
      action: NODE_TASK_REPORT_ACTION,
      resource: input.taskId ? `node-task/${input.taskId}` : 'node-task/report',
      outcome: input.outcome,
      requestId: input.reportId ?? null,
      // 只留元数据：报告正文（summary/steps/evidence）绝不进审计。
      details: input.details,
    });
    return true;
  } catch {
    return false;
  }
}

async function handleNodeTaskReport(
  req: FastifyRequest,
  reply: FastifyReply,
  pool: Pool,
  options: NodeTaskRouteOptions,
): Promise<FastifyReply> {
  const params = req.params as { taskId?: unknown };
  const taskId = typeof params.taskId === 'string' ? params.taskId : '';
  if (!isValidTaskId(taskId)) {
    return reply
      .code(400)
      .send(errorBody(NODE_TASK_ERROR_CODES.INVALID_TASK_ID, `taskId must match ^${TASK_ID_SOURCE}$`));
  }

  const tenantId = tenantIdOf(options);
  const expectedToken = reportTokenOf(options);
  if (!expectedToken) {
    // 服务端未配置 token：fail-closed，且绝不落盘（配置错误不是客户端问题）。
    await recordReportAudit(pool, {
      tenantId,
      taskId,
      outcome: 'ERROR',
      details: { taskId, errorCode: NODE_TASK_ERROR_CODES.TOKEN_NOT_CONFIGURED },
    });
    return reply
      .code(500)
      .send(errorBody(NODE_TASK_ERROR_CODES.TOKEN_NOT_CONFIGURED, 'NODE_TASK_REPORT_TOKEN is not configured on the server'));
  }

  const providedToken = headerValue(req, 'x-node-task-token');
  if (!providedToken) {
    await recordReportAudit(pool, {
      tenantId,
      taskId,
      outcome: 'DENY',
      details: { taskId, errorCode: NODE_TASK_ERROR_CODES.TOKEN_MISSING },
    });
    return reply
      .code(401)
      .send(errorBody(NODE_TASK_ERROR_CODES.TOKEN_MISSING, 'x-node-task-token header is required'));
  }
  if (!nodeTaskTokenMatches(providedToken, expectedToken)) {
    await recordReportAudit(pool, {
      tenantId,
      taskId,
      outcome: 'DENY',
      details: { taskId, errorCode: NODE_TASK_ERROR_CODES.TOKEN_INVALID },
    });
    return reply
      .code(403)
      .send(errorBody(NODE_TASK_ERROR_CODES.TOKEN_INVALID, 'x-node-task-token is not valid'));
  }

  const validation = validateNodeTaskReport(req.body, taskId);
  if (!validation.ok || !validation.report) {
    await recordReportAudit(pool, {
      tenantId,
      taskId,
      outcome: 'DENY',
      details: { taskId, errorCode: NODE_TASK_ERROR_CODES.INVALID_REPORT, reasons: validation.errors.slice(0, 10) },
    });
    return reply
      .code(400)
      .send(errorBody(NODE_TASK_ERROR_CODES.INVALID_REPORT, 'report body failed validation', { reasons: validation.errors }));
  }
  const report = validation.report;

  // 正文大小由 route bodyLimit 拦在解析阶段；这里记录解析后 JSON 的字节数供索引/审计使用。
  const size = Buffer.byteLength(JSON.stringify(req.body), 'utf8');

  let stored;
  try {
    stored = await storeNodeTaskReport({ evidenceDir: evidenceDirOf(options), taskId, report, size });
  } catch (error) {
    req.log.error({ err: error, taskId, reportId: report.reportId }, 'node task report could not be stored');
    await recordReportAudit(pool, {
      tenantId,
      taskId,
      outcome: 'ERROR',
      details: { taskId, reportId: report.reportId, size, errorCode: NODE_TASK_ERROR_CODES.STORE_FAILED },
    });
    return reply
      .code(500)
      .send(errorBody(NODE_TASK_ERROR_CODES.STORE_FAILED, 'report could not be persisted to the evidence directory'));
  }

  const audited = await recordReportAudit(pool, {
    tenantId,
    taskId,
    outcome: 'PERMIT',
    reportId: report.reportId,
    details: {
      taskId,
      reportId: report.reportId,
      status: report.status,
      size,
      storedPath: stored.storedPath,
      replayed: stored.replayed,
    },
  });
  if (!audited) {
    req.log.error({ taskId, reportId: report.reportId }, 'node task report audit record could not be written');
    return reply.code(500).send(
      errorBody(
        NODE_TASK_ERROR_CODES.AUDIT_UNAVAILABLE,
        'report was stored but its audit record could not be written; retry with the same reportId',
      ),
    );
  }

  const base = { storedPath: stored.storedPath, reportId: stored.reportId, receivedAt: stored.receivedAt };
  return stored.replayed
    ? reply.code(200).send({ ...base, replayed: true })
    : reply.code(201).send(base);
}

async function handleListNodeTaskReports(
  req: FastifyRequest,
  reply: FastifyReply,
  options: NodeTaskRouteOptions,
): Promise<FastifyReply> {
  const params = req.params as { taskId?: unknown };
  const taskId = typeof params.taskId === 'string' ? params.taskId : '';
  if (!isValidTaskId(taskId)) {
    return reply
      .code(400)
      .send(errorBody(NODE_TASK_ERROR_CODES.INVALID_TASK_ID, `taskId must match ^${TASK_ID_SOURCE}$`));
  }

  // 全局 onRequest 已保证人类身份；这里再按平台 admin 角色收口（节点/服务 mTLS 无 userId → 403）。
  const auth = (req as unknown as { auth?: { userId?: unknown; roles?: unknown } }).auth;
  if (!auth || typeof auth.userId !== 'string' || !auth.userId) {
    return reply.code(401).send(errorBody(NODE_TASK_ERROR_CODES.UNAUTHORIZED, 'human authentication is required'));
  }
  const roles = Array.isArray(auth.roles)
    ? auth.roles.filter((role): role is string => typeof role === 'string')
    : [];
  if (!roles.some((role) => PLATFORM_ADMIN_ROLES.includes(role))) {
    return reply
      .code(403)
      .send(errorBody(NODE_TASK_ERROR_CODES.ADMIN_REQUIRED, 'platform admin role is required to read node task reports'));
  }

  try {
    const reports = await listNodeTaskReports({ evidenceDir: evidenceDirOf(options), taskId });
    // 只返回 index 元数据：绝不返回报告正文（summary/steps/evidence）。
    return reply.code(200).send({ taskId, count: reports.length, reports });
  } catch (error) {
    req.log.error({ err: error, taskId }, 'node task reports index could not be read');
    return reply
      .code(500)
      .send(errorBody(NODE_TASK_ERROR_CODES.REQUEST_FAILED, 'report index could not be read'));
  }
}

/**
 * 注册 P1-12 路由。
 *
 * 路由放进独立封装插件：`setErrorHandler` 只作用于本模块（把 Fastify 的 413/400/415
 * 解析错误映射为明确错误码），不覆盖治理面其他路由的全局错误处理。
 * 父级 onRequest（认证）/ preHandler（PEP、legacy guard）仍按 Fastify 语义继承。
 */
export function registerNodeTaskRoutes(
  app: FastifyInstance,
  pool: Pool,
  options: NodeTaskRouteOptions = {},
): void {
  app.register(async (scope) => {
    scope.setErrorHandler((error, req, reply) => {
      const statusCode = typeof (error as { statusCode?: unknown }).statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;
      const code = typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : '';
      if (statusCode >= 500) req.log.error({ err: error, code }, 'node task request failed');

      if (statusCode === 413 || code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
        return reply.code(413).send(
          errorBody(
            NODE_TASK_ERROR_CODES.REPORT_TOO_LARGE,
            `report body must not exceed ${MAX_NODE_TASK_REPORT_BYTES} bytes`,
          ),
        );
      }
      if (statusCode === 415 || code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
        return reply
          .code(400)
          .send(errorBody(NODE_TASK_ERROR_CODES.UNSUPPORTED_CONTENT_TYPE, 'report body must be application/json'));
      }
      if (statusCode === 400) {
        return reply
          .code(400)
          .send(errorBody(NODE_TASK_ERROR_CODES.INVALID_JSON_BODY, 'report body must be a valid JSON object'));
      }
      return reply
        .code(500)
        .send(errorBody(NODE_TASK_ERROR_CODES.REQUEST_FAILED, 'node task request failed'));
    });

    scope.post(
      NODE_TASK_REPORT_PATH,
      { bodyLimit: MAX_NODE_TASK_REPORT_BYTES },
      async (req, reply) => handleNodeTaskReport(req, reply, pool, options),
    );
    scope.get(
      NODE_TASK_REPORTS_PATH,
      async (req, reply) => handleListNodeTaskReports(req, reply, options),
    );
  });
}
