/**
 * P1-12：节点任务卡协议模块入口。
 *
 * 对外只暴露：
 *   - `registerNodeTaskRoutes(app, pool, options?)`：+1 行注册（index.ts）；
 *   - `isNodeTaskReportRequest(method, url)`：全局 onRequest 的**精确**放行判定（仅 POST report）；
 *   - 纯函数/存储工具（测试与后续脚本复用）。
 */
export {
  NODE_TASK_REPORT_PATH,
  NODE_TASK_REPORTS_PATH,
  NODE_TASK_ERROR_CODES,
  nodeTaskTokenMatches,
  registerNodeTaskRoutes,
  type NodeTaskRouteOptions,
} from './routes.js';
export {
  DEFAULT_NODE_TASK_EVIDENCE_DIR,
  MAX_NODE_TASK_REPORT_BYTES,
  NODE_TASK_REPORT_ACTION,
  NODE_TASK_REPORT_PATH_PREFIX,
  NODE_TASK_REPORT_SCHEMA_VERSION,
  REPORT_ID_PATTERN,
  REPORT_STATUSES,
  TASK_ID_PATTERN,
  isNodeTaskReportRequest,
  isValidTaskId,
  nodeTaskFileTimestamp,
  validateNodeTaskReport,
  type NodeTaskReportBody,
  type NodeTaskReportStatus,
  type NodeTaskReportStep,
} from './types.js';
export {
  evidenceDirFromEnv,
  listNodeTaskReports,
  storeNodeTaskReport,
  type NodeTaskIndexEntry,
  type NodeTaskStoredReport,
} from './store.js';
