/**
 * EAAGP-PHASE2-P0 / P0-7（task-76）：Oracle DB 后端 SQL 与字段映射（单一来源，便于契约核对）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §3 / §4 / §5.3。
 *
 * 硬约束：
 *   - 只读工具 → 只有 `SELECT`；写工具 → 全项目**唯一**一条 UPDATE（`ERP_DB_UPDATE_STATUS_SQL`），
 *     目标状态字面量固定 `'4'`，不允许把 targetStatus 插入 SQL；
 *   - 所有值都走绑定参数（`:workOrderNo` / `:material0..` / `:warehouse`），不做字符串拼接；
 *   - 表名/列名固定（GP5.1 sfb_file / sfa_file / img_file），不接受调用方传入标识符。
 */

/** 工具字段 ← GP5.1 列（sfb_file）。额外 sfb221/sfbacti 是既有映射/有效性校验所需。 */
export const ERP_DB_WORK_ORDER_COLUMNS: Readonly<Record<string, string>> = Object.freeze({
  workOrderNo: 'sfb01',
  type: 'sfb02',
  status: 'sfb04',
  productCode: 'sfb05',
  version: 'sfb07',
  qty: 'sfb08',
  plannedStart: 'sfb13',
  sourceOrderNo: 'sfb22',
  sourceOrderLine: 'sfb221',
  materialListGenerated: 'sfb23',
  line: 'sfb102',
  activeFlag: 'sfbacti',
});

/** 工具字段 ← GP5.1 列（sfa_file）；sfa07（欠料数量）task-76 新增映射。 */
export const ERP_DB_MATERIAL_COLUMNS: Readonly<Record<string, string>> = Object.freeze({
  workOrderNo: 'sfa01',
  materialCode: 'sfa03',
  originalQty: 'sfa04',
  requiredQty: 'sfa05',
  issuedQty: 'sfa06',
  owedQty: 'sfa07',
  unpreparedQty: 'sfa25',
  warehouse: 'sfa30',
  activeFlag: 'sfaacti',
});

/** 工具字段 ← GP5.1 列（img_file）。 */
export const ERP_DB_INVENTORY_COLUMNS: Readonly<Record<string, string>> = Object.freeze({
  materialCode: 'img01',
  warehouse: 'img02',
  location: 'img03',
  lot: 'img04',
  qty: 'img10',
  availableFlag: 'img23',
});

const WORK_ORDER_SELECT = [
  'sfb01', 'sfb02', 'sfb04', 'sfb05', 'sfb07', 'sfb08',
  'sfb13', 'sfb22', 'sfb221', 'sfb23', 'sfb102', 'sfbacti',
].join(', ');

const MATERIAL_SELECT = [
  'sfa01', 'sfa03', 'sfa04', 'sfa05', 'sfa06', 'sfa07',
  'sfa25', 'sfa30', 'sfaacti',
].join(', ');

const INVENTORY_SELECT = ['img01', 'img02', 'img03', 'img04', 'img10', 'img23'].join(', ');

/** 只读：工单头（sfb01 主键）。 */
export const ERP_DB_WORK_ORDER_SQL = `SELECT ${WORK_ORDER_SELECT} FROM sfb_file WHERE sfb01 = :workOrderNo`;

/** 只读：备料行（按料件/仓库稳定排序，输出顺序可复现）。 */
export const ERP_DB_MATERIALS_SQL = `SELECT ${MATERIAL_SELECT} FROM sfa_file WHERE sfa01 = :workOrderNo ORDER BY sfa03, sfa30`;

/** 绑定名上限：Oracle IN 列表最多 1000 项（工具 schema 限 200；数据源再兜底）。 */
export const ERP_DB_MAX_INVENTORY_CODES = 1000;

/**
 * 只读：库存明细（按仓库/储位/批号）。
 * `SUM(img10) WHERE img23='Y'` 的聚合在 `erp-mapping.ts#aggregateAvailability` 完成，
 * 明细行用于同时给出 rowCount/warehouses（契约 §4.4）。
 */
