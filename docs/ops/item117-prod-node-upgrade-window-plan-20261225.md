# item 117 / M4-B3：生产节点 `node.win.1` 单独升级 + 真实引擎回显窗口 — 最小变更清单与回滚 runbook（DRAFT / 阶段 1 离线准备）

- 状态：**DRAFT / 12-26 14:00–18:00 CST 升级窗口已取消（Owner 2026-12-26 10:48 CST 书面选择方案 A）/ 阶段 1 已完成 A/C 最终 PASS（2026-12-26；Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/sha256 ba07f354…7aaf，item 202）/ 本 2A-1 文档观察修订 commit 待 A/C 复核 / Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；上述 2026-12-26/12-27 13:30 窗口文字保留为历史。**当前（Owner 2026-12-27 11:20 CST，决策助理 item 213 event e2979）**：旧 E-00 正式 superseded；新 E-00 已书面重签，绑定 LF1 目标包 `1.0.0-p1-26-item117-lf1` 与现网 LF1 基线 `1.0.0-p1-25-b1-lf1`，全文见 [item117-e00-stage2b-owner-authorization-20261227.md](item117-e00-stage2b-owner-authorization-20261227.md) 与 §8.3；2A-2/2A-3 已完成 A/C 最终见证 PASS WO（窗口 10:28:39–10:47:19 CST）；阶段 2B 事件驱动、前置就绪即执行（不再干等 12-28），但 **W-0..W-5 在 A/C 明确 Go 前 NOT RUN**；自实际启动起最长 4 小时，FAIL/异常/超时 fail-closed 并回滚 LF1 基线 `c1db68ad…`；真实引擎 E-05..E-09 NOT RUN；PR #177/#183/#173 OPEN/DRAFT 不合并；2B 封存前单窗排他锁 / 不合并** / **2A PASS WO；新 E-00 已签；2B 待 A/C Go；W-0..W-5 NOT RUN until Go；E-05..E-09 NOT RUN**
- 任务：Orca **item 190**（item 117 M4 节点联调的 B 侧最小变更清单 + 回滚 runbook；2026-12-26 起为阶段 1 离线准备文档轨）
- 性质：**docs-only 起草（阶段 1 仅文档修订，零节点/零生产写入）**；本 PR 不改产品代码/构建器/部署脚本/迁移/开关/配置，**不连接生产/节点、不执行部署/重启/SSH 写操作、不写生产 DB、不打开 MARKET、不重跑 P0、不启动 LAB/runner/升级窗口**；同时明确不改 PR #183 产品脚本/分支、不改 PR #173/item 182、不改 S0 原报告/原方案/原 12 个证据文件/SHA256SUMS；**2026-12-25 E-00 书面授权（event `e2500`，绑定旧目标 `ed05033`/`1.0.0-p1-26-item117`/旧 zip `3eea21b2…`）已 superseded**（见 §8）；新 E-00 已于 **2026-12-27 11:20 CST（item 213 event e2979）书面重签**（见 [item117-e00-stage2b-owner-authorization-20261227.md](item117-e00-stage2b-owner-authorization-20261227.md)；§8.2 草案保留为历史）；阶段 1 A/C 最终 PASS 已获，但 Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据），未授权目标升级包部署/W-0..W-5/新 E-00；目标包与基线包 `C1 LF1` 新冻结身份见 §2.3（本地隔离构建 + PR #183 CI 交叉复算；**未发布/未部署**）；全部生产执行步骤当前仍 **NOT RUN**；**2A PASS WO；新 E-00 已签（item 213 e2979）；阶段 2B 待 A/C Go；W-0..W-5 与 E-05..E-09 仍 NOT RUN；PR 保持 OPEN/DRAFT 不合并**
- 角色：**B/ops** 执行与回滚负责（按 §4.4 失败判定/5-10-15 分钟时限/停止范围/证据保留）；**A/C** 只读见证与 M4-B3 对账（E-12/E-14；manager agent 2 + 必要时一名只读复核 worker）；**Owner** 决策与授权（旧 E-00 已 superseded；新 E-00 已于 2026-12-27 11:20 CST item 213 event e2979 书面重签，W-0..W-5 仍须 A/C Go 后才执行）；真实引擎（RAGFlow/ContextForge）入口/凭据由**环境 owner 通过安全渠道交付（A/C 无凭据）**，当前未交付继续 **NOT RUN**；回滚负责人为 B/ops
- 关系：本窗口独立于 **item 182 外部 QMS/ERP/RIT 联合 LAB**（`docs/ops/item182-external-lab-plan-20261225.md`），**不触碰 item 182 隔离栈/证据/PR #173**，不把本窗口结果当作 item 182 证据
- 关系（补充引用）：**item 191**（item 182 外部 LAB / MARKET·M4 硬前置，独立于本窗口）；**PR #168**（已合并基线 merge `bdbc95793c52b16835eb03fcee88417a2fabf09f`；M4 B1/B2 验收矩阵草案 `docs/ops/m4-b1b2-matrix-20261225.md`，A/C 终核 PASS WITH OBSERVATIONS，DRAFT 基线，不称 M4 PASS）；**PR #178**（已合并 `ed05033a66843f471a412734c3a085280289a6af`；item 201 `context.provider.v1` 心跳能力声明）；**PR #183**（产品轨阶段 1 离线准备：https://github.com/damutour0-spec/deepseek-harness/pull/183；DRAFT/OPEN；分支 `damutour0-spec/item117-lf-refreeze-20261226`；**最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`**；9 个线性普通提交、累计 diff **13 个阶段 1 离线文件**（A/C 事实更正：含新增 fail-closed 测试与 workflow 变更）；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） **PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）**；Stage1 最终 PASS（Track1 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/sha256 ba07f354…7aaf，item 202）；C1 LF 重冻结 + 受控部署脚本；受控脚本未执行/未合并）
- 仓库基线：目标源 commit = **`ed05033a66843f471a412734c3a085280289a6af`**（PR #178 merge，2026-12-25T07:17:22Z）；基线源 commit = **`00dc6248a4fbf95118be20725e2688b982a9b3e0`**（旧 `1.0.0-p1-25-b1` 源）；C1 LF1 目标/基线分别从上述两 commit 的隔离净源 worktree 重建（`1.0.0-p1-26-item117-lf1` / `1.0.0-p1-25-b1-lf1`），不随 `origin/feat/eaagp001-ontology-skill` tip 变更；旧 `1.0.0-p1-26-item117`（`3eea21b2…`）与旧 `1.0.0-p1-25-b1`（`da353ff1…`）标 **superseded** 保留历史/回滚点
- 既有证据：**S0 只读根因调查（2026-12-26，本地隔离工作区证据，未提交 git/PR）**与 A/C 只读复核 **PASS WITH OBSERVATIONS（WO）**（两处措辞更正已并入本文 §2.2；本地独立附注 `S0-REVIEW-ADDENDUM-20261226.md`；原报告/方案/12 文件与 SHA256SUMS 未改）；隔离 LAB PR #171（merge `822ff75f54c89a5f219e75298c516a2eb9ddc91f`）**15 PASS / 0 FAIL / 7 NOT RUN**；A/C 逐项互核 PR #175（@`70faca0`，merge `12212f9`）**PASS**。以上仅为**只读调查/隔离 LAB** 证据，不代表生产节点已恢复/升级或真实引擎已验证
- A/C 评审意见已并入本 DRAFT：`msg_2581d0ece030` + `msg_80b6ec240b10` + `msg_d0de87905146` + `msg_1fef328fc3bb` + `msg_b54c45502605`；**2026-12-26 新决策**：Owner 2026-12-26 10:48 CST 取消 12-26 升级窗口并仅授权严格只读 S0 调查；Owner 2026-12-26 11:21 CST 书面定案（经决策助理）：阶段 1 仅离线准备，采纳 C1 统一 LF 重冻结 + 严格 raw 基线 + 受控部署脚本 + 唯一规范任务 + S0-4 方案 1；A/C 对 S0 复核 PASS WO（两处小措辞更正见 §2.2）；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） **PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭；PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002…`，9 个线性普通提交、累计 diff 13 个阶段 1 离线文件）**。阶段 1 A/C 最终 PASS 已获（2026-12-26；Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/sha256 ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 为非阻断文档修订，待 A/C 复核；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权部署目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）或 W-0..W-5 升级窗口；新 E-00 未签；真实引擎 NOT RUN；item 182 12-27 09:00–12:00 CST 独立不受影响；item 117 未验证/非 M4 PASS/准入；**全部执行项仍 DRAFT/NOT RUN，未执行、不合并**
- **A/C 2A-1(b) 最终复核 PASS / PR #177 QA / 2A-2 顺延状态（2026-12-26 最新；B 同步）**：① **Stage1 R2 归属恢复**：A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md（12,518 B/sha256 ba07f354…7aaf，item 202）复核对象为 Track1 PR #183 @4e3b1402（4 个线性普通提交）/Track2 PR #177 @fb94ac6（PASS WO/PASS），不绑定后续 head；② **A/C 2A-1(b) DSH 复核历史**：@cd5a2491 初评 PASS WO；@1bb8baea WO 收口复评需补/修复中；**@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改；非阻断观察 TASK-RESIDENT-CASE raw log 文件名大小写冲突/rollback taskName 大小写未单列测试已记录）**；PR #183 最终 head f86fd002（B 同步；9 个线性普通提交/13 文件；CI 6 checks 全绿/CLEAN；r2 31/31、51 行封存；Windows fail-closed 23 pass/0 fail/0 skipped；README 31/31/9485 tokens）；**2A-1 整体最终 PASS/准入/已验证/合并仍不得声称（2A-1(a) PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS）**；③ A/C 2A-1(a) Grok QA 2 项（Stage1 R2 归属恢复；plan 单测 46/46 与证据 SHA256SUMS 51 行区分，历史 48 行→当前 51 行演进已标注）与观察项（Owner 2026-12-26 15:16 CST item 210 event e2850 已确认 2A-2/2A-3 顺延窗口 **2026-12-27 13:30–18:00 CST**，范围仍为 14:28 e2789，2A-1 最终 PASS 前不启动；witness PENDING/受控脚本历史 PENDING A/C REVIEW 事实保留；值已统一为 f86fd002 最终值）已在本 PR #177 commit 修复；PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 2A-1(a) Grok QA 报告 11,251 B/sha 4cf8a367…1be6a0。
- **终局收口指针（2026-12-27 13:20 CST，item 215 event e3040；不改写下列历史段落）**：阶段 2A/2B 实跑结果、封存哈希、PR #183 已合并与 72h 保留边界见 [item117-stage2a-stage2b-final-closure-20261227.md](item117-stage2a-stage2b-final-closure-20261227.md)。下文仍保留 11:20 授权时点原文。
- **E-00 授权状态**：**旧 E-00（2026-12-25 event `e2500`，绑定 `ed05033`/`1.0.0-p1-26-item117`/`3eea21b2…` 与旧基线）已正式 superseded/作废，不可执行**。**新 E-00 已于 Owner 2026-12-27 11:20 CST、决策助理 item 213 event e2979 书面重签**，绑定 LF1 目标包 `1.0.0-p1-26-item117-lf1`（zip sha256 `782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0`，211,043 B，72 文件）与现网 LF1 基线 `1.0.0-p1-25-b1-lf1`（zip sha256 `c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630`）。全文见 [item117-e00-stage2b-owner-authorization-20261227.md](item117-e00-stage2b-owner-authorization-20261227.md) 与 §8.3。2026-12-26 14:28 item 208 event e2789 / 15:16 item 210 event e2850 的 2A-1/2A-2/2A-3 授权保留为历史；2A-2/2A-3 已完成 A/C 最终见证 PASS WO（窗口 10:28:39–10:47:19 CST）。阶段 2B 为事件驱动：B 完成本记录与开窗前预检并获 **A/C 明确 Go 后即刻启动**；自实际启动起最长 4 小时；FAIL/校验异常/超时 fail-closed 并回滚 LF1 基线。**W-0..W-5 在 Go 前 NOT RUN**。真实引擎 E-05..E-09 NOT RUN。PR #177/#183/#173 保持 OPEN/DRAFT 不合并。2B 封存前单窗排他锁：严禁在远端 `10.0.6.185` 执行 item 182 的 05c 远端目录构建、重冻结、G1 或 LAB。
- **明确不声称**：不称 item 117 已验证、不称 M4 PASS、不称准入转正、不称 item 182 已验证、不称生产节点已恢复/升级、不称 S0 已修复、不称节点任务/配置/信任库已变更、不称已重跑 P0、不称真实引擎/mTLS/外部 RIT 已完成、不称本 2A-1 文档观察修订 commit 已获 A/C 复核、不称目标升级窗口已授权/2A 已执行（Stage1 PASS 仅按 A/C 报告范围；详见 §7）

## 0. 关键事实核对（只读；生产侧为文档既有记录，本任务未复核）

| 项 | 核实到的事实 | 来源/边界 |
|---|---|---|
| PR #164 合并提交 | `96f2df1e9255bec294058166f5490fdac75a71df`（Merge PR #164，2026-12-25T03:24:04Z）；其提交 `8e6f339ded3bf1d59b3838223d28860dca64227c` 修改 `node-agent/session-protocol.mjs` 与 `node-agent/test/knowledge-reference.test.mjs`（另含 item 161/164 治理改动） | `git show 96f2df1` / `git show 8e6f339`（仓库只读核对） |
| PR #166 合并提交 | `4311dd9a2e06a1160b6101c082eb2fc61c4391f0`（Merge PR #166，2026-12-25T04:49:39Z）；其提交 `cd4ee0ea39858015d957678b80b7efc05fa741b7` 将空/空白 `evaluationRunId` 统一为 `MF_INVALID_CONTEXT_ENTRY`，并补 M4 启动计划与 item 182 外部 LAB 计划 | 同上 |
| 主线包含关系 | `96f2df1`、`4311dd9`、`bdbc957`、`ed05033` 均为当前主线祖先（核对时 tip `e035c6a`；冻结目标 `ed05033`）；`node-agent/session-protocol.mjs` 含 CONTEXT metadata 白名单 `verificationDigest` / `evaluationRunId` 及 `MF_INVALID_CONTEXT_ENTRY` / `MF_BAD_DIGEST` 校验；`node-agent/node-agent.mjs` 含三能力声明 `ontology.artifact.v1`/`knowledge.reference.v1`/`context.provider.v1` | 源码只读核对（`git fetch` 后核对 tip、冻结 commit 与 `node-agent` 子树 `65ebbed…`） |
| 生产 `node.win.1` 现状（**2026-12-26 S0 严格只读调查结论；待Owner 2A-2 独立节点维护窗口与 P0 重跑复核**） | 节点自 **2026-12-25T03:26:39Z** 起离线：活动任务 `MfgDshNodeAgentResident` 默认 `ExecutionTimeLimit=PT72H` 到期被 Task Scheduler 终止（LastTaskResult `267014`/`0x41306`；主日志止于 03:26:39.156Z，supervisor-start 锚点 **72.0012h**，按 LastRunTime `2026-12-22T03:26:34Z` 为 **72.00143h**）。两 SYSTEM 任务共存且均 Ready：`MfgDshNodeAgentResident`（SYSTEM/Limited，Logon+Boot，默认 PT72H、电池停、RestartCount=0）与 `MfgDshNodeAgentSystem`（SYSTEM/Highest，Boot-only，PT0S，RestartOnFailure 3×PT1M，电池允许；开机竞争返回 1）。文件层面：`node-agent` 32/32 CRLF raw 匹配旧 `1.0.0-p1-25-b1`，`bundles` MANIFEST **40 文件 40/40** LF 归一化一致，另有 **2 个非 MANIFEST 测试文件（共 42 文件）**；严格 raw 仅 **32/72**（node-agent 32/32 + bundles 0/40；旧 `p1-25-b1` manifest 下）。配置：`RESIDENT_CONFIG` 指向受限 `resident.env`；该文件缺 `SESSION_PROTOCOL_ENABLED` 与 `SESSION_TRUSTED_PUBLIC_KEYS_FILE`，`config.env` 含 `SESSION_PROTOCOL_ENABLED` 与 inline `SESSION_TRUSTED_PUBLIC_KEYS`（无 `_FILE`），节点不存在 session 信任库 JSON 文件。`SESSION_PENDING_ROUTE=nodes`；安装根 `C:\eaagp\node-agent`、bundle 根 `C:\eaagp\bundles`；包内 `node-agent/package.json` 仍标 `1.0.0-p1-24`（既有标注差异，不作判据） | 本地 S0 只读证据（未提交 git/PR）+ `docs/ops/b-1-deploy-package.md`、`docs/ops/b-1-node-side-ops-card.md`、`docs/ops/node-restore-node-win-1-card.md`。**阶段 1 离线未连接节点/生产、未重跑 P0；Stage1 最终 PASS 已获；Owner 2A 授权 2A-1/2A-2（独立节点维护：2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据） 另行执行/待 A/C 见证，目标升级窗口未授权/新 E-00 未签** |
| S0 根因与 Owner 2026-12-26 定案 | S0-1 72h 时限终止未恢复；S0-2 双 SYSTEM 任务共存（MATCH_COUNT=2 歧义）；S0-3 构建侧无 EOL 规范化（CRLF）叠加部署脚本未复制 `bundles`，现网 bundles 为更早 LF 残留下混合状态；S0-4 配置分源（`resident.env` 缺两键、`config.env` inline 兜底）与较宽 ACL/BOM；S0-5 治理面未变。**Owner 定案**：① 唯一规范任务保留 `MfgDshNodeAgentSystem`（SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许）；后续维护窗口先备份 XML 再禁用（不删）`MfgDshNodeAgentResident`；不新增 Logon 触发；P0/本文显式过滤 Disabled 遗留任务并记录；`install-resident-task.cmd` 标遗留禁运行，`install-system-task.cmd` 按导出 XML/修订脚本（需显式 `/INSTALL`，RECONSTRUCTED/PENDING A/C REVIEW）；② S0-3 采用 **C1 统一 LF 重冻结 + 严格 raw 基线**（新身份见 §2.3；旧身份 superseded）；③ S0-4 采用**方案 1**（`_FILE` 优先 + 受限信任库文件 + 维护窗口补两键；升级窗口仍零配置变更）；④ 真实引擎凭据未交付继续 NOT RUN（E-05..E-09 NOT RUN）；⑤ 阶段 1 仅离线准备；Stage1 最终 PASS 已获；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据），当时未授权目标升级包部署/W-0..W-5 且新 E-00 未签（2026-12-26 历史；当前新 E-00 已签、2B 待 A/C Go，见 §8.3） | 本地 S0 证据 `S0-ROOTCAUSE-REPORT-20261226.md`/`S0-MINIMAL-REMEDIATION-PLAN-20261226.md`（未提交、未改）；A/C 只读复核 PASS WITH OBSERVATIONS（两处措辞更正见 §2.2）；Owner 2026-12-26 10:48/11:21 CST 定案（经决策助理） |
| 生产治理面既有基线（文档记录） | 镜像 `deploy-governance:window1-407bc56-20261225` = `sha256:830ec81c…`；migrations 88（v82）；health 200；`MARKET_*` 关闭/absent；`AUTHZ_PEP_MODE` unset；`RUNTIME_IDENTITY_MODE=enforce`；节点 epoch=2；ACTIVE Grant 0 / PUBLISHED Listing 0 / live Session 0 / in-flight 0 | `docs/ops/handover-20261225.md`、`docs/ops/admission-baseline-20261225.md`（交接时只读基线；窗口前复核） |
| 治理面 CONTEXT 契约现状 | 生产镜像基线 `407bc56` 的 `governance/src/delivery/session-manifest.ts` 已包含 CONTEXT metadata 白名单 `verificationDigest` / `evaluationRunId` 及校验；本窗口**不需要部署/重启治理面** | `git grep 407bc56 -- governance/src/delivery/session-manifest.ts` |
| item 117 代码现状 | `node-agent/session-protocol.mjs` CONTEXT 白名单含 `verificationDigest`、`evaluationRunId`；非法 digest → `MF_BAD_DIGEST`；空/空白 `evaluationRunId` → `MF_INVALID_CONTEXT_ENTRY`；未知键仍丢弃；`materialized=false` / `registered=true` / 不落正文语义未变；隔离单测 37/37 PASS | 源码 + `docs/ops/item117-context-node-metadata-20261225.md` |
| 目标包相对现网包的产品差异 | 从 `00dc6248a4fbf95118be20725e2688b982a9b3e0`（p1-25-b1）到冻结目标 `ed05033` 的 `node-agent/` 变更（16 文件，`bundles/` 无差异）：`node-agent.mjs`、`session-client.mjs`、`session-protocol.mjs`、`session-ready.mjs`、`README.md` + 测试；含 R4-01 E-02 外层副本一致性加固、ONTOLOGY artifact digest 辅助、item 117 CONTEXT metadata 与错误码统一、**PR #178 三能力声明（含 `context.provider.v1`）** | `git diff --stat 00dc624 ed05033 -- node-agent bundles`（16 files changed，1435 insertions/136 deletions） |
| 目标包冻结（**C1 LF1，2026-12-26 离线重冻结；Stage1 PASS；新 E-00 已签；W-0..W-5 待 A/C Go；未发布/未部署**） | 目标源 commit **`ed05033a66843f471a412734c3a085280289a6af`**（PR #178 merge）；隔离净源 worktree 重建；包 **`1.0.0-p1-26-item117-lf1`**，zip sha256 **`782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0`**，**211,043 B**，72 文件（node-agent 32 + bundles 40），总字节 515,237；`verify-node-pkg` **15/15 PASS**、secret scan 0、`node --check` 5/5、受影响单测 **46/46**、72/72 全 LF/0 CRLF；详见 §2.3。**旧目标 `1.0.0-p1-26-item117`（`3eea21b2…`/212,006 B/`5e4f42e8…`）标 superseded，保留历史/回滚点、不覆盖旧记录** | 冻结证据写入 PR #177 §2.3/E-02（草案）；构建器/CI 见 PR #183 **最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002…`**（DRAFT/OPEN；9 个线性普通提交/累计 diff 13 个阶段 1 离线文件；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）；A/C 2A-1(b) 初评 PASS WO @cd5a2491；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；Stage1 PASS；受控脚本未执行；CI 6 job 全绿）；最终报告 `REPORT.md` 29,532 B/`598fc6b6…`、证据 `SHA256SUMS` 5,130 B/`07e853c5…`、受控脚本最终哈希见 §2.3/§2.5.1；制品保存在本地隔离临时路径（未入库/未发布/未连接生产）；Stage1 PASS 已获；目标升级包部署未授权（Owner 2A 授权 2A-2 独立节点维护（S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）），新 E-00 未签 |
| 基线包冻结（**C1 LF1，2026-12-26 离线重冻结；待维护窗口安装，当前 NOT RUN**） | 基线源 commit **`00dc6248a4fbf95118be20725e2688b982a9b3e0`**；包 **`1.0.0-p1-25-b1-lf1`**，zip sha256 **`c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630`**，**206,373 B**，72 文件，总字节 499,505；`verify-node-pkg` 15/15 PASS、secret scan 0、72/72 全 LF/0 CRLF；见 §2.3。**旧基线 `1.0.0-p1-25-b1`（`da353ff1…`/207,318 B/`8e97ac33…`）标 superseded，保留历史/回滚点、不覆盖** | 用于 C1 基线修复路径（Owner 2A-2 独立节点维护窗口安装并校验 raw 72/72）；未安装/未在节点验证；详见 §2.3/§2.4 |
| Owner E-00 书面授权与窗口（**旧授权 superseded / 新 E-00 已于 2026-12-27 11:20 CST item 213 e2979 书面重签；2B 待 A/C Go**） | **旧 E-00**：Owner 2026-12-25 在 Orca item 190 书面选择「书面授权执行（按冻结记录 `ed05033` / `1.0.0-p1-26-item117`）」（event `e2500`；窗口 12-26 14:00–18:00 CST）；**已因 2026-12-26 10:48 取消窗口及 C1 LF1 重冻结而 superseded，不可执行**。**2026-12-26 草案（历史，保留）**：当时新 E-00 未签；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2，2A-2/2A-3 顺延窗口由 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST（范围仍 e2789）。**当前新 E-00（2026-12-27 11:20 CST item 213 event e2979，已签）**：绑定 LF1 目标包与现网 LF1 基线；2A 已 PASS WO；阶段 2B 在 A/C Go 后即刻启动（4 小时截止，fail-closed 回滚 `c1db68ad…`）；W-0..W-5 在 Go 前 NOT RUN。详见 [item117-e00-stage2b-owner-authorization-20261227.md](item117-e00-stage2b-owner-authorization-20261227.md) 与 §8.3。范围仍含 node.win.1 node-agent 升级 + 真实引擎回显验证；不含 §2.6 测试 Session/Manifest/Lease、不含 RIT 生命周期变更/撤销、不写生产 DB/不改 schema、`MARKET_*` 关闭、`AUTHZ_PEP_MODE` 不放开 | Owner 2026-12-26 10:48 取消 12-26 窗口并仅授权只读 S0 调查；Owner 2026-12-26 11:21 书面定案阶段 1 仅离线准备（经决策助理）；**新 E-00 已签；2A PASS WO；2B 待 A/C Go；W-0..W-5 与真实引擎 E-05..E-09 NOT RUN；不称已验证/M4 PASS/准入** |
| **能力声明（已合入并冻结）** | PR #178 已合并为 `ed05033a66843f471a412734c3a085280289a6af`，冻结目标包 `NODE_CAPABILITIES` = **`['ontology.artifact.v1', 'knowledge.reference.v1', 'context.provider.v1']`**（三能力），心跳 `POST /api/v1/nodes/:id/heartbeat` 应回显三能力；旧现网 p1-25-b1 仅两能力（`ontology.artifact.v1`、`knowledge.reference.v1`）。升级后若未上报 `context.provider.v1`，真机 CONTEXT 回显仍 **BLOCKED/NOT RUN** 且按失败/回滚处理；不采用节点注册/配置声明或改生产 DB 绕过 | `ed05033:node-agent/node-agent.mjs`（NODE_CAPABILITIES）、`governance/src/delivery/capabilities.ts`、`governance/src/delivery/session-manifest.ts`；PR #178 合并证据 |
| 真实引擎现状与 A/C 边界 | RAGFlow remote adapter 有配置口径（`RAGFLOW_MODE=remote`、`RAGFLOW_BASE_URL`、SecretRef、`RAGFLOW_PROVIDER_REF`），但 CONTEXT 真实引擎回显 **NOT RUN**；ContextForge 为可选 Adapter 占位，`CONTEXT_FORGE_ADAPTER_MODE` 默认 disabled，配置后仍返回 `503 CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED`（零网络），**未实现远端**，本窗口不可验收。**A/C 无入口/凭据/可用性信息**；入口/凭据由**环境 owner 通过安全渠道提供**（不入库/不进聊天）；窗口前未提供或不可用 → 真实引擎项明确 **NOT RUN**，**不阻断节点升级/回显验证** | `docs/ops/p1-13-ragflow-remote-runbook.md`、`governance/src/context/context-forge-adapter.ts`、`governance/src/context/context-ragflow-provider.ts`、A/C 回复 `msg_2581d0ece030` 与后续 A/C 审阅 |
| 关联已合并基线 | PR #168 已合并 `bdbc95793c52b16835eb03fcee88417a2fabf09f`（M4 B1/B2 验收矩阵草案 `docs/ops/m4-b1b2-matrix-20261225.md`；A/C 终核 PASS WITH OBSERVATIONS；DRAFT 基线，不称 M4 PASS）；item 191（item 182 外部 LAB / MARKET·M4 硬前置，独立） | 主线 commit / 仓库文档；仅引用关系，不扩大本窗口范围 |

## 1. 范围与边界

### 1.1 在范围内（**阶段 1 已完成 A/C 最终 PASS；Owner 2A 仅授权 2A-1/2A-2（独立节点维护：2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；新 E-00 已签；W-0..W-5 待 A/C Go，Go 前全部 NOT RUN**）

1. **仅 `node.win.1` 单节点** `node-agent` 包升级（含 `C:\eaagp\node-agent` 运行时文件替换与 resident 重启）；不涉及其他节点。
2. **变更前只读基线**：health、节点包版本/关键文件摘要、计划任务/进程、配置键存在性（不打印值）、节点心跳/attestation、治理面 `MARKET_*` 保持关闭；只读。
3. **升级后只读验收**：节点 health/心跳、版本/标记、RIT/mTLS 日志与 attestation；CONTEXT metadata 回显与错误码的**受控验证**（前提见 §3 与 §6）。
4. **真实引擎回显（可排附加项）**：仅在**环境 owner 通过安全渠道提供入口/凭据/可用性**并由 Owner 明确授权的前提下，验证真实 RAGFlow（及如已具备的 ContextForge）相关 CONTEXT 回显；A/C 无凭据。窗口前未提供或不可用 → 真实引擎项如实 **NOT RUN**，**不阻断节点升级与 CONTEXT metadata 回显验证**（受控/隔离证据或窗口可得范围内），不得用 mock/隔离夹具结果冒充真实引擎验证。
5. **证据与回滚**：脱敏证据归档；回滚点/备份保留；必要时按 §4 回滚。
6. **见证**：A/C 只读见证；B/ops 执行与回滚，责任分离。
7. **阶段 1 已完成 A/C 最终 PASS（2026-12-26）**：文档轨 PR #177 @fb94ac6 = PASS；产品轨 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/sha256 ba07f354…7aaf，item 202；本 2A-1 文档修订待 A/C 复核；Owner 2A 授权仅 2A-1/2A-2（独立节点维护：2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据），未授权目标升级包部署/W-0..W-5/新 E-00；**零节点写入、零生产写入**；12-26 升级窗口已取消。

### 1.2 明确不在范围内（硬边界）

1. **`MARKET` 保持关闭**：不设置、不修改、不开启任何 `MARKET_*`（`MARKET_LISTING_ENABLED` / `MARKET_GRANT_ENABLED` / `MARKET_APPLICATION_ENABLED` 等保持 absent）；不开放生产 C 类业务写入；不重开 C-A/MARKET 窗口。
2. **不改生产 DB / 不写 SQL / 不改 schema / 不跑迁移**：本窗口不做任何人为 DB 写入、DDL、迁移或夹具造数。**说明**：节点 resident/agent 既有正常运行会继续写心跳、attestation 续期、`enrollment-tokens` 等运行态行（现网既有行为，非本窗口新增写入）；窗口前须向 A/C 见证说明，不将其计为业务写入。只读查询（SELECT/只读接口）需 Owner/ops 授权并全程留证；本计划不含 SQL 写。
3. **不动生产容器/治理面**：不部署、不重启、不修改 `deploy-governance-1` / `deploy-postgres-1` / `deploy-caddy-1` / `.env.prod` / compose / Caddy / policy / 迁移；除节点主机的 `node-agent`/`bundles` 文件替换与 resident 计划任务重启外，不改动生产主机其他内容。
   - **不执行 RIT 撤销 / revocation epoch bump**：本窗口仅只读采集 RIT 签发/TTL/续期事实；RIT 撤销移出本窗口（另批窗口或归 item 182），不改治理面/DB。
4. **不碰 item 182 隔离栈**：不启动、不修改、不复用 item 182 的隔离 LAB 环境/脚本/数据；不把 item 182 栈状态纳入本窗口。
5. **不写产品代码/迁移/开关**：本 PR 与窗口执行均不改 `governance/**`、`node-agent/**` 产品源码（目标包来自已合并主线 commit；如需产品改动另开 PR 并重新审阅）。
6. **配置不变更**：不改 `config.env` / `resident.env` 的任何键值（§2.4）；若窗口前只读复核发现必需键缺失，**停止并重新报批**，不在本窗口夹带配置变更。
7. **凭据不入库/不打印/不落盘到证据**：token、JWT、私钥、证书私钥、`resident.env` 全文、Authorization 头、真实 nonce/签名原值不得进入仓库、聊天、工单或证据包。
8. **不 force / rebase / amend 既有历史**；不自行合并 PR。
9. **不称 M4 PASS / 不称准入 / 不称 item 182 已验证**（§7）。
10. **阶段 1 不触碰节点/生产/10.0.6.185**：不重跑 P0、不启动 LAB/runner/升级窗口、不执行部署/任务/配置/信任库变更；不改 PR #183 产品脚本/分支、不改 PR #173/item 182、不改 S0 原报告/方案/原 12 证据文件/SHA256SUMS。

### 1.3 角色与授权

| 角色 | 职责 |
|---|---|
| Owner | 2026-12-25 旧 E-00 已 superseded；2026-12-26 10:48 取消 12-26 窗口；2026-12-26 11:21 书面定案阶段 1 仅离线准备（经决策助理）；阶段 1 A/C 最终 PASS 已获；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包部署/W-0..W-5/新 E-00；后续目标升级窗口/新 E-00 须另行书面授权；确认真实引擎凭据/可用性；最终判定；**当前无有效 E-00；目标升级步骤未授权；2A-1/2A-2/2A-3 另行执行/待 A/C 见证** |
| B/ops | 执行前只读基线、备份、替换、重启、只读验收、回滚；回传脱敏事实 |
| A/C | 只读见证；独立复核证据；M4-B3 逐项对账；不代签、不执行 |
| RUN | 确认 M4-B3 对账口径与是否需要 DSH 真实激活证据（本窗口默认不含 DSH 真实激活/PEP 真机） |

## 2. 最小变更清单（**阶段 1 已完成 A/C 最终 PASS；Owner 2A 仅授权 2A-1/2A-2 独立节点维护（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；新 E-00 已签；W-0..W-5 待 A/C Go，Go 前全部 NOT RUN**）

### 2.1 变更前只读基线（窗口前 P0；只读，不打印秘密值；**须在另行授权的节点维护窗口完成 S0 修复、并获重跑 P0 授权后执行；当前 NOT RUN**）

**目标**：在动任何文件前确认现网节点与文档基线一致；任一不符 → **S0 停止**，不开窗，重新报批。**本 P0 已按 2026-12-26 Owner 定案更新**：唯一规范任务 `MfgDshNodeAgentSystem`、显式过滤并记录 Disabled 遗留任务 `MfgDshNodeAgentResident`（避免 MATCH_COUNT=2 歧义）；期望基线包 `1.0.0-p1-25-b1-lf1`（C1 LF 重冻结，严格 raw 72/72）；配置采用 S0-4 方案 1（`_FILE` 优先、受限信任库文件、`SESSION_PROTOCOL_ENABLED=true`、`SESSION_TRUSTED_PUBLIC_KEYS_FILE` 绝对路径、ACL/JSON/key 名校验、卫生项）。**当前节点尚未做任何修复，本 P0 不得在阶段 1 重跑**。

只读核对（在 `node.win.1` 管理员 PowerShell；不修改节点程序/配置/DB、不重启，仅向证据目录写脱敏文本；**不打印 `resident.env`/`config.env` 的值**）：

