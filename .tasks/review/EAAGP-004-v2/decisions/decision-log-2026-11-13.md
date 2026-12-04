# Decision Log — 2026-11-13（流程变更 + 两项拍板）

- 状态：CONFIRMED（Human 2026-11-13 确认；本文件为决策记录）
- 用途：按新流程「决策入账、按职责认领、小步闭环」记录，不再重开已批准项。

## 0. 流程变更（采纳）

| 项 | 变更 |
|---|---|
| 评审方式 | 从「交叉评审同一份大设计」改为「**决策入账、按职责认领、小步闭环**」 |
| 已批准项 | 已批准 ADR、已采纳 D/H/C/G 结论**不再重开评审** |
| 新问题 | 只写本 decision-log，格式固定：**问题 / 选项 / 推荐 / 影响的 ADR·OQ / 是否改已批准文件** |
| 拉四方条件 | **仅当**会改已批准 ADR 或跨模块契约才拉 FLT/AUTO/MKT/SEC；模块内部实现自己定 |
| 模块协作 | 只通过**对外契约 + decision-log** 对齐，**不互相改对方设计稿** |
| 节奏 | 每周对齐阻塞项/决策状态，不开设计务虚会 |
| 文档返工 | **≤1.5～2 人日**，只补空白，不另起一版总设计 |

## 1. 两项拍板（Human 2026-11-13）

### D-1：每任务一进程

| 项 | 内容 |
|---|---|
| 问题 | 任务是否在独立进程中执行？ |
| 选项 | A 每任务一进程 / B 共享进程 / C 混合 |
| 推荐 | **A**：每个任务一个独立 DSH 进程，**ACP 作为备选**；隔离性最强，符合只读试点安全边界；单任务崩溃/泄漏不扩散 |
| 影响 | RUN 节点执行模型、FLT 容量与池、AUTO 调度 |
| 是否改已批准文件 | **只增补、不改结论**：ADR-9/ADR-10 仅**增补解释**，不重开结论；T4-RUN/T4-FLT 契约补齐 |
| 状态 | **CONFIRMED（Human）** |

> 代价：每任务进程开销、启动延迟、节点并发上限需 FLT 重算（B4 容量指标）。

### D-2：一期复核只做结果投递闸门

| 项 | 内容 |
|---|---|
| 问题 | 一期复核闸门位置？ |
| 选项 | A 结果投递闸门（仅投递前）/ B 副作用前闸门（执行中）/ C 两者 |
| 推荐 | **A**：简单、与 PR-31 一致；执行中副作用由**独立「工具调用闸门」项目**覆盖，不混入试点 |
| 影响 | P1/P3 复核闸门、RUN 状态机、MKT/AUTO |
| 是否改已批准文件 | **是**：P1/P3 补丁、订阅契约 §6、调度契约 §2 |
| 状态 | **CONFIRMED（Human）** |

> 边界：一期「结果投递闸门」= 任务执行完成后、输出投递前复核；**执行中产生副作用的工具**属「工具调用闸门」独立立项。

**与 2026-11-12 C2 的关系（重要）**：
- C2（已采纳）= 副作用/生效前闸门（PDP 高危 → PEP 在第一个外部副作用或输出投递处阻断）。
- D-2 **收紧为「一期只做结果投递闸门」**；C2 中「执行中副作用阻断」部分**推迟到独立『工具调用闸门』项目**。
- 即：一期 P1 补丁只需实现结果投递闸门；C2 的完整副作用前闸门作为二期独立项。

### D-3：现行设计全部保留

| 项 | 内容 |
|---|---|
| 问题 | 已批准的设计是否调整？ |
| 结论 | **全部保留**：SP 分级、状态机、执行池、派发表、**ADR-0007** 和 **ADR-0012** |
| 影响 | 无（不重开审查） |
| 是否改已批准文件 | **否** |
| 状态 | **CONFIRMED（Human）** |

### D-4：Higress 集成暂缓，按原方案补部署层强制

| 项 | 内容 |
|---|---|
| 问题 | 是否集成 Higress（含 PoC）？不集成能否达到试点设计目的？ |
| 选项 | A 现在并行做 PoC / B 暂缓，按原方案（ADR-0001、ADR-0010、TC-GW-01）补部署层强制 / C 并入当前迭代 |
| 推荐 | **B**：90 天只读试点目标在原方案下可达成；省去 3–5 人周 PoC；缺口是部署层强制检查，接不接 Higress 都必须做 |
| 影响 | GW（新增 TC-GW-02）；MKT 停止 Higress PoC；RUN/AUTO/FLT/SEC 无影响 |
| 是否改已批准文件 | **否** |
| 状态 | **CONFIRMED（Human 2026-11-13）** |

**依据**：原方案中 MCP Server 部署在企业侧，按连接器方式接入（mTLS + 连接器策略 + 审计）；网关为控制面，负责授权、ToolGrant、审计、撤销，不强制所有流量过网关（ADR-0010）；TC-GW-01 已实现出站域名与 MCP 工具默认拒绝 + 审计 fail-closed（18/18）。撤权：网关拒绝新请求，进行中任务由节点按 SP1→SP2→SP3 终止。

**不集成带来的已知缺口与处理**：

1. 部署层强制（必须，本期）：见 TC-GW-02。
2. 按 token 配额：试点期不做；需控模型成本时再评估（可重启 Higress 评估）。
3. 网关代理托管 MCP：原方案为 DSH 直连企业侧 MCP Server，属架构选择，不视为缺口。

**重启条件**：出现按 token 配额硬需求，或需要网关代理托管 MCP 时，再按本日志格式另行入账，沿用《EAAGP 与 Higress 集成方案》与 MKT 的 PoC 启动计划。

## 2. 责任拆解

| 模块 | 职责 |
|---|---|
| **RUN** | 节点执行模型（每任务一进程）、取消按 SP 升级、状态机与界面**去掉暂停** |
| **AUTO** | 现有派发表上的去重、TTL、**「工具未执行才重试」**、死信 |
| **FLT** | 执行池与负载分配、取消通道供 SEC/FLT 服务身份 |
| **SEC / GW** | 审计落盘、网络限制、MCP 白名单、DSH 版本锁定与升级回归 |
| **MKT** | 触发一律进现有派发表，**禁用 DSH 定时和 webhook** |

## 3. 推进节奏

1. **先 2 人日**做完四项实测，结果写入本 decision-log，再排实现。
2. 按 **90 天只读试点**范围排期；超出（工具调用闸门、ACP、第二种运行时）**单独立项**，不混入当前迭代。
3. **每周**对齐阻塞项和决策状态，不开设计务虚会。
4. 文档返工 **≤1.5～2 人日**，只补空白。

## 4. 四项实测（2026-11-13 已执行，RUN）

- 执行人：RUN（PD）；环境：Windows 11 Pro 26200 / i7-12700F / 31.8 GB RAM / DSH 0.2.2-rc.1（内置 Node 24.21.0）/ `dsh --profile sdk`
- 详细报告：[four-experiments-2026-11-13.md](./four-experiments-2026-11-13.md)（方法/命令/实际值/日志/结论）
- 原始数据与截图：[evidence-2026-11-13/raw](./evidence-2026-11-13/raw)（raw JSON/log、可复现脚本；截图见 `evidence-2026-11-13/`）
- 边界：只做实测，未改生产代码/契约，未 commit/push；T-4 为实验插件（非生产实现）。

| # | 实测项 | Owner | 结果 | 关键实际值 | 结论 |
|---|---|---|---|---|---|
| T-1 | 单进程启动耗时与内存 | RUN | **DONE / PASS** | 冷启动 2,325 ms；热启动 P50 **2,695 ms**、P95 **3,003 ms**（13 次）；RSS **281 MB**、峰值 **288.5 MB**、Private 215 MB；8 并发合计 ~2.25 GB | 低于建议阈值（P95 ≤ 3.5 s、RSS ≤ 350 MB） |
| T-2 | `shutdown` 行为 | RUN | **DONE / PASS** | 在途 60 s `pwsh` 工具时发送 shutdown：回执 **15–194 ms**，进程 **98–233 ms** 退出，exitCode **0**；工具未完成（marker=false）；无 partial | 立即中断，有可观测回执，行为可预期 |
| T-3 | Windows 结束整棵进程树 | RUN | **DONE / PASS** | Stop-Process launcher / Stop-Process runtime / `taskkill /T /F` 三种方式：runtime、child、grandchild 全灭，孤儿 **0**，监听端口 true→false | 整树结束、无孤儿；句柄未直接测量，detached/breakaway 未测（残余风险） |
| T-4 | SP1 停止标志（工具调用间隙） | RUN | **DONE / PASS** | `ctx.tools.guard` 检查停止标志：标志后放行调用 **0**；在途 step1 完成、step2/3 未执行；停止延迟 **5.4–7.6 s**（含在途工具 + 下一轮模型决策） | 可可靠在 SP1 停止，延迟 < 10 s grace |

**汇总结论（RUN 建议）**：四项均通过 → **按 D-1“每任务一个独立 DSH 进程”推进，不触发 ACP 切换**。

**必须带入实现的约束**：

1. **容量**：每任务 ~281 MB RSS，FLT 按 300 MB/任务预留并设节点并发上限（16 并发 ≈ 4.8 GB）；启动 P95 ~3.0 s 计入任务延迟。
2. **取消映射**：SP1 用工具调用间隙停止标志（`tools.guard`，已验证）；SP2 对本任务进程 `shutdown`（立即中断，已验证）；SP3 `taskkill /T /F`（已验证）；建议启用 Windows Job Object 兜底 detached/breakaway 子进程。
3. **状态机**：`shutdown` 是进程级立即中断，无 partial 回执；在途工具未完成需由上层判 `TERMINATED_UNCERTAIN` 或按安全点判定，不得假设工具已完成。
4. **未测**：句柄级泄漏、detached/breakaway 子进程、8 进程同时跑真实模型任务的压测、长时间稳定性；冷启动无法真正清 OS 缓存。

5. **版本口径（重要）**：本次实测在 **DSH 0.2.2-rc.1** 上完成；此前锁定版本为 **0.2.1-rc.3**。需由 **SEC/GW 定锁版本**：① 改锁 0.2.2-rc.1 并按该版本复测确认；或 ② 结论**仅对 0.2.2-rc.1 成立**，0.2.1-rc.3 需另测。
6. **SP1 超时兜底**：SP1 停止延迟取决于**在途工具时长**（本次 5.4–7.6 s 因工具短）；**SP1 超过 10 s 必须升级 SP2（`shutdown`）兜底**，不能只依赖 SP1。

> 本结论是 RUN 的实测建议，不替代 Human/Manager 的排期与冻结决定；D-1 仍为 CONFIRMED，实施前仍需按 Task Order 立项。

## 5. 版本锁与 Task Order 批准（2026-11-13 Human 全按推荐）

| 项 | 决策 |
|---|---|
| **版本锁** | **方案 A：锁 0.2.2-rc.1**（四项实测在该版本通过）；`governance/config/dsh-version.lock` 已改为 **0.2.2-rc.1** |
| **T4-RUN-IMPL** | ✅ 批准（仅**底层函数 + 409**；取消链路/并行/测试由 **TC-RUN-09** 补齐） |
| **T4-RUN-03** | ✅ 批准（结果投递闸门 + ReviewHold；依赖 SEC PDP，排在 SEC 后） |
| **TC-RUN-09** | ✅ 立项（取消链路 + 并行 + 测试，2–3 人日） |
| **TC-SEC-01/02 实现** | ✅ 派发（0.2.2-rc.1 升级断言 + `sec_resource_revocation`） |

## 6. 补充记录（2026-11-13）

### MGR-03：ADR-0007 与 FLT-D1 解释注（已回写）

- 已在 `docs/adr/0007-automation-scheduling-module.md` 末尾加「解释注」：池定义/配置归 **FLT**（FLT-D1），AUTO 只消费、不拥有池表；`market_pool_member` 不建。
- **不改 ADR 正文与 `accepted` 状态**。

### SP3 强杀后的终止码：一期沿用 `CANCELLED`

- 问题：SP3 强杀后节点上报 `cancelled`，与「超宽限自动升 SP3 → `TERMINATED_UNCERTAIN`」不一致。
- **决定：一期沿用 `CANCELLED`**（不做 `TERMINATED_UNCERTAIN` + `escalatedToSp3` 改造）；二期再评估。
- 影响：TC-RUN-09 的 SP3 路径保持 `CANCELLED`。

### 已关闭（2026-11-13）

- **fake DSH 隔离复跑**：✅ 在**无 `config.env`、PATH 无 `dsh`（保留 System32）** 下 `process-tree.test.mjs` **4/4 PASS**（0 skipped）。
- **`sensitiveContextActive` 全局变量**：✅ 已改为按 taskId 的 `sensitiveContextTasks` Set（0 残留，node-agent 0 fail）。

### 未关闭项（1 项）

1. **提交拆分**：`permission-pep/index.js` 的 SP1（stop-flag）与 SEC-01（forbidden-trigger）需拆开；`fleet-v1.ts` 依赖的 `task-run-state.ts`/`result-delivery-pdp.ts` 同批提交。

## 7. 补充记录（2026-11-13 13:50，UTC+8，Manager 追加）

### 提交拆分：已关闭

- 关闭对象：§6「未关闭项（1 项）· 提交拆分」。
- 前提：QA 终验 **PASS，可提交（代码级，无阻断项）**（`../qa/final-acceptance.md`；`acceptance-2026-11-13.md` §5）。
- 授权：Human 2026-11-13「授权按方案提交」。
- 结果：分支 `feat/eaagp001-ontology-skill` 新增 7 个本地提交：`e6ddc93`（RUN-04/09）、`1e0e1cf`（SEC-01）、`d594e71`（GW-01/02）、`690b952`（FLT-01/02）、`b0ff2b0`（AUTO-01）、`e7482dd`（RUN-03）、`6a7b208`（文档）。`permission-pep/index.js` 按 SP1 停止标志、SEC-01 触发器拒绝、GW-02 MCP 强制接入分三次入账，互不混入。
- **未 push**；push / PR 须 Human 另行明确授权。
- 备份引用：`refs/heads/backup/pre-split-commits-20261113`（= `b65b784`）、`refs/backup/wip-pre-commits-20261113`（拆分前完整工作树快照）。
- 不含：TC-SEC-02、skill-manifest、EAAGP-001～003 评审改动、`.tasks/approved/T4-*`，仍为未提交并行工作。

### Manager 接任

- Human 2026-11-13 指示「后面你来接管这个项目」「你继续接手整个项目，帮我做整体项目管理和规划及推进」：**Grok Bot 接任本项目 Manager**（项目管理、规划与推进）。
- 交接手册：`manager-handover-2026-11-13.md`；总体计划：`../../project-plan-2026-11-13.md`。
- 权限边界不变：决策须 Human 确认后才写 CONFIRMED；提交与 push 仍须 Human 逐次明确授权。

## 8. Human 拍板（2026-11-13 13:58，UTC+8）

- 来源：Human 2026-11-13 13:58 答复「1 授权，2 租户级，3 同意，4 同意」，对应 `../../project-plan-2026-11-13.md` §4 第 1～4 项。
- 编号说明：仓库内 D-5～D-12 已在 `architect/contract-rework/*`、`pd-auto/06-design-handoff.md` 等处另作他用，为避免撞号，本节从 **D-13** 起编。

| ID | 决策 | 理由 | 主责 | 状态 |
|---|---|---|---|---|
| **D-13** | 授权 push `feat/eaagp001-ontology-skill` 并开 PR（不 force-push、不合并） | QA 终验 PASS，可提交（代码级）；分支领先 origin 的提交需进入评审 | Manager | CONFIRMED |
| **D-14** | `automation-operator` 为**租户级**角色；AUTO 变更端点必须按 tenant 过滤 | 落实只读试点的租户隔离；关闭 QA 终验非阻断发现 #2 的口径问题 | AUTO（实现）、SEC（确认契约） | CONFIRMED |
| **D-15** | 90 天只读试点启动前，GW 部署层强制与企业 CA mTLS 必须完成实环境测试 | 两项都是试点安全边界，目前为 NOT RUN，不能只凭代码级验收 | GW、FLT + SEC | CONFIRMED |
| **D-16** | 后续各批（TC-SEC-02、T4-ASSET/skill-manifest、T4-CGATE、EAAGP-001～003 等）各自先过 QA 复验，再单独提交 | 避免并行改动混提交；沿用本批「QA → 授权 → 拆分提交」流程 | Manager、QA | CONFIRMED |

- 仍待 Human：`开发计划-v3.2` 是否批准、DD-31 是否确认、EAAGP-001～003 目标设计验收与 EAAGP-101 验收（计划 §4 第 5～7 项）。

## 9. 补充记录（2026-11-13 15:30，UTC+8，Manager 追加）

### D-17：允许 MKT 在 mock 下先做 S1（Human CONFIRMED）

- 来源：Human 2026-11-13 14:54「同意，按你的条件让 MKT 先用 mock 做 S1」。
- 条件：
  1. 只做 Listing / Revision 后端骨架，不碰 Grant / Subscription。
  2. SEC 审批和撤权接口用 mock，代码集中在 `governance/src/market/`。
  3. 不提交、不合并；等 T4-SEC 与 T4-FLT 通过后，换成真接口重测，经 QA 复验通过，才能提交。
  4. 验收项含 MKT Human 评审的 6 个 P1，服务端一律 fail-closed。
- 主责：MKT。状态：**CONFIRMED**。

### Manager 决定：S3 双人复核放到二期

- replay 与人工改 tool-state 的双人复核放到二期。一期只记审计，并受 AUTO「INVOKED 不可回退」约束。
- 依据：一期是 90 天只读试点。
- 状态：Manager 已指示 SEC / AUTO 执行；非正式 Human CONFIRMED，如需可补签。

### TC-D3-MKT-01 与 OQ 入账（MGR-03 部分）

- 编号口径：MKT 对照表中的 D1–D3 指 `decision-log.md` §A 的阶段一决策（上架对象、单租户目录、market-listing-review），不是本日志的 D-13 之前条目；M-05 指 §B（三种审批 kind，market-install 退役）。
- **OQ-14：关闭。** 已由 D3 + M-05 取代，现行 MKT 路由已对齐三类 kind。原台账仍写 OPEN，属入账手续，不是设计分歧。
- **OQ-26：关闭。** 实质即已确认的 M-05。`open-questions.md` 中 L38 OPEN 与 L93 PROPOSED 为一号两行漂移，后续对账时合并后标 RESOLVED。
- **OQ-13：部分关闭。** C-01 已批准新增 `mkt.*`。整项仍不能关，剩余归 SEC：注册表仍为 proposed（ADR-0011 要求 SEC 冻结）；handoff 使用的 `mkt.listing.read` 不在已登记 42 条中；H-3 要求的 owner 字段不在 JSON 中；`package.*` 与 `mkt.task.start` 仍为 active，和现行模型 / F2 冲突。
- 本轮不改 `open-questions.md`，只在本日志入账。证据：`../pd-mkt/11-mkt-oq-disposition.md`、`../pd-mkt/13-tc-d3-mkt-01-action-route-reconciliation.md`。

### 仍待 Human

- S4：admin 在 AUTO 端点是否按租户级处理，一期是否不开跨租户运维通道（SEC 倾向不开，已向 Human 请示，尚未答复）。

### D-18：R3 动作执行前审批与二期工具调用闸门的边界（PROPOSED）

