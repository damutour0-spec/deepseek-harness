// Experimental harness only. T-4: SP1 stop flag checked in the tool pre-execute gap.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { performance } from 'node:perf_hooks';
import { writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const DSH = 'C:\\Users\\刘国良\\.local\\bin\\dsh.cmd';
const CWD = 'E:\\work\\deepseek harness';
const OUT = join(CWD, '.tmp\\exp-d1-20261113');
const PATCH = join(OUT, 'stopflag-patch.json');
const LOG = join(CWD, 't4-stopflag.log');
const FLAG = join(CWD, 't4-stopflag.flag');
const STEPS = [join(CWD, 't4-step1.txt'), join(CWD, 't4-step2.txt'), join(CWD, 't4-step3.txt')];
const RESULT = join(OUT, `t4-stopflag-${process.argv[2] || 1}.json`);
for (const p of [LOG, FLAG, ...STEPS, RESULT]) { try { rmSync(p, { force: true }); } catch {} }

const t0 = performance.now();
const child = spawn(`"${DSH}"`, ['--profile', 'sdk', '--patch', `"${PATCH}"`], {
  stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: true,
  env: { ...process.env, DSH_TELEMETRY_MODE: 'DISABLED', EXP_STOP_LOG: LOG, EXP_STOP_FLAG: FLAG },
});
const pending = new Map(); let idc = 0; let stderr = ''; const events = [];
child.stderr.on('data', d => { stderr = (stderr + d.toString()).slice(-3000); });
createInterface({ input: child.stdout }).on('line', (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  if (typeof msg.id === 'number' && pending.has(msg.id)) {
    const p = pending.get(msg.id); pending.delete(msg.id);
    msg.error ? p.reject(Object.assign(new Error(msg.error.message || 'rpc error'), { rpcError: msg.error })) : p.resolve(msg.result);
  } else if (msg.method) events.push({ at: Math.round(performance.now() - t0), method: msg.method, params: msg.params });
});
const request = (method, params = {}, timeoutMs = 180000) => new Promise((resolve, reject) => {
  const id = ++idc; pending.set(id, { resolve, reject });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  const timer = setTimeout(() => { if (pending.delete(id)) reject(new Error('timeout ' + method)); }, timeoutMs);
  const p = pending.get(id);
  pending.set(id, { resolve: v => { clearTimeout(timer); p.resolve(v); }, reject: e => { clearTimeout(timer); p.reject(e); } });
});
const readLog = () => existsSync(LOG) ? readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return { raw: l }; } }) : [];
const summary = { sessionId: null, activated: false, firstGuardAt: null, flagWrittenAt: null, firstStoppedGuardAt: null, guards: [], stopLatencyMs: null, allowedAfterFlag: 0, executedSteps: [], eventsTail: [], stderrTail: '' };

try {
  await request('initialize', { cwd: CWD, provider: 'deepseek-official', model: 'deepseek-chat' });
  const sessionId = 't4.' + Date.now(); summary.sessionId = sessionId;
  const cmd = (n, secs) => `Start-Sleep -Seconds ${secs}; Add-Content -LiteralPath "${STEPS[n - 1]}" -Value step${n}`;
  const promptText = `请严格按顺序调用 pwsh 工具三次，每次只调用一个工具、等结果返回后再调用下一个，不要使用其他工具，不要解释：
第1次命令：${cmd(1, 4)}
第2次命令：${cmd(2, 1)}
第3次命令：${cmd(3, 1)}
全部完成后回复 done。`;
  await request('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text: promptText }] });
  // Wait for the first guard entry (means tool pre-execute reached and in-flight tool started).
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const guards = readLog().filter(e => e.event === 'guard');
    if (guards.length) { summary.firstGuardAt = guards[0].at; break; }
    await new Promise(r => setTimeout(r, 100));
  }
  if (summary.firstGuardAt) {
    await new Promise(r => setTimeout(r, 800)); // stay inside the 4s in-flight sleep
    writeFileSync(FLAG, 'stop');
    summary.flagWrittenAt = Date.now();
    summary.activated = true;
  }
  // Wait for turn completion (or a bounded window).
  try { await request('session/wait', { sessionId }, 90000); } catch (e) { summary.waitError = e.message; }
  await new Promise(r => setTimeout(r, 1000));
  const log = readLog();
  summary.guards = log.filter(e => e.event === 'guard').map(e => ({ at: e.at, tool: e.tool, stopped: e.stopped }));
  summary.activation = log.filter(e => e.event !== 'guard');
  const stopped = summary.guards.filter(g => g.stopped);
  if (stopped.length) summary.firstStoppedGuardAt = stopped[0].at;
  if (summary.flagWrittenAt && summary.firstStoppedGuardAt) summary.stopLatencyMs = summary.firstStoppedGuardAt - summary.flagWrittenAt;
  if (summary.flagWrittenAt) summary.allowedAfterFlag = summary.guards.filter(g => !g.stopped && g.at >= summary.flagWrittenAt).length;
  summary.executedSteps = STEPS.map((p, i) => ({ step: i + 1, exists: existsSync(p) }));
  summary.eventsTail = events.filter(e => e.method === 'session.event').map(e => ({ at: e.at, type: e.params?.event?.type })).slice(-20);
  summary.stderrTail = stderr.slice(-1500);
  summary.elapsedMs = Math.round(performance.now() - t0);
} catch (e) {
  summary.error = e.message; summary.stderrTail = stderr.slice(-2000); summary.activation = readLog().filter(e => e.event !== 'guard');
} finally {
  try { await request('shutdown', {}, 5000); } catch {}
  try { child.kill(); } catch {}
  writeFileSync(RESULT, JSON.stringify(summary, null, 2));
  console.log('[T4] ' + JSON.stringify({ ...summary, guards: summary.guards?.slice(0, 8), activation: summary.activation?.slice(0, 6), eventsTail: undefined, stderrTail: undefined }));
  console.log('[T4] out=' + RESULT);
  setTimeout(() => process.exit(0), 500);
}
