/**
 * EAAGP-PHASE2-P0 / task-83 + task-84：SSH 程序写执行器（Tiptop `czzp003`）。
 *
 * 契约：docs/contracts/phase2-erp-mcp-adapter.md §5.4 / §7。
 *
 * task-84 语义修正（Manager 2026-11-25 实测）：
 *   `fglrun ./czzp003.42r AEMF-21120002` → `E000|发放成功 sfb04 1->2, sfb24=N`，rc=0；
 *   Oracle `sfb04` 实际 1→2。**czzp003 是“发放”动作，成功码是 `E000`（不是 '4'）**；
 *   程序输出里的 `sfb04 <from>-><to>` 才是目标状态，由上层回读 Oracle 校验该 `to`。
 *
 * task-85 两阶段 target（程序第二个 argv；Manager 已读源码 `c_asf_release.4gl`）：
 *   - `release`（默认）：`sfb04 '1'→'2'`（同时 sfb251=TODAY、sfb23='Y'、sfb24 按 ecm_file、sfb87='Y'、sfb43='1'）；
 *   - `issue4`：`sfb04 '2'/'3'→'4'`；
 *   - 输出码：`E000|发放成功 sfb04 <from>-><to>` / `E000|标记成功 sfb04 <from>->4` /
 *     `E000|already_released sfb04=<2|3|4>`（幂等）；`E001` 不存在 / `E002` 已作废 /
 *     `E003` 状态不允许或 target 非法 / `E004` 无备料（仅 release）/ `E009` SQL 错误。
 *   - 成功判定仍由上层（`erp-ssh-write.ts`）回读 Oracle：`sfb04` 必须等于解析出的 `to`
 *     （release→2；issue4→4；`already_released` 则等于报告中的当前状态，changed=false）。
 *
 * 设计要点：
 *   - 固定脚本模板（外部不可拼接 shell）：工单号先过 `^[A-Za-z0-9_-]{1,32}$`，再以**单引号独立 argv**
 *     传给 `fglrun ./czzp003.42r`；命令里没有任何来自调用方的其它片段；
 *   - 固定 profile + 工作目录：
 *       `. /u1/usr/profile/profile.topprod >/dev/null 2>&1; cd /u1/topprod/topcust/czz/42r && fglrun ./czzp003.42r '<WO>'`
 *   - 主机密钥 pin（`hostVerifier` 计算 SHA256 并精确比对）；未配置/不匹配一律 fail-closed；
 *   - 旧算法：`serverHostKey=['ssh-rsa','rsa-sha2-256','rsa-sha2-512']`，KEX 列表含 group14-sha1/group1-sha1
 *     （Manager 实测该主机必须允许 `ssh-rsa`）；
 *   - 输出映射（不把未知/失败当成功）：
 *       `E000|...` → 候选成功（程序已执行）；解析 `sfb04 <from>-><to>`（或 `already_released sfb04=<x>`），
 *          由上层回读校验目标状态；
 *       `E001|` → ERP_NOT_FOUND；`E002|` → ERP_STATUS_TRANSITION_DENIED（已作废）；
 *       `E003|` → ERP_STATUS_TRANSITION_DENIED（状态不允许或 target 非法；message 保留程序中文）；
 *       `E004|` → ERP_MATERIAL_LIST_NOT_GENERATED（无备料，仅 release）；
 *       `E009|` → ERP_PROGRAM_FAILED（SQL 错误，reasonCode=SQL_ERROR）；
 *       其它 `Exxx|` / 无成功码 / 超时 / SSH 失败 → ERP_PROGRAM_FAILED；
 *   - E000 与 rc≠0 同时出现属异常：**以程序输出 + Oracle 回读为准**（rc 记入摘要供审计/对账，
 *     避免“实际已写却报 FAILED”的 task-83 缺陷）；
 *   - stdout/stderr 只保留脱敏后的一行摘要（截断），错误信息绝不含口令/原始堆栈。
 */
