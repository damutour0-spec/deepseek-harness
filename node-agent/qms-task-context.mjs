// P1-21：TaskRun 的 QMS 会话/任务上下文解析（节点侧）。
//
// 为什么需要它：治理面 `loadQmsSessionContext`（governance/src/integrations/qms-mcp-http.ts）
// 要求每次 `tools/call` 带 `x-eaagp-session-id` + `x-eaagp-task-id`；任一为空即
// `TOOL_NOT_IN_ROLE_PACKAGE` + `reasonCode=SESSION_REQUIRED`（fail-closed，不执行工具）。
// 节点此前只从 `task.session_id` 取值，而治理面只在 `LEASE_ENFORCEMENT=enforce`（默认）
// **且**创建 TaskRun 时同时给出 leaseId+marketSessionId 时才写该列（fleet-v1.ts 的
// `INSERT INTO task_run`）；shadow 模式或历史任务的该列为 NULL → 节点注入空串 → 必然
// SESSION_REQUIRED（P1-21 真机现象）。本模块按可信度解析会话引用，解析不到就明确判缺失。
//
// 只取值 + 判完整，不做授权：会话/工具授权仍由治理面签名 SessionManifest + Grant 决定。
// 值只是引用 id（不是凭据）；不落盘 token、不写会话正文。

/** 会话引用来源（按可信度排序，仅用于诊断与测试断言）。 */
export const QMS_SESSION_SOURCES = Object.freeze([
  'task.session_id',
  'task.market_session_id',
  'task.sessionId',
  'task_run_query',
  'lease_tracked',
]);

const textOf = (value) => (typeof value === 'string' ? value.trim() : '');

/**
 * 从任务记录里挑出会话引用（不查询、不猜）。
 * @param {{task?: object}} input
 * @returns {{sessionId: string, source: string|null}}
 */
export function pickQmsSessionId(input = {}) {
  const task = input.task ?? {};
  const candidates = [
    ['task.session_id', task.session_id],
    ['task.market_session_id', task.market_session_id],
    ['task.sessionId', task.sessionId],
  ];
  for (const [source, value] of candidates) {
    const sessionId = textOf(value);
    if (sessionId) return { sessionId, source };
  }
  return { sessionId: '', source: null };
}


/**
 * 解析本次 TaskRun 的 QMS 上下文（任务字段 → 任务行回查 → 节点唯一 tracked lease 会话）。
 * 任何一步失败只记录原因，不抛：解析不到时 `complete=false`，由调用方 fail-closed。
 *
 * @param {object} input
 * @param {object} [input.task] 节点轮询拿到的 TaskRun 行
 * @param {string} [input.taskId] 缺省取 task.id
 * @param {(path: string, method?: string) => Promise<any>} [input.api] 治理面 API（节点身份）
 * @param {string} [input.instanceId] 本实例 id（回查范围）
 * @param {Iterable<{sessionId?: string, stopped?: boolean}>} [input.leaseStates] 节点已跟踪 Lease
 * @returns {Promise<{taskId: string, sessionId: string, sessionSource: string|null,
 *   complete: boolean, reason: string|null, tried: string[], leaseCandidates?: number}>}
 */
export async function resolveQmsTaskContext(input = {}) {
  const taskId = textOf(input.taskId) || textOf(input.task?.id);
  const tried = ['task'];
  const done = (sessionId, sessionSource, reason = null, extra = {}) => ({
    taskId,
    sessionId,
    sessionSource,
    complete: Boolean(sessionId) && Boolean(taskId),
    reason: sessionId && taskId ? null : (reason ?? 'SESSION_ID_UNAVAILABLE'),
    tried,
    ...extra,
  });

  const fromTask = pickQmsSessionId({ task: input.task });
  if (fromTask.sessionId) return done(fromTask.sessionId, fromTask.source);

  // 回查：节点本来就用这个接口发现 RUNNING 任务的会话（pollRunningLeases），口径一致。
  if (typeof input.api === 'function' && input.instanceId) {
    tried.push('task_run_query');
    try {
      const data = await input.api(`/task-runs?runtimeInstanceId=${encodeURIComponent(input.instanceId)}`);
      const row = (data?.items ?? []).find((item) => textOf(item?.id) === taskId);
      const fromRow = pickQmsSessionId({ task: row ?? {} });
      if (fromRow.sessionId) return done(fromRow.sessionId, 'task_run_query');
    } catch {
      tried.push('task_run_query_failed');
    }
  }

  // 最后回退：节点只跟踪到唯一一个未停止会话时，它就是本实例当前会话。
  // 多会话即判缺失（歧义不猜，避免把 TaskRun 归到错误会话）。
  if (input.leaseStates) {
    tried.push('lease_tracked');
    const sessions = [...new Set([...input.leaseStates]
      .filter((state) => state && !state.stopped && textOf(state.sessionId))
      .map((state) => textOf(state.sessionId)))];
    if (sessions.length === 1) return done(sessions[0], 'lease_tracked');
    if (sessions.length > 1) return done('', null, 'AMBIGUOUS_LEASE_SESSIONS', { leaseCandidates: sessions.length });
  }

  return done('', null, taskId ? 'SESSION_ID_UNAVAILABLE' : 'TASK_ID_MISSING');
}


/** 可解释的缺失原因（只放引用/来源，不含凭据）。 */
export function describeQmsTaskContext(context = {}) {
  const taskId = textOf(context.taskId);
  const sessionId = textOf(context.sessionId);
  if (sessionId && taskId) {
    return `QMS 上下文完整：sessionId=${sessionId} source=${context.sessionSource ?? 'unknown'} taskId=${taskId}`;
  }
  const missing = [sessionId ? null : 'sessionId', taskId ? null : 'taskId'].filter(Boolean);
  const reason = context.reason ? ` ${context.reason}` : '';
  const tried = (context.tried ?? []).join('→') || '-';
  return `QMS 上下文缺失（${missing.join('/')}）${reason}；已尝试 ${tried}；本次不注册 QMS 工具（fail-closed，不发送无归属请求）`;
}
