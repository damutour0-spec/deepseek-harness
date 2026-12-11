// P0-5：ONTOLOGY ARTIFACT 的节点侧校验、内容寻址落盘与读取。
//
// 契约：docs/contracts/phase2-ontology-artifact-delivery.md
//   §2.1 Entry 形状（digest=compiledDigest、delivery=ARTIFACT、metadata 可追溯）
//   §4.1 字节规则（bytes = canonicalJson(compiled)、无 BOM/无尾随空白、sha256(bytes)=Entry.digest）
//   §5   loadReport（version/digest/schemaVersion/sourceDigest/compilerVersion）
//
// fail-closed 边界（不降级、不回退、不"尽力解析"）：
//   - 只接受 `eaagp.ontology/v1`；缺失/未知 schemaVersion 直接拒绝装载；
//   - 字节 sha256 必须等于 Entry.digest；metadata.contentDigest/size 必须与 Entry/字节一致；
//   - 字节必须是 canonical JSON（治理面冻结时即 canonicalJson(compiled)，重排键 = 篡改）；
//   - 落盘内容寻址 + 原子写：同一 (assetId, version) 已存在不同 digest 时拒绝覆盖（不可变）。
//
// Ontology 注入 ≠ 授权：本模块不读写授权状态、不注册/放行任何工具，也不改变 PDP/PEP 判定。
import { randomBytes } from 'node:crypto';
import {
  existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { canonicalJson, digestOfBytes, fail } from './session-protocol.mjs';

export const ONTOLOGY_ENTRY_TYPE = 'ONTOLOGY';
export const ONTOLOGY_ARTIFACT_FILE = 'ontology.json';
export const ONTOLOGY_RECORD_FILE = 'entry.json';
export const ONTOLOGY_SCHEMA_VERSION = 'eaagp.ontology/v1';
export const ONTOLOGY_SUPPORTED_SCHEMA_VERSIONS = Object.freeze([ONTOLOGY_SCHEMA_VERSION]);
export const ONTOLOGY_SCHEMA_VERSION_PATTERN = /^eaagp\.ontology\/v[0-9]+$/;
export const ONTOLOGY_ARTIFACT_MEDIA_TYPE = 'application/vnd.eaagp.ontology+json';
/** P0-3 §2.6 / P0-4 §4.1：compiled JSON ≤ 1 MiB（Registry limits.compiledBytes）。 */
export const ONTOLOGY_COMPILED_BYTES_LIMIT = 1024 * 1024;

/** 节点侧 ONTOLOGY 装载失败码（域内新增；不改 governance TARGET_ERROR_CODES）。 */
export const ONTOLOGY_LOAD_ERRORS = Object.freeze({
  SCHEMA_UNSUPPORTED: 'LOAD_ONTOLOGY_SCHEMA_UNSUPPORTED',
  METADATA_INVALID: 'LOAD_ONTOLOGY_METADATA_INVALID',
  DIGEST_MISMATCH: 'LOAD_ONTOLOGY_DIGEST_MISMATCH',
  SIZE_MISMATCH: 'LOAD_ONTOLOGY_SIZE_MISMATCH',
  CONTENT_INVALID: 'LOAD_ONTOLOGY_CONTENT_INVALID',
  TOO_LARGE: 'LOAD_ONTOLOGY_TOO_LARGE',
  STORE_CONFLICT: 'LOAD_ONTOLOGY_STORE_CONFLICT',
  STORE_FAILED: 'LOAD_ONTOLOGY_STORE_FAILED',
});

const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

/** 目录片段与 session-loader.mjs 的 materialize() 同规则（仅安全字符，≤120）。 */
function safeSegment(value) {
  const text = String(value ?? '').replace(/[^A-Za-z0-9._@-]+/g, '_').slice(0, 120);
  return text || 'x';
}

function metadataOf(entry) {
  return entry?.metadata && typeof entry.metadata === 'object' && !Array.isArray(entry.metadata) ? entry.metadata : {};
}

export function isOntologyEntry(entry) {
  return entry?.type === ONTOLOGY_ENTRY_TYPE;
}

/** 本节点是否支持该 ontology schemaVersion（当前仅 `eaagp.ontology/v1`）。 */
export function supportsOntologySchemaVersion(value) {
  return typeof value === 'string' && ONTOLOGY_SUPPORTED_SCHEMA_VERSIONS.includes(value.trim());
}

/**
 * 校验 ONTOLOGY Entry 是否可被本节点装载（形状 + 本节点支持矩阵）。
 * @returns {{schemaVersion:string,sourceDigest:string,compilerVersion:string,toolRefs:string[],
 *   mediaType:string,declaredSize:number|null,declaredContentDigest:string|null}}
 */
export function assertOntologyEntryForLoad(entry) {
  if (!isOntologyEntry(entry)) {
    fail(ONTOLOGY_LOAD_ERRORS.METADATA_INVALID, `entry ${String(entry?.ref)} is not an ONTOLOGY entry`);
  }
  const label = `${entry.ref}@${entry.version}`;
  if (entry.delivery !== 'ARTIFACT') {
    fail(ONTOLOGY_LOAD_ERRORS.METADATA_INVALID, `ONTOLOGY ${label} must use delivery ARTIFACT (got ${String(entry.delivery)})`);
  }
  const metadata = metadataOf(entry);
  const schemaVersion = typeof metadata.schemaVersion === 'string' ? metadata.schemaVersion.trim() : '';
  if (!schemaVersion) {
    fail(ONTOLOGY_LOAD_ERRORS.SCHEMA_UNSUPPORTED, `ONTOLOGY ${label} has no metadata.schemaVersion`);
  }
  if (!ONTOLOGY_SCHEMA_VERSION_PATTERN.test(schemaVersion)) {
    fail(ONTOLOGY_LOAD_ERRORS.SCHEMA_UNSUPPORTED, `ONTOLOGY ${label} metadata.schemaVersion ${schemaVersion} is not eaagp.ontology/vN`);
  }
  if (!supportsOntologySchemaVersion(schemaVersion)) {
    fail(
      ONTOLOGY_LOAD_ERRORS.SCHEMA_UNSUPPORTED,
      `ONTOLOGY ${label} metadata.schemaVersion ${schemaVersion} is not supported by this node (supported: ${ONTOLOGY_SUPPORTED_SCHEMA_VERSIONS.join(', ')})`,
    );
  }
  if (typeof metadata.sourceDigest !== 'string' || !DIGEST_PATTERN.test(metadata.sourceDigest)) {
    fail(ONTOLOGY_LOAD_ERRORS.METADATA_INVALID, `ONTOLOGY ${label} metadata.sourceDigest must be sha256:<64 lowercase hex>`);
  }
  if (metadata.contentDigest !== undefined && metadata.contentDigest !== entry.digest) {
    fail(
      ONTOLOGY_LOAD_ERRORS.DIGEST_MISMATCH,
      `ONTOLOGY ${label} metadata.contentDigest ${String(metadata.contentDigest)} does not match Entry digest ${String(entry.digest)}`,
    );
  }
  if (typeof metadata.compilerVersion !== 'string' || !metadata.compilerVersion.trim()) {
    fail(ONTOLOGY_LOAD_ERRORS.METADATA_INVALID, `ONTOLOGY ${label} metadata.compilerVersion is required`);
  }
  if (!Array.isArray(metadata.toolRefs)) {
    fail(ONTOLOGY_LOAD_ERRORS.METADATA_INVALID, `ONTOLOGY ${label} metadata.toolRefs must be an array (binding declaration, not authorization)`);
  }
  const mediaType = typeof metadata.mediaType === 'string' && metadata.mediaType.trim()
    ? metadata.mediaType.trim()
    : ONTOLOGY_ARTIFACT_MEDIA_TYPE;
  if (mediaType !== ONTOLOGY_ARTIFACT_MEDIA_TYPE) {
    fail(ONTOLOGY_LOAD_ERRORS.METADATA_INVALID, `ONTOLOGY ${label} metadata.mediaType ${mediaType} is not ${ONTOLOGY_ARTIFACT_MEDIA_TYPE}`);
  }
  const declaredSize = metadata.size === undefined || metadata.size === null ? null : metadata.size;
  if (declaredSize !== null && (!Number.isInteger(declaredSize) || declaredSize < 0)) {
    fail(ONTOLOGY_LOAD_ERRORS.METADATA_INVALID, `ONTOLOGY ${label} metadata.size must be a non-negative integer`);
  }
  return {
    schemaVersion,
    sourceDigest: metadata.sourceDigest,
    compilerVersion: metadata.compilerVersion.trim(),
    toolRefs: [...metadata.toolRefs],
    mediaType,
    declaredSize,
    declaredContentDigest: metadata.contentDigest ?? null,
  };
}

/**
 * 解析 ONTOLOGY 字节（不经 Entry）：UTF-8（无 BOM）+ JSON 对象 + canonical JSON。
 * @returns {{digest:string,size:number,compiled:Record<string,unknown>,schemaVersion:string|null}}
 */
export function parseOntologyContent(bytes) {
  if (!bytes || bytes.length === 0) {
    fail(ONTOLOGY_LOAD_ERRORS.CONTENT_INVALID, 'ontology content is empty');
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    fail(ONTOLOGY_LOAD_ERRORS.CONTENT_INVALID, 'ontology bytes must not start with a UTF-8 BOM (contract §4.1)');
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    fail(ONTOLOGY_LOAD_ERRORS.CONTENT_INVALID, 'ontology bytes are not valid UTF-8');
  }
  if (text.charCodeAt(0) === 0xfeff) {
    fail(ONTOLOGY_LOAD_ERRORS.CONTENT_INVALID, 'ontology bytes must not start with a UTF-8 BOM (contract §4.1)');
  }
  let compiled;
  try {
    compiled = JSON.parse(text);
  } catch (error) {
    fail(ONTOLOGY_LOAD_ERRORS.CONTENT_INVALID, `ontology bytes are not JSON: ${error?.message ?? String(error)}`);
  }
  if (!compiled || typeof compiled !== 'object' || Array.isArray(compiled)) {
    fail(ONTOLOGY_LOAD_ERRORS.CONTENT_INVALID, 'compiled ontology must be a JSON object');
  }
  if (canonicalJson(compiled) !== text) {
    fail(ONTOLOGY_LOAD_ERRORS.CONTENT_INVALID, 'ontology bytes are not canonical JSON (contract §4.1); refusing non-canonical content');
  }
  const schemaVersion = typeof compiled.schemaVersion === 'string' && compiled.schemaVersion.trim()
    ? compiled.schemaVersion.trim()
    : null;
  return { digest: digestOfBytes(bytes), size: bytes.length, compiled, schemaVersion };
}

/**
 * 校验 ONTOLOGY 字节与 Entry 的一致性（digest / size / schemaVersion / canonical 形状）。
 * 任一不一致 fail-closed（不把校验失败的字节交给后续落盘或 DSH）。
 */
export function assertOntologyBytes(entry, bytes, options = {}) {
  const limit = Number(options.maxBytes ?? ONTOLOGY_COMPILED_BYTES_LIMIT);
  if (bytes && bytes.length > limit) {
    fail(ONTOLOGY_LOAD_ERRORS.TOO_LARGE, `ontology ${entry?.ref} is ${bytes.length} bytes, above the ${limit} byte compiled limit`);
  }
  const declared = assertOntologyEntryForLoad(entry);
  const parsed = parseOntologyContent(bytes);
  if (parsed.digest !== entry.digest) {
    fail(
      ONTOLOGY_LOAD_ERRORS.DIGEST_MISMATCH,
      `ONTOLOGY ${entry.ref}@${entry.version} bytes ${parsed.digest} do not match Entry digest ${String(entry.digest)}`,
    );
  }
  if (declared.declaredSize !== null && declared.declaredSize !== parsed.size) {
    fail(
      ONTOLOGY_LOAD_ERRORS.SIZE_MISMATCH,
      `ONTOLOGY ${entry.ref}@${entry.version} metadata.size ${declared.declaredSize} does not match ${parsed.size} delivered bytes`,
    );
  }
  if (parsed.schemaVersion && !supportsOntologySchemaVersion(parsed.schemaVersion)) {
    fail(
      ONTOLOGY_LOAD_ERRORS.SCHEMA_UNSUPPORTED,
      `ONTOLOGY ${entry.ref} compiled schemaVersion ${parsed.schemaVersion} is not supported by this node`,
    );
  }
  if (parsed.schemaVersion && parsed.schemaVersion !== declared.schemaVersion) {
    fail(
      ONTOLOGY_LOAD_ERRORS.SCHEMA_UNSUPPORTED,
      `ONTOLOGY ${entry.ref} Entry metadata.schemaVersion ${declared.schemaVersion} does not match compiled ${parsed.schemaVersion}`,
    );
  }
  return { ...declared, ...parsed };
}

export function ontologyArtifactDirectory(root, assetId, version) {
  if (typeof root !== 'string' || !root.trim()) {
    fail(ONTOLOGY_LOAD_ERRORS.STORE_FAILED, 'ontology store root is required to materialize ONTOLOGY bytes');
  }
  return join(root, safeSegment(assetId), safeSegment(version));
}

export function ontologyArtifactPath(root, assetId, version) {
  return join(ontologyArtifactDirectory(root, assetId, version), ONTOLOGY_ARTIFACT_FILE);
}

function writeFileAtomic(file, bytes, { replace = false } = {}) {
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, bytes, { mode: 0o600 });
    // Windows 的 rename 不能覆盖已存在目标；仅 sidecar 记录允许替换（主内容不可变，由调用方前置校验）。
    if (replace && existsSync(file)) rmSync(file, { force: true });
    renameSync(tmp, file);
  } catch (error) {
    try { rmSync(tmp, { force: true }); } catch { /* 临时文件清理失败不改变判定 */ }
    fail(ONTOLOGY_LOAD_ERRORS.STORE_FAILED, `write ${file} failed: ${error?.message ?? String(error)}`);
  }
}

