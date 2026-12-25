# M3 门禁就绪与准入建议（2026-12-25）

- 生产：镜像 `830ec81c…`；migrations **88**（末项 v82）；health 200；5xx 0；window1 已关窗成功
- 主线：`5042b33`；C-A PASS；R4 当前状态刷新验收通过（item 184）
- 准入：**CONDITIONALLY ADMITTED**（转正式准入由 Owner 最终判定；B/A/C 不自行宣称）
- A/C 当前无在跑 worker；followups 117/161/164 由 B 12-26 起

## 1. M3 强制项（已合入/已闭环）
| 项 | 证据/状态 |
|---|---|
| P0-02 / P0-03 / P0-04 | 已合 mainline；B/C 验收在档 |
| **GAPC-P2-01** | **PR #130 / `1aeb83f` 已合**；**注记：本地 LAB 无企微 OAuth，使用合成 token**（Owner 指示补记入 M3 强制清单） |
| TD-02 | 已合 |
| P0-05 | #143 已合；ACX-B-M3 / A/C 独立验证通过 |
| P0-06 | #146 已合（v81/v82）；window1 已应用；v82 键/旧行/计数核验通过 |
| P0-07 C/B/RUN | #156 / #151 / #147 已合；联合 LAB/B 证据 13/13 + A/C M1–M10 + 交叉核对 #162；item 183 关闭 |
| item 179 | #155 已合；`GRANT_SUBJECT_MISMATCH`/DENY_ONLY；A/C 复验通过 |
| LEASE-M3 | #159 已合；item 181 关闭；503/409 映射已记录（#160/LEASE-M3 §9） |
| ACX-B-M3 | B #161 已合 `407bc56`；A/C #160/#162；证据 13/13；item 183 关闭 |
| window1 | 冻结 `407bc56`；`830ec81c`；09:43–10:02；applied=18/70/88；health/5xx/errors 0；v82 键；回滚未触发；item 176 关闭 |
| R4 | 当前刷新（backup `ab3c16b9…`、隔离恢复 32.30s）**验收通过**；item 184 关闭；3 条 digest 差异 Owner 接受为历史基线残余 |

## 2. 残余（不掩盖）
| 项 | 现状 | 影响/处理 |
|---|---|---|
| **item 182** 真实外部 QMS/ERP HTTP + 外部 RIT 节点联合 LAB | **NOT RUN**；A/C 无外部环境/证书访问权限；B 可提供脚本/隔离库；需 Owner/环境 owner 提供受控环境 + 外部 RIT 节点/证书 | 不阻断已完成的本地/独立验证；是否阻断 M3 PASS/准入由 Owner 判定；window1 后另排 |
| followups 117/161/164 | **161/164 CLOSED**（PR #164/#165；A/C 复核 PASS；2026-12-25）；**117** 代码已合、M4 节点联调跟踪 | window1 不阻断；161/164 已清；117 留 M4 |
| P11 整体 | CONDITIONAL ACCEPT（139/144/153/160/173/174/177 关闭；UI-B 列表徽标仅 DOM JSON、截图仅详情等观察在案） | 非 M3 卡；不称生产验收 |

## 3. B 线建议（供 Owner 最终判定）
### M3 门禁
- **若 Owner 接受“真实外部 QMS/ERP/RIT LAB 环境当前不可得、item182 作为明示残余后置”**：
  - 建议记为 **M3 PASS（带明示残余 item 182）**；强制卡+证据+window1+R4 已闭环，本地/独立验证覆盖完整
- **若 Owner 要求 item182 必须先完成**：
  - 建议 **HOLD M3 PASS**，待 Owner/环境 owner 提供外部环境与 RIT 节点后，由 B 出脚本、A/C 复核；item182 关闭后再判 M3
- B/A/C 不自行宣称 M3 PASS；由 Owner 在 item 141 记录最终判定

### 准入
- 当前 **CONDITIONALLY ADMITTED**；B 线建议：
  - **暂保持 CONDITIONALLY ADMITTED**，直到 Owner 记录 M3 判定 + 明确接受 item182 残余（或关闭）+ followups 117/161/164 跟踪口径；
  - 若 Owner 接受上述残余/跟踪，可在同一记录中转正式准入；B 线不自行宣告
