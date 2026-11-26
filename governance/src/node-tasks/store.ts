/**
 * P1-12：节点任务卡报告存储（本地目录 + append-only 索引）。
 *
 * 目录约定（NODE_TASK_EVIDENCE_DIR，默认 /data/node-task-evidence）：
 *   <dir>/<taskId>/<UTC timestamp>-<reportId>.json   ← 单份报告正文（envelope + report）
 *   <dir>/<taskId>/index.jsonl                       ← append-only 元数据索引
 *
 * 幂等：同一 taskId + reportId 已存在时**不覆盖、不追加索引**，直接返回已存路径与
 * 首次 receivedAt（HTTP 200）；首次写入返回 201。写文件用 `flag: 'wx'`（O_EXCL），
 * 进程内按 taskId 串行化，避免同 reportId 并发双写。
 *
 * 绝对路径不回传给调用方：响应里的 `storedPath` 是相对 evidenceDir 的 POSIX 路径
 * （`<taskId>/<file>`），避免泄露服务器目录布局。
 */
import { appendFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  DEFAULT_NODE_TASK_EVIDENCE_DIR,
  NODE_TASK_REPORT_SCHEMA_VERSION,
  nodeTaskFileTimestamp,
  type NodeTaskReportBody,
} from './types.js';

export interface NodeTaskIndexEntry {
  /** 接收时间（UTC ISO-8601）。 */
  ts: string;
  reportId: string;
  status: string;
  /** 报告正文 JSON 字节数。 */
  size: number;
  /** 相对 evidenceDir 的 POSIX 路径 `<taskId>/<file>`。 */
  storedPath: string;
}

export interface NodeTaskStoredReport {
  storedPath: string;
  reportId: string;
  receivedAt: string;
  size: number;
  /** true = 同 reportId 重放（已存在），false = 首次落盘。 */
  replayed: boolean;
}

/** evidenceDir 解析：显式选项 > env NODE_TASK_EVIDENCE_DIR > 默认值。 */
export function evidenceDirFromEnv(env: Record<string, string | undefined> = process.env): string {
  const configured = env.NODE_TASK_EVIDENCE_DIR?.trim();
  return configured || DEFAULT_NODE_TASK_EVIDENCE_DIR;
}

const INDEX_FILE = 'index.jsonl';

// 进程内按 evidenceDir+taskId 串行化，保证「查重 → 写入 → 追加索引」是原子的。
const taskLocks = new Map<string, Promise<unknown>>();

async function withTaskLock<T>(key: string, run: () => Promise<T>): Promise<T> {
  const previous = taskLocks.get(key) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(run);
  taskLocks.set(key, current);
  try {
    return await current;
  } finally {
    if (taskLocks.get(key) === current) taskLocks.delete(key);
  }
}

/**
 * 查找该 reportId 已落盘的正文文件。
 *
 * 文件名格式固定 `<19 位 UTC 时间戳>-<reportId>.json`（见 nodeTaskFileTimestamp），
 * 必须按这个结构**解析出完整 reportId** 再比较，不能用 `endsWith('-<reportId>.json')`：
 * 例如 reportId=`abc` 会误匹配 reportId=`x-abc` 的文件，导致返回错误报告。
 */
const REPORT_FILE_PATTERN = /^(\d{8}T\d{9}Z)-(.+)\.json$/;

