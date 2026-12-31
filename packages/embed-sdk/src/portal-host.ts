/**
 * PR-B Phase 2：面向 OA / MES / BI 门户的嵌入式 WebSDK 宿主接入封装（@eaagp/embed-sdk）。
 *
 * 安全红线：
 *   1. 严格独立子域边界（embed.eaagp.<corp>）：拒绝非 HTTPS、通配 '*'、与 console 同源、与宿主同源；
 *   2. 零继承宿主权限：绝不读取或透传宿主 document.cookie / localStorage / sessionStorage，
 *      仅通过首帧 postMessage 传递由后端 mTLS 签发的 E-1 一次性短期 Ticket；
 *   3. 默认 OFF 与独立 Kill-Switch：enabled 默认 false；未开启或触发 killSwitch() 时零 iframe 挂载、
 *      立即卸载所有已挂载实例并渲染安全停用/降级占位，零残留事件监听；
 *   4. 完整生命周期管理：mount / updateContext / refresh / unmount / destroyAll / 错误降级回调。
 */
import { mountEaagpEmbed, type MountedEaagpEmbed } from './loader.js';
import type { EmbedWidgetId } from './protocol.js';

export type PortalKind = 'oa' | 'mes' | 'bi';

export type PortalSlotStatus =
  | 'disabled'
  | 'loading'
  | 'ready'
  | 'empty'
  | 'degraded'
  | 'forbidden'
  | 'session_expired'
  | 'error'
  | 'unmounted';

export interface PortalPreset {
  readonly portal: PortalKind;
  readonly label: string;
  readonly defaultWidget: EmbedWidgetId;
  readonly allowedWidgets: readonly EmbedWidgetId[];
}

export const PORTAL_EMBED_PRESETS: Readonly<Record<PortalKind, PortalPreset>> = Object.freeze({
  oa: Object.freeze({
    portal: 'oa' as const,
    label: 'OA 协同门户',
    defaultWidget: 'my-approval-badge' as const,
    allowedWidgets: Object.freeze(['my-approval-badge', 'task-result-card'] as const),
  }),
  mes: Object.freeze({
    portal: 'mes' as const,
    label: 'MES 制造执行门户',
    defaultWidget: 'kitting-summary' as const,
    allowedWidgets: Object.freeze(['kitting-summary', 'quality-records', 'task-result-card'] as const),
  }),
  bi: Object.freeze({
    portal: 'bi' as const,
    label: 'BI 经营分析门户',
    defaultWidget: 'quality-records' as const,
    allowedWidgets: Object.freeze(['quality-records', 'kitting-summary', 'task-result-card'] as const),
  }),
});

export interface PortalEmbedHostConfig {
  portal: PortalKind;
  /** 独立嵌入子域 Origin（如 https://embed.eaagp.corp） */
  embedOrigin: string;
  /** 内网控制台 Origin（如 https://eaagp.corp），用于校验外跳白名单 */
  internalConsoleOrigin: string;
  tenantId: string;
  /** 独立开关，默认 false（OFF）；为 false 时静默降级，不创建任何 iframe */
  enabled?: boolean;
  theme?: 'light' | 'dark';
  locale?: 'zh-CN';
  timeoutMs?: number;
  autoRefreshOnVisible?: boolean;
  onSlotStateChange?: (slotId: string, state: { status: PortalSlotStatus; safeCode?: string }) => void;
  onBlockedLink?: (slotId: string, reason: string) => void;
  openWindow?: (url: string, target: string, features: string) => unknown;
}

export interface PortalSlotMountOptions {
  container: HTMLElement;
  widgetId?: EmbedWidgetId;
  /** E-1 一次性 B2B Ticket（绝不拼入 URL query，绝不从宿主 Cookie 继承） */
  ticket?: string;
  initialContext?: { workOrderNo?: string; productNo?: string; batchNo?: string };
}

export interface PortalSlotHandle {
  readonly slotId: string;
  readonly widgetId: EmbedWidgetId;
  readonly status: PortalSlotStatus;
  readonly safeCode?: string;
  readonly mounted: MountedEaagpEmbed | null;
}

