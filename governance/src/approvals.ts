/**
 * P1-8a：legacy 移动审批口（`/approvals*`）——保留 + 弃用告警 + enforce 停写。
 *
 * ## P0 事实（`docs/ops/p0-7-deploy-runbook.md` §11.2）
 *   - `POST /approvals`、`GET /approvals?status=`、`POST /approvals/:id/decide` 只靠全局认证；
 *     `approval` 表无 tenant 字段；无角色校验、无 SoD（SoD 只在 ERP 写门侧兜底）。
 *   - `legacy-write-guard.ts` 已把两条写口登记为 legacy write port，替代路由 `/api/v1/approvals`，
 *     `LEGACY_WRITE_GUARD_MODE` 默认 `warn`（放行 + 告警），仅 `enforce` 时 410 `LEGACY_WRITE_DISABLED`。
 *
 * ## 本卡（P1-8a）对 legacy 口的处置
 *   1. **保留**为兼容/过渡口；所有响应加 `Deprecation: true` / `Warning: 299` / `Link: rel="successor-version"`，
 *      并写 `legacy_approval_api_deprecated` 告警日志（便于按 host/客户端统计迁移进度）；
 *   2. **enforce**：`LEGACY_WRITE_GUARD_MODE=enforce` 时 legacy 写口返回
 *      **410 `LEGACY_APPROVAL_WRITE_DISABLED`**（比通用 `LEGACY_WRITE_DISABLED` 更精确）。
 *      实现用**路由级 `onRequest`**（Fastify 生命周期早于 `legacy-write-guard.ts` 注册的 app 级
 *      `preHandler`），因此 approvals 专用码优先于通用码；通用 guard 仍会在 `warn` 下照常记录
 *      `legacy_write_hit`，两套登记不冲突。读口（GET）不受 enforce 影响（S7 只禁写）。
 *   3. **同一数据源**：legacy 写口与新 API（`approvals-v1.ts`）共用 `approvals-store.ts` 与同一张
 *      `approval` 表；不引入双 store、不改 ERP 写门（task-81 继续按 id join）。legacy 响应保持
 *      P0 行形状（snake_case、`{error:'requester_tool_required'}` 等），避免既有调用方（移动端 /
 *      控制台 / runbook 示例）被破坏。
 *   4. **SoD**：legacy decide 仍接受 `decidedBy`（兼容移动端传工号），但
 *      `decidedBy == requester` 时返回 403 `APPROVAL_SOD_VIOLATION`（P0 会写入自审行、再被 ERP
 *      写门拒绝；此处提前拒绝，语义不变、证据更早）；`decidedBy` 缺失时保留 P0 行为并告警
 *      （ERP 写门仍以 `APPROVAL_DECIDER_MISSING` fail-closed）。
 *   5. **审计**：legacy 写走 best-effort 审计（`source=LEGACY`），审计失败不改 legacy 响应；
 *      新 API 走 strict（同事务，失败 503 回滚）。
 *
 * 回滚：本节行为只受 `LEGACY_WRITE_GUARD_MODE`（`enforce → warn|off`）与代码回退控制；
 * 数据不迁移、不删除（`approval` 表行保留），见 `docs/ops/p1-8a-legacy-approval-migration-runbook.md`。
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { sendWecomText } from './auth.js';
import { legacyWriteMode } from './legacy-write-guard.js';
import { isApprovalError } from './sec-approval-kinds.js';
import { samePrincipal } from './sec-resource-revocation.js';
import { routeActor } from './route-security.js';
import {
  LEGACY_APPROVAL_LEGACY_LIST_LIMIT, LEGACY_APPROVAL_V1_PATH, LEGACY_APPROVAL_WRITE_DISABLED_CODE,
  createLegacyApproval, decideLegacyApproval, getLegacyApproval, legacyApprovalTenantId,
  normalizeLegacyDecision, type LegacyApprovalAuditContext,
} from './approvals-store.js';
import { registerLegacyApprovalsV1Routes } from './approvals-v1.js';

export const LEGACY_APPROVALS_PATH = '/approvals';
/** 新 API 中对应「创建」与「决策」的替代入口（410 响应与 Deprecation 头都指向它们）。 */
export const LEGACY_APPROVAL_CREATE_REPLACEMENT = LEGACY_APPROVAL_V1_PATH;
export const LEGACY_APPROVAL_DECIDE_REPLACEMENT = `${LEGACY_APPROVAL_V1_PATH}/:id/decide`;

const requestIdOf = (req: FastifyRequest): string => {
  const id = (req as any).id;
  return typeof id === 'string' && id ? id : 'legacy-approval';
};

