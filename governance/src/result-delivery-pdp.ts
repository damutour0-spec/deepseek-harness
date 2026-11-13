/**
 * TC-RUN-03：结果投递 PDP 判定（补齐 SEC 缺口）
 *
 * 依赖核对结论（2026-11-13）：
 * - SEC 现有实现 `governance/src/sec-resource-revocation.ts` 只覆盖**资源吊销**的双人复核
 *   （REQUESTED/APPROVED/REJECTED/break-glass/post-review），不包含「结果投递风险」判定。
 * - 仓库内也没有 `reviewHint` / `riskClass` / `reviewThreshold` 的服务端判定实现
 *   （仅 `asset-production.ts` 把 ToolRegistry 声明的 `riskClass` 写进 Release 证据）。
 * - 因此本文件按 P1 §2.2 的「PDP 判定顺序」补齐**最小、纯函数、可替换**的结果投递判定，
 *   供 RUN 的投递闸门调用。SEC 后续给出权威 PDP 时，只需替换 `evaluateResultDelivery`
 *   的实现，闸门/复核/终止链契约不变。
 *
 * 判定顺序（P1 §2.2 的一期子集，只做结果投递闸门）：
 * 1. 归一化 outputTarget；
 * 2. 推定 riskClass（显式 riskProfile 优先，否则按输出目标推导）；
 * 3. reviewPolicy.mode=ALWAYS、requireReviewed、高危目标、riskClass ≥ 阈值 → REVIEW；
 * 4. 否则 ALLOW。
 *
 * 该判定**不改变派发结果**、不做「创建即待复核」闸门（P1 §1 边界）。
 */
import { digestContent } from './compiler.js';

export type ResultRiskClass = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type ResultDeliveryDecision = 'ALLOW' | 'REVIEW';

/** 外部副作用/外发类输出目标：默认按 HIGH 处理，必须复核。 */
export const HIGH_RISK_OUTPUT_TYPES = [
  'WEBHOOK', 'KB_WRITE', 'EXTERNAL_DELIVERY', 'BULK_NOTIFY', 'CREDENTIAL', 'DEVICE',
] as const;

/** 内部/受治理目标：默认不因目标类型触发复核。 */
export const LOW_RISK_OUTPUT_TYPES = [
  'INTERNAL', 'SESSION_ARTIFACT', 'REVIEW_QUEUE', 'SPACE_NOTE',
] as const;

export const OUTPUT_TARGET_TYPES = [
  ...LOW_RISK_OUTPUT_TYPES, ...HIGH_RISK_OUTPUT_TYPES,
] as const;

export type OutputTargetType = (typeof OUTPUT_TARGET_TYPES)[number];

export interface OutputTarget {
  type: string;
  uri?: string | null;
  requireReviewed?: boolean;
  dataScope?: string | null;
  effectClass?: string | null;
  /** 未知目标类型 → fail-safe 复核（不静默放行）。 */
  unknownType?: boolean;
}

export interface ResultDeliveryInput {
  tenantId: string;
  taskRunId: string;
  outputTarget?: unknown;
  payload?: unknown;
  riskProfile?: { riskClass?: string | null } | null;
  reviewPolicy?: { mode?: string | null } | null;
}

export interface ResultDeliveryVerdict {
  decision: ResultDeliveryDecision;
  riskClass: ResultRiskClass;
  reviewRequired: boolean;
  /** PDP_HIGH_RISK | POLICY_ALWAYS | OUTPUT_TARGET_REVIEW_REQUIRED | OUTPUT_TARGET_UNKNOWN | PASS */
  reason: string;
  policyVersion: string;
  outputTarget: OutputTarget;
  /** 审批绑定的载荷摘要：复核通过后按它 exactly-once 投递。 */
  payloadHash: string;
  capabilityDigest: string;
}

const RISK_ORDER: Record<ResultRiskClass, number> = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };

function normalizeRiskClass(value: unknown): ResultRiskClass | null {
  const upper = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return upper in RISK_ORDER ? (upper as ResultRiskClass) : null;
}

/**
 * 归一化 outputTarget。未知 type 保留原文并标记 `unknownType=true`（闸门按高危处理），
 * 不做「猜一个安全值」的静默降级。
 */