```powershell
$ErrorActionPreference = 'Stop'
$E = 'C:\eaagp\evidence\item117-node-WINDOW'   # 窗口前把 WINDOW 替换为实际窗口标识并创建；仅存脱敏文本
$opsAccount = 'WINDOW-OPS-ACCOUNT'   # 窗口前填 B/ops 运行账户（DOMAIN\user；即明确指定的节点本机 ops/交互账户）；证据目录/备份目录/信任库只读授权使用同一账户
if ($opsAccount -like 'WINDOW-*' -or [string]::IsNullOrWhiteSpace($opsAccount) -or $opsAccount -notmatch '^[^\\]+\\.+$' -or $opsAccount -match '\*') { throw 'P0_OPS_ACCOUNT_NOT_SET_OR_INVALID' }
if ($opsAccount -match '(?i)^(BUILTIN\\)?(Users|Authenticated Users|Everyone)$' -or $opsAccount -match '(?i)^(NT AUTHORITY\\SYSTEM|BUILTIN\\Administrators)$') { throw 'P0_OPS_ACCOUNT_FORBIDDEN' }
try { $ntAccount = New-Object System.Security.Principal.NTAccount -ArgumentList $opsAccount; $null = $ntAccount.Translate([System.Security.Principal.SecurityIdentifier]) } catch { throw 'P0_OPS_ACCOUNT_UNRESOLVED' }
New-Item -ItemType Directory -Force $E | Out-Null
# 独立证据目录 ACL 收缩（与 §2.7/§5.2 配套）：禁用继承，仅当前 ops SID（$opsAccount）可读写；校验无其他主体
icacls $E /inheritance:r /grant "${opsAccount}:(OI)(CI)F" | Out-Null
$extraEvidenceAcl = @((Get-Acl -LiteralPath $E).Access | Where-Object { $_.IdentityReference.Value -ne $opsAccount })
if ($extraEvidenceAcl.Count -gt 0) { throw "P0_EVIDENCE_ACL_EXTRA=$($extraEvidenceAcl.IdentityReference.Value -join ',')" }
(Get-Acl -LiteralPath $E).Access | Select-Object IdentityReference,FileSystemRights,IsInherited |
  Out-String | Tee-Object "$E\p0-evidence-acl.txt"

# 1) 计划任务/进程（只读；显式过滤 Disabled 遗留任务并记录，避免 MATCH_COUNT=2 歧义）
$allTasks = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' } | Sort-Object TaskName)
$allTasks | Select-Object TaskName,State | Tee-Object "$E\p0-tasks.txt"
$allTasks | ForEach-Object { ($_ | Select-Object TaskName,State,@{n='Principal';e={$_.Principal.UserId}},@{n='RunLevel';e={$_.Principal.RunLevel}},@{n='Action';e={$_.Actions.Execute + ' ' + $_.Actions.Arguments}},@{n='Trigger';e={($_.Triggers | ForEach-Object CimClass.CimClassName) -join ','}},@{n='ExecutionTimeLimit';e={$_.Settings.ExecutionTimeLimit}},@{n='RestartCount';e={$_.Settings.RestartCount}},@{n='RestartInterval';e={$_.Settings.RestartInterval}},@{n='DisallowStartIfOnBatteries';e={$_.Settings.DisallowStartIfOnBatteries}},@{n='StopIfGoingOnBatteries';e={$_.Settings.StopIfGoingOnBatteries}}) } |
  Format-List | Out-String | Tee-Object "$E\p0-task-detail.txt"
# 唯一规范任务：MfgDshNodeAgentSystem（SYSTEM/Highest、仅 Boot 触发、PT0S、RestartOnFailure 3×PT1M、电池允许）
# 遗留任务：MfgDshNodeAgentResident 必须已由维护窗口备份 XML 后禁用（不删除）；不得新增 Logon 触发
$canonicalTask = @($allTasks | Where-Object { $_.TaskName -eq 'MfgDshNodeAgentSystem' })
$legacyTask = @($allTasks | Where-Object { $_.TaskName -eq 'MfgDshNodeAgentResident' })
$enabledTasks = @($allTasks | Where-Object { $_.State -ne 'Disabled' })
if ($canonicalTask.Count -ne 1) { throw "P0_CANONICAL_TASK_COUNT=$($canonicalTask.Count)" }
if ($legacyTask.Count -gt 1) { throw "P0_LEGACY_TASK_COUNT=$($legacyTask.Count)" }
if ($legacyTask.Count -eq 1 -and $legacyTask[0].State -ne 'Disabled') { throw "P0_LEGACY_TASK_NOT_DISABLED=$($legacyTask[0].State)" }
if ($enabledTasks.Count -ne 1 -or $enabledTasks[0].TaskName -ne 'MfgDshNodeAgentSystem') { throw "P0_ENABLED_TASK_COUNT=$($enabledTasks.Count) names=$($enabledTasks.TaskName -join ',')" }
$taskName = $canonicalTask[0].TaskName
$canonical = $canonicalTask[0]
$canonicalTriggers = @($canonical.Triggers | ForEach-Object CimClass.CimClassName)
if (@($canonicalTriggers | Where-Object { $_ -notmatch 'BootTrigger' }).Count -gt 0) { throw "P0_CANONICAL_TRIGGER_UNEXPECTED=$($canonicalTriggers -join ',')" }
if ($canonical.Principal.UserId -notmatch 'SYSTEM$' -or $canonical.Principal.RunLevel -ne 'Highest') { throw 'P0_CANONICAL_PRINCIPAL_MISMATCH' }
if ($canonical.Settings.ExecutionTimeLimit -ne 'PT0S' -or [int]$canonical.Settings.RestartCount -ne 3 -or $canonical.Settings.RestartInterval -ne 'PT1M') { throw 'P0_CANONICAL_SETTINGS_MISMATCH' }
if ($canonical.Settings.DisallowStartIfOnBatteries -ne $false -or $canonical.Settings.StopIfGoingOnBatteries -ne $false) { throw 'P0_CANONICAL_BATTERY_POLICY_MISMATCH' }
$legacyState = if ($legacyTask.Count -eq 1) { $legacyTask[0].State } else { 'ABSENT' }
"TASK_NAME=$taskName LEGACY_TASK=MfgDshNodeAgentResident LEGACY_STATE=$legacyState ENABLED_TASK_COUNT=$($enabledTasks.Count)" | Tee-Object "$E\p0-task-name.txt"
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' } |
  Select-Object ProcessId,CreationDate | Tee-Object "$E\p0-processes.txt"
"P0_NODE_SAMPLE_UTC=$([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')) TASK=$taskName legacy_state=$legacyState enabled_count=$($enabledTasks.Count)" | Tee-Object "$E\p0-summary.txt"

# 2) 配置位置与键名（只列键名/是否存在，绝不输出值；S0-4 方案 1：_FILE 优先 + 受限信任库文件）
$cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if (-not $cfg) { $cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','User') }
if (-not $cfg -or -not (Test-Path -LiteralPath $cfg)) { throw 'P0_RESIDENT_CONFIG_MISSING' }
"RESIDENT_CONFIG=$cfg" | Tee-Object "$E\p0-resident-config-path.txt"
$cfgEnvPath = 'C:\eaagp\node-agent\config.env'
$expectKeys = @(
  'MTLS_CLIENT_CERT_FILE','MTLS_CLIENT_KEY_FILE','MTLS_CA_FILE',
  'RUNTIME_IDENTITY_ENABLED','SESSION_PROTOCOL_ENABLED','SESSION_RESOURCE_ID',
  'SESSION_TENANT_ID','SESSION_PENDING_ROUTE','SESSION_TRUSTED_PUBLIC_KEYS_FILE',
  'NODE_ID','INSTANCE_ID','CONTROL_PLANE'
)
function Get-EnvKeyReport([string]$path, [string[]]$keys) {
  foreach ($k in $keys) {
    $line = (Select-String -LiteralPath $path -Pattern "^\s*$k\s*=" | Select-Object -First 1)
    if ($line) {
      $v = if ($line.Line -match "^\s*$k\s*=\s*(.*)$") { $Matches[1].Trim() } else { '' }
      if ($k -match 'KEY_FILE|CERT_FILE|CA_FILE|KEYS_FILE|PRIVATE_KEY') { "$k=PRESENT" }
      elseif ($k -in @('NODE_ID','INSTANCE_ID','SESSION_TENANT_ID','SESSION_PENDING_ROUTE','SESSION_PROTOCOL_ENABLED')) { "$k=$v" }
      else { "$k=PRESENT_NONEMPTY=$([bool]$v)" }
    } else { "$k=ABSENT" }
  }
}
Get-EnvKeyReport $cfg $expectKeys | Tee-Object "$E\p0-config-keys.txt"
"--- config.env (fallback only; inline residual expected absent after S0-4 migration) ---" | Tee-Object -Append "$E\p0-config-keys.txt"
if (Test-Path -LiteralPath $cfgEnvPath) { Get-EnvKeyReport $cfgEnvPath @('NODE_ID','INSTANCE_ID','SESSION_PROTOCOL_ENABLED','SESSION_PENDING_ROUTE','SESSION_TRUSTED_PUBLIC_KEYS') | Tee-Object -Append "$E\p0-config-keys.txt" } else { 'config.env=ABSENT' | Tee-Object -Append "$E\p0-config-keys.txt" }
# S0-4 方案 1 严格判据（维护窗口完成后）：两键必须在 resident.env（_FILE 优先），信任库文件/JSON/ACL/key 名合法；inline 残留已移除
$residentRaw = Get-Content -LiteralPath $cfg -Raw
if ($residentRaw -notmatch '(?m)^\s*SESSION_PROTOCOL_ENABLED\s*=\s*true\s*$') { throw 'P0_SESSION_PROTOCOL_ENABLED_NOT_TRUE_IN_RESIDENT_ENV' }
$residentFileLine = [regex]::Match($residentRaw, '(?m)^\s*SESSION_TRUSTED_PUBLIC_KEYS_FILE\s*=\s*(.+?)\s*$')
$trustPath = if ($residentFileLine.Success) { $residentFileLine.Groups[1].Value.Trim().Trim('"') } else { '' }
if (-not $trustPath) { throw 'P0_SESSION_TRUSTED_PUBLIC_KEYS_FILE_ABSENT' }
if (-not [System.IO.Path]::IsPathRooted($trustPath)) { throw 'P0_SESSION_TRUSTED_PUBLIC_KEYS_FILE_NOT_ABSOLUTE' }
if (-not (Test-Path -LiteralPath $trustPath -PathType Leaf)) { throw 'P0_TRUST_STORE_FILE_MISSING' }
try { $trust = Get-Content -LiteralPath $trustPath -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop } catch { throw 'P0_TRUST_STORE_JSON_INVALID' }
$trustKeys = @($trust.items)
if ($trustKeys.Count -lt 1) { throw 'P0_TRUST_STORE_EMPTY' }
foreach ($item in $trustKeys) {
  if ([string]::IsNullOrWhiteSpace([string]$item.keyId) -or [string]::IsNullOrWhiteSpace([string]$item.publicKey)) { throw 'P0_TRUST_STORE_KEY_FIELD_EMPTY' }
}
$trustSha = (Get-FileHash -LiteralPath $trustPath -Algorithm SHA256).Hash.ToLower()
# S0-4 方案 1 信任库 ACL：仅 NT AUTHORITY\SYSTEM(FullControl) + BUILTIN\Administrators(FullControl) + 明确指定的节点本机 ops/交互账户(只读白名单位掩码：Read/ReadAndExecute + Synchronize；其它权限位 FAIL)
# P0 记录实际 DOMAIN\user；额外/未知主体、Deny、继承未关/继承 ACE、ops 非白名单只读位（含写/删/改权/接管/FullControl 等）或无法记录/解析账户均 FAIL
$allowedTrustFull = @('NT AUTHORITY\SYSTEM','BUILTIN\Administrators')
$allowedTrustIds = @($allowedTrustFull + $opsAccount) | Select-Object -Unique
$trustAclObj = Get-Acl -LiteralPath $trustPath
if (-not $trustAclObj.AreAccessRulesProtected) { throw 'P0_TRUST_STORE_ACL_INHERITANCE_NOT_DISABLED' }
$trustAcl = @($trustAclObj.Access)
$trustAclInherited = @($trustAcl | Where-Object { $_.IsInherited })
if ($trustAclInherited.Count -gt 0) { throw "P0_TRUST_STORE_ACL_INHERITED=$($trustAclInherited.IdentityReference.Value -join ',')" }
$trustAclExtra = @($trustAcl | Where-Object { $_.IdentityReference.Value -notin $allowedTrustIds -or $_.AccessControlType -ne 'Allow' })
if ($trustAclExtra.Count -gt 0) { throw "P0_TRUST_STORE_ACL_EXTRA=$($trustAclExtra.IdentityReference.Value -join ',')" }
foreach ($mustId in $allowedTrustFull) {
  if (@($trustAcl | Where-Object { $_.IdentityReference.Value -eq $mustId }).Count -lt 1) { throw "P0_TRUST_STORE_ACL_PRINCIPAL_MISSING=$mustId" }
}
# ops/交互账户只读白名单位掩码：允许 Read 或 ReadAndExecute + Get-Acl/icacls 可能附带的 Synchronize；任何其它位（含 Write/Modify/Delete/DeleteSubdirectoriesAndFiles/ChangePermissions/TakeOwnership/FullControl 等）均 FAIL
$opsRequiredReadBits = [int][System.Security.AccessControl.FileSystemRights]::Read
$opsAllowedReadBits = [int]([System.Security.AccessControl.FileSystemRights]::ReadAndExecute -bor [System.Security.AccessControl.FileSystemRights]::Synchronize)
$opsDangerBits = [int]([System.Security.AccessControl.FileSystemRights]::Write -bor [System.Security.AccessControl.FileSystemRights]::Delete -bor [System.Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor [System.Security.AccessControl.FileSystemRights]::ChangePermissions -bor [System.Security.AccessControl.FileSystemRights]::TakeOwnership)
$trustAclBadRights = @($trustAcl | Where-Object {
  $r = [int]$_.FileSystemRights
  if ($_.IdentityReference.Value -in $allowedTrustFull) {
    return (($r -band [int][System.Security.AccessControl.FileSystemRights]::FullControl) -ne [int][System.Security.AccessControl.FileSystemRights]::FullControl)
  }
  if ($_.IdentityReference.Value -eq $opsAccount) {
    return (($r -band $opsDangerBits) -ne 0) -or (($r -band $opsAllowedReadBits) -ne $r) -or (($r -band $opsRequiredReadBits) -ne $opsRequiredReadBits)
  }
  return $true
})
if ($trustAclBadRights.Count -gt 0) { throw "P0_TRUST_STORE_ACL_RIGHTS_INVALID=$($trustAclBadRights.IdentityReference.Value -join ',')" }
$trustAclOpsRead = @($trustAcl | Where-Object { $_.IdentityReference.Value -eq $opsAccount -and (([int]$_.FileSystemRights -band $opsRequiredReadBits) -eq $opsRequiredReadBits) })
if ($trustAclOpsRead.Count -lt 1) { throw 'P0_TRUST_STORE_OPS_READ_MISSING' }
if (Test-Path -LiteralPath $cfgEnvPath) {
  $cfgEnvRaw = Get-Content -LiteralPath $cfgEnvPath -Raw
  if ($cfgEnvRaw -match '(?m)^\s*SESSION_TRUSTED_PUBLIC_KEYS\s*=') { throw 'P0_CONFIG_ENV_INLINE_TRUST_KEYS_RESIDUAL' }
  $cfgEnvBytes = [System.IO.File]::ReadAllBytes($cfgEnvPath)
  if ($cfgEnvBytes.Length -ge 3 -and $cfgEnvBytes[0] -eq 0xEF -and $cfgEnvBytes[1] -eq 0xBB -and $cfgEnvBytes[2] -eq 0xBF) { throw 'P0_CONFIG_ENV_UTF8_BOM' }
  $cfgEnvBroadWrite = @((Get-Acl -LiteralPath $cfgEnvPath).Access | Where-Object { $_.IdentityReference.Value -match 'Users|Everyone' -and $_.FileSystemRights -match 'Modify|Write|FullControl' })
  if ($cfgEnvBroadWrite.Count -gt 0) { throw "P0_CONFIG_ENV_ACL_BROAD_WRITE=$($cfgEnvBroadWrite.IdentityReference.Value -join ',')" }
}
if (Test-Path -LiteralPath 'C:\eaagp\node-agent\resident.env') { throw 'P0_STALE_NODE_AGENT_RESIDENT_ENV_PRESENT' }
$trustInfo = "TRUST_STORE=PRESENT sha256=$trustSha keys=$($trustKeys.Count) acl_extra=0 acl_rights_invalid=0 ops_account=$opsAccount"
# 只读文件 ACL（不输出内容）
icacls $cfg | Tee-Object "$E\p0-config-acl.txt"
if (Test-Path -LiteralPath $cfgEnvPath) { icacls $cfgEnvPath | Tee-Object -Append "$E\p0-config-acl.txt" }
$trustInfo | Tee-Object "$E\p0-trust-store.txt"
"OPS_ACCOUNT=$opsAccount ALLOWED=NT AUTHORITY\SYSTEM(F)+BUILTIN\Administrators(F)+$($opsAccount)(Read)" | Tee-Object "$E\p0-trust-store-acl.txt"
$trustAcl | Select-Object IdentityReference,FileSystemRights,AccessControlType,IsInherited | Out-String | Tee-Object -Append "$E\p0-trust-store-acl.txt"

# 3) 节点包身份（只读；期望 C1 LF 基线 1.0.0-p1-25-b1-lf1，严格 raw 72/72；旧 p1-25-b1/da353ff1 已 superseded）
$pkg = Get-Content 'C:\eaagp\node-agent\package.json' -Raw | ConvertFrom-Json
"package.json.version=$($pkg.version) (仅作参考；旧/新基线均标 1.0.0-p1-24，非判据)" | Tee-Object "$E\p0-pkg-version.txt"
$hashReport = foreach ($f in @('session-protocol.mjs','session-client.mjs','session-ready.mjs','node-agent.mjs','resident.mjs')) {
  $h = (Get-FileHash "C:\eaagp\node-agent\$f" -Algorithm SHA256).Hash.ToLower()
  "$h  $f"
}
$hashReport | Tee-Object "$E\p0-file-sha256.txt"
$item117 = (Select-String -Path 'C:\eaagp\node-agent\session-protocol.mjs' -Pattern 'verificationDigest|evaluationRunId' | Measure-Object).Count
"item117_markers=$item117 (期望 0=旧包；>0 说明已是目标包，须停止并重新确认)" | Tee-Object -Append "$E\p0-file-sha256.txt"
$b1 = (Select-String -Path 'C:\eaagp\node-agent\session-client.mjs' -Pattern 'nodeSessions|pendingRoute' | Measure-Object).Count
"b1_markers=$b1 (期望 >0；旧 p1-24 构建早于 b1 标记引入，session-client 匹配应为 0；b1 标记仅作辅助，唯一判据为下方 1.0.0-p1-25-b1-lf1 MANIFEST 逐文件 raw sha/size 比对)" | Tee-Object -Append "$E\p0-file-sha256.txt"

# 3b) 与 1.0.0-p1-25-b1-lf1 MANIFEST 期望哈希逐文件 raw 比对（只读；任何一个不符 → S0 中止）
$expVersion = '1.0.0-p1-25-b1-lf1'
$expZipSha = 'c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630'
$expZipSize = 206373
$expPayloadDigest = 'sha256:8c2844f7d494978bd8542b929a5f1d7e62e123bfbd15adec67fcc38c2c63443d'
$expManifestSha = 'b97fffeb4f6ee1c2ed21871cb36d3f0aba1382b5f5b261aa0c5f36d664073e3b'
$expFileCount = 72   # 覆盖 node-agent/ 与 bundles/ 全部文件（含 bundles/ 完整清单）；逐一比对 sha256+size
# 期望 manifest：窗口前由 B/ops 经 Owner 授权渠道取得 1.0.0-p1-25-b1-lf1 兄弟 manifest（或本地受控副本）到证据目录，
# 并记录其 sha256；不得覆盖/写入节点安装目录。当前尚未发布/交付，窗口前按另行授权方式提供。
$oldManifestFile = Join-Path $E 'eaagp-node-pkg-1.0.0-p1-25-b1-lf1.manifest.json'
if (-not (Test-Path -LiteralPath $oldManifestFile)) { throw 'P0_OLD_MANIFEST_MISSING' }
$oldManifestSha = (Get-FileHash -LiteralPath $oldManifestFile -Algorithm SHA256).Hash.ToLower()
"OLD_MANIFEST_SHA256=$oldManifestSha" | Tee-Object "$E\p0-old-manifest.txt"
if ($oldManifestSha -ne $expManifestSha) { throw 'P0_OLD_MANIFEST_SHA_MISMATCH' }
$oldManifest = Get-Content -LiteralPath $oldManifestFile -Raw | ConvertFrom-Json
$identityOk = ($oldManifest.package.version -eq $expVersion) -and ($oldManifest.archive.sha256 -eq $expZipSha) -and
  ([int64]$oldManifest.archive.size -eq $expZipSize) -and ($oldManifest.payloadDigest -eq $expPayloadDigest) -and
  ([int]$oldManifest.fileCount -eq $expFileCount)
if (-not $identityOk) { throw 'P0_OLD_MANIFEST_IDENTITY_MISMATCH' }
$manifestMismatch = @()
foreach ($f in @($oldManifest.files)) {
  $p = Join-Path 'C:\eaagp' ($f.path -replace '/', '\')
  if (-not (Test-Path -LiteralPath $p)) { $manifestMismatch += "$($f.path):MISSING"; continue }
  $h = (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLower()
  $sz = (Get-Item -LiteralPath $p).Length
  if ($h -ne $f.sha256 -or [int64]$sz -ne [int64]$f.size) { $manifestMismatch += "$($f.path):sha=$h size=$sz" }
}
if ($manifestMismatch.Count -gt 0) {
  $manifestMismatch | Tee-Object "$E\p0-manifest-mismatch.txt"
  throw "P0_MANIFEST_MISMATCH=$($manifestMismatch.Count)"
}
# 额外非 MANIFEST 文件检查：bundles 不得有额外文件（含旧 2 个测试文件）；node-agent 仅允许 runtime allowlist
$manifestPaths = @($oldManifest.files | ForEach-Object { $_.path })
$installedExtras = @()
$installedExtras += @(Get-ChildItem -LiteralPath 'C:\eaagp\bundles' -Recurse -File -Force | ForEach-Object { ($_.FullName.Substring('C:\eaagp\'.Length) -replace '\\','/') } | Where-Object { $_ -notin $manifestPaths })
$installedExtras += @(Get-ChildItem -LiteralPath 'C:\eaagp\node-agent' -Recurse -File -Force | ForEach-Object { ($_.FullName.Substring('C:\eaagp\'.Length) -replace '\\','/') } | Where-Object { $_ -notin $manifestPaths -and $_ -notmatch '^node-agent/(config\.env|resident\.env)$' -and $_ -notmatch '^node-agent/(artifacts|\.runtime|node_modules)/' })
if ($installedExtras.Count -gt 0) {
  $installedExtras | Tee-Object "$E\p0-extra-files.txt"
  throw "P0_EXTRA_FILES=$($installedExtras.Count)"
}
"P0_MANIFEST_MATCH version=$expVersion zip_sha=$expZipSha files=$($oldManifest.fileCount) manifest_sha=$oldManifestSha" |
  Tee-Object "$E\p0-manifest-match.txt"

# 4) 健康/日志（只读；原始日志不得直接写证据：先脱敏+扫描，命中即不写原文）
function Get-RedactedLogTail {
  param([string]$Path, [int]$Tail = 80)
  if (-not (Test-Path -LiteralPath $Path)) { return @('<log-missing>') }
  $raw = (Get-Content -LiteralPath $Path -Tail $Tail -ErrorAction Stop) -join "`n"
  $red = $raw `
    -replace '(?i)Bearer\s+[A-Za-z0-9._~+/=-]+', 'Bearer [REDACTED]' `
    -replace 'eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}', '[REDACTED-JWT]' `
    -replace '(?i)["'']?(token|secret|password|api[_-]?key|authorization|enrollment[_-]?token)["'']?\s*[:=]\s*["'']?\S+', '$1=[REDACTED]' `
    -replace '(?i)BEGIN [A-Z ]*PRIVATE KEY', '[REDACTED-PRIVATE-KEY]'
  if ($red -match '(?i)(eyJ[A-Za-z0-9_-]{8,}\.|BEGIN [A-Z ]*PRIVATE KEY|Bearer\s+[A-Za-z0-9._~+/=-]{8,})') {
    return @('<redaction-verification-failed>')
  }
  return @($red -split "`n")
}
$logPath = 'C:\eaagp\logs\resident.log'   # 按 §2.2/P0 实测日志路径替换（如 node-agent\.runtime\node-agent-resident.err.log）
Get-RedactedLogTail -Path $logPath -Tail 80 | Tee-Object "$E\p0-log-tail.txt"
```

**窗口前确认/创建脱敏证据主路径（由 B/ops 在开窗前执行；当前 NOT RUN）**：
仓库侧脱敏证据主路径 `.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/` 当前在本地隔离工作区已有 S0 只读调查证据（**未跟踪、不提交 PR #177**；原 12 文件/SHA256SUMS 未改，另增独立附注）；未来窗口前由 B/ops 在另行授权后创建/校验脱敏证据目录（该目录只放脱敏证据，原始未脱敏日志不进入、不提交未脱敏内容；如改用其他约定路径须 W-0 记录并经 A/C 确认）：

```powershell
# 在工作区/证据归档分支根目录执行（窗口前；当前 NOT RUN）
$repoEvidence = '.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence'
New-Item -ItemType Directory -Force $repoEvidence | Out-Null
if (-not (Test-Path -LiteralPath $repoEvidence -PathType Container)) { throw 'EVIDENCE_MAIN_DIR_MISSING' }
"EVIDENCE_MAIN_DIR=$repoEvidence CHECKED_UTC=$([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ'))"
```

治理面只读核对（由 Owner/ops 授权渠道，只读；当前 NOT RUN）：
- **升级前 health 采集记录/时间戳**：记录采样 UTC/CST 时间戳；`GET https://eaagp.lcetron.com:4433/healthz` → **200**；确认容器未重启/镜像未变（只读 `docker ps`/`docker inspect` 如授权）；采集结果写入 E-01/E-04（含采样时间、状态码、镜像/restart、节点心跳时间）；
- 节点心跳新鲜：`node.win.1` 的 `last_seen` 在近 1 分钟内，`enrollment_status='enrolled'`；`runtime_instance` 状态符合现状；`flt_dsh_resource`（`dshres.tenant-a.node.win.1.dsh.win.1`）`attestation_state=VALID`；
- `node.capabilities` 当前为 `["knowledge.reference.v1","ontology.artifact.v1"]`（顺序以实际为准）；
- `MARKET_*` absent（容器 env 与 `.env.prod` 只读核对）；`AUTHZ_PEP_MODE` unset；`RUNTIME_IDENTITY_MODE=enforce`；ACTIVE Grant 0 / PUBLISHED Listing 0 / live Session 0 / in-flight 0；
- 无 RUNNING TaskRun（如有 → 停止，另行安排）。

**P0 判定**：
- 期望现网节点包为 **`1.0.0-p1-25-b1-lf1`**（zip sha `c1db68ad…91630`，size 206,373 B，fileCount 72，`payloadDigest` `sha256:8c2844f7…63443d`，兄弟 manifest sha `b97fffeb…073e3b`；C1 LF 统一重冻结）；P0 必须完成 §2.1 3b 的 **MANIFEST 逐文件 raw 哈希比对**（72/72 文件 sha256+size 全部匹配，覆盖 `node-agent/` 与 `bundles/` 完整文件清单，且无 allowlist 外额外文件），**任何文件 hash/size 不一致、存在额外非清单文件（含历史 2 个 bundles 测试文件）、或旧 p1-24/旧 p1-25-b1 混入（`package.json` 同为 `1.0.0-p1-24`；唯一判据是 MANIFEST 逐文件 raw sha/size）→ S0 中止**，不更新/不替换、重新报批。**不能用 `package.json` 版本或 b1 标记区分新旧包**（R-4 回滚身份同样如此）。**当前 S0 实测现网仍是 CRLF/LF 混合（严格 raw 32/72）且未完成 C1 基线修复；重跑 P0 须待另行授权的节点维护窗口完成基线修复且获重跑授权后执行，本阶段 NOT RUN。**
- 期望 `SESSION_PENDING_ROUTE=nodes`，`RESIDENT_CONFIG` 实际路径已记录（Machine/User）；唯一规范任务为 **`MfgDshNodeAgentSystem`**（SYSTEM/Highest、仅 Boot 触发、PT0S、RestartOnFailure 3×PT1M、电池允许），**遗留 `MfgDshNodeAgentResident` 必须为 Disabled 且已记录**；P0 显式过滤 Disabled 遗留任务（`ENABLED_TASK_COUNT=1`）；若两个任务同时 Enabled/Ready、规范任务属性不符或遗留任务未禁用 → **S0 停止**（避免 MATCH_COUNT=2 歧义）。
- 期望 `MTLS_CLIENT_CERT_FILE` / `MTLS_CLIENT_KEY_FILE` / `MTLS_CA_FILE`、`SESSION_PROTOCOL_ENABLED=true`、`SESSION_RESOURCE_ID`、`SESSION_TRUSTED_PUBLIC_KEYS_FILE`（绝对路径）、`RUNTIME_IDENTITY_ENABLED=true`、`NODE_ID=node.win.1`、`INSTANCE_ID=dsh.win.1` 均已存在且非空（**S0-4 方案 1：两键在 `resident.env`，`_FILE` 优先；信任库文件存在/可读/JSON 合法/严格 ACL：仅 NT AUTHORITY\SYSTEM（FullControl）+ BUILTIN\Administrators（FullControl）+ 明确指定的节点本机 ops/交互账户（仅 Read 或 ReadAndExecute（白名单位掩码：允许 Read/ReadAndExecute + Get-Acl/icacls 可能附带的 Synchronize；任何其它权限位如 Write/Modify/Delete/DeleteSubdirectoriesAndFiles/ChangePermissions/TakeOwnership/FullControl 等均 FAIL；需与维护窗口实际 ACL 一致并记录）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user 形式；不可解析即 FAIL）；额外/未知主体、Deny、继承未关/继承 ACE 即 FAIL；P0 现场未记录/无法解析该账户亦 FAIL）/key 名非空；`config.env` inline 残留移除、UTF-8 无 BOM、ACL 收紧、`node-agent\resident.env` 陈旧副本已归档/移除**）；具体值只记录存在性/枚举型非密信任库指纹，不输出密钥/证书/信任库内容。若任一不符合 → **S0 停止**，**升级窗口不补配置**（配置收敛须在Owner 2A-2 独立节点维护窗口完成，见 §2.4）。

### 2.2 现网 `node.win.1` 现状（**2026-12-26 S0 严格只读调查结论；节点/生产未做任何修复；待Owner 2A-2 独立节点维护窗口与 P0 重跑复核**）

| 项 | 现状（S0 只读实测/文档既有记录） | 复核/后续要求 |
|---|---|---|
| 主机/节点 | `node.win.1`（Windows；tenant-a）；资源 `dshres.tenant-a.node.win.1.dsh.win.1`（DSH `dsh.win.1`）；**自 2026-12-25T03:26:39Z 起离线**（采样 age ~84,758s；无 resident/node-agent 进程；两个 `MfgDshNodeAgent*` 任务均 Ready） | 阶段 1 不连接节点；后续须在Owner 2A-2 独立节点维护窗口修复并只读复核在线/心跳新鲜 |
| 安装路径 | `C:\eaagp\node-agent`；bundle `C:\eaagp\bundles`；artifacts `C:\eaagp\node-agent\artifacts`（或既有配置路径） | 窗口前只读确认存在与文件摘要基线 |
| 离线时间线（S0-1；A/C 措辞更正） | `MfgDshNodeAgentResident` 的默认 `ExecutionTimeLimit=PT72H` 到期，Task Scheduler 在 72h 边界终止 resident 进程树（`LastTaskResult=267014`/`0x41306`；`RestartCount=0`；无 graceful stop/offline 上报）。主日志止于 `2026-12-25T03:26:39.156Z`；**72.0012h 是 supervisor-start 锚点**（supervisor 于 03:26:34.884Z 启动），**按 LastRunTime `2026-12-22T03:26:34Z` 为 72.00143h**。**2026-12-05 72h/267014 先例实为 `DESKTOP-FM5A8SQ` 实验室任务**（`.tasks/in-progress/NODE-RECOVERY/recovery-evidence.md`），**不是 `node.win.1`**；`node.win.1` 12-05 离线段为 **27.18h**（`docs/ops/c1-b-t0-baseline-20261207.md:69`）。Task Scheduler Operational 日志禁用，精确事件 102/201 缺失 | 修复/启动仅可在Owner 2A-2 独立节点维护窗口；修复后只读核对 Running、单实例与心跳恢复 |
| 现网节点包/文件/EOL（S0-3） | 旧 `1.0.0-p1-25-b1` 身份（`da353ff1…67ccb`/207,318 B/`8e97ac33…`）**已 superseded**；S0 实测 `node-agent` 32/32 为 CRLF 且 raw 匹配旧 manifest，`bundles` MANIFEST **40 文件 40/40** 为 LF（与旧包 CRLF 内容归一化一致），另有 **2 个非 MANIFEST 测试文件（共 42 文件）**（`bundles/artifact-skill-provider/test/provider.test.mjs`、`bundles/ontology-provider/test/provider.test.mjs`），严格 raw 仅 **32/72**（node-agent 32/32 + bundles 0/40）；部署脚本历史只复制 `node-agent` 未复制 `bundles`。包内 `node-agent/package.json` 仍 `1.0.0-p1-24`（已知标注差异，**不作判据**） | Owner 定案 **C1 统一 LF 重冻结 + 严格 raw 基线**：新基线 `1.0.0-p1-25-b1-lf1`（见 §2.3）须在Owner 2A-2 独立节点维护窗口备份后安装并校验 raw 72/72；升级窗口前 P0 按新 manifest 严格比对；**当前未安装/未重跑 P0** |
| 任务/服务单元（S0-2；Owner 定案） | 两 SYSTEM 任务共存且均 Ready：遗留 **`MfgDshNodeAgentResident`**（SYSTEM/Limited，Logon+Boot，默认 `ExecutionTimeLimit=PT72H`、电池停、`RestartCount=0`；最后运行 2026-12-22T03:26:34Z 结果 267014）与规范 **`MfgDshNodeAgentSystem`**（SYSTEM/Highest，**仅 Boot 触发**，`ExecutionTimeLimit=PT0S`，`RestartOnFailure 3×PT1M`，电池允许；2026-12-21 开机竞争曾返回 1）；两任务共享 `resident.mjs`/运行锁。进程名为 Windows `node.exe`：supervisor `resident.mjs` + 子进程 `node-agent.mjs`；不得双启 | **唯一规范任务保留 `MfgDshNodeAgentSystem`**；Owner 2A-2 独立节点维护窗口先导出备份 XML，再**禁用（不删除）`MfgDshNodeAgentResident`**；**不新增 Logon 触发**；P0/W-2/W-3/回滚显式过滤 Disabled 遗留任务并记录（`ENABLED_TASK_COUNT=1`，避免 MATCH_COUNT=2 歧义）。`deploy/node/install-resident-task.cmd`（PR #183，遗留 tombstone 拒绝注册/运行）与 `deploy/node/install-system-task.cmd`（按导出 XML 注册、需显式 `/INSTALL`，RECONSTRUCTED/PENDING A/C REVIEW）**未执行** |
| 监督配置（S0-4；Owner 定案方案 1） | `RESIDENT_CONFIG` 指向受限 `resident.env`（Machine 级）；但该文件缺 **`SESSION_PROTOCOL_ENABLED`** 与 **`SESSION_TRUSTED_PUBLIC_KEYS_FILE`**，`config.env` 含 `SESSION_PROTOCOL_ENABLED` 与 inline `SESSION_TRUSTED_PUBLIC_KEYS`（无 `_FILE`，且为 UTF-8 BOM、ACL 继承较宽）；节点不存在 session 信任库 JSON 文件，旧 `node-agent\resident.env` 存在陈旧副本 | **升级窗口维持零配置变更**；配置收敛在**Owner 2A-2 独立节点维护窗口（item 208 e2789）**按方案 1 执行：补两键（`SESSION_PROTOCOL_ENABLED=true`、`SESSION_TRUSTED_PUBLIC_KEYS_FILE` 绝对路径）并生成受限 **`session-trusted-public-keys.json`**（非打印 keyId/指纹核验；严格 ACL：仅 NT AUTHORITY\SYSTEM（FullControl）+ BUILTIN\Administrators（FullControl）+ 明确指定的节点本机 ops/交互账户（仅 Read 或 ReadAndExecute（白名单位掩码：允许 Read/ReadAndExecute + Get-Acl/icacls 可能附带的 Synchronize；任何其它权限位如 Write/Modify/Delete/DeleteSubdirectoriesAndFiles/ChangePermissions/TakeOwnership/FullControl 等均 FAIL；需与维护窗口实际 ACL 一致并记录）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user 形式；不可解析即 FAIL）；额外/未知主体、Deny、继承未关/继承 ACE 即 FAIL；P0 现场未记录/无法解析该账户亦 FAIL））；同批卫生：验证后移除 `config.env` inline 残留、收紧 ACL、UTF-8 无 BOM、归档/移除陈旧 `node-agent\resident.env`。`RELEASE_TRUSTED_PUBLIC_KEYS` 迁移与 `task_run_lease_binding` ACTIVE=23 另案。**当前全部未执行** |
| 日志 | `%RESIDENT_LOG_DIR%`（默认相对 `node-agent` 的 `.runtime`）：`node-agent-resident.out.log`、`.err.log`、`node-agent-resident-supervisor.log`、`node-agent-resident-state.json`；既有文档亦出现 `C:\eaagp\logs\resident.log` / `C:\eaagp\runtime\...`；S0 节点证据显示主日志止于 `2026-12-25T03:26:39.156Z` | 窗口前定位实际日志路径并记录；回传脱敏 tail |
| 认证/运行身份 | mTLS 客户端证书（`MTLS_CLIENT_CERT_FILE` / `MTLS_CLIENT_KEY_FILE` / `MTLS_CA_FILE`）；`RUNTIME_IDENTITY_ENABLED=true`（RIT，scope 含会话读取与工具调用；`RIT_LEGACY_FALLBACK` 默认关闭）；`RUNTIME_IDENTITY_MODE=enforce`（治理面） | 只确认键存在；窗口内日志确认 RIT ready（不含 token） |
| 会话路由 | `SESSION_PENDING_ROUTE=nodes`（`GET /api/v1/nodes/node.win.1/sessions`；需治理面 `mkt.session.read` policy） | 窗口前复核键值与路由可用（只读） |
| 能力声明（升级前/后） | 升级前基线 `1.0.0-p1-25-b1`（旧）与 `1.0.0-p1-25-b1-lf1`（新）均仅两能力 `["knowledge.reference.v1","ontology.artifact.v1"]`（**不含 `context.provider.v1`**）；升级后目标 `1.0.0-p1-26-item117-lf1`（源 `ed05033`）三能力 `ontology.artifact.v1` / `knowledge.reference.v1` / `context.provider.v1`，心跳应回显三能力 | P0 只读确认旧两能力；升级后只读确认心跳 `node.capabilities` 含三能力（缺 `context.provider.v1` 即判失败/回滚）；见 §0、§2.3、§3.1、§6 #3 |
| 旧配置备份与恢复点 | 升级窗口备份到 `C:\eaagp\backups\item117-node-<stamp>\`（含 `node-agent/`、`bundles/`、`config.env`、`resident.env`、信任库文件及 sha256；备份目录 ACL 按受控脚本实际：`inheritance:r` 仅 NT AUTHORITY\SYSTEM + BUILTIN\Administrators + 当前 ops SID（FullControl；递归全部文件/子目录/元数据；其他主体拒绝），见 W-2；不另设 SYSTEM 例外）；回滚点 `RBK-ITEM117-NODE-<stamp>`（§4.2/§4.3）；任务 XML 备份与禁用/启用记录在**Owner 2A-2 独立节点维护窗口**完成并归档 | 窗口前只读确认备份父目录/空间；恢复时先还原程序文件并核对配置 sha；**仅当配置 sha 异常（≠停前值）时**走 §4.3 配置异常恢复分支从备份还原并复核；旧包/旧 XML 不删除 |

### 2.3 node-agent 包冻结记录（**C1 LF1：目标包 + 基线包；2026-12-26 离线重冻结；Stage1 PASS；新 E-00 已签；W-0..W-5 待 A/C Go；当前 NOT RUN / 未发布/未部署**）

> **冻结结论（2026-12-26，按 Owner 2026-12-26 11:21 CST 定案 C1 + S0-3）**：采用**统一 LF 重冻结 + 严格 raw 基线**。目标源仍为 **PR #178 合入后的主线 merge commit `ed05033a66843f471a412734c3a085280289a6af`**（不是 `5efcb35`）；基线源为 **`00dc6248a4fbf95118be20725e2688b982a9b3e0`**。构建器/校验器/部署脚本/CI 变更见产品轨 **PR #183**（https://github.com/damutour0-spec/deepseek-harness/pull/183；DRAFT/OPEN；分支 `damutour0-spec/item117-lf-refreeze-20261226`；**最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`**；**9 个线性普通提交、累计 diff 13 个阶段 1 离线文件**（含新增 `deploy/test/b1-upgrade-failclosed.test.mjs` 与 `regression.yml` 变更；A/C 事实更正：含新增 fail-closed 测试与 workflow 变更）；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） **PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）**；push run `51919508866` + pull_request run `51919512800` 的 `governance-node24`/`node-pkg-lf-refreeze`/`regression` 共 6 job 全绿；受控脚本仍 **PENDING A/C REVIEW**、均未执行）：`.gitattributes` 钉 `node-agent/**`、`bundles/**` `text eol=lf`；`deploy/pkg/lib/eol.mjs`（文本/二进制检测、CRLF/CR→LF、二进制不变）；`build-node-pkg.mjs` 在计算 size/sha256/payloadDigest/打包前规范化文本（非 `--json` CLI 输出 `summary.version`，阶段 1 历史 builder/static 测试 19/19；PR #183 WO 收口 Windows fail-closed 测试 23 pass / 0 fail / 0 skipped（含 5 项 ACL + Resident 大小写 + TEMP 根拒绝等新用例））；`verify-node-pkg.mjs` 导出 `verifyNodePackage()`（CLI 15 项检查不变）；部署/安装脚本与测试见 PR #183（最终哈希见 §2.5.1）。两包均在**本地隔离净源 worktree** 构建/校验，未连接生产/未使用生产凭据/未发布静态目录/未入库；**旧冻结身份标 superseded 保留历史/回滚点，不覆盖旧包/旧记录**。执行时不得变更目标包未经 A/C 复核/Owner 新 E-00 重签授权。

**目标包（C1 LF1）**

