/**
 * EAAGP-PHASE2-P1 / P1-14：QMS Tool 契约 + Adapter 选择（mock / mysql 只读）。
 *
 * 依据：
 *   docs/contracts/phase2-p1-tool-model.md §1/§2（Tool 内容）/§6（运行时检查点）
 *   docs/contracts/phase2-p1-scenario-b-qms-quality-records.md（场景 B：QMS 质量记录只读）
 *   docs/contracts/phase2-p1-tool-implementation-notes.md §10（P1-14 实施注记）
 *   docs/ops/p1-tool-qms-runbook.md
 *
 * 真实性边界：
 *   - `QMS_DB_MODE=mock`（默认，测试）：确定性 fixture，输出 `adapterMode='mock'`；
 *   - `QMS_DB_MODE=mysql`（生产）：真实 MySQL 8.0 只读后端
 *     （`qms-mysql-adapter.ts`），输出 `adapterMode='mysql'`，不是 fixture；
 *   - 历史 `QMS_ADAPTER_MODE=qms`（P1-2 占位）已退役：配置后 fail-closed，
 *     不发生静默降级；真实联调仍由 Manager 部署后执行（NOT RUN）；
 *   - 本模块只读；P1 不接受 QMS 写工具（`QMS_WRITE_NOT_SUPPORTED` 保留为域内码）。
 */
import { digestContent } from '../compiler.js';
import { QMS_ERROR_CODES, QmsAdapterError, QMS_RESULT_SCHEMA_VERSION } from './qms-core.js';
import {
  createQmsSecretResolver,
  loadQmsMysqlSettings,
  qmsQueryProductNo,
  createMysqlQmsAdapter,
  QMS_DB_MODE_ENV,
} from './qms-mysql-adapter.js';

export { QMS_ERROR_CODES, QmsAdapterError, QMS_RESULT_SCHEMA_VERSION } from './qms-core.js';

export const QMS_TOOL_ID = 'tool.qms.search_quality_records';
export const QMS_TOOL_NAME = 'qms.search_quality_records';
export const QMS_NAMESPACE = 'qms';
export const QMS_PERMISSION_REF = 'qms.tool.invoke';
export const QMS_MCP_SERVER_NAME = 'qms';
export const QMS_PROTOCOL_VERSION = '2025-06-18';
/** 历史 Adapter 模式（P1-2）：`qms` 已退役，仅 `mock` 有效。 */
export const QMS_ADAPTER_MODES = Object.freeze(['mock', 'qms'] as const);
/** P1-14 后端选择：测试默认 `mock`，生产 `mysql`。 */
export const QMS_DB_MODES = Object.freeze(['mock', 'mysql'] as const);

/** 旧名（P1-2 契约）仍可调用；P1-14 规范名是 `productNo`。 */
export interface QmsSearchQuery {
  /** 产品/物料号 → `PART_NO`（P1-14 规范输入）。 */
  productNo?: string;
  /** @deprecated P1-2 旧名，等价 `productNo`（兼容保留）。 */
  productCode?: string;
  /** 缺陷类型 → `FAILURE_MODE`（精确匹配）。 */
  defectType?: string;
  /** 批次号 → `BATCH`（精确匹配）。 */
  batch?: string;
  /** `CREATED_TIME` 下界（QMS wall-clock：`YYYY-MM-DD[ HH:MM:SS]`）。 */
  from?: string;
  /** `CREATED_TIME` 上界（同上）。 */
  to?: string;
  /** 返回条数，默认 20，上限 50。 */
  limit?: number;
}

/** 对外质量记录（P1-14 字段映射见 qms-mysql-adapter.ts §SQL）。 */
export interface QmsQualityRecord {
  recordId: string;
  defectType: string | null;
  description: string;
  productNo: string;
  batch: string | null;
  inspectionResult: string | null;
  supplier: string | null;
  eightDFormNo: string | null;
  redressFormNo: string | null;
  badAmount: number | null;
  createdAt: string | null;
}

export interface QmsSearchResult {
  schemaVersion: typeof QMS_RESULT_SCHEMA_VERSION;
  items: QmsQualityRecord[];
  total: number;
}

export type QmsAdapterMode = 'mock' | 'qms' | 'mysql';

export interface QmsQualityRecordAdapter {
  readonly mode: QmsAdapterMode;
  searchRecords(query: QmsSearchQuery): Promise<QmsSearchResult>;
  close?(): Promise<void>;
}

/* ==================== Tool 内容（eaagp.tool/v2） ==================== */

/**
 * 输入 schema（P1-14 增补 `productNo`/`batch`，`productCode` 保留为兼容别名）。
 * `anyOf` 要求至少给一个产品标识；未声明字段一律拒绝（防注入面）。
 */