/** RFC 8594 `Deprecation` + `Warning` + `Link rel="successor-version"`；读/写口都加。 */
export function applyLegacyApprovalDeprecation(reply: FastifyReply, replacement: string): void {
  reply.header('Deprecation', 'true');
  reply.header('Warning', `299 - "legacy approvals API is deprecated; use ${replacement}"`);
  reply.header('Link', `<${replacement}>; rel="successor-version"`);
  reply.header('X-Legacy-Approval-Migration', 'P1-8a');
}

function logLegacyHit(req: FastifyRequest, replacement: string, mode: string): void {
  req.log?.warn?.({
    event: 'legacy_approval_api_deprecated',
    mode,
    method: req.method,
    path: req.url,
    replacement,
    requestId: requestIdOf(req),
  }, 'legacy approvals API was called; migrate to the v1 legacy-approval API');
}

/**
 * legacy 写口停写门（路由级 `onRequest`，早于 app 级 legacy-write-guard 的 `preHandler`）。
 * - `off`：不参与（无日志、不拦截）；
 * - `warn`（默认）：放行 + 告警日志（`legacy_approval_write_hit`）；
 * - `enforce`：410 `LEGACY_APPROVAL_WRITE_DISABLED`，handler 不执行。
 */
function legacyApprovalWriteGate(replacement: string) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const mode = legacyWriteMode();
    (req as any).legacyApprovalWriteMode = mode;
    if (mode === 'off') return;
    req.log?.warn?.({
      event: 'legacy_approval_write_hit',
      mode,
      method: req.method,
      path: req.url,
      replacement,
      requestId: requestIdOf(req),
    }, 'legacy approvals write port was called');
    if (mode !== 'enforce') return;
    applyLegacyApprovalDeprecation(reply, replacement);
    return reply.code(410).send({
      error: {
        code: LEGACY_APPROVAL_WRITE_DISABLED_CODE,
        message: 'legacy /approvals write endpoints are disabled; use the v1 legacy-approval API',
        requestId: requestIdOf(req),
        family: 'approvals',
        replacement,
        mode,
      },
    });
  };
}

function legacyAuditContext(req: FastifyRequest, actor: string): LegacyApprovalAuditContext {
  return { actor, requestId: requestIdOf(req), tenantId: legacyApprovalTenantId(), source: 'LEGACY' };
}

const legacyActor = (req: FastifyRequest): string => routeActor(((req as any).auth ?? {}) as { userId?: string; serviceId?: string; nodeId?: string });

/**
 * 注册 approvals 路由：
 *   - 新 API（`/api/v1/approvals/legacy*`）——由本函数挂载，避免改 `index.ts`（`index.ts:224`
 *     已调用 `registerApprovals(app, pool)`）；
 *   - legacy `/approvals*`——P0 兼容口，带弃用头/日志与 enforce 停写门。
 */
