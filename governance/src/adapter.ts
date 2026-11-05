// Runtime ExecutionAdapter 最小契约（v3.1 §4.4）+ Node Agent 类型
// 中心 PackageCompiler 与节点 ExecutionAdapter 共享此契约；不混为同一部署组件。

export interface RuntimeCapabilities {
  executable: boolean;
  observable: boolean;
  governable: boolean;
  offlineGovernable: boolean;
}

export interface ObservedRuntimeState {
  runtimeType: string;
  runtimeVersion: string;
  artifactId: string | null;
  contentDigest: string | null;
  status: string; // ready/drift/deploying/degraded/stale/offline/paused/deregistered
  acceptNewTasks: boolean;
  lastError: string | null;
}

export interface NormalizedRunEvent {
  eventId: string;
  eventType: string; // task.tool.completed 等
  schemaVersion: string;
  tenantId: string;
  nodeId: string;
  runtimeInstanceId: string;
  taskRunId: string | null;
  sessionId: string | null;
  packageReleaseId: string | null;
  assetSnapshotId: string | null;
  buildDigest: string | null;
  policyDecision: unknown;
  approvalId: string | null;
  durationMs: number | null;
  usage: Record<string, unknown>;
  resultRef: string | null;
  rawEventType: string; // 保留 DSH 原生事件类型
  adapterVersion: string;
  occurredAt: string;
  traceId: string | null;
}

export interface ExecutionAdapter {
  getCapabilities(): RuntimeCapabilities;
  validateArtifact(artifact: unknown): Promise<{ ok: boolean; reason?: string }>;
  deploy(artifact: unknown, target: string): Promise<void>;
  activate(artifact: unknown, target: string): Promise<void>;
  rollback(target: string, previousArtifact: unknown): Promise<void>;
  reconcile(target: string): Promise<ObservedRuntimeState>;
  startTask(taskRunId: string, input?: unknown): Promise<void>;
  pauseTask(taskRunId: string, checkpointRef?: string): Promise<void>;
  resumeTask(taskRunId: string, checkpointRef: string): Promise<void>;
  cancelTask(taskRunId: string): Promise<void>;
  getCheckpoint(taskRunId: string): Promise<unknown>;
  restoreCheckpoint(taskRunId: string, checkpoint: unknown): Promise<void>;
  normalizeEvent(nativeEvent: unknown): NormalizedRunEvent;
}
