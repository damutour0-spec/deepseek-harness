// EAAGP-P1E305-OBSERVABILITY / OBS-4：治理会话可观测性只读 DTO。
// 权威契约：docs/contracts/session-observability.md §3（列表）/ §4（详情）/ §5（执行证据）/ §6（缺失语义）。
// 后端实现：governance/src/delivery/session-observability.ts（OBS-3 / HEAD 8f963ce）。
// 约束：缺失字段一律 null + missing[{field,reason}]；本文件只描述后端真实返回形状，不补默认值。
// P11-140/153：node.attestation = { state, expiresAt, valid }（item-153 枚举），旧 DTO 可缺省。
import { describeAttestationHealth, isAttestationNotRecordedMissing } from './attestationHealth';
import type { AttestationHealth } from './attestationHealth';

export type MissingEntry = { field: string; reason: string };

export type SessionListRole = {
  roleId: string;
  roleName: string | null;
  versionLabel: string | null;
};

export type SessionListRelease = {
  releaseId: string;
  contentDigest: string | null;
  status: string | null;
};

export type SessionListNode = {
  resourceId: string;
  nodeId: string | null;
  runtimeInstanceId: string | null;
  /** P11-140/153 列表 node.attestation；旧 DTO 无此字段。 */
  attestation?: AttestationHealth | null;
};

export type SessionListLease = {
  leaseId: string;
  status: string | null;
  expiresAt: string | null;
};

export type SessionListItem = {
  sessionId: string;
  tenantId: string;
  status: string;
  createdAt: string | null;
  updatedAt: string | null;
  role: SessionListRole | null;
  release: SessionListRelease | null;
  node: SessionListNode | null;
  taskCount: number;
  lease: SessionListLease | null;
  missing: MissingEntry[];
};

export type SessionListResponse = {
  items: SessionListItem[];
  nextCursor: string | null;
  /** 后端忽略的不支持过滤参数（契约 §3：忽略并记录，不 500）。 */
  ignoredFilters?: string[];
};

export type SessionRole = {
  roleId: string;
  roleName: string | null;
  rolePackageId: string | null;
  packageDigest: string | null;
  versionLabel: string | null;
};

export type SessionRelease = {
  releaseId: string;
  contentDigest: string | null;
  status: string | null;
  artifactId: string | null;
  artifactDigest: string | null;
  compilerVersion: string | null;
  runtimeVersion: string | null;
};

export type SessionAsset = {
  assetId: string;
  assetVersionId: string;
  version: string | null;
  contentDigest: string | null;
  usageType: string | null;
  evaluationStatus: string | null;
  name?: string | null;
  kind?: string | null;
};

export type SessionAssetDependency = {
  sourceVersionId: string;
  targetVersionId: string;
  relationType: string;
  required: boolean;
};

export type SessionAssets = {
  assets: SessionAsset[];
  dependencies: SessionAssetDependency[];
};

export type SessionManifest = {
  sessionManifestId: string;
  digest: string;
  schemaVersion: string | null;
  status: string | null;
  signingKeyId: string | null;
  issuedAt: string | null;
  manifest: Record<string, unknown>;
};

export type SessionAllowedCapabilities = {
  skills: string[];
  tools: string[];
  contexts: string[];
  dataScopes: string[];
};

export type SessionAuthorizationDecision = {
  decision: string | null;
  reason: string | null;
  policyVersion: string | null;
  decidedAt: string | null;
  decisionId: string | null;
};

export type SessionAuthorization = {
  grantId: string | null;
  grantStatus: string | null;
  orgPositionId: string | null;
  allowedCapabilities: SessionAllowedCapabilities;
  capabilityDigest: string | null;
  environmentConstraints: Record<string, unknown>;
  policyVersion: string | null;
  toolExecutionModes: string[];
  dataFlowPolicy: Record<string, unknown>;
  decision: SessionAuthorizationDecision | null;
  decisionMissingReason: string | null;
};

