# EAAGP 仓内单一滚动总览板（CURRENT-BOARD）

> **定位与维护约定**：本文件依 Owner 2026-12-30 `item 295 event e4772` 拍板定案，作为 EAAGP **仓内单一滚动总览板（持续覆写，不按日期分裂）**，严格遵循 [07-MULTI-BOT-OPERATIONS.md](../collaboration/07-MULTI-BOT-OPERATIONS.md) `§8` 数据契约与 [BOT-REGISTRY.md](../collaboration/BOT-REGISTRY.md) 权威名录。所有里程碑与状态必须对应仓内可核验事实或正式 ref；未实跑项一律如实标注 `NOT RUN`，绝不以局部/模拟测试冒充真实外部系统或生产验收。

---

## 1. 顶部状态与红线锚点

### 1.1 运行态势快照（`board_meta`）

| 锚点字段 | 当前权威值 | 说明 / 依据 |
|---|---|---|
| **更新时间戳（`updated_at_cst`）** | `2026-12-30 CST` | 持续覆写维护，不按日期新建分裂看板 |
| **主干基线（`mainline_base`）** | `feat/eaagp001-ontology-skill @ ad90e082` + 本 Phase B/C 收口 PR | `ad90e082` 已合入 PR `#200`（PR-A）、PR `#201`（PR-B）、PR `#202`（Phase A 契约）；本纯文档收口 PR 目标赶今晚 `20:30 CST` L1 合批窗 |
| **生产只读锚点（零触碰）** | 镜像 `830ec81c`（`deploy-governance:window1-407bc56-20261225`）/ migrations `88`（v82） | `MARKET_*` 全关、`AUTHZ_PEP_MODE` unset、`AUTH_DISABLED=false`、准入维持 **`CONDITIONALLY ADMITTED`** |
| **对人出口收敛** | **严格双出口**：`任务总控`（出口 #1：进度/看板/防停摆）+ `决策助理`（出口 #2：审批合批/L2 应急） | 其余 Execution / Assurance / Design Bot 严禁直连刷屏 Owner |
| **L1 待决队列（`needs_human_count`）** | **`0 / 3`**（早 `09:30 CST` / 晚 `20:30 CST` 两窗合批，硬上限 `≤ 3`） | 队列满额自动切 L0 自治池；L2 高危事项随时强阻断唤醒 Owner |
| **生产窗互斥锁（`mutex_locks`）** | **`10.0.6.185` 单窗锁已释放（NONE）** | W3-C attempt1 自动 R-A 回滚闭环后释放；共享锁由 `任务总控` 串行仲裁 |
| **M4 阶段门总态** | **`NOT PASS`**（`10/24` 闭环 + `7` 可自闭环 + `7` 外部/Owner 保留） | item 182 联合 LAB 未闭环前 M4 退出保持 HOLD，`MARKET_*` 保持关闭 |

### 1.2 全舰队 7 条硬红线

1. **未批不合并**：未经 CI 通过、独立 QA 复核及 Owner 书面批准（L1/L2），严禁合并 PR 或直接写入主干分支。
2. **严禁自评 QA**：执行 Bot 仅负责 A1 开发自测与返工闭环，严禁自管或自签 A2 独立 QA；所有技术 `PASS / CONDITIONAL PASS / FAIL` 结论仅由剥离编码权的 `独立QA总审` 在隔离上下文签发。
3. **严禁绕过 EAAGP 资产/鉴权/审计底座**：所有工具、知识、上下文、岗位发布、消费授权与节点执行必须经由不可变版本/Digest、PDP-PEP、四眼审批与只追加审计，严禁私建旁路或绕开安全策略底座。
4. **严禁无授权触碰生产/节点**：未经 Owner L2 明确书面授权，严禁对生产宿主机 `10.0.6.185`、边缘节点 `node.win.1`、生产库、`.env.prod`、`Caddyfile` 或 `MARKET_*` / `AUTHZ_PEP_MODE` 执行变更。
5. **严禁明文密钥/凭证入库**：严禁在代码、文档、PR、日志、命令行 argv 或聊天中写入任何明文密码、Token、私钥或本机私钥路径（涉及备份密钥时仅写「离线私钥独立保管」）。
6. **单宿主机单窗锁防并发争抢**：`10.0.6.185` 单生产窗、共享隔离 LAB 窗与核心共享文件统一由 `任务总控` 串行授锁、用毕即释；P0 窗口拥有绝对让位权。
7. **证据诚实 `NOT RUN` 与残余审计物零删除原则**：未实际执行的测试或外部联调必标 `NOT RUN`，严禁以 Mock、夹具或测试 CA 冒充真实模型、外部系统或生产验收；已封存证据与残余审计物坚持 100% 零删除保留（重开窗口启用新 tag 名）。

