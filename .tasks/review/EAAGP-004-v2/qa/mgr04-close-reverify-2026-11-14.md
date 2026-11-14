# TC-P1-CLOSE-QA-04 TC-MGR-04 遗留收口独立复验（2026-11-14）

- 执行：QA 执行器（只读）；现场时间 2026-11-14 01:53–02:05（UTC+8）
- 仓库：`E:\work\deepseek harness`，分支 `feat/eaagp001-ontology-skill`
- HEAD：开始 `1fa4a3ff6211d4fabd85d14860af8a21fa0ecde6`；结束复核见 §9
- 裁定依据：Manager 2026-11-14 00:24，已书面入账于 `decisions/decision-log-2026-11-13.md` L429–L444（裁定 1、裁定 2）。其中"恢复为 HEAD 后追加"和"36→44 … 41→49"两条均有书面记录，不是仅某模块转述。
- 本次只读：未修改任何被审文件，未执行 add/commit/push/fetch/stash/reset/checkout/worktree；git 均加 `-c core.autocrlf=false`；只新建了本报告。
- 路径：下文未注明前缀的，都相对 `.tasks/review/EAAGP-004-v2/`。

## 结论

**有条件 PASS。**

- mgr04 本次 5 个文件的追加：哈希、字节、备份链、只追加、编码全部与申报一致，行号引用抽查全部成立，新号映射正确，可以视为通过。
- **TC-MGR-04 可以关闭"OQ-36～41 撞号更名与批准记录同步"这一主体**，但须先满足两个条件：
  - C1：`decisions/task-cards-2026-11-13.md:133` 仍写「✅ 已完成（L112/L148 → OQ-45）」，与决策日志 :444「仍为有条件通过」矛盾，至今未更正（:442 已自认需要更正）。要关闭，Manager 需在决策日志追加关闭记录，并在 task-cards 用追加注写明完成范围（不改 :133 原行）。
  - C2：:441–:443 列出的遗留项（scheduling-and-capacity.md:289、U4/U5/U6、L180 节号、OQ-42/43 与 immediate-termination §11 L309/L310 撞号）需要在关闭记录里明确转为后续卡，不能随 TC-MGR-04 一起默认关闭。
- 01:30 补登（L445–L473）通过，但有一处轻微不符（N2：端点鉴权与 ttl-sweep 一致这一条没有写明），见 §6。

## 1. 现场哈希与备份链（全部与申报一致）

| 文件 | 现文 sha256 / 字节 | HEAD blob（sha256 / 字节） | 备份 |
|---|---|---|---|
| `OQ-closure-and-parallel-plan.md` | `ce9d63b6b48e94bd6b21b8a2922cb2dc2af3c9e4ad179577d61ada7a38e0707a` / 13290 | git `cd2bdc1d…`；`f0bf8a99b02bc964908a6050e7110f5ed2f397169e0bf98abdfe9283c8bfef4c` / 9270 | `.bak-20261114-mgr04` = `24b2087c5a22dca00b3c2bf04d32679724af6867de939ee401d48484411a2da3` / 9306（改写版，≠HEAD） |
| `open-questions.md` | `f078d82e746392c3b0602b8d47155d73eb61448ffe4ae1f35ab077b45bc1e133` / 35678 | git `1a16175c…`；`62eb81f9bff3acc6acb4b30f87b81d76891f405446dc3a1c342d361bfd7d2d98` / 29370 | `.bak-20261114-mgr04` = HEAD |
| `human-decision-card.md` | `d7cf538f3eb9e16d11e71bb3d8754bedfcc71ff9e5f2a52207e7e45bee79f49d` / 12262 | git `d11140eb…`；`00e2f3b46c8d5a6696c62c2337ed24b2d2ab15834c1d487d8ae5e557814393b6` / 11616 | `.bak-20261114-mgr04` = HEAD |
| `architect/immediate-termination.md` | `da857f746aaeda7d4f5c072cb573ccafe198980170361f35628ed85c43468082` / 31103 | git `da668841…`；`da1124c490aa614aff4460e1d0d242e453b8aff56a2fc981eff672e61284c284` / 24154 | `.bak-20261114-mgr04` = HEAD；`.bak-20261114-p1close3` = `afc0c1d37991318675bea840e9a4747b1e5b0a2989abe0855360ea328f733f85` / 24921；`.bak-20261114-p1close4` = `65031af4498a957371a8f291875cd26dbdf312796c0da5941b53b7414e9b06a7` / 26878 |
| `decisions/decision-log-2026-11-13.md` | `e548853df0267fd9954a55cc4055e94b02e06f15cb2e0616098905c0c8327af7` / 49026 | git `d89c1749…`（b7d5de4 入库，HEAD 最近一次改动该文件的提交）；`90dea1fe6cc8acac7b16e8d113df168216d1980426fa5915710b2ab676c45442` / 41222 | `.bak-20261114-mgr04` = HEAD；`.bak-20261114-mgr05` = `0c301b53b84d68c3ae9e6a9a057a1208e80ee91e99d0bb46585b95a9f6185887` / 44279 |

