/**
 * T4-MKT S1/S2 与 SEC 审批的真实接线（TC-P1-IMPL-MKT-01）。
 *
 * S1 的 MockSecApprovalClient 明确标注「不是真实审批」；本类用 SEC 进程内 `createApproval`
 * （contract-rework/sec-approval-api-contract.md §5.3：同一 PG/同一事务，禁止 HTTP 自调用）
 * 替换 mock，供 Listing submit 与 MKT 激活链使用。
 *
 * 约束：
 *   - payloadHash 由 SEC 导出的 `approvalPayloadHash` 生成并复算（勘误 E-5）；
 *   - `createApprovalInTx` 由调用方事务复用，审批行与 Listing 写入同事务提交；
 *   - 申请人来自服务端身份上下文（ApprovalCallerContext），不接受请求体自报。
 */
import type { Pool, PoolClient } from 'pg';
import {
  approvalPayloadHash,
  createApproval,
  type ApprovalCallerContext,
} from '../sec-approvals.js';
import type {
  ListingReviewApprovalClient,
  ListingReviewApprovalInput,
  ListingReviewApprovalResult,
  QueryDb,
} from './listing.js';

export class SecListingReviewClient implements ListingReviewApprovalClient {
  /** 与 MockSecApprovalClient 区分：调用方可据此确认这是真实 SEC 路径。 */
  readonly mock = false as const;
  readonly kind = 'market-listing-review' as const;

  constructor(
    private readonly pool: Pool,
    private readonly context: ApprovalCallerContext,
  ) {}

  /** 无外部事务时自建事务（兼容 interface）；Listing submit 主路径走 createApprovalInTx。 */
  async createApproval(input: ListingReviewApprovalInput): Promise<ListingReviewApprovalResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await this.createWithTx(client, input);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async createApprovalInTx(tx: QueryDb, input: ListingReviewApprovalInput): Promise<ListingReviewApprovalResult> {
    return this.createWithTx(tx, input);
  }

  private async createWithTx(
    tx: QueryDb | PoolClient,
    input: ListingReviewApprovalInput,
  ): Promise<ListingReviewApprovalResult> {
    const expected = approvalPayloadHash(input.payload);
    if (input.payloadHash !== undefined && input.payloadHash !== expected) {
      throw {
        status: 400,
        code: 'APPROVAL_PAYLOAD_HASH_MISMATCH',
        message: 'payloadHash does not match the SEC canonical hash',
        details: { expected },
      };
    }
    const result = await createApproval(tx as unknown as Pick<PoolClient, 'query'>, this.context, {
      kind: 'market-listing-review',
      tenantId: input.tenantId,
      subjectType: 'LISTING',
      subjectRef: input.subjectRef,
      payload: input.payload,
      payloadHash: expected,
      policyVersion: input.policyVersion ?? null,
      expiresAt: input.expiresAt ?? null,
      idempotencyKey: input.idempotencyKey ?? `listing-submit:${input.subjectRef}`,
      requester: input.requester,
    });
    return { approvalId: result.approvalId, status: result.status, payloadHash: result.payloadHash };
  }
}
