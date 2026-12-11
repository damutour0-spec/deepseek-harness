# B 线 → A/C 线交接汇总（2026-12-11）

- 主线基线：**`6f888a2`**（PR #55 U-11 修复已合入；此前 `cfdc854` 为 PR #54 合并点）
- 状态：B 线 B-1 已部署并 24h PASS；代码集成 **CONDITIONALLY ACCEPTED — CODE INTEGRATION ONLY**
- 准入：**NOT ADMITTED**

## 1. B 线当前状态
| 项 | 状态 |
|---|---|
| integration → 主线 | 已合并；`e712b02`（旧合并点） |
| PR #54（mcp-server 守卫） | 已 merge `cfdc854`；CI **NOT RUN**；独立 QA 待签 |
| PR #55（U-11） | 已合入；主线 **`6f888a2`** |
| B-1 部署 | 节点 `p1-25-b1`；`SESSION_PENDING_ROUTE=nodes`；policy `#18`；`T_switch=2026-12-10T07:31:33Z` |
| B-1 24h | PASS（O1=0、PERMIT 5,762 严格、legacy 0、5xx 0/0） |
| C1 enforce | `RUNTIME_IDENTITY_MODE=enforce`；`AUTHZ_PEP_MODE` **unset** |
| AC7-08/09 | **CONDITIONAL**；C1 运行时负向生产 NOT RUN；AC7-09 B-1 路由 N/A |
| AC8 | 计划 PREPARED；生产演练 **NOT RUN** |
| 证书轮换 | **APPROVED（条件）/ PREPARED**；窗口 **2026-12-12 14:00–15:30**；ID `CERT-ROT-20261212-01`；节点心跳恢复为开窗前置；未执行 |
| 准入 | **NOT ADMITTED** |

## 2. A/C 线已关闭项（不要重复）
- **Governance `p1-tool-asset-v2` 7 项失败**：PR #43 已修（`ac27415`/merge `7558bda`），2026-12-10 入主线
- **PR #54**：新增 `kind=mcp-server` → 422 fail-closed 守卫；目标 11/11、回归 227/227、governance 1786/1786
- **不要重复修 7 项**；A/C 任务卡 `09bbe03` 已过时

## 3. A/C 后续任务（Manager 计划）
### P0（现在 → 证书窗口前）
1. **#51/#52/#53 M1-B 切片**：先把 `feat`（`6f888a2`，含 U-11）合入各自分支 → 刷新本地镜像 → self-hosted runner 重跑 CI → 结合 Kimi QA 合并
2. **PR #54 独立 QA 补签**（Kimi，只读）
3. **`test:ui` 主线补跑**
4. **TC-RUN-09** Windows 节点复核
5. **#48 M1 gate 文档**：U-11 已修、#55 已合、基线 `6f888a2`；AC7/AC8/准入仍 NOT ADMITTED

### P1（12-12 15:30 轮换后 / 12-13 起）
6. AC7-08 剩余负向、AC7-09 生产、AC8 R1–R4 生产演练（独立窗口 + operator 授权）
7. 准入材料（AC7/AC8 + B-1 24h + 轮换后 24h 稳定性），Human 签认

## 4. 依赖与约束
- 分支从 **`6f888a2`** 起；不要从旧 `1cede91`/`d309588`/`cfdc854` 起
- 不与 **12-12 14:00–15:30** 证书轮换窗口叠加生产变更
- 不切 `AUTHZ_PEP_MODE`/`MARKET_*`
- 不重复修 7 项；独立 QA/SEC 不代签
- 证书轮换仅 node.win.1 叶证书 + RIT bump；不含 CA/PEP/MARKET

## 5. 待 A/C 回传
- #51/#52/#53 CI 重跑结果/合并 SHA
- PR #54 QA 签署
- `test:ui`、TC-RUN-09 结果
- #48 文档更新 SHA