import { createHash } from 'node:crypto';
import ssh2 from 'ssh2';
import type { Client as SshClient, ClientChannel } from 'ssh2';
import { ERP_ERROR_CODES, ErpError, type ErpErrorCode } from './erp-errors.js';
import {
  assertErpSshConfiguration,
  parseSshCredentialPayload,
  type ErpSshSettings,
} from './erp-ssh-config.js';
import type { ErpProgramSummary, ErpProgramTarget, SecretResolver } from './erp-types.js';

/* ==================== 固定程序模板 ==================== */

export const ERP_CZZP003_PROGRAM = 'czzp003.42r';
export const ERP_CZZP003_PROGRAM_PATH = '/u1/topprod/topcust/czz/42r/czzp003.42r';
export const ERP_SSH_TOPPROD_PROFILE = '/u1/usr/profile/profile.topprod';
export const ERP_CZZP003_WORKDIR = '/u1/topprod/topcust/czz/42r';
/** 工单号白名单（Manager 指定）：只允许字母/数字/下划线/连字符，1..32 位。 */
export const ERP_PROGRAM_WORK_ORDER_PATTERN = /^[A-Za-z0-9_-]{1,32}$/;

/** 已确认的程序错误码（失败语义，均不报成功；task-85 补 E003/E004/E009）。 */
export const ERP_PROGRAM_ERROR_CODES: Readonly<Record<string, string>> = Object.freeze({
  E001: 'PROGRAM_NOT_FOUND',
  E002: 'PROGRAM_WORK_ORDER_VOID',
  E003: 'PROGRAM_STATUS_TRANSITION_DENIED',
  E004: 'PROGRAM_MATERIAL_LIST_MISSING',
  E009: 'PROGRAM_SQL_ERROR',
});

/**
 * task-84：已确认的成功码（Manager 实测 `E000|发放成功 sfb04 1->2, sfb24=N`）。
 * 程序是“发放”动作：成功后 `sfb04` 由程序决定（实测 1→2），不是固定的 '4'。
 */
export const ERP_PROGRAM_SUCCESS_CODE = 'E000';
export const ERP_PROGRAM_SUCCESS_CODES: Readonly<Record<string, string>> = Object.freeze({
  E000: 'PROGRAM_ISSUE_SUCCESS',
});
/** 程序业务语义（审计/结果/文档共用）。 */
export const ERP_PROGRAM_ACTION = '发放';

/**
 * task-85：两阶段 target 规格（程序第二个 argv）。
 *   - `release`：发放 `sfb04 '1'→'2'`；`2/3/4` 时程序返回 `already_released`（幂等未变更）；
 *   - `issue4` ：发料 `sfb04 '2'/'3'→'4'`；`4` 时程序返回 `already_released`。
 */
export interface ErpProgramTargetSpec {
  /** 程序 argv 取值（= target 本身，显式传参便于审计）。 */
  readonly argv: ErpProgramTarget;
  /** 该阶段成功后 Oracle `sfb04` 的期望值。 */
  readonly expectedStatus: string;
  /** 业务标签（文档/错误信息用）。 */
  readonly label: string;
  /** 适配器允许进入程序的写前状态（程序对已发放状态返回 already_released）。 */
  readonly allowedFromStatuses: readonly string[];
  /** `already_released` 时可接受的程序报告状态（防御矛盾输出）。 */
  readonly alreadyReleasedStatuses: readonly string[];
}

export const ERP_PROGRAM_TARGETS: Readonly<Record<ErpProgramTarget, ErpProgramTargetSpec>> = Object.freeze({
  release: Object.freeze({
    argv: 'release',
    expectedStatus: '2',
    label: '发放',
    allowedFromStatuses: Object.freeze(['1', '2', '3', '4']),
    alreadyReleasedStatuses: Object.freeze(['2', '3', '4']),
  }),
  issue4: Object.freeze({
    argv: 'issue4',
    expectedStatus: '4',
    label: '发料',
    allowedFromStatuses: Object.freeze(['2', '3', '4']),
    alreadyReleasedStatuses: Object.freeze(['4']),
  }),
});