- 来源：TC-D3-ARC-03，文件 `../../tc-d3-arc-03-r3-approval-vs-tool-gate-2026-11-13.md`。SEC 尚未复核。
- 问题：D-SEC-04 的 R3 动作执行前审批是否属于二期「工具调用闸门」？
- 选项：A 不属于：执行前同步审批一期生效，二期只新增挂起/恢复式工具调用复核 / B 属于：R3 执行前审批整体推迟到二期。
- 推荐：A。依据 H-13 原文（一期保留 PR-41 同步逐次审批）、p1-review-gate「复核≠执行前审批」、D-2 只推迟执行中副作用阻断。选 B 会把治理面 R3 审批一起推迟，降低已签批的安全不变量。
- 影响：不改 ADR-0010/0012，不改 H-12/H-13/D-2；需 SEC 在 003 追加口径注；PR-41 的 Action 归属转 TC-D3-SEC-03。
- 是否改已批准文件：否（只追加口径注）。
- 状态：**PROPOSED**（待 SEC 复核后，再请 Human 确认）。

### S6 错误码分场景（Manager 入账）

- 来源：SEC 对 D-14 的契约答复 S6；AUTO 已按此实现。交接文件：`auto-d14-sec-flt-handoff-2026-11-13.md`。
- 规则：
  1. 路径寻址（含 `dispatchKey`）跨租户 → 404 `DISPATCH_NOT_FOUND`（防止枚举；本条登记为「不向调用方暴露资源是否存在」的例外）。
  2. 显式选择器不匹配（调用方不属于目标租户） → 403 `TENANT_ACCESS_DENIED`。
- 状态：Manager 已记录 SEC/AUTO 已对齐的契约；非正式 Human CONFIRMED。

### D-18 确认（2026-11-13 15:34，UTC+8，Human CONFIRMED）

- 来源：Human 2026-11-13 15:34「确认 D-18（含 SEC 两条补充）」。SEC 已核对引文并同意选项 A。
- 确认内容：D-SEC-04 的 R3 动作执行前审批不属于二期「工具调用闸门」，一期即生效；二期只新增运行中挂起、复核后按 payloadHash 恢复。
- 一并确认的两条补充（SEC 提出，不是反对 A）：
  1. 一期 fail-closed：若运行期 R3 工具在二期本应走 `gatePoint=TOOL_CALL`，一期不得因闸门未建而无审批放行。应走边界表第 2 行（PR-41 同步逐次审批，TaskRun 保持 RUNNING、PEP 阻塞），或拒绝该次调用。
  2. PR-41 的 canonical Action 不应复用 `mkt.automation.review`（注册表中 domain=mkt、resource=ReviewTask、risk=R2）。逐次审批是 SEC 执行前审批，应走已登记的 `sec.approval.request` / `sec.approval.decide` / `sec.approval.consume`（consume 为 R3），不新增第 5 类 kind。正式判定放在 TC-D3-SEC-03；建议将 `p1-review-gate.md:255` 的复用写法改为提案更正。
- 003 口径注由 SEC 在 F1 之后随 SEC-01 追加。
- 状态：由 PROPOSED 改为 **CONFIRMED**。

### S9 终止入口租户口径（Manager 入账，对齐 S6）

- 来源：SEC 对 RUN S9 五个契约问题的答复；Manager 2026-11-13 15:45（UTC+8）采纳。
- 规则：
  1. 路径寻址跨租户对外返回 404 `RUN_NOT_FOUND`（防枚举，同 S6）；`authz_log` 仍记 `TENANT_ACCESS_DENIED` / `TENANT_MISMATCH`。
  2. `TENANT_MEMBERSHIP_REQUIRED` 不与其他错误码合并；必须先校成员资格再查 run，避免无成员时用 403/404 泄露对象是否存在。
  3. 不新建 outbox；成功路径补 `authz_log allowed=true`，口径同 `task.cancel`。
  4. `/terminate` 一并传入 `allowedTenantIds` 做事务内钉住，对外 404 与审计口径与上相同。
  5. 身份契约：HTTP 人工通道仍为 `requireUser()` + `SYSTEM_TERMINATION_ROLES`；进程内调用走 `requestTermination(..., allowedTenantIds)`；若 HTTP 跨模块回调，允许 `serviceId`（与 `/cancel` 一致），租户取 `serviceTenantId`，拒绝节点证书。
- 状态：Manager 已记录 SEC/RUN 已对齐的契约；非正式 Human CONFIRMED。第 5 条入账后由 RUN 实施。

### S4 / G2 / SEC F1 / 归属 / 提交授权（2026-11-13 16:44，UTC+8，Human CONFIRMED）

- 来源：Human（li）2026-11-13 16:44 在 Manager 会话回复「都同意」「4我改的你合并」。
- **S4：CONFIRMED。** 一期 AUTO 端点上的 admin 按租户级处理，不开跨租户运维通道。由 AUTO 在 G2 之后实施，错误码按 S6，并补测试；经 QA 复验后再提交。
- **AUTO G2 只改测试的拆法：CONFIRMED。** 不改生产代码。
- **SEC F1：CONFIRMED。** li 另于 16:43 在 SEC 会话确认。范围 F1–F3，F4 延后。
- **归属：** `governance/src/skill-studio.ts` 的 126 行未提交改动，以及 14:18–14:22 对 `dispatch.ts` / `flt-tool-events.ts` / 测试的改动，均为 li 本人所改；并入各自批次提交。
- **提交授权（D-16）：** 16:44 授权提交已过 QA 复验的批次，每批单独提交。未授权推送。
- 本节「仍待 Human」中的 S4 至此关闭。

### D-19 break-glass 一期口径（2026-11-13 17:06，UTC+8，Human CONFIRMED）

- 决定：一期 break-glass（紧急撤权）按「单人即时执行 + 24 小时内另一主体事后复核」。permission-matrix 第 232 行「双人」解释为事后复核的第二主体，而非执行前双人审批。
- 条件：执行须带 securityIncidentId；复核须在 24h 内由执行人以外的主体完成；需执行前双人把关的撤权走普通 approve 路径。
- 依据：SEC-02 报告与 pd-sec break-glass「先执行、后复核」设计；Manager 建议，li 原话「按你的建议」。
- 落地：现有 SEC F1–F3 实现无需改代码；SEC 在 SEC-03 登记该口径（只追加）。

## Manager 裁定 2026-11-13 17:30 — CANCELLED 适用范围（ARC-04 / RUN OQ）

- §6（:144-148）的 CANCELLED 终态适用于：取消路径（RUNNING→CANCEL_REQUESTED→节点 POST /cancelled，fleet-v1.ts:521-565）与 SP3 强杀路径。与现有代码一致。
- 复核到期、复核驳回、AWAITING_REVIEW 下外部终止（task-run-review.ts expireReview/驳回/requestTermination）保持 TERMINATED 链。
- 一期不新增 OFFLINE_HALTED；TERMINATED_PARTIAL 是标志不是状态；TERMINATED_UNCERTAIN 一期不写入。
- 节点离线且 Lease 到期的收口：登记 DRAFT-ARC-OQ-01（`.tasks/review/EAAGP-003/arc-draft-oq-offline-lease-expiry-2026-11-13.md`），由 li 在 001–003 验收时拍板。
- 宽限期口径（单段 vs SP2→SP3 两段 10s）与 H-12:38 冲突，待 li 决定，决定后另行追加。
- 本条为 Manager 澄清，li 在 001–003 验收时一并确认。

## D-20 宽限期口径（Human CONFIRMED，2026-11-13 17:31）

- D-20（li 2026-11-13 17:31 确认）：修订 H-12:38 单段宽限。撤权强杀采用两段宽限：SP1 停止后等 10s（node-agent.mjs SP1_STOP_GRACE_MS），SP2 shutdown 后等 10s（OQ-50），然后 SP3 强杀；证据 30s 截止（OQ-51）。与现有代码一致，不改代码。上轮“不采用 SP2/SP3”的裁定作废。
- 本条取代上节「Manager 裁定 2026-11-13 17:30」中“宽限期口径……待 li 决定”一条。

## Manager 裁定补记 2026-11-13 17:32–18:03（SEC-03/05、GW、RUN）

- 17:32 GW P1-01：一期网关租户规则用资源名前缀 `tenant:<id>:<resource>`（严格解析，禁嵌套/伪造），无前缀=全局仅平台管理员可写；gateway_rule.tenant_id 列为二期 OQ。开 TC-GW-P1-02（/check 跨租户限流、GET rules、mask、check 请求体 tenantId 以身份为准）。
- 17:37 SEC-03/05：角色正式名 `tenant-gateway-admin`，`tenant-admin` 为 alias，不扩大 tenant_admin；role_assignment 一期方案 C（租户管理员单租户，授予/使用 fail-closed）、二期方案 A（加 tenant_id）；auth.permissions 映射接入归 SEC（SEC-05），接入前文档一律写“当前仅按角色生效”；认可 `sec.securityincident.create`（R2）及 alias；冻结前补齐 owner。
- 17:44 GW：进程内限流计数→二期 OQ（Redis），一期单实例部署；开低优先级 TC-GW-FE-01（web-legacy 适配）。
- 17:47 SEC：gateway.rules.read / gateway.mask / gateway.ratelimit 仅为审计动作名，不挂 canonical；claimedSessionId 二期方向：会话登记方校验归属后 sessionVerified=true（二期 OQ）；sessionId 与 version check claimedResourceId 均列 SEC-05 一期已知限制。
- 18:03 RUN/GW：开 TC-RUN-10（旧 /tasks 无租户过滤与对象级授权，先方案 A 补授权 / B 一期下线，待 Manager 裁定）；GW 证据日志改名 .txt 而非强制加入；授权 GW 在 P1-02 QA 后于 gateway.ts 实现方案 C 使用侧拒绝；governance 全量测试须 `--test-concurrency=1`。
- 18:11 SEC/GW：(a) alias `execute` 有歧义（rbr.role.execute / run.tool.invoke），裸 execute 不自动解析，写入 ambiguousAliases，代码与审计须写全名；(b) 代理侧 GW_EGRESS_* 原因码一期只写代理日志，条件：带 tenant/principal/requestId 可与 authz_log 关联并纳入审计保留，二期拒绝类回写 authz_log；(c) 新标 deprecated 条目不写入 JSON retirements（维持 17:37）；(d) 网关未映射 mkt.tool.execute 由 SEC 与 GW 在 SEC-05 对账。
- OQ-52（原 DRAFT-ARC-OQ-01，节点离线/Lease 到期收口）Q1–Q4 待 li 在 001–003 验收时勾选。
- 以上为 Manager 裁定，非 li 决策；属 li 决策的仅 D-19、D-20。

## Manager 裁定补记 2026-11-13 18:12–18:16（含对上一节标题的更正）

- 标题更正：上一节「Manager 裁定补记 2026-11-13 17:32–18:03」实际收录到了 18:11 那条 SEC/GW 裁定，时间范围应为 17:32–18:11。原文不改，以本条为准。
- GW 18:12 报告的裁定：
  - (i) 限流计数键从不清理，可导致内存无界增长。一期修复，授权改 gateway.ts：给计数键设上限并按窗口过期清理，超过上限时 fail-closed 拒绝并写审计。
  - (ii) CrudPage/api.ts 不改，web-legacy 规则列表加载出错不显示 code，登记为已知限制。
  - (iii) 平台管理员选择任意租户，一期不做，不新增后端接口。
  - (iv) web-legacy 不新建前端测试框架，以 tsc 加 vite build 通过为准。
- 18:14 SEC-05 §13：
  - §13.2 指的是 GW D-15 测试方案的 S6（:182，GW_EGRESS_* 纳入原因码统一），不是 S4。
  - (b) 目前是「有条件接受、条件未满足」。
  - 已给 GW 开卡 TC-GW-02-LOG，要求 gw-egress-proxy.mjs 所有允许、拒绝和失败分支都写 JSON 日志行，包括现在不写日志的 :110/:134/:145/:169；每行都带 ts、kind、host、port、allowed、code、tenant、principal、requestId；网关不可用时，requestId 由代理本地生成；每个分支都要有测试。
  - GW 等 P1-02 和 GW-02 的 QA 复验结束后，把这项和方案 C、限流计数键清理、gateway.ts 第 73/91 行注释放在同一轮做。
  - 这一轮 QA 通过后，(b) 的条件才算满足。
- 18:16 TC-AUTO-02（QA PASS 后的建议处理）：
  - outbox 或审计不可用时，保留 500 TOOL_STATE_AUDIT_FAILED，fail-closed 并回滚，不改为 409 加尽力审计。
  - 错误码登记进 AUTO README 节。错误体统一用 {error:{code,message,requestId}}，和 GW 拒绝路径一致。
  - update 命中 0 行时，先重新读取再判定，方式同 sync（状态相同返回 NO_CHANGE，推进得更远才算回退），并补单测。
  - 改完重新送 QA。提交时不带 migrations.mjs 里 skill-manifest 那一行。
- 18:13 li 指示：所有 bot 输出一律用中文，已通知 9 个模块。

## Manager 裁定补记 2026-11-13 TC-RUN-10（补记 18:03 第 297 行的「待 Manager 裁定」）
- 18:11 Manager 裁定 TC-RUN-10 走方案 B：一期下线全部旧 /tasks 路由（共 5 条），一律返回 410 DEPRECATED_ENDPOINT，错误体为 {error:{code,message,requestId}}，提示改用 /api/v1/task-runs。全局鉴权钩子先执行，所以匿名请求返回 401，已认证请求返回 410。不查库，不读 body，不改状态。原 09b 的 409 测试改为断言 410。README:69 和 技术方案.md:233 在文末追加下线说明。上面第 297 行的「待 Manager 裁定」以本条为准。
- 本卡范围：只改 governance/src/tasks.ts 和相关测试、文档，不改 web-legacy 的 Tasks.tsx，也不改 governance/src/index.ts。web-legacy 的 Tasks 页登录后会收到 410，这是事先列明的已知影响。
- 18:46 新开卡 TC-RUN-11（低优先级，归 RUN）：把 web-legacy 的 Tasks.tsx 改为调用 /api/v1/task-runs，或者把这一页标为已下线。开工时间排在 TC-RUN-10 提交之后。
- 18:40 记账口径：今后文档里的测试计数一律写成「HEAD 已跟踪测试 + 提交号 + 命令」，例如 bec2b40 147/147（--test-concurrency=1）。证据日志一律用 UTF-8 无 BOM，不用 PowerShell 的 `>` 重定向。

## Manager 裁定补记 2026-11-13 18:54–18:56（GW 第二轮、SEC-05、RUN-11）
- 18:54 方案 C 的使用侧校验同时适用于两条路径：角色路径（tenant-gateway-admin，别名 tenant-admin），以及 gateway.rules.write 权限点路径。一期只认单租户管理员：持有该权限点、但属于多个租户的用户写规则时，一律 fail-closed 拒绝。P1-01 里原来断言允许的那条用例（持权限点、属于 2 个租户、写本租户规则）改为断言拒绝，测试注释写明依据本裁定。auth.permissions 映射接通后，权限点路径按同样口径执行。
- 18:54 方案 C 的授予侧校验（policy.ts:26）归 SEC，纳入 SEC-05：授予 tenant-gateway-admin、tenant-admin 或 gateway.rules.write 时，要校验被授予者只属于一个租户，否则 fail-closed 拒绝授予。
- 18:54 新开卡 TC-GW-03（归 GW）：网关 requestId 现在用的是 Fastify 默认的 req-N，进程重启后会重复，跨重启和代理日志关联时会撞号。改成 UUID，或者带上进程启动标识。只改 index.ts 的 genReqId，排在 GW 第二轮提交之后。
- 18:54 /gateway/egress/check 响应新增 tenantId 和 tenantSource 两个字段，先登记在 deploy/egress-proxy/README §7 和 GW-deploy-notes §5，架构师下次更新时收录进 data-contracts。
- 18:54 一期已知限制：
  - 代理 mTLS principal 还没用真实证书测过，部署层 E2/E3 要等 li 提供 D-15 真实节点环境（li 18:37 已确认由他提供）；
  - 同形异体字可以绕过前缀，二期随 gateway_rule.tenant_id 列根治；
  - AUTH_DISABLED 禁止在生产环境开启；
  - allow 审计和规则 INSERT 不在同一事务，二期作为 OQ。
- 18:55 TC-RUN-11 采用方案 Y：web-legacy 的 Tasks.tsx 改成静态下线说明页，不调用任何旧 /tasks 接口，引导用户改用新 console 的 Task / TaskRun 视图；侧栏入口保留，标注「（已下线）」。这次不改 vite.config.ts，/tasks 代理登记为已知项，避免和 GW 第二轮冲突。

## 19:07 裁定（Manager）
- GW：0 个租户的 gateway.rules.write 权限点持有者，返回码由 TENANT_MEMBERSHIP_REQUIRED 改为 403 TENANT_ADMIN_SINGLE_TENANT_REQUIRED，与角色路径一致（“恰好 1 个”）；GW 在 README §8 注明。
- SEC 授予侧方案 C（policy.ts POST /roles/assign）：沿用错误码 TENANT_ADMIN_SINGLE_TENANT_REQUIRED；AUTH_DISABLED 下同样生效，在 SEC-05 注明；作为独立一批，QA 通过后单独提交，不并入 GW 第二轮。
- 新开 TC-SEC-06（P0）：(a) POST /roles/assign 校验调用者，只有平台管理员或目标租户的 tenant-admin 可以授予，禁止给自己授予 admin 类角色；(b) PUT /auth/users/:userId/tenants/:tenantId 加成员资格侧检查，持有 admin 类角色的用户加入后若 ≥2 个 active 租户则 403 并写审计；(c) 授予和加入成员两条路径放在事务内，对 userId 加 pg_advisory_xact_lock，消除竞态；(d) 允许授予时也写 authz_log（sec.role.grant，R3）。GW 使用侧继续兜底。
- 已知项：auth.permissions 尚未接线，权限点没有授予入口；接入权限点映射时，要同步扩充授予侧的拦截列表（登记到 SEC-05）。
- 持久风险提示：在 TC-SEC-06 修复前，任何已认证用户都能调用 POST /roles/assign，包括给自己授予 admin，属于上线阻断项。

## 19:18 裁定（Manager，TC-SEC-06 细化）
- 授予人：一期只允许平台 admin 授予角色（方案 c），和 requireTenantAdmin（auth.ts:101-107）的实际行为一致，不扩大 tenant_admin 范围（对应 17:37 裁定）。tenant-admin 是 tenant-gateway-admin 的旧名，在 SEC-05 §14 中写明。租户级授予人及白名单（operator / sec-responder / automation-operator）作为二期草案登记。
- 所有角色都不能自授（包括平台 admin），返回 403 ROLE_SELF_GRANT_FORBIDDEN。breakglass 走单独流程。
- 新增错误码 ROLE_SELF_GRANT_FORBIDDEN、ROLE_GRANT_HUMAN_ONLY、ROLE_GRANT_INVALID(400)、AUTHZ_AUDIT_UNAVAILABLE(503)，并入错误码统一提案。审计写不进去时 fail-closed，并回滚授予。
- 加入成员被拒时，审计 action 用 sec.membership.manage。
- 目标用户不存在或不是 active 时，返回 400 ROLE_GRANT_INVALID 并写拒绝审计，并入 TC-SEC-06。
- 新开 TC-SEC-07（P0）：POST /policy 不校验调用者，任何已登录用户都能写入 effect=allow 的策略。一期只允许平台 admin 写入；允许和拒绝都写 authz_log；审计写不进去时 fail-closed。在 TC-SEC-06 送 QA 之后开工，属于上线阻断项。

