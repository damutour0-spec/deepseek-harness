/**
 * P1-8a：legacy 移动审批（`approval` 单表）共享存储层 + 租户/SoD 口径。
 *
 * 背景（`docs/ops/p0-7-deploy-runbook.md` §11.2）：legacy `/approvals*` 只靠全局认证，
 * 没有角色/租户校验；`approval` 表本身**没有** tenant 字段。ERP 写门（task-81，
 * `integrations/erp-write.ts:223-306`）按 id join 本表校验 `status='approved'`、
 * `tool` 匹配、`decided_by <> requester`。因此本卡**不改表结构**（expand-only 的逐行
 * tenant 迁移留 P2），而是：
 *
 *   1. 新 API（`/api/v1/approvals/legacy*`）与 legacy API（`/approvals*`）**共用同一数据源**
 *      （同一张 `approval` 表），不引入第二份 store、不投影进 SEC `approvals`
 *      （`phase2-p1-mkt-sec-run.md` §2.3「P1 不新增 kind」）——这就是「双写过渡」的
 *      「同一数据源」选项：任一侧写入，另一侧立即可读；
 *   2. 租户模型：整张表绑定到一个 legacy 租户 `LEGACY_APPROVAL_TENANT_ID`（默认 `default`），
 *      调用者必须是该租户的 active 成员（`AUTH_DISABLED=true` 时跳过，与 `sec-approvals.ts`
 *      的 Q-01 口径一致）。逐行 tenant 需要 expand-only 迁移，本卡不做；
 *   3. SoD（职责分离）：决策人一律取**服务端身份**（`req.auth.userId`），不接受客户端自报；
 *      `decided_by === requester` → `APPROVAL_SOD_VIOLATION`；此外用创建审计
 *      （`authz_log`：`action=sec.approval.request`、`resource=approval:<id>`）记录**创建人**，
 *      创建人也不得审批自己创建的单据（防止「把 requester 写成别人再自审」绕过 SoD）；
 *   4. 审计：放行审计与业务写入**同一事务**（失败 503 `AUTHZ_AUDIT_UNAVAILABLE`，整体回滚）；
 *      legacy 写口保持「best-effort 审计」（审计失败不改 legacy 响应，只告警），避免改变既有行为。
 *
 * 表结构（`governance/db/schema.sql` / `migration-p2.sql`）：
 *   `id BIGSERIAL / requester / tool / reason / status('pending'|'approved'|'rejected') /
 *    decided_by / created_at / decided_at`。
 *
 * 本文件只做数据访问与纯函数校验，不注册路由；路由分别在 `approvals.ts`（legacy）与
 * `approvals-v1.ts`（新 API）。
 */
import type { Pool, PoolClient } from 'pg';
import { approvalFail, SEC_APPROVAL_ACTIONS } from './sec-approval-kinds.js';
import { samePrincipal } from './sec-resource-revocation.js';
import { writeRouteAudit, type RouteSecurityDb } from './route-security.js';

/** legacy 审批单表名（ERP 写门 `ERP_APPROVAL_TABLE` 同值；registry 测试会校验，防漂移）。 */
export const LEGACY_APPROVAL_TABLE = 'approval';

/** 整表绑定的 legacy 租户；逐行 tenant 由 P2 expand-only 迁移提供。 */
export const LEGACY_APPROVAL_TENANT_ENV = 'LEGACY_APPROVAL_TENANT_ID';
export const LEGACY_APPROVAL_DEFAULT_TENANT = 'default';

/** 新 API 基路径（与 SEC v2 的 `/api/v1/approvals` 共存：静态子路径优先于 `/:approvalId`）。 */
export const LEGACY_APPROVAL_V1_PATH = '/api/v1/approvals/legacy';
/** legacy 写口在 enforce 下的专用错误码（比通用 `LEGACY_WRITE_DISABLED` 更精确）。 */
export const LEGACY_APPROVAL_WRITE_DISABLED_CODE = 'LEGACY_APPROVAL_WRITE_DISABLED';

export const LEGACY_APPROVAL_STATUSES = Object.freeze(['pending', 'approved', 'rejected'] as const);
export type LegacyApprovalStatus = (typeof LEGACY_APPROVAL_STATUSES)[number];