export const ERP_PROGRAM_TARGET_VALUES = Object.freeze(['release', 'issue4'] as const);
/** 缺省 target（保持既有调用方行为：发放 1→2）。 */
export const ERP_PROGRAM_DEFAULT_TARGET: ErpProgramTarget = 'release';

/**
 * 校验两阶段 target：只接受 `release` / `issue4`（大小写/空白归一）。
 * 非法值 → `ERP_TARGET_STATUS_INVALID`（422），写服务在触达 ERP 前拒绝。
 */
export function assertErpProgramTarget(value: unknown): ErpProgramTarget {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    return ERP_PROGRAM_DEFAULT_TARGET;
  }
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (normalized === 'release' || normalized === 'issue4') return normalized;
  throw new ErpError(
    ERP_ERROR_CODES.TARGET_STATUS_INVALID,
    `ERP program target ${JSON.stringify(value)} is not allowed; expected one of ${ERP_PROGRAM_TARGET_VALUES.join('/')}`,
    { details: { target: typeof value === 'string' ? value : null } },
  );
}

/* ==================== 程序输出解析 ==================== */
/** 程序输出中的状态迁移（`sfb04 1->2` / `sfb04: 1 => 2` / `sfb04 1→2`）。 */
const STATUS_TRANSITION_LINE = /sfb04\s*[:=]?\s*([0-9A-Za-z]{1,8})\s*(?:->|=>|→|➜)\s*([0-9A-Za-z]{1,8})/i;
/** 程序幂等输出：`already_released sfb04=<2|3|4>`。 */
const ALREADY_RELEASED_LINE = /already_released\s+sfb04\s*[:=]\s*([0-9A-Za-z]{1,8})/i;

/**
 * 解析程序 stdout 中的 `sfb04 <from>-><to>`（取首个匹配）。
 * 解析失败返回 null（上层 fail-closed：不猜目标状态）。
 */
export function parseProgramStatusTransition(
  stdout: string | null | undefined,
): { from: string; to: string } | null {
  const match = STATUS_TRANSITION_LINE.exec(String(stdout ?? ''));
  if (!match) return null;
  const from = match[1].trim();
  const to = match[2].trim();
  if (!from || !to) return null;
  return { from, to };
}

/**
 * 解析程序幂等输出 `already_released sfb04=<x>`（task-85）。
 * 解析失败返回 null（上层 fail-closed，不猜当前状态）。
 */
export function parseProgramAlreadyReleased(
  stdout: string | null | undefined,
): { status: string } | null {
  const match = ALREADY_RELEASED_LINE.exec(String(stdout ?? ''));
  if (!match) return null;
  const status = match[1].trim();
  if (!status) return null;
  return { status };
}

/**
 * 工单号校验：拒绝空白/引号/分号/`$`/反引号/路径分隔符等一切 shell 元字符。
 * 这是“工单号作为独立 argv”的第一道防线（第二道是单引号包裹）。
 */
export function assertProgramWorkOrderNo(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ErpError(ERP_ERROR_CODES.INVALID_ARGUMENT, 'workOrderNo is required for the ERP program write');
  }
  const workOrderNo = value.trim();
  if (!ERP_PROGRAM_WORK_ORDER_PATTERN.test(workOrderNo)) {
    throw new ErpError(
      ERP_ERROR_CODES.INVALID_ARGUMENT,
      'workOrderNo has an unsupported format for the ERP program write (1..32 of [A-Za-z0-9_-])',
    );
  }
  return workOrderNo;
}

/**
 * 固定命令模板；唯一可变部分是已校验工单号与两阶段 target 的单引号 argv。
 * 不做任何其它插值（profile/程序路径/工作目录都是常量）。
 */
export function buildCzzp003Command(
  workOrderNo: string,
  target: ErpProgramTarget = ERP_PROGRAM_DEFAULT_TARGET,
): string {
  const normalized = assertProgramWorkOrderNo(workOrderNo);
  const programTarget = assertErpProgramTarget(target);
  return `. ${ERP_SSH_TOPPROD_PROFILE} >/dev/null 2>&1; cd ${ERP_CZZP003_WORKDIR} && fglrun ./${ERP_CZZP003_PROGRAM} '${normalized}' '${programTarget}'`;
}

