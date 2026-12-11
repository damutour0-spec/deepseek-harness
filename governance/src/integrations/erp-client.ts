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
import { loadErpDbSettings, type ErpBackend, type ErpDbSettings } from './erp-db-config.js';
import { createOracleErpDataSource } from './erp-db-source.js';
import type { OracleDriver } from './erp-db-oracle.js';
import { createErpMockDataSource } from './erp-fixtures.js';
import {
  aggregateAvailability,
  isErpRowValid,
  mapMaterialRow,
  mapWorkOrderRow,
} from './erp-mapping.js';
import {
  loadErpWriteBackendSettings,
  type ErpSshSettings,
  type ErpWriteBackend,
} from './erp-ssh-config.js';
import { createErpSshProgramWriter, type ErpSshProgramClient } from './erp-ssh-program.js';
import { createSshProgramErpDataSource } from './erp-ssh-write.js';
import { createErpHttpTransport, endpointPath } from './erp-transport.js';
import type { ErpFetchLike } from './erp-transport.js';
import type {
  ErpAvailabilityResult,
  ErpDataSource,
  ErpEnvSettings,
  ErpMaterialsResult,
  ErpProgramSummary,
  ErpProgramTarget,
  ErpRawRow,
  ErpResultEnvelope,
  ErpWorkOrder,
  ErpWorkOrderResult,
  ErpWriteMode,
  SecretResolver,
} from './erp-types.js';

export interface ErpClient {
  readonly mode: ErpResultEnvelope['adapterMode'];
  /** 实际后端实现：mock fixtures / legacy HTTP / Oracle 直连。 */
  readonly backend: ErpBackend;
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
    /** task-85：ssh-program 两阶段 target（release/issue4）；旧后端忽略。 */
    target?: ErpProgramTarget;
  }): Promise<{
    workOrder: ErpWorkOrder;
    changed: boolean;
    fixture: string | null;
    writeMode?: ErpWriteMode;
    program?: ErpProgramSummary | null;
    /** task-84：写后端实际达到的状态（ssh-program 由程序输出 + Oracle 回读确认）。 */
    toStatus?: string;
    /** task-85：程序返回 already_released（成功包络 changed=false）。 */
    alreadyReleased?: boolean;
    /** task-85：实际执行的 target。 */
    target?: ErpProgramTarget;
  }>;
  /** 释放数据源资源（Oracle 连接池）；mock/http 为 no-op。 */
  close(): Promise<void>;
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
function buildClient(dataSource: ErpDataSource, backend: ErpBackend): ErpClient {
  return {
    mode: dataSource.mode,
    backend,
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
      const { row, changed, writeMode, program, toStatus, alreadyReleased, target } = await dataSource.updateWorkOrderStatus({
        workOrderNo: normalized,
        fromStatus: input.fromStatus,
        targetStatus: input.targetStatus,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
        ...(input.target ? { target: input.target } : {}),
      });
      return {
        workOrder: mapWorkOrderRow(row),
        changed,
        fixture: fixtureOfRow(row),
        ...(writeMode ? { writeMode } : {}),
        ...(program ? { program } : {}),
        ...(toStatus ? { toStatus } : {}),
        ...(alreadyReleased !== undefined ? { alreadyReleased } : {}),
        ...(target ? { target } : {}),
      };
    },
    async close() {
      await dataSource.close?.();
    },
  };
}

export interface ErpClientOptions {
  settings: ErpEnvSettings;
  secretResolver: SecretResolver;
  /** 测试注入：自定义数据源（默认按 backend/mode 选择 mock/http/oracle-db） */
  dataSource?: ErpDataSource;
  /** 后端选择（缺省按 mode 兼容：mock→mock，real→http）。 */
  backend?: ErpBackend;
  /** Oracle 直连设置（backend=oracle-db 时必填；缺省从 env 读取）。 */
  dbSettings?: ErpDbSettings;
  /** 测试注入 fake oracledb。 */
  oracleDriver?: OracleDriver;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: ErpFetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /**
   * task-83：写后端覆盖（缺省按 `ERP_WRITE_BACKEND`，默认 ssh-program）。
   * `db-update` 是旧 Oracle UPDATE 回滚开关；mock 模式恒为 mock 写。
   */
  writeBackend?: ErpWriteBackend;
  /** task-83：SSH 程序写配置（缺省从 env 读取）。 */
  sshSettings?: ErpSshSettings;
  /** task-83：测试注入 fake SSH 客户端。 */
  sshClient?: ErpSshProgramClient;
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

/** 创建 Client：默认按 backend 选择数据源（mock fixtures / HTTP / Oracle 直连）。 */
export function createErpClient(options: ErpClientOptions): ErpClient {
  const injected = options.dataSource as (ErpDataSource & { backend?: ErpBackend }) | undefined;
  const backend = options.backend
    ?? injected?.backend
    ?? (options.settings.mode === 'real' ? 'http' : 'mock');
  const baseSource = injected ?? createDefaultErpDataSource(options, backend);
  const dataSource = applyWriteBackend(baseSource, backend, options);
  return buildClient(dataSource, backend);
}

/**
 * task-83：按写后端装饰读数据源。
 *
 *   - mock 模式：不装饰（fixture 写，绝不触达真实 ERP/SSH）；
 *   - real + `db-update`：保持 task-76 的 Oracle UPDATE；
 *   - real + `ssh-program`（默认）：`updateWorkOrderStatus` 改为固定 SSH 程序 + 回读校验；
 *     读方法原样委托，SSH 配置在首次写时才校验（读工具不受写配置缺失影响）。
 */
export function applyWriteBackend(
  base: ErpDataSource,
  backend: ErpBackend,
  options: ErpClientOptions,
): ErpDataSource {
  const env = options.env ?? process.env;
  const writeSettings = options.sshSettings
    ? { writeBackend: options.writeBackend ?? 'ssh-program', ssh: options.sshSettings }
    : loadErpWriteBackendSettings(env);
  const writeBackend = options.writeBackend ?? writeSettings.writeBackend;
  if (options.settings.mode !== 'real' || backend === 'mock' || writeBackend !== 'ssh-program') {
    return base;
  }
  const writer = createErpSshProgramWriter({
    settings: writeSettings.ssh,
    secretResolver: options.secretResolver,
    ...(options.sshClient ? { sshClient: options.sshClient } : {}),
  });
  return createSshProgramErpDataSource({ base, writer });
}

/** 数据源选择（不注入 dataSource 时的默认装配）。 */
export function createDefaultErpDataSource(options: ErpClientOptions, backend: ErpBackend): ErpDataSource {
  if (backend === 'oracle-db') {
    const dbSettings = options.dbSettings ?? loadErpDbSettings(options.env ?? process.env);
    return createOracleErpDataSource({
      settings: dbSettings,
      secretResolver: options.secretResolver,
      ...(options.oracleDriver ? { driver: options.oracleDriver } : {}),
    });
  }
  if (backend === 'http') return createHttpErpDataSource(options);
  return createErpMockDataSource();
}
