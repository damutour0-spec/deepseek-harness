# B-1 部署包：节点会话发现专用路由 + 节点 policy + 节点切换

- 变更编号：**`B-1-DEPLOY-20261208-01`**
- 文档状态：**`PREPARED v2 / NOT RUN`（只准备，不执行）**
- 日期：2026-12-08（初版）/ **2026-12-09（v2 修订）**（Asia/Shanghai）
- 代码基线：`9cdcdf0`（B-1 修复）+ **F1–F3（`c96a532`）**，均已合入 `origin/integration/eaagp-20261207`（**候选 `R` = `0235596`**，窗口前冻结）
- **v2 修订摘要（2026-12-09）**：① **F-13 采用 Human 裁定 A**——把既有 `policy#13`（`knowledge.retrieve` / `tenant-a` / allow）登记为**已知基线**，检查限定在 **`market-session:*` / `mkt.session.read`** 语义域，并**前移到 P0 之前（S0）**；② **V9 期望改为双分支**——无 `resourceId` = **400 `SES_RESOURCE_REQUIRED`**，有 `resourceId` = **403 `NODE_IDENTITY_REQUIRED`**；③ **G1 严格 14:00 后启动**并记录实际时间，提前即 **STOP（S0）**；④ **F-8 净源说明修正**——`.bak-*` 是 **git 跟踪的发布源**，不是待删除残留；⑤ 新增**节点侧 Ops 执行段（N1–N7）**，明确**不得在治理面主机使用 node 私钥**。上一窗口（2026-12-09）**ABORTED @ S4 / R3 已回滚**，见 [执行证据](b-1-deployment-evidence-20261209.md)。
- 关联：[B-1 问题登记](b-1-get-sessions-pdp-issue.md)、[B-1 修复实现](b-1-fix-implementation.md)、[C1 AC7 负向矩阵](c1-ac7-negative-matrix.md)、[C1 Enforce 变更单](c1-enforce-change-record-20261208.md)、[B-1 部署前 SEC+QA 独立复核（CONDITIONAL）](sec-qa-b-1-deploy-review.md)、[2026-12-09 执行证据（ABORTED @ S4）](b-1-deployment-evidence-20261209.md)、[节点侧 Ops 一页卡](b-1-node-side-ops-card.md)、[mTLS 私钥保管复核](mtls-private-key-custody-review.md)
- 交付物：本文件 + [`deploy/b-1-apply-policy.sql`](../../deploy/b-1-apply-policy.sql) + [`deploy/b-1-policy-selftest.mjs`](../../deploy/b-1-policy-selftest.mjs)（复跑脚本）+ [`policy SQL 自测证据`](evidence/b-1-policy-sql-20261208/README.md) + [`节点侧 Ops 一页卡`](b-1-node-side-ops-card.md)

> **2026-12-26 item 117 阶段 1 同步注记（docs-only；不改变本文件 2026-12-08/09 B-1 历史记录）**：本文件为 B-1 窗口历史部署包；旧节点包 `1.0.0-p1-25-b1`（`da353ff1…67ccb`，207,318 B）已 **superseded**。item 117 阶段 1 改用 **C1 LF 重冻结**身份：基线 `1.0.0-p1-25-b1-lf1`（`c1db68ad…91630`，206,373 B）与目标 `1.0.0-p1-26-item117-lf1`（`782963ab…bd2a0`，211,043 B）；构建器/校验器/受控部署脚本/CI 见产品 PR #183（DRAFT/OPEN，未执行），冻结记录见 PR #177 §2.3。**唯一规范任务 `MfgDshNodeAgentSystem`（SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许）；遗留 `MfgDshNodeAgentResident` 由 Owner 2A-2 独立节点维护窗口备份 XML 后禁用（不删除）；不新增 Logon 触发**。PR #183 `deploy/node/install-resident-task.cmd`（遗留 tombstone 拒绝注册/运行）与 `deploy/node/install-system-task.cmd`（按导出 XML 注册、需显式 `/INSTALL`，RECONSTRUCTED/PENDING A/C REVIEW）均**未执行**；`deploy/node/b-1-node-upgrade.ps1`（DRAFT 未执行）要求复制 `node-agent` + `bundles` 两目录、保留 config/resident/信任库、启动前 72/72 raw 校验、清理 2 个非 MANIFEST 测试文件/allowlist 外文件、备份/回滚。Owner 2026-12-26 定案：阶段 1 已完成 A/C 最终 PASS；Stage1 最终 PASS（2026-12-26；Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；A/C 2A-1(a) Grok QA 2 项（Stage1 R2 归属恢复 @4e3b1402（4 提交）/@fb94ac6；单测 46/46 区分证据 SHA256SUMS 51 行，历史 48 行→当前 51 行演进已标注）与观察项（Owner 15:16 CST item 210 e2850 2A-2/2A-3 顺延 2026-12-27 13:30–18:00 CST，范围 e2789 不变，2A-1 最终 PASS 前不启动）已在本 PR #177 commit 修复；PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS（整体最终 PASS/准入/已验证/合并仍不得声称）；A/C 2A-1(b) DSH 复核历史：@cd5a2491 初评 PASS WO、@1bb8baea WO 收口复评需补/修复中；PR #183 WO 关闭修复最终 head f86fd002（B 同步；9 提交/13 文件；CI 6 checks 全绿/CLEAN；r2 31/31、51 行封存；Windows fail-closed 23 pass/0 fail/0 skipped）；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；2A-1 整体最终 PASS/准入/已验证/合并仍不得声称（2A-1(a) PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS）；witness PENDING/受控脚本历史 PENDING A/C REVIEW 事实保留；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）部署/W-0..W-5 升级窗口；新 E-00 未签；2A-1/2A-2/2A-3 另行执行/待 A/C 见证；真实引擎 NOT RUN；item 182 12-27 09:00–12:00 CST 独立不受影响；S0-4 配置收敛（`_FILE` 优先 + 受限 `session-trusted-public-keys.json` + 卫生项）在Owner 2A-2 独立节点维护窗口，**升级窗口维持零配置变更**；真实引擎凭据未交付继续 NOT RUN。
>
> **2026-12-26 最终值补充（WO 关闭修复；B 同步）**：PR #183 最终 head（WO 关闭修复；A/C 2A-1(b) 最终复核 PASS；WO 全部关闭） `f86fd002e70bfe5744c3bdce28a36a5b35d6875e`（push run `51919508866`/pull_request run `51919512800` 的 governance-node24/node-pkg-lf-refreeze/regression 全绿；A/C Track1 Stage1 R2 最终复评 @4e3b1402（4 个线性普通提交） PASS WITH OBSERVATIONS（无阻断；残留 1–4 已关闭）；A/C 2A-1(b) 初评 PASS WO @cd5a2491；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；13 文件/9 线性提交；Stage1 最终 PASS（2026-12-26；Track1 PR #183 @4e3b1402（4 个线性普通提交）= PASS WO；Track2 PR #177 @fb94ac6 = PASS；A/C 报告 AC-STAGE1-MERGE-REVIEW-20261226-R2.md 12,518 B/ba07f354…7aaf，item 202）；本 2A-1 文档观察修订 commit 待 A/C 复核；A/C 2A-1(a) Grok QA 2 项（Stage1 R2 归属恢复 @4e3b1402（4 提交）/@fb94ac6；单测 46/46 区分证据 SHA256SUMS 51 行，历史 48 行→当前 51 行演进已标注）与观察项（Owner 15:16 CST item 210 e2850 2A-2/2A-3 顺延 2026-12-27 13:30–18:00 CST，范围 e2789 不变，2A-1 最终 PASS 前不启动）已在本 PR #177 commit 修复；PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS（整体最终 PASS/准入/已验证/合并仍不得声称）；A/C 2A-1(b) DSH 复核历史：@cd5a2491 初评 PASS WO、@1bb8baea WO 收口复评需补/修复中；PR #183 WO 关闭修复最终 head f86fd002（B 同步；9 提交/13 文件；CI 6 checks 全绿/CLEAN；r2 31/31、51 行封存；Windows fail-closed 23 pass/0 fail/0 skipped）；@f86fd002 最终复核 PASS（WO 全部关闭；A/C 报告 item117-phase2a-1b-r2-final-dsh-ac-review.md；A/C 只读见证记录于 item 202/报告；operator-witness.json PENDING 原封存不改）；2A-1 整体最终 PASS/准入/已验证/合并仍不得声称（2A-1(a) PR #177 新 head 待 A/C Grok QA + A/C 门控；A/C 两轨均 PASS 后才给 2A-1 整体最终 PASS）；witness PENDING/受控脚本历史 PENDING A/C REVIEW 事实保留；Owner 2026-12-26 14:28 CST item 208 event e2789 仅授权 2A-1/2A-2 独立节点维护（2A-2/2A-3 顺延窗口由 Owner 2026-12-26 15:16 CST item 210 event e2850 确认为 2026-12-27 13:30–18:00 CST；范围仍 e2789；2A-1 最终 PASS 前不启动）（2A-2 含 S0-4 方案1/两键/信任库/卫生项、S0-1/2 备份 XML 后禁用不删 Resident/保留 System 唯一 Enabled、S0-3 仅装 LF1 基线包/启动 System 恢复心跳与 RIT ready+稳定只读验证）/2A-3（2A-2 A/C 见证 PASS 且稳定后重跑完整 P0 只读基线/新判据）；未授权目标升级包 1.0.0-p1-26-item117-lf1（782963ab…）部署/W-0..W-5 升级窗口；新 E-00 未签；2A-1/2A-2/2A-3 另行执行/待 A/C 见证；受控脚本未执行）；PR #183 最终 r2 drill `REPORT.md` 29,532 B/`598fc6b6…`、`SHA256SUMS` 5,130 B/`07e853c5…`（51/51 校验 0 bad/0 missing/0 extra；历史上一版 48 行→当前 51 行演进；受影响单测 46/46 与证据行数分离）、redaction 573 B/`5062d01e…` 0 findings、operator-witness 1,186 B/`26a8a26e…`（operator-witness.json PENDING 原封存不改；A/C 只读见证记录于 item 202/报告）、results 29,332 B/`720b7001…`（31/31 PASS）；受控脚本最终哈希/交付/ACL/隔离演练/2A-2 命令序列见 PR #177 §2.3/§2.4.2/§2.5.1；A/C 2A-1(b) 复核历史：@cd5a2491 初评 PASS WO；@1bb8baea WO 收口复评需补/修复中；@f86fd002 最终复核 PASS（WO 全部关闭）：README/PR body 对齐 baseline-only 硬拒 target/2A-1(b) 完成、-ExerciseBackupAcl 仅 role MaintenanceBaselineOnly 且目录须在 `$env:TEMP` 子目录（路径规范化；拒绝 `$env:TEMP` 根自身含尾随分隔符、`C:\eaagp`/TEMP 外/越界/reparse point/符号链接，非生产模式）、Windows fail-closed 测试 23 pass/0 fail/0 skipped（含 5 项 ACL + Resident 大小写 + TEMP 根拒绝等新用例）、r2 31/31 PASS/51 行封存、角色/版本大小写敏感、通配符拒绝、rollback manifestPayloadDigest 缺失 fail-closed、任务名未限制仅 System（2A-2 仅用 System 且 Resident 任务名大小写不敏感（`-eq`）：`MfgDshNodeAgentResident`/`mfgdshnodeagentresident`/`MFGDSHNODEAGENTRESIDENT` 等大小写变体均在 lookup/动作前失败 `TASK_NAME_NOT_ALLOWED`）、target identity 记录保留。**旧包内 `node-agent/install-*.cmd` 为遗留风险，禁止运行/重装**。

> **一句话：本包把 B-1 变成一次可回滚的“治理面加路由 → 单行 policy → 节点切发现路由”的变更；执行顺序、停止点、回滚与 24h 验证矩阵已固定，但本次只准备，未执行任何 SQL、未改 env/compose、未重启、未部署、未在治理面或节点制造请求。**
>
> **本文件不是执行授权。** 实际执行需 Human 对具体窗口单独放行，并由执行人 + 见证人按 §12 签署后开窗。

---

## 0. 执行前置状态（本包完成时）

| 项 | 状态 | 说明 |
|---|---|---|
| B-1 代码（`9cdcdf0`） | **已提交（LAB）** | 新路由、handler 级 `mkt.session.read`、node 主体 policy 匹配、节点侧 `SESSION_PENDING_ROUTE` 均已在代码中 |
| F1–F3 修复 | **已合入 integration（`c96a532`）** | 来自 [C1 AC7 负向矩阵](c1-ac7-negative-matrix.md) §4 的 F1/F2/F3；已修复并 LAB 回归 **14/14 PASS / 0 KNOWN_GAP**（`c1-ac7-negative-matrix.md` §8）；`origin/integration/eaagp-20261207` tip `0235596` 已同时包含 `9cdcdf0` + `c96a532`（候选 `R`，窗口前冻结） |
| 治理面镜像 | **NOT BUILT** | 生产当前镜像 `sha256:055be0b3…4ac46`；本包未构建、未 push、未部署 |
| policy 行 | **NOT APPLIED** | 未写 DB；SQL 仅在本地 embedded PostgreSQL 做过 13/13 自测（§6.4） |
| **policy 基线（F-13 A）** | **`policy#13` 已登记为已知基线** | 生产 `policy` 表恰 **1 行**：`id=13 / node.win.1 / knowledge:knowledge.mfg-quality@1.0.0 / knowledge.retrieve / tenant-a / allow`（2026-12-09 `pre/policy-before.tsv` 实测）；B-1 目标行 **0**；该行自 P1-C1 起既有，**不修改、不删除、不纳入本窗口的“其他 allow”门禁** |
| 节点包 p1-25 | **BUILT / PUBLISHED（C-8；旧身份已 superseded）** | 已构建 `1.0.0-p1-25-b1`（sha256 `da353ff1…67ccb`，207,318 B）并发布到 `/tools/`（HTTP 200）；**未升级节点**（生产仍 `1.0.0-p1-24`）；证据 [`evidence/b-1-node-pkg-20261208/`](evidence/b-1-node-pkg-20261208/README.md)。**2026-12-26 起旧身份 superseded；item 117 阶段 1 新 C1 LF 身份见顶部同步注记与 PR #177 §2.3** |
| 节点切换 | **NOT RUN** | 未改 `C:\eaagp\node-agent\config.env`、未重启 resident |
| `AUTHZ_PEP_MODE` | **未设（shadow）** | 本包**不设置、不修改**；新路由仍以 handler 级 PDP 执行授权 |
| `RUNTIME_IDENTITY_MODE` | **`enforce`（C1，既有）** | 本包**不动**；F1–F3 合入后需回归 C1 运行态（§9 V14） |
| 生产连接/请求 | **仅 C-8 静态发布/GET** | 2026-12-08 经既有 SSH 通道上传 3 个静态文件到 `/opt/eaagp/console/dist/tools/` 并做 HTTPS GET 复核（见 [证据](evidence/b-1-node-pkg-20261208/README.md) §6）；**未改治理面/DB/env/compose、未部署节点、未在节点发请求**；其余生产事实来自仓库代码与既有 C1 证据 |
| **C-9 企业 CA 只读连通** | **PASS（2026-12-08）** | Ops 在 **`node.win.1`** 实测 `https://eaagp.lcetron.com:4433/healthz` = **HTTP 200 / TLSv1.3 / `TLS_AES_128_GCM_SHA256` / CN `*.lcetron.com` / `CLIENT_CERT_SENT=true` / `CLIENT_CERT_AUTHORIZED=true` / 90 ms / ERROR none / RESULT PASS**；输出归档 [`evidence/b-1-c9-enterprise-probe-20261208/enterprise-probe-PASS.txt`](evidence/b-1-c9-enterprise-probe-20261208/enterprise-probe-PASS.txt)（精确时分/`PROBE_BODY` 待补） |
| **C-6 见证 / QA / SEC** | **CLOSED（Human-attested relay）+ E-6** | Human（li）2026-12-08 14:40 转达黄国庆（`00001509`）确认 W-0…W-9 → **C-6 CLOSED（Human-attested，非亲笔，原件待补）**；C-5 见证确认同记 CLOSED（Human-attested）；具名 QA/SEC 按 **E-6** 本窗口豁免、**准入前必须补**（不得写成“已签署”）；详见签署单 §7/§8，**本包不代签** |

---

## 1. 范围、边界与不做什么

### 1.1 本包覆盖

1. 将治理面源码固定为 **`R` = 含 `9cdcdf0` + F1–F3 的 release commit**，并给出可复核的镜像构建计划。
2. 为 `node.win.1` 登记唯一一条最小 policy：`market-session:*` / `mkt.session.read` / `data_scope=NULL` / `allow`。
3. 把 `node.win.1` 的会话发现从 legacy `/api/v1/market/sessions` 切到 `GET /api/v1/nodes/node.win.1/sessions`。
4. 固定验证矩阵、24h 观测指标、停止点、回滚顺序、见证人确认项与证据清单。

### 1.2 硬边界（本包明确不做）

| # | 不做 | 原因 |
|---|---|---|
| 1 | **不设置/不修改 `AUTHZ_PEP_MODE`** | 本窗口只修 B-1 的路由/handler 授权；全局 PEP enforce 是独立变更，仍需单独授权 |
| 2 | 不改 `.env.prod`、compose、`RUNTIME_IDENTITY_MODE`、`AUTH_DISABLED`、`MARKET_*`、`RIT*` | 控制变量；B-1 无 env 依赖 |
| 3 | 不执行 DB migration、不改 schema、不删历史审计 | B-1 无迁移；48,325 条历史 DENY 是证据，保留 |
| 4 | 不使用 `market:*`、`*`、`market-session` 等放宽写法 | 会同时放宽 legacy 集合读语义；SQL 前置/后置检查会拒绝 |
| 5 | 不在生产“制造请求复现”B-1 | 只做窗口内的受控探针（§9），每个探针都记录 requestId |
| 6 | 不把本地镜像 `docker save`/`scp` 到生产替代主机构建 | 沿用 AP-1 口径：生产在主机上从同一源构建，digest 允许不同 |
| 7 | 不因本窗口顺带修 legacy human 路由 / 不改 human `/market/sessions` 语义 | 保持兼容；human 访问 legacy `/api/v1/market/sessions` 仍是既有 **403 `NODE_IDENTITY_REQUIRED`**（该分支早于 B-1，本窗口不改、也不“修成 200”）；legacy **节点**路径在 shadow 下仍 200，enforce 前由本窗口完成节点切换 |

---

## 2. 版本固定与构建计划

### 2.1 源码组成

发布源只允许是以下三部分的并集，**不接受工作区、未提交文件、未列出的分支**：

