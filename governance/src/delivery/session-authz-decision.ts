// EAAGP-P1-STABILITY / task-42：E-01 会话级授权决策持久化（OBS 第 4 项收口）。
//
// 背景（已核实）：
//   - 路由级 PDP 决策已由 `pep.ts` / `policy.ts` 写入 `authorization_decisions`；
//   - 但 E-01 建会话的授权结论既未落库、也没有与会话关联，导致 OBS 详情第 4 项
//     长期返回 `decision:null + PDP_DECISION_NOT_RECORDED`；
//   - `authorization_decisions` 没有 `session_id` 列（`migration-v31-detailed2` +
//     `migration-v33-sec-pdp-idempotency`），本模块**不新增列/迁移**，改用既有列关联：
//       · 会话创建成功：`resource = 'market-session:<sessionId>'`，并写 `environment.sessionId`；
//       · 会话创建被拒：会话尚不存在，用请求级资源 `'market-session-request:<digest>'`，
//         由 `request_id` / `request_hash`（E-01 请求摘要）关联，不伪造 sessionId。
//
// 语义边界（不改既有路由级 PEP/PDP）：
//   - 本模块只写 E-01 的授权结论证据，不参与任何放行/拒绝判定；
//   - `decision` 记录 E-01 实际执行结论（ALLOW / DENY），`reason` 记录 reasonCode
//     （allow 用 `SESSION_CREATE_ALLOWED`，deny 用 E-01 错误码）；
//   - `policy_version` / `policy_digest` 取当前生效策略快照（与 PDP 同一算法），
//     allow 与 deny 都写，便于审计「当时的策略版本」；快照读取失败不阻断 E-01。
//
// 幂等（Task Order §7「避免审计爆炸」）：
//   - 决策 id 由「tenant + subject + action + resource + decision + reason + 幂等键/requestId」
//     内容寻址；同一请求重放（同 Idempotency-Key / 同一会话）得到同一 id；
//   - `ON CONFLICT (id) DO NOTHING` 复用主键唯一约束做去重，不新增唯一索引；
//   - 未提供幂等键的拒绝尝试按 `requestId` 各自成行（每次拒绝是独立审计事件）。
//
// request_hash（EAAGP-PHASE1-CLOSURE / task-45，QA N-1）：
//   - allow 行写调用方传入的完整 E-01 requestDigest；
//   - deny 行若调用方尚未计算完整摘要（资源门禁 / 租户 / 主体等早期 403），
//     用 `fallbackRequestHashOf` 对已解析的请求参数生成同源摘要（复用 `digestContent`）；
//   - 仍无请求体关键参数时保持 NULL，按契约 §4.3.1 最小保证用 request_id + 请求级
//     resource 追溯；兜底只影响 `request_hash` 列，不改变决策 id / resource 的幂等。
import { digestContent } from '../compiler.js';
import { loadPolicySnapshot } from '../pdp.js';

export const SESSION_CREATE_ACTION = 'mkt.session.create';
/** E-01 放行 reasonCode（区别于 PDP 的 EXPLICIT_ALLOW：E-01 还经过资源门禁/Grant/归属校验）。 */
export const SESSION_CREATE_ALLOW_REASON = 'SESSION_CREATE_ALLOWED';
export const SESSION_DECISION_RESOURCE_PREFIX = 'market-session:';
export const SESSION_DECISION_REQUEST_RESOURCE_PREFIX = 'market-session-request:';

type DecisionDb = { query: (text: string, values?: unknown[]) => Promise<{ rows: any[] }> };

export type SessionAuthorizationDecisionValue = 'ALLOW' | 'DENY';

