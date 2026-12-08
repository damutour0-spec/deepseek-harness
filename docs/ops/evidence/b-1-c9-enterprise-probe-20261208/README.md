# B-1 企业 CA / mTLS 探针证据（C-9 工具与发布，2026-12-08）

> **一句话**：新增企业 CA 只读探针 `deploy/b-1-enterprise-ca-probe.mjs`，在 LAB test CA fixture 上完成 9 个场景（正向 200/TLSv1.3/authorized、错误 CA、无客户端证书、非 2xx、参数错误等），并发布到治理面静态目录 `/opt/eaagp/console/dist/tools/b1/`，HTTPS 复核 **200 / `text/javascript; charset=utf-8` / sha256 一致 / 与已安装文件逐字节相同**。
> **边界**：LAB 使用 test CA，**不是企业 CA**；**未连接生产 `/healthz`**（本机无企业 CA 与客户端证书）；生产只读连通性、企业 CA 链/CRL/OCSP、见证人签署均为 **`NOT RUN`**，C-9 不因本证据自动闭合。

## 1. 文件清单

| 文件 | 内容 |
|---|---|
| [`lab-probe-tests.txt`](lab-probe-tests.txt) | T1–T9 场景的完整探针输出与退出码（含 T9 Node 16.13.1 兼容性） |
| [`lab-server.log`](lab-server.log) | LAB mTLS 服务端逐请求日志（同步落盘）：`GET /healthz`、`clientCN`、`authHeader=ABSENT`、TLS alert |
| [`upload-verify-server.txt`](upload-verify-server.txt) | 服务器本机 HTTPS GET 复核：状态/Content-Type/大小/sha/`cmp` |
| [`upload-verify-local.txt`](upload-verify-local.txt) | 本机 Windows `curl.exe` 下载复核与字节比对 |
| [`tag-freeze.txt`](tag-freeze.txt) | C-7 tag 对象/peel/远端 `ls-remote` |
| [`c7-freeze-recompute.txt`](c7-freeze-recompute.txt) | C-7 archive sha/tree/SQL 复算 |
| [`gitattributes-check.txt`](gitattributes-check.txt) | `deploy/*.sql eol=lf` 的 `git check-attr` / `ls-files --eol` / 干净检出验证 |

## 2. LAB 场景（test CA fixture）

运行环境：Node **v24.19.0**（主）；兼容性另测 Node **v16.13.1**。
证书：`.runtime/b-1-lab-drill-20261209/certs`（`EAAGP B-1 LAB Test CA`，server SAN `127.0.0.1`/`localhost`）。

| # | 场景 | 期望 | 实测 |
|---|---|---|---|
| T1 | 环境变量三件套 + `--json` | 200 / PASS | **200 / TLSv1.3 / authorized=true / EXIT=0** |
| T2 | `--cert/--key/--ca` + `https://localhost` | 200 / PASS | **200 / TLSv1.3 / authorized=true / EXIT=0** |
| T3 | 错误 CA（`--ca server.crt`） | exit 2 | **`SELF_SIGNED_CERT_IN_CHAIN` / EXIT=2** |
| T4 | `--no-client-cert` | exit 2 | **`ERR_SSL_TLSV13_ALERT_CERTIFICATE_REQUIRED`（alert 116）/ EXIT=2** |
| T5 | 只给证书不给私钥 | exit 2 | **缺参报错 / EXIT=2** |
| T6 | `http://` URL | exit 2 | **拒绝非 https / EXIT=2** |
| T7 | 非 2xx（`/healthz2` → 404） | exit 2 | **`HTTP_404` / EXIT=2** |
| T8 | 未知参数 `--bogus` | exit 2 | **未知参数 / EXIT=2** |
| T9 | Node 16.13.1 兼容 | 200 / PASS | **200 / TLSv1.3 / EXIT=0** |

服务端侧证明（`lab-server.log`）：所有成功请求均为 `GET /healthz`、`clientCN=eaagp-b1-lab-client`、
`authHeader=ABSENT`（**无 token / 无 Authorization**）；无客户端证书时服务端记录
`ERR_SSL_PEER_DID_NOT_RETURN_A_CERTIFICATE`。

## 3. 发布与 HTTP 复核

| 项 | 值 |
|---|---|
| 服务器目录 | `/opt/eaagp/console/dist/tools/b1/`（`cocomao:cocomao 644`，Caddy 静态根 `console/dist`） |
| 探针 URL | <https://eaagp.lcetron.com:4433/tools/b1/b-1-enterprise-ca-probe.mjs> |
| README URL | <https://eaagp.lcetron.com:4433/tools/b1/b-1-enterprise-ca-probe.README.md> |
| 探针 sha256 | `2ff406f46ac762f5d3d5b018ba4c5bca2b04e04dd11f66051ffde1a6bd273098`（9,248 B） |
| README sha256 | `fb3257dcf45c45057c4d8202842a88c02548e56b1ca02613fca1ae7326e1275a`（5,362 B） |

| 来源 | 探针 | README |
|---|---|---|
| 服务器本机 `curl -k` | **200** / `text/javascript; charset=utf-8` / 9,248 B / sha 一致 / `BYTE_IDENTICAL=yes` | **200** / `text/markdown; charset=utf-8` / 5,362 B / sha 一致 / `BYTE_IDENTICAL=yes` |
| 本机 Windows `curl.exe -k` | **200** / 同类型 / 9,248 B / `BYTE_IDENTICAL=true` | **200** / 同类型 / 5,362 B / `BYTE_IDENTICAL=true` |

> `-k` 只用于**工具下载通道**（本机/服务器未导入治理面证书）；探针本体固定 `rejectUnauthorized: true`，不允许 `-k` 语义。

## 4. 复现

```powershell
# LAB（fixture 在 .runtime，不提交）
node .runtime/b1-ecprobe/server.mjs            # 需要先按 lab-drill 文档重建 fixture/服务端
node deploy/b-1-enterprise-ca-probe.mjs --url https://127.0.0.1:19443/healthz `
  --cert .runtime/b-1-lab-drill-20261209/certs/client.crt `
  --key  .runtime/b-1-lab-drill-20261209/certs/client.key `
  --ca   .runtime/b-1-lab-drill-20261209/certs/ca.crt
```

## 5. 未做 / 限制（必须保留）

- **未连生产 `/healthz`**：本机无企业 CA 链与节点客户端证书；不能用 test CA 的 200 代表生产通过。
- **未验证企业 CA 细节**：CRL/OCSP、代理 TLS 终止、生产主机名/SAN、证书轮换均 `NOT RUN`。
- **未在 `node.win.1` 执行**：该节点上的实际 PEM 路径、`node` 版本、代理设置需由 Ops 按 README 运行。
- **见证人未签**：C-9 要求 `Ops + 见证人`；本文件是代理执行证据，不代签。
- 发布仅新增 2 个静态文件，未删除/覆盖任何既有包；未改治理面容器、env、compose、DB。
