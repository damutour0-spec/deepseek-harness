# B-1 LAB 演练证据（R1 + R3 + C-9，2026-12-08）

本目录是 [`docs/ops/b-1-lab-drill-20261209.md`](../../b-1-lab-drill-20261209.md) 的机器可读证据子集。来源为本机隔离 LAB，**不涉及生产**。

- 执行：EAAGP Ops/QA Agent（subagent），2026-12-08 13:44–13:55 CST
- 目标窗口：2026-12-09 14:00 CST（C-5/C-9）
- 仓库 HEAD：`00dc624`（R3 镜像用 `git archive HEAD` 干净源码构建，不用脏工作区）
- LAB：Docker 29.9.2 / Compose v5.6.1，compose project `b1rb-drill`（端口 13001/15433/14223）；mTLS test container
- 新镜像：`eaagp-governance:b1-lab-00dc624`，image ID `sha256:0021e71eec58…`
- 旧镜像：`eaagp-governance:c1-56a231b`，image ID `sha256:624862f2bc78…`（本机 C1 LAB tag，非生产 `055be0b3…`）
- 测试 CA：`CN=EAAGP B-1 LAB Test CA`（自签 fixture，非企业 CA）

## 文件

| 文件 | 内容 |
|---|---|
| `r1-summary.txt` | R1 五阶段完整输出（baseline / nodes / rollback / 优先级陷阱）、配置哈希、耗时 |
| `r1-phase-a-legacy.txt` | 基线：无 `SESSION_PENDING_ROUTE`，请求 `/market/sessions` |
| `r1-phase-b-nodes.txt` | `resident.env` 追加 `nodes`，请求 `/nodes/node.win.1/sessions` |
| `r1-phase-c-rollback.txt` | 删除该行并重启，请求恢复 `/market/sessions` |
| `r1-phase-d-config-trap.txt` | resident 行已删、`config.env=nodes`，请求仍走 nodes |
| `r1-phase-d2-config-legacy.txt` | `config.env=legacy`，请求恢复 legacy |
| `r1-config-snapshot.txt` | `resident.env` 回滚前后 SHA-256、行数、键存在性（无 secret） |
| `r3-summary.txt` | R3 镜像、三阶段、耗时、路由矩阵、源码恢复汇总 |
| `r3-baseline.txt` | 新 tag 基线关键字段 |
| `r3-rollback-compose.txt` | 回切旧 tag 的 compose 进度 |
| `r3-restore.txt` | 恢复新 tag 的耗时与容器字段 |
| `r3-route-matrix.txt` | 新/旧/恢复三阶段 healthz 与节点/legacy 路由响应（含 body） |
| `r3-source-restore.txt` | 旧/新源码清单、模拟漂移、恢复耗时与一致性 |
| `r3-images.txt` | 新/旧镜像 tag、ID、创建时间、源码 archive SHA-256 |
| `c9-summary.txt` | C-9 工具、证书指纹、9 项结果与结论 |
| `c9-tool-versions.txt` | Windows/Git curl、Node、OpenSSL 版本（含 Schannel 标记） |
| `c9-cert-info.txt` | test CA/server/client 公开证书元数据（subject/issuer/serial/validity/fingerprint） |
| `c9-curl-separate-pem.txt` | Windows curl 分离 PEM：exit 58 / `0x80092002` |
| `c9-curl-combined-pem.txt` | Windows curl combined PEM：exit 58 |
| `c9-curl-pfx.txt` | Windows curl PFX：exit 35 / `SEC_E_INTERNAL_ERROR` |
| `c9-curl-pfx-norevoke.txt` | PFX + `--ssl-no-revoke`：仍 exit 35 |
| `c9-curl-no-client-cert.txt` | 无客户端证书：exit 56；服务端拒绝 |
| `c9-git-curl-separate-pem.txt` | Git curl 8.21 Schannel 分离 PEM：exit 58 |
| `c9-openssl-client-cert.txt` | `openssl s_client` + 客户端证书：TLSv1.3 / Verification OK |
| `c9-openssl-no-cert.txt` | 无客户端证书：alert certificate required (116) |
| `c9-node-probe.txt` | Node 备用探针：HTTP 200 / TLSv1.3 / authorized=true |
| `c9-node-probe-wrong-ca.txt` | Node 备用探针错误 CA：exit 2 / `SELF_SIGNED_CERT_IN_CHAIN` |
| `c9-mtls-server.log` | mTLS test server 日志（含无证书拒绝原因） |
| `SHA256SUMS` | 上述文件哈希（`sha256sum` 兼容格式） |

## 边界

- **不涉及生产**：未连接 `10.0.6.185`、未读写 `/opt/eaagp` / `.env.prod`、未推送镜像、未执行远程 SQL。
- **旧 tag 不等价生产镜像**：`c1-56a231b` 为本机 C1 LAB tag；只证明 tag 回切机制与路由存在/不存在，不证明与生产 `055be0b3…` 逐字节等价。
- **test CA 不是企业 CA**：C-9 结论只证明工具能力与 mTLS 握手路径；企业 CA、生产证书、生产 HTTPS 目标连通性 **NOT RUN**。
- **无私钥**：本目录不含 `.key`、`.p12`、token、JWT、DB 口令或生产证书；证书只保留公开元数据与指纹。LAB 私钥在 `.runtime/b-1-lab-drill-20261209/certs/`（gitignored），未提交。
- **C-5/C-9 不因本证据自动闭合**：见证人签署、生产 R1/R3、企业 CA/生产目标只读连通性仍待执行。

## 校验

```powershell
cd "E:\work\deepseek harness\docs\ops\evidence\b-1-lab-drill-20261209"
Get-Content SHA256SUMS | ForEach-Object {
  $hash, $name = $_ -split '  ', 2
  $actual = (Get-FileHash -Algorithm SHA256 $name).Hash.ToLower()
  "{0} {1}" -f ($(if ($actual -eq $hash) { 'OK' } else { 'FAIL' })), $name
}
```

`SHA256SUMS` 使用小写十六进制、`hash  filename` 两空格格式，可由 `sha256sum -c` 直接校验。