## 19:20 补记（Manager，GW 第二轮范围依据）
- 以下各项由 Manager 在 2026-11-13 18:37 前后的 GW 第二轮派单中裁定，当时没有单独记入本日志，现补记：
  - 前缀解析严格化，拦截零宽、全角和百分号编码三类绕过。
  - 非法前缀返回 400 时写 deny 审计。
  - GET 在 SQL 层按租户过滤。
  - web-legacy 的 vite dev proxy 增加 /gateway 和 /auth。
  - Gateway 页租户列表加载失败时显示错误行。
  - GW-02 的各项条件：
    - 默认绑定 127.0.0.1，绑定非回环地址必须显式配置环境变量并输出告警。
    - pinnedIp 要有单元测试。
    - 超时变量不是数字时回退默认值并告警。
- 上述各项已随 Commit 66f9535 入库，QA 复验报告 1EDEF045…4F4A 为 PASS。
- TC-GW-02 条件①（D-15 的 E2/E3 和真实 mTLS principal）仍未满足，阻断试点放行，等 li 提供 D-15 环境后实测。
- QA §13 的 4 条非阻断建议作为一期已知项登记，其中包括限流上限由所有租户共用、代理响应头需要字符白名单。由 GW 评估后归入后续卡。

## 19:21–19:23 裁定（Manager）
- TC-GW-03 范围扩展（QA gw-round2 §13 的建议）：
  - gateway.ts 前缀检查注释改正为实际层数。
  - gateway-rules-authz.test.mjs 新增用例：单租户权限点持有者写其他租户的规则，返回 TENANT_ACCESS_DENIED。
  - gw-egress-proxy.mjs 响应头里的 code 和 requestId 加字符白名单：代理本地生成的 requestId 必须符合白名单；不合规的值不原样回显，要替换或丢弃，并写日志。
  - 以上各项都要有测试。改动的文件先做 -gw03 备份。
- 限流计数上限由所有租户共用：作为一期已知限制登记到 GW-deploy-notes。按租户分配配额列为二期 OQ，与 Redis 限流一并处理。
- TC-SEC-06 小口径：
  - ① 先校验调用者（非平台 admin 返回 403），再校验参数；缺 userId 统一返回 400 ROLE_GRANT_INVALID。原有测试第 7 例跟着修改。在 SEC-05 §14 中登记为返回码变更。
  - ② 停用路径一期不加 advisory lock，记为已知项。
  - ③ 读取成员资格失败时 fail-closed，返回 403 AUTHZ_DENIED；同时写服务端日志（带原因和 requestId），审计可用时写拒绝审计，并补测试。
  - ④ 自授判断只比较 userId，识别不出同一个人的多个账号，记为已知限制，二期与身份源打通一并处理。

## 19:26 裁定（Manager，TC-SEC-06 在 AUTH_DISABLED 下的口径）
- QA 在核对 19:18–19:23 补记时提示：auth.ts:102 的 requireTenantAdmin 在 AUTH_DISABLED=true 时会直接放行。口径定为两条：
  - 调用者身份校验跟 requireTenantAdmin 保持一致，AUTH_DISABLED 下不做。该模式没有真实身份，而且禁止在生产启用。
  - 以下校验在 AUTH_DISABLED 下仍然生效：单租户校验（即 19:07 的口径）、禁止自授（包括 dev 身份）、目标用户有效性、审计与事务。
- 在 SEC-05 §14 和代码注释中写明上述两条，并各补一条 AUTH_DISABLED=true 的测试。
- 授予侧补条件（AUTH_DISABLED 的注释、文档和测试）先单独补完送 QA，该批提交之后再把 TC-SEC-06 写入仓库。

## 22:08 裁定（li 22:05 提出，Manager 记录：平台 CA 一期产品口径）
- 一期就把平台 CA 当成产品做完，而不是 PLANNED。
- 节点自己生成 CSR 和私钥（进入钥匙串或 TPM），私钥不出节点。
- 节点拿一次性 enrollment token 向 SEC 申请，平台 CA 自动签发并登记指纹。
- 第 60 天自动轮换，保留 7 天双证并行。
- 吊销走 SEC 广播；一期不必上完整的企业 CRL/OCSP。
- 企业 CA import 仍放二期。
- 在这条「申请—签发—登记—轮换—吊销」链路没有跑通之前，不把人工配 PEM、配 MTLS_CA_FILE 当作试点准入。
- 因此：S1（由谁签发）一期定为平台 CA，不再等待企业 PKI 才能继续一期工作。S7（测试子 CA / 生产企业 CA 是否算 E3）随企业 CA 导入放到二期，不作为一期试点准入条件。
- 现有 enrollment token 与「从 TLS 连接提取指纹」可以沿用，但含义从「绑定一张已由企业 CA 签发的证书」改为「凭令牌向平台 CA 申请签发」。
- 本裁定只追加，不改写既有条目（含 18:54、19:20 关于 D-15 / E2/E3 的原文）。签发与试点准入以本条为准。

## 21:15 确认（li 2026-11-13 21:15 在聊天中确认，Manager 23:23 补记）— 开发计划 v3.2、DD-31、TC-MGR-04

- 本条只追加，不改写 :189、`.tasks/review/project-plan-2026-11-13.md:111` 及 `docs/开发计划-v3.2.md:5` 的原文；有效口径以本条为准。
- **开发计划 v3.2**：批准 `docs/开发计划-v3.2.md` 作为板块路线；执行状态以 `.tasks/review/project-plan-2026-11-13.md` 与本决策日志为准。
- **DD-31（失败与部分装载）**：按 `.tasks/review/EAAGP-004-v2/decision-log.md:43` 的原建议确认。原文：「失败与部分装载：强制项失败不 Ready；可选降级需显式记录；禁止部分启动后补装」。
- **TC-MGR-04（OQ-37 撞号修正）**：确认为有条件通过，残留条件仍开放：`open-questions.md` 重复编号与状态冲突；OQ-37 尚未逐处核对。本条不含 TC-D3-MGR-04（001/002 Human 签批卡）。
- 本条不代替 EAAGP-001～003 目标设计验收，也不代替 EAAGP-101 验收（:189 其余待办仍在）。
- 依 li 23:20 范围：EAAGP-001～003 与七模块 PD 汇总本次不冻结，仍为 REVIEW / DRAFT，待独立 QA 与 Human 验收。

## OQ-52 收口（节点离线 / Lease 到期与终止码，追加，不改写原行）

- 依据：:277-284、:299；原 DRAFT-ARC-OQ-01。本条只追加，不改写 :281、:299 原文。
- **Q1–Q3，与 CANCELLED 范围不变**：
  - CANCELLED 终态只覆盖取消路径（RUNNING→CANCEL_REQUESTED→节点 POST /cancelled）与 SP3 强杀路径。
  - 不含复核到期、复核驳回、AWAITING_REVIEW 下的外部终止（仍走 TERMINATED 链）。
  - 不含节点离线 / Lease 到期收口（该收口仍属 OQ-52 议题本身，不并入 CANCELLED）。
  - 一期不新增 OFFLINE_HALTED。
  - TERMINATED_PARTIAL 是标志位，不是状态。
- **Q4（li 在聊天中的更正）**：只替换 :281 中「TERMINATED_UNCERTAIN 一期不写入」这一分句，有效口径改为「TERMINATED_UNCERTAIN 一期写入」（方案 3）。:281 其余分句（一期不新增 OFFLINE_HALTED；TERMINATED_PARTIAL 是标志不是状态）不变。原行不改写，以本条为准。

## :333 澄清（2026-11-13，只追加，不改写 18:54 原文）

- 18:54 原文（:333）写：`/gateway/egress/check` 响应新增 tenantId 和 tenantSource 两个字段，先登记在 deploy/egress-proxy/README §7 和 GW-deploy-notes §5。
- 澄清：完整字段定义实际落在 `deploy/egress-proxy/README.md` §8；§7.3 仅有配合说明（网关侧响应新增这两个字段，原有字段不变）。GW-deploy-notes 对应小节为 §5.7，并写明与 README §8 内容一致。:333 的「§7 / §5」应以现文 §8 / §5.7 为准解读，18:54 原行不改写。
- 依据：`.tasks/review/EAAGP-004-v2/gw/data-contracts.md`；QA `gw-data-contracts-cite-check-2026-11-13.md`。

## Manager 裁定 2026-11-14 00:24 — TC-MGR-04 遗留收口（追加，不改写原行）

- 依据：QA 只读盘点 `.tasks/review/EAAGP-004-v2/qa/mgr04-residual-inventory-2026-11-14.md`（sha256 `8b4853bf59772876a3243c871be507575963a45b1d8e3d94e9f94274af063828`，43692 B）§2、§3、§4、§7；:403-408（21:15 确认，TC-MGR-04 有条件通过）。
- **裁定 1（OQ-36～41 撞号）**：`open-questions.md` 中 OQ-36～41 两套口径撞号，统一按 OQ-37 已有先例处理：Architect 契约口径（§5.5、§6.2）保留原号；Manager 后加口径（§5.1、§5.3、§5.4）改用新号 OQ-36→OQ-44、OQ-37→OQ-45、OQ-38→OQ-46、OQ-39→OQ-47、OQ-40→OQ-48、OQ-41→OQ-49。只更名，不改内容；`decision-log.md` L111–L114（§J）按旧号记录的 Manager 关闭与 Human 批准，内容不变，只是编号映射到新号。执行前已核实：OQ-44、OQ-46～49 在仓库中只用于上述 Manager 口径主题，无他用。
- **裁定 2（OQ-closure 直接改写）**：`OQ-closure-and-parallel-plan.md` 的未提交直接改写（L31、L48 的 OQ-37 改为 OQ-45）违反 `decisions/adopted-decisions.md` L62「不直接改」，恢复为 HEAD 内容后再追加更名说明。
- **执行（2026-11-14，均为只追加；备份后缀 `.bak-20261114-mgr04`；未 add/commit）**：
  - `OQ-closure-and-parallel-plan.md`：恢复为 HEAD blob `cd2bdc1`（9270 B），追加 §8「编号更名说明（2026-11-14）」L144–L179，逐行对照 L17–L20、L31、L32、L48、L49、L85。
  - `open-questions.md`：追加 §7「OQ 编号更名对照（2026-11-14）」L209–L256，含更名对照、同号重复登记/状态矛盾（OQ-02/03/18/22–27、28–35、45、42/43）各以哪一行为准、L180 节号疑点；判断不了的标「待核」。
  - `human-decision-card.md`：追加编号注 L121–L122（L96 OQ-37 读作 OQ-45；同表 L95/L97–L99 读作 OQ-44/46/47/48）。
  - `architect/immediate-termination.md`：追加编号注 L328–L329（L308 OQ-37 是 Architect 原号的子主题，按原号读，不是 OQ-45）。
  - 本条：L428–L444。
- **未执行，留待后续**：
  - `architect/scheduling-and-capacity.md:289`（OQ-37 高风险专用资源池，Architect 原号子主题）：该文件工作区有未提交修改（git status M），按规则未写，待该文件改动方入库或确认后再补注。
  - `decisions/task-cards-2026-11-13.md:133` 标 TC-MGR-04「✅ 已完成（L112/L148 → OQ-45）」与现场不符，需更正为「有条件通过，待 QA 复验」；该文件有未提交修改，本次未动。
  - QA 盘点 U4（final-round/README.md:141「OQ-37.38/43」）、U5（14 处子主题是否改写为 `OQ-37.cancel` / `.secure-pool`）、U6（斜杠简写 7 行）、L180 节号，以及 OQ-42/43 与 immediate-termination §11 的撞号，仍开放。
- **状态**：TC-MGR-04 仍为**有条件通过**；待 QA 复验本次追加（恢复后哈希 = HEAD blob、各文件 = 备份 + 追加段、对照行号与内容）通过后再关闭。

## Manager 裁定补登 2026-11-14 01:30 — TC-SEC-08 与 TC-P1-CLOSE-RUN-01（追加，不改写原行）

- 本节各条均为 **Manager 裁定**（Manager 补登），不是 li 确认。本节只追加，不改写上文任何原行。

### A. TC-SEC-08（`POST /policy` 后续收口）

- **A1（Manager 裁定 A）**：拒绝审计写入失败时，接口仍返回原拒绝码，不返回 503。依据：已入库的 `.tasks/review/EAAGP-003/sec-03-reconcile-2026-11-13.md` §15.1 第 3 条（:440「拒绝审计在事务外写，写失败不吞掉拒绝」）。Manager 最初的 TC-SEC-08 卡写成 503，是误写，在此更正。
- **A2（Manager 裁定，补登）**：`pool.connect` 失败时返回 503 `AUTHZ_AUDIT_UNAVAILABLE`，不写策略行。依据：TC-SEC-08 卡第 2 项；reconcile §15.1 原文（:440）只写了允许审计与 `INSERT INTO policy` 同事务、审计写失败回滚返回 503，未写连接失败的情形，在此补登。
- **A3（Manager 裁定）**：`effect` 只接受 `allow` / `deny`；trim 后大小写敏感；缺省、null 或空白时仍默认 `allow`；其他取值返回 400 `POLICY_WRITE_INVALID`（并写拒绝审计，判定顺序仍为先调用者、后参数，同 reconcile §15.1 第 4 条 :441）。来源：TC-SEC-08 卡第 5 项（2026-11-14 约 00:03）。
- **A4（已知项与后续）**：
  - `smoke.mjs:103` 与 `admin.html:276` 调用 `POST /policy` 时不带平台管理员身份，只在 `AUTH_DISABLED=true` 开发模式下可用。只登记，不改。依据：SEC TC-SEC-08 第 6 项只读核查。
  - 拒绝审计写入失败、`pool.connect` 失败两条路径缺服务端日志，记为后续小卡。
- **QA**：`.tasks/review/EAAGP-004-v2/qa/sec08-reverify-2026-11-14.md`（sha256 `35ba6f5334230abf17deb05ee81a3d1d8ef837a6880df553aad0bba5cd217fcb`，19575 B），结论 PASS（无条件）。

### B. TC-P1-CLOSE-RUN-01（OQ-52 方案 3：`TERMINATED_UNCERTAIN` 一期写入）

- **B1（Q3，Manager 裁定）**：原因码用 `LEASE_EXPIRED`。依据：`governance/src/task-run-state.ts:63` 已有该枚举。验收包 `acceptance-pack-001-003-2026-11-14.md:152` 的对应项仍待 li 勾选，本条不代替。
- **B2（Q4，Manager 裁定）**：完整实现 OQ-52 方案 3（依据：本文件 :412-421）。新增状态边 `CANCEL_REQUESTED→TERMINATION_REQUESTED`，只有系统 sweep 能走。迟到上报仍返回 409，证据写入 `normalized_run_event`，并写一条 `authz_log`。方案页依据：`.tasks/review/EAAGP-003/arc-draft-oq-offline-lease-expiry-2026-11-13.md` :47（需新增边）、:49（迟到上报 409、作追加证据）；方案页第 3 题（:72-74）与验收包 :44 仍待 li 勾选，本条不代替。
- **B3（Q5，Manager 裁定）**：sweep 用 POST 端点 `/api/v1/task-runs/offline-lease-expiry/sweep`，不用进程内 `setInterval`。参照 AUTO 的 ttl-sweep：`governance/src/automation/dispatch.ts:752`（`POST /api/v1/automation/dispatches/ttl-sweep`，函数 `sweepQueueTtl` 在 :331；RUN 回报所引的 :714 是旧版行号）。扫描间隔建议 10s，不超过 30s；Manager 确认采用 RUN 提出的值。
- **B4（Q6，Manager 裁定）**：两段收口。先到 `TERMINATING`；超过 30s 证据截止（OQ-51，D-20 已确认的宽限数值）后，由下一次 sweep 落 `TERMINATED_UNCERTAIN`。
- **B5（Q7，Manager 裁定）**：单独写一个系统 sweep 函数，不改 `requestTermination`（其人工入口仍只接受 `AWAITING_REVIEW`）。收口时调用 `releaseLeases`；状态更新带 `WHERE status=` 条件，并做并发测试。**本条取代** `.tasks/review/EAAGP-003/arc-draft-oq-offline-lease-expiry-2026-11-13.md:51`「放宽 `requestTermination` 的状态限制」的写法（任务卡原写作 `arc-draft-003-h12-diff-2026-11-13.md:51`，经核对该行不含此句，实际出处为方案页 :51；QA `run01-reverify-2026-11-14.md:79` 同此）。
- **B6（Q1–Q2，待 li 定）**：候选判定与离线阈值待 li 定。目前是可替换的保守默认实现；由于一期不签发任务级 Lease，实际基本不会收口。对应验收包 :44 与 C-04（验收包 :148 起「C-04 补充待 li 定项」）。
- **B7（后续项，均记为后续卡）**：
  - V1 测试缺口：单独去掉 `WHERE status=` 或 `FOR UPDATE`，都不会把测试打红。
  - 迟到证据的审计写入失败，会连证据一起回滚。
  - README 末行缺换行。
  - 人工 `/cancel` 会先写 ACCEPTED 记录再返回 409（既有行为）。
- **QA**：`.tasks/review/EAAGP-004-v2/qa/run01-reverify-2026-11-14.md`（sha256 `4c1d5c62443b8443273912986eb2604ceff03e7c904379f0a31a0ce5dc17ff5b`，27867 B），结论 PASS（附 7 项非阻断登记，见该报告 §9）。

## TC-MGR-04 关闭记录与 01:30 补登补充（2026-11-14 02:05，Manager 追加，不改写原行）

- 依据：QA-04 独立复验报告 `.tasks/review/EAAGP-004-v2/qa/mgr04-close-reverify-2026-11-14.md`（sha256 `ccc1892af3a13891caa71f48966649df3a8acbee601a4c998789995a733f1e12`，21918 B），结论为有条件 PASS，条件 C1、C2，另有轻微不符 N2。

### N2：B3 补充（sweep 端点鉴权，Manager 补登）

- 补充 :464 B3：离线 sweep 端点 `POST /api/v1/task-runs/offline-lease-expiry/sweep` 的鉴权与 AUTO ttl-sweep 一致。
  - 未认证都返回 401 `UNAUTHORIZED`。
  - 节点身份、服务身份都返回 403，只是错误码名不同：离线 sweep 用 `RUN_SWEEP_HUMAN_ONLY`，ttl-sweep 用 `AUTOMATION_HUMAN_ONLY`。
  - 允许的角色都是 `admin` / `automation-operator`。
  - 作用租户都经 `singleTenant` 确定，请求体中的 tenantId 都被忽略。
- 离线 sweep 有两处比 ttl-sweep 更严：缺 userId 返回 401；所有 401/403 都写 `authz_log` 拒绝审计。请求体中的 `now` 被忽略（ttl-sweep 接受 `input.now`），这是按裁定有意的不同。
- 依据：`.tasks/review/EAAGP-004-v2/qa/run01-reverify-2026-11-14.md` §6.2「端点鉴权」对照表，及 :14「端点鉴权，均与 Manager 转述的裁定一致」。

### TC-MGR-04 关闭记录

