// @mfg/ontology-provider —— EAAGP ONTOLOGY ARTIFACT → DSH 读取桥（task-62 / P0-5b）
//
// 目的：P0-5 已把验签/契约校验通过的 ONTOLOGY compiled JSON 内容寻址落盘到
//   <MFG_ONTOLOGY_DIR>/<assetId>/<version>/ontology.json
// 同目录 `entry.json` 记录装载事实（digest/size/schemaVersion/sourceDigest/toolRefs…）。
// 本插件只读这些**已校验落盘**的文件，并以 DSH provider 契约（`{ name, list(), get() }`）
// 暴露给宿主（与 `bundles/artifact-skill-provider` 同模式）。
//
// 明确不做：
//   - 不回退远程来源（ONTOLOGY 只经签名 SessionManifest 的 ARTIFACT 通道交付）；
//   - 不重新解释/放宽 digest：读取时重算 `sha256(canonical bytes)` 并与装载记录复核，
//     任一不一致 fail-closed（不返回内容）；
//   - 不注册工具、不改变 PDP/PEP：Ontology 注入 ≠ 授权（`toolRefs[]` 只是绑定声明）；
//   - **不伪造注册**：DSH 当前没有 `ctx.ontologies` 服务。`apply()` 只在
//     `ctx.ontologies.registerProvider` 真实存在时注册；否则记录一次性诊断日志并返回 no-op disposer。
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const ONTOLOGY_PROVIDER_NAME = 'mfg-ontologies';
export const ONTOLOGY_SCHEMA_VERSION = 'eaagp.ontology/v1';
export const ONTOLOGY_ARTIFACT_MEDIA_TYPE = 'application/vnd.eaagp.ontology+json';
export const ONTOLOGY_ARTIFACT_FILE = 'ontology.json';
export const ONTOLOGY_RECORD_FILE = 'entry.json';
export const ONTOLOGY_SUPPORTED_SCHEMA_VERSIONS = Object.freeze([ONTOLOGY_SCHEMA_VERSION]);

const ONTOLOGY_SCHEMA_PATTERN = /^eaagp\.ontology\/v[0-9]+$/;
const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

/** 读取失败码与 node-agent/ontology-artifact.mjs 同口径（域内码，不进入 governance TARGET_ERROR_CODES）。 */
export const ONTOLOGY_PROVIDER_ERRORS = Object.freeze({
  METADATA_INVALID: 'LOAD_ONTOLOGY_METADATA_INVALID',
  DIGEST_MISMATCH: 'LOAD_ONTOLOGY_DIGEST_MISMATCH',
  SIZE_MISMATCH: 'LOAD_ONTOLOGY_SIZE_MISMATCH',
  CONTENT_INVALID: 'LOAD_ONTOLOGY_CONTENT_INVALID',
  SCHEMA_UNSUPPORTED: 'LOAD_ONTOLOGY_SCHEMA_UNSUPPORTED',
  STORE_FAILED: 'LOAD_ONTOLOGY_STORE_FAILED',
  TARGET_INVALID: 'ONTOLOGY_PROVIDER_TARGET_INVALID',
});

// 与 node-agent/session-protocol.mjs、governance/src/compiler.ts 同规则：
// 递归按键排序；数组顺序保持不变。ONTOLOGY 字节必须是该规则的输出（契约 §4.1）。
export function canonicalJson(value) {
  const normalize = (input) => {
    if (Array.isArray(input)) return input.map((item) => (item === undefined ? null : normalize(item)));
    if (input && typeof input === 'object') {
      return Object.fromEntries(
        Object.keys(input).sort().flatMap((key) => (input[key] === undefined ? [] : [[key, normalize(input[key])]])),
      );
    }
    return input;
  };
  return JSON.stringify(normalize(value)) ?? 'null';
}

export function sha256Digest(bytes) {
  return 'sha256:' + createHash('sha256').update(bytes).digest('hex');
}

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function safeReadDir(dir) {
  try {
    return existsSync(dir) && statSync(dir).isDirectory() ? readdirSync(dir) : [];
  } catch {
    return [];
  }
}

function safeText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** 列出已落盘 ONTOLOGY（确定性排序；只列同时存在 ontology.json 的版本目录）。 */
export function listOntologyArtifacts(root, options = {}) {
  if (typeof root !== 'string' || !root.trim()) return [];
  const maxAssets = Math.max(1, Number(options.maxAssets ?? 200) || 200);
  const maxVersions = Math.max(1, Number(options.maxVersions ?? 50) || 50);
  const found = [];
  for (const assetId of safeReadDir(root).slice(0, maxAssets)) {
    const assetDir = join(root, assetId);
    for (const version of safeReadDir(assetDir).slice(0, maxVersions)) {
      const file = join(assetDir, version, ONTOLOGY_ARTIFACT_FILE);
      if (!existsSync(file)) continue;
      found.push({ assetId, version, path: file });
    }
  }
  return found.sort((left, right) => `${left.assetId}@${left.version}`.localeCompare(`${right.assetId}@${right.version}`));
}

