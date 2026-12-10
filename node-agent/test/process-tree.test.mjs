import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// C5-2 测试可复现性：干净检出没有 gitignored 的 node-agent/config.env，node-agent.mjs
// 在模块级从 process.env 读取 INSTANCE_ID；缺省时 ensureDsh() 的
// join(ARTIFACT_ROOT, INSTANCE_ID, 'sessions') 会抛 ERR_INVALID_ARG_TYPE（QA P0 F-04b）。
// 这里显式固定测试所需 env（优先于 config.env：后者只填充 undefined），不再依赖本机文件。
// 必须放在动态导入之前——静态 import 会被提升到赋值之前执行。
process.env.INSTANCE_ID = 'test-instance';
const {
  computeTaskConcurrency,
  killProcessTree,
  terminateClient,
  taskProcess,
} = await import('../node-agent.mjs');

const MB = 1024 * 1024;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('TC-RUN-09: 并发上限按 300MB/任务与节点硬上限 16 计算', () => {
  assert.equal(computeTaskConcurrency(64 * 1024 * MB), 16, '充足内存封顶 16');
  assert.equal(computeTaskConcurrency(900 * MB), 3, '900MB 只允许 3 个 300MB 任务');
  assert.equal(computeTaskConcurrency(64 * 1024 * MB, 4), 4, 'FLT 配置 4 时取 4');
  assert.equal(computeTaskConcurrency(100 * MB), 1, '不足 300MB 仍保留 1，由调度侧限流');
});

test('TC-RUN-09: SP2 超宽限未退出时升级 SP3；grace 内退出不 kill', async () => {
  let shutdown = 0; let killed = 0;
  const timedOut = await terminateClient({
    requestShutdown: async () => { shutdown++; },
    waitExited: async () => false,
    kill: () => { killed++; },
    graceMs: 10,
    label: 'test.timeout',
  });
  assert.equal(timedOut, false);
  assert.equal(shutdown, 1);
  assert.equal(killed, 1, '超 grace 必须调用整树 kill');

  let killed2 = 0;
  const exited = await terminateClient({
    requestShutdown: async () => {},
    waitExited: async () => true,
    kill: () => { killed2++; },
    graceMs: 10,
    label: 'test.exit',
  });
  assert.equal(exited, true);
  assert.equal(killed2, 0, 'grace 内退出不得强杀');
});

test('TC-RUN-09: 进程树 kill 无子进程残留（Windows taskkill / POSIX ps）', async () => {
  // console.log(number) 在 FORCE_COLOR 下会被 util.inspect 着成黄色，Number() 得到 NaN，
  // kill 不会执行，子进程继续运行。这里只写纯数字，并去掉 ANSI。
  const script = "const{spawn}=require('node:child_process');const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});process.stdout.write(String(c.pid)+'\\n');setInterval(()=>{},1000)";
  const parent = spawn(process.execPath, ['-e', script], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  try {
    const childPid = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('child pid timeout')), 10000);
      let buf = '';
      parent.stdout.on('data', (d) => {
        buf += String(d).replace(/\u001b\[[0-9;]*m/g, '');
        if (!buf.includes('\n')) return;
        const n = Number(buf.split(/\r?\n/, 1)[0].trim());
        if (Number.isInteger(n) && n > 0) { clearTimeout(timer); resolve(n); }
      });
    });
    assert.equal(alive(childPid), true, '子进程应已启动');
    assert.equal(killProcessTree(parent.pid), true);
    await new Promise((r) => setTimeout(r, 800));
    assert.equal(alive(childPid), false, '子进程不应残留');
  } finally {
    try { process.kill(parent.pid, 'SIGKILL'); } catch {}
  }
});

test('TC-RUN-09: 两个 taskKey 对应两个不同 DSH 进程（CI 可用 fake SDK）', { timeout: 120000 }, async () => {
  const isWin = process.platform === 'win32';
  // Windows 用户目录/内置 node 路径可能含非 ASCII；用 ASCII 临时目录 + PATH 上的 node 启动 fake。
  const base = isWin ? (process.env.ProgramData || 'C:\\ProgramData') : tmpdir();
  const dir = mkdtempSync(join(base, 'dsh-fake-'));
  const fake = join(dir, 'fake-dsh.mjs');
  writeFileSync(fake, `import { createInterface } from 'node:readline';\nconst rl=createInterface({input:process.stdin});\nrl.on('line',(line)=>{let m;try{m=JSON.parse(line)}catch{return}if(m.method==='initialize'){process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:{serverInfo:{name:'fake',version:'0'}}})+'\\n')}else if(m.method==='shutdown'){process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result:{}})+'\\n');setTimeout(()=>process.exit(0),20)}});\nrl.on('close',()=>process.exit(0));\n`);
  const launcher = join(dir, isWin ? 'fake-dsh.cmd' : 'fake-dsh');
  writeFileSync(launcher, isWin
    ? `@echo off\r\nnode "${fake}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`);
  if (!isWin) chmodSync(launcher, 0o755);
  const old = process.env.DSH_CLI;
  process.env.DSH_CLI = launcher;
  try {
    const a = await taskProcess.ensure('test.task.a');
    const b = await taskProcess.ensure('test.task.b');
    try {
      assert.notEqual(a.child.pid, b.child.pid);
      assert.deepEqual(taskProcess.keys().sort(), ['test.task.a', 'test.task.b']);
    } finally {
      await a.close();
      await b.close();
    }
    assert.deepEqual(taskProcess.keys(), []);
  } finally {
    if (old === undefined) delete process.env.DSH_CLI; else process.env.DSH_CLI = old;
    rmSync(dir, { recursive: true, force: true });
  }
});