---

## 2. 项目阶段目标达成与近端排期

| 工作流 / 阶段目标 | 当前状态 | 事实依据与近端排期 | 主责 Bot |
|---|---|---|---|
| **W3-B** | **闭环 PASS** | 已完成验收闭环，状态稳定锁定 | `b-line` |
| **W3-C** | **attempt1 自动 R-A 回滚关闭；attempt2 离线清坑中** | attempt1 已按 Owner `item 309 e4917`（绑定独立 QA W-3 只读见证 ref `AC-W3C-W3-RA-ROLLBACK-READONLY-VERIFY-PASS-20261230-05h53Z`）自动 R-A 回滚关闭，生产完整恢复原镜像 `830ec81c`，残余审计物 100% 零删除保留（重开使用新 tag 名），`10.0.6.185` 单窗锁已释放；**attempt2** 正由 `b-line` 纯离线修 SQL（`nodes→node`）并在隔离 PG16 真库（88 迁移）+ 真容器沙箱端到端清坑，待 `独立QA总审` 对照真表 schema 复核后再另呈 Owner 签发 live GO（顺势自然守满今晚 `19:09:35 CST` 24h） | `b-line` → `独立QA总审` → `决策助理` |
| **`node.win.1` 72h 观察** | **Part A PASS WO / Part B r2 静态 PASS，待本机补采** | Part A 已获 `PASS WITH OBSERVATIONS`；Part B r2 静态检查 `PASS`，待本机受控补采运行证据；回滚点/备份/staging/解包/`$E` 继续保持**零清理** | `run-line` |
| **PR-A `#200`（DAG Runner）** | **Phase 1 已合流主干（Flag 默认 OFF）** | 已合并至 `feat/eaagp001-ontology-skill`（`e6bfc1ff`），纯只读锁死、零迁移、未部署/未启用生产；Phase 2 能力（`P2-01..05`）维持 `NOT RUN` | `run-line` |
| **PR-B `#201`（IM / WebSDK / `/pad` / Console Gate）** | **Phase 1 已合流主干（Flag 默认 OFF）** | 已合并至 `feat/eaagp001-ontology-skill`（`6dca49cd`），企微优先、新增 `v83` 迁移（未应用生产）、全部新开关默认 `OFF`；`UI-B-05..07` 与三平台扩展归 Phase 2、`CONSOLE_ROLE_GATE_ENABLED=true` 试点与现场回滚演练归 Phase 3 | `ac-line` |
| **`10.0.3.82`（RAGFlow + ContextForge）** | **RAGFlow 确认可用待只读联调；ContextForge 离线方案复核中** | RAGFlow（`10.0.3.82:9380`）已确认可用，待受控只读联调（真实写链仍 `NOT RUN`）；ContextForge 隔离部署方案正由 `ac-line` 离线规划并交 `独立QA总审` 只读复核中 | `ac-line` → `独立QA总审` |
| **N-Bot 治理（Phase A / B / C）** | **Phase A/B 已完成；Phase C 收口 PR 赶今晚 `20:30 CST` 窗** | Phase A（PR `#202` → `ad90e082`）已合流；Phase B 6/6 常驻 Bot 建置、`SOUL.md` 全量刷新与 `独立QA总审` 编码权剥离已完成；Phase C 定时看板（`09:30 / 20:30 CST`）已上线，当前收口纯文档 PR（`BOT-REGISTRY` 升 `ACTIVE` + PR `#202` 4 项观察闭环 + 本总览板）目标赶今晚 `20:30 CST` L1 合批窗 | `run-line` → `独立QA总审` → `决策助理` |
| **M4 Runtime Execution Gate** | **`NOT PASS`** | 总体账目：**`10/24` 闭环 + `7` 可自闭环 + `7` 外部/Owner 保留**；item 182 真实外部联合 LAB 未全量闭环前 M4 退出保持 HOLD，准入维持 `CONDITIONALLY ADMITTED`，`MARKET_*` 保持关闭 | `任务总控` 统筹（B / A+C / RUN 协同） |