| 冻结项 | 冻结值 / 证据 |
|---|---|
| 目标源 commit SHA | **`ed05033a66843f471a412734c3a085280289a6af`**（Merge PR #178，2026-12-25T07:17:22Z；父 `bdbc95793c52b16835eb03fcee88417a2fabf09f` + `5efcb350e7cf3d5d00bb26ff07f00887fc21c924`；**不是 `5efcb35`**）；`node-agent` 子树在 `ed05033` 与 `e035c6a` 相同（`65ebbed47513b3e7f319f9be37cae640523f2f45`） |
| 构建器/重冻结来源 | PR #183 **最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`**（B 同步最终值（WO 关闭修复）；9 个线性普通提交、累计 diff 13 个阶段 1 离线文件；在 Stage1/2A-1(b) 修复基础上完成 ACL 修复、baseline-only role 门/CI 修复与 A/C 2A-1(b) 复核历史：@cd5a2491 初评 PASS WO；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭）（README/PR body 对齐、-ExerciseBackupAcl 收紧、Windows fail-closed 23 pass/0 fail/0 skipped（含 5 ACL + Resident 大小写 + TEMP 根拒绝等新用例）；r2 drill 31/31 PASS、51 行封存）；受控脚本未执行）；隔离净源 worktree `C:\Users\刘国良\AppData\Local\Temp\item117-phase1-lf-refreeze\src-ed05033`（detached `ed05033`）；构建环境 Windows Node `v24.19.0`；未连接生产/10.0.6.185、未读取生产私钥/凭据、未将制品提交入库 |
| 目标包版本/文件名 | **`1.0.0-p1-26-item117-lf1`**；`eaagp-node-pkg-1.0.0-p1-26-item117-lf1.zip`；同目录 `.manifest.json` 与 `.sha256`；包内 `node-agent/package.json`/`components.nodeAgent.version` 仍 `1.0.0-p1-24`（已知标注差异，**不能单独作身份判据**） |
| zip SHA256 / 大小 / 文件数 | zip sha256 **`782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0`**；大小 **211,043 B**；`fileCount=72`（`node-agent/` 32 + `bundles/` 40）；`totalBytes=515,237`；`payloadDigest` **`sha256:d5c6dc4b9f92e69e92530feba3f1e2530407b50c3ff8fa946474bf73c26bb4a8`**；`.sha256` 109 B/sha256 **`0ced36ef09590267b2b4585e28ef4e18cf518e55813ad3b0f696f56569348ae4`**（与 zip sha 一致）；secret scan 0 findings |
| MANIFEST（embedded / 兄弟） | 嵌入 `MANIFEST.json`：**13,909 B**，sha256 **`6a0afaae1dc3eb8c6e264cd10c8a0ae9395eeaad9c0d0884ed1ec0a1efd62e71`**；兄弟 `eaagp-node-pkg-1.0.0-p1-26-item117-lf1.manifest.json`：**14,088 B**，sha256 **`3f896aa357893349b7f8f1ca354fa0d06e3a9c3032e1ca9fdb19d69890b18c10`**；`archive.sha256/size` 与 zip 一致，`fileCount=72`，version `1.0.0-p1-26-item117-lf1`；`files[]` 覆盖 72 文件完整清单 |
| 关键文件 SHA256（MANIFEST 记录） | `node-agent/node-agent.mjs` `097148cbe805701a9b4a9de2de56f09565ca814ab5986c56fce06cfd502eaccf`（126,308 B）；`node-agent/session-protocol.mjs` `2191a06bf7def478db3b9af5ca5b6a3f0e59bdf7c72a72b1cb07fd270bf469ec`（31,371 B）；`node-agent/session-client.mjs` `ada48297bf0ff5e29935cd8104134bd3e0233f9f59a07bc7f786c0f08c7ed8ce`（20,556 B）；`node-agent/session-ready.mjs` `dd5a985027dbc493505a11c0b8207320d545c01eaa64b3b693352f7cc31c8746`（20,526 B）；`node-agent/resident.mjs` `1cc4e5acdff25e4d3912a8fb52138c123736244eb253193c312f46819681c3f0`（9,291 B） |
| 三能力声明/标记核对 | `node-agent/node-agent.mjs`：`export const NODE_CAPABILITIES = Object.freeze(['ontology.artifact.v1', 'knowledge.reference.v1', 'context.provider.v1']);`（`context.provider.v1` 命中 2 行）；`session-protocol.mjs` item117 正则匹配 **9** 处（命中 6 行）；`session-client.mjs` B-1 正则匹配 **11** 处（命中 9 行）；`bundles/` 与旧目标归一化内容 72/72 一致（全包 72/72 归一化内容与旧目标 `3eea21b2…` 相同） |
| EOL 规范化 | **72/72 文本文件全 LF**；CRLF=0、lone CR=0、binary=0；移除 CRLF 10,353；嵌入/兄弟 MANIFEST 记录 raw LF sha/size；`.gitattributes` 固定 `node-agent/**`、`bundles/**` `text eol=lf` |
| `node --check` | 5/5 exit 0：`node-agent.mjs`、`session-protocol.mjs`、`session-client.mjs`、`session-ready.mjs`、`resident.mjs` |
| 受影响单测 | 冻结快照执行 `node --test node-agent/test/knowledge-reference.test.mjs node-agent/test/session-manifest.test.mjs node-agent/test/session-ready.test.mjs node-agent/test/ontology-node-capabilities.test.mjs node-agent/test/ontology-compat.test.mjs` → **tests 46 / pass 46 / fail 0 / exit 0** |
| `verify-node-pkg` / secret scan | `node deploy/pkg/verify-node-pkg.mjs <zip> --json` → **ok:true，15/15 PASS，exit 0**；secret scan **0 findings**；确定性/重算/兄弟 manifest 校验均通过 |
| 跨平台/确定性 | 本地同源两次构建 zip/manifest/.sha256 **MATCH=True**；PR #183 Linux CI（Node 24）`node-pkg-lf-refreeze` 重建校验：target zip sha `782963ab…` 与兄弟 manifest `3f896aa3…` 匹配；阶段 1 历史 builder/static 测试 19/19；PR #183 WO 收口 Windows fail-closed 测试 23 pass / 0 fail / 0 skipped（含 5 项 ACL + Resident 大小写 + TEMP 根拒绝等新用例）；PR #183 push/pull_request CI 共 **6 job 全绿**（`push` run `51919508866`、`pull_request` run `51919512800`；DRAFT/OPEN；`governance-node24`/`node-pkg-lf-refreeze`/`regression` 均成功）；**9 个线性普通提交、累计 diff 13 个阶段 1 离线文件（含新增 fail-closed 测试与 workflow 变更）** |
| 最终报告/证据（WO 关闭修复后 r2 31/31；51 行封存）（r2 drill；本地 temp；未入库；operator-witness.json PENDING 原封存不改；A/C 只读见证记录于 item 202/报告） | 目录 `C:\Users\刘国良\AppData\Local\Temp\item117-phase2a-1b-drill-r2`；`REPORT.md` **29,532 B**，sha256 **`598fc6b65dd89a65b5639ff50c9d8c6877fbd6b8875e4151c52563159293bcf4`**；`FILELIST.txt` 8,471 B `2f686c6d824904b015feeb13338750945ff35ee7775243dfb72a1b4bc946fbfb`（50 项）；`SHA256SUMS.txt` 5,130 B `07e853c5c2501d7d6c2fd73f7dd1100e00ae98b5948c3bb583be53d11bf9a883`（51/51 校验 0 bad/0 missing/0 extra；历史上一版 48 行→当前 51 行演进；受影响单测 46/46 与证据行数分离）；`redaction-scan.txt` 573 B `5062d01ee74172578e87ae79b73e8aefeb39f2264a4c42b9515c1154457282d9`（0 findings）；`operator-witness.json` 1,186 B `26a8a26ec1943296a7a3e61df2bc6fb1ba803831cb29f6110ca7cbf18953a0c4`（operator-witness.json PENDING 原封存不改；A/C 只读见证记录于 item 202/报告）；`config-sha-before-after.json` 2,071 B `a64d747bd6fabe0852cca3218a179c9c056fefb9574b21bf99173bc85a77921f`；`results.json` 29,332 B `720b7001cc049fa4ebb8c133241483557c1ffd60e0710f3479f25f1ed480dea6`（31/31 PASS；含 APPLY-01/RB-01/AUTO-01 全 PASS 及 target-rejected/baseline-only/role missing/unknown/task-resident/rb-target）；旧 FAIL 证据目录 `item117-phase2a-1b-drill` 冻结未改（40/40 未变；`REPORT.md` 28,873 B/`ea230e97…`）；A/C 2A-1(b) 最终复核报告 item117-phase2a-1b-r2-final-dsh-ac-review.md（A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改） |
| 受控脚本/交付文件最终哈希（PR #183 最终 head `f86fd002`；未执行；B 同步） | `deploy/node/b-1-node-upgrade.ps1` 56,707 B **`4335bb2dbfdc0b5f9555c6de1767adf453a7cff5531d567f9989cd8c0c5a6abd`**；`deploy/node/install-system-task.cmd` 5,599 B **`ec7864001318dd15d3636b13c9eeceee715e697c7721b1481652b52ca7b727c2`**；`deploy/node/install-resident-task.cmd` 1,327 B **`cc0b064b60c62ed96479897700c270f2c5eee3983454dc866ac2b2ae141f43e7`**；`deploy/node/tasks/MfgDshNodeAgentSystem.xml` 1,291 B **`e53fd67e362d6201513ea7e42bbdd5984e581de8711c622bc58a47f2c291ac3c`**；`deploy/node/README.md` 23,127 B **`1fb05d61b49cb00c03c5d0e7d93680de764984f5bb384b6ba0b0c8a94e67be66`**；测试 `deploy/test/b1-upgrade-failclosed.test.mjs` 22,352 B `a6337143e766286fb7bb0bfb9880082a2cb87db258b630690af3d8a92b780246`、`deploy/test/node-scripts.test.mjs` 11,777 B `93d06d5c87b8e2a7d4d3cdb72d2471035a89c4b89077e67126bca6e7949ad2f7`；交付/ACL/校验/2A-2 命令序列见 §2.4.1/§2.4.2/§2.5.1；**未执行** |
| 可复跑命令（隔离临时目录；不连生产/凭据） | 在 PR #183 head 工作树使用隔离源：`git worktree add --detach <isolated-temp>\src-ed05033 ed05033a66843f471a412734c3a085280289a6af`；`node deploy/pkg/build-node-pkg.mjs --version 1.0.0-p1-26-item117-lf1 --source-dir <isolated-temp>\src-ed05033 --out-dir <isolated-temp>\dist --json`；`node deploy/pkg/verify-node-pkg.mjs <isolated-temp>\dist\eaagp-node-pkg-1.0.0-p1-26-item117-lf1.zip --json`；Windows/Linux 两平台复算同 sha |
| 本地制品保留路径 | `C:\Users\刘国良\AppData\Local\Temp\item117-phase1-lf-refreeze\dist\eaagp-node-pkg-1.0.0-p1-26-item117-lf1.zip`（及 `.manifest.json`/`.sha256`；构建/verify/测试/对比日志在上级目录）；**未入库/未发布/未部署**；Stage1 PASS 已获；新 E-00 已签（2026-12-27 11:20 CST item 213 e2979）；目标包仍未发布/未部署；W-0..W-5 须 A/C Go 后按受控交付路径交付，W-1 按冻结值校验 |
| 交付/变更边界 | 未发布生产静态工具目录、未改产品代码/迁移/开关/凭据；**执行时不得变更目标包未经 A/C 复核/Owner 新 E-00 重签授权**；W-1 必须按上述 source/zip sha/size/fileCount/payloadDigest/manifest sha/标记/三能力校验，不符即 S0 停止 |

**基线包（C1 LF1，用于单独合规的基线修复路径）**

| 冻结项 | 冻结值 / 证据 |
|---|---|
| 基线源 commit SHA | **`00dc6248a4fbf95118be20725e2688b982a9b3e0`**；隔离净源 worktree `C:\Users\刘国良\AppData\Local\Temp\item117-phase1-lf-refreeze\src-00dc624`；同 PR #183 构建器 |
| 基线包版本/文件名 | **`1.0.0-p1-25-b1-lf1`**；`eaagp-node-pkg-1.0.0-p1-25-b1-lf1.zip`；包内 `node-agent/package.json` 仍 `1.0.0-p1-24`（既有标注差异） |
| zip SHA256 / 大小 / 文件数 | zip sha256 **`c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630`**；**206,373 B**；`fileCount=72`；`totalBytes=499,505`；`payloadDigest` **`sha256:8c2844f7d494978bd8542b929a5f1d7e62e123bfbd15adec67fcc38c2c63443d`**；`.sha256` 104 B/sha256 **`cafa06ef7d714877a89877da016be152f0e40a9e2cda2b23b1c557b3953fe3e3`**；secret scan 0 |
| MANIFEST（embedded / 兄弟） | 嵌入 `MANIFEST.json`：**13,904 B**，sha256 **`42c6fca1b922aca0adb708b55a28139a82617ea68868cd8f29b85cd75e5feb16`**；兄弟 `eaagp-node-pkg-1.0.0-p1-25-b1-lf1.manifest.json`：**14,078 B**，sha256 **`b97fffeb4f6ee1c2ed21871cb36d3f0aba1382b5f5b261aa0c5f36d664073e3b`** |
| 关键文件 SHA256（MANIFEST 记录） | `node-agent/node-agent.mjs` `b72acb88a305d027e38a45d8dd90d9589a395247843a8329cda7ef5fb5b504c6`（116,981 B）；`node-agent/session-protocol.mjs` `0b62ab6b339931e29276af83da846209101cf136a5ee86eedba9467998429971`（28,675 B）；`node-agent/session-client.mjs` `b25fb0baca1c6042df434a60e67c4929fa037a6b4595881102651bd7d25cdd26`（18,312 B）；`node-agent/session-ready.mjs` `59a69d6ca62ee32c07edd2984a4758cb97818092bb640eebd0154c3f1bc3d804`（20,123 B）；`node-agent/resident.mjs` `1cc4e5acdff25e4d3912a8fb52138c123736244eb253193c312f46819681c3f0`（9,291 B） |
| 标记/EOL/校验 | 旧两能力（`ontology.artifact.v1`、`knowledge.reference.v1`；**无 `context.provider.v1`**）；item117 标记 **0**；B-1 标记 **11**（命中 9 行）；**72/72 全 LF / CRLF=0**；`verify-node-pkg` **15/15 PASS**、secret scan 0；归一化内容 72/72 与旧基线 `da353ff1…` 相同；本地两次构建 MATCH=True；PR #183 Linux CI 交叉复算 zip sha `c1db68ad…` 与兄弟 manifest `b97fffeb…` 匹配 |
| 本地制品保留路径/用途 | `C:\Users\刘国良\AppData\Local\Temp\item117-phase1-lf-refreeze\dist\eaagp-node-pkg-1.0.0-p1-25-b1-lf1.zip`；**未安装、未发布、未在节点验证**；用于 C1 基线修复路径（Owner 2A-2 独立节点维护窗口安装两目录并校验 raw 72/72，随后 P0 按新基线复核） |

**旧冻结身份（superseded，保留历史/回滚点，不覆盖旧包/旧记录）**：
- 旧目标 `1.0.0-p1-26-item117`：zip sha256 `3eea21b2ccc0b51d11d4430262645ab7de45240756f0d62143e0b3fd75719523`、212,006 B、72 文件、totalBytes 525,590、payloadDigest `sha256:5e4f42e82873701e8a67b512177911b6f3faa776220380e90bae61b83bc455f4`、兄弟 manifest 14,023 B/sha `c29b81895d749c5d0942d2c8909ec7d5bf4565459f036d25b19ceefff865e0d5`；旧本地路径 `C:\Users\刘国良\AppData\Local\Temp\item117-freeze-ed05033\dist\` 未动；已 superseded。
- 旧基线 `1.0.0-p1-25-b1`：zip sha256 `da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb`、207,318 B、72 文件、totalBytes 509,601、payloadDigest `sha256:8e97ac33eddc0bec8903765cc91ec15de906288127b7cbfc0aa5cc1b1611d385`；未覆盖；已 superseded。
- **旧 E-00（2026-12-25 event `e2500`）绑定旧目标 `1.0.0-p1-26-item117`，随旧身份一并 superseded；不可执行**（见 §8）。

**冻结构建/校验输出摘要**（本地隔离临时目录 `C:\Users\刘国良\AppData\Local\Temp\item117-phase1-lf-refreeze\logs\`；原文 `target-build1/2.json.txt`、`baseline-build1/2.json.txt`、`target-verify.json.txt`、`baseline-verify.json.txt`、`markers.json`、`package-compare.json`、`manifest-raw-match.json`、`targeted-tests.txt`）：

```text
target build:   {"ok":true,"version":"1.0.0-p1-26-item117-lf1","zipSha256":"782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0","zipSize":211043,"fileCount":72,"totalBytes":515237,"payloadDigest":"sha256:d5c6dc4b9f92e69e92530feba3f1e2530407b50c3ff8fa946474bf73c26bb4a8","secretFindings":0,"eol":{"textFiles":72,"binaryFiles":0,"normalizedFiles":72,"crlfRemoved":10353,"loneCrRemoved":0}}
target verify:  {"ok":true,"zipSha256":"782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0","zipSize":211043,"version":"1.0.0-p1-26-item117-lf1","fileCount":72,"checks":"15/15 PASS","final":"verify-node-pkg: PASS (exit 0)"}
baseline build: {"ok":true,"version":"1.0.0-p1-25-b1-lf1","zipSha256":"c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630","zipSize":206373,"fileCount":72,"totalBytes":499505,"payloadDigest":"sha256:8c2844f7d494978bd8542b929a5f1d7e62e123bfbd15adec67fcc38c2c63443d","secretFindings":0,"eol":{"textFiles":72,"binaryFiles":0,"normalizedFiles":72,"crlfRemoved":10096,"loneCrRemoved":0}}
baseline verify:{"ok":true,"zipSha256":"c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630","zipSize":206373,"version":"1.0.0-p1-25-b1-lf1","fileCount":72,"checks":"15/15 PASS","final":"verify-node-pkg: PASS (exit 0)"}
node --check: 5/5 exit 0; targeted tests: 46/46; historical builder/script tests: 19/19; PR #183 WO Windows fail-closed tests: 23 pass / 0 fail / 0 skipped (incl. 5 ACL cases); non-json CLI target/baseline exit 0; Linux CI cross-check: TARGET/BASELINE zip+sibling manifest MATCH
```

**执行前冻结检查清单（C1 LF1；Stage1 PASS 已获；新 E-00 已于 2026-12-27 11:20 CST item 213 e2979 书面重签；2A-2/2A-3 已 A/C 最终见证 PASS WO。W-0..W-5 仍须 A/C 明确 Go 后才执行；任一开窗门控未满足 → 不开窗）**：
- [x] 目标/基线源 commit 已固定（`ed05033…` / `00dc624…`）；两包由隔离净源 worktree 使用 PR #183 构建器重建。
- [x] 新目标/基线 zip sha、大小、文件数、`totalBytes`、`payloadDigest`、embedded/sibling manifest sha/size、`.sha256`、关键文件 sha 已回填 §2.3 与 E-02。
- [x] 离线证据齐备：`verify-node-pkg` 15/15 PASS、secret scan 0、`node --check` 5/5、受影响单测 46/46、阶段 1 历史 builder/static 测试 19/19；PR #183 WO 收口 Windows fail-closed 测试 23 pass / 0 fail / 0 skipped（含 5 项 ACL + Resident 大小写 + TEMP 根拒绝等新用例）、non-json CLI exit 0、72/72 全 LF/0 CRLF、归一化 72/72 与旧包一致、两次构建/跨平台 CI 一致；PR #183 最终 r2 drill 证据已回填（REPORT 29,532 B/`598fc6b6…`、SHA256SUMS 5,130 B/`07e853c5…` 51/51 校验 0 bad/0 missing/0 extra、redaction 573 B/`5062d01e…` 0 findings、operator-witness.json PENDING 原封存不改；A/C 只读见证记录于 item 202/报告、results 31/31 PASS；旧 FAIL 目录冻结不变）。
- [x] 解包核对：目标三能力/`context.provider.v1`、item117 标记 9（6 行）、B-1 标记 11（9 行）；基线旧两能力、item117=0、B-1=11；`package.json` 版本差异已注明。
- [x] **旧目标/旧基线/旧 E-00 已标 superseded**（见上；不覆盖旧包/旧记录）。
- [x] **A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS（无阻断）**：残留 1–4 已关闭（ApprovedIdentities 完整字段+ExtractRoot/ZipPath 内部 MANIFEST 绑定、pre-backup 清单移入 backup try/恢复路径、README Resident XML 导出与演练/证据要求、备份 ACL 递归/`-AllowCrlfApproval`/`RESIDENT_CONFIG` 优先级/提权兜底）；builder/CLI/verify/node --check 5/5/受影响单测 46/46/阶段 1 历史 builder/static 测试 19/19；PR #183 WO 收口 Windows fail-closed 测试 23 pass / 0 fail / 0 skipped（含 5 项 ACL + Resident 大小写 + TEMP 根拒绝等新用例）；受控脚本仍 **PENDING A/C REVIEW**、未执行（详见 §2.5.1）。
- [x] **阶段 1 A/C 最终 PASS（2026-12-26）**：Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/sha256 ba07f354…7aaf（item 202）；**本 2A-1 文档观察修订 commit 为非阻断文档修订，待 A/C 复核（不称已复核）**。
- [x] **新 E-00 Owner 书面重签（2026-12-27 11:20 CST，item 213 event e2979）**：旧 E-00 superseded；新 E-00 绑定目标包 `1.0.0-p1-26-item117-lf1`（`782963ab…`）与基线包 `1.0.0-p1-25-b1-lf1`（`c1db68ad…`）。2026-12-26 e2789/e2850 的 2A 授权保留为历史。阶段 2B 已授权为 A/C Go 后即刻启动（4 小时截止，fail-closed 回滚 LF1）。**W-0..W-5 在 A/C Go 前仍 NOT RUN**。全文见 [item117-e00-stage2b-owner-authorization-20261227.md](item117-e00-stage2b-owner-authorization-20261227.md) 与 §8.3。
- [x] **前置维护窗口 / 2A-2/2A-3**：Owner 记录 2A-2/2A-3 已完成，A/C 最终见证 PASS WO（窗口 2026-12-27 10:28:39–10:47:19 CST；封存 `phase2a-20261227/` 只读不改）。本清单不重跑、不改该证据。阶段 2B 仍待 A/C Go。

### 2.4 resident 启动方式/路径与配置变更（**升级窗口零配置变更；S0-4 配置收敛/任务修改在Owner 2A-2 独立节点维护窗口，当前 NOT RUN**）

| 配置项 | 现网/S0 现状 | 本窗口是否变更 | 说明 |
|---|---|---|---|
| 安装/启动路径 | `C:\eaagp\node-agent\resident.mjs` 监督 `node-agent.mjs`；`bundles` 在 `C:\eaagp\bundles` | **否**（仅替换 `node-agent` 与 `bundles` 文件，保留 `config.env` / `resident.env` / 信任库文件） | 复制前后 `config.env` / `resident.env` / 信任库文件 sha256 必须一致（硬校验，失败即回滚） |
| 计划任务/启动方式 | **唯一规范任务 `MfgDshNodeAgentSystem`**（SYSTEM/Highest、仅 Boot 触发、PT0S、RestartOnFailure 3×PT1M、电池允许）；遗留 `MfgDshNodeAgentResident`（SYSTEM/Limited、Logon+Boot、PT72H、电池停）须由 Owner 2A-2 独立节点维护窗口备份 XML 后**禁用（不删除）**；**不新增 Logon 触发**；`npm run resident` / `npm run resident:stop` | **否**（升级窗口不改任务定义） | 由规范任务托管时使用 `Stop-ScheduledTask` / `Start-ScheduledTask`；W-2/W-3 只使用 P0 固化的 `MfgDshNodeAgentSystem` 并显式过滤 Disabled 遗留任务（`ENABLED_TASK_COUNT=1`）；**不得同时用前台 `npm run resident` 与计划任务双启**（共享运行锁）。PR #183 `deploy/node/install-resident-task.cmd` 为遗留 tombstone（拒绝注册/运行）；`deploy/node/install-system-task.cmd` 按导出 XML 注册且需显式 `/INSTALL`（RECONSTRUCTED/PENDING A/C REVIEW）；**均未执行**。心跳 stale 监控列为后续独立小项，不阻断本次 |
| `MTLS_CLIENT_CERT_FILE` / `MTLS_CLIENT_KEY_FILE` / `MTLS_CA_FILE` | 已配置在受限 `resident.env`（生产必需） | **否** | 只确认键存在与文件可读（ACL）；不读取/不打印内容；不改证书 |
| `RUNTIME_IDENTITY_ENABLED` | 期望 `true`（RIT；生产 `RUNTIME_IDENTITY_MODE=enforce`） | **否** | 窗口前确认键值（非密）；升级后日志确认 RIT 正常、无 401 |
| `RIT_SCOPES` / `RIT_RESOURCE_ID` / `RIT_TTL_SECONDS` / `RIT_REFRESH_BEFORE_SECONDS` / `RIT_SPAWN_MIN_REMAINING_SECONDS` / `RIT_LEGACY_FALLBACK` | 既有配置（`RIT_RESOURCE_ID` 默认取 `SESSION_RESOURCE_ID`；TTL 默认 300s/上限 3600s；`RIT_LEGACY_FALLBACK` 默认关闭） | **否** | 不新增/不改 scope/TTL/回退开关；窗口前只读确认键值（不打印 token） |
| `SESSION_PROTOCOL_ENABLED` | S0 现状：`resident.env` 缺该键、`config.env` 有 `SESSION_PROTOCOL_ENABLED`；S0-4 定案要求维护窗口后 `resident.env` 含 `SESSION_PROTOCOL_ENABLED=true` | **否**（升级窗口零配置变更） | CONTEXT 回显依赖会话协议开启；维护窗口补齐并验证后，升级窗口只读确认存在/为 true 且 sha 不变 |
| `SESSION_RESOURCE_ID` / `SESSION_TENANT_ID` | 期望 `dshres.tenant-a.node.win.1.dsh.win.1` / `tenant-a` | **否** | 窗口前只读确认 |
| `SESSION_PENDING_ROUTE` | `nodes` | **否** | 保持 `nodes`；不切回 legacy |
| `SESSION_TRUSTED_PUBLIC_KEYS_FILE` / `SESSION_RESOURCE_PRIVATE_KEY` | S0 现状：`resident.env` 缺 `SESSION_TRUSTED_PUBLIC_KEYS_FILE`；`config.env` 含 inline `SESSION_TRUSTED_PUBLIC_KEYS`（无 `_FILE`）；节点无 session 信任库 JSON 文件。**Owner 定案方案 1**：`_FILE` 优先；维护窗口生成受限 `session-trusted-public-keys.json`（JSON 合法、严格 ACL：仅 NT AUTHORITY\SYSTEM（FullControl）+ BUILTIN\Administrators（FullControl）+ 明确指定的节点本机 ops/交互账户（仅 Read 或 ReadAndExecute（白名单位掩码：允许 Read/ReadAndExecute + Get-Acl/icacls 可能附带的 Synchronize；任何其它权限位如 Write/Modify/Delete/DeleteSubdirectoriesAndFiles/ChangePermissions/TakeOwnership/FullControl 等均 FAIL；需与维护窗口实际 ACL 一致并记录）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user 形式；不可解析即 FAIL）；额外/未知主体、Deny、继承未关/继承 ACE 即 FAIL；P0 现场未记录/无法解析该账户亦 FAIL）、key 名非空；非打印 keyId/指纹核验）并在 `resident.env` 写入绝对路径；同批卫生移除 `config.env` inline 残留、收紧 ACL、UTF-8 无 BOM、归档/移除陈旧 `node-agent\resident.env` | **否**（升级窗口零配置变更） | 升级窗口只确认 `_FILE` 存在/绝对路径/信任库文件存在可读/JSON/ACL/密钥名非空且 sha 停前一致；不打印密钥内容。`RELEASE_TRUSTED_PUBLIC_KEYS` 迁移另案；`task_run_lease_binding` ACTIVE=23 另案 |
| `CONTROL_PLANE` | 生产 HTTPS 治理面 | **否** | 不改 |
| 进程名/服务配置 | Windows `node.exe` 运行 `resident.mjs`（supervisor）与子进程 `node-agent.mjs`；服务由规范任务 `MfgDshNodeAgentSystem` 与 Machine 级 `RESIDENT_CONFIG` 托管；遗留 `MfgDshNodeAgentResident` 由维护窗口禁用（不删除） | **否** | 启停使用规范任务；不新增服务/任务定义；不改 Principal/Trigger；不新增 Logon 触发 |
| 旧配置备份与恢复点 | 备份 `config.env`、`resident.env`、信任库文件、`node-agent/`、`bundles/` 到 `C:\eaagp\backups\item117-node-<stamp>\`（目录 ACL 按受控脚本实际：`inheritance:r` 仅 NT AUTHORITY\SYSTEM + BUILTIN\Administrators + 当前 ops SID（FullControl；递归校验全部文件/子目录/元数据；其他主体拒绝）；只记录 sha256，不输出内容）；恢复点 `RBK-ITEM117-NODE-<stamp>`；任务 XML 备份与禁用/启用记录由 Owner 2A-2 独立节点维护窗口归档 | **否（零配置变更）** | 若复制导致配置/信任库 sha 变化即触发回滚；回滚时先核对配置 sha，**仅异常（≠停前值）时**从备份还原并核对回停前值（统一口径见 §4.3） |
| 产品代码/能力声明 | 目标 `1.0.0-p1-26-item117-lf1`（源 `ed05033`）已含 PR #178 三能力（`ontology.artifact.v1`/`knowledge.reference.v1`/`context.provider.v1`）与 item 117；基线 `1.0.0-p1-25-b1(-lf1)` 仅两能力（不含 `context.provider.v1`） | **否（仅替换冻结目标包）** | 升级后心跳 `node.capabilities` 应回显三能力（缺 `context.provider.v1` 即失败/回滚；若冻结包未含则 CONTEXT 回显 BLOCKED/NOT RUN）；不夹带产品代码/DB 写；见 §0、§2.3、§3.1、§6 #3 |
| 治理面 env/schema/迁移/MARKET 开关 | `MARKET_*` absent；`AUTHZ_PEP_MODE` unset；migrations 88；`task_run_lease_binding` ACTIVE=23 为历史观察项 | **否** | 本窗口零变更；不写 DB；ACTIVE=23 另案，不夹带 |

**结论（统一口径）**：本窗口**维持零配置变更**（仅包替换 + 重启）；`config.env`/`resident.env`/信任库文件应保持停前字节/摘要；任务定义不变。若复制导致配置 sha 变化即触发失败回滚；回滚默认不覆盖配置，仅当配置 sha 与停前值不一致时进入 §4.3「配置异常恢复分支」从备份还原并核对回停前值；任何配置异常均记录并通知 A/C。**S0-4 配置收敛、S0-1/2 任务修改、S0-3 C1 基线修复均在 Owner 2A-2 独立节点维护窗口执行；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包部署/W-0..W-5/新 E-00；2A-1/2A-2/2A-3 另行执行/待 A/C 见证，当前全部 NOT RUN。** 心跳 stale 监控（长时间无心跳告警）列为后续独立小项，不阻断本次阶段 1。

#### 2.4.1 节点维护窗口（S0-1/2 + S0-3 C1 仅基线 + S0-4 方案 1；**Owner 2026-12-26 14:28 CST item 208 event e2789 授权 2A-2；另行执行/待 A/C 见证；当前 NOT RUN**）

> 本节记录 Owner 2026-12-26 定案的最小方案与 Owner 2A-2 授权范围（item 208 event `e2789`）；2A-2 另行执行/待 A/C 见证，当前 **NOT RUN**；本节不是执行记录、不表示已执行；不得与升级窗口合并；先备份/留证、零秘密输出、失败即停止并回滚；不删除备份/旧任务/旧包；不与 item 182 LAB 混用。

**2A-2 baseline-only 硬门（文档级；当前 NOT RUN；不得执行目标包）**：Owner 2026-12-26 14:28 CST item 208 event e2789 授权 2A-2 独立节点维护窗口，但 **2A-2 仅允许 LF1 基线包 `1.0.0-p1-25-b1-lf1`**（文件名 `eaagp-node-pkg-1.0.0-p1-25-b1-lf1.zip`；zip sha256 `c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630`；大小 `206,373 B`；`payloadDigest` `sha256:8c2844f7d494978bd8542b929a5f1d7e62e123bfbd15adec67fcc38c2c63443d`；72 文件；兄弟 manifest sha `b97fffeb4f6ee1c2ed21871cb36d3f0aba1382b5f5b261aa0c5f36d664073e3b`）；**严禁**使用/安装目标包 `1.0.0-p1-26-item117-lf1`（zip `782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0`/211,043 B/`payloadDigest` `sha256:d5c6dc4b9f92e69e92530feba3f1e2530407b50c3ff8fa946474bf73c26bb4a8`）或任何非基线身份包。A/C 预检必须对**包路径/文件名、版本、zip sha256/大小、嵌入 manifest sha256、`payloadDigest`、`fileCount=72`**逐项记录并见证；路径未设置、身份不匹配、出现目标包身份或任一字段缺失即 fail-closed 停止，不得进入 2A-2 的任何写入步骤。**PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`（B 同步；README 2A-2 段（行 204-243）；A/C 2A-1(b) 复核历史：@cd5a2491 初评 PASS WO；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭）：README/PR body 对齐 baseline-only 硬拒 target/2A-1(b) 完成、-ExerciseBackupAcl 收紧为仅 role+TEMP、Windows fail-closed 23 pass/0 fail/0 skipped（含 5 ACL + Resident 大小写 + TEMP 根拒绝等新用例）；CI 6 checks 全绿/CLEAN）已在 `deploy/node/b-1-node-upgrade.ps1` 强制脚本层 `-Role MaintenanceBaselineOnly` 基线-only 角色门（缺失/未知角色 fail-closed；只接受基线身份、硬拒目标包/Resident 任务名；dry-run/`-Apply`/`-Rollback` 均受约束）；本 runbook 仍同时强制本节硬门 + A/C 预检命令/人工门控（双重防护），完整序列见 §2.4.2；受控文件最终哈希见 §2.5.1。** A/C 预检示例（只读；参数为冻结基线值）：

```powershell
$baselineExpectedVersion = '1.0.0-p1-25-b1-lf1'
$baselineExpectedZipSha  = 'c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630'
$baselineExpectedSize    = 206373
$baselineExpectedPayloadDigest = 'sha256:8c2844f7d494978bd8542b929a5f1d7e62e123bfbd15adec67fcc38c2c63443d'
$targetForbiddenVersion  = '1.0.0-p1-26-item117-lf1'
$targetForbiddenZipSha   = '782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0'
$baselinePkgPath = 'PHASE2A2-BASELINE-CONTROLLED-PATH'   # A/C 预检并记录完整路径
if ($baselinePkgPath -like 'PHASE2A2-*') { throw 'PHASE2A2_PACKAGE_PATH_NOT_SET' }
if ((Split-Path $baselinePkgPath -Leaf) -match 'item117-lf1|p1-26') { throw 'PHASE2A2_TARGET_PACKAGE_FORBIDDEN' }
$baselineActualSha = (Get-FileHash -LiteralPath $baselinePkgPath -Algorithm SHA256).Hash.ToLower()
$baselineActualSize = (Get-Item -LiteralPath $baselinePkgPath).Length
if ($baselineActualSha -eq $targetForbiddenZipSha -or $baselineActualSha -ne $baselineExpectedZipSha -or $baselineActualSize -ne $baselineExpectedSize) { throw 'PHASE2A2_BASELINE_GATE_FAILED' }
$baselineManifestPath = 'PHASE2A2-BASELINE-MANIFEST-PATH'   # 嵌入/兄弟 manifest 受控副本；解包/解析后记录
if ($baselineManifestPath -like 'PHASE2A2-*') { throw 'PHASE2A2_MANIFEST_PATH_NOT_SET' }
$baselineManifest = Get-Content -LiteralPath $baselineManifestPath -Raw | ConvertFrom-Json
if ($baselineManifest.package.version -ne $baselineExpectedVersion -or [int]$baselineManifest.fileCount -ne 72 -or [string]$baselineManifest.payloadDigest -ne $baselineExpectedPayloadDigest -or [string]$baselineManifest.archive.sha256 -ne $baselineExpectedZipSha -or [int64]$baselineManifest.archive.size -ne $baselineExpectedSize) { throw 'PHASE2A2_BASELINE_MANIFEST_MISMATCH' }
if ($baselineManifest.package.version -eq $targetForbiddenVersion -or [string]$baselineManifest.archive.sha256 -eq $targetForbiddenZipSha) { throw 'PHASE2A2_TARGET_MANIFEST_FORBIDDEN' }
```

1. **S0-1/S0-2 任务合并**：用 `Export-ScheduledTask` 导出并备份 `MfgDshNodeAgentSystem`、`MfgDshNodeAgentResident` XML、任务文件 sha256/ACL、TaskCache Id、State/LastRunTime/LastTaskResult；**`install-system-task.cmd` 仅备份现有 `MfgDshNodeAgentSystem` XML；`MfgDshNodeAgentResident` XML 必须在禁用前单独导出备份（不依赖 `install-system-task.cmd`），记录时间戳、操作人 B/ops、A/C 见证、路径/sha256/ACL**；无第三个 `MfgDshNodeAgent*` 任务；按下述 **2A-2 Resident 禁用独立显式步骤** 备份后**禁用（不删除）`MfgDshNodeAgentResident`**（受控脚本不负责禁用 Resident）；确认仅 `MfgDshNodeAgentSystem` 为唯一 Enabled/Ready 任务且属性为 SYSTEM/Highest、仅 Boot 触发、PT0S、RestartOnFailure 3×PT1M、电池允许；**不新增 Logon 触发**；必要时使用 PR #183 `deploy/node/install-system-task.cmd`（需显式 `/INSTALL`，按导出 XML 注册；RECONSTRUCTED/PENDING A/C REVIEW），**不运行** `install-resident-task.cmd`（tombstone）；启动后验证单实例/锁唯一/RIT ready/心跳恢复；回滚按备份 XML 恢复并保留记录。
2. **S0-4 方案 1 配置收敛**：按字节备份 `config.env`/`resident.env`（记录 sha/ACL/mtime）；以**不打印值**方式从既有 inline 信任库提取/核验并生成受限 `session-trusted-public-keys.json`（JSON 合法、keyId/publicKey 非空、与治理面会话 Manifest 签名公钥一致；非打印 keyId/指纹核验；严格 ACL：仅 NT AUTHORITY\SYSTEM（FullControl）+ BUILTIN\Administrators（FullControl）+ 明确指定的节点本机 ops/交互账户（仅 Read 或 ReadAndExecute（白名单位掩码：允许 Read/ReadAndExecute + Get-Acl/icacls 可能附带的 Synchronize；任何其它权限位如 Write/Modify/Delete/DeleteSubdirectoriesAndFiles/ChangePermissions/TakeOwnership/FullControl 等均 FAIL；需与维护窗口实际 ACL 一致并记录）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user 形式；不可解析即 FAIL）；额外/未知主体、Deny、继承未关/继承 ACE 即 FAIL；P0 现场未记录/无法解析该账户亦 FAIL））；向 `resident.env` 写入/确认 `SESSION_PROTOCOL_ENABLED=true` 与 `SESSION_TRUSTED_PUBLIC_KEYS_FILE` 绝对路径（UTF-8 无 BOM，保持现有 CRLF 风格，仅追加/最小变更）；同批卫生：验证后**移除 `config.env` inline `SESSION_TRUSTED_PUBLIC_KEYS` 残留**、收紧 `config.env` ACL、UTF-8 无 BOM、归档/移除陈旧 `node-agent\resident.env`；只记录键名/存在性/sha/ACL，不打印内容；`RELEASE_TRUSTED_PUBLIC_KEYS` 迁移另案。回滚：停 resident → 恢复备份文件 → 移除新建信任库/恢复旧状态 → 按授权重启 → 核对 sha/ACL；保留记录。
3. **S0-3 C1 基线修复（仅基线包）**：在 Owner 2A-2 授权下，仅使用 LF1 基线包 `1.0.0-p1-25-b1-lf1`（`c1db68ad…91630`；不得使用目标包 `1.0.0-p1-26-item117-lf1`/`782963ab…`），A/C 按上行 baseline-only 硬门预检后，停规范任务→备份 `node-agent/`、`bundles/`、配置/信任库→复制 `node-agent` 与 `bundles` **两目录**（保留 config/resident/信任库；按 PR #183 受控脚本 allowlist/备份/回滚口径）→清理 2 个非 MANIFEST 测试文件（`bundles/artifact-skill-provider/test/provider.test.mjs`、`bundles/ontology-provider/test/provider.test.mjs`）→启动前对照 `1.0.0-p1-25-b1-lf1` embedded MANIFEST 完成 **72/72 raw sha256+size 校验**（0 CRLF）→启动规范任务并只读验证→保留备份与旧包；失败即回滚。**2A-2 另行执行/待 A/C 见证；当前 NOT RUN**。
4. **重跑 P0（2A-3）**：上述修复完成后，在 Owner 2A-3 授权下按 §2.1 更新后的 P0 执行；产出新脱敏证据与 SHA256SUMS，A/C 只读复核；**2A-3 另行执行/待 A/C 见证；当前 NOT RUN**。

