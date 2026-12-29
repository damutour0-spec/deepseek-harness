/**
 * PR-B Phase 1（OQ-04 / OQ-05 / B-02 / B-06）：/pad 工位扫码页 DTO 与类型契约。
 */
import type { DegradedReasonDto, KittingSummaryDto, ReworkSummaryDto, ToolDecisionTrace } from '../readonly-facade.js';

export const PAD_RESULT_SCHEMA_VERSION = 'eaagp.pad-station-result/v1' as const;

export type PadQueryKind =
  | 'kitting_check'
  | 'rework_history'
  | 'work_order_kitting_rework';

export type PadScanSource = 'physical_barcode' | 'signed_qr' | 'manual_input';

export interface PadStationQueryRequest {
  queryKind: PadQueryKind;
  scanSource: PadScanSource;
  signedQrToken?: string;
  workOrderNo?: string;
  productNo?: string;
  batch?: string;
  /** 可选；若提供必须与当前 pad_session.stationId 一致，否则 403 PAD_STATION_MISMATCH */
  stationId?: string;
}

export interface PadStationQueryResponse {
  schemaVersion: typeof PAD_RESULT_SCHEMA_VERSION;
  requestId: string;
  /** 审计强制非空：取自服务端 pad_session.stationId */
  stationId: string;
  executionEngine: 'builtin-readonly-orchestrator' | 'pr-a-dag-runner';
  durationMs: number;
  sources: {
    erp: { adapterMode: 'mock' | 'real' | 'unavailable'; fixture: string | null };
    qms: { adapterMode: 'mock' | 'mysql' | 'unavailable' };
  };
  status: 'OK' | 'PARTIAL_DEGRADED' | 'NOT_FOUND';
  degradedReasons: DegradedReasonDto[];
  kitting: KittingSummaryDto | null;
  rework: ReworkSummaryDto | null;
  auditTrace: {
    requestId: string;
    routeDecisionId: string | null;
    runtimeActor: null;
    toolDecisions: ToolDecisionTrace[];
  };
}

export interface PadSignedQrPayload {
  v: 1;
  kid: string;
  jti: string;
  tenantId: string;
  stationId: string;
  queryKind: PadQueryKind;
  workOrderNo?: string;
  productNo?: string;
  batch?: string;
  iat: number;
  exp: number;
  /** B-06 强制不变量：必须恒为 true */
  oneTime: true;
}

export interface PadQrTrustedPublicKey {
  kid: string;
  publicKeyPem: string;
  status: 'active' | 'verify-only' | 'revoked';
}

export interface PadQrSigningKeyConfig {
  kid: string;
  privateKeyPem: string;
}
