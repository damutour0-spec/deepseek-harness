// Experimental harness only (no production code). Probe DSH SDK stdio JSON-RPC.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { performance } from 'node:perf_hooks';

const DSH = process.env.DSH_CLI || 'C:\\Users\\刘国良\\.local\\bin\\dsh.cmd';
const CWD = process.env.DSH_CWD || 'E:\\work\\deepseek harness';
const PROVIDER = process.env.DSH_PROVIDER || 'deepseek-official';
const MODEL = process.env.DSH_MODEL || 'deepseek-chat';

const t0 = performance.now();
const child = spawn(`"${DSH}"`, ['--profile', 'sdk'], {
  stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: true,
  env: { ...process.env, DSH_TELEMETRY_MODE: 'DISABLED' },
});
const pending = new Map(); let idc = 0; const events = [];
child.stderr.on('data', d => process.stderr.write('[stderr] ' + d));
const rl = createInterface({ input: child.stdout });
rl.on('line', line => {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  if (typeof msg.id === 'number' && pending.has(msg.id)) {
    const p = pending.get(msg.id); pending.delete(msg.id);
    msg.error ? p.reject(Object.assign(new Error(msg.error.message || 'rpc error'), { rpcError: msg.error })) : p.resolve(msg.result);
  } else if (msg.method === 'session.event') events.push(msg.params);
});
const request = (method, params = {}, timeoutMs = 180000) => new Promise((resolve, reject) => {
  const id = ++idc; pending.set(id, { resolve, reject });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  const timer = setTimeout(() => { if (pending.delete(id)) reject(new Error(`timeout ${method}`)); }, timeoutMs);
  const wrap = pending.get(id);
  pending.set(id, { resolve: v => { clearTimeout(timer); wrap.resolve(v); }, reject: e => { clearTimeout(timer); wrap.reject(e); } });
});

try {
  const init = await request('initialize', { cwd: CWD, provider: PROVIDER, model: MODEL });
  console.log('INIT_OK ms=' + Math.round(performance.now() - t0), JSON.stringify(init));
  const sessionId = 'probe.' + Date.now();
  const prompt = await request('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text: '只回复 OK，不要调用任何工具。' }] });
  console.log('PROMPT_ACCEPTED', JSON.stringify(prompt));
  const wait = await request('session/wait', { sessionId }, 180000);
  console.log('WAIT_DONE ms=' + Math.round(performance.now() - t0), JSON.stringify(wait));
  console.log('EVENTS', events.length);
} catch (e) {
  console.error('PROBE_FAIL', e.message, e.rpcError ? JSON.stringify(e.rpcError) : '');
} finally {
  try { await request('shutdown', {}, 5000); } catch {}
  setTimeout(() => { try { child.kill(); } catch {} ; process.exit(0); }, 500);
}
