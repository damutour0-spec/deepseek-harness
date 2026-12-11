#!/usr/bin/env node
// B-1 mTLS probe (fallback when Windows curl/Schannel cannot use a separate PEM key).
//
// Why: the packaged `curl.exe` on Windows is built with Schannel; unlike OpenSSL curl it
// may reject `--cert client.crt --key client.key` (separate PEM files). This script uses
// Node's https client with `{ cert, key, ca }`, which supports separate PEM files and
// performs full chain + hostname verification.
//
// Usage (LAB or production read-only probe):
//   node deploy/b-1-mtls-probe.mjs \
//     --url https://governance.example.com/api/v1/nodes/node.win.1/sessions?status=MANIFEST_READY \
//     --cert C:\eaagp\secrets\node-client.crt \
//     --key  C:\eaagp\secrets\node-client.key \
//     --ca   C:\eaagp\secrets\enterprise-ca.crt \
//     [--method GET] [--timeout 10000] [--servername governance.example.com] [--fail]
//
// Exit codes: 0 = HTTP response received (default) / 1 = HTTP >=400 with --fail /
//             2 = TLS or network failure / 64 = bad usage.
// Never pass `rejectUnauthorized: false`; this probe is meant to prove the real handshake.
import { readFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';

const usage = `Usage: node deploy/b-1-mtls-probe.mjs --url <https-url> --cert <pem> --key <pem> --ca <pem> [--method GET] [--timeout 10000] [--servername host] [--fail]`;

const argv = process.argv.slice(2);
const valueOf = (name) => {
  const hit = argv.find((v) => v === `--${name}` || v.startsWith(`--${name}=`));
  if (!hit) return undefined;
  if (hit.includes('=')) return hit.slice(hit.indexOf('=') + 1);
  return argv[argv.indexOf(hit) + 1];
};
const has = (name) => argv.includes(`--${name}`);

if (has('help') || has('h')) {
  console.log(usage);
  process.exit(0);
}

const url = valueOf('url');
const certFile = valueOf('cert');
const keyFile = valueOf('key');
const caFile = valueOf('ca');
const method = valueOf('method') ?? 'GET';
const timeout = Number(valueOf('timeout') ?? 10000);
const servername = valueOf('servername');
const failOnHttpError = has('fail');

if (!url || !certFile || !keyFile || !caFile) {
  console.error(usage);
  process.exit(64);
}
if (!/^https:\/\//i.test(url)) {
  console.error('ERROR: --url must be https:// (this probe does not do plaintext HTTP)');
  process.exit(64);
}

let cert;
let key;
let ca;
try {
  cert = readFileSync(certFile);
  key = readFileSync(keyFile);
  ca = readFileSync(caFile);
} catch (error) {
  console.error(`ERROR: cannot read PEM input: ${error.message}`);
  process.exit(64);
}

const started = Date.now();
const req = httpsRequest(url, {
  method,
  cert,
  key,
  ca,
  minVersion: 'TLSv1.2',
  rejectUnauthorized: true,
  ...(servername ? { servername } : {}),
  timeout,
  headers: { accept: 'application/json' },
}, (res) => {
  // Capture TLS facts while the socket is still attached; it can be null by 'end'.
  const socket = res.socket;
  const peer = socket?.getPeerCertificate?.();
  const tls = {
    protocol: socket?.getProtocol?.() ?? 'unknown',
    cipher: socket?.getCipher?.()?.name ?? 'unknown',
    peerCN: peer?.subject?.CN ?? '<none>',
    authorized: socket?.authorized === true,
  };
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => {
    const body = Buffer.concat(chunks).toString('utf8');
    console.log(`PROBE_HTTP_STATUS=${res.statusCode}`);
    console.log(`PROBE_TLS_PROTOCOL=${tls.protocol}`);
    console.log(`PROBE_TLS_CIPHER=${tls.cipher}`);
    console.log(`PROBE_PEER_SUBJECT=${tls.peerCN}`);
    console.log(`PROBE_CLIENT_CERT_AUTHORIZED=${tls.authorized}`);
    console.log(`PROBE_ELAPSED_MS=${Date.now() - started}`);
    console.log(`PROBE_BODY=${body.replace(/\s+/g, ' ').slice(0, 2000)}`);
    if (failOnHttpError && res.statusCode >= 400) process.exitCode = 1;
  });
});

req.on('timeout', () => {
  req.destroy(new Error(`timeout after ${timeout}ms`));
});
req.on('error', (error) => {
  console.error(`PROBE_ERROR=${error.code ?? 'UNKNOWN'} ${error.message}`);
  process.exitCode = 2;
});
req.end();