逐字节前缀检查（.NET `ReadAllBytes` 绝对路径；HEAD 用 `git cat-file blob` 取原始字节）：

- OQ-closure：HEAD blob 是现文的逐字节前缀 = **True**（前 9270 B = `f0bf8a99…`）。备份 `24b2087c…` 不是现文前缀（首个差异在第 1984 字节），这符合预期：备份保存的是被撤销的改写版。备份与现文的 diff 只有 L31、L48 两处（`**OQ-45**（旧号 OQ-37）` → `**OQ-37**`，即恢复）和 L144–L179 追加。
- open-questions：备份 = HEAD，是现文前缀 = True。
- human-decision-card：备份 = HEAD，是现文前缀 = True。
- immediate-termination：HEAD(`da1124c4`) ⊂ p1close3(`afc0c1d3`) ⊂ p1close4(`65031af4`) ⊂ 现文(`da857f74`)，逐级前缀全部 True。
- decision-log：HEAD(`90dea1fe`) ⊂ mgr05(`0c301b53`) ⊂ 现文(`e548853d`)，逐级前缀全部 True。

编码：上述 5 个现文、全部备份和 HEAD blob 都是严格 UTF-8，无 BOM，CR=0，以 LF 结尾，U+FFFD=0。

`git diff --numstat HEAD`（工作区对 HEAD）：

| 文件 | 增 | 删 | 与行号的一致性 |
|---|---|---|---|
| OQ-closure-and-parallel-plan.md | 36 | 0 | 179−143=36 ✓ |
| open-questions.md | 48 | 0 | 256−208=48 ✓ |
| human-decision-card.md | 2 | 0 | 122−120=2 ✓ |
| architect/immediate-termination.md | 20 | 0 | 347−327=20（mgr04 2 + p1close3 7 + p1close4 11）✓ |
| decisions/decision-log-2026-11-13.md | 46 | 0 | 473−427=46（mgr04 17 + mgr05 29）✓ |

## 2. human-decision-card.md L95/L97/L98/L99：不是原地修改（任务前提不成立）

