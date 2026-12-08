#!/usr/bin/env node
// B-1 企业 CA / mTLS 只读探针（read-only, no token, no writes）
//
// 用途（C-9）：在 node.win.1 上用 Node https 客户端做一次只读 GET，验证
//   ① 企业 CA 签发的服务端证书链 + 主机名校验可通过；
//   ② 客户端证书（mTLS）被服务端接受（表现在 HTTP 状态 / TLS alert）；
//   ③ 记录 TLS 协议、cipher、证书 subject、authorized 与失败错误码。
//
// 与 `deploy/b-1-mtls-probe.mjs` 的差异：本脚本**只**打 /healthz，默认 URL 固定，
// 不接受任意 path，不发送任何请求体/令牌/Cookie，不写文件；失败一律 exit 2。
//
// 凭据来源（优先级：命令行 > 环境变量）：
//   --cert <pem>  或 MTLS_CLIENT_CERT_FILE   客户端证书（PEM）
//   --key  <pem>  或 MTLS_CLIENT_KEY_FILE    客户端私钥（PEM，未加密）
//   --ca   <pem>  或 MTLS_CA_FILE            企业 CA 链（PEM；不给则用系统信任库）
// 也兼容契约中的短名 CLIENT_CERT_FILE / CLIENT_KEY_FILE / CA_FILE（仅当上面的名字未设）。
//
// 用法（Windows node.win.1，PowerShell）：
//   $env:MTLS_CLIENT_CERT_FILE = 'C:\eaagp\secrets\node-client.crt'
//   $env:MTLS_CLIENT_KEY_FILE  = 'C:\eaagp\secrets\node-client.key'
//   $env:MTLS_CA_FILE          = 'C:\eaagp\secrets\enterprise-ca.crt'
//   node b-1-enterprise-ca-probe.mjs
//   或
//   node b-1-enterprise-ca-probe.mjs --cert ... --key ... --ca ...
//
// 选项：
//   --url <url>          覆盖默认 https://eaagp.lcetron.com:4433/healthz（必须 https）
//   --timeout <ms>       默认 10000
//   --servername <name>  SNI 覆盖（仅当 URL 用 IP 时才需要）
//   --json               额外输出一行 PROBE_JSON={...}（便于机器解析）
//   --no-client-cert     诊断用：不带客户端证书，只验证 TLS/HTTP 可达性（会显式标注）
//   --help
//
// 退出码：0 = HTTP 2xx 收到（mTLS 路径下即服务端接受了客户端证书）；
//         2 = 任何失败（TLS/网络/证书/主机名/非 2xx/参数或 PEM 读取错误）。
//
// 安全约束：绝不设置 rejectUnauthorized:false，绝不打印 PEM 内容或私钥，
//           不读取任何 token/密码环境变量，不发送 Authorization/Cookie。
import { readFileSync, statSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { URL } from 'node:url';

const DEFAULT_URL = 'https://eaagp.lcetron.com:4433/healthz';
const EXIT_OK = 0;
const EXIT_FAIL = 2;

const usage = `B-1 企业 CA 只读探针（GET /healthz）

用法: node b-1-enterprise-ca-probe.mjs [--cert <pem>] [--key <pem>] [--ca <pem>]
        [--url <https-url>] [--timeout <ms>] [--servername <name>] [--json] [--no-client-cert] [--help]

证书也可由环境变量提供: MTLS_CLIENT_CERT_FILE / MTLS_CLIENT_KEY_FILE / MTLS_CA_FILE
成功 exit 0；任何失败 exit 2。`;

const argv = process.argv.slice(2);
const has = (name) => argv.includes(`--${name}`);
const valueOf = (name) => {
  const i = argv.findIndex((v) => v === `--${name}` || v.startsWith(`--${name}=`));
  if (i < 0) return undefined;
  const hit = argv[i];
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : argv[i + 1];
};

if (has('help') || has('h')) {
  console.log(usage);
  process.exit(EXIT_OK);
}

// 未知参数直接拒绝，避免把拼写错误当成默认行为（例如漏掉 --ca 却不自知）。
const known = new Set(['cert', 'key', 'ca', 'url', 'timeout', 'servername', 'json', 'no-client-cert', 'help', 'h']);
for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i];
  if (!a.startsWith('--')) continue;
  const name = a.slice(2).split('=')[0];
  if (!known.has(name)) {
    console.error(`ERROR: 未知参数 --${name}`);
    console.error(usage);
    process.exit(EXIT_FAIL);
  }
  // 支持 "--cert value" 与 "--cert=value" 两种写法。
  if (!a.includes('=') && name !== 'json' && i + 1 < argv.length && !argv[i + 1].startsWith('--')) i += 1;
}

const num = (raw, fallback) => {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};

const pick = (...names) => names.map((n) => process.env[n]).find((v) => v && v.trim()) ?? undefined;

const urlText = valueOf('url') ?? DEFAULT_URL;
const timeout = num(valueOf('timeout'), 10000);
const servername = valueOf('servername');
const json = has('json');
const noClientCert = has('no-client-cert');

const explicitCert = valueOf('cert') ?? pick('MTLS_CLIENT_CERT_FILE', 'CLIENT_CERT_FILE');
const explicitKey = valueOf('key') ?? pick('MTLS_CLIENT_KEY_FILE', 'CLIENT_KEY_FILE');
const certFile = noClientCert ? undefined : explicitCert;
const keyFile = noClientCert ? undefined : explicitKey;
// CA 与客户端证书彼此独立：--no-client-cert 只放弃客户端证书，仍按 --ca / MTLS_CA_FILE 校验服务端。
const caFile = valueOf('ca') ?? pick('MTLS_CA_FILE', 'CA_FILE');

