import http from 'node:http';
import https from 'node:https';
import { readFileSync } from 'node:fs';

export const nodeMtlsOptions = (env = process.env) => {
  const certFile = env.MTLS_CLIENT_CERT_FILE;
  const keyFile = env.MTLS_CLIENT_KEY_FILE;
  if (Boolean(certFile) !== Boolean(keyFile)) throw new Error('MTLS_CLIENT_CERT_FILE and MTLS_CLIENT_KEY_FILE must be configured together');
  return certFile ? {
    cert: readFileSync(certFile),
    key: readFileSync(keyFile),
    ca: env.MTLS_CA_FILE ? readFileSync(env.MTLS_CA_FILE) : undefined,
  } : {};
};

export const assertNodeProductionConfig = (env = process.env) => {
  if (env.DEPLOYMENT_ENV !== 'production') return;
  if (!env.CONTROL_PLANE?.startsWith('https://')) throw new Error('production CONTROL_PLANE must use HTTPS');
  if (!env.MTLS_CLIENT_CERT_FILE || !env.MTLS_CLIENT_KEY_FILE || !env.MTLS_CA_FILE) {
    throw new Error('production nodes require MTLS_CLIENT_CERT_FILE, MTLS_CLIENT_KEY_FILE and MTLS_CA_FILE');
  }
  if (env.REQUIRE_RELEASE_SIGNATURE === 'false') throw new Error('production nodes cannot disable release signature verification');
};

/** Node HTTP transport is shared by the agent and resident supervisor so neither bypasses mTLS. */
export function transportRequest(url, opts = {}, mtlsOptions = nodeMtlsOptions()) {
  const u = new URL(url);
  const mod = u.protocol === 'https:' ? https : http;
  const { method = 'GET', headers = {}, body, signal, timeoutMs = 10000 } = opts;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const abortErr = new Error(typeof signal.reason === 'string' ? signal.reason : 'request aborted');
      abortErr.name = 'AbortError';
      abortErr.code = typeof signal.reason === 'string' ? signal.reason : 'ABORT_ERR';
      reject(abortErr);
      return;
    }
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      fn(value);
    };
    const req = mod.request(u, { method, headers, ...mtlsOptions }, (res) => {
      // 按 Buffer 收流：ARTIFACT 内容下载必须保留原始字节（默认字符串拼接会破坏非 UTF-8）。
      const chunks = [];
      res.on('data', (chunk) => { chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); });
      res.on('error', (err) => finish(reject, err));
      res.on('end', () => {
        const bytes = Buffer.concat(chunks);
        finish(resolve, {
          ok: res.statusCode >= 200 && res.statusCode < 300,
          status: res.statusCode,
          headers: res.headers,
          bytes: async () => bytes,
          text: async () => bytes.toString('utf8'),
          json: async () => JSON.parse(bytes.toString('utf8') || 'null'),
        });
      });
    });
    const onAbort = signal ? () => {
      const abortErr = new Error(typeof signal.reason === 'string' ? signal.reason : 'request aborted');
      abortErr.name = 'AbortError';
      abortErr.code = typeof signal.reason === 'string' ? signal.reason : 'ABORT_ERR';
      req.destroy(abortErr);
      finish(reject, abortErr);
    } : null;
    if (signal && onAbort) signal.addEventListener('abort', onAbort, { once: true });
    const effectiveTimeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : 10000;
    req.setTimeout(effectiveTimeout, () => {
      const timeoutErr = new Error('control plane request timeout');
      timeoutErr.code = 'ETIMEDOUT';
      req.destroy(timeoutErr);
    });
    req.on('error', (err) => finish(reject, err));
    if (body) req.write(body);
    req.end();
  });
}