- 实测 HEAD blob `00e2f3b4…`（11616 B）是现文的逐字节前缀，numstat 为 2/0。`git diff -U0 HEAD` 只有一个 hunk `@@ -120,0 +121,2 @@`（L121 空行 + L122 编号注）。
- **L95–L99 与 HEAD 逐字节相同，没有被原地标注新号**。原文仍是 `**OQ-36** 制品分发方式`、`**OQ-37** Session 执行位置`、`**OQ-38** 离线会话与立即终止`、`**OQ-39** 池级部署技术映射`、`**OQ-40** 启动可用性判定`。新号只出现在 L122 的追加注里。
- 因此**不存在违反 `decisions/adopted-decisions.md:62`「不直接改」的情况**。原地 diff 为空，无逐行 diff 可列。
- L122 注中新号正确性：L95–L99 所在的 §H（L83「任务模式（Session vs Event）决策」）都是 Manager 后加口径主题，与 `open-questions.md` §5.5 L160–L164 映射一一对应。OQ-36→44 ✓，OQ-37→45 ✓，OQ-38→46 ✓，OQ-39→47 ✓，OQ-40→48 ✓。该表没有 OQ-41 行，注里也没写 49 ✓。
- L114「强制清单边界见 OQ-36」对应 Architect OQ-36「强制/可选最终清单」（open-questions L171、L201）；L120「OQ-36～OQ-43」对应 §6.2 L201–L208 的 Architect 新增未决项。注中"按原号读"正确 ✓。
- 引用 `open-questions.md` L148（`OQ-45 | A. 只允许用户已注册 DSH 资源 | RESOLVED（Human）`）成立 ✓。
- 与此前盘点的关系：盘点认为唯一需要处置的是 :96（OQ-37→45）。实际的追加注覆盖了 :96，另外也把同表 :95、:97–:99 的读法写清楚，属于正确的补充，不是误改。

## 3. OQ-closure-and-parallel-plan.md §8（L144–L179）

- 恢复：符合裁定 2，现文前 9270 B 就是 HEAD blob ✓。§8 文中自述的 HEAD `cd2bdc1` 与 sha256 `f0bf8a99…`/9270 B 与实测一致 ✓。
- 行号对照表逐行抽查（行号为 HEAD 行号，现文前 143 行与 HEAD 相同）：

| 行 | 现场原文 | §8 有效编号 | 核对 |
|---|---|---|---|
| L17 | `**OQ-36** 制品分发 | 混合（池级预分发 + 按需兜底）` | OQ-44 | ✓ |
| L18 | `**OQ-39** 池级部署技术映射 | 扩展 RuntimeAssignment…` | OQ-47 | ✓ |
| L19 | `**OQ-40** 启动可用性判定 | 只要求用户当前资源可用…` | OQ-48 | ✓ |
| L20 | `**OQ-41** 会话版本解析 | Grant 固定版本…` | OQ-49 | ✓ |
| L31 | `**OQ-37** | Session 执行位置 | A. 只允许用户已注册 DSH 资源` | OQ-45 | ✓ |
| L32 | `**OQ-38** | 离线与立即终止 | A. 高风险禁止离线…` | OQ-46 | ✓ |
| L48 | `5 | **OQ-37** Session 执行位置 | ✅ A…` | OQ-45 | ✓ |
| L49 | `6 | **OQ-38** 离线与终止 | ✅ A…` | OQ-46 | ✓ |
| L85 | `OQ-28/29/30/33/37/38/42（B 类）` | 37→45、38→46 | ✓ |

- 完整性：用 rg 在 L1–L143 搜 `OQ-3[6-9]|OQ-4[01]` 和斜杠简写，只命中上表 9 行，§8 没有遗漏 ✓。§8 生效口径第 2 条（本文件没有指 Architect 口径的 OQ-36～41）成立 ✓。第 3 条（L21 OQ-43、L33 OQ-42 不在更名范围）与裁定一致 ✓。
- 依据引用：`decision-log.md` §J L111–L114 原文为「A 类 Manager 关闭（9 项）：OQ-31/32/34/35/36/39/40/41/43」「B 类 Human 批准（7 项）：OQ-28/29/30/33/37/38/42」✓。`adopted-decisions.md` L62「OQ 编号冲突 | 不直接改（Human 按旧号批准；重编号需同步改批准记录）」✓。p6 L8、L15、L145 内容与引述相符 ✓。QA 盘点 sha256 `8b4853bf…`/43692 B 与现场一致 ✓。decision-log L403–L408 是 21:15 确认的 TC-MGR-04 有条件通过 ✓。
- 小瑕疵（不影响结论）：§8 引用「decision-log L428–L444」，其中 L428 是空行，标题在 L429。这是追加段起点的写法，可以接受。

## 4. open-questions.md §7（L209–L256）

### 4.1 §7.1 引用行号抽查（全部成立）

