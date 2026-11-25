/**
 * EAAGP-PHASE2-P0 / P0-7（task-67）：`eaagp.check_kitting` 内部计算（纯函数）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §4.4；
 * Ontology Rule（M1-A 派生属性）：`kitting_full`（availableQty >= requiredQty）、
 * `no_shortage`（shortQty == 0）。两者都由本函数计算，Ontology 只声明、不执行。
 *
 * 计算口径（Q3）：
 *   - 每个（料件, 仓库）分组：requiredQty = SUM(sfa05)；shortQty = max(0, required - available)；
 *   - availableQty 优先取调用方传入的按行值，否则取 `erp.query_inventory_availability` 的聚合值
 *     （同料件优先精确仓库，其次全可用仓）；
 *   - 不扣安全库存、不限定 MRP 仓（Human 2026-11-25 确认）。
 */
import { ERP_ERROR_CODES, ErpError } from './erp-errors.js';

export const ERP_KITTING_DERIVED_BY = 'eaagp.check_kitting';
export const ERP_KITTING_RULE_IDS: readonly string[] = Object.freeze(['kitting_full', 'no_shortage']);

export interface ErpKittingLineInput {
  materialCode: string;
  requiredQty: number;
  warehouse?: string | null;
  /** 调用方已算好的按行可用量（可选；通常由库存工具/ERP 提供） */
  availableQty?: number;
}

export interface ErpKittingAvailabilityInput {
  materialCode: string;
  availableQty: number;
  warehouse?: string | null;
}

export interface ErpKittingLineResult {
  materialCode: string;
  warehouse: string | null;
  requiredQty: number;
  availableQty: number;
  shortQty: number;
  covered: boolean;
}

/** 对外缺料项（验收 JSON 形状：materialCode/requiredQty/availableQty/shortQty）。 */
export interface ErpKittingShortage {
  materialCode: string;
  requiredQty: number;
  availableQty: number;
  shortQty: number;
}

export interface ErpKittingRuleEvaluation {
  id: string;
  passed: boolean;
  expression: string;
}

export interface ErpKittingResult {
  workOrderNo: string | null;
  kitted: boolean;
  shortages: ErpKittingShortage[];
  lines: ErpKittingLineResult[];
  totals: { requiredQty: number; availableQty: number; shortQty: number };
  derivedBy: typeof ERP_KITTING_DERIVED_BY;
  rules: ErpKittingRuleEvaluation[];
}

const roundQty = (value: number): number => Math.round(value * 1_000_000) / 1_000_000;

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

function invalid(message: string): ErpError {
  return new ErpError(ERP_ERROR_CODES.KITTING_INPUT_INVALID, message);
}

function validQty(value: unknown, field: string): number {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 0) throw invalid(`${field} must be a finite number >= 0`);
  return roundQty(parsed);
}

const groupKey = (materialCode: string, warehouse: string | null): string => `${materialCode}\u0000${warehouse ?? ''}`;

/**
 * 齐套判定（纯计算，不访问 ERP、不写状态）。
 * 输入缺失/非法 → `ERP_KITTING_INPUT_INVALID`（不静默按 0 处理）。
 */
export function computeKitting(input: {
  workOrderNo?: string | null;
  lines: readonly ErpKittingLineInput[];
  availability?: readonly ErpKittingAvailabilityInput[];
}): ErpKittingResult {
  if (!input || !Array.isArray(input.lines)) throw invalid('lines must be an array of required lines');
  if (input.lines.length === 0) throw invalid('lines must contain at least one material line');

  const availability = new Map<string, number>();
  for (const item of input.availability ?? []) {
    if (!item || !isNonEmptyString(item.materialCode)) throw invalid('availability[].materialCode is required');
    const warehouse = isNonEmptyString(item.warehouse) ? item.warehouse.trim() : null;
    const quantity = validQty(item.availableQty, `availability[${item.materialCode}].availableQty`);
    const key = groupKey(item.materialCode.trim(), warehouse);
    // 同键重复聚合（等价于 SUM(img10) 再按仓库拆分）。
    availability.set(key, roundQty((availability.get(key) ?? 0) + quantity));
  }

  const groups = new Map<string, ErpKittingLineResult>();
  for (const line of input.lines) {
    if (!line || !isNonEmptyString(line.materialCode)) throw invalid('lines[].materialCode is required');
    const materialCode = line.materialCode.trim();
    const warehouse = isNonEmptyString(line.warehouse) ? line.warehouse.trim() : null;
    const requiredQty = validQty(line.requiredQty, `lines[${materialCode}].requiredQty`);
    const key = groupKey(materialCode, warehouse);
    const group = groups.get(key);
    if (group) {
      group.requiredQty = roundQty(group.requiredQty + requiredQty);
      continue;
    }
    groups.set(key, {
      materialCode,
      warehouse,
      requiredQty,
      availableQty: 0,
      shortQty: 0,
      covered: false,
    });
  }

  const lines: ErpKittingLineResult[] = [...groups.values()].map((group) => {
    const explicit = input.lines.find(
      (line) => line && isNonEmptyString(line.materialCode)
        && line.materialCode.trim() === group.materialCode
        && (isNonEmptyString(line.warehouse) ? line.warehouse.trim() : null) === group.warehouse
        && typeof line.availableQty === 'number',
    );
    const lookupExact = availability.get(groupKey(group.materialCode, group.warehouse));
    const lookupGlobal = availability.get(groupKey(group.materialCode, null));
    const availableQty = explicit && typeof explicit.availableQty === 'number'
      ? validQty(explicit.availableQty, `lines[${group.materialCode}].availableQty`)
      : lookupExact ?? lookupGlobal ?? 0;
    const requiredQty = roundQty(group.requiredQty);
    const shortQty = roundQty(Math.max(0, requiredQty - availableQty));
    return {
      materialCode: group.materialCode,
      warehouse: group.warehouse,
      requiredQty,
      availableQty: roundQty(Math.max(0, availableQty)),
      shortQty,
      covered: shortQty === 0,
    };
  }).sort((left, right) =>
    left.materialCode.localeCompare(right.materialCode) || (left.warehouse ?? '').localeCompare(right.warehouse ?? ''));

  const shortages: ErpKittingShortage[] = lines
    .filter((line) => line.shortQty > 0)
    .map((line) => ({
      materialCode: line.materialCode,
      requiredQty: line.requiredQty,
      availableQty: line.availableQty,
      shortQty: line.shortQty,
    }));

  const rules: ErpKittingRuleEvaluation[] = [
    {
      id: 'kitting_full',
      passed: lines.every((line) => line.availableQty >= line.requiredQty),
      expression: 'WorkOrderMaterial.availableQty >= WorkOrderMaterial.requiredQty',
    },
    {
      id: 'no_shortage',
      passed: lines.every((line) => line.shortQty === 0),
      expression: 'WorkOrderMaterial.shortQty == 0',
    },
  ];

  return {
    workOrderNo: isNonEmptyString(input.workOrderNo) ? input.workOrderNo.trim() : null,
    // 两条 Rule 语义等价；取交集确保任一不满足即不齐套。
    kitted: rules.every((rule) => rule.passed),
    shortages,
    lines,
    totals: {
      requiredQty: roundQty(lines.reduce((sum, line) => sum + line.requiredQty, 0)),
      availableQty: roundQty(lines.reduce((sum, line) => sum + line.availableQty, 0)),
      shortQty: roundQty(lines.reduce((sum, line) => sum + line.shortQty, 0)),
    },
    derivedBy: ERP_KITTING_DERIVED_BY,
    rules,
  };
}