**2A-2 Resident 禁用独立显式步骤（受控脚本不负责禁用 Resident；文档级；当前 NOT RUN；A/C 见证）**：
1. **备份/导出**：创建受限备份目录 `C:\eaagp\backups\item117-resident-task-<stamp>\`（ACL：`inheritance:r`，仅 NT AUTHORITY\SYSTEM、BUILTIN\Administrators、当前 ops SID FullControl；递归校验，其他主体拒绝），用 `Export-ScheduledTask` 导出 `MfgDshNodeAgentResident` XML，记录**时间戳、操作人 B/ops、A/C 见证、路径、XML sha256、备份目录/文件 ACL、原状态（TaskName/State/Principal/Triggers/Actions/Settings/LastRunTime/LastTaskResult）**；保存 `resident-before.txt`、`resident-info-before.txt`、`MfgDshNodeAgentResident.before.xml`、`resident-before.xml.sha256`、`resident-backup-acl.txt`；任一缺失/失败即停止。
2. **禁用（不删除）**：执行 `Disable-ScheduledTask -TaskName 'MfgDshNodeAgentResident'`；不删除任务、不改 XML/触发器、不新增 Logon 触发。
3. **证据门控**：确认 `MfgDshNodeAgentResident` 仍存在且 State=`Disabled`；`MfgDshNodeAgentSystem` 为唯一 Enabled/Ready 且属性符合（SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许）；记录前后状态、命令/输出、时间戳、B/ops、A/C 见证，形成 `resident-disable-gate.txt`；未通过不得继续 2A-2 后续步骤或 2A-3。
4. **回滚**：按备份 XML/原状态恢复任务并记录；不删除备份/旧任务。

```powershell
# 示例（仅在授权 2A-2 窗口由 B/ops 执行并 A/C 见证；当前 NOT RUN）
$opsAccount = 'PHASE2A2-OPS-ACCOUNT'   # A/C 预检记录实际 DOMAIN\user；与 P0/W-2 同口径
if ($opsAccount -like 'PHASE2A2-*' -or [string]::IsNullOrWhiteSpace($opsAccount) -or $opsAccount -notmatch '^[^\\]+\\.+$' -or $opsAccount -match '\*') { throw 'PHASE2A2_OPS_ACCOUNT_NOT_SET_OR_INVALID' }
if ($opsAccount -match '(?i)^(BUILTIN\\)?(Users|Authenticated Users|Everyone)$' -or $opsAccount -match '(?i)^(NT AUTHORITY\\SYSTEM|BUILTIN\\Administrators)$') { throw 'PHASE2A2_OPS_ACCOUNT_FORBIDDEN' }
try { $ntAccount = New-Object System.Security.Principal.NTAccount -ArgumentList $opsAccount; $null = $ntAccount.Translate([System.Security.Principal.SecurityIdentifier]) } catch { throw 'PHASE2A2_OPS_ACCOUNT_UNRESOLVED' }
$resTaskName = 'MfgDshNodeAgentResident'
$resStamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$resBackupDir = "C:\eaagp\backups\item117-resident-task-$resStamp"
$E = "C:\eaagp\evidence\item117-2A2-$resStamp"
# 目录 ACL=inheritance:r 仅 SYSTEM/Administrators/当前 ops SID FullControl
New-Item -ItemType Directory -Force $resBackupDir,$E | Out-Null
icacls $resBackupDir /inheritance:r /grant "NT AUTHORITY\SYSTEM:(OI)(CI)F" "BUILTIN\Administrators:(OI)(CI)F" "${opsAccount}:(OI)(CI)F" | Out-Null
icacls $E /inheritance:r /grant "${opsAccount}:(OI)(CI)F" | Out-Null
$allowedResIds = @('NT AUTHORITY\SYSTEM','BUILTIN\Administrators',$opsAccount)
$resAclExtra = @((Get-Acl -LiteralPath $resBackupDir).Access | Where-Object { $_.IdentityReference.Value -notin $allowedResIds -or $_.AccessControlType -ne 'Allow' })
if ($resAclExtra.Count -gt 0) { throw 'PHASE2A2_RESIDENT_BACKUP_ACL_EXTRA' }
$resStateBefore = Get-ScheduledTask -TaskName $resTaskName | Select-Object TaskName,State,@{n='UserId';e={$_.Principal.UserId}},@{n='RunLevel';e={$_.Principal.RunLevel}},@{n='Actions';e={$_.Actions.Execute + ' ' + $_.Actions.Arguments}},@{n='Triggers';e={($_.Triggers | ForEach-Object CimClass.CimClassName) -join ','}},@{n='ExecutionTimeLimit';e={$_.Settings.ExecutionTimeLimit}},@{n='LastRunTime';e={$_.LastRunTime}},@{n='LastTaskResult';e={$_.LastTaskResult}}
$resStateBefore | Format-List | Out-String | Tee-Object "$E\resident-before.txt"
Get-ScheduledTaskInfo -TaskName $resTaskName | Out-String | Tee-Object "$E\resident-info-before.txt"
Export-ScheduledTask -TaskName $resTaskName | Set-Content -LiteralPath "$resBackupDir\MfgDshNodeAgentResident.before.xml" -Encoding Unicode
$resXmlSha = (Get-FileHash -LiteralPath "$resBackupDir\MfgDshNodeAgentResident.before.xml" -Algorithm SHA256).Hash.ToLower()
"RESIDENT_XML_SHA256=$resXmlSha PATH=$resBackupDir\MfgDshNodeAgentResident.before.xml" | Tee-Object "$E\resident-before.xml.sha256"
(Get-Acl -LiteralPath $resBackupDir).Access | Select-Object IdentityReference,FileSystemRights,IsInherited | Out-String | Tee-Object "$E\resident-backup-acl.txt"
Disable-ScheduledTask -TaskName $resTaskName | Out-Null
$resTasksAfter = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' })
$resEnabledAfter = @($resTasksAfter | Where-Object { $_.State -ne 'Disabled' })
$resAfter = @($resTasksAfter | Where-Object { $_.TaskName -eq $resTaskName -and $_.State -eq 'Disabled' })
if ($resAfter.Count -ne 1 -or $resEnabledAfter.Count -ne 1 -or $resEnabledAfter[0].TaskName -ne 'MfgDshNodeAgentSystem') { throw 'PHASE2A2_RESIDENT_DISABLE_GATE_FAILED' }
"RESIDENT_STATE_AFTER=Disabled RESIDENT_EXISTS=1 SYSTEM_UNIQUE_ENABLED=1" | Tee-Object "$E\resident-disable-gate.txt"
```

#### 2.4.2 2A-2 独立节点维护命令序列（baseline-only；文档级；当前 NOT RUN；A/C 逐项见证）

> 仅限 Owner 2026-12-26 14:28 CST item 208 event `e2789` 授权的 2A-2 窗口；B/ops 执行、A/C 逐项见证。**顺序固定**：受控文件交付与 SHA/ACL 校验 → Resident XML 备份导出 → S0-4 方案1 非打印配置收敛/卫生项 → 禁用（不删）Resident 并确认 System 唯一 Enabled → 受控脚本仅基线包安装（基线-only 双重门）→ 启动 System 恢复 → 逐项只读验证 → 失败/中止回滚（恢复 Resident XML/重新启用）。每步记录时间戳、操作人 B/ops、A/C 见证、脱敏命令/输出、路径/sha256/ACL/状态；任一步失败/证据缺失即停止，不得跳步、不得夹带目标包/W-0..W-5/新 E-00。

**双重 baseline-only 门（必须同时满足；A/C 开窗前与执行前各校验一次）**：
- **(a) 脚本层角色门**：PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`（B 同步；README 2A-2 段（行 204-243）；A/C 2A-1(b) 复核历史：@cd5a2491 初评 PASS WO；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭）：README/PR body 对齐 baseline-only 硬拒 target/2A-1(b) 完成、-ExerciseBackupAcl 收紧为仅 role+TEMP、Windows fail-closed 23 pass/0 fail/0 skipped（含 5 ACL + Resident 大小写 + TEMP 根拒绝等新用例）；CI 6 checks 全绿/CLEAN）在 `deploy/node/b-1-node-upgrade.ps1` 强制 **`-Role MaintenanceBaselineOnly`**：缺失/未知/伪造角色 fail-closed（`ROLE_REQUIRED`/`ROLE_REJECTED`）；仅接受基线 `1.0.0-p1-25-b1-lf1`（72 文件、zip `c1db68ad…91630`、`payloadDigest` `8c2844f7…63443d`、嵌入 manifest `42c6fca1…fb16`/13,904 B、兄弟 manifest `b97fffeb…073e3b`/14,078 B（存在时）），硬拒绝目标 `1.0.0-p1-26-item117-lf1`/`782963ab…`（`BASELINE_ONLY_VERSION_REJECTED`）；dry-run/`-Apply`/`-Rollback` 均需该角色；目标升级角色未实现（另授权/另 commit）；若最终参数名/角色值变化，以 PR #183 最终 README 与 B 同步为准。
- **(b) runbook 硬编码基线身份 + 命令白名单 + A/C 预检**：执行 §2.4.1 的 baseline-only 硬门预检并由 A/C 见证记录包路径/版本/zip sha256+大小/`payloadDigest`/嵌入 manifest sha256/`fileCount=72`；只允许白名单中的基线包路径/版本/sha；严禁目标包路径/版本/sha；缺失/未知角色/身份不符 fail-closed。
- **受控脚本 Stop/Start/Skip 行为（Resident 已 Disabled、System 为唯一 Enabled；与 PR #183 README 2A-2 段（行 204-243） 一致）**：默认 `-TaskName` 为 `MfgDshNodeAgentSystem`；`TaskName=MfgDshNodeAgentResident`/`mfgdshnodeagentresident`/`MFGDSHNODEAGENTRESIDENT` 等大小写不敏感（`-eq`）在任何 lookup/动作前即失败 `TASK_NAME_NOT_ALLOWED`；`-Role MaintenanceBaselineOnly`/`-ExpectedVersion` 保持大小写敏感（`-cne`）；Disabled Resident 从不被查询/停止/启动/重新启用/视为失败；脚本不含 `Enable-ScheduledTask`/`Disable-ScheduledTask`（Resident 禁用由本 runbook 独立步骤完成）。**2A-2 不得传 `-SkipTaskStop` 或 `-SkipTaskStart`**：dry-run 不触任何任务；`-Apply` 仅当 System `Running` 时查询/停止 System（System `Ready` 时不停止），随后 `Start-ScheduledTask` 启动 System；`-SkipTaskStop`/`-SkipTaskStart` 仅用于已静默隔离演练（不存在 fake task name），不用于 2A-2；`-Apply` 仅在 A/C 预检/授权后用于步骤 5；dry-run/回滚同受 `-Role MaintenanceBaselineOnly` 约束；回滚含恢复 Resident XML/重新启用。最终参数/语义以 PR #183 README 2A-2 段（行 204-243）（最终 head f86fd002）为准。
- **与 `install-system-task.cmd` 前置检查的顺序**：若 System 任务已按既有一致性存在，2A-2 不需要运行 `install-system-task.cmd`；如确需重建/注册 System 任务，须在 Resident 已备份并 Disabled（本序列步骤 2–4）之后执行，且其前置检查（legacy Resident 非 Disabled 阻塞、`/F` 前备份 System XML、显式 `/INSTALL`、Administrator 检查）与 `b-1-node-upgrade.ps1` 的 Stop/Start 语义不冲突；顺序固定为 `Resident 备份→禁用→（如需）install-system-task.cmd→b-1-node-upgrade.ps1 -Role MaintenanceBaselineOnly→System 启动/只读验证`。

**步骤 1 — 受控文件交付、SHA256 与 ACL 校验（A/C 见证）**
```powershell
$opsDir = 'C:\eaagp\ops\item117-<stamp>'   # 受控带外交付；不得覆盖 node-agent/install-*.cmd
# 目录/文件 ACL：inheritance:r；仅 SYSTEM/Administrators/当前 ops SID FullControl；Get-Acl/icacls 复核并记录 ops-files-acl.txt
# 逐文件核对 PR #183 deploy/node/ 受控文件 SHA256（以 PR #183 最终哈希表为准）与交付路径/时间/操作者/A/C 见证；任一不符 fail closed
```

**步骤 2 — 导出并备份 Resident XML（禁用前；含原状态/ACL/sha/见证）**
```powershell
$resTaskName = 'MfgDshNodeAgentResident'
$resStamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$resBackupDir = "C:\eaagp\backups\item117-resident-task-$resStamp"
$E = "C:\eaagp\evidence\item117-2A2-$resStamp"
# 目录 ACL=inheritance:r 仅 SYSTEM/Administrators/当前 ops SID FullControl（按 §2.4.1/P0/W-2 口径校验）
New-Item -ItemType Directory -Force $resBackupDir,$E | Out-Null
Export-ScheduledTask -TaskName $resTaskName | Set-Content -LiteralPath "$resBackupDir\MfgDshNodeAgentResident.before.xml" -Encoding Unicode
$resXmlSha = (Get-FileHash -LiteralPath "$resBackupDir\MfgDshNodeAgentResident.before.xml" -Algorithm SHA256).Hash.ToLower()
Get-ScheduledTask -TaskName $resTaskName | Select-Object TaskName,State,@{n='UserId';e={$_.Principal.UserId}},@{n='RunLevel';e={$_.Principal.RunLevel}},@{n='Triggers';e={($_.Triggers | ForEach-Object CimClass.CimClassName) -join ','}},@{n='Actions';e={$_.Actions.Execute + ' ' + $_.Actions.Arguments}},@{n='ExecutionTimeLimit';e={$_.Settings.ExecutionTimeLimit}},@{n='RestartCount';e={$_.Settings.RestartCount}},@{n='LastRunTime';e={$_.LastRunTime}},@{n='LastTaskResult';e={$_.LastTaskResult}} | Format-List | Out-String | Tee-Object "$E\resident-before.txt"
Get-ScheduledTaskInfo -TaskName $resTaskName | Out-String | Tee-Object "$E\resident-info-before.txt"
"RESIDENT_XML_SHA256=$resXmlSha PATH=$resBackupDir\MfgDshNodeAgentResident.before.xml" | Tee-Object "$E\resident-before.xml.sha256"
(Get-Acl -LiteralPath $resBackupDir).Access | Select-Object IdentityReference,FileSystemRights,IsInherited | Out-String | Tee-Object "$E\resident-backup-acl.txt"
```

**步骤 3 — S0-4 方案 1：非打印生成/校验信任库（三主体 ACL）+ resident.env 两键 + 同批卫生项**
```powershell
$opsAccount = 'PHASE2A2-OPS-ACCOUNT'   # A/C 记录实际 DOMAIN\user；与 P0/W-2 同口径；placeholder/空/通配符/非 DOMAIN\user/Users/Authenticated Users/Everyone/SYSTEM/Administrators/不可解析均 fail closed
$cfg = 'C:\eaagp\secrets\resident.env'
$cfgEnvPath = 'C:\eaagp\node-agent\config.env'
$residentBefore = Get-Content -LiteralPath $cfg -Raw
$trustLine = [regex]::Match($residentBefore, '(?m)^\s*SESSION_TRUSTED_PUBLIC_KEYS_FILE\s*=\s*(.+?)\s*$')
$trustPath = if ($trustLine.Success) { $trustLine.Groups[1].Value.Trim().Trim('"') } else { 'C:\eaagp\secrets\session-trusted-public-keys.json' }
if (-not [System.IO.Path]::IsPathRooted($trustPath)) { throw '2A2_TRUSTED_PUBLIC_KEYS_FILE_NOT_ABSOLUTE' }
# 3.1 按字节备份 config.env/resident.env，记录 sha256/ACL/mtime；不打印值
# 3.2 非打印提取/核验既有 inline SESSION_TRUSTED_PUBLIC_KEYS：生成 session-trusted-public-keys.json（JSON 合法、keyId/publicKey 非空、与治理面会话 Manifest 签名公钥一致；只记录 keyId/指纹/sha，不打印/不落盘值）
# 3.3 信任库三主体 ACL：SYSTEM/Administrators FullControl + 明确 ops/交互账户仅 Read（白名单位掩码，含 Read/ReadAndExecute+Synchronize；实际 icacls 用 (R)/(RX)）；按 §2.1 P0/W-2 门复核继承已关/无 Deny/无额外主体
icacls $trustPath /inheritance:r /grant:r "NT AUTHORITY\SYSTEM:F" "BUILTIN\Administrators:F" "${opsAccount}:R" | Out-Null
# 3.4 resident.env 仅追加/确认 SESSION_PROTOCOL_ENABLED=true 与 SESSION_TRUSTED_PUBLIC_KEYS_FILE=<绝对路径>（UTF-8 无 BOM、保持 CRLF、不覆盖其他键、不打印值）
# 3.5 同批卫生：验证后移除 config.env inline SESSION_TRUSTED_PUBLIC_KEYS 残留；收紧 config.env ACL（无 Users/Authenticated Users/Everyone 宽写）；UTF-8 无 BOM 保持 CRLF；归档/移除陈旧 C:\eaagp\node-agent\resident.env
$residentAfter = Get-Content -LiteralPath $cfg -Raw
$trustLineAfter = [regex]::Match($residentAfter, '(?m)^\s*SESSION_TRUSTED_PUBLIC_KEYS_FILE\s*=\s*(.+?)\s*$')
$trustPathAfter = if ($trustLineAfter.Success) { $trustLineAfter.Groups[1].Value.Trim().Trim('"') } else { '' }
if ($residentAfter -notmatch '(?m)^\s*SESSION_PROTOCOL_ENABLED\s*=\s*true\s*$' -or -not $trustPathAfter -or -not [System.IO.Path]::IsPathRooted($trustPathAfter) -or -not (Test-Path -LiteralPath $trustPathAfter -PathType Leaf)) { throw '2A2_S04_KEYS_OR_TRUST_STORE_GATE_FAILED' }
if ($trustPathAfter -ne $trustPath) { throw '2A2_TRUST_STORE_PATH_MISMATCH' }
if (Test-Path -LiteralPath $cfgEnvPath) { if ((Get-Content -LiteralPath $cfgEnvPath -Raw) -match '(?m)^\s*SESSION_TRUSTED_PUBLIC_KEYS\s*=') { throw '2A2_CONFIG_ENV_INLINE_RESIDUAL' } }
if (Test-Path -LiteralPath 'C:\eaagp\node-agent\resident.env') { throw '2A2_STALE_RESIDENT_ENV_PRESENT' }
# 并将信任库 ACL/JSON/键名/两键/卫生结果写入 2a2-s04-gate.txt（不打印值）；任一不符 fail closed
```

**步骤 4 — 禁用（不删）Resident 并确认 System 唯一 Enabled（不新增 Logon）**
```powershell
Disable-ScheduledTask -TaskName 'MfgDshNodeAgentResident' | Out-Null
$resTasksAfter = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' })
$resEnabledAfter = @($resTasksAfter | Where-Object { $_.State -ne 'Disabled' })
$resAfter = @($resTasksAfter | Where-Object { $_.TaskName -eq 'MfgDshNodeAgentResident' -and $_.State -eq 'Disabled' })
if ($resAfter.Count -ne 1 -or $resEnabledAfter.Count -ne 1 -or $resEnabledAfter[0].TaskName -ne 'MfgDshNodeAgentSystem') { throw '2A2_RESIDENT_DISABLE_GATE_FAILED' }
"RESIDENT_STATE_AFTER=Disabled RESIDENT_EXISTS=1 SYSTEM_UNIQUE_ENABLED=1" | Tee-Object "$E\resident-disable-gate.txt"
```

**步骤 5 — 受控脚本仅基线包安装（baseline-only 双重门；dry-run 后 `-Apply`）**
```powershell
$script = 'C:\eaagp\ops\item117-<stamp>\b-1-node-upgrade.ps1'
$extract = 'C:\eaagp\nodepkg-1.0.0-p1-25-b1-lf1'
$zip = 'C:\eaagp\eaagp-node-pkg-1.0.0-p1-25-b1-lf1.zip'
# A/C 先见证 §2.4.1 baseline-only 硬门预检（路径/版本/zip sha256+size/payloadDigest/嵌入 manifest sha256/fileCount=72）
powershell -NoProfile -ExecutionPolicy Bypass -File $script -Role MaintenanceBaselineOnly -ExtractRoot $extract -ZipPath $zip -ExpectedVersion 1.0.0-p1-25-b1-lf1 -ExpectedFileCount 72 -ExpectedZipSha256 c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630
# 以上 dry-run 通过并经 A/C 见证后（不得传 -SkipTaskStop/-SkipTaskStart；参数以 PR #183 最终 README 为准）：
powershell -NoProfile -ExecutionPolicy Bypass -File $script -Role MaintenanceBaselineOnly -ExtractRoot $extract -ZipPath $zip -ExpectedVersion 1.0.0-p1-25-b1-lf1 -ExpectedFileCount 72 -ExpectedZipSha256 c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630 -Apply
```
门控：脚本拒绝任何非基线/目标包/未知角色；仅允许上述基线身份；不得传目标包 `1.0.0-p1-26-item117-lf1`/`782963ab…`；记录 dry-run/Apply 脱敏输出、备份目录、`ROLLBACK.txt`、hash/时间/B/ops/A/C 见证。

**步骤 6 — 启动 System 恢复与逐项只读验证（A/C 见证）**
```powershell
Start-Sleep -Seconds 60
$sys = Get-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'
$res = Get-ScheduledTask -TaskName 'MfgDshNodeAgentResident'
if ($sys.State -notin @('Running','Ready')) { throw '2A2_SYSTEM_NOT_RUNNING_OR_READY' }  # 若脚本未启动且经 A/C 见证，可明确执行 Start-ScheduledTask -TaskName 'MfgDshNodeAgentSystem'
if ($res.State -ne 'Disabled') { throw '2A2_RESIDENT_NOT_DISABLED' }
$procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
if ($procs.Count -lt 1) { throw '2A2_RESIDENT_PROCESS_MISSING' }
```
逐项只读验证并记录 `2a2-post-verify.txt`：**单 Enabled System + 1 Disabled Resident**；单进程/单锁；心跳新鲜 ≤60s；RIT ready；两键/信任库/ACL/卫生项符合步骤 3 门控；无错误日志；治理面未变（healthz 200/容器/镜像/restart 与基线一致）。任一不符即停止并转步骤 8 回滚；证据封存、A/C 见证签字（只读）。

**步骤 7 — 证据归档/门控**：汇总步骤 1–6 的时间戳/操作人 B/ops/A/C 见证/命令输出/路径/sha256/ACL/原状态/门控结果/备份目录/`ROLLBACK.txt`；生成 `2A2-REPORT`/`SHA256SUMS`；缺任一证据即不得继续 2A-3。

**步骤 8 — 失败/中止回滚（含恢复 Resident XML/重新启用）**
```powershell
# 先回滚基线替换（脚本仅基线角色；备份目录取步骤 5 备份）
powershell -NoProfile -ExecutionPolicy Bypass -File $script -Role MaintenanceBaselineOnly -Rollback -Apply -BackupDir 'C:\eaagp\backups\item117-b1-node-upgrade-<stamp>'
# 若需恢复维护窗前 Resident 任务原状态（A/C/Owner 记录；不删除任务）：
Register-ScheduledTask -TaskName 'MfgDshNodeAgentResident' -Xml (Get-Content -LiteralPath "$resBackupDir\MfgDshNodeAgentResident.before.xml" -Raw) -Force | Out-Null
Enable-ScheduledTask -TaskName 'MfgDshNodeAgentResident' | Out-Null
```
验证 `ROLLBACK_CONFIG_SHA256_VERIFIED=True`、两目录/config/resident sha 恢复、Resident 原状态恢复（若执行）、System/进程/心跳/RIT/治理面恢复；记录 `ROLLBACK_RESULT` 与证据；保留全部备份/日志不删除；如 fail 则升级 A/C/Owner。

### 2.5 部署/替换与重启步骤（**旧 E-00 已 superseded；新 E-00 已于 2026-12-27 11:20 CST 书面重签；12-26 窗口已取消；以下步骤须 A/C 明确 Go 后才执行；当前全部 NOT RUN**）

> 前置：§2.1 P0 通过（须在Owner 2A-2 独立节点维护窗口完成 S0-1/2、S0-3 C1、S0-4 方案 1 修复并获重跑 P0 授权后）；**Owner 新 E-00 书面重签**（旧 2026-12-25 event `e2500` 已 superseded；新 E-00 见 §8，**当前未签**）；Owner 2026-12-26 15:16 CST item 210 event e2850 已确认 2A-2/2A-3 顺延窗口 2026-12-27 13:30–18:00 CST（范围仍为 14:28 e2789；2A-1 最终 PASS 前不启动；窗口 ID 由 B/ops 记录）；A/C 见证就绪、证据目录创建/ACL、交付路径确认；目标包按 §2.3 冻结记录校验/取得（源 `ed05033`、`1.0.0-p1-26-item117-lf1`、zip sha `782963ab…bd2a0`、211,043 B、72 文件、`payloadDigest` `d5c6dc4b…6bb4a8`、嵌入 manifest sha `6a0afaae…e2e71`、verify 15/15、受影响单测 46/46、72/72 全 LF）；回滚点/备份目录确认；唯一规范任务 `MfgDshNodeAgentSystem` 且遗留 `MfgDshNodeAgentResident` 已 Disabled。**PR #183 `deploy/node/b-1-node-upgrade.ps1` 为受控重建 DRAFT（未执行，PENDING A/C REVIEW；最终文件哈希/交付/ACL/演练见 §2.5.1）；未来执行优先使用经 A/C 审核的受控脚本并保持同口径；旧包内 `node-agent/install-*.cmd` 为遗留风险，禁止运行/重装。执行时不得变更目标包未经 A/C 复核/Owner 授权；当前 NOT RUN。**
> **W-0～W-5 应在同一管理员 PowerShell 会话按顺序执行**；冻结值已填；仅窗口 ID 与受控交付路径在开窗前按新 E-00 填写（不得更改包内容/冻结值；本文件未执行）：
>
> ```powershell
> $version = '1.0.0-p1-26-item117-lf1'
> $zipSha  = '782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0'
> $size    = 211043
> $payloadDigest = 'sha256:d5c6dc4b9f92e69e92530feba3f1e2530407b50c3ff8fa946474bf73c26bb4a8'
> $embeddedManifestSha = '6a0afaae1dc3eb8c6e264cd10c8a0ae9395eeaad9c0d0884ed1ec0a1efd62e71'
> $siblingManifestSha = '3f896aa357893349b7f8f1ca354fa0d06e3a9c3032e1ca9fdb19d69890b18c10'
> $pkgSource = 'WINDOW-CONTROLLED-DELIVERY-PATH'   # 开窗前按新 E-00 填受控带外路径（或经 Owner 授权的发布 URL）；不得改写包内容
> $E       = 'C:\eaagp\evidence\item117-node-WINDOW'  # 把 WINDOW 替换为实际窗口标识
> $pkgDir  = "C:\eaagp\nodepkg-$version"
> if ($version -ne '1.0.0-p1-26-item117-lf1' -or $zipSha -ne '782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0' -or $size -ne 211043 -or $payloadDigest -ne 'sha256:d5c6dc4b9f92e69e92530feba3f1e2530407b50c3ff8fa946474bf73c26bb4a8') { throw 'FROZEN_PACKAGE_PARAMS_MISMATCH' }
> if ($pkgSource -like 'WINDOW-*' -or $E -like '*WINDOW*') { throw 'WINDOW_DELIVERY_PARAMS_NOT_SET' }
> ```

**W-0 开窗确认（只读 + 记录）**
1. 仅在 **Owner 另行书面授权的窗口**内执行（12-26 窗口已取消；2A-2/2A-3 顺延窗口 2026-12-27 13:30–18:00 CST 已由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认（范围仍为 14:28 e2789；2A-1 最终 PASS 前不启动；窗口 ID 由 B/ops 记录）；目标升级仍须新 E-00 重签）；记录窗口 ID、UTC/本地时间、B/ops 执行人、A/C 见证人、回滚负责人；核对 **Owner 新 E-00 书面授权记录**（§8 草案；当前未签）范围/回滚负责人/新冻结目标包 `1.0.0-p1-26-item117-lf1` 确认/停止条件/交付路径；确认 P0 已按新基线 PASS；确认唯一规范任务 `MfgDshNodeAgentSystem` 且遗留 `MfgDshNodeAgentResident` 已 Disabled（`ENABLED_TASK_COUNT=1`）；确认 `SESSION_PROTOCOL_ENABLED=true` 与 `SESSION_TRUSTED_PUBLIC_KEYS_FILE` 绝对路径在 `resident.env`、信任库文件存在/JSON 合法/严格 ACL（仅 NT AUTHORITY\SYSTEM Full + BUILTIN\Administrators Full + 明确指定的节点本机 ops/交互账户仅 Read 或 ReadAndExecute（白名单位掩码；Synchronize 允许；其它权限位 FAIL）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user/不可解析））、`config.env` inline 残留移除且无 BOM/宽写 ACL、陈旧 `node-agent\resident.env` 已归档/移除；确认仓库侧脱敏证据主路径（窗口前按授权创建并校验）且节点证据目录 `$E` ACL 仅 B/ops；确认 `MARKET_*` 保持 absent、`AUTHZ_PEP_MODE` unset、无 RUNNING TaskRun、治理面 healthz 200 并记录时间戳。
2. 停止条件确认：任一 P0 不符、任务/配置/信任库前置不符、意外生产变更、窗口外变更 → **S0 停止**。

**W-1 下载/解包目标包（不覆盖现网）**
```powershell
$zipName = "eaagp-node-pkg-$version.zip"
$zip = Join-Path $E $zipName
if ($pkgSource -match '^https?://') {
  Invoke-WebRequest -UseBasicParsing -Uri $pkgSource -OutFile $zip
} else {
  if (-not (Test-Path -LiteralPath $pkgSource)) { throw 'W1_SOURCE_MISSING' }
  Copy-Item -LiteralPath $pkgSource -Destination $zip -Force
}
$sha = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
if ($sha -ne $zipSha) { throw "W1_SHA_MISMATCH=$sha" }
if ((Get-Item $zip).Length -ne $size) { throw 'W1_SIZE_MISMATCH' }
if (Test-Path $pkgDir) { Remove-Item -Recurse -Force $pkgDir }
Expand-Archive -Path $zip -DestinationPath $pkgDir -Force
$m = Get-Content (Join-Path $pkgDir 'MANIFEST.json') -Raw | ConvertFrom-Json
if ($m.package.version -ne $version) { throw "W1_MANIFEST_VERSION=$($m.package.version)" }
if ([int]$m.fileCount -ne 72 -or $m.payloadDigest -ne $payloadDigest) { throw "W1_MANIFEST_IDENTITY_MISMATCH fileCount=$($m.fileCount) payload=$($m.payloadDigest)" }
$embedManifestPath = Join-Path $E "eaagp-node-pkg-$version.embedded-manifest.json"
Copy-Item -LiteralPath (Join-Path $pkgDir 'MANIFEST.json') -Destination $embedManifestPath -Force
$embedShaNow = (Get-FileHash -LiteralPath $embedManifestPath -Algorithm SHA256).Hash.ToLower()
if ($embedShaNow -ne $embeddedManifestSha) { throw "W1_EMBEDDED_MANIFEST_SHA_MISMATCH=$embedShaNow" }
"EMBEDDED_MANIFEST_SHA256=$embedShaNow" | Tee-Object "$E\w1-manifest-sha.txt"
$sibManifest = Join-Path $E "eaagp-node-pkg-$version.manifest.json"
if (Test-Path -LiteralPath $sibManifest) {
  $sibShaNow = (Get-FileHash -LiteralPath $sibManifest -Algorithm SHA256).Hash.ToLower()
  if ($sibShaNow -ne $siblingManifestSha) { throw "W1_SIBLING_MANIFEST_SHA_MISMATCH=$sibShaNow" }
  "SIBLING_MANIFEST_SHA256=$sibShaNow" | Tee-Object -Append "$E\w1-manifest-sha.txt"
}
# 冻结关键文件 hash 核对（W-1 按冻结记录校验，不一致即 S0）
$expectedKeyHashes = @{
  'node-agent/node-agent.mjs' = '097148cbe805701a9b4a9de2de56f09565ca814ab5986c56fce06cfd502eaccf'
  'node-agent/session-protocol.mjs' = '2191a06bf7def478db3b9af5ca5b6a3f0e59bdf7c72a72b1cb07fd270bf469ec'
  'node-agent/session-client.mjs' = 'ada48297bf0ff5e29935cd8104134bd3e0233f9f59a07bc7f786c0f08c7ed8ce'
  'node-agent/session-ready.mjs' = 'dd5a985027dbc493505a11c0b8207320d545c01eaa64b3b693352f7cc31c8746'
  'node-agent/resident.mjs' = '1cc4e5acdff25e4d3912a8fb52138c123736244eb253193c312f46819681c3f0'
}
foreach ($kv in $expectedKeyHashes.GetEnumerator()) {
  $p = Join-Path $pkgDir ($kv.Key -replace '/', '\')
  if (-not (Test-Path -LiteralPath $p)) { throw "W1_KEY_MISSING=$($kv.Key)" }
  if ((Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLower() -ne $kv.Value) { throw "W1_KEY_HASH_MISMATCH=$($kv.Key)" }
}
$item117 = (Select-String -Path (Join-Path $pkgDir 'node-agent\session-protocol.mjs') -Pattern 'verificationDigest|evaluationRunId' | Measure-Object).Count
$b1 = (Select-String -Path (Join-Path $pkgDir 'node-agent\session-client.mjs') -Pattern 'nodeSessions|pendingRoute' | Measure-Object).Count
$capOnt = (Select-String -Path (Join-Path $pkgDir 'node-agent\node-agent.mjs') -Pattern 'ontology\.artifact\.v1' | Measure-Object).Count
$capKnow = (Select-String -Path (Join-Path $pkgDir 'node-agent\node-agent.mjs') -Pattern 'knowledge\.reference\.v1' | Measure-Object).Count
$capCtx = (Select-String -Path (Join-Path $pkgDir 'node-agent\node-agent.mjs') -Pattern 'context\.provider\.v1' | Measure-Object).Count
if ($item117 -lt 2 -or $b1 -lt 1 -or $capOnt -lt 1 -or $capKnow -lt 1 -or $capCtx -lt 1) {
  throw "W1_MARKERS item117=$item117 b1=$b1 caps=$capOnt/$capKnow/$capCtx"
}
```
记录 `W1_OK zip_sha=… size=… manifest_version=… markers=…`；任何不符 → **S0 停止**，不解包/不替换。