---

## 3. 近期已完成战绩流（近 48h 闭环里程碑）

| 日期（CST） | 里程碑 | 仓内 / 治理证据锚点 | 结果 |
|---|---|---|---|
| 2026-12-28 | Wave 2 隔离 LAB 预检、夹具 schema、节点 mTLS 与 RIT epoch 刷新修复合流 | PR `#191`–`#196`（合入主干至 `86ac1114`） | `MERGED` |
| 2026-12-29 | W4-B F1–F4 纯离线测试脚手架、AC-1 观察收口与 ERP 四空字段根因确证 | PR `#197`（`bb36cd09`）、[item221-w4b-offline-test-scaffold-and-ac1-closeout-20261229.md](./item221-w4b-offline-test-scaffold-and-ac1-closeout-20261229.md) | `MERGED`（离线脚手架就绪；正式窗 `NOT RUN`） |
| 2026-12-29 | ERP MCP 服务端派生非空六字段 `runtimeActor` 修复及 `decision_id` 关联测试合流 | PR `#198`（`611b85aa`，D-W4B-F7 Option A）、PR `#199`（`7f4b7b0e`） | `MERGED` |
| 2026-12-29 | **PR-A `#200`**（DAG Runner Phase 1 MVP）与 **PR-B `#201`**（IM/WebSDK/`/pad`/Role Gate Phase 1 MVP）双双合流主干 | PR `#200`（`e6bfc1ff`）、PR `#201`（`6dca49cd`）、[pr-a-dag-runner-phase1-mvp.md](./pr-a-dag-runner-phase1-mvp.md)、[pr-b-im-websdk-pad-phase1.md](../contracts/pr-b-im-websdk-pad-phase1.md) | `MERGED`（Flag 默认 `OFF`，未部署） |
| 2026-12-29–30 | **W3-B** 闭环验收通过；**`node.win.1` 72h** Part A 只读复查与 Part B r2 静态复核完成 | W3-B 闭环验收；`node.win.1` 72h 保留对象零清理 | W3-B `PASS`；`node.win.1` Part A `PASS WO` / Part B r2 静态 `PASS` |
| 2026-12-30 | **Phase A** 多 Bot 运行契约与注册表合流主干 | PR `#202`（merge `ad90e082`；A/C 复核 ref `AC-PR202-COLLAB-07-DOCS-REVIEW-PASS-WO-20261230-eccd036e`） | `MERGED`（4 项非阻断观察于本收口 PR 全部闭环） |
| 2026-12-30 | **Phase B** 6/6 常驻 Bot 建置、`SOUL.md` 全量刷新与 `独立QA总审` 编码权剥离；**Phase C** `09:30 / 20:30` 定时看板上线 | Owner `item 295 e4722 / e4732 / e4772`、`item 297 e4753`；`独立QA总审` `SOUL.md` sha256 `091d1820…` | `CLOSED`（`BOT-REGISTRY.md` 随本 PR 升 `ACTIVE`） |
| 2026-12-30 | **W3-C attempt1** 自动 R-A 回滚验收闭环与单窗锁释放 | Owner `item 309 e4917`；独立 QA W-3 只读见证 ref `AC-W3C-W3-RA-ROLLBACK-READONLY-VERIFY-PASS-20261230-05h53Z` | `CLOSED`（恢复 `830ec81c`，残余审计物 100% 零删除保留，`10.0.6.185` 锁已释放） |

