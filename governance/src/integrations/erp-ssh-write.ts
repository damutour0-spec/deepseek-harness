/**
 * EAAGP-PHASE2-P0 / task-83 + task-84：SSH 程序写数据源装饰器。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §5.4 / §6.1。
 *
 * 分层（写链不变：PDP → 审批 → 幂等 → 写前审计 → **程序写** → 回读校验 → 写后审计）：
 *
 *   Oracle/HTTP 读数据源（`selectWorkOrder` 等，原样委托）
 *     + `createErpSshProgramWriter()`（固定 czzp003 模板 + 输出映射）
 *       → 本装饰器：仅覆盖 `updateWorkOrderStatus`
 *           · 调程序（E000 = 发放成功）；
 *           · 解析程序输出的 `sfb04 <from>-><to>`；
 *           · **回读** `sfb04`，必须等于解析出的 `to`（task-84 实测 1→2；不是 '4'），
 *             否则 `ERP_PROGRAM_VERIFY_FAILED`（记录 expected/actual，不报成功）。
 *
 * task-84 语义修正：czzp003 是“发放”动作（sfb04 1→2），成功码为 `E000`；
 * 旧实现把 E000 当未知码 → 返回 `ERP_PROGRAM_FAILED`，但 Oracle 实际已写成功（幂等误记 FAILED）。
 * 目标状态由程序决定：不再要求/校验 `targetStatus='4'`，`targetStatus` 仅作诊断，不进入判断。
 *
 * 读工具完全不经过本层（`select*` 直接委托原数据源），因此写配置缺失/SSH 故障不会影响读。
 */
import { ERP_ERROR_CODES, ErpError, isErpError } from './erp-errors.js';
import type { ErpDataSource, ErpProgramSummary, ErpRawRow } from './erp-types.js';
import type { ErpSshProgramWriter } from './erp-ssh-program.js';

/** 程序语义（task-84）：ERP 发放程序决定目标状态，调用方 targetStatus 不再作为期望。 */
export const ERP_SSH_PROGRAM_ACTION = '发放';

const rowStatusOf = (row: ErpRawRow | null | undefined): string => {
  if (!row) return '';
  const value = row.sfb04 ?? row.SFB04;
  return value === null || value === undefined ? '' : String(value).trim();
};

const programOfError = (error: unknown): ErpProgramSummary | null => {
  if (!isErpError(error)) return null;
  const candidate = error.details.program;
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null;
  const record = candidate as Record<string, unknown>;
  if (typeof record.exitCode !== 'number' && record.exitCode !== null) return null;
  return candidate as unknown as ErpProgramSummary;
};

export interface SshProgramErpDataSourceOptions {
  /** 回读用的原读数据源（Oracle DB / HTTP），`select*` 原样委托。 */
  base: ErpDataSource;
  writer: ErpSshProgramWriter;
}

/**
 * 包装读数据源：写走 SSH 程序 + Oracle 回读校验。
 * 失败语义：
 *   - 程序 E001 → `ERP_NOT_FOUND`；E002 → `ERP_STATUS_TRANSITION_DENIED`；
 *   - 其它程序失败/超时/SSH → `ERP_PROGRAM_FAILED`；
 *   - 程序报告成功（E000）但输出无法解析出 `sfb04 <from>-><to>` / 回读不到 /
 *     回读值 ≠ 解析出的 `to` → `ERP_PROGRAM_VERIFY_FAILED`（`details.reasonCode` 区分）。
 */
export function createSshProgramErpDataSource(options: SshProgramErpDataSourceOptions): ErpDataSource {
  const { base, writer } = options;

  const verifyFailed = (
    workOrderNo: string,
    reasonCode: 'READBACK_FAILED' | 'READBACK_MISSING' | 'STATUS_MISMATCH' | 'TRANSITION_UNPARSEABLE',
    program: ErpProgramSummary | null,
    extra: Record<string, unknown> = {},
  ): ErpError => new ErpError(
    ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED,
    'ERP program reported success but the Oracle read-back did not confirm the reported status transition',
    { details: { workOrderNo, reasonCode, program, ...extra } },
  );

  return {
    mode: base.mode,
    source: base.source,
    selectWorkOrder: (workOrderNo) => base.selectWorkOrder(workOrderNo),
    selectMaterials: (workOrderNo) => base.selectMaterials(workOrderNo),
    selectInventory: (materialCodes, warehouse) => base.selectInventory(materialCodes, warehouse),
    async updateWorkOrderStatus(input) {
      // task-84：targetStatus 由程序决定；调用方仍传 '4' 时**忽略**（不报错，结果带 notice）。
      const { summary } = await writer.execute(input.workOrderNo);

      const expectedTo = typeof summary.statusTo === 'string' ? summary.statusTo.trim() : '';
      if (!expectedTo) {
        throw verifyFailed(input.workOrderNo, 'TRANSITION_UNPARSEABLE', summary, {
          stdout: summary.stdout,
        });
      }

      let row: ErpRawRow | null;
      try {
        row = await base.selectWorkOrder(input.workOrderNo);
      } catch (error) {
        throw verifyFailed(input.workOrderNo, 'READBACK_FAILED', summary, {
          expected: expectedTo,
          causeCode: isErpError(error) ? error.code : null,
        });
      }
      if (!row) {
        throw verifyFailed(input.workOrderNo, 'READBACK_MISSING', summary, { expected: expectedTo });
      }
      const actualStatus = rowStatusOf(row);
      if (actualStatus !== expectedTo) {
        throw verifyFailed(input.workOrderNo, 'STATUS_MISMATCH', summary, {
          expected: expectedTo,
          actual: actualStatus || null,
          programFrom: summary.statusFrom ?? null,
          programTo: expectedTo,
        });
      }
      return { row, changed: true, writeMode: 'ssh-program', program: summary, toStatus: actualStatus };
    },
    async close() {
      if (typeof base.close === 'function') await base.close();
    },
  };
}

/** 从错误里取程序摘要（写服务审计失败路径复用；无则 null）。 */
export function erpProgramSummaryOfError(error: unknown): ErpProgramSummary | null {
  return programOfError(error);
}
