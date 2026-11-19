// Experimental harness only. T-3: does killing the launcher/runtime end the whole tree on Windows?
import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { performance } from 'node:perf_hooks';
import { writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const DSH = 'C:\\Users\\刘国良\\.local\\bin\\dsh.cmd';
const CWD = 'E:\\work\\deepseek harness';
const OUT = join(CWD, '.tmp\\exp-d1-20261113');
const RUN = Number(process.argv[2] || 1);
const MODE = process.argv[3] || 'launcher'; // launcher | runtime | tree
const TREE = join(process.env.TEMP || 'C:\\Users\\刘国良\\AppData\\Local\\Temp', `dsh-exp-tree-${RUN}.jsonl`);
const RESULT = join(OUT, `t3-${MODE}-${RUN}.json`);
const PORT = 39876 + RUN;

function ps(cmd) { return execFileSync('powershell.exe', ['-NoProfile', '-Command', cmd], { encoding: 'utf8', windowsHide: true }).trim(); }
function procs() {
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-Command',
    'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress'
  ], { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 }).trim();
  return JSON.parse(raw);
}
function descendants(rootPid, list) {
  const by = new Map();
  for (const p of list) { if (!by.has(p.ParentProcessId)) by.set(p.ParentProcessId, []); by.get(p.ParentProcessId).push(p); }
  const out = [], q = [rootPid];
  while (q.length) { const cur = q.shift(); for (const c of by.get(cur) || []) { out.push(c); q.push(c.ProcessId); } }
  return out;
}
function alive(pid) { try { return !!(execFileSync('powershell.exe', ['-NoProfile', '-Command', `if(Get-Process -Id ${pid} -ErrorAction SilentlyContinue){'1'}else{'0'}`], { encoding: 'utf8', windowsHide: true }).trim() === '1'); } catch { return false; } }
function portListening() {
  try { return ps(`$c=Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue; if($c){'1'}else{'0'}`) === '1'; } catch { return false; }
}

