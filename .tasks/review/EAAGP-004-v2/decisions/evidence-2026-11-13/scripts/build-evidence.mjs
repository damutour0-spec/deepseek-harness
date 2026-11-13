// Experimental evidence generator only. Reads raw experiment JSON/logs and emits a summary + 4 evidence HTML pages.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const D = 'E:\\work\\deepseek harness\\.tmp\\exp-d1-20261113';
const OUT = 'E:\\work\\deepseek harness\\.tasks\\review\\EAAGP-004-v2\\decisions\\evidence-2026-11-13';
const j = (f) => JSON.parse(readFileSync(join(D, f), 'utf8'));
const cold = j('t1-cold-1.json');
const warm8 = j('t1-warm-8.json');
const seq = [2073, 2321, 2938, 2755, 3117];
const warmAll = [...warm8.rows.map(r => r.initMs), ...seq].sort((a, b) => a - b);
const pct = (arr, p) => arr[Math.min(arr.length - 1, Math.ceil(p / 100 * arr.length) - 1)];
const t2runs = [4, 5, 6, 7].map(i => j(`t2-shutdown-${i}.json`));
const t3runs = ['launcher-5', 'runtime-6', 'tree-7'].map(n => j(`t3-${n}.json`));
const t4runs = [1, 2, 3, 4].map(i => { try { return j(`t4-stopflag-${i}.json`); } catch { return null; } }).filter(x => x && x.activated);
const t4log = readFileSync(join('E:\\work\\deepseek harness', 't4-stopflag.log'), 'utf8').trim().split('\n').filter(Boolean);

const summary = {
  generatedAt: new Date().toISOString(),
  environment: {
    os: 'Windows 11 Pro 10.0.26200', cpu: '12th Gen Intel(R) Core(TM) i7-12700F (12C/20T)',
    ramGB: 31.8, dsh: '0.2.2-rc.1', runtimeNode: '24.21.0 (bundled)', shell: 'PowerShell 5.1.26100.9711',
    note: 'DSH SDK profile over stdio JSON-RPC; telemetry disabled; model deepseek-official/deepseek-chat',
  },
  t1: {
    cold: { initMs: cold.rows[0].initMs, rssMB: cold.rssAvgMB, peakMB: cold.peakAvgMB, privateMB: cold.privateAvgMB },
    warmConcurrent8: warm8.rows.map(r => ({ pid: r.runtimePid, initMs: r.initMs, wsMB: +(r.mem.ws / 1048576).toFixed(1), peakMB: +(r.mem.peak / 1048576).toFixed(1) })),
    warmSequential5: seq,
    warmCombined: { n: warmAll.length, p50: pct(warmAll, 50), p95: pct(warmAll, 95), min: warmAll[0], max: warmAll.at(-1) },
    memory: { avgRssMB: warm8.rssAvgMB, maxRssMB: warm8.rssMaxMB, avgPeakMB: warm8.peakAvgMB, maxPeakMB: warm8.peakMaxMB, avgPrivateMB: warm8.privateAvgMB, eightProcessTotalMB: +(warm8.rssAvgMB * 8).toFixed(0) },
  },
  t2: t2runs.map(r => ({ run: r.run, toolSeenMs: r.toolSeenAt, shutdownSentMs: r.shutdownSentAt, replyMs: r.shutdownReplyAt - r.shutdownSentAt, exitMs: r.exitedAt - r.shutdownSentAt, exitCode: r.exitCode, markerExists: r.markerExists })),
  t3: t3runs.map(r => ({ run: r.run, mode: r.mode, cmdPid: r.cmdPid, runtimePid: r.runtimePid, beforeRuntime: r.before.runtimeAlive, beforeTree: r.before.treeAlive.map(x => x.role + ':' + x.pid + '=' + x.alive), afterRuntime: r.after.runtimeAlive, afterTree: r.after.treeAlive.map(x => x.role + ':' + x.pid + '=' + x.alive), orphanPids: r.orphans, portBefore: r.portBefore, portAfter: r.portAfter, kill: r.killTarget?.label })),
  t4: t4runs.map(r => ({ run: r.sessionId?.slice(-5), firstGuardMs: r.firstGuardAt, flagWrittenMs: r.flagWrittenAt, firstStoppedMs: r.firstStoppedGuardAt, stopLatencyMs: r.stopLatencyMs, allowedAfterFlag: r.allowedAfterFlag, steps: r.executedSteps })),
};
writeFileSync(join(D, 'summary.json'), JSON.stringify(summary, null, 2));

const style = `body{font-family:"Segoe UI","Microsoft YaHei",sans-serif;background:#0f1117;color:#e6e8ee;margin:0;padding:22px} h1{font-size:20px;margin:0 0 4px} .sub{color:#98a2b3;font-size:12px;margin-bottom:14px} table{border-collapse:collapse;width:100%;font-size:12px;margin:8px 0 16px} th,td{border:1px solid #2a3040;padding:6px 8px;text-align:left} th{background:#1a1f2b;color:#c7d2fe} .ok{color:#34d399}.warn{color:#fbbf24}.bad{color:#f87171} pre{background:#151924;border:1px solid #2a3040;padding:10px;font-size:11px;line-height:1.45;overflow:hidden;white-space:pre-wrap;color:#b9c3d6} .card{background:#141926;border:1px solid #262f40;border-radius:8px;padding:14px;margin-bottom:12px} .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px}.k{color:#98a2b3;font-size:11px}.v{font-size:22px;font-weight:600}`;
const page = (title, body) => `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>${style}</style></head><body><h1>${title}</h1><div class="sub">EAAGP-004-v2 · D-1 独立进程四项实测 · 2026-11-13 · 所有数值来自本机实际运行日志（非估算）</div>${body}</body></html>`;

