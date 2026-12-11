/**
 * EAAGP-003 S6：审计事件链与 Checkpoint（D-11／D-12）。
 *
 * 设计依据：`implementation-slices.md` §8 S6（AuditEvent 全类别、分链／Checkpoint、追加写、
 * 订正 `correctsEventId`、独立 Audit 键签名＋WORM 锚点、缺锚点不 VERIFIED）；
 * `data-contracts.schema.json` `$defs.auditEvent`（25 必填）与 `$defs.auditCheckpoint`（13 必填）。
 *
 * 安全口径：
 *   - **只追加**：事件一旦 append 即冻结；链内不允许修改、删除或插入历史序号；
 *   - `eventHash` 覆盖 `prevEventHash` + 规范化事件字段，任一字段变化都会让 `verifyChain` 失败；
 *   - 订正不修改原事件，只追加一条带 `correctsEventId` 的新事件；引用必须指向同链更早事件；
 *   - Checkpoint 用 Ed25519 独立审计键签名，内含 Merkle root；**没有外部 WORM 锚点一律
 *     `verificationState=PENDING`**，对外投影 `PENDING_ANCHOR`，绝不显示 VERIFIED；
 *   - 只有 `anchor()` 写入外部锚点引用后才是 `VERIFIED`。
 */
import { createHash, createPrivateKey, createPublicKey, sign as edSign, verify as edVerify } from 'node:crypto';
import { canonicalJson } from './compiler.js';

export const AUDIT_EVENT_SCHEMA_VERSION = 'audit-event-v1';
export const AUDIT_CHECKPOINT_SCHEMA_VERSION = 'audit-checkpoint-v1';
export const AUDIT_CHAIN_DEFAULT_ID = 'audit-main';
export const AUDIT_GENESIS_HASH = 'sha256:' + '0'.repeat(64);
export const AUDIT_PENDING_ANCHOR = 'PENDING_ANCHOR';

export const AUDIT_CLASSIFICATIONS = ['public', 'internal', 'confidential', 'restricted'] as const;
export type AuditClassification = (typeof AUDIT_CLASSIFICATIONS)[number];
export const AUDIT_OUTCOMES = ['PERMIT', 'DENY', 'ACCEPTED', 'SUCCEEDED', 'FAILED', 'UNKNOWN'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];
export const AUDIT_ACTOR_TYPES = ['human', 'node', 'service', 'runtime', 'org-position', 'dsh-resource'] as const;
export type AuditActorType = (typeof AUDIT_ACTOR_TYPES)[number];
export const AUDIT_CHECKPOINT_VERIFICATION_STATES = ['PENDING', 'VERIFIED', 'FAILED'] as const;
export type CheckpointVerificationState = (typeof AUDIT_CHECKPOINT_VERIFICATION_STATES)[number];

export type AuditErrorCode =
  | 'AUDIT_EVENT_INVALID'
  | 'AUDIT_CHAIN_MISMATCH'
  | 'AUDIT_CORRECTION_UNKNOWN'
  | 'AUDIT_CHAIN_BROKEN'
  | 'AUDIT_CHECKPOINT_INVALID';

export class AuditError extends Error {
  readonly code: AuditErrorCode;
  constructor(code: AuditErrorCode, message: string) {
    super(message);
    this.name = 'AuditError';
    this.code = code;
  }
}

export interface AuditEvent {
  eventId: string;
  schemaVersion: typeof AUDIT_EVENT_SCHEMA_VERSION;
  chainId: string;
  sequence: number;
  tenantId: string;
  occurredAt: string;
  actorType: AuditActorType;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: AuditOutcome;
  safeReasonCode: string;
  requestId: string;
  traceId: string;
  decisionId: string;
  policyVersion: string;
  policyDigest: string;
  payloadHash: string;
  executionId: string | null;
  classification: AuditClassification;
  prevEventHash: string;
  eventHash: string;
  checkpointId: string | null;
  correctsEventId: string | null;
}

export type AuditEventInput = Omit<
  AuditEvent,
  'schemaVersion' | 'sequence' | 'prevEventHash' | 'eventHash' | 'checkpointId' | 'occurredAt' | 'chainId' | 'eventId'
> & Partial<Pick<AuditEvent, 'occurredAt' | 'chainId' | 'eventId'>>;

export interface AuditCheckpoint {
  schemaVersion: typeof AUDIT_CHECKPOINT_SCHEMA_VERSION;
  checkpointId: string;
  chainId: string;
  fromSequence: number;
  toSequence: number;
  headEventHash: string;
  merkleRoot: string;
  signedAt: string;
  keyId: string;
  signature: string;
  externalAnchorRef: string;
  externalAnchoredAt: string;
  verificationState: CheckpointVerificationState;
}

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const HASH_PATTERN = /^sha256:[0-9a-f]{64}$/;