export type SessionRuntimeInfo = {
  runtimeVersion: string | null;
  observedArtifactId: string | null;
  observedDigest: string | null;
  status: string | null;
  acceptNewTasks: boolean;
  lastHeartbeat: string | null;
};

export type SessionAssignment = {
  assignmentId: string | null;
  state: string | null;
  desiredReleaseId: string | null;
  observedArtifactId: string | null;
  observedDigest: string | null;
  acceptNewTasks: boolean;
  lastHeartbeat: string | null;
};

export type SessionNode = {
  resourceId: string;
  nodeId: string | null;
  runtimeInstanceId: string | null;
  registrationStatus: string | null;
  attestationDigest: string | null;
  /** P11-140/153 详情 node.attestation；旧 DTO/旧环境可能无此字段（展示为「未记录」）。 */
  attestation?: AttestationHealth | null;
  runtime: SessionRuntimeInfo | null;
  assignment: SessionAssignment | null;
};

/**
 * 装载报告条目。`type/ref/version/status` 由 OBS-3 DTO 返回；
 * `localPathNote` 仅是节点本地路径的**证据附注**（契约 §2.1 #3），不得作为数据来源或主字段。
 * `delivery` 为页面示意中的期望列，OBS-3 DTO 当前未返回；页面按缺失显示，不推断。
 */
export type SessionLoadItem = {
  type: string | null;
  ref: string | null;
  version: string | null;
  status: string | null;
  materialized: boolean;
  contentDigest: string | null;
  localPathNote: string | null;
  delivery?: string | null;
};

export type SessionLoadFailure = {
  type: string | null;
  ref: string | null;
  version: string | null;
  status: string | null;
  code: string | null;
  message: string | null;
};

export type SessionSkillLoad = {
  status: string | null;
  errorCode: string | null;
  receivedAt: string | null;
  loaded: SessionLoadItem[];
  degraded: SessionLoadFailure[];
  failures: SessionLoadFailure[];
  missingReason: string | null;
};

export type SessionRuntimeSession = {
  taskRunId: string | null;
  runtimeSessionRef: string | null;
  status: string | null;
  startedAt: string | null;
  endedAt: string | null;
  missingReason: string | null;
};

export type SessionToolCallEvidence = {
  name: string | null;
  argsSummary: string | null;
  resultSummary: string | null;
  success: boolean | null;
};

export type SessionExecutionEvidence = {
  source: string;
  available: boolean;
  /** 仅 available=false 时由后端返回（EXECUTION_EVENTS_NOT_RECORDED）。 */
  reason?: string;
  eventCount: number;
  counts: {
    assistantMessage: number;
    toolCall: number;
    toolResult: number;
    other: number;
  };
  finalOutput: { messageId: string | null; text: string } | null;
  errors: Array<{ type: string; message: string; at: string | null }>;
  toolCalls: SessionToolCallEvidence[];
  truncated: boolean;
};

export type SessionLeaseBinding = {
  leaseId: string;
  leaseGeneration: number;
  status: string | null;
};

export type SessionTask = {
  taskRunId: string;
  status: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  leaseBinding: SessionLeaseBinding | null;
  executionEvidence: SessionExecutionEvidence;
};

export type SessionLifecycleEntry = {
  at: string | null;
  event: string;
  source: string;
};

export type SessionTraceability = {
  taskRunId: string | null;
  sessionId: string;
  releaseManifestId: string | null;
  releaseManifestDigest: string | null;
  sessionManifestId: string | null;
  manifestDigest: string | null;
  releaseId: string | null;
  releaseContentDigest: string | null;
  artifactId: string | null;
  artifactDigest: string | null;
  roleId: string | null;
  rolePackageId: string | null;
  rolePackageDigest: string | null;
  assetVersionIds: string[];
  assetIds: string[];
};

