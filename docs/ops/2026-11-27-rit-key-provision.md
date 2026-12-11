# RIT 签名密钥配置与节点 RIT 验证（2026-11-27）

- 背景：节点任务卡 0005 执行到 PARTIAL：节点侧 RIT 尝试签发被治理面 503 `RUNTIME_IDENTITY_KEY_REQUIRED` 拒绝（P1-7 签名密钥未配置）。
- 处置（Manager，2026-11-27 09:46 +08）：
  1. 服务器生成 **Ed25519** 密钥：`/opt/eaagp/.runtime/security/rit-private.pem`（PKCS8 PEM，root 600；公钥 sha256 `2a088de5…50ee0`）
  2. `.env.prod` 增：`RUNTIME_IDENTITY_PRIVATE_KEY_FILE=/run/secrets/rit-private.pem`、`RUNTIME_IDENTITY_KEY_PURPOSE=runtime-identity`
  3. 仅重建 governance（env 变更），未重新构建镜像
- 验证：
  - `GET https://eaagp.lcetron.com:4433/healthz` → 200
  - `runtime_audit_event`：`runtime.identity.issue` **PERMIT** @ 2026-11-27 01:47:04Z，runtime_identity=`runtime:node:node.win.1`，kind=node，scope=[`qms.tool.invoke`,`mkt.session.read`]，exp 02:17:04Z
  - 节点心跳：`runtime.node.heartbeat` / `runtime.instance.heartbeat` 各 99 次 PERMIT（截至 02:03:19Z）
  - 节点 `node.win.1 last_seen=2026-11-27 02:03:19Z`（持续）
- 结论：**节点 RIT 已生效**（mTLS 签发 → 心跳带 RIT）；节点侧无需重启（按 ≤60s 退避自动重试）。QMS MCP 注册仍等待 Tool v1.0.1 freeze。
- 备注：节点报告 0005 为 PARTIAL（RIT 失败时刻）；待节点侧复核日志后可补 SUCCESS 报告。
- 安全：私钥仅在 `/opt/eaagp/.runtime/security`（root 600，容器 `/run/secrets` 只读）；未进仓库/日志。
