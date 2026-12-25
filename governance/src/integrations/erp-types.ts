/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：ERP MCP Adapter 共享类型与端口。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md
 *   §3 字段映射（sfb_file / sfa_file / img_file）
 *   §4 5 个工具输入输出
 *   §6 安全边界（PDP/PEP + 审批 + 幂等 + 审计）
 *
 * 设计原则：
 *   - 本文件只有类型与常量，无运行时依赖（避免 adapter ⇄ transport ⇄ write 的循环 import）；
 *   - 外部系统（ERP HTTP / PDP DB / 审批 / 审计 / 幂等存储）全部经端口注入，便于 mock 优先与负向测试；
 *   - 凭证只以 `SecretRef` 形式出现（见 `erp-secret.ts`），类型层面不出现明文口令字段。
 */

import type { RuntimeActor } from '../runtime-identity/audit.js';

export type ErpAdapterMode = 'mock' | 'real';
export type ErpActorKind = 'human' | 'node' | 'service' | 'runtime';

/** 调用者身份：由服务端认证上下文注入，不接受请求体自报（与 PDP `buildPrincipal` 口径一致）。 */
export interface ErpActor {
  subjectId: string;
  kind: ErpActorKind;
  tenantId: string;
  roles?: string[];
  /**
   * P1-7：RIT 认证上下文附带的运行身份绑定（nodeId/resourceId/sessionId/manifestDigest/revocationEpoch）。
   * 传入后 `buildPrincipal` 会填 `AuthzPrincipal.runtimeBinding`（P1 起运行侧必须非空）。
   */
  runtimeBinding?: {
    nodeId: string | null;
    resourceId: string;
    sessionId: string | null;
    manifestDigest: string | null;
    revocationEpoch: number;
  } | null;
  /** P1-7：审计 `runtimeIdentity`（`runtime:<kind>:<id>`）；仅 RIT 路径有值。 */
  runtimeIdentity?: string | null;
  /** item 179：服务端派生的调用者/会话主体岗位集合（RIT 会话 Manifest principal / auth）；用于 Grant 主体核对。 */
  orgPositionIds?: string[];
}

/** 工单头（sfb_file 映射；Q1 生产订单 = sfb_file）。 */
export interface ErpWorkOrder {
  /** sfb01 */
  workOrderNo: string;
  /** sfb02 工单型态 */
  type: string | null;
  /** sfb04 工单状态 1..8 */
  status: string;
  /** sfb05 生产料件 */
  productCode: string;
  /** sfb07 版本 */
  version: string | null;
  /** sfb08 生产数量 */
  qty: number;
  /** sfb13 预计生产开始日 */
  plannedStart: string | null;
  /** sfb22 来源订单 */
  sourceOrderNo: string | null;
  /** sfb221 来源订单项次 */
  sourceOrderLine: string | null;
  /** sfb23 备料档已产生（'Y' 才能做齐套检查） */
  materialListGenerated: boolean;
  /** sfb102 生产线 */
  line: string | null;
}

/** 备料行（sfa_file 映射）。 */
export interface ErpWorkOrderMaterial {
  /** sfa01 */
  workOrderNo: string;
  /** sfa03 */
  materialCode: string;
  /** sfa04 原发数量 */
  originalQty: number | null;
  /** sfa05 应发数量（齐套需求主口径） */
  requiredQty: number;
  /** sfa06 已发数量 */
  issuedQty: number | null;
  /** sfa07 欠料数量（task-76 新增映射；GP5.1 欠料数量） */
  owedQty: number | null;
  /** sfa25 未备料量 */
  unpreparedQty: number | null;
  /** sfa30 指定仓库 */
  warehouse: string | null;
}

/** 库存明细行（img_file 映射；可用量按 img23='Y' 聚合，Q3）。 */
export interface ErpInventoryRow {
  /** img01 */
  materialCode: string;
  /** img02 */
  warehouse: string;
  /** img03 */
  location: string | null;
  /** img04 */
  lot: string | null;
  /** img10 */
  qty: number;
  /** img23 是否为可用仓储（'Y' 计入可用量） */
  availableFlag: string | null;
}

/** 每个料件（可限定仓库）的可用量聚合结果。 */
export interface ErpMaterialAvailability {
  materialCode: string;
  /** SUM(img10) WHERE img23='Y'（负库存按 0 计，见契约 §3.3） */
  availableQty: number;
  /** null = 全部可用仓；否则为指定仓库（sfa30 / 调用方 warehouse） */
  warehouse: string | null;
  /** 参与聚合的 img 行数 */
  rowCount: number;
  /** 参与聚合的仓库（去重排序） */
  warehouses: string[];
}