- L111–L116（§5.1 定义行）：L111 OQ-36 制品分发、L112 **OQ-45** Session 执行位置（HEAD 中已是 OQ-45，属于早先先例）、L113 OQ-38 离线会话与立即终止、L114 OQ-39 池级部署、L115 OQ-40 启动可用性、L116 OQ-41 会话版本解析 ✓。
- L132–L135（§5.3 RESOLVED Manager）：OQ-36/39/40/41 ✓。
- L148–L149（§5.4 RESOLVED Human）：L148 OQ-45、L149 OQ-38 ✓。
- L160–L165（§5.5 映射 36→44 … 41→49）✓。
- L171–L176（§5.5 Architect 权威主题）、L201–L206（§6.2 Architect 新增未决项）✓。
- L233 补充（L138 简写 37→45、38→46）✓。L138 现场为「B 类（OQ-28/29/30/33/37/38/42）待 Human 签批」✓。
- 完整性：rg 搜 L1–L208 中 `OQ-3[6-9]|OQ-4[01]`，除 §7.1 已列行外只有 L156（§5.5 说明句）、L167（小标题）、L180（§7.3 专门处理）。没有遗漏需要读新号的行 ✓。

### 4.2 §7.2「以哪一行为准」依据核查

| 编号 | §7.2 判断 | 现场依据 | QA 意见 |
|---|---|---|---|
| OQ-02 | L95 为准；SUPERSEDED 是否正式成立待核 | L7 明确列 OQ-02「以 §5 为准」；L95 写「SUPERSEDED（待确认）」 | 合理 |
| OQ-03 | 待核（L7 未列） | L7 列的是「OQ-18、OQ-22～OQ-27、OQ-02」，确实没有 OQ-03；L96 为 PROPOSED | 标待核合理，没有越权 |
| OQ-18 | L88；关闭待核 | L88 PROPOSED；`decision-log.md` L29 M-07 CONFIRMED，内容一致，但没有写 OQ-18 关闭 | 合理 |
| OQ-22/23/24 | L89/L90/L91；入账待核 | 对应 `decision-log.md` L23 M-01、L24 M-02、L25 M-03，均为 CONFIRMED，未见 OQ 号 | 合理 |
| OQ-25 | L92；整体待核 | M-04（L26）只覆盖绑定粒度；无容量部分见 OQ-34（L130 RESOLVED） | 合理 |
| OQ-26 | 已关闭 | `decisions/decision-log-2026-11-13.md` L213「OQ-26：关闭。实质即已确认的 M-05」 | 有书面依据，正确 |
| OQ-27 | L94；整体待核 | M-06（`decision-log.md` L28）；OQ-33 L147 RESOLVED | 合理 |
| OQ-28/29/30/33 | L144–L147 | L103–L105、L108 OPEN；L144–L147 RESOLVED（Human）；L152 C 类注 | 正确 |
| OQ-31/32/34/35 | L128–L131 | L106、L107、L109、L110 OPEN；L128–L131 RESOLVED（Manager）；OQ-closure L38 参数待定 | 正确 |
| OQ-45 | L148 | L112 OPEN；L148 RESOLVED（Human） | 正确 |
| OQ-42 | L150；L207 覆盖范围待核 | L150 RESOLVED；L177、L207 OPEN（Blocker）；L152 写实现细节待定 | 标待核合理 |
| OQ-43 | L136；immediate-termination §11 撞号待核 | L136 RESOLVED；L178、L208 OPEN；immediate-termination L310 OQ-43=终止宽限 | 标待核合理 |

所有「待核」都属于需要 Human 或 Manager 书面确认、而 Manager 本次不宜自行定论的事项，没有替 li 下结论。§7.3（L180「以 §5.1 表为准」疑为 §6.2 之误）分析成立：§5.1 L111–L116 是 Manager 口径，Architect 口径带状态的表在 §6.2 L201–L208。保留原文并标待核，做法正确。

## 5. architect/immediate-termination.md（mgr04 段 L328–L329）