---

## 4. 差距地图与等待原因透明表（M4 账目：`10/24` 闭环 + `7` 可自闭环 + `7` 外部/Owner 保留）

> 账目核对：M4 合计 **24 项** = **10 项已闭环**（不重复展开）+ **7 项团队可自闭环（A 组）** + **7 项外部/Owner 保留（B 组 4 项外部依赖 + C 组 3 项须 Owner 拍板）**。在 item 182 联合 LAB 与 Joint Gate 闭环前，M4 总态保持 **`NOT PASS`**。

### 4.1 团队可自闭环（7 项 — L0 静默自治/离线推进）

| # | 差距 / 待办项 | 等待类型 | 归属 Bot | 唤醒条件 |
|---|---|---|---|---|
| 1 | **W3-C attempt2 纯离线修 SQL（`nodes→node`）+ 隔离 PG16（88 迁移）与真容器沙箱全链路清坑** | L0 离线开发与隔离沙箱验证 | `b-line` | 隔离 PG16（88 迁移）+ 真容器沙箱全绿后，提交 `独立QA总审` 对照真表 schema 复核 |
| 2 | **Phase B/C 纯文档收口 PR**（`BOT-REGISTRY` 升 `ACTIVE` + PR `#202` Obs ①–④ + `CURRENT-BOARD.md` + `docs/ops/README.md` +1 行） | 独立 QA 复核 → L1 合批 | `run-line`（交付）→ `独立QA总审`（复核） | CI 全绿 + `独立QA总审` 复核 PASS → 进今晚 `20:30 CST` L1 合批窗 |
| 3 | **`10.0.3.82` ContextForge 隔离部署方案离线规划与架构合规只读复核** | 独立 QA 只读复核 | `ac-line`（规划）→ `独立QA总审`（复核） | `独立QA总审` 出具只读复核结论，形成可审批的隔离部署方案 |
| 4 | **W4-B（item 221）离线冻结预备与新隔离候选镜像构建方案收口**（衔接 PR `#197`–`#199`） | L0 离线冻结材料准备 | `b-line` / `run-line` | W3-C 窗口清零后提交 `W4B-R1` 冻结清单交 `独立QA总审` 核验 |
| 5 | **M4-B1/B2 离线补充负向用例**（B2-10 伪造 body/header `runtimeActor`/`delegatedBy` + 路由 PEP 缓存 `off/on` 两态基线） | L0 离线测试补强 | `b-line` | 测试 PR 经 CI 与 `独立QA总审` 复核 PASS |
| 6 | **PR-A / PR-B Phase 2 离线前置设计与门禁准备**（PR-A `P2-01..05`、PR-B `UI-B-05..07` 真实双 Origin `test:ui` 与 `/pad` 对接 PR-A） | L0 离线设计预研 | `ac-line` / `run-line` | 形成阶段设计包交 `独立QA总审` 预审，冻结决策转 `决策助理` |
| 7 | **M4 Joint Gate 跨线离线对账模板对齐**（同一 Release/Digest 串联 Manifest 验签 + DSH 装载对账 + TaskRun/Tool Decision 回溯） | L0 跨线对齐（`任务总控` 协调） | `run-line` / `ac-line` / `b-line` | 三线对账证据模板齐备并经 `独立QA总审` 确认口径 |

### 4.2 外部依赖保留（4 项 — 计入 7 项外部/Owner 保留）

