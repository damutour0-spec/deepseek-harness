# 证据包：`CERT-ROT-20261212-01` 收窗只读取证

- 采集时间：**2026-12-12T07:21:02Z–07:21:17Z**（15:21:02–15:21:17 CST）
- 采集位置：治理面主机 `cocomao@10.0.6.185`（`~/.ssh/eaagp_deploy`）
- 采集方式：`psql SELECT`、`docker logs/ps/exec`、`openssl x509/verify`、`curl /healthz`、`sha256sum`
- **边界**：全部只读；未写 DB、未改 env/compose/policy、未重启/部署容器、未读取任何私钥内容
- **敏感材料**：无。仅含公钥证书、DB 元数据、HTTP 状态码与审计摘要；旧私钥/token/`resident.env` 全文/Authorization 头均不在本包
- 对应报告：[`../../node-cert-rotation-evidence-20261212.md`](../../node-cert-rotation-evidence-20261212.md)
- 归档（服务器）：`/opt/eaagp/evidence/CERT-ROT-20261212-01/`（`700 root:root`，文件 `600 root:root`，含 `SHA256SUMS`）

## 文件清单

| 文件 | 内容 | 关键读数 |
|---|---|---|
| [`01-governance-node-runtime.txt`](01-governance-node-runtime.txt) | `node` / `runtime_instance` / `flt_dsh_resource` 行 | `revocation_epoch=2`；`certificate_fingerprint=E0:57:…:54:CA`；`status=registered`/`enrolled`；`runtime_instance=dsh 0.2.2-rc.1 / ready`；心跳 age 2.9s / 3.2s；`flt registration=REGISTERED / attestation=VALID / attested_at=07:05:17.731Z` |
| [`02-cert-new.txt`](02-cert-new.txt) | 新证书公钥侧全量 | serial `44D07972E67AB28A2ED020F287A63656F28B7066`；fp `E0:57:…:54:CA`；`CN=node.win.1, O=EAAGP-Node`；`notBefore=2026-12-12 06:44:06Z`；`notAfter=2027-12-12`；SAN `DNS:node.win.1, IP:0.0.0.0`；`openssl verify`=OK；PEM sha256 `eb404d22…aba44b`；`eaagp-ca.srl=…7066` |
| [`03-cert-old-retired.txt`](03-cert-old-retired.txt) | 旧证书（治理面保留件） | serial `…7064`；fp `C3:2B:…:CE:6A`；`notBefore=2026-11-19`；标记 `RETIRED / runtime-revoked; CA-CRL NOT AVAILABLE` |
| [`04-health-and-http-status.txt`](04-health-and-http-status.txt) | health、容器、状态码直方图、5xx/401/403 计数 | `healthz=200`；governance/caddy/postgres 均 Up；15m 5xx=0；90m 5xx=0；90m `200×2933 / 403×44 / 401×3 / 405×2 / 202×2` |
| [`05-http-probes-401-403.txt`](05-http-probes-401-403.txt) | 401/403 请求原文（reqId、URL、状态、epoch ms） | 旧证书 401（`f7d4ecdc…`，07:14:28.834Z）；V6 403（`148d0088…`，07:05:35.840Z）；V7 403（`5b1338c9…`，07:05:35.980Z）；D-8 期间节点 403 27 次 |
| [`06-runtime-identity-audit.txt`](06-runtime-identity-audit.txt) | RIT 签发审计、心跳计数与最大间隔 | 4×`RUNTIME_IDENTITY_ISSUED`；**无 `runtime.identity.revoke`**；90m 心跳 260 次；>120s 断档 2 处（71850.81s 窗口前、709.372s 注册停 resident） |

## 复核命令

```bash
cd docs/ops/evidence/cert-rot-20261212
sha256sum -c SHA256SUMS.txt          # 仓库内校验（覆盖 6 个原始取证文件）
# 服务器侧
ssh cocomao@10.0.6.185 'cd /opt/eaagp/evidence/CERT-ROT-20261212-01 && sha256sum -c SHA256SUMS'
```

## 未覆盖

- 节点本机证据（`C:\eaagp\evidence\CERT-ROT-20261212-01\`、`C:\eaagp\cert-rotation-20261212\`）本会话不可读 → 节点侧 ACL、`register.txt`、`apply-probe.txt`、**旧证书基线 `200` 原文（D-13）** 均**未独立复核**。
- 旧私钥加密隔离方式/密文哈希/口令分离保管记录**未提供**；旧 key 未销毁。
- CA 级吊销/CRL/OCSP：`CRL NOT AVAILABLE`（平台 CA 无 ca database），未做也不宣称已做。
- 24h 稳定性：`NOT RUN`（截至 2026-12-12 15:22 CST）。
