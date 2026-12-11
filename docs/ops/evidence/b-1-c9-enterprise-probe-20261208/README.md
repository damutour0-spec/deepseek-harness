# B-1 企业 CA / mTLS 探针证据（C-9 工具与发布，2026-12-08）

> **一句话**：新增企业 CA 只读探针 `deploy/b-1-enterprise-ca-probe.mjs`，在 LAB test CA fixture 上完成 9 个场景（正向 200/TLSv1.3/authorized、错误 CA、无客户端证书、非 2xx、参数错误等），发布到治理面静态目录 `/opt/eaagp/console/dist/tools/b1/` 并做 HTTPS 复核 **200 / `text/javascript; charset=utf-8` / sha256 一致 / 与已安装文件逐字节相同**；**2026-12-08 在 `node.win.1` 用企业 CA + 节点客户端证书实测只读 `GET /healthz` → HTTP 200 / TLSv1.3 / `AUTHORIZED=true` / ERROR none / RESULT PASS（`enterprise-probe-PASS.txt`），C-9 只读连通性 PASS。**
> **边界**：LAB 使用 test CA（**不是企业 CA**）；企业 CA 结果是**用户提供的 node.win.1 实测输出**，本会话仅归档、未复跑；`PROBE_URL`/`CIPHER`/`PEER` 已随输出提供（见 §4），精确时分与 `PROBE_BODY` 仍待补；企业 CA 链细节（CRL/OCSP/代理终止/轮换）仍 **`NOT RUN`**；见证人本人亲笔/企业微信原件仍待补（C-6 目前为 Human-attested relay，见签署单 §7）；生产准入仍 `NOT ADMITTED`。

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
| [`enterprise-probe-PASS.txt`](enterprise-probe-PASS.txt) | **企业 CA 只读连通实测归档（node.win.1，2026-12-08）**：HTTP 200 / TLSv1.3 / SENT+AUTHORIZED=true / 90 ms / ERROR none / PASS；含待补录字段与边界 |
| [`SHA256SUMS`](SHA256SUMS) | 本目录证据哈希（`sha256sum -c` 兼容；归档后生成并复核） |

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

## 4. 企业 CA 只读连通实测（C-9 PASS，2026-12-08，`node.win.1`）

| 项 | 值 |
|---|---|
| 执行主机 | `node.win.1`（Windows 节点；企业 CA 链 + 节点客户端证书为本机文件） |
| 执行日期 | 2026-12-08（CST；未含时分秒） |
| 目标 | `GET https://eaagp.lcetron.com:4433/healthz`（探针固定只读；无 Authorization/Cookie/token、无请求体、无写入） |
| HTTP | **200** |
| TLS | **TLSv1.3** |
| Cipher | **`TLS_AES_128_GCM_SHA256`** |
| 对端证书 | CN **`*.lcetron.com`**；Issuer `GeoTrust G2 TLS CN RSA4096 SHA256 2022 CA1`；`valid_to=2027-03-20` |
| 客户端证书 | `SENT=true`、`AUTHORIZED=true`（服务端接受 mTLS 客户端证书） |
| 耗时 / 错误 | **90 ms** / `ERROR none` |
| 结论 | **`RESULT=PASS` —— 企业 CA 只读连通** |

完整归档（含判定依据、边界、待补项）：[`enterprise-probe-PASS.txt`](enterprise-probe-PASS.txt)。

**PASS 判据**：HTTP 2xx + 证书链/主机名校验通过（`authorized=true`）+ 无 TLS/证书/网络错误。精确执行时分与 `PROBE_BODY` 未随输出提供，已在归档中标为“待补”，**不得推测填写**。

**不改变**：生产准入（`NOT ADMITTED`）、AC7/AC8 验收、B-1 窗口 V3/V4 policy 决策、24h 观测；见证人独立核对与签署仍由 [`b-1-witness-signoff-sheet.md`](../../b-1-witness-signoff-sheet.md) W-5 承载（**未签**）。CRL/OCSP、代理 TLS 终止、生产主机名/SAN、证书轮换仍 `NOT RUN`。

## 5. 复现

```powershell
# LAB（fixture 在 .runtime，不提交）
node .runtime/b1-ecprobe/server.mjs            # 需要先按 lab-drill 文档重建 fixture/服务端
node deploy/b-1-enterprise-ca-probe.mjs --url https://127.0.0.1:19443/healthz `
  --cert .runtime/b-1-lab-drill-20261209/certs/client.crt `
  --key  .runtime/b-1-lab-drill-20261209/certs/client.key `
  --ca   .runtime/b-1-lab-drill-20261209/certs/ca.crt
```

## 6. 未做 / 限制（必须保留）

- **企业 CA 结果由用户提供**：`enterprise-probe-PASS.txt` 是 `node.win.1` 实测输出的文本归档；本会话无企业 CA / 节点客户端证书，**未独立复跑**该 200，也未读取任何 PEM 内容。
- **仍待补**：精确执行时分与 `PROBE_BODY` 未随输出提供，归档中留空待补（禁止推测）；`PROBE_URL`/`CIPHER`/`PEER` 已随输出提供。
- **未验证企业 CA 细节**：CRL/OCSP、代理 TLS 终止、证书轮换均 `NOT RUN`；`valid_to=2027-03-20` 不构成轮换演练。
- **见证人签署为 Human-attested relay**：C-9 要求 `Ops + 见证人`；W-5 见 [`b-1-witness-signoff-sheet.md`](../../b-1-witness-signoff-sheet.md) **§7**（Human 2026-12-08 14:40 转达黄国庆 W-0…W-9 确认，记 C-6 CLOSED Human-attested）；**本人亲笔/企业微信原件仍待补**，本文件不代签、不写成“亲笔签署”。
- 发布仅新增 2 个静态文件，未删除/覆盖任何既有包；未改治理面容器、env、compose、DB；企业 CA 探针仅单次只读 `GET /healthz`，未发业务请求、无写入。
