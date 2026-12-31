/**
 * PR-B Phase 2：钉钉（第二）/ 飞书（第三）Mode A 回调验签、时间戳防重放与零旁路 EAAGP 回流守卫。
 *
 * 绝对红线：
 *   1. OQ-01 = A：PR-B1/B2 仍不挂载任何公网 /api/v1/im/webhooks/* 路由；本模块提供离线可测的
 *      加密验签、时间戳漂移校验（fail-closed）与一次性重放防线；
 *   2. IM 绝不构成独立授权体系：即使签名、时间戳与防重放全部通过，也严禁直接审批或写入
 *      approvals/approval_decisions/approval_nonce，只能输出指向 EAAGP SEC v2 的受认证内网跳转路径
 *      （/approve/<approvalId>），强制由真实 Human SSO + PDP/PEP + 四眼 SoD + 一次性 Nonce 决裁；
 *   3. 独立默认 OFF Flag 与 Kill-Switch：任一平台关闭或触发 Kill-Switch 时立即 fail-closed 阻断。
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { isImProviderEnabled, type ImEnv } from './config.js';
import type { ImProviderId } from './types.js';

export const IM_CALLBACK_MAX_PAST_SKEW_SECONDS = 300;
export const IM_CALLBACK_MAX_FUTURE_SKEW_SECONDS = 60;

export interface ImCallbackReplayStore {
  /** 返回 true 表示首次消费并已登记；返回 false 表示重复重放。 */
  consumeOnce(key: string, ttlSeconds: number, nowMs: number): Promise<boolean> | boolean;
}

export class InMemoryImCallbackReplayStore implements ImCallbackReplayStore {
  private readonly seen = new Map<string, number>();

  consumeOnce(key: string, ttlSeconds: number, nowMs: number): boolean {
    for (const [k, exp] of this.seen.entries()) {
      if (exp <= nowMs) this.seen.delete(k);
    }
    const existing = this.seen.get(key);
    if (existing !== undefined && existing > nowMs) {
      return false;
    }
    this.seen.set(key, nowMs + Math.max(60, ttlSeconds) * 1000);
    return true;
  }
}

export interface VerifyImCallbackEnvelopeInput {
  provider: Exclude<ImProviderId, 'wecom'>;
  /** 秒级或毫秒级时间戳字符串（钉钉常为毫秒，飞书常为秒） */
  timestamp: string;
  /** 飞书 X-Lark-Request-Nonce（飞书必填；钉钉官方回调头不带 nonce，可选） */
  nonce?: string;
  /** 钉钉 HMAC-SHA256 Base64 签名或飞书 SHA-256 Hex 签名 */
  signature: string;
  /** 原始请求体（未二次序列化） */
  rawBody: string;
  /** 服务端静态配置的验签密钥（钉钉 AppSecret / 飞书 Encrypt Key） */
  signingSecret: string;
  /** 关联审批单号（仅用于构造 Mode A 回流路径，严禁直接决裁） */
  approvalId: string;
  replayStore: ImCallbackReplayStore;
  env?: ImEnv;
  nowMs?: number;
}

export interface VerifyImCallbackEnvelopeResult {
  valid: boolean;
  code:
    | 'MODE_A_REDIRECT_ONLY'
    | 'IM_PROVIDER_DISABLED'
    | 'IM_CALLBACK_SECRET_MISSING'
    | 'IM_CALLBACK_PARAMS_INVALID'
    | 'IM_CALLBACK_TIMESTAMP_SKEW'
    | 'IM_CALLBACK_SIGNATURE_INVALID'
    | 'IM_CALLBACK_REPLAY_DETECTED';
  /** 永为 false：IM 绝不构成独立授权体系，严禁直接审批/授信 */
  directApprovalPermitted: false;
  /** 永为 true：一切审批与授权必须回流 EAAGP SEC/PDP */
  requiresEaagpSecPdp: true;
  redirectPath: string | null;
}

const APPROVAL_ID_RE = /^[A-Za-z0-9._:-]{2,128}$/;

function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * 计算钉钉官方回调签名（PR-B Phase 2.5 I-b）：
 *   stringToSign = `${timestamp}\n${appSecret}`
 *   sign = Base64(HMAC-SHA256(appSecret, `${timestamp}\n${appSecret}`))
 */
