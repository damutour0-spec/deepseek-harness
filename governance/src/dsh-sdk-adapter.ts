// DSH SDK ExecutionAdapter：与正式 node-agent 共用真实 artifact / preset 激活语义。
// deploy 下载并校验完整摘要；activate 物化 Cordis patch、重启 SDK 并验证 PEP 证据后才切换指针。
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync, writeFileSync, readFileSync, existsSync, renameSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertArtifactOntologyProjection, buildArtifactContentDigestPayload, digestContent } from './compiler.js';
import type { ExecutionAdapter, RuntimeCapabilities, ObservedRuntimeState, NormalizedRunEvent } from './adapter.js';

interface ArtifactRecord { id: string; digest: string; presetId: string }

export const policyEventFromStderr = (line: string) => {
  const prefix = 'MFG_POLICY_EVENT ';
  if (!line.startsWith(prefix)) return null;
  try {
    const event = JSON.parse(line.slice(prefix.length));
    if (typeof event.sessionId !== 'string' || typeof event.type !== 'string') return null;
    return { sessionId: event.sessionId, event: { type: event.type, data: event.data } };
  } catch { return null; }
};

class JsonRpcStdio {
  private child: ChildProcessWithoutNullStreams;
  private id = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private events = new Map<string, any[]>();
  private stderr = '';
  private stderrBuffer = '';

  constructor(cmd: string, args: string[]) {
    const windowsCommand = process.platform === 'win32' && /\.(cmd|bat)$/i.test(cmd);
    this.child = spawn(windowsCommand ? `"${cmd}"` : cmd, args, {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: windowsCommand,
      env: { ...process.env, DSH_TELEMETRY_MODE: 'DISABLED' },
    });
    this.child.stderr.on('data', (d) => {
      const text = d.toString();
      this.stderr = (this.stderr + text).slice(-4000);
      process.stderr.write(d);
      const lines = (this.stderrBuffer + text).split(/\r?\n/);
      this.stderrBuffer = lines.pop() ?? '';
      for (const line of lines) {
        const event = policyEventFromStderr(line);
        if (!event) continue;
        if (!this.events.has(event.sessionId)) this.events.set(event.sessionId, []);
        this.events.get(event.sessionId)!.push(event);
      }
    });
    const rejectPending = (error: Error) => {
      for (const pending of this.pending.values()) pending.reject(error);
      this.pending.clear();
    };
    this.child.on('error', rejectPending);
    this.child.on('exit', (code) => {
      const detail = this.stderr.trim();
      rejectPending(new Error(`DSH exited before replying (code ${code})${detail ? `: ${detail}` : ''}`));
    });
    const rl = createInterface({ input: this.child.stdout });
    rl.on('line', (line) => {
      let msg: any;
      try { msg = JSON.parse(line); } catch { return; }
      if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
        const pending = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) pending.reject(new Error(msg.error.message ?? JSON.stringify(msg.error)));
        else pending.resolve(msg.result);
      } else if (msg.method === 'session.event' && typeof msg.params?.sessionId === 'string') {
        if (!this.events.has(msg.params.sessionId)) this.events.set(msg.params.sessionId, []);
        this.events.get(msg.params.sessionId)!.push(msg.params);
      }
    });
  }

  request(method: string, params: unknown = {}): Promise<any> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  beginEvents(sessionId: string) { this.events.set(sessionId, []); }
  takeEvents(sessionId: string) {
    const events = this.events.get(sessionId) ?? [];
    this.events.delete(sessionId);
    return events;
  }
  discardEvents(sessionId: string) { this.events.delete(sessionId); }
  async close() {
    try { await this.request('shutdown'); } catch {}
    this.child.kill();
    this.events.clear();
  }
}

export interface DshSdkConfig {
  dshCli?: string;
  provider?: string;
  model?: string;
  cwd?: string;
  runtimeVersion?: string;
  controlPlane?: string;
  artifactRoot?: string;
  bundleRoot?: string;
  activationTimeoutMs?: number;
}
export interface DshSdkAdapter extends ExecutionAdapter { close(): Promise<void> }

// P1-BA-KD：按工件自身 contentDigestSchema 选择 v1/v2 payload；历史工件读取不重算。
export const artifactPayload = (full: any) => buildArtifactContentDigestPayload(full);

