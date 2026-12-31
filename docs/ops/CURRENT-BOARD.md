# EAAGP 仓内单一滚动总览板（CURRENT-BOARD）

> **定位与维护约定**：本文件依 Owner 2026-12-30 `item 295 event e4772` 拍板定案，作为 EAAGP **仓内单一滚动总览板（持续覆写，不按日期分裂）**，严格遵循 [07-MULTI-BOT-OPERATIONS.md](../collaboration/07-MULTI-BOT-OPERATIONS.md) `§8` 数据契约与 [BOT-REGISTRY.md](../collaboration/BOT-REGISTRY.md) 权威名录。所有里程碑与状态必须对应仓内可核验事实或正式 ref；未实跑项一律如实标注 `NOT RUN`，绝不以局部/模拟测试冒充真实外部系统或生产验收。

---

## 1. 顶部状态与红线锚点

### 1.1 运行态势快照（`board_meta`）

| 锚点字段 | 当前权威值 | 说明 / 依据 |
|---|---|---|
| **更新时间戳（`updated_at_cst`）** | `2026-12-31 晨间 CST` | 持续覆写维护，不按日期新建分裂看板（闭环 PR `#203` 独立 QA Obs 2） |
| **主干基线（`mainline_base`）** | `feat/eaagp001-ontology-skill @ ad99e9ab` | 已合入 PR `#203`（`c80f51e5`）、PR `#204`（`d2113608`）、PR `#205`（`afba7d15`）、PR `#207`（`ad99e9ab`） |
| **生产宿主机 `10.0.6.185` 状态（只读锚点）** | 运行 `43d4638d`（不可变本地 tag `-r2`，migrations `88`/v82），**切后 24h 稳定观察期至 `2026-12-31 17:50:25 CST`** | 100% 零清理保留（历史加密备份 `1320`/`1725`、离线私钥异址独立保管、`830ec81c` 回滚镜像、attempt1 证据与 `node.win.1` 对象均未删除）；`MARKET_*` OFF、`AUTHZ_PEP_MODE` unset、`AUTH_DISABLED=false`、PR-A/PR-B Phase 2 全部新开关默认 OFF；准入维持 **`CONDITIONALLY ADMITTED`** |
| **治理双出口收敛** | **严格双出口**：`任务总控`（出口 #1：全局进度看板 / 防停摆）+ `决策助理`（出口 #2：唯一审批 / 合批出口与 L2 应急） | 其余 Execution / Assurance / Design Bot 严禁直连刷屏 Owner；Legacy `manager agent`（`ARCHIVED_REUSABLE`）无活跃提醒、无锁、无出口 |
| **L1 待决队列（`needs_human_count`）** | 早间 `09:30 CST` **3/3 已全部合并闭环**（PR `#204`/`#205`/`#207`）；晚间 `20:30 CST` 当前排队 **`2 / 3`**（余 1 槽） | 晚间 `20:30 CST` 在队：PR `#206`（PR-A Phase 2）+ PR `#208`（PR-B Phase 2）；硬上限 `≤ 3`，队列满额自动切 L0 自治池，L2 高危随时强阻断 |
| **生产窗互斥锁（`mutex_locks`）** | **`10.0.6.185` 单窗锁未新占（NONE）** | 切后 24h 稳定观察期至 `2026-12-31 17:50:25 CST` 内严禁无授权操作；共享锁由 `任务总控` 串行仲裁 |
| **M4 阶段门总态** | **`NOT PASS`**（`10/24` 原已闭环 + `7` 项纯离线工程/对账已由 PR `#207` 落干 + `7` 项外部/Owner 保留） | PR `#207` 仅属 E0/E1 离线范围；受控单一 Release E2 Joint Gate、真实商业 LLM、企业 CA 与 item 182 终局均未完成，M4 维持 HOLD、`MARKET_*` 保持关闭 |

> **PR `#203` 独立 QA 观察闭环与变更注记**：
> - **Obs 2（已闭环）**：本刷新将看板时点、主干基线（`ad99e9ab`）、生产态（`43d4638d/-r2` 切后 24h 观察期）、L1 队列（早间 3/3 闭环、晚间 `2/3`）及 M4 账目原地刷新至 `2026-12-31 晨间 CST` 最新事实。
> - **Obs 4（已闭环）**：核验并明示历史归档位 `manager agent`（`ARCHIVED_REUSABLE`，`bot:2b3ba72f-a543-4d96-a441-65543d8e3360`）无活跃提醒、无互斥锁、无对人出口。
> - **跨文件透明记录**：PR `#203` 独立 QA 对 `BOT-REGISTRY.md` 为零观察项；**Obs 1**（`docs/collaboration/01-COLLABORATION-STANDARD.md` L62 一处微小混合称呼）不在本单授权写域（仅 `docs/ops/CURRENT-BOARD.md`）内，严守边界未越域修改，留待后续协作文档维护 PR 清理。

### 1.2 全舰队 7 条硬红线

