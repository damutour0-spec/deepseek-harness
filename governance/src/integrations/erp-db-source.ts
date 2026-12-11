/**
 * EAAGP-PHASE2-P0 / P0-7（task-76）：Oracle DB 数据源（实现既有 `ErpDataSource` 端口）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §3 / §4 / §5.3。
 *
 * 只读工具：工单头 / 备料 / 库存明细 / 齐套 SQL（全部绑定参数）。
 * 写工具：`erp.update_work_order_status` → **唯一** UPDATE（sfb04='4'，前置 1/2/3）；
 *   rowcount=0 时再查一次，区分 `NOT_FOUND` / `ALREADY_AT_TARGET` / `STATUS_TRANSITION_DENIED`
 *   （不把“没改到”误报成成功）。
 *
 * 规范化：Oracle NUMBER → JS number，DATE → ISO 字符串（`toISOString()`），
 * 结果列名统一小写（GP5.1 列名 sfb01/sfa05/img10...），再交给 `erp-mapping.ts`。
 */
import { ERP_ERROR_CODES, ErpError } from './erp-errors.js';
import { erpDbConfigView, type ErpDbSettings } from './erp-db-config.js';
import {
  createOraclePoolManager,
  type OracleDriver,
  type OraclePoolManager,
} from './erp-db-oracle.js';
import {
  buildInventorySql,
  ERP_DB_KITTING_SQL,
  ERP_DB_MATERIALS_SQL,
  ERP_DB_RELEASABLE_STATUSES,
  ERP_DB_UPDATE_STATUS_SQL,
  ERP_DB_UPDATE_TARGET_STATUS,
  ERP_DB_WORK_ORDER_SQL,
} from './erp-db-sql.js';
import { ERP_TARGET_RELEASED_STATUS } from './erp-mapping.js';
import type { ErpDataSource, ErpRawRow, SecretResolver } from './erp-types.js';

export interface ErpOracleDataSource extends ErpDataSource {
  readonly backend: 'oracle-db';
  readonly dbConfigView: Record<string, unknown>;
  /** `eaagp.check_kitting(workOrderNo)` 的库面读取（只读；供 Skill/运维核对复用）。 */
  selectKitting(workOrderNo: string): Promise<ErpRawRow[]>;
  close(): Promise<void>;
}

export interface ErpOracleDataSourceOptions {
  settings: ErpDbSettings;
  secretResolver: SecretResolver;
  /** 测试注入 fake oracledb；生产缺省懒加载真实驱动。 */
  driver?: OracleDriver;
  poolManager?: OraclePoolManager;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function invalidRow(message: string): ErpError {
  return new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, message, { details: { source: 'oracle-db' } });
}

/** Oracle 值规范化：DATE → ISO 字符串；NUMBER 保持 number（BigInt 安全范围内转 number）。 */
export function normalizeOracleValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') {
    const asNumber = Number(value);
    return Number.isSafeInteger(asNumber) ? asNumber : value.toString();
  }
  if (value === undefined) return null;
  return value;
}

/** 原始行 → 小写列名原始行（供 erp-mapping.ts 映射；不猜测缺失字段）。 */
export function normalizeOracleRow(row: unknown): ErpRawRow {
  if (!isPlainObject(row)) throw invalidRow('Oracle result row is not an object');
  const normalized: ErpRawRow = {};
  for (const [key, value] of Object.entries(row)) {
    normalized[key.toLowerCase()] = normalizeOracleValue(value);
  }
  return normalized;
}

function rowsOf(result: { rows?: unknown }, operation: string): ErpRawRow[] {
  if (!Array.isArray(result.rows)) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, `Oracle ${operation} did not return an array of rows`, {
      details: { operation },
    });
  }
  return result.rows.map(normalizeOracleRow);
}

