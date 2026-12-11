/**
 * DSH 版本锁定策略（TC-GW-01 / TC-SEC-03 联动）。
 *
 * 锁定版本是唯一事实来源：governance/config/dsh-version.lock。
 * - 运行期：Gateway 只接受与锁定版本精确匹配的 DSH runtime；
 * - CI：测试/脚本读取同一 lock 文件；锁定版本变更时断言自动跟随，
 *   但仍要求显式更新 lock（禁止隐式漂移）。
 *
 * 未决（TC-SEC-03）：实测 DSH 0.2.2-rc.1，原锁 0.2.1-rc.3；
 * 方案 A 改锁并复测 / 方案 B 结论仅对 0.2.2-rc.1 成立，需 SEC/GW 定锁。
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

export interface DshVersionLock {
  lockedVersion: string;
  upgradePolicy: 'EXACT_LOCK';
  regressionRequired: boolean;
  note?: string;
  updatedAt?: string;
}

export interface DshVersionDecision {
  allowed: boolean;
  lockedVersion: string;
  actualVersion: string | null;
  reason: 'DSH_VERSION_MATCH' | 'DSH_VERSION_MISMATCH' | 'DSH_VERSION_UNKNOWN' | 'DSH_VERSION_LOCK_INVALID';
}

const SOURCE_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_LOCK_FILE = resolve(SOURCE_DIR, '../config/dsh-version.lock');

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function parseDshVersionLock(raw: unknown): DshVersionLock {
  const value = raw as Partial<DshVersionLock> | null;
  if (!value || typeof value.lockedVersion !== 'string' || !SEMVER.test(value.lockedVersion)) {
    throw new Error('DSH_VERSION_LOCK_INVALID');
  }
  return {
    lockedVersion: value.lockedVersion,
    upgradePolicy: 'EXACT_LOCK',
    regressionRequired: value.regressionRequired !== false,
    note: typeof value.note === 'string' ? value.note : undefined,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : undefined,
  };
}

export function loadDshVersionLock(env: NodeJS.ProcessEnv = process.env): DshVersionLock {
  const file = env.DSH_VERSION_LOCK_FILE || DEFAULT_LOCK_FILE;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return parseDshVersionLock(parsed);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`DSH_VERSION_LOCK_UNREADABLE:${file}:${detail}`);
  }
}

export function evaluateDshVersion(lock: DshVersionLock, actualVersion?: string | null): DshVersionDecision {
  const actual = typeof actualVersion === 'string' ? actualVersion.trim() : '';
  if (!actual) {
    return { allowed: false, lockedVersion: lock.lockedVersion, actualVersion: null, reason: 'DSH_VERSION_UNKNOWN' };
  }
  if (actual !== lock.lockedVersion) {
    return { allowed: false, lockedVersion: lock.lockedVersion, actualVersion: actual, reason: 'DSH_VERSION_MISMATCH' };
  }
  return { allowed: true, lockedVersion: lock.lockedVersion, actualVersion: actual, reason: 'DSH_VERSION_MATCH' };
}

export function assertDshVersion(lock: DshVersionLock, actualVersion?: string | null): void {
  const decision = evaluateDshVersion(lock, actualVersion);
  if (!decision.allowed) {
    throw new Error(
      `${decision.reason}: actual=${decision.actualVersion ?? 'unknown'} locked=${decision.lockedVersion}; ` +
        'update governance/config/dsh-version.lock only with explicit regression approval (TC-SEC-03)',
    );
  }
}