/* ==================== SSH 执行端口 ==================== */

export type ErpSshFailureReason =
  | 'CONNECT_FAILED'
  | 'AUTH_FAILED'
  | 'HOST_KEY_MISMATCH'
  | 'TIMEOUT'
  | 'EXEC_FAILED'
  | 'CLOSED';

export interface ErpSshErrorDetails {
  /** pin 观测到的 SHA256（公开信息；用于运维比对，不含口令）。 */
  observedHostKeySha256?: string | null;
}

/** SSH 层失败（稳定 reasonCode；不携带原始 message/堆栈）。 */
export class ErpSshError extends Error {
  readonly reasonCode: ErpSshFailureReason;
  readonly details: ErpSshErrorDetails;

  constructor(reasonCode: ErpSshFailureReason, details: ErpSshErrorDetails = {}) {
    super(`ERP SSH ${reasonCode.toLowerCase().replace(/_/g, ' ')}`);
    this.name = 'ErpSshError';
    this.reasonCode = reasonCode;
    this.details = details;
  }
}

export interface ErpSshExecResult {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
}

export interface ErpSshExecOptions {
  timeoutMs?: number;
}

/** 可注入的 SSH 执行端口（测试用 fake；生产 `createSsh2ProgramClient`）。 */
export interface ErpSshProgramClient {
  exec(command: string, options?: ErpSshExecOptions): Promise<ErpSshExecResult>;
  close(): void;
}

/** 输出采集上限（每路 16 KiB；超出标记 truncated，不再无限占用内存）。 */
export const ERP_SSH_MAX_OUTPUT_BYTES = 16 * 1024;

