# EAAGP-003 权限与审计：QA 独立设计评审报告（TC-P1-CLOSE-QA-01，D-16）

- 评审：QA 模块执行器（Grok Bot），2026-11-14 01:30–01:50（UTC+8）。只读评审；本报告是唯一新建文件。
- 基线：分支 `feat/eaagp001-ontology-skill`，HEAD `1fa4a3ff6211d4fabd85d14860af8a21fa0ecde6`（开始与结束各核一次，均一致）。
- 口径：已入库内容以 HEAD 为准；工作区未提交内容单列（§5、§6）。
- **ARC-01 追加复核（10 个文件）和验收包核查都写在本报告 §5、§6。** EAAGP-001、002 的报告只引用本节，并补各自专属项。
- **结论：PASS-WITH-CONDITIONS**（条件见 §8）。

## 1. 方法与命令摘要

- `git -c core.autocrlf=false rev-parse HEAD` → `1fa4a3f…`（开始与结束各一次）。
- 哈希和字节检查用 Node v24.19.0（`C:\Program Files\nodejs\node.exe`）只读脚本，脚本放在 `%TEMP%`。逐文件做：SHA256、字节数、严格 UTF-8 解码、BOM、CR 数、U+FFFD、末尾 LF；备份是否逐字节等于现文前缀；HEAD blob（`git show HEAD:<path>`）是否为前缀或与备份相等。
- `git -c core.autocrlf=false diff --numstat HEAD` 和 `git -c core.autocrlf=true diff --numstat HEAD`（规范化换行后）分别统计删除行。
- 设计检查只在副本中运行，没有在仓库内运行。原因是 `manager-design-acceptance-check.py:203-204` 会改写 `manager-design-acceptance-results.json`。副本位于 `%TEMP%\qa01-tree-20261114\{wt,head}`：wt 为 robocopy 工作区，head 为 `git archive HEAD`。命令：`python -B …/manager-design-acceptance-check.py`，以及 `python -B …/run_validation.py --domain EAAGP-00x`。

## 2. 设计包与任务单（HEAD）

| 项 | 结果 | 证据 |
|---|---|---|
| 头部状态 | `task-order.md:5`「REVIEW（Manager 设计验收 CHANGES_REQUIRED…）」与 `:19`「CHANGES_REQUIRED（P1×4，P2×4）」是历史行，已被 §10 状态表 `:110`（2026-11-10「REVIEW（跨域门禁已关闭，待 Human 设计验收）」「SEC Manager 复跑 P1=0、P2=0」）取代 | `task-order.md:109-110` |
| 分层评审 | 未完成，`:57` 仍为 `[ ]` | `task-order.md:57` |
| 跨域评审 §10 | C-01～C-07 全部 PASS / DESIGN_ALIGNED，但不等于实施授权 | `../cross-domain-joint-review.md:216`、`:223`、`:232` |
| 决策日志范围 | 本次不冻结，仍为 REVIEW / DRAFT | `decision-log-2026-11-13.md:410`（HEAD） |

## 3. P1×4、P2×4 是否真的关闭（独立核实，未采信架构师结论）

原始问题清单在 `manager-design-acceptance.md:44-101`；§10 复审结论在 `:150-163`。

**副本复跑（HEAD 与工作区各一次）**

- `manager-design-acceptance-check.py`：HEAD 与 wt 中 MGR-SEC-01～07、09 共 8 项都是 PASS，`P1=0 P2=0`。
- MGR-SEC-08（INFO，相对链接检查）报 FAIL。原因是副本没有带上链接目标：wt 副本缺 `.tasks/approved/FOUR-DOMAIN-DESIGN-BASELINE.json`、`bundles/permission-pep/index.js`、`mcp-connectors/warehouse/server.py`。这三个文件在仓库中都存在且已跟踪（`Test-Path` 与 `git ls-files` 已核）。head 副本另有 docs 中文文件名因 tar 解包失败而缺失，属工具问题。
- 因为 MGR-SEC-08 失败，脚本在副本中的 overall 显示为 CHANGES_REQUIRED。它不属于 P1/P2。