| 组成 | 内容 | 状态 |
|---|---|---|
| B-1 | `9cdcdf0`：`mkt.session.node.list` 路由、`requireNodeSessionRead`、pdp node 主体、node-agent `pendingRoute` | **已提交（已合入 integration）** |
| F1–F3 | `c96a532`：mTLS + RIT 的 tenant 交叉校验（N14 → 403 `RUNTIME_IDENTITY_TENANT_MISMATCH`）、全部 enforce DENY 审计 `shadowFolded=false`、session 失败审计 `reason_code/details` 对齐 | **已提交（`c96a532`，已合入 integration）**；LAB 14/14 PASS |

F1–F3 的代码落点（以实际合入为准）：
`governance/src/runtime-identity/pep.ts`（唯一生产代码文件）+ `governance/test/c1-ac7-negative-matrix.test.mjs`；**无 DB migration、无 node-agent 改动、无路由语义变更**。修复与回归明细见 `c1-ac7-negative-matrix.md` §8、[`evidence/c1-ac7-negative-fix-20261208/`](evidence/c1-ac7-negative-fix-20261208/README.md)。

### 2.2 发布门禁 G0（全部满足才允许构建）

| # | 门禁 | 判据 | 证据 |
|---|---|---|---|
| G0-1 | `9cdcdf0` 是 `R` 的祖先 | `git merge-base --is-ancestor 9cdcdf0 <R>` = 0（候选 `0235596` 已满足） | 命令输出 |
| G0-2 | F1–F3 已进入 `R` 且 SHA 已登记 | `c96a532` 是 `R` 的祖先（候选 `0235596` 已满足；冻结时重新确认） | `git log` / `git merge-base` |
| G0-3 | AC7 负向矩阵 **14/14 PASS** | N14 = 403；`shadowFolded=false` 覆盖 12/12 DENY 行；N12 审计 `reason_code=RUNTIME_SESSION_NOT_FOUND` — **LAB 已在 `c96a532` 取得（0 KNOWN_GAP）**；若 `R` 的代码与 `c96a532` 不同，必须在 `R` 上复跑 | `matrix.json` + `test-run.txt` |
| G0-4 | B-1 用例复跑 9/9 | `governance/test/b-1-node-session-discovery.test.mjs` | 本次准备已复跑 9/9 PASS（`c96a532`，F1–F3 合入后，见 [证据](evidence/b-1-policy-sql-20261208/README.md) §4） |
| G0-5 | 目标回归全绿 | route registry / route PEP / session authz / deliv session / lease / node-agent 全量；`tsc --noEmit` exit 0 | 测试日志 |
| G0-6 | 干净源归档 | `git archive R governance` 的 sha256 + `governance/` tree 已记录；工作区未跟踪文件未入包 | §2.3 |
| G0-7 | SEC/QA 对 F1–F3 与 B-1 的书面结论 | F1 tenant 交叉校验、F2 审计字段、F3 reason_code；B-1 路由/主体边界 | 独立复核记录 |

> **任一不满足 → STOP（S1），不得“先构建再说”。** F1–F3 未进入 `R` 时，生产镜像会缺少 C1 AC7 的三项修复；本包不把“B-1 已修”当作“AC7 已全绿”。

### 2.3 冻结源指纹（以 `R = 0235596` 为准；若窗口前远端 tip 前进，重新冻结并重算）

| 项 | 值 |
|---|---|
| release commit `R` | **`023559646a5d08848d5ffab9f74d8485a2ffe953`**（`origin/integration/eaagp-20261207` tip，2026-12-08 准备时；窗口前重新核对远端 tip，若已前进则重新冻结并重算本表） |
| `9cdcdf0` 完整 SHA | `9cdcdf0d51fb474bb4a719292f0769ac5b425bd1` |
| F1 / F2 / F3 commit | `c96a532`（F1–F3 同一提交；文档提交 `b55226c`） |
| F1–F3 修复后回归证据 | `docs/ops/evidence/c1-ac7-negative-fix-20261208/`（14/14 PASS、`shadowFolded` 12/12） |
| `governance/` tree（`git rev-parse R:governance`） | `6a875d6d164d2b19b5eb442314f9906767423181` |
| `git archive --format=tar -o governance-R.tar R governance` | sha256 `bfeea409010d3228a789127108062e1fe9e7ba1f91cce3f6caa48f7b97b62f04`，**10,280,960 B**（Git 2.55.0.windows.3；同源复算两次一致） |
| `node-agent/` tree（`git rev-parse R:node-agent`） | `45e623147495147d281ae7129ab191825ae80260` |
| 节点包 zip | `eaagp-node-pkg-1.0.0-p1-25-b1.zip`，sha256 **`da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb`**，**207,318 B**（C-8 已构建/校验/发布；证据 [`evidence/b-1-node-pkg-20261208/`](evidence/b-1-node-pkg-20261208/README.md)） |

> **发布源只认上述 `R` 的 `git archive`**；本准备会话所在的 docs 分支不是发布源（即使它包含同一 `c96a532`）。构建前用 `git merge-base --is-ancestor 9cdcdf0 R` 与 `c96a532 R` 双重确认。

### 2.4 治理面镜像构建（固定步骤）

> 构建上下文必须是 `git archive` 净源；**不得**直接以工作区 `governance/` 构建（AP-1 曾混入未跟踪文件）。生产 compose 使用 `build: ../governance`，因此必须在生产主机上从同一归档重建；本地/生产 digest 不同属预期。

```bash
# 0) 在构建机/服务器上，先记录旧镜像（回滚锚点）
OLD_IMAGE_ID=$(docker inspect -f '{{.Image}}' deploy-governance-1)
echo "$OLD_IMAGE_ID" | tee /opt/eaagp/evidence/b-1-<window>/pre/old-image.txt
docker tag "$OLD_IMAGE_ID" deploy-governance:rollback-b1   # 固定引用，避免被 prune

# 1) 净源归档（在仓库主机，R 已冻结）
git archive --format=tar -o governance-R.tar <R> governance
sha256sum governance-R.tar | tee /opt/eaagp/evidence/b-1-<window>/pre/archive.sha256
scp governance-R.tar <user>@10.0.6.185:/tmp/

# 2) 服务器：备份现有源码目录，解包净源到独立目录
cd /opt/eaagp
mkdir -p "backups/b-1-<window>"
cp -a governance "backups/b-1-<window>/governance-src"
mkdir -p /tmp/gov-b1 && tar -xf /tmp/governance-R.tar -C /tmp/gov-b1
sha256sum /tmp/governance-R.tar
test -s /tmp/gov-b1/governance/Dockerfile

# 3) 用净源覆盖部署源码目录（F-8：必须 --delete）
#    R 的 governance/ 下有 88 个 *.bak-* 文件是 git 跟踪的发布源内容
#    （git ls-tree -r 0235596 governance 可见），会随 archive 进入 /tmp/gov-b1/governance；
#    rsync --delete 会保留它们，正确结果是“部署目录 = archive 逐字节一致”，不是“把 .bak 删掉”。
#    --delete 只删除部署目录中不在 archive 里的历史未跟踪残留；
#    .env.prod / compose 在 /opt/eaagp/deploy，不在 governance/ 下，--delete 不会碰它们。
rsync -a --delete /tmp/gov-b1/governance/ /opt/eaagp/governance/

# 3b) 净源校验：部署目录必须与归档逐字节一致（空 diff 才继续）
diff -r /tmp/gov-b1/governance /opt/eaagp/governance \
  > /opt/eaagp/evidence/b-1-<window>/pre/governance-diff.txt 2>&1 && echo GOV_SOURCE_CLEAN

# 4) 构建 + 记录镜像 ID（不 push；无 registry）
cd /opt/eaagp/deploy
docker compose --env-file .env.prod -f docker-compose.prod.yml build governance 2>&1 | tee /opt/eaagp/evidence/b-1-<window>/runtime/build.txt
docker image inspect deploy-governance --format '{{.Id}}' | tee /opt/eaagp/evidence/b-1-<window>/runtime/new-image.txt
docker tag deploy-governance:latest eaagp-governance:b1-$(echo <R> | cut -c1-7)
```

**构建产物硬校验**（镜像内 `dist`，全部必须通过）：

```bash
docker run --rm --entrypoint sh eaagp-governance:b1-<short> -c '
  set -e
  test -f /app/dist/delivery/session-api.js
  grep -c "mkt.session.node.list" /app/dist/route-security.js
  grep -c "market.node-session-list" /app/dist/route-security.js
  grep -c "nodes/:nodeId/sessions" /app/dist/delivery/session-api.js
  grep -c "requireNodeSessionRead" /app/dist/delivery/session-api.js
  echo B1_DIST_MARKERS_OK
' | tee /opt/eaagp/evidence/b-1-<window>/runtime/dist-markers.txt
```

- 期望：每条 grep ≥ 1，末行 `B1_DIST_MARKERS_OK`；任一失败 → STOP（S2）。
- **F-8（构建净源，必须执行；2026-12-09 v2 修正）**：`governance/` 下的 `.bak-*`（`Dockerfile.bak-*`、`README.md.bak-*`、`package.json.bak-*`、`src/*.ts.bak-*` 等）**不是部署目录残留，而是 git 跟踪的发布源内容**：`git ls-tree -r 0235596 governance` 可列出 **88 个** `*.bak-*`，`git archive R governance` 会把它们一并带入净源（2026-12-09 证据 D-6 曾记 11 个，本次以全量 `git ls-tree` 复核为 88 个）。因此：
  - **净源 = `git archive` 的逐字节内容**，其中包含 `.bak-*` 是正确的；不能用“目录里没有 `.bak`”来判定净源。
  - `.bak-*` 不参与 `tsc`：文件名以 `.bak-*` 结尾，不匹配 `src/**/*.ts` 的编译入口；`COPY src ./src` 会把它们带入镜像上下文，但不改变编译结果。
  - 步骤 3 仍必须用 **`rsync -a --delete`**（只作用于 `governance/`；`.env.prod`/compose 在 `deploy/`，不受影响；源码已备份 `pre/governance-src`）：其作用是删除部署目录中**不在 archive 里的未跟踪残留**（例如旧的 `dist/`、上次构建产物），使 `diff -r` 能为空。
  - 以步骤 3b 的 `diff -r` 空差异作为继续构建的硬条件；`diff` 非空或缺少 `GOV_SOURCE_CLEAN` → **STOP（S2）**。不得为了让 `diff` 为空而手工删除 archive 内的 `.bak-*`。
- **可追溯性缺口（记录，不阻断）**：镜像无 `org.opencontainers.image.revision` label；以“归档 sha256 + `governance/` tree + 构建日志 + dist 标记”补偿。本窗口不改 Dockerfile。
- 生产镜像 digest 由主机构建产生；**不要**用本地构建的 digest 冒充生产镜像。

### 2.5 节点包构建（p1-25-b1）

```powershell
# 仓库根目录，release commit R 的干净工作区
$node = 'C:\Program Files\nodejs\node.exe'
& $node deploy/pkg/build-node-pkg.mjs --version 1.0.0-p1-25-b1 --out-dir deploy/dist
(Get-FileHash deploy/dist/eaagp-node-pkg-1.0.0-p1-25-b1.zip -Algorithm SHA256).Hash.ToLower()
& $node deploy/pkg/verify-node-pkg.mjs `
  (Join-Path $PWD 'deploy/dist/eaagp-node-pkg-1.0.0-p1-25-b1.zip')
```

| 项 | 要求 |
|---|---|
| 版本 | **`1.0.0-p1-25-b1`**（历史身份，已 **superseded**；显式 `--version`；`node-agent/package.json` 仍是 `1.0.0-p1-24`，MANIFEST 的 `components.nodeAgent.version` 显示 p1-24，属已知标注差异，不是缺陷；item 117 C1 LF1 新身份见顶部同步注记/PR #177 §2.3） |
| 内容 | 必须含 B-1 的 `node-agent/session-client.mjs`（`nodeSessions` / `pendingRoute`）与 `node-agent/node-agent.mjs` |
| 校验 | `verify-node-pkg.mjs` 全项 PASS；`MANIFEST.json` 的 payloadDigest、文件 sha256 一致；secret scan 0 |
| 发布 | 复制到服务器 `/opt/eaagp/console/dist/tools/`（Caddy `/srv/console`），URL `https://eaagp.lcetron.com:4433/tools/eaagp-node-pkg-1.0.0-p1-25-b1.zip` |
| 留证 | zip sha256、manifest、发布后 `curl -I` 的 200/Content-Length |

> **C-8 执行记录（2026-12-08）**：已从 `HEAD=00dc624` 干净检出构建（`node-agent`/`bundles` 树与 `R=0235596` 一致），zip sha256 `da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb`、207,318 B、72 文件、payloadDigest `sha256:8e97ac33…1d385`、secret scan 0；`verify-node-pkg` **15/15 PASS**，确定性重建同 sha；node-agent 全量 **298/298 PASS**。已发布 `/opt/eaagp/console/dist/tools/`（zip + manifest + sha256，644），URL 实测 **200 / `application/zip` / 207,318 B**，下载体与已安装文件逐字节一致。**未部署节点**；C-8 的 `RESIDENT_CONFIG` 实际路径取证 **NOT RUN**（需在 `node.win.1` 执行）。证据：[`evidence/b-1-node-pkg-20261208/README.md`](evidence/b-1-node-pkg-20261208/README.md)。
>
> **2026-12-26 同步**：上述 C-8 记录为历史身份（已 superseded）；C1 LF1 重冻结后旧 `1.0.0-p1-25-b1`/`da353ff1…` 保留为历史/回滚点、不覆盖；新基线/目标身份与构建器/CI 见顶部同步注记、PR #177 §2.3 与 PR #183。C-8 记录本身不改写。

### 2.6 生产基线（执行前必须只读复核，与 C1 证据对齐）

| 项 | 期望基线（2026-12-08 C1 证据） |
|---|---|
| 主机 / 目录 | `10.0.6.185` / `/opt/eaagp/deploy`、`/opt/eaagp/governance` |
| 容器 | `deploy-governance-1` running、`RestartCount=0`；`deploy-postgres-1` healthy |
| 镜像 | `sha256:055be0b328cbfb79712f7cbe08fbcb374b7faa0fde104a7f63e745135e04ac46` |
| `.env.prod` | sha256 `b64e2353e3f4fd8842bb50e6e006ae16f3c010ab00ead2436e87297e9eefb688`，47 行，mode 600；含 `RUNTIME_IDENTITY_MODE=enforce`；**无 `AUTHZ_PEP_MODE`** |
| compose | `docker-compose.prod.yml` sha256 `e9bb19f5…6e38`（前缀与 C1 一致） |
| migrations | **70**，最新 v64；无待应用迁移（B-1 无迁移） |
| 节点 | `node.win.1` registered/enrolled、tenant-a、证书指纹 `C3:2B:…:6A`；`dsh.win.1` ready；节点包 `1.0.0-p1-24` |
| 资源 | `dshres.tenant-a.node.win.1.dsh.win.1`，attestation VALID |
| RIT | 最近签发 PERMIT；scope 含 `mkt.session.read`；TTL 1800s |
| **policy 基线（F-13 A）** | **恰 1 行 `policy#13`**：`node.win.1 / knowledge:knowledge.mfg-quality@1.0.0 / knowledge.retrieve / tenant-a / allow`；B-1 目标行 **0**；`mkt.session.read` 的 allow **0**；`market:*` / `*` 资源 **0** |
| 历史 B-1 噪音 | `mkt.session.list` 自 2026-11-19 累计 DENY 48,325（T0 值），**保留不删** |

> 任何一项与上表不符（尤其是 `.env.prod` 多/少行、镜像已变、迁移 ≠ 70、`AUTHZ_PEP_MODE` 出现、`policy#13` 被改动）→ STOP（S0），先查明再开窗。

---

## 3. 变更对象、顺序与兼容性

### 3.1 变更对象

| 对象 | 变更前 | 变更后 | 回滚 |
|---|---|---|---|
| 治理面代码/镜像 | `055be0b3…`（无 B-1 路由、无 F1–F3） | `R` 构建的新镜像（含 B-1 + F1–F3） | R3：旧镜像 tag 回切 |
| DB `policy` | 无 `node.win.1` 的 `mkt.session.read` allow | **恰好 1 行** `market-session:* / mkt.session.read / NULL / allow` | R2：DELETE 该行 |
| 节点包 | `1.0.0-p1-24` | `1.0.0-p1-25-b1` | R1：恢复 `node-agent/` + `bundles/` 备份 |
| 节点配置 | 无 `SESSION_PENDING_ROUTE`（默认 legacy） | `SESSION_PENDING_ROUTE=nodes`（`NODE_ID=node.win.1` 不变） | R1：删除该行并重启 |
| `.env.prod` / compose / schema | — | **不变** | — |
| `AUTHZ_PEP_MODE` | UNSET（shadow） | **UNSET（不变）** | — |

### 3.2 强制顺序（不可交换）

0. **F-13 开窗前置检查**（§5.0；**必须在 P0 之前**，非 0 → **S0 不开窗**）→ 1. **G0 门禁**（§2.2）→ 2. **B0 备份**（§4）→ 3. **P0 只读基线**（§5）
4. **治理面部署**（§7；此步只加路由，节点仍在 legacy，shadow 下行为不变）
5. **无 policy 探针 403**（§9 V3）→ **policy apply + 后置检查**（§6）→ **200/PERMIT 探针**（V4）
6. **负向探针**：human 新路由（V5）、跨节点（V6）、跨租户（V7），以及 legacy 兼容探针（V9/V10）
7. **节点包升级 + `SESSION_PENDING_ROUTE=nodes` + 重启**（§8）→ **`T_switch`**（节点自身首个轮询 PERMIT）
8. **24h 观测**（§10，从 `T_switch` 起算）→ 签署收窗

> **顺序与 `T_switch` 的关系（F-3）**：步骤 5 的 V4 是**人工证书探针**，它产生的 `PERMIT` **不是** `T_switch`；步骤 6 的全部探针（V5–V7、V9–V10）都在节点切换**之前**完成。`T_switch` 唯一取值为**步骤 7 完成（N6 启动 resident）之后、节点自身 15s 轮询产生的首个 `mkt.session.node.list` `PERMIT`**，定义见 §10。

> **F-13 前移（2026-12-09 v2）**：F-13 检查必须在 **P0 之前**执行并作为 **S0 开窗硬门禁**；非 0 行 → 当场停止，**不得**像 2026-12-09 窗口那样先完成 G1–G6 再在 §6.3 才命中（D-2 流程缺陷）。`policy#13` 已登记为已知基线，不参与本门禁。

**为什么 policy 必须在节点切换之前**：节点一旦走新路由，没有 policy 就立即 403，发现链路中断；反过来，先加 policy、节点仍走 legacy 时 policy 不生效（legacy 按 human 主体登记），对现有行为无影响，是安全的“先备后切”。

### 3.3 旧节点包兼容说明（必须写入交接）