export function registerApprovals(app: FastifyInstance, pool: Pool) {
  // ---- 新 API（先注册；路径与 SEC v2 的 /api/v1/approvals 无冲突）----
  registerLegacyApprovalsV1Routes(app, pool);

  // ---- legacy 写口（弃用 + 可 enforce 停写）----
  app.post(
    LEGACY_APPROVALS_PATH,
    { onRequest: legacyApprovalWriteGate(LEGACY_APPROVAL_CREATE_REPLACEMENT) },
    async (req, reply) => {
      applyLegacyApprovalDeprecation(reply, LEGACY_APPROVAL_CREATE_REPLACEMENT);
      logLegacyHit(req, LEGACY_APPROVAL_CREATE_REPLACEMENT, legacyWriteMode());
      const b = req.body as any;
      if (!b?.requester || !b?.tool) return reply.code(400).send({ error: 'requester_tool_required' });
      let created: { raw: Record<string, unknown> };
      try {
        created = await createLegacyApproval(pool, {
          audit: 'best-effort',
          requester: String(b.requester),
          tool: String(b.tool),
          reason: b.reason ?? null,
          context: legacyAuditContext(req, legacyActor(req)),
          logger: req.log,
        });
      } catch (error) {
        // 参数校验失败沿用 legacy 400 语义（P0 只在缺字段时 400；其余异常保持 500 之外的明确码）。
        if (isApprovalError(error) && error.status === 400) return reply.code(400).send({ error: 'requester_tool_required' });
        throw error;
      }
      // 企业微信推送（可选）：配了 WECOM_AGENT_ID 且传了 notify 时通知审批人
      if (b.notify) {
        const sent = await sendWecomText(
          b.notify,
          `【待审批】${b.requester} 请求执行「${b.tool}」${b.reason ? '：' + b.reason : ''}`,
        );
        (created.raw as any).notified = sent;
      }
      return created.raw;
    },
  );

  app.get(LEGACY_APPROVALS_PATH, async (req, reply) => {
    applyLegacyApprovalDeprecation(reply, LEGACY_APPROVAL_CREATE_REPLACEMENT);
    logLegacyHit(req, LEGACY_APPROVAL_CREATE_REPLACEMENT, legacyWriteMode());
    const { status } = req.query as { status?: string };
    const args: unknown[] = [];
    let sql = 'SELECT * FROM approval WHERE 1=1';
    if (status) {
      args.push(status);
      sql += ` AND status = $${args.length}`;
    }
    args.push(LEGACY_APPROVAL_LEGACY_LIST_LIMIT);
    sql += ` ORDER BY created_at DESC LIMIT $${args.length}`;
    const { rows } = await pool.query(sql, args);
    return rows;
  });

  app.post(
    `${LEGACY_APPROVALS_PATH}/:id/decide`,
    { onRequest: legacyApprovalWriteGate(LEGACY_APPROVAL_DECIDE_REPLACEMENT) },
    async (req, reply) => {
      applyLegacyApprovalDeprecation(reply, LEGACY_APPROVAL_DECIDE_REPLACEMENT);
      logLegacyHit(req, LEGACY_APPROVAL_DECIDE_REPLACEMENT, legacyWriteMode());
      const { id } = req.params as { id: string };
      const b = req.body as any;
      const decision = normalizeLegacyDecision(b?.decision);
      if (!decision) return reply.code(400).send({ error: 'bad_decision' });
      const decidedBy = typeof b?.decidedBy === 'string' && b.decidedBy.trim() ? b.decidedBy.trim() : null;
      if (!decidedBy) {
        // 保留 P0 行为（P0 允许 null，此时 ERP 写门以 APPROVAL_DECIDER_MISSING fail-closed），只告警。
        req.log?.warn?.({
          event: 'legacy_approval_decider_missing',
          approvalId: id,
          requestId: requestIdOf(req),
        }, 'legacy approval decided without decidedBy; the ERP write gate will reject this approval');
      } else {
        const existing = await getLegacyApproval(pool, id);
        if (existing && samePrincipal(existing.requester, decidedBy)) {
          await reply.code(403).send({
            error: {
              code: 'APPROVAL_SOD_VIOLATION',
              message: 'the requester of an approval request cannot decide it',
              requestId: requestIdOf(req),
              details: { approvalId: existing.id, requester: existing.requester, decidedBy },
            },
          });
          return reply;
        }
      }
      try {
        const { raw } = await decideLegacyApproval(pool, {
          audit: 'best-effort',
          id,
          decision,
          decidedBy: decidedBy ?? null,
          context: legacyAuditContext(req, legacyActor(req)),
          logger: req.log,
        });
        return raw;
      } catch (error) {
        // P0 响应形状：不存在与已决策都回 404 not_found_or_decided（保持逐字节兼容）。
        if (isApprovalError(error) && (error.status === 404 || error.status === 409)) {
          return reply.code(404).send({ error: 'not_found_or_decided', id });
        }
        throw error;
      }
    },
  );
}

/** 供测试/文档引用的 legacy 路由清单（含弃用替代入口）。 */
export const LEGACY_APPROVAL_ROUTES: readonly { method: 'GET' | 'POST'; path: string; replacement: string }[] = Object.freeze([
  { method: 'POST', path: LEGACY_APPROVALS_PATH, replacement: LEGACY_APPROVAL_CREATE_REPLACEMENT },
  { method: 'GET', path: LEGACY_APPROVALS_PATH, replacement: LEGACY_APPROVAL_CREATE_REPLACEMENT },
  { method: 'POST', path: `${LEGACY_APPROVALS_PATH}/:id/decide`, replacement: LEGACY_APPROVAL_DECIDE_REPLACEMENT },
]);

/** 内部调用（不走 HTTP）也按同一停写口径判定；legacy 域内调用者据此决定是否改走新 API。 */
export function legacyApprovalInternalWriteDecision(mode = legacyWriteMode()): {
  allowed: boolean;
  reasonCode: string | null;
  replacement: string | null;
} {
  if (mode === 'enforce') return { allowed: false, reasonCode: LEGACY_APPROVAL_WRITE_DISABLED_CODE, replacement: LEGACY_APPROVAL_CREATE_REPLACEMENT };
  return { allowed: true, reasonCode: null, replacement: LEGACY_APPROVAL_CREATE_REPLACEMENT };
}