export type SessionDetail = {
  sessionId: string;
  tenantId: string;
  status: string;
  createdAt: string | null;
  updatedAt: string | null;
  role: SessionRole | null;
  release: SessionRelease | null;
  assets: SessionAssets | null;
  manifest: SessionManifest | null;
  authorization: SessionAuthorization | null;
  node: SessionNode | null;
  skillLoad: SessionSkillLoad;
  runtimeSession: SessionRuntimeSession;
  tasks: SessionTask[];
  lifecycle: SessionLifecycleEntry[];
  traceability: SessionTraceability;
  missing: MissingEntry[];
};

/** 缺失 reason 枚举（契约 §6.3 / 后端 OBSERVABILITY_REASONS）。 */
export const MISSING_REASON_LABELS: Record<string, string> = {
  RUNTIME_SESSION_NOT_RECORDED: '无 DSH runtime session 显式关联（历史/未上报）',
  PDP_DECISION_NOT_RECORDED: '无独立 PDP 决策记录，仅有授权快照',
  READY_EVIDENCE_NOT_RECORDED: '无 Ready 证据 / 装载报告',
  MANIFEST_NOT_RECORDED: '无 SessionManifest 行',
  ROLE_BASELINE_NOT_RECORDED: '无法解析 RolePackage → RoleDefinition',
  RELEASE_NOT_RECORDED: '无法解析 Release / Artifact',
  ASSET_DEPENDENCIES_NOT_RECORDED: '无 role_package_assets / Manifest entries',
  NODE_BINDING_NOT_RECORDED: '无 flt_dsh_resource 节点绑定',
  ATTESTATION_NOT_RECORDED: 'attestation 未记录或记录不完整（无 digest / 无 expiry / 不可解析）',
  ASSIGNMENT_NOT_RECORDED: '无匹配 runtime_assignments',
  LEASE_NOT_RECORDED: '无 market_lease 租约',
  TASK_NOT_RECORDED: '无 session 绑定任务',
  EXECUTION_EVENTS_NOT_RECORDED: '无 result.events 执行事件',
  LEGACY_TASK_WITHOUT_SESSION_BINDING: '历史任务无 session_id 绑定（C2-1 前）',
  TIMELINE_PARTIAL: '生命周期时间线缺段',
  NODE_LOCAL_PATH_NOT_SERVED: '节点本地路径仅证据附注，不可访问',
};

export function missingReasonLabel(reason: string | null | undefined): string {
  if (!reason) return '未记录原因';
  return MISSING_REASON_LABELS[reason] ?? '后端未提供该 reason 的说明';
}

/** 状态 → 徽标色（只影响展示，不改变任何状态语义）。 */
export type StatusTone = 'success' | 'warning' | 'danger' | 'neutral';

const SESSION_STATUS_TONES: Record<string, StatusTone> = {
  SESSION_CREATING: 'warning',
  MANIFEST_READY: 'warning',
  LOADING: 'warning',
  // P11：market_session.status=READY 不是 loadReport。绿色 Loaded 只由 deliveryProjection 在有装载报告时给出。
  READY: 'neutral',
  DEGRADED_READY: 'warning',
  LOAD_FAILED: 'danger',
  ACTIVE: 'neutral',
  TERMINATION_REQUESTED: 'warning',
  TERMINATING: 'warning',
  TERMINATED: 'neutral',
  OFFLINE_HALTED: 'danger',
  UNKNOWN: 'warning',
  DRIFT: 'danger',
};

const TASK_STATUS_TONES: Record<string, StatusTone> = {
  PENDING: 'warning',
  ASSIGNED: 'warning',
  RUNNING: 'warning',
  AWAITING_REVIEW: 'warning',
  COMPLETED: 'success',
  FAILED: 'danger',
  TERMINATED: 'danger',
  CANCELLED: 'neutral',
};

