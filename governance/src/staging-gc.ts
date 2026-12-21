// ITEM 105 / ACX-A-REL-03 后续：清理没有被任何指针或记录引用的 `staging.*` 对象。
//
// 边界：
//   - 只处理本地 file:// 对象目录（storage.ts 的 createFileObjectStore）；MinIO/S3 等生产对象
//     存储没有在本仓库实现，本模块不声称支持。
//   - 只翻查文件名符合 `staging.<32 位小写十六进制>` 的普通文件；符号链接、目录和其他名字一律跳过。
//   - 默认保守：dryRun 默认 true（只报告不删除）；只考虑 mtime 早于 minAgeSeconds（默认 3600 秒）
//     的暂存对象；每次 apply 最多删除 maxBatch（默认 100）个。
//   - 引用保护：删除每个候选前都会在同一数据库连接里重新查 `artifact_release_pointer` 与
//     `skill_bundle` 的 object_uri。任一表缺失或查询失败都按失败关闭处理，不继续删除。
//   - 并发：apply 期间用 Postgres advisory lock 串行化多个 GC 调用；删除前重新 lstat 核对
//     mtime/size 未变化，并用 unlink 的 ENOENT 处理被其他运行先删掉的情况。
//   - 审计：apply 运行结束向 `authz_log` 追加一条 INSERT（遵循 v75 只 INSERT 约定）；dry-run
//     不写库、不写审计。
//   - 本模块不消费 release.CONSUMABLE，不改发布指针、不动 release/outbox/lifecycle 语义，
//     也不把对象标成可消费。
import { existsSync, lstatSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { Pool, PoolClient } from 'pg';
import { STAGING_PREFIX, storageRoot } from './storage.js';

export const STAGING_GC_DEFAULT_MIN_AGE_SECONDS = 3600;
export const STAGING_GC_DEFAULT_MAX_BATCH = 100;
export const STAGING_GC_MAX_BATCH_LIMIT = 1000;
export const STAGING_GC_AUDIT_ACTION = 'staging.gc';
export const STAGING_GC_SYSTEM_REASON = 'item-105-staging-gc';
export const STAGING_GC_ADVISORY_LOCK_KEY = 105105001;
// storage.ts 的 putStaging 固定生成 `staging.${randomBytes(16).toString('hex')}`。
// 只匹配这一形状，避免误碰 staging.backup、staging.notes 等运维文件。
export const STAGING_FILE_PATTERN = new RegExp(`^${STAGING_PREFIX.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[0-9a-f]{32}$`);

// 当前 schema 里所有持有 object_uri 的表。新增这类表时必须先加到这里，否则 GC 会漏保护。
export const STAGING_GC_REFERENCE_TABLES = ['artifact_release_pointer', 'skill_bundle'] as const;

export interface StagingGcOptions {
  /** 对象目录；默认与 storage.ts 的 createFileObjectStore 使用同一个 STORAGE_DIR。 */
  root?: string;
  /** 暂存对象至少要比现在早多少秒才可清理。默认 3600 秒。 */
  minAgeSeconds?: number;
  /** 单次 apply 最多删除多少个对象。默认 100，上限 1000。 */
  maxBatch?: number;
  /** 默认 true（只报告不删除）；只有显式 false 才删除。 */
  dryRun?: boolean;
  /** authz_log.user_id；默认 STAGING_GC_ACTOR 或 system:staging-gc。 */
  actor?: string;
  /** 测试用的当前时间。 */
  now?: Date;
}

export interface StagingGcReport {
  mode: 'dry-run' | 'apply';
  root: string;
  minAgeSeconds: number;
  maxBatch: number;
  actor: string;
  cutoff: string;
  scannedStagingFiles: number;
  eligibleOldEnough: number;
  tooRecent: number;
  referenced: number;
  skippedChanged: number;
  vanished: number;
  deleted: string[];
  wouldDelete: string[];
  truncated: boolean;
  auditRecorded: boolean;
  errors: string[];
}

interface StagingCandidate {
  name: string;
  path: string;
  uri: string;
  mtimeMs: number;
  size: number;
}

function normalizeOptions(options: StagingGcOptions) {
  const minAgeSeconds = options.minAgeSeconds ?? STAGING_GC_DEFAULT_MIN_AGE_SECONDS;
  if (typeof minAgeSeconds !== 'number' || !Number.isFinite(minAgeSeconds) || minAgeSeconds < 0) {
    throw new Error('minAgeSeconds must be a finite number >= 0');
  }
  const maxBatch = options.maxBatch ?? STAGING_GC_DEFAULT_MAX_BATCH;
  if (!Number.isInteger(maxBatch) || maxBatch < 1 || maxBatch > STAGING_GC_MAX_BATCH_LIMIT) {
    throw new Error(`maxBatch must be an integer between 1 and ${STAGING_GC_MAX_BATCH_LIMIT}`);
  }
  const dryRun = options.dryRun ?? true;
  if (typeof dryRun !== 'boolean') throw new Error('dryRun must be a boolean');
  const nowMs = options.now ? options.now.getTime() : Date.now();
  if (!Number.isFinite(nowMs)) throw new Error('now must be a valid Date');
  const root = resolve(options.root ?? storageRoot());
  const actor = (options.actor ?? process.env.STAGING_GC_ACTOR ?? 'system:staging-gc').trim() || 'system:staging-gc';
  return { minAgeSeconds, maxBatch, dryRun, nowMs, root, actor };
}

function assertExistingDirectory(root: string): void {
  if (!existsSync(root)) throw new Error(`storage root does not exist: ${root}`);
  let stat;
  try {
    stat = statSync(root);
  } catch (error: any) {
    throw new Error(`storage root is not accessible: ${root} (${error?.message ?? error})`);
  }
  if (!stat.isDirectory()) throw new Error(`storage root is not a directory: ${root}`);
}

async function isStagingUriReferenced(client: PoolClient, uri: string): Promise<boolean> {
  // 表名来自固定常量，不拼接外部输入。表缺失或查询失败会让异常向上冒泡，调用方不再删除任何对象。
  for (const table of STAGING_GC_REFERENCE_TABLES) {
    const { rows } = await client.query(`SELECT 1 FROM ${table} WHERE object_uri = $1 LIMIT 1`, [uri]);
    if (rows[0]) return true;
  }
  return false;
}

/**
 * 清理未被引用的过期 `staging.*` 对象。默认 dryRun=true；只有调用方显式传 dryRun:false 才删除。
 * 返回值中的 deleted / wouldDelete 是 `file://` URI 列表。
 */
export async function runStagingGc(pool: Pool, options: StagingGcOptions = {}): Promise<StagingGcReport> {
  const { minAgeSeconds, maxBatch, dryRun, nowMs, root, actor } = normalizeOptions(options);
  assertExistingDirectory(root);
  const cutoffMs = nowMs - minAgeSeconds * 1000;
  const report: StagingGcReport = {
    mode: dryRun ? 'dry-run' : 'apply',
    root,
    minAgeSeconds,
    maxBatch,
    actor,
    cutoff: new Date(cutoffMs).toISOString(),
    scannedStagingFiles: 0,
    eligibleOldEnough: 0,
    tooRecent: 0,
    referenced: 0,
    skippedChanged: 0,
    vanished: 0,
    deleted: [],
    wouldDelete: [],
    truncated: false,
    auditRecorded: false,
    errors: [],
  };

  const candidates: StagingCandidate[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isFile() || !STAGING_FILE_PATTERN.test(entry.name)) continue;
    report.scannedStagingFiles += 1;
    const path = join(root, entry.name);
    let stat;
    try {
      stat = lstatSync(path);
    } catch (error: any) {
      if (error?.code === 'ENOENT') continue;
      throw error;
    }
    if (!stat.isFile()) continue;
    if (stat.mtimeMs > cutoffMs) {
      report.tooRecent += 1;
      continue;
    }
    candidates.push({
      name: entry.name,
      path,
      uri: `file://${path}`,
      mtimeMs: stat.mtimeMs,
      size: stat.size,
    });
  }
  candidates.sort((a, b) => (a.mtimeMs - b.mtimeMs) || a.name.localeCompare(b.name));
  report.eligibleOldEnough = candidates.length;

  let auditError: Error | null = null;
  const client = await pool.connect();
  let locked = false;
  try {
    if (!dryRun) {
      await client.query('SELECT pg_advisory_lock($1::bigint)', [STAGING_GC_ADVISORY_LOCK_KEY]);
      locked = true;
    }
    const processedCount = () => report.deleted.length + report.wouldDelete.length;
    for (const candidate of candidates) {
      if (processedCount() >= maxBatch) {
        report.truncated = true;
        break;
      }
      // 先重新核对文件状态，再紧接着查引用；任何一步发现变化都保留对象。
      let stat;
      try {
        stat = lstatSync(candidate.path);
      } catch (error: any) {
        if (error?.code === 'ENOENT') {
          report.vanished += 1;
          continue;
        }
        throw error;
      }
      if (!stat.isFile()
        || stat.mtimeMs !== candidate.mtimeMs
        || stat.size !== candidate.size
        || stat.mtimeMs > cutoffMs) {
        report.skippedChanged += 1;
        continue;
      }
      if (await isStagingUriReferenced(client, candidate.uri)) {
        report.referenced += 1;
        continue;
      }
      if (dryRun) {
        report.wouldDelete.push(candidate.uri);
        continue;
      }
      try {
        unlinkSync(candidate.path);
        report.deleted.push(candidate.uri);
      } catch (error: any) {
        if (error?.code === 'ENOENT') {
          report.vanished += 1;
        } else {
          report.errors.push(`${candidate.name}: ${error?.message ?? error}`);
        }
      }
    }
    if (!dryRun) {
      const scope = {
        systemReason: STAGING_GC_SYSTEM_REASON,
        minAgeSeconds,
        maxBatch,
        scannedStagingFiles: report.scannedStagingFiles,
        eligibleOldEnough: report.eligibleOldEnough,
        tooRecent: report.tooRecent,
        referenced: report.referenced,
        skippedChanged: report.skippedChanged,
        vanished: report.vanished,
        deletedCount: report.deleted.length,
        deletedFiles: report.deleted.map((uri) => basename(uri.replace(/^file:\/\//, ''))),
        truncated: report.truncated,
        errors: report.errors,
      };
      try {
        await client.query(
          'INSERT INTO authz_log (user_id,resource,action,data_scope,allowed) VALUES ($1,$2,$3,$4,true)',
          [actor, 'staging:gc', STAGING_GC_AUDIT_ACTION, JSON.stringify(scope)],
        );
        report.auditRecorded = true;
      } catch (error: any) {
        auditError = error instanceof Error ? error : new Error(String(error));
        report.errors.push(`audit: ${auditError.message}`);
      }
    }
  } finally {
    if (locked) {
      try {
        await client.query('SELECT pg_advisory_unlock($1::bigint)', [STAGING_GC_ADVISORY_LOCK_KEY]);
      } catch {
        // 连接若已断开，advisory lock 由后端随会话释放。
      }
    }
    client.release();
  }
  if (auditError) {
    const wrapped = new Error(`staging GC audit insert failed: ${auditError.message}`) as Error & { report: StagingGcReport };
    wrapped.report = report;
    throw wrapped;
  }
  return report;
}
