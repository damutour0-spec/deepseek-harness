# TC-P1-CLOSE-QA-07 文档追加独立复验（2026-11-14）

- 执行：QA 执行器（只读）；现场时间 2026-11-14 02:09–02:17（UTC+8）
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`
- HEAD：开始、结束均为 `1fa4a3ff6211d4fabd85d14860af8a21fa0ecde6`，未变
- 只读：未修改任何被审文件；未执行 add/commit/push/fetch/stash/reset/checkout/worktree；git 一律 `-c core.autocrlf=false`；只新建本报告
- 路径：未注明前缀的，都相对 `.tasks/review/`
- 「Manager 01:47 更正」「Manager 00:22 处理意见」在 `decisions/decision-log-2026-11-13.md` 中检索为 0 命中，属**仅 Manager 转述**；本报告不把它们当作已批准

## 结论

| 部分 | 结论 |
|---|---|
| A. MGR-04 收口（mgr06） | **PASS**（2 条非阻断注记 NA-1、NA-2） |
| B. ARC-02（arc02） | **PASS** |
| C. DSH-01 附注（dsh01） | **PASS**（1 条说明 NC-1：附注本身不含「22/22」，该依赖写在验收包 L174） |
| 总体 | **PASS**（内容层面）。提交须满足 §6 的前置条件 P-1～P-3 |

- 10 个文件的现文哈希、字节数、备份链全部与申报一致；全部是对备份的逐字节纯追加；严格 UTF-8、无 BOM、追加段无 CR、无新增 U+FFFD、以 LF 结尾；追加行号全部与申报一致。
- 抽查的引用行号全部成立；没有发现替 li 下结论，「待 li 定」「Manager 裁定」「Manager 转述」三类口径区分清楚。
- TC-MGR-04 可以关闭：QA-04 的 C1（N1）、C2（N5）与 N2 均已按原意处置。

## 1. 哈希与编码核对（全部一致）

| # | 文件 | 现文 sha256 / 字节 / 行 | 备份（后缀）sha256 / 字节 / 行 | 前缀 | 追加 | CR（全文/追加段） | U+FFFD（全文/追加段） |
|---|---|---|---|---|---|---|---|
| 1 | `EAAGP-004-v2/decisions/decision-log-2026-11-13.md` | `d052ab7f036a412093ce3f75e565dba23941e7916d3d7a2af77afb416a895070` / 52549 / 502 | mgr06 `e548853df0267fd9954a55cc4055e94b02e06f15cb2e0616098905c0c8327af7` / 49026 / 473 | 是 | L474–502 | 0/0 | 0/0 |
| 2 | `EAAGP-004-v2/decisions/task-cards-2026-11-13.md` | `2b5c98a8d15cc623d64a899542d4afca4cc029406c5efacbc5f4547b3663541f` / 17267 / 281 | mgr06 `99e4774c309df42e41d33f31fca89c2cdcbaaeb08bcae15aa4adc1ed1de18bbb` / 16631 / 279 | 是 | L280–281 | 0/0 | 0/0 |
| 3 | `EAAGP-004-v2/architect/immediate-termination.md` | `bc477f6786ed9e1e1b31f50d4402a810c20e5bf643af5893d04a186ec1a38cdf` / 33510 / 358 | arc02 `da857f746aaeda7d4f5c072cb573ccafe198980170361f35628ed85c43468082` / 31103 / 347 | 是 | L348–358 | 0/0 | 0/0 |
| 4 | `EAAGP-003/arc-draft-003-h12-diff-2026-11-13.md` | `9212862224d9df07c3b18f6aa713c873cddf087919edde93a6dd9e1963a42e83` / 45265 / 314 | arc02 `09ae39326fb8878445290130dd364683dc7775b6eddfecfb484686f3729d1fd9` / 43112 / 304 | 是 | L305–314 | 0/0 | **2**/0（既有，均在 L286，HEAD 原有，:290 已有勘误） |
| 5 | `EAAGP-001/task-order.md` | `52f53fb2b423168fa7f80f8011f73f5a70db7070f6c1d5e1301f16086a359625` / 19869 / 168 | arc02 `942ef12c136f90079cc18f8a916b33a3fad252f5823e7cd0afcf1a03d7b514c4` / 19012 / 161 | 是 | L162–168 | **113**/0（既有，L1–113 行尾 CRLF） | 0/0 |
| 6 | `EAAGP-001/tc-d3-arc-01-v21-diff-2026-11-13.md`（未跟踪） | `3dd3b66f6d45b2edcd81e41a067e5ab3addaa23ce8878e2883251dcbc16430f2` / 23212 / 158 | arc02 `3c83e642b15aa6951ae54fbfff26a8d225e8bf9562b1691c7ba760eb997ac6f6` / 22360 / 151 | 是 | L152–158 | 0/0 | 0/0 |
| 7 | `EAAGP-004-v2/decisions/adopted-decisions.md` | `4e67a5bac34ed0ed01b137606c12730eb80ab5ba09ede4fc984946a97eba0827` / 13641 / 115 | arc02 `92860548098fb0e07a67c9c60dbe87ae8759f778820a181b29e075551cbdb7b7` / 12232 / 107 | 是 | L108–115 | 0/0 | 0/0 |
| 8 | `EAAGP-004-v2/acceptance-pack-001-003-2026-11-14.md`（未跟踪） | `0be230749acb21febe35b9f7139dc760cdb6753f4ec385367fd995701b43661e` / 49156 / 178 | arc02 `afa0dc359055a0c2d200ee2918d5f9e9bdf251d3f04d16a3a6f7dc3683a03532` / 43039 / 154 | 是 | L155–178 | 0/0 | 0/0 |
| 9 | `EAAGP-003/architecture-design-package.md` | `df98bd646e9ff859080f58cdbb415499b7d0b0b1e2c9e7a4c43055af1f989054` / 28819 / 300 | dsh01 `b9b6ad53bb587209a609526495c78f61035ca305bcbea067526f2ef02bb3c0e7` / 28351 / 296 | 是 | L297–300 | 0/0 | 0/0 |
| 10 | `EAAGP-003/human-decision-checklist.md` | `5b6d1f7fb3bb824df431df532acf7a72680da4f7dc4db8f1b915fe9f7f144222` / 32322 / 346 | dsh01 `ad39ee452a640f7545b57058d01a7dc71f89b4fdcb8ae740dbc0033f41b59cfa` / 31845 / 342 | 是 | L343–346 | **294**/0（既有，行尾 CRLF 在 L1–282、L306–317） | 0/0 |

- 全部严格 UTF-8 解码通过、无 BOM、末字节为 LF。
- 备份链：各备份哈希等于此前 QA 已复验的版本（`EAAGP-003/qa-review-report.md:67-76`；`EAAGP-001/qa-review-report.md:23`、`:39`；`qa/mgr04-close-reverify-2026-11-14.md:191`）。备份之前的内容不在本卡复审范围。
- 对 HEAD 的 numstat（`git diff HEAD --numstat`）：decision-log 75/0、task-cards 18/0、immediate-termination 31/0、arc-draft 22/0、adopted 17/0、architecture-design-package 21/0，删除均为 0。
- #5、#10 的 numstat 为 168/113、309/294，是检出 CRLF 造成的整行噪声，不是改写：HEAD blob 为纯 LF（CR=0）；工作区去掉 CR 后，HEAD blob 是其逐字符前缀；加 `--ignore-cr-at-eol` 后为 55/0、15/0。`core.autocrlf=true` 来自 `C:/Program Files/Git/etc/gitconfig`（系统级）。
- #6、#8 是未跟踪的新文件，提交时为整文件新增。

## 2. A. MGR-04 收口条件

### 2.1 N2（decision-log L481–487）：属实

逐条对照 `qa/run01-reverify-2026-11-14.md` §6.2（L136–151，sha256 `4c1d5c62…ff5b`）：

| L | 写法 | §6.2 证据 | 判定 |
|---|---|---|---|
| 481 | 鉴权与 AUTO ttl-sweep 一致 | :14「端点鉴权……与 Manager 转述的裁定一致」；§6.2 表 | ✓ |
| 482 | 未认证 401 `UNAUTHORIZED` | :140 | ✓ |
| 483 | 节点、服务身份 403，码名 `RUN_SWEEP_HUMAN_ONLY` / `AUTOMATION_HUMAN_ONLY` | :141–142 | ✓ |
| 484 | 允许 `admin` / `automation-operator` | :143 | ✓ |
| 485 | `singleTenant` 确定租户，忽略请求体 tenantId | :145 | ✓ |
| 486 | 更严：缺 userId 401；所有 401/403 写 `authz_log`；忽略请求体 `now`（ttl-sweep 接受 `input.now`），按裁定有意不同 | :144、:146、:147 | ✓ |
| 487 | 依据 §6.2 与 :14 | 两处存在 | ✓ |

### 2.2 TC-MGR-04 关闭记录（L489–502）

- L477 引用的 QA-04 报告哈希 `ccc1892af3a13891caa71f48966649df3a8acbee601a4c998789995a733f1e12` / 21918 B，与现场一致。
- L492 引用 :429–:444（00:24 裁定与执行）、:408、:444「有条件通过」，行号成立。
- **U4～U6 释义符合原意**：与 `qa/mgr04-residual-inventory-2026-11-14.md` §6（L310–312）逐字一致。
  - U4 = final-round/README.md:141「OQ-37.38/43」疑为笔误。现场 :141 原文为「P6 OQ-37.38/43 的引用是否已全部改为……」，成立。
  - U5 = immediate-termination.md:308、scheduling-and-capacity.md:289 等 14 处子主题归属，p6 仅为 proposed。
  - U6 = 斜杠简写 7 行，列举的 7 处与盘点一致。
  - 与 QA-04 报告 :17（C2）、:173（N5）使用的编号一致。
- **N5 遗留项全部转入后续卡 TC-MGR-07**，逐项对照 QA-04 :17：
  - scheduling:289 → L495
  - U4/U5/U6 → L496–498
  - L180 节号 → L499
  - OQ-42/43 → L500
  - immediate-termination L309/L310 → L501
  - 无遗漏。
- 抽查行号全部成立：
  - open-questions L136（OQ-43 RESOLVED Manager）、L150（OQ-42 RESOLVED Human）、L177/L178、L207/L208（OPEN）、L180（「以 §5.1 表为准」）、§7.2 在 L235、§7.3 在 L254。
  - immediate-termination L308（OQ-37 协作取消）、L309（OQ-38 高风险离线策略）、L310（OQ-43 终止宽限）。
  - scheduling-and-capacity :289（OQ-37 高风险专用资源池）。
- L502 写明「不代替提交授权」。
- **NA-1（非阻断）**：TC-MGR-07 目前只在 decision-log L494 与 task-cards L281 出现（`rg --hidden "TC-MGR-07" .tasks` 只有这 2 处），task-cards 中没有卡体（主责、完成标准）。建议 Manager 以后追加登记卡体。

### 2.3 N1（task-cards L280–281）

- :133 原行未改，仍为 HEAD 原文「✅ 已完成（L112/L148 → OQ-45）」。numstat 删除为 0；备份 `99e4774c…` 是现文的逐字节前缀。
- L281 将其读作「有条件通过（见 decision-log :444），关闭见 decision-log L489–L502」，并写明实际范围是 OQ-36～41 → OQ-44～49（:429–:444）、遗留项转入 TC-MGR-07。与 QA-04 C1 的要求一致 ✓。

### 2.4 TC-RUN-09b（task-cards L264–279，他卡追加）：可一并提交

- 纯追加：HEAD blob `81ccfec5…` 与 `.bak-20261113-run09b-card`（14882 B）的 git hash-object 相同；对 HEAD numstat 18/0，正好是 L264–279 的 16 行加 L280–281 的 2 行。
- 引用成立：
  - HEAD `governance/src/fleet-v1.ts:505-507` 是 `/api/v1/task-runs/:id/resume` 的 409 `PAUSE_NOT_SUPPORTED` 及其注释，message 与 L274 所写一致。
  - QA 报告 `EAAGP-004-v2/qa/run-09b-legacy-resume-reverify-2026-11-13.md` 已跟踪、存在。
  - 代码已入库：提交 `390e113`「TC-RUN-09b legacy /tasks/:id/resume returns 409」。
- **NA-2（非阻断，内容过时）**：
  - 之后的提交 `6f77d45`（2026-11-13 18:49 UTC+8，TC-RUN-10）已把旧 `/tasks` 路由统一改为 410。HEAD `governance/src/tasks.ts` 中 `/tasks/:id/resume` 现为 `gone(...)`，见 decision-log :323–324「原 09b 的 409 测试改为断言 410」。
  - L274「统一返回 409」作为当时的卡面记录是自洽的，但没有注明已被 TC-RUN-10 取代。
  - 建议以后在 task-cards 末尾追加一条取代注，不阻断本次提交。

## 3. B. ARC-02

- **#7 adopted-decisions L108–115**：已更正 :106「只用于」。
  - L114 指出该写法超出 decision-log :421；:421 原文只把 :281「一期不写入」改为「一期写入（方案 3）」，核实属实。
  - 改读为「至少用于……一期触发范围待 li 定」，并点名 30s 证据截止（OQ-51）路径待 li 定；B4（:465）写明「为 Manager 裁定，不是 li 确认」。
  - 引用的验收包 :76、:153 均存在，且未勾选。
  - 依据 `EAAGP-003/qa-review-report.md:127-131` 成立；其 :128 指向的 `architecture-design-package.md:296` 现场正是「30s 证据截止……一期是否也写入……本注不扩展」。
  - L115 所述 :105 → decision-log :144-148（SP3 一期记 `CANCELLED`）属实。
- **#8 验收包 L155–178**：
  - **离线判定**：L164 写「撤回这半句作为建议值的依据。离线判定改为『架构师无建议值、待 li 定』」；L168 写「只是 Manager 给 li 的建议，不是裁定」，并以 decision-log :467（B6「待 li 定」）为准。没有写成 Manager 裁定 ✓。
  - 旧版 :74 中「按 Manager 00:22 处理意见：`node.last_seen` 超过 300s 判离线」的原行仍在（只追加），已由 L164 更正；:153 原文已写「Manager 建议的……」，由 L166 确认不是裁定 ✓。:76「两段收口」更正为 B4 Manager 裁定，仍待 li 勾选 ✓。
  - **:55 CRLF 行号**：L173 改为 checklist **L1–282、L306–317**（共 294 行）。现场逐行实测一致；001 task-order L1–113 CRLF 也一致 ✓。
  - **003 task-order:196 勘误**：L175 写真正缺的链接目标为 `.tasks/approved/FOUR-DOMAIN-DESIGN-BASELINE.json`、`bundles/permission-pep/index.js`、`mcp-connectors/warehouse/server.py`，三者都在仓库中，属副本工具问题。与 `EAAGP-003/qa-review-report.md:32`、`:146`（§6.3 f）一致 ✓。
  - **L174「22/22 依赖未提交修复」属实**：
    - HEAD `validation/sec_scenarios.py:22` 为 `^(ast|rbr|sec|mkt|fleet|run|kcx)\.`，不含 dsh；工作区已加 `|dsh`。
    - HEAD `EAAGP-003/action-registry.json:164-167` 是 4 个 `dsh.*`，且 `611a0b8` 是 HEAD 的祖先。
    - `t4-cgate-delivery-report.md:20`、`qa-review-report.md:50-59` 成立。
    - 「box 副本复现」一句本卡未复跑，引用的是 QA 003 报告的结论。
  - L176「新边与迟到证据未实现只对 HEAD 成立」属实：`task-run-offline-sweep.ts`、`task-run-late-report.ts` 未跟踪；工作区 `task-run-state.ts:90` 有 `SYSTEM_SWEEP_ONLY_TRANSITIONS`。
  - L177 中 U+FFFD 在 arc-draft :286、勘误在 :290，实测成立。
  - L178 引用 002 qa-review-report :26、:36 成立。
- **#3、#4（immediate-termination L348–358、arc-draft L305–314）**：
  - 被更正行 IT :333、:336、:267、arc-draft :296、:303 原文与注中所引一致。
  - IT L357 称 :338–347 不含 00:22 或 300s，rg 实测 0 命中 ✓；:347 的 `LEASE_EXPIRED` 对应 decision-log :462（B1）✓。
  - `task-run-offline-sweep.ts:62-84` 默认判定的描述（:63 自标「待 li 拍板第 1–2 项」、:82、:84）逐字成立；全文没有 `300` 常量 ✓。
  - 「00:22 无书面记录」由 decision-log rg 0 命中印证；所引 `EAAGP-003/qa-review-report.md:133`、`EAAGP-001/qa-review-report.md:77` 成立。
- **#5、#6（001 task-order L162–168、tc-d3 L152–158）**：所引 :155/:160/:161 与 :135/:150/:151 均引用「Manager 00:22 处理意见」，内容是签批卡以验收包代替、DRAFT 纳入基线，不涉及离线判定，与注中所写一致 ✓。

## 4. C. DSH-01 附注

- #9 L297–300、#10 L343–346：把 :293、:341「新边和迟到证据未实现」限定为仅对 HEAD 成立。
  - 指向的 RUN-01 文件都是未跟踪状态，「待 li 授权提交」属实。
  - 引用的验收包「更正与勘误」二-4（:176）现场成立 ✓。
- #10 的追加段无 CR；既有 CRLF 在 L1–282、L306–317，与申报一致 ✓。
- **NC-1（说明）**：本批 DSH-01 附注没有写「22/22 依赖未提交修复」。两份文件全文都没有「22/22」的说法（rg 0 命中），所以无需补注。该依赖已如实写在验收包 L174（B 部分），003 task-order:196 的同类说法由验收包 L175 覆盖。卡面「附注写 22/22 依赖」的描述与现场不符，但不构成缺陷。
- 范围外现场：另有 `EAAGP-002/data-contracts.schema.json.bak-20261114-dsh01`、`validation/ast_scenarios.py.bak-20261114-dsh01`，对应文件为 ` M`，属于 dsh 代码修复卡，本卡未审。

## 5. 互相引用的依赖

- task-cards L281 → decision-log L489–502。
- adopted L114 → 验收包 :76、:153。
- 附注 #9、#10 → 验收包 :176。
- 001 task-order :160–161、tc-d3 :150–151 → 验收包与 tc-d3 差分（二者均未跟踪）。
- IT、arc-draft、验收包、adopted → decision-log :445–473（B1/B4/B6）。
- 多处 → 未跟踪的 QA 报告：
  - `EAAGP-001/002/003/qa-review-report.md`
  - `EAAGP-004-v2/qa/mgr04-close-reverify-2026-11-14.md`
  - `qa/mgr04-residual-inventory-2026-11-14.md`
  - `qa/run01-reverify-2026-11-14.md`
  - `qa/sec08-reverify-2026-11-14.md`（decision-log :458）
- 引用顺序为 A ≤ B ≤ C：B 引用 A 所在的 decision-log，C 引用 B 的验收包。

## 6. 提交分批建议（须 Manager 与 li 授权，QA 不提交）

- **批 1（文档收口，建议同批）**：
  - 本卡 10 个文件（A 2 个、B 6 个、C 2 个）。
  - 被引用的未跟踪 QA 报告（§5 所列）和本报告。
  - decision-log 整文件提交，含 mgr04 段与 01:30 补登，均已由 QA-04 复验。
  - task-cards 含 TC-RUN-09b 段。
  - 如果要拆分，只能按 A → B → C 的顺序先后提交，不能只交 C 或只交 B。
- **前置条件**：
  - P-1：#5、#10 工作区含检出 CRLF。提交时若用 `-c core.autocrlf=false` add，CRLF 会进入 blob，造成 113 行和 294 行整行改写。应让系统级 autocrlf=true 生效后再规范化为 LF，或先由 li 就验收包 :55「混合换行是否接受」作出决定。
  - P-2：#6、#8 为未跟踪的整文件，提交即整文件入库。其 L1 至备份末行的内容已由 `EAAGP-003/qa-review-report.md`（:72、:76）复验。
  - P-3：不提交 `*.bak-*` 备份和 `qa/evidence-*/tmp-tree`。
- **要等的**：
  - GW 的 A/B 两个文件（`gw/GW-D15-live-env-test-plan-2026-11-13.md`、`gw/GW-deploy-notes-2026-11-13.md`）：QA-06 的阻断条件 C1（「CA 切片 CA-7」没有出处）未解除，不能提交。
  - RUN-01 的 8 个代码文件：单独一批。批 1 中「仅对 HEAD 成立」类注释是带日期的记录，RUN-01 先入库也不会失真。
  - dsh 代码修复（`sec_scenarios.py`、`ast_scenarios.py`、`EAAGP-002/data-contracts.schema.json`、T4-CGATE 那批）：等 SEC 的 CGATE-01 盘点完成后另发卡。
  - 在此之前，验收包 :16 的 003「22/22」只在工作区成立，L174 已注明。
- **不替 li 下结论**：验收包 78+ 项勾选框全部为空，本报告不代勾选。

## 7. 不符与注记汇总

| 编号 | 级别 | 内容 |
|---|---|---|
| NA-1 | 非阻断 | TC-MGR-07 只有名字，没有卡体 |
| NA-2 | 非阻断 | TC-RUN-09b 的 409 已被 TC-RUN-10（`6f77d45`）的 410 取代，卡面未注 |
| NC-1 | 说明 | 「22/22 依赖」写在验收包 L174，不在 DSH-01 附注；卡面描述与现场不符 |
| — | 既有 | arc-draft L286 有 2 个 U+FFFD（HEAD 原有）；#5、#10 有检出 CRLF |

## 8. 现场变化与结束复核

- 结束时（02:16，UTC+8）HEAD 未变；10 个文件的哈希与字节数与开始时一致。
- 文件 mtime：A 两个文件 02:04:19；B 六个文件 01:55:48–01:55:50；C 两个文件 02:02:42。
- 复验期间 `qa/gw-d15-errata-check-2026-11-14.md`（14035 B，02:06:39）已生成，即 QA-06 报告，本卡未审。
- 写入前已确认本报告路径不存在；用 .NET 以绝对路径、`FileMode.CreateNew` 写入，UTF-8 无 BOM，LF，无 U+FFFD。
