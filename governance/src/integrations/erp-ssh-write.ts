/**
 * EAAGP-PHASE2-P0 / task-83：SSH 程序写数据源装饰器。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §5.4 / §6.1。
 *
 * 分层（写链不变：PDP → 审批 → 幂等 → 写前审计 → **程序写** → 回读校验 → 写后审计）：
 *
 *   Oracle/HTTP 读数据源（`selectWorkOrder` 等，原样委托）
 *     + `createErpSshProgramWriter()`（固定 czzp003 模板 + 输出映射）
 *       → 本装饰器：仅覆盖 `updateWorkOrderStatus`
 *           · 调程序；
 *           · **回读** `sfb04`，必须为 `'4'`，否则 `ERP_PROGRAM_VERIFY_FAILED`（不报成功）；
 *
 * 读工具完全不经过本层（`select*` 直接委托原数据源），因此写配置缺失/SSH 故障不会影响读。
 */
import { ERP_ERROR_CODES, ErpError, isErpError } from './erp-errors.js';
import type { ErpDataSource, ErpProgramSummary, ErpRawRow } from './erp-types.js';
import type { ErpSshProgramWriter } from './erp-ssh-program.js';

/** 目标状态白名单（与 Oracle UPDATE / 写服务一致）。 */
export const ERP_SSH_PROGRAM_TARGET_STATUS = '4';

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
 *   - rc=0 但回读不到/不为 '4' → `ERP_PROGRAM_VERIFY_FAILED`（`details.reasonCode` 区分）。
 */
export function createSshProgramErpDataSource(options: SshProgramErpDataSourceOptions): ErpDataSource {
  const { base, writer } = options;

  const verifyFailed = (
    workOrderNo: string,
    reasonCode: 'READBACK_FAILED' | 'READBACK_MISSING' | 'STATUS_NOT_TARGET',
    program: ErpProgramSummary | null,
    extra: Record<string, unknown> = {},
  ): ErpError => new ErpError(
    ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED,
    `ERP program reported success but the Oracle read-back did not confirm status ${ERP_SSH_PROGRAM_TARGET_STATUS}`,
    { details: { workOrderNo, reasonCode, program, ...extra } },
  );

  return {
    mode: base.mode,
    source: base.source,
    selectWorkOrder: (workOrderNo) => base.selectWorkOrder(workOrderNo),
    selectMaterials: (workOrderNo) => base.selectMaterials(workOrderNo),
    selectInventory: (materialCodes, warehouse) => base.selectInventory(materialCodes, warehouse),
    async updateWorkOrderStatus(input) {
      // 防御纵深：写服务已校验，wrapper 仍只允许唯一目标 '4'。
      if (String(input.targetStatus) !== ERP_SSH_PROGRAM_TARGET_STATUS) {
        throw new ErpError(
          ERP_ERROR_CODES.TARGET_STATUS_INVALID,
          `ssh-program backend only permits target status '${ERP_SSH_PROGRAM_TARGET_STATUS}'`,
        );
      }

      const { summary } = await writer.execute(input.workOrderNo);

      let row: ErpRawRow | null;
      try {
        row = await base.selectWorkOrder(input.workOrderNo);
      } catch (error) {
        throw verifyFailed(input.workOrderNo, 'READBACK_FAILED', summary, {
          causeCode: isErpError(error) ? error.code : null,
        });
      }
      if (!row) {
        throw verifyFailed(input.workOrderNo, 'READBACK_MISSING', summary);
      }
      const actualStatus = rowStatusOf(row);
      if (actualStatus !== ERP_SSH_PROGRAM_TARGET_STATUS) {
        throw verifyFailed(input.workOrderNo, 'STATUS_NOT_TARGET', summary, {
          expected: ERP_SSH_PROGRAM_TARGET_STATUS,
          actual: actualStatus || null,
        });
      }
      return { row, changed: true, writeMode: 'ssh-program', program: summary };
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
