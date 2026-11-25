/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：ERP MCP Adapter（5 个工具；mock 默认）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §4（工具契约）/ §2（模式）/ §6（安全边界）。
 *
 * 工具：
 *   1. erp.query_work_order             读  sfb_file
 *   2. erp.query_work_order_materials   读  sfa_file
 *   3. erp.query_inventory_availability 读  img_file（img23='Y' 聚合）
 *   4. eaagp.check_kitting              算  内部（不写 ERP）
 *   5. erp.update_work_order_status     写  两阶段：release sfb04 1→2（默认）/ issue4 2/3→4（PDP/PEP + 审批 + 幂等 + 审计）
 *
 * MCP 形态：`listTools()` 返回工具定义（name/description/inputSchema/annotations），
 * `callTool()` 返回 `{content, structuredContent, isError}`。stdio/SSE 传输未接线（NOT RUN），
 * 因为 P0-7 不注册新路由/宿主服务；工具调用可直接由 Agent 运行时或 MCP 网关适配。
 *
 * 注入 ≠ 授权：工具存在不等于可调用；写工具每次调用都走 PDP/PEP + 审批（见 erp-write.ts）。
 */
import type { AuditEvent } from '../audit-chain.js';
import { appendErpAudit, createMemoryErpAuditSink } from './erp-audit.js';
import { assertErpModeConfiguration, assertMockAllowedInEnvironment, erpConfigView, loadErpEnvSettings } from './erp-config.js';
import { createErpClient, type ErpClient } from './erp-client.js';
import {
  assertErpBackendMode,
  assertErpDbConfiguration,
  defaultBackendForMode,
  erpDbConfigView,
  loadErpBackendSettings,
  type ErpBackend,
  type ErpDbSettings,
} from './erp-db-config.js';
import type { OracleDriver } from './erp-db-oracle.js';
import { ERP_ERROR_CODES, ErpError, toErpError } from './erp-errors.js';
import { computeKitting, type ErpKittingLineInput } from './erp-kitting.js';
import { assertWorkOrderNo } from './erp-client.js';
import { createDefaultSecretResolver } from './erp-secret.js';
import {
  erpSshConfigView,
  loadErpWriteBackendSettings,
  type ErpSshSettings,
  type ErpWriteBackend,
} from './erp-ssh-config.js';
import type { ErpSshProgramClient } from './erp-ssh-program.js';
import type { ErpFetchLike } from './erp-transport.js';
import type {
  ErpActor,
  ErpAdapterMode,
  ErpApprovalPolicy,
  ErpAuditSink,
  ErpDataSource,
  ErpEnvSettings,
  ErpIdempotencyStore,
  ErpMcpAnnotations,
  ErpMcpInputSchema,
  ErpStatusUpdateResult,
  ErpWriteAuthorizer,
  ErpWriteMode,
  SecretResolver,
} from './erp-types.js';
import {
  assertErpActor,
  createDenyAllErpWriteAuthorizer,
  createErpWriteService,
  createMemoryErpIdempotencyStore,
  createObligationApprovalPolicy,
  type ErpWriteService,
} from './erp-write.js';

export const ERP_MCP_SERVER_NAME = 'eaagp-erp-adapter';
export const ERP_MCP_SERVER_VERSION = '0.1.0';

/**
 * task-85：Human 确认门（强制流程门，写入工具描述 + 契约 §4.6）。
 * 工具本身不持有会话状态，授权仍由 PDP + 非自审审批 + 幂等 + 审计强制；
 * 该文案是**调用前必须满足**的业务前提，齐套结论/建议不构成发放授权。
 */
export const ERP_WRITE_HUMAN_CONFIRMATION_REQUIRED =
  '发放/发料是高风险写：必须在 Human 明确回复“发放/确认发放”后才可调用；齐套结论、缺料清单、系统建议均不构成授权。';

export interface ErpMcpToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: ErpMcpInputSchema;
  annotations: ErpMcpAnnotations;
  /** true = 写工具（必须 PDP/PEP + 审批；transport 不自动重试） */
  write: boolean;
}