- **结论：TC-MGR-04 关闭。** QA-04 有条件 PASS 的条件已满足：C1 见下文第 1 条；C2 见下文第 2 条；N2 已在上文补登。
- **关闭范围**：OQ-36～41 撞号更名（Manager 口径改用 OQ-44～49）与批准记录同步，以及 OQ-closure 恢复为 HEAD 后追加说明。见本文件 :429–:444（Manager 裁定 2026-11-14 00:24）。:408、:444 的「有条件通过」由本条接续为关闭。
- **1. task-cards :133 更正（C1 / N1）**：已按 N1 在 `decisions/task-cards-2026-11-13.md` 末尾追加更正注（L280–L281），未改 :133 原行。更正后读作「有条件通过（见 decision-log :444），关闭见 decision-log 新增 TC-MGR-04 关闭记录」，即本条。
- **2. 遗留项转后续卡 TC-MGR-07（C2 / N5）**：以下各项不随 TC-MGR-04 一并关闭，转入 TC-MGR-07。U4～U6 的含义取自本文件 :443 与 QA 盘点 `qa/mgr04-residual-inventory-2026-11-14.md` §6；QA-04 C2 与 N5 原样引用了这些编号。
  - `architect/scheduling-and-capacity.md:289`（OQ-37 高风险专用资源池，Architect 原号子主题）：补读号注。该文件工作区有他方未提交修改，待其入库或确认后处理。
  - U4：`architect/contract-rework/final-round/README.md:141`「OQ-37.38/43」，疑为 OQ-37/38/43 笔误。
  - U5：子主题归属。immediate-termination.md:308、scheduling-and-capacity.md:289 等 14 处是否改写为 `OQ-37.cancel` / `OQ-37.secure-pool`；p6 仅为 proposed，未见裁定。
  - U6：斜杠简写 7 行（decision-log.md:84/109、T4-task-order-index.md:50、docs/方案冲突与差距清单.md:138、architecture-design-package.md:469/521、runtime-dsh.md:66），编号集合混合两种口径。
  - `open-questions.md` L180「以 §5.1 表为准」节号疑点（疑为 §6.2），见该文件 §7.3。
  - OQ-42 / OQ-43 的状态冲突与撞号：open-questions L150 对 L177/L207，L136 对 L178/L208，见该文件 §7.2。
  - `architect/immediate-termination.md` §11 的两处撞号：L309（OQ-38 高风险离线策略）、L310（OQ-43 终止宽限）。
- 本条不代替提交授权。提交仍按 D-16，由 Manager 与 li 授权后执行。

## li 裁定 2026-11-14 09:29（li 在卡片上选定，Manager 记录；追加，不改写原行）

- 本节三条均为 **li 裁定**，由 li 在卡片上选定，Manager 只做记录；本节只追加，不改写上文任何原行。

### 1. 平台 CA 一期范围（收窄 22:08 裁定的一期内容）

- **一期只做核心**：契约、根与签发、签发接口、多证书登记、节点密钥和 CSR，约 10 人日。
- **放二期**：轮换、吊销广播、服务身份。
- 关系：:391-401（22:08 裁定）把「第 60 天自动轮换、7 天双证并行」和「吊销走 SEC 广播」写在一期；就一期范围而言，以本条为准，:391-401 原文不改。
- 对应 `.tasks/review/project-plan-2026-11-13.md:131` 待定的 CA 切片范围，本条关闭该项。
- 待核：`project-plan-2026-11-13.md:129` 的试点准入写的是「申请—签发—登记—轮换—吊销」链路跑通。轮换、吊销放二期后，试点准入链路是否同步收窄，本裁定没有写明，待 li 确认。

### 2. TERMINATED_UNCERTAIN 一期触发条件（OQ-52 Q4 触发范围）

- **触发条件**：以 `node.last_seen` 超过 300 秒判定节点离线并收口。
- **不新增**任务级 Lease。
- 有绑定 Lease 的运行，收口时一并吊销。
- 对应 :467（B6，Q1–Q2 候选判定与离线阈值待 li 定），本条关闭 B6；也对应验收包 `acceptance-pack-001-003-2026-11-14.md:44` 与 C-04 中的离线判定项。
- **与已提交代码的差异**：RUN-01（`52463e1`）`governance/src/task-run-offline-sweep.ts` 的默认候选判定与本裁定不一致，需另开实现卡跟进（见下）。只读核对结论：
  - 不一致：`defaultOfflineLeaseCandidateSelector`（:62-101）通过 :78-79 `JOIN … policy_lease … task_run_id` 要求运行有任务级 Lease，无任务级 Lease 的运行一律不选中（注释 :64-65）；离线判定是「`GREATEST(node.last_seen, runtime_instance.last_heartbeat)` 早于最晚 Lease 到期」且「Lease 已到期」（:82-84），没有 300 秒阈值，也同时看了 `runtime_instance.last_heartbeat`。
  - HTTP 端点 :348 只用默认判定，不能注入；候选注入点（:108、:281）只在进程内调用时可用。
  - 一致：来源状态 RUNNING / DISPATCHING / CANCEL_REQUESTED（:35）；收口时调用 `releaseLeases`（:163），它对该运行绑定的 `policy_lease` 置 `revoked=true`（`task-run-review.ts:274-279`），即「有绑定 Lease 的一并吊销」；两段收口与 30s 证据截止（:8-11、:165）不受本裁定影响。
  - 头注释 :19-21 与 :94 仍写「待 li 拍板第 1–2 项」，已被本条取代。

### 3. MKT Grant/Subscription 与 DELIV 后端

- **先只出开工准备**（接口与依赖清单等），正式实施等 EAAGP-001～003 验收之后再开。

### 4. 本日已完成的提交（均经 li 授权，D-16）

| 提交 | 内容 | 文件数 | 授权 |
|---|---|---|---|
| `ec085ac` | 文档批（P1 收尾文档、TC-MGR-04 关闭、验收包、GW-D15 勘误及 QA-04/07/08 报告） | 20 | li 2026-11-14 09:22 |
| `dda3c6d` | dsh / cgate 批（含 QA-09 报告） | 11 | li 2026-11-14 09:22 |
| `f15ea48` | skill-manifest（TC-P1-CLOSE-AST-01） | 7 | li 2026-11-14 09:28 |
| `d73e178` | TC-SEC-08 | 2 | li 2026-11-14 09:28 |
| `52463e1` | RUN-01（TC-P1-CLOSE-RUN-01） | 8 | li 2026-11-14 09:28 |

- 均已 push 到 `origin/feat/eaagp001-ontology-skill`；本节写入时 HEAD = `52463e1`。

## QA-10 勘误（Manager，2026-11-14 09:40，追加，不改写原行）

- 依据：QA-10 报告 `.tasks/review/EAAGP-004-v2/qa/mgr08-rulings-append-2026-11-14.md`（sha256 `ed6fb120f898c1918c491f900239970e1ac1a1f1f0cd774079ef094b6baf34a2`，15285 B），结论为有条件 PASS。本节针对上一节「li 裁定 2026-11-14 09:29」（L503–L542）。
- **C1**：:510 的「约 10 人日」是 Manager 在审批卡片选项标题里写的估算，li 选中的裁定值里没有这一项，应读作「约 10 人日（Manager 估算，非 li 裁定）」。`project-plan-2026-11-13.md:137` 同此。
- **N2**：:530「（接口与依赖清单等）」是 Manager 举的例子，不是 li 原话。li 裁定原文只到「先只出开工准备，正式实施等 001～003 验收后」。
- **N3**：:523 把「同时看了 `runtime_instance.last_heartbeat`」列为与裁定不一致，这是 Manager 对 li 裁定「以 `node.last_seen` 判定」的实现解读，属于按既有裁定确定实现细节，不是 li 原话。该口径已写入 TC-RUN-11；如 li 另有意见，再调整。
- **N4**：验收包 `acceptance-pack-001-003-2026-11-14.md:153`（C-04 第 14 条，架构师建议「统一以 Lease 到期未续租为唯一触发条件」）已被 li 2026-11-14 09:29 裁定②取代：一期以 `node.last_seen` 超过 300 秒判定离线并收口，不新增任务级 Lease，有绑定 Lease 的一并吊销。验收包已在文末 L179–L180 追加取代说明（未勾选，未改原行）。
- **N1**：`project-plan-2026-11-13.md:137`「第 132 行其余待拍板项不受影响」一句不准确，勘误见 `project-plan-2026-11-13.md` §12（L141–L149）。

## li 裁定 2026-11-14 09:47 与 TC-P1-CLOSE-RUN-02 状态（Manager 追加，不改写原行）

### 1. li 裁定（09:47，卡片原文）

- 「试点准入收窄为申请—签发—登记跑通，轮换和吊销随二期验证」
- 处理：`project-plan-2026-11-13.md` 第 129 行的试点准入（M5）链路，就一期而言按本裁定收窄为「申请—签发—登记」；§11 第 137 行「第 129 行试点准入链路是否随之收窄：待 li 确认」随本裁定关闭。原行不改，见 project-plan §13。

### 2. 卡号勘误（TC-RUN-11 撞号）

- 本日志 :549（QA-10 勘误 N3）写的「该口径已写入 TC-RUN-11」与已入库的 TC-RUN-11 撞号。已入库的 TC-RUN-11 是 web-legacy 方案 Y（见 :326、:339，提交 `728fa8e`）。离线收口实现卡正式名称为 **TC-P1-CLOSE-RUN-02**，:549 的「TC-RUN-11」应读作「TC-P1-CLOSE-RUN-02」。:326、:339 指的是 web-legacy 那张卡，不受影响。
- 本日志其余各处没有同样的误写（按「TC-RUN-11」全文检索核对）。
- TC-P1-CLOSE-RUN-02 的代码备份后缀沿用 `.bak-20261114-run11`，不改名。

### 3. TC-P1-CLOSE-RUN-02 状态

- RUN 于 09:46 完成，已转 QA-11，未提交。RUN 自报 3 个文件：
  - `governance/src/task-run-offline-sweep.ts`：`0b9d2b20…719f`，20262 B
  - `governance/test/run-offline-lease-sweep.test.mjs`：`50a4751f…610d`，34347 B
  - `governance/README.md`：`1b65547d…5206`，10967 B
  - `tsc` 退出码 0，测试 398/398 通过。
- Manager 写本节前只读核对过上述 3 个文件的哈希前后缀与字节数，均一致。
- Manager 按既有裁定确定的实现细节如下，已报 li，均不是 li 原话：
  - ① `last_seen` 为 NULL 的节点一期不收口，列为待办。
  - ② 原因码一期维持 `LEASE_EXPIRED`，避免改动契约；是否改为离线类原因码列为待办。
  - ③ 阈值默认 300 秒，只能由环境变量 `RUN_OFFLINE_NODE_THRESHOLD_SECONDS` 配置，HTTP 端点不开放。
  - ④ `governance/.pgdata-test-*` 遗留目录暂不删除，清理另行安排。

## li 2026-11-14 09:53「001-003 同意实施」（Manager 记录，追加，不改写原行）

### 1. 原话与 Manager 理解

- **li 原话（09:53）**：「001-003同意实施」
- **Manager 理解（非 li 原话，已向 li 说明；如有出入再调整）**：EAAGP-001～003 验收通过，同意进入实施。
- 据上文「li 裁定 2026-11-14 09:29」第 3 条（「先只出开工准备…正式实施等 EAAGP-001～003 验收之后再开」），MKT Grant/Subscription 与 DELIV 后端由开工准备转为正式实施。:530 括注「接口与依赖清单等」是 Manager 举例，见 QA-10 勘误 N2。

### 2. 未逐项勾选与遗留项

- li 原话未逐项勾选验收包（`acceptance-pack-001-003-2026-11-14.md`）的各条；写入本节时该文件 78 条 `- [ ]` 要点均未勾选，Manager 不代为勾选。验收包文末另有验收结论记录（验收包 L182–L189）。
- 以下已知未关闭项如实记为遗留，不因本条视为已定：
  - **OQ-52 Q1–Q2（B6，候选判定与离线阈值）**：已由 li 09:29 裁定②关闭（:521），实现见 TC-P1-CLOSE-RUN-02（已转 QA-11，未提交）。但验收包 :44（OQ-52 方案页 §6 第 1–3 题）勾选框仍空；:45（30s 证据截止未回传是否也写 `TERMINATED_UNCERTAIN`）、:152（离线收口原因码）、:154（Session 状态机「Lease 过期」边）li 未单独表态。其中 :45 现按 Manager 裁定 B4 实现，:152 现按 Manager 裁定 B1 维持 `LEASE_EXPIRED`（是否改离线类为待办，见 :553 起一节），均不是 li 裁定。
  - **CANCELLED 范围**：:415-420 已入账「Q1–Q3 与 CANCELLED 范围不变」，并写明「li 在 001–003 验收时一并确认」（:284）。验收包 :43 未勾选，li 09:53 原话没有单独提到；Manager 暂按 :415-420 执行，仍记为待 li 明示的遗留项。
  - **U+FFFD 与混合换行**：`.tasks/review/EAAGP-003/arc-draft-003-h12-diff-2026-11-13.md:286` 仍含 U+FFFD（写入本节前只读核对；该文件已随 `ec085ac` 入库）。QA 报告 `.tasks/review/EAAGP-003/qa-review-report.md:73`、`:170` 要求提交前处理或经 li 接受；验收包 :55、:177 仍待 li 定。仍开放。
  - 其余：验收包 :9-16「验收前提」、H-SEC 签批栏空白参数（:86 起）、C-04 第 13～15 条（:148 起）、跨包 DRAFT 差分纳入基线等条目，li 均未逐项表态，一并保留为遗留。

### 3. MKT / DELIV 状态

- `project-plan-2026-11-13.md` 第 30、32 行的 T4-MKT、T4-DELIV 改按「正式实施（READY → 实施中）」理解，见 project-plan §14；原行不改。
- 实施前提与卡片拆分由 Manager 另出（建议卡号 TC-P1-IMPL-MKT-01、TC-P1-IMPL-DELIV-01，写入本节时已全文检索 `.tasks/`、`docs/`、`governance/`，未见重号）。本节不代替任务卡，也不授权提交。

## li 2026-11-14 10:03「先只做 SEC 审批接口」与 001～003 实施范围梳理（Manager 记录，追加，不改写原行）

### 1. li 原话与效果

- **li 原话（10:03）**：「MKT 和 DELIV 等 SEC 审批接口交付后再开工，先只做 SEC 审批接口」
- **效果（Manager 执行安排）**：
  - MKT Grant/Subscription 与 DELIV 的实施卡（:580 起一节建议的 TC-P1-IMPL-MKT-01、TC-P1-IMPL-DELIV-01 等）暂缓，等 SEC 审批接口交付后再开工。上文 :580 起一节「由开工准备转为正式实施」的口径，就开工时点而言以本条为准，原行不改。
  - **TC-P1-IMPL-SEC-01**（对应 EAAGP-003 实施切片 S4，`.tasks/review/EAAGP-003/implementation-slices.md:96-106`）：审批创建 API、kind 注册、payloadHash/SoD 决策端点、撤回。已于 10:03 派给 SEC，SEC 先交实施方案，Manager 确认后才写代码。

### 2. 001～003 实施范围梳理结论摘要（Manager 只读梳理，2026-11-14 10:02，HEAD `e1a4dec`）

- **002 实施尚未安排**：
  - 仓库没有 002 实施任务单；切片 S0～S5 均为 `proposed`（`.tasks/review/EAAGP-002/implementation-slices.md:3`）。
  - 唯一建议主责 Full-stack Developer B（同文件 :4）未登记。
  - `docs/开发计划-v3.2.md:30` 中 RBR 为 P2，范围只写「ReleaseManifest 生成、Grant 引用」。
- **R-1/R-2 仍在 HEAD**：
  - R-1：`governance/src/asset-production.ts:247` 可签发状态集合不含 `ONLINE_EVALUATING`。
  - R-2：`:281` 评估绑定仍按 `release_id` 取最近一次 `evaluation_runs`，未用 `evaluationBindingDigest`。
  - 依据：`.tasks/review/EAAGP-002/tc-d3-arc-02-v21-diff-2026-11-13.md:14-15`、`:93`。
- **003 S4（统一审批）是全局卡点**：T4-SEC 任务单清单（`.tasks/approved/T4-SEC/task-order.md:26-33`）全部未勾选。002 S2、MKT Grant/Subscription、Listing 换真接口都依赖它。
- **001**：
  - 六个 Studio 已由 EAAGP-101 实施，QA 复验为有条件 PASS（`.tasks/approved/EAAGP-101-STUDIO-IMPL/qa-review-report-ast02-2026-11-13.md:17`），Human Demo 验收未做。
  - 差分切片 S1～S8 无实施任务单。
- **建议卡号（Manager 建议，尚待 li 定；除 TC-P1-IMPL-SEC-01 外均未派发）**。写入前全文检索 `.tasks/`、`docs/`、`governance/`、`console/`，以下卡号均未被占用：
  - TC-P1-IMPL-RBR-00：R-1/R-2 实现修正。
  - TC-P1-IMPL-RBR-01～06：002 S0～S5。其中 05/06（S4/S5）建议列二期候选。
  - TC-P1-IMPL-AST-01～03：001 S1、S2，以及资产交付元数据（DRAFT-ARC-03）。
  - TC-P1-IMPL-SEC-01～03：003 S4（已派）、S1 剩余部分、S2。

### 3. 待 li 定的问题

1. 002 是否进一期，优先级如何。v3.2 现为 P2，且范围窄于 S0～S5。
2. 002 主责（Developer B）由谁担任、何时登记。
3. 002 七项待决（`.tasks/review/EAAGP-002/gap-analysis.md:135-141`；验收包 `acceptance-pack-001-003-2026-11-14.md` 「EAAGP-002 岗位与发布中心」节）：
   - 紧急回滚能否简化审批。
   - 职责分离与双人审批。
   - 灰度阈值、样本、观察窗：未定前设计为 null 且失败关闭，S4 不能启动。
   - 回滚后旧 PENDING 是否保持失败关闭。
   - 证据保留期限与 E3 准入。
   - additive Migration 与旧 API 弃用窗口。
   - 签名密钥轮换责任方。
4. TC-D3-ARC-02 差分（`.tasks/review/EAAGP-002/tc-d3-arc-02-v21-diff-2026-11-13.md`，未跟踪）是否以 DRAFT 身份纳入 002 验收基线（验收包 :53）。

## QA-12 处理与 RUN-02 提交记录（Manager，2026-11-14 10:10，追加，不改写原行）

- **QA-12 结论**：报告 `.tasks/review/EAAGP-004-v2/qa/mgr09-10-appends-2026-11-14.md`（sha256 `2d529d97c60c8a9551f417acf09644385134355aa09e458bacbf5d2b7aa834aa`，16326 B）判定 mgr09、mgr10 两次追加为**有条件 PASS**。QA-10 的 C1 已解除，N1–N4 已处理。QA-12 的条件 C1 和非阻断项 N1–N4 由本节及 project-plan §16 处理。
- **C1（li 已确认两项实现细节）**：
  - li 2026-11-14 10:00 原话：「提交 RUN-02 这 3 个文件并 push，两个实现细节按现状确认」。
  - 据此，:575 ①「`last_seen` 为 NULL 的节点一期不收口」由 li 按现状确认，不再列为待办。
  - :577 ③「阈值默认 300 秒，只能由环境变量 `RUN_OFFLINE_NODE_THRESHOLD_SECONDS` 配置，HTTP 端点不开放」也由 li 按现状确认。
  - :576 ②「原因码一期维持 `LEASE_EXPIRED`」仍是 Manager 按既有裁定确定，不是 li 原话；是否改为离线类原因码仍列为待办。
  - :578 ④「`governance/.pgdata-test-*` 遗留目录暂不删除，清理另行安排」仍为待办。
