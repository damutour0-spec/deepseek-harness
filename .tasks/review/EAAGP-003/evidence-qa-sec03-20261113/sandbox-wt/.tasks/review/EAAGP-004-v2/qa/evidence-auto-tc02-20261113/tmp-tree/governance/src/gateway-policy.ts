/**
 * Gateway 出站域名与 MCP 工具白名单策略。
 *
 * 目标（TC-GW-01）：
 * - 未授权域名在网关被拒绝；
 * - 未授权 MCP Server/Tool 在网关被拒绝；
 * - 每次允许/拒绝都有审计依据（由 gateway routes 写入 authz_log）。
 *
 * 默认拒绝（deny-by-default）。策略来源：
 * 1. GATEWAY_POLICY_FILE 指向 JSON 文件（部署层推荐）；
 * 2. 或环境变量 GATEWAY_EGRESS_ALLOW / GATEWAY_EGRESS_DENY /
 *    GATEWAY_MCP_ALLOW / GATEWAY_MCP_DENY（逗号分隔）。
 *
 * 说明：本模块只做“网关出站策略判定”；真正的网络层强制执行由部署层
 * egress proxy / 防火墙完成。DSH 本地直连网络的流量不在本模块拦截范围内。
 */
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';

export type Effect = 'allow' | 'deny';

export interface GatewayPolicy {
  egress: {
    default: Effect;
    allow: string[];
    deny: string[];
    /** 显式允许私网/环回地址（默认 false，出于 SSRF 防护强制拒绝）。 */
    allowPrivateNetwork: boolean;
  };
  mcp: {
    default: Effect;
    allow: string[];
    deny: string[];
  };
}

export interface PolicyInput {
  egress?: Partial<GatewayPolicy['egress']>;
  mcp?: Partial<GatewayPolicy['mcp']>;
}

export interface EgressDecision {
  allowed: boolean;
  host: string | null;
  reason: string;
  matchedRule: string | null;
}

export interface McpDecision {
  allowed: boolean;
  server: string | null;
  tool: string | null;
  reason: string;
  matchedRule: string | null;
}

export interface DnsLookupAddress {
  address: string;
  family: number;
}

export type DnsLookupFn = (host: string) => Promise<DnsLookupAddress[]>;

export interface EgressDnsDecision extends EgressDecision {
  resolvedIps: string[];
  /** 调用方应固定连接的 IP（防 check→fetch 之间二次解析，DNS rebinding）。 */
  pinnedIp: string | null;
  blockedIp: string | null;
}

export const defaultDnsLookup: DnsLookupFn = async (host) => {
  const rows = await lookup(host, { all: true, verbatim: true });
  return rows.map((row) => ({ address: row.address, family: row.family }));
};

const PRIVATE_IPV4_PATTERNS = [
  /^0\.0\.0\.0$/,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
];

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  ...PRIVATE_IPV4_PATTERNS,
  /^::1$/i,
  /^fc[0-9a-f]{2}:/i,
  /^fd[0-9a-f]{2}:/i,
  /^fe80:/i,
];

/**
 * 将 IPv4-mapped IPv6 归一化为 IPv4（P1-1 SSRF 绕过修复）。
 * 覆盖：
 * - ::ffff:7f00:1 / ::ffff:ac10:1 / ::ffff:a00:1 / ::ffff:a9fe:a9fe
 * - 0:0:0:0:0:ffff:7f00:1（完整写法）
 * - ::ffff:127.0.0.1 / 0:0:0:0:0:ffff:127.0.0.1（点分写法）
 * 非 IPv4-mapped 地址返回 null。
 */