1. **未批不合并**：未经 CI 通过、独立 QA 复核及 Owner 书面批准（L1/L2），严禁合并 PR 或直接写入主干分支。
2. **严禁自评 QA**：执行 Bot 仅负责 A1 开发自测与返工闭环，严禁自管或自签 A2 独立 QA；所有技术 `PASS / CONDITIONAL PASS / FAIL` 结论仅由剥离编码权的 `独立QA总审` 在隔离上下文签发。
3. **严禁绕过 EAAGP 资产/鉴权/审计底座**：所有工具、知识、上下文、岗位发布、消费授权与节点执行必须经由不可变版本/Digest、PDP-PEP、四眼审批与只追加审计，严禁私建旁路或绕开安全策略底座。
4. **严禁无授权触碰生产/节点与越权开开关**：未经 Owner L2 明确书面授权，严禁对生产宿主机 `10.0.6.185`（尤其 24h 稳定观察期至 `2026-12-31 17:50:25 CST` 内）、边缘节点 `node.win.1`、生产库、`.env.prod`、`Caddyfile` 执行变更；严守当前开关底线——`MARKET_*` OFF、`AUTHZ_PEP_MODE` unset、PR-A/PR-B Phase 2 全部新开关默认 OFF。
5. **严禁明文密钥/凭证入库**：严禁在代码、文档、PR、日志、命令行 argv 或聊天中写入任何明文密码、Token、私钥或本机私钥路径（涉及加密备份私钥时一律写「离线私钥异址独立保管」）。
6. **单宿主机单窗锁防并发争抢**：`10.0.6.185` 单生产窗、共享隔离 LAB 窗与核心共享文件统一由 `任务总控` 串行授锁、用毕即释；P0 窗口拥有绝对让位权。
7. **证据诚实 `NOT RUN` 与残余审计物零删除原则**：未实际执行的测试或外部联调必标 `NOT RUN`，严禁以 Mock、夹具或测试 CA 冒充真实模型、外部系统或生产验收；**严禁虚称满 24h、M4 全量 PASS、正式准入、D1 全完成或真实商业 LLM PASS**；已封存证据、加密备份与残余审计物坚持 100% 零删除保留。

---

## 2. 项目阶段目标达成与近端排期

| 工作流 / 阶段目标 | 当前状态 | 事实依据与近端排期 | 主责 Bot |
|---|---|---|---|
| **波次 3 生产窗里程碑（`W3-A` + `W3-B` + `W3-C` attempt2）** | **全链终审验收 PASS；切后 24h 稳定观察期至 `2026-12-31 17:50:25 CST`** | 全链获 `独立QA总审` W-4 终审 PASS（ref `AC-W3C-ATTEMPT2-W4-FINAL-REVIEW-PASS-WO-20261230-1c7a6dd3-9e89704f`）与 Owner 最终书面验收（item 318 `e5140`，ref `Owner-2026-12-30T17:59CST-DA-item318-e5140-W3C-Attempt2-FinalAccepted-And-24hStabilityHold`）；生产 `10.0.6.185` 运行 `43d4638d`（不可变本地 tag `-r2`），守满真 30m37s 观察零异常关窗，进入切后 24h 稳定观察期至 **`2026-12-31 17:50:25 CST`**。**诚实口径**：切前 W3-B 实跑约 `22h09m`（Owner L2 豁免，非满 24h）；全程 100% 零清理保留（历史加密备份 `1320`/`1725`、离线私钥异址独立保管、`830ec81c` 回滚镜像、attempt1 证据与 `node.win.1` 对象均未删除） | `b-line`（守窗观察）→ `独立QA总审` → `决策助理` |
| **多 Bot 协作契约 Phase A / B / C** | **全量合干上线闭环** | PR `#203`（`c80f51e5`，Owner item 319 `e5156`）已合入主干，6/6 常驻 Bot 全部升 `ACTIVE`（`BOT-REGISTRY.md` 零观察项），仓内单一滚动总览板 `CURRENT-BOARD.md` 与 `09:30 / 20:30 CST` 定时看板正式闭环上线；本 PR 滚动刷新至 12-31 晨间基线并闭环 PR `#203` Obs 2/4 | `run-line` / `任务总控` |
| **12-31 早间 `09:30 CST` L1 合批（3/3）** | **3/3 全部合并闭环** | PR `#204`（`d2113608`：`OD-03` `ragflow-index` 透传 `scope` + `topK`/`filters`）；PR `#205`（`afba7d15`：修复 `governance/test/item228-wave2-b2-offline.test.mjs` Ed25519 signature-flip 偶发失败）；PR `#207`（`ad99e9ab`：M4 Joint Gate 7 项纯离线代码/单测与对账闭环 `M4-03/04/14/16/18/20/21`，详见 [m4-joint-gate-7-offline-20261230/README.md](./m4-joint-gate-7-offline-20261230/README.md)，M4 总体仍 **`NOT PASS`**） | `ac-line` / `b-line` / `决策助理` |
| **`10.0.3.82` ContextForge / RAGFlow** | **`OD-01..OD-05` 书面定案；OD-03 文档小修推进中；部署/LAB 待单窗** | `OD-01..OD-05` 已获 Owner 书面定案（item 319 `e5156`，QA 预审 `PASS WITH CONDITIONS` ref `AC-P1-100382-CONTEXTFORGE-RAGFLOW-PLAN-FINAL-REVIEW-PASS-WITH-CONDITIONS-20261230`）；OD-03 代码（PR `#204`）已合入，`ac-line` 正推进 OD-03 文档小修；ContextForge 隔离部署（在线锁 tag+digest/`DOCKER-USER`）与 `E-09a` 隔离 LAB 仍待另批单窗 | `ac-line` → `独立QA总审` → `决策助理` |
| **今晚 `20:30 CST` L1 合批排队（`2/3`）** | **PR `#206` + PR `#208` 均过 CI + 独立 QA，待今晚合批（未合干，Flags 默认 OFF）** | **PR `#206`**（PR-A Phase 2，head `50b23200`，CI 6/6 CLEAN + 独立 QA PASS WO `AC-PR206-PRA-PHASE2-DAG-RUNNER-REVIEW-PASS-WITH-OBSERVATIONS-20261231-50b23200`）：0 Migration、全部新开关默认 OFF，闭环 PR `#200` 5 项 QA 观察 + 控制面触发/定时/可观测/共享 `ExecutionPool<=16`；**PR `#208`**（PR-B Phase 2，head `3e3a9339`，CI 6/6 CLEAN + 独立 QA PASS WO）：钉钉/飞书 Mode A、WebSDK OA/MES/BI 宿主、`/pad` UX、双 Origin `test:ui` 与 PR `#201` 观察闭环，Flags 默认 OFF。Owner 已定调 PR-A / PR-B 完成 Phase 1+2，Phase 3 待外部条件就绪后执行 | `run-line`（`#206`）/ `ac-line`（`#208`）→ `决策助理` |
| **`node.win.1` 72h & M4 外部边界** | **`node.win.1` 待本机补采；M4 总体维持 `NOT PASS`** | `node.win.1` 72h：Part A `PASS WO` / Part B r2 静态 `PASS`，仍待本机补采运行、100% 零清理；**M4 总体仍为 `NOT PASS`**：7 项外部/Owner 保留（`M4-07/08/11/13/22/23/24`）+ 受控单一 Release E2 Joint Gate + 真实商业 LLM / 真引擎 / 正式准入仍 `NOT RUN` / `NOT PASS`；`MARKET_*` OFF、`AUTHZ_PEP_MODE` unset、Phase 2 新开关默认 OFF | `任务总控` 统筹（`b-line` / `ac-line` / `run-line` 协同） |