- L328 空行，L329 编号注，位于 HEAD 末行 L327 之后，属于纯追加 ✓。
- L308 现场原文为「| OQ-37 | 本地工具/执行器是否可协作取消 | 建议受控执行器必须支持 SIGTERM/取消协议；否则按 SP3 处理 | Human + SEC |」。注中判断它是 Architect 原号 OQ-37「本地工具允许范围与执行器形态」（open-questions L172、L202）的子主题，按原号读，不读作 OQ-45，**正确** ✓。
- `OQ-37.cancel` 为 p6 P-OQ-07 提议、未采纳，表述准确。QA 盘点 §3.4 #55 正是 `immediate-termination.md:308`「原义（子主题）」✓，§2.4 存在 ✓。
- L309（OQ-38 高风险离线策略）、L310（OQ-43 终止宽限）标为「不在本注范围，待核」。p6 中 C2、C3 确实是这两条（p6 写的是旧行号「L234/L235」，指向同一行）。标待核合理。
- 后续 L330–L347 属于 ARC-01 第三、四轮，不在本卡范围，只核对了逐级前缀，内容由 QA-01 补充 3/4 另行复验。
- **复验期间现场变化**：本文件在 01:55:48（UTC+8）又被追加了 L348–L358（TC-P1-CLOSE-ARC-02「更正注」，Architect 追加）。新备份 `.bak-20261114-arc02` = `da857f74…`/31103（即本卡开始时的现文）。现文变为 `bc477f6786ed9e1e1b31f50d4402a810c20e5bf643af5893d04a186ec1a38cdf` / 33510 B / 358 行。实测 `da857f74` 是新现文的逐字节前缀；严格 UTF-8，无 BOM，CR=0，以 LF 结尾，U+FFFD=0；numstat 对 HEAD 为 31/0。mgr04 的 L328–L329 不受影响。ARC-02 段内容不在本卡范围，未复核。

## 6. decisions/decision-log-2026-11-13.md

### 6.1 mgr04 段（L428–L444）

- 前缀链 `90dea1fe`（HEAD）→ `0c301b53`（= .bak-mgr05）成立；mgr04 新增 17 行，0 删除。
- 裁定 1、裁定 2 原文与任务口径一致。:432「执行前已核实 OQ-44、OQ-46～49 无他用」与本次 rg 结果（§7）一致。
- :435–:438 对 4 个文件追加位置的描述与现场一致；:441–:443 的遗留清单如实列出；:444 状态为「仍为有条件通过，待 QA 复验后再关闭」。

### 6.2 01:30 补登（L445–L473）单列复核

- 只追加：`0c301b53`（44279 B）是现文逐字节前缀，新增 29 行，0 删除。无 BOM，CR=0，以 LF 结尾，U+FFFD=0 ✓。
- 时间：标题写「2026-11-14 01:30」，任务卡写 01:32。差 2 分钟，按现文 01:30 记，不影响结论。

| 要求 | 现文 | 结果 |
|---|---|---|
| Q3 原因码 LEASE_EXPIRED | B1 :462；`governance/src/task-run-state.ts:63` 实有 `'LEASE_EXPIRED'` | ✓ |
| 新边 CANCEL_REQUESTED→TERMINATION_REQUESTED 只供 sweep | B2 :463「只有系统 sweep 能走」；方案页 arc-draft :47 确为「需新增边」 | ✓ |
| 迟到上报仍回 409 并留证 | B2 :463「迟到上报仍返回 409，证据写入 normalized_run_event，并写一条 authz_log」；arc-draft :49 ✓ | ✓ |
| sweep 端点鉴权与 ttl-sweep 一致 | B3 :464 只写端点形态「参照 AUTO 的 ttl-sweep」（dispatch.ts:752 路由、:331 `sweepQueueTtl` 均属实），**没有明确写「鉴权与 ttl-sweep 一致」**。run01-reverify :14、§6.2 已实测两者鉴权一致 | **不符（轻微，N2）**：建议追加一句 |
| 两段收口，30s 后写 TERMINATED_UNCERTAIN | B4 :465「先到 TERMINATING；超过 30s 证据截止后由下一次 sweep 落 TERMINATED_UNCERTAIN」 | ✓ |
| Q7 不改 requestTermination、releaseLeases、WHERE status= | B5 :466，并取代 arc-draft :51「放宽 requestTermination 的状态限制」（:51 原文属实） | ✓ |
| SEC-08：effect 只接受 allow/deny | A3 :454 | ✓ |
| SEC-08：pool.connect 失败 503 | A2 :453「503 AUTHZ_AUDIT_UNAVAILABLE，不写策略行」 | ✓ |
| SEC-08 裁定 A（拒绝审计失败仍回原码） | A1 :452，依据 sec-03-reconcile :440 原文属实 | ✓ |
| Q1–Q2 标为待 li 定 | B6 :467「候选判定与离线阈值待 li 定」 | ✓ |
| 未替 li 下结论 | :448 声明「均为 Manager 裁定，不是 li 确认」；B1/B2 写明验收包 :152、:44 与方案页第 3 题仍待 li 勾选、本条不代替 | ✓ |