const LOAD_STATUS_TONES: Record<string, StatusTone> = {
  READY: 'success',
  DEGRADED_READY: 'warning',
  LOAD_FAILED: 'danger',
  LOADED: 'success',
  FAILED: 'danger',
  DEGRADED: 'warning',
  SKIPPED: 'neutral',
  UNKNOWN: 'warning',
  DRIFT: 'danger',
};

export type StatusDomain = 'session' | 'task' | 'load' | 'generic';

export function statusTone(value: string | null | undefined, domain: StatusDomain = 'generic'): StatusTone {
  const key = (value ?? '').trim().toUpperCase();
  if (!key) return 'neutral';
  if (domain === 'session') return SESSION_STATUS_TONES[key] ?? 'neutral';
  if (domain === 'task') return TASK_STATUS_TONES[key] ?? 'neutral';
  if (domain === 'load') return LOAD_STATUS_TONES[key] ?? 'neutral';
  if (key === 'LOADED' || key === 'SUCCESS' || key === 'PASSED' || key === 'ACTIVE' || key === 'REGISTERED') return 'success';
  if (key === 'FAILED' || key === 'FAILURE' || key === 'ERROR' || key === 'DENIED') return 'danger';
  if (key === 'PENDING' || key === 'DEGRADED') return 'warning';
  return 'neutral';
}

/**
 * P11 交付投影（草案 §3.5）：Assigned ≠ Loaded。
 * Loaded/Ready 只由装载报告支撑。装载报告是详情 `skillLoad`，
 * 对应现网 `evidence.loaded` / `evidence.degraded` / `evidence.failures`，
 * 并兼容历史 `evidence.loadReport`（后端已折进 skillLoad，页面不再读第二套字段）。
 * 列表 DTO 没有 skillLoad：调用时传 null，不得把 session.status=READY 画成绿色。
 */
export type DeliveryProjectionKind =
  | 'assigned'
  | 'loaded'
  | 'degraded'
  | 'load_failed'
  | 'unknown'
  | 'drift'
  | 'unrecorded';

export type DeliveryProjection = {
  kind: DeliveryProjectionKind;
  label: string;
  tone: StatusTone;
  supportedByLoadReport: boolean;
  note: string;
};

export type ResourceGap = { code: string; message: string };

const ASSIGNED_SESSION_STATUSES = new Set(['SESSION_CREATING', 'MANIFEST_READY', 'LOADING']);

function upperStatus(value: string | null | undefined): string {
  return (value ?? '').trim().toUpperCase();
}

/** 有 loaded / degraded / failures 条目才算有装载报告。空数组 + READY 状态不是报告。 */
export function hasLoadReport(skillLoad: Pick<SessionSkillLoad, 'loaded' | 'degraded' | 'failures'> | null | undefined): boolean {
  if (!skillLoad) return false;
  return skillLoad.loaded.length + skillLoad.degraded.length + skillLoad.failures.length > 0;
}

export function failureReasonText(item: Pick<SessionLoadFailure, 'code' | 'message'>): string {
  const code = item.code?.trim() ?? '';
  const message = item.message?.trim() ?? '';
  if (!code && !message) return '未记录';
  return `${code || '未记录'} · ${message || '未记录'}`;
}

function projection(
  kind: DeliveryProjectionKind,
  label: string,
  tone: StatusTone,
  supportedByLoadReport: boolean,
  note: string,
): DeliveryProjection {
  return { kind, label, tone, supportedByLoadReport, note };
}