---

## 3. 近期已完成战绩流（近 48h 闭环里程碑）

| 时间（CST） | 里程碑 | 仓内 / 治理证据锚点 | 结果 |
|---|---|---|---|
| 2026-12-31 晨间 | **早间 `09:30 CST` L1 合批 3/3 合并闭环**（`OD-03` 透传、Ed25519 防抖、M4 Joint Gate 7 项纯离线闭环） | PR `#204`（`d2113608`）、PR `#205`（`afba7d15`，item 325 `e5270`）、PR `#207`（`ad99e9ab`，item 325 `e5270`，QA `AC-ITEM323-M4-JOINT-GATE-7-OFFLINE-REVIEW-PASS-WITH-OBSERVATIONS-20261230-101b419f-5ffaf417`，[README.md](./m4-joint-gate-7-offline-20261230/README.md)） | `MERGED`（主干推进至 `ad99e9ab`；M4 总体仍 `NOT PASS`） |
| 2026-12-31 凌晨 | **PR-A Phase 2（PR `#206`）与 PR-B Phase 2（PR `#208`）双双过 CI 6/6 CLEAN 与独立 QA PASS WO** | PR `#206`（head `50b23200`，QA `AC-PR206-PRA-PHASE2-DAG-RUNNER-REVIEW-PASS-WITH-OBSERVATIONS-20261231-50b23200`）；PR `#208`（head `3e3a9339`，独立 QA `PASS WO`） | `QUEUED`（排入今晚 `20:30 CST` L1 合批 `2/3`，未合并，Flags 默认 OFF） |
| 2026-12-30 晚间 | **Phase B/C 协作契约与看板收口合并** + **`10.0.3.82` `OD-01..OD-05` 书面定案** | PR `#203`（`c80f51e5`，Owner item 319 `e5156`）；`10.0.3.82` QA 预审 `AC-P1-100382-CONTEXTFORGE-RAGFLOW-PLAN-FINAL-REVIEW-PASS-WITH-CONDITIONS-20261230` | `MERGED / APPROVED`（6/6 常驻 Bot 升 `ACTIVE`，`09:30/20:30` 定时看板上线） |
| 2026-12-30 傍晚 | **W3-C attempt2（`43d4638d/-r2`）真 30m37s 零异常收口与终审验收** | 独立 QA W-4 终审 `AC-W3C-ATTEMPT2-W4-FINAL-REVIEW-PASS-WO-20261230-1c7a6dd3-9e89704f`；Owner item 318 `e5140`（`Owner-2026-12-30T17:59CST-DA-item318-e5140-W3C-Attempt2-FinalAccepted-And-24hStabilityHold`） | `ACCEPTED`（进入切后 24h 稳定观察期至 `2026-12-31 17:50:25 CST`；切前 W3-B 实跑约 `22h09m` L2 豁免；100% 零清理保留） |
| 2026-12-30 白天 | **Phase A 合流、Phase B 6/6 Bot 实装、W3-C attempt1 自动 R-A 回滚闭环、`node.win.1` 72h Part A 复核** | PR `#202`（`ad90e082`）；`独立QA总审` 编码权剥离（`SOUL.md` sha256 `091d1820…`）；Owner item 309 `e4917` & QA W-3 `AC-W3C-W3-RA-ROLLBACK-READONLY-VERIFY-PASS-20261230-05h53Z` | `CLOSED`（W3-C attempt1 完整回滚并留存审计物；`node.win.1` Part A `PASS WO` / Part B r2 静态 `PASS`） |
| 2026-12-29 晚间 | **PR-A `#200`（Phase 1）与 PR-B `#201`（Phase 1）合流主干** + **W3-B 闭环验收** | PR `#200`（`e6bfc1ff`，[pr-a-dag-runner-phase1-mvp.md](./pr-a-dag-runner-phase1-mvp.md)）、PR `#201`（`6dca49cd`，[pr-b-im-websdk-pad-phase1.md](../contracts/pr-b-im-websdk-pad-phase1.md)）；[item221-w4b-offline-test-scaffold-and-ac1-closeout-20261229.md](./item221-w4b-offline-test-scaffold-and-ac1-closeout-20261229.md) | `MERGED / PASS`（Flag 默认 OFF，未部署） |