function sha256(value: string): string {
  return 'sha256:' + createHash('sha256').update(value).digest('hex');
}

function requireText(value: unknown, field: string): string {
  if (!isNonEmptyString(value)) throw new AuditError('AUDIT_EVENT_INVALID', `${field} is required`);
  return value.trim();
}

function optionalHash(value: unknown, field: string): string {
  if (value === undefined || value === null || value === '') return '';
  if (!isNonEmptyString(value) || !HASH_PATTERN.test(value.trim())) {
    throw new AuditError('AUDIT_EVENT_INVALID', `${field} must be a sha256:<64 hex> digest`);
  }
  return value.trim();
}

/** Merkle root：叶子为事件 hash；奇数层复制最后一个节点（与常见 WORM 批处理一致）。 */
export function merkleRootOf(hashes: readonly string[]): string {
  if (hashes.length === 0) return AUDIT_GENESIS_HASH;
  let level = hashes.map((hash) => hash);
  while (level.length > 1) {
    const next: string[] = [];
    for (let index = 0; index < level.length; index += 2) {
      const left = level[index];
      const right = level[index + 1] ?? left;
      next.push(sha256(left + right));
    }
    level = next;
  }
  return level[0];
}

function eventHashOf(event: Omit<AuditEvent, 'eventHash' | 'checkpointId'>): string {
  return sha256(canonicalJson({
    eventId: event.eventId,
    schemaVersion: event.schemaVersion,
    chainId: event.chainId,
    sequence: event.sequence,
    tenantId: event.tenantId,
    occurredAt: event.occurredAt,
    actorType: event.actorType,
    actorId: event.actorId,
    action: event.action,
    resourceType: event.resourceType,
    resourceId: event.resourceId,
    outcome: event.outcome,
    safeReasonCode: event.safeReasonCode,
    requestId: event.requestId,
    traceId: event.traceId,
    decisionId: event.decisionId,
    policyVersion: event.policyVersion,
    policyDigest: event.policyDigest,
    payloadHash: event.payloadHash,
    executionId: event.executionId,
    classification: event.classification,
    prevEventHash: event.prevEventHash,
    correctsEventId: event.correctsEventId,
  }));
}

/** 单链追加器。`events` 只读视图；任何写操作都通过 `append`。 */
export class AuditChain {
  private readonly chainId: string;
  private readonly now: () => Date;
  private readonly events: AuditEvent[] = [];

  constructor(options: { chainId?: string; now?: () => Date } = {}) {
    this.chainId = isNonEmptyString(options.chainId) ? options.chainId.trim() : AUDIT_CHAIN_DEFAULT_ID;
    this.now = options.now ?? (() => new Date());
  }

  get id(): string {
    return this.chainId;
  }

  get head(): AuditEvent | null {
    return this.events.length ? this.events[this.events.length - 1] : null;
  }

  get size(): number {
    return this.events.length;
  }

  /** 只读快照（深冻结，调用方无法回写篡改）。 */
  list(): readonly AuditEvent[] {
    return Object.freeze(this.events.map((event) => Object.freeze({ ...event })));
  }

