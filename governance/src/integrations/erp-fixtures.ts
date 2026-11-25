/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：ERP Mock 数据源（默认模式；**不接真实 ERP**）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §2 / §9。
 *
 * 诚实性约束（不得用 mock 冒充真机）：
 *   - 每个 mock 行都带 `__fixture` 标记，工具输出必须透出 `adapterMode:'mock'` + `fixture`；
 *   - 测试可注入失败（超时/鉴权/写失败/非法响应）以验证 fail-closed；
 *   - 写失败一律在**变更内存状态之前**抛出，保证“失败不改状态”可验证。
 *
 * fixture 覆盖（契约 §9.1）：
 *   kitted / shortage / already-released（unchanged）/ invalid-status(5+) / no-material-list。
 */
import { ERP_ERROR_CODES, ErpError } from './erp-errors.js';
import type { ErpDataSource, ErpRawRow } from './erp-types.js';

export const ERP_MOCK_FIXTURE_IDS = Object.freeze({
  KITTED: 'WO-MOCK-KITTED-001',
  SHORTAGE: 'WO-MOCK-SHORT-002',
  ALREADY_RELEASED: 'WO-MOCK-RELEASED-003',
  INVALID_STATUS: 'WO-MOCK-STATUS5-004',
  NO_MATERIAL_LIST: 'WO-MOCK-NO-MATERIALS-005',
});

export const ERP_MOCK_FIXTURE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  [ERP_MOCK_FIXTURE_IDS.KITTED]: 'kitted',
  [ERP_MOCK_FIXTURE_IDS.SHORTAGE]: 'shortage',
  [ERP_MOCK_FIXTURE_IDS.ALREADY_RELEASED]: 'already-released',
  [ERP_MOCK_FIXTURE_IDS.INVALID_STATUS]: 'invalid-status',
  [ERP_MOCK_FIXTURE_IDS.NO_MATERIAL_LIST]: 'no-material-list',
});

export type ErpMockOperation =
  | 'erp.query_work_order'
  | 'erp.query_work_order_materials'
  | 'erp.query_inventory_availability'
  | 'erp.update_work_order_status';

export type ErpMockFailureKind = 'timeout' | 'auth' | 'unavailable' | 'write_failed' | 'invalid_response';

export interface ErpMockFixtureSet {
  workOrders: ErpRawRow[];
  materials: ErpRawRow[];
  inventory: ErpRawRow[];
}

const workOrderRow = (input: {
  workOrderNo: string;
  status: string;
  qty: number;
  materialListGenerated?: boolean;
  productCode?: string;
  line?: string;
  sourceOrderNo?: string;
}): ErpRawRow => ({
  sfb01: input.workOrderNo,
  sfb02: '1',
  sfb04: input.status,
  sfb05: input.productCode ?? 'FG-1000',
  sfb07: 'A',
  sfb08: input.qty,
  sfb13: '2026-12-01',
  sfb22: input.sourceOrderNo ?? 'SO-2026-0001',
  sfb221: '1',
  sfb23: input.materialListGenerated === false ? 'N' : 'Y',
  sfb102: input.line ?? 'L1',
  sfbacti: 'Y',
});

const materialRow = (input: {
  workOrderNo: string;
  materialCode: string;
  requiredQty: number;
  issuedQty?: number;
  unpreparedQty?: number;
  warehouse?: string | null;
}): ErpRawRow => ({
  sfa01: input.workOrderNo,
  sfa02: '1',
  sfa03: input.materialCode,
  sfa04: input.requiredQty,
  sfa05: input.requiredQty,
  sfa06: input.issuedQty ?? 0,
  sfa25: input.unpreparedQty ?? input.requiredQty,
  sfa30: input.warehouse ?? '',
  sfaacti: 'Y',
});

const inventoryRow = (input: {
  materialCode: string;
  warehouse: string;
  qty: number;
  available: boolean;
  location?: string;
  lot?: string;
}): ErpRawRow => ({
  img01: input.materialCode,
  img02: input.warehouse,
  img03: input.location ?? '01',
  img04: input.lot ?? 'LOT-01',
  img10: input.qty,
  img23: input.available ? 'Y' : 'N',
});

function withFixture(rows: readonly ErpRawRow[], fixture: string): ErpRawRow[] {
  return rows.map((row) => ({ ...row, __fixture: fixture }));
}