/** OpenSSH 风格 SHA256 指纹：`SHA256:<base64 without padding>`。 */
export function computeHostKeyFingerprint(key: Buffer): string {
  return `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;
}

const CONNECT_ERROR_LEVELS: Readonly<Record<string, ErpSshFailureReason>> = Object.freeze({
  'client-authentication': 'AUTH_FAILED',
  'client-timeout': 'TIMEOUT',
  'client-socket': 'CONNECT_FAILED',
});

/**
 * 真实 ssh2 客户端（密码认证）。
 * 首次 `exec` 才解析 SecretRef 并建连；失败不缓存成功态；`close()` 幂等。
 */
export function createSsh2ProgramClient(options: {
  settings: ErpSshSettings;
  secretResolver: SecretResolver;
}): ErpSshProgramClient {
  const { settings, secretResolver } = options;
  let client: SshClient | null = null;
  let connecting: Promise<SshClient> | null = null;
  let closed = false;
  let observedHostKey: string | null = null;
  let hostKeyMismatch = false;

  async function connect(): Promise<SshClient> {
    if (closed) throw new ErpSshError('CLOSED');
    if (client) return client;
    if (connecting) return connecting;
    assertErpSshConfiguration(settings);
    const passwordRef = settings.password;
    if (!passwordRef) throw new ErpSshError('AUTH_FAILED');
    const raw = await secretResolver.resolve(passwordRef);
    const credential = parseSshCredentialPayload(raw, settings.user);
    const expectedFingerprint = settings.hostKeySha256;
    hostKeyMismatch = false;
    observedHostKey = null;

    const pending = new Promise<SshClient>((resolve, reject) => {
      const next = new ssh2.Client();
      let settled = false;
      const fail = (reason: ErpSshFailureReason) => {
        if (settled) return;
        settled = true;
        try {
          next.end();
        } catch {
          /* ignore */
        }
        reject(new ErpSshError(reason, { observedHostKeySha256: observedHostKey }));
      };
      next.once('ready', () => {
        if (settled) return;
        if (closed) {
          settled = true;
          try {
            next.end();
          } catch {
            /* ignore */
          }
          reject(new ErpSshError('CLOSED'));
          return;
        }
        // 建连后的错误由各 exec 的 stream 事件处理；保留监听避免 unhandled 'error'。
        next.on('error', () => {});
        settled = true;
        client = next;
        resolve(next);
      });
      next.once('error', (error: unknown) => {
        if (hostKeyMismatch) {
          fail('HOST_KEY_MISMATCH');
          return;
        }
        const level = typeof (error as { level?: unknown })?.level === 'string'
          ? String((error as { level: string }).level)
          : '';
        fail(CONNECT_ERROR_LEVELS[level] ?? 'CONNECT_FAILED');
      });
      next.once('close', () => {
        if (!settled) fail(hostKeyMismatch ? 'HOST_KEY_MISMATCH' : 'CONNECT_FAILED');
      });
      next.connect({
        host: settings.host,
        port: settings.port,
        username: credential.user,
        password: credential.password,
        readyTimeout: settings.readyTimeoutMs,
        // Manager 实测：该主机只提供 RSA 主机密钥，必须允许旧 `ssh-rsa`。
        algorithms: {
          serverHostKey: ['ssh-rsa', 'rsa-sha2-256', 'rsa-sha2-512'],
          kex: [
            'curve25519-sha256',
            'curve25519-sha256@libssh.org',
            'ecdh-sha2-nistp256',
            'ecdh-sha2-nistp384',
            'ecdh-sha2-nistp521',
            'diffie-hellman-group-exchange-sha256',
            'diffie-hellman-group14-sha256',
            'diffie-hellman-group14-sha1',
            'diffie-hellman-group1-sha1',
          ],
        },
        hostVerifier: (key: Buffer, verify: (valid: boolean) => void) => {
          try {
            observedHostKey = computeHostKeyFingerprint(key);
          } catch {
            observedHostKey = null;
          }
          const accepted = expectedFingerprint !== null && observedHostKey === expectedFingerprint;
          if (!accepted) hostKeyMismatch = true;
          verify(accepted);
        },
      });
    });

    connecting = pending;
    try {
      return await pending;
    } finally {
      if (connecting === pending) connecting = null;
    }
  }

  return {
    async exec(command, execOptions = {}) {
      const active = await connect();
      const timeoutMs = execOptions.timeoutMs && execOptions.timeoutMs > 0
        ? execOptions.timeoutMs
        : settings.execTimeoutMs;
      const stream = await new Promise<ClientChannel>((resolve, reject) => {
        active.exec(command, (error, channel) => {
          if (error) reject(new ErpSshError('EXEC_FAILED'));
          else resolve(channel);
        });
      });

      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let truncated = false;

      return await new Promise<ErpSshExecResult>((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try {
            stream.close();
          } catch {
            /* ignore */
          }
          try {
            active.end();
          } catch {
            /* ignore */
          }
          client = null;
          reject(new ErpSshError('TIMEOUT', { observedHostKeySha256: observedHostKey }));
        }, timeoutMs);

        const finish = (exitCode: number | null, signal: string | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({
            exitCode,
            signal,
            stdout: Buffer.concat(stdout).toString('utf8'),
            stderr: Buffer.concat(stderr).toString('utf8'),
            truncated,
          });
        };

        stream.on('data', (chunk: Buffer) => {
          if (stdoutBytes >= ERP_SSH_MAX_OUTPUT_BYTES) {
            truncated = true;
            return;
          }
          const room = ERP_SSH_MAX_OUTPUT_BYTES - stdoutBytes;
          const slice = chunk.length > room ? chunk.subarray(0, room) : chunk;
          if (chunk.length > room) truncated = true;
          stdout.push(slice);
          stdoutBytes += slice.length;
        });
        stream.stderr.on('data', (chunk: Buffer) => {
          if (stderrBytes >= ERP_SSH_MAX_OUTPUT_BYTES) {
            truncated = true;
            return;
          }
          const room = ERP_SSH_MAX_OUTPUT_BYTES - stderrBytes;
          const slice = chunk.length > room ? chunk.subarray(0, room) : chunk;
          if (chunk.length > room) truncated = true;
          stderr.push(slice);
          stderrBytes += slice.length;
        });
        stream.once('error', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(new ErpSshError('EXEC_FAILED', { observedHostKeySha256: observedHostKey }));
        });
        stream.once('close', (code: number | null, signal: string | null) => finish(code, signal));
      });
    },
    close() {
      closed = true;
      const active = client;
      client = null;
      if (active) {
        try {
          active.end();
        } catch {
          /* ignore */
        }
      }
    },
  };
}

/* ==================== 输出解析与脱敏 ==================== */

const ERROR_CODE_LINE = /^E(\d{1,4})\|(.*)$/;
const ANSI_ESCAPE = /\u001b\[[0-9;]*m/g;
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const CREDENTIAL_ASSIGNMENT = /\b(password|passwd|pwd)\s*[:=]\s*\S+/gi;

/** 单行化 + 去控制字符 + 去 ANSI + 截断（审计/错误信息只放安全摘要）。 */
export function sanitizeProgramText(raw: string | null | undefined, maxLength = 512): string {
  const text = String(raw ?? '')
    .replace(ANSI_ESCAPE, '')
    .replace(CONTROL_CHARS, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(CREDENTIAL_ASSIGNMENT, (_match, key: string) => `${key}=***`);
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}...[truncated]`;
}