- **N1（状态已过时）**：
  - :568「已转 QA-11，未提交」、:592「（已转 QA-11，未提交）」，以及 project-plan :159「未提交」都已过时。
  - TC-P1-CLOSE-RUN-02 已于 2026-11-14 10:01 提交并推送：提交号 `e1a4dec3d85d5041d9b4a4b0f13b83ef9f5e054b`（父提交 `52463e1`），3 个文件，+177/−79。3 个文件为 `governance/src/task-run-offline-sweep.ts`、`governance/test/run-offline-lease-sweep.test.mjs`、`governance/README.md`。
  - 授权来源：li 10:00 上述原话（D-16）；由 Manager 的提交执行器提交。写入本节时 HEAD 与 `origin/feat/eaagp001-ontology-skill` 均为 `e1a4dec`。
- **N2（22:08 链路与待核项）**：li 2026-11-14 09:47 裁定「试点准入收窄为申请—签发—登记跑通，轮换和吊销随二期验证」对下面两行的作用不同：
  - :398（22:08 裁定，「申请—签发—登记—轮换—吊销」链路跑通前不把人工配 PEM、配 `MTLS_CA_FILE` 当作试点准入）：**收窄**。一期准入链路收窄为「申请—签发—登记」，轮换和吊销随二期验证；「不把人工配 PEM、配 `MTLS_CA_FILE` 当作试点准入」这一要求仍然有效。原行不改。
  - :514（09:29 裁定节「待核：…试点准入链路是否同步收窄…待 li 确认」）：**关闭**。09:47 裁定已经回答了这个问题。原行不改。
- **N3、N4**：只涉及 project-plan，见 project-plan §16。

## QA-13 处理、li 10:17 TC-P1-IMPL-SEC-01 方案裁定、li 10:19 / 10:20 原话（Manager，2026-11-14 10:24，追加，不改写原行）

### A. QA-13 结论与处理

- **QA-13 结论**：报告 `.tasks/review/EAAGP-004-v2/qa/mgr11-13-appends-2026-11-14.md`（sha256 `4ef2c8392c76084e8d866e0129d7c685c1c499981a38182df626c9b1cee1a1e3`，14860 B，未跟踪）判定 mgr11–mgr13 三次追加为**有条件 PASS**。条件 C1 和非阻断项 N1–N5 由本节及 project-plan §17 处理。
- **C1（「两个实现细节」的指代）**：
  - 补注 :650–651（及 project-plan :195）：li 10:00 原话「两个实现细节按现状确认」没有逐项点名。
  - Manager 理解（非 li 原话）：这两项指 QA-11 报告 `.tasks/review/EAAGP-004-v2/qa/run02-offline-node-reverify-2026-11-14.md:13-14` 的条件 C1、C2。C1 对应 :577 ③（阈值可由环境变量 `RUN_OFFLINE_NODE_THRESHOLD_SECONDS` 配置），C2 对应 :575 ①（`last_seen` 为 NULL 不收口）。
  - Manager 所述：当时发给 li 的确认卡片写明了这两项。卡片不在仓库内，写入本节时无法在仓库核对。
  - :650–651 原写「由 li 按现状确认」，应读作「由 li 按现状确认（对应关系为 Manager 理解）」。原行不改。
- **N1（标题多一个空格）**：:580 标题里的「001-003 同意实施」比原话多一个空格。li 原话是「001-003同意实施」，正文 :584 的引用是逐字的。project-plan :166 同此。原行不改。
- **N2（MKT / DELIV 卡状态）**：:600、:608 及 project-plan :172 提到的 TC-P1-IMPL-MKT-01、TC-P1-IMPL-DELIV-01 补标：**Manager 建议卡号，尚待 li 定开工时点，未派发**。按 li 10:03 原话「MKT 和 DELIV 等 SEC 审批接口交付后再开工，先只做 SEC 审批接口」，等 SEC 审批接口交付。
- **N3（卡号引用）**：此后本日志引用新卡一律写全名，如 TC-P1-IMPL-SEC-01，以便与已有的 TC-SEC-01～08、TC-P1-CLOSE-AST-01 等区分。project-plan :185「除 SEC-01 外」应读作「除 TC-P1-IMPL-SEC-01 外」。
- **N4（引用的文件不在 HEAD）**：已于写入前核实（`git cat-file -e HEAD:<path>` 失败，`git ls-files` 为空，工作区存在）。以下两个文件只在工作区，未跟踪，不在 HEAD `e1a4dec`：
  - :621 引用的 `.tasks/approved/T4-SEC/task-order.md`。
  - :594 引用的 `.tasks/review/EAAGP-003/qa-review-report.md`。
  - :611 写的「HEAD `e1a4dec`」只适用于已跟踪的文件。:620 引用的 `tc-d3-arc-02-v21-diff` 已在 :643 注明未跟踪。
- **N5（测试数）**：:572（及 project-plan :159）的「398/398」是 RUN 自报。QA-11 在隔离树中实测为 388/388，多出的 10 条来自未跟踪的 `governance/test/market-listing.test.mjs`。依据：QA-11 报告 :10、:129。应以 388/388 为准。原行不改。

### B. li 2026-11-14 10:17 对 TC-P1-IMPL-SEC-01 实施方案的裁定

- **方案文件**：共享 box 上的 `/workspace/impl-sec01/plan-TC-P1-IMPL-SEC-01.md`，sha256 `74a3c1b455bad056475c94baa5283391b5686e22421f7191ca2e5e0ce1fdddf2`（写入前在 box 上复算一致），51098 B。不在仓库内。
- **li 原话（逐字）**：
  - Q-01：「平台 admin 也可以批，职责分离照常校验」
  - Q-01b：「审批人必须属于被审批对象所在的租户」
  - Q-02：「上架审核这次一起注册，待决问题关闭后再收紧」
  - Q-10：「一期裁剪同意，回执、桥接双写、独立审计表、批量都推迟」
  - Q-11：「还没有生产库」
- **Q-12（li 跳过，按 Manager 默认值执行）**：审批 24 小时过期，nonce 5 分钟。两者都做成可配置常量，li 可以改。这是 Manager 定的默认值，不是 li 裁定。
- **Manager 定（非 li 原话）**：
  - Q-02a：代码平铺为 `governance/src/sec-approvals.ts`。
  - Q-02b：新增独立的 `governance/db/migration-v32-sec-approvals.sql`，由 SEC 在 `governance/db/migrations.mjs` 追加 1 行登记。
  - Q-04：HTTP 创建接口 `POST /api/v1/approvals` 只放行 `sec` 服务身份，主路径是进程内调用。
  - Q-07：错误码按 `POLICY_WRITE_*` 风格命名。
  - Q-13：不为旧接口代发 nonce。
- **SEC 只读统计（开发库）**：`approvals`、`approval_decisions`、`approval` 三张表都是 0 行。这一条是 SEC 自报，Manager 未复核。
- **未定项**：Q-03、Q-05、Q-06、Q-08、Q-09 已交架构师评审，尚未定。这几项定下来、Manager 确认后，TC-P1-IMPL-SEC-01 才写代码。写入本节时，`governance/src/sec-approvals.ts` 与 `governance/db/migration-v32-sec-approvals.sql` 在工作区都不存在。

### C. li 2026-11-14 10:20：002 只开 R-1/R-2 修正小卡

- **li 原话（逐字）**：「002 先只开 R-1/R-2 修正小卡交给 AST，其余等 SEC 审批接口交付后再排」。
- **派发（Manager 执行）**：TC-P1-IMPL-RBR-00 已于 10:20 派给 AST，范围为 `governance/src/asset-production.ts:247`（R-1，`PUBLISHABLE_RELEASE_STATUSES`）和 `:281`（R-2，`loadBoundEvaluation` 按 `release_id` 取最新评测）。写入本节时，HEAD 上这两行仍是原样。
- TC-P1-IMPL-RBR-01～06 暂缓，等 SEC 审批接口交付后再排。:625–:629「均未派发」的口径中，TC-P1-IMPL-RBR-00 自此改为已派发。原行不改。

### D. li 2026-11-14 10:19：协作方式

- **li 原话（逐字）**：「选择不合理的地方可以跟我讨论」。
- 记作协作方式：方案或裁定中有不合理之处时，各方可以直接与 li 讨论。本条不改变任何已有裁定。

## QA-14 处理、li 10:25 裁定、TC-P1-IMPL-ARC-01 评审采纳与 10:25 后派发（Manager，2026-11-14 10:35，追加，不改写原行）

### A. QA-14 结论与处理

- **QA-14 结论**：报告 `.tasks/review/EAAGP-004-v2/qa/mgr14-appends-2026-11-14.md`（sha256 `e85101e644f7333354aa6562c32fac3ad81f43a945f02412e36258754df16247`，13630 B，未跟踪）判定 mgr14 追加为**有条件 PASS**。条件 C1 和非阻断项 N1–N3 由本节及 project-plan §18 处理。
- **C1（Q-01 / Q-01b 的未答部分与两句关系）**：
  - **li 已答（10:17 卡片选项）**：
    - Q-01 卡片有两个选项：「新建三个专门的审批角色，平台 admin 默认不能批」和「平台 admin 也可以批，职责分离照常校验」。li 选了后者。
    - Q-01b 卡片有两个选项：「审批人必须属于被审批对象所在的租户」和「更严：审批人只能属于一个租户」。li 选了前者，所以**不要求审批人只属一个租户**。
    - :686–687 照录的原话就是 li 选中的选项文字。
  - **Manager 定**：角色名沿用 SEC 方案的建议（方案 :467），即 `mkt-grant-approver`、`mkt-automation-approver`、`mkt-listing-reviewer`。这三个角色加上平台 `admin` 都能审批对应 kind。
  - **Manager 理解（非 li 原话；SEC 已按此确认）**：两句并存。平台 `admin` 审批时，同样须属于审批对象所在租户，并通过职责分离校验。
- **N1（Q-06 的决定方）**：SEC 方案 :475 写 Q-06 的决定方为「架构师 / li」。现已由 li 在 10:25 裁定，见下文 B。:699 未定项清单中的 Q-06 自此关闭。原行不改。
- **N2（上架审核注册与 MKT 暂缓的关系）**：li 10:17 Q-02「上架审核这次一起注册」与 10:03「MKT 和 DELIV 等 SEC 审批接口交付后再开工」不矛盾。理由如下：
  - `market-listing-review` 的 kind 注册本来就在 T4-SEC 清单里（`.tasks/approved/T4-SEC/task-order.md:26`，未跟踪），属于 SEC 审批接口的一部分。
  - MKT 侧的实施仍暂缓（:608、:674）。
- **N3**：project-plan :218「只记入决策日志」措辞不准，project-plan 该行本身也照录了 li 10:19 原话。应读作「li 原话在决策日志与 project-plan 均有照录；协作方式只在决策日志展开」。原行不改。

### B. li 2026-11-14 10:25 原话（逐字）

- Q-06：「校验值不一致选 B：存储被篡改才作废，提交方传的值不符只返回 409、审批状态不变」
- Q-08 第 7、8 条：「payload 格式选 B：以 contract-rework 和两份 MKT 契约为准，旧 schema 定义补注已被取代」
- 第 7 条是 `.tasks/review/EAAGP-003/data-contracts.schema.json` 三个 payload 定义与 contract-rework 冲突；第 8 条是状态枚举不一致。两条都出自架构师评审，见下文 C。

### C. 架构师评审 TC-P1-IMPL-ARC-01（Manager 采纳）

- **评审文件**：共享 box 上的 `/workspace/impl-sec01/arc-review-sec01.md`，sha256 `73e72f786d232bb2047d227519748964d1bc6a58b44d1d2b36b5bab09c5811d8`，32794 B，写入前在 box 上复算一致，不在仓库内。评审对象是 SEC 方案（`74a3c1b4…ddf2`）。
- 以下各条为**架构师结论，Manager 采纳**；标「Manager 定」的除外。
- **Q-03（kind 注册）**：
  - 一期用代码静态注册表，DB 侧用 CHECK 兜底。
  - **偏差登记**：这偏离了 `.tasks/review/EAAGP-004-v2/architect/contract-rework/approval-migration-order.md:48-55` 中 M1「建 `sec_action_registry` 与 `sec_approval_kind`」的建表要求。静态注册表只满足 allowlist 校验语义，二期再建表。
  - 一致性单测写死期望枚举，不在运行时读取 `.tasks`。
  - `approval_type` 的 CHECK 可以上线。架构师的前提是「M0 只读统计之后再定」，依据有两条：SEC 自报开发库 `approvals`、`approval_decisions`、`approval` 三表 0 行（SEC 自报，Manager 未复核）；li 10:17 原话「还没有生产库」。
- **Q-05（决策判定顺序）**：
  - 加 HUMAN_ONLY，放在第 1 位。
  - 读行之前，先检查调用方是否持有任一审批角色（粗粒度权限）。
  - 重复 nonce 要在 CAS 之前识别。
- **Q-09（过期处理）**：
  - GET 不写库，只做只读投影。
  - 写路径惰性过期。
  - sweeper 做成 POST 端点，由部署方每 60 秒调用一次。
  - **Manager 定**：sweeper 端点允许 `admin`、`automation-operator` 调用，口径与 RUN、AUTO 的 sweep 一致。
  - 不用进程内 `setInterval`，也不用 DSH 定时触发器。这与 :90（禁用 DSH 定时）和 :464（B3，sweep 用 POST 端点、不用 `setInterval`）的口径一致。
- **Q-02a（路径映射）**：代码平铺为 `governance/src/sec-approvals.ts`。它对应 W06C 的 `src/modules/security/approval/**`，以及契约里的 `routes/sec-approvals.ts` 和 schema 文档里的 `src/sec/` 提法。
- **Q-08 第 1–6、9、10 条**：
  - ① subjectRef 只收 `agr.` 前缀，示例 `agr_001` 按勘误处理。
  - ② subscribe 用 `eaagp.subscription-proposal/v1.1`。
  - ③ grant proposal 必须含 `evaluationRunId/evaluationDigest` 两个键，值可以为 null。
  - ④ 创建 Action 用 `sec.approval.request`（以注册表为准）。
  - ⑤ 新增带 NFC 规范化的 payload 哈希函数，不改 `canonicalJson`。
  - ⑥ 决策通过后进入 `ACTIVATION_PENDING`，决策事务内不把业务对象置 ACTIVE。
  - ⑨ bulk 的决策 Action 与注册表不一致，按架构师口径处理；bulk 一期已随 Q-10 推迟。
  - ⑩ `allowedCapabilities` 中的 `skills/tools/contexts` 用对象数组，修正 SEC 方案 :213 的笔误。
  - 第 7、8 条由 li 10:25 裁定，见上文 B。
- **方案待决项现状**：Q-03、Q-05、Q-08、Q-09 已由本节采纳；Q-06 已由 li 10:25 裁定。:699 所列未定项均已定，满足「Manager 确认后才写代码」的前提。

### D. 10:25 之后的派发（Manager 发出）

- **TC-P1-IMPL-SEC-01**：SEC 开始第二步编码。备份后缀 `.bak-20261114-impl-sec01`；不提交；不在开发库跑 migration。
- **TC-P1-IMPL-ARC-02**：派给架构师，内容是契约勘误追加。备份后缀 `.bak-20261114-arc02`。
- **TC-P1-IMPL-ARC-03**：派给架构师，定 002 R-2 的口径。

### E. TC-P1-IMPL-RBR-00 现状（AST 自报，QA 未复验）

- **R-1 已改**：
  - `governance/src/asset-production.ts:247` 加了 `ONLINE_EVALUATING`。写入本节前实测该行为 `new Set(['APPROVED', 'CANARY', 'ONLINE_EVALUATING', 'ROLLOUT', 'ACTIVE'])`，文件 sha256 `55bcbffcef2a8b1b14e8f0151f4f39a33eaf32cda32ecdf555cdb69594ca8c97`，44673 B。
  - `governance/test/skill-manifest.test.mjs` 末尾追加了 1 个测试，文件 sha256 `2818cf735569904a35c178d541e2b233778a31d576934179612dba121dfa21fe`，34053 B。
  - 以上两个文件都是工作区未提交修改。
- **测试（AST 自报）**：变异测试、`tsc`、全量测试都通过。全量 399 条，去掉 MKT 未跟踪的 `market-listing.test.mjs` 10 条后是 389 条。
- **R-2 暂停**：设计没有写清 `loadBoundEvaluation`（:281）的绑定口径。AST 给出 A/B/C 三种口径，已交 TC-P1-IMPL-ARC-03。

## QA-15 处理、TC-P1-IMPL-ARC-03（R-2）口径、TC-P1-IMPL-ARC-02/02b 契约勘误登记（Manager，2026-11-14 10:46，追加，不改写原行）

### A. QA-15 结论与处理

- **QA-15 结论**：报告 `.tasks/review/EAAGP-004-v2/qa/mgr15-appends-2026-11-14.md`（sha256 `006a294582785d1a29764f8030a8f8ccfc1faec43631fff998b1a0094dc63f50`，20145 B，未跟踪）判定 mgr15 追加为**有条件 PASS**。条件 C1、C2，非阻断项 N1–N7，以及已知缺口（Q-03 CHECK），由本节及 project-plan §19 处理。
- **行号说明**：架构师评审 `/workspace/impl-sec01/arc-review-sec01.md`（`73e72f78…11d8`）写入前在 box 上复算一致。本节按该文件实测行号引用。实测行号与 QA-15、任务转述中的几处行号不同，以下对应各条另行注明。
- **C1（sweeper 调用角色）**：
  - :753 写的「**Manager 定**：sweeper 端点允许 `admin`、`automation-operator` 调用」，应读作「**Manager 按架构师建议值暂定，待 li 确认**」。
  - 架构师评审把这一项列为「待 li 定」，建议随 Q-01 一起定，建议值为 `admin/automation-operator`，见评审实测 :190、:232、:238。任务转述中的「:206」，实测是 Q-02a 理由第 2 条，与此项无关。
  - Manager 已于 10:43 把这一项发给 li 确认。
  - :766「:699 所列未定项均已定」**不含**这一项。project-plan :234 同此。原行不改。
- **C2（卡片选项文字与「不要求单租户」）**：
  - :719–720 及 project-plan :223 的卡片选项文字是 **Manager 转述**，卡片不在仓库内，无法核对。
  - li 原话只有 :686–687 两句：Q-01「平台 admin 也可以批，职责分离照常校验」，Q-01b「审批人必须属于被审批对象所在的租户」。
  - 「不要求审批人只属一个租户」是 **Manager 理解**，不是 li 原话。依据是 li 没有选「更严：审批人只能属于一个租户」这一项。:721「照录的原话就是 li 选中的选项文字」同样是 Manager 所述。原行不改。
- **N1（一致性单测）**：:743「一致性单测写死期望枚举，不在运行时读取 `.tasks`」应标为 **Manager 定**。它虽然列在 :739「架构师结论」下，但偏离了评审 :32–35 的建议：
  - 评审的建议：一致性单测在测试期读取 `.tasks`，覆盖两个源，即 (a) `.tasks/review/EAAGP-003/data-contracts.schema.json` 的 kind enum，(b) `.tasks/review/EAAGP-003/action-registry.json` 中各决策 Action 为 `status=active`。评审 :35 写明是否允许测试读取 `.tasks` 由 Manager 定。
  - 偏离理由（Manager 定）：代码与测试在运行时都不依赖 `.tasks` 目录。期望枚举按上述两源当前内容写死在单测里；两源变化时，由改动方同步更新单测。