/**
 * 内容寻址原子落盘：`<root>/<assetId>/<version>/ontology.json` + `entry.json`（装载事实 sidecar）。
 * 同一 (assetId, version) 已存在且 digest 相同 → 幂等复用；digest 不同 → 拒绝（不可变，不覆盖）。
 */
export function writeOntologyArtifact(input = {}) {
  const { root, entry, bytes, loadedAt = new Date().toISOString(), sessionId = null, manifestDigest = null } = input;
  // 落盘边界再次校验（纵深防御）：上游校验被改动时也不会写未验签字节。
  const checked = assertOntologyBytes(entry, bytes);
  const directory = ontologyArtifactDirectory(root, entry.ref, entry.version);
  const file = join(directory, ONTOLOGY_ARTIFACT_FILE);
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
  } catch (error) {
    fail(ONTOLOGY_LOAD_ERRORS.STORE_FAILED, `create ontology store directory ${directory} failed: ${error?.message ?? String(error)}`);
  }
  let written = false;
  if (existsSync(file)) {
    let existing;
    try {
      existing = readFileSync(file);
    } catch (error) {
      fail(ONTOLOGY_LOAD_ERRORS.STORE_FAILED, `read existing ontology ${file} failed: ${error?.message ?? String(error)}`);
    }
    const existingDigest = digestOfBytes(existing);
    if (existingDigest !== checked.digest) {
      fail(
        ONTOLOGY_LOAD_ERRORS.STORE_CONFLICT,
        `ontology store already holds ${entry.ref}@${entry.version} with digest ${existingDigest}; refusing to overwrite with ${checked.digest} (content-addressed, immutable)`,
      );
    }
  } else {
    writeFileAtomic(file, bytes);
    written = true;
  }

  const record = {
    type: ONTOLOGY_ENTRY_TYPE,
    schemaVersion: checked.schemaVersion,
    assetId: entry.ref,
    version: entry.version,
    digest: checked.digest,
    contentDigest: checked.digest,
    sourceDigest: checked.sourceDigest,
    compilerVersion: checked.compilerVersion,
    toolRefs: checked.toolRefs,
    mediaType: checked.mediaType,
    size: checked.size,
    ...(sessionId ? { sessionId: String(sessionId) } : {}),
    ...(manifestDigest ? { sessionManifestDigest: String(manifestDigest) } : {}),
    loadedAt,
    path: file,
  };
  const recordFile = join(directory, ONTOLOGY_RECORD_FILE);
  writeFileAtomic(recordFile, Buffer.from(JSON.stringify(record, null, 2), 'utf8'), { replace: true });
  return {
    path: file,
    recordPath: recordFile,
    written,
    digest: checked.digest,
    size: checked.size,
    schemaVersion: checked.schemaVersion,
  };
}

