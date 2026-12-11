#!/usr/bin/env node
/**
 * EAAGP D3 / P1-C4a：tenant-a 租户配置覆盖的**操作端**入口（默认 dry-run）。
 *
 * 本文件是 `d3-apply-tenant-config.sh` 的跨平台（Windows / Linux / macOS）包装器：
 *   - 默认通过 SSH 把 .sh 上传到治理主机，再以 sudo 执行（不把 sudo 口令写入远端）；
 *   - 也支持 `--local`（已登录治理主机时直接执行）；
 *   - 默认 dry-run；只有 `--apply` + `--window-id` + `--operator` + 精确 `--confirm`
 *     才可能触发写操作；
 *   - 本文件自身不连数据库、不改文件、不重启服务。
 *
 * 前置：操作端 Node.js >= 16（无 npm 依赖）。
 * 生产实际写库逻辑只在 `.sh` 中，本包装器不复制 SQL。
 *
 * 用法：
 *   node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode preflight
 *   node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode apply          # dry-run 计划
 *   node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode apply --apply \
 *     --window-id D3-20261212-01 --operator ops.name --confirm APPLY-TENANT-A
 *   node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode verify
 *   node deploy/d3-apply-tenant-config.mjs --host 10.0.6.185 --mode rollback --apply \
 *     --window-id D3-20261212-02 --operator ops.name --confirm ROLLBACK-TENANT-A
 *
 * 认证：sudo 口令只从环境变量 EAAGP_SUDO_PW 读取；SSH 用 --key（默认
 *       ~/.ssh/eaagp_deploy）。不接受命令行口令，避免进入 shell 历史/进程参数。
 *
 * 安全：host key 默认 `StrictHostKeyChecking=accept-new`；只有显式
 *       `--insecure-host-key` 才等价于 no + UserKnownHostsFile=NUL。
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SCRIPT = path.join(HERE, 'd3-apply-tenant-config.sh');
const VERSION = '1.0.0';

const MODES = new Set(['preflight', 'apply', 'verify', 'rollback']);
const CONFIRM = { apply: 'APPLY-TENANT-A', rollback: 'ROLLBACK-TENANT-A' };

function usage() {
  const text = readFileSync(fileURLToPath(import.meta.url), 'utf8');
  const start = text.indexOf('/**');
  const end = text.indexOf('*/');
  if (start >= 0 && end > start) {
    process.stdout.write(text.slice(start + 3, end).replace(/^ \* ?/gm, '').trim() + '\n');
  }
}

function fatal(message) {
  process.stderr.write(`ERROR: ${message}\n`);
  process.exit(2);
}