**逐条核对**

| # | 编号 | QA 独立结论 | 证据（工作区行号；括号内为 HEAD 差异） |
|---|---|---|---|
| 1 | P1-01 / MGR-SEC-01 | 关闭 | `data-examples.json:93`「"status": "CONSUMED"」、`:98` consumedAt、`:99` actionExecutionId=execution_001；脚本输出 approvalStatus=CONSUMED / executionApprovalId=approval_001 |
| 2 | P1-02 / MGR-SEC-02 | 关闭 | `data-examples.json:95` rbrRoundId=rbr_round_001、`:124` approvalRequestId=approval_001；kind=release |
| 3 | P1-03 / MGR-SEC-03 | 关闭 | `data-examples.json:191`「"usedRuns": 1」、`:205` quotaDelta.runs=1 |
| 4 | P1-04 / MGR-SEC-04 | 关闭 | `data-structures.md:179`「六段唯一键」、`:244`；`architecture-design-package.md:149`、`:186`。rg「七段」只剩历史或检查语境：`design-optimization-report.md:45`、`:81`，`manager-design-acceptance.md:70-75`、`:124`，`cross-domain-joint-review.txt:125`、`:131`、`:135`（架构师清单漏列此文件，不影响结论），检查脚本与结果 JSON |
| 5 | P2-05 / MGR-SEC-05 | **有条件关闭** | 注册表与 Schema 存在，`../validation/sec_scenarios.py:19` 读取它。**但 HEAD 中 003 的 DESIGN-E0 无法运行**，见 §4 |
| 6 | P2-06 / MGR-SEC-06 | 关闭 | `data-contracts.schema.json:260` state 枚举中没有 RECONCILED_*（HEAD 中在 `:195`）；`data-structures.md:162`、`:165`；`sequence-diagrams.md:270` |
| 7 | P2-07 / MGR-SEC-07 | 关闭 | `data-contracts.schema.json:130`「"resourceRef": {"$ref": "#/$defs/resourceRef"}」（HEAD 中在 `:122`） |
| 8 | P2-08 / MGR-SEC-09 | 关闭 | `sec_scenarios.py:458`、`:468`（unapproved-soc → EGRESS_DENIED）、`:545`、`:588` |

另核 `manager-design-acceptance-results.json`：HEAD 版 executedAt 为 2026-11-10T09:35:43+08:00，提交 `a51f879`；工作区版为 2026-11-12T10:30:53+08:00。两版 `:6-8` 都是 PASS / p1Failed=0 / p2Failed=0。

## 4. 新发现：HEAD 中 003 的 DESIGN-E0 回归（P2-05 相关）

- HEAD 副本运行 `run_validation.py --domain EAAGP-003`，退出码 1，抛出 `ValueError: ACTION_INVALID_CANONICAL`（`sec_scenarios.py:59` `load_registry`）。
- 原因：
  - 提交 `611a0b8`（2026-11-13 18:15:02 +0800）入库的 `action-registry.json` 新增了 4 个 `dsh.*` Action，即 `dsh.resource.register`、`dsh.resource.attest`、`dsh.resource.heartbeat`、`dsh.version.check`。
  - HEAD 中 `sec_scenarios.py:22` 的 `ACTION_PATTERN` 仍是 `^(ast|rbr|sec|mkt|fleet|run|kcx)\.`，不含 `dsh`。
  - 只有工作区未提交的 `sec_scenarios.py` 改动（`git diff`：+`|dsh`，以及 SEC-19 文案改为动态计数）能修复这个问题。