| 节点包 | `SESSION_PENDING_ROUTE` | 实际发现路径 | `AUTHZ_PEP_MODE=shadow`（本窗口） | 未来 `enforce`（不在本窗口） |
|---|---|---|---|---|
| p1-24（旧） | 未设 | legacy `/market/sessions` | **200**，每次仍写 `DENY / NO_MATCHING_POLICY` 审计 | **403**（旧路径未修） |
| p1-24（旧） | 误设 `nodes` | legacy（旧代码不认识该变量） | 200，`DENY / NO_MATCHING_POLICY` 噪音继续 | 403 |
| p1-25-b1（新） | 未设 / `legacy` | legacy | 200，`DENY / NO_MATCHING_POLICY` 噪音继续 | 403 |
| p1-25-b1（新） | `nodes` | **新 `/nodes/node.win.1/sessions`** | **200 / PERMIT**；有 policy | **200 / PERMIT**（enforce 可放行） |

> **理由码口径（F-2，务必按此取证）**：自 B-1（`9cdcdf0`）把 **node 主体**加入 PDP 匹配面后，node 主体在**无匹配 policy** 时的 `DENY` 理由码是 **`NO_MATCHING_POLICY`**（`pdp.ts`：`policySubjects.length > 0` 分支），不再是 `NO_ROLE_ASSIGNMENT`。2026-11-19 起累计的 **48,325 条历史行仍是 `NO_ROLE_ASSIGNMENT`**，属口径变更，**不清理、不改写**；V10 与 24h 证据一律按 `NO_MATCHING_POLICY` 记录。

结论：

- **治理面先部署不会破坏旧节点**：新路由是增量，legacy handler 未改；旧包在 shadow 下仍 200。
- **旧包不能被“配置”切到新路由**：`nodes` 需要新包代码；因此所有生产节点必须在任何未来 `AUTHZ_PEP_MODE=enforce` 之前完成本切换。
- 本窗口只有 `node.win.1` 一个生产节点；不存在“部分节点已切、部分未切”的混合生产状态。若未来新增节点，必须逐节点重复“policy → 节点包 → 切换 → 观察”。

---

## 4. B0 备份（开窗第一步，全部留证）

证据根目录（服务器）：`/opt/eaagp/evidence/b-1-<window>/`，子目录 `pre/ policy/ runtime/ node/ post/`。

### 4.1 B0-1 回滚锚点（镜像 + 源码）

```bash
set -euo pipefail
E=/opt/eaagp/evidence/b-1-<window>
mkdir -p "$E"/{pre,policy,runtime,node,post}
cd /opt/eaagp/deploy

# 旧镜像（回滚 R3 的锚点）
docker inspect -f '{{.Image}}' deploy-governance-1 | tee "$E/pre/old-image.txt"
docker tag "$(cat "$E/pre/old-image.txt")" deploy-governance:rollback-b1
docker image inspect deploy-governance:rollback-b1 --format '{{.Id}} {{.Created}}' | tee "$E/pre/rollback-image-inspect.txt"

# 源码目录（回滚 R3 的“重建”路径）
cp -a /opt/eaagp/governance "$E/pre/governance-src"
du -sh "$E/pre/governance-src" | tee "$E/pre/governance-src-size.txt"
```

### 4.2 B0-2 env / compose 指纹（不改，只证明没改）

```bash
cd /opt/eaagp/deploy
sha256sum .env.prod docker-compose.prod.yml | tee "$E/pre/env-compose.sha256"
wc -l .env.prod | tee "$E/pre/env-lines.txt"
stat -c '%a %U:%G %s %y' .env.prod | tee "$E/pre/env-stat.txt"
grep -c '^RUNTIME_IDENTITY_MODE=' .env.prod | tee "$E/pre/runtime-mode-count.txt"   # 1
grep -c '^AUTHZ_PEP_MODE=' .env.prod | tee "$E/pre/authz-pep-mode-count.txt"       # 0
```

### 4.3 B0-3 数据库（全库 + policy 单表）

```bash
cd /opt/eaagp/deploy
docker exec deploy-postgres-1 pg_dump -U mfg -d mfg_governance -Fc \
  > "$E/pre/mfg_governance-b1-before.dump"
sha256sum "$E/pre/mfg_governance-b1-before.dump" | tee "$E/pre/db-dump.sha256"
ls -l "$E/pre/mfg_governance-b1-before.dump"

# policy 前后快照（可读文本）
docker exec -i deploy-postgres-1 psql -X -A -F $'\t' -U mfg -d mfg_governance \
  -c "SELECT id,subject,resource,action,COALESCE(data_scope,'<NULL>'),effect FROM policy ORDER BY id" \
  | tee "$E/pre/policy-before.tsv"
```

### 4.4 B0-4 节点（包 + 配置 + bundles）

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$bk = "C:\eaagp\backups\b1-node-$stamp"
New-Item -ItemType Directory -Force $bk | Out-Null
Copy-Item -Recurse -Force C:\eaagp\node-agent (Join-Path $bk 'node-agent')
Copy-Item -Recurse -Force C:\eaagp\bundles   (Join-Path $bk 'bundles')
Copy-Item C:\eaagp\node-agent\config.env     (Join-Path $bk 'config.env')
# supervisor 实际加载的 resident 配置（可能位于 secrets 或 node-agent；以 RESIDENT_CONFIG 为准）
foreach ($r in @('C:\eaagp\secrets\resident.env','C:\eaagp\node-agent\resident.env')) {
  if (Test-Path $r) {
    $tag = if ($r -like '*\secrets\*') { 'resident-secrets.env' } else { 'resident-node-agent.env' }
    Copy-Item $r (Join-Path $bk $tag)
  }
}
# supervisor 实际加载的 resident 配置路径（F-5b：R1/N5 必须按此路径改，不能假定只有 config.env）
$cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if (-not $cfg) { $cfg = 'C:\eaagp\node-agent\resident.env' }
"RESIDENT_CONFIG=$cfg" | Tee-Object (Join-Path $bk 'resident-config-path.txt')
if (Test-Path $cfg) { (Get-FileHash $cfg -Algorithm SHA256).Hash | Tee-Object (Join-Path $bk 'resident-config.sha256') }
Get-ChildItem $bk | Select-Object Name,Length
(Get-FileHash C:\eaagp\node-agent\session-client.mjs -Algorithm SHA256).Hash
```

- `resident.env` 只备份、不打印、不复制到证据 zip；证据只记录其 sha256（可选）与键名存在性。
- 记录节点包版本：`(Get-Content C:\eaagp\node-agent\package.json -Raw | ConvertFrom-Json).version` → 期望 `1.0.0-p1-24`。
### 4.5 B0-5 校验

```bash
# 服务器：dump 可读、env 指纹与基线一致
sha256sum -c "$E/pre/db-dump.sha256"
cd /opt/eaagp/deploy && sha256sum -c "$E/pre/env-compose.sha256"
```

> 期望 `.env.prod` = `b64e2353…efb688`、compose = `e9bb19f5…6e38`；不一致 → STOP（S0/S3）。

---

## 5. P0 变更前只读基线

### 5.0 F-13 开窗前置检查（**P0 之前；非 0 → S0 不开窗**）

> **Human 裁定（2026-12-09）：F-13 选 A。** `policy#13`（`knowledge.retrieve`）是自 P1-C1 起的既有基线，**登记为已知基线**，不视为“目标节点上的其他 allow”；F-13 的检查范围**限定在 `market-session:*` / `mkt.session.read` 语义域**。本节必须在 **P0 之前**执行；任何一条不符合 → **S0，停止开窗**，不得先部署再检查（2026-12-09 窗口 D-2 的教训）。

**执行位置**：治理面主机 `cocomao@10.0.6.185`，只读 `SELECT`；证据写入 `$E/pre/`（`E=/opt/eaagp/evidence/b-1-<window>`）。以下查询在任何写操作（B0 备份除外）之前执行。

```sql
-- F-13-A1：登记 policy#13 已知基线（期望恰 1 行，字段逐项一致）
SELECT id, subject, resource, action, COALESCE(data_scope,'<NULL>') AS data_scope, effect
  FROM policy
 WHERE id = 13;
-- 期望：13 | node.win.1 | knowledge:knowledge.mfg-quality@1.0.0 | knowledge.retrieve | tenant-a | allow
-- 若不存在、字段不符、或有第二行同 id → STOP（S0），先查历史变更

-- F-13-A2：B-1 目标行必须为 0（首次开窗；重跑窗口允许恰 1 行，按 §6.2 幂等）
SELECT count(*) AS target_rows
  FROM policy
 WHERE subject='node.win.1'
   AND resource='market-session:*'
   AND action='mkt.session.read';
-- 期望：0（首次）；非 0 且不是“恰 1 行精确 allow” → STOP（S0）

-- F-13-A3：market-session:* / mkt.session.read 语义域内的冲突 allow（期望 0 行）
--   - 同动作 mkt.session.read：与 SQL 文件的 v_other_allow 同口径，任何资源的 allow 都检查；
--   - 动作通配 action='*'：只有能命中 B-1 请求资源 'market-session:*' 的行才算冲突
--     （pdp.ts 的 SQL 与内置行都按 (action='*' OR action=$3) 匹配）。
SELECT id, resource, action, COALESCE(data_scope,'<NULL>') AS data_scope, effect
  FROM policy
 WHERE subject='node.win.1'
   AND effect='allow'
   AND (
     action='mkt.session.read'
     OR (action='*' AND 'market-session:*' LIKE replace(resource,'*','%'))
   )
   AND NOT (resource='market-session:*' AND action='mkt.session.read' AND data_scope IS NULL);
-- 期望：0 行。非 0 → STOP（S0），交 SEC 复核，不得 apply。
-- policy#13 的 action 是 knowledge.retrieve、resource 是 knowledge:...，不在本查询范围内（A 的意图）。

-- F-13-A4：记录 policy 总数，与 B0 `pre/policy-before.tsv` 对照（变化需解释）
SELECT count(*) AS policy_total FROM policy;
```

**期望记录**（写入证据，不打印 secret）：

| 文件 | 内容 | 期望 |
|---|---|---|
| `pre/f13-policy13-baseline.tsv` | A1 查询结果 | 恰 1 行，字段与 §0/§2.6 一致 |
| `pre/f13-target-row-count.txt` | A2 查询结果 | `0`（首次） |
| `pre/f13-market-session-conflicts.tsv` | A3 查询结果 | 无数据行 |
| `pre/f13-policy-total.txt` | A4 查询结果 | 与 B0 快照一致；变化有解释 |

> **门禁语义**：A1 不符 / A2 非 0（非精确行）/ A3 非 0 / A4 与 B0 变化且无法解释 → **S0，不开窗**。`policy#13` **不修改、不删除**；B-1 只允许新增 §6.1 的**一行**精确 allow。SQL 文件（`ba4b2dd8…dd29`）**不因本修订而改动**。

### 5.1 治理面

```bash
cd /opt/eaagp/deploy
docker inspect -f 'status={{.State.Status}} restart={{.RestartCount}} image={{.Image}}' deploy-governance-1
curl -sS -o /dev/null -w 'healthz=%{http_code}\n' http://127.0.0.1:8080/healthz       # 200
docker exec deploy-governance-1 printenv RUNTIME_IDENTITY_MODE                        # enforce
docker exec deploy-governance-1 printenv AUTHZ_PEP_MODE || echo 'AUTHZ_PEP_MODE=<unset>'
docker exec deploy-postgres-1 psql -X -A -t -U mfg -d mfg_governance \
  -c "SELECT count(*) FROM schema_migrations"                                        # 70
docker logs --tail 50 deploy-governance-1 2>&1 | grep -E '\[migrate\]|error' | tail -5
```

### 5.2 policy 基线

> F-13 的**权威门禁在 §5.0（P0 之前，S0）**；本节只做 P0 时点的复核与 SQL 同口径的前置，不再使用“任何 `action='*'` 或其他 action 的 allow 都必须为 0”的旧查询（该查询会误命中 `policy#13`，已在 v2 按 Human 裁定 A 移除）。

```sql
-- 已登记基线：policy#13 必须仍是 §5.0 A1 记录的那一行（不修改）
SELECT id, subject, resource, action, COALESCE(data_scope,'<NULL>') AS data_scope, effect
  FROM policy WHERE id = 13;

-- 期望 0 行（首次）：目标节点尚无 mkt.session.read allow
SELECT count(*) FROM policy
 WHERE subject='node.win.1' AND action='mkt.session.read';

-- 期望 0 行：不存在任何 market:* / * 更宽 allow（SQL 文件同口径）
SELECT id, subject, resource, action, data_scope, effect
  FROM policy
 WHERE subject='node.win.1' AND action='mkt.session.read'
   AND effect='allow'
   AND resource IN ('market:*','*');

-- 期望 0 行：同 action 下除精确目标行外的其他 allow（SQL 文件 v_other_allow 同口径）
SELECT id, resource, action, data_scope, effect FROM policy
 WHERE subject='node.win.1' AND action='mkt.session.read' AND effect='allow'
   AND NOT (resource='market-session:*' AND data_scope IS NULL);
-- 非 0 行 → STOP（S4），交 SEC 复核，不得直接 apply

-- 记录现有 policy 总数（用于前后对照；应与 §5.0 A4/B0 快照一致）
SELECT count(*) FROM policy;
```

### 5.3 节点（不打印 secret）

```powershell
(Get-Content C:\eaagp\node-agent\package.json -Raw | ConvertFrom-Json).version      # 1.0.0-p1-24
[Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')                   # supervisor 实际加载的 resident.env（记录到证据）
$cfgResident = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine'); if (-not $cfgResident) { $cfgResident = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','User') }
# 2026-12-26 S0-4 方案 1：会话开关/信任库指针以受限 resident.env 为准（_FILE 优先）；只列键名/存在性，不打印值/密钥
Get-Content $cfgResident | Select-String -Pattern '^(NODE_ID|INSTANCE_ID|SESSION_PROTOCOL_ENABLED|SESSION_RESOURCE_ID|SESSION_TENANT_ID|SESSION_PENDING_ROUTE|SESSION_TRUSTED_PUBLIC_KEYS_FILE)='
Get-Content C:\eaagp\node-agent\config.env | Select-String -Pattern '^(NODE_ID|INSTANCE_ID|SESSION_PROTOCOL_ENABLED|SESSION_RESOURCE_ID|SESSION_TENANT_ID|SESSION_API_BASE|SESSION_PENDING_ROUTE)='
foreach ($r in @('C:\eaagp\secrets\resident.env','C:\eaagp\node-agent\resident.env')) {
  if (Test-Path $r) { "FILE=$r"; Select-String -Path $r -Pattern '^(NODE_ID|INSTANCE_ID|TENANT_ID|CONTROL_PLANE|SESSION_PENDING_ROUTE)=' | ForEach-Object { $_.Line } }
}   # 仅非 secret 键；不得打印整文件
Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' } | Select-Object TaskName,State
# 显式过滤 Disabled 遗留任务：唯一规范任务应为 MfgDshNodeAgentSystem，遗留 MfgDshNodeAgentResident 必须 Disabled 并记录
$enabledTasks = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' -and $_.State -ne 'Disabled' })
if ($enabledTasks.Count -ne 1 -or $enabledTasks[0].TaskName -ne 'MfgDshNodeAgentSystem') { throw "PRE_TASK_AMBIGUITY enabled=$($enabledTasks.Count) names=$($enabledTasks.TaskName -join ',')" }
"TASK_NAME=$($enabledTasks[0].TaskName)" | Tee-Object -FilePath pre/task-name.txt
Get-Content C:\eaagp\logs\resident.log -Tail 30
# F-4：日志判据必须用 resident.log 实际打印的 message；`SESSION_FETCH_FAILED` 只在错误对象 .code，日志不打印
Get-Content C:\eaagp\logs\resident.log -Tail 200 |
  Select-String -Pattern '会话清单拉取失败|list pending sessions failed' | Measure-Object | Select-Object Count   # 期望 0
```

期望：`NODE_ID=node.win.1`；`SESSION_PROTOCOL_ENABLED=true`；`SESSION_RESOURCE_ID=dshres.tenant-a.node.win.1.dsh.win.1`；`SESSION_PENDING_ROUTE` 不存在（默认 legacy）；`RESIDENT_CONFIG` 实际路径已写入证据 `pre/resident-config-path.txt`；唯一规范任务 `MfgDshNodeAgentSystem` 已写入 `pre/task-name.txt` 且遗留 `MfgDshNodeAgentResident` 为 Disabled；`resident.log` 无 `digest mismatch` / mTLS 错误，且 `会话清单拉取失败` / `list pending sessions failed` 计数 = 0。

> **2026-12-26 S0-4 / 任务同步**：PR #177 §2.1 更新后的 P0 要求 `SESSION_PROTOCOL_ENABLED=true` 与 `SESSION_TRUSTED_PUBLIC_KEYS_FILE` 绝对路径位于受限 `resident.env`（`_FILE` 优先），信任库文件（`session-trusted-public-keys.json`）存在/可读/JSON 合法/严格 ACL（仅 NT AUTHORITY\SYSTEM（FullControl）+ BUILTIN\Administrators（FullControl）+ 明确指定的节点本机 ops/交互账户（仅 Read 或 ReadAndExecute（白名单位掩码：允许 Read/ReadAndExecute + Get-Acl/icacls 可能附带的 Synchronize；任何其它权限位如 Write/Modify/Delete/DeleteSubdirectoriesAndFiles/ChangePermissions/TakeOwnership/FullControl 等均 FAIL；需与维护窗口实际 ACL 一致并记录）；P0/W-2 记录并强制实际 DOMAIN\user（禁止空/Users/Authenticated Users/Everyone/SYSTEM/Administrators/通配符/非 DOMAIN\user 形式；不可解析即 FAIL）；额外/未知主体、Deny、继承未关/继承 ACE 即 FAIL；P0 现场未记录/无法解析该账户亦 FAIL））/key 名非空；`config.env` inline 残留移除、UTF-8 无 BOM、ACL 收紧、陈旧 `node-agent\resident.env` 归档/移除；上述配置收敛在Owner 2A-2 独立节点维护窗口执行（当前 NOT RUN），**item 117 升级窗口维持零配置变更**。

> **配置优先级**：`resident.env` 由 supervisor 注入为进程 env，`config.env` 只在变量“未设置”时补充。因此若 `resident.env` 已含 `SESSION_PENDING_ROUTE`，必须改 `resident.env`（改 `config.env` 不会生效）。P0 必须确认它只在 `config.env` 中设置。

### 5.4 运行态基线

```sql
-- 24h 内 legacy 发现请求与决策（快照，不删）
SELECT decision, reason, count(*)
  FROM authorization_decisions
 WHERE action='mkt.session.read'
   AND environment->>'routeId'='mkt.session.list'
   AND decided_at >= now() - interval '24 hours'
 GROUP BY 1,2;

-- 新路由基线（应为 0，证明尚未有流量）
SELECT count(*) FROM authorization_decisions
 WHERE environment->>'routeId'='mkt.session.node.list';
```

