/**
 * PR-B Phase 1（B-01 / OQ-06=A）：零依赖 Host Loader SDK（@eaagp/embed-sdk）。
 *
 * 强制安全边界：
 *   1. 强制独立 Origin：若 embedOrigin === hostOrigin 立即拒绝挂载（OQ-06 Option A）；
 *   2. iframe 属性强制 sandbox="allow-scripts allow-same-origin"（严禁 allow-forms/allow-top-navigation）+ referrerpolicy="no-referrer"；
 *   3. 发送 postMessage 始终传精确 targetOrigin（严禁 '*'）；
 *   4. 接收 postMessage 校验 event.origin、event.source、CSPRNG channelNonce、单调 seq 与严格 Schema；
 *   5. embed:open_internal_link 经 validateInternalTargetUrl 白名单校验后以 noopener,noreferrer 打开。
 */
import {
  EMBED_IFRAME_SANDBOX,
  EMBED_PROTOCOL_VERSION,
  generateChannelNonce,
  validateIncomingEmbedMessage,
  validateInternalTargetUrl,
  type EmbedToHostMessage,
  type EmbedWidgetId,
  type HostToEmbedMessage,
} from './protocol.js';

export interface MountEaagpEmbedOptions {
  container: HTMLElement;
  /** 独立嵌入子域 Origin（如 https://embed.eaagp.corp），严禁与控制台/宿主同源 */
  embedOrigin: string;
  /** 内部控制台 Origin（如 https://eaagp.corp），用于校验 embed:open_internal_link 白名单 */
  internalConsoleOrigin: string;
  tenantId: string;
  widgetId: EmbedWidgetId;
  /** E-1 一次性 B2B Ticket（通过首个 postMessage 传递，严禁拼入 URL query） */
  ticket?: string;
  theme?: 'light' | 'dark';
  locale?: 'zh-CN';
  timeoutMs?: number;
  onStateChange?: (state: { status: string; safeCode?: string }) => void;
  onBlockedLink?: (reason: string) => void;
  openWindow?: (url: string, target: string, features: string) => unknown;
}

export interface MountedEaagpEmbed {
  readonly iframe: HTMLIFrameElement;
  readonly channelNonce: string;
  updateContext(ctx: { workOrderNo?: string; productNo?: string; batchNo?: string }): void;
  refresh(reason?: 'manual' | 'portal_tab_visible'): void;
  destroy(): void;
}

export function mountEaagpEmbed(options: MountEaagpEmbedOptions): MountedEaagpEmbed {
  const hostOrigin = window.location.origin;
  const embedUrlObj = new URL(options.embedOrigin);
  const consoleUrlObj = new URL(options.internalConsoleOrigin);
  if (embedUrlObj.protocol !== 'https:' || consoleUrlObj.protocol !== 'https:') {
    throw new Error('EMBED_HTTPS_REQUIRED: embedOrigin and internalConsoleOrigin must use HTTPS');
  }
  const exactEmbedOrigin = embedUrlObj.origin;
  const exactConsoleOrigin = consoleUrlObj.origin;
  if (exactEmbedOrigin === exactConsoleOrigin) {
    throw new Error('EMBED_SAME_ORIGIN_FORBIDDEN: embedOrigin must be distinct from internalConsoleOrigin (OQ-06 Option A)');
  }

  const channelNonce = generateChannelNonce();
  let outboundSeq = 0;
  let lastInboundSeq = 0;
  let readyReceived = false;

  const iframe = document.createElement('iframe');
  // B-01：最小化 sandbox（显式移除 allow-forms，严禁 allow-top-navigation / allow-downloads）
  iframe.setAttribute('sandbox', EMBED_IFRAME_SANDBOX);
  iframe.setAttribute('referrerpolicy', 'no-referrer');
  iframe.style.width = '100%';
  iframe.style.border = '0';
  iframe.src = `${exactEmbedOrigin}/embed/v1/t/${encodeURIComponent(options.tenantId)}/${encodeURIComponent(options.widgetId)}`;

  function postToIframe(message: HostToEmbedMessage): void {
    // B-01：严禁使用 '*' 作为 targetOrigin
    iframe.contentWindow?.postMessage(message, exactEmbedOrigin);
  }

  const sendInit = () => {
    outboundSeq += 1;
    postToIframe({
      protocol: EMBED_PROTOCOL_VERSION,
      channelNonce,
      seq: outboundSeq,
      type: 'host:init',
      payload: {
        hostOrigin,
        tenantId: options.tenantId,
        widgetId: options.widgetId,
        ...(options.ticket ? { ticket: options.ticket } : {}),
        ...(options.theme ? { theme: options.theme } : {}),
        ...(options.locale ? { locale: options.locale } : {}),
      },
    });
  };

  const onMessage = (event: MessageEvent) => {
    const checked = validateIncomingEmbedMessage(event.data, {
      direction: 'embed-to-host',
      expectedOrigin: exactEmbedOrigin,
      eventOrigin: event.origin,
      eventSource: event.source,
      expectedSource: iframe.contentWindow,
      expectedNonce: channelNonce,
      lastSeq: lastInboundSeq,
    });
    if (!checked.valid) return;

    const msg = checked.message as EmbedToHostMessage;
    lastInboundSeq = msg.seq;

    if (msg.type === 'embed:ready') {
      readyReceived = true;
      options.onStateChange?.({ status: 'ready' });
      return;
    }
    if (msg.type === 'embed:resize') {
      iframe.style.height = `${Math.round(msg.payload.heightPx)}px`;
      return;
    }
    if (msg.type === 'embed:state') {
      options.onStateChange?.(msg.payload);
      return;
    }
    if (msg.type === 'embed:open_internal_link') {
      const checkedUrl = validateInternalTargetUrl(msg.payload.targetUrl, exactConsoleOrigin);
      if (!checkedUrl.valid) {
        options.onBlockedLink?.(checkedUrl.reason);
        return;
      }
      const opener = options.openWindow ?? ((u, t, f) => window.open(u, t, f));
      opener(checkedUrl.href, '_blank', 'noopener,noreferrer');
    }
  };

  iframe.addEventListener('load', sendInit);
  window.addEventListener('message', onMessage);
  options.container.innerHTML = '';
  options.container.appendChild(iframe);

  const timeoutMs = options.timeoutMs ?? 5000;
  const timeoutTimer = window.setTimeout(() => {
    if (!readyReceived) {
      options.onStateChange?.({ status: 'degraded', safeCode: 'EMBED_LOAD_TIMEOUT' });
    }
  }, timeoutMs);

  return {
    iframe,
    channelNonce,
    updateContext(ctx) {
      outboundSeq += 1;
      postToIframe({
        protocol: EMBED_PROTOCOL_VERSION,
        channelNonce,
        seq: outboundSeq,
        type: 'host:context.update',
        payload: ctx,
      });
    },
    refresh(reason = 'manual') {
      outboundSeq += 1;
      postToIframe({
        protocol: EMBED_PROTOCOL_VERSION,
        channelNonce,
        seq: outboundSeq,
        type: 'host:refresh',
        payload: { reason },
      });
    },
    destroy() {
      window.clearTimeout(timeoutTimer);
      iframe.removeEventListener('load', sendInit);
      window.removeEventListener('message', onMessage);
      iframe.remove();
    },
  };
}
