// Experimental harness only. T-2: what does SDK `shutdown` do while a tool is in flight?
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { performance } from 'node:perf_hooks';
import { writeFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const DSH = 'C:\\Users\\刘国良\\.local\\bin\\dsh.cmd';
const CWD = 'E:\\work\\deepseek harness';
const OUT = join(CWD, '.tmp\\exp-d1-20261113');
const RUN = Number(process.argv[2] || 1);
const MARKER = join(OUT, `t2-marker-${RUN}.txt`);
const RESULT = join(OUT, `t2-shutdown-${RUN}.json`);
if (existsSync(MARKER)) rmSync(MARKER, { force: true });

const t0 = performance.now();
const child = spawn(`"${DSH}"`, ['--profile', 'sdk'], {
  stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: true,
  env: { ...process.env, DSH_TELEMETRY_MODE: 'DISABLED' },
});
const pending = new Map(); let idc = 0; const events = []; let stderr = '';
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
let exitedAt = null; let exitCode = null; let exitSignal = null;
child.on('exit', (code, signal) => { exitedAt = Math.round(performance.now() - t0); exitCode = code; exitSignal = signal; });

const summary = { run: RUN, sessionId: null, eventTypes: [], toolSeenAt: null, shutdownSentAt: null, shutdownReplyAt: null, exitedAt: null, markerExists: false, exitCode: null, stderrTail: '' };
try {
  await request('initialize', { cwd: CWD, provider: 'deepseek-official', model: 'deepseek-chat' });
  const sessionId = 't2.' + Date.now();
  summary.sessionId = sessionId;
  const promptText = `请只调用一次 pwsh 工具执行下面这条命令，不要调用其他工具，也不要解释：Start-Sleep -Seconds 60; Add-Content -Path "${MARKER}" -Value done。命令结束后回复 done。`;
  const prompt = await request('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text: promptText }] });
  summary.promptReply = prompt;
  // Poll until a tool-ish event appears (up to 60s), then call shutdown.
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const types = events.map(e => {
      const ev = e.params?.event || e.params || {};
      return ev.type || e.params?.type || e.method;
    });
    if (types.some(t => /tool/i.test(String(t)))) break;
    await new Promise(r => setTimeout(r, 100));
  }
  summary.eventTypes = events.map(e => { const ev = e.params?.event || e.params || {}; return { at: e.at, method: e.method, type: ev.type || e.params?.type || null, dataKeys: ev.data ? Object.keys(ev.data) : (e.params ? Object.keys(e.params) : []) }; });
  const toolEv = events.filter(e => /tool/i.test(String((e.params?.event || e.params || {}).type || '')));
  summary.toolSeenAt = toolEv.length ? toolEv[0].at : null;
  summary.shutdownSentAt = Math.round(performance.now() - t0);
  let shutdownReply = null;
  try { shutdownReply = await request('shutdown', {}, 90000); } catch (e) { summary.shutdownError = e.message; }
  summary.shutdownReplyAt = Math.round(performance.now() - t0);
  summary.shutdownReply = shutdownReply ?? null;
  await new Promise(r => setTimeout(r, 3000));
  summary.exitedAt = exitedAt;
  summary.exitCode = exitCode;
  summary.exitSignal = exitSignal;
  summary.markerExists = existsSync(MARKER);
  summary.elapsedAfterShutdownMs = summary.exitedAt != null ? summary.exitedAt - summary.shutdownSentAt : null;
  summary.stderrTail = stderr.slice(-1500);
} catch (e) {
  summary.error = e.message; summary.stderrTail = stderr.slice(-1500);
} finally {
  try { child.kill(); } catch {}
  writeFileSync(RESULT, JSON.stringify(summary, null, 2));
  console.log('[T2] ' + JSON.stringify({ ...summary, eventTypes: summary.eventTypes?.slice(0, 12), stderrTail: undefined }));
  console.log('[T2] out=' + RESULT);
  setTimeout(() => process.exit(0), 300);
}
