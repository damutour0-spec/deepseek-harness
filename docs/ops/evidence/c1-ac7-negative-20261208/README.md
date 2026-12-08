# C1 AC7-08 / AC7-09 负向矩阵证据（LAB，2026-12-08）

- 关联报告：[`../../c1-ac7-negative-matrix.md`](../../c1-ac7-negative-matrix.md)
- 状态：LAB EXECUTED；13 PASS + 1 KNOWN_GAP（跨租户 mTLS+RIT 被放行）；2 项审计字段/关联缺口
- 生产边界：**未连接 10.0.6.185、未修改生产 `.env.prod`、未切换 enforce、未操作 `deploy-*` / `c1rb-drill-*` 容器**
- 执行 HEAD：`64b307f`（`C1_AC7_HEAD`；后续 `7f43337` 为 docs-only 变更，代码未变；工作树另有其他并行任务未提交的 `pdp.ts` / `route-security.ts` / `session-api.ts` 修改，本目录与测试未改这些文件）
- 提交：`eb43e5c`（分支 `docs/d-h-erp-ssh-rotation-runbook`，共享 worktree；主线不同则需 cherry-pick/合并）

## 1. 环境

| 项 | 值 |
|---|---|
| 主机 | Windows / PowerShell 7 |
| Node | `C:\Program Files\nodejs\node.exe` v24.19.0 |
| 测试进程 | `node --import tsx --test`（独立进程） |
| 数据库 | `embedded-postgres` 18.4（临时数据目录、随机本地端口、跑完删除） |
| 身份 | 进程内 Ed25519 **测试密钥**（非生产密钥）；mTLS 用受信代理头 `x-client-cert-fingerprint` 模拟 Caddy 终止后的证书指纹 |
| 模式 | `RUNTIME_IDENTITY_MODE=enforce`、`RUNTIME_IDENTITY_LEGACY_JWT=deny` |
| 生产访问 | 无 |

## 2. 命令

```powershell
cd "E:\work\deepseek harness\governance"
$env:C1_AC7_EVIDENCE_DIR = "E:\work\deepseek harness\docs\ops\evidence\c1-ac7-negative-20261208"
$env:C1_AC7_HEAD = "64b307f"
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/c1-ac7-negative-matrix.test.mjs
& "C:\Program Files\nodejs\node.exe" --import tsx --test test/sec-approvals-decide.test.mjs
$env:PATH = "C:\Program Files\Git\usr\bin;$env:PATH"
& "C:\Program Files\nodejs\node.exe" --import tsx scripts/mtls-live-check.mjs
```

## 3. 结果摘要

| 用例 | 请求 | 实际 HTTP / 错误码 | 审计 | 判定 |
|---|---|---|---|---|
| N1 | 无凭据 → 心跳 | 401 `unauthorized` | 无（全局门） | PASS |
| N2 | human JWT → gateway | 401 `RUNTIME_LEGACY_JWT_FORBIDDEN` | `gateway.mcp` DENY，actor `legacy-human-jwt:human:…` | PASS |
| N3 | 纯 Bearer resolve 受众 → gateway | 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | `runtime.endpoint.audience`，`endpoint-registry`；`shadowFolded` 缺失 | PASS（审计缺口 F2） |
| N4 | 纯 Bearer gateway 受众 → resolve | 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | 同上，`endpoint-registry`；`shadowFolded` 缺失 | PASS（F2） |
| N5 | mTLS-only → 心跳 | 401 `RUNTIME_IDENTITY_REQUIRED` | `runtime.node.heartbeat` DENY，`runtime-denied:node:…` | PASS |
| N6 | mTLS-only → gateway | 401 `RUNTIME_IDENTITY_REQUIRED` | `gateway.mcp` DENY | PASS |
| N7 | mTLS + resolve 受众 RIT → gateway | 401 `RUNTIME_IDENTITY_AUDIENCE_MISMATCH` | `gateway.mcp` DENY，`shadowFolded=false` | PASS |
| N8 | mTLS + 缺工具 scope → gateway | 403 `RUNTIME_IDENTITY_SCOPE_DENIED` | `gateway.mcp` DENY | PASS |
| N9 | 纯 Bearer 无工具 scope → gateway | 403 `RUNTIME_IDENTITY_SCOPE_DENIED` | `gateway.mcp` DENY | PASS |
| N10 | mTLS + 过期 RIT → 心跳 | 401 `RUNTIME_IDENTITY_EXPIRED` | `runtime.node.heartbeat` DENY | PASS |
| N11 | mTLS + 撤销 jti → 心跳 | 401 `RUNTIME_IDENTITY_REVOKED` | `runtime.node.heartbeat` DENY | PASS |
| N12 | RIT + 不存在 Session → resolve | 409 `RT_SESSION_NOT_ACTIVE` | `context.resolve` / `RUNTIME_IDENTITY_INVALID`；具体 reason 未落审计 | PASS（审计缺口 F3） |
| N13 | 纯 Bearer 错 tenant → 心跳 | 403 `RUNTIME_IDENTITY_TENANT_MISMATCH` | 无（全局门） | PASS |
| N14 | mTLS + 已签名 RIT 错 tenant → 心跳 | **200（节点被更新）** | 无 | **FAIL / KNOWN_GAP（F1）** |

测试进程：`15 tests / 15 pass / 0 fail`（N14 以 `KNOWN_GAP` 记录，SUMMARY 明确输出；不等于 AC7 PASS）。

## 4. 文件

| 文件 | 说明 |
|---|---|
| `matrix.json` | 14 用例的预期/实际 HTTP、错误码、审计行、known gap、审计统计 |
| `test-run.txt` | 负向矩阵测试完整输出 |
| `nonce-replay-sec-approvals-decide.txt` | 审批 nonce 重放套件（13/13 PASS） |
| `mtls-live-check.txt` | 真实测试 CA / 客户端证书握手与节点登记（shadow）；由脚本报告 + 证书 SHA-256 指纹重建（stdout 被 Tee 截断） |
| `mtls-live-verification.json` | `scripts/mtls-live-check.mjs` 原始报告（`ok:true`，10 项检查） |
| `env.txt` | 执行机/HEAD/命令/边界元数据 |
| `SHA256SUMS` | 哈希清单 |

## 5. 真实性边界

1. **mTLS**：矩阵进程用受信代理头注入已登记节点指纹，走生产 `clientCertificateFingerprint` 的 Caddy 转发路径；**没有在 enforce 进程内做真实 TLS 握手**。真实证书握手由 `mtls-live-check.txt` 单独证明（shadow，非 enforce）。
2. **RIT**：测试密钥签发；不能据此声称生产密钥/生产 token 已验证。
3. **数据库**：embedded-postgres；不是生产库。
4. **未覆盖**：生产受控负向请求、真实生产证书、ERP/QMS/知识 Provider 正向、长任务跨 TTL 误拒、生产 401/5xx 观测。
5. **工作树**：执行时 HEAD `64b307f`，但工作树含其他任务未提交修改；严格复跑需干净 worktree。

## 6. 复跑注意

- `matrix.json` 的 `generatedAt`、`eventId`、`requestIdTag` 每次不同；断言只比对状态/错误码/审计语义。
- 单文件约 8 分钟，主要耗时在 Windows 本地 embedded PG 初始化并应用 70 条迁移；不是生产耗时。
- `mtls-live-check` 需要 `openssl`（本次用 `C:\Program Files\Git\usr\bin\openssl.exe`），并占用本地端口 55433/34443；若被占用需先释放。