export type ErpMcpToolName =
  | 'erp.query_work_order'
  | 'erp.query_work_order_materials'
  | 'erp.query_inventory_availability'
  | 'eaagp.check_kitting'
  | 'erp.update_work_order_status';

export const ERP_MCP_TOOL_NAMES: readonly ErpMcpToolName[] = Object.freeze([
  'erp.query_work_order',
  'erp.query_work_order_materials',
  'erp.query_inventory_availability',
  'eaagp.check_kitting',
  'erp.update_work_order_status',
]);

const READ_ANNOTATIONS: ErpMcpAnnotations = Object.freeze({
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

const WRITE_ANNOTATIONS: ErpMcpAnnotations = Object.freeze({
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
});

const lineSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['materialCode', 'requiredQty'],
  properties: {
    materialCode: { type: 'string', minLength: 1, maxLength: 64, description: '料件编号（sfa03）' },
    requiredQty: { type: 'number', minimum: 0, description: '应发数量（sfa05）' },
    warehouse: { type: 'string', maxLength: 64, description: '指定仓库（sfa30，可选）' },
    availableQty: { type: 'number', minimum: 0, description: '调用方已知的按行可用量（可选；未传则查库存）' },
  },
} as const;

export const ERP_MCP_TOOL_DEFINITIONS: readonly ErpMcpToolDefinition[] = Object.freeze([
  {
    name: 'erp.query_work_order',
    title: 'ERP 查询工单',
    description: '按工单号查询鼎捷 GP5.1 sfb_file 工单头（只读）。',
    write: false,
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['workOrderNo'],
      properties: {
        workOrderNo: { type: 'string', minLength: 1, maxLength: 64, description: '工单编号（sfb01）' },
      },
    },
  },
  {
    name: 'erp.query_work_order_materials',
    title: 'ERP 查询工单备料',
    description: '按工单号查询 sfa_file 备料行（只读；应发数量 sfa05）。',
    write: false,
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['workOrderNo'],
      properties: {
        workOrderNo: { type: 'string', minLength: 1, maxLength: 64, description: '工单编号（sfa01）' },
      },
    },
  },
  {
    name: 'erp.query_inventory_availability',
    title: 'ERP 查询可用库存',
    description: '按料件（可选仓库）查询可用量：img_file 中 img23=\'Y\' 的 SUM(img10)（只读）。',
    write: false,
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['materialCodes'],
      properties: {
        materialCodes: {
          type: 'array',
          minItems: 1,
          maxItems: 200,
          items: { type: 'string', minLength: 1, maxLength: 64 },
          description: '料件编号列表（img01）',
        },
        warehouse: { type: 'string', maxLength: 64, description: '限定仓库（img02，可选）' },
      },
    },
  },
  {
    name: 'eaagp.check_kitting',
    title: '齐套判定（内部计算）',
    description: '按备料行与可用量判定齐套/缺料；不访问 ERP、不写状态。M1-A：计算 availableQty/shortQty。',
    write: false,
    annotations: READ_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['lines'],
      properties: {
        workOrderNo: { type: 'string', maxLength: 64, description: '工单编号（可选，用于结果关联）' },
        lines: {
          type: 'array',
          minItems: 1,
          maxItems: 500,
          items: lineSchema,
          description: '备料需求行（requiredQty 为应发数量）',
        },
        availability: {
          type: 'array',
          maxItems: 500,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['materialCode', 'availableQty'],
            properties: {
              materialCode: { type: 'string', minLength: 1, maxLength: 64 },
              availableQty: { type: 'number', minimum: 0 },
              warehouse: { type: 'string', maxLength: 64 },
            },
          },
          description: '可用量（可选；未传则按 lines 的料件自动查询库存）',
        },
      },
    },
  },
  {
    name: 'erp.update_work_order_status',
    title: 'ERP 工单发放/发料（写）',
    // task-85：两阶段 target（release 1→2；issue4 2/3→4）+ 强制 Human 确认门；
    // 旧字段 targetStatus 继续被忽略（task-84 决策 A）。
    description: `${ERP_WRITE_HUMAN_CONFIRMATION_REQUIRED} 调用 ERP 程序（Tiptop czzp003）执行两阶段写：target="release"（默认）发放 sfb04 1→2；target="issue4" 发料 2/3→4。必须经 PDP/PEP + 非自审审批（approvalId）+ 幂等键；程序 E000=成功，回读 Oracle sfb04 必须等于程序报告的目标状态（release→2 / issue4→4；already_released 返回 changed=false + ALREADY_AT_TARGET_STATUS）；失败不报成功。targetStatus 旧字段可选且被忽略；同键跨 target 视为异载荷（409）。`,
    write: true,
    annotations: WRITE_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['workOrderNo', 'idempotencyKey'],
      properties: {
        workOrderNo: { type: 'string', minLength: 1, maxLength: 64, description: '工单编号（sfb01）' },
        target: {
          type: 'string',
          enum: ['release', 'issue4'],
          default: 'release',
          description: '两阶段写目标：release=发放（sfb04 1→2，默认）；issue4=发料（sfb04 2/3→4）',
        },
        targetStatus: {
          type: 'string',
          maxLength: 32,
          description: '可选旧字段；被忽略（兼容旧调用方，传 \'4\' 等值不报错，结果带 notice）',
        },
        reason: { type: 'string', maxLength: 512, description: '变更原因（审计）' },
        idempotencyKey: { type: 'string', minLength: 1, maxLength: 128, description: '幂等键（同键同 target 返回首结果；跨 target 视为异载荷）' },
        approvalId: { type: 'string', maxLength: 128, description: '审批单号（非自审；审批策略要求时必填）' },
      },
    },
  },
]);