export interface PortalEmbedHost {
  readonly portal: PortalKind;
  readonly embedOrigin: string;
  readonly internalConsoleOrigin: string;
  readonly tenantId: string;
  isEnabled(): boolean;
  mount(slotId: string, options: PortalSlotMountOptions): PortalSlotHandle;
  updateContext(slotId: string, ctx: { workOrderNo?: string; productNo?: string; batchNo?: string }): boolean;
  refresh(slotId: string, reason?: 'manual' | 'portal_tab_visible'): boolean;
  unmount(slotId: string): void;
  activateKillSwitch(reason?: string): void;
  destroyAll(): void;
  getStatus(slotId: string): { status: PortalSlotStatus; safeCode?: string };
  listMountedSlots(): string[];
}

function assertStrictHttpsDistinctOrigin(raw: string, label: string): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed || trimmed.includes('*') || /\s/.test(trimmed)) {
    throw new Error(`EMBED_ORIGIN_INVALID: ${label} must be an exact HTTPS origin without wildcards`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`EMBED_ORIGIN_INVALID: ${label} is not a valid URL`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`EMBED_HTTPS_REQUIRED: ${label} must use HTTPS`);
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== '/' && parsed.pathname !== '')) {
    throw new Error(`EMBED_ORIGIN_INVALID: ${label} must be a bare origin`);
  }
  return parsed.origin;
}

function sanitizeSafeContext(ctx: { workOrderNo?: string; productNo?: string; batchNo?: string }): {
  workOrderNo?: string;
  productNo?: string;
  batchNo?: string;
} {
  const out: { workOrderNo?: string; productNo?: string; batchNo?: string } = {};
  if (typeof ctx.workOrderNo === 'string' && ctx.workOrderNo.trim()) {
    out.workOrderNo = ctx.workOrderNo.trim().slice(0, 64);
  }
  if (typeof ctx.productNo === 'string' && ctx.productNo.trim()) {
    out.productNo = ctx.productNo.trim().slice(0, 64);
  }
  if (typeof ctx.batchNo === 'string' && ctx.batchNo.trim()) {
    out.batchNo = ctx.batchNo.trim().slice(0, 64);
  }
  return out;
}

function renderSafePlaceholder(container: HTMLElement, state: 'disabled' | 'degraded', code: string, message: string): void {
  container.textContent = '';
  const box = document.createElement('div');
  box.setAttribute('role', 'status');
  box.setAttribute('data-eaagp-embed-state', state);
  box.setAttribute('data-eaagp-embed-code', code);
  box.style.padding = '12px 14px';
  box.style.borderRadius = '8px';
  box.style.border = state === 'disabled' ? '1px solid #cbd5e1' : '1px solid #f59e0b';
  box.style.background = state === 'disabled' ? '#f8fafc' : '#fffbeb';
  box.style.color = state === 'disabled' ? '#475569' : '#92400e';
  box.style.fontSize = '13px';
  box.textContent = message;
  container.appendChild(box);
}

interface InternalSlotRecord {
  slotId: string;
  widgetId: EmbedWidgetId;
  container: HTMLElement;
  mounted: MountedEaagpEmbed | null;
  status: PortalSlotStatus;
  safeCode?: string;
  pendingContext?: { workOrderNo?: string; productNo?: string; batchNo?: string };
}

