#!/usr/bin/env node
/**
 * ITEM 105 / ACX-A-REL-03 后续：安全清理未被引用的 `staging.*` 暂存对象（本地 file:// 目录）。
 *
 * 默认 dry-run：只列出会被清理的对象，不删除、不写审计。必须显式传 --apply 才删除。
 * 只删除同时满足以下条件的普通文件：
 *   - 文件名是 `staging.<32 位小写十六进制>`；
 *   - mtime 早于 --min-age-seconds（默认 3600 秒）；
 *   - 在删除前一刻重新查询 `artifact_release_pointer` 和 `skill_bundle`，两边都没有引用该 object_uri。
 * 每次 --apply 最多删除 --max-batch（默认 100，最大 1000）个；删除完成后向 authz_log 追加一条 INSERT 审计。
 *
 * 运行（在 governance/ 下）：
 *   DATABASE_URL=postgres://... STORAGE_DIR=/path/to/storage \
 *     node --import tsx scripts/staging-gc.mjs --dry-run
 *   DATABASE_URL=postgres://... STORAGE_DIR=/path/to/storage \
 *     node --import tsx scripts/staging-gc.mjs --apply --min-age-seconds=3600 --max-batch=100
 *
 * 安全前提：
 *   - 仅适用于本地文件存储（storage.ts 的 createFileObjectStore）。生产 MinIO/S3 对象存储尚未实现，
 *     本脚本不声称支持，也不要在生产直接跑；先在隔离环境用 dry-run 核对。
 *   - STORAGE_DIR/--root 必须指向治理面实际使用的对象目录；指向错误目录不会识别出被引用对象，
 *     可能误删另一个目录中的文件。
 *   - 需要已应用 v74（artifact_release_pointer）和 v31（skill_bundle）等 schema；缺表时失败关闭、不删除。
 *   - 不消费 release.CONSUMABLE，不改发布指针，不改 release/outbox/lifecycle 语义。
 */
import { Pool } from 'pg';
import {
  STAGING_GC_DEFAULT_MAX_BATCH,
  STAGING_GC_DEFAULT_MIN_AGE_SECONDS,
  STAGING_GC_MAX_BATCH_LIMIT,
  runStagingGc,
} from '../src/staging-gc.ts';

function usage() {
  return [
    'usage: node --import tsx scripts/staging-gc.mjs [--dry-run|--apply]',
    '       [--min-age-seconds=N] [--max-batch=N] [--actor=ID] [--root=DIR]',
    `defaults: --dry-run, --min-age-seconds=${STAGING_GC_DEFAULT_MIN_AGE_SECONDS}, --max-batch=${STAGING_GC_DEFAULT_MAX_BATCH}`,
  ].join(' ');
}

function parseInteger(name, raw, { min, max }) {
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be an integer`);
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function parseArgs(argv) {
  const options = {
    dryRun: true,
    minAgeSeconds: STAGING_GC_DEFAULT_MIN_AGE_SECONDS,
    maxBatch: STAGING_GC_DEFAULT_MAX_BATCH,
    actor: undefined,
    root: undefined,
  };
  let modeFlag = null;
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      console.log(usage());
      process.exit(0);
    }
    if (arg === '--dry-run' || arg === '--apply') {
      if (modeFlag && modeFlag !== arg) throw new Error('choose only one of --dry-run or --apply');
      modeFlag = arg;
      options.dryRun = arg === '--dry-run';
      continue;
    }
    const separator = arg.indexOf('=');
    if (!arg.startsWith('--') || separator < 0) throw new Error(`unknown argument: ${arg}`);
    const key = arg.slice(0, separator);
    const value = arg.slice(separator + 1);
    if (key === '--min-age-seconds') {
      options.minAgeSeconds = parseInteger(key, value, { min: 0, max: 10 * 365 * 24 * 3600 });
    } else if (key === '--max-batch') {
      options.maxBatch = parseInteger(key, value, { min: 1, max: STAGING_GC_MAX_BATCH_LIMIT });
    } else if (key === '--actor') {
      if (!value.trim()) throw new Error('--actor must not be empty');
      options.actor = value.trim();
    } else if (key === '--root') {
      if (!value.trim()) throw new Error('--root must not be empty');
      options.root = value;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required');
  const pool = new Pool({ connectionString, max: 1 });
  try {
    const report = await runStagingGc(pool, options);
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await pool.end().catch(() => {});
  }
}

main().catch((error) => {
  console.error(`[staging-gc] ${error instanceof Error ? error.message : String(error)}`);
  if (error && error.report) console.error(JSON.stringify(error.report, null, 2));
  process.exit(1);
});
