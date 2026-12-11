/**
 * EAAGP-PHASE2-P0 / task-83 + task-84 + task-85：SSH 程序写数据源装饰器。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §4.6 / §5.4 / §6.1。
 *
 * 分层（写链不变：PDP → 审批 → 幂等 → 写前审计 → **程序写** → 回读校验 → 写后审计）：
 *
 *   Oracle/HTTP 读数据源（`selectWorkOrder` 等，原样委托）
 *     + `createErpSshProgramWriter()`（固定 czzp003 模板 + 两阶段 target + 输出映射）
 *       → 本装饰器：仅覆盖 `updateWorkOrderStatus`
 *           · 调程序（target=release / issue4；E000 = 成功）；
 *           · 解析程序输出的 `sfb04 <from>-><to>` 或 `already_released sfb04=<x>`；
 *           · **回读** `sfb04`，必须等于解析出的目标状态（release→2；issue4→4；
 *             already_released→报告中的当前状态），否则 `ERP_PROGRAM_VERIFY_FAILED`
 *             （记录 expected/actual，不报成功）。
 *
 * task-84 语义修正：czzp003 是“发放”动作（sfb04 1→2），成功码为 `E000`；
 * 旧实现把 E000 当未知码 → 返回 `ERP_PROGRAM_FAILED`，但 Oracle 实际已写成功（幂等误记 FAILED）。
 * task-85 两阶段：`release`（1→2，默认）与 `issue4`（2/3→4）是**不同操作**；
 * `already_released` 属幂等成功（`changed=false` + `ALREADY_AT_TARGET_STATUS`），不是错误。
 * 调用方旧字段 `targetStatus` 仍被忽略，不进入判断。
 *
 * 读工具完全不经过本层（`select*` 直接委托原数据源），因此写配置缺失/SSH 故障不会影响读。
 */
import { ERP_ERROR_CODES, ErpError, isErpError } from './erp-errors.js';
import { ERP_PROGRAM_TARGETS } from './erp-ssh-program.js';
import type { ErpDataSource, ErpProgramSummary, ErpProgramTarget, ErpRawRow } from './erp-types.js';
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
 * 包装读数据源：写走 SSH 程序（两阶段 target）+ Oracle 回读校验。
 * 失败语义：
 *   - 程序 E001 → `ERP_NOT_FOUND`；E002 → `ERP_STATUS_TRANSITION_DENIED`（已作废）；
 *   - E003 → `ERP_STATUS_TRANSITION_DENIED`（状态不允许/target 非法）；E004 → `ERP_MATERIAL_LIST_NOT_GENERATED`；
 *   - E009 / 其它程序失败/超时/SSH → `ERP_PROGRAM_FAILED`；
 *   - 程序报告成功（E000）但输出无法解析出目标状态 / 回读不到 / 回读值 ≠ 目标状态 /
 *     报告状态与该 target 的契约不一致 → `ERP_PROGRAM_VERIFY_FAILED`（`details.reasonCode` 区分）。
 */
export function createSshProgramErpDataSource(options: SshProgramErpDataSourceOptions): ErpDataSource {
  const { base, writer } = options;

  const verifyFailed = (
    workOrderNo: string,
    reasonCode: 'READBACK_FAILED' | 'READBACK_MISSING' | 'STATUS_MISMATCH' | 'TRANSITION_UNPARSEABLE' | 'TARGET_MISMATCH',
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
      const target: ErpProgramTarget = input.target ?? 'release';
      const spec = ERP_PROGRAM_TARGETS[target];
      // task-85：两阶段 target 作为程序第二个 argv；旧字段 targetStatus 忽略。
      const { summary } = await writer.execute(input.workOrderNo, target);

      const reportedTo = typeof summary.statusTo === 'string' ? summary.statusTo.trim() : '';
      if (!reportedTo) {
        throw verifyFailed(input.workOrderNo, 'TRANSITION_UNPARSEABLE', summary, {
          target,
          stdout: summary.stdout,
        });
      }
      // 报告状态必须与该 target 的契约一致：release→2；issue4→4；
      // already_released → 该阶段允许的已发放状态（release 2/3/4；issue4 4）。
      const allowed = summary.alreadyReleased
        ? spec.alreadyReleasedStatuses
        : [spec.expectedStatus];
      if (!allowed.includes(reportedTo)) {
        throw verifyFailed(input.workOrderNo, 'TARGET_MISMATCH', summary, {
          target,
          expected: allowed.join('/'),
          actual: reportedTo,
          alreadyReleased: summary.alreadyReleased === true,
        });
      }

      let row: ErpRawRow | null;
      try {
        row = await base.selectWorkOrder(input.workOrderNo);
      } catch (error) {
        throw verifyFailed(input.workOrderNo, 'READBACK_FAILED', summary, {
          target,
          expected: reportedTo,
          causeCode: isErpError(error) ? error.code : null,
        });
      }
      if (!row) {
        throw verifyFailed(input.workOrderNo, 'READBACK_MISSING', summary, { target, expected: reportedTo });
      }
      const actualStatus = rowStatusOf(row);
      if (actualStatus !== reportedTo) {
        throw verifyFailed(input.workOrderNo, 'STATUS_MISMATCH', summary, {
          target,
          expected: reportedTo,
          actual: actualStatus || null,
          programFrom: summary.statusFrom ?? null,
          programTo: reportedTo,
        });
      }
      return {
        row,
        changed: summary.alreadyReleased !== true,
        writeMode: 'ssh-program',
        program: summary,
        toStatus: actualStatus,
        target,
        alreadyReleased: summary.alreadyReleased === true,
      };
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