export function qmsInputSchema(): Record<string, any> {
  return {
    type: 'object',
    additionalProperties: false,
    anyOf: [{ required: ['productNo'] }, { required: ['productCode'] }],
    properties: {
      productNo: { type: 'string', minLength: 1, maxLength: 64, description: '产品/物料号（QMS PART_NO）' },
      productCode: {
        type: 'string',
        minLength: 1,
        maxLength: 64,
        deprecated: true,
        description: 'P1-2 旧名，等价 productNo（兼容保留）',
      },
      defectType: { type: 'string', maxLength: 64, description: '缺陷类型（QMS FAILURE_MODE，精确匹配）' },
      batch: { type: 'string', maxLength: 64, description: '批次号（QMS BATCH，精确匹配）' },
      from: { type: 'string', maxLength: 40, description: 'CREATED_TIME 下界（YYYY-MM-DD 或 YYYY-MM-DD HH:MM:SS）' },
      to: { type: 'string', maxLength: 40, description: 'CREATED_TIME 上界（同上）' },
      limit: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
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
        maxItems: 50,
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'recordId',
            'defectType',
            'description',
            'productNo',
            'batch',
            'inspectionResult',
            'supplier',
            'eightDFormNo',
            'redressFormNo',
            'badAmount',
            'createdAt',
          ],
          properties: {
            recordId: { type: 'string' },
            defectType: { type: ['string', 'null'] },
            description: { type: 'string' },
            productNo: { type: 'string' },
            batch: { type: ['string', 'null'] },
            inspectionResult: { type: ['string', 'null'] },
            supplier: { type: ['string', 'null'] },
            eightDFormNo: { type: ['string', 'null'] },
            redressFormNo: { type: ['string', 'null'] },
            badAmount: { type: ['number', 'null'] },
            createdAt: { type: ['string', 'null'] },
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
    description: input.description ?? '按产品/物料、缺陷类型、批次与时间范围查询 QMS 不合格记录（只读）',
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

/* ==================== 入参校验 ==================== */

/** 允许的入参名（其余一律拒绝；防 `{"sql":"..."}` 一类注入面）。 */
const QMS_QUERY_ARG_KEYS: ReadonlySet<string> = new Set([
  'productNo',
  'productCode',
  'defectType',
  'batch',
  'from',
  'to',
  'limit',
]);

const CONTROL_CHARS = /[\x00-\x1f\x7f]/;

function queryInvalid(message: string): never {
  throw new QmsAdapterError(QMS_ERROR_CODES.QUERY_INVALID, message, 422);
}

function optionalText(args: Record<string, unknown>, key: string, maxLength: number): string | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') queryInvalid(`${key} must be a string`);
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > maxLength) queryInvalid(`${key} is too long (max ${maxLength} chars)`);
  if (CONTROL_CHARS.test(trimmed)) queryInvalid(`${key} contains control characters`);
  return trimmed;
}

/**
 * `CREATED_TIME` 边界：接受 `YYYY-MM-DD` 或 `YYYY-MM-DD HH:MM:SS`（`T` 分隔/尾 `Z` 归一化）。
 * QMS 库是 wall-clock 时间，**不**做时区换算；越界/格式非法 → QMS_QUERY_INVALID。
 */
function timestampBound(args: Record<string, unknown>, key: 'from' | 'to'): string | undefined {
  const value = optionalText(args, key, 40);
  if (!value) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?Z?$/.exec(value);
  if (!match) {
    queryInvalid(`${key} must be YYYY-MM-DD or YYYY-MM-DD HH:MM:SS (QMS wall-clock)`);
  }
  const normalized = match[4]
    ? `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:${match[6] ?? '00'}`
    : `${match[1]}-${match[2]}-${match[3]}`;
  if (Number.isNaN(new Date(`${normalized.replace(' ', 'T')}Z`).getTime())) {
    queryInvalid(`${key} is not a valid calendar date`);
  }
  return normalized;
}

/** 校验 MCP 参数；非法参数在触达 Adapter 前拒绝（fail-closed）。 */
export function normalizeQmsQuery(raw: unknown): QmsSearchQuery {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    queryInvalid('tools/call arguments must be an object');
  }
  const args = raw as Record<string, unknown>;
  for (const key of Object.keys(args)) {
    if (!QMS_QUERY_ARG_KEYS.has(key)) queryInvalid(`unsupported argument ${key}`);
  }
  const productNo = optionalText(args, 'productNo', 64);
  const productCode = optionalText(args, 'productCode', 64);
  if (productNo && productCode && productNo !== productCode) {
    queryInvalid('productNo and productCode (deprecated alias) must be identical when both are provided');
  }
  const resolvedProductNo = productNo ?? productCode;
  if (!resolvedProductNo) queryInvalid('productNo is required (1..64 chars)');
  let limit = 20;
  if (args.limit !== undefined && args.limit !== null) {
    if (!Number.isInteger(args.limit) || Number(args.limit) < 1 || Number(args.limit) > 50) {
      queryInvalid('limit must be an integer between 1 and 50');
    }
    limit = Number(args.limit);
  }
  const from = timestampBound(args, 'from');
  const to = timestampBound(args, 'to');
  if (from && to && from > to) queryInvalid('from must be <= to');
  return {
    productNo: resolvedProductNo,
    defectType: optionalText(args, 'defectType', 64),
    batch: optionalText(args, 'batch', 64),
    from,
    to,
    limit,
  };
}