记录：节点 `last_seen` 年龄、`dsh.win.1` ready、最近 RIT PERMIT、最近 1h 5xx=0。任一异常 → 先查，不带着问题开窗。

---

## 6. Policy SQL（幂等）

### 6.1 唯一目标行

```sql
INSERT INTO policy (subject, resource, action, data_scope, effect)
VALUES ('node.win.1', 'market-session:*', 'mkt.session.read', NULL, 'allow');
```

| 字段 | 值 | 依据 |
|---|---|---|
| subject | `node.win.1` | B-1 后 node 主体可被 DB policy 直接指向（`pdp.ts`）；节点 id 是 `node` 表主键（全局唯一） |
| resource | `market-session:*` | resolver `market.node-session-list` 的投影；**不是** `market:*` |
| action | `mkt.session.read` | 复用已注册 Action，不新增 SEC 批次 |
| data_scope | **NULL** | 路由级 PEP 调用 `evaluateDecision` 不传 `scope`；写 `tenant-a` 会导致永不匹配 |
| effect | `allow` | 无行即 DENY；内置基线不为 node 放行 |

**为什么禁止 `market:*`**：PDP 的匹配式是 `请求资源 LIKE replace(策略.resource,'*','%')`——策略行里的 `*` 展开成**请求资源侧**的 `%` 通配。`market:*` 因此会命中所有以 `market:` 开头的请求资源（legacy 集合读 `market:*`、`market:grant:*`、`market:listing:*` 等），远超本变更所需的会话范围。SQL 的前置/后置检查会拒绝任何 `market:*`、`*`、或不同 `data_scope` 的既有行。

**`market-session:*` 的精确语义（F-9，SEC 口径）**：该行经 `LIKE` 展开为 `market-session:%`，会命中 `mkt.session.read` 动作下的**任意** `market-session:<sessionId>` 资源，不只是发现路由。因此本行的准确含义是「**`node.win.1` 在 `mkt.session.read` 动作上对 `market-session:*` 取得 PDP allow**」，**不是**「只能读自己的会话发现」。真实边界由后续 gate 提供：列表 handler 的 `assertResourceGate`（节点/租户/证明绑定）与 manifest handler 的 `resourceIdentityForSession`（session-bound 资源身份）。书面结论、证据与 W-2 必须按此精确表述签署，不得写成「仅发现路由可读」；若要更窄，只能新增专用 Action 或带 `:nodeId` 的 resolver，属独立变更，不在本窗口。

### 6.2 幂等与 fail-closed 设计（[SQL 文件](../../deploy/b-1-apply-policy.sql)）

| 环节 | 行为 |
|---|---|
| 事务 | 单 `BEGIN … COMMIT`；任何 `RAISE` 回滚整个事务 |
| 并发 | `LOCK TABLE policy IN SHARE ROW EXCLUSIVE MODE`（不阻塞 PDP 的 SELECT） |
| 前置 | `policy`/`node` 表存在；`node.win.1` 已登记且 tenant-a；**同 action（`mkt.session.read`）下无其他 allow**、无 deny、无重复精确行。**F-13-A**：`market-session:*` / `mkt.session.read` 域内的冲突 allow 已由 **§5.0 A3** 在 P0 前检查（含 `action='*'`，期望 0 行）；`policy#13` 是已知基线、不参与该检查。SQL 文件本身不改（sha256 `ba4b2dd8…dd29`） |
| 写入 | `INSERT … WHERE NOT EXISTS`，最多 1 行 |
| 后置 | 精确行 = 1、`data_scope IS NULL`、无 `market:*`、无其他 allow/deny；失败回滚 |
| 重跑 | 已存在精确行 → `NOTICE` + no-op；不会产生第二行 |
| 生效 | policy 快照 digest 变化 → Decision 缓存自然失效；**无需重启治理面** |

### 6.3 执行（窗口内，执行人 + 见证人）

```bash
E=/opt/eaagp/evidence/b-1-<window>
# 前置：在仓库主机 scp deploy/b-1-apply-policy.sql <user>@10.0.6.185:/tmp/b-1-apply-policy.sql
cp /tmp/b-1-apply-policy.sql /tmp/b-1-apply-policy.sql.$(date -u +%Y%m%dT%H%M%SZ)
sha256sum /tmp/b-1-apply-policy.sql | tee "$E/policy/sql.sha256"   # 期望 ba4b2dd8…dd29（本窗口不改 SQL 文件）

# 前置复核（F-13-A）：权威门禁已在 §5.0（P0 之前，S0）通过；此处只复核
# “market-session:* / mkt.session.read”域内没有在 P0 之后新增的冲突 allow。
# 非 0 行 → STOP（S4），交 SEC；不得 apply。
docker exec -i deploy-postgres-1 psql -X -A -F $'\t' -U mfg -d mfg_governance \
  -c "SELECT id,resource,action,COALESCE(data_scope,'<NULL>'),effect FROM policy
       WHERE subject='node.win.1' AND effect='allow'
         AND (action='mkt.session.read'
              OR (action='*' AND 'market-session:*' LIKE replace(resource,'*','%')))
         AND NOT (resource='market-session:*' AND action='mkt.session.read' AND data_scope IS NULL)" \
  | tee "$E/policy/precheck-f13-market-session.tsv"

# 同时复核 policy#13 基线未变（与 §5.0 A1 逐字段一致）
docker exec -i deploy-postgres-1 psql -X -A -F $'\t' -U mfg -d mfg_governance \
  -c "SELECT id,subject,resource,action,COALESCE(data_scope,'<NULL>'),effect FROM policy WHERE id=13" \
  | tee "$E/policy/policy13-baseline-apply.tsv"

docker exec -i deploy-postgres-1 psql -X -v ON_ERROR_STOP=1 -U mfg -d mfg_governance \
  < /tmp/b-1-apply-policy.sql 2>&1 | tee "$E/policy/apply.txt"
echo "PSQL_EXIT=${PIPESTATUS[0]}"
```

- `precheck-f13-market-session.tsv` 期望**无数据行**（仅列头/空）；非 0 行 → 停下交 SEC 复核，不得 apply。该查询**不再**把 `action='*'` 或其他 action 的所有 allow 都算作冲突：只检查能命中 B-1 请求资源 `market-session:*` 且动作通配/同动作的 allow；`policy#13`（`knowledge.retrieve`）不在范围内。SQL 文件本身不改（sha256 保持 `ba4b2dd8…dd29`）。
- `policy13-baseline-apply.tsv` 期望恰 1 行，且与 §5.0 A1 记录逐字段一致；不符 → **S4**（基线漂移，先查再决定是否继续）。

期望输出（关键行）：

```
NOTICE:  B1-APPLY: exact allow row absent; will insert one row
NOTICE:  B1-APPLY: post-conditions PASS (exact=1, data_scope=NULL, no market:*, no deny)
--- B1 policy after apply (expect exactly one row) ---
 id | subject | resource | action | data_scope | effect
----+---------+---------+--------+------------+--------
 .. | node.win.1 | market-session:* | mkt.session.read | (null) | allow
(1 row)
```

- `PSQL_EXIT` 必须为 0；任何 `ERROR:` / `B1-PRECONDITION` / `B1-POSTCONDITION` → STOP（S4），不改节点、不继续。
- 再跑一次同一文件：期望 `NOTICE ... already exists; idempotent no-op`，行数仍 1（作为幂等证据）。

### 6.4 本地自测（已执行，LAB；不连生产）

- 命令（仓库根目录）：`node deploy/b-1-policy-selftest.mjs`（脚本：[`deploy/b-1-policy-selftest.mjs`](../../deploy/b-1-policy-selftest.mjs)）。
- 方式：独立 Node 进程 + `embedded-postgres`（本地临时库），最小 `policy`/`node` 表；直接执行 SQL 文件去除 psql 元命令后的语句。
- 结果：**13/13 PASS**（apply、重复 apply、DELETE 回滚、回滚幂等、回滚后重放，以及 broad `market:*`、deny、错 scope、重复行、错租户、缺节点六类拒绝）。
- 输出：[`evidence/b-1-policy-sql-20261208/README.md`](evidence/b-1-policy-sql-20261208/README.md)；SQL sha256 `ba4b2dd82f1d32539e4da554acaac34bdbb2a3555ac459528366bb2dd497dd29`。
- **真实性边界**：这是本地最小 schema 的 SQL 语义测试，不是生产库测试；生产执行仍以 §6.3 的 psql 输出为准。

### 6.5 回滚 DELETE（R2）

**顺序：先回节点到 legacy（§11 R1），再删 policy。** 否则仍在 nodes 路由的节点会立刻 403。

```bash
docker exec -i deploy-postgres-1 psql -X -v ON_ERROR_STOP=1 -U mfg -d mfg_governance <<'SQL'
BEGIN;
DELETE FROM policy
 WHERE subject='node.win.1'
   AND resource='market-session:*'
   AND action='mkt.session.read'
   AND effect='allow'
   AND data_scope IS NULL;
COMMIT;
SQL
```

期望 `DELETE 1`（若已不存在则 `DELETE 0`，幂等）。回滚后核对：

```sql
SELECT count(*) FROM policy
 WHERE subject='node.win.1' AND action='mkt.session.read';   -- 期望 0
```

### 6.6 审计口径说明（SEC 必读）

直接 SQL 写 `policy` **不会**产生 `sec.policy.write` API 审计行，也不会写 `authz_log`。补偿措施：

1. 变更单 + 执行人/见证人签署；
2. 执行前后 `policy` 全表/目标行快照（§4.3、§6.3）；
3. psql 输出与 SQL sha256 入证据包；
4. 口径写入 SEC 复核：这是受控 DB 变更，不是“无审计的静默授权”。

---

## 7. 治理面部署（G1–G7）

> 前置：G0 通过、B0 完成、F-13 §5.0 通过、P0 无异常。部署期间节点仍走 legacy，**预期无业务影响**。

| # | 动作 | 命令/检查 | 期望 |
|---|---|---|---|
| G1 | **时间门禁 + 同步净源** | 先记录 G1 实际开始时间（严格 > 14:00:00 CST），再执行 §2.4 步骤 1–3 | `G1_START_CST` > `14:00:00` 且已留证；archive sha 与 §2.3 一致；`/opt/eaagp/governance` 文件时间更新 |
| G2 | 构建 | `docker compose ... build governance` | exit 0；新镜像 ID 记录 |
| G3 | dist 硬校验 | §2.4 的 `docker run ... grep` | `B1_DIST_MARKERS_OK` |
| G4 | 替换容器 | `docker compose ... up -d --no-deps governance` | Recreated/Started；`RestartCount=0` |
| G5 | 启动健康 | `docker logs` + `curl /healthz` | `applied=0 skipped=70 total=70`；healthz 200（≤60s） |
| G5b | 部署后 5 分钟 C1 冒烟（F-6） | §9 V14 子集：心跳 `PERMIT`、RIT 续期成功、无 `RUNTIME_IDENTITY_TENANT_MISMATCH`、心跳 gap ≤ 60s | 全部通过；失败 → **S3b** → **R3**（此时 policy/节点尚未动，R1/R2 不适用） |
| G6 | 路由存在（human 探针） | §9 V5 的 human 请求 | **403 `NODE_IDENTITY_REQUIRED`**（若 404 → 路由未部署，STOP） |
| G7 | 无 policy 探针 | §9 V3 的节点证书请求 | **403 `ACTION_DENIED` + `NO_MATCHING_POLICY`**；审计 1 行 DENY |

- **G1 时间门禁（2026-12-09 v2，必做；上一窗口 D-1 教训）**：G1 是窗口内**第一个变更动作**，**不得早于/等于 14:00:00 CST**（UTC 06:00:00）。B0 备份可在开窗前 30 分钟完成，G1 **不在**其列。G1 开始前先执行并留证：

```bash
E=/opt/eaagp/evidence/b-1-<window>
mkdir -p "$E/runtime"
date -u +'G1_START_UTC=%Y-%m-%dT%H:%M:%SZ' | tee "$E/runtime/g1-start.txt"
TZ=Asia/Shanghai date +'G1_START_CST=%Y-%m-%dT%H:%M:%S%z' | tee -a "$E/runtime/g1-start.txt"
now=$(TZ=Asia/Shanghai date +%H%M%S)
if [ $((10#$now)) -le 140000 ]; then echo "G1_TOO_EARLY=$now -> STOP(S0)"; exit 1; fi
```

  - 期望：`G1_START_CST` 的时刻 **> 14:00:00**（建议 14:00:10 之后），文件已写入证据；早于或等于 14:00:00 → **STOP（S0）**，不得解包、构建、部署；未记录实际时间 → **不得开 G1**。
  - 时间以服务器 `date` 为准，不用本地工作机时钟；`runtime/g1-start.txt` 是 W-1 的必查证据。

- **G5b 为什么必须在 G6 之前**：F1（证书节点 tenant 权威）随本镜像在生产**立即生效**（`RUNTIME_IDENTITY_MODE=enforce`），不是纯审计改动；若它与生产某条合法链路冲突，心跳会先失败。先做 5 分钟冒烟，再继续 V3→policy→V4→切换，可把影响面限制在镜像层（R3 可回）。

- G5 若看到 migration 数 ≠ 70 或启动断言失败 → R3 回滚镜像，**不执行 policy**。
- G4 后 `.env.prod` / compose 的 sha 必须与 B0 完全一致（再次 `sha256sum` 并 diff 证据）。
- 记录部署前后 `authorization_decisions` 新路由行数（G7 应恰好 +1 DENY）。

---

## 8. 节点切换（N1–N7，节点侧 Ops 执行）

> 前置：G7 已 403、policy 已 apply 且后置 PASS、V4 已 200/PERMIT。**顺序不可颠倒。**
>
> **执行主体（2026-12-09 v2）**：N1–N7 由**节点侧 Ops** 在 `node.win.1` 本机以管理员 PowerShell 执行；治理面执行人只做 G1–G7、policy、决策查询与证据汇总。**严禁在治理面主机 `/opt/eaagp/deploy/mtls/` 或 `/opt/eaagp/secrets/mtls/` 使用 `node.win.1.key` 代节点身份执行 V3/V4/V6/V7 或任何 N 步骤；节点私钥只允许存在于节点本机 `C:\eaagp\secrets`（ACL 收紧）。** 一页命令/验收/回滚见 [`b-1-node-side-ops-card.md`](b-1-node-side-ops-card.md)；保管风险（含 `09f5cb8` 迁移后状态）见 [`mtls-private-key-custody-review.md`](mtls-private-key-custody-review.md)。

| # | 动作 | 命令/检查 | 期望 |
|---|---|---|---|
| N1 | 下载 + 校验节点包 | 节点侧下载 `https://eaagp.lcetron.com:4433/tools/eaagp-node-pkg-1.0.0-p1-25-b1.zip` + `.manifest.json`；`Get-FileHash` | zip sha256 = `da353ff1…67ccb`、207,318 B；`MANIFEST.package.version=1.0.0-p1-25-b1`；解包后 `session-client.mjs` 含 `nodeSessions`/`pendingRoute` |
| N2 | 停 resident | 显式过滤 Disabled 遗留任务，唯一规范任务应为 `MfgDshNodeAgentSystem`（遗留 `MfgDshNodeAgentResident` 必须 Disabled 并记录）；按 §5.3 记录的规范任务名 `Stop-ScheduledTask`；确认无 `resident.mjs`/`node-agent.mjs` 进程 | 规范任务 Ready/Disabled；遗留任务 Disabled；进程 0；最后心跳 ≤ 30s 前 |
| N3 | 备份 | §4.4（若开窗时未做） | 目录、config/resident、bundles 均在；`RESIDENT_CONFIG` 实际路径已记录 |
| N4 | 解包 + 复制 | `Expand-Archive` 到 `C:\eaagp\nodepkg-1.0.0-p1-25-b1`；复制 `node-agent\*` 到 `C:\eaagp\node-agent`；复制 `bundles\*`；**item 117 同步**：按 PR #183 受控脚本在备份后清理 2 个非 MANIFEST 测试文件与 allowlist 外文件、复制两目录、启动前 72/72 raw MANIFEST 校验（0 CRLF） | **保留** `config.env` / `resident.env`/信任库（不覆盖；复制前后 sha 不变）；raw 72/72 匹配 |
| N5 | 改配置 | 按 B0/P0 记录的 `RESIDENT_CONFIG` 实际路径在 supervisor **实际加载**的那份配置中增加一行 `SESSION_PENDING_ROUTE=nodes`；若 P0 证明该变量只由 `config.env` 提供，则写 `config.env`。**不假定只有 `config.env`**。确认 `NODE_ID=node.win.1` 且与治理面登记一致 | `Select-String -Pattern '^SESSION_PENDING_ROUTE='` 恰好 1 行；`NODE_ID` 一致；不打印文件其他内容 |
| N6 | 启动 | 启动 N2 记录的实际任务；看 `resident.log` | 任务 Running；`resident.log` 无 `会话清单拉取失败`（ASCII：`list pending sessions failed`）/ mTLS / digest 错误 |
| N7 | 路径与授权 | **节点侧**：本机 mTLS `GET /api/v1/nodes/node.win.1/sessions?resourceId=…` → 200 + `items`；**治理面**：决策 `routeId=mkt.session.node.list`、`PERMIT`、`EXPLICIT_ALLOW`，legacy `mkt.session.list` 新行停止增长 | 节点侧 200；15s 级轮询出现；5 分钟内 ≥ 10 次 PERMIT；legacy delta = 0；**记录 `T_switch` = 首个节点轮询 PERMIT 的 `decided_at`（UTC）** |

> **N1 的校验边界**：`verify-node-pkg.mjs` 的 15/15 已在构建机 C-8 完成；节点侧不重复跑该脚本，只校验 **zip sha256 + size + MANIFEST.package.version + B-1 标记**。`node-agent/package.json` 仍是 `1.0.0-p1-24`（已知标注差异），**不得**拿它当失败判据。
>
> **N7 的职责分工**：节点侧只能证明“本机 mTLS 能拿到 200 + items”，**不能**直接查 `authorization_decisions`；`PERMIT`/`T_switch` 必须由治理面执行人从 DB 派生，并把决策行 `id`/`decided_at`/`requestId` 回传给节点侧 Ops 与见证人。节点侧 Ops 不得把“本机 200”写成“已 PERMIT”。

节点侧静态核对（不打印 secret）：

```powershell
(Get-Content C:\eaagp\node-agent\package.json -Raw | ConvertFrom-Json).version   # 1.0.0-p1-24（包内 package.json 未随 --version 改；以 zip sha 为准）
Select-String -Path C:\eaagp\node-agent\session-client.mjs -Pattern 'nodeSessions|pendingRoute' | Measure-Object | Select-Object Count
Get-Content C:\eaagp\node-agent\config.env | Select-String -Pattern '^SESSION_PENDING_ROUTE='
$cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if (-not $cfg) { $cfg = 'C:\eaagp\node-agent\resident.env' }
if (Test-Path $cfg) { "RESIDENT_CONFIG=$cfg"; Select-String -Path $cfg -Pattern '^SESSION_PENDING_ROUTE=' }
```