/** 读取装载事实 sidecar（不存在/损坏返回 null；用于列目录，不抛错）。 */
export function readOntologyRecord(root, { assetId, version } = {}) {
  if (typeof root !== 'string' || !root.trim()) return null;
  try {
    const file = join(root, String(assetId), String(version), ONTOLOGY_RECORD_FILE);
    if (!existsSync(file)) return null;
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 读取并复核已落盘 ONTOLOGY（provider 唯一读取入口）。
 * 文件不存在返回 null；损坏/被替换/记录不一致 → 抛结构化错误（不返回内容）。
 */
export function readOntologyArtifact(root, reference = {}) {
  const assetId = String(reference.assetId ?? '');
  const version = String(reference.version ?? '');
  if (typeof root !== 'string' || !root.trim() || !assetId || !version) {
    fail(ONTOLOGY_PROVIDER_ERRORS.TARGET_INVALID, 'ontology store root/assetId/version are required');
  }
  const file = join(root, assetId, version, ONTOLOGY_ARTIFACT_FILE);
  if (!existsSync(file)) return null;
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch (error) {
    fail(ONTOLOGY_PROVIDER_ERRORS.STORE_FAILED, `read ontology ${file} failed: ${error?.message ?? String(error)}`);
  }
  if (!bytes || bytes.length === 0) {
    fail(ONTOLOGY_PROVIDER_ERRORS.CONTENT_INVALID, 'ontology content is empty');
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    fail(ONTOLOGY_PROVIDER_ERRORS.CONTENT_INVALID, 'ontology bytes must not start with a UTF-8 BOM (contract §4.1)');
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    fail(ONTOLOGY_PROVIDER_ERRORS.CONTENT_INVALID, 'ontology bytes are not valid UTF-8');
  }
  if (text.charCodeAt(0) === 0xfeff) {
    fail(ONTOLOGY_PROVIDER_ERRORS.CONTENT_INVALID, 'ontology bytes must not start with a UTF-8 BOM (contract §4.1)');
  }
  let compiled;
  try {
    compiled = JSON.parse(text);
  } catch (error) {
    fail(ONTOLOGY_PROVIDER_ERRORS.CONTENT_INVALID, `ontology bytes are not JSON: ${error?.message ?? String(error)}`);
  }
  if (!compiled || typeof compiled !== 'object' || Array.isArray(compiled)) {
    fail(ONTOLOGY_PROVIDER_ERRORS.CONTENT_INVALID, 'compiled ontology must be a JSON object');
  }
  // 契约 §4.1：落盘字节必须是 canonical JSON；重排键/多余空白都视为被替换。
  if (canonicalJson(compiled) !== text) {
    fail(ONTOLOGY_PROVIDER_ERRORS.CONTENT_INVALID, 'ontology bytes are not canonical JSON (contract §4.1)');
  }
  const digest = sha256Digest(bytes);
  const record = readOntologyRecord(root, { assetId, version });
  if (record) {
    if (safeText(record.assetId) && safeText(record.assetId) !== assetId) {
      fail(ONTOLOGY_PROVIDER_ERRORS.METADATA_INVALID, `ontology record assetId ${record.assetId} does not match directory ${assetId}`);
    }
    if (safeText(record.version) && safeText(record.version) !== version) {
      fail(ONTOLOGY_PROVIDER_ERRORS.METADATA_INVALID, `ontology record version ${record.version} does not match directory ${version}`);
    }
    if (typeof record.digest === 'string' && record.digest !== digest) {
      fail(ONTOLOGY_PROVIDER_ERRORS.DIGEST_MISMATCH, `stored ontology ${assetId}@${version} digest ${digest} does not match recorded ${record.digest}`);
    }
    if (typeof record.size === 'number' && record.size !== bytes.length) {
      fail(ONTOLOGY_PROVIDER_ERRORS.SIZE_MISMATCH, `stored ontology ${assetId}@${version} size ${bytes.length} does not match recorded ${record.size}`);
    }
    if (typeof record.digest === 'string' && !DIGEST_PATTERN.test(record.digest)) {
      fail(ONTOLOGY_PROVIDER_ERRORS.METADATA_INVALID, `ontology record digest ${record.digest} is not a sha256 digest`);
    }
    if (typeof record.schemaVersion === 'string' && record.schemaVersion
      && !ONTOLOGY_SUPPORTED_SCHEMA_VERSIONS.includes(record.schemaVersion.trim())) {
      fail(ONTOLOGY_PROVIDER_ERRORS.SCHEMA_UNSUPPORTED, `stored ontology ${assetId}@${version} schemaVersion ${record.schemaVersion} is not supported`);
    }
  }
  const compiledSchemaVersion = safeText(compiled.schemaVersion);
  if (compiledSchemaVersion && !ONTOLOGY_SCHEMA_PATTERN.test(compiledSchemaVersion)) {
    fail(ONTOLOGY_PROVIDER_ERRORS.SCHEMA_UNSUPPORTED, `compiled ontology schemaVersion ${compiledSchemaVersion} is not eaagp.ontology/vN`);
  }
  const schemaVersion = safeText(record?.schemaVersion) || compiledSchemaVersion || null;
  if (!schemaVersion || !ONTOLOGY_SUPPORTED_SCHEMA_VERSIONS.includes(schemaVersion)) {
    fail(ONTOLOGY_PROVIDER_ERRORS.SCHEMA_UNSUPPORTED, `stored ontology ${assetId}@${version} has no supported schemaVersion`);
  }
  if (compiledSchemaVersion && compiledSchemaVersion !== schemaVersion) {
    fail(
      ONTOLOGY_PROVIDER_ERRORS.SCHEMA_UNSUPPORTED,
      `stored ontology ${assetId}@${version} compiled schemaVersion ${compiledSchemaVersion} does not match recorded ${schemaVersion}`,
    );
  }
  return {
    assetId,
    version,
    path: file,
    digest,
    size: bytes.length,
    schemaVersion,
    sourceDigest: typeof record?.sourceDigest === 'string' ? record.sourceDigest : null,
    compilerVersion: typeof record?.compilerVersion === 'string' ? record.compilerVersion : null,
    toolRefs: Array.isArray(record?.toolRefs) ? [...record.toolRefs] : [],
    mediaType: typeof record?.mediaType === 'string' && record.mediaType ? record.mediaType : ONTOLOGY_ARTIFACT_MEDIA_TYPE,
    compiled,
  };
}

function locateCandidate(candidate) {
  if (typeof candidate?.assetId === 'string' && candidate.assetId
    && typeof candidate?.version === 'string' && candidate.version) {
    return { assetId: candidate.assetId, version: candidate.version };
  }
  if (typeof candidate?.ref === 'string' && candidate.ref
    && typeof candidate?.version === 'string' && candidate.version) {
    return { assetId: candidate.ref, version: candidate.version };
  }
  if (typeof candidate?.locator === 'string' && candidate.locator) {
    const parts = candidate.locator.replace(/\\/g, '/').split('/').filter(Boolean);
    // <root>/<assetId>/<version>/ontology.json
    if (parts.length >= 3) return { assetId: parts[parts.length - 3], version: parts[parts.length - 2] };
  }
  return null;
}

/**
 * 构造 ONTOLOGY provider（DSH provider 契约：`{ name, list(), get() }`）。
 * @param {{ontologiesRoot?:string, providerName?:string, maxAssets?:number, maxVersions?:number}} options
 */
export function createOntologyProvider(options = {}) {
  const root = options.ontologiesRoot ?? process.env.MFG_ONTOLOGY_DIR ?? null;
  const providerName = options.providerName ?? ONTOLOGY_PROVIDER_NAME;
  const state = { lastError: null };

  return {
    name: providerName,
    /** 最近一次 list()/get() 的失败原因（不向上抛，供节点排障；成功时清空）。 */
    get lastError() {
      return state.lastError;
    },
    async list() {
      try {
        state.lastError = null;
        const candidates = listOntologyArtifacts(root, options).map((item) => {
          // 只读 sidecar 元数据（不解析大对象）；真正内容由 get() 复核后返回。
          const record = readOntologyRecord(root, item);
          return {
            ref: item.assetId,
            assetId: item.assetId,
            version: item.version,
            provider: providerName,
            source: 'custom',
            locator: item.path,
            ...(typeof record?.digest === 'string' ? { digest: record.digest } : {}),
            ...(typeof record?.schemaVersion === 'string' ? { schemaVersion: record.schemaVersion } : {}),
            ...(typeof record?.sourceDigest === 'string' ? { sourceDigest: record.sourceDigest } : {}),
          };
        });
        return { candidates, complete: true };
      } catch (error) {
        state.lastError = { code: error?.code ?? 'ONTOLOGY_PROVIDER_LIST_FAILED', message: error?.message ?? String(error) };
        return { candidates: [], complete: false };
      }
    },
    async get(candidate) {
      try {
        const located = locateCandidate(candidate);
        if (!located) {
          state.lastError = { code: ONTOLOGY_PROVIDER_ERRORS.TARGET_INVALID, message: 'ontology candidate requires assetId/version or locator' };
          return undefined;
        }
        if (typeof candidate?.digest === 'string' && candidate.digest) {
          // 目录名不是信任来源：先按候选 digest 与装载记录比对（内容仍由 readOntologyArtifact 复核）。
          const record = readOntologyRecord(root, located);
          if (record && typeof record.digest === 'string' && record.digest !== candidate.digest) {
            state.lastError = {
              code: ONTOLOGY_PROVIDER_ERRORS.DIGEST_MISMATCH,
              message: `requested ontology digest ${candidate.digest} does not match stored ${record.digest}`,
            };
            return undefined;
          }
        }
        const artifact = readOntologyArtifact(root, located);
        if (!artifact) return undefined;
        state.lastError = null;
        return {
          name: `${artifact.assetId}@${artifact.version}`,
          ref: artifact.assetId,
          assetId: artifact.assetId,
          version: artifact.version,
          digest: artifact.digest,
          schemaVersion: artifact.schemaVersion,
          sourceDigest: artifact.sourceDigest,
          compilerVersion: artifact.compilerVersion,
          mediaType: artifact.mediaType,
          toolRefs: artifact.toolRefs,
          provider: providerName,
          source: 'custom',
          locator: artifact.path,
          // canonical compiled JSON 原文；DSH/上层按需解析。不做授权判定。
          content: canonicalJson(artifact.compiled),
          ontology: artifact.compiled,
          metadata: {
            assetId: artifact.assetId,
            version: artifact.version,
            digest: artifact.digest,
            schemaVersion: artifact.schemaVersion,
            sourceDigest: artifact.sourceDigest,
            compilerVersion: artifact.compilerVersion,
            mediaType: artifact.mediaType,
            origin: 'ARTIFACT',
            authorization: 'none: ontology injection is not a grant',
          },
        };
      } catch (error) {
        state.lastError = { code: error?.code ?? 'ONTOLOGY_PROVIDER_GET_FAILED', message: error?.message ?? String(error) };
        return undefined;
      }
    },
  };
}

// 诊断日志每个原因只输出一次（每个进程）；测试可重置。
const emittedDiagnostics = new Set();
export function resetOntologyProviderDiagnostics() {
  emittedDiagnostics.clear();
}

function warnOnce(kind, message, ctx, config) {
  if (emittedDiagnostics.has(kind)) return false;
  emittedDiagnostics.add(kind);
  try {
    const configured = config?.logger;
    if (configured && typeof configured.warn === 'function') { configured.warn(message); return true; }
    if (typeof configured === 'function') { configured(message); return true; }
    const logger = ctx?.logger;
    if (logger && typeof logger.warn === 'function') { logger.warn(message); return true; }
    // Cordis 的 ctx.logger 是工厂（ctx.logger(name) → Logger），不能直接当输出函数调用。
    if (typeof logger === 'function') {
      const scoped = logger('mfg-ontology-provider');
      if (scoped && typeof scoped.warn === 'function') { scoped.warn(message); return true; }
    }
    console.warn(message);
  } catch {
    // 诊断失败不得影响宿主；也不重复注入日志通道。
  }
  return true;
}

/**
 * Cordis 插件入口（与 `artifact-skill-provider` 的 `apply(ctx, config)` 同形）。
 *
 * DSH 尚无 `ontologies` 服务：没有 `ctx.ontologies.registerProvider` 时返回 no-op disposer，
 * 并记录一次性诊断日志；调用方不得据此认为 DSH 已能读取 ONTOLOGY。
 */
export function apply(ctx, config = {}) {
  const provider = createOntologyProvider({
    ontologiesRoot: config.ontologiesRoot,
    providerName: config.providerName,
    maxAssets: config.maxAssets,
    maxVersions: config.maxVersions,
  });
  const root = config.ontologiesRoot ?? process.env.MFG_ONTOLOGY_DIR ?? null;
  if (!root) {
    warnOnce(
      'missing-root',
      '[mfg-ontology-provider] MFG_ONTOLOGY_DIR is not set; ONTOLOGY artifacts will not be discoverable by this DSH process.',
      ctx,
      config,
    );
  } else if (!existsSync(root)) {
    warnOnce(
      'missing-root',
      `[mfg-ontology-provider] ontology store root ${root} does not exist; no ONTOLOGY artifacts are available yet (the agent will retry when the directory appears).`,
      ctx,
      config,
    );
  }

  const registry = ctx?.ontologies;
  if (registry && typeof registry.registerProvider === 'function') {
    return registry.registerProvider(() => provider);
  }
  warnOnce(
    'no-registration-point',
    '[mfg-ontology-provider] DSH host exposes no ctx.ontologies.registerProvider; the ontology provider is NOT registered (no fake registration). '
      + 'Ontology bytes remain available to node-agent loadReport only until a host registry exists.',
    ctx,
    config,
  );
  return () => {};
}
