/**
 * CI / 本地 DSH 版本锁定断言（TC-GW-01 / TC-SEC-03）。
 *
 * 用法：
 *   DSH_VERSION=0.2.2-rc.1 node --import tsx scripts/assert-dsh-version.mjs  # PASS
 *   DSH_VERSION=0.2.1-rc.3 node --import tsx scripts/assert-dsh-version.mjs  # FAIL，提示更新 lock / 重跑升级回归
 *
 * 未提供 DSH_VERSION 时只校验 lock 文件格式并输出锁定版本（不伪造通过实际版本）。
 */
import { loadDshVersionLock, evaluateDshVersion } from '../src/dsh-version-policy.ts';

let lock;
try {
  lock = loadDshVersionLock();
} catch (error) {
  console.error(`[dsh-version] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

const actual = process.env.DSH_VERSION ?? process.env.DSH_ACTUAL_VERSION ?? '';
if (!actual) {
  console.log(`[dsh-version] lock=${lock.lockedVersion} upgradePolicy=${lock.upgradePolicy}`);
  console.log('[dsh-version] DSH_VERSION not provided; lock file format checked. Set DSH_VERSION to assert the installed runtime.');
  process.exit(0);
}

const decision = evaluateDshVersion(lock, actual);
if (!decision.allowed) {
  console.error(`[dsh-version] FAIL ${decision.reason}: actual=${decision.actualVersion} locked=${decision.lockedVersion}`);
  console.error('[dsh-version] 锁定版本变更必须显式更新 governance/config/dsh-version.lock，并按 TC-SEC-03 完成升级回归；禁止隐式漂移。');
  process.exit(1);
}
console.log(`[dsh-version] PASS ${decision.reason}: ${decision.actualVersion}`);