async function findStoredFileName(taskDir: string, reportId: string): Promise<string | null> {
  let names: string[];
  try {
    names = await readdir(taskDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  const matches = names
    .filter((name) => {
      const match = REPORT_FILE_PATTERN.exec(name);
      return match !== null && match[2] === reportId;
    })
    .sort();
  return matches[0] ?? null;
}

/** 读取已存报告的 receivedAt；文件损坏时回退到文件 mtime，绝不因重放读取失败而 500。 */
async function receivedAtOf(taskDir: string, fileName: string, fallback: Date): Promise<string> {
  try {
    const raw = JSON.parse(await readFile(join(taskDir, fileName), 'utf8')) as { receivedAt?: unknown };
    if (typeof raw.receivedAt === 'string' && Number.isFinite(Date.parse(raw.receivedAt))) return raw.receivedAt;
  } catch {
    // 落盘文件不可解析时仍按幂等返回：路径存在就是已接收的事实。
  }
  try {
    const info = await stat(join(taskDir, fileName));
    if (Number.isFinite(info.mtimeMs)) return new Date(info.mtimeMs).toISOString();
  } catch {
    // 忽略：使用调用方时间兜底。
  }
  return fallback.toISOString();
}

/**
 * 写入一份报告（幂等）。
 *
 * @param size 报告正文 JSON 字节数（由调用方按解析后的 body 复算或取 Content-Length）。
 * @param now  接收时间（测试注入固定时间；缺省当前时间）。
 */
export async function storeNodeTaskReport(options: {
  evidenceDir: string;
  taskId: string;
  report: NodeTaskReportBody;
  size: number;
  now?: Date;
}): Promise<NodeTaskStoredReport> {
  const { evidenceDir, taskId, report, size } = options;
  const now = options.now ?? new Date();

  return withTaskLock(`${evidenceDir}\u0000${taskId}`, async () => {
    const taskDir = join(evidenceDir, taskId);
    await mkdir(taskDir, { recursive: true });

    const existing = await findStoredFileName(taskDir, report.reportId);
    if (existing) {
      return {
        storedPath: `${taskId}/${existing}`,
        reportId: report.reportId,
        receivedAt: await receivedAtOf(taskDir, existing, now),
        size,
        replayed: true,
      };
    }

    const receivedAt = now.toISOString();
    const fileName = `${nodeTaskFileTimestamp(now)}-${report.reportId}.json`;
    const storedPath = `${taskId}/${fileName}`;
    const envelope = {
      schemaVersion: NODE_TASK_REPORT_SCHEMA_VERSION,
      taskId,
      receivedAt,
      report,
    };
    try {
      await writeFile(join(taskDir, fileName), `${JSON.stringify(envelope, null, 2)}\n`, {
        encoding: 'utf8',
        flag: 'wx',
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      // 极窄竞态（跨进程/系统时钟回拨）：同一文件已存在，按幂等返回。
      const raced = await findStoredFileName(taskDir, report.reportId);
      if (!raced) throw error;
      return {
        storedPath: `${taskId}/${raced}`,
        reportId: report.reportId,
        receivedAt: await receivedAtOf(taskDir, raced, now),
        size,
        replayed: true,
      };
    }

    const entry: NodeTaskIndexEntry = {
      ts: receivedAt,
      reportId: report.reportId,
      status: report.status,
      size,
      storedPath,
    };
    await appendFile(join(taskDir, INDEX_FILE), `${JSON.stringify(entry)}\n`, 'utf8');

    return { storedPath, reportId: report.reportId, receivedAt, size, replayed: false };
  });
}

/**
 * 读取 taskId 的 index.jsonl 元数据（不读正文）。
 *
 * 目录/索引不存在 → 空数组（查询接口返回 200 空列表，不用 404 泄露"任务是否存在"）；
 * 单行损坏跳过，保证 append-only 文件被截断时仍可读。
 */
export async function listNodeTaskReports(options: { evidenceDir: string; taskId: string }): Promise<NodeTaskIndexEntry[]> {
  const taskDir = join(options.evidenceDir, options.taskId);
  let text: string;
  try {
    text = await readFile(join(taskDir, INDEX_FILE), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const entries: NodeTaskIndexEntry[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as Partial<NodeTaskIndexEntry>;
      if (
        typeof parsed.ts === 'string'
        && typeof parsed.reportId === 'string'
        && typeof parsed.status === 'string'
        && typeof parsed.size === 'number'
        && typeof parsed.storedPath === 'string'
      ) {
        entries.push({
          ts: parsed.ts,
          reportId: parsed.reportId,
          status: parsed.status,
          size: parsed.size,
          storedPath: parsed.storedPath,
        });
      }
    } catch {
      // 损坏行（半行/手工编辑）跳过，不阻断其余索引。
    }
  }
  return entries;
}