- 工作区副本结果：001 `schema=4/4 scenarios=14/14`、002 `4/4·13/13`、003 `4/4·22/22`，全部 overall=PASS。HEAD 副本中 001、002 均为 PASS，只有 003 崩溃。
- 影响：架构师在 `task-order.md:196`（未提交）和验收包 `:16` 写的「003 `4/4·22/22`」只在工作区成立，入库版本不成立。P2-05 的「参考模型从同一 JSON 加载」在 HEAD 中会启动失败。
- 处理建议：把 `sec_scenarios.py` 的工作区修复纳入下一批提交（须 li 授权），或在验收包中注明该依赖。

## 5. ARC-01 工作区追加复核（逐文件）

路径相对 `.tasks/review/`。「前缀」指备份逐字节等于现文前缀。

| 文件 | 现文 SHA256 / 字节 | 与申报一致 | 备份与链路 | 追加行 | 编码 |
|---|---|---|---|---|---|
| EAAGP-003/architecture-design-package.md | b9b6ad53…c0e7 / 28351 | ✅ | `.bak-20261114-p1close` = 978aa4f3…（24843 B）= **HEAD blob**；前缀 ✅ | L280–296（附加从第 280 行开始）✅ | 无 BOM、CR=0、无 FFFD、LF 结尾 ✅ |
| EAAGP-003/human-decision-checklist.md | ad39ee45…9cfa / 31845 | ✅ | `.bak-20261114-p1close` = dae57ead…（28946 B），前缀 ✅；**备份 ≠ HEAD blob**（353584ec…/28652）：备份去掉 CR 后与 HEAD 完全相等 | L332–342 ✅；追加段 CR=0 | ⚠ 全文含 294 个 CRLF（L1–282、L306–317，属既有工作区换行），追加段为 LF；无 BOM、无 FFFD、LF 结尾。`autocrlf=true` numstat +11/−0 |
| EAAGP-002/task-order.md | 326a3840…1152 / 13183 | ✅ | `.bak-20261114-p1close` = 174d1d79…（9251 B）= **HEAD blob**；前缀 ✅ | L109–137 ✅ | ✅ |
| EAAGP-003/task-order.md | d567d134…7fca / 30044 | ✅ | `.bak-20261114-p1close` = f566cb31…（21106 B）= **HEAD blob**；前缀 ✅ | L177–225 ✅ | ✅ |
| EAAGP-001/task-order.md | 942ef12c…14c4 / 19012 | ✅ | `.bak-20261114-p1close-2` = 87387adb…（17074 B，151 行），前缀 ✅；`.bak-20261114-p1close` = a576fe50…（12641 B，124 行），前缀 ✅；HEAD = 58389b55…（10424 B，113 行） | 见下注 | ⚠ L1–113 为 CRLF（113 个），L114 起为 LF；无 BOM、无 FFFD、LF 结尾。`autocrlf=true` numstat +48/−0 |
| EAAGP-001/tc-d3-arc-01-v21-diff-2026-11-13.md | 3c83e642…c6f6 / 22360 | ✅ | 未跟踪（不在 HEAD）；`.bak-20261114-p1close` = 6fc28fcf…（19746 B），前缀 ✅ | L132–151 ✅ | ✅ |
| EAAGP-003/arc-draft-003-h12-diff-2026-11-13.md | 09ae3932…1fd9 / 43112 | ✅ | `.bak-20261114-p1close` = c2f5fde9…（40935 B）= **HEAD blob**；前缀 ✅ | L293–304 ✅ | ⚠ 全文含 U+FFFD，位于 **L286（HEAD 既有内容，「d[U+FFFD]×2库」）**，不在追加段；其余 ✅ |
| EAAGP-004-v2/architect/immediate-termination.md | da857f74…3468 / 31103 | ✅ | 链路见下注，各级前缀均 ✅ | L328–329、L330–336、L337–347 | ✅ |
| EAAGP-004-v2/decisions/adopted-decisions.md | 92860548…b7b7 / 12232 | ✅ | 实际备份名为 **`.bak-20261114-p1close3`** = d6d63811…（11014 B）= **HEAD blob**；HEAD 是现文前缀 ✅ | L99–107（98→107 行）✅ | ✅ |
| EAAGP-004-v2/acceptance-pack-001-003-2026-11-14.md | afa0dc35…3532 / 43039 / 154 行 | ✅ | 未跟踪；`.bak-20261114-p1close` = 2bc2c202…（16183 B，65 行），前缀 ✅；`.bak-20261114-p1close4` = dbaf66b6…（37493 B，146 行），前缀 ✅ | L66–146、L147–154 ✅ | ✅ |

