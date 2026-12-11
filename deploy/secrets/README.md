# 节点 secrets 迁移与 erp-mcp.jwt 退役脚本（P1-8b）

两个 PowerShell 脚本都是 **dry-run 默认**，不自动执行生产。完整步骤、验收、回滚见
[`docs/ops/p1-8b-node-pkg-and-token-retirement.md`](../../docs/ops/p1-8b-node-pkg-and-token-retirement.md)。

## 1. 迁移：`migrate-node-secrets.ps1`

把长期凭据从 Agent 可读的 `C:\eaagp\node-agent` 移到 `C:\eaagp\secrets`，并把
`config.env` 改成非密配置；supervisor 通过 `RESIDENT_CONFIG` 读取受限配置。

```powershell
# 计划（不建目录、不改文件、不改 ACL）
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\secrets\migrate-node-secrets.ps1

# 执行（管理员；先停代理）
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\secrets\migrate-node-secrets.ps1 -Apply
# SYSTEM 计划任务：-NodeAccount "NT AUTHORITY\SYSTEM"
# 同时设置机器级 RESIDENT_CONFIG：-Apply -SetMachineEnv

# 回滚（默认最新一次）
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\secrets\migrate-node-secrets.ps1 -Rollback
```

行为要点：

- 移动 `erp-mcp.jwt` / `dsh-mcp-gateway.jwt` / `*.jwt|pem|key|p12|pfx` 及 `*_FILE` 指针指向的
  安装目录内文件；**安装目录外**的指针保持原值，只把指针从 `config.env` 移到受限文件。
- `DEEPSEEK_API_KEY` / `ERP_MCP_TOKEN` / `DSH_MCP_GATEWAY_TOKEN` 的值进入 `secrets\resident.env`；
  `ENROLLMENT_TOKEN` 默认删除（已 enrolled 后由 resident 每次签发短期 token）。
- 备份与迁移记录在 `C:\eaagp\secrets\.migration-backup\<stamp>\`（含 `migration.json`，
  不保存明文凭据值）；回滚按字节还原。
- ACL：`/inheritance:r`，只保留 SYSTEM / Administrators 完全控制 + 节点账号只读；
  移除 `BUILTIN\Users` / `Authenticated Users` / `Everyone`。
- **不重启代理**，不轮换 token，不删除历史事件。

## 2. 退役：`retire-erp-mcp-token.ps1`

```powershell
# 计划：显示 ERP_MCP_ENABLED 现值、要删除的 token 键、JWT exp 与是否过期
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\secrets\retire-erp-mcp-token.ps1

# 执行（先停代理；同时处理 config.env 与 secrets\resident.env）
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\secrets\retire-erp-mcp-token.ps1 -Apply

# 确认 token 已过期后删除文件（备份后删除；未过期需 -Force）
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\secrets\retire-erp-mcp-token.ps1 -Apply -DeleteTokenFile

# 回滚
powershell -NoProfile -ExecutionPolicy Bypass -File deploy\secrets\retire-erp-mcp-token.ps1 -Rollback
```

行为要点：

- 写 `ERP_MCP_ENABLED=false`，删除 `ERP_MCP_TOKEN` / `ERP_MCP_TOKEN_FILE` /
  `DSH_MCP_GATEWAY_TOKEN` / `DSH_MCP_GATEWAY_TOKEN_FILE`（含注释行，避免路径残留）。
- 只关 `ERP_MCP_ENABLED` 不够：`node-agent.mjs` 的 gateway token 解析与注入独立于该开关，
  必须同时清空 `DSH_MCP_GATEWAY_TOKEN*`。
- 备份与 `retire.json` 在 `C:\eaagp\secrets\.retire-backup\<stamp>\`；回滚按字节还原。
- `-DeleteTokenFile` 只允许删除安装目录或 secrets 目录下的 token 文件，且默认要求 JWT 已过期。