- 已完成的可引用条件：C-A PASS（test-only；跨租户/无权限负向由 179/ACX-B-M3 覆盖）、R4 验收通过、window1 成功、QA/SEC 签字 Owner-attested、PN-11 接受 BLOCKED

## 4. 请 Owner 确认
1. **M3**：PASS（带 item182 残余）或 HOLD 待 item182？
2. **准入**：保持 CONDITIONALLY ADMITTED，或接受残余/跟踪后转正式准入？
3. **item182 外部环境**：Owner/环境 owner 是否可提供真实外部 QMS/ERP HTTP + 外部 RIT 节点/证书与窗口；若不可得，是否书面接受为残余并后置？
4. followups 117/161/164：是否作为准入后跟踪项（B 12-26 起），不阻断本次判定？

## 5. Owner 最终判定（2026-12-25）
1. **M3 门禁（item 141）：M3 PASS（带明示残余 item 182）**
   - M3 强制清单补记 **GAPC-P2-01（PR #130 / `1aeb83f`；注记：本地 LAB 无企微 OAuth，使用合成 token）**
   - 允许推进后续阶段 **M4**；**item 182 不关闭、不降级为已验证**
2. **生产准入：保持 CONDITIONALLY ADMITTED，暂不转正式/无条件准入**
   - 准入基线更新：**主线 `407bc56` / 生产镜像 `830ec81c` / migrations 88（v82）**
   - 记录：window1 关窗成功（待 A/C 只读复核归档）、R4 当前状态刷新（隔离恢复演练）验收通过（item 184 关闭；3 条历史 digest 差异已接受）、C-A PASS（test-only）、QA/SEC 签字 Owner-attested、PN-11 接受 BLOCKED
   - **未闭环 item 182 及 followups 161/164 前：保持 `MARKET_*` 关闭，不开放生产 C 类业务写入**
3. **item 182 范围/外部环境**
   - 真实外部 QMS/ERP HTTP + 外部 RIT 节点/证书受控联合 LAB：**书面接受作为 M3 残余后置，不阻断本次 M3 判定**；列为 **开启生产 `MARKET_*` / M4 退出前的硬前置门禁**；窗口由 Owner/环境 owner 另排（独立受控环境；B 出脚本/隔离库；A/C 独立复核）
   - **字面 ToolGrant（`public.tool_grant` / ADR-0010）从 item 182 剥离**：当前消费链统一走 `market_grant`；不作为 M3 阻断项，后续另立需求
4. **followups 117/161/164**
   - 不阻断本次 M3 判定；B 线 **12-26 起**启动
   - **item 161**（P0-03 审计口径）、**item 164**（P0-04 四眼/历史 `required_approver_count=1` 口径）为**准入转正及开启 `MARKET_*` 前的必关跟踪项**
   - **item 117** 归入 **M4 节点联调跟踪项**

## 7. 跟进收口（2026-12-25）
- **item 161 CLOSED**：PR #164 `96f2df1`；审计 `rolePackageId`/`selfReportedDigestRecorded=false`；A/C 复核 PASS
- **item 164 CLOSED**：②③ PR #164 `96f2df1` + ① PR #165 `904c6c9`；A/C 复核 PASS；161/164 全清
- **item 186 CLOSED**（PR #164/#165 复核完成）
- **item 117**：代码已合；M4 节点联调跟踪（真机/隔离库/PG16/真实引擎复跑；空 `evaluationRunId` 错误码 `MF_INVALID_ENTRY` vs `MF_INVALID_CONTEXT_ENTRY` M4 统一确认）
- **item 182**：真实外部 QMS/ERP/RIT 联合 LAB，仍为 **MARKET / M4 退出硬前置**；待 Owner/环境 owner 提供受控环境 → B 脚本 → A/C 复核
- **MARKET 保持关闭**；生产 `830ec81c`、migrations 88、health 200；准入 **CONDITIONALLY ADMITTED**
