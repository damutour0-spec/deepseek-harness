/**
 * EAAGP-PHASE2-P1 / P1-2：QMS MCP Tool 占位 Adapter（mock-first，真实 QMS 未接入）。
 *
 * 依据：
 *   docs/contracts/phase2-p1-tool-model.md §1/§2（Tool 内容）/§6（运行时检查点）
 *   docs/contracts/phase2-p1-scenario-b-qms-quality-records.md（场景 B：QMS 质量记录只读）
 *   docs/planning/EAAGP-PHASE2-P1-1-P0差距与改动点清单-v1.0.md T-01/T-07、O-01/D6
 *
 * 真实性边界：
 *   - 默认 `QMS_ADAPTER_MODE=mock`，全部输出带 `adapterMode='mock'` + fixture 标识；
 *   - `QMS_ADAPTER_MODE=qms`（真实系统）在 P1-2 **未实现**：构造时直接抛 `QMS_ADAPTER_NOT_CONFIGURED`，
 *     真实 QMS 联调/授权/数据库连接 NOT RUN（待 D6）。
 *   - 本模块只读；P1 不接受 QMS 写工具（`QMS_WRITE_NOT_SUPPORTED` 保留为域内码）。
 */
import { digestContent } from '../compiler.js';

export const QMS_TOOL_ID = 'tool.qms.search_quality_records';
export const QMS_TOOL_NAME = 'qms.search_quality_records';
export const QMS_NAMESPACE = 'qms';
export const QMS_PERMISSION_REF = 'qms.tool.invoke';
export const QMS_MCP_SERVER_NAME = 'qms';
export const QMS_PROTOCOL_VERSION = '2025-06-18';
export const QMS_RESULT_SCHEMA_VERSION = 'eaagp.qms-quality-records/v1';
export const QMS_ADAPTER_MODES = Object.freeze(['mock', 'qms'] as const);

export const QMS_ERROR_CODES = Object.freeze({
  QUERY_INVALID: 'QMS_QUERY_INVALID',
  ADAPTER_NOT_CONFIGURED: 'QMS_ADAPTER_NOT_CONFIGURED',
  ADAPTER_FAILED: 'QMS_ADAPTER_FAILED',
  WRITE_NOT_SUPPORTED: 'QMS_WRITE_NOT_SUPPORTED',
} as const);

export interface QmsSearchQuery {
  productCode: string;
  defectType?: string;
  from?: string;
  to?: string;
  limit?: number;
}

export interface QmsQualityRecord {
  recordId: string;
  productCode: string;
  workOrderNo: string;
  defectType: string;
  severity: 'MINOR' | 'MAJOR' | 'CRITICAL';
  quantity: number;
  detectedAt: string;
  status: 'OPEN' | 'CLOSED';
}

export interface QmsSearchResult {
  schemaVersion: typeof QMS_RESULT_SCHEMA_VERSION;
  items: QmsQualityRecord[];
  total: number;
}

export interface QmsQualityRecordAdapter {
  readonly mode: 'mock' | 'qms';
  searchRecords(query: QmsSearchQuery): Promise<QmsSearchResult>;
  close?(): Promise<void>;
}

export class QmsAdapterError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 503) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function qmsInputSchema(): Record<string, any> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['productCode'],
    properties: {
      productCode: { type: 'string', minLength: 1, maxLength: 64 },
      defectType: { type: 'string', maxLength: 64 },
      from: { type: 'string', maxLength: 40 },
      to: { type: 'string', maxLength: 40 },
      limit: { type: 'integer', minimum: 1, maximum: 50 },
    },
  };
}