export function deliveryProjection(input: {
  sessionStatus?: string | null;
  skillLoad?: SessionSkillLoad | null;
  hasManifest?: boolean;
  hasAssignment?: boolean;
}): DeliveryProjection {
  const sessionStatus = upperStatus(input.sessionStatus);
  const skillLoad = input.skillLoad ?? null;
  const reportStatus = upperStatus(skillLoad?.status);
  const supported = hasLoadReport(skillLoad);
  const loadedCount = skillLoad?.loaded.length ?? 0;
  const degradedCount = skillLoad?.degraded.length ?? 0;
  const failureCount = skillLoad?.failures.length ?? 0;
  const recordedSources = [
    input.hasAssignment ? 'Assignment' : null,
    input.hasManifest ? 'SessionManifest' : null,
  ].filter((item): item is string => Boolean(item));

  if (supported) {
    if (reportStatus === 'DRIFT') {
      return projection('drift', '漂移 DRIFT', 'danger', true, '装载报告状态为 DRIFT。这不是 Loaded，也不显示绿色 Ready。');
    }
    if (reportStatus === 'UNKNOWN') {
      return projection('unknown', '未知 UNKNOWN', 'warning', true, '装载报告状态为 UNKNOWN。这不是 Loaded，也不显示绿色 Ready。');
    }
    if (reportStatus === 'LOAD_FAILED' || reportStatus === 'FAILED') {
      return projection('load_failed', '加载失败 LOAD_FAILED', 'danger', true, '装载报告为 LOAD_FAILED。失败原因见下方 code 与 message，不冒充 Ready。');
    }
    if (reportStatus === 'DEGRADED_READY' || reportStatus === 'DEGRADED' || (degradedCount > 0 && failureCount === 0 && reportStatus !== 'READY' && reportStatus !== 'LOADED')) {
      return projection('degraded', '降级就绪 DEGRADED_READY', 'warning', true, '降级：DEGRADED_READY 由装载报告的 degraded 条目支撑，不是完整 Ready。');
    }
    if (failureCount > 0 && loadedCount === 0) {
      return projection('load_failed', '加载失败 LOAD_FAILED', 'danger', true, '装载报告含 failures 且没有 loaded 条目。不冒充 Ready。');
    }
    if (loadedCount > 0 && failureCount === 0 && degradedCount === 0) {
      return projection('loaded', 'Loaded / Ready', 'success', true, 'Loaded 来自 loadReport（evidence.loaded，兼容历史 evidence.loadReport）。Assignment 与 Manifest 不能单独支撑这个状态。');
    }
    if (failureCount > 0) {
      return projection('load_failed', '加载失败 LOAD_FAILED', 'danger', true, '装载报告含 failures。不把同时存在的 loaded 条目显示成绿色 Ready。');
    }
    if (degradedCount > 0) {
      return projection('degraded', '降级就绪 DEGRADED_READY', 'warning', true, '降级：装载报告含 degraded 条目，不是完整 Ready。');
    }
    return projection('unrecorded', '未记录', 'neutral', false, '装载报告没有可判定的 loaded 结果。不推断 Ready。');
  }

  const claimed = reportStatus || sessionStatus;
  if (claimed === 'DRIFT' || sessionStatus === 'DRIFT') {
    return projection('drift', '漂移 DRIFT', 'danger', false, '状态为 DRIFT，且没有 loadReport。不显示绿色 Ready。');
  }
  if (claimed === 'UNKNOWN' || sessionStatus === 'UNKNOWN') {
    return projection('unknown', '未知 UNKNOWN', 'warning', false, '状态为 UNKNOWN，且没有 loadReport。不显示绿色 Ready。');
  }
  if (claimed === 'LOAD_FAILED' || sessionStatus === 'LOAD_FAILED') {
    return projection('load_failed', '加载失败 LOAD_FAILED', 'danger', false, '状态为 LOAD_FAILED，且没有 loadReport。不把失败显示成 Ready。');
  }
  if (claimed === 'OFFLINE_HALTED' || sessionStatus === 'OFFLINE_HALTED') {
    return projection('load_failed', '离线中止 OFFLINE_HALTED', 'danger', false, '会话离线中止。没有 loadReport，不显示绿色 Ready。');
  }
  if (ASSIGNED_SESSION_STATUSES.has(sessionStatus)) {
    return projection('assigned', '待装载', 'warning', false, `${sessionStatus} 是 Assigned / 待装载，不是 Loaded。`);
  }
  if (claimed === 'DEGRADED_READY' || claimed === 'DEGRADED') {
    return projection('unrecorded', '未记录', 'warning', false, '状态为 DEGRADED_READY（降级），但没有 loadReport。不显示绿色 Ready，也不把降级写成已装载。');
  }
  if (sessionStatus === 'READY' || sessionStatus === 'ACTIVE' || recordedSources.length > 0) {
    const sourceNote = recordedSources.length ? `目前只有 ${recordedSources.join(' / ')}。` : `会话状态为 ${sessionStatus || '空'}。`;
    return projection('unrecorded', '未记录', 'neutral', false, `${sourceNote}没有 loadReport（evidence.loaded）。未记录，不显示绿色 Ready。`);
  }
  if (sessionStatus) {
    return projection('unrecorded', '未记录', 'neutral', false, `会话状态为 ${sessionStatus}，没有 loadReport。不显示绿色 Ready。`);
  }
  return projection('unrecorded', '未记录', 'neutral', false, '没有会话装载报告。不推断 Ready。');
}

