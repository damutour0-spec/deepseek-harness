// 对象存储抽象（v3.1 §4.4）：本地目录实现；生产换 MinIO/S3 时保持 put/get 接口不变。
// 大内容（BuildArtifact 产物/评估结果/证据）走 objectUri + size + digest，Postgres 只存元数据。
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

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