/**
 * 允许决策 legacy 审批单的角色：平台管理员 + 租户管理员。
 * 与 `route-security.ts` 的 PLATFORM_ADMIN_ROLES / TENANT_ADMIN_ROLES 同源，避免两处漂移。
 */
export const LEGACY_APPROVAL_DECIDER_ROLES: readonly string[] = Object.freeze(['admin', 'tenant-admin', 'tenant-gateway-admin']);

/** 审计 action 复用已登记的 SEC canonical Action（不新增 Action、不改 action-registry）。 */
export const LEGACY_APPROVAL_ACTIONS = Object.freeze({
  request: SEC_APPROVAL_ACTIONS.request,
  read: SEC_APPROVAL_ACTIONS.read,
  decide: SEC_APPROVAL_ACTIONS.decide,
});

export const LEGACY_APPROVAL_LIMIT_DEFAULT = 50;
export const LEGACY_APPROVAL_LIMIT_MAX = 200;
/** legacy 列表硬上限（保持 `approvals.ts` P0 行为：最近 200 条）。 */
export const LEGACY_APPROVAL_LEGACY_LIST_LIMIT = 200;

const MAX_FIELD = 200;
const MAX_REASON = 2000;

type Db = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export interface LegacyApprovalRow {
  id: string;
  requester: string;
  tool: string;
  reason: string | null;
  status: string;
  decidedBy: string | null;
  createdAt: string | null;
  decidedAt: string | null;
}

export interface LegacyApprovalAuditContext {
  actor: string;
  requestId: string;
  tenantId: string;
  /** `API_V1`（新 API）或 `LEGACY`（旧写口），便于按来源筛选审计。 */
  source: 'API_V1' | 'LEGACY';
  dataScope?: Record<string, unknown>;
}

const iso = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const date = new Date(String(value));
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
};

/** DB 行 → 对外投影（camelCase；`id` 统一字符串，BIGSERIAL 不丢精度）。 */
export function projectLegacyApproval(row: Record<string, unknown>): LegacyApprovalRow {
  return {
    id: String(row.id ?? ''),
    requester: String(row.requester ?? ''),
    tool: String(row.tool ?? ''),
    reason: row.reason === null || row.reason === undefined ? null : String(row.reason),
    status: normalizeLegacyApprovalStatus(row.status) ?? String(row.status ?? ''),
    decidedBy: row.decided_by === null || row.decided_by === undefined ? null : String(row.decided_by),
    createdAt: iso(row.created_at),
    decidedAt: iso(row.decided_at),
  };
}

export function normalizeLegacyApprovalStatus(value: unknown): LegacyApprovalStatus | null {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return (LEGACY_APPROVAL_STATUSES as readonly string[]).includes(raw) ? (raw as LegacyApprovalStatus) : null;
}

/**
 * 决策入参归一：兼容 legacy `approved|rejected` 与 `approve|reject`（大小写不敏感）。
 * 与 SEC `normalizeDecision` 同义，但输出 legacy 表存储值 `approved|rejected`。
 */
export function normalizeLegacyDecision(value: unknown): 'approved' | 'rejected' | null {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (raw === 'approve' || raw === 'approved') return 'approved';
  if (raw === 'reject' || raw === 'rejected') return 'rejected';
  return null;
}

/** 业务单号（BIGSERIAL）：只接受十进制数字，避免把非法 id 送进 PG 触发类型错误。 */
export function normalizeLegacyApprovalId(value: unknown): string | null {
  const raw = typeof value === 'string' ? value.trim() : '';
  return /^\d{1,19}$/.test(raw) ? raw : null;
}

function boundedText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) return null;
  // 控制字符（除常见空白）不允许进入审计/通知链路。
  return /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(trimmed) ? null : trimmed;
}

export function normalizeLegacyRequester(value: unknown): string | null {
  return boundedText(value, MAX_FIELD);
}

export function normalizeLegacyTool(value: unknown): string | null {
  return boundedText(value, MAX_FIELD);
}

export function normalizeLegacyReason(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  return boundedText(value, MAX_REASON);
}

/* ============================ 租户口径 ============================ */

export function legacyApprovalTenantId(): string {
  const raw = String(process.env[LEGACY_APPROVAL_TENANT_ENV] ?? '').trim();
  return raw || LEGACY_APPROVAL_DEFAULT_TENANT;
}

const authDisabled = () => process.env.AUTH_DISABLED === 'true';