export type SessionAuthorizationDecisionInput = {
  tenantId: string | null;
  subject: string | null;
  subjectKind?: 'human' | 'node' | 'service';
  decision: SessionAuthorizationDecisionValue;
  /** reasonCode：allow 用 SESSION_CREATE_ALLOW_REASON，deny 用 E-01 错误码。 */
  reason: string;
  /** 会话资源（allow）或请求级资源（deny）；调用方用下面的构造函数生成。 */
  resource: string;
  sessionId?: string | null;
  resourceId?: string | null;
  orgPositionId?: string | null;
  grantId?: string | null;
  idempotencyKey?: string | null;
  requestId: string;
  requestHash?: string | null;
};

/** allow 路径：资源与会话一一对应，OBS 详情据此反查。 */
export function sessionDecisionResource(sessionId: string): string {
  return `${SESSION_DECISION_RESOURCE_PREFIX}${sessionId}`;
}

/**
 * deny 路径：会话未创建，用请求级资源。优先 Idempotency-Key（同请求重放稳定），
 * 其次 E-01 请求摘要，最后 Fastify requestId；只存摘要，不回显原始值。
 */
export function requestDecisionResource(input: {
  idempotencyKey?: string | null;
  requestHash?: string | null;
  requestId: string;
}): string {
  const stable = input.idempotencyKey || input.requestHash || input.requestId;
  const digest = digestContent({ stable });
  return `${SESSION_DECISION_REQUEST_RESOURCE_PREFIX}${digest.slice('sha256:'.length, 'sha256:'.length + 24)}`;
}

/**
 * E-01 deny 行的请求级摘要兜底（EAAGP-PHASE1-CLOSURE / task-45，P1-STABILITY QA N-1）。
 *
 * 为什么需要兜底：调用方（`session-api.ts`）的完整 E-01 requestDigest 在
 * `assertResourceGate` 之后才计算，因此资源未注册 / 跨租户 / 主体 / 动作等早期 403
 * 的 deny 行拿不到完整摘要（`request_hash` 曾恒为 NULL）。本模块只负责决策写入、
 * 不改变 E-01 判定，也读不到原始请求，因此用 deny 行已经解析到的请求级 body 参数
 * 生成**同源**摘要：
 *   - 同源：复用 `digestContent`（`canonicalRequestHash` 内部也调用它，即
 *     `sha256(canonicalJson(...))`），不另造哈希算法；
 *   - 范围：只含服务端业务参数（orgPositionId / grantId / resourceId）。
 *     按 SEC-ADR-09，自报身份 / 租户与 Idempotency-Key 不进入请求摘要，
 *     所以同一请求重放（换 requestId、换幂等键）摘要不变；
 *   - 无请求体关键参数时返回 null：动作 / 主体 / body 校验之前的早期 403
 *     按契约 `session-observability.md` §4.3.1 的最小保证允许 NULL，
 *     改用 `request_id` + 请求级 `resource`（`market-session-request:*`）追溯。
 *
 * 注意：该值**不是**完整 E-01 requestDigest（缺 listing / purpose /
 * requestedRelease / dataScope），不得与 allow 行或 route-PEP 行的 `request_hash`
 * 跨行比较；allow 行仍写调用方传入的完整摘要。
 */
export function fallbackRequestHashOf(input: {
  orgPositionId?: string | null;
  grantId?: string | null;
  resourceId?: string | null;
}): string | null {
  const orgPositionId = input.orgPositionId ?? null;
  const grantId = input.grantId ?? null;
  const resourceId = input.resourceId ?? null;
  // 没有任何请求体关键参数时不写占位哈希：占位值会让审计误以为请求可复算。
  if (!orgPositionId && !grantId && !resourceId) return null;
  return digestContent({
    action: SESSION_CREATE_ACTION,
    orgPositionId,
    grantId,
    resourceId,
  });
}

export function sessionDecisionIdOf(input: {
  tenantId: string | null;
  subject: string;
  resource: string;
  decision: SessionAuthorizationDecisionValue;
  reason: string;
  idempotencyKey?: string | null;
  requestId: string;
}): string {
  const scope = input.idempotencyKey ? `idem:${input.idempotencyKey}` : `request:${input.requestId}`;
  const digest = digestContent({
    tenantId: input.tenantId,
    subject: input.subject,
    action: SESSION_CREATE_ACTION,
    resource: input.resource,
    decision: input.decision,
    reason: input.reason,
    scope,
  });
  return `ad_ses_${digest.slice('sha256:'.length, 'sha256:'.length + 32)}`;
}

