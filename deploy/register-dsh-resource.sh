#!/bin/bash
# 注册 node.win.1 的 DSHResource（Ed25519 挑战签名），输出 resourceId
# 走 compose 内 caddy:4433（SNI=eaagp.lcetron.com，CA 校验，跳过主机名）
set -u
BASE=https://caddy:4433
TOKEN="${EAAGP_ENROLL_TOKEN:?set EAAGP_ENROLL_TOKEN}"
CERT_B64=$(base64 -w0 /opt/eaagp/secrets/mtls/node.win.1.pem)
KEY_B64=$(base64 -w0 /opt/eaagp/secrets/mtls/node.win.1.key)
CA_B64=$(base64 -w0 /opt/eaagp/secrets/mtls/server-ca.pem)

docker exec -e BASE="$BASE" -e TOKEN="$TOKEN" -e CERT_B64="$CERT_B64" -e KEY_B64="$KEY_B64" -e CA_B64="$CA_B64" \
  deploy-governance-1 node -e '
const { generateKeyPairSync, sign } = require("crypto");
const https = require("https");
const BASE = process.env.BASE, TOKEN = process.env.TOKEN;
const agent = new https.Agent({
  cert: Buffer.from(process.env.CERT_B64, "base64"),
  key: Buffer.from(process.env.KEY_B64, "base64"),
  ca: Buffer.from(process.env.CA_B64, "base64"),
  servername: "eaagp.lcetron.com",
  checkServerIdentity: () => undefined,
});
function req(path, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(BASE + path);
    const data = body ? JSON.stringify(body) : null;
    const r = https.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", "host": "eaagp.lcetron.com", "x-enrollment-token": TOKEN, ...(data ? { "content-length": Buffer.byteLength(data) } : {}) },
      agent, servername: "eaagp.lcetron.com", checkServerIdentity: () => undefined }, (res) => {
      let d = ""; res.on("data", (c) => d += c); res.on("end", () => resolve({ status: res.statusCode, body: d }));
    });
    r.on("error", reject);
    if (data) r.write(data);
    r.end();
  });
}
(async () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const pem = publicKey.export({ format: "pem", type: "spki" }).toString();
  const body = { nodeId: "node.win.1", runtimeInstanceId: "dsh.win.1", nodePublicKey: pem };
  const ch = await req("/api/v1/market/dsh/resources/register/challenge", body);
  console.log("challenge:", ch.status, ch.body.slice(0, 300));
  if (ch.status !== 200) process.exit(1);
  const c = JSON.parse(ch.body);
  const payload = c.signatureInput ?? `EAAGP/RESOURCE-ATTEST/v1\ntenant-a/node.win.1/${c.challengeId}`;
  const sig = sign(null, Buffer.from(payload), privateKey).toString("base64url");
  const reg = await req("/api/v1/market/dsh/resources/register", {
    ...body, challengeId: c.challengeId, signature: sig,
    displayName: "Windows DSH 节点", runtime: { type: "dsh", version: "0.2.2-rc.1", dshVersion: "0.2.2-rc.1" },
    capacity: { slots: 2, maxConcurrentRuns: 2 }, complianceClaims: [],
  });
  console.log("register:", reg.status, reg.body.slice(0, 600));
})();
' 2>&1