---

## 4. 差距地图与等待原因透明表（M4 账目：`10` 原闭环 + `7` 项纯离线落干 + `7` 项外部/Owner 保留）

> **账目诚实核对（对齐 PR `#207` `ad99e9ab` 仓内事实）**：M4 合计 **24 项** = **10 项原已闭环** + **7 项团队可自闭环纯离线工程/对账项（`M4-03/04/14/16/18/20/21`，已于 `2026-12-31 09:38 CST` 随 PR `#207` 落干，严格限定于 E0/E1 纯离线与对账范围，不含真机/LAB/构建/ADR 冻结）** + **7 项外部阻塞/Owner 保留项（`M4-07/08/11/13/22/23/24`）**。受控单一 Release E2 Joint Gate 与外部/Owner 保留项未闭环前，M4 总态保持 **`NOT PASS（HOLD）`**。

### 4.1 原 7 项团队可自闭环项纯离线落干台账（PR `#207` `ad99e9ab`）与当前 L0 在途文档小单

| 编号 / 条目 | 当前仓内状态（诚实范围） | 仍需后续环境 / 审批前置（严禁误标 M4 PASS） | 等待类型 | 归属 Bot | 唤醒条件 |
|---|---|---|---|---|---|
| **`M4-03` / `M4-04`**（B2 缓存两态 + B2-10/B1-5/PR `#174` + `pep.ts` 防御加固） | **PR `#207` 纯离线/CI 隔离测试 CA 闭环（E0 / E1）** | 非真实外部 LAB 实测；企业 CA/CRL/OCSP 归 `M4-22` 外部阻塞 | 后续并入受控单一 Release E2 联合 LAB | `b-line` | 获批受控联合 LAB 窗口并随 B6 复验 |
| **`M4-14`**（W4-B 离线脚本/合约元数据与审计同步） | **PR `#207` 纯离线闭环（E0）** | 正式 W4-B / B6 联合运行窗仍 `NOT RUN` | 等待联合 LAB 单窗 | `b-line` | `M4-20` 统一候选镜像获批构建后接入 |
| **`M4-16`**（`GAPA-R4-01` / ADR-0025 定稿提案与 M3 影响分析） | **PR `#207` 可审批提案闭环（E0/E1）** | `docs/adr/0025-manifest-signedat-binding.md` 仍维持 **`proposed`**（Worker 不代签） | **L1 / L2 Owner 审批冻结** | `run-line` / `b-line` → `决策助理` | 经 `独立QA总审` 复核后由 Owner 在选项 A/B 中书面冻结 |
| **`M4-18`**（`AC-M4-R4-02` QA 复核包 + 3 例锁定 DSH e2e 缺口分析） | **PR `#207` QA 复核包闭环（E0；`qaSignoff=false`）** | 3 条 `erp-mcp.e2e.test.mjs` 因离线缺 `@deepseek-ai/dsh@0.2.2-rc.1` 标 **`NOT RUN`**；待 A/C 独立签认 | 独立 QA 签认 + 离线锁定 DSH 复跑 | `run-line` → `独立QA总审` | 离线 0.2.2-rc.1 环境补跑 3 例 e2e 并获 `独立QA总审` 签认 |
| **`M4-20`**（B6 四代基线对账与单一候选镜像收敛方案） | **PR `#207` 静态 git 对账与方案闭环（E0）** | 真实 `docker build` 与新候选镜像 digest 固化仍 **`NOT RUN`**（零提前构建、零伪造 digest） | **L1 / L2 单窗构建审批** | `b-line` → `决策助理` | 24h 稳定观察期满 + Owner 选定方案 A/B 并书面批复构建窗 |
| **`M4-21`**（B6 Joint Gate 四列同链对账与确定性校验器） | **PR `#207` 离线矩阵与校验器闭环（E0）** | 实证既有 `021b1e2e… ≠ b75291af…` 仍未合一；**单一冻结 Release 受控 E2 联合实跑仍 `NOT RUN`** | 受控 E2 联合 LAB 单窗审批 | `b-line` / `run-line` / `ac-line` | `M4-20` 单一候选镜像就绪 + Owner 批复受控联合 LAB 窗口 |
| **L0 在途纯文档小单**（`ac-line` OD-03 文档小修 + `run-line` 本 `CURRENT-BOARD.md` 刷新 PR） | **进行中（隔离 worktree 纯文档）** | 须经 CI + `独立QA总审` 复核后入 L1 合批 | L0 开发 → 独立 QA → L1 合批 | `ac-line` / `run-line` → `独立QA总审` | PR 过 CI 与独立 QA 后进入下一个可用 L1 槽位 |