/** 读取装载事实 sidecar（不存在/损坏返回 null，不抛：用于 provider 列目录）。 */
export function readOntologyRecord(root, { assetId, version } = {}) {
  try {
    const file = join(ontologyArtifactDirectory(root, assetId, version), ONTOLOGY_RECORD_FILE);
    if (!existsSync(file)) return null;
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 读取并校验已落盘 ONTOLOGY（provider 唯一读取入口）。
 * 重新校验 digest/size/schemaVersion 与 sidecar 记录；不信任目录名，损坏/被替换 → 抛错（不返回内容）。
 * @returns {object|null} 文件不存在返回 null。
 */
export function readOntologyArtifact(root, reference = {}) {
  const { assetId, version } = reference;
  const file = ontologyArtifactPath(root, assetId, version);
  if (!existsSync(file)) return null;
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch (error) {
    fail(ONTOLOGY_LOAD_ERRORS.STORE_FAILED, `read ontology ${file} failed: ${error?.message ?? String(error)}`);
  }
  const parsed = parseOntologyContent(bytes);
  const record = readOntologyRecord(root, { assetId, version });
  if (record) {
    if (typeof record.digest === 'string' && record.digest !== parsed.digest) {
      fail(ONTOLOGY_LOAD_ERRORS.DIGEST_MISMATCH, `stored ontology ${assetId}@${version} digest ${parsed.digest} does not match recorded ${record.digest}`);
    }
    if (typeof record.size === 'number' && record.size !== parsed.size) {
      fail(ONTOLOGY_LOAD_ERRORS.SIZE_MISMATCH, `stored ontology ${assetId}@${version} size ${parsed.size} does not match recorded ${record.size}`);
    }
    if (typeof record.schemaVersion === 'string' && record.schemaVersion && !supportsOntologySchemaVersion(record.schemaVersion)) {
      fail(ONTOLOGY_LOAD_ERRORS.SCHEMA_UNSUPPORTED, `stored ontology ${assetId}@${version} schemaVersion ${record.schemaVersion} is not supported`);
    }
    if (typeof record.schemaVersion === 'string' && record.schemaVersion && parsed.schemaVersion && record.schemaVersion !== parsed.schemaVersion) {
      fail(ONTOLOGY_LOAD_ERRORS.SCHEMA_UNSUPPORTED, `stored ontology ${assetId}@${version} compiled schemaVersion ${parsed.schemaVersion} does not match recorded ${record.schemaVersion}`);
    }
  }
  const schemaVersion = record?.schemaVersion ?? parsed.schemaVersion ?? null;
  if (!supportsOntologySchemaVersion(schemaVersion)) {
    fail(ONTOLOGY_LOAD_ERRORS.SCHEMA_UNSUPPORTED, `stored ontology ${assetId}@${version} has no supported schemaVersion`);
  }
  return {
    assetId,
    version,
    path: file,
    digest: parsed.digest,
    size: parsed.size,
    schemaVersion,
    sourceDigest: typeof record?.sourceDigest === 'string' ? record.sourceDigest : null,
    compilerVersion: typeof record?.compilerVersion === 'string' ? record.compilerVersion : null,
    toolRefs: Array.isArray(record?.toolRefs) ? record.toolRefs : [],
    mediaType: typeof record?.mediaType === 'string' ? record.mediaType : ONTOLOGY_ARTIFACT_MEDIA_TYPE,
    compiled: parsed.compiled,
  };
}

function safeReadDir(dir) {
  try {
    return existsSync(dir) && statSync(dir).isDirectory() ? readdirSync(dir) : [];
  } catch {
    return [];
  }
}

/** 列出已落盘 ONTOLOGY（确定性排序；仅列有 ontology.json 的版本目录）。 */
export function listOntologyArtifacts(root, options = {}) {
  if (typeof root !== 'string' || !root.trim()) return [];
  const maxAssets = Math.max(1, Number(options.maxAssets ?? 200) || 200);
  const maxVersions = Math.max(1, Number(options.maxVersions ?? 50) || 50);
  const found = [];
  for (const assetId of safeReadDir(root).slice(0, maxAssets)) {
    const assetDir = join(root, assetId);
    if (!safeReadDir(assetDir).length) continue;
    for (const version of safeReadDir(assetDir).slice(0, maxVersions)) {
      const file = join(assetDir, version, ONTOLOGY_ARTIFACT_FILE);
      if (!existsSync(file)) continue;
      found.push({ assetId, version, path: file });
    }
  }
  return found.sort((left, right) => `${left.assetId}@${left.version}`.localeCompare(`${right.assetId}@${right.version}`));
}