/** MCP `tools/call` 响应（内容块 + 结构化结果）。 */
export interface ErpMcpToolResult {
  isError: boolean;
  content: Array<{ type: 'text'; text: string }>;
  structuredContent: Record<string, unknown>;
}

export interface ErpMcpToolContext {
  actor: ErpActor;
  approvalId?: string | null;
  requestId?: string;
  /**
   * F-03（P0-7 QA）：工具门 PDP Decision 透传。读/计算工具把该 decisionId 写入
   * `erp_audit_event.decision_id`，使审计事实可与
   * `authorization_decisions.environment->>'pdpDecisionId'` join。
   * 直接调用 Adapter（无工具门）时为空，审计 decision_id 保持空（不伪造）。
   */
  decisionId?: string;
  policyVersion?: string;
  policyDigest?: string;
  /** P1-7：RIT 认证上下文的审计 actor 六字段（透传到 `erp_audit_event` / 决策 environment）。 */
  runtimeActor?: {
    runtimeIdentity: string;
    tenantId: string;
    sessionId: string | null;
    taskId: string | null;
    grantId: string | null;
    delegatedBy: string | null;
  } | null;
}

export interface ErpAdapterAuditView {
  events: readonly AuditEvent[];
  verified: { valid: boolean; brokenAt: number | null; reason: string | null } | null;
}

export interface ErpAdapter {
  readonly mode: ErpAdapterMode;
  /** 实际后端：mock fixtures / legacy http / oracle-db（task-76）。 */
  readonly backend: ErpBackend;
  readonly source: string;
  readonly settings: ErpEnvSettings;
  readonly configView: Record<string, unknown>;
  readonly client: ErpClient;
  readonly write: ErpWriteService;
  readonly auditSink: ErpAuditSink;
  readonly tools: readonly ErpMcpToolDefinition[];
  listTools(): ErpMcpToolDefinition[];
  callTool(name: string, args: Record<string, unknown> | null | undefined, context: ErpMcpToolContext): Promise<ErpMcpToolResult>;
  auditView(): ErpAdapterAuditView;
  close(): Promise<void>;
}

