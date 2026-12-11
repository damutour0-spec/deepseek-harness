/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：GP5.1 字段映射与可用量聚合。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §3。
 *
 * 数据口径（Human 2026-11-25 确认）：
 *   - 生产订单 = `sfb_file` 工单（Q1）；
 *   - “可开工”目标 = `sfb04='4'`（Q2，已发料）；
 *   - 可用库存 = `img_file` 中 `img23='Y'` 的 `SUM(img10)`；**不扣安全库存、不限定 MRP 仓**（Q3）。
 *
 * 所有映射失败都抛 `ERP_INVALID_RESPONSE`（fail-closed），不猜测缺失字段；
 * 数值允许 ERP 常见数字字符串，但必须是有限值。
 */
import { ERP_ERROR_CODES, ErpError } from './erp-errors.js';
import type {
  ErpInventoryRow,
  ErpMaterialAvailability,
  ErpRawRow,
  ErpWorkOrder,
  ErpWorkOrderMaterial,
} from './erp-types.js';

/** 工单可做齐套检查的状态（Q2 之前的状态 + 已发料；5 在制及以后不可再判定“可开工”）。 */
export const ERP_CHECKABLE_WORK_ORDER_STATUSES: readonly string[] = Object.freeze(['1', '2', '3', '4']);

/** 允许变更到 '4' 的前置状态（Q2）。 */
export const ERP_RELEASABLE_WORK_ORDER_STATUSES: readonly string[] = Object.freeze(['1', '2', '3']);

/** P0-7 目标状态（可开工 = 已发料）。 */
export const ERP_TARGET_RELEASED_STATUS = '4';

export const ERP_ALLOWED_TARGET_STATUSES: readonly string[] = Object.freeze([ERP_TARGET_RELEASED_STATUS]);

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

function invalid(message: string, field: string): ErpError {
  return new ErpError(ERP_ERROR_CODES.INVALID_RESPONSE, message, { details: { field } });
}

/** 状态码/型态等编码字段：数字或字符串都规范成去空白字符串。 */
export function normalizeCode(value: unknown, field: string): string {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (!isNonEmptyString(value)) throw invalid(`ERP field ${field} is required`, field);
  return value.trim();
}

function optionalCode(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'string') return value.trim() || null;
  return null;
}

/** 数量：接受 number / 数字字符串；拒绝 NaN/Infinity/空串。 */
export function normalizeQty(value: unknown, field: string): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed)) throw invalid(`ERP field ${field} must be a finite number`, field);
  return parsed;
}

function optionalQty(value: unknown, field: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  return normalizeQty(value, field);
}

/** 布尔型标记（'Y'/'y'/'1'/1/true 为真；'N'/'n'/'0'/0/false 为假；其余按假处理，避免误判可操作）。 */
export function normalizeFlag(value: unknown): boolean {
  if (value === true) return true;
  if (value === 1) return true;
  if (typeof value === 'string') {
    const token = value.trim().toLowerCase();
    return token === 'y' || token === '1' || token === 'true';
  }
  return false;
}

/**
 * GP5 资料有效码过滤（sfbacti / sfaacti）：缺省视为有效；明确 N/0 为无效；
 * 其他未知值 fail-closed（视为无效，避免对已作废数据做写操作）。
 */
export function isErpRowValid(row: ErpRawRow, field = 'sfbacti'): boolean {
  const raw = row[field];
  if (raw === null || raw === undefined) return true;
  if (typeof raw === 'string') {
    const token = raw.trim().toLowerCase();
    if (token === '') return true;
    if (token === 'y' || token === '1' || token === 'true') return true;
    return false;
  }
  if (typeof raw === 'number') return raw === 1;
  if (typeof raw === 'boolean') return raw;
  return false;
}

/** sfb_file 行 → 工单头（字段映射见契约 §3.1）。 */
export function mapWorkOrderRow(row: ErpRawRow): ErpWorkOrder {
  return {
    workOrderNo: normalizeCode(row.sfb01, 'sfb01'),
    type: optionalCode(row.sfb02),
    status: normalizeCode(row.sfb04, 'sfb04'),
    productCode: normalizeCode(row.sfb05, 'sfb05'),
    version: optionalCode(row.sfb07),
    qty: normalizeQty(row.sfb08, 'sfb08'),
    plannedStart: optionalCode(row.sfb13),
    sourceOrderNo: optionalCode(row.sfb22),
    sourceOrderLine: optionalCode(row.sfb221),
    materialListGenerated: normalizeFlag(row.sfb23),
    line: optionalCode(row.sfb102),
  };
}

