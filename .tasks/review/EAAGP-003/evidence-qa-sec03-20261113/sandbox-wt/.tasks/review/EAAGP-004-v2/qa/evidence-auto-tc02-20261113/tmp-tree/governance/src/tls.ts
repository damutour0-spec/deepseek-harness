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