export interface ErpAdapterOptions {
  env?: NodeJS.ProcessEnv;
  /** 覆盖环境变量设置（测试/嵌入方）；`mode` 默认 mock。 */
  settings?: Partial<ErpEnvSettings>;
  /** 显式后端选择（覆盖 ERP_BACKEND；测试/嵌入方用）。 */
  backend?: ErpBackend;
  /** Oracle 直连设置（backend=oracle-db；缺省从 env 读取）。 */
  dbSettings?: ErpDbSettings;
  /** 测试注入 fake oracledb 驱动。 */
  oracleDriver?: OracleDriver;
  dataSource?: ErpDataSource;
  fetchImpl?: ErpFetchLike;
  secretResolver?: SecretResolver;
  authorizer?: ErpWriteAuthorizer;
  approvalPolicy?: ErpApprovalPolicy;
  idempotencyStore?: ErpIdempotencyStore;
  auditSink?: ErpAuditSink;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** 生产 mock 守卫用（默认 process.env.NODE_ENV） */
  nodeEnv?: string;
  /** task-83：写后端覆盖（缺省 `ERP_WRITE_BACKEND`，默认 ssh-program）。 */
  writeBackend?: ErpWriteBackend;
  /** task-83：SSH 程序写配置（缺省从 env 读取）。 */
  sshSettings?: ErpSshSettings;
  /** task-83：测试注入 fake SSH 客户端。 */
  sshClient?: ErpSshProgramClient;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * F-02（P0-7 QA）：**所有工具结果（成功与错误）**统一携带适配器模式标识。
 *
 * 形状（additive，不改既有字段）：
 *   - `structuredContent._meta = { adapterMode: 'mock'|'real', fixture: string|null }`；
 *   - 错误结果另在 `structuredContent.error.details.adapterMode` 标注模式；
 *   - `fixture` 只在**可确定**时给出（成功结果顶层 fixture / 错误 details 里的字符串 fixture），
 *     否则为 null —— 不把“未命中任何 fixture”伪装成某个内置 fixture。
 *
 * MCP server 对工具门拒绝/未知工具等未触达 Adapter 的结果也会调用本函数，
 * 因此调用方在成功、工具错误、授权拒绝三条路径上都能区分 mock/真机。
 */
export function erpToolResultWithMode(result: ErpMcpToolResult, mode: ErpAdapterMode): ErpMcpToolResult {
  const structuredContent: Record<string, unknown> = { ...result.structuredContent };
  const rawError = structuredContent.error;
  const error = isRecord(rawError) ? rawError : null;
  const errorDetails = error && isRecord(error.details) ? error.details : null;
  const fixture = typeof structuredContent.fixture === 'string'
    ? structuredContent.fixture
    : errorDetails && typeof errorDetails.fixture === 'string'
      ? errorDetails.fixture
      : null;
  structuredContent._meta = {
    ...(isRecord(structuredContent._meta) ? structuredContent._meta : {}),
    adapterMode: mode,
    fixture,
  };
  if (result.isError && error) {
    structuredContent.error = {
      ...error,
      details: { ...(errorDetails ?? {}), adapterMode: mode },
    };
  }
  return {
    isError: result.isError,
    structuredContent,
    content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
  };
}

const errorResult = (error: ErpError, mode: ErpAdapterMode): ErpMcpToolResult => erpToolResultWithMode({
  isError: true,
  content: [{ type: 'text', text: JSON.stringify({ error: error.toJSON() }) }],
  structuredContent: { error: error.toJSON() },
}, mode);

const successResult = (structuredContent: Record<string, unknown>, mode: ErpAdapterMode): ErpMcpToolResult => erpToolResultWithMode({
  isError: false,
  content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
  structuredContent,
}, mode);

/** 读/计算工具审计的决策事实：由 MCP server 传入的工具门 Decision（无则保持空值）。 */
const auditDecisionOf = (context: ErpMcpToolContext): {
  decisionId?: string;
  policyVersion?: string;
  policyDigest?: string;
  runtimeActor?: ErpMcpToolContext['runtimeActor'];
} => ({
  decisionId: context?.decisionId,
  policyVersion: context?.policyVersion,
  policyDigest: context?.policyDigest,
  // P1-7：RIT 路径把 actor 六字段透传到 `erp_audit_event`；legacy 路径为 undefined（列留空）。
  ...(context?.runtimeActor ? { runtimeActor: context.runtimeActor } : {}),
});

const requireArgs = (args: Record<string, unknown> | null | undefined): Record<string, unknown> =>
  (args && typeof args === 'object' && !Array.isArray(args) ? args : {});

/**
 * 创建 ERP MCP Adapter（默认 mock fixtures；real 需显式配置 baseUrl+SecretRef）。
 * 未注入 PDP 授权器时写工具一律拒绝（fail-closed）。
 */
export function createErpAdapter(options: ErpAdapterOptions = {}): ErpAdapter {
  const env = options.env ?? process.env;
  const settings: ErpEnvSettings = { ...loadErpEnvSettings(env), ...(options.settings ?? {}) };
  const backendSettings = loadErpBackendSettings(env);
  const backend: ErpBackend = options.backend
    ?? (backendSettings.source === 'explicit' ? backendSettings.backend : defaultBackendForMode(settings.mode));
  assertErpBackendMode(backend, settings.mode);
  assertErpModeConfiguration(settings, backend);
  const dbSettings = options.dbSettings ?? backendSettings.db;
  if (backend === 'oracle-db') assertErpDbConfiguration(dbSettings);
  assertMockAllowedInEnvironment(settings, options.nodeEnv === undefined ? env : { ...env, NODE_ENV: options.nodeEnv });
  // task-83：写后端（默认 ssh-program）；SSH 配置**不在构造期断言**，读工具保持可用，
  // 首次写时才校验（缺 pin/SecretRef → ERP_CONFIG_INVALID，不回落 DB UPDATE/mock）。
  const writeSettings = loadErpWriteBackendSettings(env);
  const writeBackend: ErpWriteBackend = options.writeBackend ?? writeSettings.writeBackend;
  const sshSettings = options.sshSettings ?? writeSettings.ssh;
  const writeMode: ErpWriteMode = settings.mode === 'mock' ? 'mock' : writeBackend;

  const secretResolver = options.secretResolver ?? createDefaultSecretResolver({ env });
  const client = createErpClient({
    settings,
    secretResolver,
    backend,
    dbSettings,
    env,
    oracleDriver: options.oracleDriver,
    dataSource: options.dataSource,
    fetchImpl: options.fetchImpl,
    sleep: options.sleep,
    now: options.now,
    writeBackend,
    sshSettings,
    ...(options.sshClient ? { sshClient: options.sshClient } : {}),
  });
  const auditSink = options.auditSink ?? createMemoryErpAuditSink();
  const write = createErpWriteService({
    client,
    authorizer: options.authorizer ?? createDenyAllErpWriteAuthorizer(),
    approvalPolicy: options.approvalPolicy ?? createObligationApprovalPolicy({ requireApproval: settings.requireWriteApproval }),
    idempotencyStore: options.idempotencyStore ?? createMemoryErpIdempotencyStore(),
    auditSink,
    adapterMode: settings.mode,
    writeMode,
  });
  const auditChainView = (auditSink as { list?: () => readonly AuditEvent[]; verify?: () => { valid: boolean; brokenAt: number | null; reason: string | null } });

  const auditQuery = async (event: Parameters<typeof appendErpAudit>[1]): Promise<void> => {
    // 只读工具审计失败 → 不返回成功（fail-closed），由调用方看到 ERP_AUDIT_UNAVAILABLE。
    await appendErpAudit(auditSink, event);
  };

  async function invoke(name: ErpMcpToolName, args: Record<string, unknown>, context: ErpMcpToolContext): Promise<ErpMcpToolResult> {
    const actor = assertErpActor(context?.actor);
    const tool = ERP_MCP_TOOL_DEFINITIONS.find((item) => item.name === name) as ErpMcpToolDefinition;

    if (name === 'erp.query_work_order') {
      const workOrderNo = assertWorkOrderNo(args.workOrderNo);
      try {
        const result = await client.getWorkOrder(workOrderNo);
        await auditQuery({
          type: 'erp.query_work_order', actor, adapterMode: settings.mode, workOrderNo,
          outcome: 'SUCCEEDED', reasonCode: 'OK', requestId: context?.requestId,
          ...auditDecisionOf(context),
          detail: { fixture: result.fixture, status: result.workOrder.status },
        });
        return successResult({ ...result }, settings.mode);
      } catch (error) {
        const erpError = toErpError(error);
        await auditQuery({
          type: 'erp.query_work_order', actor, adapterMode: settings.mode, workOrderNo,
          outcome: 'FAILED', reasonCode: erpError.code, requestId: context?.requestId,
          ...auditDecisionOf(context),
        });
        return errorResult(erpError, settings.mode);
      }
    }

    if (name === 'erp.query_work_order_materials') {
      const workOrderNo = assertWorkOrderNo(args.workOrderNo);
      try {
        const result = await client.getMaterials(workOrderNo);
        await auditQuery({
          type: 'erp.query_work_order_materials', actor, adapterMode: settings.mode, workOrderNo,
          outcome: 'SUCCEEDED', reasonCode: 'OK', requestId: context?.requestId,
          ...auditDecisionOf(context),
          detail: { fixture: result.fixture, lineCount: result.lines.length },
        });
        return successResult({ ...result }, settings.mode);
      } catch (error) {
        const erpError = toErpError(error);
        await auditQuery({
          type: 'erp.query_work_order_materials', actor, adapterMode: settings.mode, workOrderNo,
          outcome: 'FAILED', reasonCode: erpError.code, requestId: context?.requestId,
          ...auditDecisionOf(context),
        });
        return errorResult(erpError, settings.mode);
      }
    }

    if (name === 'erp.query_inventory_availability') {
      const codes = Array.isArray(args.materialCodes)
        ? args.materialCodes.filter((value): value is string => typeof value === 'string')
        : [];
      if (codes.length === 0) {
        throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, 'materialCodes must be a non-empty string array');
      }
      const warehouse = typeof args.warehouse === 'string' && args.warehouse.trim() ? args.warehouse.trim() : null;
      try {
        const result = await client.getAvailability(codes, warehouse);
        await auditQuery({
          type: 'erp.query_inventory_availability', actor, adapterMode: settings.mode,
          workOrderNo: `materials:${codes.slice().sort().join(',')}`.slice(0, 64),
          outcome: 'SUCCEEDED', reasonCode: 'OK', requestId: context?.requestId,
          ...auditDecisionOf(context),
          detail: { fixture: result.fixture, itemCount: result.items.length, warehouse },
        });
        return successResult({ ...result }, settings.mode);
      } catch (error) {
        const erpError = toErpError(error);
        await auditQuery({
          type: 'erp.query_inventory_availability', actor, adapterMode: settings.mode,
          workOrderNo: `materials:${codes.slice().sort().join(',')}`.slice(0, 64),
          outcome: 'FAILED', reasonCode: erpError.code, requestId: context?.requestId,
          ...auditDecisionOf(context),
        });
        return errorResult(erpError, settings.mode);
      }
    }

    if (name === 'eaagp.check_kitting') {
      const workOrderNo = typeof args.workOrderNo === 'string' ? args.workOrderNo.trim() : '';
      const lines = Array.isArray(args.lines) ? args.lines as ErpKittingLineInput[] : [];
      try {
        let availability = Array.isArray(args.availability)
          ? args.availability as Array<{ materialCode: string; availableQty: number; warehouse?: string | null }>
          : null;
        let fixture: string | null = null;
        if (!availability) {
          const codes = [...new Set(lines.map((line) => String(line?.materialCode ?? '')).filter(Boolean))];
          const fetched = await client.getAvailability(codes);
          availability = fetched.items.map((item) => ({ materialCode: item.materialCode, availableQty: item.availableQty }));
          fixture = fetched.fixture;
        }
        const kitting = computeKitting({ workOrderNo: workOrderNo || null, lines, availability });
        await auditQuery({
          type: 'eaagp.check_kitting', actor, adapterMode: settings.mode,
          workOrderNo: kitting.workOrderNo ?? `materials:${lines.map((line) => line.materialCode).slice().sort().join(',')}`.slice(0, 64),
          outcome: 'SUCCEEDED', reasonCode: kitting.kitted ? 'KITTED' : 'SHORTAGE', requestId: context?.requestId,
          ...auditDecisionOf(context),
          detail: { fixture, lineCount: kitting.lines.length, shortageCount: kitting.shortages.length },
        });
        return successResult({ ...kitting, adapterMode: settings.mode, fixture }, settings.mode);
      } catch (error) {
        const erpError = toErpError(error);
        await auditQuery({
          type: 'eaagp.check_kitting', actor, adapterMode: settings.mode,
          workOrderNo: workOrderNo || '(check_kitting)', outcome: 'FAILED', reasonCode: erpError.code,
          requestId: context?.requestId,
          ...auditDecisionOf(context),
        });
        return errorResult(erpError, settings.mode);
      }
    }

    // erp.update_work_order_status：写服务内部负责 PDP/PEP + 审批 + 幂等 + 审计。
    const result: ErpStatusUpdateResult = await write.updateWorkOrderStatus({
      actor,
      workOrderNo: assertWorkOrderNo(args.workOrderNo),
      // task-85：两阶段 target（缺省 release）；非法值由写服务在触达 ERP 前拒绝（ERP_TARGET_STATUS_INVALID）。
      target: typeof args.target === 'string' ? args.target : undefined,
      // task-84：targetStatus 可选（ssh-program 由程序决定目标；旧后端缺省按 '4'），不再强制字符串化。
      targetStatus: typeof args.targetStatus === 'string' || typeof args.targetStatus === 'number'
        ? String(args.targetStatus)
        : undefined,
      reason: typeof args.reason === 'string' ? args.reason : undefined,
      idempotencyKey: typeof args.idempotencyKey === 'string' ? args.idempotencyKey : '',
      approvalId: typeof args.approvalId === 'string' ? args.approvalId : (context?.approvalId ?? null),
      requestId: context?.requestId,
      // P1-7：写事件审计带 actor 六字段（`erp_audit_event` expand 列）。
      runtimeActor: context?.runtimeActor ?? null,
    });
    return successResult({ ...result }, settings.mode);
  }

