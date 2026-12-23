# B 线进度与下一步计划（2026-12-23）

- 主线：`de08ce0`；生产：B-1 稳定；准入 **CONDITIONALLY ADMITTED**
- 范围：B 线（安全/身份/PDP-PEP/RIT/Decision/验收）；不含 A/C 域实现

## 1. 已完成/在档
### 生产与准入
- B-1 已部署；当前生产：health 200、node.win.1 epoch=2、心跳正常、AUTHZ unset、5xx 0、`AUTH_DISABLED=false`、`RUNTIME_IDENTITY_MODE=enforce`
- B-1 24h PASS；证书轮换 COMPLETED/CONDITIONAL；D-10/D-14 CLOSED
- 准入后 24h 观测 PASS（PERMIT 5,756 / DENY 0 / legacy 0 / 5xx 0）
- QA/SEC 签字原件：Owner 2026-12-21 确认关闭（Human-attested）
- **PN-11**：已接受 BLOCKED（不阻断）

### B 线代码/验证
- **RS-4**：PR #132 **已合 `7e8d5bd`**；CI 双绿；定向 16/16、回归 78/78、独立复核 76/76；read/consume 边界与自报身份 403 已获 A/C 追认（待 Architect/Owner 改契约措辞）
- **R4**：当前时点备份 + 隔离恢复完成（备份 sha `1c97134d…`；恢复 26s exit 0；关键表一致、孤儿 0；3 条既有 digest 差异）；**待 Owner/QA 验收**
- **TD-02**：PR #126 已合（12-21）；RS-4 后 B 线链已推进
- **C-A 调试**（已止损，BLOCKED/NOT COMPLETE）：
  - 完成 Listing PUBLISHED → Grant（含 knowledge）→ 双票 → 激活 → Subscription → Session READY → TaskRun 派发
  - 根因：节点 epoch=2 vs `SessionManifest`/`session` epoch=1 → QMS MCP `401 RUNTIME_IDENTITY_EPOCH_STALE`（非 DSH/网络/RIT）
  - 补 policy：id20 `mkt.session.ready`、id21 `mkt.session.heartbeat`（保留）
  - **hotfix PR #141** `feat/session-epoch-hotfix-20261222` @ `33708bd`：仅 `session-store.ts` +12 行；tsc 0；manifest 10/10；**未部署**
  - 止损清理：Grant/订阅 REVOKED、Listing UNLISTED、市场窗口关闭、`.env.prod` 恢复、节点 debug 移除、临时脚本清理
  - **宿主机核对**：镜像 `a038a1f5…` 与 `b1-tag` 一致，但**无法确认对应 `0235596`**；`/opt/eaagp/governance` 为旧 v64 源，B0 无源码归档 → **backport 暂缓**
- **P0-05.IMPL**：尚未开工（下一步）
- **P11**：UI-A/UI-B 已合；B 线 CONDITIONAL ACCEPT（UI 范围）；139 UI-A human E2E BLOCKED、UI-B 可做；140 字段映射收口（attestation health P1）；**P11-B-HUMAN-READ（item160）未排期**

## 2. 当前阻塞/风险
| 风险/阻塞 | 影响 | 需要的动作 |
|---|---|---|
| B-1 基线无法确认（a038 vs 0235596） | epoch hotfix 无法安全 backport；C-A 不能重试 | A/C/Owner 提供源码归档/build manifest，或授权以 0235596 净源受控重建 |
| P0-05.IMPL 未开工 | P0-06/LEASE-M3/P0-07/ACX-B-M3 全部等待 | B 线立即启动；PR/接口承诺同步 A/C |
| C-A BLOCKED | 准入条件未关闭；不能记 PASS | hotfix 受控发布后重试 |
| P11 139 环境未到位 | UI-B human E2E 无法执行 | Owner/环境 owner 提供 lab/integration URL/夹具 |
| item 160 未排期 | UI-A human E2E 持续 BLOCKED | B 线给排期（建议 P0-07 session-api 侧或 P0-05 后） |
| 准入剩余 R4 验收 | 不能转无条件准入 | Owner/QA 验收 R4 报告 |
| 主生产版本落差 | main v80/TD-02 vs 生产 B-1 | 受控发布计划；不能直接整包升级 |

## 3. 下一步计划（按顺序）
### P0（今天–本周）
1. **启动 P0-05.IMPL**（B 线）
   - 接口六项：Decision grant_id+epoch 可查询/审计、Grant 权威读、grantSnapshot、ActionRegistry/PolicySnapshot、撤权/旧 ALLOW 夹具、PR/窗口
   - PR 开出即同步 A/C；预计 1–2 工作日
2. **B-1 基线确认**（并行等 A/C/Owner）
   - 收到源码归档/构建记录 → 仅 backport PR #141 → 备份 → 新 tag 镜像 → 受控窗口仅重启 governance → epoch2/QMS 回归 → 失败回退旧镜像
   - 基线无法确认 → C-A 维持 BLOCKED；不做生产变更
3. **C-A 重试**（hotfix 上线后）
   - 重建 Listing/Grant/Subscription/Session/TaskRun → QMS tool → 负向/撤销 → 证据 → 关闭条件
4. **R4 验收**：Owner/QA 审阅 `r4-isolated-restore-20261221.md`；关闭准入条件
5. **RS-4 契约追认**：Architect/Owner 更新“仅作提示”措辞（A/C 已确认无阻断反对）

### P1（P0-05 后）
6. P0-06（A/C RUN，1–2 工作日；v81/v82 迁移需 Owner 批）→ P0-07 C 侧（1–2 工作日）→ LEASE-M3（约 1 工作日）→ ACX-B-M3（B 线）
7. P0-07 session-api 侧：B 线；与 **item 160** 合并评估或 P0-05 后单列
8. P11 139：环境到位当天执行；B 线夹具 `5eb6b7c` 已备
9. 140：attestation health 字段契约（P1）
10. 后续：PG16、DB audit REVOKE、TC-RUN-09 等 M2/M3 残留

## 4. 可立即给 A/C 的承诺
- P0-05 PR/分支/六项接口当天同步
- 基线确认前不部署；基线确认后仅 +12 行 backport + 受控窗口
- item 160 排期：建议 P0-07 session-api 侧（或 P0-05 后单列），需 A/C 确认