### 4.2 外部依赖保留（对应 7 项外部/Owner 保留中的外部阻塞项）

| M4 ID | 差距 / 待办项 | 等待类型 | 归属 Bot | 唤醒条件 |
|---|---|---|---|---|
| **`M4-07`** | **`node.win.1` 72h Part B r2 本机补采运行验证**（零清理保持，Part A 已 `PASS WO` / Part B r2 静态 `PASS`） | 外部本机受控只读采证窗口 | `run-line`（核对）→ `独立QA总审` | 本机受控补采运行证据到位并获独立 QA 只读复核 |
| **`M4-08`** | **`10.0.3.82` ContextForge 隔离部署（锁 tag+digest/`DOCKER-USER`）与 RAGFlow / `E-09a` 隔离 LAB 真实只读联调**（D2 真实引擎 `E-05..E-09`、`E-01`） | 外部环境单窗 + 安全凭据交付 | `ac-line` / `b-line` → `决策助理` | OD-03 文档小修闭环 + 获批 `10.0.3.82` 隔离部署与 `E-09a` 单窗 + 受控只读凭据就位 |
| **`M4-11`** | **N6 两项 Owner-accepted NOT RUN 与完整 DSH Task**（`N6-node-cached-old-allow-replay`、`N6-old-epoch-decision-409`、`DSH-full-task`）+ 受控单一 Release E2 Joint Gate 联跑 | 外部环境 + 受控独立 LAB 窗口 | `b-line` / `run-line` | 24h 观察期满、`M4-20` 候选镜像获批构建、受控只读外部凭据就位且获 Owner 书面放行 |
| **`M4-13` / `M4-22`** | **真实商业 LLM 端到端验收（`realLlmAccepted=false`）**、**企业 CA 根链 / 真实 mTLS / CRL / OCSP 吊销负向联调（`enterpriseCaVerified=false`）**、以及 PR-A/PR-B Phase 3 真实企微/钉钉/飞书与外部宿主条件 | 企业外部基础设施与商业模型凭据交付 | 外部环境 Owner + `b-line` / `ac-line` | 企业 IT / 环境 Owner 提供受控真实商业 LLM 通道、企业 CA 凭据与真实外部 IM/宿主测试条件 |

### 4.3 待 Owner L1 / L2 决策与时间门禁

| 编号 / 门禁 | 决策 / 门禁事项 | 等待类型 | 归属 Bot | 唤醒条件 |
|---|---|---|---|---|
| **今晚 `20:30 CST` L1 合批（`2/3`）** | 审批合并 **PR `#206`**（PR-A Phase 2，head `50b23200`，0 Migration，Flags OFF）与 **PR `#208`**（PR-B Phase 2，head `3e3a9339`，Flags OFF），当前余 1 槽（可容纳过检纯文档小 PR） | **L1** 每日 `09:30 / 20:30 CST` 定时合批 | `决策助理`（呈报） | 到达 `20:30 CST` L1 合批窗由 Owner 一次性签批 |
| **`M4-23` 时间门禁** | **生产 `10.0.6.185`（`43d4638d/-r2`）切后 24h 稳定观察期**至 **`2026-12-31 17:50:25 CST`**（100% 零清理保留，单窗锁未新占） | **时间门禁 + L2 保护期** | `b-line`（只读守护）/ `任务总控` | 到达 `2026-12-31 17:50:25 CST` 且只读巡检零异常后由 Owner 确认稳态收口 |
| **受控隔离单窗与冻结审批** | `10.0.3.82` ContextForge 隔离部署与 `E-09a` 隔离 LAB 单窗、`M4-16` ADR-0025 冻结（选项 A/B）、`M4-20` 统一候选镜像构建单窗 | **L1 / L2** 独立审批 | `决策助理`（呈报）/ `ac-line` / `b-line` | 前置文档/QA 预审就绪且 24h 观察期无冲突后呈报 Owner 签批 |
| **`M4-24` 终局裁决** | **M4 最终退出判定、item 182 终局关闭、`MARKET_*` 开启授权、正式准入转正（`CONDITIONALLY ADMITTED → ADMITTED`）、D3 字面 `public.tool_grant`（已剥离）及历史保留对象处置**（含 `1320`/`1725` 备份、`830ec81c` 回滚镜像、W3-A `H-RO1-2`、D-H 复审、`node.win.1` 72h 保留对象） | **L2** Owner 独立终审决策 | `决策助理`（呈报）/ Owner（终审） | item 182 全量闭环 + M4 Joint Gate 四列同链 E2 实测与外部依赖齐备 + 独立 QA/SEC 复核后由 Owner 单独签批 |

