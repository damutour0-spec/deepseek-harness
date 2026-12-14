// ACX-A-REL-03：外部字节先写入暂存，回读核对 Digest 与大小，再单独提交可消费发布指针。
// 对象 put/get 不进入 GAPA-R3-01 的数据库事务，也不调用生命周期事实写入。
// release.CONSUMABLE 只说明这条指针已核对。生产消费方还没接线，由 ACX-A-REL-02 和后续发布路径接入。
// 本模块不改 package_release 的状态词，也不把运行时装载当成已经可消费。
import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { digestContent } from './compiler.js';
import { createFileObjectStore, type ObjectStore } from './storage.js';

export const ARTIFACT_RELEASE_CONSUMABLE = 'release.CONSUMABLE';

export interface VerifiedObject {
  uri: string;
  size: number;
  digest: string;
}

export interface ArtifactReleasePointer {
  id: string;
  idempotencyKey: string;
  versionIds: string[];
  versionSetDigest: string;
  contentDigest: string;
  sizeBytes: number;
  objectUri: string;
  payloadDigest: string;
  releaseState: typeof ARTIFACT_RELEASE_CONSUMABLE;
}

export interface PublishArtifactReleaseInput {
  idempotencyKey: string;
  versionIds: string[];
  bytes: Buffer;
  store?: ObjectStore;
}

function fail(status: number, code: string, message: string): never {
  throw { status, code, message };
}

function sha256(bytes: Buffer): string {
  return 'sha256:' + createHash('sha256').update(bytes).digest('hex');
}

function normalizeKey(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) fail(400, 'ARTIFACT_IDEMPOTENCY_KEY_REQUIRED', 'an idempotency key is required');
  const key = value.trim();
  if (key.length > 512) fail(400, 'ARTIFACT_IDEMPOTENCY_KEY_REQUIRED', 'an idempotency key is required');
  return key;
}

function normalizeVersionIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) fail(400, 'ARTIFACT_VERSION_SET_REQUIRED', 'a version set is required');
  const ids = value.map((item) => {
    if (typeof item !== 'string' || !item.trim()) fail(400, 'ARTIFACT_VERSION_SET_REQUIRED', 'a version set is required');
    return item.trim();
  });
  return [...new Set(ids)].sort();
}

function releaseIdFor(idempotencyKey: string): string {
  return 'arp.' + createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 32);
}

function samePayload(row: any, versionIds: string[], digest: string, size: number): boolean {
  return row.version_set_digest === digestContent(versionIds)
    && row.content_digest === digest
    && Number(row.size_bytes) === size;
}

function mapRelease(row: any): ArtifactReleasePointer {
  const versionIds = Array.isArray(row.version_ids) ? row.version_ids.map((item: unknown) => String(item)) : [];
  return {
    id: row.id,
    idempotencyKey: row.idempotency_key,
    versionIds,
    versionSetDigest: row.version_set_digest,
    contentDigest: row.content_digest,
    sizeBytes: Number(row.size_bytes),
    objectUri: row.object_uri,
    payloadDigest: row.payload_digest,
    releaseState: ARTIFACT_RELEASE_CONSUMABLE,
  };
}

function safeRemove(store: ObjectStore, uri: string) {
  try { store.remove(uri); } catch { /* 未被指针引用的暂存可以留下；不得反过来留下指针。 */ }
}

async function deleteIfUnreferenced(pool: Pool, store: ObjectStore, uri: string) {
  const referenced = await pool.query('SELECT 1 FROM artifact_release_pointer WHERE object_uri=$1 LIMIT 1', [uri]);
  if (!referenced.rows[0]) safeRemove(store, uri);
}

/**
 * 写入未被发布指针引用的暂存键，再回读。内存中的摘要不能代替回读。
 * 任一核对失败都删除这次暂存，并且不返回可被指针引用的 uri。
 */