export function normalizeOutputTarget(input: unknown): OutputTarget {
  if (input === undefined || input === null) return { type: 'INTERNAL' };
  if (typeof input !== 'object' || Array.isArray(input)) {
    return { type: 'INVALID', unknownType: true };
  }
  const raw = input as Record<string, unknown>;
  const type = typeof raw.type === 'string' && raw.type.trim() ? raw.type.trim().toUpperCase() : 'INVALID';
  const known = (OUTPUT_TARGET_TYPES as readonly string[]).includes(type);
  const target: OutputTarget = {
    type: known ? type : type,
    uri: typeof raw.uri === 'string' ? raw.uri : null,
    requireReviewed: raw.requireReviewed === true,
    dataScope: typeof raw.dataScope === 'string' ? raw.dataScope : null,
    effectClass: typeof raw.effectClass === 'string' ? raw.effectClass : null,
  };
  if (!known) target.unknownType = true;
  return target;
}

export function deriveRiskClass(outputTarget: OutputTarget): ResultRiskClass {
  if (outputTarget.unknownType) return 'HIGH';
  if ((HIGH_RISK_OUTPUT_TYPES as readonly string[]).includes(outputTarget.type)) return 'HIGH';
  if (outputTarget.effectClass) {
    const effect = outputTarget.effectClass.trim().toUpperCase();
    if (['EXTERNAL_WRITE', 'DEVICE', 'CREDENTIAL', 'BULK_NOTIFY'].includes(effect)) return 'HIGH';
  }
  return 'LOW';
}

export function resultDeliveryPolicyVersion(): string {
  return process.env.RESULT_REVIEW_POLICY_VERSION ?? 'pol.result-delivery.v1';
}

export function resultReviewRiskThreshold(): ResultRiskClass {
  return normalizeRiskClass(process.env.RESULT_REVIEW_RISK_THRESHOLD) ?? 'HIGH';
}

/** 审批绑定的 payloadHash：tenantId/taskRunId/outputTarget/riskClass/payload 全部纳入。 */
export function resultDeliveryPayloadHash(input: {
  tenantId: string; taskRunId: string; outputTarget: OutputTarget;
  riskClass: ResultRiskClass; payload: unknown;
}): string {
  return digestContent({
    schema: 'eaagp.result-delivery.request/v1',
    tenantId: input.tenantId,
    taskRunId: input.taskRunId,
    outputTarget: input.outputTarget,
    riskClass: input.riskClass,
    payload: input.payload ?? null,
  });
}

export function evaluateResultDelivery(input: ResultDeliveryInput): ResultDeliveryVerdict {
  const outputTarget = normalizeOutputTarget(input.outputTarget);
  const riskClass = normalizeRiskClass(input.riskProfile?.riskClass) ?? deriveRiskClass(outputTarget);
  const policyVersion = resultDeliveryPolicyVersion();
  const payloadHash = resultDeliveryPayloadHash({
    tenantId: input.tenantId, taskRunId: input.taskRunId, outputTarget, riskClass, payload: input.payload,
  });
  const capabilityDigest = digestContent({ outputTarget, riskClass, policyVersion });

  let reason = 'PASS';
  if (input.reviewPolicy?.mode && String(input.reviewPolicy.mode).toUpperCase() === 'ALWAYS') {
    reason = 'POLICY_ALWAYS';
  } else if (outputTarget.requireReviewed) {
    reason = 'OUTPUT_TARGET_REVIEW_REQUIRED';
  } else if (outputTarget.unknownType) {
    reason = 'OUTPUT_TARGET_UNKNOWN';
  } else if ((HIGH_RISK_OUTPUT_TYPES as readonly string[]).includes(outputTarget.type)) {
    reason = 'PDP_HIGH_RISK';
  } else if (RISK_ORDER[riskClass] >= RISK_ORDER[resultReviewRiskThreshold()]) {
    reason = 'PDP_HIGH_RISK';
  }

  const reviewRequired = reason !== 'PASS';
  return {
    decision: reviewRequired ? 'REVIEW' : 'ALLOW',
    riskClass,
    reviewRequired,
    reason,
    policyVersion,
    outputTarget,
    payloadHash,
    capabilityDigest,
  };
}
