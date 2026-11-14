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