**W-2 停 resident + 备份 + 替换 + 本地自检**
```powershell
# 记录停前基线：唯一规范任务必须是 MfgDshNodeAgentSystem；显式过滤 Disabled 遗留任务（避免 MATCH_COUNT=2 歧义）
$p0TaskLine = Get-Content "$E\p0-task-name.txt" -ErrorAction Stop
if ($p0TaskLine -notmatch 'TASK_NAME=MfgDshNodeAgentSystem(\s|$)') { throw 'W2_P0_TASK_NAME_INVALID' }
$taskName = 'MfgDshNodeAgentSystem'
$allTasksNow = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' })
$enabledNow = @($allTasksNow | Where-Object { $_.State -ne 'Disabled' })
$legacyNow = @($allTasksNow | Where-Object { $_.TaskName -eq 'MfgDshNodeAgentResident' })
if ($enabledNow.Count -ne 1 -or $enabledNow[0].TaskName -ne 'MfgDshNodeAgentSystem') { throw "W2_ENABLED_TASK_COUNT=$($enabledNow.Count) names=$($enabledNow.TaskName -join ',')" }
if ($legacyNow.Count -eq 1 -and $legacyNow[0].State -ne 'Disabled') { throw "W2_LEGACY_TASK_NOT_DISABLED=$($legacyNow[0].State)" }
$activeNamed = @(Get-ScheduledTask -TaskName $taskName -ErrorAction Stop | Where-Object { $_.State -in @('Running','Ready') })
if ($activeNamed.Count -ne 1) { throw "W2_CANONICAL_TASK_STATE=$($activeNamed.Count)" }
$legacyStateNow = if ($legacyNow.Count -eq 1) { $legacyNow[0].State } else { 'ABSENT' }
"TASK_NAME=$taskName LEGACY_TASK=MfgDshNodeAgentResident LEGACY_STATE=$legacyStateNow ENABLED_TASK_COUNT=$($enabledNow.Count)" | Set-Content "$E\w2-task-name.txt" -Encoding ascii
$cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if (-not $cfg) { $cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','User') }
if (-not (Test-Path $cfg)) { throw 'W2_RESIDENT_CONFIG_MISSING' }
# 升级窗口前置：维护窗口已按 S0-4 方案 1 完成配置收敛；本窗口不改配置/信任库
$residentRaw = Get-Content -LiteralPath $cfg -Raw
$trustFileLine = [regex]::Match($residentRaw, '(?m)^\s*SESSION_TRUSTED_PUBLIC_KEYS_FILE\s*=\s*(.+?)\s*$')
$trustPath = if ($trustFileLine.Success) { $trustFileLine.Groups[1].Value.Trim().Trim('"') } else { '' }
if (-not $trustPath -or -not [System.IO.Path]::IsPathRooted($trustPath) -or -not (Test-Path -LiteralPath $trustPath -PathType Leaf)) { throw 'W2_TRUST_STORE_PRECHECK_FAILED' }
if ($residentRaw -notmatch '(?m)^\s*SESSION_PROTOCOL_ENABLED\s*=\s*true\s*$') { throw 'W2_SESSION_PROTOCOL_NOT_ENABLED' }

# 停止计划任务 + 请求 supervisor 停止 + 清理残留进程
Stop-ScheduledTask -TaskName $taskName
$env:RESIDENT_CONFIG = $cfg
Push-Location 'C:\eaagp\node-agent'
npm run resident:stop
Pop-Location
Start-Sleep -Seconds 3
$procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
if ($procs.Count -gt 0) {
  $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Start-Sleep -Seconds 3
  $still = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
  if ($still.Count -gt 0) { throw "W2_PROCESSES_REMAIN=$($still.Count)" }
}

# 备份（停后备份；保留 config.env/resident.env；只记录摘要，不打印内容）
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$opsAccount = 'WINDOW-OPS-ACCOUNT'   # 窗口前填 B/ops 运行账户（DOMAIN\user；即明确指定的节点本机 ops/交互账户/当前 ops SID，用于备份目录 ACL）；仅在开窗时填
if ($opsAccount -like 'WINDOW-*' -or [string]::IsNullOrWhiteSpace($opsAccount) -or $opsAccount -notmatch '^[^\\]+\\.+$' -or $opsAccount -match '\*') { throw 'W2_OPS_ACCOUNT_NOT_SET_OR_INVALID' }
if ($opsAccount -match '(?i)^(BUILTIN\\)?(Users|Authenticated Users|Everyone)$' -or $opsAccount -match '(?i)^(NT AUTHORITY\\SYSTEM|BUILTIN\\Administrators)$') { throw 'W2_OPS_ACCOUNT_FORBIDDEN' }
try { $ntAccount = New-Object System.Security.Principal.NTAccount -ArgumentList $opsAccount; $null = $ntAccount.Translate([System.Security.Principal.SecurityIdentifier]) } catch { throw 'W2_OPS_ACCOUNT_UNRESOLVED' }
$backup = "C:\eaagp\backups\item117-node-$stamp"
$rbkId = "RBK-ITEM117-NODE-$stamp"
$backupsRoot = 'C:\eaagp\backups'
New-Item -ItemType Directory -Force $backupsRoot | Out-Null
New-Item -ItemType Directory -Force $backup | Out-Null
# 备份目录受限 ACL（与受控脚本实际一致）：禁用继承，仅 NT AUTHORITY\SYSTEM、BUILTIN\Administrators、当前 ops SID FullControl；其他主体拒绝；不打印密钥配置内容
$allowedBackupIds = @('NT AUTHORITY\SYSTEM','BUILTIN\Administrators',$opsAccount) | Select-Object -Unique
icacls $backup /inheritance:r /grant "NT AUTHORITY\SYSTEM:(OI)(CI)F" "BUILTIN\Administrators:(OI)(CI)F" "${opsAccount}:(OI)(CI)F" | Out-Null
$extraAcl = @((Get-Acl -LiteralPath $backup).Access | Where-Object { $_.IdentityReference.Value -notin $allowedBackupIds -or $_.AccessControlType -ne 'Allow' })
if ($extraAcl.Count -gt 0) { throw "W2_BACKUP_ACL_EXTRA=$($extraAcl.IdentityReference.Value -join ',')" }
"OPS_ACCOUNT=$opsAccount ALLOWED=NT AUTHORITY\SYSTEM(F)+BUILTIN\Administrators(F)+$($opsAccount)(F)" | Tee-Object "$E\w2-backup-acl.txt"
(Get-Acl -LiteralPath $backup).Access | Select-Object IdentityReference,FileSystemRights,AccessControlType,IsInherited |
  Out-String | Tee-Object -Append "$E\w2-backup-acl.txt"

Copy-Item -Recurse -Force 'C:\eaagp\node-agent' (Join-Path $backup 'node-agent')
Copy-Item -Recurse -Force 'C:\eaagp\bundles'    (Join-Path $backup 'bundles')
if (Test-Path 'C:\eaagp\node-agent\config.env') { Copy-Item 'C:\eaagp\node-agent\config.env' (Join-Path $backup 'config.env') }
Copy-Item $cfg (Join-Path $backup 'resident.env')
Copy-Item -LiteralPath $trustPath (Join-Path $backup 'session-trusted-public-keys.json')
$badFileAcl = @(Get-ChildItem -LiteralPath $backup -Recurse -Force | Where-Object {
  @((Get-Acl -LiteralPath $_.FullName).Access | Where-Object { $_.IdentityReference.Value -notin $allowedBackupIds -or $_.AccessControlType -ne 'Allow' }).Count -gt 0
})
if ($badFileAcl.Count -gt 0) { throw "W2_BACKUP_FILE_ACL_EXTRA=$($badFileAcl.Count)" }
$cfgShaBefore = (Get-FileHash $cfg -Algorithm SHA256).Hash.ToLower()
$cfEnvShaBefore = if (Test-Path 'C:\eaagp\node-agent\config.env') { (Get-FileHash 'C:\eaagp\node-agent\config.env' -Algorithm SHA256).Hash.ToLower() } else { 'MISSING' }
$trustShaBefore = (Get-FileHash -LiteralPath $trustPath -Algorithm SHA256).Hash.ToLower()
"ROLLBACK_POINT=$rbkId BACKUP=$backup" | Tee-Object "$E\w2-backup.txt"
"RESIDENT_CONFIG_SHA=$cfgShaBefore" | Tee-Object -Append "$E\w2-backup.txt"
"CONFIG_ENV_SHA=$cfEnvShaBefore" | Tee-Object -Append "$E\w2-backup.txt"
"TRUST_STORE_SHA=$trustShaBefore" | Tee-Object -Append "$E\w2-backup.txt"
"$rbkId" | Set-Content "$E\rollback-point.txt" -Encoding ascii
$backup | Set-Content "$E\backup-dir.txt" -Encoding ascii
$cfgShaBefore | Set-Content "$E\resident-config.sha256.baseline" -Encoding ascii
$cfEnvShaBefore | Set-Content "$E\config-env.sha256.baseline" -Encoding ascii
$trustShaBefore | Set-Content "$E\trust-store.sha256.baseline" -Encoding ascii

# 替换（复制 node-agent 与 bundles 两目录；保留 config.env/resident.env/信任库；清理非清单文件；启动前 raw 校验）
$payload = if (Test-Path "$pkgDir\payload") { "$pkgDir\payload" } else { $pkgDir }
# 清理历史 2 个非 MANIFEST 测试文件（已随备份保留）
foreach ($extra in @('C:\eaagp\bundles\artifact-skill-provider\test\provider.test.mjs','C:\eaagp\bundles\ontology-provider\test\provider.test.mjs')) {
  if (Test-Path -LiteralPath $extra) { Remove-Item -LiteralPath $extra -Force }
}
# node-agent allowlist：非清单文件仅允许 config.env/resident.env/artifacts/.runtime/node_modules；其余先备份后清理
$mPayload = Get-Content (Join-Path $pkgDir 'MANIFEST.json') -Raw | ConvertFrom-Json
$manifestPaths = @($mPayload.files | ForEach-Object { $_.path })
$agentExtras = @(Get-ChildItem -LiteralPath 'C:\eaagp\node-agent' -Recurse -File -Force | ForEach-Object { ($_.FullName.Substring('C:\eaagp\node-agent\'.Length) -replace '\\','/') } | Where-Object { ("node-agent/$_") -notin $manifestPaths -and $_ -notmatch '^(config\.env|resident\.env|artifacts/|\.runtime/|node_modules/)' })
if ($agentExtras.Count -gt 0) {
  $agentExtras | Tee-Object "$E\w2-agent-extras-cleaned.txt"
  $agentExtras | ForEach-Object { Remove-Item -LiteralPath (Join-Path 'C:\eaagp\node-agent' ($_ -replace '/','\')) -Force }
}
Copy-Item "$payload\node-agent\*" 'C:\eaagp\node-agent\' -Recurse -Force -Exclude 'config.env','resident.env'
Copy-Item -Recurse -Force "$payload\bundles\*" 'C:\eaagp\bundles\'
$cfgShaAfter = (Get-FileHash $cfg -Algorithm SHA256).Hash.ToLower()
$cfEnvShaAfter = if (Test-Path 'C:\eaagp\node-agent\config.env') { (Get-FileHash 'C:\eaagp\node-agent\config.env' -Algorithm SHA256).Hash.ToLower() } else { 'MISSING' }
$trustShaAfter = (Get-FileHash -LiteralPath $trustPath -Algorithm SHA256).Hash.ToLower()
if ($cfgShaAfter -ne $cfgShaBefore -or $cfEnvShaAfter -ne $cfEnvShaBefore -or $trustShaAfter -ne $trustShaBefore) { throw 'W2_CONFIG_OR_TRUST_CHANGED_BY_COPY' }
# 启动前 72/72 raw MANIFEST 校验（node-agent + bundles；0 CRLF；额外文件 fail closed）
$preMismatch = @()
$preCrlf = @()
foreach ($f in @($mPayload.files)) {
  $p = Join-Path 'C:\eaagp' ($f.path -replace '/', '\')
  if (-not (Test-Path -LiteralPath $p)) { $preMismatch += "$($f.path):MISSING"; continue }
  $h = (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLower()
  $sz = (Get-Item -LiteralPath $p).Length
  if ($h -ne $f.sha256 -or [int64]$sz -ne [int64]$f.size) { $preMismatch += "$($f.path):sha=$h size=$sz" }
  $bytes = [System.IO.File]::ReadAllBytes($p)
  if ([System.Text.Encoding]::UTF8.GetString($bytes).Contains("`r`n")) { $preCrlf += $f.path }
}
if ($preMismatch.Count -gt 0) { $preMismatch | Tee-Object "$E\w2-pre-manifest-mismatch.txt"; throw "W2_PRE_START_MANIFEST_MISMATCH=$($preMismatch.Count)" }
if ($preCrlf.Count -gt 0) { $preCrlf | Tee-Object "$E\w2-pre-crlf.txt"; throw "W2_PRE_START_CRLF_FOUND=$($preCrlf.Count)" }
$bundlesExtras = @(Get-ChildItem -LiteralPath 'C:\eaagp\bundles' -Recurse -File -Force | ForEach-Object { ($_.FullName.Substring('C:\eaagp\'.Length) -replace '\\','/') } | Where-Object { $_ -notin $manifestPaths })
if ($bundlesExtras.Count -gt 0) { $bundlesExtras | Tee-Object "$E\w2-bundles-extras.txt"; throw "W2_BUNDLES_EXTRA_FILES=$($bundlesExtras.Count)" }
"W2_MANIFEST_RAW_MATCH files=$($mPayload.files.Count) crlf=0 extras=0" | Tee-Object "$E\w2-manifest-raw.txt"

# 目标标记/语法自检（只读、无网络、无 DB）
# 注：Phase 1 报告按正则匹配次数记录 item117=9、B-1=11；此处 Select-String 为命中行数（6/9），阈值仍用 >=2/>=1
$item117 = (Select-String -Path 'C:\eaagp\node-agent\session-protocol.mjs' -Pattern 'verificationDigest|evaluationRunId' | Measure-Object).Count
if ($item117 -lt 2) { throw "W2_ITEM117_MARKERS=$item117" }
$b1 = (Select-String -Path 'C:\eaagp\node-agent\session-client.mjs' -Pattern 'nodeSessions|pendingRoute' | Measure-Object).Count
if ($b1 -lt 1) { throw "W2_B1_MARKERS=$b1" }
$capOnt = (Select-String -Path 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'ontology\.artifact\.v1' | Measure-Object).Count
$capKnow = (Select-String -Path 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'knowledge\.reference\.v1' | Measure-Object).Count
$capCtx = (Select-String -Path 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'context\.provider\.v1' | Measure-Object).Count
if ($capOnt -lt 1 -or $capKnow -lt 1 -or $capCtx -lt 1) { throw "W2_CAPABILITY_MARKERS ont=$capOnt know=$capKnow ctx=$capCtx" }
Set-Location 'C:\eaagp\node-agent'
node --check session-protocol.mjs
node --check session-client.mjs
node --check session-ready.mjs
node --check node-agent.mjs
```

**W-2b 已安装包的离线内存自检（不建会话、不写文件、不访问网络/DB）**：
```powershell
Set-Location 'C:\eaagp\node-agent'
node -e "import('file:///C:/eaagp/node-agent/session-protocol.mjs').then(m=>{
  const d='sha256:'+'a'.repeat(64);
  const base=()=>({assetId:'context.x',assetVersionId:'context.x@1.0.0',indexBuildId:null,providerRef:'ragflow-provider@1.0.0',accessScope:'tenant:tenant-a',required:true,mandatory:true,delivery:'REFERENCE',type:'CONTEXT',ref:'context.x',version:'1.0.0',digest:d});
  const ok=m.normalizeSessionEntries([{...base(),metadata:{schemaVersion:'eaagp.context/v1',verificationDigest:d,evaluationRunId:'aer.item117.prod',unknownKey:'drop-me'}}])[0];
  if(ok.metadata.verificationDigest!==d||ok.metadata.evaluationRunId!=='aer.item117.prod') throw new Error('ECHO_FAIL');
  if(Object.prototype.hasOwnProperty.call(ok.metadata,'unknownKey')) throw new Error('UNKNOWN_KEY_NOT_DROPPED');
  let badDigest=null; try{ m.normalizeSessionEntries([{...base(),metadata:{verificationDigest:'sha256:not-a-digest'}}]); }catch(e){ badDigest=e.code; }
  if(badDigest!=='MF_BAD_DIGEST') throw new Error('BAD_DIGEST_CODE='+badDigest);
  let emptyRun=null; try{ m.normalizeSessionEntries([{...base(),metadata:{verificationDigest:d,evaluationRunId:'   '}}]); }catch(e){ emptyRun=e.code; }
  if(emptyRun!=='MF_INVALID_CONTEXT_ENTRY') throw new Error('EMPTY_RUN_CODE='+emptyRun);
  console.log('ITEM117_LOCAL_CHECK_OK');
}).catch(e=>{console.error('ITEM117_LOCAL_CHECK_FAIL',e.message);process.exit(1);})"
```
> 该自检只证明**已安装包**的纯函数行为（不依赖会话/DB/真实引擎），**不替代**真实 Manifest/Ready 回显与真实引擎证据；记录为 E-06b 单独项。

**W-3 启动 resident**
```powershell
# 唯一规范任务 MfgDshNodeAgentSystem；显式过滤 Disabled 遗留任务；不得启动遗留 Resident（不接受通配符重猜）
$p0TaskLine = Get-Content "$E\p0-task-name.txt" -ErrorAction Stop
if ($p0TaskLine -notmatch 'TASK_NAME=MfgDshNodeAgentSystem(\s|$)') { throw 'W3_P0_TASK_NAME_INVALID' }
$taskName = 'MfgDshNodeAgentSystem'
$logged = (Get-Content "$E\w2-task-name.txt" -ErrorAction SilentlyContinue)
if ($logged -notmatch 'TASK_NAME=MfgDshNodeAgentSystem(\s|$)') { throw "W3_TASK_NAME_MISMATCH logged=$logged actual=$taskName" }
$tasksNow = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' })
$enabledNow = @($tasksNow | Where-Object { $_.State -ne 'Disabled' })
$legacyNow = @($tasksNow | Where-Object { $_.TaskName -eq 'MfgDshNodeAgentResident' })
if ($enabledNow.Count -ne 1 -or $enabledNow[0].TaskName -ne 'MfgDshNodeAgentSystem') { throw "W3_ENABLED_TASK_COUNT=$($enabledNow.Count)" }
if ($legacyNow.Count -eq 1 -and $legacyNow[0].State -ne 'Disabled') { throw "W3_LEGACY_TASK_NOT_DISABLED=$($legacyNow[0].State)" }
$taskNow = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
if ($taskNow.State -notin @('Running','Ready')) { throw "W3_TASK_STATE=$($taskNow.State)" }
Start-ScheduledTask -TaskName $taskName
$tStart = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
"T_START_UTC=$tStart TASK=$taskName" | Tee-Object "$E\w3-start.txt"
Start-Sleep -Seconds 20
$taskAfter = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
$taskAfter | Select-Object TaskName,State | Tee-Object -Append "$E\w3-start.txt"
$procsAfter = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
$procsAfter | Select-Object ProcessId,CreationDate | Tee-Object -Append "$E\w3-start.txt"
$legacyAfter = @(Get-ScheduledTask | Where-Object { $_.TaskName -eq 'MfgDshNodeAgentResident' })
if ($legacyAfter.Count -eq 1 -and $legacyAfter[0].State -ne 'Disabled') { throw "W3_LEGACY_TASK_STARTED=$($legacyAfter[0].State)" }
$resCount = @($procsAfter | Where-Object { $_.CommandLine -match 'resident\.mjs' }).Count
$agentCount = @($procsAfter | Where-Object { $_.CommandLine -match 'node-agent\.mjs' }).Count
if ($taskAfter.State -ne 'Running' -or $resCount -ne 1 -or $agentCount -lt 1) {
  throw "W3_START_FAILED task=$($taskAfter.State) resident=$resCount agent=$agentCount"
}
```
（不得同时前台再起 `npm run resident`，不得启动遗留 `MfgDshNodeAgentResident`；若任务托管失败，按 §4 回滚或升级为停止事件。）

**W-4 只读验收**：按 §3 执行；升级后只读采集命令见 §5.3；不做业务写请求、不做 SQL 写、不开关 MARKET。
**W-5 关窗**：记录时间线、脱敏证据、SHA256SUMS；A/C 见证；按 §2.7 记录保留/清理决策（E-16）；若触发停止条件按 §4 回滚。

#### 2.5.1 受控脚本交付、ACL、最终哈希与隔离演练（**文档；Stage1 最终 PASS（Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS）；PR #183 最终 head f86fd002（B 同步；r2 31/31/CI 绿/CLEAN）；本 2A-1 文档观察修订/最终值同步（WO 关闭修复；B 同步） commit 待 A/C 复核；受控脚本未执行；当前一律 NOT RUN**）

> 本节仅记录 Owner 2026-12-26 定案后的受控脚本交付/校验/演练口径；**不是执行授权**。受控脚本**未执行**、未复制到节点/生产；当前阶段 1 零节点/零生产写入；Stage1 PASS 已获；任何节点交付/演练/执行仍须按 Owner 2A/后续授权范围另行执行并由 A/C 见证（2A-2 独立节点维护（含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）；目标升级包部署/W-0..W-5 未授权；新 E-00 未签）；本 2A-1 仅文档观察修订，零节点/零生产写入。

**最终受控文件哈希（WO 关闭修复；B 同步）（PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`；交付/使用前逐文件核对，失败即停止）**：

| 文件（PR #183 `deploy/node/`） | 大小(B) | SHA256 | 状态/用途 |
|---|---:|---|---|
| `b-1-node-upgrade.ps1` | 56,707 | `4335bb2dbfdc0b5f9555c6de1767adf453a7cff5531d567f9989cd8c0c5a6abd` | DRAFT / **NOT EXECUTED** / PENDING A/C REVIEW；受控升级/回滚脚本（默认 dry-run；强制 `-Role MaintenanceBaselineOnly` 基线-only 角色门；角色/版本大小写敏感（`-cne`）、通配符拒绝、rollback 缺失 `manifestPayloadDigest` fail-closed；硬拒目标包/Resident 任务名；`-ExerciseBackupAcl` 仅 role MaintenanceBaselineOnly 且目录须在 `$env:TEMP` 子目录（路径规范化；拒绝 `$env:TEMP` 根自身含尾随分隔符、`C:\eaagp`/TEMP 外/越界/reparse point/符号链接，非生产模式）；`-Apply` 才执行；最终 ApprovedIdentities 绑定见下；README 2A-2 段（行 204-243）） |
| `install-system-task.cmd` | 5,599 | `ec7864001318dd15d3636b13c9eeceee715e697c7721b1481652b52ca7b727c2` | RECONSTRUCTED / **NOT EXECUTED** / PENDING A/C REVIEW；按导出 XML 注册，需显式 `/INSTALL` + 提权；legacy Resident 非 Disabled 阻塞；`/F` 前备份 System XML；使用 `WindowsPrincipal.IsInRole(Administrator)` 替代 `net session` |
| `install-resident-task.cmd` | 1,327 | `cc0b064b60c62ed96479897700c270f2c5eee3983454dc866ac2b2ae141f43e7` | LEGACY tombstone / **DO NOT RUN**；拒绝注册/运行 `MfgDshNodeAgentResident`（exit 1） |
| `tasks/MfgDshNodeAgentSystem.xml` | 1,291 | `e53fd67e362d6201513ea7e42bbdd5984e581de8711c622bc58a47f2c291ac3c` | RECONSTRUCTED / PENDING A/C REVIEW；由 S0 导出 XML UTF-8 重编码（内容不变：SYSTEM/Highest、BootTrigger、PT0S、电池允许、RestartOnFailure 3×PT1M、WorkingDirectory `C:\eaagp\node-agent`） |
| `README.md` | 23,127 | `1fb05d61b49cb00c03c5d0e7d93680de764984f5bb384b6ba0b0c8a94e67be66` | PENDING A/C REVIEW（A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS；A/C 2A-1(b) 初评 PASS WO @cd5a2491；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；2026-12-26 残留收口 + ACL 修复 + baseline-only gate + WO 收口已应用）；含受控哈希表/身份/交付/ACL/校验/隔离 dry-run 与回滚演练文档（r2 31/31 PASS、51 行封存）/Resident XML 导出备份/NOT RUN 标注/旧包 install-*.cmd 禁运行警告/2A-2 段行 204-243（`-Role MaintenanceBaselineOnly`、无 Skip、Resident Disabled 语义；README/PR body 对齐 baseline-only 硬拒 target 与 2A-1(b) 完成；README 自身哈希记录于本表与 PR/报告证据） |

**Track1/Track2 复核与 PR #183 最终状态（按 A/C 报告 + B 同步；Stage1 最终 PASS：Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/sha256 ba07f354…7aaf，item 202；本 2A-1 文档观察修订/最终值同步（WO 关闭修复；B 同步） commit 待 A/C 复核）**：A/C Track1 Stage1 R2 = **PASS WITH OBSERVATIONS（无阻断；无剩余代码必须修复项；残留 1–4 已关闭）**。PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） **`f86fd002e70bfe5744c3bdce28a36a5b35d6875e`**（B 同步最终值（WO 关闭修复）；9 个线性普通提交 `7c858d7→f86fd002`、累计 diff 13 个阶段 1 离线文件；含 ACL 修复、baseline-only role gate/CI 修复与 A/C 2A-1(b) 复核历史：@cd5a2491 初评 PASS WO；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭）（README/PR body 对齐、-ExerciseBackupAcl 收紧、Windows fail-closed 23 pass/0 fail/0 skipped（含 5 ACL + Resident 大小写 + TEMP 根拒绝等新用例））；LF1 身份不变；CI 6 checks 全绿：push run `51919508866`、pull_request run `51919512800`；r2 drill 31/31 PASS；零节点/零生产写入）。残留 1–4 关闭内容：① `ApprovedIdentities` 加入 `PayloadDigest`/`EmbeddedManifestSize`/`EmbeddedManifestSha256`，`Read-Manifest` 后 `Test-ZipAndManifestIdentity` 校验 `ExtractRoot` MANIFEST 与 approved/ZipPath 内部 MANIFEST 字节一致、`payloadDigest` 与 zip payload raw 匹配，篡改/脱钩 fail closed（测试 `deploy/test/b1-upgrade-failclosed.test.mjs`；r2 含 target-rejected）；② pre-backup 清单采集移入 backup try 并接入恢复任务路径；③ README 增加维护窗口前 `Export-ScheduledTask` 导出 Resident XML 备份与证据要求、节点执行前隔离 dry-run/回滚演练证据与 NOT RUN、2A-2 命令行 204-243；④ `inheritance:r` 备份 ACL 递归覆盖全部文件/子目录与元数据（ACL 修复）、`-AllowCrlf` 需 `-AllowCrlfApproval`、`RESIDENT_CONFIG` 优先级 `-ResidentEnv > Process > Machine > User > 默认`、`install-system-task.cmd` 使用 `WindowsPrincipal.IsInRole(Administrator)`；另新增脚本层 `-Role MaintenanceBaselineOnly` 基线-only 角色门（硬拒目标包/Resident 任务名；dry-run/Apply/Rollback 受约束；r2 含 ROLE-MISSING/UNKNOWN/TASK-RESIDENT/BASELINE-ONLY/TARGET-REJECTED 等）。**受控脚本未执行（目标升级窗口未授权/新 E-00 未签）；本 2A-1 文档修订/最终值同步（WO 关闭修复；B 同步） commit 待 A/C 复核。**

**交付到节点方式/ACL/校验（文档；未来授权后执行；当前 NOT RUN）**：
**节点执行前置（强制）**：任何节点执行（维护窗口或升级窗口）前，必须先完成隔离 dry-run 与回滚演练并由 A/C 见证，记录步骤/命令/输出/退出码/证据路径与 sha256/时间/参与人；当前 **NOT RUN**，未完成不得执行节点写操作。
1. 仅经 A/C 复核与授权后，由 B/ops 经批准带外渠道将 PR #183 `deploy/node/` 整树复制到节点受限 ops 目录（如 `C:\eaagp\ops\item117-<stamp>\`）；**不得覆盖**包内遗留 `C:\eaagp\node-agent\install-*.cmd`。
2. 用 `icacls /inheritance:r` 移除继承，仅允许 NT AUTHORITY\SYSTEM、BUILTIN\Administrators、当前 ops SID FullControl；用 `icacls`/`Get-Acl` 复核并记录到维护证据（不得有 Users/Authenticated Users 访问）。
3. 使用前逐文件核对上述受控文件 SHA256 与 PR 证据哈希；不符即 fail closed 停止。
4. 将已批 LF1 zip 及其解包目录交付到受控 staging 路径；预检前核对 zip SHA256/大小与 `MANIFEST.json` 身份。
5. 先执行 dry-run 预检并记录输出（`FROZEN_IDENTITY_OK`、`EXTRACT_MANIFEST_RAW_MATCH=72/72`、`EOL_STATS ... loneCr=0`、exit 0），由 A/C 见证；仅在授权窗口内才可考虑 `-Apply`。
6. 保留 `backup-info.json`、`ROLLBACK.txt`、`backup-acl.txt`、`backup-*` 与旧包直至 Owner/A/C 确认关窗；不删除证据。

**窗口前隔离 dry-run 与回滚演练（文档；NOT RUN；仅限隔离测试主机/副本，严禁在 `node.win.1` 或生产配置上执行）**：
1. **隔离 dry-run**：在隔离根（如 `C:\eaagp-lab\item117-dryrun`）放置 `node-agent`、`bundles`、`resident.env`、`config.env` 夹具副本，解包已批 LF1 zip 到 `extract`；运行 `b-1-node-upgrade.ps1 -Role MaintenanceBaselineOnly -InstallRoot C:\eaagp-lab\item117-dryrun -ExtractRoot <extract> -ZipPath <approved zip> -ExpectedVersion <approved> -ExpectedFileCount 72 -ExpectedZipSha256 <approved>`（**不带 `-Apply`**；dry-run 不触任何任务）；期望身份/预检通过、零文件变更、不创建 backup 目录。
2. **隔离回滚演练**：仅在另一隔离副本，运行 `-Role MaintenanceBaselineOnly -Apply -SkipTaskStop -SkipTaskStart`（隔离主机无 resident 进程；skip 仅限已静默隔离演练/fake task name），再运行 `-Role MaintenanceBaselineOnly -Rollback -Apply -BackupDir <backup> -SkipTaskStop -SkipTaskStart`；期望 `ROLLBACK_CONFIG_SHA256_VERIFIED=True`、目录树摘要与 `config.env`/`resident.env` sha 恢复、备份 ACL 为 `inheritance:r` 且仅允许 SID；严禁在 `node.win.1` 或生产配置上演练。
3. **install-system-task.cmd 演练**：阶段 1 不执行；未来经授权隔离测试须验证 legacy `MfgDshNodeAgentResident` 非 Disabled 时阻塞，且在 `/F` 覆盖前将现有 System XML 备份到 `C:\eaagp\backups\item117-system-task-<stamp>\`。
4. 以上演练/交付均 **NOT RUN**；结果另行归档脱敏证据并供 A/C 复核。

**A/C Track1 残留/最终脚本要求（已全部关闭并写入 runbook；以 PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） README/REPORT 为准；受控脚本仍 PENDING A/C REVIEW、未执行）**：
- **身份与绑定**：`b-1-node-upgrade.ps1` 强制 `ApprovedIdentities` 包含版本、72 文件、ZIP sha256、zip 大小、`PayloadDigest`、`EmbeddedManifestSize`、`EmbeddedManifestSha256`，`Read-Manifest` 后由 `Test-ZipAndManifestIdentity` 校验 `ExtractRoot` MANIFEST 与 approved/ZipPath 内部 `MANIFEST.json` 字节一致、`payloadDigest` 与 zip payload raw 匹配；任何缺失/篡改/脱钩 fail closed（不停止/不备份/不改文件）；测试 `deploy/test/b1-upgrade-failclosed.test.mjs`（仅隔离 fixture dry-run preflight，无 `-Apply`）。
- **pre-backup/恢复**：pre-backup 清单采集移入 backup try，并接入恢复任务路径；失败即回滚且不遗留半成品。
- **Resident XML 备份**：维护窗口禁用 `MfgDshNodeAgentResident` 前须用 `Export-ScheduledTask` 单独导出备份并记录证据（时间戳、操作人 B/ops、A/C 见证、路径/sha256/ACL）；`install-system-task.cmd` 仅备份现有 `MfgDshNodeAgentSystem` XML。
- **2A-2 baseline-only 硬门**：仅允许 LF1 基线包 `1.0.0-p1-25-b1-lf1`（`c1db68ad…91630`/206,373 B/`payloadDigest` `sha256:8c2844f7…63443d`/72 文件）；严禁目标包 `1.0.0-p1-26-item117-lf1`（`782963ab…bd2a0`/211,043 B/`payloadDigest` `sha256:d5c6dc4b…6bb4a8`）；A/C 预检命令/参数/包路径/版本/zip sha256+大小/嵌入 manifest sha256/`payloadDigest`/`fileCount=72` 见 §2.4.1，任一不符即 fail closed；PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e` 已在 `b-1-node-upgrade.ps1` 强制 `-Role MaintenanceBaselineOnly` 脚本层基线-only 角色门（缺失/未知角色 fail-closed；硬拒目标包/Resident 任务名；dry-run/`-Apply`/`-Rollback` 均受约束；README 2A-2 段（行 204-243）；受控文件最终哈希见下表）；受控脚本不负责禁用 Resident，Resident 备份/禁用独立显式步骤见 §2.4.1。
- **备份 ACL（与受控脚本实际一致）**：备份目录及其**全部文件/子目录与元数据**必须递归收紧（`inheritance:r`；仅 NT AUTHORITY\SYSTEM + BUILTIN\Administrators + 当前 ops SID，均为 FullControl；其他/未知主体拒绝；递归校验 fail closed；记录 `backup-acl.txt`）。
- **信任库 ACL（与 P0 §2.1 完全一致）**：`session-trusted-public-keys.json` 仅 NT AUTHORITY\SYSTEM（FullControl）+ BUILTIN\Administrators（FullControl）+ 明确指定的节点本机 ops/交互账户（仅 Read 或 ReadAndExecute（白名单位掩码：允许 Read/ReadAndExecute + Get-Acl/icacls 可能附带的 Synchronize；任何其它权限位如 Write/Modify/Delete/DeleteSubdirectoriesAndFiles/ChangePermissions/TakeOwnership/FullControl 等均 FAIL；需与维护窗口实际 ACL 一致并记录）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user 形式；不可解析即 FAIL）；额外/未知主体、Deny、继承未关/继承 ACE 即 FAIL；P0 现场未记录/无法解析该账户亦 FAIL）；与 S0 实测 secrets 目录 ACL 一致（NT AUTHORITY\SYSTEM/Administrators FullControl + 明确 ops/交互账户仅 Read）；PR #183 `deploy/node/README.md` 未描述 secrets 目录 ACL（其实际描述备份/ops 目录 ACL：SYSTEM/Administrators/当前 ops SID FullControl），不引用不存在的引文；维护窗口创建/复核与 P0 校验完全一致。
- **一致性核对点**：文档检索 `信任库 ACL` / `NT AUTHORITY\SYSTEM` / `BUILTIN\Administrators` / `DOMAIN\user` / `ops/交互账户` / `白名单位掩码` / `ReadAndExecute` / `Synchronize`，要求 plan §2.1 P0 逻辑与 §2.2/§2.4/§2.4.1/§2.5.1、`node-token-hygiene.md`、`p1-8b-node-pkg-and-token-retirement.md`、`b-1-deploy-package.md`、README 完全一致；不修改 PR #183 `deploy/node/README.md`。
- **Read 位掩码实测（本地隔离 fixture；不触节点/生产）**：实际 `icacls` `(OI)(CI)R`/`(R)` → `Read, Synchronize`（1179785）、`(OI)(CI)(RX)` → `ReadAndExecute, Synchronize`（1179817）均通过；`(OI)(CI)M`（1245631）、`W`（1048854）、`F`（2032127）、`D`（1114112）均拒绝；`AreAccessRulesProtected`/`IsInherited` 拒绝继承未关/继承 ACE；`Deny`/额外主体拒绝；仅 `Synchronize` 无 Read 拒绝。
- **WO 关闭修复/测试/隔离限制（最终 f86fd002；A/C A/C 2A-1(b) 最终复核 PASS；WO 全部关闭）（PR #183 最终 head `f86fd002`）**：Resident 任务名检查大小写不敏感（`-eq`）：`MfgDshNodeAgentResident`/`mfgdshnodeagentresident`/`MFGDSHNODEAGENTRESIDENT` 等大小写变体在任何 lookup/动作前失败 `TASK_NAME_NOT_ALLOWED`；`-Role MaintenanceBaselineOnly` 与版本比较大小写敏感（`-cne`）、通配符拒绝、rollback 缺失 `manifestPayloadDigest` fail-closed；`-ExerciseBackupAcl` 仅在 `-Role MaintenanceBaselineOnly` 且目录位于 `$env:TEMP` 子目录时可用（路径规范化；拒绝 `$env:TEMP` 根自身含尾随分隔符、`C:\eaagp`/TEMP 外/越界/reparse point/符号链接，非生产模式）；Windows `node --test deploy/test/b1-upgrade-failclosed.test.mjs` 实跑 **23 pass / 0 fail / 0 skipped**（含 5 项 ACL + Resident 大小写 + TEMP 根拒绝等新用例）；r2 drill **31/31 PASS**、证据 51 行封存（0 bad/0 missing/0 extra）；任务名未限制仅 System（2A-2 仅用 System 且 Resident 任务名大小写不敏感（`-eq`）：`MfgDshNodeAgentResident`/`mfgdshnodeagentresident`/`MFGDSHNODEAGENTRESIDENT` 等大小写变体在任何 lookup/动作前失败 `TASK_NAME_NOT_ALLOWED`），target identity 记录保留；受控脚本未执行、零节点/零生产写入。另新增脚本层 `-Role MaintenanceBaselineOnly`（硬拒目标包/Resident 任务名；dry-run/`-Apply`/`-Rollback` 均受约束）。
- **`-AllowCrlf` / `-AllowCrlfApproval`**：`-AllowCrlf` 必须配合 `-AllowCrlfApproval`（A/C 批准并记录审批/原因/证据）；默认必须 72/72 全 LF、0 CRLF/lone CR。
- **`RESIDENT_CONFIG` 优先级**：`-ResidentEnv > Process > Machine > User > 默认`（与 PR #183 README/REPORT 一致）；只记录路径/键名，不打印配置值。
- **提权判断兜底**：`install-system-task.cmd` 改用 `WindowsPrincipal.IsInRole(Administrator)` 替代 `net session`；提权/权限判断须有兜底（含 Server 服务禁用环境），不因检测缺失误放行；`-SkipTaskStop` 仍要求确认无 `resident.mjs`/`node-agent.mjs` 进程并发出告警。

**旧包内 `node-agent/install-*.cmd` 遗留风险（FORBIDDEN；不得运行/重装）**：冻结源 `ed05033` 包内保留的 `node-agent/install-*.cmd` 仅为保持 LF1 包字节身份，**已被 `deploy/node/` 受控文件取代，必须禁止运行**：
- `node-agent/install-resident-task.cmd` 注册遗留 `MfgDshNodeAgentResident` 当前用户 ONLOGON 任务（默认 72h 限制、电池停、无重启）——**不得运行或重装**；
- `node-agent/install-system-task.cmd` 使用 `schtasks /Create /SC ONSTART`，不含导出 XML 的 `PT0S`/`RestartOnFailure`/`MultipleInstances` 设置——**不得运行**；须使用 `deploy/node/install-system-task.cmd /INSTALL`（A/C 复核与授权后）。

### 2.6 是否需在生产创建测试 Session/Manifest/Lease（**Owner 2026-12-26 定案：默认 NOT RUN；E-05..E-08/E-09 NOT RUN；当前 NOT RUN**）

- **默认口径（Owner 2026-12-26 定案；A/C 倾向）**：**本次节点窗口默认不创建、不发起 E-01 写探测**，不创建任何生产测试 Session / SessionManifest / Lease / Grant / Listing / Release，不做生产 DB 写入；`MARKET_*` 保持关闭、`AUTHZ_PEP_MODE` 保持 unset。在此前提下真实节点 CONTEXT 端到端回显（§3.2 E-07）只能 **NOT RUN / BLOCKED**；节点升级本身、只读验收与已安装包离线自检可独立进行。**Owner 2026-12-26 定案：E-05..E-08 与 E-09 继续 NOT RUN；真实引擎 RAGFlow/ContextForge 凭据未交付，E-09 NOT RUN。**
- **若必需**：须 **Owner 单独明确授权**（是否另批 C-A/MARKET 窗口由 Owner 决定），给出最小对象范围、操作者、清理/回滚方案与 MARKET 状态恢复方案；**未授权即 NOT RUN**，本节点窗口不发起任何 E-01 写请求/负向探测。
- **为什么需要额外授权**：E-01 仅接受 human SSO（mTLS 节点会 `403 HUMAN_ONLY`）；创建 Session 需已有 ACTIVE Grant（及其绑定的 Release/ACTIVE ReleaseManifest、岗位投影、资源归属/attestation、信任库等；如启用订阅检查还需满足订阅）；生产当前 ACTIVE Grant=0 / PUBLISHED Listing=0 / live Session=0，且 `MARKET_*` 关闭时 Listing/Grant/Application 写 API 返回 `403 FEATURE_DISABLED`。因此不调整现网开关/不写生产 DB 就无法产生新测试 Session。
- **若 Owner/A/C 要求生产端到端回显的最小对象范围（建议、待确认）**：
  1. 一个已绑定且 `PUBLISHED` 的 context provider 资产版本（`sourceKind` 按可用引擎/受控夹具；真实引擎不可用时不得把 mock 冒充真实引擎，仅可作为受控夹具并明确标注）；
  2. 一个含 CONTEXT Entry 的 Release/ReleaseManifest（ACTIVE），CONTEXT metadata 含 `verificationDigest`（`sha256:<64hex>`）与非空 `evaluationRunId`（由 context reference closure/评估运行产生），且节点能力声明满足 `context.provider.v1`（冻结目标 `ed05033` 已含三能力，升级后心跳应回显；见 §2.3、§3.1、§6 #3）；
  3. 最小范围 ACTIVE Grant（钉住上述 Release；主体含 human SSO 的 ACTIVE 岗位；`allowedCapabilities` 最小化）；必要时最小 Listing/订阅对象（按现场校验路径确认）；
  4. **操作者/批准人**：由 **Owner 指定并批准的 human SSO 用户**经 E-01 创建测试 Session/Manifest/Lease；B/ops 仅执行节点侧升级/回滚，不持 human SSO 身份代操作/代签；A/C 只读见证；操作者/批准人及权限范围须写入另批授权；随后节点 E-02/E-03 回显。
- **授权要求**：上述任一对象创建/开关调整均超出本节点窗口边界，须 **Owner 单独明确授权**（是否另批 C-A/MARKET 窗口由 Owner 决定）并在获批窗口执行；`AUTHZ_PEP_MODE` 不放开；不得用直接 SQL 写库绕过治理 API/审计；本节点窗口不夹带、不发起 E-01 写探测。
- **清理/回滚方案（随另批窗口一起确认）**：优先使用治理面授权 API 终止测试 Session/Lease、撤销/下线测试 Grant/Listing（若 API 提供）；不直接 SQL `DELETE` 绕过审计；保留审计与证据；如曾调整任何开关，**恢复 MARKET/环境状态为窗口前值**并核对 `.env.prod`/容器 env 与窗口前一致（如逐字节/摘要一致）；若 API 不支持清理，记录残留对象与原因并取得 Owner/A/C 书面接受；清理失败按回滚/停止事件记录。
- **当前状态**：**Owner 2026-12-26 定案默认 NOT RUN**（E-05..E-09 NOT RUN）；本节点窗口默认 **NOT RUN**，不创建、不发起 E-01 写探测；本 DRAFT 不包含任何生产夹具创建/清理执行步骤。