// 此适配器仅为本地 Checkpoint / resume 保留会话持久化，不处理敏感上下文。
// 额外 Provider 会话日志、插件清单及遥测出口在签名 Artifact 之后强制关闭。
const dshSecurityPatch = () => [
  { id: 'session-log-deepseek', name: '@deepseek-ai/dsh-session-log-deepseek', disabled: true },
  { id: 'plugin-package-inventory-deepseek', name: '@deepseek-ai/dsh-plugin-package-inventory-deepseek', disabled: true },
  { id: 'session-telemetry-otel', name: '@deepseek-ai/dsh-session-telemetry-otel', config: { mode: 'DISABLED' } },
];

// JSON 是合法 YAML；本地 @mfg 插件必须转为 file URL，与正式节点保持一致。
export const runtimePatch = (payload: any, bundleRoot: string) => {
  const localize = (value: any): any => {
    if (Array.isArray(value)) return value.map(localize);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => {
      if (key === 'name' && typeof item === 'string' && item.startsWith('@mfg/')) {
        const entry = join(bundleRoot, item.slice('@mfg/'.length), 'index.js');
        if (!existsSync(entry)) throw new Error(`local DSH plugin not found: ${item} → ${entry}`);
        return [key, pathToFileURL(entry).href];
      }
      return [key, localize(item)];
    }));
  };
  return [{ insert: [...localize(payload.patch), ...dshSecurityPatch()] }];
};

const writeJsonAtomic = (file: string, value: unknown) => {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value));
  renameSync(tmp, file);
};
const wait = (ms: number) => new Promise((resolveWait) => setTimeout(resolveWait, ms));