---

## 5. 十二大模块 E0–E3 验收矩阵 & N-Bot 舰队实时活性

### 5.1 十二大模块 E0–E3 验收矩阵

> 模块编号与名称严格复用仓内 `docs/requirements/README.md`、`docs/开发计划-v3.2.md` 及《企业 Agent 平台详细方案设计 v3.1 / v3.2》正式 12 模块；证据级别严格遵循 [04-DELIVERY-AND-ACCEPTANCE.md](../collaboration/04-DELIVERY-AND-ACCEPTANCE.md) `§4`（`E0` 静态/单测、`E1` 隔离 PG/API/UI/测试 CA、`E2` 真实 DSH/真实节点/外部隔离 LAB、`E3` 企业 CA/企微/生产节点/长稳），低级别证据绝不升级，未合干 PR（`#206`/`#208`）绝不冒充已合入，未实测项一律如实标 **`NOT RUN`**。

| # | 模块代码 | 模块名称 | 主责执行线 | E0（单测/静态） | E1（隔离 PG/API/UI/测试 CA） | E2（真实 DSH/节点/外部 LAB） | E3（生产/企微/企业 CA/长稳） | 关键事实与保留边界 |
|---|---|---|---|---|---|---|---|---|
| 1 | **`AST`** | 资产中心（六类生产资产：Skill / Tool / Knowledge / Context / Ontology / Schema） | `ac-line` | `PASS` | `PASS`（隔离 PG 资产链与 M2 闭环验证） | `NOT RUN`（六类完整跨真实 DSH/外部引擎闭环待 M4 Joint Gate） | `NOT RUN` | 六类名单按 ADR-0023（Connector 为交付通道）；生产 `43d4638d/-r2` 仅只读基线未开放业务写 |
| 2 | **`KCX`** | 知识与企业上下文（Knowledge Source/Adopt/RAGFlow + ContextProvider） | `ac-line` | `PASS`（含 PR `#204` `d2113608` OD-03 透传单测） | `PASS`（fake RAGFlow 20/20 + ContextProvider 组合与加密下发） | `PARTIAL`（`item 117` 2A/2B 节点 metadata 升级 PASS WO；`10.0.3.82` 真实 RAGFlow/ContextForge `E-05..E-09`/`E-01`/`E-09a` **`NOT RUN`**） | `NOT RUN` | `OD-01..OD-05` 获 Owner item 319 定案；PR `#204` 代码已合入，`ac-line` 推进 OD-03 文档小修；D1-3 生产维持 gate off |
| 3 | **`RBR`** | 岗位、构建与发布（RolePackage / Compiler / BuildArtifact / PackageRelease / `release.*`） | `ac-line` | `PASS`（含 PR `#207` `M4-16` ADR-0025 定稿提案与校验） | `PASS`（确定性构建、Ed25519 签名与 M2/M3 闭环） | `PARTIAL`（`AC-M4-R4-02` 签名工件部署/激活回执限定范围 PASS；完整 M4 Joint Gate **`NOT RUN`**） | `NOT RUN` | 离线私钥异址独立保管；ADR-0025 维持 `proposed` 待 Owner 冻结；生产无 ACTIVE 业务发布消耗 |
| 4 | **`FLT`** | Fleet 与运行时（Node / DSHResource / attestation / ExecutionPool / Desired-Observed） | `run-line` | `PASS` | `PASS`（P11-140 attestation health、mTLS 隔离 CA 10/10） | `PASS WO`（`item 117` 2A/2B `node.win.1` LF1 升级 + `LAB182-05e` 节点预登记/心跳） | `PARTIAL`（`node.win.1` 72h Part A `PASS WO` / Part B r2 静态 `PASS` 待本机补采；企业 CA CRL/OCSP 与多节点生产分批 **`NOT RUN`**） | `node.win.1` 72h 保留对象严格零清理 |
| 5 | **`RUN`** | 任务与运行证据（TaskDefinition / TaskRun / Lease / NormalizedRunEvent / PR-A DAG Runner） | `run-line` | `PASS`（含 PR `#200` E0 + PR `#207` `M4-14`/`M4-18` 离线包） | `PASS`（含 LEASE-M3、PR `#200` 真实 PG E1，Flag 默认 `OFF`） | `PARTIAL`（`AC-M4-R4-02` 锁定 DSH `0.2.2-rc.1` 限定范围 PASS；`M4-18` 3 例锁定 DSH e2e / 完整 DSH task / PR-A Phase 2–3 实跑 **`NOT RUN`**） | `NOT RUN` | PR `#200`（`e6bfc1ff`）已合主干未部署；PR `#206`（PR-A Phase 2，`50b23200`）已过 CI+QA 排队今晚 `20:30` L1（**未合干**，Flags 默认 OFF） |
| 6 | **`EVA`** | 评估与运营（L0–L3 评估 / 回归评测集 / Eval Gate / BusinessOutcome） | `ac-line` | `PASS` | `PASS`（L0/L2 聚合、Eval Gate、回归样本） | `NOT RUN`（M5 Human BusinessOutcome 与三层价值联调未入场） | `NOT RUN` | OI-3 数值阈值/定性签署仍待 M5 前由 Owner 决定 |
| 7 | **`SEC`** | 安全、权限与审计（Principal / Decision v2 / PDP-PEP / 四眼 / RIT / mTLS / 撤权 / 不可变审计） | `b-line` | `PASS`（含 PR `#205` Ed25519 防抖 + PR `#207` `M4-03`/`M4-04` 与 `pep.ts` 加固） | `PASS`（ACX-B-M3 13/13、PR `#170`/`#172`/`#174`/`#180`/`#198`/`#199`/`#207` CI Linux 隔离测试 CA） | `PASS WO`（`LAB182-05e` 13 项可执行矩阵 PASS WO；W4-B 单一候选镜像联合 LAB 与 `N6` 两项 **`NOT RUN`**） | `PARTIAL`（W3-A/B/C attempt2 `43d4638d/-r2` 获 QA W-4 与 Owner item 318 验收，切后 24h 稳定观察期至 `17:50:25 CST`；`AUTHZ_PEP_MODE` unset；企业 CA/CRL/OCSP 与企微全量 **`NOT RUN`**） | 切前 W3-B 实跑约 `22h09m`（L2 豁免，非满 24h）；100% 零清理保留 |
| 8 | **`UI`** | 管理控制台与交互交付（Console / P15–P22 / PR-B IM 企微优先 + WebSDK + `/pad` + Role Gate） | `ac-line` | `PASS`（含 PR `#201` 组件级 `UI-B-01..04`） | `PASS`（Console build/lint、PR `#201` 50/59 E0+E1 PASS；主干尚无 Phase 2 合干，`UI-B-05..07` 随 PR `#208` 待合干） | `NOT RUN`（真实 IM / 宿主嵌入 / `/pad` 外部联调待 Phase 3） | `NOT RUN`（`CONSOLE_ROLE_GATE_ENABLED=true` 试点与现场回滚归 Phase 3 硬门禁） | PR `#201`（`6dca49cd`）已合主干 Flag OFF；PR `#208`（PR-B Phase 2，`3e3a9339`）已过 CI+QA 排队今晚 `20:30` L1（**未合干**，Flags 默认 OFF）；P11 维持 `CONDITIONAL ACCEPT` |
| 9 | **`MKT`** | Enterprise Agent Marketplace 市场域（Listing / Application / UsageGrant / 四眼治理） | `ac-line` | `PASS` | `PASS`（M3 强制卡 P0-02..07、GAPC-P2-01 合成 token 隔离验证） | `PARTIAL`（`LAB182-05e` 撤权/过期/越权阻断 PASS WO；完整外部端到端 **`NOT RUN`**） | `NOT RUN`（生产 `MARKET_*` 保持关闭，ACTIVE Grant = 0 / PUBLISHED Listing = 0） | item 182 未闭环前严禁开启 `MARKET_*` 或开放生产 C 类写入 |
| 10 | **`AUTO`** | 自动化与调度（AutomationSubscription / Scheduler / Dispatch / 配额与复核） | `ac-line` / `run-line` | `PASS` | `PASS`（含 PR-A `syncToolStateForTaskRun` 抑制与 PR-B `console-role-gate` 精确豁免隔离测试） | `NOT RUN`（PR-A Phase 2 `P2-02` 随 PR `#206` 待今晚 L1 合干，未启用未联调） | `NOT RUN` | 未在生产启用自动化调度写路径 |
| 11 | **`DELIV`** | 会话资源交付（ReleaseManifest / SessionManifest / Lease / Loader / Ready 证据） | `run-line` | `PASS`（含 PR `#207` `M4-16`/`M4-18`/`M4-21` 四列校验器） | `PASS`（E-01→E-02→装载→E-03、7/7 外层重叠字段防篡改、`activationGate`） | `PARTIAL`（`AC-M4-R4-02` 锁定 DSH `0.2.2-rc.1` 限定范围 PASS；单一冻结 Release 四列同链 E2 Joint Gate 与完整 LLM+Tool 装载回溯 **`NOT RUN`**） | `NOT RUN` | `M4-21` 校验器实证 `021b1e2e… ≠ b75291af…`，须后续受控 E2 联合实跑合链 |
| 12 | **`GW`** | Tool Gateway / MCP 网关（`/gateway/mcp/check` / ERP & QMS MCP / ContextForge PoC） | `b-line` | `PASS`（含 PR `#207` `M4-20` 四代基线静态对账） | `PASS`（ERP/QMS MCP HTTP 鉴权、PR `#198` 六字段 `runtimeActor`、写门 fail-closed） | `PASS WO`（`LAB182-05e` 真实只读 QMS MySQL + ERP Oracle 读工具 PASS WO；`10.0.3.82` ContextForge 隔离部署/`E-09a` 与 W4-B 单一候选镜像双链路 **`NOT RUN`**） | `NOT RUN`（字面 `public.tool_grant` 已剥离另立需求；`erp-ssh.json` 严禁进 LAB） | `10.0.3.82` `OD-01..OD-05` 已书面定案，ContextForge 隔离部署与 `E-09a` 隔离 LAB 待另批单窗 |