引用核对：acceptance-pack :44（OQ-52 方案页 §6 第 1–3 题）、:148（「C-04 补充待 li 定项」标题）、:152（C-04 第 13 条，原因码）均属实。arc-draft :72–:74 为第 3 题迟到上报 ✓。QA 报告 sec08（`35ba6f53…`/19575 B）、run01（`4c1d5c62…`/27867 B）的哈希为文中自述，与 QA 记录一致。

## 7. OQ-44、OQ-46～49 全仓占用检查

- 命令：`rg -n --hidden -g '!**/tmp-tree/**' -g '!**/node_modules/**' -g '!*.bak-*' -g '!**/.git/**' -g '!**/.pgdata*/**' -o '.{0,40}OQ-(44|46|47|48|49)\b.{0,50}' .`。注意：不加 `--hidden` 时 rg 会跳过 `.tasks/`，结果为 0 命中，属于假阴性。
- 共 158 处片段，其中 80 处在 `evidence-*`、`sandbox-wt` 等历史证据副本里；其余 78 处分布在 open-questions、OQ-closure、human-decision-card、decision-log、p6-new-oq-and-renumber、final-round/README、second-round-check、pd-run（index.html、pd-run-design-review、information-architecture）、run-response、pd-deliv/open-questions、qa/mgr04-residual-inventory。
- 逐条看主题：OQ-44=制品分发，OQ-46=离线与立即终止/高风险离线 fail-closed，OQ-47=池级部署映射，OQ-48=启动可用性，OQ-49=会话版本解析。**全部是 Manager 口径主题，没有被其他主题占用** ✓。
- pd-deliv/open-questions.md:13 的「如 OQ-44」是举例说明新号，不是另作他用。
- OQ-45 = Session 执行位置（open-questions L112/L148 已有先例）。OQ-52 = 节点离线/Lease 到期，与本次 44～49 不冲突。

## 8. 其他核查项

- `architect/scheduling-and-capacity.md`：没有任何 `.bak-20261114-mgr04` 备份 ✓。工作区对 HEAD 只有 L107–L108 两行追加（D-14 租户鉴权说明，mtime 2026-11-13 14:21），与 mgr04 无关。:289「OQ-37 高风险专用资源池」按 :441 未补注，仍是遗留项。
- `decisions/task-cards-2026-11-13.md`：备份只有 2026-11-13 的三份（`.bak-20261113`、`-gw02`、`-run09b-card`），没有 mgr04 备份 ✓。文件 mtime 2026-11-13 18:08，工作区对 HEAD 只有 L264–L279 追加。
- **task-cards:133 与现场不一致（N1）**：现文仍写「| **TC-MGR-04** | Manager | 修正 OQ-37 撞号，同步批准记录 | ✅ 已完成（L112/L148 → OQ-45） |」（这是 HEAD 原行）。实际状态是 decision-log :408、:444 写的「有条件通过」，并且本次收口远超「L112/L148」的范围。:442 已承认需要更正，但尚未执行。
- 附带发现（不在本卡范围，只登记）：`acceptance-pack-001-003-2026-11-14.md` 现场为 `0be230749acb21febe35b9f7139dc760cdb6753f4ec385367fd995701b43661e` / 49156 B / 178 行，已不是 QA-01 补充 4 申报的 `afa0dc35…`/43039 B/154 行。QA-01 补充 4 需要按现场重新取哈希。