function parseArgs(argv) {
  const opts = {
    mode: 'preflight',
    apply: false,
    dryRun: false,
    host: process.env.EAAGP_SSH_HOST || '',
    user: process.env.EAAGP_SSH_USER || 'cocomao',
    port: process.env.EAAGP_SSH_PORT || '22',
    key: process.env.EAAGP_SSH_KEY || path.join(homedir(), '.ssh', 'eaagp_deploy'),
    insecureHostKey: false,
    local: false,
    noSudo: false,
    script: DEFAULT_SCRIPT,
    windowId: process.env.D3_WINDOW_ID || '',
    operator: process.env.D3_OPERATOR || '',
    confirm: '',
    replace: false,
    noFullBackup: false,
    allowActiveGrantsWithoutSub: false,
    skipRuntimeCheck: false,
    timeoutSec: 900,
    out: '',
    json: false,
  };

  const need = (i, name) => {
    if (i + 1 >= argv.length) fatal(`missing value for ${name}`);
    return argv[i + 1];
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case '--mode': opts.mode = need(i, arg); i += 1; break;
      case '--apply': opts.apply = true; break;
      case '--dry-run': opts.dryRun = true; break;
      case '--host': opts.host = need(i, arg); i += 1; break;
      case '--user': opts.user = need(i, arg); i += 1; break;
      case '--port': opts.port = need(i, arg); i += 1; break;
      case '--key': opts.key = need(i, arg); i += 1; break;
      case '--insecure-host-key': opts.insecureHostKey = true; break;
      case '--local': opts.local = true; break;
      case '--no-sudo': opts.noSudo = true; break;
      case '--script': opts.script = need(i, arg); i += 1; break;
      case '--window-id': opts.windowId = need(i, arg); i += 1; break;
      case '--operator': opts.operator = need(i, arg); i += 1; break;
      case '--confirm': opts.confirm = need(i, arg); i += 1; break;
      case '--replace': opts.replace = true; break;
      case '--no-full-backup': opts.noFullBackup = true; break;
      case '--allow-active-grants-without-sub': opts.allowActiveGrantsWithoutSub = true; break;
      case '--skip-runtime-check': opts.skipRuntimeCheck = true; break;
      case '--timeout-sec': opts.timeoutSec = Number(need(i, arg)); i += 1; break;
      case '--out': opts.out = need(i, arg); i += 1; break;
      case '--json': opts.json = true; break;
      case '-h': case '--help': usage(); process.exit(0); break;
      default:
        fatal(`unknown argument: ${arg} (use --help)`);
    }
  }

  if (!MODES.has(opts.mode)) fatal(`invalid --mode: ${opts.mode}`);
  if (opts.apply && opts.dryRun) fatal('--apply and --dry-run are mutually exclusive');
  if (opts.apply && (opts.mode === 'preflight' || opts.mode === 'verify')) {
    fatal('--apply is only valid with --mode apply or --mode rollback');
  }
  if (!Number.isFinite(opts.timeoutSec) || opts.timeoutSec < 10 || opts.timeoutSec > 3600) {
    fatal('--timeout-sec must be between 10 and 3600');
  }
  if (!opts.local && !opts.host) {
    fatal('--host is required unless --local is used (or set EAAGP_SSH_HOST)');
  }
  if (opts.apply) {
    if (!opts.windowId) fatal('--window-id is required with --apply');
    if (!opts.operator) fatal('--operator is required with --apply');
    const expected = CONFIRM[opts.mode];
    if (!expected) fatal(`no confirmation token defined for mode ${opts.mode}`);
    if (opts.confirm !== expected) fatal(`confirmation mismatch: pass --confirm ${expected}`);
    if (!/^[A-Za-z0-9._@-]{1,80}$/.test(opts.windowId)) fatal('--window-id has unsupported characters');
    if (!/^[A-Za-z0-9._@ -]{1,80}$/.test(opts.operator)) fatal('--operator has unsupported characters');
  }
  if (!existsSync(opts.script)) fatal(`script not found: ${opts.script}`);
  if (!existsSync(opts.key) && !opts.local) fatal(`ssh key not found: ${opts.key}`);
  return opts;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function run(command, args, { input = '', timeoutMs = 60000, echo = false } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      resolve({ code: 127, stdout: '', stderr: String(err && err.message ? err.message : err), timedOut: false });
      return;
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
      if (echo) process.stdout.write(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (echo) process.stderr.write(chunk);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: 127, stdout, stderr: stderr + String(err && err.message ? err.message : err), timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code === null ? 124 : code, stdout, stderr, timedOut });
    });
    try {
      child.stdin.end(input || '');
    } catch { /* ignore */ }
  });
}

function sshArgs(opts) {
  const args = [
    '-i', opts.key,
    '-p', String(opts.port),
    '-o', 'ConnectTimeout=15',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ServerAliveCountMax=4',
    '-o', 'StrictHostKeyChecking=accept-new',
  ];
  if (opts.insecureHostKey) {
    args.push('-o', 'StrictHostKeyChecking=no');
    args.push('-o', `UserKnownHostsFile=${process.platform === 'win32' ? 'NUL' : '/dev/null'}`);
  }
  return args;
}

function buildShArgs(opts) {
  const args = ['--mode', opts.mode];
  if (opts.apply) args.push('--apply');
  if (opts.windowId) args.push('--window-id', opts.windowId);
  if (opts.operator) args.push('--operator', opts.operator);
  if (opts.confirm) args.push('--confirm', opts.confirm);
  if (opts.replace) args.push('--replace');
  if (opts.noFullBackup) args.push('--no-full-backup');
  if (opts.allowActiveGrantsWithoutSub) args.push('--allow-active-grants-without-sub');
  if (opts.skipRuntimeCheck) args.push('--skip-runtime-check');
  return args;
}