  const tools = ERP_MCP_TOOL_DEFINITIONS;

  return {
    mode: settings.mode,
    backend,
    source: client.source,
    settings,
    configView: {
      ...erpConfigView(settings),
      backend,
      db: backend === 'oracle-db' ? erpDbConfigView(dbSettings) : null,
      writeBackend,
      writeMode,
      ssh: settings.mode === 'real' && writeBackend === 'ssh-program' ? erpSshConfigView(sshSettings) : null,
    },
    client,
    write,
    auditSink,
    tools,
    listTools: () => [...tools],
    async callTool(name, rawArgs, context) {
      const toolName = String(name ?? '') as ErpMcpToolName;
      if (!ERP_MCP_TOOL_NAMES.includes(toolName)) {
        return errorResult(new ErpError(ERP_ERROR_CODES.TOOL_NOT_FOUND, `unknown ERP tool ${name}`), settings.mode);
      }
      try {
        return await invoke(toolName, requireArgs(rawArgs), context);
      } catch (error) {
        // 参数/身份校验等前置错误：仍以 MCP error result 返回，不抛给传输层。
        return errorResult(toErpError(error), settings.mode);
      }
    },
    auditView() {
      const events = typeof auditChainView.list === 'function' ? auditChainView.list() : [];
      return { events, verified: typeof auditChainView.verify === 'function' ? auditChainView.verify() : null };
    },
    async close() {
      // Oracle 直连需释放连接池；mock/http 为 no-op。
      await client.close();
    },
  };
}

/** MCP 工具名 → 定义（导出给运行时/测试复用）。 */
