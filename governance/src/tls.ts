import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

export function tlsServerOptions(env: Record<string, string | undefined> = process.env): Record<string, unknown> | undefined {
  if (!env.TLS_CERT_FILE && !env.TLS_KEY_FILE) return undefined;
  if (!env.TLS_CERT_FILE || !env.TLS_KEY_FILE) throw new Error('TLS_CERT_FILE and TLS_KEY_FILE must be configured together');
  const required = env.MTLS_REQUIRE_CLIENT_CERT === 'true';
  if (required && !env.MTLS_CA_FILE) throw new Error('MTLS_CA_FILE is required when client certificates are enforced');
  return {
    key: readFileSync(env.TLS_KEY_FILE),
    cert: readFileSync(env.TLS_CERT_FILE),
    // 浏览器 SSO 不持客户端证书；节点身份由路由鉴权强制，不能只依赖 TLS 层可选证书。
    ...(env.MTLS_CA_FILE ? { ca: readFileSync(env.MTLS_CA_FILE), requestCert: true, rejectUnauthorized: false } : {}),
  };
}

export function peerCertificateFingerprint(socket: unknown): string | null {
  const candidate = socket as { authorized?: boolean; getPeerCertificate?: () => { fingerprint256?: string; raw?: Buffer } };
  if (candidate.authorized === false) return null;
  const certificate = candidate.getPeerCertificate?.();
  if (!certificate?.raw) return null;
  return certificate.fingerprint256 ?? createHash('sha256').update(certificate.raw).digest('hex').toUpperCase().match(/.{2}/g)?.join(':') ?? null;
}

/**
 * 反向代理（Caddy）终止 mTLS 后，客户端证书不再出现在 governance 的 socket 上；
 * 由 Caddy 以 `X-Client-Cert-Fingerprint` 转发 SHA-256 指纹，这里归一化为 `XX:XX:..` 大写格式。
 * 仅在受信代理场景使用：生产必须保证该头只能由代理注入（Caddy 覆盖外部同名头）。
 */
export function proxyClientCertificateFingerprint(headers: Record<string, string | string[] | undefined>): string | null {
  const raw = headers['x-client-cert-fingerprint'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  const hex = value.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
  if (hex.length !== 64) return null;
  // Caddy 在无客户端证书时把 {..client.fingerprint} 解析为「空字符串的 SHA-256」，不是真实指纹。
  if (hex === 'E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855') return null;
  return hex.match(/.{2}/g)?.join(':') ?? null;
}

/** 优先取真实 socket 证书（直连 TLS），其次取受信代理转发的指纹（Caddy mTLS 终止）。 */
export function clientCertificateFingerprint(req: { raw?: { socket?: unknown }; headers?: Record<string, string | string[] | undefined> }): string | null {
  return peerCertificateFingerprint(req.raw?.socket) ?? proxyClientCertificateFingerprint(req.headers ?? {});
}
