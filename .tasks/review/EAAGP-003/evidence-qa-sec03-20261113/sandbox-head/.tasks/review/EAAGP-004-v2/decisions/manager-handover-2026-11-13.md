# Manager 接管手册：EAAGP-004-v2（2026-11-13）

- 用途：任何后续 Manager Agent 只读本文件即可接管；细节以文中所列文件为准。
- 编写：2026-11-13 13:30（UTC+8），依据当时的仓库与文件状态核对，非凭记忆。
- 本文件状态：**未提交**（工作树新文件，需随下一次文档提交入账）。

## 1. 项目定位与协作规则

**定位**：deepseek harness 是在单一运行时 DSH 上的企业 Agent 治理层（EAAGP），当前范围为 90 天只读试点。

协作规则（来源：`decisions/decision-log-2026-11-13.md` §0）：

1. **决策入账、按职责认领、小步闭环**。已批准 ADR 与已采纳 D/H/C/G 结论不重开评审。
2. 新问题只写 decision-log，格式固定：问题 / 选项 / 推荐 / 影响的 ADR·OQ / 是否改已批准文件。
3. 只有会改已批准 ADR 或跨模块契约时，才拉 FLT/AUTO/MKT/SEC 四方；模块内部实现由模块自定。
4. 模块之间只通过对外契约 + decision-log 对齐，不互相改对方设计稿。
5. **不覆盖已有文件**：先备份（`<文件>.bak-YYYYMMDD-<标记>`），再追加或插入；备份不入版本库。
6. **验收只读**：验收与复验不修改、不暂存、不提交项目文件，只追加验收记录。
7. **提交须人类明确授权**；**不 push**，除非人类另行授权。不伪造 Human 确认，ADR 正文不改。
8. 节奏：每周对齐阻塞项与决策状态；文档返工 ≤1.5～2 人日，只补空白。

## 2. 文件地图

根目录：`E:\work\deepseek harness`；评审目录简称 `R` = `.tasks\review\EAAGP-004-v2`。

