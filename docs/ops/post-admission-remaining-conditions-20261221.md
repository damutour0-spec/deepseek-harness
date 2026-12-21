# 准入后剩余条件核查（2026-12-21）

- 状态：准入 **CONDITIONALLY ADMITTED**
- 24h 观测：已 PASS（A01–A06 + 24h 聚合）
- 剩余：AC8 R4、C 类样本、QA/SEC 签字原件

## 1. AC8 R4（桌面推演 + dump 可读性）
**2026-12-21 更新**：Owner 批准当前时点备份 + 隔离恢复；已完成，证据见 `docs/ops/r4-isolated-restore-20261221.md`（备份 sha `1c97134d…2911`、恢复 26s、exit 0、孤儿引用 0；3 条既有 digest 差异待评估）。状态：**证据已产出，待 Owner/QA 验收**，不自行宣称生产恢复通过。

### 已完成（只读）
| 项 | 值 |
|---|---|
| dump | `/opt/eaagp/evidence/b-1-20261210b/pre/mfg_governance-b1b-before.dump` |
| 大小 | 15,568,507 B |
| sha256 | `2a74a58ad6a515c7e788aa4492399625256785c59ccc466271fe428a178b8c3f` |
| `pg_restore -l` | **可读**；TOC 条目 **972**（`postgres:16` 容器只读挂载） |
| 生产改动 | **无**（read-only） |

### 桌面推演结论（PREPARED / 未执行生产恢复）
R4 触发：数据库损坏/灾难；步骤：
1. 停写/停路由，确认无新写入
2. 用 B0 dump 恢复到**隔离库**（先校验 sha + TOC）
3. 校验 migrations/关键表/审计/策略
4. 切换治理面到恢复库；health 200；节点重连
5. 恢复后核对 24h 指标；保留事件证据
目标 ≤60min。

### 关键缺口
- 该 dump 是 **B-1 前 B0**，不包含 12-10 起 B-1/轮换/准入后写入；直接用于生产恢复会丢失后续状态。
- **生产级 R4 前需新增当前近时备份**（post-admission dump）；否则 R4 只能作为“基线恢复”演练，不能声称可恢复当前状态。
- 需刘国良 + 黄国庆 / QA 签；B 线未代签。

## 2. C 类端到端样本
**2026-12-21 更新**：Owner 批准 C-A（附条件）；只读核查发现无指定测试租户/测试身份、0 PUBLISHED Listing/0 ACTIVE Grant → **C-A 保持 BLOCKED，已提交差距报告**（`docs/ops/owner-decisions-ca-r4-rs4-20261221.md`），未执行任何 Listing/Grant 写入。

### 生产现状（只读）
```
published_listings = 0
active_grants      = 0
sessions           = 72
leases             = 72
```
- 无 PUBLISHED Listing、无 ACTIVE Grant → 无合法业务会话/工具调用入口
- **C 类样本目前 BLOCKED**，不是环境未到位，而是**业务授权链未启用**（需 Listing/Grant/业务窗口/MKT 产品链）
- 不能用旧 session/测试夹具替代“生产 C 类真实业务样本”
- 需 Owner 决定：是否开启 MKT 产品链/发布 Listing/Grant；或接受 C 类样本在准入条件中 BLOCKED（需书面接受）

## 3. QA/SEC 签字原件
- 黄国庆/刘国良 2026-12-14 18:18 同意（Human 转达）；签字原件/截图待补
- 需黄/刘提供扫描件或截图，归档证据目录

**2026-12-21 Owner 确认关闭本条件（Human-attested）**：
- Owner 明确“关闭，我确认”
- 状态：**CLOSED（Owner-attested relay）**
- 说明：未收到签字扫描件/截图；本关闭为 Owner 对已转达同意（2026-12-14 18:18）的确认，**不伪称原件已归档**
- 审计留痕：本记录 + 2026-12-14 18:18 转达记录；如后续补到原件可追加附件

## 4. 建议
1. **C 类**：Owner 先定“是否开 Listing/Grant/业务链”；不开则书面接受 BLOCKED，不能写 PASS
2. **R4**：补当前时点备份后做真实恢复演练；当前仅完成 dump 可读性/桌面推演
3. **签字原件**：已按 Owner 确认关闭（Human-attested；原件可后补）
4. 三项关闭后 → 无条件准入评审
