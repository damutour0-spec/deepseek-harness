/**
 * ACX-A-TYPE-ONTOLOGY.RELEASE-CLOSURE：可消费 Release 的 ONTOLOGY 条目只引用
 * 不可变 Ontology 版本与 Digest。
 *
 * 编译 JSON（`ontology_spec.compiled_json`、`asset_artifact` COMPILED 字节、文件路径）
 * 是交付内容，不是 Release。只拿到编译文件、或拿不到精确版本时，不得记成 Release 条目。
 * 本模块不改旧 Digest，也不改 node-agent。
 */
import { assetError } from './assets/identity.js';

export const ONTOLOGY_COMPILED_FILE_NOT_RELEASE = 'ONT_COMPILED_FILE_NOT_RELEASE';

const IMMUTABLE_VERSION = /^\d+\.\d+\.\d+$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

const COMPILED_FILE_KEYS = new Set([
  'compiledjson',
  'inlinejson',
  'compiledfile',
  'compiledbytes',
  'filepath',
  'artifactpath',
  'artifactid',
  'bytes',
  'file',
  'path',
]);

export interface OntologyReleaseBinding {
  assetId: string;
  assetVersionId: string;
  version: string;
  digest: string;
}

function keyOf(name: string): string {
  return name.toLowerCase().replace(/[_-]/g, '');
}

function versionIdOf(reference: unknown): string {
  if (!reference || typeof reference !== 'object' || Array.isArray(reference)) return '';
  const record = reference as Record<string, unknown>;
  const raw = record.versionId ?? record.assetVersionId;
  return typeof raw === 'string' ? raw.trim() : '';
}

function compiledFileKeys(reference: Record<string, unknown>): string[] {
  return Object.keys(reference).filter((name) => COMPILED_FILE_KEYS.has(keyOf(name)));
}

/**
 * 引用本身就是编译文件（JSON 正文、文件路径、artifact id），且没有精确版本 id。
 * `compiledDigest` 只是摘要字符串，不是文件，不在此列。
 */
export function isCompiledFileOnlyReference(reference: unknown): boolean {
  if (typeof reference === 'string') {
    const trimmed = reference.trim();
    if (!trimmed) return false;
    return /\.json$/i.test(trimmed) || trimmed.includes('/') || trimmed.includes('\\');
  }
  if (!reference || typeof reference !== 'object' || Array.isArray(reference)) return false;
  const record = reference as Record<string, unknown>;
  if (versionIdOf(record)) return false;
  if (compiledFileKeys(record).length > 0) return true;
  return typeof record.schemaVersion === 'string' && Array.isArray(record.objects);
}

export function rejectCompiledFileAsRelease(reference: unknown): void {
  if (!isCompiledFileOnlyReference(reference)) return;
  const record = reference && typeof reference === 'object' && !Array.isArray(reference)
    ? reference as Record<string, unknown>
    : null;
  throw assetError(
    422,
    ONTOLOGY_COMPILED_FILE_NOT_RELEASE,
    'a compiled JSON file is not a Release entry; cite an immutable ontology version and digest',
    record
      ? { keys: compiledFileKeys(record) }
      : { reference: typeof reference === 'string' ? reference.trim().slice(0, 200) : null },
  );
}

/**
 * 已解析的冻结版本 → Release 条目身份。Digest 取不可变 `content_digest`
 * （与 compiledDigest 相同）。不把编译 JSON 放进条目。
 */
export function bindOntologyReleaseEntry(input: {
  assetId: string;
  assetVersionId: string;
  version: string;
  digest: string;
  lifecycleState: string | null;
}): OntologyReleaseBinding {
  const version = String(input.version ?? '').trim();
  const digest = String(input.digest ?? '').trim();
  const assetVersionId = String(input.assetVersionId ?? '').trim();
  if (!assetVersionId || !IMMUTABLE_VERSION.test(version) || /^(latest|stable)$/i.test(version) || !DIGEST.test(digest)) {
    throw assetError(422, 'ONT_MANIFEST_ENTRY_INVALID', 'an ONTOLOGY release entry requires an immutable version and digest', {
      assetVersionId: assetVersionId || null,
      version: version || null,
      digest: digest || null,
    });
  }
  if (input.lifecycleState !== 'PUBLISHED') {
    throw assetError(422, 'ONT_MANIFEST_ENTRY_INVALID', `${assetVersionId} must be a published ontology version before it can enter a consumable Release`, {
      assetVersionId,
      version,
      lifecycleState: input.lifecycleState,
    });
  }
  return {
    assetId: input.assetId,
    assetVersionId,
    version,
    digest,
  };
}
