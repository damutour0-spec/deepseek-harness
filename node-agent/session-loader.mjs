// 按 SessionManifest entries 装载（resource-manifest-contract §3.4 delivery 语义）。
//
// 装载是节点侧事实采集，不是信任：每个 entry 的结果都原样写入 Ready 证据的 loaded[]，
// 强制项失败即 FAILED（不 Ready）；可选项失败必须显式 degraded（禁止静默，DD-31）。
//
// delivery 语义：
//   CONFIG    ROLE/POLICY 由签名 Manifest 本身体现配置快照；RUNTIME 必须由运行时应用探针确认。
//   ARTIFACT  内容寻址 blob：下载后按原始字节复算 sha256 并落盘到节点会话目录。
//             P0-5：`ONTOLOGY` 走同一通道，但按 compiled JSON 契约做更严校验（schemaVersion/size/
//             canonical 字节），并落到 `<ARTIFACT_ROOT>/<INSTANCE_ID>/ontologies/<assetId>/<version>/`。
//   GATEWAY   仅注册信息，不落地内容；可选探针确认工具已注册。
//   CONNECTOR 连接配置 + 凭证引用；必须由连接探针确认 CONNECTED。
//   REFERENCE 只传引用；运行时按引用解析（MODEL/MEMORY）。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { digestOfBytes, fail, iso, nowMs, normalizeSessionEntries } from './session-protocol.mjs';
import {
  ONTOLOGY_COMPILED_BYTES_LIMIT,
  ONTOLOGY_ENTRY_TYPE,
  assertOntologyBytes,
  isOntologyEntry,
  writeOntologyArtifact,
} from './ontology-artifact.mjs';

const DEFAULT_MAX_ARTIFACT_BYTES = 32 * 1024 * 1024;

function safeSegment(value) {
  const text = String(value ?? '').replace(/[^A-Za-z0-9._@-]+/g, '_').slice(0, 120);
  return text || 'x';
}

function artifactBytes(raw) {
  if (raw == null) return null;
  if (Buffer.isBuffer(raw)) return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw);
  if (typeof raw === 'string') return Buffer.from(raw, 'utf8');
  if (Buffer.isBuffer(raw?.bytes)) return raw.bytes;
  if (raw?.bytes instanceof Uint8Array) return Buffer.from(raw.bytes);
  if (typeof raw?.text === 'string') return Buffer.from(raw.text, 'utf8');
  return null;
}

function materialize({ artifactRoot, sessionId, entry, bytes }) {
  const file = join(
    artifactRoot,
    safeSegment(sessionId),
    'artifacts',
    `${safeSegment(entry.type)}.${safeSegment(entry.ref)}@${safeSegment(entry.version)}`,
  );
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes);
  return file;
}

function optionalImpact(entry) {
  return `${entry.type}/${entry.ref}@${entry.version} 未装载，按可选项降级（依赖该条目的能力不可用）`;
}

/**
 * @returns {Promise<{status:'READY'|'DEGRADED'|'FAILED', loaded:Array, degraded:Array, connectors:Array,
 *   failures:Array, artifacts:Array, startedAt:string, completedAt:string,
 *   runtimeConfigApplied:{applied:boolean,digest?:string,appliedAt:string}}>}
 */