### 2.7 清理/teardown 与保留策略（待 Owner/A/C 确认；当前 NOT RUN）

| 对象 | 位置/动作 | 保留/清理策略（决策） |
|---|---|---|
| 备份目录 `RBK-ITEM117-NODE-<stamp>` | `C:\eaagp\backups\item117-node-<stamp>\`（含 `node-agent/`、`bundles/`、`config.env`、`resident.env`、`session-trusted-public-keys.json`；ACL 按受控脚本实际：inheritance:r 仅 NT AUTHORITY\SYSTEM + BUILTIN\Administrators + 当前 ops SID（FullControl；递归校验全部文件/子目录/元数据；其他主体拒绝），W-2 校验） | **默认保留**：至少保留至 A/C 复核完成且 Owner 书面确认关闭窗口；期间不删除、不改 ACL、不复制内容到证据/聊天/仓库；关闭后清理或长期保留由 Owner 书面决定并记录（清理前记录清单/sha 与见证） |
| 旧包（superseded，不覆盖/不删除） | 旧基线 `1.0.0-p1-25-b1`（`da353ff1…67ccb`，207,318 B）/旧目标 `1.0.0-p1-26-item117`（`3eea21b2…19523`，212,006 B）保留历史/回滚点；不覆盖旧包/旧记录 | **不覆盖、不删除**；保留历史与回滚点 |
| 新基线/新目标包（C1 LF1） | 基线 `1.0.0-p1-25-b1-lf1`（`c1db68ad…91630`，206,373 B）/目标 `1.0.0-p1-26-item117-lf1`（`782963ab…bd2a0`，211,043 B）；本地隔离制品未入库/未发布 | 验收/回滚/审计期间保留；不删除旧包 zip；发布/清理须 Owner/A/C 确认并留证 |
| 解包目录 `C:\eaagp\nodepkg-<frozen-version>` | 窗口内由 `Expand-Archive` 创建（W-1） | 验收通过且 Owner/A/C 确认后可清理；清理前记录路径与文件清单（不含任何配置/密钥内容）；回滚场景保留至回滚完成/确认；不得与备份目录混放 |
| 下载的目标 zip | `$E\eaagp-node-pkg-<frozen-version>.zip` | 保留至验收/回滚确认（复核来源，记录 sha256）；关闭后按 Owner/A/C 确认清理/归档并记录；不删除旧包 zip |
| 脱敏证据目录 `$E` | `C:\eaagp\evidence\item117-node-WINDOW` | 保留并收紧 ACL（**仅当前 ops SID 可读写**；P0 用 `icacls /inheritance:r` + `Get-Acl` 校验无其他主体；其他/未知主体拒绝，无额外管理员/SYSTEM 例外）；生成 `SHA256SUMS.txt`；仅放脱敏文本；原始日志/密钥配置不得进入；如日志脱敏校验失败，不写原文 |
| 临时脚本/临时文件 | 不落生产脚本；任何临时文件不得遗留生产目录或进入证据目录 | 关窗前清点；不遗留凭据副本 |

**清理执行原则**：清理动作仅在 Owner/A/C 确认后由 B/ops 执行并留证；**备份目录、旧包（p1-25-b1/p1-26-item117）与新 C1 LF1 包不得在未获确认前清理**；清理前先记录对象清单/sha；清理结果写入 E-10/E-16；如回滚发生，先完成回滚与 E-RBACK 记录，再按同一策略处理临时目录。

**清理命令示例（仅在 Owner/A/C 确认后执行；当前 NOT RUN；先记录清单/sha，再决定是否删除）**：

```powershell
$E = 'C:\eaagp\evidence\item117-node-WINDOW'
$pkgDir = 'C:\eaagp\nodepkg-1.0.0-p1-26-item117-lf1'   # §2.3 C1 LF1 冻结版本
if (Test-Path -LiteralPath $pkgDir) {
  Get-ChildItem -LiteralPath $pkgDir -Recurse -File |
    Select-Object FullName,Length | Tee-Object "$E\teardown-nodepkg-list.txt"
  # Remove-Item -LiteralPath $pkgDir -Recurse -Force   # 仅在 Owner/A/C 确认且记录清单/sha 后取消注释
}
# 备份目录 RBK-*、旧包（p1-25-b1/p1-26-item117）与新 C1 LF1 包：未获 Owner/A/C 确认前不得删除、不得改 ACL
```

（当前 NOT RUN；本 DRAFT 不执行任何清理。）

## 3. 回显与验收步骤（待授权后执行；未授权/不可用一律 NOT RUN）

### 3.1 升级前后 health 与版本（**全部 NOT RUN**）

| 验收项 | 升级前（只读） | 升级后（只读） | 证据 | 当前状态 |
|---|---|---|---|---|
| 治理面 health | `GET /healthz` → 200；容器未重启、镜像未变 | 同左（本窗口不改治理面） | 脱敏 HTTP 状态/时间；只读 `docker ps/inspect`（如授权） | **NOT RUN** |
| 节点心跳/在线 | `node.win.1` `last_seen` 新鲜（≤1 分钟）、`enrolled`；`runtime_instance` 状态符合基线 | 重启后恢复心跳且无 >2 分钟断档（阈值由 Owner/A/C 确认） | 只读查询结果/时间戳；脱敏 | **NOT RUN** |
| 节点包身份 | C1 LF 基线 `1.0.0-p1-25-b1-lf1`；zip sha `c1db68ad…91630`；MANIFEST raw 72/72 校验（含 `bundles/`，0 CRLF，无额外文件）；`item117_markers=0`；旧两能力 | 冻结目标 `1.0.0-p1-26-item117-lf1`；zip sha `782963ab…bd2a0`；211,043 B；72 文件；`MANIFEST.package.version=1.0.0-p1-26-item117-lf1`；嵌入 manifest sha `6a0afaae…e2e71`；关键文件 hash 与 MANIFEST 一致；item117 标记 9（6 行）/B-1 标记 11（9 行）；三能力标记齐全；`config.env`/`resident.env`/信任库 sha 不变；72/72 全 LF | P0/W-1/W-2 文本 | **NOT RUN** |
| 节点进程/任务 | 唯一规范任务 `MfgDshNodeAgentSystem`（SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许）；遗留 `MfgDshNodeAgentResident` 已 Disabled 并记录；resident+agent 进程存在 | 规范任务 Running；遗留任务仍 Disabled；单实例（共享运行锁）；进程存在；无 MATCH_COUNT=2 歧义 | 任务/进程列表 | **NOT RUN** |
| 配置/信任库 | `SESSION_PROTOCOL_ENABLED=true` 与 `SESSION_TRUSTED_PUBLIC_KEYS_FILE` 绝对路径在 `resident.env`；信任库存在/可读/JSON 合法/严格 ACL（仅 NT AUTHORITY\SYSTEM（FullControl）+ BUILTIN\Administrators（FullControl）+ 明确指定的节点本机 ops/交互账户（仅 Read 或 ReadAndExecute（白名单位掩码：允许 Read/ReadAndExecute + Get-Acl/icacls 可能附带的 Synchronize；任何其它权限位如 Write/Modify/Delete/DeleteSubdirectoriesAndFiles/ChangePermissions/TakeOwnership/FullControl 等均 FAIL；需与维护窗口实际 ACL 一致并记录）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user 形式；不可解析即 FAIL）；额外/未知主体、Deny、继承未关/继承 ACE 即 FAIL；P0 现场未记录/无法解析该账户亦 FAIL））/key 名非空；`config.env` 无 inline 残留、无 BOM、无宽写 ACL；陈旧 `node-agent\resident.env` 已归档/移除 | 与升级前一致（sha/ACL 不变；零配置变更） | P0/W-2 文本/ACL 摘要（不打印值） | **NOT RUN** |
| RIT/mTLS 运行 | 日志含 RIT ready（不含 token）；心跳 200；无 `RUNTIME_LEGACY_JWT_FORBIDDEN`/`RUNTIME_AUDIT_UNAVAILABLE` | 升级后同样正常；无 `401`/`403` 异常、无 `digest mismatch`、无 `MF_*` 装载错误 | 脱敏日志匹配行 | **NOT RUN** |
| 能力声明 | 旧两能力：`["knowledge.reference.v1","ontology.artifact.v1"]`（无 `context.provider.v1`） | **三能力 + 心跳回显**：升级后 `node.capabilities` 应含 `ontology.artifact.v1`、`knowledge.reference.v1`、`context.provider.v1`（顺序以治理面规范化排序为准）；心跳 `POST /api/v1/nodes/:id/heartbeat` 回显三能力；缺 `context.provider.v1` 即失败/回滚 | 只读查询/脱敏日志 | **NOT RUN** |
| attestation | `flt_dsh_resource` `attestation_state=VALID` | 持续续期、无 `SHR_ATTESTATION_INVALID` | 只读查询/脱敏日志 | **NOT RUN** |

> 节点无独立 HTTP `/healthz`；节点“health”以任务/进程 Running + 心跳新鲜 + 日志无错误 + 治理面只读状态共同判定，并如实记录依据。
> 升级后只读采集命令（任务/进程/版本/文件哈希/标记/脱敏日志）见 §5.3；采集结果写入 `post-*` 证据并纳入 E-04/E-14。

### 3.2 CONTEXT metadata 回显与错误码

**前提与阻塞（必须先满足，否则真实节点回显只能 NOT RUN）**：
1. **能力声明（已合入并冻结）**：目标节点包须向治理面声明 `context.provider.v1`，否则治理面 capability gate 会裁掉 CONTEXT（required → 签发 `409 SM_REQUIRED_ENTRY_UNAVAILABLE`；可选 → 裁掉并记 limitations），节点根本看不到 CONTEXT Entry。**PR #178 已合并为 `ed05033` 并已纳入冻结目标包**（三能力 `ontology.artifact.v1`/`knowledge.reference.v1`/`context.provider.v1`，见 §2.3）；升级后必须核对心跳 `node.capabilities` 回显三能力（§3.1）；若冻结包未含/升级后未上报 `context.provider.v1` → 真机 CONTEXT 回显 **BLOCKED/NOT RUN** 并按失败/回滚处理；不得以节点注册/配置声明或直接改生产 DB 绕过（本窗口禁止 DB 写）。
2. 需要一个包含 CONTEXT Entry 的 ReleaseManifest/SessionManifest 与测试 Session；E-01 仅接受 **human SSO**（mTLS 节点身份会被 `403 HUMAN_ONLY` 拒绝），且需要 ACTIVE Grant、Release/ReleaseManifest、岗位/资源 attestation 等最小对象。创建这些对象需要生产 DB 写入与 MARKET 写口/C-A 窗口（范围、授权与清理/回滚见 §2.6），**不在本节点窗口授权内**；未另行授权则整体 **NOT RUN**。

**正向验收（真实 Manifest → 节点回显；待授权）**：

| id | 步骤/断言 | 期望 | 当前状态 |
|---|---|---|---|
| E-07a | 治理面签发含 CONTEXT Entry 的 SessionManifest（测试夹具，需另行授权）；CONTEXT metadata 含 `verificationDigest`（`sha256:<64hex>`）与**非空字符串** `evaluationRunId`；另注入未知键（如 `unknownKey`） | 治理面归一化/签发丢弃未知键；Manifest 保留 `verificationDigest`/`evaluationRunId`；`X-EAAGP-Manifest-Digest` 与 DB/签名 Manifest `contentDigest` 一致 | **NOT RUN** |
| E-07b | 节点轮询（`/nodes/node.win.1/sessions`）→ E-02 取 Manifest 验签 → 装载 → Ready E-03 | E-02 200；验签通过；加载项 `type=CONTEXT`、`delivery=REFERENCE`、`materialized=false`、`registered=true`、无 `path`；`loaded[].reference.metadata` 回显 `verificationDigest` + 非空 `evaluationRunId`；无未知键；`contextRefs[]` 同源登记；Ready 证据与节点内存/治理证据一致 | **NOT RUN** |
| E-07c | 不物化正文 | `ARTIFACT_ROOT` 下无 CONTEXT 正文文件；`loaded[]`/证据中无 `text/content/body/chunks...`；metadata ≤8 KiB | **NOT RUN** |
| E-08 | unknown key 丢弃 | 治理面签发与节点 `normalizeSessionEntries` 均丢弃未知键；不因丢弃未知键改变 8KiB 大小判定（按原始 metadata 计算） | **NOT RUN** |
| E-09 | 空/空白 `evaluationRunId` | 治理面 HTTP（E-01/签发）→ **422 `MF_INVALID_CONTEXT_ENTRY`**；节点 `normalizeSessionEntries` → **`MF_INVALID_CONTEXT_ENTRY`**；负向不落 `market_session` 行、不授权（按隔离证据口径不增加 `authorization_decisions`/`market_grant`，以实测为准） | **NOT RUN**（隔离 LAB 已 PASS，见 PR #171/#175；生产真机待授权） |
| E-10 | 非法 `verificationDigest`（如 `sha256:not-a-digest`、大写/短 hex） | 治理面 HTTP → **422 `MF_BAD_DIGEST`**；节点 → **`MF_BAD_DIGEST`**；负向不落会话行、不授权 | **NOT RUN**（隔离 LAB 已 PASS） |
| E-11 | metadata >8 KiB | 治理面 HTTP → **422 `MF_INVALID_ENTRY`**；节点 → **`MF_INVALID_ENTRY`**；禁止键（如 `content`）→ context code；负向不落会话行、不授权 | **NOT RUN**（隔离 LAB 已 PASS） |
| E-06b | 已安装包离线内存自检（§2.5 W-2b） | 输出 `ITEM117_LOCAL_CHECK_OK`（回显/未知键/空 runId/坏 digest 行为） | **NOT RUN** |

**在 MARKET 关闭前提下，Session/Manifest 如何处理（明确边界）**：
- `MARKET_*` 关闭时，Listing/Grant/Application 等写 API fail-closed 返回 `403 FEATURE_DISABLED`；生产当前 ACTIVE Grant=0 / PUBLISHED Listing=0 / live Session=0，因此**无法在不写生产 DB、不开 MARKET/C-A 的前提下产生新的测试 Session/Manifest**。
- E-01 只接受 human SSO；节点 mTLS 调 E-01 会 `403 HUMAN_ONLY`（且可能写 `authorization_decisions` 拒绝审计行）。本窗口**默认不发起 E-01 写请求/负向探测**，避免产生生产 DB 审计写入。
- 若 Owner/A/C 需要验证 MARKET 关闭下拒绝行为（如 `403 FEATURE_DISABLED`）或需要真实测试 Session，**须另行授权 C-A/MARKET 窗口与测试夹具写入**；未获授权则相关项全部 **NOT RUN**，不得以“无异常”当作 PASS。
- 在未创建测试 Session 时，只能做只读检查：治理面 health/只读状态、节点 health/版本/日志、已安装包离线自检；会话/Manifest 端到端项如实 **NOT RUN**。
- **Owner 2026-12-26 定案**：测试 Session/Manifest/Lease 默认 **NOT RUN**；**E-05..E-08 与真实引擎 E-09 继续 NOT RUN**；不得以隔离 LAB 结果替代生产；不创建生产夹具、不写生产 DB、不发起 E-01 写探测。

### 3.3 真实引擎 RAGFlow / ContextForge 接入与回显步骤（**凭据未交付；Owner 2026-12-26 定案 E-09 继续 NOT RUN**；入口/凭据由环境 owner 通过安全渠道提供；A/C 无凭据；不可用即 NOT RUN，不阻断节点升级/回显验证）

| 项 | 步骤/入口 | 需要的输入（由环境 owner 通过安全渠道提供；A/C 无凭据；不落仓库/不打印） | 当前状态 |
|---|---|---|---|
| 真实 RAGFlow（CONTEXT `ragflow-index`） | 1) 确认治理面 `RAGFLOW_MODE=remote`、`RAGFLOW_BASE_URL` 可达、`RAGFLOW_API_KEY_SECRET` 为 SecretRef（`file:<path>` 或 `env:<NAME>`），`RAGFLOW_PROVIDER_REF` 与 providerRef 一致；2) 确认 context provider 资产版本已绑定且 `PUBLISHED`、使用 `sourceKind=ragflow-index` 且声明 `config.engineDatasetId`、`config.indexBuildId`；3) 确认 context reference closure 的评估运行 `passed`，产生非空 `evaluationRunId` 与 `sha256:<64hex>` `verificationDigest` 写入 CONTEXT metadata；4) 在获批测试 Session 中调用/解析并从节点回显验证（同 §3.2 E-07a/b/c）。 | RAGFlow 端点可达性、SecretRef 路径/引用、数据集/索引构建与 provider 资产版本、评估运行、测试 Session 授权与夹具；由**环境 owner 通过安全渠道提供（A/C 无凭据）**，不进入聊天/证据/仓库 | **NOT RUN**（**Owner 2026-12-26 定案：真实引擎凭据未交付，E-09 继续 NOT RUN**；A/C 无入口/凭据/可用性信息；不得用 mock/夹具替代；不阻断阶段 1 离线准备/节点升级/回显验证） |
| 真实 ContextForge | `context-forge@x.y.z` 为可选 Adapter：`CONTEXT_FORGE_ADAPTER_MODE` 默认 `disabled`；配置 `CONTEXT_FORGE_ENDPOINT`/`CONTEXT_FORGE_SECRET_REF` 后仍 fail-closed 返回 `503 CONTEXT_FORGE_REMOTE_NOT_IMPLEMENTED`（零网络）。**当前产品未实现远端 ContextForge**。 | 无（当前不可验收）；若未来实现，需另行选型（O-02/D1）、产品实现、独立授权窗口与凭据 | **NOT RUN / 当前不可验收** |
| 真实 mTLS / 外部 RIT 节点/证书 | 本窗口节点 `node.win.1` 使用生产既有 mTLS 客户端证书与 RIT；**外部独立 RIT 节点/证书**属 item 182 范围，不在本窗口。本窗口**只采集只读/签发/TTL/续期事实**（TLS/证书链、mTLS 终止、`X-Client-Cert-Fingerprint` 映射、RIT 签发/TTL/续期，脱敏，不输出私钥/token）；**不执行 RIT 撤销/撤销验证（移出本窗口，另批或归 item 182）**；不把隔离 LAB 的指纹头替身当作真实 mTLS。 | 生产节点本机 mTLS/RIT 运行日志/只读状态（脱敏）；如要求独立外部 RIT 节点/撤销验证 → 另批或 item 182 | **NOT RUN** |
| 真实外部 QMS/ERP | 属 item 182，不在本窗口。 | — | **NOT RUN** |

> 真实引擎若不可用/未提供入口/未授权：**如实 NOT RUN**，不得用 mock/隔离夹具结果替代；隔离 LAB 的 `verificationDigest`/`evaluationRunId` 为测试夹具，不冒充真实引擎验证结果。**Owner 2026-12-26 定案：真实引擎凭据未交付，E-09 与 E-05..E-08 继续 NOT RUN；阶段 1 已完成 A/C 最终 PASS；本 2A-1 仅文档观察修订/2A-2 独立节点维护（含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据） 另行执行/待 A/C 见证；目标升级窗口未授权/新 E-00 未签；不申请/不执行真实引擎回显。** 真实引擎项 NOT RUN **不阻断 2A-1/2A-2/2A-3 与未来目标升级/回显验证**；但节点升级窗口内的真实引擎项仍不得标 PASS。外部独立 RIT 节点/证书与真实 QMS/ERP 仍属 item 182，不在本窗口。

## 4. 回滚步骤

### 4.1 停止/回滚触发条件（任一触发即停）

`healthz ≠ 200`；治理面 5xx/Caddy 502；心跳中断 >2 分钟或任务 crash loop；目标包身份/冻结值/标记不符（含 zip sha/大小/MANIFEST/关键文件 hash/三能力标记）；升级后 `node.capabilities` 未回显三能力（缺 `context.provider.v1`）；唯一规范任务不是 `MfgDshNodeAgentSystem`、`ENABLED_TASK_COUNT ≠ 1` 或遗留 `MfgDshNodeAgentResident` 未 Disabled（MATCH_COUNT=2 歧义）；升级后启动前 72/72 raw MANIFEST/0 CRLF/无额外文件校验失败；`config.env`/`resident.env`/信任库文件 sha 与停前值不一致；信任库缺失/JSON 非法/ACL 异常/key 名空；`config.env` inline 残留/宽写 ACL/BOM 或陈旧 `node-agent\resident.env` 仍存在；备份目录 ACL 校验异常；`node.capabilities`/路由异常；出现 `401`/`RUNTIME_LEGACY_JWT_FORBIDDEN`/`RUNTIME_AUDIT_UNAVAILABLE`/`digest mismatch`/`MF_*` 异常；出现任何未授权的 DB/schema/MARKET/policy/容器变更；A/C 见证人提出停止；窗口超时。

**失败即回滚**：窗口内任一验证失败或出现上述异常，立即停止后续步骤并按 §4.3 回滚到旧包/旧配置（含配置异常恢复分支）；不尝试“带病继续”或扩大改动；回滚失败/中止按 §4.3 处理；回滚后重新评估、保留证据并报告 Owner/A/C。

### 4.2 回滚点

| 回滚点 | 内容 | 保留要求 |
|---|---|---|
| `RBK-ITEM117-NODE-<stamp>` | §2.5 W-2 的备份目录 `C:\eaagp\backups\item117-node-<stamp>\`：升级前 `node-agent/`、`bundles/`、`config.env`、`resident.env`、`session-trusted-public-keys.json`（含 sha 记录，**内容不进入证据/聊天**）；目录 ACL 按受控脚本实际：inheritance:r 仅 NT AUTHORITY\SYSTEM + BUILTIN\Administrators + 当前 ops SID（FullControl；递归校验；其他主体拒绝）（W-2 校验） | 窗口后至少保留至 A/C 复核与 Owner 确认；**不删除备份**；保留/清理策略见 §2.7 |
| 配置恢复点 | `RBK-*` 备份目录内 `resident.env`、`config.env`、`session-trusted-public-keys.json` 及其 sha256（基线文件 `resident-config.sha256.baseline`、`config-env.sha256.baseline`、`trust-store.sha256.baseline`）；本窗口**零配置变更**，仅在复制异常/意外变化时由配置异常恢复分支使用 | 配置/信任库备份不进入证据/聊天；回滚后核对 sha 回到停前值；恢复失败则中止并升级 Owner/A/C |
| 升级前包/回滚目标 | C1 LF 基线 `eaagp-node-pkg-1.0.0-p1-25-b1-lf1.zip`（sha256 `c1db68ad…91630`，206,373 B）为升级前已安装/回滚目标；旧基线 `1.0.0-p1-25-b1`（`da353ff1…67ccb`）与旧目标 `1.0.0-p1-26-item117`（`3eea21b2…19523`）标 superseded，保留历史/回滚点 | 不覆盖、不删除旧包/旧 zip/旧记录；新基线/新目标保留至 A/C/Owner 确认 |
| 任务 XML 回滚点（维护窗口） | Owner 2A-2 独立节点维护窗口导出的 `MfgDshNodeAgentSystem`/`MfgDshNodeAgentResident` XML、任务文件 sha/ACL 与禁用记录；升级窗口不改任务定义 | 升级窗口不触碰；如维护窗口回滚按 §2.4.1 恢复并保留记录 |
| 仓库回滚点 | 本 DRAFT 文档 PR #177（docs-only）与产品 PR #183（DRAFT/OPEN，不合并）：如需撤销文档/产品准备，使用普通 `git revert`；不影响生产 | 不 force/rebase/amend；既有历史保留 |
| 回滚判定时限 | 发现失败起 **10 分钟内**决定并开始回滚；超时升级 Owner/回滚负责人 | 记录时间线 |

### 4.3 配置口径（统一）与回滚操作步骤（B/ops 执行，A/C 见证；当前 NOT RUN）

**配置口径（统一、消除歧义）**：
- 本窗口 **零配置变更**：`config.env` / `resident.env` / `session-trusted-public-keys.json` 应保持停前内容与 sha256；不修改任何键值、不新增配置、不改 ACL。S0-4 配置收敛（补两键/信任库/卫生项）在Owner 2A-2 独立节点维护窗口完成（§2.4.1），不在升级窗口夹带。
- **触发**：升级替换后若配置或信任库 sha 偏离停前值（W-2 `W2_CONFIG_OR_TRUST_CHANGED_BY_COPY`）→ 立即停止并进入回滚；配置/信任库 sha 变化属于 §4.1 触发条件。
- **回滚默认行为**：先还原程序文件（`node-agent/`、`bundles/`），**不覆盖配置/信任库**；随后核对 `config.env`/`resident.env`/信任库 sha 与停前值（基线文件 `resident-config.sha256.baseline`、`config-env.sha256.baseline`、`trust-store.sha256.baseline`）。
- **配置异常恢复分支**：仅当回滚时配置/信任库 sha 仍 ≠ 停前值（说明复制/操作异常或被意外修改）→ 从 `RBK-*` 备份还原 `resident.env`、`config.env`、`session-trusted-public-keys.json`（不打印内容），再次核对 sha 必须**逐字节/摘要回到停前值**；若仍不匹配 → 中止回滚步骤（不继续扩大改动），保留现场与证据，立即升级 Owner/A/C；不得手工改键值/信任库“凑回”摘要。
- **恢复后**：配置/信任库 sha 必须等于停前基线；任何差异都记录为失败/中止事件；不写 DB/不改 schema/不碰 MARKET。
- **回滚失败/中止处理**：任一 R 步骤失败 → 停止后续步骤，保留当前文件/备份/证据/日志（脱敏）；立即通知 Owner/A/C 与回滚负责人；由 Owner/回滚负责人决定重试一次已失败步骤（仅限可安全重试的启动/等待，不重复删除/覆盖数据）或升级为人工恢复事件另批处理；不删除备份、不 force 清理状态。

**步骤概览（串行执行，详细逻辑见下方可复跑脚本）**：

| 步骤 | 动作 | 预计耗时 | 校验/输出 |
|---|---|---|---|
| R-1 | 读 P0 固化规范任务名 `MfgDshNodeAgentSystem`；确认 `ENABLED_TASK_COUNT=1` 且遗留 `MfgDshNodeAgentResident` 为 Disabled；**仅当任务 State=Running 时** `Stop-ScheduledTask`，并等待 ≤15 s 确认非 Running（超时抛 `RB_STOP_NOT_CONFIRMED`） | ~5–20 s | 记录 `R1_STOP_BEGIN`/`R1_STOP_CONFIRMED`/T_ROLLBACK_START UTC |
| R-2 | `node stop-resident.mjs`（`RESIDENT_CONFIG` 指向实际配置；supervisor 停止并上报 offline，最多等待 20 s）；残留 `resident.mjs`/`node-agent.mjs` 强制清理并复核 | ≤20 s + ~5 s | 无残留进程；记录 `R2_STOP_SUPERVISOR_OK` |
| R-3 | **先清后拷（copy-over）**：按冻结目标 `1.0.0-p1-26-item117-lf1` embedded MANIFEST 的 `files[]` 删除 `C:\eaagp` 下属于目标包的残留文件（`node-agent/`、`bundles/`，不碰配置/artifacts/信任库/其他）；再从 `RBK-*` 备份还原 `node-agent/` 与 `bundles/`（**不覆盖配置/信任库**） | ~5–15 s | 记录 `R3_RESTORE_PROGRAM_OK`；旧包无目标包残留文件 |
| R-4 | 核对配置/信任库 sha：等于停前值 → 通过；不等于 → **配置异常恢复分支**从备份还原 `resident.env`/`config.env`/`session-trusted-public-keys.json` 并复核；仍不等 → 中止升级 Owner/A/C | ~5–15 s | 记录 `R4_CONFIG_OK`/`R4_CONFIG_ANOMALY`；失败抛 `RB_CONFIG_OR_TRUST_RESTORE_FAILED` |
| R-5 | 复核旧包身份：**不以 `package.json` 区分新旧包**；核对 `item117_markers=0`、`b1_markers≥1`、`context.provider.v1` 标记=0、关键运行时文件与备份 sha 一致（旧包应为旧两能力） | ~5 s | 记录 `R5_PACKAGE_IDENTITY_OK`（`package_json_version` 仅参考） |
| R-6 | `Start-ScheduledTask` 规范任务 `MfgDshNodeAgentSystem` 并等待 20 s；确认遗留 `MfgDshNodeAgentResident` 仍 Disabled；检查任务 Running、resident 1 个、agent ≥1 个；只读核对心跳 `node.capabilities` **回到旧两能力**（`ontology.artifact.v1`、`knowledge.reference.v1`；无 `context.provider.v1`） | ~15–30 s | 记录 `T_RESTORE_START_UTC`/`R6_START_OK`；失败抛 `RB_START_FAILED` |
| R-7 | 节点侧只读验证：日志脱敏 tail、任务/进程、旧包日志无 `digest mismatch`/`MF_*`；**仅写 `ROLLBACK_RESULT=PENDING_READONLY_BACKFILL`（不提前写 SUCCEEDED）**；保留备份/旧包/证据 | ~15–60 s | 写 `$E\rollback-<stamp>.txt`、`rollback-log-tail.txt`；不写 DB/不改 schema/MARKET |
| R-7b | **治理面只读回填/核对（先核对再写结果）**：healthz 200、心跳新鲜、attestation VALID、容器/镜像/restart 未变、**能力回到旧两能力**、**PEP/路由/授权不回归**（mTLS 路由响应与窗口前基线一致、policy 未变、`AUTHZ_PEP_MODE` 仍 unset、无异常 `authorization_decisions`/DB 写入）；B/ops 只读采集 + A/C 见证；全部通过后追加 `R7_READONLY_BACKFILL_OK` 与 `ROLLBACK_RESULT=SUCCEEDED` | ~15–60 s | 写 `$E\r7-readonly-backfill.json`；任一缺失/不符抛 `RB_READONLY_BACKFILL_INCOMPLETE_OR_FAIL`，不写 SUCCEEDED；E-RBACK 记录 |

**独立可复跑回滚脚本（窗口前冻结/填参数；本文件未执行；应在同一管理员 PowerShell 会话中按 W-2 后执行；变量可复用但不依赖 W-1/W-2 的内存变量）**：

```powershell
# 回滚独立脚本（R-1..R-7）；执行前核对：P0/W-2 已完成、backup-dir.txt 与 baseline 文件存在
$ErrorActionPreference = 'Stop'
$E = 'C:\eaagp\evidence\item117-node-WINDOW'                 # 窗口前替换 WINDOW
$p0TaskLine = Get-Content -LiteralPath "$E\p0-task-name.txt" -ErrorAction Stop
if ($p0TaskLine -notmatch 'TASK_NAME=MfgDshNodeAgentSystem(\s|$)') { throw 'RB_P0_TASK_NAME_INVALID' }
$taskName = 'MfgDshNodeAgentSystem'
$allTasksRb = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' })
$enabledRb = @($allTasksRb | Where-Object { $_.State -ne 'Disabled' })
$legacyRb = @($allTasksRb | Where-Object { $_.TaskName -eq 'MfgDshNodeAgentResident' })
if ($enabledRb.Count -ne 1 -or $enabledRb[0].TaskName -ne 'MfgDshNodeAgentSystem') { throw "RB_ENABLED_TASK_COUNT=$($enabledRb.Count)" }
if ($legacyRb.Count -eq 1 -and $legacyRb[0].State -ne 'Disabled') { throw "RB_LEGACY_TASK_NOT_DISABLED=$($legacyRb[0].State)" }
$backup = (Get-Content -LiteralPath "$E\backup-dir.txt" -Raw -ErrorAction Stop).Trim()
$cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if (-not $cfg) { $cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','User') }
if ($E -like '*WINDOW*' -or -not (Test-Path -LiteralPath $E) -or -not (Test-Path -LiteralPath $backup) -or -not $cfg) { throw 'RB_PARAMS_NOT_SET' }
$cfgBaselineFile = Join-Path $E 'resident-config.sha256.baseline'
$envBaselineFile = Join-Path $E 'config-env.sha256.baseline'
$trustBaselineFile = Join-Path $E 'trust-store.sha256.baseline'
if (-not (Test-Path -LiteralPath $cfgBaselineFile) -or -not (Test-Path -LiteralPath $envBaselineFile) -or -not (Test-Path -LiteralPath $trustBaselineFile)) { throw 'RB_BASELINE_MISSING' }
$cfgShaBefore = (Get-Content -LiteralPath $cfgBaselineFile -Raw).Trim()
$cfEnvShaBefore = (Get-Content -LiteralPath $envBaselineFile -Raw).Trim()
$trustShaBefore = (Get-Content -LiteralPath $trustBaselineFile -Raw).Trim()
function Get-TrustPathFromEnv([string]$p) {
  if (-not (Test-Path -LiteralPath $p)) { return '' }
  $raw = Get-Content -LiteralPath $p -Raw
  $m = [regex]::Match($raw, '(?m)^\s*SESSION_TRUSTED_PUBLIC_KEYS_FILE\s*=\s*(.+?)\s*$')
  if ($m.Success) { return $m.Groups[1].Value.Trim().Trim('"') }
  return ''
}
$trustPath = Get-TrustPathFromEnv $cfg
if (-not $trustPath) { $trustPath = Get-TrustPathFromEnv (Join-Path $backup 'resident.env') }
if (-not $trustPath -or -not [System.IO.Path]::IsPathRooted($trustPath)) { throw 'RB_TRUST_STORE_PATH_MISSING' }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$rbLog = Join-Path $E "rollback-$stamp.txt"
function Write-RbLog([string]$m) {
  $line = "$([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')) $m"
  $line | Tee-Object -Append -FilePath $rbLog
}
$rbResult = 'FAILED'
try {
  # R-1 停任务（仅当任务为 Running 时停；并等待非 Running 确认）
  Write-RbLog "R1_STOP_BEGIN task=$taskName rollback_point=$(Split-Path -Leaf $backup) started_utc=$([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ'))"
  $taskBeforeStop = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
  if ($taskBeforeStop.State -eq 'Running') {
    Stop-ScheduledTask -TaskName $taskName -ErrorAction Stop
  } else {
    Write-RbLog "R1_TASK_NOT_RUNNING state=$($taskBeforeStop.State) (skip Stop-ScheduledTask)"
  }
  $stopConfirmed = $false
  for ($i = 0; $i -lt 15; $i++) {
    Start-Sleep -Seconds 1
    $st = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
    if ($st.State -ne 'Running') { $stopConfirmed = $true; Write-RbLog "R1_STOP_CONFIRMED state=$($st.State) waited=$($i+1)s"; break }
  }
  if (-not $stopConfirmed) { throw "RB_STOP_NOT_CONFIRMED task=$taskName" }

  # R-2 停 supervisor/清理残留进程
  Write-RbLog 'R2_STOP_SUPERVISOR_BEGIN'
  $env:RESIDENT_CONFIG = $cfg
  if (Test-Path -LiteralPath 'C:\eaagp\node-agent\stop-resident.mjs') {
    Push-Location 'C:\eaagp\node-agent'
    try { node stop-resident.mjs } finally { Pop-Location }
  }
  Start-Sleep -Seconds 3
  $procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
  if ($procs.Count -gt 0) {
    $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 3
    $still = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
    if ($still.Count -gt 0) { throw "RB_PROCESSES_REMAIN=$($still.Count)" }
  }
  Write-RbLog 'R2_STOP_SUPERVISOR_OK'

  # R-3 还原程序文件（默认不动配置）
  Write-RbLog 'R3_RESTORE_PROGRAM_BEGIN'
  $bkAgent = Join-Path $backup 'node-agent'
  $bkBundles = Join-Path $backup 'bundles'
  if (-not (Test-Path -LiteralPath $bkAgent) -or -not (Test-Path -LiteralPath $bkBundles)) { throw 'RB_BACKUP_PROGRAM_MISSING' }
  # copy-over 先清目标目录中属于冻结目标包的文件，避免残留新包文件；不触碰配置/artifacts/其他
  $frozenManifestPath = Join-Path $E 'eaagp-node-pkg-1.0.0-p1-26-item117-lf1.embedded-manifest.json'
  if (-not (Test-Path -LiteralPath $frozenManifestPath)) { throw 'RB_FROZEN_MANIFEST_MISSING' }
  $frozenManifest = Get-Content -LiteralPath $frozenManifestPath -Raw | ConvertFrom-Json
  foreach ($f in @($frozenManifest.files)) {
    $p = Join-Path 'C:\eaagp' ($f.path -replace '/', '\')
    if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force }
  }
  Copy-Item -Path (Join-Path $bkAgent '*') -Destination 'C:\eaagp\node-agent\' -Recurse -Force -Exclude 'config.env','resident.env'
  Copy-Item -Path (Join-Path $bkBundles '*') -Destination 'C:\eaagp\bundles\' -Recurse -Force
  Write-RbLog 'R3_RESTORE_PROGRAM_OK'

  # R-4 核对配置；异常时进入配置异常恢复分支
  Write-RbLog 'R4_CONFIG_CHECK_BEGIN'
  $cfEnvPath = 'C:\eaagp\node-agent\config.env'
  $cfgShaNow = (Get-FileHash -LiteralPath $cfg -Algorithm SHA256).Hash.ToLower()
  $cfEnvNow = if (Test-Path -LiteralPath $cfEnvPath) { (Get-FileHash -LiteralPath $cfEnvPath -Algorithm SHA256).Hash.ToLower() } else { 'MISSING' }
  $trustShaNow = if (Test-Path -LiteralPath $trustPath) { (Get-FileHash -LiteralPath $trustPath -Algorithm SHA256).Hash.ToLower() } else { 'MISSING' }
  $configRecovered = $false
  if ($cfgShaNow -ne $cfgShaBefore -or $cfEnvNow -ne $cfEnvShaBefore -or $trustShaNow -ne $trustShaBefore) {
    $configRecovered = $true
    Write-RbLog "R4_CONFIG_ANOMALY branch=restore_from_backup cfg_ok=$($cfgShaNow -eq $cfgShaBefore) env_ok=$($cfEnvNow -eq $cfEnvShaBefore) trust_ok=$($trustShaNow -eq $trustShaBefore)"
    $bkResidentEnv = Join-Path $backup 'resident.env'
    if (-not (Test-Path -LiteralPath $bkResidentEnv)) { throw 'RB_BACKUP_RESIDENT_ENV_MISSING' }
    Copy-Item -LiteralPath $bkResidentEnv -Destination $cfg -Force
    if ($cfEnvShaBefore -ne 'MISSING') {
      $bkConfigEnv = Join-Path $backup 'config.env'
      if (-not (Test-Path -LiteralPath $bkConfigEnv)) { throw 'RB_BACKUP_CONFIG_ENV_MISSING' }
      Copy-Item -LiteralPath $bkConfigEnv -Destination $cfEnvPath -Force
    }
    $bkTrust = Join-Path $backup 'session-trusted-public-keys.json'
    if (-not (Test-Path -LiteralPath $bkTrust)) { throw 'RB_BACKUP_TRUST_STORE_MISSING' }
    Copy-Item -LiteralPath $bkTrust -Destination $trustPath -Force
    $cfgShaNow = (Get-FileHash -LiteralPath $cfg -Algorithm SHA256).Hash.ToLower()
    $cfEnvNow = if (Test-Path -LiteralPath $cfEnvPath) { (Get-FileHash -LiteralPath $cfEnvPath -Algorithm SHA256).Hash.ToLower() } else { 'MISSING' }
    $trustShaNow = if (Test-Path -LiteralPath $trustPath) { (Get-FileHash -LiteralPath $trustPath -Algorithm SHA256).Hash.ToLower() } else { 'MISSING' }
    if ($cfgShaNow -ne $cfgShaBefore -or $cfEnvNow -ne $cfEnvShaBefore -or $trustShaNow -ne $trustShaBefore) { throw 'RB_CONFIG_OR_TRUST_RESTORE_FAILED' }
  }
  Write-RbLog "R4_CONFIG_OK config_recovered=$configRecovered cfg_sha=$cfgShaNow env_sha=$cfEnvNow trust_sha=$trustShaNow"

  # R-5 旧包身份与还原文件校验
  Write-RbLog 'R5_PACKAGE_IDENTITY_BEGIN'
  $pkgNow = Get-Content -LiteralPath 'C:\eaagp\node-agent\package.json' -Raw | ConvertFrom-Json
  $oldItem117 = (Select-String -LiteralPath 'C:\eaagp\node-agent\session-protocol.mjs' -Pattern 'verificationDigest|evaluationRunId' | Measure-Object).Count
  $oldB1 = (Select-String -LiteralPath 'C:\eaagp\node-agent\session-client.mjs' -Pattern 'nodeSessions|pendingRoute' | Measure-Object).Count
  $oldCtxCap = (Select-String -LiteralPath 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'context\.provider\.v1' | Measure-Object).Count
  $oldCapOnt = (Select-String -LiteralPath 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'ontology\.artifact\.v1' | Measure-Object).Count
  $oldCapKnow = (Select-String -LiteralPath 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'knowledge\.reference\.v1' | Measure-Object).Count
  $keyMismatch = @()
  foreach ($f in @('session-protocol.mjs','session-client.mjs','session-ready.mjs','node-agent.mjs','resident.mjs')) {
    $src = Join-Path $bkAgent $f; $dst = Join-Path 'C:\eaagp\node-agent' $f
    if (-not (Test-Path -LiteralPath $src) -or -not (Test-Path -LiteralPath $dst)) { $keyMismatch += "$f:MISSING"; continue }
    if ((Get-FileHash -LiteralPath $src -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $dst -Algorithm SHA256).Hash) { $keyMismatch += "$f:SHA_MISMATCH" }
  }
  if ($oldItem117 -ne 0 -or $oldB1 -lt 1 -or $oldCtxCap -ne 0 -or $oldCapOnt -lt 1 -or $oldCapKnow -lt 1 -or $keyMismatch.Count -gt 0) {
    throw "RB_PACKAGE_IDENTITY_FAILED item117=$oldItem117 b1=$oldB1 ctxCap=$oldCtxCap ont=$oldCapOnt know=$oldCapKnow mismatch=$($keyMismatch -join ';')"
  }
  Write-RbLog "R5_PACKAGE_IDENTITY_OK package_json_version=$($pkgNow.version) (reference only) item117_markers=$oldItem117 b1_markers=$oldB1 ctxCap_markers=$oldCtxCap expected_old_capabilities=ontology.artifact.v1,knowledge.reference.v1"

  # R-6 启动并观察
  Write-RbLog 'R6_START_BEGIN'
  Start-ScheduledTask -TaskName $taskName
  $tRestore = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
  Write-RbLog "T_RESTORE_START_UTC=$tRestore"
  Start-Sleep -Seconds 20
  $taskAfter = Get-ScheduledTask -TaskName $taskName -ErrorAction Stop
  $legacyAfterRb = @(Get-ScheduledTask | Where-Object { $_.TaskName -eq 'MfgDshNodeAgentResident' })
  if ($legacyAfterRb.Count -eq 1 -and $legacyAfterRb[0].State -ne 'Disabled') { throw "RB_LEGACY_TASK_STARTED=$($legacyAfterRb[0].State)" }
  if ($taskName -ne 'MfgDshNodeAgentSystem') { throw "RB_TASK_NAME_INVALID=$taskName" }
  $resProcs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'resident\.mjs' })
  $agentProcs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'node-agent\.mjs' })
  if ($taskAfter.State -ne 'Running' -or $resProcs.Count -ne 1 -or $agentProcs.Count -lt 1) {
    throw "RB_START_FAILED task=$($taskAfter.State) resident=$($resProcs.Count) agent=$($agentProcs.Count)"
  }
  Write-RbLog "R6_START_OK task=$($taskAfter.State) resident=$($resProcs.Count) agent=$($agentProcs.Count)"

  # R-7 只读验证与日志脱敏（healthz/心跳/attestation/容器由治理面只读通道回填）
  Write-RbLog 'R7_VERIFY_BEGIN'
  $logCandidates = @(
    'C:\eaagp\logs\resident.log',
    'C:\eaagp\node-agent\.runtime\node-agent-resident.err.log',
    'C:\eaagp\node-agent\.runtime\node-agent-resident.out.log'
  )
  $logPath = $logCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if ($logPath) {
    $raw = (Get-Content -LiteralPath $logPath -Tail 80 -ErrorAction Stop) -join "`n"
    $red = $raw `
      -replace '(?i)Bearer\s+[A-Za-z0-9._~+/=-]+', 'Bearer [REDACTED]' `
      -replace 'eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}', '[REDACTED-JWT]' `
      -replace '(?i)["'']?(token|secret|password|api[_-]?key|authorization|enrollment[_-]?token)["'']?\s*[:=]\s*["'']?\S+', '$1=[REDACTED]' `
      -replace '(?i)BEGIN [A-Z ]*PRIVATE KEY', '[REDACTED-PRIVATE-KEY]'
    if ($red -match '(?i)(eyJ[A-Za-z0-9_-]{8,}\.|BEGIN [A-Z ]*PRIVATE KEY|Bearer\s+[A-Za-z0-9._~+/=-]{8,})') { throw 'RB_LOG_REDACTION_FAILED' }
    $red | Set-Content -LiteralPath "$E\rollback-log-tail.txt" -Encoding UTF8
    $red -split "`n" | Select-String -Pattern 'RIT ready|RIT unavailable|401|403|digest mismatch|MF_|SHR_ATTESTATION_INVALID|RUNTIME_LEGACY_JWT_FORBIDDEN|RUNTIME_AUDIT_UNAVAILABLE' |
      Select-Object -First 40 | Tee-Object -Append -FilePath $rbLog
  } else {
    Write-RbLog 'R7_LOG_NOT_FOUND'
  }
  # 治理面只读回填项（由授权只读渠道/见证人补充到 E-RBACK）：healthz 200、心跳新鲜、attestation VALID、容器/镜像/restart 未变；
  # 能力回到旧两能力（ontology.artifact.v1 / knowledge.reference.v1；无 context.provider.v1）；
  # PEP/路由/授权不回归：mTLS 路由响应与窗口前基线一致、policy 未变、AUTHZ_PEP_MODE 仍 unset、无异常 authorization_decisions/DB 写入（只读对比；rollback 本身不写 DB）
  Write-RbLog 'R7_EXPECT capabilities=ontology.artifact.v1,knowledge.reference.v1 (context.provider.v1 absent); PEP/route/policy/AUTHZ_PEP_MODE unchanged (read-only backfill required before final result)'
  # 旧包对 CONTEXT metadata 中 verificationDigest/evaluationRunId 应作为未知键丢弃（不报错/不回显）；materialized=false 语义不变
  # 注意：此处只完成节点侧恢复；治理面只读回填/核对尚未完成，禁止提前写 SUCCEEDED。
  # 必须完成下方 R-7b：审计/见证人按只读渠道核对 healthz/心跳/attestation/容器/能力旧两能力/PEP/路由/policy/AUTHZ_PEP_MODE/无异常 Decision/DB 写入，
  # 全部通过后由 R-7b 追加 R7_READONLY_BACKFILL_OK 与 ROLLBACK_RESULT=SUCCEEDED。
  $rbResult = 'PENDING_READONLY_BACKFILL'
  Write-RbLog 'R7_NODE_VERIFY_OK_PENDING_READONLY_BACKFILL (governance read-only backfill required before final result; see R-7b)'
} catch {
  Write-RbLog "ROLLBACK_RESULT=FAILED reason=$($_.Exception.Message)"
  # 回滚失败/中止（失败判定/联系人/时限/停止范围/证据保留见 §4.4）：不扩大改动、不删除备份；5 分钟内通知 Owner/A/C 与回滚负责人；保留现场与脱敏证据
  throw
} finally {
  Write-RbLog "ROLLBACK_RESULT=$rbResult"
  Write-RbLog "ROLLBACK_NOTES 不写生产 DB/不改 schema/不碰 MARKET；备份保留至 Owner/A/C 确认（§2.7）；回滚点=$(Split-Path -Leaf $backup)"
}
```

**R-7b 治理面只读回填/核对（B/ops 在授权只读渠道采集、A/C 见证；先核对再写最终结果；当前 NOT RUN）**：

```powershell
# 在 R-1..R-7 节点侧恢复完成（ROLLBACK_RESULT=PENDING_READONLY_BACKFILL）后执行；不得提前写 SUCCEEDED
$E = 'C:\eaagp\evidence\item117-node-WINDOW'
$rbFile = Get-ChildItem -LiteralPath $E -Filter 'rollback-*.txt' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $rbFile) { throw 'R7B_ROLLBACK_LOG_MISSING' }
$backfill = [ordered]@{
  healthz_200 = $false; heartbeat_fresh = $false; attestation_valid = $false; containers_unchanged = $false;
  capabilities_old_two_no_context = $false; mtls_route_baseline = $false; policy_unchanged = $false;
  authz_pep_mode_unset = $false; no_abnormal_decisions_or_db_writes = $false
}
# 逐项按授权只读渠道的实际核对结果赋值为 $true，并在证据中附命令/输出摘要/时间戳/见证人；不得照抄占位 true，任一不为 $true 即不得写 SUCCEEDED
# 例：$backfill.healthz_200 = $true   # 仅当实测 200 且输出摘要已落盘
if (@($backfill.Values | Where-Object { $_ -ne $true }).Count -gt 0) {
  $backfill | ConvertTo-Json | Set-Content -LiteralPath "$E\r7-readonly-backfill.json" -Encoding UTF8
  throw 'RB_READONLY_BACKFILL_INCOMPLETE_OR_FAIL'
}
$backfill | ConvertTo-Json | Set-Content -LiteralPath "$E\r7-readonly-backfill.json" -Encoding UTF8
"$( [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ') ) R7_READONLY_BACKFILL_OK healthz=200 heartbeat=fresh attestation=VALID capabilities=old-two(no context.provider.v1) PEP/route/policy/AUTHZ_PEP_MODE unchanged" |
  Tee-Object -Append -FilePath $rbFile.FullName