export function buildInventorySql(
  materialCodes: readonly string[],
  warehouse?: string | null,
): { sql: string; binds: Record<string, string> } {
  const codes = [...new Set(materialCodes.map((code) => String(code ?? '').trim()).filter(Boolean))];
  if (codes.length === 0) {
    throw new Error('buildInventorySql requires at least one material code');
  }
  if (codes.length > ERP_DB_MAX_INVENTORY_CODES) {
    throw new Error(`buildInventorySql supports at most ${ERP_DB_MAX_INVENTORY_CODES} material codes`);
  }
  const binds: Record<string, string> = {};
  const placeholders = codes.map((code, index) => {
    const name = `material${index}`;
    binds[name] = code;
    return `:${name}`;
  });
  const wh = typeof warehouse === 'string' && warehouse.trim() ? warehouse.trim() : null;
  let sql = `SELECT ${INVENTORY_SELECT} FROM img_file WHERE img01 IN (${placeholders.join(', ')}) AND img23 = 'Y'`;
  if (wh) {
    binds.warehouse = wh;
    sql += ' AND img02 = :warehouse';
  }
  sql += ' ORDER BY img01, img02, img03, img04';
  return { sql, binds };
}

/**
 * 只读：`eaagp.check_kitting(workOrderNo)` 的库面 SQL —— 逐行 `sfa05` vs 可用量。
 * 有 `sfa30` 时只统计该仓（`img02 = sfa30`），否则统计全部可用仓（`img23='Y'`）。
 * 空字符串在 Oracle 中即 NULL，故 `sfa30 IS NULL` 同时覆盖空/未指定仓库。
 */
export const ERP_DB_KITTING_SQL = [
  'SELECT s.sfa01, s.sfa03, s.sfa05, s.sfa30, s.sfaacti,',
  '       NVL((SELECT SUM(i.img10) FROM img_file i',
  "             WHERE i.img01 = s.sfa03 AND i.img23 = 'Y'",
  '               AND (s.sfa30 IS NULL OR i.img02 = s.sfa30)), 0) AS available_qty',
  'FROM sfa_file s',
  'WHERE s.sfa01 = :workOrderNo',
  'ORDER BY s.sfa03, s.sfa30',
].join('\n');

/**
 * 写：全项目唯一一条 UPDATE（目标白名单仅 `'4'`，前置 1/2/3）。
 * `targetStatus` 只做白名单校验，不进入 SQL —— 防止拼接任意状态/表达式。
 */
export const ERP_DB_UPDATE_STATUS_SQL =
  "UPDATE sfb_file SET sfb04 = '4' WHERE sfb01 = :workOrderNo AND sfb04 IN ('1', '2', '3')";

export const ERP_DB_UPDATE_TARGET_STATUS = '4';
export const ERP_DB_RELEASABLE_STATUSES: readonly string[] = Object.freeze(['1', '2', '3']);

export interface ErpDbSqlCatalogEntry {
  id: string;
  kind: 'read' | 'write';
  table: string;
  sql: string;
  binds: readonly string[];
  columns: Readonly<Record<string, string>>;
}

/**
 * 契约核对清单：SQL 形状/表/绑定名/列映射集中声明。
 * 测试用它防漂移（例如“唯一 UPDATE”“所有只读 SQL 以 SELECT 开头”）。
 */
export const ERP_DB_SQL_CATALOG: readonly ErpDbSqlCatalogEntry[] = Object.freeze([
  Object.freeze({
    id: 'erp.query_work_order',
    kind: 'read',
    table: 'sfb_file',
    sql: ERP_DB_WORK_ORDER_SQL,
    binds: Object.freeze(['workOrderNo']),
    columns: ERP_DB_WORK_ORDER_COLUMNS,
  }),
  Object.freeze({
    id: 'erp.query_work_order_materials',
    kind: 'read',
    table: 'sfa_file',
    sql: ERP_DB_MATERIALS_SQL,
    binds: Object.freeze(['workOrderNo']),
    columns: ERP_DB_MATERIAL_COLUMNS,
  }),
  Object.freeze({
    id: 'erp.query_inventory_availability',
    kind: 'read',
    table: 'img_file',
    sql: 'SELECT img01, img02, img03, img04, img10, img23 FROM img_file WHERE img01 IN (:material0..) AND img23 = \'Y\' [AND img02 = :warehouse]',
    binds: Object.freeze(['material0..', 'warehouse?']),
    columns: ERP_DB_INVENTORY_COLUMNS,
  }),
  Object.freeze({
    id: 'eaagp.check_kitting',
    kind: 'read',
    table: 'sfa_file+img_file',
    sql: ERP_DB_KITTING_SQL,
    binds: Object.freeze(['workOrderNo']),
    columns: Object.freeze({ materialCode: 'sfa03', requiredQty: 'sfa05', warehouse: 'sfa30', availableQty: 'available_qty' }),
  }),
  Object.freeze({
    id: 'erp.update_work_order_status',
    kind: 'write',
    table: 'sfb_file',
    sql: ERP_DB_UPDATE_STATUS_SQL,
    binds: Object.freeze(['workOrderNo']),
    columns: Object.freeze({ status: 'sfb04' }),
  }),
]);