> `package.json` 版本仍是 `1.0.0-p1-24` 是因为构建用 `--version` 覆盖了包版本、未改源码；**发布物身份以 zip sha256 + MANIFEST.package.version + `session-client.mjs` 的 B-1 标记为准**。若要消除该标注差异，另立一行 `package.json` 版本提交，不在本窗口夹带。

> **`NODE_ID` 是发现路径的来源**：节点用 `NODE_ID` 构造 `/nodes/<NODE_ID>/sessions`，该值必须与 mTLS 证书在治理面登记的节点 id 一致。本窗口 `NODE_ID=node.win.1` **保持不变**；若 P0/N6 发现不一致，**停止**并先查注册/证书，不得通过改 `NODE_ID` 绕过（否则只会得到 `403 NODE_IDENTITY_MISMATCH` 或错误节点身份）。

### 8.1 节点侧 Ops 命令（N1–N7；在 `node.win.1` 本机执行）

> 以下命令由节点侧 Ops 在节点本机执行；**`node.win.1.key` 不得复制到治理面主机、不得贴到聊天/工单/证据包**。证据根目录用节点本机 `C:\eaagp\evidence\b-1-<window>\`；回传给治理面的只能是脱敏文本（sha、状态码、requestId、日志匹配行），不是密钥/证书内容。

```powershell
# 管理员 PowerShell；变量按本窗口替换
$ErrorActionPreference = 'Stop'
$E = 'C:\eaagp\evidence\b-1-<window>'
New-Item -ItemType Directory -Force $E | Out-Null
$zip = Join-Path $E 'eaagp-node-pkg-1.0.0-p1-25-b1.zip'
$url = 'https://eaagp.lcetron.com:4433/tools/eaagp-node-pkg-1.0.0-p1-25-b1'

# ===== N1 下载 + 校验（不打印 secret） =====
Invoke-WebRequest -UseBasicParsing -Uri "$url.zip" -OutFile $zip
Invoke-WebRequest -UseBasicParsing -Uri "$url.manifest.json" -OutFile "$E\eaagp-node-pkg-1.0.0-p1-25-b1.manifest.json"
$sha = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
if ($sha -ne 'da353ff1ef312a27842fe808ca57777547060eaa9024dc0b1c46939895067ccb') { throw "N1_SHA_MISMATCH=$sha" }
if ((Get-Item $zip).Length -ne 207318) { throw 'N1_SIZE_MISMATCH' }
$pkgDir = 'C:\eaagp\nodepkg-1.0.0-p1-25-b1'
if (Test-Path $pkgDir) { Remove-Item -Recurse -Force $pkgDir }
Expand-Archive -Path $zip -DestinationPath $pkgDir -Force
$m = Get-Content (Join-Path $pkgDir 'MANIFEST.json') -Raw | ConvertFrom-Json
if ($m.package.version -ne '1.0.0-p1-25-b1') { throw "N1_MANIFEST_VERSION=$($m.package.version)" }
$markers = @(Select-String -Path (Join-Path $pkgDir 'node-agent\session-client.mjs') -Pattern 'nodeSessions|pendingRoute').Count
if ($markers -lt 1) { throw 'N1_B1_MARKERS=0' }
"N1_OK zip_sha=$sha size=$((Get-Item $zip).Length) markers=$markers manifest=$($m.package.version)" |
  Tee-Object "$E\n1-verify.txt"

# ===== N2 停 resident（显式过滤 Disabled 遗留任务；唯一规范任务 MfgDshNodeAgentSystem） =====
$tasks = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' } | Sort-Object TaskName)
$tasks | Select-Object TaskName,State | Tee-Object "$E\n2-tasks-before.txt"
$enabled = @($tasks | Where-Object { $_.State -ne 'Disabled' })
$legacy = @($tasks | Where-Object { $_.TaskName -eq 'MfgDshNodeAgentResident' })
if ($enabled.Count -ne 1 -or $enabled[0].TaskName -ne 'MfgDshNodeAgentSystem') { throw "N2_ENABLED_TASK_COUNT=$($enabled.Count) -> STOP and report (S0-2)" }
if ($legacy.Count -eq 1 -and $legacy[0].State -ne 'Disabled') { throw "N2_LEGACY_TASK_NOT_DISABLED=$($legacy[0].State) -> STOP" }
$taskName = $enabled[0].TaskName
"TASK_NAME=$taskName" | Tee-Object "$E\n2-task-name.txt"
Stop-ScheduledTask -TaskName $taskName
Start-Sleep -Seconds 5
$procs = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
$procs | Select-Object ProcessId | Tee-Object "$E\n2-procs-after-stop.txt"
if ($procs.Count -gt 0) {
  $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Start-Sleep -Seconds 3
  $still = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' })
  if ($still.Count -gt 0) { throw "N2_PROCESSES_REMAIN=$($still.Count)" }
}

# ===== N3 备份（备份留本机；resident.env 内容不进证据/聊天） =====
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$bk = "C:\eaagp\backups\b1-node-$stamp"
New-Item -ItemType Directory -Force $bk | Out-Null
Copy-Item -Recurse -Force C:\eaagp\node-agent (Join-Path $bk 'node-agent')
Copy-Item -Recurse -Force C:\eaagp\bundles   (Join-Path $bk 'bundles')
Copy-Item C:\eaagp\node-agent\config.env     (Join-Path $bk 'config.env')
# 若 P0 的 pre/resident-config-path.txt 已记录实际路径，先用该值覆盖 $cfg；下面只是 Machine 级推导
$cfg = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if (-not $cfg) { $cfg = 'C:\eaagp\node-agent\resident.env' }
"RESIDENT_CONFIG=$cfg" | Tee-Object (Join-Path $bk 'resident-config-path.txt')
if (Test-Path $cfg) {
  Copy-Item $cfg (Join-Path $bk 'resident.env')
  (Get-FileHash $cfg -Algorithm SHA256).Hash | Tee-Object (Join-Path $bk 'resident-config.sha256')
}
$bk | Tee-Object "$E\n3-backup-path.txt"
Get-ChildItem $bk | Select-Object Name,Length | Tee-Object "$E\n3-backup-list.txt"

# ===== N4 解包 + 复制（保留 config.env / resident.env；下方为 B-1 历史命令） =====
# 2026-12-26 item 117 同步：升级窗口按 PR #177/PR #183 受控脚本复制 node-agent+bundles 两目录、保留 config/resident/信任库、
# 备份后清理 2 个非 MANIFEST 测试文件（bundles/artifact-skill-provider/test/provider.test.mjs、bundles/ontology-provider/test/provider.test.mjs）
# 与 node-agent allowlist 外文件，并在启动前做 72/72 raw MANIFEST 校验（0 CRLF）；不得跳过校验。
$cfgBefore = if (Test-Path C:\eaagp\node-agent\config.env) { (Get-FileHash C:\eaagp\node-agent\config.env -Algorithm SHA256).Hash } else { 'MISSING' }
$resBefore = if (Test-Path $cfg) { (Get-FileHash $cfg -Algorithm SHA256).Hash } else { 'MISSING' }
Copy-Item -Force "$pkgDir\node-agent\*" C:\eaagp\node-agent
Copy-Item -Recurse -Force "$pkgDir\bundles\*" C:\eaagp\bundles
$cfgAfter = if (Test-Path C:\eaagp\node-agent\config.env) { (Get-FileHash C:\eaagp\node-agent\config.env -Algorithm SHA256).Hash } else { 'MISSING' }
$resAfter = if (Test-Path $cfg) { (Get-FileHash $cfg -Algorithm SHA256).Hash } else { 'MISSING' }
if ($cfgBefore -ne $cfgAfter -or $resBefore -ne $resAfter) { throw 'N4_CONFIG_CHANGED_BY_COPY' }
"N4_OK config_sha=$cfgAfter resident_sha=$resAfter" | Tee-Object "$E\n4-copy.txt"

# ===== N5 写 SESSION_PENDING_ROUTE=nodes（B-1 历史配置动作；item 117 升级窗口零配置变更，不得执行） =====
if (-not (Test-Path $cfg)) { throw "N5_RESIDENT_CONFIG_NOT_FOUND=$cfg" }
Copy-Item $cfg "$cfg.b1-$stamp"
$lines = @(Get-Content $cfg)
if ($lines -match '^SESSION_PENDING_ROUTE=') {
  $lines = @($lines | ForEach-Object { $_ -replace '^SESSION_PENDING_ROUTE=.*$', 'SESSION_PENDING_ROUTE=nodes' })
} else {
  $lines += 'SESSION_PENDING_ROUTE=nodes'
}
# 必须 UTF-8 no BOM：resident.mjs 的 parseEnvText 不剥 BOM，BOM 会让首个键名失配
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($cfg, (($lines -join "`r`n") + "`r`n"), $utf8NoBom)
$routeHits = @(Select-String -Path $cfg -Pattern '^SESSION_PENDING_ROUTE=')
if ($routeHits.Count -ne 1 -or $routeHits[0].Line -ne 'SESSION_PENDING_ROUTE=nodes') { throw 'N5_ROUTE_INVALID' }
$nodeHit = @(Select-String -Path $cfg -Pattern '^NODE_ID=')
if ($nodeHit.Count -ne 1 -or $nodeHit[0].Line -ne 'NODE_ID=node.win.1') { throw 'N5_NODE_ID_MISMATCH' }
"N5_OK cfg=$cfg route=$($routeHits[0].Line) node=$($nodeHit[0].Line)" | Tee-Object "$E\n5-config.txt"