/** 解析首个 `Exxx|中文消息` 行（程序错误码）。 */
export function parseProgramErrorCode(stdout: string | null | undefined): { code: string | null; message: string | null } {
  const lines = String(stdout ?? '').split(/\r?\n/);
  for (const rawLine of lines) {
    const match = ERROR_CODE_LINE.exec(rawLine.trim());
    if (match) return { code: `E${match[1]}`, message: sanitizeProgramText(match[2]) };
  }
  return { code: null, message: null };
}

export interface ErpProgramRun {
  workOrderNo: string;
  /** task-85：本次执行的两阶段 target（release/issue4）。 */
  target: ErpProgramTarget;
  /** task-85：该 target 的预期目标状态（release→2；issue4→4）。 */
  expectedTo: string;
  exitCode: number | null;
  signal: string | null;
  code: string | null;
  message: string | null;
  stdout: string;
  stderr: string;
  truncated: boolean;
  durationMs: number;
  /** task-84：程序输出解析出的 sfb04 迁移；不可解析为 null。 */
  statusFrom: string | null;
  statusTo: string | null;
  /** task-85：程序返回 `already_released`（幂等，未变更）。 */
  alreadyReleased: boolean;
}

export interface ErpProgramRunOutcome {
  run: ErpProgramRun;
  /** 与 `run` 同内容的安全摘要（写入审计/错误 details）。 */
  summary: ErpProgramSummary;
}

/** 把一次执行结果转为安全摘要（不含口令；stdout/stderr 单行截断）。 */
export function programSummaryOf(run: ErpProgramRun): ErpProgramSummary {
  return {
    exitCode: run.exitCode,
    code: run.code,
    message: run.message,
    stdout: run.stdout,
    stderr: run.stderr,
    truncated: run.truncated,
    durationMs: run.durationMs,
    statusFrom: run.statusFrom,
    statusTo: run.statusTo,
    target: run.target,
    expectedTo: run.expectedTo,
    alreadyReleased: run.alreadyReleased,
  };
}

/* ==================== 程序写执行器 ==================== */

export interface ErpSshProgramWriterOptions {
  settings: ErpSshSettings;
  secretResolver: SecretResolver;
  /** 测试注入 fake SSH 客户端；缺省使用真实 ssh2。 */
  sshClient?: ErpSshProgramClient;
  now?: () => number;
}

export interface ErpSshProgramWriter {
  readonly writeMode: 'ssh-program';
  readonly configView: Record<string, unknown>;
  /**
   * 执行固定程序（czzp003）两阶段写。
   *   - `target='release'`（默认）：发放 `sfb04 '1'→'2'`；
   *   - `target='issue4'`：发料 `sfb04 '2'/'3'→'4'`。
   * `E000`（成功）返回候选成功摘要，**由上层回读 Oracle 校验程序输出的目标状态**；
   * `already_released` 返回 `alreadyReleased=true`（上层按 unchanged 包络处理，不报 STATUS_CHANGED）；
   * 错误码 / 无成功码 / 超时 / SSH 失败抛 `ErpError`，绝不返回成功。
   */
  execute(workOrderNo: string, target?: ErpProgramTarget): Promise<ErpProgramRunOutcome>;
}

