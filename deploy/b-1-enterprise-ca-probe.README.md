# B-1 企业 CA / mTLS 只读探针

**文件**：`b-1-enterprise-ca-probe.mjs`（Node.js 单文件，无第三方依赖）
**下载 URL**：<https://eaagp.lcetron.com:4433/tools/b1/b-1-enterprise-ca-probe.mjs>
**SHA256**：`2ff406f46ac762f5d3d5b018ba4c5bca2b04e04dd11f66051ffde1a6bd273098`（9,248 B）
**运行环境**：Node.js ≥ 16（已在 Node v24.19.0 与 v16.13.1 实测）；Windows / Linux 均可。

## 它做什么

对 `https://eaagp.lcetron.com:4433/healthz` 做一次 **GET**：

1. 用企业 CA 校验服务端证书链与主机名（`rejectUnauthorized` 固定为 `true`，**不可关闭**）；
2. 出示客户端证书（mTLS），由服务端决定是否接受（表现为 HTTP 2xx 或 TLS alert / 401 / 403）；
3. 打印 HTTP 状态、TLS 协议、客户端证书 `authorized`、错误码，失败 `exit 2`。

**只读**：只发 `GET /healthz`，无请求体、无 Authorization / Cookie / token、不写任何文件、不改任何配置。

## 在 node.win.1 运行

```powershell
# 1) 下载到本机工具目录（下载通道可用 -k；随后用 sha256 校验完整性）
$tools = 'C:\eaagp\tools'
New-Item -ItemType Directory -Force -Path $tools | Out-Null
curl.exe -kL --fail -o "$tools\b-1-enterprise-ca-probe.mjs" `
  https://eaagp.lcetron.com:4433/tools/b1/b-1-enterprise-ca-probe.mjs
(Get-FileHash "$tools\b-1-enterprise-ca-probe.mjs" -Algorithm SHA256).Hash
#   期望 2FF406F46AC762F5D3D5B018BA4C5BCA2B04E04DD11F66051FFDE1A6BD273098

# 2) 用环境变量指定 PEM（推荐；证书/私钥只在节点本机）
$env:MTLS_CLIENT_CERT_FILE = 'C:\eaagp\secrets\node-client.crt'
$env:MTLS_CLIENT_KEY_FILE  = 'C:\eaagp\secrets\node-client.key'
$env:MTLS_CA_FILE          = 'C:\eaagp\secrets\enterprise-ca.crt'
node "$tools\b-1-enterprise-ca-probe.mjs"

# 3) 或直接用参数（覆盖环境变量）
node "$tools\b-1-enterprise-ca-probe.mjs" `
  --cert 'C:\eaagp\secrets\node-client.crt' `
  --key  'C:\eaagp\secrets\node-client.key' `
  --ca   'C:\eaagp\secrets\enterprise-ca.crt'
```

可选参数：`--url <https-url>`（默认生产 `/healthz`）、`--timeout <ms>`（默认 10000）、
`--servername <name>`（URL 用 IP 时的 SNI）、`--json`（追加一行 `PROBE_JSON=`）、
`--no-client-cert`（**仅诊断**：不带客户端证书，只测 TLS/HTTP 可达性，输出会标 `PROBE_CLIENT_CERT_SENT=false`）。

## 输出字段

| 字段 | 含义 |
|---|---|
| `PROBE_URL` / `PROBE_METHOD` | 实际目标与固定方法 `GET` |
| `PROBE_HTTP_STATUS` | HTTP 状态码；连接失败为 `none` |
| `PROBE_TLS_PROTOCOL` | 协商出的 TLS 版本（期望 `TLSv1.3`） |
| `PROBE_TLS_CIPHER` | 协商套件 |
| `PROBE_PEER_SUBJECT` / `PROBE_PEER_ISSUER` | 服务端证书 CN / 签发者 CN |
| `PROBE_CLIENT_CERT_AUTHORIZED` | 本端对服务端证书的校验结果（`socket.authorized`）；**不是**服务端是否接受客户端证书 |
| `PROBE_CLIENT_CERT_SENT` | 是否出示了客户端证书（mTLS 是否真的发生） |
| `PROBE_ERROR_CODE` | 成功为 `NONE`；失败为 Node 错误码或 `HTTP_<status>` |
| `PROBE_RESULT` | `PASS` / `FAIL` |
| `PROBE_BODY` | 响应体（截断 1000 字符） |

> 服务端「接受客户端证书」的判据是 **HTTP 2xx**：mTLS 被拒通常返回 401/403，或在握手阶段
> 直接 TLS alert（例如 `ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED`，对应 alert 116）。

## 退出码

| 退出码 | 含义 |
|---:|---|
| `0` | 收到 HTTP 2xx（mTLS 路径下即服务端接受了客户端证书） |
| `2` | 任何失败：TLS/证书/主机名/超时/连接被拒/非 2xx/参数或 PEM 读取错误 |

## 常见错误码

| `PROBE_ERROR_CODE` | 含义 / 处置 |
|---|---|
| `SELF_SIGNED_CERT_IN_CHAIN` | 企业 CA 链未提供或不完整 → 补 `--ca` / `MTLS_CA_FILE` |
| `UNABLE_TO_VERIFY_LEAF_SIGNATURE` | 同上，中间 CA 缺失 |
| `ERR_TLS_CERT_ALTNAME_INVALID` | 证书 SAN 不含目标主机名 → 换证书或 `--servername` |
| `ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED` | 服务端要求客户端证书（未出示/不受信）→ 检查客户端证书链 |
| `ECONNREFUSED` / `ETIMEDOUT` | 网络/端口/ACL 问题 |
| `HTTP_401` / `HTTP_403` | 客户端证书未被接受或该主体无权限 |
| `HTTP_404` / `HTTP_5xx` | 端点/服务异常 |

## 安全边界

- 不发送任何凭据（无 token、无 Cookie、无 Authorization）；服务端侧可验证请求仅含 `accept` 与 UA。
- 只允许 `https://`；拒绝 `rejectUnauthorized:false` 的用法（脚本内固定为 `true`）。
- 不打印 PEM 内容、私钥或任何 secret；不落盘、不写日志文件。
- 只请求 `/healthz`，不接受任意 path 的写入型探测。

## 已验证 / 未验证（务必如实引用）

- **已验证（LAB fixture，2026-12-08）**：测试 CA mTLS 服务端 → `HTTP 200 / TLSv1.3 / authorized=true / authorized client cert`；
  错误 CA → `exit 2 / SELF_SIGNED_CERT_IN_CHAIN`；不带客户端证书 → `exit 2 / ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED`（alert 116）；
  非 2xx → `exit 2 / HTTP_404`；服务端日志确认 `method=GET`、`authHeader=ABSENT`。
- **未验证（生产）**：企业 CA 链 / CRL/OCSP / 代理终止 / 生产主机名 SAN / 生产目标只读连通性均为 **`NOT RUN`**。
  本文件与 LAB 结果不能替代 C-9 的生产侧证据，也不能替代具名见证人签署。
