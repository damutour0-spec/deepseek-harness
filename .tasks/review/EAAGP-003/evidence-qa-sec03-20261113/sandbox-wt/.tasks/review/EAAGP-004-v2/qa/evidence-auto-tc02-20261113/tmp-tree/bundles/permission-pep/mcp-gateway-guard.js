/**
 * GW-02：MCP 工具网关强制执行 hook。
 *
 * 在 DSH 的 `tools/pre-execute` 阶段，对 `mcp__<server>__<tool>` 工具调用强制
 * POST `/gateway/mcp/check`。这覆盖所有通过 DSH 工具管线执行的 MCP 工具；
 * 原生 MCP 客户端不在本仓库内，因此以 PEP 作为统一强制点。
 *
 * 失败即拒绝（fail-closed）：网关不可达、超时、非 2xx、allowed!==true 都拒绝。
 */
export function parseMcpToolName(name) {
  const match = /^mcp__(.+?)__(.+)$/.exec(String(name ?? ''));
  return match ? { server: match[1], tool: match[2] } : null;
}

export function createMcpGatewayGuard(options = {}) {
  const {
    gatewayUrl,
    token,
    timeoutMs = 2000,
    fetchImpl = globalThis.fetch,
    emit,
  } = options;
  const baseUrl = gatewayUrl ? String(gatewayUrl).replace(/\/+$/, '') : null;
  const emitDecision = (data) => {
    if (typeof emit !== 'function') return;
    try {
      emit(data);
    } catch {
      // 事件写入失败不改变门禁结果。
    }
  };

  return async function mcpGatewayGuard(execution, next) {
    const parsed = parseMcpToolName(execution?.name);
    if (!parsed) return next();

    const sessionId = execution?.agent?.session?.id ?? execution?.session?.id ?? null;
    const deny = (reason, extra = {}) => {
      emitDecision({
        decision: 'deny', policy: 'mcpGateway', tool: execution?.name,
        server: parsed.server, tool: parsed.tool, sessionId, reason, ...extra,
      });
      return { kind: 'deny', reason };
    };

    if (!baseUrl) {
      return deny('MCP gateway enforcement is enabled but no gateway URL is configured');
    }
    if (typeof fetchImpl !== 'function') {
      return deny('MCP gateway check unavailable: fetch is not available');
    }

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller && timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const response = await fetchImpl(`${baseUrl}/gateway/mcp/check`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          server: parsed.server,
          tool: parsed.tool,
          runtimeToolName: execution?.name,
          sessionId,
        }),
        ...(controller ? { signal: controller.signal } : {}),
      });
      const body = await response.json().catch(() => ({}));
      if (response.ok && body?.allowed === true) {
        emitDecision({
          decision: 'allow', policy: 'mcpGateway', tool: execution?.name,
          server: parsed.server, tool: parsed.tool, sessionId,
          requestId: body?.requestId ?? null,
        });
        return next();
      }
      const reason = body?.error?.message
        || body?.error?.code
        || `MCP tool ${parsed.server}:${parsed.tool} denied by gateway`;
      return deny(reason, {
        status: response.status,
        requestId: body?.error?.requestId ?? body?.requestId ?? null,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return deny(`MCP gateway check failed (fail-closed): ${message}`);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}