function environmentOf(input: SessionAuthorizationDecisionInput): Record<string, unknown> {
  return {
    source: 'e01.session.create',
    routeId: SESSION_CREATE_ACTION,
    sessionId: input.sessionId ?? null,
    resourceId: input.resourceId ?? null,
    grantId: input.grantId ?? null,
    orgPositionId: input.orgPositionId ?? null,
    reasonCode: input.reason,
    sessionCreated: input.decision === 'ALLOW',
  };
}

async function loadPolicySnapshotSafe(db: DecisionDb): Promise<{ version: string; digest: string } | null> {
  try {
    const snapshot = await loadPolicySnapshot(db);
    if (!snapshot.version || !snapshot.digest) return null;
    return { version: snapshot.version, digest: snapshot.digest };
  } catch {
    // 策略快照不可用时仍记录 E-01 结论（policy_version/policy_digest 置 null），
    // 不能因为审计辅助信息缺失而阻断会话创建。
    return null;
  }
}

/** 复用 `pep.ts` / `policy.ts` 的插入列与语义；额外用 `ON CONFLICT (id)` 做请求级去重。 */
const SESSION_DECISION_INSERT = `INSERT INTO authorization_decisions
  (id, subject, resource, action, environment, policy_version, decision, reason, decided_at,
   tenant_id, subject_kind, request_id, policy_digest, request_hash, resource_digest, filter_scope, obligations)
  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9,$10,$11,$12,$13,$14,NULL,NULL)
  ON CONFLICT (id) DO NOTHING`;

/**
 * 写入一条 E-01 授权决策。DB 错误向上抛出，由 HTTP 层决定是否记日志/容忍；
 * 缺少 subject 时直接跳过（无法归属的匿名拒绝不写决策）。
 */
export async function recordSessionAuthorizationDecision(
  db: DecisionDb,
  input: SessionAuthorizationDecisionInput,
): Promise<string | null> {
  const subject = typeof input.subject === 'string' && input.subject.trim() ? input.subject.trim() : null;
  if (!subject) return null;
  const tenantId = input.tenantId ?? null;
  const policy = await loadPolicySnapshotSafe(db);
  // N-1：完整 requestDigest 尚未计算时（早期 403）按已解析的请求参数写兜底摘要；
  // 仍无关键参数时保持 NULL（契约 §4.3.1 最小保证）。注意：决策 id 与 deny 行的
  // `resource` 仍由调用方给的幂等键 / requestId / 原始 requestHash 决定，这里的兜底
  // 只影响 `request_hash` 列，不改变既有内容寻址幂等与 `ON CONFLICT DO NOTHING` 语义。
  const requestHash = input.requestHash ?? fallbackRequestHashOf(input);
  const decisionId = sessionDecisionIdOf({
    tenantId,
    subject,
    resource: input.resource,
    decision: input.decision,
    reason: input.reason,
    idempotencyKey: input.idempotencyKey ?? null,
    requestId: input.requestId,
  });
  await db.query(SESSION_DECISION_INSERT, [
    decisionId,
    subject,
    input.resource,
    SESSION_CREATE_ACTION,
    JSON.stringify(environmentOf(input)),
    policy?.version ?? null,
    input.decision,
    input.reason,
    tenantId,
    input.subjectKind ?? 'human',
    input.requestId,
    policy?.digest ?? null,
    requestHash,
    digestContent({
      action: SESSION_CREATE_ACTION,
      resource: input.resource,
      sessionId: input.sessionId ?? null,
      resourceId: input.resourceId ?? null,
    }),
  ]);
  return decisionId;
}