export function createOracleErpDataSource(options: ErpOracleDataSourceOptions): ErpOracleDataSource {
  const { settings, secretResolver } = options;
  const poolManager = options.poolManager ?? createOraclePoolManager({
    settings,
    secretResolver,
    ...(options.driver ? { driver: options.driver } : {}),
  });

  const selectWorkOrder = async (workOrderNo: string): Promise<ErpRawRow | null> => {
    const result = await poolManager.execute(ERP_DB_WORK_ORDER_SQL, { workOrderNo }, { operation: 'read', maxRows: 2 });
    const rows = rowsOf(result, 'erp.query_work_order');
    if (rows.length > 1) {
      throw new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, 'Oracle returned more than one sfb_file row for a primary key lookup', {
        details: { workOrderNo, rowCount: rows.length },
      });
    }
    return rows[0] ?? null;
  };

  return {
    mode: 'real',
    backend: 'oracle-db',
    source: poolManager.source,
    dbConfigView: erpDbConfigView(settings),

    selectWorkOrder,

    async selectMaterials(workOrderNo) {
      const result = await poolManager.execute(ERP_DB_MATERIALS_SQL, { workOrderNo }, { operation: 'read' });
      return rowsOf(result, 'erp.query_work_order_materials');
    },

    async selectInventory(materialCodes, warehouse) {
      if (materialCodes.length === 0) return [];
      const { sql, binds } = buildInventorySql(materialCodes, warehouse ?? null);
      const result = await poolManager.execute(sql, binds, { operation: 'read' });
      return rowsOf(result, 'erp.query_inventory_availability');
    },

    async selectKitting(workOrderNo) {
      const result = await poolManager.execute(ERP_DB_KITTING_SQL, { workOrderNo }, { operation: 'read' });
      return rowsOf(result, 'eaagp.check_kitting');
    },

    async updateWorkOrderStatus(input) {
      // 防御纵深：写服务已校验，数据源仍只允许唯一目标 '4'。
      if (String(input.targetStatus) !== ERP_DB_UPDATE_TARGET_STATUS) {
        throw new ErpError(ERP_ERROR_CODES.TARGET_STATUS_INVALID, `oracle-db backend only permits target status '${ERP_DB_UPDATE_TARGET_STATUS}'`);
      }
      const result = await poolManager.execute(ERP_DB_UPDATE_STATUS_SQL, { workOrderNo: input.workOrderNo }, { operation: 'write' });
      const affected = typeof result.rowsAffected === 'number' ? result.rowsAffected : 0;
      if (affected > 1) {
        throw new ErpError(ERP_ERROR_CODES.DB_WRITE_ROWCOUNT_ANOMALY, 'Oracle sfb_file status update affected more than one row', {
          details: { workOrderNo: input.workOrderNo, rowsAffected: affected },
        });
      }
      // 成功：复核真实状态（不假设 UPDATE 一定生效）。
      if (affected === 1) {
        const row = await selectWorkOrder(input.workOrderNo);
        if (!row) {
          throw new ErpError(ERP_ERROR_CODES.DB_WRITE_FAILED, 'Oracle status update succeeded but the work order cannot be re-read', {
            details: { workOrderNo: input.workOrderNo },
          });
        }
        if (String(row.sfb04 ?? '') !== ERP_TARGET_RELEASED_STATUS) {
          throw new ErpError(ERP_ERROR_CODES.DB_WRITE_FAILED, 'Oracle status update did not persist the target status', {
            details: { workOrderNo: input.workOrderNo, actual: String(row.sfb04 ?? '') || null },
          });
        }
        return { row, changed: true };
      }

      // rowcount=0：再查一次区分 NOT_FOUND / ALREADY_AT_TARGET / STATUS_TRANSITION_DENIED。
      const current = await selectWorkOrder(input.workOrderNo);
      if (!current) {
        throw new ErpError(ERP_ERROR_CODES.NOT_FOUND, `work order ${input.workOrderNo} was not found`, {
          details: { workOrderNo: input.workOrderNo, reasonCode: 'NOT_FOUND' },
        });
      }
      const currentStatus = String(current.sfb04 ?? '');
      if (currentStatus === ERP_TARGET_RELEASED_STATUS) {
        // 并发：读到的前置状态与 UPDATE 之间已被他人改为 4。不报成功（写链会 fail-closed 复核）。
        throw new ErpError(ERP_ERROR_CODES.WRITE_CONFLICT, `work order ${input.workOrderNo} is already at target status 4 (concurrent change)`, {
          details: { workOrderNo: input.workOrderNo, reasonCode: 'ALREADY_AT_TARGET', currentStatus },
        });
      }
      if (ERP_DB_RELEASABLE_STATUSES.includes(currentStatus)) {
        throw new ErpError(ERP_ERROR_CODES.WRITE_CONFLICT, `work order ${input.workOrderNo} status changed concurrently (rowcount=0)`, {
          details: { workOrderNo: input.workOrderNo, reasonCode: 'STATUS_NOT_CHANGED', currentStatus },
        });
      }
      throw new ErpError(ERP_ERROR_CODES.STATUS_TRANSITION_DENIED, `work order ${input.workOrderNo} status ${currentStatus || '(empty)'} cannot be changed to 4`, {
        details: { workOrderNo: input.workOrderNo, reasonCode: 'STATUS_TRANSITION_DENIED', currentStatus },
      });
    },

    async close() {
      await poolManager.close();
    },
  };
}