# ===== N6 启动（用 N2 记录的任务名） =====
Start-ScheduledTask -TaskName $taskName
Start-Sleep -Seconds 20
Get-ScheduledTask -TaskName $taskName | Select-Object TaskName,State | Tee-Object "$E\n6-task.txt"
$log = 'C:\eaagp\logs\resident.log'
if (-not (Test-Path $log)) {
  $log = (Get-ChildItem 'C:\eaagp' -Recurse -Filter 'resident*.log' -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
}
if (-not $log) { throw 'N6_LOG_NOT_FOUND' }
"LOG=$log" | Tee-Object "$E\n6-log-path.txt"
$bad = @(Get-Content $log -Tail 200 |
  Select-String -Pattern '会话清单拉取失败|list pending sessions failed|RIT unavailable|RIT config error|digest mismatch')
$bad | Tee-Object "$E\n6-log-errors.txt"
if ($bad.Count -gt 0) { throw "N6_LOG_ERRORS=$($bad.Count)" }

# ===== N7 节点侧 mTLS GET 新路由（200 + items；PERMIT 由治理面 DB 确认） =====
$getEnv = { param($f,$k) $line = (Select-String -Path $f -Pattern "^$k=" | Select-Object -First 1); if ($line) { $line.Line.Substring($k.Length + 1) } else { $null } }
$cert = & $getEnv $cfg 'MTLS_CLIENT_CERT_FILE'; if (-not $cert) { $cert = 'C:\eaagp\secrets\node.crt' }
$key  = & $getEnv $cfg 'MTLS_CLIENT_KEY_FILE';  if (-not $key)  { $key  = 'C:\eaagp\secrets\node.key' }
$ca   = & $getEnv $cfg 'MTLS_CA_FILE';          if (-not $ca)   { $ca   = 'C:\eaagp\secrets\ca.crt' }
if (-not (Test-Path $cert) -or -not (Test-Path $key) -or -not (Test-Path $ca)) { throw 'N7_MTLS_FILES_MISSING' }
$uri = 'https://eaagp.lcetron.com:4433/api/v1/nodes/node.win.1/sessions?resourceId=dshres.tenant-a.node.win.1.dsh.win.1&status=MANIFEST_READY'
$js = @'
const fs=require('fs'),https=require('https');
const [cert,key,ca,url]=process.argv.slice(1);
const u=new URL(url);
const req=https.request({host:u.hostname,port:u.port||4433,path:u.pathname+u.search,method:'GET',
  cert:fs.readFileSync(cert),key:fs.readFileSync(key),ca:fs.readFileSync(ca),rejectUnauthorized:true},r=>{
  let b='';r.on('data',d=>b+=d);r.on('end',()=>{
    let items=null;try{items=(JSON.parse(b).items||[]).length}catch{}
    console.log('NODE_ROUTE_HTTP='+r.statusCode);
    console.log('REQUEST_ID='+(r.headers['x-request-id']||r.headers['request-id']||''));
    console.log('ITEMS='+items);
    process.exit(r.statusCode===200?0:1);
  });
});
req.on('error',e=>{console.error('NODE_ROUTE_ERR='+e.code);process.exit(2)});req.end();
'@
& 'C:\Program Files\nodejs\node.exe' -e $js $cert $key $ca $uri 2>&1 | Tee-Object "$E\n7-local-probe.txt"
$rc = $LASTEXITCODE
"EXIT=$rc" | Tee-Object -Append "$E\n7-local-probe.txt"
if ($rc -ne 0) { throw "N7_LOCAL_HTTP_FAIL=$rc" }
"N7_LOCAL_OK at=$([DateTime]::UtcNow.ToString('o')) PERMIT=PENDING_GOVERNANCE" | Tee-Object "$E\n7-local-probe-summary.txt"
```

> **N7 的验收口径**：脚本只把 `NODE_ROUTE_HTTP=200`、`ITEMS`、`REQUEST_ID` 写进节点证据；`PERMIT / EXPLICIT_ALLOW` 与 `T_switch` 由治理面执行人按 §9.2/§10 查询后回填。节点侧 Ops **不得**在 `n7-local-probe.txt` 里写“PERMIT”或“已验收”。

**节点切换失败判据（任一 → R1，F-4）**：

1. 5 分钟内 `mkt.session.node.list` `PERMIT` **< 10 次**（正向判据；15s 轮询应约 20 次/5min）；
2. 出现非预期 403 / `ACTION_DENIED`（响应或决策行）；
3. `resident.log` 出现 **`会话清单拉取失败`** 或 ASCII **`list pending sessions failed`**；
4. 心跳断档 > 60s；
5. `resident` 反复重启。

> **F-4 说明**：`SESSION_FETCH_FAILED` 只存在于 `session-client.mjs` 的错误对象 `.code`；`node-agent.mjs` 打印的是 `console.error('[node-agent] 会话清单拉取失败:', error.message)`，而 `error.message` 是 `list pending sessions failed: HTTP <status> <code>`。因此 **`SESSION_FETCH_FAILED` 在日志中不可检索，grep 它恒为 0（假阴性）**；判据必须用上述两个真实串。

---

## 9. 验证矩阵（窗口内，全部留 requestId / 决策 ID）

> 语义前提：`AUTHZ_PEP_MODE` **仍为 shadow**。因此合法请求的审计行是 `enforced=false`、`pepMode=shadow`；**不要**把 `enforced=false` 误读为“未生效”——授权由 handler 的 `requireNodeSessionRead` 执行。

### 9.1 探针准备

**节点证书探针必须在 `node.win.1` 本机执行**（使用其 mTLS 证书；只读 GET）：

```powershell
$base = 'https://eaagp.lcetron.com:4433'
$resource = 'dshres.tenant-a.node.win.1.dsh.win.1'
# 以 P0 记录的 MTLS_CLIENT_CERT_FILE / MTLS_CLIENT_KEY_FILE / MTLS_CA_FILE 为准；常见落点如下
$cert = 'C:\eaagp\secrets\node.crt'; $key = 'C:\eaagp\secrets\node.key'; $ca = 'C:\eaagp\secrets\ca.crt'
# 仅确认证书路径存在，不打印内容
Get-Item $cert,$key,$ca | Select-Object Name,Length
```

> **私钥边界（2026-12-09 v2，Human 口径）**：**不得在治理面主机 `/opt/eaagp/deploy/mtls/` 或 `/opt/eaagp/secrets/mtls/` 使用 `node.win.1.key` 代节点身份执行 V3/V4/V6/V7 或任何探针**；节点私钥只允许存在于节点本机 `C:\eaagp\secrets`（ACL 收紧）。并行变更 `09f5cb8` 已把治理面私钥从 `deploy/mtls` 迁到 `secrets/mtls`（root-only），但**私钥仍在治理面主机**，风险未消除；见 [`mtls-private-key-custody-review.md`](mtls-private-key-custody-review.md)。若节点本机不可达 → 相关探针 **NOT RUN**，窗口不得据此判 PASS，也不得用治理面私钥“代替节点”完成探针。

> 若实际证书文件名为 `node.pem`/`server.pem` 或路径不同，以 P0 记录的实际路径为准；**不得**复制/伪造他节点证书。

**F-7：探针工具预检（窗口日 13:30 前，只读，不等待窗口）**

窗口内 V4/V6/V7 依赖 `curl` 用 PEM 客户端证书 + 独立私钥。Windows 内置 `curl.exe` 8.22.0 与 Git for Windows `curl` 8.21.0 **都是 Schannel 后端**，对独立 `--key` 文件的支持与 OpenSSL 不同，可能直接握手失败（→ 无决策行 → S5/S6 误判回滚）。因此开窗前必须完成一次只读预检并记录所用工具：

```powershell
# 沿用上方 $base/$cert/$key/$ca；只读 /healthz，不发业务请求、不产生决策行
curl.exe --version | Select-Object -First 1
curl.exe -sS -o NUL -w "PREFLIGHT_HTTP=%{http_code}`n" --cert $cert --key $key --cacert $ca "$base/healthz"

# 若 Schannel 不支持独立 --key，改用 Node（PATH 默认 node v16 不可用，用绝对路径）
& 'C:\Program Files\nodejs\node.exe' -e "
const fs=require('fs'),https=require('https');
const req=https.request({host:'eaagp.lcetron.com',port:4433,path:'/healthz',method:'GET',
  cert:fs.readFileSync(process.argv[1]),key:fs.readFileSync(process.argv[2]),ca:fs.readFileSync(process.argv[3])},
  r=>{console.log('NODE_PREFLIGHT_HTTP='+r.statusCode);r.resume();r.on('end',()=>process.exit(0));});
req.on('error',e=>{console.error('NODE_PREFLIGHT_ERR='+e.code);process.exit(1);});req.end();" $cert $key $ca
```

- 预检成功（HTTP 200）后，窗口内 V4/V6/V7 统一用同一工具；证据 `pre/probe-tool.txt` 记录工具版本/后端/预检输出（**不含证书内容**）。
- 两种工具都失败 → **S0**，不得开窗（探针不可执行时 V4/V6/V7 的结论无意义）。

### 9.2 矩阵

| ID | 场景 | 方法 | 期望 | 证据 |
|---|---|---|---|---|
| V1 | 部署健康 | §7 G5 | 容器 running/restart 0；migrations 70；healthz 200 | `runtime/*.txt` |
| V2 | 新路由存在 | human 探针（下表 9.3 A） | **403 `NODE_IDENTITY_REQUIRED`**（非 404） | 响应 + requestId |
| V3 | 无 policy → 403 | 节点证书探针（B），policy 尚未 apply | **403 `ACTION_DENIED`**，`details.reasonCode=NO_MATCHING_POLICY` | 响应 + 决策行 DENY |
| V4 | 有 policy → 200/PERMIT | 节点证书探针（B），policy 已 apply | **200** `items:[…]`；决策 `PERMIT / EXPLICIT_ALLOW`；`enforced=false`、`pepMode=shadow`、`diff=MATCH` | 响应 + 决策样本 |
| V5 | human 访问新路由 | human 探针（A） | **403 `NODE_IDENTITY_REQUIRED`** | 响应 |
| V6 | 跨节点路径 | 节点证书探针（B）但 `:nodeId=node.lab.c1` | **403 `NODE_IDENTITY_MISMATCH`** | 响应 |
| V7 | 跨租户资源 | 节点证书探针（B）但 `resourceId=dshres.tenant-b.node.win.1.dsh.win.1` | **403 `SHR_RESOURCE_NOT_REGISTERED` 或 `SHR_TENANT_MISMATCH`**，不返回任何 session | 响应 + 决策 |
| V8 | service 身份 | 生产无可用 service 证书；**NOT RUN（生产）**，由 LAB 9/9 覆盖 | 403 `NODE_IDENTITY_REQUIRED` | LAB 证据 |
| V9 | legacy human 路由语义不变（**双分支**） | human 探针（A）`GET /api/v1/market/sessions`：**无** `resourceId`，以及 **带** `resourceId=dshres.tenant-a.node.win.1.dsh.win.1` | **无 `resourceId` → 400 `SES_RESOURCE_REQUIRED`**（`resourceId is required to list pending sessions`）；**有 `resourceId` → 403 `NODE_IDENTITY_REQUIRED`**（该分支早于 B-1，**不是回归**，不得“修成 200”） | 两个响应 + requestId |
| V9b | human 真实读路径未受影响 | human 探针（A）`GET /api/v1/tenants/tenant-a/sessions` | 200（管理员/租户成员基线 allow）；非 200 记录 `reasonCode` 并核对主体角色，属 C1 基线、不归因 B-1 | 响应 |
| V10 | 旧节点兼容 | 节点切换前，旧包 legacy 轮询 | 200；决策 `DENY / NO_MATCHING_POLICY`（预期噪音；2026-11-19 起的 48,325 条历史行仍为 `NO_ROLE_ASSIGNMENT`，属口径变更，不清理） | 决策计数 |
| V11 | 节点切换生效 | N7 | 新路由 PERMIT；legacy `mkt.session.list` 新行 0 | 决策计数 |
| V12 | 自 `T_switch` 起 24h DENY=0 | §10 O1 | 新路由 `DENY=0`（**自 `T_switch` 起算**，并排除 `post/probe-requestids.txt` 登记的窗口探针 `requestId`） | SQL |
| V13 | 24h 5xx=0 | §10 O4 | 日志 `"statusCode":503` 与 5xx **0**；`AUTHORIZATION_UNAVAILABLE` **不作为日志 grep 判据**（只在响应体/错误码表，容器 stdout 不出现） | 日志/SQL |
| V14 | C1 运行态未回归 | §9.3 C（部署后 5 分钟内一次 + 24h 结束时一次） | `node.win.1` registered、心跳 max gap ≤ 60s；RIT 续期 `PERMIT`；无 `RUNTIME_IDENTITY_TENANT_MISMATCH`；`RUNTIME_IDENTITY_MODE=enforce` 未变；`AUTHZ_PEP_MODE` 仍 unset | 决策/日志 |
| V15 | 无副作用 | 表计数 | `policy` 仅 +1 目标行；`tenant_config`/`market_grant`/`market_listing`/`approvals`/`market_session` **不变**（除非会话链路自然产生，需逐项解释） | SQL |

### 9.3 探针命令

**A. human 探针（403 预期）**

优先用真人 SSO cookie（只读）；若窗口内无法取得，可用受控短时 JWT 夹具（`sub=00002018`、`aud=mfg-console`、TTL ≤ 300s），并在证据中标注 `TEST FIXTURE`，不得当作真实 SSO 验收：

```bash
# 服务器：容器自身已有 JWT_SECRET，直接在容器内生成夹具（不落盘、不打印 secret；仅窗口内使用）
TOKEN=$(docker exec deploy-governance-1 node -e '
const {createHmac}=require("crypto");const now=Math.floor(Date.now()/1000);
const p={sub:"00002018",iat:now,nbf:now,exp:now+300,iss:"mfg-governance",aud:"mfg-console"};
const b=Buffer.from(JSON.stringify(p)).toString("base64url");
process.stdout.write(b+"."+createHmac("sha256",process.env.JWT_SECRET).update(b).digest("base64url"));')
curl -sS -o /tmp/v5.json -w 'V5_HTTP=%{http_code}\n' \
  -H "Authorization: Bearer $TOKEN" \
  "https://eaagp.lcetron.com:4433/api/v1/nodes/node.win.1/sessions?resourceId=dshres.tenant-a.node.win.1.dsh.win.1"
cat /tmp/v5.json

# V9-a：legacy human 路由，无 resourceId（期望 400 SES_RESOURCE_REQUIRED）
curl -sS -o /tmp/v9-no-resource.json -w 'V9_NO_RESOURCE_HTTP=%{http_code}\n' -H "Authorization: Bearer $TOKEN" \
  "https://eaagp.lcetron.com:4433/api/v1/market/sessions"
cat /tmp/v9-no-resource.json

# V9-b：legacy human 路由，带 resourceId（期望 403 NODE_IDENTITY_REQUIRED）
curl -sS -o /tmp/v9-with-resource.json -w 'V9_WITH_RESOURCE_HTTP=%{http_code}\n' -H "Authorization: Bearer $TOKEN" \
  "https://eaagp.lcetron.com:4433/api/v1/market/sessions?resourceId=dshres.tenant-a.node.win.1.dsh.win.1"
cat /tmp/v9-with-resource.json

# V9b：human 真实读路径（期望 200；仅证明未被本窗口改动）
curl -sS -o /tmp/v9b.json -w 'V9B_HTTP=%{http_code}\n' -H "Authorization: Bearer $TOKEN" \
  "https://eaagp.lcetron.com:4433/api/v1/tenants/tenant-a/sessions"
cat /tmp/v9b.json
```

> **V9 双分支是 2026-12-09 实测口径（D-3）**：`session-api.ts` 先检查 `resourceId`（缺失 → `400 SES_RESOURCE_REQUIRED`），再对既非 node 也非 service 的主体返回 `403 NODE_IDENTITY_REQUIRED`；旧镜像与新镜像行为相同，**不是 B-1 回归**。V9 必须**两个分支都符合**才算 PASS；**禁止**为让 V9 变成 200 去改 human handler 或打开 human 资源门禁。

**B. 节点证书探针（200/403 预期）**

```powershell
$u = "$base/api/v1/nodes/node.win.1/sessions?resourceId=$resource&status=MANIFEST_READY"
curl.exe -sS -o v4.json -w "V4_HTTP=%{http_code}`n" --cert $cert --key $key --cacert $ca $u
Get-Content v4.json
# 决策：取响应 requestId（若无，取最近 1 分钟 mkt.session.node.list 行）
```

```sql
SELECT decided_at, subject, subject_kind, tenant_id, resource, action, decision, reason,
       environment->>'pepMode' AS pep_mode,
       environment->>'enforced' AS enforced,
       environment->>'diff' AS diff,
       environment->>'requestId' AS request_id
  FROM authorization_decisions
 WHERE environment->>'routeId'='mkt.session.node.list'
 ORDER BY decided_at DESC
 LIMIT 5;
```

期望（V4）：`subject=node.win.1`、`subject_kind=node`、`tenant_id=tenant-a`、`resource=market-session:*`、`decision=PERMIT`、`reason=EXPLICIT_ALLOW`、`pep_mode=shadow`、`enforced=false`、`diff=MATCH`。
`runtimeActor` 为 `null` 属 **B1-4 已知未达成**（纯 mTLS 无 RIT binding），**不作为本窗口失败项**，但必须在证据中如实记录。

**C. C1 运行态冒烟（F-6；G5b 与 24h 结束时各跑一次）**

```sql
-- 心跳与 RIT：最近 5 分钟运行侧审计（表 runtime_audit_event，不是 authorization_decisions）
SELECT action, outcome, reason_code, count(*)
  FROM runtime_audit_event
 WHERE occurred_at >= now() - interval '5 minutes'
   AND action IN ('runtime.node.heartbeat','runtime.instance.heartbeat','runtime.identity.issue')
 GROUP BY 1,2,3 ORDER BY 1,2;

-- 最近一次 RIT 签发：必须 PERMIT，且距今 ≤ 35 分钟（TTL 1800s，提前 60s 续期）
SELECT occurred_at, outcome, reason_code, runtime_identity
  FROM runtime_audit_event
 WHERE action='runtime.identity.issue' AND runtime_identity='runtime:node:node.win.1'
 ORDER BY occurred_at DESC LIMIT 3;

-- 心跳年龄（P0 同款；期望 ≤ 60s）
SELECT id, status, now() - last_seen AS heartbeat_age FROM node WHERE id='node.win.1';
```

```powershell
# 节点侧：F-4 判据；RIT 状态行只在状态变化时打印，故以审计表为准
Get-Content C:\eaagp\logs\resident.log -Tail 100 |
  Select-String -Pattern 'RIT unavailable|RIT config error|会话清单拉取失败|list pending sessions failed'
```

判据：节点/实例心跳与 `runtime.identity.issue` 均 `PERMIT`（`DENY` 0）；`heartbeat_age ≤ 60s`；最近 RIT 签发 `PERMIT` 且未过期；`resident.log` 不出现 `RIT unavailable` / `RIT config error` / `会话清单拉取失败` / `list pending sessions failed`。`RUNTIME_IDENTITY_TENANT_MISMATCH` 只允许出现在显式负向探针的响应中（LB/代理链路出现即 S3b）。

### 9.4 判定

- **V1–V7、V9（400 + 403 两分支）、V9b、V11–V15 全部符合**才算窗口验证通过；V8 明确 `NOT RUN（生产）`，不得写 PASS；V10 只作节点切换前的兼容性观察（期望 200 + `DENY / NO_MATCHING_POLICY`），不单独作为通过门。
- 任一 403/500 非预期、或 V4 不是 PERMIT、或 V12/V13 非 0 → 按 §11 回滚对应层，并 STOP（S3b、S4–S8）。

---

## 10. 24h 观测（O1–O8）

**起算点 `T_switch`（唯一口径，F-3）**：**节点切换成功后（N5 写入 `SESSION_PENDING_ROUTE=nodes`、N6 启动 resident）由 `node.win.1` 自身 15s 轮询产生的首个 `mkt.session.node.list` `PERMIT` 决策的 UTC 时刻**，即 N7 的首个 PERMIT。

- **V4 的探针 PERMIT 不是 `T_switch`**：V4 是 policy apply 后、节点切换前的人工证书探针，只证明“有 policy 可放行”，不作为 24h 起算点。
- **顺序**（与 §3.2 一致）：V3 → policy → V4 → V5/V6/V7（+V9/V10）→ 节点切换（N5/N6）→ **`T_switch`（N7 首个轮询 PERMIT）** → 24h。窗口内全部探针都在 `T_switch` 之前完成。
- **探针排除清单**：`T_switch` 之后若因排障重放任何探针，必须把其 `requestId` 追加到 `post/probe-requestids.txt`；O1/O2/O3 统计时排除该清单（正常流程下清单为空）。
- **N6 启动时刻由节点侧 Ops 回传**：节点侧 Ops 在 N6 启动后立即记录 `N6_START_UTC`（UTC 秒级）到 `C:\eaagp\evidence\b-1-<window>\node\n6-start.txt`，并把该值回传治理面执行人；治理面写入 `post/N6-start.txt` 后再派生 `T_switch`。**`T_switch` 只能由治理面 DB 派生**，节点侧不得自行填写。
- **派生方式**（psql，避免手抄时间）：先用 N6 启动的 UTC 时刻过滤，再 `\gset`：

```sql
-- <N6_START_UTC> 取 node/N6-start.txt 记录的值（N6 启动 resident 的时刻）
SELECT to_char(decided_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') AS t_switch
  FROM authorization_decisions
 WHERE environment->>'routeId'='mkt.session.node.list'
   AND subject='node.win.1' AND decision='PERMIT'
   AND decided_at >= '<N6_START_UTC>'
 ORDER BY decided_at ASC LIMIT 1
\gset
\set T_switch :t_switch
```

若第一条 `PERMIT` 早于 N6 启动时刻，说明取到的是 V4 探针，必须按上述 `decided_at >= '<N6_START_UTC>'` 过滤重取（**不得用 V4 的时间**）。示例值 `'2026-12-09T06:55:00Z'` 仅为格式参考，实际以查询结果为准；`post/summary.txt` 必须记录 `T_switch` 原始 `decided_at` 与所取决策行 `id`。

| # | 指标 | SQL / 命令 | 通过阈值 |
|---|---|---|---|
| O1 | 新路由 DENY 数 | `SELECT count(*) FROM authorization_decisions WHERE environment->>'routeId'='mkt.session.node.list' AND decision='DENY' AND decided_at >= :'T_switch'` **并排除 `post/probe-requestids.txt` 的 `requestId`** | **0** |
| O2 | 新路由 PERMIT 数 / 频率 | 同条件 `decision='PERMIT'` 计数 + 逐小时 | ≈ 5,760/24h（15s 轮询；允许 ±20% 与重启空档）；**逐小时下限 ≥ 200 次/h**，无长时间为 0 |
| O3 | 轮询间隔 | `PERMIT` 决策的 `lag` 最大间隔 | ≤ 60s；`>300s` = 0 |
| O4 | 5xx / 审计失败 | `docker logs --since "$T_switch" deploy-governance-1 2>&1 \| grep -c '"statusCode":5'`；`grep -c '"statusCode":503'` | **0 / 0**；`AUTHORIZATION_UNAVAILABLE` 只在响应体/错误码表，**不作日志判据**（V13） |
| O5 | legacy 新行 | `routeId='mkt.session.list' AND decided_at >= :'T_switch'` | **0**（节点不再轮询 legacy） |
| O6 | 主体/租户 | `SELECT DISTINCT subject, subject_kind, tenant_id` | 仅 `node.win.1 / node / tenant-a` |
| O7 | 心跳 / RIT | §9.3 C 的 `runtime_audit_event` 查询（`runtime.node.heartbeat` / `runtime.instance.heartbeat` / `runtime.identity.issue`）+ 心跳 gap | 心跳 max gap ≤ 60s；RIT 最近一次签发 `PERMIT`；`>300s` = 0 |
| O8 | 开关未变 | `printenv AUTHZ_PEP_MODE`（应无输出）；`printenv RUNTIME_IDENTITY_MODE`（enforce）；`.env.prod` sha 不变 | 三项全部不变 |

逐小时证据：`O1/O2` 每小时快照一条，保存为 `post/hourly-<HH>.tsv`；24h 结束后生成 `post/summary.txt`（含 `T_switch`、`N6_START_UTC`、探针 `requestId` 清单、逐小时计数）并计算 `sha256sum`。

**24h 内出现任一情况 → 立即停止观测并上报/回滚**：O1 > 0（无法归因）、O4 > 0、O5 > 0、**O2 连续 2 个整点小时 < 200 次/h**、O7 心跳断档 > 5min、healthz 非 200 连续 > 1min、发现未登记的 env/compose 变更、节点被重注册/证书变更。

> **观测完成 ≠ 生产准入。** 本窗口只关闭 B-1 的部署与 24h 稳定性；`AUTHZ_PEP_MODE=enforce`、C1 AC7 全绿、C1 AC8 回滚演练、具名 QA/SEC 签核仍是独立门禁。

---

## 11. 回滚（按顺序，禁止跳层）

### R1 节点回 legacy（最快止血，先做）

```powershell
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$E = 'C:\eaagp\evidence\b-1-<window>'
# 用 N2 记录的实际任务名；没有记录时按运行中/就绪的 MfgDshNodeAgent* 唯一任务判定
$taskName = $null
if (Test-Path "$E\n2-task-name.txt") {
  $taskName = ((Get-Content "$E\n2-task-name.txt" -Raw) -replace '^TASK_NAME=','').Trim()
}
if (-not $taskName) {
  $active = @(Get-ScheduledTask | Where-Object { $_.TaskName -like 'MfgDshNodeAgent*' -and $_.State -in @('Running','Ready') })
  if ($active.Count -eq 1) { $taskName = $active[0].TaskName }
}
if (-not $taskName) { throw 'R1_TASK_NAME_UNRESOLVED' }
Stop-ScheduledTask -TaskName $taskName
Start-Sleep -Seconds 3
Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
  Where-Object { $_.CommandLine -match 'resident\.mjs|node-agent\.mjs' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

# 1) 从“实际加载”的配置删除 SESSION_PENDING_ROUTE 行（改前先备份）
#    优先级：RESIDENT_CONFIG（B0 记录的路径）> resident.env > config.env；凡含该行的候选文件都删
$bk = "C:\eaagp\backups\b1-node-$stamp"
New-Item -ItemType Directory -Force $bk | Out-Null
$candidates = @()
$cfgPath = [Environment]::GetEnvironmentVariable('RESIDENT_CONFIG','Machine')
if ($cfgPath) { $candidates += $cfgPath }
$candidates += @('C:\eaagp\node-agent\resident.env','C:\eaagp\node-agent\config.env')
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
foreach ($f in ($candidates | Select-Object -Unique)) {
  if (-not (Test-Path $f)) { continue }
  if (-not (Select-String -Path $f -Pattern '^SESSION_PENDING_ROUTE=' -Quiet)) { continue }
  Copy-Item $f (Join-Path $bk ((Split-Path $f -Leaf) + '.b1'))
  $kept = @((Get-Content $f) | Where-Object { $_ -notmatch '^SESSION_PENDING_ROUTE=' })
  [System.IO.File]::WriteAllText($f, (($kept -join "`r`n") + "`r`n"), $utf8NoBom)
  "REMOVED=$f"
}
# 注意：只改 config.env 而 resident.env 仍含该行 → 变量继续生效，节点仍走 nodes 路由并 403（R1 失败）
# 必须用 UTF-8 no BOM 写回（resident.mjs 不剥 BOM）

# 2) 如需包级回滚：恢复 node-agent 与 bundles 备份
# Copy-Item -Recurse -Force "C:\eaagp\backups\b1-node-$stamp\node-agent\*" C:\eaagp\node-agent
# Copy-Item -Recurse -Force "C:\eaagp\backups\b1-node-$stamp\bundles\*"   C:\eaagp\bundles

Start-ScheduledTask -TaskName $taskName
Start-Sleep -Seconds 20
Get-Content 'C:\eaagp\logs\resident.log' -Tail 30
```

验证：节点重新出现 `mkt.session.list` 200（shadow）；`mkt.session.node.list` 不再新增。

### R2 删除 policy

节点已回 legacy 后执行 §6.5 的 DELETE；验证目标行 0、节点 legacy 仍 200。

### R3 回滚治理面镜像

```bash
cd /opt/eaagp/deploy
docker tag deploy-governance:rollback-b1 deploy-governance:latest
docker compose --env-file .env.prod -f docker-compose.prod.yml up -d --no-deps --force-recreate governance
# 注意：不要加 --build；加 --build 会从当前源码重建，回滚失效
docker inspect -f 'status={{.State.Status}} restart={{.RestartCount}} image={{.Image}}' deploy-governance-1
curl -sS -o /dev/null -w 'healthz=%{http_code}\n' http://127.0.0.1:8080/healthz
```

- 期望：镜像回到 `055be0b3…`，migrations 仍 70（无迁移要回），`.env.prod` sha 不变。
- 若 `rollback-b1` 不存在：从 `/opt/eaagp/backups/b-1-<window>/governance-src` 恢复源码并 `build`（较慢，但确定）；**不得**用全库 dump 恢复来“回滚代码”。
- **源码/镜像一致性（F-5a，必做，二选一）**：R3 只回切镜像，**不会**回滚 `/opt/eaagp/governance` 源码。完成后必须：
  - (a) 从 `/opt/eaagp/evidence/b-1-<window>/pre/governance-src` 逐字节恢复源码（`rm -rf /opt/eaagp/governance && cp -a /opt/eaagp/evidence/b-1-<window>/pre/governance-src /opt/eaagp/governance`，或 `rsync -a --delete`），并用 `diff -r` 记录空差异；或
  - (b) 在证据与变更单登记「**源码=新 / 镜像=旧**」的漂移事实并开修复单，明确漂移解除前**禁止**任何 `docker compose up -d --build`。
- 未来任何一次 `up -d --build`（含无关排障重启）都会从新源码**静默重建 B-1 镜像**；若确实执行了 build，必须重新记录镜像 ID 并说明是否回到 B-1。

### R4 全量恢复（灾难）

仅当 R1–R3 均失败且影响扩大：恢复 B0 dump（会丢失窗口后写入，需 Human/DBA 批准），并恢复源码/节点备份。**不得**删除审计、不得改 `AUTHZ_PEP_MODE` 作为“回滚手段”。

### 回滚演练要求

- 本窗口前，至少完成一次 **非生产 LAB** 的 R1+R3 机械演练（节点配置回 legacy、镜像 tag 回切、healthz 恢复），**必须覆盖 `resident.env` 情形与 R3 源码恢复/漂移登记**，记录耗时；未演练 → STOP（S0）。
- 生产 R1/R2/R3 仅为脚本与命令就绪，**未执行**；本包不把“命令可读”当作“已演练”。
- **2026-12-08 LAB 演练已执行（C-5/C-9 机械证据）**：R1 `resident.env` nodes→legacy **163.83 ms**、R3 新 tag→旧 tag **4.385 s**（healthz 200 / 节点路由 403→404）、源码恢复 **303.10 ms**、C-9 Node 备用探针 **200/TLSv1.3**（Windows/Git Schannel curl 分离 PEM exit 58）；详见 [`b-1-lab-drill-20261209.md`](b-1-lab-drill-20261209.md) 与 [`evidence/b-1-lab-drill-20261209/`](evidence/b-1-lab-drill-20261209/README.md)。**生产 R1/R2/R3 仍 `NOT RUN`；C-5 见证确认已记 CLOSED（Human-attested relay，签署单 §7），不等于生产回滚已演练。C-9 企业 CA 只读连通已于 2026-12-08 在 `node.win.1` 实测 PASS（见 §0 与 [`enterprise-probe-PASS.txt`](evidence/b-1-c9-enterprise-probe-20261208/enterprise-probe-PASS.txt)）。**

---

## 12. 变更单、角色、见证人与停止点

### 12.1 变更单

| 项 | 值 |
|---|---|
| 编号 | `B-1-DEPLOY-20261208-01` |
| 类型 | 生产代码部署（治理面镜像）+ DB 单行 policy + 节点包/配置切换 |
| 影响面 | `node.win.1` 会话发现路由；治理面新增只读路由；不改变 human 路由、不改 env/compose/schema |
| 变更前 | 见 §2.6 / §5 基线 |
| 变更后 | 见 §3.1 |
| 回滚 | R1→R2→R3（§11） |
| 窗口 | **待 Human 重新放行**（上一窗口 2026-12-09 14:00–15:30 CST 已 **ABORTED @ S4**，见 [执行证据](b-1-deployment-evidence-20261209.md)）；开窗日 **G1 严格 > 14:00:00 CST**；24h 观测至 **`T_switch`+24h**（`T_switch` = 节点切换后首个轮询 PERMIT，按 §10 派生）；收窗签核在 `T_switch`+24h 之后 30 分钟；**不得为凑签核时点压缩观测** |
| 备份窗口 | 开窗前 30 分钟完成 B0；**B0 可在 14:00 前，G1 不得在 14:00 前**；F-13 §5.0 未过 → 不开窗 |
| 通信 | 开窗前通知 Manager/SEC/QA；窗口内禁止其他治理面/节点变更；结束发“完成/回滚”通报 |

**窗口选择理由（v2）**：F1–F3 已修复并合入 `integration/eaagp-20261207`（候选 `R` = `0235596`，LAB AC7 14/14）。上一窗口在 G1 提前 6.5 分钟（13:53:27）且 F-13 在 G1–G6 后才触发，暴露两个流程缺陷；下一窗口必须先过 **§5.0 F-13（S0）**、再按 **G1 时间门禁（>14:00:00）** 开始构建，并在开窗日上午重新核对远端 tip、冻结 `R` 与源指纹。若 `R` 有前进或基线漂移，窗口顺延到下一个工作日，**不得**跳过 AC7 复跑、源指纹核对或 F-13 门禁赶窗口。

### 12.2 角色

| 角色 | 具名人 | 职责 | 状态 |
|---|---|---|---|
| Human（批准人） | Human | 批准窗口/范围/回滚；接受残余风险 | 本次仅授权“准备”；执行需另行放行 |
| 执行人（治理面 Ops） | 刘国良（`00002018`） | B0、G1–G7、policy、治理面验证、决策查询、证据汇总 | 待执行 |
| **节点侧 Ops** | **待指定（节点管理员）** | **在 `node.win.1` 本机执行 N1–N7、回传脱敏证据；不参与治理面签署；不得把节点私钥带出节点** | **待指定** |
| 见证人（第二人） | 黄国庆（`00001509`） | 独立核对 W-0…W-9（开窗前）与 W-1…W-7（窗口内），签署 | **开窗前 CLOSED（Human-attested relay，2026-12-08 14:40；非亲笔，原件待补）**；窗口内仍待逐项签（本包不代签） |
| 回滚批准人 | Human | 触发 R1–R4 的最终决定 | 待授权 |
| QA | 具名 QA | 独立复算验证矩阵与 24h 数据 | **本窗口 E-6 豁免**（Human override；准入前必须补具名 QA） |
| SEC | 具名 SEC | F1–F3、B-1 主体/资源边界、直写 policy 的审计口径 | **本窗口 E-6 豁免**（Human override；准入前必须补具名 SEC） |
| DBA（如需） | — | 全库 dump/恢复（仅 R4） | 待指定 |

> 双人规则：执行人 + 见证人；见证人独立执行只读命令核对，不替代 QA 复算与 SEC 书面结论。**本文件所有签署栏留空。**

### 12.3 见证人确认项（窗口内 W-1…W-7；开窗前 W-0…W-9 见签署单）

| # | 确认项 | 期望 |
|---|---|---|
| W-1 | 源与镜像 + G1 时间 | `R` 含 `9cdcdf0` + F1–F3；archive sha 与 §2.3 一致；新镜像 ID 已记录；dist 标记通过；**G1 实际开始时间 >14:00:00 CST 且 `runtime/g1-start.txt` 已留证**（早于/等于 14:00 即 S0，不得进入 G2） |
| W-2 | policy 行 | 恰好 1 行：`node.win.1 / market-session:* / mkt.session.read / NULL / allow`；无 `market:*`、无 deny、**`market-session:*` / `mkt.session.read` 域内无其他 allow（§5.0 A3 / §6.3 复核 0 行）**；**`policy#13` 仍是 §5.0 A1 基线（`knowledge.retrieve` / tenant-a / allow），未修改**；**按 §6.1 精确语义签署**（动作级 `market-session:*` allow，不是“只能读发现”） |
| W-3 | 无 policy 403 | 节点证书探针 403 `ACTION_DENIED` / `NO_MATCHING_POLICY`，有决策行 |
| W-4 | 有 policy 200/PERMIT | 探针 200；决策 `PERMIT / EXPLICIT_ALLOW`、`pepMode=shadow`、`enforced=false` |
| W-5 | 负向 403 / V9 双分支 | human 新路由 403 `NODE_IDENTITY_REQUIRED`；跨节点 403 `NODE_IDENTITY_MISMATCH`；跨租户 403 `SHR_*`；legacy human 无 `resourceId` 400 `SES_RESOURCE_REQUIRED`、有 `resourceId` 403 `NODE_IDENTITY_REQUIRED` |
| W-6 | 节点切换 | 实际任务名已记录且与 N2/N6 一致；`SESSION_PENDING_ROUTE=nodes` 恰好 1 行（UTF-8 no BOM）；节点侧 N7 本机 200/items；治理面新路由 PERMIT 出现、5 分钟 ≥10 次、legacy 新行 0；**`resident.log` 无 `会话清单拉取失败` / `list pending sessions failed`** |
| W-7 | 24h 与未变项 | O1=0、O4=0、O5=0；**`T_switch` 唯一且可复算（记录其 `decided_at` 与决策行 id）**；`AUTHZ_PEP_MODE` 仍 unset、`RUNTIME_IDENTITY_MODE=enforce` 未变、env/compose sha 未变 |

> **开窗前就绪签署单独成单**：[`b-1-witness-signoff-sheet.md`](b-1-witness-signoff-sheet.md)（W-0…W-9 + QA-1/2 + SEC-1/2，签名/时间留空）。本节 W-1…W-7 是**窗口内**逐项确认，不并入该单，也不因该单签署而视为已完成。

### 12.4 停止点（STOP）

| # | 条件 | 动作 |
|---|---|---|
| S0 | 授权/窗口/见证人缺失；B0 未完成；回滚演练未做；**F-13 §5.0 未过（A1 不符 / A2 非 0 / A3 非 0 / A4 无法解释）**；**G1 实际开始时间 ≤14:00:00 CST 或未记录**；**探针工具预检未通过（F-7）**；基线不符（env、镜像、migrations、`AUTHZ_PEP_MODE`、`policy#13`） | **不开窗 / 立即停止** |
| S1 | G0 未过：F1–F3 未进入 `R`、AC7 未 14/14、B-1 9/9 或回归/tsc 失败 | **停止构建**；不部署 |
| S2 | 源归档/树/镜像标记不符；构建失败 | 停止；不替换容器 |
| S3 | 部署后 healthz ≠ 200、migrations ≠ 70、容器 restart > 0 | **R3** 回滚镜像 |
| S3b | 部署后 5 分钟内 C1 冒烟失败（心跳非 PERMIT、RIT 未续期、出现 `RUNTIME_IDENTITY_TENANT_MISMATCH`、心跳 gap > 60s） | **R3**（policy/节点尚未动，R1/R2 不适用） |
| S4 | 无 policy 探针不是 403（尤其 200）；或 `precheck-f13-market-session.tsv` 非 0 行；或 `policy13-baseline-apply.tsv` 与 §5.0 A1 不一致 | 停止；**R3**；不插 policy；非 0 行交 SEC |
| S5 | policy apply 报错，或无 policy→有 policy 探针不是 200/PERMIT | **R2 + R3**（节点尚未切换，**R1 不适用/no-op**） |
| S6 | human/跨节点/跨租户任一不符合（含 V9 双分支不符） | 停止；**R2 + R3**（节点尚未切换，**R1 不适用/no-op**） |
| S7 | 节点切换后 5 分钟 PERMIT **< 10 次**、出现 403、`resident.log` 出现 `会话清单拉取失败` / `list pending sessions failed`、心跳断档 > 60s、resident 反复重启 | **R1**（节点回 legacy） |
| S8 | 24h 内 O1>0（非负向）、O4>0、O5>0、healthz 异常 | **R1→R2→R3（按需）**；上报 Human/SEC |
| S9 | 任何人提出顺带改 `AUTHZ_PEP_MODE`、改 env/compose、删审计、放宽 `market:*` | **拒绝并记录**；不在本窗口范围 |

### 12.5 签署（留空，不代签）

```
B-1 部署窗口 B-1-DEPLOY-20261208-01

执行人（治理面）：刘国良（00002018） 签名：__________________  时间：____________（CST）
节点侧 Ops（N1–N7）：               签名：__________________  时间：____________（CST）
见证人：黄国庆（00001509）        签名：__________________  时间：____________（CST）
                                  确认：☐ W-1 ☐ W-2 ☐ W-3 ☐ W-4 ☐ W-5 ☐ W-6 ☐ W-7
回滚批准人：Human                 签名：__________________  时间：____________（CST）
Human（批准执行窗口）：            签名：__________________  时间：____________（CST）
QA（独立复算）：                   签名：__________________  时间：____________（CST）
SEC（书面结论）：                  签名：__________________  时间：____________（CST）

状态：PREPARED v2 / NOT RUN — 本包未执行、未部署、未改 env、未写库；
      上一窗口 2026-12-09 ABORTED @ S4（F-13 旧口径命中 policy#13）/ R3 已回滚，
      v2 按 Human 裁定 A 修正 F-13、V9、G1、F-8，并新增节点侧 Ops N1–N7。
```

> **签署状态（2026-12-09 v2，供窗口前核对）**：开窗前 **C-6 = CLOSED（Human-attested relay，2026-12-08 14:40，黄国庆 W-0…W-9）**、**C-5 见证确认 = CLOSED（Human-attested）**、**E-6 = 上一窗口 QA/SEC 具名签署豁免（准入前必须补；下一窗口是否沿用由 Human 重新裁定）**；**不是亲笔签署、不是 QA/SEC 已签**。v2 修订不改变任何签署状态；窗口内 W-1…W-7 仍须见证人当日逐项勾选/签署，本代码块内所有签名与时间保持空白。

---

## 13. 证据清单

### 13.1 服务器证据（`/opt/eaagp/evidence/b-1-<window>/`）

| 文件 | 内容 |
|---|---|
| `pre/old-image.txt`、`pre/rollback-image-inspect.txt` | 旧镜像 ID / created；回滚 tag |
| `pre/env-compose.sha256`、`pre/env-lines.txt`、`pre/runtime-mode-count.txt`、`pre/authz-pep-mode-count.txt` | env/compose 指纹；证明未改 |
| `pre/mfg_governance-b1-before.dump` + `.sha256` | 全库备份 |
| `pre/policy-before.tsv` | policy 前快照 |
| `pre/f13-policy13-baseline.tsv`、`pre/f13-target-row-count.txt`、`pre/f13-market-session-conflicts.tsv`、`pre/f13-policy-total.txt` | **F-13 A 开窗前置证据（§5.0，P0 之前）**：`policy#13` 基线、目标行 0、market-session 域冲突 0、policy 总数 |
| `pre/archive.sha256`、`pre/governance-src/` | 净源/源码备份 |
| `pre/resident-config-path.txt`、`pre/task-name.txt`、`pre/probe-tool.txt` | `RESIDENT_CONFIG` 实际路径（F-5b）；实际托管 resident 的任务名；探针工具版本/后端/预检输出（F-7，不含证书） |
| `policy/sql.sha256`、`policy/apply.txt`、`policy/precheck-f13-market-session.tsv`、`policy/policy13-baseline-apply.tsv` | SQL 指纹与 psql 输出（含前后行）；apply 前 market-session 域冲突复核（期望 0 行）；`policy#13` 基线复核 |
| `runtime/build.txt`、`runtime/new-image.txt`、`runtime/dist-markers.txt`、`runtime/up.txt`、`runtime/c1-smoke-*.txt`、`runtime/g1-start.txt` | 构建/替换/启动；G1 实际开始时间（**必须 >14:00:00 CST**）；G5b 冒烟结果（F-6） |
| `node/` | 治理面归档的节点侧 N1–N7 脱敏证据（节点本机原文件在 `C:\eaagp\evidence\b-1-<window>\`）：`n1-verify.txt`、`n2-task-name.txt`、`n3-backup-*`、`n4-copy.txt`、`n5-config.txt`、`n6-start.txt`、`n6-log-*`、`n7-local-probe*.txt`；**不含私钥/证书内容或 resident.env 全文** |
| `post/v1..v15-*.json/txt`（含 `v9b-*`） | 每个探针的响应 + requestId/决策 ID |
| `post/probe-requestids.txt` | 窗口探针 `requestId` 清单（`T_switch` 之后重放探针时供 O1/O2/O3 排除） |
| `post/hourly-*.tsv`、`post/summary.txt` | 24h 逐小时与汇总（含 `T_switch`、`N6_START_UTC`、探针排除清单） |
| `README.md` + `SHA256SUMS` | 封存清单（`sha256sum -c` 全 OK） |

### 13.2 仓库证据

| 文件 | 内容 |
|---|---|
| [`deploy/b-1-apply-policy.sql`](../../deploy/b-1-apply-policy.sql) | 幂等 SQL（sha256 `ba4b2dd8…dd29`） |
| [`deploy/b-1-policy-selftest.mjs`](../../deploy/b-1-policy-selftest.mjs) | 可复跑的 SQL 自测（embedded PG；13/13 PASS） |
| [`evidence/b-1-policy-sql-20261208/README.md`](evidence/b-1-policy-sql-20261208/README.md) | SQL 本地自测 13/13 输出摘要与边界 |
| 本文件 | 部署包/矩阵/回滚/停止点 |
| G0 测试日志（执行时归档） | B-1 9/9、AC7 14/14、回归、tsc |

---

## 14. 未做 / 限制（必须保留）

- **未执行**：未连生产、未跑 SQL、未改 env/compose、未构建/部署镜像、未部署/升级节点包、未重启、未在治理面/节点发请求（**例外**：C-8 于 2026-12-08 仅通过 SSH 上传节点包静态文件到 `/opt/eaagp/console/dist/tools/` 并做 HTTPS GET 复核，见 §2.3/§2.5 与 [证据](evidence/b-1-node-pkg-20261208/README.md)）。
- **F1–F3 已修复并合入 `origin/integration/eaagp-20261207`（`c96a532`）**：LAB AC7 **14/14 PASS、0 `KNOWN_GAP`**（`shadowFolded` 12/12、N14 403、N12 `RUNTIME_SESSION_NOT_FOUND`）；生产 AC7-08/09 仍 **NOT RUN**，不得把 LAB 写成生产验收。
- **`R` 已冻结（C-7）**：annotated tag `b1-r-0235596`（对象 `350cf99a…2bbf`，peel `0235596…e953`）已 push origin；`git archive 0235596 governance` 复算 sha256 `bfeea409…b62f04` / **10,280,960 B**、`R:governance` tree `6a875d6d…`；**`R` 非工作分支 HEAD 祖先（merge-base `b55226c`），构建/部署必须取 tag/archive，不得用工作分支 HEAD 代替**（详见 [`b-1-c6-c7-c9-status-20261208.md`](b-1-c6-c7-c9-status-20261208.md) §2）。
- **SQL 仅本地最小 schema 自测**（13/13），不是生产库执行；生产结果以 §6.3 psql 输出为准。
- **B-1 已知未达成 B1-4**：纯 mTLS 节点无 RIT `runtimeBinding` → `environment.runtimeActor=null`；本窗口不修，证据中如实记录。
- **V8（service 身份 403）生产 NOT RUN**；由 LAB 9/9 覆盖，不得写生产 PASS。
- **生产回滚未演练**（仅命令/脚本就绪）；非生产 LAB 的 R1+R3 演练（含 `resident.env` 情形、R3 源码恢复/漂移登记）为窗口前置（S0），**已于 2026-12-08 执行（机械 PASS）**，见 [`b-1-lab-drill-20261209.md`](b-1-lab-drill-20261209.md)；**生产 R1/R2/R3 仍 `NOT RUN`；C-5 见证确认已记 CLOSED（Human-attested relay，签署单 §7），不改变“生产未演练”事实。**
- **探针工具预检（F-7）已执行（C-9 PASS）**：Schannel 风险已确认、Node `https` 备用探针可用、`node.win.1` 企业 CA 只读连通实测 **200 / TLSv1.3 / `TLS_AES_128_GCM_SHA256` / authorized=true / ERROR none**（2026-12-08，[`enterprise-probe-PASS.txt`](evidence/b-1-c9-enterprise-probe-20261208/enterprise-probe-PASS.txt)）；**5 分钟 C1 冒烟（F-6）仍待窗口内 G5b 执行**。精确时分 / `PROBE_BODY` 仍待补；见证确认按 C-6 Human-attested relay（签署单 §7）。
- **R3 源/镜像漂移未演练**：回滚只回切镜像，源码恢复或漂移登记为 R3 完成条件（F-5a）；`RESIDENT_CONFIG` 实际路径需 B0/P0 落证（F-5b）。
- **`SESSION_FETCH_FAILED` 不可作为日志判据**：该串只在 `node-agent/session-client.mjs` 的错误对象 `.code`；日志实际输出 `会话清单拉取失败` + `list pending sessions failed: HTTP …`（F-4）。
- **24h 观测、5xx=0、业务表计数、跨租户真实节点负向**全部为 **NOT RUN**，需窗口执行。
- **未删除** 48,325 条历史 DENY（其理由码仍为 `NO_ROLE_ASSIGNMENT`，新行为 `NO_MATCHING_POLICY`，属口径变更、不改写）；**未改** legacy human 路由语义：human 访问 `/api/v1/market/sessions` **无 `resourceId` → 400 `SES_RESOURCE_REQUIRED`、有 `resourceId` → 403 `NODE_IDENTITY_REQUIRED`**（2026-12-09 新/旧镜像实测一致，非 B-1 回归）；未启用 `AUTHZ_PEP_MODE`。
- **F-13 采用 Human 裁定 A（2026-12-09）**：`policy#13`（`knowledge.retrieve` / tenant-a / allow）登记为已知基线；F-13 检查限定 `market-session:*` / `mkt.session.read` 域（含 `action='*'`，因其可命中该动作），并前移为 **§5.0 / S0**。**未修改、未删除 `policy#13`**。
- **V9 已按 2026-12-09 实测改为双分支**：无 `resourceId` = 400 `SES_RESOURCE_REQUIRED`；有 `resourceId` = 403 `NODE_IDENTITY_REQUIRED`。上一窗口只测了无 `resourceId` 分支（400），不能据此判 V9 PASS。
- **G1 时间门禁**：G1 必须 **>14:00:00 CST** 并记录 `runtime/g1-start.txt`；上一窗口 13:53:27 提前 6.5 分钟（D-1），v2 已把“提前/未记录”列为 **S0**。
- **F-8 已修正**：`.bak-*` 是 **git 跟踪的发布源**（`git ls-tree -r 0235596 governance` 计 88 个），随 archive 进入净源是正确结果；`rsync --delete` 用于清除未跟踪残留，不是“删除 .bak”。`.bak-*` 不参与 `tsc`。
- **节点侧 Ops 段已新增（N1–N7）**：下载/校验 p1-25-b1、备份、停 resident、替换、写 `SESSION_PENDING_ROUTE=nodes`、启动、节点侧 200、治理面 PERMIT；**节点私钥只允许在节点本机**，**不得在治理面主机 `/opt/eaagp/deploy/mtls/` 或 `/opt/eaagp/secrets/mtls/` 使用 `node.win.1.key`**（D-5/`09f5cb8` 风险，见 [`mtls-private-key-custody-review.md`](mtls-private-key-custody-review.md)）。
- **mTLS 私钥保管问题仍 OPEN（已部分处置）**：D-5 时治理面主机 `deploy/mtls/node.win.1.key` 为 600 `cocomao`；并行变更 `09f5cb8` 已迁到 `secrets/mtls`（700 root / 600 root）并清空原目录，但**私钥/CA 私钥仍在治理面主机、未轮换**，A（节点唯一+轮换）与 C（秘管/HSM）未完成；本包**未执行**任何迁移、删除、轮换。见 [`mtls-private-key-custody-review.md`](mtls-private-key-custody-review.md)。
- **本次修订（2026-12-08，文档层，初版）**：按 SEC/QA `CONDITIONAL` 复核 [`sec-qa-b-1-deploy-review.md`](sec-qa-b-1-deploy-review.md) 修正 F-1（V9 → 403）、F-2（`NO_MATCHING_POLICY`）、F-3（`T_switch` 唯一定义）、F-4（日志判据/O4），并落地 F-5/F-6/F-7/F-9/F-13 的文档口径；**未改 SQL 文件（sha256 仍 `ba4b2dd8…dd29`）、未改任何生产配置、未执行任何窗口动作**。
- **本次修订（2026-12-09，文档层，v2）**：按 2026-12-09 窗口证据（[`b-1-deployment-evidence-20261209.md`](b-1-deployment-evidence-20261209.md)）与 Human 裁定，修正 F-13（A）、V9（400/403 双分支）、G1（>14:00 + S0）、F-8（`.bak-*` 已跟踪）；新增节点侧 Ops N1–N7 与私钥禁令；新增 [`b-1-node-side-ops-card.md`](b-1-node-side-ops-card.md) 与 [`mtls-private-key-custody-review.md`](mtls-private-key-custody-review.md)。**仍未执行任何窗口动作；SQL 文件未改（sha256 `ba4b2dd8…dd29`）；未改生产、未动私钥。**

---

## 15. 参考

- [B-1 问题登记](b-1-get-sessions-pdp-issue.md) §2/§5/§6
- [B-1 修复实现](b-1-fix-implementation.md) §3/§5/§6/§8
- [C1 AC7 负向矩阵](c1-ac7-negative-matrix.md) §4（F1/F2/F3）、§5
- [C1 Enforce 变更单](c1-enforce-change-record-20261208.md) §4（append-only/生效证明）、§7（R1 回滚）、§11（只读复现）
- [C1 非生产回滚演练](c1-rollback-drill.md)
- [B-1 部署前 SEC+QA 独立复核（CONDITIONAL）](sec-qa-b-1-deploy-review.md) §2.4/§3.3/§3.4/§6/§7（F-1…F-13、C-1…C-9）
- [B-1 开窗见证人 / QA / SEC 签署单](b-1-witness-signoff-sheet.md)（W-0…W-9 + QA-1/2 + SEC-1/2，留空不代签）
- [2026-12-09 B-1 部署窗口执行证据（ABORTED @ S4 / R3 已回滚）](b-1-deployment-evidence-20261209.md) §6（F-13 命中 `policy#13`）、§8（D-1/D-2/D-3/D-5/D-6）
- [节点侧 Ops 一页卡（N1–N7）](b-1-node-side-ops-card.md)
- [mTLS 私钥保管复核（迁移前后双层事实）](mtls-private-key-custody-review.md)
- 代码：`governance/src/route-security.ts`（`mkt.session.node.list`）、`governance/src/delivery/session-api.ts`（`NODE_SESSION_PATHS` / `requireNodeSessionRead` / `SES_RESOURCE_REQUIRED`）、`governance/src/pdp.ts`（node 主体匹配，`action='*'` 与 `resource LIKE` 语义）、`node-agent/session-client.mjs`（`pendingRoute`）、`node-agent/node-agent.mjs`（`会话清单拉取失败`）
- SQL：[`deploy/b-1-apply-policy.sql`](../../deploy/b-1-apply-policy.sql)

---

## 16. 变更记录

| 日期 | 变更 |
|---|---|
| 2026-12-08 | 初版：固定 R/构建门禁、B0/P0、幂等 policy SQL 与本地 13/13 自测、治理面/节点切换步骤、V1–V15 矩阵、24h O1–O8、R1–R4 回滚、W-1…W-7、S0–S9；**只准备，未执行** |
| 2026-12-08 | 按 SEC/QA `CONDITIONAL` 复核 [`sec-qa-b-1-deploy-review.md`](sec-qa-b-1-deploy-review.md) 修订：**F-1** V9 human legacy → 403 `NODE_IDENTITY_REQUIRED`（+V9b human 真实读路径）；**F-2** V10/§3.3 理由码 → `NO_MATCHING_POLICY`（历史行不改写）；**F-3** `T_switch` 唯一定义（N7 首个轮询 PERMIT，派生 SQL + 探针排除清单）+ V4/V6/V7 顺序澄清；**F-4** 日志判据改 `会话清单拉取失败`/`list pending sessions failed`，O4/V13 改 `"statusCode":503`；非阻断：F-5 R1 `RESIDENT_CONFIG` 参数化 + R3 源码/镜像漂移二选一、F-6 新增 G5b/S3b 五分钟 C1 冒烟、F-7 探针工具预检与 Node 备用探针、F-9 `market-session:*` 精确语义、F-13 `action='*'` 前置查询；§9/§10/§13/§14 同步。**仍未执行任何窗口动作；SQL 文件未改（sha256 `ba4b2dd8…dd29`）** |
| 2026-12-08 | **C-8 闭合（构建/校验/发布，不含部署）**：节点包 `1.0.0-p1-25-b1` 从 `HEAD=00dc624` 干净检出构建（payload 树与 `R=0235596` 一致），zip sha256 `da353ff1…67ccb` / 207,318 B / 72 文件；`verify-node-pkg` **15/15 PASS**、确定性重建同 sha、node-agent 全量 **298/298 PASS**；发布到 `/opt/eaagp/console/dist/tools/`，URL 实测 200/`application/zip`/207,318 B 且下载体与已安装文件逐字节一致；顺带闭合 **F-8**（§2.4 步骤 3 改 `rsync -a --delete` + 步骤 3b `diff -r` 空差异硬校验，避免 `.bak-*` 残留进入构建上下文）；§0/§2.3/§2.4/§2.5/§14 同步。**未部署节点**；`RESIDENT_CONFIG` 实际路径取证 **NOT RUN**（需在 `node.win.1` 执行）。证据：[`evidence/b-1-node-pkg-20261208/`](evidence/b-1-node-pkg-20261208/README.md) |
| 2026-12-08 | **C-5/C-9 LAB 机械演练（EXECUTED；机械 PASS，待见证人）**：R1 `resident.env` nodes→legacy 163.83 ms（路径 `/nodes/node.win.1/sessions`→`/market/sessions`，配置逐字节恢复）；R3 新 tag→旧 tag 4.385 s（healthz 200 / 路由 403→404），恢复新 tag 4.245 s，迁移均 70；源码恢复 303.10 ms、清单一致、B-1 标记 0；C-9 确认 Windows/Git Schannel curl 分离 PEM exit 58、PFX exit 35，Node `deploy/b-1-mtls-probe.mjs` 对 test CA mTLS 200/TLSv1.3。详见 [`b-1-lab-drill-20261209.md`](b-1-lab-drill-20261209.md) 与 [`evidence/b-1-lab-drill-20261209/`](evidence/b-1-lab-drill-20261209/README.md)。**生产 R1/R2/R3、企业 CA/生产目标连通、见证人签署仍 `NOT RUN`。** |
| 2026-12-08 | **C-7 `R` 冻结（技术闭合）+ C-9 企业 CA 探针（部分闭合）+ `deploy/*.sql` eol=lf**：annotated tag `b1-r-0235596`（对象 `350cf99a…2bbf`，peel `0235596…e953`）已 push origin；`git archive 0235596 governance` 复算 sha256 `bfeea409…7b62f04`/10,280,960 B、`R:governance`=`HEAD:governance`=`6a875d6d…`、policy SQL `ba4b2dd8…dd29` 未变；**注意 `R` 非工作分支 HEAD 祖先（merge-base `b55226c`），构建必须用 tag/archive**；`.gitattributes` 增加 `deploy/*.sql text eol=lf`（`a693acf`）；企业 CA 只读探针 `deploy/b-1-enterprise-ca-probe.mjs`（固定 `GET /healthz`、`rejectUnauthorized:true`、无 token/无写入、失败 exit 2）LAB 9/9（200/TLSv1.3/authorized、错误 CA、无客户端证书 alert 116、404、参数错误；Node 24 + 16），发布 `/opt/eaagp/console/dist/tools/b1/`：200 / `text/javascript` / sha `2ff406f4…` / 逐字节一致。**C-6 未闭合（具名见证人/QA/SEC 属 Human，不代签）；C-9 企业 CA/生产只读连通与见证人 `NOT RUN`；未部署、未改生产、未连生产 healthz。** 详见 [`b-1-c6-c7-c9-status-20261208.md`](b-1-c6-c7-c9-status-20261208.md) 与 [`evidence/b-1-c9-enterprise-probe-20261208/`](evidence/b-1-c9-enterprise-probe-20261208/README.md) |
| 2026-12-08 | **C-9 → PASS（企业 CA 只读连通）；C-6/C-5 → CLOSED（Human-attested relay）；E-6 override**：Ops 在 `node.win.1` 实测 `https://eaagp.lcetron.com:4433/healthz` = **HTTP 200 / TLSv1.3 / `TLS_AES_128_GCM_SHA256` / CN `*.lcetron.com` / SENT+AUTHORIZED=true / 90 ms / ERROR none / PASS**（输出归档 [`enterprise-probe-PASS.txt`](evidence/b-1-c9-enterprise-probe-20261208/enterprise-probe-PASS.txt)；精确时分/`PROBE_BODY` 待补）；Human 2026-12-08 14:40 转达黄国庆确认 W-0…W-9 → **C-6 CLOSED（Human-attested，非亲笔）**、**C-5 见证确认 CLOSED（Human-attested）**；具名 QA/SEC 按 **E-6** 本窗口豁免、准入前必须补；§0/§12.2/§12.5 同步。**仍未部署、未写库、未改 env/compose、未切节点；准入仍 `NOT ADMITTED`。** |
| **2026-12-09** | **v2 修订（文档层；未执行）**：上一窗口 **ABORTED @ S4 / R3 已回滚**（[证据](b-1-deployment-evidence-20261209.md)）。**F-13 采用 Human 裁定 A**：`policy#13` 登记为已知基线，检查限定 `market-session:*` / `mkt.session.read`（含 `action='*'`），前移到 **§5.0 / S0**；**V9 改为双分支**（无 `resourceId` 400 `SES_RESOURCE_REQUIRED`；有 `resourceId` 403 `NODE_IDENTITY_REQUIRED`）；**G1 严格 >14:00:00 CST 并留证，提前即 S0**；**F-8 修正**（`.bak-*` 为 git 跟踪发布源，88 个；`rsync --delete` 清未跟踪残留）；新增 **§8.1 节点侧 Ops N1–N7**（下载/校验/备份/停/替换/写 `SESSION_PENDING_ROUTE=nodes`/启动/节点侧 200/治理面 PERMIT），明确**不得在治理面主机使用 node 私钥**；新增 [节点侧 Ops 一页卡](b-1-node-side-ops-card.md) 与 [mTLS 私钥保管复核](mtls-private-key-custody-review.md)；§0/§2.2/§2.4/§2.6/§3.2/§5–§16 同步。**未改 SQL（sha256 `ba4b2dd8…dd29`）、未部署、未写库、未改 env/compose、未动私钥。** |
| **2026-12-26** | **item 117 阶段 1 文档同步（docs-only；未执行任何生产步骤）**：按 Owner 2026-12-26 定案（阶段 1 仅离线准备；12-26 升级窗口取消）同步 B-1 历史运维文档——旧节点包 `1.0.0-p1-25-b1`/`da353ff1…` 标 **superseded**，C1 LF 冻结身份（基线 `1.0.0-p1-25-b1-lf1`/`c1db68ad…91630`；目标 `1.0.0-p1-26-item117-lf1`/`782963ab…bd2a0`）见 PR #177 §2.3 与 PR #183；唯一规范任务改为 `MfgDshNodeAgentSystem`（SYSTEM/Highest、仅 Boot、PT0S、RestartOnFailure 3×PT1M、电池允许），遗留 `MfgDshNodeAgentResident` 由 Owner 2A-2 独立节点维护窗口备份 XML 后禁用（不删除）、不新增 Logon 触发；PR #183 `install-resident-task.cmd`（tombstone）与 `install-system-task.cmd`（按导出 XML、需 `/INSTALL`，RECONSTRUCTED/PENDING A/C REVIEW）均未执行；N2 显式过滤 Disabled 遗留任务；N4 同步复制两目录/清理 2 非清单测试文件/allowlist/启动前 72/72 raw 校验；S0-4 配置收敛（`_FILE` 优先 + 受限 `session-trusted-public-keys.json` + 卫生项）在Owner 2A-2 独立节点维护窗口，升级窗口维持零配置变更；真实引擎凭据未交付 E-09 NOT RUN；不称 M4 PASS/准入/item 182 已验证。**未改 SQL、未部署、未写库、未改 env/compose、未动节点/生产。** |