/** 每个调用方拿到独立的 fixture 副本（mock 写状态互不影响）。 */
export function createErpMockFixtureSet(): ErpMockFixtureSet {
  const kitted = ERP_MOCK_FIXTURE_IDS.KITTED;
  const shortage = ERP_MOCK_FIXTURE_IDS.SHORTAGE;
  const released = ERP_MOCK_FIXTURE_IDS.ALREADY_RELEASED;
  const invalidStatus = ERP_MOCK_FIXTURE_IDS.INVALID_STATUS;
  const noMaterialList = ERP_MOCK_FIXTURE_IDS.NO_MATERIAL_LIST;

  return {
    workOrders: [
      { ...workOrderRow({ workOrderNo: kitted, status: '2', qty: 100 }), __fixture: 'kitted' },
      { ...workOrderRow({ workOrderNo: shortage, status: '1', qty: 40, productCode: 'FG-2000' }), __fixture: 'shortage' },
      { ...workOrderRow({ workOrderNo: released, status: '4', qty: 100 }), __fixture: 'already-released' },
      { ...workOrderRow({ workOrderNo: invalidStatus, status: '5', qty: 10, productCode: 'FG-4000' }), __fixture: 'invalid-status' },
      { ...workOrderRow({ workOrderNo: noMaterialList, status: '1', qty: 5, materialListGenerated: false, productCode: 'FG-5000' }), __fixture: 'no-material-list' },
    ],
    materials: [
      ...withFixture([
        materialRow({ workOrderNo: kitted, materialCode: 'M-1001', requiredQty: 50, warehouse: 'W1' }),
        materialRow({ workOrderNo: kitted, materialCode: 'M-1002', requiredQty: 30 }),
        materialRow({ workOrderNo: kitted, materialCode: 'M-1003', requiredQty: 20 }),
      ], 'kitted'),
      ...withFixture([
        materialRow({ workOrderNo: shortage, materialCode: 'M-2001', requiredQty: 40 }),
        materialRow({ workOrderNo: shortage, materialCode: 'M-2002', requiredQty: 10 }),
      ], 'shortage'),
      ...withFixture([
        materialRow({ workOrderNo: released, materialCode: 'M-1001', requiredQty: 50, warehouse: 'W1' }),
        materialRow({ workOrderNo: released, materialCode: 'M-1002', requiredQty: 30 }),
      ], 'already-released'),
      ...withFixture([
        materialRow({ workOrderNo: invalidStatus, materialCode: 'M-4001', requiredQty: 5 }),
      ], 'invalid-status'),
    ],
    inventory: [
      // M-1001：W1 60 + W2 100（都是可用仓）；若只查 W1 则 60。
      inventoryRow({ materialCode: 'M-1001', warehouse: 'W1', qty: 60, available: true }),
      inventoryRow({ materialCode: 'M-1001', warehouse: 'W2', qty: 100, available: true }),
      // M-1002：同仓两个批次共 50（可用）。
      inventoryRow({ materialCode: 'M-1002', warehouse: 'W1', qty: 40, available: true, lot: 'LOT-A' }),
      inventoryRow({ materialCode: 'M-1002', warehouse: 'W1', qty: 10, available: true, lot: 'LOT-B' }),
      // M-1003：W1 的 5 不可用（img23='N'），W2 的 30 可用 → 可用量 30。
      inventoryRow({ materialCode: 'M-1003', warehouse: 'W1', qty: 5, available: false }),
      inventoryRow({ materialCode: 'M-1003', warehouse: 'W2', qty: 30, available: true }),
      // 缺料：M-2001 可用 10（另一行 20 不可用）；M-2002 可用 100。
      inventoryRow({ materialCode: 'M-2001', warehouse: 'W1', qty: 10, available: true }),
      inventoryRow({ materialCode: 'M-2001', warehouse: 'W1', qty: 20, available: false }),
      inventoryRow({ materialCode: 'M-2002', warehouse: 'W1', qty: 100, available: true }),
      inventoryRow({ materialCode: 'M-4001', warehouse: 'W1', qty: 100, available: true }),
    ],
  };
}

const cloneRows = (rows: readonly ErpRawRow[]): ErpRawRow[] => rows.map((row) => ({ ...row }));

const FAILURE_ERROR: Readonly<Record<ErpMockFailureKind, { code: (typeof ERP_ERROR_CODES)[keyof typeof ERP_ERROR_CODES]; message: string }>> = Object.freeze({
  timeout: { code: ERP_ERROR_CODES.TIMEOUT, message: 'mock ERP request timed out' },
  auth: { code: ERP_ERROR_CODES.AUTH_FAILED, message: 'mock ERP rejected the credential (401)' },
  unavailable: { code: ERP_ERROR_CODES.UNAVAILABLE, message: 'mock ERP is unavailable' },
  write_failed: { code: ERP_ERROR_CODES.WRITE_FAILED, message: 'mock ERP write failed' },
  invalid_response: { code: ERP_ERROR_CODES.INVALID_RESPONSE, message: 'mock ERP returned an invalid response' },
});

export interface ErpMockDataSource extends ErpDataSource {
  readonly writes: number;
  readonly calls: Readonly<Record<ErpMockOperation, number>>;
  injectFailure(operation: ErpMockOperation, kind: ErpMockFailureKind, times?: number): void;
  clearFailures(): void;
  reset(): void;
  listWorkOrderNos(): string[];
  statusOf(workOrderNo: string): string | null;
  fixtureOf(workOrderNo: string): string | null;
}

/**
 * 创建 mock 数据源（独立内存状态）。
 * `failures` 是常驻注入；`injectFailure(..., times)` 是排队的一次性注入（用于“先失败后成功”的重试用例）。
 */