- **N2 与已知缺口（Q-03 的 CHECK）**：
  - :744「`approval_type` 的 CHECK 可以上线」是 **Manager 定**（Manager 判断前提已满足），不是评审结论。:744 引号内「M0 只读统计之后再定」也不是逐字引用。
  - 评审原文（转述，非引用）：:25 说 CHECK 值必须等 M0 预检之后再定；:36 说 CHECK 不能只写 5 个 kind，schema enum 里还有 `action/release/break-glass` 等历史值，要在 M0 只读统计之后确定，并先用 NOT VALID。
  - Manager 判断前提已满足的依据有两条：SEC 自报开发库三表 0 行；li 10:17 原话「还没有生产库」。
  - **补记架构师给 Q-03 附的两个条件（Manager 采纳）**：
    - ① CHECK 要包含 `action`、`release`、`break-glass` 三个历史值，共 8 个值。
    - ② 先以 `NOT VALID` 建约束，再执行 `VALIDATE`。
  - Manager 已于 10:33 通知 SEC 照做。
- **N3（Q-02a 两个文件）**：:755 只写了一个文件。按评审 Q-02a 结论（实测 :196–198、:233；QA-15 与任务转述引作 :213–216，实测这几行是出处清单），代码平铺为两个文件：`governance/src/sec-approvals.ts` 和 `governance/src/sec-approval-kinds.ts`。边界测试白名单精确到这两个文件，再加 migration 文件，不放宽成 `sec-*`。**Manager 采纳。**
- **N4**：:754「不用进程内 `setInterval`，也不用 DSH 定时触发器……」补标为 **Manager 澄清**。评审要求澄清「DSH 原生能力」的提法（出处 project-plan :11），以及 :90（MKT 行）是否适用于 SEC。本条澄清：SEC 的 sweep 同样不用 DSH 定时触发器。
- **N5（三项评审补充，Manager 采纳）**：
  - **Q-06 的两条实现约束**（评审实测 :96–98；QA-15 引作 :103–105，实测 :103 是出处、:105 是「待 li 定」）：
    - ①「业务对象回 DRAFT」由 MKT 消费 outbox 事件完成，SEC 不写 MKT 表。
    - ② 创建时的结构校验拒绝超出 JS 安全整数范围的整数和浮点数，避免 JSONB 往返改变精度后，复算被误判为篡改。架构师标注这一条是推断。
  - **Q-08 ⑤ 存储规范化**（评审 :121）：创建时就把 payload 规范化成 NFC 后再存库，让「存的」和「哈希的」是同一份。`approvalPayloadHash` 由 SEC 导出，MKT 直接 import。
  - **M1 回滚开关**（评审 :31）：M1 的回滚开关 `sec.actionRegistry.enforce` 和契约的 `sec.approval.allowProposed` 一期都不提供运行时开关。交付报告写明「一期不提供，生产本来也禁止放开 PROPOSED」。
- **N6**：:723 与 project-plan :225 的「SEC 已按此确认」应标为 **SEC 自报**。原行不改。
- **N7（备份后缀复用）**：`.bak-20261114-arc02` 被两张卡复用，写入前实测如下。
  - 凌晨一张卡生成 6 个：`EAAGP-001/task-order.md`、`EAAGP-001/tc-d3-arc-01-v21-diff-2026-11-13.md`、`EAAGP-003/arc-draft-003-h12-diff-2026-11-13.md`、`acceptance-pack-001-003-2026-11-14.md`、`architect/immediate-termination.md`、`decisions/adopted-decisions.md`。
  - TC-P1-IMPL-ARC-02（10:30）生成 6 个：`architect/usage-grant-contract.md`，以及 `contract-rework/` 下的 `adr-bulk-revoke-draft.md`、`approval-migration-order.md`、`approvals-schema-migration.md`、`sec-approval-api-contract.md`、`sec-read-models.md`。
  - 两组文件名不重叠，没有覆盖。后 6 个备份的内容哈希与各自 HEAD blob 一致。
  - **Manager 定**：今后备份后缀须带卡号和时间，例如 `.bak-20261114-1030-impl-arc02`。

### B. TC-P1-IMPL-ARC-03（002 R-2）架构口径：A+

- **产出**：共享 box 上的 `/workspace/impl-rbr00/arc-r2-ruling.md`，sha256 `09d7aa76839917e59f08644dbc5dcd93c8a6b3a01fd7cc5a78f06821cb2ac7dc`，17502 B，写入前在 box 上复算一致，不在仓库内。
- **架构师结论（Manager 采纳）**：
  - `loadBoundEvaluation` 的绑定判定只认 `package_release.evaluation_run_id`。为空时返回 `409 EVALUATION_NOT_BOUND`，不再按 `release_id` 取「最近一次」。
  - 被固定的那次评估要另做校验：`status='passed'`，`content_digest`、`artifact_id` 与本 release 一致，`release_id` 为空或等于本 release。
  - 审批后补跑的评估（带 `releaseId`）只作记录，不替换被固定的那次。
  - AC-3 的产品契约不变（裁定文件 §4），不需要 li 定；实现语义和 QA 证据描述需要复验。
- **过渡期缺口（Manager 采纳，已于 10:40 告知 li）**：现有实现下，审批后补跑出一条 failed 的评估，会让签发返回 `EVALUATION_STALE`。A+ 下不再如此，审批后补跑失败不再挡签发。这一缺口要等 `applicability=STALE` 落地后补上。
- **证据描述的语义收窄（登记，原文不改）**：
  - QA 旧报告 `.tasks/approved/T4-ASSET/qa-review-report.md:103`（未跟踪）写的是「`loadBoundEvaluation` 兼容审批链 `evaluation_run_id`」。该行不改，在此登记语义收窄：一期只认 `evaluation_run_id`。
  - 完成报告 `.tasks/approved/T4-ASSET/completion-report.md:14`（未跟踪）由 AST 追加勘误。写入前实测该文件 :78 已有「## 9. 勘误追加（2026-11-14，AST模块，TC-P1-IMPL-RBR-00 R-2，依据架构口径 TC-P1-IMPL-ARC-03 A+）」，QA 观测到时间为 10:41。
- **TC-P1-IMPL-RBR-03**：
  - 负责 `evaluationBindingDigest` 和 `applicability` 的迁移，归 002 S2，等 TC-P1-IMPL-SEC-01 交付后再开。
  - **Manager 定**：由 AST 单独写，跨 W01B（RBR 独立 additive SQL）和 W03A（`asset-production.ts`）。架构师把 `asset-production.ts` 的写入主责交由 Manager 指定（裁定 §7）。
- **只读统计（AST 将做）**：开发库中可签发但 `evaluation_run_id` 为空的 release 有多少条（裁定 §6 第 6 条）。结果写进交付报告。
- **RBR-00 哈希已过时**：:777–778 记的 RBR-00 文件哈希已过时，AST 正在按 A+ 做 R-2。写入本节前实测：`asset-production.ts` 为 `ed5eedd1…f694`（44827 B），`skill-manifest.test.mjs` 为 `8d9eb376…980d`（35930 B），仍在变动中，以 RBR 复验卡为准。

### C. TC-P1-IMPL-ARC-02 / 02b 契约勘误（架构师自报，未提交，QA 未复验）

写入前在仓库实测，以下哈希全部一致。「前」为 HEAD blob，且等于对应备份；「后」为工作区当前文件；`git diff --numstat` 均为纯新增。

| 文件 | 前（HEAD） | 后（工作区） | 新增行 |
|---|---|---|---|
| `architect/contract-rework/sec-approval-api-contract.md` | `A920A0F0…420C` / 31510 | E-1～E-8 后 `0D711824…1A3C` / 38119（L625–691，中间态见 `.bak-20261114-arc02b`）；E-9～E-11 后 `FB45738D50286FF2F97DDDC80974F4F7B6B5DC339B869AD0B4701BBEB783467B` / 44823（L692–747） | +123 |
| `architect/usage-grant-contract.md` | `417D5793…DEDE63` / 19368 | `0BFAF8FC403904C7E07B4C7E061149B3CE0F63DCE658EFDF25BC9A73B2AE4E51` / 20879 | +19 |
| `architect/contract-rework/adr-bulk-revoke-draft.md` | `CE89DA53…6132` / 18806 | `02E1D9C34666B85CFF252BC014BAE9FE846C50B5D1353B2161CB44C96727873F` / 19621 | +9 |
| `architect/contract-rework/sec-read-models.md` | `B1D4C294…7FFB` / 28623 | `6EC094BB7BC83FEDFE8FCAFBEE3AFD81F86D22586231A20FAA82FF2B05BDE512` / 29452 | +9 |
| `architect/contract-rework/approval-migration-order.md` | `07AFED1C…8FB7` / 14310 | `D229C08F46760E32D443EC1825BDE1F74BC31E110E801732E50B9128E744617E` / 16775 | +23 |
| `architect/contract-rework/approvals-schema-migration.md` | `D73B8B31…7019` / 18785 | `71220214A4A26B33457EF89AB5FB50839D58668B927873C51ADFC2F16B60E8BC` / 19931 | +11 |
| `.tasks/review/EAAGP-003/data-contracts-schema-errata-2026-11-14.md`（新建，未跟踪） | — | `F5FCE69C32B7F1BC0FEEE2D1A5DC32EFB509648FA17C7EACF693CB6C516C2403` / 4237 | 新文件 |

- **路径更正**：`usage-grant-contract.md` 实际位于 `.tasks/review/EAAGP-004-v2/architect/`，不在 `contract-rework/` 下。`contract-rework/` 下实际是另外 5 个文件。
- **只是架构师实施建议、由 SEC 定的三处**：
  - 401 与 `AUTH_DISABLED` 时跳过哪几步。
  - sweep 每批 200 条。
  - 端点路径示例。
- **挂起项**：`architect/automation-subscription-contract.md:279`（「审批通过 → 订阅 ACTIVE」，与 ACTIVATION_PENDING 口径不一致）挂起，等他人对该文件的改动提交后再处理。该文件工作区已有他人未提交的 +2 行。
- **schema 本体**：`.tasks/review/EAAGP-003/data-contracts.schema.json` 已随 `dda3c6d` 提交，工作区无改动。本批只新增 errata 文件，不改 schema 本体（li 10:25「旧 schema 定义补注已被取代」）。
- **送 QA 时点**：契约这一批等 TC-P1-IMPL-SEC-01 交付后，与代码一起送 QA。

## mgr17：QA-16 处理、10:54–13:10 提交与裁定、项目暂停（Manager，TC-MGR-17，2026-11-14 13:1x，追加，不改写原行）

按时间顺序记录。每条注明出处；li 原话逐字照录；Manager 定、Manager 理解、自报分别标注。

### 1. QA-16 结论与非阻断项处置

- **QA-16 结论**：报告 `.tasks/review/EAAGP-004-v2/qa/mgr16-appends-2026-11-14.md`（sha256 `f47b9dc52b776efe7b81abb9626a8219b8f38478ec1265cb1dbcdab33c347707`，20053 B，未跟踪）判定 mgr16 追加为 **PASS**，附非阻断项 N1–N4（报告 :186–198）。处置如下，原行一律不改：
  - **N1（报告 :186–188）**：:766「满足『Manager 确认后才写代码』的前提」，就 Q-09 的 sweeper 调用角色而言，当时仍是 Manager 暂定；SEC 按暂定角色编码。该角色已由 li 11:47 确认转正（见下文第 4 条），本项随之关闭。
  - **N2（报告 :189–192）**：ARC-03 裁定 `/workspace/impl-rbr00/arc-r2-ruling.md`（`09d7aa76…c7dc`）中以下各项未登记，在此补登记：
    - :126 范围约束：不改 `runArtifactEvaluation`，不改 SQL，不改 `v1.ts`。
    - :132 两条变异测试：恢复「release_id 优先」、去掉 `release_id` 一致性校验，都应能把测试打红。
    - :124、:29 由 AST 自定：是否细分「取不到 run」的错误码；是否另返回只读的「最近一次 release 绑定评估」字段。
  - **N3（报告 :193）**：:859 记「sweep 每批 200 条由 SEC 定」。架构师评审 `/workspace/impl-sec01/arc-review-sec01.md:159` 的 Q-09 结论里写的是「每批不超过 200 行」。两处关系是：200 是评审给出的上限，具体批次大小属于 SEC 自定的实现细节，SEC 取 200。:749–752 采纳 Q-09 时漏记了这一上限，在此补记。
  - **N4（报告 :194–198）**：
    - :791 把「:206」说成「任务转述中的」，更正为：该行号出自 QA-15 报告本身（任务转述沿用了它）。
    - :844 表头措辞「『前』为 HEAD blob」更正为「『前』为 HEAD 版本内容的 SHA256（与对应备份的 SHA256 一致）」。表中数值不变。

### 2. li 10:54 授权，提交 `567aa21`

- li 原话（10:54）：「同意提交决策日志和项目计划这两个文件，并 push」。
- 提交 `567aa2177442652326a1d1dfdd993bc06950ec44`，父提交 `e1a4dec`。内容是本文件与 `.tasks/review/project-plan-2026-11-13.md` 的 mgr08–mgr16 追加，numstat 为 +361/0、+138/0。10:59:25 普通 push 成功；此前几次失败都是网络重置，不是被拒。由 Manager 的提交执行器提交。

### 3. TC-P1-IMPL-SEC-01 第 2 步与 ARC-04 裁定

- **SEC 第 2 步报告（SEC 自报）**：`/workspace/impl-sec01/report-TC-P1-IMPL-SEC-01-step2.md`，sha256 `9e6a766d7dcc54808dddf7011319a08100b83e5bff09bbb06ac415607e1cca4c`，15720 B，在共享 box 上，不在仓库内。
- **ARC-04 裁定（Manager 采纳）**：`/workspace/impl-sec01/arc-04-ruling.md`，sha256 `a110d64452ec070704739a46e0ae924378886588c245ce2455f7057144a8de04`，39792 B，不在仓库内。共 9 条，其中第 1 条为：
  - AUTH_DISABLED 下保持 SEC 现状，即不比较调用者的租户成员资格；数据不变量照常（`payload.tenantId` 必须等于 `tenantId`）。
  - 要求 SEC 补 AUTH_DISABLED=true 的测试（裁定 :56、:69–73）。
  - E-10 :729「租户照常」措辞过宽，由 E-12-1 勘误更正。
  - 生产防线问题列为「待 li 定」（裁定 §1.5，架构师建议方案 B），见下文第 4 条。

### 4. TC-P1-IMPL-RBR-00 提交

- **QA-RBR00 PASS**：报告 `.tasks/review/EAAGP-004-v2/qa/impl-rbr00-2026-11-14.md`（sha256 `2cacf308faaafed2334ab96eeecbf134aa2ed9f322d9f1588498be57ffa58db7`，17915 B，未跟踪）。
- li 原话（11:47）：「同意提交 RBR-00 这 3 个代码文件并 push」。
- 提交 `8a4d94bf2858e96e51a122981d8e2cffcdba2423`，父提交 `567aa21`。3 个文件：`governance/src/asset-production.ts`、`governance/test/skill-manifest.test.mjs`、`governance/test/skill-manifest-pg.test.mjs`，+53/−7。12:01:23 普通 push 成功；此前多次失败都是网络重置。
- **转入 TC-P1-IMPL-RBR-03（Manager 定，暂停恢复后再做）**：QA-RBR00 的 N1、N6，以及 pin 选择。
- AST 的 `.tasks/approved/T4-ASSET/completion-report.md`（含 §9 勘误，sha256 `fc2298195621e9e994cb1530b013ef4f21cdc8186326e2d4a0e6d0c0cb165533`）未跟踪，按约定不提交。

### 5. li 11:47 三项裁定（13:09 改判一项）

- **① sweep 调用角色**：`admin`、`automation-operator` 由 Manager 暂定转为**正式**（li 11:47 确认；Manager 转述，非逐字）。:753、:790–793 与 project-plan :234、:247 的「暂定 / 待 li 确认」随之关闭。原行不改。
- **② 撤回权限选 B**：以契约 E-12-4a（`sec-approval-api-contract.md` L800–807）的措辞为准。
  - 同租户、持有 `mkt.*.manage` 的人可以经 MKT 代为撤回，审计同时记录操作人和申请人。
  - 一期开关默认关闭，这次不实现。
  - 注：Manager 向 SEC 转达时简写成了「同租户管理员」，与 E-12-4a 措辞不一，即 QA-SEC01b 非阻断项 NB3。以 E-12-4a 为准。
- **③ AUTH_DISABLED 生产防误开**：
  - 11:47 li 先选方案 A（维持现状，靠部署清单写明 `DEPLOYMENT_ENV=production`）。
  - Manager 提出不同意见：架构师建议方案 B；`deploy/docker-compose.yml:40` 默认 `AUTH_DISABLED: "true"` 且未设 `DEPLOYMENT_ENV`，属于默认放开的防线。
  - li 13:09 改判，原话：「部署配置默认开启登录校验，代码不动」。即把 `deploy/docker-compose.yml:40` 的默认值改为开启校验，本地开发需要时显式关闭；`production-config.ts` 等代码不改。
  - 实施列为暂停恢复后的第一张卡（平台小卡）。写入本节时该行仍为 `AUTH_DISABLED: "true"`。

### 6. 架构师对 N1 浮点数结论的改判

- 架构师对浮点数（评审 :98 第 2 条约束，即本文件 mgr16 N5 中的 ②）先是结论「拒绝全部小数」，后改判为「**接受有限小数，拒绝 -0**」。
- 改判依据：`.tasks/review/EAAGP-004-v2/architect/automation-subscription-contract.md:88` 有 `"onFailureRate": 0.2`。
- 契约 `sec-approval-api-contract.md:829` 已写明「arc-review-sec01 :98 所说『浮点数……拒绝』的表述作废，以本条为准」。

### 7. 契约勘误 ARC-05 / 05b / 05c（架构师写入；已随 `0b43d88` 提交）

前后哈希都已用 `contract-rework/` 下的备份实测核对。

| 卡 | 文件 | 前 → 后 | 追加行 | 内容 |
|---|---|---|---|---|
| TC-P1-IMPL-ARC-05 | `sec-approval-api-contract.md` | `FB45738D…467B` → `1BAA808C…`（49429 B） | L748–799 | E-12-1～6 |
| TC-P1-IMPL-ARC-05 | `approvals-schema-migration.md` | `71220214…E8BC` → `F1F13805…94A2`（21721 B） | L371–389 | 勘误注（ARC-04 第 2、7 条） |
| TC-P1-IMPL-ARC-05b | `sec-approval-api-contract.md` | `1BAA808C…` → `4028DCB6…`（50134 B） | L800–807 | E-12-4a |
| TC-P1-IMPL-ARC-05c | `sec-approval-api-contract.md` | `4028DCB6…` → `AA2950BD24086808CA60D28EAC6D9A6C17E0E7091F3FBCFC2E68DCBA895A6B28`（51696 B） | L808–829 | E-11a、E-12-3a |

- 备份名：
  - `sec-approval-api-contract.md` 为 `.bak-20261114-1145-impl-arc05`、`-1150-impl-arc05b`、`-1154-impl-arc05c`。
  - `approvals-schema-migration.md` 为 `.bak-20261114-1146-impl-arc05`。

### 8. QA 中间记录与 SEC 第 3 步