function extractEvidence(output) {
  const lines = output.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const m = /^D3_EVIDENCE_JSON=(\{.*\})$/.exec(lines[i]);
    if (m) {
      try { return JSON.parse(m[1]); } catch { return null; }
    }
  }
  return null;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const scriptText = readFileSync(opts.script, 'utf8');
  const localSha = createHash('sha256').update(scriptText).digest('hex');
  const sudoPassword = process.env.EAAGP_SUDO_PW || '';
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const useSudo = !opts.noSudo && !isRoot;

  if (useSudo && !sudoPassword) {
    fatal('sudo needs a password: set EAAGP_SUDO_PW (never passed on the command line) or use --no-sudo');
  }
  if (sudoPassword.includes('\n')) fatal('EAAGP_SUDO_PW must not contain a newline');

  process.stdout.write(`[d3] mode=${opts.mode} ${opts.apply ? 'APPLY' : 'DRY-RUN'} target=${opts.local ? 'local' : `${opts.user}@${opts.host}:${opts.port}`}\n`);
  process.stdout.write(`[d3] script=${opts.script} sha256=${localSha}\n`);
  if (!opts.apply) {
    process.stdout.write('[d3] no write will be performed unless --apply is passed with the exact confirmation\n');
  }

  let stdout = '';
  let stderr = '';
  let code = 2;

  if (opts.local) {
    const args = useSudo
      ? ['-S', '-p', '', 'bash', opts.script, ...buildShArgs(opts)]
      : ['bash', opts.script, ...buildShArgs(opts)];
    const result = await run(useSudo ? 'sudo' : 'bash', args, {
      input: useSudo ? `${sudoPassword}\n` : '',
      timeoutMs: opts.timeoutSec * 1000,
      echo: true,
    });
    stdout = result.stdout;
    stderr = result.stderr;
    code = result.timedOut ? 124 : result.code;
  } else {
    const base = sshArgs(opts);
    const remote = `${opts.user}@${opts.host}`;
    const remoteScript = `/tmp/eaagp-d3-apply-${Date.now()}-${process.pid}.sh`;

    const upload = await run('ssh', [...base, remote, `umask 077; cat > ${shellQuote(remoteScript)}`], {
      input: scriptText,
      timeoutMs: 30000,
    });
    if (upload.code !== 0) {
      process.stderr.write(upload.stderr || '');
      fatal(`failed to upload script to ${opts.host} (ssh exit ${upload.code})`);
    }

    try {
      const check = await run('ssh', [...base, remote, `sha256sum ${shellQuote(remoteScript)}`], { timeoutMs: 20000 });
      const remoteSha = (check.stdout || '').trim().split(/\s+/)[0];
      if (check.code !== 0 || remoteSha !== localSha) {
        // process.exit() would skip the finally block; remove the temp file first.
        await run('ssh', [...base, remote, `rm -f ${shellQuote(remoteScript)}`], { timeoutMs: 20000 }).catch(() => {});
        fatal(`remote script checksum mismatch (local=${localSha} remote=${remoteSha || 'none'})`);
      }
      await run('ssh', [...base, remote, `chmod 700 ${shellQuote(remoteScript)}`], { timeoutMs: 20000 });

      const prefix = useSudo ? `sudo -S -p '' ` : '';
      const command = `${prefix}bash ${shellQuote(remoteScript)} ${buildShArgs(opts).map(shellQuote).join(' ')}`;
      const result = await run('ssh', [...base, remote, command], {
        input: useSudo ? `${sudoPassword}\n` : '',
        timeoutMs: opts.timeoutSec * 1000,
        echo: true,
      });
      stdout = result.stdout;
      stderr = result.stderr;
      code = result.timedOut ? 124 : result.code;
    } finally {
      await run('ssh', [...base, remote, `rm -f ${shellQuote(remoteScript)}`], { timeoutMs: 20000 }).catch(() => {});
    }
  }

  const combined = `${stdout}${stderr}`;
  const evidence = extractEvidence(stdout);
  if (opts.out) {
    try {
      writeFileSync(opts.out, combined, { mode: 0o600 });
      process.stdout.write(`[d3] output written to ${opts.out}\n`);
    } catch (err) {
      process.stderr.write(`WARN: cannot write --out ${opts.out}: ${err.message}\n`);
    }
  }

  if (opts.json) {
    process.stdout.write(`MJS_RESULT ${JSON.stringify({
      version: VERSION,
      mode: opts.mode,
      apply: opts.apply,
      target: opts.local ? 'local' : `${opts.user}@${opts.host}:${opts.port}`,
      scriptSha256: localSha,
      exitCode: code,
      evidence,
    })}\n`);
  } else if (evidence) {
    process.stdout.write(`[d3] result status=${evidence.status || 'UNKNOWN'} exit=${code} reason=${evidence.reason || ''}\n`);
  } else {
    process.stdout.write(`[d3] result exit=${code} (no D3_EVIDENCE_JSON parsed; see output above)\n`);
  }

  process.exit(code);
}

main().catch((err) => {
  process.stderr.write(`ERROR: ${err && err.stack ? err.stack : err}\n`);
  process.exit(2);
});
