// 对象存储抽象（v3.1 §4.4）：本地目录实现；生产换 MinIO/S3 时保持 put/get 接口不变。
// 大内容（BuildArtifact 产物/评估结果/证据）走 objectUri + size + digest，Postgres 只存元数据。
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

const ROOT = process.env.STORAGE_DIR ?? join(process.cwd(), 'storage');

function keyToPath(key: string): string {
  const safe = key.replace(/[^a-zA-Z0-9._-]/g, '_');
  return join(ROOT, safe);
}

export interface StoredObject {
  uri: string;
  size: number;
  digest: string;
}

export function putObject(key: string, data: string | Buffer): StoredObject {
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  const digest = 'sha256:' + createHash('sha256').update(buf).digest('hex');
  mkdirSync(ROOT, { recursive: true });
  const path = keyToPath(key);
  writeFileSync(path, buf);
  return { uri: `file://${path}`, size: buf.length, digest };
}

export function getObject(uri: string): Buffer | null {
  const path = uri.replace(/^file:\/\//, '');
  return existsSync(path) ? readFileSync(path) : null;
}

export const STAGING_PREFIX = 'staging.';

export interface StagingClaim {
  uri: string;
  size: number;
  digest: string;
}

/** 暂存读写。发布指针不引用 putStaging 返回的 uri，直到调用方回读校验通过并另行提交指针。 */
export interface ObjectStore {
  putStaging(bytes: Buffer): StagingClaim;
  readBack(uri: string): Buffer | null;
  remove(uri: string): void;
}

export function storageRoot(): string {
  return process.env.STORAGE_DIR ?? ROOT;
}

function pathInsideRoot(uri: string, root: string): string | null {
  if (!uri.startsWith('file://')) return null;
  const resolved = resolve(uri.slice('file://'.length));
  const rel = relative(resolve(root), resolved);
  if (rel.startsWith('..') || isAbsolute(rel)) return null;
  return resolved;
}

/** 本地目录上的暂存实现。键是一次性的，不按 Digest 覆盖已经可能被指针引用的对象。 */
export function createFileObjectStore(root = storageRoot()): ObjectStore {
  const rootResolved = resolve(root);
  return {
    putStaging(bytes: Buffer): StagingClaim {
      const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
      mkdirSync(rootResolved, { recursive: true });
      const path = join(rootResolved, `${STAGING_PREFIX}${randomBytes(16).toString('hex')}`);
      writeFileSync(path, bytes);
      return { uri: `file://${path}`, size: bytes.length, digest };
    },
    readBack(uri: string): Buffer | null {
      const path = pathInsideRoot(uri, rootResolved);
      return path && existsSync(path) ? readFileSync(path) : null;
    },
    remove(uri: string): void {
      const path = pathInsideRoot(uri, rootResolved);
      if (path && existsSync(path)) unlinkSync(path);
    },
  };
}