export function qmsOutputSchema(): Record<string, any> {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['schemaVersion', 'items', 'total'],
    properties: {
      schemaVersion: { type: 'string', const: QMS_RESULT_SCHEMA_VERSION },
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['recordId', 'productCode', 'workOrderNo', 'defectType', 'severity', 'quantity', 'detectedAt', 'status'],
          properties: {
            recordId: { type: 'string' },
            productCode: { type: 'string' },
            workOrderNo: { type: 'string' },
            defectType: { type: 'string' },
            severity: { type: 'string', enum: ['MINOR', 'MAJOR', 'CRITICAL'] },
            quantity: { type: 'integer' },
            detectedAt: { type: 'string' },
            status: { type: 'string', enum: ['OPEN', 'CLOSED'] },
          },
        },
      },
      total: { type: 'integer' },
    },
  };
}

/**
 * 生成 `eaagp.tool/v2` 内容（input/output digest 由 schema 子树复算，避免手写漂移）。
 * 仅用于测试夹具与演示；真实 Tool 内容仍必须走资产创建/校验/freeze。
 */
export function buildQmsToolV2Content(input: {
  providerAssetId?: string;
  providerAssetVersionId?: string;
  mcpServerName?: string;
  permissionRef?: string;
  displayName?: string;
  description?: string;
} = {}): Record<string, any> {
  const inputSchema = qmsInputSchema();
  const outputSchema = qmsOutputSchema();
  return {
    schemaVersion: 'eaagp.tool/v2',
    id: QMS_TOOL_ID,
    name: QMS_TOOL_NAME,
    runtimeToolName: QMS_TOOL_NAME,
    displayName: input.displayName ?? '质量记录查询',
    description: input.description ?? '按产品/物料、缺陷类型与时间范围查询 QMS 不合格记录（只读）',
    provider: {
      assetId: input.providerAssetId ?? 'mcp-server-qms',
      assetVersionId: input.providerAssetVersionId ?? 'mcp-server-qms@1.0.0',
      mcpServerName: input.mcpServerName ?? QMS_MCP_SERVER_NAME,
    },
    protocol: 'MCP',
    protocolVersion: QMS_PROTOCOL_VERSION,
    executionMode: 'gateway',
    schema: {
      inputDigest: digestContent(inputSchema),
      outputDigest: digestContent(outputSchema),
      inputSchema,
      outputSchema,
    },
    security: {
      permissionRef: input.permissionRef ?? QMS_PERMISSION_REF,
      riskClass: 'READ',
      dataScopes: ['qms.quality.read'],
      requiresApproval: false,
    },
    namespace: QMS_NAMESPACE,
    // P0 `collectManifestEntries` 读取顶层 riskClass 生成 TOOL Entry.metadata；
    // Tool v2 的权威仍是 security.riskClass，此处为兼容投影（P1-5 改映射后可移除）。
    riskClass: 'READ',
    riskLevel: 'read-only',
    sideEffects: {
      modifiesFileSystem: false,
      callsExternalAPI: true,
      writesToDatabase: false,
      sendsMessages: false,
      other: [],
    },
  };
}

export function buildQmsMcpServerV1Content(input: {
  endpointRef?: string;
  secretRef?: string;
  toolAllowlist?: string[];
} = {}): Record<string, any> {
  return {
    schemaVersion: 'eaagp.mcp-server/v1',
    serverName: QMS_MCP_SERVER_NAME,
    transport: 'http',
    endpointRef: input.endpointRef ?? 'endpoint.qms-mcp',
    secretRef: input.secretRef ?? 'secret.qms-mcp-credential',
    protocolVersion: QMS_PROTOCOL_VERSION,
    toolAllowlist: input.toolAllowlist ?? [QMS_TOOL_NAME],
    capabilities: ['stateless-tools'],
    connectorRef: 'connector.qms',
  };
}

const MOCK_RECORDS: readonly Omit<QmsQualityRecord, 'productCode' | 'recordId' | 'workOrderNo' | 'detectedAt'>[] = Object.freeze([
  { defectType: 'dimension', severity: 'MAJOR', quantity: 3, status: 'OPEN' },
  { defectType: 'surface', severity: 'MINOR', quantity: 1, status: 'CLOSED' },
]);