/** 调用者可见租户：人类 tenantIds；服务 serviceTenantId；节点 tenantId。 */
export function callerTenantIds(auth: { tenantIds?: unknown; serviceTenantId?: unknown; tenantId?: unknown } | undefined): string[] {
  const list: string[] = [];
  if (Array.isArray(auth?.tenantIds)) {
    for (const id of auth!.tenantIds) if (typeof id === 'string' && id.trim()) list.push(id.trim());
  }
  if (typeof auth?.serviceTenantId === 'string' && auth.serviceTenantId.trim()) list.push(auth.serviceTenantId.trim());
  if (typeof auth?.tenantId === 'string' && auth.tenantId.trim()) list.push(auth.tenantId.trim());
  return [...new Set(list)];
}

/**
 * 租户成员校验（fail-closed）。`AUTH_DISABLED=true` 跳过：`index.ts` 注入的 dev 身份没有
 * tenantIds，与 `sec-approvals.ts` / `fleet-auth.ts` 的开发口径保持一致；生产禁止启用。
 */
export function isLegacyApprovalTenantMember(auth: { tenantIds?: unknown; serviceTenantId?: unknown; tenantId?: unknown } | undefined): boolean {
  if (authDisabled()) return true;
  return callerTenantIds(auth).includes(legacyApprovalTenantId());
}

export function isLegacyApprovalDeciderRoles(roles: unknown): boolean {
  if (authDisabled()) return true;
  const set = new Set((Array.isArray(roles) ? roles : []).map((role) => String(role).trim().toLowerCase()));
  return LEGACY_APPROVAL_DECIDER_ROLES.some((role) => set.has(role));
}

export function legacyApprovalResource(id: string | number): string {
  return `approval:${String(id)}`;
}

/* ============================ 读 ============================ */

export async function listLegacyApprovals(
  db: Db,
  options: { status?: string | null; limit?: number } = {},
): Promise<LegacyApprovalRow[]> {
  const args: unknown[] = [];
  let sql = `SELECT id, requester, tool, reason, status, decided_by, created_at, decided_at FROM ${LEGACY_APPROVAL_TABLE} WHERE 1=1`;
  const status = options.status === undefined || options.status === null || options.status === 'all'
    ? null
    : String(options.status).trim().toLowerCase();
  if (status) {
    // 非法状态不猜：直接返回空集，避免把过滤条件当字符串拼接注入。
    if (!normalizeLegacyApprovalStatus(status)) return [];
    args.push(status);
    sql += ` AND status = $${args.length}`;
  }
  const limit = Math.min(
    Math.max(Number.isSafeInteger(options.limit) && (options.limit as number) > 0 ? (options.limit as number) : LEGACY_APPROVAL_LIMIT_DEFAULT, 1),
    LEGACY_APPROVAL_LIMIT_MAX,
  );
  args.push(limit);
  sql += ` ORDER BY created_at DESC, id DESC LIMIT $${args.length}`;
  const { rows } = await db.query(sql, args);
  return rows.map(projectLegacyApproval);
}

export async function getLegacyApproval(db: Db, id: string): Promise<LegacyApprovalRow | null> {
  const normalized = normalizeLegacyApprovalId(id);
  if (!normalized) return null;
  const { rows } = await db.query(
    `SELECT id, requester, tool, reason, status, decided_by, created_at, decided_at FROM ${LEGACY_APPROVAL_TABLE} WHERE id = $1`,
    [normalized],
  );
  return rows[0] ? projectLegacyApproval(rows[0]) : null;
}

/**
 * 创建人（SoD 第二道证据）：从放行审计读回第一条 `sec.approval.request` 的 actor。
 * 审计不可用/无记录 → null（此时只按 `requester` 做 SoD，不因缺证据而放宽为自审允许）。
 */
export async function legacyApprovalCreator(db: Db, id: string | number): Promise<string | null> {
  try {
    const { rows } = await db.query(
      `SELECT user_id FROM authz_log WHERE action = $1 AND resource = $2 AND allowed = true ORDER BY id ASC LIMIT 1`,
      [LEGACY_APPROVAL_ACTIONS.request, legacyApprovalResource(id)],
    );
    const actor = rows[0]?.user_id;
    return typeof actor === 'string' && actor.trim() ? actor.trim() : null;
  } catch {
    return null;
  }
}

