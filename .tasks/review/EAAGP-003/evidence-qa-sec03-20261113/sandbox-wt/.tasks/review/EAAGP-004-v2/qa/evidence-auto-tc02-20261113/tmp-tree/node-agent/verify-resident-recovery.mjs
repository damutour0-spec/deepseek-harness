// 验证 supervisor 对子进程异常退出的自动恢复；不替代注销或整机重启验收。
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const stateFile = resolve(process.argv[2] ?? '.runtime/node-agent-resident-state.json');
const timeoutMs = Number(process.env.RECOVERY_TIMEOUT_MS ?? 90000);
const wait = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms));
const readState = () => JSON.parse(readFileSync(stateFile, 'utf8'));
const initial = readState();
if (!initial.childPid) throw new Error('resident has no running child');
if (process.platform !== 'win32') throw new Error('this recovery check currently supports Windows only');
const killed = spawnSync('taskkill', ['/pid', String(initial.childPid), '/T', '/F'], { encoding: 'utf8' });
if (killed.status !== 0) throw new Error(`failed to stop child: ${killed.stderr || killed.stdout}`);
const deadline = Date.now() + timeoutMs;
while (Date.now() < deadline) {
  await wait(1000);
  if (!existsSync(stateFile)) continue;
  const state = readState();
  if (state.childPid && state.childPid !== initial.childPid) {
    try { process.kill(state.childPid, 0); } catch { continue; }
    const report = { recovered: true, supervisorPid: state.supervisorPid, oldChildPid: initial.childPid, newChildPid: state.childPid, observedAt: new Date().toISOString() };
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
  }
}
throw new Error(`child did not recover within ${timeoutMs}ms`);
