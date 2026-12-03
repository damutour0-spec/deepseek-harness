# C1 生产只读 preflight 证据（2026-12-03，Manager 执行，owner 授权 SSH）

方式：`ssh -i ~/.ssh/eaagp_deploy cocomao@10.0.6.185`，全部只读命令（sha256sum/wc/grep -c/docker inspect/printenv/logs/curl/psql SELECT）。无任何写入、重启、配置变更。

## 结果

- `.env.prod`：sha256 `044eb6363c05c5c928166c131f79172504a7046da456f170e05561645d54e2d2`，46 行；`RUNTIME_IDENTITY_MODE`/`LEGACY_JWT`/`ALLOW_ADMIN_ISSUE` 均 0 行；`AUTH_DISABLED` 1 行；`MARKET_*` 0 行；`KNOWLEDGE_RELEVANCE_*` 0 行。
- 容器 `deploy-governance-1`：running、restart=0、镜像 `sha256:48684e185c05a0f5cd0a17295309ff3c5cf3b2a1451efa738e97e7572815bf51`、created 2026-12-02T05:59:35Z；容器 env `RUNTIME_IDENTITY_MODE`/`LEGACY_JWT`/`ALLOW_ADMIN_ISSUE` 均 unset、`AUTH_DISABLED=false`。
- **G1B_CODE=no**：`/app/dist/runtime-identity/audience-registry.js` 不存在（→ 必须先部署含 G1-B 镜像，不得只改 env）。
- healthz：200。
- 迁移：`count=70`；v64 `migration-v64-p1-tenant-config.sql` 行数 = **1**；`tenant_config` 行数 = **1**。
- 24h `runtime_audit_event`：`HEARTBEAT_ACCEPTED|PERMIT|17274`、`RUNTIME_IDENTITY_ISSUED|PERMIT|49`（无异常 DENY/mismatch）；表总量 84996。

结论：生产与交接基线一致、无漂移；RIT 签发与心跳健康。唯一硬阻塞 = 镜像缺 G1-B 代码（已由候选 c1-56a231b 补齐，部署窗口待授权）。
