/**
 * G1-OL / O-5：受众拒绝审计的**行数**边界（未路由请求不改变 401，只限制审计行增长）。
 *
 * 背景（SEC 观察项 O-5，`docs/ops/sec-g1-b-remediation-review.md` §11）：
 *   SEC C3 / L4 只限制了**每行字节数**（`resource` / `details.requestUrl`）。“未路由（404）”
 *   拒绝的**行数**仍随请求数线性增长：`requestId` 每次唯一 → `event_id` 每次不同 → 一行一事件。
 *   持有「有效但受众不符」RIT 的主体可对任意 404 路径刷请求，把 `runtime_audit_event` 撑大。
 *
 * 本模块是**进程内、确定性**的窗口限速（不是采样随机数，便于测试与排障）：
 *   - 键 = `tenantId + runtimeIdentity + resource`，其中 resource 是**不含 METHOD** 的
 *     路由模板或常量 `unrouted`（R-1，2026-12-02）；未路由时方法只保留在审计 `resource`
 *     里用于取证，不参与限速键，避免客户端轮换方法把上限放大 `方法数` 倍；
 *   - 主体来自已验签 token；未验签时是 `runtime-audience-denied:*` 占位；
 *   - 每窗口（默认 60s）**逐条写入**上限默认 20 行/键；
 *   - 超出后不再逐条写，只在内存里累加 `suppressed`；
 *   - 下一个窗口的**第一条**被允许写入的行兼作上一窗口的**聚合行**：
 *     `details.denialAggregation = { windowSeconds, windowStart, suppressedCount }`。
 *
 * 语义边界（必须与实现一起读）：
 *   - **不改变拒绝**：调用方仍然 401；被抑制的只是审计行；
 *   - 只作用于「路径空间无界」的拒绝（未路由 / 非规范路径）。已路由端点（有限模板集合）的
 *     拒绝仍逐条写，避免影响既有 RI-03/AC4 证据；
 *   - best-effort：若流量在窗口结束前停止，最后的 `suppressed` 计数不会再有请求来触发生成
 *     聚合行（不引入定时器，避免后台任务成为新的故障源）。这是已记录的残余；
 *   - 进程内状态：多副本部署时每个副本各自限速（总行数 ≤ 副本数 × 上限/窗口）；
 *   - 状态表上限 {@link RUNTIME_AUDIT_DENIAL_MAX_TRACKED_KEYS}，超出时淘汰最早窗口的键，
 *     防止「用无限主体/资源把审计限速器自身撑爆」。
 *
 * 不新增运行期开关：上限/窗口是代码常量（改它需要评审），避免出现“用环境变量放宽审计”的
 * 旁路。参数可为单测/排障注入（`nowSeconds` / `windowSeconds` / `maxRows`）。
 */

/** 一个限速窗口的长度（秒）。 */
export const RUNTIME_AUDIT_DENIAL_WINDOW_SECONDS = 60;

/** 每个键、每窗口逐条写入的审计行上限。 */
export const RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW = 20;

/** 限速状态表的键上限（防内存放大；超出淘汰最早窗口的键）。 */
export const RUNTIME_AUDIT_DENIAL_MAX_TRACKED_KEYS = 1024;

export interface RuntimeAudienceDenialAdmission {
  /** false = 本行被抑制（调用方仍返回原拒绝，不写审计）。 */
  allow: boolean;
  windowSeconds: number;
  maxRowsPerWindow: number;
  /** 本次窗口起点（Unix 秒）。 */
  windowStartSeconds: number;
  /** >0：本行兼作上一窗口的聚合行（调用方写入 `details.denialAggregation.suppressedCount`）。 */
  suppressedCount: number;
}

export interface RuntimeAudienceDenialAdmissionOptions {
  nowSeconds?: number;
  windowSeconds?: number;
  maxRows?: number;
}

export interface RuntimeAudienceDenialThrottleKeyParts {
  tenantId: string;
  runtimeIdentity: string;
  /**
   * 资源维度：**不含 METHOD**（用 `endpointAudienceAuditThrottleResource()` 从解析结果构造）。
   * 见 R-1：方法由客户端选择，计入键会放大键数/行数上限。
   */
  resource: string;
}