/** 只读工具共享的输出外壳：`fixture` 仅在 mock 模式出现，用于证明“非真机”。 */
export interface ErpResultEnvelope {
  adapterMode: ErpAdapterMode;
  fixture: string | null;
}

export interface ErpWorkOrderResult extends ErpResultEnvelope {
  workOrder: ErpWorkOrder;
}

export interface ErpMaterialsResult extends ErpResultEnvelope {
  workOrderNo: string;
  lines: ErpWorkOrderMaterial[];
}

export interface ErpAvailabilityResult extends ErpResultEnvelope {
  items: ErpMaterialAvailability[];
}

/** 写操作结果；`changed=false` 表示已是目标状态（unchanged）或幂等重放。 */
export interface ErpStatusUpdateResult extends ErpResultEnvelope {
  workOrderNo: string;
  changed: boolean;
  fromStatus: string;
  toStatus: string;
  reason: string;
  idempotencyKey: string;
  /** true = 命中幂等记录，未再次调用 ERP 写接口 */
  replayed: boolean;
  /**
   * task-81：结果语义码（additive，不是错误）。
   *   - `STATUS_CHANGED`：本次真的把状态写成目标值；
   *   - `ALREADY_AT_TARGET_STATUS`：已是目标状态（`changed=false`，未写 ERP、未要求授权/审批）；
   *   - 幂等重放返回首次结果里的同一个码（配合 `replayed=true` 区分）。
   */
  reasonCode: string;
  decision: ErpWriteDecisionView | null;
  auditEventIds: string[];
  /** task-83：本次写实际使用的后端（`ssh-program` 默认 / 回滚 `db-update` / mock）。 */
  writeMode?: ErpWriteMode;
  /** task-83：SSH 程序输出安全摘要（仅 ssh-program；不含口令，stdout/stderr 单行截断）。 */
  program?: ErpProgramSummary | null;
  /**
   * task-85：本次两阶段 target（仅 ssh-program）。
   * `release` → 1→2；`issue4` → 2/3→4；`already_released` 时 `changed=false` + `ALREADY_AT_TARGET_STATUS`。
   */
  target?: ErpProgramTarget;
  /**
   * task-84：调用方原文传入的 `targetStatus`（仅诊断）。
   * ssh-program 下目标状态由 ERP 发放程序决定，该值不作为期望（`notice` 提示被忽略）。
   */
  requestedTargetStatus?: string | null;
  /** task-84：additive 提示（如 `TARGET_STATUS_IGNORED_PROGRAM_DECIDES`）；无提示时缺省。 */
  notice?: string;
}

/** task-83：写后端模式（审计 `detail.writeMode` 与结果字段共用）。 */
export type ErpWriteMode = 'ssh-program' | 'db-update' | 'mock' | 'unknown';

/**
 * task-85：ERP 程序两阶段写目标（映射为程序第二个 argv，语义见契约 §4.6/§5.4）：
 *   - `release`（默认）：发放，`sfb04 '1'→'2'`；
 *   - `issue4`：发料，`sfb04 '2'/'3'→'4'`。
 * 两阶段是**不同操作**：幂等载荷哈希与 PDP requestHash 都纳入 target。
 */
export type ErpProgramTarget = 'release' | 'issue4';

/**
 * task-83：Tiptop 程序（czzp003）输出摘要。
 * 只含退出码/已识别错误码/脱敏后的单行 stdout·stderr；绝不出现 SSH 口令。
 */
export interface ErpProgramSummary {
  exitCode: number | null;
  code: string | null;
  message: string | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  durationMs: number;
  /**
   * task-84：从程序 stdout 解析出的 `sfb04 <from>-><to>` 迁移（czzp003 = 发放，实测 1->2）。
   * 不可解析时为 null（写适配器据此 fail-closed，不猜目标状态）。
   */
  statusFrom?: string | null;
  statusTo?: string | null;
  /** task-85：本次程序执行的两阶段 target 与预期目标状态（release→2；issue4→4）。 */
  target?: ErpProgramTarget | null;
  expectedTo?: string | null;
  /** task-85：程序返回 `already_released`（幂等，未发生状态变更）。 */
  alreadyReleased?: boolean;
}

export interface ErpWriteDecisionView {
  effect: 'PERMIT' | 'DENY';
  reasonCode: string;
  decisionId: string;
  policyVersion: string;
  policyDigest: string;
}

/* ==================== 端口：ERP 数据源（transport 层） ==================== */

