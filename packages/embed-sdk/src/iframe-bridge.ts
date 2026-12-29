/**
 * PR-B Phase 1（B-01）：iframe 内部通信桥接器。
 * 收到 host:init 时强制校验 event.origin ∈ allowedHostOrigins、event.source === window.parent、
 * payload.hostOrigin === event.origin、CSPRNG channelNonce 与单调 seq；发送时严禁使用 '*'。
 */
import {
  EMBED_PROTOCOL_VERSION,
  EMBED_SDK_VERSION,
  validateIncomingEmbedMessage,
  type EmbedToHostMessage,
  type EmbedWidgetId,
  type HostToEmbedMessage,
} from './protocol.js';

export interface IframeBridgeOptions {
  allowedHostOrigins: readonly string[];
  widgetId: EmbedWidgetId;
  onInit: (init: Extract<HostToEmbedMessage, { type: 'host:init' }>['payload']) => void;
  onContextUpdate?: (ctx: Extract<HostToEmbedMessage, { type: 'host:context.update' }>['payload']) => void;
  onRefresh?: (reason?: 'manual' | 'portal_tab_visible') => void;
}

export interface IframeBridge {
  sendResize(heightPx: number): void;
  sendState(status: 'loading' | 'ready' | 'empty' | 'degraded' | 'forbidden' | 'session_expired' | 'error', safeCode?: string): void;
  requestOpenInternalLink(linkType: 'approval_detail' | 'pad_station', targetUrl: string): void;
  destroy(): void;
}

export function createIframeBridge(options: IframeBridgeOptions): IframeBridge {
  let boundHostOrigin: string | null = null;
  let boundNonce: string | null = null;
  let lastInboundSeq = 0;
  let outboundSeq = 0;

  function postToHost(type: EmbedToHostMessage['type'], payload: EmbedToHostMessage['payload']): void {
    if (!boundHostOrigin || !boundNonce) return;
    outboundSeq += 1;
    // B-01：严禁 '*'
    window.parent.postMessage(
      {
        protocol: EMBED_PROTOCOL_VERSION,
        channelNonce: boundNonce,
        seq: outboundSeq,
        type,
        payload,
      },
      boundHostOrigin,
    );
  }

  const onMessage = (event: MessageEvent) => {
    const expectedOrigin = boundHostOrigin ?? (options.allowedHostOrigins.includes(event.origin) ? event.origin : '');
    if (!expectedOrigin) return;

    const checked = validateIncomingEmbedMessage(event.data, {
      direction: 'host-to-embed',
      expectedOrigin,
      eventOrigin: event.origin,
      eventSource: event.source,
      expectedSource: window.parent,
      expectedNonce: boundNonce ?? undefined,
      lastSeq: lastInboundSeq,
    });
    if (!checked.valid) return;

    const msg = checked.message as HostToEmbedMessage;
    lastInboundSeq = msg.seq;

    if (msg.type === 'host:init') {
      if (boundNonce) return;
      boundHostOrigin = event.origin;
      boundNonce = msg.channelNonce;
      options.onInit(msg.payload);
      postToHost('embed:ready', { widgetId: options.widgetId, sdkVersion: EMBED_SDK_VERSION });
      return;
    }
    if (msg.type === 'host:context.update') {
      options.onContextUpdate?.(msg.payload);
      return;
    }
    if (msg.type === 'host:refresh') {
      options.onRefresh?.(msg.payload.reason);
    }
  };

  window.addEventListener('message', onMessage);

  return {
    sendResize(heightPx) {
      postToHost('embed:resize', { heightPx });
    },
    sendState(status, safeCode) {
      postToHost('embed:state', safeCode ? { status, safeCode } : { status });
    },
    requestOpenInternalLink(linkType, targetUrl) {
      postToHost('embed:open_internal_link', { linkType, targetUrl });
    },
    destroy() {
      window.removeEventListener('message', onMessage);
    },
  };
}
