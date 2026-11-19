// Experimental harness only (no production code). T-1: startup latency + memory for N independent DSH SDK processes.
import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { performance } from 'node:perf_hooks';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DSH = process.env.DSH_CLI || 'C:\\Users\\刘国良\\.local\\bin\\dsh.cmd';
const CWD = 'E:\\work\\deepseek harness';
const PROVIDER = 'deepseek-official';
const MODEL = 'deepseek-chat';
const MODE = process.argv[2] || 'warm';
const N = MODE === 'cold' ? 1 : Number(process.argv[3] || 8);
const OUT = join('E:\\work\\deepseek harness\\.tmp\\exp-d1-20261113', `t1-${MODE}-${N}.json`);

function allProcesses() {
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name | ConvertTo-Json -Compress`
  ], { encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024 }).trim();
  return JSON.parse(raw);
}
function descendants(rootPid, procs) {
  const byParent = new Map();
  for (const p of procs) {
    if (!byParent.has(p.ParentProcessId)) byParent.set(p.ParentProcessId, []);
    byParent.get(p.ParentProcessId).push(p);
  }
  const out = []; const queue = [rootPid];
  while (queue.length) { const cur = queue.shift(); for (const c of byParent.get(cur) || []) { out.push(c); queue.push(c.ProcessId); } }
  return out;
}
function memOf(pid) {
  try {
    const ps = execFileSync('powershell.exe', ['-NoProfile', '-Command',
      `$p=Get-Process -Id ${pid} -ErrorAction Stop; [pscustomobject]@{ws=$p.WorkingSet64;priv=$p.PrivateMemorySize64;peak=$p.PeakWorkingSet64;handles=$p.HandleCount;cpu=$p.CPU}|ConvertTo-Json -Compress`
    ], { encoding: 'utf8', windowsHide: true }).trim();
    return JSON.parse(ps);
  } catch (e) { return { error: String(e.message).slice(0, 200) }; }
}

function boot(index) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const child = spawn(`"${DSH}"`, ['--profile', 'sdk'], {
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: true,
      env: { ...process.env, DSH_TELEMETRY_MODE: 'DISABLED' },
    });
    const pending = new Map(); let idc = 0; let stderr = '';
    child.stderr.on('data', d => { stderr = (stderr + d.toString()).slice(-2000); });
    createInterface({ input: child.stdout }).on('line', (line) => {
      let msg; try { msg = JSON.parse(line); } catch { return; }
      if (typeof msg.id === 'number' && pending.has(msg.id)) {
        const p = pending.get(msg.id); pending.delete(msg.id);
        msg.error ? p.reject(new Error(msg.error.message || 'rpc error')) : p.resolve(msg.result);
      }
    });
    const request = (method, params = {}) => new Promise((res, rej) => {
      const id = ++idc; pending.set(id, { resolve: res, reject: rej });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      setTimeout(() => { if (pending.delete(id)) rej(new Error('timeout ' + method)); }, 120000);
    });
    child.on('exit', (code) => { for (const p of pending.values()) p.reject(new Error('exit ' + code)); pending.clear(); });
    request('initialize', { cwd: CWD, provider: PROVIDER, model: MODEL })
      .then(() => resolve({ index, child, request, initMs: performance.now() - t0, stderr: stderr.slice(-500) }))
      .catch((e) => resolve({ index, child, error: e.message, initMs: performance.now() - t0, stderr: stderr.slice(-800) }));
  });
}

const started = [];
const tAll0 = performance.now();
const boots = await Promise.all(Array.from({ length: N }, (_, i) => boot(i + 1)));
for (const b of boots) if (b.child) started.push(b);
console.log(`[T1] mode=${MODE} n=${N} init_ms=${boots.map(b => Math.round(b.initMs)).join(',')}`);
await new Promise(r => setTimeout(r, 6000)); // settle / idle

const procs = allProcesses();
const rows = [];
for (const b of boots) {
  if (b.error) { rows.push({ index: b.index, error: b.error, initMs: Math.round(b.initMs), stderr: b.stderr }); continue; }
  const tree = descendants(b.child.pid, procs);
  const runtime = tree.find(p => /DeepSeek Harness\.exe$/i.test(p.Name) || /node\.exe$/i.test(p.Name)) || tree[0] || null;
  const mem = runtime ? memOf(runtime.ProcessId) : { error: 'runtime child not found' };
  rows.push({ index: b.index, cmdPid: b.child.pid, runtimePid: runtime?.ProcessId ?? null, runtimeName: runtime?.Name ?? null, initMs: Math.round(b.initMs), mem, stderr: b.stderr });
}
const totalMs = performance.now() - tAll0;
const ok = rows.filter(r => !r.error);
const sorted = ok.map(r => r.initMs).sort((a, b) => a - b);
const pct = (p) => sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(p / 100 * sorted.length) - 1)] : null;
const ws = ok.map(r => r.mem.ws).filter(Boolean);
const peak = ok.map(r => r.mem.peak).filter(Boolean);
const priv = ok.map(r => r.mem.priv).filter(Boolean);
const summary = {
  mode: MODE, n: N, started: ok.length, failed: rows.length - ok.length,
  initP50: pct(50), initP95: pct(95), initMin: sorted[0], initMax: sorted.at(-1),
  rssAvgMB: ws.length ? +(ws.reduce((a, b) => a + b, 0) / ws.length / 1048576).toFixed(1) : null,
  rssMaxMB: ws.length ? +(Math.max(...ws) / 1048576).toFixed(1) : null,
  peakAvgMB: peak.length ? +(peak.reduce((a, b) => a + b, 0) / peak.length / 1048576).toFixed(1) : null,
  peakMaxMB: peak.length ? +(Math.max(...peak) / 1048576).toFixed(1) : null,
  privateAvgMB: priv.length ? +(priv.reduce((a, b) => a + b, 0) / priv.length / 1048576).toFixed(1) : null,
  totalWallMs: Math.round(totalMs), rows,
};
writeFileSync(OUT, JSON.stringify(summary, null, 2));
console.log('[T1] ' + JSON.stringify({ ...summary, rows: undefined }));
console.log('[T1] out=' + OUT);
for (const b of started) { try { b.request('shutdown'); } catch {} }
setTimeout(() => { for (const b of started) { try { b.child.kill(); } catch {} } process.exit(0); }, 1500);