- **QA 暂停时的中间记录**：`/workspace/impl-sec01/qa-sec01-interim-findings.md`，sha256 `e9148e51100cdf648ab19f89003f3bb547f9c5dc2634518adf3e3a5fc79b5c26`，不在仓库内。
- **SEC 第 3 步报告（SEC 自报）**：`/workspace/impl-sec01/report-TC-P1-IMPL-SEC-01-step3.md`，sha256 `a415d5df34c706662e9d76f7406e5afc2c0308401d6e821e10a079a85c98353d`，27405 B，不在仓库内。
- **Manager 对 SEC 四个问题的决定（Manager 定）**：
  - **K1**：顺带过期的 `UPDATE … WHERE status='PENDING'` 不检查影响行数（第 3 步报告 :275）。暂停恢复后处理。
  - 撤回措辞以 E-12-4a 为准。
  - SEC 报告里的「807 行」是笔误：报告按旧版本写行数，哈希却是当前版本；契约现为 829 行，即 QA-SEC01b NB2。
  - **K2**：MKT 卡要写明每次提交都换新的 `Idempotency-Key`（第 3 步报告 :278，ARC-04 §3.2）。

### 9. QA-SEC01b PASS

- 报告 `.tasks/review/EAAGP-004-v2/qa/impl-sec01-2026-11-14.md`（sha256 `7fb1d787b444ad76629febdc660e845ca66ff6c44ed7d7737c67dffbd5206184`，16840 B，未跟踪）判定 **PASS**：
  - 全量 446/446，fail 0（报告 :20、:83）；用例数 446 = 基线 391 + SEC 55。
  - 变异 M1–M7 共 7 个，全部先红后绿（:21）。
  - §8 列出允许提交的 17 个文件。
- 非阻断项（报告 :166–170）：
  - **NB1**：E-12-4 :780「MKT 不得代用户撤回」与 E-12-4a 之间缺交叉引用。4a 已取代 :780，恢复后在正文补一句交叉引用。
  - **NB3**：撤回措辞不一，见上文第 5 条 ②。
  - **NB4**：SEC 第 2 步自检 HEAD 时一度有误，第 3 步已自行更正。
  - NB2 见上文第 8 条。NB5 是 QA 侧的隔离树位置问题，已在报告中披露。

### 10. li 13:09 授权，提交 SEC-01 代码与契约

- li 原话（13:09）：「同意提交 SEC-01 的 15 个代码文件和 2 个契约勘误文件（分两次提交）并 push」。
- 提交前 17 个文件逐个核对 SHA256，与 QA 报告 §8 一致（bad=0）。
- **代码提交**：`be4beb7265d9c05712e5b6127c96e66ae1cafc27`，父提交 `8a4d94b`。15 个文件，+2444/−13，其中 12 个是新文件。
- **契约提交**：`0b43d887a504585d21c0271277784b8a3ef67148`，父提交 `be4beb7`。`sec-approval-api-contract.md` +205、`approvals-schema-migration.md` +30，合计 +235/0。
- 13:10:41 普通 push 成功（`8a4d94b..0b43d88`），`ls-remote` 为 `0b43d88`。由 Manager 的提交执行器提交。

### 11. li 11:57 指示：项目暂停

- li 指示（11:57，Manager 转述，非逐字）：做完手上的卡、收尾后，项目暂停，不开新工作。
- 手上的卡已全部完成：RBR-00、SEC-01、ARC-05/05b/05c，以及本收尾卡 TC-MGR-17。暂停状态与恢复后的交接见 project-plan §20。

### mgr17b 勘误（Manager，TC-MGR-17b，2026-11-14 13:2x，追加，不改写原行）

依据 QA-17 报告 `.tasks/review/EAAGP-004-v2/qa/mgr17-appends-2026-11-14.md`（sha256 `A498638B0D4186706ECC9530B7EEE21D2CA52D8BCCA7AB991AC7D68C60E41BA1`，15128 B，未跟踪）。B1、B2、B3、B5 见该报告 :211–215。C1 的处理见 project-plan「§20 补遗（QA-17 C1）」。

- **B1（push 时间）**：:885 写「10:59:25 普通 push 成功」。`567aa21` 的 push 时间以本地 reflog 为准：`refs/remotes/origin/feat/eaagp001-ontology-skill@{2026-11-14 10:59:24 +0800}: update by push`，即 10:59:24（UTC+8）。10:59:25 是 push 输出后记录的时间。原行不改。
- **B2（Manager 转述）**：:907「撤回权限选 B」和 :912「11:47 li 先选方案 A」都是 **Manager 转述**，不是 li 原话；契约 E-12-4a 对同一裁定也标了「经 Manager 转达」。原行不改。
- **B3（Manager 理解）**：:914 与 project-plan :302 中，13:09 原话「部署配置默认开启登录校验，代码不动」之后的展开都是 **Manager 理解**，不是 li 原话。具体是：:914「即把 `deploy/docker-compose.yml:40` 的默认值改为开启校验，本地开发需要时显式关闭；`production-config.ts` 等代码不改」，以及 project-plan :302「改 `deploy/docker-compose.yml:40`，本地开发需要时显式关闭」。原行不改。
- **B5（「逐字照录」的含义）**：:867「li 原话逐字照录」的意思是：与 li 在聊天中的原话（经 Manager 转达）以及对应提交说明中的授权行一致（Manager 说明）。本文件之前的段落里没有这些原话的原文，QA 只能核到与提交说明一致。

### mgr17c 勘误（Manager，TC-MGR-17c，2026-11-14 13:3x，追加，不改写原行）

依据 QA-17b 报告 `.tasks/review/EAAGP-004-v2/qa/mgr17b-appends-2026-11-14.md`（sha256 `3C1716290FEC6BB08C1E3B86986DA293BEE3F981A8BB8073E04287F45A28C42D`，11001 B，未跟踪），结论为有条件 PASS。

- **N1**：:977「10:59:25 是 push 输出后记录的时间」是 **Manager 推断**，QA-17 原文写的是「可能是」。以 reflog 的 10:59:24 为准这一结论不变。
- **C1 更正摘要**：project-plan「§20 补遗」把 QA-02 的 O1/O2 写成「未见处理记录」，这一说法作废。实际情况：GW 已追加勘误（A §10.10、B L219），QA-06 复验后又追加了 A §10.11 和 B L220；QA-06（`6C3D5CEF…`）和 QA-08（`68CB7B62…`）已复验，相关文件随 `ec085ac` 入库（本文件 :536）。恢复队列第 9 项改为核实 QA-08 条件 K1，详见 project-plan「§20 补遗二（mgr17c 更正）」。

## li 2026-11-16 验收确认（Manager 追加）

- **依据**：li 原话「**全部按你的建议**」。
- **结论**：EAAGP-001～003 验收包**全组**按 Manager/架构师建议确认：
  - **CANCELLED 范围**：维持「取消路径 + SP3 强杀」；复核链 TERMINATED；离线不并入。
  - **OQ-52 方案页 Q1~Q3**：控制面自动收口（是）/ 终态 `TERMINATED_UNCERTAIN` / 迟到只追加证据（有副作用转人工补偿）。
  - C-04 撤权参数、H-SEC **技术边界**项按架构师建议值确认；**人员清单/外部材料**类推迟到对应实施切片前补齐。
- **记录**：`acceptance-pack-001-003-2026-11-14.md` 末尾「li 2026-11-16 确认记录」。
- **状态**：设计验收**方向确认**；**ACCEPTED/FROZEN 仍待验收前提 1–4 满足**（独立 QA、Dev 评审、001/002 签批卡、基线提交）。

## QA-01 收口补记（Manager，2026-11-16）

- **依据**：`.tasks/review/EAAGP-004-v2/qa/qa01-close-2026-11-16.md`（HEAD `de3fe09`，244 行，只读）。

### 1. 00:22 意见的处置（替代）

- 原始「Manager 2026-11-14 00:22 处理意见」**未落盘**，全库检索 `00:22` 0 命中；各 ARC-02 注已自认「检索不到，待 Manager 补登或 li 确认」。
- **处置**：以 **li 2026-11-14 09:29 裁定②** + **li 2026-11-16「全部按你的建议」** 替代；相关引用（001(b)、003③）以本记录为准，**不再追补 00:22 原文**。

### 2. 两处申报更正（补记）

- **a576fe50 增量段行号**：确认为 **L114–124**（原申报 L125–151 错误）。链：113 → 124(+11) → 151(+27) → 161(+10) → 现 168。
- **immediate-termination 备份名**：`65031AF4`（26878 B）= `.bak-p1close4`，不是申报的 p1close3；p1close3 = `AFC0C1D3`（24921 B）。逐级前缀成立。

### 3. 验收包勾选回填

- 按 li 2026-11-16「全部按建议」回填；**验收前提 1–4 未满足前不得标 ACCEPTED/FROZEN**。

### 4. 仍未闭合（4 条）

| 条 | 状态 |
|---|---|
| 001(a) 行号更正 | ✅ 本记录 §2 已补 |
| 003③ 00:22 | ✅ 本记录 §1 已替代 |
| 003④ 两处申报与实测不符 | ✅ 本记录 §2 已补 |
| 003⑤ U+FFFD | ⏳ **待 li 明示**（接受勘误注 or 授权修字节） |

## li 2026-11-16 确认（TC-MGR-07 4 项，Manager 追加）

- **依据**：li 原话「**按你的建议**」。
- **1. U5** `OQ-37.cancel` / `OQ-37.secure-pool`：**不采纳**（p6 仅 `proposed`，12 处是原文锚点，不改写）。
- **2. OQ-50 / OQ-51**：**已定**（H-4 = 10s / 30s，`adopted-decisions.md:89`），**无需新开**。
- **3. `LEASE_EXPIRED`**：**维持**（与 RUN 实现 / OQ-52 方案 3 一致）。
- **4. D-15**：**NOT RUN**（试点门槛，实环境就绪后另行）。

## DELIV 实施评审（2026-11-16，首个 DELIV agent）

- **条件性 GO**：DELIV 契约核心（S3.1 SessionManifest / SessionLease / ReadyEvidence 纯函数层）可实施；**S3 纵向端到端 + 13 页 UI 在 P0 闭合前 NO-GO**。
- **已实现 S3.1**：`governance/src/delivery/`（5 文件）+ 3 测试文件；**16/16 PASS**、tsc 0、证据 **E1**。
- **P0 阻塞 5 项**：① MKT UsageGrant（S2 未实现）；② FLT DSHResource/attestation（S1b 未实现）；③ node-agent 无会话装载/Ready 协议；④ 设计基线未冻结 + DD-31 PENDING；⑤ 管理端 C01/C02/C04 API 未定义。
- 报告：`.tasks/review/EAAGP-004-v2/deliv/impl-review-2026-11-16.md`。

## li 2026-11-16 确认（Dev 评审 X-1~X-6，Manager 追加）

- **依据**：li 原话「**上述需我决策 按你建议**」。
- **X-1 `share_grant` 所有权**：**003 单写者，001 只读**。
- **X-2 审批契约双份（002/003）**：**以 003 为单份事实源**，002 引用。
- **X-3 Principal/Decision 字段集**：**以 003 的 12 必填字段为准**，001 升级。
- **X-4 `resolveRoleClosure` 命名**：**统一为 `resolveRoleClosure`**。
- **X-5 幂等键迁移范围**：**003 按 SEC-ADR-09 统一迁移**，001 只适配资产前缀。
- **X-6 版本 ID 前缀**：**以代码实际为准**（`assetId@version`），文档修正。

### 实施前置（Dev 评审 4 P0）

- **P0-1** `/assets` 路由冲突：扩展现有路由族 + legacy 独立 deprecate 卡；
- **P0-2** 幂等钩子：按 X-5 由 003 统一，001 只适配前缀；
- **P0-3** 002 审批权威：改为 `sec-approvals.ts`（`approvals.ts` 是 M3-1 遗留）；
- **P0-4** 003 S1 表重复：真需求是 `role_assignment` 租户化（现主键 `(user_id,role)` 无 tenant）；
- 建议三包各补「**rebase 记录（`22c4d795`→`daed91a`）**」，否则 Task Order 责任/禁止目录无法填写。

### U+FFFD 补记（QA 指出，2026-11-16）

- `.tasks/review/EAAGP-003/arc-draft-003-h12-diff-2026-11-13.md:286` 的 2 个 U+FFFD 已由提交 **`41d48ef`** 修复为「仓库」；
- 本文件 :594 / :1024 的「U+FFFD 未闭合」记录**已被 `41d48ef` 取代**；
- 修复方向已由 li 2026-11-16「按你的建议」覆盖；**待 li 追认该记录**。

### Dev 评审结论摘要

- 001：有条件可实施（8 切片需先修订）；
- **002：当前 0 个切片可开工**（C-06 + AST 闭包契约未接受）；
- 003：S0 可立即做；
- 依赖：就绪（SEC/FLT/AUTO/MKT/DELIV）；部分（SEC PEP/PDP、AST、RBR、RUN、GW）；完全缺：无；
- 001 S8 单一阻塞：`task_run` 无内容列，需 RUN 先开 `task_run_artifact` + `run.task.read`。

## li 2026-11-16 签批 13 张政策卡（TC-D3-MGR-04，Manager 代记）

- 依据：li 原话「全部按你的建议」+ 此前「如没有需要特别注意的，帮我签」。
- 13 张卡全部签「同意推荐（A）」；签批栏已由 Manager 代记，li 可随时修订/推翻。
- **6 项特别口径**：
  - **RBR-P-01**：A（一期不简化），**不采纳** Manager 新增的 B（24h 事后复核）；
  - **RBR-P-05**：A，**确认关闭 E3 五项并签署**；
  - **RBR-P-02**：A，**采纳**「审批人 ≠ Release Operator」；quorum 数值延后；
  - **AST-P-04**：A，**采纳**「具体规则 S8 前补齐，未补齐 fail-closed」；
  - **AST-P-05**：A，**采纳**「S6 Tool 派生移出/二期」；
  - **AST-P-06b**：A，**采纳**「暂不转正式 NFR」。
- 其余 7 张：A，无附加条件。
- 记录：decision-cards-001-002-2026-11-16.md §6 签批附录。
- 注意：政策签批**不等于** ADR 批准；D-AST-01/02/03/04/06/07 转 accepted 仍需架构流程。

## 2026-11-17 一期设计基线冻结（EAAGP-001/002/003）

- **依据**：li 2026-11-17「按照你的建议推行」。
- **前提核验**：
  - 独立设计 QA：`qa/d3-qa-02-2026-11-16.md`（三包条件通过；P1/P2 已修）；
  - Dev 可实施性评审：`dev-feasibility-001-003-2026-11-16.md`；
  - 001/002 政策卡：13 张已签（2026-11-16）；
  - 验收包：78 项已回填（2026-11-17，Manager 代填，li 可推翻）；
  - 全量回归：governance 539/539、node-agent 96/96；DESIGN-E0 三域全 PASS；
  - 链接检查：2243/0。
- **冻结结论**：**EAAGP-001/002/003 设计基线 FROZEN（2026-11-17）**。
- **不在冻结范围（另行处理）**：
  - Dev 4 P0（实施前置）；
  - 001/002/003 实施（按 Dev 排期：003 S0 → 003 S1 → 001 S1/S2 → 002 S0）；
  - E3 真实环境（企业 CA/mTLS/DSH/企业微信，NOT RUN）；
  - 验收包回填为 Manager 代填，li 可随时修订。

## 2026-11-17 EAAGP-003 S0 契约/路由/决策清单（Manager）

- 产出：`EAAGP-003/s0-contract-route-decision.md`（368 行）。
- **关键发现**：
  - 357 条业务路由中**仅 2 条走 PDP**，341 条仅全局认证，**0 条有 security 元数据**；
  - 高危路由：`/auth/sync`、`/auth/revoke`、`/roles/:user`、`/auth/sync-runs`、`/audit/*` 无调用者校验；
  - 12 个契约缺口 G-01~G-12。
- **Manager 决定 D-01~D-10**：
  - D-01 补 `authorizationRequest`（P1-13）；
  - D-02 审批状态词表以目标为准 + 代码映射；
  - D-03 注册 sweep/withdraw 独立 Action；
  - D-04 错误码以契约 18 类为准，补缺失 9 类；
  - D-05 `/authz/check` 加注册校验；
  - D-06 幂等 Schema 以 DB 为准；
  - D-07 别名 deprecated + canonical 统一；
  - D-08 sweep 归 SEC；
  - D-09 作废「MKT 无路由」（P1-12）；
  - D-10 先补 D-01~D-08 再出 S1 Task Order。
- **S0 验收门未通过**；S0 不得 ACCEPTED；S1 待补 D 项后开工。
- **待 li**：H-SEC-01/03/04/05/06/07/08（33 项）+ H2-1/H2-2。
- 建议：路由 PEP 覆盖与高危路由调用者校验作为独立安全硬化卡（不归 S1）。

## 2026-11-17 li 确认 H-SEC-01/03/04/05/06/07/08（Manager 记录）

- **依据**：li 原话「先定原则：能定的技术边界现在就定死；叫得出名字的清单、责任人、导出目的地、企业材料，现在不要编，未补齐一律 fail-closed，不构成无限授权。7 个『决策人／日期』栏不是产品参数，你确认时签字即可。」
- **记录方式**：`decision-log`（append-only）；`003/human-decision-checklist.md` 的 7 个决策人/日期栏由 Manager 按 li 授权代记。

### H-SEC-01 角色与委派

- 人员清单：现在不填具体人；身份切片开工前再提供历史 admin 对照表；未提供前不迁移高权角色。
- 可委派上限：租户管理员只在本租户内授予；**禁止自授（含 dev）**；不得授予超出自身范围的角色（尤其平台安全管理角色）；**一期可委派上限为 0**，被授权人不能再向下授权。
- 附加条件：无（上述禁则已足够）。
- 附加条件：无。

### H-SEC-03 发布与回滚

- quorum／职责组：提交者／构建者不得自批；审批人不得兼做该次灰度／回滚执行人；同一人不得重复计入。**高风险发布／回滚为 2 人，且来自不同职责组**；未配置则 **fail-closed**，不得推断"双人已满足"。
- 紧急回滚：**一期不设 break-glass**；紧急时先 pause，再走正常 rollback 审批，**不复用旧审批或 nonce**。以后若要开紧急策略，必须限定对象和动作、时效不超过 24 小时、完整审计并事后复核。
- 旧 PENDING TaskRun：**保持冻结**（失败关闭，不隐式改派）。
- 附加条件：无。

### H-SEC-04 离线边界

- R1 动作白名单：**一期为空，不签离线租约**；以后按动作逐条申请。
- R2 例外：无。
- 最大 TTL／runs／toolCalls／bytes：**TTL 300 秒**（与现有离线判定窗口一致）。白名单为空时后三项暂不生效；若以后开放某个 R1，默认上限建议 `runs=1`、`toolCalls=10`、`bytes=4MiB`，再按动作收紧。
- R3 永不离线：**确认**。

### H-SEC-05 审计与导出

- 保留／legal hold：**审计保留 365 天**；legal hold 须书面启动，解除前不得到期删除；审计与 frozen 内容**不改写、不物理删除**。
- raw 范围：仅持有 `sec.auditraw.read` 的**本租户**主体可访问，**禁止跨租户**。
- 导出目的地：**一期不预设**；未登记目的地不得 export，要开就逐个批准。
- WORM／SOC 责任人与材料：现在不指定人；**材料未齐备前不得声称 WORM 完整或生产就绪**。可与 H-SEC-08 的 SOC／WORM Owner 合并填写。

### H-SEC-06 缓存与撤权

- 普通只读最大 TTL：**30 秒**。
- 每次重检：**全部 R3，以及所有 R2 写／执行类动作**；R2 只读可走不超过 30 秒的缓存。
- 撤权传播目标：**在线 ≤5 秒；离线 ≤ Lease TTL 300 秒加时钟容差**。这是**设计目标，实测前不要写成已达成 SLA**。

### H-SEC-07 对账与补偿