| 路径 | 用途 |
|---|---|
| `R\decision-log.md` | 项目级决策总账（§A–§L，含 H-12/H-13 于 §L） |
| `R\decisions\adopted-decisions.md` | 2026-11-12 四方调和采纳决策（含 H-1～H-11、B8 SEC） |
| `R\decisions\decision-log-2026-11-13.md` | 11-13 流程变更、D-1～D-4、四项实测汇总、版本锁、补充记录（§0–§6） |
| `R\decisions\h12-h13-execution-and-review-gate.md` | H-12/H-13 原始决策说明 |
| `R\decisions\task-cards-2026-11-13.md` | 模块任务卡（A–E 组，30 张，含 TC-GW-02、TC-RUN-09） |
| `R\decisions\acceptance-2026-11-13.md` | 验收记录：§1 逐卡、§2 签字前问题、§3 复验方式、§4 复验、§5 QA 终验 |
| `R\decisions\four-experiments-2026-11-13.md` | 四项实测（T-1～T-4）报告 |
| `R\decisions\evidence-2026-11-13\` | 实测原始数据（raw/）、脚本（scripts/）、截图（screenshots/） |
| `R\qa\final-acceptance.md` | QA 终验报告（PASS，代码级）；证据 `R\qa\evidence-v2\` |
| `R\qa\p1-reverification.md`、`R\qa\run-gw-sec-acceptance.md` | QA 前几轮报告；证据 `R\qa\evidence-p1\`、`R\qa\evidence\` |
| `R\gw\TC-GW-01-evidence.md`、`R\gw\TC-GW-02-evidence.md` | GW 卡证据 |
| `R\T4-task-orders.md`、`R\T4-task-order-index.md`、`R\T4-RUN-*.md` | T4 任务单与 RUN 完成报告 |
| `R\architect\` | 架构包、契约返工、模块影响计划 |
| `R\pd-run\` `pd-auto\` `pd-flt\` `pd-mkt\` `pd-sec\` `pd-gw\` `pd-deliv\` | 各模块 PD 线框、交互说明、截图 |
| `docs\adr\0001`～`0012` + `README.md` | ADR（0001 MCP 边界、0007 调度模块含解释注、0010 Tool Gateway、0012 立即终止等） |
| `deploy\README-gateway-policy.md`、`deploy\gateway-policy.example.json`、`deploy\egress-proxy\` | 网关策略与出站代理部署说明（代理为 PROPOSED 配置） |
| `governance\config\dsh-version.lock` | DSH 版本锁唯一来源 |

## 3. 已确认决策（CONFIRMED）

| ID | 一句话 |
|---|---|
| H-12 | 每个 TaskRun 一个独立 DSH 进程；取消按 SP1（停止标志）→ SP2（shutdown，10 s 宽限）→ SP3（`taskkill /T /F`）升级；ACP 为备选，一期不采用。 |
| H-13 | 一期复核只做结果投递闸门；工具调用前复核放二期；不做运行中长时间挂起等人工。 |
| D-1 | 每个任务一个独立 DSH 进程（落实 H-12），ACP 为备选。 |
| D-2 | 一期复核只做结果投递闸门，C2 的执行中副作用阻断推迟到独立「工具调用闸门」项目。 |
| D-3 | 现行设计全部保留：SP 分级、状态机、执行池、派发表、ADR-0007、ADR-0012。 |
| D-4 | Higress 集成暂缓，按原方案（ADR-0001/0010、TC-GW-01）补部署层强制（TC-GW-02）；MKT 停止 Higress PoC。**重启条件**：出现按 token 配额硬需求，或需要网关代理托管 MCP 时，按 decision-log 格式另行入账。 |
| 版本锁 | 方案 A：锁 DSH **0.2.2-rc.1**（四项实测在此版本通过）。 |
| SP3 口径 | 一期 SP3 强杀后沿用 `CANCELLED`，不改 `TERMINATED_UNCERTAIN` + `escalatedToSp3`；二期再评估（decision-log-2026-11-13 §6）。 |

## 4. 当前状态（2026-11-13 13:30，UTC+8）

- QA 终验：**PASS，可提交（代码级，无阻断项）**（`R\qa\final-acceptance.md`，验收文件 §5）。
- 分支 `feat/eaagp001-ontology-skill`，本批 7 个本地提交，**未 push**（`git status -sb` 显示领先 origin 23 个提交，含此前未推送的提交）：

| # | 哈希 | 主题 |
|---|---|---|
| 1 | `e6ddc93` | feat(run): TC-RUN-04/09，暂停 409、按任务取消链与并发 |
| 2 | `1e0e1cf` | feat(sec): TC-SEC-01，禁用 DSH 自带触发器（含版本锁文件） |
| 3 | `d594e71` | feat(gw): TC-GW-01/02 网关策略强制点，锁 0.2.2-rc.1 |
| 4 | `690b952` | feat(flt): TC-FLT-01/02 工具事件上报与取消发起人/原因 |
| 5 | `b0ff2b0` | feat(auto): TC-AUTO-01 派发表硬规则/TTL/重试/死信 |
| 6 | `e7482dd` | feat(run): TC-RUN-03 结果投递闸门与 ReviewHold |
| 7 | `6a7b208` | docs(eaagp-004): 设计与验收文档、验收 §5 |

- 拆分前备份引用：`refs/heads/backup/pre-split-commits-20261113`（= `b65b784`）、`refs/backup/wip-pre-commits-20261113`（完整 WIP 快照）；拆分前 diff 存于 `.git\wip-pre-commits-20261113.*`。
- 偏差：版本锁文件及 env example 版本行随提交 2 入账（SEC-01 升级断言测试依赖），已写入提交说明。
- 测试基线（提交后全量）：governance `tsc --noEmit` **0**；governance **118/118**；node-agent **51/51**；`assert-dsh-version` PASS。
- **Node 路径注意**：PATH 默认 node 为 v16，**不得使用**；一律用 `C:\Program Files\nodejs\node.exe`（v24.19.0），或先把 `C:\Program Files\nodejs` 前置到 PATH。

## 5. 未提交的并行工作（不属本批，勿混入）

| 内容 | 归属 |
|---|---|
| `governance\src\sec-resource-revocation.ts`、`db\migration-v31-sec-resource-revocation.sql`、`test\sec-resource-revocation.test.mjs`，以及 `src\index.ts` / `db\migrations.mjs` 中对应 1 行注册 | SEC（TC-SEC-02） |
| `db\migration-v31-skill-manifest.sql`、`test\skill-manifest*.test.mjs`、`src\skills.ts`、`src\skill-studio.ts`、`src\asset-production.ts` | AST / Skill（skill-manifest） |
| `.tasks\review\EAAGP-001\`、`EAAGP-002\`、`EAAGP-003\` 下改动与新文件、`cross-domain-joint-review-*`、`validation\` | 各自 EAAGP 任务 |
| `.tasks\approved\T4-*\` 任务单 | Manager（任务单归档） |
| `governance\scripts\demo-walkthrough-test.mjs`、`dev-demo-test.mjs` | 归属未定，待认领 |
| `*.bak-*` 备份文件 | 不入库 |

## 6. 开放项 / 待办（13:30 逐项核对仍开放）

| # | 事项 | 主责 | 依据 |
|---|---|---|---|
| 1 | NOT RUN：GW-02 部署层网络强制（真实代理/防火墙） | GW | QA 终验、`deploy\README-gateway-policy.md` |
| 2 | NOT RUN：真实 DNS rebinding | GW | 同上 |
| 3 | NOT RUN：真实 DSH MCP 端到端 | GW + RUN | 同上 |
| 4 | NOT RUN：企业 CA mTLS（目前仅测试 CA） | FLT + SEC | QA 终验 TC-FLT-02 |
| 5 | NOT RUN：Linux 进程树分支（`killProcessTree` POSIX；setsid/daemonize 需 cgroup/Job Object 兜底） | RUN | `node-agent.mjs` 注释、任务卡 E 组 |
| 6 | FLT→AUTO 的 tool_state 未自动接线（派发表需 INVOKED，无自动调用） | FLT + AUTO | QA 非阻断发现 1 |
| 7 | AUTO 变更端点未按 tenant 过滤，需契约明确 automation-operator 是否平台级 | AUTO（SEC 定契约） | QA 非阻断发现 2 |
| 8 | `/resume` 已移出授权正则但仍注册（`fleet-v1.ts` L505），未认证可 404/409 枚举 | RUN | QA 非阻断发现 3；已核对仍在 |
| 9 | `git diff --check` 既有文档 EOF 空行 | 各文档 owner / Manager | QA 非阻断发现 4 |
| 10 | push / PR：待人类授权 | Manager | 协作规则 7 |
| 11 | decision-log-2026-11-13 §6「未关闭项：提交拆分」已实际完成但未在 decision-log 入账关闭 | Manager | 本次核对 |
| 12 | `task-cards-2026-11-13.md` E 组「新增卡」TC-RUN-09 行内容为乱码（编码损坏），需按原意修复 | Manager | 本次核对 |
| 13 | `qa\final-acceptance.md` 标题行编码损坏（正文正常） | QA | 本次核对 |
| 14 | 验收文件 §1–§4 的卡状态与计数为 QA 终验前快照，未逐卡更新到终验结果（§5 已记录终验 PASS） | Manager | 本次核对 |
| 15 | 本文件及以后的新增决策文档需随下一次授权提交入账 | Manager | — |

**需复核（卡已标完成，但本次未独立验证）**：TC-MGR-04（卡标「L112/L148 → OQ-45」，评审目录仍有 65 处 `OQ-37` 文本，需逐处确认均为合法引用）；TC-PD-RUN-01（部分截图仍为 11-12 版本，需确认是否已全部重截）。

**本次核对已关闭（不再列为开放）**：SP3 口径（§6 入账沿用 CANCELLED）；`pd-run\wireframe.md` L64 已改为「复核期释放槽位 H-1」；任务卡文件头已非 DRAFT；TC-MGR-03 解释注已在 `docs\adr\0007…` L33；`sensitiveContextActive` 已改为按任务 Set；fake DSH 隔离复跑 4/4；`permission-pep/index.js` 已按任务拆分提交。

## 7. 接管步骤

### 7.1 先读（按顺序）

1. 本文件；
2. `R\decisions\decision-log-2026-11-13.md`（§0 规则、§1 决策、§5 版本锁、§6 补充）；
3. `R\decisions\acceptance-2026-11-13.md` §4–§5 与 `R\qa\final-acceptance.md` §1；
4. `R\decisions\task-cards-2026-11-13.md`（看主责与完成标准）；
5. 需要追溯时再读 `R\decision-log.md` §K–§L 与 `R\decisions\adopted-decisions.md` §7。

### 7.2 复验（只读，PowerShell）

```powershell
$env:PATH = 'C:\Program Files\nodejs;' + $env:PATH
Set-Location -LiteralPath 'E:\work\deepseek harness'
git status -sb; git log -8 --oneline
Set-Location governance
& 'C:\Program Files\nodejs\node.exe' .\node_modules\typescript\bin\tsc --noEmit
& 'C:\Program Files\nodejs\node.exe' --import tsx --test test/*.test.mjs   # 期望 118/118（含并行未提交测试时以实际为准）
& 'C:\Program Files\nodejs\node.exe' --import tsx scripts/assert-dsh-version.mjs   # 即 npm run test:dsh-version
Set-Location ..\node-agent
& 'C:\Program Files\nodejs\node.exe' --test test/*.test.mjs                 # 期望 51/51
```

governance 的 PG 测试使用内嵌 PostgreSQL，会在 `governance\` 下生成 `.pgdata-test-*` 目录，属测试残留。

### 7.3 入账格式

- **新决策**：追加到 `decision-log-2026-11-13.md`（或按日期新建 `decision-log-YYYY-MM-DD.md`），沿用 D-x 表格：问题 / 选项 / 推荐 / 影响 / 是否改已批准文件 / 状态（Human 未确认前写 PROPOSED，不得写 CONFIRMED）。
- **新任务卡**：插入 `task-cards-2026-11-13.md` 对应分组，沿用 `### TC-<模块>-NN 标题` + 主责 / 依据 / 内容 / 不做 / 完成标准 / 估算；先备份为 `.bak-YYYYMMDD-<标记>`。
- **验收**：在 `acceptance-YYYY-MM-DD.md` 追加新节（沿用 §4 结构：时间与范围、测试命令与结果、状态有变化的卡、仍开放项、合计），只读核对，不改项目文件。
- **提交**：人类明确授权后，按任务拆分，混改文件按 hunk 拆分；提交说明用简体中文并含 `NOT RUN:` 行；提交前跑相关测试；不 push。

## 8. 更正（2026-11-13 13:50，UTC+8）

- §6 第 12、13 项撤销：按字节核对，`task-cards-2026-11-13.md` 的 TC-RUN-09 行与 `qa\final-acceptance.md` 标题行均为合法 UTF-8（与 `6a7b208` 提交内容一致），此前所见「乱码」是 PowerShell 控制台按 GBK 显示所致，文件本身无损。读取中文文件时先设 `[Console]::OutputEncoding=[Text.Encoding]::UTF8`，或用 `[IO.File]::ReadAllText(path, UTF8)`。
- §6 第 11、14 项已处理：decision-log-2026-11-13 §7 已入账「提交拆分」关闭与 Manager 接任；验收记录已追加 §6「终验后状态更新」。
- 总体计划见 `.tasks\review\project-plan-2026-11-13.md`。