export function signDingTalkEnvelope(timestamp: string, appSecret: string): string {
  return createHmac('sha256', appSecret).update(`${timestamp}\n${appSecret}`, 'utf8').digest('base64');
}

/** 计算飞书回调签名：Hex(SHA-256(`${timestamp}${nonce}${encryptKey}${rawBody}`)) */
export function signFeishuEnvelope(timestamp: string, nonce: string, encryptKey: string, rawBody: string): string {
  return createHash('sha256').update(`${timestamp}${nonce}${encryptKey}${rawBody}`, 'utf8').digest('hex');
}

function parseTimestampMs(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d{10,13}$/.test(trimmed)) return null;
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num)) return null;
  return trimmed.length === 10 ? num * 1000 : num;
}

export async function verifyImSignedCallbackForModeARedirect(
  input: VerifyImCallbackEnvelopeInput,
): Promise<VerifyImCallbackEnvelopeResult> {
  const fail = (code: Exclude<VerifyImCallbackEnvelopeResult['code'], 'MODE_A_REDIRECT_ONLY'>): VerifyImCallbackEnvelopeResult => ({
    valid: false,
    code,
    directApprovalPermitted: false,
    requiresEaagpSecPdp: true,
    redirectPath: null,
  });

  const env = input.env ?? process.env;
  if (!isImProviderEnabled(input.provider, env)) {
    return fail('IM_PROVIDER_DISABLED');
  }

  const secret = input.signingSecret.trim();
  if (!secret || secret.length < 16) {
    return fail('IM_CALLBACK_SECRET_MISSING');
  }

  const timestamp = input.timestamp.trim();
  const nonce = (input.nonce ?? '').trim();
  const signature = input.signature.trim();
  const approvalId = input.approvalId.trim();
  if (!timestamp || !signature || nonce.length > 128 || !APPROVAL_ID_RE.test(approvalId)) {
    return fail('IM_CALLBACK_PARAMS_INVALID');
  }
  if (input.provider === 'feishu' && !nonce) {
    return fail('IM_CALLBACK_PARAMS_INVALID');
  }

  const tsMs = parseTimestampMs(timestamp);
  if (tsMs === null) {
    return fail('IM_CALLBACK_PARAMS_INVALID');
  }
  const nowMs = input.nowMs ?? Date.now();
  const deltaSec = (nowMs - tsMs) / 1000;
  if (deltaSec > IM_CALLBACK_MAX_PAST_SKEW_SECONDS || deltaSec < -IM_CALLBACK_MAX_FUTURE_SKEW_SECONDS) {
    return fail('IM_CALLBACK_TIMESTAMP_SKEW');
  }

  const expectedSig = input.provider === 'dingtalk'
    ? signDingTalkEnvelope(timestamp, secret)
    : signFeishuEnvelope(timestamp, nonce, secret, input.rawBody);

  if (!constantTimeEqual(signature, expectedSig)) {
    return fail('IM_CALLBACK_SIGNATURE_INVALID');
  }

  // 钉钉官方回调头不含 nonce：基于 timestamp + sha256(rawBody) 构建确定性重放键；
  // 同一回调重放 fail-closed 拒绝，同毫秒不同事件体不误杀。
  const replayKey = input.provider === 'dingtalk'
    ? `dingtalk:${timestamp}:${createHash('sha256').update(input.rawBody, 'utf8').digest('hex')}`
    : `feishu:${timestamp}:${nonce}`;
  const firstUse = await input.replayStore.consumeOnce(replayKey, IM_CALLBACK_MAX_PAST_SKEW_SECONDS + 60, nowMs);
  if (!firstUse) {
    return fail('IM_CALLBACK_REPLAY_DETECTED');
  }

  // 即使签名/时间戳/防重放全部通过，严禁直接决裁：只输出 Mode A 回流路径给 EAAGP SEC v2
  return {
    valid: true,
    code: 'MODE_A_REDIRECT_ONLY',
    directApprovalPermitted: false,
    requiresEaagpSecPdp: true,
    redirectPath: `/approve/${encodeURIComponent(approvalId)}`,
  };
}