| # | 差距 / 待办项 | 等待类型 | 归属 Bot | 唤醒条件 |
|---|---|---|---|---|
| 1 | **`node.win.1` 72h Part B r2 本机补采运行验证**（零清理保持） | 外部本机受控只读采证窗口 | `run-line`（协助核对） | 本机补采样本到位并由 `独立QA总审` 完成只读复核 |
| 2 | **`10.0.3.82` RAGFlow 真实只读联调与 ContextForge 隔离 PoC 联调**（真实引擎 E-05..E-09 / E-01 凭据与只读验通） | 外部引擎凭据与只读联调窗口 | `ac-line` / `b-line` | 受控安全通道交付凭据 + ContextForge 方案通过独立复核 |
| 3 | **item 182 / W4-B 真实外部 QMS/ERP/RIT 联合 LAB 与完整 DSH Task**（含精确 3 项 Owner-accepted NOT RUN：`N6-node-cached-old-allow-replay`、`N6-old-epoch-decision-409`、`DSH-full-task`） | 外部环境 + 独立 3h LAB 窗口（F6） | `b-line` / `run-line` | W3-C 清零、`W4B-R1` 冻结通过、受控外部只读凭据就位且获 Owner 书面签发 F6 窗口 |
| 4 | **企业 CA 真实证书链/CRL/OCSP、企业微信真实 OAuth 回调与真实商用 LLM（W4-C / D2 真实引擎）** | 企业外部基础设施与凭据交付 | 外部环境 Owner + `b-line` / `ac-line` | 企业 IT/环境 Owner 提供受控测试应用、企业 CA 凭据与真实商用 LLM 通道 |

### 4.3 须 Owner 拍板（3 项 — L1 / L2，计入 7 项外部/Owner 保留）

| # | 差距 / 待办项 | 等待类型 | 归属 Bot | 唤醒条件 |
|---|---|---|---|---|
| 1 | **W3-C attempt2 生产 live GO 签批**（重开使用新 tag 名；顺势自然守满今晚 `19:09:35 CST` 24h） | **L2** 生产窗口强阻断审批 | `决策助理`（呈报）/ `b-line`（执行） | `b-line` 隔离 PG16+沙箱清坑完成 + `独立QA总审` 对照真表 schema 复核 PASS |
| 2 | **常规 PR 合干与受控窗口放行**（含本 Phase B/C 纯文档收口 PR、后续 `W4B-R1` / F6 独立 3h LAB 窗口） | **L1** 每日 `09:30 / 20:30 CST` 合批 | `决策助理`（呈报） | CI 全绿 + `独立QA总审` 复核 PASS 后入列 Needs-Human 队列（≤ 3） |
| 3 | **M4 最终退出判定、`MARKET_*` 开启、正式准入转正（`CONDITIONALLY ADMITTED → ADMITTED`）及历史保留项处置**（含 W3-A PASS WO `H-RO1-2`、D-H 2026-12-31 复审、`node.win.1` 72h 保留对象清理） | **L2** Owner 独立终审决策 | `决策助理`（呈报）/ Owner（终审） | item 182 闭环 + M4 Joint Gate 全证齐备 + 独立 QA/SEC 复核后由 Owner 单独签批 |

---

## 5. 十二大模块 E0–E3 验收矩阵 & N-Bot 舰队实时活性

### 5.1 十二大模块 E0–E3 验收矩阵

> 模块编号与名称严格复用仓内 `docs/requirements/README.md`、`docs/开发计划-v3.2.md` 及《企业 Agent 平台详细方案设计 v3.1 / v3.2》正式 12 模块；证据级别严格遵循 [04-DELIVERY-AND-ACCEPTANCE.md](../collaboration/04-DELIVERY-AND-ACCEPTANCE.md) `§4`（`E0` 静态/单测、`E1` 隔离 PG/API/UI/测试 CA、`E2` 真实 DSH/真实节点/外部隔离 LAB、`E3` 企业 CA/企微/生产节点/长稳），低级别证据绝不升级，未实测项一律如实标 **`NOT RUN`**。