**EAAGP-001/task-order.md 链路注（与申报不符）**

- 申报说 `.bak-20261114-p1close`（a576fe50）「含有未提交的 ARC-01 注（L125–151）」，实际不是这样。
- 实测分三段：
  - a576fe50 = HEAD（CRLF 检出）加 **L114–124**，即 2026-11-13 的「追加注（TC-D3-ARC-01）」，共 11 行，未提交。
  - **L125–151** 是 p1close 第一轮「当前有效状态」，在 a576fe50 之后追加，形成 87387adb。
  - **L152–161** 是第二轮更新注，形成现文。
- 三段相对 HEAD 合计 +48 行，与规范化 numstat 一致。没有原地改写。

**immediate-termination.md 链路注（备份文件名与申报相反）**

- 实测链路：
  - HEAD da1124c4（24154 B，327 行）= `.bak-20261114-mgr04`
  - 追加 L328–329，得到 afc0c1d3（24921 B）= **`.bak-20261114-p1close3`**
  - 追加 L330–336，得到 65031af4（26878 B）= **`.bak-20261114-p1close4`**
  - 追加 L337–347，得到现文 da857f74
- 申报写的是「65031af4 = .bak-p1close3」，与实测不符。按惯例，备份保存的是写入前的版本，所以内容链路本身成立，只是申报的文件名对错了位置。
- 各级都是逐字节前缀，没有原地改写。`numstat` 为 +20/−0。

**decision-log（参照）**

- HEAD 90dea1fe（41222 B，427 行）= `.bak-20261114-mgr04`。
- 追加 L428–444，得到 0c301b53 = `.bak-20261114-mgr05`。
- 01:32 再追加 L445–473（「Manager 裁定补登 2026-11-14 01:30」），得到现文 e548853d…7af7（49026 B）。
- 各级都是前缀，CR=0。**该文件在本次评审期间有新增内容**，见 §7。

## 6. 内容核查

### 6.1 引用核实

- `decision-log-2026-11-13.md:281`（HEAD）「一期不新增 OFFLINE_HALTED；TERMINATED_PARTIAL 是标志不是状态；TERMINATED_UNCERTAIN 一期不写入」✅
- `:412-421`（HEAD，入账提交 `b7d5de4`，2026-11-13 23:29:51 +0800）✅：`:421` 只替换 :281 中的该分句，改为「TERMINATED_UNCERTAIN 一期写入（方案 3）」。
- 「adopted-decisions §6 :144-148」这一说法**不成立**：`adopted-decisions.md` 全文只有 107 行。§6「SP3 强杀后的终止码：一期沿用 CANCELLED」实际在 **`decision-log-2026-11-13.md:144-148`**（HEAD）。各条注引用的都是 decision-log :144-148，所以注本身正确；不准确的是任务简报的转述。
- SEC-03 首次提交：`git log --diff-filter=A` → `21591e0 2026-11-13 18:26:11 +0800` ✅。其后依次是 `2689d49`、`dd1cbb4`、`65d2f6f`。`611a0b8` 没有改过该文件（`show --stat` 为空），001 task-order:150 的旧写法已由 :159 更正 ✅。
- `action-registry.json` 与 `sec-03-reconcile-2026-11-13.md` 中检索 `manifest`、`riskLevel`、`executorRef`、`reviewTiming`，HEAD 和工作区均为 **0 命中** ✅。sec-03 在 HEAD 中共 448 行 ✅。
- C-04「10s+10s+30s=50s」✅：
  - `node-agent/node-agent.mjs:51` `TERMINATION_GRACE_MS … ?? 10000`
  - `:53` `SP1_STOP_GRACE_MS … ?? 10000`
  - `governance/src/task-run-review.ts:53` `TERMINATION_EVIDENCE_DEADLINE_MS = 30_000`
  - 代码中没有 45s 常量。