> **横切域补充（不占 12 模块编号）**：`NFR`（可靠性与运维）—— R4 隔离恢复 PASS、W3-A/B/C attempt2（`43d4638d/-r2`）全链终审验收 PASS 且处于切后 24h 稳定观察期至 `2026-12-31 17:50:25 CST`（切前 W3-B 实跑约 `22h09m` L2 豁免；100% 零清理保留）、HA/生产灾备演练 `NOT RUN`；`PILOT`（只读质量异常分析试点）—— 待 M4 闭环、真实商业 LLM/真引擎联调及业务侧复核，E2/E3 维持 `NOT RUN`。

---

### 5.2 N-Bot 舰队实时活性（与 `BOT-REGISTRY.md` 权威对齐，2026-12-31 晨间）

| Bot 名称 | 所属平面 | 执行引擎 | Bot ID | 状态 | 独占写域 / 权限边界 | 2026-12-31 晨间主责 / 实时活性 |
|---|---|---|---|---|---|---|
| **`任务总控`** | Control Plane（`1`） | `antigravity` | `bot:373ca613-bd38-4ab7-87fd-84ad6210a2c4` | `ACTIVE` | 全局总台账、总览板、互斥锁唯一仲裁、防停摆唯一低频巡查（不写代码/不代批/不代复核） | `09:30 / 20:30 CST` 定时看板运行正常；统筹 12-31 晨间基线刷新、24h 稳定观察期（至 `17:50:25 CST`）与晚间 `20:30 CST` L1 合批节奏 |
| **`决策助理`** | Decision Plane（`1`） | `antigravity` | `bot:a76cee76-ca74-466b-ae58-adcad5e93a8b` | `ACTIVE` | Decision Log、Needs-Human 队列（上限 `≤ 3`）、L1 双窗合批、L2 急报唤醒 | 早间 `09:30 CST` L1 合批 3/3（PR `#204`/`#205`/`#207`）已全部合并闭环；当前维护晚间 `20:30 CST` 队列 **`2/3`**（PR `#206` + PR `#208`，余 1 槽） |
| **`b-line`**（原 `b-line-m4`） | Execution Plane（`N1`） | `dsh` | `bot:0f38583b-3e65-4382-8c0b-6a5cfbcb1394` | `ACTIVE` | B 线 SEC / GW / Audit + 平台运维 / LAB / 生产窗（严禁自管 QA） | 已闭环 W3-C attempt2（`43d4638d/-r2`）、PR `#205` 与 PR `#207`（M4 7 项纯离线）；严守 `10.0.6.185` 切后 24h 稳态观察期（至 `17:50:25 CST`）零触碰零清理 |
| **`ac-line`** | Execution Plane（`N2`） | `antigravity` | `bot:db816ad6-9c13-4ce8-9607-b0b5d10ab1b7` | `ACTIVE` | A 资产 / 发布 / 本体知识 + C 市场 / Console / IM / WebSDK / `/pad`（严禁自管 QA） | 已闭环 PR `#204`（OD-03 代码）与 PR `#208`（PR-B Phase 2，排队今晚 `20:30` L1）；当前推进 OD-03 文档小修，筹备 `10.0.3.82` ContextForge 隔离部署与 `E-09a` 单窗申请 |
| **`run-line`** | Execution Plane（`N3`） | `antigravity` | `bot:fc43f587-3792-4f31-942b-0eca8d0d225a` | `ACTIVE` | RUN 边缘节点舰队 / `node-agent` / DAG Runner / DSH（严禁自管 QA） | 已闭环 PR `#203` 与 PR `#206`（PR-A Phase 2，排队今晚 `20:30` L1）；当前交付 `CURRENT-BOARD.md` 12-31 晨间刷新纯文档 PR（闭环 PR `#203` Obs 2/4）；衔接 `node.win.1` 72h Part B 后续本机验证 |
| **`独立QA总审`**（原 `manager agent 2`） | Assurance Plane（`M1`） | `dsh` | `bot:0a8a8f72-83a3-4e0c-ad2f-9c5b46b2b10b` | `ACTIVE` | 专职独立架构合规与 QA 复核总官（A/C/RUN 编码执行权已正式剥离，`SOUL.md` sha256 `091d1820…`） | 已签发 W3-C attempt2 W-4 终审、`10.0.3.82` 方案预审及 PR `#205`/`#207`/`#206`/`#208` 复核结论；待复核本看板刷新 PR 与 OD-03 文档小修 |
| **`manager agent`** | Legacy（历史过渡位） | `antigravity` | `bot:2b3ba72f-a543-4d96-a441-65543d8e3360` | `ARCHIVED_REUSABLE` | **已全部冻结（无写域、无互斥锁、无活跃提醒、无对人出口）** | 归档冻结确认无活跃提醒/锁/出口（闭环 PR `#203` Obs 4），保留历史审计可追溯性 |

> 注：6/6 常驻 Bot 全部 `ACTIVE` 且 `SOUL.md` 对齐 `07-MULTI-BOT-OPERATIONS.md`；Design/Specialist Plane 起步维持 `K=0`（按 D2/D3 任务由 `任务总控` 临时拉起 worker，不设常驻闲置 Bot）。
