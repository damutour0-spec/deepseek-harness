# C1 AC7-08 / AC7-09 负向矩阵 · F1–F3 修复后回归证据（LAB，2026-12-08）

- 关联报告：[`../../c1-ac7-negative-matrix.md`](../../c1-ac7-negative-matrix.md)
- 状态：**LAB EXECUTED / 14 用例 14 PASS / 0 KNOWN_GAP**；矩阵测试进程 `15 tests / 15 pass / 0 fail`
- 修复提交：`c96a532`（`governance/src/runtime-identity/pep.ts` + `governance/test/c1-ac7-negative-matrix.test.mjs`）
- 复跑基线：`9cdcdf0` + 上述两文件修改（`C1_AC7_HEAD=9cdcdf0+fix`）
- 生产边界：**未连接 10.0.6.185、未修改生产 `.env.prod`、未切换 enforce、未操作 `deploy-*` / `c1rb-drill-*` 容器**
- 证据范围：只覆盖 F1/F2/F3 的拒绝路径回归；正向 Provider 调用、真实证书握手、生产窗口不在本目录

## 1. 修复点与本次验证

| 项 | 修复 | 本次证据 |
|---|---|---|
| F1 | `authorizeRuntimeOperation` 以 mTLS 证书节点的权威 tenant 作为 `expectedTenantId`（优先于 body/claims 自报值），跨租户 403 `RUNTIME_IDENTITY_TENANT_MISMATCH` | N14：403 + DENY 审计 + `details.expectedTenantId=tenant-a` / `details.tokenTenantId=tenant-b` + 节点 `last_seen` 未更新；同一测试内实例心跳与 MCP 工具门同组合 403 |
| F2 | 全局受众门与 route PEP 非受众拒绝统一 `details.shadowFolded=false`；shadow 折叠仍 `true` | SUMMARY：12 条 DENY 审计 `shadowFolded` 全部 `false`（受众 3/3 + 非受众 9/9），字段缺失 0 |
| F3 | DENY 审计白名单写入 `deny.details`（`reasonCode`/`sessionId`/tenant/epoch/scope 等，全部限长） | N12：响应仍 409 `RT_SESSION_NOT_ACTIVE`；`details.reasonCode=RUNTIME_SESSION_NOT_FOUND`、`details.sessionId=ses.c1-ac7-does-not-exist` |

## 2. 文件

| 文件 | 说明 |
|---|---|
| `matrix.json` | 14 用例的预期/实际 HTTP、错误码、审计行与 SUMMARY 统计（机器可读） |
| `test-run.txt` | 矩阵测试进程完整输出（15 tests / 15 pass，含 SUMMARY JSON） |
| `env.txt` | 执行环境、HEAD/命令/边界元数据 |
| `SHA256SUMS` | 上述文件与本 README 的 SHA-256 |

## 3. 真实性边界与限制

- **mTLS 身份**：通过受信代理头 `x-client-cert-fingerprint` 注入已登记节点指纹（生产 Caddy 终止 mTLS 后转发指纹的同一代码路径）；**本进程未做真实 TLS 握手**。
- **RIT**：进程内 Ed25519 **测试密钥**签发，不是生产密钥。
- **数据库**：本地 `embedded-postgres`（临时目录、随机端口），不使用生产库。
- **未执行**：生产请求/生产证书、真实证书握手 enforce 复跑、ERP/QMS/知识 Provider 正向调用；生产 AC7-08/09 仍 `NOT RUN`，准入 `NOT ADMITTED`。
- 复跑提示：`matrix.json` 的 `generatedAt`/`eventId`/`requestIdTag` 每次不同；断言只看状态/错误码/审计语义。