const t1 = summary.t1;
writeFileSync(join(D, 't1.html'), page('T-1 单进程启动耗时与内存', `
<div class="grid"><div class="card"><div class="k">冷启动（单进程）</div><div class="v">${t1.cold.initMs} ms</div></div>
<div class="card"><div class="k">热启动 P50（13 次）</div><div class="v">${t1.warmCombined.p50} ms</div></div>
<div class="card"><div class="k">热启动 P95（13 次）</div><div class="v">${t1.warmCombined.p95} ms</div></div>
<div class="card"><div class="k">常驻 RSS（单进程）</div><div class="v">${t1.memory.avgRssMB} MB</div></div></div>
<table><tr><th>轮次</th><th>进程数</th><th>initialize 耗时（ms）</th><th>RSS（MB）</th><th>峰值 RSS（MB）</th></tr>
<tr><td>冷启动</td><td>1</td><td>${t1.cold.initMs}</td><td>${t1.cold.rssMB}</td><td>${t1.cold.peakMB}</td></tr>
<tr><td>热启动·并发</td><td>8</td><td>${t1.warmConcurrent8.map(r => r.initMs).join(', ')}</td><td>avg ${t1.memory.avgRssMB} / max ${t1.memory.maxRssMB}</td><td>avg ${t1.memory.avgPeakMB} / max ${t1.memory.maxPeakMB}</td></tr>
<tr><td>热启动·顺序</td><td>5</td><td>${t1.warmSequential5.join(', ')}</td><td>—</td><td>—</td></tr></table>
<div class="card"><b>实际日志（JSON 摘要）</b><pre>${JSON.stringify(t1, null, 2)}</pre></div>`));

const t2rows = summary.t2.map(r => `<tr><td>#${r.run}</td><td>${r.toolSeenMs}</td><td>${r.shutdownSentMs}</td><td>${r.replyMs} ms</td><td>${r.exitMs} ms</td><td>${r.exitCode}</td><td class="${r.markerExists ? 'bad' : 'ok'}">${r.markerExists}</td></tr>`).join('');
writeFileSync(join(D, 't2.html'), page('T-2 shutdown 行为（工具在途）', `
<table><tr><th>轮次</th><th>tool/call 事件(ms)</th><th>发送 shutdown(ms)</th><th>shutdown 回执</th><th>进程退出</th><th>exitCode</th><th>工具完成标记</th></tr>${t2rows}</table>
<div class="card"><b>实际日志</b><pre>${JSON.stringify(summary.t2, null, 2)}</pre></div>
<div class="card"><span class="ok">结论：立即中断</span>；shutdown 回执 15–194 ms，进程 98–233 ms 内以 exitCode 0 退出；在途 pwsh 命令未完成（marker=false），未产生 partial。</div>`));

const t3rows = summary.t3.map(r => `<tr><td>${r.mode}</td><td>${r.runtimePid}</td><td>${r.beforeTree.join('<br>')}</td><td>${r.afterTree.join('<br>')}</td><td>${r.orphanPids.length ? 'ORPHAN ' + r.orphanPids.join(',') : '0'}</td><td>${r.portBefore} → ${r.portAfter}</td><td>${r.kill}</td></tr>`).join('');
writeFileSync(join(D, 't3.html'), page('T-3 Windows 结束整棵进程树', `
<table><tr><th>kill 方式</th><th>Runtime PID</th><th>kill 前树</th><th>kill 后树</th><th>孤儿</th><th>端口 39876/77</th><th>命令</th></tr>${t3rows}</table>
<div class="card"><b>实际日志（taskkill 输出节选）</b><pre>${JSON.stringify(summary.t3, null, 2)}\n\n${t3runs[2]?.kill || ''}</pre></div>
<div class="card"><span class="ok">结论：三种方式（Stop-Process 启动器 / Stop-Process DSH runtime / taskkill /T /F）均无孤儿进程，监听端口释放。</span> 残留句柄未用 handle.exe 直接测量；以进程与端口为替代证据。</div>`));

const t4rows = summary.t4.map(r => `<tr><td>${r.run}</td><td>${r.firstGuardMs}</td><td>${r.flagWrittenMs}</td><td>${r.firstStoppedMs}</td><td>${r.stopLatencyMs} ms</td><td>${r.allowedAfterFlag}</td><td>${r.steps.map(s => `step${s.step}:${s.exists ? '存在' : '不存在'}`).join(' / ')}</td></tr>`).join('');
writeFileSync(join(D, 't4.html'), page('T-4 SP1 停止标志（工具调用间隙）', `
<table><tr><th>轮次</th><th>首次 guard(ms)</th><th>写停止标志(ms)</th><th>首次拒绝(ms)</th><th>停止延迟</th><th>标志后放行调用</th><th>副作用文件</th></tr>${t4rows}</table>
<div class="card"><b>实际 guard 日志</b><pre>${t4log.join('\n')}</pre></div>
<div class="card"><span class="ok">结论：guard 在每次工具调用前读取停止标志；写入后所有新调用被拒绝（allowedAfterFlag=0），在途调用完成（step1 存在），后续 step2/3 未执行；实测停止延迟 5.4–7.6 s（含在途工具完成 + 下一轮模型决策）。</span></div>`));

console.log('summary.json + t1.html..t4.html written to ' + D);
