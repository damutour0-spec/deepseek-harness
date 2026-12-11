// EAAGP-P1E305-OBSERVABILITY / OBS-4：治理会话可观测性只读 DTO。
// 权威契约：docs/contracts/session-observability.md §3（列表）/ §4（详情）/ §5（执行证据）/ §6（缺失语义）。
// 后端实现：governance/src/delivery/session-observability.ts（OBS-3 / HEAD 8f963ce）。
// 约束：缺失字段一律 null + missing[{field,reason}]；本文件只描述后端真实返回形状，不补默认值。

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
  READY: 'success',
  DEGRADED_READY: 'warning',
  LOAD_FAILED: 'danger',
  ACTIVE: 'success',
  TERMINATION_REQUESTED: 'warning',
  TERMINATING: 'warning',
  TERMINATED: 'neutral',
  OFFLINE_HALTED: 'danger',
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