export function createPortalEmbedHost(config: PortalEmbedHostConfig): PortalEmbedHost {
  const preset = PORTAL_EMBED_PRESETS[config.portal];
  if (!preset) {
    throw new Error(`EMBED_PORTAL_UNSUPPORTED: unsupported portal kind ${String(config.portal)}`);
  }

  const exactEmbedOrigin = assertStrictHttpsDistinctOrigin(config.embedOrigin, 'embedOrigin');
  const exactConsoleOrigin = assertStrictHttpsDistinctOrigin(config.internalConsoleOrigin, 'internalConsoleOrigin');
  if (exactEmbedOrigin === exactConsoleOrigin) {
    throw new Error('EMBED_SAME_ORIGIN_FORBIDDEN: embedOrigin must be distinct from internalConsoleOrigin (OQ-06 Option A)');
  }
  const hostOrigin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
  if (hostOrigin && exactEmbedOrigin === hostOrigin) {
    throw new Error('EMBED_HOST_SAME_ORIGIN_FORBIDDEN: embedOrigin must be an independent subdomain distinct from host portal origin');
  }
  const tenantId = String(config.tenantId ?? '').trim();
  if (!tenantId) {
    throw new Error('EMBED_TENANT_REQUIRED: tenantId is required');
  }

  // 默认 OFF：仅当显式传入 enabled: true 时允许挂载 iframe
  let active = config.enabled === true;
  let visibilityListenerAttached = false;
  const slots = new Map<string, InternalSlotRecord>();

  const onVisibilityChange = () => {
    if (!active || typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    for (const record of slots.values()) {
      if (record.mounted && record.status === 'ready') {
        record.mounted.refresh('portal_tab_visible');
      }
    }
  };

  function attachVisibilityListener(): void {
    if (
      visibilityListenerAttached
      || config.autoRefreshOnVisible === false
      || typeof document === 'undefined'
    ) {
      return;
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    visibilityListenerAttached = true;
  }

  function detachVisibilityListener(): void {
    if (!visibilityListenerAttached || typeof document === 'undefined') return;
    document.removeEventListener('visibilitychange', onVisibilityChange);
    visibilityListenerAttached = false;
  }

  if (active) {
    attachVisibilityListener();
  }

  function updateSlotStatus(record: InternalSlotRecord, status: PortalSlotStatus, safeCode?: string): void {
    record.status = status;
    record.safeCode = safeCode;
    config.onSlotStateChange?.(record.slotId, safeCode ? { status, safeCode } : { status });
  }

  return {
    portal: config.portal,
    embedOrigin: exactEmbedOrigin,
    internalConsoleOrigin: exactConsoleOrigin,
    tenantId,

    isEnabled(): boolean {
      return active;
    },

    mount(slotId: string, options: PortalSlotMountOptions): PortalSlotHandle {
      const normalizedSlotId = String(slotId ?? '').trim();
      if (!normalizedSlotId) {
        throw new Error('EMBED_SLOT_ID_REQUIRED: slotId is required');
      }
      const widgetId = options.widgetId ?? preset.defaultWidget;
      if (!preset.allowedWidgets.includes(widgetId)) {
        throw new Error(`EMBED_WIDGET_NOT_ALLOWED_FOR_PORTAL: widget ${widgetId} is not allowed in ${preset.portal} portal`);
      }

      // 若同一 slotId 已存在，先完整卸载清理防重复监听
      const existing = slots.get(normalizedSlotId);
      if (existing) {
        existing.mounted?.destroy();
        slots.delete(normalizedSlotId);
      }

      if (!active) {
        renderSafePlaceholder(
          options.container,
          'disabled',
          'EMBED_PORTAL_DISABLED',
          `${preset.label} EAAGP 嵌入式组件当前处于停用态（默认 OFF / Kill-Switch）`,
        );
        const disabledRec: InternalSlotRecord = {
          slotId: normalizedSlotId,
          widgetId,
          container: options.container,
          mounted: null,
          status: 'disabled',
          safeCode: 'EMBED_PORTAL_DISABLED',
        };
        slots.set(normalizedSlotId, disabledRec);
        config.onSlotStateChange?.(normalizedSlotId, { status: 'disabled', safeCode: 'EMBED_PORTAL_DISABLED' });
        return {
          slotId: normalizedSlotId,
          widgetId,
          status: 'disabled',
          safeCode: 'EMBED_PORTAL_DISABLED',
          mounted: null,
        };
      }

      // destroyAll() 移除监听后若宿主仍处于 active 态再次 mount()，恢复 visibilitychange 自动刷新监听
      attachVisibilityListener();

      const initialCtx = options.initialContext ? sanitizeSafeContext(options.initialContext) : undefined;
      const record: InternalSlotRecord = {
        slotId: normalizedSlotId,
        widgetId,
        container: options.container,
        mounted: null,
        status: 'loading',
        pendingContext: initialCtx && Object.keys(initialCtx).length > 0 ? initialCtx : undefined,
      };
      slots.set(normalizedSlotId, record);
      config.onSlotStateChange?.(normalizedSlotId, { status: 'loading' });

      const mounted = mountEaagpEmbed({
        container: options.container,
        embedOrigin: exactEmbedOrigin,
        internalConsoleOrigin: exactConsoleOrigin,
        tenantId,
        widgetId,
        ticket: options.ticket,
        theme: config.theme,
        locale: config.locale ?? 'zh-CN',
        timeoutMs: config.timeoutMs,
        openWindow: config.openWindow,
        onBlockedLink: (reason) => {
          config.onBlockedLink?.(normalizedSlotId, reason);
        },
        onStateChange: (state) => {
          if (!active) return;
          const nextStatus = (state.status as PortalSlotStatus) || 'error';
          updateSlotStatus(record, nextStatus, state.safeCode);
          if (nextStatus === 'ready' && record.pendingContext && record.mounted) {
            record.mounted.updateContext(record.pendingContext);
            record.pendingContext = undefined;
          }
          if (nextStatus === 'degraded' && state.safeCode === 'EMBED_LOAD_TIMEOUT') {
            record.mounted?.destroy();
            record.mounted = null;
            renderSafePlaceholder(
              record.container,
              'degraded',
              'EMBED_LOAD_TIMEOUT',
              'EAAGP 嵌入式组件加载超时，已自动降级为只读安全占位（不影响宿主门户运行）',
            );
          }
        },
      });
      record.mounted = mounted;

      return {
        slotId: normalizedSlotId,
        widgetId,
        status: record.status,
        safeCode: record.safeCode,
        mounted,
      };
    },

    updateContext(slotId: string, ctx: { workOrderNo?: string; productNo?: string; batchNo?: string }): boolean {
      if (!active) return false;
      const record = slots.get(slotId);
      if (!record || !record.mounted) return false;
      const safe = sanitizeSafeContext(ctx);
      if (Object.keys(safe).length === 0) return false;
      record.mounted.updateContext(safe);
      return true;
    },

    refresh(slotId: string, reason: 'manual' | 'portal_tab_visible' = 'manual'): boolean {
      if (!active) return false;
      const record = slots.get(slotId);
      if (!record || !record.mounted) return false;
      record.mounted.refresh(reason);
      return true;
    },

    unmount(slotId: string): void {
      const record = slots.get(slotId);
      if (!record) return;
      record.mounted?.destroy();
      record.mounted = null;
      record.container.textContent = '';
      updateSlotStatus(record, 'unmounted');
      slots.delete(slotId);
    },

    activateKillSwitch(reason = 'EMBED_KILL_SWITCH_ACTIVE'): void {
      active = false;
      for (const record of slots.values()) {
        record.mounted?.destroy();
        record.mounted = null;
        renderSafePlaceholder(
          record.container,
          'disabled',
          reason,
          `${preset.label} EAAGP 嵌入式组件已通过 Kill-Switch 安全停用`,
        );
        updateSlotStatus(record, 'disabled', reason);
      }
      detachVisibilityListener();
    },

    destroyAll(): void {
      for (const slotId of [...slots.keys()]) {
        const record = slots.get(slotId);
        if (!record) continue;
        record.mounted?.destroy();
        record.mounted = null;
        record.container.textContent = '';
        slots.delete(slotId);
      }
      detachVisibilityListener();
    },

    getStatus(slotId: string): { status: PortalSlotStatus; safeCode?: string } {
      const record = slots.get(slotId);
      if (!record) return { status: 'unmounted' };
      return record.safeCode ? { status: record.status, safeCode: record.safeCode } : { status: record.status };
    },

    listMountedSlots(): string[] {
      const out: string[] = [];
      for (const [id, record] of slots.entries()) {
        if (record.mounted) out.push(id);
      }
      return out;
    },
  };
}