/* ==================== mock Adapter（确定性 fixture，不是真实 QMS 验收） ==================== */

const MOCK_RECORDS: readonly QmsQualityRecord[] = Object.freeze([
  {
    recordId: 'NCR-2026-0001',
    defectType: '宽度不良/划伤',
    description: 'mock fixture：宽度尺寸超差',
    productNo: 'P-QMS-1001',
    batch: '26092204',
    inspectionResult: '不合格',
    supplier: 'MOCK-SUPPLIER-A',
    eightDFormNo: '8D-2026-0001',
    redressFormNo: null,
    badAmount: 3,
    createdAt: '2026-11-10T08:00:00.000Z',
  },
  {
    recordId: 'NCR-2026-0002',
    defectType: 'surface',
    description: 'mock fixture：表面划伤',
    productNo: 'P-QMS-1001',
    batch: '26092205',
    inspectionResult: '不合格',
    supplier: 'MOCK-SUPPLIER-B',
    eightDFormNo: null,
    redressFormNo: 'RD-2026-0002',
    badAmount: 1,
    createdAt: '2026-11-11T08:00:00.000Z',
  },
]);

export interface QmsMockAdapter extends QmsQualityRecordAdapter {
  readonly mode: 'mock';
  readonly fixtures: readonly QmsQualityRecord[];
  readonly calls: number;
}

/** 固定夹具 mock Adapter（确定性输出，供全链测试/演示；不是真实 QMS 验收）。 */
export function createMockQmsAdapter(): QmsMockAdapter {
  const fixtures = MOCK_RECORDS;
  let calls = 0;
  return {
    mode: 'mock',
    fixtures,
    get calls() {
      return calls;
    },
    async searchRecords(query: QmsSearchQuery): Promise<QmsSearchResult> {
      calls += 1;
      const productNo = qmsQueryProductNo(query);
      const fromDay = query.from ? query.from.slice(0, 10) : null;
      const toDay = query.to ? query.to.slice(0, 10) : null;
      const filtered = fixtures.filter((record) => record.productNo === productNo
        && (!query.defectType || record.defectType === query.defectType)
        && (!query.batch || record.batch === query.batch)
        && (!fromDay || (record.createdAt ?? '').slice(0, 10) >= fromDay)
        && (!toDay || (record.createdAt ?? '').slice(0, 10) <= toDay));
      return {
        schemaVersion: QMS_RESULT_SCHEMA_VERSION,
        items: filtered.slice(0, query.limit ?? 20),
        total: filtered.length,
      };
    },
  };
}

/* ==================== Adapter 选择 ==================== */

/**
 * 按环境选择 Adapter：
 *   - `QMS_DB_MODE=mock` → 固定夹具；
 *   - `QMS_DB_MODE=mysql` → 真实 MySQL 只读后端（懒建池；配置非法 fail-closed）；
 *   - 未设 `QMS_DB_MODE` 时兼容 P1-2：`QMS_ADAPTER_MODE=mock`（默认）/ `qms`（已退役）。
 * 真实接入不改变 Tool 契约/PDP 检查点。
 */
export function createQmsAdapterFromEnv(env: NodeJS.ProcessEnv = process.env): QmsQualityRecordAdapter {
  const dbMode = String(env[QMS_DB_MODE_ENV] ?? '').trim().toLowerCase();
  if (dbMode) {
    if (dbMode === 'mock') return createMockQmsAdapter();
    if (dbMode === 'mysql') {
      return createMysqlQmsAdapter({
        settings: loadQmsMysqlSettings(env),
        secretResolver: createQmsSecretResolver({ env }),
      });
    }
    throw new QmsAdapterError(
      QMS_ERROR_CODES.ADAPTER_NOT_CONFIGURED,
      `unsupported QMS_DB_MODE ${dbMode} (expected mock|mysql)`,
      503,
    );
  }
  const mode = String(env.QMS_ADAPTER_MODE ?? 'mock').trim().toLowerCase();
  if (mode === 'mock') return createMockQmsAdapter();
  if (mode === 'qms') {
    throw new QmsAdapterError(
      QMS_ERROR_CODES.ADAPTER_NOT_CONFIGURED,
      'QMS_ADAPTER_MODE=qms is retired (P1-14); set QMS_DB_MODE=mysql and QMS_MYSQL_SECRET=file:/run/secrets/qms-mysql.json',
      503,
    );
  }
  throw new QmsAdapterError(QMS_ERROR_CODES.ADAPTER_NOT_CONFIGURED, `unsupported QMS_ADAPTER_MODE ${mode}`, 503);
}
