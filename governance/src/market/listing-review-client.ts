/**
 * MOCK SEC approval and revoke adapter for T4-MKT S1.
 *
 * THIS IS NOT A REAL APPROVAL. It does not write the SEC approvals table,
 * does not consult the action registry, and must not be treated as a
 * production decision. The method shape follows
 * architect/contract-rework/sec-approval-api-contract.md §5
 * (createApproval ~ POST /api/v1/approvals) and the withdraw/revoke
 * interface from the same contract.
 *
 * Review kind: market-listing-review (M-05 / D3).
 * Actions mkt.listing.create/update/submit/unlist and mkt.catalog.read
 * are pending SEC freeze (action-registry v2 status=proposed).
 * Do not treat mkt.listing.read as a registered permission.
 * Do not implement mkt.install.* write paths or G-09 / mkt.task.start.
 *
 * SoD (D3): the publisher (requester) cannot be the reviewer of the
 * same item. The mock enforces this on decide() and records every call
 * so tests can assert call count and payloadHash.
 */
import { randomUUID } from 'node:crypto';
import { digestContent } from '../compiler.js';

export const MOCK_SEC_REVIEW_KIND = 'market-listing-review' as const;
export const LISTING_REVIEW_SCHEMA = 'eaagp.listing-review-proposal/v1';

const HASH_EXCLUDED = new Set(['payloadHash', 'signature', 'submittedAt', 'requestId']);

export type ListingReviewFailure = {
  status: number;
  code: string;
  message: string;
  details?: unknown;
};

export function isListingReviewFailure(value: unknown): value is ListingReviewFailure {
  return Boolean(value && typeof value === 'object' && 'code' in (value as object) && 'status' in (value as object));
}

function fail(status: number, code: string, message: string, details?: unknown): ListingReviewFailure {
  return { status, code, message, details };
}

/** Canonical digest used as payloadHash; excludes hash-excluded fields per the contract. */
export function listingReviewPayloadHash(payload: Record<string, unknown>): string {
  const filtered: Record<string, unknown> = {};
  for (const key of Object.keys(payload)) {
    if (!HASH_EXCLUDED.has(key)) filtered[key] = payload[key];
  }
  return digestContent(filtered);
}

export type MockCreateApprovalInput = {
  kind: typeof MOCK_SEC_REVIEW_KIND;
  tenantId: string;
  subjectType: string;
  subjectRef: string;
  payload: Record<string, unknown>;
  payloadHash?: string;
  policyVersion?: string;
  expiresAt?: string;
  idempotencyKey?: string;
  requester: { principalId: string };
};

export type MockCreateApprovalResult = {
  approvalId: string;
  kind: typeof MOCK_SEC_REVIEW_KIND;
  status: 'PENDING';
  activationState: 'N/A';
  payloadHash: string;
  payloadHashExpected: string;
  expiresAt: string;
  createdAt: string;
  mock: true;
};

export type MockApprovalRecord = MockCreateApprovalResult & {
  tenantId: string;
  subjectType: string;
  subjectRef: string;
  payload: Record<string, unknown>;
  requester: { principalId: string };
  withdrawn: boolean;
};

export type MockClientCall = {
  type: 'create' | 'revoke' | 'decide';
  at: string;
  input: unknown;
  result?: unknown;
  error?: { code: string };
};

export class MockSecApprovalClient {
  /** Marker so callers cannot mistake this for a live SEC client. */
  readonly mock = true as const;
  readonly kind = MOCK_SEC_REVIEW_KIND;
  readonly calls: MockClientCall[] = [];
  private readonly approvals = new Map<string, MockApprovalRecord>();

  reset(): void {
    this.calls.length = 0;
    this.approvals.clear();
  }

  get callCount(): number {
    return this.calls.length;
  }

  get createCallCount(): number {
    return this.calls.filter((call) => call.type === 'create').length;
  }

  getApproval(approvalId: string): MockApprovalRecord | undefined {
    return this.approvals.get(approvalId);
  }