"$( [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ') ) ROLLBACK_RESULT=SUCCEEDED" | Tee-Object -Append -FilePath $rbFile.FullName
```

- 总操作时间：正常情况下约 **1–2 分钟**（不含观察）；观察 1–2 分钟后决定恢复窗口或终止。
- 回滚后不修改生产 DB/schema/MARKET/治理面容器；如需回滚窗口前准备阶段发布的静态包文件，由 B/ops 在 Owner 授权范围内按同样证据方式处理（保留旧包不删）。
- 回滚失败/中止时：按 §4.4 失败判定/升级联系人与时限/停止范围/证据保留执行；保留原样与证据，不删除备份、不扩大改动；由 Owner/回滚负责人决定下一步；E-RBACK 记录原因与状态。

### 4.4 失败判定、升级联系人/时限、停止范围与证据保留

| 项 | 明确规定 |
|---|---|
| **失败判定** | 任一情况即判失败：任一 R 步骤抛错/非零退出；`ROLLBACK_RESULT ≠ SUCCEEDED`（含仍为 `PENDING_READONLY_BACKFILL` 未完成 R-7b 只读回填/核对）；配置/信任库恢复后 sha ≠ 停前值（`RB_CONFIG_OR_TRUST_RESTORE_FAILED`）；任务非 Running/规范任务名不符/遗留 Resident 非 Disabled 或 resident≠1/agent<1（`RB_START_FAILED`/`RB_LEGACY_TASK_STARTED`）；旧包身份校验失败或存在目标包残留文件；回滚后 `node.capabilities` 未回到旧两能力；`healthz ≠ 200`、心跳 >2 分钟断档/持续 401、`digest mismatch`/`MF_*`/`SHR_ATTESTATION_INVALID`；备份/旧包/信任库丢失或 ACL 异常；出现未授权 DB/schema/MARKET/policy/容器变更；A/C 见证人判定异常 |
| **升级联系人** | **Owner**（决策/授权）、**A/C 见证（manager agent 2，只读复核/见证）**、**回滚负责人（B/ops）**；通过既定安全渠道/Orca 联系；不通过聊天/仓库发送凭据。**新 E-00 已于 2026-12-27 11:20 CST item 213 e2979 书面重签（旧 E-00 已 superseded）；W-0..W-5 仍须 A/C 明确 Go，当前 NOT RUN** |
| **时限** | 发现失败起 **10 分钟内**决定并开始回滚；回滚/中止发生后 **5 分钟内**升级通知 Owner/A/C 与回滚负责人；Owner/回滚负责人在 **15 分钟内**决定“重试一次已失败的安全步骤（仅启动/等待）/转人工恢复另批/终止窗口并保持现状”；窗口最晚结束时间以 Owner 新 E-00 书面授权为准（**旧 12-26 18:00 CST 窗口已取消**），不延长 |
| **停止范围** | 立即停止当前步骤与后续所有操作；不扩大改动、不重试升级/发布、不删除备份/旧包、不改目标包/不改配置键值/不改信任库、不碰生产 DB/schema/MARKET/治理面/其他节点/Caddy/policy；仅保留现场、备份、旧包与脱敏证据；等待 Owner/A/C 指示（人工恢复另批处理） |
| **证据保留** | 保留并封存：`$E\rollback-<stamp>.txt`（含 `ROLLBACK_RESULT=FAILED` 与原因）、`rollback-log-tail.txt`（仅脱敏）、当前文件清单/sha、`w2-backup.txt`/`backup-dir.txt`/`w2-backup-acl.txt`、配置与信任库基线 sha 文件、备份目录 `RBK-*`、旧包与新 C1 LF1 包、`SHA256SUMS.txt`；原始未脱敏日志仅 B/ops 本地留存不发布；**不删除任何证据/备份**；A/C 只读复核并记录 E-RBACK/E-10/E-14 |

## 5. 证据清单与脱敏要求

### 5.1 证据清单（**Stage1 最终 PASS；本 2A-1 文档观察修订；窗口执行项当前全部 NOT RUN**；离线阶段 1 证据与隔离 LAB 既有证据另列参考）

| id | 证据项 | 期望/判定 | 当前状态 |
|---|---|---|---|
| E-00 | Owner 书面授权 E-00：**旧 E-00（2026-12-25 event `e2500`，绑定旧目标）已 superseded；新 E-00 已于 2026-12-27 11:20 CST item 213 event e2979 书面重签（§8.3）**。2026-12-26 历史：12-26 窗口已取消；Stage1 PASS；e2789 仅授权 2A，当时未授权目标包/W-0..W-5，草案未签。**当前：新 E-00 已签；2A PASS WO；2B 待 A/C Go；授权记录不等于执行** | 新 E-00 已签，范围对齐 §8.3；**W-0..W-5 在 A/C Go 前 NOT RUN，签名不表示已执行** | **SIGNED / 执行 NOT RUN（旧授权 superseded；2B 待 A/C Go）** |
| E-01 | 升级前 P0 只读基线：node-agent 版本/包/构建 commit/文件校验和、**`1.0.0-p1-25-b1-lf1` MANIFEST 逐文件 raw 哈希比对（72 文件 sha256+size，覆盖 `node-agent/` 与 `bundles/` 完整清单；0 CRLF；无额外文件；不一致即中止）**、唯一规范任务 `MfgDshNodeAgentSystem` 与 Disabled 遗留 `MfgDshNodeAgentResident` 显式过滤记录（`p0-task-name.txt`，`ENABLED_TASK_COUNT=1`）、服务单元与运行路径、resident/进程状态；治理面 health/开关/基线（含**采样 UTC/CST 时间戳**）；节点配置/信任库（两键、`_FILE` 绝对路径、JSON/ACL/key 名、卫生项；**先脱敏+扫描**）；旧两能力/attestation | 与文档基线一致；MANIFEST raw 72/72 匹配（含 bundles/）；任务/配置/信任库符合 S0 定案；无秘密值；记录具体版本/commit/校验和/时间戳 | **NOT RUN**（须维护窗口修复并获重跑授权） |
| E-02 | **C1 LF1 包冻结证据（离线构建/校验；非生产执行，见 §2.3）**：目标源 `ed05033…`/基线源 `00dc624…`；目标 `1.0.0-p1-26-item117-lf1` zip sha `782963ab…bd2a0`/211,043 B/72 文件/`payloadDigest` `d5c6dc4b…6bb4a8`/嵌入 manifest `6a0afaae…e2e71`/兄弟 manifest `3f896aa3…8c10`；基线 `1.0.0-p1-25-b1-lf1` zip sha `c1db68ad…91630`/206,373 B/`payloadDigest` `8c2844f7…63443d`/嵌入 `42c6fca1…fb16`/兄弟 `b97fffeb…073e3b`；72/72 全 LF/0 CRLF、verify 15/15、secret scan 0、`node --check` 5/5、受影响单测 46/46、阶段 1 历史 builder/static 测试 19/19；PR #183 WO 收口 Windows fail-closed 测试 23 pass / 0 fail / 0 skipped（含 5 项 ACL + Resident 大小写 + TEMP 根拒绝等新用例）、non-json CLI exit 0、Linux CI 交叉复算一致、标记（三能力/item117=9/B-1=11；基线旧两能力/item117=0/B-1=11）；**PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002…`；9 个线性普通提交/累计 diff 13 个阶段 1 离线文件；push run `51919508866`/pull_request run `51919512800` 共 6 job 全绿；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭；Stage1 PASS；受控脚本未执行）；最终 `REPORT.md` 29,532 B/`598fc6b6…`、`FILELIST.txt` 8,471 B/`2f686c6d…`、证据 `SHA256SUMS` 5,130 B/`07e853c5…`（51/51）、redaction 0 findings（573 B/5062d01e…）、`operator-witness.json` 1,186 B/`26a8a26e…`（operator-witness.json PENDING 原封存不改；A/C 只读见证记录于 item 202/报告）、`config-sha-before-after.json` 2,071 B/`a64d747b…`、`results.json` 29,332 B/`720b7001…`（31/31 PASS；含 APPLY-01/RB-01/AUTO-01 及 target-rejected/baseline-only/role missing/unknown/task-resident/rb-target）；A/C 2A-1(b) 复核历史：@cd5a2491 初评 PASS WO；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭）：README/PR body 对齐 baseline-only 硬拒 target/2A-1(b) 完成、-ExerciseBackupAcl 仅 role MaintenanceBaselineOnly 且目录须在 `$env:TEMP` 子目录（路径规范化；拒绝 `$env:TEMP` 根自身含尾随分隔符、`C:\eaagp`/TEMP 外/越界/reparse point/符号链接，非生产模式）、Windows fail-closed 测试 23 pass/0 fail/0 skipped（含 5 项 ACL + Resident 大小写 + TEMP 根拒绝等新用例）、角色/版本大小写敏感、通配符拒绝、rollback manifestPayloadDigest 缺失 fail-closed、任务名未限制仅 System（2A-2 仅用 System 且 Resident 任务名大小写不敏感（`-eq`）：`MfgDshNodeAgentResident`/`mfgdshnodeagentresident`/`MFGDSHNODEAGENTRESIDENT` 等大小写变体均在 lookup/动作前失败 `TASK_NAME_NOT_ALLOWED`）、target identity 记录保留；受控脚本最终哈希见 §2.3/§2.5.1；旧冻结身份 `3eea21b2…`/`da353ff1…` 与旧 E-02 已 superseded** | 身份可复算；冻结值/最终证据/受控哈希已写入 §2.3/§2.5.1 与 PR #177（草案）；PR #183 CI 绿；Stage1 最终 PASS 已获；目标升级窗口未授权/新 E-00 未签（Owner 2A 仅授权 2A-1/2A-2/2A-3）；窗口执行复核项仍 NOT RUN | **离线构建/校验完成；Stage1 PASS；目标升级窗口未授权/新 E-00 未签；非生产执行；旧 E-02 superseded；窗口执行复核 NOT RUN** |
| E-03 | 停/启时间线与备份（`T_STOP`、`T_START_UTC`、`RBK-*`、`backup-dir.txt`、`w2-backup-acl.txt`（inheritance:r 仅 NT AUTHORITY\SYSTEM + BUILTIN\Administrators + 当前 ops SID FullControl；递归校验，其他主体拒绝）、`config.env`/`resident.env`/信任库 sha 前后一致、基线 sha 文件与 `trust-store.sha256.baseline`、启动前 raw 72/72 校验、服务/进程状态、无残留进程；规范任务与遗留任务状态） | 时间线完整；备份 ACL 校验通过；配置/信任库零变化；raw 72/72 通过；备份在本地保留 | **NOT RUN** |
| E-04 | 升级后版本/health/日志（冻结目标版本/包/文件校验和、三能力标记、服务单元与 resident/进程状态、**心跳 `node.capabilities` 回显三能力（含 `context.provider.v1`）**、心跳/RIT、无 401/`digest mismatch`/`MF_*`、healthz 200、采集时间戳） | 全部满足；三能力回显齐全 | **NOT RUN** |
| E-05 | 真实或受控 Manifest+Session 下 CONTEXT 正向回显（`verificationDigest`=`sha256:<64hex>`、非空 `evaluationRunId`、`materialized=false`、`registered=true`、无 `path`/正文、无未知键、`contextRefs[]`/Ready 证据一致） | 节点与治理证据可对账 | **NOT RUN / BLOCKED**（**Owner 2026-12-26 定案：E-05..E-08 继续 NOT RUN**；测试 Session 默认 NOT RUN；能力阻塞已由 PR #178/新目标包解除但不等于已执行验证） |
| E-06 | 未知键丢弃与错误码矩阵（unknownKey 丢弃；空/空白 `evaluationRunId` → `MF_INVALID_CONTEXT_ENTRY`；非法 digest → `MF_BAD_DIGEST`；>8KiB → `MF_INVALID_ENTRY`；禁止键 → context code；治理 HTTP 与 node 同码） | 治理与节点同口径；负向不落会话行/不授权 | **NOT RUN**（Owner 2026-12-26 定案 E-05..E-08 继续 NOT RUN） |
| E-06b | 已安装包离线内存自检（§2.5 W-2b） | `ITEM117_LOCAL_CHECK_OK` | **NOT RUN** |
| E-07 | MARKET 关闭下的 Session/Manifest 行为 | 仅只读；未授权不发起写请求/不造夹具；如需验证拒绝行为需另行授权 | **NOT RUN**（Owner 2026-12-26 定案 E-05..E-08 继续 NOT RUN；默认无写请求） |
| E-08 | 真实 mTLS/外部 RIT 只读/受控采集（按窗口可得范围）：CA/证书链、mTLS 终止路径（Caddy 或直连）、`X-Client-Cert-Fingerprint` 映射、**RIT 签发/TTL/续期事实**；本窗口仅只读采集，RIT 生命周期变更类动作不在本窗口（另批或归 item 182）；节点本机日志/只读状态脱敏 | 真实连接与 RIT 签发/TTL/续期正常；不含 token/私钥/nonce/签名原值；外部独立 RIT 节点/证书及生命周期变更属另批或 item 182 | **NOT RUN**（Owner 2026-12-26 定案 E-05..E-08 继续 NOT RUN） |
| E-09 | 真实引擎 RAGFlow/ContextForge 回显（**Owner 2026-12-26 定案：凭据未交付，继续 NOT RUN**；环境 owner 通过安全渠道提供入口/凭据/可用性并授权；A/C 无凭据） | 交付为前置；未交付/不可用如实 NOT RUN（不阻断阶段 1 离线准备/节点升级/回显验证，不得写成已通过）；不以 mock 替代 | **NOT RUN**（凭据未交付） |
| E-10 | 回滚就绪/回滚记录/清理记录（备份 sha、回滚点、备份 ACL、配置异常恢复分支记录（如触发）、`ROLLBACK_RESULT`；如另批测试对象窗口则含清理结果与残留记录；§2.7 teardown 决策） | 回滚点/备份保留；失败即回滚；配置口径统一；清理可追溯 | **NOT RUN** |
| E-11 | 脱敏扫描与封存（证据目录 ACL、SHA256SUMS；无 token/私钥/nonce/签名原值/`resident.env` 全文/Authorization） | 敏感命中 0；A/C 见证 | **NOT RUN** |
| E-12 | A/C 只读见证与 M4-B3 对账（渠道已确认，见 §5.4）：**主渠道** B/ops 按模板即时落盘脱敏证据到约定目录（`.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/` 或约定路径）供 A/C 只读核对；**实时观察可选**，否则按步骤间门控（P0→A/C核对→升级→升级后→A/C核对→判定/回滚）；A/C 记录见证（窗口时间/参与人/冻结 commit+包 SHA256/命令/输出摘要/逐项 PASS/FAIL/NOT RUN/偏差/回滚）；不接受渠道见 §5.4；模板与 E-14 一致 | A/C 独立复核记录，不改证据、不代签、不执生产命令；不称 M4 PASS/准入 | **NOT RUN** |
| E-13 | 前置阻塞解除记录：`context.provider.v1` 已由 PR #178 合并 `ed05033` 并纳入冻结目标包（能力声明阻塞已解除；升级后仍需核对心跳三能力回显）；测试 Session/C-A 不在 E-00 范围（默认 NOT RUN，如需创建须 Owner 另行Owner 2A-2 授权（item 208 e2789））；RIT 生命周期变更/撤销不在 E-00 范围 | 明确记录 | **部分已记录（#178 合入冻结；E-00 范围已明确排除 §2.6/RIT 撤销）；测试 Session 授权 NOT RUN** |
| E-14 | 逐项结果+命令+输出摘要+证据路径模板（§5.3；逐项含结果 PASS/FAIL/NOT RUN、实际命令、退出码/输出摘要、证据路径/sha256、时间/参与人、备注；升级后只读采集命令见 §5.3） | 每条 PASS/FAIL/NOT RUN 可复核/可复跑；证据落盘可追溯 | **NOT RUN** |
| E-15 | Owner 授权/变更批准/回滚/清理记录（**旧 E-00 已 superseded；新 E-00 已于 2026-12-27 11:20 CST 书面重签，见 §8.3**；Stage1 文档/产品 A/C 最终 PASS 已获（Track1 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 @fb94ac6 = PASS；报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518B/ba07f354…7aaf，item 202）；本 2A-1 文档修订待 A/C 复核；窗口内变更批准、回滚/清理决定与执行记录待另行授权窗口；如另批测试对象窗口，附清理/残留清单） | 完整、可追溯、与证据一致 | **部分已记录（旧 E-00 superseded、新 E-00 已签）；窗口变更/回滚/清理仍 NOT RUN** |
| E-16 | 清理/teardown 记录（nodepkg 解包目录、下载 zip、备份保留/清理决策、证据目录 ACL/SHA256SUMS、旧包/新 C1 LF1 包保留、遗留清单；§2.7） | 清理仅在 Owner/A/C 确认后执行并留证；备份/旧包/新包未确认前不清理 | **NOT RUN** |

> 既有隔离证据（不属于本窗口执行，仅供对照）：PR #171 `15 PASS / 0 FAIL / 7 NOT RUN`；PR #175 A/C 互核 PASS。**不得将它们改写为本窗口生产的 PASS**。

### 5.2 脱敏与封存要求

1. **禁止进入证据/聊天/仓库**：JWT/SSH/sudo/DB/API Key/token、客户端/CA 私钥内容、证书私钥、`resident.env`/`config.env` 全文、`Authorization` 头、真实 nonce 原值、签名原值、完整证书 PEM、真实用户凭证。
2. **可记录**：sha256/文件指纹、证书指纹（脱敏前缀或明确允许时）、HTTP 状态码、错误码/原因码、`requestId`/`sessionId`/`manifestDigest`（如非敏感，按既有文档口径）、时间戳、任务/进程状态、日志匹配行（已确认不含秘密）。
3. **日志裁剪**：只保留匹配行/脱敏片段；输出前对 token/密钥/Authorization 关键词做扫描，命中即剔除并重做。
4. **目录与权限**：节点证据目录 `$E` 默认**仅当前 ops SID 可读写**（P0 命令：`icacls $E /inheritance:r /grant "${opsAccount}:(OI)(CI)F"` + `Get-Acl` 校验无其他主体；其他/未知主体拒绝，无额外管理员/SYSTEM 例外）；仓库脱敏证据主路径 `.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/` 当前本地已有 S0 只读证据（**未跟踪、不提交 PR #177**）；未来窗口由 B/ops 在另行授权后创建/校验，仅放脱敏证据、供 A/C 只读核对；生成 `SHA256SUMS.txt`；治理面证据目录沿用 `700 root:root` / 文件 `600`（如需落盘）；**信任库/配置内容与凭据路径不进入证据**。
5. **A/C 见证（渠道已确认，见 §5.4）**：**主渠道** B/ops 执行、窗口内按模板（§5.3）即时落盘脱敏证据到约定目录（`.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/` 或约定路径）供 A/C 只读复核；**实时观察可选**，否则按步骤间门控输出先落盘再 A/C 读；见证记录包含窗口时间、参与人（manager agent 2 + 必要时一名只读复核 worker）、冻结 commit/包 SHA256、命令、输出摘要、版本 hash（E-12）；不代签、不改证据；原始未脱敏日志仅 B/ops 本地留存不发布。
6. **状态口径**：每项只记 **PASS / FAIL / NOT RUN**；未执行/不可用/未授权 = **NOT RUN**；不得用“无异常”替代未执行项，不得把部分成功写成 PASS。

### 5.3 逐项证据模板与升级后只读采集命令（窗口执行时回填；当前 NOT RUN）

**逐项证据模板**（每项按 `E-xx-<名>.txt/json` 落盘；仅脱敏内容；`证据路径` 需纳入 `SHA256SUMS.txt`）：

| 字段 | 填写要求 |
|---|---|
| id | `E-xx`（与 §5.1 一致；含 `E-06b`/`E-14`/`E-16`） |
| 结果 | `PASS` / `FAIL` / `NOT RUN`（未执行/不可用/未授权一律 NOT RUN；不得写“部分通过”） |
| 实际命令 | 窗口内实际执行的命令（脱敏；不含 token/密钥/完整凭据/SecretRef 内容） |
| 输出摘要 | 退出码 + 关键输出行/HTTP 状态码/错误码/摘要值（脱敏；可复跑） |
| 证据路径 | 落盘路径（相对/绝对）+ 文件 sha256（须在 `SHA256SUMS.txt` 中） |
| 版本/包 SHA256 | 冻结 commit/包版本/zip sha/关键文件 sha（如适用）；与 §2.3 冻结记录及 E-02 对照 |
| 时间/参与人 | UTC 与 CST 时间、B/ops 执行人、A/C 见证人 |
| 备注 | 偏差/停止点/后续项；NOT RUN 原因与关联待确认项编号 |

> 脱敏证据发布位置（A/C 已确认主渠道，见 §5.4）：`.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/`（或经 A/C 确认的约定路径；**当前本地已有 S0 只读证据（未跟踪，不提交 PR #177）；未来窗口证据须另行授权后发布/归档**）；原始未脱敏日志仅 B/ops 本地留存不发布；发布前脱敏扫描 0 命中。

**升级后只读采集命令（W-4/E-04；待授权后执行；不打印秘密；日志必须先脱敏扫描）**：

```powershell
$E = 'C:\eaagp\evidence\item117-node-WINDOW'   # 窗口前替换 WINDOW（与 P0 同一证据目录）
$p0TaskLine = Get-Content -LiteralPath "$E\p0-task-name.txt" -ErrorAction Stop
if ($p0TaskLine -notmatch 'TASK_NAME=MfgDshNodeAgentSystem(\s|$)') { throw 'POST_P0_TASK_NAME_INVALID' }
$taskName = 'MfgDshNodeAgentSystem'
$stampPost = [DateTime]::UtcNow.ToString('yyyy-MM-ddTHH:mm:ssZ')
"POST_SAMPLE_UTC=$stampPost TASK=$taskName" | Tee-Object "$E\post-summary.txt"
Get-ScheduledTask -TaskName $taskName | Select-Object TaskName,State | Tee-Object -Append "$E\post-summary.txt"
$legacyPost = @(Get-ScheduledTask | Where-Object { $_.TaskName -eq 'MfgDshNodeAgentResident' })
if ($legacyPost.Count -eq 1 -and $legacyPost[0].State -ne 'Disabled') { throw "POST_LEGACY_TASK_NOT_DISABLED=$($legacyPost[0].State)" }
"LEGACY_TASK=MfgDshNodeAgentResident LEGACY_STATE=$(if($legacyPost.Count -eq 1){$legacyPost[0].State}else{'ABSENT'})" | Tee-Object -Append "$E\post-summary.txt"
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' } |
  Select-Object ProcessId,CreationDate | Tee-Object "$E\post-processes.txt"
$pkgNow = Get-Content -LiteralPath 'C:\eaagp\node-agent\package.json' -Raw | ConvertFrom-Json
"package.json.version=$($pkgNow.version) (仅参考；以冻结包 sha/MANIFEST 为准)" | Tee-Object "$E\post-pkg-version.txt"
$postReport = foreach ($f in @('session-protocol.mjs','session-client.mjs','session-ready.mjs','node-agent.mjs','resident.mjs')) {
  $h = (Get-FileHash -LiteralPath "C:\eaagp\node-agent\$f" -Algorithm SHA256).Hash.ToLower()
  "$h  $f"
}
$postReport | Tee-Object "$E\post-file-sha256.txt"
$postItem117 = (Select-String -LiteralPath 'C:\eaagp\node-agent\session-protocol.mjs' -Pattern 'verificationDigest|evaluationRunId' | Measure-Object).Count
$postCapOnt = (Select-String -LiteralPath 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'ontology\.artifact\.v1' | Measure-Object).Count
$postCapKnow = (Select-String -LiteralPath 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'knowledge\.reference\.v1' | Measure-Object).Count
$postCapCtx = (Select-String -LiteralPath 'C:\eaagp\node-agent\node-agent.mjs' -Pattern 'context\.provider\.v1' | Measure-Object).Count
$postB1 = (Select-String -LiteralPath 'C:\eaagp\node-agent\session-client.mjs' -Pattern 'nodeSessions|pendingRoute' | Measure-Object).Count
"item117_markers_lines=$postItem117 (期望 >=2; 正则匹配次数 9); three_capability_markers=$postCapOnt/$postCapKnow/$postCapCtx (期望 each >=1); b1_markers_lines=$postB1 (期望 >=1; 正则匹配次数 11)" |
  Tee-Object -Append "$E\post-file-sha256.txt"
# 升级后全量 MANIFEST 比对（可运行命令模板；冻结目标包；含 node-agent/ 与 bundles/ 完整清单；不一致即按 §4 回滚）
$frozenManifestPath = Join-Path $E 'eaagp-node-pkg-1.0.0-p1-26-item117-lf1.embedded-manifest.json'
if (-not (Test-Path -LiteralPath $frozenManifestPath)) { throw 'POST_FROZEN_MANIFEST_MISSING' }
$frozenManifest = Get-Content -LiteralPath $frozenManifestPath -Raw | ConvertFrom-Json
if ([int]$frozenManifest.fileCount -ne 72) { throw "POST_FROZEN_MANIFEST_FILECOUNT=$($frozenManifest.fileCount)" }
$postMismatch = @()
foreach ($f in @($frozenManifest.files)) {
  $p = Join-Path 'C:\eaagp' ($f.path -replace '/', '\')
  if (-not (Test-Path -LiteralPath $p)) { $postMismatch += "$($f.path):MISSING"; continue }
  $h = (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLower()
  $sz = (Get-Item -LiteralPath $p).Length
  if ($h -ne $f.sha256 -or [int64]$sz -ne [int64]$f.size) { $postMismatch += "$($f.path):sha=$h size=$sz" }
}
if ($postMismatch.Count -gt 0) {
  $postMismatch | Tee-Object "$E\post-manifest-mismatch.txt"
  throw "POST_MANIFEST_MISMATCH=$($postMismatch.Count)"
}
"POST_MANIFEST_MATCH files=$($frozenManifest.files.Count)" | Tee-Object "$E\post-manifest-match.txt"
# 并只读核对心跳回显 node.capabilities 三能力（ontology.artifact.v1 / knowledge.reference.v1 / context.provider.v1）；由治理面只读渠道采集并写入 E-04（本脚本不替代）
# 日志脱敏：复用 §2.1 Get-RedactedLogTail 定义（新会话请重贴函数）；原始日志不得直接入证据
# Get-RedactedLogTail -Path '<实测日志路径>' -Tail 80 | Tee-Object "$E\post-log-tail.txt"
```

> 治理面只读回填（healthz 200、节点心跳/`last_seen`、attestation、容器镜像/restart、`node.capabilities`）由 Owner/ops 授权只读渠道采集并写入对应 E-01/E-04/E-08 证据；本文件不执行任何生产采集。

### 5.4 A/C 只读见证渠道与脱敏模板（已确认，2026-12-25 `msg_d0de87905146`）

1. **主渠道（必需）**：窗口内 B/ops 按本文模板执行并**即时落盘脱敏证据**到约定证据目录（主路径 `.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/`，**当前本地已有 S0 只读证据（未跟踪，不提交 PR #177）；未来窗口由 B/ops 在另行授权后创建/校验（§2.1）**；或经 A/C 确认的其他约定路径；脱敏后才提交/发布），A/C 通过该目录/只读链接只读核对；每步记录：**时间戳、操作人（B/ops）、命令、退出码、输出摘要/关键行、版本/包 SHA256、判定**。原始未脱敏日志由 B/ops 本地留存**不发布**；不得含 token/私钥/nonce/签名原值/真实凭据。节点本机 `$E`（`C:\eaagp\evidence\item117-node-WINDOW`）与发布目录之间由 B/ops 人工脱敏复制（发布前扫描 0 命中），不自动同步原始目录。
2. **实时观察（接受但非必需，条件允许更好）**：B/ops 可提供只读共享终端/会话输出供 A/C 实时观看；A/C 只看不写，不需要也不接受生产写权限、SSH 写或凭据。若不能实时，按**步骤间门控**：P0/升级前基线证据 → A/C 只读核对 → 升级 → 升级后 health/回显 → A/C 只读核对 → 判定/回滚；关键步骤（升级前、升级后、回滚）输出**先落盘再由 A/C 读**。
3. **A/C 见证记录**：由 A/C 只读整理（窗口时间、参与人、冻结 commit/包 SHA256、命令/输出摘要、逐项 PASS/FAIL/NOT RUN、偏差/异常、回滚记录），记入 PR #177 证据或 A/C item 202 并回复 B；A/C 仅只读见证，**不执行部署/重启/SSH/DB 写**，不签字背书超范围结论（真实引擎不可用即 NOT RUN、§2.6 默认 NOT RUN、非 M4 PASS/准入）。
4. **不接受的渠道**：把生产凭据/SSH key/明文 secrets 发到聊天或仓库；由 A/C 代执行生产命令/持写权限；从生产环境整目录挂载或导出未脱敏数据。
5. **模板一致性**：E-12 见证模板必须与 E-14/§5.3 逐项结果模板一致；确认后写入 PR #177，A/C 窗口前按新 head 再确认。

## 6. 待确认/后续授权项（A/C / RUN / Owner）