export function stageAndVerifyArtifactBytes(bytes: Buffer, store?: ObjectStore): VerifiedObject {
  const active = store ?? createFileObjectStore();
  if (!Buffer.isBuffer(bytes)) fail(400, 'ARTIFACT_BYTES_REQUIRED', 'artifact bytes are required');
  let staged: { uri: string; size: number; digest: string };
  try {
    staged = active.putStaging(bytes);
  } catch {
    fail(502, 'ARTIFACT_STORAGE_FAILED', 'artifact bytes were not stored');
  }
  let read: Buffer | null;
  try {
    read = active.readBack(staged.uri);
  } catch {
    safeRemove(active, staged.uri);
    fail(502, 'ARTIFACT_STORAGE_FAILED', 'artifact bytes could not be read back');
  }
  if (!read) {
    safeRemove(active, staged.uri);
    fail(409, 'ARTIFACT_VERIFY_FAILED', 'staged artifact is missing');
  }
  const digest = sha256(read);
  const size = read.length;
  const intended = sha256(bytes);
  if (digest !== intended || size !== bytes.length || digest !== staged.digest || size !== staged.size) {
    safeRemove(active, staged.uri);
    fail(409, 'ARTIFACT_VERIFY_FAILED', 'staged artifact digest or size does not match the bytes read back');
  }
  return { uri: staged.uri, size, digest };
}

/**
 * 同一幂等键加同一版本集合与 Digest 返回第一次的 Release。
 * 同键不同载荷拒绝，不覆盖已提交指针。
 * 存储失败、回读失败或指针事务失败时，不留下 release.CONSUMABLE 指针。
 * 返回的 release.CONSUMABLE 还不是生产消费入口；消费接线留给 ACX-A-REL-02。
 */
export async function publishVerifiedArtifactRelease(pool: Pool, input: PublishArtifactReleaseInput): Promise<{ release: ArtifactReleasePointer; replayed: boolean }> {
  const idempotencyKey = normalizeKey(input.idempotencyKey);
  const versionIds = normalizeVersionIds(input.versionIds);
  if (!Buffer.isBuffer(input.bytes)) fail(400, 'ARTIFACT_BYTES_REQUIRED', 'artifact bytes are required');
  const store = input.store ?? createFileObjectStore();
  const candidateDigest = sha256(input.bytes);
  const candidateSize = input.bytes.length;

  const existing = await pool.query('SELECT * FROM artifact_release_pointer WHERE idempotency_key=$1', [idempotencyKey]);
  if (existing.rows[0]) {
    if (samePayload(existing.rows[0], versionIds, candidateDigest, candidateSize)) {
      return { release: mapRelease(existing.rows[0]), replayed: true };
    }
    fail(409, 'ARTIFACT_RELEASE_IDEMPOTENCY_CONFLICT', 'the idempotency key was already used for a different version set or digest');
  }

  const verified = stageAndVerifyArtifactBytes(input.bytes, store);
  const versionSetDigest = digestContent(versionIds);
  const payloadDigest = digestContent({ versionIds, contentDigest: verified.digest, size: verified.size });
  const id = releaseIdFor(idempotencyKey);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO artifact_release_pointer
         (id, idempotency_key, version_ids, version_set_digest, content_digest, size_bytes, object_uri, payload_digest, release_state)
       VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9)
       RETURNING *`,
      [id, idempotencyKey, JSON.stringify(versionIds), versionSetDigest, verified.digest, verified.size, verified.uri, payloadDigest, ARTIFACT_RELEASE_CONSUMABLE],
    );
    await client.query('COMMIT');
    return { release: mapRelease(inserted.rows[0]), replayed: false };
  } catch (error: any) {
    await client.query('ROLLBACK').catch(() => {});
    if (error?.code === '23505') {
      const winner = await pool.query('SELECT * FROM artifact_release_pointer WHERE idempotency_key=$1', [idempotencyKey]);
      if (winner.rows[0] && samePayload(winner.rows[0], versionIds, verified.digest, verified.size)) {
        if (winner.rows[0].object_uri !== verified.uri) await deleteIfUnreferenced(pool, store, verified.uri);
        return { release: mapRelease(winner.rows[0]), replayed: true };
      }
      await deleteIfUnreferenced(pool, store, verified.uri);
      fail(409, 'ARTIFACT_RELEASE_IDEMPOTENCY_CONFLICT', 'the idempotency key was already used for a different version set or digest');
    }
    await deleteIfUnreferenced(pool, store, verified.uri);
    fail(500, 'ARTIFACT_RELEASE_COMMIT_FAILED', 'the release pointer was not committed');
  } finally {
    client.release();
  }
}