| # | 模块代码 | 模块名称 | 主责执行线 | E0（单测/静态） | E1（隔离 PG/API/UI/测试 CA） | E2（真实 DSH/节点/外部 LAB） | E3（生产/企微/企业 CA/长稳） | 关键事实与保留边界 |
|---|---|---|---|---|---|---|---|---|
| 1 | **`AST`** | 资产中心（六类生产资产：Skill / Tool / Knowledge / Context / Ontology / Schema） | `ac-line` | `PASS` | `PASS`（隔离 PG 资产链与 M2 闭环验证） | `NOT RUN`（六类完整跨真实 DSH/外部引擎闭环待 M4 Joint Gate） | `NOT RUN` | 六类名单按 ADR-0023（Connector 为交付通道）；`830ec81c` 生产仅只读基线未开放业务写 |
| 2 | **`KCX`** | 知识与企业上下文（Knowledge Source/Adopt/RAGFlow + ContextProvider） | `ac-line` | `PASS` | `PASS`（fake RAGFlow 20/20 + ContextProvider 组合与加密下发） | `PARTIAL`（`item 117` 2A/2B 节点 metadata 升级 PASS WO；真实 RAGFlow/ContextForge E-05..E-09/E-01 **`NOT RUN`**） | `NOT RUN` | `10.0.3.82` RAGFlow 确认可用待只读联调；D1-3 生产维持 gate off |
| 3 | **`RBR`** | 岗位、构建与发布（RolePackage / Compiler / BuildArtifact / PackageRelease / `release.*`） | `ac-line` | `PASS` | `PASS`（确定性构建、Ed25519 签名与 M2/M3 闭环） | `PARTIAL`（`AC-M4-R4-02` 签名工件部署/激活回执限定范围 PASS；完整 M4 Joint Gate **`NOT RUN`**） | `NOT RUN` | 离线私钥独立保管；生产无 ACTIVE 业务发布消耗 |
| 4 | **`FLT`** | Fleet 与运行时（Node / DSHResource / attestation / ExecutionPool / Desired-Observed） | `run-line` | `PASS` | `PASS`（P11-140 attestation health、mTLS 隔离 CA 10/10） | `PASS WO`（`item 117` 2A/2B `node.win.1` LF1 升级 + `LAB182-05e` 节点预登记/心跳） | `PARTIAL`（`node.win.1` 72h Part A `PASS WO` / Part B r2 静态 `PASS` 待本机补采；企业 CA CRL/OCSP 与多节点生产分批 **`NOT RUN`**） | `node.win.1` 72h 保留对象严格零清理 |
| 5 | **`RUN`** | 任务与运行证据（TaskDefinition / TaskRun / Lease / NormalizedRunEvent / PR-A DAG Runner） | `run-line` | `PASS`（含 PR-A `#200` E0） | `PASS`（含 LEASE-M3、PR-A `#200` 真实 PG E1，Flag 默认 `OFF`） | `PARTIAL`（`AC-M4-R4-02` 锁定 DSH `0.2.2-rc.1` 激活回执限定范围 PASS；完整 DSH task / PR-A Phase 2–3 **`NOT RUN`**） | `NOT RUN` | PR-A 已合主干 `e6bfc1ff`、未部署未启用 |
| 6 | **`EVA`** | 评估与运营（L0–L3 评估 / 回归评测集 / Eval Gate / BusinessOutcome） | `ac-line` | `PASS` | `PASS`（L0/L2 聚合、Eval Gate、回归样本） | `NOT RUN`（M5 Human BusinessOutcome 与三层价值联调未入场） | `NOT RUN` | OI-3 数值阈值/定性签署仍待 M5 前由 Owner 决定 |
| 7 | **`SEC`** | 安全、权限与审计（Principal / Decision v2 / PDP-PEP / 四眼 / RIT / mTLS / 撤权 / 不可变审计） | `b-line` | `PASS` | `PASS`（ACX-B-M3 13/13、PR `#170`/`#172`/`#174`/`#180`/`#198`/`#199`、item 94 账号分离隔离演练） | `PASS WO`（`LAB182-05e` 13 项可执行矩阵 PASS WO；W4-B 新镜像与 `N6/N8/N9` 扩展项 **`NOT RUN`**） | `PARTIAL`（2026-12-02 四眼两链服务端 PASS；C1 `RUNTIME_IDENTITY_MODE=enforce` 生效但生产 AC7/AC8 未全过；`AUTHZ_PEP_MODE` unset；企业 CA/企微全量 **`NOT RUN`**） | W3-B `PASS`；W3-C attempt1 自动 R-A 回滚闭环、attempt2 离线清坑中 |
| 8 | **`UI`** | 管理控制台与交互交付（Console / P15–P22 / PR-B IM 企微优先 + WebSDK + `/pad` + Role Gate） | `ac-line` | `PASS`（含 PR-B `#201` 组件级 `UI-B-01..04`） | `PASS`（Console build/lint、PR-B 50/59 E0+E1 PASS；`UI-B-05..07` 真实双 Origin `test:ui` 按 Item 291 归 Phase 2 **`NOT RUN`**） | `NOT RUN`（真实企微 IM / 宿主嵌入 / `/pad` 联调待 Phase 2–3） | `NOT RUN`（`CONSOLE_ROLE_GATE_ENABLED=true` 试点与现场回滚归 Phase 3 硬门禁） | PR-B 已合主干 `6dca49cd`、全部新 Flag 默认 `OFF`；P11 整体维持 `CONDITIONAL ACCEPT` |
| 9 | **`MKT`** | Enterprise Agent Marketplace 市场域（Listing / Application / UsageGrant / 四眼治理） | `ac-line` | `PASS` | `PASS`（M3 强制卡 P0-02..07、GAPC-P2-01 合成 token 隔离验证） | `PARTIAL`（`LAB182-05e` 撤权/过期/越权阻断 PASS WO；完整外部端到端 **`NOT RUN`**） | `NOT RUN`（生产 `MARKET_*` 保持关闭，ACTIVE Grant = 0 / PUBLISHED Listing = 0） | item 182 未闭环前严禁开启 `MARKET_*` 或开放生产 C 类写入 |
| 10 | **`AUTO`** | 自动化与调度（AutomationSubscription / Scheduler / Dispatch / 配额与复核） | `ac-line` / `run-line` | `PASS` | `PASS`（含 PR-A `syncToolStateForTaskRun` 抑制与 PR-B `console-role-gate` 精确豁免隔离测试） | `NOT RUN`（PR-A Phase 2 `P2-02` 定时/扫码触发编排未实施） | `NOT RUN` | 未在生产启用自动化调度写路径 |
| 11 | **`DELIV`** | 会话资源交付（ReleaseManifest / SessionManifest / Lease / Loader / Ready 证据） | `run-line` | `PASS` | `PASS`（E-01→E-02→装载→E-03、7/7 外层重叠字段防篡改、`activationGate`） | `PARTIAL`（`AC-M4-R4-02` 锁定 DSH `0.2.2-rc.1` 装载/心跳对账限定范围 PASS；完整 LLM+Tool 装载回溯 **`NOT RUN`**） | `NOT RUN` | `GAPA-R4-02` 需与 B/A/C 共证 M4 Joint Gate |
| 12 | **`GW`** | Tool Gateway / MCP 网关（`/gateway/mcp/check` / ERP & QMS MCP / ContextForge PoC） | `b-line` | `PASS` | `PASS`（ERP/QMS MCP HTTP 鉴权、PR `#198` 六字段 `runtimeActor`、写门 fail-closed） | `PASS WO`（`LAB182-05e` 真实只读 QMS MySQL + ERP Oracle 读工具 PASS WO；ContextForge 隔离 PoC 与 W4-B 完整 DSH 双链路 **`NOT RUN`**） | `NOT RUN`（字面 `public.tool_grant` 已剥离另立需求；`erp-ssh.json` 严禁进 LAB） | `10.0.3.82` ContextForge 隔离部署方案正由 `ac-line` 规划并交 `独立QA总审` 复核 |