export async function loadSessionEntries(input = {}) {
  const manifest = input.manifest;
  if (!manifest || typeof manifest !== 'object') fail('SM_INVALID', 'SessionManifest is required for loading');
  const entries = normalizeSessionEntries(manifest.entries);
  const manifestNonce = manifest?.lease?.nonce;
  if (input.expectedNonce !== undefined && input.expectedNonce !== manifestNonce) {
    fail('SM_NONCE_MISMATCH', 'loading session does not match the verified manifest nonce');
  }

  const sessionId = String(manifest.sessionId ?? 'session');
  const startedMs = nowMs(input.now);
  const completedMs = startedMs + Math.max(0, Number(input.durationMs ?? 0));
  const loadedAt = iso(startedMs);
  const artifactRoot = input.artifactRoot ?? null;
  const maxArtifactBytes = Number(input.maxArtifactBytes ?? DEFAULT_MAX_ARTIFACT_BYTES);
  const {
    fetchArtifact = null,
    probeConnector = null,
    probeTool = null,
    probeReference = null,
    applyConfig = null,
  } = input;

  const loaded = [];
  const degraded = [];
  const failures = [];
  const artifacts = [];

  // P0-5：ONTOLOGY 的落盘根是实例级（`<ARTIFACT_ROOT>/<INSTANCE_ID>/ontologies`），不是会话级。
  // 显式 `ontologyRoot` 优先；否则按 session 产物根（`<instance>/sessions`）的兄弟目录推导。
  const ontologyRoot = input.ontologyRoot !== undefined
    ? (input.ontologyRoot ?? null)
    : (artifactRoot ? join(dirname(artifactRoot), 'ontologies') : null);

  const connectorFor = async (entry, connectorRef) => {
    if (typeof probeConnector !== 'function') {
      fail('LOAD_CONNECTOR_UNAVAILABLE', `connector probe is required to load ${entry.type}/${entry.ref} (${connectorRef})`);
    }
    const connector = await probeConnector({ entry, connectorRef, manifest, sessionId });
    if (!connector || connector.status !== 'CONNECTED') {
      fail('LOAD_CONNECTOR_UNAVAILABLE', `connector ${connectorRef} is ${connector?.status ?? 'unreachable'}`);
    }
    return {
      ref: connectorRef,
      type: entry.type,
      status: 'CONNECTED',
      version: connector.version ?? entry.version,
      ...(connector.endpointScope ? { endpointScope: connector.endpointScope } : {}),
      ...(connector.mcpServerVersion ? { mcpServerVersion: connector.mcpServerVersion } : {}),
    };
  };

  // P0-5：ONTOLOGY compiled JSON 装载（下载 → 校验 → 内容寻址落盘）。
  // 与 SKILL 的差异：字节必须是 canonical JSON 且 sha256 = Entry.digest；schemaVersion/size 必须一致。
  // 任何不一致都抛结构化错误（强制项 → Ready FAILED；可选项 → degraded[]，绝不静默）。
  const loadOntology = async (entry, base) => {
    if (typeof fetchArtifact !== 'function') {
      fail('LOAD_ARTIFACT_UNAVAILABLE', `artifact fetcher is required to load ${entry.ref}@${entry.version}`);
    }
    const bytes = artifactBytes(await fetchArtifact({ entry, manifest, sessionId }));
    if (!bytes || bytes.length === 0) fail('LOAD_ARTIFACT_UNAVAILABLE', `artifact ${entry.ref}@${entry.version} has no content`);
    if (bytes.length > maxArtifactBytes) {
      fail('LOAD_ARTIFACT_TOO_LARGE', `artifact ${entry.ref} is ${bytes.length} bytes, above the ${maxArtifactBytes} byte limit`);
    }
    // 校验顺序：Entry metadata/schemaVersion → compiled 上限 → 字节 digest/size/canonical 形状。
    const checked = assertOntologyBytes(entry, bytes, { maxBytes: ONTOLOGY_COMPILED_BYTES_LIMIT });
    const record = {
      ...base,
      status: 'LOADED',
      loadedAt,
      size: checked.size,
      contentDigest: entry.metadata?.contentDigest ?? checked.digest,
      schemaVersion: checked.schemaVersion,
      sourceDigest: checked.sourceDigest,
      compilerVersion: checked.compilerVersion,
      mediaType: checked.mediaType,
      // governance `delivery/ontology-load-report.ts` 从 loaded[].metadata 读取
      // schemaVersion/sourceDigest/compilerVersion 并写入 session_ontology_load（P0-4 已实现）。
      metadata: {
        schemaVersion: checked.schemaVersion,
        sourceDigest: checked.sourceDigest,
        compilerVersion: checked.compilerVersion,
        mediaType: checked.mediaType,
        assetId: entry.ref,
        entryDigest: entry.digest,
        toolRefs: checked.toolRefs,
      },
      materialized: false,
    };
    if (ontologyRoot) {
      const stored = writeOntologyArtifact({
        root: ontologyRoot,
        entry,
        bytes,
        loadedAt,
        sessionId,
        manifestDigest: manifest?.contentDigest ?? null,
      });
      record.path = stored.path;
      record.materialized = true;
      artifacts.push({
        type: ONTOLOGY_ENTRY_TYPE,
        ref: entry.ref,
        version: entry.version,
        digest: checked.digest,
        schemaVersion: checked.schemaVersion,
        path: stored.path,
        size: checked.size,
      });
    }
    return record;
  };

  const loadOne = async (entry) => {
    const base = { type: entry.type, ref: entry.ref, version: entry.version, digest: entry.digest, mandatory: entry.mandatory };
    if (entry.delivery === 'ARTIFACT') {
      if (isOntologyEntry(entry)) return loadOntology(entry, base);
      if (typeof fetchArtifact !== 'function') {
        fail('LOAD_ARTIFACT_UNAVAILABLE', `artifact fetcher is required to load ${entry.ref}@${entry.version}`);
      }
      const bytes = artifactBytes(await fetchArtifact({ entry, manifest, sessionId }));
      if (!bytes || bytes.length === 0) fail('LOAD_ARTIFACT_UNAVAILABLE', `artifact ${entry.ref}@${entry.version} has no content`);
      if (bytes.length > maxArtifactBytes) {
        fail('LOAD_ARTIFACT_TOO_LARGE', `artifact ${entry.ref} is ${bytes.length} bytes, above the ${maxArtifactBytes} byte limit`);
      }
      const digest = digestOfBytes(bytes);
      if (digest !== entry.digest) {
        fail('LOAD_DIGEST_MISMATCH', `artifact ${entry.ref} digest ${digest} does not match manifest ${entry.digest}`);
      }
      const record = {
        ...base,
        status: 'LOADED',
        loadedAt,
        size: bytes.length,
        contentDigest: entry.metadata?.contentDigest ?? digest,
        materialized: false,
      };
      if (artifactRoot) {
        record.path = materialize({ artifactRoot, sessionId, entry, bytes });
        record.materialized = true;
        artifacts.push({ type: entry.type, ref: entry.ref, version: entry.version, digest, path: record.path, size: bytes.length });
      }
      return record;
    }

    if (entry.delivery === 'CONFIG') {
      if (entry.type === 'RUNTIME') {
        const applied = typeof applyConfig === 'function'
          ? await applyConfig({ entry, manifest, sessionId })
          : null;
        if (!applied || applied.applied !== true) {
          fail('LOAD_RUNTIME_CONFIG_UNAVAILABLE', 'runtime config must be applied by the session runtime before Ready (DD-25)');
        }
        const expected = entry.metadata?.runtimeConfigDigest ?? manifest?.runtimeConfig?.digest ?? null;
        const digest = applied.digest ?? expected;
        if (expected && digest !== expected) {
          fail('LOAD_RUNTIME_CONFIG_FAILED', `applied runtime config digest ${String(digest)} does not match manifest ${expected}`);
        }
        return { ...base, status: 'LOADED', loadedAt, configDigest: digest, source: applied.source ?? 'runtime-hook' };
      }
      // ROLE / POLICY 的 CONFIG delivery 就是签名 Manifest 下发的配置快照：验签即装载。
      const applied = typeof applyConfig === 'function'
        ? await applyConfig({ entry, manifest, sessionId })
        : { applied: true, source: 'signed-manifest' };
      if (!applied || applied.applied !== true) {
        fail('LOAD_CONFIG_APPLY_FAILED', `config entry ${entry.type}/${entry.ref} was not applied by the node`);
      }
      return { ...base, status: 'LOADED', loadedAt, configDigest: applied.digest ?? entry.digest, source: applied.source ?? 'hook' };
    }

    if (entry.delivery === 'GATEWAY') {
      const runtimeToolName = entry.metadata?.runtimeToolName ?? entry.ref;
      let registration = 'manifest';
      if (typeof probeTool === 'function') {
        const result = await probeTool({ entry, manifest, sessionId });
        if (!result || result.registered === false) {
          fail('LOAD_TOOL_NOT_REGISTERED', `gateway tool ${entry.ref} is not registered for this runtime`);
        }
        registration = result.registration ?? 'gateway';
      }
      return { ...base, status: 'LOADED', loadedAt, runtimeToolName, executionMode: 'GATEWAY', registration };
    }

    if (entry.delivery === 'CONNECTOR') {
      const connectorRef = entry.metadata?.connectorRef ?? null;
      if (!connectorRef) fail('LOAD_CONNECTOR_UNAVAILABLE', `CONNECTOR entry ${entry.type}/${entry.ref} must declare metadata.connectorRef`);
      const connector = await connectorFor(entry, connectorRef);
      return { ...base, status: 'LOADED', loadedAt, connectorRef, connector };
    }

    // REFERENCE
    const connectorRef = entry.metadata?.connectorRef ?? null;
    const connector = connectorRef ? await connectorFor(entry, connectorRef) : null;
    if (typeof probeReference === 'function') {
      const result = await probeReference({ entry, manifest, sessionId });
      if (!result || result.resolved === false) {
        fail('LOAD_REFERENCE_UNRESOLVED', `reference ${entry.type}/${entry.ref} cannot be resolved by this runtime`);
      }
    }
    return {
      ...base,
      status: 'LOADED',
      loadedAt,
      reference: entry.metadata?.modelProfileId ?? entry.ref,
      ...(connectorRef ? { connectorRef, connector } : {}),
    };
  };

  for (const entry of entries) {
    let record;
    try {
      record = await loadOne(entry);
    } catch (error) {
      const code = error?.code ?? 'LOAD_ENTRY_FAILED';
      const message = error?.message ?? String(error);
      record = {
        type: entry.type,
        ref: entry.ref,
        version: entry.version,
        digest: entry.digest,
        mandatory: entry.mandatory,
        status: 'FAILED',
        errorCode: code,
        error: message,
      };
      if (entry.mandatory) failures.push({ code, entry: { type: entry.type, ref: entry.ref, version: entry.version }, message });
    }
    loaded.push(record);
    // degraded[] 只能包含可选项（契约 ready-evidence-schema §2 字段规则）；
    // 强制项失败只进 failures，由 Ready 第 5 步 READY_MANDATORY_MISSING 拒绝。
    if (record.status !== 'LOADED' && !entry.mandatory) {
      degraded.push({
        type: entry.type,
        ref: entry.ref,
        reason: 'optional',
        impact: optionalImpact(entry),
        errorCode: record.errorCode ?? null,
      });
    }
  }

  const connectors = [];
  for (const record of loaded) {
    if (!record.connector) continue;
    if (connectors.some((candidate) => candidate.ref === record.connector.ref)) continue;
    connectors.push(record.connector);
  }

  const runtimeRecord = loaded.find((record) => record.type === 'RUNTIME');
  const runtimeConfigApplied = runtimeRecord
    ? {
      applied: runtimeRecord.status === 'LOADED',
      ...(runtimeRecord.configDigest ? { digest: runtimeRecord.configDigest } : {}),
      appliedAt: iso(completedMs),
    }
    : { applied: false, appliedAt: iso(completedMs) };

  // P0-5：ONTOLOGY 装载事实汇总（assetId/version/digest/schemaVersion/status），
  // 与 loaded[] 同源；governance 仍以 loaded[].metadata 为持久化输入（P0-4 已实现）。
  const ontologies = loaded
    .filter((record) => record.type === ONTOLOGY_ENTRY_TYPE)
    .map((record) => ({
      type: ONTOLOGY_ENTRY_TYPE,
      ref: record.ref,
      assetId: record.ref,
      version: record.version,
      digest: record.digest,
      schemaVersion: record.metadata?.schemaVersion ?? record.schemaVersion ?? null,
      sourceDigest: record.metadata?.sourceDigest ?? record.sourceDigest ?? null,
      compilerVersion: record.metadata?.compilerVersion ?? record.compilerVersion ?? null,
      status: record.status,
      ...(record.path ? { path: record.path } : {}),
      ...(record.errorCode ? { errorCode: record.errorCode } : {}),
    }));

  const status = failures.length > 0 ? 'FAILED' : degraded.length > 0 ? 'DEGRADED' : 'READY';
  return {
    status,
    loaded,
    degraded,
    connectors,
    failures,
    artifacts,
    ontologies,
    startedAt: iso(startedMs),
    completedAt: iso(completedMs),
    runtimeConfigApplied,
  };
}

export function assertLoadReportPassed(report) {
  if (!report || report.status === 'FAILED') {
    const first = report?.failures?.[0];
    fail(first?.code ?? 'LOAD_FAILED', first?.message ?? 'session loading failed');
  }
  return report;
}
