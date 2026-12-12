# B 线 → A/C 线进度同步（2026-12-12）

- 基线：A/C 主线 **`6f888a2`**（PR #55）；B 线文档随后到 `01ab7bb`
- 本轮只同步事实，不改变 A/C 任务归属

## 1. B 线进度
| 项 | 状态 |
|---|---|
| B-1 部署 | 已生效；节点 `p1-25-b1` / `SESSION_PENDING_ROUTE=nodes`；policy `#18` |
| B-1 24h | **PASS**（严格 5,762 PERMIT / DENY 0 / legacy 0） |
| 证书轮换 | **COMPLETED / CONDITIONAL**；新 fp `E0:57:…:54:CA`、serial `…7066`、epoch=2、旧证书 401 |
| 轮换后 24h | **进行中**：16:20 起 4h×6，至 12-13 16:20 |
| D-6/D-7 | Owner 已追认（RIT bump / 资源指纹 SQL） |
| D-10 | Owner 批准：24h + QA/SEC 后双人清理旧 cert/key |
| D-9 | 7065 为已知重签（同一新 key，未分发）；待 SEC 确认 |
| AC7-08/09 | **CONDITIONAL**；C1 运行时负向生产 **NOT RUN**；AC7-09 B-1 路由 N/A |
| AC8 | 计划 PREPARED；生产演练 **NOT RUN** |
| 准入 | **NOT ADMITTED** |

## 2. A/C 线任务（不变）
### P0
1. #51/#52/#53 基于 `6f888a2` 合入并重跑 CI
2. PR #54 独立 QA 补签
3. `test:ui` 主线补跑
4. TC-RUN-09 Windows 复核
5. #48 M1 gate 文档更新

### P1（12-13 轮换观测后）
6. AC7-08 剩余负向、AC7-09 生产、AC8 生产演练（独立窗口）
7. 准入材料（AC7/AC8 + B-1 24h + 轮换后 24h）

## 3. 依赖与约束
- 分支从 **`6f888a2`** 起；不要从旧 `1cede91`/`d309588`/`cfdc854` 起
- 不与 12-13 16:20 前的轮换观测窗口叠加生产变更
- 不切 `AUTHZ_PEP_MODE`/`MARKET_*`
- 不重复修 7 项（PR #43 已修；PR #54 只加守卫）
- QA/SEC 不代签；准入不等于代码集成

## 4. 建议的 AC7/AC8 归属
- **AC7/AC8 由 B 线主责执行**（B-1/C1 技术 owner）
- **A/C 线负责独立 QA/见证与发布门禁**，不接手执行
- AC8 生产演练需 B 线 Ops + A/C QA 双人在场
- 归属不变更 integration 验收责任
