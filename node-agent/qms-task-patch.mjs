// P1-21：任务级 Cordis patch（QMS 会话/任务上下文头）。
//
// 为什么要有任务级 patch：DSH Loader 在 **DSH 子进程**里求值 patch 的 `!!js` / `__jsExpr`
// （@deepseek-ai/cordis-plugin-loader 的 `internal/config` → `interpolate`），所以 env 方案
// 本身可用；但把本次 TaskRun 的 `x-eaagp-session-id` / `x-eaagp-task-id` 直接写进任务级
// patch 有两个好处：① 头值不依赖 spawn env 的传递与继承；② 上下文缺失时可以 **整行移除**
// QMS 注册，从而绝不发出无归属请求（fail-closed）。
//
// 安全边界：patch 里只出现会话/任务引用 id（治理面仍以签名 SessionManifest + Grant 判定），
// 不出现 token（Authorization 仍是子进程 env 的 `__jsExpr`）；任务级 patch 以 0600 落盘，
// DSH 子进程退出后由 `removeTaskPatch` 清理。

import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const QMS_CLIENT_ROW_ID = 'qms-mcp-client';
export const QMS_SCOPE_ROW_ID = 'qms-mcp-tool-scope';
export const QMS_TASK_PATCH_PREFIX = 'cordis.patch.';
export const QMS_TASK_PATCH_MODE = 0o600;

const isRecord = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** patch 文档（`[{ insert: [...] }]`）→ insert 行数组；形状不符返回 null。 */
const insertRowsOf = (document) => {
  const first = Array.isArray(document) ? document[0] : null;
  return Array.isArray(first?.insert) ? first.insert : null;
};

/** 深拷贝 patch 文档（只保留 JSON 可表示的内容，与落盘一致）。 */
const cloneDocument = (document) => JSON.parse(JSON.stringify(document));

/** 判断某行是否是 QMS 注册行（mcp-client / 工具白名单）。 */
const isQmsRow = (row) => isRecord(row) && (row.id === QMS_CLIENT_ROW_ID || row.id === QMS_SCOPE_ROW_ID);


/**
 * 把会话/任务引用写成 mcp-client 的显式头值（Authorization 仍是 env 表达式，token 不落盘）。
 * @returns {object[]|null} 新文档；缺 session/task 或没有 QMS 行时返回 null（调用方按 fail-closed 处理）。
 */
export function patchWithQmsContext(patch, context = {}) {
  const sessionId = typeof context.sessionId === 'string' ? context.sessionId.trim() : '';
  const taskId = typeof context.taskId === 'string' ? context.taskId.trim() : '';
  if (!sessionId || !taskId) return null;
  const rows = insertRowsOf(patch);
  if (!rows) return null;
  const row = rows.find((item) => isRecord(item) && item.id === QMS_CLIENT_ROW_ID);
  if (!isRecord(row) || !isRecord(row.config)) return null;
  const document = cloneDocument(patch);
  const target = insertRowsOf(document).find((item) => isRecord(item) && item.id === QMS_CLIENT_ROW_ID);
  target.config.headers = {
    ...(isRecord(target.config.headers) ? target.config.headers : {}),
    'x-eaagp-session-id': sessionId,
    'x-eaagp-task-id': taskId,
  };
  return document;
}

/**
 * fail-closed 变体：整行移除 QMS 注册（工具不出现 → 模型无法发起无归属调用）。
 * @returns {object[]|null} 新文档；本来就没有 QMS 行时返回 null（无需改写）。
 */
export function patchWithoutQmsRows(patch) {
  const rows = insertRowsOf(patch);
  if (!rows || !rows.some(isQmsRow)) return null;
  const document = cloneDocument(patch);
  document[0].insert = document[0].insert.filter((row) => !isQmsRow(row));
  return document;
}

/** `dsh --profile sdk --patch <path>`；Windows 的 .cmd 需要单独引用含空格路径。 */
export function dshPatchArguments(patchPath, cli = 'dsh', platform = process.platform) {
  const launch = platform === 'win32' && /\.(cmd|bat)$/i.test(String(cli)) ? `"${patchPath}"` : patchPath;
  return ['--profile', 'sdk', '--patch', launch];
}


/** 任务级 patch 文件名（taskKey 只保留安全字符，避免路径注入/超长）。 */
export const taskPatchFileName = (taskKey) => {
  const safe = String(taskKey ?? '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80) || 'task';
  return `${QMS_TASK_PATCH_PREFIX}${safe}.yml`;
};

/**
 * 落盘任务级 patch（0600）。
 * @returns {{path: string, args: string[]}|null}
 */
export function writeTaskPatch({ artifactDir, taskKey, document, cli = 'dsh', platform = process.platform } = {}) {
  if (!artifactDir || !document) return null;
  const path = join(artifactDir, taskPatchFileName(taskKey));
  writeFileSync(path, JSON.stringify(document), { mode: QMS_TASK_PATCH_MODE });
  try { chmodSync(path, QMS_TASK_PATCH_MODE); } catch { /* Windows 无 POSIX 位；由目录 ACL 兜底 */ }
  return { path, args: dshPatchArguments(path, cli, platform) };
}

/**
 * 写任务级 patch：有完整上下文 → 显式头值；缺上下文 → 移除 QMS 行（fail-closed）。
 * @returns {{path: string, args: string[], mode: 'literal'|'fail-closed'}|null}
 */
export function writeQmsTaskPatch(input = {}) {
  const { artifactDir, sessionId, taskId, taskKey, cli, platform } = input;
  if (!artifactDir) return null;
  const base = join(artifactDir, 'cordis.patch.yml');
  if (!existsSync(base)) return null;
  let parsed;
  try { parsed = JSON.parse(readFileSync(base, 'utf8')); } catch { return null; }
  const literal = patchWithQmsContext(parsed, { sessionId, taskId });
  const document = literal ?? patchWithoutQmsRows(parsed);
  if (!document) return null;
  const written = writeTaskPatch({ artifactDir, taskKey: taskKey ?? taskId, document, cli, platform });
  return written ? { ...written, mode: literal ? 'literal' : 'fail-closed' } : null;
}

/** 清理任务级 patch（DSH 子进程退出后调用；不存在则忽略）。 */
export function removeTaskPatch(path) {
  if (typeof path !== 'string' || !path) return false;
  try { rmSync(path, { force: true }); return true; } catch { return false; }
}
