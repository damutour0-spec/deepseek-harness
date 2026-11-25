/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：ERP Client（数据源 → 域对象映射 + 前置校验）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §3 / §4。
 *
 * 分层：
 *   `ErpDataSource`（mock fixture / HTTP 原始行）
 *     → `ErpClient`（字段映射、行有效性、可用量聚合、错误收敛）
 *       → `erp-adapter.ts`（MCP 工具）→ `erp-skill.ts`（齐套检查流程）
 *
 * 所有输出都带 `adapterMode` 与 `fixture`（real 模式 fixture=null），保证 mock 不冒充真机。
 */
import { ERP_ERROR_CODES, ErpError } from './erp-errors.js';
import { createErpMockDataSource } from './erp-fixtures.js';
import {
  aggregateAvailability,
  isErpRowValid,
  mapMaterialRow,
  mapWorkOrderRow,
} from './erp-mapping.js';
import { createErpHttpTransport, endpointPath } from './erp-transport.js';
import type { ErpFetchLike } from './erp-transport.js';
import type {
  ErpAvailabilityResult,
  ErpDataSource,
  ErpEnvSettings,
  ErpMaterialsResult,
  ErpRawRow,
  ErpResultEnvelope,
  ErpWorkOrder,
  ErpWorkOrderResult,
  SecretResolver,
} from './erp-types.js';

export interface ErpClient {
  readonly mode: ErpResultEnvelope['adapterMode'];
  readonly source: string;
  getWorkOrder(workOrderNo: string): Promise<ErpWorkOrderResult>;
  getMaterials(workOrderNo: string): Promise<ErpMaterialsResult>;
  getAvailability(materialCodes: readonly string[], warehouse?: string | null): Promise<ErpAvailabilityResult>;
  updateWorkOrderStatus(input: {
    workOrderNo: string;
    fromStatus: string;
    targetStatus: string;
    reason: string;
    idempotencyKey: string;
  }): Promise<{ workOrder: ErpWorkOrder; changed: boolean; fixture: string | null }>;
}

const WORK_ORDER_NO_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/;

/** 工单号校验：拒绝空白/控制字符/超长（防路径注入与日志注入）。 */
export function assertWorkOrderNo(value: unknown, field = 'workOrderNo'): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, `${field} is required`);
  }
  const workOrderNo = value.trim();
  if (!WORK_ORDER_NO_PATTERN.test(workOrderNo)) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, `${field} has an unsupported format`);
  }
  return workOrderNo;
}

const fixtureOfRow = (row: ErpRawRow | undefined): string | null =>
  row && typeof row.__fixture === 'string' ? row.__fixture : null;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** 兼容 `{data:[...]}` / `{data:{...}}` / 数组 / 直接对象 REST 形态（真实接口形态待 ERP 文档确认）。 */
export function rowsFromEnvelope(body: unknown, operation: string): ErpRawRow[] {
  const candidates: unknown[] = [];
  if (Array.isArray(body)) candidates.push(...body);
  else if (isPlainObject(body)) {
    const data = body.data ?? body.items ?? body.rows ?? body.result;
    if (Array.isArray(data)) candidates.push(...data);
    else if (isPlainObject(data)) candidates.push(data);
    else candidates.push(body);
  }
  const rows = candidates.filter(isPlainObject);
  if (rows.length === 0 && candidates.length > 0) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, `ERP ${operation} response did not contain row objects`, {
      details: { operation },
    });
  }
  return rows as ErpRawRow[];
}

/** 原始行 → 域对象的统一收口（读工具共用）。 */
function buildClient(dataSource: ErpDataSource): ErpClient {
  return {
    mode: dataSource.mode,
    source: dataSource.source,
    async getWorkOrder(workOrderNo) {
      const normalized = assertWorkOrderNo(workOrderNo);
      const row = await dataSource.selectWorkOrder(normalized);
      if (!row) {
        throw new ErpError(ERP_ERROR_CODES.NOT_FOUND, `work order ${normalized} was not found`, {
          details: { workOrderNo: normalized },
        });
      }
      if (!isErpRowValid(row, 'sfbacti')) {
        throw new ErpError(ERP_ERROR_CODES.VALIDITY_INVALID, `work order ${normalized} is not active (sfbacti)`, {
          details: { workOrderNo: normalized },
        });
      }
      return { adapterMode: dataSource.mode, fixture: fixtureOfRow(row), workOrder: mapWorkOrderRow(row) };
    },
    async getMaterials(workOrderNo) {
      const normalized = assertWorkOrderNo(workOrderNo);
      const rows = await dataSource.selectMaterials(normalized);
      const invalid = rows.filter((row) => !isErpRowValid(row, 'sfaacti'));
      if (invalid.length > 0) {
        throw new ErpError(ERP_ERROR_CODES.VALIDITY_INVALID, `work order ${normalized} has inactive material rows (sfaacti)`, {
          details: { workOrderNo: normalized, invalidRows: invalid.length },
        });
      }
      return {
        adapterMode: dataSource.mode,
        fixture: fixtureOfRow(rows[0]),
        workOrderNo: normalized,
        lines: rows.map(mapMaterialRow),
      };
    },
    async getAvailability(materialCodes, warehouse) {
      const codes = [...new Set(materialCodes.map((code) => String(code ?? '').trim()).filter(Boolean))].sort();
      if (codes.length === 0) return { adapterMode: dataSource.mode, fixture: null, items: [] };
      const rows = await dataSource.selectInventory(codes, warehouse ?? null);
      return {
        adapterMode: dataSource.mode,
        fixture: fixtureOfRow(rows[0]),
        items: aggregateAvailability(rows, { warehouse: warehouse ?? null }),
      };
    },
    async updateWorkOrderStatus(input) {
      const normalized = assertWorkOrderNo(input.workOrderNo);
      const { row, changed } = await dataSource.updateWorkOrderStatus({
        workOrderNo: normalized,
        fromStatus: input.fromStatus,
        targetStatus: input.targetStatus,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
      });
      return { workOrder: mapWorkOrderRow(row), changed, fixture: fixtureOfRow(row) };
    },
  };
}