// ---- 静态校验（不做任何网络调用即可失败）----
let target;
try {
  target = new URL(urlText);
} catch {
  console.error(`ERROR: --url 不是合法 URL: ${urlText}`);
  process.exit(EXIT_FAIL);
}
if (target.protocol !== 'https:') {
  console.error(`ERROR: 探针只允许 https://（收到 ${target.protocol}）`);
  process.exit(EXIT_FAIL);
}
if (!noClientCert && (!certFile || !keyFile)) {
  console.error('ERROR: 缺少客户端证书/私钥。请提供 --cert/--key，或设置 MTLS_CLIENT_CERT_FILE / MTLS_CLIENT_KEY_FILE。');
  console.error('       （仅做 TLS 可达性诊断时可用 --no-client-cert）');
  process.exit(EXIT_FAIL);
}
if (noClientCert && (explicitCert || explicitKey)) {
  console.error('WARN: --no-client-cert 已指定，忽略提供的客户端证书/私钥（仅做 TLS/HTTP 可达性诊断）。');
}

const readPem = (label, file) => {
  if (!file) return undefined;
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size === 0) throw new Error('不是非空文件');
    return readFileSync(file);
  } catch (error) {
    console.error(`ERROR: 无法读取${label} ${file}: ${error.message}`);
    process.exit(EXIT_FAIL);
  }
};

const cert = readPem('客户端证书', certFile);
const key = readPem('客户端私钥', keyFile);
const ca = readPem('企业 CA', caFile);

const started = Date.now();
const emit = (fields) => {
  for (const [k, v] of Object.entries(fields)) console.log(`${k}=${v === undefined ? '' : v}`);
  if (json) console.log(`PROBE_JSON=${JSON.stringify({ ...fields, ts: new Date().toISOString() })}`);
};

const req = httpsRequest(target, {
  method: 'GET', // 只读，且不允许被参数改成写方法
  cert,
  key,
  ca,
  minVersion: 'TLSv1.2',
  rejectUnauthorized: true, // 固定为真：探针必须证明真实校验通过
  ...(servername ? { servername } : {}),
  timeout,
  headers: {
    accept: 'application/json',
    'user-agent': 'eaagp-b1-enterprise-ca-probe/1.0 (read-only)',
    // 不放 Authorization / Cookie / 自定义 token。
  },
}, (res) => {
  // socket 在 'end' 后可能已 detach，这里立即取 TLS 事实。
  const socket = res.socket;
  const peer = socket?.getPeerCertificate?.() ?? {};
  const tlsFacts = {
    PROBE_TLS_PROTOCOL: socket?.getProtocol?.() ?? 'unknown',
    PROBE_TLS_CIPHER: socket?.getCipher?.()?.name ?? 'unknown',
    PROBE_PEER_SUBJECT: peer.subject?.CN ?? '<none>',
    PROBE_PEER_ISSUER: peer.issuer?.CN ?? '<none>',
    PROBE_PEER_VALID_TO: peer.valid_to ?? '<none>',
    PROBE_CLIENT_CERT_AUTHORIZED: socket?.authorized === true,
    PROBE_CLIENT_CERT_SENT: Boolean(cert),
  };

  const chunks = [];
  let total = 0;
  res.on('data', (chunk) => {
    total += chunk.length;
    if (total <= 8192) chunks.push(chunk); // /healthz 很小；防御性截断，避免大响应占内存
  });
  res.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8').replace(/\s+/g, ' ').slice(0, 1000);
    const ok = res.statusCode >= 200 && res.statusCode < 300;
    const fields = {
      PROBE_URL: target.href,
      PROBE_METHOD: 'GET',
      PROBE_HTTP_STATUS: res.statusCode,
      ...tlsFacts,
      PROBE_HTTP_CONTENT_TYPE: res.headers['content-type'] ?? '<none>',
      PROBE_ELAPSED_MS: Date.now() - started,
      PROBE_ERROR_CODE: ok ? 'NONE' : `HTTP_${res.statusCode}`,
      PROBE_RESULT: ok ? 'PASS' : 'FAIL',
      PROBE_BODY: body,
    };
    emit(fields);
    if (!ok) {
      console.error(`PROBE_FAILED: HTTP ${res.statusCode}（期望 2xx；mTLS 拒绝通常表现为 401/403 或 TLS alert）`);
      process.exit(EXIT_FAIL);
    }
  });
});

req.on('timeout', () => {
  req.destroy(Object.assign(new Error(`timeout after ${timeout}ms`), { code: 'ETIMEDOUT' }));
});

req.on('error', (error) => {
  const code = error.code ?? 'UNKNOWN';
  emit({
    PROBE_URL: target.href,
    PROBE_METHOD: 'GET',
    PROBE_HTTP_STATUS: 'none',
    PROBE_TLS_PROTOCOL: 'none',
    PROBE_TLS_CIPHER: 'none',
    PROBE_PEER_SUBJECT: '<none>',
    PROBE_CLIENT_CERT_AUTHORIZED: 'false',
    PROBE_CLIENT_CERT_SENT: Boolean(cert),
    PROBE_ELAPSED_MS: Date.now() - started,
    PROBE_ERROR_CODE: code,
    PROBE_RESULT: 'FAIL',
    PROBE_ERROR_MESSAGE: String(error.message).replace(/\s+/g, ' ').slice(0, 300),
  });
  process.exit(EXIT_FAIL);
});

req.end();