/* ============================ 写（含审计） ============================ */

export interface LegacyApprovalAuditMode {
  /** `strict`：审计失败即 503（新 API，fail-closed）；`best-effort`：仅告警（legacy 行为不变）。 */
  audit: 'strict' | 'best-effort';
  logger?: { warn?: (obj: unknown, msg?: string) => void };
}

async function auditAllowOrFail(
  db: Db,
  mode: LegacyApprovalAuditMode,
  context: LegacyApprovalAuditContext,
  resource: string,
  action: string,
  dataScope: Record<string, unknown>,
): Promise<boolean> {
  const written = await writeRouteAudit(db as RouteSecurityDb, {
    actor: context.actor,
    resource,
    action,
    requestId: context.requestId,
    reason: 'ALLOW',
    allowed: true,
    dataScope: { tenantId: context.tenantId, source: context.source, ...dataScope, ...(context.dataScope ?? {}) },
  });
  if (!written) {
    if (mode.audit === 'strict') {
      throw approvalFail(503, 'AUTHZ_AUDIT_UNAVAILABLE', 'audit persistence failed; approval change rolled back');
    }
    mode.logger?.warn?.({ event: 'legacy_approval_audit_failed', resource, action, requestId: context.requestId }, 'legacy approval audit could not be persisted (best-effort)');
  }
  return written;
}

export interface CreateLegacyApprovalInput extends LegacyApprovalAuditMode {
  requester: string;
  tool: string;
  reason?: string | null;
  context: LegacyApprovalAuditContext;
}

/** INSERT + 放行审计（审计入参由调用方在同一事务内提供）。`raw` 供 legacy 口保持 P0 行形状。 */
export async function createLegacyApproval(db: Db, input: CreateLegacyApprovalInput): Promise<{ raw: Record<string, unknown>; row: LegacyApprovalRow; audited: boolean }> {
  const requester = normalizeLegacyRequester(input.requester);
  const tool = normalizeLegacyTool(input.tool);
  if (!requester) throw approvalFail(400, 'APPROVAL_PAYLOAD_INVALID', 'requester is required (1..200 characters)');
  if (!tool) throw approvalFail(400, 'APPROVAL_PAYLOAD_INVALID', 'tool is required (1..200 characters)');
  // legacy 兼容：空字符串/纯空白 reason 视为「无理由」（P0 会写 ''；语义一致，ERP 写门不读该列）。
  let reason: string | null = null;
  if (input.reason !== undefined && input.reason !== null) {
    if (typeof input.reason !== 'string') throw approvalFail(400, 'APPROVAL_PAYLOAD_INVALID', 'reason must be a string');
    reason = normalizeLegacyReason(input.reason);
    if (reason === null && input.reason.trim()) {
      throw approvalFail(400, 'APPROVAL_PAYLOAD_INVALID', `reason must be 1..${MAX_REASON} printable characters`);
    }
  }
  const { rows } = await db.query(
    `INSERT INTO ${LEGACY_APPROVAL_TABLE} (requester, tool, reason) VALUES ($1,$2,$3) RETURNING *`,
    [requester, tool, reason],
  );
  const raw = rows[0] as Record<string, unknown>;
  const row = projectLegacyApproval(raw);
  const audited = await auditAllowOrFail(db, input, input.context, legacyApprovalResource(row.id), LEGACY_APPROVAL_ACTIONS.request, {
    requester: row.requester, tool: row.tool, approvalId: row.id, status: row.status,
  });
  return { raw, row, audited };
}

export interface DecideLegacyApprovalInput extends LegacyApprovalAuditMode {
  id: string;
  decision: 'approved' | 'rejected';
  /**
   * 决策人：新 API 一律传服务端身份（`req.auth.userId`）；
   * legacy 口为兼容 P0 允许 `null`（P0 可写空 decided_by，该行随后被 ERP 写门以
   * `APPROVAL_DECIDER_MISSING` fail-closed 拒绝）。
   */
  decidedBy: string | null;
  context: LegacyApprovalAuditContext;
  /** 拒绝理由（仅入审计；`approval` 表无该列，不改表）。 */
  note?: string | null;
}

/**
 * 决策 + 放行审计（同一事务）。
 * 状态 CAS：只用 `WHERE id=$1 AND status='pending'` 更新；未命中时区分「不存在」404 与
 * 「已决策」409，避免把并发双决策写成两次成功。
 */