export interface ErpClientOptions {
  settings: ErpEnvSettings;
  secretResolver: SecretResolver;
  /** 测试注入：自定义数据源（默认按 mode 选择 mock/http） */
  dataSource?: ErpDataSource;
  fetchImpl?: ErpFetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** real 模式数据源：HTTP + 认证/超时/重试/限流（联调 NOT RUN）。 */
export function createHttpErpDataSource(options: ErpClientOptions): ErpDataSource {
  const { settings } = options;
  if (!settings.baseUrl || !settings.auth) {
    throw new ErpError(ERP_ERROR_CODES.CONFIG_INVALID, 'HTTP ERP data source requires baseUrl and auth');
  }
  const transport = createErpHttpTransport({
    baseUrl: settings.baseUrl,
    auth: settings.auth,
    timeoutMs: settings.timeoutMs,
    retry: settings.retry,
    rateLimit: settings.rateLimit,
    secretResolver: options.secretResolver,
    fetchImpl: options.fetchImpl,
    sleep: options.sleep,
    now: options.now,
  });
  const host = new URL(settings.baseUrl).host;
  const singleRow = async (request: Parameters<typeof transport.request>[0]): Promise<ErpRawRow | null> => {
    const response = await transport.request(request);
    if (response.body === null) return null;
    const rows = rowsFromEnvelope(response.body, request.operation);
    return rows[0] ?? null;
  };
  return {
    mode: 'real',
    source: `http:${host}`,
    async selectWorkOrder(workOrderNo) {
      return singleRow({
        operation: 'erp.query_work_order',
        method: 'GET',
        path: endpointPath(settings.endpoints.workOrder, { workOrderNo }),
        idempotent: true,
      });
    },
    async selectMaterials(workOrderNo) {
      const response = await transport.request({
        operation: 'erp.query_work_order_materials',
        method: 'GET',
        path: endpointPath(settings.endpoints.materials, { workOrderNo }),
        idempotent: true,
      });
      return response.body === null ? [] : rowsFromEnvelope(response.body, 'erp.query_work_order_materials');
    },
    async selectInventory(materialCodes, warehouse) {
      const response = await transport.request({
        operation: 'erp.query_inventory_availability',
        method: 'GET',
        path: settings.endpoints.inventory,
        query: { materialCodes: materialCodes.join(','), warehouse: warehouse ?? undefined },
        idempotent: true,
      });
      return response.body === null ? [] : rowsFromEnvelope(response.body, 'erp.query_inventory_availability');
    },
    async updateWorkOrderStatus(input) {
      const response = await transport.request({
        operation: 'erp.update_work_order_status',
        method: 'POST',
        path: endpointPath(settings.endpoints.updateStatus, { workOrderNo: input.workOrderNo }),
        // 写请求：idempotent=false → transport 不重试；幂等由 EAAGP IdempotencyStore 负责。
        idempotent: false,
        body: {
          workOrderNo: input.workOrderNo,
          targetStatus: input.targetStatus,
          reason: input.reason,
          idempotencyKey: input.idempotencyKey,
        },
      });
      const rows = rowsFromEnvelope(response.body, 'erp.update_work_order_status');
      const row = rows[0];
      if (!row) {
        throw new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, 'ERP status update returned no work order row', {
          details: { operation: 'erp.update_work_order_status' },
        });
      }
      return { row, changed: String(row.sfb04 ?? '') === input.targetStatus };
    },
  };
}

/** 创建 Client：默认 mock（fixtures），real 需 baseUrl+auth。 */
export function createErpClient(options: ErpClientOptions): ErpClient {
  const dataSource = options.dataSource
    ?? (options.settings.mode === 'real' ? createHttpErpDataSource(options) : createErpMockDataSource());
  return buildClient(dataSource);
}
