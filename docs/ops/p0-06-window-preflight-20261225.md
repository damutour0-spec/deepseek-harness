# window1 提前 preflight（2026-12-25 09:39–09:41 CST）

- 触发：Owner 询问能否提前到现在执行；B 线立即执行 T-4h/T-2h 只读/备份/隔离恢复 preflight（**未部署、未改生产**）
- 主线：`d14f79c`；冻结 `407bc56`；生产 `eb1681d`、migrations 70
- 证据目录：`/opt/eaagp/evidence/P0-06-WINDOW-20261225/`

## 1. 基线/冻结（09:39 CST）
| 项 | 值 |
|---|---|
| health | 200 |
| 运行镜像 | `eb1681d18404…`（未变） |
| 目标镜像 | `deploy-governance:window1-407bc56-20261225` = `830ec81c…` ✓ |
| archive sha | `48597e131f405358e4f4b36fe0fca40e1c09eec2e27720feb3db0b9ac944bd1b` ✓ |
| rollback | `rollback-eb1681d1-20261223` → `eb1681d` ✓；`rollback-a038-20261223` → `a038a1f5…` ✓ |
| migrations | **70**；末项 `migration-v64-p1-tenant-config.sql` |
| in-flight | **0** |
| ACTIVE Grant / PUBLISHED Listing / live Session / ACTIVE Lease | **0 / 0 / 0 / 0** |
| K-3 旧约束名 | `runtime_assignments_runtime_instance_id_role_id_key` **存在** ✓ |
| policy 20/21/22 | 均在（allow）✓ |
| node.win.1 | epoch=2 ✓ |
| flags | `AUTH_DISABLED=false`；`AUTHZ_PEP_MODE` unset；`MARKET_*` absent；`RUNTIME_IDENTITY_MODE=enforce`；5xx 0 |
| env/compose sha | `b64e2353…` / `e9bb19f5…`（与准备阶段一致） |

## 2. 新 dump + 隔离恢复（09:40–09:41 CST）
| 项 | 值 |
|---|---|
| dump | `pre-window-20261225.dump`；**34,129,006 B**；sha256 **`436aac15eaa1c9dfa33cf6725089bcef021aae5cd1008bcc2f1aef6e0490c468`**；TOC **987** |
| 恢复 | `postgres:16 --network none` 容器 `p0-06-window-restore-20261225`；**exit 0**；**31.11s** |
| migrations | 70；末项 v64 ✓ |
| 关键表计数 | 与生产逐项一致（12 项）✓ |
| 孤儿 | 4 项全 **0** ✓ |
| policy 20/21/22 | 均在 ✓ |
| digest 差异 | 3 条（生产基线既有） |
| 容器 | 已删除（`container_removed=0`）✓ |
| 生产影响 | 无（未接生产流量、未改数据） |

## 3. 结论与提前开窗条件
- **preflight PASS**（09:41 CST）；若**现在开始**，备份点=09:40Z dump（sha `436aac15…`）；可直接用于回滚。
- 若按原计划 20:00 开窗：需在 18:00 T-2h 重新 dump/隔离恢复（当前 dump 到 20:00 已 10h+，按规则刷新）。
- **提前部署仍受既有门禁**：
  1. **Owner 明确提前窗口**（建议 10:00–12:00 CST；止损线相应改为 **11:00 CST** 或 Owner 指定；若 11:00 前未过迁移+启动+健康门+核心只读验证 → 立即回滚）；
  2. **独立见证人 manager agent 2（A/C）现在在线**（原确认时段为 16:00/18:00/20:00–23:00；提前需 A/C 明确确认 10:00–12:00 可在线）；
  3. 操作人刘国良 + 回滚 B/ops 在线；21:30 原止损不适用于提前窗口（需 Owner 改时间）。
- 若 A/C 现在不能在线：**保持 16:00 T-4h / 18:00 T-2h / 20:00 窗口**；B 已提前完成本次 preflight，18:00 刷新 dump/恢复后即可。

## 4. 未执行
- **未部署、未迁移、未改生产/开关/镜像**；生产仍 `eb1681d`、migrations 70、health 200
- 本 preflight 不替代 Owner/A/C 的提前窗口批准；A/C 见证未到则不得部署
