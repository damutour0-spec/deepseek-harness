# Owner 决策执行记录：C-A / R4 / RS-4（2026-12-21）

## 1. C 类：Owner 批准 C-A（附条件）
### 授权范围（记录）
- 仅指定测试租户、测试资产、测试身份
- 允许真实 Listing/Grant 创建、授权、撤销、访问验证
- 必须验证跨租户、无权限主体、撤销后访问负向
- 走既有 PDP/PEP，保留审计
- 不授权生产业务使用；不扩大租户/用户；不新建表、不改 `share_grant`、不绕过审批、不放宽策略
- 无法满足时：保留 BLOCKED + 差距报告，不自行扩大授权

### 执行状态：**BLOCKED（差距报告）**
只读核查（2026-12-21）：
| 项 | 现状 |
|---|---|
| 租户 | 仅 `tenant-a`（生产租户）；无独立测试租户 |
| 活跃用户 | 黄国庆/刘国良/郑茂（生产管理员/审批角色）；**无专用测试身份** |
| 测试节点 | `node-ui-verify-01`（tenant-a，registered）存在 |
| Listing | 17 条：1 `IN_REVIEW`（`lst_0a10a613a61b4420`，TEST_FIXTURE_P1_BA_KD_V2_ACTIVATION）、16 `UNLISTED`；**0 PUBLISHED** |
| Grant | 19 条全 `REVOKED`；**0 ACTIVE** |
| 业务链 | 真实 Listing/Grant 未启用；C-A 需先发布/授权 |

**差距**：
1. 无“指定测试租户”：唯一租户 `tenant-a` 是生产租户；新建租户属扩大范围
2. 无“指定测试身份”：仅 3 个生产用户；新建用户属扩大范围
3. 无已发布测试 Listing/Grant：需先发布 `IN_REVIEW`/选择测试资产并创建 Grant
4. 需确认发布/审批/授权链与测试窗口

**未执行任何生产 Listing/Grant 写入**；C-A 保持 BLOCKED，不满足约束不强行开展。

### 2026-12-21 按推荐启动后的阻塞
Owner 回复“按推荐”，候选为 `tenant-a` + `lst_3e73aa65652b469e` + `pos.e37.quality` + 刘/黄/郑 + `node.win.1`。执行仍阻塞：
1. **无人类 admin/审批会话**：发布 Listing、创建/审批 Grant 需刘/黄/郑企业微信登录；Agent 无合法会话，不得用 SQL/AUTH_DISABLED 绕过；与 PN-11 同一 OAuth 入口限制
2. **跨租户负向无第二租户**：仅 tenant-a；不能假称已验证，需 Owner 豁免或指定第二测试租户
3. **QMS 真实工具/QMS 环境未确认**：`node.win.1` capabilities 仅 knowledge/ontology；QMS E2E 为历史受控窗口
4. **测试节点离线**：`node-ui-verify-01` last_seen NULL；推荐使用 `node.win.1`（生产节点）需显式确认

**C-A 仍 BLOCKED**；未创建 Listing/Grant。需要刘/黄/郑执行人工审批，或 Owner 提供受支持的管理员会话/审批通道。

### 需 Owner 指定
1. 测试租户：是否指定 `tenant-a`（明确其为测试范围）？还是另有测试租户？
2. 测试身份：用哪个现有用户/角色，或明确批准创建测试用户（当前无）
3. 测试资产：使用哪条 Listing/Release/RolePackage（如 `lst_0a10...` 或其他 TEST_FIXTURE）？
4. 发布/授权审批人与测试窗口、清理/撤销要求

## 2. R4：Owner 批准当前时点备份 + 隔离恢复
- 已执行：当前备份 + sha/TOC + 隔离 `postgres:16 --network none` 恢复 + 一致性/引用检查
- 结果：见 `docs/ops/r4-isolated-restore-20261221.md`
  - 备份 28,721,562 B，sha `1c97134d…2911`，6s
  - 恢复 26s，exit 0，70 migrations，关键表计数与生产一致，孤儿引用 0
  - 遗留观察：3 条 `release_content_digest` 与 `package_release.content_digest` 差异（生产基线既有）
- **未做**：生产恢复、生产数据修改、覆盖原备份、隔离环境接生产流量
- 状态：**证据已产出，待 Owner/QA 验收**；不自行宣称生产恢复能力通过

## 3. RS-4
- Owner 允许 `agent-5` 接续现有 worktree 与未提交成果
- 要求：不重做已有实现；不新建表、不改 `share_grant`、不做 U-09、不重做 B-1 路由、不接触生产；补齐实现/负向测试/回归/commit/push/证据
- 特别检查：Role Closure/PEP/PDP 职责边界、撤销授权、跨租户隔离
- 状态：`agent-5` 执行中；结果待回报

## 4. 准入状态
- **CONDITIONALLY ADMITTED** 不变
- C 类、R4、RS-4 独立验收，不互相推定
- 本记录不构成生产全面准入；不授权 Agent 代替 Owner 作生产变更决定