- 可对账系统／查询键：现在不编名单；**未接入的系统一律只对账、禁止自动重试**。
- 可幂等重试的例外：**无**。
- 补偿责任人／流程：**补偿必须走新审批**（已批方向 A）；责任人在对应系统接入时再指定，**未指定则只对账、不自动补偿**。

### H-SEC-08 企业材料与 E3

- 企业微信责任人／材料、业务系统 Owner／测试对象、SOC／WORM Owner：**现在不指定人**；材料不齐不得跑 E3，状态为 **NOT RUN**。
- **企业 CA：一期填「不适用」**。已裁定一期用**平台 CA**（SEC 负责签发、轮换、吊销），企业 CA 导入放二期。
- 时间窗与禁止范围：只允许在**已批准的测试环境和测试窗口**执行；**生产环境一期禁止跑 E3**。

### 注

- 上述为 li 2026-11-17 确认；7 个「决策人／日期」栏由 Manager 按授权代记（不是产品参数）。
- H2-1/H2-2 与 D-01~D-10 的位置见下一条。

## 2026-11-17 li 确认 H2-1/H2-2 + D-01~D-10（Manager 记录）

- **依据**：li 原话「这几项我建议全部按该表的方向定，只有两处需要写得更具体。」

### H2-1 终止参数 + CANCELLED 范围

- **终止参数确认**：按 **D-20 两段宽限（10s＋10s＋30s）** + **OQ-52 方案 3** 入账；未确认前不新增终止码。
- **CANCELLED 范围维持 11-16 口径**：
  - 取消路径（`RUNNING→CANCEL_REQUESTED→节点 /cancelled`）；
  - 加 **SP3 强杀**；
  - 复核到期、驳回、`AWAITING_REVIEW` 的外部终止 → **走 TERMINATED 链**；
  - **离线不并入 CANCELLED**。

### H2-2 OQ-52 §6 三题

- 方案 3 三题一并选定：
  1. **控制面自动收口**；
  2. 终态 **`TERMINATED_UNCERTAIN`**；
  3. 迟到上报**只追加证据且不改终态**（有副作用转人工补偿）。
- **补充定**：**30 秒证据截止到期就写入 `TERMINATED_UNCERTAIN`**，不另开一种终态。

### D-01~D-10（全部按表方案通过）

| # | 决策 |
|---|---|
| **D-01** | 增补 `$defs.authorizationRequest`；请求只含 action／selector／environment／scope／context／tenant；身份从 Principal 派生。 |
| **D-02** | 映射迁移：`INVALIDATED→STALE`、`WITHDRAWN→REVOKED`，新增 `CONSUMED`。 |
| **D-03** | 注册独立 `sec.approval.sweep`／`sec.approval.withdraw`；**与已落地审批契约对齐，不另起一套动作名**。 |
| **D-04** | 对外以目标错误码为契约；旧码只做边界映射；测试依赖码先不删。 |
| **D-05** | 从 S2 起强制 Action 注册校验；未注册返回 403 `ACTION_NOT_REGISTERED`。 |
| **D-06** | 幂等 Schema 先 expand：DB 增列或视图；state 增加 `FAILED_RETRYABLE`／`FINAL`。 |
| **D-07** | 审计只写 canonical；补注册 `mkt.resource.suspend`。 |
| **D-08** | sweep 在 S4／S5 统一注册；**归属不要与现有「admin + automation-operator 可调 sweep」裁定打架**。 |
| **D-09** | 授权 Architect 定向修订「MKT 无路由」表述。 |
| **D-10** | 先把 H-SEC 空白与 D 项拍板，再开 S1。 |

### 落库位置

- `003/human-decision-checklist.md` 的 7 个「决策人／日期」栏由 Manager 按授权代记；
- 本记录 append-only，不改原行。

## 2026-11-17 li 授权下 EAAGP-002 S0 裁定（Manager）

- **依据**：li 2026-11-17「其他任务同步安排」；002 S0 产出 `EAAGP-002/s0-c06-ast-closure.md`。
- **关键发现**：
  - 2026-11-10/12 的 C-06 PASS **已失效**（13 个输入哈希 **7 个漂移**），必须重跑；
  - **001 无 C-06/AST 闭包生产端实现、无切片归属**（`resolveRoleClosure`/`batch-consume-check` 在代码与 001 切片中 0 命中）——002 E1 的真实阻塞；
  - 契约 `status=proposed`。
- **Manager 裁定 D-S0-01~08**：

| # | 裁定 |
|---|---|
| **D-S0-01** | **接受 C-06/AST 闭包契约**（`SUBMITTED_FOR_ACCEPTANCE` → 接受），上述缺口作为修订项跟踪 |
| **D-S0-02** | 命名统一 **`resolveRoleClosure`**（X-4） |
| **D-S0-03** | 版本 ID 以代码实际为准：**`${assetId}@${version}`**（X-6） |
| **D-S0-04** | Principal 采用 003 **全量 12 字段**（X-3），服务端派生 |
| **D-S0-05** | 评估证据**必须进 digest**（评估失效→旧包失效） |
| **D-S0-06** | 递归口径：**hard 递归，derived 不递归**（与契约文字一致）；更新 001 示例/AST-14 参考模型 |
| **D-S0-07** | 知识 ACL 使用 **`kcx.snapshot.read`**；001 `aclDecision.action` 正则放行 `kcx.` 与 `ast.` |
| **D-S0-08** | **001 生产端归属：001 S7（资产域）**，新增切片承载 `/batch-consume-check` 端点 + 快照持久化；001 负责 |

- **执行顺序**：
  1. 001 owner 补端点 + 快照表 + 契约修订（D-S0-01/05/06/07/08）；
  2. 002 先做 **B 阶段**（RoleDefinition/If-Match/409/编辑器/审计，mock 闭包 E0）；
  3. 001 端点上线后 002 做 C 阶段冻结；
  4. C-06 联合评审**重跑**（哈希已漂移，不能沿用旧 PASS）。

- **C-06 旧 PASS 处理**：**作废**（按联合评审 §7 必须重跑）；重跑后重新登记结果。

## 2026-11-19 遗留项处理记录：X5／X6／T4-CGATE :91–92／token 测试／LEASE_EXPIRED（Manager，追加，不改写原行）

- **依据**：QA 核查报告 `.tasks/review/EAAGP-004-v2/qa/residual-x4-x6-2026-11-16.md` §2–§5；QA 盘点 `.tasks/review/EAAGP-004-v2/qa/mgr04-residual-inventory-2026-11-14.md`；2026-11-19 只读复核（开始 HEAD `b63d73d`；执行中工作区 HEAD 前移至 `2e541fd`，`decisions/` 未被这两笔文档／部署提交改动）。分支 `feat/eaagp001-ontology-skill`。
- 本节只追加，不改写上文任何原行；不代替 li 裁定、不代替 QA 复验、不代替提交授权（D-16）。下列「已复核」均为 2026-11-19 工作区与 HEAD 的核对结果。

### X5：002 task-order 与 001～003 QA 报告

- **「未跟踪」已过期**：residual 报告 §2.1 列出的 5 份文件均已随 `fe4f5f2`（`docs(review): 提交 QA/Dev 评审报告与 T4-* 任务单`）入库，工作区干净：`EAAGP-002/task-order.md`、`EAAGP-002/tc-d3-arc-02-v21-diff-2026-11-13.md`、`EAAGP-001/qa-review-report.md`、`EAAGP-002/qa-review-report.md`、`EAAGP-003/qa-review-report.md`。
- **U+FFFD 已修正（未提交）**：`EAAGP-003/qa-review-report.md:73` 的 2 个 U+FFFD（原样复述 arc-draft L286 的既有乱码）已改为文字转义 `d[U+FFFD]×2库`，并在该报告末尾追加 2026-11-19 更正注。该文件现文 U+FFFD=0、无 BOM、CR=0、LF 结尾；源文件 `EAAGP-003/arc-draft-003-h12-diff-2026-11-13.md` 现文 U+FFFD=0（其 L292 已有同类更正注）。
- **仍开放**：`EAAGP-002/task-order.md:133`「TC-D3-AST-01 仍未完成…不含 `dsh`」是 2026-11-14 的时点表述，`dda3c6d` 后已不成立（`EAAGP-002/data-contracts.schema.json:1831`、`validation/ast_scenarios.py:13` 均已含 `dsh`）。待该文件所有者追加更正注；本卡不改他人正文。

### X6：`cross-domain-joint-review-check.py` 的授权来源

- **复核（HEAD `b63d73d`）**：`~/decisions/` 全目录检索 `cross-domain-joint-review-check` **0 命中**；`确认项 A` 亦 **0 命中**。该说法只见于 `EAAGP-003/t4-cgate-delivery-report.md:21`。
- **现有唯一书面来源**：`.tasks/approved/T4-CGATE/task-order.md:41`（已随 `fe4f5f2` 入库，此前为未跟踪）：`action-registry.schema.json` 的 domain 枚举与 action.pattern、`cross-domain-joint-review-check.py:57` 的 canonical_pattern **可扩展**以支持 `dsh.*`（属本任务设计层必要改动）。该句标「新增（2026-11-11，Manager 确认）」，属任务单层的一般授权。
- **不追认**：本条**不追认**「Manager 确认项 A 明确授权」这一表述，也不据交付报告的单句转述认定已有有效书面授权。理由：(1) `decision-log` 此前无该授权记录；(2) 任务单原文是「可扩展以支持 `dsh.*`」，不是「确认项 A」。
- **待 li 决定（二选一，本卡不执行）**：
  - **(a) 补记**：本节仅为 Manager 的事实记录。若 li 要使其成为正式授权，需另行写明授权范围（仅 `canonical_pattern` 加 `dsh`）与依据（任务单 `:41` + 2026-11-11 Manager 确认）。
  - **(b) 撤回表述**：由 `t4-cgate-delivery-report.md` 所有者追加勘误，改为「依据 T4-CGATE 任务单 `:41`（2026-11-11 Manager 确认，见 `fe4f5f2`）；decision-log 无单独授权记录」。

### T4-CGATE `:91`–`:92`：C-05 未并入、C-07 未应用（当前状态登记）

- **共享权威未变（2026-11-19 实测）**：
  - `validation/cross-domain-idempotency-vectors.json`：`status=SHARED_AUTHORITY_FROZEN_BY_MANAGER`，`vectors=8`（`IDEM-01`…`IDEM-08`），`MKT-IDEM` **0 命中**。
  - `cross-domain-implementation-sequence.json`：`status=DESIGN_ALIGNED_NOT_IMPLEMENTATION_AUTHORIZATION`，`waves=19`（W00…W15M），**无 `V01S`～`V07S`**，`globalBlockers=[]`。
- **草案／提案状态未变**：
  - `EAAGP-003/idempotency-vector-mkt-draft.json`：`status=PROPOSED_MKT_DRAFT_NOT_SHARED_AUTHORITY`，`vectors=9`（`MKT-IDEM-01`…`MKT-IDEM-09`；第 9 个是 legacy 全局 key 隔离断言、无 `requestHash`）。
  - `EAAGP-003/migration-sequence-extension-proposal.json`：`status=PROPOSED_SEC_EXTENSION_NOT_APPLIED`，`proposedWaves=7`（V01S／V02K／V03K／V04D／V05F／V06K／V07S），`targetFile` 即共享顺序 JSON。
- **登记**：C-05 = **草案（未并入）**；C-07 = **提案（未应用）**。本节**不并入、不应用、不改两份共享权威 JSON**。`cross-domain-joint-review-check.py` 的 C-05 只校验共享文件存在，并入前后都 PASS，不能用来证明「已并入」。
- **先决条件（未定，需 li）**：MKT 主责 owner 命名与目录归属；V02K／V03K 与 W01A 的 `governance/src/market/**` 写入是否再拆；9 个向量以何元数据并入；V07S enforce 时点与退役过渡期是否一致（详见 residual 报告 §4.4）。
- **状态**：等待 li 授权后另开集成卡；本节只记录状态，不构成集成授权。

### token 测试缺口：`fleet-v1.ts:117`／`:119`

- **已补测试（未提交）**：新增 `governance/test/fleet-enrollment-token.test.mjs`（真实 PostgreSQL，8 个用例全 PASS，`node --import tsx --test test/fleet-enrollment-token.test.mjs`）。覆盖：
  1. token 绑定 node A、enroll node B → 401 `TOKEN_NODE_MISMATCH`（`:117`）；
  2. 已用 token 绑定 node A、enroll node B → 401 `TOKEN_NODE_MISMATCH`，**不是** `TOKEN_USED`（`:117` 先命中）；
  3. legacy `used=true AND node_id IS NULL` → 401 `TOKEN_USED`（`:119` 唯一可达路径）；
  4. 已用 token + 同节点 + 同证书 → 200 幂等，不重复建节点（`:119` 对该场景不生效）；
  5. 已用 token + 同节点 + 不同证书 → 403 `CERTIFICATE_ROTATION_REQUIRES_NEW_TOKEN`；过期 → 401 `TOKEN_EXPIRED`；缺 id／缺 token／未知 token 与 `MTLS_REQUIRE_CLIENT_CERT` 分支。
- **未改生产代码**。`:117`／`:119` 的语义顺序问题（正常已用 token 实际走 `:117`，`:119` 对非 legacy 行近死代码）按 residual §5.3 保留，需 SEC/FLT 决定是否调整顺序；若调整，本用例中「117 先于 119」的断言需同步改。本测试按现文顺序断言，**不是**对「`:119` 设计合理」的追认。

### LEASE_EXPIRED：`task-run-offline-sweep.ts` 对 H-SEC-04／OQ-52 的符合性

- **符合项（代码与决策原文均已核对）**：
  - OQ-52 方案 3（本文件 `:412`–`:421`）：来源状态 RUNNING／DISPATCHING／CANCEL_REQUESTED；两段收口 `→ TERMINATION_REQUESTED → TERMINATING`，30s 证据截止（OQ-51／D-20）后落 `TERMINATED_UNCERTAIN`；原因码 `LEASE_EXPIRED`；不新增 `OFFLINE_HALTED`；`TERMINATED_PARTIAL` 只是标记。见 `task-run-offline-sweep.ts:1-25`、`:174-303`。
  - li 2026-11-14 09:29（本文件 `:516`–`:526`）：候选判定 = `node.last_seen` 早于 `now − 300s`，不要求任务级 Lease，不看 `runtime_instance.last_heartbeat`；绑定 Lease 在收口时由 `releaseLeases` 吊销。见 `:87-131`、`:195`。
  - Manager 01:30 补登 B1／B4／B5（本文件 `:462`–`:466`）：原因码 `LEASE_EXPIRED`、30s 两段收口、独立 sweep 函数不改 `requestTermination`、`WHERE status=` 条件与并发测试。
  - D-08：审计写 canonical `run.task.control`，系统归因写 `dataScope.systemReason`（`:41-48`、`:153-158`）。
  - 阈值默认 300s（`:73`、`:78-85`），与 H-SEC-04「最大 TTL／runs／toolCalls／bytes：**TTL 300 秒**（与现有离线判定窗口一致）」（本文件 `:1150`）同值。
- **差异（如实登记，未改代码）**：
  1. **300s 的对象不同**：H-SEC-04 的 300s 是「离线租约 TTL 上限」；实现用的是「节点心跳间隔（`node.last_seen`）」，且不检查是否存在租约。数值相同、语义不同，而原因码仍写 `LEASE_EXPIRED`，容易被读成「租约到期触发」。
  2. **阈值可突破上限**：`offlineNodeThresholdSeconds()` 接受任意正数（含环境变量 `RUN_OFFLINE_NODE_THRESHOLD_SECONDS`），无 ≤300s 夹取。H-SEC-04 是「最大」，部署设大于 300 时代码不拦，安全窗口会被放大。
  3. **无 R1／R2／R3 分级**：sweep 对同一租户内所有节点的运行同一处理，不看风险级别，也没有「R3 永不离线属违规」的标记或差异化告警；对 R3 只体现为 fail-closed 收口。
  4. **`last_seen IS NULL` 留口**：从未心跳的节点上的运行不进入候选（`n.last_seen IS NOT NULL`，`:106`），会一直停在 RUNNING。代码注释自述「保守处理，待 Manager／li 确认」（`:92`）；OQ-52／H-SEC-04 未覆盖该情形。
  5. **无时钟容差**：阈值比较用应用侧 `now` 对 DB 侧 `node.last_seen`，未加容差；H-SEC-06「离线 ≤ Lease TTL 300 秒**加时钟容差**」（本文件 `:1164`）在本 sweep 未体现。
  6. **收口间隔不强制**：进程内不起定时器，由部署方按间隔调用（`:16-17`）；B3 建议 10s、不超过 30s（本文件 `:464`），但代码不校验，离线撤权传播窗口没有硬保证。
- **范围外观察（只登记，未核实、未改）**：
  - `governance/src/lease-v1.ts:23` 的 `POST /api/v1/leases` 默认 `ttlSeconds ?? 3600`，未按 H-SEC-04 的 300s 上限约束（legacy 接口）。
  - `governance/src/delivery/session-lease.ts:230`、`:245`、`:253-254` 仍有 `OFFLINE_HALTED` 作为租约评估结果；与本文件 `:281`／`:419`「一期不新增 `OFFLINE_HALTED`」不是同一层（评估结果 vs TaskRun 状态），但命名易混，建议 DELIV 复核。
- **结论**：`task-run-offline-sweep.ts` 的**行为**与 OQ-52 方案 3、li 2026-11-14 09:29 裁定一致；与 H-SEC-04 的差异集中在「300s 语义」「阈值上限」「R 级分级」「`last_seen` NULL」「时钟容差」，均属口径待定，本卡不改代码。

### 验证（2026-11-19）

- `tsc -p tsconfig.json --noEmit` → **exit 0**（HEAD `2e541fd` 干净克隆）。
- 新增 token 测试 → `tests 8 / pass 8 / fail 0`（工作区与干净克隆各跑一次，均 exit 0）。
- governance 全量 `--test-concurrency=1`（已跟踪 66 个测试文件 + 本卡新增 1 个，共 67 个）→ **exit 0；tests 656 / pass 656 / fail 0**（约 23.2 分钟）。
- 证据目录：`.tasks/review/EAAGP-004-v2/qa/evidence-mgr19-20261119/`；说明见 `qa/residual-closeout-2026-11-19.md` §6。

### 本节未执行（NOT DO／NOT RUN）

- 未改任何生产代码；未改两份共享权威 JSON；未改 `t4-cgate-delivery-report.md` 正文；未追认 X6 授权。
- 未 add／commit／push。
- 未重跑 cross-domain 联合评审或 004 设计验收检查（会写结果文件，见 residual 报告 §1.5）。
- 未做真实多节点、真实 DSH、企业 CA、浏览器验收。

## 2026-12-04 REBASE-001-003 注记（不改写 2026-11-17 冻结原文）

> 只追加。上文「2026-11-17 一期设计基线冻结」原行不改。

该节已经写明 Dev 4 P0 与 001/002/003 实施不在冻结范围内。Architect 于 HEAD `1824527d3c2dd8077c0dbaef2a2ea0df9790d598` 核对后确认该排除仍然有效。REBASE-001-003 的设计注记落在 `.tasks/in-progress/REBASE-001-003/rebase-evidence.md` 与三包 `implementation-slices.md` 文末。那些注记是 REBASED 设计基线，不是新的 FROZEN，也不批准实施。A-4（DRAFT-ARC-01～10）仍待 Human 裁定转正或归档。离线 sweep 与 H-SEC-04 的六项差异保持逐条登记，数值相同不等于语义一致。本注记未改生产代码、注册表或 PEP。