  append(input: AuditEventInput): AuditEvent {
    if (isNonEmptyString(input.chainId) && input.chainId.trim() !== this.chainId) {
      throw new AuditError('AUDIT_CHAIN_MISMATCH', `event chainId ${input.chainId} does not match chain ${this.chainId}`);
    }
    const actorType = String(input.actorType ?? '') as AuditActorType;
    if (!AUDIT_ACTOR_TYPES.includes(actorType)) throw new AuditError('AUDIT_EVENT_INVALID', 'actorType is not a known principal kind');
    const outcome = String(input.outcome ?? '') as AuditOutcome;
    if (!AUDIT_OUTCOMES.includes(outcome)) throw new AuditError('AUDIT_EVENT_INVALID', 'outcome is not a known audit outcome');
    const classification = (input.classification ?? 'internal') as AuditClassification;
    if (!AUDIT_CLASSIFICATIONS.includes(classification)) throw new AuditError('AUDIT_EVENT_INVALID', 'classification is not allowed');

    if (isNonEmptyString(input.correctsEventId)) {
      const target = this.events.find((event) => event.eventId === input.correctsEventId!.trim());
      if (!target) throw new AuditError('AUDIT_CORRECTION_UNKNOWN', 'correctsEventId must reference an earlier event in the same chain');
    }

    const prev = this.head;
    const sequence = prev ? prev.sequence + 1 : 1;
    const base: Omit<AuditEvent, 'eventHash' | 'checkpointId'> = {
      eventId: isNonEmptyString(input.eventId) ? input.eventId.trim() : `audit_${this.chainId}_${sequence}_${sha256(String(sequence + Math.random())).slice(7, 15)}`,
      schemaVersion: AUDIT_EVENT_SCHEMA_VERSION,
      chainId: this.chainId,
      sequence,
      tenantId: requireText(input.tenantId, 'tenantId'),
      occurredAt: isNonEmptyString(input.occurredAt) ? input.occurredAt.trim() : this.now().toISOString(),
      actorType,
      actorId: requireText(input.actorId, 'actorId'),
      action: requireText(input.action, 'action'),
      resourceType: requireText(input.resourceType, 'resourceType'),
      resourceId: requireText(input.resourceId, 'resourceId'),
      outcome,
      safeReasonCode: isNonEmptyString(input.safeReasonCode) ? input.safeReasonCode.trim() : 'UNSPECIFIED',
      requestId: isNonEmptyString(input.requestId) ? input.requestId.trim() : '',
      traceId: isNonEmptyString(input.traceId) ? input.traceId.trim() : '',
      decisionId: isNonEmptyString(input.decisionId) ? input.decisionId.trim() : '',
      policyVersion: isNonEmptyString(input.policyVersion) ? input.policyVersion.trim() : '',
      policyDigest: optionalHash(input.policyDigest, 'policyDigest'),
      payloadHash: optionalHash(input.payloadHash, 'payloadHash'),
      executionId: isNonEmptyString(input.executionId) ? input.executionId.trim() : null,
      classification,
      prevEventHash: prev ? prev.eventHash : AUDIT_GENESIS_HASH,
      correctsEventId: isNonEmptyString(input.correctsEventId) ? input.correctsEventId.trim() : null,
    };
    const event: AuditEvent = Object.freeze({ ...base, eventHash: eventHashOf(base), checkpointId: null });
    this.events.push(event as AuditEvent);
    return event;
  }

  /**
   * 重算整条链：序号连续、prevEventHash 衔接、eventHash 一致。
   * 返回第一个断点（篡改／缺口），供审计与 WORM 告警使用。
   */
  verify(): { valid: boolean; brokenAt: number | null; reason: string | null } {
    return verifyAuditEvents(this.events);
  }

  /**
   * 生成 Checkpoint。有 `privateKeyPem` 时用 Ed25519 独立审计键签名；
   * **没有外部锚点就只能是 PENDING**（对外 `PENDING_ANCHOR`），不得显示 VERIFIED。
   */
  createCheckpoint(options: {
    keyId: string;
    privateKeyPem?: string;
    fromSequence?: number;
    toSequence?: number;
    now?: Date;
  }): AuditCheckpoint {
    if (this.events.length === 0) throw new AuditError('AUDIT_CHECKPOINT_INVALID', 'cannot checkpoint an empty audit chain');
    const fromSequence = options.fromSequence ?? this.events[0].sequence;
    const toSequence = options.toSequence ?? this.events[this.events.length - 1].sequence;
    if (!Number.isInteger(fromSequence) || !Number.isInteger(toSequence) || fromSequence < 1 || toSequence < fromSequence) {
      throw new AuditError('AUDIT_CHECKPOINT_INVALID', 'fromSequence/toSequence are invalid');
    }
    const covered = this.events.filter((event) => event.sequence >= fromSequence && event.sequence <= toSequence);
    if (covered.length !== toSequence - fromSequence + 1) {
      throw new AuditError('AUDIT_CHECKPOINT_INVALID', 'checkpoint range contains a gap');
    }
    const headEventHash = covered[covered.length - 1].eventHash;
    const merkleRoot = merkleRootOf(covered.map((event) => event.eventHash));
    const signedAt = (options.now ?? this.now()).toISOString();
    const checkpointId = `chk_${this.chainId}_${toSequence}_${merkleRoot.slice(7, 23)}`;
    const unsigned = {
      schemaVersion: AUDIT_CHECKPOINT_SCHEMA_VERSION,
      checkpointId,
      chainId: this.chainId,
      fromSequence,
      toSequence,
      headEventHash,
      merkleRoot,
      signedAt,
      keyId: requireText(options.keyId, 'keyId'),
    } as const;
    const signature = options.privateKeyPem
      ? `ed25519:${edSign(null, Buffer.from(canonicalJson(unsigned), 'utf8'), createPrivateKey(options.privateKeyPem)).toString('base64')}`
      : '';
    return Object.freeze({
      ...unsigned,
      signature,
      externalAnchorRef: '',
      externalAnchoredAt: '',
      verificationState: 'PENDING' as CheckpointVerificationState,
    });
  }