export function createDshSdkAdapter(config: DshSdkConfig = {}): DshSdkAdapter {
  const dshCli = config.dshCli ?? 'dsh';
  const provider = config.provider ?? 'deepseek-official';
  const model = config.model ?? 'deepseek-chat';
  const cwd = config.cwd ?? process.cwd();
  const runtimeVersion = config.runtimeVersion ?? '0.2.1-rc.3';
  const controlPlane = config.controlPlane ?? 'http://localhost:3000';
  const artifactRoot = config.artifactRoot ?? join(process.cwd(), 'artifacts');
  const bundleRoot = config.bundleRoot ?? resolve(process.cwd(), '../bundles');
  const activationTimeoutMs = config.activationTimeoutMs ?? 10000;
  let rpc: JsonRpcStdio | null = null;
  let activeArtifact: ArtifactRecord | null = null;
  let previousArtifact: ArtifactRecord | null = null;
  let runtimeArtifact: ArtifactRecord | null = null;
  let runtimeEvidence: { artifactId: string; digest: string; presetId: string } | null = null;

  const activeFile = (target: string) => join(artifactRoot, target, 'active.json');
  const previousFile = (target: string) => join(artifactRoot, target, 'previous.json');
  const readRecord = (file: string): ArtifactRecord | null => {
    if (!existsSync(file)) return null;
    try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
  };

  async function ensure(): Promise<JsonRpcStdio> {
    if (rpc) return rpc;
    const args = ['--profile', 'sdk'];
    if (runtimeArtifact) {
      let patch = join(artifactRoot, currentTarget, runtimeArtifact.id, 'cordis.patch.yml');
      if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(dshCli)) patch = `"${patch}"`;
      args.push('--patch', patch);
    }
    const client = new JsonRpcStdio(dshCli, args);
    try {
      await client.request('initialize', { cwd, provider, model });
      if (runtimeArtifact) {
        const sessionId = `activation.${runtimeArtifact.id}.${process.pid}.${Date.now()}`;
        client.beginEvents(sessionId);
        await client.request('session/working-directory/get', { sessionId });
        const events: any[] = [];
        const deadline = Date.now() + activationTimeoutMs;
        let activated: any;
        while (!activated) {
          events.push(...client.takeEvents(sessionId));
          activated = events.find((item) => item.event?.type === 'plugin:mfg/permission-pep/activated'
            && item.event?.data?.presetId === runtimeArtifact!.presetId);
          if (activated) break;
          if (Date.now() >= deadline) throw new Error(`DSH preset activation evidence missing: ${runtimeArtifact.presetId}`);
          await wait(50);
        }
        client.discardEvents(sessionId);
        runtimeEvidence = { artifactId: runtimeArtifact.id, digest: runtimeArtifact.digest, presetId: runtimeArtifact.presetId };
      }
      rpc = client;
      return client;
    } catch (error) {
      await client.close();
      runtimeEvidence = null;
      throw error;
    }
  }

  let currentTarget = '';
  async function startRuntime(target: string, artifact: ArtifactRecord) {
    const previousRuntime = runtimeArtifact;
    await rpc?.close();
    rpc = null;
    currentTarget = target;
    runtimeArtifact = artifact;
    runtimeEvidence = null;
    try { await ensure(); } catch (error) {
      runtimeArtifact = previousRuntime;
      if (previousRuntime) {
        try { await ensure(); } catch { /* preserve the activation failure */ }
      }
      throw error;
    }
  }

  async function deploy(artifact: any, target: string): Promise<ArtifactRecord> {
    const id = artifact.id ?? artifact.content_digest ?? artifact.contentDigest;
    const res = await fetch(`${controlPlane}/api/v1/build-artifacts/${id}`);
    if (!res.ok) throw new Error(`download artifact ${id} failed: ${res.status}`);
    const full = await res.json();
    const payload = artifactPayload(full);
    const digest = digestContent(payload);
    const expected = artifact.content_digest ?? artifact.contentDigest;
    if (!full.content_digest || digest !== full.content_digest) throw new Error(`digest mismatch: expected ${full.content_digest ?? 'missing'}, got ${digest}`);
    if (expected && digest !== expected) throw new Error(`release/artifact digest mismatch: ${expected} vs ${digest}`);
    // ADR-0024：Ontology 投影必须由 v3 摘要保护，并与已签 patch 的唯一 Provider 行一致；
    // 历史 v1/v2 工件携带非空投影一律 fail-closed，不进入本地物化。
    assertArtifactOntologyProjection(full);
    const presetId = payload.patch.find((row: any) => row.name === '@deepseek-ai/dsh-agent-preset-registry')?.config?.default;
    if (typeof presetId !== 'string' || !presetId) throw new Error('artifact has no default agent preset registry entry');
    const dir = join(artifactRoot, target, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ ...payload, contentDigest: digest }));
    writeFileSync(join(dir, 'cordis.patch.yml'), JSON.stringify(runtimePatch(payload, bundleRoot), null, 2));
    return { id, digest, presetId };
  }

  return {
    getCapabilities(): RuntimeCapabilities {
      return { executable: true, observable: true, governable: true, offlineGovernable: false };
    },
    async validateArtifact(artifact: any) {
      if (!artifact?.id || !(artifact?.content_digest ?? artifact?.contentDigest)) {
        return { ok: false, reason: 'missing id/contentDigest' };
      }
      return { ok: true };
    },
    async deploy(artifact: any, target: string) {
      currentTarget = target;
      await deploy(artifact, target);
    },
    async activate(artifact: any, target: string) {
      const current = activeArtifact ?? readRecord(activeFile(target));
      const next = await deploy(artifact, target);
      await startRuntime(target, next);
      previousArtifact = current;
      activeArtifact = next;
      if (previousArtifact) writeJsonAtomic(previousFile(target), previousArtifact);
      writeJsonAtomic(activeFile(target), next);
    },
    async rollback(target: string, previousArtifactArg: unknown) {
      const candidate = (previousArtifactArg ?? previousArtifact ?? readRecord(previousFile(target))) as any;
      if (!candidate) throw new Error('no previous artifact to rollback');
      const previous = typeof candidate.presetId === 'string'
        ? candidate as ArtifactRecord
        : await deploy(candidate, target);
      const current = activeArtifact ?? readRecord(activeFile(target));
      await startRuntime(target, previous);
      activeArtifact = previous;
      previousArtifact = current;
      writeJsonAtomic(activeFile(target), previous);
      if (current) writeJsonAtomic(previousFile(target), current);
    },
    async reconcile(target: string): Promise<ObservedRuntimeState> {
      currentTarget = target;
      activeArtifact = readRecord(activeFile(target));
      previousArtifact = readRecord(previousFile(target));
      if (activeArtifact && runtimeEvidence?.digest !== activeArtifact.digest) {
        try { await startRuntime(target, activeArtifact); } catch (error: any) {
          return {
            runtimeType: 'dsh', runtimeVersion, artifactId: activeArtifact.id,
            contentDigest: activeArtifact.digest, status: 'drift', acceptNewTasks: false,
            lastError: error?.message ?? String(error),
          };
        }
      }
      const ready = !!activeArtifact && runtimeEvidence?.digest === activeArtifact.digest;
      return {
        runtimeType: 'dsh', runtimeVersion,
        artifactId: activeArtifact?.id ?? null,
        contentDigest: activeArtifact?.digest ?? null,
        status: ready ? 'ready' : 'drift',
        acceptNewTasks: ready,
        lastError: ready ? null : 'no verified active runtime artifact',
      };
    },
    async startTask(taskRunId: string, input?: unknown) {
      if (!runtimeArtifact) throw new Error('no active runtime artifact');
      if (!taskRunId) throw new Error('startTask requires a persisted session id');
      const client = await ensure();
      const value = input as any;
      const text = typeof input === 'string' ? input
        : typeof value?.prompt === 'string' ? value.prompt
          : typeof value?.text === 'string' ? value.text : JSON.stringify(input ?? {});
      await client.request('session/prompt', { sessionId: taskRunId, contentBlocks: [{ type: 'text', text }] });
      await client.request('session/wait', { sessionId: taskRunId });
      await this.getCheckpoint(taskRunId);
    },
    async pauseTask() {
      throw new Error('task pause is not supported; stop the task and re-run instead');
    },
    async resumeTask(taskRunId: string, checkpointRef: string) {
      let checkpoint: unknown;
      try { checkpoint = checkpointRef ? JSON.parse(checkpointRef) : undefined; } catch { checkpoint = undefined; }
      await this.restoreCheckpoint(taskRunId, checkpoint);
    },
    async cancelTask() {
      throw new Error('DSH SDK rc3 does not support cancelling an individual session');
    },
    async getCheckpoint(taskRunId: string) {
      if (!runtimeArtifact) throw new Error('no active runtime artifact');
      if (!taskRunId) throw new Error('checkpoint requires a persisted session id');
      const checkpoint = {
        schemaVersion: 1,
        sessionId: taskRunId,
        runtimeVersion,
        artifactId: runtimeArtifact.id,
        contentDigest: runtimeArtifact.digest,
      };
      writeJsonAtomic(join(artifactRoot, currentTarget, 'checkpoints', `${encodeURIComponent(taskRunId)}.json`), checkpoint);
      return checkpoint;
    },
    async restoreCheckpoint(taskRunId: string, checkpoint: unknown) {
      if (!runtimeArtifact) throw new Error('no active runtime artifact');
      const file = join(artifactRoot, currentTarget, 'checkpoints', `${encodeURIComponent(taskRunId)}.json`);
      const value = checkpoint ?? readRecord(file) as any;
      if (!value || typeof value !== 'object') throw new Error('checkpoint not found');
      const saved = value as any;
      if (saved.schemaVersion !== 1 || saved.sessionId !== taskRunId || saved.runtimeVersion !== runtimeVersion
        || saved.artifactId !== runtimeArtifact.id || saved.contentDigest !== runtimeArtifact.digest) {
        throw new Error('checkpoint does not match the active runtime');
      }
      const client = await ensure();
      await client.request('session/resume', { sessionId: taskRunId });
    },
    normalizeEvent(n: any): NormalizedRunEvent {
      return {
        eventId: n.eventId ?? `evt.${Date.now()}`,
        eventType: n.eventType ?? 'dsh.event', schemaVersion: '1.0',
        tenantId: n.tenantId ?? 'default', nodeId: n.nodeId ?? '',
        runtimeInstanceId: n.runtimeInstanceId ?? '', taskRunId: n.taskRunId ?? null,
        sessionId: n.sessionId ?? null, packageReleaseId: n.packageReleaseId ?? null,
        assetSnapshotId: n.assetSnapshotId ?? null, buildDigest: n.buildDigest ?? null,
        policyDecision: n.policyDecision ?? null, approvalId: n.approvalId ?? null,
        durationMs: n.durationMs ?? null, usage: n.usage ?? {}, resultRef: n.resultRef ?? null,
        rawEventType: n.rawEventType ?? n.eventType ?? 'dsh', adapterVersion: 'dsh-sdk-adapter-0.3.0',
        occurredAt: n.occurredAt ?? new Date().toISOString(), traceId: n.traceId ?? null,
      };
    },
    async close() {
      await rpc?.close();
      rpc = null;
      runtimeEvidence = null;
    },
  };
}