/** 无可用资源/节点的只读原因。不推断 attestation 有效，也不发起重装。 */
export function resourceAvailabilityGaps(node: SessionNode | null | undefined, missing: MissingEntry[] = []): ResourceGap[] {
  if (!node) {
    const reason = missing.find((entry) => entry.field === 'node')?.reason ?? 'NODE_BINDING_NOT_RECORDED';
    return [{ code: reason, message: '无可用节点：资源绑定未记录。' }];
  }
  const gaps: ResourceGap[] = [];
  if (!node.resourceId.trim()) {
    gaps.push({ code: 'RESOURCE_ID_MISSING', message: '无可用资源：resourceId 缺失。' });
  }
  if (!node.nodeId?.trim()) {
    gaps.push({ code: 'NODE_ID_MISSING', message: '无可用节点：nodeId 缺失。' });
  }
  const registration = upperStatus(node.registrationStatus);
  if (!registration) {
    gaps.push({ code: 'REGISTRATION_NOT_RECORDED', message: '节点注册状态未记录，不能当成已注册。' });
  } else if (registration !== 'REGISTERED') {
    gaps.push({ code: 'NODE_NOT_REGISTERED', message: `节点未注册或不可用：registrationStatus=${node.registrationStatus}。` });
  }
  if (!node.attestationDigest?.trim()) {
    gaps.push({ code: 'ATTESTATION_NOT_RECORDED', message: 'attestation 未记录：attestationDigest 缺失，不能证明节点证明仍有效。' });
  }
  // P11-140/153：健康判定只读服务端 node.attestation（state/valid），不从 digest/expiresAt 推断。
  const health = describeAttestationHealth(node.attestation, {
    forceUnrecorded: isAttestationNotRecordedMissing(missing),
  });
  if (!health.recorded) {
    if (!gaps.some((gap) => gap.code === 'ATTESTATION_NOT_RECORDED')) {
      gaps.push({ code: 'ATTESTATION_NOT_RECORDED', message: 'attestation 未记录：服务端未返回有效记录或 state=null，不能证明节点证明仍有效。' });
    }
  } else if (health.rawState === 'EXPIRED') {
    gaps.push({ code: 'ATTESTATION_EXPIRED', message: 'attestation 已过期（服务端 state=EXPIRED，valid=false）；不显示有效。' });
  } else if (health.rawState === 'REVOKED') {
    gaps.push({ code: 'ATTESTATION_REVOKED', message: 'attestation 已吊销/安全失效（服务端 state=REVOKED，valid=false）。' });
  } else if (health.rawState === 'UNKNOWN') {
    gaps.push({ code: 'ATTESTATION_UNKNOWN', message: 'attestation 未知（服务端 state=UNKNOWN，valid=false）；不显示有效。' });
  }
  return gaps;
}