- 代码引用：
  - `governance/src/task-run-state.ts:63` 含 `'ATTESTATION_EXPIRED_TIMELINESS', 'LEASE_EXPIRED'`，HEAD 同为 :63 ✅。现文 58fad137…77bc / 5647 B，**工作区为 ` M`（未入库）**，改动只是在 :84 以后新增 `SYSTEM_SWEEP_ONLY_TRANSITIONS`。
  - `governance/src/task-run-late-report.ts:16` `OFFLINE_LEASE_SWEEP_REASON = 'LEASE_EXPIRED'` ✅。现文 a1d27476…8b43 / 4655 B，**未跟踪（`??`，未入库）**。
  - `task-run-state.ts:31-34` 的边（RUNNING/AWAITING_REVIEW/DISPATCHING → TERMINATION_REQUESTED；TERMINATED_UNCERTAIN ← TERMINATING）在 HEAD 中已存在 ✅。
- `fleet-v1.ts:148`「UPDATE node SET last_seen」在 HEAD 中为 :148 ✅，工作区漂移到 :149。

### 6.2 是否替 li 下结论

1. 绝大多数注只写「被取代」或「待 li 定」。验收包 78 个 `[ ]` 全部未勾选，0 个 `[x]`。每条都写了依据，没有依据时写「架构师无建议值、待 li 定」。决策人和日期栏都写「由 li 填写，架构师不代填」✅。
2. ⚠ `adopted-decisions.md:106`「`TERMINATED_UNCERTAIN` 一期**只用于** OQ-52 Q4 的节点离线／Lease 到期路径」超出了入账原文：decision-log :421 没有写「只用于」。该句还与同批注的说法矛盾：
   - `architecture-design-package.md:296` 和验收包 `:45` 把「30s 证据截止到期未回传是否也写 TERMINATED_UNCERTAIN」列为待 li 定。
   - 验收包 `:76` 的建议值也让 30s 截止后落 TERMINATED_UNCERTAIN。

   建议追加一条更正注，把「只用于」改为「至少用于……，其他路径待 li 定」。
3. ⚠ `human-decision-checklist.md:338`「由本条按入账口径闭合」和 `arc-draft-003-h12-diff:301`「由此闭合」：依据是 decision-log :421（li 更正已入账），可以接受。但离线判定和触发范围仍待 li 定（同文件 :342、arc-draft :303），所以「闭合」只指终态写法这一项。
4. ⚠ 多处建议值用了「Manager 2026-11-14 00:22 处理意见」：验收包 `:74`、`:76`、`:136`、`:146`，immediate-termination `:336`，arc-draft `:303`，001 task-order `:160-161`，tc-d3 diff `:150-151`。各处都写明是「Manager 转述，不是 li 已确认」✅。但决策日志里**检索不到 00:22 的书面记录**（`rg "00:22" decisions/` 为 0），只在验收包和 immediate-termination 中出现，**仅某模块转述**。其中「一期按 `node.last_seen` 超过 300s 判离线」与以下两处不一致：
   - 实现 `governance/src/task-run-offline-sweep.ts:62-84`（未跟踪）的默认判定是：只认任务级 policy_lease；最晚 Lease 已到期；`GREATEST(node.last_seen, runtime_instance.last_heartbeat) < lease_expires_at`，没有 300s 常量。该文件 :19 自己标注「待 li 拍板第 1–2 项」。
   - decision-log 新增的 `:467`（B6，Manager）「候选判定与离线阈值待 li 定……一期不签发任务级 Lease，实际基本不会收口」。