  /**
   * Mock of SEC createApproval (contract §5). Always returns PENDING.
   * Recomputes payloadHash and rejects a mismatch. Does not persist to SEC.
   */
  async createApproval(input: MockCreateApprovalInput): Promise<MockCreateApprovalResult> {
    try {
      if (input.kind !== MOCK_SEC_REVIEW_KIND) {
        throw fail(400, 'APPROVAL_KIND_UNKNOWN', `mock only accepts ${MOCK_SEC_REVIEW_KIND}`);
      }
      if (!input.requester?.principalId) {
        throw fail(400, 'APPROVAL_SUBJECT_INVALID', 'requester.principalId is required');
      }
      if (!input.subjectRef || !input.tenantId || !input.payload) {
        throw fail(400, 'APPROVAL_SUBJECT_INVALID', 'tenantId, subjectRef and payload are required');
      }
      const expected = listingReviewPayloadHash(input.payload);
      if (input.payloadHash && input.payloadHash !== expected) {
        throw fail(400, 'APPROVAL_PAYLOAD_HASH_MISMATCH', 'payloadHash does not match canonical digest', {
          expected,
          received: input.payloadHash,
        });
      }
      const now = new Date();
      const expiresAt = input.expiresAt ?? new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
      const result: MockCreateApprovalResult = {
        approvalId: `apr.mock.${randomUUID()}`,
        kind: MOCK_SEC_REVIEW_KIND,
        status: 'PENDING',
        activationState: 'N/A',
        payloadHash: expected,
        payloadHashExpected: expected,
        expiresAt,
        createdAt: now.toISOString(),
        mock: true,
      };
      const record: MockApprovalRecord = {
        ...result,
        tenantId: input.tenantId,
        subjectType: input.subjectType,
        subjectRef: input.subjectRef,
        payload: input.payload,
        requester: { principalId: input.requester.principalId },
        withdrawn: false,
      };
      this.approvals.set(result.approvalId, record);
      this.calls.push({ type: 'create', at: now.toISOString(), input, result });
      return result;
    } catch (error) {
      if (isListingReviewFailure(error)) {
        this.calls.push({ type: 'create', at: new Date().toISOString(), input, error: { code: error.code } });
      }
      throw error;
    }
  }

  /**
   * Mock of SEC withdraw/revoke. Records the request only; not a real SEC withdraw.
   */
  async revokeApproval(input: { approvalId: string; requestedBy: string }): Promise<{
    approvalId: string;
    status: 'WITHDRAWN';
    mock: true;
  }> {
    const record = this.approvals.get(input.approvalId);
    if (!record) {
      const error = fail(404, 'APPROVAL_NOT_FOUND', 'mock approval not found');
      this.calls.push({ type: 'revoke', at: new Date().toISOString(), input, error: { code: error.code } });
      throw error;
    }
    record.withdrawn = true;
    record.status = 'PENDING';
    const result = { approvalId: record.approvalId, status: 'WITHDRAWN' as const, mock: true as const };
    this.calls.push({ type: 'revoke', at: new Date().toISOString(), input, result });
    return result;
  }

  /**
   * Mock decide. Enforces SoD (publisher cannot review the same item).
   * Even when SoD passes, this does not apply a real SEC decision —
   * the recorded approval stays PENDING.
   */
  async decide(input: {
    approvalId: string;
    reviewerId: string;
    decision: 'APPROVE' | 'REJECT';
    reason?: string;
  }): Promise<{
    approvalId: string;
    status: 'PENDING';
    sodPassed: true;
    mock: true;
    note: string;
  }> {
    const record = this.approvals.get(input.approvalId);
    if (!record) {
      const error = fail(404, 'APPROVAL_NOT_FOUND', 'mock approval not found');
      this.calls.push({ type: 'decide', at: new Date().toISOString(), input, error: { code: error.code } });
      throw error;
    }
    if (input.reviewerId === record.requester.principalId) {
      const error = fail(403, 'SOD_VIOLATION', 'publisher cannot be the reviewer of the same listing (SoD, D3)');
      this.calls.push({ type: 'decide', at: new Date().toISOString(), input, error: { code: error.code } });
      throw error;
    }
    const result = {
      approvalId: record.approvalId,
      status: 'PENDING' as const,
      sodPassed: true as const,
      mock: true as const,
      note: 'MOCK: decision is recorded but is not a real SEC approval; status stays PENDING',
    };
    this.calls.push({ type: 'decide', at: new Date().toISOString(), input, result });
    return result;
  }
}