/** sfa_file 行 → 备料行（契约 §3.2）。 */
export function mapMaterialRow(row: ErpRawRow): ErpWorkOrderMaterial {
  const requiredQty = normalizeQty(row.sfa05, 'sfa05');
  if (requiredQty < 0) throw invalid('ERP field sfa05 must be >= 0', 'sfa05');
  return {
    workOrderNo: normalizeCode(row.sfa01, 'sfa01'),
    materialCode: normalizeCode(row.sfa03, 'sfa03'),
    originalQty: optionalQty(row.sfa04, 'sfa04'),
    requiredQty,
    issuedQty: optionalQty(row.sfa06, 'sfa06'),
    owedQty: optionalQty(row.sfa07, 'sfa07'),
    unpreparedQty: optionalQty(row.sfa25, 'sfa25'),
    warehouse: optionalCode(row.sfa30),
  };
}

/** img_file 行 → 库存明细（契约 §3.3）。 */
export function mapInventoryRow(row: ErpRawRow): ErpInventoryRow {
  return {
    materialCode: normalizeCode(row.img01, 'img01'),
    warehouse: normalizeCode(row.img02, 'img02'),
    location: optionalCode(row.img03),
    lot: optionalCode(row.img04),
    qty: normalizeQty(row.img10, 'img10'),
    availableFlag: optionalCode(row.img23),
  };
}

const roundQty = (value: number): number => Math.round(value * 1_000_000) / 1_000_000;

/**
 * 按料件（可限定仓库）聚合可用量：
 *   SUM(img10) WHERE img23='Y' [AND img02=warehouse]
 * 负库存不产生“可用量信用”：聚合结果下限为 0（原始和为负时记为 0，契约 §3.3）。
 */
export function aggregateAvailability(
  rows: readonly ErpRawRow[],
  options: { warehouse?: string | null } = {},
): ErpMaterialAvailability[] {
  const warehouseFilter = isNonEmptyString(options.warehouse) ? options.warehouse.trim() : null;
  const groups = new Map<string, { sum: number; rowCount: number; warehouses: Set<string> }>();
  for (const row of rows) {
    const mapped = mapInventoryRow(row);
    if (!normalizeFlag(mapped.availableFlag)) continue;
    if (warehouseFilter && mapped.warehouse !== warehouseFilter) continue;
    const group = groups.get(mapped.materialCode) ?? { sum: 0, rowCount: 0, warehouses: new Set<string>() };
    group.sum += mapped.qty;
    group.rowCount += 1;
    group.warehouses.add(mapped.warehouse);
    groups.set(mapped.materialCode, group);
  }
  return [...groups.entries()]
    .map(([materialCode, group]) => ({
      materialCode,
      availableQty: roundQty(Math.max(0, group.sum)),
      warehouse: warehouseFilter,
      rowCount: group.rowCount,
      warehouses: [...group.warehouses].sort(),
    }))
    .sort((left, right) => left.materialCode.localeCompare(right.materialCode));
}

/** 齐套检查前置（P0-7 场景 §3 step 1）：备料档已产生、数量 > 0、状态可检查。 */
export function assertWorkOrderCheckable(workOrder: ErpWorkOrder): void {
  if (!workOrder.materialListGenerated) {
    throw new ErpError(
      ERP_ERROR_CODES.MATERIAL_LIST_NOT_GENERATED,
      `work order ${workOrder.workOrderNo} has no generated material list (sfb23 is not 'Y'); kitting check is refused`,
      { details: { workOrderNo: workOrder.workOrderNo, sfb23: 'not-generated' } },
    );
  }
  if (!(workOrder.qty > 0)) {
    throw new ErpError(
      ERP_ERROR_CODES.QUANTITY_INVALID,
      `work order ${workOrder.workOrderNo} has non-positive production quantity (sfb08)`,
      { details: { workOrderNo: workOrder.workOrderNo } },
    );
  }
  if (!ERP_CHECKABLE_WORK_ORDER_STATUSES.includes(workOrder.status)) {
    throw new ErpError(
      ERP_ERROR_CODES.WORK_ORDER_STATUS_NOT_CHECKABLE,
      `work order ${workOrder.workOrderNo} status ${workOrder.status} is not checkable (allowed: ${ERP_CHECKABLE_WORK_ORDER_STATUSES.join('/')})`,
      { details: { workOrderNo: workOrder.workOrderNo, status: workOrder.status } },
    );
  }
}

/** 目标状态白名单（M1 只允许 sfb04='4'）。 */
export function assertAllowedTargetStatus(targetStatus: unknown): '4' {
  const value = typeof targetStatus === 'string' || typeof targetStatus === 'number' ? String(targetStatus).trim() : '';
  if (!ERP_ALLOWED_TARGET_STATUSES.includes(value)) {
    throw new ErpError(
      ERP_ERROR_CODES.TARGET_STATUS_INVALID,
      `target status ${JSON.stringify(targetStatus)} is not allowed; M1 only permits '${ERP_TARGET_RELEASED_STATUS}' (已发料/可开工)`,
      { details: { allowed: ERP_ALLOWED_TARGET_STATUSES } },
    );
  }
  return ERP_TARGET_RELEASED_STATUS;
}
