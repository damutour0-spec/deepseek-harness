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

export type ErpAdapterMode = 'mock' | 'real';

export type ErpActorKind = 'human' | 'node' | 'service' | 'runtime';

/** 调用者身份：由服务端认证上下文注入，不接受请求体自报（与 PDP `buildPrincipal` 口径一致）。 */
export interface ErpActor {
  subjectId: string;
  kind: ErpActorKind;
  tenantId: string;
  roles?: string[];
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
  decision: ErpWriteDecisionView | null;
  auditEventIds: string[];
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
  }): Promise<{ row: ErpRawRow; changed: boolean }>;
  /** 可选：释放数据源资源（Oracle 连接池）；mock/http 可不实现。 */
  close?(): Promise<void>;
}

/* ==================== 端口：授权 / 审批 / 幂等 / 审计 ==================== */

export interface ErpWriteAuthorizationRequest {
  actor: ErpActor;
  workOrderNo: string;
  fromStatus: string;
  targetStatus: '4';
  reason: string;
  idempotencyKey: string;
  adapterMode: ErpAdapterMode;
  /** task-68：调用方 requestId（用于 `authorization_decisions.request_id` 与工具门同源）。 */
  requestId?: string;
}

export interface ErpWriteAuthorizationDecision {
  effect: 'PERMIT' | 'DENY';
  reasonCode: string;
  decisionId: string;
  policyVersion: string;
  policyDigest: string;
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

export interface ErpApprovalInput {
  actor: ErpActor;
  workOrderNo: string;
  fromStatus: string;
  targetStatus: '4';
  reason: string;
  approvalId: string | null;
  decision: ErpWriteAuthorizationDecision;
}

export interface ErpApprovalDecision {
  required: boolean;
  approved: boolean;
  approvalId: string | null;
  reasonCode: string;
}

/** 审批策略钩子：PDP obligation 或部署级策略要求审批时必须放行才写。 */
export interface ErpApprovalPolicy {
  evaluate(input: ErpApprovalInput): Promise<ErpApprovalDecision>;
}

export type ErpIdempotencyState = 'IN_PROGRESS' | 'SUCCEEDED' | 'FAILED';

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

export type ErpIdempotencyBeginOutcome = 'NEW' | 'REPLAY' | 'IN_PROGRESS' | 'REUSED' | 'FAILED';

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
  fail(storeKey: string, errorCode: string): Promise<void>;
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