> **横切域补充（不占 12 模块编号）**：`NFR`（可靠性与运维）—— R4 隔离恢复 PASS、W3-B PASS、W3-C attempt1 自动 R-A 回滚闭环（attempt2 离线清坑中）、HA/生产灾备演练 `NOT RUN`；`PILOT`（只读质量异常分析试点）—— 待 M4 闭环、真实引擎联调及业务侧复核，E2/E3 维持 `NOT RUN`。

---

### 5.2 N-Bot 舰队实时活性（与 `BOT-REGISTRY.md` 权威对齐）

| Bot 名称 | 所属平面 | 执行引擎 | Bot ID | 状态 | 独占写域 / 权限边界 | 当前主责 / 实时活性 |
|---|---|---|---|---|---|---|
| **`任务总控`** | Control Plane（`1`） | `antigravity` | `bot:373ca613-bd38-4ab7-87fd-84ad6210a2c4` | `ACTIVE` | 全局总台账、总览板、互斥锁唯一仲裁、防停摆唯一低频巡查（不写代码/不代批/不代复核） | 定时看板（`09:30 / 20:30 CST`）已上线；统筹 Phase B/C 收口与各线排期 |
| **`决策助理`** | Decision Plane（`1`） | `antigravity` | `bot:a76cee76-ca74-466b-ae58-adcad5e93a8b` | `ACTIVE` | Decision Log、Needs-Human 队列（`0/3`）、L1 双窗合批、L2 急报唤醒 | 待命今晚 `20:30 CST` L1 合批窗；跟踪后续 W3-C attempt2 L2 呈报 |
| **`b-line`**（原 `b-line-m4`） | Execution Plane（`N1`） | `dsh` | `bot:0f38583b-3e65-4382-8c0b-6a5cfbcb1394` | `ACTIVE` | B 线 SEC / GW / Audit + 平台运维 / LAB / 生产窗（严禁自管 QA） | W3-C attempt2 纯离线修 SQL（`nodes→node`）并在隔离 PG16（88 迁移）+ 真容器沙箱清坑 |
| **`ac-line`** | Execution Plane（`N2`） | `antigravity` | `bot:db816ad6-9c13-4ce8-9607-b0b5d10ab1b7` | `ACTIVE` | A 资产 / 发布 / 本体知识 + C 市场 / Console / IM / WebSDK / `/pad`（严禁自管 QA） | 离线规划 `10.0.3.82` ContextForge 隔离部署方案并交 `独立QA总审` 只读复核 |
| **`run-line`** | Execution Plane（`N3`） | `antigravity` | `bot:fc43f587-3792-4f31-942b-0eca8d0d225a` | `ACTIVE` | RUN 边缘节点舰队 / `node-agent` / DAG Runner / DSH（严禁自管 QA） | 交付 Phase B/C 纯文档收口 PR（本 PR）；衔接 `node.win.1` 72h Part B 后续验证 |
| **`独立QA总审`**（原 `manager agent 2`） | Assurance Plane（`M1`） | `dsh` | `bot:0a8a8f72-83a3-4e0c-ad2f-9c5b46b2b10b` | `ACTIVE` | 专职独立架构合规与 QA 复核总官（A/C/RUN 编码执行权已正式剥离，`SOUL.md` sha256 `091d1820…`） | 只读复核 ContextForge 隔离部署方案；待审本 Phase B/C 收口 PR 与 W3-C attempt2 |
| **`manager agent`** | Legacy（历史过渡位） | `antigravity` | `bot:2b3ba72f-a543-4d96-a441-65543d8e3360` | `ARCHIVED_REUSABLE` | 已全部冻结（无写域、无互斥锁、无提醒归属、无对人出口） | 归档冻结，保留历史审计可追溯性 |

> 注：6/6 常驻 Bot `SOUL.md` 均已于 Phase B 完成刷新并对齐 `07-MULTI-BOT-OPERATIONS.md`；Design/Specialist Plane 起步维持 `K=0`（按 D2/D3 任务由 `任务总控` 临时拉起 worker，不设常驻闲置 Bot）。
