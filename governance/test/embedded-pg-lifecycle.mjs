// embedded-postgres 在模块加载时用 async-exit-hook 监听 beforeExit，
// 并在回调里 SIGINT 掉本进程全部集群，再 process.exit(0)。
// node:test 同样用 beforeExit 判断一轮测试是否结束，两者会叠在一起：
// 查询还在飞时集群被 fast shutdown，客户端抛出
// “terminating connection due to administrator command”，
// 或者迁移套件看到 “database system is shut down”。
// 这里挡住那个 beforeExit 监听，并让 stop() 先等连接池/客户端结束。
// 停库时后端还会对空闲连接发 57P01。node:test 把这次 uncaughtException
// 算回已经结束的用例或 beforeEach，所以空闲客户端上的这条错误要吃掉。
//
// ITEM-102：并发/重复运行健壮性集中在这里。
// - 端口：优先使用调用方给的端口；启动时若端口被占用（或未给端口）自动重新分配；
// - 启动失败：清理半启动进程与本次数据目录，换端口 + 独立数据目录有限重试；
// - 隔离：每个实例独占数据目录（同名目录冲突时自动加后缀），per-instance 库/种子互不共享；
// - 失败信息：保留原始日志并标注尝试次数与已尝试端口，便于定位。
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';

const EXIT_HOOK_EVENTS = ['beforeExit', 'exit', 'SIGHUP', 'SIGINT', 'SIGTERM', 'SIGBREAK', 'message'];

function isEmbeddedExitHook(listener) {
  if (typeof listener !== 'function') return false;
  return Function.prototype.toString.call(listener).includes('eventFilters');
}

function ignoreExitHook(event, listener) {
  return EXIT_HOOK_EVENTS.includes(event) && isEmbeddedExitHook(listener);
}

const originalOn = process.on.bind(process);
process.on = function embeddedPgOn(event, listener) {
  if (ignoreExitHook(event, listener)) return process;
  return originalOn(event, listener);
};
if (process.addListener !== process.on) {
  const originalAdd = process.addListener.bind(process);
  process.addListener = function embeddedPgAddListener(event, listener) {
    if (ignoreExitHook(event, listener)) return process;
    return originalAdd(event, listener);
  };
}
for (const event of EXIT_HOOK_EVENTS) {
  for (const listener of process.listeners(event)) {
    if (isEmbeddedExitHook(listener)) process.removeListener(event, listener);
  }
}

const { default: EmbeddedPostgresBase } = await import('embedded-postgres');

// 即使 process.on 没拦住，模块里登记过的退出钩子也拆掉，避免 beforeExit 里 SIGINT 全部集群。
const exitHookModule = await import('async-exit-hook');
const exitHook = exitHookModule.default ?? exitHookModule;
if (typeof exitHook.hookedEvents === 'function' && typeof exitHook.unhookEvent === 'function') {
  for (const event of exitHook.hookedEvents()) exitHook.unhookEvent(event);
}
for (const event of EXIT_HOOK_EVENTS) {
  for (const listener of process.listeners(event)) {
    if (isEmbeddedExitHook(listener)) process.removeListener(event, listener);
  }
}

function isAdminShutdownError(error) {
  const code = error?.code ?? '';
  const message = `${error?.message ?? ''}`;
  return code === '57P01'
    || message.includes('terminating connection due to administrator command')
    || message.includes('the database system is shutting down')
    || message.includes('database system is shut down');
}

// pg 在空闲连接上收到后端错误时会 pool.emit('error')；没有监听器就会变成 uncaughtException。
function guardAdminShutdownEmit(proto) {
  if (!proto || proto.emit?.name === 'embeddedPgGuardEmit') return;
  const original = proto.emit;
  function embeddedPgGuardEmit(type, ...args) {
    if (type === 'error' && isAdminShutdownError(args[0]) && this.listenerCount('error') === 0) return false;
    return original.apply(this, arguments);
  }
  proto.emit = embeddedPgGuardEmit;
}

const pgModule = await import('pg');
const pg = pgModule.default ?? pgModule;
guardAdminShutdownEmit(pg.Pool?.prototype);
guardAdminShutdownEmit(pg.Client?.prototype);

const MAX_ATTEMPTS = 4;
const MAX_PORT_PROBES = 20;
const RECENT_PORTS_LIMIT = 64;
const recentPorts = [];
let activeDataDirOwners = new Map();

const delay = (ms) => new Promise((resolveDelay) => setTimeout(resolveDelay, ms));