| # | 待确认/后续授权项 | 责任方 | 阻塞/影响 |
|---|---|---|---|
| 1 | **Owner E-00 与阶段 1 节奏（2026-12-26 定案，历史；当前授权见 #17 与 §8.3）**：Owner 2026-12-26 10:48 CST 取消 12-26 14:00–18:00 CST 升级窗口（仅授权严格只读 S0 调查）；Owner 2026-12-26 11:21 CST 书面定案阶段 1 仅离线准备（经决策助理）：文档轨 PR #177 + 产品轨 PR #183；**旧 E-00（2026-12-25 event `e2500`，绑定旧目标 `1.0.0-p1-26-item117`）已 superseded；新 E-00 仅 DRAFT（未签）**；Stage1 最终 PASS 已获；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；当时未授权目标升级包部署/W-0..W-5 且新 E-00 未签（2026-12-26 历史；当前新 E-00 已签、2B 待 A/C Go，见 §8.3） | Owner/决策助理/A/C/B | 旧 E-00 superseded；新 E-00 DRAFT 未签；Stage1 PASS；2A-1/2A-2/2A-3 另行授权执行/待 A/C 见证；目标升级窗口未授权；**执行项 E-01..E-16 全部 NOT RUN** |
| 2 | **C1 LF1 目标/基线冻结（离线完成；Stage1 PASS；目标升级窗口未授权/新 E-00 未签）**：产品轨 PR #183（DRAFT/OPEN，**最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002…`；9 个线性普通提交、累计 diff 13 个阶段 1 离线文件（A/C 事实更正：含新增 fail-closed 测试与 workflow 变更）；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）；A/C 2A-1(b) 初评 PASS WO @cd5a2491；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）**，push run `51919508866`/pull_request run `51919512800` 的 governance-node24、node-pkg-lf-refreeze、regression 共 6 job 全绿；Stage1 PASS；受控脚本未执行）；目标 `1.0.0-p1-26-item117-lf1`（源 `ed05033`，zip sha `782963ab…bd2a0`，211,043 B，72 文件，payloadDigest `d5c6dc4b…6bb4a8`，嵌入 manifest `6a0afaae…e2e71`，兄弟 `3f896aa3…8c10`）；基线 `1.0.0-p1-25-b1-lf1`（源 `00dc6248`，zip sha `c1db68ad…91630`，206,373 B，payloadDigest `8c2844f7…63443d`，嵌入 `42c6fca1…fb16`，兄弟 `b97fffeb…073e3b`）；verify 15/15、secret scan 0、72/72 全 LF、单测 46/46、阶段 1 历史 builder/static 测试 19/19；PR #183 WO 收口 Windows fail-closed 测试 23 pass / 0 fail / 0 skipped（含 5 项 ACL + Resident 大小写 + TEMP 根拒绝等新用例）、Linux CI 交叉一致；最终 `REPORT.md` 29,532 B/`598fc6b6…`、`FILELIST.txt` 8,471 B/`2f686c6d…`、证据 `SHA256SUMS` 5,130 B/`07e853c5…`（51/51）、redaction 0 findings（573 B/5062d01e…）（见 §2.3）；受控脚本最终哈希见 §2.3/§2.5.1；A/C 2A-1(b) 复核历史：@cd5a2491 初评 PASS WO；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭）：README/PR body 对齐 baseline-only 硬拒 target/2A-1(b) 完成、-ExerciseBackupAcl 仅 role MaintenanceBaselineOnly 且目录须在 `$env:TEMP` 子目录（路径规范化；拒绝 `$env:TEMP` 根自身含尾随分隔符、`C:\eaagp`/TEMP 外/越界/reparse point/符号链接，非生产模式）、Windows fail-closed 测试 23 pass/0 fail/0 skipped（含 5 项 ACL + Resident 大小写 + TEMP 根拒绝等新用例）、r2 31/31 PASS/51 行封存、角色/版本大小写敏感、通配符拒绝、rollback manifestPayloadDigest 缺失 fail-closed、任务名未限制仅 System（2A-2 仅用 System 且 Resident 任务名大小写不敏感（`-eq`）：`MfgDshNodeAgentResident`/`mfgdshnodeagentresident`/`MFGDSHNODEAGENTRESIDENT` 等大小写变体均在 lookup/动作前失败 `TASK_NAME_NOT_ALLOWED`）、target identity 记录保留；旧目标 `3eea21b2…`/旧基线 `da353ff1…` superseded 保留 | Owner/A/C/B + 产品轨（PR #183） | 冻结记录/最终证据/受控哈希已写入 §2.3/§2.5.1（草案）；**未发布/未部署/未入库；脚本均未执行**；Stage1 PASS 已获；目标升级包部署/W-0..W-5/新 E-00 未授权 |
| 3 | **`context.provider.v1` 三能力（已合入新目标包）**：PR #178 已合并 `ed05033`；目标 `1.0.0-p1-26-item117-lf1` `NODE_CAPABILITIES = ['ontology.artifact.v1','knowledge.reference.v1','context.provider.v1']`；基线旧/新包仅两能力；升级后需核对心跳 `node.capabilities` 回显三能力；若未回显 → 真机 CONTEXT 回显 **BLOCKED/NOT RUN** 并按失败/回滚处理；不得以节点注册/配置声明或直接改生产 DB 绕过 | Owner/A/C/B | 已不是未冻结项；未来窗口升级后心跳三能力回显为必验项；当前 NOT RUN |
| 4 | **测试 Session/Manifest/Lease 与 C-A/MARKET（Owner 2026-12-26 定案默认 NOT RUN）**：默认不创建、不发起 E-01 写探测；E-01 仅 human SSO，需 ACTIVE Grant/Release/ReleaseManifest、岗位投影、资源归属/attestation 等（详见 §2.6）；如必需，须 Owner 另行单独明确授权 + 最小对象/操作者/清理回滚 + MARKET 状态恢复；**E-05..E-08 继续 NOT RUN**；`MARKET_*` 保持关闭、`AUTHZ_PEP_MODE` 不放开 | Owner/A/C/RUN | **E-05..E-08 NOT RUN**；未另行授权不执行、不写生产 DB |
| 5 | **真实引擎 RAGFlow/ContextForge（Owner 2026-12-26 定案：凭据未交付，继续 NOT RUN）**：入口/凭据由环境 owner 通过安全渠道提供（A/C 无凭据），不入库/不进聊天；RAGFlow 端点/SecretRef/dataset/indexBuild/context provider/评估运行可用性未知；ContextForge 当前未实现远端；**E-09 继续 NOT RUN**；不得用 mock/隔离夹具替代；不阻断阶段 1 离线准备/未来节点升级 | 环境 owner + Owner/A/C/RUN | **E-09 NOT RUN（凭据未交付）**；不阻断阶段 1 离线准备/节点升级/回显验证；不得写成已通过 |
| 6 | **M4-B3 对账口径/RUN 交付物**：本窗口只覆盖 node-agent 会话协议 CONTEXT 回显与节点升级；是否还需 DSH 真实激活/PEP 真机证据、Manifest 验签/DSH 装载/TaskRun 回溯的 Joint Gate 对账 | A/C/RUN/Owner | 明确本窗口在 M4-B3 中的边界；不把本窗口当作 M4 退出；不称 M4 PASS/准入 |
| 7 | **只读见证渠道与脱敏模板（A/C 已确认，见 §5.4）**：主渠道 B/ops 按模板即时落盘脱敏证据到 `.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/`（或经 A/C 确认的约定路径）；**当前本地 S0 只读证据未跟踪、不提交 PR #177；未来窗口证据另行授权后创建/发布**；原始未脱敏日志本地留存不发布；实时观察可选，否则步骤间门控；A/C 见证记录由 A/C 只读整理并记入 PR #177 证据或 item 202；不接受渠道见 §5.4 | A/C/Owner/B | 渠道已确认；A/C 已给 Stage1 PASS（Track2 PR #177 @fb94ac6 = PASS；本 2A-1 修订待 A/C 复核）；不执行生产写命令/不提供凭据 |
| 8 | **回滚点/备份方案（方案已定，见 §2.7/§4.2/§4.3）**：升级窗口备份 `node-agent/`、`bundles/`、`config.env`、`resident.env`、信任库文件（受限 ACL；W-2 校验）；回滚目标为 C1 LF 基线 `1.0.0-p1-25-b1-lf1` 与停前配置/信任库；旧包/旧 XML/新包保留；回滚负责人 B/ops；任务 XML 备份与恢复在Owner 2A-2 独立节点维护窗口；非生产预演另批 | Owner/B/A/C | 方案已定；窗口前核对目录/空间；当前 NOT RUN |
| 9 | **S0 修复与重跑 P0（Owner 2A 授权 2A-2 独立节点维护 + 2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；另行执行/待 A/C 见证）**：Owner 2026-12-26 14:28 CST item 208 event e2789 授权 2A-2 独立节点维护窗口包含：S0-4 方案 1 两键/受限信任库/卫生项、S0-1/2 备份 XML 后禁用（不删）遗留 Resident/保留 System 唯一 Enabled（不新增 Logon 触发）、S0-3 仅安装 LF1 基线包 `1.0.0-p1-25-b1-lf1`（两目录 raw 72/72）/清理 2 个非清单测试文件/allowlist/启动 System 恢复心跳与 RIT ready+稳定只读验证；2A-3 在 2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线（更新后判据：基线 raw 72/72、规范任务过滤、配置/信任库 S0-4 判据）；2A-2 严禁安装目标包 `1.0.0-p1-26-item117-lf1`；目标包/W-0..W-5/新 E-00 未授权；当前现网 S0 仍为 raw 32/72、缺失两键/信任库 | Owner/A/C/B | 2A-2/2A-3 另行授权执行/待 A/C 见证；修复与 P0 重跑均 **NOT RUN**；未修复/未重跑前不得进入目标升级窗口 |
| 10 | **窗口内运行态写入告知**：resident 启动会按既有设计签发短期 enrollment token、心跳与 attestation 续期（非业务写入）；A/C/Owner 确认接受并在证据中写明 | Owner/A/C | 避免把既有运行态写入误判为违规；不进行任何人为 SQL 写 |
| 11 | **阶段 1 A/C 复核与后续授权**：A/C 对 S0 报告复核 **PASS WITH OBSERVATIONS（WO）**，两处措辞更正已并入 §2.2（72.0012h supervisor-start 锚点 vs LastRunTime 72.00143h；12-05 72h/267014 先例属 DESKTOP-FM5A8SQ 实验室任务，node.win.1 12-05 离线段 27.18h）；**产品轨 PR #183（最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002…`，9 个线性普通提交/累计 diff 13 个阶段 1 离线文件）A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） = PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）；Stage1 最终 PASS 已获（Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518B/ba07f354…7aaf，item 202）；受控脚本未执行；本 2A-1 文档观察修订 commit 待 A/C 复核；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2（独立节点维护：2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包/W-0..W-5/新 E-00；PR #177/#183 保持 DRAFT/OPEN，不自行合并；当前不执行、不碰生产 | A/C/Owner/决策助理/B | **S0 复核 PASS WO；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WO（残留 1–4 已关闭）；Stage1 最终 PASS 已获（Track1 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518B/ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；Owner 2A 授权 2A-1/2A-2（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；目标升级窗口未授权/新 E-00 未签；所有执行 NOT RUN** |
| 12 | **旧 PR #178 冻结回填（历史，superseded）**：2026-12-25 旧目标包 `ed05033`/`1.0.0-p1-26-item117`/`3eea21b2…` 冻结记录与旧 E-00（event `e2500`）已 superseded；保留 §2.3 旧身份记录作为历史/回滚点，不再作为可执行输入 | A/C/Coordinator/B | 旧记录保留不覆盖；旧 E-00 不可执行；新 C1 LF1 见 §2.3 |
| 13 | **节点维护窗口与独立卫生/观察项**：Owner 2026-12-26 14:28 CST item 208 event e2789 授权 2A-2 独立节点维护窗口包含 S0-4 方案 1（两键/受限信任库/卫生项）+ S0-1/2（备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled/不新增 Logon 触发）+ S0-3（仅安装 LF1 基线包/清理 2 个非清单测试文件/allowlist/启动 System 恢复心跳与 RIT ready+稳定只读验证）；2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；另行执行/待 A/C 见证，当前 NOT RUN；2A-2 严禁安装目标包 `1.0.0-p1-26-item117-lf1`；目标包/W-0..W-5/新 E-00 未授权；`RELEASE_TRUSTED_PUBLIC_KEYS` 迁移另案；`task_run_lease_binding` ACTIVE=23 另案；心跳 stale 监控列后续独立小项、不阻断本次；不与 item 182/升级窗口合并 | Owner/A/C/B | 2A-2/2A-3 另行执行/待 A/C 见证，当前 **NOT RUN**；目标升级窗口未授权/新 E-00 未签；独立项不夹带 |
| 14 | **S0 只读证据与独立附注**：本地 `.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/S0-investigation-20261226/` 原 12 个文件与 `SHA256SUMS.txt` **未修改**；新增独立附注 `S0-REVIEW-ADDENDUM-20261226.md`（5,620 B，sha256 `cc9b0c6c73bf02743c6670c626f8553612fad19ff159192ac29bc55220ab2cbd`；记录 A/C PASS WO 摘要、两处更正、原文件哈希不变、附注独立 sha 与脱敏扫描 0；同目录本地 sidecar `.sha256` 与 `-redaction-scan.txt`；不在原 SHA256SUMS 覆盖范围、不提交 git/PR；原 12 文件/SHA256SUMS 未变） | B/ops/A/C | 本地未跟踪；不提交 PR #177；原证据哈希不变 |
| 15 | **受控脚本交付/ACL/演练与旧包 install-*.cmd 风险**：PR #183 受控文件最终哈希（`b-1-node-upgrade.ps1` 56,707B/`4335bb2d…`、`install-system-task.cmd` 5,599B/`ec786400…`、`install-resident-task.cmd` 1,327B/`cc0b064b…`、`tasks/MfgDshNodeAgentSystem.xml` 1,291B/`e53fd67e…`、`README.md` 23,127B/`1fb05d61…`）见 §2.5.1；交付到节点方式/受限 ACL（`icacls /inheritance:r` 仅 SYSTEM/Administrators/ops SID，含全部文件/子目录/元数据递归收紧）/逐文件哈希校验/先隔离 dry-run 与回滚演练并经 A/C 见证（NOT RUN；节点执行前置；严禁在 node.win.1 或生产配置执行）/后授权窗口/保留备份与回滚；**A/C Track1 残留 1–4 已全部关闭并写入 §2.4.1/§2.5.1**：① `ApprovedIdentities` 加入 `PayloadDigest`/`EmbeddedManifestSize`/`EmbeddedManifestSha256`，`Read-Manifest` 后 `Test-ZipAndManifestIdentity` 校验 `ExtractRoot` MANIFEST 与 approved/ZipPath 内部 MANIFEST 字节一致、payloadDigest 与 zip payload raw 匹配，篡改/脱钩 fail closed（测试 `deploy/test/b1-upgrade-failclosed.test.mjs`）；② pre-backup 清单移入 backup try 并接恢复任务路径；③ 禁用 `MfgDshNodeAgentResident` 前须用 `Export-ScheduledTask` 单独导出 Resident XML 备份并记录证据（时间戳、操作人 B/ops、A/C 见证、路径/sha256/ACL；`install-system-task.cmd` 仅备份 System XML）；节点执行前必须完成隔离 dry-run/回滚演练并由 A/C 见证归档步骤/证据（NOT RUN）；④ `inheritance:r` 备份 ACL 仅 NT AUTHORITY\SYSTEM + BUILTIN\Administrators + 当前 ops SID（FullControl；递归覆盖全部文件/子目录与元数据；其他主体拒绝）、`-AllowCrlf` 需 `-AllowCrlfApproval`、`RESIDENT_CONFIG` 优先级 `-ResidentEnv > Process > Machine > User > 默认`（与 README/REPORT 一致）、`install-system-task.cmd` 用 `WindowsPrincipal.IsInRole(Administrator)` 替代 `net session`、提权判断有兜底（Server 服务禁用环境）；信任库 ACL 按 P0 精确三主体口径（NT AUTHORITY\SYSTEM FullControl + BUILTIN\Administrators FullControl + 明确指定的节点本机 ops/交互账户仅 Read 或 ReadAndExecute（白名单位掩码；Synchronize 允许；其它权限位 FAIL）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user/不可解析））；**旧包内 `node-agent/install-*.cmd` 为遗留风险，禁止运行/重装**（`install-resident-task.cmd` 注册旧 ONLOGON/72h/电池停任务；`install-system-task.cmd` 用 `/SC ONSTART` 无导出 XML 设置）。**Stage1 PASS；受控脚本未执行（目标升级窗口未授权/新 E-00 未签）** | B/ops/A/C | 交付/ACL/演练 **NOT RUN**；本 2A-1 不复制到节点/不执行；2A-1/2A-2/2A-3 另行执行/待 A/C 见证；旧包 install-*.cmd 严禁运行 |
| 16 | **阶段 2A 授权与 2A-1 文档观察修订（2026-12-26）**：Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1（本 PR #177 4 项非阻断文档观察修订）/2A-2 独立节点维护（S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；**未授权**部署目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）或 W-0..W-5 升级窗口；新 E-00 未签；Stage1 最终 PASS 已获（Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/sha256 ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；真实引擎 NOT RUN；item 182 12-27 09:00–12:00 CST 独立不受影响；item 117 未验证/非 M4 PASS/准入 | Owner/A/C/B | 本行是 2026-12-26 时点记录。当前见 #17：新 E-00 已签；2A PASS WO；2B 待 A/C Go |
| 17 | **新 E-00 与阶段 2B（2026-12-27 11:20 CST，item 213 event e2979）**：旧 E-00 正式 superseded。新 E-00 已书面重签，绑定目标包 `1.0.0-p1-26-item117-lf1`（`782963ab…`）与基线包 `1.0.0-p1-25-b1-lf1`（`c1db68ad…`）。2A-2/2A-3 已 A/C 最终见证 PASS WO（10:28:39–10:47:19 CST）。阶段 2B 事件驱动：开窗前预检提交 A/C，**明确 Go 后即刻启动** W-0..W-5；自实际启动起最长 4 小时；FAIL/异常/超时 fail-closed 并回滚 LF1。Go 前 W-0..W-5 NOT RUN。真实引擎 E-05..E-09 NOT RUN。单窗排他锁：2B 封存前严禁在 `10.0.6.185` 执行 item 182 05c 远端构建/重冻结/G1/LAB。PR #177/#183/#173 保持 OPEN/DRAFT 不合并。全文见 [item117-e00-stage2b-owner-authorization-20261227.md](item117-e00-stage2b-owner-authorization-20261227.md) 与 §8.3 | Owner/A/C/B | **已授权、未执行**。2B 待 A/C Go。不称 item 117 已验证/M4 PASS/准入 |

## 7. 明确不声称

1. **不声称 M4 PASS**：M4 仍 **NOT PASS**；M4 退出前 item 182 真实外部 LAB 为硬前置；本文件不构成 M4 退出证据。
2. **不声称准入转正**：准入保持 **CONDITIONALLY ADMITTED**；不称正式/无条件准入。
3. **不声称 item 182 已验证**：item 182 保持 **NOT RUN / 残余**；本窗口独立于 item 182，不触碰其隔离栈、不关闭/不降级 item 182。
4. **不声称生产节点已升级/已恢复、不声称 S0 已修复、不声称真实引擎已验证**：**旧 E-00 已 superseded；新 E-00 已于 2026-12-27 11:20 CST 书面重签，签名不表示已执行**；2A-2/2A-3 已 A/C 最终见证 PASS WO；阶段 2B 的 W-0..W-5 在 A/C Go 前 NOT RUN；真实引擎仍 NOT RUN；窗口执行后也只按实际证据逐项记 PASS/FAIL/NOT RUN。
5. **不声称真实 mTLS/外部 RIT/QMS/ERP 已验证**：外部 RIT 节点/证书与外部 QMS/ERP 属 item 182；本窗口即使执行，也只记录节点本机既有真实 mTLS/RIT 运行事实（如采集），不冒充外部 LAB 验收。
6. **不声称隔离 LAB 等于生产验收**：PR #171 的 15 PASS / 0 FAIL / 7 NOT RUN 与 PR #175 A/C 互核 PASS 仅证明隔离 LAB 的 CONTEXT metadata 行为；其中 node 身份为本地代理指纹头替身、引擎为夹具，真实 mTLS/真实引擎/生产节点均 NOT RUN。
7. **不改变门禁/开关**：`MARKET_*` 保持关闭、`AUTHZ_PEP_MODE` 保持 unset、不写生产 DB、不改 schema/迁移、不重开 window1、不部署/重启治理面容器。
8. **本文为阶段 1 文档（docs-only；Stage1 最终 PASS 已获；本 2A-1 文档观察修订 commit 待 A/C 复核）**：12-26 14:00–18:00 CST 升级窗口已取消（Owner 2026-12-26 10:48 CST）；Owner 2026-12-26 11:21 CST 定案仅离线准备；**旧 E-00 已 superseded；新 E-00 已于 2026-12-27 11:20 CST 书面重签**（见 §8.3；§8.2 草案为历史）；本 PR 不执行任何生产操作、不运行脚本/部署、不连接节点/生产；未执行项一律 **NOT RUN**；PR #177 保持 DRAFT/OPEN，不合并；产品 PR #183 保持 DRAFT/OPEN，不合并；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；当时未授权目标升级包部署/W-0..W-5 且新 E-00 未签（2026-12-26 历史；当前新 E-00 已签、2B 待 A/C Go，见 §8.3）；2A-1/2A-2/2A-3 另行授权执行/待 A/C 见证；不称 M4 PASS/准入/item 182 已验证。
9. **不把 2A 封存记录写成 2B 已执行，也不称节点升级已验证**：2A-2/2A-3 的任务、基线安装、S0-4 与 P0 重跑以封存 `phase2a-20261227/` 的 A/C 最终见证 PASS WO 为准（只读，本文件不重跑、不改）。阶段 2B 的 W-0..W-5 仍 **NOT RUN**。本记录不执行受控脚本。心跳 stale 监控仍为后续独立小项。信任库与任务的现场状态以封存证据为准，不在本文改写。
10. **不声称真实引擎凭据已交付或 E-09 PASS**：Owner 2026-12-26 定案真实引擎凭据未交付，**E-09 与 E-05..E-08 继续 NOT RUN**；不得用 mock/隔离夹具替代。
11. **不覆盖旧身份/旧记录**：旧目标 `1.0.0-p1-26-item117`（`3eea21b2…`）、旧基线 `1.0.0-p1-25-b1`（`da353ff1…`）、旧 E-00 与旧 E-02 记录均标 superseded 保留历史/回滚点，不删除、不覆盖。

## 8. E-00 Owner 执行授权记录（**旧 E-00 superseded；2026-12-26 草案保留为历史；新 E-00 已于 2026-12-27 11:20 CST 书面重签；签名不表示已执行**）

> **当前授权**：Owner 2026-12-27 11:20 CST、决策助理 item 213 event `e2979` 正式批准新 E-00，并授权阶段 2B 按事件驱动、在 A/C 明确 Go 后即刻启动。全文见 [item117-e00-stage2b-owner-authorization-20261227.md](item117-e00-stage2b-owner-authorization-20261227.md) 与 §8.3。§8.1 旧 E-00 与 §8.2 2026-12-26 草案原文保留，不删除。**W-0..W-5 在 A/C Go 前 NOT RUN**。PR #177 仍 OPEN/DRAFT、不合并。不称 item 117 已验证、M4 PASS 或准入。

> **终局收口（不改写本节历史原文）**：阶段 2A/2B 实跑与 Owner 2026-12-27 13:20 CST item 215 event `e3040` 见 [item117-stage2a-stage2b-final-closure-20261227.md](item117-stage2a-stage2b-final-closure-20261227.md)。§8.1–§8.3 保留为授权时点记录。

> **截至 2026-12-26 的历史状态（保留）**：12-26 14:00–18:00 CST 升级窗口已取消（Owner 2026-12-26 10:48 CST）；11:21 CST 定案阶段 1 仅离线准备；Stage1 最终 PASS 已获（Track1 PR #183 @4e3b1402 = PASS WO；Track2 PR #177 @fb94ac6 = PASS；报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/sha256 ba07f354…7aaf，item 202）。当时新 E-00 仍为草案未签；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2，2A-2/2A-3 顺延窗口由 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST（范围仍 e2789）。该段不作为当前授权。

### 8.1 旧 E-00 记录（2026-12-25；**superseded，保留历史，不可执行**）

| 项 | 旧 E-00 历史记录（superseded） |
|---|---|
| 授权来源与时间 | Owner 于 **2026-12-25** 在 Orca **item 190** 书面选择「**书面授权执行（按冻结记录 ed05033 / 1.0.0-p1-26-item117）**」（**event `e2500`**；item 190 记录）；引擎问题答「窗口前交付（环境 owner 安全渠道）」 |
| 窗口 | 12-26 14:00–18:00 CST；窗口 ID `ITEM117-WIN-20261226-1400-1800-CST`；**已于 2026-12-26 10:48 CST 被 Owner 取消，未启动/未执行** |
| 冻结记录确认（旧） | 目标 commit `ed05033a66843f471a412734c3a085280289a6af`；目标版本 `1.0.0-p1-26-item117`；zip SHA256 `3eea21b2ccc0b51d11d4430262645ab7de45240756f0d62143e0b3fd75719523`（212,006 B；`payloadDigest` `5e4f42e8…55f4`；兄弟 manifest `c29b8189…e0d5`）；**已 superseded** |
| 状态 | **SUPERSEDED**（随 12-26 10:48 取消窗口 + 11:21 C1 LF1 重冻结而失效）；保留历史/回滚点；不执行、不引用为当前授权 |

### 8.2 新 E-00 草案（**2026-12-26 历史；已被 §8.3 书面重签取代；原文保留，不可再当作当前授权**）

| 项 | 2026-12-26 草案原文（未签时的记录，保留） |
|---|---|
| 授权来源/状态 | **待 Owner 另行书面重签**（Stage1 PASS 已获；Owner 2A 授权仅 2A-1/2A-2/2A-3，不含目标升级窗口/新 E-00）；当前仅草案，**未签、未获目标升级授权、不得执行目标升级** |
| 窗口 | **2A-2/2A-3 顺延窗口 2026-12-27 13:30–18:00 CST（Owner 2026-12-26 15:16 CST item 210 event e2850 已确认；范围仍为 e2789；2A-1 最终 PASS 前不启动；窗口 ID 由 B/ops 记录）**；12-26 14:00–18:00 CST 窗口已取消；旧窗口 ID 不沿用；目标升级 W-0..W-5 仍待 Owner 另行书面授权/新 E-00 重签 |
| 范围 | item 117 生产 **node.win.1** `node-agent` 升级 + 真实引擎回显验证（如凭据交付/授权）；**不含 §2.6 最小生产测试 Session/Manifest/Lease（默认 NOT RUN）**；不含 RIT 生命周期变更/撤销；不写生产 DB/不改 schema；`MARKET_*` 保持关闭、`AUTHZ_PEP_MODE` 不放开；不碰 item 182 隔离栈；**升级窗口零配置变更/零任务定义变更**（S0-4 配置收敛、S0-1/2 任务修改、S0-3 C1 基线修复在Owner 2A-2 独立节点维护窗口，见 §2.4.1）；不改 ACL；不夹带 `RELEASE_TRUSTED_PUBLIC_KEYS` 迁移/`task_run_lease_binding` 清理 |
| 前置条件（全部满足才可申请/开窗） | ① 阶段 1 A/C 最终 PASS 已获（Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/sha256 ba07f354…7aaf，item 202；本 2A-1 文档观察修订 commit 待 A/C 复核）；② 节点维护窗口按 Owner 2A 授权 2A-2 独立节点维护（S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据） 另行执行/待 A/C 见证（S0-1/2 唯一规范任务、S0-3 C1 基线安装 raw 72/72、S0-4 方案 1 配置收敛/信任库/卫生项按授权范围；当前 NOT RUN）；③ 2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据） 另行执行/待 A/C 见证并 PASS（更新后判据）；④ 新 E-00 获 Owner 书面重签、目标升级窗口/W-0..W-5 获另行授权、窗口时间/范围/交付路径确认；⑤ A/C 见证就绪/证据路径与 ACL 确认；⑥ 真实引擎凭据未交付则 E-09 继续 NOT RUN（不阻断节点升级/回显验证） |
| 冻结记录确认（新） | 目标源 `ed05033a66843f471a412734c3a085280289a6af`；目标 `1.0.0-p1-26-item117-lf1`；zip SHA256 `782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0`（211,043 B；72 文件；`payloadDigest` `sha256:d5c6dc4b9f92e69e92530feba3f1e2530407b50c3ff8fa946474bf73c26bb4a8`；嵌入 manifest `6a0afaae1dc3eb8c6e264cd10c8a0ae9395eeaad9c0d0884ed1ec0a1efd62e71`；兄弟 manifest `3f896aa357893349b7f8f1ca354fa0d06e3a9c3032e1ca9fdb19d69890b18c10`）；基线 `1.0.0-p1-25-b1-lf1`（`c1db68ad…91630`，206,373 B，`payloadDigest` `8c2844f7…63443d`）为升级前已安装/回滚目标；旧身份 `3eea21b2…`/`da353ff1…` superseded；**W-1 按新冻结记录校验**；执行时不得变更目标包/配置/信任库未经 A/C 复核与 Owner 授权 |
| 执行人/回滚负责人 | **B/ops 执行与回滚负责**（§4.4 5-10-15 分钟时限/停止范围/证据保留）；**A/C 只读见证**（E-12/E-14；manager agent 2 + 必要时一名只读复核 worker）；A/C 不执行/不持写权限/不代签 |
| 停止条件/回滚 | 按 §4.4 失败判定即回滚 R-1..R-7（含先清后拷 copy-over、配置/信任库异常恢复、R-7b 先只读回填再写 `ROLLBACK_RESULT`、规范任务与遗留 Disabled 校验）；回滚后验证 healthz/心跳/attestation/能力回旧两能力/PEP/路由/授权不回归；保留备份/旧包/新包/证据；任务 XML 备份与禁用记录保留 |
| 联系渠道 | **B/ops**（Orca item 190/worker）；**A/C 只读见证**经 E-12 证据主路径（未来窗口另行授权后创建/发布；本地 S0 证据未跟踪、不提交 PR #177）与步骤间门控；任何凭据只走安全渠道，不入聊天/仓库/证据；不接受的渠道见 §5.4 |
| 真实引擎 | 凭据未交付 → **E-09 继续 NOT RUN**；若未来窗口前经环境 owner 安全渠道交付且获 Owner 授权，按 §3.3/§5 逐项记 PASS/FAIL/NOT RUN；不得用 mock/夹具替代；不阻断节点升级/回显验证 |
| 明确边界 | 新 E-00 **仅草案未签**；**PR #177 与 PR #183 均 DRAFT/OPEN、不合并**；阶段 1 已完成 A/C 最终 PASS；本 2A-1 仅文档观察修订（零节点/零生产写入）；2A-1/2A-2/2A-3 另行授权执行/待 A/C 见证；目标升级窗口未授权/新 E-00 未签；未执行任何节点/生产操作；**未称 item 117 已验证/M4 PASS/准入/item 182 已验证/S0 已修复** |

### 8.3 新 E-00 书面授权（**2026-12-27 11:20 CST，item 213 event e2979；已签；不表示已执行**）

权威全文：[item117-e00-stage2b-owner-authorization-20261227.md](item117-e00-stage2b-owner-authorization-20261227.md)。下表是同一决定的计划内索引。

| 项 | 新 E-00（已签） |
|---|---|
| 授权来源与时间 | Owner **2026-12-27 11:20 CST**，渠道为决策助理 **item 213 event `e2979`**。旧 E-00（event `e2500`，旧目标 `3eea21b2…` 与旧基线）正式 superseded/作废 |
| 绑定目标包 | `1.0.0-p1-26-item117-lf1`；源 `ed05033a66843f471a412734c3a085280289a6af`；zip `eaagp-node-pkg-1.0.0-p1-26-item117-lf1.zip`；sha256 `782963abe88a4e6a71b6574eb7b1284a8f4ea0c059f41ea83bfbe140c03bd2a0`；**211,043 B**；**72 文件**；payloadDigest `sha256:d5c6dc4b9f92e69e92530feba3f1e2530407b50c3ff8fa946474bf73c26bb4a8`；manifest `3f896aa357893349b7f8f1ca354fa0d06e3a9c3032e1ca9fdb19d69890b18c10`（14,088 B）；嵌入 MANIFEST `6a0afaae1dc3eb8c6e264cd10c8a0ae9395eeaad9c0d0884ed1ec0a1efd62e71`（13,909 B） |
| 绑定基线包（现网已达标；回滚目标） | `1.0.0-p1-25-b1-lf1`；zip sha256 `c1db68ad37a233cc4ae560d346c76ea8f178df4cca9824440dab7ed2ffd91630`；206,373 B；payloadDigest `sha256:8c2844f7d494978bd8542b929a5f1d7e62e123bfbd15adec67fcc38c2c63443d`；manifest `b97fffeb4f6ee1c2ed21871cb36d3f0aba1382b5f5b261aa0c5f36d664073e3b` |
| 依据 | 2A-2/2A-3 封存 `phase2a-20261227/`，A/C 最终见证 PASS WO，窗口 2026-12-27 10:28:39–10:47:19 CST（只读不改）；申请材料 `2a2-2a3-final-completion-2b-application-20261227.md` 6,910 B / sha256 `a7e34cc975d52d16e32b64a472fe658acccb25b3862ba5ce404b3f5e70ee8900` |
| 阶段 2B | 事件驱动，前置就绪即执行，不再干等 12-28。B 把本记录写入 PR #177（普通 commit，过 CI，OPEN/DRAFT）并完成开窗前预检，交 A/C 复核。**A/C 明确 Go 后即刻启动** W-0..W-5，部署目标包并做回显/错误码/健康/稳定性验证；每步证据交 A/C。自实际启动起最长 **4 小时**。任一门控 FAIL、校验异常或超时立即 fail-closed，按受控脚本与备份回滚至 LF1 基线 `c1db68ad…`。Go 之前 W-0..W-5 **NOT RUN**。执行门禁为 PR #177（含本 commit）与 PR #183 `f86fd002e70bfe5744c3bdce28a36a5b35d6875e` |
| 单窗排他锁 | 2B 完成并封存前，严禁在远端 `10.0.6.185` 执行 item 182 的 05c 远端目录构建、重冻结、G1 或 LAB。item 182 仅可纯离线处理 PR #173 WO-1/2/4 文档与 CI |
| 真实引擎 | 凭据本次暂不交付。**E-05..E-09 继续 NOT RUN**，不阻断节点升级 |
| PR / 证据 / 声明 | PR #183、PR #177、PR #173 保持 OPEN/DRAFT，不合并，待 2B 实跑与 A/C 见证闭环后再提请 Owner。封存证据只读。不泄 secret。未获 A/C 最终复核前不称 item 117 已验证、M4 PASS 或准入。阻断、回滚或 2B 最终 A/C 复核须立即报决策助理 |

## 附录：参考文档与源码位置（只读核对）

- 交接与门禁：`docs/ops/handover-20261225.md`、`docs/ops/handover-signoff-20261225.md`、`docs/ops/admission-baseline-20261225.md`、`docs/ops/m4-kickoff-plan-20261225.md`
- item 117：`docs/ops/item117-context-node-metadata-20261225.md`、`docs/ops/item117-m4-b3-evidence-20261225.md`、`docs/ops/item117-m4-b3-crosscheck-20261225.md`、`docs/ops/item117-m4-b3-ac-lab-20261225.md`、`docs/ops/item117-e00-stage2b-owner-authorization-20261227.md`（2026-12-27 新 E-00 / 阶段 2B 授权；W-0..W-5 待 A/C Go）
- item 117 终局收口（2026-12-27；不回写上一行）：`docs/ops/item117-stage2a-stage2b-final-closure-20261227.md`
- item 182（独立，不在本窗口）：`docs/ops/item182-external-lab-plan-20261225.md`
- 关联项：**item 191**（item 182 外部 LAB / MARKET·M4 硬前置，独立于本窗口）；**PR #168**（已合并基线 `bdbc95793c52b16835eb03fcee88417a2fabf09f`；M4 B1/B2 验收矩阵草案 `docs/ops/m4-b1b2-matrix-20261225.md`；A/C 终核 PASS WITH OBSERVATIONS，DRAFT 基线，不称 M4 PASS）；**PR #178**（已合并 `ed05033a66843f471a412734c3a085280289a6af`；item 201 `context.provider.v1` 心跳能力声明，已纳入新目标包）；**PR #183**（产品轨阶段 1：C1 LF 重冻结 + 受控部署脚本；DRAFT/OPEN；https://github.com/damutour0-spec/deepseek-harness/pull/183）
- S0 只读调查（本地未跟踪，不提交 PR #177）：`.tasks/in-progress/ITEM-117-PROD-UPGRADE/evidence/S0-investigation-20261226/`（原报告/方案/原 12 文件/SHA256SUMS 未改；A/C PASS WO 两处措辞更正已并入 §2.2；独立附注 `S0-REVIEW-ADDENDUM-20261226.md` 不在原 SHA256SUMS 覆盖范围）
- 节点包/部署/回滚先例：`docs/ops/b-1-deploy-package.md`、`docs/ops/b-1-node-side-ops-card.md`、`docs/ops/node-task-0010-knowledge-entry-support.md`、`docs/ops/node-task-0011-build-content-digest-v2.md`、`docs/ops/node-task-0008-machine-resident-config.md`、`docs/ops/node-cert-rotation-confirmation-20261212.md`、`docs/ops/node-token-hygiene.md`
- 真实引擎：`docs/ops/p1-13-ragflow-remote-runbook.md`、`docs/ops/p1-4-context-provider-runbook.md`、`docs/ops/p1-5-manifest-knowledge-context-runbook.md`、`docs/contracts/phase2-p1-context-implementation-notes.md`、`docs/adr/0019-context-provider-vs-context-forge.md`
- 源码核对点：`node-agent/session-protocol.mjs`（CONTEXT 白名单/校验/错误码）、`node-agent/session-loader.mjs`（REFERENCE 登记、`materialized=false`）、`node-agent/node-agent.mjs:222`（`NODE_CAPABILITIES`；`ed05033`/`e035c6a` 行号；现 tip `6182282` 行号可能后移）、`node-agent/resident.mjs` + `node-agent/stop-resident.mjs`（监督与停止）、`node-agent/transport.mjs`（mTLS 配置）、`node-agent/rit.mjs`（RIT 配置/状态）、`governance/src/delivery/capabilities.ts`（capability gate）、`governance/src/delivery/session-manifest.ts`（CONTEXT metadata 校验）、`governance/src/delivery/session-api.ts`（E-01 human-only/资源门禁）、`governance/src/delivery/session-store.ts`（会话创建）、`governance/src/context/context-ragflow-provider.ts`、`governance/src/context/context-forge-adapter.ts`、`governance/src/context/context-reference-closure.ts`、`governance/src/delivery/knowledge-context-entry.ts`
- 打包/校验/部署脚本（PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`；9 个线性普通提交/累计 diff 13 个阶段 1 离线文件；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）；A/C 2A-1(b) 初评 PASS WO @cd5a2491；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；Stage1 PASS；受控脚本未执行）：`deploy/pkg/build-node-pkg.mjs`、`deploy/pkg/verify-node-pkg.mjs`、`deploy/pkg/lib/eol.mjs`、`deploy/test/node-pkg-builder.test.mjs`、`deploy/test/node-scripts.test.mjs`、`deploy/test/b1-upgrade-failclosed.test.mjs`、`deploy/node/b-1-node-upgrade.ps1`、`deploy/node/install-resident-task.cmd`、`deploy/node/install-system-task.cmd`、`deploy/node/tasks/MfgDshNodeAgentSystem.xml`、`deploy/node/README.md`、`.gitattributes`、`.github/workflows/regression.yml`；受控文件最终哈希/交付/ACL/演练见 §2.3/§2.5.1；旧包 `node-agent/install-*.cmd` 禁运行
