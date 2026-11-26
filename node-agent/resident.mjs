// 常驻监督进程：按需签发短期令牌、异常重启、退避与 offline 上报。
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNodeProductionConfig, nodeMtlsOptions, transportRequest } from './transport.mjs';
import {
  RUNTIME_IDENTITY_TOKEN_PATH,
  createRitProvider,
  createRitTokenFetcher,
  describeRitState,
  resolveRitConfig,
  ritAuthorizationHeader,
} from './rit.mjs';

export const parseEnvText = (text) => Object.fromEntries(text.split(/\r?\n/).flatMap((line) => {
  const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
  return match ? [[match[1], match[2]]] : [];
}));
export const restartDelay = (failures, minMs, maxMs) => Math.min(maxMs, minMs * (2 ** Math.max(0, failures - 1)));

const __dirname = dirname(fileURLToPath(import.meta.url));
const wait = (ms) => new Promise((resolveWait) => setTimeout(resolveWait, ms));

async function main() {
  const configFile = process.env.RESIDENT_CONFIG ?? join(__dirname, 'resident.env');
  const fileConfig = existsSync(configFile) ? parseEnvText(readFileSync(configFile, 'utf8')) : {};
  const config = { ...fileConfig, ...process.env };
  assertNodeProductionConfig(config);
  const mtlsOptions = nodeMtlsOptions(config);
  const controlPlane = (config.CONTROL_PLANE ?? 'http://localhost:3000').replace(/\/$/, '');
  const nodeId = config.NODE_ID;
  const instanceId = config.INSTANCE_ID;
  if (!nodeId || !instanceId) throw new Error('resident.env requires NODE_ID and INSTANCE_ID');

  const logDir = resolve(__dirname, config.RESIDENT_LOG_DIR ?? '.runtime');
  mkdirSync(logDir, { recursive: true });
  const lockFile = join(logDir, 'node-agent-resident.lock');
  const stateFile = join(logDir, 'node-agent-resident-state.json');
  const stopFile = join(logDir, 'node-agent-resident.stop');
  const supervisorLog = join(logDir, 'node-agent-resident-supervisor.log');
  const agentOut = join(logDir, 'node-agent-resident.out.log');
  const agentErr = join(logDir, 'node-agent-resident.err.log');
  const minDelay = Number(config.RESIDENT_RESTART_MIN_MS ?? 5000);
  const maxDelay = Number(config.RESIDENT_RESTART_MAX_MS ?? 60000);
  const stableMs = Number(config.RESIDENT_STABLE_MS ?? 60000);
  const tokenTtl = Number(config.ENROLLMENT_TOKEN_TTL_SECONDS ?? 3600);
  const log = (message) => {
    const line = `${new Date().toISOString()} [resident] ${message}\n`;
    appendFileSync(supervisorLog, line);
    process.stdout.write(line);
  };
  // P1-19：离线心跳（runtime-instances/:id/heartbeat）在 RIT enforce 下必须带 RIT。
  // token 只存在内存；失败 fail-closed（offline 上报被服务端拒绝，supervisor 继续重试）。
  const ritConfig = resolveRitConfig(config);
  const ritProvider = createRitProvider({
    config: ritConfig,
    fetchToken: createRitTokenFetcher({
      url: `${controlPlane}/api/v1${RUNTIME_IDENTITY_TOKEN_PATH}`,
      request: (url, init) => transportRequest(url, init, mtlsOptions),
    }),
    onStateChange: (state) => log(describeRitState(state)),
  });
  const writeState = (childPid = null) => {
    const temp = `${stateFile}.${process.pid}.tmp`;
    writeFileSync(temp, JSON.stringify({ supervisorPid: process.pid, childPid, nodeId, instanceId, updatedAt: new Date().toISOString() }));
    renameSync(temp, stateFile);
  };
  const pidRunning = (pid) => {
    if (!pid) return false;
    try { process.kill(pid, 0); return true; } catch { return false; }
  };
  if (existsSync(lockFile)) {
    let previousPid = null;
    try { previousPid = Number(JSON.parse(readFileSync(lockFile, 'utf8')).pid); } catch {}
    if (pidRunning(previousPid) && previousPid !== process.pid) throw new Error(`another resident supervisor is running: pid=${previousPid}`);
    rmSync(lockFile, { force: true });
  }
  const lockFd = openSync(lockFile, 'wx');
  writeFileSync(lockFd, JSON.stringify({ pid: process.pid }));
  closeSync(lockFd);
  rmSync(stopFile, { force: true });

  const api = async (path, method = 'GET', body, extraHeaders = {}) => {
    const response = await transportRequest(`${controlPlane}/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...extraHeaders },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, mtlsOptions);
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 200)}`);
    return text ? JSON.parse(text) : null;
  };
  const reportOffline = async () => {
    try {
      const data = await api('/runtime-instances');
      const current = (data.items ?? []).find((item) => item.id === instanceId);
      if (!current) return;
      const ritState = ritConfig.enabled ? await ritProvider.getToken() : null;
      const ritHeader = ritAuthorizationHeader(ritState);
      await api(`/runtime-instances/${instanceId}/heartbeat`, 'POST', {
        observedArtifactId: current.observed_artifact_id,
        observedDigest: current.observed_digest,
        status: 'offline',
        acceptNewTasks: false,
      }, ritHeader ? { authorization: ritHeader } : {});
      log(`instance ${instanceId} reported offline`);
    } catch (error) {
      log(`offline report skipped: ${error.message}`);
    }
  };
  let child = null;
  let starting = false;
  let stopping = false;
  let failures = 0;
  let restartTimer = null;
  let stableTimer = null;
  const scheduleRestart = () => {
    if (stopping || restartTimer) return;
    const delay = restartDelay(failures, minDelay, maxDelay);
    log(`restart scheduled in ${delay}ms (failure streak ${failures})`);
    restartTimer = setTimeout(() => {
      restartTimer = null;
      void startAgent();
    }, delay);
  };

  const startAgent = async () => {
    if (starting || stopping || child) return;
    starting = true;
    try {
      const enrollment = await api('/enrollment-tokens', 'POST', {
        nodeId,
        tenantId: config.TENANT_ID ?? 'default',
        ttlSeconds: tokenTtl,
      });
      if (!enrollment.token) throw new Error('governance returned no enrollment token');
      const out = openSync(agentOut, 'a');
      const err = openSync(agentErr, 'a');
      const startedAt = Date.now();
      child = spawn(process.env.RESIDENT_NODE ?? process.execPath, [join(__dirname, 'node-agent.mjs')], {
        cwd: __dirname,
        env: { ...config, ENROLLMENT_TOKEN: enrollment.token },
        stdio: ['ignore', out, err],
        windowsHide: true,
      });
      closeSync(out);
      closeSync(err);
      const startedChild = child;
      writeState(child.pid);
      log(`agent started pid=${child.pid}; fresh token ttl=${tokenTtl}s`);
      stableTimer = setTimeout(() => {
        if (child === startedChild && Date.now() - startedAt >= stableMs) {
          failures = 0;
          log(`agent pid=${startedChild.pid} reached stable runtime`);
        }
      }, stableMs);
      child.once('error', (error) => log(`agent process error pid=${startedChild.pid}: ${error.message}`));
      child.once('exit', (code, signal) => {
        if (child !== startedChild) return;
        child = null;
        if (stableTimer) clearTimeout(stableTimer);
        writeState();
        log(`agent exited pid=${startedChild.pid} code=${code} signal=${signal}`);
        if (stopping) return;
        failures += 1;
        void reportOffline().finally(scheduleRestart);
      });
    } catch (error) {
      failures += 1;
      log(`agent start failed: ${error.message}`);
      scheduleRestart();
    } finally {
      starting = false;
    }
  };

  const stop = async (reason) => {
    if (stopping) return;
    stopping = true;
    if (restartTimer) clearTimeout(restartTimer);
    if (stableTimer) clearTimeout(stableTimer);
    log(`stopping: ${reason}`);
    const current = child;
    if (current) {
      const exited = once(current, 'exit');
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(current.pid), '/T', '/F'], { stdio: 'ignore' });
      } else {
        current.kill();
      }
      await Promise.race([exited, wait(10000)]);
    }
    await reportOffline();
    rmSync(lockFile, { force: true });
    rmSync(stateFile, { force: true });
    rmSync(stopFile, { force: true });
    log('resident supervisor stopped');
    process.exit(0);
  };
  process.on('SIGINT', () => { void stop('SIGINT'); });
  process.on('SIGTERM', () => { void stop('SIGTERM'); });
  setInterval(() => {
    if (existsSync(stopFile)) void stop('stop file requested');
  }, 1000);
  writeState();
  log(`supervisor started pid=${process.pid}; node=${nodeId} instance=${instanceId}`);
  // P1-19：预热 RIT（fire-and-forget；失败不阻塞 supervisor 起 node-agent）。
  if (ritConfig.enabled) ritProvider.pulse().catch(() => {});
  await startAgent();
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main().catch((error) => {
  console.error(`[resident] fatal: ${error.message}`);
  process.exit(1);
});