if (existsSync(TREE)) rmSync(TREE, { force: true });
const script = join(OUT, 'spawn-tree.mjs');
const treeCmd = `node "${script}"`;
const summary = { run: RUN, mode: MODE, cmdPid: null, runtimePid: null, treePids: [], before: {}, kill: null, after: {}, orphans: [], portBefore: null, portAfter: null, notes: [] };
const t0 = performance.now();
const child = spawn(`"${DSH}"`, ['--profile', 'sdk'], {
  stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: true,
  env: { ...process.env, DSH_TELEMETRY_MODE: 'DISABLED', TREE_OUT: TREE, TREE_PORT: String(PORT) },
});
summary.cmdPid = child.pid;
const pending = new Map(); let idc = 0; let stderr = ''; const events = [];
child.stderr.on('data', d => { stderr = (stderr + d.toString()).slice(-2000); });
createInterface({ input: child.stdout }).on('line', (line) => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  if (typeof msg.id === 'number' && pending.has(msg.id)) {
    const p = pending.get(msg.id); pending.delete(msg.id);
    msg.error ? p.reject(new Error(msg.error.message || 'rpc error')) : p.resolve(msg.result);
  } else if (msg.method) events.push({ at: Math.round(performance.now() - t0), method: msg.method, params: msg.params });
});
const request = (method, params = {}, timeoutMs = 180000) => new Promise((resolve, reject) => {
  const id = ++idc; pending.set(id, { resolve, reject });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  setTimeout(() => { if (pending.delete(id)) reject(new Error('timeout ' + method)); }, timeoutMs);
});
try {
  await request('initialize', { cwd: CWD, provider: 'deepseek-official', model: 'deepseek-chat' });
  const sessionId = 't3.' + Date.now();
  await request('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text: `立即用 pwsh 工具运行这条命令：node "${script}" 。不要使用 skill，不要读取目录或文件，不要解释。该命令会持续运行，直到我从外部终止它。` }] });
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const hasTree = procs().some(p => /spawn-tree\.mjs/i.test(p.CommandLine || ''));
    if (hasTree) break;
    await new Promise(r => setTimeout(r, 250));
  }
  await new Promise(r => setTimeout(r, 1500));
  const list = procs();
  const treeRows = list.filter(p => /spawn-tree\.mjs/i.test(p.CommandLine || '')).map(p => ({
    role: /spawn-tree\.mjs"?\s+(root|child|grand)/i.exec(p.CommandLine || '')?.[1] || 'unknown',
    pid: p.ProcessId, ppid: p.ParentProcessId,
  })).filter(r => r.role !== 'unknown');
  summary.treePids = treeRows;
  const rootPid = treeRows.find(r => r.role === 'root')?.pid;
  const runtime = descendants(child.pid, list).find(p => /DeepSeek Harness\.exe$/i.test(p.Name)) || descendants(child.pid, list)[0];
  summary.runtimePid = runtime?.ProcessId ?? null;
  summary.before = {
    treeAlive: summary.treePids.filter(r => r.role !== 'root-spawned-child' && r.role !== 'child-spawned-grand').map(r => ({ role: r.role, pid: r.pid, alive: alive(r.pid) })),
    runtimeAlive: runtime ? alive(runtime.ProcessId) : null,
  };
  summary.portBefore = portListening();
  // Choose kill target.
  let target, label;
  if (MODE === 'launcher') { target = child.pid; label = 'Stop-Process launcher cmd pid'; }
  else if (MODE === 'runtime') { target = runtime?.ProcessId; label = 'Stop-Process DSH runtime pid'; }
  else { target = child.pid; label = 'taskkill /T /F launcher pid'; }
  if (MODE === 'tree') { summary.kill = execFileSync('taskkill.exe', ['/PID', String(target), '/T', '/F'], { encoding: 'utf8', windowsHide: true }).trim(); }
  else { summary.kill = ps(`Stop-Process -Id ${target} -Force -ErrorAction SilentlyContinue; 'done'`); }
  summary.killTarget = { label, target };
  await new Promise(r => setTimeout(r, 4000));
  summary.after = {
    treeAlive: summary.treePids.filter(r => r.role !== 'root-spawned-child' && r.role !== 'child-spawned-grand').map(r => ({ role: r.role, pid: r.pid, alive: alive(r.pid) })),
    runtimeAlive: runtime ? alive(runtime.ProcessId) : null,
    cmdAlive: alive(child.pid),
  };
  summary.portAfter = portListening();
  summary.orphans = summary.after.treeAlive.filter(r => r.alive).map(r => r.pid);
  summary.eventTypes = events.filter(e => e.method === 'session.event').map(e => ({ at: e.at, type: e.params?.event?.type || null })).slice(-30);
  summary.toolCalls = events.filter(e => e.params?.event?.type === 'tool/call').map(e => ({ at: e.at, name: e.params.event.data?.name, args: e.params.event.data?.arguments }));
  summary.toolResults = events.filter(e => e.params?.event?.type === 'tool/result').map(e => ({ at: e.at, text: (e.params.event.data?.message?.content || []).map(c => c.text || '').join('').slice(0, 1200) }));
  summary.elapsedMs = Math.round(performance.now() - t0);
} catch (e) {
  summary.error = e.message; summary.stderrTail = stderr.slice(-1000);
} finally {
  // Cleanup any survivors with taskkill /T, and close the launcher.
  try { execFileSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true, stdio: 'ignore' }); } catch {}
  for (const r of summary.treePids) { try { execFileSync('taskkill.exe', ['/PID', String(r.pid), '/T', '/F'], { encoding: 'utf8', windowsHide: true, stdio: 'ignore' }); } catch {} }
  try { child.kill(); } catch {}
  writeFileSync(RESULT, JSON.stringify(summary, null, 2));
  console.log('[T3] ' + JSON.stringify({ ...summary, treePids: undefined }));
  console.log('[T3] out=' + RESULT);
  setTimeout(() => process.exit(0), 300);
}
