# D1-C 执行记录：节点 ERP MCP 停用（2026-11-26）

- 执行人：Human（节点机）
- 执行时间：2026-11-26 09:39（本地）
- 脚本：`deploy/secrets/d1c-disable-erp-mcp.ps1`
  - 来源 URL：`https://eaagp.lcetron.com:4433/tools/d1c-disable-erp-mcp.ps1`
  - SHA256：`1280572e4537a0aa570c51a74f55229499c03220f80c69defa846774f1aabc8e`（下载后校验通过）
- 备份：`C:\eaagp\secrets\.d1c-backup\20261126-093922`
- 回滚命令：`d1c-disable-erp-mcp.ps1 -Rollback -Apply -BackupId 20261126-093922`

## 执行结果（Human 确认）
1. supervisor（resident）执行前未运行；脚本停止 1 个 node-agent 进程（PID 11972）
2. `-Apply -DeleteTokenFile -NoRestart` 成功：
   - `config.env` / `resident.env` 已修改
   - `ERP_MCP_ENABLED=false`
   - `ERP_MCP_TOKEN(_FILE)`、`DSH_MCP_GATEWAY_TOKEN(_FILE)` 已清除
3. `erp-mcp.jwt` **未删除**：脚本判定「未过期或 exp 未知」（需 `-ForceDeleteToken` 强制）；Human 未强制删除（正确）
   - 说明：token 指针已从配置移除，节点不会加载；JWT 本身已于 **2025-11-25T15:40:42Z** 过期
4. supervisor 启动失败（**环境问题，非脚本导致**）：
   - `package.json` 无 `resident:start`，改用 `npm run resident`
   - 报错 `fatal: ENOENT: mkdir 'E:\work\deepseek harness\.runtime\logs'`
   - 原因：`resident.env` 的 `RESIDENT_LOG_DIR` / `DSH_CWD` / `DSH_BUNDLE_ROOT` / `ARTIFACT_ROOT` 指向 `E:\work\deepseek harness`，当前 **E 盘未挂载**（该机器 DSH 安装/工作目录在 E 盘；备份中配置同样指向 E 盘，非 D1-C 改动导致）
   - 结论：节点 agent 当前**离线**（旧日志停在 09:39:10）
5. 恢复方式（E 盘挂载后）：
   ```powershell
   cd C:\eaagp\node-agent
   npm run resident
   # 15s 后自检
   Get-Content .\agent-p07.log -Tail 40
   Get-Content .\config.env -Encoding UTF8 | Select-String "ERP_MCP_ENABLED|DSH_MCP_GATEWAY_TOKEN|ERP_MCP_TOKEN"
   ```

## 治理侧验证（待节点恢复后补）
- [ ] 节点 heartbeat 恢复（`node.last_seen_at`）
- [ ] 日志无 `erp MCP registration enabled` / `DSH gateway token ready`
- [ ] TaskRun `visibleTools` 无 `mcp__erp__*`
- [ ] 治理面无新 `/gateway/mcp/check` 调用（或仅拒绝）
- [ ] ERP MCP 不可用（符合 D1-C）
- 当前：节点离线 → 上述 **NOT RUN**，待 E 盘恢复

## 遗留
- `erp-mcp.jwt` 文件仍在节点目录（已无指针）：可在确认无需回滚后手工删除，或 `-ForceDeleteToken` 重跑（会先备份）
- 节点包/DSH 依赖 E 盘：建议 P1-8b 后续脚本增加"目标盘可用性检查"，避免同类启动失败

## 治理侧核对（Manager，2026-11-26 09:50）
- 节点表：`node.win.1` `last_seen = 2026-11-26 01:39:12Z`（= 09:39:12 CST，与脚本停止 node-agent 的时间一致）→ 节点此后离线
- `authorization_decisions` 自 01:00Z 起：仅 `mkt.session.read` 69 / `mkt.session.heartbeat` 2；**`erp.*` = 0、`gateway*` = 0**
- `erp_audit_event` 最新仍为 2025-11-25 seq95（无新增）
- 治理面 `healthz=200`
→ 结论：D1-C 停用生效；节点离线期间无 ERP MCP/gateway 调用；节点侧"无 mcp__erp__* / 无 gateway token"待 E 盘恢复、agent 启动后补验（NOT RUN）
