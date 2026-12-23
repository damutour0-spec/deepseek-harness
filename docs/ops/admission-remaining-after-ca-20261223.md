# C-A PASS 后准入剩余项（2026-12-23）

- 当前准入：**CONDITIONALLY ADMITTED**
- 已关闭：B-1 24h/准入后 24h、证书轮换、D-10/D-14、PN-11（接受 BLOCKED）、QA/SEC 签字（Owner-attested）、RS-4、C-A（PASS，待 A/C/Owner 确认）
- 以下为**仍未关闭/待确认**项

## 1. R4（AC8）验收剩余：Owner/QA
| # | 事项 | 现状 | 需要 |
|---|---|---|---|
| R4-1 | Owner/QA 验收签字 | 证据已产出；报告明确“不自行判定生产恢复能力通过” | Owner/QA 审阅并接受 `r4-isolated-restore-20261221.md` |
| R4-2 | 3 条 digest 差异 | `rm.e3.001/rel.e3.001`、`rmf.1795404674…`、`rmf.1795404815…`；生产基线既有 | 判定：接受为历史语义差异，或另开修复卡 |
| R4-3 | 备份时效性 | `current-20261221.dump` 为 12-21 03:10Z；晚于其后的变化：C-A 测试对象（已 REVOKED/UNLISTED）、policy 20/21/22、epoch 新镜像 `eb1681d`、清理 | 若 R4 要对“当前状态”有效：重做当前备份 + 隔离恢复（或书面限定验收仅针对 12-21 快照） |
| R4-4 | 生产恢复/切换演练 | **未做**（R4 仅隔离恢复，`--network none`） | 如需验证生产灾难恢复，Owner 另批生产切换窗口；当前不宣称生产恢复已验收 |
| R4-5 | 验收范围 | 仅隔离恢复 + 一致性/孤儿检查；不含生产恢复/流量切换 | 验收结论需明确写“隔离恢复演练通过”，不等于生产恢复通过 |

## 2. C-A（PASS 后待确认）
| # | 事项 | 现状 | 需要 |
|---|---|---|---|
| CA-1 | A/C/Owner 确认 PASS 并关闭 item 166 | B 线已提交 PASS 证据/同步；item 166 Waiting | A/C/Owner 确认；item 167 已关 |
| CA-2 | **负向覆盖缺口** | 已测：撤销 Grant → Session TERMINATED → QMS MCP 401；**未测：跨租户、无权限主体**（C-A 授权原文要求三项负向；仅 tenant-a、无第二租户） | Owner 豁免（书面）或 B 线补测（需第二测试租户/无权限 subject 夹具） |
| CA-3 | 范围声明 | C-A 为测试租户/夹具，不授权生产业务使用 | 保持该声明；生产 C 类真实业务样本另行授权 |

## 3. 其他准入条件
| 项 | 状态 | 剩余 |
|---|---|---|
| QA/SEC 签字原件 | **CLOSED（Owner-attested）** | 原件/截图未归档；如后续补齐可追加，不影响关闭 |
| PN-11（企业微信 OAuth 仅客户端） | **接受 BLOCKED** | 不阻断；后续移动端/白标另开 |
| RS-4 | 已合 `7e8d5bd`；A/C 追认 | Architect/Owner 更新契约“仅作提示”措辞（文档） |
| 准入转无条件 | 未评审 | 待 R4-1/R4-2、CA-1/CA-2 明确后由 Owner 评审 |

## 4. 生产治理/基线记录（非准入阻断，但需在档）
- 生产镜像已从 B-1 `a038a1f5…` 变为 epoch hotfix `eb1681d18404…`（`deploy-governance:ca-epoch-20261223`）；旧 tag 保留 `rollback-a038-20261223`
- 新增 policy：id20 `mkt.session.ready`、id21 `mkt.session.heartbeat`、id22 `qms.tool.invoke`（均审计）
- 市场窗口已关；Grant/订阅 REVOKED；Listing UNLISTED；5xx 0；health 200；migrations 70
- 建议：将 image/policy 变化纳入准入基线/变更记录；R4 若重做备份应包含 12-23 状态

## 5. 非准入、B 线/项目剩余（供参考）
- **P0-05.IMPL**：Agent 进行中；PR 后 A/C P0-06 → P0-07 → LEASE-M3 → ACX-B-M3
- **P11**：139 等 lab 环境；item 160（P11-B-HUMAN-READ）待排期；140 attestation health P1
- 既有 M2/M3 残留：PG16、DB audit REVOKE、TC-RUN-09 等