  /** 外部 WORM 锚定：必须提供锚点引用与时间；之后才是 VERIFIED。 */
  anchorCheckpoint(
    checkpoint: AuditCheckpoint,
    input: { externalAnchorRef: string; externalAnchoredAt: string },
  ): AuditCheckpoint {
    if (!isNonEmptyString(input.externalAnchorRef) || !isNonEmptyString(input.externalAnchoredAt)) {
      throw new AuditError('AUDIT_CHECKPOINT_INVALID', 'an external anchor reference and timestamp are required to verify a checkpoint');
    }
    return Object.freeze({
      ...checkpoint,
      externalAnchorRef: input.externalAnchorRef.trim(),
      externalAnchoredAt: input.externalAnchoredAt.trim(),
      verificationState: 'VERIFIED' as CheckpointVerificationState,
    });
  }
}

/** 独立校验任意事件列表（用于 WORM 回读、导入对账与篡改告警）。 */
export function verifyAuditEvents(events: readonly AuditEvent[]): { valid: boolean; brokenAt: number | null; reason: string | null } {
  let prevHash = AUDIT_GENESIS_HASH;
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (event.sequence !== index + 1) return { valid: false, brokenAt: index + 1, reason: `expected sequence ${index + 1} but found ${event.sequence}` };
    if (event.prevEventHash !== prevHash) return { valid: false, brokenAt: event.sequence, reason: 'prevEventHash does not chain to the previous event' };
    const expected = eventHashOf(event);
    if (expected !== event.eventHash) return { valid: false, brokenAt: event.sequence, reason: 'eventHash does not match the event content' };
    prevHash = event.eventHash;
  }
  return { valid: true, brokenAt: null, reason: null };
}

/** Checkpoint 校验：区间、head hash、Merkle root、可选签名。 */
export function verifyAuditCheckpoint(
  checkpoint: AuditCheckpoint,
  events: readonly AuditEvent[],
  options: { publicKeyPem?: string } = {},
): { valid: boolean; reason: string | null } {
  if (!checkpoint || checkpoint.schemaVersion !== AUDIT_CHECKPOINT_SCHEMA_VERSION) {
    return { valid: false, reason: 'unsupported checkpoint schema version' };
  }
  const covered = events.filter((event) => event.sequence >= checkpoint.fromSequence && event.sequence <= checkpoint.toSequence);
  if (covered.length !== checkpoint.toSequence - checkpoint.fromSequence + 1) {
    return { valid: false, reason: 'checkpoint range is not fully covered by the supplied events' };
  }
  if (merkleRootOf(covered.map((event) => event.eventHash)) !== checkpoint.merkleRoot) {
    return { valid: false, reason: 'merkle root does not match the covered events' };
  }
  if (covered[covered.length - 1].eventHash !== checkpoint.headEventHash) {
    return { valid: false, reason: 'head event hash does not match the checkpoint' };
  }
  if (checkpoint.signature) {
    if (!options.publicKeyPem) return { valid: false, reason: 'a public key is required to verify the checkpoint signature' };
    const { signature, ...rest } = checkpoint;
    const candidate = {
      schemaVersion: rest.schemaVersion,
      checkpointId: rest.checkpointId,
      chainId: rest.chainId,
      fromSequence: rest.fromSequence,
      toSequence: rest.toSequence,
      headEventHash: rest.headEventHash,
      merkleRoot: rest.merkleRoot,
      signedAt: rest.signedAt,
      keyId: rest.keyId,
    };
    let signatureValid = false;
    try {
      signatureValid = edVerify(
        null,
        Buffer.from(canonicalJson(candidate), 'utf8'),
        createPublicKey(options.publicKeyPem),
        Buffer.from(String(signature).replace(/^ed25519:/, ''), 'base64'),
      );
    } catch {
      signatureValid = false;
    }
    if (!signatureValid) return { valid: false, reason: 'checkpoint signature is invalid' };
  }
  return { valid: true, reason: null };
}

/**
 * 对外投影：缺外部锚点的 PENDING 显示为 `PENDING_ANCHOR`（S6「缺锚点不 VERIFIED」）。
 * UI／API 必须使用该投影，不得直接把 verificationState 展示为 VERIFIED。
 */
export function auditCheckpointView(checkpoint: AuditCheckpoint): Record<string, unknown> {
  return {
    schemaVersion: checkpoint.schemaVersion,
    checkpointId: checkpoint.checkpointId,
    chainId: checkpoint.chainId,
    fromSequence: checkpoint.fromSequence,
    toSequence: checkpoint.toSequence,
    headEventHash: checkpoint.headEventHash,
    merkleRoot: checkpoint.merkleRoot,
    signedAt: checkpoint.signedAt,
    keyId: checkpoint.keyId,
    hasSignature: Boolean(checkpoint.signature),
    externalAnchorRef: checkpoint.externalAnchorRef || null,
    externalAnchoredAt: checkpoint.externalAnchoredAt || null,
    verificationState: checkpoint.verificationState === 'PENDING' || !checkpoint.externalAnchorRef ? AUDIT_PENDING_ANCHOR : checkpoint.verificationState,
  };
}
