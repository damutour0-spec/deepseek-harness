// DSH MCP Gateway token（P0-7 E2E-1 / task-77）：DSH 会话内 permission-pep 调用治理面
// `POST /gateway/mcp/check` 所需的 Bearer token 解析。
//
// 根因（E2E-1 实测）：
//   - `bundles/permission-pep` 的 GW-02 guard 对所有 MCP 工具调用强制请求
//     `<gatewayUrl>/gateway/mcp/check`，token 取 `config.mcpGateway.token`
//     或 `process.env.DSH_MCP_GATEWAY_TOKEN`；
//   - node-agent 过去只向 DSH 子进程注入 `ERP_MCP_TOKEN`（dsh-mcp-client 用），
//     没有注入 `DSH_MCP_GATEWAY_TOKEN` → PEP 请求 401 → 所有 ERP MCP 工具调用 DENY；
//   - 治理面直连（admin JWT）返回 `allowed=true, matchedRule=erp:*`，说明放行配置正常。
//
// 本模块与 `erp-mcp.mjs` 的 token 读取模式一致：
//   - 优先 `DSH_MCP_GATEWAY_TOKEN`（受控 env），其次 `DSH_MCP_GATEWAY_TOKEN_FILE`
//     （SecretRef / 受控文件挂载），读取内容 trim；文件不存在/空/读失败只返回可解释
//     error，绝不抛出、绝不包含 token 内容。
//   - token 只在 DSH 子进程 env 中出现：不写入 patch、不写日志、不进入 artifact digest。
//   - 解析失败不阻塞会话启动；PEP 对网关检查失败 fail-closed（工具调用被拒绝）。
//
// P1-19：`RUNTIME_IDENTITY_ENABLED=true` 时优先使用内存 RIT（`options.rit.token`）。
// legacy JWT/file 回退默认**关闭**（fail-closed），只有显式 `RIT_LEGACY_FALLBACK=true`
// 才允许继续读 DSH_MCP_GATEWAY_TOKEN/DSH_MCP_GATEWAY_TOKEN_FILE。
//
// 纯函数 + 无副作用解析器，便于单测；生产接线见 `node-agent.mjs`。
import { readFileSync } from 'node:fs';
import { isRitLegacyFallbackEnabled, isRuntimeIdentityEnabled, ritTokenOf } from './rit.mjs';

export const DSH_MCP_GATEWAY_TOKEN_ENV = 'DSH_MCP_GATEWAY_TOKEN';
export const DSH_MCP_GATEWAY_TOKEN_FILE_ENV = 'DSH_MCP_GATEWAY_TOKEN_FILE';

/**
 * 解析 gateway token。优先 RIT（RUNTIME_IDENTITY_ENABLED=true），其次 env，最后文件；
 * 都缺失/不可用时返回 token=null。
 *
 * 返回对象含 token 本身（调用方只允许把它放进 DSH 子进程 env），
 * 任何写入日志/证据的字符串都必须走 `describeGatewayTokenState`。
 *
 * @param {Record<string, string|undefined>} [env]
 * @param {{readFile?: (path: string, encoding: string) => string, rit?: {token?: string|null, reason?: string|null}}} [options]
 * @returns {{token: string|null, source: 'rit'|'env'|'file'|null, file: string|null, error: string|null}}
 */
export function resolveGatewayToken(env = process.env, options = {}) {
  if (isRuntimeIdentityEnabled(env)) {
    const ritToken = ritTokenOf(options.rit);
    if (ritToken) return { token: ritToken, source: 'rit', file: null, error: null };
    if (!isRitLegacyFallbackEnabled(env)) {
      return {
        token: null,
        source: null,
        file: null,
        error: `RIT unavailable (${options.rit?.reason ?? 'runtime identity not acquired'}); `
          + 'legacy DSH_MCP_GATEWAY_TOKEN/DSH_MCP_GATEWAY_TOKEN_FILE fallback is disabled (set RIT_LEGACY_FALLBACK=true only for migration)',
      };
    }
  }
  const readFile = options.readFile ?? readFileSync;
  const direct = typeof env?.[DSH_MCP_GATEWAY_TOKEN_ENV] === 'string'
    ? env[DSH_MCP_GATEWAY_TOKEN_ENV].trim()
    : '';
  if (direct) return { token: direct, source: 'env', file: null, error: null };

  const file = typeof env?.[DSH_MCP_GATEWAY_TOKEN_FILE_ENV] === 'string'
    ? env[DSH_MCP_GATEWAY_TOKEN_FILE_ENV].trim()
    : '';
  if (!file) {
    return {
      token: null,
      source: null,
      file: null,
      error: `${DSH_MCP_GATEWAY_TOKEN_ENV} or ${DSH_MCP_GATEWAY_TOKEN_FILE_ENV} is required`,
    };
  }

  try {
    // trim：兼容 SecretRef 挂载常见的行尾换行/空白。
    const text = String(readFile(file, 'utf8')).trim();
    if (!text) return { token: null, source: 'file', file, error: `${DSH_MCP_GATEWAY_TOKEN_FILE_ENV} is empty` };
    return { token: text, source: 'file', file, error: null };
  } catch (error) {
    return {
      token: null,
      source: 'file',
      file,
      error: `${DSH_MCP_GATEWAY_TOKEN_FILE_ENV} cannot be read (${error?.code ?? 'error'})`,
    };
  }
}

/**
 * 生成只注入 DSH 子进程的 env 片段。未解析出 token 时返回空对象（不覆盖 process.env，
 * 也不注入空值），保证“缺失 → 不注入”。
 *
 * @param {{token?: string|null}|null|undefined} resolution
 * @returns {Record<string, string>}
 */
export function gatewayTokenSpawnEnv(resolution) {
  const token = typeof resolution?.token === 'string' ? resolution.token.trim() : '';
  return token ? { [DSH_MCP_GATEWAY_TOKEN_ENV]: token } : {};
}

/**
 * 可安全写入日志的一行状态摘要：只含来源/错误原因，**绝不含 token**。
 *
 * @param {{token?: string|null, source?: 'env'|'file'|null, error?: string|null}|null|undefined} resolution
 * @returns {string}
 */
export function describeGatewayTokenState(resolution) {
  if (resolution?.token) {
    return `DSH gateway token ready for permission-pep /gateway/mcp/check (source=${resolution.source ?? 'unknown'})`;
  }
  return 'DSH gateway token not injected: '
    + `${resolution?.error ?? 'unresolved'}；`
    + 'DSH 会话仍会启动，但 permission-pep /gateway/mcp/check fail-closed，所有 MCP 工具调用将被拒绝'
    + '（请配置 DSH_MCP_GATEWAY_TOKEN 或 DSH_MCP_GATEWAY_TOKEN_FILE 后重启节点代理）';
}