### 6.3 实现与设计口径不一致（列出，不下结论）

| # | 不一致 | 证据 |
|---|---|---|
| a | 方案页写「放宽 `requestTermination` 的状态限制」，实现**没有放宽**：人工入口仍只接受 AWAITING_REVIEW，改为单独的系统 sweep 加 sweep 专用边 | 方案页 `arc-draft-oq-offline-lease-expiry-2026-11-13.md:51`；`task-run-review.ts:708-709`「TERMINATION_NOT_APPLICABLE_IN_STATE」；`task-run-state.ts:84-108`（未提交）`SYSTEM_SWEEP_ONLY_TRANSITIONS`；`task-run-offline-sweep.ts:12-13`。注意：任务简报写的「arc-draft :51」实际指**方案页** :51，`arc-draft-003-h12-diff:51` 不含此句。decision-log `:466`（B5，01:30 补登，未提交）已写明「本条取代」该句 |
| b | Q3 原因码 `LEASE_EXPIRED`：本轮开始时只在 immediate-termination `:347` 出现（Manager 裁定，不是 li 确认），验收包 `:152` 待 li 勾选；decision-log :421 未写原因码 | immediate-termination `:347`；验收包 `:152`；decision-log `:462`（B1，01:30 补登，未提交） |
| c | 同步注写「CANCEL_REQUESTED 进入终止链的边和迟到证据事件一期未实现」。对 HEAD 成立；但工作区已有 RUN-01 的未提交实现，QA 已复验 PASS | `architecture-design-package.md:293`、`human-decision-checklist.md:341`；`task-run-state.ts:91`（未提交）；`task-run-offline-sweep.ts`、`task-run-late-report.ts`（未跟踪） |
| d | 离线判定：Manager 00:22 写「last_seen 超过 300s」，实现写「Lease 到期后无心跳」，B6 写「待 li 定」 | 见 6.2 第 4 条 |
| e | 「Q1–Q3」编号歧义：decision-log :299 写「OQ-52 Q1–Q4 待 li 勾选」，:415 的「Q1–Q3」内容却是 CANCELLED 范围，与方案页 §6 第 1–3 题不同。架构师的读法是「两者不是同一组」，并列为待 li 定 | decision-log `:299`、`:415`；方案页 `:65-74` |
| f | `task-order.md:196`（未提交）说副本中 MGR-SEC-08 失败是因为缺 `docs/`、`governance/`。QA 复跑中真正缺的是 `.tasks/approved/`、`bundles/`、`mcp-connectors/`，属表述不精确 | 本报告 §3 |
| g | 验收包 `:55` 写 checklist「第 1–294 行……CRLF」，实测 CRLF 为 **L1–282 和 L306–317**（合计 294 行）。001 task-order L1–113 和 002 adr-contract-drafts L1–20 与包中所写一致。另外 `core.autocrlf=true` 来自系统级 `C:/Program Files/Git/etc/gitconfig`，不是仓库配置 | 本报告 §5；`git config --show-origin` |
| h | 003 task-order `:201-206` 的 schema 证据行号（`:129-130`、`:260`）取自工作区（T4-CGATE 未提交改动）。HEAD 中对应行是 :122 和 :195。架构师在 `:225` 已说明 | `git show HEAD:…schema.json` |

## 7. 评审期间的基线变化

- 01:32（UTC+8）Manager 在 decision-log 追加了 L445–473「Manager 裁定补登 2026-11-14 01:30」，未提交，备份为 `.bak-20261114-mgr05` = 0c301b53。内容：
  - A：TC-SEC-08。
  - B1–B7：RUN-01 Q3–Q7 的书面记录，全部标为「Manager 裁定，不是 li 确认」。