export function createErpSshProgramWriter(options: ErpSshProgramWriterOptions): ErpSshProgramWriter {
  const { settings, secretResolver } = options;
  const now = options.now ?? (() => Date.now());
  const injectedClient = options.sshClient ?? null;

  const failProgram = (
    workOrderNo: string,
    reasonCode: string,
    message: string,
    code: ErpErrorCode,
    extra: Record<string, unknown> = {},
  ): ErpError => new ErpError(code, message, {
    details: { workOrderNo, reasonCode, ...extra },
  });
  /** 程序中文消息原样保留（E003/E004 等业务拒绝的 message 需要给调用方看）。 */
  const programMessageSuffix = (message: string | null): string => (message ? `: ${message}` : '');

  return {
    writeMode: 'ssh-program',
    configView: {
      host: settings.host,
      port: settings.port,
      user: settings.user,
      passwordRef: settings.password ? `${settings.password.scheme}:${settings.password.name}` : null,
      hostKeySha256: settings.hostKeySha256,
      program: ERP_CZZP003_PROGRAM_PATH,
      targets: ERP_PROGRAM_TARGET_VALUES,
      defaultTarget: ERP_PROGRAM_DEFAULT_TARGET,
    },
    async execute(workOrderNo, targetInput) {
      const normalized = assertProgramWorkOrderNo(workOrderNo);
      // task-85：target 非法 → 在触达 SSH 前拒绝（ERP_TARGET_STATUS_INVALID）。
      const target = assertErpProgramTarget(targetInput);
      const spec = ERP_PROGRAM_TARGETS[target];
      // 懒校验：读工具不受写配置缺失影响；写配置缺失 → fail-closed，不回落 DB UPDATE。
      assertErpSshConfiguration(settings);
      const owned = injectedClient === null;
      const client = injectedClient ?? createSsh2ProgramClient({ settings, secretResolver });
      const started = now();
      let result: ErpSshExecResult;
      try {
        result = await client.exec(buildCzzp003Command(normalized, target), { timeoutMs: settings.execTimeoutMs });
      } catch (error) {
        const reasonCode = error instanceof ErpSshError ? error.reasonCode : 'EXEC_FAILED';
        const observed = error instanceof ErpSshError ? error.details.observedHostKeySha256 ?? null : null;
        throw failProgram(
          normalized,
          reasonCode,
          `ERP program ${ERP_CZZP003_PROGRAM} could not complete (${reasonCode})`,
          ERP_ERROR_CODES.PROGRAM_FAILED,
          {
            reason: reasonCode,
            target,
            ...(observed ? { observedHostKeySha256: observed } : {}),
          },
        );
      } finally {
        if (owned) client.close();
      }

      const { code, message } = parseProgramErrorCode(result.stdout);
      // task-85：幂等输出无 `from->to`，只报告当前状态。
      const alreadyReleased = parseProgramAlreadyReleased(result.stdout);
      const transition = alreadyReleased ? null : parseProgramStatusTransition(result.stdout);
      const durationMs = Math.max(0, now() - started);
      const run: ErpProgramRun = {
        workOrderNo: normalized,
        target,
        expectedTo: spec.expectedStatus,
        exitCode: result.exitCode,
        signal: result.signal,
        code,
        message,
        stdout: sanitizeProgramText(result.stdout),
        stderr: sanitizeProgramText(result.stderr),
        truncated: result.truncated,
        durationMs,
        statusFrom: transition?.from ?? alreadyReleased?.status ?? null,
        statusTo: transition?.to ?? alreadyReleased?.status ?? null,
        alreadyReleased: alreadyReleased !== null,
      };
      const summary = programSummaryOf(run);
      const baseDetails = { program: summary, exitCode: run.exitCode, target, expectedTo: spec.expectedStatus };

      // 1) 已确认的错误码：无论 rc 一律按错误处理（不信任 rc）。
      if (code === 'E001') {
        throw failProgram(
          normalized,
          'PROGRAM_E001_NOT_FOUND',
          `work order ${normalized} was not found by ERP program ${ERP_CZZP003_PROGRAM} (E001)`,
          ERP_ERROR_CODES.NOT_FOUND,
          baseDetails,
        );
      }
      if (code === 'E002') {
        throw failProgram(
          normalized,
          'PROGRAM_E002_STATUS_TRANSITION_DENIED',
          `ERP program ${ERP_CZZP003_PROGRAM} denied the status transition (E002)${programMessageSuffix(message)}`,
          ERP_ERROR_CODES.STATUS_TRANSITION_DENIED,
          baseDetails,
        );
      }
      // 1.1) task-85 E003：状态不允许或 target 非法（message 保留程序中文）。
      if (code === 'E003') {
        throw failProgram(
          normalized,
          'PROGRAM_E003_STATUS_TRANSITION_DENIED',
          `ERP program ${ERP_CZZP003_PROGRAM} denied target '${target}' (E003)${programMessageSuffix(message)}`,
          ERP_ERROR_CODES.STATUS_TRANSITION_DENIED,
          baseDetails,
        );
      }
      // 1.2) task-85 E004：无备料（仅 release）。
      if (code === 'E004') {
        throw failProgram(
          normalized,
          'PROGRAM_E004_MATERIAL_LIST_NOT_GENERATED',
          `ERP program ${ERP_CZZP003_PROGRAM} reports no material list (E004)${programMessageSuffix(message)}`,
          ERP_ERROR_CODES.MATERIAL_LIST_NOT_GENERATED,
          baseDetails,
        );
      }
      // 1.3) task-85 E009：SQL 错误 → PROGRAM_FAILED（reasonCode=SQL_ERROR）。
      if (code === 'E009') {
        throw failProgram(
          normalized,
          'SQL_ERROR',
          `ERP program ${ERP_CZZP003_PROGRAM} failed with an SQL error (E009)${programMessageSuffix(message)}`,
          ERP_ERROR_CODES.PROGRAM_FAILED,
          baseDetails,
        );
      }
      // 2) 已确认成功码 E000（release/issue4/already_released）→ 候选成功；目标状态由程序输出决定，
      //    上层必须回读 Oracle 校验 sfb04 === statusTo（不可解析 → VERIFY_FAILED）。
      //    注意：E000 与 rc≠0 同时出现属异常，仍以程序输出 + 回读为准（rc 记录在摘要中）。
      if (code === ERP_PROGRAM_SUCCESS_CODE) {
        return { run, summary };
      }
      // 3) 其它/未知输出码 → fail-closed（不猜成功码）。
      if (code) {
        throw failProgram(
          normalized,
          'UNKNOWN_PROGRAM_CODE',
          `ERP program ${ERP_CZZP003_PROGRAM} returned an unrecognized output code`,
          ERP_ERROR_CODES.PROGRAM_FAILED,
          baseDetails,
        );
      }
      // 4) 非零退出且无输出码 → fail-closed。
      if (run.exitCode !== 0) {
        throw failProgram(
          normalized,
          'NONZERO_EXIT',
          `ERP program ${ERP_CZZP003_PROGRAM} exited with a non-zero status`,
          ERP_ERROR_CODES.PROGRAM_FAILED,
          baseDetails,
        );
      }
      // 5) rc=0 但没有成功码 E000 → fail-closed（不知道程序是否执行了写，不报成功）。
      throw failProgram(
        normalized,
        'MISSING_SUCCESS_CODE',
        `ERP program ${ERP_CZZP003_PROGRAM} did not report success code ${ERP_PROGRAM_SUCCESS_CODE}`,
        ERP_ERROR_CODES.PROGRAM_FAILED,
        baseDetails,
      );
    },
  };
}

/** 供上层（数据源 wrapper）复用的判定错误码类型（避免重复字符串）。 */
export type ErpProgramErrorCode =
  | typeof ERP_ERROR_CODES.PROGRAM_FAILED
  | typeof ERP_ERROR_CODES.PROGRAM_VERIFY_FAILED;