export async function decideLegacyApproval(db: Db, input: DecideLegacyApprovalInput): Promise<{ raw: Record<string, unknown>; row: LegacyApprovalRow; audited: boolean }> {
  const id = normalizeLegacyApprovalId(input.id);
  if (!id) throw approvalFail(404, 'APPROVAL_NOT_FOUND', 'approval not found');
  const decidedBy = input.decidedBy === null ? null : normalizeLegacyRequester(input.decidedBy);
  if (input.decidedBy !== null && !decidedBy) throw approvalFail(400, 'APPROVAL_PAYLOAD_INVALID', 'decidedBy must be 1..200 characters');
  const decision = normalizeLegacyDecision(input.decision);
  if (!decision) throw approvalFail(400, 'APPROVAL_DECISION_INVALID', 'decision must be approved or rejected');
  const { rows } = await db.query(
    `UPDATE ${LEGACY_APPROVAL_TABLE} SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1 AND status = 'pending' RETURNING *`,
    [id, decision, decidedBy],
  );
  if (!rows[0]) {
    const existing = await db.query(`SELECT id, status FROM ${LEGACY_APPROVAL_TABLE} WHERE id = $1`, [id]);
    if (!existing.rows[0]) throw approvalFail(404, 'APPROVAL_NOT_FOUND', 'approval not found');
    throw approvalFail(409, 'APPROVAL_STATE_INVALID', 'approval is not pending', {
      approvalId: id,
      status: normalizeLegacyApprovalStatus(existing.rows[0].status) ?? String(existing.rows[0].status ?? ''),
    });
  }
  const raw = rows[0] as Record<string, unknown>;
  const row = projectLegacyApproval(raw);
  const audited = await auditAllowOrFail(db, input, input.context, legacyApprovalResource(row.id), LEGACY_APPROVAL_ACTIONS.decide, {
    approvalId: row.id,
    requester: row.requester,
    tool: row.tool,
    decision,
    status: row.status,
    decidedBy: row.decidedBy,
    ...(input.note ? { note: input.note.slice(0, MAX_REASON) } : {}),
  });
  return { raw, row, audited };
}

/* ============================ SoD（纯函数） ============================ */

export interface LegacyApprovalSodInput {
  /** 决策人（服务端身份）。 */
  decidedBy: string;
  /** 单据申请人（DB 列 requester）。 */
  requester: string | null | undefined;
  /** 创建人（来自创建审计；缺省 null） */
  creator?: string | null;
}

export interface LegacyApprovalSodResult {
  violation: boolean;
  reason: 'SELF_APPROVAL' | 'CREATOR_APPROVAL' | null;
  requester: string | null;
  creator: string | null;
}

/**
 * SoD 判定（与 ERP 写门 `evaluateApprovalRecord` 同一主体比较口径：trim + 小写）：
 *   - 决策人 = 申请人 → `SELF_APPROVAL`；
 *   - 决策人 = 创建人 → `CREATOR_APPROVAL`（防止代填 requester 后自审）。
 */
export function evaluateLegacyApprovalSod(input: LegacyApprovalSodInput): LegacyApprovalSodResult {
  const requester = typeof input.requester === 'string' && input.requester.trim() ? input.requester.trim() : null;
  const creator = typeof input.creator === 'string' && input.creator.trim() ? input.creator.trim() : null;
  if (requester && samePrincipal(requester, input.decidedBy)) {
    return { violation: true, reason: 'SELF_APPROVAL', requester, creator };
  }
  if (creator && samePrincipal(creator, input.decidedBy)) {
    return { violation: true, reason: 'CREATOR_APPROVAL', requester, creator };
  }
  return { violation: false, reason: null, requester, creator };
}

/** 事务包装：begin → work → commit；任何异常 rollback 后抛出，连接必定释放。 */
export async function withLegacyApprovalTransaction<T>(
  pool: Pool,
  work: (tx: PoolClient) => Promise<T>,
): Promise<T> {
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch {
    throw approvalFail(503, 'AUTHZ_AUDIT_UNAVAILABLE', 'database is unavailable; approval was not changed');
  }
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // rollback 失败不掩盖原始错误；连接随后释放。
    }
    throw error;
  } finally {
    client.release();
  }
}