/**
 * R-1：构造限速键。三个组件都不含 NUL（actor 来自服务端摘要/占位，resource 是模板或常量），
 * 因此 `\u0000` 分隔不会撞键。
 */
export function runtimeAudienceDenialThrottleKey(parts: RuntimeAudienceDenialThrottleKeyParts): string {
  const tenantId = String(parts?.tenantId ?? '');
  const runtimeIdentity = String(parts?.runtimeIdentity ?? '');
  const resource = String(parts?.resource ?? '');
  return `${tenantId}\u0000${runtimeIdentity}\u0000${resource}`;
}

interface DenialWindowState {
  windowStartSeconds: number;
  written: number;
  suppressed: number;
}

const denialWindows = new Map<string, DenialWindowState>();

const positiveInteger = (value: unknown, fallback: number): number => {
  const numeric = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? Math.trunc(numeric) : fallback;
};

/** 淘汰最早窗口的键（键上限用尽时调用；Map 迭代顺序为插入顺序，需扫描最小窗口）。 */
function evictOldestDenialWindow(): void {
  let oldestKey: string | null = null;
  let oldestStart = Number.POSITIVE_INFINITY;
  for (const [key, state] of denialWindows) {
    if (state.windowStartSeconds < oldestStart) {
      oldestStart = state.windowStartSeconds;
      oldestKey = key;
    }
  }
  if (oldestKey !== null) denialWindows.delete(oldestKey);
}

/**
 * 申请一次「未路由受众拒绝」审计写入许可。
 *
 * 返回值给出是否允许写入、窗口参数与（可选）上一窗口被抑制的行数。纯内存操作，不抛错。
 */
export function admitRuntimeAudienceDenialAudit(
  key: string,
  options: RuntimeAudienceDenialAdmissionOptions = {},
): RuntimeAudienceDenialAdmission {
  const windowSeconds = positiveInteger(options.windowSeconds, RUNTIME_AUDIT_DENIAL_WINDOW_SECONDS);
  const maxRowsPerWindow = positiveInteger(options.maxRows, RUNTIME_AUDIT_DENIAL_MAX_ROWS_PER_WINDOW);
  const nowSeconds = Math.floor(
    typeof options.nowSeconds === 'number' && Number.isFinite(options.nowSeconds)
      ? options.nowSeconds
      : Date.now() / 1000,
  );
  const normalizedKey = String(key ?? '');
  let state = denialWindows.get(normalizedKey);
  if (!state) {
    if (denialWindows.size >= RUNTIME_AUDIT_DENIAL_MAX_TRACKED_KEYS) evictOldestDenialWindow();
    state = { windowStartSeconds: nowSeconds, written: 0, suppressed: 0 };
    denialWindows.set(normalizedKey, state);
  }
  // 时钟回拨也按「新窗口」处理：不让状态卡在“窗口尚未结束”而永久抑制。
  const rolled = nowSeconds < state.windowStartSeconds || nowSeconds >= state.windowStartSeconds + windowSeconds;
  if (rolled) {
    const suppressedCount = state.suppressed;
    state.windowStartSeconds = nowSeconds;
    state.written = 1;
    state.suppressed = 0;
    return { allow: true, windowSeconds, maxRowsPerWindow, windowStartSeconds: nowSeconds, suppressedCount };
  }
  if (state.written < maxRowsPerWindow) {
    state.written += 1;
    return { allow: true, windowSeconds, maxRowsPerWindow, windowStartSeconds: state.windowStartSeconds, suppressedCount: 0 };
  }
  state.suppressed += 1;
  return { allow: false, windowSeconds, maxRowsPerWindow, windowStartSeconds: state.windowStartSeconds, suppressedCount: 0 };
}

/**
 * 清空限速状态。**仅供测试**（同一进程内多套件互不污染）；生产代码不得调用。
 */
export function resetRuntimeAudienceDenialAuditThrottle(): void {
  denialWindows.clear();
}

/** 当前被跟踪的键数量（诊断/测试用）。 */
export function runtimeAudienceDenialAuditThrottleSize(): number {
  return denialWindows.size;
}