## 9. 不符之处汇总

| # | 级别 | 内容 | 处置建议 |
|---|---|---|---|
| N1 | 条件（阻断"关闭"） | task-cards:133「✅ 已完成（L112/L148 → OQ-45）」与 decision-log :444「有条件通过」矛盾 | Manager 在 task-cards 末尾追加更正注（不改 :133），并在 decision-log 追加 TC-MGR-04 关闭记录，引用本报告 |
| N2 | 轻微 | 01:30 补登 B3 没有明确写「sweep 端点鉴权与 ttl-sweep 一致」 | 在 decision-log 追加一句，引用 run01-reverify §6.2 |
| N3 | 说明 | 任务前提「hdc L95/97/98/99 为原地标注」不成立：实测为纯追加 | 无需处置 |
| N4 | 说明 | 补登时间为 01:30，不是 01:32 | 以现文为准 |
| N5 | 遗留 | scheduling:289、U4/U5/U6、L180 节号、OQ-42/43 及 immediate-termination L309/L310 撞号仍开放 | 关闭记录中明确转为后续卡 |
| N6 | 范围外 | acceptance-pack 哈希已变（`0be23074…`/49156） | QA-01 补充 4 按现场重核 |
| N7 | 说明 | 复验期间 immediate-termination.md 被 ARC-02 追加（01:55:48），现文变为 `bc477f67…`/33510。只追加，不影响 mgr04 段 | 按现场为准；ARC-02 段另行复验 |

## 10. 建议一起提交的文件

需经 Manager 与 li 授权后由提交方执行，QA 不提交。

- `OQ-closure-and-parallel-plan.md`、`open-questions.md`、`human-decision-card.md`：可以作为 TC-MGR-04 收口一并提交。
- `decisions/decision-log-2026-11-13.md`：现文同时包含 mgr04（本卡 PASS）和 01:30 补登（本报告 §6.2 复核通过，N2 轻微）。建议整文件提交；如果先补 N2 与 TC-MGR-04 关闭记录，则提交补后的版本，并重新做一次只追加检查。
- `architect/immediate-termination.md`：现文（`bc477f67…`/33510）还包含 ARC-01 第三、四轮追加（L330–L347）和 ARC-02 更正注（L348–L358）。这些段须等 QA-01 补充 3/4 及 ARC-02 复验通过后才能与本卡一起提交，否则需要单独安排。
- `qa/mgr04-residual-inventory-2026-11-14.md`（`8b4853bf…`，被 §7、§8 和决策日志引用）以及本报告。
- 若处置 N1：`decisions/task-cards-2026-11-13.md`（其中还有 L264–L279 他卡追加，需要一并确认）。
- 不建议提交：`*.bak-20261114-*` 备份，以及 `qa/evidence-*/tmp-tree` 等证据副本，与此前惯例一致。

## 11. 结束时复核（2026-11-14 01:59，UTC+8）

- HEAD 仍为 `1fa4a3ff6211d4fabd85d14860af8a21fa0ecde6`，未变。
- OQ-closure `ce9d63b6`/13290、open-questions `f078d82e`/35678、human-decision-card `d7cf538f`/12262、decision-log `e548853d`/49026，均与开始时一致。
- immediate-termination 从 `da857f74`/31103 变为 `bc477f67`/33510（ARC-02 追加，见 §5、N7）。
- 写入本报告前已确认 `qa/mgr04-close-reverify-2026-11-14.md` 不存在。报告用 .NET 以绝对路径、`FileMode.CreateNew` 写入，UTF-8 无 BOM，LF。