- 因此任务简报中「Q3–Q7 只有 Q4 有书面记录」已经过时：现在 Q3/Q5/Q6/Q7 都有 Manager 书面记录，但未入库；Q1–Q2（离线判定）明确待 li 定。
- 本报告的 ARC-01 文件哈希不受这次追加影响。

## 8. 结论与条件

**PASS-WITH-CONDITIONS。**

- 已成立的部分：
  - P1×4、P2×4 在设计内容层面已关闭。HEAD 和工作区两份副本的 Manager 检查都是 P1=0、P2=0。
  - ARC-01 的 10 个追加文件：哈希和字节数全部与申报一致；全部只追加，没有原地改写；追加段无 BOM、无 CR、无 FFFD，以 LF 结尾。
- 需要满足的条件：
  1. HEAD 中 003 的 DESIGN-E0 崩溃（§4）。需要把 `sec_scenarios.py` 的 `dsh` 修复纳入提交，或在验收包中注明「22/22 依赖未提交修复」。由 Manager 安排，li 授权提交。
  2. `adopted-decisions.md:106` 的「只用于」越出入账口径（§6.2 第 2 条）。由架构师追加更正注。
  3. Manager 00:22 的处理意见在决策日志中没有书面记录，且离线判定与实现及 B6 不一致（§6.2 第 4 条、§6.3 d）。需要 Manager 补登或撤回，并由 li 在验收包 :74、:153 定口径。
  4. 两处申报与实测不符，内容链路本身成立：immediate-termination 备份名对调；001 task-order 中 a576fe50 的追加段是 L114–124，不是 L125–151。
  5. 混合换行（checklist、001 task-order）和 arc-draft L286 的既有 U+FFFD，都需在提交前处理或经 li 接受（验收包 :55）。验收包 :55 中的行号区间需更正。
- 仍未闭合（不属本卡）：
  - Security/Developer 评审（`task-order.md:57`）。
  - Human 目标设计验收（TC-D3-MGR-06）。
  - OQ-52 方案页 §6 第 1–3 题与 Q4 触发范围。
  - H-SEC 空白参数。
  - 003 平台 CA 同步（decision-log :391-401 与 checklist :217-241）。
  - T4-CGATE 增量是否纳入基线。
  - 本报告和三份 qa-review-report 都未提交。

---

## 2026-11-19 更正注（Manager，只追加，不改写上文）

- **提交状态已变化**：上文 §2 的「未跟踪」与 §5 L178 的「都未提交」，在 2026-11-19 已不成立。`EAAGP-001/qa-review-report.md`、`EAAGP-002/qa-review-report.md`、`EAAGP-003/qa-review-report.md`、`EAAGP-002/task-order.md`、`EAAGP-002/tc-d3-arc-02-v21-diff-2026-11-13.md` 均已随提交 `fe4f5f2`（`docs(review): 提交 QA/Dev 评审报告与 T4-* 任务单`）入库，工作区干净。
- **U+FFFD 处理**：§5 表格 L73 引文中的 2 个 U+FFFD（原样复述 `arc-draft-003-h12-diff-2026-11-13.md` L286 的既有乱码「d??库」）已改为文字转义 `d[U+FFFD]×2库`。本报告 U+FFFD 计数 2 → 0；无 BOM、CR=0、LF 结尾保持。
- **源文件现状**：`arc-draft-003-h12-diff-2026-11-13.md` 现文 U+FFFD=0（2026-11-19 复核；该文件 L292 已有同类更正注，说明 L286 的「仓库」写入时损坏为 `d` 加两个替换符）。因此上文 L170「arc-draft L286 的既有 U+FFFD 需在提交前处理」已由该文件自身的更正注闭合，不再另行动作。
- 除上述两处，本报告正文未改动；统计口径与结论不受影响。