/** ERP 原始行（GP5.1 列名，如 sfb01/sfa03/img10）；映射见 `erp-mapping.ts`。 */
export type ErpRawRow = Record<string, unknown>;

/**
 * ERP 数据源端口：只负责取数/写状态，返回**原始行**。
 * - mock 实现返回内置 fixture 行并携带 `__fixture` 标记；
 * - real 实现走 HTTP（`erp-transport.ts`）。
 */
export interface ErpDataSource {
  readonly mode: ErpAdapterMode;
  /** 可读来源标识：`mock:fixtures` / `http:<host>`（不含凭证） */
  readonly source: string;
  selectWorkOrder(workOrderNo: string): Promise<ErpRawRow | null>;
  selectMaterials(workOrderNo: string): Promise<ErpRawRow[]>;
  selectInventory(materialCodes: string[], warehouse?: string | null): Promise<ErpRawRow[]>;
  updateWorkOrderStatus(input: {
    workOrderNo: string;
    fromStatus: string;
    targetStatus: string;
    reason: string;
    idempotencyKey: string;
    /** task-85：ssh-program 的两阶段 target（release/issue4）；旧后端忽略。 */
    target?: ErpProgramTarget;
  }): Promise<{
    row: ErpRawRow;
    changed: boolean;
    /** task-83：实际写模式（数据源 wrapper 提供；缺省由写服务按装配补）。 */
    writeMode?: ErpWriteMode;
    /** task-83：SSH 程序输出安全摘要。 */
    program?: ErpProgramSummary | null;
    /**
     * task-84：写后端实际达到的状态（Oracle 回读值；ssh-program 下由程序输出解析并回读确认）。
     * 缺省时写服务按 `targetStatus`（旧语义）或回读行 `sfb04` 判定。
     */
    toStatus?: string;
    /** task-85：程序返回 `already_released`（成功包络 `changed=false` + `ALREADY_AT_TARGET_STATUS`）。 */
    alreadyReleased?: boolean;
    /** task-85：实际执行的 target。 */
    target?: ErpProgramTarget;
  }>;
  /** 可选：释放数据源资源（Oracle 连接池）；mock/http 可不实现。 */
  close?(): Promise<void>;
}

/* ==================== 端口：授权 / 审批 / 幂等 / 审计 ==================== */

export interface ErpWriteAuthorizationRequest {
  actor: ErpActor;
  /**
   * GAPC-P0-05：本次受保护写操作所依据的 Grant id（服务端派生；缺省时由写服务从
   * `runtimeActor.grantId` 补齐）。提供时 PDP 读取权威 Grant 行并写入 grant_id + revocation_epoch。
   */
  grantId?: string | null;
  workOrderNo: string;
  fromStatus: string;
  /**
   * task-84：期望目标状态。旧后端为 `'4'`；ssh-program 下为 `'program-decided'`
   * （目标由 ERP 发放程序决定，PDP `requestHash` 仍覆盖该值以保持请求可追溯）。
   */
  targetStatus: string;
  reason: string;
  idempotencyKey: string;
  adapterMode: ErpAdapterMode;
  /** task-68：调用方 requestId（用于 `authorization_decisions.request_id` 与工具门同源）。 */
  requestId?: string;
  /** task-85：ssh-program 的两阶段 target（release/issue4），参与 PDP requestHash。 */
  target?: ErpProgramTarget | null;
  /**
   * M4-B2（2026-12-25）：服务端派生的 RIT 审计 actor 六字段（同 `ErpStatusUpdateInput.runtimeActor`）。
   * 仅由写服务从已验签 RIT/SessionManifest 派生的输入透传，不接受请求体/参数自报；
   * `createRecordingErpWriteAuthorizer` 据此把同一组六字段写入写门 `authorization_decisions` 的
   * `environment.runtimeActor`（并投影顶层 `sessionId`/`taskRunId`），使写门行与同请求工具门行、
   * `erp_audit_event` 一致。legacy/human 未接 RIT 路径为 null（保持既有 null 语义，不伪造代办）。
   */
  runtimeActor?: RuntimeActor | null;
}

export interface ErpWriteAuthorizationDecision {
  effect: 'PERMIT' | 'DENY';
  reasonCode: string;
  decisionId: string;
  /** GAPC-P0-05：决定本 Decision 的 B Policy 标识（Grant 授权门 DENY 为 `pol.grant.*`）。 */
  policyId?: string | null;
  policyVersion: string;
  policyDigest: string;
  /** GAPC-P0-05：权威 Grant 引用（无 Grant 上下文为 null/缺省）。 */
  grantId?: string | null;
  revocationEpoch?: number | null;
  grantStatus?: string | null;
  grantRevision?: number | null;
  obligations: {
    approvalRequired: boolean;
  };
}