/** 校验 MCP 参数；非法参数在触达 Adapter 前拒绝（fail-closed）。 */
export function normalizeQmsQuery(raw: unknown): QmsSearchQuery {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new QmsAdapterError(QMS_ERROR_CODES.QUERY_INVALID, 'tools/call arguments must be an object', 422);
  }
  const args = raw as Record<string, unknown>;
  const productCode = typeof args.productCode === 'string' ? args.productCode.trim() : '';
  if (!productCode || productCode.length > 64) {
    throw new QmsAdapterError(QMS_ERROR_CODES.QUERY_INVALID, 'productCode is required (1..64 chars)', 422);
  }
  const optionalString = (key: 'defectType' | 'from' | 'to'): string | undefined => {
    const value = args[key];
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string' || value.length > 64) {
      throw new QmsAdapterError(QMS_ERROR_CODES.QUERY_INVALID, `${key} must be a string <= 64 chars`, 422);
    }
    return value;
  };
  let limit: number | undefined;
  if (args.limit !== undefined && args.limit !== null) {
    if (!Number.isInteger(args.limit) || Number(args.limit) < 1 || Number(args.limit) > 50) {
      throw new QmsAdapterError(QMS_ERROR_CODES.QUERY_INVALID, 'limit must be an integer between 1 and 50', 422);
    }
    limit = Number(args.limit);
  }
  return { productCode, defectType: optionalString('defectType'), from: optionalString('from'), to: optionalString('to'), limit };
}

export interface QmsMockAdapter extends QmsQualityRecordAdapter {
  readonly mode: 'mock';
  readonly fixtures: readonly QmsQualityRecord[];
  readonly calls: number;
}

/** 固定夹具 mock Adapter（确定性输出，供全链测试/演示；不是真实 QMS 验收）。 */
export function createMockQmsAdapter(): QmsMockAdapter {
  const fixtures: QmsQualityRecord[] = MOCK_RECORDS.map((record, index) => ({
    recordId: `NCR-2026-${String(index + 1).padStart(4, '0')}`,
    productCode: 'P-QMS-1001',
    workOrderNo: `WO-QMS-${String(index + 1).padStart(3, '0')}`,
    detectedAt: `2026-11-${String(index + 10).padStart(2, '0')}T08:00:00.000Z`,
    ...record,
  }));
  let calls = 0;
  return {
    mode: 'mock',
    fixtures,
    get calls() {
      return calls;
    },
    async searchRecords(query: QmsSearchQuery): Promise<QmsSearchResult> {
      calls += 1;
      const filtered = fixtures.filter((record) => record.productCode === query.productCode
        && (!query.defectType || record.defectType === query.defectType));
      return {
        schemaVersion: QMS_RESULT_SCHEMA_VERSION,
        items: filtered.slice(0, query.limit ?? 20),
        total: filtered.length,
      };
    },
  };
}

/**
 * 按环境选择 Adapter。P1-2 只实现 mock；`qms` 模式 fail-closed（真实系统 NOT RUN，待 D6）。
 * 真实接入时在此实现 `QmsQualityRecordAdapter`，不得改变 Tool 契约/PDP 检查点。
 */
export function createQmsAdapterFromEnv(env: NodeJS.ProcessEnv = process.env): QmsQualityRecordAdapter {
  const mode = String(env.QMS_ADAPTER_MODE ?? 'mock').trim().toLowerCase();
  if (mode === 'mock') return createMockQmsAdapter();
  if (mode === 'qms') {
    throw new QmsAdapterError(
      QMS_ERROR_CODES.ADAPTER_NOT_CONFIGURED,
      'real QMS adapter is not implemented in P1-2 (D6 pending); set QMS_ADAPTER_MODE=mock',
      503,
    );
  }
  throw new QmsAdapterError(QMS_ERROR_CODES.ADAPTER_NOT_CONFIGURED, `unsupported QMS_ADAPTER_MODE ${mode}`, 503);
}
