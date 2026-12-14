# B 线 → A/C 线进度同步（2026-12-14 晚间）

- 主线基线：**`b76f629`**（fetch 时点）
- 准入状态：**CONDITIONALLY ADMITTED**（2026-12-14 18:30 Owner 决定 A）
- 不是无条件准入；条件未关闭前不得改写为 ADMITTED

## 1. B 线状态
| 项 | 状态 |
|---|---|
| B-1 | 已部署；24h PASS（5,762/5,777 PERMIT、legacy 0、5xx 0） |
| 证书轮换 | COMPLETED / CONDITIONAL；旧证书 401、V4 200、V6/V7 403 |
| 轮换后 24h | PASS_WITH_GAP |
| AC7 | **CLOSED WITH ACCEPTED GAPS**：9 MATCH + 1 N/A；PN-09/11/12 BLOCKED 已接受 |
| AC8 | **CLOSED**：R1 补做 PASS、R2/R3/恢复 PASS；R4 未执行 |
| PN-11 | **接受 BLOCKED**（企业微信 OAuth 仅客户端、客户端无 Console） |
| 私钥/凭据 | D-10/D-14 CLOSED；旧 key 已销毁；sudo 口令轮换 |
| QA/SEC | 黄国庆/刘国良 18:18 同意（转达；原件待补） |
| 准入后观测 | **19:00 起 4h×6**，至 12-15 19:00 |

## 2. 准入后剩余条件
1. AC8 R4 桌面推演 + dump 可读性
2. QA/SEC 签字原件
3. C 类端到端样本（工具/Session/Resolve）
4. 准入后 24h 稳定性观测

## 3. A/C 线任务（不变）
### P0
1. #51/#52/#53 基于主线合入并重跑 CI
2. PR #54 独立 QA 补签
3. `test:ui` 主线补跑
4. TC-RUN-09 Windows 复核
5. #48 M1 gate 文档更新

### P1
6. AC7/AC8 后续缺口只做 B 线回传的补充（B 线主责）
7. 准入后条件中与 A/C 相关的 QA/证据支持

## 4. ACX-B-M2 分工
- **A/C 主执行**；B 线只做接口确认与最终验收
- 依赖：R3-01.TXN 已合；R3-01.INTERRUPT 待做
- 若需改 `pdp.ts` / `node-agent/*` → 停，交 B 线
- 不伪造 INTERRUPT 场景

## 5. 约束
- 不切 `AUTHZ_PEP_MODE`、不开 `MARKET_*`
- 不与 19:00 起 24h 观测叠加生产变更
- 条件准入不等于无条件准入；准入不等于可以绕过 AC7/AC8 残余风险
- 不重复修 7 项（PR #43 已修；PR #54 只加守卫）
- 独立 QA/SEC 不代签

## 6. 需 A/C 回传
- #51/#52/#53 合并 SHA/CI
- PR #54 QA 签署
- `test:ui`、TC-RUN-09 结果
- ACX-B-M2 进度/是否触发 B 线交接