/**
 * 写授权端口：生产实现复用 `governance/src/pdp.ts` 的 `evaluateDecision`
 * （见 `createPdpErpWriteAuthorizer`）；默认实现 fail-closed 拒绝。
 */
export interface ErpWriteAuthorizer {
  authorize(request: ErpWriteAuthorizationRequest): Promise<ErpWriteAuthorizationDecision>;
}

/** 治理 DB 最小查询面（审批校验 / 幂等持久化共用；`pg.Pool`/`pg.Client` 均满足）。 */
export interface ErpWriteDb {
  query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[]; rowCount?: number | null }>;
}

/** `approval`（legacy，migration-p2）审批单快照（task-81 写门审批校验用）。 */
export interface ErpApprovalRecord {
  id: string;
  requester: string;
  tool: string;
  status: string;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string | null;
}

/**
 * 审批校验结果：`approved=false` 时 `reasonCode` 是稳定失败原因
 * （`APPROVAL_NOT_FOUND` / `APPROVAL_NOT_APPROVED` / `APPROVAL_TOOL_MISMATCH` /
 *   `APPROVAL_REQUESTER_MISSING` / `APPROVAL_DECIDER_MISSING` / `APPROVAL_SOD_VIOLATION` /
 *   `APPROVAL_STORE_UNAVAILABLE`），由写服务映射为 `ERP_WRITE_APPROVAL_INVALID.details.reasonCode`。
 */
export interface ErpApprovalValidation {
  approved: boolean;
  reasonCode: string;
  details?: Record<string, unknown>;
}

/** 审批单校验器（可注入；默认实现 join `approval` 表，见 `createDbErpApprovalValidator`）。 */
export type ErpApprovalValidator = (
  approvalId: string,
  input: ErpApprovalInput,
) => ErpApprovalValidation | Promise<ErpApprovalValidation>;

export interface ErpApprovalInput {
  actor: ErpActor;
  workOrderNo: string;
  fromStatus: string;
  /** task-84：与 `ErpWriteAuthorizationRequest.targetStatus` 同口径（ssh-program 为 `program-decided`）。 */
  targetStatus: string;
  reason: string;
  approvalId: string | null;
  decision: ErpWriteAuthorizationDecision;
  /**
   * task-81：写服务从 `ErpDbAuditSink.db` 解析出的治理 DB（同一连接池）。
   * 默认审批校验器据此 join `approval` 表；为 null 时 fail-closed（`APPROVAL_STORE_UNAVAILABLE`）。
   */
  approvalDb?: ErpWriteDb | null;
}

export interface ErpApprovalDecision {
  required: boolean;
  approved: boolean;
  approvalId: string | null;
  reasonCode: string;
  details?: Record<string, unknown>;
}

/** 审批策略钩子：PDP obligation 或部署级策略要求审批时必须放行才写。 */
export interface ErpApprovalPolicy {
  evaluate(input: ErpApprovalInput): Promise<ErpApprovalDecision>;
}

/**
 * 幂等状态：
 *   - `IN_PROGRESS` / `SUCCEEDED` / `FAILED`（task-81）；
 *   - `VERIFY_FAILED`（task-84）：ERP 程序报告成功（E000）但 Oracle 回读与程序输出的目标状态不一致，
 *     或无法确认目标状态。**写可能已经发生**，必须人工对账，不能当作普通 FAILED 重试。
 */
export type ErpIdempotencyState = 'IN_PROGRESS' | 'SUCCEEDED' | 'FAILED' | 'VERIFY_FAILED';

export interface ErpIdempotencyRecord {
  /** 存储内部键（tenant|workOrder|targetStatus|idempotencyKey） */
  storeKey: string;
  tenantId: string;
  workOrderNo: string;
  targetStatus: string;
  idempotencyKey: string;
  requestHash: string;
  state: ErpIdempotencyState;
  result: ErpStatusUpdateResult | null;
  errorCode: string | null;
  createdAt: string;
  expiresAt: string;
}

export type ErpIdempotencyBeginOutcome = 'NEW' | 'REPLAY' | 'IN_PROGRESS' | 'REUSED' | 'FAILED' | 'VERIFY_FAILED';

export interface ErpIdempotencyBeginResult {
  outcome: ErpIdempotencyBeginOutcome;
  record: ErpIdempotencyRecord;
}

export interface ErpIdempotencyBeginInput {
  tenantId: string;
  workOrderNo: string;
  targetStatus: string;
  idempotencyKey: string;
  requestHash: string;
}

