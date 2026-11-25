/**
 * EAAGP-PHASE2-P0 / P0-7（task-76）：`eaagp.check_kitting(workOrderNo)` 的库面实现。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §3.4 / §4.5。
 *
 * 与 MCP 工具的分工：
 *   - `eaagp.check_kitting`（MCP 工具）仍是纯计算（lines + availability），由 Skill 编排调用；
 *   - 本模块把“按工单号直接读取 sfa_file/img_file 并判定”封装成可复用函数，
 *     供 E2E/运维（与 SQL 验证同一口径）和后续按工单号直查的调用方使用；
 *   - 计算复用 `computeKitting`（同一 Ontology Rule 运行时），不复制判定逻辑。
 */
import { computeKitting, type ErpKittingLineInput, type ErpKittingResult } from './erp-kitting.js';
import { ERP_ERROR_CODES, ErpError } from './erp-errors.js';
import { isErpRowValid, normalizeCode, normalizeQty } from './erp-mapping.js';
import type { ErpRawRow } from './erp-types.js';

/** 库面齐套读取端口（Oracle 数据源的 `selectKitting` 满足该形状）。 */
export interface ErpKittingReader {
  selectKitting(workOrderNo: string): Promise<ErpRawRow[]>;
}

export interface ErpKittingRow {
  materialCode: string;
  requiredQty: number;
  warehouse: string | null;
  availableQty: number;
}

/** 一行 `ERP_DB_KITTING_SQL` → 齐套输入行（sfa03/sfa05/sfa30/available_qty）。 */
export function mapKittingRow(row: ErpRawRow): ErpKittingRow {
  return {
    materialCode: normalizeCode(row.sfa03, 'sfa03'),
    requiredQty: normalizeQty(row.sfa05, 'sfa05'),
    warehouse: typeof row.sfa30 === 'string' && row.sfa30.trim() ? row.sfa30.trim() : null,
    availableQty: normalizeQty(row.available_qty, 'available_qty'),
  };
}

/**
 * 按工单号读取备料 + 可用量并判定齐套/缺料。
 * - 无备料行 → `ERP_MATERIAL_LIST_NOT_GENERATED`（与 Skill 前置一致）；
 * - `sfaacti` 无效 → `ERP_VALIDITY_INVALID`（不静默丢行造成“假齐套”）；
 * - 输出形状与 `eaagp.check_kitting` 工具一致（`kitted/shortages/lines/totals/rules`）。
 */
export async function checkKittingByWorkOrder(
  reader: ErpKittingReader,
  workOrderNo: string,
  options: { workOrderNo?: string | null } = {},
): Promise<ErpKittingResult> {
  const requested = String(workOrderNo ?? '').trim();
  if (!requested) throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, 'workOrderNo is required');
  const rows = await reader.selectKitting(requested);
  if (rows.length === 0) {
    throw new ErpError(ERP_ERROR_CODES.MATERIAL_LIST_NOT_GENERATED, `work order ${requested} has no material lines`, {
      details: { workOrderNo: requested },
    });
  }
  const invalid = rows.filter((row) => !isErpRowValid(row, 'sfaacti'));
  if (invalid.length > 0) {
    throw new ErpError(ERP_ERROR_CODES.VALIDITY_INVALID, `work order ${requested} has inactive material rows (sfaacti)`, {
      details: { workOrderNo: requested, invalidRows: invalid.length },
    });
  }
  const mapped = rows.map(mapKittingRow);
  const lines: ErpKittingLineInput[] = mapped.map((row) => ({
    materialCode: row.materialCode,
    requiredQty: row.requiredQty,
    warehouse: row.warehouse,
    // 库面 SQL 已按 sfa30 限定仓库；显式按行可用量避免二次按仓查询。
    availableQty: row.availableQty,
  }));
  return computeKitting({
    workOrderNo: options.workOrderNo ?? requested,
    lines,
  });
}