export function createErpMockDataSource(options: {
  fixtures?: ErpMockFixtureSet;
  failures?: Partial<Record<ErpMockOperation, ErpMockFailureKind>>;
} = {}): ErpMockDataSource {
  const initial = options.fixtures ?? createErpMockFixtureSet();
  let fixtures = { workOrders: cloneRows(initial.workOrders), materials: cloneRows(initial.materials), inventory: cloneRows(initial.inventory) };
  const persistent = new Map<ErpMockOperation, ErpMockFailureKind>(Object.entries(options.failures ?? {}) as Array<[ErpMockOperation, ErpMockFailureKind]>);
  const queued = new Map<ErpMockOperation, ErpMockFailureKind[]>();
  const calls: Record<ErpMockOperation, number> = {
    'erp.query_work_order': 0,
    'erp.query_work_order_materials': 0,
    'erp.query_inventory_availability': 0,
    'erp.update_work_order_status': 0,
  };
  let writes = 0;

  const maybeFail = (operation: ErpMockOperation): void => {
    const persistentKind = persistent.get(operation);
    if (persistentKind) throw new ErpError(FAILURE_ERROR[persistentKind].code, FAILURE_ERROR[persistentKind].message, { details: { fixture: true, operation } });
    const queue = queued.get(operation);
    if (queue && queue.length > 0) {
      const kind = queue.shift() as ErpMockFailureKind;
      throw new ErpError(FAILURE_ERROR[kind].code, FAILURE_ERROR[kind].message, { details: { fixture: true, operation } });
    }
  };

  const findWorkOrder = (workOrderNo: string): ErpRawRow | undefined =>
    fixtures.workOrders.find((row) => String(row.sfb01) === workOrderNo);

  return {
    mode: 'mock',
    source: 'mock:fixtures',
    get writes() {
      return writes;
    },
    get calls() {
      return calls;
    },
    injectFailure(operation, kind, times = 1) {
      const queue = queued.get(operation) ?? [];
      for (let index = 0; index < Math.max(1, Math.trunc(times)); index += 1) queue.push(kind);
      queued.set(operation, queue);
    },
    clearFailures() {
      persistent.clear();
      queued.clear();
    },
    reset() {
      fixtures = { workOrders: cloneRows(initial.workOrders), materials: cloneRows(initial.materials), inventory: cloneRows(initial.inventory) };
      writes = 0;
      for (const key of Object.keys(calls) as ErpMockOperation[]) calls[key] = 0;
      persistent.clear();
      queued.clear();
    },
    listWorkOrderNos() {
      return fixtures.workOrders.map((row) => String(row.sfb01));
    },
    statusOf(workOrderNo) {
      const row = findWorkOrder(workOrderNo);
      return row ? String(row.sfb04) : null;
    },
    fixtureOf(workOrderNo) {
      const row = findWorkOrder(workOrderNo);
      return row && typeof row.__fixture === 'string' ? row.__fixture : null;
    },
    async selectWorkOrder(workOrderNo) {
      calls['erp.query_work_order'] += 1;
      maybeFail('erp.query_work_order');
      const row = findWorkOrder(workOrderNo);
      return row ? { ...row } : null;
    },
    async selectMaterials(workOrderNo) {
      calls['erp.query_work_order_materials'] += 1;
      maybeFail('erp.query_work_order_materials');
      return fixtures.materials.filter((row) => String(row.sfa01) === workOrderNo).map((row) => ({ ...row }));
    },
    async selectInventory(materialCodes, warehouse) {
      calls['erp.query_inventory_availability'] += 1;
      maybeFail('erp.query_inventory_availability');
      const wanted = new Set(materialCodes);
      return fixtures.inventory
        .filter((row) => wanted.has(String(row.img01)))
        .filter((row) => (warehouse ? String(row.img02) === warehouse : true))
        .map((row) => ({ ...row }));
    },
    async updateWorkOrderStatus(input) {
      calls['erp.update_work_order_status'] += 1;
      // 失败注入必须在状态变更之前（保证“写失败不改状态”可验证）。
      maybeFail('erp.update_work_order_status');
      const index = fixtures.workOrders.findIndex((row) => String(row.sfb01) === input.workOrderNo);
      if (index < 0) {
        throw new ErpError(ERP_ERROR_CODES.NOT_FOUND, `mock work order ${input.workOrderNo} does not exist`, { details: { fixture: true } });
      }
      const current = fixtures.workOrders[index];
      if (String(current.sfb04) !== input.fromStatus) {
        throw new ErpError(ERP_ERROR_CODES.WRITE_CONFLICT, 'mock work order status changed concurrently', {
          details: { fixture: true, expected: input.fromStatus, actual: String(current.sfb04) },
        });
      }
      if (input.targetStatus === input.fromStatus) {
        return { row: { ...current }, changed: false };
      }
      const updated = { ...current, sfb04: input.targetStatus };
      fixtures.workOrders[index] = updated;
      writes += 1;
      return { row: { ...updated }, changed: true };
    },
  };
}