export interface ErpIdempotencyStore {
  begin(input: ErpIdempotencyBeginInput): Promise<ErpIdempotencyBeginResult>;
  succeed(storeKey: string, result: ErpStatusUpdateResult): Promise<void>;
  /**
   * 失败落库。task-84：`state='VERIFY_FAILED'` 表示“程序可能已写，但回读无法确认/不一致”，
   * 必须人工对账；缺省 `FAILED`（写尝试后失败）。实现可降级（无 VERIFY_FAILED 列的部署仍记 FAILED + error_code，
   * 读取时按 error_code 还原状态）。
   */
  fail(storeKey: string, errorCode: string, state?: 'FAILED' | 'VERIFY_FAILED'): Promise<void>;
  /**
   * 释放键（仅在**尚未尝试 ERP 写**的失败路径使用：读失败/授权拒绝/审批拒绝/状态前置拒绝），
   * 允许调用方修正后用同一键重试；已尝试写的失败必须 `fail`（人工介入，见契约 §6.4）。
   */
  release(storeKey: string): Promise<void>;
}

export type ErpAuditEventType =
  | 'erp.query_work_order'
  | 'erp.query_work_order_materials'
  | 'erp.query_inventory_availability'
  | 'eaagp.check_kitting'
  | 'erp.work_order.status_change';

export type ErpAuditOutcome = 'SUCCEEDED' | 'DENIED' | 'FAILED' | 'UNCHANGED' | 'ATTEMPTED';

/** 审计事件输入（紧凑形状；sink 负责映射到既有 `AuditChain` 事件）。 */
export interface ErpAuditEventInput {
  type: ErpAuditEventType;
  actor: ErpActor;
  adapterMode: ErpAdapterMode;
  workOrderNo: string;
  outcome: ErpAuditOutcome;
  reasonCode: string;
  detail?: Record<string, unknown>;
  decisionId?: string;
  policyVersion?: string;
  policyDigest?: string;
  idempotencyKey?: string;
  requestId?: string;
  /**
   * P1-7（契约 §5）：运行侧审计 actor 六字段。
   * `tenantId` 取 `actor.tenantId`；`delegatedBy` 只能来自服务端 SessionManifest 派生。
   * 未接 RIT 的 legacy 路径为 null（`erp_audit_event` 对应列留空，不伪造代办）。
   */
  runtimeActor?: RuntimeActor | null;
}

export interface ErpAuditRecord {
  eventId: string;
  sequence: number;
}

/** 审计端口：写操作在**调用 ERP 写接口之前**必须成功落审计（fail-closed）。 */
export interface ErpAuditSink {
  append(event: ErpAuditEventInput): Promise<ErpAuditRecord>;
}

/* ==================== 端口：SecretRef（凭证引用，不含明文） ==================== */

export type SecretScheme = 'env' | 'file';

export interface SecretRef {
  scheme: SecretScheme;
  name: string;
}

export interface SecretResolver {
  resolve(ref: SecretRef): Promise<string>;
}

/* ==================== 配置 ==================== */

export interface ErpAuthConfig {
  type: 'apiKey' | 'basic' | 'oauth2';
  /** apiKey：携带密钥的请求头（默认 x-api-key） */
  apiKeyHeader?: string;
  apiKey?: SecretRef;
  username?: string;
  password?: SecretRef;
  token?: SecretRef;
}

export interface ErpEndpointConfig {
  /** 路径模板，支持 `{workOrderNo}` 占位 */
  workOrder: string;
  materials: string;
  inventory: string;
  updateStatus: string;
}

export interface ErpRetryConfig {
  maxRetries: number;
  baseDelayMs: number;
}

export interface ErpRateLimitConfig {
  maxRequests: number;
  windowMs: number;
}

/** 由环境变量解析出的纯设置（不含端口/凭证明文）。 */
export interface ErpEnvSettings {
  mode: ErpAdapterMode;
  tenantId: string;
  baseUrl: string | null;
  auth: ErpAuthConfig | null;
  endpoints: ErpEndpointConfig;
  timeoutMs: number;
  retry: ErpRetryConfig;
  rateLimit: ErpRateLimitConfig;
  requireWriteApproval: boolean;
}

/* ==================== MCP 工具声明形状 ==================== */

export interface ErpMcpAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

/** 有界 JSON Schema 子集（MCP `tools/list` 的 inputSchema 形状）。 */
export interface ErpMcpInputSchema {
  type: 'object';
  additionalProperties: false;
  required: string[];
  properties: Record<string, unknown>;
}
