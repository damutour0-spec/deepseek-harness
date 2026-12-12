// embedded-postgres 在模块加载时用 async-exit-hook 监听 beforeExit，
// 并在回调里 SIGINT 掉本进程全部集群，再 process.exit(0)。
// node:test 同样用 beforeExit 判断一轮测试是否结束，两者会叠在一起：
// 查询还在飞时集群被 fast shutdown，客户端抛出
// “terminating connection due to administrator command”，
// 或者迁移套件看到 “database system is shut down”。
// 这里挡住那个 beforeExit 监听，并让 stop() 先等连接池/客户端结束。
// 停库时后端还会对空闲连接发 57P01。node:test 把这次 uncaughtException
// 算回已经结束的用例或 beforeEach，所以空闲客户端上的这条错误要吃掉。
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';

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

export function embeddedDataDir(here, name) {
  return join(here, `../.pgdata-test-${name}-${process.pid}-${randomUUID().slice(0, 8)}`);
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
}

function isAddrInUse(detail) {
  return /EADDRINUSE|already in use|Address already in use/i.test(detail);
}

export class EmbeddedPostgres extends EmbeddedPostgresBase {
  #timer;
  #resources = [];
  #shuttingDown = false;
  #stopping;

  constructor(options = {}) {
    super(options);
    // postgres 若已脱离成孤儿进程，子进程句柄不再占住事件循环，
    // beforeExit 就会在用例中途触发。这个定时器把循环留到 stop()。
    this.#timer = setInterval(() => {}, 2 ** 31 - 1);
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
        await super.stop();
        return;
      }
      if (this.options?.persistent === false && this.options.databaseDir) {
        await rm(this.options.databaseDir, { recursive: true, force: true }).catch(() => {});
      }
    } finally {
      clearInterval(this.#timer);
    }
  }
}

export async function bootEmbeddedPostgres(options) {
  let lastError;
  let databaseDir = options.databaseDir;
  let port = options.port;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const logs = [];
    const epg = new EmbeddedPostgres({
      ...options,
      databaseDir,
      port,
      onLog: (message) => {
        logs.push(String(message));
        if (options.onLog) options.onLog(message);
        else console.log(message);
      },
    });
    try {
      await epg.initialise();
      await epg.start();
      return epg;
    } catch (error) {
      const detail = `${logs.join('')}\n${error?.message ?? error ?? ''}`;
      const wrapped = new Error(detail.trim() || 'embedded postgres failed to start');
      wrapped.cause = error;
      lastError = wrapped;
      await Promise.race([
        epg.stop().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
      if (!isAddrInUse(detail) || attempt === 3) throw wrapped;
      port = await freePort();
      databaseDir = `${options.databaseDir}-r${attempt}`;
    }
  }
  throw lastError;
}

export default EmbeddedPostgres;