export function ipv4MappedToIpv4(host: string): string | null {
  const normalized = String(host ?? '').trim().toLowerCase();
  if (!normalized) return null;

  const toIpv4 = (high: number, low: number): string =>
    [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');

  // 完整/压缩十六进制：::ffff:7f00:1 或 0:0:0:0:0:ffff:7f00:1
  const hex = /^(?:(?:0{1,4}:){5}ffff|::ffff):([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
  if (hex) return toIpv4(parseInt(hex[1], 16), parseInt(hex[2], 16));

  // 点分写法：::ffff:127.0.0.1 或 0:0:0:0:0:ffff:127.0.0.1
  const dotted = /^(?:(?:0{1,4}:){5}ffff|::ffff):((?:\d{1,3}\.){3}\d{1,3})$/.exec(normalized);
  if (dotted) {
    const parts = dotted[1].split('.').map((part) => Number(part));
    if (parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
      const high = (parts[0] << 8) | parts[1];
      const low = (parts[2] << 8) | parts[3];
      return toIpv4(high, low);
    }
  }

  return null;
}

function isPrivateIpv4(host: string): boolean {
  return PRIVATE_IPV4_PATTERNS.some((pattern) => pattern.test(host));
}

/**
 * 兼容已废弃的 IPv4-compatible IPv6 写法（`::7f00:1`、`::a9fe:a9fe`），
 * 避免 WHATWG 把 `::127.0.0.1` 归一化为 `::7f00:1` 后绕开私网表。
 * 仅用于私网判定；IPv4-mapped 仍走 ipv4MappedToIpv4。
 */
export function ipv4CompatibleToIpv4(host: string): string | null {
  const normalized = String(host ?? '').trim().toLowerCase();
  const match = /^(?:(?:0{1,4}:){6}|::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(normalized);
  if (!match) return null;
  const high = parseInt(match[1], 16);
  const low = parseInt(match[2], 16);
  return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
}

function splitList(value?: string): string[] {
  return String(value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function readPolicyFile(path: string): PolicyInput {
  const text = readFileSync(path, 'utf8');
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object') throw new Error('GATEWAY_POLICY_INVALID');
  return parsed as PolicyInput;
}

function normalizeEffect(value: unknown, fallback: Effect): Effect {
  return value === 'allow' || value === 'deny' ? value : fallback;
}

function normalizeList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean);
}

export function normalizePolicy(input: PolicyInput = {}): GatewayPolicy {
  return {
    egress: {
      default: normalizeEffect(input.egress?.default, 'deny'),
      allow: normalizeList(input.egress?.allow),
      deny: normalizeList(input.egress?.deny),
      allowPrivateNetwork: input.egress?.allowPrivateNetwork === true,
    },
    mcp: {
      default: normalizeEffect(input.mcp?.default, 'deny'),
      allow: normalizeList(input.mcp?.allow),
      deny: normalizeList(input.mcp?.deny),
    },
  };
}

export function loadGatewayPolicy(env: NodeJS.ProcessEnv = process.env): GatewayPolicy {
  let fileInput: PolicyInput = {};
  if (env.GATEWAY_POLICY_FILE) {
    try {
      fileInput = readPolicyFile(env.GATEWAY_POLICY_FILE);
    } catch (error) {
      throw new Error(`GATEWAY_POLICY_FILE_UNREADABLE:${(error as Error).message}`);
    }
  }
  return normalizePolicy({
    egress: {
      default: fileInput.egress?.default,
      allow: fileInput.egress?.allow?.length ? fileInput.egress.allow : splitList(env.GATEWAY_EGRESS_ALLOW),
      deny: fileInput.egress?.deny?.length ? fileInput.egress.deny : splitList(env.GATEWAY_EGRESS_DENY),
      allowPrivateNetwork: fileInput.egress?.allowPrivateNetwork ?? false,
    },
    mcp: {
      default: fileInput.mcp?.default,
      allow: fileInput.mcp?.allow?.length ? fileInput.mcp.allow : splitList(env.GATEWAY_MCP_ALLOW),
      deny: fileInput.mcp?.deny?.length ? fileInput.mcp.deny : splitList(env.GATEWAY_MCP_DENY),
    },
  });
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*');
  return new RegExp('^' + escaped + '$', 'i');
}

/** 主机名归一化；拒绝 URL userinfo、非 http(s) scheme、非法端口。 */
export function normalizeHost(raw: string): string | null {
  const input = String(raw ?? '').trim();
  if (!input) return null;
  let host = input;
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(input)) {
      const url = new URL(input);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      if (url.username || url.password) return null;
      host = url.hostname;
    } else if (input.includes('/') || input.includes('@')) {
      return null;
    }
  } catch {
    return null;
  }
  host = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host.includes('..')) return null;
  if (/^[0-9.]+$/.test(host) && !/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return null;
  return host;
}

export function isPrivateHost(host: string): boolean {
  const mappedIpv4 = ipv4MappedToIpv4(host);
  if (mappedIpv4) return isPrivateIpv4(mappedIpv4);
  const compatibleIpv4 = ipv4CompatibleToIpv4(host);
  if (compatibleIpv4) return isPrivateIpv4(compatibleIpv4);
  return PRIVATE_HOST_PATTERNS.some((pattern) => pattern.test(host));
}

function matchDomain(host: string, rules: string[]): string | null {
  for (const rule of rules) {
    const normalized = String(rule).trim().toLowerCase();
    if (!normalized) continue;
    if (normalized.startsWith('*.')) {
      const suffix = normalized.slice(2);
      if (suffix && host.endsWith('.' + suffix)) return rule;
    } else if (globToRegExp(normalized).test(host)) {
      return rule;
    }
  }
  return null;
}

export function evaluateEgress(policy: GatewayPolicy, rawHostOrUrl: string): EgressDecision {
  const host = normalizeHost(rawHostOrUrl);
  if (!host) {
    return { allowed: false, host: null, reason: 'EGRESS_HOST_INVALID', matchedRule: null };
  }
  if (!policy.egress.allowPrivateNetwork && isPrivateHost(host)) {
    return { allowed: false, host, reason: 'EGRESS_PRIVATE_NETWORK_DENIED', matchedRule: null };
  }
  const denied = matchDomain(host, policy.egress.deny);
  if (denied) {
    return { allowed: false, host, reason: 'EGRESS_DOMAIN_DENIED', matchedRule: denied };
  }
  const allowed = matchDomain(host, policy.egress.allow);
  if (allowed) {
    return { allowed: true, host, reason: 'EGRESS_DOMAIN_ALLOWED', matchedRule: allowed };
  }
  return {
    allowed: policy.egress.default === 'allow',
    host,
    reason: policy.egress.default === 'allow' ? 'EGRESS_DEFAULT_ALLOW' : 'EGRESS_DOMAIN_DENIED',
    matchedRule: null,
  };
}

/**
 * GW-02：DNS 解析后二次校验（防 DNS rebinding）。
 *
 * 先做域名/字面量策略判定；仅当策略允许且目标是域名时解析全部 A/AAAA：
 * - 任一条解析结果为私网/回环/链路本地/云元数据 → 拒绝（fail-closed，混合结果也拒绝）；
 * - 解析失败/无结果 → 拒绝；
 * - 返回 resolvedIps + pinnedIp，调用方必须连接 pinnedIp（Host/SNI 保留原域名），
 *   不能在 check 之后重新解析，否则仍存在 TOCTOU rebinding 窗口。
 */
export async function evaluateEgressWithDns(
  policy: GatewayPolicy,
  rawHostOrUrl: string,
  resolver: DnsLookupFn = defaultDnsLookup,
): Promise<EgressDnsDecision> {
  const base = evaluateEgress(policy, rawHostOrUrl);
  const deny = (reason: string, resolvedIps: string[] = [], blockedIp: string | null = null): EgressDnsDecision => ({
    ...base,
    allowed: false,
    reason,
    resolvedIps,
    pinnedIp: null,
    blockedIp,
  });
  if (!base.allowed || !base.host) {
    return { ...base, resolvedIps: [], pinnedIp: null, blockedIp: null };
  }
  if (isIP(base.host)) {
    return { ...base, resolvedIps: [base.host], pinnedIp: base.host, blockedIp: null };
  }

  let records: DnsLookupAddress[];
  try {
    records = await resolver(base.host);
  } catch {
    return deny('EGRESS_DNS_RESOLUTION_FAILED');
  }
  const resolvedIps = (Array.isArray(records) ? records : [])
    .map((record) => String(record?.address ?? '').trim())
    .filter(Boolean);
  if (!resolvedIps.length) return deny('EGRESS_DNS_RESOLUTION_FAILED');

  const blockedIp = resolvedIps.find((address) => isPrivateHost(address)) ?? null;
  if (blockedIp) return deny('EGRESS_DNS_PRIVATE_IP_DENIED', resolvedIps, blockedIp);

  return { ...base, resolvedIps, pinnedIp: resolvedIps[0], blockedIp: null };
}

function parseRuntimeToolName(runtimeToolName?: string): { server: string; tool: string } | null {
  if (!runtimeToolName) return null;
  const match = /^mcp__([A-Za-z0-9_.-]+)__(.+)$/.exec(runtimeToolName);
  return match ? { server: match[1], tool: match[2] } : null;
}

function matchMcp(pattern: string, server: string, tool: string): boolean {
  const value = `${server}:${tool}`;
  return globToRegExp(String(pattern).trim()).test(value);
}

export function evaluateMcpTool(
  policy: GatewayPolicy,
  input: { server?: string; tool?: string; runtimeToolName?: string },
): McpDecision {
  let server = input.server?.trim() || null;
  let tool = input.tool?.trim() || null;
  if ((!server || !tool) && input.runtimeToolName) {
    const parsed = parseRuntimeToolName(input.runtimeToolName);
    if (parsed) {
      server = server || parsed.server;
      tool = tool || parsed.tool;
    }
  }
  if (!server || !tool) {
    return { allowed: false, server, tool, reason: 'MCP_TOOL_INVALID', matchedRule: null };
  }
  const denied = policy.mcp.deny.find((rule) => matchMcp(rule, server!, tool!));
  if (denied) {
    return { allowed: false, server, tool, reason: 'MCP_TOOL_DENIED', matchedRule: denied };
  }
  const allowed = policy.mcp.allow.find((rule) => matchMcp(rule, server!, tool!));
  if (allowed) {
    return { allowed: true, server, tool, reason: 'MCP_TOOL_ALLOWED', matchedRule: allowed };
  }
  return {
    allowed: policy.mcp.default === 'allow',
    server,
    tool,
    reason: policy.mcp.default === 'allow' ? 'MCP_DEFAULT_ALLOW' : 'MCP_TOOL_DENIED',
    matchedRule: null,
  };
}