function rememberPort(port) {
  recentPorts.push(port);
  if (recentPorts.length > RECENT_PORTS_LIMIT) recentPorts.shift();
}

function probeFreePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolvePort(port)));
    });
  });
}

function testBind(port, host) {
  return new Promise((resolveBind) => {
    const server = createServer();
    server.unref();
    let settled = false;
    const finish = (state) => {
      if (settled) return;
      settled = true;
      try { server.close(); } catch { /* 未监听 */ }
      resolveBind(state);
    };
    server.once('error', (error) => {
      const code = error?.code ?? '';
      if (code === 'EADDRINUSE' || code === 'EACCES') finish('in-use');
      else if (code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT' || code === 'EPROTONOSUPPORT') finish('unsupported');
      else finish('unavailable');
    });
    server.listen(port, host, () => {
      server.close(() => finish('ok'));
    });
  });
}

async function isPortAvailable(port) {
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return false;
  if ((await testBind(port, '127.0.0.1')) !== 'ok') return false;
  const ipv6 = await testBind(port, '::1');
  return ipv6 === 'ok' || ipv6 === 'unsupported';
}

export function embeddedDataDir(here, name) {
  return join(here, `../.pgdata-test-${name}-${process.pid}-${randomUUID().slice(0, 8)}`);
}

export async function freePort(options = {}) {
  const avoid = options.avoid instanceof Set ? options.avoid : new Set(options.avoid ?? []);
  for (let attempt = 1; attempt <= MAX_PORT_PROBES; attempt += 1) {
    const port = await probeFreePort();
    if (avoid.has(port) || recentPorts.includes(port)) continue;
    if (!(await isPortAvailable(port))) continue;
    rememberPort(port);
    return port;
  }
  throw new Error(`could not allocate a free TCP port after ${MAX_PORT_PROBES} attempts`);
}

// 语义错误（编码/locale/initdb 参数等）必须原样抛出，不能靠换端口/换目录重试掩盖；
// 这里只匹配资源竞争、残留目录/进程与共享库/共享内存类瞬时启动失败。
function isRetryableFailure(detail) {
  if (/invalid byte sequence|initdb: error: invalid (?:locale|encoding)|encoding .*does not match locale/i.test(detail)) {
    return false;
  }
  const transientPatterns = [
    /EADDRINUSE|already in use|Address already in use|could not bind|bind\(\) failed|could not create any TCP\/IP sockets|Only one usage of each socket address|protocol\/network address\/port/i,
    /could not create shared memory segment|pre-existing shared memory block|shared memory/i,
    /could not create lock file|lock file .*already exists|postmaster\.pid|is already running|could not open lock file/i,
    /could not load library|could not access file|is being used by another process|used by another process|EBUSY|resource busy|sharing violation/i,
    /directory .*exists but is not empty|data directory .*exists/i,
  ];
  return transientPatterns.some((pattern) => pattern.test(detail));
}

function detailOf(logs, error) {
  return `${logs.join('')}\n${error?.message ?? error ?? ''}`.trim() || 'embedded postgres failed';
}

async function removeDir(dir) {
  if (!dir) return;
  try {
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  } catch {
    // Windows 上 postgres 退出后句柄可能晚释放；stop()/after 钩子会再尝试一次。
  }
}

export class EmbeddedPostgres extends EmbeddedPostgresBase {
  #timer;
  #resources = [];
  #shuttingDown = false;
  #stopping;
  #initialised = false;
  #started = false;
  #baseDatabaseDir;
  #triedPorts = new Set();
  #ownedDataDirs = new Set();
  #attemptLogs = [];
  #userOnLog;

  constructor(options = {}) {
    super(options);
    // postgres 若已脱离成孤儿进程，子进程句柄不再占住事件循环，
    // beforeExit 就会在用例中途触发。这个定时器把循环留到 stop()。
    this.#timer = setInterval(() => {}, 2 ** 31 - 1);

    if (options.port == null || Number(options.port) <= 0) this.options.port = 0;
    if (options.databaseDir == null) {
      const base = join(process.cwd(), `.pgdata-embedded-${process.pid}-${randomUUID().slice(0, 8)}`);
      this.options.databaseDir = this.#claimDataDir(base);
    } else {
      this.options.databaseDir = this.#claimDataDir(String(options.databaseDir));
    }
    this.#baseDatabaseDir = this.options.databaseDir;

    const configuredOnLog = this.options.onLog;
    this.#userOnLog = typeof configuredOnLog === 'function' ? configuredOnLog : console.log;
    this.options.onLog = (message) => {
      const text = String(message);
      this.#attemptLogs.push(text);
      if (this.#attemptLogs.length > 500) this.#attemptLogs.shift();
      this.#userOnLog(message);
    };
  }

  get dataDirs() {
    return [...this.#ownedDataDirs];
  }

  #claimDataDir(candidate) {
    let dir = candidate;
    let suffix = 1;
    while (activeDataDirOwners.has(resolve(dir))) {
      dir = `${candidate}-${suffix}-${randomUUID().slice(0, 4)}`;
      suffix += 1;
    }
    activeDataDirOwners.set(resolve(dir), this);
    this.#ownedDataDirs.add(dir);
    return dir;
  }

  #releaseDataDir(dir) {
    if (!dir) return;
    if (activeDataDirOwners.get(resolve(dir)) === this) activeDataDirOwners.delete(resolve(dir));
  }

  #claimRetryDataDir(attempt) {
    const candidate = `${this.#baseDatabaseDir}-r${attempt}-${randomUUID().slice(0, 4)}`;
    const dir = this.#claimDataDir(candidate);
    this.options.databaseDir = dir;
    return dir;
  }

  async #allocatePort(avoid = new Set()) {
    const next = await freePort({ avoid });
    this.#triedPorts.add(next);
    return next;
  }

  async #ensureAvailablePort() {
    let port = Number(this.options.port);
    if (!Number.isInteger(port) || port <= 0) {
      port = await this.#allocatePort(this.#triedPorts);
      this.options.port = port;
      return port;
    }
    if (await isPortAvailable(port)) {
      this.#triedPorts.add(port);
      return port;
    }
    this.#triedPorts.add(port);
    const next = await this.#allocatePort(this.#triedPorts);
    this.options.port = next;
    try {
      this.#userOnLog(`[embedded-pg] requested port ${port} is already in use; using dynamically allocated port ${next}\n`);
    } catch { /* 日志回调不应影响启动 */ }
    return next;
  }

  async #initialiseCurrent() {
    const logs = [];
    const previousLogs = this.#attemptLogs;
    this.#attemptLogs = logs;
    try {
      await this.#ensureAvailablePort();
      if (this.options.persistent === false && this.options.databaseDir) {
        await removeDir(this.options.databaseDir);
      }
      await super.initialise();
      this.#initialised = true;
    } catch (error) {
      const detail = detailOf(logs, error);
      const wrapped = this.#wrapFailure('initialise', detail, error);
      await this.#cleanupFailedAttempt();
      throw Object.assign(wrapped, { retryable: isRetryableFailure(detail) });
    } finally {
      if (previousLogs.length) this.#attemptLogs = [...previousLogs, ...logs];
    }
  }

  async initialise() {
    let lastError;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        if (attempt > 1) {
          if (this.options.persistent === false || !this.#initialised) {
            this.options.port = await this.#allocatePort(this.#triedPorts);
            this.#claimRetryDataDir(attempt);
          }
        }
        await this.#initialiseCurrent();
        return;
      } catch (error) {
        lastError = error;
        const retryable = error?.retryable === true;
        if (!retryable || attempt === MAX_ATTEMPTS) {
          clearInterval(this.#timer);
          throw this.#finalFailure('initialise', error, attempt);
        }
        this.#notifyRetry('initialise', attempt, error);
      }
    }
    clearInterval(this.#timer);
    throw lastError;
  }

  async #runStartAttempt() {
    const logs = [];
    this.#attemptLogs = logs;
    await this.#ensureAvailablePort();
    let settled = false;
    const startPromise = super.start();
    const wrapped = startPromise.then(
      () => { settled = true; return { ok: true }; },
      (error) => { settled = true; return { ok: false, error }; },
    );
    let child = this.process;
    if (!child) {
      child = await new Promise((resolveChild) => {
        const timer = setInterval(() => {
          if (this.process) {
            clearInterval(timer);
            resolveChild(this.process);
          } else if (settled) {
            clearInterval(timer);
            resolveChild(null);
          }
        }, 5);
      });
    }
    if (!child) {
      const outcome = await wrapped;
      if (outcome.ok) return;
      throw outcome.error ?? new Error('embedded postgres exited before becoming ready');
    }
    let onExit;
    let onError;
    const exitOutcome = new Promise((resolveExit) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolveExit({ kind: 'exit' });
        return;
      }
      onExit = () => resolveExit({ kind: 'exit' });
      onError = (error) => resolveExit({ kind: 'error', error });
      child.once('exit', onExit);
      child.once('error', onError);
    });
    let timeoutTimer;
    const timeoutOutcome = new Promise((resolveTimeout) => {
      timeoutTimer = setTimeout(() => resolveTimeout({ kind: 'timeout' }), 60000);
    });
    let outcome;
    try {
      outcome = await Promise.race([wrapped, exitOutcome, timeoutOutcome]);
    } finally {
      clearTimeout(timeoutTimer);
      if (onExit) child.removeListener('exit', onExit);
      if (onError) child.removeListener('error', onError);
    }
    if (outcome.kind === 'exit') {
      startPromise.catch(() => {});
      throw new Error('postgres exited before becoming ready');
    }
    if (outcome.kind === 'error') {
      startPromise.catch(() => {});
      throw outcome.error;
    }
    if (outcome.kind === 'timeout') {
      startPromise.catch(() => {});
      const error = new Error('postgres did not become ready within 60000ms');
      error.code = 'ETIMEDOUT';
      throw error;
    }
    if (!outcome.ok) {
      throw outcome.error ?? new Error('embedded postgres failed to start');
    }
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error('postgres exited immediately after startup');
    }
    const startLogs = logs.join('');
    const bindFailure = /could not bind[^\n]*(?:Address already in use|Only one usage|Permission denied)|Address already in use|Only one usage of each socket address|EADDRINUSE/i.test(startLogs);
    if (bindFailure) {
      const error = new Error('postgres reported a bind conflict during startup');
      error.code = 'EADDRINUSE';
      throw error;
    }
    this.#started = true;
  }

  async start() {
    if (!this.#initialised) await this.initialise();
    let lastError;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      if (attempt > 1) {
        this.options.port = await this.#allocatePort(this.#triedPorts);
        this.#claimRetryDataDir(attempt);
        try {
          await this.#initialiseCurrent();
        } catch (error) {
          lastError = error;
          if (error?.retryable !== true || attempt === MAX_ATTEMPTS) {
            clearInterval(this.#timer);
            throw this.#finalFailure('initialise', error, attempt);
          }
          this.#notifyRetry('initialise', attempt, error);
          continue;
        }
      }
      try {
        await this.#runStartAttempt();
        return;
      } catch (error) {
        const detail = detailOf(this.#attemptLogs, error);
        const wrapped = this.#wrapFailure('start', detail, error);
        lastError = wrapped;
        await this.#cleanupFailedAttempt();
        if (!isRetryableFailure(detail) || attempt === MAX_ATTEMPTS) {
          clearInterval(this.#timer);
          throw this.#finalFailure('start', wrapped, attempt);
        }
        this.#notifyRetry('start', attempt, wrapped);
      }
    }
    clearInterval(this.#timer);
    throw lastError;
  }

  #wrapFailure(stage, detail, cause) {
    const error = new Error(detail);
    error.stage = stage;
    error.cause = cause;
    if (cause?.code) error.code = cause.code;
    return error;
  }

  #finalFailure(stage, error, attempts) {
    const ports = [...this.#triedPorts].join(', ') || 'n/a';
    const wrapped = new Error(
      `embedded postgres ${stage} failed after ${attempts} attempt(s) (ports tried: ${ports}): ${error?.message ?? error}`,
    );
    wrapped.cause = error?.cause ?? error;
    if (error?.code) wrapped.code = error.code;
    wrapped.attempts = attempts;
    wrapped.portsTried = [...this.#triedPorts];
    return wrapped;
  }

  #notifyRetry(stage, attempt, error) {
    const currentPort = this.options.port;
    try {
      this.#userOnLog(
        `[embedded-pg] ${stage} attempt ${attempt}/${MAX_ATTEMPTS} failed on port ${currentPort}: ${error?.message?.split('\n').slice(-2).join(' ').slice(0, 240)}\n`,
      );
    } catch {
      // 日志回调不应影响重试本身。
    }
  }

  async #cleanupFailedAttempt() {
    this.#initialised = false;
    this.#started = false;
    await this.#terminateChild();
    if (this.options.persistent === false && this.options.databaseDir) {
      await removeDir(this.options.databaseDir);
      this.#releaseDataDir(this.options.databaseDir);
    }
  }

  #disposeChild(child) {
    if (!child) return;
    try { child.stdout?.destroy(); } catch { /* 忽略 */ }
    try { child.stderr?.destroy(); } catch { /* 忽略 */ }
    try { child.stdin?.destroy(); } catch { /* 忽略 */ }
    try { child.removeAllListeners?.(); } catch { /* 忽略 */ }
  }

  // Windows 上 taskkill /f 会先杀 postmaster，留下去不掉的 io_worker 子进程；
  // 优先用同目录的 pg_ctl 做 fast stop，由 postgres 自己回收 worker，失败再回退 taskkill。
  async #pgCtlStop(child, mode = 'fast', timeoutSeconds = 10) {
    if (process.platform !== 'win32' || !child?.spawnfile || !this.options?.databaseDir) return false;
    const pgCtl = join(dirname(child.spawnfile), 'pg_ctl.exe');
    if (!existsSync(pgCtl)) return false;
    const childExit = new Promise((resolveExit) => {
      if (child.exitCode !== null || child.signalCode !== null) resolveExit(true);
      else child.once('exit', () => resolveExit(true));
    });
    const code = await new Promise((resolveCode) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolveCode(value);
      };
      try {
        const pgCtlProcess = spawn(pgCtl, ['-D', this.options.databaseDir, '-m', mode, '-w', '-t', String(timeoutSeconds)], {
          stdio: 'ignore',
          windowsHide: true,
        });
        pgCtlProcess.once('error', () => finish(-1));
        pgCtlProcess.once('exit', (exitCode) => finish(exitCode ?? -1));
      } catch {
        finish(-1);
      }
    });
    if (code !== 0) return false;
    await Promise.race([childExit, delay(2000)]);
    return true;
  }

  async #terminateChild(timeoutMs = 3000) {
    const child = this.process;
    if (!child) return;
    const running = child.exitCode === null && child.signalCode === null;
    if (running) {
      let exited;
      try {
        exited = new Promise((resolveExit) => child.once('exit', resolveExit));
      } catch {
        exited = Promise.resolve();
      }
      if (!(await this.#pgCtlStop(child))) {
        try {
          if (process.platform === 'win32' && child.pid) {
            spawn('taskkill', ['/pid', String(child.pid), '/f', '/t'], { stdio: 'ignore' }).on('error', () => {});
          } else {
            child.kill('SIGINT');
          }
        } catch {
          try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
        }
        const exitedInTime = await Promise.race([exited.then(() => true), delay(timeoutMs).then(() => false)]);
        if (!exitedInTime) {
          try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
          await Promise.race([exited, delay(1000)]);
        }
      }
    }
    this.#disposeChild(child);
    this.process = undefined;
  }

  track(resource) {
    if (!resource || this.#resources.includes(resource)) return resource;
    this.#resources.push(resource);
    if (typeof resource.on === 'function') {
      resource.on('error', (error) => {
        if (this.#shuttingDown || isAdminShutdownError(error)) return;
        process.nextTick(() => { throw error; });
      });
    }
    return resource;
  }

  stop() {
    if (this.#stopping) return this.#stopping;
    this.#shuttingDown = true;
    this.#stopping = this.#drainAndStop();
    return this.#stopping;
  }

  async #drainAndStop() {
    // 定时器留到停库结束再清，避免 beforeExit 在 end()/SIGINT 途中把退出钩子跑起来。
    try {
      for (const resource of this.#resources) {
        try { await resource.end(); } catch { /* 已经关掉 */ }
      }
      const child = this.process;
      const running = child && child.exitCode === null && child.signalCode === null;
      if (running) {
        const graceful = await this.#pgCtlStop(child);
        if (!graceful) {
          const stopped = await Promise.race([
            super.stop().then(() => true).catch(() => true),
            delay(3000).then(() => false),
          ]);
          if (!stopped || (this.process && this.process.exitCode === null && this.process.signalCode === null)) {
            await this.#terminateChild();
          }
        }
      }
      if (child) this.#disposeChild(child);
      this.process = undefined;
    } finally {
      if (this.options?.persistent === false) {
        for (const dir of this.#ownedDataDirs) await removeDir(dir);
      }
      for (const dir of this.#ownedDataDirs) this.#releaseDataDir(dir);
      this.#ownedDataDirs.clear();
      clearInterval(this.#timer);
    }
  }
}

export async function bootEmbeddedPostgres(options = {}) {
  const epg = new EmbeddedPostgres(options);
  try {
    await epg.initialise();
    await epg.start();
    return epg;
  } catch (error) {
    await epg.stop().catch(() => {});
    throw error;
  }
}

export default EmbeddedPostgres;
